/* End-to-end evidence for the Lathe, driven through the real app.
   node tools/nso_wire_lathe_test.js            exit 0 = every gate held
   node tools/nso_wire_lathe_test.js --shot     also writes tools/lathe-out/card.png

   The headless proofs are tools/nso_lathe_test.js. This file proves the card is on the bar,
   that opening it puts the selected round piece on the Lathe (and refuses one that is not
   round, by name), that pulls are unlimited and each one is its own Undo step, that the list's
   own buttons (park, duplicate, reorder, remove) and the shape / wall / keep buttons act, that a
   ball on the piece drags, that a double-click on the piece adds a pull, that Undo rewinds the
   Lathe with the piece, and that the piece remembers its pulls when the card is shut and opened. */

const path = require('path');
const fs = require('fs');
const { withApp } = require('./nso_app_harness');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const SHOT = process.argv.includes('--shot');

withApp(async (page, logs) => {
  const openLathe = open => page.evaluate(o => { const d = document.getElementById('menu-lathe'); d.open = o; d.dispatchEvent(new Event('toggle')); }, open);
  const readout = () => page.evaluate(() => document.getElementById('lathe-readout').textContent);
  const status = () => page.evaluate(() => document.getElementById('status').textContent);
  const undoN = () => page.evaluate(() => state.undoStack.length);
  const recipe = () => page.evaluate(() => NSO_latheUI.recipe());
  const slide = async (id, v) => page.evaluate(([i, x]) => {
    const e = document.getElementById(i); e.value = String(x);
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
  }, [id, v]);
  const settle = () => page.waitForTimeout(450);

  console.log('\n=== 1. the Lathe is a tool of its own; the Wheel lost Edit on wheel ===');
  check('Lathe is on the bar', await page.evaluate(() => { const d = document.getElementById('menu-lathe'); return !!d && /Lathe/.test(d.querySelector('summary').textContent) && d.classList.contains('vp-col-menu'); }));
  check('the Wheel has no Edit on wheel button any more', await page.evaluate(() => !document.getElementById('btn-wheel-load') && !/Edit on wheel/.test(document.querySelector('.vp-wheel').textContent)));
  check('the Lathe modules loaded', await page.evaluate(() => typeof NSO_latheBuild === 'function' && !!window.NSO_latheUI));

  console.log('\n=== 2. a round piece goes on the Lathe when the card opens ===');
  const vase = await page.evaluate(() => {
    const r = NSO_wheelNewRecipe({}); r.open = 0.85; r.tall = 2.5; r.ball.wall = 2.5;
    const d = NSO_wheelDrop(NSO_wheelRevolve(NSO_wheelBuild(r).piece));
    return { id: d.modelId, tris: d.model.rawTris.length };
  });
  await page.evaluate(id => selectPlaced(state.placed.findIndex(p => p.sourceId === id)), vase.id);
  const u0 = await undoN();
  await openLathe(true);
  await page.waitForFunction(() => /On the Lathe/.test(document.getElementById('lathe-readout').textContent), null, { timeout: 15000 });
  check('opening the card puts the selected vase on the Lathe, read from its mesh', /read from its mesh/.test(await status()), await status());
  check('...and nothing on the plate changed (no Undo step)', (await undoN()) === u0);
  check('the list says there are no pulls yet', await page.evaluate(() => /No pulls yet/.test(document.getElementById('lathe-list').textContent)));

  console.log('\n=== 3. unlimited pulls, each one Undo step ===');
  for (let i = 0; i < 7; i++) {
    await page.click('#btn-lathe-add');
    await slide('rng-lathe-z', 8 + i * 13);
    await slide('rng-lathe-wide', 5);
    await slide('rng-lathe-dr', i % 2 ? -1.2 : 1.5);
  }
  await settle();
  let r = await recipe();
  check('seven pulls in the recipe and seven rows in the list (more than the Wheel\'s four)',
    r.pulls.length === 7 && (await page.evaluate(() => document.querySelectorAll('#lathe-list .lathe-pull').length)) === 7, r.pulls.map(p => p.dr + '@' + p.z.toFixed(2)).join(' '));
  check('every pull is cutting', /7 pulls cutting/.test(await readout()), await readout());
  const u1 = await undoN();
  check('each Amount release was one Undo step (latheReplace)', u1 - u0 >= 7 && (await page.evaluate(() => state.undoStack[state.undoStack.length - 1].type)) === 'latheReplace', (u1 - u0) + ' steps');

  console.log('\n=== 4. the pull\'s own controls ===');
  await page.evaluate(() => NSO_latheUI.select(2));
  await page.click('#lathe-shape-row button[data-shape="bead"]'); await settle();
  await page.click('#lathe-wall-row button[data-wall="outside"]'); await settle();
  await slide('rng-lathe-flat', 4); await slide('rng-lathe-lean', 60); await settle();
  r = await recipe();
  check('Shape, Wall, Flat and Lean land on the selected pull', r.pulls[2].shape === 'bead' && r.pulls[2].wall === 'outside' && Math.abs(r.pulls[2].flat - 0.04) < 1e-9 && Math.abs(r.pulls[2].lean - 0.6) < 1e-9, JSON.stringify(r.pulls[2]));
  await page.fill('#inp-lathe-name', 'Collar'); await page.press('#inp-lathe-name', 'Enter'); await page.evaluate(() => document.getElementById('inp-lathe-name').dispatchEvent(new Event('change'))); await settle();
  check('a pull can be named, and the list shows it', (await recipe()).pulls[2].name === 'Collar' && await page.evaluate(() => /Collar/.test(document.getElementById('lathe-list').textContent)));

  await page.click('#lathe-list .lathe-pull[data-index="2"] [data-act="toggle"]'); await settle();
  check('the dot parks a pull: kept, cutting nothing', (await recipe()).pulls[2].on === false && /6 pulls cutting/.test(await readout()), await readout());
  await page.click('#lathe-list .lathe-pull[data-index="2"] [data-act="toggle"]'); await settle();
  await page.click('#lathe-list .lathe-pull[data-index="2"] [data-act="dup"]'); await settle();
  r = await recipe();
  check('⧉ duplicates it just below, with a new id', r.pulls.length === 8 && r.pulls[3].shape === 'bead' && r.pulls[3].id !== r.pulls[2].id && r.pulls[3].name === 'Collar copy');
  await page.click('#lathe-list .lathe-pull[data-index="3"] [data-act="up"]'); await settle();
  r = await recipe();
  check('↑ moves it earlier in the order', r.pulls[2].name === 'Collar copy' && r.pulls[3].name === 'Collar' && (await page.evaluate(() => NSO_latheUI.selected())) === 2);
  await page.click('#lathe-list .lathe-pull[data-index="2"] [data-act="del"]'); await settle();
  check('✕ removes it', (await recipe()).pulls.length === 7);
  await page.click('#lathe-keep-row button[data-keep="clay"]'); await settle();
  check('Keep clay is a whole-piece switch', (await recipe()).keep === 'clay');
  await page.click('#lathe-keep-row button[data-keep="height"]'); await settle();
  await slide('rng-lathe-trim', 1.5); await slide('rng-lathe-seg', 128); await settle();
  r = await recipe();
  check('Trim and Facets land on the recipe', r.trim === 1.5 && r.segments === 128);

  console.log('\n=== 5. a ball on the piece drags ===');
  await page.evaluate(() => NSO_latheUI.select(0));
  await page.waitForTimeout(400);
  const hs = await page.evaluate(() => NSO_latheUI.handles());
  check('every cutting pull wears a ball on the piece', hs.length >= 6, hs.length + ' balls');
  const h0 = hs.find(h => h.i === 0);
  const dr0 = (await recipe()).pulls[0].dr, uD = await undoN();
  if (h0) {
    await page.mouse.move(h0.x, h0.y); await page.mouse.down();
    for (let k = 1; k <= 6; k++) { await page.mouse.move(h0.x + 6 * k, h0.y); await page.waitForTimeout(40); }
    await page.mouse.up(); await settle();
  }
  const dr1 = (await recipe()).pulls[0].dr;
  check('dragging pull 1\'s ball out raises its Amount, as one Undo step', h0 && dr1 > dr0 + 0.2 && (await undoN()) === uD + 1, dr0 + ' -> ' + dr1);

  console.log('\n=== 6. Undo rewinds the Lathe with the piece ===');
  await page.click('#btn-undo'); await page.waitForTimeout(700);
  check('after Undo the recipe is back to before the drag', Math.abs((await recipe()).pulls[0].dr - dr0) < 1e-9, String((await recipe()).pulls[0].dr));

  console.log('\n=== 7. double-click the piece: a pull there ===');
  const n7 = (await recipe()).pulls.length;
  const c = await page.evaluate(id => {
    const e = state.placed.find(p => p.sourceId === id); const b = new THREE.Box3().setFromObject(e.mesh);
    const v = new THREE.Vector3((b.min.x + b.max.x) / 2, b.min.y + 0.3 * (b.max.y - b.min.y), (b.min.z + b.max.z) / 2).project(state.camera);
    const r = state.renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  }, vase.id);
  await page.mouse.dblclick(c.x, c.y); await settle();
  r = await recipe();
  check('a new pull, at about the height clicked', r.pulls.length === n7 + 1 && r.pulls.some(p => p.dr === 0 && p.z > 0.1 && p.z < 0.6), r.pulls.length + ' pulls');

  console.log('\n=== 8. the piece remembers its pulls ===');
  await openLathe(false); await page.waitForTimeout(500);
  check('shutting the card puts the balls away', await page.evaluate(() => !state.scene.getObjectByName('latheHandles')));
  await openLathe(true);
  await page.waitForFunction(() => /On the Lathe/.test(document.getElementById('lathe-readout').textContent), null, { timeout: 15000 });
  await page.waitForTimeout(400);
  check('opening it again brings every pull back', (await recipe()).pulls.length === r.pulls.length);

  if (SHOT) {
    await page.evaluate(() => NSO_latheUI.select(2));
    await page.waitForTimeout(500);
    const out = path.join(__dirname, 'lathe-out'); fs.mkdirSync(out, { recursive: true });
    await page.screenshot({ path: path.join(out, 'screen.png') });
    await page.locator('#lathe-body').screenshot({ path: path.join(out, 'card.png') });
  }

  console.log('\n=== 9. a piece that is not round is refused by name ===');
  const box = await page.evaluate(() => NSO_wheelDrop(NSO_Stock.boxSoup(40, 40, 30)).modelId);
  await page.waitForFunction(() => /cannot go on the Lathe/.test(document.getElementById('lathe-readout').textContent), null, { timeout: 15000 }).catch(() => {});
  check('a box: "cannot go on the Lathe - it is not round"', /cannot go on the Lathe - it is not round/.test(await readout()), await readout());
  check('...and the card has nothing to edit', await page.evaluate(() => document.getElementById('btn-lathe-add').disabled && !NSO_latheUI.session()));

  console.log('\n=== 10. nothing else broke ===');
  const errs = logs.filter(l => l.startsWith('[pageerror]'));
  check('no uncaught page errors', errs.length === 0, errs.join(' | '));
  console.log('\n' + (fails === 0 ? 'PASS' : fails + ' FAILED'));
  process.exit(fails === 0 ? 0 : 1);
}).catch(e => { console.error('HARNESS FAIL', e); process.exit(1); });
