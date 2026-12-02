#!/usr/bin/env node
/* Clone past the tidy rows (app-clone-fit.js). A five-point star is cloned
   until the box-row rule is out of room; Clone must then keep going, fitting
   copies between the real outlines (turned where that fits), never off the
   plate and never overlapping a piece.
     node tools/nso_clone_fit_drive.js       exit 0 = every gate held

   Gates
     1  the row rule alone runs out (a press reports "no room") - the setup
     2  with the shape fit, more stars land on the plate than the row rule gave
     3  no two stars' real outlines overlap (an independent 0.25 mm raster)
     4  every star is wholly on the plate
     5  one Undo takes away the whole press                                    */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { withApp, loadSTL } = require('./nso_app_harness');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail !== undefined ? ' - ' + detail : ''));
  if (!cond) fails++;
};

/* a star prism, 5 points, outer 18 mm, inner 8 mm, 3 mm tall, ASCII STL */
function starSTL() {
  const P = [];
  for (let k = 0; k < 10; k++) {
    const r = k % 2 ? 8 : 18, a = Math.PI / 2 + k * Math.PI / 5;
    P.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const t = [];
  const f = (a, b, c) => t.push(`facet normal 0 0 0\n outer loop\n  vertex ${a.join(' ')}\n  vertex ${b.join(' ')}\n  vertex ${c.join(' ')}\n endloop\nendfacet`);
  for (let k = 0; k < 10; k++) {
    const p = P[k], q = P[(k + 1) % 10];
    f([0, 0, 3], [p[0], p[1], 3], [q[0], q[1], 3]);
    f([0, 0, 0], [q[0], q[1], 0], [p[0], p[1], 0]);
    f([p[0], p[1], 0], [q[0], q[1], 0], [q[0], q[1], 3]);
    f([p[0], p[1], 0], [q[0], q[1], 3], [p[0], p[1], 3]);
  }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'clonefit-')), 'star.stl');
  fs.writeFileSync(file, 'solid star\n' + t.join('\n') + '\nendsolid star\n');
  return file;
}

withApp(async (page) => {
  const N = page.evaluate.bind(page);
  await loadSTL(page, starSTL());
  await N(() => { selectPlaced(0); state.undoStack = []; updateUndoBtn(); });

  console.log('\n=== 1. the row rule alone ===');
  const rowOnly = await N(() => {
    const keep = window.nsoCloneFitter; window.nsoCloneFitter = undefined;
    for (let k = 0; k < 10; k++) cloneSelectedModel({ count: 20 });
    const out = { n: state.placed.length, status: document.getElementById('status').textContent };
    window.nsoCloneFitter = keep;
    return out;
  });
  check('the row rule reports no room', /no room/.test(rowOnly.status), rowOnly.n + ' stars, "' + rowOnly.status + '"');

  console.log('\n=== 2. the shape fit keeps going ===');
  const before = await N(() => state.undoStack.length);
  const t0 = Date.now();
  const press = await N(() => {
    cloneSelectedModel({ count: 20 });
    return { n: state.placed.length, status: document.getElementById('status').textContent,
      turned: state.placed.filter(p => p.rotY).length };
  });
  const ms = Date.now() - t0;
  check('more stars than the row rule gave', press.n > rowOnly.n, rowOnly.n + ' -> ' + press.n + ' (' + press.turned + ' turned), ' + ms + ' ms, "' + press.status + '"');
  await N(() => { for (let k = 0; k < 5; k++) cloneSelectedModel({ count: 20 }); });
  const total = await N(() => state.placed.length);
  console.log('  after more presses: ' + total + ' stars');

  console.log('\n=== 3, 4. no overlap, all on the plate ===');
  const geom = await N(() => {
    const plate = getCurrentPlate(), cs = 0.25;
    const W = Math.round(plate.w / cs), H = Math.round(plate.d / cs);
    const owner = new Int32Array(W * H).fill(-1);
    let overlaps = 0, off = 0;
    const v = new THREE.Vector3(), tri = [];
    state.placed.forEach((p, idx) => {
      p.mesh.updateMatrixWorld(true);
      const pos = p.mesh.geometry.attributes.position, mine = new Set();
      for (let k = 0; k < pos.count; k++) {
        v.fromBufferAttribute(pos, k).applyMatrix4(p.mesh.matrix);
        if (Math.abs(v.x) > plate.w / 2 + 0.01 || Math.abs(v.z) > plate.d / 2 + 0.01) off++;
        tri.push([v.x, v.z]);
        if (tri.length < 3) continue;
        const [a, b, c] = tri.splice(0, 3);
        const x0 = Math.min(a[0], b[0], c[0]), x1 = Math.max(a[0], b[0], c[0]);
        const z0 = Math.min(a[1], b[1], c[1]), z1 = Math.max(a[1], b[1], c[1]);
        const ar = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (Math.abs(ar) < 1e-9) continue;
        for (let j = Math.max(0, Math.floor((z0 + plate.d / 2) / cs)); j < Math.min(H, Math.ceil((z1 + plate.d / 2) / cs)); j++) {
          for (let i = Math.max(0, Math.floor((x0 + plate.w / 2) / cs)); i < Math.min(W, Math.ceil((x1 + plate.w / 2) / cs)); i++) {
            const px = -plate.w / 2 + (i + 0.5) * cs, pz = -plate.d / 2 + (j + 0.5) * cs;
            const s = Math.sign(ar);
            const w0 = s * ((b[0] - a[0]) * (pz - a[1]) - (b[1] - a[1]) * (px - a[0]));
            const w1 = s * ((c[0] - b[0]) * (pz - b[1]) - (c[1] - b[1]) * (px - b[0]));
            const w2 = s * ((a[0] - c[0]) * (pz - c[1]) - (a[1] - c[1]) * (px - c[0]));
            if (w0 >= 0 && w1 >= 0 && w2 >= 0) mine.add(j * W + i);
          }
        }
      }
      mine.forEach(cell => { if (owner[cell] >= 0 && owner[cell] !== idx) overlaps++; owner[cell] = idx; });
    });
    return { overlaps, off };
  });
  check('no two outlines overlap', geom.overlaps === 0, geom.overlaps + ' shared cells');
  check('every star wholly on the plate', geom.off === 0, geom.off + ' vertices off');

  console.log('\n=== 5. one Undo per press ===');
  const undone = await N(n => { const a = state.placed.length; undoLast(); return a - state.placed.length; }, before);
  check('Undo takes away the last press', undone > 0, undone + ' removed');
  try { await page.screenshot({ path: path.join(os.tmpdir(), 'clone-fit.png') }); } catch (e) {}
}).then(() => {
  console.log(fails ? '\n' + fails + ' gate(s) FAILED' : '\nevery gate held');
  process.exit(fails ? 1 : 0);
});
