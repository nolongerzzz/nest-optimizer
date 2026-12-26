/*
 * NSO sliced-G-code toolpath reader
 * ---------------------------------
 * Turns an ALREADY-SLICED Bambu Studio project (`*.gcode.3mf`) into real,
 * editable NSO geometry: every extrusion move in `Metadata/plate_N.gcode`
 * becomes a flat line solid at the width and height that move actually prints
 * at, grouped by the slicer's own `; FEATURE:` tag.
 *
 * SCOPE - read this before extending it.
 * This is an IMPORTER AND RENDERER, nothing else. It reads a file the slicer
 * has already written and draws what is in it. It is NOT a slicer, it does not
 * run in real time, and it never tries to predict or reproduce what Bambu
 * Studio would decide. Input is always a sliced file out of Bambu Studio; if
 * the archive carries no plate G-code there is nothing here to do and the
 * reader says so rather than guessing.
 *
 * What it reads out of the archive:
 *
 *   Metadata/plate_1.gcode ...  the sliced toolpath (one part per plate)
 *
 * The ZIP walk is `NSO3MFRead.openZip()` - the same central-directory reader
 * the geometry importer uses, which inflates entries on demand, so nothing but
 * the one G-code part is ever touched.
 *
 * WIDTH AND HEIGHT ARE MEASURED, NOT ASSUMED
 * Each move's cross-section comes from that move's OWN extrusion:
 *
 *     volume  = dE * PI * (filament_diameter / 2)^2      dE from the G-code
 *     A       = volume / distance                        distance from X/Y
 *     A       = h * (w - h) + PI * h^2 / 4               stadium cross-section
 *  => w       = A / h + h * (1 - PI / 4)
 *
 * which is the exact inverse of the flow model the slicer used on the way in.
 * `filament_diameter` is read from the file's own trailing config comments, and
 * `h` from the file's own `; LAYER_HEIGHT:` where Bambu wrote one, otherwise
 * from the measured Z step between layers. Every move records which source its
 * height came from (`heightSource`) so a check can assert the file was read
 * rather than a default applied - see `meta.assumed`.
 *
 * No third-party dependencies, and the same code runs in the page and under
 * Node for tools/gcode-test.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NSOGcodeLines = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var DEFAULT_FILAMENT_DIAMETER = 1.75;   // mm, only if the file names none
  var DEFAULT_LAYER_HEIGHT = 0.2;         // mm, only if the file names none
  var ARC_SEGMENT_MM = 0.4;               // chord length when flattening G2/G3

  // ===========================================================================
  // Plate parts
  // ===========================================================================

  var PLATE_GCODE_RE = /^Metadata\/plate_(\d+)\.gcode$/i;

  /**
   * Plate G-code parts in a sliced 3MF, ascending by plate number.
   * @param {{names: function(): string[]}} zip  an NSO3MFRead.openZip() handle
   * @returns {{name: string, plate: number}[]}
   */
  function listPlateGcode(zip) {
    var out = [];
    zip.names().forEach(function (n) {
      var m = PLATE_GCODE_RE.exec(n);
      if (m) out.push({ name: n, plate: parseInt(m[1], 10) });
    });
    out.sort(function (a, b) { return a.plate - b.plate; });
    return out;
  }

  // ===========================================================================
  // Comment tags Bambu Studio writes
  // ===========================================================================

  var RE_FEATURE      = /^\s*;\s*(?:FEATURE|TYPE)\s*:\s*(.+?)\s*$/i;
  var RE_Z_HEIGHT     = /^\s*;\s*Z_HEIGHT\s*:\s*([-+]?[\d.]+)\s*$/i;
  var RE_LAYER_HEIGHT = /^\s*;\s*LAYER_HEIGHT\s*:\s*([-+]?[\d.]+)\s*$/i;
  var RE_LINE_WIDTH   = /^\s*;\s*LINE_WIDTH\s*:\s*([-+]?[\d.]+)\s*$/i;
  /* A strand laid in AIR is not squashed to the layer height: its flow over the layer height (the stadium model) makes it far wider than it
     lies. NSO's waves (the owner, 2026-12-19: drawn "thicker than they actually print ... sawtooth points on ribbons that are too wide"):
     0.15 mm^3 a mm read as 0.78 mm wide at 0.2 mm, the fronts 0.35 apart - the file's own LINE_WIDTH (0.437, the round strand) is what is
     laid. Such a line is drawn at the width the file states when its flow would make it this much wider. */
  var AIR_FEATURES = { 'Overhang wall': 1, 'Bridge': 1 };
  var AIR_WIDTH_OVER = 1.35;
  var RE_CHANGE_LAYER = /^\s*;\s*(?:CHANGE_LAYER|LAYER_CHANGE)\s*$/i;
  var RE_LAYER_NUM    = /^\s*;\s*layer\s+num\/total_layer_count\s*:\s*(\d+)/i;
  var RE_FILAMENT_D   = /^\s*;\s*filament_diameter\s*=\s*([\d.]+)/i;
  var RE_OBJECT_ID    = /^\s*;\s*OBJECT_ID\s*:\s*(\d+)\s*$/i;
  var RE_WIPE_START   = /^\s*;\s*WIPE_START\s*$/i;
  var RE_WIPE_END     = /^\s*;\s*WIPE_END\s*$/i;

  // A word out of a G-code line: letter + signed number. Comments are stripped
  // first, so a `;` inside a parameter is not a concern.
  var RE_WORD = /([A-Za-z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g;

  function codePart(line) {
    var i = line.indexOf(';');
    return i === -1 ? line : line.slice(0, i);
  }

  function words(code) {
    var out = {};
    RE_WORD.lastIndex = 0;
    var m;
    while ((m = RE_WORD.exec(code)) !== null) {
      out[m[1].toUpperCase()] = parseFloat(m[2]);
    }
    return out;
  }

  // ===========================================================================
  // Flow model
  // ===========================================================================

  /**
   * Extruded width for one move, from that move's own numbers.
   * Inverse of the slicer's stadium cross-section: A = h(w-h) + PI h^2 / 4.
   *
   * @param {number} dE      filament advanced, mm
   * @param {number} dist    XY distance travelled, mm
   * @param {number} h       layer height, mm
   * @param {number} filD    filament diameter, mm
   * @returns {number} width in mm, or 0 when the move cannot have a width
   */
  function widthFromExtrusion(dE, dist, h, filD) {
    if (!(dE > 0) || !(dist > 0) || !(h > 0) || !(filD > 0)) return 0;
    var area = (dE * Math.PI * filD * filD / 4) / dist;   // mm^2 per mm of path
    var w = area / h + h * (1 - Math.PI / 4);
    return w > 0 ? w : 0;
  }

  /**
   * Cross-section area of a stadium-profile line - the forward direction of
   * `widthFromExtrusion`, kept beside it so a check can round-trip the pair.
   */
  function areaFromWidth(w, h) {
    if (!(w > 0) || !(h > 0)) return 0;
    return h * (w - h) + Math.PI * h * h / 4;
  }

  // ===========================================================================
  // Parser
  // ===========================================================================

  /**
   * Walk a sliced G-code file and collect its real extrusion moves.
   *
   * @param {string} text          the whole plate G-code
   * @param {object} [opts]
   * @param {number} [opts.filamentDiameter]  override; normally read from the file
   * @returns {{moves: object[], layers: object[], features: object[],
   *            meta: object, warnings: string[]}}
   */
  /**
   * A line that changes a setting mid-print, in words: NSO's calibration steps (their own tagged lines) and any custom per-layer G-code
   * (Studio's ; CUSTOM_GCODE block: M104 / M106 / M900 / M220 / M221 / pause). { kind, text, code } or null. `custom`: the line is in a
   * CUSTOM_GCODE block.
   */
  function eventOf(raw, next, custom) {
    var m, t = raw.trim();
    if ((m = /^M104 S(\d+) ; NSO temperature step/.exec(t))) return { kind: 'temp', text: 'Nozzle to ' + m[1] + ' \u00b0C (temperature test band)', code: t };
    if ((m = /^; NSO fan test: ([\d.]+) %/.exec(t))) return { kind: 'fan', text: 'Part fan to ' + m[1] + ' % (cooling test band)', code: t };
    if ((m = /(?:^|^M900 [^;]*); NSO PA test: K ([\d.]+)(?:.*lines at (\d+) mm\/s)?/.exec(t))) return { kind: 'pa', text: 'Pressure advance K ' + m[1] + ' (pressure advance band)' + (m[2] ? ', walls at ' + m[2] + ' mm/s' : ''), code: t };
    if ((m = /^; NSO flow test: ([\d.]+) mm3\/s.*needs (\d+) mm\/s, past the printer's (\d+)/.exec(t)))
      return { kind: 'flow', text: m[1] + ' mm\u00b3/s would need ' + m[2] + ' mm/s, past the printer\'s ' + m[3] + ' - it prints slower, not a test', code: t };
    if ((m = /^; NSO flow test: ([\d.]+) mm3\/s/.exec(t))) return { kind: 'flow', text: 'Every line at ' + m[1] + ' mm\u00b3/s (max flow band)', code: t };
    if ((m = /^; NSO (outer|inner) wall speed test: (\d+) mm\/s(?:.*held at (\d+) mm\/s)?/.exec(t)))
      return { kind: 'speed', text: (m[1] === 'outer' ? 'Outer wall' : 'Inner walls') + ' at ' + m[2] + ' mm/s (wall speed band)' + (m[3] ? ', held at ' + m[3] + ' mm/s by the printer\'s top speed or the filament\'s max flow' : ''), code: t };
    if ((m = /^; NSO retraction test: ([\d.]+) mm/.exec(t))) return { kind: 'retract', text: 'Retraction ' + m[1] + ' mm (retraction band)', code: t };
    if ((m = /^; NSO bridge temperature: (\d+) (.*)/.exec(t))) return { kind: 'temp', text: 'Nozzle to ' + m[1] + ' \u00b0C ' + m[2], code: t };
    if ((m = /^; NSO wave temperature: (\d+) (.*)/.exec(t))) return { kind: 'temp', text: 'Nozzle to ' + m[1] + ' \u00b0C ' + m[2], code: t };
    if ((m = /^; NSO pause before the layer at ([\d.]+)/.exec(t))) return { kind: 'pause', text: 'Pause before the layer at ' + m[1] + ' mm', code: t };
    if ((m = /^M900 K([\d.]+).*; NSO pressure advance/.exec(t))) return { kind: 'pa', text: 'Pressure advance K ' + (+m[1]) + ' (the filament\'s, for the whole print)', code: t };
    if ((m = /^M900 K([\d.]+).*Override pressure advance/i.exec(t))) return { kind: 'pa', text: 'Pressure advance K ' + (+m[1]) + ' (the slicer\'s, for the whole print)', code: t };
    if (!custom) return null;
    if ((m = /^M10[49] S(\d+)/.exec(t))) return { kind: 'temp', text: 'Nozzle to ' + m[1] + ' \u00b0C', code: t };
    if ((m = /^M106 (?:P1 )?S(\d+)/.exec(t))) return { kind: 'fan', text: 'Part fan to ' + Math.round(+m[1] / 2.55) + ' %', code: t };
    if ((m = /^M900 K([\d.]+)/.exec(t))) return { kind: 'pa', text: 'Pressure advance K ' + (+m[1]), code: t };
    if ((m = /^M220 S(\d+)/.exec(t))) return { kind: 'speed', text: 'Speed to ' + m[1] + ' %', code: t };
    if ((m = /^M221 S(\d+)/.exec(t))) return { kind: 'flow', text: 'Flow to ' + m[1] + ' %', code: t };
    if (/^(M400 U1|M601|M600)\b/.test(t)) return { kind: 'pause', text: 'Pause', code: t };
    if (t && t.charAt(0) !== ';') return { kind: 'custom', text: 'Custom G-code: ' + t, code: t };
    return null;
  }

  function parseGcode(text, opts) {
    opts = opts || {};
    var warnings = [];
    var lines = String(text).split(/\r\n|\n|\r/);

    // --- machine state -----------------------------------------------------
    var absXYZ = true;        // G90 / G91
    var absE = true;          // M82 / M83 - Bambu writes M83, but do not assume
    var sawEMode = false;
    var x = 0, y = 0, z = 0, e = 0;
    var havePos = false;
    var feed = 0;             // the modal F, mm/min (0 until the file sets one)
    var inWipe = false;       // between ; WIPE_START and ; WIPE_END

    // --- the moves that lay nothing ------------------------------------------
    // Travels, retractions, unretractions (primes), wipes and Z moves, in file
    // order, each with `after` = how many extrusion moves came before it - so a
    // reader can put them back between the moves they fall between (G-scope's
    // Play row does, to show the nozzle's whole path and the time it takes).
    // They are not in `moves`: nothing else reads them. opts.motions === false
    // skips them.
    var keepMotions = opts.motions !== false;
    var motions = [];
    function pushMotion(kind, x0, y0, z0, x1, y1, z1, dE) {
      if (!keepMotions) return;
      motions.push({
        kind: kind, x0: x0, y0: y0, z0: z0, x1: x1, y1: y1, z1: z1,
        e: dE, f: feed, line: curLine, after: moves.length,
        layerRef: layerIndex >= 0 ? layers[layerIndex] : null
      });
    }

    // --- file-declared settings -------------------------------------------
    var filD = 0;
    var layerHeightTag = 0;   // most recent ; LAYER_HEIGHT:
    var zHeightTag = 0;       // most recent ; Z_HEIGHT:
    var atTagSeen = false;    // since that tag the nozzle has been at the tag's height or over it (so a line under it came DOWN to where it is)
    var events = [], pendingCustom = false;
    var prevLayerZ = 0;
    var haveLayerZ = false;

    // --- grouping ----------------------------------------------------------
    var feature = '';
    var objectId = null;
    var layerIndex = -1;
    var moves = [];
    var layers = [];
    var heightSourceCount = { tag: 0, zstep: 0, firstLayer: 0, fallback: 0 };

    // --- continuous extrusion runs -----------------------------------------
    // `run` numbers the stretches the nozzle printed without stopping. It is
    // bumped by the first thing that genuinely interrupts the bead: a motion
    // with no positive E (a travel, a wipe, a Z hop or a layer's Z step), a
    // retraction (negative E, with or without motion), or a G92 that moves
    // the position. Nothing else - a feed-rate line, an M-code, a FEATURE tag
    // or an E-only prime is not a stop, and the bead carries on through it.
    // The solid reconstruction (nso-gcode-solid.js) caps a sweep only where
    // this says a run begins or ends.
    var run = 0;
    var runOpen = false;
    var runBreaks = { travel: 0, retract: 0, zmove: 0, reposition: 0 };
    function breakRun(why) {
      if (!runOpen) return;
      run++;
      runOpen = false;
      runBreaks[why]++;
    }

    function currentLayer() {
      if (layerIndex < 0) {
        layers.push({ index: 0, z: z, height: 0, moveStart: moves.length, moveEnd: moves.length });
        layerIndex = 0;
      }
      return layers[layerIndex];
    }

    // Height for a move landing at printing height `atZ`, in the order the
    // file's own evidence allows.
    function heightAt(atZ) {
      if (layerHeightTag > 0) return { h: layerHeightTag, src: 'tag' };
      if (haveLayerZ) {
        var d = atZ - prevLayerZ;
        if (d > 1e-6) return { h: d, src: 'zstep' };
      }
      if (atZ > 1e-6 && layers.length <= 1) return { h: atZ, src: 'firstLayer' };
      return { h: DEFAULT_LAYER_HEIGHT, src: 'fallback' };
    }

    /* THE FILAMENT EACH MOVE PRINTS IN (G-scope's Colour by filament, the owner 2026-12-14): 0-based, from the tool changes - Bambu's
       M620 S<n>A (the AMS loading slot n: the first one, in the start block, is the filament the print starts in) and T<n> (n < 255; T255
       unloads, T1000 is the start block's own) - with the file's filament_colour, filament_settings_id and per-filament grams */
    var tool = 0, toolSeen = false, filColours = null, filNames = null, filGrams = null, toolChanges = [];
    // What the file says about itself, for G-scope's Print settings (2026-12-17): the slicer's HEADER_BLOCK ("; key: value" -
    // print time, filament length and weight, layer count) and every "; key = value" of its CONFIG_BLOCK, as written.
    var header = {}, config = {}, inHeader = false;
    function setTool(n, li) {
      if (n === tool && toolSeen) return;
      var was = tool;
      tool = n; toolSeen = true;
      if (!layers.length) return;                       /* the start block's load: where the print starts, not a change */
      var lz = zHeightTag || z, last = toolChanges[toolChanges.length - 1];
      toolChanges.push({ from: was, to: n, z: lz, layer: layers.length - 1, line: li + 1 });
      if (last && last.layer === layers.length - 1 && last.ev) {
        last.ev.text += ' \u2192 ' + (n + 1); last.ev.code += ' / T' + n; toolChanges[toolChanges.length - 1].ev = last.ev;
      } else {
        var ev = { kind: 'filament', text: 'Filament ' + (was + 1) + ' \u2192 ' + (n + 1), code: 'T' + n, z: lz, layer: layers.length - 1, line: li + 1, to: n };
        toolChanges[toolChanges.length - 1].ev = ev;
        events.push(ev);
      }
    }
    var curLine = 0;          // the 1-based G-code line being read (a move remembers it: G-scope's Play row shows it)
    var liftedFrom = null;
    var lineWidthTag = 0;     // the file's `; LINE_WIDTH:` for the feature being read (0: none since the feature tag)    // a lifted line's own layer Z (a wave tie): it is drawn at its Z, kept with its layer (zLevel)
    function pushMove(x0, y0, x1, y1, atZ, dE) {
      var dx = x1 - x0, dy = y1 - y0;
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (!(dist > 1e-9)) return;                       // retract / prime, not a line
      var hh = heightAt(atZ);
      var w = widthFromExtrusion(dE, dist, hh.h, filD || DEFAULT_FILAMENT_DIAMETER);
      if (!(w > 0)) return;
      var wSrc = 'flow';
      if (lineWidthTag > 0 && AIR_FEATURES[feature] && w > lineWidthTag * AIR_WIDTH_OVER) { w = lineWidthTag; wSrc = 'tag'; }
      var lay = currentLayer();
      moves.push({
        index: moves.length,
        x0: x0, y0: y0, x1: x1, y1: y1,
        z: atZ,
        zLevel: liftedFrom != null ? liftedFrom : atZ,
        e: dE,
        f: feed,
        length: dist,
        width: w,
        widthSource: wSrc,
        height: hh.h,
        heightSource: hh.src,
        angle: Math.atan2(dy, dx),
        feature: feature || 'Unknown',
        objectId: objectId,
        layer: lay.index,
        run: run,
        line: curLine,
        filament: tool
      });
      runOpen = true;
      heightSourceCount[hh.src]++;
      lay.moveEnd = moves.length;
      if (!(lay.height > 0)) lay.height = hh.h;
    }

    // Flatten a G2/G3 arc into chords. Bambu emits these when arc fitting is
    // on; the extrusion is spread over the arc by length, same as the firmware.
    function pushArc(x0, y0, x1, y1, i, j, cw, atZ, dE) {
      var cx = x0 + i, cy = y0 + j;
      var r = Math.sqrt(i * i + j * j);
      if (!(r > 1e-9)) { pushMove(x0, y0, x1, y1, atZ, dE); return; }
      var a0 = Math.atan2(y0 - cy, x0 - cx);
      var a1 = Math.atan2(y1 - cy, x1 - cx);
      var sweep = a1 - a0;
      if (cw) { while (sweep >= 0) sweep -= 2 * Math.PI; }
      else    { while (sweep <= 0) sweep += 2 * Math.PI; }
      var arcLen = Math.abs(sweep) * r;
      var n = Math.max(1, Math.ceil(arcLen / ARC_SEGMENT_MM));
      var px = x0, py = y0;
      for (var k = 1; k <= n; k++) {
        var a = a0 + sweep * (k / n);
        var qx = cx + r * Math.cos(a), qy = cy + r * Math.sin(a);
        // The last chord ends on the commanded end point itself, not on the
        // circle evaluated there: the two differ in the last bits, and the
        // next move starts from the commanded point, so anything else leaves
        // a sub-nanometre step between two moves that are one bead.
        if (k === n) { qx = x1; qy = y1; }
        pushMove(px, py, qx, qy, atZ, dE / n);
        px = qx; py = qy;
      }
    }

    for (var li = 0; li < lines.length; li++) {
      curLine = li + 1;
      var raw = lines[li];
      if (!raw) continue;

      // ---- the print's own setting changes (the owner, 2026-12-05: "see the custom changes marked on the layers of the g-scope
      //      slidebar with a plain english note of what it does, so I could verify the test is valid") ----
      if (layers.length) { var ev = eventOf(raw, li + 1 < lines.length ? lines[li + 1] : '', pendingCustom); if (ev) { ev.z = zHeightTag || z; ev.layer = layers.length - 1; ev.line = li + 1; events.push(ev); } }
      if (/^\s*;\s*CUSTOM_GCODE\s*$/i.test(raw)) { pendingCustom = true; continue; }
      if (raw.charAt(0) !== ';' && raw.charAt(0) !== ' ') pendingCustom = false;

      // ---- comment tags ----
      var m;
      if ((m = RE_FEATURE.exec(raw)) !== null) { feature = m[1]; lineWidthTag = 0; continue; }
      if ((m = RE_LINE_WIDTH.exec(raw)) !== null) { lineWidthTag = parseFloat(m[1]); continue; }
      if (raw.charAt(0) === ';') {
        if (inHeader) {
          if (/HEADER_BLOCK_END/.test(raw)) inHeader = false;
          else if ((m = /^;\s*([^:=]+?)\s*:\s*(.*)$/.exec(raw))) header[m[1].toLowerCase()] = m[2].trim();
        } else if (/^;\s*HEADER_BLOCK_START/.test(raw)) inHeader = true;
        else if ((m = /^; ([a-z][a-z0-9_]*) = (.*)$/.exec(raw))) config[m[1]] = m[2];
        if ((m = /^;\s*filament_colou?r\s*=\s*(.+)$/i.exec(raw))) { filColours = m[1].split(/[;,]/).map(function (c) { return c.trim().replace(/"/g, ''); }); continue; }
        if ((m = /^;\s*filament_settings_id\s*=\s*(.+)$/i.exec(raw))) { filNames = m[1].split(/";"|;/).map(function (c) { return c.trim().replace(/^"|"$/g, ''); }); continue; }
        if ((m = /^;\s*total filament weight \[g\]\s*:\s*(.+)$/i.exec(raw))) { filGrams = m[1].split(',').map(function (c) { return parseFloat(c); }); continue; }
      }
      if (RE_WIPE_START.test(raw)) { inWipe = true; continue; }
      if (RE_WIPE_END.test(raw)) { inWipe = false; continue; }
      if ((m = RE_LAYER_HEIGHT.exec(raw)) !== null) { layerHeightTag = parseFloat(m[1]); continue; }
      if ((m = RE_OBJECT_ID.exec(raw)) !== null) { objectId = parseInt(m[1], 10); continue; }
      if ((m = RE_FILAMENT_D.exec(raw)) !== null) {
        var d = parseFloat(m[1]);
        if (d > 0) filD = d;
        continue;
      }
      if ((m = RE_Z_HEIGHT.exec(raw)) !== null) {
        var zt = parseFloat(m[1]);
        if (haveLayerZ && layers.length) prevLayerZ = layers[layers.length - 1].z;
        zHeightTag = zt;
        atTagSeen = false;
        continue;
      }
      if (RE_CHANGE_LAYER.test(raw) || RE_LAYER_NUM.test(raw)) {
        if (RE_LAYER_NUM.test(raw)) continue;            // informational only
        // A new layer starts empty; its Z arrives with the next Z_HEIGHT or G1 Z.
        if (layers.length) prevLayerZ = layers[layers.length - 1].z;
        haveLayerZ = layers.length > 0;
        layers.push({
          index: layers.length,
          z: zHeightTag || z,
          height: 0,
          moveStart: moves.length,
          moveEnd: moves.length
        });
        layerIndex = layers.length - 1;
        layerHeightTag = 0;                              // re-read per layer
        continue;
      }

      var code = codePart(raw);
      if (!/[A-Za-z]/.test(code)) continue;

      // ---- modal state ----
      if (/^\s*G90(\D|$)/i.test(code)) { absXYZ = true; continue; }
      if (/^\s*G91(\D|$)/i.test(code)) { absXYZ = false; continue; }
      if (/^\s*M82(\D|$)/i.test(code)) { absE = true; sawEMode = true; continue; }
      if (/^\s*M83(\D|$)/i.test(code)) { absE = false; sawEMode = true; continue; }
      if (/^\s*G92(\D|$)/i.test(code)) {
        var g92 = words(code);
        if (g92.E !== undefined) e = g92.E;
        if (g92.X !== undefined) x = g92.X;
        if (g92.Y !== undefined) y = g92.Y;
        if (g92.Z !== undefined) z = g92.Z;
        if (g92.X !== undefined || g92.Y !== undefined || g92.Z !== undefined) breakRun('reposition');
        continue;
      }

      var tm = /^\s*M620 S(\d+)A/i.exec(code);
      if (tm) { if (!toolSeen && !moves.length) { tool = +tm[1]; toolSeen = true; } continue; }
      tm = /^\s*T(\d+)\s*$/i.exec(code);
      if (tm) { var tn = +tm[1]; if (tn < 255) setTool(tn, li); continue; }

      var gm = /^\s*G([0-3])(\D|$)/i.exec(code);
      if (!gm) continue;
      var g = parseInt(gm[1], 10);
      var w2 = words(code);

      var nx = w2.X !== undefined ? (absXYZ ? w2.X : x + w2.X) : x;
      var ny = w2.Y !== undefined ? (absXYZ ? w2.Y : y + w2.Y) : y;
      var nz = w2.Z !== undefined ? (absXYZ ? w2.Z : z + w2.Z) : z;

      if (w2.F !== undefined && w2.F > 0) feed = w2.F;
      var dE = 0;
      if (w2.E !== undefined) {
        dE = absE ? (w2.E - e) : w2.E;
        e = absE ? w2.E : e + w2.E;
      }

      var movedXY = nx !== x || ny !== y, movedZ = nz !== z;
      if (zHeightTag > 0 && nz >= zHeightTag - 0.05) atTagSeen = true;
      var extruding = havePos && dE > 0 && (g === 1 || g === 2 || g === 3);
      if (!extruding) {
        if (dE < 0) breakRun('retract');
        else if (movedZ) breakRun('zmove');
        else if (movedXY) breakRun('travel');
        if (havePos) {
          if (dE < 0) pushMotion(movedXY ? 'wipe' : 'retract', x, y, z, nx, ny, nz, dE);
          else if (movedXY) pushMotion(inWipe ? 'wipe' : 'travel', x, y, z, nx, ny, nz, dE);
          else if (movedZ) pushMotion('zmove', x, y, z, nx, ny, nz, dE);
        }
      } else if (!movedXY && g === 1) {
        pushMotion('unretract', x, y, z, nx, ny, nz, dE);   // an E-only prime: not a line
      }
      if (extruding) {
        // The move prints at the Z it ends at; the layer's Z_HEIGHT tag wins
        // where the file gave one, because a Z hop lands mid-move otherwise.
        var lay0 = currentLayer();
        /* ...except a line that carries its own Z while it extrudes - a nonplanar layer's (each point at the surface's height) or a scarf's
           climb: it is drawn where it is laid, and so is the rest of that layer (the owner's NSO dome, 2026-12-04: its curved layers were
           drawn as flat discs at their tags, the top one floating over the part) */
        if (w2.Z !== undefined) lay0.ownZ = true;
        /* ...and a line laid a layer or two over its tag on purpose - NSO's wave tie (o.waveTie: after each front the nozzle steps up a
           layer and lays a bead over the joint, 'G1 Z' then the line): drawn up there, where it is laid, not flat on the wave under it
           (the owner, 2026-12-18: "I don't see a step up at all in the slice") */
        /* ...or many layers over it - the layers built above a wave as it goes (o.waveBuildUp: a strip of each, every climb, all in the wave
           layer's block; the owner, 2026-12-20: "Slices with no top as well" - the top was in the file, drawn flat on the wave) */
        var lifted = zHeightTag > 0 && nz > zHeightTag + 0.05 && nz < zHeightTag + 45;
        /* ...or well under its tag - a curved layer's line that runs level for its first stretch (the owner's nonplanar domes, 2026-12-24: "got a
           few floating walls" - a rim wall's first 16 mm, laid at the rim before any move of the layer had carried a Z, drawn at the layer's
           tag: the dome's crown, 2 mm over the rim). A flat layer's lines are at their tag; nothing is laid under it but a curved one */
        /* (only once the nozzle has been seen at the tag's height or over it in this layer and came down: a file whose Z is not where its tags
           are - no Z moves at all, or tags a step ahead - keeps its tags) */
        var under = zHeightTag > 0 && atTagSeen && nz < zHeightTag - 0.05;
        var atZ = zHeightTag > 0 && !lay0.ownZ && !lifted && !under ? zHeightTag : nz;
        /* ...but it stays in its layer: G-scope's levels, its slider and Play go by zLevel, so a wave's ties play in the file's order between the
           fronts - each front, then the climb over it - not pulled out into a level of their own after the whole wave (the owner, 2026-12-18:
           "there's no stepping going on whatsoever") */
        liftedFrom = lifted && !lay0.ownZ ? zHeightTag : null;
        if (!(lay0.z > 0)) lay0.z = atZ;
        if (g === 1) {
          pushMove(x, y, nx, ny, atZ, dE);
        } else {
          pushArc(x, y, nx, ny, w2.I || 0, w2.J || 0, g === 2, atZ, dE);
        }
      }

      x = nx; y = ny; z = nz;
      havePos = true;
    }

    // Drop layers that never printed anything, and renumber so the slider's
    // indices are contiguous.
    var kept = [];
    layers.forEach(function (L) {
      if (L.moveEnd > L.moveStart) { L.index = kept.length; kept.push(L); }
    });
    kept.forEach(function (L) {
      for (var k = L.moveStart; k < L.moveEnd; k++) moves[k].layer = L.index;
    });
    // After the last line laid is the machine's end G-code - a lift, parking, a
    // cooling wait's moves - which is no layer's: keep what finishes the last line
    // (its wipe and retraction) up to the first Z move, and drop the rest.
    var tail = -1;
    for (var ti = 0; ti < motions.length; ti++) if (motions[ti].after === moves.length) { tail = ti; break; }
    if (tail >= 0) {
      var cut = motions.length;
      for (var tj = tail; tj < motions.length; tj++) {
        if (motions[tj].kind === 'zmove') { cut = tj + 1; break; }
        if (motions[tj].kind !== 'retract' && motions[tj].kind !== 'wipe') { cut = tj; break; }
      }
      motions.length = cut;
    }
    var keptSet = new Set(kept);
    motions.forEach(function (mo) {
      mo.layer = mo.layerRef && keptSet.has(mo.layerRef) ? mo.layerRef.index : -1;
      delete mo.layerRef;
    });

    // Feature groups, in the order the slicer printed them.
    var byName = new Map();
    moves.forEach(function (mv) {
      var g2 = byName.get(mv.feature);
      if (!g2) { g2 = { name: mv.feature, moves: [], length: 0 }; byName.set(mv.feature, g2); }
      g2.moves.push(mv.index);
      g2.length += mv.length;
    });
    var features = Array.from(byName.values());

    if (!filD) warnings.push('filament_diameter not in the file - assumed ' + DEFAULT_FILAMENT_DIAMETER + ' mm');
    if (!sawEMode) warnings.push('neither M82 nor M83 seen - E read as absolute');
    if (heightSourceCount.fallback) {
      warnings.push(heightSourceCount.fallback + ' move(s) had no layer height in the file - assumed ' +
                    DEFAULT_LAYER_HEIGHT + ' mm');
    }
    if (!moves.length) warnings.push('no extrusion moves found');

    return {
      events: events,
      moves: moves,
      motions: motions,
      header: header,
      config: config,
      layers: kept,
      features: features,
      meta: {
        filamentDiameter: filD || DEFAULT_FILAMENT_DIAMETER,
        filamentDiameterFromFile: !!filD,
        absoluteE: absE,
        eModeFromFile: sawEMode,
        heightSources: heightSourceCount,
        // How many continuous extrusion runs the file breaks into, and what
        // broke them. `runCount` is one past the highest `run` on a move.
        runCount: moves.length ? moves[moves.length - 1].run + 1 : 0,
        runBreaks: runBreaks,
        // True when anything at all fell back to a constant rather than the
        // file's own numbers. Checks assert this is false on a real slice.
        assumed: !filD || !sawEMode || heightSourceCount.fallback > 0,
        layerCount: kept.length,
        moveCount: moves.length,
        /* the filaments the moves print in, 0-based slot -> { colour, name, grams }; the changes, each { from, to, z, layer, line } */
        filaments: (function () {
          var used = {}, n = 0;
          moves.forEach(function (mv) { used[mv.filament] = (used[mv.filament] || 0) + 1; if (mv.filament + 1 > n) n = mv.filament + 1; });
          var out = [];
          for (var k = 0; k < n; k++) out.push({ slot: k, colour: filColours && filColours[k] ? filColours[k] : null, name: filNames && filNames[k] ? filNames[k] : null,
                                                 grams: filGrams && isFinite(filGrams[k]) ? filGrams[k] : null, moves: used[k] || 0 });
          return out;
        })(),
        toolChanges: toolChanges.map(function (c) { return { from: c.from, to: c.to, z: c.z, layer: c.layer, line: c.line }; })
      },
      warnings: warnings
    };
  }

  // ===========================================================================
  // Geometry - one flat line solid per move
  // ===========================================================================

  /**
   * The printed solid for a single extrusion move: a closed box `width` across,
   * `height` tall, hanging below the move's Z (the nozzle's Z is the TOP of the
   * bead), swept along the move. 12 triangles, outward normals, Z up in
   * millimetres - the same shape and axes STLLoader hands the app, so the
   * result goes through addModelFromZUpGeometry() like any other import.
   *
   * @param {object} mv    a move from parseGcode()
   * @param {Float32Array|number[]} out  appended to
   * @returns {typeof out}
   */
  function extrudeFlatLine(mv, out) {
    out = out || [];
    var dx = mv.x1 - mv.x0, dy = mv.y1 - mv.y0;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (!(len > 1e-9) || !(mv.width > 0) || !(mv.height > 0)) return out;
    var ux = dx / len, uy = dy / len;      // along
    var px = -uy, py = ux;                 // across
    var hw = mv.width / 2;
    var zTop = mv.z, zBot = mv.z - mv.height;

    // Corners: 0..3 bottom (start-left, start-right, end-right, end-left),
    // 4..7 the same at the top.
    var c = [
      [mv.x0 - px * hw, mv.y0 - py * hw, zBot],
      [mv.x0 + px * hw, mv.y0 + py * hw, zBot],
      [mv.x1 + px * hw, mv.y1 + py * hw, zBot],
      [mv.x1 - px * hw, mv.y1 - py * hw, zBot],
      [mv.x0 - px * hw, mv.y0 - py * hw, zTop],
      [mv.x0 + px * hw, mv.y0 + py * hw, zTop],
      [mv.x1 + px * hw, mv.y1 + py * hw, zTop],
      [mv.x1 - px * hw, mv.y1 - py * hw, zTop]
    ];

    // Wound counter-clockwise seen from OUTSIDE, so face normals point out and
    // the shell has positive signed volume - an inward winding here exports as
    // an inside-out STL, which the checks below pin down.
    var faces = [
      [0, 2, 3], [0, 1, 2],   // bottom (normal -Z)
      [4, 6, 5], [4, 7, 6],   // top    (normal +Z)
      [0, 5, 1], [0, 4, 5],   // start cap
      [2, 7, 3], [2, 6, 7],   // end cap
      [1, 6, 2], [1, 5, 6],   // +across side
      [3, 4, 0], [3, 7, 4]    // -across side
    ];
    for (var f = 0; f < faces.length; f++) {
      for (var v = 0; v < 3; v++) {
        var p = c[faces[f][v]];
        out.push(p[0], p[1], p[2]);
      }
    }
    return out;
  }

  var TRIS_PER_MOVE = 12;
  var FLOATS_PER_MOVE = TRIS_PER_MOVE * 9;

  /**
   * Flat-line geometry for a set of moves, as one non-indexed position array.
   * Triangles come out in move order, `TRIS_PER_MOVE` per move, so a caller can
   * map any triangle back to the move that printed it (see `moveOfTriangle`).
   *
   * @param {object[]} moves
   * @returns {{positions: Float32Array, moveIds: Int32Array, trisPerMove: number}}
   */
  function buildLineGeometry(moves) {
    // Written straight into a Float32Array sized for every move, then trimmed:
    // the same corners, faces and float32 values extrudeFlatLine pushes, without
    // a 12-triangles-a-move JS array to grow and copy (G-scope's pull of a
    // 200,000-move piece spent 0.7 s here; the check that held the two equal,
    // value for value, retired with the old build - see git log).
    var out = new Float32Array(moves.length * FLOATS_PER_MOVE);
    var ids = new Int32Array(moves.length);
    var w = 0, n = 0;
    for (var i = 0; i < moves.length; i++) {
      var mv = moves[i];
      var dx = mv.x1 - mv.x0, dy = mv.y1 - mv.y0;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (!(len > 1e-9) || !(mv.width > 0) || !(mv.height > 0)) continue;
      var ux = dx / len, uy = dy / len;
      var px = -uy, py = ux;
      var hw = mv.width / 2;
      var zTop = mv.z, zBot = mv.z - mv.height;
      var ax = mv.x0 - px * hw, ay = mv.y0 - py * hw;   // corner 0 / 4
      var bx = mv.x0 + px * hw, by = mv.y0 + py * hw;   // corner 1 / 5
      var cx = mv.x1 + px * hw, cy = mv.y1 + py * hw;   // corner 2 / 6
      var ex = mv.x1 - px * hw, ey = mv.y1 - py * hw;   // corner 3 / 7
      var C = BOX_CORNERS;
      C[0] = ax; C[1] = ay; C[2] = zBot;  C[3] = bx; C[4] = by; C[5] = zBot;
      C[6] = cx; C[7] = cy; C[8] = zBot;  C[9] = ex; C[10] = ey; C[11] = zBot;
      C[12] = ax; C[13] = ay; C[14] = zTop; C[15] = bx; C[16] = by; C[17] = zTop;
      C[18] = cx; C[19] = cy; C[20] = zTop; C[21] = ex; C[22] = ey; C[23] = zTop;
      for (var f = 0; f < 36; f++) {
        var k = BOX_FACES[f] * 3;
        out[w++] = C[k]; out[w++] = C[k + 1]; out[w++] = C[k + 2];
      }
      ids[n++] = mv.index;
    }
    return {
      positions: w === out.length ? out : out.slice(0, w),
      moveIds: n === ids.length ? ids : ids.slice(0, n),
      trisPerMove: TRIS_PER_MOVE
    };
  }
  // extrudeFlatLine's faces, flattened: the corner of each of the 36 vertices
  var BOX_FACES = [0, 2, 3, 0, 1, 2, 4, 6, 5, 4, 7, 6, 0, 5, 1, 0, 4, 5,
                   2, 7, 3, 2, 6, 7, 1, 6, 2, 1, 5, 6, 3, 4, 0, 3, 7, 4];
  var BOX_CORNERS = new Float64Array(24);

  function moveOfTriangle(built, triIndex) {
    var k = Math.floor(triIndex / TRIS_PER_MOVE);
    return (k >= 0 && k < built.moveIds.length) ? built.moveIds[k] : -1;
  }

  // ===========================================================================
  // Z-height filtering - one layer in true isolation
  // ===========================================================================
  //
  // Feature grouping alone answers "which moves are Outer wall". It does NOT
  // answer "which moves are Outer wall ON THIS LAYER": a feature group is every
  // move of that feature at every height, so 73 layers of wall arrive stacked
  // and overlaid and a single layer's construction cannot be read off it, let
  // alone selected. The filter below adds the missing axis.
  //
  // A move prints at one Z (the nozzle Z, which is the TOP of its bead), so a
  // window is a Z interval and a move is in it when its printing Z is inside.
  // Testing the printing Z and not the bead's span is deliberate: the bead
  // hangs DOWN into the layer below, so a span test would pull every layer's
  // beads into its neighbour's window and defeat the isolation.
  //
  // The window is the same shape the reference capture box in
  // `docs/reference/joint_microscope_3d.html` uses - a centre and a vertical
  // half-extent, `|mz - cz| <= h` - so a window can be one layer or a slab
  // several layers thick, and one layer is just the case where it is tight.

  var Z_EPS = 1e-6;    // mm; Z values come out of text, so compare with slack

  /**
   * A Z window. `zLo`/`zHi` are inclusive bounds on a move's printing Z.
   * @param {number} zLo
   * @param {number} zHi
   * @returns {{zLo: number, zHi: number}}
   */
  function zWindow(zLo, zHi) {
    return zLo <= zHi ? { zLo: zLo, zHi: zHi } : { zLo: zHi, zHi: zLo };
  }

  /**
   * The window a centre and a vertical half-extent describe - the reference
   * capture box's `|mz - cz| <= h` written as an interval.
   */
  function zWindowAround(z, half) {
    var h = half > 0 ? half : 0;
    return zWindow(z - h, z + h);
  }

  /**
   * The window that holds exactly one layer and nothing else: that layer's own
   * printing Z, with only comparison slack either side.
   * @param {object} parsed  a parseGcode() result
   * @param {number} li      layer index
   * @returns {{zLo: number, zHi: number}|null}
   */
  function layerZWindow(parsed, li) {
    var L = parsed && parsed.layers && parsed.layers[li];
    if (!L) return null;
    // The layer's Z as its own moves report it, not the CHANGE_LAYER tag's
    // guess - the moves are what the window has to match.
    var z = L.z;
    for (var i = L.moveStart; i < L.moveEnd; i++) {
      if (parsed.moves[i]) { z = parsed.moves[i].zLevel != null ? parsed.moves[i].zLevel : parsed.moves[i].z; break; }
    }
    return zWindow(z - Z_EPS, z + Z_EPS);
  }

  /** True when a move prints inside the window. */
  function moveInZWindow(mv, win) {
    if (!mv || !win) return false;
    var mz = mv.zLevel != null ? mv.zLevel : mv.z;
    return mz >= win.zLo - Z_EPS && mz <= win.zHi + Z_EPS;
  }

  /** The moves of a list that print inside the window, in path order. */
  function movesInZWindow(moves, win) {
    var out = [];
    if (!moves || !win) return out;
    for (var i = 0; i < moves.length; i++) {
      if (moveInZWindow(moves[i], win)) out.push(moves[i]);
    }
    return out;
  }

  /**
   * The distinct printing heights in the file, ascending. On a real Bambu slice
   * this is one Z per layer - `tools/gcode-test/gcode-zfilter-check.js` asserts
   * that 1:1 against the two committed real files.
   */
  function zLevels(parsed) {
    var seen = [];
    var moves = (parsed && parsed.moves) || [];
    for (var i = 0; i < moves.length; i++) {
      var z = moves[i].zLevel != null ? moves[i].zLevel : moves[i].z;
      var found = false;
      for (var k = 0; k < seen.length; k++) {
        if (Math.abs(seen[k] - z) <= Z_EPS) { found = true; break; }
      }
      if (!found) seen.push(z);
    }
    seen.sort(function (a, b) { return a - b; });
    return seen;
  }

  /** The layer whose printing Z is nearest `z`, or -1 when there are none. */
  function layerIndexAtZ(parsed, z) {
    var layers = (parsed && parsed.layers) || [];
    var best = -1, bestD = Infinity;
    for (var i = 0; i < layers.length; i++) {
      var w = layerZWindow(parsed, i);
      if (!w) continue;
      var d = Math.abs((w.zLo + w.zHi) / 2 - z);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  /**
   * Group an arbitrary move list by feature, in the order the slicer printed
   * them - the same shape `parseGcode()` puts in `features`, so a Z-filtered
   * grouping and an unfiltered one are interchangeable to a caller.
   */
  function groupMovesByFeature(moves) {
    var byName = new Map();
    var order = [];
    (moves || []).forEach(function (mv) {
      var g = byName.get(mv.feature);
      if (!g) {
        g = { name: mv.feature, moves: [], length: 0 };
        byName.set(mv.feature, g);
        order.push(g);
      }
      g.moves.push(mv.index);
      g.length += mv.length;
    });
    return order;
  }

  /**
   * Feature groups restricted to a Z window, each with its flat-line geometry
   * already built - the Z-filtered counterpart of `readSlicedGcode3MF()`'s
   * `groups`. This is the isolation unit: one layer of one feature, with every
   * other layer of that same feature left out.
   *
   * @param {object} parsed  a parseGcode() result
   * @param {{zLo: number, zHi: number}} win
   * @returns {{name: string, moves: object[], built: object}[]}
   */
  function featuresInZWindow(parsed, win) {
    var kept = movesInZWindow((parsed && parsed.moves) || [], win);
    var out = [];
    groupMovesByFeature(kept).forEach(function (g) {
      var mvs = g.moves.map(function (i) { return parsed.moves[i]; });
      out.push({ name: g.name, moves: mvs, length: g.length, built: buildLineGeometry(mvs) });
    });
    return out;
  }

  /**
   * Every move at one printing height, whatever feature printed it - the
   * extraction unit: a whole layer at one Z, all features at that height.
   */
  function movesAtZ(parsed, z) {
    return movesInZWindow((parsed && parsed.moves) || [], zWindow(z - Z_EPS, z + Z_EPS));
  }

  // ===========================================================================
  // The feature categories a Bambu slice names
  // ===========================================================================
  //
  // Grouping is data-driven - whatever string follows `; FEATURE:` becomes a
  // group - so the reader never has to be taught a new category. This table
  // adds nothing to that; it only gives the categories the reference tool
  // isolates a stable colour, so a Z-filtered layer reads the same way there
  // and here. An unlisted feature still groups, and draws in `OTHER_COLOR`.
  //
  // `Travel` is in the table for completeness and can never appear in a group:
  // a travel carries no extrusion, so it has no width and no bead, and
  // `pushMove()` drops it. See docs/GCODE-FEATURE-AUDIT.md.

  var FEATURE_COLORS = {
    'Bottom surface':          0x8f8f8f,
    'Bridge':                  0xc25bd1,
    'Floating vertical shell': 0xf5d76e,
    'Gap infill':              0x7a7a7a,
    'Inner wall':              0x5bb3ff,
    'Internal solid infill':   0x3aa66f,
    'Outer wall':              0x5b8cff,
    'Overhang wall':           0xe05bcf,
    'Sparse infill':           0x4ecf8f,
    'Support':                 0xff6b5b,
    'Support interface':       0xff9d4d,
    'Support transition':      0xffc98a,
    'Top surface':             0xc9c9c9,
    'Brim':                    0x2f5fb8,
    'Custom':                  0x999999,
    'Travel':                  0xffffff
  };
  var OTHER_COLOR = 0x666666;

  /** The colour for a feature name; `OTHER_COLOR` for one not in the table. */
  function colorForFeature(name) {
    return Object.prototype.hasOwnProperty.call(FEATURE_COLORS, name)
      ? FEATURE_COLORS[name] : OTHER_COLOR;
  }

  // ===========================================================================
  // Top level: a sliced 3MF in, groups of flat-line geometry out
  // ===========================================================================

  /**
   * Read the toolpath out of a sliced Bambu Studio project.
   *
   * @param {Uint8Array} bytes
   * @param {object} [opts]
   * @param {number} [opts.plate]  plate number; default the lowest present
   * @param {string} [opts.name]   file name, for messages
   * @returns {Promise<{plate: number, part: string, parsed: object,
   *                    groups: {name: string, moves: object[], built: object}[],
   *                    warnings: string[]}>}
   */
  function readSlicedGcode3MF(bytes, opts) {
    opts = opts || {};
    var zipOpen = (root && root.NSO3MFRead && root.NSO3MFRead.openZip) ||
                  (typeof require === 'function' ? require('./nso-3mf-read.js').openZip : null);
    if (!zipOpen) return Promise.reject(new Error('NSO3MFRead is not loaded - it owns the ZIP reader'));

    var zip;
    try { zip = zipOpen(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); }
    catch (err) { return Promise.reject(err); }

    var parts = listPlateGcode(zip);
    if (!parts.length) {
      return Promise.reject(new Error(
        'No sliced toolpath in this 3MF. Slice the project in Bambu Studio and save ' +
        'it as a .gcode.3mf - a plain project has no Metadata/plate_N.gcode.'));
    }
    var pick = parts[0];
    if (opts.plate != null) {
      var want = parts.filter(function (p) { return p.plate === opts.plate; })[0];
      if (!want) return Promise.reject(new Error('Plate ' + opts.plate + ' is not in this file'));
      pick = want;
    }

    return zip.read(pick.name).then(function (raw) {
      var text = new TextDecoder().decode(raw);
      var parsed = parseGcode(text, opts);
      var groups = parsed.features.map(function (f) {
        var mvs = f.moves.map(function (i) { return parsed.moves[i]; });
        return { name: f.name, moves: mvs, built: buildLineGeometry(mvs) };
      });
      return {
        plate: pick.plate,
        part: pick.name,
        plates: parts.map(function (p) { return p.plate; }),
        parsed: parsed,
        groups: groups,
        warnings: parsed.warnings
      };
    });
  }

  /**
   * A plain `.gcode` file (PrusaSlicer, OrcaSlicer and their forks write one; no archive around it), read as
   * readSlicedGcode3MF reads a plate's part: the same result, one plate.
   * @param {Uint8Array|ArrayBuffer|string} bytes
   * @param {object} [opts]  as parseGcode's; opts.name is the file name
   */
  function readPlainGcode(bytes, opts) {
    opts = opts || {};
    var text = typeof bytes === 'string' ? bytes
      : new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    var parsed = parseGcode(text, opts);
    var groups = parsed.features.map(function (f) {
      var mvs = f.moves.map(function (i) { return parsed.moves[i]; });
      return { name: f.name, moves: mvs, built: buildLineGeometry(mvs) };
    });
    return { plate: 1, part: opts.name || 'plate.gcode', plates: [1], parsed: parsed, groups: groups, warnings: parsed.warnings };
  }

  // ---------------------------------------------------------------------------
  // Play's timeline (G-scope's Play row). Pure, so Node can check it.
  // ---------------------------------------------------------------------------

  // Feed rates (mm/s) where the file never set one - an NSO slice and Bambu's both always do.
  var PLAY_FALLBACK_MMS = { print: 60, travel: 200, wipe: 100, retract: 30, unretract: 30, zmove: 10, jump: 200 };
  var PLAY_MIN_DUR = 1e-4;   // s: every step takes some time, so "where the nozzle is" is never ambiguous

  /** A parse's non-printing moves keyed by how many printing moves came before each (null: the parse kept none). Kept on the parse. */
  function motionsByAfter(parsed) {
    if (!parsed || !parsed.motions) return null;
    if (parsed._motionsByAfter) return parsed._motionsByAfter;
    var by = new Map();
    parsed.motions.forEach(function (m) { var a = by.get(m.after); if (!a) by.set(m.after, a = []); a.push(m); });
    try { Object.defineProperty(parsed, '_motionsByAfter', { value: by, enumerable: false, configurable: true }); } catch (e) { /* frozen: rebuilt each time */ }
    return by;
  }

  /**
   * A list of printing moves (a layer's, in print order; each `{id, x0, y0, x1, y1,
   * z, layer, mv}`, `id` the move's index in the parse) as a timeline: the moves
   * and, between them, what the nozzle did in between - every step with its start
   * time `t0` and duration `dur` in seconds at the file's feed rates. Where two
   * moves of the list are not next to each other in the file (an isolation, moves
   * cleared from view, another Z between), the nozzle's path between them is not
   * the list's to show, and it is one straight `jump`. `by` is motionsByAfter's map.
   * Returns `{items, printEnd, T, motions}`: printEnd[n] the time the n+1-th move ends.
   */
  function playTimeline(list, by) {
    var items = [], printEnd = [], t = 0;
    function mms(f, kind) { return f > 0 ? f / 60 : PLAY_FALLBACK_MMS[kind]; }
    function add(it) {
      var d3 = Math.hypot(it.x1 - it.x0, it.y1 - it.y0, it.z1 - it.z0);
      var len = d3 > 1e-9 ? d3 : Math.abs(it.e || 0);
      it.len = d3; it.dur = Math.max(PLAY_MIN_DUR, len / mms(it.f, it.kind)); it.t0 = t;
      t += it.dur; items.push(it);
      return it;
    }
    function addMotions(after, layer) {
      var ms = by && by.get(after);
      if (!ms) return false;
      ms.forEach(function (m) {
        if (layer != null && m.layer !== layer) return;
        add({ kind: m.kind, x0: m.x0, y0: m.y0, z0: m.z0, x1: m.x1, y1: m.y1, z1: m.z1, e: m.e, f: m.f, line: m.line, m: m });
      });
      return true;
    }
    for (var i = 0; i < list.length; i++) {
      var s = list[i], prev = i ? list[i - 1] : null;
      if (!prev) addMotions(s.id, s.layer);
      else if (s.id === prev.id + 1) addMotions(s.id, null);
      else if (Math.hypot(s.x0 - prev.x1, s.y0 - prev.y1) > 0.05) {
        add({ kind: 'jump', x0: prev.x1, y0: prev.y1, z0: prev.z, x1: s.x0, y1: s.y0, z1: s.z, e: 0, f: 0 });
      }
      add({ kind: 'print', x0: s.x0, y0: s.y0, z0: s.z, x1: s.x1, y1: s.y1, z1: s.z, e: s.mv.e, f: s.mv.f, line: s.mv.line, seg: s, n: i + 1 });
      printEnd.push(t);
    }
    if (list.length) addMotions(list[list.length - 1].id + 1, list[list.length - 1].layer);
    return { items: items, printEnd: printEnd, T: t, motions: !!by };
  }

  return {
    listPlateGcode: listPlateGcode,
    playTimeline: playTimeline, motionsByAfter: motionsByAfter, PLAY_FALLBACK_MMS: PLAY_FALLBACK_MMS,
    parseGcode: parseGcode, eventOf: eventOf,
    widthFromExtrusion: widthFromExtrusion,
    areaFromWidth: areaFromWidth,
    extrudeFlatLine: extrudeFlatLine,
    buildLineGeometry: buildLineGeometry,
    moveOfTriangle: moveOfTriangle,
    readSlicedGcode3MF: readSlicedGcode3MF,
    readPlainGcode: readPlainGcode,
    zWindow: zWindow,
    zWindowAround: zWindowAround,
    layerZWindow: layerZWindow,
    moveInZWindow: moveInZWindow,
    movesInZWindow: movesInZWindow,
    movesAtZ: movesAtZ,
    zLevels: zLevels,
    layerIndexAtZ: layerIndexAtZ,
    groupMovesByFeature: groupMovesByFeature,
    featuresInZWindow: featuresInZWindow,
    colorForFeature: colorForFeature,
    FEATURE_COLORS: FEATURE_COLORS,
    OTHER_COLOR: OTHER_COLOR,
    Z_EPS: Z_EPS,
    TRIS_PER_MOVE: TRIS_PER_MOVE,
    FLOATS_PER_MOVE: FLOATS_PER_MOVE,
    DEFAULT_FILAMENT_DIAMETER: DEFAULT_FILAMENT_DIAMETER
  };
});
