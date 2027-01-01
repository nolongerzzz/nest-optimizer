/*
 * NSO print planner
 * -----------------
 * The in-house slicer's toolpath (nso_slicer.js sliceObjects()) as the G-code
 * Bambu Studio itself would write for the same plate: speeds, accelerations,
 * retraction, wipe, z-hop, temperatures and fans taken from the printer
 * template, so a .gcode.3mf made from it prints on the printer without a
 * slice in Studio (docs/PRINT-PLANNER.md).
 *
 * ENGINE ONLY. No card, no UI, nothing in the page loads it. nso_slicer.js's
 * toGcode() stays as it is: it is G-scope's own text (a toolpath to read), not
 * a printable file. This module never feeds G-scope.
 *
 * INPUT. The shared engine's result:
 *   res.planes                 [{ printZ, h }]
 *   res.objects[i].layers[j]   { printZ, h, paths: [{ feature, width, closed, pts }], sectionPolys }
 * and the printer template's project settings (the object Studio saves in
 * Metadata/project_settings.config) plus NSO's cooling profile. Features are
 * Bambu's own names; a support object's paths are typed Support / Support
 * interface / Support transition by the engine and are written under those
 * names.
 *
 * WHAT THE TEMPLATE OWNS, AND WHAT NSO OWNS
 *   template   every speed, acceleration, retraction, z-hop, wipe, temperature,
 *              bed temperature, filament flow ratio and volumetric limit
 *   NSO        the 14 cooling keys (nso-cooling-profiles.js): fans, slowdown
 *
 * THE FILAMENT (docs/FILAMENTS.md). The template's filament is PLA. Another
 * filament is the caller's: its keys written into the config it hands over
 * (type, temperatures, volumetric limit, retraction), its cooling as
 * opts.cooling, its own filament start G-code as opts.filamentStart. The start
 * block follows the config: the filament's type, its flush speed and
 * temperature, and the purge line's speed (Bambu's outer_wall_volumetric_speed)
 * are tokens in the frozen block, so a 3.2 mm^3/s TPU is not purged at PLA's 12.
 *
 * TEMPERATURE STEPS (opts.tempSteps { stepC, bandMm }). The nozzle temperature
 * changes by stepC at every bandMm of height: a layer whose underside is at or
 * above n x bandMm prints at nozzle_temperature + n x stepC. Written as M104
 * (no wait: an M109 parks the nozzle on the part while it settles) at the layer
 * change. A step outside the filament's nozzle_temperature_range is refused.
 *
 * BRIDGE TEMPERATURE (opts.bridgeTemp, docs/FILAMENTS.md). A layer's bridges are
 * printed at their own nozzle temperature, changed on the fly (M104, no stop -
 * as the printer's touchscreen changes it), the change into a stretch written
 * BRIDGE_TEMP_LEAD layers early so the hotend has cooled by the bridges (until
 * 2026-11-30 it parked off the part and waited, M109). It is done at a layer change, for a whole stretch: a layer
 * with bridges over open air (BRIDGE_TEMP_MIN_MM or more: one over sparse infill is held from below) prints whole at the bridge
 * temperature, and so does the layer over it; at the layer after that an
 * M104 brings the layer's own temperature back. One change in and one out a
 * stretch, on any printer.
 *
 * HOW A SPEED IS CHOSEN (measured on the owner's A1 mini and P1S slices)
 *   v = min(feature speed, filament_max_volumetric_speed / bead area)
 *   - bead area is the stadium nso-gcode-lines.js inverts: h (w - h) + pi h^2 / 4
 *   - the first layer takes initial_layer_speed (walls, supports) or
 *     initial_layer_infill_speed (infill, bottom surface)
 *   - uniform_cooling: a layer faster than slow_down_layer_time is slowed to
 *     one common speed (never under slow_down_min_speed); quality_first scales
 *     every move by one factor instead
 *   E = bead area x length / filament area x filament_flow_ratio (Bambu's 0.98)
 *
 * API
 *   settingsFrom(config, cooling)   -> the numbers the planner uses
 *   plan(res, opts)                 -> { ok, gcode, layers, stats, settings }
 *   coolingValues(profileId)        -> NSO's cooling keys as numbers
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NSOPrintPlanner = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var node = typeof module === 'object' && module.exports;
  var Cooling = node ? require('./nso-cooling-profiles.js') : root.NSOCoolingProfiles;
  var lazy = function (file, global) { return node ? require('./' + file) : root[global]; };

  var EPS = 1e-9;
  var RETRACT_DURING_WIPE = 0.95;      // Bambu wipes 0.76 of 0.8 and retracts the last 0.04 after (A1 mini slice)
  var SUPPORT_RING_OVERLAP_MM = 0.3;   // mm a support ring with no wipe runs past its own start (CR-TPU's trees split up the seam)
  var SPIRAL_R = 1.2;                  // mm, the layer-change z-hop circle (Bambu's runs 1.217)
  var BRIDGE_TEMP_MIN_MM = 10;         // a layer with less bridge than this is not a bridge layer
  var BRIDGE_TEMP_COVER = 1;           // layers over a bridge layer that stay at the bridge temperature (laid straight onto the bridge)
  var BRIDGE_TEMP_JOIN = 2;            // warm layers between two cold stretches that are not worth coming up for
  var NP_LIFT_MM = 0.6;                // off a curved line the head goes up at least this over the layer's highest point (nonplanar)
  var NP_STEP_MM = 1.0;                // a curved line this close to the last one's end is stepped to along the surface, not lifted to
  var NP_HOP_MM = 0.2;                 // ...and to a curved line close by, this much over the highest the surface between can be
  var HOTEND_MAX_C = 300;                // the stock hotends' limit (A1 mini, P1S): a temperature test's top
  var PA_LINE_SLOW = 0.25;              // a PA line's slow quarters at this share of its fast half (Bambu Studio's line test: 33 of 134 mm/s)
  var PART_FAN_WAIT = 1.5, PART_FAN_WAIT_MIN = 0.1;   // a part's own fan: a stop off the parts for it, 1.5 s a full change (a second at most); none under a tenth
  var PA_TEST_FLOW = 0.9;               // a PA test's lines at this share of the filament's max flow (all at one speed, no layer-time slowing)

  /* A PA line's speeds (the planner's objectPA): points put in at a quarter and three quarters of its length, and every move in the first
     and last quarter capped at `slow` (it.vCap, the cap of the move ending at each point) - slow, fast, slow, Bambu Studio's 20 / 40 / 20 mm */
  function paLineSpeeds(it, slow) {
    var P = it.pts, L = 0, m;
    for (m = 1; m < P.length; m++) L += Math.hypot(P[m][0] - P[m - 1][0], P[m][1] - P[m - 1][1]);
    if (!(L > 0)) return;
    var out = [P[0]], ef = it.ef ? [it.ef[0]] : null, dz = it.dz ? [it.dz[0]] : null, acc = 0;
    for (m = 1; m < P.length; m++) {
      var a = P[m - 1], b = P[m], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      [L / 4, 3 * L / 4].forEach(function (c) {
        if (!(c > acc + 1e-6 && c < acc + l - 1e-6)) return;
        var u = (c - acc) / l;
        out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
        if (ef) ef.push(it.ef[m]);
        if (dz) dz.push(it.dz[m - 1] + (it.dz[m] - it.dz[m - 1]) * u);
      });
      acc += l;
      out.push(b); if (ef) ef.push(it.ef[m]); if (dz) dz.push(it.dz[m]);
    }
    /* each move's cap by where its middle falls: slow in the quarters, the line's own speed in the middle half */
    var caps = [slow], cum = 0;
    for (m = 1; m < out.length; m++) { var lm = Math.hypot(out[m][0] - out[m - 1][0], out[m][1] - out[m - 1][1]), mid = cum + lm / 2; caps.push(mid < L / 4 || mid > 3 * L / 4 ? slow : Infinity); cum += lm; }
    it.pts = out; it.vCap = caps; if (ef) it.ef = ef; if (dz) it.dz = dz;
  }
  var NP_Z_FRAC = 0.6;                 // a curved line asks Z for no more than this share of machine_max_speed_z
  var BRIDGE_TEMP_LEAD = 1;            // layers before a cold stretch its M104 is written, so the hotend is cooling as it reaches the bridges
  /* COOL WAIT (opts.coolWait, s): a layer that, slowed to slow_down_min_speed, still prints faster than this is followed by a wait off the part -
     lifted, moved aside, the fan on - for the rest of it, so the next layer goes down on plastic that has set. The owner's CR-TPU capsule
     (A1 mini, 2026-11-25): necks 1.5 mm across printed in 2 s a layer at 10 mm/s, the tip stayed soft, bent under the nozzle and wound into a knot
     at the same height twice. No filament is spent on it (a sacrificial pillar would be). */
  var COOL_WAIT_LIFT = 1;              // mm above the layer just printed
  var COOL_WAIT_AWAY = 10;             // mm off the layer's own outline, in X
  var COOL_WAIT_MIN = 0.5;             // s: a shorter wait is not worth the moves
  /* Where a printer waits for a nozzle temperature in the middle of a print, by its frozen id: its own moves, off its own G-code.
     A1 mini: the purge position at the left end of the gantry (the start block purges at X-13.5; the timelapse hook goes there every
     layer by "G1 X0 Y{CY} F18000" then "G1 X-13.0 F3000"), and the wipe is the start block's "wipe and shake", all three passes of it
     (two left a tail of TPU on the part: the owner's prints of 2026-11-14). {CY} is the plate's
     first-layer centre, as the hook has it. The P1S's chute is behind the bed and has its own moves: not written yet. */
  /* the printers whose Studio puts the timelapse at the layer change, before the layer's first travel: a core-XY's (Studio's GCode.cpp:
     need_insert_timelapse_gcode_for_traditional is an i3's - the A1 mini's, after its first run of walls). The owner's P1S slices, single
     and multi-colour, all have it there: the spiral lift, the photo, then the object and the travel. */
  var HOOK_AT_LAYER_START = { 'p1s-0.4': true };
  /* the printers whose Studio writes the objects still to print (M639; see the planner's "THE OBJECTS STILL TO PRINT") */
  var REMAINING = { 'p1s-0.4': true };
  var PARK = {
    'a1mini-0.4': {
      go: ['G1 X0 Y{CY} F18000', 'G1 X-13.5 F3000'],
      wipe: ['G1 X0 F30000 ;wipe and shake', 'G1 X-13.5 F3000', 'G1 X0 F30000 ;wipe and shake', 'G1 X-13.5 F3000', 'G1 X0 F12000 ;wipe and shake']
    }
  };

  // ===========================================================================
  // Settings
  // ===========================================================================

  /** A config value as a string: the first slot of a per-filament array. */
  /** The speed factor a layer edit gives the plane `pl` (1: none). */
  function layerEditSpeed(res, pl, feature) { return layerEditFactor(res, pl, feature, 'speedPct'); }
  /** ...and its flow factor. An edit of one line type (e.feature, the stack editor's "only these lines") is that type's alone; the last
   *  listed edit that holds the layer and the line wins. */
  function layerEditFlow(res, pl, feature) { return layerEditFactor(res, pl, feature, 'flowPct'); }
  function layerEditFactor(res, pl, feature, key) {
    var E = res && res.options && res.options.layerEdits, z = pl && pl.printZ, k = 1;
    if (!E || !(z > 0)) return 1;
    E.forEach(function (e) { if (e && e[key] > 0 && z >= e.fromZ - 1e-4 && z <= e.toZ + 1e-4 && (!e.feature || e.feature === feature)) k = e[key] / 100; });
    return k;
  }
  function layerEditsOf(v) {
    if (!v) return null;
    var a;
    try { a = typeof v === 'string' ? JSON.parse(v) : v; } catch (e) { return null; }
    if (!Array.isArray(a)) return null;
    a = a.filter(function (e) { return e && isFinite(+e.fromZ) && isFinite(+e.toZ); }).map(function (e) {
      return { fromZ: Math.min(+e.fromZ, +e.toZ), toZ: Math.max(+e.fromZ, +e.toZ), fill: e.fill === 'solid' || e.fill === 'sparse' ? e.fill : null,
               density: +e.density > 0 ? Math.min(1, +e.density) : null, angleDeg: e.angleDeg != null && e.angleDeg !== '' && isFinite(+e.angleDeg) ? +e.angleDeg : null,
               startAt: Array.isArray(e.startAt) && e.startAt.length === 2 && isFinite(+e.startAt[0]) && isFinite(+e.startAt[1]) ? [+e.startAt[0], +e.startAt[1]] : null,
               waveFrom: Array.isArray(e.waveFrom) && e.waveFrom.length === 2 && isFinite(+e.waveFrom[0]) && isFinite(+e.waveFrom[1]) ? [+e.waveFrom[0], +e.waveFrom[1]] : null,
               speedPct: +e.speedPct > 0 ? Math.max(5, Math.min(300, +e.speedPct)) : null,
               /* the stack editor's (2026-12-26): one line type's speed and flow, the stack's patterns, its infill's line width */
               feature: typeof e.feature === 'string' && e.feature ? e.feature.slice(0, 60) : null,
               flowPct: +e.flowPct > 0 ? Math.max(50, Math.min(150, +e.flowPct)) : null,
               sparsePattern: typeof e.sparsePattern === 'string' && e.sparsePattern ? e.sparsePattern : null,
               solidPattern: typeof e.solidPattern === 'string' && e.solidPattern ? e.solidPattern : null,
               widthMm: +e.widthMm > 0 ? Math.max(0.2, Math.min(1.2, +e.widthMm)) : null };
    });
    return a.length ? a : null;
  }
  function raw(config, key) {
    var v = config[key];
    if (Array.isArray(v)) v = v[0];
    return v == null ? '' : String(v).trim();
  }

  /** A number from the config. "N%" is N percent of `base` when a base is
   *  given, else N. Absent or empty -> `def`. */
  function num(config, key, def, base) {
    var s = raw(config, key);
    if (s === '') return def;
    var n = parseFloat(s);
    if (!isFinite(n)) return def;
    return s.charAt(s.length - 1) === '%' && base != null ? base * n / 100 : n;
  }

  /** NSO's 14 cooling keys as numbers ("50%" -> 50, "uniform_cooling" kept). */
  function coolingValues(profileIdOrValues) {
    var v = typeof profileIdOrValues === 'object' && profileIdOrValues
      ? profileIdOrValues : Cooling.resolveValues(profileIdOrValues);
    var out = {};
    Object.keys(v).forEach(function (k) {
      out[k] = /^[a-z_]+$/.test(v[k]) && isNaN(+v[k]) ? v[k] : parseFloat(v[k]);
    });
    return out;
  }

  /**
   * The planner's numbers. `config` is the template's project_settings object;
   * `cooling` is NSO's cooling profile (an id, or the resolved key map), and
   * wins over the template's own value for each of its 14 keys.
   */
  function settingsFrom(config, cooling) {
    var cool = coolingValues(cooling == null ? Cooling.DEFAULT_PROFILE_ID : cooling);
    var def = num(config, 'default_acceleration', 6000);
    var travel = num(config, 'travel_speed', 300);
    var accel = function (key, fallback) {
      var a = num(config, key, 0, def);
      return a > 0 ? a : fallback;
    };
    var bedType = raw(config, 'curr_bed_type') || 'Textured PEI Plate';
    var bedKey = {
      'Cool Plate': 'cool_plate_temp', 'Engineering Plate': 'eng_plate_temp',
      'High Temp Plate': 'hot_plate_temp', 'Textured PEI Plate': 'textured_plate_temp',
      'Supertack Plate': 'supertack_plate_temp'
    }[bedType] || 'textured_plate_temp';
    var nozzleT = num(config, 'nozzle_temperature', 220);
    // the filament's own retraction length (Studio's filament_retraction_length: 'nil' is "the printer's")
    var retractLen = num(config, 'filament_retraction_length', NaN);
    if (!isFinite(retractLen)) retractLen = num(config, 'retraction_length', 0.8);
    /* ...and so with the rest of the filament's retraction (Studio's filament "setting overrides"): each is the printer's unless the
       filament names its own */
    var own = function (filKey, key, def) { var v = num(config, filKey, NaN); return isFinite(v) ? v : num(config, key, def); };
    var retractV = own('filament_retraction_speed', 'retraction_speed', 30);
    var maxVol = num(config, 'filament_max_volumetric_speed', 12);
    var flushV = num(config, 'filament_flush_volumetric_speed', 0);
    var flushT = num(config, 'filament_flush_temp', 0);
    var rangeHigh = num(config, 'nozzle_temperature_range_high', 240);
    // Bambu's outer_wall_volumetric_speed (the start block's purge line): the outer wall's speed x its bead, never over the filament's limit
    var layerMm0 = num(config, 'layer_height', 0.2);
    var owVol = num(config, 'outer_wall_speed', 60) * beadArea(num(config, 'outer_wall_line_width', 0.42), layerMm0);
    if (maxVol > 0 && owVol > maxVol) owVol = maxVol;
    var S = {
      nozzleMm: num(config, 'nozzle_diameter', 0.4),
      infillWidthMm: num(config, 'sparse_infill_line_width', 0.45),   // the width the slicer lays a bridge's lines at (beadOf of a bridge over open air)
      layerMm: num(config, 'layer_height', 0.2),
      /* Studio's ensure_vertical_shell_thickness ('enabled' in every Bambu process; 'none' turns it off): solid under the walls a layer above starts */
      ensureVerticalShell: (function () { var v = config.ensure_vertical_shell_thickness; v = Array.isArray(v) ? v[0] : v; return v == null ? true : !/^(none|0|false)$/i.test(String(v)); })(),
      firstLayerMm: num(config, 'initial_layer_print_height', 0.2),
      speed: {
        outer: num(config, 'outer_wall_speed', 60),
        inner: num(config, 'inner_wall_speed', 60),
        sparse: num(config, 'sparse_infill_speed', 100),
        solid: num(config, 'internal_solid_infill_speed', 100),
        top: num(config, 'top_surface_speed', 60),
        iron: num(config, 'ironing_speed', 30),
        first: num(config, 'initial_layer_speed', 30),
        firstInfill: num(config, 'initial_layer_infill_speed', 60),
        travel: travel,
        firstTravel: num(config, 'initial_layer_travel_speed', travel),
        support: num(config, 'support_speed', 60),
        interface: num(config, 'support_interface_speed', 40),
        bridge: num(config, 'bridge_speed', 25),
        gap: num(config, 'gap_infill_speed', 50),
        /* SMALL PERIMETERS (Bambu's small_perimeter_speed / _threshold): a wall loop no longer than a circle of the threshold's radius goes at
           this speed - "50%" of its own, or mm/s. Bambu ships 50% with a threshold of 0, which is off (Studio: a loop of length <= 2 pi r) */
        smallPerim: raw(config, 'small_perimeter_speed') || '50%',
        smallPerimR: num(config, 'small_perimeter_threshold', 0),
        /* a wave strand's acceleration (NSO's wave_overhang_acceleration; 0: the wall's): gentle, so a fast middle does not jerk the strand */
        waveAccel: num(config, 'wave_overhang_acceleration', 300),   /* (300 since 2026-12-07: the band flat at 4 and 6 mm/s) */
        overhang: [num(config, 'overhang_1_4_speed', 0), num(config, 'overhang_2_4_speed', 50),
                   num(config, 'overhang_3_4_speed', 30), num(config, 'overhang_4_4_speed', 10)]
      },
      accel: {
        def: def,
        outer: accel('outer_wall_acceleration', def),
        inner: accel('inner_wall_acceleration', def),
        sparse: accel('sparse_infill_acceleration', def),
        solid: accel('internal_solid_infill_acceleration', def),
        top: accel('top_surface_acceleration', def),
        first: accel('initial_layer_acceleration', def),
        travel: accel('travel_acceleration', def),
        firstTravel: accel('initial_layer_travel_acceleration', def),
        short: accel('travel_short_distance_acceleration', def),
        bridge: accel('bridge_acceleration', def),
        support: accel('support_acceleration', def),
        interface: accel('support_interface_acceleration', def)
      },
      retract: {
        length: retractLen,
        speed: retractV,
        deretractSpeed: own('filament_deretraction_speed', 'deretraction_speed', retractV),
        restartExtra: num(config, 'retract_restart_extra', 0),
        hop: own('filament_z_hop', 'z_hop', 0.4),
        onLayerChange: num(config, 'retract_when_changing_layer', 1) !== 0,
        wipe: own('filament_wipe', 'wipe', 1) !== 0,
        wipeDistance: own('filament_wipe_distance', 'wipe_distance', 2),
        // Bambu's retract_before_wipe: this share of the retraction is pulled standing still, before the wipe; the rest during it
        beforeWipe: Math.max(0, Math.min(1, own('filament_retract_before_wipe', 'retract_before_wipe', 0) / 100)),
        // Bambu's seam_gap: a loop stops this short of its start (a % of the nozzle, or mm)
        seamGapMm: (function () { var v = String(raw(config, 'seam_gap') || '15%'); var n = parseFloat(v); if (!(n >= 0)) n = 15; return /%/.test(v) ? n / 100 * num(config, 'nozzle_diameter', 0.4) : n; })(),
        minTravel: own('filament_retraction_minimum_travel', 'retraction_minimum_travel', 1),
        /* Studio's wipe_speed (a % of the travel speed, or mm/s) and role_base_wipe_speed (on: the wipe at the speed of the line it ends) */
        wipeRoleBased: num(config, 'role_base_wipe_speed', 1) !== 0,
        wipeSpeed: (function () { var v = String(raw(config, 'wipe_speed') || '80%'), n = parseFloat(v); if (!(n > 0)) n = 80; return /%/.test(v) ? n / 100 * travel : n; })()
      },
      scarf: scarfOf(config),
      /* the fastest the printer moves (machine_max_speed_x / _y, the first - normal - mode): a flow test band past it is not a test */
      maxXY: Math.min(num(config, 'machine_max_speed_x', 500), num(config, 'machine_max_speed_y', 500)),
      /* ...each axis's on a Cartesian printer (printer_structure i3: the A1 mini's X on the gantry, Y the bed), so a move on the diagonal goes
         up to sqrt 2 faster; a CoreXY's (the P1S) diagonal is held by one motor - taken as the plain top (its track topped out near 36 mm3/s) */
      perAxis: String(raw(config, 'printer_structure') || '') === 'i3',
      /* the filament's own pressure advance (pressure_advance): what a PA line test hands back to once its lines are down */
      paDefault: num(config, 'pressure_advance', 0.02),
      ironFlow: Math.max(0, num(config, 'ironing_flow', 10)) / 100,
      /* a curved layer's lines (nonplanar): no faster than nonplanar_print_speed (NSO's), and never asking Z for more than zFrac of its top speed */
      np: { speed: num(config, 'nonplanar_print_speed', 60), zMax: num(config, 'machine_max_speed_z', 20), zFrac: NP_Z_FRAC, maxTan: Math.tan(Math.min(60, Math.max(0, num(config, 'nonplanar_max_angle', 12))) * Math.PI / 180) },
      /* Studio's smooth_speed_discontinuity_area / smooth_coefficient: a wall's speed eased into and out of a slower neighbour (smoothSpeeds) */
      smooth: { on: num(config, 'smooth_speed_discontinuity_area', 0) === 1, coef: Math.max(0, num(config, 'smooth_coefficient', 80)) },
      filament: {
        diameter: num(config, 'filament_diameter', 1.75),
        flow: num(config, 'filament_flow_ratio', 1),
        maxVolumetric: maxVol,
        bridgeFlow: num(config, 'bridge_flow', 1),
        thickBridges: num(config, 'thick_bridges', 0) === 1,                  // a bridge over open air as the round strand (Bambu's default: off)
        thickInternalBridges: num(config, 'thick_internal_bridges', 1) !== 0, // a bridge over sparse infill as the round strand (Bambu's default: on)
        type: raw(config, 'filament_type') || 'PLA',
        flushVolumetric: flushV > 0 ? flushV : maxVol,          // Studio's flush_volumetric_speeds
        flushTemp: flushT > 0 ? flushT : rangeHigh,             // Studio's flush_temperatures
        outerWallVolumetric: owVol
      },
      temp: {
        bedType: bedType,
        nozzle: nozzleT,
        nozzleInitial: num(config, 'nozzle_temperature_initial_layer', nozzleT),
        rangeLow: num(config, 'nozzle_temperature_range_low', 190),
        rangeHigh: rangeHigh,
        bed: num(config, bedKey, 60),
        bedInitial: num(config, bedKey + '_initial_layer', num(config, bedKey, 60))
      },
      fan: {
        closeFirst: num(config, 'close_fan_the_first_x_layers', 1),
        firstPct: Math.max(0, Math.min(100, num(config, 'first_x_layer_fan_speed', 0))),   /* the fan those first layers get (Bambu's filaments: 0, off) */
        aux: num(config, 'auxiliary_fan', 0) === 1,
        auxPercent: num(config, 'additional_cooling_fan_speed', 0),
        closeAux: num(config, 'close_additional_fan_first_x_layers', 1)
      },
      jerk: num(config, 'machine_max_jerk_x', 9),
      cooling: cool
    };
    return S;
  }


  /**
   * The engine's options for a template: the nozzle, layer heights, line
   * widths, walls, shells and infill the printer's process profile names, so
   * the toolpath is cut the way Studio would cut it. Pass the result to
   * sliceObjects() (via NSO_Slicer.defaultsFor(nozzle, over)). Not applied here:
   * the planner takes whatever slice it is given.
   * @returns {{nozzleMm, over}}  defaultsFor(nozzleMm, over)
   */
  /* the project's pattern names the engine draws as themselves; every other one is its lines (zigzag) */
  var ENGINE_PATTERNS = { grid: 'grid', concentric: 'concentric', archimedeanchords: 'archimedeanchords', '3dhoneycomb': '3dhoneycomb', gyroid: 'gyroid', cubic: 'cubic', adaptivecubic: 'adaptivecubic', honeycomb: 'honeycomb', lightning: 'lightning' };
  var ENGINE_SURFACES = { concentric: 'concentric', archimedeanchords: 'archimedeanchords', hilbertcurve: 'hilbertcurve', octagramspiral: 'octagramspiral',
                         monotonic: 'monotonic', monotonicline: 'monotonicline',
                         wavescales: 'wavescales', herringbone: 'herringbone', chevron: 'chevron' };   /* (NSO's own motifs: nso_slicer.js motifFill) */

  /* a line width key: its own value, 0 / absent the profile's line_width, absent too: null (the slicer's own) */
  function lw(config, key) {
    var v = num(config, key, 0);
    if (!(v > 0)) v = num(config, 'line_width', 0);
    return v > 0 ? v : null;
  }
  function engineOptions(config) {
    var pct = function (key, def) { var v = num(config, key, def * 100); return v / 100; };
    var nozzle = num(config, 'nozzle_diameter', 0.4);
    var over = {
      layerMm: num(config, 'layer_height', 0.2),
      firstLayerMm: num(config, 'initial_layer_print_height', 0.2),
      outerWallWidthMm: lw(config, 'outer_wall_line_width') || 0.42,
      innerWallWidthMm: lw(config, 'inner_wall_line_width') || 0.42,
      infillWidthMm: lw(config, 'sparse_infill_line_width') || 0.42,
      supportWidthMm: lw(config, 'support_line_width') || 0.42,
      /* every line the profile sizes (Studio's Line width section; 0 there is the profile's line_width) */
      topWidthMm: lw(config, 'top_surface_line_width'),
      solidWidthMm: lw(config, 'internal_solid_infill_line_width'),
      firstLayerWidthMm: lw(config, 'initial_layer_line_width'),
      /* a profile from before Studio had the key (02.08: the A1 mini template) lays the first layer's fill at the first layer's width,
         as Studio's own slice of it does (Bottom surface 0.50); the key present and 0 is still the profile's line_width */
      firstLayerInfillWidthMm: lw(config, config && config.initial_layer_infill_line_width === undefined ? 'initial_layer_line_width' : 'initial_layer_infill_line_width'),
      topDensity: pct('top_surface_density', 1),
      bottomDensity: pct('bottom_surface_density', 1),
      topColorPenetrationLayers: raw(config, 'top_color_penetration_layers') !== '' ? num(config, 'top_color_penetration_layers', 5) : undefined,
      bottomColorPenetrationLayers: raw(config, 'bottom_color_penetration_layers') !== '' ? num(config, 'bottom_color_penetration_layers', 3) : undefined,
      wallLoops: num(config, 'wall_loops', 2),
      topShellLayers: num(config, 'top_shell_layers', 3),
      bottomShellLayers: num(config, 'bottom_shell_layers', 3),
      topShellThicknessMm: num(config, 'top_shell_thickness', 0),
      bottomShellThicknessMm: num(config, 'bottom_shell_thickness', 0),
      sparseDensity: pct('sparse_infill_density', 0.15),
      sparsePattern: ENGINE_PATTERNS[raw(config, 'sparse_infill_pattern')] || 'zigzag',
      infillDirectionDeg: num(config, 'infill_direction', 45),
      detectThinWall: num(config, 'detect_thin_wall', 0) === 1,
      // the wall generator and Arachne's six levers (nso_slicer.js arachneWalls); a percentage is of the nozzle, as the slicer takes it
      wallGenerator: raw(config, 'wall_generator') === 'arachne' ? 'arachne' : 'classic',
      wallTransitionAngleDeg: num(config, 'wall_transition_angle', 10),
      wallTransitionFilterMargin: pct('wall_transition_filter_deviation', 0.25),
      wallTransitionLength: pct('wall_transition_length', 1),
      wallDistributionCount: num(config, 'wall_distribution_count', 1),
      minBeadWidth: pct('min_bead_width', 0.85),
      minFeatureSize: pct('min_feature_size', 0.25),
      supportThresholdDeg: num(config, 'support_threshold_angle', 30),
      // the project's own brim: auto_brim (a tall thin part gets one), outer_only / outer_and_inner (every part), no_brim
      brimType: ({ auto_brim: 'auto', outer_only: 'outer', outer_and_inner: 'both', no_brim: 'none' })[raw(config, 'brim_type')] || 'none',
      brimWidthMm: num(config, 'brim_width', 5),
      brimObjectGapMm: num(config, 'brim_object_gap', 0.1),
      // the raft (nso_slicer.js raftPlan): Bambu's raft_layers, its contact gap and expansion, and the line spacings it lays them at
      raftLayers: num(config, 'raft_layers', 0),
      raftContactMm: num(config, 'raft_contact_distance', 0.1),
      raftExpansionMm: num(config, 'raft_expansion', 1.5),
      raftBaseSpacingMm: num(config, 'support_base_pattern_spacing', 2.5),
      raftInterfaceSpacingMm: num(config, 'support_interface_spacing', 0.5),
      supportInterfaceSpacingMm: num(config, 'support_interface_spacing', 0.5),
      // the stack's first layer turns support_angle + 90; its top crosses the part's bridge, laid at bridge_angle (0: Studio's own choice)
      supportAngleDeg: num(config, 'support_angle', 0),
      bridgeAngleDeg: num(config, 'bridge_angle', 0),
      // where a wall loop starts (nso_slicer.js placeSeam): Studio's seam_position and seam_placement_away_from_overhangs
      seamPosition: ({ nearest: 'nearest', back: 'back', random: 'random' })[raw(config, 'seam_position')] || 'aligned',
      seamAwayFromOverhang: num(config, 'seam_placement_away_from_overhangs', 0) === 1,
      /* wave overhangs (nso_slicer.js waveZoneOf): the WaveOverhangs build of Studio's wave_overhangs */
      waveOverhangs: num(config, 'wave_overhangs', 0) === 1,
      waveInsteadOfBridges: num(config, 'wave_overhangs_instead_of_bridges', 0) === 1,
      waveSpacingMm: num(config, 'wave_overhang_line_spacing', 0.35),
      /* elephant foot compensation (Studio's elefant_foot_compensation: the P1S template's 0.15, the A1 mini's 0): the first layer's outline pulled in */
      elephantFootMm: Math.max(0, num(config, 'elefant_foot_compensation', 0)),
      /* fuzzy skin (Studio's fuzzy_skin keys, its classic displacement: nso_slicer.js fuzzySkinPass) */
      fuzzySkin: ({ external: 'external', all: 'all', allwalls: 'allwalls' })[raw(config, 'fuzzy_skin')] || 'none',
      fuzzySkinThicknessMm: Math.max(0, num(config, 'fuzzy_skin_thickness', 0.3)), fuzzySkinPointDistMm: Math.max(0.05, num(config, 'fuzzy_skin_point_distance', 0.8)),
      fuzzySkinFirstLayer: num(config, 'fuzzy_skin_first_layer', 0) === 1,
      fuzzySkinNoise: ({ perlin: 'perlin', billow: 'billow', ridgedmulti: 'ridgedmulti', voronoi: 'voronoi' })[raw(config, 'fuzzy_skin_noise_type')] || 'classic',
      fuzzySkinScale: Math.max(0.1, num(config, 'fuzzy_skin_scale', 1)), fuzzySkinOctaves: Math.max(1, Math.min(10, Math.round(num(config, 'fuzzy_skin_octaves', 4)))),
      fuzzySkinPersistence: Math.max(0.01, Math.min(1, num(config, 'fuzzy_skin_persistence', 0.5))),
      waveFlowMm3: num(config, 'wave_overhang_flow_mm3_per_mm', 0.15),
      waveSpeedMm: num(config, 'wave_overhang_print_speed', 4),   /* (NSO's 4 since 2026-12-07 - the owner's clean setting; Unlayered's 2) */
      waveFanPct: num(config, 'wave_overhang_fan_speed', 100),
      waveFloorLayers: num(config, 'wave_overhang_floor_layers', 2),
      waveEaseLayers: Math.max(0, Math.round(num(config, 'wave_overhang_ease_layers', 3))),
      /* the step sweep on solid ground (NSO's keys; Calibrate's Step-back limit sets them on its slabs) */
      stepSweepLevels: Math.max(0, Math.min(30, Math.round(num(config, 'nso_step_sweep_levels', 0)))),
      stepSweepAtMm: Math.max(0, num(config, 'nso_step_sweep_at', 0)),
      stepSweepSpeedMm: Math.max(0, num(config, 'nso_step_sweep_speed', 20)),
      stepSweepProbe: num(config, 'nso_step_sweep_probe', 0) > 0,      /* the stair and dip in place of the sweep (nso_slicer.js stepProbePaths) */
      /* solid layers at intervals inside a part (NSO's keys; Calibrate's Cooling: full part sets them on its tiles): after the bottom shell,
         this many sparse layers, then solidRunLayers solid ones, on repeat. 0: none */
      solidEveryLayers: Math.max(0, Math.min(200, Math.round(num(config, 'nso_solid_every_layers', 0)))),
      solidRunLayers: Math.max(1, Math.min(50, Math.round(num(config, 'nso_solid_run_layers', 3)))),
      /* the floor layers' own pattern (an NSO key: 'zig-zag' / 'zigzag' / 'rectilinear', or one the engine draws as itself; absent: the solid's) */
      waveFloorPattern: (function () { var v = String(raw(config, 'wave_overhang_floor_pattern') || ''); return ENGINE_SURFACES[v] || (/^(wavescales|herringbone|chevron|fishbone)$/.test(v) ? v : /^(zig-?zag|rectilinear)$/.test(v) ? 'zigzag' : null); })(),
      waveFloorPatterns: String(raw(config, 'wave_overhang_floor_patterns') || '').toLowerCase().replace(/[^a-z0-9., ]+/g, ' ').slice(0, 400),   /* a pattern for each floor (the slicer's floorPatternList) */
      patternSizeMm: Math.max(1, Math.min(30, num(config, 'wave_overhang_floor_pattern_size', 4))),   /* the motif patterns' size (motifFill) */
      waveEaseSpeedMm: Math.max(0, num(config, 'wave_overhang_ease_speed', 30)),
      waveEaseToMm: Math.max(0, num(config, 'wave_overhang_ease_to', 0)),
      waveFloorSpeedMm: num(config, 'wave_overhang_floor_print_speed', 0),
      waveFloorWallSpeedMm: num(config, 'wave_overhang_floor_perimeter_speed', 0),
      waveFloorFanPct: num(config, 'wave_overhang_floor_fan_speed', -1),
      waveFloorFillFirst: num(config, 'wave_overhang_floor_fill_first', 0) === 1,
      waveOutline: num(config, 'wave_overhang_outline', 1) !== 0,
      waveFloorWallLoops: num(config, 'wave_overhang_floor_wall_loops', -1),
      waveFloorAlongWaves: num(config, 'wave_overhang_floor_along_waves', 0) === 1,
      waveFloorWallDashMm: num(config, 'wave_overhang_floor_wall_dash', 0),
      waveCap: num(config, 'wave_overhang_cap', 0) === 1,
      /* the cap only so far back from the ledge (mm; 0: the whole post's top), and its strands' speed on the post (mm/s, down to the wave's at
         the ledge; 0: the wave's) - the owner, 2026-12-19 */
      waveCapDepthMm: Math.max(0, num(config, 'wave_overhang_cap_depth', 0)),
      waveCapSpeedMm: Math.max(0, num(config, 'wave_overhang_cap_speed', 0)),
      /* BUILD ABOVE AS IT GOES (the slicer's waveBuildUp; the owner, 2026-12-20): the layers over a wave laid with it, in strips, behind a slope */
      waveBuildUp: num(config, 'wave_overhang_build_up', 0) === 1,
      waveBuildStepMm: Math.max(0.2, num(config, 'wave_overhang_build_step', 2) || 2),
      waveBuildBackMm: Math.max(0.1, num(config, 'wave_overhang_build_back', 0.6) || 0.6),
      waveBuildLeadMm: Math.max(0, num(config, 'wave_overhang_build_lead', 0) || 0),
      /* walls round the wave itself, laid last (0: none), and their speed (0: the wave's) */
      waveWallLoops: Math.max(0, Math.round(num(config, 'wave_overhang_wall_loops', 0))),
      wavePostSolid: num(config, 'wave_overhang_post_solid', 0) === 1,   /* a hollow wave's post, solid under it */
      waveWallSpeedMm: Math.max(0, num(config, 'wave_overhang_wall_speed', 0)),
      waveFloorLeads: String(raw(config, 'wave_overhang_floor_leads') || '').replace(/[^0-9., ]+/g, '').slice(0, 300),   /* Floor 2, 3 ... each this far behind the floor below it (the slicer's waveBehind) */
      waveCascadeLayers: Math.max(0, Math.round(num(config, 'wave_overhang_build_layers', 0))),   /* (layers after the floors; the slicer's waveCascadeLayers) */
      waveBuildTopLines: num(config, 'wave_overhang_build_top_lines', 1) === 1,
      waveInfillAll: num(config, 'wave_overhang_infill_along_all', 0) === 1,
      waveInfillSpokes: num(config, 'wave_overhang_infill_spokes', 0) === 1, waveInfillTeeth: num(config, 'wave_overhang_infill_teeth', 0) === 1, waveInfillLeaf: num(config, 'wave_overhang_infill_leaf', 0) === 1,
      waveBridgePattern: (function (v) { return v && v !== 'straight' ? v : null; })(String(raw(config, 'wave_overhang_bridge_pattern') || '')),
      waveBuildPhase: Math.max(0, Math.round(num(config, 'wave_overhang_build_phase', 0))),
      waveFloorWallGapMm: num(config, 'wave_overhang_floor_wall_gap', 0),
      waveFloorGridMm: num(config, 'wave_overhang_floor_grid_spacing', 0),
      waveFloorRibPct: num(config, 'wave_overhang_floor_rib_reach', 100),
      waveFloorOuterDeg: num(config, 'wave_overhang_floor_outer_angle', 45),
      waveOneSide: num(config, 'wave_overhang_one_side', 1) === 1,   /* (on unless a file says 0: the owner, 2026-12-07 - two fronts welded mid-air failed at 16 mm, one side carried across held) */
      waveSpeedStepMm: num(config, 'wave_overhang_speed_step', 0),
      waveSpeedEveryMm: num(config, 'wave_overhang_speed_every', 5),
      waveTurnMm: num(config, 'wave_overhang_turn_length', 0),
      waveTurnSpeedMm: num(config, 'wave_overhang_turn_speed', 2),
      waveCoastMm: num(config, 'wave_overhang_coast', 0),
      waveTie: num(config, 'wave_overhang_tie', 0) === 1,
      waveLinks: num(config, 'wave_overhang_links', 0) === 1,     /* watch band lines (nso_slicer.js wavePaths) */
      /* LAYER EDITS (nso_layer_edits: G-scope's Layer edit, 2026-12-19): [{ fromZ, toZ, fill: 'solid'|'sparse'|null, density (0-1)|null,
         angleDeg|null }] - the layers in each Z range filled as it says (nso_slicer.js) */
      layerEdits: layerEditsOf(raw(config, 'nso_layer_edits')),
      waveAccel: num(config, 'wave_overhang_acceleration', 300),
      /* Studio's seam_embedded_headroom (mm; 02.09.02: 10 - the templates, saved before it, do not have it: Studio's default then) */
      seamEmbeddedHeadroomMm: Math.max(0, num(config, 'seam_embedded_headroom', 10)),
      /* nonplanar layers (nso_slicer.js nonplanarPrep): Unlayered's nonplanar_layers and its limits */
      ironingType: String(raw(config, 'ironing_type') || 'no ironing'),
      ironingPattern: String(raw(config, 'ironing_pattern') || 'zig-zag'),
      ironingSpacingMm: num(config, 'ironing_spacing', 0.15),
      ironingInsetMm: num(config, 'ironing_inset', 0),
      ironingFlow: Math.max(0, num(config, 'ironing_flow', 10)) / 100, ironingSpeedMm: num(config, 'ironing_speed', 30),   /* (on the path, so a part can have its own) */
      waveMaxClimb: waveMaxClimbOf(raw(config, 'printer_model')),
      /* (the toolhead's reach round the nozzle and the rod's height over it, the printer profile's: how far apart the cascade's phases stand) */
      waveClearMm: num(config, 'extruder_clearance_max_radius', 75), waveClearLeftMm: waveClearLeftOf(raw(config, 'printer_model')), waveClearRodMm: num(config, 'extruder_clearance_height_to_rod', 25),
      ironingAngleDeg: num(config, 'ironing_angle', -1),
      ironingAngleFixed: num(config, 'ironing_angle_fixed', 0) === 1,
      ironingDirectionDeg: raw(config, 'ironing_direction') != null && raw(config, 'ironing_direction') !== '' ? num(config, 'ironing_direction', 0) : null,
      /* spiral vase (nso_slicer.js: one wall, no infill or top, the outer wall climbing over the bottom shells): Studio's spiral_mode */
      spiralMode: num(config, 'spiral_mode', 0) === 1,
      nonplanarLayers: num(config, 'nonplanar_layers', 0) === 1,
      nonplanarMaxAngleDeg: num(config, 'nonplanar_max_angle', 12),
      nonplanarMaxHeightMm: num(config, 'nonplanar_max_height', 5),
      nonplanarLayerCount: num(config, 'nonplanar_layer_count', 0)
    };
    /* where the G-code's origin is in the slicer's frame: the pieces are placed about the bed's middle (printable_area), the G-code is the plate
       less the extruder offset - a monotonic line top lies on Studio's grid of the G-code itself (docs/SLICER.md "Monotonic") */
    var paRaw = config ? config.printable_area : null;
    var pa = (Array.isArray(paRaw) ? paRaw : String(paRaw || '').split(',')).map(function (q) { var m = /(-?[\d.]+)\s*x\s*(-?[\d.]+)/.exec(q); return m ? [+m[1], +m[2]] : null; }).filter(Boolean);
    if (pa.length >= 3) {
      var bx = Math.max.apply(null, pa.map(function (q) { return q[0]; })), by = Math.max.apply(null, pa.map(function (q) { return q[1]; })), eo = extruderOffset(config);
      over.gridOriginMm = [eo.x - bx / 2, eo.y - by / 2];
    }
    /* a surface or the solid infill the project draws in rings (the other patterns are the engine's lines) */
    var own = function (key) { return ENGINE_SURFACES[raw(config, key)] || null; };
    if (own('internal_solid_infill_pattern')) over.solidPattern = own('internal_solid_infill_pattern');
    if (own('top_surface_pattern')) over.topPattern = own('top_surface_pattern');
    if (own('bottom_surface_pattern')) over.bottomPattern = own('bottom_surface_pattern');
    return { nozzleMm: nozzle, over: over };
  }

  // ===========================================================================
  // Features -> speed and acceleration
  // ===========================================================================

  function beadArea(w, h) { return h * (w - h) + Math.PI * h * h / 4; }

  var WALL = { 'Outer wall': 1, 'Inner wall': 1, 'Overhang wall': 1, 'Floating vertical shell': 1 };
  var SUPPORT = { 'Support': 1, 'Support interface': 1, 'Support transition': 1 };

  /**
   * The feature's configured speed and acceleration (mm/s, mm/s^2) on a layer,
   * before the volumetric limit and the layer-time slowdown.
   */
  /**
   * THE SCARF JOINT (Studio's scarf seam; docs/PRINT-PLANNER.md "Scarf joints"). The process's own keys when override_filament_scarf_seam_setting
   * is on, else the filament's: { type ('none' | 'external' (contours) | 'all' (contours and holes)), startH (mm, or { pct } of the layer),
   * gap (mm), length (mm), steps, entire, inner, conditional, angle (deg), circles }.
   */
  function scarfOf(config) {
    var over = num(config, 'override_filament_scarf_seam_setting', 0) === 1;
    var key = function (proc, fil) { return raw(config, over ? proc : fil); };
    var type = key('seam_slope_type', 'filament_scarf_seam_type');
    type = type === 'external' || type === 'all' ? type : 'none';
    var nozzle = num(config, 'nozzle_diameter', 0.4);
    var hRaw = key('seam_slope_start_height', 'filament_scarf_height') || '10%', hN = parseFloat(hRaw);
    var gRaw = key('seam_slope_gap', 'filament_scarf_gap') || '0', gN = parseFloat(gRaw);
    var len = parseFloat(key('seam_slope_min_length', 'filament_scarf_length'));
    return {
      type: type,
      startH: /%/.test(hRaw) ? { pct: (hN >= 0 ? hN : 10) / 100 } : (hN >= 0 ? hN : 0),
      gap: !(gN > 0) ? 0 : /%/.test(gRaw) ? gN / 100 * nozzle : gN,
      length: len > 0 ? len : 10,
      steps: Math.max(1, Math.round(num(config, 'seam_slope_steps', 10))),
      entire: num(config, 'seam_slope_entire_loop', 0) === 1,
      inner: num(config, 'seam_slope_inner_walls', 1) !== 0,
      conditional: num(config, 'seam_slope_conditional', 1) !== 0,
      angle: num(config, 'scarf_angle_threshold', 155),
      circles: num(config, 'apply_scarf_seam_on_circles', 1) !== 0
    };
  }

  /**
   * How many layers the cascade climbs over the wave at a time on this printer (the slicer's waveMaxClimb), from the owner's Step-back stairs,
   * 2026-12-24: the P1S marks from 10 levels at its back ("cap the cascade at 10"); the A1 mini clean to 18 on every side, its 20 blurred
   * ("push the limit up to 18 for the mini").
   */
  /* The toolhead's reach to the nozzle's LEFT, mm, where it has been measured (0: not - the profile's radius, the whole way round). The A1 mini's:
     26 - 27 to the outside of the fan housing by the owner's ruler, 2026-12-25; 30 with room to spare (35 for its first print). The P1S's, from below by the same ruler:
     about 19 on the left (33 on the right); 28 with room to spare. */
  function waveClearLeftOf(model) { return /A1 mini/i.test(String(model || '')) ? 30 : /P1S/i.test(String(model || '')) ? 28 : 0; }
  function waveMaxClimbOf(model) { return /A1 mini/i.test(String(model || '')) ? 18 : 10; }

  function featureSpeed(S, feature, first) {
    var sp = S.speed, ac = S.accel, v, a;
    switch (feature) {
      case 'Outer wall': v = sp.outer; a = ac.outer; break;
      case 'Inner wall': v = sp.inner; a = ac.inner; break;
      case 'Floating vertical shell': v = sp.inner; a = ac.inner; break;
      // The engine does not grade an overhang by how far it hangs; the 4/4
      // speed is the slowest and the safe one (Bambu's own 4/4 is 10 mm/s)
      case 'Overhang wall': v = sp.overhang[3] > 0 ? sp.overhang[3] : sp.outer; a = ac.outer; break;
      case 'Sparse infill': v = sp.sparse; a = ac.sparse; break;
      case 'Internal solid infill': v = sp.solid; a = ac.solid; break;
      case 'Top surface': v = sp.top; a = ac.top; break;
      case 'Bottom surface': v = sp.solid; a = ac.solid; break;
      case 'Bridge': v = sp.bridge; a = ac.bridge; break;
      case 'Ironing': v = sp.iron; a = ac.top; break;
      case 'Gap infill': v = sp.gap; a = ac.inner; break;
      case 'Support': v = sp.support; a = ac.support; break;
      // Bambu's transition layers print at the support speed (decision, see the docs)
      case 'Support transition': v = sp.support; a = ac.support; break;
      case 'Support interface': v = sp.interface; a = ac.interface; break;
      default: v = sp.inner; a = ac.inner;
    }
    if (first) {
      var infill = feature === 'Sparse infill' || feature === 'Internal solid infill' ||
                   feature === 'Bottom surface' || feature === 'Top surface' || feature === 'Gap infill';
      v = Math.min(v, infill ? sp.firstInfill : sp.first);
      a = ac.first;
    }
    return { v: v, a: a };
  }

  /**
   * What a path prints at: its width and bead height, and its area.
   * A BRIDGE IS BAMBU'S, BY ITS KIND (the owner's Studio slices, each with thick_bridges = 0: the A1 mini coupon, the P1S mouse, the CR-TPU
   * towers). Over open air (`free`, the slicer's path.free) it is a line of the layer's own height - Studio writes LAYER_HEIGHT 0.2 and a
   * LINE_WIDTH of 0.40 to 0.43 for it - unless the profile asks for thick bridges; over sparse infill it is the round strand of the
   * nozzle's diameter (Studio's 0.4 x 0.4, thick_internal_bridges) unless the profile turns that off. bridge_flow scales either. NSO laid
   * every bridge as the round strand: 1.6 times the plastic of Studio's over a gap, and for a filament held to a volumetric limit a slower one.
   */
  function beadOf(S, feature, width, h, free, ownBridgeFlow) {
    /* (a part's own bridge flow: Calibrate's bridge flow frames, opts.objectBridgeFlow) */
    if (feature === 'Bridge' && ownBridgeFlow > 0) S = Object.assign({}, S, { filament: Object.assign({}, S.filament, { bridgeFlow: ownBridgeFlow }) });
    /* ironing: a line the spacing wide, its plastic ironing_flow of the layer height over that width (Studio's) */
    if (feature === 'Ironing') return { w: width, h: h, area: S.ironFlow * h * width };
    if (feature === 'Bridge') {
      if (free ? S.filament.thickBridges : S.filament.thickInternalBridges) {
        var d = S.nozzleMm * Math.sqrt(S.filament.bridgeFlow);
        return { w: d, h: d, area: beadArea(d, d) };
      }
      var wb = width * S.filament.bridgeFlow;                 /* the line's own width, as much narrower as the bridge flow asks */
      return { w: wb, h: h, area: beadArea(width, h) * S.filament.bridgeFlow };
    }
    return { w: width, h: h, area: beadArea(width, h) };
  }

  // ===========================================================================
  // Time: a move is a trapezoid
  // ===========================================================================

  /** Seconds to cover `len` mm at `v` mm/s, starting and ending at rest, with
   *  acceleration `a` mm/s^2. */
  function moveSeconds(len, v, a) {
    if (!(len > 0)) return 0;
    if (!(v > 0)) return 0;
    if (!(a > 0)) return len / v;
    var ramp = v * v / a;                 // distance of the up-and-down ramps together
    return len >= ramp ? len / v + v / a : 2 * Math.sqrt(len / a);
  }

  /**
   * Seconds for a run of straight moves the machine takes without stopping:
   * [{ l: length, ux, uy: direction, v: speed cap, a: acceleration }].
   * The machine's own look-ahead, in the classic-jerk form: a corner is taken
   * at the speed that changes the velocity vector by no more than `jerk`
   * (jerk / |u1 - u2|, never above either move's speed), and the run starts
   * and ends at `jerk` (or the move's speed if lower); acceleration limits each
   * move's entry and exit both ways (backward then forward pass), and each move
   * is then a trapezoid - or a triangle when it is too short to reach its cap.
   */
  function runSeconds(segs, jerk) {
    var n = segs.length;
    if (!n) return 0;
    var j = new Array(n + 1), i;
    j[0] = Math.min(segs[0].v, jerk);
    j[n] = Math.min(segs[n - 1].v, jerk);
    for (i = 1; i < n; i++) {
      var p = segs[i - 1], q = segs[i];
      var du = Math.hypot(p.ux - q.ux, p.uy - q.uy);
      j[i] = Math.min(p.v, q.v, du > 1e-9 ? jerk / du : Infinity);
    }
    for (i = n - 1; i >= 0; i--) j[i] = Math.min(j[i], Math.sqrt(j[i + 1] * j[i + 1] + 2 * segs[i].a * segs[i].l));
    for (i = 0; i < n; i++) j[i + 1] = Math.min(j[i + 1], Math.sqrt(j[i] * j[i] + 2 * segs[i].a * segs[i].l));
    var t = 0;
    for (i = 0; i < n; i++) {
      var sg = segs[i], ve = j[i], vx = j[i + 1];
      var vp = Math.sqrt((2 * sg.a * sg.l + ve * ve + vx * vx) / 2);
      if (vp > sg.v) {
        t += (sg.v - ve) / sg.a + (sg.v - vx) / sg.a +
          (sg.l - (sg.v * sg.v - ve * ve) / (2 * sg.a) - (sg.v * sg.v - vx * vx) / (2 * sg.a)) / sg.v;
      } else {
        t += (vp - ve) / sg.a + (vp - vx) / sg.a;
      }
    }
    return t;
  }

  /** One path at speed `v`: the look-ahead over its own corners. */
  function itemSeconds(it, v, S) {
    for (var i = 0; i < it.segs.length; i++) { it.segs[i].v = v; it.segs[i].a = it.a; }
    return runSeconds(it.segs, S.jerk);
  }

  /** One straight travel. */
  function travelSeconds(d, v, a, S) {
    return d > 0 ? runSeconds([{ l: d, ux: 1, uy: 0, v: v, a: a }], S.jerk) : 0;
  }


  /**
   * The print's time, line by line, from the G-code the planner itself wrote
   * (and Studio's: the same function times both files - print:planner holds it
   * to Studio's own prediction on three of its slices). F, M204 and the moves
   * are read back; each run of XY moves goes through the look-ahead
   * (runSeconds), anything that stops the machine (a Z-only move, a retraction
   * on its own) ends the run. Arcs are cut to 0.3 mm chords.
   * @param {string[]} lines
   * @param {{jerk, zMax, accel}} o
   * @returns {{seconds, times}} times[i]: seconds from the first line to the end of line i's move
   */
  function estimateLines(lines, o) {
    o = o || {};
    var jerk = o.jerk || 9, zMax = o.zMax || 30;
    var F = 1000, A = o.accel || 6000, x = 0, y = 0, z = 0, t = 0;
    var times = new Float64Array(lines.length);
    var run = [], runLine = [];
    function flush() {
      if (!run.length) return;
      var segs = run, t0 = t;
      // the look-ahead over the run, with each move's end time kept
      var n = segs.length, j = new Array(n + 1), i;
      j[0] = Math.min(segs[0].v, jerk); j[n] = Math.min(segs[n - 1].v, jerk);
      for (i = 1; i < n; i++) {
        var p = segs[i - 1], q = segs[i], du = Math.hypot(p.ux - q.ux, p.uy - q.uy);
        j[i] = Math.min(p.v, q.v, du > 1e-9 ? jerk / du : Infinity);
      }
      for (i = n - 1; i >= 0; i--) j[i] = Math.min(j[i], Math.sqrt(j[i + 1] * j[i + 1] + 2 * segs[i].a * segs[i].l));
      for (i = 0; i < n; i++) j[i + 1] = Math.min(j[i + 1], Math.sqrt(j[i] * j[i] + 2 * segs[i].a * segs[i].l));
      for (i = 0; i < n; i++) {
        var sg = segs[i], ve = j[i], vx = j[i + 1], vp = Math.sqrt((2 * sg.a * sg.l + ve * ve + vx * vx) / 2);
        t += vp > sg.v
          ? (sg.v - ve) / sg.a + (sg.v - vx) / sg.a + (sg.l - (sg.v * sg.v - ve * ve) / (2 * sg.a) - (sg.v * sg.v - vx * vx) / (2 * sg.a)) / sg.v
          : (vp - ve) / sg.a + (vp - vx) / sg.a;
        times[runLine[i]] = t;
      }
      run = []; runLine = [];
      return t0;
    }
    for (var li = 0; li < lines.length; li++) {
      var s = lines[li], m;
      if (typeof s !== 'string') { times[li] = t; continue; }
      if (s.charCodeAt(0) === 77 && (m = /^M204 S(\d+)/.exec(s))) { A = +m[1]; times[li] = t; continue; }
      /* a dwell in ms (NSO's cool wait writes G4 P; Studio's own dwells are G4 S and stay uncounted, as its estimate leaves them) */
      if (s.charCodeAt(0) === 71 && (m = /^G4 P(\d+)/.exec(s))) { flush(); t += +m[1] / 1000; times[li] = t; continue; }
      if (!/^G[0123] /.test(s)) { times[li] = t; continue; }
      var w = {};
      s.replace(/([XYZEFIJP])(-?[\d.]+)/g, function (a, k, v) { w[k] = +v; return a; });
      if (w.F !== undefined) F = w.F;
      var v = Math.max(F / 60, 0.1), g = +s.charAt(1);
      var nx = w.X !== undefined ? w.X : x, ny = w.Y !== undefined ? w.Y : y, nz = w.Z !== undefined ? w.Z : z;
      var dxy = Math.hypot(nx - x, ny - y), dz = nz - z;
      if (g === 2 || g === 3) {
        var cx = x + (w.I || 0), cy = y + (w.J || 0), r = Math.hypot(w.I || 0, w.J || 0);
        var full = w.X === undefined && w.Y === undefined;
        var a0 = Math.atan2(y - cy, x - cx), a1 = full ? a0 : Math.atan2(ny - cy, nx - cx), sweep = a1 - a0;
        if (g === 2) { while (sweep >= 1e-9) sweep -= 2 * Math.PI; if (full) sweep = -2 * Math.PI; }
        else { while (sweep <= -1e-9) sweep += 2 * Math.PI; if (full) sweep = 2 * Math.PI; }
        var cn = Math.max(1, Math.ceil(Math.abs(sweep) * r / 0.3)), px = x, py = y;
        for (var k = 1; k <= cn; k++) {
          var ang = a0 + sweep * k / cn, qx = cx + r * Math.cos(ang), qy = cy + r * Math.sin(ang);
          var l2 = Math.hypot(qx - px, qy - py) + Math.abs(dz) / cn;
          if (l2 > 1e-9) { run.push({ l: l2, ux: (qx - px) / l2, uy: (qy - py) / l2, v: v, a: A }); runLine.push(li); }
          px = qx; py = qy;
        }
        x = nx; y = ny; z = nz;
        continue;
      }
      if (dxy < 1e-9 && Math.abs(dz) < 1e-9) {
        if (w.E !== undefined) { flush(); t += Math.abs(w.E) / v; }
        times[li] = t; continue;
      }
      if (dxy < 1e-9) { flush(); t += Math.abs(dz) / Math.min(v, zMax); z = nz; times[li] = t; continue; }
      var l = Math.hypot(dxy, dz);
      run.push({ l: l, ux: (nx - x) / l, uy: (ny - y) / l, v: v, a: A }); runLine.push(li);
      x = nx; y = ny; z = nz;
    }
    flush();
    return { seconds: t, times: times };
  }

  // ===========================================================================
  // Small geometry
  // ===========================================================================

  function fmt(v, d) {
    var s = (Math.abs(v) < 0.5 * Math.pow(10, -d) ? 0 : v).toFixed(d);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    // Bambu writes .5, not 0.5, and -.5, not -0.5
    return s.replace(/^(-?)0\./, '$1.');
  }
  /** A number as a comment or a tag writes it: 0.2, not .2. */
  function fc(v, d) {
    var s = (Math.abs(v) < 0.5 * Math.pow(10, -d) ? 0 : v).toFixed(d);
    return s.indexOf('.') >= 0 ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  }
  function fx(v) { return fmt(v, 3); }
  function fe(v) { return fmt(v, 5); }

  function dist(a, b) { return Math.hypot(b[0] - a[0], b[1] - a[1]); }

  function pathLength(pts) {
    var l = 0;
    for (var i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
    return l;
  }

  /** Even-odd point-in-rings (the engine's sectionPolys hold outers and holes). */
  function insideRings(rings, x, y) {
    var c = false;
    for (var r = 0; r < rings.length; r++) {
      var ring = rings[r];
      for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        var a = ring[i], b = ring[j];
        if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
      }
    }
    return c;
  }

  /** A straight travel that stays inside the layer's own section (sampled). */
  function travelInside(rings, p, q) {
    if (!rings || !rings.length) return false;
    var d = dist(p, q);
    var n = Math.max(2, Math.ceil(d / 0.5));
    for (var i = 0; i <= n; i++) {
      var t = i / n;
      if (!insideRings(rings, p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)) return false;
    }
    return true;
  }

  /** A path less its last `mm`. */
  function trimEnd(pts, mm) {
    var out = pts.slice(), left = mm;
    while (out.length > 1 && left > EPS) {
      var a = out[out.length - 2], b = out[out.length - 1], d = dist(a, b);
      if (d <= left + EPS) { out.pop(); left -= d; continue; }
      out[out.length - 1] = [b[0] + (a[0] - b[0]) * left / d, b[1] + (a[1] - b[1]) * left / d];
      left = 0;
    }
    return out;
  }
  /** A loop's wipe: from where it stopped, on over its start for `wipeMm` (Bambu's, past the seam). */
  function wipeForward(from, loop, wipeMm) {
    var out = [from], left = wipeMm, cur = from;
    for (var i = 0; i < loop.length && left > EPS; i++) {
      var b = loop[i], d = dist(cur, b);
      if (d <= EPS) continue;
      if (d <= left) { out.push(b); left -= d; cur = b; }
      else { out.push([cur[0] + (b[0] - cur[0]) * left / d, cur[1] + (b[1] - cur[1]) * left / d]); left = 0; }
    }
    return out;
  }

  /** The last `wipeMm` of a path walked backwards: the wipe. */
  /* oneStroke (a top surface): the wipe goes back along the last stroke only - not on round the zig-zag's turns, where it folded over the
     short strokes of a corner and left a curl on the face; the rest of the retraction is taken standing (the Gulf logo's letters, 2026-11-23) */
  /* THE WIPE STOPS AT A SHARP TURN (the owner, 2026-12-05: the first layers of every test's digits "scribble scratch", read as stringing -
     "deep wipes"). Back along a zigzag fill, 2 mm of wipe turned round over and over on the few tenths of a mm just laid, the nozzle at the
     layer's height and retracting: on a stamped tag's 1.05, wiped back across three legs of a zigzag and ending 0.4 mm from where it began.
     It now runs back only while the path runs on fairly straight - no turn sharper than WIPE_TURN_COS - and the rest of the retraction is
     made standing (flushRetract's tail) */
  var WIPE_TURN_COS = Math.cos(50 * Math.PI / 180);
  function wipePath(pts, wipeMm, oneStroke) {
    var out = [pts[pts.length - 1]];
    var left = oneStroke && pts.length > 1 ? Math.min(wipeMm, dist(pts[pts.length - 1], pts[pts.length - 2])) : wipeMm;
    var prevU = null;
    for (var i = pts.length - 1; i > 0 && left > EPS; i--) {
      var a = pts[i], b = pts[i - 1];
      var d = dist(a, b);
      if (d <= EPS) continue;
      var u = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
      if (prevU && u[0] * prevU[0] + u[1] * prevU[1] < WIPE_TURN_COS) break;
      prevU = u;
      if (d <= left) { out.push(b); left -= d; }
      else { out.push([a[0] + (b[0] - a[0]) * left / d, a[1] + (b[1] - a[1]) * left / d]); left = 0; }
    }
    return out;
  }

  // ===========================================================================
  // Scarf joints and speed smoothing (docs/PRINT-PLANNER.md "Scarf joints", "Smoothed speed changes")
  // ===========================================================================

  /** Cumulative lengths of a polyline. */
  function cumOf(pts) { var c = [0]; for (var i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i - 1], pts[i])); return c; }
  /** The point `d` along a polyline (cum its cumOf), clamped to its ends. */
  function pointAt(pts, cum, d) {
    if (d <= 0) return pts[0].slice();
    var n = pts.length;
    if (d >= cum[n - 1]) return pts[n - 1].slice();
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
    var seg = cum[hi] - cum[lo], u = seg > 0 ? (d - cum[lo]) / seg : 0;
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * u, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * u];
  }
  /** The polyline's stretch from d0 to d1 (d0 < d1, both within it), its own points between. */
  function stretch(pts, cum, d0, d1) {
    var out = [pointAt(pts, cum, d0)];
    for (var i = 1; i < pts.length - 1; i++) if (cum[i] > d0 + EPS && cum[i] < d1 - EPS) out.push(pts[i].slice());
    out.push(pointAt(pts, cum, d1));
    return out;
  }

  /**
   * A closed loop's sharpest corner, as the interior angle in degrees (180: no corner): the turn round each vertex taken ~r either side, so
   * a curve of many short edges is one gentle turn. And whether it is a circle: every vertex within 5 % of the mean distance from the middle.
   */
  function loopShape(ring, r) {
    var pts = ring.concat([ring[0]]), cum = cumOf(pts), total = cum[cum.length - 1], n = ring.length, worst = 0, cx = 0, cy = 0, i;
    var at = function (d) { d = ((d % total) + total) % total; return pointAt(pts, cum, d); };
    for (i = 0; i < n; i++) {
      var v = ring[i], bk = at(cum[i] - r), fw = at(cum[i] + r);
      var ux = v[0] - bk[0], uy = v[1] - bk[1], vx = fw[0] - v[0], vy = fw[1] - v[1];
      var th = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
      if (th > worst) worst = th;
      cx += v[0] / n; cy += v[1] / n;
    }
    var rs = ring.map(function (q) { return Math.hypot(q[0] - cx, q[1] - cy); }), rm = rs.reduce(function (a, b) { return a + b; }, 0) / n;
    var circle = n >= 8 && rm > 0 && rs.every(function (x) { return Math.abs(x - rm) <= 0.05 * rm; });
    return { minAngle: 180 - worst * 180 / Math.PI, circle: circle };
  }

  /**
   * Whether a closed wall gets the scarf joint (sc: scarfOf), and its path when it does - as Studio 02.09.02 lays it (the owner's Scarf Seam
   * Test, fixtures/print-planner/a1mini-0.4/studio-scarf-cylinder-hole.slim.gcode.3mf: docs/PRINT-PLANNER.md "Scarf joints"):
   *   1. the slope: from the seam the nozzle starts at the start height over the layer below and climbs straight to the layer's height over
   *      the scarf length - Z by the distance along it, every move ending a little higher; the loop's own points kept, and the slope cut into
   *      `steps` pieces at least. Each move lays the share of a full bead that the slope's height is where the move ends;
   *   2. the rest of the loop at the layer's height, full flow;
   *   3. over the slope again at the layer's height, each move laying the rest (1 less the slope's share where it ends), down to nothing -
   *      stopping the seam gap and the scarf gap short of the slope's end.
   * Every point of the slope gets one bead in all. Returns { pts, dz (each point's Z under the layer), ef (each move's share of the flow, by the
   * point it ends at), tail (the loop on from where it stops, for the wipe) } or null.
   */
  function scarfLoop(ring, feature, hole, h, w, sc, seamGapMm) {
    if (!sc || sc.type === 'none' || ring.length < 3) return null;
    if (feature !== 'Outer wall' && !(feature === 'Inner wall' && sc.inner)) return null;
    if (hole && sc.type !== 'all') return null;
    var startH = typeof sc.startH === 'object' ? sc.startH.pct * h : sc.startH;
    startH = Math.max(0, Math.min(h, startH));
    if (startH >= h - 1e-6) return null;
    var loopPts = ring.concat([ring[0]]), cum = cumOf(loopPts), total = cum[cum.length - 1];
    if (!(total > 4 * w)) return null;
    if (sc.conditional) {
      var shape = loopShape(ring, Math.min(Math.max(0.5, 2 * w), total / 6));
      if (!(shape.minAngle >= sc.angle || (sc.circles && shape.circle))) return null;
    }
    var L = sc.entire ? total : Math.min(sc.length, total), steps = sc.steps, s0 = startH / h, j, k;
    var share = function (d) { return s0 + (1 - s0) * Math.min(1, d / L); };   /* the slope's bead, a share of the layer's, d along it */
    var pts = [loopPts[0].slice()], dz = [(startH - h)], ef = [0];
    // 1. the slope: its points (the loop's own, and a cut every L / steps), Z and flow by where each move ends
    var along = [];
    for (k = 1; k < loopPts.length; k++) if (cum[k] < L - EPS) along.push(cum[k]);
    for (j = 1; j < steps; j++) along.push(L * j / steps);
    along.push(L);
    along.sort(function (u, v) { return u - v; });
    var last = 0;
    along.forEach(function (d) {
      if (d - last < 1e-4) return;
      pts.push(pointAt(loopPts, cum, d)); dz.push((share(d) - 1) * h); ef.push(share(d));
      last = d;
    });
    dz[dz.length - 1] = 0;
    // 2. the rest of the loop
    if (L < total - EPS) {
      var rest = stretch(loopPts, cum, L, total);
      for (k = 1; k < rest.length; k++) { pts.push(rest[k]); dz.push(0); ef.push(1); }
    }
    // 3. over the slope again, laying the rest, to the gaps
    var end = L - (seamGapMm || 0) - (sc.gap || 0);
    if (end > EPS) {
      last = 0;
      along.forEach(function (d) {
        if (d > end) d = end;
        if (d - last < 1e-4) return;
        pts.push(pointAt(loopPts, cum, d)); dz.push(0); ef.push(1 - share(d));
        last = d;
      });
    }
    var stopAt = end > EPS ? end : (L < total - EPS ? total : L), tail = [];
    for (k = 1; k < loopPts.length; k++) if (cum[k] > stopAt + EPS) tail.push(loopPts[k]);
    tail = tail.concat(loopPts.slice(1));
    return { pts: pts, dz: dz, ef: ef, tail: tail };
  }

  var SMOOTH_STEP_MM = 1;   /* the eased stretch is laid in pieces of at most this, each at its own speed */
  var SMOOTH_WALLS = { 'Outer wall': 1, 'Inner wall': 1, 'Overhang wall': 1 };
  /**
   * SMOOTHED SPEED CHANGES (Studio's smooth_speed_discontinuity_area, smooth_coefficient). Where one wall runs straight on into the next
   * (a loop cut by an overhang: wall, overhang wall, wall) at another speed, the faster one is eased to the slower's speed at the joint
   * instead of the speed dropping in one step: the speed changes by at most coef / 10 mm/s for every mm along the wall (80: 8 mm/s a mm -
   * 200 down to 10 mm/s over 24 mm; Studio: "the smaller the number, the longer the transition"). NSO's own rule: Studio's is not read off
   * its slices. Sets it.vCap (each point's speed cap, for the move ending there) on the faster item, inserting points so each piece is
   * SMOOTH_STEP_MM at most.
   */
  function smoothSpeeds(items, S) {
    if (!S.smooth || !S.smooth.on || !(S.smooth.coef > 0)) return;
    var k = S.smooth.coef / 10;
    for (var i = 1; i < items.length; i++) {
      var A = items[i - 1], B = items[i];
      if (A.obj !== B.obj || !SMOOTH_WALLS[A.feature] || !SMOOTH_WALLS[B.feature] || A.closed || B.closed) continue;
      if (dist(A.pts[A.pts.length - 1], B.pts[0]) > 0.05) continue;
      if (Math.abs(A.v - B.v) < 1) continue;
      if (A.v > B.v) ease(A, B.v, false); else ease(B, A.v, true);
    }
    function ease(it, vLow, atStart) {
      var pts = atStart ? it.pts : it.pts.slice().reverse(), cum = cumOf(pts), total = cum[cum.length - 1];
      var reach = Math.min(total, (it.v - vLow) / k);
      if (!(reach > EPS)) return;
      var out = [pts[0]], caps = [Infinity], prevD = 0;
      var pushTo = function (d, p) {
        var n = Math.max(1, Math.ceil((d - prevD) / SMOOTH_STEP_MM - 1e-9)), from = out[out.length - 1];
        for (var q = 1; q <= n; q++) {
          var u = q / n, mid = prevD + (d - prevD) * (q - 0.5) / n;
          out.push(q === n ? p : [from[0] + (p[0] - from[0]) * u, from[1] + (p[1] - from[1]) * u]);
          caps.push(mid < reach ? vLow + k * mid : Infinity);
        }
        prevD = d;
      };
      for (var m = 1; m < pts.length; m++) {
        if (cum[m - 1] < reach && cum[m] > reach) pushTo(reach, pointAt(pts, cum, reach));
        if (cum[m] <= reach + EPS) pushTo(cum[m], pts[m]);
        else { out.push(pts[m]); caps.push(Infinity); prevD = cum[m]; }
      }
      if (!atStart) {
        /* reversed back: a move's cap belongs to the point it ends at */
        out.reverse();
        var c2 = [Infinity];
        for (var r2 = caps.length - 1; r2 >= 1; r2--) c2.push(caps[r2]);
        caps = c2;
      }
      it.pts = out; it.vCap = caps;
      it.segs = [];
      for (var q2 = 1; q2 < out.length; q2++) {
        var sx = out[q2][0] - out[q2 - 1][0], sy = out[q2][1] - out[q2 - 1][1], sl = Math.hypot(sx, sy);
        if (sl > 1e-9) it.segs.push({ l: sl, ux: sx / sl, uy: sy / sl, v: 0, a: 0 });
      }
      it.len = pathLength(out);
    }
  }

  // ===========================================================================
  // Planning one layer
  // ===========================================================================

  /**
   * The layer's items in print order (object by object, the engine's path order
   * inside each), every one carrying what the emitter and the time model need.
   */
  function layerItems(res, li, S) {
    var plane = res.planes[li];
    var first = li === 0;
    var items = [];
    res.objects.forEach(function (ob, oi) {
      var L = ob.layers[li];
      if (!L || !L.paths.length) return;
      var rings = [];
      /* WHERE A TRAVEL NEED NOT RETRACT: Studio's (GCode::needs_retraction, reduce_infill_retraction) is a travel wholly inside the layer's
         sparse infill; every other travel of a part retracts and lifts - its tower slice retracts 371 of 377 times from an outer wall to
         solid infill. NSO took the whole section: a travel off the end of a wall that hung over an edge, across the solid, went at the
         layer's height, and the nozzle dragged the soft CR-TPU lip it had just laid (the owner, 2026-11-15, layer 41 of his tower level).
         A part's layer now carries its sparse region (sparsePolys); a support's travels keep its section, as Studio's keep its islands. */
      (L.sparsePolys ? L.sparsePolys : (L.sectionPolys || [])).forEach(function (p) { rings.push(p); });
      L.paths.forEach(function (p) {
        /* A SUPPORT RING WITH NO WIPE (CR-TPU since 2026-11-25): its seam is what the wipe forward used to seal - the owner's TPU trees split
           straight up their aligned seams, one-wall rings stopping 0.06 mm short layer after layer. The slicer now starts each ring further round
           each layer (supportSeamStagger); here such a ring also runs SUPPORT_RING_OVERLAP_MM past its own start instead of stopping short. */
        var ringNoWipe = p.closed && !S.retract.wipe && /^Support/.test(p.feature || '') && p.pts.length > 3;
        var ring = p.pts;
        var pts = p.closed && ring.length ? ring.concat([ring[0]]) : ring;
        if (pts.length < 2) return;
        if (ringNoWipe) {
          var a0 = ring[0], a1 = ring[1], dd = dist(a0, a1), ov = Math.min(SUPPORT_RING_OVERLAP_MM, dd);
          if (dd > EPS) pts = pts.concat([[a0[0] + (a1[0] - a0[0]) * ov / dd, a0[1] + (a1[1] - a0[1]) * ov / dd]]);
        }
        /* A LOOP ENDS AS BAMBU'S DOES (the owner's P1S prints: every trunk, then the 2x pillars and domes, split straight up the seam): a wall or a
           support ring (not a brim: Studio closes those) stops the seam gap short
           of its start and wipes on FORWARD over its own cooled start (loop) - the wipe back over the bead just laid, retracting, dragged the seam
           open on a 15 mm trunk ring */
        var loop = null;
        /* THE SCARF JOINT (scarfLoop): a wall loop that takes one is laid low-to-high over its seam and closed over it again - no seam gap;
           the wipe goes on round the loop from where it stops. Not on the first layer: there is no layer under it to start low over. */
        var scarf = p.closed && !first && !ringNoWipe && !p.spiral ? scarfLoop(ring, p.feature, !!p.hole, L.h || plane.h, p.width, S.scarf, S.retract.seamGapMm) : null;
        if (scarf) { pts = scarf.pts; loop = scarf.tail; }
        else if (p.closed && p.feature !== 'Brim' && S.retract.seamGapMm > 0 && !ringNoWipe && !p.spiral) {
          var full = pathLength(pts);
          if (full > 4 * S.retract.seamGapMm) { loop = pts; pts = trimEnd(pts, S.retract.seamGapMm); }
        }
        var bead = beadOf(S, p.feature, p.width, L.h || plane.h, !!p.free, S.objBridgeFlow ? S.objBridgeFlow[oi] : null);
        /* a free strand of a given size (the slicer's path.strandArea: a separator's feet) */
        if (p.strandArea > 0) bead = { w: bead.w, h: bead.h, area: p.strandArea };
        var fs = featureSpeed(S, p.feature, first);
        /* IRONING at its part's own flow and speed (the slicer's path.ironFlow, path.ironSpeed: Calibrate's ironing tiles) */
        if (p.feature === 'Ironing') {
          if (p.ironFlow >= 0 && p.ironFlow !== null) bead = { w: bead.w, h: bead.h, area: p.ironFlow * bead.h * bead.w };
          if (p.ironSpeed > 0) fs = { v: p.ironSpeed, a: fs.a };
        }
        /* A WAVE (the slicer's path.wave): its own strand - so many mm^3 a mm, its width the round strand that is - and its own speed */
        if (p.wave) {
          if (p.waveArea > 0) bead = { w: Math.max(bead.w, 2 * Math.sqrt(p.waveArea / Math.PI)), h: bead.h, area: p.waveArea };
          if (p.waveSpeed > 0) fs = { v: p.waveSpeed, a: fs.a };
          if (p.waveAccel > 0 || S.speed.waveAccel > 0) fs = { v: fs.v, a: p.waveAccel > 0 ? p.waveAccel : S.speed.waveAccel };   /* the path's own (a part's setting), else the plate's */
        }
        /* a small wall loop (S.speed.smallPerim): the digits on a tag, a pin - slower, as Studio does when its threshold is set (the owner,
           2026-12-05: the tags' digits "still a little sloppy", laid at the walls' full speed) */
        /* ...an object's own (S.objSmallPerim: Calibrate's small perimeters swatches, each its speed) over the plate's */
        var spo = S.objSmallPerim && S.objSmallPerim[oi] ? S.objSmallPerim[oi] : null, spR = spo ? spo.r : S.speed.smallPerimR, spS = spo ? spo.speed : S.speed.smallPerim;
        if (p.closed && spR > 0 && (p.feature === 'Outer wall' || p.feature === 'Inner wall' || p.feature === 'Overhang wall') &&
            pathLength(p.pts) <= 2 * Math.PI * spR) {
          var spv = /%$/.test(spS) ? fs.v * parseFloat(spS) / 100 : parseFloat(spS);
          if (spv > 0) fs = { v: Math.min(fs.v, spv), a: fs.a };
        }
        /* ...and a wave floor's (path.floorSpeed): never faster than that */
        if (p.floorSpeed > 0) fs = { v: Math.min(fs.v, p.floorSpeed), a: fs.a };
        /* a hanging wall that spans (the slicer's path.span) is a bridge: the bridge's speed, and no slowing for the layer's time */
        var spans = p.feature === 'Overhang wall' && !!p.span && !first;
        if (spans) fs = { v: S.speed.hang != null ? S.speed.hang : S.speed.bridge, a: S.accel.bridge };
        var vCap = S.filament.maxVolumetric > 0 ? S.filament.maxVolumetric / bead.area : Infinity;
        var v = Math.min(fs.v, vCap);
        var segs = [];
        for (var q = 1; q < pts.length; q++) {
          var sx = pts[q][0] - pts[q - 1][0], sy = pts[q][1] - pts[q - 1][1], sl = Math.hypot(sx, sy);
          if (sl > 1e-9) segs.push({ l: sl, ux: sx / sl, uy: sy / sl, v: 0, a: 0 });
        }
        var item = {
          obj: oi, slot: p.slot != null ? p.slot : (L.slot || 0), feature: p.feature, glide: !!p.glide, thin: !!p.thinWall, keep: p.feature === 'Bridge' || spans || !!p.wave, strand: !!p.wave || !!p.noWipe, dry: !!p.stepDip, wipeBack: !!p.wipeBack, coast: !!p.waveCoast, pts: pts,
          wave: !!p.wave || p.floorFan >= 0, waveFan: p.wave && p.waveFan >= 0 ? p.waveFan : p.floorFan >= 0 ? p.floorFan : null, closed: !!p.closed, loop: loop, segs: segs,
          /* Studio's role_base_wipe_speed: the wipe at the line's own speed; off, at wipe_speed */
          bead: bead, vFeature: fs.v, vWipe: S.retract.wipeRoleBased === false ? S.retract.wipeSpeed : v, v: v, a: fs.a, len: pathLength(pts), rings: rings, section: L.sectionPolys
        };
        if (scarf) { item.dz = scarf.dz; item.ef = scarf.ef; }
        /* A SPIRAL VASE LOOP (the slicer's path.spiral): the whole loop climbs, Z by the distance along it, from the layer below's height at its
           start to this layer's at its end - where the next layer's loop starts. The first (path.spiralFirst) starts on the flat bottom: its
           plastic grows from nothing to a full bead with the gap under it. No seam gap, no scarf: there is no seam. */
        if (p.spiral) {
          var hS = L.h || plane.h, cumS = cumOf(pts), totS = cumS[cumS.length - 1];
          if (totS > 0) {
            item.dz = cumS.map(function (d) { return (d / totS - 1) * hS; });
            if (p.spiralFirst) item.ef = cumS.map(function (d) { return d / totS; });
            item.spiral = true;
          }
        }
        /* A CURVED LINE (the slicer's nonplanar layers: path.zs, each point's own height): its heights against the layer's (its highest point), and
           no faster than the Z axis keeps up with - S.np.zFrac of machine_max_speed_z over the line's steepest step - nor than S.np.speed */
        if (p.zs && p.zs.length === pts.length) {
          var steepest = 0;
          item.dz = p.zs.map(function (z) { return z - plane.printZ; });
          for (var qz = 1; qz < pts.length; qz++) { var dl = dist(pts[qz - 1], pts[qz]); if (dl > 1e-6) steepest = Math.max(steepest, Math.abs(p.zs[qz] - p.zs[qz - 1]) / dl); }
          var npV = S.np.speed > 0 ? S.np.speed : Infinity;
          if (steepest > 1e-6) npV = Math.min(npV, S.np.zMax * S.np.zFrac / steepest);
          if (npV < item.v) { item.v = npV; item.vWipe = Math.min(item.vWipe, npV); }
          item.np = true; item.npSteep = steepest;
          if (p.ef && p.ef.length === pts.length) item.ef = p.ef;     /* the first curved layer's plastic by its gap to the flat layers */
        }
        /* A WAVE TIED ABOVE (the slicer's path.waveLift, o.waveTie): the bead a layer up, over the joint of two fronts - the whole line at that height */
        if (p.waveLift > 0 && !item.np) { item.lift = p.waveLift; item.dz = pts.map(function () { return p.waveLift; }); }
        if (p.waveBuild) { item.build = true; item.later = !!p.waveLater; }                 /* a strip of a layer above, built with the wave (the slicer's waveBuildUp) */
        items.push(item);
      });
    });
    smoothSpeeds(items, S);
    return items;
  }

  /** Travel from the end of item k-1 to the start of item k: whether it
   *  retracts, hops, and how far. Fills `it.travel`. */
  var WAVE_STEP_OFF_MM = 1;  // a climb to a tie: on past the strand's end, off the part, before going up
  var BUILD_SPARSE_STEP_MM = 1;   // built above as it goes: sparse infill steps unretracted only this far - past it the step crosses an open cell and strings (the owner, 2026-12-20)
  var WAVE_UP_MM = 6;            // built above as it goes: from a wave front's end up onto the first strip this near behind it, unretracted
  var BUILD_CLIMB_MM = 0.45;      // built above as it goes: a step up to the next layer of the strip (under this much) a few mm on is unretracted
  var WAVE_PRIME_IN_MM = 2, WAVE_PRIME_NEAR_MM = 1.5, WAVE_PRIME_STEP_V = 20;   // back to the wave from a built strip: down on the last front this far in from its end (if it ends this near the new front's start), then out at this speed
  var WAVE_STEP_MM = 4;      // wave strands this close step to the next unretracted (planTravels)
  function planTravels(items, S, from, retractAtEnd) {
    var pos = from;
    items.forEach(function (it, k) {
      var start = it.pts[0];
      var prev = k ? items[k - 1] : null;
      var d = pos ? dist(pos, start) : 0;
      var sameObj = prev && prev.obj === it.obj;
      var retract;
      if (!pos) retract = false;
      else if (prev && !sameObj) retract = true;            // from one object to another: always
      else if (d < S.retract.minTravel - EPS) retract = false;
      else if (sameObj && travelInside(it.rings, pos, start)) retract = false;
      else if (sameObj && it.glide) retract = false;   /* run to run inside one fill piece (the slicer's path.glide: a top run, a monotonic line, a gap woven in) */
      else retract = true;
      /* (wave strand to wave strand a few mm apart - a front, the tie's climb over it, down to the next front: never a hop - the owner,
         2026-12-18: a retract, a hop and a blob at the start of every front. The drop
         from the tie back down to the next front, out at the free edge, is retracted however short - unretracted it drew a hair off the tie's
         end across the air at every front, all along that edge: the owner's first tied print, 2026-12-19) */
      /* (NOT to or from what is built above as it goes: with a floor fan set its floor lines count as wave strands, and the step from a front's
         end to the strip behind it went 0.2 mm over the fronts just laid, 3 mm back across them, the nozzle barely retracted - the owner's 60 mm
         lip, 2026-12-20: glossy flattened wedges in from the edge, every 9 mm, where three or four climbs in a row left from that edge) */
      var waveStep = sameObj && it.wave && prev && prev.wave && d < WAVE_STEP_MM && !it.build && !prev.build;
      /* ...and the climb too (the owner, 2026-12-19, 0.35 / 0.15 with the floor's perimeter: "It oozes out just before it jumps, and wipes right
         there as it's laying the upper step" - the back edge only, the front where it drops crisp): every change of height between strands is
         retracted - off the front, up, over, pushed back at the tie's start; strand to strand at one height steps on as before */
      if (waveStep) retract = (prev.lift > 0 ? prev.lift : 0) !== (it.lift > 0 ? it.lift : 0);
      /* ...and to or from a strip built above with the wave (item.build): every change of height retracted, the same way */
      /* (NOT strip piece to strip piece a step UP, a few mm on - the wall piece at the lip's side edge, then the layer over it: the owner's
         30 mm lip at 0.8 mm retraction, 2026-12-21, "a little loose on the under side along the edges" and hairs down both sides - 244 wall
         strokes of 1.6 - 3.2 mm, 0.07 - 0.1 mm of filament each, every one between a full retraction and a hop either side: starved. The
         nozzle goes up first, then over - on to what the strip has just laid) */
      var liftP = prev && prev.lift > 0 ? prev.lift : 0, liftI = it.lift > 0 ? it.lift : 0;
      /* (sparse infill line to sparse infill line only BUILD_SPARSE_STEP_MM: that step crosses an open cell. To or from the wall beside it, not;
         nor in a later phase of the cascade: rib to rib on whole layers, inside the walls, as any layer's infill) */
      var buildNear = d < (it.feature === 'Sparse infill' && prev && prev.feature === 'Sparse infill' && !(it.later && prev.later) ? BUILD_SPARSE_STEP_MM : WAVE_STEP_MM);
      var buildClimb = sameObj && prev && it.build && prev.build && liftI > liftP && liftI - liftP < BUILD_CLIMB_MM && buildNear;
      /* ...AND FROM THE WAVE UP ONTO THE FIRST STRIP BEHIND IT, the same bare step: one layer up and a few mm back along the edge just laid
         (the owner, 2026-12-21: "the hops dropping little turds along the wave ... from when it goes wave to hilbert, just behind the lip" -
         at every stop a retraction at the front's end, a hop, and the filament pushed back on the lip's edge 4 mm behind) */
      var waveUp = sameObj && prev && it.build && !prev.build && prev.wave && !(liftP > 0) && liftI > 0 && liftI < BUILD_CLIMB_MM && d < WAVE_UP_MM;
      if (buildClimb || waveUp) retract = false;
      else if (sameObj && prev && (it.build || prev.build) && liftP !== liftI) retract = true;
      /* ...and strip piece to strip piece at one height, a few mm apart - the next block of a Hilbert curve, the next line of the infill, the
         wall beside the fill: a bare step, as wave strand to wave strand (the owner's first built print, 2026-12-20: "it seems off with
         retraction ... jumping around laying globs" - 5337 retractions and hops in the one layer). Sparse infill to sparse infill further:
         what oozes is inside the part. */
      else if (sameObj && prev && it.build && prev.build && buildNear) retract = false;
      /* CURVED LINE TO CURVED LINE, LIFTED: retracted, however short the hop (the owner's P1S dome, 2026-12-05: threads slipping out along the
         edge, never covered). Near the rim the top's lines are short arches with both ends at the rim, and the 1.3 mm hop between them was under
         the minimum travel: the head lifted, slowly, under pressure, and drew a thread up off every line's end. A step (NP_STEP_MM) stays as it was */
      if (it.np && prev && prev.np && sameObj && d > NP_STEP_MM) retract = true;
      it.travel = { from: pos, d: d, retract: retract, hop: retract && S.retract.hop > 0 && !waveStep, waveUp: !retract && !!waveUp };
      if (prev) prev.retractAfter = retract;
      pos = it.pts[it.pts.length - 1];
    });
    if (items.length) items[items.length - 1].retractAfter = retractAtEnd;
    return pos;
  }

  /** Seconds the layer takes with every extrusion capped at `cap` mm/s
   *  (uniform_cooling), or scaled by `cap` (quality_first, cap < 1). */
  function layerSecondsOf(items, S, mode, cap) {
    var t = 0;
    var minV = S.cooling.slow_down_min_speed;
    for (var k = 0; k < items.length; k++) {
      var it = items[k];
      var v = it.v;
      if (cap != null) {
        if (it.keep) v = it.v;                                 // a bridge keeps its speed (and a wall that spans as one)
        else if (mode === 'quality_first') v = Math.max(Math.min(minV, it.v), it.v * cap);
        else v = Math.min(it.v, Math.max(cap, Math.min(minV, it.v)));
      }
      t += itemSeconds(it, v, S);
      if (it.travel.d > 0) t += travelSeconds(it.travel.d, S.speed.travel, S.accel.travel, S);
      if (it.travel.retract) t += 2 * S.retract.length / S.retract.speed;
    }
    return t;
  }

  /**
   * Layer cooling. Returns { seconds, cap, mode }: the layer's time before any
   * slowdown, and the speed (uniform) or factor (quality_first) that brings it
   * to slow_down_layer_time, or null when it needs none.
   */
  var layerSeconds = layerSecondsOf;
  function coolLayer(items, S, first, extraSeconds, rampCap) {
    var c = S.cooling, ex = extraSeconds || 0;
    /* a filament change on the layer counts towards its time, as Studio's cooling buffer counts the whole layer's G-code: the owner's
       3-colour pyramid's change layers print at full speed where the layers beside them slow down */
    var layerSeconds = function (it, S0, logic, cap) { return layerSecondsOf(it, S0, logic, cap) + ex; };
    var t0 = layerSeconds(items, S, c.cooling_slowdown_logic, null);
    var out = { seconds: t0, cap: null, mode: c.cooling_slowdown_logic };
    if (first || !c.slow_down_for_layer_cooling || !items.length) return out;
    var quality = c.cooling_slowdown_logic === 'quality_first';
    var lo = quality ? 0 : c.slow_down_min_speed, hi = quality ? 1 : Math.max.apply(null, items.map(function (i) { return i.v; }));
    /* SPEED RAMP (rampCap, the speed - or quality_first's factor - its neighbours allow it): never faster than that, never under the floor */
    var floor = lo, top = hi;   /* (the search below moves lo and hi) */
    var ramp = function (o) {
      if (rampCap != null && rampCap < (o.cap != null ? o.cap : top)) { o.cap = Math.max(floor, rampCap); o.ramped = true; }
      return o;
    };
    if (!(t0 < c.slow_down_layer_time)) return ramp(out);
    // the layer at its slowest allowed: if even that is too fast, that is the cap
    if (layerSeconds(items, S, c.cooling_slowdown_logic, lo) <= c.slow_down_layer_time) { out.cap = lo; return out; }
    for (var n = 0; n < 40; n++) {
      var mid = (lo + hi) / 2;
      if (layerSeconds(items, S, c.cooling_slowdown_logic, mid) > c.slow_down_layer_time) lo = mid; else hi = mid;
    }
    out.cap = hi;
    return ramp(out);
  }

  /** The part-cooling fan for a layer, 0-255 (Bambu: between fan_min_speed at
   *  fan_cooling_layer_time and fan_max_speed at slow_down_layer_time). */
  function fanFor(S, layerIndex, layerSeconds0) {
    var c = S.cooling;
    if (layerIndex < S.fan.closeFirst) return Math.round((S.fan.firstPct || 0) * 255) / 100;
    var lo = c.fan_min_speed, hi = c.fan_max_speed;
    var t = layerSeconds0;
    var pct;
    if (t >= c.fan_cooling_layer_time) pct = lo;
    else if (t <= c.slow_down_layer_time) pct = hi;
    else pct = lo + (hi - lo) * (c.fan_cooling_layer_time - t) / (c.fan_cooling_layer_time - c.slow_down_layer_time);
    return Math.round(pct * 255) / 100;
  }

  // ===========================================================================
  // The frozen blocks
  // ===========================================================================

  /** A number as the template writes it: 17, not 17.0000. */
  function tnum(v) { return String(+(+v).toFixed(4)); }
  /** A computed feed rate as Studio writes it: six significant digits (299.339, 6033.27, 720). */
  function gnum(v) { return String(+(+v).toPrecision(6)); }

  /* ===================== Studio's G-code templates (the filament change) =====================
     STUDIO'S PLACEHOLDER LANGUAGE, the part its printer templates use: [name] and {expression} put a value in,
     {if e} {elsif e} {else} {endif} keep or drop the text between them - newlines and all, which is how Studio's
     output keeps its blank lines. An expression has numbers, "strings", names, name[index], + - * / %, comparisons,
     && || ! and brackets. A number is written as C++'s ostream writes a double (six significant digits); a whole
     one without a point. A name the values do not hold is an error, not a blank: a template this does not know
     must not print. (Studio: src/libslic3r/PlaceholderParser.cpp.) */
  function studioNumber(v) {
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'string') return v;
    if (!isFinite(v)) return String(v);
    if (Number.isInteger(v)) return String(v);
    var g = +v.toPrecision(6);
    return String(g);
  }
  function studioExpr(src, vars) {
    var toks = [], re = /\s*(?:(\d+\.\d*|\.\d+|\d+)|("(?:[^"\\]|\\.)*")|([A-Za-z_][A-Za-z0-9_]*)|(==|!=|>=|<=|&&|\|\||[-+*\/%()<>!\[\]]))/y, m;
    re.lastIndex = 0;
    while (re.lastIndex < src.length) {
      var at = re.lastIndex;
      m = re.exec(src);
      if (!m) { if (/^\s*$/.test(src.slice(at))) break; throw new Error('template: cannot read "' + src + '" at ' + at); }
      if (m[1] != null) toks.push({ n: +m[1] });
      else if (m[2] != null) toks.push({ s: m[2].slice(1, -1).replace(/\\(.)/g, '$1') });
      else if (m[3] != null) toks.push({ id: m[3] });
      else toks.push({ op: m[4] });
    }
    var i = 0;
    function peek(o) { return toks[i] && toks[i].op === o; }
    function eat(o) { if (!peek(o)) throw new Error('template: expected ' + o + ' in "' + src + '"'); i++; }
    function val(name) {
      if (name === 'true') return true;
      if (name === 'false') return false;
      if (!Object.prototype.hasOwnProperty.call(vars, name)) throw new Error('template: no value for ' + name);
      return vars[name];
    }
    function primary() {
      var t = toks[i++];
      if (!t) throw new Error('template: "' + src + '" ends early');
      if (t.n != null) return t.n;
      if (t.s != null) return t.s;
      if (t.op === '(') { var v = or(); eat(')'); return v; }
      if (t.op === '-') return -unary();
      if (t.op === '!') return !truth(unary());
      if (t.id) {
        if (t.id === 'and' || t.id === 'or' || t.id === 'not') throw new Error('template: word operators are not read');
        var v2 = val(t.id);
        if (peek('[')) {
          eat('['); var k = or(); eat(']');
          if (!Array.isArray(v2)) throw new Error('template: ' + t.id + ' is not a list');
          k = Math.trunc(+k);
          return v2[k >= 0 && k < v2.length ? k : 0];
        }
        if (Array.isArray(v2)) return v2[0];
        return v2;
      }
      throw new Error('template: unexpected ' + (t.op || '') + ' in "' + src + '"');
    }
    function unary() { return primary(); }
    function truth(v) { return typeof v === 'string' ? v.length > 0 : !!v; }
    function mul() {
      var v = unary();
      for (;;) {
        if (peek('*')) { i++; v = v * unary(); }
        else if (peek('/')) { i++; v = v / unary(); }
        else if (peek('%')) { i++; v = v % unary(); }
        else return v;
      }
    }
    function add() {
      var v = mul();
      for (;;) {
        if (peek('+')) { i++; var r = mul(); v = (typeof v === 'string' || typeof r === 'string') ? String(v) + String(r) : v + r; }
        else if (peek('-')) { i++; v = v - mul(); }
        else return v;
      }
    }
    function rel() {
      var v = add();
      for (;;) {
        if (peek('<')) { i++; v = v < add(); } else if (peek('>')) { i++; v = v > add(); }
        else if (peek('<=')) { i++; v = v <= add(); } else if (peek('>=')) { i++; v = v >= add(); }
        else return v;
      }
    }
    function eq() {
      var v = rel();
      for (;;) {
        if (peek('==')) { i++; var a = rel(); v = typeof v === 'string' || typeof a === 'string' ? String(v) === String(a) : v == a; }   // eslint-disable-line eqeqeq
        else if (peek('!=')) { i++; var b = rel(); v = typeof v === 'string' || typeof b === 'string' ? String(v) !== String(b) : v != b; }   // eslint-disable-line eqeqeq
        else return v;
      }
    }
    function and() { var v = eq(); while (peek('&&')) { i++; var r = eq(); v = truth(v) && truth(r); } return v; }
    function or() { var v = and(); while (peek('||')) { i++; var r = and(); v = truth(v) || truth(r); } return v; }
    var out = or();
    if (i < toks.length) throw new Error('template: "' + src + '" has more after it');
    return { v: out, truth: truth(out) };
  }
  /** A Studio template's text with `vars` put in (the language above): the text, newlines as Studio leaves them. */
  function studioTemplate(text, vars) {
    var out = '', stack = [], live = function () { return stack.every(function (f) { return f.on; }); };
    var i = 0, n = text.length;
    while (i < n) {
      var c = text.charAt(i);
      if (c === '{') {
        var j = text.indexOf('}', i);
        if (j < 0) throw new Error('template: an unclosed {');
        var body = text.slice(i + 1, j).trim();
        var mIf = /^if\s+([\s\S]*)$/.exec(body), mEl = /^elsif\s*([\s\S]*)$/.exec(body);
        if (mIf) {
          var parentLive = live();
          var on = parentLive && studioExpr(mIf[1], vars).truth;
          stack.push({ on: on, done: on, parent: parentLive });
        } else if (mEl) {
          var top = stack[stack.length - 1];
          if (!top) throw new Error('template: elsif without if');
          if (top.done || !top.parent) top.on = false;
          else { top.on = studioExpr(mEl[1], vars).truth; top.done = top.on; }
        } else if (body === 'else') {
          var t2 = stack[stack.length - 1];
          if (!t2) throw new Error('template: else without if');
          t2.on = t2.parent && !t2.done; t2.done = true;
        } else if (body === 'endif') {
          if (!stack.pop()) throw new Error('template: endif without if');
        } else if (live()) {
          out += studioNumber(studioExpr(body, vars).v);
        }
        i = j + 1;
        continue;
      }
      if (c === '[') {
        /* [list[index]]: one entry of a list, the index a variable (the A1 mini's change block: M109 S[flush_temperatures[next_extruder]]) */
        var ma2 = /^\[([A-Za-z_][A-Za-z0-9_]*)\[([A-Za-z_][A-Za-z0-9_]*)\]\]/.exec(text.slice(i, i + 160));
        if (ma2) {
          if (live()) {
            if (!Object.prototype.hasOwnProperty.call(vars, ma2[1])) throw new Error('template: no value for ' + ma2[1]);
            if (!Object.prototype.hasOwnProperty.call(vars, ma2[2])) throw new Error('template: no value for ' + ma2[2]);
            var la = vars[ma2[1]], ia = vars[ma2[2]];
            out += studioNumber(Array.isArray(la) ? la[Array.isArray(ia) ? ia[0] : ia] : la);
          }
          i += ma2[0].length;
          continue;
        }
        var mv = /^\[([A-Za-z_][A-Za-z0-9_]*)\]/.exec(text.slice(i, i + 80));
        if (mv) {
          if (live()) {
            if (!Object.prototype.hasOwnProperty.call(vars, mv[1])) throw new Error('template: no value for ' + mv[1]);
            var vv = vars[mv[1]];
            out += studioNumber(Array.isArray(vv) ? vv[0] : vv);
          }
          i += mv[0].length;
          continue;
        }
      }
      if (live()) out += c;
      i++;
    }
    if (stack.length) throw new Error('template: an {if} is not closed');
    return out;
  }
  /** The template's extruder_offset as {x, y} mm ('0x2' on the P1S). */
  function extruderOffset(config) {
    var v = config && config.extruder_offset;
    if (Array.isArray(v)) v = v[0];
    var m = /^\s*(-?[\d.]+)\s*x\s*(-?[\d.]+)/.exec(String(v == null ? '' : v));
    return m ? { x: +m[1], y: +m[2] } : { x: 0, y: 0 };
  }

  /**
   * MULTI-COLOUR: what a filament change needs from the template's project settings (docs/MULTICOLOR.md). The values are Studio's own
   * (GCode.cpp set_extruder, 02.09): the purge volume from flush_volumes_matrix (row: the old slot, column: the new) times flush_multiplier,
   * less grab_length's worth, as filament length, in at most 4 equal parts of about 135 mm^3; a filament's own setting over the printer's
   * where it has one ('nil' is none); a per-filament list may hold two entries a filament (its two extruder variants: the standard nozzle's
   * first). Returns { initial, block(), endLines(), startLines(), temp(), toolchangeLength(), count } or { error }.
   */
  function multiColour(config, res, Pr, S) {
    var list = function (k) { var v = config[k]; return Array.isArray(v) ? v : v == null ? [] : String(v).split(/[;,]/); };
    var n = Math.max(list('filament_colour').length, list('filament_type').length);
    if (!config.change_filament_gcode) return { error: 'this printer template has no filament change G-code (change_filament_gcode), so it cannot change colour' };
    var per = function (k, slot) { var l = list(k); return l.length === n ? l[slot] : l.length === 2 * n ? l[2 * slot] : l[0]; };
    var eff = function (fk, mk, slot) { var v = per(fk, slot); return v != null && v !== 'nil' && v !== '' ? v : list(mk)[0]; };
    var maxSlot = -1, first = -1, firstPlane = Infinity;
    res.objects.forEach(function (ob) {
      ob.layers.forEach(function (L, li) {
        if (!L || !L.paths || !L.paths.length) return;
        L.paths.forEach(function (pa) {
          var sl = pa.slot != null ? pa.slot : (L.slot || 0);
          if (sl > maxSlot) maxSlot = sl;
          if (li < firstPlane || (li === firstPlane && sl < first)) { firstPlane = li; first = sl; }
        });
      });
    });
    if (maxSlot >= n) return { error: 'a part prints with filament ' + (maxSlot + 1) + ', but the project has ' + n + ' filament' + (n === 1 ? '' : 's') };
    var slots = []; for (var q = 0; q < n; q++) slots.push(q);
    var num = function (v) { return +v; };
    var matrix = list('flush_volumes_matrix').map(num), mult = num(list('flush_multiplier')[0] || 1), grab = num(list('grab_length')[0] || 0);
    var areaOf = function (slot) { var d = num(per('filament_diameter', slot) || 1.75); return Math.fround(Math.PI / 4 * d * d); };
    var plateKey = { 'Cool Plate': 'cool_plate_temp', 'Engineering Plate': 'eng_plate_temp', 'High Temp Plate': 'hot_plate_temp',
                     'Textured PEI Plate': 'textured_plate_temp', 'Supertack Plate': 'supertack_plate_temp' }[String(Array.isArray(config.curr_bed_type) ? config.curr_bed_type[0] : config.curr_bed_type)] || 'textured_plate_temp';
    var base = {
      filament_type: slots.map(function (q) { return per('filament_type', q); }),
      long_retractions_when_cut: slots.map(function (q) { return num(eff('filament_long_retractions_when_cut', 'long_retractions_when_cut', q)); }),
      retraction_distances_when_cut: slots.map(function (q) { return num(eff('filament_retraction_distances_when_cut', 'retraction_distances_when_cut', q)); }),
      flush_volumetric_speeds: slots.map(function (q) { return num(per('filament_flush_volumetric_speed', q)) || num(per('filament_max_volumetric_speed', q)); }),
      flush_temperatures: slots.map(function (q) { return num(per('filament_flush_temp', q)) || num(list('nozzle_temperature_range_high')[q] != null ? list('nozzle_temperature_range_high')[q] : per('nozzle_temperature_range_high', q)); }),
      initial_layer_print_height: num(list('initial_layer_print_height')[0]),
      initial_layer_acceleration: num(list('initial_layer_acceleration')[0]),
      default_acceleration: num(list('default_acceleration')[0]),
      x_after_toolchange: 0, y_after_toolchange: 0, z_after_toolchange: 0,
      /* the A1 mini's change block reads these two as well (its M620.10 ... H, its M9833 F) */
      nozzle_diameter: S.nozzleMm, outer_wall_volumetric_speed: S.filament.outerWallVolumetric
    };
    var tp = travelPoints(config, res);
    base.travel_point_1_x = tp[0][0]; base.travel_point_1_y = tp[0][1];
    base.travel_point_2_x = tp[1][0]; base.travel_point_2_y = tp[1][1];
    base.travel_point_3_x = tp[2][0]; base.travel_point_3_y = tp[2][1];
    var tempOf = function (slot, firstLayer) { return num(per(firstLayer ? 'nozzle_temperature_initial_layer' : 'nozzle_temperature', slot)); };
    var tcLen = function (slot) { return num(eff('filament_retract_length_toolchange', 'retract_length_toolchange', slot)); };
    var M = {
      n: n, initial: first < 0 ? 0 : first, count: 0, changes: [], types: base.filament_type,
      flushMatrix: slots.map(function (a) { return slots.map(function (b) { return num(matrix[a * n + b] || 0) * mult; }); }),
      temp: tempOf, toolchangeLength: tcLen,
      /** the old filament's end G-code, as lines (Studio: its text, a newline added if it has none) */
      endLines: function (slot) {
        var t = studioTemplate(per('filament_end_gcode', slot) || '', { current_extruder: slot, layer_num: 0 });
        if (t && t.charAt(t.length - 1) !== '\n') t += '\n';
        return t ? t.slice(0, -1).split('\n') : [];
      },
      /** the new filament's start G-code, as lines */
      startLines: function (slot) {
        var t = studioTemplate(per('filament_start_gcode', slot) || '', {
          current_extruder: slot, layer_num: 0,
          bed_temperature: slots.map(function (q) { return num(per(plateKey, q)); }),
          bed_temperature_initial_layer: slots.map(function (q) { return num(per(plateKey + '_initial_layer', q)); }),
          activate_air_filtration: slots.map(function (q) { return num(per('activate_air_filtration', q) || 0); }),
          support_air_filtration: num(list('support_air_filtration')[0] || 0),
          during_print_exhaust_fan_speed_num: slots.map(function (q) { return Math.floor(255 * num(per('during_print_exhaust_fan_speed', q) || 0) / 100); })
        });
        if (t && t.charAt(t.length - 1) !== '\n') t += '\n';
        return t ? t.slice(0, -1).split('\n') : [];
      },
      /** The change block from `from` to `to` (0-based slots) at the layer printing at `z`: { lines, extruded, accel, z }. fIn: the F the line
       *  before it left in force (null: not known, nothing dropped at its first line). */
      block: function (from, to, z, firstLayer, fIn) {
        M.count++;
        var b = M.blockAt(from, to, z, firstLayer, fIn, M.count);
        M.changes.push({ from: from, to: to, z: z, purgeMm3: b.purgeMm3 });
        return b;
      },
      /** the same block as the count-th change, without counting it (a layer's cooling counts the change's time before it is written) */
      blockAt: function (from, to, z, firstLayer, fIn, count) {
        var area = areaOf(to);
        var wv = Math.fround(num(matrix[from * n + to] || 0) * mult);
        wv = Math.fround(Math.max(0, wv - grab * area));
        var wl = Math.fround(wv / area);
        var cnt = Math.min(4, Math.round(wv / 135));
        if (cnt === 0 && wv > 0) cnt = 1;
        var unit = cnt ? Math.fround(wl / cnt) : 0;
        var v = Object.assign({}, base, {
          next_extruder: to, previous_extruder: from, max_layer_z: z, layer_z: z, toolchange_count: count,
          old_filament_temp: tempOf(from, firstLayer), new_filament_temp: tempOf(to, firstLayer),
          old_retract_length_toolchange: tcLen(from), new_retract_length_toolchange: tcLen(to), flush_length: wl
        });
        for (var k = 1; k <= 4; k++) v['flush_length_' + k] = k <= cnt ? unit : 0;
        var text = studioTemplate(String(config.change_filament_gcode), v);
        if (text.charAt(text.length - 1) === '\n') text = text.slice(0, -1);
        var lines = dropRepeatedF(text.split('\n'), fIn).lines, out = [], ext = 0, acc = null, zz = null;
        lines.forEach(function (l) {
          out.push(l);
          var mt = /^T(\d+)\s*$/.exec(l);
          /* Studio's processor marks after a T how many changes are still to come (the pyramid: 2, 1, 0; the Gulf logo's ten: 9 ... 0) */
          if (mt && +mt[1] < 255) out.push('M73 E' + Math.max(0, (M.total != null ? M.total : count) - count));
          var me = /^G[01]\b[^;]*\bE(-?[\d.]+)/.exec(l);
          if (me && !/^G92/.test(l)) ext += +me[1];
          var ma = /^M204 S(\d+(?:\.\d+)?)/.exec(l); if (ma) acc = +ma[1];
          var mz = /^G[01]\b[^;]*\bZ(-?[\d.]+)/.exec(l); if (mz) zz = +mz[1];
        });
        return { lines: out, extruded: ext, accel: acc, z: zz, purgeMm3: wv };
      }
    };
    return M;
  }

  /**
   * The three points of Studio's path to the filament cutter for the second change (GCode.cpp get_path_of_change_filament): from the
   * template's start_end_points (the path's start and end, P1S: 30,-3 and 54,245) and the cutter's corner (bed_exclude_area's third
   * point + 2), a free strip of x across the plate's objects (each object's x range widened 2 mm). [[x,y],[x,y],[x,y]].
   */
  function travelPoints(config, res) {
    var def = [[54, 0], [54, 0], [54, 245]];
    var pts = config.start_end_points, ex = config.bed_exclude_area;
    var xy = function (s) { var m = /^\s*(-?[\d.]+)\s*x\s*(-?[\d.]+)/.exec(String(s)); return m ? [+m[1], +m[2]] : null; };
    if (!Array.isArray(pts) || pts.length !== 2 || !Array.isArray(ex) || ex.length !== 4) return def;
    var sp = xy(pts[0]), ep = xy(pts[1]), c2 = xy(ex[2]);
    if (!sp || !ep || !c2) return def;
    var cutY = c2[1] + 2, startX = sp[0], endX = ep[0], endY = ep[1], fromLeft = true;
    var intervals = [];
    res.objects.forEach(function (ob) {
      var b = ob.bbox;
      if (!b) {
        b = { x0: Infinity, x1: -Infinity, y0: Infinity };
        ob.layers.forEach(function (L) { if (L && L.paths) L.paths.forEach(function (p) { p.pts.forEach(function (q) { if (q[0] < b.x0) b.x0 = q[0]; if (q[0] > b.x1) b.x1 = q[0]; if (q[1] < b.y0) b.y0 = q[1]; }); }); });
        if (!isFinite(b.x0)) return;
      }
      if (b.x0 < startX && b.y0 < cutY) fromLeft = false;
      var sc = [b.x0 - 2, b.x1 + 2], merged = null, keep = [];
      intervals.forEach(function (iv) {
        if (iv[1] >= sc[0] && iv[0] <= sc[1]) merged = merged ? [Math.min(iv[0], merged[0]), Math.max(iv[1], merged[1])] : [Math.min(iv[0], sc[0]), Math.max(iv[1], sc[1])];
        else keep.push(iv);
      });
      if (merged) { keep.push(merged); intervals = keep; } else intervals.push(sc);
    });
    intervals.sort(function (a, b) { return a[0] - b[0]; });
    var avail = [], at = 0;
    intervals.forEach(function (iv) { if (iv[0] > at) avail.push([at, iv[0]]); at = iv[1]; });
    avail.push([at, 255]);
    var path = 255;
    for (var i = 0; i < avail.length; i++) {
      var a = avail[i];
      if (a[0] > endX) { var d = a[0] - endX; path = Math.abs(endX - path) < d ? path : a[0]; break; }
      if (a[1] >= endX) { path = endX; break; }
      if (!fromLeft && a[1] < startX) continue;
      path = a[1];
    }
    return path < startX ? [[startX, cutY], [path, cutY], [path, endY]] : [[path, 0], [path, 0], [path, endY]];
  }

  // ===========================================================================
  // THE PRIME TOWER (docs/MULTICOLOR.md, step 5)
  // ===========================================================================
  /* Studio 02.09.01.70's rectangular tower for one nozzle (WipeTower.cpp: plan_toolchange, plan_tower_new, finish_layer_new,
     tool_change_new, toolchange_wipe_new; GCode.cpp: WipeTowerIntegration::append_tcr and post_process_wipe_tower_moves), as its writer
     writes it - single precision, the moves rewritten into plate coordinates the way Studio's post-processing rewrites them - checked on
     the owner's 3-colour pyramid with the tower on (2026-11-22). Built from the layer the print starts on up to the last filament change,
     at the project's wipe_tower_x / y, or - when a piece is there on NSO's plate - at the clear spot nearest it.
       - every tower layer prints first on its layer, after the layer change;
       - a layer without a change: the rectangle inside the wall, its sparse grid (solid on the first layer), the outer wall; the first
         layer adds the brim, the next layers a shrinking chamfer;
       - a change: the outer wall with a gap where the purge starts, in the wall's filament (the most used one) - before the change when
         the old filament is that one or neither is, after it when the new one is; the change itself (Studio's change block, the same as
         without a tower); the new filament primes filament_prime_volume across the tower, line by line, slow at first;
       - the nozzle leaves the tower wiped along its last line and lifted slowly (prime_tower_lift_speed).
     Not written: rib walls, two materials that do not stick to each other (two blocks), the side scrape, interface features. */
  var f32 = Math.fround;
  var WT_MIN_DEPTH = [[5, 5], [100, 20], [250, 40], [350, 60]];          /* WipeTower::min_depth_per_height */
  var WT_SLOPE = Math.tan(3 * Math.PI / 180);                             /* the slope of Studio's lifting travel (0.4 mm over 7.63) */
  function wtLimitDepth(h) {
    for (var i = 0; i < WT_MIN_DEPTH.length; i++) {
      var c = WT_MIN_DEPTH[i];
      if (c[0] >= h) return c[1];
      var nx = WT_MIN_DEPTH[i + 1];
      if (!nx) return c[1];
      if (nx[0] > h) return c[1] + (h - c[0]) / (nx[0] - c[0]) * (nx[1] - c[1]);
    }
    return 0;
  }
  function wtF3(v) { var s = v.toFixed(3); return s === '-0.000' ? '0.000' : s; }

  /** Studio's WipeTowerWriter: a move's X / Y only when it changes, E with four decimals, F only when it changes, the acceleration before
   *  a move when it changes (extruding: the layer's; travelling: the travel's). Positions in single precision, tower coordinates. */
  function WTWriter(o) {
    this.o = o; this.lines = []; this.x = f32(o.x); this.y = f32(o.y); this.F = 0; this.A = 0; this.e = 0;
  }
  WTWriter.prototype.acc = function (travel) {
    var a = travel ? this.o.accT : this.o.accN;
    if (this.o.accMax > 0 && a > this.o.accMax) a = this.o.accMax;
    if (!a || a === this.A) return;
    this.A = a; this.lines.push('M204 S' + a);
  };
  WTWriter.prototype.move = function (x, y, e, f) {
    x = f32(x); y = f32(y);
    var mx = Math.abs(x - this.x) > 1e-4, my = Math.abs(y - this.y) > 1e-4;
    if (!mx && !my && e === 0 && (!f || f === this.F)) return this;
    this.acc(e === 0);
    var s = 'G1';
    if (mx) s += ' X' + wtF3(x);
    if (my) s += ' Y' + wtF3(y);
    if (e !== 0) s += ' E' + e.toFixed(4);
    if (f && f !== this.F) { s += ' F' + Math.floor(f + 0.5); this.F = f; }
    if (e > 0) this.e += e;
    this.x = x; this.y = y;
    this.lines.push(s);
    return this;
  };
  WTWriter.prototype.travel = function (x, y, f) { return this.move(x, y, 0, f || 0); };
  WTWriter.prototype.extrude = function (x, y, f) {
    var dx = f32(f32(x) - this.x), dy = f32(f32(y) - this.y);
    return this.move(x, y, f32(f32(Math.sqrt(f32(dx * dx + dy * dy))) * this.o.flow), f || 0);
  };
  /** E alone (a retraction is a negative load) */
  WTWriter.prototype.load = function (e, f) {
    if (e === 0 && (!f || f === this.F)) return this;
    var s = 'G1';
    if (e !== 0) s += ' E' + e.toFixed(4);
    if (f && f !== this.F) { s += ' F' + Math.floor(f + 0.5); this.F = f; }
    this.lines.push(s);
    return this;
  };
  WTWriter.prototype.feedrate = function (f) { if (f !== this.F) { this.lines.push('G1 F' + Math.floor(f + 0.5)); this.F = f; } return this; };

  /**
   * The tower of a plate, or null (no change, or the project's tower is off), or { error }. layerSlot[pj]: the slot each printing layer
   * prints with; planes: res.planes of the printing layers, in order. The tower stands at the project's wipe_tower_x / y when that is clear of
   * the pieces, else at the first clear spot along the back of the bed.
   */
  function primeTower(config, S, MC, printingPlanes, layerSeq, objBoxes, bed, OFF) {
    var list = function (k) { var v = config[k]; return Array.isArray(v) ? v : v == null ? [] : String(v).split(/[;,]/); };
    var one = function (k, d) { var v = list(k)[0]; return v == null || v === '' ? d : v; };
    if (String(one('enable_prime_tower', '0')) !== '1') return null;
    var n = MC.n;
    var per = function (k, slot) { var l = list(k); return l.length === n ? l[slot] : l.length === 2 * n ? l[2 * slot] : l[0]; };
    /* the changes of each layer: its filaments in their order (layerSeq, the colour plan), from the one loaded */
    var changes = [], cur = MC.initial, last = -1;
    layerSeq.forEach(function (seq, pj) {
      var list0 = [];
      seq.forEach(function (sl) { if (sl !== cur) { list0.push({ from: cur, to: sl }); cur = sl; } });
      changes.push(list0);
      if (list0.length) last = pj;
    });
    if (last < 0) return null;
    if (+one('prime_tower_rib_wall', 0)) return { error: 'the project\'s prime tower has rib walls; NSO writes the plain rectangular tower so far. In Bambu Studio turn off the prime tower\'s Rib wall (Others > Prime tower), save the project and open it again.' };
    var cats = {}; changes.forEach(function (cl) { cl.forEach(function (c) { cats[per('filament_adhesiveness_category', c.from)] = 1; cats[per('filament_adhesiveness_category', c.to)] = 1; }); });
    if (Object.keys(cats).length > 1) return { error: 'the plate changes between filaments Studio keeps apart on the prime tower (different materials); NSO writes a tower of one material so far.' };
    var nozzle = +one('nozzle_diameter', 0.4);
    var W = f32(+one('prime_tower_width', 35)), lwSet = +one('prime_tower_line_width', 0);
    var w = f32(lwSet > 0 ? lwSet : f32(f32(nozzle) * 1.25));
    var gap = parseFloat(one('prime_tower_infill_gap', '100')) / 100 || 1;
    var brim = +one('prime_tower_brim_width', 3), maxSpeed = f32(+one('prime_tower_max_speed', 90) * 60);
    var firstSpeed = f32(S.speed.first), travelF = f32(S.speed.travel * 60);
    var liftF = +one('prime_tower_lift_speed', 90) * 60;
    var gapWall = +one('prime_tower_skip_points', 1) !== 0, lineIroning = +one('prime_tower_line_ironing', 1) !== 0;
    var accN = Math.floor(S.accel.def + 0.5), accT = Math.floor(S.accel.travel + 0.5);
    var accFN = Math.floor(S.accel.first + 0.5), accFT = Math.floor(S.accel.firstTravel + 0.5);
    var accMax = +one('machine_max_acceleration_extruding', 0);
    var PI4 = f32(1 - f32(Math.PI) / 4);
    var spacingFor = function (h) { return f32(w - f32(f32(h) * PI4)); };
    var areaOf = function (slot) { var d = +per('filament_diameter', slot) || 1.75; return f32(f32(Math.PI / 4) * f32(d * d)); };
    var flowFor = function (h, slot) { return f32(f32(f32(h) * spacingFor(h)) / areaOf(slot)); };
    var vol2len = function (v, h) { return Math.max(0, f32(f32(v) / f32(f32(h) * spacingFor(h)))); };
    var maxE = function (slot) { var v = +per('filament_max_volumetric_speed', slot); return v ? f32(f32(v) / areaOf(slot)) : 0; };
    var feedFor = function (slot, flow, first) {
      if (first) return Math.min(f32(firstSpeed * 60), maxSpeed);
      var me = maxE(slot);
      return me ? Math.min(f32(f32(60 * me) / flow), maxSpeed) : maxSpeed;
    };
    var retractOf = function (slot) {
      var own = per('filament_retraction_length', slot), len = own != null && own !== 'nil' && own !== '' ? +own : +one('retraction_length', 0.8);
      var ownV = per('filament_retraction_speed', slot), v = ownV != null && ownV !== 'nil' && ownV !== '' ? +ownV : +one('retraction_speed', 30);
      return { len: f32(len), F: f32(v * 60) };
    };
    var layers = [];
    for (var pj = 0; pj <= last; pj++) {
      var pl = printingPlanes[pj], h = f32(pl.h), req = 0;
      var cl = changes[pj].map(function (c) {
        var wlen = vol2len(+per('filament_prime_volume', c.to) || 0, h);
        var r = f32(Math.ceil(wlen / f32(W - 2 * w)) * w);
        req = f32(req + r);
        return { from: c.from, to: c.to, req: r, wipeLen: wlen };
      });
      layers.push({ pj: pj, z: pl.printZ, h: h, changes: cl, req: req });
    }
    var maxDepth = 0; layers.forEach(function (L) { if (L.req > maxDepth) maxDepth = L.req; });
    var extra = gap, minDepth = wtLimitDepth(layers[layers.length - 1].z);
    if (maxDepth + 1e-9 < minDepth) extra = Math.max(f32(minDepth / maxDepth), extra);
    /* a layer's depth: the deepest change at or above it (Studio carries the band's depth down); the first layer purges solid */
    var below = 0;
    for (var q = layers.length - 1; q >= 0; q--) {
      var Lq = layers[q], at0 = 0;
      Lq.req = f32(Lq.req * extra);
      Lq.changes.forEach(function (c) {
        c.req = f32(c.req * extra);
        c.at = at0; at0 = f32(at0 + c.req);                       /* where its band starts, from the block's start */
        if (q === 0) c.wipeLen = f32(f32(c.req / w) * f32(W - 2 * w));
      });
      if (Lq.req > below) below = Lq.req;
      Lq.depth = below;
    }
    var D = f32(f32(maxDepth * extra) + w);
    layers.forEach(function (L) {
      L.yShift = 0;
      if (L.depth < D - w - 1e-6) { var dy0 = extra * w, s0 = (D - L.depth) / 2; L.yShift = f32(Math.round(s0 / dy0) * dy0); }
    });
    /* the wall's filament: the one on the tower on most layers (Studio's get_wall_filament_for_all_layer) */
    var counts = {}, curT = MC.initial;
    layers.forEach(function (L) {
      if (!L.changes.length) { counts[curT] = (counts[curT] || 0) + 1; return; }
      var used = {};
      L.changes.forEach(function (c, i) {
        if (i === 0) { counts[c.from] = (counts[c.from] || 0) + 1; used[c.from] = 1; }
        if (!used[c.to]) counts[c.to] = (counts[c.to] || 0) + 1;
        used[c.to] = 1;
      });
      curT = L.changes[L.changes.length - 1].to;
    });
    var wallSlot = -1, wallN = 0;
    Object.keys(counts).map(Number).sort(function (a, b) { return a - b; }).forEach(function (s) { if (counts[s] > wallN) { wallN = counts[s]; wallSlot = s; } });
    /* the brim (first layer) and how far it reaches. Studio's loops step out by the line spacing cut to 1e-5 mm (scaled() truncates): the
       pyramid's brim steps 0.45707 where the spacing is 0.457080 - its loops' E (0.4495 on the second, 0.6331 on the fourth), the
       outermost loop at 56.579, the bed-mesh box from 56.5786 and the way round the tower at 74.978 / 54.579 / 227.199 all need it */
    var loopStep = function (h) { return Math.floor(spacingFor(h) * 1e5 + 1e-7) / 1e5; };
    var sp0 = spacingFor(layers[0].h);
    var brimLoops = Math.max(0, Math.floor((brim + sp0 / 2) / sp0));
    var ext = brimLoops * loopStep(layers[0].h);
    /* where it stands: the project's spot if it clears every piece by 2 mm, else the first clear spot along the back */
    var clear = function (x, y) {
      var bx0 = x - ext - 2, by0 = y - ext - 2, bx1 = x + W + ext + 2, by1 = y + D + ext + 2;
      if (bx0 < 0 || by0 < 0 || bx1 > bed.x || by1 > bed.y) return false;
      return objBoxes.every(function (b) { return b.x1 < bx0 || b.x0 > bx1 || b.y1 < by0 || b.y0 > by1; });
    };
    var tx = +one('wipe_tower_x', NaN), ty = +one('wipe_tower_y', NaN), moved = false;
    if (!(isFinite(tx) && isFinite(ty) && clear(tx, ty))) {
      /* the clear spot nearest the project's (on a 1 mm grid, inside the bed by 3 mm) */
      moved = true;
      var found = null, best = Infinity, wantX = isFinite(tx) ? tx : bed.x * 0.644, wantY = isFinite(ty) ? ty : bed.y * 0.85;
      for (var yy = Math.ceil(ext + 3); yy + D + ext + 3 <= bed.y; yy++) {
        for (var xx = Math.ceil(ext + 3); xx + W + ext + 3 <= bed.x; xx++) {
          var dd = (xx - wantX) * (xx - wantX) + (yy - wantY) * (yy - wantY);
          if (dd < best && clear(xx, yy)) { best = dd; found = [xx, yy]; }
        }
      }
      if (!found) return { error: 'there is no room on the plate for the prime tower (' + W + ' x ' + (+D.toFixed(1)) + ' mm and its brim): move the pieces closer together, or turn the tower off in the project.' };
      tx = found[0]; ty = found[1];
    }
    var T = {
      x: f32(tx), y: f32(ty), W: W, D: D, w: w, last: last, layers: layers, wallSlot: wallSlot, moved: moved,
      box: { x0: f32(tx) - ext, y0: f32(ty) - ext, x1: f32(tx) + W + ext, y1: f32(ty) + D + ext },
      liftF: liftF, travelF: travelF, ltr: true, count: 0, maxSpeed: maxSpeed,
      ox: f32(OFF.x), oy: f32(OFF.y)
    };
    T.lineTag = (+w).toFixed(6);
    /** Which of the layer's changes the wall goes with (get_wall_filament_for_layer): { k, before } - before change 0 when the old
     *  filament is the wall's (or no change brings the wall's in: the old one, of its kind, stands in); else after the change that brings
     *  the wall's filament in. null: no change on the layer, the wall (and grid) alone. */
    T.wallAt = function (pj) {
      var cl = layers[pj].changes;
      if (!cl.length) return null;
      var wallIdx = cl[0].from === wallSlot || cl.some(function (c) { return c.to === wallSlot; }) ? wallSlot : cl[0].from;
      /* generate_new makes the wall at each change that fits and keeps the last: before change 0 when its old filament is the wall's, after
         any change that brings the wall's in (the Gulf logo at 1.2: grey to black, black to grey, the wall grey - after the second) */
      var at = { k: 0, before: true };
      for (var i = 0; i < cl.length; i++) {
        if (i === 0 && cl[0].from === wallIdx) at = { k: 0, before: true };
        else if (cl[i].to === wallIdx) at = { k: i, before: false };
      }
      return at;
    };
    var writerFor = function (L, slot, x, y) {
      var first = L.pj === 0;
      return new WTWriter({ x: x, y: y, flow: flowFor(L.h, slot), accN: first ? accFN : accN, accT: first ? accFT : accT, accMax: accMax });
    };
    var header = function (L) { return ['; LAYER_HEIGHT: ' + (+L.h).toFixed(6), '; FEATURE: Prime tower', '; LINE_WIDTH: ' + T.lineTag]; };
    /** Studio's post-processing of the tower's moves (post_process_wipe_tower_moves): each G1 rewritten in plate coordinates, X and Y only
     *  when they change from the line before. pp: { old, pos } carried through one visit. */
    T.post = function () { return { old: null, pos: [0, 0] }; };
    T.reset = function (pp, pos) { pp.old = null; pp.pos = [f32(pos[0]), f32(pos[1])]; };
    T.rewrite = function (lines, pp) {
      return lines.map(function (line) {
        if (!/^G[123] /.test(line)) return line;
        var px = pp.pos[0], py = pp.pos[1];
        var rest = line.replace(/([XY])(-?[\d.]+)/g, function (a, k, v) { if (k === 'X') px = f32(+v); else py = f32(+v); return ''; });
        pp.pos = [px, py];
        var gxv = f32(px + T.x), gyv = f32(py + T.y), old = pp.old;
        if (old && gxv === old[0] && gyv === old[1]) return line;
        var s = line.slice(0, 3);
        if (!old || gxv !== old[0]) s += ' X' + wtF3(f32(gxv - T.ox));
        if (!old || gyv !== old[1]) s += ' Y' + wtF3(f32(gyv - T.oy));
        pp.old = [gxv, gyv];
        return s + ' ' + rest.slice(3);
      });
    };
    T.plate = function (p) { return [f32(p[0] + T.x), f32(p[1] + T.y)]; };

    /* THE OUTER WALL (generate_support_wall_new): the rectangle, with a gap of 2.5 lines each way around where each of this layer's purges
       starts (remove_points_from_polygon) */
    var gapWallPolylines = function (box, skips) {
      var x0 = box[0], y0 = box[1], x1 = box[2], y1 = box[3];
      if (!skips || !skips.length) return { lines: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]], poly: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] };
      var range = f32(2.5 * w), mx = f32((x0 + x1) / 2), r = Math.min(range, f32((x1 - x0) / 2 * 0.9));
      /* from the bottom edge's middle, counter-clockwise, with add_extra_point's two points either side of it */
      var pts = [[mx, y0], [f32(mx + r), y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0], [f32(mx - r), y0]];
      var m = pts.length, marks = [];
      skips.forEach(function (skip, id) {
        var isLeft = Math.abs(skip[0]) < W / 2, hit = -1, at = null;
        for (var j = 0; j < m && hit < 0; j++) {
          var a = pts[j], b = pts[(j + 1) % m];
          if (Math.abs(a[0] - b[0]) > 1e-9) continue;                       /* the ray is horizontal: only an upright edge meets it */
          var t1 = isLeft ? skip[0] - a[0] : a[0] - skip[0], lo = Math.min(a[1], b[1]), hi = Math.max(a[1], b[1]);
          if (t1 >= -1e-6 && skip[1] >= lo - 1e-6 && skip[1] <= hi + 1e-6) { hit = j; at = [a[0], skip[1]]; }
        }
        if (hit < 0) return;
        var walk = function (fwd) {
          var left = range, p = at, i = fwd ? (hit + 1) % m : hit;
          for (var guard = 0; guard < 2 * m; guard++) {
            var q = pts[i], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
            if (d >= left) {
              var e = fwd ? (i - 1 + m) % m : i, pp2 = [f32(p[0] + (q[0] - p[0]) * left / d), f32(p[1] + (q[1] - p[1]) * left / d)];
              return { p: pp2, after: e, d: Math.hypot(pp2[0] - pts[e][0], pp2[1] - pts[e][1]) };
            }
            left -= d; p = q; i = fwd ? (i + 1) % m : (i - 1 + m) % m;
          }
          return { p: p, after: i, d: 0 };
        };
        var bw = walk(false), fw = walk(true);
        marks.push({ p: bw.p, after: bw.after, d: bw.d, id: id, end: 'b' }, { p: fw.p, after: fw.after, d: fw.d, id: id, end: 'f' });
      });
      if (!marks.length) return gapWallPolylines(box, null);
      /* the polygon with every gap's two ends in it */
      var full = [];
      for (var k = 0; k < m; k++) {
        full.push({ p: pts[k] });
        marks.filter(function (mk) { return mk.after === k; }).sort(function (a, b) { return a.d - b.d; }).forEach(function (mk) { full.push(mk); });
      }
      var polyAll = full.map(function (e) { return e.p; });
      /* cut open at each gap: from its 'b' end round to its 'f' end nothing is drawn */
      var skipping = {}, open0 = false;
      full.forEach(function (e) { if (e.end === 'f' && !skipping[e.id]) skipping[e.id] = 'pending'; });
      /* a gap that wraps past the bottom middle is open at the start */
      var startIn = {};
      marks.forEach(function (mk) { if (mk.end === 'b') { var bi = full.indexOf(mk), fi = full.indexOf(marks.filter(function (x) { return x.id === mk.id && x.end === 'f'; })[0]); if (bi > fi) startIn[mk.id] = 1; } });
      var inside = Object.keys(startIn).length > 0, active = Object.assign({}, startIn);
      var out = [], cur = [];
      for (var u = 0; u <= full.length; u++) {
        var e = full[u % full.length];
        if (e.end === 'f' && active[e.id]) { delete active[e.id]; if (!Object.keys(active).length) { cur = [e.p]; } continue; }
        if (Object.keys(active).length) continue;
        cur.push(e.p);
        if (e.end === 'b') { out.push(cur); cur = []; active[e.id] = 1; }
      }
      if (cur.length > 1) out.push(cur);
      /* Studio's polylines start at the bottom middle; drop the points on a straight run (its simplify) */
      out = out.map(function (pl) {
        return pl.filter(function (p, i) {
          if (i === 0 || i === pl.length - 1) return true;
          var a = pl[i - 1], b = pl[i + 1];
          return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 1e-9;
        });
      }).filter(function (pl) { return pl.length > 1; });
      return { lines: out, poly: polyAll };
    };
    /** generate_path: start at the segment that starts nearest the nozzle, go round, a gap crossed retracted */
    var drawWall = function (wr, polylines, feed, rt) {
      var segs = [];
      polylines.forEach(function (pl) { for (var i = 0; i + 1 < pl.length; i++) segs.push([pl[i], pl[i + 1]]); });
      if (!segs.length) return [];
      var best = 0, bd = Infinity;
      segs.forEach(function (s, i) { var d = f32(Math.pow(f32(s[0][0] - wr.x), 2) + Math.pow(f32(s[0][1] - wr.y), 2)); if (d < bd) { bd = d; best = i; } });
      var drawn = [];
      wr.travel(segs[best][0][0], segs[best][0][1]);
      wr.extrude(segs[best][1][0], segs[best][1][1], feed);
      drawn.push(segs[best][0], segs[best][1]);
      for (var k = 1; k < segs.length; k++) {
        var s = segs[(best + k) % segs.length];
        if (Math.hypot(s[0][0] - wr.x, s[0][1] - wr.y) > 1e-4) {
          wr.load(-rt.len, rt.F); wr.travel(s[0][0], s[0][1], 600); wr.load(rt.len, rt.F);
          drawn = [s[0]];
        }
        wr.extrude(s[1][0], s[1][1], feed);
        drawn.push(s[1]);
      }
      return drawn;
    };
    /** a rectangle loop from the corner nearest the nozzle, counter-clockwise (writer.polygon) */
    var drawLoop = function (wr, r, feed) {
      var cs = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]], best = 0, bd = Infinity;
      cs.forEach(function (c, i) { var d = Math.pow(c[0] - wr.x, 2) + Math.pow(c[1] - wr.y, 2); if (d < bd) { bd = d; best = i; } });
      wr.travel(cs[best][0], cs[best][1]);
      for (var k = 1; k <= 4; k++) wr.extrude(cs[(best + k) % 4][0], cs[(best + k) % 4][1], feed);
      return cs.map(function (c, i) { return cs[(best + i) % 4]; });     /* from the start corner, counter-clockwise */
    };
    /* where each purge of the layer starts its band, on the wall (get_wall_skip_points) */
    var skipPoints = function (L) {
      if (!gapWall) return [];
      var i = L.pj % 4;
      return L.changes.map(function (c) {
        var s0 = f32(w + L.yShift + c.at), wd = c.req;
        if (i === 0) return [0, s0];
        if (i === 1) return [W, f32(s0 + wd - f32(extra * w))];
        if (i === 2) return [W, s0];
        return [0, f32(s0 + wd - f32(extra * w))];
      });
    };

    /**
     * finish_layer_new: the layer's wall (and, without a change, the rectangle and grid inside it; the brim / chamfer). Returns
     * { lines (as Studio's writer writes them, tower coordinates), start, end (tower coordinates), wipe: [points the wipe follows, tower
     * coordinates], e, slot }.
     */
    T.finish = function (pj, fill, slot) {
      var L = layers[pj], first = pj === 0, ys = L.yShift;
      var fb = [w, f32(w + ys), f32(W - w), f32(L.depth - w + ys)];          /* x0 y0 x1 y1 */
      var start = T.ltr ? [fb[2], fb[3]] : [fb[0], fb[3]];
      var wr = writerFor(L, slot, start[0], start[1]);
      wr.lines = header(L).concat(['; WIPE_TOWER_START']);
      var feed = feedFor(slot, wr.o.flow, first), rt = retractOf(slot);
      if (fill) {
        /* the rectangle round the grid (rectangle_fill_box) */
        var cs = [[fb[0], fb[1]], [fb[2], fb[1]], [fb[2], fb[3]], [fb[0], fb[3]]];
        var ic = 0;
        if (wr.x - fb[0] > fb[2] - wr.x) ic = 1;
        if (wr.y - fb[1] > fb[3] - wr.y) ic = ic === 0 ? 3 : 2;
        wr.travel(cs[ic][0], wr.y); wr.travel(wr.x, cs[ic][1]);
        for (var k = 1; k <= 4; k++) wr.extrude(cs[(ic + k) % 4][0], cs[(ic + k) % 4][1], feed);
        var dy = f32(fb[3] - fb[1] - w), left = f32(fb[0] + 2 * w), right = f32(fb[2] - 2 * w);
        if (dy > w) {
          wr.travel(f32(fb[0] + 2 * w), fb[1]);
          wr.lines.push(';--------------------', '; CP EMPTY GRID START', '; layer #' + (pj + 2));
          if (first) {
            left = f32(left - w); right = f32(right + w);
            var y = f32(fb[1] + w), nn = Math.floor(dy / w), spc = nn > 1 ? f32(f32(dy - w) / (nn - 1)) : 0;
            for (var r = 0; r < nn; r++) { wr.extrude(wr.x, y, feed); wr.extrude(r % 2 ? left : right, y); y = f32(y + spc); }
            wr.extrude(wr.x, fb[3]);
          } else {
            wr.extrude(f32(fb[0] + 2 * w), fb[3], feed);
            var nb = 1 + Math.floor((right - left) / 10), dxb = nb > 0 ? f32(f32(right - left) / nb) : 0;
            for (var b = 1; b <= nb; b++) { var xb = f32(left + f32(dxb * b)); wr.travel(xb, wr.y); wr.extrude(xb, b % 2 ? fb[1] : fb[3]); }
          }
          wr.lines.push('; CP EMPTY GRID END', ';------------------', '', '', '', '', '', '');
        }
      }
      /* the outer wall */
      var box = [0, f32(ys), W, f32(L.depth + w + ys)];
      var gw = gapWallPolylines(box, fill ? null : skipPoints(L));
      var drawn = drawWall(wr, gw.lines, feed, rt);
      var ring = null;
      /* the brim, then a chamfer one loop narrower a layer (brim_chamfer_loops_num; none once the depth changes) */
      var sp = spacingFor(L.h), loops = Math.max(0, Math.floor((brim + sp / 2) / sp)), st3 = loopStep(L.h);
      if (!first) loops = L.depth !== layers[0].depth ? 0 : Math.max(0, Math.min(loops, Math.floor(3 / sp)) - pj);
      var r0 = box.slice();
      for (var lp = 0; lp < loops; lp++) {
        var o3 = (lp + 1) * st3;
        r0 = [f32(box[0] - o3), f32(box[1] - o3), f32(box[2] + o3), f32(box[3] + o3)];
        ring = drawLoop(wr, r0, feed);
      }
      /* the wipe goes back along what was drawn last (add_wipe_path: the polygon from the nearest point, reversed) */
      var wipe;
      if (ring) wipe = [ring[0], ring[3], ring[2], ring[1], ring[0]];
      else {
        var poly = gw.poly, bi2 = 0, bd2 = Infinity;
        poly.forEach(function (p, i) { var d = Math.pow(p[0] - wr.x, 2) + Math.pow(p[1] - wr.y, 2); if (d < bd2) { bd2 = d; bi2 = i; } });
        wipe = [];
        for (var u = 0; u <= poly.length; u++) wipe.push(poly[(bi2 - u + poly.length) % poly.length]);
      }
      wr.lines.push('; WIPE_TOWER_END');
      return { lines: wr.lines, start: start, end: [wr.x, wr.y], wipe: wipe, e: wr.e, slot: slot, drawn: drawn };
    };

    /**
     * finish_block: on a layer whose purges do not fill the tower's depth, the rest of the band - its rectangle and a sparse grid - so
     * the purges of the layers above have something under them. null when the purges fill it. NSO prints it in the visit that carries
     * the wall, just before the wall (Studio picks the visit by the band's filament: the same lines, maybe another visit).
     */
    T.blockFill = function (pj, slot) {
      var L = layers[pj], first = pj === 0, ys = L.yShift;
      if (!L.changes.length) return null;
      var y0 = f32(w + ys + L.req), y1 = f32(w + ys + L.depth - w);
      if (y1 - y0 <= 1e-3) return null;
      var fb = [w, y0, f32(W - w), y1];
      var start = T.ltr ? [fb[2], fb[3]] : [fb[0], fb[3]];
      var wr = writerFor(L, slot, start[0], start[1]);
      wr.lines = header(L).concat(['; WIPE_TOWER_START']);
      var feed = feedFor(slot, wr.o.flow, first);
      var cs = [[fb[0], fb[1]], [fb[2], fb[1]], [fb[2], fb[3]], [fb[0], fb[3]]], ic = 0;
      if (wr.x - fb[0] > fb[2] - wr.x) ic = 1;
      if (wr.y - fb[1] > fb[3] - wr.y) ic = ic === 0 ? 3 : 2;
      for (var k = 1; k <= 4; k++) wr.extrude(cs[(ic + k) % 4][0], cs[(ic + k) % 4][1], feed);
      var dy = f32(fb[3] - fb[1] - w), left = f32(fb[0] + 2 * w), right = f32(fb[2] - 2 * w);
      if (dy > w) {
        wr.travel(f32(fb[0] + 2 * w), fb[1]);
        wr.lines.push(';--------------------', '; CP EMPTY GRID START', '; layer #' + (pj + 2));
        wr.extrude(f32(fb[0] + 2 * w), fb[3], feed);
        var nb = 1 + Math.floor((right - left) / 10), dxb = nb > 0 ? f32(f32(right - left) / nb) : 0;
        for (var b = 1; b <= nb; b++) { var xb = f32(left + f32(dxb * b)); wr.travel(xb, wr.y); wr.extrude(xb, b % 2 ? fb[1] : fb[3]); }
        wr.lines.push('; CP EMPTY GRID END', ';------------------', '', '', '', '', '', '');
      }
      wr.lines.push('; WIPE_TOWER_END');
      return { lines: wr.lines, start: start, end: [wr.x, wr.y], wipe: [[wr.x, wr.y], [wr.x, fb[1]]], e: wr.e, slot: slot };
    };

    /** get_next_pos: where the purge starts on this layer */
    var purgeStart = function (L, k) {
      var c = L.changes[k];
      var xl = w, xr = f32(W - w), y0 = f32(w + L.yShift + c.at), depth = c.req, first = L.pj === 0;
      var dy = first ? w : f32(extra * w);
      var yOff = Math.max(0, f32(depth - dy));
      var cnt = Math.max(1, Math.ceil(c.wipeLen / f32(xr - xl)));
      yOff = Math.min(f32((cnt - 1) * dy), yOff);
      var i = L.pj % 4;
      if (i === 0) return [xl, y0];
      if (i === 1) return [xr, f32(y0 + yOff)];
      if (i === 2) return [xr, y0];
      return [xl, f32(y0 + yOff)];
    };
    T.purgeStart = function (pj, k) { return purgeStart(layers[pj], k); };

    /**
     * toolchange_wipe_new: the new filament primes across the tower, a line at a time (line ironing at the start of the first), slow at
     * first. Returns { lines (from the tag to the end of the change's text), start, end, wipe, e }.
     */
    T.purge = function (pj, k, dry) {
      var L = layers[pj], c = L.changes[k], first = pj === 0, slot = c.to, start = purgeStart(L, k);
      var wr = writerFor(L, slot, start[0], start[1]);
      wr.lines = ['; CP_TOOLCHANGE_WIPE CT0 FL' + (first ? 1 : 0)];
      if (first) wr.lines.push('; LINE_WIDTH: ' + T.lineTag);
      var rt = retractOf(slot), xl = w, xr = f32(W - w), ld = f32(w + L.yShift + c.at), lu = f32(ld + c.req);
      var dy = first ? w : f32(extra * w), xToWipe = c.wipeLen;
      var target = feedFor(slot, wr.o.flow, first);
      var map = [f32(0.33 * target), f32(0.375 * target), f32(0.458 * target), f32(0.875 * target), Math.min(target, f32(f32(0.875 * target) + 50))];
      var ltr = (pj + 3) % 4 >= 2, fromUp = pj % 2 === 1, ws = map[0];
      for (var i = 0; ; i++) {
        if (i < map.length) ws = map[i];
        if (i === 0 && gapWall && lineIroning) {
          var il = 3, sgn = ltr ? 1 : -1, dx = (ltr ? xr : xl) - wr.x;
          if (Math.abs(dx) < il) il = Math.abs(dx);
          wr.extrude(wr.x + sgn * il, wr.y, ws);
          wr.load(-rt.len, rt.F);
          wr.travel(wr.x - sgn * 1.5 * il, wr.y, 600);
          wr.travel(wr.x + sgn * 1.5 * il, wr.y, 240);
          wr.load(rt.len, rt.F);
        }
        wr.extrude(ltr ? xr : xl, wr.y, ws);
        if (!fromUp && wr.y + dy - 1e-4 > lu - w) break;
        if (fromUp && wr.y - dy + 1e-4 < ld) break;
        xToWipe = f32(xToWipe - f32(xr - xl));
        if (xToWipe < 1e-3) break;
        wr.extrude(wr.x, fromUp ? f32(wr.y - dy) : f32(wr.y + dy));
        ltr = !ltr;
      }
      var wipe = [[wr.x, wr.y], [!ltr ? W : 0, wr.y]];
      /* the next thing on the tower goes the other way, unless this was the layer's last change */
      if (k < L.changes.length - 1) ltr = !ltr;
      if (!dry) T.ltr = ltr;
      wr.lines.push('; WIPE_TOWER_END', 'M220 R');
      wr.feedrate(travelF);
      wr.lines.push('G4 S0', 'G92 E0', '; CP TOOLCHANGE END', ';------------------', '', '');
      return { lines: wr.lines, start: start, end: [wr.x, wr.y], wipe: wipe, e: wr.e, slot: slot };
    };
    /** the header of a change's text, before the old filament's end G-code */
    T.changeHead = function (pj, fromType, toType) {
      T.count++;
      return header(layers[pj]).concat([';--------------------', '; CP TOOLCHANGE START', '; toolchange #' + T.count,
        '; material : ' + fromType + ' -> ' + toType, ';--------------------', 'M220 B', 'M220 S100', '; WIPE_TOWER_START']);
    };
    /** the merge's travel between two parts of a visit (merge_tcr), as the writer writes it */
    T.mergeTravel = function (to) { return 'G1 X' + wtF3(to[0]) + ' Y' + wtF3(to[1]) + ' F' + Math.round(maxSpeed); };

    /**
     * The way to the tower after a change (generate_path_to_wipe_tower): from where the change block left the nozzle, round the tower's
     * box (its brim, 2 mm out) to the side the purge starts from. Plate coordinates; the last point is the purge's start.
     */
    T.approach = function (from, to) {
      var bx = [T.box.x0 - 2, T.box.y0 - 2, T.box.x1 + 2, T.box.y1 + 2];
      var poly = [[bx[0], bx[1]], [bx[2], bx[1]], [bx[2], bx[3]], [bx[0], bx[3]]];
      var width = bx[2] - bx[0];
      if (bx[0] < 0 || bx[1] < 0 || bx[2] > bed.x || bx[3] > bed.y) return [to];
      var v = Math.abs(to[0] - bx[0]) < width / 2 ? -1 : 1;
      var hit = -1, p = null;
      for (var i = 0; i < 4 && hit < 0; i++) {
        var a = poly[i], b = poly[(i + 1) % 4];
        if (Math.abs(a[0] - b[0]) > 1e-9) continue;
        var t1 = (a[0] - to[0]) * v, lo = Math.min(a[1], b[1]), hi = Math.max(a[1], b[1]);
        if (t1 >= 0 && to[1] >= lo && to[1] <= hi) { hit = i; p = [a[0], to[1]]; }
      }
      if (hit < 0) return [to];
      var hit2 = -1, p2 = null;
      for (var j = 0; j < 4 && hit2 < 0; j++) {
        if (j === hit) continue;
        var c = poly[j], d = poly[(j + 1) % 4];
        var x = segX(from, p, c, d);
        if (x) { hit2 = j; p2 = x; }
      }
      if (hit2 < 0) return [p, to];
      var around = function (fwd) {
        var path = [p2], len = 0, i0 = fwd ? (hit2 + 1) % 4 : hit2, end = fwd ? hit : (hit + 1) % 4, i = i0;
        len += Math.pow(p2[0] - poly[i0][0], 2) + Math.pow(p2[1] - poly[i0][1], 2);
        while (i !== end) {
          var ni = fwd ? (i + 1) % 4 : (i + 3) % 4;
          len += Math.pow(poly[i][0] - poly[ni][0], 2) + Math.pow(poly[i][1] - poly[ni][1], 2);
          path.push(poly[i]); i = ni;
        }
        path.push(poly[end]); path.push(p);
        len += Math.pow(p[0] - poly[end][0], 2) + Math.pow(p[1] - poly[end][1], 2);
        return { path: path, len: len };
      };
      var A1 = around(true), A2 = around(false);
      return (A1.len < A2.len ? A1.path : A2.path).concat([to]);
    };
    T.slopeLen = function (hop) { return hop / WT_SLOPE; };
    return T;
  }
  /** where segment a-b crosses segment c-d, or null */
  function segX(a, b, c, d) {
    var rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
    var den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) return null;
    var t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    return [a[0] + t * rx, a[1] + t * ry];
  }

  /**
   * THE ORDER OF EACH LAYER'S FILAMENTS (Studio's ToolOrderUtils: reorder_filaments_for_minimum_flush_volume, get_extruders_order,
   * solve_extruder_order_with_forcast): layer by layer, the order of its filaments that purges the least over it and the next layer
   * together, from the one loaded - every order of both tried, the cheapest kept, a tie to the fewer changes, else the first found;
   * a layer of one filament is that one. M: the purge table [from][to]; sets: each layer's filaments, ascending; start: the one loaded (or
   * null). Returns each layer's order.
   */
  function orderColours(M, sets, start) {
    var nextPerm = function (a) {
      var i = a.length - 2; while (i >= 0 && a[i] >= a[i + 1]) i--;
      if (i < 0) return false;
      var j = a.length - 1; while (a[j] <= a[i]) j--;
      var t = a[i]; a[i] = a[j]; a[j] = t;
      for (var l = i + 1, r = a.length - 1; l < r; l++, r--) { t = a[l]; a[l] = a[r]; a[r] = t; }
      return true;
    };
    var forecast = function (cur, next, from) {
      cur = cur.slice().sort(function (a, b) { return a - b; });
      var best = Infinity, bestCh = Infinity, seq = null;
      var changes = function (c, n2) { var k = 0, p = from; [c, n2].forEach(function (s) { s.forEach(function (e) { if (p != null && p !== e) k++; p = e; }); }); return k; };
      do {
        var p = from, cc = 0;
        cur.forEach(function (e) { if (p != null) cc += M[p][e]; p = e; });
        if (cc > best) continue;
        var nx = next.slice().sort(function (a, b) { return a - b; });
        do {
          var p2 = p, t = cc;
          nx.forEach(function (e) { if (p2 != null) t += M[p2][e]; p2 = e; });
          var ch = changes(cur, nx);
          if (t < best || (t === best && ch < bestCh)) { best = t; seq = cur.slice(); bestCh = ch; }
        } while (nextPerm(nx));
      } while (nextPerm(cur));
      return seq;
    };
    var out = [], c = start;
    sets.forEach(function (S0, i) {
      var seq = S0.length < 2 ? S0.slice() : forecast(S0, sets[i + 1] || [], c);
      out.push(seq);
      if (seq.length) c = seq[seq.length - 1];
    });
    return out;
  }

  /** Studio's cooling buffer writes a G0 / G1's F only when it changes: the F of each such line that repeats the one in force is dropped
   *  (" F3000" out of "G1 X90 F3000" after "G1 Y265 F3000"). `f` is the F in force before the first line; returns { lines, f }. */
  function dropRepeatedF(lines, f) {
    var out = lines.map(function (l) {
      var m = /^(G[01]\b[^;]*?)\s+F(\d+(?:\.\d+)?)(\b[^;]*)(;.*)?$/.exec(l);
      if (!m) return l;
      var v = +m[2];
      if (f != null && v === f) { var rest = (m[1] + m[3]).replace(/\s+$/, ''); return m[4] != null ? rest + ' ' + m[4] : rest; }
      f = v;
      return l;
    });
    return { lines: out, f: f };
  }

  /**
   * A frozen block as lines of text with the plate's numbers put in
   * (tools/print-planner/freeze.js says what each token is). There is no
   * template language here: a block holds a handful of tokens, plus
   *   { hook: 'spaghetti', line }          kept unless opts.spaghetti === false
   *   { zTop: [..], zTopElse: [..], cap }  the end block's "lift the head" pair
   * and "@M73 <seconds>" lines, which come through as they are for the caller
   * to turn into M73 P/R once it knows the print's time.
   * The filament's tokens (absent from `v`: PLA at the frozen slice's own numbers are
   * the caller's to give - plan() always does):
   *   {FTYPE}            filament_type
   *   {FLUSHF}           flush_volumetric_speeds / 2.4053 * 60
   *   {FLUSHT}           flush_temperatures
   *   {OW*n} {OW/2.4}    outer_wall_volumetric_speed times n (the purge line's feeds), or / 2.4
   *   {PLA?a:b}          the template's {if filament_type == "PLA"} a {else} b; b may be FLUSHT
   *   {?PLA} {?PLAHOT}   at a line's start: the line is the template's only for PLA
   *                      (PLAHOT: and a bed over 45). Another filament has no such line;
   *                      PLA on a cooler bed has an empty one
   * @param {Array} lines  a frozen start / afterStart / beforeEnd / end
   * @param {object} v     { nozzle, nozzleT, bed, bedMax, box:{x,y,w,h}, cy, maxZ, filamentType, flushV, flushT, ow }
   */
  /**
   * THE START BLOCK FOR ANOTHER NOZZLE. The frozen start is the owner's Studio slice at a 0.4 nozzle; Bambu's start G-code for the P1S's other
   * nozzles (Studio 02.09.01.70, "Bambu Lab P1S 0.x nozzle template machine_start_gcode") differs from its 0.4 one in three places, put here:
   * the header line names the nozzle; at 0.2 and 0.6 the second chamber-fan line (PLA on a bed over 45) runs the fan full (S255) over a 50 C bed;
   * at 0.6 the purge line lays more (E25 where 0.4's E15, E1.166 where its E0.7). The A1 mini's start is the same text for every nozzle.
   */
  function nozzleFrozen(Pr, config) {
    if (!Pr || !config) return Pr;
    var nz = String(raw(config, 'nozzle_diameter') || Pr.nozzle || '0.4');
    if (!Pr.nozzle || +nz === +Pr.nozzle || !/P1S/i.test(String(Pr.printer || ''))) return Pr;
    var plaHot = 0, start = Pr.start.map(function (l) {
      if (typeof l !== 'string') return l;
      if (/^;===== machine: P1S-[\d.]+ =/.test(l)) return l.replace(/P1S-[\d.]+/, 'P1S-' + nz);
      if (/^\{\?PLAHOT\}\s*M106 P3 S180$/.test(l) && ++plaHot === 2 && (+nz === 0.2 || +nz === 0.6)) return l.replace('S180', 'S{CHF}');
      if (+nz === 0.6) {
        if (/^G0 X240 E15 /.test(l)) return l.replace('E15', 'E25');
        if (/^G0 X18 E15 /.test(l)) return l.replace('E15', 'E25');
        if (/^G0 Y11 E0\.700 /.test(l)) return l.replace('Y11 E0.700', 'Y15 E1.166');
        if (/^G0 Y1\.5 E0\.700$/.test(l)) return 'G0 Y1.5 E1.166';
      }
      return l;
    });
    return Object.assign({}, Pr, { start: start, nozzle: nz });
  }

  function thaw(lines, v, opts) {
    opts = opts || {};
    var pla = String(v.filamentType || 'PLA') === 'PLA';
    /* THE PLATE (curr_bed_type; the owner, 2026-12-04, going to a smooth plate for clear PETG): the frozen start is a textured-plate slice's.
       Bambu's start G-code names the plate, and only on the Textured PEI Plate lowers the nozzle a little (G29.1 Z-0.02 on the A1 mini, -0.04
       on the P1S: "the nozzle was touching topmost of the texture when homing") - on a smooth plate that line would squash the first layer */
    var bedType = v.bedType || 'Textured PEI Plate', textured = bedType === 'Textured PEI Plate';
    var sub = function (s) {
      if (/^;curr_bed_type=/.test(s)) return ';curr_bed_type=' + bedType;
      if (!textured && /^G29\.1 Z-[\d.]+ ; for Textured PEI Plate$/.test(s)) return null;
      if (s.charAt(0) === '{' && s.charAt(1) === '?') {
        var cond = /^\{\?(PLAHOT|PLA)\}/.exec(s);
        if (cond) {
          if (!pla) return null;
          if (cond[1] === 'PLAHOT' && !((v.bedMax != null ? v.bedMax : v.bed) > 45)) return '';
          s = s.slice(cond[0].length);
        }
      }
      return s
        .replace(/\{PLA\?([^:}]*):([^}]*)\}/g, function (a, yes, no) { var t = pla ? yes : no; return t === 'FLUSHT' ? tnum(v.flushT) : t; })
        .replace(/\{FTYPE\}/g, String(v.filamentType || 'PLA'))
        .replace(/\{FLUSHF\}/g, function () { return gnum(v.flushV / 2.4053 * 60); })
        .replace(/\{FLUSHT\}/g, function () { return tnum(v.flushT); })
        .replace(/\{OW\*(\d+)\}/g, function (a, n) { return gnum(v.ow * +n); })
        .replace(/\{OW\/2\.4\}/g, function () { return gnum(v.ow / 2.4); })
        .replace(/\{N-20\}/g, tnum(v.nozzle - 20)).replace(/\{N-40\}/g, tnum(v.nozzle - 40))
        .replace(/\{N\}/g, tnum(v.nozzle)).replace(/\{T\}/g, tnum(v.nozzleT)).replace(/\{B\}/g, tnum(v.bed))
        /* the bed-mesh box as Studio prints it, six significant digits (Y4.06651 on the owner's A1 mini PETG slice; four decimals wrote 4.0665) */
        .replace(/\{BX\}/g, gnum(v.box.x)).replace(/\{BY\}/g, gnum(v.box.y))
        .replace(/\{BW\}/g, gnum(v.box.w)).replace(/\{BH\}/g, gnum(v.box.h))
        .replace(/\{CY\}/g, tnum(v.cy))
        .replace(/\{CHF\}/g, ((v.bedMax != null ? v.bedMax : v.bed) > 50) ? '255' : '180')
        .replace(/\{Z\+0\.4\}/g, tnum(v.maxZ + 0.4)).replace(/\{Z\+0\.5\}/g, tnum(v.maxZ + 0.5))
        .replace(/\{Z\+100\}/g, tnum(v.maxZ + 100)).replace(/\{Z\+98\}/g, tnum(v.maxZ + 98));
    };
    var out = [];
    lines.forEach(function (l) {
      if (typeof l === 'string') { var t = sub(l); if (t !== null) out.push(t); }
      else if (l.hook) { if (opts[l.hook] !== false) out.push(l.line); }
      else if (l.zTop) (v.maxZ + 100 < l.cap ? l.zTop : l.zTopElse).forEach(function (z) { out.push(sub(z)); });
      else throw new Error('unknown frozen element ' + JSON.stringify(l));
    });
    return out;
  }

  /** The first layer's box as Studio's bed-leveling line has it (G29 A X Y I J):
   *  the first layer's beads, each widened by half its line width. */
  /** The box every layer's paths cover (layersBox) or the first layer's (firstLayerBox), widths included. */
  function layersBox(res) { return pathsBox(res, true); }
  function firstLayerBox(res) { return pathsBox(res, false); }
  function pathsBox(res, every) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    res.objects.forEach(function (ob) {
      (every ? ob.layers : ob.layers.slice(0, 1)).forEach(function (L) {
      if (!L || !L.paths) return;
      L.paths.forEach(function (p) {
        var hw = p.width / 2;
        p.pts.forEach(function (q) {
          if (q[0] - hw < x0) x0 = q[0] - hw; if (q[0] + hw > x1) x1 = q[0] + hw;
          if (q[1] - hw < y0) y0 = q[1] - hw; if (q[1] + hw > y1) y1 = q[1] + hw;
        });
      });
      });
    });
    return isFinite(x0) ? { x: +x0.toFixed(4), y: +y0.toFixed(4), w: +(x1 - x0).toFixed(4), h: +(y1 - y0).toFixed(4) } : null;
  }


  // ===========================================================================
  // Markers, as Bambu writes them
  // ===========================================================================

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function base64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      s += B64.charAt(a >> 2) + B64.charAt(((a & 3) << 4) | (b >> 4)) +
           (i + 1 < bytes.length ? B64.charAt(((b & 15) << 2) | (c >> 6)) : '=') +
           (i + 2 < bytes.length ? B64.charAt(c & 63) : '=');
    }
    return s;
  }

  /**
   * The mask M624 takes: one bit per object, by its place in the plate's label
   * order, as a 64-bit little-endian integer in base64. Measured on the owner's
   * two-object A1 mini slice: the first object is AQAAAAAAAAA=, the second
   * AgAAAAAAAAA=, both of them AwAAAAAAAAA=. (The third follows the same law,
   * BAAAAAAAAAA=; no Bambu slice with three objects is in the repo to confirm it.)
   */
  function objectMask(indexes) {
    var bytes = [0, 0, 0, 0, 0, 0, 0, 0];
    indexes.forEach(function (i) {
      if (i < 0 || i > 63) throw new Error('object ' + i + ' does not fit M624\'s 64-bit mask');
      bytes[i >> 3] |= 1 << (i & 7);
    });
    return base64(bytes);
  }

  /** Studio's "18m 34s" / "1h 2m 3s". */
  function duration(sec) {
    sec = Math.round(sec);
    var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    var out = [];
    if (d) out.push(d + 'd');
    if (d || h) out.push(h + 'h');
    if (d || h || m) out.push(m + 'm');
    out.push(s + 's');
    return out.join(' ');
  }

  /** The per-layer hook (timelapse photo, nozzle-clog check) as Studio expands
   *  time_lapse_gcode for this layer, from the printer's frozen variants. */
  function hookLines(Pr, layerNo, z, cy, flags, wrap) {
    var v = Pr.hooks.variants[Math.min(layerNo, 4)];
    var tl = flags.timelapse !== false && v.timelapse.length, clog = flags.clog !== false && v.clog.length;
    if (!tl && !clog) return [];
    var zh = z + 0.4;
    var sub = function (s) {
      return s.replace(/\{ZH:3\}/g, zh.toFixed(3)).replace(/\{ZH\}/g, tnum(zh)).replace(/\{CY\}/g, tnum(cy));
    };
    var lines = [].concat(v.pre, tl ? v.timelapse : [], clog ? v.clog : [], v.post).map(sub);
    return lines;
  }

  /** A changed value as the CONFIG_BLOCK holds it: once per slot the line had (a per-filament key on a two-filament
   *  template: "220,220", PLA;PLA, "a b";"a b"), in quotes when Studio would quote it (a value with a space, a separator or a quote). */
  function configValue(was, value) {
    var slots = [], cur = '', q = false, sep = '';
    for (var i = 0; i < was.length; i++) {
      var c = was.charAt(i);
      if (q) { cur += c; if (c === '\\') { cur += was.charAt(++i); } else if (c === '"') q = false; }
      else if (c === '"') { q = true; cur += c; }
      else if (c === ',' || c === ';') { if (!sep) sep = c; if (c === sep) { slots.push(cur); cur = ''; } else cur += c; }
      else cur += c;
    }
    slots.push(cur);
    var quote = function (x) {
      x = String(x);
      return /[\s;,"]/.test(x) ? '"' + x.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"' : x;
    };
    /* a list (a painted project's filaments: one entry a slot): each entry as Studio writes it, joined as the line joins its slots */
    if (Array.isArray(value)) {
      /* Studio joins numbers with ',' and words with ';' (filament_colour = #8E9089;#FFFFFF;#000000, filament_type = PLA;PLA;PLA) */
      var sp = sep || (value.every(function (x) { return /^(-?[\d.]+%?|nil)$/.test(String(x)); }) ? ',' : ';');
      return value.map(quote).join(sp);
    }
    /* a single value Studio did not quote (a plain string option: printer_settings_id = Bambu Lab A1 mini 0.6 nozzle) stays bare */
    if (slots.length < 2 && was.charAt(0) !== '"') return String(value).replace(/\n/g, '\\n');
    var text = quote(value);
    if (slots.length < 2) return text;
    return slots.map(function () { return text; }).join(sep);
  }


  /** The CONFIG_BLOCK: Studio's own for this printer, with NSO's cooling keys put in, and any process
   *  setting the caller changed from the template (`over`, { key: value } - the Slice card's settings). */
  function configLines(Pr, S, over) {
    var map = typeof S.coolingId === 'object' && S.coolingId ? S.coolingId : Cooling.resolveValues(S.coolingId);
    return Pr.configBlock.map(function (l) {
      var m = /^; ([^ =]+) = (.*)$/.exec(l);
      if (m && over && Object.prototype.hasOwnProperty.call(over, m[1])) return '; ' + m[1] + ' = ' + configValue(m[2], over[m[1]]);
      if (!m || !Object.prototype.hasOwnProperty.call(map, m[1])) return l;
      /* NSO's cooling keys on every filament: a painted project's count of them when it brings its list */
      var slots = over && Array.isArray(over.filament_colour) ? over.filament_colour.length : m[2].split(',').length;
      var v = [];
      for (var i = 0; i < slots; i++) v.push(map[m[1]]);
      return '; ' + m[1] + ' = ' + v.join(',');
    });
  }

  /** afterStart with the template filament's own start G-code (everything before Studio's ";VT0" line) replaced by another filament's. */
  function withFilamentStart(afterStart, lines) {
    if (!lines) return afterStart;
    var at = -1;
    for (var i = 0; i < afterStart.length; i++) if (typeof afterStart[i] === 'string' && /^;VT\d/.test(afterStart[i])) { at = i; break; }
    if (at < 0) throw new Error('the printer\'s frozen afterStart has no ";VT0" line to put the filament\'s start G-code before');
    return lines.concat(afterStart.slice(at));
  }

  // ===========================================================================
  // The plan
  // ===========================================================================

  /**
   * Supports on their own layer grid (the slicer's supportLayerMaxMm: object.planes
   * beside res.planes) put into ONE timeline: every height any object prints at,
   * ascending, each object's layers on the heights it has (null elsewhere). A slice
   * with no own grids comes back untouched, so nothing changes for it.
   */
  function alignGrids(res) {
    if (!res.objects.some(function (ob) { return ob.planes; })) return res;
    var key = function (z) { return Math.round(z * 10000); };
    var by = {}, zs = [];
    var add = function (pl, h) { var k = key(pl.printZ); if (!by[k]) { by[k] = { printZ: pl.printZ, h: h }; zs.push(by[k]); } };
    res.planes.forEach(function (pl) { add(pl, pl.h); });
    res.objects.forEach(function (ob) {
      if (!ob.planes) return;
      ob.planes.forEach(function (pl, i) { var L = ob.layers[i]; if (L && L.paths && L.paths.length) add(pl, L.h || pl.h); });
    });
    zs.sort(function (a, b) { return a.printZ - b.printZ; });
    var at = {};
    zs.forEach(function (pl, i) { at[key(pl.printZ)] = i; });
    var objects = res.objects.map(function (ob) {
      var src = ob.planes || res.planes, layers = new Array(zs.length);
      for (var i = 0; i < zs.length; i++) layers[i] = null;
      src.forEach(function (pl, i) {
        var j = at[key(pl.printZ)];
        if (j != null && ob.layers[i]) layers[j] = ob.layers[i];
      });
      var o2 = Object.assign({}, ob, { layers: layers });
      delete o2.planes;
      return o2;
    });
    return Object.assign({}, res, { planes: zs, objects: objects });
  }

  /**
   * @param {object} res    sliceObjects() result
   * @param {object} opts
   *   config   the printer template's project settings (the object)
   *   printer  the printer's frozen blocks (fixtures/print-planner/<id>/frozen.json)
   *   cooling  a cooling profile id (default NSO's default) or the resolved keys
   *   hooks    { spaghetti, timelapse, clog }: false leaves one out; default as the template
   *   labelIds the objects' label ids (default 1001, 1002 ...)
   *   configOver  { key: value } process settings changed from the template (already in `config`), written into the CONFIG_BLOCK
   *   filamentStart  the filament's own start G-code, expanded (lines): it replaces the template filament's, which opens afterStart
   *   tempSteps   { stepC, bandMm }: the nozzle temperature changes by stepC at every bandMm of height (see the head of this file)
   *   bridgeTemp  the nozzle temperature a layer's bridges print at, changed at the printer's park (see the head of this file)
   *   bridgeTempFrom  a layer number (the first is 1): from it to the top every layer prints at bridgeTemp
   * @returns {{ok, reason, gcode, layers, stats, settings, labels}}
   */
  /**
   * A PART AT A TIME, SO MANY LAYERS A VISIT (opts.visitLayers; the owner, 2027-01-01, Calibrate's cooling tiles: "each piece should get
   * it's full sparse print layers before switching to the next one" ... "these things could probably print one tile at a time, as long as
   * the order is front of plate rows to back. It's the back end of the hotend that had the step back marking around layer 10 ... Everything
   * else was 20 layers safe on the mini, so we marked 18 for the cascade cap"). The slice's layers re-cut into visits: the first `keep`
   * layers as they are (every part, a layer at a time: the first layers and their fan), then the rest `cap` layers at a go - the front
   * row's parts first, left to right, each printing its `cap` layers before the head goes to the next; then the next `cap` the same way.
   * No part ever stands more than `cap` layers over the one being printed, and the taller ones are in front of the head or beside it,
   * never behind. Each visit's layer is a layer of its own in the file (plane.visitFrom: the height the head comes down from).
   * Returns res itself when there is nothing to re-cut (one part, supports, or no layers past `keep`).
   */
  function visitRuns(res, cap, keep) {
    cap = Math.max(1, Math.min(18, Math.round(cap))); keep = Math.max(1, Math.round(keep) || 1);
    var objs = res.objects, has = function (ob, pi) { var L = ob.layers[pi]; return !!(L && L.paths && L.paths.length); };
    var parts = [];
    objs.forEach(function (ob, oi) { if (ob.role === 'support') parts = null; else if (parts && ob.role !== 'brim' && ob.layers.some(function (L) { return L && L.paths && L.paths.length; })) parts.push(oi); });
    if (!parts || parts.length < 2) return res;
    var printing = [];
    for (var pi = 0; pi < res.planes.length; pi++) if (objs.some(function (ob) { return has(ob, pi); })) printing.push(pi);
    if (printing.length <= keep) return res;
    /* front rows first, each left to right: a part's place is the middle of its first layer */
    var mid = {}, boxes = [];
    parts.forEach(function (oi) {
      var L = objs[oi].layers.filter(function (q) { return q && q.paths && q.paths.length; })[0], x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      L.paths.forEach(function (p) { p.pts.forEach(function (q) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }); });
      mid[oi] = [(x0 + x1) / 2, (y0 + y1) / 2]; boxes.push([x0 - 0.3, y0 - 0.3, x1 + 0.3, y1 + 0.3]);
    });
    var order = parts.slice().sort(function (a, b) { return Math.abs(mid[a][1] - mid[b][1]) > 5 ? mid[a][1] - mid[b][1] : mid[a][0] - mid[b][0]; });
    var planes = [], layers = objs.map(function () { return []; });
    var add = function (pi, only, from) {
      var pl = Object.assign({}, res.planes[pi]);
      if (from > pl.printZ) pl.visitFrom = from;
      planes.push(pl);
      objs.forEach(function (ob, oi) { layers[oi].push(only == null || only === oi ? ob.layers[pi] : null); });
    };
    printing.slice(0, keep).forEach(function (pi) { add(pi, null, 0); });
    var rest = printing.slice(keep), zNow = res.planes[printing[keep - 1]].printZ;
    for (var c = 0; c < rest.length; c += cap) {
      var chunk = rest.slice(c, c + cap);
      order.forEach(function (oi) {
        chunk.forEach(function (pi) { if (!has(objs[oi], pi)) return; add(pi, oi, zNow); zNow = res.planes[pi].printZ; });
      });
      /* (what is no part's own on these layers - a brim - after them) */
      chunk.forEach(function (pi) { objs.forEach(function (ob, oi) { if (order.indexOf(oi) < 0 && has(ob, pi)) { add(pi, oi, zNow); zNow = res.planes[pi].printZ; } }); });
    }
    return Object.assign({}, res, { planes: planes, objects: objs.map(function (ob, oi) { return Object.assign({}, ob, { layers: layers[oi] }); }), visits: { cap: cap, keep: keep, order: order, boxes: boxes } });
  }

  function plan(res, opts) {
    opts = opts || {};
    if (!res || !res.ok) return { ok: false, reason: 'nothing to plan: ' + (res && res.reason || 'no slice') };
    res = alignGrids(res);
    if (!opts.config) return { ok: false, reason: 'the printer template\'s project settings (opts.config) are required' };
    if (!opts.printer) return { ok: false, reason: 'the printer\'s frozen start / end (opts.printer) is required' };
    var Pr = nozzleFrozen(opts.printer, opts.config);
    var cooling = opts.cooling == null ? Cooling.DEFAULT_PROFILE_ID : opts.cooling;
    var S = settingsFrom(opts.config, cooling);
    S.coolingId = cooling;
    /* HANGING WALL SPEED (opts.hangSpeed, docs/FILAMENTS.md): a wall that hangs over open air from end to end (the slicer's path.span) prints
       at the bridge's speed, as Studio's does; a filament can slow it on its own (CR-TPU: the owner's tower level of 2026-11-15, its front lip
       sagging at 42 mm/s). Never faster than the bridge's speed, and the max flow still holds it. */
    var coolWait = opts.coolWait > 0 ? +opts.coolWait : 0;
    /* FLOW TEST (opts.flowTest { start, step, bandMm }, mm^3/s): a max-volumetric tower from any model - after the first layer every line of a
       layer prints at exactly start + step x (its band), its band the printZ over bandMm, whatever the feature's speed or the filament's max flow,
       with no slowing for the layer's time. Where the walls start to go matte, thin or gappy is where the hotend stops keeping up (the owner's
       PETG, 2026-11-25: a smaller print than Studio's own test). */
    var flowTest = opts.flowTest && +opts.flowTest.start > 0 && +opts.flowTest.bandMm > 0
      ? { start: +opts.flowTest.start, step: +opts.flowTest.step || 0, bandMm: +opts.flowTest.bandMm } : null;
    var flowBands = [];
    /* CALIBRATION (docs/CALIBRATION.md; the Print card's Calibrate section). Each is off unless asked for:
         fanTest { start, step, bandMm } (%): the part fan of every layer from the first the filament lets it run on, fixed at start + step x
                  (its band) - overhangs and bridges included, whatever the layer's time says. Where the walls stop bonding (snap the tower by
                  hand) is too much fan for this filament.
         paTest { start, step, bandMm } (K): the pressure advance of every layer after the first at start + step x (its band), an M900 at the
                  layer change, every line at one speed (PA_TEST_FLOW of the filament's max flow, no layer-time slowing). The band whose corners are
                  sharpest and fullest is the filament's K.
         pressureAdvance (K): one M900 at the first layer, the filament's dialed-in value, over the printer's own flow dynamics calibration.
         objectFlow [multiplier per object]: an object's extrusion times its own multiplier on top of the flow ratio - the flow-ratio squares. */
    var bandOf = function (t, lo, hi, dp) {
      return t && +t.bandMm > 0 && isFinite(+t.start) ? { start: +t.start, step: +t.step || 0, bandMm: +t.bandMm, lo: lo, hi: hi, dp: dp } : null;
    };
    var fanTest = bandOf(opts.fanTest, 0, 100, 0), paTest = bandOf(opts.paTest, 0, 2, 4);
    /* retractTest { start, step, bandMm } (mm): the retraction length of every layer at start + step x (its band) - the strings and the
       blobs where the nozzle starts again, band by band (the owner, 2026-12-04: the P1S's marks are all where it lifts and moves) */
    var retractTest = bandOf(opts.retractTest, 0, 10, 2), retractBands = [];
    /* WALL SPEED TESTS (outerSpeedTest / innerSpeedTest { start, step, bandMm }, mm/s; the owner, 2026-12-16: "find where quality starts to
       drift exactly"): every outer (inner) wall line of a layer after the first at start + step x (its band), no layer-time slowing - the rest
       of the layer at its own speeds. A band asks no more than the printer's top speed or the filament's max flow over the wall's bead: past
       either it is held there, said in the G-code and the stats (held), so a band that printed alike is not read as a speed */
    var wallTests = [['outerSpeedTest', 'Outer wall', 'outer'], ['innerSpeedTest', 'Inner wall', 'inner']].map(function (w) {
      var t = bandOf(opts[w[0]], 1, 2000, 0);
      return t ? { key: w[0], feature: w[1], word: w[2], t: t, bands: [] } : null;
    }).filter(Boolean);
    var bandValue = function (t, pl) {
      var v = t.start + t.step * Math.floor((pl.printZ - pl.h + 1e-6) / t.bandMm);
      return +Math.max(t.lo, Math.min(t.hi, v)).toFixed(t.dp);
    };
    var fanBands = [], paBands = [];
    var notePush = function (list, v, pl, n) {
      var lb = list[list.length - 1];
      if (!lb || lb.value !== v) list.push({ value: v, fromZ: +(pl.printZ - pl.h).toFixed(3), toZ: +pl.printZ.toFixed(3), layerFrom: n });
      else lb.toZ = +pl.printZ.toFixed(3);
      return !lb || lb.value !== v;
    };
    var paK = opts.pressureAdvance != null && isFinite(+opts.pressureAdvance) && +opts.pressureAdvance >= 0 ? Math.min(2, +opts.pressureAdvance) : null;
    var paLine = function (k) { return 'M900 K' + (+k).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0') + ' L1000 M10'; };
    /* FIRST LAYER FLOW (opts.firstLayerFlow, a multiplier): the first layer's extrusion only, on top of the flow ratio - what the Calibrate
       first-layer squares settle (a first layer is squished onto the plate, the rest onto plastic; one ratio does not suit both) */
    /* ...the opts' value, else Studio's own key (initial_layer_flow_ratio: a dev-mode setting in Bambu Studio, 1 in every template) */
    var cfgNum = function (k) { var v = opts.config[k]; if (Array.isArray(v)) v = v[0]; v = parseFloat(v); return isFinite(v) && v > 0 ? v : 1; };
    var firstK = opts.firstLayerFlow > 0 ? +opts.firstLayerFlow : cfgNum('initial_layer_flow_ratio');
    firstK = Math.abs(firstK - 1) > 1e-9 ? Math.max(0.3, Math.min(3, firstK)) : 1;      /* (wide: a first layer locked at ratio 1 is 1.9 of a 0.52 one) */
    /* TOP SURFACE FLOW (opts.topSurfaceFlow, else Studio's top_solid_infill_flow_ratio): the top surface's extrusion only, on top of the flow
       ratio - the topmost layer's finish without touching the walls and infill (the owner, 2026-12-02: Studio's dev mode shows it) */
    var topK = opts.topSurfaceFlow > 0 ? +opts.topSurfaceFlow : cfgNum('top_solid_infill_flow_ratio');
    topK = Math.abs(topK - 1) > 1e-9 ? Math.max(0.5, Math.min(1.5, topK)) : 1;
    /* the Calibrate squares whose top surface alone is their test (objectTopFlow: a multiplier per object) */
    var objTop = Array.isArray(opts.objectTopFlow) ? opts.objectTopFlow.map(function (m) { m = +m; return m > 0 && isFinite(m) ? m : 1; }) : null;
    /* objectFan [% per object, null: none]: an object's part fan fixed at its own %, from the layer the filament first runs the fan - over the
       layer's, an overhang's, a bridge's and a wave's (the owner, 2026-12-08: fan per part, PETG Matte's adhesion tiles); a fan test over all */
    /* objectRetract [mm per object, null: the plate's] - a part's own retraction length (Calibrate's retraction cones, one set a length:
       the owner, 2026-12-31). Each path retracts and primes at its own object's length: the hops between a set's cones are all at that
       set's, and the one hop that leaves a set for the next is at the next set's */
    var objRetract = Array.isArray(opts.objectRetract) ? opts.objectRetract.map(function (v) { return v == null || !isFinite(+v) || +v < 0 ? null : Math.min(10, +v); }) : null;
    if (objRetract && !objRetract.some(function (v) { return v != null; })) objRetract = null;
    var objRetractNow = null, objRetractBase = null;
    /* objectBridgeFlow [per object, null: the plate's]: a part's own bridge flow (the owner, 2027-01-01, Calibrate's bridge flow frames) */
    S.objBridgeFlow = Array.isArray(opts.objectBridgeFlow) && opts.objectBridgeFlow.some(function (v) { return v > 0; }) ? opts.objectBridgeFlow.map(function (v) { return v > 0 && isFinite(+v) ? Math.max(0.3, Math.min(2, +v)) : null; }) : null;
    /* Z OFFSET (the Print card's Z offset row, and a part's own: the owner, 2026-12-31 - "a set of discs each with their own z offset ... I
       wasn't sure if it could be done or needed to be a g-code command for the whole plate"): every Z the print's body moves to is written
       this much higher (+) or lower (-), mm - opts.zOffset the plate's, opts.objectZOffset [mm per object, null: the plate's] a part's own.
       A part with another offset than the one before it is moved to at the higher of the two, and the head set to the part's own height
       only there, before its first line (zLine). The start and end blocks, the layer comments and the clock are as without it. */
    var zPlate = isFinite(+opts.zOffset) ? Math.max(-1, Math.min(1, +opts.zOffset)) : 0;
    var zObj = Array.isArray(opts.objectZOffset) ? opts.objectZOffset.map(function (v) { return v == null || !isFinite(+v) ? null : Math.max(-1, Math.min(1, +v)); }) : null;
    if (zObj && !zObj.some(function (v) { return v != null; })) zObj = null;
    var ZS = zPlate || zObj ? { on: false, off: zPlate, pending: null, want: zPlate, nominal: null } : null;
    var objFan = Array.isArray(opts.objectFan) ? opts.objectFan.map(function (v) { return v == null || !isFinite(+v) || +v < 0 ? null : Math.min(100, +v); }) : null;
    if (objFan && !objFan.some(function (v) { return v != null; })) objFan = null;
    /* objectFirstFan [% per object, null: the filament's]: the fan an object's first layers get, the layers the filament holds its own fan
       back (close_fan_the_first_x_layers) - Calibrate's Cooling: first layers tiles, each its own (the owner, 2026-12-08) */
    var objFirst = Array.isArray(opts.objectFirstFan) ? opts.objectFirstFan.map(function (v) { return v == null || !isFinite(+v) || +v < 0 ? null : Math.min(100, +v); }) : null;
    if (objFirst && !objFirst.some(function (v) { return v != null; })) objFirst = null;
    /* objectPA [K per object, null: none] - the PA line test (Calibrate's follow-up to the tower, after Bambu Studio's): each line its own
       K, an M900 before it; its first and last quarter slow, its middle half fast (PA_TEST_FLOW of the max flow, as the tower), at the outer
       wall's acceleration, on any layer - the K that keeps the line one width through both speed changes is the one */
    var objPA = Array.isArray(opts.objectPA) ? opts.objectPA.map(function (v) { return v == null || !isFinite(+v) || +v < 0 ? null : Math.min(2, +v); }) : null;
    if (objPA && !objPA.some(function (v) { return v != null; })) objPA = null;
    /* ...on the line object's top layer only: the line laid on a pad of its own (the owner, 2026-12-09: the lines on the textured sheet were
       hard to read) - the pad under it prints as any part, at the locked K */
    var objPATop = objPA ? res.objects.map(function (ob) { var t = -1; (ob.layers || []).forEach(function (L, j) { if (L && L.paths && L.paths.length) t = j; }); return t; }) : null;
    var objFlow = Array.isArray(opts.objectFlow) ? opts.objectFlow.map(function (m) { m = +m; return m > 0 && isFinite(m) ? m : 1; }) : null;
    /* objectSmallPerim [{ speed: '35%' or mm/s, r: mm } per object, null: the plate's] - small_perimeter_speed / _threshold a part's own
       (Calibrate's small perimeters swatches: pins and holes, each swatch its speed) */
    S.objSmallPerim = Array.isArray(opts.objectSmallPerim) ? opts.objectSmallPerim.map(function (v) {
      return v && +v.r >= 0 && v.speed != null && parseFloat(v.speed) > 0 ? { speed: String(v.speed), r: +v.r } : null;
    }) : null;
    if (S.objSmallPerim && !S.objSmallPerim.some(Boolean)) S.objSmallPerim = null;
    /* INTERFACE WAIT (opts.interfaceWait, s): before the first layer of a part laid over a support's top (its last Support interface layer), a
       wait off the part, the fan on, so the interface has set before the part goes down on it (the owner's CR-TPU shelves, 2026-11-25: peeling
       is easy at every gap; the question is how clean). One wait at each such layer, whatever the number of supports under it. */
    var ifaceWait = opts.interfaceWait > 0 ? +opts.interfaceWait : 0, ifaceAt = {}, ifaceStat = [];
    /* THE COOL PILLAR (opts.coolPillarObj: the index of the app's pillar object): printed first on each layer, the wait spent over it */
    /* PAUSE AT (opts.pauseAt: heights, mm): before the first layer at or over each, the nozzle retracts, lifts 5 mm, goes to the printer's park
       (the A1 mini's purge spot; elsewhere the plate's back-left corner) and the printer pauses (Bambu's machine_pause_gcode, M400 U1) - for
       the owner's steady chuck, set over a thin stem by hand; the layer's own travel brings the nozzle back down */
    var pauseAt = (opts.pauseAt || []).map(Number).filter(function (h) { return h > 0; }).sort(function (a, b) { return a - b; }), pauseK = 0, pauseStat = [];
    var pillarObj = opts.coolPillarObj != null && opts.coolPillarObj >= 0 ? +opts.coolPillarObj : -1;
    /* PRINT SPEED (opts.speedPct, %): every line of every layer but the first at this share of its own speed, the filament's max flow still
       holding it, before the layer's cooling slowdown - the whole print faster or slower in one row */
    var speedK = opts.speedPct > 0 && Math.abs(opts.speedPct - 100) > 1e-9 ? Math.max(0.1, Math.min(3, opts.speedPct / 100)) : 1;
    /* SPEED RAMP (opts.speedRamp, % a layer): the cooling slowdown eased in and out - no layer's speed cap more than this over its
       neighbour's, so the print slows down over the layers before a small one and speeds up again over the layers after, rather than dropping
       to a crawl on one layer and jumping back. The owner's small CR-TPU prints, 2026-11-30: the cool waits and the pillar ruined them - the filament
       oozing while the nozzle hung still; the print has to keep moving, slower or faster, in increments. */
    var speedRamp = opts.speedRamp > 0 ? Math.min(1, +opts.speedRamp / 100) : 0;
    function scaleSpeeds(items, first) {
      if (speedK === 1 || first) return;
      items.forEach(function (it) {
        var vCap = S.filament.maxVolumetric > 0 && it.bead && it.bead.area > 0 ? S.filament.maxVolumetric / it.bead.area : Infinity;
        it.v = speedK > 1 ? Math.min(it.v * speedK, Math.max(it.v, vCap)) : it.v * speedK;
      });
    }
    S.speed.hang = opts.hangSpeed > 0 ? Math.min(+opts.hangSpeed, S.speed.bridge) : S.speed.bridge;
    var F = S.filament, R = S.retract;
    var filA = Math.PI * F.diameter * F.diameter / 4;

    if (res.objects.length > 64) return { ok: false, reason: 'M624\'s mask holds 64 objects; the plate has ' + res.objects.length };
    /* a plate the filament is not made for: its preset gives that plate no bed temperature (Bambu's PETG on the Cool Plate: 0) */
    if (!(S.temp.bedInitial > 0)) return { ok: false, reason: S.filament.type + ' has no bed temperature for the ' + S.temp.bedType + ' (its preset is not made for that plate): pick another plate, or set a bed temperature' };
    var box = firstLayerBox(res);
    if (!box) return { ok: false, reason: 'nothing prints on the first layer' };
    var bed = Pr.bed;
    if (box.x < 0 || box.y < 0 || box.x + box.w > bed.x || box.y + box.h > bed.y) {
      return { ok: false, reason: 'the first layer (' + box.x.toFixed(1) + ',' + box.y.toFixed(1) + ' to ' + (box.x + box.w).toFixed(1) +
        ',' + (box.y + box.h).toFixed(1) + ') is not on the ' + Pr.printer + '\'s ' + bed.x + ' x ' + bed.y + ' mm bed' };
    }
    /* every layer, not only the first: a piece that floats above the plate prints nothing on layer 1, and the owner's stars (36 pieces, most
       of them left off to the side of the bed) came out with layers 2-8 out at X 1705 - a file Bambu Studio opens but will not print */
    var all = layersBox(res);
    if (all.x < 0 || all.y < 0 || all.x + all.w > bed.x || all.y + all.h > bed.y) {
      return { ok: false, reason: 'the print (' + all.x.toFixed(1) + ',' + all.y.toFixed(1) + ' to ' + (all.x + all.w).toFixed(1) +
        ',' + (all.y + all.h).toFixed(1) + ') reaches past the ' + Pr.printer + '\'s ' + bed.x + ' x ' + bed.y + ' mm bed' };
    }
    /* a part at a time (visitRuns): one filament, no tower, no vase */
    if (opts.visitLayers > 0 && !opts.vase && !res.objects.some(function (ob) { return ob.slot > 0 || (ob.layers || []).some(function (L) { return L && (L.slot > 0 || (L.paths || []).some(function (p) { return p.slot > 0; })); }); })) res = visitRuns(res, opts.visitLayers, Math.max(1, S.fan.closeFirst || 1));
    // the layers that print, in order
    var printing = [];
    for (var pi = 0; pi < res.planes.length; pi++) {
      if (res.objects.some(function (ob) { var Lr = ob.layers[pi]; return Lr && Lr.paths.length; })) printing.push(pi);
    }
    var top = res.planes[printing[printing.length - 1]].printZ;
    /* ...a layer with beads laid above it (path.waveLift: a tie, a strip built with a wave) is as tall as the highest of them: the last lift and
       the end routine's "lower z a little" clear what was built, not the layer it was built from */
    printing.forEach(function (pi) {
      res.objects.forEach(function (ob) { var Lr = ob.layers[pi]; if (Lr) Lr.paths.forEach(function (p) { if (p.waveLift > 0 && res.planes[pi].printZ + p.waveLift > top) top = res.planes[pi].printZ + p.waveLift; }); });
    });
    if (ifaceWait) {
      var tops = [];
      res.objects.forEach(function (ob) {
        if (ob.role !== 'support') return;
        ob.layers.forEach(function (L, j) {
          if (!L || !L.paths || !L.paths.some(function (p) { return p.feature === 'Support interface'; })) return;
          /* the support's next layer with lines (on its own grid the shared list has the part's planes between) */
          var up = null;
          for (var jn = j + 1; jn < ob.layers.length; jn++) if (ob.layers[jn] && ob.layers[jn].paths && ob.layers[jn].paths.length) { up = ob.layers[jn]; break; }
          if (up && up.paths.some(function (p) { return p.feature === 'Support interface'; })) return;
          tops.push(L.printZ != null ? L.printZ : res.planes[j].printZ);
        });
      });
      tops.forEach(function (zt) {
        for (var q = 0; q < printing.length; q++) {
          var plq = res.planes[printing[q]];
          if (plq.printZ - plq.h < zt - 1e-6) continue;
          if (res.objects.some(function (ob) { var Lq = ob.layers[printing[q]]; return ob.role !== 'support' && ob.role !== 'brim' && Lq && Lq.paths && Lq.paths.length; })) { ifaceAt[q] = true; }
          break;
        }
      });
    }
    var seamAt = {};
    res.objects.forEach(function (ob) {
      if (!ob.slab) return;
      var zTop = null;
      printing.forEach(function (li, q) { var L = ob.layers[li]; if (L && L.paths && L.paths.length) { seamAt[q] = true; zTop = res.planes[li].printZ; } });
      if (zTop == null) return;
      for (var q = 0; q < printing.length; q++) { var pq = res.planes[printing[q]]; if (pq.printZ - pq.h > zTop) { seamAt[q] = true; break; } }
    });
    if (top > bed.z) return { ok: false, reason: 'the print is ' + top.toFixed(1) + ' mm tall; the ' + Pr.printer + ' prints ' + bed.z + ' mm' };
    var vals = { bedType: S.temp.bedType, nozzle: S.temp.nozzleInitial, nozzleT: S.temp.nozzle, bed: S.temp.bedInitial, bedMax: Math.max(S.temp.bed, S.temp.bedInitial), box: box,
                 cy: box.y + box.h / 2, maxZ: top,
                 filamentType: F.type, flushV: F.flushVolumetric, flushT: F.flushTemp, ow: F.outerWallVolumetric };
    // ---- the temperature steps: each printing layer's nozzle temperature (the first layer keeps its own)
    var steps = opts.tempSteps && +opts.tempSteps.stepC && +opts.tempSteps.bandMm > 0
      ? { stepC: +opts.tempSteps.stepC, bandMm: +opts.tempSteps.bandMm } : null;
    var layerTemp = function (pl) {
      if (!steps) return S.temp.nozzle;
      return S.temp.nozzle + Math.floor((pl.printZ - pl.h + 1e-6) / steps.bandMm) * steps.stepC;
    };
    var bridgeT = opts.bridgeTemp != null && isFinite(+opts.bridgeTemp) ? +opts.bridgeTemp : null;
    if (bridgeT != null) {
      if (bridgeT < S.temp.rangeLow || bridgeT > S.temp.rangeHigh) {
        return { ok: false, reason: 'the bridge temperature is ' + bridgeT + ' \u00b0C; this filament prints between ' + S.temp.rangeLow + ' and ' + S.temp.rangeHigh + ' \u00b0C.' };
      }
    }
    var bridgeStat = { temp: bridgeT, changes: 0, layers: 0 };
    /* THE WAVE TEMPERATURE (opts.waveTemp; the Unlayered Slicer's wave_overhang_nozzle_temp, 0: off). The owner's JAYO PETG 30 mm reach
       (2026-12-04): the one-strand wave sheet cupped up toward its free end while it was laid - the nozzle at 240 C hanging over the
       strands it had just laid, at 2 mm/s, kept their tops hot, so they set last and shrank last. The layers holding waves print at this
       nozzle temperature, changed on the fly as the bridge temperature is (an M104 a layer early, back at the layer after). */
    var waveCfg = (function () {                                  /* the row writes Studio's key (configOver); opts.waveTemp, a caller's own */
      var o = opts.configOver && opts.configOver.wave_overhang_nozzle_temp, c = opts.config && opts.config.wave_overhang_nozzle_temp;
      var v = o != null ? o : c; v = Array.isArray(v) ? v[0] : v; return +v || 0;
    })();
    var waveT = +opts.waveTemp > 0 ? +opts.waveTemp : waveCfg > 0 ? waveCfg : null;
    /* (never refused between the filament's range and the nozzle temperature the print already runs at: the owner, 2026-12-21, the nozzle
       dialed in at 240 on a 190 - 230 filament, the wave temperature lowered to 235 - "I was already printing out of range, and now that I
       try to move a little closer, it fails") */
    var waveLo = Math.min(S.temp.rangeLow, S.temp.nozzle), waveHi = Math.max(S.temp.rangeHigh, S.temp.nozzle);
    if (waveT != null && (waveT < waveLo || waveT > waveHi)) {
      return { ok: false, reason: 'the wave temperature is ' + waveT + ' \u00b0C; this filament prints between ' + waveLo + ' and ' + waveHi + ' \u00b0C.' };
    }
    var waveLayer = waveT == null ? [] : printing.map(function (li0, pj0) {
      return pj0 > 0 && res.objects.some(function (ob) { var Lr = ob.layers[li0]; return Lr && Lr.paths.some(function (pth) { return pth.wave; }); });
    });
    var fanWaits = 0;
    var waveStat = { temp: waveT, layers: waveLayer.filter(Boolean).length, changes: 0 };
    var npStat = { layers: 0, lines: 0 };
    res.objects.forEach(function (ob) { ob.layers.forEach(function (L) { if (L && L.nonplanar && L.paths && L.paths.length) npStat.layers++; }); });
    var waitStat = { seconds: coolWait, layers: 0, total: 0 };
    /* THE STRETCH (the owner's print, 2026-11-14: cooled for the bridge lines, back up for the fill beside and over them, layer after layer).
       A layer with bridges prints whole at the bridge temperature - its walls over the gap and the fill beside the bridge too - and so do the
       BRIDGE_TEMP_COVER layers over it, which are laid straight onto the bridge. Stretches a few layers apart are one. So the nozzle changes
       once going in and once coming out, both at a layer change. */
    var coldLayer = [];
    if (bridgeT != null) {
      var hasBridge = printing.map(function (li0, pj0) {
        if (pj0 === 0) return false;
        var len = 0;
        res.objects.forEach(function (ob) {
          var Lr = ob.layers[li0];
          /* a bridge over open air (the slicer's path.free): one over sparse infill is held from below and prints well hot */
          if (Lr) Lr.paths.forEach(function (pth) { if (pth.feature === 'Bridge' && pth.free) len += pathLength(pth.closed ? pth.pts.concat([pth.pts[0]]) : pth.pts); });
        });
        return len >= BRIDGE_TEMP_MIN_MM;
      });
      var lastB = -Infinity;
      hasBridge.forEach(function (hb, pj0) {
        if (hb) {
          if (pj0 - lastB <= BRIDGE_TEMP_COVER + BRIDGE_TEMP_JOIN) for (var f0 = Math.max(0, lastB); f0 < pj0; f0++) coldLayer[f0] = true;
          lastB = pj0; bridgeStat.layers++;
        }
        coldLayer[pj0] = hb || pj0 - lastB <= BRIDGE_TEMP_COVER;
      });
      /* FROM A LAYER ON (opts.bridgeTempFrom, the card's "from layer"; Bambu's layer numbers, the first is 1): every layer from there to the
         top prints at the bridge temperature - one change in, none out. The owner's CR-TPU tower level (2026-11-15): 235 for the walls under
         the roof, 215 from the layer after the cone's tip through the bridge and the roof. */
      var fromL = +opts.bridgeTempFrom;
      if (fromL >= 2) for (var fl = fromL - 1; fl < printing.length; fl++) coldLayer[fl] = true;
    }
    var bands = [];
    if (steps) {
      for (var bi = 1; bi < printing.length; bi++) {
        var bpl = res.planes[printing[bi]], bt = layerTemp(bpl);
        if (!bands.length || bands[bands.length - 1].temp !== bt) bands.push({ temp: bt, fromZ: +(bpl.printZ - bpl.h).toFixed(4), layer: bi + 1 });
      }
      /* (a temperature test's steps may climb past the filament's stated top to the hotend's limit, to find where it stops printing well - the
         owner, 2026-12-10; under its bottom they are refused) */
      var bad = bands.filter(function (b) { return b.temp < S.temp.rangeLow || b.temp > Math.max(S.temp.rangeHigh, HOTEND_MAX_C); })[0];
      if (bad) {
        return { ok: false, reason: 'the temperature steps reach ' + bad.temp + ' \u00b0C at ' + bad.fromZ + ' mm; this filament prints between ' +
          S.temp.rangeLow + ' and ' + S.temp.rangeHigh + ' \u00b0C (a test may go on to the hotend\'s ' + HOTEND_MAX_C + '). Change the start temperature, the step or the band height.' };
      }
    }
    var hooks = opts.hooks || {};
    var flags = { spaghetti: hooks.spaghetti !== false, timelapse: hooks.timelapse !== false, clog: hooks.clog !== false };
    /* THE LAYER HOOK BLOCKS (NSO's nso_layer_hook_blocks, the card's row - off there by default since 2026-12-07; here, with no key, as Studio writes them): off, neither the timelapse
       photo nor the nozzle-clog check is written, in any layer. Both are gated on the printer (timelapse recording, Nozzle Clumping Detection)
       and skip themselves when those are off - but the retraction, wipe, lift and travel back around them are not, and on the A1 mini they
       came after the layer's first run of walls: a mid-layer stop for nothing, on the wave layer right after its first strand (the owner,
       2026-12-04: "always wiping at a bad spot or dragging a string back in for a meaningless pause and travel") */
    if (num(opts.config || {}, 'nso_layer_hook_blocks', 1) === 0) { flags.timelapse = false; flags.clog = false; }

    var nObj = res.objects.length;
    var labelled = nObj > 1;                       // Studio labels objects when the plate has more than one
    var ids = res.objects.map(function (o, i) { return opts.labelIds && opts.labelIds[i] != null ? opts.labelIds[i] : 1001 + i; });
    var allMask = objectMask(res.objects.map(function (o, i) { return i; }));
    var idList = ids.join(',');

    /* MULTI-COLOUR (docs/MULTICOLOR.md): a layer of an object carries the filament slot it prints with (L.slot, 0-based; the app sets it from
       the piece's paint). With more than one slot, or one that is not the first, the print changes filament the way Studio's does: its own
       change block (the template's change_filament_gcode) with the purge from its table, at the layer change or between two objects. */
    var usedSlots = {};
    var slotsOf = function (L) { var o2 = {}; L.paths.forEach(function (p) { o2[p.slot != null ? p.slot : (L.slot || 0)] = 1; }); return Object.keys(o2).map(Number); };
    res.objects.forEach(function (ob) { ob.layers.forEach(function (L) { if (L && L.paths && L.paths.length) slotsOf(L).forEach(function (k) { usedSlots[k] = 1; }); }); });
    var MC = (Object.keys(usedSlots).length > 1 || !usedSlots[0]) ? multiColour(opts.config, res, Pr, S) : null;
    if (MC && MC.error) return { ok: false, reason: MC.error };
    /* the extruder's offset (the P1S template's extruder_offset is 0x2): Studio writes every move of the print that far back, the bed-mesh box
       not (the owner's 3-colour pyramid: printed 2 mm below its G29 box, in Y); custom blocks are the printer's own coordinates */
    var OFF = extruderOffset(opts.config);
    var gx = function (v) { return fx(v - OFF.x); }, gy = function (v) { return fx(v - OFF.y); };
    var hookAtStart = !!HOOK_AT_LAYER_START[Pr.id];
    /* THE PRIME TOWER (primeTower): when the project has it on and the plate changes filament; written for the P1S's layer change so far */
    var TW = null, towerNote = null, colourPlan = null;
    if (MC) {
      /* THE ORDER OF THE COLOURS (Studio's reorder_filaments_for_minimum_flush_volume): each layer's filaments in the order that purges the
         least over it and the next layer, from the one loaded - the owner's Gulf logo: white; white grey black; black grey white; white grey
         black; black white grey; black grey, as Studio's */
      var layerSets = printing.map(function (li0) {
        var seen = {};
        res.objects.forEach(function (ob) { var Lr = ob.layers[li0]; if (Lr && Lr.paths && Lr.paths.length) slotsOf(Lr).forEach(function (k) { seen[k] = 1; }); });
        return Object.keys(seen).map(Number).sort(function (a, b) { return a - b; });
      });
      colourPlan = orderColours(MC.flushMatrix, layerSets, null);
      if (colourPlan[0] && colourPlan[0].length) MC.initial = colourPlan[0][0];
      var curC = MC.initial; MC.total = 0;
      colourPlan.forEach(function (sq) { sq.forEach(function (sl) { if (sl !== curC) { MC.total++; curC = sl; } }); });
      var objBoxes = res.objects.map(function (ob) {
        var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        ob.layers.forEach(function (Lr) { if (Lr && Lr.paths) Lr.paths.forEach(function (p) { var hw = (p.width || 0.5) / 2; p.pts.forEach(function (q) {
          if (q[0] - hw < b.x0) b.x0 = q[0] - hw; if (q[0] + hw > b.x1) b.x1 = q[0] + hw; if (q[1] - hw < b.y0) b.y0 = q[1] - hw; if (q[1] + hw > b.y1) b.y1 = q[1] + hw; }); }); });
        return b;
      }).filter(function (b) { return isFinite(b.x0); });
      var tw = primeTower(opts.config, S, MC, printing.map(function (li0) { return res.planes[li0]; }), colourPlan, objBoxes, bed, OFF);
      if (tw && tw.error) return { ok: false, reason: tw.error };
      TW = tw;
    }
    if (TW) {
      /* the bed-mesh box takes the tower and its brim in (Studio's G29 on the pyramid with the tower: X56.5786, from the brim's edge) */
      var bx1 = Math.max(box.x + box.w, TW.box.x1), by1 = Math.max(box.y + box.h, TW.box.y1);
      box.x = +Math.min(box.x, TW.box.x0).toFixed(4); box.y = +Math.min(box.y, TW.box.y0).toFixed(4);
      box.w = +(bx1 - box.x).toFixed(4); box.h = +(by1 - box.y).toFixed(4);
      vals.cy = box.y + box.h / 2;
    }

    // ---- the writer: every line with the print's clock at that line
    var W = { lines: [] };
    var put = function (l) { if (ZS && ZS.on && typeof l === 'string') l = zLine(l); W.lines.push(l); };
    var zAt = function (z, off) { return fx(Math.max(0.02, z + off)); };
    var zLine = function (l) {
      if (!/^G[0-3]\b/.test(l)) return l;
      var code = l.split(';')[0];
      if (ZS.pending != null && /\sE\d*\.?\d/.test(code)) {           /* the part's first plastic (E is relative: a prime or a line) */
        ZS.off = ZS.pending; ZS.pending = null;
        if (ZS.nominal != null && !/\sZ-?\d*\.?\d/.test(code)) W.lines.push('G1 Z' + zAt(ZS.nominal, ZS.off));
      }
      var m = /\sZ(-?\d*\.?\d+)/.exec(code);
      if (!m) return l;
      ZS.nominal = +m[1];
      return l.replace(m[0], ' Z' + zAt(ZS.nominal, ZS.pending != null ? Math.max(ZS.off, ZS.pending) : ZS.off));
    };
    var st = { nozzleT: S.temp.nozzleInitial, x: null, y: null, z: 0, fan: null, layerFan: null, aux: null, A: null, feature: null, lw: null, lh: null, retracted: false,
               openObj: -1, objId: -1, pending: null, extruded: 0, slot: MC ? MC.initial : 0, retractLen: null, bySlot: {} };
    /** M204 only when the acceleration changes, as Studio writes it. */
    var accel = function (a) { var v = fmt(a, 0); if (st.A !== v) { put('M204 S' + v); st.A = v; } };
    var travelV = function (first) { return first ? S.speed.firstTravel : S.speed.travel; };
    var travelA = function (first) { return first ? S.accel.firstTravel : S.accel.travel; };

    thaw(Pr.start, vals, flags).forEach(function (l) {
      var m = /^@M73 (\d+)$/.exec(l);
      /* the first filament is loaded in the start block: its slot, when it is not the first (Studio's [initial_extruder]) */
      if (!m && MC && MC.initial !== 0 && typeof l === 'string') l = l.replace(/^(M62[01] S)0(A\b)/, '$1' + MC.initial + '$2').replace(/^(\s*T)0$/, '$1' + MC.initial);
      put(m ? { at: +m[1] } : l);
    });
    /* THE OBJECTS STILL TO PRINT (Studio 02.09.01.70 on the P1S, the owner's eight-part desk hanger, 2026-11-20): with more than one
       object on the plate Studio writes the set still to print, as M624's mask - after the start block (every object), at the layer
       change where an object has printed its last layer (after that layer's M625), and empty after the last one. Not yet seen in an
       A1 mini slice, so written for the P1S only. */
    var remainingOn = labelled && REMAINING[Pr.id];
    var lastPj = res.objects.map(function (ob) {
      for (var q = printing.length - 1; q >= 0; q--) { var Lq = ob.layers[printing[q]]; if (Lq && Lq.paths && Lq.paths.length) return q; }
      return -1;
    });
    var remainingAt = function (pj0) { var r = []; lastPj.forEach(function (q, oi) { if (q >= pj0) r.push(oi); }); return r; };
    var remaining = null;
    var putRemaining = function (list) {
      put('; remaining object ids: ' + list.map(function (oi) { return ids[oi]; }).join(','));
      put('M639 ' + objectMask(list));
      remaining = list;
    };
    if (remainingOn) putRemaining(remainingAt(0));          /* the start block ends at '; MACHINE_START_GCODE_END'; the filament's start follows */
    thaw(withFilamentStart(Pr.afterStart, opts.filamentStart), vals, flags).forEach(function (l) { put(l); });
    if (TW) {
      /* with a tower Studio first goes to the first layer's height plus a lift (the pyramid: G1 Z.6), and lifts from there at the layer change */
      accel(S.accel.travel);
      st.z = res.planes[printing[0]].printZ + R.hop;
      put('G1 Z' + fx(st.z) + ' F' + fmt(S.speed.travel * 60, 0));
    }
    var bodyFrom = W.lines.length;
    if (ZS) ZS.on = true;

    var layers = [];
    var startPos = null;
    var layerNo = 0;
    var totalLayers = printing.length;

    function openObject(oi) {
      if (st.objId !== oi) { put('; OBJECT_ID: ' + ids[oi]); st.objId = oi; }
      if (labelled) {
        put('; start printing object, unique label id: ' + ids[oi]);
        put('M624 ' + objectMask([oi]));
        st.openObj = oi;
      }
    }
    function closeObject() {
      if (labelled && st.openObj >= 0) {
        put('; stop printing object, unique label id: ' + ids[st.openObj]);
        put('M625');
        st.openObj = -1;
      }
    }
    /** COOL WAIT: retracted, up COOL_WAIT_LIFT, aside COOL_WAIT_AWAY off the layer's outline in X (to the right, else the left), and a wait of
     *  the rest of the layer's minimum time with the layer's fan still on. The next layer's own travel brings the nozzle back down. */
    function coolWaitOff(w, over) {
      if (!st.retracted && R.length > 0) { put('G1 E-' + fe(R.length) + ' F' + fmt(R.speed * 60, 0)); st.retracted = true; st.retractLen = R.length; }
      /* over the pillar's first point when the layer starts on it (the ooze goes into the pillar), else off the layer's outline */
      var ax = over ? over[0] : w.box.x1 + COOL_WAIT_AWAY <= bed.x - 2 ? w.box.x1 + COOL_WAIT_AWAY : Math.max(2, w.box.x0 - COOL_WAIT_AWAY);
      var ay = over ? over[1] : Math.max(2, Math.min(bed.y - 2, (w.box.y0 + w.box.y1) / 2));
      var zl = (st.wipeLifted ? st.z - WIPE_LIFT_MM : st.z) + COOL_WAIT_LIFT;
      put('; NSO cool wait: ' + w.seconds.toFixed(1) + ' s' + (over ? ' over the cool pillar' : ''));
      accel(S.accel.travel);
      put('G1 Z' + fx(zl) + ' F' + fmt(S.speed.travel * 60, 0));
      put('G1 X' + gx(ax) + ' Y' + gy(ay) + ' F' + fmt(S.speed.travel * 60, 0));
      put('G4 P' + Math.round(w.seconds * 1000));
      st.x = ax; st.y = ay; st.z = zl;
      waitStat.layers++; waitStat.total += w.seconds;
    }
    /** PAUSE AT: retracted, 5 mm up, to the park, M400 U1 (the template's machine_pause_gcode). */
    function pauseHere(zLayer) {
      if (!st.retracted && R.length > 0) { put('G1 E-' + fe(R.length) + ' F' + fmt(R.speed * 60, 0)); st.retracted = true; st.retractLen = R.length; }
      var zl = Math.min(bed.z, (st.wipeLifted ? st.z - WIPE_LIFT_MM : st.z) + 5);   /* (from the layer, not from where a wipe rose to) */
      put('; PAUSE_PRINT');
      put('; NSO pause before the layer at ' + fc(zLayer, 4) + ' mm');
      accel(S.accel.travel);
      put('G1 Z' + fx(zl) + ' F' + fmt(S.speed.travel * 60, 0));
      if (PARK[Pr.id]) PARK[Pr.id].go.forEach(function (l) { put(l.replace(/\{CY\}/g, tnum(vals.cy))); });
      else put('G1 X' + fx(10) + ' Y' + fx(bed.y - 10) + ' F' + fmt(S.speed.travel * 60, 0));
      put((raw(opts.config, 'machine_pause_gcode') || 'M400 U1').replace(/\\n/g, '\n'));
      st.z = zl; st.x = null; st.y = null;
      pauseStat.push(+zLayer.toFixed(2));
    }
    function spiral(zUp, first) {
      put('G17');
      put('G3 Z' + fx(zUp) + ' I' + fx(SPIRAL_R) + ' J0 P1  F' + fmt(travelV(first) * 60, 0));
    }
    /** The wipe and retraction that end the path pending in `st` (Studio writes
     *  them after the next marker, so a layer's last wipe follows CHANGE_LAYER). */
    var RETURN_EXTRA = Math.max(-2, Math.min(5, parseFloat(raw(opts.config, 'wave_overhang_return_retract')) || 0));
    var WIPE_LIFT_MM = 0.2;   /* how far a wipe rises over its length (flushRetract) - a layer at 0.2 mm, under the z hop that follows */
    function flushRetract() {
      var pd = st.pending;
      if (!pd) return;
      st.pending = null;
      if (pd.it.dry && st.retracted) return;                       /* (a dry dip: still retracted) */
      if (!pd.it.retractAfter || R.length <= 0) return;
      /* off a wave strand, no wipe: the role-based wipe ran back along it at the wave's 2 mm/s, retracting as it dragged over a strand
         just laid in the air (the owner's thin model, 2026-12-04) - it retracts where it ends instead */
      if (R.wipe && R.wipeDistance > 0 && pd.lastPts.length > 1 && (!pd.it.strand || pd.it.wipeBack)) {
        /* retract_before_wipe: that share standing still at the path's end, so the nozzle leaves with the pressure already off it (the owner's TPU
           string test: retracting along the wipe drags a nozzle still pushing through the soft wall it has just laid). The rest during the wipe;
           with all of it before, the wipe is a bare move. */
        var before = +fe(R.length * R.beforeWipe), rest = +(R.length - before).toFixed(5);
        if (before > 0) put('G1 E-' + fe(before) + ' F' + fmt(R.speed * 60, 0));
        put('; WIPE_START');
        put('G1 F' + fmt(pd.it.vWipe * 60, 3));
        st.lastF = pd.it.vWipe * 60;
        accel(S.accel.def);
        var wp = pd.it.loop ? wipeForward(pd.lastPts[pd.lastPts.length - 1], pd.it.loop, R.wipeDistance) : wipePath(pd.lastPts, R.wipeDistance, pd.it.feature === 'Top surface');
        var wl = pathLength(wp);
        /* (a strip's last line, built above as it goes: level, at the line's own height - st.z is the layer's, the line is lifted over it) */
        var spent = 0, gone = 0, z0 = st.z, lift = st.z != null && wl > 0 && !pd.it.wipeBack ? WIPE_LIFT_MM : 0;
        for (var q = 1; q < wp.length; q++) {
          // what the file says, so the cycle sums to the retraction to the last digit
          var share = +fe(rest * RETRACT_DURING_WIPE * dist(wp[q - 1], wp[q]) / wl);
          /* THE WIPE RISES (the owner, 2026-12-05: "at least one corner of top surfaces leaving a heavy wipe/lift mark"): from the layer's height
             up WIPE_LIFT_MM over its length - the nozzle's tip wiped clean along the line, not pressed through the soft top it has just laid */
          gone += dist(wp[q - 1], wp[q]);
          var zw = lift > 0 ? ' Z' + fx(z0 + lift * gone / wl) : '';
          put('G1 X' + gx(wp[q][0]) + ' Y' + gy(wp[q][1]) + zw + (share > 0 ? ' E-' + fe(share) : ''));
          spent += share;
        }
        if (lift > 0) { st.z = +fx(z0 + lift); st.wipeLifted = true; }
        put('; WIPE_END');
        var tail = +(rest - spent).toFixed(5);
        if (tail > 0) put('G1 E-' + fe(tail) + ' F' + fmt(R.speed * 60, 0));
      } else {
        put('G1 E-' + fe(R.length) + ' F' + fmt(R.speed * 60, 0));
      }
      /* BACK DOWN TO THE WAVE WITH LESS IN THE NOZZLE (wave_overhang_return_retract, mm; the owner, 2026-12-24: "when the tool returns to
         the wave after filling in the very top, it needs a retract boost, as the lines above are going down much faster ... it comes
         shooting out fast on that return"): the cascade's last line before the nozzle goes back down to the wave is followed by this much
         more retraction, and it is NOT pushed back on arrival - the wave's strand starts on what the fast lines left in the nozzle */
      if (pd.it.wipeBack && RETURN_EXTRA > 0) put('G1 E-' + fe(RETURN_EXTRA) + ' F' + fmt(R.speed * 60, 0));
      /* (below 0, the other way - the owner's P1S, 2026-12-24: each wave line after a return split from the one before for its first
         third, laid thin: that much MORE pushed back on arrival than was pulled) */
      st.returnPrime = pd.it.wipeBack && RETURN_EXTRA < 0 ? -RETURN_EXTRA : 0;
      st.retracted = true;
      st.retractLen = R.length;
    }
    function deretract() {
      if (!st.retracted || st.dry) return;
      /* after a filament change the filament is out by the change's own length (retract_length_toolchange), and goes back by that */
      put('G1 E' + fe((st.retractLen != null ? st.retractLen : R.length) + R.restartExtra + (st.returnPrime || 0)) + ' F' + fmt(R.deretractSpeed * 60, 0));
      st.returnPrime = 0;
      st.retracted = false;
      st.retractLen = null;
    }
    /**
     * A FILAMENT CHANGE, as Studio's set_extruder writes it with no prime tower (GCode.cpp): the retraction topped up to the change's length,
     * the old filament's end G-code, the template's change block (MC.block: the purge from its table, the cut, the new slot loaded), the fans
     * and the nozzle temperature put back, and the new filament's start G-code. Ends lifted 3 mm, retracted by the new filament's change length.
     */
    function changeFilament(to, z, first, liftFirst) {
      var from = st.slot;
      if (!st.retracted) { put('G1 E-' + fe(R.length) + ' F' + fmt(R.speed * 60, 0)); st.retracted = true; st.retractLen = R.length; }
      var have = st.retractLen != null ? st.retractLen : R.length, more = MC.toolchangeLength(from) - have, fIn = null;
      if (more > 1e-9) {
        /* the F the last move left in force is not written again (Studio's cooling buffer): on the A1 mini the rest of the retraction
           follows the wipe's own "G1 E-.04 F1800" and is a bare "G1 E-1.2"; on the P1S the lift's F30000 is between them */
        var fWas = null;
        for (var bk = W.lines.length - 1; bk >= 0 && bk > W.lines.length - 400 && fWas == null; bk--) {
          var mF = /^G[0-3]\b[^;]*\sF(\d+(?:\.\d+)?)/.exec(W.lines[bk]);
          if (mF) fWas = +mF[1];
        }
        put('G1 E-' + fe(more) + (fWas === R.speed * 60 ? '' : ' F' + fmt(R.speed * 60, 0)));
        fIn = R.speed * 60;
      }
      MC.endLines(from).forEach(put);
      /* THE LIFT BEFORE THE CHANGE (liftFirst): a bed-slinger's layer change does not lift (the P1S's does, at its timelapse hook), so
         Studio lifts here, after the old filament's end and before the block - the travel's acceleration, then the spiral (the owner's
         four-colour pyramid on the A1 mini, 2026-12-31: M204 S10000, G17, G3 Z15.6 ... F42000). Its writer does not read the block, so
         the acceleration it believes in after the block is still the travel's. */
      if (liftFirst) { accel(travelA(first)); spiral(Math.max(st.z, st.builtZ || 0) + R.hop, first); }   /* from where the nozzle is: the layer under */
      var blk = MC.block(from, to, z, first, fIn);
      blk.lines.forEach(put);
      if (blk.accel != null && !liftFirst) st.A = fmt(blk.accel, 0);
      if (blk.z != null) st.z = blk.z;
      st.bySlot[to] = (st.bySlot[to] || 0) + blk.extruded;
      st.extruded += blk.extruded;
      /* Studio's _FORCE_RESUME_FAN_SPEED: the block turned the fans off; the layer's come back */
      put(fanLine(st.fan == null ? 0 : st.fan));
      if (S.fan.aux) put('M106 P2 S' + fc(st.aux == null ? 0 : st.aux, 2));
      var T = MC.temp(to, first);
      put('M104 S' + fmt(T, 0) + ' ; set nozzle temperature');
      st.nozzleT = T;
      MC.startLines(to).forEach(put);
      st.retracted = true;
      st.retractLen = MC.toolchangeLength(to);
      st.slot = to;
      st.feature = null; st.lw = null;
      return true;
    }
    /**
     * The wipe of the path just printed before a filament change (Studio's retract(toolchange): the wipe pulls the change's own length, at
     * the tower's speed), then the lift. Leaves the nozzle lifted and retracted by `len`.
     */
    function changeWipe(len, z) {
      var pd = st.pending;
      st.pending = null;
      if (pd && R.wipe && R.wipeDistance > 0 && pd.lastPts.length > 1) {
        var wF = TW.maxSpeed;
        put('; WIPE_START');
        put('G1 F' + fmt(wF, 3));
        st.lastF = wF;
        accel(S.accel.def);
        var wp = pd.it.loop ? wipeForward(pd.lastPts[pd.lastPts.length - 1], pd.it.loop, R.wipeDistance) : wipePath(pd.lastPts, R.wipeDistance, pd.it.feature === 'Top surface');
        var wl = pathLength(wp), spent = 0;
        for (var q = 1; q < wp.length; q++) {
          var share = +fe(len * RETRACT_DURING_WIPE * dist(wp[q - 1], wp[q]) / wl);
          put('G1 X' + gx(wp[q][0]) + ' Y' + gy(wp[q][1]) + (share > 0 ? ' E-' + fe(share) : ''));
          spent += share;
        }
        put('; WIPE_END');
        var tail = +(len - spent).toFixed(5);
        if (tail > 0) put('G1 E-' + fe(tail) + ' F' + fmt(R.speed * 60, 0));
      } else {
        put('G1 E-' + fe(len) + ' F' + fmt(R.speed * 60, 0));
      }
      st.retracted = true; st.retractLen = len;
      spiral(z + R.hop, false);
    }
    /**
     * ONE VISIT TO THE TOWER (primeTower), as Studio's append_tcr writes it: on a layer with no change, the wall (and grid) at the start of
     * the layer; else one visit a change (k), where the layer's filaments change - the wall in the old filament before the change, the
     * change and the new filament's purge across the tower, or the wall after it (TW.wallAt). Then the wipe along the last line, the
     * retraction and the slow lift. `entry`: 'start' (after the layer change's hook: lifted, retracted) or 'mid' (from the path just
     * printed, its wipe not yet written). Leaves the nozzle lifted and retracted.
     */
    function towerVisit(pj, k, z, first, entry) {
      var L = TW.layers[pj], ch = k >= 0 ? L.changes[k] : null, pp = TW.post(), wa = TW.wallAt(pj);
      var finishBefore = !ch || (wa && wa.k === k && wa.before), finishAfter = !!(ch && wa && wa.k === k && !wa.before);
      var travelAcc = first ? S.accel.firstTravel : S.accel.travel;
      var fin = null, pur = null, lastPart = null, putE = function (e, slot) { st.bySlot[slot] = (st.bySlot[slot] || 0) + e; st.extruded += e; };
      /* the tower's lines go through Studio's cooling buffer too: an F the line before left in force is dropped */
      var fIn0 = null, towerPut = function (lines, f) { var d = dropRepeatedF(lines, f); d.lines.forEach(put); return d.f; };
      var onTower = false;
      if (finishBefore) {
        fin = TW.finish(pj, !ch && !L.changes.length, st.slot);
        var bf = ch ? TW.blockFill(pj, st.slot) : null;              /* the rest of a band the layer's purges leave, before the wall */
        var sp = TW.plate((bf || fin).start);
        /* the way in: down onto the tower and the filament back (Studio's is_finish_first travel) */
        if (entry === 'mid') {
          flushRetract();
          closeObject();
          accel(travelA(first));
          spiral(z + R.hop, first);
          put('G1 X' + gx(sp[0]) + ' Y' + gy(sp[1]) + ' Z' + fx(z + R.hop));
        } else if (first) { put('G1 X' + gx(sp[0]) + ' Y' + gy(sp[1]) + (st.hookMovedF ? ' F' + fmt(st.hookMovedF, 0) : '')); put('M204 S' + fmt(travelAcc, 0)); }
        else { put('M204 S' + fmt(travelAcc, 0)); put('G1 X' + gx(sp[0]) + ' Y' + gy(sp[1]) + (st.hookMovedF ? ' F' + fmt(st.hookMovedF, 0) : '')); }
        st.A = fmt(travelAcc, 0);
        put('G1 Z' + fx(z));
        deretract();
        TW.reset(pp, (bf || fin).start);
        if (bf) { fIn0 = towerPut(TW.rewrite(bf.lines, pp), R.deretractSpeed * 60); putE(bf.e, st.slot); }
        fIn0 = towerPut(TW.rewrite((bf ? [TW.mergeTravel(fin.start)] : []).concat(fin.lines), pp), bf ? fIn0 : R.deretractSpeed * 60);
        putE(fin.e, st.slot);
        lastPart = fin;
        onTower = true;
      }
      if (ch) {
        var from = ch.from, to = ch.to, types = MC.types || [];
        if (entry === 'mid' && !onTower) closeObject();
        TW.changeHead(pj, types[from] || 'PLA', types[to] || 'PLA').forEach(put);
        /* [filament_end_gcode]: the retraction to the change's length (from the path just printed: wiped; on the tower: lifted after), the
           old filament's end G-code */
        var tcFrom = MC.toolchangeLength(from), fIn = R.speed * 60;
        if (entry === 'mid' && !onTower) { changeWipe(tcFrom, z); fIn = travelV(false) * 60; }
        else {
          if (!st.retracted) put('G1 E-' + fe(tcFrom) + ' F' + fmt(R.speed * 60, 0));
          else if (tcFrom - (st.retractLen != null ? st.retractLen : R.length) > 1e-9) put('G1 E-' + fe(tcFrom - (st.retractLen != null ? st.retractLen : R.length)) + ' F' + fmt(R.speed * 60, 0));
          if (onTower) { spiral(z + R.hop, false); fIn = travelV(false) * 60; }
        }
        st.retracted = true;
        MC.endLines(from).forEach(put);
        put('');
        /* [change_filament_gcode] */
        put('; FilamentChangeGCodeStart');
        var blk = MC.block(from, to, z, first, fIn);
        blk.lines.forEach(put);
        put('; FilamentChangeGCodeEnd');
        if (blk.accel != null) st.A = fmt(blk.accel, 0);
        putE(blk.extruded, to);
        put(fanLine(st.fan == null ? 0 : st.fan));
        if (S.fan.aux) put('M106 P2 S' + fc(st.aux == null ? 0 : st.aux, 2));
        /* the way to the purge's start, round the tower (generate_path_to_wipe_tower), from where the block left the nozzle */
        var lx = null, ly = null;
        blk.lines.forEach(function (l) {
          var m = /^\s*G[01]\b([^;]*)/.exec(l);      /* (indented lines too: the A1 mini's block ends inside an M622 branch, "  G1 X0 F12000") */
          if (!m) return;
          var mx = /X(-?[\d.]+)/.exec(m[1]), my = /Y(-?[\d.]+)/.exec(m[1]);
          if (mx) lx = +mx[1]; if (my) ly = +my[1];
        });
        var startT = TW.purgeStart(pj, k), startP = TW.plate(startT);
        var path = TW.approach([(lx == null ? 0 : lx) + OFF.x, (ly == null ? 0 : ly) + OFF.y], startP);
        var hop = R.hop, lifted = false, at = null, slope = TW.slopeLen(hop);
        var go = function (p) {
          if (lifted || !(hop > 0)) { put('G1 X' + gx(p[0]) + ' Y' + gy(p[1])); at = p; return; }
          var d = Math.hypot(p[0] - at[0], p[1] - at[1]);
          if (d > slope) {
            var q = [at[0] + (p[0] - at[0]) * slope / d, at[1] + (p[1] - at[1]) * slope / d];
            put('G1 X' + gx(q[0]) + ' Y' + gy(q[1]) + ' Z' + fx(z + hop));
          }
          put('G1 X' + gx(p[0]) + ' Y' + gy(p[1]) + ' Z' + fx(z + hop));
          lifted = true; at = p;
        };
        if (path.length > 1) {
          put('G1 X' + gx(path[0][0]) + ' Y' + gy(path[0][1]) + ' F' + fmt(S.speed.travel * 60, 0));
          if (!onTower && entry === 'start') { put('M204 S' + fmt(travelAcc, 0)); st.A = fmt(travelAcc, 0); }
          put('G1 Z' + fx(z));
          at = path[0];
          for (var pi2 = 1; pi2 < path.length - 1; pi2++) go(path[pi2]);
        }
        put('');
        /* [filament_start_gcode]: the new filament's start G-code, the last stretch, down and the filament back */
        st.nozzleT = MC.temp(to, first);
        MC.startLines(to).forEach(put);
        if (path.length > 1) go(path[path.length - 1]);
        else put('G1 X' + gx(startP[0]) + ' Y' + gy(startP[1]) + ' F' + fmt(S.speed.travel * 60, 0));
        put('G1 Z' + fx(z));
        put('G1 E' + fe(MC.toolchangeLength(to)) + ' F' + fmt(R.deretractSpeed * 60, 0));
        st.retracted = false; st.retractLen = null;
        put('');
        put('G4 S0');
        st.slot = to;
        pur = TW.purge(pj, k);
        TW.reset(pp, pur.start);
        fIn0 = towerPut(TW.rewrite(pur.lines, pp), R.deretractSpeed * 60);
        putE(pur.e, to);
        lastPart = pur;
        if (finishAfter) {
          var bf2 = TW.blockFill(pj, to);
          if (bf2) { fIn0 = towerPut(TW.rewrite([TW.mergeTravel(bf2.start)].concat(bf2.lines), pp), fIn0); putE(bf2.e, to); }
          fin = TW.finish(pj, false, to);
          towerPut(TW.rewrite([TW.mergeTravel(fin.start)].concat(fin.lines), pp), fIn0);
          putE(fin.e, to);
          lastPart = fin;
        }
      }
      put('');
      /* out: the wipe along what was drawn last, the rest of the retraction, the slow lift (Studio's retract after append_tcr) */
      var endP = TW.plate(lastPart.end), wp = wipeForward(endP, lastPart.wipe.slice(1).map(TW.plate), R.wipeDistance);
      var wsPct = parseFloat((Array.isArray(opts.config.wipe_speed) ? opts.config.wipe_speed[0] : opts.config.wipe_speed) || 80) / 100;
      var wipeF = st.lastF != null ? st.lastF : S.speed.travel * 60 * wsPct;
      var wl = pathLength(wp), spent = 0;
      put('; WIPE_START');
      put('G1 F' + fmt(wipeF, 3));
      st.lastF = wipeF;
      /* the wipe runs at the layer's printing acceleration and the lift after it at the travel's; Studio's writer came to the tower at the
         travel's, so each is written where it differs (the first layer everywhere; every layer on the A1 mini: 6000, then 10000) */
      var wipeAcc = first ? S.accel.first : S.accel.def, accMoves = fmt(wipeAcc, 0) !== fmt(travelAcc, 0);
      if (accMoves) { put('M204 S' + fmt(wipeAcc, 0)); }
      for (var q = 1; q < wp.length; q++) {
        var share = +fe(R.length * RETRACT_DURING_WIPE * dist(wp[q - 1], wp[q]) / wl);
        put('G1 X' + gx(wp[q][0]) + ' Y' + gy(wp[q][1]) + (share > 0 ? ' E-' + fe(share) : ''));
        spent += share;
      }
      put('; WIPE_END');
      var tail = +(R.length - spent).toFixed(5);
      if (tail > 0) put('G1 E-' + fe(tail) + ' F' + fmt(R.speed * 60, 0));
      st.retracted = true; st.retractLen = R.length;
      if (accMoves) put('M204 S' + fmt(travelAcc, 0));
      put('G17');
      put('G3 Z' + fx(z + R.hop) + ' I' + fx(SPIRAL_R) + ' J0 P1  F' + fmt(TW.liftF, 0));
      st.z = z + R.hop; st.wipeLifted = false;
      st.x = wp[wp.length - 1][0]; st.y = wp[wp.length - 1][1];
      st.A = null;                                   /* Studio forgets the acceleration after the tower: the next travel writes it */
      st.feature = null; st.lw = null;
      st.objId = -1;
    }
    function emitHook(li, z) {
      var h = hookLines(Pr, layerNo, z, vals.cy, flags);
      if (!h.length) return;
      if (labelled && Pr.hooks.wrap) {
        put('; object ids of layer ' + layerNo + ' start: ' + idList);
        put('M624 ' + allMask);
      }
      h.forEach(function (l) { put(l); });
      if (labelled && Pr.hooks.wrap) {
        put('; object ids of this layer' + layerNo + ' end: ' + idList);
        put('M625');
      }
    }
    /** Where in the layer the hook goes: after the first run of walls (before the first
     *  infill), else after the first object; -1 = before the layer's first path. */
    function hookAfter(items) {
      var n = items.length;
      for (var k = 0; k + 1 < n; k++) {
        if (WALL[items[k].feature] && !WALL[items[k + 1].feature]) return k;
      }
      for (var j = 0; j + 1 < n; j++) if (items[j + 1].obj !== items[0].obj) return j;
      return n > 1 ? 0 : -1;
    }

    /* the speed ramp's cap on each layer: each layer's own cooling slowdown (its speed cap; quality_first's factor), then none more than its
       neighbour's x (1 + ramp) - forwards and backwards, so the speed climbs back geometrically from a slow layer either way. The first layer
       is left alone (its own speeds) and holds nothing back. */
    var rampOf = null, rampStat = null;
    if (speedRamp && !flowTest && S.cooling.slow_down_for_layer_cooling) {
      rampOf = printing.map(function (li0, k) {
        if (k === 0) return Infinity;
        var its = layerItems(res, li0, S);
        if (!its.length) return Infinity;
        its.forEach(function (it) { if (!it.travel) it.travel = { d: 0 }; });   /* the travels are planned in the layer's own pass; counted as none here */
        scaleSpeeds(its, false);
        var c0 = coolLayer(its, S, false, 0);
        return c0.cap != null ? c0.cap : Infinity;
      });
      for (var rk = 2; rk < rampOf.length; rk++) rampOf[rk] = Math.min(rampOf[rk], rampOf[rk - 1] * (1 + speedRamp));
      for (var rb = rampOf.length - 2; rb >= 1; rb--) rampOf[rb] = Math.min(rampOf[rb], rampOf[rb + 1] * (1 + speedRamp));
      rampStat = { pct: +(speedRamp * 100).toFixed(1), layers: 0 };
    }
    /* SPIRAL VASE: the layers that run straight on from the one below - one object on the layer, its one path a spiral loop that is not the
       first (that one starts after an ordinary layer change). Into such a layer there is no wipe, retraction, z hop or timelapse photo: the
       head is already where the loop starts, at the height it starts from */
    var vaseOn = printing.map(function (li0) {
      var n0 = 0, on = false;
      res.objects.forEach(function (ob) {
        var L0 = ob.layers && ob.layers[li0];
        if (!L0 || !L0.paths || !L0.paths.length) return;
        n0++;
        on = L0.paths.length === 1 && !!L0.paths[0].spiral && !L0.paths[0].spiralFirst;
      });
      return n0 === 1 && on;
    });
    var vaseStat = { layers: 0 };
    for (var pj = 0; pj < printing.length; pj++) {
      var li = printing[pj];
      var pl = res.planes[li];
      var first = pj === 0;
      var lastLayer = pj === printing.length - 1;
      layerNo = pj + 1;
      var items = layerItems(res, li, S);
      /* A VISIT THAT STARTS LOWER THAN THE LAST ENDED (visitRuns): the part just printed stands over this layer - the head lifts clear of
         it, crosses, and comes down at this part (st.builtZ, as over what a wave built above); forgotten once it is there */
      var visitWas = null;
      if (pl.visitFrom > pl.printZ + 1e-6) { visitWas = st.builtZ || 0; st.builtZ = Math.max(visitWas, pl.visitFrom); }
      scaleSpeeds(items, first);
      /* a LAYER EDIT's speed (nso_layer_edits speedPct, G-scope's Layer edit, 2026-12-19: "slow that layer down so it doesn't yank the wave up
         again"): every line of the layer at this share of its speed, before the cooling slowdown */
      if (res.options && res.options.layerEdits) items.forEach(function (it) {
        var leS = layerEditSpeed(res, pl, it.feature), leF = layerEditFlow(res, pl, it.feature);
        if (leS !== 1 && it.v > 0) it.v *= leS;
        if (leF !== 1) it.leF = leF;                       /* a stack edit's flow: this line's extrusion times it (below) */
      });
      if (MC) {
        /* a layer's filaments: the one loaded first, then the others in slot order (Studio's tool ordering keeps the last of a layer for the
           start of the next); a path before a change ends wiped and retracted */
        var order = colourPlan[pj] || [];
        items = items.map(function (it, i) { return { it: it, i: i }; }).sort(function (a, b) {
          return order.indexOf(a.it.slot) - order.indexOf(b.it.slot) || a.i - b.i;
        }).map(function (x) { return x.it; });
      }
      if (pillarObj >= 0 && !MC) items = items.filter(function (it) { return it.obj === pillarObj; }).concat(items.filter(function (it) { return it.obj !== pillarObj; }));
      var endPos = planTravels(items, S, startPos, first ? true : R.onLayerChange);
      /* (built above as it goes: what is built between the fronts runs under the WAVE's fan - the owner's print, 2026-12-20: "the fan was
         dropping to 30 while it was still laying the wave" - each strip took the layer's fan, over fronts laid seconds before) */
      var buildFan = null;
      items.forEach(function (q) { if (buildFan == null && q.wave && q.waveFan != null) buildFan = q.waveFan; });
      var waveFanOf = function (q) { return q.wave && q.waveFan != null ? q.waveFan : q.build ? buildFan : null; };
      var vaseHere = vaseOn[pj], vaseNext = !lastLayer && vaseOn[pj + 1];
      items[items.length - 1].retractAfter = lastLayer ? true : vaseNext ? false : R.onLayerChange;
      /* (a spiral layer, or the one a spiral runs on from: no photo - it would leave the mark on the wall the spiral is there to avoid) */
      /* A TOWER'S LAYERS CHANGE AS A CORE-XY'S DO, on a bed-slinger too: with a prime tower Studio takes the photo at the layer change,
         before the tower, up to the tower's last layer - and after its first walls again above it (the owner's four-colour pyramid on
         the A1 mini, 2026-12-31) */
      var hookStart = hookAtStart || !!(TW && pj <= TW.last);
      var hookAt = vaseHere || vaseNext ? -3 : hookStart ? -2 : !flags.timelapse ? -1 : hookAfter(items);      /* -2: the timelapse goes at the layer change (HOOK_AT_LAYER_START) */
      if (hookAt >= 0) items[hookAt].retractAfter = true;
      if (MC) for (var kc = 1; kc < items.length; kc++) if (items[kc].slot !== items[kc - 1].slot) items[kc - 1].retractAfter = true;
      /* the layer's filament changes, timed (their moves, as the cooling counts the layer's) */
      var changeSec = 0;
      if (TW && pj <= TW.last) {
        /* the tower's part of the layer, timed with it (Studio's cooling counts the tower's moves in the layer's time) */
        var Lt = TW.layers[pj], tl = [];
        tl = tl.concat(TW.finish(pj, !Lt.changes.length, st.slot).lines);
        Lt.changes.forEach(function (c0, kk) { tl = tl.concat(TW.purge(pj, kk, true).lines); });
        changeSec += estimateLines(tl, { jerk: S.jerk, accel: S.accel.def }).seconds;
      }
      if (MC) {
        var cs = st.slot, nth = MC.count;
        items.forEach(function (it) {
          if (it.slot === cs) return;
          nth++;
          changeSec += estimateLines(MC.blockAt(cs, it.slot, pl.printZ, first, null, nth).lines, { jerk: S.jerk, accel: S.accel.def }).seconds;
          cs = it.slot;
        });
      }
      var cool = coolLayer(items, S, first, changeSec, rampOf && isFinite(rampOf[pj]) ? rampOf[pj] : null);
      if (cool.ramped) rampStat.layers++;
      var fan = fanFor(S, pj, cool.seconds);
      /* FAN TEST: the band's fan, fixed (the layers the filament keeps the fan off stay off: the first one has to stick) */
      var fanTestNow = fanTest && pj >= S.fan.closeFirst ? bandValue(fanTest, pl) : null;
      if (fanTestNow != null) fan = Math.round(fanTestNow * 255) / 100;
      // reduce_fan_stop_start_freq: a layer keeps the fan it has unless the new one is 2 % or more away
      if (fanTestNow == null && st.layerFan != null && pj >= S.fan.closeFirst + 1 && S.cooling.reduce_fan_stop_start_freq && Math.abs(fan - st.layerFan) < 2.55 * 2) fan = st.layerFan;
      st.layerFan = fan;
      /* A STACK'S SEAM: full fan on a separator's layers and on the first of the piece over it - set hard before the next hot line lies on it, it
         bonds less (the owner's first stack, PETG at 36 - 50 %, welded). A filament that warps or splits in a draught keeps to its overhang fan. */
      if (seamAt[pj] && fanTestNow == null && pj >= S.fan.closeFirst) fan = Math.max(fan, Math.round((/^(ABS|ASA|PC|PA|PPA|PPS|HIPS)/i.test(F.type || '') ? S.cooling.overhang_fan_speed || 0 : 100) * 255) / 100);
      var aux = auxFanFor(S, pj);
      /* (a wall speed test's layer: every line's speed before the slowing for the layer's time, put back below) */
      if (wallTests.length && !first) items.forEach(function (it) { it.vPre = it.v; });
      if (cool.cap != null) {
        items.forEach(function (it) {
          if (it.keep) return;
          if (cool.mode === 'quality_first') it.v = Math.max(Math.min(S.cooling.slow_down_min_speed, it.v), it.v * cool.cap);
          else it.v = Math.min(it.v, Math.max(cool.cap, Math.min(S.cooling.slow_down_min_speed, it.v)));
        });
      }
      /* PA TEST: every line of a band at one speed - 90 % of the filament's max flow, no faster than the printer goes - and no slowing for the
         layer's time (the owner's PETG on the A1 mini, 2026-12-07: Bambu's 12 s minimum layer time held the tower's walls near 40 mm/s, too slow
         for pressure to build, and every band printed alike; the P1S's PLA at 4 s read at once). Only K changes from band to band */
      var paSpeed = null;
      if (paTest && !first) {
        items.forEach(function (it) {
          if (!it.bead || !(it.bead.area > 0)) return;
          var v = Math.min(S.maxXY, PA_TEST_FLOW * (S.filament.maxVolumetric > 0 ? S.filament.maxVolumetric : 12) / (it.bead.area * (F.flow || 1)));
          it.v = v; it.keep = true;
          if (it.feature === 'Outer wall' && (paSpeed == null || v > paSpeed)) paSpeed = v;     /* the speed the corners are read at */
        });
      }
      /* WALL SPEED TESTS: the band's speed on its walls, held at the printer's top speed and the filament's max flow */
      var wallNow = wallTests.map(function (W) {
        if (first) return null;
        var v0 = bandValue(W.t, pl), held = null, maxF = S.filament.maxVolumetric > 0 ? S.filament.maxVolumetric : 12;
        items.forEach(function (it) {
          if (it.feature !== W.feature || !it.bead || !(it.bead.area > 0)) return;
          var v = Math.min(v0, S.maxXY, maxF / it.bead.area);          /* (the max flow's cap as every other line has it) */
          if (v < v0 - 0.5 && pathLength(it.pts) > 5) held = held == null ? v : Math.min(held, v);
          it.v = v; it.keep = true;
        });
        return { value: v0, held: held };
      });
      /* ...and the rest of a test layer at its own speeds, unslowed: slowed for the layer's time, the other walls went slower as the tested
         one went faster, band by band (the square's inner walls at 41 mm/s on the A1 mini) - two things changing at once */
      if (wallTests.length && !first) items.forEach(function (it) {
        if (wallTests.some(function (W) { return W.feature === it.feature; })) return;
        if (it.vPre != null) it.v = it.vPre;
        it.keep = true;
      });
      /* PA LINES (objPA): a line object's paths fast in the middle half, slow in the quarters either side, held there (no layer-time slowing) */
      if (objPA) {
        items.forEach(function (it) {
          var K = objPA[it.obj];
          if (K == null || li !== objPATop[it.obj] || !it.bead || !(it.bead.area > 0) || it.pts.length < 2) return;
          /* ...no faster than the outer wall's own speed: the K walls print at, and a line laid on the plate at it holds (the owner's A1 mini,
             2026-12-09: its PETG's max flow asked 301 mm/s of a first-layer line; Studio's ran 134) */
          var v = Math.min(S.maxXY, S.speed.outer, PA_TEST_FLOW * (S.filament.maxVolumetric > 0 ? S.filament.maxVolumetric : 12) / (it.bead.area * (F.flow || 1)));
          it.v = v; it.keep = true; it.a = S.accel.outer; it.paK = K;
          paLineSpeeds(it, v * PA_LINE_SLOW);
        });
      }
      /* COOL WAIT: what this layer still lacks of opts.coolWait at the speeds it now prints at, waited out off the part before the next one */
      /* ...not after a layer of supports alone: a support's own layer (independent support layer height) falls between two of the part's, and
         the part's own layer has just been printed - the owner's supp_test in CR-TPU stopped 1 - 2 s off the plate on every support-only layer
         under its trees (2026-11-26) */
      var partHere = items.some(function (it) { var ob = res.objects[it.obj]; return ob && ob.role !== 'support' && ob.role !== 'brim'; });
      if (coolWait && !first && !lastLayer && partHere) {
        var lackS = coolWait - (layerSecondsOf(items, S, cool.mode, null) + changeSec);
        if (lackS >= COOL_WAIT_MIN) {
          var wb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
          items.forEach(function (it) { it.pts.forEach(function (q) { if (q[0] < wb.x0) wb.x0 = q[0]; if (q[0] > wb.x1) wb.x1 = q[0]; if (q[1] < wb.y0) wb.y0 = q[1]; if (q[1] > wb.y1) wb.y1 = q[1]; }); });
          st.coolWait = { seconds: lackS, box: wb };
        }
      }
      /* FLOW TEST: the layer's flow, every line at it */
      var flowNow = null;
      if (flowTest && !first) {
        var band = Math.floor((pl.printZ - 1e-6) / flowTest.bandMm);
        flowNow = +(flowTest.start + flowTest.step * band).toFixed(3);
        if (flowNow > 0) {
          /* the filament that really goes through the hotend: the line's bead times the flow ratio, at that speed, is flowNow */
          var needs = 0;
          items.forEach(function (it) {
            it.v = flowNow / (it.bead.area * (F.flow || 1)); it.keep = true;
            if (pathLength(it.pts) <= 5) return;                                      /* the runs that reach speed, not a gap fill's crumb */
            /* on a Cartesian printer (S.perAxis) the top speed is each axis's (machine_max_speed_x / _y): what a run asks of the printer is its speed along X or Y on its longest
               stretch - a straight on the diagonal asks each axis for 71 % of it (the owner's A1 mini racetrack, 2026-12-08: past 500 mm/s on the
               diagonal it ran on, and broke at about 40 mm3/s) */
            var lng = 0, ax = 1;
            if (!S.perAxis) { if (it.v > needs) needs = it.v; return; }
            for (var q = 1; q < it.pts.length; q++) { var ddx = it.pts[q][0] - it.pts[q - 1][0], ddy = it.pts[q][1] - it.pts[q - 1][1], ll = Math.hypot(ddx, ddy); if (ll > lng) { lng = ll; ax = Math.max(Math.abs(ddx), Math.abs(ddy)) / ll; } }
            if (it.v * ax > needs) needs = it.v * ax;
          });
          var lastB = flowBands[flowBands.length - 1];
          /* the speed the band asks of its thinnest line - past the printer's top speed the printer runs at its top speed and the band's flow is
             less than its number (the owner's P1S track, 2026-12-07: 18-42 mm3/s at 0.2 mm asked 580 mm/s; past 36 every band printed alike) */
          if (!lastB || lastB.flow !== flowNow) flowBands.push({ flow: flowNow, fromZ: +(pl.printZ - pl.h).toFixed(3), toZ: +pl.printZ.toFixed(3), layerFrom: layerNo,
                                                                  needs: Math.round(needs), over: needs > S.maxXY + 0.5 });
          else { lastB.toZ = +pl.printZ.toFixed(3); if (needs > S.maxXY + 0.5) lastB.over = true; lastB.needs = Math.max(lastB.needs, Math.round(needs)); }
        } else flowNow = null;
      }
      var rec = { index: li, number: layerNo, z: pl.printZ, h: pl.h, seconds: cool.seconds, slowdownCap: cool.cap, fan: fan,
                  printSeconds: +(layerSecondsOf(items, S, cool.mode, null) + changeSec).toFixed(3),   /* at the speeds it prints at (slowed, ramped) */
                  features: [], items: items.length, lineFrom: W.lines.length };
      layers.push(rec);
      var z = pl.printZ;

      // ----- the layer change
      put('; CHANGE_LAYER');
      put('; Z_HEIGHT: ' + fc(z, 4));
      put('; LAYER_HEIGHT: ' + fc(pl.h, 4));
      st.lh = pl.h;
      if (first) {
        put('G1 E-' + fe(R.length) + ' F' + fmt(R.speed * 60, 0));
        st.retracted = true;
      } else {
        flushRetract();
        closeObject();
        if (st.coolWait) { if (!vaseHere) coolWaitOff(st.coolWait, items[0] && items[0].obj === pillarObj ? items[0].pts[0] : null); st.coolWait = null; }
        if (ifaceAt[pj]) {
          var ib = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
          items.forEach(function (it) { it.pts.forEach(function (q) { if (q[0] < ib.x0) ib.x0 = q[0]; if (q[0] > ib.x1) ib.x1 = q[0]; if (q[1] < ib.y0) ib.y0 = q[1]; if (q[1] > ib.y1) ib.y1 = q[1]; }); });
          put('; NSO interface wait: the part goes down on a support top at ' + fc(z, 4) + ' mm');
          coolWaitOff({ seconds: ifaceWait, box: ib }, null);
          waitStat.layers--; waitStat.total -= ifaceWait;                       /* counted as the interface's, not the cool wait's */
          ifaceStat.push(+z.toFixed(3));
        }
        if (pauseK < pauseAt.length && z >= pauseAt[pauseK] - 1e-6) {
          while (pauseK < pauseAt.length && z >= pauseAt[pauseK] - 1e-6) pauseK++;
          pauseHere(z);
        }
        if (remainingOn) { var nowR = remainingAt(pj); if (nowR.length < remaining.length) putRemaining(nowR); }
      }
      put('; layer num/total_layer_count: ' + layerNo + '/' + totalLayers);
      put('; update layer progress');
      put('M73 L' + layerNo);
      put('M991 S0 P' + (layerNo - 1) + ' ;notify layer change');
      if (pj === 1) {
        if (!steps && S.temp.nozzle !== S.temp.nozzleInitial) put('M104 S' + fmt(S.temp.nozzle, 0));
        if (!steps) st.nozzleT = S.temp.nozzle;
        if (S.temp.bed !== S.temp.bedInitial) put('M140 S' + fmt(S.temp.bed, 0));
      }
      /* (a nozzle still at the bridge temperature of the layer before is brought back by the bridge temperature's own M104 below, not here) */
      if (steps && pj >= 1 && !st.bridgeCold) {
        var wantT = layerTemp(pl);
        if (wantT !== st.nozzleT) { put('M104 S' + fmt(wantT, 0) + ' ; NSO temperature step'); st.nozzleT = wantT; }
      }
      // ----- the bridge temperature: this layer's own, cold through a whole stretch of bridge layers (coldLayer)
      var layerT = pj === 0 ? S.temp.nozzleInitial : layerTemp(pl);
      rec.nozzle = pj === 0 ? S.temp.nozzleInitial : layerTemp(pl);
      /* THE BRIDGE TEMPERATURE, ON THE FLY (the owner, 2026-11-30: "Any temp changes should happen realtime, rather than stop -> change temp
         -> continue. That's how it works when you change temps on the printer touchscreen"): an M104 at the layer change, never a stop. A
         hotend takes 10 - 12 s to swing 20 C, so the change into a stretch is made BRIDGE_TEMP_LEAD layers early, the nozzle cooling while it
         prints the layers under it; the change back is made at the stretch's end. Outside any object's skip block (st.objId is -1 here). */
      if (bridgeT != null && pj >= 1) {
        var tempHere = coldLayer[pj] ? bridgeT : layerT, tempGo = tempHere;
        for (var lead = 1; lead <= BRIDGE_TEMP_LEAD && pj + lead < printing.length; lead++) if (coldLayer[pj + lead] && !coldLayer[pj]) { tempGo = bridgeT; break; }
        if (tempGo !== st.nozzleT && (tempGo === bridgeT || st.bridgeCold)) {
          put('; NSO bridge temperature: ' + fmt(tempGo, 0) + (tempGo === bridgeT ? ' for the bridges' : ' after the bridges'));
          put('M104 S' + fmt(tempGo, 0));
          st.nozzleT = tempGo; st.bridgeCold = tempGo === bridgeT;
          bridgeStat.changes++;
        }
      }
      /* the wave temperature (waveLayer): into it a layer early, out of it at the layer after - to the bridge temperature if that layer is cold */
      if (waveT != null && pj >= 1) {
        var wGo = waveLayer[pj] || (pj + 1 < printing.length && waveLayer[pj + 1]);
        var wT = wGo ? waveT : (bridgeT != null && coldLayer[pj] ? bridgeT : layerT);
        if (wT !== st.nozzleT && (wGo || st.waveCold)) {
          put('; NSO wave temperature: ' + fmt(wT, 0) + (wGo ? ' for the waves' : ' after the waves'));
          put('M104 S' + fmt(wT, 0));
          st.nozzleT = wT; st.waveCold = !!wGo;
          waveStat.changes++;
        }
      }
      /* CALIBRATION: the dialed-in pressure advance at the first layer; a PA test's or a fan test's band, marked where it starts */
      /* ...a PA test's first layer too, at the locked K (or the filament's): it printed at whatever K the printer last had - the last tower's
         top band - and its bottom came out starved (the owner, 2026-12-09) */
      if (first && paK != null && !paTest) put(paLine(paK) + ' ; NSO pressure advance');
      else if (first && paTest) put(paLine(paK != null ? paK : S.paDefault) + ' ; NSO pressure advance, the first layer of a PA test');
      if (retractTest) {
        var rNow = bandValue(retractTest, pl);
        R.length = rNow;
        if (notePush(retractBands, rNow, pl, layerNo)) put('; NSO retraction test: ' + rNow + ' mm from z ' + fc(pl.printZ - pl.h, 4));
      }
      if (paTest && !first) {
        var paNow = bandValue(paTest, pl);
        if (notePush(paBands, paNow, pl, layerNo)) {
          if (paSpeed != null) paBands[paBands.length - 1].speed = Math.round(paSpeed);
          put(paLine(paNow) + ' ; NSO PA test: K ' + paNow + ' from z ' + fc(pl.printZ - pl.h, 4) + (paSpeed != null ? ', lines at ' + Math.round(paSpeed) + ' mm/s' : ''));
        }
      }
      wallTests.forEach(function (W, k) {
        var w = wallNow[k];
        if (!w) return;
        var isNew = notePush(W.bands, w.value, pl, layerNo), lb = W.bands[W.bands.length - 1];
        if (w.held != null) lb.held = Math.round(lb.held != null ? Math.min(lb.held, w.held) : w.held);
        if (isNew) put('; NSO ' + W.word + ' wall speed test: ' + w.value + ' mm/s from z ' + fc(pl.printZ - pl.h, 4) +
          (w.held != null ? ' - held at ' + Math.round(w.held) + ' mm/s by the printer\'s top speed or the filament\'s max flow' : ''));
      });
      if (fanTestNow != null && notePush(fanBands, fanTestNow, pl, layerNo)) put('; NSO fan test: ' + fanTestNow + ' % from z ' + fc(pl.printZ - pl.h, 4));
      /* ...not when the layer's first part has its own fan (objectFan): it sets that itself, before its first line */
      var ownFirst = (fanTestNow == null && objFan && items[0] && objFan[items[0].obj] != null && pj >= S.fan.closeFirst) ||
        (objFirst && items[0] && objFirst[items[0].obj] != null && pj < S.fan.closeFirst);
      if (fan !== st.fan && !ownFirst) { put(fanLine(fan)); st.fan = fan; }
      if (S.fan.aux && aux !== st.aux) { put('M106 P2 S' + fc(aux, 2)); st.aux = aux; }
      if (pj === 1) { put('; open powerlost recovery'); put('M1003 S1'); }
      if (flowNow != null && flowBands.length && flowBands[flowBands.length - 1].layerFrom === layerNo) put('; NSO flow test: ' + flowNow + ' mm3/s from z ' + fc(pl.printZ - pl.h, 4) +
        (flowBands[flowBands.length - 1].over ? ' - needs ' + flowBands[flowBands.length - 1].needs + ' mm/s, past the printer\'s ' + Math.round(S.maxXY) + ': not a test' : ''));
      st.objId = -1;
      var layerFan = fan;
      /* a part's outline box on this layer (its paths' points, half a line out), for the fan's stop off the parts */
      var boxes = {};
      var objBox = function (obj) {
        if (boxes[obj]) return boxes[obj];
        var b = [Infinity, Infinity, -Infinity, -Infinity];
        items.forEach(function (q) { if (q.obj !== obj) return; var hw = (q.bead && q.bead.w || 0.5) / 2; q.pts.forEach(function (v) { b[0] = Math.min(b[0], v[0] - hw); b[1] = Math.min(b[1], v[1] - hw); b[2] = Math.max(b[2], v[0] + hw); b[3] = Math.max(b[3], v[1] + hw); }); });
        return (boxes[obj] = b);
      };
      /* the middle of the longest stretch of a travel clear of every part's box on the layer (null: none 4 mm long) - where the head stops
         for the fan, over the plate */
      var clearMid = function (a, b) {
        var dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), N = 400, ids = {}, bxs = [], best = null, run0 = -1;
        if (!(len > 0)) return null;
        items.forEach(function (q) { if (!ids[q.obj]) { ids[q.obj] = 1; bxs.push(objBox(q.obj)); } });
        /* (a part at a time, visitRuns: the layer holds one part - the stop is off every part of the plate, the one just left too) */
        if (res.visits) bxs = bxs.concat(res.visits.boxes);
        var clear = function (u) { var x = a[0] + dx * u, y = a[1] + dy * u; return !bxs.some(function (bx) { return x >= bx[0] && x <= bx[2] && y >= bx[1] && y <= bx[3]; }); };
        for (var i = 0; i <= N; i++) {
          var ok = clear(i / N);
          if (ok && run0 < 0) run0 = i;
          if ((!ok || i === N) && run0 >= 0) { var i1 = ok ? i : i - 1; if (run0 > 0 && i1 < N && (!best || i1 - run0 > best[1] - best[0])) best = [run0, i1]; run0 = -1; }
        }
        if (!best || (best[1] - best[0]) / N * len < 4) return null;
        var um = (best[0] + best[1]) / 2 / N;
        return [a[0] + dx * um, a[1] + dy * um];
      };
      /* A PART'S OWN FAN ON THE WAY (the owner, 2026-12-10, the cooling tiles: "move the tiles away from each other, so the fan can adjust
         during the move, instead of right over the pieces"): to a part with its own fan (objectFan, objectFirstFan), the fan set before the
         travel, not on arrival over it; and for a change of a tenth or more, a stop off the parts on the way - up to a second, the bigger the
         change the longer - for the fan to get there before the first line. zMid: the head's height for the stop (the travel's lift) */
      var fanAhead = function (it, from, to, zMid) {
        var f = it.np ? null : partFanOf(it.obj);
        if (f == null || f === st.fan) return;
        var dFan = Math.abs(f - st.fan) / 255;
        put('; NSO the next part\'s own fan, on the way'); put(fanLine(f));
        st.fan = f;
        var m = dFan >= PART_FAN_WAIT_MIN && from ? clearMid(from, to) : null;
        if (!m) return;
        put('G1 X' + gx(m[0]) + ' Y' + gy(m[1]) + (zMid != null ? ' Z' + fx(zMid) : '') + ' F' + fmt(travelV(first) * 60, 0));
        put('G4 P' + Math.round(Math.min(1, PART_FAN_WAIT * dFan) * 1000) + ' ; NSO the fan settling off the parts');
        fanWaits++;
      };
      /* a part's own fan on this layer (as the path's below: objectFan after the fan-off layers, objectFirstFan on them), or null */
      var partFanOf = function (obj) {
        if (fanTestNow == null && objFan && objFan[obj] != null && pj >= S.fan.closeFirst) return Math.round(objFan[obj] * 255) / 100;
        if (objFirst && objFirst[obj] != null && pj < S.fan.closeFirst) return Math.round(objFirst[obj] * 255) / 100;
        return null;
      };
      var featuresSeen = {};
      if (hookAt === -1) emitHook(li, z);

      items.forEach(function (it, k) {
        if (k === 1 && visitWas != null) { st.builtZ = visitWas; visitWas = null; }      /* (the head is at this part now) */
        var t = it.travel, glided = false, npDown = false;
        var pt = it.pts[0];
        if (ZS) {
          var zv = zObj && zObj[it.obj] != null ? zObj[it.obj] : zPlate;
          if (zv !== ZS.want) { ZS.want = zv; ZS.pending = zv !== ZS.off ? zv : null; put('; NSO Z offset: ' + (zv > 0 ? '+' : '') + fx(zv) + ' mm' + (zObj && zObj[it.obj] != null ? ', this part\'s own' : '')); }
        }
        if (objRetract) {
          if (objRetractBase == null) objRetractBase = R.length;
          var orL = objRetract[it.obj] != null ? objRetract[it.obj] : objRetractBase;
          if (orL !== objRetractNow) { objRetractNow = orL; put('; NSO retraction: ' + orL + ' mm' + (objRetract[it.obj] != null ? ', this part\'s own' : '')); }
          R.length = orL;
        }
        /* THE STEP-BACK STAIRS' DIP IS DRY ALL THE WAY (the owner's P1S, 2026-12-24: "the lines at the base are floating above the plate, so
           they never stick to anything" - the nozzle was primed before each dip and dribbled a thread 15 mm out past both ends of every
           stair, the tangle on the print): no push back before it, and none to pull after - it runs as retracted as it arrived */
        st.dry = !!it.dry;
        var tFirst = first;
        var prev = k ? items[k - 1] : null;
        // ----- the boundary and the travel to this path
        if (k === 0 && vaseHere && !st.retracted && st.x != null) {
          /* a spiral layer: on from where the loop below ended (the same point, or a step along the wall to the nearest on this layer's) */
          openObject(it.obj);
          if (Math.hypot(pt[0] - st.x, pt[1] - st.y) > 1e-3) put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]));
          vaseStat.layers++;
        } else if (k === 0 && hookStart && hookAt !== -3) {
          /* STUDIO'S CORE-XY LAYER CHANGE (the P1S): lift - on the first layer straight up from the bed, after it the spiral - then the
             timelapse, then a filament change if the layer starts on another, then the object, the travel (its F dropped when the lift's is
             in force, as Studio's cooling buffer drops it) and down to the layer */
          var liftF = travelV(first) * 60;
          accel(first ? S.accel.firstTravel : S.accel.travel);
          var lifted = R.hop > 0 && (first || R.onLayerChange);
          /* (after a wave built above as it goes the nozzle stands on what was built, over this layer: the lift starts from its top, st.builtZ -
             the owner's print, 2026-12-20: the spiral came DOWN to the wave layer's hop and crossed the lip) */
          var zOff = Math.max(st.z, st.builtZ || 0) + R.hop;
          if (lifted) { if (first) put('G1 Z' + fx(zOff) + ' F' + fmt(liftF, 0)); else spiral(zOff, false); }
          if (!(MC && it.slot !== st.slot)) fanAhead(it, t.from, pt, lifted ? zOff : null);   /* (a filament change: the fan on arrival) */
          emitHook(li, z);
          /* A BED-SLINGER'S HOOK MOVES THE HEAD (the A1 mini's goes to its purge spot for the photo): Studio then names the lift's height
             again, three decimals as its tower code writes it, and the travel after it carries its F (G1 Z15.400, then G1 X80.473 Y84.181
             F42000 - the owner's four-colour pyramid with the tower, 2026-12-31). A core-XY's hook stays where it is: neither. */
          var hookMoved = !hookAtStart && lifted;
          /* (the third layer's frozen hook ends with that line already: its nozzle check moves the head on every plate) */
          if (hookMoved && !/^G1 Z\d*\.\d{3}$/.test(W.lines[W.lines.length - 1])) put('G1 Z' + zOff.toFixed(3));
          st.hookMovedF = hookMoved ? liftF : null;
          var towerNow = TW && pj <= TW.last && (!TW.layers[pj].changes.length || it.slot !== st.slot);
          if (towerNow) {
            /* the tower first - on a layer with no change, or one that starts on another filament - then the object, from the tower's slow
               lift; a layer that starts on the loaded filament goes to the tower at its first change */
            towerVisit(pj, TW.layers[pj].changes.length ? 0 : -1, z, first, 'start');
            st.towerK = TW.layers[pj].changes.length ? 1 : 0;
            openObject(it.obj);
            accel(travelA(first));
            put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(liftF, 0));
          } else {
            st.towerK = 0;
            var changed = MC && it.slot !== st.slot ? changeFilament(it.slot, z, first) : false;
            openObject(it.obj);
            put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + (lifted && !changed && !hookMoved ? '' : ' F' + fmt(liftF, 0)));
          }
          st.hookMovedF = null;
          put('G1 Z' + fx(z));
          /* (a curved line first on its layer or its part: down to its own start before the filament is pushed back - the owner's nonplanar domes,
             2026-12-24, primed at the layer's top, 3.4 mm over the lowest dome's rim) */
          if (it.np && it.dz) { put('G1 Z' + fx(z + it.dz[0])); npDown = true; }
          deretract();
        } else if (k === 0) {
          var changed0 = MC && it.slot !== st.slot ? changeFilament(it.slot, z, first, R.hop > 0) : false;
          openObject(it.obj);
          if (first) {
            accel(S.accel.firstTravel);
            if (!changed0) fanAhead(it, t.from, pt, null);
            put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(S.speed.firstTravel * 60, 0));
            if (R.hop > 0) put('G1 Z' + fx(z + R.hop));
            put('G1 Z' + fx(z));
          } else {
            accel(S.accel.travel);
            if (changed0) {
              put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(S.speed.travel * 60, 0));
              put('G1 Z' + fx(z));
            } else if (R.hop > 0 && R.onLayerChange) {
              var zUp = Math.max(st.z, st.builtZ || 0) + R.hop;   /* (over what a wave built above: see the core-XY change) */
              spiral(zUp, false);
              fanAhead(it, t.from, pt, zUp);
              put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' Z' + fx(zUp) + ' F' + fmt(S.speed.travel * 60, 0));
              put('G1 Z' + fx(z));
            } else if (st.builtZ > z + 1e-6) {
              /* (no hop at the layer change, and plastic standing over this layer: up clear of it, across, then down - never down along the travel) */
              var zClear = st.builtZ + Math.max(R.hop, 0.4);
              put('G1 Z' + fx(zClear) + ' F' + fmt(S.speed.travel * 60, 0));
              fanAhead(it, t.from, pt, zClear);
              put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(S.speed.travel * 60, 0));
              put('G1 Z' + fx(z));
            } else {
              fanAhead(it, t.from, pt, null);
              put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' Z' + fx(z) + ' F' + fmt(S.speed.travel * 60, 0));
            }
          }
          /* (a curved line first on its layer or its part: down to its own start before the filament is pushed back - the owner's nonplanar domes,
             2026-12-24, primed at the layer's top, 3.4 mm over the lowest dome's rim) */
          if (it.np && it.dz) { put('G1 Z' + fx(z + it.dz[0])); npDown = true; }
          deretract();
        } else if (MC && it.slot !== st.slot && TW && pj <= TW.last) {
          /* a change between two paths of a layer, at the tower: from the path just printed to the tower and back to the next path */
          towerVisit(pj, st.towerK, z, first, 'mid');
          st.towerK++;
          openObject(it.obj);
          accel(travelA(first));
          put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(travelV(first) * 60, 0));
          put('G1 Z' + fx(z));
          st.wipeLifted = false; st.zLift = 0;
          /* (a curved line first on its layer or its part: down to its own start before the filament is pushed back - the owner's nonplanar domes,
             2026-12-24, primed at the layer's top, 3.4 mm over the lowest dome's rim) */
          if (it.np && it.dz) { put('G1 Z' + fx(z + it.dz[0])); npDown = true; }
          deretract();
        } else if (MC && it.slot !== st.slot) {
          /* a change between two paths of a layer (two objects of different filaments): closed out, changed, and back down to the layer */
          flushRetract();
          closeObject();
          changeFilament(it.slot, z, first);
          openObject(it.obj);
          accel(travelA(first));
          put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(travelV(first) * 60, 0));
          put('G1 Z' + fx(z));
          st.wipeLifted = false; st.zLift = 0;
          /* (a curved line first on its layer or its part: down to its own start before the filament is pushed back - the owner's nonplanar domes,
             2026-12-24, primed at the layer's top, 3.4 mm over the lowest dome's rim) */
          if (it.np && it.dz) { put('G1 Z' + fx(z + it.dz[0])); npDown = true; }
          deretract();
        } else {
          flushRetract();
          var atHop = false;
          /* a tie above (it.lift): up before the step to it, so the nozzle never drags across the fronts it ties */
          /* ...UP only: to a LOWER lifted line (built above as it goes: from the top of one strip to the foot of the next, when no front comes
             between - the last strips, laid after the waves are done) the nozzle would come straight DOWN here, into what it has just laid
             (the owner's 60 mm lip, 2026-12-20: "a hard bounce or two ... comes off the top and bounces down like it's a spring board" - 2.2 mm
             into the lip). It goes down after the travel, at the line's own start (wentDown, below). */
          if (it.lift > 0 && it.lift > (st.zLift || 0)) {
            /* ...STEPPED OFF FIRST (the owner, 2026-12-19: the back edge "pulling up a bit", where each front climbs): straight up off a strand's
               end, the end still soft on the nozzle's tip, tugged it up at every front; on along the strand past the part's edge, into the air,
               the thread snaps level, and the climb is clear of the part - from there over to the tie (the drop's side, sideways first, was flat) */
            var pv = items[k - 1], pe = pv && pv.pts.length > 1 ? pv.pts[pv.pts.length - 1] : null, pa = pe ? pv.pts[pv.pts.length - 2] : null;
            if (t.retract && pv && pv.wave && it.wave && it.lift > (st.zLift || 0) && pe && it.section && it.section.length) {
              var dd = dist(pa, pe), so = dd > EPS ? [pe[0] + (pe[0] - pa[0]) * WAVE_STEP_OFF_MM / dd, pe[1] + (pe[1] - pa[1]) * WAVE_STEP_OFF_MM / dd] : null;
              if (so && !insideRings(it.section, so[0], so[1])) { accel(travelA(first)); put('G1 X' + gx(so[0]) + ' Y' + gy(so[1]) + ' F' + fmt(travelV(first) * 60, 0)); }
            }
            /* (from the wave up onto the first strip, unretracted: well clear of the fronts just laid on the way back over them - at the
               strip's own height the nozzle is a layer above them, and they are the softest of the lip; then down at the strip's start) */
            if (t.waveUp) {
              put('G1 Z' + fx(z + it.lift + R.hop)); accel(travelA(first));
              put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(travelV(first) * 60, 0));
            }
            put('G1 Z' + fx(z + it.lift)); st.zLift = it.lift;
          }
          if (k - 1 === hookAt) {
            // the hook: lift in a circle, close the object, the photo, open the object again
            /* the head leaves for the photo whatever the lift: the way back is a travel with its own F and Z, never a glide (with no z hop - CR-TPU
               since 2026-11-25 - a top run's glide after the hook went at the hook's F18000) */
            if (R.hop > 0) spiral(z + R.hop, first);
            atHop = true;
            closeObject();
            emitHook(li, z);
            openObject(it.obj);
          } else if (it.obj !== prev.obj) {
            closeObject();
            openObject(it.obj);
          }
          /* BACK TO THE WAVE FROM A STRIP BUILT ABOVE: DOWN ON THE LAST FRONT LAID, THE FILAMENT PUSHED BACK THERE, then the step out to the new
             front's start - not down at that start, out past the wave's edge over nothing, where what was pushed back standing still (and
             what hung from the nozzle after the travel) went down as a glob at the leading edge, front after front (the owner's 60 x 60 lips,
             2026-12-21: "these little globs seem to have been following the leading edge ... coming up from hops up and down from the wave,
             then getting dragged"). On the last front, WAVE_PRIME_IN_MM in from its end: on the sheet, under the strips still to come, and
             clear of the strips that stand (the nearest is a step back behind that front) */
          var landAt = pt, lf = st.lastFront;
          if (t.retract && !atHop && it.wave && !it.build && !(it.lift > 0) && prev && prev.build && lf && lf.li === li && lf.obj === it.obj) {
            var fp = lf.pts, eN = fp[fp.length - 1], e0 = fp[fp.length - 2];
            var sl = Math.hypot(eN[0] - e0[0], eN[1] - e0[1]);
            if (dist(eN, pt) < WAVE_PRIME_NEAR_MM && sl > 3 * WAVE_PRIME_IN_MM) landAt = [eN[0] + (e0[0] - eN[0]) * WAVE_PRIME_IN_MM / sl, eN[1] + (e0[1] - eN[1]) * WAVE_PRIME_IN_MM / sl];
          }
          if (t.retract || atHop) {
            var ptStart = pt; pt = landAt;
            accel(travelA(first));
            if (!atHop && prev && it.obj !== prev.obj) fanAhead(it, t.from, pt, t.hop ? z + R.hop : null);
            /* (to a curved line the head is already up, as high as the surface between needs: straight across at that height) */
            if (atHop || (it.np && k > 0 && items[k - 1].np)) put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(travelV(first) * 60, 0));
            /* (over what was built above as it goes: STRAIGHT UP first, then across - not up along the travel, through the strips that stand
               between: a round band or a corner, 2026-12-21, the travel from one side of the post to the other climbing from 5.4 through what
               stood 7.6 high round the post. A straight band's travels run along its strips and never met them) */
            else if (t.hop && st.builtZ > z) { put('G1 Z' + fx(Math.max(z + R.hop + Math.max(st.zLift || 0, it.lift > 0 ? it.lift : 0), st.builtZ + R.hop))); put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(travelV(first) * 60, 0)); }
            else if (t.hop) put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' Z' + fx(Math.max(z + R.hop + Math.max(st.zLift || 0, it.lift > 0 ? it.lift : 0), st.builtZ > z ? st.builtZ + R.hop : 0)) + ' F' + fmt(travelV(first) * 60, 0));   /* (over the ties: a hop above them) */
            else put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(travelV(first) * 60, 0));
            /* (a wipe rose, and no hop takes the nozzle down again: down to the layer before the line starts) */
            /* ...a curved line: down to its own start on the surface, and only then the filament pushed back - not into the air above it */
            if (it.np) { put('G1 Z' + fx(z + it.dz[0])); npDown = true; }
            /* ...a tie above (it.lift): down only to its own height - the floors under it are laid already (the multi-level tie) */
            var wentDown = !it.np && (atHop || t.hop || st.wipeLifted || (st.zLift || 0) !== (it.lift > 0 ? it.lift : 0));
            if (wentDown) put('G1 Z' + fx(z + (it.lift > 0 ? it.lift : 0)));
            st.zLift = it.lift > 0 && !it.np && (wentDown || st.zLift === it.lift) ? it.lift : 0;
            st.wipeLifted = false; st.z = z;
            deretract();
            pt = ptStart;
            if (landAt !== pt) put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(WAVE_PRIME_STEP_V * 60, 0));     /* (out to the front's start) */
          } else if (it.np && st.npStep && !atHop) {
            /* a curved line's step from the one before (npStep): straight to its start and its height, no lift */
            /* ...at the higher of its two ends - up first if the new line starts higher, down after if lower - never sloping into either */
            var zS = z + it.dz[0], zHi = Math.max(zS, st.npEndZ);
            if (zS > st.npEndZ + 1e-6) put('G1 Z' + fx(zS));
            put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' Z' + fx(zHi) + (it.glide ? '' : ' F' + fmt(it.v * 60, 3)));
            glided = !!it.glide;
          } else if (it.glide && !atHop) {
            /* a monotonic line's step to its next line (the slicer's path.glide): Studio's ExtrusionMultiPath writes it as a bare move at the line's
               own speed and acceleration - "G1 X Y", no F, no M204 - so the nozzle steps across and goes on */
            put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]));
            glided = true;
          } else if (!(t.d < 1e-6 && it.wave)) {         /* (a wave strand cut in three for its turns runs straight on: no travel of nothing) */
            accel(t.d < 2 ? S.accel.short : travelA(first));
            put('G1 X' + gx(pt[0]) + ' Y' + gy(pt[1]) + ' F' + fmt(travelV(first) * 60, 0));
          }
        }
        /* ...and down again for the next front only once over it, past the ties */
        if (!(it.lift > 0) && st.zLift) { put('G1 Z' + fx(z)); st.zLift = 0; }
        /* a PA line's own K before it, once the moves before it are done (M400, as Studio's line test); the filament's (or the dialed-in) K
           back for whatever follows the lines */
        if (it.paK != null && st.paLineK !== it.paK) { put('M400'); put(paLine(it.paK) + ' ; NSO PA line: K ' + it.paK + ', ' + Math.round(it.v) + ' mm/s'); st.paLineK = it.paK; }
        else if (it.paK == null && st.paLineK != null) { put('M400'); put(paLine(paK != null ? paK : S.paDefault) + ' ; NSO PA lines done'); st.paLineK = null; }
        // ----- the path
        if (it.feature !== st.feature) {
          put('; FEATURE: ' + it.feature);
          st.feature = it.feature; st.lw = null;
        }
        if (Math.abs(st.lh - it.bead.h) > 1e-9) { put('; LAYER_HEIGHT: ' + fc(it.bead.h, 6)); st.lh = it.bead.h; }
        if (st.lw !== it.bead.w) { put('; LINE_WIDTH: ' + fc(it.bead.w, 6)); st.lw = it.bead.w; }
        featuresSeen[it.feature] = 1;
        var bridgeFan = fanTestNow == null && (it.feature === 'Bridge' || it.feature === 'Overhang wall') &&
          S.cooling.enable_overhang_bridge_fan && pj >= S.fan.closeFirst;
        var fanNow = bridgeFan ? Math.max(layerFan, Math.round(S.cooling.overhang_fan_speed * 255) / 100) : layerFan;
        var wf = waveFanOf(it);
        if (fanTestNow == null && wf != null && pj >= S.fan.closeFirst) fanNow = Math.round(wf * 255) / 100;   /* a wave under its own fan (and what is built with it) */
        var ownFan = fanTestNow == null && objFan && objFan[it.obj] != null && pj >= S.fan.closeFirst ? Math.round(objFan[it.obj] * 255) / 100 : null;
        if (ownFan != null) fanNow = ownFan;                                                                             /* the part's own fan, fixed */
        if (objFirst && objFirst[it.obj] != null && pj < S.fan.closeFirst) fanNow = Math.round(objFirst[it.obj] * 255) / 100;   /* its own first layers fan */
        if (fanNow !== st.fan) { put(fanLine(fanNow)); st.fan = fanNow; }
        /* a smoothed speed change (smoothSpeeds): each move at its own cap, never over the line's speed */
        var vAt = function (m0) { return it.vCap && it.vCap[m0] < it.v ? it.vCap[m0] : it.v; };
        var fNow = vAt(1) * 60;
        if (!(glided && Math.abs(st.lastF - fNow) < 1e-6)) put('G1 F' + fmt(fNow, 3));
        accel(it.a);
        var x = pt[0], y = pt[1];
        var lastPts = [it.pts[0]];
        /* a scarf joint (scarfLoop): the loop begins under the layer and climbs; each move carries its Z while it differs from the layer's */
        var zNow = z;
        /* (what was built above with a wave stands until the layers reach it: a hop clears its top, st.builtZ, whichever layer it is on) */
        if (it.build && it.lift > 0 && !(st.builtZ >= z + it.lift)) st.builtZ = z + it.lift;
        /* (the last wave front laid, for the way back to the wave from a strip: see landAt) */
        /* (a front's coasted end is the same line on: the last front is the whole of it) */
        if (it.wave && !it.build && !(it.lift > 0) && it.feature === 'Overhang wall' && it.pts.length >= 2) st.lastFront = it.coast && st.lastFront && st.lastFront.li === li && st.lastFront.obj === it.obj ? { li: li, obj: it.obj, pts: st.lastFront.pts.slice(0, -1).concat([it.pts[it.pts.length - 1]]) } : { li: li, obj: it.obj, pts: it.pts };
        if (it.dz && (it.np || Math.abs(it.dz[0]) > 1e-6)) { zNow = z + it.dz[0]; if (!npDown && !(it.lift > 0 && st.zLift === it.lift)) put('G1 Z' + fx(zNow)); if (it.lift > 0) st.zLift = it.lift; }
        npDown = false;
        for (var m = 1; m < it.pts.length; m++) {
          var tx = +fx(it.pts[m][0]), ty = +fx(it.pts[m][1]);
          var d = Math.hypot(tx - x, ty - y);
          if (!(d > 5e-4)) continue;
          if (it.np) d = Math.hypot(d, z + it.dz[m] - zNow);       /* a curved line's length is along the surface */
          var e = it.bead.area * d / filA * F.flow * (objFlow && objFlow[it.obj] ? objFlow[it.obj] : 1) * (first ? firstK : 1) * (it.leF || 1) *
            (it.feature === 'Top surface' ? topK * (objTop && objTop[it.obj] ? objTop[it.obj] : 1) : 1) * (it.ef ? it.ef[m] : 1);
          var fm = vAt(m) * 60;
          if (Math.abs(fm - fNow) > 1e-6) { put('G1 F' + fmt(fm, 3)); fNow = fm; }
          var zm = it.dz ? z + it.dz[m] : z, zw = Math.abs(zm - zNow) > 1e-6 ? ' Z' + fx(zm) : '';
          zNow = zm;
          if (!(e > 0)) { put('G1 X' + gx(tx) + ' Y' + gy(ty) + zw); x = tx; y = ty; lastPts.push([tx, ty]); continue; }
          put('G1 X' + gx(tx) + ' Y' + gy(ty) + zw + ' E' + fe(e));
          st.extruded += e;
          st.bySlot[it.slot] = (st.bySlot[it.slot] || 0) + e;
          x = tx; y = ty;
          lastPts.push([tx, ty]);
        }
        st.lastF = fNow;
        st.x = x; st.y = y; st.z = z;
        st.pending = { it: it, lastPts: lastPts };
        /* OFF A CURVED LINE, UP FIRST: retracted where it ends (no wipe - a wipe back along it runs into the slope) and lifted over the layer's
           highest point before anything else moves the head - a travel at the line's end height would cut through the surface beside it */
        if (it.np) {
          st.pending.lastPts = [lastPts[lastPts.length - 1]];
          flushRetract();
          /* ...over the layer's highest point; or, to the next curved line close by, only as high as the surface between can reach: no higher
             than the higher end plus the layer's steepest slope over half the way (a glide to the next fill line is a hop of a few tenths) */
          var nIt = items[k + 1], zEnd = z + it.dz[it.dz.length - 1];
          st.z = z + Math.max(R.hop, NP_LIFT_MM);
          st.npStep = false;
          /* ...and to the next line a step away (a fill line's turn to the one beside it), no lift at all: a straight step to its start, along the
             surface - the owner's first NSO dome (2026-12-04) had a blob on the top wherever the lines were short and every end lifted and came back */
          if (nIt && nIt.np && !(nIt.travel && nIt.travel.retract) && dist(nIt.pts[0], [x, y]) <= NP_STEP_MM) { st.npStep = true; st.z = z; st.npEndZ = zEnd; }
          else if (nIt && nIt.np && nIt.obj === it.obj) {        /* (retracted or not: a hop of a few tenths to the next curved line) */
            var dn = dist(nIt.pts[0], [x, y]), steepL = S.np.maxTan;
            items.forEach(function (q) { if (q.npSteep > steepL) steepL = q.npSteep; });
            var zHop = Math.max(zEnd, z + nIt.dz[0]) + steepL * dn / 2 + NP_HOP_MM;
            if (zHop < st.z) st.z = zHop;
          }
          if (!st.npStep) put('G1 Z' + fx(st.z) + ' F' + fmt(Math.min(S.speed.travel, S.np.zMax) * 60, 0));
          npStat.lines++;
        }
        var nextIt = k + 1 < items.length ? items[k + 1] : null;
        var fanHeld = wf != null && nextIt && (it.build || nextIt.build) && waveFanOf(nextIt) != null;   /* (wave to strip to wave: one fan - or, a floor fan set, straight to it: never by way of the layer's) */
        if (ownFan == null && !fanHeld && ((bridgeFan && (!nextIt || (nextIt.feature !== 'Bridge' && nextIt.feature !== 'Overhang wall'))) ||
            (!bridgeFan && it.wave && st.fan !== layerFan && !(nextIt && nextIt.wave && nextIt.waveFan === it.waveFan)) ||
            (!bridgeFan && !it.wave && it.build && wf != null && st.fan !== layerFan))) {
          put(fanLine(layerFan)); st.fan = layerFan;
        }
      });
      rec.features = Object.keys(featuresSeen);
      if (visitWas != null) { st.builtZ = visitWas; visitWas = null; }
      rec.lineTo = W.lines.length;
      startPos = endPos;
    }

    // ----- the last path: closed out the way a layer change would, then the lift
    if (printing.length > 1) { put('; close powerlost recovery'); put('M1003 S0'); }
    flushRetract();
    accel(S.accel.travel);
    if (R.hop > 0) spiral(top + R.hop, false);
    closeObject();
    if (remainingOn) putRemaining([]);
    if (ZS) ZS.on = false;
    var bodyTo = W.lines.length;
    // the time, from the lines themselves
    var est = estimateLines(W.lines.slice(bodyFrom, bodyTo), { jerk: S.jerk, accel: S.accel.def });
    var bodySeconds = est.seconds;   // the bridge temperature changes on the fly: no time of its own
    /* THE START ROUTINE'S TIME, FOR THIS FILAMENT (the owner, 2026-11-15: Studio read NSO's TPU string test as 6 m 54 s of preparation, NSO
       had counted 5 m 40 s). Pr.timing.startSeconds is measured on the Studio slice the block was frozen from, a PLA one; the block's purges run
       at the filament's own flush speed (3.2 mm^3/s for TPU, 12 for PLA), so the same block takes longer. The difference is the block's own
       moves timed twice - with this print's values and with the frozen slice's - so the waits for temperature, which are the printer's, stay
       as measured. */
    var startS = Pr.timing.startSeconds;
    if (Pr.values) {
      var startTime = function (v) { return estimateLines(thaw(Pr.start, v, flags).filter(function (l) { return typeof l === 'string' && l.charAt(0) !== '@'; }).map(function (l) { return l.trim(); })   /* the purges are indented inside M620 */, { jerk: S.jerk, accel: S.accel.def }).seconds; };
      var refVals = Object.assign({}, vals, { nozzle: Pr.values.nozzle, nozzleT: Pr.values.nozzleT, filamentType: Pr.values.filamentType, flushV: Pr.values.flushV, flushT: Pr.values.flushT, ow: Pr.values.ow });
      startS = Math.max(0, startS + startTime(vals) - startTime(refVals));
    }
    var lineTime = function (i) { return startS + est.times[i - bodyFrom]; };
    layers.forEach(function (rec) {
      rec.clockFrom = rec.lineFrom > bodyFrom ? lineTime(rec.lineFrom - 1) : startS;
      rec.clockTo = lineTime(rec.lineTo - 1);
    });

    thaw(Pr.beforeEnd, vals, flags).forEach(function (l) { put(l); });
    thaw(Pr.end, vals, flags).forEach(function (l) { if (l.charAt(0) !== '@') put(l); });

    // ----- the file
    var totalSeconds = startS + bodySeconds + Pr.timing.endSeconds;
    var lengthMm = st.extruded + (Pr.purgeMm || 0);
    var volume = lengthMm * filA;
    var density = opts.configOver && parseFloat(opts.configOver.filament_density) > 0 ? parseFloat(opts.configOver.filament_density)
      : parseFloat((/^; filament_density = ([\d.]+)/m.exec(Pr.configBlock.join('\n')) || [0, 1.24])[1]);
    var cfgOf = function (k) { var m = new RegExp('^; ' + k + ' = (.*)$', 'm').exec(Pr.configBlock.join('\n')); return m ? m[1] : ''; };
    var heights = res.objects.map(function (ob) {
      var h = 0; ob.layers.forEach(function (Ly) { if (Ly && Ly.paths.length) h = Math.max(h, Ly.printZ); });
      return h;
    });
    var slotTotals = null;
    if (MC) {
      /* MULTI-COLOUR: each slot's length, volume and weight - what it printed, its purges, and the start block's purge for the first -
         as Studio's header lists them, one a filament of the project */
      var lst = function (k) { var v = opts.config[k]; return Array.isArray(v) ? v : v == null ? [] : String(v).split(/[;,]/); };
      slotTotals = [];
      for (var sl = 0; sl < MC.n; sl++) {
        var dia = +(lst('filament_diameter')[sl] || F.diameter), den = +(lst('filament_density')[sl] || density);
        var mm = (st.bySlot[sl] || 0) + (sl === MC.initial ? (Pr.purgeMm || 0) : 0);
        var vol = mm * Math.PI * dia * dia / 4;
        slotTotals.push({ slot: sl, mm: mm, volume: vol, grams: vol / 1000 * den, density: den, diameter: dia });
      }
      lengthMm = slotTotals.reduce(function (a, t) { return a + t.mm; }, 0);
      volume = slotTotals.reduce(function (a, t) { return a + t.volume; }, 0);
    }
    var joinT = function (key, d) { return slotTotals.map(function (t) { return t[key].toFixed(d); }).join(','); };
    var head = ['; HEADER_BLOCK_START', '; BambuStudio ' + Pr.studio,
      '; model printing time: ' + duration(bodySeconds) + '; total estimated time: ' + duration(totalSeconds),
      '; total layer number: ' + totalLayers,
      '; total filament length [mm] : ' + (slotTotals ? joinT('mm', 2) : lengthMm.toFixed(2)),
      '; total filament volume [cm^3] : ' + (slotTotals ? joinT('volume', 2) : volume.toFixed(2)),              // mm^3 under Studio's label, as Studio writes it
      '; total filament weight [g] : ' + (slotTotals ? joinT('grams', 2) : (volume / 1000 * density).toFixed(2))];
    if (labelled) {
      head.push('; model label id: ' + idList);
      head.push('; object max height: ' + heights.map(function (h) { return h.toFixed(2); }).join(','));
    }
    head.push('; filament_density: ' + (slotTotals ? slotTotals.map(function (t) { return gnum(t.density); }).join(',') : cfgOf('filament_density')));
    head.push('; filament_diameter: ' + (slotTotals ? slotTotals.map(function (t) { return gnum(t.diameter); }).join(',') : cfgOf('filament_diameter')));
    head.push('; max_z_height: ' + top.toFixed(2));
    head.push('; filament: ' + (slotTotals ? slotTotals.filter(function (t) { return t.mm > 0; }).map(function (t) { return t.slot + 1; }).join(',') : '1'));
    head.push('; support_material_on_wipe_tower: 0');
    head.push('; HEADER_BLOCK_END');

    var outLines = head.concat(['', '; CONFIG_BLOCK_START'], configLines(Pr, S, opts.configOver), ['; CONFIG_BLOCK_END', '', '; EXECUTABLE_BLOCK_START']);
    var mark = function (t) {
      t = Math.min(t, totalSeconds);
      return { p: Math.floor(100 * t / totalSeconds), r: Math.floor((totalSeconds - t) / 60) };
    };
    var m0 = mark(0);
    outLines.push('M73 P0 R' + m0.r);
    var lastP = 0, lastR = m0.r;
    var emitMark = function (t) {
      var mk = mark(t);
      var p = Math.max(lastP, mk.p), r = Math.min(lastR, mk.r);
      if (p === lastP && r === lastR) return;
      outLines.push('M73 P' + p + ' R' + r);
      lastP = p; lastR = r;
    };
    for (var i = 0; i < W.lines.length; i++) {
      var ln = W.lines[i];
      if (typeof ln !== 'string') { emitMark(ln.at); continue; }
      if (i >= bodyFrom && i < bodyTo && /^G[123] X/.test(ln)) emitMark(lineTime(i > bodyFrom ? i - 1 : i));
      outLines.push(ln);
    }
    outLines.push('M73 P100 R0');
    outLines.push('; EXECUTABLE_BLOCK_END');
    outLines.push('');

    return {
      ok: true, reason: '', gcode: outLines.join('\n'), layers: layers, settings: S,
      labels: ids.map(function (id, i) { return { id: id, name: res.objects[i].name, index: i, maxHeight: heights[i] }; }),
      labelled: labelled,
      stats: {
        layers: totalLayers, maxZ: top, filamentMm: lengthMm, bodyFilamentMm: st.extruded, volumeMm3: volume,
        grams: slotTotals ? slotTotals.reduce(function (a, t) { return a + t.grams; }, 0) : volume / 1000 * density, box: box,
        filaments: slotTotals ? slotTotals.map(function (t) { return { slot: t.slot, mm: t.mm, grams: t.grams }; }) : null,
        changes: MC ? MC.changes.slice() : null,
        /* the prime tower: where it stands (plate coordinates, its brim's edge) and on how many layers; or why there is none */
        tower: TW ? { x: TW.x, y: TW.y, width: TW.W, depth: TW.D, box: [TW.box.x0, TW.box.y0, TW.box.x1, TW.box.y1], layers: TW.last + 1, moved: TW.moved } : null,
        towerNote: towerNote,
        pauses: pauseStat.length ? pauseStat : null,
        /* spiral vase: how many layers ran straight on from the one below (no hop, no retraction) */
        vase: vaseStat.layers ? { layers: vaseStat.layers } : null,
        flowTest: flowTest ? flowBands : null,
        fanTest: fanTest ? fanBands : null,                    // [{ value (%), fromZ, toZ, layerFrom }]
        paTest: paTest ? paBands : null,
        outerSpeedTest: wallTests.filter(function (W) { return W.key === 'outerSpeedTest'; }).map(function (W) { return W.bands; })[0] || null,   // [{ value (mm/s), fromZ, toZ, layerFrom, held? }]
        innerSpeedTest: wallTests.filter(function (W) { return W.key === 'innerSpeedTest'; }).map(function (W) { return W.bands; })[0] || null,
        retractTest: retractTest ? retractBands : null,       // [{ value (mm), fromZ, toZ, layerFrom }]                       // [{ value (K), fromZ, toZ, layerFrom }]
        pressureAdvance: paK != null && !paTest ? paK : null,
        objectFlow: objFlow, objectSmallPerim: S.objSmallPerim,
        objectFan: objFan, objectRetract: objRetract, partFanWaits: fanWaits,
        objectFirstFan: objFirst,
        firstLayerFlow: firstK !== 1 ? firstK : null,
        topSurfaceFlow: topK !== 1 ? topK : null,
        objectTopFlow: objTop,
        interfaceWait: ifaceWait ? { seconds: ifaceWait, layers: ifaceStat } : null,
        speedPct: speedK !== 1 ? +(speedK * 100).toFixed(1) : null,
        speedRamp: rampStat,
        coolWait: coolWait ? { seconds: coolWait, layers: waitStat.layers, total: +waitStat.total.toFixed(1) } : null,
        waveTemp: waveT != null ? waveStat : null,
        nonplanar: npStat.layers ? npStat : null,
        bridgeTemp: bridgeT != null ? { temp: bridgeT, changes: bridgeStat.changes, layers: bridgeStat.layers, fromLayer: +opts.bridgeTempFrom >= 2 ? +opts.bridgeTempFrom : null } : null,
        tempBands: steps ? bands : null,                       // the temperature steps as written: [{ temp, fromZ, layer }]
        seconds: { start: startS, body: bodySeconds, end: Pr.timing.endSeconds, total: totalSeconds }
      }
    };
  }

  // ===========================================================================
  // The .gcode.3mf
  // ===========================================================================

  /**
   * plan(), then the Bambu .gcode.3mf around it (nso-gcode3mf-write.js): the
   * template's project settings with NSO's cooling keys on every filament slot,
   * the objects named, the time and weight from the plan. Studio opens it as a
   * project and sends it to the printer without slicing it.
   * @returns {Promise<{bytes, plan, fields}>}
   */
  function toGcode3mf(res, opts) {
    var P = plan(res, opts);
    if (!P.ok) return Promise.reject(new Error(P.reason));
    var G3 = lazy('nso-gcode3mf-write.js', 'NSO_Gcode3mf'), W3 = lazy('nso-3mf.js', 'NSO3MF');
    if (!G3 || !W3) return Promise.reject(new Error('nso-gcode3mf-write.js and nso-3mf.js are required'));
    var cooling = opts.cooling == null ? Cooling.DEFAULT_PROFILE_ID : opts.cooling;
    var values = typeof cooling === 'object' ? cooling : Cooling.resolveValues(cooling);
    var settings = W3.overlayProjectSettings(opts.config, values);
    var first = P.layers[0];
    /* THE TEST'S STEPS AS STUDIO'S MARKS (the owner, 2026-12-05: NSO's tower opened in Studio showed none of its temperature changes; a
       MakerWorld tower shows each as "Custom" on the layer slider): Metadata/custom_gcode_per_layer.xml, one entry a step, its line as Studio
       would put it (a calibration band's own tagged line - a flow band's is a comment, which Studio shows and prints nothing for) */
    var marks = [], zNow = 0;
    String(P.gcode).split('\n').forEach(function (l) {
      var m = /^; Z_HEIGHT: ([\d.]+)/.exec(l);
      if (m) { zNow = +m[1]; return; }
      if (/ ; NSO temperature step$|^; NSO (fan test|PA test|flow test|retraction test): /.test(l) || / ; NSO PA test: /.test(l)) marks.push({ z: zNow, gcode: l.trim() });
    });
    var esc = function (t) { return String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
    var extra = (opts.extraFiles || []).slice();
    if (marks.length) extra.push({ name: 'Metadata/custom_gcode_per_layer.xml', text: '<?xml version="1.0" encoding="utf-8"?>\n<custom_gcodes_per_layer>\n<plate>\n<plate_info id="1"/>\n' +
      marks.map(function (c) { return '<layer top_z="' + (+c.z.toFixed(4)) + '" type="4" extruder="1" color="" extra="' + esc(c.gcode) + '" gcode="' + esc(c.gcode) + '"/>'; }).join('\n') +
      '\n<mode value="SingleExtruder"/>\n</plate>\n</custom_gcodes_per_layer>\n' });
    return G3.writeDetailed({
      gcode: P.gcode,
      config: settings,
      objects: P.labels.map(function (l) { return { identify_id: String(l.id), name: l.name }; }),
      printer: { model_id: opts.printer.modelId, nozzle: opts.printer.nozzle },
      estimate: { seconds: P.stats.seconds.total, grams: P.stats.grams, firstLayerSeconds: first.clockTo - first.clockFrom },
      wipeTower: P.stats.tower ? { bbox: P.stats.tower.box } : null,
      date: opts.date,
      extraFiles: extra.length ? extra : null       /* NSO's own parts (Metadata/nso_calibration.json) and Studio's marks for the steps */
    }).then(function (w) { return { bytes: w.bytes, plan: P, fields: w.fields }; });
  }

  function fanLine(v) { return 'M106 S' + fc(v, 2); }

  /** The auxiliary (chamber-side) fan on printers that have one: off for
   *  close_additional_fan_first_x_layers, then additional_cooling_fan_speed %. */
  function auxFanFor(S, layerIndex) {
    if (!S.fan.aux || layerIndex < S.fan.closeAux) return 0;
    return Math.floor(S.fan.auxPercent * 255 / 100);          /* Studio's set_additional_fan: (int)(255.0 * speed / 100.0), 70 % is 178 */
  }

  return {
    settingsFrom: settingsFrom,
    engineOptions: engineOptions,
    extruderOffset: extruderOffset,
    coolingValues: coolingValues,
    featureSpeed: featureSpeed,
    beadOf: beadOf,
    beadArea: beadArea,
    moveSeconds: moveSeconds,
    runSeconds: runSeconds,
    estimateLines: estimateLines,
    plan: plan,
    toGcode3mf: toGcode3mf,
    thaw: thaw,
    studioTemplate: studioTemplate,
    dropRepeatedF: dropRepeatedF,
    configValue: configValue,
    firstLayerBox: firstLayerBox,
    objectMask: objectMask,
    duration: duration,
    SPIRAL_R: SPIRAL_R,
    RETRACT_DURING_WIPE: RETRACT_DURING_WIPE
  };
});
