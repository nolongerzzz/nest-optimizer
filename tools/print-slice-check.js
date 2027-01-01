#!/usr/bin/env node
/*
 * print:slice - the Slice card's non-UI logic (app-print.js): the plate's
 * pieces -> the engine's input -> the planner -> a .gcode.3mf.
 *
 *   node tools/print-slice-check.js
 *
 * The card (left bar, SLICE) is driven in a browser by the audit driver session,
 * not here. This holds what it stands on:
 *
 *   - the plate's printer profile (A1 mini; the P1S plate takes the P1S - the owner's mouse1 project; A1 / X1C none)
 *   - the viewport's plate (centred on 0,0) put on the printer's bed, and
 *     round-tripped against the plate the planner gate slices
 *   - a plate with supports through build(): the FEATURE lines carry Support,
 *     Support interface and Support transition, and the file passes the same
 *     packager checks print:planner holds the planner to
 *   - what the card shows (layers, time, grams) is the planner's own figures
 *   - a plate the planner refuses comes back with the planner's words
 *   - the markup and the load order: Slice, G-scope, Check & repair in that order
 *     in the left bar, G-scope's button untouched, and no G-scope file loads the
 *     planner or the packager or reads this card's file
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('./print-planner/lib.js');
const { ROOT } = L;
const PRINT = require(path.join(ROOT, 'app-print.js'));
const PL = require(path.join(ROOT, 'nso-print-planner.js'));
const G3 = require(path.join(ROOT, 'nso-gcode3mf-write.js'));
const Lines = require(path.join(ROOT, 'nso-gcode-lines.js'));

let pass = 0, fail = 0;
function check(label, ok, detail) {
  if (ok) pass++; else fail++;
  console.log('  ' + (ok ? 'ok    ' : 'FAIL  ') + label + (detail !== undefined && (!ok || process.env.VERBOSE) ? '\n          ' + detail : ''));
}
function section(t) { console.log('\n== ' + t); }
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SUPPORT_FEATURES = ['Support', 'Support interface', 'Support transition'];

/** A fixture plate (bed coordinates, as the planner gate builds it) as the plate hands it to the card:
 *  Z-up millimetres about the plate's centre, a support carrying its host. */
function asViewportPieces(objs, bed, shift) {
  return objs.map((o, i) => {
    const soup = new Float32Array(o.soup.length);
    for (let k = 0; k < soup.length; k += 3) {
      soup[k] = o.soup[k] - bed.x / 2 + (shift || 0);
      soup[k + 1] = o.soup[k + 1] - bed.y / 2;
      soup[k + 2] = o.soup[k + 2];
    }
    const support = o.role === 'support';
    return { name: o.name, soup, sourceId: i + 1, support, hostSourceId: support ? 1 : undefined, nonSolid: false };
  });
}

async function main() {
  const tpl = await L.a1Template();
  const a1 = L.printer('a1mini-0.4');

  // ===========================================================================
  section('1. The plate\'s printer profile');
  // ===========================================================================
  const pa = PRINT.profileFor('a1mini'), pp = PRINT.profileFor('p1s');
  check('the A1 mini plate has the A1 mini 0.4 profile, the P1S plate the P1S 0.4 one (the owner\'s mouse1 project)',
    pa && pa.id === 'a1mini-0.4' && pp && pp.id === 'p1s-0.4' && /bambu-templates\/p1s-0\.4\/project_test\.3mf$/.test(pp.template), JSON.stringify([pa, pp]));
  check('a plate with no profile (A1 / X1C - an A1 is not sent P1S G-code -, Prusa, Ender, Custom, nothing) has none, and the prototype chain is not one',
    ['a1', 'prusa', 'ender', 'custom', '', null, undefined, 'toString', 'constructor'].every(id => PRINT.profileFor(id) === null));
  check('every profile points at files that exist: the frozen blocks and the template',
    Object.values(PRINT.PROFILES).every(p => fs.existsSync(path.join(ROOT, p.frozen)) && fs.existsSync(path.join(ROOT, p.template))));
  check('...and the frozen blocks are for the printer the profile names (model id N1 / C12)',
    JSON.parse(read(pa.frozen)).id === pa.id && JSON.parse(read(pp.frozen)).id === pp.id &&
      JSON.parse(read(pa.frozen)).modelId === 'N1' && JSON.parse(read(pp.frozen)).modelId === 'C12');
  for (const p of Object.values(PRINT.PROFILES)) {
    const cfg = await PRINT.readTemplate(new Uint8Array(fs.readFileSync(path.join(ROOT, p.template))));
    check(p.short + ': the template\'s project settings read out of the file the page fetches (printer_model "' + cfg.printer_model + '", nozzle ' + cfg.nozzle_diameter + ')',
      cfg.printer_model === JSON.parse(read(p.frozen)).printer && String(cfg.nozzle_diameter).includes('0.4'), JSON.stringify([cfg.printer_model, cfg.nozzle_diameter]));
  }
  check('...and the A1 mini\'s is exactly the one the planner gate uses', JSON.stringify(await PRINT.readTemplate(new Uint8Array(fs.readFileSync(path.join(ROOT, pa.template))))) === JSON.stringify(tpl));

  // ===========================================================================
  section('2. The plate -> the engine\'s input');
  // ===========================================================================
  const plate = await L.plateA(tpl, { sparseWallRuns: true });    // the coupon and its NSO supports, A1 mini - its grid run wall to wall, as every NSO print's (app-print.js slicerOptions)
  const pieces = asViewportPieces(plate.objs, a1.bed);
  const objs = PRINT.pieceObjects(pieces, a1.bed);
  check('every piece becomes an engine object, in order and by name', objs.length === plate.objs.length && objs.every((o, i) => o.name === plate.objs[i].name),
    objs.map(o => o.name).join(', '));
  check('the viewport\'s centre is the bed\'s: the plate the planner gate slices comes back, to the float',
    objs.every((o, i) => o.soup.length === plate.objs[i].soup.length && o.soup.every((v, k) => Math.abs(v - plate.objs[i].soup[k]) < 2e-3)),
    'first object off by ' + Math.max(...Array.from(objs[0].soup, (v, k) => Math.abs(v - plate.objs[0].soup[k]))));
  const sup = objs.filter(o => o.role === 'support');
  check('a support is typed as a support, with its host (the engine types its paths; nothing is retyped here), the part as a part',
    sup.length === plate.objs.length - 1 && sup.every(o => o.hostKey === objs[0].key) && objs[0].role === 'part' && objs[0].hostKey === undefined,
    objs.map(o => o.role + ':' + o.key + '>' + o.hostKey).join(' '));
  check('the pieces\' own arrays are not touched (the card keeps them to name the file and to see a changed plate)',
    pieces.every((p, i) => p.soup !== objs[i].soup) && pieces[0].soup[0] === plate.objs[0].soup[0] - a1.bed.x / 2);
  const ns = PRINT.pieceObjects([Object.assign({}, pieces[0], { nonSolid: true })], a1.bed)[0];
  check('a piece flagged non-solid is sliced with its open edges open (gapCloseMm 0), as G-scope\'s Slice does', ns.gapCloseMm === 0 && objs[0].gapCloseMm === undefined);
  check('the file is named after the one piece and the printer', PRINT.fileName(pieces, pa) === plate.objs[0].name.replace(/[\/\\?%*:|"<>]/g, '') + ' - A1 mini.gcode.3mf',
    PRINT.fileName(pieces, pa));
  check('...and after the count when there are several pieces; supports are not counted; the extension and bad characters go',
    PRINT.fileName([{ name: 'a.stl' }, { name: 'b' }, { name: 's', support: true }], pp) === '2 pieces - P1S.gcode.3mf' &&
      PRINT.fileName([{ name: 'my: "part".STL' }], pp) === 'my part - P1S.gcode.3mf', PRINT.fileName([{ name: 'my: "part".STL' }], pp));
  check('...a piece out of a 3MF is named after the file, not the object inside it; pieces of one file share its name, of two files are counted',
    PRINT.fileName([{ name: 'Ingenious+Leelo-Habbi.stl', file: 'String_test.3mf' }], pa) === 'String_test - A1 mini.gcode.3mf' &&
      PRINT.fileName([{ name: 'a', file: 'kit.3mf' }, { name: 'b', file: 'kit.3mf' }, { name: 's', support: true }], pa) === 'kit - A1 mini.gcode.3mf' &&
      PRINT.fileName([{ name: 'cone.stl' }, { name: 'cone.stl' }], pa) === 'cone - A1 mini.gcode.3mf' &&
      PRINT.fileName([{ name: 'a', file: 'kit.3mf' }, { name: 'b.stl' }], pa) === '2 pieces - A1 mini.gcode.3mf' &&
      PRINT.fileName([{ name: 'x', file: 'tower - A1 mini.gcode.3mf' }], pp) === 'tower - A1 mini - P1S.gcode.3mf');
  check('...a name typed for Save as keeps its ending, or gets it back, and loses what a file name cannot hold',
    PRINT.gcodeName('  cones  210 ') === 'cones 210.gcode.3mf' && PRINT.gcodeName('a/b:c.gcode.3mf') === 'abc.gcode.3mf' && PRINT.gcodeName('x.3mf') === 'x.gcode.3mf' &&
      PRINT.gcodeName('') === '' && PRINT.gcodeName(null) === '' && PRINT.gcodeName('.gcode.3mf') === '');
  check('seconds read as a person reads them', PRINT.fmtTime(30) === '30 s' && PRINT.fmtTime(125) === '2 min' && PRINT.fmtTime(3725) === '1 h 02 min' && PRINT.fmtTime(7200) === '2 h 00 min');

  // ===========================================================================
  // a sheet of three interface layers (the card's Dense) is told to the slicer, as G-scope's Slice tells it
  const dense = PRINT.pieceObjects(pieces.map(p => p.support ? Object.assign({}, p, { interfaceLayers: 3 }) : p), a1.bed);
  check('a support piece\'s interfaceLayers rides on its engine object; a part\'s does not',
    dense.filter(o => o.role === 'support').every(o => o.interfaceLayers === 3) && dense.filter(o => o.role !== 'support').every(o => o.interfaceLayers === undefined));
  {
    const SLm = require(path.join(ROOT, 'nso_slicer.js')), realRun = SLm.run, seen = [];
    const opts = [];
    SLm.run = function (ob, o) { seen.push(o.supportInterfaceLayers); opts.push(o); return realRun.apply(this, arguments); };
    let dOut = null, pOut = null;
    try {
      dOut = await PRINT.build(dense.slice(0, 2), { config: tpl, printer: a1 }, {});
      pOut = await PRINT.build(objs.slice(0, 2), { config: tpl, printer: a1 }, {});
    } finally { SLm.run = realRun; }
    check('build() gives the slicer supportInterfaceLayers 3 for a Dense sheet, and leaves the default alone otherwise', seen.length === 2 && seen[0] === 3 && seen[1] == null, String(seen));
    /* a Dense support prints with the profile's own support settings (the owner's P1S, 2x supp_ref: the reference's interface spacing 0.1,
       3 top layers and 20 / 45 angles welded five heads of six; the profile's 0.5 and 3.6 released clean): nothing written over them */
    const o0 = opts[0] || {};
    check('...a Dense support slices at the profile\'s interface spacing (0.5) with the card\'s 3.6 angles, and the file carries no override of them',
      o0.supportInterfaceSpacingMm === 0.5 && o0.supportAngleDeg === 0 && o0.bridgeAngleDeg === 0 && o0.supportInterfaceAngle === 'studio36' &&
      dOut && dOut.ok && ['support_interface_spacing', 'support_interface_top_layers', 'support_angle', 'bridge_angle'].every(k => dOut.changed.indexOf(k) < 0),
      JSON.stringify([o0.supportInterfaceSpacingMm, o0.supportAngleDeg, o0.bridgeAngleDeg, o0.supportInterfaceAngle, dOut && dOut.changed]));
  }

  section('3. A plate with supports through build(): the file');
  // ===========================================================================
  const stages = [];
  const out = await PRINT.build(objs, { config: tpl, printer: a1 }, { onStage: (s, info) => stages.push(s + ':' + JSON.stringify(info)) });
  check('the plate is sliced, planned and packed', out.ok && out.bytes && out.bytes.length > 1e5, out.reason);
  if (!out.ok) { console.log('\nFAILED  ' + (fail + 1)); process.exit(1); }
  check('the card is told the stages, in order: slicing ' + objs.length + ' objects, then writing the layers',
    stages.length === 2 && stages[0] === 'slicing:{"objects":' + objs.length + '}' && /^writing:\{"layers":\d+\}$/.test(stages[1]), stages.join(' | '));

  const zip = L.R.openZip(out.bytes);
  const gcode = L.text(await zip.read('Metadata/plate_1.gcode'));
  // the layers' body: the start and end blocks are Studio's own (FEATURE: Custom), not a path of the plate
  const body = gcode.slice(gcode.indexOf('; CHANGE_LAYER'), gcode.indexOf('; MACHINE_END_GCODE_START')).split('\n');
  const featureLines = [...new Set(body.filter(l => /^; FEATURE: /.test(l)).map(l => l.slice(11)))].filter(f => f !== 'Custom');
  check('the FEATURE lines include Support, Support interface and Support transition: ' + featureLines.join(', '),
    SUPPORT_FEATURES.every(f => featureLines.includes(f)));
  check('...and build() reports the same features', JSON.stringify([...out.features].sort()) === JSON.stringify(featureLines.slice().sort()), out.features.join(', '));
  check('...the supports are the support objects\' paths, never an Overhang wall, and the part has none of the three',
    (() => {
      const by = {}; let cur = null;
      body.forEach(l => { let m; if ((m = /^; OBJECT_ID: (\d+)$/.exec(l))) cur = m[1]; else if ((m = /^; FEATURE: (.*)$/.exec(l))) (by[cur] = by[cur] || new Set()).add(m[1]); });
      const ids = Object.keys(by);
      const partId = ids.find(id => !by[id].has('Support') && !by[id].has('Support interface') && !by[id].has('Support transition'));
      const supIds = ids.filter(id => id !== partId);
      return ids.length === objs.length && partId === ids[0] && supIds.length === objs.length - 1 &&
        supIds.every(id => [...by[id]].every(f => SUPPORT_FEATURES.includes(f)));
    })());

  // ---- the packager's checks (the ones print:planner holds the planner to)
  const names = zip.names();
  const ref = await L.bambuSlice('fixtures/supports/top_clip_x2_supports.gcode.3mf');
  check('the .gcode.3mf has the reference\'s parts, in its order',
    JSON.stringify(names.filter(n => !/^Auxiliaries/.test(n))) === JSON.stringify(ref.zip.names().filter(n => !/^Auxiliaries/.test(n))), names.join(', '));
  check('plate_1.gcode.md5 is the G-code\'s MD5',
    crypto.createHash('md5').update(Buffer.from(gcode)).digest('hex').toUpperCase() === L.text(await zip.read('Metadata/plate_1.gcode.md5')).trim());
  const back = await G3.read(out.bytes);
  check('the packager reads its own file back', !!back);
  const si = L.text(await zip.read('Metadata/slice_info.config'));
  check('slice_info: the printer (N1), the plan\'s prediction (' + Math.round(out.stats.seconds) + ' s) and every object by its label',
    /key="printer_model_id" value="N1"/.test(si) && new RegExp('key="prediction" value="' + Math.round(out.stats.seconds) + '"').test(si) &&
      [...gcode.matchAll(/^; model label id: (.*)$/gm)].every(m => m[1].split(',').every(id => si.includes('identify_id="' + id + '"'))));
  const ps = JSON.parse(L.text(await zip.read('Metadata/project_settings.config')));
  check('project_settings.config is the template\'s, its own filament\'s cooling kept (Generic PLA @BBL A1M slows a layer under 8 s; NSO\'s default, Bambu PLA Basic\'s, is 6)',
    ps.printer_model === 'Bambu Lab A1 mini' && JSON.stringify(ps.slow_down_layer_time) === '["8"]' && JSON.stringify(ps.fan_max_speed) === '["80"]', JSON.stringify([ps.slow_down_layer_time, ps.fan_max_speed]));
  /* ONE FILAMENT, ONE SLOT (the owner, 2026-12-02: "it brings Glow and Basic with it to Studio" - the A1 mini template's second slot) */
  check('...one filament, one slot, as Studio\'s own one-filament slices: the filament keys once, the flush tables and the changed-keys list cut to it, the machine limits\' pair kept',
    ps.filament_settings_id.length === 1 && ps.filament_colour.length === 1 && ps.nozzle_temperature.length === 1 && ps.flush_volumes_matrix.length === 1 &&
    ps.flush_volumes_vector.length === 2 && ps.different_settings_to_system.length === 3 && ps.machine_max_speed_x.length === 2,
    JSON.stringify([ps.filament_settings_id, ps.flush_volumes_vector, ps.different_settings_to_system.length, ps.machine_max_speed_x]));
  {
    /* the profile's own filament cools as its printer's template says (docs/PRINT-SETTINGS-AUDIT.md, 1): on the P1S, Bambu PLA Basic
       runs the fan at 100 % all print and slows a layer only under 4 s - Studio's own P1S slice holds M106 S255 */
    const ca = PRINT.profileCooling(tpl), cp = PRINT.profileCooling(await PRINT.readTemplate(new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures/bambu-templates/p1s-0.4/project_test.3mf')))));
    const p1 = await PRINT.readTemplate(new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures/bambu-templates/p1s-0.4/project_test.3mf'))));
    const zeroed = Object.assign({}, tpl, { initial_layer_infill_line_width: '0' });
    check('the first layer\'s fill is laid at the first layer\'s width when the profile has no key for it (the A1 mini\'s, from Studio 02.08: 0.50, as Studio\'s own slice of it lays it); a key that is there and 0 is still the line width',
      tpl.initial_layer_infill_line_width === undefined && PL.engineOptions(tpl).over.firstLayerInfillWidthMm === 0.5 && PL.engineOptions(p1).over.firstLayerInfillWidthMm === 0.5 && PL.engineOptions(zeroed).over.firstLayerInfillWidthMm === 0.42,
      [PL.engineOptions(tpl).over.firstLayerInfillWidthMm, PL.engineOptions(p1).over.firstLayerInfillWidthMm, PL.engineOptions(zeroed).over.firstLayerInfillWidthMm].join(' '));
    const pick = c => [c.fan_min_speed, c.fan_max_speed, c.fan_cooling_layer_time, c.slow_down_layer_time, c.slow_down_min_speed, c.overhang_fan_speed, c.cooling_slowdown_logic].join(' ');
    check('the profile\'s own PLA cools as its printer\'s template says: A1 mini 60-80 % by 80 s, slow under 8 s; P1S 100 % always, slow under 4 s',
      pick(ca) === '60 80 80 8 20 100 uniform_cooling' && pick(cp) === '100 100 100 4 20 100 uniform_cooling' && Object.keys(ca).length === 14, pick(ca) + ' | ' + pick(cp));
  }
  const imp = await Lines.readSlicedGcode3MF(out.bytes, { name: 'plate.gcode.3mf' });
  const direct = Lines.parseGcode(gcode);
  check('G-scope\'s import reads it (what Preview in G-scope opens): ' + imp.parsed.moves.length + ' moves in ' + imp.parsed.features.length + ' features, nothing assumed',
    imp.parsed.moves.length === direct.moves.length && imp.parsed.moves.length > 20000 && !imp.parsed.meta.assumed);
  const seen = new Set(imp.parsed.features.map(g => g.name));
  check('...and its features include the three support names, so Preview shows supports as supports', SUPPORT_FEATURES.every(f => seen.has(f)), [...seen].join(', '));

  // ---- the same file as the planner gate's own pipeline makes
  const ref3 = await PL.toGcode3mf(plate.res, { config: tpl, printer: a1, cooling: PRINT.profileCooling(tpl) });   // the card hands the planner the template's own filament's cooling
  /* the gate's plate is sliced at the engine's own support numbers (first layer solid, 0.18 under the part); the card starts at the profile's
     (90 %, 0.2 - docs/PRINT-CARD.md "Starting values"), so it is asked for the engine's two to be the same slice */
  const outEng = await PRINT.build(objs, { config: tpl, printer: a1 }, { settings: Object.assign(PRINT.settingsFromConfig(tpl), { supDensity: 100, supTopZ: 0.18, timelapse: true }) });
  const gEng = outEng.ok ? L.text(await L.R.openZip(outEng.bytes).read('Metadata/plate_1.gcode')) : '';
  const lessKeys = t => t.split('\n').filter(l => !/^; (raft_first_layer_density|support_top_z_distance) = /.test(l)).join('\n');
  check('the card\'s file, at the engine\'s own two support numbers, is the planner gate\'s: the same G-code (but the two keys it records), from the plate as the card reads it',
    outEng.ok && lessKeys(gEng) === lessKeys(ref3.plan.gcode), outEng.ok ? gEng.length + ' / ' + ref3.plan.gcode.length : outEng.reason);
  check('...and at the profile\'s own (what the rows start at) only the supports differ: the same layers, the part\'s walls untouched',
    out.stats.layers === ref3.plan.stats.layers && out.objects === ref3.plan.labels.length);
  check('what the card shows is the planner\'s: ' + PRINT.describe(outEng) + ' - layers ' + ref3.plan.stats.layers + ', ' + Math.round(ref3.plan.stats.seconds.total) + ' s, ' + ref3.plan.stats.grams.toFixed(2) + ' g',
    outEng.stats.layers === ref3.plan.stats.layers && outEng.stats.seconds === ref3.plan.stats.seconds.total && outEng.stats.grams === ref3.plan.stats.grams &&
      outEng.objects === ref3.plan.labels.length);
  check('...the readout line has layers, time and grams', /^\d+ layers - .+ - \d+\.\d g filament$/.test(PRINT.describe(out)), PRINT.describe(out));

  // ===========================================================================
  section('3b. The card\'s Slice settings: the profile\'s values, and a changed one in every reader of the file');
  // ===========================================================================
  {
    const base = PRINT.settingsFromConfig(tpl);
    check('the settings start at the A1 mini template\'s values: 0.4 nozzle, 0.2 mm layers, 2 walls, 15 % grid, support below 30°, auto brim, no raft (0.1 contact)',
      JSON.stringify(base) === JSON.stringify({ nozzle: 0.4, quality: '0.20mm Standard @BBL A1M', layer: 0.2, walls: 2, density: 15, pattern: 'grid', surface: 'zigzag', angle: 30, brim: 'auto', raft: 0, raftGap: 0.1, ifaceAngle: 'studio36', interfaceRule: null,
        filament: 'profile', nozzleTemp: null, firstTemp: null, bedTemp: null, maxFlow: null, tempStep: 0, tempBand: 10,
        bridgeSpeed: null, bridgeFlow: null, hangSpeed: null, bridgeFirst: null, flowRatio: null, retractLen: null, retractSpeed: null, retractBefore: null, zHop: null, bridgeTemp: null, bridgeTempFrom: null, coolWait: null, coolPillar: null, pauseAt: [], braceEvery: 0, flowTest: null, supExactGap: false, ifaceWait: 0, speedPct: 100, speedRamp: null, pa: null, fanMax: null, firstFan: null, fanOff: null, fanTest: null, paTest: null, retractTest: null, outerSpeedTest: null, innerSpeedTest: null, firstFlow: null, topFlow: null, nozzleMat: null, plateType: 'Textured PEI Plate',   /* the filament's own; calibration off; the template's nozzle */
        /* Bambu's Advanced support rows start at the template's own values (docs/PRINT-CARD.md "Starting values"): first layer 90 %, top Z 0.2, every bridge held */
        supDensity: 90, supExpand: -1, supWalls: -1, supTopZ: 0.2, supBottomZ: 0.2, supBase: 'default', supBaseSpacing: 2.5, supAngle: 0, supIfacePattern: 'default', supIfaceSpacing: 0.5,
        supExpansion: 0, supXy: 0.35, supZOverXy: false, supFirstGap: 0.2, supBridge: 0, supIndep: true, studioSupports: false,
        /* the wall generator: the template's classic, and Studio's Arachne defaults (docs/SLICER.md "Arachne") */
        wallGen: 'classic', wallAngle: 10, wallFilter: 25, wallTransLen: 100, wallDist: 1, minWall: 85, minFeature: 25,
        /* the shells: the template's 5 top (1 mm) and 3 bottom */
        topLayers: 5, topThick: 1, botLayers: 3, botThick: 0, vase: false, colour1: null, extraFil: [], project: null,
        /* Studio's Strength and Line width rows (2026-11-24): the top in monotonic lines, the bottom monotonic, the solid infill rectilinear, both
           surfaces 100 %, paint 5 down and 3 up; the lines 0.42, the first layer 0.5, the inner wall and the sparse infill 0.45 */
        topSurf: 'monotonicline', topDens: 100, topPen: 5, botSurf: 'monotonic', botDens: 100, botPen: 3, solidSurf: 'zigzag',
        lwDefault: 0.42, lwFirst: 0.5, lwFirstInfill: 0.5, lwOuter: 0.42, lwInner: 0.45, lwTop: 0.42, lwSparse: 0.45, lwSolid: 0.42, lwSupport: 0.42,
        /* the Seam rows (2026-12-02): aligned, 15 % gap, no scarf (smart, 155°, 10 steps, inner walls, the filament's), wipe 80 % role-based;
           the speed smoothing on at 80 */
        seamPos: 'aligned', seamAway: false, waveOverhangs: false, waveBridges: false, waveSpeed: 4, waveSpacing: 0.35, waveFlow: 0.15, waveFan: 100, waveTemp: 0, waveFloorLayers: 2, waveFloorSpeed: 0, waveFloorWallSpeed: 0, waveFloorFan: -1, waveFloorFillFirst: false, waveOutline: true, waveFloorPattern: 'profile', waveFloorPatterns: '', waveFloorPatternSize: 4, stepLevels: 0, stepAt: 0, stepSpeed: 20, stepProbe: 0, solidEvery: 0, solidRun: 3, waveEase: 3, waveEaseSpeed: 30, waveEaseTo: 0, waveFloorWalls: -1, waveFloorAlong: false, waveOneSide: true, waveSpeedStep: 0, waveSpeedEvery: 5, waveTurnLen: 0, waveTurnSpeed: 2, waveCoast: 0, waveAccel: 300, waveTie: false, waveLinks: false, timelapse: false, partFan: -1, efComp: 0, zOffset: 0, shrink: 100, fuzzy: 'none', fuzzyThick: 0.3, fuzzyDist: 0.8, fuzzyFirst: false, fuzzyNoise: 'classic', fuzzyScale: 1, fuzzyOctaves: 4, fuzzyPersist: 0.5, waveCap: false, waveCapDepth: 0, waveCapSpeed: 0, waveBuildUp: false, waveBuildStep: 2, waveBuildBack: 0.6, waveBuildLead: 0, waveWalls: 0, wavePostSolid: false, waveWallSpeed: 0, waveFloorLeads: '', waveBuildLayers: 0, waveBuildTopLines: true, waveReturnRetract: 0, waveBridgePattern: 'straight', waveInfillSpokes: false, waveInfillTeeth: false, waveInfillLeaf: false, waveInfillAll: false, waveBuildPhase: 0, waveFloorGrid: 0, waveFloorRibs: 100, waveFloorOuter: 45, waveFloorDash: 0, waveFloorGap: 0, npOn: false, npAngle: 12, npHeight: 5, npCount: 0, npSpeed: 60, ironType: 'no ironing', ironPattern: 'zig-zag', smallPerimSpeed: 50, smallPerimR: 0, ironFlow: 10, ironSpacing: 0.15, ironInset: 0.21, ironSpeed: 30, ironAngle: -1, ironAngleFixed: false, seamHeadroom: 10, seamGap: 15, scarfSmart: true, scarfAngle: 155, scarfEntire: false, scarfSteps: 10, scarfInner: true,
        scarfOverride: false, scarfType: 'none', scarfStart: 10, scarfGap: 0, scarfLength: 10, wipeSpeed: 80, wipeRole: true, outerSpeed: 200, innerSpeed: 300, smoothOn: true, smoothCoef: 80 }), JSON.stringify(base));
    /* the seam rows write Studio's own keys, and only the ones moved */
    const sov = PRINT.configOverlay(tpl, Object.assign({}, base, { scarfOverride: true, scarfType: 'external', scarfLength: 12.5, seamPos: 'back', smoothOn: false }));
    check('the Seam rows write Studio\'s keys when moved: override 1, seam_slope_type external, length 12.5, seam_position back, smoothing 0',
      JSON.stringify(sov) === JSON.stringify({ seam_position: 'back', override_filament_scarf_seam_setting: '1', seam_slope_type: 'external', seam_slope_min_length: '12.5', smooth_speed_discontinuity_area: '0' }), JSON.stringify(sov));
    const rov = PRINT.configOverlay(tpl, Object.assign({}, base, { raft: 10 }));
    check('a raft of 10 on the card is the file\'s raft_layers = 10, and nothing else changes', JSON.stringify(rov) === JSON.stringify({ raft_layers: '10' }), JSON.stringify(rov));
    check('...which are the card\'s markup defaults too (shown before the template is fetched)', JSON.stringify(PRINT.SETTINGS_DEFAULT) === JSON.stringify(base));
    check('an untouched card changes nothing in the template', Object.keys(PRINT.configOverlay(tpl, base)).length === 0 && PRINT.withOverlay(tpl, {}) === tpl);
    /* NSO'S BASELINE: the template as the app fetches it carries NSO's own 0.33 support gap (the owner's PLA and PETG tests), listed as a
       process change; a template with its own number keeps it */
    {
      const nb = PRINT.nsoBaseline(tpl), nbs = PRINT.settingsFromConfig(nb), own = PRINT.nsoBaseline(PRINT.withOverlay(tpl, { support_top_z_distance: '0.25' }));
      check('NSO\'s baseline: the fetched template\'s support gap is 0.33 (Bambu\'s 0.2), listed among the process\'s changes; the card starts there and an untouched card changes nothing more; a template\'s own 0.25 stays',
        String(nb.support_top_z_distance) === '0.33' && nbs.supTopZ === 0.33 && Object.keys(PRINT.configOverlay(nb, nbs)).length === 0 &&
          String(nb.different_settings_to_system[0]).split(';').includes('support_top_z_distance') && String(own.support_top_z_distance) === '0.25',
        JSON.stringify([nb.support_top_z_distance, nbs.supTopZ, nb.different_settings_to_system && nb.different_settings_to_system[0], own.support_top_z_distance]));
      const nbP = PRINT.nsoBaseline(await L.p1sTemplate());
      check('...and on the P1S, Bambu PLA Basic\'s max flow is 30 (Bambu\'s 21; the owner\'s flow bars held to 36), a filament change of its own; the A1 mini\'s PLA keeps its own',
        String(nbP.filament_max_volumetric_speed[0]) === '30' && PRINT.filamentBase(nbP, 'profile').maxFlow === 30 && String(nbP.different_settings_to_system[1]).split(';').includes('filament_max_volumetric_speed') &&
          String([].concat(nb.filament_max_volumetric_speed)[0]) === String([].concat(tpl.filament_max_volumetric_speed)[0]),
        JSON.stringify([nbP.filament_max_volumetric_speed, nb.filament_max_volumetric_speed]));
      const fine = PRINT.qualityOverlay(nb, '0.4', '0.08mm Extra Fine @BBL A1M'), fineRaw = PRINT.qualityOverlay(tpl, '0.4', '0.08mm Extra Fine @BBL A1M');
      check('...and it stays over a fine preset\'s own gap (0.08 Extra Fine: Bambu\'s 0.08 on the stock template, NSO\'s 0.33 kept)',
        fine.support_top_z_distance === undefined && fineRaw.support_top_z_distance === '0.08' && fine.layer_height === '0.08', JSON.stringify([fine.support_top_z_distance, fineRaw.support_top_z_distance, fine.layer_height]));
    }
    let threw = '';
    try { PRINT.configOverlay(tpl, Object.assign({}, base, { nozzle: 1.0 })); } catch (e) { threw = e.message; }
    check('a nozzle the printer has no profile for is refused (a 1.0 on the A1 mini; its 0.2 / 0.6 / 0.8 are Bambu\'s presets, section 5f)', /no 1 mm nozzle profile/.test(threw), threw);
    const cl = PRINT.cleanSettings({ layer: '9', walls: '0', density: '150', pattern: 'no-such-pattern', angle: '0', brim: 'x', interfaceRule: 'column' });
    check('each row is clamped to what it takes, and an unknown pattern / brim is the default', cl.layer === 0.3 && cl.walls === 0 && cl.density === 100 && cl.pattern === 'grid' && cl.angle === 1 && cl.brim === 'auto' && cl.interfaceRule === 'column', JSON.stringify(cl));
    {
      /* THE WALL GENERATOR (Quality): Arachne and its six levers, by Studio's own keys - the percentages of the nozzle as Studio writes them */
      const wov = PRINT.configOverlay(tpl, Object.assign({}, base, { wallGen: 'arachne', wallAngle: 20, wallFilter: 30, wallTransLen: 150, wallDist: 2, minWall: 70, minFeature: 40 }));
      check('Arachne on the card is the file\'s wall_generator = arachne, and each lever its own key',
        JSON.stringify(wov) === JSON.stringify({ wall_generator: 'arachne', wall_transition_angle: '20', wall_transition_filter_deviation: '30%', wall_transition_length: '150%',
          wall_distribution_count: '2', min_bead_width: '70%', min_feature_size: '40%' }), JSON.stringify(wov));
      const eo = PL.engineOptions(PRINT.withOverlay(tpl, wov)).over;
      check('...the planner hands the engine each of them (a percentage as a fraction of the nozzle)',
        eo.wallGenerator === 'arachne' && eo.wallTransitionAngleDeg === 20 && Math.abs(eo.wallTransitionFilterMargin - 0.3) < 1e-9 && Math.abs(eo.wallTransitionLength - 1.5) < 1e-9 &&
          eo.wallDistributionCount === 2 && Math.abs(eo.minBeadWidth - 0.7) < 1e-9 && Math.abs(eo.minFeatureSize - 0.4) < 1e-9, JSON.stringify(eo));
      const back = PRINT.settingsFromConfig(PRINT.withOverlay(tpl, wov));
      check('...and a template that says Arachne shows it, levers and all, on the card\'s rows',
        back.wallGen === 'arachne' && back.wallAngle === 20 && back.wallFilter === 30 && back.wallTransLen === 150 && back.wallDist === 2 && back.minWall === 70 && back.minFeature === 40, JSON.stringify(back));
      check('...while the template\'s own (classic) hands the engine classic', PL.engineOptions(tpl).over.wallGenerator === 'classic');
      const wc = PRINT.cleanSettings({ wallGen: 'spider', wallAngle: '90', wallFilter: '-5', wallTransLen: '0', wallDist: '0', minWall: '1', minFeature: '200' });
      check('...each lever clamped to what Studio takes, an unknown generator is Classic',
        wc.wallGen === 'classic' && wc.wallAngle === 59 && wc.wallFilter === 0 && wc.wallTransLen === 1 && wc.wallDist === 1 && wc.minWall === 5 && wc.minFeature === 100, JSON.stringify(wc));
    }
    {
      /* THE SHELLS (Strength) and the feet as the owner prints them (bambu_arachne.gcode.3mf): no walls, no shells, 3D honeycomb 10 % */
      const sov = PRINT.configOverlay(tpl, Object.assign({}, base, { walls: 0, topLayers: 0, botLayers: 0, density: 10, pattern: '3dhoneycomb' }));
      check('no walls, no top, no bottom, 3D honeycomb 10 % on the card: the file\'s wall_loops 0, top / bottom_shell_layers 0, and nothing else',
        JSON.stringify(sov) === JSON.stringify({ wall_loops: '0', sparse_infill_density: '10%', sparse_infill_pattern: '3dhoneycomb', top_shell_layers: '0', bottom_shell_layers: '0' }), JSON.stringify(sov));
      const eo = PL.engineOptions(PRINT.withOverlay(tpl, sov)).over;
      check('...the planner hands the engine each of them', eo.wallLoops === 0 && eo.topShellLayers === 0 && eo.bottomShellLayers === 0 && eo.sparsePattern === '3dhoneycomb' &&
        Math.abs(eo.sparseDensity - 0.1) < 1e-9, JSON.stringify([eo.wallLoops, eo.topShellLayers, eo.bottomShellLayers, eo.sparsePattern, eo.sparseDensity]));
      const tov = PRINT.configOverlay(tpl, Object.assign({}, base, { topThick: 1.6, botThick: 0.8 }));
      check('...and the two thicknesses by Studio\'s keys', JSON.stringify(tov) === JSON.stringify({ top_shell_thickness: '1.6', bottom_shell_thickness: '0.8' }), JSON.stringify(tov));
      const sc = PRINT.cleanSettings({ topLayers: '-2', topThick: '99', botLayers: '7.4', botThick: 'x' });
      check('...each clamped to what it takes', sc.topLayers === 0 && sc.topThick === 20 && sc.botLayers === 7 && sc.botThick === 0, JSON.stringify([sc.topLayers, sc.topThick, sc.botLayers, sc.botThick]));
      const foot = await PRINT.build(objs.slice(0, 1), { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { walls: 0, topLayers: 0, botLayers: 0, density: 10, pattern: '3dhoneycomb' }) });
      check('...and a part sliced so is Sparse infill alone, as the owner\'s Studio slice of the feet: no wall, no top, no bottom, no solid (the coupon\'s auto brim aside)',
        foot.ok && JSON.stringify(foot.features.filter((f) => !/^Support|^Custom$|^Brim$/.test(f))) === JSON.stringify(['Sparse infill']), foot.ok ? 'features: ' + JSON.stringify(foot.features) : 'refused: ' + foot.reason);
    }
    const SURF = ['internal_solid_infill_pattern', 'top_surface_pattern', 'bottom_surface_pattern'];
    const ringOver = PRINT.configOverlay(tpl, Object.assign({}, base, { pattern: 'concentric' }));
    check('the infill row is the sparse infill\'s alone: concentric changes sparse_infill_pattern and nothing else', ringOver.sparse_infill_pattern === 'concentric' && Object.keys(ringOver).length === 1, JSON.stringify(ringOver));
    const all3 = v => ({ topSurf: v, botSurf: v, solidSurf: v });
    const surfOver = PRINT.configOverlay(tpl, Object.assign({}, base, all3('hilbertcurve')));
    check('the three surface rows (top, bottom, solid infill) are their three keys: hilbertcurve in all three, the sparse infill untouched',
      SURF.every(k => surfOver[k] === 'hilbertcurve') && Object.keys(surfOver).length === 3, JSON.stringify(surfOver));
    const oneOver = PRINT.configOverlay(tpl, Object.assign({}, base, { topSurf: 'zigzag' }));
    check('...each on its own: the top alone in rectilinear is top_surface_pattern = zig-zag and nothing else', JSON.stringify(oneOver) === JSON.stringify({ top_surface_pattern: 'zig-zag' }), JSON.stringify(oneOver));
    const legacy = PRINT.cleanSettings({ surface: 'concentric' });
    check('...and a setting saved before them (one surface for all three) is all three', legacy.topSurf === 'concentric' && legacy.botSurf === 'concentric' && legacy.solidSurf === 'concentric', JSON.stringify([legacy.topSurf, legacy.botSurf, legacy.solidSurf]));
    const lwOver = PRINT.configOverlay(tpl, Object.assign({}, base, { lwTop: 0.38, lwFirst: 0.55, topDens: 90, topPen: 3 }));
    check('the line width, density and paint rows are Studio\'s keys: top_surface_line_width 0.38, initial_layer_line_width 0.55, top_surface_density 90%, top_color_penetration_layers 3',
      JSON.stringify(lwOver) === JSON.stringify({ top_surface_density: '90%', top_color_penetration_layers: '3', initial_layer_line_width: '0.55', top_surface_line_width: '0.38' }), JSON.stringify(lwOver));
    {
      const eo2 = PL.engineOptions(PRINT.withOverlay(tpl, lwOver)).over;
      check('...and the planner hands them to the engine (the top 0.38, the first layer 0.55, 90 %, 3 layers of paint)', eo2.topWidthMm === 0.38 && eo2.firstLayerWidthMm === 0.55 && Math.abs(eo2.topDensity - 0.9) < 1e-9 && eo2.topColorPenetrationLayers === 3,
        JSON.stringify([eo2.topWidthMm, eo2.firstLayerWidthMm, eo2.topDensity, eo2.topColorPenetrationLayers]));
    }
    const bothOver = PRINT.configOverlay(tpl, Object.assign({}, base, { pattern: '3dhoneycomb' }, all3('archimedeanchords')));
    check('the two rows together, by Bambu\'s own names: 3dhoneycomb inside, archimedeanchords on the surfaces',
      bothOver.sparse_infill_pattern === '3dhoneycomb' && SURF.every(k => bothOver[k] === 'archimedeanchords') && Object.keys(bothOver).length === 4, JSON.stringify(bothOver));
    {
      const eo = PL.engineOptions(PRINT.withOverlay(tpl, bothOver)).over;
      check('...and the planner hands the engine each of them', eo.sparsePattern === '3dhoneycomb' && eo.solidPattern === 'archimedeanchords' && eo.topPattern === 'archimedeanchords' && eo.bottomPattern === 'archimedeanchords',
        [eo.sparsePattern, eo.solidPattern, eo.topPattern, eo.bottomPattern].join(' '));
      const plainO = PL.engineOptions(tpl).over;
      check('...and the template\'s own surfaces are Studio\'s: the top in monotonic lines, the bottom monotonic, the solid infill the engine\'s lines (zig-zag) (docs/SLICER.md "Monotonic")',
        plainO.solidPattern === undefined && plainO.topPattern === 'monotonicline' && plainO.bottomPattern === 'monotonic', [plainO.sparsePattern, plainO.solidPattern, plainO.topPattern, plainO.bottomPattern].join(' '));
      const back = PRINT.settingsFromConfig ? PRINT.settingsFromConfig(PRINT.withOverlay(tpl, bothOver)) : null;
      check('...and a template that names them shows them on the card\'s rows', !back || (back.pattern === '3dhoneycomb' && back.topSurf === 'archimedeanchords' && back.solidSurf === 'archimedeanchords'), back && back.pattern + ' / ' + back.topSurf);
      const cl2 = PRINT.cleanSettings({ pattern: 'rectilinear', topSurf: 'gyroid', botSurf: 'rectilinear' });
      check('...rectilinear is taken for zigzag, an unknown surface is the default (the top\'s monotonic line)', cl2.pattern === 'zigzag' && cl2.topSurf === 'monotonicline' && cl2.botSurf === 'zigzag', cl2.pattern + ' / ' + cl2.topSurf + ' / ' + cl2.botSurf);
    }

    const two = objs.slice(0, 2);
    const same = await PRINT.build(two, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { timelapse: true }) });   /* (the hook blocks, as no settings writes them) */
    const plain = await PRINT.build(two, { config: tpl, printer: a1 }, {});
    check('the profile\'s values slice to the same file as no settings at all (the G-code, byte for byte)', same.ok && plain.ok &&
      L.text(await L.R.openZip(same.bytes).read('Metadata/plate_1.gcode')) === L.text(await L.R.openZip(plain.bytes).read('Metadata/plate_1.gcode')));

    {
      let ringOpts = null;
      const SLr = require(path.join(ROOT, 'nso_slicer.js')), runR = SLr.run;
      SLr.run = function (ob, o) { ringOpts = o; return runR.apply(this, arguments); };
      let rings;
      try { rings = await PRINT.build(two, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { pattern: 'concentric' }, all3('concentric')) }); } finally { SLr.run = runR; }
      check('concentric on both rows slices to a file, the slicer told rings for the sparse infill, the solid infill and both surfaces', rings.ok && ringOpts &&
        ringOpts.sparsePattern === 'concentric' && ringOpts.solidPattern === 'concentric' && ringOpts.topPattern === 'concentric' && ringOpts.bottomPattern === 'concentric', rings.reason);
      if (rings.ok) {
        const rg = L.text(await L.R.openZip(rings.bytes).read('Metadata/plate_1.gcode'));
        check('...its CONFIG_BLOCK says concentric for all four', ['sparse_infill_pattern', 'internal_solid_infill_pattern', 'top_surface_pattern', 'bottom_surface_pattern']
          .every(k => (new RegExp('^; ' + k + ' = (.*)$', 'm').exec(rg) || [])[1] === 'concentric'));
        check('...and the print is the same plastic as the lines\' within 5 % (' + plain.stats.grams + ' -> ' + rings.stats.grams + ' g)',
          Math.abs(rings.stats.grams / plain.stats.grams - 1) < 0.05);
      }
    }

    {
      /* Arachne through the whole build: the slicer told so, the file says so, and these two parts (no feature thinner than their walls) print the
         same plastic as Classic's within 1 % */
      let wOpts = null;
      const SLw = require(path.join(ROOT, 'nso_slicer.js')), runW = SLw.run;
      SLw.run = function (ob, o) { wOpts = o; return runW.apply(this, arguments); };
      let ar;
      try { ar = await PRINT.build(two, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { wallGen: 'arachne' }) }); } finally { SLw.run = runW; }
      check('Arachne slices to a file, the slicer told wallGenerator arachne with Studio\'s levers', ar.ok && wOpts && wOpts.wallGenerator === 'arachne' &&
        wOpts.wallTransitionAngleDeg === 10 && Math.abs(wOpts.minBeadWidth - 0.85) < 1e-9 && Math.abs(wOpts.minFeatureSize - 0.25) < 1e-9 && wOpts.wallDistributionCount === 1, ar.reason);
      if (ar.ok) {
        const ag = L.text(await L.R.openZip(ar.bytes).read('Metadata/plate_1.gcode'));
        check('...its CONFIG_BLOCK says wall_generator = arachne', /^; wall_generator = arachne$/m.test(ag));
        check('...the same plastic as Classic\'s within 1 % (' + plain.stats.grams.toFixed(2) + ' -> ' + ar.stats.grams.toFixed(2) + ' g)', Math.abs(ar.stats.grams / plain.stats.grams - 1) < 0.01);
      }
    }

    {
      /* every other pattern through the whole build: the planner takes its lines as it takes any */
      for (const [pat, surf] of [['3dhoneycomb', 'hilbertcurve'], ['archimedeanchords', 'archimedeanchords'], ['gyroid', 'octagramspiral'], ['honeycomb', 'zigzag'], ['cubic', 'zigzag'], ['adaptivecubic', 'zigzag']]) {
        const r = await PRINT.build(two, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { pattern: pat, surface: surf }) });
        check(pat + ' inside, ' + surf + ' surfaces: slices to a file, the plastic within 15 % of the lines\' (' + (r.ok ? r.stats.grams.toFixed(2) : '-') + ' g against ' + plain.stats.grams.toFixed(2) + ')',
          r.ok && Math.abs(r.stats.grams / plain.stats.grams - 1) < 0.15, r.reason);
      }
    }

    {
      const r = await PRINT.build(two, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { pattern: 'lightning' }) });
      check('lightning inside: slices to a file, with less plastic than the lines\' (' + (r.ok ? r.stats.grams.toFixed(2) : '-') + ' g against ' + plain.stats.grams.toFixed(2) + ')', r.ok && r.stats.grams < plain.stats.grams, r.reason);
    }

    const want = { nozzle: 0.4, layer: 0.1, walls: 3, density: 25, pattern: 'lines', angle: 40, brim: 'none', interfaceRule: null };
    const SLm = require(path.join(ROOT, 'nso_slicer.js')), realRun = SLm.run;
    let seenOpts = null;
    SLm.run = function (ob, o) { seenOpts = o; return realRun.apply(this, arguments); };
    let changed;
    try { changed = await PRINT.build(two, { config: tpl, printer: a1 }, { settings: want }); } finally { SLm.run = realRun; }
    check('changed settings slice', changed.ok, changed.reason);
    if (changed.ok) {
      check('...the slicer is given them: 0.1 mm layers (first layer the profile\'s 0.2), 3 walls, 25 % lines, support below 40°, no brim',
        seenOpts.layerMm === 0.1 && seenOpts.firstLayerMm === 0.2 && seenOpts.wallLoops === 3 && Math.abs(seenOpts.sparseDensity - 0.25) < 1e-9 &&
          seenOpts.sparsePattern === 'lines' && seenOpts.supportThresholdDeg === 40 && seenOpts.brimType === 'none',
        JSON.stringify({ l: seenOpts.layerMm, f: seenOpts.firstLayerMm, w: seenOpts.wallLoops, d: seenOpts.sparseDensity, p: seenOpts.sparsePattern, a: seenOpts.supportThresholdDeg, b: seenOpts.brimType }));
      check('...half the layer height is about twice the layers (' + plain.stats.layers + ' -> ' + changed.stats.layers + ')',
        changed.stats.layers > plain.stats.layers * 1.8 && changed.stats.layers < plain.stats.layers * 2.2);
      check('...build() says what it sliced with and which template keys changed',
        JSON.stringify(changed.changed.sort()) === JSON.stringify(['brim_type', 'layer_height', 'sparse_infill_density', 'sparse_infill_pattern', 'support_threshold_angle', 'wall_loops']), changed.changed.join(', '));
      const cz = L.R.openZip(changed.bytes);
      const cg = L.text(await cz.read('Metadata/plate_1.gcode'));
      const cb = k => (new RegExp('^; ' + k + ' = (.*)$', 'm').exec(cg) || [])[1];
      check('...the G-code\'s CONFIG_BLOCK records them (layer_height 0.1, wall_loops 3, 25%, line, 40, no_brim), the first layer stays 0.2',
        cb('layer_height') === '0.1' && cb('wall_loops') === '3' && cb('sparse_infill_density') === '25%' && cb('sparse_infill_pattern') === 'line' &&
          cb('support_threshold_angle') === '40' && cb('brim_type') === 'no_brim' && cb('initial_layer_print_height') === '0.2',
        ['layer_height', 'wall_loops', 'sparse_infill_density', 'sparse_infill_pattern', 'support_threshold_angle', 'brim_type'].map(cb).join(' '));
      const cps = JSON.parse(L.text(await cz.read('Metadata/project_settings.config')));
      check('...and so does project_settings.config, each listed as a change to the process preset',
        cps.layer_height === '0.1' && cps.wall_loops === '3' && cps.sparse_infill_density === '25%' && cps.sparse_infill_pattern === 'line' &&
          cps.support_threshold_angle === '40' && cps.brim_type === 'no_brim' &&
          ['layer_height', 'wall_loops', 'brim_type'].every(k => cps.different_settings_to_system[0].split(';').includes(k)),
        JSON.stringify([cps.layer_height, cps.wall_loops, cps.different_settings_to_system[0]]));
      check('...the template the card holds is not changed by it', tpl.layer_height === '0.2' && tpl.wall_loops === '2');
      check('...the packager still reads its own file, and the G-code md5 holds',
        !!(await G3.read(changed.bytes)) && crypto.createHash('md5').update(Buffer.from(cg)).digest('hex').toUpperCase() === L.text(await cz.read('Metadata/plate_1.gcode.md5')).trim());
    }
    const ruleSeen = [];
    SLm.run = function (ob, o) { ruleSeen.push(o.supportInterfaceRule || null); return realRun.apply(this, arguments); };
    try {
      await PRINT.build(two, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { interfaceRule: 'column' }) });
      await PRINT.build(two, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
    } finally { SLm.run = realRun; }
    check('the interface rule is handed in with the settings (a worker has no window to read it from)', ruleSeen[0] === 'column' && ruleSeen[1] === null, JSON.stringify(ruleSeen));
  }

  // ===========================================================================
  section('3c. The filament: another filament than the template\'s PLA, its rows, and temperature steps (docs/FILAMENTS.md)');
  // ===========================================================================
  {
    const base = PRINT.settingsFromConfig(tpl);
    const fb = PRINT.filamentBase(tpl, 'profile'), tb = PRINT.filamentBase(tpl, 'cr-tpu');
    check('the profile\'s filament is the template\'s PLA: 220 / 220 C, bed 65, 12 mm^3/s; CR-TPU is 215 / 235 C (first layer), bed 30 (Studio: the A1 mini TPU bed), 3.2 mm^3/s, printable 200 - 250 C',
      fb.nozzleTemp === 220 && fb.firstTemp === 220 && fb.bedTemp === 65 && fb.maxFlow === 12 &&
        tb.nozzleTemp === 215 && tb.firstTemp === 235 && tb.bedTemp === 30 && tb.maxFlow === 3.2 && tb.rangeLow === 200 && tb.rangeHigh === 250, JSON.stringify([fb, tb]));
    const pb = PRINT.filamentBase(tpl, 'elegoo-petg');
    check('PETG brings its own support top gap, 0.33 mm (two layers of air: the owner\'s Supporttest, support:gate-petg); PLA and CR-TPU keep the profile\'s',
      pb.supTopZ === 0.33 && fb.supTopZ === base.supTopZ && tb.supTopZ === base.supTopZ &&
        PRINT.configOverlay(tpl, Object.assign({}, base, { filament: 'elegoo-petg', supTopZ: pb.supTopZ })).support_top_z_distance === '0.33', JSON.stringify([pb.supTopZ, fb.supTopZ, base.supTopZ]));
    check('the four rows at the filament\'s own values change nothing (the card shows them filled in)',
      Object.keys(PRINT.configOverlay(tpl, Object.assign({}, base, { nozzleTemp: 220, firstTemp: 220, bedTemp: 65, maxFlow: 12 }))).length === 0);
    const rows = PRINT.configOverlay(tpl, Object.assign({}, base, { nozzleTemp: 210, bedTemp: 60, maxFlow: 8 }));
    check('a changed row is its config key: nozzle_temperature, the plate\'s bed temperature (both layers), filament_max_volumetric_speed',
      JSON.stringify(rows) === JSON.stringify({ nozzle_temperature: '210', textured_plate_temp: '60', textured_plate_temp_initial_layer: '60', filament_max_volumetric_speed: '8' }), JSON.stringify(rows));
    const cl = PRINT.cleanSettings({ filament: 'nylon', nozzleTemp: '999', firstTemp: '', bedTemp: '-5', maxFlow: '0.01', tempStep: '-99', tempBand: '0' });
    check('the rows are clamped; an empty one is null (the filament\'s own); an unknown filament is the profile\'s',
      cl.filament === 'profile' && cl.nozzleTemp === 300 && cl.firstTemp === null && cl.bedTemp === 0 && cl.maxFlow === 0.5 && cl.tempStep === -25 && cl.tempBand === 1, JSON.stringify(cl));

    const one = objs.slice(0, 1);
    const pla = await PRINT.build(one, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
    const tpu = await PRINT.build(one, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu' }) });
    check('CR-TPU slices', pla.ok && tpu.ok, tpu.reason);
    if (pla.ok && tpu.ok) {
      const tz = L.R.openZip(tpu.bytes);
      const tg = L.text(await tz.read('Metadata/plate_1.gcode')), pg = L.text(await L.R.openZip(pla.bytes).read('Metadata/plate_1.gcode'));
      const cb = k => (new RegExp('^; ' + k + ' = (.*)$', 'm').exec(tg) || [])[1];
      check('...the CONFIG_BLOCK names it on both filament slots: TPU, GFU99, Generic TPU @BBL A1M, 215 C, bed 30, 3.2 mm^3/s, fan 100 (retraction_length stays 0.8 there, as in the Studio TPU slice)',
        cb('filament_type') === 'TPU;TPU' && cb('filament_ids') === 'GFU99;GFU99' && cb('filament_settings_id') === '"Generic TPU @BBL A1M";"Generic TPU @BBL A1M"' &&
          cb('nozzle_temperature') === '215,215' && cb('textured_plate_temp') === '30,30' && cb('filament_max_volumetric_speed') === '3.2,3.2' &&
          cb('retraction_length') === '0.8' && cb('fan_min_speed') === '100,100',
        ['filament_type', 'filament_ids', 'filament_settings_id', 'nozzle_temperature', 'textured_plate_temp', 'filament_max_volumetric_speed', 'retraction_length', 'fan_min_speed'].map(cb).join(' | '));
      const tsi = L.text(await tz.read('Metadata/slice_info.config'));
      check('...slice_info tells the printer the filament is TPU (GFU99)', /tray_info_idx="GFU99" type="TPU"/.test(tsi));
      const tps = JSON.parse(L.text(await tz.read('Metadata/project_settings.config')));
      check('...project_settings.config holds it, listed as the filament\'s changes (not the process\'s)',
        tps.filament_type[0] === 'TPU' && tps.nozzle_temperature[0] === '215' && tps.filament_max_volumetric_speed[0] === '3.2' && tps.fan_min_speed[0] === '100' &&
          !/nozzle_temperature|filament_/.test(tps.different_settings_to_system[0]) && tps.different_settings_to_system[1].split(';').includes('filament_max_volumetric_speed'),
        JSON.stringify(tps.different_settings_to_system));
      const startOf = g => g.slice(g.indexOf('; EXECUTABLE_BLOCK_START'), g.indexOf('; CHANGE_LAYER')).split('\n');
      const ts = startOf(tg), psl = startOf(pg);
      check('...the start block is the filament\'s, not PLA\'s: set_filament_type:TPU, flush at 3.2 mm^3/s (F79.8237) and 250 C, the purge line at F192 / F320 / F1280',
        ts.filter(l => /set_filament_type:TPU$/.test(l)).length === 3 && !ts.some(l => /set_filament_type:PLA/.test(l)) &&
          ts.includes('    M620.1 E F79.8237 T250') && ts.includes('    G1 E50 F79.8237') &&
          ts.includes('G0 X88 E10  F192') && ts.includes('G0 X93 E.3742  F320') && ts.includes('G0 X98 E.3742  F1280') &&
          !ts.some(l => /F(720|4800|299\.339)$/.test(l)) && psl.includes('G0 X88 E10  F720') && psl.includes('    M620.1 E F299.339 T220'));
      check('...its temperatures are in the start block (bed 30, the first layer\'s 235 and the print\'s 215 where Bambu\'s template puts each) and its own filament start G-code replaces PLA\'s',
        ts.includes('M140 S30') && ts.includes('M190 S30;set bed temp') && ts.includes('    M109 S235') && ts.includes('M109 S215') && !ts.includes(';Prevent PLA from jamming') && psl.includes(';Prevent PLA from jamming'));
      // every extruding move's volumetric rate, from the lines
      const peak = g => {
        const A = Math.PI * 1.75 * 1.75 / 4; let x = null, y = null, f = 0, mx = 0, on = false;
        g.split('\n').forEach(l => {
          if (l === '; MACHINE_START_GCODE_END') on = true; else if (l === '; MACHINE_END_GCODE_START') on = false;
          if (!/^G[0-3] /.test(l)) return;
          const d = {}; l.split(';')[0].replace(/([XYEF])(-?[\d.]+)/g, (a, k, v) => { d[k] = +v; return a; });
          if (d.F != null) f = d.F;
          const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
          if (on && d.E > 0 && x != null && (d.X != null || d.Y != null)) { const len = Math.hypot(nx - x, ny - y); if (len > 1e-6) mx = Math.max(mx, d.E * A / (len / (f / 60))); }
          x = nx; y = ny;
        });
        return mx;
      };
      const pk = peak(tg), pkPla = peak(pg);
      check('...no move asks the hotend for more than its 3.2 mm^3/s (peak ' + pk.toFixed(3) + '; PLA\'s plate peaks at ' + pkPla.toFixed(2) + ')', pk > 2.5 && pk < 3.2 * 1.005 && pkPla > 3.2 * 1.5);
      check('...it retracts the filament\'s 0.4 mm, and the fan is full from the second layer', /^G1 E-0?\.4 F1800$/m.test(tg) && !/^G1 E-0?\.8 F1800$/m.test(tg) && /^M106 S255$/m.test(tg));
      check('...its start routine is timed with its own purges: the frozen 340 s for PLA, about a minute more for TPU\'s 3.2 mm^3/s flushes (Studio counted 6 m 54 s on the owner\'s TPU file)',
        pla.stats.startSeconds === 340 && tpu.stats.startSeconds > 340 + 40 && tpu.stats.startSeconds < 340 + 120, JSON.stringify([pla.stats.startSeconds, tpu.stats.startSeconds]));
      check('...the readout names it', tpu.filament === 'Creality CR-TPU 95A, 215 \u00b0C (first layer 235), bed 30 \u00b0C, 3.2 mm\u00b3/s', tpu.filament);
    }

    // STUDIO'S OWN TPU SLICE (the owner's temperature tower, Generic TPU @BBL A1M, Studio 02.09.01.70): the start block NSO writes for
    // that filament with that slice's numbers is Studio's, line for line - the non-PLA side of every {if filament_type == "PLA"}
    {
      const st = await L.bambuSlice('fixtures/print-planner/a1mini-0.4/studio-generic-tpu-tower.gcode.3mf');
      const sl = st.gcode.split('\n'), noM73 = a => a.filter(l => !/^@?M73 /.test(l));
      const iE = sl.indexOf('; EXECUTABLE_BLOCK_START'), iM = sl.indexOf('; MACHINE_START_GCODE_END'), iL = sl.indexOf('; CHANGE_LAYER');
      const cfg = k => (new RegExp('^; ' + k + ' = (.*)$', 'm').exec(st.gcode) || [])[1];
      const gm = /X([\d.]+) Y([\d.]+) I([\d.]+) J([\d.]+)/.exec(sl.find(l => /^\s*G29 A1 X/.test(l)));
      const S = PL.settingsFrom({ filament_type: cfg('filament_type'), filament_max_volumetric_speed: cfg('filament_max_volumetric_speed'), nozzle_temperature_range_high: cfg('nozzle_temperature_range_high'),
        filament_flush_temp: cfg('filament_flush_temp'), filament_flush_volumetric_speed: cfg('filament_flush_volumetric_speed'), outer_wall_speed: cfg('outer_wall_speed'),
        outer_wall_line_width: cfg('outer_wall_line_width'), layer_height: cfg('layer_height'), nozzle_temperature: cfg('nozzle_temperature'),
        nozzle_temperature_initial_layer: cfg('nozzle_temperature_initial_layer'), textured_plate_temp: cfg('textured_plate_temp'), textured_plate_temp_initial_layer: cfg('textured_plate_temp_initial_layer'), curr_bed_type: cfg('curr_bed_type') });
      const v = { nozzle: S.temp.nozzleInitial, nozzleT: S.temp.nozzle, bed: S.temp.bedInitial, bedMax: Math.max(S.temp.bed, S.temp.bedInitial), box: { x: +gm[1], y: +gm[2], w: +gm[3], h: +gm[4] }, cy: 0, maxZ: 0,
        filamentType: S.filament.type, flushV: S.filament.flushVolumetric, flushT: S.filament.flushTemp, ow: S.filament.outerWallVolumetric };
      const want = noM73(sl.slice(iE + 2, iM + 1)), got = noM73(PL.thaw(a1.start, v, {}));
      const off = want.findIndex((l, i) => l !== got[i]);
      check('Studio\'s own Generic TPU slice for the A1 mini: NSO\'s start block with that slice\'s numbers is Studio\'s, all ' + want.length + ' lines (TPU, 3.2 mm^3/s, 240 C, bed 30)',
        S.filament.type === 'TPU' && want.length === got.length && off < 0, off >= 0 ? 'line ' + off + ': ' + JSON.stringify([want[off], got[off]]) : want.length + ' / ' + got.length);
      const wantAfter = noM73(sl.slice(iM + 1, iL)), fs0 = PRINT.FILAMENTS['cr-tpu'].start(30, tpl);
      const vt = a1.afterStart.findIndex(l => typeof l === 'string' && /^;VT\d/.test(l));
      const gotAfter = noM73(PL.thaw(fs0.concat(a1.afterStart.slice(vt)), v, {}));
      check('...and so is the filament\'s own start G-code after it (no fan line at a 30 C bed)', JSON.stringify(wantAfter) === JSON.stringify(gotAfter), JSON.stringify([wantAfter, gotAfter]));
      const rs = {}; sl.forEach(l => { const m = /^G1 E-(\.?[\d.]+) F1800$/.exec(l); if (m) rs[m[1]] = (rs[m[1]] || 0) + 1; });
      check('...Studio retracts that filament 0.4 mm (0.38 in the wipe + .02), though its CONFIG_BLOCK keeps retraction_length = 0.8: the planner reads filament_retraction_length',
        rs['.02'] > 2000 && !rs['.8'] && !rs['.04'] && cfg('retraction_length') === '0.8', JSON.stringify(rs));
    }

    // BRIDGES AND STRINGING (docs/FILAMENTS.md): the bridge's speed and flow (Quality), the filament's flow ratio, retraction and z-hop
    {
      const tb2 = PRINT.filamentBase(tpl, 'cr-tpu'), pb2 = PRINT.filamentBase(tpl, 'profile');
      check('the filament\'s own tuning: PLA flow ratio 0.98, retract 0.8 mm at 30 mm/s, z-hop 0.4; CR-TPU flow ratio 1, retract 0.4 mm at 30 mm/s, no z-hop (it prints straight up, the capsule of 2026-11-25), no cool wait but a speed ramp of 10 %/layer (2026-11-30)',
        pb2.flowRatio === 0.98 && pb2.retractLen === 0.8 && pb2.retractSpeed === 30 && pb2.zHop === 0.4 && pb2.coolWait == null && tb2.flowRatio === 1 && tb2.retractLen === 0.4 && tb2.retractSpeed === 30 && tb2.zHop === 0 && tb2.coolWait == null && tb2.coolPillar == null && tb2.speedRamp === 10, JSON.stringify([pb2, tb2]));
      check('...those rows at the filament\'s own values, and the bridge rows at the profile\'s 50 mm/s and 1, change nothing',
        Object.keys(PRINT.configOverlay(tpl, Object.assign({}, base, { bridgeSpeed: 50, bridgeFlow: 1, flowRatio: 0.98, retractLen: 0.8, retractSpeed: 30, zHop: 0.4 }))).length === 0);
      const ov = PRINT.configOverlay(tpl, Object.assign({}, base, { bridgeSpeed: 12, bridgeFlow: 0.9, flowRatio: 0.95, retractLen: 1.2, retractSpeed: 20, zHop: 0 }));
      check('a changed row is its Bambu key: bridge_speed, bridge_flow (the process\'s), filament_flow_ratio, filament_retraction_length, filament_(de)retraction_speed, filament_z_hop (the filament\'s own, the printer\'s keys left alone)',
        JSON.stringify(ov) === JSON.stringify({ filament_flow_ratio: '0.95', filament_retraction_length: '1.2', filament_retraction_speed: '20', filament_deretraction_speed: '20', filament_z_hop: '0', bridge_speed: '12', bridge_flow: '0.9' }), JSON.stringify(ov));
      check('CR-TPU lays no fill piece under 1 mm (the slicer\'s shortFillMm, docs/SLICER.md "No crumbs"); the profile\'s PLA lays them all, as Studio does',
        JSON.stringify(PRINT.FILAMENTS['cr-tpu'].slicer) === JSON.stringify({ shortFillMm: 1 }) && !PRINT.FILAMENTS.profile.slicer);
      {
        /* Retract before wipe: Bambu's retract_before_wipe, the filament's own key */
        const ovB = PRINT.configOverlay(tpl, Object.assign({}, base, { retractBefore: 100 }));
        check('Retract before wipe is filament_retract_before_wipe, a per cent; the profile\'s 0 changes nothing',
          JSON.stringify(ovB) === JSON.stringify({ filament_retract_before_wipe: '100%' }) && Object.keys(PRINT.configOverlay(tpl, Object.assign({}, base, { retractBefore: 0 }))).length === 0, JSON.stringify(ovB));
        const bodyOf = async st => { const r = await PRINT.build(objs.slice(0, 1), { config: tpl, printer: a1 }, { settings: Object.assign({}, base, st) }); const g = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); return g.slice(g.indexOf('; MACHINE_START_GCODE_END'), g.indexOf('; MACHINE_END_GCODE_START')); };
        const b0 = await bodyOf({}), b100 = await bodyOf({ retractBefore: 100 }), b50 = await bodyOf({ retractBefore: 50 });
        const wipes = b => { const out = []; b.forEach((l, i) => { if (l === '; WIPE_START') { const e = b.indexOf('; WIPE_END', i); out.push({ pre: b[i - 1], mid: b.slice(i + 2, e), post: b[e + 1] }); } }); return out; };
        const w0 = wipes(b0), w100 = wipes(b100), w50 = wipes(b50);
        check('...at 100 the whole 0.8 mm is pulled standing still, then the wipe is bare moves and nothing is pulled after it (' + w100.length + ' wipes, ' + w0.length + ' at 0)',
          w100.length === w0.length && w100.length > 5 && w100.every(w => w.pre === 'G1 E-.8 F1800' && w.mid.every(l => /^(G1 X[\d.]+ Y[\d.]+( Z[\d.]+)?|M204 S\d+|M73 .*)$/.test(l)) && !/^G1 E-/.test(w.post)), JSON.stringify(w100.find(w => !(w.pre === 'G1 E-.8 F1800' && w.mid.every(l => /^(G1 X[\d.]+ Y[\d.]+( Z[\d.]+)?|M204 S\d+|M73 .*)$/.test(l)) && !/^G1 E-/.test(w.post)))));
        check('...at 50 half of it first, the rest along the wipe and after, summing to the retraction',
          w50.every(w => w.pre === 'G1 E-.4 F1800' && Math.abs(w.mid.concat([w.post]).reduce((a, l) => a + (+((/E-([\d.]+)/.exec(l) || [0, 0])[1])), 0) - 0.4) < 2e-5), JSON.stringify(w50[1]));
        check('...and at 0 the file is as it was: no retraction before a wipe', w0.every(w => !/^G1 E-/.test(w.pre)));
      }
      const read = async r => {
        const g = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n');
        const body = g.slice(g.indexOf('; MACHINE_START_GCODE_END'), g.indexOf('; MACHINE_END_GCODE_START'));
        let feat = '', e = 0; const bridgeF = new Set(), bridgeW = new Set(), retr = {};
        body.forEach((l, i) => {
          let m;
          if ((m = /^; FEATURE: (.*)$/.exec(l))) feat = m[1];
          else if (feat === 'Bridge' && (m = /^G1 F([\d.]+)$/.exec(l))) bridgeF.add(+m[1]);
          else if (feat === 'Bridge' && (m = /^; LINE_WIDTH: ([\d.]+)$/.exec(l))) bridgeW.add(+m[1]);
          if ((m = /^G1 E-(\.?[\d.]+) F(\d+)$/.exec(l))) retr[m[1] + '@' + m[2]] = (retr[m[1] + '@' + m[2]] || 0) + 1;
          if ((m = /^G1 X[-\d.]+ Y[-\d.]+ E(\.?[\d.]+)$/.exec(l))) e += +m[1];
        });
        return { bridgeF: [...bridgeF], bridgeW: [...bridgeW], retr, hops: body.filter(l => /^G3 Z/.test(l)).length, wipes: body.filter(l => l === '; WIPE_START').length, e, cfg: k => (new RegExp('^; ' + k + ' = (.*)$', 'm').exec(g.join('\n')) || [])[1] };
      };
      const one2 = objs.slice(0, 1);
      const t0 = await PRINT.build(one2, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu' }) });
      const t1 = await PRINT.build(one2, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', bridgeSpeed: 12, bridgeFlow: 0.9, flowRatio: 0.97, retractLen: 0.8, retractSpeed: 20, zHop: 0.4 }) });
      check('CR-TPU slices with the tuning rows changed', t0.ok && t1.ok, t1.reason);
      if (t0.ok && t1.ok) {
        const a = await read(t0), b = await read(t1);
        /* a bridge by its kind: over open air a line of the layer's height, 0.45 wide (39.3 mm/s at 3.2 mm^3/s); over sparse infill the 0.4 mm round strand (25.5 mm/s) */
        check('...untouched, a CR-TPU bridge is held by the 3.2 mm^3/s max flow, though the profile says 50: 39.3 mm/s (F2358.261) over open air, 25.5 mm/s (F1527.887) over sparse infill',
          a.bridgeF.every(f => f === 2358.261 || f === 1527.887) && a.bridgeF.includes(2358.261) && a.bridgeW.every(w => w === 0.45 || w === 0.4), JSON.stringify([a.bridgeF, a.bridgeW]));
        check('...Bridge speed 12 and Bridge flow 0.9: every bridge at F720, its strand 0.9 of what it was (0.405 or 0.379 mm); bridge_speed = 12 and bridge_flow = 0.9 in the file',
          JSON.stringify(b.bridgeF) === '[720]' && b.bridgeW.every(w => Math.abs(w - 0.45 * 0.9) < 1e-5 || Math.abs(w - 0.4 * Math.sqrt(0.9)) < 1e-5) && b.cfg('bridge_speed') === '12' && b.cfg('bridge_flow') === '0.9', JSON.stringify([b.bridgeF, b.bridgeW]));
        check('...Retraction 0.8 mm at 20 mm/s: all of it at F1200, where it was 0.4 at F1800 - in one pull, as CR-TPU does not wipe (filament_wipe = 0)',
          a.retr['.4@1800'] > 100 && !a.retr['.8@1200'] && b.retr['.8@1200'] > 100 && !b.retr['.4@1800'] && a.wipes === 0 && b.wipes === 0, JSON.stringify([a.retr, b.retr, a.wipes]));
        check('...CR-TPU lifts on no travel or layer change (filament_z_hop = 0); Z hop 0.4 typed in brings the layer change\'s lift back (' + a.hops + ' before, ' + b.hops + ' after)', a.hops === 0 && b.hops > 50);
        check('...Flow ratio 0.97: filament_flow_ratio = 0.97 on both slots, and less filament for the same plate', b.cfg('filament_flow_ratio') === '0.97,0.97' && b.e < a.e, a.e.toFixed(1) + ' -> ' + b.e.toFixed(1));
        check('...the readout has the numbers as printed', t0.tune === 'bridges 39.3 mm/s (flow 1), flow ratio 1, retract 0.4 mm at 30 mm/s, z-hop 0 mm' &&
          t1.tune === 'bridges 12 mm/s (flow 0.9), flow ratio 0.97, retract 0.8 mm at 20 mm/s, z-hop 0.4 mm', JSON.stringify([t0.tune, t1.tune]));
      }
    }

    // COOL WAIT (docs/FILAMENTS.md "Cool wait"): a layer still faster than the filament's time at the slowest speed waits the rest out off the part
    {
      /* a 3 mm square pillar 12 mm tall in the bed's middle: its layers print in about a second at 10 mm/s */
      const pillar = (s, h) => { const c = [[-s, -s], [s, -s], [s, s], [-s, s]], t = []; const q = (a, b, cc, d) => t.push(...a, ...b, ...cc, ...a, ...cc, ...d);
        const P = (i, z) => [c[i][0], c[i][1], z];
        q(P(0, 0), P(3, 0), P(2, 0), P(1, 0)); q(P(0, h), P(1, h), P(2, h), P(3, h));
        for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; q(P(i, 0), P(j, 0), P(j, h), P(i, h)); }
        return Float32Array.from(t); };
      const pObjs = PRINT.pieceObjects([{ name: 'pillar', file: 'pillar.stl', soup: pillar(1.5, 12), sourceId: 9 }], a1.bed);
      /* CR-TPU brings neither since 2026-11-30 (its speed ramp instead): the rows turn them on, here at 16 s, which its layers still lack at its 3 mm/s floor */
      const tpuOld = { filament: 'cr-tpu', speedRamp: 0 };
      const w0 = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, tpuOld, { coolWait: 16, coolPillar: false }) });
      const wPil = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, tpuOld, { coolWait: 16, coolPillar: true }) });
      const w1 = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', coolWait: 0 }) });
      const wP = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
      check('a thin CR-TPU pillar slices with its cool wait, without it, and in the profile\'s PLA', w0.ok && w1.ok && wP.ok && wPil.ok, w0.reason || w1.reason || wP.reason || wPil.reason);
      if (w0.ok && w1.ok && wP.ok && wPil.ok) {
        const g = async r => L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n');
        const g0 = await g(w0), g1 = await g(w1), gP = await g(wP);
        const waits = gl => gl.map((l, i) => l.startsWith('; NSO cool wait:') ? i : -1).filter(i => i >= 0);
        const i0 = waits(g0), k = i0[3];
        const zOf = l => +(/Z([\d.]+)/.exec(l) || [0, NaN])[1];
        const zBefore = (() => { for (let i = k; i > 0; i--) { const m = /^; Z_HEIGHT: ([\d.]+)/.exec(g0[i]); if (m) { for (let j = i - 1; j > 0; j--) { const m2 = /^; Z_HEIGHT: ([\d.]+)/.exec(g0[j]); if (m2) return +m2[1]; } } } return NaN; })();
        check('CR-TPU: every layer of it but the first and the last is followed by a wait (' + i0.length + ' of ' + w0.stats.layers + ' layers), and the readout says so',
          i0.length === w0.stats.layers - 2 && w0.stats.coolWait && w0.stats.coolWait.layers === i0.length && w0.stats.coolWait.seconds === 16, JSON.stringify(w0.stats.coolWait));
        check('...each one retracted, 1 mm up, 10 mm off the pillar in X, then G4 for what the layer lacks of 16 s - no filament spent',
          /^G1 E-/.test(g0[k - 1]) && /^M204/.test(g0[k + 1]) && Math.abs(zOf(g0[k + 2]) - (zBefore + 1)) < 1e-6 && /^G1 X[\d.]+ Y[\d.]+ F/.test(g0[k + 3]) && /^G4 P\d+$/.test(g0[k + 4]) &&
          +/P(\d+)/.exec(g0[k + 4])[1] > 3000 && +/P(\d+)/.exec(g0[k + 4])[1] < 16000 && Math.abs(w0.stats.grams - w1.stats.grams) < 1e-6, g0.slice(k - 1, k + 6).join(' | '));
        check('...the print\'s time counts the waits (' + Math.round(w1.stats.seconds) + ' s -> ' + Math.round(w0.stats.seconds) + ' s)', w0.stats.seconds - w1.stats.seconds > w0.stats.coolWait.total * 0.95);
        check('...Cool wait 0 turns it off, and the profile\'s PLA has none', waits(g1).length === 0 && waits(gP).length === 0 && !w1.stats.coolWait && !wP.stats.coolWait && !w1.stats.coolPillar && !wP.stats.coolPillar);
        /* THE COOL PILLAR (CR-TPU's own): beside the part, printed first on each layer, the wait spent over it */
        const gq = await g(wPil), pi = wPil.stats.coolPillar;
        const opened = []; gq.forEach(l => { const m = /^; start printing object, unique label id: (\d+)/.exec(l); if (m) opened.push(m[1]); });
        const wq = waits(gq);
        const nextOpen = i => { for (let j = i; j < gq.length; j++) { const m = /^; start printing object, unique label id: (\d+)/.exec(gq[j]); if (m) return m[1]; } return null; };
        check('CR-TPU puts a 6 mm cool pillar 12 mm beside the part, as tall as the part\'s last fast layer (' + JSON.stringify(pi) + '), and the owner\'s pieces are still one object',
          pi && pi.size === 6 && Math.abs(pi.x - (a1.bed.x / 2 + 1.5 + 12 + 3)) < 0.01 && pi.height > 11 && pi.height <= 12.01 && wPil.objects === 1 && wPil.labels.length === 1, JSON.stringify([pi, wPil.labels]));
        check('...every wait is over the pillar and the pillar is what prints next (' + wq.length + ' waits), its layers first, then the part\'s',
          wq.length > 0 && wq.every(i => / over the cool pillar$/.test(gq[i]) && nextOpen(i) === '1002'), gq.slice(wq[0], wq[0] + 12).join(' | '));
        check('...the waits are shorter for it (' + w0.stats.coolWait.total.toFixed(0) + ' s off the part -> ' + wPil.stats.coolWait.total.toFixed(0) + ' s over the pillar), for ' + (wPil.stats.grams - w0.stats.grams).toFixed(2) + ' g of pillar',
          wPil.stats.coolWait.total < w0.stats.coolWait.total && wPil.stats.grams > w0.stats.grams);
        /* PAUSE AT: the steady chuck's pauses */
        const wz = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { pauseAt: '8, 5,abc' }) });
        const gz = wz.ok ? await g(wz) : [];
        const pz = gz.map((l, i) => l === '; PAUSE_PRINT' ? i : -1).filter(i => i >= 0);
        const zh = i => { for (let j = i; j > 0; j--) { const m = /^; Z_HEIGHT: ([\d.]+)/.exec(gz[j]); if (m) return +m[1]; } return NaN; };
        check('Pause at "8, 5,abc": two pauses, before the layers at 5 and 8 mm - retracted, 5 mm up, the A1 mini\'s park, M400 U1 - and the readout says so (' + JSON.stringify(wz.stats && wz.stats.pauses) + ')',
          wz.ok && pz.length === 2 && zh(pz[0]) === 5 && zh(pz[1]) === 8 && JSON.stringify(wz.stats.pauses) === '[5,8]' &&
          /* (past an M204, if the travel's acceleration differs from what the last move left) */
          /* (an M204 or the progress's M73 may fall between) */
          pz.every(i => { const n = gz.slice(i + 2, i + 12).filter(l => !/^M(204|73) /.test(l)); return /^G1 Z[\d.]+ F/.test(n[0]) && n[1] === 'G1 X0 Y90 F18000' && n[2] === 'G1 X-13.5 F3000' && n[3] === 'M400 U1'; }) &&
          Math.abs(+/Z([\d.]+)/.exec(gz.slice(pz[0], pz[0] + 6).find(l => /^G1 Z/.test(l)))[1] - (5 - 0.2 + 5)) < 1e-6, gz.slice(pz[1] - 2, pz[1] + 10).join(' | '));
        /* THE BRACE: an 8 mm pillar 4 mm off, a link every 4 mm into the part's wall */
        const wb = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { braceEvery: 4 }) });
        const gb = wb.ok ? await g(wb) : [];
        const reach = zz => { let z = null, ob = null, x = 0, y = 0; const o = {};
          gb.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z = +m[1]; if ((m = /^; start printing object, unique label id: (\d+)/.exec(l))) ob = m[1];
            if ((m = /^G1 (.*)/.exec(l))) { const d = {}; m[1].replace(/([XYE])(-?[\d.]+)/g, (q, k, v) => { d[k] = +v; return q; }); const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
              /* where each extruding line crosses y = 90, the pillar's line */
              if (Math.abs(z - zz) < 1e-6 && d.E > 0 && (y - 90) * (ny - 90) <= 0 && ny !== y) (o[ob] = o[ob] || []).push(x + (nx - x) * (90 - y) / (ny - y));
              x = nx; y = ny; } });
          return o; };
        const r8 = reach(7.8), r6 = reach(6.6);
        check('Brace every 4: an 8 mm pillar 4 mm off the part, PLA as well as TPU, with a link at 4 and 8 mm (' + JSON.stringify(wb.stats && wb.stats.coolPillar) + '), the owner\'s piece still one object',
          wb.ok && wb.stats.coolPillar.size === 8 && wb.stats.coolPillar.links === 2 && wb.stats.coolPillar.brace === 4 && wb.objects === 1 && Math.abs(wb.stats.coolPillar.x - (a1.bed.x / 2 + 1.5 + 4 + 4)) < 0.01, JSON.stringify(wb.stats && wb.stats.coolPillar));
        check('...on a link\'s layer the pillar\'s lines run into the part\'s outer wall (the link\'s end within a line of the wall\'s); between links they stop at the pillar\'s face',
          r8['1002'] && r8['1001'] && Math.min(...r8['1002']) - Math.max(...r8['1001']) < 0.42 && r6['1002'] && Math.min(...r6['1002']) > 95, JSON.stringify([r8, r6].map(o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [Math.min(...v), Math.max(...v)]])))));
        /* FLOW TEST: every line of a band at exactly its flow, the filament through the hotend (flow ratio in) */
        const wf = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { flowTest: '4, 1, 4' }) });
        const gf = wf.ok ? await g(wf) : [];
        const Af = Math.PI * 1.75 * 1.75 / 4, rate = {}; let fz = 0, fx = 0, fy = 0, fF = 0, fon = false;
        gf.forEach(l => { let m; if (l === '; MACHINE_START_GCODE_END') fon = true; if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) fz = +m[1];
          if ((m = /^G1 (.*)/.exec(l))) { const d = {}; m[1].replace(/([XYEF])(-?[\d.]+)/g, (q, k, v) => { d[k] = +v; return q; }); if (d.F != null) fF = d.F;
            const nx = d.X != null ? d.X : fx, ny = d.Y != null ? d.Y : fy, len = Math.hypot(nx - fx, ny - fy);
            if (fon && d.E > 0 && len > 0.3 && fz > 0.2) { const b = Math.floor((fz - 1e-6) / 4); (rate[b] = rate[b] || []).push(d.E * Af / (len / (fF / 60))); }
            fx = nx; fy = ny; } });
        const med = a => a.slice().sort((p, q) => p - q)[a.length >> 1];
        check('Flow test "4, 1, 4": the bands 4, 5, 6 mm^3/s up the pillar (from the second layer), each line\'s filament at its band\'s rate, marked in the file and the readout',
          wf.ok && JSON.stringify(wf.stats.flowTest.map(b => b.flow)) === '[4,5,6]' && wf.stats.flowTest[1].fromZ === 4 &&
            [0, 1, 2].every(b => rate[b] && Math.abs(med(rate[b]) - (4 + b)) < 0.05) && gf.filter(l => /^; NSO flow test: /.test(l)).length === 3,
          JSON.stringify([wf.stats && wf.stats.flowTest, [0, 1, 2].map(b => rate[b] && med(rate[b]))]));
        /* A FLOW BAND PAST THE PRINTER'S TOP SPEED IS NAMED (the owner's P1S track, 2026-12-07: 18-42 mm3/s at 0.2 mm asked up to 580 mm/s of a 500 mm/s printer) */
        {
          const wo = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { flowTest: '30, 20, 4' }) });
          const go = wo.ok ? await g(wo) : [], marks = go.filter(l => /^; NSO flow test: /.test(l));
          check('Flow test "30, 20, 4": 30 mm^3/s fits the A1 mini\'s 500 mm/s, 50 and 70 do not - their bands say so in the file and the readout (' + marks.join(' | ') + ')',
            wo.ok && wf.ok && !wf.stats.flowTest.some(b => b.over) && wo.stats.flowTest.map(b => !!b.over).join() === 'false,true,true' && wo.stats.flowTest[2].needs > 500 &&
              /^; NSO flow test: 30 mm3\/s from z [\d.]+$/.test(marks[0]) && /needs \d+ mm\/s, past the printer's 500: not a test$/.test(marks[1]), JSON.stringify(wo.stats && wo.stats.flowTest));
        }
        /* A G-CODE THAT DEFLATES PAST 20 : 1 IS STORED (nso-3mf.js ZIP_MAX_RATIO): Bambu's cloud refused the 44 : 1 flow tube with a bare HTTP 400 */
        {
          const zi = b => { const v = new DataView(b.buffer, b.byteOffset, b.byteLength); const out = {}; let at = 0;
            while (at + 30 <= b.length && v.getUint32(at, true) === 0x04034b50) { const m = v.getUint16(at + 8, true), cs = v.getUint32(at + 18, true), us = v.getUint32(at + 22, true), nl = v.getUint16(at + 26, true), xl = v.getUint16(at + 28, true);
              out[Buffer.from(b.subarray(at + 30, at + 30 + nl)).toString()] = { m, cs, us }; at += 30 + nl + xl + cs; } return out; };
          /* (with the layer hook blocks, as Studio writes them: their repeated lines are what squeeze these plates to about 10 : 1) */
          const wfH = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { flowTest: '4, 1, 4', timelapse: true }) });
          const w1H = await PRINT.build(pObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', coolWait: 0, timelapse: true }) });
          const zf = zi(wfH.bytes), zp = zi(w1H.bytes), gq = zf['Metadata/plate_1.gcode'], gp = zp['Metadata/plate_1.gcode'];
          const ok8 = e => e.m === 0 || e.us <= 65536 || e.us < 8 * e.cs;
          check('the 3MF\'s G-code is deflated as Studio\'s is, but stored when deflating would squeeze it past 8 : 1 - Bambu\'s cloud refuses that (HTTP 400): the pillar plates (about 10 : 1) are stored, and no entry is deflated past 8 : 1',
            gp && gp.m === 0 && gq && gq.m === 0 && Object.values(zf).every(ok8) && Object.values(zp).every(ok8), JSON.stringify([gp, gq]));
        }
        check('...Cool pillar off keeps the wait off the part, as above', w0.stats.coolPillar == null && waits(g0).every(i => !/pillar/.test(g0[i])));
      }
    }

    // NONPLANAR LAYERS (nso_slicer.js nonplanarPrep; Quality > Nonplanar layers): a dome's top laid as layers that follow it
    {
      const base = PRINT.settingsFromConfig(tpl);
      const stlSoup = f => { const b = fs.readFileSync(f), n = b.readUInt32LE(80), a = new Float32Array(n * 9); for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) a[i * 9 + k] = b.readFloatLE(84 + i * 50 + 12 + k * 4); return a; };
      const dome = PRINT.pieceObjects([{ name: 'dome', file: 'nonplanar_dome.stl', soup: stlSoup(path.join(ROOT, 'models/nonplanar/nonplanar_dome.stl')), sourceId: 31 }], a1.bed);
      const cube = PRINT.pieceObjects([{ name: 'cube', file: 'cube.stl', soup: Float32Array.from((() => { const c = [[-8, -8], [8, -8], [8, 8], [-8, 8]], t = [], P = (k, z) => [c[k][0], c[k][1], z], q = (a, b, cc, d) => t.push(...a, ...b, ...cc, ...a, ...cc, ...d);
        q(P(0, 0), P(3, 0), P(2, 0), P(1, 0)); q(P(0, 4), P(1, 4), P(2, 4), P(3, 4)); for (let k = 0; k < 4; k++) { const j = (k + 1) % 4; q(P(k, 0), P(j, 0), P(j, 4), P(k, 4)); } return t; })()), sourceId: 32 }], a1.bed);
      const nOn = await PRINT.build(dome, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { npOn: true }) });
      const nOff = await PRINT.build(dome, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
      const nCube = await PRINT.build(cube, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { npOn: true }) });
      {
        /* CURVED LINE TO CURVED LINE, LIFTED: retracted first, down to the surface, then pushed back - every lift on a curved layer */
        const gl = L.text(await L.R.openZip(nOn.bytes).read('Metadata/plate_1.gcode')).split('\n');
        let lifts = 0, bad = 0, lastE = 0, inNp = false, curvedLayers = 0;
        for (let i = 0; i < gl.length; i++) {
          const l = gl[i];
          if (/^; Z_HEIGHT: /.test(l)) { const zh = +l.slice(11); inNp = Math.abs(zh * 100 - Math.round(zh * 100)) > 1e-3; if (inNp) curvedLayers++; }
          const em = /^G1 .*E(-?[.\d]+)/.exec(l); if (em) lastE = +em[1];
          /* a lift off a curved line: "G1 Z.. F.." right after an extrusion */
          if (inNp && /^G1 Z[\d.]+ F/.test(l) && /^G1 X.* E[.\d]/.test(gl[i - 1] || '') === false && /^G1 E-/.test(gl[i - 1] || '')) lifts++;
          if (inNp && /^G1 Z[\d.]+ F/.test(l) && /^G1 X.* Z?.* E[.\d]/.test(gl[i - 1] || '')) bad++;
        }
        check('nonplanar: every lift between curved lines is retracted first (' + lifts + ' lifts on ' + curvedLayers + ' curved layers, ' + bad + ' lifted straight off a line under pressure)', nOn.ok && lifts > 10 && bad === 0, JSON.stringify([lifts, bad]));
      }
      const movesOf = async r => { const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
        let x = 0, y = 0, z = 0, f = 0, layer = 0; const mv = [];
        gl.forEach(l => { if (/^; CHANGE_LAYER/.test(l)) layer++; const m = /^G[01] (.*)/.exec(l); if (!m) { const a = /^G[23] Z([\d.]+)/.exec(l); if (a) z = +a[1]; return; }
          const d = {}; m[1].split(';')[0].trim().split(/\s+/).forEach(t => { if ('XYZEF'.includes(t[0])) d[t[0]] = +t.slice(1); });
          if (d.F != null) f = d.F; const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y, nz = d.Z != null ? d.Z : z;
          mv.push({ layer, x0: x, y0: y, z0: z, x1: nx, y1: ny, z1: nz, e: d.E || 0, f, zw: d.Z != null }); x = nx; y = ny; z = nz; });
        return mv; };
      const mOn = await movesOf(nOn), mOff = await movesOf(nOff), mCube = await movesOf(nCube);
      const curvedOf = mv => [...new Set(mv.filter(m => m.e > 0 && m.zw && Math.hypot(m.x1 - m.x0, m.y1 - m.y0) > 0).map(m => m.layer))];
      const cOn = curvedOf(mOn), span = cOn.map(k => { const zs = mOn.filter(m => m.layer === k && m.e > 0).map(m => m.z1); return Math.max(...zs) - Math.min(...zs); });
      check('nonplanar layers: the dome (a 40 mm disc 3 mm tall, a 2 mm cap) gets its 5 top layers curved, each rising about the cap\'s 2 mm along its lines; the row writes nonplanar_layers 1 and the readout counts them (' + JSON.stringify([nOn.stats && nOn.stats.nonplanar, span.map(v => +v.toFixed(2))]) + ')',
        nOn.ok && nOn.stats.nonplanar && nOn.stats.nonplanar.layers === 5 && cOn.length === 5 && span.every(v => v > 1.7 && v < 2.3) && nOn.changed.indexOf('nonplanar_layers') >= 0 && nOff.changed.indexOf('nonplanar_layers') < 0, nOn.reason);
      check('...off, and on a flat-topped cube with it on, no line changes height as it is laid',
        nOff.ok && nCube.ok && curvedOf(mOff).length === 0 && curvedOf(mCube).length === 0 && !nCube.stats.nonplanar, '');
      const zSpeed = Math.max(...mOn.filter(m => m.e > 0 && m.zw && Math.hypot(m.x1 - m.x0, m.y1 - m.y0) > 0.1).map(m => m.f / 60 * Math.abs(m.z1 - m.z0) / Math.hypot(m.x1 - m.x0, m.y1 - m.y0)));
      const vMax = Math.max(...mOn.filter(m => m.e > 0 && cOn.includes(m.layer)).map(m => m.f / 60));
      check('...a curved line asks Z for no more than 60 % of the A1 mini\'s 20 mm/s, and is laid at no more than the Nonplanar speed, 60 mm/s (Z ' + zSpeed.toFixed(2) + ', XY ' + vMax.toFixed(1) + ')',
        zSpeed <= 12.01 && vMax <= 60.001, '');
      /* no move without plastic in a curved layer passes lower than what is already printed within 0.25 mm of its way */
      let worst = -9;
      const laid = m => m.e > 0 && Math.hypot(m.x1 - m.x0, m.y1 - m.y0) > 1e-6;          /* plastic laid along a way (not a prime standing still) */
      cOn.forEach(k => { const done = mOn.filter(m => laid(m) && m.layer === k - 1); let mine = [];
        mOn.forEach(m => { if (m.layer !== k) return; if (m.e > 0) { if (laid(m)) mine.push(m); return; } const d = Math.hypot(m.x1 - m.x0, m.y1 - m.y0); if (d < 1e-6) return;
          for (let i = 0; i <= 20; i++) { const t = i / 20, xx = m.x0 + (m.x1 - m.x0) * t, yy = m.y0 + (m.y1 - m.y0) * t, zz = m.z0 + (m.z1 - m.z0) * t;
            for (const q of done.concat(mine)) if (Math.abs(q.x1 - xx) < 0.25 && Math.abs(q.y1 - yy) < 0.25 && q.z1 - zz > worst) worst = q.z1 - zz; } }); });
      check('...and no travel in a curved layer runs into the plastic already there: every one clears what is under its way (by ' + (-worst).toFixed(2) + ' mm at the least)', worst <= 1e-6, '');
      /* each curved line laid beside lower ones, never riding over a higher one beside it (FILL LAID UPHILL; walls from the outside in) */
      let ride = 0, pts = 0;
      cOn.forEach(k => { const G = new Map(); mOn.filter(m => m.layer === k && laid(m)).forEach(m => { const cx = Math.floor(m.x1), cy = Math.floor(m.y1); pts++;
        let hi = -Infinity; for (let i = -1; i <= 1; i++) for (let j2 = -1; j2 <= 1; j2++) (G.get((cx + i) + ',' + (cy + j2)) || []).forEach(p => { const d = Math.hypot(p[0] - m.x1, p[1] - m.y1); if (d > 0.25 && d < 0.6 && p[2] > hi) hi = p[2]; });
        if (hi > m.z1 + 0.03) ride++; const key = cx + ',' + cy; if (!G.has(key)) G.set(key, []); G.get(key).push([m.x1, m.y1, m.z1]); }); });
      check('...every curved line is laid uphill of what is beside it: the nozzle rides over a higher neighbour at ' + ride + ' of ' + pts + ' points (under 1 %)', pts > 0 && ride < pts * 0.01, '');
      const rawP = nOn.ok ? L.text(await L.R.openZip(nOn.bytes).read('Metadata/plate_1.gcode')) : '';
      const firstCurved = Math.min(...cOn), flatUnder = [...new Set(mOn.filter(m => m.layer < firstCurved && m.layer >= firstCurved - 3 && m.e > 0).map(m => m.layer))];
      check('...the flat layers stop under them: the 3 flat layers before the first curved one have no top surface (' + flatUnder.length + ' of them printed)',
        flatUnder.length === 3 && !rawP.split('; CHANGE_LAYER').slice(firstCurved - 3, firstCurved).some(b => /; FEATURE: Top surface/.test(b)), '');
    }

    // RETRACTION TEST (nso-print-planner.js retractTest; the card's Retraction test row, Calibrate's sixth test)
    {
      const base = PRINT.settingsFromConfig(tpl);
      const CAL = require(path.join(ROOT, 'app-calibrate.js')), T = CAL.TESTS.find(t => t.id === 'retract');
      const plan = T.plan({ filament: 'pla' }, T.params({ filament: 'pla' }));
      const pcs = PRINT.pieceObjects(plan.pieces.map((p, i) => ({ name: p.name, file: p.name + '.stl', soup: Float32Array.from(p.soup), sourceId: 51 + i })), a1.bed);
      const rR = await PRINT.build(pcs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, PRINT.cleanSettings(Object.assign({}, base, plan.rows))) });
      const gl = rR.ok ? L.text(await L.R.openZip(rR.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
      let z = 0; const byBand = {};
      gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if (z > 0.3 && (m = /^G1 E-([\d.]+)/.exec(l))) { const b = Math.floor((z - 0.2 + 1e-6) / 4); byBand[b] = (byBand[b] || 0) + +m[1]; } });
      const marks = gl.filter(l => /^; NSO retraction test: /.test(l)).length;
      check('the retraction test: two towers 40 mm apart, 8 bands of 4 mm from 0.2 mm by 0.2 (' + JSON.stringify(rR.stats && rR.stats.retractTest && rR.stats.retractTest.map(b => b.value)) + '), each band\'s retractions that long, marked in the file',
        rR.ok && rR.stats.retractTest && rR.stats.retractTest.length === 8 && rR.stats.retractTest[0].value === 0.2 && rR.stats.retractTest[7].value === 1.6 && marks === 8 && byBand[1] > byBand[0] && byBand[6] > byBand[2], JSON.stringify([rR.reason, byBand]));
    }

    // THE WIPE STOPS AT A SHARP TURN (nso-print-planner.js wipePath): a stamped tag's digits - no wipe turning back over its own zigzag
    {
      const base = PRINT.settingsFromConfig(tpl), CAL = require(path.join(ROOT, 'app-calibrate.js'));
      const pcs = PRINT.pieceObjects([{ name: 'tag', file: 'tag.stl', soup: Float32Array.from(CAL.tagged(20, 20, 3, '1.05', 0.6, 0.4, null)), sourceId: 72 }], a1.bed);
      const rT = await PRINT.build(pcs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { timelapse: false }) });
      const gl = rT.ok ? L.text(await L.R.openZip(rT.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
      let z = 0, x = 0, y = 0, inW = false, sx = 0, sy = 0, wl = 0, wipes = 0, back = 0, turns = 0, pu = null, ft = '';
      gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
        if (/; WIPE_START/.test(l)) { inW = true; sx = x; sy = y; wl = 0; pu = null; }
        if ((m = /^G1 X([\d.]+) Y([\d.]+)/.exec(l))) { const nx = +m[1], ny = +m[2], d = Math.hypot(nx - x, ny - y);
          if (inW && d > 1e-6) { wl += d; const u = [(nx - x) / d, (ny - y) / d]; if (pu && !/wall/.test(ft) && u[0] * pu[0] + u[1] * pu[1] < Math.cos(50 * Math.PI / 180) - 1e-6) turns++; pu = u; } x = nx; y = ny; }
        if (/; WIPE_END/.test(l)) { inW = false; if (z >= 0.6 && z <= 1.0) { wipes++; if (Math.hypot(x - sx, y - sy) < 0.8 * wl) back++; } } });
      check('a wipe stops at a sharp turn: a stamped tag\'s digits (1.05) - ' + wipes + ' wipes on their layers, none off a fill turning more than 50 deg (' + turns + ' turns; a wall\'s wipe goes on round its loop), ' + back + ' ending much nearer its start than its length',
        rT.ok && wipes > 20 && turns === 0 && back <= 2, rT.reason);
    }

    // THE WIPE RISES (nso-print-planner.js WIPE_LIFT_MM): up 0.2 over its length, and the nozzle back down to the layer before any line
    {
      const base = PRINT.settingsFromConfig(tpl), CAL = require(path.join(ROOT, 'app-calibrate.js'));
      const run = async st => { const pcs = PRINT.pieceObjects([{ name: 'tag', file: 'tag.stl', soup: Float32Array.from(CAL.tagged(20, 20, 3, '1.05', 0.6, 0.4, null)), sourceId: 73 }], a1.bed);
        const r = await PRINT.build(pcs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { timelapse: false }, st) });
        const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'), body = gl.slice(gl.indexOf('; MACHINE_START_GCODE_END'), gl.indexOf('; MACHINE_END_GCODE_START'));
        let zl = 0, zc = 0, inW = false, w0 = 0, rises = [], off = 0;
        body.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zl = +m[1];
          if (/; WIPE_START/.test(l)) { inW = true; w0 = zc; } if (/; WIPE_END/.test(l)) { inW = false; rises.push(+(zc - w0).toFixed(3)); }
          if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) zc = +m[1];
          if (/^G1 X.* E[\d.]/.test(l) && zl > 0.25 && Math.abs(zc - zl) > 1e-6) off++; });
        return { r, rises, off }; };
      const a = await run({}), b = await run({ zHop: 0 });
      check('a wipe rises 0.2 mm over its length (' + a.rises.filter(v => Math.abs(v - 0.2) < 1e-6).length + ' of ' + a.rises.length + ' wipes), and every line is laid back at its layer\'s height (' + a.off + ' not) - with no z hop too (' + b.off + ')',
        a.r.ok && b.r.ok && a.rises.length > 20 && a.rises.every(v => Math.abs(v - 0.2) < 1e-6 || v === 0) && a.rises.filter(v => Math.abs(v - 0.2) < 1e-6).length > a.rises.length * 0.9 && a.off === 0 && b.off === 0, JSON.stringify([a.rises.slice(0, 8), a.off, b.off]));
    }

    // A GAP RUN IN LINE IS ONE MOVE (nso_slicer.js variableRuns/inLine): the max flow bar's cup wall gap, not 0.1 mm steps
    {
      const base = PRINT.settingsFromConfig(tpl), CAL = require(path.join(ROOT, 'app-calibrate.js'));
      const T = CAL.TESTS.find(t => t.id === 'maxflow'), pl = T.plan({ base: { maxFlow: 12 } }, { start: 6, step: 1, bands: 10 });
      /* the bar as it was (a 1.2 mm cup wall, a gap between its two loops): the bar itself is two lines now, with no gap (2026-12-06) */
      const pcs = PRINT.pieceObjects(pl.pieces.map((p, i) => ({ name: p.name, file: 'mf.stl', soup: Float32Array.from(CAL.cup(100, 14, 30, 1.2, 0.6)), sourceId: 90 + i })), a1.bed);
      const rM = await PRINT.build(pcs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { timelapse: false }, pl.rows, { layer: base.layer, lwOuter: base.lwOuter }) });      /* the bar's own layer and line, not the track's (maxflowGeom, 2026-12-13) */
      const gl = L.text(await L.R.openZip(rM.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, ft = '', gapMoves = 0, short = 0, px = null, py = null;
      gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
        if ((m = /^G1 X([\d.]+) Y([\d.]+)/.exec(l))) { const x = +m[1], y = +m[2]; if (z === 10 && ft === 'Gap infill' && / E[\d.]/.test(l)) { gapMoves++; if (Math.hypot(x - px, y - py) < 0.5) short++; } px = x; py = y; } });
      check('a gap run in line is one move: a 1.2 mm cup wall\'s gap (the old max flow bar), ' + gapMoves + ' gap infill moves on a layer (2,207 when every 0.1 mm step was one), ' + short + ' under 0.5 mm (its ends, where the gap closes); the file ' + (gl.join('\n').length / 1e6).toFixed(2) + ' MB',
        rM.ok && gapMoves > 0 && gapMoves < 40 && short <= 12, JSON.stringify([gapMoves, short]));
    }

    // SMALL PERIMETERS (small_perimeter_speed / _threshold): a tag's digit loops slowed when the threshold is set; Bambu's 0 is off
    {
      const base = PRINT.settingsFromConfig(tpl), CAL = require(path.join(ROOT, 'app-calibrate.js'));
      const run = async st => { const pcs = PRINT.pieceObjects([{ name: 'tag', file: 'tag.stl', soup: Float32Array.from(CAL.tagged(20, 20, 3, '1.05', 0.6, 0.4, null)), sourceId: 74 }], a1.bed);
        const r = await PRINT.build(pcs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { timelapse: false, speedRamp: 0 }, st) });
        const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, f = 0, ft = ''; const vs = [];
        gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1]; if ((m = /^G1 F([\d.]+)/.exec(l))) f = +m[1];
          if (z === 0.8 && ft === 'Outer wall' && /^G1 X.* E[\d.]/.test(l)) vs.push(f / 60); });
        return { r, top: Math.max(...vs), slow: vs.filter(v => v <= 40 + 1e-6).length, n: vs.length }; };
      const off = await run({}), on = await run({ smallPerimR: 5, smallPerimSpeed: 20 });
      check('Small perimeters: Bambu\'s threshold 0 leaves a tag\'s digit walls at the walls\' speed (' + off.slow + ' outer-wall moves at 40 mm/s or under); up to 5 mm at 20 %, the digits\' at a fifth of the outer wall\'s 200 (' + on.slow + ' of ' + on.n + ', the plate\'s own wall still ' + on.top.toFixed(0) + ') - and the row writes small_perimeter_threshold',
        off.r.ok && on.r.ok && off.slow === 0 && on.slow > 20 && on.top > 60 && on.r.changed.indexOf('small_perimeter_threshold') >= 0, JSON.stringify([off.slow, on.slow, on.n]));
    }

    // IRONING (nso_slicer.js IRONING; Quality > Ironing): the dome's top ironed, flat and curved
    {
      const base = PRINT.settingsFromConfig(tpl);
      const stlSoup = f => { const b = fs.readFileSync(f), n = b.readUInt32LE(80), a = new Float32Array(n * 9); for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) a[i * 9 + k] = b.readFloatLE(84 + i * 50 + 12 + k * 4); return a; };
      const dome = PRINT.pieceObjects([{ name: 'dome', file: 'nonplanar_dome.stl', soup: stlSoup(path.join(ROOT, 'models/nonplanar/nonplanar_dome.stl')), sourceId: 41 }], a1.bed);
      const ironOf = async r => { const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : []; let f = '', x = 0, y = 0, layer = 0; const out = { n: 0, zs: new Set(), epm: [], lastFeat: [] };
        const N = gl.filter(l => /^; CHANGE_LAYER/.test(l)).length;
        gl.forEach(l => { if (/^; CHANGE_LAYER/.test(l)) layer++; let m; if ((m = /^; FEATURE: (.*)$/.exec(l))) { f = m[1]; if (layer === N && out.lastFeat[out.lastFeat.length - 1] !== f) out.lastFeat.push(f); }
          if (!(m = /^G1 (.*)/.exec(l))) return; const d = {}; m[1].split(';')[0].trim().split(/\s+/).forEach(t => { if ('XYZE'.includes(t[0])) d[t[0]] = +t.slice(1); });
          const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y, len = Math.hypot(nx - x, ny - y);
          if (f === 'Ironing' && d.E > 0) { out.n++; if (d.Z != null) out.zs.add(d.Z); if (len > 0.05) out.epm.push(d.E / len); } x = nx; y = ny; });
        out.epm.sort((p, q) => p - q); out.med = out.epm[out.epm.length >> 1]; return out; };
      const i0 = await ironOf(await PRINT.build(dome, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) }));
      const rT = await PRINT.build(dome, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { ironType: 'top', ironFlow: 10, ironSpacing: 0.15 }) });
      const iT = await ironOf(rT);
      const want = 0.10 * 0.2 * 0.15 / (Math.PI * 0.875 * 0.875);           /* 10 % of a 0.2 x 0.15 line, per mm of 1.75 filament */
      check('ironing: off, no Ironing; Top surfaces, the tops ironed at 10 % of a 0.15-wide line (' + (iT.med || 0).toFixed(5) + ' mm of filament a mm, ' + want.toFixed(5) + ' wanted), after the top surface; the row writes ironing_type',
        i0.n === 0 && iT.n > 50 && Math.abs(iT.med / want - 1) < 0.15 && iT.lastFeat.indexOf('Ironing') > iT.lastFeat.indexOf('Top surface') && rT.changed.indexOf('ironing_type') >= 0, rT.reason);
      const iC = await ironOf(await PRINT.build(dome, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { ironType: 'top', npOn: true }) }));
      /* (each part ironed at its own flow and speed: Calibrate's ironing cards, 2026-12-24) */
      { const bk = (x0) => { const v = [[x0, 0, 0], [x0 + 12, 0, 0], [x0 + 12, 12, 0], [x0, 12, 0], [x0, 0, 1], [x0 + 12, 0, 1], [x0 + 12, 12, 1], [x0, 12, 1]], t = []; [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => t.push(...v[i]))); return new Float32Array(t); };
        const rI = await PRINT.build(PRINT.pieceObjects([[-20, 5, 20], [8, 20, 45]].map((q, i) => ({ name: 'iron' + i, soup: bk(q[0]), sourceId: 700 + i, printOver: { ironType: 'topmost', ironFlow: q[1], ironSpeed: q[2], ironSpacing: 0.15 } })), a1.bed), { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
        const got = {}; let ob = '', ft = '', x = 0, y = 0, f = 0;
        (rI.ok ? L.text(await L.R.openZip(rI.bytes).read('Metadata/plate_1.gcode')).split('\n') : []).forEach(l => { let m; if ((m = /^; OBJECT_ID: (\d+)/.exec(l))) ob = m[1]; if ((m = /^; FEATURE: (.*)/.exec(l))) ft = m[1].trim(); if (!/^G1 /.test(l)) return; if ((m = / F([\d.]+)/.exec(l))) f = +m[1];
          if (!(m = /^G1 X([-\d.]+) Y([-\d.]+)(?: E([\d.]+))?/.exec(l))) return; const d = Math.hypot(+m[1] - x, +m[2] - y); if (ft === 'Ironing' && +m[3] > 0 && d > 5) { const q = got[ob] || (got[ob] = { e: 0, d: 0, v: {} }); q.e += +m[3]; q.d += d; q.v[Math.round(f / 60)] = 1; } x = +m[1]; y = +m[2]; });
        const q = Object.keys(got).sort().map(k => got[k]);
        check('...two parts each ironed at its own flow and speed: 5 % at 20 mm/s and 20 % at 45', q.length === 2 && Math.abs(q[1].e / q[1].d / (q[0].e / q[0].d) - 4) < 0.05 && Object.keys(q[0].v).join() === '20' && Object.keys(q[1].v).join() === '45', JSON.stringify([rI.reason, q])); }
      /* (a curved layer in a pattern with no one direction is laid whole, not cut to its longest line's strokes) */
      { const fillOf = async (pt) => { const r2 = await PRINT.build(dome, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { npOn: true, topSurf: pt, solidSurf: pt }) }); let ft = '', e = 0; (r2.ok ? L.text(await L.R.openZip(r2.bytes).read('Metadata/plate_1.gcode')).split('\n') : []).forEach(l => { let m; if ((m = /^; FEATURE: (.*)/.exec(l))) ft = m[1].trim(); else if (ft === 'Top surface' && (m = /^G1 X\S+ Y\S+.* E([\d.]+)/.exec(l))) e += +m[1]; }); return e; };
        const st = await fillOf('monotonicline'), hb = await fillOf('hilbertcurve'), ch = await fillOf('chevron');
        check('...a curved top in Hilbert curve or chevron is as full as in straight lines (' + (hb / st).toFixed(2) + ', ' + (ch / st).toFixed(2) + ' of their plastic)', st > 0 && Math.abs(hb / st - 1) < 0.1 && Math.abs(ch / st - 1) < 0.1, JSON.stringify([st, hb, ch])); }
      check('...with nonplanar layers the curved top is ironed along its curve: the ironing lines change height as they go (' + iC.zs.size + ' heights), last on the top layer (' + iC.lastFeat.join(' > ') + ')',
        iC.n > 50 && iC.zs.size > 100 && iC.lastFeat[iC.lastFeat.length - 1 - (iC.lastFeat[iC.lastFeat.length - 1] === 'Custom' ? 1 : 0)] === 'Ironing', '');
      const iK = await ironOf(await PRINT.build(dome, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { ironType: 'topmost', ironPattern: 'concentric' }) }));
      check('...Topmost surface irons only the last layer, and Concentric lays rings (' + iK.n + ' moves)', iK.n > 20 && iK.n < iT.n, '');
    }

    // WAVE OVERHANGS (nso_slicer.js waveZoneOf; Quality > Overhangs): a cantilever grown out from its held edge, a bridge left a bridge
    {
      const bxT = (x0, x1, y0, y1, z0, z1) => { const c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], t = []; const q = (a, b, cc, d) => t.push(...a, ...b, ...cc, ...a, ...cc, ...d);
        const P = (k, z) => [c[k][0], c[k][1], z];
        q(P(0, z0), P(3, z0), P(2, z0), P(1, z0)); q(P(0, z1), P(1, z1), P(2, z1), P(3, z1));
        for (let k = 0; k < 4; k++) { const j = (k + 1) % 4; q(P(k, z0), P(j, z0), P(j, z1), P(k, z1)); }
        return t; };
      /* a T: a 10 mm column 5 mm tall, a 30 x 10 slab on it - 10 mm straight out each side, over nothing; and a doorway: two pillars, a roof across */
      const tee = PRINT.pieceObjects([{ name: 'tee', file: 'tee.stl', soup: Float32Array.from([...bxT(-5, 5, -5, 5, 0, 5), ...bxT(-15, 15, -5, 5, 5, 7)]), sourceId: 21 }], a1.bed);
      const dw = PRINT.pieceObjects([{ name: 'door', file: 'door.stl', soup: Float32Array.from([...bxT(-15, -9, -5, 5, 0, 5), ...bxT(9, 15, -5, 5, 0, 5), ...bxT(-15, 15, -5, 5, 5, 7)]), sourceId: 22 }], a1.bed);
      const tOn = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true }) });
      const tOff = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
      const dOn = await PRINT.build(dw, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true }) });
      const dOff = await PRINT.build(dw, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
      const dWB = await PRINT.build(dw, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveBridges: true }) });
      const t5 = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveSpeed: 5, waveSpacing: 0.5, waveFlow: 0.1, waveFan: 80 }) });
      check('wave overhangs: a T and a doorway slice with it on, the T with it off; the row writes Studio\'s wave_overhangs 1, and nothing when off',
        tOn.ok && tOff.ok && dOn.ok && tOn.changed.indexOf('wave_overhangs') >= 0 && tOff.changed.indexOf('wave_overhangs') < 0 &&
          PRINT.cleanSettings({ waveOverhangs: true }).waveOverhangs === true && PRINT.cleanSettings({}).waveOverhangs === false, [tOn.reason, tOff.reason, dOn.reason].join(' | '));
      if (tOn.ok && tOff.ok && dOn.ok) {
        /* each extruding move of a layer: its feature and where it lies (x from the bed's centre of the part) */
        const movesAt = async (r, zt) => { const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n');
          let z = 0, ft = '', x = null, y = null; const out = [];
          gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; else if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
            if (!/^G1 /.test(l)) return; const d = {}; l.split(';')[0].replace(/([XYE])(-?\.?[\d.]+)/g, (a, k, v) => { d[k] = +v; return a; });
            const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
            if (Math.abs(z - zt) < 1e-6 && d.E > 0 && x != null && (d.X != null || d.Y != null)) out.push({ ft, x0: x, x1: nx, len: Math.hypot(nx - x, ny - y) });
            x = nx; y = ny; });
          return out; };
        const cx = a1.bed ? null : null;
        /* FLOOR LAYERS (waveFloorPaths): the fill over the waves starts at the held edge and works out - the owner's PETG ladder curled up when it
           started at the tip (2026-12-03) - for the 2 layers over them; Floor fan / speed rows on those layers only */
        const runs = async (r, zt, feat) => { const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, ft = '', x = null, y = null, cur = null, fan = null; const out = [], fans = new Set(), speeds = new Set(); let f = 0;
          gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; else if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1]; else if ((m = /^M106 S(\d+)/.exec(l))) fan = +m[1];
            if (!/^G1 /.test(l)) return; const d = {}; l.split(';')[0].replace(/([XYEF])(-?\.?[\d.]+)/g, (a, k, v) => { d[k] = +v; return a; }); if (d.F != null) f = d.F;
            const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y, on = Math.abs(z - zt) < 1e-6 && ft === feat && d.E > 0 && x != null && (d.X != null || d.Y != null);
            if (on) { if (!cur) { cur = { a: [x, y] }; out.push(cur); } cur.b = [nx, ny]; fans.add(fan); speeds.add(f); } else if (d.X != null || d.Y != null) cur = null;
            x = nx; y = ny; });
          return { runs: out, fans: [...fans], speeds: [...speeds] }; };
        const fl1 = await runs(tOn, 5.4, 'Internal solid infill'), fl2 = await runs(tOn, 5.6, 'Internal solid infill');
        const outward = rr => rr.runs.length > 0 && rr.runs.filter(q => Math.abs(q.a[0] - q.b[0]) > 3).every(q => Math.abs(q.a[0] - mid0) < Math.abs(q.b[0] - mid0));
        const mid0 = (await movesAt(tOn, 5.2)).reduce((a, m, k, arr) => a + m.x0 / arr.length, 0);
        check('...the floor layers over the waves (2) lay their fill from the column out to the slab\'s ends, the free tips last: ' + JSON.stringify(fl1.runs.map(q => [q.a[0] - mid0, q.b[0] - mid0].map(v => +v.toFixed(1)))),
          outward(fl1) && outward(fl2), JSON.stringify([fl1.runs, fl2.runs]));
        const tF = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveFloorFan: 40, waveFloorSpeed: 20 }) });
        const ff1 = await runs(tF, 5.4, 'Internal solid infill'), ff3 = await runs(tF, 5.8, 'Internal solid infill');
        check('...Floor fan 40 % and Floor speed 20: the floor layers\' fill over the waves at S102 and F1200 at most; the layer after them the profile\'s (' + JSON.stringify([ff1.fans, ff1.speeds, ff3.fans]) + ')',
          tF.ok && ff1.fans.length === 1 && ff1.fans[0] === 102 && Math.max(...ff1.speeds) <= 1200 && (ff3.runs.length === 0 || ff3.fans.indexOf(102) < 0) && tF.changed.indexOf('wave_overhang_floor_fan_speed') >= 0, '');
        /* FLOOR FILL BEFORE WALLS (wave_overhang_floor_fill_first): the floor layer's fill over the waves goes before its walls */
        {
          const featsAt = async (r, zt) => { const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0; const fs = [];
            gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if (Math.abs(z - zt) < 1e-6 && (m = /^; FEATURE: (.*)$/.exec(l))) fs.push(m[1]); }); return fs; };
          const tFF = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveFloorFillFirst: true }) });
          const fFirst = await featsAt(tFF, 5.4), fOff = await featsAt(tOn, 5.4);
          check('...Floor fill before walls: the first floor layer starts with its fill over the waves, the walls after (' + JSON.stringify([fFirst.slice(0, 3), fOff.slice(0, 3)]) + '); off, the walls first as before; the row writes wave_overhang_floor_fill_first 1',
            tFF.ok && /infill|Bridge/i.test(fFirst[0]) && !/infill/i.test(fOff[0]) && fFirst.some(f => /wall/i.test(f)) && tFF.changed.indexOf('wave_overhang_floor_fill_first') >= 0, tFF.reason);
        }
        /* TRACE WAVE OUTLINE off (wave_overhang_outline 0): the wave layer has no strand along the shelf's free edges, only its fronts */
        {
          const tNo = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveOutline: false }) });
          const wOn = (await movesAt(tOn, 5.2)).filter(m => m.ft === 'Overhang wall'), wNo = (await movesAt(tNo, 5.2)).filter(m => m.ft === 'Overhang wall');
          /* the rim runs along the shelf's length (x); the fronts across it (y) */
          const along = ms => ms.filter(m => Math.abs(m.x1 - m.x0) > 3).length;
          check('...Trace wave outline off: no strand along the shelf\'s free edges (' + along(wOn) + ' with it, ' + along(wNo) + ' without), the fronts as they were; the row writes wave_overhang_outline 0',
            tNo.ok && along(wOn) > 0 && along(wNo) === 0 && tNo.changed.indexOf('wave_overhang_outline') >= 0, tNo.reason);
        }
        /* A FLOOR OVER WAVES IS SOLID: with 4 floor layers the fourth (past the 3 bottom shells) is solid over the waves, not sparse */
        {
          const t4 = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveFloorLayers: 4 }) });
          const at = await movesAt(t4, 6.0), cx = (Math.min(...at.map(m => m.x0)) + Math.max(...at.map(m => m.x0))) / 2, over = at.filter(m => Math.min(m.x0, m.x1) > cx + 6 || Math.max(m.x0, m.x1) < cx - 6);
          check('...4 floor layers: the fourth, past the bottom shell, is solid over the waves - no sparse infill there (' + [...new Set(over.map(m => m.ft))].join(', ') + ')',
            t4.ok && over.length > 0 && !over.some(m => m.ft === 'Sparse infill'), t4.reason);
        }
        /* FLOOR FILL ALONG THE WAVES: the floor layers' solid lines over the waves run the fronts' way (across the slab: y on the tee), not at 45 deg */
        {
          const tA = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveFloorAlong: true }) });
          const dirs = async (r, zt) => { const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, f = '', x = null, y = null; const out = [];
            gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; else if ((m = /^; FEATURE: (.*)$/.exec(l))) f = m[1]; if (!/^G1 /.test(l)) return;
              const d = {}; l.split(';')[0].replace(/([XYE])(-?\.?[\d.]+)/g, (a2, k, v) => { d[k] = +v; return a2; }); const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
              if (Math.abs(z - zt) < 1e-6 && f === 'Internal solid infill' && d.E > 0 && x != null && Math.hypot(nx - x, ny - y) > 3) out.push(Math.abs(Math.atan2(ny - y, nx - x)) * 180 / Math.PI); x = nx; y = ny; }); return out; };
          const a4 = await dirs(tA, 5.4), a0 = await dirs(tOn, 5.4), along = v => v.filter(a2 => Math.abs(a2 - 90) < 3).length / Math.max(1, v.length);
          check('...Floor fill along the waves: the floor layer\'s solid lines run across the slab with the waves (' + Math.round(along(a4) * 100) + ' % of them, ' + Math.round(along(a0) * 100) + ' % without); the row writes wave_overhang_floor_along_waves',
            tA.ok && along(a4) > 0.8 && along(a0) < 0.3 && tA.changed.indexOf('wave_overhang_floor_along_waves') >= 0, tA.reason);
        }
        /* WAVE CAP (wave_overhang_cap): the wave layer covers the column's top as waves too - nothing but waves on it, from the column's middle out */
        {
          const tC = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true }) });
          const mc = await movesAt(tC, 5.2), feats = [...new Set(mc.map(m => m.ft))], xs = mc.map(m => m.x1), cx = (Math.min(...xs) + Math.max(...xs)) / 2;
          check('...Wave cap over the post: the wave layer is waves only (' + feats.join(', ') + '), over the column\'s top as well, starting in its middle; the row writes wave_overhang_cap',
            tC.ok && feats.length === 1 && feats[0] === 'Overhang wall' && Math.abs(mc[0].x1 - cx) < 4 && tC.changed.indexOf('wave_overhang_cap') >= 0, tC.reason);
        }
        /* ...and on a post with one straight edge (the 30 mm reach, a 0.6 mm plate) the cap is the waves' own band carried back over the post:
           straight strands from the post's back edge to the tip, every one a spacing from the last across the joint */
        {
          const stl = f => { const bb = fs.readFileSync(f), n = bb.readUInt32LE(80), a3 = new Float32Array(n * 9); for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) a3[i * 9 + k] = bb.readFloatLE(84 + i * 50 + 12 + k * 4); return a3; };
          const thin = PRINT.pieceObjects([{ name: 'thin', file: 'thin.stl', soup: stl(path.join(ROOT, 'models/wave-reach/wave_reach_30_thin.stl')), sourceId: 61 }], a1.bed);
          const tS = await PRINT.build(thin, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveOutline: false, waveSpacing: 0.35, waveFlow: 0.15 }) });
          const ms = await movesAt(tS, 5.2), xs = [...new Set(ms.map(m => m.x1.toFixed(3)))].map(Number).sort((p2, q2) => p2 - q2);
          /* (the first strand: along the back edge itself, closer - the owner, 2026-12-18: "a gap at the back edge of the pillar") */
          const gaps = xs.slice(1).map((v, i) => v - xs[i]), even = gaps.slice(1).every(gp => Math.abs(gp - 0.35) < 0.02) && gaps[0] > 0.02 && gaps[0] <= 0.35 + 0.02;
          check('...the cap on a straight-edged post: one band of straight strands from the post\'s back edge to the tip (' + xs.length + ' strands, ' + (xs[xs.length - 1] - xs[0]).toFixed(1) + ' mm), every one 0.35 from the last across the joint, the first along the edge itself ' + gaps[0].toFixed(3) + ' from the next',
            tS.ok && even && xs.length > 90 && [...new Set(ms.map(m => m.ft))].join() === 'Overhang wall', JSON.stringify([gaps.filter(gp => Math.abs(gp - 0.35) >= 0.02).slice(0, 5), [...new Set(ms.map(m => m.ft))]]));
          /* THE LAYER HOOK BLOCKS off: no timelapse photo and no clog check in any layer, and no mid-layer retraction for them */
          const tT = await PRINT.build(thin, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveOutline: false }) });
          const tTon = await PRINT.build(thin, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveOutline: false, timelapse: true }) });
          const glT = L.text(await L.R.openZip(tT.bytes).read('Metadata/plate_1.gcode')).split('\n'), bodyT = glT.slice(glT.indexOf('; MACHINE_START_GCODE_END'));
          let inWave = false, laid = false, waveRetracts = 0; bodyT.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { inWave = Math.abs(+m[1] - 5.2) < 1e-6; laid = false; return; } if (inWave && /^G1 X.* E[\d.]/.test(l)) laid = true; if (inWave && laid && /^G1 .*E-/.test(l)) waveRetracts++; });
          check('...Timelapse & clog-check blocks off (the default since 2026-12-07): no photo and no clog check in any layer (' + bodyT.filter(l => /SKIPTYPE: (timelapse|head_wrap_detect)|^\s*G39(\.\d)? /.test(l)).length + ' lines), the wave layer one run, no retraction once it starts (' + waveRetracts + '); nothing written for it; ticked, the row writes nso_layer_hook_blocks = 1 and the blocks are back',
            tT.ok && !bodyT.some(l => /SKIPTYPE: (timelapse|head_wrap_detect)|^\s*G39(\.\d)? /.test(l)) && waveRetracts === 0 && tT.changed.indexOf('nso_layer_hook_blocks') < 0 &&
              tTon.ok && tTon.changed.indexOf('nso_layer_hook_blocks') >= 0 && /SKIPTYPE: timelapse/.test(L.text(await L.R.openZip(tTon.bytes).read('Metadata/plate_1.gcode'))), tT.reason);
          /* FLOOR GRID SPACING (wave_overhang_floor_grid_spacing): the floors over the waves a spaced grid - ribs from the post out, then ties */
          const tG = await PRINT.build(thin, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveOutline: false, waveFloorGrid: 2, timelapse: false }) });
          const glG = L.text(await L.R.openZip(tG.bytes).read('Metadata/plate_1.gcode')).split('\n');
          const longAt = zt => { let z = 0, x = null, y = null, ft = '', wipeAfterRib = 0, lastRib = false; const out = [];
            glG.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { z = +m[1]; return; } if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1]; if (Math.abs(z - zt) > 1e-6) return;
              if (/WIPE_START/.test(l) && lastRib) wipeAfterRib++;
              if ((m = /^G1 X([\d.]+) Y([\d.]+)( E([\d.]+))?/.exec(l))) { const nx = +m[1], ny = +m[2]; lastRib = false;
                if (m[4] && ft === 'Internal solid infill' && x != null && Math.hypot(nx - x, ny - y) > 15) { out.push({ x0: x, y0: y, x1: nx, y1: ny }); lastRib = true; } x = nx; y = ny; } });
            return { out, wipeAfterRib }; };
          const rb = longAt(5.4), ti = longAt(5.6);
          const ribsOk = rb.out.length >= 8 && rb.out.every(r => Math.abs(r.y1 - r.y0) < 1e-3 && r.x0 < 96 && r.x1 > 120) && Math.abs(rb.out[0].y0 - 100) <= 1.5;
          const tiesOk = ti.out.length >= 12 && ti.out.every(r => Math.abs(r.x1 - r.x0) < 1e-3) && ti.out.every((r, i) => !i || r.x0 > ti.out[i - 1].x0);
          check('...Floor grid spacing 2: the first floor over the waves is ribs 2 mm apart, each from back over the post out to the tip, the middle first (' + rb.out.length + '), no wipe back along one; the next floor ties along the post edge, from the post out (' + ti.out.length + '); the row writes its key',
            tG.ok && ribsOk && tiesOk && rb.wipeAfterRib === 0 && tG.changed.indexOf('wave_overhang_floor_grid_spacing') >= 0, JSON.stringify([rb.out.slice(0, 3), ti.out.slice(0, 3), rb.wipeAfterRib]));
          /* THE BAND ALONE (models/wave-reach band_*): two posts, each its own straight cap; the weld laid once; one side carried across; speed steps */
          const band = async (name, extra) => { const pcs = PRINT.pieceObjects([{ name, file: name + '.stl', soup: stl(path.join(ROOT, 'models/wave-reach/' + name + '.stl')), sourceId: 62 }], a1.bed);
            const r = await PRINT.build(pcs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveOutline: false, timelapse: false }, extra) });
            const lines = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, f = 0; const st = [];
            lines.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if (Math.abs(z - 5.2) > 1e-6) return; if ((m = /^G1 F(\d+)/.exec(l))) f = +m[1];
              if ((m = /^G1 X([\d.]+) Y([\d.]+) E([\d.]+)/.exec(l))) st.push({ x: +m[1], y: +m[2], e: +m[3], v: f / 60 }); });
            return { r, st }; };
          const j8 = await band('band_join_8', { waveBridges: true, waveOneSide: false }), xs8 = [...new Set(j8.st.map(q => q.x.toFixed(3)))].map(Number).sort((a, b) => a - b);
          const gaps8 = xs8.slice(1).map((x, i) => x - xs8[i]), allLines8 = j8.st.length === xs8.length;
          check('the band alone, two posts 8 mm apart: one straight strand to every 0.35 mm across both posts and the gap (' + xs8.length + '), none laid twice where the two bands meet, the smallest gap ' + Math.min(...gaps8).toFixed(3),
            j8.r.ok && allLines8 && Math.min(...gaps8) > 0.2 && Math.max(...gaps8) < 0.36, JSON.stringify(gaps8.filter(gp => gp < 0.34 || gp > 0.36)));
          /* ...a front that turns a corner stays whole: its two straight legs are not taken for two bands meeting (a two-point leg's "middle" was its end) */
          const co = await band('band_corner_out', {}), cx0 = Math.min(...co.st.map(q => q.x)), cy0 = Math.min(...co.st.map(q => q.y)), right = co.st.filter(q => q.x > cx0 + 14 && q.y < cy0 + 8).length;
          check('...round a post\'s outside corner: the fronts turn it, both legs laid (' + right + ' strand ends beside the post, out past its side)', co.r.ok && right > 8, JSON.stringify(co.st.length));
          const s16 = await band('band_span_16', { waveBridges: true, waveOneSide: true }), sx = s16.st.map(q => q.x);
          const heldE = s16.st.filter(q => q.x < 96 || q.x > 112.4).map(q => q.e), airE = s16.st.filter(q => q.x > 96.4 && q.x < 112).map(q => q.e);
          check('...Waves from one side, 16 mm span: one run from the big column\'s back edge across the gap and on over the small column (' + sx.length + ' strands, always outward), filled to the gap over both columns, hung over the gap',
            s16.r.ok && sx.every((x, i) => !i || x > sx[i - 1]) && sx[sx.length - 1] > 114 && Math.max(...heldE) < Math.min(...airE) * 0.6, JSON.stringify([sx.slice(-3), Math.max(...heldE), Math.min(...airE)]));
          /* ...SLOW AT THE TURNS: each strand's first and last 3 mm at 2 mm/s, its middle at the wave's 8 - straight on, no travel between */
          const tr = await band('band_reach_40', { waveSpeed: 8, waveTurnLen: 3, waveTurnSpeed: 2 });
          const glTurn = L.text(await L.R.openZip(tr.r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let zz = 0, f2 = 0, px2 = null, py2 = null; const segsT = []; let nulls = 0;
          glTurn.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zz = +m[1]; if (Math.abs(zz - 5.2) > 1e-6) return; if ((m = /^G1 F(\d+)/.exec(l))) f2 = +m[1];
            if ((m = /^G1 X([\d.]+) Y([\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2]; if (/ E[\d.]/.test(m[3])) segsT.push({ L: Math.hypot(x - px2, y - py2), v: f2 / 60, x }); else if (px2 === x && py2 === y) nulls++; px2 = x; py2 = y; } });
          const air = segsT.filter(q => q.x > 96.5), slow = air.filter(q => q.v === 2), fast = air.filter(q => q.v === 8);
          check('...Slow at the turns 3 mm at 2 mm/s, the wave at 8: every strand out in the air laid 2 mm/s for its 3 mm ends (' + slow.length + ' ends), 8 in its middle (' + fast.length + '), no travel of nothing between (' + nulls + ')',
            tr.r.ok && slow.length > 150 && fast.length > 70 && slow.every(q => Math.abs(q.L - 3) < 1e-3) && nulls === 0 && tr.r.changed.indexOf('wave_overhang_turn_length') >= 0, JSON.stringify([slow.length, fast.length, nulls]));
          /* ...COAST AT THE TURNS (the owner watching, 2026-12-21: a pile at the turn "squished up as the wave came to make the turn"): each
             front's last 0.5 mm laid with next to nothing fed, the rest as it was; off, not a line of the file changed */
          const coA = await band('band_reach_40', { waveCoast: 0.5 }), coB = await band('band_reach_40', {});
          const glCo = L.text(await L.R.openZip(coA.r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let zc = 0, pxc = null, pyc = null; const segC = [];
          glCo.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zc = +m[1]; if (Math.abs(zc - 5.2) > 1e-6) return;
            if ((m = /^G1 X([\d.]+) Y([\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2], e = / E([\d.]+)/.exec(m[3]); if (e) segC.push({ L: Math.hypot(x - pxc, y - pyc), e: +e[1], x }); pxc = x; pyc = y; } });
          const airC = segC.filter(q => q.x > 96.5 && q.L > 0.1), tails = airC.filter(q => Math.abs(q.L - 0.5) < 1e-3 && q.e / q.L < 0.002), bodies = airC.filter(q => q.L > 5 && q.e / q.L > 0.02);
          check('...Coast at the turns 0.5 mm: ' + bodies.length + ' fronts out in the air, ' + tails.length + ' of them ending in 0.5 mm with next to nothing fed',
            coA.r.ok && bodies.length > 70 && tails.length === bodies.length && coA.r.changed.indexOf('wave_overhang_coast') >= 0 && coB.r.changed.indexOf('wave_overhang_coast') < 0, JSON.stringify([bodies.length, tails.length]));
          /* ...a ROUND post stays a post: no layer under the band laid as a wave cap over a sliver of nothing (the owner, 2026-12-07: an overhang
             wall half way up band_round's post) */
          const rd = await band('band_round', {}), glR = L.text(await L.R.openZip(rd.r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let zR = 0, fR = ''; const hangZ = new Set();
          glR.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zR = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) fR = m[1]; if (fR === 'Overhang wall' && /^G1 X.* E[\d.]/.test(l)) hangZ.add(zR); });
          check('...a round post: the waves on the band\'s layer only (' + [...hangZ].join(', ') + '), none buried in the post below', rd.r.ok && hangZ.size === 1 && hangZ.has(5.2), JSON.stringify([...hangZ]));
          /* ...TIE EACH WAVE ABOVE: after each front a bead a layer up over its joint with the one before, then down for the next; the layer
             over a two-layer band leaves what the ties laid */
          const tieB = await band('band_double_30', { waveTie: true, waveSpeed: 6 }), glTi = L.text(await L.R.openZip(tieB.r.bytes).read('Metadata/plate_1.gcode')).split('\n');
          let zT = 0, zH = 0; const lowX = [], highX = [];
          glTi.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { zT = +m[1]; zH = zT; } if (Math.abs(zT - 5.2) > 1e-6) return; if ((m = /^G1 Z([\d.]+)$/.exec(l))) zH = +m[1];
            if ((m = /^G1 X([\d.]+) Y[\d.]+ E([\d.]+)$/.exec(l)) && +m[1] > 96.3) (Math.abs(zH - 5.4) < 1e-6 ? highX : lowX).push(+m[1]); });
          const between = highX.filter(x => lowX.some(a => Math.abs(x - a - 0.175) < 0.01) && lowX.some(a => Math.abs(a - x - 0.175) < 0.01)).length;
          const d30 = await band('band_double_30', { waveTie: true }), glD = L.text(await L.R.openZip(d30.r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let zD = 0; const xs54 = [];
          glD.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zD = +m[1]; if (Math.abs(zD - 5.4) < 1e-6 && (m = /^G1 X([\d.]+) Y[\d.]+ E[\d.]/.exec(l))) xs54.push(+m[1]); });
          check('...Tie each wave above: ' + highX.length + ' ties at Z 5.4 over ' + lowX.length + ' fronts at 5.2, ' + between + ' of them halfway between two fronts; on a two-layer band the layer over it has nothing left to lay, the post\'s top tied in the same sweep (' + xs54.length + ' lines)',
            tieB.r.ok && highX.length > 70 && between >= highX.length - 2 && d30.r.ok && xs54.length === 0 && tieB.r.changed.indexOf('wave_overhang_tie') >= 0, JSON.stringify([highX.length, lowX.length, between, Math.max(...xs54)]));
          /* ...and G-scope draws the ties up there, a layer over the fronts - not flat on them, the band's next layer looking empty (the owner,
             2026-12-18: "I don't see a step up at all in the slice") */
          { const pm = Lines.parseGcode(glTi.join('\n')).moves.filter(q => q.e > 0 && Math.max(q.x0 !== undefined ? q.x0 : 0, q.x1 !== undefined ? q.x1 : 0) > 96.3);
            const up = pm.filter(q => Math.abs(q.z - 5.4) < 1e-6).length, flat = pm.filter(q => Math.abs(q.z - 5.2) < 1e-6).length;
            /* ...kept in the wave's layer: its level holds them, so Play runs front, tie, front, tie in the file's order (the owner, 2026-12-18:
               "there's no stepping going on whatsoever" - the ties had been pulled out into a level of their own, played after the wave) */
            const inLvl = pm.filter(q => Math.abs(q.z - 5.4) < 1e-6 && Math.abs(q.zLevel - 5.2) < 1e-6).length; let flips = 0;
            pm.filter(q => Math.abs(q.zLevel - 5.2) < 1e-6).forEach((q, i, a) => { if (i && Math.abs(q.z - a[i - 1].z) > 0.1) flips++; });
            check('...G-scope draws the ' + highX.length + ' ties at Z 5.4 (' + up + ' drawn there), the fronts at 5.2 (' + flat + '), the ties in the wave\'s layer (' + inLvl + '), played between the fronts (' + flips + ' steps up or down)',
                  up >= highX.length && flat >= lowX.length && inLvl === up && flips > highX.length, JSON.stringify([up, flat, highX.length, lowX.length, inLvl, flips])); }
          /* ...EVERY FLOOR TIED AS IT GROWS (the owner, 2026-12-18: "we need multi level tie, only ... a wave and 2-3 floors tied in while
             building outward"): a band 3 floors thick over its wave - after each front the nozzle climbs, a floor a level, each WAVE_TIE_LAG
             fronts further back, and comes down for the next; the layers over the wave hold the post alone (the band's floors are laid); no
             bead already laid higher than the nozzle within 1.15 mm of it (0.88 at the second floor rubbed: the owner's print, 2026-12-24); and none laid over the part's own top (a one-layer band ties nothing) */
          {
            const bx = (x0, x1, y0, y1, z0, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], t = [];
              [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => t.push(...v[i]))); return t; };
            const r3 = await PRINT.build(PRINT.pieceObjects([{ name: 'tied3', soup: new Float32Array([].concat(bx(-3, 3, -20, 20, 0, 5), bx(-3, 33, -20, 20, 5, 5.8))), sourceId: 93 }], a1.bed), { config: tpl, printer: a1 },
              { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveOutline: false, timelapse: false, waveTie: true, waveFloorLayers: 3 }) });
            const gl3 = r3.ok ? L.text(await L.R.openZip(r3.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
            let z = 0, zh = 0, px = 0, postX = -Infinity, postX0 = Infinity, near = Infinity; const liftX0 = {}; const lv = { '5.2': 0, '5.4': 0, '5.6': 0, '5.8': 0 }, laid = [], aboveX = [], seq = [];
            gl3.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { z = +m[1]; zh = z; } if ((m = /^G1 Z([\d.]+)$/.exec(l))) zh = +m[1];
              if (!(m = /^G1 X([\d.]+) Y([\d.]+)(.*)$/.exec(l))) return; const x = +m[1], e = / E[\d.]/.test(m[3]);
              if (e && Math.abs(z - 4.8) < 1e-6) { postX = Math.max(postX, x); postX0 = Math.min(postX0, x); }
              if (e && Math.abs(z - 5.2) < 1e-6 && zh > 5.3) liftX0[zh.toFixed(1)] = Math.min(liftX0[zh.toFixed(1)] === undefined ? Infinity : liftX0[zh.toFixed(1)], x);
              if (e && z > 5.3 && z < 5.9) aboveX.push(x);
              if (e && Math.abs(z - 5.2) < 1e-6 && x > postX + 0.5 && Math.abs(x - px) < 0.01) {
                const k = zh.toFixed(1); if (k in lv) lv[k]++; if (!seq.length || seq[seq.length - 1] !== k) seq.push(k);
                laid.forEach(q => { if (q.t > zh + 1e-6) near = Math.min(near, Math.abs(q.x - x)); }); laid.push({ x, t: zh }); }
              px = x; });
            const stairs = seq.join(' ').split('5.2 5.4 5.6 5.8').length - 1;
            /* ...ONE SWEEP FROM THE BACK EDGE (the owner, 2026-12-18: "a gap at the back edge of the pillar ... Then dropping back to draw some
               infill"): every floor starts at the post's back edge, laid in the same sweep - nothing left for the layers over the wave to draw */
            /* ...each drop from the top of the stair back down to the next front retracted, never hopped (the owner, 2026-12-18 / 19: a blob at
               every front's start, then a hair off every tie's end); each climb retracted too (2026-12-19: "It oozes out just before it jumps") -
               three steps up and one down a front, three floors */
            let zW = 0, rW = 0, hopW = 0; gl3.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zW = +m[1]; if (Math.abs(zW - 5.2) > 1e-6) return; if (/^G1 E-/.test(l)) rW++; if ((m = / Z([\d.]+)/.exec(l)) && +m[1] > 5.81) hopW++; });
            check('...the climbs and drops: ' + rW + ' retracts on the wave layer for ' + lv['5.2'] + ' fronts and the post\'s rows, ' + hopW + ' hops (into and out of the layer)', r3.ok && rW >= lv['5.2'] * 4 && rW <= lv['5.2'] * 5 && hopW <= 4 /* (in, out, and - the wave layer the last - the end's lift and the end routine's, over the ties' top since 2026-12-20) */, JSON.stringify([rW, hopW]));
            const fromBack = ['5.4', '5.6', '5.8'].every(k => liftX0[k] !== undefined && liftX0[k] < postX0 + 0.5);
            check('...every floor tied as it grows, 3 floors: lines at Z 5.2 / 5.4 / 5.6 / 5.8 ' + [lv['5.2'], lv['5.4'], lv['5.6'], lv['5.8']].join(' / ') + ', ' + stairs + ' climbs front-5.4-5.6-5.8; each floor from the post\'s back edge (X ' +
                  ['5.4', '5.6', '5.8'].map(k => liftX0[k] !== undefined ? liftX0[k].toFixed(2) : '-').join(' / ') + ', the post from ' + postX0.toFixed(2) + '), nothing left for the layers over it (' + aboveX.length + ' lines); the nearest bead higher than the nozzle ' + near.toFixed(2) + ' mm off',
                  r3.ok && lv['5.2'] > 80 && lv['5.4'] > 80 && lv['5.6'] > 80 && lv['5.8'] > 80 && stairs > 60 && fromBack && aboveX.length === 0 && near >= 1.15, JSON.stringify([lv, stairs, near, postX0, liftX0, aboveX.length]));
          }
          /* ...THE FLOORS' PERIMETER (o.waveOutline with the tie; the owner, 2026-12-19: "Doesn't the perimeter go on last once the floor is
             complete? ... just the floor above it"): the wave layer as ever, edge to edge with no outline; the tied floor a wall short of the
             edge; its own layer lays the outer wall round it, after the sweep */
          {
            const bx = (x0, x1, y0, y1, z0, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], t = [];
              [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => t.push(...v[i]))); return t; };
            const rp = await PRINT.build(PRINT.pieceObjects([{ name: 'perim', soup: new Float32Array([].concat(bx(-3, 3, -20, 20, 0, 5), bx(-3, 33, -20, 20, 5, 5.4))), sourceId: 94 }], a1.bed), { config: tpl, printer: a1 },
              { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveOutline: true, timelapse: false, waveTie: true, waveFloorLayers: 1 }) });
            const glp = rp.ok ? L.text(await L.R.openZip(rp.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
            let z = 0, zh = 0, ft = ''; const bb = {};
            glp.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { z = +m[1]; zh = z; } if ((m = /^G1 Z([\d.]+)$/.exec(l))) zh = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
              if (z < 5.1 || !(m = /^G1 X([\d.]+) Y([\d.]+).* E[\d.]/.exec(l))) return; const k = z.toFixed(1) + '@' + zh.toFixed(1) + ' ' + ft, a = bb[k] || (bb[k] = [Infinity, -Infinity, 0]);
              a[0] = Math.min(a[0], +m[2]); a[1] = Math.max(a[1], +m[2]); a[2]++; });
            const wv = bb['5.2@5.2 Overhang wall'], fl = bb['5.2@5.4 Overhang wall'], ow = bb['5.4@5.4 Outer wall'], others = Object.keys(bb).filter(k => !/^5\.2@5\.2 Overhang|^5\.2@5\.4 Overhang|^5\.4@5\.4 Outer wall/.test(k));
            check('...the floors\' perimeter: the wave layer edge to edge (Y ' + (wv ? wv[0] + '-' + wv[1] : '-') + '), the tied floor a wall short (' + (fl ? fl[0] + '-' + fl[1] : '-') + '), the outer wall round it last on its own layer (' + (ow ? ow[0] + '-' + ow[1] : '-') + '), nothing else' + (others.length ? ' (' + others.join(', ') + ')' : ''),
                  rp.ok && wv && fl && ow && fl[0] - wv[0] > 0.25 && fl[0] - wv[0] < 0.36 && wv[1] - fl[1] > 0.25 && wv[1] - fl[1] < 0.36 && Math.abs(ow[0] - wv[0]) < 0.05 && Math.abs(ow[1] - wv[1]) < 0.05 && others.length === 0, JSON.stringify(bb));
            /* ...(the floor's lines a quarter wall under the wall, 2026-12-19: "The perimeter also seemed to fall off in a few areas" - 0.63 in
               from the edge was a wall's width beside it, now 0.525) and EVERY CLIMB STEPPED OFF FIRST (the back edge "pulling up a bit"): on past
               the strand's end, off the part, then up - never straight up off the strand's end */
            let zc = 0, px = null, py = null, prevE = false, offUp = 0, straightUp = 0;
            glp.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zc = +m[1]; if (Math.abs(zc - 5.2) > 1e-6) return;
              if ((m = /^G1 X([\d.]+) Y([\d.]+)(.*)$/.exec(l))) { px = +m[1]; py = +m[2]; prevE = / E[\d.]/.test(m[3]); return; }
              if (/^G1 Z5\.4$/.test(l) && py != null) { if (py > 110.3 || py < 69.7) offUp++; else if (prevE) straightUp++; } });
            /* ...ITS SEAM OVER THE POST (2026-12-19: the pillar's corner "hanging off" - the aligned seam took the corner the wave layer's first strand
               starts at): the floor's wall begins mid-way along the post's back edge */
            let zs = 0, inW = false, seamAt = null, lastXY = null, minX = Infinity;
            glp.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zs = +m[1]; if (Math.abs(zs - 5.4) > 1e-6) return;
              if ((m = /^; FEATURE: (.*)$/.exec(l))) inW = m[1] === 'Outer wall';
              if ((m = /^G1 X([\d.]+) Y([\d.]+)(.*)$/.exec(l))) { if (inW && / E[\d.]/.test(m[3])) { if (!seamAt) seamAt = lastXY; minX = Math.min(minX, +m[1]); } lastXY = [+m[1], +m[2]]; } });
            check('...the floor\'s wall begins over the post, off its corners: ' + JSON.stringify(seamAt), rp.ok && seamAt && wv && Math.abs(seamAt[0] - minX) < 0.1 && seamAt[1] > wv[0] + 10 && seamAt[1] < wv[1] - 10, JSON.stringify([seamAt, minX]));
            /* ...THE TIP'S OWN STRAND (2026-12-19, the lip's tip: "I'm concerned about this difference"): the wave layer reaches the line the floor's
               wall is laid on at the tip - the wall not hung past the last front */
            let zt = 0, zht = 0, ftT = '', tipW = -Infinity, tipO = -Infinity;
            glp.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { zt = +m[1]; zht = zt; } if ((m = /^G1 Z([\d.]+)$/.exec(l))) zht = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ftT = m[1];
              if (!(m = /^G1 X([\d.]+) Y([\d.]+).* E[\d.]/.exec(l))) return;
              if (Math.abs(zt - 5.2) < 1e-6 && Math.abs(zht - 5.2) < 1e-6 && ftT === 'Overhang wall') tipW = Math.max(tipW, +m[1]);
              if (Math.abs(zt - 5.4) < 1e-6 && ftT === 'Outer wall') tipO = Math.max(tipO, +m[1]); });
            check('...the wave reaches the tip\'s wall line: wave to X ' + tipW + ', the floor\'s wall at ' + tipO, rp.ok && Math.abs(tipW - tipO) < 0.06, JSON.stringify([tipW, tipO]));
            check('...each climb stepped off the edge first: ' + offUp + ' climbs from off the part, ' + straightUp + ' straight up off a strand\'s end', rp.ok && offUp > 60 && straightUp === 0, JSON.stringify([offUp, straightUp]));
            /* THE EASED LAYERS (2026-12-20, the owner's band with 3 mm built over its 2 floors: "It lifted when the infill pattern went down. It's too
               fast, and starts at the lip like before"): the 3 layers over the floors lay their fill over the band line by line, each from its end
               nearer the post out to the tip, at 30 mm/s at most; the layer after goes back to the part's own */
            const re = await PRINT.build(PRINT.pieceObjects([{ name: 'ease', soup: new Float32Array([].concat(bx(-3, 3, -20, 20, 0, 8), bx(-3, 33, -20, 20, 5, 8))), sourceId: 95 }], a1.bed), { config: tpl, printer: a1 },
              { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveOutline: true, timelapse: false, waveTie: true, waveFloorLayers: 2 }) });
            const gle = re.ok ? L.text(await L.R.openZip(re.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
            let ze = 0, fte = '', fe = 0, ex = null, minXe = Infinity; const ease = {};
            gle.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) ze = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) fte = m[1];
              if ((m = /^G1 .*F(\d+)/.exec(l))) fe = +m[1];
              if (!(m = /^G1 X([\d.]+) Y([\d.]+)(.*)$/.exec(l))) return;
              const x = +m[1];
              if (Math.abs(ze - 5.2) < 1e-6 && / E[\d.]/.test(m[3])) minXe = Math.min(minXe, x);
              if (ze > 5.7 && ze < 6.5 && fte === 'Sparse infill' && / E[\d.]/.test(m[3]) && ex != null) {
                const k = ze.toFixed(1), e = ease[k] || (ease[k] = { lines: 0, inward: 0, fMax: 0 });
                e.fMax = Math.max(e.fMax, fe);
                if (Math.max(ex, x) > minXe + 7) { e.lines++; if (x < ex - 0.01) e.inward++; }
              }
              ex = x; });
            const eased = ['5.8', '6.0', '6.2'].map(k => ease[k] || { lines: 0, inward: 9, fMax: 0 }), after = ease['6.4'] || { fMax: 0 };
            check('...the 3 layers over the floors eased: their fill over the band laid from the post out (' + eased.map(e => e.lines + ' lines, ' + e.inward + ' inward').join(' / ') + '), at most 30 mm/s (F' +
                  eased.map(e => e.fMax).join(', F') + '); the layer after at its own (F' + after.fMax + ')',
                  re.ok && eased.every(e => e.lines > 10 && e.inward === 0 && e.fMax <= 1800) && after.fMax > 1800, JSON.stringify(ease));
            /* THE STEP SWEEP ON SOLID GROUND (Calibrate's Step-back limit, 2026-12-20: "not a wave test"): a 1 mm slab, then 6 levels swept over it
               on its next layer - every row laid, then the nozzle up a layer a level, two rows back each; the layers over it its outer wall alone */
            const rs = await PRINT.build(PRINT.pieceObjects([{ name: 'step', soup: new Float32Array(bx(-12, 12, -12, 12, 0, 2.4)), sourceId: 96, printOver: { stepLevels: 6, stepAt: 1, stepSpeed: 20 } }], a1.bed), { config: tpl, printer: a1 },
              { settings: Object.assign({}, base, { timelapse: false }) });
            const gls = rs.ok ? L.text(await L.R.openZip(rs.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
            let zq = 0, zhq = 0, ftq = '', topQ = 0, fq = 0; const featQ = {}, fsQ = {};
            gls.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { zq = +m[1]; zhq = zq; } if ((m = /^G1 Z([\d.]+)/.exec(l))) zhq = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ftq = m[1];
              if ((m = /^G1 .*F(\d+)/.exec(l))) fq = +m[1];
              if (!/^G1 X.* E[\d.]/.test(l) || zq < 1.1) return;
              if (Math.abs(zq - 1.2) < 1e-6) { topQ = Math.max(topQ, zhq); if (ftq === 'Internal solid infill') fsQ[fq] = 1; }
              else (featQ[ftq] = (featQ[ftq] || 0) + 1); });
            check('...the step sweep on solid ground: 6 levels climbed on the layer at 1.2 (to Z ' + topQ + '), at 20 mm/s (F' + Object.keys(fsQ).join(', F') + '), the layers over it their outer wall alone (' + JSON.stringify(featQ) + ')',
                  rs.ok && Math.abs(topQ - 2.4) < 1e-6 && Object.keys(fsQ).join() === '1200' && Object.keys(featQ).join() === 'Outer wall', JSON.stringify([topQ, fsQ, featQ]));
            /* THE STAIR AND DIP (Calibrate's Step-back limit, the quick reading; the owner, 2026-12-20: "This one takes an hour and a half ... a
               quicker method of test ... a hard number verified through a print"): Calibrate's own plate - four stairs, strips 2 to 20 levels -
               built together a level at a time, the nozzle down along each foot after every level, laying nothing */
            {
              const CALs = require(path.join(ROOT, 'app-calibrate.js')), ts = CALs.test('wavestep'), cx = { layerMm: 0.2, firstLayerMm: 0.2, bedMm: 180, wallMm: 0.42 };
              const plS = ts.plan(cx, ts.params(cx)), plB = ts.plan(cx, Object.assign(ts.params(cx), { shape: 'slabs' }));
              const slice = async pl => PRINT.build(PRINT.pieceObjects(pl.pieces.map((pc, k) => ({ name: pc.name, soup: new Float32Array(pc.soup).map((c, q) => c + (q % 3 === 0 ? pc.at[0] : q % 3 === 1 ? pc.at[1] : 0)) /* (where Calibrate puts it: `at`) */, sourceId: 120 + k, printOver: pc.printOver })), a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, pl.rows) });
              const rp = await slice(plS), rb = await slice(plB);
              const gp = rp.ok ? L.text(await L.R.openZip(rp.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
              const i0 = gp.indexOf('; MACHINE_START_GCODE_END'), i1 = gp.indexOf('; MACHINE_END_GCODE_START');
              let x = 0, y = 0, z = 0, seq = 0; const dips = [], lines = [], zs = {}; let low = Infinity;
              /* THE DIP IS DRY ALL THE WAY (the owner's P1S, 2026-12-24: "the lines at the base are floating above the plate"): no push back
                 before a dip - the nozzle primed, it dribbled a thread out past both ends of every stair */
              { let px = 0, py = 0, lastBare = 0, nDip = 0, primed = 0;
                gp.slice(i0, i1).forEach(l => { let m;
                  if ((m = /^G1 E(-?[\d.]+) F/.exec(l))) { lastBare = +m[1]; return; }
                  if (!(m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) return;
                  const nx = +m[1], ny = +m[2], e = / E([\d.]+)/.exec(m[3]), len = Math.hypot(nx - px, ny - py);
                  if (e && +e[1] < 0.001 && len > 40) { nDip++; if (lastBare > 0) primed++; }
                  px = nx; py = ny; });
                check('...the dips are dry all the way: ' + nDip + ' of them, none with the nozzle pushed back before it (' + primed + ')', rp.ok && nDip >= 80 && primed === 0, JSON.stringify([nDip, primed])); }
              const built = new Map(), cell = (px, py) => Math.round(px * 4) + ':' + Math.round(py * 4);
              const along = (x0, y0, x1, y1, fn) => { const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.125)); for (let q = 0; q <= n; q++) fn(x0 + (x1 - x0) * q / n, y0 + (y1 - y0) * q / n, q / n); };
              gp.slice(i0, i1).forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zs[m[1]] = 1;
                if (!/^G1 /.test(l)) return;
                const X = /X([-\d.]+)/.exec(l), Y = /Y([-\d.]+)/.exec(l), E = /E([-\d.]+)/.exec(l), Z = /Z([-\d.]+)/.exec(l), nx = X ? +X[1] : x, ny = Y ? +Y[1] : y, nz = Z ? +Z[1] : z;
                if (X || Y) {
                  const len = Math.hypot(nx - x, ny - y), e = E ? +E[1] : 0;
                  if (e > 0.001) { along(x, y, nx, ny, (px, py) => { const k = cell(px, py); if (!(built.get(k) >= nz)) built.set(k, nz); }); if (nz > 0.6 + 1e-6) lines.push({ seq: ++seq, z: nz, a: [x, y], b: [nx, ny] }); }
                  else { along(x, y, nx, ny, (px, py, f) => { const c = z + (nz - z) * f - (built.get(cell(px, py)) || 0); if (c < low) low = c; }); if (e > 0 && len > 40) dips.push({ seq: ++seq, z: nz, a: [x, y], b: [nx, ny], len }); }
                }
                x = nx; y = ny; z = nz; });
              const sp = 0.42 - 0.2 * (1 - Math.PI / 4), feet = {};
              dips.forEach(d => { const ax = Math.abs(d.b[0] - d.a[0]) > 1, k = (ax ? 'x' : 'y') + (ax ? d.a[1] : d.a[0]).toFixed(2); (feet[k] = feet[k] || { ax, at: ax ? d.a[1] : d.a[0], lo: Math.min(ax ? d.a[0] : d.a[1], ax ? d.b[0] : d.b[1]), hi: Math.max(ax ? d.a[0] : d.a[1], ax ? d.b[0] : d.b[1]), dips: [] }).dips.push(d); });
              const stairs = Object.keys(feet).map(k => { const f = feet[k], u = p => f.ax ? p[0] : p[1], v = p => f.ax ? p[1] : p[0];
                const mine = lines.filter(l => u(l.a) > f.lo && u(l.a) < f.hi && Math.abs(v(l.a) - f.at) < 40 && Math.abs(v(l.b) - f.at) < 40);
                let geo = true, order = true; const sides = {};
                for (let m = 1; m <= 20; m++) { const lm = mine.filter(l => Math.abs(l.z - 0.6 - 0.2 * m) < 1e-6), near = Math.min(...lm.map(l => Math.min(Math.abs(v(l.a) - f.at), Math.abs(v(l.b) - f.at))));
                  if (!lm.length || Math.abs(near - (2 * m + 1 + (m % 2 ? 0.5 : 0)) * sp) > 0.002) geo = false;
                  lm.forEach(l => { sides[Math.sign(v(l.a) - f.at)] = 1; });
                  const sq = lm.map(l => l.seq), dm = f.dips[m - 1], dp = f.dips[m - 2];
                  if (!dm || !(Math.max(...sq) < dm.seq) || (dp && !(Math.min(...sq) > dp.seq))) order = false; }
                return { toward: (f.ax ? 'y' : 'x') + Object.keys(sides).join(), dips: f.dips.length, len: +f.dips[0].len.toFixed(1), geo, order }; });
              const tw = stairs.map(s => s.toward).sort().join(' ');
              check('...the stair and dip, Calibrate\'s own plate: four stairs, one toward each side (' + tw + '), 20 levels each climbed on the layer at 0.6 (layers ' + Object.keys(zs).join(', ') + '; nothing laid over it after)',
                    rp.ok && stairs.length === 4 && tw === 'x-1 x1 y-1 y1' && Object.keys(zs).join() === '0.2,0.4,0.6' && Math.abs(Math.max(...lines.map(l => l.z)) - 4.6) < 1e-6, JSON.stringify([rp.reason, stairs, Object.keys(zs)]));
              check('...each level\'s nearest line where the sweep leaves it - 2m + 1 rows behind the foot, odd levels half a row more - and every stair\'s level m laid before its dip m, after its dip m - 1',
                    stairs.length === 4 && stairs.every(s => s.geo && s.order), JSON.stringify(stairs));
              check('...80 dips at the foot (Z 0.6), 52.2 mm each - 15 mm past the piece at both ends - at 20 mm/s, laying nothing; no travel passes through anything built (least ' + low.toFixed(3) + ' mm over it)',
                    dips.length === 80 && dips.every(d => Math.abs(d.z - 0.6) < 1e-6 && Math.abs(d.len - 52.2) < 0.1) && low > -1e-6, JSON.stringify([dips.length, low]));
              check('...and it is the quick one: ' + PRINT.fmtTime(rp.stats.seconds) + ' for 2 to 20 levels on four sides, the slabs ' + PRINT.fmtTime(rb.stats.seconds) + ' for 2 to 10 on one',
                    rp.ok && rb.ok && rp.stats.seconds < 25 * 60 && rb.stats.seconds > 2 * rp.stats.seconds, JSON.stringify([rp.stats && rp.stats.seconds, rb.stats && rb.stats.seconds]));
            }
          }
          /* ...ONE SIDE, ZONE BY ZONE (the owner, 2026-12-07: "verify that every wave option ... grows from one side"): one part, four columns and a
             bigger block - a shelf off one column to the left, one off another to the right, a span from a 6 mm column across to a 3 mm one, the
             block holding none of them. Each grows from its own column outward, every option; before, all three grew from the block, sideways */
          {
            const bx = (x0, x1, y0, y1, z0, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], t = [];
              [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => t.push(...v[i]))); return t; };
            const soup = new Float32Array([].concat(bx(-60, -54, 0, 20, 0, 5), bx(-80, -54, 0, 20, 5, 5.2), bx(-30, -24, 0, 20, 0, 5), bx(-30, -4, 0, 20, 5, 5.2),
              bx(10, 16, 0, 20, 0, 5), bx(32, 35, 0, 20, 0, 5), bx(10, 35, 0, 20, 5, 5.2), bx(-60, 40, 30, 60, 0, 5.2)));
            const runsOf = async (extra) => {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'sides', soup, sourceId: 91 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveBridges: true, waveCap: true, waveOutline: false }, extra) });
              if (!r.ok) return { ok: false, reason: r.reason };
              const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, zh = 0, ft = ''; const xs = [];
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { z = +m[1]; zh = z; } if ((m = /^G1 Z([\d.]+)$/.exec(l))) zh = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
                if (Math.abs(z - 5.2) < 1e-6 && Math.abs(zh - 5.2) < 1e-6 && ft === 'Overhang wall' && (m = /^G1 X([\d.]+) Y[\d.]+ E[\d.]/.exec(l))) xs.push(+m[1]); });
              const runs = []; let cur = [xs[0]];
              for (let i = 1; i < xs.length; i++) { if (Math.abs(xs[i] - xs[i - 1]) > 3) { runs.push(cur); cur = []; } cur.push(xs[i]); }
              runs.push(cur);
              return { ok: true, runs: runs.map(a => { let up = 0, dn = 0; for (let i = 1; i < a.length; i++) { if (a[i] > a[i - 1] + 0.01) up++; else if (a[i] < a[i - 1] - 0.01) dn++; } return { n: a.length, up, dn }; }) };
            };
            const opts = [{}, { waveCap: false }, { waveTie: true }, { waveSpeedStep: 2, waveSpeedEvery: 5 }, { waveTurnLen: 2, waveTurnSpeed: 2, waveSpeed: 6 }];
            const res = [];
            for (const e of opts) res.push(await runsOf(e));
            const good = q => q.ok && q.runs.length === 3 && q.runs.every(x => x.n > 40 && (x.up === 0 || x.dn === 0) && x.up + x.dn > 40) && q.runs[0].dn > 0 && q.runs[1].up > 0 && q.runs[2].up > 0;
            check('...one side, zone by zone: two shelves and a span in one part, a bigger block holding none - each grows from its own column outward (left, right, across), with the cap, without it, tied, stepped, slow at the turns (' +
                  res.map(q => q.ok ? q.runs.map(x => x.up ? '+' + x.up : '-' + x.dn).join('/') : q.reason).join('; ') + ')', res.every(good), JSON.stringify(res));
          }
          /* ...CAP DEPTH AND CAP SPEED (the owner, 2026-12-19: "speed up on the pillar portion of the print but still keep it from breaking at
             that ledge"): the wide band's 6 mm post, tied, two floors - cap depth 2: the post's back 4 mm laid as an ordinary layer, before the
             sweep, the cap from 2 mm behind the ledge; cap speed 20: the cap's rows from 20 down to the wave's 4 at the ledge, the band at 4 */
          {
            const bx = (x0, x1, y0, y1, z0, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], t = [];
              [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => t.push(...v[i]))); return t; };
            const soup = new Float32Array([].concat(bx(-18, -12, -20, 20, 0, 6.6), bx(-12, 18, -20, 20, 5, 6.6)));
            const capRun = async (extra) => {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 95 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeed: 4, waveFloorLayers: 2 }, extra) });
              if (!r.ok) return { ok: false, reason: r.reason };
              const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, ft = '', F = 0, px = 0, n = 0; const o = { ok: true, first: null, ordX: -1e9, capX: 1e9, capF: [], bandF: [] };
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1]; if (/^G[01] /.test(l) && (m = / F([\d.]+)/.exec(l))) F = Math.round(+m[1] / 60);
                if ((m = /^G1 X([-\d.]+) Y[-\d.]+(.*)$/.exec(l))) { const x = +m[1];
                  if (Math.abs(z - 5.2) < 1e-6 && / E[\d.]/.test(m[2])) {
                    if (!o.first) o.first = ft;
                    if (ft !== 'Overhang wall') o.ordX = Math.max(o.ordX, x, px);
                    else if (x < 77.5 && px < 77.5) { o.capX = Math.min(o.capX, x, px); if (o.capF.indexOf(F) < 0) o.capF.push(F); }
                    else if (x > 80 && px > 80 && o.bandF.indexOf(F) < 0) o.bandF.push(F);
                  }
                  px = x; } });
              return o;
            };
            const c0 = await capRun({}), c1 = await capRun({ waveCapDepth: 2, waveCapSpeed: 20 });
            const edge = 78.2;   /* (the post's ledge on the plate: the piece centred at 90) */
            check('...cap depth 2, cap speed 20: the post\'s back laid first as an ordinary layer (to X ' + c1.ordX + '), the cap from ' + (edge - c1.capX).toFixed(2) + ' mm behind the ledge (as before: ' + (edge - c0.capX).toFixed(2) + '), its rows at ' + c1.capF.sort((p, q) => q - p).join(', ') + ' mm/s, the band at ' + c1.bandF.join(', '),
              c0.ok && c1.ok && c0.first === 'Overhang wall' && c1.first !== 'Overhang wall' && edge - c0.capX > 5.5 && Math.abs(edge - c1.capX - 2) < 0.4 && c1.ordX < c1.capX + 0.1 &&
              Math.max(...c1.capF) === 20 && Math.min(...c1.capF) === 4 && c1.capF.length > 3 && c1.bandF.join() === '4' && c0.capF.join() === '4', JSON.stringify([c0, c1]));
            /* ...and by hand: a layer edit's WAVES START (waveFrom, G-scope's Layer edit; the owner, 2026-12-20: "I want to change some of what's
               over the pillar. Shorten where the waves lay down"), picked 3 mm behind the ledge on the top floor layer - the ties still laid */
            const c2 = await capRun({ layerEdits: [{ fromZ: 5.6, toZ: 5.6, waveFrom: [75.2, 90] }] });
            check('...a layer edit\'s Waves start, picked 3 mm behind the ledge on a floor layer over the waves: the cap from ' + (edge - c2.capX).toFixed(2) + ' mm behind it, the post\'s back an ordinary layer laid first, the waves at their own speed',
              c2.ok && c2.first !== 'Overhang wall' && Math.abs(edge - c2.capX - 3) < 0.4 && c2.ordX < c2.capX + 0.1 && c2.capF.join() === '4' && c2.bandF.join() === '4', JSON.stringify(c2));
            /* ...BUILD ABOVE AS IT GOES (waveBuildUp; the owner, 2026-12-20: "print this entire built up wave in a stepped ... as-it-goes way from
               wave to top surface, infill and all", with "hilbert curve floors"): the same piece - 1.4 mm over the band - every layer over the
               waves laid inside the wave layer, a strip each climb. Replayed on a height map: each bead lands on the layer under it (or on
               sparse infill), none beside a taller one but the floor's perimeter by its ties, and the print ends above what it built. */
            const buildRun = async (extra) => {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 95 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeed: 4, waveFloorLayers: 2,
                  waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6, waveFloorPattern: 'hilbertcurve' }, extra) });
              if (!r.ok) return { ok: false, reason: r.reason };
              const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'), C = 0.25, H = new Map(), key = (x, y) => Math.round(x / C) + ',' + Math.round(y / C);
              let layer = 0, zc = 0, px = 0, py = 0, ft = '', lastZ = null, Fb = 0, climbed = false, firstDone = false; const o = { ok: true, v: {}, blocks: [], air: 0, tall: 0, n: 0, climbs: 0, top: 0, feats: {}, endZ: 0, back: {} };
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { layer = +m[1]; zc = layer; if (layer > 5.1) o.blocks.push(layer); } if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1]; if (/^G[01] /.test(l) && (m = / F([\d.]+)/.exec(l))) Fb = Math.round(+m[1] / 60);
                if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) { zc = +m[1]; o.endZ = zc; }
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2];
                  if (/ E[\d.]/.test(m[3])) {
                    const len = Math.hypot(x - px, y - py), n = Math.max(1, Math.ceil(len / C)), lv = Math.round(zc / 0.2);
                    if (layer > 5.1) {
                      if (lastZ !== zc) { o.climbs++; lastZ = zc; } o.top = Math.max(o.top, zc);
                      if (zc > 5.3 && x > 80 && px > 80) o.v[zc.toFixed(1)] = Math.max(o.v[zc.toFixed(1)] || 0, Fb);
                      if (zc > 5.3) { o.feats[ft] = 1; if (ft !== 'Overhang wall') climbed = true; if (ft !== 'Overhang wall' && !firstDone) o.back[zc.toFixed(1)] = +Math.max(o.back[zc.toFixed(1)] || -1e9, x, px).toFixed(1); }
                      else if (climbed) firstDone = true;   /* (back down on the wave: the first climb is over) */
                      for (let q = 0; q <= n; q++) { const sx = px + (x - px) * q / n, sy = py + (y - py) * q / n; let under = 0, higher = 0;
                        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) { const hh = H.get(key(sx + dx * C, sy + dy * C)) || 0; if (hh >= lv - 1) under = 1; if (hh > lv && Math.abs(dx) < 2 && Math.abs(dy) < 2) higher = 1; }
                        o.n++; if (!under && zc > 5.3 && zc < 6.3) o.air++; if (higher && zc > 5.5) o.tall++; }
                    }
                    for (let q = 0; q <= n; q++) { const k2 = key(px + (x - px) * q / n, py + (y - py) * q / n); if ((H.get(k2) || 0) < lv) H.set(k2, lv); }
                  }
                  px = x; py = y; } });
              o.feats = Object.keys(o.feats).sort();
              return o;
            };
            const b1 = await buildRun({}), b0 = await buildRun({ waveBuildUp: false });
            check('...build above as it goes, hilbert floors: the 7 layers over the band are laid in the wave layer (its block the last: ' + JSON.stringify(b1.blocks) + ', up to Z ' + b1.top + ', ' + b1.climbs + ' changes of height; off: ' + b0.blocks.length + ' blocks), walls, solid infill and the top among them',
              b1.ok && b0.ok && b1.blocks.join() === '5.2' && b0.blocks.length === 8 && Math.abs(b1.top - 6.6) < 1e-6 && b1.climbs > 100 &&
                ['Inner wall', 'Internal solid infill', 'Outer wall', 'Top surface'].every(f => b1.feats.indexOf(f) >= 0), JSON.stringify([b1, b0]).slice(0, 600));
            check('...every bead of them on the layer under it (' + b1.air + ' of ' + b1.n + ' samples over nothing), none beside a taller one (' + b1.tall + '); the print ends above what it built (Z ' + b1.endZ + ')',
              b1.air <= b1.n / 500 && b1.tall <= b1.n / 2000 && b1.endZ >= 6.6 + 0.3, JSON.stringify(b1).slice(0, 400));
            /* ...EASED with it (the owner, 2026-12-20: "I definitely want to slow the floors down, as speed is our enemy until we get up a few
               layers ... What if I just set the eased layers back on?"): no tie, no floor layers, 4 eased layers at 15 mm/s - over the band every
               line of the first four layers, walls and Hilbert fill alike, at 15 at most; the layers over them at the profile's */
            const b2 = await buildRun({ waveTie: false, waveOutline: false, waveFloorLayers: 0, waveEase: 4, waveEaseSpeed: 15 });
            check('...eased with it (no tie, no floors, 4 layers at 15 mm/s): over the band the first four layers at ' + ['5.4', '5.6', '5.8', '6.0'].map(z => b2.v[z]).join(', ') + ' mm/s at most, the next at ' + b2.v['6.2'] + '; the Hilbert fill still there',
              b2.ok && ['5.4', '5.6', '5.8', '6.0'].every(z => b2.v[z] > 0 && b2.v[z] <= 15) && b2.v['6.2'] > 30 && b2.feats.indexOf('Internal solid infill') >= 0 && b2.air <= b2.n / 500 && b2.tall <= b2.n / 2000, JSON.stringify(b2).slice(0, 500));
            /* ...A RAMP, NOT A SWITCH (waveEaseTo; the owner, 2026-12-21: "do we have speed ramping, or just a switch from one speed to another?",
               2026-12-22: "add the speed ramp option"): 4 eased layers from 15 up to 60 mm/s - 15, 30, 45, 60 at most, then the profile's */
            const b3 = await buildRun({ waveTie: false, waveOutline: false, waveFloorLayers: 0, waveEase: 4, waveEaseSpeed: 15, waveEaseTo: 60 });
            check('...eased up to 60 (4 layers from 15 mm/s): over the band the four layers at ' + ['5.4', '5.6', '5.8', '6.0'].map(z => b3.v[z]).join(', ') + ' mm/s at most, the next at ' + b3.v['6.2'],
              b3.ok && [['5.4', 15], ['5.6', 30], ['5.8', 45], ['6.0', 60]].every(q => b3.v[q[0]] <= q[1] + 0.01 && b3.v[q[0]] > q[1] - 7.5) && b3.v['6.2'] > 60, JSON.stringify(b3).slice(0, 500));
            /* ...EVERYTHING FROM THE FIRST FLOOR UP (the owner, 2026-12-25: "make eased speed cover everything from the first floor up"; a round's
               cascade ended each climb in the post at 270 mm/s, then globbed on the wave's seam): the lines over the post too - two floors and four
               eased layers at 15 mm/s, no line of the piece faster anywhere, built as it goes and not; the wave at its own 4; the next layer free */
            for (const up of [true, false]) {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 95 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 2, waveBuildUp: up, waveBuildLayers: 200, waveBuildStep: 2, waveEase: 4, waveEaseSpeed: 15 }) });
              const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [], top = {}; let z = 0, f = 0;
              gl.forEach(l => { let m; if (!/^G[0-3] /.test(l)) return; if ((m = / Z([\d.]+)/.exec(l))) z = +m[1]; if ((m = / F([\d.]+)/.exec(l))) f = +m[1] / 60; if (/ [XY]/.test(l) && / E\.?\d/.test(l)) top[z.toFixed(1)] = Math.max(top[z.toFixed(1)] || 0, f); });
              const zs = ['5.4', '5.6', '5.8', '6.0', '6.2', '6.4'];
              check('...the eased speed covers the post too' + (up ? '' : ', not built as it goes') + ': the two floors and four eased layers at ' + zs.map(q => (top[q] || 0).toFixed(1)).join(', ') + ' mm/s at most anywhere, the next at ' + (top['6.6'] || 0).toFixed(0),
                r.ok && zs.every(q => top[q] > 0 && top[q] <= 15.01) && top['6.6'] > 30, JSON.stringify(top).slice(0, 500));
            }
            /* ...NO CRUMBS, NO JUMPING (the owner's first built print, 2026-12-20: "struggling to lay the Hilbert curve ... lots of jumping when it
               steps up, it just starts jumping around laying globs" - 4455 pieces of Hilbert, half under 2 mm, 5337 retractions in the layer):
               the curve square to the waves, a strip whole blocks of it; a climb's pieces nearest-first; piece to piece at one height a bare step */
            {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 95 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 2, waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6, waveFloorPattern: 'hilbertcurve' }) });
              const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
              let zc = 0, ft = '', px = 0, py = 0, cur = null, retr = 0; const hil = [];
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zc = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1]; if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) zc = +m[1];
                if (/^G1 E-/.test(l)) retr++;
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2];
                  if (/ E[\d.]/.test(m[3])) { if (zc > 5.3 && ft === 'Internal solid infill') { if (!cur) { cur = { len: 0 }; hil.push(cur); } cur.len += Math.hypot(x - px, y - py); } }
                  else cur = null;
                  px = x; py = y; }
                else if (/^G[0-3] /.test(l) && !/^G1 F/.test(l)) cur = null; });
              const lens = hil.map(h => h.len).sort((p, q) => p - q), med = lens.length ? lens[lens.length >> 1] : 0;
              check('...no crumbs, no jumping: the Hilbert fill over the band in ' + hil.length + ' pieces, half of them over ' + med.toFixed(1) + ' mm, ' + lens.filter(v => v < 1).length + ' under a millimetre; ' + retr + ' retractions in the whole print',
                r.ok && med > 5 && lens.filter(v => v < 1).length < hil.length / 20 && retr < 400, JSON.stringify([hil.length, med, retr]));
              /* ...THE TOP in lines along the fronts, each whole in its strip, and the lip's SIDE WALLS laid outward (the owner's print, 2026-12-20:
                 the Hilbert top grooved and cut; a bead at every wall start along the side edges) */
              let z2 = 0, f2 = '', qx = 0, qy = 0, tp = null, wl = null; const tops = [], walls = [];
              gl.forEach(l => { let m; if ((m = /^; FEATURE: (.*)$/.exec(l))) f2 = m[1]; if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) z2 = +m[1];
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2], ex = / E[\d.]/.test(m[3]);
                  if (ex && z2 > 5.3 && f2 === 'Top surface') { if (!tp) { tp = { len: 0, dx: 0 }; tops.push(tp); } tp.len += Math.hypot(x - qx, y - qy); tp.dx += Math.abs(x - qx); } else tp = null;
                  if (ex && z2 > 5.3 && / wall$/.test(f2)) { if (!wl) { wl = { x0: qx, x1: x }; walls.push(wl); } wl.x1 = x; } else wl = null;
                  qx = x; qy = y; } });
              const tl = tops.map(t => t.len).sort((p, q) => p - q), along = walls.filter(w => Math.abs(w.x1 - w.x0) > 1);
              check('...the top in ' + tops.length + ' lines along the fronts, half over ' + (tl.length ? tl[tl.length >> 1] : 0).toFixed(1) + ' mm, none across them; the lip\'s side walls laid outward: ' + along.filter(w => w.x1 > w.x0).length + ' of ' + along.length + ' pieces',
                tops.length > 20 && tl[tl.length >> 1] > 20 && tops.every(t => t.dx < 0.5) && along.length > 100 && along.every(w => w.x1 > w.x0), JSON.stringify([tops.length, along.length]));
              /* ...NO STROKE ON ITS OWN BETWEEN TWO RETRACTIONS (the owner's 30 mm lip at 0.8 mm retraction, 2026-12-21: "a little loose on the
                 under side along the edges" - 244 side wall strokes of a few mm, each between a retraction and a hop either side, starved): a
                 strip's wall pieces go on from the fill beside them and up to the next layer's a bare step */
              let z3 = 0, sx = 0, sy = 0, run = 0, lone = 0, lifted = false;
              gl.forEach(l => { let m; if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) z3 = +m[1];
                if (/^G1 E-/.test(l)) { if (lifted && run > 0 && run < 4) lone++; run = 0; lifted = false; }
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2];
                  if (/ E[\d.]/.test(m[3])) { run += Math.hypot(x - sx, y - sy); if (z3 > 5.3 && z3 < 7.7) lifted = true; }
                  sx = x; sy = y; } });
              check('...no stroke on its own between two retractions: ' + lone + ' runs under 4 mm over the lip', r.ok && lone <= 4, String(lone));
              /* ...BACK TO THE WAVE ON THE LAST FRONT LAID (the owner's 60 x 60 lips, 2026-12-21: "little globs ... following the leading edge"):
                 the filament pushed back over a front already there, 2 mm in from its end, then the step out - never at the new front's
                 start, out past the edge over nothing */
              let z5 = 0, lay5 = 0, f5 = '', ux = 0, uy = 0, wasBuilt = false, backs = 0, onSheet = 0, maxX = -1e9, pendU = null;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay5 = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) f5 = m[1];
                if (Math.abs(lay5 - 5.2) > 1e-6) return;
                if ((m = /^G1 Z([\d.]+)$/.exec(l))) z5 = +m[1];
                if (/^G1 E[\d.]/.test(l)) pendU = { x: ux, y: uy, z: z5, from: wasBuilt };
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2], ex = / E[\d.]/.test(m[3]), zr = / Z([\d.]+)/.exec(m[3]);
                  if (ex) { if (f5 === 'Overhang wall' && z5 < 5.3) { if (pendU && pendU.from && pendU.z < 5.3) { backs++; if (pendU.x <= maxX + 1e-6) onSheet++; } maxX = Math.max(maxX, ux, x); wasBuilt = false; } else if (z5 > 5.3) wasBuilt = true; pendU = null; }
                  if (zr) z5 = +zr[1];
                  ux = x; uy = y; } });
              check('...back to the wave from a strip: ' + backs + ' times, the filament pushed back over a front already laid ' + onSheet + ' times', r.ok && backs > 5 && onSheet === backs, JSON.stringify([backs, onSheet]));
              /* ...FROM THE WAVE UP ONTO THE FIRST STRIP, A BARE STEP (the owner, 2026-12-21: "the hops dropping little turds along the wave ...
                 from when it goes wave to hilbert, just behind the lip"): no retraction between a front and the strip laid next */
              let lay7 = 0, f7 = '', z7 = 0, wasFront = false, ret7 = false, ups = 0, upRet = 0;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay7 = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) f7 = m[1];
                if (Math.abs(lay7 - 5.2) > 1e-6) return;
                if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) z7 = +m[1];
                if (/^G1 E-/.test(l)) ret7 = true;
                if (/^G1 X[-\d.]+ Y[-\d.]+ E[\d.]/.test(l)) { const front = f7 === 'Overhang wall' && z7 < 5.3;
                  if (!front && wasFront && z7 < 5.5) { ups++; if (ret7) upRet++; }
                  wasFront = front; ret7 = false; } });
              check('...from the wave up onto the first strip a bare step: ' + ups + ' times, ' + upRet + ' with a retraction', r.ok && ups > 5 && upRet <= 1, JSON.stringify([ups, upRet]));
              /* ...BACK TO THE WAVE WITH A CLEAN TIP (the owner watching, 2026-12-21: the glob "coming down ... from top line to wave", riding the
                 nozzle along the new front to the turn): the last line of each stop wiped back along itself as it retracts, level */
              let lay8 = 0, f8 = '', z8 = 0, wiped = false, wipeZ = false, inW = false, built8 = false, rets8 = 0, wiped8 = 0, rose8 = 0;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay8 = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) f8 = m[1];
                if (Math.abs(lay8 - 5.2) > 1e-6) return;
                if (l === '; WIPE_START') { inW = true; wiped = true; wipeZ = false; } if (l === '; WIPE_END') inW = false;
                if (inW && /^G1 X.* Z[\d.]/.test(l)) wipeZ = true;
                if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) z8 = +m[1];
                if (/^G1 X[-\d.]+ Y[-\d.]+ E[\d.]/.test(l)) { const front = f8 === 'Overhang wall' && z8 < 5.3;
                  if (front && built8) { rets8++; if (wiped) wiped8++; if (wiped && wipeZ) rose8++; }
                  built8 = !front && z8 > 5.3; wiped = false; } });
              check('...back to the wave with a clean tip: ' + rets8 + ' returns from a strip, ' + wiped8 + ' after a wipe along the last line, ' + rose8 + ' of the wipes rising', r.ok && rets8 > 5 && wiped8 === rets8 && rose8 === 0, JSON.stringify([rets8, wiped8, rose8]));
              /* ...AND THAT RETURN IS SHORT: the last line of the stop ends on the side the wave goes on from (the owner's 30 mm wide lip,
                 2026-12-21: 17 returns of 18 from the far side, across the whole lip with the filament drawn back) */
              let f9prev = '', f9last = '', lay9 = 0, f9 = '', z9 = 0, px9 = 0, py9 = 0, ex9 = 0, ey9 = 0, built9 = false, far9 = 0, n9 = 0;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay9 = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) f9 = m[1];
                if (Math.abs(lay9 - 5.2) > 1e-6) return;
                if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) z9 = +m[1];
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2];
                  if (/ E[\d.]/.test(m[3])) { const front = f9 === 'Overhang wall' && z9 < 5.3;
                    if (front && built9 && f9prev === 'Top surface') { n9++; if (Math.abs(py9 - ey9) > 20) far9++; }
                    built9 = !front && z9 > 5.3; f9prev = built9 ? f9last : ''; ex9 = x; ey9 = y; }
                  px9 = x; py9 = y; }
                f9last = f9; });
              check('...and that return is short: ' + n9 + ' returns from the top, ' + far9 + ' from the lip\'s far side', r.ok && n9 > 5 && far9 === 0, JSON.stringify([n9, far9]));
              /* ...THE TOP'S LINES FROM THE BACK OUTWARD (the owner's 60 and 100 mm lips, 2026-12-21: a ridge along the top at every strip and
                 rows of pits - each strip's lines laid from its outer edge back, the last squeezed in between two): every line of the top
                 over the lip further out than the one before it */
              let lay6 = 0, f6 = '', tx = 0, ty = 0, topN = 0, topBack = 0, topLast = -1e9;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay6 = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) f6 = m[1];
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2];
                  if (Math.abs(lay6 - 5.2) < 1e-6 && f6 === 'Top surface' && / E[\d.]/.test(m[3]) && Math.abs(x - tx) < 0.05 && Math.abs(y - ty) > 20) { topN++; if (x < topLast - 0.05) topBack++; topLast = x; }
                  tx = x; ty = y; } });
              check('...the top over the lip from the back outward: ' + topN + ' lines, ' + topBack + ' laid nearer the post than the one before', r.ok && topN > 20 && topBack === 0, JSON.stringify([topN, topBack]));
              /* ...WHAT IS LEFT WHEN THE WAVES ARE DONE, A LAYER AT A TIME (the owner's P1S lip, 2026-12-21: pits across the top where the strips
                 laid after the last front begin, each strip all its layers at once - the heat trapped under): after the last front no line
                 is laid lower than the one before it */
              let z4 = 0, lay4 = 0, f4 = '', lastFront = -1; const exz = [];
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay4 = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) f4 = m[1]; if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) z4 = +m[1];
                if (Math.abs(lay4 - 5.2) < 1e-6 && /^G1 X[-\d.]+ Y[-\d.]+ E[\d.]/.test(l)) { if (f4 === 'Overhang wall' && z4 < 5.3) lastFront = exz.length; exz.push(z4); } });
              const tailZ = exz.slice(lastFront + 1); let downs = 0; for (let q = 1; q < tailZ.length; q++) if (tailZ[q] < tailZ[q - 1] - 1e-6) downs++;
              check('...what is left when the waves are done goes on a layer at a time: ' + tailZ.length + ' lines after the last front, from Z ' + tailZ[0] + ' to ' + tailZ[tailZ.length - 1] + ', ' + downs + ' laid lower than the one before',
                r.ok && tailZ.length > 50 && downs === 0 && tailZ[tailZ.length - 1] > tailZ[0] + 0.5, JSON.stringify([tailZ.length, downs]));
            }
            /* ...UNDER THE WAVE'S FAN (the owner's print, 2026-12-20: "the fan was dropping to 30 while it was still laying the wave ... I have
               not seen a bottom surface like this for a long time" - every strip took the layer's fan): from the first front to the lip's end one
               fan, the wave's */
            {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 97 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 2, waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6, waveFloorPattern: 'hilbertcurve' }) });
              const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
              let lay = 0, fan = -1, on = false, under = 0, built = 0, fans = [], zc = 0;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay = +m[1]; if (Math.abs(lay - 5.2) > 1e-6) return;
                if ((m = /^M106 S([\d.]+)/.exec(l))) { fan = +m[1]; fans.push(fan); if (fan === 255) on = true; }
                if ((m = /^G1 Z([\d.]+)$/.exec(l))) zc = +m[1];
                if (on && zc > 5.3 && /^G1 X.* E[\d.]/.test(l)) { built++; if (fan < 255) under++; } });
              check('...under the wave\'s fan: the fan through the wave layer ' + fans.join(' > ') + ', ' + built + ' built lines after the first front, ' + under + ' of them under less than the wave\'s',
                r.ok && built > 1000 && under === 0 && fans.filter(f => f === 255).length === 1, JSON.stringify([fans, built, under]));
            }
            /* ...and a FLOOR FAN set with it (the owner's next file, floor fan 50: wave 100 > the layer's 30 > floors 50 > 30 > 100 at every
               strip): the floors at theirs, the rest at the wave's, never by way of the layer's fan */
            {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 98 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 2, waveFloorFan: 50, waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6, waveFloorPattern: 'hilbertcurve' }) });
              const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
              let lay = 0, on = false; const seen = {};
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay = +m[1]; if (Math.abs(lay - 5.2) > 1e-6) return;
                if ((m = /^M106 S([\d.]+)/.exec(l))) { if (+m[1] === 255) on = true; if (on) seen[m[1]] = (seen[m[1]] || 0) + 1; } });
              delete seen['0'];   /* (the print's end, in the same block) */
              /* ...and OFF THE WAVE TO A STRIP, UP: with a floor fan the floor lines count as wave strands, and the step from a front's end to the
                 strip behind it skimmed the fronts just laid (the owner's 60 mm lip, 2026-12-20: flattened wedges in from the edge every 9 mm) */
              let zq = 0, fq = '', ox = 0, oy = 0, pendT = null, lowT = 0, deps = 0;
              gl.forEach(l => { let m; if ((m = /^; FEATURE: (.*)$/.exec(l))) fq = m[1];
                if ((m = /^G1 Z([\d.]+)$/.exec(l))) { zq = +m[1]; if (pendT) pendT.push(zq); }
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2], ex = / E[\d.]/.test(m[3]), zm = /Z([\d.]+)/.exec(m[3]);
                  if (ex) { if (fq === 'Overhang wall' && zq < 5.3 && Math.abs(y - oy) > 20) pendT = [];
                    else { if (pendT && zq > 5.3) { deps++; if (!(Math.max(...pendT, 0) > 5.7)) lowT++;   /* (the first climb, nothing built yet: a hop to 5.8) */ } pendT = null; } }
                  else if (pendT) pendT.push(zm ? +zm[1] : zq);
                  if (zm) zq = +zm[1]; ox = x; oy = y; } });
              check('...and off the wave to a strip the nozzle goes UP first: ' + deps + ' departures, ' + lowT + ' of them a travel at the fronts\' height', r.ok && deps > 5 && lowT === 0, JSON.stringify([deps, lowT]));
              const ks = Object.keys(seen).sort();
              check('...and a floor fan of 50 % with it: after the first front the fan set to ' + JSON.stringify(seen) + ' - the wave\'s and the floors\', and the layer\'s once at the end',
                r.ok && seen['255'] > 5 && seen['127.5'] > 5 && ks.length === 3 && ks.filter(k => k !== '255' && k !== '127.5').every(k => seen[k] === 1), JSON.stringify(seen));
            }
            /* ...A HEAD START (waveBuildLead; the owner, 2026-12-20: "give the wave a bit more of a head start, so the floors aren't so close
               behind. The wave doesn't need immediate trailing to fly straight and flat"): 6 mm - at every climb the waves are that much further
               out than the strip laid; and sparse infill steps across an open cell retracted ("some of it is getting dragged onto the wave") */
            {
              const lead = async (mm) => {
                const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 99 }], a1.bed), { config: tpl, printer: a1 },
                  { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 0, waveInfillAll: true, waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6, waveBuildLead: mm, waveFloorPattern: 'hilbertcurve' }) });
                const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
                let lay = 0, zc = 0, ft = '', px = 0, py = 0, wx = -1e9, gap = 1e9, pend = 1e9, retr = false, bare = 0, bareP = false, was = false, sl = null, lastEx = false, plunge = 0; const sls = [];
                gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay = +m[1]; if (Math.abs(lay - 5.2) > 1e-6) return;
                  if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
                  /* (straight down where the last line ended, before any travel: into what was just laid) */
                  if ((m = /^G1 Z([\d.]+)$/.exec(l)) && lastEx && +m[1] < zc - 0.05) plunge++;
                  if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) zc = +m[1];
                  if (/^G1 E-/.test(l)) retr = true;
                  if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2], ex = / E[\d.]/.test(m[3]);
                    /* (strips with a front still to come after them: what is left when the waves are done is laid behind no front) */
                    if (ex && ft === 'Overhang wall' && zc < 5.3) { wx = Math.max(wx, x); gap = Math.min(gap, pend); }
                    if (ex && zc > 5.3 && wx > -1e9) pend = Math.min(pend, wx - Math.max(x, px));
                    /* (a travel between two sparse infill lines over a millimetre, no retraction before it) */
                    if (!ex && zc > 5.3 && ft === 'Sparse infill' && was && !retr && Math.hypot(x - px, y - py) > 1.05) bareP = true;
                    /* (...counted when the next line laid is sparse infill too: the step on to the wall beside it crosses no open cell) */
                    if (ex) { if (bareP && ft === 'Sparse infill') bare++; bareP = false; }
                    /* (the sparse infill's strokes: along the fronts, each whole in its strip - not the profile's pattern cut a strip wide) */
                    if (ex && zc > 5.3 && ft === 'Sparse infill') { if (!sl) { sl = { len: 0 }; sls.push(sl); } sl.len += Math.hypot(x - px, y - py); } else sl = null;
                    lastEx = ex;
                    was = ex && ft === 'Sparse infill'; if (ex) retr = false;
                    px = x; py = y; } });
                const sv = sls.map(q => q.len).sort((p, q) => p - q);
                return { ok: r.ok, gap: +gap.toFixed(2), bare, plunge, sparse: sv.length, sparseMed: sv.length ? +sv[sv.length >> 1].toFixed(1) : 0, sparseShort: sv.filter(v => v < 3).length };
              };
              const l0 = await lead(0), l6 = await lead(6);
              check('...a head start of 6 mm: the nearest a built line comes to the wave\'s leading edge ' + l6.gap + ' mm (with none: ' + l0.gap + '); sparse infill steps over a millimetre without a retraction: ' + l6.bare + '; its strokes ' + l6.sparse + ', half over ' + l6.sparseMed + ' mm, ' + l6.sparseShort + ' under 3 mm; the nozzle brought straight down onto a line just laid (the last strips, top of one to the foot of the next - the owner\'s 60 mm lip: "bounces down like it\'s a spring board"): ' + l6.plunge + ' times',
                l0.ok && l6.ok && l6.gap > 5 && l0.gap < 2.5 && l6.gap - l0.gap > 4 && l6.plunge === 0 && l0.plunge === 0 && l6.bare === 0 && l0.bare === 0 && l6.sparse > 0 && l6.sparseMed > 20 && l6.sparseShort <= l6.sparse / 10, JSON.stringify([l0, l6]));
            }
            /* ...A FULL HEAD START: THE WHOLE WAVE, THEN THE SAME STEPPED BUILD (the owner, 2026-12-22: "it starts laying hilbert right in the
               middle of the wave, first thing ... operate the same way it builds with build as it goes, but with a delayed start"): a head
               start longer than the reach - nothing built before the last front, and after it strip by strip from the post out, each climbed */
            {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 99 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 0, waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6, waveBuildLead: 99, waveFloorPattern: 'hilbertcurve' }) });
              const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
              let lay = 0, zc = 0, ft = '', px = 0, fronts = 0, builtN = 0, early = 0, hi = 0, climbs = 0, back = 0, lowX = -1e9, runX = -1e9;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay = +m[1]; if (Math.abs(lay - 5.2) > 1e-6) return;
                if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
                if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) zc = +m[1];
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], ex = / E[\d.]/.test(m[3]);
                  if (ex && ft === 'Overhang wall' && zc < 5.3) { fronts++; early += builtN; builtN = 0; }
                  if (ex && zc > 5.3) { builtN++;
                    /* (down to the first built layer again after a climb: a new strip - which begins no nearer the post than the last) */
                    if (zc < 5.45) { if (hi > 5.75) { climbs++; if (runX < lowX - 0.5) back++; lowX = runX; runX = -1e9; } hi = zc; runX = Math.max(runX, x, px); }
                    else hi = Math.max(hi, zc); }
                  px = x; } });
              check('...a head start past the tip: ' + fronts + ' fronts with ' + early + ' built lines laid before the last of them; after it ' + builtN + ' built lines in ' + (climbs + 1) + ' strips, each climbed from the first layer, ' + back + ' begun nearer the post than the one before',
                r.ok && fronts > 20 && early === 0 && builtN > 100 && climbs >= 3 && back === 0, JSON.stringify({ fronts, early, builtN, climbs, back }));
            }
            /* ...CASCADE LAYERS COUNT FROM THE FLOORS (the owner, 2026-12-22: "How many layers in the cascade should follow the floors? ... 0 means
               floors only"): two floors, the first tied - at 0 the second floor goes down with the wave and nothing higher; at 2, two more */
            {
              const one = async (after) => {
                const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 99 }], a1.bed), { config: tpl, printer: a1 },
                  { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeed: 4, waveFloorPatterns: 'wave, hilbert', waveBuildUp: true, waveBuildLayers: after }) });
                const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
                let lay = 0, zc = 0, top = 0, f2 = 0, ft = '';
                const bb = () => [Infinity, Infinity, -Infinity, -Infinity], tie = bb(), fl = bb(), grow = (B, x, y) => { B[0] = Math.min(B[0], x); B[1] = Math.min(B[1], y); B[2] = Math.max(B[2], x); B[3] = Math.max(B[3], y); };
                gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay = +m[1];
                  if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1].trim();
                  if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) zc = +m[1];
                  if (Math.abs(lay - 5.2) < 1e-6 && (m = /^G1 X([-\d.]+) Y([-\d.]+) E[\d.]/.exec(l))) { if (zc > top) top = zc;
                    if (Math.abs(zc - 5.4) < 1e-6 && ft === 'Overhang wall') grow(tie, +m[1], +m[2]);
                    if (Math.abs(zc - 5.6) < 1e-6) { f2++; if (!/wall/i.test(ft)) grow(fl, +m[1], +m[2]); } } });
                /* (how far the tied floor reaches past the second floor's fill, the worst side: the cap's strip at the post was left sparse) */
                const short = Math.max(fl[0] - tie[0], fl[1] - tie[1], tie[2] - fl[2], tie[3] - fl[3]);
                return { ok: r.ok, top: +top.toFixed(2), f2, short: +short.toFixed(2) };
              };
              const c0 = await one(0), c2 = await one(2);
              check('...Cascade Layers count from the floors: at 0 the wave\'s block goes up to ' + c0.top + ' (the second floor, ' + c0.f2 + ' strokes of it), at 2 to ' + c2.top,
                c0.ok && c2.ok && c0.top === 5.6 && c0.f2 > 100 && c2.top === 6, JSON.stringify([c0, c2]));
              /* ...AND NO MORE THAN 10 LAYERS A CLIMB (the owner's P1S, the Step-back stairs, 2026-12-24: "cap the cascade at 10") */
              { const c9 = await one(30);
                check('...the cascade climbs no more than 10 layers at a time: 30 layers asked after the 2 floors, the wave\'s block up to ' + c9.top + ' on a piece 7 layers over the band', c9.ok && c9.top <= 7.2 + 1e-6 && c9.top >= 6.4, JSON.stringify(c9)); }
              /* ...THE FLOORS COVER THE WAVE CAP (the owner, 2026-12-22: "the floors skipped a whole section of the wave, never came back") */
              check('...the second floor\'s fill reaches as far as the tied floor on every side, the cap\'s strip at the post included (short by ' + c0.short + ' mm at most)', c0.short < 0.8, JSON.stringify(c0));
            }
            /* ...THE BRIDGE LAYER'S OWN PATTERN (the owner, 2026-12-24: "still trying to figure out where this rectilinear pattern keeps coming from") */
            {
              const one = async (bp) => {
                const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 99 }], a1.bed), { config: tpl, printer: a1 },
                  { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: true, waveSpeed: 4, waveFloorPatterns: 'wave, hilbert', waveBuildUp: true, waveBuildLayers: 1, topLayers: 1, topThick: 0, density: 30, waveBridgePattern: bp }) });
                let ft = '', x = 0, y = 0, z = 0, turns = 0, e = 0, a0 = null;
                (r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : []).forEach(l => { let m; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1].trim(); if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) z = +m[1];
                  if (!(m = /^G1 X([-\d.]+) Y([-\d.]+)(?:.* E([\d.]+))?/.exec(l))) return; const an = Math.atan2(+m[2] - y, +m[1] - x); if (ft === 'Bridge' && z > 5.3 && +m[3] > 0) { e += +m[3]; if (a0 != null && Math.abs(Math.sin(an - a0)) > 0.3) turns++; a0 = an; } x = +m[1]; y = +m[2]; });
                return { turns, e };
              };
              const [st, hb] = await Promise.all([one('straight'), one('hilbertcurve')]);
              check('...the bridge layer over the infill in the pattern picked: Hilbert curve turns ' + hb.turns + ' times to the straight lines\' ' + st.turns + ', on the same plastic (' + (hb.e / st.e).toFixed(2) + ')', st.e > 0 && hb.turns > 3 * st.turns && Math.abs(hb.e / st.e - 1) < 0.12, JSON.stringify([st, hb]));
            }
            /* ...THE INFILL'S LINES ALONG THE WAVE ARE THE CASCADE'S LAYERS' ONLY (the owner, 2026-12-24: "limit it to the cascade only layers ...
               make it a choice in the infill patterns in case I decide to use it all the way up"): two floors and one layer after them
               cascaded - since 2026-12-29 ("Follow my pattern") that layer the grid too, as the layers over it; waveInfillAll: the lines on both */
            {
              const one = async (all) => {
                const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 99 }], a1.bed), { config: tpl, printer: a1 },
                  { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: true, waveSpeed: 4, waveFloorPatterns: 'wave, hilbert', waveBuildUp: true, waveBuildLayers: 1,
                    topLayers: 1, topThick: 0, density: 30, pattern: 'grid', waveInfillAll: all, waveReturnRetract: all ? 0.4 : 0 }) });
                const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
                let zc = 0, ft = '', x = 0, y = 0; const len = {};
                gl.forEach(l => { let m; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1].trim();
                  if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) zc = +m[1];
                  if ((m = /^G[01] X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const nx = +m[1], ny = +m[2];
                    if (/ E[\d.]/.test(m[3]) && ft === 'Sparse infill') { const k = zc.toFixed(1), d = Math.hypot(nx - x, ny - y), o2 = len[k] || (len[k] = { along: 0, all: 0 });
                      o2.all += d; if (Math.abs(nx - x) < 0.02 * d) o2.along += d; }
                    x = nx; y = ny; } });
                const share = (k) => len[k] && len[k].all > 5 ? +(len[k].along / len[k].all).toFixed(2) : null;
                /* (Return retract: after a climb's last line 0.4 mm more pulled, then down to the wave and only the retraction pushed back) */
                const back = (gl.join('\n').match(/G1 E-\.4 F1800\n(?:M204 S\d+\n)?G1 Z[\d.]+\nG1 X[-\d.]+ Y[-\d.]+ F\d+\nG1 Z5\.2\nG1 E\.8 F/g) || []).length;
                return { ok: r.ok, cascade: share('5.8'), over: share('6.2'), back };
              };
              const off = await one(false), on = await one(true);
              check('...the infill\'s lines along the wave, the grid chosen: on the cascade\'s layer ' + off.cascade + ' of its length, on a layer over the cascade ' + off.over + '; with Lines along the wave chosen ' + on.cascade + ' and ' + on.over,
                off.ok && on.ok && off.cascade !== null && off.cascade < 0.2 && off.over !== null && off.over < 0.2 && on.cascade > 0.95 && on.over > 0.95, JSON.stringify([off, on]));
              check('...Return retract 0.4 mm (the owner, 2026-12-24: "it comes shooting out fast on that return"): ' + on.back + ' returns to the wave each pull 0.4 mm more and push back the retraction alone; none without it (' + off.back + ')', on.back > 3 && off.back === 0, JSON.stringify([off.back, on.back]));
            }
            /* ...A PATTERN FOR EACH FLOOR (waveFloorPatterns; the owner, 2026-12-22: "wave-wave hilbert"): "wave, hilbert" - one floor tied in the
               sweep, the next a Hilbert curve in its own layer, the one after neither */
            {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'capd', soup, sourceId: 99 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeed: 4, waveFloorLayers: 0, waveFloorPatterns: 'wave 9, hilbert' }) });
              const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
              let lay = 0, zc = 0, ft = '', tied1 = 0, tied2 = 0, f2 = 0, f3 = 0;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay = +m[1];
                if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
                if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) zc = +m[1];
                if (/^G1 X[-\d.]+ Y[-\d.]+ E[\d.]/.test(l)) {
                  if (Math.abs(lay - 5.2) < 1e-6 && ft === 'Overhang wall') { if (Math.abs(zc - 5.4) < 1e-6) tied1++; if (zc > 5.5) tied2++; }
                  if (ft === 'Internal solid infill') { if (Math.abs(lay - 5.6) < 1e-6) f2++; if (Math.abs(lay - 5.8) < 1e-6) f3++; }
                } });
              check('...a pattern for each floor, "wave 9, hilbert" (the tied floor at 9 mm/s): ' + tied1 + ' tied lines on the first floor and ' + tied2 + ' higher, ' + f2 + ' strokes of Hilbert curve on the second, ' + f3 + ' of fill on the layer after',
                r.ok && tied1 > 20 && tied2 === 0 && f2 > 1000 && f3 < f2 / 4 && gl.filter(l => / F540$/.test(l)).length > 20 /* (the tied floor at its own 9 mm/s) */, JSON.stringify([r.ok, tied1, tied2, f2, f3]));
            }
            /* ...A SMALL POST BUILT WHOLE (the owner, 2026-12-20: "this little back ledge that gets left behind ... I don't understand the logic
               of building half the ramp while the toolhead is already there"): the test piece's 6 mm post, 3.6 mm over the band - every layer
               above the waves in the wave layer's block, none after it */
            {
              const tri = []; const bxs = (x0, y0, z0, x1, y1, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
                [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => tri.push(...v[i]))); };
              bxs(-18, -20, 0, -12, 20, 7.2); bxs(-12, -20, 5, 18, 20, 7.2);   /* (10 layers over the band: the most the cascade climbs at a time, 2026-12-24) */
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'small', soup: new Float32Array(tri), sourceId: 94 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { timelapse: false, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 2, waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6, waveFloorPattern: 'hilbertcurve' }) });
              const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
              const zs = gl.map(l => /^; Z_HEIGHT: ([\d.]+)$/.exec(l)).filter(Boolean).map(m => +m[1]);
              check('...a small post built whole with its lip: the last layer block Z ' + zs[zs.length - 1] + ' (the wave layer), nothing left to lay after it', r.ok && Math.abs(zs[zs.length - 1] - 5.2) < 1e-6, JSON.stringify(zs.slice(-4)));
            }
            /* ...ROUND AN OUTSIDE CORNER (the Waves test's other shapes, 2026-12-21: a 10 mm square post, the band 20 mm out on two sides and
               round the corner): a front there is 1.4 times as far from the post at its corner as along its sides - no strip laid past
               where the fronts' sides have got to (laid on air, the last fronts driven through it), and no travel climbing through what
               stands round the post: a hop over the built strips goes straight up first */
            {
              const tri = []; const bxs = (x0, y0, z0, x1, y1, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
                [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => tri.push(...v[i]))); };
              bxs(-15, -15, 0, -5, -5, 7.6); bxs(-15, -15, 5, 15, 15, 7.6);
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'corner', soup: new Float32Array(tri), sourceId: 97 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { timelapse: false, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 2, waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6, waveFloorPattern: 'hilbertcurve' }) });
              const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
              /* (how far out a point is, as the fronts go: past the post's corner at 85, 85 on either side) */
              const sOf = (x, y) => Math.max(x - 85, y - 85);
              let lay = 0, zc = 0, ft = '', px = 0, py = 0, reach = -1e9, ahead = 0, lifted = 0, ramps = 0, built = false;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) lay = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
                if (Math.abs(lay - 5.2) > 1e-6) return;
                if ((m = /^G1 Z([\d.]+)$/.exec(l))) zc = +m[1];
                if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const x = +m[1], y = +m[2], ex = / E[\d.]/.test(m[3]), zr = / Z([\d.]+)/.exec(m[3]);
                  if (ex && ft === 'Overhang wall' && zc < 5.3) reach = Math.max(reach, Math.min(sOf(px, py), sOf(x, y)));
                  else if (ex && zc > 5.3) { built = true; lifted++; if (Math.max(sOf(px, py), sOf(x, y)) > reach + 0.6) ahead++; }
                  if (!ex && zr && built && Math.hypot(x - px, y - py) > 3) ramps++;      /* (a travel that climbs as it goes, strips standing) */
                  if (zr) zc = +zr[1];
                  px = x; py = y; } });
              check('...round an outside corner: ' + lifted + ' lines built above, ' + ahead + ' of them past where the fronts\' sides had got to; ' + ramps + ' travels climbing as they go over the strips',
                r.ok && lifted > 500 && ahead === 0 && ramps === 0, JSON.stringify([r.reason, lifted, ahead, ramps]));
            }
            /* ...AND AWAY FROM IT OVER ITS TOP (the owner's print, 2026-12-20: "slight collision immediately after the lip completed, before
               heading back to finish the pillar" - the layer change's spiral came down from the built top to the wave layer's hop): a taller
               piece, the post's back still to lay when the lip is done - no move after the lip under its top until the layers reach it */
            {
              const tri = []; const bxs = (x0, y0, z0, x1, y1, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
                [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => tri.push(...v[i]))); };
              bxs(-42, -20, 0, -12, 20, 8.6); bxs(-12, -20, 5, 18, 20, 8.6);   /* (a post 30 mm deep: more than is built whole with the waves) */
              const r = await PRINT.build(PRINT.pieceObjects([{ name: 'tall', soup: new Float32Array(tri), sourceId: 96 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { timelapse: false, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 2, waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6, waveFloorPattern: 'hilbertcurve' }) });
              const gl = r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
              let lay = 0, zc = 0, top = 0, after = 0, low = 0, lowest = 99;
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { lay = +m[1]; return; }
                if (!(m = /^G[0-3] .*Z([\d.]+)/.exec(l))) return;
                zc = +m[1];
                if (Math.abs(lay - 5.2) < 1e-6) { if (/^G1 Z[\d.]+$/.test(l)) top = Math.max(top, zc); }   /* (a bare G1 Z: down to a line's height) */
                /* (after the lip: a lift or a travel - a move in X and Y - under its top; coming down onto the post's back is a bare G1 Z) */
                else if (lay > 5.3 && lay < top - 0.05 && /^G3 |^G1 X/.test(l) && !/ E/.test(l)) {   /* (not a wipe: that one is on the line just laid) */ after++; if (zc < top) low++; lowest = Math.min(lowest, zc); } });
              check('...and away from it over its top: a taller piece, the post\'s back still to lay (built to Z ' + top + '): ' + after + ' lifts and travels on the layers after, the lowest at Z ' + lowest + ', ' + low + ' under the top',
                r.ok && top > 8 /* (all 17 of its layers: the A1 mini climbs 18, 2026-12-24) */ && after > 5 && low === 0, JSON.stringify([top, after, low, lowest]));
              /* ...THE CASCADE'S CLIMB IS THE PRINTER'S (the owner, 2026-12-24: "push the limit up to 18 for the mini", the P1S at 10): the same
                 piece as the P1S's stops 10 layers up, at 7.2 */
              const rP = await PRINT.build(PRINT.pieceObjects([{ name: 'tall', soup: new Float32Array(tri), sourceId: 96 }], a1.bed), { config: Object.assign({}, tpl, { printer_model: 'Bambu Lab P1S' }), printer: a1 },
                { settings: Object.assign({}, base, { timelapse: false, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeed: 4, waveFloorLayers: 2, waveBuildUp: true, waveBuildLayers: 200, waveBuildStep: 2, waveBuildBack: 0.6 }) });
              const topIn = (r2) => { let ly = 0, zz = 0, tp = 0; (r2.g || []).forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) ly = +m[1]; if ((m = /^G[0-3] .*Z([\d.]+)/.exec(l))) zz = +m[1]; if (Math.abs(ly - 5.2) < 1e-6 && /^G1 X.* E[\d.]/.test(l) && zz > tp) tp = zz; }); return +tp.toFixed(2); };
              const tA = topIn({ g: gl }), tP = topIn({ g: rP.ok ? L.text(await L.R.openZip(rP.bytes).read('Metadata/plate_1.gcode')).split('\n') : [] });
              check('the cascade climbs as high as the printer clears: on the A1 mini all 17 layers (to Z ' + tA + '), on the P1S 10 (to Z ' + tP + ')', tA === 8.6 && tP === 7.2, JSON.stringify([tA, tP, rP.reason]));
            }
            const bk = Object.keys(b1.back).map(Number).sort((p, q) => p - q).map(z => b1.back[z.toFixed(1)]);
            check('...the first climb is a slope: each layer\'s first strip stops further back than the one below (' + bk.join(', ') + ')', bk.length >= 5 && bk.every((v, k) => !k || v <= bk[k - 1] + 0.05) && bk[0] - bk[bk.length - 1] > 2, JSON.stringify(b1.back));
          }
          /* ...A GAP HELD ON FACING SIDES BY ONE ISLAND - a box's lid (four walls), a slot (three): grown from one side of it, the fronts sweeping
             straight across from the longest held edge onto the far wall, each front laid end to end (wall, gap, wall) - not grown in from every
             wall to meet itself mid-air (the owner, 2026-12-07: "cover the gaps") */
          {
            const bx = (x0, x1, y0, y1, z0, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], t = [];
              [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => t.push(...v[i]))); return t; };
            const shapes = { lid: [bx(0, 4, 0, 34, 0, 5), bx(30, 34, 0, 34, 0, 5), bx(4, 30, 0, 4, 0, 5), bx(4, 30, 30, 34, 0, 5), bx(0, 34, 0, 34, 5, 5.2)],
                             slot: [bx(0, 4, 0, 34, 0, 5), bx(30, 34, 0, 34, 0, 5), bx(4, 30, 0, 4, 0, 5), bx(0, 34, 0, 34, 5, 5.2)] };
            const got = {};
            for (const nm of Object.keys(shapes)) {
              const r = await PRINT.build(PRINT.pieceObjects([{ name: nm, soup: new Float32Array([].concat(...shapes[nm])), sourceId: 93 }], a1.bed), { config: tpl, printer: a1 },
                { settings: Object.assign({}, base, { waveOverhangs: true, waveBridges: true, waveCap: true, waveOutline: false }) });
              if (!r.ok) { got[nm] = r.reason; continue; }
              const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, ft = '', last = null; const seg = [];
              gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
                if ((m = /^G1 X([\d.]+) Y([\d.]+)/.exec(l))) { const q = [+m[1], +m[2]]; if (Math.abs(z - 5.2) < 1e-6 && ft === 'Overhang wall' && /E[\d.]/.test(l) && last) seg.push([last, q]); last = q; } });
              const xs = seg.filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) > 1).map(([a]) => a[0]);
              let up = 0, dn = 0; for (let i = 1; i < xs.length; i++) { if (xs[i] > xs[i - 1] + 0.05) up++; else if (xs[i] < xs[i - 1] - 0.05) dn++; }
              const across = seg.filter(([a, b]) => Math.abs(b[0] - a[0]) > 1).length;
              got[nm] = { pieces: seg.length, up, dn, across };
            }
            const ok1 = q => q && typeof q === 'object' && q.pieces > 100 && (q.up === 0 || q.dn === 0) && q.up + q.dn > 60 && q.across === 0;
            check('...a gap held on facing sides by one island - a lid on four walls, a slot on three: swept across from one side, every front straight and laid end to end (' +
                  Object.keys(got).map(k => k + ' ' + (typeof got[k] === 'object' ? got[k].pieces + ' pieces, ' + (got[k].up || got[k].dn) + ' steps one way, ' + (got[k].up && got[k].dn ? 'some back' : 'none back') : got[k])).join('; ') + ')',
              ok1(got.lid) && ok1(got.slot), JSON.stringify(got));
          }
          /* ...A PART'S OWN SETTINGS (the card's Object scope): the join and the span on one plate, the span alone from one side - its fronts
             start at its big column and cross; the join's still meet in the middle; the plate's settings the same */
          const twoOf = async (over) => {
            const soupAt = (nm, dx) => { const b = fs.readFileSync(path.join(ROOT, 'models', 'wave-reach', nm + '.stl')), n = b.readUInt32LE(80), a = new Float32Array(n * 9);
              for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) a[i * 9 + k] = b.readFloatLE(84 + i * 50 + 12 + k * 4) + (k % 3 === 0 ? dx : 0); return a; };
            const pcs = PRINT.pieceObjects([{ name: 'join', file: 'join.stl', soup: soupAt('band_join_16', -35), sourceId: 71 }, { name: 'span', file: 'span.stl', soup: soupAt('band_span_16', 5), sourceId: 72, printOver: over }], a1.bed);
            const r = await PRINT.build(pcs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveBridges: true, waveCap: true, waveOutline: false }) });
            const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, ob = '', ft = ''; const xs = {};
            gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if ((m = /^; OBJECT_ID: (\d+)/.exec(l))) ob = m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1];
              if (Math.abs(z - 5.2) < 1e-6 && ft === 'Overhang wall' && (m = /^G1 X([\d.]+) Y[\d.]+ E[\d.]/.exec(l))) (xs[ob] = xs[ob] || []).push(+m[1]); });
            return { r, pcs, xs: Object.keys(xs).sort().map(k => xs[k]) };
          };
          const own = await twoOf({ waveSpacing: 0.5 }), none = await twoOf(null);
          const sameJoin = JSON.stringify(own.xs[0]) === JSON.stringify(none.xs[0]);
          check('...a part\'s own settings: the span alone at its own wave spacing 0.5 (' + own.xs[1].length + ' strands, ' + none.xs[1].length +
                ' at the plate\'s 0.35), the join beside it as the plate\'s (' + (sameJoin ? 'the same strands' : 'changed') + '), the report naming it',
            own.r.ok && none.r.ok && sameJoin && own.xs[1].length < none.xs[1].length * 0.8 && own.pcs[1].sliceOver && own.pcs[1].sliceOver.waveSpacingMm === 0.5 && !own.pcs[0].sliceOver &&
              own.r.report.objects.filter(o => o.ownOptions).length === 1, JSON.stringify([own.xs[1].length, none.xs[1].length, own.pcs.map(p => p.sliceOver)]));
          /* ...WAVE ACCELERATION 500: the strands laid under M204 S500, the walls under their own */
          const ta = await band('band_reach_40', { waveSpeed: 8, waveTurnLen: 3, waveTurnSpeed: 2, waveAccel: 500 });
          const glA = L.text(await L.R.openZip(ta.r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let zA = 0, aNow = 0; const accW = new Set(), accO = new Set(); let featA = '';
          glA.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zA = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) featA = m[1]; if ((m = /^M204 S(\d+)/.exec(l))) aNow = +m[1];
            if (Math.abs(zA - 5.2) > 1e-6 || !/^G1 X[\d.]+ Y[\d.]+ E[\d.]/.test(l)) return; (featA === 'Overhang wall' ? accW : accO).add(aNow); });
          check('...Wave acceleration 500: every wave strand laid under M204 S500 (' + [...accW] + '), the rest of the layer under its own (' + [...accO] + ')',
            ta.r.ok && accW.size === 1 && accW.has(500) && !accO.has(500) && ta.r.changed.indexOf('wave_overhang_acceleration') >= 0, JSON.stringify([[...accW], [...accO]]));
          const sp40 = await band('band_reach_40', { waveSpeed: 2, waveSpeedStep: 4, waveSpeedEvery: 5 }), vOut = sp40.st.filter(q => q.x > 96.3);
          const v1 = vOut.filter(q => q.x < 101.2).map(q => q.v), v2 = vOut.filter(q => q.x > 101.5 && q.x < 106.2).map(q => q.v), vLast = vOut[vOut.length - 1].v;
          check('...Wave speed test 2 + 4 every 5 mm: 2 mm/s out to 5 mm from the post, 6 to 10, and so on - ' + vLast + ' mm/s at the 40 mm tip',
            sp40.r.ok && v1.every(v => v === 2) && v2.every(v => v === 6) && vLast === 30 && sp40.r.changed.indexOf('wave_overhang_speed_step') >= 0, JSON.stringify([[...new Set(v1)], [...new Set(v2)], vLast]));
          /* ...on the post filled to the gap (0.35 x 0.2), out in the air at the wave's 0.15; and no wipe dragged back along a strand */
          const glS = L.text(await L.R.openZip(tS.bytes).read('Metadata/plate_1.gcode')).split('\n');
          let zS = 0; const eOf = []; let wipes = 0;
          glS.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zS = +m[1]; if (Math.abs(zS - 5.2) > 1e-6) return;
            if ((m = /^G1 X([\d.]+) Y[\d.]+ E([\d.]+)$/.exec(l))) eOf.push([+m[1], +m[2]]); if (/^G1 X.* E-/.test(l)) wipes++; });
          const onPost = eOf.filter(q => q[0] < 95.5), out2 = eOf.filter(q => q[0] > 96.5), r2 = onPost.length > 1 && out2.length ? onPost[1][1] / out2[0][1] : 0;   /* (onPost[0]: the back edge's own strand) */
          check('...the cap\'s strands on the post are filled to the gap, ' + (r2 * 100).toFixed(0) + ' % of a strand in the air (0.07 of 0.15), and no strand ends in a wipe back along it',
            Math.abs(r2 - 0.07 / 0.15) < 0.03 && wipes <= 3, JSON.stringify([r2, wipes]));
        }
        /* BROKEN FLOOR WALLS (wave_overhang_floor_wall_dash / _gap): the floor walls over the waves in dashes, the next floor's over the gaps */
        {
          const tD = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveFloorWalls: 1, waveFloorDash: 3, waveFloorGap: 1 }) });
          const t1Ref = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveFloorWalls: 1 }) });
          const wallX = async (r, zt) => (await movesAt(r, zt)).filter(m => /wall/.test(m.ft) && m.len > 0.05);
          const d1 = await wallX(tD, 5.4), w1 = await wallX(t1Ref, 5.4);
          const sum = v => v.reduce((a2, m) => a2 + m.len, 0);
          check('...Floor wall dash 3 / gap 1: the floor wall over the waves is laid in dashes - about 3/4 of the whole wall\'s length (' + sum(d1).toFixed(1) + ' of ' + sum(w1).toFixed(1) + ' mm), the gaps stepped over without a retraction; the rows write their keys',
            tD.ok && sum(d1) < sum(w1) * 0.9 && sum(d1) > sum(w1) * 0.6 && tD.changed.indexOf('wave_overhang_floor_wall_dash') >= 0, tD.reason);
        }
        /* FLOOR WALL LOOPS (wave_overhang_floor_wall_loops): one loop on the floor layers, none, and the profile's two after them */
        {
          const wallsAt = async (r, zt) => { const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0; const fs = new Set();
            gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if (Math.abs(z - zt) < 1e-6 && (m = /^; FEATURE: (.*)$/.exec(l))) fs.add(m[1]); }); return fs; };
          const t1 = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveFloorWalls: 1 }) });
          const t0w = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveFloorWalls: 0 }) });
          const f1 = await wallsAt(t1, 5.4), f0 = await wallsAt(t0w, 5.4), fOn = await wallsAt(tOn, 5.4), after = await wallsAt(t1, 6.0);
          check('...Floor wall loops 1: the floor layer has its outer wall and no inner; 0: no wall at all; the profile\'s two by default and above the floor; the row writes wave_overhang_floor_wall_loops',
            t1.ok && f1.has('Outer wall') && !f1.has('Inner wall') && !f0.has('Outer wall') && !f0.has('Inner wall') && fOn.has('Inner wall') && after.has('Inner wall') && t1.changed.indexOf('wave_overhang_floor_wall_loops') >= 0,
            JSON.stringify([[...f1], [...f0], [...fOn], [...after]]));
        }
        /* WAVE TEMP (Unlayered's wave_overhang_nozzle_temp): the wave layer at it, the M104 a layer early, back after - no stop */
        const tW = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveTemp: 200 }) });
        const glW = tW.ok ? L.text(await L.R.openZip(tW.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
        let zW = 0; const evW = []; glW.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zW = +m[1]; if ((m = /^; NSO wave temperature: (\d+)/.exec(l))) evW.push([+m[1], zW]); });
        const bodyW = glW.slice(glW.indexOf('; MACHINE_START_GCODE_END'));
        check('...Wave temp 200: the nozzle goes to 200 at the layer change before the waves (' + JSON.stringify(evW) + ') and back to the profile\'s after them, with M104 and no wait; the readout says so',
          tW.ok && evW.length === 2 && evW[0][0] === 200 && Math.abs(evW[0][1] - 5.0) < 1e-6 && Math.abs(evW[1][1] - 5.2) < 1e-6 && evW[1][0] === tW.stats.nozzleTemp || (tW.ok && evW.length === 2 && evW[0][0] === 200 && evW[1][0] > 200 && !bodyW.some(l => /^M109 S200/.test(l)) && tW.stats.waveTemp && tW.stats.waveTemp.layers === 1),
          JSON.stringify([tW.reason, evW, tW.stats && tW.stats.waveTemp]));
        /* ...NEVER REFUSED UNDER THE NOZZLE TEMPERATURE THE PRINT RUNS AT (the owner, 2026-12-21: dialed in at 240 on a 190 - 230 filament, the
           wave temperature typed 235 - "I was already printing out of range, and now that I try to move a little closer, it fails") */
        const tHot = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, nozzleTemp: 255, waveTemp: 250 }) });
        const tOut = await PRINT.build(tee, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { waveOverhangs: true, waveTemp: 250 }) });
        check('...a wave temperature past the filament\'s range but under the nozzle\'s own (255, waves at 250) slices; at the profile\'s nozzle temperature it is refused',
          tHot.ok && !tOut.ok && /wave temperature/.test(tOut.reason || ''), JSON.stringify([tHot.ok, tHot.reason, tOut.ok, tOut.reason]));
        const roofWB = await movesAt(dWB, 5.2);
        check('...Wave overhangs instead of bridges: the doorway\'s roof is grown as waves too, no bridge left', !roofWB.some(m => m.ft === 'Bridge') && roofWB.filter(m => m.ft === 'Overhang wall').reduce((a, m) => a + m.len, 0) > 400,
          JSON.stringify([...new Set(roofWB.map(m => m.ft))]));
        const on = await movesAt(tOn, 5.2), off = await movesAt(tOff, 5.2), up = await movesAt(tOn, 5.4), door = await movesAt(dOn, 5.2), door0 = await movesAt(dOff, 5.2);
        const mid = (on.reduce((a, m) => a + m.x0, 0) / on.length);                          /* the part's middle, x */
        const out5 = m => Math.min(Math.abs(m.x0 - mid), Math.abs(m.x1 - mid)) > 5.5;          /* wholly over the cantilevers */
        const wave = on.filter(m => m.ft === 'Overhang wall'), waveLen = wave.reduce((a, m) => a + m.len, 0);
        check('...on: the slab\'s first layer lays the cantilevers as waves (' + Math.round(waveLen) + ' mm of Overhang wall, no Bridge), everything over them is wave, and the walls stop at the column',
          waveLen > 450 && !on.some(m => m.ft === 'Bridge') && on.filter(out5).every(m => m.ft === 'Overhang wall') &&
            on.filter(m => /wall/.test(m.ft) && m.ft !== 'Overhang wall').every(m => Math.abs(m.x0 - mid) < 5.1 && Math.abs(m.x1 - mid) < 5.1),
          JSON.stringify([Math.round(waveLen), [...new Set(on.map(m => m.ft))]]));
        /* the fronts run along the column's edge (here straight lines across the slab, y), one spacing apart, out to the slab's end */
        const fronts = new Set(wave.filter(m => Math.abs(m.x1 - m.x0) < 1e-3 && m.len > 8 && m.x0 > mid).map(m => Math.round((m.x0 - mid) * 100) / 100));   /* (one side) */
        const fx = [...fronts].sort((a, b) => a - b), steps = fx.slice(1).map((v, k) => +(v - fx[k]).toFixed(2));
        check('...the fronts lie across the slab 0.35 apart (the Unlayered Slicer\'s spacing), from the column\'s edge (' + fx[0] + ' mm from the middle) to its end (' + fx[fx.length - 1] + ')',
          fx.length >= 26 && fx[0] > 5 && fx[0] < 5.3 && fx[fx.length - 1] > 14.4 && steps.slice(0, -1).every(d => Math.abs(d - 0.35) < 0.02)   /* (the last front, at the slab's end, takes what is left) */, JSON.stringify(steps));
        /* the strand: each front at 4 mm/s (F240 - NSO's since 2026-12-07; the Unlayered Slicer's 2), 0.15 mm^3 a mm (E a mm = 0.15 / the filament's area x the flow ratio), the fan at 100 % (S255) */
        const strand = async r => { const gl = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n'); let z = 0, ft = '', f = 0, fan = null, x = null, y = null; const st = { f: new Set(), epm: [], fan: new Set() };
          gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; else if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1]; else if ((m = /^M106 S(\d+)/.exec(l))) fan = +m[1];
            if (!/^G1 /.test(l)) return; const d = {}; l.split(';')[0].replace(/([XYEF])(-?\.?[\d.]+)/g, (a, k, v) => { d[k] = +v; return a; }); if (d.F != null) f = d.F;
            const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y, len = x != null ? Math.hypot(nx - x, ny - y) : 0;
            if (Math.abs(z - 5.2) < 1e-6 && ft === 'Overhang wall' && d.E > 0 && len > 2) { st.f.add(f); st.epm.push(d.E / len); st.fan.add(fan); }
            x = nx; y = ny; });
          return { f: [...st.f], epm: +(st.epm.reduce((a, b) => a + b, 0) / st.epm.length).toFixed(4), fan: [...st.fan] }; };
        const s2 = await strand(tOn), s5 = await strand(t5), fil = Math.PI * 1.75 * 1.75 / 4;
        check('...each front is NSO\'s strand: 4 mm/s (F' + s2.f + '), ' + (s2.epm * fil).toFixed(3) + ' mm^3 a mm with the flow ratio, the fan at ' + s2.fan + '; the rows move each (5 mm/s, 0.1, 80 %: F' + s5.f + ', ' + (s5.epm * fil).toFixed(3) + ', ' + s5.fan + ')',
          s2.f.length === 1 && s2.f[0] === 240 && Math.abs(s2.epm * fil - 0.15 * 0.98) < 0.01 && s2.fan.length === 1 && s2.fan[0] === 255 &&
            s5.f.length === 1 && s5.f[0] === 300 && Math.abs(s5.epm * fil - 0.1 * 0.98) < 0.01 && s5.fan[0] === 204 && t5.changed.indexOf('wave_overhang_line_spacing') >= 0, JSON.stringify([s2, s5]));
        check('...off: the same layer is the profile\'s (no waves - bridge and hanging walls over the air)', off.some(m => m.ft === 'Bridge' || m.ft === 'Overhang wall') && !off.filter(out5).every(m => m.ft === 'Overhang wall'),
          JSON.stringify([...new Set(off.map(m => m.ft))]));
        check('...the layer over the waves is the bottom shell: solid infill, not sparse, over the cantilevers', up.filter(out5).some(m => m.ft === 'Internal solid infill') && !up.filter(out5).some(m => m.ft === 'Sparse infill'),
          JSON.stringify([...new Set(up.filter(out5).map(m => m.ft))]));
        check('...a doorway\'s roof, held at both ends, stays a bridge: its layer is the same with waves on as off', door.some(m => m.ft === 'Bridge') && JSON.stringify(door) === JSON.stringify(door0), JSON.stringify([door.length, door0.length]));
      }
    }

    // AN ADDED FILAMENT'S OWN NAME IN THE FILE (the owner's JAYO PETG, started as ELEGOO PETG, opened in Studio as ELEGOO PETG, 2026-12-04)
    {
      const jid = PRINT.addCustomFilament('JAYO PETG Clear', 'elegoo-petg', null, [220, 250]);
      const jk = jid ? PRINT.filamentKeys(tpl, jid) : {}, ek = PRINT.filamentKeys(tpl, 'elegoo-petg');
      check('an added filament is named in the file by its own name (' + jk.filament_settings_id + '), not its base\'s (' + ek.filament_settings_id + '), so Studio picks its own preset; its base\'s keys stay',
        jk.filament_settings_id === 'JAYO PETG Clear' && ek.filament_settings_id === 'ELEGOO-PETG-A1mini' && jk.filament_type === ek.filament_type, JSON.stringify([jid, jk.filament_settings_id]));
      if (jid) PRINT.removeCustomFilament(jid);
    }

    // FLOATING PIECES (the owner's wave ladder, 2026-12-03: a piece 0.2 mm up - no first layer, no footprint in plate_1.json, refused by the P1S)
    {
      const bxF = (x0, x1, y0, y1, z0, z1) => { const c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], t = []; const q = (a, b, cc, d) => t.push(...a, ...b, ...cc, ...a, ...cc, ...d);
        const P = (k, z) => [c[k][0], c[k][1], z];
        q(P(0, z0), P(3, z0), P(2, z0), P(1, z0)); q(P(0, z1), P(1, z1), P(2, z1), P(3, z1));
        for (let k = 0; k < 4; k++) { const j = (k + 1) % 4; q(P(k, z0), P(j, z0), P(j, z1), P(k, z1)); }
        return Float32Array.from(t); };
      const fl = PRINT.pieceObjects([{ name: 'down', soup: bxF(-20, -10, -5, 5, 0, 5), sourceId: 31 }, { name: 'up', soup: bxF(10, 20, -5, 5, 0.2, 5.2), sourceId: 32 }], a1.bed);
      const st = PRINT.pieceObjects([{ name: 'base', soup: bxF(-10, 10, -10, 10, 0, 5), sourceId: 33 }, { name: 'stacked', soup: bxF(-5, 5, -5, 5, 5, 8), sourceId: 34 }], a1.bed);
      const wF = PRINT.offBed(fl, a1.bed), wS = PRINT.offBed(st, a1.bed);
      const said = PRINT.setDownFloating(fl, wF.floating), lowUp = Math.min(...Array.from(fl[1].soup).filter((v, k) => k % 3 === 2));
      check('a piece standing 0.2 mm above the bed with nothing under it is set down on the bed for the slice, and the readout says so (' + said + '); one stacked on another piece is left where it is',
        wF.floating.length === 1 && Math.abs(lowUp) < 1e-4 && /up \(stood 0\.2 mm up\)/.test(said) && wS.floating.length === 0, JSON.stringify([wF.floating, wS.floating, lowUp]));
      const flUp = PRINT.pieceObjects([{ name: 'down', soup: bxF(-20, -10, -5, 5, 0, 5), sourceId: 31 }, { name: 'up', soup: bxF(10, 20, -5, 5, 0.2, 5.2), sourceId: 32 }], a1.bed);
      const rF = await PRINT.build(flUp, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
      const pj = rF.ok ? JSON.parse(L.text(await L.R.openZip(rF.bytes).read('Metadata/plate_1.json'))) : null;
      check('...and built anyway, plate_1.json still lists every object: the floating one by its first printed layer (' + (pj ? pj.bbox_objects.map(o => o.name).join(', ') : rF.reason) + ')',
        pj && pj.bbox_objects.length === 2, JSON.stringify(pj && pj.bbox_objects));
    }

    // SPEED RAMP and PRINT SPEED (docs/FILAMENTS.md "Keep moving"): the layer-time slowdown eased in and out; the whole print faster or slower
    {
      /* an hourglass: a 20 mm block, a 3 mm neck 4 mm tall, a 20 mm block - the neck's layers slow hard, the blocks' do not */
      const box = (s0, z0, z1) => { const c = [[-s0, -s0], [s0, -s0], [s0, s0], [-s0, s0]], t = []; const q = (a, b, cc, d) => t.push(...a, ...b, ...cc, ...a, ...cc, ...d);
        const P = (i, z) => [c[i][0], c[i][1], z];
        q(P(0, z0), P(3, z0), P(2, z0), P(1, z0)); q(P(0, z1), P(1, z1), P(2, z1), P(3, z1));
        for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; q(P(i, z0), P(j, z0), P(j, z1), P(i, z1)); }
        return t; };
      const hg = Float32Array.from([...box(10, 0, 4), ...box(1.5, 4, 8), ...box(10, 8, 12)]);
      const hObjs = PRINT.pieceObjects([{ name: 'hourglass', file: 'hourglass.stl', soup: hg, sourceId: 11 }], a1.bed);
      const rOwn = await PRINT.build(hObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu' }) });
      const rOff = await PRINT.build(hObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', speedRamp: 0 }) });
      const r25 = await PRINT.build(hObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', speedRamp: 25 }) });
      /* the print speed on a 40 mm slab, whose layers are long enough not to slow for their time */
      const sObjs = PRINT.pieceObjects([{ name: 'slab', file: 'slab.stl', soup: Float32Array.from(box(20, 0, 1.2)), sourceId: 12 }], a1.bed);
      const rP50 = await PRINT.build(sObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { speedPct: 50 }) });
      const rP100 = await PRINT.build(sObjs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
      check('an hourglass slices in CR-TPU with its own speed ramp, with the ramp off and at 25 %; a slab in PLA at 50 % and 100 % speed', [rOwn, rOff, r25, rP50, rP100].every(r => r.ok), [rOwn, rOff, r25, rP50, rP100].map(r => r.reason).join(' | '));
      if ([rOwn, rOff, r25, rP50, rP100].every(r => r.ok)) {
        const g = async r => L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n');
        /* each layer's fastest extruding line (a bridge keeps its own speed, so not those), mm/s, from the second layer */
        const layerF = gl => { const out = []; let k = -1, feat = '', on = false, cf = 0; gl.forEach(l => { let m;
          if (l === '; MACHINE_START_GCODE_END') on = true;
          if (on && /^; CHANGE_LAYER/.test(l)) { k++; out[k] = 0; }
          if ((m = /^; FEATURE: (.*)/.exec(l))) feat = m[1];
          if ((m = /^G1 [^;]*F([\d.]+)/.exec(l))) cf = +m[1];
          if (k >= 0 && !/Bridge|Overhang/i.test(feat) && /^G1 X[\d.]+ Y[\d.]+ E\d*\.?\d+/.test(l)) out[k] = Math.max(out[k], cf / 60); });
          return out.slice(1).filter(v => v > 0); };
        /* the biggest change from one layer to the next, where both print under 30 mm/s (over it the layers' own features differ, ramp or none) */
        const up = a => Math.max(...a.slice(1).map((v, i) => v < 30 || a[i] < 30 ? Math.max(v / a[i], a[i] / v) : 1));
        const fOwn = layerF(await g(rOwn)), fOff = layerF(await g(rOff)), f25 = layerF(await g(r25));
        check('CR-TPU brings a 10 %/layer ramp and no cool wait: the readout says how many layers it eased (' + JSON.stringify(rOwn.stats.speedRamp) + '), and there are no waits or pillar',
          rOwn.stats.speedRamp && rOwn.stats.speedRamp.pct === 10 && rOwn.stats.speedRamp.layers > 4 && !rOwn.stats.coolWait && !rOwn.stats.coolPillar && rOff.stats.speedRamp === null, JSON.stringify([rOwn.stats.speedRamp, rOff.stats.speedRamp]));
        check('...without it the speed jumps at the neck (x' + up(fOff).toFixed(2) + ' from one layer to the next); with it no layer is more than 10 % faster or slower than the one before (x' + up(fOwn).toFixed(2) + '), at 25 % no more than 25 % (x' + up(f25).toFixed(2) + ')',
          up(fOff) > 2 && up(fOwn) < 1.105 && up(f25) < 1.255 && up(f25) > up(fOwn), JSON.stringify([fOff, fOwn].map(a => a.map(x => +x.toFixed(1)))));
        check('...the ramp only slows: no layer prints faster than without it, and the print takes longer (' + Math.round(rOff.stats.seconds) + ' s -> ' + Math.round(rOwn.stats.seconds) + ' s, at 25 % ' + Math.round(r25.stats.seconds) + ' s)',
          fOwn.length === fOff.length && fOwn.every((v, i) => v <= fOff[i] + 0.01) && rOwn.stats.seconds > r25.stats.seconds && r25.stats.seconds > rOff.stats.seconds, JSON.stringify([fOwn.length, fOff.length]));
        const topF = gl => { let on = false, z = 0, mx = 0, cf = 0; gl.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) { z = +m[1]; on = z > 0.3; }
          if ((m = /^G1 [^;]*F([\d.]+)/.exec(l))) cf = +m[1]; if (on && /^G1 X[\d.]+ Y[\d.]+ E\d*\.?\d+/.test(l)) mx = Math.max(mx, cf); }); return Math.round(mx); };
        const f50 = topF(await g(rP50)), f100 = topF(await g(rP100));
        check('Print speed 50 %: every layer but the first at half its speed (the fastest extruding line ' + f100 + ' -> ' + f50 + ' mm/min), the readout says so, the print longer',
          Math.abs(f50 / f100 - 0.5) < 0.02 && rP50.stats.speedPct === 50 && rP100.stats.speedPct === null && rP50.stats.seconds > rP100.stats.seconds, JSON.stringify([f50, f100, rP50.stats.speedPct, rP100.stats.speedPct, rP50.stats.seconds, rP100.stats.seconds]));
      }
    }

    // BRIDGE TEMPERATURE: the bridges at their own nozzle temperature, changed at the printer's park (docs/FILAMENTS.md)
    {
      const cp = objs.slice(0, 1);
      /* THE FILAMENT HOLDS ITS DIALS: CR-TPU brings a bridge temperature of its own on the A1 mini (215); the row at 0 turns it off, a number in the row wins */
      const own = await PRINT.build(cp, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu' }) });
      const plaB = await PRINT.build(cp, { config: tpl, printer: a1 }, { settings: Object.assign({}, base) });
      check('picking CR-TPU is enough: it prints at its own 215 C, its bridges too (the owner\'s 2026-11-15 roof), so it asks for no bridge temperature and makes no stop at the park; nor does the profile\'s PLA',
        own.ok && plaB.ok && own.stats.bridgeTemp === null && plaB.stats.bridgeTemp === null &&
          PRINT.filamentBase(tpl, 'cr-tpu').bridgeTemp === null && PRINT.filamentBase(tpl, 'profile').bridgeTemp === null && PRINT.cleanSettings({ bridgeTemp: '0' }).bridgeTemp === 0 && PRINT.cleanSettings({ bridgeTemp: '' }).bridgeTemp === null,
        JSON.stringify([own.stats && own.stats.bridgeTemp, plaB.stats && plaB.stats.bridgeTemp]));
      const off = await PRINT.build(cp, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', nozzleTemp: 235, bridgeTemp: 0 }) });
      const on = await PRINT.build(cp, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', nozzleTemp: 235, bridgeTemp: 212 }) });
      check('CR-TPU slices with a bridge temperature of 212', off.ok && on.ok, on.reason);
      {
        /* FROM A LAYER ON: every layer from the row's to the top at the bridge temperature - one change in, none out */
        const fr = await PRINT.build(cp, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', nozzleTemp: 235, bridgeTemp: 212, bridgeTempFrom: 5 }) });
        const gf = fr.ok ? L.text(await L.R.openZip(fr.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
        const pk = gf.map((l, i) => /^; NSO bridge temperature/.test(l) ? i : -1).filter(i => i >= 0);
        const zOf = i => { for (let j = i; j >= 0; j--) if (/^; Z_HEIGHT: /.test(gf[j])) return +gf[j].slice(11); return null; };
        check('Bridge temp from layer 5: one change while printing, to 212, a layer early (at layer 4, z 0.8) so the nozzle has cooled by layer 5, and none after it; the readout says so',
          fr.ok && pk.length === 1 && gf[pk[0]] === '; NSO bridge temperature: 212 for the bridges' && gf[pk[0] + 1] === 'M104 S212' && Math.abs(zOf(pk[0]) - 0.8) < 1e-6 &&
            fr.stats.bridgeTemp.fromLayer === 5 && /^212 \u00b0C from layer 5 to the top/.test(PRINT.bridgeTempWords(fr.stats.bridgeTemp)) &&
            PRINT.cleanSettings({ bridgeTempFrom: '1' }).bridgeTempFrom === null && PRINT.cleanSettings({ bridgeTempFrom: '36' }).bridgeTempFrom === 36,
          JSON.stringify([fr.reason, pk.map(i => gf[i] + ' @' + zOf(i)), fr.stats && fr.stats.bridgeTemp]));
      }
      if (off.ok && on.ok) {
        const g = L.text(await L.R.openZip(on.bytes).read('Metadata/plate_1.gcode')).split('\n'), g0 = L.text(await L.R.openZip(off.bytes).read('Metadata/plate_1.gcode')).split('\n');
        const body = g.slice(g.indexOf('; MACHINE_START_GCODE_END'), g.indexOf('; MACHINE_END_GCODE_START')).filter(l => !/^M73 /.test(l));   /* (the progress marks fall where they fall) */
        const parks = []; body.forEach((l, i) => { if (/^; NSO bridge temperature: /.test(l)) parks.push(i); });
        const bt = on.stats.bridgeTemp;
        check('...the coupon has bridges over open air on ' + bt.layers + ' layers, in stretches: ' + bt.changes + ' changes, 212 going in and the layer\'s 235 coming out, in turn',
          bt.layers >= 1 && bt.changes >= 2 && bt.changes % 2 === 0 && bt.changes <= 2 * bt.layers && parks.length === bt.changes &&
            parks.every((i, n) => body[i] === (n % 2 === 0 ? '; NSO bridge temperature: 212 for the bridges' : '; NSO bridge temperature: 235 after the bridges')), JSON.stringify(bt));
        /* ON THE FLY (the owner, 2026-11-30: "no stopping, just nozzle temp changes while it's printing"): each change is the marker and an M104,
           at the layer change, outside any object - no park, no wait, no prime */
        const blockOk = parks.every((i, n) => body[i + 1] === 'M104 S' + (n % 2 === 0 ? 212 : 235) && /^; OBJECT_ID: /.test(body[i + 2]));
        check('...each is an M104 at the layer change, the print going straight on: no park, no M109, no prime', blockOk, body.slice(parks[0] - 2, parks[0] + 5).join(' / '));
        // what is extruded between a park in and the park out is a bridge; the nozzle is retracted when it leaves and primed when it is back
        let feat = '', cold = false, coldOther = 0, coldBridge = 0, lifted = true, lastE = 0, leftRetracted = true;
        body.forEach((l, i) => {
          let m;
          if ((m = /^; FEATURE: (.*)$/.exec(l))) feat = m[1];
          if (/^; NSO bridge temperature: 212/.test(l)) { cold = true; if (lastE >= 0) leftRetracted = false; }
          else if (/^; NSO bridge temperature: 235/.test(l)) { cold = false; if (lastE >= 0) leftRetracted = false; }
          if ((m = /^G1 (?:X[-\d.]+ Y[-\d.]+ )?E(-?\.?[\d.]+)/.exec(l))) { lastE = +m[1]; if (cold && +m[1] > 0 && /^G1 X/.test(l)) { if (feat === 'Bridge') coldBridge++; else coldOther++; } }
        });
        const bridgesAll = body.filter((l, i) => l === '; FEATURE: Bridge').length;
        check('...the open-air bridges are laid at 212 (' + coldBridge + ' bridge moves in the cold stretches)', coldBridge > 20, JSON.stringify({ coldBridge, coldOther, bridgesAll }));
        check('...no M109 in the body, and the file without a bridge temperature has no change either', body.filter(l => /^M109 /.test(l)).length === 0 &&
          !g0.slice(g0.indexOf('; MACHINE_START_GCODE_END'), g0.indexOf('; MACHINE_END_GCODE_START')).some(l => /^M109 |NSO bridge/.test(l)));
        check('...the changes cost no time, and the readout says so', Math.abs(on.stats.seconds - off.stats.seconds) < 5 &&
          PRINT.bridgeTempWords(bt) === 'bridges at 212 \u00b0C on ' + bt.layers + ' layers: ' + bt.changes + ' nozzle temperature changes while printing',
          PRINT.bridgeTempWords(bt) + ' / +' + Math.round(on.stats.seconds - off.stats.seconds) + ' s');
      }
      // a plate of labelled objects: the park is no object's
      const lab = await PRINT.build(objs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', nozzleTemp: 235, bridgeTemp: 212 }) });
      check('a plate of several objects slices with it', lab.ok, lab.reason);
      if (lab.ok) {
        const gl = L.text(await L.R.openZip(lab.bytes).read('Metadata/plate_1.gcode')).split('\n');
        let open = false, inside = 0, n = 0;
        gl.forEach(l => { if (/^M624 /.test(l)) open = true; else if (l === 'M625') open = false; else if (/^; NSO bridge temperature/.test(l)) { n++; if (open) inside++; } });
        check('...no park is inside an object\'s M624 / M625 (a skipped object does not take the temperature change with it): ' + n + ' parks', n > 0 && inside === 0, inside + ' inside');
      }
      const hot = await PRINT.build(cp, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', nozzleTemp: 235, bridgeTemp: 190 }) });
      check('a bridge temperature outside the filament\'s range is refused in words', !hot.ok && /bridge temperature is 190 .C; this filament prints between 200 and 250/.test(hot.reason), hot.reason);
      const same = await PRINT.build(cp, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', nozzleTemp: 235, bridgeTemp: 235 }) });
      check('a bridge temperature that is the layer\'s own changes nothing: no park', same.ok && same.stats.bridgeTemp.changes === 0 &&
        L.text(await L.R.openZip(same.bytes).read('Metadata/plate_1.gcode')) === L.text(await L.R.openZip(off.bytes).read('Metadata/plate_1.gcode')));
    }

    // A FREE BRIDGE IS LAID ACROSS ITS GAP, AND ITS STRETCH PRINTS AT THE BRIDGE TEMPERATURE (the owner's tower level, 2026-11-14)
    {
      // a doorway: two pillars 5 mm wide, 30 mm apart, a roof 3 mm thick over them from 9 mm up, 8 mm deep and open on both faces
      const P2 = [[0, 0], [5, 0], [5, 9], [35, 9], [35, 0], [40, 0], [40, 12], [0, 12]], TR = [[0, 1, 2], [0, 2, 7], [7, 2, 6], [2, 3, 6], [3, 4, 5], [3, 5, 6]];
      const sp = [], D = 8, V = (i, y) => [P2[i][0] - 20, y - D / 2, P2[i][1]];
      TR.forEach(t => { [t[0], t[1], t[2]].forEach(i => sp.push(...V(i, 0))); [t[0], t[2], t[1]].forEach(i => sp.push(...V(i, D))); });       // the two faces
      P2.forEach((q, i) => { const j = (i + 1) % P2.length; [[i, 0], [i, D], [j, D]].forEach(a => sp.push(...V(a[0], a[1]))); [[i, 0], [j, D], [j, 0]].forEach(a => sp.push(...V(a[0], a[1]))); });
      const door = PRINT.pieceObjects([{ name: 'doorway', soup: new Float32Array(sp), sourceId: 1 }], a1.bed);
      const dr = await PRINT.build(door, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', nozzleTemp: 235, bridgeTemp: 215, hangSpeed: 300 }) });   /* hanging walls at the bridge's speed, as Studio prints them (CR-TPU's own 10 is checked after) */
      check('a doorway (a 30 x 8 mm roof between two pillars, open on both faces) slices as CR-TPU with a bridge temperature', dr.ok, dr.reason);
      if (dr.ok) {
        const g = L.text(await L.R.openZip(dr.bytes).read('Metadata/plate_1.gcode')).split('\n');
        const body = g.slice(g.indexOf('; MACHINE_START_GCODE_END'), g.indexOf('; MACHINE_END_GCODE_START'));
        let feat = '', z = 0, x = null, y = null, cold = false, fNow = 0; const br = [], ow = [], coldZ = new Set(), hotFeat = {}, ev = [];
        body.forEach(l => {
          let m;
          if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1];
          else if ((m = /^; FEATURE: (.*)$/.exec(l))) feat = m[1];
          else if ((m = /^; NSO bridge temperature: (\d+)/.exec(l))) { cold = +m[1] === 215; ev.push([+m[1], z]); }
          if (!/^G[0-3] /.test(l)) return;
          const d = {}; l.split(';')[0].replace(/([XYEF])(-?\.?[\d.]+)/g, (a, k, v) => { d[k] = +v; return a; });
          const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
          if (d.F != null) fNow = d.F;
          if (d.E > 0 && x != null && (d.X != null || d.Y != null)) {
            const len = Math.hypot(nx - x, ny - y);
            if (feat === 'Bridge' && z > 8.9) br.push({ len, along: Math.abs(nx - x) / (len || 1), z, f: fNow });
            if (feat === 'Overhang wall' && z > 8.9) ow.push({ len, f: fNow });
            if (cold) coldZ.add(z); else if (z >= 9.1 && z <= 9.5) hotFeat[feat] = 1;
          }
          x = nx; y = ny;
        });
        const z0 = Math.min(...br.map(b => b.z)), roof = br.filter(b => b.z === z0);                        /* the roof's underside (higher up there is a bridge over the roof's own sparse infill) */
        const total = roof.reduce((a, b) => a + b.len, 0), alongX = roof.filter(b => b.along > 0.99).reduce((a, b) => a + b.len, 0), longest = Math.max(...roof.map(b => b.len));
        check('...the roof\'s bridge runs from pillar to pillar: ' + Math.round(100 * alongX / total) + ' % of its ' + Math.round(total) + ' mm along the 30 mm gap, the longest line ' + longest.toFixed(1) + ' mm (at 45 degrees none is over 11.4)',
          total > 300 && alongX / total > 0.85 && longest > 27, JSON.stringify({ total, alongX, longest }));
        const lhOf = {}; let lhNow = null, ftNow = '';
        body.forEach(l => { let m; if ((m = /^; FEATURE: (.*)$/.exec(l))) ftNow = m[1]; else if ((m = /^; LAYER_HEIGHT: ([\d.]+)$/.exec(l))) { lhNow = +m[1]; } if (ftNow === 'Bridge' && lhNow != null && /^G1 F/.test(l)) lhOf[lhNow] = (lhOf[lhNow] || 0) + 1; });
        check('...it is Studio\'s strand for a bridge over open air: the layer\'s own height, at the max flow\'s 39.3 mm/s (F2358.261), not the 0.4 mm round one at 25.5',
          roof.every(b => b.f === 2358.261) && lhOf[0.2] >= 1, JSON.stringify([[...new Set(roof.map(b => b.f))], lhOf]));
        const spans = ow.filter(b => b.len > 20), slow = ow.filter(b => b.f === 600);
        check('...the walls over the gap are printed as bridges: ' + spans.length + ' moves of ' + (spans[0] ? spans[0].len.toFixed(1) : '-') + ' mm, each one move at the max flow\'s speed (F2358 / F2545), and only the ends beside the pillars at overhang_4_4_speed (' + slow.length + ' short moves at F600)',
          spans.length === 4 && spans.every(b => b.f > 2300) && ow.filter(b => b.f === 600).every(b => b.len < 1.5), JSON.stringify(ow.filter(b => b.len > 1).map(b => [+b.len.toFixed(1), b.f])));
        /* HANGING WALL SPEED: a row typed in slows those four walls - and nothing else; empty, CR-TPU and the profile's PLA keep the bridge's speed
           (CR-TPU carried its own 10 for one print, 2026-11-15: the lip no better, the bridges worse) */
        const wallsOf = async st => { const r = await PRINT.build(door, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, st) }); const gg = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n');
          let ft = '', zz = 0, px = null, py = null, f = 0; const out = [], other = [];
          gg.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) zz = +m[1]; else if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1]; if (!/^G1 /.test(l)) return;
            const d = {}; l.split(';')[0].replace(/([XYEF])(-?\.?[\d.]+)/g, (a, k, v) => { d[k] = +v; return a; }); const nx = d.X != null ? d.X : px, ny = d.Y != null ? d.Y : py; if (d.F != null) f = d.F;
            if (d.E > 0 && px != null) { const len = Math.hypot(nx - px, ny - py); if (ft === 'Overhang wall' && len > 20) out.push(f); else if (ft === 'Bridge' && len > 20) other.push(f); }
            px = nx; py = ny; });
          return { walls: out, bridges: [...new Set(other)], tune: r.tune }; };
        const tw = await wallsOf({ filament: 'cr-tpu', hangSpeed: 10 }), pw = await wallsOf({}), own = await wallsOf({ filament: 'cr-tpu' }), typed = await wallsOf({ filament: 'cr-tpu', hangSpeed: 20 });
        check('Hanging wall speed: 10 typed in prints the four walls over the gap at F600, the bridge lines still at F2358 (20: F1200); empty, CR-TPU and the profile\'s PLA keep them at the bridge\'s speed',
          tw.walls.length === 4 && tw.walls.every(f => f === 600) && tw.bridges.length === 1 && tw.bridges[0] === 2358.261 && pw.walls.length === 4 && pw.walls.every(f => f > 2300) && own.walls.length === 4 && own.walls.every(f => f > 2300) &&
            typed.walls.every(f => f === 1200) && PRINT.hangSpeedOf(tpl, { filament: 'profile', hangSpeed: null }) === null && PRINT.hangSpeedOf(tpl, { filament: 'cr-tpu', hangSpeed: null }) === null && PRINT.hangSpeedOf(tpl, { filament: 'cr-tpu', hangSpeed: 10 }) === 10,
          JSON.stringify({ tpu: tw, pla: pw, typed: typed.walls }));
        const zs = [...coldZ].sort((a, b) => a - b);
        check('...one change in and one out: 215 a layer before the bridge layer (cooling while it prints the layer under), 235 after the layer over it - the bridge layer and the one over it print whole at 215, walls and fill too',
          ev.length === 2 && ev[0][0] === 215 && ev[1][0] === 235 && zs.length === 3 && Math.abs(zs[1] - z0) < 1e-6 && Math.abs(zs[0] - (z0 - 0.2)) < 1e-6 && Math.abs(zs[2] - zs[1] - 0.2) < 1e-6 && Math.abs(ev[1][1] - zs[2] - 0.2) < 1e-6 && Object.keys(hotFeat).length === 0 &&
            dr.stats.bridgeTemp.changes === 2 && dr.stats.bridgeTemp.layers === 1, JSON.stringify({ ev, zs, hot: Object.keys(hotFeat), bt: dr.stats.bridgeTemp }));
      }
    }

    // temperature steps: a box 31 mm tall, 240 C down 5 every 10 mm
    const bx = (w, d, h) => { const x = w / 2, y = d / 2, v = [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0], [-x, -y, h], [x, -y, h], [x, y, h], [-x, y, h]];
      const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]], s = [];
      f.forEach(t => t.forEach(i => s.push(v[i][0], v[i][1], v[i][2]))); return new Float32Array(s); };
    const tower = PRINT.pieceObjects([{ name: 'tower', soup: bx(12, 12, 31), sourceId: 1 }], a1.bed);
    const stepped = await PRINT.build(tower, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', nozzleTemp: 240, tempStep: -5, tempBand: 10 }) });
    check('temperature steps slice', stepped.ok, stepped.reason);
    if (stepped.ok) {
      const sg = L.text(await L.R.openZip(stepped.bytes).read('Metadata/plate_1.gcode')).split('\n');
      const at = [];
      let z = 0;
      sg.forEach(l => { const m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l); if (m) z = +m[1]; const t = /^M104 S(\d+) ; NSO temperature step$/.exec(l); if (t) at.push([+t[1], z]); });
      check('...240 from the second layer, 235 at the first layer standing on 10 mm, 230 on 20 mm, 225 on 30 mm - each an M104 at its layer change, never an M109',
        JSON.stringify(at) === JSON.stringify([[240, 0.4], [235, 10.2], [230, 20.2], [225, 30.2]]) && !sg.some(l => /^M109 .*NSO/.test(l)), JSON.stringify(at));
      check('...build() reports the bands as written', JSON.stringify(stepped.stats.tempBands.map(b => b.temp)) === '[240,235,230,225]' &&
        PRINT.bandWords(stepped.stats.tempBands, 10) === 'temperature steps 240, 235, 230, 225 \u00b0C in 10 mm bands', JSON.stringify(stepped.stats.tempBands));
    }
    const cold = await PRINT.build(tower, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { filament: 'cr-tpu', nozzleTemp: 210, tempStep: -10, tempBand: 10 }) });
    check('steps that leave the filament\'s range are refused in words, not clamped', !cold.ok && /temperature steps reach 190 .C at 20 mm; this filament prints between 200 and 250/.test(cold.reason), cold.reason);
    const plain3 = await PRINT.build(tower, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { timelapse: true }) });
    const plain0 = await PRINT.build(tower, { config: tpl, printer: a1 }, {});
    check('no steps and the profile\'s filament: no M104 beyond the template\'s, the same file as no settings',
      plain3.ok && plain0.ok && L.text(await L.R.openZip(plain3.bytes).read('Metadata/plate_1.gcode')) === L.text(await L.R.openZip(plain0.bytes).read('Metadata/plate_1.gcode')) && plain3.stats.tempBands === null);
  }

  // ===========================================================================
  section('3e. A Studio project\'s own settings: the plate slices with what Studio sliced it with (the owner\'s TPU feet, fixtures/slicer-feet-reference.json)');
  // ===========================================================================
  {
    const R3 = require(path.join(ROOT, 'nso-3mf-read.js'));
    const base = PRINT.settingsFromConfig(tpl);
    /* the reader keeps a Studio project's settings and its objects' own overrides */
    const sr = await R3.parse3MF(new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures', 'supports', 'supp_ref.3mf'))), { name: 'supp_ref.3mf' });
    check('a Studio project read in keeps its project_settings.config: its process, and the keys it changed from the system preset',
      !!sr.projectSettings && sr.projectSettings.print_settings_id === '0.20mm Standard @BBL A1M' && /sparse_infill_density/.test(sr.projectSettings.different_settings_to_system[0]) && Array.isArray(sr.objectSettings),
      sr.projectSettings ? sr.projectSettings.print_settings_id + ' / ' + String(sr.projectSettings.different_settings_to_system[0]).slice(0, 80) : 'none');
    const ov = R3.parseModelSettingsOverrides('<config><object id="2"><metadata key="name" value="foot"/><metadata key="extruder" value="1"/><metadata key="wall_loops" value="0"/>' +
      '<part id="1"><metadata key="name" value="p"/><metadata key="matrix" value="1 0 0"/></part></object><object id="3"><metadata key="name" value="plain"/></object></config>');
    check('...and an object\'s own overrides (its Objects tab), not its name, extruder or parts', JSON.stringify(ov) === JSON.stringify([{ id: '2', name: 'foot', keys: { wall_loops: '0' } }]), JSON.stringify(ov));

    /* which project the plate is: every part one project's file */
    const FEET = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', 'slicer-feet-reference.json'), 'utf8')).noWalls;
    const projCfg = Object.assign({}, tpl, FEET.projectChanges, { print_settings_id: FEET.printSettingsId, filament_settings_id: ['Bambu TPU for AMS @BBL A1M'],
      different_settings_to_system: [Object.keys(FEET.projectChanges).concat(['print_settings_id', 'printer_settings_id']).join(';'), '', ''] });
    const G0 = globalThis, keep = { state: G0.state, nsoProjects: G0.nsoProjects };
    G0.nsoProjects = { 'feet.3mf': { config: projCfg, objects: [] } };
    G0.state = { models: [1, 2, 3, 4].map((i) => ({ id: i, sourceFile: 'feet.3mf' })).concat([{ id: 9, sourceFile: null, nsoSupport: {} }]), placed: [1, 2, 3, 4, 9].map((i) => ({ sourceId: i })) };
    let pj, mixed;
    try {
      pj = PRINT.plateProject();
      G0.state.models.push({ id: 5, sourceFile: 'other.stl' }); G0.state.placed.push({ sourceId: 5 });
      mixed = PRINT.plateProject();
    } finally { G0.state = keep.state; G0.nsoProjects = keep.nsoProjects; }
    check('a plate of one Studio project\'s parts (a support beside them aside) is that project: the 8 process settings the owner changed, no preset or printer key',
      !!pj && pj.file === 'feet.3mf' && JSON.stringify(pj.keys) === JSON.stringify(FEET.projectChanges) && pj.preset === FEET.printSettingsId && /TPU/.test(pj.filament),
      pj ? JSON.stringify(pj.keys) : 'none');
    check('...a part from another file on the plate: no project (the profile\'s)', mixed === null);

    /* the card with the project: rows at its values, the slice's config its changes, a row moved off one wins */
    const proj = { file: 'feet.3mf', keys: FEET.projectChanges };
    const rows = PRINT.settingsFromConfig(PRINT.withOverlay(tpl, FEET.projectChanges));
    check('the rows show the project\'s values: no walls, no top, no bottom, 3D honeycomb 10 %, Arachne',
      rows.walls === 0 && rows.topLayers === 0 && rows.botLayers === 0 && rows.pattern === '3dhoneycomb' && rows.density === 10 && rows.wallGen === 'arachne',
      JSON.stringify([rows.walls, rows.topLayers, rows.botLayers, rows.pattern, rows.density, rows.wallGen]));
    const want = {}; Object.keys(FEET.projectChanges).forEach((k) => { if (String(Array.isArray(tpl[k]) ? tpl[k][0] : tpl[k]).trim() !== FEET.projectChanges[k]) want[k] = FEET.projectChanges[k]; });
    const pov = PRINT.configOverlay(tpl, Object.assign({}, rows, { project: proj }));
    check('...and the slice\'s config is the project\'s changes, every one (rows without a row of their own too: skeleton / skin infill density), nothing else',
      JSON.stringify(Object.keys(pov).sort()) === JSON.stringify(Object.keys(want).sort()) && Object.keys(want).every((k) => pov[k] === want[k]) && Object.keys(want).length >= 7,
      JSON.stringify(pov));
    const off = PRINT.configOverlay(tpl, Object.assign({}, rows, { walls: 2, project: proj }));
    check('...a row moved off the project writes its own: Wall loops 2 over the project\'s 0', off.wall_loops === '2' && off.sparse_infill_pattern === '3dhoneycomb', JSON.stringify(off));
    check('...and without the project the same rows are the profile\'s plus what they change (no project key rides along)',
      !('skeleton_infill_density' in PRINT.configOverlay(tpl, Object.assign({}, rows, { project: null }))));

    /* one foot sliced through the card with the project: what Studio laid, line for line in kind and within 1.5 % in length */
    const bx = FEET.box, cx = (bx[0] + bx[2]) / 2, cy = (bx[1] + bx[3]) / 2, hw = (bx[2] - bx[0]) / 2;
    const footSoup = []; {
      const lo = [-hw, -hw, 0], hi = [hw, hw, 24];
      const v = [[lo[0], lo[1], lo[2]], [hi[0], lo[1], lo[2]], [hi[0], hi[1], lo[2]], [lo[0], hi[1], lo[2]], [lo[0], lo[1], hi[2]], [hi[0], lo[1], hi[2]], [hi[0], hi[1], hi[2]], [lo[0], hi[1], hi[2]]];
      [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach((t) => t.forEach((i) => footSoup.push(...v[i])));
    }
    /* the piece about the plate's centre, as the plate hands it over: shifted so it lands on the foot's own place on the bed */
    const fp = PRINT.pieceObjects([{ name: 'foot', soup: Float32Array.from(footSoup.map((q, i) => i % 3 === 0 ? q + cx - a1.bed.x / 2 : i % 3 === 1 ? q + cy - a1.bed.y / 2 : q)), sourceId: 1 }], a1.bed);
    const fr = await PRINT.build(fp, { config: tpl, printer: a1 }, { settings: Object.assign({}, rows, { project: proj, brim: 'none' }) });
    let fl = null;
    if (fr.ok) {
      const gc = L.text(await L.R.openZip(fr.bytes).read('Metadata/plate_1.gcode'));
      const mv = Lines.parseGcode(gc).moves.filter((m) => m.width > 0 && m.feature !== 'Custom');
      fl = { feats: [...new Set(mv.map((m) => m.feature))], mm: mv.reduce((t, m) => t + m.length, 0), cfg: /^; wall_loops = 0$/m.test(gc) && /^; skeleton_infill_density = 10%$/m.test(gc) };
    }
    const studio = FEET.sparseMm.reduce((x, y) => x + y, 0);
    check('a foot sliced with the project through the card: Sparse infill alone, the length of Studio\'s within 1.5 % (' + studio.toFixed(0) + ' mm), its config the project\'s',
      !!fl && JSON.stringify(fl.feats) === '["Sparse infill"]' && Math.abs(fl.mm / studio - 1) < 0.015 && fl.cfg,
      fl ? fl.feats.join(', ') + ' - ' + fl.mm.toFixed(0) + ' mm (' + ((fl.mm / studio - 1) * 100).toFixed(2) + ' %), config ' + fl.cfg : fr.reason);
  }
  {
    /* THE BOTTOM'S GAPS (the owner's stars, 2026-12-02): a monotonic bottom's lines stopped short of the walls at every tip, the strips left open
       on the plate while the top (a monotonic line fill) had them gap-filled - and the tips lifted. A 50 mm five-point star, 1.2 mm tall */
    const pts = [];
    for (let k = 0; k < 10; k++) { const r = k % 2 ? 10 : 25, a = Math.PI / 2 + k * Math.PI / 5; pts.push([r * Math.cos(a), r * Math.sin(a)]); }
    const soup = [], H = 1.2, tri = (a, b, c) => soup.push(...a, ...b, ...c);
    for (let k = 0; k < 10; k++) {
      const a = pts[k], b = pts[(k + 1) % 10];
      tri([0, 0, 0], [b[0], b[1], 0], [a[0], a[1], 0]); tri([0, 0, H], [a[0], a[1], H], [b[0], b[1], H]);
      tri([a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], H]); tri([a[0], a[1], 0], [b[0], b[1], H], [a[0], a[1], H]);
    }
    const st = await PRINT.build(PRINT.pieceObjects([{ name: 'star', soup: new Float32Array(soup), sourceId: 'star' }], a1.bed), { config: tpl, printer: a1 },
      { settings: Object.assign(PRINT.settingsFromConfig(tpl), { brim: 'none' }) });
    const gs = st.ok ? L.text(await L.R.openZip(st.bytes).read('Metadata/plate_1.gcode')) : '';
    const first = gs.slice(gs.indexOf('; CHANGE_LAYER'), gs.indexOf('; CHANGE_LAYER', gs.indexOf('; CHANGE_LAYER') + 1));
    check('a star\'s first layer (a monotonic bottom): its tips gap-filled, as its top is', st.ok && /; FEATURE: Bottom surface/.test(first) && /; FEATURE: Gap infill/.test(first),
      st.ok ? (first.match(/; FEATURE: [^\n]*/g) || []).filter((v, i, a) => a.indexOf(v) === i).join(', ') : st.reason);
  }

  {
    /* THE PLATE (the owner, 2026-12-04: a smooth plate or tape for clear PETG): the file names it, the bed is the filament's for it, and the
       start's texture offset (G29.1 Z-0.02 on the A1 mini) is only for the Textured PEI plate */
    const sq = [], q = (a, b, c, d) => sq.push(...a, ...b, ...c, ...a, ...c, ...d), P = (x, y, z) => [x, y, z];
    q(P(-5,-5,0),P(-5,5,0),P(5,5,0),P(5,-5,0)); q(P(-5,-5,2),P(5,-5,2),P(5,5,2),P(-5,5,2)); q(P(-5,-5,0),P(5,-5,0),P(5,-5,2),P(-5,-5,2)); q(P(5,5,0),P(-5,5,0),P(-5,5,2),P(5,5,2)); q(P(-5,5,0),P(-5,-5,0),P(-5,-5,2),P(-5,5,2)); q(P(5,-5,0),P(5,5,0),P(5,5,2),P(5,-5,2));
    const on = async (plate, filament) => {
      const r = await PRINT.build(PRINT.pieceObjects([{ name: 'c', soup: new Float32Array(sq), sourceId: 'c' }], a1.bed), { config: tpl, printer: a1 }, { settings: Object.assign(PRINT.settingsFromConfig(tpl), { brim: 'none', filament, plateType: plate }) });
      if (!r.ok) return r.reason;
      const z = L.R.openZip(r.bytes), g0 = L.text(await z.read('Metadata/plate_1.gcode')), g = g0.slice(g0.indexOf('CONFIG_BLOCK_END'));
      return [(/M140 S(\d+)/.exec(g) || [])[1], /G29\.1 Z-[\d.]+ ; for Textured/.test(g), JSON.parse(L.text(await z.read('Metadata/plate_1.json'))).bed_type, JSON.parse(L.text(await z.read('Metadata/project_settings.config'))).curr_bed_type];
    };
    const tex = await on('Textured PEI Plate', 'bambu-pla-basic'), smooth = await on('High Temp Plate', 'bambu-pla-basic'), cool = await on('Cool Plate', 'bambu-petg-basic');
    check('the plate: Textured PEI as before (bed 65, the texture offset); Smooth PEI / High Temp: its bed (60), no offset, named in the file',
      JSON.stringify([tex, smooth]) === JSON.stringify([['65', true, 'textured_plate', 'Textured PEI Plate'], ['60', false, 'hot_plate', 'High Temp Plate']]), JSON.stringify([tex, smooth]));
    check('...a filament with no bed temperature for the plate (PETG on the Cool Plate) is refused, in words', typeof cool === 'string' && /no bed temperature for the Cool Plate/.test(cool), String(cool));
  }

  {
    /* THE P1S'S NO-PRINT CORNER (bed_exclude_area 0x0 - 18x28; the owner's max flow track ran into it on the front-left diagonal, 2026-12-07):
       a piece reaching into it is named and refused; one clear of it is not. The track itself runs the other diagonal */
    const CAL = require(path.join(ROOT, 'app-calibrate.js'));
    const p1 = await PRINT.readTemplate(new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures/bambu-templates/p1s-0.4/project_test.3mf'))));
    const P1 = L.printer('p1s-0.4'), sq = (x, y) => Float32Array.from(CAL.box(x, y, 0, x + 10, y + 10, 2));
    const on = (soup) => PRINT.inExcludeArea(PRINT.pieceObjects([{ name: 'cube', soup, sourceId: 'c' }], P1.bed), p1);
    const diag = (turn) => { const t = CAL.test('maxflow'), pl = t.plan({ bedMm: 256, base: { maxFlow: 12 } }, t.params({ base: { maxFlow: 12 } })); return Float32Array.from(CAL.turnSoup(pl.pieces[0].soup, turn)); };
    check('the P1S\'s no-print corner: a cube in it is refused by name, one beside it is not; the max flow track on the front-left diagonal reaches in, on its own (front-right) diagonal it does not',
      /cube reaches into the printer's no-print area/.test(on(sq(-123, -123)) || '') && on(sq(-100, -100)) === null && !!on(diag(45)) && on(diag(-45)) === null && PRINT.inExcludeArea([], tpl) === null,
      JSON.stringify([on(sq(-123, -123)), on(diag(45)), on(diag(-45))]));
  }

  // ===========================================================================
  section('4. A plate the planner refuses shows the planner\'s reason');
  // ===========================================================================
  const off = await PRINT.build(PRINT.pieceObjects(asViewportPieces(plate.objs.slice(0, 1), a1.bed, 110), a1.bed), { config: tpl, printer: a1 });
  check('a plate whose first layer is pushed off the bed is refused, not clipped, in the planner\'s words (the coupon\'s first layer is its 4 mm foot, so it takes 110 mm)', !off.ok && !off.bytes && /not on the Bambu Lab A1 mini's 180 x 180 mm bed/.test(off.reason), off.reason);
  {
    /* the owner's stars (2026-12-02): an import's overflow set down past the bed's edge rode into the slice, its G-code out at X 1705, and
       Studio greyed out Print. A piece wholly off the bed is left out by the card; one across the edge is refused; the planner refuses any
       layer past the bed, not only the first (those stars floated: nothing of them on layer 1) */
    const sq = (x, y, z0, h) => { const t = []; const q = (a, b, c, d) => t.push(...a, ...b, ...c, ...a, ...c, ...d);
      const P = (i, j, k) => [x + i * 10, y + j * 10, z0 + k * h];
      q(P(0,0,0), P(1,1,0), P(1,0,0), P(0,1,0)); q(P(0,0,1), P(1,0,1), P(1,1,1), P(0,1,1));
      q(P(0,0,0), P(1,0,0), P(1,0,1), P(0,0,1)); q(P(1,0,0), P(1,1,0), P(1,1,1), P(1,0,1));
      q(P(1,1,0), P(0,1,0), P(0,1,1), P(1,1,1)); q(P(0,1,0), P(0,0,0), P(0,0,1), P(0,1,1)); return new Float32Array(t); };
    const ob = PRINT.pieceObjects([{ name: 'on', soup: sq(-5, -5, 0, 2), sourceId: 1 }, { name: 'away', soup: sq(300, 0, 0, 2), sourceId: 2 },
                                   { name: 'edge', soup: sq(85, 0, 0, 2), sourceId: 3 }], a1.bed);
    const w1 = PRINT.offBed(ob.slice(0, 2), a1.bed), w2 = PRINT.offBed(ob, a1.bed);
    check('a piece wholly past the bed is left out; one across its edge stops the slice with its name',
      JSON.stringify(w1.away) === '[1]' && !w1.straddle && /1 piece reaches past the edge of the 180 x 180 mm bed \(edge\)/.test(w2.straddle || ''), JSON.stringify(w1) + ' / ' + w2.straddle);
    const fl = await PRINT.build(PRINT.pieceObjects([{ name: 'on', soup: sq(-5, -5, 0, 2), sourceId: 1 }, { name: 'floater', soup: sq(300, 0, 0.6, 2), sourceId: 2 }], a1.bed), { config: tpl, printer: a1 });
    check('the planner refuses a piece past the bed that prints nothing on layer 1 (it floats), naming every layer\'s reach', !fl.ok && /reaches past the Bambu Lab A1 mini's 180 x 180 mm bed/.test(fl.reason || ''), fl.reason);
  }
  const none = await PRINT.build([], { config: tpl, printer: a1 });
  check('an empty plate is refused by the engine\'s words, not a crash', !none.ok && /nothing to slice/.test(none.reason), none.reason);
  const tall = await PRINT.build(objs.slice(0, 1), { config: tpl, printer: Object.assign({}, a1, { bed: Object.assign({}, a1.bed, { z: 5 }) }) });
  check('a plate taller than the printer is refused with the height', !tall.ok && /mm tall; the Bambu Lab A1 mini prints 5 mm/.test(tall.reason), tall.reason);

  // ===========================================================================
  section('5. The P1S profile: its template, its frozen blocks, its bed (the coupon)');
  // ===========================================================================
  const p1sPrinter = L.printer('p1s-0.4');
  const p1sCfg = await PRINT.readTemplate(new Uint8Array(fs.readFileSync(path.join(ROOT, pp.template))));
  // the coupon alone (no trees: they are the A1 mini run's), centred on the P1S's 256 mm bed; the arc with trees on the P1S is a one-off in the handoff note
  const p1sOut = await PRINT.build(PRINT.pieceObjects(asViewportPieces(plate.objs.slice(0, 1), a1.bed), p1sPrinter.bed), { config: p1sCfg, printer: p1sPrinter });
  check('the coupon plans for the P1S from the P1S template and blocks', p1sOut.ok && p1sOut.objects === 1 && p1sOut.stats.layers > 50, p1sOut.reason);
  if (p1sOut.ok) {
    const z2 = L.R.openZip(p1sOut.bytes);
    check('...the file is the P1S\'s (model id C12) and Studio-shaped (md5 of its G-code)',
      /key="printer_model_id" value="C12"/.test(L.text(await z2.read('Metadata/slice_info.config'))) &&
        crypto.createHash('md5').update(Buffer.from(L.text(await z2.read('Metadata/plate_1.gcode')))).digest('hex').toUpperCase() === L.text(await z2.read('Metadata/plate_1.gcode.md5')).trim());
  }

  {
    // THE CARD'S FILAMENTS (docs/MULTICOLOR.md "Filaments on the card"): two parts, the second in filament 2 - the plate writes Studio's
    // per-filament lists, the purge from the colours (Studio's numbers: its 3-colour pyramid's matrix, the A1 mini template's own), the
    // changes and the prime tower; the A1 mini says what it lacks
    const cubeAt = (x0, x1) => { const v = [[x0, -10, 0], [x1, -10, 0], [x1, 10, 0], [x0, 10, 0], [x0, -10, 3], [x1, -10, 3], [x1, 10, 3], [x0, 10, 3]], t = [];
      [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => t.push(...v[i]))); return new Float32Array(t); };
    const cols = ['#8E9089', '#FFFFFF', '#000000'], mx = [];
    cols.forEach(a => cols.forEach(b => mx.push(a === b ? 0 : PRINT.flushVolume(a, b, 63))));
    const want = [0, 381, 123, 123, 0, 143, 439, 623, 0];
    check('the purge between two colours is Studio\'s: its pyramid\'s (' + mx.join(' ') + ' against ' + want.join(' ') + ') and the A1 mini template\'s white / yellow (' +
          PRINT.flushVolume('#FFFFFF', '#FFFF00', 90) + ' / ' + PRINT.flushVolume('#FFFF00', '#FFFFFF', 90) + ' against 326 / 399), to 2 mm^3',
      mx.every((v, i) => Math.abs(v - want[i]) <= 2) && Math.abs(PRINT.flushVolume('#FFFFFF', '#FFFF00', 90) - 326) <= 2 && Math.abs(PRINT.flushVolume('#FFFF00', '#FFFFFF', 90) - 399) <= 2);
    const two = PRINT.pieceObjects([{ name: 'red', soup: cubeAt(-25, -5), sourceId: 81 }, { name: 'black', soup: cubeAt(5, 25), sourceId: 82, slot: 1 }], p1sPrinter.bed);
    const st2 = Object.assign({}, PRINT.settingsFromConfig(p1sCfg), { colour1: '#FF0000', extraFil: [{ filament: 'bambu-pla-basic', colour: '#000000' }] });
    const mc = await PRINT.build(two, { config: p1sCfg, printer: p1sPrinter }, { settings: st2 });
    let mcCfg = null, mcG = '';
    if (mc.ok) { const zz = L.R.openZip(mc.bytes); mcCfg = JSON.parse(L.text(await zz.read('Metadata/project_settings.config'))); mcG = L.text(await zz.read('Metadata/plate_1.gcode')); }
    check('a part in filament 2 on the P1S: ' + (mc.ok ? mc.stats.changes + ' changes, a prime tower, the file\'s filaments ' + JSON.stringify(mcCfg.filament_colour) + ' purging ' + JSON.stringify(mcCfg.flush_volumes_matrix) : mc.reason),
      mc.ok && mc.stats.changes > 10 && !!mc.stats.tower && JSON.stringify(mcCfg.filament_colour) === '["#FF0000","#000000"]' && mcCfg.flush_volumes_matrix.length === 4 &&
        +mcCfg.flush_volumes_matrix[2] === PRINT.flushVolume('#000000', '#FF0000', 63) && /^; filament: 1,2$/m.test(mcG) && mcCfg.nozzle_temperature.length === 4, mc.reason);
    const none = await PRINT.build(PRINT.pieceObjects([{ name: 'red', soup: cubeAt(-25, -5), sourceId: 81 }, { name: 'black', soup: cubeAt(5, 25), sourceId: 82 }], p1sPrinter.bed), { config: p1sCfg, printer: p1sPrinter }, { settings: st2 });
    check('...the same card with both parts in filament 1: no change, one filament in the file', none.ok && !none.stats.changes && !none.stats.tower, none.reason);
    const a1mc = await PRINT.build(PRINT.pieceObjects([{ name: 'red', soup: cubeAt(-25, -5), sourceId: 81 }, { name: 'black', soup: cubeAt(5, 25), sourceId: 82, slot: 1 }], a1.bed), { config: tpl, printer: a1 },
      { settings: Object.assign({}, PRINT.settingsFromConfig(tpl), { extraFil: [{ filament: 'profile', colour: '#000000' }] }) });
    let a1G = ''; if (a1mc.ok) a1G = L.text(await L.R.openZip(a1mc.bytes).read('Metadata/plate_1.gcode'));
    check('...on the A1 mini too (its change block matched to Studio\'s in 5d-2): ' + (a1mc.ok ? a1mc.stats.changes + ' changes, a prime tower, "; filament: 1,2"' : a1mc.reason),
      a1mc.ok && a1mc.stats.changes > 10 && !!a1mc.stats.tower && /^; filament: 1,2$/m.test(a1G) && /^M620 S1A$/m.test(a1G) && /^M109 S\d+$/m.test(a1G) && !/^M109 S\[/m.test(a1G), a1mc.reason);
  }

  {
    // STUDIO'S OWN TPU SLICE FOR THE P1S (the owner's temperature tower, Generic TPU, Studio 02.09.01.70): the same check as the A1 mini's (3c)
    const st = await L.bambuSlice('fixtures/print-planner/p1s-0.4/studio-generic-tpu-tower.gcode.3mf');
    const sl = st.gcode.split('\n'), noM73 = a => a.filter(l => !/^@?M73 /.test(l));
    const iE = sl.indexOf('; EXECUTABLE_BLOCK_START'), iM = sl.indexOf('; MACHINE_START_GCODE_END'), iL = sl.indexOf('; CHANGE_LAYER');
    const cfg = k => ((new RegExp('^; ' + k + ' = (.*)$', 'm').exec(st.gcode) || [])[1] || '').split(',')[0];
    const gm = /X([\d.]+) Y([\d.]+) I([\d.]+) J([\d.]+)/.exec(sl.find(l => /^\s*G29 A X/.test(l)));
    const c = {};
    ['filament_type', 'filament_max_volumetric_speed', 'nozzle_temperature_range_high', 'filament_flush_temp', 'filament_flush_volumetric_speed', 'outer_wall_speed', 'outer_wall_line_width',
     'layer_height', 'nozzle_temperature', 'nozzle_temperature_initial_layer', 'textured_plate_temp', 'textured_plate_temp_initial_layer', 'curr_bed_type'].forEach(k => { c[k] = cfg(k); });
    const S = PL.settingsFrom(c);
    const v = { nozzle: S.temp.nozzleInitial, nozzleT: S.temp.nozzle, bed: S.temp.bedInitial, bedMax: Math.max(S.temp.bed, S.temp.bedInitial), box: { x: +gm[1], y: +gm[2], w: +gm[3], h: +gm[4] }, cy: 0, maxZ: 0,
      filamentType: S.filament.type, flushV: S.filament.flushVolumetric, flushT: S.filament.flushTemp, ow: S.filament.outerWallVolumetric };
    const want = noM73(sl.slice(iE + 2, iM + 1)), got = noM73(PL.thaw(p1sPrinter.start, v, {}));
    const off = want.findIndex((l, i) => l !== got[i]);
    check('Studio\'s own Generic TPU slice for the P1S: NSO\'s start block with that slice\'s numbers is Studio\'s, all ' + want.length + ' lines (TPU, 3.2 mm^3/s, 240 C, bed 35; no PLA fan block)',
      S.filament.type === 'TPU' && S.temp.bedInitial === 35 && want.length === got.length && off < 0, off >= 0 ? 'line ' + off + ': ' + JSON.stringify([want[off], got[off]]) : want.length + ' / ' + got.length);
    const vt = p1sPrinter.afterStart.findIndex(l => typeof l === 'string' && /^;VT\d/.test(l));
    const wantAfter = noM73(sl.slice(iM + 1, iL)), gotAfter = noM73(PL.thaw(PRINT.FILAMENTS['cr-tpu'].start(35, p1sCfg).concat(p1sPrinter.afterStart.slice(vt)), v, {}));
    check('...and so is the filament\'s own start G-code after it (M106 P3 S180 at a 35 C bed)', JSON.stringify(wantAfter) === JSON.stringify(gotAfter), JSON.stringify([wantAfter, gotAfter]));
    const p1sBt = await PRINT.build(PRINT.pieceObjects(asViewportPieces(plate.objs.slice(0, 1), a1.bed), p1sPrinter.bed), { config: p1sCfg, printer: p1sPrinter },
      { settings: Object.assign({}, PRINT.settingsFromConfig(p1sCfg), { filament: 'cr-tpu', bridgeTemp: 212 }) });
    check('a bridge temperature on the P1S slices too: changed while printing, it needs no park', p1sBt.ok && p1sBt.stats.bridgeTemp && p1sBt.stats.bridgeTemp.temp === 212, p1sBt.reason);
    check('...the card\'s CR-TPU on the P1S is the owner\'s own P1S preset (fixtures/print-planner/p1s-0.4/studio-owner-cr-tpu-squishy): 220 C, first layer too, bed 30, 3 mm^3/s', JSON.stringify(PRINT.filamentBase(p1sCfg, 'cr-tpu')) === JSON.stringify({ nozzleTemp: 220, firstTemp: 220, bedTemp: 30, bedAlt: null, maxFlow: 3, rangeLow: 200, rangeHigh: 250,
      flowRatio: 1, retractLen: 0.4, retractSpeed: 30, retractBefore: 0, zHop: 0, bridgeSpeed: 50, bridgeFlow: 1, hangSpeed: null, bridgeTemp: null, coolWait: null, coolPillar: null, speedRamp: 10, pa: null, fanMax: null, firstFan: 0, fanOff: 1, firstFlow: null, topFlow: null, supTopZ: 0.2 }), JSON.stringify(PRINT.filamentBase(p1sCfg, 'cr-tpu')));
    const p1sOwn = await PRINT.build(PRINT.pieceObjects(asViewportPieces(plate.objs.slice(0, 1), a1.bed), p1sPrinter.bed), { config: p1sCfg, printer: p1sPrinter },
      { settings: Object.assign({}, PRINT.settingsFromConfig(p1sCfg), { filament: 'cr-tpu' }) });
    check('...and CR-TPU with every row empty slices for the P1S: the filament asks for no bridge temperature where the printer has no park (only a number typed in the row is refused)', p1sOwn.ok && p1sOwn.stats.bridgeTemp === null, p1sOwn.reason);
  }

  // ===========================================================================
  section('5a. The owner\'s own Studio filaments: CR-TPU on the P1S, ELEGOO PETG on both (docs/FILAMENTS.md "The owner\'s presets")');
  // ===========================================================================
  {
    /* Each slim fixture is the owner's own Studio 02.09.01.70 slice (2026-11-18), cut after its first layer: its start, its first layer,
       its end and its settings. NSO's filament on that printer's template must write what Studio wrote. */
    const CK = ['overhang_fan_threshold', 'overhang_fan_speed', 'fan_min_speed', 'fan_cooling_layer_time', 'fan_max_speed', 'slow_down_layer_time', 'slow_down_min_speed'];
    const CP = require(path.join(ROOT, 'nso-cooling-profiles.js'));
    for (const [label, rel, fid, cfgT, prn] of [
      ['CR-TPU on the P1S', 'fixtures/print-planner/p1s-0.4/studio-owner-cr-tpu-squishy.slim.gcode.3mf', 'cr-tpu', p1sCfg, p1sPrinter],
      ['ELEGOO PETG on the A1 mini', 'fixtures/print-planner/a1mini-0.4/studio-owner-elegoo-petg.slim.gcode.3mf', 'elegoo-petg', tpl, a1],
      ['ELEGOO PETG on the P1S (Generic PETG as it is: it printed better than the owner\'s ELEGOO-PETG preset)', 'fixtures/print-planner/p1s-0.4/studio-owner-generic-petg.slim.gcode.3mf', 'elegoo-petg', p1sCfg, p1sPrinter]]) {
      const st = await L.bambuSlice(rel), sc = st.config, one = k => Array.isArray(sc[k]) ? sc[k][0] : sc[k];
      const f = PRINT.FILAMENTS[fid], keys = PRINT.filamentKeys(cfgT, fid);
      /* NSO's own departures from the preset, each written down where the filament is: CR-TPU prints straight up (no wipe, no z hop) */
      const OWN = ({ 'cr-tpu': ['filament_wipe', 'filament_z_hop'], 'elegoo-petg': cfgT === p1sCfg ? ['filament_max_volumetric_speed'] : [] })[fid] || [];   /* PETG's P1S flow 18: the flow rings */
      const badK = Object.keys(keys).filter(k => k !== 'filament_settings_id' && OWN.indexOf(k) < 0 && String(one(k)) !== String(keys[k]));
      check(label + ': every Studio key NSO writes is the owner\'s preset\'s value (' + Object.keys(keys).length + ' keys), and the file names that preset (' + keys.filament_settings_id + ')',
        badK.length === 0 && keys.filament_settings_id === one('filament_settings_id'), JSON.stringify(badK.map(k => [k, keys[k], one(k)])));
      const cool = Object.assign({}, CP.resolveValues(CP.DEFAULT_PROFILE_ID), typeof f.cooling === 'function' ? f.cooling(cfgT) : f.cooling);
      /* NSO's own departure: CR-TPU slows a small layer to 3 mm/s, not the preset's 10 (the speed ramp, 2026-11-30) */
      const OWNC = fid === 'cr-tpu' ? ['slow_down_min_speed'] : [];
      const badC = CK.filter(k => OWNC.indexOf(k) < 0 && String(cool[k]) !== String(one(k)));
      check('...its fans and layer-time slowdown are the preset\'s (' + CK.map(k => one(k)).join(', ') + ')', badC.length === 0, JSON.stringify(badC.map(k => [k, cool[k], one(k)])));
      const sl = st.gcode.split('\n'), noM73 = a => a.filter(l => !/^@?M73 /.test(l));
      const iE = sl.indexOf('; EXECUTABLE_BLOCK_START'), iM = sl.indexOf('; MACHINE_START_GCODE_END'), iL = sl.indexOf('; CHANGE_LAYER');
      const cfg = k => ((new RegExp('^; ' + k + ' = (.*)$', 'm').exec(st.gcode) || [])[1] || '').split(',')[0];
      const gm = /X([\d.]+) Y([\d.]+) I([\d.]+) J([\d.]+)/.exec(sl.find(l => /^\s*G29 A1? ?X/.test(l)));
      const c = {};
      ['filament_type', 'filament_max_volumetric_speed', 'nozzle_temperature_range_high', 'filament_flush_temp', 'filament_flush_volumetric_speed', 'outer_wall_speed', 'outer_wall_line_width',
       'layer_height', 'nozzle_temperature', 'nozzle_temperature_initial_layer', 'textured_plate_temp', 'textured_plate_temp_initial_layer', 'curr_bed_type'].forEach(k => { c[k] = cfg(k); });
      const S = PL.settingsFrom(c);
      const v = { nozzle: S.temp.nozzleInitial, nozzleT: S.temp.nozzle, bed: S.temp.bedInitial, bedMax: Math.max(S.temp.bed, S.temp.bedInitial), box: { x: +gm[1], y: +gm[2], w: +gm[3], h: +gm[4] }, cy: 0, maxZ: 0,
        filamentType: S.filament.type, flushV: S.filament.flushVolumetric, flushT: S.filament.flushTemp, ow: S.filament.outerWallVolumetric };
      const want = noM73(sl.slice(iE + 2, iM + 1)), got = noM73(PL.thaw(prn.start, v, {}));
      const off = want.findIndex((l, i) => l !== got[i]);
      check('...NSO\'s start block with that slice\'s numbers is Studio\'s, all ' + want.length + ' lines (' + S.filament.type + ', ' + S.filament.maxVolumetric + ' mm^3/s, ' + S.temp.nozzle + ' C, bed ' + S.temp.bedInitial + '/' + S.temp.bed + ')',
        want.length === got.length && off < 0, off >= 0 ? 'line ' + off + ': ' + JSON.stringify([want[off], got[off]]) : want.length + ' / ' + got.length);
      const vt = prn.afterStart.findIndex(l => typeof l === 'string' && /^;VT\d/.test(l));
      /* (a plate of several objects: Studio's list of the objects still to print comes first - checked below, 5a's last checks) */
      const wantAfter = noM73(sl.slice(iM + 1, iL)).filter(l => !/^; remaining object ids:|^M639 /.test(l)), gotAfter = noM73(PL.thaw(f.start(Math.max(S.temp.bed, S.temp.bedInitial), cfgT).concat(prn.afterStart.slice(vt)), v, {}));
      check('...and so is the filament\'s own start G-code after it', JSON.stringify(wantAfter) === JSON.stringify(gotAfter), JSON.stringify([wantAfter, gotAfter]));
      const fb = PRINT.filamentBase(cfgT, fid);
      check('...the card\'s rows start at the preset: ' + fb.nozzleTemp + ' C (first layer ' + fb.firstTemp + '), bed ' + fb.bedTemp + ', ' + fb.maxFlow + ' mm^3/s, flow ratio ' + fb.flowRatio,
        fb.nozzleTemp === +one('nozzle_temperature') && fb.firstTemp === +one('nozzle_temperature_initial_layer') && fb.bedTemp === +one('textured_plate_temp_initial_layer') &&
          fb.maxFlow === (OWN.indexOf('filament_max_volumetric_speed') >= 0 ? +keys.filament_max_volumetric_speed : +one('filament_max_volumetric_speed')) && fb.flowRatio === +one('filament_flow_ratio'), JSON.stringify(fb));
      const out = await PRINT.build(PRINT.pieceObjects(asViewportPieces(plate.objs.slice(0, 1), a1.bed), prn.bed), { config: cfgT, printer: prn },
        { settings: Object.assign({}, PRINT.settingsFromConfig(cfgT), { filament: fid }) });
      const g = out.ok ? L.text(await L.R.openZip(out.bytes).read('Metadata/plate_1.gcode')) : '';
      const gc = k => ((new RegExp('^; ' + k + ' = (.*)$', 'm').exec(g) || [])[1] || '').split(/[,;]/)[0];
      check('...and the plate slices with it: the file says ' + gc('filament_type') + ', ' + gc('filament_settings_id') + ', ' + gc('nozzle_temperature') + ' C',
        out.ok && gc('filament_type') === one('filament_type') && gc('filament_settings_id').replace(/"/g, '') === one('filament_settings_id') && gc('nozzle_temperature') === one('nozzle_temperature') &&
          gc('textured_plate_temp') === one('textured_plate_temp') && g.indexOf('; filament start gcode\n' + f.start(Math.max(S.temp.bed, S.temp.bedInitial), cfgT).slice(1).join('\n')) >= 0, out.reason);
    }
  }

  {
    /* THE OBJECTS STILL TO PRINT (M639): Studio 02.09.01.70 on the P1S, the owner's eight-part desk hanger (2026-11-20, its first lines
       in fixtures/print-planner/p1s-0.4/studio-owner-generic-petg.slim.gcode.3mf): after the start block, the objects still to print as
       M624's mask; again at the layer change where some have printed their last layer; empty after the last. */
    const st = await L.bambuSlice('fixtures/print-planner/p1s-0.4/studio-owner-generic-petg.slim.gcode.3mf');
    const sl = st.gcode.split('\n'), iM = sl.indexOf('; MACHINE_START_GCODE_END');
    const firstLayer = sl.find(l => /^M624 /.test(l));
    check('Studio\'s slice of a plate of several objects: "; remaining object ids: <the ids>" and M639 with the mask its first layer\'s M624 has, right after the start block',
      /^; remaining object ids: 5152,5207,5259,5293$/.test(sl[iM + 1]) && sl[iM + 2] === 'M639 DwAAAAAAAAA=' && firstLayer === 'M624 DwAAAAAAAAA=', JSON.stringify(sl.slice(iM, iM + 3)));
    /* NSO: two pieces of different heights on the P1S */
    const vp = asViewportPieces(plate.objs.slice(0, 1), a1.bed)[0].soup;     /* the coupon, centred on the bed's middle */
    let zMin = Infinity, zMax = -Infinity, xMin = Infinity, xMax = -Infinity;
    for (let i = 0; i < vp.length; i += 3) { xMin = Math.min(xMin, vp[i]); xMax = Math.max(xMax, vp[i]); zMin = Math.min(zMin, vp[i + 2]); zMax = Math.max(zMax, vp[i + 2]); }
    const shift = (xMax - xMin) / 2 + 3, tallSoup = Float32Array.from(vp), lowSoup = Float32Array.from(vp);
    for (let i = 0; i < vp.length; i += 3) { tallSoup[i] -= shift; lowSoup[i] += shift; lowSoup[i + 2] = zMin + (vp[i + 2] - zMin) * 0.5; }   /* side by side; the right one half as tall */
    const two = PRINT.pieceObjects([{ name: 'tall', soup: tallSoup }, { name: 'low', soup: lowSoup }], p1sPrinter.bed);
    const rb = await PRINT.build(two, { config: p1sCfg, printer: p1sPrinter }, { settings: Object.assign({}, PRINT.settingsFromConfig(p1sCfg)) });
    const g = rb.ok ? L.text(await L.R.openZip(rb.bytes).read('Metadata/plate_1.gcode')).split('\n') : [];
    const at = g.map((l, i) => /^; remaining object ids:/.test(l) ? i : -1).filter(i => i >= 0);
    const zOf = i => { for (let j = i; j >= 0; j--) if (/^; Z_HEIGHT: /.test(g[j])) return +g[j].slice(11); return 0; };
    const ids = rb.ok ? (/^; remaining object ids: (.*)$/.exec(g[at[0]]) || [])[1].split(',') : [];
    check('NSO, two pieces on the P1S, one half as tall: the list after the start block (both), at the layer change after the low one\'s last layer (the tall one, its M625 just before), and empty after the last; each with its mask',
      rb.ok && at.length === 3 && g[at[0] - 1] === '; MACHINE_START_GCODE_END' && g[at[0] + 1] === 'M639 AwAAAAAAAAA=' && ids.length === 2 &&
        g[at[1]] === '; remaining object ids: ' + ids[0] && g[at[1] + 1] === 'M639 AQAAAAAAAAA=' && g[at[1] - 1] === 'M625' && /^; layer num\//.test(g[at[1] + 2]) &&
        Math.abs(zOf(at[1]) - (zMax - zMin) * 0.5) < 0.6 &&
        g[at[2]] === '; remaining object ids: ' && g[at[2] + 1] === 'M639 AAAAAAAAAAA=' && g.indexOf('; MACHINE_END_GCODE_START') > at[2],
      JSON.stringify([rb.reason, at.map(i => [zOf(i), g[i - 1], g[i], g[i + 1]])]));
    const ra = await PRINT.build(PRINT.pieceObjects([{ name: 'tall', soup: tallSoup }, { name: 'low', soup: lowSoup }], a1.bed), { config: tpl, printer: a1 }, { settings: Object.assign({}, PRINT.settingsFromConfig(tpl)) });
    const ga = ra.ok ? L.text(await L.R.openZip(ra.bytes).read('Metadata/plate_1.gcode')) : '';
    check('...not on the A1 mini: no Studio slice of it has shown the list yet', ra.ok && !/M639|remaining object ids/.test(ga), ra.reason);
  }

  // ===========================================================================
  section('5c. Multi-colour: the owner\'s 3-colour pyramid on the P1S with the AMS, against Studio\'s slice of it (docs/MULTICOLOR.md)');
  // ===========================================================================
  {
    const R3 = require(path.join(ROOT, 'nso-3mf-read.js')), PP = require(path.join(ROOT, 'nso_paint.js'));
    const file = 'Test_Pyramid_3_Colors_P1S_AMS.3mf';
    const st = await L.bambuSlice('fixtures/multicolor/pyramid-3colors-notower.slim.gcode.3mf');      /* Studio's, prime tower off: its moves dropped */
    const rd = await R3.parse3MF(new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures/multicolor/pyramid-3colors.3mf'))), { name: file });
    const o = rd.objects[0], soup = Float32Array.from(o.positions);
    for (let i = 0; i < soup.length; i += 3) { soup[i] -= p1sPrinter.bed.x / 2; soup[i + 1] -= p1sPrinter.bed.y / 2; }   /* where Studio has it */
    const pieces = [{ name: 'Test Pyramid.stl', file, soup, sourceId: 1, paint: PP.make(o.paint.codes, o.paint.flip, o.paint.ext, o.paint.colours) }];
    const was = global.nsoProjects;
    global.nsoProjects = { [file]: { config: st.config, objects: [] } };
    const assets = PRINT.withProjectFilaments({ config: p1sCfg, printer: p1sPrinter }, pieces);
    check('the painted pyramid slices with its project\'s three filaments over the P1S template: colours, types, the purge table',
      !assets.error && JSON.stringify(assets.config.filament_colour) === JSON.stringify(['#8E9089', '#FFFFFF', '#000000']) &&
        assets.config.flush_volumes_matrix.join(',') === '0,381,123,123,0,143,439,623,0' && p1sCfg.filament_colour.length === 1, JSON.stringify(assets.error || assets.config.filament_colour));
    const objsMC = PRINT.pieceObjects(pieces, p1sPrinter.bed);
    const r = await PRINT.build(objsMC, assets, { settings: Object.assign(PRINT.settingsFromConfig(p1sCfg), { timelapse: true }) }   /* Studio wrote the hook blocks */);
    check('...and slices', r.ok, r.reason);
    if (r.ok) {
      const z = L.R.openZip(r.bytes), g = L.text(await z.read('Metadata/plate_1.gcode')), gl = g.split('\n'), sl = st.gcode.split('\n');
      const changesOf = lines => { const out = []; let zz = null; lines.forEach(l => { const m = /^; Z_HEIGHT: (.*)$/.exec(l); if (m) zz = +m[1]; const c = /^M620 S(\d)A$/.exec(l); if (c) out.push(zz + ':' + c[1]); }); return out.join(' '); };
      check('three changes where Studio\'s are: black (slot 3) at 8.6, white (2) at 15.4, grey (1) at 21.6', changesOf(gl) === '8.6:2 15.4:1 21.6:0' && changesOf(sl) === changesOf(gl), changesOf(gl));
      /* each change, from the timelapse before it to the object after it, line for line */
      const regions = lines => {
        const out = [];
        lines.forEach((l, i) => {
          if (!/^M620 S\dA$/.test(l)) return;
          let a = i; while (a > i - 60 && !lines[a].startsWith('; SKIPPABLE_END')) a--;
          let b = i; while (b < i + 400 && !lines[b].startsWith('; OBJECT_ID')) b++;
          out.push(lines.slice(a, b).filter(x => !/^M73 [PR]/.test(x)));
        });
        return out;
      };
      const A = regions(sl), B = regions(gl);
      const offs = A.map((x, k) => { const y = B[k] || []; const at = x.findIndex((l, j) => l !== y[j] && !(/^M106 S/.test(l) && /^M106 S/.test(y[j]))); return at < 0 && x.length === y.length ? -1 : at; });
      check('...each written as Studio wrote it, line for line (' + A.map(x => x.length).join(', ') + ' lines): the retraction to 2 mm, the filament end, the P1S change block with its purge (51 mm, then 4 x 65 mm for black to white), the travel path on the second, the fans, the nozzle, the filament start (the part fan\'s value is the layer\'s)',
        A.length === 3 && offs.every(x => x === -1), JSON.stringify(offs.map((at, k) => at < 0 ? null : [A[k][at], (B[k] || [])[at]])));
      const head = k => ((new RegExp('^; ' + k + ': ?(.*)$', 'm').exec(g) || [])[1] || '');
      check('the header lists each filament: "filament: 1,2,3", a length, volume and weight each', head('filament') === '1,2,3' && head('total filament length \\[mm\\] ').split(',').length === 3 &&
        head('filament_density') === '1.26,1.26,1.26', JSON.stringify([head('filament'), head('total filament length \\[mm\\] ')]));
      const si = L.text(await z.read('Metadata/slice_info.config'));
      const fil = [...si.matchAll(/<filament id="(\d)" tray_info_idx="([^"]*)" type="([^"]*)" color="([^"]*)"[^>]*total_load_time="([\d.]+)" total_unload_time="([\d.]+)"/g)].map(m => m.slice(1).join(' '));
      check('...and the plate info: three filaments, their trays, colours and load / unload times as Studio\'s', JSON.stringify(fil) === JSON.stringify(['1 GFA00 PLA #8E9089 58.00 28.00', '2 GFA00 PLA #FFFFFF 29.00 28.00', '3 GFA00 PLA #000000 29.00 28.00']), JSON.stringify(fil));
      const lfl = t => [...t.matchAll(/<layer_filament_list filament_list="([^"]*)" layer_ranges="([^"]*)"/g)].map(m => m[1] + ':' + m[2]).filter(x => !/^:/.test(x)).sort().join(' | ');
      check('...its layer filament lists are Studio\'s: grey 0-41 and 107-147, black 42-75, white 76-106', lfl(si) === lfl(L.text(await L.R.openZip(fs.readFileSync(path.join(ROOT, 'fixtures/multicolor/pyramid-3colors-notower.slim.gcode.3mf'))).read('Metadata/slice_info.config'))), lfl(si));
      const ps = JSON.parse(L.text(await z.read('Metadata/project_settings.config')));
      check('...and its project settings carry the three filaments (colours, presets, each filament\'s changes)', ps.filament_colour.length === 3 && ps.filament_settings_id.length === 3 && ps.different_settings_to_system.length === 5,
        JSON.stringify([ps.filament_colour, ps.different_settings_to_system.length]));
      const cfgLine = k => ((new RegExp('^; ' + k + ' = (.*)$', 'm').exec(g) || [])[1]);
      check('...and its CONFIG_BLOCK too, as Studio writes them (filament_colour, filament_type, the purge table, nozzle_temperature once a filament)',
        ['filament_colour', 'filament_type', 'flush_volumes_matrix', 'nozzle_temperature', 'filament_ids', 'filament_map'].every(k => cfgLine(k) === (new RegExp('^; ' + k + ' = (.*)$', 'm').exec(st.gcode) || [])[1]),
        JSON.stringify(['filament_colour', 'nozzle_temperature'].map(cfgLine)));
      /* the change layers print at the layer's own speed: their change counts towards the layer's time, as Studio's cooling counts it */
      const wallF = zz => { const i = gl.indexOf('; Z_HEIGHT: ' + zz); const j = gl.indexOf('; FEATURE: Inner wall', i); return +((/^G1 F([\d.]+)/.exec(gl.slice(j, j + 4).find(l => /^G1 F/.test(l)) || '') || [])[1]); };
      check('a change layer\'s walls are not slowed for the layer\'s time (8.6: F' + wallF('8.6') + ', the layer under it F' + wallF('8.4') + ')', wallF('8.6') > 2 * wallF('8.4'));
    }
    const bad = PRINT.withProjectFilaments({ config: p1sCfg, printer: p1sPrinter }, [{ name: 'x', file: 'not-open.3mf', soup, paint: pieces[0].paint }]);
    check('a piece painted in three filaments whose project is not open, and a card of one filament: refused in words (add filaments, or open the project)', !!bad.error && /Print card has 1/.test(bad.error) && /open the Studio project/.test(bad.error), bad.error);
    /* PAINTED HERE (Paint filament, the owner 2026-12-14): the card's Filaments are the plate's when they are enough */
    const okCard = PRINT.withProjectFilaments({ config: p1sCfg, printer: p1sPrinter }, [{ name: 'x', soup, paint: pieces[0].paint }], { extraFil: [{ filament: 'x', colour: '#000000' }, { filament: 'x', colour: '#ffffff' }] });
    check('...with three on the card it slices with the card\'s (no project needed): cardPaint 3', !okCard.error && okCard.cardPaint === 3, JSON.stringify(okCard.error || okCard.cardPaint));

    // -------------------------------------------------------------------------
    // 5d. The prime tower: the same pyramid with the project's tower on, against Studio's slice of it (its tower's moves kept)
    // -------------------------------------------------------------------------
    const stT = await L.bambuSlice('fixtures/multicolor/pyramid-3colors-tower.slim.gcode.3mf');
    global.nsoProjects = { [file]: { config: stT.config, objects: [] } };
    const assetsT = PRINT.withProjectFilaments({ config: p1sCfg, printer: p1sPrinter }, pieces);
    check('5d. with the project\'s prime tower on, its tower settings come with its filaments (10 mm wide at 59.78, 211; rib walls off)',
      !assetsT.error && assetsT.config.enable_prime_tower === '1' && assetsT.config.prime_tower_width === '10' && assetsT.config.prime_tower_rib_wall === '0' &&
        String(assetsT.config.wipe_tower_x) === '59.7781' && p1sCfg.prime_tower_width === '35', JSON.stringify([assetsT.error, assetsT.config.prime_tower_width, assetsT.config.wipe_tower_x]));
    const rT = await PRINT.build(PRINT.pieceObjects(pieces, p1sPrinter.bed), assetsT, { settings: Object.assign(PRINT.settingsFromConfig(p1sCfg), { timelapse: true }) });
    check('...and slices', rT.ok, rT.reason);
    if (rT.ok) {
      const gT = L.text(await L.R.openZip(rT.bytes).read('Metadata/plate_1.gcode'));
      const byLayer = t => { const out = {}; let zz = null; t.split('\n').forEach(l => { const m = /^; Z_HEIGHT: (.*)$/.exec(l); if (m) { zz = m[1]; out[zz] = []; } else if (zz != null && !/^M73 [PR]/.test(l)) out[zz].push(l); }); return out; };
      /* a layer's tower: from the end of its timelapse to its object, less the lines that are NSO's own - the spiral's radius, the object's
         id, the part fan, the wipe's speed (the speed of the last path before it, NSO's), the first layer's speed (the template's 40 mm/s,
         Studio's project 50) */
      const towerOf = (ls, zz) => {
        let a = -1; ls.forEach((l, i) => { if (l.startsWith('; SKIPPABLE_END')) a = i; });
        let b = ls.findIndex((l, i) => i > a && l.startsWith('; OBJECT_ID'));
        return ls.slice(a + 1, b < 0 ? ls.length : b).filter(l => !/^(G3 |; OBJECT_ID|M106 S|G1 F[\d.]+$|G1 X[\d.]+ Y[\d.]+ E)/.test(l))     /* (the fixture's object moves, and the wipe's, are dropped) */
          .map(l => zz === '0.2' ? l.replace(/ F(2400|3000)$/, ' F<first>') : l);
      };
      const A = byLayer(stT.gcode), B = byLayer(gT);
      const towerLayers = o => Object.keys(o).filter(zz => o[zz].includes('; FEATURE: Prime tower'));
      check('the tower stands on the layers Studio\'s does: 108, from the first to the last change (21.6)',
        towerLayers(A).join(' ') === towerLayers(B).join(' ') && towerLayers(B).length === 108 && towerLayers(B).pop() === '21.6', towerLayers(B).length + ' ' + towerLayers(B).slice(-2));
      const diffs = towerLayers(A).map(zz => {
        const x = towerOf(A[zz], zz), y = towerOf(B[zz] || [], zz), at = x.findIndex((l, j) => l !== y[j]);
        return at < 0 && x.length === y.length ? null : [zz, at, x[at], y[at]];
      }).filter(Boolean);
      const lens = ['0.2', '0.4', '8.6', '8.8', '15.4', '21.6'].map(zz => towerOf(A[zz], zz).length);
      check('...every one of them written as Studio wrote it, line for line (' + lens.join(', ') + ' lines on 0.2, 0.4, 8.6, 8.8, 15.4, 21.6): the rectangle, ' +
        'the grid (solid on the first layer), the wall, the brim and the chamfer; on a change the wall with its gap, the change, the way round the tower, ' +
        'the purge line by line with its ironing and its speeds, the wall after it when the new filament is the wall\'s; the wipe and the slow lift',
        diffs.length === 0, JSON.stringify(diffs.slice(0, 3)));
      const zT = L.R.openZip(rT.bytes), pj = JSON.parse(L.text(await zT.read('Metadata/plate_1.json')));
      const sj = JSON.parse(L.text(stT.parts['Metadata/plate_1.json'] || new Uint8Array(0)) || 'null');
      const wt = pj.bbox_objects.find(o => o.name === 'wipe_tower'), swt = sj && sj.bbox_objects.find(o => o.name === 'wipe_tower');
      check('the plate info lists the tower as Studio\'s does (wipe_tower, id 1000, its box with the brim: ' + (wt ? wt.bbox.map(v => v.toFixed(3)).join(', ') : '-') + '), the object\'s footprint in plate coordinates',
        !!wt && wt.id === 1000 && (!swt || wt.bbox.every((v, k) => Math.abs(v - swt.bbox[k]) < 0.001)) && Math.abs(pj.bbox_objects[0].bbox[1] - 111.531) < 0.01, JSON.stringify([wt, swt && swt.bbox, pj.bbox_objects[0].bbox, sj && sj.bbox_objects[0].bbox]));
      const siT = L.text(await zT.read('Metadata/slice_info.config'));
      const lflT = t => [...t.matchAll(/<layer_filament_list filament_list="([^"]*)" layer_ranges="([^"]*)"/g)].map(m => m[1] + ':' + m[2]).filter(x => !/^:/.test(x)).sort().join(' | ');
      check('...and each layer\'s filaments are the object\'s, as Studio\'s: the tower\'s wall in the old filament does not count', lflT(siT) === lflT(L.text(stT.parts['Metadata/slice_info.config'])), lflT(siT));
      const g29 = (/^\s*G29 A X([\d.]+)/m.exec(gT) || [])[1];
      check('the bed-mesh box takes in the tower\'s brim, as Studio\'s: G29 from X' + g29, g29 === '56.5786');
      const headT = k => ((new RegExp('^; ' + k + ': ?(.*)$', 'm').exec(gT) || [])[1] || '').split(',').map(Number);
      const plain = headT('total filament length \\[mm\\] '), stud = ((new RegExp('^; total filament length \\[mm\\] : ?(.*)$', 'm').exec(stT.gcode) || [])[1] || '').split(',').map(Number);
      check('each slot\'s length counts its tower (' + plain.join(', ') + ' mm; Studio\'s ' + stud.join(', ') + ')', plain.length === 3 && plain.every((v, k) => Math.abs(v - stud[k]) < 40), JSON.stringify([plain, stud]));
    }
    const ribbed = Object.assign({}, assetsT, { config: Object.assign({}, assetsT.config, { prime_tower_rib_wall: '1' }) });
    const rR = await PRINT.build(PRINT.pieceObjects(pieces, p1sPrinter.bed), ribbed, { settings: PRINT.settingsFromConfig(p1sCfg) });
    check('...a project whose tower has rib walls is refused in words (NSO writes the plain tower so far)', !rR.ok && /rib wall/i.test(rR.reason), rR.reason);
    const moved = Object.assign({}, assetsT, { config: Object.assign({}, assetsT.config, { wipe_tower_x: ['130'], wipe_tower_y: ['110'] }) });
    const rM = await PRINT.build(PRINT.pieceObjects(pieces, p1sPrinter.bed), moved, { settings: PRINT.settingsFromConfig(p1sCfg) });
    const gM = rM.ok ? L.text(await L.R.openZip(rM.bytes).read('Metadata/plate_1.gcode')) : '';
    const towerXs = gM.split('\n').filter(l => /^G1  X/.test(l)).map(l => +/X([\d.]+)/.exec(l)[1]), tb = rM.ok && rM.stats.tower ? rM.stats.tower.box : null;
    check('...a tower spot the pieces cover is not used: the tower goes to the clear spot nearest it (its box with the brim ' + (tb ? tb.map(v => v.toFixed(1)).join(', ') : '-') + ', the pyramid 125.8-155.7 x 111.5-141.4)',
      rM.ok && towerXs.length > 100 && rM.stats.tower.moved && (tb[2] < 125.7 || tb[0] > 155.8 || tb[3] < 111.4 || tb[1] > 141.5) && Math.hypot(tb[0] - 130, tb[1] - 110) < 40, rM.reason);
    global.nsoProjects = was;
  }

  // ===========================================================================
  section('5d-2. Multi-colour on the A1 mini: the owner\'s 4-colour pyramid (AMS 2 Pro on the hub), against Studio\'s two slices of it, 2026-12-31');
  // ===========================================================================
  {
    const R3 = require(path.join(ROOT, 'nso-3mf-read.js')), PP = require(path.join(ROOT, 'nso_paint.js'));
    const file = 'Test_Pyramid_4_Colors_A1mini.3mf';
    /* the pyramid of 5c, its top band (unpainted there) in filament 4: the four bands of the owner's 4-colour project */
    const rd = await R3.parse3MF(new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures/multicolor/pyramid-3colors.3mf'))), { name: file });
    const o = rd.objects[0];
    const mn = [Infinity, Infinity], mx = [-Infinity, -Infinity];
    for (let i = 0; i < o.positions.length; i += 3) for (let k = 0; k < 2; k++) { mn[k] = Math.min(mn[k], o.positions[i + k]); mx[k] = Math.max(mx[k], o.positions[i + k]); }
    const piecesAt = () => {
      const soup = Float32Array.from(o.positions);       /* where Studio has it: its plate info's box, centre 122.97344, 40.2403 */
      for (let i = 0; i < soup.length; i += 3) { soup[i] += 122.97344 - a1.bed.x / 2 - (mn[0] + mx[0]) / 2; soup[i + 1] += 40.2403 - a1.bed.y / 2 - (mn[1] + mx[1]) / 2; }
      return [{ name: 'Test Pyramid.stl', file, soup, sourceId: 1, paint: PP.make(o.paint.codes, o.paint.flip, new Array(o.paint.codes.length).fill(4), o.paint.colours) }];
    };
    const was = global.nsoProjects;
    const run = async (rel, towerAt) => {
      const st = await L.bambuSlice(rel);
      if (towerAt) { st.config.wipe_tower_x = [towerAt[0]]; st.config.wipe_tower_y = [towerAt[1]]; }
      const pieces = piecesAt();
      global.nsoProjects = { [file]: { config: st.config, objects: [] } };
      const assets = PRINT.withProjectFilaments({ config: tpl, printer: a1 }, pieces);
      const r = assets.error ? { ok: false, reason: assets.error } : await PRINT.build(PRINT.pieceObjects(pieces, a1.bed), assets, { settings: Object.assign(PRINT.settingsFromConfig(tpl), { timelapse: true }) });
      return { st, assets, r, g: r.ok ? L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')) : '' };
    };
    const changesOf = lines => { const out = []; let zz = null; lines.forEach(l => { const m = /^; Z_HEIGHT: (.*)$/.exec(l); if (m) zz = +m[1]; const c = /^M620 S(\d)A$/.exec(l); if (c) out.push(zz + ':' + c[1]); }); return out.join(' '); };
    {
      const { st, assets, r, g } = await run('fixtures/multicolor/pyramid-4colors-a1mini-notower.slim.gcode.3mf');
      check('the project\'s four filaments over the A1 mini template: colours and the purge table', !assets.error && JSON.stringify(assets.config.filament_colour) === JSON.stringify(['#000000', '#00FF40', '#FFFFFF', '#FF8000']) &&
        assets.config.flush_volumes_matrix.join(',') === '0,599,608,590,157,0,495,278,128,294,0,295,155,344,505,0', JSON.stringify(assets.error || assets.config.filament_colour));
      check('...and slices (it was refused: the change block read nozzle_diameter, outer_wall_volumetric_speed and flush_temperatures[next_extruder])', r.ok, r.reason);
      if (r.ok) {
        const gl = g.split('\n'), sl = st.gcode.split('\n');
        check('three changes where Studio\'s are: slot 3 at 8.6, slot 2 at 15.4, slot 4 at 21.6', changesOf(gl) === '8.6:2 15.4:1 21.6:3' && changesOf(sl) === changesOf(gl), changesOf(gl) + ' | ' + changesOf(sl));
        /* each change from the rest of its retraction to the object after it; less what is NSO's own on every plate - the spiral's radius
           and its height (NSO's wipe climbs to the new layer first), the part fan's value, the line width's comment (NSO names it with every
           feature; Studio only when it differs from the last) */
        const regions = lines => {
          const out = [];
          lines.forEach((l, i) => {
            if (!/^M620 S\dA$/.test(l)) return;
            let a = i; while (a > i - 80 && !lines[a].startsWith('; WIPE_END')) a--;
            let b = i; while (b < i + 400 && !lines[b].startsWith('; OBJECT_ID')) b++;
            let c = b; while (c < b + 12 && !/^G1 F[\d.]+$/.test(lines[c])) c++;      /* to the first path's speed */
            out.push(lines.slice(a, c + 1).filter(x => !/^(M73 [PR]|G3 Z|; OBJECT_ID|; layer num|M106 S|; LINE_WIDTH)/.test(x)).map(x => x.replace(/^(G1 X)[\d.]+ Y[\d.]+( F42000)$/, '$1<object>$2')));
          });
          return out;
        };
        const A = regions(sl), B = regions(gl);
        const offs = A.map((x, k) => { const y = B[k] || []; const at = x.findIndex((l, j) => l !== y[j]); return at < 0 && x.length === y.length ? -1 : at; });
        check('...each written as Studio wrote it, line for line (' + A.map(x => x.length).join(', ') + ' lines): the rest of the retraction with no F (1800 is in force), the filament end, ' +
          'the travel\'s acceleration and the lift BEFORE the block (a bed-slinger\'s layer change does not lift), the A1 mini\'s block with M109 S240 from flush_temperatures, ' +
          'the fans, the nozzle, the filament start, then the travel with no acceleration line, down, and the 2 mm back',
          A.length === 3 && offs.every(x => x === -1), JSON.stringify(offs.map((at, k) => at < 0 ? null : [at, A[k][at], (B[k] || [])[at]])));
        check('...M109 S240 in each, no template name left unrendered', (g.match(/^M109 S240$/mg) || []).length >= 3 && !/\[[a-z_]+\[?[a-z_]*\]?\]/.test(B.map(x => x.join('\n')).join('\n')));
      }
    }
    {
      /* (the project keeps the tower's place to 4 decimals - 79.9735, 72.1815; Studio's own moves have it finer) */
      const { st, r, g } = await run('fixtures/multicolor/pyramid-4colors-a1mini-tower.slim.gcode.3mf', ['79.97346', '72.18145']);
      check('with the project\'s prime tower on, the A1 mini prints one (it changed without one before, saying so)', r.ok && !!r.stats.tower && !r.stats.towerNote, r.reason || JSON.stringify(r.stats && r.stats.towerNote));
      if (r.ok) {
        const byLayer = t => { const out = {}; let zz = null; t.split('\n').forEach(l => { const m = /^; Z_HEIGHT: (.*)$/.exec(l); if (m) { zz = m[1]; out[zz] = []; } if (zz != null) out[zz].push(l); }); return out; };
        const towerOf = ls => {
          let a = -1; ls.forEach((l, i) => { if (l.startsWith('; SKIPPABLE_END')) a = i; });
          const b = ls.findIndex((l, i) => i > a && l.startsWith('; OBJECT_ID'));
          return ls.slice(a + 1, b < 0 ? ls.length : b).map(l => l.replace(/^G1 Z\d*\.\d{3}$/, 'G1 Z<lift>')).filter(l => !/^(G3 |; OBJECT_ID|M106 S|G1 F[\d.]+$|G1 X[\d.]+ Y[\d.]+ E|M73 [PR])/.test(l));
        };
        const A = byLayer(st.gcode), B = byLayer(g);
        const towerLayers = oo => Object.keys(oo).filter(zz => oo[zz].includes('; FEATURE: Prime tower'));
        check('the tower stands on the layers Studio\'s does: 108, to the last change (21.6)', towerLayers(A).join(' ') === towerLayers(B).join(' ') && towerLayers(B).length === 108 && towerLayers(B).pop() === '21.6', towerLayers(B).length + '');
        const diffs = towerLayers(A).map(zz => { const x = towerOf(A[zz]), y = towerOf(B[zz] || []), at = x.findIndex((l, j) => l !== y[j]); return at < 0 && x.length === y.length ? null : [zz, at, x[at], y[at]]; }).filter(Boolean);
        check('...every one of them Studio\'s line for line from the photo to the object (' + ['0.2', '0.6', '8.6', '15.2'].map(zz => towerOf(A[zz]).length).join(', ') + ' lines on 0.2, 0.6, 8.6, 15.2): ' +
          'on a tower\'s layers the photo is at the layer change, as on a core-XY; the lift named again after it (G1 Z15.400) and the travel with its F; ' +
          'the wipe\'s and the lift\'s accelerations on leaving (6000, 10000); the way round the tower from where the block left the nozzle (X0 Y90)',
          diffs.length === 0, JSON.stringify(diffs.slice(0, 3)));
        check('...the changes where Studio\'s are, with the tower', changesOf(g.split('\n')) === changesOf(st.gcode.split('\n')), changesOf(g.split('\n')));
      }
    }
    global.nsoProjects = was;
  }

  // ===========================================================================
  section('5e. Colours on one layer: the owner\'s Gulf logo (painted, three filaments on a layer, a tower), against Studio\'s slice of it');
  // ===========================================================================
  {
    const R3 = require(path.join(ROOT, 'nso-3mf-read.js')), PP = require(path.join(ROOT, 'nso_paint.js'));
    const file = 'Gulf_Logo.3mf';
    const st = await L.bambuSlice('fixtures/multicolor/gulf-logo.slim.gcode.3mf');      /* Studio's: its object moves dropped, its tower's kept */
    const rd = await R3.parse3MF(new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures/multicolor/gulf-logo.3mf'))), { name: file });
    const o = rd.objects[0], soup = Float32Array.from(o.positions);
    /* where Studio has it: its first layer's box, 52.48 - 209.50 x 53.15 - 195.80 */
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < soup.length; i += 3) { x0 = Math.min(x0, soup[i]); x1 = Math.max(x1, soup[i]); y0 = Math.min(y0, soup[i + 1]); y1 = Math.max(y1, soup[i + 1]); }
    for (let i = 0; i < soup.length; i += 3) { soup[i] += (52.48265 + 209.49997) / 2 - (x0 + x1) / 2 - p1sPrinter.bed.x / 2; soup[i + 1] += (53.15256 + 195.80158) / 2 - (y0 + y1) / 2 - p1sPrinter.bed.y / 2; }
    const pieces = [{ name: 'Gulf Logo.stl', file, soup, sourceId: 1, paint: PP.make(o.paint.codes, o.paint.flip, o.paint.ext, o.paint.colours) }];
    const was = global.nsoProjects;
    global.nsoProjects = { [file]: { config: st.config, objects: [] } };
    const assets = PRINT.withProjectFilaments({ config: p1sCfg, printer: p1sPrinter }, pieces);
    const r = await PRINT.build(PRINT.pieceObjects(pieces, p1sPrinter.bed), assets, { settings: PRINT.settingsFromConfig(p1sCfg) });
    check('the painted logo slices, its layers split by colour (it was refused before: three colours on a layer)', r.ok, r.reason);
    if (r.ok) {
      const g = L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode'));
      /* each layer: its colours in order, where the tower comes, where each change goes */
      const plan = t => {
        const out = []; let cur = null, row = null;
        t.split('\n').forEach(l => {
          let m = /^M620 S(\d+)A/.exec(l); if (m && cur == null) cur = +m[1];
          if (/^; Z_HEIGHT: /.test(l)) { row = [l.slice(12)]; out.push(row); return; }
          if (!row) return;
          m = /^T(\d+)$/.exec(l); if (m && +m[1] < 255) { cur = +m[1]; row.push('>' + cur); return; }
          const tag = /^; FEATURE: Prime tower/.test(l) ? 'tower' : /^; FEATURE: /.test(l) ? String(cur) : null;
          if (tag && row[row.length - 1] !== tag) row.push(tag);
        });
        return out.map(rw => rw.join(' ')).join(' | ');
      };
      check('each layer prints its colours in Studio\'s order, at the tower where Studio\'s changes are (white; white grey black; black grey white; ' +
        'white grey black; black white grey; black grey; grey) - the order that purges least over the layer and the next', plan(g) === plan(st.gcode), plan(g));
      const head = k => ((new RegExp('^; ' + k + ': ?(.*)$', 'm').exec(g) || [])[1] || '');
      check('ten changes, the tower 35 x 15.5 mm (two purges a layer), and each change marked with how many are still to come (M73 E9 ... E0)',
        r.stats.changes === 10 && r.stats.tower && Math.abs(r.stats.tower.depth - 15.5) < 1e-3 &&
          (g.match(/^M73 E\d+$/mg) || []).join(' ') === 'M73 E9 M73 E8 M73 E7 M73 E6 M73 E5 M73 E4 M73 E3 M73 E2 M73 E1 M73 E0', JSON.stringify([r.stats.changes, r.stats.tower]));
      /* no walled crumbs: where a letter's top skin met the side split, slivers of 0.2 - 3 mm2 each got walls of their own (stops and dashes on the print) */
      const crumbs = (() => {
        const out = []; let z = '', box = null, x = 0, y = 0;
        const close = () => { if (box && box[2] - box[0] < 2.5 && box[3] - box[1] < 2.5) out.push(z); box = null; };
        g.split('\n').forEach(l => {
          if (/^; Z_HEIGHT: /.test(l)) { close(); z = l.slice(12); return; }
          if (/^; FEATURE: /.test(l)) { close(); if (/Outer wall/.test(l)) box = [Infinity, Infinity, -Infinity, -Infinity]; return; }
          const m = /^G1 .*?(?:X(-?[\d.]+))?\s*(?:Y(-?[\d.]+))?\s*E[\d.]/.exec(l);
          if (/^G[01] /.test(l)) { const mx = / X(-?[\d.]+)/.exec(l), my = / Y(-?[\d.]+)/.exec(l); if (mx) x = +mx[1]; if (my) y = +my[1]; }
          if (m && box && / E[\d.]/.test(l) && !/ E-/.test(l)) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
        });
        close(); return out;
      })();
      /* no fill over the G's open counter above the base (0.8 up): an 18 mm sparse connector jumped it, its midpoint inside the letter, and stayed bare on top */
      const overCounter = (() => {
        let z = 0, f = '', x = 0, y = 0; const hit = [];
        g.split('\n').forEach(l => {
          if (/^; Z_HEIGHT: /.test(l)) { z = +l.slice(12); return; }
          if (/^; FEATURE: /.test(l)) { f = l.slice(11); return; }
          if (!/^G1 /.test(l)) return;
          const mx = / X(-?[\d.]+)/.exec(l), my = / Y(-?[\d.]+)/.exec(l), nx = mx ? +mx[1] : x, ny = my ? +my[1] : y;
          if (z >= 0.8 && /infill/i.test(f) && / E[\d.]/.test(l)) {
            const dx = nx - x, dy = ny - y, L2 = dx * dx + dy * dy, u = L2 ? Math.max(0, Math.min(1, ((81.5 - x) * dx + (116.5 - y) * dy) / L2)) : 0;
            if (Math.hypot(x + u * dx - 81.5, y + u * dy - 116.5) < 1) hit.push(z + ' ' + f);
          }
          x = nx; y = ny;
        });
        return hit;
      })();
      check('no infill crosses the G\'s open counter above the base: a connector that would cut across the fill\'s outline is a travel', overCounter.length === 0, overCounter.join('; '));
      /* seams: no loop and no gap ring begins on the smooth right side of the rim (it did half way down it: a break with a grey fleck in the white, the
         owner's half-size print) */
      const seamCheck = (() => {
        let z = 0, f = '', x = 0, y = 0, prevE = false; const bad = [];
        g.split('\n').forEach(l => {
          if (/^; Z_HEIGHT: /.test(l)) { z = +l.slice(12); return; }
          if (/^; FEATURE: /.test(l)) { f = l.slice(11); return; }
          if (!/^G1 /.test(l)) return;
          const mx = / X(-?[\d.]+)/.exec(l), my = / Y(-?[\d.]+)/.exec(l), nx = mx ? +mx[1] : x, ny = my ? +my[1] : y;
          const ext = (mx || my) && / E[\d.]/.test(l);
          if (ext && !prevE && /wall|Gap infill/.test(f) && nx > 206 && ny > 112 && ny < 135) bad.push(f + ' starts ' + z + ' ' + nx + ',' + ny);
          prevE = !!ext; x = nx; y = ny;
        });
        return bad;
      })();
      check('seams: nothing begins on the rim\'s smooth right side (loops and gap rings start at a corner, in line)', seamCheck.length === 0, seamCheck.slice(0, 5).join('; '));
      /* every stop on a top face is a mark (retract, wipe, lift, prime): each piece of the top is filled on its own from an end, and a concave one goes
         run to run inside itself without a stop - 14 stops on the top layer where the layer's top filled as one lot stopped 40 (Studio's: 28) */
      const topStops = (() => { let z = '', f = '', n = 0; g.split('\n').forEach(l => { if (/^; Z_HEIGHT: /.test(l)) z = l.slice(12); else if (/^; FEATURE: /.test(l)) f = l.slice(11); else if (z === '1.8' && f === 'Top surface' && /^; WIPE_START/.test(l)) n++; }); return n; })();
      /* (the top in monotonic lines, Studio's: its stops are Studio's kind - 43 on the top surface and 33 in its gap fill where Studio's are 28 and 74) */
      const gapStops = (() => { let z = '', f = '', n = 0; g.split('\n').forEach(l => { if (/^; Z_HEIGHT: /.test(l)) z = l.slice(12); else if (/^; FEATURE: /.test(l)) f = l.slice(11); else if (z === '1.8' && f === 'Gap infill' && /^; WIPE_START/.test(l)) n++; }); return n; })();
      check('the top layer, in Studio\'s monotonic lines, stops no more than Studio\'s does (its top and its gap fill: 102): a line steps to the next, the gaps woven in', topStops + gapStops <= 102 && topStops <= 50, topStops + ' + ' + gapStops);
      const topLen = (() => { let z = '', f = '', x = 0, y = 0, n = 0; g.split('\n').forEach(l => { if (/^; Z_HEIGHT: /.test(l)) { z = l.slice(12); return; } if (/^; FEATURE: /.test(l)) { f = l.slice(11); return; } if (!/^G1 /.test(l)) return;
        const mx = / X(-?[\d.]+)/.exec(l), my = / Y(-?[\d.]+)/.exec(l), nx = mx ? +mx[1] : x, ny = my ? +my[1] : y; if (z === '1.8' && f === 'Top surface' && / E[\d.]/.test(l)) n += Math.hypot(nx - x, ny - y); x = nx; y = ny; }); return n; })();
      check('...and lays what Studio\'s does: the top layer\'s top surface 8366 mm in Studio\'s slice, NSO\'s within 1 %', Math.abs(topLen - 8366) < 84, topLen.toFixed(0));
      check('no walled crumbs: no outer wall smaller than 2.5 mm across on any layer (the colour split hands its slivers to the region beside them)', crumbs.length === 0, crumbs.join(' '));
      /* the tower's part of each layer, line for line: the numbers to 0.0011 (the way round the tower: 194.022 where Studio has 194.023);
         not the object's own wipes (NSO's paths), the spiral, the fans, the first layer's speed */
      const byLayer = t => { const out = {}; let zz = null; t.split('\n').forEach(l => { const m = /^; Z_HEIGHT: (.*)$/.exec(l); if (m) { zz = m[1]; out[zz] = []; } else if (zz != null && !/^M73 [PR]/.test(l)) out[zz].push(l); }); return out; };
      const towerOf = (ls, zz) => {
        const out = []; let on = false;
        ls.forEach(l => {
          if (l.startsWith('; LAYER_HEIGHT: 0.200000')) on = true;
          if (l.startsWith('; OBJECT_ID')) on = false;
          if (on && !/^(G3 |M106 S|G1 F[\d.]+$|G1 X[\d.]+ Y[\d.]+ E-|G1 X[\d.]+ Y[\d.]+ E[\d.])/.test(l) && !/^G1 E-\.\d+ F1800$/.test(l) && !/^M204 S10000$/.test(l))
            out.push(zz === '0.2' ? l.replace(/ F(2400|3000)$/, ' F<first>') : l);
        });
        return out;
      };
      const same = (a, b) => {
        if (a === b) return true;
        const na = a.split(/(-?\d*\.?\d+)/), nb = b.split(/(-?\d*\.?\d+)/);
        return na.length === nb.length && na.every((x, i) => i % 2 ? Math.abs(+x - +nb[i]) <= 0.0011 : x === nb[i]);
      };
      const A = byLayer(st.gcode), B = byLayer(g);
      const diffs = ['0.2', '0.4', '0.6', '0.8', '1', '1.2'].map(zz => {
        const x = towerOf(A[zz], zz), y = towerOf(B[zz] || [], zz), at = x.findIndex((l, j) => !same(l, y[j] || ''));
        return at < 0 && x.length === y.length ? null : [zz, at, x[at], y[at], x.length, y.length];
      }).filter(Boolean);
      check('...and the tower\'s part of every layer is Studio\'s, line for line: two visits a layer, the wall with a gap for each purge, before ' +
        'the first change or after the one that brings the wall\'s filament in, each purge in its own band', diffs.length === 0, JSON.stringify(diffs.slice(0, 2)));
    }
    global.nsoProjects = was;
  }

  // ===========================================================================
  section('5f. Nozzles and quality presets: the A1 mini 0.2 / 0.4 / 0.6 / 0.8, the P1S 0.2 / 0.4 / 0.6, Bambu\'s presets (docs/PRINT-CARD.md "Nozzle and quality")');
  // ===========================================================================
  {
    const { readSTL } = require('./nso_stl_io.js');
    const box = readSTL(path.join(ROOT, 'fixtures/box-20mm.stl'));
    const WANT = { '0.2': { w: 0.22, retr: '0.4', std: '0.10mm Standard' }, '0.4': { w: 0.42, retr: '0.8', std: '0.20mm Standard' }, '0.6': { w: 0.62, retr: '1.4', std: '0.30mm Standard' }, '0.8': { w: 0.82, retr: '3', std: '0.40mm Standard' } };
    check('the nozzles: the A1 mini 0.2 / 0.4 / 0.6 / 0.8, the P1S 0.2 / 0.4 / 0.6 - and each has Bambu\'s qualities (the A1 mini at 0.4: 10, Extra Fine 0.08 to Extra Draft 0.28)',
      PRINT.nozzlesOf(tpl).join() === '0.2,0.4,0.6,0.8' && PRINT.nozzlesOf(p1sCfg).join() === '0.2,0.4,0.6' &&
        PRINT.qualitiesOf(tpl, '0.4').length === 10 && PRINT.qualitiesOf(tpl, '0.4')[0].layer === 0.08 && PRINT.qualitiesOf(tpl, '0.4').slice(-1)[0].layer === 0.28,
      PRINT.qualitiesOf(tpl, '0.4').map(q => q.name).join(', '));
    check('...an untouched card writes no preset (the template is 0.4 at its own 0.20mm Standard)', Object.keys(PRINT.qualityOverlay(tpl, '0.4', '0.20mm Standard @BBL A1M')).length === 0);
    for (const [cfg, pr, name] of [[tpl, a1, 'A1 mini'], [p1sCfg, p1sPrinter, 'P1S']]) {
      for (const nz of PRINT.nozzlesOf(cfg)) {
        const st = Object.assign({}, PRINT.settingsFromConfig(PRINT.presetConfig(cfg, nz, null)), { nozzle: +nz });
        const r = await PRINT.build(PRINT.pieceObjects([{ name: 'box', soup: Float32Array.from(box) }], pr.bed), { config: cfg, printer: pr }, { settings: st });
        if (!r.ok) { check(name + ' ' + nz + ' slices', false, r.reason); continue; }
        const z = L.R.openZip(r.bytes), g = L.text(await z.read('Metadata/plate_1.gcode')), si = L.text(await z.read('Metadata/slice_info.config'));
        const cb = k => ((new RegExp('^; ' + k + ' = (.*)$', 'm').exec(g)) || [])[1] || '';
        const w = WANT[nz], widths = new Set((g.match(/^; LINE_WIDTH: .*/mg) || []).map(l => +l.slice(14)));
        const exe = g.slice(g.indexOf('EXECUTABLE_BLOCK_START'));
        let ok = cb('nozzle_diameter').split(',')[0] === nz && cb('print_settings_id').startsWith(w.std) && cb('retraction_length').split(',')[0] === w.retr &&
          widths.has(w.w) && new RegExp('key="nozzle_diameters" value="' + nz + '"').test(si) && cb('printer_settings_id').endsWith(nz + ' nozzle');
        let note = '';
        if (nz === '0.2') { ok = ok && +cb('filament_max_volumetric_speed').split(',')[0] <= 2; note = ', max flow ' + cb('filament_max_volumetric_speed'); }
        if (name === 'P1S') { ok = ok && exe.includes(';===== machine: P1S-' + nz + ' ') && /^G0 X240 E(\d+)/m.exec(exe)[1] === (nz === '0.6' ? '25' : '15'); note += ', purge ' + /^G0 X240 E(\d+)/m.exec(exe)[1]; }
        check(name + ' ' + nz + ' nozzle: Bambu\'s ' + w.std + ', the ' + w.w + ' line, retraction ' + w.retr + ' (' + PRINT.describe(r) + note + ')', ok,
          [cb('nozzle_diameter'), cb('print_settings_id'), cb('retraction_length'), [...widths].join('/'), cb('printer_settings_id')].join(' | '));
      }
    }
    const xd = PRINT.configOverlay(p1sCfg, Object.assign({}, PRINT.settingsFromConfig(PRINT.presetConfig(p1sCfg, '0.4', '0.28mm Extra Draft @BBL X1C')), { quality: '0.28mm Extra Draft @BBL X1C' }));
    check('a quality preset is Bambu\'s: Extra Draft on the P1S writes layer_height 0.28 and print_settings_id "0.28mm Extra Draft @BBL X1C"', xd.layer_height === '0.28' && xd.print_settings_id === '0.28mm Extra Draft @BBL X1C', JSON.stringify(xd).slice(0, 300));
    let threw = ''; try { PRINT.configOverlay(p1sCfg, Object.assign({}, PRINT.settingsFromConfig(p1sCfg), { nozzle: 0.8 })); } catch (e) { threw = e.message; }
    check('...and a nozzle the printer has no profile for is refused (the P1S 0.8)', /no 0\.8 mm nozzle profile/.test(threw), threw);
  }

  section('5g. The first layers\' fan and elephant foot compensation (the owner, 2026-12-08)');
  {
    const base = PRINT.settingsFromConfig(tpl);
    const bx = (x0, x1, y0, y1, z0, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], t = [];
      [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(f => f.forEach(i => t.push(...v[i]))); return new Float32Array(t); };
    const run = async (pieces, over) => {
      const r = await PRINT.build(PRINT.pieceObjects(pieces, a1.bed), { config: tpl, printer: a1 }, { settings: Object.assign({}, base, over || {}) });
      if (!r.ok) return { r, lines: [] };
      return { r, lines: L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode')).split('\n') };
    };
    /* the part fan on each layer (the last M106 before it ends), and on each object's lines */
    const fans = (lines) => { const out = {}; let z = 0, f = 0, ob = '', inBody = false; lines.forEach(l => { let m;
      if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) { z = +m[1]; inBody = true; } if ((m = /^M106 S([\d.]+)$/.exec(l))) f = +m[1]; if ((m = /^; OBJECT_ID: (\d+)/.exec(l))) ob = m[1];
      if (inBody && /^G1 X[\d.]+ Y[\d.]+ E[\d.]/.test(l)) { const k = z + '|' + ob; out[k] = out[k] || new Set(); out[k].add(Math.round(f / 2.55)); } }); return out; };
    const one = [{ name: 'tile', soup: bx(0, 20, 0, 20, 0, 2), sourceId: 81 }];
    const off = await run(one, { fanOff: 3 }), on = await run(one, { fanOff: 3, firstFan: 40 });
    const fo = fans(off.lines), fn = fans(on.lines);
    const at = (F, z) => Object.keys(F).filter(k => Math.abs(+k.split('|')[0] - z) < 1e-6).map(k => [...F[k]].join('/')).join(',');
    check('First layers fan 40 % over 3 fan-off layers: the three first layers at 40 % (no fan without it), the fourth at the filament\'s own (' +
          [0.2, 0.4, 0.6, 0.8].map(z => z + ': ' + at(fn, z) + ' vs ' + at(fo, z)).join('; ') + ')',
      off.r.ok && on.r.ok && [0.2, 0.4, 0.6].every(z => at(fn, z) === '40' && at(fo, z) === '0') && at(fn, 0.8) === at(fo, 0.8) && at(fn, 0.8) !== '40');
    const ov = PRINT.configOverlay(tpl, Object.assign({}, base, { fanOff: 3, firstFan: 40 }));
    check('...written as Studio\'s filament keys: close_fan_the_first_x_layers 3, first_x_layer_fan_speed 40', ov.close_fan_the_first_x_layers === '3' && ov.first_x_layer_fan_speed === '40', JSON.stringify(ov));
    /* EACH TILE ITS OWN (Calibrate's Cooling: first layers): two tiles, 0 and 60 % on the first layer */
    const two = await run([{ name: 'First layers fan tile 0 %', soup: bx(-30, -10, 0, 20, 0, 2), sourceId: 82, printOver: { firstFan: 0 } },
                           { name: 'First layers fan tile 60 %', soup: bx(10, 30, 0, 20, 0, 2), sourceId: 83, printOver: { firstFan: 60 } }]);
    const ft = fans(two.lines), l1 = Object.keys(ft).filter(k => Math.abs(+k.split('|')[0] - 0.2) < 1e-6).map(k => [...ft[k]].join('/')).sort();
    check('...each part its own first layers fan: two tiles on one plate, their first layer at 0 and 60 % (' + l1.join(', ') + ')', two.r.ok && JSON.stringify(l1) === '["0","60"]', JSON.stringify(l1));
    /* ELEPHANT FOOT: the first layer's outer wall pulled in by the compensation, the second layer's where it was */
    const ext = (lines, z0) => { let z = 0, ft2 = ''; const xs = []; lines.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft2 = m[1];
      if (Math.abs(z - z0) < 1e-6 && ft2 === 'Outer wall' && (m = /^G1 X([\d.]+) Y[\d.]+ E[\d.]/.exec(l))) xs.push(+m[1]); }); return xs.length ? Math.max(...xs) - Math.min(...xs) : NaN; };
    const blk = [{ name: 'block', soup: bx(0, 20, 0, 20, 0, 3), sourceId: 84 }];
    const e0 = await run(blk, { efComp: 0 }), e2 = await run(blk, { efComp: 0.2 });
    const w0 = ext(e0.lines, 0.2), w2 = ext(e2.lines, 0.2), u0 = ext(e0.lines, 0.4), u2 = ext(e2.lines, 0.4);
    check('Elephant foot 0.2: the first layer\'s outer wall 0.4 mm narrower across (' + w0.toFixed(3) + ' -> ' + w2.toFixed(3) + '), the second layer\'s the same (' + u0.toFixed(3) + ', ' + u2.toFixed(3) + ')',
      e0.r.ok && e2.r.ok && Math.abs((w0 - w2) - 0.4) < 0.01 && Math.abs(u0 - u2) < 1e-6);
    /* THE BRIM ONLY ON WHAT STANDS (the owner, 2026-12-08: "Auto brim is putting a brim on first layer bed temp slices"): a one-layer pad, a
       flat 2 mm square and a 3 mm pin 15 tall on one plate - Auto rings the pin alone; Outer every part but the one-layer pad */
    const brimObs = async (brim) => {
      const pin = []; for (let k = 0; k < 24; k++) { const a0 = 2 * Math.PI * k / 24, a1 = 2 * Math.PI * (k + 1) / 24, p0 = [35 + 1.5 * Math.cos(a0), 10 + 1.5 * Math.sin(a0)], p1 = [35 + 1.5 * Math.cos(a1), 10 + 1.5 * Math.sin(a1)];
        pin.push(p0[0], p0[1], 0, p1[0], p1[1], 0, p1[0], p1[1], 15, p0[0], p0[1], 0, p1[0], p1[1], 15, p0[0], p0[1], 15, 35, 10, 15, p0[0], p0[1], 15, p1[0], p1[1], 15, 35, 10, 0, p1[0], p1[1], 0, p0[0], p0[1], 0); }
      const r = await run([{ name: 'pad', soup: bx(-40, -10, 0, 30, 0, 0.2), sourceId: 87 }, { name: 'square', soup: bx(0, 20, 0, 20, 0, 2), sourceId: 88 }, { name: 'pin', soup: new Float32Array(pin), sourceId: 89 }], { brim: brim });
      const seen = new Set(); let ft = '', ob = ''; r.lines.forEach(l => { let m; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft = m[1]; if ((m = /^; OBJECT_ID: (\d+)/.exec(l))) ob = m[1]; if (/brim/i.test(ft) && /^G1 X[\d.]+ Y[\d.]+ E[\d.]/.test(l)) seen.add(ob); });
      const ids = r.r.ok ? r.r.report.objects.map(o => o.name) : [];
      return { ok: r.r.ok, ids, seen: [...seen] };
    };
    const bAuto = await brimObs('auto'), bOuter = await brimObs('outer');
    const names = (b) => { const m = {}; b.ids.forEach((n, i) => { m[i] = n; }); return b.seen.length; };
    check('Brim Auto on a one-layer pad, a flat 2 mm square and a 15 mm pin: one brim (the pin\'s); Outer: two (the square\'s and the pin\'s) - never the one-layer pad (' + bAuto.seen.length + ', ' + bOuter.seen.length + ')',
      bAuto.ok && bOuter.ok && names(bAuto) === 1 && names(bOuter) === 2, JSON.stringify([bAuto, bOuter]));
    const tree = PRINT.withOverlay(tpl, { enable_support: '1' }), tb = PRINT.settingsFromConfig(tree), so = PRINT.configOverlay(tree, Object.assign({}, tb, { studioSupports: false }));
    check('the card\'s slice on a template saved with Studio\'s tree supports on (the P1S\'s): Studio\'s own supports off in the file (enable_support 0 - NSO\'s supports are parts)',
      so.enable_support === '0' && tb.studioSupports === true && PRINT.configOverlay(tree, tb).enable_support === undefined, JSON.stringify(so));
    const eo = PRINT.configOverlay(tpl, Object.assign({}, base, { efComp: 0.2 }));
    check('...written as Studio\'s elefant_foot_compensation = 0.2', eo.elefant_foot_compensation === '0.2', JSON.stringify(eo));
    const eb = await run([{ name: 'Elephant foot block 0.00 mm', soup: bx(-30, -10, 0, 20, 0, 3), sourceId: 85, printOver: { efComp: 0 } },
                          { name: 'Elephant foot block 0.25 mm', soup: bx(10, 30, 0, 20, 0, 3), sourceId: 86, printOver: { efComp: 0.25 } }]);
    const perOb = {}; { let z = 0, ft3 = '', ob = ''; eb.lines.forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if ((m = /^; FEATURE: (.*)$/.exec(l))) ft3 = m[1]; if ((m = /^; OBJECT_ID: (\d+)/.exec(l))) ob = m[1];
      if (Math.abs(z - 0.2) < 1e-6 && ft3 === 'Outer wall' && (m = /^G1 X([\d.]+) Y[\d.]+ E[\d.]/.exec(l))) (perOb[ob] = perOb[ob] || []).push(+m[1]); }); }
    const spans = Object.keys(perOb).sort().map(k => Math.max(...perOb[k]) - Math.min(...perOb[k]));
    check('...each block its own (Calibrate\'s Elephant foot): 0 and 0.25 on one plate, their first layers ' + spans.map(v => v.toFixed(3)).join(' and ') + ' across',
      eb.r.ok && spans.length === 2 && Math.abs(Math.abs(spans[0] - spans[1]) - 0.5) < 0.01, JSON.stringify(spans));
  }

  section('5h. Vase mode (spiral, no seam): Studio\'s spiral_mode on the Strength section (docs/PRINT-CARD.md "Vase mode")');
  // ===========================================================================
  {
    const base = PRINT.settingsFromConfig(tpl);
    const vov = PRINT.configOverlay(tpl, Object.assign({}, base, { vase: true }));
    check('Vase mode on is Studio\'s spiral_mode 1, with the one wall, no infill and no top it forces',
      vov.spiral_mode === '1' && vov.wall_loops === '1' && vov.sparse_infill_density === '0%' && vov.top_shell_layers === '0' && vov.top_shell_thickness === '0', JSON.stringify(vov));
    check('...the planner hands the engine spiralMode, and a template without it reads as off',
      PL.engineOptions(PRINT.withOverlay(tpl, vov)).over.spiralMode === true && PL.engineOptions(tpl).over.spiralMode === false && base.vase === false &&
        PRINT.settingsFromConfig(PRINT.withOverlay(tpl, vov)).vase === true);
    /* a cylinder 40 mm across and 10 mm tall, in the middle of the A1 mini's bed */
    const cyl = (cx, cy, r, h, n) => {
      const t = [];
      for (let i = 0; i < n; i++) {
        const a0 = 2 * Math.PI * i / n, a1 = 2 * Math.PI * (i + 1) / n, p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)], p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
        t.push(cx, cy, 0, p1[0], p1[1], 0, p0[0], p0[1], 0, cx, cy, h, p0[0], p0[1], h, p1[0], p1[1], h,
               p0[0], p0[1], 0, p1[0], p1[1], 0, p1[0], p1[1], h, p0[0], p0[1], 0, p1[0], p1[1], h, p0[0], p0[1], h);
      }
      return new Float32Array(t);
    };
    const vb = await PRINT.build([{ name: 'vase', soup: cyl(90, 90, 20, 10, 96), sourceId: 1, support: false, nonSolid: false }], { config: tpl, printer: a1 },
      { settings: Object.assign({}, base, { vase: true }) });
    check('a cylinder in vase mode slices: 50 layers, the 3 bottom ones, one to climb off them, 46 run straight on as a spiral',
      vb.ok && vb.stats.layers === 50 && vb.stats.vase && vb.stats.vase.layers === 46 && /vase mode: 46 layers spiral/.test(PRINT.describe(vb)), vb.ok ? JSON.stringify(vb.stats.vase) + ' ' + PRINT.describe(vb) : vb.reason);
    if (vb.ok) {
      const vz = L.R.openZip(vb.bytes);
      const g = L.text(await vz.read('Metadata/plate_1.gcode')).split('\n');
      const cl = g.reduce((a, l, i) => (l.startsWith('; CHANGE_LAYER') && a.push(i), a), []);
      const endAt = g.findIndex(l => /close powerlost/.test(l));
      const body = g.slice(cl[4], endAt);                                   /* from the first spiral layer's end on */
      const zs = body.filter(l => /^G1 /.test(l) && / Z[\d.]/.test(l)).map(l => +/ Z([\d.]+)/.exec(l)[1]);
      check('...from the first loop on: no retraction, no z hop, no wipe, no timelapse photo between layers - and Z only ever goes up, to the top',
        body.every(l => !/^G1 E-/.test(l) && !/^G3 /.test(l) && !/WIPE_START/.test(l) && !/M971/.test(l)) && zs.length > 1000 && zs.every((z, i) => !i || z >= zs[i - 1] - 1e-9) && Math.abs(zs[zs.length - 1] - 10) < 1e-6,
        zs.length + ' Z moves, last ' + zs[zs.length - 1]);
      const feats = new Set(g.filter(l => l.startsWith('; FEATURE: ')).map(l => l.slice(11)));
      check('...one wall above the bottom: no sparse infill and no top surface', !feats.has('Sparse infill') && !feats.has('Top surface') && feats.has('Outer wall'), JSON.stringify([...feats]));
      const ln = g.slice(cl[4], cl[5]).filter(l => /^G1 X[\d.]+ Y[\d.]+ Z[\d.]+ E[\d.]/.test(l));
      const zOf = l => +/ Z([\d.]+)/.exec(l)[1];
      check('...a spiral layer climbs its whole height (0.2) round the loop, starting where the last one ended', ln.length > 50 && Math.abs(zOf(ln[ln.length - 1]) - zOf(ln[0]) - 0.2) < 0.01, ln.length ? zOf(ln[0]) + ' -> ' + zOf(ln[ln.length - 1]) : 'no lines');
    }
    /* AN OPEN-ENDED TUBE (the owner, 2026-12-17: holes are ignored): 40 across, a 2 mm wall, no floor - its bore is not a wall of the vase */
    const tube = (cx, cy, r, ri, h, n) => {
      const t = [], P = (rr, a) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)];
      for (let i = 0; i < n; i++) {
        const a0 = 2 * Math.PI * i / n, a1 = 2 * Math.PI * (i + 1) / n, o0 = P(r, a0), o1 = P(r, a1), i0 = P(ri, a0), i1 = P(ri, a1);
        t.push(o0[0], o0[1], 0, o1[0], o1[1], 0, o1[0], o1[1], h, o0[0], o0[1], 0, o1[0], o1[1], h, o0[0], o0[1], h);       /* outside */
        t.push(i0[0], i0[1], 0, i1[0], i1[1], h, i1[0], i1[1], 0, i0[0], i0[1], 0, i0[0], i0[1], h, i1[0], i1[1], h);       /* bore */
        t.push(o0[0], o0[1], 0, i0[0], i0[1], 0, i1[0], i1[1], 0, o0[0], o0[1], 0, i1[0], i1[1], 0, o1[0], o1[1], 0);       /* bottom ring */
        t.push(o0[0], o0[1], h, i1[0], i1[1], h, i0[0], i0[1], h, o0[0], o0[1], h, o1[0], o1[1], h, i1[0], i1[1], h);       /* top ring */
      }
      return new Float32Array(t);
    };
    const tb = await PRINT.build([{ name: 'tube', soup: tube(90, 90, 20, 18, 10, 96), sourceId: 1, support: false, nonSolid: false }], { config: tpl, printer: a1 },
      { settings: Object.assign({}, base, { vase: true }) });
    check('an open-ended tube (a bore through it) spirals too: its bore ignored, the same 46 layers run on as the solid cylinder\'s',
      tb.ok && tb.stats.vase && tb.stats.vase.layers === 46, tb.ok ? JSON.stringify(tb.stats.vase) : tb.reason);
    if (tb.ok) {
      const tg = L.text(await L.R.openZip(tb.bytes).read('Metadata/plate_1.gcode')).split('\n');
      const tcl = tg.reduce((a, l, i) => (l.startsWith('; CHANGE_LAYER') && a.push(i), a), []);
      const xs = tg.slice(tcl[10], tcl[11]).filter(l => /^G1 X[\d.]+ Y[\d.]+ Z[\d.]+ E/.test(l)).map(l => { const m = /X([\d.]+) Y([\d.]+)/.exec(l); return Math.hypot(+m[1] - 90, +m[2] - 90); });
      check('...one loop a layer, on the outside (19.79 from the middle: the outline less half a 0.42 line), nothing round the bore',
        xs.length > 50 && xs.every(r => r > 19.6 && r < 20.01), xs.length ? Math.min(...xs).toFixed(3) + ' - ' + Math.max(...xs).toFixed(3) : 'no lines');
    }
  }

  section('5b. The slice worker\'s load: the files in a global with no DOM and no module');
  // ===========================================================================
  {
    const vm = require('vm');
    const ctx = { console, Promise, Math, Date, JSON, Object, Array, Number, String, Map, Set, RegExp, Error, isFinite, parseFloat, parseInt, TextEncoder, TextDecoder,
                  Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, Int32Array, ArrayBuffer, DataView, setTimeout, clearTimeout };
    vm.createContext(ctx);
    ctx.self = ctx.globalThis = ctx;
    let loaded = null;
    try {
      PRINT.ENGINE.filter(f => f !== 'nso_csg.js').forEach(f => vm.runInContext(read(f), ctx, { filename: f }));
      loaded = ctx.NSO_Print;
    } catch (err) { loaded = String(err && err.stack || err); }
    check('app-print.js and the files the worker loads (but the boolean kernel\'s) run in a global with no document and no module, as importScripts runs them',
      loaded && typeof loaded === 'object' && typeof loaded.buildForWorker === 'function' && typeof loaded.build === 'function' && !loaded.card, String(loaded).slice(0, 200));
    check('...and the planner and the packager are where build() looks for them (NSOPrintPlanner, NSO_Gcode3mf, NSO_Slicer)',
      !!(ctx.NSOPrintPlanner && ctx.NSO_Gcode3mf && ctx.NSO_Slicer && ctx.NSO3MF && ctx.NSO3MFRead && ctx.NSOCoolingProfiles));
  }

  // ===========================================================================
  section('6. The page: the left bar, the load order, G-scope left alone');
  // ===========================================================================
  const html = read('index.html');
  const at = s => html.indexOf(s);
  const col = html.slice(at('<div class="vp-shell-col">'));
  const order = ['id="menu-sculpt"', 'id="btn-microscope"', 'id="menu-repair"', 'class="vp-shell-view'].map(s => col.indexOf(s));
  check('the left bar, top to bottom: ... Sculpt, G-SCOPE, CHECK & REPAIR, then the view row - no Slice button of its own (it is the supports card\'s)',
    order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])) && !html.includes('id="menu-slice"'), order.join(' '));
  check('...and G-scope is not first in the column (Scale is)', col.indexOf('id="menu-scale"') < col.indexOf('id="btn-microscope"') && col.indexOf('id="menu-scale"') > 0);
  check('G-scope\'s button is the same button: its id, class, label and its file input beside it',
    /<button id="btn-microscope" class="vp-bar-btn btn-gscope" type="button"\s+aria-label="G-scope"\s+title="G-scope: put the plate under the lens[^"]*">G-scope<\/button>\s*<input type="file" id="ms-input" accept="\.stl,\.3mf,\.gcode,\.gco,\.g" class="hidden-quiet" \/>/.test(html));
  check('the Print card (docs/PRINT-CARD.md) is the one card: Printer, Filament and the Supports tick first, Slice, Preview and Export its only buttons, and every other slice row in its own sections - printer, adhesion, quality, strength, supports, all closed to begin with',
    (() => { const m = /<details class="vp-menu vp-shell-menu vp-col-menu" id="menu-supports">[\s\S]*?<\/details>\s*<!-- ADD/.exec(html);
      if (!m) return false;
      const c = m[0], has = id => c.includes('id="' + id + '"'), from = id => { const i = c.indexOf('id="' + id + '"'); return i < 0 ? '' : c.slice(i); };
      const sec = id => { const t = from(id), n = t.slice(1).search(/<details class="vp-sec print-sec"/); return n < 0 ? t : t.slice(0, n + 1); };
      return /<summary class="vp-bar-btn"[^>]*>Print<\/summary>/.test(c) &&
        ['btn-sup-all', 'btn-sup-slice', 'btn-slice-export', 'btn-slice-saveas', 'btn-slice-send', 'btn-slice-cancel', 'slice-profile', 'slice-readout', 'slice-progress', 'print-printer', 'sup-on', 'print-sup-body', 'sup-style',
         'slice-set-nozzle', 'slice-set-layer', 'slice-set-walls', 'slice-set-density', 'slice-set-pattern', 'slice-set-brim', 'slice-set-raft', 'slice-set-raft-gap', 'slice-settings-reset',
         'slice-set-filament', 'slice-set-nozzle-temp', 'slice-set-first-temp', 'slice-set-bed-temp', 'slice-set-max-flow', 'slice-set-temp-step', 'slice-set-temp-band', 'slice-filament-note',
         'slice-set-bridge-speed', 'slice-set-bridge-flow', 'slice-set-bridge-temp', 'slice-bridge-note', 'slice-set-flow-ratio', 'slice-set-retract-len', 'slice-set-retract-speed', 'slice-set-retract-before', 'slice-set-zhop',
         'slice-set-top-layers', 'slice-set-top-thick', 'slice-set-bot-layers', 'slice-set-bot-thick',
         'slice-set-wall-gen', 'slice-arachne-rows', 'slice-set-wall-angle', 'slice-set-wall-filter', 'slice-set-wall-translen', 'slice-set-wall-dist', 'slice-set-min-wall', 'slice-set-min-feature'].every(has) &&
        /* the wall generator and its levers are Quality's, Arachne's six hidden until it is picked */
        ['slice-set-wall-gen', 'slice-set-wall-angle', 'slice-set-min-feature'].every(id => sec('print-sec-quality').includes('id="' + id + '"')) && /^id="slice-arachne-rows" hidden>/.test(from('slice-arachne-rows')) &&
        /* ...and nothing of the cards it took the place of: no second Slice button, no None, no Remove, no second angle, no interface rule */
        ['btn-slice-go', 'btn-sup-none', 'btn-sup-remove', 'slice-set-angle', 'slice-set-iface', 'slice-settings-toggle', 'btn-slice-preview', 'sup-plate'].every(id => !html.includes('id="' + id + '"')) &&
        c.indexOf('id="btn-sup-all"') < c.indexOf('id="btn-sup-slice"') && c.indexOf('id="btn-sup-slice"') < c.indexOf('id="btn-slice-export"') && c.indexOf('id="btn-slice-export"') < c.indexOf('id="sup-style"') &&
        /* the first choices, at the top: Printer, Filament, the Supports tick, then Slice - the rest is in the sections (the owner, 2026-11-23) */
        c.indexOf('id="print-printer"') < c.indexOf('id="slice-set-filament"') && c.indexOf('id="slice-set-filament"') < c.indexOf('id="sup-on"') &&
        c.indexOf('id="sup-on"') < c.indexOf('id="btn-sup-all"') && !sec('print-sec-printer').includes('id="slice-set-filament"') && sec('print-sec-quality').includes('id="slice-set-layer"') && sec('print-sec-strength').includes('id="slice-set-walls"') &&
        /* the raft is adhesion's: reached with Supports unticked (it is outside the body the tick greys) */
        sec('print-sec-adhesion').includes('id="slice-set-raft"') && sec('print-sec-adhesion').includes('id="slice-set-brim"') && !sec('print-sec-supports').includes('id="slice-set-raft"') &&
        /* the sections in their order - Adhesion just under Printer and filament, above Quality - and every one closed when the card opens (the owner, 2026-12-07) */
        ['print-sec-printer', 'print-sec-adhesion', 'print-sec-quality', 'print-sec-strength', 'print-sec-supports'].every((id, i, a) => !i || c.indexOf('id="' + a[i - 1] + '"') < c.indexOf('id="' + id + '"')) &&
        (c.match(/<details class="vp-sec print-sec"[^>]*>/g) || []).length === 5 && (c.match(/<details class="vp-sec print-sec"[^>]*>/g) || []).every(t => !/\sopen\b/.test(t)) &&
        c.indexOf('id="print-sup-body"') < c.indexOf('id="sup-style"') &&
        /* the types: Straight strut, Tree, Gecko Hands - None is the tick, not a type */
        /^id="sup-style"[^>]*>\s*<option value="strut">Straight strut<\/option>\s*<option value="tree" selected>Tree<\/option>\s*<option value="gecko-hand">Gecko Hands<\/option>\s*<\/select>/.test(from('sup-style')) &&
        /* G-scope sets nothing: its Slice switch is a view */
        !/id="ms-slice-set-/.test(html) && html.includes('id="ms-slice-settings-note"'); })());
  check('Send to printer is the desktop app\'s: in the markup it is hidden and off, under Save as; the card shows it only when the desktop bridge is there, and hands it the fresh file and nothing else',
    /<button id="btn-slice-send" class="btn btn-primary" type="button" disabled hidden\s/.test(html) && html.indexOf('id="btn-slice-saveas"') < html.indexOf('id="btn-slice-send"') && html.indexOf('id="btn-slice-send"') < html.indexOf('id="slice-progress"') &&
    /* ...and Printers beside it (the owner, 2026-11-30: in the Print card, not floating over the plate), with the printer's state under them */
    /<button id="btn-slice-printers" class="btn btn-secondary" type="button" hidden\s/.test(html) && /<p id="slice-printer-line"[^>]* hidden /.test(html) &&
    html.indexOf('id="btn-slice-send"') < html.indexOf('id="btn-slice-printers"') && html.indexOf('id="btn-slice-printers"') < html.indexOf('id="slice-printer-line"') && html.indexOf('id="slice-printer-line"') < html.indexOf('id="slice-progress"') &&
    /prBtn\.hidden = !dsk/.test(read('app-print.js')) &&
    /sendBtn\.hidden = !dsk/.test(read('app-print.js')) && /d\.sendToPrinter\(f\.name, f\.bytes\)/.test(read('app-print.js')) && (read('app-print.js').match(/nsoDesktop/g) || []).length === 1);
  check('the Print card\'s markup closes what it opens (a stray </div></details> ends the left column early: the buttons under Print fall out of the bar)',
    (() => { const m = /<details class="vp-menu vp-shell-menu vp-col-menu" id="menu-supports">[\s\S]*?<\/details>\s*<!-- ADD/.exec(html);
      if (!m) return false;
      const c = m[0].replace(/<!--[\s\S]*?-->/g, '');
      return ['div', 'details', 'label', 'span', 'select', 'button', 'summary', 'p'].every(t => (c.match(new RegExp('<' + t + '[\\s>]', 'g')) || []).length === (c.match(new RegExp('</' + t + '>', 'g')) || []).length); })());
  const css = read('styles.css');
  check('while a build runs the supports card is locked (no clicks), all but its Cancel: the build and its slice can be stopped',
    /\.sup-card\.is-locked \{ pointer-events: none; \}/.test(css) && /\.sup-card\.is-locked #btn-sup-slice-cancel \{ pointer-events: auto;/.test(css));
  const tags = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script src="([^"?]+)(?:\?v=\w+)?"/g)].map(m => m[1]);
  const idx = f => tags.indexOf(f);
  check('the planner, the packager and app-print.js are loaded by the page, after the files they read at load and after G-scope',
    ['nso-cooling-profiles.js', 'nso-3mf.js', 'nso-3mf-read.js', 'nso_slicer.js', 'app-microscope.js'].every(f => idx(f) >= 0 && idx(f) < idx('nso-print-planner.js')) &&
      idx('nso-print-planner.js') < idx('nso-gcode3mf-write.js') && idx('nso-gcode3mf-write.js') < idx('app-print.js'), tags.filter(t => /print|3mf|gcode3/.test(t)).join(' '));
  check('every file the slice worker loads is one of the page\'s script tags (it finds them there), once', PRINT.ENGINE.every(f => tags.filter(t => t === f).length === 1), PRINT.ENGINE.join(', '));
  const gscopeFiles = fs.readdirSync(ROOT).filter(f => /^app-(microscope|gscope-.*)\.js$/.test(f));
  const touchers = gscopeFiles.filter(f => /nso-print-planner|nso-gcode3mf-write|NSOPrintPlanner|NSO_Gcode3mf|app-print/.test(read(f)));
  check('no G-scope file (' + gscopeFiles.join(', ') + ') loads or calls the planner or the packager', gscopeFiles.length >= 3 && touchers.length === 0, touchers.join(', '));
  /* ONE SLICE (the owner: "It needs to be one slice"): G-scope's Slice switch on the plate shows this card's slice - it reaches the card
     for that, and for nothing else */
  const cardUsers = gscopeFiles.filter(f => /NSO_Print\b/.test(read(f).replace(/\/\*[\s\S]*?\*\//g, '')));
  const gs = read('app-gscope-slice.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const cardCalls = [...new Set([...gs.matchAll(/\bP\.(\w+)/g)].map(m => m[1]))].sort();
  /* ...and G-scope's preview mode (e8552e9, the owner, 2026-12-18: "added the preview mode for ease of viewing after slice"): its Export
     button exports the card's slice while it is the plate's as it stands - is it fresh, export it - and nothing else */
  const ms = read('app-microscope.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const msFns = ms.split(/\n  function /).filter(c => /\bNSO_Print\b/.test(c));
  /* ...and G-scope's Layer edit (2026-12-19): the plate's layer edits, read and set, then the plate sliced again and opened - through
     leditCard(), the card or null */
  const msAll = ms.split(/\n  function /).filter(c => /\bNSO_Print\b|\bleditCard\(\)/.test(c));
  const msCalls = [...new Set(msAll.flatMap(c => [...c.matchAll(/\bP\.(\w+)/g)].map(m => m[1])))].sort();
  check('...only G-scope\'s Slice reaches this card, for the plate\'s one slice: is there one for the plate as it stands, make it, its report, open it; its preview\'s Export: is it fresh, export it; and Layer edit: the plate\'s edits, read and set, sliced again and opened; and Line edit (2026-12-20): the file edited by hand given back, and opened; and Stack edit (2026-12-26): a wave test\'s own settings, read',
    JSON.stringify(cardUsers) === '["app-gscope-slice.js","app-microscope.js"]' && JSON.stringify(cardCalls) === '["canSlice","fresh","previewInGscope","report","slice"]' &&
      msFns.every(c => /\bP = window\.NSO_Print && window\.NSO_Print\.card\b/.test(c)) && JSON.stringify(msCalls) === '["exportFile","fresh","layerEdits","previewInGscope","repackGcode","setEdited","setLayerEdits","slice","testOverride"]', JSON.stringify([cardUsers, cardCalls, msCalls]));
  const src = read('app-print.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  check('the card never reads or writes G-scope\'s Slice settings (ms-slice-*), and does not use toGcode()', !/ms-slice|toGcode\(/.test(src));
  check('...it calls only G-scope\'s plate reader, its file import (and the plate\'s slice opened as no import), and - for the Export card\'s rows of a slice it opened - the open document, the selection\'s object ids and a re-read of the rows',
    JSON.stringify([...new Set([...src.matchAll(/\bMS\.(\w+)/g)].map(m => m[1]))].sort()) === '["getDoc","openFile","openSlice","plateObjects","refreshExport","selectedObjectIds"]');

  console.log('\n' + (fail ? 'FAILED  ' + fail + ' of ' + (pass + fail) : 'PASSED  all ' + pass));
  process.exit(fail ? 1 : 0);
}

main().catch(err => { console.log('  FAIL  the check threw: ' + ((err && err.stack) || err)); process.exit(1); });
