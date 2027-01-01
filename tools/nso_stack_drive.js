/* Optimize's Stack in the real page (npm run stack:drive): built, sliced, undone, built again, locked pieces, the slice guard. */
const fs = require('fs'), path = require('path'), os = require('os');
const { withApp, loadSTL, statusOf } = require('./nso_app_harness.js');
const R3 = require('../nso-3mf-read.js');
let fails = 0;
const check = (n, ok, x) => { console.log((ok ? '  ok   ' : '  FAIL ') + n + (x != null ? ' - ' + x : '')); if (!ok) fails++; };
const shot = process.env.SHOT;
withApp(async (page, logs) => {
  const press = async () => {
    await page.evaluate(() => setStatus('-')); await page.click('#btn-optimize');
    await page.waitForFunction(() => !/^(-|Optimizing|Stacking)/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
    return statusOf(page);
  };
  const look = () => page.evaluate(() => {
    const v = new THREE.Vector3(); let lo = Infinity;
    return { n: state.placed.length, models: state.models.length,
      sep: state.models.filter(m => m.nsoStack && m.nsoStack.separator).length,
      z: [...new Set(state.placed.map(p => { lo = Infinity; p.mesh.updateMatrix(); const a = p.mesh.geometry.attributes.position; for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i).applyMatrix4(p.mesh.matrix); lo = Math.min(lo, v.y); } return (Math.round((lo - 0.2) * 100) / 100 + 0).toFixed(2); }))].sort((a, b) => a - b),
      xz: state.placed.map(p => [p.x.toFixed(2), p.z.toFixed(2)].join()) };
  });
  await loadSTL(page, path.join(__dirname, '../fixtures/box-20mm.stl'));
  await page.evaluate(() => { const s = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change')); };
    s('opt-effort', 'quick'); s('opt-fill', 'all'); s('opt-edge', 30); s('opt-stack', '2'); });
  await page.fill('#opt-gap', '20');
  let st = await press(), a = await look();
  const per = (a.n - 1) / 2;
  check('2 high: twice the pieces and one separator', /^Stacked 2 high/.test(st) && a.sep === 1 && Number.isInteger(per) && per > 1, st);
  check('tiers on 0, separator 20.20, tier 21.00', a.z.join() === '0.00,20.20,21.00', a.z.join());
  check('the separator is amber, the pieces are not', await page.evaluate(() => state.placed.every(p => (p.mesh.material.color.getHex() === 0xf59e0b) === /^separator/.test(p.name))));
  if (shot) await page.screenshot({ path: shot });
  await page.click('#btn-undo'); let u = await look();
  check('one Undo: the one piece back', u.n === 1 && u.models === 1, JSON.stringify([u.n, u.models]));
  await page.click('#btn-redo'); u = await look();
  check('Redo: the stack back', u.n === a.n && u.sep === 1);
  st = await press(); u = await look();
  check('Optimize again rebuilds it, never stacks the stack', u.n === a.n && u.sep === 1 && u.z.join() === a.z.join(), st);

  const sl = await page.evaluate(() => NSO_Print.card.sliceAndPreview().then(r => ({ ok: r.ok, reason: r.reason, b: NSO_Print.card.state().result ? Array.from(NSO_Print.card.state().result.bytes) : null })));
  check('the plate slices', sl.ok, sl.reason);
  if (sl.b) {
    const zip = R3.openZip(Uint8Array.from(sl.b)), g = new TextDecoder().decode(await zip.read(zip.names().find(n => /plate_1\.gcode$/.test(n))));
    let z = 0, f = '', x = 0, y = 0; const by = {}, len = {};
    g.split('\n').forEach(l => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z = +m[1]; else if ((m = /^; FEATURE: (.+)/.exec(l))) f = m[1].trim(); else if (/^G[0123] .*[XY]/.test(l)) {
      const X = (m = / X([-\d.]+)/.exec(l)) ? +m[1] : x, Y = (m = / Y([-\d.]+)/.exec(l)) ? +m[1] : y;
      if (/ E\.?\d/.test(l)) { (by[z] = by[z] || new Set()).add(f); const k = z + f; len[k] = (len[k] || 0) + Math.hypot(X - x, Y - y); }
      x = X; y = Y;
    } });
    const iz = Object.keys(by).map(Number).filter(q => q > 20.3 && q < 21.1).pop();
    check('the sheet under the tier is interface for every piece on it', len[iz + 'Support interface'] > 5 * (len[iz + 'Support'] || 0) && len[iz + 'Support interface'] > per * 400, iz + ': interface ' + Math.round(len[iz + 'Support interface']) + ' mm, support ' + Math.round(len[iz + 'Support'] || 0) + ' mm');
    const seam = Object.keys(by).map(Number).filter(q => q > 19.9 && q < 21.5).sort((p, q) => p - q);
    check('the G-code at the seam: top surface, air, support, interface, air, bridge', by[20] && by[20].has('Top surface') && seam.every(q => !(q > 20.001 && q < 20.35)) &&
      seam.some(q => q > 20.3 && q < 21.01 && by[q].has('Support interface')) && seam.every(q => !(q > 21.001 && q < 21.19)) && by[21.2] && by[21.2].has('Bridge'), seam.map(q => q + ':' + [...by[q]].join('/')).join(' | '));
  }
  await page.keyboard.press('Escape');
  const guard = await page.evaluate(() => { const m = state.models.find(x => x.nsoSupport && x.nsoSupport.stack); m.nsoSupport.layerMm = 0.28; return NSO_Print.card.sliceAndPreview().then(r => { m.nsoSupport.layerMm = 0.2; return r.reason; }); });
  check('sliced at another layer height than it was built for: refused, and says what to do', /Press Optimize/.test(guard), guard);

  // every piece locked: the arrangement is kept and stacked as it stands
  await page.evaluate(() => { if (NSO_MICROSCOPE.isOpen && NSO_MICROSCOPE.isOpen()) NSO_MICROSCOPE.close(); });
  await page.evaluate(() => { document.getElementById('opt-stack').value = 'off'; runOptimize(); });
  let one = await look();
  check('Stack off: one high again', one.sep === 0 && one.z.join() === '0.00', JSON.stringify([one.n, one.z]));
  const lk = await page.evaluate(() => { state.models.forEach(m => { m.posLock = true; }); return state.placed.every(p => nsoPosLockedPlaced(p)); });
  one = await look();
  await page.evaluate(() => { document.getElementById('opt-stack').value = '3'; return runOptimize(); });
  const held = await look();
  check('locked pieces do not move, and are stacked where they stand', lk && held.n === one.n * 3 + 2 && one.xz.every((q, i) => held.xz[i] === q), JSON.stringify([held.n, held.z]));
  check('no page errors', !logs.some(l => /error/i.test(l)), logs.filter(l => /error/i.test(l)).slice(0, 3).join(' ; '));
  console.log(fails ? fails + ' FAILED' : 'all gates held');
  process.exitCode = fails ? 1 : 0;
});
