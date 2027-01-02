/*
 * G-scope (the Microscope view) - the reference tool, lifted, with a way in
 * and a way out. The ONE G-code tool: the rail button and every sliced import
 * land here, and nowhere else.
 * ----------------------------------------------------------------------------
 *
 * `docs/reference/joint_microscope_3d.html` is a working standalone G-code
 * inspector kept in this repo as reference material. Its view is good and this
 * file does not redesign it: the overview build, the capture-box interaction,
 * the legend, Isolate, Back and the animation loop below are that tool's code,
 * lifted. What the reference tool has never had is an import and an export -
 * it opens one slice baked into its own source, and its only way out is
 * `Export .json`. That gap is what this file closes.
 *
 * READ docs/GCODE-MICROSCOPE.md FIRST. It carries the audit this is built on,
 * including the one place the port deviates from the reference tool on purpose.
 *
 * WHAT IS REUSED, AND WHAT IS NOT
 *
 *   rendering   REUSED, essentially verbatim - see the banner below. Every
 *               three.js call the reference tool makes is unchanged between
 *               the r128 it loads and the r147 this app serves.
 *   parsing     NOT REUSED, because the reference tool HAS NO PARSER. Its
 *               `SEGMENTS` is a 4.78 MB baked literal out of one slice, and
 *               nothing that produced it was ever committed. `parseGcode()`
 *               in nso-gcode-lines.js is the parser, and it already emits the
 *               reference tool's exact segment schema - two field renames
 *               (`w` <- `width`, `obj` <- `objectId`) and nothing missing.
 *   geometry    extrudeFlatLine(), unchanged. The reference renderer draws the
 *               VIEW; extrudeFlatLine builds the EXPORT. Its detail view is
 *               one cylinder per move - the same one-primitive-per-move
 *               construction, round instead of rectangular - and a cylinder is
 *               neither the right cross-section for a bead nor exportable as
 *               the shape that prints.
 *
 * THE ONE DELIBERATE DEVIATION
 * The reference tool's axis map is `toThree(x,y,z) -> (x, z, y)`, determinant
 * -1: a reflection, so it draws every slice MIRRORED. That is invisible in a
 * tool whose only output is JSON of the original numbers. It is not invisible
 * here, because Export to plate and Export as STL would both hand back a
 * mirrored part. So the view uses the app's own `zUpToYUp()` mapping,
 * `(x, y, z) -> (x, z, -y)`, determinant +1. One sign. Nothing a user touches
 * changes. (A second, smaller one: the camera frames the loaded file instead of
 * sitting at the fixed distance the reference tool hard-codes for its own baked
 * part - which its own comment marks as unfinished, "will refine after
 * centering".)
 *
 * TWO KINDS OF DOCUMENT
 *   'toolpath'  a sliced `.gcode.3mf`. Segments, feature colours, real layers.
 *   'mesh'      triangles in named groups, no layers and no features, because
 *               the source has none. See docs/GCODE-MICROSCOPE.md for why
 *               full-layer selection is refused rather than faked, and why the
 *               capture box selects whole objects rather than loose triangles.
 *
 * THREE SOURCES, ONE VIEW
 * A document's KIND is what it holds; its SOURCE is where it came from, and
 * the view does not care. A mesh document can be built from
 *   a file        an STL or a plain 3MF - one group per build object, an STL
 *                 being one object because the format has no object structure;
 *   the plate     `openPlate()` - one group per placed piece, read through
 *                 meshToWorldSoup, so the microscope button is an OVERLAY on
 *                 whatever is already there, exactly as X-ray is, and not a
 *                 door to a file dialog;
 *   any producer  `openObjects()` - any named Z-up triangle groups at all.
 * The third is the seam the support-isolation work grows through: a producer
 * that splits one support tree into its branches, or lifts one interface
 * layer out of a print, hands its groups to `openObjects()` and inherits the
 * legend, the capture box, Isolate and both exports with no change here.
 * Gen+ -> Picture (app-relief.js) is one: its slab opens here BEFORE it is a
 * piece, and the seam's two optional hooks give it a Back button to the card
 * and a say in where Export to plate seats the slab.
 *
 * WHERE A `.gcode.3mf` LANDS
 * Importing one puts you in this view, coloured by feature, without a button
 * press - app-core.js's `handleFiles()` asks `isSliced()` (by CONTENT: the
 * archive holds `Metadata/plate_N.gcode`) and hands the bytes to `openFile()`.
 * Nothing goes onto the plate: the old plate-side importer (app-toolpath.js,
 * the G🔬 #btn-gcode door and the sidebar Toolpath card) was merged into this
 * view and removed. Its line scrub is `Pick a line` here; its Z filter is the
 * layer-range slider; its Extract is Export.
 *
 * G-SCOPE ADDITIONS (docs/GCODE-MICROSCOPE.md, "G-scope")
 *   view filters  legend (with "only"), Clear from view, the layer-range
 *                 slider. VIEW ONLY - none of them writes to `state`.
 *   line picking  one move at a time, isolated as its extrudeFlatLine prism.
 *   Take band     the slider's Z band, isolated as one piece (Select > Layer).
 *   the seam      setSelection() / selectionRegion() / onSelection() - where a
 *                 later support-generation step reads what was isolated.
 *
 * SCOPE
 * A VIEW plus an import and an export. Nothing here slices, nothing here
 * repairs, and nothing here writes to a model already on the plate. Export to
 * plate goes through `addModelFromZUpGeometry()` with `pushUndo()`, the same
 * two calls `NSO_TOOLPATH.extractSelection()` makes, so a piece that arrives
 * this way is an ordinary NSO model from that point on.
 */
/* global THREE, state, setStatus, addModelFromZUpGeometry, pushUndo,
          geometryToBinarySTL, downloadBlob, loader, meshToWorldSoup */
'use strict';

var NSO_MICROSCOPE = (function () {
  'use strict';

  // The three.js world, built once on first open and kept. Its animation loop
  // only runs while the panel is visible, so a closed microscope costs nothing
  // but the context it is holding.
  var view = null;

  // The loaded document. One at a time: two files in one microscope has no
  // meaning, exactly as one toolpath at a time has none in app-toolpath.js.
  var doc = null;

  function $(id) { return document.getElementById(id); }

  function say(msg, isErr) {
    if (typeof setStatus === 'function') setStatus(msg, !!isErr);
    else if (isErr) console.error(msg); else console.log(msg);
  }

  /** The panel's own status line, which stays readable with the panel open. */
  var infoBase = '';          // what the selection (or the document) says
  var infoLine = null;        // the move a hover is reading out over it, or null
  function info(html) {
    infoBase = html;
    infoLine = null;            // a new word on the selection is read until the next hover
    var el = $('ms-info');
    if (el) el.innerHTML = html;
  }

  /* The hovered move's readout lived in SELECTION / SEGMENT INFO, a box the owner had no use for (2026-12-17): gone with it. */
  function hoverLine() {}

  function baseName(n) {
    return String(n).replace(/\.gcode\.3mf$/i, '').replace(/\.(stl|3mf|gcode|gco|g)$/i, '');
  }

  // Colours for the mesh route. The toolpath route uses the slicer's own
  // feature table (NSOGcodeLines.colorForFeature) and never this.
  var OBJECT_COLORS = [
    0x5b8cff, 0x4ecf8f, 0xff9d4d, 0xc25bd1, 0xf5d76e,
    0x5bb3ff, 0x3aa66f, 0xff6b5b, 0xe05bcf, 0xc9c9c9
  ];

  function colorForGroup(name, i) {
    var G = window.NSOGcodeLines;
    if (doc && doc.kind === 'toolpath' && G) return G.colorForFeature(name);
    // A mesh group that IS a slicer feature gets the slicer's colour for it.
    // That is not a guess: a `.gcode.3mf` imported to the plate arrives as one
    // piece per feature named "<file> - Outer wall", so reading the plate back
    // gives the feature colouring for free, and a group named for a feature by
    // anything else - a support-isolation producer, say - inherits it too.
    // Anything the table does not know falls through to the object palette
    // rather than to the table's grey "other", so unrelated parts stay
    // distinguishable from one another.
    if (G && G.FEATURE_COLORS) {
      // "<file> - Support interface" or, from G-scope's own export,
      // "<file> - Support interface (x120, 3 layers)": the feature is the
      // last " - " part with any trailing count dropped.
      var tail = String(name).split(' - ').pop().replace(/\s*\([^)]*\)$/, '');
      if (Object.prototype.hasOwnProperty.call(G.FEATURE_COLORS, tail)) {
        return G.FEATURE_COLORS[tail];
      }
    }
    return OBJECT_COLORS[i % OBJECT_COLORS.length];
  }

  // ===========================================================================
  // Axes
  // ===========================================================================
  //
  // The app's own mapping, not the reference tool's - see the deviation note at
  // the top. `zUpToYUp()` is `rotateX(-PI/2)`, which is exactly this:
  //
  //     (gx, gy, gz)  ->  (gx, gz, -gy)
  //
  // XY is centred on the document so the part sits over the grid's middle; Z is
  // NOT centred, because the grid is the bed and a part's z=0 belongs on it.
  // That is the reference tool's own choice and it is kept.

  function toThree(x, y, z) { return new THREE.Vector3(x, z, -y); }

  // ===========================================================================
  // Loading a document
  // ===========================================================================

  /**
   * A sliced project: segments in the reference tool's own schema, each
   * carrying a back-pointer to the parsed move so Export can build its bead.
   */
  function toolpathDoc(filename, res) {
    var G = window.NSOGcodeLines;
    // The distinct printing heights, bed first. The layer-range slider steps
    // over THESE, not over layer indices, for the reason selectLayer() gives:
    // a move belongs to the Z it prints at.
    var zLevels = G.zLevels(res.parsed);
    function zIndex(z) {
      var lo = 0, hi = zLevels.length - 1;
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (zLevels[mid] < z - 1e-6) lo = mid + 1; else hi = mid;
      }
      return lo;
    }
    var segs = res.parsed.moves.map(function (m, i) {
      return {
        id: i,
        x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1,
        z: m.z, w: m.width, zi: zIndex(m.zLevel != null ? m.zLevel : m.z),   /* (a lifted line - a wave tie - in its own layer's level, drawn at its Z) */
        feature: m.feature, obj: m.objectId, layer: m.layer, fil: m.filament || 0,
        mv: m
      };
    });
    // The bottom of each Z level's beads: a bead hangs down from its printing
    // Z, so the band a slider step covers starts at the lowest bead bottom.
    var zBottom = zLevels.slice();
    segs.forEach(function (s) {
      var b = s.z - beadHeight(s);
      if (b < zBottom[s.zi]) zBottom[s.zi] = b;
    });
    function beadHeight(s) { return s.mv.height > 0 ? s.mv.height : 0; }
    // The reference tool's centroid, verbatim: the mean of every segment
    // endpoint, not the bounding box. Kept because the framing is its framing.
    var cx = 0, cy = 0;
    segs.forEach(function (s) { cx += s.x0 + s.x1; cy += s.y0 + s.y1; });
    var n2 = segs.length * 2 || 1;

    return {
      kind: 'toolpath',
      name: filename,
      segments: segs,
      zLevels: zLevels,
      zBottom: zBottom,
      parsed: res.parsed,
      objects: null,
      // OBJECT_ID -> the OBJECT_ID of the head it supports (NSO's slice: each support is an object of its own); see headOf
      pieceHeads: res.pieceHeads || null,
      // Swept chains, keyed by first:last move - see NSOGcodeSolid.buildSolid.
      // Per document, because a chain key means nothing in another file.
      solidCache: new Map(),
      cx: cx / n2,
      cy: cy / n2,
      unit: 'segment'
    };
  }

  /**
   * Triangle centroids and bounds, once per object, so the capture box never
   * re-derives them. Every mesh object gets these - a build object, a plate
   * piece, or a feature lifted out of one (a detector row's).
   */
  function prepObject(o) {
    var p = o.positions;
    var n = Math.floor(p.length / 9);
    var c = new Float32Array(n * 3);
    var b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity,
              minZ: Infinity, maxZ: -Infinity };
    for (var t = 0; t < n; t++) {
      var k = t * 9;
      var ax = (p[k] + p[k + 3] + p[k + 6]) / 3;
      var ay = (p[k + 1] + p[k + 4] + p[k + 7]) / 3;
      var az = (p[k + 2] + p[k + 5] + p[k + 8]) / 3;
      c[t * 3] = ax; c[t * 3 + 1] = ay; c[t * 3 + 2] = az;
      for (var v = 0; v < 3; v++) {
        var x = p[k + v * 3], y = p[k + v * 3 + 1], z = p[k + v * 3 + 2];
        if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x;
        if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y;
        if (z < b.minZ) b.minZ = z; if (z > b.maxZ) b.maxZ = z;
      }
    }
    o.centroids = c;
    o.triangles = n;
    o.bounds = b;
    return o;
  }

  /** A plain mesh: one group per build object, triangles as read. */
  function meshDoc(filename, objects) {
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    var minZ = Infinity, maxZ = -Infinity;
    objects.forEach(function (o) {
      var b = prepObject(o).bounds;
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxY > maxY) maxY = b.maxY;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
    });
    return {
      kind: 'mesh',
      zMin: isFinite(minZ) ? minZ : 0,
      zMax: isFinite(maxZ) ? maxZ : 0,
      name: filename,
      segments: null,
      parsed: null,
      objects: objects,
      // A triangle soup's centroid is mesh-density weighted and so arbitrary;
      // for a mesh the bounding box centre is the honest middle. (The toolpath
      // route keeps the reference tool's endpoint centroid - see above.)
      cx: isFinite(minX) ? (minX + maxX) / 2 : 0,
      cy: isFinite(minY) ? (minY + maxY) / 2 : 0,
      unit: 'triangle'
    };
  }

  // ===========================================================================
  // The plate as a document - the overlay route
  // ===========================================================================
  //
  // The file routes above answer "what is in this file". This one answers
  // "what is on the plate right now", which is the question X-ray answers and
  // the one this view could not ask until now. X-ray's pattern, exactly: a
  // rail button that acts on whatever is already there, with the main
  // viewport left where it stands underneath - the panel is `position: fixed`
  // over it, not a route away from it, so Close puts you back on the same
  // plate with the same selection.
  //
  // What comes out is the SAME mesh document the STL/3MF route builds - one
  // named group per part, whole parts caught by the capture box, Isolate and
  // both exports unchanged - so nothing below `meshDoc` needs to know, or can
  // tell, where the triangles came from.
  //
  // COORDINATES. `meshToWorldSoup` (app-join.js) is the app's one way to read
  // a placed piece as world triangles, and it hands back the VIEWPORT's Y-up
  // space. A microscope document is in the FILE's Z-up millimetres, because
  // that is what the capture box, the layer window and both exports speak.
  // The remap is the inverse of `toThree`:
  //
  //     three (X, Y, Z)  ->  z-up (X, -Z, Y)
  //
  // so a piece read off the plate and a piece read out of a file land in the
  // same space, and Export to plate puts one back down where the other would.

  /** One placed mesh as a Z-up millimetre triangle soup, or null. */
  function zUpSoupOf(placedMesh) {
    if (typeof meshToWorldSoup !== 'function') return null;
    var soup = meshToWorldSoup(placedMesh);
    if (!soup || soup.length < 9) return null;
    var out = new Float32Array(soup.length);
    for (var i = 0; i < soup.length; i += 3) {
      out[i] = soup[i];                 //  x  <-  X
      out[i + 1] = -soup[i + 2];        //  y  <- -Z
      out[i + 2] = soup[i + 1];         //  z  <-  Y
    }
    return out;
  }

  /**
   * Every piece on the plate, as microscope objects.
   *
   * Names are made unique because `doc.groups` and the legend are keyed by
   * name, and two pieces cut from one file share theirs. The plate index and
   * source model id ride along so a caller can tell an object back to the
   * piece it was read from.
   */
  function plateObjects() {
    if (typeof state === 'undefined' || !state || !state.placed) return [];
    var used = {};
    var out = [];
    state.placed.forEach(function (p, i) {
      if (!p || !p.mesh) return;
      var soup = zUpSoupOf(p.mesh);
      if (!soup) return;
      var base = p.name || ('Piece ' + (i + 1));
      var name = base, n = 2;
      while (used[name]) { name = base + ' #' + n; n++; }
      used[name] = 1;
      out.push({ name: name, positions: soup, placedIndex: i, sourceId: p.sourceId });
    });
    return out;
  }

  /**
   * Open any set of named Z-up triangle groups as a mesh document.
   *
   * THIS IS THE SEAM, and it is deliberately wider than its one caller needs.
   * `openPlate()` below passes one group per plate piece. Anything that can
   * name and separate triangles can be the next caller - a support tree split
   * into its branches, a single strut, one interface layer, one web - and the
   * view, the legend, the capture box, Isolate and both exports take it
   * without a change, because from `meshDoc` down nothing knows or asks who
   * grouped the triangles. Growing the isolation library is a matter of
   * writing a producer that hands this function better groups; it is not a
   * matter of touching anything in this file below this line.
   */
  function openObjects(label, objects, opts) {
    if (!objects || !objects.length) {
      say('Nothing to put under the microscope', true);
      return null;
    }
    var o = opts || {};
    openPanel();
    if (!view) return null;
    var d = meshDoc(label, objects);
    d.source = o.source || 'objects';
    d.subtitle = o.subtitle || null;
    // Two optional hooks for a producer that owns the groups it hands over
    // (Picture, app-relief.js, is the one caller that sets them):
    //   back     a way back to the producer: shows the Back button, named
    //            `backLabel`, which closes this view and calls it;
    //   onPlate  called with the model id after Export to plate puts
    //            a piece of this document on the plate, so the producer can
    //            seat it. The piece is already added and on the Undo stack.
    d.back = typeof o.back === 'function' ? o.back : null;
    d.backLabel = o.backLabel || 'Back';
    d.onPlate = typeof o.onPlate === 'function' ? o.onPlate : null;
    return open(d);
  }

  /** A piece of the document just landed on the plate: tell its producer. */
  function landed(id) {
    if (!doc || !doc.onPlate || id == null) return;
    try { doc.onPlate(id); }
    catch (err) { console.error('[g-scope] onPlate', err); }
  }

  /** The document's Back button: shown only when its producer gave one. */
  function syncBackButton() {
    var b = $('ms-btn-back-producer');
    if (!b) return;
    var ld = lensDoc();
    b.hidden = !(ld && ld.back);
    if (ld && ld.back) b.textContent = ld.backLabel;
  }

  function backToProducer() {
    var ld = lensDoc();
    var fn = ld && ld.back;
    if (!fn) return;
    close();
    fn();
  }

  /** Whatever is on the plate, under the lens. The overlay route. */
  function openPlate() {
    var objs = plateObjects();
    if (!objs.length) return null;
    return openObjects('Plate', objs, {
      source: 'plate',
      subtitle: 'The plate as it stands, read off the pieces themselves. ' +
                'Not a sliced file: no layers and no slicer features, so each ' +
                'piece draws whole. Click one to isolate it; Region places a capture box.'
    });
  }

  /**
   * A slice that has ALREADY been parsed, opened without parsing it twice.
   * `res` is `NSOGcodeLines.readSlicedGcode3MF()`'s own result - the same
   * object `NSO_TOOLPATH`'s session keeps on `.result` - which is how a
   * `.gcode.3mf` import can land here for free on its way to the plate.
   */
  function openToolpathResult(filename, res) {
    if (!res || !res.parsed || !res.parsed.moves || !res.parsed.moves.length) return null;
    openPanel();
    if (!view) return null;
    return open(toolpathDoc(filename, res));
  }

  /**
   * Which route a 3MF takes is decided by its CONTENT, never by its name.
   * `.gcode.3mf` is not a single extension and cannot be sniffed reliably; a
   * sliced project is the one that carries `Metadata/plate_N.gcode`.
   */
  function threeMFHasToolpath(bytes) {
    var G = window.NSOGcodeLines, R = window.NSO3MFRead;
    if (!G || !R || !R.openZip) return false;
    try { return G.listPlateGcode(R.openZip(bytes)).length > 0; }
    catch (err) { return false; }
  }

  /**
   * Read one file into the view. Resolves with the document, or null on a
   * failure that has already been reported. A file that opens is the
   * IMPORTED file: the one thing that comes back even after a close that kept nothing (close()).
   */
  function load(filename, arrayBuffer) {
    return loadFile(filename, arrayBuffer).then(function (d) {
      // the plate holds a copy of what was read (importCopy): the import is kept as read
      if (d) { importedDoc = Object.assign({}, d); d.importOf = importedDoc; }
      return d;
    });
  }

  function loadFile(filename, arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var isSTL = /\.stl$/i.test(filename);
    var is3MF = /\.3mf$/i.test(filename);
    var isGcode = /\.(gcode|gco|g)$/i.test(filename);
    if (!isSTL && !is3MF && !isGcode) {
      say(filename + ': the microscope opens STL, 3MF, sliced .gcode.3mf and plain .gcode', true);
      return Promise.resolve(null);
    }

    /* A plain .gcode (PrusaSlicer, OrcaSlicer): the same toolpath reader, no archive around it. It carries no 3MF bytes,
       so Line edit and the file's own Export (both repack the archive) stay off. */
    if (isGcode) {
      if (!window.NSOGcodeLines || !window.NSOGcodeLines.readPlainGcode) {
        say('Toolpath reader failed to load - check console', true);
        return Promise.resolve(null);
      }
      say('Reading toolpath from ' + filename + '...');
      return new Promise(function (resolve) { setTimeout(resolve, 0); }).then(function () {
        var res = window.NSOGcodeLines.readPlainGcode(bytes, { name: filename });
        if (!res.parsed.moves.length) {
          say(filename + ': the G-code has no extrusion moves', true);
          return null;
        }
        res.warnings.forEach(function (w) { console.warn(filename + ': ' + w); });
        return open(toolpathDoc(filename, res));
      }).catch(function (err) {
        console.error(err);
        say('Could not read ' + filename + ': ' + (err && err.message ? err.message : 'unreadable'), true);
        return null;
      });
    }

    if (is3MF && !window.NSO3MFRead) {
      say('3MF reader failed to load - check console', true);
      return Promise.resolve(null);
    }
    if (is3MF && !window.NSOGcodeLines) {
      say('Toolpath reader failed to load - check console', true);
      return Promise.resolve(null);
    }

    if (is3MF && threeMFHasToolpath(bytes)) {
      say('Reading toolpath from ' + filename + '...');
      return window.NSOGcodeLines.readSlicedGcode3MF(bytes, { name: filename })
        .then(function (res) {
          if (!res.parsed.moves.length) {
            say(filename + ': the plate G-code has no extrusion moves', true);
            return null;
          }
          res.warnings.forEach(function (w) { console.warn(filename + ': ' + w); });
          var opened = open(toolpathDoc(filename, res));
          /* (the file's own bytes ride on the document: Line edit rewrites its G-code and packs it again) */
          if (opened && opened.then) return opened.then(function (dd) { if (dd) { dd.nsoBytes = bytes; syncExportRow(); } return dd; });
          if (opened) { opened.nsoBytes = bytes; syncExportRow(); }
          return opened;
        })
        .catch(function (err) {
          console.error(err);
          say('Could not read ' + filename + ': ' + (err && err.message ? err.message : 'unreadable'), true);
          return null;
        });
    }

    if (is3MF) {
      say('Reading ' + filename + '...');
      return window.NSO3MFRead.parse3MF(bytes, { name: filename })
        .then(function (res) {
          res.warnings.forEach(function (w) { console.warn(filename + ': ' + w); });
          var objs = res.objects.map(function (o) {
            return { name: o.name || baseName(filename), positions: o.positions };
          }).filter(function (o) { return o.positions && o.positions.length >= 9; });
          if (!objs.length) { say(filename + ': no usable geometry found', true); return null; }
          return open(meshDoc(filename, objs));
        })
        .catch(function (err) {
          console.error(err);
          say('Failed to load ' + filename + ': ' +
              (err && err.message ? err.message : 'not a readable 3MF'), true);
          return null;
        });
    }

    // STL. One object by definition - the format has no object structure - so
    // it opens as one whole unsegmented part, named after the file.
    try {
      // app-core.js's own accessor, so there is one place that knows how the
      // loader is reached rather than two.
      var geo = (typeof loader !== 'undefined' && loader && loader.parse)
        ? loader.parse(arrayBuffer)
        : new THREE.STLLoader().parse(arrayBuffer);
      if (!geo.attributes || !geo.attributes.position) throw new Error('Invalid geometry');
      var pos = new Float32Array(geo.attributes.position.array);
      geo.dispose();
      if (pos.length < 9) throw new Error('Invalid geometry');
      return Promise.resolve(open(meshDoc(filename, [{ name: baseName(filename), positions: pos }])));
    } catch (err) {
      console.error(err);
      say('Failed to load ' + filename + '. Try re-exporting as binary STL.', true);
      return Promise.resolve(null);
    }
  }

  // ===========================================================================
  // ===========================================================================
  //
  //   REFERENCE TOOL, LIFTED
  //
  //   Everything from here to the matching end banner is
  //   docs/reference/joint_microscope_3d.html's own code. It is reused, not
  //   reinterpreted. Changes are limited to:
  //     - `SEGMENTS` is `doc.segments`, loaded rather than baked;
  //     - `toThree` is the app's mapping, not the mirrored one (see the top);
  //     - module-level globals are closure variables, so nothing collides;
  //     - the mesh route is an added branch - the reference tool never saw a
  //       mesh, so there is nothing of its behaviour to preserve there;
  //     - `animate()` takes a generation, because this view can be closed and
  //       reopened and the reference tool's loop can only ever start once.
  //
  // ===========================================================================
  // ===========================================================================

  var HIDDEN = null;          // Set of group names toggled off in the legend
  var mode = 'piece';         // 'piece' | 'select' (REGION armed); every document opens in 'piece'
  var balls = [];             // the capture boxes
  var defaultR = 5.0;
  // A corner drag makes the footprint a rectangle; the next box dropped takes
  // the last one's shape, as the reference tool's next ball took its size.
  var defaultRx = null, defaultRy = null;
  var defaultH = 1.0;         // flat by default - a thin slab, not a tall cube
  var currentSelection = [];  // segments (toolpath) or objects (mesh)
  var selectionSource = 'box';

  // --- G-scope's view filters. All three are VIEW state: they decide what is
  // drawn and what a click can catch, and nothing else. None of them writes
  // to `state`, the plate or the undo stack - see clearFromView().
  var CLEARED = new Set();    // toolpath: segment ids cleared from view
  var zr = null;              // layer-range slider, in steps: { lo, hi, n }
  var lineCursor = -1;        // position in shownSegments() of the picked line
  var selectionListeners = [];
  // How a toolpath is DRAWN: 'toolpath' (lines, and per-move prisms for a
  // highlight or Isolate) or 'solid' (every continuous run of bead swept into
  // one closed shell - nso-gcode-solid.js). View state like the three above:
  // it changes the triangles on screen and nothing else. What is selected,
  // what the capture box catches and what a line pick lands on are the same
  // moves either way, so switching back and forth never loses a selection.
  var renderMode = 'toolpath';
  // Toolpath view only: also draw every extrusion move as a bead at its real width and height (under the line), the way Bambu Studio draws a slice. View state, like renderMode.
  var trueWidth = true;
  // Isolate's state, kept apart from what is drawn. Isolated: the selection
  // alone, drawn as-is (applyDisplay).
  var isolated = false;
  var clickHooks = [];        // fn(ndcX, ndcY, event) -> true when it took the click
  var docListeners = [];      // fn(doc) after every open()
  // Line types the Display column has switched off. ONE set for both plates:
  // unchecking "Support" hides it on plate 1 and on plate 2 alike, and it outlives
  // the plate that was showing when the box was ticked. Travel opens off, as
  // it always has; a new slice opens with that default again.
  var FEATURE_OFF = new Set(['Travel']);
  /* COLOUR BY FILAMENT (the owner, 2026-12-14: "Color by filament in g-scope would be great"): the Features list's Colour by box -
     Line type (the slicer's colours, as ever) or Filament (each move in its filament's own colour, from the file's filament_colour; the
     list then lists the filaments, each with its checkbox: FIL_OFF, the ones switched off). A move's filament is the parser's
     (nso-gcode-lines.js: the tool changes). */
  var COLOUR_BY = (function () { try { return localStorage.getItem('nso.gscope.colourBy') === 'filament' ? 'filament' : 'feature'; } catch (e) { return 'feature'; } })();
  var FIL_OFF = new Set();
  /* THE MOVES THAT LAY NOTHING (the owner, 2026-12-25: "hide the move markers. Maybe add the moves to the features list, so I can uncheck them
     to watch the preview without the marker dots"): the list's last row, Moves - the toolpath bar's travels (dashed), wipes and the dots where
     the nozzle drew back and primed. Unchecked, none of them is drawn; the nozzle and the line it is laying are. Kept from slice to slice. */
  var MOVES_OFF = (function () { try { return localStorage.getItem('nso.gscope.moves') === '0'; } catch (e) { return false; } })();
  function filOf(x) { return x && x.filament != null ? x.filament : x && x.mv && x.mv.filament != null ? x.mv.filament : x && x.fil != null ? x.fil : 0; }
  /** Is this move (or segment) off the view: its line type switched off, or its filament? */
  function lineOff(x) { return FEATURE_OFF.has(x.feature) || (FIL_OFF.size > 0 && FIL_OFF.has(filOf(x))); }
  /** The filaments of the document shown: [{ slot, colour, name, grams, moves }] (a toolpath's; none for a mesh) */
  function docFilaments() { return doc && doc.kind === 'toolpath' && doc.parsed && doc.parsed.meta && doc.parsed.meta.filaments ? doc.parsed.meta.filaments : []; }
  /** Segments drawn together: [{ feature, colour, segs }] - by line type, or (Colour by filament) by line type and filament */
  function colourGroups(segs, colourOfFeature) {
    var byFil = byFilament(), out = {}, order = [];
    segs.forEach(function (s) {
      if (byFil && FIL_OFF.has(s.fil)) return;
      var k = byFil ? s.feature + '\u0001' + s.fil : s.feature;
      if (!out[k]) { out[k] = { feature: s.feature, colour: byFil ? filDrawColour(s.fil) : colourOfFeature(s.feature), segs: [] }; order.push(k); }
      out[k].segs.push(s);
    });
    return order.map(function (k) { return out[k]; });
  }
  function byFilament() { return COLOUR_BY === 'filament' && doc && doc.kind === 'toolpath' && docFilaments().length > 0; }
  var FIL_FALLBACK = [0xf2f2f2, 0x3b82f6, 0xef4444, 0x22c55e, 0xeab308, 0xa855f7, 0xf97316, 0x14b8a6];
  /** Filament k's own colour, as a number (the file's, else a stand-in by slot) */
  function filColour(k) {
    var f = docFilaments()[k], m = f && f.colour ? /^#?([0-9a-f]{6})/i.exec(f.colour) : null;
    return m ? parseInt(m[1], 16) : FIL_FALLBACK[k % FIL_FALLBACK.length];
  }
  /* ...as drawn: a near-black lifted to a dark grey, so black beads stay readable on the dark view (the swatch keeps the true colour) */
  function filDrawColour(k) {
    var c = filColour(k), r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255, lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (lum >= 0.16) return c;
    var t = (0.16 - lum) / 0.16, lift = function (v) { return Math.round(v + (0x3a - v) * t); };
    return (lift(r) << 16) | (lift(g) << 8) | lift(b);
  }

  var BED_GRID = 120;                 // a plate's smallest side, mm; a bigger plate read grows both
  var plateSide = BED_GRID;           // both plates' side now, mm, each centred on its own origin

  // ===========================================================================
  // Two plates, side by side (docs/GSCOPE.md)
  // ===========================================================================
  //
  // Bambu Studio's multi-plate view: both plates stand on one floor, plate 1
  // ('lens' inside this file) on the left and plate 2 ('take') to its right,
  // the same size, each with its label. THE TWO PLATES ARE THE SAME (round 2b):
  // each is its own zone, empty or holding one document - a plate read, an
  // imported file, a slice made here, or the pieces dragged onto it - and every
  // control acts on the ACTIVE plate and works identically on either: Import
  // and Read plate load into it, CLEAR empties it, Export writes it, and a drag
  // copies across in either direction.
  //
  // One plate is ACTIVE. The module variables above and below (doc, HIDDEN,
  // balls, the selection, the layer range, ...) are the active plate's, so the
  // legend, the readouts, the slider, every card and Export follow it because
  // they already read those. Making the other plate active stashes them and puts
  // its own back - each plate keeps its own three scene groups, meshes and clip
  // planes, and nothing of the plate not active is touched while it is not.
  //
  // THE ACTIVE PLATE STANDS AT THE ORIGIN. Every coordinate in this file - a
  // pick, a capture box, the clip planes, a drag's drop - is in the active
  // plate's own frame, as it was when one plate was shown at a time. The other
  // plate's groups and floor are drawn beside it (placePlates), and a change of
  // the active plate moves the camera by the same step the plates move, so on
  // screen nothing moves: the plates stay where they stand, left and right, and
  // only which one is lit changes.
  //
  // A piece dragged onto an EMPTY plate makes it a pieces document (source
  // 'take'): a mesh document whose objects are the pieces, in the Z-up
  // millimetres of a bed centred on its origin (cx = cy = 0), so the legend, the
  // box, the clip slider, Isolate and the exports read it as they read any mesh.
  // A piece copied off a slice keeps its moves (shifted with it), so "as solid"
  // still has the beads to sweep. Dragged onto a plate that holds a document,
  // a piece joins it (setDownOn). Nothing the user reads says 'lens' or 'take'.

  // PLATES 3 TO 6 (the owner: "allow multi plate preview, since we have up to 6 plates"): the main view has up to six beds,
  // and a bed's Preview lands on G-scope's plate of the same number (openFile / openSlice, opts.plate), so two beds'
  // supports can be looked at - and Compared - side by side. Plates 3 to 6 stand only while they hold something (or
  // are the active one), right of plate 2 in number order; COMPARE's plate ('cmp', labelled "Compare") stands last.
  var plateName = 'lens';                         // the ACTIVE plate
  var PLATES = ['lens', 'take', 'p3', 'p4', 'p5', 'p6', 'cmp'];   // plates 1 to 6, then COMPARE's (it shows only while it holds something)
  var BED_PLATES = PLATES.slice(0, 6);           // G-scope's plate N is the main view's bed N
  var plateSaved = { lens: null, take: null, p3: null, p4: null, p5: null, p6: null, cmp: null };   // a plate's stash while it is NOT active
  var plateListeners = [];                       // fn(name) after the active plate changed
  var PLATE_LABEL = { lens: 'Plate 1', take: 'Plate 2', p3: 'Plate 3', p4: 'Plate 4', p5: 'Plate 5', p6: 'Plate 6', cmp: 'Compare' };
  function pn(name) { return PLATES.indexOf(name) >= 0 ? name : 'lens'; }
  /** The plates standing: 1 and 2 always; 3 to 6 and Compare's while they hold something (or are the active one). */
  function livePlates() { if (previewMode && plateName) return [plateName];       // preview: the previewed plate alone (2026-12-17)
    return PLATES.filter(function (n) { return n === 'lens' || n === 'take' || n === plateName || !!plateDoc(n); }); }
  /** Where plate `name` stands, left to right among the plates standing (a plate not standing: where it would stand). */
  function slotOf(name) {
    var live = livePlates(), i = live.indexOf(name);
    if (i >= 0) return i;
    var at = PLATES.indexOf(name);
    return live.filter(function (n) { return PLATES.indexOf(n) < at; }).length;
  }
  /** G-scope's plate for the main view's bed `n` (1 to 6), or null. */
  function bedPlate(n) { n = Math.round(+n); return n >= 1 && n <= BED_PLATES.length ? BED_PLATES[n - 1] : null; }
  var importedDoc = null;                        // the file Import opened, kept across a close

  /** "Plate 1" ... "Plate 6", "Compare". */
  function plateTitle(name) { return PLATE_LABEL[pn(name)]; }
  /** '1' ... '6', or 'compare'. */
  function plateNumber(name) { name = pn(name); return name === 'cmp' ? 'compare' : String(PLATES.indexOf(name) + 1); }

  /** A plate's document, active or not (null: the plate is empty). */
  function plateDoc(name) {
    name = pn(name);
    return name === plateName ? doc : (plateSaved[name] ? plateSaved[name].doc : null);
  }

  /** A plate that pieces were dragged onto while it was empty. */
  function newPiecesDoc(name) {
    return {
      kind: 'mesh', source: 'take', name: plateTitle(name), objects: [], segments: null, parsed: null,
      zMin: 0, zMax: 0, cx: 0, cy: 0, unit: 'triangle', groups: {},
      subtitle: 'Pieces dragged here. Drag a piece to move it, drop it on another to seat it, or on the bed to ' +
                'set it down; drag it over the other plate to copy it there.'
    };
  }

  /** Is this a pieces document (what a drag onto an empty plate makes)? */
  function isPieces(d) { return !!(d && d.kind === 'mesh' && d.source === 'take'); }

  /** Does this mesh document hold a piece that is still a slice's beads? Its Features list is those beads' line types. */
  function hasBeads(d) {
    return !!(d && d.kind === 'mesh' && d.objects && d.objects.some(function (o) { return o.moves && o.moves.length; }));
  }

  function clipPair() {
    return [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Plane(new THREE.Vector3(0, -1, 0), 0)];
  }

  function freshPlate(name) {
    var G = function () { return new THREE.Group(); };
    var dg = G();
    dg.visible = false;
    return {
      doc: null,
      HIDDEN: new Set(), CLEARED: new Set(), zr: null, lineCursor: -1,
      mode: 'piece', balls: [], currentSelection: [], selectionSource: 'box', isolated: false,
      groups: [G(), dg, G()], overviewMeshes: {}, solidMeshes: {}, solidBuilt: null, clip: clipPair()
    };
  }

  /** The active plate's variables, as a stash. */
  function stashPlate() {
    var v = view;
    var s = {
      doc: doc, HIDDEN: HIDDEN, CLEARED: CLEARED, zr: zr, lineCursor: lineCursor,
      mode: mode, balls: balls, currentSelection: currentSelection, selectionSource: selectionSource, isolated: isolated
    };
    if (v) {
      s.groups = [v.overviewGroup, v.detailGroup, v.highlightGroup];
      s.overviewMeshes = v.overviewMeshes;
      s.solidMeshes = v.solidMeshes || {}; s.solidBuilt = v.solidBuilt || null;
      s.clip = v.clip;
    }
    plateSaved[plateName] = s;
  }

  /** A stash back into the module variables and the view's fields. */
  function loadPlate(s) {
    var v = view;
    doc = s.doc; HIDDEN = s.HIDDEN; CLEARED = s.CLEARED; zr = s.zr;
    lineCursor = s.lineCursor; mode = s.mode; balls = s.balls; currentSelection = s.currentSelection;
    selectionSource = s.selectionSource; isolated = s.isolated;
    v.overviewGroup = s.groups[0]; v.detailGroup = s.groups[1]; v.highlightGroup = s.groups[2];
    v.overviewMeshes = s.overviewMeshes;
    v.solidMeshes = s.solidMeshes; v.solidBuilt = s.solidBuilt; v.clip = s.clip;
  }

  /** The active plate's capture boxes in the scene, or out of it (the other plate's are never drawn). */
  function ballsInScene(on) {
    var v = view;
    balls.forEach(function (b) {
      boxParts(b).forEach(function (o) { if (on) v.scene.add(o); else v.scene.remove(o); });
    });
  }

  /** Plate 1's document, whichever plate is active. */
  function lensDoc() { return plateDoc('lens'); }

  /** The plate a drag copies to: 1 and 2 are each other's; plates 3 to 6 and Compare's copy to plate 1. */
  function otherPlate() { return plateName === 'lens' ? 'take' : 'lens'; }

  /** Plate centre to plate centre, mm: a plate's side and a gap. */
  function plateSpacing() { return plateSide + Math.max(16, plateSide * 0.15); }

  /** Where plate `name` stands, along view X, with the active plate at the origin. */
  function plateOffset(name) {
    return (slotOf(pn(name)) - slotOf(plateName)) * plateSpacing();
  }

  /** A plate's three scene groups, active or not. */
  function plateGroups(name) {
    if (name === plateName) return view ? [view.overviewGroup, view.detailGroup, view.highlightGroup] : [];
    var s = plateSaved[name];
    return s && s.groups ? s.groups : [];
  }

  // --- the floors -----------------------------------------------------------------

  var FLOOR_LIT = 0x38bdf8, FLOOR_DIM = 0x3a404c;

  /** A plate's label, lying on the floor in front of it: text on a canvas. */
  function floorLabel(text) {
    var c = document.createElement('canvas');
    c.width = 512; c.height = 80;
    var g = c.getContext('2d');
    g.font = '600 50px system-ui, -apple-system, Segoe UI, sans-serif';
    g.textBaseline = 'middle';
    g.fillStyle = '#e2e8f0';
    g.fillText(text, 4, 42);
    var tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    var w = Math.min(60, plateSide * 0.4), h = w * 80 / 512;
    var m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide
    }));
    m.rotation.x = -Math.PI / 2;
    m.userData.w = w; m.userData.h = h;
    return m;
  }

  /** One plate's floor: its grid, its outline (lit while active) and its label. */
  function makeFloor(name) {
    var side = plateSide, half = side / 2;
    var g = new THREE.Group();
    g.name = 'gscopeFloor:' + name;
    var grid = new THREE.GridHelper(side, Math.max(2, Math.round(side / 5)), 0x333844, 0x22252c);
    g.add(grid);
    var sq = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-half, 0.02, -half), new THREE.Vector3(half, 0.02, -half),
      new THREE.Vector3(half, 0.02, half), new THREE.Vector3(-half, 0.02, half)]);
    var outline = new THREE.LineLoop(sq, new THREE.LineBasicMaterial({ color: FLOOR_DIM, transparent: true, opacity: 1 }));
    g.add(outline);
    var label = floorLabel(PLATE_LABEL[name]);
    label.position.set(-half + label.userData.w / 2, 0.02, half + label.userData.h / 2 + 1.5);
    g.add(label);
    return { group: g, grid: grid, outline: outline, label: label, side: side };
  }

  /** Both floors, at the plate side now (rebuilt when a plate read grows it). */
  function buildFloors() {
    var v = view;
    PLATES.forEach(function (n) {
      var f = v.floors && v.floors[n];
      if (f && f.side === plateSide) return;
      if (f) { v.scene.remove(f.group); disposeTree(f.group); }
      v.floors = v.floors || {};
      v.floors[n] = makeFloor(n);
      v.scene.add(v.floors[n].group);
    });
  }

  /** The side both plates take for this document: the bed's 120 mm, or more if it spreads wider. */
  function sideFor(d) {
    var span = 0;
    if (d && d.kind === 'toolpath') {
      d.segments.forEach(function (s) {
        span = Math.max(span, Math.abs(s.x0 - d.cx), Math.abs(s.x1 - d.cx), Math.abs(s.y0 - d.cy), Math.abs(s.y1 - d.cy));
      });
    } else if (d && d.objects) {
      d.objects.forEach(function (o) {
        var b = o.bounds;
        if (!b || !isFinite(b.minX)) return;
        span = Math.max(span, Math.abs(b.minX - d.cx), Math.abs(b.maxX - d.cx), Math.abs(b.minY - d.cy), Math.abs(b.maxY - d.cy));
      });
    }
    return Math.max(BED_GRID, Math.ceil((span * 2 + 10) / 20) * 20);
  }

  /** Every plate's groups and floor where it stands; the active one's outline lit, the other's dimmed. */
  function placePlates() {
    var v = view;
    if (!v) return;
    buildFloors();
    var live = livePlates();
    PLATES.forEach(function (n) {
      var x = plateOffset(n), on = n === plateName, f = v.floors[n], here = live.indexOf(n) >= 0;
      f.group.visible = here;
      plateGroups(n).forEach(function (g) {
        g.position.x = x;
        // a plate not standing (preview shows the previewed plate alone) is out of the scene - its floor AND what it holds
        if (!here) { if (g.parent) g.parent.remove(g); return; }
        if (g.parent !== v.scene) v.scene.add(g);
        g.updateMatrixWorld(true);
      });
      f.group.position.x = x;
      f.group.updateMatrixWorld(true);
      f.outline.material.color.setHex(on ? FLOOR_LIT : FLOOR_DIM);
      f.label.material.opacity = on ? 1 : 0.45;
    });
    v.grid = v.floors[plateName].grid;
    v.hoverGroup.position.x = 0;
    v.worldSphere = worldSphere();
  }

  /** Move the camera with the plates: a change of the active plate moves nothing on screen. */
  function shiftView(dx) {
    var v = view;
    if (!v || !dx) return;
    v.controls.enableDamping = false;
    v.controls.update();
    v.controls.enableDamping = true;
    v.camera.position.x += dx;
    v.controls.target.x += dx;
    v.controls.update();
  }

  /** Both plates on the floor and in the scene; the one not active, empty if it is new. */
  function ensurePlates() {
    if (!view) return;
    livePlates().forEach(function (n) { if (n !== plateName && !plateSaved[n]) plateSaved[n] = freshPlate(n); });
    placePlates();
  }

  /** The side both plates take: what either holds decides it (both grow together). */
  function sizePlates() {
    var was = plateSide;
    plateSide = Math.max.apply(null, PLATES.map(function (n) { return sideFor(plateDoc(n)); }));
    return plateSide !== was;
  }

  /**
   * Plate `name` emptied, active or not - its document, pieces, selection,
   * boxes, isolation, clears and slider - ready for Import or Read plate. The
   * other plate is not touched. The plate stays where it is and so does the
   * camera; which plate is active does not change.
   */
  function emptyPlate(name) {
    name = pn(name);
    var d = plateDoc(name);
    if (d && d.objects) d.objects.forEach(dropPieceGeometry);
    if (name !== plateName) {
      var s = plateSaved[name];
      if (s && view) {
        s.groups.forEach(function (g) { clearGroup(g); view.scene.remove(g); });
        s.balls.forEach(function (b) { boxParts(b).forEach(function (o) { view.scene.remove(o); disposeTree(o); }); });
      }
      plateSaved[name] = null;
      ensurePlates();
      return;
    }
    removeAllBalls();
    if (view) {
      clearGroup(view.overviewGroup);
      clearGroup(view.detailGroup);
      clearGroup(view.highlightGroup);
      view.overviewMeshes = {};
      view.solidMeshes = {};
      view.solidBuilt = null;
    }
    doc = null;
    HIDDEN = new Set();
    CLEARED = new Set();
    currentSelection = [];
    selectionSource = 'box';
    isolated = false;
    lineCursor = -1;
    zr = null;
    mode = 'piece';
    clearSteps();
    if (playRunning) playRunSet(false);
    playClear(); playKey = ''; playMoves = [];
    playFollow = false; scrubKept = null; layerIndex = null;
    scrubClear();
  }

  /** One burst of coalesced redraws, run now so it lands on the plate that asked for it. */
  function flushPending() {
    if (viewPending) { viewPending = false; var full = viewFull; viewFull = false; if (full) viewChanged(); else viewScrub(); }
    if (isolatePending) { isolatePending = false; isolateRedraw(); }
    if (highlightPending) { highlightPending = false; refreshHighlight(); }
  }

  /**
   * Make a plate active: 'lens' (plate 1) or 'take' (plate 2). opts.quiet swaps
   * the state and nothing else (nothing moved, no panels redrawn, no listener
   * told) - for a caller that is about to work on the plate and swap straight
   * back.
   */
  function showPlate(name, opts) {
    name = pn(name);
    opts = opts || {};
    if (!buildWorld()) return plateName;
    if (name === plateName) { if (!opts.quiet) syncPlateUI(); return plateName; }
    flushPending();
    if (!opts.quiet) clearHover();
    var dx = -plateOffset(name);
    /* The nozzle marker and trail (the slider's, Play's) sit in the scene, not in the plate's own groups: left there they showed on the
       plate clicked - plate 1's path over an empty plate 2 (the owner, 2026-12-22). They go with the plate left, and come back with it. */
    if (scrubHead && view) { view.scene.remove(scrubHead); disposeTree(scrubHead); scrubHead = null; }
    if (playRunning) playRunSet(false);
    playClear();
    followByHand();
    stashPlate();
    ballsInScene(false);
    plateName = name;
    loadPlate(plateSaved[name] || freshPlate(name));
    ballsInScene(true);
    if (opts.quiet) return plateName;
    placePlates();
    shiftView(dx);
    // Each plate keeps its own built scene (its groups and meshes came with it),
    // so a change rebuilds nothing: only what reads the document is redrawn.
    if (!zr || zr.n !== zSteps()) zr = { lo: 0, hi: Math.max(0, zSteps() - 1), n: zSteps() };
    redrawDoc(false);
    if (doc && doc.kind === 'toolpath') drawScrub();
    syncPlate();
    docListeners.forEach(function (fn) {
      try { fn(doc); } catch (err) { console.error('[g-scope] document listener', err); }
    });
    plateListeners.forEach(function (fn) {
      try { fn(plateName); } catch (err) { console.error('[g-scope] plate listener', err); }
    });
    return plateName;
  }

  /**
   * Everything drawn and every readout, for the document the active plate holds.
   * `rebuild` false keeps the scene objects the plate already has.
   */
  function redrawDoc(rebuild) {
    var v = view;
    applyClip();
    if (v && (rebuild !== false || (doc && doc.kind === 'toolpath' && !!v.overviewGroup.userData.show !== showLook) || (hasBeads(doc) && v.takeSig !== featureSig()))) {
      buildOverview();
      buildDetail_();
    }
    clearHover();
    buildLegend();
    applyFeatureVisibility();
    refreshHighlight();
    applyDisplay();
    setMode(mode);
    syncHeader();
    syncExportRow();
    syncRenderRow();
    syncZRangeUI();
    syncTakeBand();
    syncBackButton();
    syncCard();
    if (doc && currentSelection.length) describeSelection(); else info(introInfo());
  }

  /** Isolated, the detail group is the selection: rebuilt with the plate it belongs to. */
  function buildDetail_() { if (isolated) buildDetail(); else clearGroup(view.detailGroup); }

  /** The line under the info box when nothing is selected. */
  function introInfo() {
    var me = plateTitle(plateName), other = plateTitle(otherPlate());
    if (!doc) return me + ' is empty. <b>Import</b> a file or <b>Read plate</b> into it, or drag something here from ' + other + '.';
    if (isPieces(doc)) {
      return me + '. Drag a piece to move it, or over ' + other + ' to copy it there. Hover and click one to isolate it - and Export acts on it.';
    }
    return 'Hover what a click would take and it is outlined. <b>Click</b> isolates it (click it again, or Escape, to see the ' +
           'whole part), <b>drag</b> it onto ' + other + ' to copy it there; drag bare floor to orbit. Click a plate to make it the active one.';
  }

  /** CLEAR and Export follow the plates. */
  function syncPlateUI() {
    var t = $('ms-btn-take-clear');
    if (t) {
      t.title = 'Empty ' + plateTitle(plateName) + ', the active plate - ' + plateTitle(otherPlate()) + ' is not touched. ' +
                'An emptied plate is ready for Import or Read plate';
      t.dataset.plate = plateNumber(plateName);
    }
    var vp = $('ms-viewport');
    if (vp) vp.dataset.plate = plateNumber(plateName);
    syncExportRow();
  }
  function syncPlate() { syncPlateUI(); badgeFor(); syncCard(); syncCompare(); }

  /**
   * The card's side (docs/GSCOPE.md item 12): the document decides it. A
   * toolpath - a slice made here, or a sliced file - is the Slice side; a mesh,
   * pieces or an empty plate is the Normal side. The switch shows it, and the
   * rows for that side are the ones the card shows (CSS, by data-side).
   */
  function cardSide() { return doc && doc.kind === 'toolpath' ? 'slice' : 'normal'; }
  function syncCard() {
    var c = $('ms-main-card');
    if (c) c.dataset.side = cardSide();
    syncBack();
    syncPlay();
    var S = window.NSO_GSCOPE_SLICE;
    if (S && S.syncPanel) S.syncPanel(); else if (S && S.syncToggle) S.syncToggle();
  }
  function badgeFor() {
    if (!isolated) badge(plateBadge());
  }
  /** What the badge says of the active plate, nothing isolated. */
  function plateBadge() {
    if (!doc) return plateTitle(plateName) + ': empty';
    if (isPieces(doc)) return plateTitle(plateName) + ': ' + doc.objects.length + ' piece(s)';
    return 'Whole part';
  }

  // ===========================================================================
  // Pieces: what a drag sets down on a plate
  // ===========================================================================

  function uniquePieceName(d, base) {
    var used = {};
    (d.objects || []).forEach(function (o) { used[o.name] = 1; });
    var name = base, n = 2;
    while (used[name]) { name = base + ' #' + n; n++; }
    return name;
  }

  /** Moves copied and shifted: a piece's beads travel with it, the slice's own are never touched. */
  function shiftedMoves(moves, dx, dy, dz) {
    return moves.map(function (m) {
      var c = Object.assign({}, m);
      c.x0 = m.x0 + dx; c.x1 = m.x1 + dx; c.y0 = m.y0 + dy; c.y1 = m.y1 + dy; c.z = m.z + dz;
      return c;
    });
  }

  function shiftedPositions(p, dx, dy, dz) {
    var out = new Float32Array(p.length);
    for (var i = 0; i < p.length; i += 3) { out[i] = p[i] + dx; out[i + 1] = p[i + 1] + dy; out[i + 2] = p[i + 2] + dz; }
    return out;
  }

  /** A piece moved by (dx, dy, dz) mm in its plate's own Z-up frame, baked into its triangles and beads. */
  function bakePiece(o, dx, dy, dz) {
    if (!dx && !dy && !dz) return o;
    var p0 = o.positions, m0 = o.moves;
    o.positions = shiftedPositions(o.positions, dx, dy, dz);
    if (o.moves) o.moves = shiftedMoves(o.moves, dx, dy, dz);
    movePieceGeometry(o, p0, m0, dx, dy, dz);         // drawn as it was, moved: nothing rebuilt
    return prepObject(o);
  }

  /** A mesh plate, active, after its pieces changed: the bounds, the slider, what is selected, all redrawn. */
  function pieceRefresh() {
    var d = doc, os = d.objects, lo = Infinity, hi = -Infinity;
    os.forEach(function (o) {
      if (o.bounds.minZ < lo) lo = o.bounds.minZ;
      if (o.bounds.maxZ > hi) hi = o.bounds.maxZ;
    });
    d.zMin = isFinite(lo) ? lo : 0;
    d.zMax = isFinite(hi) ? hi : 0;
    var names = {};
    os.forEach(function (o) { names[o.name] = 1; });
    HIDDEN = new Set(Array.from(HIDDEN).filter(function (n) { return names[n]; }));
    currentSelection = currentSelection.filter(function (o) { return os.indexOf(o) >= 0; });
    if (!currentSelection.length && isolated) isolated = false;
    zr = { lo: 0, hi: Math.max(0, zSteps() - 1), n: zSteps() };
    redrawDoc();
    if (selectionSource === 'box' && balls.length) setSelection(selectByBox(), 'box');
    if (view) view.worldSphere = worldSphere();
    syncPlate();
  }

  /**
   * A plate's state as plain data, active or not: what is loaded, what is
   * hidden, cleared, selected, boxed and isolated, the layer range, the mode
   * and where the camera stands IN THAT PLATE'S OWN FRAME (so a change of the
   * active plate, which moves the camera with the plates, reads the same) -
   * and a checksum of every coordinate the document holds. Two reads that agree
   * are the same plate, byte for byte (the checks compare plate 1 before and
   * after a pull with it).
   */
  function plateState(name) {
    name = pn(name);
    var live = name === plateName, S = live ? null : plateSaved[name];
    var d = live ? doc : (S ? S.doc : null);
    if (!live && !S) return null;
    var H = live ? HIDDEN : S.HIDDEN, C = live ? CLEARED : S.CLEARED;
    var Z = live ? zr : S.zr, B = live ? balls : S.balls, SEL = live ? currentSelection : S.currentSelection;
    var off = view ? plateOffset(name) : 0;
    var cam = view ? { pos: view.camera.position, target: view.controls.target } : null;
    var sum = 0, n = 0;
    var eat = function (a) { for (var i = 0; i < a.length; i++) { sum = (sum * 31 + a[i]) % 1000003; n++; } };
    if (d) {
      if (d.kind === 'toolpath') d.segments.forEach(function (g) { eat([g.x0, g.y0, g.x1, g.y1, g.z, g.w]); });
      else d.objects.forEach(function (o) { eat(o.positions); });
    }
    var r = function (v) { return +v.toFixed(6); };
    return {
      doc: d ? d.name : null, kind: d ? d.kind : null, source: d ? d.source || null : null,
      hidden: Array.from(H).sort(), cleared: Array.from(C).sort(function (a, b) { return a - b; }), featuresOff: Array.from(FEATURE_OFF).sort(),
      zr: Z ? [Z.lo, Z.hi, Z.n] : null,
      mode: live ? mode : S.mode, isolated: live ? isolated : S.isolated,
      selectionSource: live ? selectionSource : S.selectionSource,
      selection: SEL.map(function (o) { return o.mv ? o.mv.index : o.name; }),
      boxes: B.map(function (b) { return [r(b.point.x), r(b.point.y), r(b.point.z), r(b.rx), r(b.ry), r(b.h), r(b.a || 0)]; }),
      camera: cam ? [r(cam.pos.x - off), r(cam.pos.y), r(cam.pos.z), r(cam.target.x - off), r(cam.target.y), r(cam.target.z)] : null,
      sum: sum, coords: n
    };
  }

  /** A plate's mesh objects (plate 2's by default), for a reader (and the checks). */
  function takePieces(name) {
    var d = plateDoc(name || 'take');
    return (d && d.kind === 'mesh' ? d.objects : []).map(function (o) {
      return { name: o.name, triangles: o.triangles, bounds: o.bounds, moves: o.moves ? o.moves.length : 0,
               from: o.take ? o.take.from : null, turned: !!o.turned };
    });
  }

  // ---------------------------------------------------------------------------
  // A drag across: the thing pressed, copied onto the other plate
  // ---------------------------------------------------------------------------

  /**
   * What a drag carries, or null. `tgt` is what the press was on ({ items,
   * source }); with none it is the active plate's selection. Whatever the thing
   * is - a piece, a box's region, a line type, a line, a layer, the slider's
   * range - it is the same here: items, and the copy is what Export would
   * write: a slice's beads as their prisms (with the moves kept, so it can join
   * a slice or be swept "as solid"), a mesh's own triangles. Pieces that are
   * still beads carry their shown moves the same way. The plate the copy comes
   * from is not touched: its selection is only borrowed for the read.
   * { name, from, positions (Z-up, this plate's frame), moves, moveIds, trisPerMove }
   */
  function pullSpec(tgt) {
    if (!doc) return null;
    var items = actedOn(tgt ? tgt.items : currentSelection), source = tgt ? tgt.source : selectionSource;
    if (!items || !items.length) return null;
    if (doc.kind === 'mesh' && items.every(function (o) { return o.moves && o.moves.length; })) {
      // pieces that are still beads: their shown moves, one prism each (more than
      // one piece: each keeps its own move numbers, as Export as solid does)
      var mv = [];
      items.forEach(function (o, i) {
        o.moves.forEach(function (m) {
          if (!lineOff(m)) mv.push(items.length > 1 ? Object.assign({}, m, { index: m.index + i * 10000000 }) : m);
        });
      });
      var built = mv.length ? window.NSOGcodeLines.buildLineGeometry(mv) : null;
      if (!built || built.positions.length < 9) return null;
      return withSelection(items, source, function () {
        return { name: exportLabel(), from: doc.name, positions: built.positions, moves: mv, moveIds: built.moveIds, trisPerMove: built.trisPerMove };
      });
    }
    return withSelection(items, source, function () {
      var geo = microscopeGeometry();
      if (!geo) return null;
      var pos = geo.attributes.position.array;       // the geometry's own, new
      if (pos.length < 9) return null;
      return {
        name: exportLabel(), positions: pos, from: doc.name,
        moves: doc.kind === 'toolpath' ? items.map(function (sg) { return sg.mv; }) : null,
        moveIds: geo.userData.moveIds || null, trisPerMove: geo.userData.trisPerMove || 0
      };
    });
  }

  /** Run fn with `items` as the selection - and put the real one back, whatever fn does. */
  function withSelection(items, source, fn) {
    var s0 = currentSelection, src0 = selectionSource, c0 = lineCursor, li0 = doc && doc.layerIndex;
    currentSelection = items; selectionSource = source;
    try { return fn(); }
    finally { currentSelection = s0; selectionSource = src0; lineCursor = c0; if (doc) doc.layerIndex = li0; }
  }

  /** A Z-up soup's footprint centre and its bottom: the point a carried copy stands on. */
  function soupAnchor(p) {
    var x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var i = 0; i < p.length; i += 3) {
      var x = p[i], y = p[i + 1], z = p[i + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z;
    }
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: z0 };
  }

  /** The material a piece is drawn in on a plate - the ghost's too, so nothing changes when it lands. */
  function pieceMaterial(beads, colour) {
    return beads
      ? new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.05, roughness: 0.4, clippingPlanes: clipPlanes() })
      : new THREE.MeshStandardMaterial({ color: colour, metalness: 0.05, roughness: 0.4, clippingPlanes: clipPlanes() });
  }

  /**
   * THE GHOST: the copy in hand, drawn as it will land - a slice's beads as
   * their prisms in their line types' colours, a mesh in its piece colour - in
   * the scene itself, not on either plate, with its footprint's centre and its
   * bottom at the mesh's origin. It is under the pointer from the slop to the
   * release, over either plate's floor (sliding on it), a piece, or nothing,
   * and it is what lands: set down on a mesh plate, its geometry IS the piece's
   * from then on, standing where the ghost stood (setDownOn).
   */
  function makeGhost(spec) {
    var at = soupAnchor(spec.positions);
    var beads = !!(spec.moves && spec.moveIds && spec.trisPerMove &&
                   spec.moveIds.length * spec.trisPerMove * 9 === spec.positions.length);
    var geo = beads
      ? beadGeometry(spec.positions, spec.moveIds, spec.trisPerMove, spec.moves.filter(function (m) { return !lineOff(m); }), at)
      : keptGeometry(soupGeometry(viewPositions(spec.positions, at)));
    var n = doc && doc.kind === 'mesh' ? doc.objects.length : 0;
    var colour = beads ? 0xffffff : (doc && doc.kind === 'toolpath' ? OBJECT_COLORS[0] : colorForGroup(spec.name, n));
    var mesh = new THREE.Mesh(geo, pieceMaterial(beads, colour));
    mesh.material.clippingPlanes = [];
    mesh.name = 'gscopeGhost';
    view.scene.add(mesh);
    mesh.updateMatrixWorld(true);
    return { ghost: true, name: spec.name, spec: spec, at: at, beads: beads, geo: geo, mesh: mesh, colour: colour };
  }

  /** The ghost out of the scene; its geometry kept when it became a piece's. */
  function dropGhost(g, keepGeometry) {
    if (!g || !g.mesh) return;
    if (g.mesh.parent) g.mesh.parent.remove(g.mesh);
    g.mesh.material.dispose();
    if (!keepGeometry) g.geo.dispose();
    g.mesh = null;
  }

  /**
   * The carried copy set down on the ACTIVE plate where the ghost stands now
   * (`pos`, view space in the active plate's frame), or seated (`placed`: its
   * Z-up triangles already where they go, turned). Returns what landed (the
   * piece, or the slice's new segments), or null with the reason said:
   *   an empty plate  - a pieces document with this one piece
   *   a mesh plate    - one more object, a piece (grab it to move it)
   *   a slice         - the piece's moves join it, one more object of the slice,
   *                     drawn as its lines; a mesh (no moves) cannot, and is refused
   * A document is never edited in place: it gets new arrays, so an imported
   * file the plate shows (importCopy) is not changed by it.
   */
  function setDownOn(g, pos, placed) {
    var spec = g.spec, me = plateTitle(plateName);
    if (doc && doc.kind === 'toolpath') {
      if (!spec.moves || placed) {
        say(me + ' holds a slice, and a mesh piece cannot join one - nothing copied. Set it down on an empty plate or a plate of pieces.', true);
        return null;
      }
      var sd = [pos.x + doc.cx - g.at.x, -pos.z + doc.cy - g.at.y, pos.y - g.at.z];
      var segs = appendToSlice(doc, shiftedMoves(spec.moves, sd[0], sd[1], sd[2]));
      dropGhost(g, false);
      if (sizePlates()) placePlates();
      zr = { lo: 0, hi: Math.max(0, zSteps() - 1), n: zSteps() };
      currentSelection = [];
      isolated = false;
      redrawDoc();
      setSelection(segs, 'pick');
      if (view) view.worldSphere = worldSphere();
      say('"' + spec.name + '" set down on ' + me.toLowerCase() + ' - it joins the slice there as one more object (' + segs.length + ' moves).');
      return segs;
    }
    if (!doc) {
      doc = newPiecesDoc(plateName);
      HIDDEN = new Set(); CLEARED = new Set(); currentSelection = []; isolated = false; mode = 'piece';
    }
    var d = [pos.x + doc.cx - g.at.x, -pos.z + doc.cy - g.at.y, pos.y - g.at.z];
    var o = prepObject({
      name: uniquePieceName(doc, spec.name),
      positions: placed || shiftedPositions(spec.positions, d[0], d[1], d[2]),
      moves: placed ? null : (spec.moves ? shiftedMoves(spec.moves, d[0], d[1], d[2]) : null),
      take: { from: spec.from }, tint: spec.tint
    });
    if (placed) { o.turned = true; dropGhost(g, false); }
    else if (g.geo) {
      // the ghost's geometry is the piece's: it stood where the piece now is
      pieceGeoms.set(o, { geo: g.geo, sig: featureSig(), positions: o.positions, moves: o.moves, base: pos.clone(),
                          beads: g.beads, edges: null, doc: doc });
      dropGhost(g, true);
    }
    doc.objects = doc.objects.concat([o]);
    if (sizePlates()) placePlates();
    pieceRefresh();
    setSelection([o], 'pick');
    treeSoon(o);
    return o;
  }

  /**
   * A slice with more moves: `moves` (already where they go, in its Z-up frame)
   * appended as one more object - new move numbers, a new object id, runs of
   * their own - and every segment, Z level and the slider's steps made again.
   * The slice's centre stays (the plate does not move under it); what was
   * cleared from view stays cleared. Returns the new segments.
   */
  function appendToSlice(d, moves) {
    var old = d.parsed.moves, obj = -1, run = -1;
    old.forEach(function (m) {
      if (m.objectId != null && m.objectId > obj) obj = m.objectId;
      if (m.run != null && m.run > run) run = m.run;
    });
    var add = moves.map(function (m, k) {
      var c = Object.assign({}, m);
      c.index = old.length + k;
      c.objectId = obj + 1;
      c.run = (m.run || 0) + run + 1;
      return c;
    });
    var parsed = Object.assign({}, d.parsed, { moves: old.concat(add) });
    var nd = toolpathDoc(d.name, { parsed: parsed });
    d.parsed = parsed;
    d.segments = nd.segments;
    d.zLevels = nd.zLevels;
    d.zBottom = nd.zBottom;
    return d.segments.slice(old.length);
  }

  var PICK_CLICK_SLOP_PX = 10;     // Compare, Pieces: a press let go within this many pixels of where it began is a click
  var pull = null;     // the press in progress: { kind: 'new' | 'move', tgt, x0, y0, live, cancelled }

  function pullSlop() { return (window.nsoGrab && window.nsoGrab.SLOP) || 3; }

  function rayAt(e) {
    var v = view, q = ndc(e);
    v.raycaster.setFromCamera(new THREE.Vector2(q[0], q[1]), v.camera);
    var d = v.camera.position.distanceTo(v.controls.target);
    v.raycaster.params.Line.threshold = Math.max(0.05, d * 0.006);
    return v.raycaster;
  }

  /** The nearest thing DRAWN under the pointer in these groups, or null. */
  function firstDrawn(e, roots) {
    var best = null, bestScore = Infinity, ray = rayAt(e).ray;
    rayAt(e).intersectObjects(roots, true).forEach(function (h) {
      if (!drawnAt(h)) return;
      var sc = (h.object.isLine || h.object.isLineSegments ? ray.distanceToPoint(h.point) : 0) + h.distance * 1e-4;
      if (sc < bestScore) { bestScore = sc; best = h; }
    });
    return best;
  }

  // A capture box's three dots (item 8) are drawn over everything and always
  // own the pointer: a press on one is a handle drag even with the piece in
  // front of it, in any mode, and never falls through to the piece. They are
  // picked ON SCREEN - within DOT_PICK_PX of where a dot is drawn, however
  // small - and never drawn smaller than DOT_MIN_PX, so at any zoom a dot you
  // can see is one you can take.
  var DOT_PICK_PX = 10, DOT_MIN_PX = 6;
  // [part, the drag it starts] in the old handler's priority: move > thickness > X and Y
  var DOT_KINDS = [['handle', 'move'], ['heightHandle', 'resizeH'], ['cornerHandle', 'resizeXY']];

  /** World units per screen pixel at distance 1 from the camera. */
  function worldPerPx() {
    var h = (view.renderer.domElement.clientHeight || 1);
    return 2 * Math.tan(view.camera.fov * Math.PI / 360) / h;
  }

  /** The dot under the pointer: { ballIndex, type } (type as the drag it starts), or null. */
  function dotAt(e) {
    if (!view || !balls.length) return null;
    var r = view.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    var px = e.clientX - r.left, py = e.clientY - r.top, k = worldPerPx();
    var best = null, bestScore = Infinity, cam = view.camera, p = new THREE.Vector3();
    balls.forEach(function (b, i) {
      DOT_KINDS.forEach(function (kind, pri) {
        var m = b[kind[0]];
        m.getWorldPosition(p);
        var dist = cam.position.distanceTo(p);
        var q = p.clone().project(cam);
        if (q.z > 1 || q.z < -1) return;                      // behind the camera, or past its far plane
        var sx = (q.x + 1) / 2 * r.width, sy = (1 - q.y) / 2 * r.height;
        var d = Math.hypot(sx - px, sy - py);
        var reach = Math.max(DOT_PICK_PX, m.scale.x / (k * Math.max(dist, 1e-6)));
        if (d > reach) return;
        var score = d + pri * 0.01;                           // the nearest; on a tie, the old priority
        if (score < bestScore) { bestScore = score; best = { ballIndex: i, type: kind[1] }; }
      });
    });
    return best;
  }

  /** Each dot at least DOT_MIN_PX in radius on screen, whatever the zoom (the render loop asks). */
  function dotsOnScreen(b) {
    var cam = view.camera, k = worldPerPx();
    [b.handle, b.heightHandle, b.cornerHandle].forEach(function (m) {
      var base = m.userData.dotScale || m.scale.x;
      m.scale.setScalar(Math.max(base, DOT_MIN_PX * k * cam.position.distanceTo(m.position)));
    });
  }

  /**
   * Is the press the capture box's? 'dot': one of its three dots, in any mode
   * (item 8). 'face': REGION armed, the box itself, in front of what is drawn
   * there - a click there isolates what it holds, a drag scales its footprint.
   * Otherwise false.
   */
  function boxOwnsPress(e) {
    if (!balls.length) return false;
    if (dotAt(e)) return 'dot';
    if (mode !== 'select') return false;
    var v = view, rc = rayAt(e);
    var fh = rc.intersectObjects(balls.map(function (b) { return b.boxMesh; }), false)[0];
    if (!fh) return false;
    // Behind what the selection draws, the press is that thing's, not the box's.
    var drawn = firstDrawn(e, isolated ? [v.detailGroup] : [v.highlightGroup, v.overviewGroup]);
    return !drawn || fh.distance <= drawn.distance ? 'face' : false;
  }

  var selSetOf = null;        // the selection as a Set, kept while it is the same selection (a hover asks per move)

  /** Is the selection what is drawn under the pointer? */
  function selectedHit(e) {
    var v = view, rc = rayAt(e), ray = rc.ray;
    var roots = isolated ? [v.detailGroup] : [v.highlightGroup, v.overviewGroup];
    var best = null, bestScore = Infinity, scored = [];
    rc.intersectObjects(roots, true).forEach(function (h) {
      if (!drawnAt(h)) return;
      var sc = (h.object.isLine || h.object.isLineSegments ? ray.distanceToPoint(h.point) : 0) + h.distance * 1e-4;
      scored.push([sc, h]);
      if (sc < bestScore) { bestScore = sc; best = h; }
    });
    if (!best) return false;
    if (!selSetOf || selSetOf.arr !== currentSelection || selSetOf.n !== currentSelection.length) {
      selSetOf = { arr: currentSelection, n: currentSelection.length, set: new Set(currentSelection) };
    }
    var sel = selSetOf.set;
    var owns = function (h) {
      if (isolated) return true;
      for (var n = h.object; n; n = n.parent) if (n === v.highlightGroup) return true;
      var ud = h.object.userData || {};
      if (ud.segs && h.index != null) { var sg = ud.segs[Math.floor(h.index / 2)]; return !!sg && sel.has(sg); }
      if (ud.object) return sel.has(ud.object);
      return false;
    };
    // A highlight is drawn over the thing it marks, to within a hair: the nearest of such a pair is the selection's.
    var eps = Math.max(1e-3, best.distance * 2e-3);
    return scored.some(function (r) { return r[0] <= bestScore + eps && owns(r[1]); });
  }

  // --- a line pick that does not walk every line --------------------------------
  //
  // three.js picks a line by walking every segment of the mesh, and a slice's
  // feature mesh is all its moves of that type - tabletop's outer wall alone is
  // tens of thousands, asked on every hover and every press. A mesh this big
  // gets nso_bvh.js's tree over its segments (each as a flat triangle a, b, b),
  // built in that file's worker, and its raycast asks the tree which segments'
  // boxes - grown by the pick's reach - the ray passes through, then runs
  // three's OWN test on those and on nothing else: the same distanceSqToSegment,
  // the same reach, near and far, the same point and index, pushed in the same
  // order. So a line it picks is the line the walk picked; only lines that
  // could not be within reach are not asked. Until the tree is ready, the walk.

  var LINE_INDEX_MIN = 20000;
  var _lr = null, _lrCands = [], _lrStack = [];     // lineRaycast's scratch, made on its first use

  /** A LineSegments mesh, given the indexed pick when it is big enough to need one. */
  function indexLines(mesh) {
    var B = window.NSO_BVH, g = mesh.geometry, pos = g.attributes.position;
    if (!B || !B.ensure || g.index || !pos || pos.count / 2 < LINE_INDEX_MIN) return mesh;
    var a = pos.array, n = pos.count / 2, soup = new Float32Array(n * 9);
    for (var i = 0; i < n; i++) {
      var s = i * 6, d = i * 9;
      soup[d] = a[s]; soup[d + 1] = a[s + 1]; soup[d + 2] = a[s + 2];
      soup[d + 3] = soup[d + 6] = a[s + 3]; soup[d + 4] = soup[d + 7] = a[s + 4]; soup[d + 5] = soup[d + 8] = a[s + 5];
    }
    mesh.userData.lineSoup = soup;
    B.ensure(soup, 0);
    mesh.raycast = lineRaycast;
    return mesh;
  }

  /** Segments whose box, grown by `reach`, the (local) ray enters: ascending. */
  function lineCandidates(ix, ray, reach, out) {
    var o = ray.origin, d = ray.direction, box = ix.box;
    var iX = Math.abs(d.x) < 1e-300 ? 1e300 : 1 / d.x, iY = Math.abs(d.y) < 1e-300 ? 1e300 : 1 / d.y, iZ = Math.abs(d.z) < 1e-300 ? 1e300 : 1 / d.z;
    var enters = function (b) {
      var p = (box[b] - reach - o.x) * iX, q = (box[b + 3] + reach - o.x) * iX;
      var t0 = Math.min(p, q), t1 = Math.max(p, q);
      p = (box[b + 1] - reach - o.y) * iY; q = (box[b + 4] + reach - o.y) * iY;
      t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
      p = (box[b + 2] - reach - o.z) * iZ; q = (box[b + 5] + reach - o.z) * iZ;
      t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
      return Math.max(t0, 0) <= t1;
    };
    out.length = 0;
    if (!ix.nodes || !enters(0)) return out;
    var st = _lrStack;
    st.length = 0;
    st.push(0);
    while (st.length) {
      var nd = st.pop();
      if (ix.left[nd] < 0) {
        for (var q2 = ix.start[nd], e = q2 + ix.count[nd]; q2 < e; q2++) out.push(ix.order[q2]);
        continue;
      }
      if (enters(ix.left[nd] * 6)) st.push(ix.left[nd]);
      if (enters(ix.right[nd] * 6)) st.push(ix.right[nd]);
    }
    out.sort(function (x, y) { return x - y; });
    return out;
  }

  /** LineSegments.raycast (three r147), asked only about the tree's candidates. */
  function lineRaycast(raycaster, intersects) {
    var g = this.geometry, pos = g.attributes.position, soup = this.userData.lineSoup;
    var ix = soup && window.NSO_BVH.peek(soup);
    if (!ix || g.index || g.drawRange.start !== 0 || g.drawRange.count < pos.count || soup.length !== pos.count / 2 * 9) {
      return THREE.LineSegments.prototype.raycast.call(this, raycaster, intersects);
    }
    if (!_lr) _lr = { sphere: new THREE.Sphere(), inv: new THREE.Matrix4(), ray: new THREE.Ray(), a: new THREE.Vector3(),
                      b: new THREE.Vector3(), onRay: new THREE.Vector3(), onSeg: new THREE.Vector3() };
    var _lrSphere = _lr.sphere, _lrInv = _lr.inv, _lrRay = _lr.ray, _lrA = _lr.a, _lrB = _lr.b, _lrOnRay = _lr.onRay, _lrOnSeg = _lr.onSeg;
    var threshold = raycaster.params.Line.threshold, mw = this.matrixWorld;
    if (g.boundingSphere === null) g.computeBoundingSphere();
    _lrSphere.copy(g.boundingSphere);
    _lrSphere.applyMatrix4(mw);
    _lrSphere.radius += threshold;
    if (raycaster.ray.intersectsSphere(_lrSphere) === false) return;
    _lrInv.copy(mw).invert();
    _lrRay.copy(raycaster.ray).applyMatrix4(_lrInv);
    var reach = threshold / ((this.scale.x + this.scale.y + this.scale.z) / 3), reachSq = reach * reach;
    var list = lineCandidates(ix, _lrRay, reach, _lrCands);
    for (var k = 0; k < list.length; k++) {
      var i = list[k] * 2;
      _lrA.fromBufferAttribute(pos, i);
      _lrB.fromBufferAttribute(pos, i + 1);
      if (_lrRay.distanceSqToSegment(_lrA, _lrB, _lrOnRay, _lrOnSeg) > reachSq) continue;
      _lrOnRay.applyMatrix4(mw);
      var distance = raycaster.ray.origin.distanceTo(_lrOnRay);
      if (distance < raycaster.near || distance > raycaster.far) continue;
      intersects.push({ distance: distance, point: _lrOnSeg.clone().applyMatrix4(mw), index: i, face: null, faceIndex: null, object: this });
    }
  }

  // --- what a click would take ------------------------------------------------

  /** The line under the pointer: { seg, point } - the nearest to the ray, of what is drawn. */
  function lineHitAt(e) {
    var v = view, rc = rayAt(e);
    var targets = Object.keys(v.overviewMeshes).map(function (k) { return v.overviewMeshes[k]; })
      .filter(function (m) { return m.visible && m.userData.segs && m.userData.segs.length; });
    var hits = rc.intersectObjects(targets, false);
    if (!hits.length) return null;
    // Closest to the cursor ray wins, not first along it: with a threshold,
    // many lines are "hit" and the nearest in depth is often a neighbour.
    var best = null, bestScore = Infinity;
    hits.forEach(function (h) {
      var sc = rc.ray.distanceToPoint(h.point) + h.distance * 1e-4;
      if (sc < bestScore) { bestScore = sc; best = h; }
    });
    var seg = best.object.userData.segs[Math.floor(best.index / 2)];
    return seg ? { seg: seg, point: best.point, object: best.object, index: best.index } : null;
  }

  /** The mesh object under the pointer: { obj, point } - the nearest drawn. */
  function objectHitAt(e) {
    var v = view, rc = rayAt(e);
    var meshes = Object.keys(v.overviewMeshes).map(function (k) { return v.overviewMeshes[k]; })
      .filter(function (m) { return m.visible && m.userData.object; });
    var hit = rc.intersectObjects(meshes, false).filter(drawnAt)[0];
    var out = hit ? { obj: hit.object.userData.object, point: hit.point, distance: hit.distance } : null;
    // A hover over a big piece whose tree (nso_bvh.js) is still building gets
    // nothing from its raycast (that file's hover rule: no walk of a million
    // triangles to repaint an outline). The hover still answers: where the ray
    // enters the piece's box stands in for its surface until the tree is ready -
    // as a drag holds such a piece (pieceWorld.hitOn). A press asks without the
    // hover flag and gets the real surface.
    if (rc.nsoHover) {
      meshes.forEach(function (m) {
        if (treeReady(m.geometry)) return;
        m.updateMatrixWorld(true);
        var p = rc.ray.intersectBox(new THREE.Box3().setFromObject(m), new THREE.Vector3());
        var d = p ? p.distanceTo(rc.ray.origin) : Infinity;
        if (p && (!out || d < out.distance)) out = { obj: m.userData.object, point: p, distance: d, box: true };
      });
    }
    return out;
  }

  /** The default-sized capture box a click at `pt` (view space) would drop, as data. */
  function tempBoxAt(pt) {
    var ang = pieceAngleNear(pt.x + doc.cx, -pt.z + doc.cy);
    var rx = defaultRx != null ? defaultRx : defaultR, ry = defaultRx != null ? defaultRy : defaultR;
    return { point: pt.clone(), rx: rx, ry: ry, h: defaultH, a: ang };
  }

  /**
   * The piece a click on line `sg` takes (a copy): its OBJECT_ID's shown lines - or, in a Compare Pieces pick, the body
   * under the pointer with its supports (its island), not every body that shares its OBJECT_ID, and not the head
   * without the supports NSO's slice prints as objects of their own.
   */
  function pieceOfSeg(sg) {
    var shown = shownMemo();
    if (!shown.byObj.has(sg.obj)) shown.byObj.set(sg.obj, shown.list.filter(function (x) { return x.obj === sg.obj; }));
    var isle = cmpPick && cmpPick.shape === 'piece' ? islandOf(shown, sg) : null;
    return (isle || shown.byObj.get(sg.obj)).slice();
  }

  /**
   * What a click here would take, in the current mode: { items, source, point,
   * label } or null. Items are a slice's segments or a mesh's objects - the one
   * selection every export and pull already reads.
   */
  function targetAt(e) {
    if (!view || !doc || isolated) return null;     // isolated, the selection is all there is (selectedHit)
    var isPath = doc.kind === 'toolpath', t;
    // REGION's box goes where a click is, whatever it catches there: on a sparse
    // spot (no move's midpoint within the default box) the hover still shows
    // the box, holding nothing, and the click still places it.
    if (isPath) {
      var lh = lineHitAt(e);
      if (!lh) return null;
      var sg = lh.seg;
      if (mode === 'select') {
        var tb = tempBoxAt(lh.point);
        t = selectByBox([gcodeBoxOf(tb)]);
        return { items: t, source: 'box', point: lh.point, box: tb, label: 'region', seg: sg };
      }
      return { items: pieceOfSeg(sg), source: 'pick', point: lh.point, label: 'piece', seg: sg };
    }
    var oh = objectHitAt(e);
    if (!oh) return null;
    if (mode === 'select') {
      var tb2 = tempBoxAt(oh.point);
      t = selectByBox([gcodeBoxOf(tb2)]);
      return { items: t, source: 'box', point: oh.point, box: tb2, label: 'region', stand: oh.box ? 'box' : null };
    }
    // stand: 'box' when the piece's box answered for its surface (a big piece, its tree still building)
    return { items: [oh.obj], source: 'pick', point: oh.point, label: 'piece', stand: oh.box ? 'box' : null };
  }

  /**
   * A press here: the selection when it is under the pointer, else what the mode
   * takes. With REGION armed and nothing isolated, a press on the selection is
   * not "the selection": a click inside a box is the box's own (boxOwnsPress,
   * its face), and anywhere else - a piece the boxes hold, outside them; a piece
   * picked before - it places a box like any other click (item 7). Isolated,
   * the selection is the selection in every mode: a click on it makes the view
   * whole again, a drag copies it.
   */
  function selectionTakes() { return isolated || mode !== 'select'; }
  function pressTarget(e) {
    if (!doc) return null;
    if (currentSelection.length && selectionTakes() && selectedHit(e)) {
      return { items: currentSelection, source: selectionSource, selected: true, label: 'selection' };
    }
    return targetAt(e);
  }

  /** Everything the slider's range leaves drawn: one card. */
  function rangeTarget() {
    if (!doc) return null;
    var t = doc.kind === 'toolpath' ? shownSegments() : shownObjects();
    return t.length ? { items: t, source: 'range', label: 'range' } : null;
  }

  function sameItems(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    var set = new Set(b);
    return a.every(function (x) { return set.has(x); });
  }

  // --- hover: an outline of what a click would take ---------------------------

  var HOVER_COLOR = 0xc8d0da;           // REGION's box wire only: the hover outlines no piece (2026-12-17)
  var hoverKey = '';
  var hoverTgt = null;     // what the outline stands for

  function clearHover() {
    hoverKey = '';
    hoverTgt = null;
    if (!view || !view.hoverGroup) return;
    var g = view.hoverGroup;
    for (var i = g.children.length - 1; i >= 0; i--) {
      var c = g.children[i];
      g.remove(c);
      if (c.geometry && !c.userData.sharedGeometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    }
    if (view.renderer && view.renderer.domElement) view.renderer.domElement.style.cursor = '';
    hoverLine(null);
  }

  /** Draw `tgt` as the hover: its lines in the hover colour over the view, or its pieces tinted. */
  function drawHover(tgt) {
    if (!view || !tgt) { clearHover(); return; }
    var key = plateName + '|' + tgt.source + '|' + tgt.items.length + '|' + (tgt.items[0] && (tgt.items[0].id != null ? tgt.items[0].id : tgt.items[0].name)) +
      '|' + (tgt.box ? tgt.box.point.x.toFixed(2) + ',' + tgt.box.point.z.toFixed(2) : '');
    if (key === hoverKey) return;
    clearHover();
    hoverKey = key;
    hoverTgt = tgt;
    var g = view.hoverGroup;
    /* NO OUTLINE ON THE PIECES (the owner, 2026-12-17: "stop highlighting in cyan when I hover ... when you hover and try to
       scroll in, all you see is bold cyan"): the pointer says a click takes something; the pieces stay as they are drawn.
       REGION's box still shows where a click would drop it, as a faint wire. */
    var mat = function () {
      return new THREE.LineBasicMaterial({ color: HOVER_COLOR, depthTest: false, transparent: true, opacity: 0.35 });
    };
    if (tgt.box) {
      // what a click would drop: the box, as a wire
      var b = tgt.box;
      var wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), mat());
      wire.position.copy(b.point);
      wire.rotation.set(0, b.a || 0, 0);
      wire.scale.set(b.rx * 2, b.h * 2, b.ry * 2);
      wire.renderOrder = 8;
      g.add(wire);
    }
    if (view.renderer.domElement) view.renderer.domElement.style.cursor = 'pointer';
  }

  // One hover per HOVER_EVERY ms at most - and the LAST move always gets one. A
  // move inside the window is kept as the one pending (a newer move replaces
  // it), and ONE timer runs it when the window is up; a timer that finds the
  // window not yet up waits out the rest instead of letting go of the move.
  // (Each such move used to arm a timer of its own, and a stale one that fired
  // within 40 ms of a hover took the newest move and dropped it: the pointer
  // came to rest on a piece with no outline at all, in whichever mode lost the
  // race on that machine. gscope:select drives that exact sequence on a fake
  // clock.) The clock is performance.now(), which does not jump as the wall
  // clock can, and a last hover stamped AHEAD of it (a clock swapped or set
  // back) waits for nothing - it can never hold the hover off.
  var hoverPending = null, hoverAt = -Infinity, hoverTimer = null, HOVER_EVERY = 40;
  function hoverWait() {
    var since = performance.now() - hoverAt;
    return since < 0 || since >= HOVER_EVERY ? 0 : HOVER_EVERY - since;
  }
  function onHoverMove(e) {
    if (!view || !isOpen() || pull || e.buttons || view.dragState) { hoverPending = null; if (e.buttons) clearHover(); return; }
    if (e.target !== view.renderer.domElement) {
      hoverPending = null;            // off the canvas: a move made on it is not answered late
      // the range card outlines what it would take; moving over it is not leaving it
      if (hoverKey && !(e.target.closest && e.target.closest('#ms-zr-card'))) clearHover();
      return;
    }
    hoverPending = e;
    var wait = hoverWait();
    if (!wait) flushHover();
    else if (!hoverTimer) hoverTimer = setTimeout(flushHover, Math.ceil(wait));
  }
  function flushHover() {
    hoverTimer = null;
    if (!hoverPending) return;
    var wait = hoverWait();
    if (wait) { hoverTimer = setTimeout(flushHover, Math.ceil(wait)); return; }
    var e = hoverPending; hoverPending = null;
    hoverAt = performance.now();
    hoverNow(e);
  }
  function hoverNow(e) {
    if (!view || !doc || !isOpen() || pull) return;
    if (cmpPick && cmpPick.shape === 'lasso') { clearHover(); return; }       // the loop is being drawn, not a piece clicked
    var tgt = null, own = false, seg = null;
    // a hover over a big plate 2 piece whose tree (nso_bvh.js) is not built yet outlines nothing until it is,
    // rather than walk every triangle - the main viewport's hover does the same
    view.raycaster.nsoHover = true;
    try {
      // a box's dot or (REGION armed) the box itself: a press there is the box's, so
      // nothing new is outlined - what a click inside it isolates is the selection, lit already
      own = boxOwnsPress(e);
      if (!own && currentSelection.length && selectionTakes() && selectedHit(e)) {
        if (doc.kind === 'toolpath') { var lh = lineHitAt(e); seg = lh && lh.seg; }
      } else if (!own) {
        tgt = targetAt(e);
        seg = tgt && tgt.seg;
      }
    } catch (err) { tgt = null; }
    finally { view.raycaster.nsoHover = false; }
    if (own || !tgt) clearHover(); else drawHover(tgt);
    if (own) view.renderer.domElement.style.cursor = own === 'dot' ? 'grab' : 'pointer';
    hoverLine(seg);
  }

  /** A piece dragged onto the active plate (one that moves when dragged) under the pointer, or null. */
  function takePieceAt(e) {
    if (!doc || doc.kind !== 'mesh' || boxOwnsPress(e)) return null;
    var oh = objectHitAt(e);
    return oh && oh.obj.take ? oh.obj : null;
  }

  // --- carrying a thing across the floor, for app-grab-drop.js ---------------------
  //
  // Two worlds, one floor. PIECE WORLD: a piece on the active plate, grabbed -
  // it moves on its bed, onto another piece (seated), into the air, and carried
  // over the OTHER plate's bed and let go it is COPIED there (it stays where it
  // was). GHOST WORLD: a pull's copy (makeGhost), carried from the plate it was
  // pressed on - its home - over to the other plate, which is active for the
  // drag; let go there it lands (setDownOn), let go back over home nothing is
  // copied. In both, whatever is carried slides on WHICHEVER BED is under the
  // pointer - the active plate's or the other one - so it is under the pointer
  // every frame of the way and lands exactly where it was let go.

  function takeMesh(o) { return view && view.overviewMeshes[o.name]; }
  function takeBox(o) { var m = takeMesh(o); m.updateMatrixWorld(true); return new THREE.Box3().setFromObject(m); }

  var BED_PLANE = null;
  var carriedOver = null;        // what the last under() found: { kind: 'plate' | 'piece' | 'air', plate }

  /** Is this ray's meeting with the floor plane on plate `name`'s floor (its label strip too)? */
  function onFloorOf(name, rc) {
    var bp = new THREE.Vector3(), half = plateSide / 2;
    if (!rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), bp)) return null;
    if (bp.distanceTo(rc.ray.origin) > view.camera.far) return null;
    var x = bp.x - plateOffset(name);
    return (Math.abs(x) <= half && bp.z >= -half && bp.z <= half + 14) ? bp : null;
  }

  /** Where this ray meets plate `name`'s bed (its square), in the active plate's frame, or null. */
  function bedOf(name, rc) {
    if (!BED_PLANE) BED_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    var bp = new THREE.Vector3(), half = plateSide / 2;
    if (!rc.ray.intersectPlane(BED_PLANE, bp) || bp.distanceTo(rc.ray.origin) > view.camera.far) return null;
    return (Math.abs(bp.x - plateOffset(name)) <= half && Math.abs(bp.z) <= half) ? bp : null;
  }

  /**
   * What is under the pointer for a carried thing: a piece of the active plate
   * (not `self`) to seat onto, either plate's bed to slide on, or the air.
   */
  function underCarry(ev, self) {
    var rc = pieceWorld.ray(ev);
    var meshes = Object.keys(view.overviewMeshes).map(function (k) { return view.overviewMeshes[k]; })
      .filter(function (m) { return m.visible && m.userData.object && m.userData.object !== self; });
    var hit = rc.intersectObjects(meshes, false).filter(function (h) { return h.face && drawnAt(h); })[0];
    var bed = null, which = null;
    [plateName, otherPlate()].some(function (n) {
      var bp = bedOf(n, rc);
      if (bp) { bed = { point: bp, distance: bp.distanceTo(rc.ray.origin) }; which = n; }
      return !!bp;
    });
    if (hit && (!bed || hit.distance <= bed.distance)) {
      carriedOver = { kind: 'piece', plate: plateName };
      var n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
      return { kind: 'piece', placed: hit.object.userData.object, point: hit.point.clone(), normal: n };
    }
    if (bed) { carriedOver = { kind: 'plate', plate: which }; return { kind: 'plate', point: bed.point, plate: which }; }
    carriedOver = { kind: 'air', plate: onFloorOf(otherPlate(), rc) ? otherPlate() : plateName };
    return { kind: 'air' };
  }

  /** The carried mesh slid on the bed under the pointer: its bottom on y = 0, held where it was grabbed. */
  function slideOnBed(m, G, u) {
    m.position.set(u.point.x + G.grabOff.x, 0, u.point.z + G.grabOff.z);
    m.updateMatrixWorld(true);
    m.position.y -= new THREE.Box3().setFromObject(m).min.y;
    m.updateMatrixWorld(true);
    return true;
  }

  /** Lowest point of the carried mesh on the bed: raised if it would be under it. */
  function placeAbove(m, pos) {
    m.position.copy(pos);
    m.updateMatrixWorld(true);
    var lo = new THREE.Box3().setFromObject(m).min.y;
    if (lo < 0) { m.position.y -= lo; m.updateMatrixWorld(true); }
  }

  var pieceWorld = {
    name: 'piece',
    ray: function (ev) {
      var q = ndc(ev);
      view.raycaster.setFromCamera(new THREE.Vector2(q[0], q[1]), view.camera);
      return view.raycaster;
    },
    camera: function () { return view.camera; },
    under: underCarry,
    meshOf: takeMesh,
    boxOf: takeBox,
    posOf: function (o) { return takeMesh(o).position.clone(); },
    hitOn: function (o, rc) {
      var m = takeMesh(o);
      m.updateMatrixWorld(true);
      // where the grab holds it. A big piece with no tree yet (a piece just set
      // down: 2.4M triangles for a 200,000-move slice) is held where the ray
      // enters its box - a walk of every triangle was 0.3 s before it could move
      if (!treeReady(m.geometry)) {
        var pt = rc.ray.intersectBox(takeBox(o), new THREE.Vector3());
        return pt ? { point: pt, distance: pt.distanceTo(rc.ray.origin), object: m } : undefined;
      }
      return rc.intersectObject(m, false)[0];
    },
    keyOf: function (o) { return o.name; },
    nameOf: function (o) { return '"' + (o && o.name || 'piece') + '"'; },
    isSupport: function () { return false; },
    snapshot: function (o) { return { pos: takeMesh(o).position.clone() }; },
    restore: function (G) { var m = takeMesh(G.p); if (m) { m.position.copy(G.from.pos); m.updateMatrixWorld(true); } },
    placeAt: function (o, pos) { placeAbove(takeMesh(o), pos); },
    onPlate: function (G, ev, u) { return slideOnBed(takeMesh(G.p), G, u); },
    endPlate: function (G) {
      if (carriedOver && carriedOver.plate !== plateName) return copyAcross(G);
      var h = takeCommit(G);
      say(pieceWorld.nameOf(G.p) + ' set down on ' + plateTitle(plateName).toLowerCase() + '.');
      return { handled: true, mode: 'plate', liftY: h };
    },
    endAir: function (G) {
      var h = takeCommit(G);
      say(pieceWorld.nameOf(G.p) + ' left in the air, ' + h.toFixed(2) + ' mm over ' + plateTitle(plateName).toLowerCase() +
          '\'s bed - it stays there; grab it again to move it.');
      return { handled: true, mode: 'air', liftY: h };
    },
    seat: function (G, T, pt) { return takeSeat(G, T, pt); },
    onCancel: function () {},
    scene: function () { return view.scene; },
    attach: function (sc, lyr) { sc.add(lyr); }
  };

  /**
   * A piece of the active plate let go over the OTHER plate's bed: a copy of it
   * set down there, where it was let go, and that plate active; the piece itself
   * is back where it was. Refused (a mesh onto a slice): it is back, nothing copied.
   */
  function copyAcross(G) {
    var o = G.p, m = takeMesh(o), home = plateName, other = otherPlate();
    var at = soupAnchor(o.positions);
    var disp = m.position.clone().sub(m.userData.base || new THREE.Vector3());
    var off = plateOffset(other);
    // the anchor where it stands now, in the other plate's frame
    var pos = new THREE.Vector3(at.x - doc.cx + disp.x - off, at.z + disp.y, -(at.y - doc.cy) + disp.z);
    pieceWorld.restore(G);
    var g = { name: o.name, spec: { name: o.name, from: o.take ? o.take.from : doc.name, positions: o.positions, moves: o.moves },
              at: at, geo: null, mesh: null, beads: false };
    showPlate(other);
    var landed = setDownOn(g, pos, null);
    if (!landed) { showPlate(home); return { handled: true, mode: 'cancel', reason: 'refused' }; }
    if (!Array.isArray(landed)) {          // (a slice joined says so itself)
      say(pieceWorld.nameOf(o) + ' copied onto ' + plateTitle(other).toLowerCase() + ', where it was let go; it is still on ' +
          plateTitle(home).toLowerCase() + ' too.');
    }
    return { handled: true, mode: 'plate', copied: true };
  }

  /** The ghost's world: GHOST WORLD above. The other plate is active for the drag; `pull.home` is where it came from. */
  var ghostWorld = {
    name: 'ghost',
    ray: pieceWorld.ray,
    camera: pieceWorld.camera,
    under: function (ev) { return underCarry(ev, null); },
    meshOf: function (g) { return g.mesh; },
    // the ghost's box - or, for the seat's outline, the box of the piece it is over
    boxOf: function (q) {
      if (!q || !q.ghost) return takeBox(q);
      q.mesh.updateMatrixWorld(true);
      return new THREE.Box3().setFromObject(q.mesh);
    },
    posOf: function (g) { return g.mesh.position.clone(); },
    // the copy has no tree yet: it is held where the ray enters its box
    hitOn: function (g, rc) {
      var pt = rc.ray.intersectBox(ghostWorld.boxOf(g), new THREE.Vector3());
      return pt ? { point: pt, distance: pt.distanceTo(rc.ray.origin), object: g.mesh } : undefined;
    },
    keyOf: function (q) { return q && q.ghost ? 'ghost:' + q.name : q.name; },
    nameOf: function (g) { return '"' + (g && g.name || 'piece') + '"'; },
    isSupport: function () { return false; },
    snapshot: function (g) { return { pos: g.mesh.position.clone() }; },
    restore: function (G) { if (G.p.mesh) { G.p.mesh.position.copy(G.from.pos); G.p.mesh.updateMatrixWorld(true); } },
    placeAt: function (g, pos) { placeAbove(g.mesh, pos); },
    onPlate: function (G, ev, u) { return slideOnBed(G.p.mesh, G, u); },
    endPlate: function (G) {
      if (carriedOver && pull && carriedOver.plate === pull.home) return ghostHome(G.p);
      return ghostLand(G.p, G.p.mesh.position.clone(), null, 'plate');
    },
    endAir: function (G) { return ghostLand(G.p, G.p.mesh.position.clone(), null, 'air'); },
    seat: function (G, T, pt) { return ghostSeat(G, T, pt); },
    onCancel: function (G) {
      // Escape: nothing kept, the plate it came from active again
      var home = pull ? pull.home : otherPlate();
      dropGhost(G.p, false);
      if (pull) pull.cancelled = true;
      showPlate(home);
      if (view) { view.controls.enabled = true; view.mouseDownPos = null; }
    },
    scene: pieceWorld.scene,
    attach: pieceWorld.attach
  };

  /** Let go over the plate it came from: nothing copied, that plate active again. */
  function ghostHome(g) {
    var home = pull ? pull.home : otherPlate();
    dropGhost(g, false);
    showPlate(home);
    say('Let go over ' + plateTitle(home).toLowerCase() + ' - nothing copied. Drag it over ' +
        plateTitle(otherPlate()).toLowerCase() + ' to copy it there.');
    return { handled: true, mode: 'cancel', reason: 'over home' };
  }

  /** The ghost set down on the active plate at `pos` (or seated: `placed`); refused, it is as if let go over home. */
  function ghostLand(g, pos, placed, how) {
    var me = plateTitle(plateName).toLowerCase();
    var landed = setDownOn(g, pos, placed);
    if (!landed) {
      var home = pull ? pull.home : otherPlate();
      dropGhost(g, false);
      showPlate(home);
      return { handled: true, mode: 'cancel', reason: 'refused' };
    }
    if (!Array.isArray(landed)) {
      var h = Math.max(0, landed.bounds.minZ);
      if (how === 'air' && h > 1e-3) say('"' + landed.name + '" left in the air, ' + h.toFixed(2) + ' mm over ' + me + '\'s bed - grab it to move it.');
      else if (how !== 'seat') say('"' + landed.name + '" set down on ' + me + '.');
    }
    return { handled: true, mode: how };
  }

  /** The ghost dropped onto a piece of the active plate: seated as a piece is (takeSeat), then set down. */
  function ghostSeat(G, T, pt) {
    var g = G.p, S = window.NSO_SeatSurface, nm = ghostWorld.nameOf;
    var fail = function (msg, reason) { say(msg, true); ghostHome(g); return { handled: true, mode: 'piece', ok: false, reason: reason }; };
    if (!S) return fail('Dropping onto a piece needs nso_seat_surface.js - nothing copied.', 'no seat');
    var gap = typeof readSeatGapInput === 'function' ? readSeatGapInput() : NaN;
    if (!isFinite(gap)) return fail('Seat gap slider is missing or out of range - nothing copied', 'no gap');
    // the copy as it stands now (restored to where the drag began), Z-up in the active plate's frame
    var p0 = g.mesh.position, sp = g.spec.positions;
    var d = [p0.x + doc.cx - g.at.x, -p0.z + doc.cy - g.at.y, p0.y - g.at.z];
    var soup = shiftedPositions(sp, d[0], d[1], d[2]);
    var lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < soup.length; i += 3) for (var a = 0; a < 3; a++) {
      if (soup[i + a] < lo[a]) lo[a] = soup[i + a];
      if (soup[i + a] > hi[a]) hi[a] = soup[i + a];
    }
    var plan = S.plan(T.positions, { soup: soup, box: { min: lo, max: hi }, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
                      { point: [pt.x + doc.cx, -pt.z + doc.cy, pt.y], gap: gap });
    if (!plan.ok) return fail('Drop refused - nothing copied (' + plan.reason + ')', plan.reason);
    var placed = S.transformSoup(soup, plan.matrix);
    var zlo = Infinity;
    for (var k = 2; k < placed.length; k += 3) if (placed[k] < zlo) zlo = placed[k];
    if (zlo < -1e-4) return fail('Drop refused - that pose would put ' + nm(g) + ' ' + (-zlo).toFixed(2) + ' mm below the plate. Aim at a face that does not look down.', 'below the plate');
    var turned = plan.rotationDeg > 1e-3, mx = plan.matrix;
    var r = turned ? ghostLand(g, null, new Float32Array(placed), 'seat')
                   : ghostLand(g, new THREE.Vector3(p0.x + mx[12], p0.y + mx[14], p0.z - mx[13]), null, 'seat');
    if (r.mode === 'cancel') return Object.assign(r, { mode: 'piece', ok: false });
    var cl = isFinite(plan.clearance) ? plan.clearance.toFixed(3) : '-';
    say('Dropped onto ' + nm(T) + ': seated (clearance ' + cl + ' mm' + (turned ? ', ' + nm(g) + ' turned ' + plan.rotationDeg.toFixed(1) + ' degrees' : ', no turn needed') + ').');
    return { handled: true, mode: 'piece', ok: true, onto: T.name, seat: plan };
  }

  /** False only for a big geometry nso_bvh.js has no tree for yet (a pick on it would walk every triangle). */
  function treeReady(geo) {
    var B = window.NSO_BVH, pos = geo && geo.attributes.position;
    return !B || !B.peek || !pos || !B.isBig(geo) || !!B.peek(pos.array);
  }

  /** A big piece just set down: its tree built now, off the main thread, not at the next press on it. */
  function treeSoon(o) {
    var m = takeMesh(o), B = window.NSO_BVH;
    if (m && B && B.ensureGeometry && !treeReady(m.geometry)) setTimeout(function () { B.ensureGeometry(m.geometry); }, 0);
  }

  /** The carried piece let go: its offset baked into its triangles and beads, selected, drawn. Returns its height over the bed. */
  function takeCommit(G) {
    var o = G.p, m = takeMesh(o);
    var d = m.position.clone().sub(m.userData.base || new THREE.Vector3());
    bakePiece(o, d.x, -d.z, d.y);
    var h = Math.max(0, o.bounds.minZ);
    pieceRefresh();
    setSelection([o], 'pick');
    treeSoon(o);
    return h;
  }

  /** A drop onto another piece of the plate: NSO_SeatSurface's plan, the one Seat here and a main-plate drop use. */
  function takeSeat(G, T, pt) {
    var o = G.p, nm = pieceWorld.nameOf;
    var S = window.NSO_SeatSurface;
    var fin = function (ok, reason, extra) {
      takeCommit(G);
      return Object.assign({ handled: true, mode: 'piece', ok: ok, onto: T.name, reason: reason }, extra || {});
    };
    if (!S) { say('Dropping onto a piece needs nso_seat_surface.js - ' + nm(o) + ' is back where it was.', true); return fin(false, 'no seat'); }
    var gap = typeof readSeatGapInput === 'function' ? readSeatGapInput() : NaN;
    if (!isFinite(gap)) { say('Seat gap slider is missing or out of range - nothing seated', true); return fin(false, 'no gap'); }
    var lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < o.positions.length; i += 3) for (var a = 0; a < 3; a++) {
      if (o.positions[i + a] < lo[a]) lo[a] = o.positions[i + a];
      if (o.positions[i + a] > hi[a]) hi[a] = o.positions[i + a];
    }
    // the point under the pointer, in the plate's Z-up frame
    var plan = S.plan(T.positions, { soup: o.positions, box: { min: lo, max: hi },
                                     matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
                      { point: [pt.x + doc.cx, -pt.z + doc.cy, pt.y], gap: gap });
    if (!plan.ok) { say('Drop refused - ' + nm(o) + ' is where it was (' + plan.reason + ')', true); return fin(false, plan.reason, { seat: plan }); }
    var placed = S.transformSoup(o.positions, plan.matrix);
    var zlo = Infinity;
    for (var k = 2; k < placed.length; k += 3) if (placed[k] < zlo) zlo = placed[k];
    if (zlo < -1e-4) {
      var why = 'that pose would put ' + nm(o) + ' ' + (-zlo).toFixed(2) + ' mm below the plate';
      say('Drop refused - ' + nm(o) + ' is where it was (' + why + '). Aim at a face that does not look down.', true);
      return fin(false, 'below the plate', { seat: plan });
    }
    var turned = plan.rotationDeg > 1e-3;
    if (turned) {
      // a turned bead is no longer a flat move: the piece stays a mesh
      o.positions = new Float32Array(placed);
      o.moves = null;
      o.turned = true;
      prepObject(o);
    } else {
      var mx = plan.matrix;
      bakePiece(o, mx[12], mx[13], mx[14]);
    }
    var cl = isFinite(plan.clearance) ? plan.clearance.toFixed(3) : '-';
    say('Dropped onto ' + nm(T) + ': seated (clearance ' + cl + ' mm' + (turned ? ', ' + nm(o) + ' turned ' + plan.rotationDeg.toFixed(1) + ' degrees' : ', no turn needed') + ').');
    takeCommit(G);
    return { handled: true, mode: 'piece', ok: true, onto: T.name, seat: plan };
  }

  // --- the gesture ---------------------------------------------------------------
  //
  // One press, decided by what follows it - the same on either plate:
  //   it travels past the slop  -> a piece dragged onto this plate MOVES (and let
  //                                go over the other plate, is copied there);
  //                                anything else is PULLED: a copy of it, the
  //                                ghost, carried over to the other plate
  //   it is let go in place     -> CLICK: the thing is isolated; its click again un-isolates
  //   it was on bare floor      -> never taken: OrbitControls has it
  //   it was on the OTHER plate -> never taken either (a drag there orbits); let go
  //                                in place, it makes that plate the active one

  /** Taking the press from the orbit. A click still reaches the click hooks and the click below. */
  function claimPress(e) {
    view.mouseDownPos = [e.clientX, e.clientY];
    view.hookTook = false;
    // A finger is not taken from the orbit: a second one down is a pinch, and a drag is the
    // touch orbit. A tap still clicks (below); the drag is the mouse's and the pen's.
    if (e.pointerType === 'touch') return;
    e.stopImmediatePropagation();
    view.controls.enabled = false;
  }

  /**
   * Which plate that is not the active one the pointer is on - its floor, its
   * label, or anything drawn on it - or null. `floorOnly` skips what is drawn
   * (hover asks often, and a floor test is one plane).
   */
  function otherPlateAt(e, floorOnly) {
    if (!view) return null;
    var rc = rayAt(e), others = livePlates().filter(function (n) { return n !== plateName; }), i, o;
    for (i = 0; i < others.length; i++) if (onFloorOf(others[i], rc)) return others[i];
    if (floorOnly) return null;
    for (i = 0; i < others.length; i++) {
      o = others[i];
      var gs = plateGroups(o).filter(function (g) { return g.visible; });
      if (rc.intersectObjects(gs, true).some(drawnAt)) return o;
    }
    return null;
  }

  /** A press that the active plate does not take: on the other plate, it is noted for the click. */
  function notePlatePress(e) {
    var o = otherPlateAt(e);
    if (o) view.platePress = { x: e.clientX, y: e.clientY, name: o };
  }

  function onPressCapture(e) {
    var v = view;
    hoverPending = null;                                    // the press picks for itself (pressTarget); a move still waiting is not drawn after it
    if (pull && pull.touch) pull.cancelled = true;          // a second finger: the pinch's, not a click's
    if (v) { v.platePress = null; v.regionPress = null; }
    if (!v || e.button !== 0 || pull) return;
    if (!doc) { notePlatePress(e); return; }
    if (leditPickPress(e)) return;
    if (stPress(e)) return;
    if (xePress(e)) return;
    if (cmpPick && cmpPick.shape === 'lasso' && lassoBegin(e)) return;     // Compare, Lasso: this press draws the loop
    var own = boxOwnsPress(e);
    if (own) {                                     // the box's dots and face: the older handler has them
      // ...and a click inside the box (no travel, not on a dot) toggles the isolation of what it holds
      v.boxPress = { x: e.clientX, y: e.clientY, dot: own === 'dot' };
      return;
    }
    v.boxPress = null;
    var tgt = pressTarget(e);
    if (!tgt) { notePlatePress(e); return; }    // bare floor: orbit (the other plate: a click there activates it)
    // REGION where its box would hold nothing: the press is not taken - a drag
    // orbits, as on bare floor - and a click there still places the box
    if (tgt.source === 'box' && !tgt.items.length && !tgt.selected) { v.regionPress = { x: e.clientX, y: e.clientY, tgt: tgt }; return; }
    // Compare, Pieces: a click picks the piece, nothing else. It is not a copy to carry (a hand that moves three pixels on the
    // trackpad would have started one, switched plates and picked nothing), and a drag is the orbit's, as on bare floor.
    if (cmpPick && cmpPick.shape === 'piece' && tgt.source === 'pick') { v.hookTook = false; v.regionPress = { x: e.clientX, y: e.clientY, tgt: tgt, slop: PICK_CLICK_SLOP_PX }; return; }
    // PREVIEW MODE (the owner, 2026-12-19: a piece moved by accident while previewing): it is a look at the slice, not a
    // workbench - a press on a piece is not taken; a drag orbits, as on bare floor, and a click still isolates
    if (previewMode) { v.hookTook = false; v.regionPress = { x: e.clientX, y: e.clientY, tgt: tgt }; return; }
    // a piece dragged here, nothing isolated, by the mouse: it is grabbed - it moves
    var o = !isolated && e.pointerType !== 'touch' ? takePieceAt(e) : null;
    if (o && window.nsoGrab && window.nsoGrab.begin(o, null, e, pieceWorld)) {
      var tg = (selectionTakes() && currentSelection.length === 1 && currentSelection[0] === o && selectedHit(e))
        ? { items: currentSelection, source: selectionSource, selected: true } : tgt;
      claimPress(e);
      pull = { kind: 'move', piece: o, tgt: tg, home: plateName, x0: e.clientX, y0: e.clientY, live: false, cancelled: false };
      return;
    }
    claimPress(e);
    pull = { kind: 'new', tgt: tgt, home: plateName, x0: e.clientX, y0: e.clientY, live: false, cancelled: false, touch: e.pointerType === 'touch' };
  }

  /** A press that began on a DOM card (the range grip): the target is given. */
  function pressCard(ev, tgtFn) {
    if (ev.button !== 0 || pull || !doc) return;
    var tgt = tgtFn();
    if (!tgt) return;
    pull = { kind: 'new', tgt: tgt, home: plateName, x0: ev.clientX, y0: ev.clientY, live: false, cancelled: false, dom: true };
  }

  /**
   * The slop is crossed: the plate it was pressed on stays as it is, the other
   * plate becomes the active one (the camera moves with the plates, so nothing
   * on screen jumps), and the copy - the ghost - is in hand under the pointer,
   * still over its home plate until it is carried across.
   */
  function startPull(e) {
    var spec = pullSpec(pull.tgt);
    if (!spec) { pull.cancelled = true; view.controls.enabled = true; return false; }
    clearHover();
    showPlate(otherPlate());
    var g = makeGhost(spec);
    var rc = pieceWorld.ray(e), bp = new THREE.Vector3();
    var onBed = rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), bp) && bp.distanceTo(rc.ray.origin) <= view.camera.far;
    g.mesh.position.set(onBed ? bp.x : 0, 0, onBed ? bp.z : 0);
    g.mesh.updateMatrixWorld(true);
    if (!window.nsoGrab || !window.nsoGrab.begin(g, null, e, ghostWorld, { live: true })) {
      dropGhost(g, false);
      showPlate(pull.home);
      pull.cancelled = true; view.controls.enabled = true;
      return false;
    }
    pull.live = true; pull.piece = g;
    say('Copying "' + g.name + '" - carry it over ' + plateTitle(plateName).toLowerCase() + ' and let go there. Esc cancels.');
    return true;
  }

  function onPullMove(e) {
    if (!pull || pull.cancelled) return;
    // a finger that travels is the orbit's: the press was never taken from it
    if (pull.touch) { if (Math.hypot(e.clientX - pull.x0, e.clientY - pull.y0) >= pullSlop()) pull.cancelled = true; return; }
    if (pull.kind === 'new' && !pull.live) {
      if (Math.hypot(e.clientX - pull.x0, e.clientY - pull.y0) < pullSlop()) return;
      if (!startPull(e)) return;
    }
    if (window.nsoGrab && window.nsoGrab.active()) {
      window.nsoGrab.move(e);
      if (pull) pull.live = pull.live || window.nsoGrab.live();
      // which plate it would be let go over, said once each time it changes
      var c = carriedOver || { kind: 'air', plate: plateName };
      var over = c.kind === 'air' ? 'air' : c.plate === plateName ? 'active' : 'other';
      if (pull && over !== pull.over) {
        var nm = '"' + ((pull.piece && pull.piece.name) || 'piece') + '"';
        var oth = plateTitle(otherPlate()).toLowerCase(), me = plateTitle(plateName).toLowerCase();
        if (pull.kind === 'new' && over === 'other') say('Over ' + oth + ', where it came from - let go here and nothing is copied. Carry it over ' + me + '.');
        else if (pull.kind === 'move' && over === 'other') say('Over ' + oth + ' - let go to copy ' + nm + ' there; it stays on ' + me + ' too.');
        else if (over === 'air' && pull.over === 'other') say('Over nothing - let go to leave ' + nm + ' in the air where it is. Esc puts it back.');
        pull.over = over;
      }
    }
  }

  function onPullUp(e) {
    if (!pull) {
      var pp = view && view.platePress;
      if (pp) {
        view.platePress = null;
        if (e && !view.hookTook && Math.hypot(e.clientX - pp.x, e.clientY - pp.y) < pullSlop() && isOpen()) { activatePlate(pp.name); return; }
      }
      var rp = view && view.regionPress;
      if (rp) {
        view.regionPress = null;
        if (e && !view.hookTook && Math.hypot(e.clientX - rp.x, e.clientY - rp.y) < (rp.slop || pullSlop()) && isOpen() && doc) { clickTarget(rp.tgt, e); return; }
      }
      var bp = view && view.boxPress;
      // a click inside a box (no travel): what the boxes hold, isolated - or whole
      // again; a dot is a handle: pressed and let go, it isolates nothing (item 8)
      if (bp && !bp.dot && e && Math.hypot(e.clientX - bp.x, e.clientY - bp.y) < pullSlop()) {
        if (isolated) unIsolate(); else isolateBoxes();
      }
      if (view) view.boxPress = null;
      return;
    }
    var P = pull, r = null;
    // Whatever the drop does - and it reaches far: a seat, a slice joined, a
    // plate redrawn - the press is over when it returns or throws. A throw
    // that left `pull` set used to lock G-scope: no click, hover or pull
    // was ever taken again, and the orbit stayed off.
    try {
      r = !P.cancelled && window.nsoGrab && window.nsoGrab.active() ? window.nsoGrab.end() : null;
    } catch (err) {
      console.error('[g-scope] let go', err);
      P.cancelled = true;
      // the grab is put back too - else app-grab-drop.js keeps it, takes the next
      // Escape for itself and replays the failed drop on the next click
      try { if (window.nsoGrab && window.nsoGrab.active()) window.nsoGrab.cancel(); }
      catch (err2) { console.error('[g-scope] put back', err2); }
      say('That drop failed - see the console. Nothing was copied; G-scope is ready for the next press.', true);
    } finally {
      pull = null;
      carriedOver = null;
      if (view) view.controls.enabled = true;
    }
    if (P.cancelled) return;
    if (P.live || (r && r.handled)) { if (view) view.mouseDownPos = null; return; }
    if (P.dom) return;                                      // the card's own click does it
    if (view && view.hookTook) { view.hookTook = false; return; }
    // a press that never travelled is a click
    if (P.tgt && Math.hypot(e.clientX - P.x0, e.clientY - P.y0) < pullSlop()) clickTarget(P.tgt, e);
    if (view) view.mouseDownPos = null;
  }

  /**
   * A click on a target. On the selection: isolated, it is whole again; else it
   * is isolated. REGION armed (item 7): the click PLACES a box where it is, and
   * does nothing else - the box's dots size it, and a click inside it (or
   * Isolate) isolates what it holds. On anything else: it becomes the
   * selection and is isolated.
   */
  function clickTarget(tgt, e) {
    if (!tgt || !doc) return;
    if (gapOn && e && gapClick(e)) return;          // the gap ruler: a click picks a line, nothing is selected or isolated
    if (tgt.selected) { if (isolated) unIsolate(); else isolate(); return; }
    if (tgt.source === 'box') {
      // the box a click places, where it was placed
      var hp0 = tgt.point;
      var ang = pieceAngleNear(hp0.x + doc.cx, -hp0.z + doc.cy);
      if (defaultRx != null) addBall(hp0.clone(), defaultRx, defaultH, defaultRy, ang);
      else addBall(hp0.clone(), defaultR, defaultH, undefined, ang);
      selectionSource = 'box';
      computeSelectionInfo();
      syncExportRow();
      return;
    }
    if (tgt.source === 'line' && tgt.seg) {
      pickLine(tgt.seg, false);
    } else {
      removeAllBalls();
      setSelection(tgt.items, tgt.source);
    }
    isolate();
  }

  /**
   * Isolate (the REGION row) and a click inside a box: what the boxes hold, taken
   * again from the boxes - a piece moved or dropped since may have been
   * selected - and isolated. False with no box.
   */
  function isolateBoxes() {
    if (isolated || !balls.length) return false;
    selectionSource = 'box';
    computeSelectionInfo();
    return isolate();
  }

  /** Escape on a box not isolated: the last one placed goes (item 7). True if one did. */
  function removeLastBox() {
    if (isolated || !balls.length || !view) return false;
    var b = balls.pop();
    boxParts(b).forEach(function (o) { view.scene.remove(o); disposeTree(o); });
    selectionSource = 'box';
    computeSelectionInfo();
    syncExportRow();
    return true;
  }

  /** A click on the other plate: it is the active one now - its Features, slider, cards and Export. */
  function activatePlate(name) {
    if (showPlate(name) !== name) return false;
    say(plateTitle(name) + ' is active - the Features list, the slider, every card and Export act on it.');
    return true;
  }

  /** Whole again: what was isolated stays selected. */
  function unIsolate() {
    if (!isolated) return false;
    back();
    return true;
  }

  function rangeCardClick() {
    if (!doc) return;
    var t = rangeTarget();
    if (!t) return;
    t.selected = isolated && selectionSource === 'range' && sameItems(t.items, currentSelection);
    clickTarget(t);
  }
  function rangeCardPress(ev) { pressCard(ev, rangeTarget); }

  function cancelPull() {
    if (!pull) return;
    // a cancel that throws must not stop what asked for it (close() starts here)
    try { if (window.nsoGrab && window.nsoGrab.active()) window.nsoGrab.cancel(); }
    catch (err) { console.error('[g-scope] cancel', err); }
    if (pull) pull.cancelled = true;
  }

  function onPullKey(e) {
    // Compare, Pieces / Lasso: Escape leaves the pick
    if (e.key === 'Escape' && xe.open && xe.sel.length && !pull && !(e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName))) { xe.sel = []; xeSync(); e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'Escape' && leditPicking) { leditSetPicking(false); e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'Escape' && (st.open || st.armed)) { if (st.open) stClose(); else stArm(false); e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'Escape' && cmpPick && !pull) { comparePickCancel(); e.preventDefault(); e.stopPropagation(); return; }
    if (e.key !== 'Escape' || !pull || pull.live || pull.cancelled) return;
    // pressed but not yet pulled: Escape lets go of it
    pull.cancelled = true;
    if (window.nsoGrab && window.nsoGrab.active()) window.nsoGrab.cancel();
    if (view) view.controls.enabled = true;
    e.preventDefault();
    e.stopPropagation();
  }

  function buildWorld() {
    if (view) return view;
    var host = $('ms-viewport');
    if (!host || typeof THREE === 'undefined') return null;

    var scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d0f13);

    var w = host.clientWidth || 800, h = host.clientHeight || 600;
    var camera = new THREE.PerspectiveCamera(50, w / h, 0.01, 4000);
    camera.position.set(60, 60, 60);

    var renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(w, h);
    renderer.setPixelRatio(window.devicePixelRatio);
    host.appendChild(renderer.domElement);

    var controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 10, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    // The plate's mapping: left orbits, middle zooms, right-drag pans in
    // screen space (the part follows the pointer at any orbit angle).
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls.screenSpacePanning = true;

    var ambient = new THREE.AmbientLight(0xffffff, 1.0);
    scene.add(ambient);
    // The reference tool adds this only on Isolate, so its detail cylinders
    // "actually read as 3D". A mesh document needs it from the first frame or
    // it renders as a flat silhouette, so it is added once, up front.
    var dl = new THREE.DirectionalLight(0xffffff, 0.8);
    dl.position.set(1, 1, 1);
    scene.add(dl);

    // The two plates' floors (their grids, outlines and labels) are placePlates()'s,
    // on the "bed" plane (three.js XZ plane, y=0).

    var overviewGroup = new THREE.Group();
    scene.add(overviewGroup);
    var detailGroup = new THREE.Group();
    detailGroup.visible = false;
    scene.add(detailGroup);
    // The current selection, drawn over the overview so a picked line or a
    // caught region can be seen before anything is isolated or exported.
    var highlightGroup = new THREE.Group();
    scene.add(highlightGroup);
    // What a click would take, outlined under the pointer (hover).
    var hoverGroup = new THREE.Group();
    scene.add(hoverGroup);
    // The layer-range slider clips a mesh document with two planes.
    renderer.localClippingEnabled = true;

    var raycaster = new THREE.Raycaster();
    raycaster.params.Line.threshold = 0.6;

    view = {
      scene: scene, camera: camera, renderer: renderer, controls: controls,
      host: host, ambient: ambient, sun: dl,
      overviewGroup: overviewGroup, detailGroup: detailGroup, highlightGroup: highlightGroup, hoverGroup: hoverGroup,
      clip: clipPair(),
      overviewMeshes: {},
      raycaster: raycaster,
      dragRaycaster: new THREE.Raycaster(),
      wheelRaycaster: new THREE.Raycaster(),
      grid: null,
      floors: null,
      mouse: new THREE.Vector2(),
      resizePlane: new THREE.Plane(),
      running: false,
      dragState: null,
      mouseDownPos: null
    };

    wireViewport();
    wireLegendToggle();
    ensurePlates();
    return view;
  }

  /**
   * The minimize button on the floating feature list. Collapsed, the panel is
   * just its title row, so it stops covering the part; the choice is kept for
   * this browser. View state only - which features are hidden is untouched.
   */
  var legendToggleWired = false;
  function setLegendCollapsed(on) {
    var box = $('ms-legend-float'), btn = $('ms-legend-toggle');
    if (!box || !btn) return;
    box.classList.toggle('collapsed', !!on);
    btn.setAttribute('aria-expanded', String(!on));
    btn.innerHTML = on ? '+' : '&minus;';
    btn.title = on ? 'Show the list' : 'Minimize the list';
    try { localStorage.setItem('nso.gscope.legendCollapsed', on ? '1' : '0'); } catch (e) {}
  }
  function wireLegendToggle() {
    if (legendToggleWired) return;
    var box = $('ms-legend-float'), btn = $('ms-legend-toggle'), title = $('ms-legend-title');
    if (!box || !btn) return;
    legendToggleWired = true;
    var flip = function () { setLegendCollapsed(!box.classList.contains('collapsed')); };
    btn.addEventListener('click', flip);
    if (title) title.addEventListener('click', flip);
    var saved = null;
    try { saved = localStorage.getItem('nso.gscope.legendCollapsed'); } catch (e) {}
    if (saved === '1') setLegendCollapsed(true);
  }

  function disposeTree(obj) {
    obj.traverse(function (n) {
      if (n.geometry && !n.geometry.userData.kept) n.geometry.dispose();     // a piece's is kept (pieceGeometry)
      if (n.material) {
        (Array.isArray(n.material) ? n.material : [n.material]).forEach(function (m) { if (!m.userData.kept) m.dispose(); });      // (kept: the nozzle's, the show look's - a material let go takes its compiled shader with it)
      }
    });
  }

  function clearGroup(g) {
    for (var i = g.children.length - 1; i >= 0; i--) {
      var c = g.children[i];
      g.remove(c);
      if (!c.userData.show) disposeTree(c);      // (the show look's beads are its own to let go: showDrop)
    }
  }

  // --- build overview: one LineSegments mesh per feature ---------------------
  // (or, for a mesh document, one Mesh per build object)

  function buildOverview() {
    var v = view;
    clearGroup(v.overviewGroup);
    v.overviewMeshes = {};
    v.solidMeshes = {};
    v.solidBuilt = null;
    if (!doc) return;

    if (doc.kind === 'toolpath') {
      var byFeature = {};
      doc.segments.forEach(function (s) {
        if (!byFeature[s.feature]) byFeature[s.feature] = [];
        byFeature[s.feature].push(s);
      });
      // The legend counts every move the file has; what is DRAWN is only the
      // moves inside the layer range and not cleared from view.
      doc.groups = byFeature;
      var byFil = byFilament();
      Object.keys(byFeature).forEach(function (feature, gi) {
        var all = byFeature[feature].filter(function (s) { return !CLEARED.has(s.id) && inMainRange(s); });
        /* Colour by filament: a mesh a filament within the line type, keyed "<line type>\u0001<slot>", in the filament's colour */
        var parts = {};
        if (byFil) all.forEach(function (s) { if (!FIL_OFF.has(s.fil)) (parts[s.fil] = parts[s.fil] || []).push(s); });
        else parts[''] = all;
        Object.keys(parts).forEach(function (pk) {
          var segs = parts[pk], key = byFil ? feature + '\u0001' + pk : feature, col = byFil ? filDrawColour(+pk) : colorForGroup(feature, gi);
          var geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(segPositions(segs), 3));
          var isTravel = feature === 'Travel';
          var mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
            color: col,
            transparent: isTravel,
            opacity: isTravel ? 0.35 : 1.0
          }));
          mesh.userData.feature = feature;
          if (byFil) mesh.userData.fil = +pk;
          // Line i of this mesh is segs[i] - how a picked line finds its move.
          mesh.userData.segs = segs;
          indexLines(mesh);
          v.overviewMeshes[key] = mesh;
          v.overviewGroup.add(mesh);
          if (showLook) mesh.material.visible = false;               /* still picked, not drawn: the show look's beads are (showAttach) */
          else if (trueWidth && renderMode !== 'solid' && !isTravel) {
            var rb = beadMesh(segs, col);
            if (rb) { rb.userData.feature = feature; v.overviewGroup.add(rb); }
          }
        });
      });
      v.overviewGroup.userData.show = showLook;
      if (showLook) { if (!isolated) showAttach(v.overviewGroup); return; }
      // Solid view: the same moves, swept. The line meshes stay in the scene
      // with their MATERIAL switched off - three.js still raycasts an object
      // whose material is invisible - so a line pick and a dropped box land
      // on exactly the moves they land on in the toolpath view.
      if (renderMode === 'solid') {
        Object.keys(v.overviewMeshes).forEach(function (k) { v.overviewMeshes[k].material.visible = false; });
        var shownNow = doc.segments.filter(function (s) { return !CLEARED.has(s.id) && inMainRange(s); });
        if (byFil) {
          /* each filament's moves swept on their own, in its colour */
          var fg = {};
          shownNow.forEach(function (s) { if (!FIL_OFF.has(s.fil)) (fg[s.fil] = fg[s.fil] || []).push(s); });
          v.solidMeshes = {}; v.solidBuilt = null;
          Object.keys(fg).forEach(function (k) {
            var smf = solidMeshes(fg[k], function () { return filDrawColour(+k); });
            Object.keys(smf.meshes).forEach(function (f) { v.solidMeshes[f + '\u0001' + k] = smf.meshes[f]; v.overviewGroup.add(smf.meshes[f]); });
            v.solidBuilt = v.solidBuilt || smf.built;
          });
        } else {
          var sm = solidMeshes(shownNow, function (f) { return colorForGroup(f, Object.keys(byFeature).indexOf(f)); });
          v.solidMeshes = sm.meshes;
          v.solidBuilt = sm.built;
          Object.keys(sm.meshes).forEach(function (k) { v.overviewGroup.add(sm.meshes[k]); });
        }
      }
      return;
    }

    // Mesh route. One solid per build object, in the app's own material family,
    // so what the microscope shows is what the plate would show. A plate 2 piece
    // that is still a slice's beads is drawn bead by bead in its line types'
    // colours, minus the types Display has switched off.
    var byObject = {};
    var sig = featureSig();
    prunePieceGeometry(doc, sig);
    doc.objects.forEach(function (o, gi) {
      byObject[o.name] = o;
      var mesh = null;
      if (isPieces(doc) || o.take) {
        // a piece dragged here: built once and kept (pieceGeometry), sitting where it was moved to
        var pg = pieceGeometry(o, sig);
        if (pg.beads) tintGeometry(pg.geo, o.tint || 0);        // COMPARE: a piece drawn in its plate's colour
        mesh = new THREE.Mesh(pg.geo, pg.beads
          ? new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.05, roughness: 0.4, clippingPlanes: clipPlanes() })
          : new THREE.MeshStandardMaterial({ color: o.tint || colorForGroup(o.name, gi), metalness: 0.05, roughness: 0.4, clippingPlanes: clipPlanes() }));
        if (o.alpha) { mesh.material.transparent = true; mesh.material.opacity = o.alpha; mesh.material.depthWrite = false; }
        mesh.position.copy(pg.base);
        mesh.userData.base = pg.base.clone();
        if (pg.beads) mesh.userData.empty = !pg.geo.attributes.position.count;
      } else {
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(o.positions), 3));
        geo.translate(-doc.cx, -doc.cy, 0);
        geo.rotateX(-Math.PI / 2);          // the same (x,y,z) -> (x,z,-y) as toThree
        geo.computeVertexNormals();
        mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
          color: colorForGroup(o.name, gi), metalness: 0.05, roughness: 0.4,
          clippingPlanes: clipPlanes()
        }));
      }
      mesh.userData.feature = o.name;
      mesh.userData.object = o;
      v.overviewMeshes[o.name] = mesh;
      v.overviewGroup.add(mesh);
    });
    doc.groups = byObject;
    v.takeSig = sig;
  }

  /** What Display has switched off, as one string: a plate of bead pieces is drawn from it, and rebuilt when it changes. */
  function featureSig() { return Array.from(FEATURE_OFF).sort().join('|') + (FIL_OFF.size ? '#' + Array.from(FIL_OFF).sort().join(',') : ''); }

  // --- plate 2's pieces, built once -------------------------------------------
  //
  // A plate 2 piece's drawn geometry - a slice's beads as their prisms (12
  // triangles a move, coloured by line type), or a mesh's own triangles - is
  // built ONCE and kept with the piece. A redraw of plate 2 (a pull, a drop, a
  // click that activates it) hands the same geometry to a new mesh; a piece
  // moved across the bed keeps it too, and the mesh stands where the piece was
  // moved to (`base`, view space). It is rebuilt only when what it is drawn
  // from changes: the piece turned by a seat (new triangles), or a line type
  // switched on or off (the signature). Kept, it also keeps nso_bvh.js's tree,
  // which every pick and hover on the piece asks.
  //
  // A drag's copy is drawn from the prisms the drag built (pullSpec), as a ghost
  // (makeGhost); set down on a mesh plate, that ghost's geometry is the piece's
  // from then on (setDownOn) - nothing is built a second time.

  var pieceGeoms = new Map();     // piece -> { geo, sig, positions, moves, base, beads, edges }

  function keptGeometry(geo) { geo.userData.kept = true; return geo; }

  function dropPieceGeometry(o) {
    var e = pieceGeoms.get(o);
    if (!e) return;
    pieceGeoms.delete(o);
    e.geo.dispose();
    if (e.edges) e.edges.dispose();
  }

  /** Throw away what no piece of `objects` draws any more (gone, or drawn from other data now). */
  function prunePieceGeometry(d, sig) {
    var live = new Set(d.objects);
    Array.from(pieceGeoms.keys()).forEach(function (o) {
      var e = pieceGeoms.get(o);
      if (e.doc !== d) return;                // the other plate's pieces are its own business
      if (!live.has(o) || e.positions !== o.positions || e.moves !== o.moves || (e.beads && e.sig !== sig)) dropPieceGeometry(o);
    });
  }

  /**
   * Z-up mm triangles into a view-space position attribute: (x, y, z) ->
   * (x - cx, z - cz, -(y - cy)), toThree's map about `at` - the document's
   * centre by default, a carried copy's footprint and bottom for a ghost.
   */
  function viewPositions(p, at) {
    var out = new Float32Array(p.length), cx = at ? at.x : doc.cx, cy = at ? at.y : doc.cy, cz = at ? at.z : 0;
    for (var i = 0; i < p.length; i += 3) { out[i] = p[i] - cx; out[i + 1] = p[i + 2] - cz; out[i + 2] = -(p[i + 1] - cy); }
    return out;
  }

  /**
   * A soup's normals, as computeVertexNormals + normalizeNormals (three r147)
   * leave them on a non-indexed geometry - (C - B) x (A - B), stored, read back
   * and scaled by 1 / length - in one pass over the arrays instead of a Vector3
   * round trip per vertex. The same float32 values, bit for bit.
   */
  function flatNormals(p) {
    var n = new Float32Array(p.length), f = Math.fround;
    for (var i = 0; i < p.length; i += 9) {
      var bx = p[i + 3], by = p[i + 4], bz = p[i + 5];
      var cbx = p[i + 6] - bx, cby = p[i + 7] - by, cbz = p[i + 8] - bz;
      var abx = p[i] - bx, aby = p[i + 1] - by, abz = p[i + 2] - bz;
      var x = f(cby * abz - cbz * aby), y = f(cbz * abx - cbx * abz), z = f(cbx * aby - cby * abx);
      var s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      x *= s; y *= s; z *= s;
      n[i] = n[i + 3] = n[i + 6] = x; n[i + 1] = n[i + 4] = n[i + 7] = y; n[i + 2] = n[i + 5] = n[i + 8] = z;
    }
    return n;
  }

  /**
   * A view-space soup as a geometry with its flat normals, and its bounding box
   * and sphere as computeBoundingBox / computeBoundingSphere would make them
   * (the box's centre, the farthest vertex) - made here in two flat passes,
   * because the frustum cull and plateBox would otherwise make them on the
   * first frame through a Vector3 per vertex, 0.3 s on a 200,000-move copy.
   */
  function soupGeometry(viewPos) {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(viewPos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(flatNormals(viewPos), 3));
    if (viewPos.length) {
      var x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, i;
      for (i = 0; i < viewPos.length; i += 3) {
        var x = viewPos[i], y = viewPos[i + 1], z = viewPos[i + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      g.boundingBox = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
      var c = g.boundingBox.getCenter(new THREE.Vector3()), r2 = 0;
      for (i = 0; i < viewPos.length; i += 3) {
        var dx = c.x - viewPos[i], dy = c.y - viewPos[i + 1], dz = c.z - viewPos[i + 2], d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2) r2 = d2;
      }
      g.boundingSphere = new THREE.Sphere(c, Math.sqrt(r2));
    }
    return g;
  }

  /**
   * The beads' prisms, as drawn: flat normals and each move's line-type colour -
   * held as bytes, which is what a line type's hex colour is (a quarter of the
   * upload of floats, the same colour on screen).
   */
  function beadGeometry(pos, moveIds, trisPerMove, moves, at) {
    var featOf = {}, rgb = {};
    moves.forEach(function (m) { featOf[m.index] = m.feature; });
    var colors = new Uint8Array(pos.length), per = trisPerMove * 9;
    for (var mi = 0; mi < moveIds.length; mi++) {
      var ft = featOf[moveIds[mi]], c = rgb[ft];
      if (c == null) c = rgb[ft] = featureColor(ft, 0);
      var r = (c >> 16) & 255, gr = (c >> 8) & 255, b = c & 255;
      for (var k = mi * per, end = k + per; k < end; k += 3) { colors[k] = r; colors[k + 1] = gr; colors[k + 2] = b; }
    }
    var bg = soupGeometry(viewPositions(pos, at));
    bg.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
    return keptGeometry(bg);
  }

  /** The piece's kept geometry (built now if it has none that still fits). */
  function pieceGeometry(o, sig) {
    var e = pieceGeoms.get(o);
    if (e && e.positions === o.positions && e.moves === o.moves && (!e.beads || e.sig === sig)) return e;
    if (e) dropPieceGeometry(o);
    var G = window.NSOGcodeLines, geo, beads = false;
    if (o.moves && o.moves.length && G && G.buildLineGeometry) {
      var shown = o.moves.filter(function (m) { return !lineOff(m); });
      var built = G.buildLineGeometry(shown);
      geo = beadGeometry(built.positions, built.moveIds, built.trisPerMove, shown);
      beads = true;
    } else {
      geo = keptGeometry(soupGeometry(viewPositions(o.positions)));
    }
    e = { geo: geo, sig: sig, positions: o.positions, moves: o.moves, base: new THREE.Vector3(), beads: beads, edges: null, doc: doc };
    pieceGeoms.set(o, e);
    return e;
  }

  /**
   * The piece moved by (dx, dy, dz) mm, Z-up: its kept geometry is not rebuilt -
   * it follows the piece's new data and stands that much further along.
   */
  function movePieceGeometry(o, positions0, moves0, dx, dy, dz) {
    var e = pieceGeoms.get(o);
    if (!e || e.positions !== positions0 || e.moves !== moves0) return;
    e.positions = o.positions; e.moves = o.moves;
    e.base.add(new THREE.Vector3(dx, dz, -dy));
  }

  /**
   * The piece's outline for the hover: its edges past 30 degrees. A bead piece's
   * prisms are boxes, so those are each box's 12 edges, read straight off its
   * triangles (EdgesGeometry hashes every triangle edge, seconds on a slice);
   * a mesh piece's are EdgesGeometry's. Built on the first hover, kept.
   */
  function pieceEdges(o) {
    var e = pieceGeoms.get(o);
    if (!e) return null;
    if (e.edges) return e.edges;
    if (e.beads) {
      // extrudeFlatLine's 12 triangles: corner k of the box is vertex V[k] of the move's 36
      var V = [0, 4, 1, 2, 6, 8, 7, 10];
      var EDGES = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
      var p = e.geo.attributes.position.array, n = p.length / 108, out = new Float32Array(n * 72);
      for (var m = 0; m < n; m++) {
        var b = m * 108, w = m * 72;
        for (var j = 0; j < 24; j++) {
          var s = b + V[EDGES[j]] * 3;
          out[w + j * 3] = p[s]; out[w + j * 3 + 1] = p[s + 1]; out[w + j * 3 + 2] = p[s + 2];
        }
      }
      e.edges = new THREE.BufferGeometry();
      e.edges.setAttribute('position', new THREE.BufferAttribute(out, 3));
    } else {
      e.edges = new THREE.EdgesGeometry(e.geo, 30);
    }
    keptGeometry(e.edges);
    return e.edges;
  }

  // --- selection boxes ------------------------------------------------------
  // each is { point, rx, ry (horizontal half-extents along G-code X and Y),
  //           h (vertical half-extent), boxMesh, edges, handle, heightHandle,
  //           cornerHandle }
  //
  // The reference tool's box had ONE horizontal half-extent `r`, a square
  // footprint, and no corner handle - it never did, and neither did G-scope
  // until the corner handle below. The corner handle resizes the footprint
  // along G-code X and Y independently; `r` survives in gcodeBoxes() as the
  // larger of the two so a reader of the old field still gets a box that
  // covers the footprint.

  function makeBoxVisuals() {
    var v = view;
    var boxGeo = new THREE.BoxGeometry(1, 1, 1);
    var boxMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.08, depthWrite: false });
    var boxMesh = new THREE.Mesh(boxGeo, boxMat); // used for raycasting the "resize footprint" drag
    var edgesGeo = new THREE.EdgesGeometry(boxGeo);
    var edges = new THREE.LineSegments(edgesGeo, new THREE.LineBasicMaterial({ color: 0xffffff }));
    boxMesh.add(edges);

    // The three dots are drawn over everything - no depth test, after the
    // hover and the highlight (renderOrder 20; those are 8) - like the rotate
    // rings: a handle you cannot see is one you cannot find, and the piece is
    // usually in front of at least one of them (item 8). dotAt() picks them on
    // screen, so what is drawn is what takes the press.
    var dotMat = function (c) {
      return new THREE.MeshBasicMaterial({ color: c, depthTest: false, depthWrite: false, transparent: true });
    };
    var handle = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), dotMat(0x5b8cff));         // centre dot - drag to MOVE
    var heightHandle = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), dotMat(0xffb35b));   // top dot - drag to set thickness
    var cornerHandle = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), dotMat(0x4cd97b));   // corner dot - drag to size X and Y
    handle.renderOrder = heightHandle.renderOrder = cornerHandle.renderOrder = 20;

    v.scene.add(boxMesh); v.scene.add(handle); v.scene.add(heightHandle); v.scene.add(cornerHandle);
    return { boxMesh: boxMesh, edges: edges, handle: handle, heightHandle: heightHandle,
             cornerHandle: cornerHandle };
  }

  /** The three dots and the box, the parts of a capture box a view shows or hides together. */
  function boxParts(b) { return [b.boxMesh, b.handle, b.heightHandle, b.cornerHandle]; }

  /**
   * Where the corner dot sits in view space: on the box's top face, at the
   * footprint corner nearest the camera - the one in front of the box, not
   * behind it. The resize is symmetric about the centre, so which corner
   * carries the dot changes nothing about what a drag does.
   */
  function cornerPoint(b) {
    var ax = boxAxes(b);
    var cam = view ? view.camera.position : null;
    var d = cam ? cam.clone().sub(b.point) : null;
    var sx = d && d.dot(ax.u) < 0 ? -1 : 1;
    var sz = d && d.dot(ax.w) < 0 ? -1 : 1;
    return b.point.clone()
      .addScaledVector(ax.u, sx * b.rx)
      .addScaledVector(ax.w, sz * b.ry)
      .add(new THREE.Vector3(0, b.h, 0));
  }

  /**
   * A box is turned about the vertical by `a`, the angle its own X axis makes
   * with G-code X (counter-clockwise, radians). In view space that is a plain
   * rotation.y of `a` - toThree maps G-code (x, y) to view (x, -y), so a turn
   * of `a` in the plate is a turn of `a` about view +Y. `u` is the box's own X
   * (rx along it), `w` its own view-Z (ry along it).
   */
  function boxAxes(b) {
    var a = b.a || 0, c = Math.cos(a), s = Math.sin(a);
    return { u: new THREE.Vector3(c, 0, -s), w: new THREE.Vector3(s, 0, c) };
  }

  /**
   * The angle a box dropped at G-code (gx, gy) should take so it lies square
   * to the piece next to it rather than square to the plate. Toolpath: the
   * walls nearest the drop - outer wall if the slice labels it, any wall if
   * not, any extrusion failing both - give the piece's frame as a
   * length-weighted mean of their directions folded mod 90 degrees (a
   * rectangle's two edge directions agree there, and a bar's short ends agree
   * with its long sides). Of the two axes of that frame the box takes the one
   * nearer the walls' mod-180 mean, so its own X runs along the piece's
   * longer run and a footprint drawn long stays long along the part. Mesh:
   * the principal axis of the nearest object's triangle centroids. Nothing
   * near, or no direction stronger than noise: 0, square to the plate.
   */
  function pieceAngleNear(gx, gy) {
    if (!doc) return 0;
    if (doc.kind === 'toolpath') {
      var tiers = [/outer wall|external perimeter|wall-outer/i, /wall|perimeter/i, null];
      for (var t = 0; t < tiers.length; t++) {
        var re = tiers[t], cand = [];
        doc.segments.forEach(function (s) {
          if (s.feature === 'Travel' || !segShown(s)) return;
          if (re && !re.test(s.feature || '')) return;
          var dx = s.x1 - s.x0, dy = s.y1 - s.y0;
          var len = Math.hypot(dx, dy);
          if (len < 1e-3) return;
          var mx = (s.x0 + s.x1) / 2 - gx, my = (s.y0 + s.y1) / 2 - gy;
          cand.push({ dx: dx, dy: dy, len: len, d: Math.hypot(mx, my) });
        });
        if (!cand.length) continue;
        var dMin = Infinity;
        cand.forEach(function (c) { if (c.d < dMin) dMin = c.d; });
        var reach = dMin + 20;              // the piece beside the drop, not the plate
        var c2 = 0, s2 = 0, c4 = 0, s4 = 0, wsum = 0;
        cand.forEach(function (c) {
          if (c.d > reach) return;
          var th = Math.atan2(c.dy, c.dx);
          c2 += c.len * Math.cos(2 * th); s2 += c.len * Math.sin(2 * th);
          c4 += c.len * Math.cos(4 * th); s4 += c.len * Math.sin(4 * th);
          wsum += c.len;
        });
        if (!wsum || Math.hypot(c4, s4) / wsum < 0.15) return 0;
        var frame = Math.atan2(s4, c4) / 4;                  // mod 90
        var along = Math.atan2(s2, c2) / 2;                  // mod 180
        var alt = frame + Math.PI / 2;
        var diff = function (x, y) {                         // distance mod 180
          var d = Math.abs(x - y) % Math.PI; return Math.min(d, Math.PI - d);
        };
        return diff(alt, along) < diff(frame, along) ? alt : frame;
      }
      return 0;
    }
    var best = null, bestD = Infinity;
    (doc.objects || []).forEach(function (o) {
      if (!objectShown(o) || !o.bounds) return;
      var ex = Math.max(o.bounds.minX - gx, 0, gx - o.bounds.maxX);
      var ey = Math.max(o.bounds.minY - gy, 0, gy - o.bounds.maxY);
      var d = Math.hypot(ex, ey);
      if (d < bestD) { bestD = d; best = o; }
    });
    if (!best || !best.centroids || best.centroids.length < 9) return 0;
    var cen = best.centroids, n = 0, sx = 0, sy = 0;
    for (var i = 0; i < cen.length; i += 3) { sx += cen[i]; sy += cen[i + 1]; n++; }
    sx /= n; sy /= n;
    var xx = 0, yy = 0, xy = 0;
    for (var j = 0; j < cen.length; j += 3) {
      var px = cen[j] - sx, py = cen[j + 1] - sy;
      xx += px * px; yy += py * py; xy += px * py;
    }
    // Round in plan (no long axis): leave it square to the plate.
    var spread = Math.hypot(xx - yy, 2 * xy);
    if (spread < 0.1 * (xx + yy)) return 0;
    return 0.5 * Math.atan2(2 * xy, xx - yy);
  }

  function updateBoxTransform(b) {
    var rMax = Math.max(b.rx, b.ry);
    b.boxMesh.position.copy(b.point);
    b.boxMesh.rotation.set(0, b.a || 0, 0);
    b.boxMesh.scale.set(b.rx * 2, b.h * 2, b.ry * 2);
    b.handle.position.copy(b.point);
    b.handle.userData.dotScale = Math.max(0.35, rMax * 0.1);
    b.heightHandle.position.set(b.point.x, b.point.y + b.h, b.point.z);
    b.heightHandle.userData.dotScale = Math.max(0.3, rMax * 0.08);
    b.cornerHandle.position.copy(cornerPoint(b));
    b.cornerHandle.userData.dotScale = Math.max(0.3, rMax * 0.08);
    // the size it has in the box; never under DOT_MIN_PX on screen
    if (view) dotsOnScreen(b);
    else [b.handle, b.heightHandle, b.cornerHandle].forEach(function (m) { m.scale.setScalar(m.userData.dotScale); });
  }

  // `r` is the square footprint every caller before the corner handle passed;
  // `ry`, when given, makes it a rectangle (r is then the X half-extent).
  // `a` turns it about the vertical (see boxAxes); omitted, square to the plate.
  function addBall(point, r, h, ry, a) {
    var b = Object.assign({ point: point.clone(), rx: r, ry: ry != null ? ry : r, h: h, a: a || 0 },
                          makeBoxVisuals());
    updateBoxTransform(b);
    balls.push(b);
    pushStep(removeLastBox);
    return b;
  }

  function removeAllBalls() {
    balls.forEach(function (b) {
      boxParts(b).forEach(function (o) { view.scene.remove(o); disposeTree(o); });
    });
    balls.length = 0;
  }

  /** The capture boxes as G-code-space centres and extents. */
  function gcodeBoxOf(b) {
    // Inverse of toThree: three (x, y, z) -> gcode (x + cx, -z + cy, y)
    var a = b.a || 0, ca = Math.cos(a), sa = Math.sin(a);
    return { gx: b.point.x + doc.cx, gy: -b.point.z + doc.cy, gz: b.point.y,
             rx: b.rx, ry: b.ry, r: Math.max(b.rx, b.ry), h: b.h, a: a,
             ca: ca, sa: sa,
             // plate-aligned half-extents of the turned footprint, for
             // bounding-box rejects
             ex: b.rx * Math.abs(ca) + b.ry * Math.abs(sa),
             ey: b.rx * Math.abs(sa) + b.ry * Math.abs(ca) };
  }

  function gcodeBoxes() {
    return balls.map(gcodeBoxOf);
  }

  /**
   * The reference tool's capture predicate, with its one horizontal extent
   * split in two so the corner handle can make the footprint a rectangle:
   *     |mx - gx| <= rx && |my - gy| <= ry && |mz - gz| <= h
   * With rx == ry it is the reference predicate exactly. The horizontal and
   * vertical extents stay independent, which is the whole point of the box -
   * a sphere reaching 5 mm across the plate also reaches 5 mm up, and that is
   * twenty layers.
   */
  function inBox(b, mx, my, mz) {
    if (Math.abs(mz - b.gz) > b.h) return false;
    var dx = mx - b.gx, dy = my - b.gy;
    var ca = b.ca != null ? b.ca : 1, sa = b.sa || 0;
    // into the box's own frame (it is turned by `a` about the vertical)
    return Math.abs(dx * ca + dy * sa) <= b.rx && Math.abs(-dx * sa + dy * ca) <= b.ry;
  }

  function selectByBox(boxesIn) {
    var boxes = boxesIn || gcodeBoxes();
    if (!boxes.length) return [];
    // What you can see is what a box catches: a feature switched off in the
    // legend, a line cleared from view or a layer outside the slider's range
    // is not caught. That is what makes feature-level isolation compose with
    // the box - hide everything but Support, drop a box, get only Support.
    if (doc.kind === 'toolpath') {
      return doc.segments.filter(function (s) {
        if (!segShown(s)) return false;
        var mx = (s.x0 + s.x1) / 2, my = (s.y0 + s.y1) / 2, mz = s.z;
        return boxes.some(function (b) { return inBox(b, mx, my, mz); });
      });
    }
    // Mesh: whole build objects, not loose triangles. An object is taken when
    // the box holds any of its triangle centroids, or failing that when any of
    // its triangles crosses the box. See docs/GCODE-MICROSCOPE.md
    // for why the granularity is the object and not the triangle. What is
    // shown includes a detector row's feature drawn alone (shownObjects()).
    return shownObjects().filter(function (o) {
      var hit = boxes.filter(function (b) {
        return o.bounds.minX <= b.gx + b.ex && o.bounds.maxX >= b.gx - b.ex &&
               o.bounds.minY <= b.gy + b.ey && o.bounds.maxY >= b.gy - b.ey &&
               o.bounds.minZ <= b.gz + b.h && o.bounds.maxZ >= b.gz - b.h;
      });
      if (!hit.length) return false;          // bounding box misses every box
      var c = o.centroids;
      for (var t = 0; t < c.length; t += 3) {
        for (var k = 0; k < hit.length; k++) {
          if (inBox(hit[k], c[t], c[t + 1], c[t + 2])) return true;
        }
      }
      // No centroid inside, but a triangle may still cross the box: a few
      // long triangles - a flange lifted out of its part is 2,148 of them
      // over 187 mm - put every centroid far from a 5 mm box dropped on the
      // surface itself. Only reached when the centroids miss, so a dense
      // part costs what it always did.
      for (var k2 = 0; k2 < hit.length; k2++) {
        if (anyTriangleInBox(hit[k2], o.positions)) return true;
      }
      return false;
    });
  }

  /** Does any triangle of a Z-up soup cross box `b` (gcodeBoxes() form)? */
  function anyTriangleInBox(b, p) {
    var ca = b.ca != null ? b.ca : 1, sa = b.sa || 0, v = new Array(9);
    for (var t = 0; t < p.length; t += 9) {
      for (var i = 0; i < 3; i++) {
        // into the box's own frame, centred: along it, across it, up
        var dx = p[t + i * 3] - b.gx, dy = p[t + i * 3 + 1] - b.gy;
        v[i * 3] = dx * ca + dy * sa;
        v[i * 3 + 1] = -dx * sa + dy * ca;
        v[i * 3 + 2] = p[t + i * 3 + 2] - b.gz;
      }
      if (triBoxOverlap(b.rx, b.ry, b.h, v)) return true;
    }
    return false;
  }

  /**
   * Triangle v (9 numbers, box-centred) against the box of half-extents hx, hy,
   * hz: the separating-axis test (Akenine-Moller) - the box's three axes, the
   * triangle's normal, and each edge crossed with each box axis.
   */
  function triBoxOverlap(hx, hy, hz, v) {
    function apart(ax, ay, az) {
      var p0 = ax * v[0] + ay * v[1] + az * v[2];
      var p1 = ax * v[3] + ay * v[4] + az * v[5];
      var p2 = ax * v[6] + ay * v[7] + az * v[8];
      var r = hx * Math.abs(ax) + hy * Math.abs(ay) + hz * Math.abs(az);
      return Math.min(p0, p1, p2) > r || Math.max(p0, p1, p2) < -r;
    }
    if (apart(1, 0, 0) || apart(0, 1, 0) || apart(0, 0, 1)) return false;
    var e = [[v[3] - v[0], v[4] - v[1], v[5] - v[2]],
             [v[6] - v[3], v[7] - v[4], v[8] - v[5]],
             [v[0] - v[6], v[1] - v[7], v[2] - v[8]]];
    if (apart(e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2],
              e[0][0] * e[1][1] - e[0][1] * e[1][0])) return false;
    for (var i = 0; i < 3; i++) {
      var x = e[i][0], y = e[i][1], z = e[i][2];
      if (apart(0, -z, y) || apart(z, 0, -x) || apart(-y, x, 0)) return false;
    }
    return true;
  }

  function computeSelectionInfo() {
    if (!doc) { currentSelection = []; return; }
    if (selectionSource === 'box') {
      if (!balls.length) {
        setSelection([], 'box');
        info('No boxes placed yet.');
        return;
      }
      setSelection(selectByBox(), 'box');
      return;
    }
    describeSelection();
    syncExportRow();
  }

  function describeSelection() {
    syncMeasure();
    if (!currentSelection.length) {
      info(selectionSource === 'layer' ? 'That layer holds nothing.'
         : selectionSource === 'line' ? 'No line picked.'
         : selectionSource === 'visible' ? 'Nothing is shown to take.'
         : '<b>' + balls.length + ' box(es)</b>, nothing caught.');
      return;
    }
    if (doc.kind === 'toolpath' && selectionSource === 'line' && currentSelection.length === 1) {
      info(describeLine(currentSelection[0]));
      return;
    }
    if (doc.kind === 'toolpath') {
      var layers = {};
      currentSelection.forEach(function (s) { layers[s.layer] = 1; });
      var keys = Object.keys(layers).map(Number).sort(function (a, b) { return a - b; });
      info((selectionSource === 'layer' ? '<b>whole layer</b>, '
          : selectionSource === 'line' ? '<b>picked lines</b>, '
          : selectionSource === 'visible' ? '<b>everything shown</b>, '
          : selectionSource === 'range' ? '<b>the slider\'s range</b>, '
          : selectionSource === 'feature' ? '<b>one line type</b>, '
          : selectionSource === 'pick' ? '<b>a piece</b>, '
          : '<b>' + balls.length + ' box(es)</b>, ') +
           '<b>' + currentSelection.length + ' segment(s)</b> total<br>' +
           'across ' + keys.length + ' layer(s): ' + keys.join(', '));
      return;
    }
    var tris = currentSelection.reduce(function (a, o) { return a + o.triangles; }, 0);
    info((selectionSource === 'visible' || selectionSource === 'range' ? '<b>everything shown</b>, '
          : selectionSource === 'pick' ? '<b>picked</b>, '
          : '<b>' + balls.length + ' box(es)</b>, ') + '<b>' + currentSelection.length +
         ' object(s)</b>, ' + tris + ' triangle(s)<br>' +
         currentSelection.map(function (o) { return o.name; }).join(', '));
  }

  function applyFeatureVisibility() {
    var v = view;
    // Per mesh, not only per group: the pick and box raycasts filter on each
    // mesh's own `visible`, and three.js raycasts a mesh in a hidden group.
    var detail = showingDetail();
    Object.keys(v.overviewMeshes).forEach(function (name) {
      var m = v.overviewMeshes[name];
      m.visible = !rowOff(name) && !detail && !m.userData.empty;
    });
    Object.keys(v.solidMeshes || {}).forEach(function (name) {
      v.solidMeshes[name].visible = !rowOff(name) && !detail;
    });
    v.overviewGroup.children.forEach(function (c) {
      if (c.userData.bead || c.userData.scrub) c.visible = !rowOff(c.userData.feature) && !detail;
    });
    v.detailGroup.children.forEach(function (mesh) {
      mesh.visible = mesh.userData.show || !rowOff(mesh.userData.feature);
    });
    if (showLook) showSync();
  }

  /** Is this overview row switched off: a line type (slice) or a piece cleared from view (mesh)? */
  function rowOff(name) {
    name = String(name).split('\u0001')[0];        /* a filament's mesh of a line type: "<line type>\u0001<slot>" */
    return doc && doc.kind === 'toolpath' ? FEATURE_OFF.has(name) : HIDDEN.has(name);
  }

  // ===========================================================================
  // The Features list
  // ===========================================================================
  //
  // ONE list, the slicer's own line types - Outer wall, Inner wall, Sparse
  // infill, Support ... - the way Bambu Studio's preview lists them: a colour
  // swatch, the name, a count, and a checkbox. CHECKBOXES ONLY (docs/GSCOPE.md,
  // item 4): what is shown is the union of the checked rows - all checked, the
  // whole piece; none, nothing - and a re-checked row is drawn again. The row's
  // text is its box's label (a click on it toggles the box, nothing else);
  // hovering a row does nothing. What is shown is what Select, a drag and
  // Export act on (actedOn). One set for both plates (FEATURE_OFF). A part
  // that is not sliced has no line types and the list says so.

  var FEATURE_ORDER = ['Outer wall', 'Inner wall', 'Overhang wall', 'Sparse infill', 'Internal solid infill',
    'Top surface', 'Bottom surface', 'Bridge', 'Gap infill', 'Support', 'Support interface', 'Support transition', 'Floating vertical shell',
    'Brim', 'Custom', 'Travel'];

  /** [{ name, count }] - the line types of the document shown, in Bambu's order. */
  function featureCounts() {
    if (!doc) return [];
    var counts = {};
    if (doc.kind === 'toolpath') {
      doc.segments.forEach(function (sg) { counts[sg.feature] = (counts[sg.feature] || 0) + 1; });
    } else if (hasBeads(doc)) {
      doc.objects.forEach(function (o) {
        (o.moves || []).forEach(function (m) { counts[m.feature] = (counts[m.feature] || 0) + 1; });
      });
    }
    var rank = function (n) { var i = FEATURE_ORDER.indexOf(n); return i < 0 ? 1000 : i; };
    return Object.keys(counts).sort(function (a, b) { return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0); })
      .map(function (n) { return { name: n, count: counts[n] }; });
  }

  /** Does the active plate have line types - Features rows to check? */
  function hasLineTypes() {
    return !!doc && (doc.kind === 'toolpath' || hasBeads(doc));
  }

  function buildLegend() {
    var legend = $('ms-legend');
    if (!legend) return;
    legend.innerHTML = '';
    syncColourBy();
    if (!doc) return;
    if (byFilament()) { buildFilamentLegend(legend); return; }
    var rows = featureCounts();
    if (!rows.length) {
      var note = document.createElement('div');
      note.className = 'ms-legend-note';
      note.textContent = isPieces(doc) ? 'No line types on ' + plateTitle(plateName) + ' - these pieces are not slices.'
        : 'Not sliced - no line types.';
      legend.appendChild(note);
      return;
    }
    rows.forEach(function (r, gi) {
      var name = r.name, off = FEATURE_OFF.has(name);
      var item = document.createElement('div');
      item.className = 'ms-legend-item' + (off ? ' dim' : '');
      item.dataset.group = name;
      item.setAttribute('role', 'listitem');
      var swatch = document.createElement('div');
      swatch.className = 'ms-swatch';
      swatch.style.background = '#' + ('000000' + featureColor(name, gi).toString(16)).slice(-6);
      var label = document.createElement('label');
      label.className = 'ms-legend-label';
      label.textContent = name + ' (' + r.count + ')';
      var disp = document.createElement('input');
      disp.type = 'checkbox';
      disp.className = 'ms-legend-display';
      disp.id = 'ms-legend-cb-' + gi;
      disp.checked = !off;
      disp.title = 'Show ' + name + ' - checked, it is drawn, and Select, drag and Export take it; unchecked, it is not';
      disp.setAttribute('aria-label', 'Show ' + name);
      disp.addEventListener('change', function () { setFeatureDisplay(name, disp.checked); });
      // The row text is the box's label: a click on it toggles the box, and nothing else.
      label.htmlFor = disp.id;
      item.appendChild(swatch); item.appendChild(label); item.appendChild(disp);
      legend.appendChild(item);
    });
    addMovesRow(legend);
  }

  /** The list's last row: the moves between the lines (MOVES_OFF), where the file has any. */
  function addMovesRow(legend) {
    var n = doc && doc.kind === 'toolpath' && doc.parsed && doc.parsed.motions ? doc.parsed.motions.length : 0;
    if (!n) return;
    var item = document.createElement('div');
    item.className = 'ms-moves-item' + (MOVES_OFF ? ' dim' : '');
    item.setAttribute('role', 'listitem');
    var swatch = document.createElement('div');
    swatch.className = 'ms-swatch ms-swatch-moves';
    var label = document.createElement('label');
    label.className = 'ms-legend-label';
    label.textContent = 'Moves (' + n + ')';
    var disp = document.createElement('input');
    disp.type = 'checkbox';
    disp.className = 'ms-moves-display';
    disp.id = 'ms-legend-moves';
    disp.checked = !MOVES_OFF;
    disp.title = label.title = 'The moves between the lines, on the layer being played: travels (dashed), wipes (violet), a red dot where the filament was drawn back and a green one where it was primed. Unchecked, only the nozzle and its lines are drawn.';
    disp.setAttribute('aria-label', 'Show moves');
    disp.addEventListener('change', function () { setMovesDisplay(disp.checked); });
    label.htmlFor = disp.id;
    item.appendChild(swatch); item.appendChild(label); item.appendChild(disp);
    legend.appendChild(item);
  }
  function setMovesDisplay(on) {
    var wasOn = !MOVES_OFF;
    if (wasOn === !!on) return;
    pushStep(function () { if (!doc || MOVES_OFF === !wasOn) return false; setMovesDisplay(wasOn); return true; });
    keepMoves(on);
    buildLegend();
    drawScrub();
  }
  function keepMoves(on) {
    MOVES_OFF = !on;
    try { localStorage.setItem('nso.gscope.moves', on ? '1' : '0'); } catch (e) {}
  }

  /* The Colour by box: shown on a slice, set to what is used */
  function syncColourBy() {
    var sel = $('ms-colour-by'), title = $('ms-legend-title');
    if (sel) {
      sel.hidden = !(doc && doc.kind === 'toolpath');
      sel.value = COLOUR_BY;
      if (!sel.dataset.wired) {
        sel.dataset.wired = '1';
        sel.addEventListener('change', function () { setColourBy(sel.value); });
      }
    }
    if (title) title.textContent = byFilament() ? 'Filaments' : 'Features';
  }
  function setColourBy(how) {
    COLOUR_BY = how === 'filament' ? 'filament' : 'feature';
    try { localStorage.setItem('nso.gscope.colourBy', COLOUR_BY); } catch (e) {}
    if (COLOUR_BY === 'feature') FIL_OFF = new Set();      /* nothing hidden that the list no longer shows */
    viewChanged();
    rescopeSelection();
    syncExportRow();
    var fs = docFilaments();
    if (COLOUR_BY === 'filament') say(fs.length > 1 ? fs.length + ' filaments: each move in its filament\'s colour' + (doc.parsed.meta.toolChanges.length ? ', ' + doc.parsed.meta.toolChanges.length + ' change' + (doc.parsed.meta.toolChanges.length === 1 ? '' : 's') + ' (the F marks on the layer slider)' : '') : 'One filament in this file');
  }
  /** The Filaments list: a row a filament - its swatch (the file's own colour), slot, name, grams, moves - and its checkbox */
  function buildFilamentLegend(legend) {
    var counts = {};
    doc.segments.forEach(function (sg) { counts[sg.fil] = (counts[sg.fil] || 0) + 1; });
    docFilaments().forEach(function (f, k) {
      if (!counts[k]) return;
      var off = FIL_OFF.has(k);
      var item = document.createElement('div');
      item.className = 'ms-legend-item' + (off ? ' dim' : '');
      item.dataset.group = 'filament-' + k;
      item.setAttribute('role', 'listitem');
      var swatch = document.createElement('div');
      swatch.className = 'ms-swatch ms-swatch-fil';
      swatch.style.background = '#' + ('000000' + filColour(k).toString(16)).slice(-6);
      var label = document.createElement('label');
      label.className = 'ms-legend-label';
      var nm = f.name ? f.name.replace(/\s*@.*$/, '') : '';
      label.textContent = (k + 1) + (nm ? ' \u00b7 ' + nm : '') + (f.grams != null ? ' \u00b7 ' + f.grams.toFixed(2) + ' g' : '') + ' (' + counts[k] + ')';
      label.title = (f.name || 'Filament ' + (k + 1)) + (f.colour ? ', ' + f.colour : '');
      var disp = document.createElement('input');
      disp.type = 'checkbox';
      disp.className = 'ms-legend-display';
      disp.id = 'ms-legend-fil-' + k;
      disp.checked = !off;
      disp.title = 'Show filament ' + (k + 1) + ' - checked, its moves are drawn, and Select, drag and Export take them; unchecked, they are not';
      disp.setAttribute('aria-label', 'Show filament ' + (k + 1));
      disp.addEventListener('change', function () { setFilamentDisplay(k, disp.checked); });
      label.htmlFor = disp.id;
      item.appendChild(swatch); item.appendChild(label); item.appendChild(disp);
      legend.appendChild(item);
    });
    addMovesRow(legend);
  }
  function setFilamentDisplay(k, on) {
    if (!doc) return;
    var wasOn = !FIL_OFF.has(k);
    if (wasOn !== !!on) pushStep(function () { if (!doc || FIL_OFF.has(k) === !wasOn) return false; setFilamentDisplay(k, wasOn); return true; });
    if (on) FIL_OFF.delete(k); else FIL_OFF.add(k);
    viewChanged();
    rescopeSelection();
    syncExportRow();
  }

  function featureColor(name, i) {
    var G = window.NSOGcodeLines;
    return G && G.colorForFeature ? G.colorForFeature(name) : OBJECT_COLORS[i % OBJECT_COLORS.length];
  }

  /** The Display check of one line type: shown or hidden, on both plates. */
  function setFeatureDisplay(name, on) {
    if (!doc) return;
    if (on === undefined) on = FEATURE_OFF.has(name);
    var wasOn = !FEATURE_OFF.has(name);
    if (wasOn !== !!on) pushStep(function () { if (!doc || FEATURE_OFF.has(name) === !wasOn) return false; setFeatureDisplay(name, wasOn); return true; });
    if (on) FEATURE_OFF.delete(name); else FEATURE_OFF.add(name);
    viewChanged();
    rescopeSelection();
    syncExportRow();
  }

  // --- viewport interaction -------------------------------------------------

  // ===========================================================================
  // Selecting: a click in the view, and the card's REGION row
  // ===========================================================================
  //
  // The view's own gesture is the piece (it was SELECT > Piece): hover outlines
  // it, a click isolates it (what is not it goes out of the view; click it
  // again, or press Escape, and it is whole again), a drag copies it onto the
  // other plate (a piece dragged onto a plate is moved). A press on bare plate -
  // nothing to take - orbits. The card's REGION row arms the capture box
  // (mode 'select', its button #ms-mode-select): a click places a box and does
  // nothing else (item 7). The other ways in that SELECT had went to their new
  // homes (docs/GSCOPE.md item 12): a line type is the Features list, a layer
  // is the slider and Take band, a single move is read out on hover.

  var MODES = ['piece', 'select'];   // 'select' is Region (its id, ms-mode-select, is older than its name)
  var MODE_ALIAS = { orbit: 'piece', region: 'select' };

  /** REGION needs something to box. */
  function modeAvailable(m) {
    return m === 'piece' || !!doc;
  }

  function setMode(newMode) {
    newMode = MODE_ALIAS[newMode] || newMode;
    if (MODES.indexOf(newMode) < 0 || !modeAvailable(newMode)) newMode = 'piece';
    var wasMode = mode;
    mode = newMode;
    if (newMode === 'select' && wasMode !== 'select') pushStep(disarmRegion);
    var b = $('ms-mode-select');
    if (b) {
      b.classList.toggle('active', mode === 'select');
      b.setAttribute('aria-pressed', String(mode === 'select'));
      setDisabled(b, !modeAvailable('select'));
    }
    var note = $('ms-region-note');
    if (note) note.hidden = mode !== 'select';
    var hint = $('ms-hint-badge');
    if (hint) hint.textContent = '';
    clearHover();
  }

  /** Escape with REGION armed and nothing else to undo: disarmed. True if it was armed. */
  function disarmRegion() {
    if (mode !== 'select') return false;
    setMode('piece');
    return true;
  }

  function ndc(e) {
    var rect = view.renderer.domElement.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    ];
  }

  /* WHEEL ZOOM TOWARD THE CURSOR - the main viewport's (#154), on G-scope's
     own OrbitControls. three 0.147 has no zoomToCursor, so the wheel is taken
     before OrbitControls' own handler sees it: a capture listener on the host
     (the canvas's parent), for wheels over the canvas only, that stops the
     event there. OrbitControls' zoom stays ON, because its middle-drag and
     two-finger dolly hang off the same enableZoom - those still dolly about
     the target, as before.

     Each step scales the camera AND the target about the point under the
     cursor (app-core.js's dollyAbout, shared with the main viewport), so that
     point keeps its pixel exactly; the view direction never changes. The step
     is OrbitControls' own (0.95 per wheel event, either sign of deltaY), and
     its own limits apply - minDistance / maxDistance on the camera-to-target
     distance, 0 and Infinity here, so still no floor and no ceiling.

     The point is the first DRAWN thing of the document under the cursor (its
     lines, solid, detected features, the isolated detail or the highlight):
     a visible object with a visible material, at a point its clipping planes
     keep. A line counts within the same zoom-tracking reach a line pick uses.
     Failing that, the bed's plane (y = 0) where the bed grid is drawn; failing
     both, the target - which is the zoom this replaced. */
  function drawnAt(hit) {
    var o = hit.object;
    if (!(o.isMesh || o.isLine) || !nsoVisibleInScene(o)) return false;
    var mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!mats.some(function (m) { return m && m.visible; })) return false;
    var m = mats[0] || {};
    var planes = (m.clippingPlanes || []).concat(view.renderer.clippingPlanes || []);
    return planes.every(function (pl) { return pl.distanceToPoint(hit.point) >= -1e-6; });
  }

  function wheelAnchor(clientX, clientY) {
    var v = view, rect = v.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var rc = v.wheelRaycaster;
    rc.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1,
                                       -((clientY - rect.top) / rect.height) * 2 + 1), v.camera);
    rc.near = v.camera.near;
    rc.far = v.camera.far;
    rc.params.Line.threshold = Math.max(0.05, v.camera.position.distanceTo(v.controls.target) * 0.006);
    // every plate: what is drawn on any, then any floor
    var others = [];
    livePlates().forEach(function (n) { if (n !== plateName) others = others.concat(plateGroups(n)); });
    var hits = rc.intersectObjects([v.overviewGroup, v.detailGroup, v.highlightGroup].concat(others), true);
    for (var i = 0; i < hits.length; i++) {
      // ray.at(distance), not hit.point: on the ray itself, so the pixel holds
      if (drawnAt(hits[i])) return rc.ray.at(hits[i].distance, new THREE.Vector3());
    }
    var g = rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    if (g && v.grid && nsoVisibleInScene(v.grid) && g.distanceTo(rc.ray.origin) <= v.camera.far && Math.abs(g.z) <= plateSide / 2 &&
        livePlates().some(function (n) { return Math.abs(g.x - plateOffset(n)) <= plateSide / 2; })) return g;
    return null;
  }

  function onWheel(e) {
    var v = view, c = v.controls;
    if (e.target !== v.renderer.domElement) return;
    // What OrbitControls' own handler would ignore, it is left to ignore: the
    // controls off (a box handle drag) or a button held (an orbit, pan or
    // middle-drag dolly in progress).
    if (!c.enabled || !c.enableZoom || e.buttons) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.deltaY) return;
    var step = Math.pow(0.95, c.zoomSpeed);
    followByHand();
    var anchor = wheelAnchor(e.clientX, e.clientY) || c.target.clone();
    c.dispatchEvent({ type: 'start' });
    dollyAbout(v.camera, c, anchor, e.deltaY < 0 ? step : 1 / step, c.minDistance, c.maxDistance);
    c.dispatchEvent({ type: 'end' });
  }

  function wireViewport() {
    var v = view;
    var el = v.renderer.domElement;

    v.host.addEventListener('wheel', onWheel, { capture: true, passive: false });

    /* Each orbit / pan / dolly drag first slides the target along the view
       line to the depth of what it grabs (app-core.js's reseatOrbitTarget,
       shared with the main viewport): a pan, the toolpath or floor under the
       pointer, which then follows the pointer exactly; an orbit, what is at
       the centre of the view. Without it, long bouts of wheel zoom, pan and
       orbit left the target far in front of the toolpath, and a pan crawled
       at a fraction of the pointer until Frame. The picture does not move. */
    installOrbitReseat(v.controls, el, function (p) {
      var rect = el.getBoundingClientRect();
      var at = p.pan ? wheelAnchor(p.x, p.y)
        : (wheelAnchor(rect.left + rect.width / 2, rect.top + rect.height / 2) || wheelAnchor(p.x, p.y));
      if (!at) return false;
      var c = v.controls;
      return reseatOrbitTarget(v.camera, c, at, Math.max(c.minDistance, v.camera.near * 2),
        Math.min(c.maxDistance, v.camera.far), null);
    });

    el.addEventListener('pointerdown', function (e) {
      v.mouseDownPos = [e.clientX, e.clientY];
      v.hookTook = false;
      // The box handles are left-button grabs; a right press is the pan.
      if (e.button !== 0 || !balls.length) return;
      var p = ndc(e);
      v.dragRaycaster.setFromCamera(new THREE.Vector2(p[0], p[1]), v.camera);

      // A dot, in any mode, whatever stands in front of it (item 8), picked on
      // screen as it is drawn (dotAt): the centre (move) > the top (thickness) >
      // the corner (X and Y). Then, REGION armed, the box's face.
      var dot = dotAt(e);
      if (dot && dot.type === 'move') {
        var i1 = dot.ballIndex;
        v.dragState = { type: 'move', ballIndex: i1 };
        v.controls.enabled = false;
        var d1 = new THREE.Vector3();
        v.camera.getWorldDirection(d1);
        v.resizePlane.setFromNormalAndCoplanarPoint(d1, balls[i1].point);
        return;
      }
      if (dot && dot.type === 'resizeH') {
        v.dragState = { type: 'resizeH', ballIndex: dot.ballIndex };
        v.controls.enabled = false;
        return;
      }
      // The corner dot: drag it across a horizontal plane at the corner's own
      // height, and the footprint's X and Y half-extents follow the pointer
      // independently. The box stays centred, as every other resize keeps it.
      if (dot && dot.type === 'resizeXY') {
        var i2 = dot.ballIndex;
        v.dragState = { type: 'resizeXY', ballIndex: i2 };
        v.controls.enabled = false;
        v.resizePlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), cornerPoint(balls[i2]));
        return;
      }
      if (mode !== 'select') return;
      // Not recursive: the box's edge lines are a child of boxMesh, and at the
      // raycaster's 1 mm Line threshold a press near any edge hit THEM first -
      // no box owns that object, so the drag indexed balls[-1] and threw.
      // (The reference tool has the same fault.)
      var surfaceHits = v.dragRaycaster.intersectObjects(balls.map(function (b) { return b.boxMesh; }), false);
      if (surfaceHits.length > 0) {
        var i3 = balls.findIndex(function (b) { return b.boxMesh === surfaceHits[0].object; });
        // The footprint's proportion, fixed for the drag (see resizeR below).
        var m3 = Math.max(balls[i3].rx, balls[i3].ry);
        // Not live until it travels past the slop: a press inside the box that is
        // let go in place is a click (it isolates - item 7), and a hand's jitter
        // on the way must not resize the box first.
        v.dragState = { type: 'resizeR', ballIndex: i3, fx: balls[i3].rx / m3, fy: balls[i3].ry / m3,
                        r0: m3, x0: e.clientX, y0: e.clientY, d0: 0 };
        v.controls.enabled = false;
        var d3 = new THREE.Vector3();
        v.camera.getWorldDirection(d3);
        v.resizePlane.setFromNormalAndCoplanarPoint(d3, balls[i3].point);
        return;
      }
      v.dragState = null;
    });

    window.addEventListener('pointermove', function (e) {
      if (!v.dragState || !isOpen()) return;
      var ball = balls[v.dragState.ballIndex];
      if (!ball) return;
      var p = ndc(e);
      v.dragRaycaster.setFromCamera(new THREE.Vector2(p[0], p[1]), v.camera);

      if (v.dragState.type === 'resizeH') {
        // vertical-only drag: a plane whose normal is the camera direction
        // flattened onto the horizontal
        var toCam = v.camera.position.clone().sub(ball.point); toCam.y = 0; toCam.normalize();
        var vertPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(toCam, ball.point);
        var hp = new THREE.Vector3();
        if (!v.dragRaycaster.ray.intersectPlane(vertPlane, hp)) return;
        ball.h = Math.max(0.1, Math.min(15, Math.abs(hp.y - ball.point.y)));
        defaultH = ball.h;
        updateBoxTransform(ball);
        selectionSource = 'box';
        computeSelectionInfo();
        return;
      }

      var hit = new THREE.Vector3();
      if (!v.dragRaycaster.ray.intersectPlane(v.resizePlane, hit)) return;

      if (v.dragState.type === 'move') {
        ball.point.copy(hit);
        updateBoxTransform(ball);
        var cd = new THREE.Vector3();
        v.camera.getWorldDirection(cd);
        v.resizePlane.setFromNormalAndCoplanarPoint(cd, hit);
      } else if (v.dragState.type === 'resizeXY') {
        // corner resize, in the box's own frame: along it and across it
        var ax = boxAxes(ball), off = hit.clone().sub(ball.point);
        ball.rx = Math.max(0.3, Math.min(60, Math.abs(off.dot(ax.u))));
        ball.ry = Math.max(0.3, Math.min(60, Math.abs(off.dot(ax.w))));
        defaultRx = ball.rx; defaultRy = ball.ry;
        updateBoxTransform(ball);
      } else if (v.dragState.type === 'resizeR') {
        // footprint resize: horizontal distance only, and only once the press
        // has travelled past the slop (before that it is a click inside the
        // box). The footprint then scales with the pointer's distance from the
        // centre, from where the drag began - no jump to the press point. With
        // a rectangle the LARGER side follows and the other keeps the
        // proportion it had when the drag began, so a square stays a square and
        // a corner-drawn rectangle keeps its shape.
        var ds = v.dragState, rd = Math.hypot(hit.x - ball.point.x, hit.z - ball.point.z);
        if (!ds.d0) {
          if (Math.hypot(e.clientX - ds.x0, e.clientY - ds.y0) < pullSlop()) return;
          ds.d0 = Math.max(rd, 1e-3);
        }
        var flat = Math.max(0.3, Math.min(60, ds.r0 * rd / ds.d0));
        ball.rx = Math.max(0.3, flat * v.dragState.fx);
        ball.ry = Math.max(0.3, flat * v.dragState.fy);
        defaultR = Math.max(ball.rx, ball.ry);
        defaultRx = ball.rx; defaultRy = ball.ry;
        updateBoxTransform(ball);
      }
      selectionSource = 'box';
      computeSelectionInfo();
    });

    window.addEventListener('pointerup', function () {
      if (v.dragState) { v.dragState = null; v.controls.enabled = true; }
    });
    // Compare, Lasso: the loop follows the pointer, and is the pick when let go
    window.addEventListener('pointermove', lassoMove);
    window.addEventListener('pointerup', lassoEnd);
    window.addEventListener('pointercancel', function () { lassoDrop(); syncCompare(); });

    // No double-click here. G-scope has two exits, Back and Close, and a
    // double-click on the view is not one of them: it does nothing.

    // Pulling onto plate 2, and moving what is on it. The press is taken in the
    // capture phase, before OrbitControls sees it, only when it lands on the
    // selection (plate 1) or on a piece (plate 2); anywhere else the orbit has it.
    el.addEventListener('pointerdown', onPressCapture, true);
    /* (a click that picked or dragged a line in Line edit is that tool's alone) */
    el.addEventListener('click', function (e) { if (xe.eat) { xe.eat = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    window.addEventListener('pointermove', onPullMove);
    window.addEventListener('pointerup', onPullUp);
    window.addEventListener('pointercancel', onPullUp);
    window.addEventListener('keydown', onPullKey, true);

    el.addEventListener('pointerup', function (e) {
      if (!doc || v.dragState || !v.mouseDownPos) return;
      if (Math.hypot(e.clientX - v.mouseDownPos[0], e.clientY - v.mouseDownPos[1]) > 4) return;
      // A click hook (app-gscope-support.js's markers and supports) gets the
      // click first, in every mode: a marker is a thing you click, not a
      // region you box. A hook that takes the click returns true.
      var h = ndc(e);
      for (var hk = 0; hk < clickHooks.length; hk++) {
        try { if (clickHooks[hk](h[0], h[1], e)) { v.hookTook = true; return; } }
        catch (err) { console.error('[g-scope] click hook', err); }
      }
    });

    // Follow lets go of the camera once a press OrbitControls has taken moves it (a click that stays put does not)
    var held = false, from = null;
    v.controls.addEventListener('start', function () { held = true; from = null; });
    v.controls.addEventListener('end', function () { held = false; });
    window.addEventListener('pointermove', function (e) {
      if (!held || !followOn) return;
      if (!from) from = v.mouseDownPos || [e.clientX, e.clientY];
      if (Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 3) followByHand();
    }, true);

    // Hover: an outline of what a click would take.
    window.addEventListener('pointermove', onHoverMove);
    el.addEventListener('pointerleave', function () { hoverPending = null; clearHover(); });
  }

  // --- Isolate / Back -------------------------------------------------------

  /** Isolated: the selection alone is what is drawn. */
  function showingDetail() { return isolated; }

  /**
   * The selection's own moves / objects, drawn AS-IS - the same way the
   * overview draws them - into the detail group. Toolpath view: each move as
   * its line, in its feature's colour, exactly the overview's lines with
   * everything else taken away. Solid view: the selection's own solid (what
   * Export as solid writes). Mesh: the objects' own triangles.
   */
  function buildDetail() {
    drawDirty = true;
    var v = view;
    clearGroup(v.detailGroup);
    if (!doc || !currentSelection.length) return;
    if (doc.kind === 'toolpath') {
      var keys = Object.keys(doc.groups || {});
      var colourOf = function (f) { return colorForGroup(f, Math.max(0, keys.indexOf(f))); };
      if (showLook) { showAttach(v.detailGroup); return; }
      var segs = currentSelection.filter(function (s) { return !CLEARED.has(s.id) && inMainRange(s); });
      if (renderMode === 'solid') {
        // A run the selection cuts is capped where the selection ends.
        if (byFilament()) {
          var fgd = {};
          segs.forEach(function (s) { if (!FIL_OFF.has(s.fil)) (fgd[s.fil] = fgd[s.fil] || []).push(s); });
          Object.keys(fgd).forEach(function (k) { var sdf = solidMeshes(fgd[k], function () { return filDrawColour(+k); }); Object.keys(sdf.meshes).forEach(function (f) { v.detailGroup.add(sdf.meshes[f]); }); });
          return;
        }
        var sd = solidMeshes(segs, colourOf);
        Object.keys(sd.meshes).forEach(function (k) { v.detailGroup.add(sd.meshes[k]); });
        return;
      }
      colourGroups(segs, colourOf).forEach(function (gr) {
        var feature = gr.feature;
        var mesh = lineMesh(gr.segs, gr.colour, feature === 'Travel');
        mesh.userData.feature = feature;
        v.detailGroup.add(mesh);
        if (trueWidth && feature !== 'Travel') {
          var rb = beadMesh(gr.segs, gr.colour);
          if (rb) { rb.userData.feature = feature; v.detailGroup.add(rb); }
        }
      });
      return;
    }
    var okeys = Object.keys(doc.groups || {});
    currentSelection.forEach(function (o) {
      var geo = soupGeometry(viewPositions(o.positions));
      var mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        color: colorForGroup(o.name, Math.max(0, okeys.indexOf(o.name))),
        metalness: 0.05, roughness: 0.4,
        clippingPlanes: clipPlanes()
      }));
      mesh.userData.feature = o.name;
      v.detailGroup.add(mesh);
    });
  }

  /**
   * Moves as line-segment positions in view space: toThree(x - cx, y - cy, z)
   * for each end, written straight into the array (a hover, a highlight or an
   * isolation of a whole slice is hundreds of thousands of them; a Vector3 per
   * end was a tenth of a second).
   */
  function segPositions(segs) {
    var out = new Float32Array(segs.length * 6), cx = doc.cx, cy = doc.cy;
    for (var i = 0, w = 0; i < segs.length; i++, w += 6) {
      var s = segs[i];
      out[w] = s.x0 - cx; out[w + 1] = s.z; out[w + 2] = -(s.y0 - cy);
      out[w + 3] = s.x1 - cx; out[w + 4] = s.z; out[w + 5] = -(s.y1 - cy);
    }
    return out;
  }

  /**
   * Extrusion moves as beads, in view space, the way Bambu Studio draws a slice:
   * each bead a hexagonal section (a flat top, widest at mid-height, its bottom
   * resting on the layer below) `width` across and `height` tall, top at the
   * nozzle Z. Moves the nozzle printed without stopping (the parser's `run`,
   * consecutive in the file, end to start) are one swept body whose joints are
   * mitred, so a corner has no notch; a bead that stops, or turns back by more
   * than 100 degrees (an infill turnaround), ends in a point instead. One indexed
   * mesh a feature, built for looking at - not the solid Export writes
   * (NSOGcodeSolid). Drawn beneath the move's own line (pushed back by a polygon
   * offset, so the line wins where they meet). Not pickable: a pick is the line's.
   */
  var BEAD_PROFILE = [[-1, -0.5], [-0.55, 0], [0.55, 0], [1, -0.5], [0.55, -1], [-0.55, -1]];   // (across, down) in half-widths / heights
  var BEAD_TURN_BREAK = -0.17;      // cos 100 deg: a sharper turn than this ends the bead
  /* A BEAD'S END IS BLUNT (the owner, 2026-12-19: wave strands' ends "look like sawtooth points"): a strand stops as a rounded blob, not a
     point. Each end is a short chamfer - the section shrunk to BEAD_END_SHRINK of itself, BEAD_END_LEN half-widths on - and a flat face, so
     ends side by side (a wave band's edge, a row of infill turns) read as the straight edge they print, not a row of teeth. */
  var BEAD_END_LEN = 0.6, BEAD_END_SHRINK = 0.7;

  function beadMesh(segs, color) {
    var P = BEAD_PROFILE, NP = P.length, cx = doc.cx, cy = doc.cy;
    var pos = new Float32Array(segs.length * 26 * 3), idx = new Uint32Array(segs.length * 144);
    var nv = 0, ni = 0;

    function vert(x, y, z) { pos[nv * 3] = x - cx; pos[nv * 3 + 1] = z; pos[nv * 3 + 2] = -(y - cy); return nv++; }

    function emit(ch) {
      var m = ch.length, first = nv, k, j;
      for (k = 0; k <= m; k++) {
        var a = k > 0 ? ch[k - 1] : null, b = k < m ? ch[k] : null;
        var s0 = b || a, px = k < m ? b.x0 : a.x1, py = k < m ? b.y0 : a.y1;
        var mx, my, scale = 1, w, h;
        if (a && b) {
          mx = -(a.uy + b.uy); my = a.ux + b.ux;
          var l = Math.sqrt(mx * mx + my * my) || 1;
          mx /= l; my /= l;
          scale = 1 / Math.max(0.5, mx * -a.uy + my * a.ux);
          w = (a.w + b.w) / 2; h = (a.h + b.h) / 2;
        } else { mx = -s0.uy; my = s0.ux; w = s0.w; h = s0.h; }
        var hw = w / 2 * scale;
        for (j = 0; j < NP; j++) vert(px + mx * P[j][0] * hw, py + my * P[j][0] * hw, s0.z + P[j][1] * h);
      }
      for (k = 0; k < m; k++) {
        var r0 = first + k * NP, r1 = r0 + NP;
        for (j = 0; j < NP; j++) {
          var j2 = (j + 1) % NP;
          idx[ni++] = r0 + j; idx[ni++] = r0 + j2; idx[ni++] = r1 + j2;
          idx[ni++] = r0 + j; idx[ni++] = r1 + j2; idx[ni++] = r1 + j;
        }
      }
      // a blunt end at each end of the bead: a chamfer ring, then a flat face (a fan round its centre)
      var f = ch[0], l0 = ch[m - 1], last = first + m * NP;
      function endCap(ring, s, ex, ey, dir) {
        var nx = -s.uy, ny = s.ux, hw = s.w / 2, cx0 = ex + dir * s.ux * hw * BEAD_END_LEN, cy0 = ey + dir * s.uy * hw * BEAD_END_LEN;
        var zc = s.z - s.h / 2, r2 = nv;
        for (j = 0; j < NP; j++) vert(cx0 + nx * P[j][0] * hw * BEAD_END_SHRINK, cy0 + ny * P[j][0] * hw * BEAD_END_SHRINK, zc + (P[j][1] + 0.5) * s.h * BEAD_END_SHRINK);
        var c = vert(cx0, cy0, zc);
        for (j = 0; j < NP; j++) {
          var j2 = (j + 1) % NP;
          if (dir > 0) { idx[ni++] = ring + j; idx[ni++] = ring + j2; idx[ni++] = r2 + j2; idx[ni++] = ring + j; idx[ni++] = r2 + j2; idx[ni++] = r2 + j;
                         idx[ni++] = c; idx[ni++] = r2 + j; idx[ni++] = r2 + j2; }
          else { idx[ni++] = r2 + j; idx[ni++] = r2 + j2; idx[ni++] = ring + j2; idx[ni++] = r2 + j; idx[ni++] = ring + j2; idx[ni++] = ring + j;
                 idx[ni++] = c; idx[ni++] = r2 + j2; idx[ni++] = r2 + j; }
        }
      }
      endCap(first, f, f.x0, f.y0, -1);
      endCap(last, l0, l0.x1, l0.y1, 1);
    }

    var ch = [], prev = null, any = false;
    for (var i = 0; i < segs.length; i++) {
      var sg = segs[i], mv = sg.mv;
      var dx = sg.x1 - sg.x0, dy = sg.y1 - sg.y0, len = Math.sqrt(dx * dx + dy * dy);
      if (!(len > 1e-9) || !(mv.width > 0) || !(mv.height > 0)) continue;
      var u = { x0: sg.x0, y0: sg.y0, x1: sg.x1, y1: sg.y1, z: sg.z, w: mv.width, h: mv.height, ux: dx / len, uy: dy / len, mv: mv };
      var joins = prev && prev.mv.run != null && prev.mv.run === mv.run && mv.index === prev.mv.index + 1 &&
        Math.abs(u.x0 - prev.x1) < 1e-6 && Math.abs(u.y0 - prev.y1) < 1e-6 && u.z === prev.z &&
        prev.ux * u.ux + prev.uy * u.uy >= BEAD_TURN_BREAK;
      if (!joins && ch.length) { emit(ch); ch = []; }
      ch.push(u); prev = u; any = true;
    }
    if (ch.length) emit(ch);
    if (!any) return null;
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos.slice(0, nv * 3), 3));
    geo.setIndex(new THREE.BufferAttribute(idx.slice(0, ni), 1));
    // the scene's ambient light is 1.0 (solidMeshes), so the base colour comes down to leave the directional light room to shade the faces apart
    var mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).multiplyScalar(0.6), metalness: 0.05, roughness: 0.5, flatShading: true,
      side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
    }));
    mesh.userData.bead = true;
    mesh.raycast = function () {};
    return mesh;
  }

  /** Moves as line segments, the overview's own way of drawing them. */
  function lineMesh(segs, color, faint) {
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(segPositions(segs), 3));
    var mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      color: color, transparent: !!faint, opacity: faint ? 0.35 : 1.0
    }));
    mesh.userData.segs = segs;
    return indexLines(mesh);
  }

  /**
   * What is drawn, from the isolation:
   *   not isolated   the whole view, the selection highlighted
   *   isolated       the selection alone, as-is (detail group)
   */
  function applyDisplay() {
    drawDirty = true;
    var v = view;
    if (!v) return;
    var detail = showingDetail();
    v.detailGroup.visible = detail;
    v.overviewGroup.visible = !detail;
    v.highlightGroup.visible = !detail;
    var unit = doc && doc.kind === 'toolpath' ? 'segments' : 'object(s)';
    badge(detail ? 'Detail: ' + currentSelection.length + ' ' + unit : plateBadge());
    syncCardRows();
    applyFeatureVisibility();
  }

  /** The card's REGION and WHOLE PART buttons: what each can do now. */
  function syncCardRows() {
    setDisabled($('ms-btn-isolate'), isolated || !balls.length);
    setDisabled($('ms-btn-clear'), !balls.length);
    setDisabled($('ms-btn-back'), !isolated);
  }

  /**
   * A control switched off. One that had the keyboard hands it to the panel: a
   * disabled button drops its focus to the page, and Escape - the panel's -
   * would then reach nothing (Isolate pressed, then Escape, did nothing; the
   * last box Escaped away with EXPORT focused, and its rows emptied, did the
   * same). Every control G-scope switches off goes through here.
   */
  function setDisabled(el, off) {
    if (!el || el.disabled === !!off) return;
    var panel = $('microscope');
    if (off && document.activeElement === el && panel && panel.focus) panel.focus();
    el.disabled = !!off;
  }

  function isolate(opts) {
    if (!currentSelection.length) return false;
    var wasIsolated = isolated;
    isolated = true;
    if (!wasIsolated) pushStep(unIsolate);
    buildDetail();
    // Isolate shows the selection alone, turned to it (fitView: the same
    // viewing angle, the selection filling the frame). A redraw under a
    // filter or a changed selection passes keepCamera and moves nothing.
    if (!(opts && opts.keepCamera)) fitView(selectionBox());
    applyDisplay();
    return true;
  }

  function back() {
    isolated = false;
    clearGroup(view.detailGroup);
    normalView();                 // the whole part again; Back is the way out
    applyDisplay();
  }

  // `loop` is a generation counter, not a boolean. Closing sets `running`
  // false, but a frame already scheduled fires AFTER that - and if the panel
  // is reopened before it does, a plain boolean would let it reschedule
  // alongside the new loop and leave two running. Each loop carries the
  // generation it was started at and stops as soon as that is not the current
  // one, so a reopen can never end up with two.
  var loop = 0;

  /* DRAW ON CHANGE. This loop used to draw every frame for as long as G-scope
     was open - 746,000 triangles with MSAA, 60 times a second, on a laptop
     GPU that also blurs every translucent panel over the canvas
     (backdrop-filter) each time the canvas changes. A page left on a big
     slice then starved: a click on a fold toggle took minutes to answer.
     A frame is drawn when the camera moved (damping included), when the view
     was told it changed (drawDirty: applyDisplay, buildDetail, fitView,
     normalView, viewChanged, resize), while input is in progress (app-core.js
     holds that window open after every press, key, wheel, edit and hover over
     a canvas), when the panel's own DOM changed (a result landing writes its
     status or readout there), and once a second as a safety net for anything
     that moved the picture without saying so. ?render=always restores the old
     loop. */
  var GSCOPE_IDLE_DRAW_MS = 1000;
  var drawDirty = true, lastDrawAt = 0, domObserver = null;
  function wakeDraw() { drawDirty = true; }
  function watchPanelDom() {
    var panel = $('microscope');
    if (domObserver || !panel || typeof MutationObserver !== 'function') return;
    domObserver = new MutationObserver(wakeDraw);
    domObserver.observe(panel, { childList: true, characterData: true, subtree: true });
  }

  function animate(gen) {
    if (!view || !view.running || gen !== loop) return;
    requestAnimationFrame(function () { animate(gen); });
    followCam();
    var moved = view.controls.update() !== false;
    followClip();
    // The corner dot follows the camera round to the near corner, and every
    // dot keeps its least size on screen.
    balls.forEach(function (b) { b.cornerHandle.position.copy(cornerPoint(b)); dotsOnScreen(b); });
    var now = performance.now();
    if (drawDirty || moved || now - lastDrawAt >= GSCOPE_IDLE_DRAW_MS ||
        (typeof window.nsoInputActive === 'function' && window.nsoInputActive()) ||
        (typeof window.nsoRenderAlways === 'function' && window.nsoRenderAlways())) {
      drawDirty = false;
      lastDrawAt = now;
      view.renderer.render(view.scene, view.camera);
    }
  }

  function resize() {
    drawDirty = true;
    if (!view || !isOpen()) return;
    var w = view.host.clientWidth, h = view.host.clientHeight;
    if (!w || !h) return;
    view.camera.aspect = w / h;
    view.camera.updateProjectionMatrix();
    view.renderer.setSize(w, h);
  }

  // ===========================================================================
  // ===========================================================================
  //
  //   END REFERENCE TOOL, LIFTED
  //
  // ===========================================================================
  // ===========================================================================

  // ===========================================================================
  // Full-layer selection - the second mode
  // ===========================================================================
  //
  // Not the reference tool's; it has no such thing. This is NSO's own, and it
  // is not reimplemented here either: `NSOGcodeLines.movesAtZ()` is the same
  // call the Toolpath card's "This whole layer at one Z (all features)" scope
  // makes. Keyed on Z and not on the layer index, for the reason
  // docs/GCODE-TOOLPATH-IMPORT.md records - a bead hangs DOWN from the nozzle
  // Z, so testing a bead's span would pull every layer into its neighbour's.

  function layerCount() {
    return (doc && doc.kind === 'toolpath' && doc.parsed) ? doc.parsed.layers.length : 0;
  }

  /** Select every move at layer `li`'s printing height, whatever printed it. */
  function selectLayer(li) {
    if (!doc || doc.kind !== 'toolpath') {
      say('This file has no layers - a plain STL or 3MF is not sliced', true);
      return [];
    }
    var G = window.NSOGcodeLines;
    var n = layerCount();
    if (!(li >= 0 && li < n)) { say('Layer ' + li + ' is not in this file', true); return []; }
    var win = G.layerZWindow(doc.parsed, li);
    var wanted = G.movesInZWindow(doc.parsed.moves, win);
    var keep = {};
    wanted.forEach(function (m) { keep[m.index] = 1; });
    doc.layerIndex = li;
    setSelection(doc.segments.filter(function (s) { return keep[s.mv.index] === 1; }), 'layer');
    return currentSelection;
  }

  // ===========================================================================
  // G-scope: the selection seam, the view filters, line picking and the layer
  // range
  // ===========================================================================
  //
  // THE SELECTION IS ONE THING. Whatever produced it - a capture box, a whole
  // layer, a picked line, "everything shown" - it is an array of segments
  // (toolpath) or of objects (mesh), and it reaches the rest of the view
  // through setSelection() and nowhere else. Isolate, the highlight, both
  // exports and a pull read `currentSelection`; none of them knows or asks which
  // control made it. docs/GCODE-MICROSCOPE.md, "The selection seam", is where
  // a future support-generation step plugs in.

  function setSelection(items, source) {
    currentSelection = items || [];
    selectionSource = source || selectionSource;
    if (selectionSource !== 'line') lineCursor = -1;
    if (doc) describeSelection();
    syncExportRow();
    refreshHighlightSoon();
    // Isolated, the view IS the selection: a box dragged, a line stepped,
    // redraws it. One rebuild per frame, however many steps a drag makes.
    if (isolated) isolateRedrawSoon();
    if (cmpPick && selectionSource === 'pick' && currentSelection.length) setTimeout(comparePicked, 0);
    if (!selectionListeners.length) return;
    var region = selectionRegion();
    selectionListeners.forEach(function (fn) {
      try { fn(region); } catch (err) { console.error('[g-scope] selection listener', err); }
    });
  }

  /**
   * The current selection as a plain description, in the file's own Z-up
   * millimetres: what a consumer of the selection reads. Moves carry the
   * parsed move records (x0 y0 x1 y1 z width height feature layer index), so
   * nothing downstream has to know about the view's segment wrappers.
   */
  function selectionRegion() {
    if (!doc || !currentSelection.length) return null;
    var lo = Infinity, hi = -Infinity;
    var out = {
      kind: doc.kind,
      source: doc.source || 'file',
      document: doc.name,
      by: selectionSource,
      boxes: gcodeBoxes(),
      zBand: null
    };
    if (doc.kind === 'toolpath') {
      out.moves = currentSelection.map(function (s) {
        if (s.z - s.mv.height < lo) lo = s.z - s.mv.height;
        if (s.z > hi) hi = s.z;
        return s.mv;
      });
    } else {
      out.objects = currentSelection.map(function (o) {
        if (o.bounds.minZ < lo) lo = o.bounds.minZ;
        if (o.bounds.maxZ > hi) hi = o.bounds.maxZ;
        return { name: o.name, positions: o.positions, placedIndex: o.placedIndex, sourceId: o.sourceId,
                 detected: o.detected || null };
      });
    }
    out.zExtent = [lo, hi];
    out.zBand = zBandMm();
    return out;
  }

  // --- view filters -----------------------------------------------------------

  // The slider's top handle moves between layers as well as along them: with zr.part
  // under 1, layer zr.hi is only part drawn - its first `part` of the moves, in print
  // order. inMainRange is every whole layer (what the overview and the isolation are
  // built from, rebuilt only when a layer is crossed); inZRange adds the part layer's
  // drawn moves (what the rest of G-scope counts as shown: Take band, Measure, hover).
  function inMainRange(s) { return !zr || (s.zi >= zr.lo && (zr.part < 1 ? s.zi < zr.hi : s.zi <= zr.hi) && subIn(s)); }

  /* THE LEVELS INSIDE A LAYER (the owner, 2026-12-26: the wave and its floors, the cascade's phases - "they're all in one glued stack ...
     they don't separate in play, or during scrubbing the bar at all. The only way I can see what's inside the brick is to press play and
     catch a few strips of it"). A line laid above its own layer - a wave's tie, a floor, a cascade's strip - stays in that layer (zLevel:
     the slider and Play go by it, so the climbing plays in the file's order), which is why the slider cannot part them. So the slider's top
     layer, when it holds lines at more than one height, can be shown a level at a time: one level alone, or up to one. It is a filter on
     what is drawn of that layer and nothing else - the bar and Play run what is left of it, in print order. */
  var sub = null, subKept = null;      /* sub: { doc, zi, k, mode: 'only' | 'upto' } */
  function subBin(z) { return Math.round(z * 50); }      /* 0.02 mm: a level's lines are at one height */
  /** The heights the lines of layer `zi` are laid at, bottom up: [{ z, n, feature (the most of it, by length) }]. */
  function subLevels(zi) {
    if (!doc || doc.kind !== 'toolpath') return [];
    if (subKept && subKept.segs === doc.segments && subKept.zi === zi) return subKept.levels;
    var by = {};
    layerSegs(zi).forEach(function (s) {
      if (s.feature === 'Travel') return;
      var b = subBin(s.z), e = by[b] || (by[b] = { z: s.z, n: 0, len: {} });
      e.n++; e.len[s.feature] = (e.len[s.feature] || 0) + Math.hypot(s.x1 - s.x0, s.y1 - s.y0);
    });
    var levels = Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).map(function (b, i) {
      var e = by[b], f = Object.keys(e.len).sort(function (x, y) { return e.len[y] - e.len[x]; })[0];
      return { bin: b, z: e.z, n: e.n, feature: f, i: i };
    });
    var at = {};
    levels.forEach(function (l) { at[l.bin] = l.i; });
    levels.at = at;
    subKept = { segs: doc.segments, zi: zi, levels: levels };
    return levels;
  }
  function subOn() { return !!(sub && doc && sub.doc === doc && zr && sub.zi === zr.hi); }
  function subKey() { return subOn() ? sub.zi + ':' + sub.k + ':' + sub.mode : ''; }
  /** Is this line of the level(s) shown? Every line is, off the slider's top layer or with every level shown. */
  function subIn(s) {
    if (!subOn() || s.zi !== sub.zi || s.feature === 'Travel') return true;
    var i = subLevels(sub.zi).at[subBin(s.z)];
    return sub.mode === 'only' ? i === sub.k : i <= sub.k;
  }
  /** Show level `k` (0: the lowest) of the slider's top layer - alone or up to it - or, with null, every level. */
  function subSet(k, mode) {
    if (!doc || doc.kind !== 'toolpath' || !zr) return;
    var lv = subLevels(zr.hi);
    if (k == null || lv.length < 2) sub = null;
    else sub = { doc: doc, zi: zr.hi, k: Math.max(0, Math.min(lv.length - 1, Math.round(k))), mode: mode === 'upto' ? 'upto' : mode === 'only' ? 'only' : (sub && subOn() ? sub.mode : 'only') };
    scrubKept = null;
    viewChangedSoon();
    syncBar();
    subSync();
  }
  function subSync() {
    var row = $('ms-lv');
    if (!row) return;
    var lv = doc && doc.kind === 'toolpath' && zr ? subLevels(zr.hi) : [];
    row.hidden = lv.length < 2;
    if (row.hidden) return;
    var on = subOn(), k = on ? sub.k : -1, mode = on ? sub.mode : (sub && sub.mode) || 'only';
    [['ms-lv-only', mode === 'only'], ['ms-lv-upto', mode === 'upto']].forEach(function (b) { var el = $(b[0]); if (el) el.setAttribute('aria-pressed', String(b[1])); });
    var al = $('ms-lv-all');
    if (al) al.setAttribute('aria-pressed', String(!on));
    setDisabled($('ms-lv-prev'), on && k <= 0);
    setDisabled($('ms-lv-next'), on && k >= lv.length - 1);
    var rd = $('ms-lv-read'), L = on ? lv[k] : null;
    if (rd) rd.textContent = !on ? 'Layer ' + (zr.hi + 1) + ' holds ' + lv.length + ' levels, Z ' + lv[0].z.toFixed(2) + ' - ' + lv[lv.length - 1].z.toFixed(2) + ': all shown'
      : mode === 'only' ? 'Level ' + (k + 1) + ' of ' + lv.length + ' alone: Z ' + L.z.toFixed(2) + ', ' + L.feature
      : 'Levels 1 - ' + (k + 1) + ' of ' + lv.length + ': up to Z ' + L.z.toFixed(2) + ', ' + L.feature;
  }

  function inZRange(s) {
    if (inMainRange(s)) return true;
    return !!zr && zr.part < 1 && s.zi === zr.hi && partIds().has(s.id);
  }

  /** The doc's moves by layer, in print order (built once a document). */
  var layerIndex = null;
  function layerSegs(zi) {
    if (!doc || doc.kind !== 'toolpath') return [];
    if (!layerIndex || layerIndex.segs !== doc.segments || layerIndex.n !== doc.segments.length) {
      var by = [];
      doc.segments.forEach(function (s) { (by[s.zi] = by[s.zi] || []).push(s); });
      layerIndex = { segs: doc.segments, n: doc.segments.length, by: by };
    }
    return layerIndex.by[zi] || [];
  }

  /** Layer `zi`'s moves that are drawn there: not cleared from view, and - isolated - the isolation's own. */
  var selIdsKept = null;
  function layerDrawn(zi) {
    var inSel = null;
    if (isolated) {
      if (!selIdsKept || selIdsKept.sel !== currentSelection || selIdsKept.n !== currentSelection.length) {
        selIdsKept = { sel: currentSelection, n: currentSelection.length, ids: new Set(currentSelection.map(function (s) { return s.id; })) };
      }
      inSel = selIdsKept.ids;
    }
    return layerSegs(zi).filter(function (s) { return !CLEARED.has(s.id) && (!inSel || inSel.has(s.id)) && subIn(s); });
  }

  var scrubKept = null, EMPTY_SET = new Set();
  /**
   * The layer under a part-way handle: its drawn moves in print order, how many of
   * them the handle has passed (`cut`), and their ids. Null when the handle sits on
   * a whole layer. Kept until the layer, the isolation or the cleared set changes.
   */
  function scrubTop() {
    if (!doc || doc.kind !== 'toolpath' || !zr || !(zr.part < 1)) return null;
    var sel = isolated ? currentSelection : null, selN = sel ? sel.length : 0, k = scrubKept;
    if (!k || k.segs !== doc.segments || k.zi !== zr.hi || k.sel !== sel || k.selN !== selN || k.cleared !== CLEARED.size || k.sub !== subKey()) {
      k = scrubKept = { segs: doc.segments, zi: zr.hi, sel: sel, selN: selN, cleared: CLEARED.size, sub: subKey(), list: layerDrawn(zr.hi), cut: -1, ids: null };
    }
    // the handle's place along the layer is a place in TIME: a long line takes the
    // track its print takes, travels and retractions too, so the nozzle never leaps
    var tl = playTimeline(k.list);
    k.t = Math.max(0, Math.min(1, zr.part)) * tl.T;
    var cut = tlMovesAt(tl, k.t);
    if (k.cut !== cut) { k.cut = cut; k.ids = null; }
    return k;
  }

  function partIds() {
    var t = scrubTop();
    if (!t) return EMPTY_SET;
    if (!t.ids) { t.ids = new Set(); for (var i = 0; i < t.cut; i++) t.ids.add(t.list[i].id); }
    return t.ids;
  }

  function segShown(s) {
    return !lineOff(s) && !CLEARED.has(s.id) && inZRange(s);
  }

  function objectShown(o) {
    if (HIDDEN.has(o.name)) return false;
    // a plate 2 piece whose every line type is switched off is not drawn
    if (o.moves && o.moves.length && o.moves.every(function (m) { return lineOff(m); })) return false;
    var band = zBandMm();
    if (!band || zRangeFull()) return true;
    return o.bounds.maxZ >= band[0] - 1e-6 && o.bounds.minZ <= band[1] + 1e-6;
  }

  /** Every object drawn right now, as the selection takes them. */
  function shownObjects() {
    if (!doc || doc.kind !== 'mesh') return [];
    return doc.objects.filter(objectShown);
  }

  /** Every segment drawn right now, in print order. */
  function shownSegments() {
    if (!doc || doc.kind !== 'toolpath') return [];
    return doc.segments.filter(segShown);
  }

  /**
   * shownSegments() for the hover, which asks on every move: kept until what
   * is drawn changes (the document, the Features list, what is cleared from
   * view, the slider), with each piece's share kept as it is first asked for.
   * Read only - a caller hands on a copy.
   */
  var shownKept = null;
  function shownMemo() {
    var key = [featureSig(), CLEARED.size, zr ? zr.lo + ':' + zr.hi + ':' + (zr.part < 1 ? 'p' + scrubTop().cut : '') : '', subKey()].join('/');
    if (!shownKept || shownKept.doc !== doc || shownKept.segs !== doc.segments || shownKept.cleared !== CLEARED || shownKept.key !== key) {
      shownKept = { doc: doc, segs: doc.segments, cleared: CLEARED, key: key, list: shownSegments(), byObj: new Map(), islands: new Map() };
    }
    return shownKept;
  }

  /**
   * The ISLAND a shown segment stands in: the lines of its piece (same OBJECT_ID) that touch it, layer on layer - one body
   * with its supports. A slicer may print many bodies under one id (Bambu's slice of supp_ref_2x is one merged STL: six heads
   * and every tree under OBJECT_ID 318), so a Compare pick by id alone took the whole plate. Lines touch when they pass
   * through the same ISLAND_CELL_MM cell on one layer, or neighbouring cells on layers up to ISLAND_DZ_MM below (a support's
   * own layers interleave with the part's). Kept with what is shown: lines switched off do not join islands.
   */
  var ISLAND_CELL_MM = 1, ISLAND_DZ_MM = 0.65;
  function islandOf(shown, sg) {
    // the piece is the head with its supports: NSO's slice prints each support as an object of its own (Bambu prints
    // a head's supports under the head's label), so its lines are grouped by headOf first, then split into islands
    var heads = headsOf(doc), key = headOf(heads, sg.obj);
    var kept = shown.islands.get((heads ? 'h' : 'o') + key);
    if (!kept) {
      var group = shown.list.filter(function (x) { return headOf(heads, x.obj) === key; });
      kept = { of: islandsOf(group), groups: new Map() };
      shown.islands.set((heads ? 'h' : 'o') + key, kept);
    }
    var root = kept.of.get(sg);
    if (root == null) return null;
    if (!kept.groups.has(root)) {
      var list = [];
      kept.of.forEach(function (r, s) { if (r === root) list.push(s); });
      kept.groups.set(root, list);
    }
    return kept.groups.get(root);
  }

  /**
   * OBJECT_ID -> the OBJECT_ID of the head it supports, for a slice whose supports are objects of their own (a Map, or
   * null when nothing says so): NSO's slice from the Supports card (the document's nsoPlateSlice: its labels name each
   * id's plate piece, and a support piece names its host) or from G-scope's Slice switch (pieceHeads, as it sliced).
   */
  function headsOf(d) {
    if (!d) return null;
    if (d.pieceHeads) return d.pieceHeads;
    var rec = d.nsoPlateSlice;
    if (!rec || !rec.labels || !rec.pieces) return null;
    if (d.headsKept && d.headsKept.rec === rec) return d.headsKept.map;
    var labelOf = {}, map = new Map();
    rec.labels.forEach(function (l) { labelOf[l.index] = l.id; });
    rec.labels.forEach(function (l) {
      var p = rec.pieces[l.index];
      if (!p || !p.support || p.hostSourceId == null) return;
      var h = rec.pieces.findIndex(function (q) { return q && !q.support && q.sourceId === p.hostSourceId; });
      if (h >= 0 && labelOf[h] != null) map.set(String(l.id), String(labelOf[h]));
    });
    d.headsKept = { rec: rec, map: map };
    return map;
  }
  /** The head an OBJECT_ID stands for: its host when it is a support, else itself (keys compared as strings). */
  function headOf(heads, obj) {
    var k = obj == null ? '' : String(obj);
    return heads && heads.has(k) ? heads.get(k) : k;
  }

  /** Map segment -> its island's number, for one piece's shown segments (union-find over a grid of cells per layer). */
  function islandsOf(segs) {
    var n = segs.length, par = new Int32Array(n), i;
    for (i = 0; i < n; i++) par[i] = i;
    function find(a) { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; }
    function join(a, b) { a = find(a); b = find(b); if (a !== b) par[a] = b; }
    var zs = [], seen = new Set();
    segs.forEach(function (s) { if (!seen.has(s.z)) { seen.add(s.z); zs.push(s.z); } });
    zs.sort(function (a, b) { return a - b; });
    var lvOf = new Map();
    zs.forEach(function (z, k) { lvOf.set(z, k); });
    var lv = new Int32Array(n), ord = [];
    for (i = 0; i < n; i++) { lv[i] = lvOf.get(segs[i].z); ord.push(i); }
    ord.sort(function (a, b) { return lv[a] - lv[b]; });
    var C = ISLAND_CELL_MM, cell = new Map(), OFF = 1024, W = 4096;
    function key(l, ix, iy) { return (l * W + ix) * W + iy; }
    ord.forEach(function (si) {
      var s = segs[si], l = lv[si];
      var len = Math.hypot(s.x1 - s.x0, s.y1 - s.y0), k = Math.max(1, Math.ceil(len / (C / 2)));
      for (var t = 0; t <= k; t++) {
        var ix = Math.floor((s.x0 + (s.x1 - s.x0) * t / k) / C) + OFF, iy = Math.floor((s.y0 + (s.y1 - s.y0) * t / k) / C) + OFF;
        var kk = key(l, ix, iy), o = cell.get(kk);
        if (o == null) cell.set(kk, si); else join(si, o);
        for (var b = 1; b <= 6 && l - b >= 0 && s.z - zs[l - b] <= ISLAND_DZ_MM; b++) {
          for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
            var q = cell.get(key(l - b, ix + dx, iy + dy));
            if (q != null) join(si, q);
          }
        }
      }
    });
    var out = new Map();
    for (i = 0; i < n; i++) out.set(segs[i], find(i));
    return out;
  }

  function clipPlanes() { return view ? view.clip : []; }

  /** Set the two clipping planes from the slider. Mesh documents only. */
  function applyClip() {
    if (!view) return;
    var lo = -1e9, hi = 1e9;
    if (doc && doc.kind === 'mesh' && zr && !zRangeFull()) {
      var band = zBandMm();
      lo = band[0] - 1e-4; hi = band[1] + 1e-4;
    }
    view.clip[0].constant = -lo;     // keep y >= lo  (three Y is the file's Z)
    view.clip[1].constant = hi;      // keep y <= hi
  }

  /** The legend, a clear or the slider changed what is shown: redraw it. */
  var viewPending = false, viewFull = false;
  function viewChanged() {
    drawDirty = true;
    if (!view || !doc) return;
    buildLegend();
    if (doc.kind === 'toolpath') {
      buildOverview();
      if (isolated) isolateRedraw();
      drawScrub();
    } else {
      applyClip();
      if (hasBeads(doc) && view.takeSig !== featureSig()) { buildOverview(); buildDetail_(); }
    }
    applyFeatureVisibility();
    refreshHighlight();
    syncZRangeUI();
    syncTakeBand();
    syncRenderRow();
    syncFilament();
  }
  /**
   * The top handle moved inside its layer: the whole layers below are as built, so
   * only the part layer is drawn again (a layer's worth of lines, not the piece's).
   */
  function viewScrub() {
    if (!view || !doc) return;
    drawScrub();
    applyFeatureVisibility();
    syncZRangeUI();
    syncTakeBand();
  }
  /** Coalesce a burst of slider moves into one redraw per frame. */
  function viewChangedSoon(partOnly) {
    if (!partOnly) viewFull = true;
    if (viewPending) return;
    viewPending = true;
    var run = function () { viewPending = false; var full = viewFull; viewFull = false; if (full) viewChanged(); else viewScrub(); };
    if (typeof requestAnimationFrame === 'function' && isOpen()) requestAnimationFrame(run); else run();
  }

  /**
   * Redraw the isolated selection in place after a filter or the selection
   * itself changed under it. Not a re-zoom: the camera and its mode stay.
   */
  function isolateRedraw() {
    if (!isolated) return;
    buildDetail();
    applyDisplay();
  }
  var isolatePending = false;
  function isolateRedrawSoon() {
    if (isolatePending) return;
    isolatePending = true;
    var run = function () { isolatePending = false; isolateRedraw(); };
    if (typeof requestAnimationFrame === 'function' && isOpen()) requestAnimationFrame(run); else run();
  }

  /**
   * One legend group alone: the "only" button. It both solos the view (every
   * other group hidden, and on a mesh every detector row off) and becomes the
   * selection - Export is offered right after, same as a picked line or a
   * capture box, with no separate "Select shown" required. Nothing is
   * isolated: the list stays up, and any row brings the rest back.
   * `selectVisible()` is what "Select shown" itself calls, so a plain click
   * here and a follow-up press of that button read the identical set - one
   * definition of "what is shown", not two.
   */
  function soloGroup(name) { return soloGroups([name]); }

  /** soloGroup() for several groups at once: these shown, every other one hidden, selected. */
  function soloGroups(names) {
    if (!doc) return false;
    var want = (names || []).filter(function (n) { return !!doc.groups[n]; });
    if (!want.length) return false;
    if (isolated) back();               // a new view filter: what was isolated is whole first
    if (doc.kind === 'toolpath') FEATURE_OFF = new Set(Object.keys(doc.groups).filter(function (g) { return want.indexOf(g) < 0; }));
    else HIDDEN = new Set(Object.keys(doc.groups).filter(function (g) { return want.indexOf(g) < 0; }));
    viewChanged();
    selectVisible();
    return true;
  }

  /**
   * A row was switched on or off: a mesh selection follows what is shown. A
   * box selection is taken again (a box catches only what is drawn), "Select
   * shown" stays everything shown, and anything else loses what was switched
   * off. So Export and Isolate always act on the parts and features the
   * list has on, never on one switched off after it was selected. A slice's
   * selection is left as it was, as it always has been.
   */
  function rescopeSelection() {
    if (!doc || doc.kind !== 'mesh') return;
    if (selectionSource === 'box') { if (balls.length) setSelection(selectByBox(), 'box'); return; }
    if (selectionSource === 'visible') { setSelection(shownObjects(), 'visible'); return; }
    var keep = shownObjects();
    var next = currentSelection.filter(function (o) { return keep.indexOf(o) >= 0; });
    if (next.length !== currentSelection.length) setSelection(next, selectionSource);
  }

  // ===========================================================================
  // Surface features (flange, handle, bracket, lid, hinge) are not G-scope's:
  // they live on the plate now (Subtract > Lift). G-scope's one list is the
  // slicer's line types - see "The Features list".
  // ===========================================================================

  /**
   * Clear the selection FROM VIEW. Hides it - a piece, a feature's lines, a
   * picked line - and stops there: no export, no plate change, no undo entry.
   * The card has no button for it (round 2c: its job is the corner CLEAR's);
   * it is the API's, view only, and deliberately not wired to anything that writes.
   */
  function clearFromView() {
    if (!doc || !currentSelection.length) return 0;
    var n = currentSelection.length;
    if (view && isolated) back();
    if (doc.kind === 'toolpath') {
      currentSelection.forEach(function (s) { CLEARED.add(s.id); });
    } else {
      currentSelection.forEach(function (o) { HIDDEN.add(o.name); });
    }
    removeAllBalls();
    setSelection([], selectionSource === 'line' ? 'line' : 'box');
    viewChanged();
    info('<b>' + n + ' ' + (doc.kind === 'toolpath' ? 'line(s)' : 'piece(s)') +
         '</b> cleared from view. Nothing was exported and the plate is unchanged.');
    return n;
  }

  /**
   * Check all (the Features list's head): every box checked - every line type
   * shown, Travel and Moves too - and nothing else. What was isolated stays isolated.
   */
  function checkAll() {
    if (!doc) return;
    FEATURE_OFF = new Set();
    FIL_OFF = new Set();
    keepMoves(true);
    viewChanged();
    rescopeSelection();
    syncExportRow();
  }

  /** Everything the filters leave on screen, as the selection. */
  function selectVisible() {
    if (!doc) return [];
    // isolated, what is shown IS the selection
    if (isolated && currentSelection.length) return currentSelection;
    removeAllBalls();
    if (doc.kind === 'toolpath') setSelection(shownSegments(), 'visible');
    else setSelection(shownObjects(), 'visible');
    return currentSelection;
  }

  // --- the selection highlight --------------------------------------------------

  var HIGHLIGHT_COLOR = 0xff3b30;       // the red the old Toolpath scrub used
  // Moves. A picked line or a handful reads best as its solid prism; a box
  // or a layer of hundreds reads as red lines, and costs a fraction as much
  // to rebuild on every step of a drag.
  var HIGHLIGHT_PRISM_CAP = 200;

  /** One highlight rebuild per frame, however many selection steps a drag makes. */
  var highlightPending = false;
  function refreshHighlightSoon() {
    if (highlightPending) return;
    highlightPending = true;
    var run = function () { highlightPending = false; refreshHighlight(); };
    if (typeof requestAnimationFrame === 'function' && isOpen()) requestAnimationFrame(run); else run();
  }

  /** The per-move prisms of `segs`, in view space. extrudeFlatLine, reused. */
  function prismMesh(segs, color) {
    var built = window.NSOGcodeLines.buildLineGeometry(segs.map(function (s) { return s.mv; }));
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(built.positions, 3));
    geo.translate(-doc.cx, -doc.cy, 0);
    geo.rotateX(-Math.PI / 2);            // the same (x,y,z) -> (x,z,-y) as toThree
    geo.computeVertexNormals();
    var mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: color, metalness: 0.05, roughness: 0.5
    }));
    mesh.userData.moveIds = built.moveIds;
    return mesh;
  }

  /**
   * `segs` swept into closed shells (NSOGcodeSolid.buildSolid), one three.js
   * mesh per feature, in view space. The chains are cached on the document,
   * so a slider step re-sweeps nothing it has swept before.
   */
  // Whole runs repeat (every overview redraw asks for the same ones), but a
  // capture-box drag cuts runs somewhere new on every step, and each cut is a
  // new key. Past this many the cache starts over rather than grow for the
  // session; `tabletop`, 202,877 moves, is 7,339 whole runs.
  var SOLID_CACHE_LIMIT = 40000;

  function solidCache() {
    if (doc.solidCache.size > SOLID_CACHE_LIMIT) doc.solidCache.clear();
    return doc.solidCache;
  }

  function solidMeshes(segs, colorOf) {
    var built = window.NSOGcodeSolid.buildSolid(segs.map(function (s) { return s.mv; }),
                                                { cache: solidCache() });
    var byF = {};
    built.shells.forEach(function (sh) {
      (byF[sh.feature] = byF[sh.feature] || []).push(sh);
    });
    var meshes = {};
    Object.keys(byF).forEach(function (f) {
      var n = 0;
      byF[f].forEach(function (sh) { n += sh.triCount * 9; });
      var pos = new Float32Array(n), at = 0;
      byF[f].forEach(function (sh) {
        pos.set(built.positions.subarray(sh.triStart * 9, (sh.triStart + sh.triCount) * 9), at);
        at += sh.triCount * 9;
      });
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.translate(-doc.cx, -doc.cy, 0);
      geo.rotateX(-Math.PI / 2);          // the same (x,y,z) -> (x,z,-y) as toThree
      geo.computeVertexNormals();
      // The scene's ambient light is 1.0, which drives a light feature colour
      // to white on every face alike and draws a solid as a flat silhouette.
      // Taking the base colour down leaves the directional light room to
      // shade the walls apart from the tops, so the solid reads as one.
      var mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        color: new THREE.Color(colorOf(f)).multiplyScalar(0.55), metalness: 0.05, roughness: 0.5
      }));
      mesh.userData.feature = f;
      mesh.userData.solid = true;
      meshes[f] = mesh;
    });
    return { meshes: meshes, built: built };
  }

  // A solid highlight past this many moves falls back to red lines, as the
  // prism highlight does past HIGHLIGHT_PRISM_CAP. Higher, because a sweep is
  // cheaper per move than a prism and its chains are cached.
  var HIGHLIGHT_SOLID_CAP = 20000;

  function refreshHighlight() {
    if (!view) return;
    var g = view.highlightGroup;
    clearGroup(g);
    Object.keys(view.overviewMeshes).forEach(function (k) {
      var m = view.overviewMeshes[k];
      if (m.isMesh && m.material && m.material.emissive) m.material.emissive.setHex(0x000000);
    });
    if (!doc || !currentSelection.length) return;
    if (doc.kind === 'toolpath') {
      var segs = currentSelection.filter(segShown);
      if (!segs.length) return;
      if (renderMode === 'solid' && segs.length <= HIGHLIGHT_SOLID_CAP) {
        var hs = solidMeshes(segs, function () { return HIGHLIGHT_COLOR; });
        Object.keys(hs.meshes).forEach(function (k) {
          hs.meshes[k].material.emissive = new THREE.Color(0x551010);
          // Drawn over the overview's own shell of the same bead, so it wins
          // the depth test where the two coincide instead of z-fighting.
          hs.meshes[k].material.polygonOffset = true;
          hs.meshes[k].material.polygonOffsetFactor = -1;
          hs.meshes[k].material.polygonOffsetUnits = -1;
          g.add(hs.meshes[k]);
        });
      } else if (renderMode !== 'solid' && segs.length <= HIGHLIGHT_PRISM_CAP) {
        var mesh = prismMesh(segs, HIGHLIGHT_COLOR);
        mesh.material.emissive = new THREE.Color(0x551010);
        g.add(mesh);
      } else {
        var lg = new THREE.BufferGeometry();
        lg.setAttribute('position', new THREE.BufferAttribute(segPositions(segs), 3));
        g.add(indexLines(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: HIGHLIGHT_COLOR }))));
      }
      return;
    }
    currentSelection.forEach(function (o) {
      var m = view.overviewMeshes[o.name];
      if (m && m.material && m.material.emissive) m.material.emissive.setHex(0x3a1010);
    });
  }

  // --- line-level isolation -----------------------------------------------------
  //
  // One move at a time, the granularity the old sidebar Toolpath card had,
  // now inside the one tool. A pick is a raycast against the overview's own
  // LineSegments (line i of a feature mesh is `userData.segs[i]`), so it can
  // only land on a line that is actually drawn. Isolate then shows that move
  // as its extrudeFlatLine prism - the solid Export writes.

  function pickLineAt(nx, ny, additive) {
    if (!view || !doc || doc.kind !== 'toolpath') return null;
    var v = view;
    v.raycaster.setFromCamera(new THREE.Vector2(nx, ny), v.camera);
    // A threshold in world units that tracks the zoom, so a pick means "the
    // line under the cursor" whether the whole part or one layer fills the view.
    var d = v.camera.position.distanceTo(v.controls.target);
    v.raycaster.params.Line.threshold = Math.max(0.05, d * 0.006);
    var targets = Object.keys(v.overviewMeshes)
      .map(function (k) { return v.overviewMeshes[k]; })
      .filter(function (m) { return m.visible && m.userData.segs && m.userData.segs.length; });
    var hits = v.raycaster.intersectObjects(targets, false);
    if (!hits.length) return null;
    // Closest to the cursor ray wins, not first along it: with a threshold,
    // many lines are "hit" and the nearest in depth is often a neighbour.
    var ray = v.raycaster.ray, best = null, bestScore = Infinity;
    hits.forEach(function (h) {
      var sc = ray.distanceToPoint(h.point) + h.distance * 1e-4;
      if (sc < bestScore) { bestScore = sc; best = h; }
    });
    var seg = best.object.userData.segs[Math.floor(best.index / 2)];
    if (!seg) return null;
    pickLine(seg, additive);
    return seg;
  }

  function pickLine(seg, additive) {
    removeAllBalls();
    var sel;
    if (additive && selectionSource === 'line') {
      var at = currentSelection.indexOf(seg);
      sel = currentSelection.slice();
      if (at >= 0) sel.splice(at, 1); else sel.push(seg);
    } else {
      sel = [seg];
    }
    var shown = shownSegments();
    setSelection(sel, 'line');
    lineCursor = shown.indexOf(seg);
  }

  /** Step the picked line to the next / previous move that is drawn. */
  function stepLine(d) {
    var shown = shownSegments();
    if (!shown.length) return null;
    var at = lineCursor;
    if (!(selectionSource === 'line' && at >= 0 && shown[at] === currentSelection[currentSelection.length - 1])) {
      at = (selectionSource === 'line' && currentSelection.length)
        ? shown.indexOf(currentSelection[currentSelection.length - 1]) : -1;
    }
    var next = at < 0 ? (d >= 0 ? 0 : shown.length - 1) : Math.max(0, Math.min(shown.length - 1, at + d));
    pickLine(shown[next], false);
    if (view && isolated) isolateRedraw();
    return shown[next];
  }

  function describeLine(s) {
    var m = s.mv;
    return '<b>Move ' + (m.index + 1) + '</b> - ' + s.feature + (docFilaments().length > 1 ? ', filament ' + ((m.filament || 0) + 1) : '') + ', layer ' + (s.layer + 1) +
      ', Z ' + s.z.toFixed(3) + ' mm<br>' +
      m.width.toFixed(3) + ' mm wide x ' + m.height.toFixed(3) + ' mm tall, ' +
      m.length.toFixed(2) + ' mm long, ' + (m.angle * 180 / Math.PI).toFixed(1) + ' deg';
  }

  // --- the gap ruler -------------------------------------------------------------
  //
  // Click one line, click another: the exact gap between them, read off the two
  // lines as they are drawn (so on the Compare plate, side by side or split, it is the gap
  // as it stands in view). Seen from above - what a bead rests on, or keeps clear
  // of, is a bird's-eye matter - plus the height between them. A third click starts
  // again. Nothing is selected, isolated or moved.

  var gapOn = false, gapPicks = [];
  var GAP_PARALLEL_DEG = 8;

  /** Nearest points of two segments seen from above (x, z): { d, p on a, q on b }. */
  function segSegPlan(a1, a2, b1, b2) {
    function onSeg(p, s1, s2) {
      var dx = s2[0] - s1[0], dz = s2[1] - s1[1], L2 = dx * dx + dz * dz;
      var t = L2 > 0 ? ((p[0] - s1[0]) * dx + (p[1] - s1[1]) * dz) / L2 : 0;
      t = Math.max(0, Math.min(1, t));
      var q = [s1[0] + t * dx, s1[1] + t * dz];
      return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), q: q };
    }
    var d1 = [a2[0] - a1[0], a2[1] - a1[1]], d2 = [b2[0] - b1[0], b2[1] - b1[1]], den = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(den) > 1e-12) {
      var t = ((b1[0] - a1[0]) * d2[1] - (b1[1] - a1[1]) * d2[0]) / den;
      var u = ((b1[0] - a1[0]) * d1[1] - (b1[1] - a1[1]) * d1[0]) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) { var x = [a1[0] + t * d1[0], a1[1] + t * d1[1]]; return { d: 0, p: x, q: x }; }
    }
    var best = null;
    [[a1, b1, b2, 0], [a2, b1, b2, 0], [b1, a1, a2, 1], [b2, a1, a2, 1]].forEach(function (c) {
      var r = onSeg(c[0], c[1], c[2]);
      if (!best || r.d < best.d) best = c[3] === 0 ? { d: r.d, p: c[0], q: r.q } : { d: r.d, p: r.q, q: c[0] };
    });
    return best;
  }

  var BEAD_CORNERS = [0, 4, 1, 2, 6, 8, 7, 10];       // the 8 corners of a bead's 36-vertex prism (as pieceEdges reads them)

  /** What a pick says about its line: line type, Z, width. */
  function gapInfo(pk) {
    if (pk.mv) return { feature: pk.mv.feature, z: pk.mv.z, width: pk.mv.width };
    var sg = pk.seg;
    return { feature: sg && sg.feature, z: sg && sg.z, width: sg && sg.mv ? sg.mv.width : 0 };
  }

  /** A picked line's two ends, where it is drawn now (null when it is no longer in the scene). */
  function gapEnds(pk) {
    var mesh = pk && pk.object;
    if (!mesh || !mesh.parent || !mesh.geometry || !mesh.geometry.attributes.position) return null;
    var pos = mesh.geometry.attributes.position;
    mesh.updateMatrixWorld(true);
    if (pk.mv) {
      // a bead piece (the Compare plate's, and any piece dragged onto a plate): the bead's own prism, read where it stands now.
      // The move's ends carry its direction and length; the prism's corners say where it is (they give the centre).
      var b = pk.bead * 36;
      if (b + 36 > pos.count) return null;
      var c = new THREE.Vector3(), t = new THREE.Vector3(), m = pk.mv;
      BEAD_CORNERS.forEach(function (k) { c.add(t.fromBufferAttribute(pos, b + k).applyMatrix4(mesh.matrixWorld)); });
      c.multiplyScalar(1 / 8);
      var ox = c.x - (m.x0 + m.x1) / 2, oz = c.z + (m.y0 + m.y1) / 2;      // gcode (x, y, z) -> view (x, z, -y), shifted so the move's middle is the prism's
      return [new THREE.Vector3(m.x0 + ox, c.y, -m.y0 + oz), new THREE.Vector3(m.x1 + ox, c.y, -m.y1 + oz)];
    }
    if (pk.index + 1 >= pos.count) return null;
    return [new THREE.Vector3().fromBufferAttribute(pos, pk.index).applyMatrix4(mesh.matrixWorld),
            new THREE.Vector3().fromBufferAttribute(pos, pk.index + 1).applyMatrix4(mesh.matrixWorld)];
  }

  /** The two picked lines' gap, as numbers, or null with fewer than two (or one gone from the scene). */
  function gapReport() {
    if (gapPicks.length < 2) return null;
    var A = gapEnds(gapPicks[0]), B = gapEnds(gapPicks[1]);
    if (!A || !B) return null;
    var a1 = [A[0].x, A[0].z], a2 = [A[1].x, A[1].z], b1 = [B[0].x, B[0].z], b2 = [B[1].x, B[1].z];
    var r = segSegPlan(a1, a2, b1, b2);
    var da = [a2[0] - a1[0], a2[1] - a1[1]], db = [b2[0] - b1[0], b2[1] - b1[1]];
    var la = Math.hypot(da[0], da[1]), lb = Math.hypot(db[0], db[1]);
    var ang = la > 0 && lb > 0 ? Math.acos(Math.min(1, Math.abs(da[0] * db[0] + da[1] * db[1]) / (la * lb))) * 180 / Math.PI : 0;
    var parallel = ang <= GAP_PARALLEL_DEG && lb > 0;
    var perp = null;
    if (parallel) {
      var mx = (a1[0] + a2[0]) / 2, mz = (a1[1] + a2[1]) / 2;
      perp = Math.abs((mx - b1[0]) * db[1] - (mz - b1[1]) * db[0]) / lb;
    }
    var ia = gapInfo(gapPicks[0]), ib = gapInfo(gapPicks[1]), wa = ia.width || 0, wb = ib.width || 0;
    var centre = parallel ? perp : r.d;
    return {
      centre: centre, edge: centre - (wa + wb) / 2, nearest: r.d, perp: perp, parallel: parallel, angleDeg: ang,
      dz: B[0].y - A[0].y, p: r.p, q: r.q, ya: A[0].y, yb: B[0].y,
      a: { feature: ia.feature, z: ia.z, width: wa }, b: { feature: ib.feature, z: ib.z, width: wb }
    };
  }

  function gapHtml(g) {
    var f = function (x) { return (x >= 0 ? '' : '-') + Math.abs(x).toFixed(3); };
    return '<b>Gap</b> - ' + g.a.feature + ' (Z ' + g.a.z.toFixed(3) + ', ' + g.a.width.toFixed(3) + ' wide) to ' +
      g.b.feature + ' (Z ' + g.b.z.toFixed(3) + ', ' + g.b.width.toFixed(3) + ' wide), seen from above<br>' +
      'centre to centre <b>' + f(g.centre) + ' mm</b>' + (g.parallel ? ' (across the lines: they run parallel)' : ' (nearest points: the lines are ' + g.angleDeg.toFixed(0) + ' deg apart)') +
      '<br>edge to edge <b>' + f(g.edge) + ' mm</b>' + (g.edge < -1e-3 ? ' (the beads overlap)' : '') +
      '<br>height, B over A <b>' + f(g.dz) + ' mm</b>';
  }

  function gapClear() {
    if (view && view.gapGroup) clearGroup(view.gapGroup);
  }

  /** Draw the picks (each outlined) and the connector between them, and say the gap. */
  function gapDraw() {
    if (!view) return;
    if (!view.gapGroup) { view.gapGroup = new THREE.Group(); view.scene.add(view.gapGroup); }
    gapClear();
    var COLORS = [0x38f8c8, 0xffe14a];
    gapPicks = gapPicks.filter(function (pk) { return !!gapEnds(pk); });
    var d = view.camera.position.distanceTo(view.controls.target), r = Math.max(0.03, d * 0.004);
    gapPicks.forEach(function (pk, i) {
      var e = gapEnds(pk), g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([e[0].x, e[0].y, e[0].z, e[1].x, e[1].y, e[1].z]), 3));
      var ln = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: COLORS[i], depthTest: false, transparent: true }));
      ln.renderOrder = 999;
      view.gapGroup.add(ln);
      [e[0], e[1]].forEach(function (pt) {
        var dot = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshBasicMaterial({ color: COLORS[i], depthTest: false }));
        dot.position.copy(pt); dot.renderOrder = 999; view.gapGroup.add(dot);
      });
    });
    var rep = gapReport();
    if (rep) {
      var cg = new THREE.BufferGeometry();
      cg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([rep.p[0], rep.ya, rep.p[1], rep.q[0], rep.yb, rep.q[1]]), 3));
      var cl = new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ color: 0xff4d8d, depthTest: false }));
      cl.renderOrder = 1000; view.gapGroup.add(cl);
    }
    var html = rep ? gapHtml(rep) : gapPicks.length === 1 ? 'Gap ruler: first line picked - click the second.' : 'Gap ruler: click a line, then another.';
    var rd = $('ms-gap-read');
    if (rd) rd.innerHTML = html;
    if (gapOn) info(html);
  }

  function gapAdd(pk) {
    if (gapPicks.length >= 2) gapPicks = [];
    gapPicks.push(pk);
    gapDraw();
  }

  /** A click: the line under the pointer on a slice, the bead under it on the Compare plate's pieces. True when one was picked. */
  function gapClick(e) {
    if (doc.kind === 'toolpath') {
      var lh = lineHitAt(e);
      if (!lh || !lh.object) return false;
      gapAdd({ object: lh.object, index: lh.index, seg: lh.seg });
      return true;
    }
    var v = view, rc = rayAt(e);
    var meshes = Object.keys(v.overviewMeshes).map(function (k) { return v.overviewMeshes[k]; })
      .filter(function (m) { return m.visible && m.userData.object && pieceGeoms.get(m.userData.object) && pieceGeoms.get(m.userData.object).beads; });
    var hit = rc.intersectObjects(meshes, false).filter(drawnAt)[0];
    if (!hit || hit.faceIndex == null) return false;
    return gapAddBead(hit.object, Math.floor(hit.faceIndex / 12));
  }

  /** Bead number `bead` of a piece's drawn beads (the moves its line types leave on), picked. */
  function gapAddBead(mesh, bead) {
    var o = mesh.userData.object, shown = o.moves.filter(function (m) { return !lineOff(m); });
    var mv = shown[bead];
    if (!mv || mesh.geometry.attributes.position.count !== shown.length * 36) return false;
    gapAdd({ object: mesh, bead: bead, mv: mv });
    return true;
  }

  function setGap(on) {
    gapOn = !!on;
    gapPicks = [];
    gapClear();
    var b = $('ms-gap'), rd = $('ms-gap-read');
    if (b) { b.classList.toggle('active', gapOn); b.setAttribute('aria-pressed', gapOn ? 'true' : 'false'); }
    if (rd) rd.textContent = gapOn ? 'Gap ruler: click a line, then another. Esc clears.' : '—';
    if (view && view.renderer && view.renderer.domElement) view.renderer.domElement.style.cursor = gapOn ? 'crosshair' : '';
    if (!gapOn) { if (doc) describeSelection(); }
  }

  /** Escape: the picks go first, then the ruler itself. True when it did something. */
  function gapEscape() {
    if (gapPicks.length) { gapPicks = []; gapClear(); gapDraw(); return true; }
    if (gapOn) { setGap(false); return true; }
    return false;
  }

  /** A pick that moved or went (a nudge, a split, a new view) is read again where it is now. */
  function gapRefresh() {
    if (gapPicks.length) gapDraw();
  }

  // --- the layer-range slider ---------------------------------------------------
  //
  // Two handles on one vertical track, docked to the viewport's right edge:
  // the lower and upper Z the view draws. On a slice the steps are the file's
  // own printing heights, so both handles on one step is one layer, and
  // spread apart is a chunk of layers; on a mesh (no layers)
  // the steps are millimetres across the part and the view is clipped. A VIEW:
  // it changes what is drawn and what a click can catch. Take band reads the band.

  var MESH_Z_STEPS = 201;

  function zSteps() {
    if (!doc) return 0;
    if (doc.kind === 'toolpath') return doc.zLevels.length;
    return doc.zMax > doc.zMin ? MESH_Z_STEPS : 1;
  }

  /** The Z, in mm, of step i. */
  function zAt(i) {
    if (!doc) return 0;
    if (doc.kind === 'toolpath') return doc.zLevels[Math.max(0, Math.min(doc.zLevels.length - 1, i))];
    var n = zSteps();
    return n > 1 ? doc.zMin + (doc.zMax - doc.zMin) * (i / (n - 1)) : doc.zMin;
  }

  function zRangeFull() { return !zr || (zr.lo === 0 && zr.hi === zr.n - 1 && !(zr.part < 1)); }

  /**
   * The band the slider holds, in mm, bottom to top - what Take band takes. On a
   * slice the bottom is the BOTTOM of the lowest layer's beads (a bead hangs
   * down from its printing Z), so the band covers exactly the beads drawn.
   */
  function zBandMm() {
    if (!doc || !zr) return null;
    var hi = zAt(zr.hi);
    if (doc.kind !== 'toolpath') return [zAt(zr.lo), hi];
    return [doc.zBottom[zr.lo], hi];
  }

  /**
   * The slider's range. `part` and `t` are the top handle between layers (a slice
   * only): layer `hi` is drawn up to `part` (0 - 1) of its moves, and the handle
   * stands `t` (0 - 1) of the way up the track. Left out, the top layer is whole
   * and the handle stands on its layer - every caller that moves by layers.
   */
  function setZRange(lo, hi, part, t) {
    if (!doc) return null;
    var n = zSteps();
    lo = Math.round(Number(lo)); hi = Math.round(Number(hi));
    if (!isFinite(lo)) lo = 0;
    if (!isFinite(hi)) hi = n - 1;
    lo = Math.max(0, Math.min(n - 1, lo));
    hi = Math.max(0, Math.min(n - 1, hi));
    var swapped = lo > hi;
    if (swapped) { var sw = lo; lo = hi; hi = sw; }
    part = part == null || swapped || doc.kind !== 'toolpath' ? 1 : Math.max(0, Math.min(1, Number(part)));
    if (!isFinite(part)) part = 1;
    t = part < 1 && t != null && isFinite(Number(t)) ? Math.max(0, Math.min(1, Number(t))) : null;
    var op = zr && zr.part < 1 ? zr.part : 1, ot = zr && zr.t != null ? zr.t : null;
    if (zr && zr.lo === lo && zr.hi === hi && zr.n === n && op === part && ot === t) return zRange();
    if (zr && zr.n === n) {
      var from = { lo: zr.lo, hi: zr.hi, part: op < 1 ? op : null, t: ot };
      pushStep(function () {
        if (!zr || (zr.lo === from.lo && zr.hi === from.hi && (zr.part < 1 ? zr.part : null) === from.part)) return false;
        setZRange(from.lo, from.hi, from.part, from.t); return true;
      }, 'range');
    }
    // Only the part drawn changed, inside the same layer: the whole layers stay as built.
    var partOnly = !!zr && zr.n === n && zr.lo === lo && zr.hi === hi && op < 1 && part < 1;
    zr = part < 1 ? { lo: lo, hi: hi, n: n, part: part, t: t } : { lo: lo, hi: hi, n: n };
    // Play's Selection span: a range set by anything but the play itself (the slider, a step back) is the new selection
    if (!spanDriving) playSel = { lo: lo, hi: hi };
    viewChangedSoon(partOnly);
    syncZRangeUI();
    return zRange();
  }

  /**
   * The top handle at `f` (0 - 1) of the track, a slice only: layer k stands over
   * [k/n, (k+1)/n), and the handle's place inside it is how far through the layer's
   * moves the nozzle has got. The top of the track is the last layer whole; the
   * handle cannot go below the bottom handle's own layer.
   */
  function setZHead(f) {
    if (!doc || !zr) return null;
    var n = zSteps();
    f = Math.max(0, Math.min(1, Number(f) || 0));
    if (doc.kind !== 'toolpath' || n < 2) return setZRange(zr.lo, Math.round(f * (n - 1)));
    var g = Math.max(zr.lo, f * n), hi = Math.min(n - 1, Math.floor(g)), part = g >= n ? 1 : g - hi;
    return setZRange(zr.lo, hi, part >= 1 ? 1 : part, g / n);
  }

  /** The step whose Z is nearest `z` mm. */
  function stepAtZ(z) {
    var n = zSteps(), best = 0, bd = Infinity;
    for (var i = 0; i < n; i++) {
      var d = Math.abs(zAt(i) - z);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  function zRange() {
    if (!doc || !zr) return null;
    var band = zBandMm();
    return {
      lo: zr.lo, hi: zr.hi, steps: zr.n,
      zLo: zAt(zr.lo), zHi: zAt(zr.hi),
      part: zr.part < 1 ? zr.part : 1,
      bandMm: band, full: zRangeFull(),
      unit: doc.kind === 'toolpath' ? 'layer' : 'mm'
    };
  }

  function stepLabel(i) {
    if (!doc) return '';
    if (doc.kind === 'toolpath') return 'Z ' + zAt(i).toFixed(2);
    return zAt(i).toFixed(1) + ' mm';
  }

  function syncZRangeUI() {
    subSync();
    var box = $('ms-zr');
    if (!box) return;
    var n = zr ? zr.n : 0;
    box.hidden = !(doc && n > 1);
    if (box.hidden) { syncBar(); return; }
    var pct = function (i) { return (n > 1 ? (i / (n - 1)) * 100 : 0); };
    // the top handle, part way up a layer, stands where the pointer put it
    // whole layers only: how far along the top layer is the toolpath bar's to say (2026-12-17)
    var partWay = false, hiPct = pct(zr.hi);
    var hiText = stepLabel(zr.hi);
    var lo = $('ms-zr-lo'), hi = $('ms-zr-hi'), fill = $('ms-zr-fill');
    if (lo) { lo.style.bottom = pct(zr.lo) + '%'; lo.setAttribute('aria-valuenow', String(zr.lo)); lo.setAttribute('aria-valuemax', String(n - 1)); lo.setAttribute('aria-valuetext', stepLabel(zr.lo)); }
    if (hi) { hi.style.bottom = hiPct + '%'; hi.setAttribute('aria-valuenow', String(zr.hi)); hi.setAttribute('aria-valuemax', String(n - 1)); hi.setAttribute('aria-valuetext', hiText); }
    if (fill) { fill.style.bottom = pct(zr.lo) + '%'; fill.style.height = Math.max(0, hiPct - pct(zr.lo)) + '%'; }
    var rl = $('ms-zr-lo-read'), rh = $('ms-zr-hi-read'), cnt = $('ms-zr-count');
    if (rl) rl.textContent = stepLabel(zr.lo);
    if (rh) rh.textContent = hiText;
    if (cnt) {
      cnt.textContent = doc.kind === 'toolpath'
        ? (partWay ? (zr.hi - zr.lo + zr.part).toFixed(1) : (zr.hi - zr.lo + 1)) + ' / ' + n + ' layer' + (n === 1 ? '' : 's')
        : (zAt(zr.hi) - zAt(zr.lo)).toFixed(1) + ' mm';
    }
    syncZStops(n);
    syncBar();
  }

  /**
   * STOPS beside the slider: the split stack's layers (interface orange, transition green), not the slider's Z levels - they show what the split shows
   * and move nothing of the slider. A click shows that layer's column alone, the same stop again shows all.
   */
  function splitStops() {
    var sp = compare && compare.split && plateName === 'cmp' && compareLive() ? compare.split : null;
    return sp ? sp.cols : [];
  }

  function syncZStops(n) {
    var host = $('ms-zr-stops');
    if (!host) return;
    var cols = doc && n > 1 ? splitStops() : [], sp = compare && compare.split;
    var zmin = doc ? doc.zMin : 0, span = doc && doc.zMax > doc.zMin ? doc.zMax - doc.zMin : 1;
    var sig = cols.length + ':' + n + ':' + cols.map(function (c) { return (c.za != null ? c.za : c.zb).toFixed(2); }).join(',');
    if (host.dataset.sig !== sig) {
      host.dataset.sig = sig;
      host.textContent = '';
      cols.forEach(function (c, k) {
        var z = c.za != null ? c.za : c.zb, b = document.createElement('button');
        b.type = 'button'; b.className = 'ms-zr-stop ms-zr-stop-' + c.kind; b.dataset.k = String(k);
        b.style.bottom = Math.max(0, Math.min(100, (z - zmin) / span * 100)) + '%';
        b.title = 'Layer ' + (k + 1) + ' of ' + cols.length + ' (' + c.kind + ')  ours z ' + (c.za != null ? c.za.toFixed(2) : '-') + ' | reference z ' + (c.zb != null ? c.zb.toFixed(2) : '-') + ' - click: this layer alone; again: all layers';
        b.setAttribute('aria-label', 'Split stack layer ' + (k + 1) + ', ' + c.kind);
        host.appendChild(b);
      });
    }
    var kids = host.children;
    for (var i = 0; i < kids.length; i++) kids[i].classList.toggle('on', !sp || sp.solo == null || sp.solo === i);
    host.hidden = !cols.length;
    syncZEvents();
  }

  /**
   * THE PRINT'S OWN CHANGES beside the slider (the owner, 2026-12-05: "see the custom changes marked on the layers of the g-scope slidebar
   * with a plain english note of what it does, so I could verify the test is valid before sending to studio and printing"): a flag at the
   * layer of every setting change the G-code makes (nso-gcode-lines.js eventOf: NSO's calibration bands, Studio's CUSTOM_GCODE), its value
   * on the flag, the note and the G-code line on hover; a click puts the slider's top on that layer.
   */
  function eventShort(e) {
    var m;
    if ((m = /(\d+) \u00b0C/.exec(e.text))) return m[1] + '\u00b0';
    if ((m = /([\d.]+) %/.exec(e.text))) return m[1] + '%';
    if ((m = /K ([\d.]+)/.exec(e.text))) return 'K' + m[1];
    if ((m = /([\d.]+) mm\u00b3\/s/.exec(e.text))) return m[1];
    if ((m = /Retraction ([\d.]+) mm/.exec(e.text))) return m[1] + 'mm';
    if ((m = /wall.? at (\d+) mm\/s/.exec(e.text))) return m[1];
    if (e.kind === 'filament') return 'F' + ((e.to || 0) + 1);
    return e.kind === 'pause' ? 'II' : '\u2022';
  }
  function zEvents() { return doc && doc.kind === 'toolpath' && doc.parsed && doc.parsed.events ? doc.parsed.events : []; }
  function syncZEvents() {
    var host = $('ms-zr-events');
    if (!host) return;
    var ev = zEvents(), n = doc && doc.kind === 'toolpath' ? doc.zLevels.length : 0;
    var sig = n + ':' + ev.map(function (e) { return e.z + e.code; }).join('|');
    if (host.dataset.sig !== sig) {
      host.dataset.sig = sig;
      host.textContent = '';
      ev.forEach(function (e, k) {
        var idx = zIndexOf(e.z), b = document.createElement('button');
        b.type = 'button'; b.className = 'ms-zr-event ms-zr-event-' + e.kind; b.dataset.k = String(k); b.dataset.step = String(idx);
        b.style.bottom = (n > 1 ? idx / (n - 1) * 100 : 0) + '%';
        b.textContent = eventShort(e);
        if (e.kind === 'filament') { var fc = '#' + ('000000' + filColour(e.to || 0).toString(16)).slice(-6); b.style.boxShadow = 'inset 0 0 0 2px ' + fc; }
        b.title = 'Layer ' + (idx + 1) + ' (z ' + (+e.z).toFixed(2) + ' mm): ' + e.text + '\n' + e.code + '\nClick: show the print up to this layer';
        b.setAttribute('aria-label', 'At layer ' + (idx + 1) + ': ' + e.text);
        host.appendChild(b);
      });
    }
    host.hidden = !ev.length;
  }
  /** The slider step a print height falls on: the first level at or above it. */
  function zIndexOf(z) {
    var L = doc && doc.zLevels ? doc.zLevels : [];
    for (var i = 0; i < L.length; i++) if (L[i] >= z - 1e-6) return i;
    return Math.max(0, L.length - 1);
  }

  function wireZRange() {
    var box = $('ms-zr'), track = $('ms-zr-track');
    if (!box || !track || box.dataset.wired === '1') return;
    box.dataset.wired = '1';
    var drag = null;
    function stepFromY(clientY) {
      var r = track.getBoundingClientRect();
      var f = r.height > 0 ? (r.bottom - clientY) / r.height : 0;
      f = Math.max(0, Math.min(1, f));
      return Math.round(f * ((zr ? zr.n : 1) - 1));
    }
    /** How far up the track, 0 - 1: the top handle of a slice moves by this, not by whole layers. */
    function fracFromY(clientY) {
      var r = track.getBoundingClientRect();
      return r.height > 0 ? Math.max(0, Math.min(1, (r.bottom - clientY) / r.height)) : 0;
    }
    function begin(e, which) {
      if (!zr) return;
      drag = { which: which, start: stepFromY(e.clientY), lo: zr.lo, hi: zr.hi };
      if (e.target.setPointerCapture) { try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } }
      e.preventDefault(); e.stopPropagation();
    }
    ['lo', 'hi'].forEach(function (w) {
      var h = $('ms-zr-' + w);
      if (!h) return;
      h.addEventListener('pointerdown', function (e) { begin(e, w); });
      h.addEventListener('keydown', function (e) {
        if (!zr) return;
        var d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key];
        if (e.key === 'Home') d = -zr.n; else if (e.key === 'End') d = zr.n;
        if (!d) return;
        e.preventDefault(); e.stopPropagation();
        if (e.shiftKey) {
          // Shift moves the whole window, keeping its width: scrub a chunk.
          var width = zr.hi - zr.lo;
          var lo = Math.max(0, Math.min(zr.n - 1 - width, zr.lo + d));
          setZRange(lo, lo + width);
        } else if (w === 'lo') {
          setZRange(Math.min(zr.lo + d, zr.hi), zr.hi);
        } else {
          setZRange(zr.lo, Math.max(zr.hi + d, zr.lo));
        }
      });
    });
    var stopsEl = $('ms-zr-stops');
    if (stopsEl) {
      stopsEl.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      stopsEl.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.ms-zr-stop') : null;
        if (b) splitSolo(+b.dataset.k);
      });
    }
    var evEl = $('ms-zr-events');
    if (evEl) {
      evEl.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      evEl.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.ms-zr-event') : null;
        if (!b || !zr) return;
        var ev = zEvents()[+b.dataset.k];
        setZRange(zr.lo > +b.dataset.step ? 0 : zr.lo, +b.dataset.step);
        if (ev) say('Layer ' + (+b.dataset.step + 1) + ': ' + ev.text + '  (' + ev.code + ')');
      });
    }
    var fill = $('ms-zr-fill');
    if (fill) fill.addEventListener('pointerdown', function (e) { begin(e, 'both'); });
    track.addEventListener('pointerdown', function (e) {
      if (!zr || e.target !== track) return;
      // A press on bare track moves the nearer handle there.
      var at = stepFromY(e.clientY), nearLo = Math.abs(at - zr.lo) <= Math.abs(at - zr.hi);
      if (nearLo) setZRange(at, zr.hi);
      else setZRange(zr.lo, at);                  // whole layers: the toolpath bar goes along a layer (2026-12-17)
      begin(e, nearLo ? 'lo' : 'hi');
    });
    window.addEventListener('pointermove', function (e) {
      if (!drag || !zr) return;
      var at = stepFromY(e.clientY);
      if (drag.which === 'lo') setZRange(Math.min(at, zr.hi), zr.hi, zr.part, zr.t);
      else if (drag.which === 'hi') {
        setZRange(zr.lo, Math.max(at, zr.lo));
      } else {
        var width = drag.hi - drag.lo;
        var lo = Math.max(0, Math.min(zr.n - 1 - width, drag.lo + (at - drag.start)));
        setZRange(lo, lo + width);
      }
    });
    window.addEventListener('pointerup', function () { drag = null; });
    var all = $('ms-zr-all');
    if (all) all.addEventListener('click', function () { if (zr) setZRange(0, zr.n - 1); });
  }

  // --- Take band: the slider's range, as one piece -----------------------------
  //
  // The card's TAKE BAND row, the Slice side. The layer-range slider's range IS the band:
  // Take band selects everything it leaves drawn - the Range card's own
  // selection (rangeTarget) - and isolates it, one piece, to drag onto plate 2
  // or export like any isolation. It replaced Crop Z's "Crop out band" (round
  // 1b, docs/GSCOPE.md item 5): nothing is cut out of anything any more.

  // The band does not depend on the selection, so this is not on setSelection's
  // path (a box drag re-selects every pointermove); the slider and the document
  // re-read it.
  function bandReason(n) {
    if (!doc) return 'Open something first';
    if (doc.kind !== 'toolpath') return 'A band is a slice\'s layers: flip the switch to Slice';
    if (!(n != null ? n : shownSegments().length)) return 'Nothing is drawn in the slider\'s range';
    return '';
  }

  // --- BACK: one step back along the view's own changes ------------------------------
  //
  // A button beside the card (#ms-btn-step-back). Each change to the view that the
  // user made - isolating, placing a box, arming REGION, opening a card or a row
  // (Export, the IMPORT menu, Slice settings, Measure), moving the slider, checking
  // or unchecking a line type - leaves one step behind it, per plate; BACK takes the
  // latest one back. A step that has already been undone some other way (Escape, the
  // row's own button) is skipped, so a press always changes something or the button
  // is grey. It never closes G-scope, and it never touches what a plate holds: a
  // copy, a CLEAR, an Import are not view steps. Escape's own chain is unchanged.

  var stepStacks = { lens: [], take: [] }, replaying = false;
  function pushStep(undo, kind) {
    if (replaying || typeof undo !== 'function') return;
    var st = stepStacks[plateName] || (stepStacks[plateName] = []), top = st[st.length - 1];
    /* Follow's step stays on top of the slider's, so BACK gives the view back first though Play has moved the slider since (item 19) */
    if (kind === 'range' && top && top.kind === 'follow') {
      if (!(st.length > 1 && st[st.length - 2].kind === 'range')) st.splice(st.length - 1, 0, { undo: undo, kind: kind });
      return;
    }
    if (kind && st.length && st[st.length - 1].kind === kind) return;      // a drag of the slider is one step
    st.push({ undo: undo, kind: kind || null });
    syncBack();
  }
  function stepBack() {
    var st = stepStacks[plateName] || [], did = false;
    replaying = true;
    try { while (st.length && !did) did = !!st.pop().undo(); } finally { replaying = false; }
    syncBack();
    return did;
  }
  function clearSteps(name) { stepStacks[name || plateName] = []; syncBack(); }
  function syncBack() {
    var b = $('ms-btn-step-back');
    if (b) setDisabled(b, !(stepStacks[plateName] || []).length);
  }

  // --- MEASURE: what the selection (or what is shown) adds up to --------------------
  //
  // A row of the card that stays shut until it is opened, and computes nothing
  // while it is shut. Open, it reads the selection - or, with none, the moves the
  // Features list and the slider leave drawn - through nso_gscope_measure.js (the
  // numbers the checks hold): a line of totals, a row per line type, and (Layers)
  // a row per layer of the support family. It also says which line types this
  // plate has that the other plate has not, and the other way: two slices that
  // differ in a type the eye would not catch. Copy report puts it all on the
  // clipboard as text.

  var measureOpen = false, measureLayersOpen = false, measureLast = null, measureOther = null;

  function measureItems() {
    if (!doc || doc.kind !== 'toolpath') return { items: [], what: '' };
    if (currentSelection.length) return { items: currentSelection, what: 'selection' };
    return { items: shownSegments(), what: 'everything shown' };
  }
  /** The other plate's toolpath summary, kept until that plate's document changes. */
  function otherPlateSummary() {
    var M = window.NSOMeasure, od = plateDoc(otherPlate());
    if (!M || !od || od.kind !== 'toolpath' || od === doc) return null;
    if (!measureOther || measureOther.doc !== od) measureOther = { doc: od, sum: M.summarize(od.segments) };
    return measureOther.sum;
  }
  function measureLine(a, b) { return a + (b ? '  ' + b : ''); }
  function padR(v, n) { v = String(v); while (v.length < n) v += ' '; return v.length > n ? v.slice(0, n) : v; }
  function padL(v, n) { v = String(v); while (v.length < n) v = ' ' + v; return v; }
  function shortFeature(f) { return f === 'Support interface' ? 'Interface' : f === 'Support transition' ? 'Transition' : f; }

  // --- LAYER EDIT (the owner, 2026-12-19: "turn a layer of solid infill into sparse infill, or change the direction of line path of a layer,
  // so I can experiment with how things go down"; in the main card, not preview: "I can see it in preview, and edit in the main g-scope").
  // On the plate's slice (the Print card's), the slider's layers - or its top layer - are filled solid or sparse, at a density, their lines
  // at an angle: the edit joins the plate's list (NSO_Print.card.setLayerEdits, nso_layer_edits in the slice), the plate is sliced again by
  // the Print card, and G-scope opens the new slice on the same layers. Each edit is listed with its own remove; Clear all takes them away.
  var leditOpen = false, leditTop = false, leditBusy = false, leditPending = null, leditPicking = false, leditStart = null, leditMark = null, leditWave = null, leditWaveMark = null;
  /** Where on the slider's top layer the pointer is: [x, y] in the file's coordinates, or null (off the layer's plane). */
  function layerPointAt(e) {
    if (!view || !doc || doc.kind !== 'toolpath' || !zr) return null;
    var ray = rayAt(e).ray, z = zAt(zr.hi);
    if (Math.abs(ray.direction.y) < 1e-6) return null;
    var t = (z - ray.origin.y) / ray.direction.y;
    if (!(t > 0)) return null;
    var px = ray.origin.x + t * ray.direction.x, pz = ray.origin.z + t * ray.direction.z;
    return [Math.round((px + doc.cx) * 100) / 100, Math.round((doc.cy - pz) * 100) / 100];
  }
  /** The picked points' marks on the slider's top layer: a green ball where the fill starts, a magenta one where the waves start. */
  function leditBall(mark, at, colour, name) {
    var v = view, want = !!(at && leditOpen && onCardSlice() && !previewMode && doc && zr && v);
    if (mark && mark.parent && (!want || mark.parent !== v.scene)) mark.parent.remove(mark);
    if (!want) return mark;
    if (!mark) {
      mark = new THREE.Mesh(new THREE.SphereGeometry(0.6, 20, 14), new THREE.MeshBasicMaterial({ color: colour, depthTest: false, transparent: true, opacity: 0.95 }));
      mark.renderOrder = 999;
      mark.name = name;
    }
    mark.position.set(at[0] - doc.cx, zAt(zr.hi) + 0.15, -(at[1] - doc.cy));
    if (mark.parent !== v.scene) v.scene.add(mark);
    return mark;
  }
  function leditMarkSync() {
    leditMark = leditBall(leditMark, leditStart, 0x22c55e, 'ledit-start');
    leditWaveMark = leditBall(leditWaveMark, leditWave, 0xf0abfc, 'ledit-wave');
    drawDirty = true;
  }
  /** Arm (or disarm) the start-point pick: the next press on the canvas sets it. */
  function leditSetPicking(on) {   /* false, 'start' (the fill's start) or 'wave' (where the waves start) */
    leditPicking = on === true ? 'start' : on || false;
    if (view && view.renderer) view.renderer.domElement.style.cursor = leditPicking ? 'crosshair' : '';
    syncLayerEdit();
  }
  /** A press while picking: the point, on the top layer's plane. True when the press was the pick's. */
  function leditPickPress(e) {
    if (!leditPicking || !leditOpen || !onCardSlice() || previewMode) return false;
    var at = layerPointAt(e);
    e.stopImmediatePropagation();
    e.preventDefault();
    if (at) { if (leditPicking === 'wave') leditWave = at; else leditStart = at; leditSetPicking(false); }
    return true;
  }
  function leditCard() { var P = window.NSO_Print && window.NSO_Print.card; return P && P.setLayerEdits && P.layerEdits ? P : null; }
  function onCardSlice() { return !!(doc && doc.kind === 'toolpath' && cardSliceName && doc.name === cardSliceName); }
  /** The layer (1-based) whose print Z is `z` on this slice, or null. */
  function layerNoOfZ(z) {
    if (!doc || doc.kind !== 'toolpath') return null;
    for (var k = 0; k < doc.zLevels.length; k++) if (Math.abs(doc.zLevels[k] - z) < 1e-3) return k + 1;
    return null;
  }
  function leditWhat(e) {
    var bits = [];
    if (e.fill) bits.push(e.fill === 'solid' ? 'all solid' : 'all sparse');
    if (e.density) bits.push('sparse ' + e.density + ' %');
    if (e.angleDeg != null) bits.push('lines ' + e.angleDeg + '\u00b0');
    if (e.startAt) bits.push('fill starts near X ' + (+e.startAt[0]).toFixed(1) + ' Y ' + (+e.startAt[1]).toFixed(1));
    if (e.waveFrom) bits.push('waves start at X ' + (+e.waveFrom[0]).toFixed(1) + ' Y ' + (+e.waveFrom[1]).toFixed(1));
    var only = e.feature ? ' on ' + e.feature : '';
    if (e.sparsePattern) bits.push('sparse ' + stPatName(e.sparsePattern));
    if (e.solidPattern) bits.push('solid ' + stPatName(e.solidPattern));
    if (e.widthMm) bits.push('infill ' + e.widthMm + ' mm wide');
    if (e.speedPct) bits.push('speed ' + e.speedPct + ' %' + only);
    if (e.flowPct) bits.push('flow ' + e.flowPct + ' %' + only);
    var a = layerNoOfZ(e.fromZ), b = layerNoOfZ(e.toZ);
    var where = a && b ? (a === b ? 'Layer ' + a : 'Layers ' + a + ' - ' + b) : 'Z ' + e.fromZ + (e.toZ !== e.fromZ ? ' - ' + e.toZ : '') + ' mm';
    return where + ' (Z ' + e.fromZ.toFixed(2) + (e.toZ !== e.fromZ ? ' - ' + e.toZ.toFixed(2) : '') + '): ' + bits.join(', ');
  }
  /** The edit the box holds now, or null (nothing changed). */
  function leditDraft() {
    if (!zr || !doc || doc.kind !== 'toolpath') return null;
    var fill = ($('ms-ledit-fill') || {}).value || null, den = parseFloat(($('ms-ledit-density') || {}).value);
    var as = ($('ms-ledit-angle') || {}).value, ang = as === 'custom' ? parseFloat(($('ms-ledit-angle-custom') || {}).value) : as === '' ? NaN : parseFloat(as);
    var e = { fromZ: zAt(leditTop ? zr.hi : zr.lo), toZ: zAt(zr.hi), fill: fill, density: den > 0 ? Math.min(100, Math.round(den)) : null,
              angleDeg: isFinite(ang) ? ((Math.round(ang) % 180) + 180) % 180 : null };
    var sp = parseFloat(($('ms-ledit-speed') || {}).value);
    if (sp > 0 && Math.round(sp) !== 100) e.speedPct = Math.max(5, Math.min(300, Math.round(sp)));
    if (leditStart) e.startAt = leditStart.slice();
    if (leditWave) e.waveFrom = leditWave.slice();
    return e.fill || e.density || e.angleDeg != null || e.speedPct || e.startAt || e.waveFrom ? e : null;
  }
  function syncLayerEdit() {
    xeSync();
    stSync();
    var box = $('ms-ledit'), tg = $('ms-ledit-toggle'), row = $('ms-ledit-row');
    if (row) row.style.display = onCardSlice() && !previewMode ? '' : 'none';   /* the plate's slice only: an imported file has no card to slice it again */
    var tp = $('ms-to-preview');                                               /* the way back to the Preview the card opened */
    if (tp) tp.hidden = !(onCardSlice() && !previewMode);
    if (tg) tg.setAttribute('aria-expanded', String(leditOpen));
    if (box) box.hidden = !leditOpen;
    if (leditPicking && !(leditOpen && onCardSlice() && !previewMode)) { leditPicking = false; if (view && view.renderer) view.renderer.domElement.style.cursor = ''; }
    leditMarkSync();
    if (!leditOpen) return;
    var pk = $('ms-ledit-pick'), up = $('ms-ledit-unpick'), sr = $('ms-ledit-start-read');
    var pkS = leditPicking === 'start', pkW = leditPicking === 'wave';
    if (pk) { pk.textContent = pkS ? 'Click on the layer...' : leditStart ? 'Pick again' : 'Pick on layer'; pk.classList.toggle('active', pkS); pk.setAttribute('aria-pressed', String(pkS)); }
    if (up) up.hidden = !leditStart;
    if (sr) { sr.hidden = !(leditStart || pkS); sr.textContent = pkS ? 'Click where the infill should begin (Esc: never mind).' : leditStart ? 'Starts at the line end nearest X ' + leditStart[0].toFixed(1) + ' Y ' + leditStart[1].toFixed(1) + ' (the green ball).' : ''; }
    var wk = $('ms-ledit-wave-pick'), wu = $('ms-ledit-wave-unpick'), wr = $('ms-ledit-wave-read');
    if (wk) { wk.textContent = pkW ? 'Click on the layer...' : leditWave ? 'Pick again' : 'Pick on layer'; wk.classList.toggle('active', pkW); wk.setAttribute('aria-pressed', String(pkW)); }
    if (wu) wu.hidden = !leditWave;
    if (wr) { wr.hidden = !(leditWave || pkW); wr.textContent = pkW ? 'Click on the pillar where the waves should begin (Esc: never mind).' : leditWave ? 'Waves begin as far back from the ledge as X ' + leditWave[0].toFixed(1) + ' Y ' + leditWave[1].toFixed(1) + ' (the pink ball); behind it the pillar is walls and infill.' : ''; }
    var P = leditCard(), mine = onCardSlice(), list = P ? P.layerEdits() : [];
    var rb = $('ms-ledit-range'), tb = $('ms-ledit-top');
    if (rb) { rb.classList.toggle('active', !leditTop); rb.setAttribute('aria-pressed', String(!leditTop)); }
    if (tb) { tb.classList.toggle('active', leditTop); tb.setAttribute('aria-pressed', String(leditTop)); }
    var ac = $('ms-ledit-angle-custom'), dg = $('ms-ledit-deg'), custom = ($('ms-ledit-angle') || {}).value === 'custom';
    if (ac) ac.hidden = !custom;
    if (dg) dg.hidden = !custom;
    var lay = $('ms-ledit-layers');
    if (lay) lay.textContent = zr && doc && doc.kind === 'toolpath'
      ? (leditTop || zr.lo === zr.hi ? 'Layer ' + (zr.hi + 1) + ', Z ' + zAt(zr.hi).toFixed(2) : 'Layers ' + (zr.lo + 1) + ' - ' + (zr.hi + 1) + ', Z ' + zAt(zr.lo).toFixed(2) + ' - ' + zAt(zr.hi).toFixed(2)) + ' - move the layer slider to choose'
      : '\u2014';
    setDisabled($('ms-ledit-apply'), !(P && mine && !leditBusy && leditDraft()));
    setDisabled($('ms-ledit-clear'), !(P && mine && !leditBusy && list.length));
    var ul = $('ms-ledit-list');
    if (ul) {
      ul.innerHTML = '';
      list.forEach(function (e, k) {
        var row = document.createElement('div'); row.className = 'ms-ledit-item';
        var t = document.createElement('span'); t.textContent = leditWhat(e);
        var x = document.createElement('button'); x.type = 'button'; x.textContent = '\u00d7'; x.title = 'Remove this edit and slice again'; x.setAttribute('aria-label', 'Remove: ' + leditWhat(e));
        x.disabled = !(mine && !leditBusy);
        x.addEventListener('click', function () { var l = P.layerEdits(); l.splice(k, 1); P.setLayerEdits(l); leditReslice('Removed. '); });
        row.appendChild(t); row.appendChild(x); ul.appendChild(row);
      });
    }
    var rd = $('ms-ledit-read');
    if (rd && !leditBusy) rd.textContent = !P ? 'The Print card did not load.'
      : !mine ? 'Layer edit works on the plate\'s slice: slice the plate on the Print card and open it here (Preview, then All G-scope tools).'
      : list.length ? list.length + ' edit' + (list.length === 1 ? '' : 's') + ' in this plate\'s slice (the Print card says so too; Export writes them).'
      : 'Pick the layers with the layer slider, choose what changes, then Apply and slice.';
  }
  /** Slice the plate again (the Print card, its layer edits in) and open it here on the slider's layers as they are now. */
  function leditReslice(said) {
    var P = leditCard(), rd = { set textContent(t) { var a = $('ms-ledit-read'), b = $('ms-stack-read'); if (a) a.textContent = t; if (b) b.textContent = t; } };   /* (the stack editor reads the same) */
    if (!P || leditBusy) return;
    leditBusy = true;
    leditPending = zr ? { fromZ: zAt(zr.lo), toZ: zAt(zr.hi) } : null;
    if (rd) rd.textContent = (said || '') + 'Slicing the plate again...';
    syncLayerEdit();
    P.slice({ onStage: function (t) { if (rd) rd.textContent = (said || '') + 'Slicing: ' + t; } }).then(function (res) {
      leditBusy = false;
      if (!res || !res.ok) { leditPending = null; if (rd) rd.textContent = 'Not sliced: ' + ((res && res.reason) || 'no answer'); syncLayerEdit(); return; }
      if (!P.previewInGscope({ asSlice: true })) { leditPending = null; if (rd) rd.textContent = 'Sliced, but G-scope could not open it - check console.'; }
      syncLayerEdit();
    }, function (err) { leditBusy = false; leditPending = null; if (rd) rd.textContent = 'Not sliced: ' + ((err && err.message) || err); syncLayerEdit(); });
  }
  /** A slice opened after a layer edit: back on the layers that were in the slider (their Z, the nearest layers). */
  function leditLanded() {
    var want = leditPending;
    leditPending = null;
    if (!want || !doc || doc.kind !== 'toolpath' || !doc.zLevels.length) return;
    var near = function (z) { var best = 0; doc.zLevels.forEach(function (lz, k) { if (Math.abs(lz - z) < Math.abs(doc.zLevels[best] - z)) best = k; }); return best; };
    setZRange(near(want.fromZ), near(want.toZ));
    syncLayerEdit();
  }
  function leditApply() {
    var P = leditCard(), e = leditDraft();
    if (!P || !e || !onCardSlice()) return;
    leditStart = null; leditWave = null; leditPicking = false;
    P.setLayerEdits(P.layerEdits().concat([e]));
    leditReslice('Added: ' + leditWhat(e) + '. ');
  }

  /* ============================================================================================================================
     STACK EDIT (the owner, 2026-12-26: "click on this green rectilinear line for example, an editor window pops up, and gives me the options
     of swapping out pattern, change the start/direction it prints.. speed/line width.. Etc.. to customize stacks of layers, not just whole
     pieces. More of an engineering/layer stack testing utility"; docs/GSCOPE-STACK-EDIT.md).
     Armed with the main card's Stack edit, a click on a line of the plate's slice opens a small window on that line: its type, and its stack
     - the run of layers around it that have that type (or its layer alone, or the slider's range, or any two layer numbers). What the window
     sets is one of the plate's layer edits (Layer edit's own list, nso_layer_edits): the stack's patterns, density, line direction, infill
     width and fill start, and the speed and flow of that one line type (or of every line). Apply slices the plate again and stays on the
     stack; the stack's edit is found again by its layers and line type, so a second Apply changes it instead of piling another on.
     ============================================================================================================================ */
  var st = { armed: false, open: false, feature: null, zi: 0, at: null, mmps: 0, w: 0, dirty: false, has: null, hasDoc: null, drag: null,
             waveTab: 'wave', waveDirty: false, waveBusy: false, waveDrawn: '' };
  /* THE WAVE TEST'S LEVERS (the owner, 2026-12-26, with a wave band's STL and slice: "would like to streamline the process a bit between
     slices"). A wave band is made by the Calibrate card's Waves test from its own boxes (cal-waves-*) and sliced with them (the card's test
     override). While such a piece is on the plate the window mirrors those boxes, in four groups; a change here is written into the box
     there (its own listeners run), and Rebuild makes the test again (NSO_Calibrate.card.putOnPlate), slices it and comes back. */
  var ST_WAVE = {
    wave: ['speed', 'waveWalls', 'waveWall', 'accel', 'fan', 'spacing', 'flow', 'temp', 'turnLen', 'turnSpeed', 'coast', 'links', 'returnRetract', 'capDepth', 'capSpeed', 'reach', 'width'],
    floors: ['floors', '#cal-waves-floorSel select', 'patternSize', 'floorFan', 'floorSpeed', 'floorWallSpeed', 'floorWalls', 'fillFirst', 'tie', 'perim', 'dash', 'gap'],
    cascade: ['build', 'buildStep', 'buildBack', 'buildLead', '#cal-waves-floorLeadSel input', 'buildLayers', 'buildPhase', 'floorPattern', 'topLines'],
    above: ['above', 'ease', 'easeSpeed', 'easeTo', 'layer', 'walls', 'topLayers', 'botLayers', 'density', 'infill', 'bridgePat']
  };
  /** The Calibrate card, while a wave test's piece is on the plate and this is its slice; else null. */
  function stWave() {
    var C = window.NSO_Calibrate, P = leditCard(), ov = P && P.testOverride ? P.testOverride() : null;
    return C && C.card && C.card.putOnPlate && ov && ov.waveOverhangs && $('cal-waves-speed') ? C : null;
  }
  /** One of the Waves card's boxes, as a row of the window that writes into it. */
  function stWaveRow(src) {
    var lab = src.id ? document.querySelector('label[for="' + src.id + '"]') : null;
    if (!lab) lab = src.closest ? src.closest('label') : null;
    var name = '', unit = '';
    if (lab) { [].forEach.call(lab.childNodes, function (n) { if (n.nodeType === 3) name += n.textContent; }); var u = lab.querySelector('span'); unit = u ? u.textContent : ''; }
    name = name.replace(/\s+/g, ' ').trim() || src.id.replace(/^cal-waves-/, '');
    var tell = function (kind) { src.dispatchEvent(new Event(kind, { bubbles: true })); };
    var touched = function () { st.waveDirty = true; stSync(); };
    var row, el;
    if (src.type === 'checkbox') {
      row = document.createElement('label'); row.className = 'ms-stack-check';
      el = document.createElement('input'); el.type = 'checkbox'; el.checked = src.checked;
      el.addEventListener('change', function () { src.checked = el.checked; tell('input'); tell('change'); st.waveDrawn = ''; touched(); });
      row.appendChild(el); row.appendChild(document.createTextNode(' ' + name));
    } else {
      row = document.createElement('div'); row.className = 'ms-stack-field';
      var a = document.createElement('span'), b = document.createElement('span');
      a.textContent = name;
      if (src.tagName === 'SELECT') {
        el = document.createElement('select');
        [].forEach.call(src.options, function (o) { var c = document.createElement('option'); c.value = o.value; c.textContent = o.textContent; el.appendChild(c); });
        el.value = src.value;
        el.addEventListener('change', function () { src.value = el.value; tell('input'); tell('change'); st.waveDrawn = ''; touched(); });
      } else {
        el = document.createElement('input'); el.type = 'number';
        if (src.step) el.step = src.step;
        if (src.min) el.min = src.min;
        if (src.max) el.max = src.max;
        el.placeholder = src.placeholder || ''; el.value = src.value;
        el.addEventListener('input', function () { src.value = el.value; tell('input'); st.waveDirty = true; stSync(); });
        /* (a finished value: the card's own listeners may make or drop boxes - the floors' patterns - so the group is drawn again) */
        el.addEventListener('change', function () { src.value = el.value; tell('change'); st.waveDrawn = ''; touched(); });
      }
      b.appendChild(el);
      if (unit) b.appendChild(document.createTextNode(' ' + unit));
      row.appendChild(a); row.appendChild(b);
    }
    el.title = src.title || '';
    el.dataset.of = src.id;
    return row;
  }
  function stWaveDraw() {
    var box = $('ms-stack-wave-fields');
    if (!box) return;
    var key = st.waveTab + '|' + (doc ? doc.name : '');
    if (st.waveDrawn === key) return;
    st.waveDrawn = key;
    box.textContent = '';
    (ST_WAVE[st.waveTab] || []).forEach(function (k) {
      var list = k.charAt(0) === '#' ? [].slice.call(document.querySelectorAll(k)) : [$('cal-waves-' + k)];
      list.forEach(function (src) { if (src && !(src.parentNode && src.parentNode.hidden && k.charAt(0) === '#')) box.appendChild(stWaveRow(src)); });
    });
  }
  function stWaveApply() {
    var C = stWave(), rd = $('ms-stack-wave-read');
    if (!C || leditBusy || st.waveBusy) return;
    st.waveBusy = true; st.hold = true;
    if (rd) rd.textContent = 'Building the wave test again...';
    stSync();
    var fail = function (why) { st.waveBusy = false; if (rd) rd.textContent = 'The test was not rebuilt' + (why ? ': ' + why : ' - the Calibrate card says why.'); stSync(); };
    C.card.putOnPlate('waves').then(function (r) {
      if (!r || !r.ok) { fail(r && r.reason); return; }
      st.waveBusy = false; st.waveDirty = false;
      if (rd) rd.textContent = 'Rebuilt from these values and sliced again.';
      leditReslice('Wave test rebuilt. ');
    }, function (err) { fail(err && err.message || String(err)); });
  }
  var ST_SPARSE = ['grid', 'zigzag', 'alignedrectilinear', 'lines', 'concentric', 'archimedeanchords', '3dhoneycomb', 'gyroid', 'cubic', 'honeycomb'];
  var ST_SOLID = ['zigzag', 'monotonic', 'monotonicline', 'concentric', 'archimedeanchords', 'hilbertcurve', 'octagramspiral', 'wavescales', 'herringbone', 'chevron'];
  var ST_PAT_NAME = { zigzag: 'rectilinear', alignedrectilinear: 'aligned rectilinear', archimedeanchords: 'archimedean chords', '3dhoneycomb': '3D honeycomb', monotonicline: 'monotonic line',
                      hilbertcurve: 'hilbert curve', octagramspiral: 'octagram spiral', wavescales: 'wave scales' };
  function stPatName(p) { return ST_PAT_NAME[p] || p; }
  function stOk() { return !!(onCardSlice() && !previewMode && leditCard() && zr); }
  function stArm(on) {
    st.armed = !!on && stOk();
    if (!st.armed && st.open) stClose();
    if (view && view.renderer && !leditPicking) view.renderer.domElement.style.cursor = st.armed ? 'pointer' : '';
    stSync();
  }
  function stClose() { st.open = false; st.dirty = false; stSync(); }
  /** The layers (zLevel indices) that hold each line type, for "This run". */
  function stHas() {
    if (st.hasDoc === doc && st.has) return st.has;
    var m = {};
    doc.segments.forEach(function (s) { (m[s.feature] || (m[s.feature] = {}))[s.zi] = 1; });
    st.has = m; st.hasDoc = doc;
    return m;
  }
  function stRunOf(feature, zi) {
    var h = stHas()[feature] || {}, lo = zi, hi = zi;
    if (!h[zi]) return [zi, zi];
    while (h[lo - 1]) lo--;
    while (h[hi + 1]) hi++;
    return [lo, hi];
  }
  /** A press while armed: on a line, it opens the editor on that line. True when the press was the editor's. */
  function stPress(e) {
    if (!st.armed || !stOk() || leditPicking || leditBusy || xe.open) return false;
    var lh = lineHitAt(e);
    if (!lh || !lh.seg) return false;
    e.stopImmediatePropagation(); e.preventDefault();
    stOpenOn(lh.seg, lh.point, e.clientX, e.clientY);
    return true;
  }
  function stOpenOn(seg, point, cx, cy) {
    st.open = true; st.dirty = false;
    st.feature = seg.feature; st.zi = seg.zi;
    st.at = point ? [Math.round((point.x + doc.cx) * 100) / 100, Math.round((doc.cy - point.z) * 100) / 100] : null;
    st.mmps = seg.mv && seg.mv.f > 0 ? seg.mv.f / 60 : 0; st.w = seg.w || 0;
    /* (a wave test: the group of the line that was clicked - a front the wave's, a solid line the floors', anything else what is built above) */
    st.waveTab = seg.feature === 'Overhang wall' ? 'wave' : /solid infill|surface|^Bridge$/i.test(seg.feature) ? 'floors' : 'above';
    st.waveDrawn = '';
    var run = stRunOf(seg.feature, seg.zi);
    stSetRange(run[0], run[1]);
    var el = $('ms-stack');
    if (el) {
      el.hidden = false;
      var w = el.offsetWidth || 318, h = el.offsetHeight || 520;
      el.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, cx + 18)) + 'px';
      el.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, cy - 60)) + 'px';
    }
    stLoad();
    stSync();
  }
  function stNum(id) { var v = parseFloat(($(id) || {}).value); return isFinite(v) ? v : null; }
  function stSet(id, v) { var el = $(id); if (el) el.value = v == null ? '' : String(v); }
  function stSetRange(lo, hi) { stSet('ms-stack-from', lo + 1); stSet('ms-stack-to', hi + 1); }
  /** The stack's layers as the boxes have them: [lo, hi] zLevel indices, or null. */
  function stRange() {
    if (!doc || doc.kind !== 'toolpath') return null;
    var a = stNum('ms-stack-from'), b = stNum('ms-stack-to'), n = doc.zLevels.length;
    if (a == null || b == null) return null;
    a = Math.max(1, Math.min(n, Math.round(a))); b = Math.max(1, Math.min(n, Math.round(b)));
    return [Math.min(a, b) - 1, Math.max(a, b) - 1];
  }
  function stOnly() { var c = $('ms-stack-only'); return !!(c && c.checked && st.feature); }
  /** The edit the window holds: { e, any } - e with the stack's layers and line type, any: it sets something. */
  function stDraft() {
    var r = stRange();
    if (!r) return null;
    var e = { fromZ: zAt(r[0]), toZ: zAt(r[1]), feature: stOnly() ? st.feature : null };
    var sp = stNum('ms-stack-speed'), fl = stNum('ms-stack-flow'), den = stNum('ms-stack-density'), ang = stNum('ms-stack-angle'), wd = stNum('ms-stack-width');
    e.speedPct = sp > 0 && Math.round(sp) !== 100 ? Math.max(5, Math.min(300, Math.round(sp))) : null;
    e.flowPct = fl > 0 && Math.round(fl) !== 100 ? Math.max(50, Math.min(150, Math.round(fl))) : null;
    e.fill = ($('ms-stack-fill') || {}).value || null;
    e.sparsePattern = ($('ms-stack-sparse') || {}).value || null;
    e.solidPattern = ($('ms-stack-solid') || {}).value || null;
    e.density = den > 0 ? Math.min(100, Math.round(den)) : null;
    e.angleDeg = ang != null ? ((Math.round(ang) % 180) + 180) % 180 : null;
    e.widthMm = wd > 0 ? Math.round(Math.max(0.2, Math.min(1.2, wd)) * 100) / 100 : null;
    var sc = $('ms-stack-start');
    e.startAt = sc && sc.checked && st.at ? st.at.slice() : null;
    var any = !!(e.speedPct || e.flowPct || e.fill || e.sparsePattern || e.solidPattern || e.density || e.angleDeg != null || e.widthMm || e.startAt);
    return { e: e, any: any };
  }
  function stSame(a, b) { return Math.abs(a.fromZ - b.fromZ) < 1e-3 && Math.abs(a.toZ - b.toZ) < 1e-3 && (a.feature || null) === (b.feature || null); }
  /** Where in the plate's list this stack's own edit is (same layers, same line type), or -1. */
  function stFind(list, e) { for (var k = list.length - 1; k >= 0; k--) if (stSame(list[k], e)) return k; return -1; }
  /** The boxes take this stack's edit as the plate has it (empty when it has none) - unless something was typed. */
  function stLoad() {
    if (st.dirty) return;
    var P = leditCard(), d = stDraft();
    if (!P || !d) return;
    var list = P.layerEdits(), k = stFind(list, d.e), x = k >= 0 ? list[k] : {};
    stSet('ms-stack-speed', x.speedPct); stSet('ms-stack-speed-r', x.speedPct || 100);
    stSet('ms-stack-flow', x.flowPct); stSet('ms-stack-flow-r', x.flowPct || 100);
    stSet('ms-stack-fill', x.fill); stSet('ms-stack-sparse', x.sparsePattern); stSet('ms-stack-solid', x.solidPattern);
    stSet('ms-stack-density', x.density); stSet('ms-stack-angle', x.angleDeg); stSet('ms-stack-width', x.widthMm);
    var sc = $('ms-stack-start');
    if (sc) sc.checked = false;
  }
  function stTouched() { st.dirty = true; stSync(); }
  function stApply() {
    var P = leditCard(), d = stDraft();
    if (!P || !d || !stOk() || leditBusy) return;
    var list = P.layerEdits(), k = stFind(list, d.e), said;
    if (d.any) { if (k >= 0) list[k] = d.e; else list.push(d.e); said = (k >= 0 ? 'Changed: ' : 'Added: ') + leditWhat(d.e) + '. '; }
    else if (k >= 0) { list.splice(k, 1); said = 'Removed. '; }
    else return;
    st.dirty = false; st.hold = true;
    P.setLayerEdits(list);
    leditReslice(said);
  }
  function stSync() {
    var row = $('ms-stack-row'), tg = $('ms-stack-toggle'), hint = $('ms-stack-hint'), el = $('ms-stack');
    var ok = stOk();
    if (row) row.style.display = onCardSlice() && !previewMode ? '' : 'none';
    /* (a slice being made again is between two documents - the old one gone, the new one not yet the card's: the window waits it out) */
    if (st.hold && !leditBusy && !st.waveBusy && !leditPending) st.hold = false;
    if (!ok && !leditBusy && !st.waveBusy && !st.hold) { st.armed = false; st.open = false; }
    if (tg) { tg.classList.toggle('active', st.armed); tg.setAttribute('aria-pressed', String(st.armed)); }
    if (hint) hint.hidden = !st.armed;
    if (el) el.hidden = !st.open;
    if (!st.open || !el || !doc || doc.kind !== 'toolpath') return;
    var G = window.NSOGcodeLines, sw = $('ms-stack-swatch'), P = leditCard();
    var wv = $('ms-stack-wave'), isWave = !!stWave();
    if (wv) wv.hidden = !isWave;
    if (isWave) {
      stWaveDraw();
      [].forEach.call(document.querySelectorAll('#ms-stack-wave-tabs button'), function (b) { b.classList.toggle('active', b.dataset.tab === st.waveTab); });
      setDisabled($('ms-stack-wave-apply'), !(st.waveDirty && !leditBusy && !st.waveBusy));
    }
    if (sw && G) sw.style.background = '#' + ('000000' + (G.colorForFeature(st.feature) >>> 0).toString(16)).slice(-6);
    var n = doc.zLevels.length, zi = Math.max(0, Math.min(n - 1, st.zi));
    $('ms-stack-title').textContent = st.feature;
    $('ms-stack-sub').textContent = 'Layer ' + (zi + 1) + ' of ' + n + ', Z ' + zAt(zi).toFixed(2) + (st.mmps > 0 ? ' - ' + (st.mmps >= 10 ? Math.round(st.mmps) : st.mmps.toFixed(1)) + ' mm/s' : '') + (st.w > 0 ? ', ' + st.w.toFixed(2) + ' mm wide' : '');
    $('ms-stack-only-label').textContent = 'Only ' + st.feature + ' lines (off: every line of these layers)';
    var r = stRange(), d = stDraft(), run = stRunOf(st.feature, zi);
    var is = function (lo, hi) { return !!(r && r[0] === lo && r[1] === hi); };
    [['ms-stack-this', is(zi, zi)], ['ms-stack-run', is(run[0], run[1])], ['ms-stack-slider', !!zr && is(zr.lo, zr.hi)]].forEach(function (b) { var x = $(b[0]); if (x) x.classList.toggle('active', b[1]); });
    $('ms-stack-z').textContent = r ? (r[0] === r[1] ? '1 layer, Z ' + zAt(r[0]).toFixed(2) : (r[1] - r[0] + 1) + ' layers, Z ' + zAt(r[0]).toFixed(2) + ' - ' + zAt(r[1]).toFixed(2)) + ' mm' : 'Two layer numbers, 1 to ' + n + '.';
    var sl = $('ms-stack-start-label');
    if (sl) sl.textContent = st.at ? 'Fill starts where I clicked (X ' + st.at[0].toFixed(1) + ', Y ' + st.at[1].toFixed(1) + ')' : 'Fill starts where I clicked';
    var list = P ? P.layerEdits() : [], k = d ? stFind(list, d.e) : -1;
    setDisabled($('ms-stack-apply'), !(P && d && !leditBusy && st.dirty && (d.any || k >= 0)));
    var ap = $('ms-stack-apply');
    if (ap) ap.textContent = d && !d.any && k >= 0 ? 'Remove and slice' : k >= 0 ? 'Change and slice' : 'Apply and slice';
    var ul = $('ms-stack-list');
    if (ul) {
      ul.textContent = '';
      list.forEach(function (e, i) {
        if (!r || e.toZ < zAt(r[0]) - 1e-3 || e.fromZ > zAt(r[1]) + 1e-3) return;        /* the plate's edits on these layers */
        var it = document.createElement('div'); it.className = 'ms-stack-item' + (i === k ? ' mine' : '');
        var t = document.createElement('span'); t.textContent = leditWhat(e);
        var x = document.createElement('button'); x.type = 'button'; x.textContent = '\u00d7'; x.title = 'Remove this edit and slice again'; x.setAttribute('aria-label', 'Remove: ' + leditWhat(e));
        x.disabled = !!leditBusy;
        x.addEventListener('click', function () { var l = P.layerEdits(); l.splice(i, 1); P.setLayerEdits(l); st.dirty = false; st.hold = true; leditReslice('Removed. '); });
        it.appendChild(t); it.appendChild(x); ul.appendChild(it);
      });
    }
    var rd = $('ms-stack-read');
    if (rd && !leditBusy && !/^(Not sliced|Sliced, but)/.test(rd.textContent)) rd.textContent = k >= 0 ? 'This stack has an edit: the boxes show it.' : 'Set what changes on these layers, then Apply and slice.';
    /* (the window stays whole on the screen as its list grows) */
    var over = el.offsetTop + el.offsetHeight - (window.innerHeight - 8);
    if (over > 0) el.style.top = Math.max(8, el.offsetTop - over) + 'px';
  }
  /** The window's own controls, bound once (mount). */
  function stBind() {
    var sel = function (id, list) {
      var s = $(id);
      if (!s) return;
      [''].concat(list).forEach(function (p) { var o = document.createElement('option'); o.value = p; o.textContent = p ? stPatName(p) : 'As sliced'; s.appendChild(o); });
    };
    sel('ms-stack-sparse', ST_SPARSE); sel('ms-stack-solid', ST_SOLID);
    bind('ms-stack-toggle', 'click', function () { stArm(!st.armed); });
    bind('ms-stack-close', 'click', stClose);
    ['ms-stack-speed', 'ms-stack-flow', 'ms-stack-density', 'ms-stack-angle', 'ms-stack-width'].forEach(function (id) { bind(id, 'input', stTouched); });
    ['ms-stack-fill', 'ms-stack-sparse', 'ms-stack-solid', 'ms-stack-start'].forEach(function (id) { bind(id, 'change', stTouched); });
    [['ms-stack-speed-r', 'ms-stack-speed'], ['ms-stack-flow-r', 'ms-stack-flow']].forEach(function (p) {
      bind(p[0], 'input', function () { stSet(p[1], $(p[0]).value); stTouched(); });
      bind(p[1], 'input', function () { var v = stNum(p[1]); $(p[0]).value = v > 0 ? v : 100; });
    });
    /* the stack: its layers and its line type name the edit - another stack shows its own (unless something was typed) */
    var moved = function () { stLoad(); stSync(); };
    ['ms-stack-from', 'ms-stack-to'].forEach(function (id) { bind(id, 'input', moved); });
    bind('ms-stack-only', 'change', moved);
    bind('ms-stack-this', 'click', function () { stSetRange(st.zi, st.zi); moved(); });
    bind('ms-stack-run', 'click', function () { var r = stRunOf(st.feature, st.zi); stSetRange(r[0], r[1]); moved(); });
    bind('ms-stack-slider', 'click', function () { if (zr) { stSetRange(zr.lo, zr.hi); moved(); } });
    bind('ms-stack-reset', 'click', function () { st.dirty = false; ['ms-stack-speed', 'ms-stack-flow', 'ms-stack-fill', 'ms-stack-sparse', 'ms-stack-solid', 'ms-stack-density', 'ms-stack-angle', 'ms-stack-width'].forEach(function (id) { stSet(id, null); });
      stSet('ms-stack-speed-r', 100); stSet('ms-stack-flow-r', 100); var sc = $('ms-stack-start'); if (sc) sc.checked = false; stTouched(); });
    bind('ms-stack-apply', 'click', stApply);
    bind('ms-stack-wave-apply', 'click', stWaveApply);
    [].forEach.call(document.querySelectorAll('#ms-stack-wave-tabs button'), function (b) { b.addEventListener('click', function () { st.waveTab = b.dataset.tab; stSync(); }); });
    /* the window is dragged by its head */
    var head = $('ms-stack-head'), el = $('ms-stack');
    if (head && el) head.addEventListener('pointerdown', function (e) {
      if (e.target && e.target.id === 'ms-stack-close') return;
      var x0 = e.clientX - el.offsetLeft, y0 = e.clientY - el.offsetTop;
      var mv = function (ev) { el.style.left = Math.max(0, Math.min(window.innerWidth - 60, ev.clientX - x0)) + 'px'; el.style.top = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - y0)) + 'px'; };
      var up = function () { window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); };
      window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
      e.preventDefault();
    });
  }

  /* ============================================================================================================================
   * LINE EDIT (2026-12-20; docs/GSCOPE-EDIT.md). The owner: "Sometimes I feel like the slicer is stupid, and I need to be able to
   * manipulate what it draws in a custom way" - "an easy to use full-scale editor ... standard g-code edits". Hand edits to the lines
   * of the open slice, nothing made by the app: click a line on the slider's top layer (Shift adds), drag it to move it, drag an end
   * to make it reach further or stop shorter, or set its speed, flow, fan, order, direction - then Apply writes them into the file's
   * G-code (nso-gcode-edit.js) and opens it again here. The plate's slice hands the edited file to the Print card (Export and Send
   * carry it); an imported file is downloaded from here. Undo steps back a round; Revert is the file as it came.
   * ========================================================================================================================== */
  var xe = { open: false, busy: false, doc: null, text: null, part: null, runs: null, byId: null, byZi: null, sel: [], pending: [], history: [], group: null, drag: null, landing: null, said: '', eat: false };
  function xeOk() { return !!(doc && doc.kind === 'toolpath' && !previewMode && window.NSO_GcodeEdit && doc.nsoBytes); }
  function xeBind(text, part) {
    var E = window.NSO_GcodeEdit, zi = new Map();
    doc.segments.forEach(function (s) { if (s.mv && s.mv.line != null && !zi.has(s.mv.line)) zi.set(s.mv.line, s.zi); });
    xe.doc = doc; xe.text = text; xe.part = part; xe.runs = E.runs(text); xe.byId = {}; xe.byZi = {}; xe.sel = []; xe.pending = [];
    xe.runs.forEach(function (r) {
      for (var ln = r.first + 1; ln <= r.last + 1 && r.zi == null; ln++) if (zi.has(ln)) r.zi = zi.get(ln);
      xe.byId[r.id] = r;
      if (r.zi != null) (xe.byZi[r.zi] || (xe.byZi[r.zi] = [])).push(r);
    });
  }
  /** The open slice's G-code read for editing (once per document); a file just edited lands with its history. */
  function xeEnsure() {
    if (!xeOk()) return Promise.resolve(false);
    if (xe.doc === doc && xe.text) return Promise.resolve(true);
    var land = xe.landing;
    xe.landing = null;
    if (land && land.name === doc.name) {
      xeBind(land.text, land.part);
      xe.history = land.history; xe.said = land.said || ''; xe.busy = false;
      if (land.zr && doc.zLevels.length) { var near = function (z) { var b = 0; doc.zLevels.forEach(function (lz, k) { if (Math.abs(lz - z) < Math.abs(doc.zLevels[b] - z)) b = k; }); return b; }; setZRange(near(land.zr[0]), near(land.zr[1])); }
      return Promise.resolve(true);
    }
    var d0 = doc, zip;
    try { zip = window.NSO3MFRead.openZip(doc.nsoBytes); } catch (err) { return Promise.resolve(false); }
    var parts = window.NSOGcodeLines.listPlateGcode(zip);
    if (!parts.length) return Promise.resolve(false);
    return zip.read(parts[0].name).then(function (raw) {
      if (doc !== d0) return false;
      xeBind(new TextDecoder().decode(raw), parts[0].name);
      xe.history = []; xe.said = ''; xe.busy = false;
      return true;
    }, function () { return false; });
  }
  /** A line's points as the edits waiting would leave them, and whether it is deleted. */
  function xeShape(run) {
    var pts = run.pts.map(function (p) { return p.slice(); }), del = false, changed = false, extra = xe.drag && xe.drag.moved ? xe.drag : null;
    xe.pending.forEach(function (ed) {
      if (ed.run !== run.id) return;
      changed = true;
      if (ed.op === 'move') pts.forEach(function (p) { p[0] += ed.dx; p[1] += ed.dy; });
      else if (ed.op === 'start') pts[0] = ed.to.slice();
      else if (ed.op === 'end') pts[pts.length - 1] = ed.to.slice();
      else if (ed.op === 'reverse') pts.reverse();
      else if (ed.op === 'delete') del = true;
    });
    if (extra && extra.kind === 'move' && xe.sel.indexOf(run.id) >= 0) { pts.forEach(function (p) { p[0] += extra.d[0]; p[1] += extra.d[1]; }); changed = true; }
    if (extra && extra.kind !== 'move' && extra.run === run.id && extra.to) { pts[extra.kind === 'start' ? 0 : pts.length - 1] = extra.to.slice(); changed = true; }
    return { pts: pts, deleted: del, changed: changed };
  }
  function xeScreen(x, y) {
    var r = view.renderer.domElement.getBoundingClientRect(), q = new THREE.Vector3(x - doc.cx, zAt(zr.hi), -(y - doc.cy)).project(view.camera);
    return [r.left + (q.x + 1) / 2 * r.width, r.top + (1 - q.y) / 2 * r.height];
  }
  function xePtSeg(p, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }
  /** The line of the slider's top layer under the pointer, or null. */
  function xeHit(e) {
    var p = layerPointAt(e);
    if (!p || !xe.byZi) return null;
    var d = view.camera.position.distanceTo(view.controls.target), best = null, bd = Math.max(0.4, d * 0.012);
    (xe.byZi[zr.hi] || []).forEach(function (run) {
      var pts = xeShape(run).pts;
      for (var k = 1; k < pts.length; k++) { var dd = xePtSeg(p, pts[k - 1], pts[k]); if (dd < bd) { bd = dd; best = run; } }
    });
    return best ? { run: best, at: p } : null;
  }
  /** A selected line's end under the pointer (its dots): { run, kind: 'start' | 'end' }, or null. */
  function xeHandleAt(e) {
    var best = null, bd = 11;
    xe.sel.forEach(function (id) {
      var run = xe.byId[id];
      if (!run || run.zi !== zr.hi || run.locked) return;
      var pts = xeShape(run).pts;
      [['start', pts[0]], ['end', pts[pts.length - 1]]].forEach(function (h) {
        var s = xeScreen(h[1][0], h[1][1]), dd = Math.hypot(s[0] - e.clientX, s[1] - e.clientY);
        if (dd < bd) { bd = dd; best = { run: id, kind: h[0] }; }
      });
    });
    return best;
  }
  function xeAdd(ed) {
    /* a second drag of the same thing is the same edit, further: moves add up, a dragged end is where it was last put */
    var last = null;
    for (var k = xe.pending.length - 1; k >= 0; k--) if (xe.pending[k].run === ed.run) { last = xe.pending[k]; break; }
    if (last && last.op === ed.op && ed.op === 'move') { last.dx = +(last.dx + ed.dx).toFixed(3); last.dy = +(last.dy + ed.dy).toFixed(3); if (!last.dx && !last.dy) xe.pending.splice(xe.pending.indexOf(last), 1); return; }
    if (last && last.op === ed.op && (ed.op === 'start' || ed.op === 'end')) { last.to = ed.to; return; }
    if (last && last.op === ed.op && (ed.op === 'speed' || ed.op === 'flow' || ed.op === 'fan')) { last.pct = ed.pct; return; }
    if (last && last.op === 'reverse' && ed.op === 'reverse') { xe.pending.splice(xe.pending.indexOf(last), 1); return; }
    if (ed.op === 'delete' && xe.pending.some(function (q) { return q.run === ed.run && q.op === 'delete'; })) return;
    xe.pending.push(ed);
  }
  /** A press while Line edit is open: an end's dot (drag it), a line (pick it; drag moves the picked). True when the press was its. */
  function xePress(e) {
    if (!xe.open || xe.busy || !xeOk() || xe.doc !== doc || !xe.runs || !zr || leditPicking) return false;
    var h = xeHandleAt(e), hit = h ? null : xeHit(e);
    if (!h && !hit) return false;
    e.stopImmediatePropagation(); e.preventDefault();
    xe.eat = true;
    if (h) xe.drag = { kind: h.kind, run: h.run, moved: false, x0: e.clientX, y0: e.clientY, to: null };
    else {
      var id = hit.run.id, on = xe.sel.indexOf(id) >= 0;
      if (e.shiftKey) { if (on) xe.sel.splice(xe.sel.indexOf(id), 1); else xe.sel.push(id); }
      else if (!on) xe.sel = [id];
      xe.drag = xe.sel.indexOf(id) >= 0 && !xe.sel.some(function (q) { return xe.byId[q].locked; }) ? { kind: 'move', from: hit.at, d: [0, 0], moved: false, x0: e.clientX, y0: e.clientY } : null;
    }
    if (xe.drag) { window.addEventListener('pointermove', xeDragMove, true); window.addEventListener('pointerup', xeDragEnd, true); }
    xeSync();
    return true;
  }
  function xeDragMove(e) {
    var dg = xe.drag;
    if (!dg) return;
    if (!dg.moved && Math.hypot(e.clientX - dg.x0, e.clientY - dg.y0) < 4) return;
    var p = layerPointAt(e);
    if (!p) return;
    dg.moved = true;
    if (dg.kind === 'move') dg.d = [+(p[0] - dg.from[0]).toFixed(2), +(p[1] - dg.from[1]).toFixed(2)]; else dg.to = p;
    xeDraw();
    var rd = $('ms-xedit-read');
    if (rd) rd.textContent = dg.kind === 'move' ? 'Moving: X ' + dg.d[0].toFixed(2) + ', Y ' + dg.d[1].toFixed(2) + ' mm' : 'The line\'s ' + dg.kind + ' at X ' + p[0].toFixed(2) + ', Y ' + p[1].toFixed(2);
  }
  function xeDragEnd() {
    var dg = xe.drag;
    window.removeEventListener('pointermove', xeDragMove, true); window.removeEventListener('pointerup', xeDragEnd, true);
    xe.drag = null;
    if (dg && dg.moved) {
      if (dg.kind === 'move') { if (dg.d[0] || dg.d[1]) xe.sel.forEach(function (id) { xeAdd({ run: id, op: 'move', dx: dg.d[0], dy: dg.d[1] }); }); }
      else if (dg.to) xeAdd({ run: dg.run, op: dg.kind, to: dg.to });
    }
    xeSync();
  }
  /** The picked and the edited lines of the top layer, drawn over the slice: white picked, amber changed, red deleted; green start, orange end. */
  function xeDraw() {
    var v = view;
    if (xe.group) { if (xe.group.parent) xe.group.parent.remove(xe.group); xe.group.traverse(function (o) { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); xe.group = null; }
    drawDirty = true;
    if (!v || !xe.open || !xeOk() || xe.doc !== doc || !xe.runs || !zr) return;
    var ids = xe.sel.slice();
    xe.pending.forEach(function (ed) { if (ids.indexOf(ed.run) < 0) ids.push(ed.run); });
    var g = new THREE.Group(), y = zAt(zr.hi) + 0.06;
    g.name = 'line-edit';
    ids.forEach(function (id) {
      var run = xe.byId[id];
      if (!run || run.zi !== zr.hi) return;
      var sh = xeShape(run), picked = xe.sel.indexOf(id) >= 0, w = Math.max(0.2, (run.width || 0.42) * 0.55), pos = [];
      for (var k = 1; k < sh.pts.length; k++) {
        var a = sh.pts[k - 1], b = sh.pts[k], dx = b[0] - a[0], dy = b[1] - a[1], ln = Math.hypot(dx, dy);
        if (ln < 1e-6) continue;
        var nx = -dy / ln * w, ny = dx / ln * w, P = function (q, s) { return [q[0] + s * nx - doc.cx, y, -(q[1] + s * ny - doc.cy)]; };
        var q1 = P(a, 1), q2 = P(a, -1), q3 = P(b, -1), q4 = P(b, 1);
        pos.push.apply(pos, q1.concat(q2, q3, q1, q3, q4));
      }
      if (pos.length) {
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        var m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: sh.deleted ? 0xef4444 : sh.changed ? 0xfbbf24 : 0xffffff, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: sh.deleted ? 0.55 : picked ? 0.95 : 0.7 }));
        m.renderOrder = 997;
        g.add(m);
      }
      if (picked && !sh.deleted) [[sh.pts[0], 0x22c55e], [sh.pts[sh.pts.length - 1], 0xf97316]].forEach(function (h) {
        var dot = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.3, w * 1.3), 16, 12), new THREE.MeshBasicMaterial({ color: h[1], depthTest: false }));
        dot.renderOrder = 998;
        dot.position.set(h[0][0] - doc.cx, y + 0.05, -(h[0][1] - doc.cy));
        g.add(dot);
      });
    });
    xe.group = g;
    v.scene.add(g);
  }
  /** The layer's lines in the order they would be laid with the edits waiting: [ids]. */
  function xeOrder(run) {
    var E = window.NSO_GcodeEdit, all = xe.runs.filter(function (r) { return r.layer === run.layer; }), lst = all.map(function (r) { return r.id; });
    xe.pending.forEach(function (ed) {
      var r = xe.byId[ed.run];
      if (ed.op !== 'order' || !r || r.layer !== run.layer) return;
      E.reorder(lst, all.filter(function (q) { return q.object === r.object; }).map(function (q) { return q.id; }), r.id, ed);
    });
    return lst;
  }
  function xeWords(ed) {
    var r = xe.byId[ed.run], who = r ? (r.feature || 'Line') + (r.zi != null ? ', layer ' + (r.zi + 1) : '') : 'A line';
    var what = ed.op === 'speed' ? 'speed ' + ed.pct + ' %' : ed.op === 'flow' ? 'flow ' + ed.pct + ' %' : ed.op === 'fan' ? 'fan ' + ed.pct + ' %' : ed.op === 'delete' ? 'deleted'
      : ed.op === 'move' ? 'moved X ' + ed.dx.toFixed(2) + ', Y ' + ed.dy.toFixed(2) : ed.op === 'start' ? 'start to X ' + ed.to[0].toFixed(2) + ', Y ' + ed.to[1].toFixed(2)
      : ed.op === 'end' ? 'end to X ' + ed.to[0].toFixed(2) + ', Y ' + ed.to[1].toFixed(2) : ed.op === 'reverse' ? 'laid from its other end'
      : ed.first ? 'laid first' : ed.last ? 'laid last' : ed.before != null ? 'laid earlier' : 'laid later';
    return who + ': ' + what;
  }
  function xeSync() {
    var row = $('ms-xedit-row'), box = $('ms-xedit'), tg = $('ms-xedit-toggle');
    if (row) row.style.display = doc && doc.kind === 'toolpath' && !previewMode ? '' : 'none';
    if (tg) tg.setAttribute('aria-expanded', String(xe.open));
    if (box) box.hidden = !xe.open;
    if (!xe.open || !xeOk()) { xeDraw(); return; }
    if (xe.doc !== doc || !xe.text) {
      var rd0 = $('ms-xedit-read');
      if (rd0 && !xe.landing) rd0.textContent = 'Reading the file\'s lines...';
      xeEnsure().then(function (ok) { if (ok) xeSync(); else if (rd0) rd0.textContent = 'This file\'s G-code could not be read for editing.'; });
      xeDraw();
      return;
    }
    xe.sel = xe.sel.filter(function (id) { return xe.byId[id]; });
    var n = xe.sel.length, one = n === 1 ? xe.byId[xe.sel[0]] : null, locked = xe.sel.some(function (id) { return xe.byId[id].locked; });
    var selEl = $('ms-xedit-sel');
    if (selEl) {
      if (!n) selEl.textContent = 'Nothing picked.';
      else if (one) { var ord = xeOrder(one); selEl.textContent = (one.feature || 'Line') + ' - ' + one.len.toFixed(1) + ' mm' + (one.f > 0 ? ', ' + Math.round(one.f / 60) + ' mm/s' : '') + (one.fan != null ? ', fan ' + one.fan + ' %' : '') +
        ', laid ' + (ord.indexOf(one.id) + 1) + ' of ' + ord.length + ' on its layer' + (one.locked ? ' - ' + one.locked + ': speed and fan only' : ''); }
      else selEl.textContent = n + ' lines picked' + (locked ? ' (some can take speed and fan only)' : '');
    }
    ['ms-xedit-set', 'ms-xedit-reverse', 'ms-xedit-delete', 'ms-xedit-first', 'ms-xedit-earlier', 'ms-xedit-later', 'ms-xedit-last', 'ms-xedit-nudge', 'ms-xedit-none'].forEach(function (id) { setDisabled($(id), !n || xe.busy); });
    setDisabled($('ms-xedit-apply'), !xe.pending.length || xe.busy);
    setDisabled($('ms-xedit-undo'), !xe.history.length || xe.busy);
    setDisabled($('ms-xedit-revert'), !xe.history.length || xe.busy);
    setDisabled($('ms-xedit-download'), xe.busy);
    var ap = $('ms-xedit-apply');
    if (ap) ap.textContent = xe.pending.length ? 'Apply ' + xe.pending.length + ' edit' + (xe.pending.length === 1 ? '' : 's') : 'Apply edits';
    var ul = $('ms-xedit-list');
    if (ul) {
      ul.innerHTML = '';
      xe.pending.forEach(function (ed, k) {
        var it = document.createElement('div'); it.className = 'ms-ledit-item';
        var t = document.createElement('span'); t.textContent = xeWords(ed);
        var x = document.createElement('button'); x.type = 'button'; x.textContent = '\u00d7'; x.title = 'Drop this edit'; x.setAttribute('aria-label', 'Drop: ' + xeWords(ed));
        x.addEventListener('click', function () { xe.pending.splice(k, 1); xeSync(); });
        it.appendChild(t); it.appendChild(x); ul.appendChild(it);
      });
    }
    var rd = $('ms-xedit-read');
    if (rd && !xe.busy && !(xe.drag && xe.drag.moved)) rd.textContent = xe.said ? xe.said
      : xe.pending.length ? 'Waiting: ' + xe.pending.length + ' edit' + (xe.pending.length === 1 ? '' : 's') + ' (amber). Apply writes them into the file.'
      : n ? 'Drag the line to move it; drag its green (start) or orange (end) dot to make it reach further or stop shorter.'
      : 'Click a line on the slider\'s top layer (Shift adds another).' + (xe.history.length ? ' This file holds ' + xe.history.length + ' round' + (xe.history.length === 1 ? '' : 's') + ' of hand edits.' : '');
    xe.said = xe.pending.length || n ? '' : xe.said;
    xeDraw();
  }
  /** The slice's 3MF with its plate G-code (and that G-code's MD5) replaced: the Print card's packer does it. */
  function xeRepack(bytes, part, text) {
    var P = window.NSO_Print && window.NSO_Print.card;
    return P && P.repackGcode ? P.repackGcode(bytes, part, text) : Promise.reject(new Error('the Print card is not loaded'));
  }
  /** The file's G-code becomes `text`: packed, handed to the Print card (the plate's slice) and opened here again on the same layers. */
  function xeCommit(text, said, history) {
    var rd = $('ms-xedit-read'), name = doc.name, card = onCardSlice(), P = leditCard();
    xe.busy = true;
    if (rd) rd.textContent = 'Writing the file...';
    xeSync();
    var fail = function (why) { xe.busy = false; xe.landing = null; xe.said = 'Not written: ' + why; xeSync(); };
    return xeRepack(doc.nsoBytes, xe.part, text).then(function (bytes) {
      xe.landing = { name: name, text: text, part: xe.part, history: history, said: said, zr: zr ? [zAt(zr.lo), zAt(zr.hi)] : null };
      if (card) {
        if (!P || !P.setEdited || !P.setEdited(bytes, history.length)) return fail('the Print card\'s slice has moved on - slice the plate again.');
        if (!P.previewInGscope({ asSlice: true })) return fail('G-scope could not open the edited file.');
        return true;
      }
      return load(name, bytes.slice().buffer).then(function (d) { if (!d) return fail('the edited file did not open.'); xeSync(); return true; });
    }, function (err) { fail((err && err.message) || String(err)); });
  }
  function xeApply() {
    if (!xe.pending.length || xe.busy || xe.doc !== doc) return Promise.resolve(false);
    var res = window.NSO_GcodeEdit.apply(xe.text, xe.pending), n = xe.pending.length - res.errors.length;
    if (res.text === xe.text) { xe.said = res.errors.length ? 'Not made: ' + res.errors.join('; ') : 'Nothing to change.'; xe.pending = []; xeSync(); return Promise.resolve(false); }
    var hist = xe.history.concat([xe.text]).slice(-20);
    return xeCommit(res.text, n + ' edit' + (n === 1 ? '' : 's') + ' written into the file' + (res.errors.length ? '; not made: ' + res.errors.join('; ') : '') + (onCardSlice() ? '. The Print card\'s Export and Send carry them; slicing again starts from the slicer\'s lines.' : '. Download saves the edited file.'), hist);
  }
  function xeUndo() { if (!xe.history.length || xe.busy) return Promise.resolve(false); var h = xe.history.slice(), t = h.pop(); return xeCommit(t, 'The last round of edits undone.', h); }
  function xeRevert() { if (!xe.history.length || xe.busy) return Promise.resolve(false); return xeCommit(xe.history[0], 'The file as it came: every hand edit taken out.', []); }
  function xeDownload() {
    if (!doc || !doc.nsoBytes) return;
    var a = document.createElement('a'), url = URL.createObjectURL(new Blob([doc.nsoBytes], { type: 'application/octet-stream' }));
    a.href = url; a.download = doc.name.replace(/(\.gcode)?\.3mf$/i, '') + (xe.history.length ? '-edited' : '') + '.gcode.3mf';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  /** One of the box's buttons, on every picked line. */
  function xeDo(op) {
    if (!xe.sel.length || xe.busy) return;
    var num = function (id) { var v = parseFloat(($(id) || {}).value); return isFinite(v) ? v : null; };
    xe.sel.slice().forEach(function (id) {
      var run = xe.byId[id];
      if (op === 'set') {
        var sp = num('ms-xedit-speed'), fl = num('ms-xedit-flow'), fn = num('ms-xedit-fan');
        if (sp != null && sp > 0 && sp !== 100) xeAdd({ run: id, op: 'speed', pct: Math.max(5, Math.min(500, Math.round(sp))) });
        if (fl != null && fl > 0 && fl !== 100 && !run.locked) xeAdd({ run: id, op: 'flow', pct: Math.max(5, Math.min(300, Math.round(fl))) });
        if (fn != null && fn >= 0) xeAdd({ run: id, op: 'fan', pct: Math.max(0, Math.min(100, Math.round(fn))) });
      } else if (run.locked) return;
      else if (op === 'nudge') { var dx = num('ms-xedit-dx') || 0, dy = num('ms-xedit-dy') || 0; if (dx || dy) xeAdd({ run: id, op: 'move', dx: dx, dy: dy }); }
      else if (op === 'reverse' || op === 'delete') xeAdd({ run: id, op: op });
      else if (op === 'first') xe.pending.push({ run: id, op: 'order', first: true });
      else if (op === 'last') xe.pending.push({ run: id, op: 'order', last: true });
      else if (op === 'earlier' || op === 'later') {
        var lst = xeOrder(run), at = lst.indexOf(id), step = op === 'earlier' ? -1 : 1, k = at + step;
        while (k >= 0 && k < lst.length && xe.byId[lst[k]].object !== run.object) k += step;
        if (k >= 0 && k < lst.length) xe.pending.push(op === 'earlier' ? { run: id, op: 'order', before: lst[k] } : { run: id, op: 'order', after: lst[k] });
      }
    });
    if (op === 'set') ['ms-xedit-speed', 'ms-xedit-flow', 'ms-xedit-fan'].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
    if (op === 'nudge') ['ms-xedit-dx', 'ms-xedit-dy'].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
    xeSync();
  }
  function xeSetOpen(on) { xe.open = !!on; if (!xe.open) { xe.sel = []; } xeSync(); return xe.open ? xeEnsure().then(function (ok) { xeSync(); return ok; }) : Promise.resolve(false); }

  function syncMeasure() {
    var M = window.NSOMeasure, head = $('ms-measure-head');
    if (!measureOpen || !head) return;
    var feats = $('ms-measure-feats'), layersBox = $('ms-measure-layers'), warn = $('ms-measure-warn');
    if (!M) { head.textContent = 'The measuring script did not load.'; return; }
    var m = measureItems();
    if (!m.items.length) {
      measureLast = null;
      head.textContent = !doc || doc.kind !== 'toolpath' ? 'A slice is measured: flip the switch to Slice.' : 'Nothing is selected or drawn.';
      feats.textContent = ''; layersBox.textContent = ''; if (warn) warn.hidden = true;
      return;
    }
    var sum = M.summarize(m.items), rows = measureLayersOpen ? M.layerRows(m.items) : null;
    measureLast = { sum: sum, rows: rows, what: m.what };
    head.textContent = m.what + ': ' + sum.moves + ' moves, ' + sum.lengthMm.toFixed(0) + ' mm, ' + sum.layers + ' layers, Z ' +
      sum.zMin.toFixed(2) + ' - ' + sum.zMax.toFixed(2) + ' (average move ' + sum.avgMoveMm.toFixed(2) + ' mm)';
    var L = [];
    sum.features.forEach(function (f) { L.push(padR(f.feature, 24) + padL(f.moves, 7) + padL(f.lengthMm.toFixed(0), 8)); });
    feats.textContent = L.join('\n');
    // the line types one plate has and the other has not (the whole of each plate, not the selection)
    if (warn) {
      var osum = otherPlateSummary(), msg = '';
      if (osum) {
        var cmp = M.compare(M.summarize(doc.segments), osum);
        if (cmp.onlyA.length) msg += 'Only on this plate: ' + cmp.onlyA.join(', ') + '. ';
        if (cmp.onlyB.length) msg += 'Only on the other plate: ' + cmp.onlyB.join(', ') + '.';
      }
      warn.hidden = !msg; warn.textContent = msg;
    }
    if (measureLayersOpen) {
      var out = [padR('Z', 7) + padR('line', 11) + padL('runs', 5) + padL('long', 5) + padL('mm', 6) + padL('deg', 5) + padL('pitch', 6) + padL('w x d', 11)];
      var shown = rows.filter(function (r) { return /^Support/.test(r.feature); }).slice(0, 120);
      shown.forEach(function (r) {
        out.push(padR(r.z.toFixed(2), 7) + padR(shortFeature(r.feature), 11) + padL(r.runs, 5) + padL(r.longLines, 5) + padL(r.lengthMm.toFixed(0), 6) + padL(r.domDeg, 5) +
          padL(r.pitchMm == null ? '-' : r.pitchMm.toFixed(2), 6) + padL(r.widthMm.toFixed(1) + 'x' + r.depthMm.toFixed(1), 11));
      });
      layersBox.textContent = shown.length ? out.join('\n') : 'No support lines in what is measured: select a head\'s supports (the Features list, or a Region).';
    }
  }

  function setMeasureOpen(on) {
    if (on && !measureOpen) pushStep(function () { if (!measureOpen) return false; setMeasureOpen(false); return true; });
    measureOpen = !!on;
    var box = $('ms-measure'), b = $('ms-measure-toggle');
    if (box) box.hidden = !measureOpen;
    if (b) b.setAttribute('aria-expanded', String(measureOpen));
    syncMeasure();
  }
  function setMeasureLayers(on) {
    if (on && !measureLayersOpen) pushStep(function () { if (!measureLayersOpen) return false; setMeasureLayers(false); return true; });
    measureLayersOpen = !!on;
    var box = $('ms-measure-layers'), b = $('ms-measure-layers-toggle');
    if (box) box.hidden = !measureLayersOpen;
    if (b) b.setAttribute('aria-pressed', String(measureLayersOpen));
    syncMeasure();
  }
  /** The numbers as text (computes the layer rows even if that list is folded). */
  function measureReport() {
    var M = window.NSOMeasure, m = measureItems();
    if (!M || !m.items.length) return '';
    return M.report(M.summarize(m.items), M.layerRows(m.items).filter(function (r) { return /^Support/.test(r.feature); }), plateTitle(plateName) + ' - ' + m.what);
  }
  function copyMeasure() {
    var text = measureReport();
    if (!text) { say('Measure: nothing to copy.', true); return text; }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) { /* the text is still returned */ }
      document.body.removeChild(ta);
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(fallback); else fallback();
    } catch (e) { fallback(); }
    say('Measure: report copied.');
    return text;
  }

  // --- PLAY: a layer, in real time, as the nozzle printed it -------------------------
  //
  // Bambu Studio's horizontal move slider with a play button. The layer is the
  // slider's TOP step (one step is one layer); its moves are read in file order,
  // and between them the moves that lay nothing - travels, retractions,
  // unretractions, wipes and Z hops (parseGcode's `motions`) - so the nozzle goes
  // the whole way it went and never jumps. Each move takes the time its feed rate
  // gives it (no acceleration), and Play runs that clock at a chosen multiple of
  // real time; the nozzle glides along a move rather than stepping a move at a time.
  // The played part is drawn over the view in bright lines that fade with age (the
  // trail), travels as dashed lines at their real height (a Z hop shows), wipes in
  // violet, a red dot where it retracted and a green one where it primed again,
  // and a marker on the nozzle coloured by what it is doing. It changes nothing:
  // the document, the selection and the Features list are as they were, and it
  // draws nothing while it is shut. Shut, or the layer or plate changing, it is gone.

  var playOpen = false, playPos = 0, playT = 0, playMoves = [], playKey = '', playRunning = false, playRaf = 0, playLast = 0, playGroup = null;
  var PLAY_TRAIL = 80;                       // moves behind the nozzle that fade from bright to dim
  var playFollow = false;                    // the nozzle is following the slider's part-way handle
  // Feed rates where the file set none, and the timeline itself: NSOGcodeLines's playTimeline (Node checks it in gcode:lines).
  var PLAY_FALLBACK_MMS = window.NSOGcodeLines.PLAY_FALLBACK_MMS;
  var PLAY_KIND_NAME = { travel: 'Travel', wipe: 'Wipe', retract: 'Retract', unretract: 'Unretract', zmove: 'Z move', jump: 'Jump' };
  var PLAY_MARKER = { print: 0xffa63a, travel: 0xb8c4d4, wipe: 0xc07cff, retract: 0xff4d4d, unretract: 0x4cd964, zmove: 0xffe14d, jump: 0xb8c4d4 };

  function playLayerMoves() {
    if (!doc || doc.kind !== 'toolpath' || !zr) return { key: '', list: [], zi: -1 };
    var zi = zr.hi, list = layerDrawn(zi), last = list.length ? list[list.length - 1].id : '';
    var key = plateName + ':' + zi + ':' + doc.segments.length + ':' + list.length + ':' + (list.length ? list[0].id : '') + ':' + last + ':' + subKey();
    if (playKey === key) return { key: key, list: playMoves, zi: zi, same: true };
    return { key: key, list: list, zi: zi, same: false };
  }

  /** A list of printing moves as Play's timeline (NSOGcodeLines.playTimeline, which says what it holds). Kept per list. */
  var timelineKept = new WeakMap();
  function playTimeline(list) {
    var tl = timelineKept.get(list);
    if (tl && tl.doc === doc) return tl;
    tl = window.NSOGcodeLines.playTimeline(list, window.NSOGcodeLines.motionsByAfter(doc && doc.parsed));
    tl.doc = doc;
    timelineKept.set(list, tl);
    return tl;
  }

  /** The time the nozzle finishes the list's `n`-th printing move (0: the start; the list's length: the very end). */
  function tlTimeAtMove(tl, n) {
    if (n <= 0) return 0;
    if (n >= tl.printEnd.length) return tl.T;
    return tl.printEnd[n - 1];
  }
  /** How many printing moves are done at time `t`. */
  function tlMovesAt(tl, t) {
    var a = tl.printEnd, lo = 0, hi = a.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (a[mid] <= t + 1e-9) lo = mid + 1; else hi = mid; }
    return lo;
  }
  /** The index of the step the nozzle is in (or has just finished) at time `t`; -1 at the start. */
  function tlItemAt(tl, t) {
    var a = tl.items, lo = 0, hi = a.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (a[mid].t0 < t - 1e-9) lo = mid + 1; else hi = mid; }
    return lo - 1;
  }

  function playClear() {
    if (playGroup && view) { view.scene.remove(playGroup); disposeTree(playGroup); }
    playGroup = null;
  }

  /* Play draws nothing of its own since the toolpath bar (2026-12-17): it moves the bar, and the part-drawn top layer
     (drawScrub) draws the nozzle and its trail. */
  function playDraw() { playClear(); }

  /**
   * The nozzle at time `t` of timeline `tl`: the moves up to it in bright lines that
   * fade with age, travels dashed at their real height, wipes violet, a red dot
   * where it retracted and a green one where it primed, and the marker - coloured
   * by what the nozzle is doing (red on a travel made retracted). The step it is in
   * is drawn up to where it has got.
   */
  function timelineGroup(tl, t) {
    var cx = doc.cx, cy = doc.cy, g = new THREE.Group(), items = tl.items, LIFT = 0.12;
    g.position.x = plateOffset(plateName);
    var k = tlItemAt(tl, t), pr = [], prCol = [], tr = [], wp = [], pts = [], ptCol = [], i, it, retracted = false, printsSeen = 0;
    var kPrint = 0;
    for (i = 0; i <= k; i++) if (items[i].kind === 'print') kPrint++;
    function frac(it) { return it.dur > 0 ? Math.max(0, Math.min(1, (t - it.t0) / it.dur)) : 1; }
    for (i = 0; i <= k; i++) {
      it = items[i];
      var f = i === k ? frac(it) : 1;
      var ax = it.x0 - cx, ay = it.z0 + LIFT, az = -(it.y0 - cy);
      var bx = it.x0 + (it.x1 - it.x0) * f - cx, by = it.z0 + (it.z1 - it.z0) * f + LIFT, bz = -(it.y0 + (it.y1 - it.y0) * f - cy);
      if (it.kind === 'print') {
        printsSeen++;
        pr.push(ax, ay, az, bx, by, bz);
        var a = Math.min(1, (kPrint - printsSeen) / PLAY_TRAIL), r = 0.55 - 0.45 * a, gr = 0.95 - 0.6 * a, b = 1.0 - 0.55 * a;
        prCol.push(r, gr, b, r, gr, b);
        retracted = false;
      } else if (it.kind === 'travel' || it.kind === 'jump' || it.kind === 'zmove') {
        if (it.len > 1e-6) tr.push(ax, ay, az, bx, by, bz);
      } else if (it.kind === 'wipe') {
        wp.push(ax, ay, az, bx, by, bz);
        retracted = true;
      } else if (it.kind === 'retract') {
        pts.push(ax, ay, az); ptCol.push(1, 0.3, 0.3);
        retracted = true;
      } else if (it.kind === 'unretract') {
        pts.push(ax, ay, az); ptCol.push(0.3, 0.85, 0.4);
        retracted = false;
      }
    }
    function lines(arr, mat, order, dashed) {
      if (!arr.length) return null;
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
      var l = new THREE.LineSegments(geo, mat);
      if (dashed) l.computeLineDistances();
      l.renderOrder = order; g.add(l);
      return l;
    }
    if (pr.length && !showLook) {
      var pl = lines(pr, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }), 999);
      pl.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(prCol), 3));
    }
    if (MOVES_OFF || showLook) { tr = []; wp = []; pts = []; }          /* (the list's Moves, unchecked; the show look draws none) */
    lines(tr, new THREE.LineDashedMaterial({ color: 0x8a96a6, dashSize: 0.6, gapSize: 0.5, depthTest: false, transparent: true, opacity: 0.8 }), 998, true);
    lines(wp, new THREE.LineDashedMaterial({ color: 0xc07cff, dashSize: 0.3, gapSize: 0.2, depthTest: false, transparent: true, opacity: 0.95 }), 998, true);
    if (pts.length) {
      var pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
      pg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(ptCol), 3));
      var pm = new THREE.Points(pg, new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, vertexColors: true, depthTest: false, transparent: true }));
      pm.renderOrder = 1001; g.add(pm);
    }
    // the nozzle
    var hx, hy, hz, kind = 'print';
    if (k < 0) {
      var first = items[0];
      hx = first ? first.x0 : 0; hy = first ? first.y0 : 0; hz = first ? first.z0 : 0;
    } else {
      it = items[k]; var fk = frac(it);
      hx = it.x0 + (it.x1 - it.x0) * fk; hy = it.y0 + (it.y1 - it.y0) * fk; hz = it.z0 + (it.z1 - it.z0) * fk;
      kind = it.kind;
    }
    var col = PLAY_MARKER[kind] || PLAY_MARKER.print;
    if ((kind === 'travel' || kind === 'zmove' || kind === 'jump') && retracted) col = PLAY_MARKER.retract;
    var nb = nozzleBody(col);
    nb.position.set(hx - cx, hz, -(hy - cy)); g.add(nb);
    g.userData.at = { x: hx, y: hy, z: hz };
    g.userData.kind = kind; g.userData.retracted = retracted;
    return g;
  }

  // --- the slider's top handle, between layers ---------------------------------------
  //
  // Drag the top handle of a slice and the piece is printed as you go: every layer
  // under the handle whole, the layer it stands in drawn up to the nozzle (the moves
  // the handle has passed, in print order), nothing above. Isolated, it is the
  // isolation's own moves - one piece, bottom to top. The whole layers are the
  // overview's (rebuilt on crossing a layer, as before); only the part layer is
  // built here, a layer's lines a frame, with Play's trail and marker on the nozzle
  // (Play's own, when its row is open, so the two never draw twice).

  var scrubHead = null;

  function scrubClear() {
    if (scrubHead && view) { view.scene.remove(scrubHead); disposeTree(scrubHead); }
    scrubHead = null;
    if (!view) return;
    [view.overviewGroup, view.detailGroup].forEach(function (grp) {
      for (var i = grp.children.length - 1; i >= 0; i--) {
        var c = grp.children[i];
        if (c.userData && c.userData.scrub) { grp.remove(c); disposeTree(c); }
      }
    });
  }

  function drawScrub() {
    scrubClear();
    var t = scrubTop();
    if (!t || !view || !t.list.length) return;
    var keys = Object.keys(doc.groups || {}), grp = isolated ? view.detailGroup : view.overviewGroup;
    if (showLook) showSync();
    else colourGroups(t.list.slice(0, t.cut), function (f) { return colorForGroup(f, Math.max(0, keys.indexOf(f))); }).forEach(function (gr) {
      var feature = gr.feature, color = gr.colour, travel = feature === 'Travel', segs = gr.segs;
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(segPositions(segs), 3));
      var mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: color, transparent: travel, opacity: travel ? 0.35 : 1.0 }));
      mesh.userData.feature = feature; mesh.userData.scrub = true; mesh.raycast = function () {};
      grp.add(mesh);
      if (trueWidth && renderMode !== 'solid' && !travel) {
        var rb = beadMesh(segs, color);
        if (rb) { rb.userData.feature = feature; rb.userData.scrub = true; grp.add(rb); }
      }
    });
    if (!playOpen) { scrubHead = timelineGroup(playTimeline(t.list), t.t); view.scene.add(scrubHead); }
  }

  // --- THE SHOW LOOK (docs/GSCOPE.md item 18) ---------------------------------------
  //
  // A toggle on the toolpath bar, off by default: everything laid in one matte tan, rounded, the strand being laid now in
  // cyan, no lines, travels or trail, and the nozzle. The beads are ONE mesh of the piece (nso_gscope_show.js), built when
  // what can be shown changes (a file, an isolation, a line type) and never by the slider or Play: those move two draw
  // ranges over it - laid, and being laid - and draw the one move the nozzle stands in. The lines stay in the scene with
  // their material off, as in Solid, so a click picks what it did.

  var showLook = false, showKept = null;
  var SHOW_TAN = 0xb89b74, SHOW_CYAN = 0x12b0d0;

  function showDrop() {
    if (!showKept) return;
    [showKept.mesh, showKept.tip].forEach(function (m) { if (m && m.parent) m.parent.remove(m); });
    showKept.geo.dispose(); if (showKept.tip) showKept.tip.geometry.dispose();
    showKept.mats.forEach(function (m) { m.dispose(); });
    showKept = null;
  }

  /** The piece's beads as they can be shown now: kept until the document, the isolation, the Features list or what is cleared changes. */
  function showBeads() {
    var key = [featureSig(), CLEARED.size, subKey(), isolated ? currentSelection.length : -1].join('/'), k = showKept;
    if (k && k.doc === doc && k.n === doc.segments.length && k.cleared === CLEARED && k.key === key && k.sel === (isolated ? currentSelection : null)) return k;
    showDrop();
    // by layer, in print order inside each: a layer range is one stretch of the mesh, and so is the part of a layer laid so far
    var list = [], at = new Int32Array(doc.segments.length).fill(-1), layerAt = [];
    for (var zi = 0; zi < doc.zLevels.length; zi++) {
      layerAt.push(list.length);
      layerDrawn(zi).forEach(function (s) { if (s.feature !== 'Travel' && !lineOff(s)) { at[s.id] = list.length; list.push(s); } });
    }
    layerAt.push(list.length);
    var b = window.NSO_GscopeShow.buildBeads(list, doc.cx, doc.cy), geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(b.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(b.nor, 4, true));
    geo.setIndex(new THREE.BufferAttribute(b.idx, 1));
    geo.computeBoundingSphere();
    geo.userData.kept = true;
    var mats = [SHOW_TAN, SHOW_CYAN].map(function (c) { return new THREE.MeshStandardMaterial({ color: c, metalness: 0, roughness: 0.9 }); });
    mats.forEach(function (m) { m.userData.kept = true; });
    mats[1].emissive.setHex(0x04333e);
    var mesh = new THREE.Mesh(geo, mats);
    mesh.userData.show = true; mesh.raycast = function () {};
    showKept = { doc: doc, n: doc.segments.length, cleared: CLEARED, key: key, sel: isolated ? currentSelection : null,
      list: list, at: at, layerAt: layerAt, start: b.start, end: b.end, total: b.idx.length, geo: geo, mats: mats, mesh: mesh, tip: null, laid: 0, strand: 0 };
    return showKept;
  }

  function showAttach(grp) {
    if (!doc || doc.kind !== 'toolpath') return;
    grp.add(showBeads().mesh);
    showSync();
  }

  /** The draw ranges, from the slider and the bar. */
  function showSync() {
    if (!showLook || !view || !doc || doc.kind !== 'toolpath' || !zr) return;
    var k = showBeads(), grp = isolated ? view.detailGroup : view.overviewGroup;
    if (k.mesh.parent !== grp) grp.add(k.mesh);
    if (k.tip) { if (k.tip.parent) k.tip.parent.remove(k.tip); k.tip.geometry.dispose(); k.tip = null; }
    function from(i) { return i < k.list.length ? k.start[i] : k.total; }
    var a = k.layerAt[zr.lo], z = k.layerAt[zr.hi + 1], s0 = z, t = scrubTop();
    if (t) {
      z = k.layerAt[zr.hi];                                                  // the whole layers under it, then the lines laid of this one
      for (var i = t.cut - 1; i >= 0; i--) if (k.at[t.list[i].id] >= 0) { z = k.at[t.list[i].id] + 1; break; }
      s0 = z;
      var tl = playTimeline(t.list), q = tlItemAt(tl, t.t), it = q >= 0 ? tl.items[q] : null;
      if (it && it.kind === 'print' && k.at[it.seg.id] >= 0) {
        var me = k.at[it.seg.id], first = Math.max(k.layerAt[zr.hi], window.NSO_GscopeShow.strandStart(k.list, me)), f = it.dur > 0 ? Math.max(0, Math.min(1, (t.t - it.t0) / it.dur)) : 1;
        s0 = Math.min(z, first);
        if (me >= z && f > 1e-6) {                                            // the line the nozzle stands in, drawn as far as it has got
          var g = it.seg, pb = window.NSO_GscopeShow.buildBeads([{ x0: g.x0, y0: g.y0, x1: g.x0 + (g.x1 - g.x0) * f, y1: g.y0 + (g.y1 - g.y0) * f, z: g.z, mv: g.mv }], doc.cx, doc.cy);
          var pg = new THREE.BufferGeometry();
          pg.setAttribute('position', new THREE.BufferAttribute(pb.pos, 3));
          pg.setAttribute('normal', new THREE.BufferAttribute(pb.nor, 4, true));
          pg.setIndex(new THREE.BufferAttribute(pb.idx, 1));
          k.tip = new THREE.Mesh(pg, k.mats[1]);
          k.tip.userData.show = true; k.tip.raycast = function () {};
          grp.add(k.tip);
        }
      }
    }
    k.geo.clearGroups();
    var A = from(a), S = s0 > 0 && s0 === z ? k.end[z - 1] : from(s0), Z = z > 0 ? k.end[z - 1] : 0;
    if (S > A) k.geo.addGroup(A, S - A, 0);
    if (Z > S) k.geo.addGroup(S, Z - S, 1);
    k.laid = Math.max(0, s0 - a); k.strand = z - s0 + (k.tip ? 1 : 0);
  }

  function setShowLook(on) {
    on = !!on;
    if (on === showLook) { syncLooks(); return showLook; }
    var was = showLook;
    pushStep(function () { if (showLook === was) return false; setShowLook(was); return true; });
    showLook = on;
    if (view) { view.ambient.intensity = on ? 0.42 : 1.0; view.sun.intensity = on ? 0.85 : 0.8; }
    if (!on) showDrop();
    if (doc && view) { if (isolated) buildDetail(); viewChanged(); }
    syncLooks();
    return showLook;
  }

  // --- FOLLOW: the camera keeps to the nozzle (docs/GSCOPE.md item 19) ----------------
  //
  // On, the camera looks at the nozzle from one of two distances and goes with it, playing or scrubbing. It eases after
  // the nozzle and never lets it get further from the middle than FOLLOW_SLACK of the view. An orbit, a pan, a zoom or a
  // framing by hand turns it off where it stands. BACK gives the view back as it was before Follow.

  var followOn = false, followAt = 'wide', followT = 0, followSince = 0;
  var FOLLOW = { wide: { dist: 62, up: 30 }, close: { dist: 9, up: 15 } };     // mm from the tip, degrees over the layer
  var FOLLOW_SLACK = 0.35, FOLLOW_EASE_S = 0.18;

  /** Where the nozzle is, in view space: the head drawn, or - on a whole layer - where the layer ends. */
  function followPoint() {
    if (!doc || doc.kind !== 'toolpath' || !zr) return null;
    var h = scrubHead && scrubHead.userData.at;
    if (!h) {
      var tl = playMoves.length ? playTimeline(playMoves) : null, it = tl && tl.items[tl.items.length - 1];
      if (!it) return null;
      h = { x: it.x1, y: it.y1, z: it.z1 };
    }
    return toThree(h.x - doc.cx, h.y - doc.cy, h.z);
  }

  /** Every frame, before the controls' own update. */
  function followCam() {
    if (!followOn) return;
    var p = followPoint(), c = view.controls, cam = view.camera, F = FOLLOW[followAt], now = performance.now();
    if (!p) return;
    var dt = Math.min(0.25, Math.max(0, (now - followT) / 1000)), k = 1 - Math.exp(-dt / FOLLOW_EASE_S);
    followT = now;
    var off = cam.position.clone().sub(c.target), flat = Math.hypot(off.x, off.z), up = F.up * Math.PI / 180;
    if (flat < 1e-9) { off.x = 0; off.z = 1; flat = 1; }
    // the side it looks from is the one it had; the height and the distance are the view's own
    var want = new THREE.Vector3(off.x / flat * Math.cos(up) * F.dist, Math.sin(up) * F.dist, off.z / flat * Math.cos(up) * F.dist);
    var to = c.target.clone().lerp(p, k), lag = to.distanceTo(p), most = FOLLOW_SLACK * F.dist * Math.tan(cam.fov * Math.PI / 360);
    if (now - followSince > 900 && lag > most) to.lerp(p, 1 - most / lag);
    off.lerp(want, k);
    if (to.distanceTo(c.target) < 1e-5 && off.distanceTo(cam.position.clone().sub(c.target)) < 1e-5) return;
    c.target.copy(to);
    cam.position.copy(to).add(off);
    drawDirty = true;
  }

  function setFollow(on, at) {
    if (at === 'wide' || at === 'close') followAt = at;
    on = !!on && !!view && !!followPoint();
    if (on && !followOn) {
      var cam = view.camera.position.clone(), tgt = view.controls.target.clone();
      pushStep(function () {
        if (!view) return false;
        followOn = false;
        view.controls.enableDamping = false; view.controls.update(); view.controls.enableDamping = true;
        view.controls.target.copy(tgt); view.camera.position.copy(cam); view.controls.update();
        followClip(); drawDirty = true; syncLooks();
        return true;
      }, 'follow' + (++followT0));
      stepStacks[plateName][stepStacks[plateName].length - 1].kind = 'follow';       // (never folded into the one before: each has a view of its own)
      // what a drag is still easing out is spent first, as a framing does
      view.controls.enableDamping = false; view.controls.update(); view.controls.enableDamping = true;
    }
    if (on) { followT = followSince = performance.now(); drawDirty = true; }
    followOn = on;
    syncLooks();
    return followOn;
  }
  var followT0 = 0;
  /** The camera was moved by something else: Follow is off, the view left as it is. */
  function followByHand() { if (followOn) { followOn = false; syncLooks(); } }

  // --- THE HEIGHT GRAPH (docs/GSCOPE.md item 20) --------------------------------------
  //
  // Lower right of the toolpath bar, off by default: the nozzle's Z over the time the bar spans, a dot at now and its value.
  // The dashed line is the printer's climb cap (the planner's waveMaxClimb) over the height the nozzle comes down to after
  // the climb it is in. The trace is read once for what the bar spans; a frame only draws it and moves the dot.

  var heightOn = false, heightKept = null, heightHover = null, HEIGHT_COLS = 400;

  /** The climb cap of the printer the file is for: { layers, mm, model, known }, or null when the file names none. */
  function climbCap() {
    var c = doc && doc.parsed && doc.parsed.config || {}, P = window.NSOPrintPlanner, model = String(c.printer_model || '');
    if (!model || !P || !P.engineOptions) return null;
    var n = P.engineOptions(c).over.waveMaxClimb, h = parseFloat(c.layer_height) || 0.2;
    return n > 0 ? { layers: n, mm: n * h, h: h, model: model.replace(/^Bambu Lab /, ''), known: /A1 mini|P1S/i.test(model) } : null;
  }

  function heightData() {
    var b = spanBounds(), whole = playSpan !== 'layer', key = playSpanKey() + '/' + (whole ? b.join('-') : playKey) + '/' + featureSig() + subKey(), k = heightKept;
    if (k && k.doc === doc && k.key === key) return k;
    var total = whole ? spanTotal() : playMoves.length ? playTimeline(playMoves).T : 0, tr = null;
    if (total > 0) {
      var h = window.NSO_GscopeShow.heightTrace(total, HEIGHT_COLS);
      if (!whole) h.add(playTimeline(playMoves).items, 0);
      else {
        var pt = printTimes(), by = window.NSOGcodeLines.motionsByAfter(doc.parsed);
        for (var i = b[0]; i <= b[1]; i++) { var list = layerDrawn(i); if (list.length) h.add(window.NSOGcodeLines.playTimeline(list, by).items, pt.cum[i] - pt.cum[b[0]]); }
      }
      tr = h.done();
    }
    return (heightKept = { doc: doc, key: key, tr: tr, cap: climbCap() });
  }

  function heightNow() {
    var tl = playMoves.length ? playTimeline(playMoves) : null;
    if (!tl || !tl.items.length) return null;
    var k = tlItemAt(tl, playT), it = tl.items[Math.max(0, k)], f = k < 0 ? 0 : it.dur > 0 ? Math.max(0, Math.min(1, (playT - it.t0) / it.dur)) : 1;
    return { t: playSpan !== 'layer' ? printNow() : playT, z: it.z0 + (it.z1 - it.z0) * f };
  }

  function drawHeight() {
    var box = $('ms-height'), cv = $('ms-height-cv');
    if (!box || !cv) return;
    var live = heightOn && !!doc && doc.kind === 'toolpath' && !!zr;
    box.hidden = !live;
    if (!live) { heightKept = null; return; }
    var H = heightData(), tr = H.tr, now = heightNow(), val = $('ms-height-val'), note = $('ms-height-note');
    if (!tr || !now) { val.textContent = '\u2014'; note.textContent = ''; cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); return; }
    var c = window.NSO_GscopeShow.climbAt(tr, now.t), cap = H.cap, line = cap && c ? c.down + cap.mm : null;
    var w = cv.clientWidth || 196, h = cv.clientHeight || 72, dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    var g = cv.getContext('2d'), z0 = tr.zMin, z1 = Math.max(tr.zMax, line != null ? line : -Infinity), pad = 7, span = Math.max(0.4, z1 - z0);
    var X = function (t) { return 5 + (w - 10) * Math.max(0, Math.min(1, t / tr.total)); }, Y = function (z) { return h - pad - (h - 2 * pad) * (z - z0) / span; };
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    if (line != null) {
      g.strokeStyle = '#fab219'; g.lineWidth = 1; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(5, Y(line)); g.lineTo(w - 5, Y(line)); g.stroke(); g.setLineDash([]);
    }
    g.strokeStyle = '#3987e5'; g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath();
    for (var i = 0, n = tr.lo.length, on = false; i < n; i++) {
      if (tr.first[i] !== tr.first[i]) continue;
      var x = 5 + (w - 10) * (i + 0.5) / n;
      if (on) g.lineTo(x, Y(tr.first[i])); else { g.moveTo(x, Y(tr.first[i])); on = true; }
      if (tr.hi[i] - tr.lo[i] > 1e-4) { g.lineTo(x, Y(tr.lo[i])); g.lineTo(x, Y(tr.hi[i])); g.lineTo(x, Y(tr.last[i])); }
    }
    g.stroke();
    if (heightHover != null) { g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(heightHover), 0); g.lineTo(X(heightHover), h); g.stroke(); }
    g.beginPath(); g.arc(X(now.t), Y(now.z), 5, 0, 7); g.fillStyle = '#14181f'; g.fill();
    g.beginPath(); g.arc(X(now.t), Y(now.z), 3.5, 0, 7); g.fillStyle = '#ffffff'; g.fill();
    var most = cap ? Math.round(tr.drop / cap.h) : 0, text = 'Z ' + now.z.toFixed(2) + ' mm';
    if (heightHover != null) { var q = Math.max(0, Math.min(tr.lo.length - 1, Math.floor(heightHover / tr.total * tr.lo.length))); if (tr.last[q] === tr.last[q]) text = 'Z ' + tr.last[q].toFixed(2) + ' mm at ' + (tr.total < 120 ? fmtSecs(heightHover) : fmtHms(heightHover)); }
    val.textContent = text;
    note.textContent = !cap ? 'No climb cap: the file names no printer'
      : 'Cap ' + cap.layers + ' layers (' + (cap.known ? cap.model : 'the P1S\u2019s: none for ' + cap.model) + '); comes down ' + most + ' at most';
    H.shown = { z: now.z, t: now.t, line: line, most: most, cap: cap ? cap.layers : null, zMin: tr.zMin, zMax: tr.zMax, climbs: tr.climbs.length };
  }

  function setHeightGraph(on) {
    on = !!on;
    if (on === heightOn) return heightOn;
    var was = heightOn;
    pushStep(function () { if (heightOn === was) return false; setHeightGraph(was); return true; });
    heightOn = on;
    drawHeight(); syncLooks();
    return heightOn;
  }

  // --- CLEARANCE (docs/GSCOPE.md item 21) ----------------------------------------------
  //
  // Does anything on the toolhead touch what already stands? nso_clearance.js walks the file in the order it prints, against
  // the printer's envelope; here it is run a few milliseconds at a time once a slice opens, and shown: a summary line, red
  // marks on the scrubber and the layer slider, the move and the overlap in the readout, Play stopping there once, and a
  // side view. Off by default; the choice is kept for this browser, so every slice opened after says how it stands.

  var clearOn = (function () { try { return localStorage.getItem('nso.gscope.clearance') === '1'; } catch (e) { return false; } })();
  var clearKept = new WeakMap(), CLEAR_SLICE_MS = 12;

  /** The check of the document shown: begun if it has none. { env, state: 'none' | 'running' | 'done', hits, run, seen, byLayer }. */
  function clearOf() {
    if (!clearOn || !doc || doc.kind !== 'toolpath' || !doc.parsed || !window.NSO_Clearance) return null;
    var k = clearKept.get(doc);
    if (k && k.n === doc.segments.length) return k;
    var model = String((doc.parsed.config || {}).printer_model || ''), env = window.NSO_Clearance.envelopeFor(model), d = doc;
    k = { n: doc.segments.length, model: model.replace(/^Bambu Lab /, ''), env: env, state: env && env.ready ? 'running' : 'none', hits: [], run: null, seen: new Set(), key: '', at: [] };
    clearKept.set(doc, k);
    if (k.state !== 'running') return k;
    k.run = window.NSO_Clearance.start(doc.parsed, env);
    var go = function () {
      if (clearKept.get(d) !== k || !clearOn) { if (clearKept.get(d) === k) clearKept.delete(d); return; }      // switched off or the file changed: begun again when asked
      if (!k.run.run(CLEAR_SLICE_MS)) { if (doc === d) clearSay(k); setTimeout(go, 0); return; }
      var r = k.run.result(); k.run = null; k.state = 'done'; k.hits = r.hits; k.tested = r.tested;
      /* Play stops at a hit that says something new: the first of its part in a layer, and any deeper than those before it */
      var deep = {};
      k.hits.forEach(function (h) {
        h.zi = d.segments[h.next] ? d.segments[h.next].zi : 0;
        var q = h.part + h.zi; h.stop = !(h.over <= (deep[q] || 0) + 0.05); if (h.stop) deep[q] = h.over;
      });
      if (doc === d) syncBar();
    };
    setTimeout(go, 0);
    return k;
  }

  /** The hits with their place in Play's time: [{ h, zi, t, a, b }] (worst, first, last; seconds into the layer), by layer. Kept per view. */
  function clearTimes(k) {
    var key = playSpanKey() + subKey();
    if (k.key === key) return k.at;
    var tls = {}, out = [];
    function tlOf(zi) { return tls[zi] || (tls[zi] = (function () { var l = layerDrawn(zi), m = new Map(); if (l.length) playTimeline(l).items.forEach(function (it) { m.set(it.seg ? it.seg.mv : it.m, it); }); return { of: m, T: l.length ? playTimeline(l).T : 0 }; })()); }
    function find(s) { var zi = doc.segments[s.next].zi, me = s.mv || s.m, tries = [zi, zi - 1, zi + 1]; for (var i = 0; i < 3; i++) if (tries[i] >= 0 && tries[i] < zr.n) { var it = tlOf(tries[i]).of.get(me); if (it) return { zi: tries[i], it: it }; } return null; }
    k.hits.forEach(function (h) {
      var w = find({ next: h.next, mv: h.m ? null : doc.parsed.moves[h.next], m: h.m }), a = find(h.from), b = find(h.to);
      if (!w) return;                                          // not in view: isolated, cleared, another level alone
      var end = tlOf(w.zi).T * (1 - 1e-6), t = Math.max(1e-6, Math.min(end, w.it.t0 + w.it.dur * Math.max(1e-3, h.t)));
      out.push({ h: h, zi: w.zi, t: t, a: a && a.zi === w.zi ? Math.min(t, a.it.t0) : t, b: b && b.zi === w.zi ? Math.max(t, b.it.t0 + b.it.dur) : t });
    });
    out.sort(function (p, q) { return p.zi - q.zi || p.t - q.t; });
    k.key = key; k.at = out;
    return out;
  }
  /** The hit the bar stands in, or null. */
  function clearHere() {
    var k = clearOn && doc ? clearKept.get(doc) : null;
    if (!k || k.state !== 'done' || !k.hits.length || !zr || !(zr.part < 1)) return null;
    var best = null;
    clearTimes(k).forEach(function (q) { if (q.zi === zr.hi && playT >= q.a - 1e-6 && playT <= q.b + 1e-6 && (!best || Math.abs(q.t - playT) < Math.abs(best.t - playT))) best = q; });
    return best;
  }
  function hitWords(h) {
    return (h.kind === 'print' ? h.feature : PLAY_KIND_NAME[h.kind]) + (h.line ? ', line ' + h.line : '') + ': ' + h.part + ' overlaps what stands by ' + h.over.toFixed(2) + ' mm' +
      (h.part !== 'the nozzle' && h.over <= window.NSO_Clearance.ALLOWANCE ? ' (inside the ' + window.NSO_Clearance.ALLOWANCE + ' mm allowance)' : '');
  }

  /** The first stop Play has not made yet between two times of the span (seconds), or null. */
  function clearStop(from, to) {
    var k = clearOn && doc ? clearKept.get(doc) : null;
    if (!k || k.state !== 'done' || !k.hits.length) return null;
    var pt = playSpan !== 'layer' ? printTimes() : null, b = spanBounds(), hit = null, at = Infinity;
    clearTimes(k).forEach(function (q) {
      if (!q.h.stop || k.seen.has(q.h)) return;
      if (pt ? q.zi < b[0] || q.zi > b[1] : q.zi !== zr.hi) return;
      var t = pt ? pt.cum[q.zi] - pt.cum[b[0]] + q.t : q.t;
      if (t > from && t <= to && t < at) { hit = q; at = t; }
    });
    return hit ? { q: hit, t: at, k: k } : null;
  }
  /** To a hit: its layer on top, the bar at its worst moment. */
  function clearGo(q) {
    var pt = playSpan !== 'layer' ? printTimes() : null, b = spanBounds();
    if (playRunning) playRunSet(false);
    if (pt && q.zi >= b[0] && q.zi <= b[1]) printSeek(pt.cum[q.zi] - pt.cum[b[0]] + q.t);
    else { setZRange(Math.min(zr.lo, q.zi), q.zi); playSeekTime(q.t); }
  }
  /** The next hit worth a stop after where the bar is; past the last, the first. */
  function clearNext() {
    var k = clearOf(), now = zr && zr.part < 1 ? playT : Infinity;
    if (!k || k.state !== 'done') return null;
    var L = clearTimes(k).filter(function (q) { return q.h.stop; });
    if (!L.length) return null;
    var q = L.filter(function (p) { return p.zi > zr.hi || (p.zi === zr.hi && p.t > now + 1e-5); })[0] || L[0];
    clearGo(q);
    return q.h;
  }

  function clearSay(k) {
    var el = $('ms-clear-sum'), env = $('ms-clear-env'), nx = $('ms-clear-next');
    if (!el) return;
    var worst = k.hits.reduce(function (m, h) { return !m || h.over > m.over ? h : m; }, null), n = k.hits.length;
    el.textContent = k.state === 'running' ? 'Clearance: checking, ' + Math.floor(k.run.progress() * 100) + ' %'
      : k.state === 'none' ? 'Clearance: not available' : !n ? 'Clearance: passed'
      : 'Clearance: ' + n + ' hit' + (n === 1 ? '' : 's') + ', the worst ' + worst.over.toFixed(2) + ' mm (' + worst.part + ')' +
        (k.hits.every(function (h) { return h.part !== 'the nozzle' && h.over <= window.NSO_Clearance.ALLOWANCE; }) ? ', all inside the ' + window.NSO_Clearance.ALLOWANCE + ' mm allowance' : '');
    el.className = 'ms-clear-sum' + (k.state === 'done' ? n ? ' bad' : ' good' : '');
    env.textContent = k.state === 'none' ? (k.env ? k.env.name + ': ' + k.env.missing + '.' : k.model ? 'No toolhead measured for ' + k.model + '.' : 'The file names no printer.')
      : 'Toolhead: ' + k.env.name + ', approximate - ' + k.env.note + '.';
    nx.hidden = !(k.state === 'done' && n);
  }

  function drawClear() {
    var box = $('ms-clear'), k = clearOf(), here = null, sm = $('ms-scrub-marks'), zm = $('ms-zr-clear');
    if (!box) return;
    box.hidden = !k;
    if (k) { clearSay(k); here = clearHere(); }
    var L = k && k.state === 'done' && zr ? clearTimes(k) : [];
    // the scrubber: a mark each, one a half per cent of its length at most
    var pt = playSpan !== 'layer' ? printTimes() : null, b = spanBounds(), tot = pt ? spanTotal() : playMoves.length ? playTimeline(playMoves).T : 0, at = {};
    L.forEach(function (q) { if (pt ? q.zi >= b[0] && q.zi <= b[1] : q.zi === zr.hi) at[Math.round((pt ? pt.cum[q.zi] - pt.cum[b[0]] + q.t : q.t) / (tot || 1) * 200)] = 1; });
    marks(sm, Object.keys(at), function (v) { var e = document.createElement('i'); e.style.left = 'calc(8px + (100% - 16px) * ' + v / 200 + ')'; return e; });
    // the layer slider: a button a layer
    var zs = {}; L.forEach(function (q) { var z = zs[q.zi] || (zs[q.zi] = { n: 0, w: q.h }); z.n++; if (q.h.over > z.w.over) z.w = q.h; });
    marks(zm, Object.keys(zs), function (zi) {
      var e = document.createElement('button'), z = zs[zi];
      e.type = 'button'; e.dataset.zi = zi; e.style.bottom = (zr.n > 1 ? zi / (zr.n - 1) * 100 : 0) + '%';
      e.title = 'Layer ' + (+zi + 1) + ': ' + z.n + ' clearance hit' + (z.n === 1 ? '' : 's') + ', the worst ' + z.w.over.toFixed(2) + ' mm (' + z.w.part + ')\nClick: to the first of them';
      e.setAttribute('aria-label', e.title); return e;
    });
    var cv = $('ms-clear-view');
    cv.hidden = !(here && here.h.view);
    if (!cv.hidden) drawSection(here.h);
  }
  function marks(host, list, make) {
    if (!host) return;
    var sig = list.join(',');
    if (host.dataset.sig === sig) return;
    host.dataset.sig = sig; host.textContent = '';
    list.forEach(function (v) { host.appendChild(make(v)); });
    host.hidden = !list.length;
  }

  /** The side view of a hit: what stands (tan), the toolhead over it (grey), where they overlap (red), cut through the worst of it. */
  function drawSection(h) {
    var cv = $('ms-clear-cv'), cap = $('ms-clear-cap'), S = h.view, w = cv.clientWidth || 400, H = cv.clientHeight || 130, dpr = window.devicePixelRatio || 1, n = S.tops.length, i;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(H * dpr); }
    var g = cv.getContext('2d'), u0 = Math.max(S.from, Math.min(0, S.hit) - 7), u1 = Math.min(S.from + (n - 1) * S.step, Math.max(0, S.hit) + 7), kh = Math.round((S.hit - S.from) / S.step);
    var z0 = S.z - 1.2, z1 = Math.max(h.on.z, S.z + (isFinite(S.under[kh]) ? S.under[kh] : 0)) + 1.6, sx = w / (u1 - u0), sz = (H - 4) / (z1 - z0);
    var X = function (u) { return (u - u0) * sx; }, Y = function (z) { return H - 2 - (z - z0) * sz; };
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, H);
    for (i = 0; i < n; i++) {
      var u = S.from + i * S.step, x = X(u - S.step / 2), ww = sx * S.step + 0.6, top = S.tops[i], un = S.z + S.under[i];
      if (x + ww < 0 || x > w) continue;
      if (isFinite(un) && un < z1) { g.fillStyle = '#6b7280'; g.fillRect(x, 0, ww, Y(un)); }
      if (top > z0) { g.fillStyle = '#b89b74'; g.fillRect(x, Y(top), ww, H); }
      if (isFinite(un) && top > un + 0.02) { g.fillStyle = '#ef4444'; g.fillRect(x, Y(top), ww, Math.max(2, (top - un) * sz)); }
    }
    // the nozzle itself, in outline where the cut is beside it
    g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1; g.setLineDash(Math.abs(S.off) > 1 ? [3, 3] : []); g.beginPath();
    g.moveTo(X(-1.4), Y(S.z + 2)); g.lineTo(X(-0.5), Y(S.z)); g.lineTo(X(0.5), Y(S.z)); g.lineTo(X(1.4), Y(S.z + 2)); g.stroke(); g.setLineDash([]);
    g.strokeStyle = '#ffffff'; g.beginPath(); g.arc(X(S.hit), Y((h.on.z + Math.max(S.z, h.on.z - h.over)) / 2), 7, 0, 7); g.stroke();
    g.font = '10px system-ui, sans-serif'; g.fillStyle = '#e5e7eb'; g.textBaseline = 'bottom';
    g.textAlign = 'left'; g.fillText(S.along === 'y' ? 'front' : 'left', 4, H - 3); g.textAlign = 'right'; g.fillText(S.along === 'y' ? 'back' : 'right', w - 4, H - 3);
    cap.textContent = 'Side view through the overlap: what stands (tan), the toolhead (grey), ' + h.over.toFixed(2) + ' mm of overlap (red), ' + Math.abs(S.hit).toFixed(1) + ' mm ' +
      (S.along === 'y' ? S.hit >= 0 ? 'behind' : 'ahead of' : S.hit >= 0 ? 'to the right of' : 'to the left of') + ' the nozzle (outline). Heights drawn ' + (sz / sx).toFixed(1) + '\u00d7.';
  }

  function setClearance(on) {
    on = !!on;
    if (on === clearOn) return clearOn;
    var was = clearOn;
    pushStep(function () { if (clearOn === was) return false; setClearance(was); return true; });
    clearOn = on;
    try { localStorage.setItem('nso.gscope.clearance', on ? '1' : '0'); } catch (e) {}
    syncBar(); syncLooks();
    return clearOn;
  }

  /** The bar's second row: what each button says. */
  function syncLooks() {
    [['ms-play-show', showLook], ['ms-play-follow', followOn], ['ms-play-wide', followAt === 'wide'], ['ms-play-close', followAt === 'close'], ['ms-play-height', heightOn], ['ms-play-clear', clearOn]].forEach(function (q) {
      var b = $(q[0]);
      if (b) b.setAttribute('aria-pressed', String(q[1]));
    });
  }

  /**
   * THE NOZZLE, where the marker stood: a cone under a sock and a heater block (NSO_GscopeShow.nozzleShape: the A1 mini's as the owner
   * measured it, every other printer drawn alike; the tip the file's nozzle). In the show look it is bronze and grey; in the normal view
   * the cone keeps the marker's colours - what the nozzle is doing - and the body is see-through, so it hides no line. Shapes kept.
   */
  var nozzleKept = null;
  function nozzleBody(col) {
    var c = doc.parsed && doc.parsed.config || {}, dia = parseFloat(cfgList(c.nozzle_diameter)[0]) || 0.4, key = (c.printer_model || '') + ':' + dia;
    if (!nozzleKept || nozzleKept.key !== key) {
      if (nozzleKept) { nozzleKept.geos.forEach(function (x) { x.dispose(); }); (nozzleKept.show || []).concat(nozzleKept.plain || []).forEach(function (m) { m.dispose(); }); }
      var sh = window.NSO_GscopeShow.nozzleShape(c.printer_model, dia), pts = function (a) { return a.map(function (p) { return new THREE.Vector2(p[0], p[1]); }); };
      var bx = new THREE.BoxGeometry(sh.block.x, sh.block.z1 - sh.block.z0, sh.block.y);
      bx.translate(0, (sh.block.z0 + sh.block.z1) / 2, 0);
      nozzleKept = { key: key, shape: sh, geos: [new THREE.LatheGeometry(pts(sh.cone), 40), new THREE.LatheGeometry(pts(sh.sock), 40), bx] };
      nozzleKept.geos.forEach(function (x) { x.userData.kept = true; });
    }
    var mk = showLook ? 'show' : 'plain', mats = nozzleKept[mk];
    if (!mats) {
      mats = nozzleKept[mk] = nozzleKept.geos.map(function (geo, i) {
        var m = i === 0 ? new THREE.MeshStandardMaterial({ color: 0xb07a3c, metalness: showLook ? 0.25 : 0, roughness: 0.5, side: THREE.DoubleSide, transparent: true })
          : new THREE.MeshStandardMaterial({ color: i === 1 ? 0x4a4f57 : 0x7c828b, metalness: 0, roughness: 0.85, transparent: true, opacity: showLook ? 1 : 0.22, depthWrite: showLook });
        if (showLook) m.emissive.setHex([0x5a3a18, 0x1c1f23, 0x1c1f23][i]);         /* lit from over it, its underside would be black */
        m.userData.kept = true;
        return m;
      });
    }
    if (!showLook) { mats[0].color.setHex(col); mats[0].emissive.setHex(col).multiplyScalar(0.35); }
    var g = new THREE.Group();
    nozzleKept.geos.forEach(function (geo, i) {
      var m = new THREE.Mesh(geo, mats[i]);
      m.renderOrder = 1002 + i * 0.1;                       // over the trail; the cone first, so the see-through body lies over it
      m.raycast = function () {};
      g.add(m);
    });
    g.userData.nozzle = true;
    return g;
  }

  /** 1:02:03 or 2:03 - a print's clock. */
  function fmtHms(t) {
    t = Math.max(0, Math.floor(t));
    var h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = t % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function fmtSecs(t) {
    var m = Math.floor(t / 60), sec = t - m * 60;
    return m + ':' + (sec < 10 ? '0' : '') + sec.toFixed(2);
  }

  function playReadout() {
    var el = $('ms-play-read');
    if (!el) return;
    if (!doc || doc.kind !== 'toolpath') { el.textContent = '\u2014'; return; }
    if (!playMoves.length) { el.textContent = 'No moves on this layer.'; return; }
    var tl = playTimeline(playMoves), a = playMoves[0];
    var pt = playSpan !== 'layer' ? printTimes() : null, tot = pt ? spanTotal() : 0, sb = spanBounds();
    var est = pt && playSpan === 'print' ? settingsModel(doc) : null; est = est && est.head.time;
    var head = (!pt ? '' : playSpan === 'range'
        ? 'Selection, layers ' + (sb[0] + 1) + ' - ' + (sb[1] + 1) + ': ' + fmtHms(printNow()) + ' of ' + fmtHms(tot) + '\n'
        : 'Whole print ' + fmtHms(printNow()) + ' of ' + fmtHms(tot) + (est ? ' (at feed rates; the file estimates ' + est + ')' : '') + '\n') +
      'Layer ' + (a.layer + 1) + (pt ? ' of ' + zr.n : '') + ', Z ' + a.z.toFixed(2) + ' - move ' + playPos + ' of ' + playMoves.length + ' - ' +
      fmtSecs(playT) + ' of ' + fmtSecs(tl.T) + (tl.motions ? '' : ' (no travels or retractions in this parse)');
    var k = tlItemAt(tl, playT);
    if (pt && printNow() >= tot - 1e-9) {
      el.textContent = head + (playSpan === 'range' ? '\nThe whole selection. Drag the bar, or press Play, to watch it printed from its bottom layer.'
        : '\nThe whole print. Drag the bar, or press Play, to watch it printed from the first layer.'); return;
    }
    if (!pt && playT >= tl.T - 1e-9) { el.textContent = head + '\nThe whole layer. Drag the bar, or press Play, to see it printed.'; return; }
    if (k < 0) { el.textContent = head + '\nAt the start of the layer.'; return; }
    var it = tl.items[k], mms = it.f > 0 ? it.f / 60 : PLAY_FALLBACK_MMS[it.kind], what;
    var at = ' - X ' + it.x1.toFixed(2) + ' Y ' + it.y1.toFixed(2);
    var line = it.line ? ', line ' + it.line : '';
    if (it.kind === 'print') what = it.seg.feature + at + ', ' + it.seg.mv.length.toFixed(2) + ' mm at ' + mms.toFixed(0) + ' mm/s' + line;
    else if (it.kind === 'retract' || it.kind === 'unretract') what = PLAY_KIND_NAME[it.kind] + ' ' + Math.abs(it.e).toFixed(2) + ' mm of filament at ' + mms.toFixed(0) + ' mm/s' + line;
    else if (it.kind === 'wipe') what = 'Wipe' + at + ', ' + it.len.toFixed(2) + ' mm' + (it.e < 0 ? ', retracting ' + (-it.e).toFixed(2) + ' mm' : '') + line;
    else if (it.kind === 'zmove') what = (it.z1 > it.z0 ? 'Z hop up ' : 'Z down ') + Math.abs(it.z1 - it.z0).toFixed(2) + ' mm to Z ' + it.z1.toFixed(2) + line;
    else if (it.kind === 'jump') what = 'Jump ' + it.len.toFixed(1) + ' mm (the moves between are not in view: isolated, cleared or at another Z)';
    else what = 'Travel' + at + ', ' + it.len.toFixed(1) + ' mm at ' + mms.toFixed(0) + ' mm/s' + (scrubHead && scrubHead.userData.retracted ? ', retracted' : '') + line;
    var hit = clearHere();
    el.textContent = head + '\n' + what + (hit ? '\nClearance - ' + hitWords(hit.h) : '');
  }

  // --- WHOLE PRINT (the owner, 2026-12-17: "a FULL Play mode, so I can watch the entire print from start to finish") ---
  // The bar's span: 'layer' (the top layer, as before) or 'print' (every layer, bottom to top, one clock). In print span
  // the bar's time is the layers below's times added up plus the time into the top layer; moving it moves the layer
  // slider's top handle with it, so the print grows layer by layer, the top one drawn up to the nozzle.
  //
  // SELECTION (the owner, 2026-12-19: "select more than one layer to play, without watching the whole print"): span
  // 'range' plays the layer slider's range, its bottom layer to its top, one clock, the selection standing from its
  // bottom layer up as it grows. The selection is the slider's range as last set by anything but the play itself
  // (`playSel`, caught in setZRange; `spanDriving` marks the play's own moves of the top handle).
  var playSpan = 'layer', printKept = null, playSel = null, spanDriving = 0;
  /** The layers the span plays: [first, last]. */
  function spanBounds() {
    var n = zr ? zr.n : 0;
    if (playSpan === 'range' && playSel) return [Math.max(0, Math.min(n - 1, playSel.lo)), Math.max(0, Math.min(n - 1, playSel.hi))];
    return [0, Math.max(0, n - 1)];
  }
  /** The span's length in seconds (the whole print, or the selection). */
  function spanTotal() {
    var pt = printTimes(), b = spanBounds();
    return pt ? pt.cum[b[1] + 1] - pt.cum[b[0]] : 0;
  }
  function playSpanKey() {
    return plateName + ':' + docSerial(doc) + ':' + doc.segments.length + ':' + CLEARED.size + ':' + (isolated ? currentSelection.length : -1);
  }
  /** Each layer's time as Play times it, and the running total: { T: [..], cum: [..], total }. Built once a doc / view. */
  function printTimes() {
    if (!doc || doc.kind !== 'toolpath' || !zr) return null;
    var key = playSpanKey();
    if (printKept && printKept.key === key) return printKept;
    var by = window.NSOGcodeLines.motionsByAfter(doc.parsed), n = zr.n, T = new Array(n), cum = new Array(n + 1), tot = 0;
    cum[0] = 0;
    for (var k = 0; k < n; k++) {
      var list = layerDrawn(k);
      T[k] = list.length ? window.NSOGcodeLines.playTimeline(list, by).T : 0;
      tot += T[k]; cum[k + 1] = tot;
    }
    printKept = { key: key, T: T, cum: cum, total: tot };
    return printKept;
  }
  /** Where the bar is in the span (the whole print, or the selection), in seconds. */
  function printNow() {
    var pt = printTimes();
    if (!pt) return 0;
    var b = spanBounds();
    if (zr.hi < b[0]) return 0;
    if (zr.hi > b[1]) return spanTotal();
    return pt.cum[zr.hi] - pt.cum[b[0]] + Math.min(playT, pt.T[zr.hi]);
  }
  /** The whole print to time `g`: the layer it falls in on top, drawn up to there. */
  function printSeek(g) {
    var pt = printTimes();
    if (!pt) return 0;
    var b = spanBounds(), sel = playSpan === 'range';
    g = Math.max(0, Math.min(spanTotal(), Number(g) || 0)) + pt.cum[b[0]];
    var lo = b[0], hi = b[1];
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (pt.cum[mid] <= g) lo = mid; else hi = mid - 1; }
    var k = lo;
    while (k < b[1] && pt.T[k] <= 0 && pt.cum[k + 1] <= g) k++;     // an empty layer is passed, not stood on
    var into = g - pt.cum[k];
    spanDriving++;
    try {
      var bottom = sel ? b[0] : Math.min(zr.lo, k);                   // the selection stands from its own bottom layer
      if (k !== zr.hi || (sel && zr.lo !== bottom)) setZRange(bottom, k, pt.T[k] > 0 && into < pt.T[k] - 1e-9 ? Math.max(0, into / pt.T[k]) : 1);
      playSeekTime(into);
    } finally { spanDriving--; }
    return printNow();
  }
  function setPlaySpan(span) {
    if (playRunning) playRunSet(false);
    playSpan = span === 'print' || span === 'range' ? span : 'layer';
    if (playSpan === 'range' && zr) playSel = { lo: zr.lo, hi: zr.hi };   // the slider's range as it stands
    var sel = $('ms-play-span');
    if (sel && sel.value !== playSpan) sel.value = playSpan;
    var sp = $('ms-play-speed');
    if (sp && playSpan === 'print' && Number(sp.value) < 100) sp.value = '100';
    if (sp && playSpan === 'range' && Number(sp.value) < 10) sp.value = '10';
    syncBar();
    return playSpan;
  }

  /** The bar to time `t` (seconds into the top layer): the layer drawn up to there, the nozzle where it is. */
  function playSeekTime(t) {
    if (!doc || doc.kind !== 'toolpath' || !zr) return 0;
    syncBar();
    var tl = playTimeline(playMoves), at = Math.max(0, Math.min(tl.T, Number(t) || 0));
    var part = tl.T > 0 ? at / tl.T : 1;
    spanDriving++;
    try { setZRange(zr.lo, zr.hi, part >= 1 - 1e-9 ? 1 : part); } finally { spanDriving--; }   // syncZRangeUI -> syncBar reads it back
    playT = at; playPos = tlMovesAt(tl, playT);
    syncBar();
    return playT;
  }

  /** The playhead to the end of the layer's `p`-th printing move (0: the start). */
  function playSeek(p) {
    p = Math.max(0, Math.min(playMoves.length, Math.round(Number(p) || 0)));
    playSeekTime(tlTimeAtMove(playTimeline(playMoves), p));
    return playPos;
  }

  /** One step back or on - a move, a travel, a retraction, a wipe - to where it ends. */
  function playStep(dir) {
    var tl = playTimeline(playMoves), k = tlItemAt(tl, playT), items = tl.items;
    if (!items.length) return;
    var end = k >= 0 ? items[k].t0 + items[k].dur : 0, atEnd = k >= 0 && playT >= end - 1e-9;
    var target = dir > 0 ? (atEnd ? k + 1 : k) : (atEnd ? k - 1 : k - 1);
    if (playSpan !== 'layer') {                      // past the layer's end or start: the next / last layer of the span
      var pt = printTimes(), b = spanBounds();
      if (dir > 0 && target >= items.length && zr.hi < b[1]) { printSeek(pt.cum[zr.hi + 1] - pt.cum[b[0]] + 1e-6); playStep(1); return; }
      if (dir < 0 && target < 0 && playT <= 1e-9 && zr.hi > b[0]) { printSeek(pt.cum[zr.hi] - pt.cum[b[0]] - 1e-6); return; }
    }
    if (dir > 0) { target = Math.max(0, target); if (target >= items.length) target = items.length - 1; }
    playSeekTime(target < 0 ? 0 : items[target].t0 + items[target].dur);
  }

  /** The speed: a multiple of real time. */
  function playRate() {
    var v = Number(($('ms-play-speed') || {}).value);
    return v > 0 ? v : 1;
  }

  function playRunSet(on) {
    if (on) syncBar();
    on = !!on && (playMoves.length > 0 || playSpan !== 'layer');
    if (on && playSpan !== 'layer') { var tot = printTimes() ? spanTotal() : 0; on = tot > 0; if (on && printNow() >= tot - 1e-9) printSeek(0); }
    else if (on && playT >= playTimeline(playMoves).T - 1e-9) playSeekTime(0);
    if (playRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(playRaf);
    playRaf = 0; playRunning = on; playLast = 0;
    var b = $('ms-play-run');
    if (b) { b.textContent = on ? 'Pause' : 'Play'; b.setAttribute('aria-pressed', String(on)); }
    if (on && typeof requestAnimationFrame === 'function') playRaf = requestAnimationFrame(playTick);
  }
  function playTick(ts) {
    if (!playRunning) return;
    playRaf = requestAnimationFrame(playTick);
    if (!playLast) { playLast = ts; return; }
    var dt = Math.min(0.25, (ts - playLast) / 1000);     // a stalled tab does not leap
    playLast = ts;
    /* a clearance hit on the way: there, and no further - once */
    var was = playSpan !== 'layer' ? printNow() : playT, stop = clearStop(was, was + dt * playRate());
    if (stop) { stop.k.seen.add(stop.q.h); clearGo(stop.q); playRunSet(false); return; }
    if (playSpan !== 'layer') {
      var pt = printTimes(), g = printSeek(printNow() + dt * playRate());
      if (!pt || g >= spanTotal() - 1e-9) playRunSet(false);
      return;
    }
    playSeekTime(playT + dt * playRate());
    if (playT >= playTimeline(playMoves).T - 1e-9) playRunSet(false);
  }

  /**
   * THE TOOLPATH BAR (2026-12-17): what it shows follows the layer slider's top layer - the bar at the end is the whole
   * layer; along it, the layer is drawn up to there. A new layer (the slider moved, an isolation, a plate) stops Play and
   * starts the bar at the layer's end.
   */
  function syncBar() {
    var box = $('ms-mv'), on = !!(doc && doc.kind === 'toolpath' && zr);
    if (box) box.hidden = !on;
    if (!on) { marks($('ms-zr-clear'), []); if (playRunning) playRunSet(false); playKey = ''; playMoves = []; playT = 0; playPos = 0; return; }
    /* what the box says is what plays: a browser that keeps its forms over a reload showed Whole print while the bar was back on Layer
       (the owner, 2026-12-28: "whole print play, only plays the top layers") */
    var ss = $('ms-play-span');
    if (ss && ss.value && ss.value !== playSpan) { setPlaySpan(ss.value); return; }
    var t = playLayerMoves();
    if (!t.same) { if (playRunning && (playSpan === 'layer' || !spanDriving)) playRunSet(false); playMoves = t.list; playKey = t.key; }
    var tl = playTimeline(playMoves);
    playT = zr.part < 1 ? zr.part * tl.T : tl.T;
    playPos = tlMovesAt(tl, playT);
    var sc = $('ms-play-scrub');
    var pt = playSpan !== 'layer' ? printTimes() : null, tot = pt ? spanTotal() : 0;
    if (sc) {
      sc.max = String(Math.round((pt ? tot : tl.T) * 100)); sc.disabled = pt ? !(tot > 0) : !playMoves.length;
      sc.title = !pt ? 'Along the top layer: the layer drawn up to here, the nozzle where it is'
        : playSpan === 'range' ? 'The selection - the slider\'s layers, bottom to top: its top layer follows, drawn up to the nozzle'
        : 'The whole print: the slider\'s top layer follows, drawn up to the nozzle';
      var v = Math.round((pt ? printNow() : playT) * 100);
      if (Number(sc.value) !== v) sc.value = String(v);
    }
    playReadout();
    drawHeight();
    drawClear();
  }
  function syncPlay() { syncBar(); }
  /** Kept for the API: Play has no row to open since the bar (2026-12-17) - shut, the bar goes back to the whole layer. */
  function setPlayOpen(on) {
    if (!on && doc && doc.kind === 'toolpath' && zr) { if (playRunning) playRunSet(false); playSeekTime(Infinity); }
    else syncBar();
  }

  function syncTakeBand() {
    var btn = $('ms-btn-take-band'), read = $('ms-band-read');
    var n = doc && doc.kind === 'toolpath' ? shownSegments().length : 0;
    var why = bandReason(n);
    setDisabled(btn, !!why);
    if (!read) return;
    syncLayerEdit();
    if (why) { read.textContent = why + '.'; syncMeasure(); syncPlay(); return; }
    var band = zBandMm();
    read.textContent = 'The slider\'s range is the band: Z ' + band[0].toFixed(2) + ' - ' + band[1].toFixed(2) + ' mm, ' +
      n + ' move' + (n === 1 ? '' : 's') + '.';
    syncMeasure();
    syncPlay();
  }

  /** The band isolated as one piece. Returns the selection, or null (and says why). */
  function takeBand() {
    var why = bandReason();
    if (why) { say('Take band: ' + why, true); return null; }
    var t = rangeTarget();
    if (isolated) back();
    removeAllBalls();
    setSelection(t.items, 'range');
    isolate();
    var band = zBandMm();
    say('Band Z ' + band[0].toFixed(2) + ' - ' + band[1].toFixed(2) + ' mm isolated as one piece (' + t.items.length +
        ' moves) - drag it onto ' + plateTitle(otherPlate()).toLowerCase() + ', or Export it.');
    return currentSelection;
  }

  // ===========================================================================
  // Export - the way out
  // ===========================================================================
  //
  // Both buttons build the SAME bytes through microscopeGeometry(); the only
  // difference is where they go. Geometry is in the file's own Z-up
  // millimetres, uncentred - exactly what NSO_TOOLPATH.extractSelection()
  // hands the ingest path, so a piece taken here and a piece taken there are
  // the same piece.

  /**
   * The current selection as one Z-up millimetre geometry, or null.
   * - toolpath: `buildLineGeometry()`, 12 triangles per move, closed boxes at
   *   each move's own measured width and height.
   * - mesh: the selected build objects' triangles, as read.
   */
  /**
   * What a selection ACTS on: the part of it that is shown. A slice's moves
   * whose line type is unchecked in the Features list are not drawn, so they
   * are not exported, copied or swept either (docs/GSCOPE.md, item 4) - and
   * checked again, they are back, the selection itself never having changed.
   */
  function actedOn(items) {
    if (!doc || doc.kind !== 'toolpath') return items;
    return items.filter(function (sg) { return !lineOff(sg); });
  }

  /** A mesh object's triangles as drawn: a piece that is still a slice's beads, minus the unchecked line types. */
  function shownPositions(o) {
    if (!o.moves || !o.moves.length || !o.moves.some(function (m) { return lineOff(m); })) return o.positions;
    var keep = o.moves.filter(function (m) { return !lineOff(m); });
    return keep.length ? window.NSOGcodeLines.buildLineGeometry(keep).positions : new Float32Array(0);
  }

  function microscopeGeometry(asSolid) {
    if (!doc || !currentSelection.length) return null;
    var positions, ids = null;
    if (asSolid) {
      var sb = solidOfSelection();
      if (!sb || !sb.positions.length) return null;
      var sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(sb.positions, 3));
      sg.userData.solid = sb.stats;
      return sg;
    }
    if (doc.kind === 'toolpath') {
      var moves = actedOn(currentSelection).map(function (s) { return s.mv; });
      if (!moves.length) return null;
      var built = window.NSOGcodeLines.buildLineGeometry(moves);
      if (!built.positions.length) return null;
      positions = built.positions;
      ids = built;
    } else {
      var soups = currentSelection.map(shownPositions);
      var total = soups.reduce(function (a, p) { return a + p.length; }, 0);
      if (!total) return null;
      positions = new Float32Array(total);
      var at = 0;
      soups.forEach(function (p) { positions.set(p, at); at += p.length; });
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    // which move each prism is (a pull keeps them: plate 2 draws the copy from these very prisms)
    if (ids) { geo.userData.moveIds = ids.moveIds; geo.userData.trisPerMove = ids.trisPerMove; }
    return geo;
  }

  /** What the exported piece is called. */
  function exportLabel() {
    var base = baseName(doc.name);
    if (doc.kind !== 'toolpath') {
      var what = currentSelection.length === 1
        ? currentSelection[0].name
        : currentSelection.length + ' ' + (doc.source === 'plate' ? 'pieces' : 'objects');
      // A piece read off the plate already carries the plate's own name for
      // it; prefixing "Plate - " onto that says nothing and reads worse. A
      // Picture slab is already named after its file, the same way.
      return (doc.source === 'plate' || doc.source === 'picture' || doc.source === 'take') ? what : base + ' - ' + what;
    }
    if (selectionSource === 'line' && currentSelection.length === 1) {
      var s1 = currentSelection[0];
      return base + ' - ' + s1.feature + ' L' + (s1.layer + 1) + ' move ' + (s1.mv.index + 1);
    }
    if (selectionSource === 'pick' && !currentSelection.every(function (x) { return x.obj === currentSelection[0].obj; })) {
      return base + ' - ' + currentSelection.length + ' moves';
    }
    if (selectionSource === 'pick') {
      return base + ' - piece' + (currentSelection[0].obj != null ? ' ' + currentSelection[0].obj : '') + ' (x' + currentSelection.length + ')';
    }
    if (selectionSource === 'visible' || selectionSource === 'line' || selectionSource === 'feature' || selectionSource === 'range') {
      var feats = {};
      currentSelection.forEach(function (s) { feats[s.feature] = 1; });
      var fk = Object.keys(feats);
      var zs2 = {};
      currentSelection.forEach(function (s) { zs2[s.zi] = 1; });
      var nl = Object.keys(zs2).length;
      return base + ' - ' + (fk.length === 1 ? fk[0] : fk.length + ' features') + ' (x' +
             currentSelection.length + ', ' + nl + ' layer' + (nl === 1 ? '' : 's') + ')';
    }
    if (selectionSource === 'layer') {
      var z = currentSelection.length ? currentSelection[0].z : 0;
      return base + ' - Z ' + z.toFixed(3) + ' mm (L' + ((currentSelection.length ? currentSelection[0].layer : 0) + 1) +
             ', x' + currentSelection.length + ')';
    }
    var zs = [];
    currentSelection.forEach(function (s) {
      for (var i = 0; i < zs.length; i++) if (Math.abs(zs[i] - s.z) <= 1e-6) return;
      zs.push(s.z);
    });
    return base + ' - box x' + currentSelection.length + ' (' + zs.length +
           ' layer' + (zs.length === 1 ? '' : 's') + ')';
  }

  /**
   * Back to the main Nest 3D viewport with the selection on the plate as a
   * standalone object. The same two calls extractSelection() makes, so the
   * piece is an ordinary NSO model with undo wired.
   */
  function exportToPlate() {
    if (!doc) { say('Open a file in the microscope first', true); return null; }
    var geo = microscopeGeometry();
    if (!geo) { say('Nothing selected to export', true); return null; }
    var label = exportLabel();
    var id = addModelFromZUpGeometry(label, geo);
    if (!id) { say('Export to plate failed - nothing was added', true); return null; }
    if (typeof pushUndo === 'function') {
      pushUndo({ type: 'addModels', ids: [id], editId: state.editId, cutT: state.cutT });
    }
    var tris = geo.attributes.position.count / 3;
    landed(id);
    close();
    say('Export to plate ok - "' + label + '" is its own object (' + tris + ' triangles)');
    return id;
  }

  // --- Export as solid ---------------------------------------------------------
  //
  // The same selection, the same two doors, a different builder: every
  // continuous run of bead in it becomes ONE closed shell, swept along the
  // run's own ordered moves (NSOGcodeSolid.buildSolid on NSO_PathSweep), with
  // a cap only where the nozzle genuinely stopped or the selection ends. Then
  // the runs that genuinely touch - one layer on the next, a wall overlapping
  // the wall beside it - are unioned where they touch and nowhere else
  // (NSOGcodeSolid.fuseShells, the app's own kernel), so a selection of many
  // runs leaves as the solids it is, not as shells in contact. A run touching
  // nothing leaves exactly as swept. Toolpath only - a mesh document already
  // IS a solid, and the buttons are hidden for one.
  //
  // The live Solid VIEW stays the unfused shells (solidOfSelection): it is
  // redrawn on every slider step, and the union is an export-time cost.

  /** The selection's swept shells - every selected move, as the toolpath export takes them. */
  function solidOfSelection() {
    if (doc && doc.kind === 'mesh' && currentSelection.length) return takeSolidable() ? solidOfTake() : null;
    if (!doc || doc.kind !== 'toolpath' || !currentSelection.length) return null;
    var moves = actedOn(currentSelection).map(function (s) { return s.mv; });
    if (!moves.length) return null;
    return window.NSOGcodeSolid.buildSolid(moves, { cache: solidCache() });
  }

  /** The selected pieces that still have their beads, swept. Each piece keeps its own index range. */
  function solidOfTake() {
    var mv = [];
    currentSelection.forEach(function (o, i) {
      (o.moves || []).forEach(function (m) { if (!lineOff(m)) mv.push(Object.assign({}, m, { index: m.index + i * 10000000 })); });
    });
    if (!mv.length) return null;
    return window.NSOGcodeSolid.buildSolid(mv, { cache: new Map() });
  }

  /** Can every selected piece be swept? Only a slice's pieces, and not one a seat turned. */
  function takeSolidable() {
    return !!(doc && doc.kind === 'mesh' && currentSelection.length &&
              currentSelection.every(function (o) { return o.moves && o.moves.length; }));
  }

  /**
   * The selection as it is exported: the swept shells, fused where runs touch.
   * A Promise of a Z-up geometry whose userData carries `solid` (the sweep's
   * stats) and `fuse` (the union's), or null for no selection. If the union
   * cannot run at all, the shells are exported as they are and `fuse` says why.
   */
  function fusedGeometry() {
    var sb = solidOfSelection();
    if (!sb || !sb.positions.length) return Promise.resolve(null);
    return window.NSOGcodeSolid.fuseShells(sb).then(function (f) {
      var positions = f.ok ? f.positions : sb.positions;
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      g.userData.solid = sb.stats;
      g.userData.fuse = f.ok ? f.stats : null;
      g.userData.fuseReason = f.reason;
      return g;
    });
  }

  function mm3(x) { return (Math.round(x * 1000) / 1000).toFixed(3); }

  /** One line on what the sweep made of the selection, for the status bar and the info box. */
  function describeSolid(st) {
    var bits = [st.shells + ' closed shell' + (st.shells === 1 ? '' : 's') +
                ' from ' + st.moves + ' move' + (st.moves === 1 ? '' : 's')];
    if (st.closedLoops) bits.push(st.closedLoops + ' seam-closed loop' + (st.closedLoops === 1 ? '' : 's'));
    if (st.forcedSplits.length) {
      bits.push(st.forcedSplits.length + ' forced split' + (st.forcedSplits.length === 1 ? '' : 's') +
                ' where the bead overlaps itself');
    }
    bits.push('volume ' + mm3(st.solidVolume) + ' mm\u00b3 (toolpath ' + mm3(st.toolpathVolume) +
              (st.seamAddedMm3 > 0 ? ' + seams ' + mm3(st.seamAddedMm3) : '') + ')');
    return bits.join(', ');
  }

  /** The sweep's line, then the union's: what the export actually holds. */
  function describeExport(geo) {
    var u = geo.userData;
    if (!u.fuse) return describeSolid(u.solid) + '; not fused - ' + u.fuseReason;
    if (!u.fuse.contacts) return describeSolid(u.solid);
    return describeSolid(u.solid) + '; fused: ' + u.fuseReason + ', exported ' +
           mm3(u.fuse.fusedVolume) + ' mm\u00b3';
  }

  function solidExportGuard() {
    if (!doc) { say('Open a file in the microscope first', true); return false; }
    if (hasBeads(doc)) {
      if (!currentSelection.length) { say('Nothing selected to export', true); return false; }
      if (!takeSolidable()) {
        say('Export as solid needs a piece that is still a slice\'s beads - this one is a mesh, or a seat turned it', true);
        return false;
      }
      return true;
    }
    if (doc.kind !== 'toolpath') { say('Export as solid is for a sliced toolpath - this document is already a mesh', true); return false; }
    if (!currentSelection.length) { say('Nothing selected to export', true); return false; }
    return true;
  }

  // Both return a Promise: the union runs in the kernel, which loads async.
  // The status line says it is working first, and a frame is let through so
  // that line is drawn before the kernel holds the thread.
  function fusing() {
    say('Export as solid - fusing ' + currentSelection.length + ' move' +
        (currentSelection.length === 1 ? '' : 's') + ' where their runs touch...');
    return new Promise(function (res) { setTimeout(res, 0); }).then(fusedGeometry);
  }

  function exportSolidToPlate() {
    if (!solidExportGuard()) return Promise.resolve(null);
    var label = exportLabel() + ' (solid)';
    return fusing().then(function (geo) {
      if (!geo) { say('Nothing selected to export', true); return null; }
      var id = addModelFromZUpGeometry(label, geo);
      if (!id) { say('Export as solid failed - nothing was added', true); return null; }
      if (typeof pushUndo === 'function') {
        pushUndo({ type: 'addModels', ids: [id], editId: state.editId, cutT: state.cutT });
      }
      landed(id);
      close();
      say('Export as solid ok - "' + label + '": ' + describeExport(geo));
      return id;
    });
  }

  function exportSolidAsSTL() {
    if (!solidExportGuard()) return Promise.resolve(null);
    var name = (exportLabel() + ' solid').replace(/\s+/g, '_').replace(/[\/\\?%*:|"<>]/g, '') + '.stl';
    return fusing().then(function (geo) {
      if (!geo) { say('Nothing selected to export', true); return null; }
      var buffer = geometryToBinarySTL(geo);
      downloadBlob(new Blob([buffer], { type: 'application/octet-stream' }), name);
      say('Downloaded ' + name + ' - ' + describeExport(geo));
      return name;
    });
  }

  // --- the live toolpath / solid toggle --------------------------------------

  function setRenderMode(m) {
    m = m === 'solid' ? 'solid' : 'toolpath';
    renderMode = m;
    syncRenderRow();
    if (view && doc && doc.kind === 'toolpath') viewChanged();
    return renderMode;
  }

  function setTrueWidth(on) {
    trueWidth = !!on;
    syncRenderRow();
    if (view && doc && doc.kind === 'toolpath') viewChanged();
    return trueWidth;
  }

  /**
   * Toolpath / Solid, a row of the card's Slice side: enabled while a slice is
   * shown - one made here, or a sliced file. On a mesh (the Normal side, where
   * the row is not shown) there is nothing to draw as a toolpath.
   */
  function syncRenderRow() {
    var isPath = !!(doc && doc.kind === 'toolpath');
    var a = $('ms-render-toolpath'), b = $('ms-render-solid');
    if (a) { a.classList.toggle('active', renderMode === 'toolpath'); a.setAttribute('aria-pressed', String(renderMode === 'toolpath')); setDisabled(a, !isPath); }
    if (b) { b.classList.toggle('active', renderMode === 'solid'); b.setAttribute('aria-pressed', String(renderMode === 'solid')); setDisabled(b, !isPath); }
    var w = $('ms-render-width');
    if (w) { w.classList.toggle('active', trueWidth); w.setAttribute('aria-pressed', String(trueWidth)); setDisabled(w, !isPath || renderMode === 'solid'); }
    var rd = $('ms-render-read');
    if (rd) {
      if (!isPath) rd.textContent = 'Flip the switch to Slice to draw the slice as a toolpath or as a solid.';
      else if (renderMode !== 'solid') rd.textContent = trueWidth ? 'Each move drawn as a bead at its real width and height, with its line on top; a small selection is highlighted as its flat beads.' : 'Each move drawn as a line; a small selection is highlighted as its flat beads.';
      else if (view && view.solidBuilt) rd.textContent = 'Shown: ' + describeSolid(view.solidBuilt.stats) + '.';
      else rd.textContent = 'Nothing shown.';
    }
  }

  /** Just the selection, straight to a file. Same geometry, different door. */
  function exportAsSTL() {
    if (!doc) { say('Open a file in the microscope first', true); return null; }
    var geo = microscopeGeometry();
    if (!geo) { say('Nothing selected to export', true); return null; }
    var buffer = geometryToBinarySTL(geo);
    var name = exportLabel().replace(/\s+/g, '_').replace(/[\/\\?%*:|"<>]/g, '') + '.stl';
    downloadBlob(new Blob([buffer], { type: 'application/octet-stream' }), name);
    say('Downloaded ' + name + ' (' + (geo.attributes.position.count / 3) + ' triangles)');
    return name;
  }

  // --- the whole plate ----------------------------------------------------------
  //
  // The active plate's every piece (a mesh plate: its pieces, a plate read's
  // pieces, an imported file's objects) - the same on either plate.

  function takeGeometryOf(o) {
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(o.positions), 3));
    return geo;
  }

  function wholePlateObjects() { return doc && doc.kind === 'mesh' ? doc.objects : []; }

  /** Every piece of the active plate onto the main plate, each its own object, one Undo. G-scope closes, as after any export. */
  function exportTakeToPlate() {
    var os = wholePlateObjects(), me = plateTitle(plateName);
    if (!os.length) { say(me + ' has no pieces - nothing to export', true); return null; }
    var ids = [];
    os.forEach(function (o) {
      var id = addModelFromZUpGeometry(o.name, takeGeometryOf(o));
      if (id) ids.push(id);
    });
    if (!ids.length) { say('Export to plate failed - nothing was added', true); return null; }
    if (typeof pushUndo === 'function') {
      pushUndo({ type: 'addModels', ids: ids, editId: state.editId, cutT: state.cutT });
    }
    close();
    say('Export to plate ok - ' + ids.length + ' piece' + (ids.length === 1 ? '' : 's') + ' from ' + me.toLowerCase() + ', each its own object');
    return ids;
  }

  /** The whole of the active plate as one STL, the pieces where they stand on it: Plate_1.stl / Plate_2.stl. */
  function exportTakeAsSTL() {
    var os = wholePlateObjects(), me = plateTitle(plateName);
    if (!os.length) { say(me + ' has no pieces - nothing to export', true); return null; }
    var total = os.reduce(function (a, o) { return a + o.positions.length; }, 0);
    var all = new Float32Array(total), at = 0;
    os.forEach(function (o) { all.set(o.positions, at); at += o.positions.length; });
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(all, 3));
    var name = me.replace(' ', '_') + '.stl';
    downloadBlob(new Blob([geometryToBinarySTL(geo)], { type: 'application/octet-stream' }), name);
    say('Downloaded ' + name + ' (' + os.length + ' piece' + (os.length === 1 ? '' : 's') + ', ' + (all.length / 9) + ' triangles)');
    return name;
  }

  /**
   * CLEAR: the ACTIVE plate emptied - its document, pieces, selection, boxes,
   * isolation, clears and slider - and nothing else: the other plate is not
   * touched, and the active plate stays active, ready for Import or Read plate.
   * The same on either plate; there is no Shift-CLEAR. A plate that showed the
   * imported file forgets it (unless the other plate shows it too), so the next
   * open reads the plate: CLEAR on plate 1 is the start-over.
   */
  function clearPlates() {
    if (!buildWorld()) return 0;
    cancelPull();
    var me = plateTitle(plateName);
    var n = doc ? (doc.kind === 'mesh' ? doc.objects.length : 1) : 0;
    if (doc && showsImport(doc) && !PLATES.some(function (n) { return n !== plateName && showsImport(plateDoc(n)); })) importedDoc = null;
    clearHover();
    emptyPlate(plateName);
    if (sizePlates()) placePlates();
    if (view) view.worldSphere = worldSphere();
    applyClip();
    redrawDoc();
    syncPlate();
    docListeners.forEach(function (fn) {
      try { fn(doc); } catch (err) { console.error('[g-scope] document listener', err); }
    });
    say(n ? me + ' cleared - empty, ready for Import or Read plate' : me + ' was already empty');
    return n;
  }

  // ===========================================================================
  // Panel
  // ===========================================================================

  function show(id, on) {
    var el = $(id);
    if (el) el.style.display = on ? (el.dataset.flex === '1' ? 'flex' : 'block') : 'none';
  }

  function badge(text) {
    var el = $('ms-mode-badge');
    if (el) el.textContent = text;
  }

  function syncExportRow() {
    var acts = !!(doc && currentSelection.length && actedOn(currentSelection).length);
    show('ms-export-row', acts);
    show('ms-export-solid-row', !!(doc && ((doc.kind === 'toolpath' && acts) || takeSolidable())));
    show('ms-take-export-row', wholePlateObjects().length > 0);
    // a slice made on the plate and opened here (the document carries its record, nsoPlateSlice): the slice itself, whole and for the selection
    var rec = doc && doc.nsoPlateSlice;
    show('ms-plate-export-row', !!rec);
    // a sliced file opened here (IMPORT): the file itself (the owner, 2026-12-22: "there is no way to export gcode file from g-scope, unless it's an nso slice")
    show('ms-file-export-row', !!(doc && doc.kind === 'toolpath' && doc.nsoBytes && !rec));
    show('ms-sel-export-row', !!(rec && acts && selectedObjectIds().length));
    var selTitle = $('ms-export-sel-title');
    if (selTitle) selTitle.textContent = isPieces(doc) ? 'Selected piece' : 'Selection';
    syncCardRows();
    var sa = $('ms-btn-show-all');
    setDisabled(sa, !hasLineTypes());
  }

  /** The G-code OBJECT_IDs the selected moves belong to (a null for a plate that is not labelled: one object). */
  function selectedObjectIds() {
    if (!doc || doc.kind !== 'toolpath' || !currentSelection.length) return [];
    var seen = {}, out = [];
    actedOn(currentSelection).forEach(function (s) {
      var k = s.obj == null ? 'none' : String(s.obj);
      if (!seen[k]) { seen[k] = true; out.push(s.obj == null ? null : s.obj); }
    });
    return out;
  }

  // --- PRINT SETTINGS: what the file was sliced with (2026-12-17) ---------------------------------------------------
  //
  // Read from the file itself - its HEADER_BLOCK (time, filament length and weight, layer count) and its CONFIG_BLOCK
  // (`; key = value`), which a Bambu Studio slice and an NSO slice both write - so it is the truth about the file on the
  // plate, whatever made it. The parser keeps both (parsed.header, parsed.config).

  function escHtml(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  /** A config value's list: "a";"b" and 220,220 alike. */
  function cfgList(v) {
    if (v == null) return [];
    v = String(v);
    return v.split(v.indexOf(';') >= 0 ? ';' : ',').map(function (x) { return x.trim().replace(/^"|"$/g, ''); });
  }
  var BED_TEMP_KEY = { 'Textured PEI Plate': 'textured_plate_temp', 'Cool Plate': 'cool_plate_temp', 'High Temp Plate': 'hot_plate_temp',
                       'Engineering Plate': 'eng_plate_temp', 'Supertack Plate': 'supertack_plate_temp' };
  var BED_NAME = { 'Textured PEI Plate': 'Textured PEI', 'Cool Plate': 'Cool Plate', 'High Temp Plate': 'Smooth PEI / High Temp',
                   'Engineering Plate': 'Engineering', 'Supertack Plate': 'Cool Plate SuperTack' };
  var BRIM_NAME = { auto_brim: 'Auto', no_brim: 'None', outer_only: 'Outer', inner_only: 'Inner', outer_and_inner: 'Outer and inner', brim_ears: 'Ears' };

  /** What `d` was sliced with: { head: {...}, groups: [[title, [[label, html]]]] }, or null when the file does not say. */
  var settingsKept = new WeakMap();
  function settingsModel(d) {
    if (!d || d.kind !== 'toolpath' || !d.parsed) return null;
    if (settingsKept.has(d)) return settingsKept.get(d);
    var P = d.parsed, c = P.config || {}, h = P.header || {}, out = null;
    if (Object.keys(c).length || Object.keys(h).length) {
      var num = function (v) { var n = parseFloat(v); return isFinite(n) ? n : null; };
      var sum = function (v) { var t = 0, any = false; cfgList(v).forEach(function (x) { var n = num(x); if (n != null) { t += n; any = true; } }); return any ? t : null; };
      var times = String(h['model printing time'] || ''), total = /total estimated time:\s*(.+)$/.exec(times);
      var head = { time: total ? total[1].trim() : (times.split(';')[0] || '').trim() || null, model: times ? times.split(';')[0].trim() : null,
                   grams: sum(h['total filament weight [g]']), mm: sum(h['total filament length [mm]']),
                   layers: num(h['total layer number']) || (P.layers ? P.layers.length : null) };
      var g = [], row = function (rows, label, val) { if (val != null && val !== '') rows.push([label, val]); };
      var bed = c.curr_bed_type || '';
      // printer
      var pr = [];
      row(pr, 'Printer', c.printer_model ? escHtml(c.printer_model) : null);
      row(pr, 'Nozzle', c.nozzle_diameter ? escHtml(cfgList(c.nozzle_diameter)[0]) + ' mm' : null);
      row(pr, 'Plate', bed ? escHtml(BED_NAME[bed] || bed) : null);
      if (pr.length) g.push(['Printer', pr]);
      // filament: the slots the moves print in
      var used = (P.meta && P.meta.filaments || []).filter(function (f) { return f.moves > 0; }).map(function (f) { return f.slot; });
      if (!used.length) used = [0];
      var names = cfgList(c.filament_settings_id), types = cfgList(c.filament_type), cols = cfgList(c.filament_colour);
      var noz = cfgList(c.nozzle_temperature), bedT = cfgList(c[BED_TEMP_KEY[bed]]);
      var fr = [];
      used.forEach(function (k) {
        var nm = (names[k] || types[k] || 'Filament ' + (k + 1)).replace(/\s*@.*$/, '');
        var sw = cols[k] && /^#[0-9a-f]{3,8}$/i.test(cols[k]) ? '<span class="ms-set-swatch" style="background:' + cols[k] + '"></span>' : '';
        var temps = [noz[k] ? noz[k] + ' \u00b0C nozzle' : null, bedT[k] ? bedT[k] + ' \u00b0C bed' : null].filter(Boolean).join(', ');
        row(fr, used.length > 1 ? 'Slot ' + (k + 1) : 'Filament', sw + escHtml(nm) + (types[k] && nm.indexOf(types[k]) < 0 ? ' (' + escHtml(types[k]) + ')' : '') +
          (temps ? '<br><span class="ms-set-dim">' + temps + '</span>' : ''));
      });
      var amt = [head.grams != null ? head.grams.toFixed(head.grams < 10 ? 2 : 1) + ' g' : null, head.mm != null ? (head.mm / 1000).toFixed(2) + ' m' : null].filter(Boolean).join(' &middot; ');
      row(fr, 'Total', amt || null);
      if (fr.length) g.push(['Filament', fr]);
      // the slice
      var sl = [];
      row(sl, 'Quality', c.print_settings_id ? escHtml(String(c.print_settings_id).replace(/\s*@.*$/, '')) : null);
      if (c.layer_height) row(sl, 'Layer height', escHtml(c.layer_height) + ' mm' + (c.initial_layer_print_height && c.initial_layer_print_height !== c.layer_height ? ', first ' + escHtml(c.initial_layer_print_height) + ' mm' : ''));
      row(sl, 'Walls', c.wall_loops ? escHtml(c.wall_loops) : null);
      if (c.top_shell_layers || c.bottom_shell_layers) row(sl, 'Top / bottom', escHtml(c.top_shell_layers || '-') + ' / ' + escHtml(c.bottom_shell_layers || '-') + ' layers');
      if (c.sparse_infill_density) row(sl, 'Infill', escHtml(c.sparse_infill_density) + (c.sparse_infill_pattern ? ' ' + escHtml(String(c.sparse_infill_pattern).replace(/_/g, ' ')) : ''));
      row(sl, 'Seam', c.seam_position ? escHtml(c.seam_position) : null);
      row(sl, 'Layers', head.layers ? String(head.layers) : null);
      if (c.spiral_mode === '1') row(sl, 'Vase mode', 'On');
      if (c.fuzzy_skin && c.fuzzy_skin !== 'none') row(sl, 'Fuzzy skin', escHtml(c.fuzzy_skin));
      if (c.ironing_type && c.ironing_type !== 'no ironing') row(sl, 'Ironing', escHtml(c.ironing_type));
      if (sl.length) g.push(['Slice', sl]);
      // supports and adhesion
      var su = [];
      // NSO's supports are parts of the plate (the Supports card's), so its slices say enable_support 0 and print supports all
      // the same: what the moves are wins over the flag
      var supMoves = 0;
      (P.moves || []).forEach(function (mv) { if (mv.feature && /^Support/.test(mv.feature)) supMoves++; });
      if (c.enable_support === '1') row(su, 'Supports', escHtml(String(c.support_type || 'on').replace(/\(auto\)/, ' (auto)')));
      else if (supMoves) row(su, 'Supports', 'Modelled on the plate (NSO)' + (c.enable_support === '0' ? '<br><span class="ms-set-dim">the slicer\'s own generator off</span>' : ''));
      else if (c.enable_support != null) row(su, 'Supports', 'Off');
      row(su, 'Brim', c.brim_type ? escHtml(BRIM_NAME[c.brim_type] || c.brim_type) : null);
      if (num(c.raft_layers) > 0) row(su, 'Raft', escHtml(c.raft_layers) + ' layers');
      if (c.enable_prime_tower === '1') row(su, 'Prime tower', 'On');
      if (su.length) g.push(['Supports and adhesion', su]);
      out = { head: head, groups: g };
    }
    settingsKept.set(d, out);
    return out;
  }

  /** "33m 55s - 21.53 g - 7.10 m - 136 layers", as html. */
  function settingsHeadHtml(m, timeOnly) {
    var h = m.head, bits = [];
    if (timeOnly) return h.time ? '<b>' + escHtml(h.time) + '</b>' : '';
    if (h.grams != null) bits.push(h.grams.toFixed(h.grams < 10 ? 2 : 1) + ' g');
    if (h.mm != null) bits.push((h.mm / 1000).toFixed(2) + ' m');
    if (h.mm != null) bits[bits.length - 1] += ' filament';
    if (h.layers) bits.push(h.layers + ' layers');
    return (h.time ? '<b>' + escHtml(h.time) + '</b>' : '') + bits.join(' &middot; ');
  }

  var settingsShut = false, settingsFull = false, cardSliceName = null;

  // --- THE FULL CARD (the owner, 2026-12-17: "a toggle ... that switches over to show the entire print card w/ settings
  // (read only)"). On the plate's slice it is the Print card itself, copied with every value and nothing that can be
  // changed; on an imported file, which the card did not make, it is every setting the file holds.
  /** The filter box of the full view: rows whose label or value holds the text; a group with none left is hidden. */
  function roFilter(box) {
    var f = box.querySelector('.ms-ro-filter');
    if (!f) return;
    f.addEventListener('input', function () {
      var q = f.value.trim().toLowerCase(), q_ = q.replace(/ /g, '_');
      box.querySelectorAll('dt').forEach(function (dt) {
        var dd = dt.nextElementSibling, k = dt.getAttribute('data-k') || '';
        var hit = !q || k.indexOf(q) >= 0 || k.indexOf(q_) >= 0 || dt.textContent.toLowerCase().indexOf(q) >= 0 || (dd && dd.textContent.toLowerCase().indexOf(q) >= 0);
        dt.hidden = !hit; if (dd) dd.hidden = !hit;
      });
      box.querySelectorAll('.ms-set-group').forEach(function (g) { g.hidden = !!q && !g.querySelector('dt:not([hidden])'); });
    });
  }
  function fullCardHtmlFor(d) {
    var P = window.NSO_Print && window.NSO_Print.card, card = document.getElementById('supports-card');
    if (card && cardSliceName && d.name === cardSliceName) {
      // ITEMIZED (the owner, 2026-12-17: "cleaned up and itemized into individual easy to read setting rows"): every labelled
      // control of the card, as "label - value", grouped by the card's own sections - not a copy of its markup, which
      // follows the card's mode (Dial in hides the sections) and runs its summary together as one paragraph
      var groups = [], byTitle = {}, SKIP = '#cal-panel, .print-mode, .sup-preset-row, .filament-add, #slice-project, .print-scope, .sup-go-row';
      card.querySelectorAll('input, select, textarea').forEach(function (el) {
        if (/^(hidden|button|submit|file|search|color)$/.test(el.type) || el.closest(SKIP)) return;
        var lab = el.closest('label') || (el.id && card.querySelector('label[for="' + el.id + '"]'));
        if (!lab) return;
        var lc = lab.cloneNode(true);
        lc.querySelectorAll('input, select, textarea, span, button, small').forEach(function (n) { n.remove(); });
        var name = lc.textContent.replace(/\s+/g, ' ').trim();
        if (!name) return;
        // a follow-on field ("up to", "every") reads with the row before it: "Small perimeters up to"
        var prevRows = groups.length ? groups[groups.length - 1][1] : null;
        if (/^[a-z]/.test(name) && prevRows && prevRows.length) name = prevRows[prevRows.length - 1][0] + ' ' + name;
        var unit = '', sp = lab.contains(el) ? el.nextElementSibling : null;
        if (sp && sp.tagName === 'SPAN') unit = sp.textContent.trim();
        var val, dim = false;
        if (el.type === 'checkbox') val = el.checked ? 'On' : 'Off';
        else if (el.tagName === 'SELECT') val = el.selectedIndex >= 0 ? el.options[el.selectedIndex].textContent.trim() : '';
        else if (el.value !== '') val = el.value + (unit ? ' ' + unit : '');
        else { val = (el.placeholder || '\u2014') + (el.placeholder && unit && /^[\d.]+$/.test(el.placeholder) ? ' ' + unit : ''); dim = true; }
        var sec = el.closest('details.print-sec'), sum = sec && sec.querySelector('summary');
        var title = sum ? sum.textContent.replace(/\s+/g, ' ').trim() : 'Printer and quality';
        if (!byTitle[title]) { byTitle[title] = []; groups.push([title, byTitle[title]]); }
        byTitle[title].push([name, val, dim]);
      });
      var stale = P && P.fresh && !P.fresh();
      var obj = document.getElementById('print-scope-object');
      var wrap = document.createElement('div');
      wrap.innerHTML = '<p class="ms-note">' + (stale ? 'The Print card has changed since this slice: these are its settings now, not what the file was sliced with.'
        : 'The Print card this slice was made with, read only - Back to Print card to change it. A grey value is the profile\'s own (left empty on the card).') +
        (obj && obj.getAttribute('aria-pressed') === 'true' ? ' The card shows one part\'s own settings (Object); the rest are the plate\'s.' : '') + '</p>' +
        '<input id="ms-ro-filter" class="ms-ro-filter" type="search" placeholder="Filter settings" aria-label="Filter settings">' +
        groups.map(function (gr) {
          return '<div class="ms-set-group"><div class="ms-set-title">' + escHtml(gr[0]) + '</div><dl class="ms-set-list ms-ro-all">' +
            gr[1].map(function (r) {
              var k = escHtml(r[0].toLowerCase());
              return '<dt data-k="' + k + '">' + escHtml(r[0]) + '</dt><dd data-k="' + k + '"' + (r[2] ? ' class="ms-ro-auto"' : '') + '>' + escHtml(r[1]) + '</dd>';
            }).join('') + '</dl></div>';
        }).join('');
      roFilter(wrap);
      return wrap;
    }
    var c = (d.parsed && d.parsed.config) || {}, keys = Object.keys(c).sort();
    var box = document.createElement('div');
    if (!keys.length) { box.innerHTML = '<p class="ms-note">This file does not say what it was sliced with.</p>'; return box; }
    box.innerHTML = '<p class="ms-note">Every setting in the file (' + keys.length + '), as the slicer that made it wrote them. Read only.</p>' +
      '<input id="ms-ro-filter" class="ms-ro-filter" type="search" placeholder="Filter settings" aria-label="Filter settings">' +
      '<dl class="ms-set-list ms-ro-all">' + keys.map(function (k) {
        var v = String(c[k]), long = v.length > 140;                   // the machine's G-code templates run to pages
        return '<dt data-k="' + escHtml(k) + '">' + escHtml(k.replace(/_/g, ' ')) + '</dt><dd data-k="' + escHtml(k) + '"' +
          (long ? ' class="ms-ro-long" title="' + escHtml(v.slice(0, 2000)) + '"' : '') + '>' +
          escHtml(long ? v.slice(0, 140) + '\u2026 (' + v.length + ' characters)' : v) + '</dd>';
      }).join('') + '</dl>';
    roFilter(box);
    return box;
  }
  function setSettingsFull(on) {
    settingsFull = !!on;
    if (settingsFull) settingsShut = false;
    var body = $('ms-settings-body');
    if (body) body.dataset.key = '';
    syncSettings();
    return settingsFull;
  }

  function syncSettings() {
    var box = $('ms-settings'), body = $('ms-settings-body');
    if (!box || !body) return;
    var on = !!(doc && doc.kind === 'toolpath');
    box.hidden = !on;
    if (!on) return;
    var m = settingsModel(doc), key = doc.name + '|' + (m ? 1 : 0) + '|' + (settingsFull ? 'full' : 'sum');
    body.hidden = settingsShut;
    box.classList.toggle('ms-settings-full', settingsFull && !settingsShut);
    var tg = $('ms-settings-toggle');
    if (tg) { tg.setAttribute('aria-expanded', String(!settingsShut)); tg.innerHTML = settingsShut ? '+' : '&minus;'; tg.title = settingsShut ? 'Show the settings' : 'Minimize the settings'; }
    var fb = $('ms-settings-full');
    if (fb) {
      var isCard = !!(cardSliceName && doc.name === cardSliceName);
      fb.textContent = settingsFull ? 'Summary' : (isCard ? 'Full card' : 'All settings');
      fb.title = settingsFull ? 'Back to the summary' : (isCard ? 'The whole Print card this slice was made with, read only' : 'Every setting the file holds, read only');
      fb.setAttribute('aria-pressed', String(settingsFull));
    }
    if (body.dataset.key === key && body.dataset.doc === String(docSerial(doc))) return;
    if (settingsFull) {
      body.dataset.key = key; body.dataset.doc = String(docSerial(doc));
      var hd = m ? '<div class="ms-set-head">' + settingsHeadHtml(m, true) + '</div>' : '';
      body.innerHTML = hd;
      body.appendChild(fullCardHtmlFor(doc));
      syncPreviewCard();
      return;
    }
    body.dataset.key = key; body.dataset.doc = String(docSerial(doc));
    if (!m) { body.innerHTML = '<p class="ms-note">This file does not say what it was sliced with.</p>'; return; }
    body.innerHTML = '<div class="ms-set-head">' + settingsHeadHtml(m, true) + '</div>' + m.groups.map(function (gr) {
      return '<div class="ms-set-group"><div class="ms-set-title">' + escHtml(gr[0]) + '</div><dl class="ms-set-list">' +
        gr[1].map(function (r) { return '<dt>' + escHtml(r[0]) + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl></div>';
    }).join('');
    syncPreviewCard();
  }
  var docSerials = new WeakMap(), docSerialNext = 1;
  function docSerial(d) { if (!docSerials.has(d)) docSerials.set(d, docSerialNext++); return docSerials.get(d); }

  // --- PREVIEW mode (2026-12-17) ------------------------------------------------------------------------------------
  //
  // The Print card's Preview opens G-scope in it: the fresh slice to look over before it is exported - the settings, the
  // print time and filament, the Features list, the layer slider and the toolpath bar - with Export and Back to Print card,
  // and nothing for taking it apart. Only the previewed plate stands. G-scope's rail button, an import, G-scope's own Slice
  // switch and "All G-scope tools" are the full tools.

  var previewMode = false;
  function setPreviewMode(on) {
    on = !!on;
    var was = previewMode;
    previewMode = on;
    var panel = $('microscope');
    if (panel) panel.classList.toggle('ms-preview', on);
    var card = $('ms-preview-card');
    if (card) card.hidden = !on;
    if (on && mode !== 'piece') setMode('piece');
    syncPreviewCard();
    if (was !== on && view && doc) { placePlates(); drawDirty = true; }
    if (watchCardPut) watchCardPut();
    if (window.NSOWatch && window.NSOWatch.dock) window.NSOWatch.dock();      // Watch's log moves with preview mode
    syncLayerEdit();                                                          // Layer edit is the full tools' (not preview's)
    return previewMode;
  }
  function syncPreviewCard() {
    if (!previewMode) return;
    var f = $('ms-pv-file'), hd = $('ms-pv-head'), m = settingsModel(doc);
    if (f) f.textContent = doc ? doc.name : '\u2014';
    if (hd) hd.innerHTML = m ? settingsHeadHtml(m) : '';
    var ex = $('ms-pv-export'), P = window.NSO_Print && window.NSO_Print.card;
    if (ex) ex.disabled = !(P && P.fresh && P.fresh() && P.exportFile);
  }
  function previewExport() {
    var P = window.NSO_Print && window.NSO_Print.card;
    if (!P || !P.fresh || !P.fresh()) { say('The plate changed since this slice - Back to Print card and slice it again.', true); return; }
    P.exportFile();
  }
  function previewBack() {
    close();
    var menu = document.getElementById('menu-supports');
    if (menu) {
      menu.open = true;
      if (menu.scrollIntoView) menu.scrollIntoView({ block: 'nearest' });
    }
  }
  function previewTools() {
    setPreviewMode(false);
    if (view && doc) frame();
  }

  function syncHeader() {
    // The legend groups on whatever the FILE has. A slice has features; a plain
    // mesh has build objects. Naming the section after the wrong one would say
    // a plain STL has features, which is the thing this route must not claim.
    syncSettings();
    var legendTitle = $('ms-legend-title');
    var isPath = !!(doc && doc.kind === 'toolpath');
    if (legendTitle) {
      // One list: the slicer's line types, each with a Display check.
      legendTitle.textContent = 'Features';
    }
    var sub = $('ms-sub');
    if (!sub) return;
    var put = function (t) { sub.textContent = t; sub.title = t; };      // one line in the flat box: the whole of it on hover
    if (!doc) { put(plateTitle(plateName) + ' - empty. Import the plate, an STL, a 3MF or a sliced .gcode.3mf into it.'); return; }
    if (doc.kind === 'toolpath') {
      put(doc.name + ' - ' + doc.segments.length + ' extrusion moves, ' +
        doc.parsed.layers.length + ' layers, true layer heights. ' +
        'Drag to orbit, scroll to zoom, right-drag to pan.');
      return;
    }
    var tris = doc.objects.reduce(function (a, o) { return a + o.triangles; }, 0);
    var unitName = doc.source === 'plate' || doc.source === 'take' ? 'piece' : 'object';
    var count = doc.name + ' - ' + doc.objects.length + ' ' + unitName +
      (doc.objects.length === 1 ? '' : 's') + ', ' + tris + ' triangles. ';
    // A document built from groups somebody else named says what it is in its
    // own words; a file says the one thing a file can say about being sliced.
    put(count + (doc.subtitle ||
      ('Not sliced: no layers and no features, so it draws as ' +
       (doc.objects.length === 1 ? 'one whole part.' : 'one whole part per object.'))));
  }

  /**
   * The current selection's extent in VIEW space, or null.
   *
   * Computed from the document rather than from the detail group, because the
   * toolpath detail group is InstancedMesh: its geometry bounding box is the
   * unit cylinder every instance shares, and reading that would frame a 1 mm
   * cylinder at the origin however far away the selection is.
   */
  function selectionBox() {
    if (!doc || !currentSelection.length) return null;
    var box = new THREE.Box3();
    if (doc.kind === 'toolpath') {
      // each move's ends, its half width out on every axis, through toThree's
      // (x, y, z) -> (x, z, -y): the box of those points, axis by axis
      var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (var i = 0; i < currentSelection.length; i++) {
        var s = currentSelection[i], w = (s.w || 0) / 2;
        var ax = s.x0 - doc.cx, bx = s.x1 - doc.cx, ay = s.y0 - doc.cy, by = s.y1 - doc.cy;
        x0 = Math.min(x0, ax - w, bx - w); x1 = Math.max(x1, ax + w, bx + w);
        y0 = Math.min(y0, s.z - w); y1 = Math.max(y1, s.z + w);
        z0 = Math.min(z0, -(ay + w), -(by + w)); z1 = Math.max(z1, -(ay - w), -(by - w));
      }
      if (x0 <= x1) box.set(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
    } else {
      currentSelection.forEach(function (o) {
        var b = o.bounds;
        box.expandByPoint(toThree(b.minX - doc.cx, b.minY - doc.cy, b.minZ));
        box.expandByPoint(toThree(b.maxX - doc.cx, b.maxY - doc.cy, b.maxZ));
      });
    }
    return box.isEmpty() ? null : box;
  }

  /**
   * Everything the view draws, as one box: both plates' floors and what stands
   * on them (an empty plate is its floor, a little air over it).
   */
  function worldBox() {
    var box = new THREE.Box3();
    livePlates().forEach(function (n) { box.union(plateBox(n)); });
    return box;
  }

  /** One plate's floor (its label strip too) and what stands on it, in world space. */
  function plateBox(n) {
    var half = plateSide / 2, x = plateOffset(n);
    var box = new THREE.Box3(new THREE.Vector3(x - half, 0, -half), new THREE.Vector3(x + half, 10, half + 12));
    var g = plateGroups(n)[0];
    if (!g) return box;
    g.updateMatrixWorld(true);
    g.children.forEach(function (c) {
      if (!c.geometry) return;
      if (!c.geometry.boundingBox) c.geometry.computeBoundingBox();
      if (!c.geometry.boundingBox.isEmpty()) box.union(c.geometry.boundingBox.clone().applyMatrix4(c.matrixWorld));
    });
    return box;
  }

  /**
   * A sphere round everything drawn, for the clip planes (followClip): each
   * plate's own bounding sphere, a tenth larger, and the two together. Generous
   * on purpose - it only sets how far the far plane reaches, and any sphere a
   * reader draws round one plate's floor and part sits inside it.
   */
  function worldSphere() {
    var out = null;
    livePlates().forEach(function (n) {
      var s = plateBox(n).getBoundingSphere(new THREE.Sphere());
      s.radius *= 1.1;
      out = out ? out.union(s) : s;
    });
    return out;
  }

  var FRAME_DIR = [0.22, 0.95, 1];

  /** Put the camera where both plates, and everything on them, are visible (the ◎ framing). */
  function frame() {
    var v = view;
    placePlates();          // and the sphere the clip planes follow (followClip)
    var box = worldBox();
    // From the front and above, as Bambu Studio's plate view looks: the two
    // plates side by side, left and right, with a little turn so they read solid.
    frameBox(box, new THREE.Vector3().fromArray(FRAME_DIR));
  }

  /**
   * The clip planes, re-fitted to wherever the camera is, every frame.
   *
   * frameBox() sets near / far ONCE, for the box it frames, and on their own
   * those made two artificial limits: past 100x the framed distance the whole
   * part fell behind the far plane and vanished, and near stayed at the
   * framed size / 1000 however close you zoomed. The controls themselves are
   * never clamped (minDistance 0, maxDistance Infinity) - the frustum was. So
   * it follows the camera: near a hundredth of the distance to the target,
   * far out past the far side of everything drawn. No distance is refused
   * and nothing drawn is clipped.
   */
  function followClip() {
    var v = view, c = v.camera, sph = v.worldSphere;
    if (!sph) return;
    var d = c.position.distanceTo(v.controls.target);
    var reach = c.position.distanceTo(sph.center) + sph.radius;
    var near = Math.max(1e-9, d / 100);
    var far = Math.max(reach * 1.05, d * 2, near * 10);
    if (near !== c.near || far !== c.far) {
      c.near = near; c.far = far;
      c.updateProjectionMatrix();
    }
  }

  /**
   * Point the camera at one box, with air around it. Empty box: no move.
   * `dir` is where the camera stands from the box's centre - the corner the
   * reference tool looks from when it is not given.
   */
  function frameBox(box, dir) {
    var v = view;
    if (!box || box.isEmpty()) return;
    followByHand();                       // the camera is put somewhere else: Follow lets go of it
    var size = new THREE.Vector3(), centre = new THREE.Vector3();
    box.getSize(size); box.getCenter(centre);
    var span = Math.max(size.x, size.y, size.z) || 20;
    // Fit the bounding SPHERE, not the longest edge. Viewed from a corner a
    // box presents its diagonal, so framing on the longest edge crops a
    // compact part off both sides of the canvas - which is what it did to a
    // piece read off the plate, the one document that is reliably compact.
    // The vertical FOV governs whenever the canvas is wider than it is tall,
    // and this panel always is.
    var radius = (size.length() / 2) || 10;
    var half = (v.camera.fov * Math.PI / 180) / 2;
    var dist = (radius / Math.sin(half)) * 1.1;          // 10% air around it
    var look = (dir || new THREE.Vector3(1, 1, 1)).clone().normalize();
    // Spend any orbit / pan the damping is still easing out FIRST. With
    // damping on, OrbitControls keeps adding a decaying remainder of the last
    // drag on every update, so a re-frame straight after a pan would drift off
    // the target it was just given. One undamped update applies the remainder
    // and zeroes it; the framing below then overwrites where it landed.
    v.controls.enableDamping = false;
    v.controls.update();
    v.controls.enableDamping = true;
    v.controls.target.copy(centre);
    v.camera.position.copy(centre).addScaledVector(look, dist);
    v.camera.near = Math.max(0.01, span / 1000);
    v.camera.far = Math.max(span, dist) * 100;
    v.camera.updateProjectionMatrix();
    v.controls.update();
  }

  // --- Normal ------------------------------------------------------------------
  //
  // The one camera: free orbit / zoom / pan, framed on the whole part - the
  // view G-scope opens in and Back returns to; isolated, turned to the
  // selection. #ms-cam-normal re-frames with it. Its neighbour in the View
  // row, Slice view, is not a camera: app-gscope-slice.js owns both buttons
  // and swaps the DOCUMENT (mesh <-> in-house slice). The old Close
  // inspection framing is gone.
  function normalView() {
    drawDirty = true;
    var v = view;
    if (v) {
      if (isolated) fitView(selectionBox());
      else frame();
      // Full zoom, pan and orbit: nothing is locked, and the clip planes
      // follow the camera (followClip, every frame).
      v.controls.enablePan = true;
      followClip();
      if (doc) applyDisplay();
    }
    return 'normal';
  }

  /**
   * Fit `box` in view WITHOUT turning the camera: the same viewing angle it
   * has now, the target moved to the box and the distance set so the box's
   * bounding sphere fills the frame. Isolate uses it, so the selection alone
   * is seen from where you were looking at it. Empty box: no move.
   */
  function fitView(box) {
    drawDirty = true;
    var v = view;
    if (!box || box.isEmpty()) return;
    followByHand();                       // the camera is put somewhere else: Follow lets go of it
    var size = new THREE.Vector3(), centre = new THREE.Vector3();
    box.getSize(size); box.getCenter(centre);
    var radius = (size.length() / 2) || 10;
    var dist = (radius / Math.sin((v.camera.fov * Math.PI / 180) / 2)) * 1.1;
    var dir = v.camera.position.clone().sub(v.controls.target);
    if (dir.lengthSq() < 1e-24) dir.set(1, 1, 1);
    dir.normalize();
    // Spend the damping's remainder first, as frameBox() does.
    v.controls.enableDamping = false;
    v.controls.update();
    v.controls.enableDamping = true;
    v.controls.target.copy(centre);
    v.camera.position.copy(centre).addScaledVector(dir, dist);
    v.controls.update();
    followClip();
  }

  function open(d) {
    if (!buildWorld()) { say('Microscope failed to start - check console', true); return null; }
    // Loaded INTO THE ACTIVE PLATE, in place of what it held; the other plate is not touched.
    cancelPull();
    if (doc && doc.objects) doc.objects.forEach(dropPieceGeometry);
    /* the last document's nozzle, its trail and Play's kept moves go with it (the owner, 2026-12-28: "a new slice has a ghost of the previous
       slice play lines over the top on entry"): the trail sits in the scene, and nothing on the way in took it down */
    if (playRunning) playRunSet(false);
    playClear(); scrubClear();
    playKey = ''; playMoves = []; scrubKept = null;
    showDrop();
    doc = d;
    if (sizePlates()) placePlates();
    ensurePlates();
    HIDDEN = new Set();
    // a new slice opens with Travel off, as every one has; Display survives a plate flip, not a load
    if (doc.kind === 'toolpath') FEATURE_OFF = new Set(['Travel']);
    FIL_OFF = new Set();
    CLEARED = new Set();
    lineCursor = -1;
    removeAllBalls();
    currentSelection = [];
    selectionSource = 'box';
    isolated = false;
    clearGroup(view.detailGroup);
    clearGroup(view.highlightGroup);
    view.detailGroup.visible = false;
    view.overviewGroup.visible = true;
    view.highlightGroup.visible = true;
    zr = { lo: 0, hi: zSteps() - 1, n: zSteps() };
    applyClip();
    buildOverview();
    buildLegend();
    applyFeatureVisibility();
    // Every document opens with REGION off: a box is something you ask for, not
    // a side effect of looking round the part.
    setMode('piece');
    normalView();                 // frames the whole part
    syncHeader();
    info(introInfo());
    syncExportRow();
    syncRenderRow();
    syncZRangeUI();
    syncTakeBand();
    syncBackButton();
    if (view) view.worldSphere = worldSphere();
    docListeners.forEach(function (fn) {
      try { fn(doc); } catch (err) { console.error('[g-scope] document listener', err); }
    });
    syncPlate();
    return doc;
  }

  function isOpen() {
    var panel = $('microscope');
    return !!(panel && !panel.hidden);
  }

  function openPanel() {
    var panel = $('microscope');
    if (!panel) { say('Microscope panel is missing from the page', true); return; }
    panel.hidden = false;
    var btn = $('btn-microscope');
    if (btn) btn.classList.add('is-on');
    if (!buildWorld()) return;
    drawDirty = true;
    watchPanelDom();
    // One loop, however many times the panel is opened - a second would double
    // the frame rate and the damping with it.
    if (!view.running) { view.running = true; animate(++loop); }
    resize();
    // A reopen leaves the camera where it was left, in either mode. A NEW
    // document is framed by open(), which every route calls after this.
    // The panel owns the keyboard while it is up, so its own Escape handler is
    // reachable without clicking into it first.
    if (panel.focus) panel.focus();
  }

  /**
   * CLOSE (and BACK, and every export that leaves G-scope) puts G-scope away and KEEPS ITS PLATES: plate 1, plate 2
   * plates 3 to 6, and the Compare plate (a compare, with its state) are as they were left when the G-scope button opens it again, on the
   * plate that was showing - so the owner can go back and forth between the main view and G-scope. What a close does
   * end: a Compare pick half made, the drag in hand, the open ▾ menu or Export card, REGION. Plate 1 is the active
   * plate while G-scope is put away, so a file or a slice opened from the main view (Preview, Import) lands on plate 1
   * as it always has, and the other plates are untouched. A plate 1 that is a read of the main plate, or empty, is read
   * again on the next open (the main plate may have changed since); anything else on it - an import, a slice - is kept.
   * With nothing on any plate a close is the old end of the visit: everything back to its defaults.
   */
  var keptPlate = null;           // the plate that was showing when G-scope was put away with its plates kept
  function close() {
    setPreviewMode(false);
    cancelPull();
    if (cmpPick) comparePickCancel(true);
    var panel = $('microscope');
    if (panel) panel.hidden = true;
    var btn = $('btn-microscope');
    if (btn) btn.classList.remove('is-on');
    if (view) view.running = false;
    loop++;                       // retires any frame already in flight
    if (!PLATES.some(function (n) { return showsImport(plateDoc(n)); })) importedDoc = null;
    shellCardClose();
    var any = PLATES.some(function (n) { return !!plateDoc(n); });
    if (view && any) {
      clearHover();
      setMode('piece');
      keptPlate = plateName;
      if (plateName !== 'lens') showPlate('lens', { quiet: true });
      return;
    }
    keptPlate = null;
    reset();
    FEATURE_OFF = new Set(['Travel']);
    renderMode = 'toolpath';
    setMode('piece');
  }

  /**
   * The G-scope button after a close that kept the plates: every plate as it was left, on the plate that was showing.
   * Plate 1, when it is a read of the main plate or empty, is read again (an empty main plate empties it). Null when
   * nothing was kept.
   */
  function resumeKept() {
    if (keptPlate == null || !PLATES.some(function (n) { return !!plateDoc(n); })) { keptPlate = null; return null; }
    var back = keptPlate;
    keptPlate = null;
    openPanel();
    if (!view) return null;
    if (plateName !== 'lens') showPlate('lens', { quiet: true });
    var ld = lensDoc();
    /* a read of the main plate is read again; an EMPTY plate 1 keeps nothing, so it reads the main plate too (CLEAR then CLOSE: the next
       open shows the plate, as G-scope opened from the main view does) */
    if ((!ld || ld.source === 'plate') && !openPlate()) emptyPlate('lens');
    if (!plateDoc(back) && back !== 'lens') back = 'lens';
    if (back !== plateName) showPlate(back);
    else { syncPlate(); redrawDoc(false); }
    return plateDoc(plateName) || lensDoc() || true;
  }

  /** Is this plate's document the imported file - as opened, re-opened, or a slice made from it? */
  function showsImport(d) {
    var I = importedDoc;
    if (!I || !d) return false;
    if (d === I || d.importOf === I) return true;
    if (I.objects && d.objects === I.objects) return true;
    return !!(I.objects && d.nsoSlice && d.nsoSlice.source && d.nsoSlice.source.objects === I.objects);
  }

  /**
   * The imported file as a plate holds it: a copy of the document as Import
   * opened it, so what is done on the plate - a piece set down on it - never
   * reaches the import itself (setDownOn assigns new arrays, it never edits
   * one in place).
   */
  function importCopy(I) {
    var d = Object.assign({}, I);
    d.importOf = I;
    d.layerIndex = undefined;
    return d;
  }

  /** The imported file back on plate 1, as Import opened it: nothing selected, isolated or hidden. */
  function reopenImport() {
    if (!importedDoc) return null;
    openPanel();
    return open(importCopy(importedDoc));
  }

  // ===========================================================================
  // COMPARE: two things from two plates, side by side on plate 2, then overlaid
  // ===========================================================================
  //
  // What is isolated on plate 1 (a whole piece with its supports, one line type,
  // a layer band - whatever a drag would carry: pullSpec) and what is isolated
  // on plate 2 are set down together on plate 2, which becomes a plate of
  // pieces: the first at the left, the second at the right, each at the height
  // it stood at. Plate 2's own file is kept (compare.stash) and comes back with
  // "Restore plate 2". Each piece is drawn in a colour of its own (its line
  // types stay apart by shade). OVERLAY moves the second piece so the two parts'
  // outlines coincide - XY only, the heights stay - and draws both see-through;
  // the nudge arrows move it from there, by the step chosen.
  var compare = null;       // { a, b, stash, step, dx, dy, dz, overlaid, tinted }
  var COMPARE_GAP_MM = 12, TINT_A = 0xff9a1f, TINT_B = 0x23b5ff, OVERLAY_ALPHA = 0.7;
  var NOT_PART = /^(Support|Travel|Skirt|Brim|Custom|Prime|Wipe)/i;

  function soupExtent(p) {
    var e = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity };
    for (var i = 0; i < p.length; i += 3) {
      if (p[i] < e.x0) e.x0 = p[i]; if (p[i] > e.x1) e.x1 = p[i];
      if (p[i + 1] < e.y0) e.y0 = p[i + 1]; if (p[i + 1] > e.y1) e.y1 = p[i + 1];
      if (p[i + 2] < e.z0) e.z0 = p[i + 2];
    }
    return e;
  }

  /** A piece's tint written into its kept geometry's colours (the shade of each line type stays), or taken off again (hex 0). */
  function tintGeometry(geo, hex) {
    var col = geo && geo.attributes && geo.attributes.color;
    if (!col) return;
    var ud = geo.userData || (geo.userData = {});
    if ((ud.tint || 0) === (hex || 0)) return;
    if (!ud.baseColors) ud.baseColors = new Uint8Array(col.array);
    var base = ud.baseColors, out = col.array;
    if (!hex) out.set(base);
    else {
      var tr = (hex >> 16) & 255, tg = (hex >> 8) & 255, tb = hex & 255;
      for (var i = 0; i < base.length; i += 3) {
        var k = 0.4 + 0.6 * (0.3 * base[i] + 0.59 * base[i + 1] + 0.11 * base[i + 2]) / 255;
        out[i] = tr * k; out[i + 1] = tg * k; out[i + 2] = tb * k;
      }
    }
    col.needsUpdate = true;
    ud.tint = hex || 0;
  }

  /** The XY box of a piece's part (its walls and fill, not its supports or travel), or of everything it draws when it has none. */
  function partBox(o) {
    function box(filter) {
      var b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, n: 0 };
      (o.moves || []).forEach(function (m) {
        if (!filter(m)) return;
        b.n++;
        b.x0 = Math.min(b.x0, m.x0, m.x1); b.x1 = Math.max(b.x1, m.x0, m.x1);
        b.y0 = Math.min(b.y0, m.y0, m.y1); b.y1 = Math.max(b.y1, m.y0, m.y1);
      });
      return b.n ? b : null;
    }
    var part = box(function (m) { return !NOT_PART.test(m.feature || '') && m.feature; });
    return part ? { box: part, part: true } : (function () { var all = box(function (m) { return m.feature && !/^travel/i.test(m.feature); }); return all ? { box: all, part: false } : null; })();
  }

  /** The reason Compare cannot start, or ''. */
  function compareReason() {
    if (!view) return 'open a file first';
    if (!plateDoc('lens') || !plateDoc('take')) return 'it needs a file on each of plates 1 and 2';
    return '';
  }

  function compareLive() {
    if (!compare) return false;
    var d = plateDoc('cmp');
    if (d && isPieces(d) && d.objects.indexOf(compare.a) >= 0 && d.objects.indexOf(compare.b) >= 0) return true;
    compare = null;
    return false;
  }

  /* THE FILAMENT READOUT (the owner: "a side by side filament readout in the top centre box, whatever the comparison is"). While the
     Compare plate holds two sliced pieces - two plates, two pieces, two lassos, two selections - the head box grows a table under its file
     line: each piece's filament (metres and grams) over the moves it shows - the Features list's checked line types and the slider's band -
     in total and line type by line type, and how much more or less the orange one takes than the blue. Grams at FIL_DENSITY (PLA's 1.24) of
     a FIL_DIAMETER_MM filament: the moves carry their filament length (E), the rest is arithmetic. */
  var FIL_DIAMETER_MM = 1.75, FIL_DENSITY = 1.24, filCache = null;
  function filamentOf(moves, band) {
    var by = {}, tot = 0;
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      if (!(m.e > 0) || lineOff(m)) continue;
      if (band && (m.z < band[0] - 1e-6 || m.z > band[1] + 1e-6)) continue;
      by[m.feature] = (by[m.feature] || 0) + m.e;
      tot += m.e;
    }
    return { tot: tot, by: by };
  }
  /** { a, b: { name, tot, by: { feature: filament mm } }, band, names: [features] } of the Compare plate's two pieces as shown, or null. */
  function compareFilament() {
    if (!compareLive() || !compare.a.moves || !compare.b.moves || !compare.a.moves.length || !compare.b.moves.length) return null;
    var band = zRangeFull() ? null : zBandMm(), key = [compare.a.moves.length, compare.b.moves.length, featureSig(), band ? band.join(':') : 'all'].join('/');
    if (filCache && filCache.key === key && filCache.a === compare.a && filCache.b === compare.b) return filCache.out;
    var A = filamentOf(compare.a.moves, band), B = filamentOf(compare.b.moves, band), seen = {};
    Object.keys(A.by).concat(Object.keys(B.by)).forEach(function (f) { seen[f] = true; });
    var out = { a: Object.assign({ name: compare.a.name }, A), b: Object.assign({ name: compare.b.name }, B), band: band, names: Object.keys(seen).sort(function (x, y) { return ((B.by[y] || 0) + (A.by[y] || 0)) - ((B.by[x] || 0) + (A.by[x] || 0)); }) };
    filCache = { key: key, a: compare.a, b: compare.b, out: out };
    return out;
  }
  function filGrams(mm) { return mm * Math.PI * (FIL_DIAMETER_MM / 2) * (FIL_DIAMETER_MM / 2) / 1000 * FIL_DENSITY; }
  function filWords(mm) { return (mm / 1000).toFixed(mm < 10000 ? 2 : 1) + ' m · ' + filGrams(mm).toFixed(filGrams(mm) < 10 ? 2 : 1) + ' g'; }
  function filDelta(a, b) {
    if (!(b > 0)) return a > 0 ? 'only orange' : '';
    if (!(a > 0)) return 'only blue';
    var d = (a - b) / b * 100;
    if (Math.abs(d) < 0.05) return 'same';
    return (d > 0 ? '+' : '') + d.toFixed(Math.abs(d) < 10 ? 1 : 0) + ' %';
  }
  function syncFilament() {
    var box = $('ms-head-fil'), head = $('ms-head');
    if (!box) return;
    var r = compareFilament();
    box.hidden = !r;
    if (head) head.classList.toggle('has-fil', !!r);
    if (!r) { box.innerHTML = ''; return; }
    var esc = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
    var short = function (n) { return String(n).replace(/^Plate \d+: /, ''); };
    var sw = function (c) { return '<i class="ms-fil-sw" style="background:#' + ('000000' + c.toString(16)).slice(-6) + '"></i>'; };
    var row = function (label, a, b, cls) { return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><th>' + esc(label) + '</th><td>' + (a > 0 ? filWords(a) : '-') + '</td><td>' + (b > 0 ? filWords(b) : '-') + '</td><td class="ms-fil-d">' + filDelta(a, b) + '</td></tr>'; };
    var h = '<table class="ms-fil"><thead><tr><th>Filament' + (r.band ? ' <span class="ms-fil-band">z ' + r.band[0].toFixed(2) + ' - ' + r.band[1].toFixed(2) + '</span>' : '') + '</th>' +
      '<th title="' + esc(r.a.name) + '">' + sw(TINT_A) + esc(short(r.a.name)) + '</th><th title="' + esc(r.b.name) + '">' + sw(TINT_B) + esc(short(r.b.name)) + '</th><th>orange vs blue</th></tr></thead><tbody>';
    h += row('Shown', r.a.tot, r.b.tot, 'ms-fil-tot');
    if (r.names.length > 1) r.names.forEach(function (f) { h += row(f, r.a.by[f] || 0, r.b.by[f] || 0); });
    h += '</tbody></table>';
    box.innerHTML = h;
    box.title = 'The line types checked in the Features list' + (r.band ? ', inside the slider\'s band' : '') + '. Grams at ' + FIL_DENSITY + ' g/cm3, a ' + FIL_DIAMETER_MM + ' mm filament.';
  }

  /** The compare row's buttons and its readout. */
  function syncCompare() {
    gapRefresh();
    syncFilament();
    var live = compareLive(), why = compareReason();
    var row = $('ms-compare-row'), body = $('ms-compare-body'), tg = $('ms-compare-toggle');
    if (row) row.style.display = live || (plateDoc('lens') && plateDoc('take')) ? '' : 'none';
    if (live && body && body.hidden) { body.hidden = false; if (tg) tg.setAttribute('aria-expanded', 'true'); }
    var st = $('ms-compare-start'), ov = $('ms-compare-overlay'), rs = $('ms-compare-restore'), tn = $('ms-compare-tint'), rd = $('ms-compare-read');
    setDisabled(st, !!why);
    setDisabled($('ms-compare-plates'), !!why);
    setDisabled($('ms-compare-pieces'), !!why);
    setDisabled($('ms-compare-lasso'), !!why);
    [['ms-compare-pieces', 'piece'], ['ms-compare-lasso', 'lasso']].forEach(function (x) {
      var bt = $(x[0]), on = !!(cmpPick && cmpPick.shape === x[1]);
      if (bt) { bt.classList.toggle('active', on); bt.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    });
    setDisabled(ov, !live);
    setDisabled($('ms-compare-side'), !(live && compare.overlaid));
    setDisabled(rs, !live);
    setDisabled(tn, !live);
    setDisabled($('ms-compare-diff'), !live);
    setDisabled($('ms-compare-diff-copy'), !(live && compare.report));
    setDisabled($('ms-compare-diff-fold'), !(live && compare.report));
    var sp = !!(live && compare.split);
    var spBtn = $('ms-compare-stacks');
    setDisabled(spBtn, !(live && compare.a.moves && compare.b.moves && compare.a.moves.length && compare.b.moves.length));
    if (spBtn) { spBtn.textContent = sp ? 'Join stack' : 'Split stack'; spBtn.classList.toggle('active', sp); spBtn.setAttribute('aria-pressed', sp ? 'true' : 'false'); }
    ['nx-', 'nx+', 'ny-', 'ny+', 'nz-', 'nz+'].forEach(function (k) { setDisabled($('ms-compare-' + k), !live); });
    if (tn) { tn.classList.toggle('active', !!(live && compare.tinted)); tn.setAttribute('aria-pressed', live && compare.tinted ? 'true' : 'false'); }
    if (!rd) return;
    if (live && compare.split) {
      rd.textContent = 'Stack split on the Compare plate (' + compare.split.cols.length + ' layers, interface and transition' + (compare.overlaid ? ', overlaid: each column\'s two layers lie over each other' : ': ours in the back row, the reference in front') + '). A stop beside the slider shows one layer alone. Join stack puts the pair back.';
    } else if (live) {
      rd.textContent = (compare.overlaid ? 'Overlaid' : 'Side by side') + ' on the Compare plate: ' + compare.a.name.replace(/^Plate 1: /, '') +
        ' (orange) and ' + compare.b.name.replace(/^Plate 2: /, '') + ' (blue). Blue moved by ' +
        compare.dx.toFixed(2) + ', ' + compare.dy.toFixed(2) + ', ' + compare.dz.toFixed(2) + ' mm from where Overlay put it.';
    } else if (cmpPick) {
      rd.textContent = cmpPick.note || comparePickText(cmpPick);
    } else {
      rd.textContent = why ? 'Compare: ' + why + '.' :
        'Plates sets both whole plates on the Compare plate, side by side. Pieces: click a piece on each plate. Lasso: draw a loop round a piece on each. Selected takes what is selected on each.';
    }
  }

  /** `spec` set down on the ACTIVE plate with its footprint centred on (cx, 0), at the height it came from. */
  function comparePlace(spec, cx, tint, label) {
    var sp = Object.assign({}, spec, { name: label + spec.name, tint: tint });
    var g = makeGhost(sp), e = soupExtent(sp.positions);
    var landed = setDownOn(g, new THREE.Vector3(cx, e.z0, 0), null);
    if (landed && !Array.isArray(landed) && spec.moves && spec.moves.length && landed.moves && landed.moves.length) landed.srcAt = [spec.moves[0].x0, spec.moves[0].y0];   // where its first move stood in its own file: the offset of this piece on the compare plate is read off it
    return landed && !Array.isArray(landed) ? landed : null;
  }

  /** The camera on the two pieces, close: the whole point of Compare is to see them large. */
  function compareFrame() {
    if (!view || !compare) return;
    var box = new THREE.Box3();
    (compare.split ? (compare.split.solo != null && compare.split.cols[compare.split.solo] ? compare.split.cols[compare.split.solo].pieces : compare.split.pieces) : [compare.a, compare.b]).forEach(function (o) { var m = takeMesh(o); if (m) box.union(takeBox(o)); });
    if (!box.isEmpty()) frameBox(box, new THREE.Vector3().fromArray(FRAME_DIR));
  }

  /** Two specs set down on the Compare plate side by side, plate 1's in orange at the left and plate 2's in blue at the right (a compare there before is replaced). */
  function compareFromSpecs(specA, specB, home, what) {
    compare = null;
    clearSteps('cmp');
    showPlate('cmp');
    if (doc) { emptyPlate('cmp'); placePlates(); }
    var wA = soupExtent(specA.positions), wB = soupExtent(specB.positions);
    var wa = wA.x1 - wA.x0, wb = wB.x1 - wB.x0;
    var a = comparePlace(specA, -(wa / 2 + COMPARE_GAP_MM / 2), TINT_A, 'Plate 1: ');
    var b = a && comparePlace(specB, wb / 2 + COMPARE_GAP_MM / 2, TINT_B, 'Plate 2: ');
    if (!a || !b) {
      emptyPlate('cmp');
      showPlate(home);
      say('Compare: the ' + what + ' could not be set down on the Compare plate.', true);
      return null;
    }
    compare = { a: a, b: b, step: 0.1, dx: 0, dy: 0, dz: 0, overlaid: false, tinted: true };
    setSelection([], 'pick');
    redrawDoc();
    compareFrame();
    syncCompare();
    say('Side by side on the Compare plate: ' + plateTitle('lens') + '\'s ' + what + ' in orange, ' + plateTitle('take') + '\'s in blue. Overlay lays them over each other.');
    return { a: a, b: b };
  }

  /** What is selected on plate 1 and on plate 2, copied onto the Compare plate (a compare there before is replaced; plates 1 and 2 are not touched). */
  function compareStart() {
    var why = compareReason();
    if (why) { say('Compare: ' + why + '.', true); return null; }
    comparePickCancel(true);
    var home = plateName, specs = {};
    ['lens', 'take'].forEach(function (n) { showPlate(n, { quiet: true }); specs[n] = pullSpec(null); });
    var none = !specs.lens ? 'lens' : !specs.take ? 'take' : null;
    if (none) {
      showPlate(home, { quiet: true });
      say('Compare: isolate something on ' + plateTitle(none).toLowerCase() + ' first - a piece, a line type or a layer band - or use Plates or Pieces.', true);
      syncCompare();
      return null;
    }
    return compareFromSpecs(specs.lens, specs.take, home, 'piece');
  }

  /** The whole of a plate as one spec: every segment of a sliced file, every piece of a plate of pieces (no region box). */
  function wholePlateSpec(n) {
    showPlate(n, { quiet: true });
    if (!doc) return null;
    var items = doc.kind === 'toolpath' ? doc.segments : doc.objects;
    return items && items.length ? pullSpec({ items: items, source: 'pick' }) : null;
  }

  /** COMPARE, PLATES: both whole plates on the Compare plate, side by side. */
  function compareStartPlates() {
    var why = compareReason();
    if (why) { say('Compare: ' + why + '.', true); return null; }
    comparePickCancel(true);
    var home = plateName, lens = wholePlateSpec('lens'), take = lens && wholePlateSpec('take');
    if (!lens || !take) {
      showPlate(home, { quiet: true });
      say('Compare: ' + plateTitle(!lens ? 'lens' : 'take').toLowerCase() + ' has nothing to compare.', true);
      syncCompare();
      return null;
    }
    return compareFromSpecs(lens, take, home, 'plate');
  }

  /**
   * COMPARE, PIECES / LASSO: pick a piece on plate 1, then on plate 2; the second pick sets both on the Compare plate side by side.
   * Pieces: a click on a piece. Lasso: a loop drawn freehand round a piece on the plate takes everything inside its
   * cylinder - every layer, every line type that is shown - so a whole piece comes with its supports.
   * cmpPick is the step the picks are at: { shape: 'piece' | 'lasso', step: 'lens' | 'take', lens: the first spec, home: the plate it began on }.
   */
  var cmpPick = null;
  function comparePickText(cp) {
    var how = cp.shape === 'lasso' ? 'draw a loop round a piece' : 'click a piece';
    return 'Compare ' + (cp.shape === 'lasso' ? 'lasso' : 'pieces') + ': ' + (cp.step === 'lens' ? how + ' on plate 1.' : 'now ' + how + ' on plate 2.') +
      (cp.shape === 'lasso' ? ' Any shape - it closes when you let go; everything inside, every layer, comes along. Esc cancels.' : '');
  }
  /** The plate to pick on must be in view: if its middle is off the screen (the camera was left on the Compare plate), frame the plates again. */
  function pickInView() {
    if (!view || !doc) return;
    var q = new THREE.Vector3(0, 0, 0).project(view.camera);
    if (!(Math.abs(q.x) < 0.95 && Math.abs(q.y) < 0.95 && q.z < 1)) { frame(); followClip(); }
  }
  function comparePickStart(shape) {
    var why = compareReason();
    if (why) { say('Compare: ' + why + '.', true); return null; }
    if (cmpPick && cmpPick.shape === shape) { comparePickCancel(); return null; }   // the button again: leave the pick
    comparePickCancel(true);
    cmpPick = { shape: shape, step: 'lens', lens: null, home: plateName, busy: false };
    showPlate('lens');                                          // in full (not quiet): the plate is placed and the view moved with it, so what is picked on is what is on screen
    pickReady();
    pickInView();
    syncCompare();
    say(comparePickText(cmpPick));
    return true;
  }
  function compareStartPieces() { return comparePickStart('piece'); }
  function compareStartLasso() { return comparePickStart('lasso'); }

  // --- the lasso --------------------------------------------------------------------
  // Drawn freehand on the active plate's floor in view space (the active plate stands at the origin), from the press along the
  // pointer. Let go: the loop closes itself and its cylinder is the selection - a segment is in when its midpoint is inside the
  // loop (even-odd), at any height.
  var lassoDraft = null;     // { pts: [[x, z]] in view space, line, fill }
  var LASSO_STEP_MM = 0.4;   // a point is added when the pointer has moved this far
  var LASSO_MIN_MM = 3;      // a loop with less than this across is a click, not a lasso
  var LASSO_MIN_AREA_MM2 = 2;   // and one that encloses less than this is a stroke (a line out and back)

  function groundAt(e) {
    var rc = rayAt(e), p = new THREE.Vector3();
    if (!rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p) || p.distanceTo(rc.ray.origin) > view.camera.far) return null;
    return p;
  }

  function lassoVisual() {
    var line = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffd24a, depthTest: false, transparent: true }));
    var fill = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xffd24a, opacity: 0.12, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    line.renderOrder = fill.renderOrder = 20;
    line.frustumCulled = fill.frustumCulled = false;
    view.scene.add(fill); view.scene.add(line);
    return { line: line, fill: fill };
  }

  /** The loop as drawn so far: its outline, and a light fill (a self-crossing loop may not triangulate: the outline alone then). */
  function lassoShape() {
    var d = lassoDraft;
    if (!d) return;
    var v3 = d.pts.map(function (q) { return new THREE.Vector3(q[0], 0.06, q[1]); });
    d.line.geometry.dispose(); d.line.geometry = new THREE.BufferGeometry().setFromPoints(v3);
    d.fill.geometry.dispose(); d.fill.geometry = new THREE.BufferGeometry();
    if (d.pts.length >= 3) {
      try {
        var v2 = d.pts.map(function (q) { return new THREE.Vector2(q[0], q[1]); });
        var tris = THREE.ShapeUtils.triangulateShape(v2, []), pos = [];
        tris.forEach(function (t) { t.forEach(function (i) { pos.push(d.pts[i][0], 0.05, d.pts[i][1]); }); });
        d.fill.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      } catch (err) { /* the outline stands for it */ }
    }
    var rd = $('ms-compare-read');
    if (rd) rd.textContent = 'Lasso: ' + d.pts.length + ' points - let go to close it and take everything inside.';
  }

  function lassoDrop() {
    var d = lassoDraft;
    lassoDraft = null;
    if (!d) return null;
    [d.line, d.fill].forEach(function (m) { view.scene.remove(m); disposeTree(m); });
    if (view) view.controls.enabled = true;
    return d;
  }

  /** A press in Lasso mode, on this step's plate, on its bed: it starts a loop (the orbit does not get it). */
  function lassoBegin(e) {
    var v = view;
    if (!v || !cmpPick || plateName !== (cmpPick.step === 'lens' ? 'lens' : 'take')) return false;
    var p = groundAt(e), half = plateSide / 2;
    if (!p || Math.abs(p.x) > half || Math.abs(p.z) > half) return false;     // off the bed: the orbit's
    e.stopImmediatePropagation();
    v.controls.enabled = false;
    v.mouseDownPos = null; v.hookTook = false;
    clearHover();
    cmpPick.note = null;
    var vis = lassoVisual();
    lassoDraft = { pts: [[p.x, p.z]], scr: [ndc(e)], line: vis.line, fill: vis.fill };
    lassoShape();
    return true;
  }

  function lassoMove(e) {
    if (!lassoDraft || !view) return;
    var p = groundAt(e);
    if (!p) return;
    var d = lassoDraft, last = d.pts[d.pts.length - 1];
    if (Math.hypot(p.x - last[0], p.z - last[1]) < LASSO_STEP_MM) return;
    d.pts.push([p.x, p.z]); d.scr.push(ndc(e));
    lassoShape();
  }

  /** Let go: the loop's cylinder becomes the pick (the same seam a click on a piece uses). */
  function lassoEnd() {
    var d = lassoDrop();
    if (!d || !cmpPick || !doc) return;
    if (view) view.mouseDownPos = null;
    var x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    d.pts.forEach(function (q) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); });
    var area2 = 0;
    d.pts.forEach(function (q, i) { var n = d.pts[(i + 1) % d.pts.length]; area2 += q[0] * n[1] - n[0] * q[1]; });
    if (d.pts.length < 3 || Math.max(x1 - x0, z1 - z0) < LASSO_MIN_MM || Math.abs(area2) / 2 < LASSO_MIN_AREA_MM2) { lassoNote('Compare lasso: draw a loop round the piece - it closes when you let go (a stroke that encloses nothing is not a loop).'); return; }
    var items = selectByLasso(d.scr);
    if (!items.length) { lassoNote('Compare lasso: nothing inside that loop - draw it round the piece as it looks on screen and try again.'); return; }
    removeAllBalls();
    setSelection(items, 'pick');
  }

  /** A point in a loop (even-odd), the loop in G-code mm. */
  function inLoop(poly, x, y) {
    var inn = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      if ((poly[i][1] > y) !== (poly[j][1] > y) && x < (poly[j][0] - poly[i][0]) * (y - poly[i][1]) / (poly[j][1] - poly[i][1]) + poly[i][0]) inn = !inn;
    }
    return inn;
  }

  /**
   * Everything shown whose centre stands inside the loop AS DRAWN ON THE SCREEN (the loop's points in view space, -1..1), at any height.
   * Drawn round a tall piece seen from the side, the loop's floor shadow falls beside the piece's footprint - the screen is what the
   * hand drew round, so the screen is what is tested.
   */
  function selectByLasso(scr) {
    var cam = view.camera;
    cam.updateMatrixWorld(true);
    var m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
    var bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    scr.forEach(function (q) { bx0 = Math.min(bx0, q[0]); bx1 = Math.max(bx1, q[0]); by0 = Math.min(by0, q[1]); by1 = Math.max(by1, q[1]); });
    var cx = doc.cx, cy = doc.cy;
    // a file point (G-code mm, height z) to the screen, -1..1; null behind the camera
    function inside(X, Y, Z) {
      var vx = X - cx, vy = Z, vz = -(Y - cy);
      var w = m[3] * vx + m[7] * vy + m[11] * vz + m[15];
      if (!(w > 0)) return false;
      var sx = (m[0] * vx + m[4] * vy + m[8] * vz + m[12]) / w, sy = (m[1] * vx + m[5] * vy + m[9] * vz + m[13]) / w;
      return sx >= bx0 && sx <= bx1 && sy >= by0 && sy <= by1 && inLoop(scr, sx, sy);
    }
    if (doc.kind === 'toolpath') {
      return doc.segments.filter(function (s) {
        return segShown(s) && inside((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2, s.z);
      });
    }
    return shownObjects().filter(function (o) {
      var c = o.centroids;
      for (var t = 0; t < c.length; t += 3) if (inside(c[t], c[t + 1], c[t + 2])) return true;
      return false;
    });
  }

  /** A lasso that took nothing: said on the status line AND left in the compare readout (syncCompare would put the prompt back over it). */
  function lassoNote(msg) {
    say(msg, true);
    if (cmpPick) cmpPick.note = msg;                  // kept: every redraw of the readout says it until the next loop is begun
    syncCompare();
  }

  /** A pick is taken (its spec is in hand): the plate is whole again - un-isolated, nothing selected - as before the compare. */
  function pickRelease() {
    if (isolated) unIsolate();
    removeAllBalls();
    setSelection([], 'pick');
  }

  /**
   * The active plate made ready to pick on: a click only picks a piece (source 'pick') on a plate that is whole, with no REGION
   * box armed - isolated, or in REGION, a click isolates the selection or places a box, and Compare never hears of a pick.
   * Each plate keeps its own mode and isolation, so this runs on plate 1 when Pieces / Lasso starts and on plate 2 when it is shown.
   */
  function pickReady() {
    if (isolated) unIsolate();
    removeAllBalls();
    if (mode === 'select') setMode('piece');
    setSelection([], 'pick');
  }

  function comparePickCancel(quiet) {
    lassoDrop();
    if (!cmpPick) return;
    cmpPick = null;
    syncCompare();
    if (!quiet) say('Compare: pick cancelled.');
  }

  /** A click picked something: at the first step it is plate 1's piece (then plate 2 is shown); at the second it is plate 2's, and both are set down. */
  function comparePicked() {
    var cp = cmpPick;
    if (!cp || cp.busy || !doc || selectionSource !== 'pick' || !currentSelection.length) return;
    if (plateName !== (cp.step === 'lens' ? 'lens' : 'take')) return;
    cp.busy = true;
    try {
      var spec = pullSpec(null);
      if (!spec) { say('Compare: that has nothing to compare - pick a piece.', true); return; }
      pickRelease();                                              // the plate goes back to whole, nothing selected
      if (cp.step === 'lens') {
        cp.lens = spec; cp.step = 'take'; cp.note = null;
        showPlate('take');                                      // in full: plate 2 is placed and drawn where it stands on screen, not just swapped in behind plate 1's scene
        pickReady();
        pickInView();
        syncCompare();
        say(comparePickText(cp));
        return;
      }
      cmpPick = null;
      compareFromSpecs(cp.lens, spec, cp.home, cp.shape === 'lasso' ? 'lassoed piece' : 'piece');
    } finally { cp.busy = false; }
  }

  function compareOverlay() {
    if (!compareLive()) { say('Compare: set the two pieces side by side first.', true); return null; }
    if (plateName !== 'cmp') showPlate('cmp');
    var ba = partBox(compare.a), bb = partBox(compare.b);
    if (!ba || !bb) { say('Compare: a piece has no moves to line up by.', true); return null; }
    var ca = [(ba.box.x0 + ba.box.x1) / 2, (ba.box.y0 + ba.box.y1) / 2], cb = [(bb.box.x0 + bb.box.x1) / 2, (bb.box.y0 + bb.box.y1) / 2];
    bakePiece(compare.b, ca[0] - cb[0], ca[1] - cb[1], 0);
    compare.dx = compare.dy = compare.dz = 0;
    compare.ov = [ca[0] - cb[0], ca[1] - cb[1]];                 // how far Overlay moved the blue piece: Side by side takes it back
    compare.overlaid = true;
    var cmpNow = compare;
    pushStep(function () { return compare === cmpNow && cmpNow.overlaid && !!compareSideBySide(); });   // Back undoes it too
    compareStale();
    compare.a.alpha = compare.b.alpha = OVERLAY_ALPHA;
    pieceRefresh();
    treeSoon(compare.b);
    splitFollow();
    compareFrame();
    syncCompare();
    say('Overlaid by ' + (ba.part && bb.part ? 'the parts\' outlines' : 'everything they draw (no part walls in one of them)') + ': Plate 1\'s in orange, Plate 2\'s in blue. Nudge the blue one to fine-tune.');
    return { dx: ca[0] - cb[0], dy: ca[1] - cb[1], byPart: ba.part && bb.part };
  }

  /** Overlay undone: plate 2's piece back beside plate 1's, where Compare set them down (the nudges since go with it). */
  function compareSideBySide() {
    if (!compareLive()) { say('Compare: set the two pieces side by side first.', true); return null; }
    if (!compare.overlaid) { say('Compare: they are side by side already.', true); return null; }
    if (plateName !== 'cmp') showPlate('cmp');
    var ov = compare.ov || [0, 0];
    bakePiece(compare.b, -(ov[0] + compare.dx), -(ov[1] + compare.dy), -compare.dz);
    compare.dx = compare.dy = compare.dz = 0;
    compare.ov = null;
    compare.overlaid = false;
    compareStale();
    compare.a.alpha = compare.b.alpha = undefined;
    pieceRefresh();
    treeSoon(compare.b);
    splitFollow();
    compareFrame();
    syncCompare();
    say('Side by side again on the Compare plate: Plate 1\'s piece in orange at the left, Plate 2\'s in blue at the right. Overlay lays them over each other.');
    return true;
  }

  function compareNudge(dx, dy, dz) {
    if (!compareLive()) return null;
    if (plateName !== 'cmp') showPlate('cmp');
    bakePiece(compare.b, dx, dy, dz);
    compare.dx += dx; compare.dy += dy; compare.dz += dz;
    compareStale();
    pieceRefresh();
    treeSoon(compare.b);
    splitFollow();
    syncCompare();
    return { dx: compare.dx, dy: compare.dy, dz: compare.dz };
  }

  function compareTint() {
    if (!compareLive()) return null;
    if (plateName !== 'cmp') showPlate('cmp');
    compare.tinted = !compare.tinted;
    compare.a.tint = compare.tinted ? TINT_A : 0;
    compare.b.tint = compare.tinted ? TINT_B : 0;
    redrawDoc();
    splitFollow();
    syncCompare();
    return compare.tinted;
  }

  /** Fold the measurement's results (tables and worst layers) away, or open them: the panel below - Features, the sliders - stays in reach while comparing. Only the view; the report is kept. */
  function compareFold(fold) {
    var box = $('ms-compare-results'), btn = $('ms-compare-diff-fold');
    if (!box) return false;
    var f = fold === undefined ? !box.hidden : !!fold;
    box.hidden = f;
    if (btn) { btn.textContent = f ? 'Show' : 'Hide'; btn.setAttribute('aria-expanded', f ? 'false' : 'true'); }
    return f;
  }

  /** The measurement shown is of how things stood before: say so, and take its layer buttons away. */
  function compareStale() {
    if (!compare || !compare.report) return;
    compare.report = null;
    var rd = $('ms-compare-diff-read'), wr = $('ms-compare-worst');
    if (rd) { rd.textContent = 'The pieces moved since this was measured - Measure again.'; }
    if (wr) wr.textContent = '';
  }

  /**
   * THE MEASUREMENT (nso-gscope-diff.js): what plate 1's piece and plate 2's differ by, as numbers - per layer and line type the material only
   * in one or in both, where each line type starts and stops in Z, and, at the first layer of each interface / transition plate, whether the
   * tree runs up to it and whether any of it stands out past the plate's outline. Shown as text under the buttons, the worst layers as buttons
   * that put the slider on the layer, and kept as `compare.report` for Copy JSON and compareReport().
   */
  function compareDiff() {
    if (!compareLive()) { say('Measure: set the two pieces side by side first.', true); return null; }
    var D = window.NSOCompareDiff;
    if (!D) { say('Measure needs nso-gscope-diff.js', true); return null; }
    if (!compare.a.moves || !compare.b.moves) { say('Measure: a piece has no toolpath moves to measure (it is a mesh).', true); return null; }
    var offA = compare.a.srcAt && compare.a.moves.length ? [compare.a.moves[0].x0 - compare.a.srcAt[0], compare.a.moves[0].y0 - compare.a.srcAt[1]] : [0, 0];
    var rep = D.compute(compare.a.moves, compare.b.moves, { offsetA: offA });
    rep.meta.a = compare.a.name; rep.meta.b = compare.b.name;
    rep.meta.overlaid = compare.overlaid;
    rep.meta.blueOffsetMm = [compare.dx, compare.dy, compare.dz];
    compare.report = rep;
    compareFold(false);                              // a fresh measurement opens its results
    var rd = $('ms-compare-diff-read'), wr = $('ms-compare-worst');
    if (rd) { rd.hidden = false; renderDiff(rd, D, rep, compare.overlaid ? '' : 'Not overlaid yet - the pieces stand apart, so the areas will not meet.'); }
    if (wr) {
      wr.textContent = '';
      rep.worst.slice(0, 6).forEach(function (w) {
        var b = document.createElement('button');
        b.type = 'button'; b.textContent = w.z.toFixed(2);
        b.title = 'Layer ' + w.z.toFixed(2) + ' mm: ' + w.supportDiffMm2.toFixed(1) + ' mm2 of support, interface or transition in only one of them - put the slider on it';
        b.addEventListener('click', function () { setZRange(stepAtZ(w.z - 0.01), stepAtZ(w.z + 0.01)); });
        wr.appendChild(b);
      });
    }
    syncCompare();
    say('Measured: ' + rep.meta.layers + ' layers. ' + ['A', 'B'].map(function (n) { var p = rep.plate[n]; return (n === 'A' ? 'Plate 1' : 'Plate 2') + ': ' + p.length + ' plate' + (p.length === 1 ? '' : 's') + (p.some(function (q) { return q.gap; }) ? ', a gap under one' : ''); }).join('; ') + '.');
    return rep;
  }

  /** The measurement drawn for a narrow panel: sections of small tables and short lines, that scroll down and never sideways (D.view has the words). */
  function renderDiff(rd, D, rep, lead) {
    rd.textContent = '';
    var el = function (tag, cls, txt, par) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; (par || rd).appendChild(e); return e; };
    if (lead) el('p', 'df-warn', lead);
    D.view(rep).forEach(function (b) {
      if (b.kind === 'lead') { el('p', 'df-lead', b.text); return; }
      if (b.kind === 'types') {
        b.rows.forEach(function (r) {
          var sec = el('div', 'df-sec'); el('div', 'df-h', r.label, sec);
          var t = el('table', 'df-tab', null, sec), row = function (k, a, c, cls) { var tr = el('tr', cls, null, t); el('th', null, k, tr); el('td', null, a, tr); el('td', null, c, tr); return tr; };
          row('', 'A  ours', 'B  ref', 'df-head');
          row('Z range', r.zA, r.zB); row('layers', String(r.layersA), String(r.layersB));
          row('only here', r.onlyA, r.onlyB);
          el('div', 'df-sub', 'only here = mm2 in that plate alone;  in both: ' + r.both + ' mm2', sec);
        });
        return;
      }
      if (b.kind === 'plates') {
        var s2 = el('div', 'df-sec'); el('div', 'df-h', b.title, s2);
        b.items.forEach(function (q) {
          var d = el('div', 'df-item' + (q.gap ? ' df-bad' : ''), null, s2);
          el('div', 'df-main', q.head, d); el('div', 'df-sub', q.tree, d); el('div', 'df-sub', q.outline, d);
          if (q.note) el('div', q.gap ? 'df-flag' : 'df-sub', q.note, d);
        });
        return;
      }
      if (b.kind === 'gaps') {
        var s3 = el('div', 'df-sec'); el('div', 'df-h', b.title, s3);
        b.items.forEach(function (q) {
          var d = el('div', 'df-item', null, s3);
          el('div', 'df-main', q.what + '  ' + q.z, d); el('div', 'df-sub', q.at, d); el('div', 'df-sub', q.area, d);
        });
        return;
      }
      if (b.kind === 'worst') {
        var s4 = el('div', 'df-sec'); el('div', 'df-h', b.title, s4);
        var t4 = el('table', 'df-tab df-worst', null, s4);
        b.items.forEach(function (w) { var tr = el('tr', null, null, t4); el('th', null, 'z ' + w[0], tr); el('td', null, w[1] + ' mm2', tr); });
      }
    });
  }

  /**
   * SPLIT STACK: strictly a view, an extension of Side by side. The pair's interface and transition layers pulled apart and laid out next to each other
   * on the Compare plate, one column per layer: ours in a row at the back, the reference in a row in front, layer 1 at the left, every layer at one height. A column
   * pairs ours with the reference's layer within SPLIT_PAIR_MM of its Z (a layer only one side has stands in a column alone). The pair itself stays, hidden:
   * Overlay, Side by side, the nudges, Colours and Measure act on it as ever, and the layers follow (overlaid, a column's two layers lie over each other).
   * The stops beside the slider are these columns, not Z levels: a click shows that column alone, the same stop again shows all. The button again joins them.
   */
  var SPLIT_GAP_MM = 3, SPLIT_PER_BAND = 6, SPLIT_PAIR_MM = 0.15, SPLIT_KIND = /interface|transition/i;
  function splitLayers(o) {
    var by = {};
    (o.moves || []).forEach(function (m) {
      if (!m.feature || !SPLIT_KIND.test(m.feature)) return;
      var k = Math.round(m.z * 1000), q = by[k] || (by[k] = { z: m.z, moves: [], i: 0, t: 0 });
      q.moves.push(m);
      if (/interface/i.test(m.feature)) q.i++; else q.t++;
    });
    return Object.keys(by).map(Number).sort(function (p, q) { return p - q; }).map(function (k) { by[k].kind = by[k].i >= by[k].t ? 'interface' : 'transition'; return by[k]; });
  }
  /** Ours' layers and the reference's, paired by Z into columns (bottom to top): [{ a: layer|null, b: layer|null }]. */
  function splitColumns(La, Lb) {
    var cols = [], i = 0, j = 0;
    while (i < La.length || j < Lb.length) {
      var a = La[i], b = Lb[j];
      if (a && b && Math.abs(a.z - b.z) <= SPLIT_PAIR_MM) { cols.push({ a: a, b: b }); i++; j++; }
      else if (a && (!b || a.z < b.z)) { cols.push({ a: a, b: null }); i++; }
      else { cols.push({ a: null, b: b }); j++; }
    }
    return cols;
  }
  function splitDrop() {
    var sp = compare && compare.split;
    if (!sp || !sp.pieces.length || !doc) return;
    sp.pieces.forEach(dropPieceGeometry);
    doc.objects = doc.objects.filter(function (o) { return sp.pieces.indexOf(o) < 0; });
    sp.pieces = []; sp.cols = [];
  }
  /** Lay the columns out from the pair as it is now (overlaid or not, nudged or not). */
  function splitBuild() {
    if (!compareLive() || !compare.split) return null;
    if (plateName !== 'cmp') showPlate('cmp');
    var sp = compare.split;
    splitDrop();
    var La = splitLayers(compare.a), Lb = splitLayers(compare.b), cols = splitColumns(La, Lb);
    if (!cols.length) return null;
    // the reference over ours as Overlay would, in the numbers (already so once overlaid)
    var sx = 0, sy = 0;
    if (!compare.overlaid) {
      var ba = partBox(compare.a), bb = partBox(compare.b);
      if (ba && bb) { sx = (ba.box.x0 + ba.box.x1) / 2 - (bb.box.x0 + bb.box.x1) / 2; sy = (ba.box.y0 + ba.box.y1) / 2 - (bb.box.y0 + bb.box.y1) / 2; }
    }
    var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, items = [];
    cols.forEach(function (c, ci) {
      [['a', 0, 'Ours', TINT_A, 0, 0, compare.a], ['b', 1, 'Reference', TINT_B, sx, sy, compare.b]].forEach(function (R) {
        var L = c[R[0]]; if (!L) return;
        var mv = L.moves.map(function (m) { var q = Object.assign({}, m); q.x0 += R[4]; q.x1 += R[4]; q.y0 += R[5]; q.y1 += R[5]; return q; });
        var built = window.NSOGcodeLines.buildLineGeometry(mv);
        if (!built || built.positions.length < 9) return;
        var e = soupExtent(built.positions);
        x0 = Math.min(x0, e.x0); x1 = Math.max(x1, e.x1); y0 = Math.min(y0, e.y0); y1 = Math.max(y1, e.y1); z0 = Math.min(z0, e.z0);
        items.push({ col: ci, row: R[1], z: L.z, kind: L.kind, spec: { name: R[2] + ' ' + (ci + 1) + '/' + cols.length + '  z ' + L.z.toFixed(2) + ' ' + L.kind, from: doc.name, positions: built.positions, moves: mv, moveIds: built.moveIds, trisPerMove: built.trisPerMove, tint: compare.tinted ? R[3] : 0 } });
      });
    });
    if (!items.length) return null;
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, px = (x1 - x0) + SPLIT_GAP_MM, py = (y1 - y0) + SPLIT_GAP_MM, n = cols.length;
    var per = Math.min(n, SPLIT_PER_BAND), bands = Math.ceil(n / per), bandPitch = (compare.overlaid ? 1 : 2) * py + SPLIT_GAP_MM;      // a tall stack wraps: bands of ours-over-reference, from the back
    sp.cols = cols.map(function (c) { return { pieces: [], za: c.a ? c.a.z : null, zb: c.b ? c.b.z : null, kind: (c.a || c.b).kind }; });
    items.forEach(function (q) {
      var at = soupAnchor(q.spec.positions), g = makeGhost(q.spec);
      var rowY = compare.overlaid ? 0 : (q.row === 0 ? 1 : -1) * py / 2, band = Math.floor(q.col / per), cc = q.col % per;
      var ox = (cc - (per - 1) / 2) * px + (at.x - cx), oy = ((bands - 1) / 2 - band) * bandPitch + rowY + (at.y - cy);
      var o = setDownOn(g, new THREE.Vector3(ox, z0, -oy), null);
      if (!o || Array.isArray(o)) return;
      if (compare.overlaid) o.alpha = OVERLAY_ALPHA;
      sp.pieces.push(o); sp.cols[q.col].pieces.push(o);
    });
    splitApplySolo();
    pieceRefresh();
    syncZRangeUI();
    return sp.pieces;
  }
  /** Only the solo column's pieces show (the pair stays hidden whatever); none solo, all show. */
  function splitApplySolo() {
    var sp = compare && compare.split;
    if (!sp) return;
    sp.hidden.forEach(function (nm) { HIDDEN.add(nm); });
    sp.cols.forEach(function (c, k) { c.pieces.forEach(function (o) { if (sp.solo != null && sp.solo !== k) HIDDEN.add(o.name); else HIDDEN.delete(o.name); }); });
  }
  /** A stop: that column alone; the same stop again, all of them. Nothing of the slider moves. */
  function splitSolo(k) {
    var sp = compare && compare.split;
    if (!sp || !sp.cols[k]) return null;
    if (plateName !== 'cmp') showPlate('cmp');
    sp.solo = sp.solo === k ? null : k;
    splitApplySolo();
    pieceRefresh();
    syncZRangeUI();
    compareFrame();                                  // the camera goes to the layer, or back to the whole split
    syncCompare();
    var c = sp.cols[k];
    say(sp.solo == null ? 'All layers of the split stack shown.' : 'Layer ' + (k + 1) + ' of ' + sp.cols.length + ' alone (' + c.kind + '): ours z ' + (c.za != null ? c.za.toFixed(2) : '-') + ', reference z ' + (c.zb != null ? c.zb.toFixed(2) : '-') + '. Its stop again shows all.');
    return sp.solo;
  }
  function compareSplit() {
    if (!compareLive()) { say('Split stack: set the two pieces side by side first.', true); return null; }
    if (compare.split) return compareJoin();
    if (!window.NSOGcodeLines || !compare.a.moves || !compare.b.moves) { say('Split stack: a piece has no toolpath moves to split (it is a mesh).', true); return null; }
    var La = splitLayers(compare.a), Lb = splitLayers(compare.b);
    if (!La.length && !Lb.length) { say('Split stack: no interface or transition layers in this pair.', true); return null; }
    compare.split = { pieces: [], cols: [], hidden: [compare.a.name, compare.b.name], solo: null };
    var pieces = splitBuild();
    if (!pieces || !pieces.length) { compare.split = null; say('Split stack: the layers could not be set down on the Compare plate.', true); return null; }
    setSelection([], 'pick');
    var cmpNow = compare;
    pushStep(function () { return compare === cmpNow && !!cmpNow.split && !!compareJoin(); });
    compareFrame();
    syncCompare();
    say('Stack split on the Compare plate: ' + compare.split.cols.length + ' layers (interface and transition), ours in the back row (orange), the reference in front (blue), bottom layer at the left, wrapping to the next band after 6. Overlay, Measure and the nudges work as before; a stop beside the slider shows one layer alone. The button again joins them.');
    return pieces;
  }
  function compareJoin() {
    if (!compareLive() || !compare.split) return null;
    if (plateName !== 'cmp') showPlate('cmp');
    var sp = compare.split;
    splitDrop();
    sp.hidden.forEach(function (nm) { HIDDEN.delete(nm); });
    compare.split = null;
    if (sizePlates()) placePlates();
    pieceRefresh();
    syncZRangeUI();
    compareFrame();
    syncCompare();
    say('Stack joined: the pair is as it was.');
    return true;
  }
  /** After the pair changed (Overlay, Side by side, a nudge, Colours): the layers follow it. */
  function splitFollow() { if (compare && compare.split) splitBuild(); }

  /** A small "Copied" bubble on the button that was pressed, gone after a moment. */
  function bubble(btn, msg, bad) {
    if (!btn || !btn.parentNode) return;
    var old = btn.parentNode.querySelector('.ms-bubble'); if (old) old.remove();
    var b = document.createElement('span'); b.className = 'ms-bubble' + (bad ? ' bad' : ''); b.textContent = msg; b.setAttribute('role', 'status');
    btn.parentNode.style.position = btn.parentNode.style.position || 'relative';
    b.style.left = (btn.offsetLeft + btn.offsetWidth / 2) + 'px';
    btn.parentNode.appendChild(b);
    setTimeout(function () { if (b.parentNode) b.remove(); }, 1600);
  }

  function compareCopy() {
    if (!compare || !compare.report) return false;
    var txt = JSON.stringify(compare.report), btn = $('ms-compare-diff-copy');
    var done = function () { bubble(btn, 'Copied'); say('The measurement is on the clipboard (' + (txt.length / 1024).toFixed(0) + ' kB of JSON).'); };
    var fail = function () { bubble(btn, 'Not copied', true); say('The clipboard is not available here.', true); };
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(txt).then(done, function () { legacyCopy(txt) ? done() : fail(); }); return true; } } catch (err) { /* below */ }
    if (legacyCopy(txt)) { done(); return true; }
    fail();
    return false;
  }

  /** The old way (a hidden textarea and execCommand), for a page the clipboard API refuses. */
  function legacyCopy(txt) {
    try {
      var ta = document.createElement('textarea'); ta.value = txt; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand && document.execCommand('copy'); ta.remove(); return !!ok;
    } catch (err) { return false; }
  }

  /** The Compare plate emptied: the compare is gone and its plate with it; plate 1 is active. */
  function compareClear() {
    var picking = !!cmpPick;
    comparePickCancel(true);
    if (!compareLive()) { if (picking) { syncCompare(); say('Compare pieces: cancelled.'); } return null; }
    compare = null;
    clearSteps('cmp');
    var onCmp = plateName === 'cmp';
    if (onCmp) { emptyPlate('cmp'); showPlate('lens'); }
    else emptyPlate('cmp');
    placePlates();
    if (onCmp && view) { frame(); followClip(); }                // plates 1 and 2 side by side again, as before the compare
    syncCompare();
    say('Compare cleared - plates 1 and 2 are as they were.');
    return true;
  }

  /** Every plate empty, plate 1 active. */
  function reset() {
    compare = null;
    cmpPick = null;
    cancelPull();
    if (view && plateName !== 'lens') showPlate('lens', { quiet: true });
    PLATES.slice().reverse().forEach(emptyPlate);
    plateSide = BED_GRID;
    clearHover();
    if (view) { applyClip(); applyDisplay(); ensurePlates(); }
    syncZRangeUI();
    syncTakeBand();
    buildLegend();
    syncHeader();
    syncExportRow();
    syncRenderRow();
    syncBackButton();
    info('No file open.');
    syncPlate();
    docListeners.forEach(function (fn) {
      try { fn(null); } catch (err) { console.error('[g-scope] document listener', err); }
    });
  }

  function openPicker() {
    var input = $('ms-input');
    if (!input) { say('Microscope is missing its file input', true); return; }
    input.value = '';
    input.click();
  }

  function onPicked(ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onerror = function () { say('Could not read ' + file.name, true); };
    reader.onload = function (e) {
      openPanel();
      load(file.name, e.target.result).then(function (d) {
        if (!d) return;
        say('Microscope: ' + file.name + ' open');
      });
    };
    reader.readAsArrayBuffer(file);
  }

  var wiredWindow = false;

  function bind(id, ev, fn) {
    var el = $(id);
    if (el && el.dataset.wired !== '1') {
      el.dataset.wired = '1';
      el.addEventListener(ev, fn);
    }
  }

  // ===========================================================================
  // Shell: the card, and the two that open
  //
  // The card (docs/GSCOPE.md item 12) is always up; the ▾ menu and Export are
  // the two that open - one at a time, each from its own button; Escape, CLOSE
  // or its button again shuts it, a press outside the ▾ menu shuts that one,
  // and a choice in it does too. The engine still shows and hides the rows by
  // id, as it always did - the only things added are that a button whose rows
  // are all hidden is disabled (nothing to open), a card whose button is
  // disabled shuts, and the Export card's groups follow the rows they hold.
  // The card's height is published as --ms-card-bottom, so the left wall's
  // readouts (and the support pop) stay under it whichever side it shows.
  // ===========================================================================

  // [button, card, the rows the engine shows for it - null: always available]
  var SHELL_CARDS = [
    ['ms-btn-import-more', 'ms-import-menu', null],
    ['ms-nav-export', 'ms-card-export', ['ms-export-row', 'ms-export-solid-row', 'ms-slice-export-row', 'ms-take-export-row', 'ms-plate-export-row', 'ms-file-export-row', 'ms-sel-export-row']]
  ];
  var shellOpen = null;      // the card id that is open, or null

  function rowShown(id) {
    var el = $(id);
    return !!el && el.style.display !== 'none';
  }

  function shellCardSet(card, on) {
    var el = $(card);
    if (el) el.classList.toggle('is-open', on);
    // a shut card must not take the keyboard with it: it goes back to the
    // button that opened it (or, that one off, the panel - Escape is the panel's)
    var ae = document.activeElement, panel = $('microscope');
    if (!on && el && ae && el.contains(ae)) {
      var opener = null;
      SHELL_CARDS.forEach(function (c) { if (c[1] === card) opener = $(c[0]); });
      if (opener && !opener.disabled && opener.focus) opener.focus();
      else if (panel && panel.focus) panel.focus();
    }
    // the ▾ menu opened: the keyboard is on its item
    if (on && card === 'ms-import-menu') { var item = $('ms-btn-plate'); if (item && item.focus) item.focus(); }
    SHELL_CARDS.forEach(function (c) {
      if (c[1] !== card) return;
      var btn = $(c[0]);
      if (!btn) return;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-expanded', String(on));
    });
  }

  /** Shut the open card. True if there was one (Escape's cue to stop there). */
  function shellCardClose() {
    if (!shellOpen) return false;
    shellCardSet(shellOpen, false);
    shellOpen = null;
    return true;
  }

  /** Open a card, shutting the one that was open; its own button again shuts it. */
  function shellCardToggle(card) {
    var was = shellOpen;
    shellCardClose();
    if (was !== card) {
      shellCardSet(card, true); shellOpen = card;
      pushStep(function () { if (shellOpen !== card) return false; shellCardClose(); return true; });
    }
  }

  function syncShell() {
    SHELL_CARDS.forEach(function (c) {
      var btn = $(c[0]);
      if (!btn || !c[2]) return;
      var avail = c[2].some(rowShown);
      setDisabled(btn, !avail);
      if (!avail && shellOpen === c[1]) shellCardClose();
    });
    // A labelled group of rows shows while any of its rows does.
    var groups = document.querySelectorAll('#ms-card-export .ms-xgroup');
    Array.prototype.forEach.call(groups, function (g) {
      var any = Array.prototype.some.call(g.children, function (k) {
        return !k.classList.contains('ms-section-title') && k.style.display !== 'none';
      });
      g.style.display = any ? '' : 'none';
    });
  }

  function wireShell() {
    SHELL_CARDS.forEach(function (c) {
      bind(c[0], 'click', function () { shellCardToggle(c[1]); });
    });
    // a press anywhere but the ▾ menu (or its button) shuts the menu, and so
    // does the keyboard leaving it for anywhere else
    var panel = $('microscope');
    if (panel && panel.dataset.menuWired !== '1') {
      panel.dataset.menuWired = '1';
      var outside = function (t) {
        var m = $('ms-import-menu'), b = $('ms-btn-import-more');
        return !((m && m.contains(t)) || (b && b.contains(t)));
      };
      panel.addEventListener('pointerdown', function (ev) {
        if (shellOpen === 'ms-import-menu' && outside(ev.target)) shellCardClose();
      }, true);
      var menu = $('ms-import-menu');
      if (menu) menu.addEventListener('focusout', function (ev) {
        if (shellOpen === 'ms-import-menu' && ev.relatedTarget && outside(ev.relatedTarget)) shellCardClose();
      });
    }
    watchCard();
    if (typeof MutationObserver === 'undefined') { syncShell(); return; }
    var watch = new MutationObserver(syncShell);
    var seen = {};
    SHELL_CARDS.forEach(function (c) {
      (c[2] || []).forEach(function (id) {
        var el = $(id);
        if (el && !seen[id]) { seen[id] = 1; watch.observe(el, { attributes: true, attributeFilter: ['style'] }); }
      });
    });
    syncShell();
  }

  /** The card's bottom edge, from the top of the panel, as --ms-card-bottom (the left wall stays under it). */
  var watchCardPut = null;
  function watchCard() {
    var card = $('ms-main-card'), panel = $('microscope');
    if (!card || !panel || card.dataset.watched === '1') return;
    card.dataset.watched = '1';
    var pv = $('ms-preview-card');
    var put = function () {
      var c = pv && !pv.hidden && pv.offsetParent ? pv : card;       // preview mode: its own card (2026-12-17)
      var cr = c.getBoundingClientRect(), pr = panel.getBoundingClientRect();
      if (!cr.height) return;                                // the panel is shut
      var v = Math.round(cr.bottom - pr.top) + 'px';
      if (panel.style.getPropertyValue('--ms-card-bottom') === v) return;
      // next frame: Watch's log (preview mode) is sized off this, and a resize inside this observer's callback is a
      // ResizeObserver loop the browser reports as an error
      var raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (f) { f(); };
      raf(function () { panel.style.setProperty('--ms-card-bottom', v); });
    };
    watchCardPut = put;
    if (typeof ResizeObserver !== 'undefined') { new ResizeObserver(put).observe(card); if (pv) new ResizeObserver(put).observe(pv); }
    put();
  }

  function mount() {
    // X-ray's pattern: one rail button, a toggle, and it acts on what is
    // ALREADY on the plate rather than sending you off to fetch something
    // first. The file picker is what an empty plate falls back to, not the
    // front door. After an Import the next open shows the file again - IMPORT's
    // ▾ Read plate is how you go back to the plate from one.
    bind('btn-microscope', 'click', function () {
      if (isOpen()) { close(); return; }
      setPreviewMode(false);                       // the rail button is the full tools
      // The plates a close kept, as they were left (plate 1 read again when it is the main plate's read)
      if (resumeKept()) return;
      // Nothing kept: the imported file if one is loaded, else the plate read again.
      if (importedDoc && reopenImport()) return;
      if (openPlate()) return;
      openPanel();
      normalView();
      if (!lensDoc()) openPicker();
    });
    bind('ms-btn-take-clear', 'click', function () { clearPlates(); });
    bind('ms-pv-export', 'click', previewExport);
    bind('ms-pv-back', 'click', previewBack);
    bind('ms-pv-tools', 'click', previewTools);
    bind('ms-to-preview', 'click', function () { if (!onCardSlice()) return; leditSetPicking(false); setPreviewMode(true); if (view && doc) frame(); });
    bind('ms-settings-toggle', 'click', function () { settingsShut = !settingsShut; syncSettings(); });
    bind('ms-settings-full', 'click', function () { setSettingsFull(!settingsFull); });
    bind('ms-btn-frame', 'click', function () { if (buildWorld()) frame(); });
    bind('ms-btn-take-export-plate', 'click', exportTakeToPlate);
    bind('ms-btn-take-export-stl', 'click', exportTakeAsSTL);
    bind('ms-input', 'change', onPicked);
    bind('ms-btn-open', 'click', function () { shellCardClose(); openPicker(); });
    bind('ms-btn-plate', 'click', function () {
      shellCardClose();                                       // a choice shuts the ▾ menu
      if (!openPlate()) say('Nothing on the plate to look at - import a file instead', true);
    });
    bind('ms-close', 'click', close);
    bind('ms-btn-back-producer', 'click', backToProducer);
    // REGION: a toggle - armed, a click places a capture box; again, the click is the piece's
    bind('ms-mode-select', 'click', function () { setMode(mode === 'select' ? 'piece' : 'select'); });
    var zcard = $('ms-zr-card');
    if (zcard && zcard.dataset.wired !== '1') {
      zcard.dataset.wired = '1';
      zcard.addEventListener('click', rangeCardClick);
      zcard.addEventListener('pointerdown', rangeCardPress);
      zcard.addEventListener('pointerenter', function () { if (!pull) drawHover(rangeTarget()); });
      zcard.addEventListener('pointerleave', clearHover);
    }
    bind('ms-btn-clear', 'click', function () {
      if (isolated && selectionSource === 'box') unIsolate();
      removeAllBalls();
      selectionSource = 'box';
      computeSelectionInfo();
      syncExportRow();
    });
    bind('ms-btn-isolate', 'click', function () { isolateBoxes(); });
    bind('ms-btn-step-back', 'click', function () { stepBack(); });
    bind('ms-measure-toggle', 'click', function () { setMeasureOpen(!measureOpen); });
    bind('ms-xedit-toggle', 'click', function () { xeSetOpen(!xe.open); });
    ['set', 'reverse', 'delete', 'first', 'earlier', 'later', 'last', 'nudge'].forEach(function (op) { bind('ms-xedit-' + op, 'click', function () { xeDo(op); }); });
    bind('ms-xedit-none', 'click', function () { xe.sel = []; xeSync(); });
    bind('ms-xedit-apply', 'click', function () { xeApply(); });
    bind('ms-xedit-undo', 'click', function () { xeUndo(); });
    bind('ms-xedit-revert', 'click', function () { xeRevert(); });
    bind('ms-xedit-download', 'click', xeDownload);
    stBind();
    /* the levels inside the slider's top layer: from every level, down starts at the top one and up at the bottom one */
    bind('ms-lv-prev', 'click', function () { var n = subLevels(zr ? zr.hi : 0).length; subSet(subOn() ? sub.k - 1 : n - 1); });
    bind('ms-lv-next', 'click', function () { subSet(subOn() ? sub.k + 1 : 0); });
    bind('ms-lv-only', 'click', function () { subSet(subOn() ? sub.k : 0, 'only'); });
    bind('ms-lv-upto', 'click', function () { subSet(subOn() ? sub.k : 0, 'upto'); });
    bind('ms-lv-all', 'click', function () { subSet(null); });
    bind('ms-ledit-toggle', 'click', function () { leditOpen = !leditOpen; syncLayerEdit(); });
    bind('ms-ledit-range', 'click', function () { leditTop = false; syncLayerEdit(); });
    bind('ms-ledit-top', 'click', function () { leditTop = true; syncLayerEdit(); });
    ['ms-ledit-fill', 'ms-ledit-angle'].forEach(function (id) { bind(id, 'change', syncLayerEdit); });
    bind('ms-ledit-pick', 'click', function () { leditSetPicking(leditPicking === 'start' ? false : 'start'); });
    bind('ms-ledit-unpick', 'click', function () { leditStart = null; leditSetPicking(false); });
    bind('ms-ledit-wave-pick', 'click', function () { leditSetPicking(leditPicking === 'wave' ? false : 'wave'); });
    bind('ms-ledit-wave-unpick', 'click', function () { leditWave = null; leditSetPicking(false); });
    ['ms-ledit-density', 'ms-ledit-angle-custom', 'ms-ledit-speed'].forEach(function (id) { bind(id, 'input', syncLayerEdit); });
    bind('ms-ledit-apply', 'click', leditApply);
    bind('ms-ledit-clear', 'click', function () { var P = leditCard(); if (!P) return; P.setLayerEdits([]); leditReslice('Cleared. '); });
    bind('ms-measure-layers-toggle', 'click', function () { setMeasureLayers(!measureLayersOpen); });
    bind('ms-measure-copy', 'click', function () { copyMeasure(); });
    bind('ms-play-run', 'click', function () { playRunSet(!playRunning); });
    bind('ms-play-prev', 'click', function () { playRunSet(false); playStep(-1); });
    bind('ms-play-next', 'click', function () { playRunSet(false); playStep(1); });
    bind('ms-play-scrub', 'input', function () {
      playRunSet(false);
      var v = Number($('ms-play-scrub').value) / 100;
      if (playSpan !== 'layer') printSeek(v); else playSeekTime(v);
    });
    bind('ms-play-show', 'click', function () { setShowLook(!showLook); });
    bind('ms-play-clear', 'click', function () { setClearance(!clearOn); });
    bind('ms-clear-next', 'click', function () { clearNext(); });
    bind('ms-zr-clear', 'click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null, k = b && clearOf();
      var q = k && k.state === 'done' ? clearTimes(k).filter(function (p) { return p.zi === +b.dataset.zi; })[0] : null;
      if (q) clearGo(q);
    });
    syncLooks();
    bind('ms-play-height', 'click', function () { setHeightGraph(!heightOn); });
    var hcv = $('ms-height-cv');
    if (hcv && hcv.dataset.wired !== '1') {
      hcv.dataset.wired = '1';
      hcv.addEventListener('pointermove', function (e) {
        var r = hcv.getBoundingClientRect(), H = heightKept;
        heightHover = H && H.tr ? Math.max(0, Math.min(1, (e.clientX - r.left - 5) / Math.max(1, r.width - 10))) * H.tr.total : null; drawHeight();
      });
      hcv.addEventListener('pointerleave', function () { heightHover = null; drawHeight(); });
    }
    bind('ms-play-follow', 'click', function () { setFollow(!followOn); });
    bind('ms-play-wide', 'click', function () { setFollow(true, 'wide'); });
    bind('ms-play-close', 'click', function () { setFollow(true, 'close'); });
    bind('ms-play-span', 'change', function () { setPlaySpan($('ms-play-span').value); });
    wireShell();
    bind('ms-btn-back', 'click', unIsolate);                  // WHOLE PART: back out of any isolate
    bind('ms-btn-show-all', 'click', checkAll);
    bind('ms-btn-take-band', 'click', function () { takeBand(); });
    bind('ms-compare-toggle', 'click', function () {
      var b = $('ms-compare-body'), t = $('ms-compare-toggle');
      if (!b) return;
      b.hidden = !b.hidden;
      if (t) t.setAttribute('aria-expanded', b.hidden ? 'false' : 'true');
    });
    bind('ms-compare-start', 'click', function () { compareStart(); });
    bind('ms-compare-plates', 'click', function () { compareStartPlates(); });
    bind('ms-compare-pieces', 'click', function () { compareStartPieces(); });
    bind('ms-compare-lasso', 'click', function () { compareStartLasso(); });
    bind('ms-compare-diff', 'click', function () { compareDiff(); });
    bind('ms-compare-diff-copy', 'click', function () { compareCopy(); });
    bind('ms-compare-diff-fold', 'click', function () { compareFold(); });
    bind('ms-compare-stacks', 'click', function () { compareSplit(); });
    bind('ms-gap', 'click', function () { setGap(!gapOn); });
    bind('ms-compare-overlay', 'click', function () { compareOverlay(); });
    bind('ms-compare-side', 'click', function () { compareSideBySide(); });
    bind('ms-compare-restore', 'click', function () { compareClear(); });
    bind('ms-compare-tint', 'click', function () { compareTint(); });
    [['nx-', -1, 0, 0], ['nx+', 1, 0, 0], ['ny-', 0, -1, 0], ['ny+', 0, 1, 0], ['nz-', 0, 0, -1], ['nz+', 0, 0, 1]].forEach(function (k) {
      bind('ms-compare-' + k[0], 'click', function () {
        var st = $('ms-compare-step'), step = st ? parseFloat(st.value) : 0.1;
        if (!(step > 0)) step = 0.1;
        compareNudge(k[1] * step, k[2] * step, k[3] * step);
      });
    });
    wireZRange();
    bind('ms-btn-export-plate', 'click', exportToPlate);
    bind('ms-btn-export-stl', 'click', exportAsSTL);
    bind('ms-btn-file-gcode3mf', 'click', xeDownload);
    bind('ms-btn-export-solid-plate', 'click', exportSolidToPlate);
    bind('ms-btn-export-solid-stl', 'click', exportSolidAsSTL);
    bind('ms-render-toolpath', 'click', function () { setRenderMode('toolpath'); });
    bind('ms-render-solid', 'click', function () { setRenderMode('solid'); });
    bind('ms-render-width', 'click', function () { setTrueWidth(!trueWidth); });
    if (!wiredWindow && window && window.addEventListener) {
      wiredWindow = true;
      window.addEventListener('resize', resize);
    }
    var panel = $('microscope');
    if (panel && panel.dataset.wired !== '1') {
      panel.dataset.wired = '1';
      panel.addEventListener('keydown', function (ev) {
        // Escape, one step at a time: an open ▾ menu or Export card shuts; then
        // what is isolated is whole again; then the last box placed (not
        // isolated) goes; then REGION disarms; with none of those, Escape
        // closes G-scope, as before.
        if (ev.key === 'Escape') {
          if (!shellCardClose() && !gapEscape() && !unIsolate() && !removeLastBox() && !disarmRegion()) close();
          ev.preventDefault();
          return;
        }
        // Left / Right step a picked line (the API's pickLine / stepLine) -
        // unless a text field or the slider has the keys.
        var t = ev.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || (t.getAttribute && t.getAttribute('role') === 'slider'))) return;
        if (doc && doc.kind === 'toolpath' && (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') &&
            selectionSource === 'line') {
          stepLine(ev.key === 'ArrowRight' ? 1 : -1);
          ev.preventDefault();
        }
      });
    }
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
    else mount();
  }

  /**
   * opts.plate (1 to 6): the main view's bed a Preview came from - its slice lands on G-scope's plate of that number,
   * the other plates kept as they are (a Preview from bed 2 no longer takes bed 1's off plate 1). Without it, the
   * active plate, as ever.
   */
  function toBedPlate(opts) {
    var target = opts && opts.plate != null ? bedPlate(opts.plate) : null;
    if (!target || !view || target === plateName) return;
    cancelPull();
    if (cmpPick) comparePickCancel(true);
    showPlate(target);
  }

  /**
   * A file handed over by the app's own Import (app-core.js handleFiles):
   * into G-scope, and NOT onto the plate. A slice is something you look
   * through; what leaves the view does so through Export, by choice.
   */
  function openFile(filename, arrayBuffer, opts) {
    setPreviewMode(!!(opts && opts.preview));      // the Print card's Preview: preview mode; any other way in: the full tools
    if (opts && opts.preview) cardSliceName = filename;
    openPanel();
    toBedPlate(opts);
    return load(filename, arrayBuffer).then(function (d) {
      if (d) say('G-scope: ' + filename + ' open - nothing was added to the plate');
      return d;
    });
  }

  return {
    mount: mount,
    open: openPanel,
    openFile: openFile,
    /** Preview mode (2026-12-17): on with the Print card's Preview, off with every other way in. */
    setPreviewMode: setPreviewMode,
    previewMode: function () { return previewMode; },
    /** What the file on the active plate was sliced with, as G-scope's Print settings shows it, or null. */
    setSettingsFull: setSettingsFull,
    printSettings: function () { var m = settingsModel(doc); return m ? JSON.parse(JSON.stringify(m)) : null; },
    /** A slice the app made (the plate's one slice, for the Slice switch): opened as a file is, but not the IMPORTED file - it is the plate's. */
    openSlice: function (filename, arrayBuffer, opts) {
      cardSliceName = filename; setPreviewMode(!!(opts && opts.preview)); openPanel(); toBedPlate(opts);
      return loadFile(filename, arrayBuffer).then(function (d) { if (leditPending) leditLanded(); else syncLayerEdit(); xeSync(); return d; });
    },
    layerEdit: function () { return { open: leditOpen, top: leditTop, busy: leditBusy, draft: leditDraft(), onCardSlice: onCardSlice(), picking: !!leditPicking, pickingWhat: leditPicking || null, startAt: leditStart && leditStart.slice(), mark: !!(leditMark && leditMark.parent), waveFrom: leditWave && leditWave.slice(), waveMark: !!(leditWaveMark && leditWaveMark.parent) }; },
    /** Where the file's point (x, y) on the slider's top layer is on screen: [clientX, clientY], or null. */
    layerEditScreen: function (x, y) {
      if (!view || !doc || doc.kind !== 'toolpath' || !zr) return null;
      var r = view.renderer.domElement.getBoundingClientRect(), q = new THREE.Vector3(x - doc.cx, zAt(zr.hi), -(y - doc.cy)).project(view.camera);
      return [r.left + (q.x + 1) / 2 * r.width, r.top + (1 - q.y) / 2 * r.height];
    },
    /** Line edit (docs/GSCOPE-EDIT.md): its state; open it (resolves once the file's lines are read); the top layer's lines; where a
     *  line's start / middle / end is on screen; pick; the box's buttons; apply, undo, revert. For the checks and the console. */
    lineEdit: function () { return { open: xe.open, ready: !!(xe.doc === doc && xe.runs), busy: xe.busy, lines: xe.runs ? xe.runs.length : 0, picked: xe.sel.slice(), pending: JSON.parse(JSON.stringify(xe.pending)), rounds: xe.history.length, drawn: xe.group ? xe.group.children.length : 0 }; },
    setLineEditOpen: xeSetOpen,
    lineEditLines: function () {
      if (!xe.runs || !zr || xe.doc !== doc) return [];
      return (xe.byZi[zr.hi] || []).map(function (r) { var sh = xeShape(r), ord = xeOrder(r); return { id: r.id, feature: r.feature, len: r.len, e: r.e, f: r.f, fan: r.fan, pts: sh.pts, deleted: sh.deleted, laid: ord.indexOf(r.id) + 1, of: ord.length }; });
    },
    lineEditScreen: function (id, where) {
      var r = xe.byId && xe.byId[id];
      if (!r || !view || !zr) return null;
      var pts = xeShape(r).pts, p = where === 'start' ? pts[0] : where === 'end' ? pts[pts.length - 1] : null;
      if (!p) { /* the middle of the stretch that is furthest from its two dots: where a press takes the line, not a dot */
        var a = pts[0], b = pts[pts.length - 1], far = -1;
        for (var k = 1; k < pts.length; k++) {
          var m = [(pts[k][0] + pts[k - 1][0]) / 2, (pts[k][1] + pts[k - 1][1]) / 2], d = Math.min(Math.hypot(m[0] - a[0], m[1] - a[1]), Math.hypot(m[0] - b[0], m[1] - b[1]));
          if (d > far) { far = d; p = m; }
        }
        if (!p) p = a;
      }
      return xeScreen(p[0], p[1]);
    },
    lineEditPick: function (ids) { xe.sel = (ids || []).filter(function (id) { return xe.byId && xe.byId[id]; }); xeSync(); return xe.sel.slice(); },
    lineEditDo: xeDo,
    lineEditApply: xeApply, lineEditUndo: xeUndo, lineEditRevert: xeRevert,
    lineEditText: function () { return xe.text; },
    setLayerEditOpen: function (on) { leditOpen = !!on; syncLayerEdit(); return leditOpen; },
    /** The levels inside the slider's top layer (tests): what they are, which are shown, and showing one. */
    subLevels: function () { var lv = doc && zr ? subLevels(zr.hi) : []; return { levels: lv.map(function (l) { return { z: l.z, n: l.n, feature: l.feature }; }), on: subOn(), k: subOn() ? sub.k : null, mode: subOn() ? sub.mode : null, shown: doc && doc.kind === 'toolpath' && zr ? layerDrawn(zr.hi).length : 0 }; },
    setSubLevel: function (k, mode) { subSet(k, mode); },
    /** The stack editor (tests): its state, arming it, and opening it on the line at a screen point. */
    stackEdit: function () { var d = st.open ? stDraft() : null; return { armed: st.armed, open: st.open, feature: st.feature, layer: st.zi + 1, range: st.open ? stRange() : null, draft: d && d.e, any: !!(d && d.any), dirty: st.dirty, busy: leditBusy || st.waveBusy, wave: st.open && !!stWave(), waveTab: st.waveTab, waveDirty: st.waveDirty }; },
    setStackEditArmed: function (on) { stArm(on); return st.armed; },
    isSliced: function (arrayBuffer) {
      return threeMFHasToolpath(arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer));
    },
    close: close,
    isOpen: isOpen,
    /** Both plates empty, and an imported file forgotten too: the next open reads the plate. */
    reset: function () { importedDoc = null; keptPlate = null; reset(); },
    load: load,
    openPlate: openPlate,
    openObjects: openObjects,
    openToolpathResult: openToolpathResult,
    /** The G-code OBJECT_IDs the selection is made of; and a re-read of which Export rows show (a slice from the plate says so after it opens). */
    selectedObjectIds: selectedObjectIds,
    refreshExport: function () { syncExportRow(); syncShell(); syncCard(); },   /* ...and the switch: a plate's slice has Normal (the plate) */
    plateObjects: plateObjects,
    openPicker: openPicker,
    setMode: function (m) { setMode(m); },
    /** What the outline under the pointer stands for: { source, count, label } or null. */
    hoverInfo: function () {
      if (!hoverTgt) return null;
      var o = { source: hoverTgt.source, count: hoverTgt.items.length, label: hoverTgt.label };
      if (hoverTgt.stand) o.stand = hoverTgt.stand;     // 'box': the piece's box stood in for its surface
      return o;
    },
    isIsolated: function () { return isolated; },
    pressTargetAt: function (x, y) { var t = pressTarget({ clientX: x, clientY: y }); return t ? { source: t.source, count: t.items.length, selected: !!t.selected, obj: t.seg ? t.seg.obj : null } : null; },
    mode: function () { return mode; },
    addBoxAt: function (gx, gy, gz, r, h, ry, a) {
      // A capture box placed by G-code coordinates rather than by a click, so a
      // check can drive the same selection a drag produces. `ry` makes the
      // footprint a rectangle, as the corner handle does; `r` is then X.
      // `a` turns it (radians, CCW from G-code X); 'auto' squares it to the
      // piece beside it, as a click-drop does; omitted, square to the plate.
      if (!doc || !buildWorld()) return null;
      var p = toThree(gx - doc.cx, gy - doc.cy, gz);
      var ang = a === 'auto' ? pieceAngleNear(gx, gy) : (a || 0);
      var b = addBall(p, r != null ? r : defaultR, h != null ? h : defaultH, ry, ang);
      selectionSource = 'box';
      computeSelectionInfo();
      return b;
    },
    clearBoxes: function () {
      removeAllBalls();
      selectionSource = 'box';
      computeSelectionInfo();
    },
    boxes: function () { return gcodeBoxes(); },
    /** The card's side, as the switch shows it: 'normal' (a mesh, pieces, nothing) or 'slice' (a toolpath). */
    cardSide: function () { return cardSide(); },
    /** COMPARE (docs/GSCOPE.md item 13): what is isolated on each plate, side by side on plate 2, overlaid, nudged, and plate 2 restored. */
    compareStart: compareStart,
    compareStartPlates: compareStartPlates,
    compareStartPieces: compareStartPieces,
    compareStartLasso: compareStartLasso,
    comparePickCancel: comparePickCancel,
    comparePicking: function () { return cmpPick ? cmpPick.step : null; },
    compareOverlay: compareOverlay,
    compareSideBySide: compareSideBySide,
    compareNudge: compareNudge,
    compareFrame: compareFrame,
    /** The Compare plate's filament, side by side, as the head box shows it: { a, b: { name, tot, by }, band, names } (filament mm), or null. */
    compareFilament: function () { var r = compareFilament(); return r ? JSON.parse(JSON.stringify(r)) : null; },
    compareTint: compareTint,
    compareClear: compareClear,
    compareDiff: compareDiff,
    compareFold: compareFold,
    compareSplit: function () { return compareSplit(); },
    compareReport: function () { return compareLive() ? compare.report || null : null; },
    compareRestore: compareClear,
    compareState: function () {
      return compareLive() ? { a: compare.a.name, b: compare.b.name, overlaid: compare.overlaid, tinted: compare.tinted, dx: compare.dx, dy: compare.dy, dz: compare.dz } : null;
    },
    /** Each capture box's three dots, where they are drawn on screen (client px): [{ move, resizeH, resizeXY }]. */
    boxDots: function () {
      if (!view) return [];
      var r = view.renderer.domElement.getBoundingClientRect(), p = new THREE.Vector3();
      return balls.map(function (b) {
        var o = {};
        DOT_KINDS.forEach(function (k) {
          b[k[0]].getWorldPosition(p);
          var q = p.clone().project(view.camera);
          o[k[1]] = [r.left + (q.x + 1) / 2 * r.width, r.top + (1 - q.y) / 2 * r.height];
        });
        return o;
      });
    },
    setLegendCollapsed: function (on) { setLegendCollapsed(on); },
    selectLayer: selectLayer,
    selection: function () { return currentSelection.slice(); },
    selectionSource: function () { return selectionSource; },
    geometry: microscopeGeometry,
    // --- G-scope: the selection seam and the view filters ---
    selectionRegion: selectionRegion,
    onSelection: function (fn) {
      if (typeof fn === 'function') selectionListeners.push(fn);
      return function () { selectionListeners = selectionListeners.filter(function (f) { return f !== fn; }); };
    },
    setSelectionMoves: function (moveIndices) {
      // Select by parsed-move index - the other half of the seam, for a
      // producer that knows moves and not the view's segment wrappers.
      if (!doc || doc.kind !== 'toolpath') return [];
      var want = new Set(moveIndices || []);
      removeAllBalls();
      setSelection(doc.segments.filter(function (s) { return want.has(s.mv.index); }), 'line');
      return currentSelection;
    },
    soloGroup: soloGroup,
    soloGroups: soloGroups,
    /** Check all (the View card's #ms-btn-show-all): every Features box checked. */
    checkAll: checkAll,
    showAll: checkAll,
    /** One Features box, checked or not - what a click on it does. */
    setFeatureDisplay: function (name, on) { setFeatureDisplay(name, !!on); },
    /** The Moves row, checked or not; is it. */
    setMovesDisplay: function (on) { setMovesDisplay(!!on); },
    movesShown: function () { return !MOVES_OFF; },
    clearFromView: clearFromView,
    cleared: function () { return Array.from(CLEARED); },
    selectVisible: selectVisible,
    shownCount: function () {
      if (!doc) return 0;
      return doc.kind === 'toolpath' ? shownSegments().length : shownObjects().length;
    },
    pickLineAt: pickLineAt,
    /** The gap ruler: on / off, a line picked by its move number, the numbers it reads. */
    gapMode: function (on) { setGap(on == null ? !gapOn : !!on); return gapOn; },
    gapPickMove: function (moveIndex) {
      if (!view || !doc || doc.kind !== 'toolpath') return null;
      var seg = doc.segments.find(function (s) { return s.mv.index === moveIndex; });
      if (!seg) return null;
      var found = null;
      Object.keys(view.overviewMeshes).forEach(function (k) {
        var m = view.overviewMeshes[k], at = m.userData.segs ? m.userData.segs.indexOf(seg) : -1;
        if (at >= 0) found = { object: m, index: at * 2, seg: seg };
      });
      if (!found) return null;
      gapAdd(found);
      return gapReport();
    },
    gapReport: gapReport,
    gapState: function () { return { on: gapOn, picks: gapPicks.length, moves: gapPicks.map(function (pk) { return pk.mv ? pk.mv.index : pk.seg.mv.index; }) }; },
    gapPickBead: function (pieceName, bead) {
      if (!view) return null;
      var m = view.overviewMeshes[pieceName];
      if (!m || !m.userData.object || !gapAddBead(m, bead)) return null;
      return gapReport();
    },
    gapMath: segSegPlan,
    pickLine: function (moveIndex, additive) {
      if (!doc || doc.kind !== 'toolpath') return null;
      var seg = doc.segments.find(function (s) { return s.mv.index === moveIndex; });
      if (seg) pickLine(seg, !!additive);
      return seg || null;
    },
    stepLine: stepLine,
    setZRange: setZRange,
    setZHead: setZHead,
    /** The part-way top handle: null on a whole layer. `lines` is the part layer's segments drawn, `head` the nozzle group. */
    /** Is a nozzle marker / trail (the slider's or Play's) in the scene now? */
    headShown: function () { return !!scrubHead || !!playGroup; },
    scrubState: function () {
      var t = scrubTop();
      if (!t) return null;
      var lines = 0;
      [view.overviewGroup, view.detailGroup].forEach(function (g) {
        g.children.forEach(function (c) { if (c.userData.scrub && !c.userData.bead) lines += c.geometry.attributes.position.count / 2; });
      });
      return { layer: zr.hi, part: zr.part, t: zr.t, moves: t.list.length, shown: t.cut, lines: lines, head: !!scrubHead || !!playGroup, shownMoves: shownSegments().length };
    },
    setZRangeMm: function (zLo, zHi) { return setZRange(stepAtZ(zLo), stepAtZ(zHi)); },
    zRange: zRange,
    flushView: function () {
      if (viewPending) { viewPending = false; var fullNow = viewFull; viewFull = false; if (fullNow) viewChanged(); else viewScrub(); }
      if (highlightPending) { highlightPending = false; refreshHighlight(); }
    },
    takeBand: takeBand,
    stepBack: stepBack, pushStep: pushStep, clearSteps: clearSteps, stepCount: function () { return (stepStacks[plateName] || []).length; },
    setPlayOpen: setPlayOpen, playSeek: playSeek, playSeekTime: playSeekTime, playStep: playStep, playRun: playRunSet,
    playState: function () {
      var tl = playMoves.length ? playTimeline(playMoves) : null, kinds = {};
      if (tl) tl.items.forEach(function (it) { kinds[it.kind] = (kinds[it.kind] || 0) + 1; });
      // the nozzle and trail are the scrub's (scrubHead), drawn while the bar is short of the layer's end; `open` is the bar shown
      // the nozzle's doing is read off the timeline at the bar's time, not off the drawing (which follows on the next frame)
      var head = scrubHead || playGroup, bar = $('ms-mv'), at = tl && playT < tl.T - 1e-9 ? tlItemAt(tl, playT) : -1;
      return { open: !!(bar && !bar.hidden), pos: playPos, n: playMoves.length, t: playT, T: tl ? tl.T : 0, kinds: kinds, nozzle: at >= 0 ? tl.items[at].kind : null,
        running: playRunning, drawn: !!head, children: head ? head.children.length : 0,
        span: playSpan, printT: playSpan !== 'layer' ? printNow() : null, printTotal: playSpan !== 'layer' && printTimes() ? spanTotal() : null,
        sel: playSpan === 'range' ? spanBounds() : null };
    },
    setPlaySpan: setPlaySpan, printSeek: printSeek,
    /** The clearance check: on / off; how it stands - the summary line, the printer, its hits (without their sections), the one the bar is at. */
    setClearance: setClearance, clearNext: clearNext,
    clearState: function () {
      var k = clearOn && doc ? clearKept.get(doc) : null, here = clearHere();
      var bare = function (h) { return { part: h.part, over: h.over, kind: h.kind, line: h.line, zi: h.zi, stop: h.stop, at: h.at, on: h.on }; };
      return { on: clearOn, state: k ? k.state : null, printer: k && k.env ? k.env.name : null, summary: k ? $('ms-clear-sum').textContent : null, hits: k ? k.hits.map(bare) : [], here: here ? bare(here.h) : null };
    },
    /** The height graph: open / shut; what it shows - Z and time now, the cap line's Z, the furthest the nozzle comes down here (layers). */
    setHeightGraph: setHeightGraph,
    heightState: function () { drawHeight(); return { on: heightOn, shown: heightKept && heightKept.shown || null }; },
    /** Follow: the camera keeps to the nozzle, from 'wide' or 'close'; where it is and where the nozzle stands in the frame (-1 to 1 each way). */
    setFollow: setFollow,
    followState: function () {
      var p = view && followPoint(), q = null;
      if (p) { view.camera.updateMatrixWorld(); q = p.clone().project(view.camera); }
      return { on: followOn, at: followAt, screen: q ? [q.x, q.y] : null, dist: p ? view.camera.position.distanceTo(p) : null,
        up: p ? Math.asin((view.camera.position.y - p.y) / view.camera.position.distanceTo(p)) * 180 / Math.PI : null };
    },
    /** The show look: on / off, and what it draws - lines laid (tan), lines in the strand being laid (cyan), the nozzle's place in the file's mm. */
    setShowLook: setShowLook,
    showState: function () {
      var k = showLook ? showKept : null, h = scrubHead;
      return { on: showLook, laid: k ? k.laid : 0, strand: k ? k.strand : 0, beads: k ? k.list.length : 0, groups: k ? k.geo.groups.map(function (g) { return [g.start, g.count, g.materialIndex]; }) : [],
        nozzle: h && h.userData.at ? h.userData.at : null, shape: nozzleKept ? nozzleKept.shape : null };
    },
    measureReport: measureReport, setMeasureOpen: setMeasureOpen, setMeasureLayers: setMeasureLayers, copyMeasure: copyMeasure,
    bandReason: function () { return bandReason(); },
    exportLabel: function () { return doc && currentSelection.length ? exportLabel() : null; },
    exportToPlate: exportToPlate,
    exportAsSTL: exportAsSTL,
    exportSolidToPlate: exportSolidToPlate,
    exportSolidAsSTL: exportSolidAsSTL,
    solidOfSelection: solidOfSelection,
    fusedGeometry: fusedGeometry,
    setRenderMode: setRenderMode,
    renderMode: function () { return renderMode; },
    trueWidth: function () { return trueWidth; },
    setTrueWidth: setTrueWidth,
    shownSolid: function () { return view && view.solidBuilt ? view.solidBuilt : null; },
    isolate: function () { return isolate(); },
    back: back,
    normalView: normalView,
    layerCount: layerCount,
    hidden: function () { return doc && doc.kind === 'toolpath' ? Array.from(FEATURE_OFF) : (HIDDEN ? Array.from(HIDDEN) : []); },
    groups: function () { return doc ? Object.keys(doc.groups) : []; },
    getDoc: function () { return doc; },
    _view: function () { return view; },                 /* checks (gscope:filament): the view's meshes */
    _describeLine: function (s) { return describeLine(s); },
    shownPieces: function () { return doc && doc.kind === 'mesh' ? shownObjects().map(function (o) { return o.name; }) : []; },
    // --- the two plates (docs/GSCOPE.md) ---
    plate: function () { return plateName; },
    /** The plates standing, left to right ('lens', 'take', 'p3' ... 'p6', 'cmp'). */
    livePlates: livePlates,
    /** G-scope's plate for the main view's bed n (1 to 6). */
    bedPlate: bedPlate,
    plateTitle: plateTitle,
    showPlate: showPlate,
    activatePlate: activatePlate,
    plateOffset: function (n) { return plateOffset(n); },
    plateSide: function () { return plateSide; },
    imported: function () { return importedDoc ? importedDoc.name : null; },
    frame: function () { if (buildWorld()) frame(); },
    onPlate: function (fn) { if (typeof fn === 'function') plateListeners.push(fn); },
    lensDoc: lensDoc,
    plateDoc: plateDoc,
    takeDoc: function () { return plateDoc('take'); },
    takePieces: takePieces,
    plateState: plateState,
    clearPlates: clearPlates,
    pullSpec: pullSpec,
    exportTakeToPlate: exportTakeToPlate,
    exportTakeAsSTL: exportTakeAsSTL,
    // --- for layers drawn over the view (app-gscope-support.js) ---
    addClickHook: function (fn) { if (typeof fn === 'function') clickHooks.push(fn); },
    onDocument: function (fn) { if (typeof fn === 'function') docListeners.push(fn); },
    /** A point in the file's Z-up millimetres, in view space. */
    toView: function (x, y, z) { return doc ? toThree(x - doc.cx, y - doc.cy, z) : null; },
    /** Select mesh-document objects by name, through the one seam. */
    selectObjects: function (names, source) {
      if (!doc || doc.kind !== 'mesh') return [];
      var want = new Set(names || []);
      removeAllBalls();
      setSelection(doc.objects.filter(function (o) { return want.has(o.name); }), source || 'pick');
      return currentSelection;
    },
    /** Click a piece the way the 3D view does: its moves (toolpath) or the object (mesh) selected by a 'pick'. n: which piece, in file order. */
    pickPiece: function (n) {
      if (!doc) return [];
      removeAllBalls();
      if (doc.kind === 'toolpath') {
        var ids = [];
        doc.segments.forEach(function (sg) { if (ids.indexOf(sg.obj) < 0) ids.push(sg.obj); });
        var id = ids[Math.min(n || 0, ids.length - 1)];
        setSelection(doc.segments.filter(function (sg) { return sg.obj === id; }), 'pick');
      } else {
        setSelection([doc.objects[Math.min(n || 0, doc.objects.length - 1)]], 'pick');
      }
      isolate();                                  // a click on a piece isolates it, as clickTarget does
      return currentSelection;
    },
    /** A click on line `segId` of the active slice, taken as the 3D view takes one (piece mode, no REGION), without the
     *  ray: the same piece (pieceOfSeg), selected as a 'pick' - a Compare Pieces pick hears it as it hears a click. */
    pickSegment: function (segId) {
      if (!doc || doc.kind !== 'toolpath' || isolated || mode === 'select') return [];
      var sg = doc.segments[segId];
      if (!sg || !segShown(sg)) return [];
      removeAllBalls();
      setSelection(pieceOfSeg(sg), 'pick');
      return currentSelection.length;
    },
    getView: function () { return view; },
    /** Switch a control off without dropping the keyboard (app-gscope-slice.js's switch uses it). */
    setDisabled: setDisabled
  };
})();

if (typeof window !== 'undefined') window.NSO_MICROSCOPE = NSO_MICROSCOPE;
