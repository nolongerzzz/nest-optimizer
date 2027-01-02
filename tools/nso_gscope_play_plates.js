/* The plates G-scope's Play checks slice, as Calibrate and the Print card make them (Node only; no browser). Each is a .gcode.3mf's bytes,
   kept in tools/gscope-play-out/ under a name that carries the hash of the slicer, the planner and the test cards, so a change to any of
   them slices again. `node tools/nso_gscope_play_plates.js` writes them all. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'tools', 'gscope-play-out');
const L = require('./print-planner/lib.js');
const PRINT = require(path.join(ROOT, 'app-print.js')), CAL = require(path.join(ROOT, 'app-calibrate.js'));

const CTX = { a1mini: { layerMm: 0.2, firstLayerMm: 0.2, bedMm: 180, wallMm: 0.42, printer: 'a1mini' }, p1s: { layerMm: 0.2, firstLayerMm: 0.2, bedMm: 256, wallMm: 0.42, printer: 'p1s' } };
const STAMP = crypto.createHash('sha256').update(['nso_slicer.js', 'nso-print-planner.js', 'app-print.js', 'app-calibrate.js', 'tools/nso_gscope_play_plates.js'].map((f) => fs.readFileSync(path.join(ROOT, f))).join('\n')).digest('hex').slice(0, 10);

async function slice(printer, plan, extra) {
  const pr = L.printer(printer === 'p1s' ? 'p1s-0.4' : 'a1mini-0.4'), tpl = printer === 'p1s' ? await L.p1sTemplate() : await L.a1Template();
  const pieces = plan.pieces.map((pc, k) => ({ name: pc.name, soup: new Float32Array(pc.soup).map((c, q) => c + (q % 3 === 0 ? pc.at[0] : q % 3 === 1 ? pc.at[1] : 0)), sourceId: 120 + k, printOver: pc.printOver }));
  const visit = PRINT.visitLayersOf ? PRINT.visitLayersOf(pieces) : 0;
  const r = await PRINT.build(PRINT.pieceObjects(pieces, pr.bed), { config: tpl, printer: pr }, Object.assign({ settings: Object.assign({}, PRINT.settingsFromConfig(tpl), plan.rows, plan.direct) }, visit ? { visitLayers: visit } : {}, extra));
  if (!r.ok) throw new Error('not sliced: ' + r.reason);
  return Buffer.from(r.bytes);
}

/* the test's own stairs; taller than the card lets them go (20 levels), from the same card's code with that one cap raised */
function tallCal() {
  const Module = require('module'), f = path.join(ROOT, 'app-calibrate.js'), m = new Module(f, module), src = fs.readFileSync(f, 'utf8'), cap = 'var STEP_MAX_LEVELS = 20;';
  if (!src.includes(cap)) throw new Error('app-calibrate.js no longer says ' + cap);
  m.filename = f; m.paths = module.paths; m._compile(src.replace(cap, 'var STEP_MAX_LEVELS = 30;'), f);
  return m.exports;
}
function stairs(printer, top) { const t = (top > 20 ? tallCal() : CAL).test('wavestep'), cx = CTX[printer]; const values = []; for (let v = 2; v <= top; v += 2) values.push(v); return t.plan(cx, Object.assign({}, t.params(cx), { values })); }
function waves(printer, over) { const t = CAL.test('waves'), cx = CTX[printer]; return t.plan(cx, Object.assign({}, t.params(cx), { reach: 30, width: 14, above: 8, build: 1, buildLayers: 36 }, over)); }
/* the cooling tiles: a tile at a time, 18 layers a visit */
function tiles(printer, gap) { const t = CAL.test('fan'), cx = CTX[printer]; return t.plan(cx, Object.assign({}, t.params(cx), { start: 0, step: 50, stop: 100 }, gap ? { gap } : {})); }

const PLATES = {
  'stairs20-a1mini': () => slice('a1mini', stairs('a1mini', 20)),
  'stairs24-a1mini': () => slice('a1mini', stairs('a1mini', 24)),
  'stairs20-p1s': () => slice('p1s', stairs('p1s', 20)),
  'phased-a1mini': () => slice('a1mini', waves('a1mini', { buildPhase: 18 })),
  'phased-p1s': () => slice('p1s', waves('p1s', { buildPhase: 10 })),
  'tiles-a1mini': () => slice('a1mini', tiles('a1mini'))
};
async function plate(name) {
  const f = path.join(OUT, name + '-' + STAMP + '.gcode.3mf');
  if (!fs.existsSync(f)) { fs.mkdirSync(OUT, { recursive: true }); const b = await PLATES[name](); fs.writeFileSync(f + '.part' + process.pid, b); fs.renameSync(f + '.part' + process.pid, f); }
  return f;
}
module.exports = { plate, PLATES };
if (require.main === module) (async () => { for (const n of process.argv[2] ? process.argv.slice(2) : Object.keys(PLATES)) { const t = Date.now(); console.log(await plate(n), Date.now() - t, 'ms'); } })().catch((e) => { console.error(e); process.exit(1); });
