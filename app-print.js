/*
 * Slice card (main plate) - the plate sliced for its printer, and the file it
 * makes. UI only, download only (docs/PRINT-PLANNER.md, "The Slice card").
 *
 * A SLICE button in the left bar opens a card that slices EVERY piece on the
 * plate, supports included, with the shared engine (nso_slicer.js) and the
 * print planner (nso-print-planner.js), for the plate's printer profile. When
 * it finishes the card reads out layers, estimated time and filament grams,
 * and offers two actions:
 *   Export .gcode.3mf    the packaged file (nso-gcode3mf-write.js), downloaded
 *   Preview in G-scope   that same file through G-scope's existing .gcode.3mf
 *                        import (NSO_MICROSCOPE.openFile) - read-only, so the
 *                        supports read as Support / Support interface /
 *                        Support transition
 * A plate the planner refuses (off the bed, too tall, no first layer) shows
 * the planner's own reason in the card.
 *
 * SLICE SETTINGS. The card has the rows G-scope's Slice side has (nozzle,
 * layer, walls, infill and its pattern, support below, brim, interface), its
 * own: they start at the plate's printer profile's values (the template's) and
 * go back to them when another printer is picked or Profile values is pressed.
 * A value changed from the template's is written into a copy of the template's
 * project settings (configOverlay / withOverlay), so the engine, the planner,
 * the G-code's CONFIG_BLOCK and the file's project_settings.config agree; an
 * untouched card slices exactly as the template does. The nozzle is the
 * profile's (another needs its own start / end blocks). The interface rule is
 * one choice with G-scope's (its page keeps it: nsoSupportInterfaceRule), read
 * on the page and handed to the worker. Changing a setting makes the slice
 * stale, as moving a piece does.
 *
 * THE FILAMENT (docs/FILAMENTS.md). The printer template's filament is PLA. The card's
 * Filament row picks another (FILAMENTS: its Studio keys, its cooling, its own start
 * G-code), and four rows set what a filament is tuned by - nozzle and first-layer
 * temperature, bed temperature, max flow (the volumetric limit every speed is held to).
 * An empty row is the filament's own value. Temp step + every N mm changes the nozzle
 * temperature by height (the planner's tempSteps): any model is a temperature tower.
 *
 * G-SCOPE IS NOT TOUCHED. This file reads the plate through G-scope's public
 * plateObjects() and hands a finished file to its openFile(); it never reads
 * or writes G-scope's Slice settings rows, and no G-scope file loads the planner.
 *
 * TWO HALVES, ONE FILE
 *   the pure half   profileFor, pieceObjects, build, fileName, readTemplate.
 *                   No DOM. It loads on the page, in the slice worker
 *                   (importScripts) and in Node (tools/print-slice-check.js).
 *   the card        guarded by `document`; binds #slice-card, the Slice section at the foot of the supports card (#menu-supports).
 *
 * THE SLICE RUNS IN A WORKER. The engine is synchronous JS (a 40-layer plate is
 * seconds, a big one a minute), so a worker loads the same engine files the
 * page loaded - found from the page's own <script> tags - and does slice, plan
 * and pack there; the page stays alive and the card shows the stage and the
 * seconds. tools/nso_slice_pool.js is the Node-only pool and is not used here.
 *
 * COORDINATES. The viewport's plate is centred on (0, 0); a printer's bed has
 * its origin at the front-left corner. G-scope's plateObjects() hands back
 * Z-up millimetres about the centre, so every piece is moved by half the
 * printer's bed in X and Y before it is sliced (the planner refuses a plate
 * that is not on the bed rather than clipping it).
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NSO_Print = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var node = typeof module === 'object' && module.exports;
  var lazy = function (file, global) { return node ? require('./' + file) : root[global]; };

  // ===========================================================================
  // The pure half
  // ===========================================================================

  /**
   * The plate picker's printers that have a profile. `template` is the project
   * the printer's settings come from (an unzipped Metadata/project_settings.config);
   * `frozen` is the planner's start / end for it. A1 mini first; then the P1S plate, from the
   * owner's own P1S project and its slice (mouse1). The picker's "A1 / X1C 256" plate has no
   * profile: P1S G-code is not sent to an A1 (a bed-slinger, another start block).
   */
  var PROFILES = {
    a1mini: {
      id: 'a1mini-0.4', short: 'A1 mini', label: 'Bambu Lab A1 mini, 0.4 nozzle',
      template: 'fixtures/bambu-templates/a1mini-0.4/project_test.3mf',
      frozen: 'fixtures/print-planner/a1mini-0.4/frozen.json'
    },
    /* the P1S plate (its own: an A1's G-code is another printer's): the owner's P1S project, mouse1.3mf (Studio 02.09.01.70, Bambu PLA
       Basic @BBL P1S, 0.20mm Standard @BBL X1C, Textured PEI); its start / end frozen from that project's own slice */
    p1s: {
      id: 'p1s-0.4', short: 'P1S', label: 'Bambu Lab P1S, 0.4 nozzle',
      template: 'fixtures/bambu-templates/p1s-0.4/project_test.3mf',
      frozen: 'fixtures/print-planner/p1s-0.4/frozen.json'
    }
  };
  var SETTINGS_PART = 'Metadata/project_settings.config';

  // The files the slice worker loads, in order: the page's own <script> tags
  // (a ?v= bump is picked up), so each must be one of them.
  var ENGINE = ['nso-cooling-profiles.js', 'nso-3mf.js', 'nso-3mf-read.js', 'nso_paint.js', 'nso_paint_segment.js', 'nso_csg.js', 'nso_slicer.js',
                'nso-print-planner.js', 'nso-gcode3mf-write.js', 'nso-bambu-presets.js', 'nso-bambu-filaments.js', 'nso-owner-presets.js', 'app-print.js'];

  // ---- the card's Slice settings ---------------------------------------------
  //
  // The rows G-scope's Slice side has, kept by the card itself: { nozzle, layer, walls,
  // density (%), pattern ('grid' | 'zigzag' | 'lines' | 'concentric' | 'archimedeanchords' | '3dhoneycomb' | 'gyroid' | 'cubic' |
  // 'adaptivecubic' | 'honeycomb' | 'lightning'), surface ('zigzag' |
  // 'concentric' | 'archimedeanchords' | 'hilbertcurve' | 'octagramspiral': the top, the bottom and the solid infill), angle (deg), brim ('auto' |
  // 'outer' | 'none'), interfaceRule ('column' | null) }. They start at the template's
  // values; a value the owner changed is written into a copy of the template's project
  // settings (configOverlay), so the engine, the planner, the G-code's CONFIG_BLOCK and
  // the file's project_settings.config all read the same number. The nozzle is the
  // profile's: another nozzle needs its own start / end blocks.
  var SETTINGS_DEFAULT = { nozzle: 0.4, quality: '0.20mm Standard @BBL A1M', layer: 0.2, walls: 2, density: 15, pattern: 'grid', surface: 'zigzag', angle: 30, brim: 'auto', raft: 0, raftGap: 0.1, ifaceAngle: 'studio36', interfaceRule: null,
                           /* the filament: the profile's own; a null row is the filament's value (filamentBase); no temperature steps */
                           filament: 'profile', nozzleTemp: null, firstTemp: null, bedTemp: null, maxFlow: null, tempStep: 0, tempBand: 10,
                           /* TUNING (docs/FILAMENTS.md "Bridges and stringing"): the bridge's speed and flow are the process's (the profile's 50 mm/s
                              and 1); the flow ratio, the retraction and the z-hop are the filament's - a null row is the filament's own */
                           bridgeSpeed: null, bridgeFlow: null, hangSpeed: null, bridgeFirst: null, flowRatio: null, retractLen: null, retractSpeed: null, retractBefore: null, zHop: null,
                           /* the bridges' own nozzle temperature, changed at the printer's park: null is the filament's own (none for the
                              profile's PLA, 215 for CR-TPU on the A1 mini), 0 is none whatever the filament */
                           bridgeTemp: null,
                           /* the layer (Bambu's numbers, the first is 1) from which every layer to the top prints at the bridge temperature: null is
                              only the bridges' own stretches */
                           bridgeTempFrom: null,
                           /* COOL WAIT (s): a layer still faster than this at the slowest speed waits the rest out off the part. null is the filament's own
                              (CR-TPU 8, its slow_down_layer_time), 0 none */
                           coolWait: null,
                           /* COOL PILLAR: the cool wait spent over a small pillar beside the part, which takes the ooze. null is the filament's own
                              (CR-TPU: on), true / false */
                           coolPillar: null,
                           /* PAUSE AT: heights (mm) the printer pauses before, the nozzle parked - for a steady chuck set over a thin stem by hand */
                           pauseAt: [],
                           /* BRACE: every this many mm a thin link from an 8 mm pillar 4 mm off the part into it - a printed steady rest; 0 none */
                           braceEvery: 0,
                           /* FLOW TEST: [start mm^3/s, step, every mm] - every line of a band at exactly that flow (a max-flow tower); null none */
                           flowTest: null,
                           /* EXACT GAP: the support's top stands the Top Z distance to the dot under the part, its own layers ending there (needs Independent
                              support layer height); off: rounded up to whole part layers, as the gate's Bambu references are */
                           supExactGap: false,
                           /* INTERFACE WAIT (s): before the first part layer over a support's top, a wait off the part, the fan on; 0 none */
                           ifaceWait: 0,
                           /* PRINT SPEED (%): every line of every layer but the first at this share of its speed, the max flow still holding it */
                           speedPct: 100,
                           /* SPEED RAMP (% a layer): the layer-time slowdown eased in and out - no layer slowed more than this over its neighbour, so the
                              print slows down over the layers before a small one and speeds up again after. null is the filament's own (CR-TPU 10), 0 none */
                           speedRamp: null,
                           /* CALIBRATION (docs/CALIBRATION.md, the card's Calibrate section). pa: the pressure advance K written at the first layer (M900),
                              null the printer's own flow dynamics calibration; fanMax: the most part fan (%) any layer, overhang or bridge gets, null the
                              filament's own; fanTest / paTest: [start, step, every mm] - the fan or the K by band of height, null off; outerSpeedTest /
                              innerSpeedTest: the same, the outer (inner) wall's speed in mm/s */
                           pa: null, fanMax: null, firstFan: null, fanOff: null, fanTest: null, paTest: null, retractTest: null, outerSpeedTest: null, innerSpeedTest: null,
                           /* FIRST LAYER FLOW (%): the first layer's extrusion only, on top of the flow ratio; null the filament's own (100) */
                           firstFlow: null,
                           /* TOP SURFACE FLOW (a ratio over the flow ratio, the top surface only; null 1): Studio's top_solid_infill_flow_ratio */
                           topFlow: null,
                           /* THE NOZZLE'S MATERIAL ('stainless' | 'hardened'; null the template's): Calibrate's "Nozzle is", written as nozzle_type */
                           nozzleMat: null, plateType: 'Textured PEI Plate',
                           /* BAMBU'S ADVANCED SUPPORT ROWS (docs/SUPPORT-ADVANCED.md). They start at the printer profile's values (settingsFromConfig);
                              these are Bambu's own defaults, for a card with no profile. NSO's old numbers (top 0.18, first layer solid, a bridge of
                              5 mm not held) are the Print card's built-in saved setting "NSO classic" */
                           supDensity: 90, supExpand: -1, supWalls: -1, supTopZ: 0.2, supBottomZ: 0.2, supBase: 'default', supBaseSpacing: 2.5, supAngle: 0,
                           supIfacePattern: 'default', supIfaceSpacing: 0.5, supExpansion: 0, supXy: 0.35, supZOverXy: false, supFirstGap: 0.2, supBridge: 0, supIndep: true, studioSupports: false,
                           /* THE WALL GENERATOR (docs/SLICER.md "Arachne"): Classic, or Arachne's variable-width walls with its six levers - Studio's own
                              names and defaults, the four percentages of the nozzle's diameter */
                           wallGen: 'classic', wallAngle: 10, wallFilter: 25, wallTransLen: 100, wallDist: 1, minWall: 85, minFeature: 25,
                           /* TOP / BOTTOM SHELLS (Strength), Studio's four: the layers, and a thickness that adds layers to a count of one or more
                              (0 layers is none: the owner's TPU feet as pure 3D honeycomb - no walls, no shells) */
                           topLayers: 5, topThick: 1, botLayers: 3, botThick: 0,
                           /* SPIRAL VASE (Studio's spiral_mode; docs/PRINT-CARD.md "Vase mode"): the bottom shells, then one outer wall that climbs
                              in one line with no seam - no infill, no top, one wall, whatever those rows say */
                           vase: false,
                           /* (the surfaces, their densities and paint penetration, the line widths: EXTRA_ROWS, filled in below) */
                           /* THE PROJECT (plateProject): a Studio project's own process changes, { file, keys }, when the plate's parts are its - every
                              key goes into the slice as the project has it (the rows show the ones they have); null: the printer profile alone */
                           colour1: null, extraFil: [],      /* the filament's colour (null: the template's) and the AMS slots after it (the card's Filaments) */
                           project: null };   /* the card's own defaults (the owner's view): Studio 2.9's 3.6 - the owner's mouse1 on the P1S released clean with it */
  var SUP_BASE_TO_CONFIG = { 'default': 'default', rectilinear: 'rectilinear', 'rectilinear-grid': 'rectilinear-grid', hollow: 'hollow' };
  var SUP_IFACE_TO_CONFIG = { 'default': 'auto', rectilinear: 'rectilinear', concentric: 'concentric', rectilinear_interlaced: 'rectilinear_interlaced', grid: 'grid' };
  var IFACE_ANGLES = { profile: 1, bridge: 1, studio36: 1, straight: 1, crosshatch: 1 };   /* nso_slicer.js supportInterfaceAngle: NSO's own, no profile key - a testing ground for interfaces */
  var PATTERN_TO_CONFIG = { grid: 'grid', zigzag: 'zig-zag', alignedrectilinear: 'alignedrectilinear', lines: 'line', concentric: 'concentric', archimedeanchords: 'archimedeanchords', '3dhoneycomb': '3dhoneycomb', gyroid: 'gyroid', cubic: 'cubic', adaptivecubic: 'adaptivecubic', honeycomb: 'honeycomb', lightning: 'lightning' };
  var PATTERN_FROM_CONFIG = { grid: 'grid', 'zig-zag': 'zigzag', alignedrectilinear: 'alignedrectilinear', zigzag: 'zigzag', line: 'lines', lines: 'lines', concentric: 'concentric', archimedeanchords: 'archimedeanchords', '3dhoneycomb': '3dhoneycomb', gyroid: 'gyroid', cubic: 'cubic', adaptivecubic: 'adaptivecubic', honeycomb: 'honeycomb', lightning: 'lightning', rectilinear: 'zigzag' };
  /* the surfaces row: the top, the bottom and the solid infill as one choice (Bambu's three rows); zigzag is its Rectilinear and what any
     other pattern of a template (monotonic...) is sliced as */
  var SURFACE_TO_CONFIG = { zigzag: 'zig-zag', monotonic: 'monotonic', monotonicline: 'monotonicline', concentric: 'concentric', archimedeanchords: 'archimedeanchords', hilbertcurve: 'hilbertcurve', octagramspiral: 'octagramspiral',
                            wavescales: 'wavescales', herringbone: 'herringbone', chevron: 'chevron' };   /* (the last three NSO's own: nso_slicer.js motifFill) */
  /* a surface pattern as a profile names it -> the card's (Studio's Aligned Rectilinear is drawn as its Rectilinear) */
  var SURFACE_FROM_CONFIG = { 'zig-zag': 'zigzag', zigzag: 'zigzag', rectilinear: 'zigzag', alignedrectilinear: 'zigzag', monotonic: 'monotonic', monotonicline: 'monotonicline',
                              concentric: 'concentric', archimedeanchords: 'archimedeanchords', hilbertcurve: 'hilbertcurve', octagramspiral: 'octagramspiral',
                              wavescales: 'wavescales', herringbone: 'herringbone', chevron: 'chevron' };
  /* STUDIO'S STRENGTH AND LINE WIDTH ROWS (the owner, 2026-11-24: "add the rest of these levers"), one table: the setting, its row, Studio's key,
     what it is, its range and Bambu's default. Each starts at the profile's value and is written only when moved off it (configOverlay).
       surface  a pattern of the top, the bottom or the solid infill (SURFACE_TO_CONFIG)
       pct      a percentage (written 'N%')        int   a count        mm   a line width, 0 = the profile's Default (line_width), as Studio's */
  /* the walls' and supports' rows [row id, settings key]: here, above the page half, for the slice worker too (presetParts) */
  var WALL_ROWS = [['slice-set-wall-gen', 'wallGen'], ['slice-set-wall-angle', 'wallAngle'], ['slice-set-wall-filter', 'wallFilter'], ['slice-set-wall-translen', 'wallTransLen'],
                   ['slice-set-wall-dist', 'wallDist'], ['slice-set-min-wall', 'minWall'], ['slice-set-min-feature', 'minFeature'],
                   /* ...and the shells' four rows, read and shown the same way */
                   ['slice-set-top-layers', 'topLayers'], ['slice-set-top-thick', 'topThick'], ['slice-set-bot-layers', 'botLayers'], ['slice-set-bot-thick', 'botThick'],
                   /* ...and Vase mode (Strength) */
                   ['slice-set-vase', 'vase']];
  var SUP_ROWS = [['slice-set-sup-density', 'supDensity'], ['slice-set-sup-expand', 'supExpand'], ['slice-set-sup-walls', 'supWalls'], ['slice-set-sup-topz', 'supTopZ'],
                  ['slice-set-sup-bottomz', 'supBottomZ'], ['slice-set-sup-base', 'supBase'], ['slice-set-sup-base-spacing', 'supBaseSpacing'], ['slice-set-sup-angle', 'supAngle'],
                  ['slice-set-sup-iface-pattern', 'supIfacePattern'], ['slice-set-sup-iface-spacing', 'supIfaceSpacing'], ['slice-set-sup-expansion', 'supExpansion'],
                  ['slice-set-sup-xy', 'supXy'], ['slice-set-sup-zover', 'supZOverXy'], ['slice-set-sup-first-gap', 'supFirstGap'], ['slice-set-sup-bridge', 'supBridge'],
                  ['slice-set-sup-indep', 'supIndep']];
  var EXTRA_ROWS = [
    { key: 'topSurf', id: 'slice-set-top-pattern', cfg: 'top_surface_pattern', kind: 'surface', def: 'monotonicline' },
    { key: 'topDens', id: 'slice-set-top-density', cfg: 'top_surface_density', kind: 'pct', lo: 10, hi: 100, def: 100 },
    { key: 'topPen', id: 'slice-set-top-pen', cfg: 'top_color_penetration_layers', kind: 'int', lo: 1, hi: 30, def: 5 },
    { key: 'botSurf', id: 'slice-set-bottom-pattern', cfg: 'bottom_surface_pattern', kind: 'surface', def: 'monotonic' },
    { key: 'botDens', id: 'slice-set-bottom-density', cfg: 'bottom_surface_density', kind: 'pct', lo: 10, hi: 100, def: 100 },
    { key: 'botPen', id: 'slice-set-bottom-pen', cfg: 'bottom_color_penetration_layers', kind: 'int', lo: 1, hi: 30, def: 3 },
    { key: 'solidSurf', id: 'slice-set-solid-pattern', cfg: 'internal_solid_infill_pattern', kind: 'surface', def: 'zigzag' },
    { key: 'lwDefault', id: 'slice-set-lw-default', cfg: 'line_width', kind: 'mm', def: 0.42 },
    { key: 'lwFirst', id: 'slice-set-lw-first', cfg: 'initial_layer_line_width', kind: 'mm', def: 0.5 },
    { key: 'lwFirstInfill', id: 'slice-set-lw-first-infill', cfg: 'initial_layer_infill_line_width', kind: 'mm', def: 0.5 },
    { key: 'lwOuter', id: 'slice-set-lw-outer', cfg: 'outer_wall_line_width', kind: 'mm', def: 0.42 },
    { key: 'lwInner', id: 'slice-set-lw-inner', cfg: 'inner_wall_line_width', kind: 'mm', def: 0.45 },
    { key: 'lwTop', id: 'slice-set-lw-top', cfg: 'top_surface_line_width', kind: 'mm', def: 0.42 },
    { key: 'lwSparse', id: 'slice-set-lw-sparse', cfg: 'sparse_infill_line_width', kind: 'mm', def: 0.45 },
    { key: 'lwSolid', id: 'slice-set-lw-solid', cfg: 'internal_solid_infill_line_width', kind: 'mm', def: 0.42 },
    { key: 'lwSupport', id: 'slice-set-lw-support', cfg: 'support_line_width', kind: 'mm', def: 0.42 },
    /* THE SEAM (Quality > Seam, Studio's rows and defaults; the planner and the slicer read the keys: docs/PRINT-PLANNER.md "Scarf joints").
       The scarf joint's placement, start height, gap and length are the filament's (filament_scarf_*) unless Override is ticked */
    { key: 'seamPos', id: 'slice-set-seam-pos', cfg: 'seam_position', kind: 'enum', opts: ['aligned', 'nearest', 'back', 'random'], def: 'aligned' },
    { key: 'seamAway', id: 'slice-set-seam-away', cfg: 'seam_placement_away_from_overhangs', kind: 'bool', def: false },
    /* WAVE OVERHANGS (Quality > Overhangs; the owner, 2026-12-03): the WaveOverhangs build of Studio's key (nso_slicer.js waveZoneOf) */
    { key: 'waveOverhangs', id: 'slice-set-wave', cfg: 'wave_overhangs', kind: 'bool', def: false },
    /* ...and the Unlayered Slicer's own rows, its names and defaults (the owner's file of 2026-12-03) */
    { key: 'waveBridges', id: 'slice-set-wave-bridges', cfg: 'wave_overhangs_instead_of_bridges', kind: 'bool', def: false },
    { key: 'waveSpeed', id: 'slice-set-wave-speed', cfg: 'wave_overhang_print_speed', kind: 'num', lo: 0.5, hi: 50, def: 4 },
    { key: 'waveSpacing', id: 'slice-set-wave-spacing', cfg: 'wave_overhang_line_spacing', kind: 'num', lo: 0.1, hi: 1, def: 0.35 },
    { key: 'waveFlow', id: 'slice-set-wave-flow', cfg: 'wave_overhang_flow_mm3_per_mm', kind: 'num', lo: 0.02, hi: 0.5, def: 0.15 },
    { key: 'waveFan', id: 'slice-set-wave-fan', cfg: 'wave_overhang_fan_speed', kind: 'int', lo: 0, hi: 100, def: 100 },
    /* the layers over the waves (nso_slicer.js waveFloorPaths): laid out from the held edge; 0 / -1 the profile's speed and fan */
    { key: 'waveTemp', id: 'slice-set-wave-temp', cfg: 'wave_overhang_nozzle_temp', kind: 'int', lo: 0, hi: 300, def: 0 },
    { key: 'waveFloorLayers', id: 'slice-set-wave-floor', cfg: 'wave_overhang_floor_layers', kind: 'int', lo: 0, hi: 30, def: 2 },
    { key: 'waveFloorSpeed', id: 'slice-set-wave-floor-speed', cfg: 'wave_overhang_floor_print_speed', kind: 'num', lo: 0, hi: 300, def: 0 },
    { key: 'waveFloorWallSpeed', id: 'slice-set-wave-floor-wall', cfg: 'wave_overhang_floor_perimeter_speed', kind: 'num', lo: 0, hi: 300, def: 0 },
    { key: 'waveFloorFan', id: 'slice-set-wave-floor-fan', cfg: 'wave_overhang_floor_fan_speed', kind: 'int', lo: -1, hi: 100, def: -1 },
    { key: 'waveFloorFillFirst', id: 'slice-set-wave-floor-first', cfg: 'wave_overhang_floor_fill_first', kind: 'bool', def: false },
    { key: 'waveOutline', id: 'slice-set-wave-outline', cfg: 'wave_overhang_outline', kind: 'bool', def: true },
    /* the eased layers over the floors (nso_slicer.js THE EASED LAYERS; the owner, 2026-12-20: the infill above "too fast, and starts at the lip") */
    /* the floor layers' own pattern over waves (untied floors; 'profile': the solid infill's) */
    { key: 'waveFloorPattern', id: 'slice-set-wave-floor-pattern', cfg: 'wave_overhang_floor_pattern', kind: 'enum', opts: ['profile', 'zigzag', 'monotonic', 'monotonicline', 'concentric', 'archimedeanchords', 'hilbertcurve', 'octagramspiral', 'wavescales', 'herringbone', 'chevron', 'fishbone'], def: 'profile' },
    /* ...and how big its motif is drawn (nso_slicer.js motifFill: wave scales, herringbone, chevron) */
    /* a pattern for each floor, first floor first: "wave, wave, hilbert" (the owner, 2026-12-22) */
    { key: 'waveFloorPatterns', id: 'slice-set-wave-floor-patterns', cfg: 'wave_overhang_floor_patterns', kind: 'text', def: '' },
    { key: 'waveFloorPatternSize', id: 'slice-set-wave-floor-pattern-size', cfg: 'wave_overhang_floor_pattern_size', kind: 'num', lo: 1, hi: 100, def: 4 },
    /* THE STEP SWEEP on solid ground (nso_slicer.js stepSweepPaths): no row on the card - Calibrate's Step-back limit sets them on each slab (printOver) */
    { key: 'stepLevels', id: 'slice-set-step-levels', cfg: 'nso_step_sweep_levels', kind: 'int', lo: 0, hi: 30, def: 0 },
    { key: 'stepAt', id: 'slice-set-step-at', cfg: 'nso_step_sweep_at', kind: 'num', lo: 0, hi: 300, def: 0 },
    { key: 'stepSpeed', id: 'slice-set-step-speed', cfg: 'nso_step_sweep_speed', kind: 'num', lo: 1, hi: 300, def: 20 },
    { key: 'stepProbe', id: 'slice-set-step-probe', cfg: 'nso_step_sweep_probe', kind: 'int', lo: 0, hi: 1, def: 0 },   /* 1: the stair and dip (stepProbePaths) */
    /* SOLID LAYERS AT INTERVALS inside a part (nso_slicer.js solidEveryLayers): no row on the card - Calibrate's Cooling: full part sets them on each tile (printOver) */
    { key: 'solidEvery', id: 'slice-set-solid-every', cfg: 'nso_solid_every_layers', kind: 'int', lo: 0, hi: 200, def: 0 },   /* sparse layers between solid groups; 0: none */
    { key: 'solidRun', id: 'slice-set-solid-run', cfg: 'nso_solid_run_layers', kind: 'int', lo: 1, hi: 50, def: 3 },          /* layers in each solid group */
    { key: 'waveEase', id: 'slice-set-wave-ease', cfg: 'wave_overhang_ease_layers', kind: 'int', lo: 0, hi: 500, def: 3 },
    { key: 'waveEaseSpeed', id: 'slice-set-wave-ease-speed', cfg: 'wave_overhang_ease_speed', kind: 'num', lo: 0, hi: 300, def: 30 },
    /* the eased layers' speed ramp (the owner, 2026-12-22: "now would be a good time to add the speed ramp option"): 0 - none, a switch */
    { key: 'waveEaseTo', id: 'slice-set-wave-ease-to', cfg: 'wave_overhang_ease_to', kind: 'num', lo: 0, hi: 300, def: 0 },
    { key: 'waveFloorWalls', id: 'slice-set-wave-floor-walls', cfg: 'wave_overhang_floor_wall_loops', kind: 'int', lo: -1, hi: 10, def: -1 },
    { key: 'waveFloorAlong', id: 'slice-set-wave-floor-along', cfg: 'wave_overhang_floor_along_waves', kind: 'bool', def: false },
    { key: 'waveOneSide', id: 'slice-set-wave-one-side', cfg: 'wave_overhang_one_side', kind: 'bool', def: true },   /* (always, since 2026-12-07: the row hidden) */
    { key: 'waveSpeedStep', id: 'slice-set-wave-speed-step', cfg: 'wave_overhang_speed_step', kind: 'num', lo: 0, hi: 100, def: 0 },
    { key: 'waveSpeedEvery', id: 'slice-set-wave-speed-every', cfg: 'wave_overhang_speed_every', kind: 'num', lo: 1, hi: 50, def: 5 },
    { key: 'waveTurnLen', id: 'slice-set-wave-turn-len', cfg: 'wave_overhang_turn_length', kind: 'num', lo: 0, hi: 100, def: 0 },
    { key: 'waveTurnSpeed', id: 'slice-set-wave-turn-speed', cfg: 'wave_overhang_turn_speed', kind: 'num', lo: 0.5, hi: 50, def: 2 },
    { key: 'waveCoast', id: 'slice-set-wave-coast', cfg: 'wave_overhang_coast', kind: 'num', lo: 0, hi: 5, def: 0 },
    { key: 'waveAccel', id: 'slice-set-wave-accel', cfg: 'wave_overhang_acceleration', kind: 'num', lo: 0, hi: 20000, def: 300 },
    { key: 'waveTie', id: 'slice-set-wave-tie', cfg: 'wave_overhang_tie', kind: 'bool', def: false },
    /* WATCH BAND LINES (the owner's sketch, 2026-12-29): the wave's lines in pairs - a plain one, then one that walls its ends in (nso_slicer.js wavePaths) */
    { key: 'waveLinks', id: 'slice-set-wave-links', cfg: 'wave_overhang_links', kind: 'bool', def: false },
    { key: 'timelapse', id: 'slice-set-timelapse', cfg: 'nso_layer_hook_blocks', kind: 'bool', def: false },
    /* FAN, FIXED (Cooling; the owner, 2026-12-08: "fan speed should be adjustable per part as well as layer"): every layer's part fan at
       this %, from the layer the filament first runs it - overhangs, bridges and waves too. A part can have its own (PART_KEYS); -1: the
       filament's own fan. NSO's key - Studio has no fan per part */
    { key: 'partFan', id: 'slice-set-part-fan', cfg: 'nso_fixed_fan_speed', kind: 'int', lo: -1, hi: 100, def: -1 },
    /* ELEPHANT FOOT COMPENSATION (Studio's Quality > Elephant foot compensation; the owner, 2026-12-08): the first layer pulled in, mm */
    { key: 'efComp', id: 'slice-set-ef-comp', cfg: 'elefant_foot_compensation', kind: 'num', lo: 0, hi: 1, def: 0 },
    /* Z OFFSET (the owner, 2026-12-31, Calibrate's Z offset discs): every Z of the print this much higher (+) or lower (-), mm - the first
       layer's squash. A part can have its own (PART_KEYS, nso-print-planner.js zLine). NSO's key */
    { key: 'zOffset', id: 'slice-set-z-offset', cfg: 'nso_z_offset', kind: 'num', lo: -0.5, hi: 0.5, def: 0 },
    /* SHRINKAGE (the owner, 2026-12-31, Calibrate's shrinkage piece: "measured by calipers, and noted for shrinkage compensation when
       needed"): what a length comes out at, % of what was drawn - every part grown by 100 / this in X and Y about its own middle (build:
       shrinkScale), as Studio's filament Shrinkage does. 100: none. NSO's key */
    { key: 'shrink', id: 'slice-set-shrink', cfg: 'nso_xy_shrinkage', kind: 'num', lo: 90, hi: 110, def: 100 },
    /* FUZZY SKIN (Studio's Others > Fuzzy skin; the owner, 2026-12-17: Calibrate's fuzzy card): nso_slicer.js fuzzySkinPass, each part its own */
    { key: 'fuzzy', id: 'slice-set-fuzzy', cfg: 'fuzzy_skin', kind: 'enum', opts: ['none', 'external', 'all', 'allwalls'], def: 'none' },
    { key: 'fuzzyThick', id: 'slice-set-fuzzy-thick', cfg: 'fuzzy_skin_thickness', kind: 'num', lo: 0, hi: 1, def: 0.3 },
    { key: 'fuzzyDist', id: 'slice-set-fuzzy-dist', cfg: 'fuzzy_skin_point_distance', kind: 'num', lo: 0.1, hi: 5, def: 0.8 },
    { key: 'fuzzyFirst', id: 'slice-set-fuzzy-first', cfg: 'fuzzy_skin_first_layer', kind: 'bool', def: false },
    /* ...its noise (the owner, 2026-12-18: the card of noise types): Studio's fuzzy_skin_noise_type, and the noise's scale, octaves, persistence */
    { key: 'fuzzyNoise', id: 'slice-set-fuzzy-noise', cfg: 'fuzzy_skin_noise_type', kind: 'enum', opts: ['classic', 'perlin', 'billow', 'ridgedmulti', 'voronoi'], def: 'classic' },
    { key: 'fuzzyScale', id: 'slice-set-fuzzy-scale', cfg: 'fuzzy_skin_scale', kind: 'num', lo: 0.1, hi: 500, def: 1 },
    { key: 'fuzzyOctaves', id: 'slice-set-fuzzy-octaves', cfg: 'fuzzy_skin_octaves', kind: 'num', lo: 1, hi: 10, def: 4 },
    { key: 'fuzzyPersist', id: 'slice-set-fuzzy-persist', cfg: 'fuzzy_skin_persistence', kind: 'num', lo: 0.01, hi: 1, def: 0.5 },
    { key: 'waveCap', id: 'slice-set-wave-cap', cfg: 'wave_overhang_cap', kind: 'bool', def: false },
    /* ...only so far back from the ledge, and its strands on the post faster (the owner, 2026-12-19: "speed up on the pillar portion ... but
       still keep it from breaking at that ledge"); 0: the whole post, the wave's speed */
    { key: 'waveCapDepth', id: 'slice-set-wave-cap-depth', cfg: 'wave_overhang_cap_depth', kind: 'num', lo: 0, hi: 200, def: 0 },
    { key: 'waveCapSpeed', id: 'slice-set-wave-cap-speed', cfg: 'wave_overhang_cap_speed', kind: 'num', lo: 0, hi: 300, def: 0 },
    /* BUILD ABOVE AS IT GOES (the owner, 2026-12-20): the layers over a wave laid with it - a strip of each every Step mm the wave grows,
       each layer Step back mm behind the one below; Layers: how many up (0: all of them) */
    { key: 'waveBuildUp', id: 'slice-set-wave-build-up', cfg: 'wave_overhang_build_up', kind: 'bool', def: false },
    { key: 'waveBuildStep', id: 'slice-set-wave-build-step', cfg: 'wave_overhang_build_step', kind: 'num', lo: 0.2, hi: 100, def: 2 },
    { key: 'waveBuildBack', id: 'slice-set-wave-build-back', cfg: 'wave_overhang_build_back', kind: 'num', lo: 0, hi: 20, def: 0.6 },
    { key: 'waveBuildLead', id: 'slice-set-wave-build-lead', cfg: 'wave_overhang_build_lead', kind: 'num', lo: 0, hi: 500, def: 0 },
    { key: 'waveWalls', id: 'slice-set-wave-walls', cfg: 'wave_overhang_wall_loops', kind: 'num', lo: 0, hi: 10, def: 0 },   /* (the Waves card's, no row here) */
    { key: 'wavePostSolid', id: 'slice-set-wave-post-solid', cfg: 'wave_overhang_post_solid', kind: 'bool', def: false },   /* (the Waves card's Infill 0, no row here) */
    { key: 'waveWallSpeed', id: 'slice-set-wave-wall-speed', cfg: 'wave_overhang_wall_speed', kind: 'num', lo: 0, hi: 50, def: 0 },   /* (the Waves card's, no row here) */
    { key: 'waveFloorLeads', id: 'slice-set-wave-floor-leads', cfg: 'wave_overhang_floor_leads', kind: 'nums', def: '' },   /* (the Waves card's, no row here) */
    { key: 'waveBuildLayers', id: 'slice-set-wave-build-layers', cfg: 'wave_overhang_build_layers', kind: 'num', lo: 0, hi: 1000, def: 0 },
    /* the build in phases of so many layers, overlapping: the next begun at the post while the last grows out (the owner, 2026-12-25; nso_slicer.js waveBehind) */
    /* the built top as straight lines along the fronts - the one switch for it (the owner, 2026-12-22) */
    { key: 'waveBuildTopLines', id: 'slice-set-wave-build-top-lines', cfg: 'wave_overhang_build_top_lines', kind: 'bool', def: true },
    /* (no row on the card: the Waves test's Infill pattern "Lines along the wave" sets it) */
    { key: 'waveReturnRetract', id: 'slice-set-wave-return-retract', cfg: 'wave_overhang_return_retract', kind: 'num', lo: -2, hi: 5, def: 0 },
    /* (no row on the card either: the Waves test's Bridge layer pattern) */
    { key: 'waveBridgePattern', id: 'slice-set-wave-bridge-pattern', cfg: 'wave_overhang_bridge_pattern', kind: 'enum',
      opts: ['straight', 'monotonicline', 'monotonic', 'concentric', 'archimedeanchords', 'hilbertcurve', 'octagramspiral', 'wavescales', 'herringbone', 'chevron', 'fishbone'], def: 'straight' },
    { key: 'waveInfillSpokes', id: 'slice-set-wave-infill-spokes', cfg: 'wave_overhang_infill_spokes', kind: 'bool', def: false },
    { key: 'waveInfillTeeth', id: 'slice-set-wave-infill-teeth', cfg: 'wave_overhang_infill_teeth', kind: 'bool', def: false },
    { key: 'waveInfillLeaf', id: 'slice-set-wave-infill-leaf', cfg: 'wave_overhang_infill_leaf', kind: 'bool', def: false },
    { key: 'waveInfillAll', id: 'slice-set-wave-infill-all', cfg: 'wave_overhang_infill_along_all', kind: 'bool', def: false },
    { key: 'waveBuildPhase', id: 'slice-set-wave-build-phase', cfg: 'wave_overhang_build_phase', kind: 'int', lo: 0, hi: 1000, def: 0 },
    { key: 'waveFloorGrid', id: 'slice-set-wave-floor-grid', cfg: 'wave_overhang_floor_grid_spacing', kind: 'num', lo: 0, hi: 10, def: 0 },
    { key: 'waveFloorRibs', id: 'slice-set-wave-floor-ribs', cfg: 'wave_overhang_floor_rib_reach', kind: 'int', lo: 10, hi: 100, def: 100 },
    { key: 'waveFloorOuter', id: 'slice-set-wave-floor-outer', cfg: 'wave_overhang_floor_outer_angle', kind: 'int', lo: 0, hi: 90, def: 45 },
    { key: 'waveFloorDash', id: 'slice-set-wave-floor-dash', cfg: 'wave_overhang_floor_wall_dash', kind: 'num', lo: 0, hi: 200, def: 0 },
    { key: 'waveFloorGap', id: 'slice-set-wave-floor-gap', cfg: 'wave_overhang_floor_wall_gap', kind: 'num', lo: 0, hi: 100, def: 0 },
    /* NONPLANAR LAYERS (Quality > Nonplanar layers; the owner, 2026-12-04): the Unlayered Slicer's rows and defaults (nso_slicer.js nonplanarPrep),
       and NSO's own speed for the curved lines */
    { key: 'npOn', id: 'slice-set-np', cfg: 'nonplanar_layers', kind: 'bool', def: false },
    { key: 'npAngle', id: 'slice-set-np-angle', cfg: 'nonplanar_max_angle', kind: 'num', lo: 1, hi: 45, def: 12 },
    { key: 'npHeight', id: 'slice-set-np-height', cfg: 'nonplanar_max_height', kind: 'num', lo: 0.2, hi: 20, def: 5 },
    { key: 'npCount', id: 'slice-set-np-count', cfg: 'nonplanar_layer_count', kind: 'int', lo: 0, hi: 20, def: 0 },
    { key: 'npSpeed', id: 'slice-set-np-speed', cfg: 'nonplanar_print_speed', kind: 'num', lo: 5, hi: 300, def: 60 },
    /* IRONING (Quality > Ironing; the owner, 2026-12-04): Studio's ironing keys, Orca's angle pair (nso_slicer.js IRONING) */
    { key: 'ironType', id: 'slice-set-iron-type', cfg: 'ironing_type', kind: 'enum', opts: ['no ironing', 'top', 'topmost', 'solid'], def: 'no ironing' },
    { key: 'ironPattern', id: 'slice-set-iron-pattern', cfg: 'ironing_pattern', kind: 'enum', opts: ['zig-zag', 'concentric'], def: 'zig-zag' },
    { key: 'smallPerimSpeed', id: 'slice-set-small-perim-speed', cfg: 'small_perimeter_speed', kind: 'pct', lo: 5, hi: 100, def: 50 },
    { key: 'smallPerimR', id: 'slice-set-small-perim-r', cfg: 'small_perimeter_threshold', kind: 'num', lo: 0, hi: 50, def: 0 },
    { key: 'ironFlow', id: 'slice-set-iron-flow', cfg: 'ironing_flow', kind: 'pct', lo: 0, hi: 100, def: 10 },
    { key: 'ironSpacing', id: 'slice-set-iron-spacing', cfg: 'ironing_spacing', kind: 'num', lo: 0.03, hi: 1, def: 0.15 },
    { key: 'ironInset', id: 'slice-set-iron-inset', cfg: 'ironing_inset', kind: 'num', lo: 0, hi: 5, def: 0.21 },
    { key: 'ironSpeed', id: 'slice-set-iron-speed', cfg: 'ironing_speed', kind: 'num', lo: 1, hi: 300, def: 30 },
    { key: 'ironAngle', id: 'slice-set-iron-angle', cfg: 'ironing_angle', kind: 'num', lo: -1, hi: 359, def: -1 },
    { key: 'ironAngleFixed', id: 'slice-set-iron-angle-fixed', cfg: 'ironing_angle_fixed', kind: 'bool', def: false },
    { key: 'seamHeadroom', id: 'slice-set-seam-headroom', cfg: 'seam_embedded_headroom', kind: 'num', lo: 0, hi: 1000, def: 10 },
    { key: 'seamGap', id: 'slice-set-seam-gap', cfg: 'seam_gap', kind: 'pct', lo: 0, hi: 100, def: 15 },
    { key: 'scarfSmart', id: 'slice-set-scarf-smart', cfg: 'seam_slope_conditional', kind: 'bool', def: true },
    { key: 'scarfAngle', id: 'slice-set-scarf-angle', cfg: 'scarf_angle_threshold', kind: 'int', lo: 0, hi: 180, def: 155 },
    { key: 'scarfEntire', id: 'slice-set-scarf-entire', cfg: 'seam_slope_entire_loop', kind: 'bool', def: false },
    { key: 'scarfSteps', id: 'slice-set-scarf-steps', cfg: 'seam_slope_steps', kind: 'int', lo: 1, hi: 100, def: 10 },
    { key: 'scarfInner', id: 'slice-set-scarf-inner', cfg: 'seam_slope_inner_walls', kind: 'bool', def: true },
    { key: 'scarfOverride', id: 'slice-set-scarf-override', cfg: 'override_filament_scarf_seam_setting', kind: 'bool', def: false },
    { key: 'scarfType', id: 'slice-set-scarf-type', cfg: 'seam_slope_type', kind: 'enum', opts: ['none', 'external', 'all'], def: 'none' },
    { key: 'scarfStart', id: 'slice-set-scarf-start', cfg: 'seam_slope_start_height', kind: 'pct', lo: 0, hi: 100, def: 10 },
    { key: 'scarfGap', id: 'slice-set-scarf-gap', cfg: 'seam_slope_gap', kind: 'pct', lo: 0, hi: 100, def: 0 },
    { key: 'scarfLength', id: 'slice-set-scarf-length', cfg: 'seam_slope_min_length', kind: 'num', lo: 0, hi: 1000, def: 10 },
    { key: 'wipeSpeed', id: 'slice-set-wipe-speed', cfg: 'wipe_speed', kind: 'pct', lo: 1, hi: 200, def: 80 },
    { key: 'wipeRole', id: 'slice-set-wipe-role', cfg: 'role_base_wipe_speed', kind: 'bool', def: true },
    /* the speed eased into and out of a slower wall beside it (Studio's Speed > Overhang speed rows) */
    /* WALL SPEEDS (Speed > Outer wall / Inner wall; the owner, 2026-12-16): Studio's own keys, mm/s - what Calibrate's wall speed towers lock
       for a printer, nozzle and filament */
    { key: 'outerSpeed', id: 'slice-set-outer-speed', cfg: 'outer_wall_speed', kind: 'num', lo: 5, hi: 1000, def: 200 },
    { key: 'innerSpeed', id: 'slice-set-inner-speed', cfg: 'inner_wall_speed', kind: 'num', lo: 5, hi: 1000, def: 300 },
    { key: 'smoothOn', id: 'slice-set-smooth-on', cfg: 'smooth_speed_discontinuity_area', kind: 'bool', def: true },
    { key: 'smoothCoef', id: 'slice-set-smooth-coef', cfg: 'smooth_coefficient', kind: 'int', lo: 0, hi: 1000, def: 80 }
  ];
  EXTRA_ROWS.forEach(function (R) { SETTINGS_DEFAULT[R.key] = R.def; });
  function textOf(v) { return (String(v == null ? '' : v).toLowerCase().match(/[a-z]+(\s*\d+(\.\d+)?)?/g) || []).slice(0, 30).map(function (t) { return t.replace(/\s*(\d)/, ' $1'); }).join(', '); }
  /* a list of lengths, mm: "20, 0, 5"; nothing in it but zeroes is no list */
  function numsOf(v) { var a = String(v == null ? '' : v).split(',').slice(0, 30).map(function (t) { return Math.round(Math.max(0, Math.min(500, parseFloat(t) || 0)) * 10) / 10; }); while (a.length && !a[a.length - 1]) a.pop(); return a.join(', '); }
  function extraFromConfig(config, R) {
    var v = cfgRaw(config, R.cfg);
    if (R.kind === 'surface') return SURFACE_FROM_CONFIG[v] || R.def;
    if (R.kind === 'bool') return v === '' ? R.def : v === '1' || v === 'true';
    if (R.kind === 'enum') return R.opts.indexOf(v) >= 0 ? v : R.def;
    if (R.kind === 'text') return textOf(v);
    if (R.kind === 'nums') return numsOf(v);
    if (R.kind === 'pct') return pctOf(v, R.def);
    return numOf(v, R.def);
  }
  function extraClean(R, v, d) {
    if (R.kind === 'surface') return v === 'rectilinear' ? 'zigzag' : SURFACE_TO_CONFIG[v] ? v : d;
    if (R.kind === 'bool') return v == null || v === '' ? d : v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
    if (R.kind === 'enum') return R.opts.indexOf(v) >= 0 ? v : d;
    if (R.kind === 'text') return v == null ? d : textOf(v);
    if (R.kind === 'nums') return v == null ? d : numsOf(v);
    var x = parseFloat(v);
    if (!isFinite(x)) return d;
    if (R.kind === 'mm') return Math.round(Math.max(0, Math.min(2, x)) * 1000) / 1000;
    if (R.kind === 'num') return Math.round(Math.max(R.lo, Math.min(R.hi, x)) * 100) / 100;
    return Math.round(Math.max(R.lo, Math.min(R.hi, x)));
  }
  function extraWrite(R, v) { return R.kind === 'surface' ? SURFACE_TO_CONFIG[v] : R.kind === 'pct' ? v + '%' : R.kind === 'bool' ? (v ? '1' : '0') : String(v); }
  var SURFACE_KEYS = ['top_surface_pattern', 'bottom_surface_pattern', 'internal_solid_infill_pattern'];
  var PATTERN_LABEL = { zigzag: 'rectilinear', archimedeanchords: 'archimedean chords', hilbertcurve: 'hilbert curve', octagramspiral: 'octagram spiral', wavescales: 'wave scales', '3dhoneycomb': '3D honeycomb', adaptivecubic: 'adaptive cubic' };
  var BRIM_TO_CONFIG = { auto: 'auto_brim', outer: 'outer_only', both: 'outer_and_inner', none: 'no_brim' };

  // ---- filaments ---------------------------------------------------------------
  //
  // 'profile' is the printer template's own filament (PLA). Every other entry is a filament NSO prints with on these printers:
  //   keys     its Bambu Studio filament keys, written over the template's on every filament slot (so the planner, the CONFIG_BLOCK
  //            and project_settings.config all hold them). Only keys the template has are written.
  //   cooling  what it changes of NSO's cooling keys (nso-cooling-profiles.js) - the planner's fans and layer-time slowdown; an object, or
  //            a function of the template's config when the printers differ
  //   start    its filament start G-code, expanded for a bed temperature (the template's is the PLA filament's)
  //   studioId the Studio filament preset the file names, for the printer
  //
  // CR-TPU (Creality, 95A, no RFID, external spool only). The keys are Bambu Studio's Generic TPU (fdm_filament_tpu > Generic TPU
  // @base: 3.2 mm^3/s, 0.4 mm retraction, flow ratio 1, fan 100 %), with the owner's A1 mini temperature tower of 2026-11-13 on top:
  // 235 C nozzle (240 and 235 the cleanest walls; the spool's range is 210-240). The bed is Studio's own for the printer, which is what
  // that tower printed on: 30 C on the A1 mini (Generic TPU @BBL A1M), 35 C on the P1S (Generic TPU).
  // The start G-code is Studio's expansion of the Generic TPU filament's, as its own slice of that tower has it
  // (fixtures/print-planner/<printer>/studio-generic-tpu-tower.gcode.3mf): the fan line only over 30 C, then one line of a space - and
  // on the P1S (Generic TPU @base's text, not the A1M preset's) an empty line after it.
  // On the P1S it prints as the owner's own Studio preset does (Generic TPU with their edits, its slice of 2026-11-18 a squishy cube:
  // fixtures/print-planner/p1s-0.4/studio-owner-cr-tpu-squishy.slim.gcode.3mf): 220 C, first layer too, bed 30 on every plate,
  // 3 mm^3/s, the fan 40 - 65 %, overhangs past 50 % at 70 %. The A1 mini keeps what its prints found (215, first layer 235).
  //
  // ELEGOO PETG (an ELEGOO spool; the owner's Studio slices: fixtures/print-planner/a1mini-0.4/studio-owner-elegoo-petg.slim.gcode.3mf,
  // fixtures/print-planner/p1s-0.4/studio-owner-generic-petg.slim.gcode.3mf). The keys are Bambu Studio's Generic PETG (fdm_filament_pet)
  // as it is, untouched: 255 C, first layer too, 12 mm^3/s, flow ratio 0.95, bed 70 - on the P1S that printed better than the owner's
  // ELEGOO-PETG preset (245 C, flow ratio 1, bed 75: their second P1S PETG print, 2026-11-20). The A1 mini keeps the owner's
  // ELEGOO-PETG-A1mini preset (from Generic PETG @BBL A1M: 245 C, 10 mm^3/s), not yet printed against Generic. Both: the fan off for 3
  // layers, then 40 - 90 % (overhangs past 10 % at 90), no aux fan; the chamber fan at 180 over a 60 C bed, 255 over 80.
  var isA1Mini = function (config) { return /A1 mini/i.test(cfgRaw(config, 'printer_model') + cfgRaw(config, 'printer_settings_id')); };
  var TPU_START = function (bed, config) {
    var fan = bed > 35 ? 'M106 P3 S255' : bed > 30 ? 'M106 P3 S180' : null;
    return ['; filament start gcode'].concat(fan ? [fan] : [], isA1Mini(config) ? [' '] : [' ', '']);
  };
  var PETG_START = function (bed) {
    var fan = bed > 80 ? 'M106 P3 S255' : bed > 60 ? 'M106 P3 S180' : null;
    return ['; filament start gcode'].concat(fan ? [fan] : [], ['', '']);
  };
  var FILAMENTS = {
    profile: { id: 'profile', label: 'Profile (PLA)' },
    /* BAMBU'S OWN FILAMENTS (Bambu PLA Basic, Glow, Matte, Silk; PETG Basic, Matte): bambuFilament() below, from nso-bambu-filaments.js */
    'cr-tpu': {
      id: 'cr-tpu', label: 'Creality CR-TPU 95A', external: true,
      keys: {
        filament_type: 'TPU', filament_ids: 'GFU99', filament_vendor: 'Generic',
        nozzle_temperature: '215', nozzle_temperature_initial_layer: '235',   // 215: the owner's prints of 2026-11-14/15 (below)
        nozzle_temperature_range_low: '200', nozzle_temperature_range_high: '250',
        cool_plate_temp: '30', cool_plate_temp_initial_layer: '30', eng_plate_temp: '30', eng_plate_temp_initial_layer: '30',
        hot_plate_temp: '35', hot_plate_temp_initial_layer: '35', textured_plate_temp: '35', textured_plate_temp_initial_layer: '35',
        supertack_plate_temp: '0', supertack_plate_temp_initial_layer: '0',
        filament_max_volumetric_speed: '3.2', filament_flow_ratio: '1', filament_retraction_length: '0.4',
        filament_density: '1.24', temperature_vitrification: '30', filament_adhesiveness_category: '600', filament_cost: '20',
        close_fan_the_first_x_layers: '1', additional_cooling_fan_speed: '70', close_additional_fan_first_x_layers: '1',
        /* STRAIGHT UP (the owner's capsule, 2026-11-25): no wipe and no z hop - each layer's wipe across and spiral lift and back over a 1.5 mm
           TPU neck nudged it; the retraction stays */
        filament_wipe: '0', filament_z_hop: '0'
      },
      cooling: function (config) {
        var c = { fan_min_speed: '100', fan_max_speed: '100', fan_cooling_layer_time: '100', slow_down_layer_time: '8', slow_down_min_speed: '3' };
        return isA1Mini(config) ? c : Object.assign(c, { fan_min_speed: '40', fan_max_speed: '65', overhang_fan_speed: '70', overhang_fan_threshold: '50%' });   /* the owner's P1S preset */
      },
      /* ITS OWN DIALS (docs/FILAMENTS.md "The filament holds its dials"): the rows that are not a Studio filament key but were found for this
         filament, so picking it is all a job needs. The nozzle prints at 215 (the first layer at 235, for the bed): the owner's A1 mini prints
         of 2026-11-14/15 - the string test clean at 210-220 once the cones were printed one at a time, where 235 strung top to bottom, and the
         tower level's roof flat at a flat 215 once a bridge reached onto its pillars and filled its gap wall to wall. 215 is also the bridge
         temperature that had held the roof at 235, so the filament asks for no bridge temperature of its own. */
      /* No Hanging wall speed of its own: 10 mm/s on those walls (the window's lip) was tried on the owner's 215 level of 2026-11-15 and
         made the lip no better and the bridges worse, so they print at the bridge's speed, as Studio's do. */
      /* (UNTIL 2026-11-30, see KEEP MOVING below) COOL WAIT 8 s (its slow_down_layer_time): a layer still faster than that at 10 mm/s waits the rest out off the part - the capsule's necks
         printed in 2 s, stayed soft and wound into a knot under the nozzle */
      /* COOL PILLAR: and the wait is spent over a 6 mm pillar beside the part, printed first on each layer - the owner, 2026-11-25: coming back
         from a wait, or from the wiper, brings a glob back with it; into the pillar it goes */
      /* ITS SUPPORT GAP 0.2 mm - one layer of air: the owner's CR-TPU shelves on the A1 mini, 2026-11-25. 0.4, 0.6, 0.8, 1.0 (NSO had rounded
         0.21 - 0.40 up to 0.4) and 0.36 - 0.39 exact all peeled off about equally; 0.2 peeled off too and left the smoothest underside, a little
         sticky at the edges. A fully closed interface (crosswise, one way, concentric) and a 20 s wait before the part went down on it made
         no difference anyone could see (models/tpu-support-ladder): the default interface, no wait. Exact gaps under it (2026-11-26):
         0.15 still peeled, 0.1 and 0.05 fused, 0.15's underside no better than 0.2's - 0.2 stays, a margin over where peeling stops. */
      /* KEEP MOVING (the owner, 2026-11-30): the cool waits and the pillar ruined the small prints - the nozzle hanging still over the part
         while the filament oozed, and the pillar's moves on and off. No wait, no pillar: a small layer slows down as far as 3 mm/s instead
         (slow_down_min_speed, was 10), and the SPEED RAMP of 10 % a layer eases the print into and out of it over the layers around it, so
         the speed never drops or jumps on one layer. Both are still rows (Cool wait, Cool pillar) for a job that wants them. */
      tune: function () { return { supTopZ: 0.2, speedRamp: 10 }; },
      /* ITS SLICER RULES: a fill piece under 1 mm is not laid (the slicer's NO CRUMBS) - at the tip of the tower level's roof a 0.03 mm corner
         of solid infill got the whole prime and retraction, and the owner's print of 2026-11-15 hung whole lines off that tip */
      slicer: { shortFillMm: 1 },
      /* what the printer's own Studio preset changes of those keys */
      printerKeys: function (config) {
        var bed30 = { hot_plate_temp: '30', hot_plate_temp_initial_layer: '30', textured_plate_temp: '30', textured_plate_temp_initial_layer: '30' };
        /* the P1S: the owner's own preset (above) */
        return isA1Mini(config) ? bed30 : Object.assign(bed30, { nozzle_temperature: '220', nozzle_temperature_initial_layer: '220', filament_max_volumetric_speed: '3', filament_cost: '25' });
      },
      start: TPU_START,
      studioId: function (config) { return isA1Mini(config) ? 'Generic TPU @BBL A1M' : 'Generic TPU'; }
    },
    'elegoo-petg': {
      id: 'elegoo-petg', label: 'ELEGOO PETG',
      keys: {
        filament_type: 'PETG', filament_ids: 'GFG99', filament_vendor: 'Generic',
        nozzle_temperature: '255', nozzle_temperature_initial_layer: '255', nozzle_temperature_range_low: '220', nozzle_temperature_range_high: '270',
        cool_plate_temp: '0', cool_plate_temp_initial_layer: '0', eng_plate_temp: '70', eng_plate_temp_initial_layer: '70',
        hot_plate_temp: '70', hot_plate_temp_initial_layer: '70', textured_plate_temp: '70', textured_plate_temp_initial_layer: '70',
        supertack_plate_temp: '70', supertack_plate_temp_initial_layer: '70',
        filament_max_volumetric_speed: '12', filament_flow_ratio: '0.95',
        filament_density: '1.27', temperature_vitrification: '60', filament_adhesiveness_category: '300', filament_cost: '30',
        close_fan_the_first_x_layers: '3', additional_cooling_fan_speed: '0', close_additional_fan_first_x_layers: '3'
      },
      cooling: { overhang_fan_threshold: '10%', overhang_fan_speed: '90', fan_min_speed: '40', fan_cooling_layer_time: '30', fan_max_speed: '90',
                 slow_down_layer_time: '12', slow_down_min_speed: '20' },
      /* ITS OWN DIALS: the support's top gap 0.33 mm - two layers of air under the part at 0.2 mm layers. The owner's Supporttest in PETG on the
         A1 mini (Bambu's slice at 0.33, 2026-11-23: every support broke off cleanly or fell off; fixtures/supports/supporttest_petg_a1m*,
         npm run support:gate-petg - NSO at 0.33 is Bambu's interface, two layers of air under all of it). The profile's 0.2 leaves one, and
         PETG welds to itself where PLA lets go. */
      tune: function () { return { supTopZ: 0.33 }; },
      printerKeys: function (config) {
        /* the A1 mini: the owner's ELEGOO-PETG-A1mini preset; the P1S: Generic PETG as it is */
        /* ...and on the P1S its max flow 16 mm^3/s (Generic PETG's 12): the owner's flow rings of 2026-11-25 - three 40 mm rings at 255 C, 11 to 21
           mm^3/s, every wall clean. But a 40 mm ring cut in 160 segments turns 2.25 deg at each, and the printer's 9 mm/s jerk holds that to
           about 229 mm/s: every band from 17 up printed at about 17, whatever it asked. The bars (2026-11-26, 12 to 32 mm^3/s, the long sides
           at the asked speed) settled it: the long walls held to 32, but the corners went rough from 11.9 mm up - the end of the 18 band -
           braking from 250+ mm/s into a 14 mm end. Real parts are corners: 16 stays, two under where they gave. The single 50 mm tube had gone glossy from 14 with laps under
           a second - heat, not the hotend. */
        return isA1Mini(config) ? { nozzle_temperature: '245', nozzle_temperature_initial_layer: '245', filament_max_volumetric_speed: '10' } : { filament_max_volumetric_speed: '16' };
      },
      start: PETG_START,
      studioId: function (config) { return isA1Mini(config) ? 'ELEGOO-PETG-A1mini' : 'Generic PETG'; }
    }
  };
  /*
   * BAMBU'S OWN FILAMENTS (the owner, 2026-12-02: "add the proper filaments from the Bambu presets so the file reads the same, and AMS
   * selections store properly"; then "add PETG Basic and PETG Matte as well"). Each is Bambu Studio's own preset for the printer
   * (nso-bambu-filaments.js, generated by tools/nso_bambu_filaments_make.py: flattened through its inherits), written over the printer's
   * template wherever the template holds the key: the file names the preset and carries Bambu's filament id (GFA00 ...; what the AMS slot
   * mapping and the printer's stored flow dynamics go by, slice_info's tray_info_idx), its temperatures, plates, max flow, fans and its own
   * filament start G-code - as text in the settings, and expanded for the bed by the planner's Studio template reader. The cooling is the
   * preset's keys, read off the overlaid config (profileCooling). `own` is the owner's measured value over Bambu's, per printer; `tune` the
   * filament's dials (the card's rows).
   */
  function bambuFilament(id, o) {
    var B = lazy('nso-bambu-filaments.js', 'NSO_BAMBU_FILAMENTS'), d = B && B.data[id];
    if (!d) return null;
    var pk = function (config) { return isA1Mini(config) ? 'a1mini' : 'p1s'; };
    return {
      id: id, label: d.label, bambu: true, keys: {},
      printerKeys: function (config) { return Object.assign({}, d.printers[pk(config)].keys, (o.own || {})[pk(config)] || {}); },
      /* the preset's filament start G-code, expanded as Studio expands it (bed_temperature over the plate's temperature, the air filtration off) */
      start: function (bed, config) {
        var PL = lazy('nso-print-planner.js', 'NSOPrintPlanner'), text = d.printers[pk(config)].keys.filament_start_gcode;
        if (!PL || !PL.studioTemplate || text == null) return undefined;
        var t = PL.studioTemplate(text, { current_extruder: 0, layer_num: 0, bed_temperature: [bed], bed_temperature_initial_layer: [bed],
          activate_air_filtration: [0], support_air_filtration: 0, during_print_exhaust_fan_speed_num: [0] });
        if (t && t.charAt(t.length - 1) !== '\n') t += '\n';
        return t ? t.slice(0, -1).split('\n') : undefined;
      },
      tune: o.tune,
      studioId: function (config) { return d.printers[pk(config)].preset; }
    };
  }
  [['bambu-pla-basic', { own: { p1s: { filament_max_volumetric_speed: '30' } } }],   /* the owner's P1S flow bars, 2026-11-26 (nsoBaseline): 30, Bambu's 21 */
   ['bambu-pla-glow', {}],
   ['bambu-pla-matte', {}],
   ['bambu-pla-silk', {}],
   /* PETG's support gap: 0.33, as ELEGOO PETG's (the owner's Supporttest, 2026-11-23: PETG welds to itself at 0.2) */
   ['bambu-petg-basic', { tune: function () { return { supTopZ: 0.33 }; } }],
   ['bambu-petg-matte', { tune: function () { return { supTopZ: 0.33 }; } }]].forEach(function (e) {
    var f = bambuFilament(e[0], e[1]);
    if (f) FILAMENTS[e[0]] = f;
  });

  /*
   * THE OWNER'S OWN FILAMENTS (2026-12-04: "an off brand PETG on the mini right now - can you make an 'add filament' option to the filament
   * dropdown, so I can add filaments and go into calibration?"). Each is a name and the filament it starts from: it prints as that filament
   * does - its keys, cooling, start G-code and the preset its file names - until the Calibrate section dials it in, under its own id
   * ('custom-<type>-<name>', so a test that reads PETG or TPU in the id reads it). Kept in this browser (nso.filaments.custom); a calibration
   * file carries them too (app-calibrate.js).
   */
  var CUSTOM_KEY = 'nso.filaments.custom', ADD_VALUE = '__add';
  function customList() {
    try { var a = JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(CUSTOM_KEY)) || '[]'); return Array.isArray(a) ? a.filter(function (c) { return c && c.id && c.label && c.base; }) : []; }
    catch (e) { return []; }
  }
  function saveCustomList(a) { try { if (typeof localStorage !== 'undefined') localStorage.setItem(CUSTOM_KEY, JSON.stringify(a)); } catch (e) { /* private window */ } }
  function filamentType(id) {
    var f = FILAMENTS[id]; if (!f) return 'PLA';
    if (f.custom) return filamentType(f.base);
    if (f.keys && f.keys.filament_type) return String(f.keys.filament_type);
    var B = lazy('nso-bambu-filaments.js', 'NSO_BAMBU_FILAMENTS'), d = B && B.data[id];
    return d && d.type ? String(d.type) : 'PLA';
  }
  function registerCustom(c) {
    if (!c || !FILAMENTS[c.base] || FILAMENTS[c.base].custom) return false;
    var B = FILAMENTS[c.base], f = Object.assign({}, B, { id: c.id, label: c.label, custom: true, base: c.base });
    /* FROM A PRESET FILE (presetFromStudio): its own keys and process rows stand instead of the base's - the base lends only the start G-code */
    if (c.keys) { B = { printerKeys: null }; Object.assign(f, { keys: c.keys, process: c.process || null, printerKeys: undefined, cooling: undefined, tune: undefined, bambu: false }); }
    /* ITS OWN TEMPERATURE RANGE (the owner's JAYO PETG, 2026-12-04: the spool says 220 - 250 C; it had its base's, a PLA's 190 - 240, and its
       tower would not slice): written as the filament's nozzle_temperature_range_low / _high, which is what the tests and the planner hold to */
    if (c.range && isFinite(+c.range[0]) && isFinite(+c.range[1]) && +c.range[1] > +c.range[0]) {
      var pk = B.printerKeys, lo = String(Math.round(+c.range[0])), hi = String(Math.round(+c.range[1]));
      f.printerKeys = function (config) { return Object.assign({}, pk ? pk(config) : {}, { nozzle_temperature_range_low: lo, nozzle_temperature_range_high: hi }); };
    }
    /* ITS OWN NAME IN THE FILE (the owner, 2026-12-04: JAYO PETG, added starting as ELEGOO PETG, opened in Studio as ELEGOO PETG - the file's
       filament_settings_id was its base's preset name, and Studio picks its preset by that name). An added filament is named by its own
       label: Studio takes a preset of that name if it has one (the owner's own JAYO PETG preset), else the file's settings under it. */
    var label = c.label;
    f.studioId = function () { return label; };
    FILAMENTS[c.id] = f;
    return true;
  }
  /** An added filament changed: what it starts as, its temperature range [lo, hi] (null: its base's), its name. Its id - and so what was
   *  dialed in for it - stays. */
  function updateCustomFilament(id, patch) {
    var list = customList(), c = list.filter(function (x) { return x.id === id; })[0];
    if (!c) return false;
    if (patch.base && FILAMENTS[patch.base] && !FILAMENTS[patch.base].custom && patch.base !== 'profile') c.base = patch.base;
    if (patch.range !== undefined) { if (patch.range && +patch.range[1] > +patch.range[0]) c.range = [Math.round(+patch.range[0]), Math.round(+patch.range[1])]; else delete c.range; }
    if (patch.label) c.label = String(patch.label).replace(/\s+/g, ' ').trim().slice(0, 60) || c.label;
    saveCustomList(list); delete FILAMENTS[id]; registerCustom(c);
    renderFilamentOptions();
    return true;
  }
  customList().forEach(registerCustom);
  /* THE OWNER'S PRESETS, SHIPPED (nso-owner-presets.js: Siraya Tech TPU Air 65A / 70A / 75A for the A1 mini): in the list from the start */
  var SHIPPED = (root.NSO_OWNER_PRESETS || []).filter(function (c) { return registerCustom(c); });
  SHIPPED.forEach(function (c) { FILAMENTS[c.id].custom = false; FILAMENTS[c.id].shipped = true; });

  /*
   * A STUDIO PRESET AS A FILAMENT (the owner, 2026-12-29: "I tried importing the zip straight to studio, but nothing imported"): from a
   * project's project_settings.config (a .3mf), or a filament preset .json. { label, type, keys (the filament's), process (the preset's
   * changes from its system print profile) }, or null where it names no filament.
   */
  var PRESET_KEY = /^(filament_(?!settings_id|map|self_index|extruder_variant|colour|multi_colour|ids|prime|ramming)|nozzle_temperature|(cool|eng|hot|textured|supertack)_plate_temp|fan_(min|max)_speed|fan_cooling_layer_time|slow_down_|close_fan_the_first|first_x_layer_fan|full_fan_speed_layer|additional_cooling_fan|overhang_fan_|enable_overhang_bridge_fan|reduce_fan_stop|temperature_vitrification|(enable_)?pressure_advance|required_nozzle_HRC)/;
  function presetFromStudio(j, fileName) {
    if (!j || typeof j !== 'object') return null;
    var one = function (v) { return Array.isArray(v) ? v[0] : v; }, keys = {}, process = {};
    Object.keys(j).forEach(function (k) { var v = one(j[k]); if (PRESET_KEY.test(k) && typeof v === 'string' && v !== 'nil' && v !== '') keys[k] = v; });
    if (!keys.filament_type || !keys.nozzle_temperature) return null;
    String(one(j.different_settings_to_system) || '').split(';').forEach(function (k) {
      var v = one(j[k]);
      if (k && !PRESET_KEY.test(k) && typeof v === 'string' && v !== 'nil') process[k] = v;
    });
    var name = String(one(j.filament_settings_id) || j.name || fileName || 'Imported preset').split('@')[0];
    name = name.replace(/\bA1\s?mini\b/i, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Imported preset';
    return { label: name, type: keys.filament_type, keys: keys, process: process };
  }
  /** A preset added to the list (or, under its name already there, replaced - what was dialed in for it stays): its id. */
  function addPresetFilament(pr) {
    /* one already shipped, unchanged: that one */
    var had = SHIPPED.filter(function (c) { return c.label === pr.label && JSON.stringify([c.keys, c.process]) === JSON.stringify([pr.keys, pr.process]); })[0];
    if (had) return had.id;
    var base = /TPU/i.test(pr.type) ? 'cr-tpu' : /PET/i.test(pr.type) ? 'bambu-petg-basic' : 'bambu-pla-basic';
    var list = customList(), same = list.filter(function (c) { return c.keys && c.label.toLowerCase() === pr.label.toLowerCase(); })[0];
    var id = same ? same.id : 'custom-' + pr.type.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + (pr.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'preset');
    var c = { id: id, label: pr.label, base: base, keys: pr.keys, process: pr.process };
    saveCustomList(list.filter(function (x) { return x.id !== id; }).concat(c)); delete FILAMENTS[id]; registerCustom(c);
    renderFilamentOptions();
    return id;
  }
  /** Every preset in a file's bytes (.json, .3mf, or a .zip of them): a promise of the filaments added, their ids. */
  function importPresetFile(bytes, fileName) {
    var R = root.NSO3MFRead, text = function (b) { return new TextDecoder().decode(b); };
    var fromJson = function (b, name) { var j = null; try { j = JSON.parse(text(b)); } catch (e) { /* not a preset */ } var pr = presetFromStudio(j, name.replace(/^.*\//, '').replace(/\.[^.]+$/, '')); return pr ? [pr] : []; };
    var fromBytes = function (b, name, depth) {
      if (!(b[0] === 0x50 && b[1] === 0x4B)) return Promise.resolve(fromJson(b, name));
      var zip = R.openZip(b);
      if (zip.has('Metadata/project_settings.config')) return zip.read('Metadata/project_settings.config').then(function (d) { return fromJson(d, name); });
      if (depth > 0) return Promise.resolve([]);
      return Promise.all(zip.names().filter(function (n) { return /\.(3mf|json)$/i.test(n) && !/(^|\/)\./.test(n); }).slice(0, 40).map(function (n) {
        return zip.read(n).then(function (d) { return fromBytes(d, n, depth + 1); });
      })).then(function (a) { return [].concat.apply([], a); });
    };
    return Promise.resolve().then(function () { return fromBytes(bytes, fileName || '', 0); }).then(function (list) { return list.map(addPresetFilament); });
  }
  /** A filament added: its id (an existing one's when the same name and base is there already), or null with no name or base. */
  function addCustomFilament(label, base, id, range) {
    label = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!label || !FILAMENTS[base] || FILAMENTS[base].custom || base === 'profile') return null;
    var list = customList();
    if (id && FILAMENTS[id] && FILAMENTS[id].custom) return id;                 /* an import naming one already here */
    var same = id ? null : list.filter(function (c) { return c.label.toLowerCase() === label.toLowerCase() && c.base === base; })[0];
    if (same) { registerCustom(same); return same.id; }
    if (!id) {
      var slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'filament';
      id = 'custom-' + filamentType(base).toLowerCase() + '-' + slug;
      for (var n = 2; FILAMENTS[id]; n++) id = 'custom-' + filamentType(base).toLowerCase() + '-' + slug + '-' + n;
    } else if (FILAMENTS[id] && !FILAMENTS[id].custom) return null;
    var c = { id: id, label: label, base: base };
    if (range && +range[1] > +range[0]) c.range = [Math.round(+range[0]), Math.round(+range[1])];
    list.push(c); saveCustomList(list); registerCustom(c);
    renderFilamentOptions();
    return id;
  }
  function removeCustomFilament(id) {
    var list = customList(), left = list.filter(function (c) { return c.id !== id; });
    if (left.length === list.length) return false;
    saveCustomList(left); delete FILAMENTS[id];
    renderFilamentOptions();
    return true;
  }
  /** Both filament lists (the Print card's and the Calibrate panel's): the built-in ones, the owner's, and Add filament... last. */
  function renderFilamentOptions() {
    if (typeof document === 'undefined') return;
    ['slice-set-filament', 'cal-filament'].forEach(function (sid) {
      var sel = document.getElementById(sid);
      if (!sel) return;
      var was = sel.value;
      Array.prototype.slice.call(sel.querySelectorAll('option[data-custom], option[value="' + ADD_VALUE + '"]')).forEach(function (o) { o.remove(); });
      SHIPPED.concat(customList()).forEach(function (c) { if (!FILAMENTS[c.id]) return; var o = document.createElement('option'); o.value = c.id; o.textContent = c.label; o.dataset.custom = '1'; sel.appendChild(o); });
      var add = document.createElement('option'); add.value = ADD_VALUE; add.textContent = '+ Add filament\u2026'; sel.appendChild(add);
      if (was && was !== ADD_VALUE && sel.querySelector('option[value="' + was.replace(/"/g, '') + '"]')) sel.value = was;
    });
  }
  root.nsoCustomFilaments = { importFile: importPresetFile, fromStudio: presetFromStudio, list: customList, add: addCustomFilament, update: updateCustomFilament, remove: removeCustomFilament, type: filamentType, render: renderFilamentOptions,
    label: function (id) { return FILAMENTS[id] ? FILAMENTS[id].label : null; } };

  /* the rows that are a filament's: each the config key the planner reads (the bed's is its plate's, bedKeyOf) */
  var BED_KEYS = { 'Cool Plate': 'cool_plate_temp', 'Engineering Plate': 'eng_plate_temp', 'High Temp Plate': 'hot_plate_temp',
                   'Textured PEI Plate': 'textured_plate_temp', 'Supertack Plate': 'supertack_plate_temp' };
  function bedKeyOf(config) { return BED_KEYS[cfgRaw(config, 'curr_bed_type')] || 'textured_plate_temp'; }

  function filamentOf(id) { return Object.prototype.hasOwnProperty.call(FILAMENTS, id) ? FILAMENTS[id] : FILAMENTS.profile; }
  /* THE LIST'S FILAMENT (the owner, 2026-12-02: "everything that has been tuned on Profile (PLA) is Bambu PLA Basic ... delete the profile PLA
     from the list"). 'profile' - the template's own filament, Bambu's Generic PLA on the A1 mini - stays the engine's default (the checks hold
     it against Studio's Generic PLA slices), but the card's Filament list no longer offers it: a setting, a preset or a reset that names it
     shows Bambu PLA Basic, the PLA the owner loads. */
  var LIST_PLA = 'bambu-pla-basic';
  function listedFilament(id) { var f = filamentOf(id).id; return f === 'profile' ? LIST_PLA : f; }

  /** The filament's Studio keys for this template: { key: value }, only keys the template holds (and the preset's name). */
  function filamentKeys(config, id) {
    var f = filamentOf(id), out = {};
    if (!f.keys) return out;
    var keys = Object.assign({}, f.keys, f.printerKeys ? f.printerKeys(config) : {});
    if (f.process && f.process.bridge_speed != null) keys.bridge_speed = f.process.bridge_speed;
    Object.keys(keys).forEach(function (k) { if (config[k] !== undefined) out[k] = keys[k]; });
    if (config.filament_settings_id !== undefined) out.filament_settings_id = f.studioId(config);
    return out;
  }

  /** What the four filament rows are when empty: the filament's own nozzle, first-layer and bed temperature and max flow on this template. */
  function filamentBase(config, id) {
    var PL = lazy('nso-print-planner.js', 'NSOPrintPlanner');
    if (!config || !PL) return null;
    var keys = filamentKeys(config, id);
    var S = PL.settingsFrom(Object.keys(keys).length ? withOverlay(config, keys) : config);
    var f = filamentOf(id);
    /* A PLATE THE FILAMENT HAS NO TEMPERATURE FOR (Bambu's PETG presets: the Cool Plate 0 - "not for it"; the owner's cool plates take PETG at
       65 on the P1S, 2026-12-11): bedAlt, its Smooth PEI temperature (else its Textured PEI), for Calibrate's bed test to start from */
    var bedAlt = null;
    if (!(S.temp.bedInitial > 0)) {
      ['High Temp Plate', 'Textured PEI Plate'].some(function (pl) {
        var S2 = PL.settingsFrom(withOverlay(config, Object.assign({}, keys, { curr_bed_type: pl })));
        if (S2.temp.bedInitial > 0) { bedAlt = { temp: S2.temp.bedInitial, plate: pl }; return true; }
        return false;
      });
    }
    return Object.assign({ nozzleTemp: S.temp.nozzle, firstTemp: S.temp.nozzleInitial, bedTemp: S.temp.bedInitial, bedAlt: bedAlt, maxFlow: S.filament.maxVolumetric,
             rangeLow: S.temp.rangeLow, rangeHigh: S.temp.rangeHigh,
             flowRatio: S.filament.flow, retractLen: S.retract.length, retractSpeed: S.retract.speed, retractBefore: Math.round(S.retract.beforeWipe * 100), zHop: S.retract.hop,
             /* the bridge's rows: the profile's speed and flow, no bridge temperature - unless the filament brings its own (tune) */
             bridgeSpeed: S.speed.bridge, bridgeFlow: S.filament.bridgeFlow, hangSpeed: null, bridgeTemp: null, coolWait: null, coolPillar: null, speedRamp: null, pa: null, fanMax: null, firstFan: S.fan.firstPct, fanOff: S.fan.closeFirst, firstFlow: null, topFlow: null,
             /* the support's top gap: the profile's, unless the filament brings its own (tune: PETG's 0.33) */
             supTopZ: numOf(cfgRaw(config, 'support_top_z_distance'), SETTINGS_DEFAULT.supTopZ) }, f.tune ? f.tune(config) : {});
  }

  function colourOf(v) { return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : null; }

  /*
   * THE PLATE'S FILAMENTS (the card's Filaments; docs/MULTICOLOR.md "Filaments on the card"): the Filament row is slot 1, the rows under it
   * slots 2, 3 ... (an AMS's), each a filament and a colour; a part prints whole in its slot (the Object list's, model.nsoSlot). A slice with a
   * part in another slot than the first writes the plate's filaments as Studio's project does: every per-filament key a list, one entry a
   * filament (two: a filament's two extruder variants), slot 1 the card's rows, the others their own filament's values; the purge between
   * each pair from their colours (flushVolume); the template's change block and prime tower.
   */
  /* Studio's per-filament keys (its project of the owner's 3-colour pyramid: every list one or two entries a filament) */
  var FIL_KEYS = ["activate_air_filtration", "additional_cooling_fan_speed", "additional_fan_full_speed_layer", "chamber_temperatures", "circle_compensation_speed", "close_additional_fan_first_x_layers", "close_fan_the_first_x_layers", "close_optional_fan_first_x_layers", "complete_print_exhaust_fan_speed", "cool_plate_temp", "cool_plate_temp_initial_layer", "cooling_perimeter_transition_distance", "cooling_slowdown_logic", "counter_coef_1", "counter_coef_2", "counter_coef_3", "counter_limit_max", "counter_limit_min", "default_filament_colour", "diameter_limit", "during_print_exhaust_fan_speed", "enable_overhang_bridge_fan", "enable_pressure_advance", "eng_plate_temp", "eng_plate_temp_initial_layer", "fan_cooling_layer_time", "fan_max_speed", "fan_min_speed", "filament_adhesiveness_category", "filament_change_length", "filament_change_length_nc", "filament_colour_type", "filament_cost", "filament_density", "filament_dev_chamber_drying_bed_temperature", "filament_dev_chamber_drying_time", "filament_dev_drying_cooling_temperature", "filament_diameter", "filament_diameter_map", "filament_end_gcode", "filament_extruder_compatibility", "filament_idle_travel_cooling_enabled", "filament_ids", "filament_is_mixed", "filament_is_support", "filament_metal_stickiness", "filament_minimal_purge_on_wipe_tower", "filament_mixed_components", "filament_mixed_gradient", "filament_mixed_gradient_curve", "filament_mixed_gradient_per_part", "filament_mixed_gradient_range", "filament_mixed_sublayer_ratios", "filament_pre_heating_enabled", "filament_prime_tower_speed_factor_curve", "filament_prime_volume", "filament_prime_volume_nc", "filament_printable", "filament_scarf_gap", "filament_scarf_height", "filament_scarf_length", "filament_scarf_seam_type", "filament_settings_id", "filament_shrink", "filament_soluble", "filament_start_gcode", "filament_tower_interface_pre_extrusion_dist", "filament_tower_interface_pre_extrusion_length", "filament_tower_interface_print_temp", "filament_tower_interface_purge_volume", "filament_tower_ironing_area", "filament_type", "filament_velocity_adaptation_factor", "filament_vendor", "fins_extrude_safe_temp", "first_x_layer_fan_speed", "first_x_layer_optional_fan_speed", "first_x_layer_part_fan_speed", "full_fan_speed_layer", "hole_coef_1", "hole_coef_2", "hole_coef_3", "hole_limit_max", "hole_limit_min", "hot_plate_temp", "hot_plate_temp_initial_layer", "impact_strength_z", "ironing_fan_speed", "min_temperature_when_ec", "no_slow_down_for_cooling_on_outwalls", "nozzle_temperature_range_high", "nozzle_temperature_range_low", "optional_cooling_fan_speed", "optional_fan_full_speed_layer", "overhang_fan_speed", "overhang_fan_threshold", "overhang_threshold_participating_cooling", "pre_start_fan_time", "pressure_advance", "reduce_fan_stop_start_freq", "required_nozzle_HRC", "slow_down_for_layer_cooling", "slow_down_layer_time", "supertack_plate_temp", "supertack_plate_temp_initial_layer", "temperature_vitrification", "textured_plate_temp", "textured_plate_temp_initial_layer", "filament_adaptive_volumetric_speed", "filament_bridge_speed", "filament_cooling_before_tower", "filament_deretraction_speed", "filament_enable_overhang_speed", "filament_extruder_variant", "filament_flow_ratio", "filament_flush_temp", "filament_flush_temp_fast", "filament_flush_volumetric_speed", "filament_long_retractions_when_cut", "filament_max_volumetric_speed", "filament_overhang_1_4_speed", "filament_overhang_2_4_speed", "filament_overhang_3_4_speed", "filament_overhang_4_4_speed", "filament_overhang_totally_speed", "filament_pre_cooling_temperature", "filament_pre_cooling_temperature_nc", "filament_preheat_temperature_delta", "filament_ramming_travel_time", "filament_ramming_travel_time_nc", "filament_ramming_volumetric_speed", "filament_ramming_volumetric_speed_nc", "filament_retract_before_wipe", "filament_retract_length_nc", "filament_retract_length_toolchange", "filament_retract_restart_extra", "filament_retract_restart_extra_toolchange", "filament_retract_when_changing_layer", "filament_retraction_distances_when_cut", "filament_retraction_length", "filament_retraction_minimum_travel", "filament_retraction_speed", "filament_wipe", "filament_wipe_distance", "filament_z_hop", "filament_z_hop_types", "long_retractions_when_ec", "nozzle_temperature", "nozzle_temperature_initial_layer", "override_process_overhang_speed", "retraction_distances_when_ec", "slow_down_min_speed", "volumetric_speed_coefficients"];
  /* the RGB of a colour; the luminance and the hue-saturation Studio's flush calculator compares */
  function rgbOf(c) { c = colourOf(c) || '#FFFFFF'; return [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255]; }
  function hsvOf(r, g, b) {
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
    if (d > 0) h = mx === r ? 60 * (((g - b) / d) % 6) : mx === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
    return [h, mx > 0 ? d / mx : 0, mx];
  }
  /**
   * The purge from one colour to the next, mm^3 - Studio's FlushVolCalculator as its numbers show it: a lighter colour after a darker one
   * purges by the luminance climb (^0.7 x 560), a darker one after a lighter by the drop (x 80), the hue-saturation distance (x 230) on the
   * third side of a 120 deg triangle with it, at least 60, plus the printer's own (P1S 63, A1 mini 90 - Studio's pyramid and the A1 mini
   * template's own matrix, matched to the mm^3).
   */
  function flushVolume(from, to, add) {
    var a = rgbOf(from), b = rgbOf(to), ha = hsvOf(a[0], a[1], a[2]), hb = hsvOf(b[0], b[1], b[2]);
    var lum = function (c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; };
    var la = lum(a), lb = lum(b);
    var rad = Math.PI / 180, dx = Math.cos(ha[0] * rad) * ha[1] * ha[2] - Math.cos(hb[0] * rad) * hb[1] * hb[2], dy = Math.sin(ha[0] * rad) * ha[1] * ha[2] - Math.sin(hb[0] * rad) * hb[1] * hb[2];
    var hs = Math.min(1.2, Math.hypot(dx, dy)), lf;
    if (lb >= la) lf = Math.pow(lb - la, 0.7) * 560;
    else { lf = (la - lb) * 80; hs = Math.min(0.67 * hb[2] + 0.33 * ha[2], hs); }
    var hf = 230 * hs, v = Math.sqrt(hf * hf + lf * lf - 2 * hf * lf * Math.cos(120 * rad));
    return Math.round(Math.max(v, 60) + (add || 0));
  }
  /** The plate's filaments: [{ filament, colour }], slot 1 first (the Filament row and its colour). */
  function cardFilaments(settings, config) {
    var s = settings || {};
    return [{ filament: s.filament, colour: s.colour1 || colourOf(cfgRaw(config, 'filament_colour')) || '#FFFFFF' }].concat(s.extraFil || []);
  }
  /**
   * The plate's filaments written over a one-filament config `cfg1` (the card's rows already in it: slot 1): { config, over } - over, the
   * per-filament keys for the G-code's CONFIG_BLOCK (a key kept per extruder variant gives its first, as Studio writes it).
   */
  function expandFilaments(cfg1, settings) {
    var fil = cardFilaments(settings, cfg1), n = fil.length, cfg = Object.assign({}, cfg1), over = {};
    var add = /A1 mini/i.test(cfgRaw(cfg1, 'printer_model') || '') ? 90 : 63;
    var own = fil.map(function (f, j) { return j === 0 ? cfg1 : withOverlay(cfg1, filamentKeys(cfg1, f.filament)); });
    FIL_KEYS.forEach(function (k) {
      if (!Array.isArray(cfg1[k]) || !cfg1[k].length) return;
      var per = cfg1[k].length, out = [];
      own.forEach(function (c) { var v = Array.isArray(c[k]) ? c[k] : [c[k]]; for (var i = 0; i < per; i++) out.push(String(v[Math.min(i, v.length - 1)])); });
      cfg[k] = out;
      over[k] = per > 1 ? out.filter(function (x, i) { return i % per === 0; }) : out;
    });
    var cols = fil.map(function (f) { return f.colour; });
    cfg.filament_colour = cols.slice(); over.filament_colour = cols.slice();
    if (Array.isArray(cfg1.filament_multi_colour)) cfg.filament_multi_colour = cols.slice();
    if (Array.isArray(cfg1.filament_self_index)) { var per2 = cfg1.filament_self_index.length, si = []; fil.forEach(function (f, j) { for (var i = 0; i < per2; i++) si.push(String(j + 1)); }); cfg.filament_self_index = si; }
    if (Array.isArray(cfg1.filament_map)) cfg.filament_map = fil.map(function () { return '1'; });
    if (Array.isArray(cfg1.flush_volumes_vector)) { var fv = cfg1.flush_volumes_vector.slice(0, 2); cfg.flush_volumes_vector = []; fil.forEach(function () { cfg.flush_volumes_vector = cfg.flush_volumes_vector.concat(fv); }); }
    var mx = [];
    fil.forEach(function (a, i) { fil.forEach(function (b, j) { mx.push(String(i === j ? 0 : flushVolume(a.colour, b.colour, add))); }); });
    cfg.flush_volumes_matrix = mx; over.flush_volumes_matrix = mx;
    /* the prime tower NSO writes: Studio's plain rectangle (its rib wall not yet - the planner refuses one) */
    if (cfgRaw(cfg1, 'prime_tower_rib_wall') === '1') { cfg.prime_tower_rib_wall = '0'; over.prime_tower_rib_wall = '0'; }
    var d = cfg1.different_settings_to_system;
    if (Array.isArray(d) && d.length >= 3) { var mid = []; for (var q = 0; q < n; q++) mid.push(q === 0 ? d[1] : ''); cfg.different_settings_to_system = [d[0]].concat(mid, [d[d.length - 1]]); }
    return { config: cfg, over: over };
  }

  function cfgRaw(config, key) {
    var v = config ? config[key] : null;
    if (Array.isArray(v)) v = v[0];
    return v == null ? '' : String(v).trim();
  }

  function numOf(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; }
  function pctOf(v, d) { var n = parseFloat(String(v == null ? '' : v).replace('%', '')); return isFinite(n) ? n : d; }
  /** The Slice settings a template's project settings hold (the card's starting values). */
  function settingsFromConfig(config) {
    var PL = lazy('nso-print-planner.js', 'NSOPrintPlanner');
    if (!config || !PL) return Object.assign({}, SETTINGS_DEFAULT);
    var eng = PL.engineOptions(config), o = eng.over, D0 = SETTINGS_DEFAULT;
    return Object.assign({
      nozzle: eng.nozzleMm, quality: cfgRaw(config, 'print_settings_id') || null, layer: o.layerMm, walls: o.wallLoops, density: Math.round(o.sparseDensity * 100),
      pattern: PATTERN_FROM_CONFIG[cfgRaw(config, 'sparse_infill_pattern')] || o.sparsePattern,
      surface: o.solidPattern && SURFACE_TO_CONFIG[o.solidPattern] ? o.solidPattern : 'zigzag',
      angle: o.supportThresholdDeg, brim: o.brimType, raft: Math.round(o.raftLayers || 0), raftGap: o.raftContactMm != null ? o.raftContactMm : 0.1, ifaceAngle: 'studio36', interfaceRule: null,
      filament: 'profile', nozzleTemp: null, firstTemp: null, bedTemp: null, maxFlow: null, tempStep: 0, tempBand: 10,
      bridgeSpeed: null, bridgeFlow: null, hangSpeed: null, bridgeFirst: null, flowRatio: null, retractLen: null, retractSpeed: null, retractBefore: null, zHop: null, bridgeTemp: null, bridgeTempFrom: null, coolWait: null, coolPillar: null, pauseAt: [], braceEvery: 0, flowTest: null, supExactGap: false, ifaceWait: 0, speedPct: 100, speedRamp: null,
      pa: null, fanMax: null, firstFan: null, fanOff: null, fanTest: null, paTest: null, retractTest: null, outerSpeedTest: null, innerSpeedTest: null, firstFlow: null, topFlow: null, nozzleMat: null, plateType: cfgRaw(config, 'curr_bed_type') || null,
      /* the support rows start at the PROFILE's values (the owner's: the Print card's rows are the profile's until changed), read off Bambu's own
         keys; a key the profile does not hold is this slicer's own default */
      supDensity: pctOf(cfgRaw(config, 'raft_first_layer_density'), D0.supDensity), supExpand: numOf(cfgRaw(config, 'raft_first_layer_expansion'), D0.supExpand),
      supWalls: numOf(cfgRaw(config, 'tree_support_wall_count'), D0.supWalls), supTopZ: numOf(cfgRaw(config, 'support_top_z_distance'), D0.supTopZ),
      supBottomZ: numOf(cfgRaw(config, 'support_bottom_z_distance'), D0.supBottomZ),
      supBase: SUP_BASE_TO_CONFIG[cfgRaw(config, 'support_base_pattern')] ? cfgRaw(config, 'support_base_pattern') : D0.supBase,
      supBaseSpacing: numOf(cfgRaw(config, 'support_base_pattern_spacing'), D0.supBaseSpacing),
      supAngle: o.supportAngleDeg != null ? o.supportAngleDeg : D0.supAngle,
      supIfacePattern: (function (v) { return v === 'auto' ? 'default' : SUP_IFACE_TO_CONFIG[v] ? v : D0.supIfacePattern; })(cfgRaw(config, 'support_interface_pattern')),
      supIfaceSpacing: o.supportInterfaceSpacingMm != null ? o.supportInterfaceSpacingMm : D0.supIfaceSpacing,
      supExpansion: numOf(cfgRaw(config, 'support_expansion'), D0.supExpansion), supXy: numOf(cfgRaw(config, 'support_object_xy_distance'), D0.supXy),
      supZOverXy: cfgRaw(config, 'top_z_overrides_xy_distance') === '1', supFirstGap: numOf(cfgRaw(config, 'support_object_first_layer_gap'), D0.supFirstGap),
      supBridge: numOf(cfgRaw(config, 'max_bridge_length'), D0.supBridge), supIndep: cfgRaw(config, 'independent_support_layer_height') !== '0',
      studioSupports: cfgRaw(config, 'enable_support') === '1',
      /* the wall generator and Arachne's levers, the profile's (both real profiles: classic, Studio's defaults for the rest) */
      wallGen: cfgRaw(config, 'wall_generator') === 'arachne' ? 'arachne' : 'classic',
      wallAngle: numOf(cfgRaw(config, 'wall_transition_angle'), D0.wallAngle), wallFilter: pctOf(cfgRaw(config, 'wall_transition_filter_deviation'), D0.wallFilter),
      wallTransLen: pctOf(cfgRaw(config, 'wall_transition_length'), D0.wallTransLen), wallDist: numOf(cfgRaw(config, 'wall_distribution_count'), D0.wallDist),
      minWall: pctOf(cfgRaw(config, 'min_bead_width'), D0.minWall), minFeature: pctOf(cfgRaw(config, 'min_feature_size'), D0.minFeature),
      topLayers: o.topShellLayers, topThick: o.topShellThicknessMm, botLayers: o.bottomShellLayers, botThick: o.bottomShellThicknessMm,
      vase: !!o.spiralMode,
      colour1: null, extraFil: [],
      project: null
    }, EXTRA_ROWS.reduce(function (m, R) { m[R.key] = extraFromConfig(config, R); return m; }, {}));
  }

  /** A project's changes as the settings carry them: { file, keys: { key: 'value' } } (each value a string, a list's first), or null. */
  function projectOf(pj) {
    if (!pj || !pj.keys || typeof pj.keys !== 'object') return null;
    var keys = {};
    Object.keys(pj.keys).forEach(function (k) { var v = pj.keys[k]; if (Array.isArray(v)) v = v[0]; if (v != null) keys[k] = String(v); });
    return { file: String(pj.file || ''), keys: keys };
  }

  /* KEYS A PROJECT NEVER HANDS OVER: what names the presets, and what is the printer's or the plate's own - the card's printer profile keeps
     those (its start and end G-code, its bed). Only the process's changes are taken (different_settings_to_system, first entry). */
  var PROJECT_SKIP = /^(print_settings_id|inherits|compatible_printers|compatible_printers_condition|from|name|version|printer_|machine_|bed_|curr_bed_type|first_layer_print_sequence|other_layers_print_sequence)/;

  /**
   * The Studio project the plate's parts came from (the file their pieces were opened from, when the import kept its project settings -
   * app-core.js import3MF), and what the Print card takes from it: { file, keys, preset, printer, filament, objects } or null when the
   * parts are not all one project's.
   *   keys      the process settings the project changed from its system preset (different_settings_to_system, first entry): each as
   *             the project has it - what Studio sliced it with
   *   preset    its process preset (print_settings_id); printer its printer_model; filament its filament_settings_id
   *   objects   the objects with settings of their own (Studio's Objects tab), [{ name, keys }]: not taken - this slicer slices a plate
   *             with one set of settings
   */
  function plateProject() {
    var reg = root && root.nsoProjects;
    if (!reg || typeof state === 'undefined' || !state || !state.placed) return null;
    var files = [];
    state.placed.forEach(function (p) {
      var m = p && (state.models || []).find(function (x) { return x && x.id === p.sourceId; });
      if (!m || m.nsoSupport) return;
      var f = m.sourceFile || null;
      if (files.indexOf(f) < 0) files.push(f);
    });
    if (files.length !== 1 || !files[0] || !reg[files[0]]) return null;
    var cfg = reg[files[0]].config || {}, diffs = cfg.different_settings_to_system;
    var list = Array.isArray(diffs) && diffs[0] ? String(diffs[0]).split(';').filter(Boolean) : [];
    var keys = {};
    list.forEach(function (k) { if (!PROJECT_SKIP.test(k) && cfg[k] != null) keys[k] = Array.isArray(cfg[k]) ? String(cfg[k][0]) : String(cfg[k]); });
    return { file: files[0], keys: keys, preset: cfgRaw(cfg, 'print_settings_id'), printer: cfgRaw(cfg, 'printer_model'), filament: cfgRaw(cfg, 'filament_settings_id'),
             objects: (reg[files[0]].objects || []).map(function (o) { return { name: o.name, keys: Object.keys(o.keys) }; }) };
  }

  // ---- nozzle and quality (docs/PRINT-CARD.md "Nozzle and quality") ------------------------------------------------------------------
  //
  // The owner's nozzles: the A1 mini's 0.2 / 0.4 / 0.6 / 0.8, the P1S's 0.2 / 0.4 / 0.6. The templates are 0.4 projects at "0.20mm Standard";
  // another nozzle is Bambu's printer preset for it laid over the template (nso-bambu-presets.js machine[nozzle]: nozzle_diameter, the layer
  // limits, the retraction ...), and a quality is Bambu's process preset laid over that (what it changes of 0.20mm Standard). The card's rows
  // then start at the result, as they start at the profile's own values; a row moved off it is written over it as before.
  function presetsOf() { return lazy('nso-bambu-presets.js', 'NSO_BAMBU_PRESETS'); }
  function printerKeyOf(config) { var m = cfgRaw(config, 'printer_model'); return /A1 mini/i.test(m) ? 'a1mini' : /P1S/i.test(m) ? 'p1s' : null; }
  function nozzleName(n) { var v = parseFloat(n); return isFinite(v) ? String(Math.round(v * 10) / 10) : '0.4'; }
  /** The nozzles a template's printer has a preset for (the template's own when there is no table). */
  function nozzlesOf(config) {
    var P = presetsOf(), pk = printerKeyOf(config);
    return P && pk && P[pk] ? P[pk].nozzles.slice() : [nozzleName(cfgRaw(config, 'nozzle_diameter') || '0.4')];
  }
  /** Bambu's quality presets for this printer and nozzle: [{ name, layer }], finest first; the nozzle's standard one is `standard`. */
  function qualitiesOf(config, nozzle) {
    var P = presetsOf(), pk = printerKeyOf(config), D = P && pk ? P[pk] : null, nz = nozzleName(nozzle);
    if (!D) return [];
    return D.process.filter(function (q) { return q.nozzle === nz; }).map(function (q) { return { name: q.name, layer: q.layer, standard: q.name === D.standard[nz] }; });
  }
  /** The config keys a nozzle and a quality preset write over the template: { key: value } (each value the preset's first, as the rows write). */
  function qualityOverlay(config, nozzle, quality) {
    var P = presetsOf(), pk = printerKeyOf(config), D = P && pk ? P[pk] : null, nz = nozzleName(nozzle), out = {};
    if (!D || D.nozzles.indexOf(nz) < 0) return out;
    var first = function (v) { return Array.isArray(v) ? String(v[0]) : String(v); };
    var put = function (k, v) { if (config[k] === undefined || k.charAt(0) === '_') return; v = first(v); if (cfgRaw(config, k) !== v) out[k] = v; };
    if (nz !== '0.4') {
      Object.keys(D.machine[nz] || {}).forEach(function (k) { put(k, D.machine[nz][k]); });
      /* ...and the nozzle's names where Studio's own file has them (the owner's Studio slices at 0.2 / 0.6 / 0.8, 2026-11-25) */
      put('printer_variant', nz); put('extruder_nozzle_diameter', nz); put('default_print_profile', D.standard[nz]);
    }
    var q = D.process.filter(function (p) { return p.nozzle === nz && p.name === quality; })[0] || D.process.filter(function (p) { return p.name === D.standard[nz]; })[0];
    /* NSO's baseline support gap (nsoBaseline: 0.33) stays over the fine presets' own (0.06 - 0.18, a layer's height): the owner's 0.33 is
       where the tree tips stop welding on, whatever the layer */
    var keepGap = Math.abs(numOf(cfgRaw(config, 'support_top_z_distance'), 0) - 0.33) < 1e-9;
    if (q) { Object.keys(q.keys).forEach(function (k) { if (!(keepGap && k === 'support_top_z_distance')) put(k, q.keys[k]); }); put('print_settings_id', q.name); }
    /* a 0.2 nozzle melts little: Bambu's Generic presets for it hold PLA to 1.6 mm^3/s and PETG to 1 */
    if (nz === '0.2' && P.flow02) {
      /* Bambu's own PLA Basic 0.2 preset allows 2 (the owner's Studio slices at 0.2, both printers); Generic PLA 1.6, PETG 1 */
      var cap = /^Bambu PLA Basic/.test(cfgRaw(config, 'filament_settings_id')) ? 2 : P.flow02[cfgRaw(config, 'filament_type')] || 1;
      var had = numOf(cfgRaw(config, 'filament_max_volumetric_speed'), cap);
      if (had > cap) out.filament_max_volumetric_speed = String(cap);
    }
    return out;
  }
  /** The template as the nozzle and quality make it - what the card's rows start at. */
  function presetConfig(config, nozzle, quality) { var o = qualityOverlay(config, nozzle, quality); return Object.keys(o).length ? withOverlay(config, o) : config; }

  /** The settings, each clamped to what its row takes. */
  /** A calibration band row - "start, step, every mm" - as [start, step, every], each clamped; null when off (no start). */
  function bandTriple(v, lo, hi, dp, stepLo, stepHi, stepDp) {
    var a = (Array.isArray(v) ? v : String(v == null ? '' : v).split(/[\s,;]+/)).map(parseFloat).filter(function (x) { return isFinite(x); });
    if (!a.length) return null;
    var r = function (x, d) { var k = Math.pow(10, d); return Math.round(x * k) / k; };
    return [r(Math.max(lo, Math.min(hi, a[0])), dp), a.length > 1 ? r(Math.max(stepLo, Math.min(stepHi, a[1])), stepDp) : 0,
            a.length > 2 && a[2] > 0 ? r(Math.max(0.5, Math.min(50, a[2])), 1) : 5];
  }
  /**
   * LAYER EDITS (G-scope's Layer edit, the owner 2026-12-19: "turn a layer of solid infill into sparse infill, or change the direction of
   * line path of a layer, so I can experiment"): [{ fromZ, toZ, fill: 'solid'|'sparse'|null, density (%)|null, angleDeg|null }], each a
   * range of layers by print Z. Kept per plate (layerEditsBy), they ride into the slice as nso_layer_edits and are part of the settings,
   * so a slice made before an edit reads as changed.
   */
  function cleanLayerEdits(v) {
    if (!Array.isArray(v)) return [];
    var r3 = function (x) { return Math.round(x * 1000) / 1000; };
    var at = function (p) { return Array.isArray(p) && p.length === 2 && isFinite(+p[0]) && isFinite(+p[1]) ? [Math.round(+p[0] * 100) / 100, Math.round(+p[1] * 100) / 100] : null; };
    return v.filter(function (e) { return e && isFinite(+e.fromZ) && isFinite(+e.toZ) && (e.fill === 'solid' || e.fill === 'sparse' || +e.density > 0 || (e.angleDeg != null && e.angleDeg !== '' && isFinite(+e.angleDeg)) || at(e.startAt) || at(e.waveFrom) || +e.speedPct > 0 ||
      +e.flowPct > 0 || PATTERN_TO_CONFIG[e.sparsePattern] || SURFACE_TO_CONFIG[e.solidPattern] || +e.widthMm > 0); })
      .slice(0, 50).map(function (e) {
        return { fromZ: r3(Math.min(+e.fromZ, +e.toZ)), toZ: r3(Math.max(+e.fromZ, +e.toZ)), fill: e.fill === 'solid' || e.fill === 'sparse' ? e.fill : null,
                 density: +e.density > 0 ? Math.round(Math.min(100, +e.density)) : null,
                 angleDeg: e.angleDeg != null && e.angleDeg !== '' && isFinite(+e.angleDeg) ? ((Math.round(+e.angleDeg) % 180) + 180) % 180 : null,
                 startAt: at(e.startAt), waveFrom: at(e.waveFrom), speedPct: +e.speedPct > 0 ? Math.round(Math.max(5, Math.min(300, +e.speedPct))) : null,
                 /* the stack editor's (G-scope, 2026-12-26): one line type's speed and flow, the stack's patterns, its infill's line width */
                 feature: typeof e.feature === 'string' && e.feature ? e.feature.slice(0, 60) : null,   /* (the edit's own line type: its speed and flow are that type's alone, and the stack editor finds the edit again by it) */
                 flowPct: +e.flowPct > 0 && Math.round(+e.flowPct) !== 100 ? Math.round(Math.max(50, Math.min(150, +e.flowPct))) : null,
                 sparsePattern: PATTERN_TO_CONFIG[e.sparsePattern] && e.sparsePattern !== 'lightning' && e.sparsePattern !== 'adaptivecubic' ? e.sparsePattern : null,
                 solidPattern: SURFACE_TO_CONFIG[e.solidPattern] ? e.solidPattern : null,
                 widthMm: +e.widthMm > 0 ? Math.round(Math.max(0.2, Math.min(1.2, +e.widthMm)) * 100) / 100 : null };
      });
  }
  var layerEditsBy = {};
  function layerEditsNow() { return cleanLayerEdits(layerEditsBy[plateId()] || []); }
  function cleanSettings(s) {
    s = s || {};
    var n = function (v, d, lo, hi) { v = parseFloat(v); return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
    /* a filament row: a number in its range, or null (empty: the filament's own value) */
    var opt = function (v, lo, hi, dp) { v = parseFloat(v); if (!isFinite(v)) return null; var k = Math.pow(10, dp); return Math.round(Math.max(lo, Math.min(hi, v)) * k) / k; };
    var D = SETTINGS_DEFAULT, r2 = function (v) { return Math.round(v * 100) / 100; };
    return Object.assign({
      nozzle: n(s.nozzle, D.nozzle, 0.1, 2),
      quality: typeof s.quality === 'string' && s.quality ? s.quality : null,   /* Bambu's quality preset by name; null: the nozzle's standard */
      layer: Math.round(n(s.layer, D.layer, 0.05, 0.3) * 1000) / 1000,
      walls: Math.round(n(s.walls, D.walls, 0, 10)),   /* 0: no walls, the infill to the outline (Studio's wall_loops = 0) */
      density: Math.round(n(s.density, D.density, 0, 100)),
      pattern: s.pattern === 'rectilinear' ? 'zigzag' : PATTERN_TO_CONFIG[s.pattern] ? s.pattern : D.pattern,   /* rectilinear: Bambu's name for zigzag */
      surface: s.surface === 'rectilinear' ? 'zigzag' : SURFACE_TO_CONFIG[s.surface] ? s.surface : D.surface,
      angle: Math.round(n(s.angle, D.angle, 1, 89)),
      brim: BRIM_TO_CONFIG[s.brim] ? s.brim : D.brim,
      raft: Math.round(n(s.raft, D.raft, 0, 30)),
      raftGap: Math.round(n(s.raftGap, D.raftGap, 0, 1) * 100) / 100,
      ifaceAngle: IFACE_ANGLES[s.ifaceAngle] ? s.ifaceAngle : D.ifaceAngle,
      interfaceRule: s.interfaceRule === 'column' ? 'column' : null,
      filament: filamentOf(s.filament).id,
      nozzleTemp: opt(s.nozzleTemp, 170, 300, 0), firstTemp: opt(s.firstTemp, 170, 300, 0), bedTemp: opt(s.bedTemp, 0, 110, 0),
      maxFlow: opt(s.maxFlow, 0.5, 40, 2),
      tempStep: Math.round(n(s.tempStep, D.tempStep, -25, 25)), tempBand: Math.round(n(s.tempBand, D.tempBand, 1, 100) * 10) / 10,
      bridgeSpeed: opt(s.bridgeSpeed, 1, 300, 1), bridgeFlow: opt(s.bridgeFlow, 0.5, 1.75, 2), hangSpeed: opt(s.hangSpeed, 1, 300, 1), bridgeFirst: s.bridgeFirst === true || s.bridgeFirst === 'on' ? true : s.bridgeFirst === false || s.bridgeFirst === 'off' ? false : null,
      flowRatio: opt(s.flowRatio, 0.4, 1.2, 3), retractLen: opt(s.retractLen, 0, 3, 2), retractSpeed: opt(s.retractSpeed, 5, 80, 0), retractBefore: opt(s.retractBefore, 0, 100, 0), zHop: opt(s.zHop, 0, 2, 2),
      bridgeTemp: (function (v) { v = parseFloat(v); return !isFinite(v) ? null : v <= 0 ? 0 : Math.round(Math.max(170, Math.min(300, v))); })(s.bridgeTemp),   /* 0: none */
      bridgeTempFrom: (function (v) { v = parseFloat(v); return !isFinite(v) || v < 2 ? null : Math.round(Math.min(100000, v)); })(s.bridgeTempFrom),   /* under 2: none */
      layerEdits: cleanLayerEdits(s.layerEdits),
      pauseAt: (Array.isArray(s.pauseAt) ? s.pauseAt : String(s.pauseAt == null ? '' : s.pauseAt).split(/[\s,;]+/)).map(parseFloat)
        .filter(function (h) { return isFinite(h) && h > 0 && h < 1000; }).map(function (h) { return Math.round(h * 100) / 100; })
        .sort(function (a, b) { return a - b; }).filter(function (h, i, a) { return !i || h !== a[i - 1]; }).slice(0, 20),
      flowTest: (function (v) {
        var a = (Array.isArray(v) ? v : String(v == null ? '' : v).split(/[\s,;]+/)).map(parseFloat).filter(function (x) { return isFinite(x); });
        if (a.length < 1 || !(a[0] > 0)) return null;
        return [Math.min(60, a[0]), a.length > 1 ? Math.max(-20, Math.min(20, a[1])) : 1, a.length > 2 && a[2] > 0 ? Math.max(0.5, Math.min(50, a[2])) : 5];
      })(s.flowTest),
      supExactGap: s.supExactGap === true || s.supExactGap === 'on',
      ifaceWait: (function (v) { v = parseFloat(v); return !isFinite(v) || v <= 0 ? 0 : Math.round(Math.min(120, v)); })(s.ifaceWait),
      braceEvery: (function (v) { v = parseFloat(v); return !isFinite(v) || v <= 0 ? 0 : Math.round(Math.max(1, Math.min(50, v)) * 10) / 10; })(s.braceEvery),
      coolPillar: s.coolPillar === true || s.coolPillar === 'on' ? true : s.coolPillar === false || s.coolPillar === 'off' ? false : null,
      coolWait: (function (v) { v = parseFloat(v); return !isFinite(v) ? null : v <= 0 ? 0 : Math.round(Math.min(60, v) * 10) / 10; })(s.coolWait),   /* 0: none */
      speedPct: (function (v) { v = parseFloat(v); return !isFinite(v) || v <= 0 ? 100 : Math.round(Math.max(10, Math.min(300, v))); })(s.speedPct),
      speedRamp: (function (v) { v = parseFloat(v); return !isFinite(v) ? null : v <= 0 ? 0 : Math.round(Math.min(100, Math.max(1, v))); })(s.speedRamp),   /* 0: none */
      pa: opt(s.pa, 0, 2, 4), fanMax: opt(s.fanMax, 0, 100, 0), firstFan: opt(s.firstFan, 0, 100, 0), fanOff: opt(s.fanOff, 0, 20, 0), firstFlow: opt(s.firstFlow, 50, 150, 0), firstFlowRatio: opt(s.firstFlowRatio, 0.4, 1.2, 3), topFlow: opt(s.topFlow, 0.5, 1.5, 3), nozzleMat: s.nozzleMat === 'hardened' || s.nozzleMat === 'stainless' ? s.nozzleMat : null,
      plateType: Object.prototype.hasOwnProperty.call(BED_KEYS, s.plateType) ? s.plateType : null,
      fanTest: bandTriple(s.fanTest, 0, 100, 0, -50, 50, 0),
      paTest: bandTriple(s.paTest, 0, 2, 4, -0.5, 0.5, 4),
      retractTest: bandTriple(s.retractTest, 0, 10, 2, -2, 2, 2),
      outerSpeedTest: bandTriple(s.outerSpeedTest, 1, 2000, 0, -500, 500, 0),
      innerSpeedTest: bandTriple(s.innerSpeedTest, 1, 2000, 0, -500, 500, 0),
      supDensity: Math.round(n(s.supDensity, D.supDensity, 10, 100)),
      supExpand: (function (v) { return v < 0 ? -1 : r2(v); })(n(s.supExpand, D.supExpand, -1, 10)),
      supWalls: Math.round(n(s.supWalls, D.supWalls, -1, 5)),
      supTopZ: r2(n(s.supTopZ, D.supTopZ, 0, 2)), supBottomZ: r2(n(s.supBottomZ, D.supBottomZ, 0, 2)),
      supBase: SUP_BASE_TO_CONFIG[s.supBase] ? s.supBase : D.supBase,
      supBaseSpacing: r2(n(s.supBaseSpacing, D.supBaseSpacing, 0.5, 20)),
      supAngle: Math.round(n(s.supAngle, D.supAngle, 0, 180)),
      supIfacePattern: s.supIfacePattern === 'auto' ? 'default' : SUP_IFACE_TO_CONFIG[s.supIfacePattern] ? s.supIfacePattern : D.supIfacePattern,
      supIfaceSpacing: r2(n(s.supIfaceSpacing, D.supIfaceSpacing, 0, 5)),
      supExpansion: r2(n(s.supExpansion, D.supExpansion, -2, 5)),
      supXy: r2(n(s.supXy, D.supXy, 0, 3)),
      supZOverXy: s.supZOverXy === true || s.supZOverXy === 'true' || s.supZOverXy === '1' || s.supZOverXy === 1,
      supFirstGap: r2(n(s.supFirstGap, D.supFirstGap, 0, 3)),
      supBridge: r2(n(s.supBridge, D.supBridge, 0, 100)),
      supIndep: !(s.supIndep === false || s.supIndep === 'false' || s.supIndep === '0' || s.supIndep === 0),
      vase: s.vase === true || s.vase === 'true' || s.vase === '1' || s.vase === 1,
      studioSupports: s.studioSupports === true,
      wallGen: s.wallGen === 'arachne' ? 'arachne' : 'classic',
      wallAngle: Math.round(n(s.wallAngle, D.wallAngle, 1, 59)),
      wallFilter: Math.round(n(s.wallFilter, D.wallFilter, 0, 100)),
      wallTransLen: Math.round(n(s.wallTransLen, D.wallTransLen, 1, 500)),
      wallDist: Math.round(n(s.wallDist, D.wallDist, 1, 10)),
      minWall: Math.round(n(s.minWall, D.minWall, 5, 100)),
      minFeature: Math.round(n(s.minFeature, D.minFeature, 0, 100)),
      topLayers: Math.round(n(s.topLayers, D.topLayers, 0, 100)), topThick: r2(n(s.topThick, D.topThick, 0, 20)),
      botLayers: Math.round(n(s.botLayers, D.botLayers, 0, 100)), botThick: r2(n(s.botThick, D.botThick, 0, 20)),
      colour1: colourOf(s.colour1),
      extraFil: (Array.isArray(s.extraFil) ? s.extraFil : []).slice(0, 15).map(function (f) { return { filament: filamentOf(f && f.filament).id, colour: colourOf(f && f.colour) || '#FFFFFF' }; }),
      project: projectOf(s.project)
    }, EXTRA_ROWS.reduce(function (m, R) {
      /* (a setting saved before the three surface rows had one, surface, for all three) */
      var v = s[R.key] != null && (s[R.key] !== '' || R.kind === 'text' || R.kind === 'nums') ? s[R.key] : R.kind === 'surface' && s.surface ? s.surface : null;
      m[R.key] = extraClean(R, v, D[R.key]);
      return m;
    }, {}));
  }

  /**
   * { config key: value } for every setting that differs from the template's own (only those:
   * an untouched card slices exactly as the template does). Throws on a nozzle the profile is not.
   */
  function configOverlay(config, settings) {
    /* A PROJECT'S CHANGES FIRST: every key it changed, as it has it - the rows then start at the project's values, and a row moved off
       one writes its own over it */
    var s = cleanSettings(settings), proj = s.project ? s.project.keys : null, out = {};
    /* THE PLATE (curr_bed_type; the owner, 2026-12-04: a smooth plate or tape for clear PETG): the bed's temperature keys are the plate's
       (bedKeyOf), the start's texture offset follows it (nso-print-planner.js thaw), and the file names it */
    if (s.plateType && s.plateType !== cfgRaw(config, 'curr_bed_type')) { out.curr_bed_type = s.plateType; config = Object.assign({}, config, { curr_bed_type: s.plateType }); }
    /* THE NOZZLE AND THE QUALITY FIRST (qualityOverlay): Bambu's printer preset for the nozzle and its quality preset over the template - none
       when they are the template's own (an untouched card writes nothing) */
    var nz = nozzleName(s.nozzle), tplNz = nozzleName(cfgRaw(config, 'nozzle_diameter') || '0.4');
    if (nozzlesOf(config).indexOf(nz) < 0) throw new Error('This printer has no ' + nz + ' mm nozzle profile (' + nozzlesOf(config).join(' / ') + ' mm).');
    if (nz !== tplNz || (s.quality && s.quality !== cfgRaw(config, 'print_settings_id'))) Object.assign(out, qualityOverlay(config, nz, s.quality));
    if (proj) Object.keys(proj).forEach(function (k) { if (cfgRaw(config, k) !== proj[k].trim()) out[k] = proj[k]; });
    var base = settingsFromConfig(Object.keys(out).length ? withOverlay(config, out) : config);
    if (Math.abs(s.layer - base.layer) > 1e-6) out.layer_height = String(s.layer);
    if (s.walls !== base.walls) out.wall_loops = String(s.walls);
    if (s.density !== base.density) out.sparse_infill_density = s.density + '%';
    if (s.layerEdits && s.layerEdits.length) out.nso_layer_edits = JSON.stringify(s.layerEdits.map(function (e) {
      return { fromZ: e.fromZ, toZ: e.toZ, fill: e.fill, density: e.density ? e.density / 100 : null, angleDeg: e.angleDeg, startAt: e.startAt, waveFrom: e.waveFrom, speedPct: e.speedPct,
               feature: e.feature, flowPct: e.flowPct, sparsePattern: e.sparsePattern, solidPattern: e.solidPattern, widthMm: e.widthMm };
    }));
    if (s.pattern !== base.pattern) {
      out.sparse_infill_pattern = PATTERN_TO_CONFIG[s.pattern];
    }
    /* the surfaces, their densities and paint penetration, the line widths: each by its Studio key, when moved off the profile's */
    EXTRA_ROWS.forEach(function (R) { var a = s[R.key], b = base[R.key]; if (R.kind === 'mm' || R.kind === 'num' ? Math.abs(a - b) > 1e-6 : a !== b) out[R.cfg] = extraWrite(R, a); });
    if (s.angle !== base.angle) out.support_threshold_angle = String(s.angle);
    if (s.brim !== base.brim) out.brim_type = BRIM_TO_CONFIG[s.brim];
    if (s.raft !== base.raft) out.raft_layers = String(s.raft);
    if (Math.abs(s.raftGap - base.raftGap) > 1e-6) out.raft_contact_distance = String(s.raftGap);
    /* the support rows, by Bambu's keys: only one that differs from what the card started at */
    if (s.supDensity !== base.supDensity) out.raft_first_layer_density = s.supDensity + '%';
    if (s.supExpand !== base.supExpand) out.raft_first_layer_expansion = String(s.supExpand);
    if (s.supWalls !== base.supWalls) out.tree_support_wall_count = String(s.supWalls);
    if (Math.abs(s.supTopZ - base.supTopZ) > 1e-6) out.support_top_z_distance = String(s.supTopZ);
    if (Math.abs(s.supBottomZ - base.supBottomZ) > 1e-6) out.support_bottom_z_distance = String(s.supBottomZ);
    if (s.supBase !== base.supBase) out.support_base_pattern = SUP_BASE_TO_CONFIG[s.supBase];
    if (Math.abs(s.supBaseSpacing - base.supBaseSpacing) > 1e-6) out.support_base_pattern_spacing = String(s.supBaseSpacing);
    if (s.supAngle !== base.supAngle) out.support_angle = String(s.supAngle);
    if (s.supIfacePattern !== base.supIfacePattern) out.support_interface_pattern = SUP_IFACE_TO_CONFIG[s.supIfacePattern];
    if (Math.abs(s.supIfaceSpacing - base.supIfaceSpacing) > 1e-6) out.support_interface_spacing = String(s.supIfaceSpacing);
    if (Math.abs(s.supExpansion - base.supExpansion) > 1e-6) out.support_expansion = String(s.supExpansion);
    if (Math.abs(s.supXy - base.supXy) > 1e-6) out.support_object_xy_distance = String(s.supXy);
    if (s.supZOverXy !== base.supZOverXy) out.top_z_overrides_xy_distance = s.supZOverXy ? '1' : '0';
    if (Math.abs(s.supFirstGap - base.supFirstGap) > 1e-6) out.support_object_first_layer_gap = String(s.supFirstGap);
    if (Math.abs(s.supBridge - base.supBridge) > 1e-6) out.max_bridge_length = String(s.supBridge);
    if (s.supIndep !== base.supIndep) out.independent_support_layer_height = s.supIndep ? '1' : '0';
    /* STUDIO'S OWN SUPPORTS OFF (the owner, 2026-12-08: "Supports are ticked on in the slice, when loading in studio. Not showing anything ticked
       in print card"): both templates are projects sliced with tree supports (enable_support 1). NSO's supports are parts of the plate (the
       Supports card's), never Studio's generator - the card's slice and its project say so, so Studio opening the project adds none of its own */
    if (s.studioSupports !== base.studioSupports) out.enable_support = s.studioSupports ? '1' : '0';
    /* the wall generator and Arachne's levers, by Studio's keys (a percentage of the nozzle, as Studio writes it) */
    if (s.wallGen !== base.wallGen) out.wall_generator = s.wallGen;
    if (s.wallAngle !== base.wallAngle) out.wall_transition_angle = String(s.wallAngle);
    if (s.wallFilter !== base.wallFilter) out.wall_transition_filter_deviation = s.wallFilter + '%';
    if (s.wallTransLen !== base.wallTransLen) out.wall_transition_length = s.wallTransLen + '%';
    if (s.wallDist !== base.wallDist) out.wall_distribution_count = String(s.wallDist);
    if (s.minWall !== base.minWall) out.min_bead_width = s.minWall + '%';
    if (s.minFeature !== base.minFeature) out.min_feature_size = s.minFeature + '%';
    /* the shells, by Studio's keys */
    if (s.topLayers !== base.topLayers) out.top_shell_layers = String(s.topLayers);
    if (Math.abs(s.topThick - base.topThick) > 1e-6) out.top_shell_thickness = String(s.topThick);
    if (s.botLayers !== base.botLayers) out.bottom_shell_layers = String(s.botLayers);
    if (Math.abs(s.botThick - base.botThick) > 1e-6) out.bottom_shell_thickness = String(s.botThick);
    /* SPIRAL VASE, as Studio writes it: spiral_mode, and the one wall, no infill and no top it forces (the slicer forces them too), so
       Studio opening the file shows the vase it was sliced as */
    if (s.vase !== !!base.vase) out.spiral_mode = s.vase ? '1' : '0';
    if (s.vase) { out.wall_loops = '1'; out.sparse_infill_density = '0%'; out.top_shell_layers = '0'; out.top_shell_thickness = '0'; }
    /* FIRST LAYER and TOP SURFACE FLOW as Studio names them (its dev-mode Initial layer / Top surface flow ratio), so the file reads as
       Studio's would; the planner applies them either way */
    if (s.firstFlow != null && config.initial_layer_flow_ratio !== undefined) {
      var ifr = String(firstLayerK(config, s, s.firstFlow));
      if (cfgRaw(config, 'initial_layer_flow_ratio') !== ifr) out.initial_layer_flow_ratio = ifr;
    }
    if (s.topFlow != null && config.top_solid_infill_flow_ratio !== undefined) {
      var tfr = String(+s.topFlow.toFixed(4));
      if (cfgRaw(config, 'top_solid_infill_flow_ratio') !== tfr) out.top_solid_infill_flow_ratio = tfr;
    }
    /* PRESSURE ADVANCE AS THE FILAMENT'S OWN SETTING (the owner, 2026-12-07, trying the Unlayered slicer: "I think Bambu doesn't honor the
       pressure advance settings"): the slice writes it as M900 in the G-code; a project file carries it as Studio's enable_pressure_advance /
       pressure_advance, so a slicer opening the project uses it. Not while the PA test steps it. */
    if (s.pa != null && !s.paTest && config.pressure_advance !== undefined) {
      if (cfgRaw(config, 'enable_pressure_advance') !== '1') out.enable_pressure_advance = '1';
      if (cfgRaw(config, 'pressure_advance') !== String(s.pa)) out.pressure_advance = String(s.pa);
    }
    /* THE NOZZLE'S MATERIAL: nozzle_type, where the template has the key (the A1 mini's does; the P1S project does not) - Studio checks it against
       the filament's required_nozzle_HRC (Bambu PLA Glow's 40) and the printer against the nozzle it has */
    if (s.nozzleMat && config.nozzle_type !== undefined) {
      var nt = s.nozzleMat === 'hardened' ? 'hardened_steel' : 'stainless_steel';
      if (cfgRaw(config, 'nozzle_type') !== nt) out.nozzle_type = nt;
    }
    /* the filament: its own keys, then the rows that differ from its own values */
    var fk = filamentKeys(config, s.filament);
    Object.keys(fk).forEach(function (k) { if (cfgRaw(config, k) !== fk[k]) out[k] = fk[k]; });
    var rowless = presetParts(config, s.filament).rowless;
    Object.keys(rowless).forEach(function (k) { if (out[k] === undefined) out[k] = rowless[k]; });
    /* ...and its colour (the card's swatch): the file names it, Studio and the printer show it */
    if (s.colour1 && config.filament_colour !== undefined && cfgRaw(config, 'filament_colour') !== s.colour1) out.filament_colour = s.colour1;
    var fb = filamentBase(config, s.filament);
    if (fb) {
      var bk = bedKeyOf(config);
      if (s.nozzleTemp != null && s.nozzleTemp !== fb.nozzleTemp) out.nozzle_temperature = String(s.nozzleTemp);
      if (s.firstTemp != null && s.firstTemp !== fb.firstTemp) out.nozzle_temperature_initial_layer = String(s.firstTemp);
      if (s.bedTemp != null && s.bedTemp !== fb.bedTemp) { out[bk] = String(s.bedTemp); out[bk + '_initial_layer'] = String(s.bedTemp); }
      if (s.maxFlow != null && Math.abs(s.maxFlow - fb.maxFlow) > 1e-6) out.filament_max_volumetric_speed = String(s.maxFlow);
      /* the filament's own flow ratio, retraction and z-hop: Studio's filament keys (its "setting overrides": the printer's keys are left as
         they are, as Studio leaves them - its TPU slice retracts 0.4 with retraction_length = 0.8 in the file) */
      if (s.flowRatio != null && Math.abs(s.flowRatio - fb.flowRatio) > 1e-6) out.filament_flow_ratio = String(s.flowRatio);
      if (s.retractLen != null && Math.abs(s.retractLen - fb.retractLen) > 1e-6) out.filament_retraction_length = String(s.retractLen);
      if (s.retractBefore != null && s.retractBefore !== fb.retractBefore) out.filament_retract_before_wipe = s.retractBefore + '%';
      if (s.retractSpeed != null && s.retractSpeed !== fb.retractSpeed) { out.filament_retraction_speed = String(s.retractSpeed); out.filament_deretraction_speed = String(s.retractSpeed); }
      if (s.zHop != null && Math.abs(s.zHop - fb.zHop) > 1e-6) out.filament_z_hop = String(s.zHop);
      /* THE FIRST LAYERS' FAN (the owner, 2026-12-08: "the matte likes more cooling than the standard petg on the initial layers"): how many
         layers the filament holds its own fan back (Studio's close_fan_the_first_x_layers) and the fan those layers get instead of none
         (Studio's first_x_layer_fan_speed; Bambu's filaments ship 0). Find them with Calibrate, Cooling: first layers */
      if (s.fanOff != null && s.fanOff !== fb.fanOff) out.close_fan_the_first_x_layers = String(s.fanOff);
      if (s.firstFan != null && s.firstFan !== fb.firstFan) out.first_x_layer_fan_speed = String(s.firstFan);
      /* the bridge's speed and flow: the row's, else the filament's own; written where that is not the template's */
      var bSpeed = s.bridgeSpeed != null ? s.bridgeSpeed : fb.bridgeSpeed, bFlow = s.bridgeFlow != null ? s.bridgeFlow : fb.bridgeFlow;
      if (Math.abs(bSpeed - numOf(cfgRaw(config, 'bridge_speed'), bSpeed)) > 1e-6) out.bridge_speed = String(bSpeed);
      if (Math.abs(bFlow - numOf(cfgRaw(config, 'bridge_flow'), bFlow)) > 1e-6) out.bridge_flow = String(bFlow);
    }
    return out;
  }

  /** The keys of an overlay that are a filament's (they are listed under the filament in different_settings_to_system, not the process). */
  var PRINTER_KEY = /^nozzle_type$/;   /* the printer's own (the last slot of different_settings_to_system) */
  var FILAMENT_KEY = /^(filament_|(enable_)?pressure_advance$|required_nozzle_HRC$|fan_(min|max)_speed$|slow_down_layer_time$|pre_start_fan_time$|impact_strength_z$|nozzle_temperature|temperature_vitrification|close_fan_|first_x_layer_|additional_cooling_|close_additional_|(cool|eng|hot|textured|supertack)_plate_temp)/;

  /** The bridge temperature a slice is made with: the row's (0: none), else the filament's own on this printer; null for none. */
  /** Whether a layer's open-air bridges go before its walls: the row's (bridgeFirst true / false), else the filament's own, else no. */
  function bridgeFirstOf(config, settings) {
    if (!settings) return false;
    if (settings.bridgeFirst === true || settings.bridgeFirst === false) return settings.bridgeFirst;
    var fb = filamentBase(config, settings.filament);
    return !!(fb && fb.bridgeFirst);
  }
  /** The speed a wall hanging over open air prints at, for the planner: the row's, else the filament's own, else none (the bridge's speed). */
  function hangSpeedOf(config, settings) {
    if (!settings) return null;
    if (settings.hangSpeed != null) return settings.hangSpeed > 0 ? settings.hangSpeed : null;
    var fb = filamentBase(config, settings.filament);
    return fb && fb.hangSpeed ? fb.hangSpeed : null;
  }
  /** Whether a slice with a cool wait puts a pillar beside the part: the row's (true / false), else the filament's own, else no. */
  function coolPillarOf(config, settings) {
    if (!settings) return false;
    if (settings.coolPillar === true || settings.coolPillar === false) return settings.coolPillar;
    var fb = filamentBase(config, settings.filament);
    return !!(fb && fb.coolPillar);
  }
  var PILLAR_MM = 6, PILLAR_GAP_MM = 12, PILLAR_EDGE_MM = 8;
  /* THE BRACE (settings.braceEvery, mm): the pillar made a steady rest - wider, closer, tied to the part by a thin link every so often */
  var BRACE_MM = 8, BRACE_GAP_MM = 4, LINK_W = 1.0, LINK_H = 0.6, LINK_INTO = 0.4;
  /**
   * THE COOL PILLAR for a first slice `res` of `objects` (bed coordinates): a square column to the right of the parts (else the left).
   * As a cool pillar (o.coolWait): PILLAR_MM square, PILLAR_GAP_MM off, as tall as the last layer that would print faster than o.coolWait s
   * at the cooling's slowest speed (every line at slow_down_min_speed: the layer's length over it). As a brace (o.braceEvery mm): BRACE_MM
   * square, BRACE_GAP_MM off, up to the part's last link, and every o.braceEvery mm a LINK_W x LINK_H bar from the pillar's face into the
   * part's outline (LINK_INTO mm into its wall), where the first slice's outer wall at that height crosses the pillar's line. The column and its links are one
   * stack of prisms, a link's layers a T of the square and its bar, so no two shells overlap. null when nothing asks for it, or no room.
   */
  function coolPillarFor(objects, res, bed, o, config) {
    o = o || {};
    var vmin = +((o.cooling && o.cooling.slow_down_min_speed) || cfgRaw(config, 'slow_down_min_speed') || 10);
    var top = -1, partTop = 0;
    res.planes.forEach(function (pl, li) {
      var len = 0, any = false;
      res.objects.forEach(function (ob) {
        var L = ob.layers[li];
        if (!L || !L.paths) return;
        L.paths.forEach(function (p) { any = true; for (var k = 1; k < p.pts.length; k++) len += Math.hypot(p.pts[k][0] - p.pts[k - 1][0], p.pts[k][1] - p.pts[k - 1][1]); });
      });
      if (any) partTop = Math.max(partTop, pl.printZ);
      if (li > 0 && any && o.coolWait > 0 && len / vmin < o.coolWait) top = Math.max(top, pl.printZ);
    });
    var brace = o.braceEvery > 0 ? +o.braceEvery : 0;
    if (top <= 0 && !brace) return null;
    var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    objects.forEach(function (ob) { for (var i = 0; i < ob.soup.length; i += 3) {
      if (ob.soup[i] < x0) x0 = ob.soup[i]; if (ob.soup[i] > x1) x1 = ob.soup[i]; if (ob.soup[i + 1] < y0) y0 = ob.soup[i + 1]; if (ob.soup[i + 1] > y1) y1 = ob.soup[i + 1]; } });
    var size = brace ? BRACE_MM : PILLAR_MM, gap = brace ? BRACE_GAP_MM : PILLAR_GAP_MM;
    var h = size / 2, side = 1, cx = x1 + gap + h;
    if (cx + h > bed.x - PILLAR_EDGE_MM) { cx = x0 - gap - h; side = -1; }
    if (cx - h < PILLAR_EDGE_MM) return null;
    var cy = Math.max(PILLAR_EDGE_MM + h, Math.min(bed.y - PILLAR_EDGE_MM - h, (y0 + y1) / 2));
    /* the links: at each height, the part's outer wall nearest the pillar on the pillar's line (y = cy), its surface half a line out */
    var links = [];
    if (brace) {
      for (var zl = brace; zl <= partTop - 1 + 1e-6; zl += brace) {
        var best = null, bi = -1;
        res.planes.forEach(function (pl, li) { if (pl.printZ <= zl + 1e-6 && (bi < 0 || pl.printZ > res.planes[bi].printZ)) bi = li; });
        if (bi < 0) continue;
        res.objects.forEach(function (ob) {
          var L = ob.layers[bi];
          if (!L || !L.paths) return;
          L.paths.forEach(function (p) {
            if (p.feature !== 'Outer wall') return;
            /* where the wall crosses the pillar's line y = cy */
            var pts = p.closed ? p.pts.concat([p.pts[0]]) : p.pts;
            for (var k = 1; k < pts.length; k++) {
              var A = pts[k - 1], B = pts[k];
              if ((A[1] - cy) * (B[1] - cy) > 0 || A[1] === B[1]) continue;
              var sx = A[0] + (B[0] - A[0]) * (cy - A[1]) / (B[1] - A[1]) + side * (p.width || 0.42) / 2;
              if (best == null || side * sx > side * best) best = sx;
            }
          });
        });
        if (best == null || side * (cx - side * h - best) <= 0.3) continue;
        var zTop = Math.round(zl / 0.2) * 0.2;
        links.push({ z0: +(zTop - LINK_H).toFixed(3), z1: +zTop.toFixed(3), x: best - side * LINK_INTO });
      }
      if (!links.length && top <= 0) return null;
    }
    var height = Math.max(top, links.length ? links[links.length - 1].z1 : 0);
    if (height <= 0) return null;
    /* the stack: square prisms between the links, a T prism for each link */
    var tris = [];
    var prism = function (poly, z0, z1) {
      var n = poly.length, k;
      for (k = 0; k < n; k++) {
        var a = poly[k], b = poly[(k + 1) % n];
        tris.push(a[0], a[1], z0, b[0], b[1], z0, b[0], b[1], z1, a[0], a[1], z0, b[0], b[1], z1, a[0], a[1], z1);
      }
      /* caps: a fan from the polygon's first corner (the square's, and the T's - convex from it, as below) */
      for (k = 1; k + 1 < n; k++) {
        tris.push(poly[0][0], poly[0][1], z1, poly[k][0], poly[k][1], z1, poly[k + 1][0], poly[k + 1][1], z1);
        tris.push(poly[0][0], poly[0][1], z0, poly[k + 1][0], poly[k + 1][1], z0, poly[k][0], poly[k][1], z0);
      }
    };
    var sq = [[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]];
    var ccw = function (poly) { var a = 0; for (var k = 0; k < poly.length; k++) { var p = poly[k], q = poly[(k + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return a > 0 ? poly : poly.slice().reverse(); };
    var tee = function (xEnd) {
      var f = cx - side * h, w = LINK_W / 2;
      /* the square with a bar off its face toward the part; the caps are written as two quads (square, bar), not a fan */
      return ccw([[cx + side * h, cy - h], [cx + side * h, cy + h], [f, cy + h], [f, cy + w], [xEnd, cy + w], [xEnd, cy - w], [f, cy - w], [f, cy - h]]);
    };
    var zc = 0;
    links.forEach(function (lk) {
      if (lk.z0 > zc + 1e-6) prism(sq, zc, lk.z0);
      var t = tee(lk.x), n = t.length;
      for (var k = 0; k < n; k++) { var a = t[k], b = t[(k + 1) % n]; tris.push(a[0], a[1], lk.z0, b[0], b[1], lk.z0, b[0], b[1], lk.z1, a[0], a[1], lk.z0, b[0], b[1], lk.z1, a[0], a[1], lk.z1); }
      var capQ = function (q, z, up) { var o2 = up ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]; o2.forEach(function (i) { tris.push(q[i][0], q[i][1], z); }); };
      var w = LINK_W / 2, f = cx - side * h;
      var bar = ccw([[Math.min(f, lk.x), cy - w], [Math.max(f, lk.x), cy - w], [Math.max(f, lk.x), cy + w], [Math.min(f, lk.x), cy + w]]);
      [ccw(sq), bar].forEach(function (q) { capQ(q, lk.z1, true); capQ(q, lk.z0, false); });
      zc = lk.z1;
    });
    if (height > zc + 1e-6) prism(sq, zc, height + 0.01);
    return { object: { name: brace ? 'NSO brace' : 'NSO cool pillar', soup: Float32Array.from(tris), key: 'nso-cool-pillar', role: 'part', paint: null },
             info: { x: +cx.toFixed(2), y: +cy.toFixed(2), size: size, height: +height.toFixed(2), links: links.length, brace: brace || null } };
  }
  /** The cool wait a slice is made with, s: the row's (0: none), else the filament's own; null for none. */
  function coolWaitOf(config, settings) {
    if (!settings) return null;
    if (settings.coolWait != null) return settings.coolWait > 0 ? settings.coolWait : null;
    var fb = filamentBase(config, settings.filament);
    return fb && fb.coolWait ? fb.coolWait : null;
  }
  /** The speed ramp a slice is made with, % a layer: the row's (0: none), else the filament's own; null for none. */
  function speedRampOf(config, settings) {
    if (!settings) return null;
    if (settings.speedRamp != null) return settings.speedRamp > 0 ? settings.speedRamp : null;
    var fb = filamentBase(config, settings.filament);
    return fb && fb.speedRamp ? fb.speedRamp : null;
  }
  function bridgeTempOf(config, settings) {
    if (!settings) return null;
    if (settings.bridgeTemp != null) return settings.bridgeTemp > 0 ? settings.bridgeTemp : null;
    var fb = filamentBase(config, settings.filament);
    return fb && fb.bridgeTemp ? fb.bridgeTemp : null;
  }

  /**
   * The cooling of the printer profile's own filament: NSO's default keys with the template's own values laid over them. The default
   * profile is Bambu PLA Basic @BBL A1M's, and each printer's template has its own filament - Generic PLA on the A1 mini slows a layer
   * under 8 s, Bambu PLA Basic on the P1S runs the fan at 100 % and slows under 4 s - so the profile's filament is printed as Studio
   * prints it on that printer. undefined when the cooling module is not loaded (the planner then takes NSO's default).
   */
  function profileCooling(config) {
    var CP = lazy('nso-cooling-profiles.js', 'NSOCoolingProfiles');
    if (!CP || !config) return undefined;
    var out = Object.assign({}, CP.resolveValues(CP.DEFAULT_PROFILE_ID));
    Object.keys(out).forEach(function (k) {
      var v = config[k];
      if (Array.isArray(v)) v = v[0];
      if (v !== undefined && v !== null && v !== '' && v !== 'nil') out[k] = String(v);
    });
    return out;
  }

  /** The flow ratio a slice prints at: the row's, else the filament's. */
  function ratioNow(config, settings) {
    if (settings && settings.flowRatio != null) return +settings.flowRatio;
    var fb = settings ? filamentBase(config, settings.filament) : null;
    return fb && fb.flowRatio > 0 ? +fb.flowRatio : 1;
  }
  /**
   * The first layer's multiplier for a first layer flow of `pct` %. One locked in Calibrate carries the flow ratio it was tuned at
   * (settings.firstFlowRatio): the first layer keeps that amount of filament when the flow ratio is set afterwards.
   */
  function firstLayerK(config, settings, pct) {
    var k = pct / 100, at = settings.firstFlowRatio;
    if (at > 0 && settings.firstFlow != null) { var r = ratioNow(config, settings); if (r > 0 && Math.abs(at - r) > 1e-6) k = k * at / r; }
    return +k.toFixed(4);
  }

  /** What the planner is told beside the config: the filament's cooling (the profile's own filament: the template's, profileCooling), its start G-code, the temperature steps. */
  function plannerExtras(config, settings) {
    if (!settings) return { cooling: profileCooling(config), filamentStart: undefined, tempSteps: undefined, bridgeTemp: undefined, bridgeTempFrom: undefined, hangSpeed: undefined, coolWait: undefined, pauseAt: undefined, flowTest: undefined, interfaceWait: undefined, fanTest: undefined, paTest: undefined, retractTest: undefined, outerSpeedTest: undefined, innerSpeedTest: undefined, pressureAdvance: undefined };
    var f = filamentOf(settings.filament), PL = lazy('nso-print-planner.js', 'NSOPrintPlanner'), CP = lazy('nso-cooling-profiles.js', 'NSOCoolingProfiles');
    var S = PL.settingsFrom(config);
    var fb = settings.pa == null || settings.fanMax == null || settings.firstFlow == null || settings.topFlow == null ? filamentBase(config, settings.filament) : null;
    var topFlow = settings.topFlow != null ? settings.topFlow : fb && fb.topFlow != null ? fb.topFlow : null;
    var firstFlow = settings.firstFlow != null ? settings.firstFlow : fb && fb.firstFlow != null ? fb.firstFlow : null;
    var pa = settings.pa != null ? settings.pa : fb && fb.pa != null ? fb.pa : null, fanMax = settings.fanMax != null ? settings.fanMax : fb && fb.fanMax != null ? fb.fanMax : null;
    return {
      cooling: fanCap(f.cooling && CP ? Object.assign({}, CP.resolveValues(CP.DEFAULT_PROFILE_ID), typeof f.cooling === 'function' ? f.cooling(config) : f.cooling) : profileCooling(config), fanMax),
      fanTest: settings.fanTest ? { start: settings.fanTest[0], step: settings.fanTest[1], bandMm: settings.fanTest[2] } : undefined,
      paTest: settings.paTest ? { start: settings.paTest[0], step: settings.paTest[1], bandMm: settings.paTest[2] } : undefined,
      retractTest: settings.retractTest ? { start: settings.retractTest[0], step: settings.retractTest[1], bandMm: settings.retractTest[2] } : undefined,
      outerSpeedTest: settings.outerSpeedTest ? { start: settings.outerSpeedTest[0], step: settings.outerSpeedTest[1], bandMm: settings.outerSpeedTest[2] } : undefined,
      innerSpeedTest: settings.innerSpeedTest ? { start: settings.innerSpeedTest[0], step: settings.innerSpeedTest[1], bandMm: settings.innerSpeedTest[2] } : undefined,
      pressureAdvance: pa != null ? pa : undefined,
      firstLayerFlow: firstFlow != null && firstLayerK(config, settings, firstFlow) !== 1 ? firstLayerK(config, settings, firstFlow) : undefined,
      topSurfaceFlow: topFlow != null && Math.abs(topFlow - 1) > 1e-9 ? topFlow : undefined,
      filamentStart: f.start ? f.start(Math.max(S.temp.bed, S.temp.bedInitial), config) : undefined,
      tempSteps: settings.tempStep ? { stepC: settings.tempStep, bandMm: settings.tempBand } : undefined,
      bridgeTemp: bridgeTempOf(config, settings) || undefined,
      bridgeTempFrom: bridgeTempOf(config, settings) && settings.bridgeTempFrom ? settings.bridgeTempFrom : undefined,
      hangSpeed: hangSpeedOf(config, settings) || undefined,
      coolWait: coolWaitOf(config, settings) || undefined,
      speedPct: settings.speedPct > 0 && settings.speedPct !== 100 ? settings.speedPct : undefined,
      speedRamp: speedRampOf(config, settings) || undefined,
      pauseAt: settings.pauseAt && settings.pauseAt.length ? settings.pauseAt : undefined,
      interfaceWait: settings.ifaceWait > 0 ? settings.ifaceWait : undefined,
      flowTest: settings.flowTest ? { start: settings.flowTest[0], step: settings.flowTest[1], bandMm: settings.flowTest[2] } : undefined
    };
  }

  /**
   * FAN CAP (settings.fanMax, %): no layer's part fan, overhang or bridge fan over it - the cooling's fan keys held under the cap. The owner's
   * PETG bonded on some layers and not others: its fan runs 40 % on a slow layer and up to 90 % on a quick one or over any overhang past
   * 10 %, so a part's layers cool by different amounts (docs/CALIBRATION.md). Untouched when there is no cap or no cooling to cap.
   */
  function fanCap(cooling, fanMax) {
    if (fanMax == null || !cooling) return cooling;
    var out = Object.assign({}, cooling);
    ['fan_min_speed', 'fan_max_speed', 'overhang_fan_speed'].forEach(function (k) {
      var v = parseFloat(out[k]);
      if (isFinite(v) && v > fanMax) out[k] = String(fanMax);
    });
    return out;
  }

  /**
   * CALIBRATION PIECES (docs/CALIBRATION.md): a piece named "Flow ratio test +4 %" (or "First layer flow test +4 %") prints with 4 % more filament than the flow ratio says,
   * and so on - the Calibrate section's squares, one modifier each. The multiplier per object of a slice's result (1: none), or null when
   * no object is one of them.
   */
  var CAL_FLOW_NAME = /^(?:(?:Flow ratio|First layer flow) test|Clarity block) ([+-]?\d+(?:\.\d+)?) ?%/;   /* (Calibrate's clarity blocks too, 2026-12-10) */
  var CAL_PA_LINE_NAME = /^PA line K([\d.]+)/;     /* Calibrate's PA line test: each line its own K (objectPA) */
  /** The same for the top-surface squares ("Top surface flow test +5 % (1.05)"): their top surface alone at the multiplier. */
  var CAL_TOP_NAME = /^Top surface flow test ([+-]?\d+(?:\.\d+)?) ?%/;
  /*
   * THE TAG IS WHAT PRINTS: a square's name ends in the value on its tag - "(110)" first layer flow %, "(0.96)" flow ratio or top surface.
   * With `ref` (what the slice itself prints at) the multiplier is worked out from that value, so a plate sliced again after a Lock, or with
   * a row changed, still prints its tags (measured: after locking 115 the squares tagged 90-135 printed at 104-155). Without it: the share
   * in the name, as before.
   */
  var CAL_TAG_VALUE = /\((\d+(?:\.\d+)?)\)\s*$/;
  function tagged(name, fallback, value) {
    var t = CAL_TAG_VALUE.exec(name);
    var m = t && value > 0 ? parseFloat(t[1]) / value : 1 + parseFloat(fallback) / 100;
    return t && value > 0 ? Math.max(0.3, Math.min(3, m)) : Math.max(0.5, Math.min(1.5, m));
  }
  function objectTopFlowOf(resObjects, ref) {
    var any = false;
    var out = (resObjects || []).map(function (ob) {
      var name = ob && ob.name || '', m = CAL_TOP_NAME.exec(name);
      /* the flow ratio squares are read by their tops: a top surface flow locked earlier is taken off them */
      if (!m && ref && ref.top > 0 && ref.top !== 1 && /^Flow ratio test /.test(name)) { any = true; return 1 / ref.top; }
      if (!m) return 1;
      any = true;
      return tagged(name, m[1], ref && ref.top);
    });
    return any ? out : null;
  }
  /**
   * EACH PART'S FAN (the Fan row, settings.partFan, and a part's own in the Object scope): the fixed part fan of every object of a slice's
   * result, % (null: the filament's own) - a part's own over the plate's; supports and the brim print at the plate's. Null when none is set.
   */
  function objectFanOf(resObjects, settings, pieces) {
    var plate = settings && settings.partFan != null && settings.partFan >= 0 ? +settings.partFan : null, any = plate != null;
    var out = (resObjects || []).map(function (ob, i) {
      var src = pieces && pieces[i] && (!ob || pieces[i].name === ob.name) ? pieces[i] : ob;      /* the result's objects are the pieces', in order */
      var own = ob && ob.role !== 'support' && ob.role !== 'brim' && src ? partOverKeys(src.printOver).partFan : null;
      if (own != null && +own >= 0) { any = true; return Math.min(100, +own); }
      if (own != null && +own < 0) return null;                         /* the part's own -1: the filament's fan, whatever the plate's */
      return plate;
    });
    return any ? out : null;
  }
  /**
   * EACH PART'S SMALL PERIMETERS (Calibrate's small perimeters swatches: pins and holes, each its own small_perimeter_speed): { speed: '35%',
   * r: threshold mm, 0: off } a part with its own speed; null: the plate's. Null when none has.
   */
  function objectSmallPerimOf(resObjects, pieces) {
    var any = false;
    var out = (resObjects || []).map(function (ob, i) {
      var src = pieces && pieces[i] && (!ob || pieces[i].name === ob.name) ? pieces[i] : ob;
      var own = ob && ob.role !== 'support' && ob.role !== 'brim' && src ? partOverKeys(src.printOver) : {};
      if (own.smallPerimSpeed == null || !(+own.smallPerimSpeed > 0)) return null;
      any = true;
      return { speed: Math.min(100, +own.smallPerimSpeed) + '%', r: own.smallPerimR != null && +own.smallPerimR >= 0 ? +own.smallPerimR : 0 };
    });
    return any ? out : null;
  }
  /**
   * EACH PART'S FIRST LAYERS FAN (the First layers fan row in the Object scope; Calibrate's Cooling: first layers tiles): the fan, %, a part's
   * own first layers get - the layers the filament holds its fan back - null: the plate's. Null when no part has its own.
   */
  function objectFirstFanOf(resObjects, pieces) {
    var any = false;
    var out = (resObjects || []).map(function (ob, i) {
      var src = pieces && pieces[i] && (!ob || pieces[i].name === ob.name) ? pieces[i] : ob;
      var own = ob && ob.role !== 'support' && ob.role !== 'brim' && src ? partOverKeys(src.printOver).firstFan : null;
      if (own == null || !isFinite(+own) || +own < 0) return null;
      any = true; return Math.min(100, +own);
    });
    return any ? out : null;
  }
  /**
   * EACH SUPPORT'S DISTANCES FROM ITS OWN PART (Calibrate's support tests, a piece a value: printOver.supTopZ / supBottomZ / supXy): a support
   * object takes its host's own top distance, bottom distance and xy distance over the plate's (nso_slicer.js ob.supportGapMm,
   * supportBottomGapMm, supportXyMm). From the host's printOver, not its sliceOver: that drops a value equal to the plate's.
   */
  function supportDistancesFromHosts(objects) {
    (objects || []).forEach(function (ob) {
      if (!ob || ob.role !== 'support' || ob.hostKey == null) return;
      var host = objects.filter(function (h) { return h && h.role === 'part' && h.key === ob.hostKey; })[0], po = host && host.printOver;
      if (!po) return;
      var t = parseFloat(po.supTopZ), b = parseFloat(po.supBottomZ), x = parseFloat(po.supXy);
      if (t > 0) ob.supportGapMm = Math.min(2, t);
      if (b >= 0) ob.supportBottomGapMm = Math.min(2, b);
      if (x >= 0) ob.supportXyMm = Math.min(3, x);
    });
    return objects;
  }
  /** EACH PART'S Z OFFSET (the Z offset row, settings.zOffset, and a part's own: Calibrate's discs), mm; supports and the brim print at the
      plate's. Null when there is none anywhere. */
  function objectZOffsetOf(resObjects, settings, pieces) {
    var plate = settings && isFinite(+settings.zOffset) ? +settings.zOffset : 0, any = !!plate;
    var out = (resObjects || []).map(function (ob, i) {
      var src = pieces && pieces[i] && (!ob || pieces[i].name === ob.name) ? pieces[i] : ob;
      var own = ob && ob.role !== 'support' && ob.role !== 'brim' && src ? partOverKeys(src.printOver).zOffset : null;
      if (own != null && isFinite(+own)) { any = true; return Math.max(-0.5, Math.min(0.5, +own)); }
      return plate;
    });
    return any ? out : null;
  }
  /**
   * SHRINKAGE: every object's triangles grown by 100 / settings.shrink in X and Y (a copy: the plate's own are untouched) - a part about its
   * own middle, its supports and brim about their part's, so they stay under it.
   */
  function shrinkScale(objects, settings) {
    var pct = settings && +settings.shrink;
    if (!(pct >= 90 && pct <= 110) || Math.abs(pct - 100) < 1e-9) return objects;
    var k = 100 / pct, mid = {};
    var midOf = function (ob) {
      var s = ob.soup, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (var i = 0; i + 2 < s.length; i += 3) { if (s[i] < x0) x0 = s[i]; if (s[i] > x1) x1 = s[i]; if (s[i + 1] < y0) y0 = s[i + 1]; if (s[i + 1] > y1) y1 = s[i + 1]; }
      return [(x0 + x1) / 2, (y0 + y1) / 2];
    };
    (objects || []).forEach(function (ob) { if (ob && ob.soup && ob.role === 'part' && ob.key != null) mid[ob.key] = midOf(ob); });
    (objects || []).forEach(function (ob) {
      if (!ob || !ob.soup || !ob.soup.length || ob.nsoShrunk) return;      /* (once, however often the slice is built) */
      ob.nsoShrunk = pct;
      var c = ob.role !== 'part' && ob.hostKey != null && mid[ob.hostKey] ? mid[ob.hostKey] : midOf(ob), s = new Float32Array(ob.soup);
      for (var i = 0; i + 2 < s.length; i += 3) { s[i] = c[0] + (s[i] - c[0]) * k; s[i + 1] = c[1] + (s[i + 1] - c[1]) * k; }
      ob.soup = s;
    });
    return objects;
  }
  /** A PART AT A TIME (Calibrate's cooling tiles: printOver.visitLayers on every part of the plate): how many layers a visit, the least
      any part asks; 0 when a part asks for none, or the plate has supports (nso-print-planner.js visitRuns). */
  function visitLayersOf(pieces) {
    var least = Infinity, parts = 0;
    (pieces || []).forEach(function (ob) {
      if (!ob) return;
      if (ob.role === 'support') { least = 0; return; }
      if (ob.role !== 'part') return;
      var v = +partOverKeys(ob.printOver).visitLayers; parts++;
      least = Math.min(least, v > 0 ? v : 0);
    });
    return parts > 1 && least > 0 && isFinite(least) ? Math.min(18, Math.round(least)) : 0;
  }
  /** EACH PART'S BRIDGE FLOW (Calibrate's bridge flow frames: printOver.bridgeFlow), null for a part with none. */
  function objectBridgeFlowOf(resObjects, pieces) {
    var any = false;
    var out = (resObjects || []).map(function (ob, i) {
      var src = pieces && pieces[i] && (!ob || pieces[i].name === ob.name) ? pieces[i] : ob;
      var own = ob && ob.role !== 'support' && ob.role !== 'brim' && src ? partOverKeys(src.printOver).bridgeFlow : null;
      if (own == null || !(+own > 0)) return null;
      any = true; return Math.max(0.5, Math.min(1.75, +own));
    });
    return any ? out : null;
  }
  /** EACH PART'S RETRACTION LENGTH (Calibrate's retraction cones, a set a length: printOver.retractLen), null for a part with none. */
  function objectRetractOf(resObjects, pieces) {
    var any = false;
    var out = (resObjects || []).map(function (ob, i) {
      var src = pieces && pieces[i] && (!ob || pieces[i].name === ob.name) ? pieces[i] : ob;
      var own = ob && ob.role !== 'support' && ob.role !== 'brim' && src ? partOverKeys(src.printOver).retractLen : null;
      if (own == null || !isFinite(+own) || +own < 0) return null;
      any = true; return Math.min(3, +own);
    });
    return any ? out : null;
  }
  /** Each PA line's K (Calibrate's PA line test, by its name "PA line K0.032"), null for any other object; null when there is none. */
  function objectPAOf(resObjects) {
    var any = false;
    var out = (resObjects || []).map(function (ob) {
      var m = CAL_PA_LINE_NAME.exec(ob && ob.name || '');
      if (!m) return null;
      any = true;
      return Math.max(0, Math.min(2, parseFloat(m[1])));
    });
    return any ? out : null;
  }
  function objectFlowOf(resObjects, ref) {
    var any = false;
    var out = (resObjects || []).map(function (ob) {
      var name = ob && ob.name || '', m = CAL_FLOW_NAME.exec(name);
      if (!m) return 1;
      any = true;
      /* first layer squares: the tag is % of the flow ratio on that layer; flow ratio squares: the tag is the ratio */
      var by = !ref ? 0 : /^First layer flow test /.test(name) ? ref.first * 100 : /^Flow ratio test /.test(name) ? ref.ratio : 0;
      return tagged(name, m[1], by);
    });
    return any ? out : null;
  }

  /**
   * A PART'S OWN SETTINGS (the Print card's Object scope; docs/PRINT-CARD.md "Plate and Object"). Some rows can differ part by part: the
   * ones the slicer builds a part's paths with - its walls, shells, fill, seam, ironing and every wave row. Not the ones the whole plate
   * shares as it prints: the printer, the nozzle and layer, the filament and its temperatures, the speeds and fan the planner writes, the
   * supports, the brim, the raft, the tests. A part's own (piece.printOver: { row key: value }) is laid over the plate's settings and run
   * through the same rows-to-slicer path as the plate's (slicerOptions); what comes out different is that part's (ob.sliceOver) - the
   * slicer builds its layers with it (nso_slicer.js P.partOver).
   */
  var PART_KEYS = ['partFan', 'firstFan', 'zOffset', 'bridgeFlow', 'visitLayers', 'retractLen', 'supTopZ', 'supBottomZ', 'supXy', 'efComp', 'smallPerimSpeed', 'smallPerimR', 'fuzzy', 'fuzzyThick', 'fuzzyDist', 'fuzzyFirst', 'fuzzyNoise', 'fuzzyScale', 'fuzzyOctaves', 'fuzzyPersist', 'walls', 'density', 'pattern', 'topLayers', 'topThick', 'botLayers', 'botThick', 'wallGen', 'seamPos', 'seamAway',
                   'topSurf', 'topDens', 'botSurf', 'botDens', 'solidSurf', 'ironType', 'ironPattern', 'ironFlow', 'ironSpeed', 'ironSpacing', 'ironInset', 'ironAngle', 'ironAngleFixed',
                   'waveOverhangs', 'waveBridges', 'waveSpeed', 'waveSpacing', 'waveFlow', 'waveFan', 'waveCap', 'waveCapDepth', 'waveCapSpeed', 'waveBuildUp', 'waveBuildStep', 'waveBuildBack', 'waveBuildLead', 'waveWalls', 'wavePostSolid', 'waveWallSpeed', 'waveFloorLeads', 'waveBuildLayers', 'waveBuildPhase', 'waveInfillAll', 'waveInfillSpokes', 'waveInfillTeeth', 'waveInfillLeaf', 'waveBridgePattern', 'waveBuildTopLines', 'waveOutline', 'waveTie', 'waveAccel',
                   'waveSpeedStep', 'waveSpeedEvery', 'waveTurnLen', 'waveTurnSpeed', 'waveCoast', 'waveLinks',
                   'waveFloorLayers', 'waveFloorPattern', 'waveFloorPatterns', 'waveFloorPatternSize', 'waveEase', 'waveEaseSpeed', 'waveEaseTo', 'waveFloorSpeed', 'waveFloorWallSpeed', 'waveFloorFan', 'waveFloorFillFirst', 'waveFloorWalls', 'waveFloorAlong',
                   'waveFloorGrid', 'waveFloorRibs', 'waveFloorOuter', 'waveFloorDash', 'waveFloorGap', 'stepLevels', 'stepAt', 'stepSpeed', 'stepProbe', 'solidEvery', 'solidRun'];
  /** A part's own settings, the part's keys alone: { key: value } (empty: none). */
  function partOverKeys(over) {
    var out = {};
    if (over && typeof over === 'object') PART_KEYS.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(over, k) && over[k] != null) out[k] = over[k]; });
    return out;
  }
  /** Each part's own slicer options (ob.sliceOver), from its printOver over the plate's settings; what differs from the plate's o alone. */
  function objectSliceOver(SL, PL, objects, assets, settings, plateO) {
    var base = settings || settingsFromConfig(assets.config);
    (objects || []).forEach(function (ob) {
      ob.sliceOver = undefined;
      var mine = partOverKeys(ob.printOver);
      if (!Object.keys(mine).length || ob.role === 'support' || ob.role === 'brim') return;
      var so = slicerOptions(SL, PL, objects, assets, cleanSettings(Object.assign({}, base, mine))), out = {};
      Object.keys(so.o).forEach(function (k) { if (JSON.stringify(so.o[k]) !== JSON.stringify(plateO[k])) out[k] = so.o[k]; });
      if (Object.keys(out).length) ob.sliceOver = out;
    });
  }

  /** A copy of the template's project settings with the overlay written in (and listed as the process's own changes). */
  function withOverlay(config, over) {
    var keys = Object.keys(over);
    if (!keys.length) return config;
    var out = Object.assign({}, config);
    keys.forEach(function (k) {
      out[k] = Array.isArray(config[k]) ? config[k].map(function () { return over[k]; }) : over[k];
    });
    var diffs = config.different_settings_to_system;
    if (Array.isArray(diffs) && diffs.length) {
      diffs = diffs.slice();
      var add = function (slot, list) {
        if (!list.length) return;
        var had = diffs[slot] ? String(diffs[slot]).split(';').filter(Boolean) : [];
        list.forEach(function (k) { if (had.indexOf(k) < 0) had.push(k); });
        diffs[slot] = had.sort().join(';');
      };
      /* [process, each filament ..., printer]: a filament's key is its filament's own change, any other the process's */
      var fil = keys.filter(function (k) { return FILAMENT_KEY.test(k) && k !== 'filament_settings_id'; });
      add(0, keys.filter(function (k) { return !FILAMENT_KEY.test(k) && !PRINTER_KEY.test(k) && k !== 'curr_bed_type'; }));   /* the plate is the project's, no preset's */
      add(diffs.length - 1, keys.filter(function (k) { return PRINTER_KEY.test(k); }));
      for (var fi = 1; fi < diffs.length - 1; fi++) add(fi, fil);
      out.different_settings_to_system = diffs;
    }
    return out;
  }

  /** The profile for a plate picker id, or null. */
  function profileFor(plateId) {
    return Object.prototype.hasOwnProperty.call(PROFILES, plateId) ? PROFILES[plateId] : null;
  }

  /** The template's project settings (the object) out of the bytes of a 3MF / .gcode.3mf. */
  function readTemplate(bytes) {
    var R = lazy('nso-3mf-read.js', 'NSO3MFRead');
    if (!R || !R.openZip) return Promise.reject(new Error('nso-3mf-read.js did not load'));
    var zip = R.openZip(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return Promise.resolve(zip.read(SETTINGS_PART)).then(function (b) {
      if (!b) throw new Error('the printer template has no ' + SETTINGS_PART);
      return JSON.parse(new TextDecoder().decode(b));
    });
  }

  /**
   * The plate's pieces as the engine's input. `pieces` are what the plate gives:
   *   { name, soup (Z-up mm about the plate's centre), sourceId, support, hostSourceId, nonSolid }
   * A support is typed by the engine (role 'support'); it is not retyped here.
   * A piece flagged non-solid is sliced with its open edges left open, as G-scope's
   * Slice does it. `bed` is the printer's { x, y }.
   */
  function pieceObjects(pieces, bed) {
    var dx = bed.x / 2, dy = bed.y / 2;
    return pieces.map(function (p) {
      var soup = new Float32Array(p.soup.length);
      for (var i = 0; i < soup.length; i += 3) {
        soup[i] = p.soup[i] + dx;
        soup[i + 1] = p.soup[i + 1] + dy;
        soup[i + 2] = p.soup[i + 2];
      }
      return { name: p.name, soup: soup, key: p.sourceId, gapCloseMm: p.nonSolid ? 0 : undefined,
               role: p.support ? (p.brim ? 'brim' : 'support') : 'part', hostKey: p.support ? p.hostSourceId : undefined,
               interfaceLayers: p.support ? p.interfaceLayers : undefined,
               supportGapMm: p.support && p.supportGapMm > 0 ? p.supportGapMm : undefined,      /* a support's own top gap (nso_slicer.js) */
               supportOptions: p.support && p.supportOptions ? p.supportOptions : undefined,      /* ...and its own interface */
               sheetLayerMm: p.support ? p.sheetLayerMm : undefined,
               slabLayers: p.support ? p.slabLayers : undefined, supportBottomGapMm: p.support && p.supportBottomGapMm > 0 ? p.supportBottomGapMm : undefined,   /* a stack's separator: its own layers and gaps */
               paint: p.support ? null : (p.paint || null),             /* its painted colours (nso_paint.js): the layers' filament slots */
               printOver: !p.support && p.printOver && Object.keys(p.printOver).length ? p.printOver : undefined,   /* its own settings (the card's Object scope) */
               slot: !p.support && p.slot > 0 ? Math.round(p.slot) : undefined };      /* the plate's filament it prints in, 0-based (the card's Filaments) */
    });
  }

  /**
   * Which pieces stand off the bed. `away`: indices of pieces wholly past its edge - the overflow an import sets down beside a full plate
   * (the owner's stars: 36 pieces, the ones that did not fit left off to the right). They belong to the bed's list but are not on it, so Slice
   * leaves them out and says so; written in, their G-code ran out to X 1705 and Bambu Studio opened the file but greyed out Print.
   * `straddle`: why the plate cannot be sliced - a piece half on, half off (it cannot print, and leaving it out would surprise).
   */
  function offBed(objects, bed) {
    var TOL = 0.05, away = [], cut = [], boxes = [];
    objects.forEach(function (o, n) {
      var s = o.soup, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (var i = 0; i < s.length; i += 3) {
        if (s[i] < x0) x0 = s[i]; if (s[i] > x1) x1 = s[i];
        if (s[i + 1] < y0) y0 = s[i + 1]; if (s[i + 1] > y1) y1 = s[i + 1];
        if (s[i + 2] < z0) z0 = s[i + 2]; if (s[i + 2] > z1) z1 = s[i + 2];
      }
      boxes[n] = x1 >= x0 ? [x0, y0, z0, x1, y1, z1] : null;
      if (!(x1 >= x0)) return;
      if (x0 >= -TOL && y0 >= -TOL && x1 <= bed.x + TOL && y1 <= bed.y + TOL) return;
      if (x1 <= 0 || y1 <= 0 || x0 >= bed.x || y0 >= bed.y) away.push(n); else cut.push(o.name);
    });
    var straddle = null;
    if (cut.length) {
      straddle = cut.length + ' piece' + (cut.length === 1 ? '' : 's') + ' reach' + (cut.length === 1 ? 'es' : '') + ' past the edge of the ' + bed.x + ' x ' + bed.y +
        ' mm bed (' + cut.slice(0, 4).join(', ') + (cut.length > 4 ? ' and ' + (cut.length - 4) + ' more' : '') +
        '). Move them fully onto the plate (or Optimize), or off it, then Slice again - a printer will not print G-code that leaves its bed.';
    }
    /* FLOATING (the owner's wave ladder, 2026-12-03): a piece whose bottom is above the bed with nothing of the plate's under it. The 10 mm
       piece stood 0.2 mm above the rest - the owner only dragged it across, never up: the plate's placements do not all seat a piece on the
       same floor - so it printed from layer 2 as a bridge on air, had no first layer, plate_1.json had no footprint for it, and the P1S
       refused the file twice ("unable to parse the file", 0500-4003). Such a piece is set down on the bed for the slice (setDownFloating),
       as Studio drops every object onto its plate; a piece stacked on another, or on a support, is left where it is. */
    var floating = [], floor = Infinity;
    boxes.forEach(function (b) { if (b && b[2] < floor) floor = b[2]; });
    boxes.forEach(function (b, n) {
      if (!b || b[2] <= floor + TOL || away.indexOf(n) >= 0) return;
      var under = boxes.some(function (c, m) {
        return c && m !== n && c[2] < b[2] - TOL && c[5] >= b[2] - 0.5 && c[0] < b[3] && c[3] > b[0] && c[1] < b[4] && c[4] > b[1];
      });
      if (!under) floating.push({ index: n, name: objects[n].name, up: b[2] - floor, floor: floor });
    });
    return { away: away, straddle: straddle, floating: floating };
  }

  /**
   * THE PRINTER'S NO-PRINT AREA (bed_exclude_area: the P1S's 18 x 28 mm front-left corner, where its nozzle wiper and the purge chute come
   * down; the owner's max flow track ran into it on its diagonal and the P1S would not print it). The pieces that reach into it, by name,
   * in words, or null. A triangle reaches in when an edge (sampled every 0.5 mm) or a corner of the area falls in it.
   */
  function inExcludeArea(objects, config) {
    var raw = config && config.bed_exclude_area, pts = (Array.isArray(raw) ? raw : String(raw || '').split(',')).map(function (v) { return String(v).split('x').map(Number); })
      .filter(function (q) { return q.length === 2 && isFinite(q[0]) && isFinite(q[1]); });
    if (pts.length < 3) return null;
    var x0 = Math.min.apply(null, pts.map(function (q) { return q[0]; })), x1 = Math.max.apply(null, pts.map(function (q) { return q[0]; }));
    var y0 = Math.min.apply(null, pts.map(function (q) { return q[1]; })), y1 = Math.max.apply(null, pts.map(function (q) { return q[1]; }));
    if (!(x1 > x0 && y1 > y0)) return null;
    var inR = function (x, y) { return x > x0 && x < x1 && y > y0 && y < y1; };
    var hit = [];
    objects.forEach(function (o) {
      var s = o.soup, found = false;
      for (var t = 0; t + 8 < s.length && !found; t += 9) {
        var P = [[s[t], s[t + 1]], [s[t + 3], s[t + 4]], [s[t + 6], s[t + 7]]];
        if (Math.max(P[0][0], P[1][0], P[2][0]) <= x0 || Math.min(P[0][0], P[1][0], P[2][0]) >= x1 || Math.max(P[0][1], P[1][1], P[2][1]) <= y0 || Math.min(P[0][1], P[1][1], P[2][1]) >= y1) continue;
        for (var e = 0; e < 3 && !found; e++) {
          var a = P[e], b = P[(e + 1) % 3], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 0.5));
          for (var k = 0; k <= n; k++) if (inR(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)) { found = true; break; }
        }
        var side = function (p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); };
        [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].forEach(function (c) {
          if (found) return;
          var d1 = side(P[0], P[1], c), d2 = side(P[1], P[2], c), d3 = side(P[2], P[0], c);
          if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) found = true;
        });
      }
      if (found) hit.push(o.name);
    });
    if (!hit.length) return null;
    return hit.slice(0, 4).join(', ') + (hit.length > 4 ? ' and ' + (hit.length - 4) + ' more' : '') + ' reach' + (hit.length === 1 ? 'es' : '') +
      ' into the printer\'s no-print area (the ' + (x1 - x0) + ' x ' + (y1 - y0) + ' mm corner at the front left, where its wiper works). Move ' + (hit.length === 1 ? 'it' : 'them') + ' out of that corner, then Slice again.';
  }

  /**
   * Why offBed's floating pieces cannot be set down, or null: one that stands over another piece would land inside it, the two printed in one
   * place (a stack whose separators were gone: three discs sliced as one, 2027-01-02). `up` is how far each would drop.
   */
  function dropsInto(objects, floating) {
    if (!floating || !floating.length) return null;
    var drop = {}, box = objects.map(function (o) {
      var b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], s = o.soup;
      for (var i = 0; i < s.length; i++) { var k = i % 3; if (s[i] < b[k]) b[k] = s[i]; if (s[i] > b[k + 3]) b[k + 3] = s[i]; }
      return b;
    });
    floating.forEach(function (f) { drop[f.index] = f.up; });
    for (var q = 0; q < floating.length; q++) {
      var n = floating[q].index, a = box[n];
      for (var m = 0; m < objects.length; m++) {
        var b = box[m];
        if (m === n || objects[m].role === 'brim' || a[2] < b[5] - 0.05) continue;                     /* not wholly over it now */
        if (Math.min(a[3], b[3]) - Math.max(a[0], b[0]) < 0.5 || Math.min(a[4], b[4]) - Math.max(a[1], b[1]) < 0.5) continue;
        if (a[2] - drop[n] < b[5] - (drop[m] || 0) - 0.05)
          return objects[n].name + ' stands ' + (Math.round(a[2] * 100) / 100) + ' mm up with nothing under it, over ' + objects[m].name + ': set down on the bed, the two would print in the same place. ' +
            'If the plate was stacked, its separators are gone - press Optimize to build the stack again. Otherwise move the piece clear, then Slice again.';
      }
    }
    return null;
  }

  /** offBed's floating pieces set down on the bed (their soups moved down); what was set down, in words, or ''. */
  function setDownFloating(objects, floating) {
    if (!floating || !floating.length) return '';
    floating.forEach(function (f) {
      var s = objects[f.index].soup;
      for (var i = 2; i < s.length; i += 3) s[i] -= f.up;
    });
    return 'set down on the bed: ' + floating.slice(0, 4).map(function (f) { return f.name + ' (stood ' + (Math.round(f.up * 100) / 100) + ' mm up)'; }).join(', ') +
      (floating.length > 4 ? ' and ' + (floating.length - 4) + ' more' : '');
  }

  /**
   * "Name - A1 mini.gcode.3mf". The name is the file the pieces were opened from (a piece's `file`, else its own name - an STL's piece is
   * named after its file already): a 3MF's objects carry whatever its designer called them (the owner's string test came out as
   * "IngeniousLeelo-Habbi"), and the file's name is the one its owner knows. Pieces of more than one file: the piece count.
   */
  function fileName(pieces, profile) {
    var parts = pieces.filter(function (p) { return !p.support; });
    var from = parts.map(function (p) { return String(p.file || p.name || ''); }).filter(function (n, i, a) { return a.indexOf(n) === i; });
    var base = from.length === 1 && from[0] ? from[0] : (parts.length || pieces.length) + ' pieces';
    base = String(base).replace(/(\.gcode)?\.(stl|3mf)$/i, '').replace(/[\/\\?%*:|"<>]/g, '').replace(/\s+/g, ' ').trim() || 'plate';
    return base + ' - ' + profile.short + '.gcode.3mf';
  }

  /**
   * Slice the objects, plan the G-code, pack the .gcode.3mf.
   * @param objects  pieceObjects()
   * @param assets   { config (the template's project settings), printer (the frozen start / end) }
   * @param opts     { onStage(name, info), settings }  stages 'slicing' then 'writing'; `settings` are the card's
   *                 Slice settings (null: the template's values, and the interface rule G-scope's page holds)
   * @returns {Promise<{ok, reason, bytes, stats, features, objects}>}  never rejects:
   *   a refusal (the engine's, the planner's) comes back as ok:false with its words.
   */
  /**
   * The slicer's options for a slice of `objects` (each may carry interfaceLayers / sheetLayerMm) on the printer `assets`, with the
   * card's Slice `settings` (cleaned; null: the template's values and the page's interface rule): { o, config, over }. The ONE place
   * they are made - build() slices with them, and the supports card draws the supports it builds from a slice with them
   * (sliceOptionsForPlate), so the plate shows what the slice prints.
   */
  /**
   * ONE FILAMENT, ONE SLOT (the owner, 2026-12-02: "it brings Glow and Basic with it to Studio"). Bambu's A1 mini template carries two filament
   * slots, and every file NSO wrote named two - Studio listed both in Project Filaments, the second the template's spare - where the owner's
   * own Studio slices of the same filaments carry one. A plate printed in one filament (not a painted project's several) keeps the first slot
   * of every key that holds one entry per filament (143 on the A1 mini template - every one the owner's own Studio slice holds once), the first
   * row of the flush vector and matrix, and the first filament's entry of different_settings_to_system. A one-slot template (the P1S's)
   * is unchanged.
   */
  /* the keys with one entry per filament slot are every array as long as the slots, but these (the owner's own one-filament Studio slice
     keeps them as the template has them: the machine limits' normal / silent pair, the AMS and nozzle maps, the start and end points) */
  var NOT_PER_FILAMENT = /^(machine_.*|extruder_ams_count|start_end_points|filament_nozzle_map|filament_volume_map|filament_dev_ams_drying_heat_distortion_temperature|filament_dev_drying_softening_temperature)$/;
  function oneFilament(config) {
    if (!config) return config;
    var ids = config.filament_settings_id, n = Array.isArray(ids) ? ids.length : 1;
    if (n < 2) return config;
    var out = Object.assign({}, config);
    Object.keys(config).forEach(function (k) {
      var v = config[k];
      if (!Array.isArray(v)) return;
      if (k === 'flush_volumes_matrix') { if (v.length === n * n) out[k] = [v[0]]; return; }
      if (k === 'flush_volumes_vector') { if (v.length === 2 * n) out[k] = v.slice(0, 2); return; }
      if (k === 'different_settings_to_system') { if (v.length === n + 2) out[k] = [v[0], v[1], v[v.length - 1]]; return; }
      if (v.length === n && !NOT_PER_FILAMENT.test(k)) out[k] = [v[0]];
    });
    return out;
  }

  function slicerOptions(SL, PL, objects, assets, settings) {
    var over = {}, config = assets.config;
    if (settings) over = configOverlay(assets.config, settings);
    if (Object.keys(over).length) config = withOverlay(assets.config, over);
    var eng = PL.engineOptions(config);
    var o = SL.defaultsFor(eng.nozzleMm, Object.assign({ emitGcode: false }, eng.over));
    /* the planner reads two patterns off a config (grid, else zigzag); the card's own is the slicer's */
    if (settings) o.sparsePattern = settings.pattern;
    /* THE GRID RUNS WALL TO WALL (the owner, 2026-12-13, the elephant foot blocks on the 0.2 nozzle: the first solid layer's lines dropped into the
       half diamonds the grid left open against the wall - on the left column, where the plate's lattice met the walls in V points): every NSO
       print joins the grid's line ends along the walls (nso_slicer.js anchorAlongOutline); the Studio comparisons slice without it */
    o.sparseWallRuns = true;
    if (settings && bridgeFirstOf(assets.config, settings)) o.bridgeFirst = true;   /* the filament's choice, or the row's */
    if (settings && filamentOf(settings.filament).slicer) Object.assign(o, filamentOf(settings.filament).slicer);   /* the filament's own slicer rules */
    /* the supports' own count of top interface layers (the card's 0 - 3) is the slicer's, as G-scope's Slice does */
    var ni = -1;
    objects.forEach(function (ob) { if (ob.interfaceLayers != null && ob.interfaceLayers > ni) ni = ob.interfaceLayers; });
    if (ni >= 0 && (eng.over || {}).supportInterfaceLayers == null) o.supportInterfaceLayers = ni;
    /* ...and a Dense sheet's own thicker layers (Bambu's 0.275): the supports are cut on their own layer grid, as G-scope's Slice does */
    var sl = 0;
    objects.forEach(function (ob) { if (ob.sheetLayerMm > sl) sl = ob.sheetLayerMm; });
    if (sl > 0 && (eng.over || {}).supportLayerMaxMm == null) o.supportLayerMaxMm = 0.28;
    /* the interface rule (docs/SUPPORT-GATE.md): the card's setting - one choice shared with G-scope's Slice settings, read on the
       page and handed in, since a worker has no window - else the page's own; the same on the printed file as in the preview */
    var rule = settings ? settings.interfaceRule
      : typeof window !== 'undefined' && typeof window.nsoSupportInterfaceRule === 'function' ? window.nsoSupportInterfaceRule() : null;
    if (rule && (eng.over || {}).supportInterfaceRule == null) o.supportInterfaceRule = rule;
    /* the interface angle (supportInterfaceAngle): the profile's (Bambu's rule), square to the bridge, Studio 02.09's 3.6, or the old crosshatch - the card's choice */
    o.supportInterfaceAngle = (settings && settings.ifaceAngle) || SETTINGS_DEFAULT.ifaceAngle;   /* no settings: the card's default (3.6) - the same file either way */
    /* BAMBU'S ADVANCED SUPPORT ROWS: the card's values are the slicer's. A row at its default hands the slicer what it used before (the bottom
       distance and the first layer gap are handed over only when changed: at their defaults the support's own mesh keeps them). */
    /* ...and with no settings at all (G-scope's view of a loose piece, a test): the profile's own values, which is where the rows start -
       the same file as the card's untouched rows make (docs/PRINT-CARD.md "Starting values") */
    if (!settings && typeof settingsFromConfig === 'function') settings = Object.assign(settingsFromConfig(assets.config), { __profile: true });
    if (settings) {
      var cs = cleanSettings(settings), D = SETTINGS_DEFAULT;
      o.supportFirstLayerDensity = cs.supDensity / 100;
      o.supportWallLoops = cs.supWalls;
      o.supportGapMm = cs.supTopZ;
      if (cs.supExactGap) o.supportGapExact = true;                     /* the gap to the dot, not rounded up to part layers (needs supports on their own layers) */
      /* (...and with the exact gap: the slicer holds the foot to the distance itself, whatever the mesh's foot does) */
      if (Math.abs(cs.supBottomZ - 0.2) > 1e-6 || cs.supExactGap) o.supportBottomGapMm = cs.supBottomZ;                 /* 0.2: the foot as Generate carves it */
      o.supportBasePattern = cs.supBase;
      o.supportBaseSpacingMm = cs.supBaseSpacing;
      o.supportInterfacePattern = cs.supIfacePattern;
      o.supportExpansionMm = cs.supExpansion;
      o.supportXyMm = cs.supXy;
      o.supportZOverridesXy = cs.supZOverXy;
      if (Math.abs(cs.supFirstGap - 0.2) > 1e-6) o.supportFirstLayerGapMm = cs.supFirstGap;         /* 0.2: the pad as it is drawn */
      if (!cs.supIndep) o.supportLayerMaxMm = 0;
    }
    return { o: o, config: config, over: over };
  }

  /**
   * How the Slice card would slice the plate now - its printer's profile and its Slice settings - for objects like `objects` (their
   * interfaceLayers / sheetLayerMm): a Promise of { o: the slicer's options, dx, dy: the shift pieceObjects() puts every piece through
   * (the plate's centre to the bed's) }, or null when no printer is picked or the engines are not loaded. The supports card's drawing of
   * the supports it builds is a slice with these, at the bed's coordinates (the slicer's layers can differ with where a piece stands).
   */
  function sliceOptionsForPlate(objects) {
    var profile = profileFor(plateId());
    var SL = lazy('nso_slicer.js', 'NSO_Slicer'), PL = lazy('nso-print-planner.js', 'NSOPrintPlanner');
    if (!profile || !SL || !PL) return Promise.resolve(null);
    var settings = readSettings();
    return loadAssets(profile).then(function (assets) {
      var bed = assets.printer.bed;
      return { o: slicerOptions(SL, PL, objects || [], assets, settings).o, dx: bed.x / 2, dy: bed.y / 2 };
    });
  }

  /**
   * MULTI-COLOUR, STEP 2 (docs/MULTICOLOR.md): each layer of a painted piece prints with the filament its paint has at the layer's
   * mid-height - the plane Studio slices at, and where its slice of the owner's 3-colour pyramid changed filament (8.6, 15.4, 21.6: the first
   * layer whose middle is past each band's edge). The layer's slot (0-based) goes on the slicer's layer (L.slot) for the planner; a piece with
   * no paint prints with the first filament. A layer whose outline crosses two colours (a logo on a face, two parts of different
   * filaments) is not split between them yet: refused, with where. Also puts each object's footprint on it (bbox, the plate's frame), for
   * the filament change's travel path. Returns null, or the refusal.
   */
  function layerSlots(objects, res) {
    var P = lazy('nso_paint.js', 'NSO_Paint');
    if (!res.objects || res.objects.length !== objects.length) return null;
    for (var k = 0; k < objects.length; k++) {
      var ob = objects[k], ro = res.objects[k], soup = ob.soup;
      if (soup && soup.length) {
        var b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
        for (var i = 0; i < soup.length; i += 3) {
          if (soup[i] < b.x0) b.x0 = soup[i]; if (soup[i] > b.x1) b.x1 = soup[i];
          if (soup[i + 1] < b.y0) b.y0 = soup[i + 1]; if (soup[i + 1] > b.y1) b.y1 = soup[i + 1];
        }
        ro.bbox = b;
      }
      /* a part in one of the card's filaments (ob.slot): every layer of it in that one */
      if (ob.slot > 0 && !(ob.paint && P && P.fits(ob.paint, soup.length))) { ro.layers.forEach(function (L) { if (L) L.slot = ob.slot; }); continue; }
      if (!ob.paint || !P || !P.fits(ob.paint, soup.length)) continue;
      if (ro.segmented) continue;                      /* the slicer split it by colour: each path carries its slot */
      /* the leaves, by height: each its z range, filament and the triangle to cut */
      var leaves = [];
      P.eachLeaf(soup, ob.paint, function (p, q, r, f) {
        leaves.push({ lo: Math.min(p[2], q[2], r[2]), hi: Math.max(p[2], q[2], r[2]), f: f, t: [p, q, r] });
      });
      leaves.sort(function (a, b2) { return a.lo - b2.lo; });
      var maxF = 0;
      for (var li = 0; li < res.planes.length; li++) {
        var L = ro.layers[li];
        if (!L || !L.paths || !L.paths.length) continue;
        var pl = res.planes[li], h = L.h || pl.h, zc = pl.printZ - h / 2;
        var len = {};
        for (var j = 0; j < leaves.length && leaves[j].lo < zc; j++) {
          var lf = leaves[j];
          if (lf.hi <= zc) continue;
          var t = lf.t, cut = [];
          for (var e = 0; e < 3; e++) {
            var A = t[e], B = t[(e + 1) % 3];
            if ((A[2] - zc) * (B[2] - zc) < 0) { var u = (zc - A[2]) / (B[2] - A[2]); cut.push([A[0] + u * (B[0] - A[0]), A[1] + u * (B[1] - A[1])]); }
          }
          if (cut.length === 2) len[lf.f] = (len[lf.f] || 0) + Math.hypot(cut[1][0] - cut[0][0], cut[1][1] - cut[0][1]);
        }
        var fs = Object.keys(len).map(Number), tot = 0, best = 0;
        fs.forEach(function (f) { tot += len[f]; if (!best || len[f] > len[best]) best = f; });
        if (!fs.length) continue;
        /* a sliver of another colour (a leaf's edge just touching the plane) is not a second colour: under 1 % of the outline */
        if (len[best] < tot * 0.99) {
          return 'Multi-colour: ' + (ob.name || 'a piece') + ' has ' + fs.length + ' colours in one layer (at ' + pl.printZ.toFixed(2) +
            ' mm: filaments ' + fs.sort().join(', ') + '). A layer of one piece prints in one colour for now; colours that share a layer ' +
            '(a logo on a face) come next.';
        }
        L.slot = best - 1;
        if (best > maxF) maxF = best;
      }
    }
    return null;
  }

  /* the keys a painted project brings that are not a list of its filaments: the purge table and the colours' map */
  var MC_KEYS = /^(flush_volumes_matrix|flush_volumes_vector|flush_multiplier|filament_map)$/;
  /* ...and its prime tower: on or off, where it stands, its size and its walls (the planner's primeTower) */
  var TOWER_KEYS = /^(enable_prime_tower|prime_tower_\w+|wipe_tower_\w+|prime_volume_mode)$/;
  /**
   * MULTI-COLOUR (docs/MULTICOLOR.md): a plate whose painted pieces use more than one filament slices with their Studio project's filaments -
   * its slots' colours, types, temperatures and purge table - over the printer profile's template, which holds one filament (or two). The
   * per-filament lists of the project (one entry a filament, or two: a filament's two extruder variants) replace the template's; the rest of
   * the template stays. Returns assets with that config and `filamentOver` (the keys, for the file's CONFIG_BLOCK), or the assets as they
   * were; { error } when the paint uses a filament the project does not have.
   */
  function withProjectFilaments(assets, pieces, settings) {
    var P = lazy('nso_paint.js', 'NSO_Paint');
    var painted = (pieces || []).filter(function (p) { return p && p.paint && !p.support; });
    if (!painted.length || !P) return assets;
    var most = 0, file = null;
    painted.forEach(function (p) { P.filaments(p.paint).forEach(function (f) { if (f > most) most = f; }); if (!file && p.file) file = p.file; });
    if (most <= 1) return assets;
    var reg = root && root.nsoProjects, proj = file && reg && reg[file] ? reg[file].config : null;
    /* PAINTED HERE (Paint filament, or a project whose filament list is not open): the Print card's Filaments are the plate's - the build
       lists them as it lists a part's slot (expandFilaments) */
    if (!proj) {
      var st = settings || (function () { try { return readSettings(); } catch (e) { return null; } })(), nCard = 1 + ((st && st.extraFil) || []).length;
      if (nCard >= most) return Object.assign({}, assets, { cardPaint: most });
      return { error: 'This piece is painted in ' + most + ' filaments, but the Print card has ' + nCard + ' (Printer and filament > Filaments: + Add filament)' +
               (file ? ' - or open the Studio project it came from again, for its own filament list.' : '.') };
    }
    var listOf = function (v) { return Array.isArray(v) ? v : v == null ? [] : String(v).split(/[;,]/); };
    var n = listOf(proj.filament_colour).length;
    if (n < most) return { error: 'This piece is painted with filament ' + most + ', but its project has ' + n + ' filament' + (n === 1 ? '' : 's') + '.' };
    var tpl = assets.config, cfg = Object.assign({}, tpl), over = {};
    var tn = listOf(tpl.filament_settings_id).length || 1;
    /* a key of the template's filaments (one entry a filament, or two: a filament's extruder variants) that the project lists for its own */
    Object.keys(proj).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(tpl, k)) return;
      var v = proj[k], t = tpl[k];
      var perFil = Array.isArray(t) && (t.length === tn || t.length === 2 * tn) && Array.isArray(v) && (v.length === n || v.length === 2 * n) &&
                   (t.length === tn) === (v.length === n);
      if (!perFil && !MC_KEYS.test(k) && !TOWER_KEYS.test(k)) return;
      cfg[k] = Array.isArray(v) ? v.slice() : v;
      /* the G-code's CONFIG_BLOCK lists a filament once: a key kept per extruder variant gives its standard nozzle's (Studio: nozzle_temperature
         = 220,220,220 where the project has six) */
      over[k] = perFil && v.length === 2 * n ? v.filter(function (x, i) { return i % 2 === 0; }) : cfg[k];
    });
    /* A PROJECT THAT LISTS ONLY SOME OF ITS FILAMENTS' SETTINGS (MakerLab's image-to-3D export, 2026-12-31: 123 of the 153 filament keys -
       the slice went all the way and was then refused, "The template has no per-filament enable_overhang_bridge_fan to overlay"): each key
       it leaves out is the template's own filament's, once a filament, as the card's filaments are listed (expandFilaments) */
    FIL_KEYS.forEach(function (k) {
      var t = tpl[k];
      if (Object.prototype.hasOwnProperty.call(over, k) || !Array.isArray(t) || !t.length || t.length % tn) return;
      var per = t.length / tn, out = [];
      for (var j = 0; j < n; j++) for (var i = 0; i < per; i++) out.push(t[i]);
      cfg[k] = out;
      over[k] = per > 1 ? out.filter(function (x, i) { return i % per === 0; }) : out;
    });
    if (Array.isArray(tpl.filament_map) && !Array.isArray(proj.filament_map)) { cfg.filament_map = []; for (var fm = 0; fm < n; fm++) cfg.filament_map.push('1'); }
    /* which settings each filament changed from its preset: the project's, one entry a filament between the process's and the printer's */
    var pd = proj.different_settings_to_system, td = tpl.different_settings_to_system;
    if (Array.isArray(pd) && pd.length === n + 2 && Array.isArray(td) && td.length >= 2) cfg.different_settings_to_system = [td[0]].concat(pd.slice(1, n + 1), [td[td.length - 1]]);
    return Object.assign({}, assets, { config: cfg, filamentOver: over });
  }

  function build(objects, assets, opts) {
    opts = opts || {};
    var stage = opts.onStage || function () {};
    var SL = lazy('nso_slicer.js', 'NSO_Slicer'), PL = lazy('nso-print-planner.js', 'NSOPrintPlanner');
    lazy('nso_paint.js', 'NSO_Paint'); lazy('nso_paint_segment.js', 'NSO_PaintSegment');      /* a painted piece's colours, split for the slicer */
    if (!SL) return Promise.resolve({ ok: false, reason: 'The slicer (nso_slicer.js) did not load - check console.' });
    if (!PL) return Promise.resolve({ ok: false, reason: 'The print planner (nso-print-planner.js) did not load - check console.' });
    var settings = opts.settings ? cleanSettings(opts.settings) : null, over = {}, config;
    /* ONE FILAMENT, ONE SLOT: a plate printed in one filament names that filament once, as Studio's own slices do */
    if (!assets.filamentOver) assets = Object.assign({}, assets, { config: oneFilament(assets.config) });
    config = assets.config;
    var pillar = null, so = null;
    return Promise.resolve().then(function () {
      so = slicerOptions(SL, PL, objects, assets, settings);
      over = so.over; config = so.config;
      objectSliceOver(SL, PL, objects, assets, settings, so.o);
      supportDistancesFromHosts(objects);
      shrinkScale(objects, settings);
      /* THE CARD'S FILAMENTS: a part in another slot than the first - the plate's filaments written as Studio's project lists them */
      if (!assets.filamentOver && (assets.cardPaint > 1 || objects.some(function (ob) { return ob.slot > 0; }))) {
        var nf = settings ? 1 + (settings.extraFil || []).length : 1, hi = Math.max(0, (assets.cardPaint || 1) - 1);
        objects.forEach(function (ob) { if (ob.slot > hi) hi = ob.slot; });
        if (hi >= nf) throw new Error('A part prints in filament ' + (hi + 1) + ', but the card has ' + nf + ' filament' + (nf === 1 ? '' : 's') + ' (Printer and filament > Filaments).');
        var mf = expandFilaments(config, settings);
        config = mf.config; over = Object.assign({}, over, mf.over);
      }
      if (opts.stacks) so.o.columnStacks = true;       /* the supports card's Generate: the supports as they print come back with the file */
      stage('slicing', { objects: objects.length });
      return SL.run(objects, so.o);
    }).then(function (res) {
      if (!res.ok) return res;
      /* THE COOL PILLAR (docs/FILAMENTS.md "Cool pillar"): the layers too fast for the cool wait get a small pillar beside the part, up to the
         last of them, printed first on each layer: the wait is spent over it and whatever oozes goes into it, not onto the part */
      var ex0 = plannerExtras(config, settings);
      var braceEvery = settings && settings.braceEvery > 0 ? settings.braceEvery : 0;
      if (!braceEvery && (!ex0.coolWait || !coolPillarOf(assets.config, settings))) return res;
      pillar = coolPillarFor(objects, res, assets.printer.bed, { coolWait: coolPillarOf(assets.config, settings) ? ex0.coolWait : 0, cooling: ex0.cooling, braceEvery: braceEvery }, config);
      if (!pillar) return res;
      stage('slicing', { objects: objects.length + 1 });
      return SL.run(objects.concat([pillar.object]), so.o);
    }).then(function (res) {
      if (!res.ok) return { ok: false, reason: 'Slice refused: ' + res.reason };
      var mixed = layerSlots(objects, res);
      if (mixed) return { ok: false, reason: mixed };
      stage('writing', { layers: res.planes.length });
      var ex = plannerExtras(config, settings);
      /* a painted project's filaments go into the file's CONFIG_BLOCK as lists, under the card's own changes */
      if (assets.filamentOver) over = Object.assign({}, assets.filamentOver, over);
      /* THE LAYER HOOK BLOCKS: off unless the card's row is ticked (the owner, 2026-12-07: still in that day's wave bands, the row left on -
         the mini stopping after the wave layer's first strand). A file without the key is Studio's, with them: off goes to the planner as
         nso_layer_hook_blocks = 0, not among the changes from the profile */
      /* what this slice prints at, for the test squares' tags (objectFlowOf) */
      var cfgK = function (k) { var v = over[k] != null ? over[k] : config[k]; v = parseFloat(Array.isArray(v) ? v[0] : v); return v > 0 ? v : 1; };
      var tagRef = { first: ex.firstLayerFlow || cfgK('initial_layer_flow_ratio'), top: ex.topSurfaceFlow || cfgK('top_solid_infill_flow_ratio'), ratio: settings ? ratioNow(config, settings) : cfgK('filament_flow_ratio') };
      var hookConfig = settings && !settings.timelapse ? withOverlay(config, { nso_layer_hook_blocks: '0' }) : config;
      return PL.toGcode3mf(res, { extraFiles: opts.calibration ? [{ name: 'Metadata/nso_calibration.json', text: JSON.stringify(opts.calibration, null, 1) }] : null, config: hookConfig, printer: assets.printer, configOver: over, cooling: ex.cooling, filamentStart: ex.filamentStart, tempSteps: ex.tempSteps, bridgeTemp: ex.bridgeTemp, bridgeTempFrom: ex.bridgeTempFrom, hangSpeed: ex.hangSpeed, coolWait: ex.coolWait, speedPct: ex.speedPct, speedRamp: ex.speedRamp, pauseAt: ex.pauseAt, flowTest: ex.flowTest, interfaceWait: ex.interfaceWait, coolPillarObj: pillar ? objects.length : undefined,
                                fanTest: ex.fanTest, paTest: ex.paTest, retractTest: ex.retractTest, outerSpeedTest: ex.outerSpeedTest, innerSpeedTest: ex.innerSpeedTest, pressureAdvance: ex.pressureAdvance, firstLayerFlow: ex.firstLayerFlow, topSurfaceFlow: ex.topSurfaceFlow, objectTopFlow: objectTopFlowOf(res.objects, tagRef) || undefined, objectFlow: objectFlowOf(res.objects, tagRef) || undefined, objectPA: objectPAOf(res.objects) || undefined, objectFan: objectFanOf(res.objects, settings, objects) || undefined, objectFirstFan: objectFirstFanOf(res.objects, objects) || undefined, objectRetract: objectRetractOf(res.objects, objects) || undefined, visitLayers: visitLayersOf(objects) || undefined, objectBridgeFlow: objectBridgeFlowOf(res.objects, objects) || undefined, objectZOffset: objectZOffsetOf(res.objects, settings, objects) || undefined, objectSmallPerim: objectSmallPerimOf(res.objects, objects) || undefined }).then(function (out) {
        var seen = {};
        var labels = out.plan.labels.filter(function (l) { return !pillar || l.index !== objects.length; });   /* the pillar is no piece of the owner's */
        out.plan.layers.forEach(function (l) { l.features.forEach(function (f) { seen[f] = 1; }); });
        var st = out.plan.stats;
        return {
          ok: true, reason: '', bytes: out.bytes, features: Object.keys(seen), objects: labels.length,
          layerSeconds: out.plan.layers.map(function (l) { return l.printSeconds; }),                  // each layer's time as it prints (slowed, ramped)
          labels: labels.map(function (l) { return { id: l.id, name: l.name, index: l.index }; }),     // the gcode's OBJECT_ID of each object, in the order they were given
          stats: { layers: st.layers, seconds: st.seconds.total, startSeconds: st.seconds.start, grams: st.grams, filamentMm: st.filamentMm, maxZ: st.maxZ, tempBands: st.tempBands || null, bridgeTemp: st.bridgeTemp || null, coolWait: st.coolWait || null, speedPct: st.speedPct || null, speedRamp: st.speedRamp || null, waveTemp: st.waveTemp || null, nonplanar: st.nonplanar || null, coolPillar: pillar ? pillar.info : null, pauses: st.pauses || null, vase: st.vase || null, flowTest: st.flowTest || null, interfaceWait: st.interfaceWait || null,
                   fanTest: st.fanTest || null, paTest: st.paTest || null, retractTest: st.retractTest || null, outerSpeedTest: st.outerSpeedTest || null, innerSpeedTest: st.innerSpeedTest || null, pressureAdvance: st.pressureAdvance != null ? st.pressureAdvance : null, objectFlow: st.objectFlow || null, firstLayerFlow: st.firstLayerFlow || null, topSurfaceFlow: st.topSurfaceFlow || null, objectTopFlow: st.objectTopFlow || null,
                   changes: st.changes ? st.changes.length : 0, tower: st.tower || null, towerNote: st.towerNote || null },
          tune: settings ? tuneWords(config, ex.hangSpeed) : null,                                                             // the bridge and retraction numbers it prints with
          filament: filamentWords(config, settings),                                                             // what it prints with, in words
          settings: settings, changed: Object.keys(over),                                                        // what was sliced with, and what differs from the profile
          stacks: res.stacks ? stacksToPlate(res.stacks, assets.printer.bed) : null,                             // the supports as they print, in the plate's frame
          raft: raftToPlate(res, assets.printer.bed),                                                            // the raft as it prints, for the plate to draw
          report: sliceReport(res, out.plan.labels, st.layers)                                                              // what G-scope's Slice says of it (no paths)
        };
      });
    }).catch(function (err) {
      // the planner's refusal (toGcode3mf rejects with plan().reason), or whatever stopped the slice
      return { ok: false, reason: (err && err.message) || String(err) };
    });
  }

  /** The slice in G-scope's words (app-gscope-slice.js report): the slicer's result less its paths - each object's walls, overhangs and
   *  support, the options, the layers, the conflicts - each object under the OBJECT_ID the file prints it as. G-scope shows the plate's one
   *  slice with it (its Slice switch opens this slice, never one of its own). */
  function sliceReport(res, labels, fileLayers) {
    var idOf = {};
    (labels || []).forEach(function (l) { idOf[l.index] = l.id; });
    var opt = {};
    Object.keys(res.options || {}).forEach(function (k) { var v = res.options[k]; if (v == null || typeof v !== 'object') opt[k] = v; });
    return {
      ok: true, ms: res.ms, options: opt, raft: res.raft || null, fileLayers: fileLayers,   /* the file's layers (the support's own grid among the part's) */
      planes: (res.planes || []).map(function (p) { return { printZ: p.printZ, h: p.h }; }),
      conflicts: (res.conflicts || []).map(function (c) { return { layer: c.layer, index: c.index, printZ: c.printZ, a: c.a, b: c.b, areaMm2: c.areaMm2 }; }),
      objects: (res.objects || []).map(function (ob, i) {
        var sp = ob.support;
        return {
          id: idOf[i] != null ? idOf[i] : ob.id, key: ob.key, name: ob.name, role: ob.role, hostKey: ob.hostKey, flipped: !!ob.flipped, nonSolid: !!ob.nonSolid,
          wallCountHistogram: ob.wallCountHistogram || {}, sectionStats: ob.sectionStats || {},
          ownOptions: ob.partOver ? ob.partOver : null,              /* its own settings (the card's Object scope), as the slicer took them */
          layers: [{ brimLoops: ob.layers && ob.layers[0] ? ob.layers[0].brimLoops || 0 : 0 }],
          overhang: (ob.overhang || []).map(function (g) {
            return { firstZ: g.firstZ, footprintMm2: g.footprintMm2, standsOn: g.standsOn, coveredMm2: g.coveredMm2, uncoveredMm2: g.uncoveredMm2,
                     coveredBy: (g.coveredBy || []).map(function (c) { return { id: c.id, name: c.name }; }) };
          }),
          support: sp ? { hostName: sp.hostName, tips: sp.tips, zLo: sp.zLo, zHi: sp.zHi, sheets: (sp.sheets || []).map(function () { return {}; }) } : null
        };
      })
    };
  }

  /** The slicer's stacks (nso_slicer.js o.columnStacks) back from the bed's frame to the plate's (pieceObjects' shift undone). */
  function stacksToPlate(stacks, bed) {
    var dx = bed.x / 2, dy = bed.y / 2;
    var back = function (polys) { return polys.map(function (poly) { return poly.map(function (pt) { return [pt[0] - dx, pt[1] - dy]; }); }); };
    return stacks.map(function (st) {
      return { key: st.key, name: st.name, layers: st.layers.map(function (L) { return { z0: L.z0, z1: L.z1, printed: L.printed, S: back(L.S), I: back(L.I), T: back(L.T) }; }) };
    });
  }

  /** The raft's layers (nso_slicer.js addRaft) in the plate's frame: xy back from the bed's, z in the pieces' own frame (the raft lies
   *  under z 0, `lift` deep - the plate stands on it), each layer's outlines (holes and all) and whether it is interface. Null without one. */
  function raftToPlate(res, bed) {
    var ob = (res.objects || []).filter(function (x) { return x.role === 'raft'; })[0];
    if (!ob || !res.raft) return null;
    var dx = bed.x / 2, dy = bed.y / 2, sz = res.shiftZ || 0;
    return { lift: res.raft.liftMm, layers: ob.layers.map(function (L) {
      return { z0: L.printZ - L.h - sz, z1: L.printZ - sz, iface: L.paths.some(function (pth) { return pth.feature === 'Support interface'; }),
               polys: (L.sectionPolys || []).map(function (poly) { return poly.map(function (pt) { return [pt[0] - dx, pt[1] - dy]; }); }) };
    }) };
  }

  /** The filament a config prints with, in a few words (null with no settings: the profile's, untouched). */
  function filamentWords(config, settings) {
    if (!settings) return null;
    var PL = lazy('nso-print-planner.js', 'NSOPrintPlanner'), S = PL.settingsFrom(config), f = filamentOf(settings.filament);
    return f.label + ', ' + S.temp.nozzle + ' \u00b0C' + (S.temp.nozzleInitial !== S.temp.nozzle ? ' (first layer ' + S.temp.nozzleInitial + ')' : '') +
      ', bed ' + S.temp.bedInitial + ' \u00b0C, ' + S.filament.maxVolumetric + ' mm\u00b3/s';
  }
  /** The bridge and retraction numbers a config prints with, for the readout: "bridges 12 mm/s (flow 0.9), retract 0.8 mm at 30 mm/s, z-hop 0.4 mm".
   *  The bridge speed is what is printed: the row's, held under the filament's max flow over the bridge's round bead. */
  function tuneWords(config, hang) {
    var PL = lazy('nso-print-planner.js', 'NSOPrintPlanner'), S = PL.settingsFrom(config);
    var r1 = function (v) { return Math.round(v * 10) / 10; };
    return 'bridges ' + r1(bridgeSpeedOf(S)) + ' mm/s (flow ' + S.filament.bridgeFlow + ')' + (hang > 0 && hang < bridgeSpeedOf(S) ? ', hanging walls ' + r1(hang) + ' mm/s' : '') + ', flow ratio ' + S.filament.flow + ', retract ' + S.retract.length + ' mm at ' + S.retract.speed +
      ' mm/s, z-hop ' + S.retract.hop + ' mm';
  }
  /** The bridge temperature as written, for the readout: "bridges at 212 °C on 3 layers: 6 nozzle temperature changes while printing". */
  function bridgeTempWords(b) {
    if (!b) return '';
    if (!b.changes) return 'bridge temp ' + b.temp + ' \u00b0C set, but no layer has enough bridge for it';
    var ch = b.changes + ' nozzle temperature change' + (b.changes === 1 ? '' : 's') + ' while printing';
    if (b.fromLayer) return b.temp + ' \u00b0C from layer ' + b.fromLayer + ' to the top' + (b.layers ? ' (bridges on ' + b.layers + ' layer' + (b.layers === 1 ? '' : 's') + ')' : '') + ': ' + ch;
    return 'bridges at ' + b.temp + ' \u00b0C on ' + b.layers + ' layer' + (b.layers === 1 ? '' : 's') + ': ' + ch;
  }
  /** The speed a bridge over open air prints at: bridge_speed, never over what the max flow allows its bead. */
  function bridgeSpeedOf(S) {
    var PL = lazy('nso-print-planner.js', 'NSOPrintPlanner');
    var area = PL.beadOf(S, 'Bridge', S.infillWidthMm, S.layerMm, true).area;      /* a bridge over open air (the planner's own bead for it) */
    return S.filament.maxVolumetric > 0 ? Math.min(S.speed.bridge, S.filament.maxVolumetric / area) : S.speed.bridge;
  }

  /** The temperature steps as written, for the readout: 240, 235, 230 in 10 mm bands. */
  function bandWords(bands, bandMm) {
    if (!bands || bands.length < 2) return '';
    return 'temperature steps ' + bands.map(function (b) { return b.temp; }).join(', ') + ' \u00b0C in ' + bandMm + ' mm bands';
  }

  /** The settings in a few words, for the readout: "0.12 mm layers, 3 walls, 20 % grid, support below 30°, brim auto". */
  function settingsWords(st) {
    if (st.vase) return st.layer + ' mm layers, vase mode (one wall in a spiral, ' + st.botLayers + ' bottom layer' + (st.botLayers === 1 ? '' : 's') + '), brim ' + st.brim;
    return st.layer + ' mm layers, ' + st.walls + ' wall' + (st.walls === 1 ? '' : 's') + ', ' + st.density + ' % ' + (PATTERN_LABEL[st.pattern] || st.pattern) + (st.topSurf && st.topSurf !== 'monotonicline' ? ', ' + (PATTERN_LABEL[st.topSurf] || st.topSurf) + ' top' : '') +
      ', support below ' + st.angle + '°, ' + (st.raft > 0 ? 'raft ' + st.raft + ' layer' + (st.raft === 1 ? '' : 's') + ' (no brim)' : 'brim ' + st.brim);
  }

  /** Seconds as "1 h 05 min" / "42 min" / "30 s". */
  function fmtTime(sec) {
    var s = Math.round(sec);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    if (h) return h + ' h ' + (m < 10 ? '0' : '') + m + ' min';
    if (m) return m + ' min';
    return s + ' s';
  }

  /** The readout line: layers, estimated time, filament. */
  function describe(r) {
    var s = r.stats, out = s.layers + ' layers - ' + fmtTime(s.seconds) + ' - ' + s.grams.toFixed(1) + ' g filament';
    /* VASE MODE: how much of it is the one climbing wall */
    if (s.vase) out += ' - vase mode: ' + s.vase.layers + ' layer' + (s.vase.layers === 1 ? '' : 's') + ' spiral';
    /* MULTI-COLOUR (docs/MULTICOLOR.md): the changes, and the prime tower - where it went when the project's spot was under a piece */
    if (s.changes) {
      out += ' - ' + s.changes + ' filament change' + (s.changes === 1 ? '' : 's');
      if (s.tower) out += ', prime tower ' + (+s.tower.width.toFixed(1)) + ' x ' + (+s.tower.depth.toFixed(1)) + ' mm' + (s.tower.moved ? ' (moved clear of the pieces)' : '');
      else if (s.towerNote) out += ' (' + s.towerNote + ')';
    }
    return out;
  }

  /** Worker entry (see the card): build, with the file's bytes moved rather than copied. */
  function buildForWorker(objects, assets, onStage, settings, extra) {
    ((extra && extra.customFilaments) || []).forEach(function (c) { if (!FILAMENTS[c.id]) registerCustom(c); });
    return build(objects, assets, { onStage: onStage, settings: settings || null, stacks: !!(extra && extra.stacks), calibration: extra && extra.calibration || null }).then(function (r) {
      var b = r.bytes, move = [];
      if (b) {
        if (b.byteOffset !== 0 || b.byteLength !== b.buffer.byteLength) r.bytes = b = b.slice();
        move.push(b.buffer);
      }
      return { result: r, move: move };
    });
  }

  var api = {
    PROFILES: PROFILES, ENGINE: ENGINE, profileFor: profileFor, readTemplate: readTemplate, pieceObjects: pieceObjects, offBed: offBed, inExcludeArea: inExcludeArea, setDownFloating: setDownFloating,
    fileName: fileName, gcodeName: gcodeName, build: build, withProjectFilaments: withProjectFilaments, layerSlots: layerSlots, fmtTime: fmtTime, describe: describe, buildForWorker: buildForWorker,
    SETTINGS_DEFAULT: SETTINGS_DEFAULT, settingsFromConfig: settingsFromConfig, cleanSettings: cleanSettings, profileCooling: profileCooling,
    configOverlay: configOverlay, withOverlay: withOverlay, nsoBaseline: nsoBaseline, plateProject: plateProject,
    qualityOverlay: qualityOverlay, qualitiesOf: qualitiesOf, nozzlesOf: nozzlesOf, presetConfig: presetConfig,
    FILAMENTS: FILAMENTS, addCustomFilament: addCustomFilament, updateCustomFilament: updateCustomFilament, removeCustomFilament: removeCustomFilament, filamentType: filamentType, oneFilament: oneFilament, listedFilament: listedFilament, LIST_PLA: LIST_PLA, filamentBase: filamentBase, filamentKeys: filamentKeys, filamentWords: filamentWords, bandWords: bandWords, tuneWords: tuneWords, bridgeTempWords: bridgeTempWords, bridgeTempOf: bridgeTempOf, hangSpeedOf: hangSpeedOf, coolWaitOf: coolWaitOf, coolPillarOf: coolPillarOf, coolPillarFor: coolPillarFor,
    plannerExtras: plannerExtras, fanCap: fanCap, objectFlowOf: objectFlowOf, objectPAOf: objectPAOf, objectFanOf: objectFanOf, objectFirstFanOf: objectFirstFanOf, objectRetractOf: objectRetractOf, supportDistancesFromHosts: supportDistancesFromHosts, objectSmallPerimOf: objectSmallPerimOf, objectTopFlowOf: objectTopFlowOf, printerKeyOf: printerKeyOf,
    slicerOptions: slicerOptions, objectSliceOver: objectSliceOver, PART_KEYS: PART_KEYS, partOverKeys: partOverKeys, flushVolume: flushVolume, expandFilaments: expandFilaments
  };

  // ===========================================================================
  // The card
  // ===========================================================================

  if (typeof document === 'undefined' || !document.getElementById) return api;

  var $ = function (id) { return document.getElementById(id); };
  var S = { scope: 'plate', plateSt: null, scopeObj: null, scopeSel: null, busy: false, job: null, result: null, sig: null, setSig: null, pieces: null, profile: null, assets: {}, timer: null, t0: 0, stage: '', hook: null, exporting: false,
            seededFor: null, touched: false,
            project: null, projectSeen: undefined, projectOff: null };   /* the project the rows are from (plateProject), the one last seen, and one Profile values let go */

  function say(msg, isErr) {
    if (typeof setStatus === 'function') setStatus(msg, !!isErr);
    else if (isErr) console.error(msg); else console.log(msg);
  }

  /** The card's one voice: a readout line, or a refusal in red. */
  function readout(text, bad) {
    var el = $('slice-readout');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-bad', !!bad);
  }

  function plateId() { return typeof state !== 'undefined' && state ? state.plate : null; }

  /** The plate's pieces as pieceObjects() takes them, off G-scope's reader of the plate. */
  function readPieces() {
    var MS = root.NSO_MICROSCOPE;
    if (!MS || !MS.plateObjects) return null;
    return MS.plateObjects().map(function (o) {
      var m = (state.models || []).find(function (x) { return x && x.id === o.sourceId; });
      var sup = m && m.nsoSupport ? m.nsoSupport : null;
      var placed = o.placedIndex != null ? state.placed[o.placedIndex] : null;
      var pm = placed && (state.models || []).find(function (x) { return x && x.id === placed.sourceId; });
      /* a support the supports card drew as it prints is sliced as the tree it was built as (nsoSupportSliceSoup) */
      var soup = sup && typeof root.nsoSupportSliceSoup === 'function' ? root.nsoSupportSliceSoup(m, o.positions) : o.positions;
      return { name: o.name, file: m && m.sourceFile ? m.sourceFile : null, soup: soup, sourceId: o.sourceId, support: !!sup, brim: !!(sup && sup.brim), hostSourceId: sup && !sup.stack ? sup.hostSourceId : undefined /* a stack's separator holds every piece over it */, interfaceLayers: sup ? sup.interfaceLayers : undefined, sheetLayerMm: sup ? sup.sheetLayerMm : undefined,
               slabLayers: sup && sup.stack ? sup.slabLayers : undefined, supportGapMm: sup && sup.stack ? sup.topGapMm : undefined, supportBottomGapMm: sup && sup.stack ? sup.bottomGapMm : undefined,
               nonSolid: !!(pm && typeof root.nsoNonSolid === 'function' && root.nsoNonSolid(pm)),
               /* its painted colours, while its triangles are the ones they were read with (the soup keeps the piece's order) */
               paint: !sup && m && m.paint && root.NSO_Paint && root.NSO_Paint.fits(m.paint, (o.positions || []).length) ? m.paint : null,
               settings: m && m.slicerSettings ? Object.assign({}, m.slicerSettings) : null,      // a support's own slicer overrides ride into a 3MF
               printOver: !sup && m && m.nsoPrintOver ? partOverKeys(m.nsoPrintOver) : null,   // the part's own settings (the card's Object scope)
               slot: !sup && m && m.nsoSlot > 0 ? m.nsoSlot : 0 };                              // ...and the plate's filament it prints in (0-based)
    });
  }

  // ---- the card's Slice settings -----------------------------------------------

  var SET_IDS = ['slice-set-nozzle', 'slice-set-quality', 'slice-set-layer', 'slice-set-walls', 'slice-set-density', 'slice-set-pattern'].concat(EXTRA_ROWS.map(function (R) { return R.id; })).concat([
                 'slice-set-angle', 'slice-set-brim', 'slice-set-raft', 'slice-set-raft-gap', 'slice-set-iface-angle', 'slice-set-iface',
                 'slice-set-filament', 'slice-set-plate', 'slice-set-nozzle-temp', 'slice-set-first-temp', 'slice-set-bed-temp', 'slice-set-max-flow',
                 'slice-set-temp-step', 'slice-set-temp-band',
                 'slice-set-bridge-speed', 'slice-set-bridge-flow', 'slice-set-hang-speed', 'slice-set-bridge-temp', 'slice-set-bridge-temp-from', 'slice-set-flow-ratio', 'slice-set-retract-len', 'slice-set-retract-speed', 'slice-set-retract-before', 'slice-set-zhop',
                 'slice-set-pa', 'slice-set-fan-max', 'slice-set-first-fan', 'slice-set-fan-off', 'slice-set-fan-test', 'slice-set-pa-test', 'slice-set-retract-test', 'slice-set-outer-speed-test', 'slice-set-inner-speed-test', 'slice-set-first-flow', 'slice-set-top-flow', 'cal-nozzle-material',
                 /* Bambu's Advanced support rows, on the Supports card (docs/SUPPORT-ADVANCED.md) */
                 'slice-set-sup-density', 'slice-set-sup-expand', 'slice-set-sup-walls', 'slice-set-sup-topz', 'slice-set-sup-bottomz', 'slice-set-sup-base',
                 'slice-set-sup-base-spacing', 'slice-set-sup-angle', 'slice-set-sup-iface-pattern', 'slice-set-sup-iface-spacing', 'slice-set-sup-expansion',
                 'slice-set-sup-xy', 'slice-set-sup-zover', 'slice-set-sup-first-gap', 'slice-set-sup-bridge', 'slice-set-sup-indep',
                 /* the wall generator and Arachne's levers (Quality) */
                 'slice-set-wall-gen', 'slice-set-wall-angle', 'slice-set-wall-filter', 'slice-set-wall-translen', 'slice-set-wall-dist', 'slice-set-min-wall', 'slice-set-min-feature',
                 /* the top / bottom shells (Strength) */
                 'slice-set-top-layers', 'slice-set-top-thick', 'slice-set-bot-layers', 'slice-set-bot-thick', 'slice-set-vase']);
  /* the wall generator's rows: the row, and its name in the settings */
  /** Arachne's six levers show under the generator only when it is Arachne (Classic has none of them). */
  function wallRows() {
    var sel = $('slice-set-wall-gen'), box = $('slice-arachne-rows');
    if (box) box.hidden = !(sel && sel.value === 'arachne');
  }
  /** The scarf joint's four rows of its own show only with Override ticked; without it, the line under says what the filament does. */
  var SCARF_TYPE_LABEL = { none: 'no scarf joint', external: 'a scarf joint on contours', all: 'a scarf joint on contours and holes' };
  function seamRows() {
    var ov = $('slice-set-scarf-override'), box = $('slice-scarf-rows'), note = $('slice-scarf-note');
    var on = !!(ov && ov.checked);
    if (box) box.hidden = !on;
    if (!note) return;
    var t = on ? null : templateConfig();
    var type = t ? cfgRaw(t, 'filament_scarf_seam_type') : '';
    note.textContent = on ? '' : 'The filament\u2019s own: ' + (SCARF_TYPE_LABEL[type] || SCARF_TYPE_LABEL.none) +
      (type === 'external' || type === 'all' ? ' (start ' + (cfgRaw(t, 'filament_scarf_height') || '10%') + ' of the layer, ' + (cfgRaw(t, 'filament_scarf_length') || '10') + ' mm long)' : '') +
      '. Tick Override to set one here.';
    note.hidden = on;
  }
  /* the four rows that are a filament's own numbers: the row, and its name in the settings */
  var FILAMENT_SUP_ROWS = [['slice-set-sup-topz', 'supTopZ']];
  /* a row's value from the filament's own: the Bed row on a plate its preset gives 0 (PETG on the Cool Plate) gets its Smooth PEI temperature,
     so the file isn't sliced with the heater off (the owner: PETG wouldn't stick under 65 on the P1S Cool Plate) */
  function rowBase(base, k) {
    if (!base) return null;
    if (k === 'bedTemp' && !(base.bedTemp > 0) && base.bedAlt) return base.bedAlt.temp;
    return base[k] != null ? base[k] : null;
  }
  var FILAMENT_ROWS = [['slice-set-nozzle-temp', 'nozzleTemp'], ['slice-set-first-temp', 'firstTemp'], ['slice-set-bed-temp', 'bedTemp'], ['slice-set-max-flow', 'maxFlow'],
                       ['slice-set-flow-ratio', 'flowRatio'], ['slice-set-retract-len', 'retractLen'], ['slice-set-retract-speed', 'retractSpeed'], ['slice-set-retract-before', 'retractBefore'], ['slice-set-zhop', 'zHop'],
                       ['slice-set-bridge-speed', 'bridgeSpeed'], ['slice-set-bridge-flow', 'bridgeFlow'], ['slice-set-hang-speed', 'hangSpeed'], ['slice-set-bridge-temp', 'bridgeTemp'], ['slice-set-cool-wait', 'coolWait'], ['slice-set-speed-ramp', 'speedRamp'],
                       ['slice-set-pa', 'pa'], ['slice-set-fan-max', 'fanMax'], ['slice-set-first-fan', 'firstFan'], ['slice-set-fan-off', 'fanOff'], ['slice-set-first-flow', 'firstFlow'], ['slice-set-top-flow', 'topFlow']];

  /** The line under the bridge rows: the speed a bridge will really print at (the row's, or what the filament's max flow allows). */
  function bridgeNote() {
    var el = $('slice-bridge-note');
    if (!el) return;
    var cfg = knownConfig(), PL = lazy('nso-print-planner.js', 'NSOPrintPlanner'), text = '';
    if (cfg && PL) {
      try {
        var st = readSettings(), c2 = withOverlay(cfg, configOverlay(cfg, st)), Sx = PL.settingsFrom(c2), v = bridgeSpeedOf(Sx);
        if (v < Sx.speed.bridge - 0.05) {
          text = 'Bridges print at ' + (Math.round(v * 10) / 10) + ' mm/s: the max flow of ' + Sx.filament.maxVolumetric + ' mm\u00b3/s holds them under the ' +
            Sx.speed.bridge + ' set here.';
        }
      } catch (err) { text = ''; }
    }
    el.textContent = text;
    el.hidden = !text;
  }

  /** The plate's printer's template settings as the card's Nozzle and Quality make them, once the card has fetched them (else null). */
  function knownConfig() {
    var t = templateConfig();
    if (!t) return null;
    var nz = $('slice-set-nozzle'), q = $('slice-set-quality'), pt = $('slice-set-plate');
    var c = presetConfig(t, nz ? nz.value : null, q ? q.value : null);
    /* the plate picked: the filament's bed temperature is that plate's (bedKeyOf) */
    return pt && pt.value && BED_KEYS[pt.value] && c ? Object.assign({}, c, { curr_bed_type: pt.value }) : c;
  }
  /* THE PLATES a printer takes (Bambu's printer presets: the A1 mini has no Engineering Plate - its eng_plate_temp is 0) */
  var PLATE_NAMES = { 'Textured PEI Plate': 'Textured PEI', 'High Temp Plate': 'Smooth PEI / High Temp', 'Cool Plate': 'Cool Plate',
                      'Supertack Plate': 'Cool Plate SuperTack', 'Engineering Plate': 'Engineering Plate' };
  function platesFor(config) {
    return Object.keys(PLATE_NAMES).filter(function (k) { var v = parseFloat(cfgRaw(config, BED_KEYS[k])); return k === 'Textured PEI Plate' || v > 0; });
  }
  function plateRow(config) {
    var sel = $('slice-set-plate');
    if (!sel || !config) return;
    var was = sel.value || cfgRaw(config, 'curr_bed_type') || 'Textured PEI Plate', list = platesFor(templateConfig() || config);
    sel.innerHTML = list.map(function (k) { return '<option value="' + k + '">' + PLATE_NAMES[k] + '</option>'; }).join('');
    sel.value = list.indexOf(was) >= 0 ? was : 'Textured PEI Plate';
  }
  /** The plate's printer's template settings, as the template has them. */
  function templateConfig() {
    var p = profileFor(plateId()), a = p && S.assets[p.id];
    return a ? a.config : null;
  }

  /* NOZZLE AND QUALITY (docs/PRINT-CARD.md "Nozzle and quality"): the two pickers' choices for the plate's printer, the quality's labelled
     as Studio's without its printer ("0.28 mm Extra Draft") */
  function qualityLabel(name) { var m = /^([\d.]+)mm (.*?) @BBL/.exec(name || ''); return m ? (+m[1]).toFixed(2) + ' mm ' + m[2] : name; }
  function fillNozzleRows(nozzle, quality) {
    var t = templateConfig(), nzEl = $('slice-set-nozzle'), qEl = $('slice-set-quality');
    if (!nzEl || !qEl || !t) return;
    var nz = nozzleName(nozzle != null ? nozzle : nzEl.value), list = nozzlesOf(t);
    if (list.indexOf(nz) < 0) nz = nozzleName(cfgRaw(t, 'nozzle_diameter') || '0.4');
    nzEl.innerHTML = list.map(function (n) { return '<option value="' + n + '">' + n + ' mm</option>'; }).join('');
    nzEl.value = nz;
    var qs = qualitiesOf(t, nz);
    if (!qs.length) { qEl.innerHTML = '<option value="">' + (cfgRaw(t, 'print_settings_id') || 'the profile\'s') + '</option>'; qEl.disabled = true; return; }
    qEl.disabled = false;
    qEl.innerHTML = qs.map(function (q) { return '<option value="' + q.name + '">' + qualityLabel(q.name) + (q.standard ? ' (default)' : '') + '</option>'; }).join('');
    var want = qs.some(function (q) { return q.name === quality; }) ? quality : (qs.filter(function (q) { return q.standard; })[0] || qs[0]).name;
    qEl.value = want;
  }
  /** A nozzle or quality just picked: the rows start again at it - the filament and its rows, and the project, stay. */
  function reseedQuality(nozzleChanged) {
    var t = templateConfig();
    if (!t) return;
    var st = readSettings();
    if (nozzleChanged) fillNozzleRows(st.nozzle, null);
    var nz = $('slice-set-nozzle').value, q = $('slice-set-quality').value;
    var fresh = settingsFromConfig(presetConfig(t, nz, q));
    fresh.nozzle = +nz; fresh.quality = q; fresh.filament = st.filament; fresh.project = st.project;
    S.seedForce = true;
    try { showSettings(fresh); } finally { S.seedForce = false; }
    showFilamentRows();
  }

  /** A preset's process settings, split: `rows` { row id: value } for those the card has a row for (shown there, and a number typed wins),
   *  `rowless` { key: value } for the rest (written with the filament, and named in the line under it). */
  function presetParts(config, id) {
    var f = filamentOf(id), out = { rows: {}, rowless: {} };
    if (!f.process || !config) return out;
    var ids = { walls: 'slice-set-walls', density: 'slice-set-density', pattern: 'slice-set-pattern', angle: 'slice-set-angle' };
    EXTRA_ROWS.forEach(function (R) { ids[R.key] = R.id; });
    SUP_ROWS.concat(WALL_ROWS).forEach(function (r) { ids[r[1]] = r[0]; });
    var plain = settingsFromConfig(config);
    Object.keys(f.process).forEach(function (k) {
      if (config[k] === undefined || k === 'bridge_speed') return;
      var o = {}; o[k] = f.process[k];
      var st = settingsFromConfig(withOverlay(config, o)), shown = false;
      Object.keys(ids).forEach(function (key) { if (JSON.stringify(st[key]) !== JSON.stringify(plain[key])) { out.rows[ids[key]] = st[key]; shown = true; } });
      if (!shown && cfgRaw(config, k) !== f.process[k]) out.rowless[k] = f.process[k];
    });
    return out;
  }
  var presetWas = {};   /* row id -> what it showed before a preset filled it */

  /** The four filament rows at the picked filament's own values (a filament just picked, or the template just fetched). */
  function showFilamentRows() {
    var sel = $('slice-set-filament'), base = filamentBase(knownConfig(), sel ? sel.value : LIST_PLA);
    FILAMENT_ROWS.forEach(function (r) { var el = $(r[0]), v = rowBase(base, r[1]); if (el) el.value = v != null ? String(v) : ''; });
    /* a preset's process rows: the last preset's put back, then this one's */
    Object.keys(presetWas).forEach(function (id) { var el = $(id); if (el) { if (el.type === 'checkbox') el.checked = presetWas[id]; else el.value = presetWas[id]; } });
    presetWas = {};
    var parts = presetParts(templateConfig() || knownConfig(), sel ? sel.value : LIST_PLA);
    Object.keys(parts.rows).forEach(function (id) {
      var el = $(id); if (!el) return;
      presetWas[id] = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'checkbox') el.checked = !!parts.rows[id]; else el.value = String(parts.rows[id]);
    });
    /* the support rows a filament holds (its tune): picking it puts its value in the row - a number typed there afterwards wins */
    FILAMENT_SUP_ROWS.forEach(function (r) { var el = $(r[0]); if (el && base && base[r[1]] != null) el.value = String(base[r[1]]); });
    /* WHAT WAS DIALED IN (app-calibrate.js, docs/CALIBRATION.md): the Calibrate section's saved values for this printer, nozzle, filament and
       spool stand where the filament's own did - a number typed (or a saved setting's) still wins after this */
    var cal = typeof root.nsoCalibrationRows === 'function' ? (function () { try { return root.nsoCalibrationRows(); } catch (err) { return null; } })() : null;
    if (cal) Object.keys(cal).forEach(function (id) { var el = $(id); if (!el) return; if (el.type === 'checkbox') el.checked = !!+cal[id]; else el.value = String(cal[id]); });
  }

  /** The line under the filament rows: what the picked filament needs of the owner, and the temperature steps as they will be written. */
  function filamentNote() {
    var el = $('slice-filament-note');
    if (!el) return;
    var st = readSettings(), f = filamentOf(st.filament), base = filamentBase(knownConfig(), st.filament), parts = [];
    var rowless = f.process ? Object.keys(presetParts(templateConfig() || knownConfig(), st.filament).rowless) : [];
    if (rowless.length) parts.push('Its preset also sets, with no row here: ' + rowless.map(function (k) { return k.replace(/_/g, ' ') + ' ' + f.process[k]; }).join(', ') + '.');
    if (f.external) parts.push(f.label + ': external spool only, not the AMS. When sending, untick the AMS and flow dynamics calibration.');
    /* an abrasive filament on a nozzle set as stainless: Studio and the printer would say so - say it here first */
    var hrc = parseFloat((filamentKeys(knownConfig() || {}, st.filament) || {}).required_nozzle_HRC);
    if (hrc > 20 && st.nozzleMat !== 'hardened') parts.push(f.label + ' asks for a hardened steel nozzle. With one fitted, set Calibrate > Nozzle is: Hardened steel, so the file says so.');
    if (f.tune && base) parts.push(base.bridgeTemp ? 'It brings its own bridge temperature (' + base.bridgeTemp + ' \u00b0C, under Quality; 0 there turns it off).'
      : 'Its bridges print at its own nozzle temperature. A Bridge temp typed under Quality changes it while printing, for this job.');
    if (st.tempStep) {
      var t0 = st.nozzleTemp != null ? st.nozzleTemp : base ? base.nozzleTemp : null, t1 = st.firstTemp != null ? st.firstTemp : base ? base.firstTemp : null;
      if (t0 != null) {
        parts.push('Temperature steps: ' + t0 + ', ' + (t0 + st.tempStep) + ', ' + (t0 + 2 * st.tempStep) + ' \u00b0C ... one band every ' + st.tempBand +
          ' mm of height, first layer ' + t1 + ' \u00b0C' + (base ? '. This filament prints between ' + base.rangeLow + ' and ' + base.rangeHigh + ' \u00b0C.' : '.'));
      }
    }
    el.textContent = parts.join(' ');
    el.hidden = !parts.length;
  }

  /** The interface rule, one choice shared with G-scope's Slice settings (its page keeps it). */
  function interfaceRule() {
    if ($('sup-on')) return 'column';                      /* the Print card: the column rule, no choice (the sheet typing stays in the engine for the gates) */
    return typeof root.nsoSupportInterfaceRule === 'function' && root.nsoSupportInterfaceRule() === 'column' ? 'column' : null;
  }

  /** A test's own settings ({ ids: the piece's model ids, settings }), or null: only while one of its pieces is on the plate. */
  function testOverrideNow() {
    var o = S.testOverride;
    if (!o || !o.settings) return null;
    var placed = (typeof state !== 'undefined' && state && state.placed) || [];
    return placed.some(function (e) { return e && o.ids.indexOf(e.sourceId) >= 0; }) ? o.settings : null;
  }
  /** The plate's settings: the rows as they stand, or - while the card shows a part's own (the Object scope) - the plate's as they stood. */
  function readSettings() {
    var st = S.scope === 'object' && S.plateSt ? cleanSettings(JSON.parse(JSON.stringify(S.plateSt))) : readRows();
    st.layerEdits = layerEditsNow();                          /* the plate's layer edits (G-scope), whichever scope the card shows */
    /* A TEST'S OWN SETTINGS (the owner, 2026-12-23: "I really want to disconnect the wave settings from the print card settings ... why on
       earth is the print card involved in a wave test limit?" - a 60 mm head start sliced as 50, the row's limit; a floor list dropped for
       want of a row): while the test's piece is on the plate its settings go to the slicer as the test's card has them - not through the
       rows, their limits or what they happen to hold. The filament and the printer stay the card's. */
    var ov = testOverrideNow();
    if (ov) Object.assign(st, ov);
    return st;
  }
  /** The card's filaments after the first: [{ filament, colour }], as the rows hold them. */
  /**
   * THE CARD'S FILAMENTS FOR PAINT (app-mask.js Paint filament, the owner 2026-12-14): [{ colour, label }], slot 1 the card's own filament
   * and colour, then each Filaments row - the choices Paint filament offers and the colours it shows the faces in.
   */
  /**
   * A piece's paint as Studio's paint_color, one code a written triangle (src: each written triangle's index in the piece's soup). A
   * triangle the reader turned (a mirrored part: its code is in the file's corner order, the other way round from the soup's) keeps a
   * whole-triangle code as it is and gives up a split one - the colour it is mostly in - since the split would land mirrored.
   */
  root.nsoPaintColorCodes = function (paint, src) {
    var P = root.NSO_Paint, own = function (i) { return paint.ext ? (paint.ext[i] || 1) : 1; };
    var any = false, out = src.map(function (i) {
      var c = paint.codes[i], ext = own(i), z = [0, 0, 0];
      if (!c && ext <= 1) return null;
      if (!c) { any = true; return P.leafCode(ext); }
      var whole = null, leaves = 0, bad = P.decode(c, z, z, z, function (p, q, r, st) { leaves++; whole = st; }) < 0;
      if (bad) return null;
      if (paint.flip && paint.flip[i] && leaves > 1) {
        var A = [0, 0, 0], B = [1, 0, 0], C = [0, 1, 0], area = {};
        P.decode(c, A, B, C, function (p, q, r, st) { var a = Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); area[st] = (area[st] || 0) + a; });
        var best = 0, top = -1; Object.keys(area).forEach(function (k) { if (area[k] > top) { top = area[k]; best = +k; } });
        any = true; return best > 0 ? P.leafCode(best) : (ext > 1 ? P.leafCode(ext) : null);
      }
      /* state 0 of a part in another filament: Studio reads 0 as the object's - the part's own written out */
      if (leaves === 1 && whole === 0) return ext > 1 ? (any = true, P.leafCode(ext)) : null;
      any = true; return c;
    });
    return any ? out : null;
  };
  root.nsoCardFilaments = function () {
    var src = $('slice-set-filament'), nameOf = function (id) {
      if (src) for (var i = 0; i < src.options.length; i++) if (src.options[i].value === id) return src.options[i].textContent;
      return id || 'filament';
    };
    var c1 = $('slice-set-colour1'), first = { colour: (c1 && c1.value) || '#f2f2f2', label: nameOf(src ? src.value : null) };
    return [first].concat(readFilRows().map(function (f) { return { colour: f.colour, label: nameOf(f.filament) }; }));
  };
  function readFilRows() {
    var out = [], list = $('slice-fil-list');
    if (list) [].forEach.call(list.querySelectorAll('.print-fil-row'), function (li) {
      var sel = li.querySelector('select'), col = li.querySelector('input[type=color]');
      if (sel) out.push({ filament: sel.value, colour: col ? col.value : '#FFFFFF' });
    });
    return out;
  }
  /** The filament rows after the first, to these (each a filament - the Filament row's choices - and a colour, with its x). */
  function fillRows(list) {
    var ul = $('slice-fil-list'), src = $('slice-set-filament');
    if (!ul) return;
    ul.textContent = '';
    (list || []).forEach(function (f, i) {
      var li = document.createElement('li'); li.className = 'print-fil-row';
      var n = document.createElement('span'); n.className = 'print-fil-n'; n.textContent = String(i + 2);
      var sel = document.createElement('select'); sel.className = 'vp-select'; sel.title = 'Filament ' + (i + 2) + ': AMS slot ' + (i + 2) + '.';
      if (src) [].forEach.call(src.options, function (o) { var c = document.createElement('option'); c.value = o.value; c.textContent = o.textContent; sel.appendChild(c); });
      sel.value = f.filament;
      if (sel.value !== f.filament && src) sel.value = src.value;
      var col = document.createElement('input'); col.type = 'color'; col.className = 'print-fil-colour'; col.value = colourOf(f.colour) || '#FFFFFF';
      col.title = 'Filament ' + (i + 2) + '\'s colour: the purge between colours is worked out from it (Studio\'s), and the printer shows it.';
      var x = document.createElement('button'); x.type = 'button'; x.className = 'print-scope-clear'; x.textContent = '\u00d7';
      x.title = 'Take filament ' + (i + 2) + ' away (its parts go back to filament 1).';
      x.addEventListener('click', function () {
        var cur = readFilRows(); cur.splice(i, 1); fillRows(cur);
        ((typeof state !== 'undefined' && state && state.models) || []).forEach(function (m) { if (m && m.nsoSlot > 0) { if (m.nsoSlot === i + 1) delete m.nsoSlot; else if (m.nsoSlot > i + 1) m.nsoSlot--; } });
        filsChanged();
      });
      li.appendChild(n); li.appendChild(sel); li.appendChild(col); li.appendChild(x);
      ul.appendChild(li);
    });
  }
  function filsChanged() { if (S.scope !== 'object') S.touched = true; scopeView(); refresh(); }
  /** The plate's filaments, 1 + the rows after it. */
  function filCount() { return 1 + readFilRows().length; }

  /** The settings as the card's rows hold them, clamped. */
  function readRows() {
    var v = function (id) { var el = $(id); return el ? (el.type === 'checkbox' ? !!el.checked : el.value) : undefined; };
    var sup = {}; SUP_ROWS.concat(WALL_ROWS).forEach(function (r) { sup[r[1]] = v(r[0]); });
    EXTRA_ROWS.forEach(function (R) { if ($(R.id)) sup[R.key] = v(R.id); });
    return cleanSettings(Object.assign(sup, {
      nozzle: v('slice-set-nozzle'), quality: v('slice-set-quality') || null, layer: v('slice-set-layer'), walls: v('slice-set-walls'), density: v('slice-set-density'),
      pattern: v('slice-set-pattern'), angle: $('slice-set-angle') ? v('slice-set-angle') : v('sup-angle'), brim: v('slice-set-brim'),   /* ONE angle: with no row of its own, the Print card's */
      raft: v('slice-set-raft'), raftGap: v('slice-set-raft-gap'), ifaceAngle: v('slice-set-iface-angle'),
      interfaceRule: $('slice-set-iface') ? v('slice-set-iface') : interfaceRule(),
      filament: v('slice-set-filament'), nozzleTemp: v('slice-set-nozzle-temp'), firstTemp: v('slice-set-first-temp'),
      bedTemp: v('slice-set-bed-temp'), maxFlow: v('slice-set-max-flow'), tempStep: v('slice-set-temp-step'), tempBand: v('slice-set-temp-band'),
      bridgeSpeed: v('slice-set-bridge-speed'), bridgeFlow: v('slice-set-bridge-flow'), hangSpeed: v('slice-set-hang-speed'), bridgeTemp: v('slice-set-bridge-temp'), bridgeTempFrom: v('slice-set-bridge-temp-from'), coolWait: v('slice-set-cool-wait'), coolPillar: v('slice-set-cool-pillar'), pauseAt: v('slice-set-pause-at'), braceEvery: v('slice-set-brace'), flowTest: v('slice-set-flow-test'), supExactGap: v('slice-set-sup-exact'), ifaceWait: v('slice-set-sup-iface-wait'), speedPct: v('slice-set-speed-pct'), speedRamp: v('slice-set-speed-ramp'),
      nozzleMat: v('cal-nozzle-material'), plateType: v('slice-set-plate') || null,
      pa: v('slice-set-pa'), fanMax: v('slice-set-fan-max'), firstFan: v('slice-set-first-fan'), fanOff: v('slice-set-fan-off'), firstFlow: v('slice-set-first-flow'), firstFlowRatio: typeof root.nsoFirstFlowRatio === 'function' ? root.nsoFirstFlowRatio(v('slice-set-first-flow')) : null, topFlow: v('slice-set-top-flow'), fanTest: v('slice-set-fan-test'), paTest: v('slice-set-pa-test'), retractTest: v('slice-set-retract-test'), outerSpeedTest: v('slice-set-outer-speed-test'), innerSpeedTest: v('slice-set-inner-speed-test'),
      colour1: v('slice-set-colour1'), extraFil: readFilRows(),
      flowRatio: v('slice-set-flow-ratio'), retractLen: v('slice-set-retract-len'), retractSpeed: v('slice-set-retract-speed'), retractBefore: v('slice-set-retract-before'), zHop: v('slice-set-zhop'),
      project: S.project, studioSupports: false
    }));
  }

  /** The rows to these values (the interface row shows the shared choice). */
  function showSettings(st) {
    var set = function (id, val) { var el = $(id); if (!el || val == null) return; if (el.type === 'checkbox') el.checked = !!val; else el.value = String(val); };
    var full = cleanSettings(st); SUP_ROWS.concat(WALL_ROWS).forEach(function (r) { set(r[0], full[r[1]]); });
    EXTRA_ROWS.forEach(function (R) { set(R.id, full[R.key]); });
    wallRows(); seamRows();
    fillNozzleRows(st.nozzle, st.quality);
    set('slice-set-layer', st.layer); set('slice-set-walls', st.walls);
    set('slice-set-density', st.density); set('slice-set-pattern', st.pattern); set('slice-set-angle', st.angle);
    /* ONE angle: the Print card's Angle starts at the profile's support threshold too (the card reads its areas again at it). The rows are
       seeded more than once - when the page opens, and again when the printer's template has been fetched - so an angle changed since the
       last seed is the owner's and is left alone: only Profile values (S.seedForce) lays the profile's over it. */
    if (!$('slice-set-angle') && $('sup-on') && st.angle != null && $('sup-angle')) {
      var fld = $('sup-angle'), mine = S.seedAngle == null || String(fld.value) === String(S.seedAngle) || !!S.seedForce;
      if (mine && String(fld.value) !== String(st.angle)) {
        fld.value = String(st.angle);
        if (root.NSO_SUPPORTS_CARD && typeof root.NSO_SUPPORTS_CARD.angle === 'function') { try { root.NSO_SUPPORTS_CARD.angle(st.angle); } catch (err) { /* the card is closed: its field holds the value */ } }
      }
      if (mine) S.seedAngle = st.angle;
    }
    set('slice-set-brim', st.brim); set('slice-set-raft', st.raft); set('slice-set-raft-gap', st.raftGap); set('slice-set-iface-angle', st.ifaceAngle);
    set('slice-set-iface', interfaceRule() || '');
    /* the filament: a null row shows the filament's own value (empty until the template is fetched) */
    var tc = templateConfig(); if (tc) { plateRow(tc); set('slice-set-plate', full.plateType || cfgRaw(tc, 'curr_bed_type') || 'Textured PEI Plate'); }
    set('slice-set-filament', listedFilament(st.filament)); set('slice-set-temp-step', st.tempStep == null ? 0 : st.tempStep); set('slice-set-temp-band', st.tempBand == null ? 10 : st.tempBand);
    set('slice-set-bridge-temp-from', st.bridgeTempFrom == null ? '' : st.bridgeTempFrom);
    set('slice-set-cool-pillar', st.coolPillar == null ? '' : st.coolPillar ? 'on' : 'off');
    set('slice-set-pause-at', (st.pauseAt || []).join(', '));
    set('slice-set-brace', st.braceEvery ? st.braceEvery : '');
    set('slice-set-flow-test', st.flowTest ? st.flowTest.join(', ') : '');
    set('slice-set-fan-test', st.fanTest ? st.fanTest.join(', ') : '');
    set('slice-set-pa-test', st.paTest ? st.paTest.join(', ') : '');
    set('slice-set-retract-test', st.retractTest ? st.retractTest.join(', ') : '');
    set('slice-set-outer-speed-test', st.outerSpeedTest ? st.outerSpeedTest.join(', ') : '');
    set('slice-set-inner-speed-test', st.innerSpeedTest ? st.innerSpeedTest.join(', ') : '');
    set('slice-set-sup-exact', !!st.supExactGap);
    set('slice-set-sup-iface-wait', st.ifaceWait ? st.ifaceWait : '');
    set('slice-set-speed-pct', st.speedPct > 0 ? st.speedPct : 100);
    presetWas = {};
    showFilamentRows();
    FILAMENT_ROWS.forEach(function (r) { if (st[r[1]] != null) set(r[0], st[r[1]]); });
    if (tc && Object.keys(presetWas).length) {
      var dflt = settingsFromConfig(tc);
      EXTRA_ROWS.forEach(function (R) { if (presetWas[R.id] !== undefined && JSON.stringify(full[R.key]) !== JSON.stringify(dflt[R.key])) set(R.id, full[R.key]); });
    }
    set('slice-set-colour1', full.colour1 || (tc && colourOf(cfgRaw(tc, 'filament_colour'))) || '#FFFFFF');
    fillRows(full.extraFil);
    filamentNote(); bridgeNote();
  }

  /** The rows back to the profile's values: the template's when the card has it, else the profile's usual ones (the same, for both
   *  profiles) until the open card has fetched it (seedFromTemplate). */
  function seedSettings(profile, reset) {
    if (S.scope === 'object') setScope('plate');          /* the rows go back to the profile's: the plate's rows */
    S.seededFor = profile ? profile.id : null;
    S.touched = false;
    /* Profile values lets the plate's project go (its Project settings button brings it back) */
    if (reset && S.project) { S.projectOff = S.project.file; S.project = null; }
    var known = profile && S.assets[profile.id];
    S.seedForce = !!reset;
    try { showSettings(known ? settingsFromConfig(S.project ? withOverlay(known.config, projectOverlay(known.config)) : known.config) : SETTINGS_DEFAULT); } finally { S.seedForce = false; }
    seeded(!!reset);
    if (known && S.project) relayProject(known);
    projectLine();
  }
  /**
   * WHO WINS. A project stands where the printer profile stood: the saved setting the card shows lays its rows over it as over the profile
   * (seeded) - and then the rows the project itself changed are the project's again. What the owner set in Studio is what a slice to
   * compare with Studio's must have; the saved setting keeps every other row. "Changed" is against Bambu's STOCK template, as Studio's own
   * list is (different_settings_to_system): a project's support_top_z_distance 0.33 is its own change though NSO's baseline is 0.33 too.
   */
  function relayProject(asset) {
    if (!S.project || !asset) return;
    var config = asset.stock || asset.config;
    var plain = settingsFromConfig(config), mine = settingsFromConfig(withOverlay(config, projectOverlay(config))), st = readSettings(), moved = 0;
    Object.keys(mine).forEach(function (k) {
      if (k === 'project' || JSON.stringify(mine[k]) === JSON.stringify(plain[k])) return;
      if (JSON.stringify(st[k]) !== JSON.stringify(mine[k])) { st[k] = mine[k]; moved++; }
    });
    if (!moved) return;
    S.seedForce = true;
    try { showSettings(st); } finally { S.seedForce = false; }
  }
  /**
   * A STUDIO PROJECT'S OBJECTS' OWN SETTINGS (its Objects tab: model_settings.config) become those parts' own on the card - the rows a part
   * can have (PART_KEYS); a part that already has its own keeps them. What NSO's project 3MF wrote comes back the same way.
   */
  function takeProjectObjects(config) {
    var pj = S.projectInfo, reg = root && root.nsoProjects, ent = pj && reg && reg[pj.file];
    if (!ent || !ent.objects || !ent.objects.length || typeof state === 'undefined' || !state) return;
    var plain = settingsFromConfig(config);
    ent.objects.forEach(function (o) {
      var keys = {};
      Object.keys(o.keys || {}).forEach(function (k) { keys[k] = Array.isArray(o.keys[k]) ? String(o.keys[k][0]) : String(o.keys[k]); });
      var mine = settingsFromConfig(withOverlay(config, keys)), over = {};
      PART_KEYS.forEach(function (k) { if (JSON.stringify(mine[k]) !== JSON.stringify(plain[k])) over[k] = mine[k]; });
      if (!Object.keys(over).length) return;
      (state.models || []).forEach(function (m) {
        if (!m || m.nsoSupport || m.nsoPrintOver || m.sourceFile !== pj.file) return;
        var nm = String(m.name || '').replace(/\.(stl|step|stp|obj|3mf)$/i, ''), on = String(o.name || '').replace(/\.(stl|step|stp|obj|3mf)$/i, '');
        if (nm && nm === on) m.nsoPrintOver = over;
      });
    });
  }
  /** The project's keys that differ from this template (what its rows start at). */
  function projectOverlay(config) {
    var out = {};
    if (S.project) Object.keys(S.project.keys).forEach(function (k) { if (cfgRaw(config, k) !== S.project.keys[k].trim()) out[k] = S.project.keys[k]; });
    return out;
  }
  /**
   * THE PLATE'S PROJECT: parts opened from a Studio project slice with its settings, from the moment they are on the plate (Profile values
   * lets it go, Project settings brings it back); parts that are not one project's are the profile's again. Looked at whenever the card
   * refreshes, twice a second, and before every slice (which waits for the rows) - so G-scope's Slice, with the card shut, has them too.
   * A promise of the rows being set while they are being set (the template is fetched first), else null.
   */
  function checkProject() {
    if (S.busy) return null;
    var pj = plateProject(), pk = pj ? pj.file + '|' + JSON.stringify(pj.keys) : null;
    if (pk === S.projectSeen) return S.projectPending || null;
    S.projectSeen = pk;
    if (pj && S.projectOff !== pj.file) return useProject(pj);
    if (!pj && S.project) { S.project = null; S.projectInfo = null; seedSettings(profileFor(plateId())); return null; }
    projectLine();
    return null;
  }
  /** The rows to the plate's project (plateProject): its changes over the printer profile's template, fetched first. A promise. */
  function useProject(pj) {
    var profile = profileFor(plateId());
    S.project = pj ? projectOf(pj) : null;
    S.projectInfo = pj || null;
    if (pj) S.projectOff = null;
    projectLine();
    if (!profile) return null;
    var done = S.projectPending = loadAssets(profile).then(function (a) {
      if (S.projectPending === done) S.projectPending = null;
      if (S.busy || profileFor(plateId()) !== profile) return;
      S.seedForce = true;
      try { showSettings(settingsFromConfig(S.project ? withOverlay(a.config, projectOverlay(a.config)) : a.config)); } finally { S.seedForce = false; }
      seeded(false);                       /* the saved setting shown lays its rows over the project's... */
      relayProject(a);                     /* ...and what the project changed is the project's again */
      takeProjectObjects(a.config);        /* ...and its objects' own settings are those parts' own (the card's Object scope) */
      S.touched = true;
      projectLine(); filamentNote(); bridgeNote(); refresh();
    }, function () { if (S.projectPending === done) S.projectPending = null; /* not served: Slice says which file is missing */ });
    return done;
  }
  /** The line under the printer: the project the rows are from, what it changed, and what is not taken. */
  function projectLine() {
    var box = $('slice-project'), txt = $('slice-project-note'), use = $('slice-project-use');
    if (!box) return;
    var pj = S.projectInfo, on = !!(S.project && pj);
    var seen = plateProject();
    box.hidden = !seen;
    if (!seen) return;
    if (use) { use.hidden = on; use.textContent = 'Project settings'; }
    if (!on) { txt.textContent = seen.file + ' is a Studio project: Project settings slices it with the settings it was sliced with in Studio (' + Object.keys(seen.keys).length + ' changed).'; return; }
    var ks = Object.keys(pj.keys), prof = profileFor(plateId()), a = prof && S.assets[prof.id], tplPreset = a ? cfgRaw(a.config, 'print_settings_id') : '', tplPrinter = a ? cfgRaw(a.config, 'printer_model') : '';
    var parts = [ks.length ? 'Rows from ' + pj.file + '\'s project settings - the ' + ks.length + ' it changed' + (pj.preset ? ' from ' + pj.preset : '') + ': ' +
      ks.map(function (k) { return k + ' ' + pj.keys[k]; }).join(', ') + '.'
      : pj.file + ' changed none of ' + (pj.preset || 'its process preset') + '\'s settings: the rows are the card\'s.'];
    if (pj.preset && tplPreset && pj.preset !== tplPreset) parts.push('Its process is ' + pj.preset + ', the printer profile\'s ' + tplPreset + ': only what it changed is taken.');
    if (pj.printer && tplPrinter && pj.printer !== tplPrinter) parts.push('It was sliced for the ' + pj.printer + ', the plate is the ' + tplPrinter + '.');
    if (pj.filament) parts.push('Its filament: ' + pj.filament + ' (the Filament row is the card\'s).');
    if (pj.objects && pj.objects.length) parts.push(pj.objects.map(function (o) { return (o.name || 'an object') + ' has its own ' + o.keys.join(', '); }).join('; ') + ' in the project: the rows a part can have are taken as its own (Settings for: Object); the rest not taken (one set of settings a plate).');
    txt.textContent = parts.join(' ');
  }
  /* the rows have been put to the profile's values: the Supports card's saved settings (app-supports-card.js) lay their own back over them - a
     saved setting holds through a reload and a change of printer - unless this was the Reset button, which is the owner asking for the profile's */
  function seeded(reset) { if (root && typeof root.nsoSliceRowsSeeded === 'function') { try { root.nsoSliceRowsSeeded(reset); } catch (err) { /* the card's own */ } } }

  /** The open card fetches its profile's template once, and rows nobody has changed take its values. A template another path fetched first
      (G-scope's Slice, Preview, before the card was ever opened) is taken the same way when the card opens: before 2026-12-08 the card
      skipped it, and Nozzle offered 0.4 alone and Quality one choice until a reload or another printer. */
  function seedFromTemplate(profile) {
    if (!profile || S.seeding === profile.id) return;
    if (S.assets[profile.id]) { if (S.templateFor !== profile.id) fromTemplate(profile, S.assets[profile.id]); return; }
    S.seeding = profile.id;
    loadAssets(profile).then(function (a) { S.seeding = null; fromTemplate(profile, a); },
      function () { S.seeding = null; /* not served: the rows keep the usual values, and Slice says which file is missing */ });
  }
  function fromTemplate(profile, a) {
    if (S.seededFor !== profile.id || S.busy) return;     // another printer since, or a slice running: the next refresh tries again
    S.templateFor = profile.id;
    if (S.touched) {
      /* rows already changed: they stay; the template gives the Nozzle and Quality lists, and an empty filament row the filament's own value */
      var st = readSettings();
      fillNozzleRows(st.nozzle, st.quality);
      /* ...and the Plate list, the plate picked kept (it stayed Textured PEI alone after a reload: Calibrate's Plate, 2026-12-11) */
      plateRow(a.config);
      var base = filamentBase(knownConfig(), ($('slice-set-filament') || {}).value);
      FILAMENT_ROWS.forEach(function (r) { var el = $(r[0]), v = rowBase(base, r[1]); if (el && el.value === '' && v != null) el.value = String(v); });
      filamentNote(); refresh();
      return;
    }
    showSettings(settingsFromConfig(S.project ? withOverlay(a.config, projectOverlay(a.config)) : a.config)); seeded(false); refresh();
  }

  function setSettingsOpen(on) {
    var box = $('slice-settings'), b = $('slice-settings-toggle');
    if (box) box.hidden = !on;
    if (b) b.setAttribute('aria-expanded', String(!!on));
  }

  function settingsSignature() { return JSON.stringify([readSettings(), allPartOvers()]); }   /* a part's own settings changed: the slice is stale too */

  /** What the plate is now, in a line: a slice made from another plate is not this one's. */
  function plateSignature() {
    var parts = [plateId()];
    state.placed.forEach(function (p) {
      if (!p || !p.mesh) return;
      p.mesh.updateMatrixWorld(true);
      var pm = (state.models || []).find(function (m) { return m && m.id === p.sourceId; });
      var ns = !!(pm && typeof root.nsoNonSolid === 'function' && root.nsoNonSolid(pm));          /* a piece flagged non-solid slices otherwise */
      parts.push(p.sourceId + ':' + (p.mesh.geometry ? p.mesh.geometry.uuid : '') + ':' + p.mesh.matrixWorld.elements.join(',') + (ns ? ':ns' : ''));
    });
    return parts.join('|');
  }

  function fetchAsset(path, kind) {
    return fetch(path).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return kind === 'json' ? r.json() : r.arrayBuffer();
    }).catch(function (err) {
      throw new Error('Can\'t load ' + path + ' (' + ((err && err.message) || err) + '). It is a static file served next to index.html - ' +
        'check that the fixtures/ folder is on the server.');
    });
  }

  /* NSO'S BASELINE (docs/FILAMENTS.md "A printer and a filament"): what NSO prints with where Bambu's stock profile says otherwise, written
     into the printer's template as it is fetched - so the card starts at it, an untouched card changes nothing more, and the file lists it
     among the process's changes (orange in Studio), as it is one.
       support_top_z_distance 0.33 (Bambu's 0.2): the owner's baseline for PLA and PETG. PLA on the P1S (2026-11-24: 0.2, 0.26, 0.28,
       0.30, 0.33) - 0.33 the least that released: every smaller gap left little tree tips welded on; at 0.33 easy on obliques, fair on
       slopes, pliers in tight spots. PETG on the A1 mini (the Supporttest, 2026-11-23). A template that says something else keeps it. */
  function nsoBaseline(config) {
    var NSO_BASELINE = { support_top_z_distance: { from: '0.2', to: '0.33' } };   /* (here, not beside it: the module's code after its export runs only as declarations) */
    var over = {};
    Object.keys(NSO_BASELINE).forEach(function (k) {
      var b = NSO_BASELINE[k], v = cfgRaw(config, k);
      if (v === '' || Math.abs(parseFloat(v) - parseFloat(b.from)) < 1e-9) over[k] = b.to;
    });
    /* Bambu PLA Basic on the P1S: max flow 30 mm^3/s (Bambu's 21) - the owner's flow bars of 2026-11-26 (three 110 x 14 mm bars, 16 to 36
       mm^3/s at 220 C, the long sides at the asked speed up to about 490 mm/s): walls held to 36, one faint line on all three where 28 stepped
       to 30 (z 21). 30 keeps a margin under what held. */
    if (/P1S/.test(cfgRaw(config, 'printer_model')) && /^Bambu PLA Basic/.test(cfgRaw(config, 'filament_settings_id')) &&
        Math.abs(parseFloat(cfgRaw(config, 'filament_max_volumetric_speed')) - 21) < 1e-9) over.filament_max_volumetric_speed = '30';
    return Object.keys(over).length ? withOverlay(config, over) : config;
  }

  /** The profile's template settings and frozen blocks, fetched once (NSO's baseline written in). */
  function loadAssets(profile) {
    if (S.assets[profile.id]) return Promise.resolve(S.assets[profile.id]);
    return Promise.all([fetchAsset(profile.frozen, 'json'), fetchAsset(profile.template, 'bytes')]).then(function (a) {
      return readTemplate(new Uint8Array(a[1])).then(function (config) {
        return (S.assets[profile.id] = { printer: a[0], config: nsoBaseline(config), stock: config });   /* stock: Bambu's own, what a project's changes are from */
      });
    });
  }

  function engineUrls() {
    var out = [];
    for (var i = 0; i < ENGINE.length; i++) {
      var el = document.querySelector('script[src^="' + ENGINE[i] + '"]');
      if (!el || !el.src) return null;
      out.push(el.src);
    }
    return out;
  }

  /**
   * The slice on a worker: { cancel(), promise }. A progress message per stage
   * comes back to onStage. A page that cannot start a worker slices in-thread
   * (and freezes while it does).
   */
  function runAway(objects, assets, onStage, settings, extra) {
    /* THE OWNER'S OWN FILAMENTS GO WITH THE JOB (2026-12-04: JAYO PETG, added starting as ELEGOO PETG, sliced as the profile's PLA - 190 to
       240 C, its tower refused at 249). A worker has no localStorage, so it never knew them, and an unknown filament is the profile's own */
    extra = Object.assign({}, extra || {}, { customFilaments: customList() });
    var urls = engineUrls();
    var canWorker = urls && typeof Worker === 'function' && typeof Blob === 'function' && root.URL && URL.createObjectURL;
    if (!canWorker) {
      var dead = false;
      return {
        cancel: function () { dead = true; },
        promise: new Promise(function (go) { setTimeout(go, 0); }).then(function () {
          return build(objects, assets, { onStage: onStage, settings: settings || null, stacks: !!(extra && extra.stacks), calibration: extra && extra.calibration || null });
        }).then(function (r) { if (dead) return new Promise(function () {}); return r; })
      };
    }
    var code = 'importScripts(' + urls.map(function (u) { return JSON.stringify(u); }).join(',') + ');\n' +
      'self.onmessage = function (e) {\n' +
      '  var d = e.data;\n' +
      '  self.NSO_Print.buildForWorker(d.objects, d.assets, function (s, info) { self.postMessage({ stage: s, info: info }); }, d.settings, d.extra)\n' +
      '    .then(function (o) { self.postMessage({ result: o.result }, o.move); },\n' +
      '          function (err) { self.postMessage({ error: (err && err.message) || String(err) }); });\n' +
      '};\n';
    var url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), w;
    try { w = new Worker(url); } catch (err) { URL.revokeObjectURL(url); return null; }
    var done = false;
    var promise = new Promise(function (resolve, reject) {
      w.onmessage = function (e) {
        if (e.data.stage) { onStage(e.data.stage, e.data.info); return; }
        done = true;
        if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.result);
      };
      w.onerror = function (ev) { done = true; reject(new Error((ev && ev.message) || 'the slicer stopped')); };
      var move = objects.map(function (o) { return o.soup.buffer; });
      w.postMessage({ objects: objects, assets: assets, settings: settings || null, extra: extra || null }, move);
    }).then(function (r) { cleanup(); return r; }, function (err) { cleanup(); throw err; });
    function cleanup() { try { w.terminate(); } catch (e) { /* gone */ } try { URL.revokeObjectURL(url); } catch (e2) { /* ditto */ } }
    return {
      cancel: function () { if (!done) { done = true; cleanup(); } },
      promise: promise
    };
  }

  // ---- the card's state -----------------------------------------------------

  function setBusy(on) {
    S.busy = on;
    SET_IDS.concat(['slice-settings-reset']).forEach(function (id) { var el = $(id); if (el) el.disabled = !!on; });
    var go = $('btn-slice-go'), cancel = $('btn-slice-cancel'), bar = $('slice-progress'), stage = $('slice-stage');
    if (go) go.disabled = on;
    if (cancel) cancel.hidden = !on;
    if (bar) bar.hidden = !on;
    if (stage) stage.hidden = !on;
    if (!on && S.timer) { clearInterval(S.timer); S.timer = null; }
    syncActions();
  }

  function stageText() {
    var secs = Math.round((Date.now() - S.t0) / 1000);
    var el = $('slice-stage');
    if (el) el.textContent = S.stage + ' - ' + secs + ' s';
    if (S.hook && S.hook.onStage) S.hook.onStage(S.stage + ' - ' + secs + ' s');
  }

  function onStage(name, info) {
    S.stage = name === 'slicing'
      ? 'Slicing ' + info.objects + ' object' + (info.objects === 1 ? '' : 's')
      : 'Writing the G-code and packing the file (' + info.layers + ' layers)';
    stageText();
  }

  function isFresh() { return !!(S.result && S.result.ok && S.sig === plateSignature() && S.setSig === settingsSignature()); }

  /** Export and Preview exist only for a slice of the plate as it stands. */
  function syncActions() {
    var fresh = isFresh(), ok = !S.busy && fresh;
    S.shownFresh = fresh;                                  /* what the buttons were last set by: the card's look (bind) compares */
    ['btn-slice-export', 'btn-slice-saveas', 'btn-slice-send', 'btn-slice-preview'].forEach(function (id) { var b = $(id); if (b) b.disabled = !ok || (id === 'btn-slice-send' && S.sending); });
  }

  /** The profile line, and a slice shown stale when the plate has moved on. */
  /* THE RAFT ON THE PLATE (the owner: "draw the raft on plate too"). A slice with a raft lifts everything on the plate the raft's height
     (nso_slicer.js raftPlan); the plate is drawn as it prints: the bed (its surface, grid, border and ticks - display only) lowered by that
     lift and the raft's layers drawn between it and the pieces, the base Support's light green, the interface a darker one. The pieces do
     not move (the slice stays the plate's), and the raft is no piece: never picked, never sliced, never exported. It goes when the slice
     it came from is the plate's no more. */
  var RAFT_VIEW = { group: null, lowered: null, key: null };
  function bedParts() {
    if (typeof state === 'undefined' || !state) return [];
    return [state.plateMesh, state.plateGrid, state.plateBorder].concat(state.plateTicks || []).filter(function (o) { return o && o.position; });
  }
  function clearRaftView() {
    if (RAFT_VIEW.group) {
      if (RAFT_VIEW.group.parent) RAFT_VIEW.group.parent.remove(RAFT_VIEW.group);
      RAFT_VIEW.group.traverse(function (o) { if (o.geometry) o.geometry.dispose(); });
      RAFT_VIEW.mats.forEach(function (m) { m.dispose(); });
    }
    if (RAFT_VIEW.lowered) RAFT_VIEW.lowered.forEach(function (e) { e[0].position.y = e[1]; });
    if (RAFT_VIEW.watch) clearInterval(RAFT_VIEW.watch);
    RAFT_VIEW = { group: null, lowered: null, key: null, watch: 0 };
  }
  function signedArea2(poly) { var a = 0; for (var i = 0, n = poly.length; i < n; i++) { var u = poly[i], v = poly[(i + 1) % n]; a += u[0] * v[1] - v[0] * u[1]; } return a / 2; }
  function insidePoly(poly, x, y) {
    var c = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  /* a layer's outlines as three.js shapes: each outer loop with the holes inside it */
  function raftShapes(polys) {
    var outers = [], holes = [];
    polys.forEach(function (pl) { if (pl.length >= 3) (signedArea2(pl) > 0 ? outers : holes).push(pl); });
    return outers.map(function (o) {
      var sh = new THREE.Shape(o.map(function (pt) { return new THREE.Vector2(pt[0], pt[1]); }));
      holes.forEach(function (h) { if (insidePoly(o, h[0][0], h[0][1])) sh.holes.push(new THREE.Path(h.map(function (pt) { return new THREE.Vector2(pt[0], pt[1]); }))); });
      return sh;
    });
  }
  function showRaftView(raft) {
    clearRaftView();
    if (!raft || !raft.layers || !raft.layers.length || typeof THREE === 'undefined' || typeof state === 'undefined' || !state || !state.scene) return false;
    var g = new THREE.Group(), base = new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.85, metalness: 0 }),
        face = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85, metalness: 0 }), none = function () {};
    g.name = 'nso-raft-view';
    raft.layers.forEach(function (L) {
      var shapes = raftShapes(L.polys || []), h = L.z1 - L.z0;
      if (!shapes.length || !(h > 0)) return;
      var geo = new THREE.ExtrudeGeometry(shapes, { depth: h, bevelEnabled: false, curveSegments: 1 });
      geo.translate(0, 0, L.z0);
      var m = new THREE.Mesh(geo, L.iface ? face : base);
      m.rotation.x = -Math.PI / 2;               /* Z-up mm to the scene's Y-up: (x, y, z) -> (x, z, -y) */
      m.raycast = none;                          /* no piece: a click goes through it */
      m.castShadow = false; m.receiveShadow = true;
      g.add(m);
    });
    if (!g.children.length) { base.dispose(); face.dispose(); return false; }
    state.scene.add(g);
    RAFT_VIEW.group = g; RAFT_VIEW.mats = [base, face];
    RAFT_VIEW.lowered = bedParts().map(function (o) { var y = o.position.y; o.position.y = y - raft.lift; return [o, y]; });
    /* nothing tells this card the plate changed: while a raft is drawn it looks once a second, and a piece moved or a setting changed takes it off */
    RAFT_VIEW.watch = setInterval(function () { if (!S.busy && S.sig && !isFresh()) refresh(); }, 1000);
    return true;
  }

  /*
   * PLATE AND OBJECT (docs/PRINT-CARD.md "Plate and Object"; the owner, 2026-12-07: "a toggle for plate/object", as Studio's Global /
   * Objects). Plate: the rows are the plate's. Object: pick a part (the list, or the plate's selection) and the rows show its settings - the
   * plate's with its own over them; a row changed now is that part's alone (the model's nsoPrintOver), marked, and its x takes it back to
   * the plate's. Rows the whole plate shares (PART_KEYS says which a part can have) are greyed while a part is shown. The plate's settings
   * wait in S.plateSt meanwhile: a slice reads them (readSettings), each part's own ride on its piece (readPieces -> printOver).
   */
  var PART_IDS = (function () {
    var m = { walls: 'slice-set-walls', density: 'slice-set-density', pattern: 'slice-set-pattern', firstFan: 'slice-set-first-fan' };
    EXTRA_ROWS.forEach(function (R) { m[R.key] = R.id; });
    WALL_ROWS.forEach(function (r) { m[r[1]] = r[0]; });
    var out = {};
    PART_KEYS.forEach(function (k) { if (m[k]) out[k] = m[k]; });
    return out;
  })();
  function plateParts() {
    var seen = {}, out = [];
    ((typeof state !== 'undefined' && state && state.placed) || []).forEach(function (pl) {
      var m = pl && modelOf(pl.sourceId);
      if (!m || m.nsoSupport || seen[m.id]) return;
      seen[m.id] = 1;
      out.push({ id: m.id, name: pl.name || m.name || 'part' });
    });
    return out;
  }
  function modelOf(id) { return (typeof state !== 'undefined' && state && state.models || []).find(function (m) { return m && m.id === id; }) || null; }
  function allPartOvers() {
    var out = {};
    (typeof state !== 'undefined' && state && state.models || []).forEach(function (m) {
      if (m && m.nsoPrintOver && Object.keys(m.nsoPrintOver).length) out[m.id] = m.nsoPrintOver;
      if (m && m.nsoSlot > 0) out[m.id + ':slot'] = m.nsoSlot;          /* the filament a part prints in: a slice is stale when it moves */
    });
    return out;
  }
  /** The plate's selected piece's model id, or null. */
  function selectedPartId() {
    if (typeof state === 'undefined' || !state || state.selectedIndex == null || state.selectedIndex < 0) return null;
    var pl = state.placed && state.placed[state.selectedIndex];
    return pl ? pl.sourceId : null;
  }
  function rowBox(el) { return el && (el.closest('.vp-bend-field') || el.closest('label') || el); }
  function setScope(scope) {
    if (scope === S.scope || (scope !== 'plate' && scope !== 'object')) return;
    if (scope === 'object') {
      var parts = plateParts();
      if (!parts.length) { readout('Put a part on the plate to give it its own settings.', true); return; }
      S.plateSt = readRows();
      S.scope = 'object';
      var sel = selectedPartId();
      S.scopeObj = parts.some(function (p) { return p.id === sel; }) ? sel : parts.some(function (p) { return p.id === S.scopeObj; }) ? S.scopeObj : parts[0].id;
      S.scopeSel = sel;
    } else {
      var st = S.plateSt;
      S.scope = 'plate';
      S.plateSt = null;
      scopeLocks(false);
      if (st) { S.seedForce = true; try { showSettings(st); } finally { S.seedForce = false; } }
    }
    scopeView();
    refresh();
  }
  /** The rows the whole plate shares, greyed (and back). */
  function scopeLocks(on) {
    var own = {};
    Object.keys(PART_IDS).forEach(function (k) { own[PART_IDS[k]] = 1; });
    var fils = $('slice-fils');
    if (fils) { fils.classList.toggle('is-scope-off', !!on); [].forEach.call(fils.querySelectorAll('input, select, button'), function (el) { el.disabled = !!on; }); }
    SET_IDS.concat(['sup-angle', 'sup-on']).forEach(function (id) {
      var el = $(id);
      if (!el || own[id]) return;
      if (on) { if (!el.disabled) { el.disabled = true; el.dataset.scopeLock = '1'; } }
      else if (el.dataset.scopeLock) { el.disabled = false; delete el.dataset.scopeLock; }
      var box = rowBox(el); if (box) box.classList.toggle('is-scope-off', !!on);
    });
  }
  /** The toggle, the parts' list and - with a part picked - the rows at its settings, its own marked. */
  function scopeView() {
    var bP = $('print-scope-plate'), bO = $('print-scope-object'), box = $('print-scope-objects'), list = $('print-scope-list'), note = $('print-scope-note');
    var obj = S.scope === 'object';
    if (bP) { bP.classList.toggle('is-on', !obj); bP.setAttribute('aria-pressed', String(!obj)); }
    if (bO) { bO.classList.toggle('is-on', obj); bO.setAttribute('aria-pressed', String(obj)); }
    var card = $('print-scope'); if (card) card.classList.toggle('is-object', obj);
    var parts = plateParts();
    var f1 = $('slice-set-filament'), f1n = document.querySelector('#slice-fils > .print-fil-row .print-fil-name');
    if (f1 && f1n) f1n.textContent = f1.options[f1.selectedIndex] ? f1.options[f1.selectedIndex].textContent : 'the Filament row';
    if (list) {
      list.textContent = '';
      parts.forEach(function (p) {
        var m = modelOf(p.id), own = m && m.nsoPrintOver ? Object.keys(partOverKeys(m.nsoPrintOver)) : [];
        var nf = filCount();
        if (!obj && !own.length && nf < 2) return;               /* the plate's view lists the parts with settings of their own (and every part, with filaments to pick) */
        var li = document.createElement('li');
        li.className = 'print-scope-item' + (obj && p.id === S.scopeObj ? ' is-on' : '');
        var nm = document.createElement('button'); nm.type = 'button'; nm.className = 'print-scope-name'; nm.textContent = p.name;
        nm.title = obj ? 'Show ' + p.name + '\'s settings in the rows below.' : 'Give ' + p.name + ' settings of its own: the Object view, with it picked.';
        nm.addEventListener('click', function () { if (S.scope !== 'object') setScope('object'); S.scopeObj = p.id; S.scopeSel = selectedPartId(); scopeView(); });
        var ct = document.createElement('span'); ct.className = 'print-scope-count';
        ct.textContent = own.length ? own.length + ' own' : 'plate\'s';
        ct.title = own.length ? 'Its own: ' + own.map(rowName).join(', ') : 'Every row as the plate\'s.';
        li.appendChild(nm);
        if (nf > 1 && m) {
          /* THE FILAMENT IT PRINTS IN: one of the plate's (the card's Filaments) */
          li.classList.add('has-slot');
          var cols = [($('slice-set-colour1') || {}).value || '#FFFFFF'].concat(readFilRows().map(function (f) { return f.colour; }));
          var ss = document.createElement('select'); ss.className = 'vp-select print-scope-slot';
          ss.title = 'The filament ' + p.name + ' prints in (the plate\'s Filaments, under Printer and filament).';
          for (var fi = 0; fi < nf; fi++) { var op = document.createElement('option'); op.value = String(fi); op.textContent = String(fi + 1); ss.appendChild(op); }
          ss.value = String(Math.min(nf - 1, m.nsoSlot > 0 ? m.nsoSlot : 0));
          var sw = document.createElement('span'); sw.className = 'print-scope-swatch'; sw.style.background = cols[+ss.value];
          var wrap = document.createElement('span'); wrap.className = 'print-scope-slotwrap'; wrap.appendChild(sw); wrap.appendChild(ss);
          ss.addEventListener('change', function (ev) { ev.stopPropagation(); var v = +ss.value; if (v > 0) m.nsoSlot = v; else delete m.nsoSlot; scopeView(); refresh(); });
          li.appendChild(wrap);
        }
        li.appendChild(ct);
        if (own.length) {
          var x = document.createElement('button'); x.type = 'button'; x.className = 'print-scope-clear'; x.textContent = '\u00d7';
          x.title = 'Take ' + p.name + '\'s own settings away: every row the plate\'s again.';
          x.addEventListener('click', function () { if (m) delete m.nsoPrintOver; scopeView(); refresh(); });
          li.appendChild(x);
        }
        list.appendChild(li);
      });
    }
    if (box) box.hidden = !obj && !(list && list.children.length);
    if (!obj) { if (note) note.hidden = true; markOwn(null); return; }
    scopeLocks(true);
    var mo = modelOf(S.scopeObj), mine = mo && mo.nsoPrintOver ? partOverKeys(mo.nsoPrintOver) : {};
    S.seedForce = true;
    try { showSettings(Object.assign({}, S.plateSt, mine)); } finally { S.seedForce = false; }
    markOwn(mine);
    var nmP = (parts.find(function (p) { return p.id === S.scopeObj; }) || {}).name || 'this part';
    if (note) { note.hidden = false; note.textContent = 'A row changed now is ' + nmP + '\'s alone (marked; its \u21ba takes it back to the plate\'s). Greyed rows are the whole plate\'s - Plate to change them.'; }
  }
  function rowName(k) {
    var id = PART_IDS[k], el = id && $(id), box = rowBox(el);
    var t = box && box.firstChild && box.firstChild.nodeType === 3 ? box.firstChild.textContent.trim() : '';
    return t || k;
  }
  /** The rows a part has its own value in: marked, each with its own way back to the plate's. */
  function markOwn(mine) {
    Object.keys(PART_IDS).forEach(function (k) {
      var el = $(PART_IDS[k]), box = rowBox(el);
      if (!box) return;
      var own = !!(mine && Object.prototype.hasOwnProperty.call(mine, k));
      box.classList.toggle('is-own', own);
      var b = box.querySelector(':scope > .print-own-reset');
      if (own && !b) {
        b = document.createElement('button'); b.type = 'button'; b.className = 'print-own-reset'; b.textContent = '\u21ba';
        b.title = 'Back to the plate\'s value for this part.';
        b.addEventListener('click', function (ev) {
          ev.preventDefault(); ev.stopPropagation();
          var m = modelOf(S.scopeObj);
          if (m && m.nsoPrintOver) { delete m.nsoPrintOver[k]; if (!Object.keys(m.nsoPrintOver).length) delete m.nsoPrintOver; }
          scopeView(); refresh();
        });
        box.appendChild(b);
      } else if (!own && b) b.remove();
    });
  }
  /** A row changed while a part is shown: the part's own is every part row that now differs from the plate's. */
  function objectRowChanged() {
    var m = modelOf(S.scopeObj);
    if (!m || !S.plateSt) return;
    var rows = readRows(), plate = cleanSettings(JSON.parse(JSON.stringify(S.plateSt))), over = {};
    Object.keys(PART_IDS).forEach(function (k) { if (JSON.stringify(rows[k]) !== JSON.stringify(plate[k])) over[k] = rows[k]; });
    if (Object.keys(over).length) m.nsoPrintOver = over; else delete m.nsoPrintOver;
    markOwn(over);
    scopeView();
  }
  /** The plate's selection picks the part shown, as it changes. */
  function followSelection() {
    var sel = selectedPartId();
    if (sel === S.scopeSel) return;
    S.scopeSel = sel;
    if (sel != null && plateParts().some(function (p) { return p.id === sel; }) && sel !== S.scopeObj) { S.scopeObj = sel; scopeView(); }
  }
  /** A part's own settings as Studio keys - for a project 3MF's model_settings.config (the other slicers' per-object settings). */
  function objectConfigKeys(model) {
    var cfg = knownConfig(), mine = model && model.nsoPrintOver ? partOverKeys(model.nsoPrintOver) : {};
    var slot = model && model.nsoSlot > 0 && model.nsoSlot < filCount() ? model.nsoSlot : 0;
    if (cfg && !Object.keys(mine).length && slot) return { extruder: String(slot + 1) };   /* Studio's object filament */
    if (!cfg || !Object.keys(mine).length) return null;
    var plate = readSettings(), a = configOverlay(cfg, plate), b = configOverlay(cfg, cleanSettings(Object.assign({}, plate, mine))), out = {};
    Object.keys(b).forEach(function (k) { if (b[k] !== a[k]) out[k] = b[k]; });
    Object.keys(a).forEach(function (k) { if (!(k in b)) out[k] = cfgRaw(cfg, k); });
    if (slot) out.extruder = String(slot + 1);
    return Object.keys(out).length ? out : null;
  }
  root.nsoObjectConfigKeys = objectConfigKeys;

  function refresh() {
    var p = profileFor(plateId());
    S.shownPlate = plateId();
    var line = $('slice-profile');
    if (line) {
      line.textContent = p ? p.label.replace(/[\d.]+ nozzle$/, (($('slice-set-nozzle') || {}).value || '0.4') + ' nozzle') + ((($('slice-set-quality') || {}).value) ? ', ' + qualityLabel($('slice-set-quality').value) : '') : 'No printer profile for the ' + ((typeof PLATES !== 'undefined' && PLATES[plateId()]) ? PLATES[plateId()].name : 'selected') +
        ' plate yet. Slice works on the A1 mini and the P1S plates.';
      line.classList.toggle('is-bad', !p);
      var nE = layerEditsNow().length;                       /* the plate's layer edits, made in G-scope, said on the card */
      if (p && nE) line.textContent += ' - ' + nE + ' layer edit' + (nE === 1 ? '' : 's') + ' (G-scope)';
      if (p && S.result && S.result.ok && S.result.handEdits && isFresh()) line.textContent += ' - lines edited by hand (G-scope)';
    }
    // a printer picked since the rows were set starts them again at its profile's values
    if (!S.busy && (p ? p.id : null) !== S.seededFor) seedSettings(p);
    checkProject();
    if (S.scope === 'plate') scopeView();              /* the parts with settings of their own, listed under Plate */
    var menu = $('menu-supports'), iface = $('slice-set-iface');
    if (menu && menu.open) seedFromTemplate(p);
    if (iface && !S.busy) iface.value = interfaceRule() || '';           // G-scope may have changed the shared choice
    if (S.result && S.result.ok && !S.busy && !isFresh()) readout(staleWords(), true);
    if (RAFT_VIEW.group && (S.busy || !isFresh())) clearRaftView();          // the raft drawn is the fresh slice's, or none
    syncActions();
  }

  function staleWords() {
    return S.sig !== plateSignature() ? 'The plate changed since this slice. Press Slice to slice it again.'
      : 'The Slice settings changed since this slice. Press Slice to slice it again.';
  }

  /**
   * Slice the plate. Returns a promise of { ok, reason, cancelled } that never rejects, so another card can go on from it
   * (Supports > Slice and Preview); the Slice card's own button ignores it. `hook.onStage(text)` hears the stage line as
   * the card shows it, and `hook.onDone(result)` hears how it ended - the card's readout is the Slice card's, unchanged.
   */
  function slice(hook) {
    if (S.busy) return Promise.resolve({ ok: false, reason: 'busy' });
    /* the plate's project first: a plate just opened from a Studio project slices with its settings, the rows set before they are read */
    var pend = checkProject();
    return pend ? pend.then(function () { return sliceNow(hook); }, function () { return sliceNow(hook); }) : sliceNow(hook);
  }
  function sliceNow(hook) {
    if (S.busy) return Promise.resolve({ ok: false, reason: 'busy' });
    var profile = profileFor(plateId());
    function stop(reason, quietly) {
      if (!quietly) readout(reason, true);
      return { ok: false, reason: reason };
    }
    if (!profile) { refresh(); return Promise.resolve(stop('Pick the A1 mini or the P1S plate to slice for.')); }
    var pieces;
    /* hook.pieces: the plate as the supports card is about to leave it (its new supports not placed yet, the ones they replace left out) */
    try { pieces = hook && hook.pieces ? hook.pieces : readPieces(); } catch (err) { console.error(err); pieces = null; }
    if (pieces === null) return Promise.resolve(stop('The plate reader (G-scope\'s) did not load - check console.'));
    if (!pieces.length) return Promise.resolve(stop('Nothing on the plate to slice.'));
    var settings = readSettings();
    /* A STACK (app-nest.js) stands on whole layers of the height it was built for: at another, its tiers and gaps come out wrong (a fused
       tier, a drooping one). And one whose Z gap follows the card's support distances was built for the ones the card had then. */
    var built = (state.models || []).filter(function (m) { return m && m.nsoSupport && m.nsoSupport.stack && state.placed.some(function (q) { return q && q.sourceId === m.id; }); })[0];
    if (built) {
      var bs = built.nsoSupport, lh = settings && settings.layer > 0 ? settings.layer : 0.2, off = function (x, y) { return Math.abs(x - y) > 1e-6; };
      if (off(lh, bs.layerMm)) return Promise.resolve(stop('This plate is stacked for ' + bs.layerMm.toFixed(2) + ' mm layers, and the layer height is now ' + lh.toFixed(2) + '. Press Optimize to build the stack again for it, then Slice.'));
      if (bs.gapFromCard && settings && (off(settings.supTopZ, bs.cardTop) || off(settings.supBottomZ, bs.cardBottom)))
        return Promise.resolve(stop('This stack\'s Z gap (' + bs.topGapMm.toFixed(2) + ' mm) followed the support Z distance, which has changed since. Press Optimize to build the stack again (or type a Z gap under Stack), then Slice.'));
    }
    /* THE FILE CARRIES ITS CALIBRATION (the owner, 2026-12-02): what was dialed in for this printer, nozzle, filament and spool rides into
       the .gcode.3mf as Metadata/nso_calibration.json - opened in NSO anywhere, it is taken in where that browser has none of its own */
    var calNow = typeof root.nsoCalibrationNow === 'function' ? (function () { try { return root.nsoCalibrationNow(); } catch (err) { return null; } })() : null;
    S.result = null; S.pieces = null;
    clearRaftView();
    var sig = plateSignature(), setSig = JSON.stringify([settings, allPartOvers()]);   // settingsSignature()'s shape: isFresh compares the two
    readout('', false);
    S.hook = hook || null;
    S.t0 = Date.now(); S.stage = 'Loading the ' + profile.short + ' profile';
    setBusy(true);
    stageText();
    S.timer = setInterval(stageText, 500);
    var mine = S.job = { cancelled: false, run: null, over: false, finish: null }, told;
    var result = new Promise(function (go) { told = go; });
    /* how it ended, once: by itself, or by Cancel (a worker that is stopped answers nothing) */
    function ended(r) {
      if (mine.over) return r;
      mine.over = true;
      if (S.hook === (hook || null)) S.hook = null;
      if (hook && hook.onDone) hook.onDone(r);
      told(r);
      return r;
    }
    mine.finish = ended;
    loadAssets(profile).then(function (assets) {
      if (mine.cancelled) return null;
      assets = withProjectFilaments(assets, pieces, settings);
      if (assets.error) return { ok: false, reason: assets.error };
      var objects = pieceObjects(pieces, assets.printer.bed);
      var where = offBed(objects, assets.printer.bed);
      if (where.straddle) return { ok: false, reason: where.straddle };
      var excl = inExcludeArea(objects.filter(function (o, i) { return where.away.indexOf(i) < 0; }), assets.config);
      if (excl) return { ok: false, reason: excl };
      var into = dropsInto(objects, where.floating);
      if (into) return { ok: false, reason: into };
      S.setDown = setDownFloating(objects, where.floating);
      if (where.away.length) {
        if (where.away.length === objects.length) return { ok: false, reason: 'Every piece sits off the ' + assets.printer.bed.x + ' x ' + assets.printer.bed.y + ' mm bed - move them onto it (or Optimize), then Slice again.' };
        var keep = objects.map(function (o, i) { return where.away.indexOf(i) < 0; });
        objects = objects.filter(function (o, i) { return keep[i]; });
        pieces = pieces.filter(function (p, i) { return keep[i]; });
        S.leftOff = where.away.length;
      } else S.leftOff = 0;
      mine.run = runAway(objects, assets, onStage, settings, { stacks: !!(hook && hook.stacks), calibration: calNow });
      return mine.run.promise;
    }).then(function (r) {
      if (mine.cancelled || !r) return ended({ ok: false, reason: 'Slice cancelled.', cancelled: true });
      S.job = null;
      if (!r.ok) { setBusy(false); S.result = null; readout(r.reason, true); say('Slice: ' + r.reason, true); return ended({ ok: false, reason: r.reason }); }
      S.result = r; S.sig = sig; S.setSig = setSig; S.pieces = pieces; S.profile = profile; S.settings = settings; S.calibration = calNow || null;
      try { showRaftView(r.raft); } catch (err) { console.error('[slice] raft view', err); }
      setBusy(false);
      var sup = pieces.filter(function (p) { return p.support && !p.brim; }).length;
      var procChanged = (r.changed || []).filter(function (k) { return !FILAMENT_KEY.test(k) && !PRINTER_KEY.test(k); }), filChanged = (r.changed || []).some(function (k) { return FILAMENT_KEY.test(k); });
      var steps = bandWords(r.stats.tempBands, settings.tempBand);
      /* the bridge and retraction numbers, when a filament other than the profile's prints or one of those rows was changed */
      var tuned = (r.changed || []).some(function (k) { return /^(bridge_|filament_(flow_ratio|retraction_|deretraction_|z_hop))/.test(k); });
      readout(describe(r) + ' - ' + pieces.length + ' object' + (pieces.length === 1 ? '' : 's') + (sup ? ' (' + sup + ' support' + (sup === 1 ? '' : 's') + ')' : '') +
              (S.leftOff ? ' - ' + S.leftOff + ' piece' + (S.leftOff === 1 ? '' : 's') + ' off the bed left out' : '') + (S.setDown ? ' - ' + S.setDown : '') +
              (procChanged.length ? ' - ' + settingsWords(settings) : '') + (filChanged && r.filament ? ' - ' + r.filament : '') + (tuned && r.tune ? ' - ' + r.tune : '') +
              (steps ? ' - ' + steps : '') + (r.stats.bridgeTemp ? ' - ' + bridgeTempWords(r.stats.bridgeTemp) : '') +
              (r.stats.coolPillar && r.stats.coolPillar.brace ? ' - brace, ' + r.stats.coolPillar.links + ' links' : '') +
              (r.stats.flowTest && r.stats.flowTest.length ? ' - flow test ' + r.stats.flowTest[0].flow + ' to ' + r.stats.flowTest[r.stats.flowTest.length - 1].flow + ' mm\u00b3/s' : '') +
              (r.stats.fanTest && r.stats.fanTest.length ? ' - fan test ' + r.stats.fanTest.map(function (b) { return b.value; }).join(', ') + ' %' : '') +
              (r.stats.paTest && r.stats.paTest.length ? ' - PA test K ' + r.stats.paTest[0].value + ' to ' + r.stats.paTest[r.stats.paTest.length - 1].value : '') +
              (r.stats.retractTest && r.stats.retractTest.length ? ' - retraction test ' + r.stats.retractTest[0].value + ' to ' + r.stats.retractTest[r.stats.retractTest.length - 1].value + ' mm' : '') +
              [['outerSpeedTest', 'outer'], ['innerSpeedTest', 'inner']].map(function (w) { var b = r.stats[w[0]];
                return b && b.length ? ' - ' + w[1] + ' wall speed test ' + b[0].value + ' to ' + b[b.length - 1].value + ' mm/s' + (b.some(function (x) { return x.held != null; }) ? ' (the top bands held at the printer\'s or the filament\'s limit)' : '') : ''; }).join('') +
              (r.stats.pressureAdvance != null ? ' - pressure advance K ' + r.stats.pressureAdvance : '') +
              (r.stats.firstLayerFlow ? ' - first layer flow ' + Math.round(r.stats.firstLayerFlow * 100) + ' %' : '') +
              (r.stats.objectFlow ? ' - flow squares ' + r.stats.objectFlow.filter(function (m) { return m !== 1; }).length : '') +
              (r.stats.speedPct ? ' - speed ' + r.stats.speedPct + ' %' : '') +
              (r.stats.nonplanar ? ' - ' + r.stats.nonplanar.layers + ' curved layer' + (r.stats.nonplanar.layers === 1 ? '' : 's') + ' on the top' : '') +
              (r.report && r.report.objects ? (function () { var own = r.report.objects.filter(function (o) { return o.ownOptions; }); return own.length ? ' - own settings: ' + own.map(function (o) { return o.name; }).join(', ') : ''; })() : '') +
              (r.stats.waveTemp ? ' - waves at ' + r.stats.waveTemp.temp + ' \u00b0C (' + r.stats.waveTemp.layers + ' layer' + (r.stats.waveTemp.layers === 1 ? '' : 's') + ', changed while printing)' : '') +
              (r.stats.speedRamp ? ' - speed ramp ' + r.stats.speedRamp.pct + ' %/layer' + (r.stats.speedRamp.layers ? ' (' + r.stats.speedRamp.layers + ' layers eased)' : '') : '') +
              (r.stats.pauses ? ' - pauses at ' + r.stats.pauses.join(', ') + ' mm' : '') +
              (r.stats.coolWait && r.stats.coolWait.layers ? ' - cool wait on ' + r.stats.coolWait.layers + ' layer' + (r.stats.coolWait.layers === 1 ? '' : 's') + ' (' + Math.round(r.stats.coolWait.total) + ' s)' : ''), false);
      say('Sliced for the ' + profile.short + ': ' + describe(r) + (S.leftOff ? ' - ' + S.leftOff + ' piece' + (S.leftOff === 1 ? '' : 's') + ' off the bed left out (move them onto a plate to print them)' : ''));
      refresh();                          // a piece moved while it ran: the readout says so, and Export stays shut
      return ended({ ok: true, reason: '', line: describe(r), fresh: isFresh(), stacks: r.stacks || null });
    }).catch(function (err) {
      if (mine.cancelled) return ended({ ok: false, reason: 'Slice cancelled.', cancelled: true });
      S.job = null; S.result = null;
      setBusy(false);
      var why = (err && err.message) || String(err);
      readout(why, true);
      console.error('[slice]', err);
      say('Slice failed: ' + why, true);
      return ended({ ok: false, reason: why });
    });
    return result;
  }

  /**
   * The supports card's Generate sliced the plate before its supports were placed (hook.pieces, each new support under a key of its own); once
   * placed, the slice is the plate's: `ids` maps those keys to the pieces' ids, and the slice is signed for the plate as it now stands - its
   * drawing is not what is sliced (nsoSupportSliceSoup), so the slice is fresh for Preview and Export.
   */
  function adopt(ids) {
    if (!S.result || !S.result.ok || !S.pieces) return false;
    S.pieces = S.pieces.map(function (p) { return ids && ids[p.sourceId] != null ? Object.assign({}, p, { sourceId: ids[p.sourceId] }) : p; });
    S.sig = plateSignature();
    if (!RAFT_VIEW.group && S.result.raft) { try { showRaftView(S.result.raft); } catch (err) { console.error('[slice] raft view', err); } }
    refresh();
    return true;
  }

  function cancel() {
    if (!S.busy || !S.job) return;
    var job = S.job;
    job.cancelled = true;
    if (job.run) job.run.cancel();
    S.job = null;
    setBusy(false);
    readout('Slice cancelled.', false);
    if (job.finish) job.finish({ ok: false, reason: 'Slice cancelled.', cancelled: true });
  }

  /**
   * HAND EDITS (G-scope's Line edit, 2026-12-20): the fresh slice's file replaced by one G-scope edited by hand (nso-gcode-edit.js), so
   * Export and Send carry the edits. The slice itself is what it was: slicing again starts from the slicer's lines. `n`: how many
   * rounds of edits it holds (0: the file as sliced again).
   */
  function setEdited(bytes, n) {
    if (!S.result || !S.result.ok || !isFresh() || !bytes || !bytes.length) return false;
    S.result.bytes = bytes;
    S.result.handEdits = Math.max(0, n | 0);
    refresh();
    return true;
  }

  /** A sliced 3MF with one plate's G-code replaced by `text`, and that G-code's MD5 with it (G-scope's Line edit, docs/GSCOPE-EDIT.md). */
  function repackGcode(bytes, part, text) {
    var zip = window.NSO3MFRead.openZip(bytes), names = zip.names(), enc = new TextEncoder().encode(text), md5 = window.NSO_Gcode3mf && window.NSO_Gcode3mf.md5;
    return Promise.all(names.map(function (nm) {
      if (nm === part) return enc;
      if (nm === part + '.md5' && md5) return new TextEncoder().encode(md5(enc));
      return zip.read(nm);
    })).then(function (datas) { return window.NSO3MF.buildZip(names.map(function (nm, k) { return { name: nm, data: datas[k] }; })); });
  }

  /** The finished file, or null (with the reason in the card) when the plate has moved on. */
  function freshFile() {
    if (!S.result || !S.result.ok) return null;
    if (!isFresh()) { refresh(); readout(staleWords(), true); return null; }
    return { bytes: S.result.bytes, name: fileName(S.pieces, S.profile) };
  }

  /** The desktop app's bridge (desktop/preload-site.js), or null on the web: only there can the card reach a printer. */
  function desktop() {
    var d = typeof window !== 'undefined' ? window.nsoDesktop : null;
    return d && typeof d.sendToPrinter === 'function' ? d : null;
  }
  /**
   * Send to printer (desktop app only): the fresh slice's file goes to the app, which picks the printer, asks before anything moves,
   * uploads it and starts it. The card only hands the file over and says what the app answers; it holds no address and no access code.
   */
  function sendToPrinter() {
    var d = desktop(), f = freshFile();
    if (!d || !f || S.sending) return Promise.resolve({ ok: false });
    S.sending = true; syncActions();
    readout('Sending ' + f.name + ' to the printer...', false);
    var done = function (r) {
      S.sending = false; syncActions();
      var okd = !!(r && r.ok);
      readout((r && r.message) || (okd ? 'Sent ' + f.name + '.' : 'Not sent.'), !okd && !(r && r.cancelled));
      if (okd) say((r && r.message) || 'Sent ' + f.name);
      return r || { ok: false };
    };
    return d.sendToPrinter(f.name, f.bytes).then(done, function (e) { return done({ ok: false, message: 'Not sent: ' + ((e && e.message) || e) }); });
  }
  /** The desktop app's word on its printers, under the two buttons: '' hides the line. */
  function printerLine(text) {
    var el = $('slice-printer-line');
    if (!el) return;
    el.textContent = text || '';
    el.hidden = !text;
  }
  function sendProgress(sent, total) { if (S.sending && total) readout('Sending to the printer... ' + Math.round(100 * sent / total) + ' %', false); }

  function exportFile() {
    var f = freshFile();
    if (!f) return;
    saveBytes(f.bytes, f.name);
    say('Downloaded ' + f.name);
  }

  function previewInGscope(how) {
    var f = freshFile();
    if (!f) return false;
    var MS = root.NSO_MICROSCOPE;
    if (!MS || !MS.openFile) { readout('G-scope did not load - check console.', true); return false; }
    var asSlice = !!(how && how.asSlice && MS.openSlice);     /* G-scope's Slice switch: the plate's slice, not an imported file */
    var menu = $('menu-supports');
    if (menu) menu.open = false;
    // a copy: G-scope reads the bytes, and the card keeps its file for Export
    var rec = { name: f.name, bytes: f.bytes, pieces: S.pieces, labels: S.result.labels || [], profile: S.profile, settings: S.settings || null, calibration: S.calibration || null };
    /* MULTI-PLATE PREVIEW (the owner: "allow multi plate preview, since we have up to 6 plates"): with more than one bed, bed N's slice
       lands on G-scope's plate N, so plate 1's preview stays when plate 2's opens - two support runs side by side, ready for Compare.
       One bed: the active G-scope plate, as ever. */
    var B = root.NSO_BEDS, where = B && B.count && B.count() > 1 ? { plate: B.activeNumber() } : undefined;
    /* PREVIEW MODE (2026-12-17): the Print card's Preview opens G-scope for looking over the slice before it goes out; G-scope's
       own Slice switch (asSlice) is the full tools */
    if (!asSlice) where = Object.assign({}, where || {}, { preview: true });
    var opened = (asSlice ? MS.openSlice : MS.openFile)(f.name, f.bytes.slice().buffer, where);
    // G-scope's Export card then offers this slice (exportSlice): the document carries what it was made from
    if (opened && opened.then) opened.then(function (d) {
      if (!d) return;
      d.nsoPlateSlice = rec;
      if (d.importOf) d.importOf.nsoPlateSlice = rec;
      if (MS.refreshExport) MS.refreshExport();
    });
    return true;
  }

  // ---- G-scope's Export card, for a slice made here ----------------------------

  function saveBytes(bytes, name, type) {
    var blob = new Blob([bytes], { type: type || 'application/octet-stream' });
    if (typeof downloadBlob === 'function') downloadBlob(blob, name);
    else {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    }
  }
  /** A name a person typed, as a .gcode.3mf's: no path characters, and the ending put back if it was dropped. '' for nothing usable. */
  function gcodeName(typed) {
    var n = String(typed == null ? '' : typed).replace(/[\/\\?%*:|"<>]/g, '').replace(/\s+/g, ' ').trim().replace(/(\.gcode)?(\.3mf)?$/i, '');
    return n ? n + '.gcode.3mf' : '';
  }
  /**
   * Save as: the sliced file under a name (and, where the browser has a save dialog, in a folder) its owner picks. Chrome and Edge open the
   * system's save dialog (showSaveFilePicker); Safari and Firefox have none for a page, so the name is asked for and the file goes to
   * Downloads under it. Resolves the name saved, or '' when it was cancelled.
   */
  function saveAs(bytes, suggested) {
    if (typeof root.showSaveFilePicker === 'function') {
      return root.showSaveFilePicker({ suggestedName: suggested, types: [{ description: 'Bambu sliced file', accept: { 'application/octet-stream': ['.3mf'] } }] })
        .then(function (h) { return h.createWritable().then(function (w) { return w.write(new Blob([bytes])).then(function () { return w.close(); }); }).then(function () { return h.name; }); })
        .catch(function (err) { if (err && err.name === 'AbortError') return ''; throw err; });
    }
    var typed = typeof root.prompt === 'function' ? root.prompt('Save the sliced file as:', suggested) : suggested;
    var name = gcodeName(typed);
    if (!name) return Promise.resolve('');
    saveBytes(bytes, name);
    return Promise.resolve(name);
  }
  function exportFileAs() {
    var f = freshFile();
    if (!f) return;
    saveAs(f.bytes, f.name).then(function (name) { if (name) say('Saved ' + name); })
      .catch(function (err) { console.error('[save as]', err); say('Save as failed: ' + ((err && err.message) || err), true); });
  }
  /** The slice's objects (indices into rec.pieces) a list of G-code OBJECT_IDs stands for (null: the one unlabelled object of a one-piece plate). */
  function indicesFor(rec, ids) {
    var byId = {};
    (rec.labels || []).forEach(function (l) { byId[String(l.id)] = l.index; });
    var out = [];
    (ids || []).forEach(function (id) {
      var k = id == null ? (rec.labels && rec.labels.length === 1 ? 0 : null) : byId[String(id)];
      if (k != null && out.indexOf(k) < 0) out.push(k);
    });
    return out.sort(function (a, b) { return a - b; });
  }
  /** What a selection of pieces takes with it: the supports (and brim) that hold them. */
  function withSupports(rec, idx) {
    var set = {}, hosts = {};
    idx.forEach(function (i) { set[i] = true; var p = rec.pieces[i]; if (p && !p.support) hosts[p.sourceId] = true; });
    rec.pieces.forEach(function (p, i) { if (p.support && hosts[p.hostSourceId]) set[i] = true; });
    return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
  }
  function exportBusy(on, text) {
    S.exporting = on;
    ['ms-btn-plate-gcode3mf', 'ms-btn-plate-3mf', 'ms-btn-sel-gcode3mf', 'ms-btn-sel-3mf'].forEach(function (id) { var b = $(id); if (b) b.disabled = !!on; });
    if (text) say(text, false);
  }

  /**
   * Download what G-scope is showing, as the slice it came from, whole or for the pieces selected in it.
   *   rec    the document's nsoPlateSlice
   *   kind   'gcode3mf' - the sliced file: the whole plate's is the file as it was made, a selection is sliced again, alone, with the
   *                       supports that hold it (the same profile and the same engine, so its layers are the plate's own);
   *          '3mf'      - the pieces as a Bambu Studio project (the Export card's 3MF writer, the cooling profile it has chosen)
   *   ids    null: the whole plate; else the G-code OBJECT_IDs of the selection (G-scope's selectedObjectIds())
   * Resolves { ok, reason, name }; never rejects.
   */
  function exportSlice(rec, kind, ids) {
    if (!rec || !rec.pieces) return Promise.resolve({ ok: false, reason: 'There is no slice here to export.' });
    if (S.exporting) return Promise.resolve({ ok: false, reason: 'busy' });
    var idx = null;
    if (ids) {
      idx = withSupports(rec, indicesFor(rec, ids));
      if (!idx.length) { say('Nothing in the selection is one of the slice\'s pieces.', true); return Promise.resolve({ ok: false, reason: 'no pieces in the selection' }); }
    }
    var sub = idx ? idx.map(function (i) { return rec.pieces[i]; }) : rec.pieces;
    var what = idx ? 'the selection' : 'the plate';
    function fail(why) { exportBusy(false); say('Export failed: ' + why, true); return { ok: false, reason: why }; }
    if (kind === 'gcode3mf') {
      if (!idx) { saveBytes(rec.bytes, rec.name); say('Downloaded ' + rec.name); return Promise.resolve({ ok: true, name: rec.name }); }
      exportBusy(true, 'Slicing ' + what + ' (' + sub.length + ' object' + (sub.length === 1 ? '' : 's') + ')...');
      return loadAssets(rec.profile).then(function (assets) {
        var run = runAway(pieceObjects(sub, assets.printer.bed), assets, function () {}, rec.settings, { calibration: rec.calibration || null });
        return run ? run.promise : build(pieceObjects(sub, assets.printer.bed), assets, { settings: rec.settings || null });
      }).then(function (r) {
        if (!r.ok) return fail(r.reason);
        var name = fileName(sub, rec.profile);
        saveBytes(r.bytes, name);
        exportBusy(false);
        say('Downloaded ' + name + ' - ' + describe(r));
        return { ok: true, name: name };
      }).catch(function (err) { console.error('[export slice]', err); return fail((err && err.message) || String(err)); });
    }
    if (kind === '3mf') {
      var N3 = root.NSO3MF, plate = typeof root.getCurrentPlate === 'function' ? root.getCurrentPlate() : null;
      if (!N3 || !N3.build3MF) { say('The 3MF writer did not load - check console.', true); return Promise.resolve({ ok: false, reason: '3MF writer missing' }); }
      var dx = (plate ? plate.w : rec.profile ? 180 : 180) / 2, dy = (plate ? plate.d : 180) / 2;
      var objects = sub.map(function (p, i) {
        var flat = new Array(p.soup.length);
        for (var k = 0; k < p.soup.length; k += 3) { flat[k] = p.soup[k] + dx; flat[k + 1] = p.soup[k + 1] + dy; flat[k + 2] = p.soup[k + 2]; }
        var mesh = N3.indexTriangleSoup(flat), o = { name: p.name || ('piece_' + (i + 1)), vertices: mesh.vertices, triangles: mesh.triangles };
        if (p.paint && root.NSO_Paint && root.NSO_Paint.fits(p.paint, p.soup.length)) o.paint = root.nsoPaintColorCodes(p.paint, mesh.src);   /* its colours, Studio's paint_color */
        if (p.settings) o.settings = Object.assign({}, p.settings);
        return o;
      });
      exportBusy(true, 'Building the 3MF of ' + what + '...');
      var profileId = typeof root.getCoolingProfileId === 'function' ? root.getCoolingProfileId() : undefined;
      var proj = (function () { try { return projectSettingsNow(rec.settings, sub); } catch (e) { console.error('[project settings]', e); return null; } })();
      return N3.build3MF({ objects: objects, profileId: profileId, plateName: plate ? plate.name : 'plate', template: proj ? proj.template : undefined,
                           projectSettings: proj ? proj.config : undefined, coolingValues: proj ? proj.cooling : undefined }).then(function (res) {
        var name = fileName(sub, rec.profile).replace(/\.gcode\.3mf$/i, '.3mf');
        saveBytes(res.bytes, name, 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml');
        exportBusy(false);
        say('Downloaded ' + name + ' - ' + sub.length + ' object' + (sub.length === 1 ? '' : 's'));
        return { ok: true, name: name };
      }).catch(function (err) { console.error('[export 3mf]', err); return fail((err && err.message) || String(err)); });
    }
    return Promise.resolve({ ok: false, reason: 'unknown format' });
  }
  /** The Export card's four buttons: this slice, whole or selected, as .gcode.3mf or .3mf. */
  function exportFromCard(kind, selected) {
    var MS = root.NSO_MICROSCOPE, d = MS && MS.getDoc && MS.getDoc(), rec = d && d.nsoPlateSlice;
    if (!rec) return Promise.resolve({ ok: false, reason: 'no slice' });
    return exportSlice(rec, kind, selected ? MS.selectedObjectIds() : null);
  }

  /**
   * Slice the plate and open the slice in G-scope (the Supports card's Slice and Preview): the Slice card's own slice, then
   * its own Preview in G-scope. Resolves { ok, reason, previewed }; a slice that fails, is cancelled, or is out of date by the
   * time it is done is not opened. `hook` is slice()'s.
   */
  function sliceAndPreview(hook) {
    return slice(hook).then(function (r) {
      if (!r.ok) return { ok: false, reason: r.reason, cancelled: !!r.cancelled, previewed: false };
      if (!isFresh()) return { ok: false, reason: 'The plate changed while it was slicing. Press Slice and Preview again.', previewed: false };
      var opened = previewInGscope();
      return opened ? { ok: true, reason: '', line: r.line, previewed: true } : { ok: false, reason: 'G-scope did not open the slice - check console.', previewed: false };
    });
  }

  /* ADD FILAMENT... in either list: the list goes back to the filament it was on, and a small form opens under it - a name, the filament it
     starts from (the one that was picked), Add. The new one is picked on both lists at once. A filament of the owner's has Remove beside it. */
  /* a filament's temperature range into two boxes (its own, or what it would have starting as `id`) */
  function rangeOf(id) { var b = knownConfig() ? filamentBase(knownConfig(), id) : null; return b && b.rangeLow != null ? [b.rangeLow, b.rangeHigh] : null; }
  function fillRange(id, lo, hi) { var r = id ? rangeOf(id) : null; if (lo) lo.value = r ? r[0] : ''; if (hi) hi.value = r ? r[1] : ''; }
  function filamentAdder() {
    renderFilamentOptions();
    var form = $('filament-add'), name = $('filament-add-name'), base = $('filament-add-base'), last = {};
    var main = $('slice-set-filament');
    var pick = function (v) { if (!main) return; main.value = v; main.dispatchEvent(new Event('change', { bubbles: true })); var c = $('cal-filament'); if (c) c.value = v; };
    /* ONE OF THE OWNER'S FILAMENTS PICKED: what it starts as, its temperature range, and Remove - under the list (#filament-own) */
    /* ...under the list the card shows: Calibrate's in Calibrate (the Print side's rows are hidden there - the owner's JAYO PETG never showed
       its range, 2026-12-04), the Print card's otherwise */
    var placeOwn = function () {
      var own = $('filament-own'), card = $('supports-card'), sel = $('cal-filament') || main;
      if (!own || !sel) return;
      var host = sel.closest('label') || sel.parentNode;
      if (own.previousSibling !== host) host.parentNode.insertBefore(own, host.nextSibling);
    };
    root.nsoFilamentOwnPlace = function () { placeOwn(); showRemove(); };
    var showRemove = function () {
      var own = $('filament-own'), rm = $('filament-remove'), f = FILAMENTS[(main || {}).value];
      placeOwn();
      /* Calibrate's only (the owner, 2026-12-04: "kinda funky on the print card ... out of place when going to slice") */
      var calMode = !!($('supports-card') && $('supports-card').classList.contains('is-cal'));
      if (own) own.hidden = !(f && f.custom && calMode);
      if (!(f && f.custom)) return;
      if (rm) rm.textContent = 'Remove ' + f.label;
      var ob = $('filament-own-base');
      if (ob) {
        ob.innerHTML = Array.prototype.slice.call(main.options).filter(function (o) { var g = FILAMENTS[o.value]; return g && !g.custom && o.value !== 'profile'; })
          .map(function (o) { return '<option value="' + o.value + '">' + o.textContent + '</option>'; }).join('');
        ob.value = f.base;
      }
      fillRange(f.id, $('filament-own-lo'), $('filament-own-hi'));
    };
    var ownChange = function (what) {
      var f = FILAMENTS[(main || {}).value];
      if (!f || !f.custom) return;
      var patch = {};
      if (what === 'base') { patch.base = ($('filament-own-base') || {}).value; patch.range = null; }
      else patch.range = rangeIn($('filament-own-lo'), $('filament-own-hi'));
      if (what !== 'base' && !patch.range) { say('The range is two temperatures, the low one first.', true); return; }
      updateCustomFilament(f.id, patch);
      pick(f.id); showRemove();
      var g = FILAMENTS[f.id], r = rangeOf(f.id);
      say(g.label + ': starts as ' + FILAMENTS[g.base].label + (r ? ', prints between ' + r[0] + ' and ' + r[1] + ' \u00b0C' : '') + '. What was dialed in for it stays.');
    };
    ['filament-own-lo', 'filament-own-hi'].forEach(function (i) { var e = $(i); if (e) e.addEventListener('change', function () { ownChange('range'); }); });
    var obs = $('filament-own-base'); if (obs) obs.addEventListener('change', function () { ownChange('base'); });
    var open = function (sel) {
      if (!form) return;
      sel.value = last[sel.id] || (main ? main.value : '');
      var host = sel.closest('label') || sel.parentNode;
      host.parentNode.insertBefore(form, host.nextSibling);
      if (base) {
        base.innerHTML = Array.prototype.slice.call((main || sel).options).filter(function (o) { var f = FILAMENTS[o.value]; return f && !f.custom && o.value !== 'profile'; })
          .map(function (o) { return '<option value="' + o.value + '">' + o.textContent + '</option>'; }).join('');
        var cur = FILAMENTS[sel.value]; base.value = cur && cur.custom ? cur.base : sel.value;
        if (!base.value && base.options.length) base.value = base.options[0].value;
      }
      if (name) name.value = '';
      fillRange(base ? base.value : null, $('filament-add-lo'), $('filament-add-hi'));
      form.hidden = false;
      if (name) name.focus();
    };
    /* first in line (capture, on the document): the other lists' own change handlers never see Add filament... */
    document.addEventListener('change', function (ev) {
      var sel = ev.target;
      if (!sel || (sel.id !== 'slice-set-filament' && sel.id !== 'cal-filament')) return;
      if (sel.value === ADD_VALUE) { ev.stopImmediatePropagation(); open(sel); return; }
      last[sel.id] = sel.value;
      setTimeout(showRemove, 0);
    }, true);
    ['slice-set-filament', 'cal-filament'].forEach(function (sid) { var e = $(sid); if (e) last[sid] = e.value; });
    if (base) base.addEventListener('change', function () { fillRange(base.value, $('filament-add-lo'), $('filament-add-hi')); });
    var rangeIn = function (lo, hi) { var a = parseFloat((lo || {}).value), b = parseFloat((hi || {}).value); return isFinite(a) && isFinite(b) && b > a ? [a, b] : null; };
    var go = function () {
      var id = addCustomFilament(name ? name.value : '', base ? base.value : '', null, rangeIn($('filament-add-lo'), $('filament-add-hi')));
      if (!id) { say('Give the filament a name, and pick the one it starts from.', true); return; }
      form.hidden = true;
      pick(id); last['slice-set-filament'] = last['cal-filament'] = id;
      showRemove();
      say('Added ' + FILAMENTS[id].label + ' - it prints as ' + FILAMENTS[FILAMENTS[id].base].label + ' until Calibrate dials it in.');
    };
    var ok = $('filament-add-ok'), no = $('filament-add-cancel'), rm = $('filament-remove');
    var file = $('filament-preset-file'), pickFile = $('filament-preset-pick');
    if (pickFile && file) pickFile.addEventListener('click', function () { file.value = ''; file.click(); });
    if (file) file.addEventListener('change', function () {
      var one = file.files && file.files[0];
      if (!one) return;
      one.arrayBuffer().then(function (buf) { return importPresetFile(new Uint8Array(buf), one.name); }).then(function (ids) {
        if (!ids.length) { say(one.name + ' holds no filament preset.'); return; }
        form.hidden = true; pick(ids[0]);
        say('Imported ' + ids.map(function (i) { return FILAMENTS[i].label; }).join(', ') + '.');
      }).catch(function (err) { say('That file did not import: ' + (err && err.message || err)); });
    });
    if (ok) ok.addEventListener('click', go);
    if (name) name.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); go(); } if (ev.key === 'Escape') form.hidden = true; });
    if (no) no.addEventListener('click', function () { form.hidden = true; });
    if (rm) rm.addEventListener('click', function () {
      var f = FILAMENTS[(main || {}).value];
      if (!f || !f.custom) return;
      if (typeof confirm === 'function' && !confirm('Remove ' + f.label + ' from the list? What was dialed in for it stays saved (Saved on this browser).')) return;
      var b = f.base; removeCustomFilament(f.id); pick(b); showRemove();
      say('Removed ' + f.label + '.');
    });
    showRemove();
  }

  function mount() {
    /* the Slice card is the supports card's last section (Generate slices the plate; this re-slices it with changed settings, and exports) */
    if (!$('slice-card')) return;
    var menu = $('menu-supports');
    var bind = function (id, fn) { var el = $(id); if (el) el.addEventListener('click', fn); };
    bind('btn-slice-go', function () { slice(); });
    bind('btn-slice-cancel', cancel);
    bind('btn-slice-export', exportFile);
    bind('btn-slice-saveas', exportFileAs);
    bind('btn-slice-send', function () { sendToPrinter(); });
    var sendBtn = $('btn-slice-send'), prBtn = $('btn-slice-printers'), dsk = desktop();
    if (sendBtn) sendBtn.hidden = !dsk;                       // the web version has no printer to reach: neither button is shown there
    if (prBtn) prBtn.hidden = !dsk;
    bind('btn-slice-printers', function () { var d = desktop(); if (d && typeof d.openPrinters === 'function') d.openPrinters(); });
    if (dsk && typeof dsk.onSendProgress === 'function') dsk.onSendProgress(sendProgress);
    if (dsk && typeof dsk.onPrinterState === 'function') dsk.onPrinterState(printerLine);
    bind('btn-slice-preview', previewInGscope);
    bind('slice-settings-toggle', function () { var box = $('slice-settings'); setSettingsOpen(!!(box && box.hidden)); });
    bind('slice-settings-reset', function () { seedSettings(profileFor(plateId()), true); refresh(); });
    bind('slice-project-use', function () { var pj = plateProject(); if (pj) useProject(pj); });
    filamentAdder();
    SET_IDS.forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('change', function () {
        if (S.scope === 'object') { if (id === 'slice-set-wall-gen') wallRows(); objectRowChanged(); refresh(); return; }   /* a part's own row */
        if (id !== 'slice-set-iface') S.touched = true;           // the interface is a preference, not a profile value
        if (id === 'slice-set-iface' && typeof root.nsoSetSupportInterfaceRule === 'function') root.nsoSetSupportInterfaceRule(el.value);
        if (id === 'slice-set-filament' || id === 'slice-set-plate') showFilamentRows();      // another filament (or plate): its own temperatures, max flow, flow ratio and retraction in its rows
        if (id === 'slice-set-nozzle' || id === 'slice-set-quality') reseedQuality(id === 'slice-set-nozzle');   // Bambu's preset: the rows start at it
        if (id === 'slice-set-wall-gen') wallRows();              // Arachne: its levers; Classic: none
        if (id === 'slice-set-scarf-override') seamRows();        // the scarf joint's own rows, or the filament's line
        filamentNote(); bridgeNote();
        refresh();
      });
    });
    bind('ms-btn-plate-gcode3mf', function () { exportFromCard('gcode3mf', false); });
    bind('ms-btn-plate-3mf', function () { exportFromCard('3mf', false); });
    bind('ms-btn-sel-gcode3mf', function () { exportFromCard('gcode3mf', true); });
    bind('ms-btn-sel-3mf', function () { exportFromCard('3mf', true); });
    if (menu) menu.addEventListener('toggle', function () { if (menu.open) refresh(); });
    /* the plate picker is the printer: the line, the settings and a slice's freshness follow it at once */
    var plateSel = $('plate-select');
    if (plateSel) plateSel.addEventListener('change', function () { setTimeout(refresh, 0); });
    /* ...and a printer changed by anything but a hand on that picker (a file opened that brings its plate, a plate switched, an Undo): the line
       said "A1 mini" under a Printer row that said P1S. The open card looks twice a second and follows. */
    setInterval(function () { if (menu && menu.open && !S.busy && plateId() !== S.shownPlate) refresh(); }, 500);
    /* ...and a slice gone stale under the open card by anything that opens no menu on the way (a file dropped on the page, a piece dragged, an
       Undo): Export, Save as and Send stayed lit over a slice of another plate, and the readout went on describing it, until the card was shut
       and opened again. (A press on Export was refused all along - freshFile - so no stale file ever left.) The same look, twice a second. */
    setInterval(function () { if (menu && menu.open && !S.busy && S.result && S.result.ok && isFresh() !== S.shownFresh) refresh(); }, 500);
    setInterval(checkProject, 500);       /* a Studio project put on the plate (or taken off it), card open or shut */
    bind('slice-fil-add', function () {
      var cur = readFilRows();
      if (cur.length >= 15) return;
      var pal = ['#000000', '#FF0000', '#0057B8', '#FFD200', '#00A651', '#FF7A00', '#8E44AD', '#8E9089'];
      cur.push({ filament: ($('slice-set-filament') || {}).value || 'profile', colour: pal[cur.length % pal.length] });
      fillRows(cur); filsChanged();
    });
    var filList = $('slice-fil-list');
    if (filList) filList.addEventListener('change', function () { filsChanged(); });
    var col1 = $('slice-set-colour1');
    if (col1) col1.addEventListener('change', function () { filsChanged(); });
    bind('print-scope-plate', function () { setScope('plate'); });
    bind('print-scope-object', function () { setScope('object'); });
    setInterval(function () { if (menu && menu.open && S.scope === 'object' && !S.busy) followSelection(); }, 500);
    refresh();
  }

  api.sliceOptionsForPlate = sliceOptionsForPlate;
  /**
   * THE PROJECT'S SETTINGS AS THE SLICE HAS THEM (the owner, 2026-12-07: "make the 3MF exports carry the profile" - a project for the Unlayered
   * slicer, which cannot open a .gcode.3mf). The printer's template, one filament slot (unless the plate is painted in several), the card's
   * settings over it (configOverlay: the filament preset, the calibrated values, the plate, every row) and the filament's cooling: the same
   * project_settings a slice of the plate writes. { config, cooling, template } or null before the printer's template is fetched.
   */
  function projectSettingsNow(settings, pieces) {
    var profile = profileFor(plateId()), assets = profile && S.assets[profile.id];
    if (!assets) return null;
    var st = cleanSettings(settings || readSettings());
    assets = withProjectFilaments(assets, pieces || (function () { try { return readPieces() || []; } catch (e) { return []; } })(), st);
    if (assets.error) return null;
    var config = assets.filamentOver ? assets.config : oneFilament(assets.config);
    config = withOverlay(config, configOverlay(config, st));
    if (!assets.filamentOver && (st.extraFil || []).length) config = expandFilaments(config, st).config;   /* the card's Filaments: the project lists them */
    return { config: config, cooling: plannerExtras(config, st).cooling, template: profile.id };
  }
  root.nsoProjectSettingsNow = function (pieces) { try { return projectSettingsNow(null, pieces); } catch (e) { console.error('[project settings]', e); return null; } };

  /**
   * THE TEST'S BANDS FOR STUDIO (the owner, 2026-12-03: a MakerWorld PETG temperature tower slices in Bambu Studio with its temperature steps,
   * Metadata/custom_gcode_per_layer.xml - "Custom" on Studio's layer slider). The calibration rows as Studio's per-layer custom G-code, so the
   * plate's 3MF export slices in Studio with the same steps NSO's slice has, for a side by side: each band from the first layer whose bottom is
   * at or past k x band mm (the planner's own rule, nso-print-planner.js bandValue / layerTemp). Temperature steps M104, the fan test M106 (from
   * the layer the fan comes on), pressure advance M900 (Bambu's K L1000 M10). The max flow test changes speeds, which no G-code line can: said.
   * Returns { codes: [{ z, gcode }], notes: [] }; null when no test row is set or nothing is on the plate.
   */
  function studioLayerCodes() {
    var st = readSettings(), cfg = knownConfig();
    if (!st || !(st.tempStep || st.fanTest || st.paTest || st.flowTest || st.retractTest || st.outerSpeedTest || st.innerSpeedTest)) return null;
    var pieces = null; try { pieces = readPieces(); } catch (e) { pieces = null; }
    /* the tallest piece, from the plate (its lowest point: the viewport may hold a piece a hair above it) */
    var top = 0, bot = Infinity; (pieces || []).forEach(function (p) { var q = p.soup || []; for (var i = 2; i < q.length; i += 3) { if (q[i] > top) top = q[i]; if (q[i] < bot) bot = q[i]; } });
    if (isFinite(bot)) top -= Math.max(0, bot);
    if (!(top > 0)) return null;
    var raw = function (k) { var v = cfg ? cfg[k] : null; return Array.isArray(v) ? v[0] : v; };
    var h = st.layer > 0 ? st.layer : 0.2, first = parseFloat(raw('initial_layer_print_height')) || h;
    var zAt = function (k, B) { return k ? +(k * B + h).toFixed(4) : first; };      /* band k's first layer's print_z (k * B a layer boundary) */
    var codes = [], notes = [];
    var bands = function (B, each) { for (var k = 0; k * B < top - 0.05; k++) each(k, zAt(k, B)); };
    if (st.tempStep && st.tempBand > 0) {
      var base = cfg ? filamentBase(cfg, st.filament) : null, t0 = st.nozzleTemp != null ? st.nozzleTemp : base ? base.nozzleTemp : null;
      if (t0 != null) bands(st.tempBand, function (k, z) { codes.push({ z: k ? z : +(first + h).toFixed(4), gcode: 'M104 S' + Math.round(t0 + k * st.tempStep) }); });
    }
    if (st.fanTest) {
      var fk = filamentKeys(cfg || {}, st.filament), closeFirst = parseInt(fk.close_fan_the_first_x_layers != null ? fk.close_fan_the_first_x_layers : raw('close_fan_the_first_x_layers'), 10) || 1;
      bands(st.fanTest[2], function (k, z) {
        var v = Math.max(0, Math.min(100, st.fanTest[0] + k * st.fanTest[1]));
        codes.push({ z: k ? z : +(first + closeFirst * h).toFixed(4), gcode: 'M106 S' + Math.round(v * 255 / 100) });
      });
      notes.push('Fan: in Studio set the filament\'s fan speed min and max to the same value, so Studio does not send its own fan changes between the bands.');
    }
    if (st.paTest) bands(st.paTest[2], function (k, z) { codes.push({ z: z, gcode: 'M900 K' + (+Math.max(0, st.paTest[0] + k * st.paTest[1]).toFixed(4)) + ' L1000 M10' }); });
    if (st.retractTest) notes.push('The retraction test changes the retraction length band by band; Studio cannot be told that by a G-code line, so its file carries no retraction bands.');
    if (st.outerSpeedTest || st.innerSpeedTest) notes.push('The wall speed test changes the wall\'s speed band by band; Studio cannot be told that by a G-code line, so its file carries no speed bands.');
    if (st.flowTest) notes.push('The max flow test changes speed band by band; Studio cannot be told that by a G-code line, so its file carries no flow bands.');
    return codes.length ? { codes: codes, notes: notes } : (notes.length ? { codes: [], notes: notes } : null);
  }
  root.nsoStudioLayerCodes = function () { try { return studioLayerCodes(); } catch (e) { console.error('[studio layer codes]', e); return null; } };

  /* G-scope's Layer edit: the plate's list, read and set (a set makes the slice stale; G-scope slices again) */
  function setLayerEdits(list) {
    var id = plateId(), c = cleanLayerEdits(list);
    if (c.length) layerEditsBy[id] = c; else delete layerEditsBy[id];
    refresh();
    return c;
  }
  api.card = { setTestOverride: function (o) { S.testOverride = o && o.settings ? { ids: (o.ids || []).slice(), settings: Object.assign({}, o.settings) } : null; }, testOverride: testOverrideNow, layerEdits: layerEditsNow, setLayerEdits: setLayerEdits, setEdited: setEdited, repackGcode: repackGcode, raftView: function () { return RAFT_VIEW.group ? { layers: RAFT_VIEW.group.children.length, lowered: RAFT_VIEW.lowered.length } : null; }, slice: slice, sliceAndPreview: sliceAndPreview, cancel: cancel, adopt: adopt, fresh: function () { return isFresh(); }, report: function () { return isFresh() ? S.result.report || null : null; }, canSlice: function () { return !!profileFor(plateId()); }, readPieces: function () { return readPieces(); }, exportFile: exportFile, fileBytes: function () { var f = freshFile(); return f ? f.bytes : null; }, sendToPrinter: sendToPrinter, previewInGscope: previewInGscope, refresh: refresh,
               exportSlice: exportSlice, exportFromCard: exportFromCard, indicesFor: indicesFor,
               config: function () { return knownConfig(); }, settings: function () { return readSettings(); },
               state: function () { return { busy: S.busy, result: S.result, fresh: isFresh(), seeding: S.seeding != null, template: !!knownConfig() }; } };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  return api;
});
