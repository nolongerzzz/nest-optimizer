#!/usr/bin/env node
/*
 * print:calibrate-drive - the Print card's Calibrate section in the real page (app-calibrate.js, docs/CALIBRATION.md).
 *
 *   node tools/nso_calibrate_drive_check.mjs      (screenshots in tools/calibrate-out/)
 *
 * Print / Calibrate at the top of the card: Calibrate hides the print rows and keeps the printer and Slice. "The first layers fail" marks
 * the first layer flow print; its five tagged squares slice, the tag picked goes into First layer flow, and a second run centres on it; the
 * short tower replaces them on the plate,
 * slices with its bands and is read from a list; the filament picked in the panel is the card's; the record comes back with its spool; a
 * full test; Done testing; the mode is remembered. No page error.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { serveRoot, routeCdn, mkCheck, launchOpts, ROOT } from './cth-test/browser-lib.mjs';

const SHOTS = join(ROOT, 'tools', 'calibrate-out');
const check = mkCheck();

async function main() {
  await mkdir(SHOTS, { recursive: true });
  const served = await serveRoot();
  const browser = await chromium.launch(launchOpts());
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  routeCdn(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto(served.base + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
  await page.waitForFunction(() => !!window.NSO_Calibrate && !!window.NSO_Print && !!window.NSO_Print.card, null, { timeout: 30000 });
  await page.evaluate(() => { localStorage.removeItem('nso.calibration.v1'); localStorage.removeItem('nso.print.mode'); localStorage.removeItem('nso.calibration.nozzle'); localStorage.removeItem('nso.calibration.spool'); state.plate = 'a1mini'; const ps = document.getElementById('plate-select'); if (ps) { ps.value = 'a1mini'; ps.dispatchEvent(new Event('change', { bubbles: true })); } });
  await page.evaluate(() => { const m = document.getElementById('menu-supports'); m.open = true; m.dispatchEvent(new Event('toggle')); });
  await page.waitForFunction(() => window.NSO_Print.card.state().template, null, { timeout: 30000 });
  /* DIAL IN'S SECTIONS FOLDED (the owner, 2026-12-19: "keep all of the test tabs closed inside dial in by default"): open by hand, as a person
     does, before the tests in them are used */
  const secsOpen = () => page.evaluate(() => Array.from(document.querySelectorAll('#cal-group-quick details.cal-sec')).filter((d) => d.open).map((d) => d.id));
  const openSecs = () => page.evaluate(() => document.querySelectorAll('#cal-group-quick details.cal-sec').forEach((d) => { d.open = true; }));
  check('Dial in\'s test sections all folded at the start, the next test\'s too', await secsOpen(), []);
  await openSecs();
  const val = (id) => page.evaluate((i) => { const e = document.getElementById(i); return e ? (e.type === 'checkbox' ? e.checked : e.value) : null; }, id);
  const text = (id) => page.evaluate((i) => (document.getElementById(i) || {}).textContent || '', id);
  const shown = (id) => page.evaluate((i) => { const e = document.getElementById(i); return !!e && !!(e.offsetWidth || e.offsetHeight); }, id);
  const set = (id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = String(x); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
  /* the finalists: tick these values (and no others) on a test's chips */
  const tick = (id, values) => page.evaluate(([i, vs]) => {
    document.querySelectorAll('#cal-' + i + '-pick input').forEach((b) => { const on = vs.map(String).includes(b.value); if (b.checked !== on) { b.checked = on; b.dispatchEvent(new Event('change', { bubbles: true })); } });
  }, [id, values]);
  const chips = (id) => page.evaluate((i) => [...document.querySelectorAll('#cal-' + i + '-pick label')].map((l) => l.textContent.trim()), id);
  const btns = (id) => page.evaluate((i) => [!!document.getElementById('cal-' + i + '-narrow') || !!document.getElementById('cal-' + i + '-widen-up'), document.getElementById('cal-' + i + '-lock').disabled], id);
  /* Put on plate builds the model as one solid first (the boolean kernel): wait for it */
  const settle = () => page.waitForFunction(() => !window.NSO_Calibrate.card.busy(), null, { timeout: 60000 });
  const sliceNow = async () => {
    await page.click('#btn-sup-all');
    await page.waitForFunction(() => window.NSO_Print.card.state().busy, null, { timeout: 10000 }).catch(() => {});
    await page.waitForFunction(() => !window.NSO_Print.card.state().busy && window.NSO_Print.card.fresh(), null, { timeout: 180000 });
    return text('slice-readout');
  };

  console.log('-- the switch');
  check('the card opens on Print: the print rows shown, the panel hidden', [await shown('slice-set-filament'), await shown('cal-panel'), await shown('print-mode-cal')], [true, false, true]);
  await page.click('#print-mode-cal');
  check('Calibrate: the panel; the printer, its nozzle and Slice stay; the print rows and sections go',
    [await shown('cal-panel'), await shown('print-printer'), await shown('slice-set-nozzle'), await shown('btn-sup-all'), await shown('slice-readout'),
     await shown('slice-set-filament'), await shown('sup-on'), await shown('print-sec-printer'), await shown('sup-preset')], [true, true, true, true, true, false, false, false, false]);
  const nowOf = (ids) => page.evaluate((is) => is.map((i) => { const n = document.getElementById('cal-' + i + '-now'); return n && !n.hidden ? n.textContent : null; }), ids);
  check('every test that locks a setting says what the profile has now (the owner, 2026-12-20: "Apply this to all of the calibrate tests")',
        await nowOf(['qtemp', 'bed', 'qflow', 'clarity', 'pa', 'retract', 'wallout', 'fan', 'firstfan', 'fuzzy', 'waves', 'torture']),
        ['Profile now: nozzle 220 °C, first layer 220 °C.', 'Profile now: bed 65 °C on the Textured PEI Plate.', 'Profile now: flow ratio 0.98.', 'Profile now: flow ratio 0.98.',
         'Profile now: pressure advance K 0.02.', 'Profile now: retraction 0.8 mm.', 'Profile now: outer wall speed 200 mm/s.', 'Profile now: no fan cap - the filament\'s fan, up to 100 %.',
         'Profile now: first layers fan 0 % (the first layer).', null, null, null]);
  check('it says what it is for: the A1 mini, its 0.4 stainless nozzle, Bambu PLA Basic (Profile (PLA) is off the list)', await text('cal-for'), 'For A1 mini, 0.4 mm stainless, Bambu PLA Basic.');
  check('Dial in is open; What\'s wrong? and the notes are shut',
    await page.evaluate(() => ['quick', 'wrong', 'notes'].map((g) => document.getElementById('cal-group-' + g).open)), [true, false, false]);
  check('the filament is picked here too, the same choice as Print\'s', await page.evaluate(() => [...document.getElementById('cal-filament').options].map((o) => o.value)), ['cr-tpu', 'elegoo-petg', 'bambu-pla-basic', 'bambu-pla-glow', 'bambu-pla-matte', 'bambu-pla-silk', 'bambu-petg-basic', 'bambu-petg-matte', 'preset-tpu-siraya-tech-tpu-air-270c-65a', 'preset-tpu-siraya-tech-tpu-air-260c-70a', 'preset-tpu-siraya-tech-tpu-air-250c-75a', '__add']);
  await set('cal-nozzle-material', 'hardened');
  await set('cal-spool', 'PLA Glow');
  check('hardened steel and a glow spool: their notes', [/Hardened steel moves heat/.test(await text('cal-advice')), /glow and carbon fibre also wear/.test(await text('cal-advice'))], [true, true]);
  await page.locator('#supports-card').screenshot({ path: join(SHOTS, 'calibrate.png') });

  console.log('-- What\'s wrong? -> the first layer');
  await page.evaluate(() => { document.getElementById('cal-group-wrong').open = true; });
  await page.selectOption('#cal-symptom', 'firstlayer');
  check('"The first layers fail" marks First layer, then the short Temperature and Flow ratio', await page.evaluate(() => [...document.querySelectorAll('.cal-test.is-suggested')].map((e) => e.id)),
    ['cal-test-qtemp', 'cal-test-qflow', 'cal-test-first']);
  await page.click('#cal-first-put');
  await settle();
  check('First layer flow: ten tagged squares on the plate, named for their values', await page.evaluate(() => state.models.map((m) => m.name.replace(/.*\((\d+)\)$/, '$1'))),
    ['90', '95', '100', '105', '110', '115', '120', '125', '130', '135']);
  /* where they landed, in the slicer's frame: 90 - 110 the front row, 115 - 135 behind, none touching */
  const rowsAt = await page.evaluate(() => {
    const box = (p) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < p.soup.length; i += 3) { x0 = Math.min(x0, p.soup[i]); x1 = Math.max(x1, p.soup[i]); y0 = Math.min(y0, p.soup[i + 1]); y1 = Math.max(y1, p.soup[i + 1]); } return { x0, x1, y0, y1, v: +p.name.replace(/.*\((\d+)\)$/, '$1') }; };
    const B = window.NSO_Print.card.readPieces().map(box);
    const overlap = B.some((a, i) => B.some((b, j) => j > i && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1));
    const front = B.filter((b) => b.v <= 110), back = B.filter((b) => b.v > 110);
    return { overlap, frontInFront: Math.max(...front.map((b) => b.y1)) < Math.min(...back.map((b) => b.y0)), onPlate: B.every((b) => Math.abs(b.x0) < 90 && Math.abs(b.x1) < 90 && Math.abs(b.y0) < 90 && Math.abs(b.y1) < 90) };
  });
  check('...two rows, 90 - 110 in front, none touching, all on the plate', rowsAt, { overlap: false, frontInFront: true, onPlate: true });
  await page.screenshot({ path: join(SHOTS, 'first-layer-plate.png') });
  /* the tag as it goes to the slicer: in front of its square (-y, the printer's front) and reading left to right from there - "90" cut through
     the tab as a dot matrix (the owner, 2026-12-04: no tab built up past the test's one layer): the 9's full middle row on the left, a gap,
     the 0's two side pixels on the right - 1 where a hole is */
  const tagRead = await page.evaluate(() => {
    const p = window.NSO_Print.card.readPieces().find((x) => /\(90\)$/.test(x.name)), s = p.soup;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < s.length; i += 3) { x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]); }
    const onTop = (x, y) => {
      for (let t = 0; t < s.length; t += 9) {
        const ax = s[t], ayy = s[t + 1], bx = s[t + 3], by = s[t + 4], cx = s[t + 6], cy = s[t + 7];
        const d = (by - cy) * (ax - cx) + (cx - bx) * (ayy - cy);
        if (Math.abs(d) < 1e-12) continue;
        const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, l2 = ((cy - ayy) * (x - cx) + (ax - cx) * (y - cy)) / d;
        if (l1 >= -1e-6 && l2 >= -1e-6 && 1 - l1 - l2 >= -1e-6) return true;
      }
      return false;
    };
    const cx = (x0 + x1) / 2, tabMid = y0 + 4.5, D = window.NSO_Calibrate.DOTS;
    const row = []; for (let c = 0; c < 7; c++) row.push(onTop(cx - 3.5 * D.px + (c + 0.5) * D.px, tabMid) ? 0 : 1);
    return { front: tabMid < (y0 + y1) / 2, middleRow: row.join('') };
  });
  check('the tag goes to the printer in front of its square and reads left to right ("90")', tagRead, { front: true, middleRow: '1110101' });
  const above = await page.evaluate(() => { const y = (id) => document.getElementById(id).getBoundingClientRect().top; return [y('print-printer') < y('cal-filament'), y('cal-filament') < y('btn-sup-all')]; });
  check('in Calibrate the printer is above the panel, the slice rows under it', above, [true, true]);
  await page.click('#cal-first-slice');
  await page.waitForFunction(() => /^Sliced: /.test(document.getElementById('cal-status').textContent), null, { timeout: 180000 });
  const ro = await text('slice-readout');
  check('the test\'s own Slice: one first layer, tags and all, the flow squares, and it says so in the panel', [/^1 layers? /.test(ro), /flow squares 9/.test(ro), (await text('cal-status')).indexOf(ro) > 0], [true, true, true]);
  console.log('   ' + ro);
  check('the finalists to tick: every square, as tagged', await chips('first'), ['90 %', '95 %', '100 %', '105 %', '110 %', '115 %', '120 %', '125 %', '130 %', '135 %']);
  check('nothing ticked: no Lock - and no Narrow down or Widen button on the test (the owner, 2026-12-30)', await btns('first'), [false, true]);
  await tick('first', [110, 115, 120]);
  check('110, 115, 120 ticked: still no Lock, and it says how to look closer', [await btns('first'), await text('cal-first-next')],
    [[false, true], 'Tick one alone to lock it. For a closer look between two, put a new plate on with them as Start and Stop and a smaller Step.']);
  await set('cal-first-start', 110); await set('cal-first-step', 2); await set('cal-first-stop', 120);
  await page.click('#cal-first-put');
  await settle();
  check('a closer plate is typed: 110 to 120 by 2 on the plate, the old squares off', await page.evaluate(() => state.models.map((m) => m.name.replace(/.*\((\d+)\)$/, '$1'))), ['110', '112', '114', '116', '118', '120']);
  check('...its squares to tick are those six', [await chips('first'), /^On the plate: 110 %/.test(await text('cal-first-round'))], [['110 %', '112 %', '114 %', '116 %', '118 %', '120 %'], true]);
  /* the round is kept with the combination: a reload in the middle of a print still reads the plate that was printed */
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
  await page.waitForFunction(() => !!window.NSO_Calibrate && !!window.NSO_Calibrate.card && window.NSO_Print.card, null, { timeout: 30000 });
  await page.evaluate(() => { state.plate = 'a1mini'; const m = document.getElementById('menu-supports'); m.open = true; m.dispatchEvent(new Event('toggle')); });
  check('...a reload with a test on the plate: the sections still folded', await secsOpen(), []);
  await openSecs();
  await page.waitForFunction(() => window.NSO_Print.card.state().template, null, { timeout: 30000 });
  await page.evaluate(() => window.NSO_Calibrate.card.render());
  check('after a reload: still its six to tick (Calibrate open, as it was left)', [await page.evaluate(() => window.NSO_Calibrate.card.mode()), await chips('first'), /^On the plate: 110 %/.test(await text('cal-first-round'))],
    ['cal', ['110 %', '112 %', '114 %', '116 %', '118 %', '120 %'], true]);
  await tick('first', [116]);
  check('one ticked: Lock, and nothing more to say', [await btns('first'), await text('cal-first-next')], [[false, false], '']);
  await page.click('#cal-first-lock');
  check('Lock 116: the First layer flow row holds 116, the test locked, the plate\'s line cleared', [await val('slice-set-first-flow'), await text('cal-first-done'), await page.evaluate(() => document.getElementById('cal-test-first').classList.contains('is-done')), await text('cal-first-round')],
    ['116', 'Locked: first layer flow 116 % on the Textured PEI Plate', true, '']);
  /* the owner's order of locks (2026-12-10): bed, the temperature cluster, first layer flow, first layers fan, flow ratio, cooling, max flow,
     top surface, pressure advance, retraction, waves */
  check('...the dial-in moves on: 1 of 10, the card\'s first test next (the bed optional, no step - the owner, 2026-12-30)', [await text('cal-verified'), await page.evaluate(() => document.getElementById('cal-test-qtemp').classList.contains('is-next'))], ['Dial-in: 1 of 10 locked. Next: Nozzle temperature.', true]);

  console.log('-- the short temperature tower');
  check('the quick temperature test\'s defaults: the cluster, from PLA Basic\'s own 220 (225 on the hardened nozzle set above) up to 250 (10 past its stated top), 5 apart',
    [await val('cal-qtemp-shape'), await val('cal-qtemp-start'), await val('cal-qtemp-step'), await val('cal-qtemp-stop')], ['cluster', '225', '5', '250']);
  await set('cal-qtemp-shape', 'tower'); await set('cal-qtemp-start', 230); await set('cal-qtemp-step', 5); await set('cal-qtemp-stop', 220);
  await page.click('#cal-qtemp-put');
  await settle();
  check('the first layer squares come off, the tower goes on', await page.evaluate(() => state.models.map((m) => m.name)), ['Temperature tower 230-220']);
  check('...the rows set (230, -5 a 5 mm band), supports off, and the locked first layer flow carried into it', [await val('slice-set-nozzle-temp'), await val('slice-set-temp-step'), await val('slice-set-temp-band'), await val('sup-on'), await val('slice-set-first-flow')], ['230', '-5', '5', false, '116']);
  const ro2 = await sliceNow();
  check('Slice: 15 mm, its three temperatures, first layer flow 116 %', /75 layers/.test(ro2) && /230, 225, 220/.test(ro2) && /first layer flow 116 %/.test(ro2), true);
  console.log('   ' + ro2);
  /* the owner, 2026-12-05: the test's steps marked on G-scope's slider in words, and in the file as Studio's marks */
  const xmlT = await page.evaluate(() => { const z = window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes()); return z.has('Metadata/custom_gcode_per_layer.xml') ? z.read('Metadata/custom_gcode_per_layer.xml').then((d) => new TextDecoder().decode(d)) : null; });
  check('the sliced file carries the steps as Studio\'s marks (custom_gcode_per_layer.xml): 230 at 0.4, 225 at 5.2, 220 at 10.2 mm',
    xmlT && [...xmlT.matchAll(/top_z="([\d.]+)"[^>]*extra="M104 S(\d+)/g)].map((m) => m[1] + ':' + m[2]).join(' '), '0.4:230 5.2:225 10.2:220');
  await page.evaluate(() => window.NSO_Print.card.previewInGscope());
  await page.waitForFunction(() => document.querySelectorAll('#ms-zr-events .ms-zr-event').length > 0, null, { timeout: 60000 }).catch(() => {});
  check('...and Preview shows them on G-scope\'s slider: a flag at each, its value on it, the note in words',
    await page.evaluate(() => [...document.querySelectorAll('#ms-zr-events .ms-zr-event')].map((b) => b.textContent + ' ' + /Nozzle to \d+ \u00b0C \(temperature test band\)/.test(b.title))),
    ['230\u00b0 true', '225\u00b0 true', '220\u00b0 true']);
  await page.screenshot({ path: join(SHOTS, 'gscope-steps.png') });
  await page.evaluate(() => { const c = document.getElementById('ms-close') || document.querySelector('[data-ms-close]'); if (c) c.click(); const m = document.getElementById('menu-supports'); if (!m.open) { m.open = true; m.dispatchEvent(new Event('toggle')); } });
  check('its bands to tick', await chips('qtemp'), ['230 \u00b0C', '225 \u00b0C', '220 \u00b0C']);
  check('nothing ticked: nothing offered, no Widen button', [await text('cal-qtemp-next'), await btns('qtemp')], ['', [false, true]]);
  await tick('qtemp', [230, 225, 220]);
  check('every band ticked: no "lock the middle" - one alone locks', await text('cal-qtemp-next'), 'Tick one alone to lock it. For a closer look between two, put a new plate on with them as Start and Stop and a smaller Step.');
  await tick('qtemp', [225]);
  await page.click('#cal-qtemp-lock');
  check('Lock 225: in the rows (the first layer with it), the steps off', [await val('slice-set-nozzle-temp'), await val('slice-set-temp-step'), await val('slice-set-first-temp')], ['225', '0', '225']);
  check('the record', await text('cal-record'), 'Dialed in: 225 \u00b0C, first layer flow 116 % on the Textured PEI Plate.');
  await page.click('#cal-qtemp-unlock');
  check('Unlock: the value stays, the test is open again, 1 of 10', [await val('slice-set-nozzle-temp'), await text('cal-verified')], ['225', 'Dial-in: 1 of 10 locked. Next: Nozzle temperature.']);
  await tick('qtemp', [225]);
  await page.click('#cal-qtemp-lock');

  console.log('-- another filament and back');
  await page.selectOption('#cal-filament', 'elegoo-petg');
  await page.waitForTimeout(100);
  check('PETG from the panel: the Print side follows, its own rows, nothing dialed in', [await val('slice-set-filament'), await val('slice-set-nozzle-temp'), /Nothing dialed in/.test(await text('cal-record'))], ['elegoo-petg', '245', true]);
  check('...PETG\'s fan swing in the notes', /40 % on layers that take more than 30 s, rising to 90 %/.test(await text('cal-advice')), true);
  await page.selectOption('#cal-filament', 'bambu-pla-basic');
  await page.waitForTimeout(100);
  await set('cal-spool', 'PLA Glow');
  check('back to PLA Glow: the record fills the rows again', [await val('slice-set-nozzle-temp'), await val('slice-set-first-flow')], ['225', '116']);

  console.log('-- Bambu PLA Glow');
  await page.selectOption('#cal-filament', 'bambu-pla-glow');
  await page.waitForTimeout(100);
  check('Bambu PLA Glow from the panel: its own rows (220 C, 18 mm\u00b3/s)', [await val('slice-set-filament'), await val('slice-set-nozzle-temp'), await val('slice-set-max-flow')], ['bambu-pla-glow', '220', '18']);
  await set('cal-nozzle-material', 'stainless');
  check('...on a nozzle set as stainless, the Print side says it asks for hardened steel', /asks for a hardened steel nozzle/.test(await text('slice-filament-note')), true);
  await set('cal-nozzle-material', 'hardened');
  check('...set hardened: the line goes', /asks for a hardened steel nozzle/.test(await text('slice-filament-note')), false);
  check('...and the slice settings carry it', await page.evaluate(() => window.NSO_Print.card.settings().nozzleMat), 'hardened');
  await page.selectOption('#cal-filament', 'bambu-pla-basic');
  await page.waitForTimeout(100);
  await set('cal-spool', 'PLA Glow');

  console.log('-- the flow ratio test, and Done testing');
  await page.evaluate(() => { document.getElementById('cal-sec-flow').open = true; });
  check('the one flow ratio test (the owner, 2026-12-30: no full version): no full test on the page, its Start and Stop the ratio itself in per cent', [await page.evaluate(() => !!document.getElementById('cal-test-flow')), await val('cal-qflow-start'), await val('cal-qflow-step'), await val('cal-qflow-stop')], [false, '90', '5', '110']);
  await set('cal-qflow-start', 88); await set('cal-qflow-stop', 98);          /* Start 88, Step 5, Stop 98: three squares */
  await page.click('#cal-qflow-put');
  await settle();
  check('the flow squares, tagged with their ratios, the tower off', await page.evaluate(() => state.models.map((m) => m.name)), ['Flow ratio test -10.2 % (0.88)', 'Flow ratio test -5.1 % (0.93)', 'Flow ratio test 0 % (0.98)']);
  await tick('qflow', [0.93]);
  await page.click('#cal-qflow-lock');
  check('Lock 0.93: the flow ratio row is 0.93, as the tag said - and it is the dial-in\'s flow ratio too', [await val('slice-set-flow-ratio'), await text('cal-verified')],
    ['0.93', 'Dial-in: 3 of 10 locked. Next: Cooling: first layers.']);
  await page.evaluate(() => { document.getElementById('cal-sec-temp').open = true; });
  check('one cooling test for the whole part, tiles (the owner, 2026-12-30): no quick test, no Shape; PLA 40 to 100 by 20, 5 sparse / 3 solid / 3 times, 30 mm apart',
    [await page.evaluate(() => !!document.getElementById('cal-test-qfan') || !!document.getElementById('cal-fan-shape')), ...(await Promise.all(['start', 'step', 'stop', 'sparse', 'solid', 'repeats', 'gap'].map((k) => val('cal-fan-' + k))))], [false, '40', '20', '100', '5', '3', '3', '30']);
  await set('cal-fan-step', 30);          /* 40, 70, 100 */
  await page.click('#cal-fan-put');
  await settle();
  /* the owner's white patches (2026-12-02): the box and its labels are one solid now - the app's own mesh checker passes it, and nothing
     under the labels hangs */
  const boxCheck = await page.evaluate(() => {
    const p = window.NSO_Print.card.readPieces().find((x) => /^Cooling tile 70/.test(x.name));
    const d = window.NSO_Defects ? window.NSO_Defects.locate(new Float32Array(p.soup), {}) : null;
    let hang = 0, z0 = Infinity; const s = p.soup;
    for (let i = 2; i < s.length; i += 3) z0 = Math.min(z0, s[i]);
    for (let t = 0; t < s.length; t += 9) {
      const a = [s[t + 3] - s[t], s[t + 4] - s[t + 1], s[t + 5] - s[t + 2]], b = [s[t + 6] - s[t], s[t + 7] - s[t + 1], s[t + 8] - s[t + 2]];
      const nz = a[0] * b[1] - a[1] * b[0], L = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], nz);
      if (L > 0 && nz / L < -Math.cos(Math.PI / 6) && Math.min(s[t + 2], s[t + 5], s[t + 8]) > z0 + 0.05) hang++;
    }
    return { verdict: d ? d.verdict : 'no checker', components: d ? d.components : null, hanging: hang };
  });
  check('a cooling tile on the plate (three: 40, 70, 100 %): one solid, the app\'s mesh checker passes it, nothing under its tag hangs', boxCheck, { verdict: 'PASS', components: 1, hanging: 0 });
  await tick('fan', [70]);
  await page.click('#cal-fan-lock');
  check('Cooling locked at 70 %: 4 of 10, the first layers fan still next', await text('cal-verified'), 'Dial-in: 4 of 10 locked. Next: Cooling: first layers.');
  console.log('   ' + await text('cal-verified'));
  /* the owner, 2026-12-04: the winner's box stays ticked, for reading down the card */
  check('the locked winner stays ticked: 70 % fixed and marked, nothing else ticked, Lock not counting it',
    await page.evaluate(() => { const ch = [...document.querySelectorAll('#cal-fan-pick label')]; const w = ch.filter((l) => l.classList.contains('is-winner'));
      return [w.length, w[0] && w[0].textContent.trim(), w[0] && w[0].querySelector('input').checked, w[0] && w[0].querySelector('input').disabled,
        ch.filter((l) => !l.classList.contains('is-winner') && l.querySelector('input').checked).length, document.getElementById('cal-fan-lock').disabled, !document.getElementById('cal-fan-narrow')]; }),
    [1, '70 % fan', true, true, 0, true, true]);
  check('Top surface: its Start / Step / Stop in per cent of the flow ratio', [await val('cal-qtop-start'), await val('cal-qtop-step'), await val('cal-qtop-stop')], ['95', '5', '110']);
  await page.click('#cal-qtop-put');
  await settle();
  check('Top surface on the plate: four squares, their tops at 0.95 ... 1.10', await page.evaluate(() => state.models.map((m) => m.name.replace(/.*\((.*)\)$/, '$1'))), ['0.95', '1.00', '1.05', '1.10']);
  await tick('qtop', [1.05]);
  await page.click('#cal-qtop-lock');
  check('...locked 1.05: the Top surface flow row holds it, 5 of 10', [await val('slice-set-top-flow'), await text('cal-verified')], ['1.05', 'Dial-in: 5 of 10 locked. Next: Cooling: first layers.']);
  /* every one of the ten locked: a verified default, its values in words, in the card's order */
  await page.evaluate(() => { const c = window.NSO_Calibrate.card, ctx = c.context(), rec = c.store.get(ctx), lk = Object.assign({}, rec.locked);
    window.NSO_Calibrate.DIAL.forEach((d) => { if (!lk[d.cat]) lk[d.cat] = { value: 1, words: d.cat + ' set', test: d.test }; }); c.store.put(ctx, { locked: lk }); c.render(); });
  check('...all ten locked: a verified default, every value in words, in order', /^Verified default( \(\d{4}-\d\d-\d\d\))?: nozzle 225 \u00b0C, first layer 225 \u00b0C, firstfan set, fan at most 70 %, flow ratio 0.93, first layer flow 116 % on the Textured PEI Plate, top surface flow 1.05, maxflow set, pa set, retract set, waves set\. /.test(await text('cal-verified')), true);
  console.log('   ' + await text('cal-verified'));
  await set('slice-set-fan-test', '0, 20, 5');
  await page.click('#cal-done');
  check('Done testing: the test rows off', [await val('slice-set-fan-test'), await val('slice-set-flow-test'), await val('slice-set-pa-test'), await val('slice-set-temp-step')], ['', '', '', '0']);
  check('the record is in localStorage under its combination', await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('nso.calibration.v1') || '{}')).sort()),
    ['a1mini|0.4|hardened|bambu-pla-basic|pla glow']);
  await page.locator('#supports-card').screenshot({ path: join(SHOTS, 'calibrate-done.png') });
  await page.click('#print-mode-print');
  check('back to Print: the print rows, the panel hidden', [await shown('slice-set-filament'), await shown('cal-panel')], [true, false]);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!window.NSO_Calibrate && !!window.NSO_Calibrate.card, null, { timeout: 30000 });
  await openSecs();
  check('the mode is remembered (Print)', await page.evaluate(() => window.NSO_Calibrate.card.mode()), 'print');

  console.log('-- the Print side picks a filament: its dialed-in rows, under the spool saved for it');
  /* the owner's stars (2026-12-02): Bambu PLA Glow picked on the Print side sliced at Bambu's own 220 C, 0.98, 100 % - the record was looked
     up under the spool box's value, still the filament picked before */
  await page.evaluate(() => {
    const all = JSON.parse(localStorage.getItem('nso.calibration.v1') || '{}');
    all['a1mini|0.4|hardened|bambu-pla-glow|pla glow'] = { nozzleTemp: 225, flowRatio: 0.96, firstFlow: 110, topFlow: 1.05 };
    localStorage.setItem('nso.calibration.v1', JSON.stringify(all));
    const sp = JSON.parse(localStorage.getItem('nso.calibration.spool') || '{}'); sp['bambu-pla-glow'] = 'PLA Glow'; localStorage.setItem('nso.calibration.spool', JSON.stringify(sp));
  });
  const pick = (v) => page.evaluate((x) => { const e = document.getElementById('slice-set-filament'); e.value = x; e.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  await pick('bambu-pla-basic'); await page.waitForTimeout(100);
  await pick('bambu-pla-glow'); await page.waitForTimeout(150);
  check('Bambu PLA Glow picked on the Print side: 225 C, flow ratio 0.96, first layer 110 %, top surface 1.05 - and the settings sliced with',
    await page.evaluate(() => { const s = window.NSO_Print.card.settings(); return [s.nozzleTemp, s.flowRatio, s.firstFlow, s.topFlow]; }), [225, 0.96, 110, 1.05]);

  console.log('-- Saved on this browser: every record, and Bring here');
  /* the owner's locks (2026-12-02: "None of the calibration locks held it seems") sat under another combination, out of sight */
  await page.evaluate(() => {
    localStorage.setItem('nso.calibration.v1', JSON.stringify({
      'a1mini|0.4|hardened|bambu-pla-glow|pla glow': { progress: { first: { round: 3, params: { values: [110, 111, 112] } } } },
      'a1mini|0.4|hardened|bambu-pla-glow|': { firstFlow: 110, nozzleTemp: 225, firstTemp: 225, flowRatio: 0.96, fanMax: 100,
        locked: { first: { value: 110, test: 'first' }, temp: { value: 225, test: 'qtemp' }, flow: { value: 0.96, test: 'qflow' }, fan: { value: 100, test: 'qfan' } }, verified: '2026-12-02T09:00:00Z' }
    }));
  });
  await page.evaluate(() => { const m = document.getElementById('menu-supports'); if (!m.open) { m.open = true; m.dispatchEvent(new Event('toggle')); } window.NSO_Calibrate.card.mode('cal'); });
  await page.evaluate(() => { const e = document.getElementById('slice-set-filament'); e.value = 'bambu-pla-glow'; e.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(150);
  await page.evaluate(() => { document.getElementById('cal-group-saved').open = true; window.NSO_Calibrate.card.render(); });
  check('the list names both, the one the panel is on first as "This one", the other with Bring here',
    await page.evaluate(() => [document.getElementById('cal-saved-head').textContent, [...document.querySelectorAll('#cal-saved-list .cal-saved-row')].map(r => [/^This one/.test(r.textContent), !!r.querySelector('button')])]),
    ['Saved on this browser (2)', [[false, true], [true, false]]]);
  await page.evaluate(() => { window.confirm = () => true; document.querySelector('#cal-saved-list .cal-saved-bring').click(); });
  await page.waitForTimeout(150);
  check('Bring here: the four locks come over (4 of the 11: not verified now), the round the lock settled is gone, the rows hold the values',
    await page.evaluate(() => { const r = window.NSO_Calibrate.card.store.get(window.NSO_Calibrate.card.context()); const s = window.NSO_Print.card.settings();
      return [Object.keys(r.locked).sort().join(','), !!r.verified, Object.keys(r.progress).length, s.nozzleTemp, s.flowRatio, s.firstFlow]; }),
    ['fan,first,flow,temp', false, 0, 225, 0.96, 110]);
  check('...and the panel says it is dialed in', /^Dialed in: 225 °C/.test(await text('cal-record')), true);

  console.log('-- the plate\'s 3MF export carries the profile (the owner, 2026-12-07: a project for another slicer)');
  const filWas = await val('slice-set-filament');
  await page.evaluate(() => { if (!state.placed.length) addModelFromZUpGeometry('cube', new THREE.BoxGeometry(10, 2, 10).toNonIndexed()); });
  await page.evaluate(() => { const set = (id, v) => { const e = document.getElementById(id); e.value = String(v); e.dispatchEvent(new Event('change', { bubbles: true })); };
    set('slice-set-filament', 'bambu-petg-basic'); set('slice-set-flow-ratio', '0.93'); set('slice-set-pa', '0.025'); set('slice-set-nozzle-temp', '250'); });
  await page.waitForTimeout(150);
  const proj = await page.evaluate(() => new Promise((go) => {
    const keep = window.downloadBlob;
    setTimeout(() => { window.downloadBlob = keep; go({ timeout: (document.getElementById('status') || {}).textContent }); }, 30000);
    window.downloadBlob = (blob) => { window.downloadBlob = keep; blob.arrayBuffer().then((b) => window.NSO3MFRead.openZip(new Uint8Array(b)).read('Metadata/project_settings.config')).then((d) => go(JSON.parse(new TextDecoder().decode(d)))); };
    Promise.resolve(window.export3MF()).catch((e) => go({ threw: e.message }));
  }));
  if (proj.timeout != null || proj.threw) console.log('   export: ' + JSON.stringify(proj));
  /* ...and the one-piece export ("Download selected 3MF": the owner's export for the Unlayered slicer came out as Bambu PLA Basic's defaults) */
  const one = await page.evaluate(() => new Promise((go) => {
    const keep = window.downloadBlob; state.editId = state.models[state.models.length - 1].id;
    setTimeout(() => { window.downloadBlob = keep; go({ timeout: (document.getElementById('status') || {}).textContent }); }, 30000);
    window.downloadBlob = (blob) => { window.downloadBlob = keep; blob.arrayBuffer().then((b) => window.NSO3MFRead.openZip(new Uint8Array(b)).read('Metadata/project_settings.config')).then((d) => go(JSON.parse(new TextDecoder().decode(d)))); };
    Promise.resolve(window.exportActiveModel3MF()).catch((e) => go({ threw: e.message }));
  }));
  check('...and the one-piece export the same', [one.filament_settings_id, one.filament_flow_ratio, one.pressure_advance], [['Bambu PETG Basic @BBL A1M 0.4 nozzle'], ['0.93'], ['0.025']]);
  await page.evaluate((f) => { const set = (id, v) => { const e = document.getElementById(id); e.value = String(v); e.dispatchEvent(new Event('change', { bubbles: true })); };
    set('slice-set-filament', f); set('slice-set-pa', ''); }, filWas);
  await page.waitForTimeout(150);
  check('the project names Bambu PETG Basic in one slot, with the card\'s flow ratio 0.93, 250 C and pressure advance 0.025 (on)',
    [proj.filament_settings_id, proj.filament_flow_ratio, proj.nozzle_temperature, proj.enable_pressure_advance, proj.pressure_advance],
    [['Bambu PETG Basic @BBL A1M 0.4 nozzle'], ['0.93'], ['250'], ['1'], ['0.025']]);

  console.log('-- calibration that travels: Export, Import, and the print file carrying its own');
  const exported = await page.evaluate(() => window.NSO_Calibrate.card.exportCal());
  check('Export: one file with every combination (the two above)', exported ? Object.keys(JSON.parse(exported).records).length : 0, 2);
  const taken = await page.evaluate((t) => { localStorage.removeItem('nso.calibration.v1'); return window.NSO_Calibrate.card.takeFile(JSON.parse(t), 'nso-calibration.json'); }, exported);
  check('Import into an emptied browser: both come back, the locks with them', [taken && taken.added, await page.evaluate(() => Object.keys(window.NSO_Calibrate.card.store.get(window.NSO_Calibrate.card.context()).locked).length)], [2, 4]);
  /* a slice made now carries the combination's record in Metadata/nso_calibration.json */
  await page.evaluate(() => { clearPlaced && clearPlaced(); const g = new THREE.BoxGeometry(10, 2, 10).toNonIndexed(); addModelFromZUpGeometry('cube', g); });
  await sliceNow();
  const part = await page.evaluate(() => { const b = window.NSO_Print.card.fileBytes(); const z = window.NSO3MFRead.openZip(b); return z.has('Metadata/nso_calibration.json') ? z.read('Metadata/nso_calibration.json').then((d) => new TextDecoder().decode(d)) : null; });
  const pj = part ? JSON.parse(part) : null;
  check('the sliced .gcode.3mf carries its calibration: the one combination, 225 C, its four locks', pj ? [Object.keys(pj.records).length, Object.values(pj.records)[0].nozzleTemp, Object.keys(Object.values(pj.records)[0].locked).length] : null, [1, 225, 4]);
  const fromFile = await page.evaluate(() => { localStorage.removeItem('nso.calibration.v1'); const b = window.NSO_Print.card.fileBytes();
    return window.NSO_Calibrate.card.importCalFile(new File([b], 'cube - A1 mini.gcode.3mf')).then((n) => [n && n.added, !!window.NSO_Calibrate.card.store.get(window.NSO_Calibrate.card.context())]); });
  check('...and Import of that print file brings it back to an emptied browser', fromFile, [1, true]);

  console.log('-- the brim (the owner\'s max flow track popped off the P1S plate twice, 2026-12-07)');
  const lhWas = await val('slice-set-layer'), lwWas = await val('slice-set-lw-outer');      /* the card's, before any max flow test */
  await page.evaluate(() => { const b = document.getElementById('slice-set-brim'); b.value = 'none'; b.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('maxflow')); await settle();
  const brimAuto = await val('slice-set-brim');
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('qflow')); await settle();
  const brimOther = await val('slice-set-brim');
  await set('cal-brim', 'off');
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('maxflow')); await settle();
  const brimOff = await val('slice-set-brim');
  await set('cal-brim', 'on');
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('pa')); await settle();
  const brimOn = await val('slice-set-brim');
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('bed')); await settle();
  const brimOnFlat = await val('slice-set-brim');
  check('Brim Auto: the max flow track gets one inside and out (one line, held on both sides); the flow squares after it none (flat - not the track\'s left on); Off: none even on the track; On: a standing test gets one, the one-layer bed pad still none',
    [brimAuto, brimOther, brimOff, brimOn, brimOnFlat], ['both', 'none', 'none', 'outer', 'none']);
  await set('cal-brim', 'auto');
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('maxflow')); await settle();
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('pa')); await settle();
  const brimAfter = await val('slice-set-brim');
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('bed')); await settle();
  check('...Auto after the track: the next standing test is the slicer\'s auto brim (tall for its foot only), the bed pad none', [brimAfter, await val('slice-set-brim')], ['auto', 'none']);
  await set('cal-brim', 'auto');
  console.log('-- the max flow horseshoe (the owner\'s MakerWorld track, 2026-12-07: "I can hear every single ramp up")');
  await set('cal-maxflow-shape', 'horseshoe');
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('maxflow')); await settle();
  const shoeNames = await page.evaluate(() => state.models.map((m) => m.name));
  const shoeRead = await sliceNow();
  check('Shape Horseshoe: the horseshoe on the plate (the earlier test off, the two cubes left), with a brim, and it slices',
    [shoeNames.filter((n) => /^Max flow horseshoe \d/.test(n)).length, shoeNames.filter((n) => !/^(cube|Max flow horseshoe)/.test(n)), await val('slice-set-brim'), /layers/i.test(shoeRead)], [1, [], 'both', true]);
  /* START / STOP / STEP (the owner, 2026-12-08: "Start/Stop/Step should suffice"): 20 to 30 by 2 is six bands, 20 ... 30; Stop under Start
     steps down whatever the Step's sign */
  await set('cal-maxflow-start', 20); await set('cal-maxflow-step', 2); await set('cal-maxflow-stop', 30);
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('maxflow')); await settle();
  const ssNames = await page.evaluate(() => state.models.map((m) => m.name).filter((n) => /^Max flow/.test(n)));
  const ssList = await text('cal-maxflow-bands-list');
  check('Start 20, Stop 30, Step 2: the horseshoe from 20 to 30, six bands', [ssNames, (ssList.match(/mm³\/s/g) || []).length, /20 mm³\/s/.test(ssList) && /30 mm³\/s/.test(ssList)], [['Max flow horseshoe 20-30'], 6, true]);
  await set('cal-maxflow-shape', 'track');
  /* ITS OWN LAYER AND LINE (the owner, 2026-12-13: "start at a usable number, and work up to a number that will potentially break the
     track"): the nozzle's thickest layer and a line half again its width while it is on, the card's rows back after */
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('maxflow')); await settle();
  const lhOn = await val('slice-set-layer'), lwOn = await val('slice-set-lw-outer');
  await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('qflow')); await settle();
  check('the max flow track prints at 0.28 mm layers and a 0.6 line (the 0.4 nozzle), and the next test has the card\'s back (' + lhWas + ' / ' + lwWas + ')',
    [lhOn, lwOn, await val('slice-set-layer') === lhWas, await val('slice-set-lw-outer') === lwWas], ['0.28', '0.6', true, true]);
  console.log('-- the cooling tiles (the owner, 2026-12-08, PETG Matte: "taller versions of these tiles ... adherence with different fan speeds")');
  await set('cal-fan-step', 30);
  await page.evaluate(() => { clearPlaced && clearPlaced(); window.NSO_Calibrate.card.putOnPlate('fan'); }); await settle();
  const tiles = await page.evaluate(() => state.models.filter((m) => /^Cooling tile/.test(m.name)).map((m) => [m.name, m.nsoPrintOver && m.nsoPrintOver.partFan]));
  const tileRead = await sliceNow();
  const tileFans = await page.evaluate(() => { const z = window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes());
    return z.read('Metadata/plate_1.gcode').then((d) => { const g = new TextDecoder().decode(d), seen = {}; let obj = '';
      g.split('\n').forEach((l) => { let m; if ((m = /^; OBJECT_ID: (\d+)/.exec(l))) obj = m[1]; if ((m = /^M106 S([\d.]+)/.exec(l)) && obj && +m[1] > 0) seen[Math.round(+m[1] / 2.55)] = 1; });
      return Object.keys(seen).map(Number).sort((a, b) => a - b); }); });
  const tileOwn = tiles.map((t) => t[1]).sort((a, b) => a - b);
  check('Cooling, full part: three tiles alone on the plate (PLA 40 to 100 by 30), each its own part Fan, sliced each at its own and no other',
    [tiles.length, tileOwn, /layers/i.test(tileRead), tileFans], [3, [40, 70, 100], true, tileOwn]);
  console.log('-- a test for Studio: the plate\'s 3MF carries its bands as Studio\'s per-layer custom G-code');
  /* the owner's MakerWorld PETG temperature tower (2026-12-03) slices in Studio with its steps: Metadata/custom_gcode_per_layer.xml */
  await page.evaluate(() => { const e = document.getElementById('slice-set-filament'); e.value = 'bambu-petg-basic'; e.dispatchEvent(new Event('change', { bubbles: true })); });
  /* (the Print card's own Fan test row on a tower: no Calibrate test bands the fan by height since 2026-12-30) */
  await page.evaluate(() => { clearPlaced && clearPlaced(); return window.NSO_Calibrate.card.putOnPlate('wallout'); }); await settle();
  await set('slice-set-fan-test', '20, 30, 5');
  const studio = await page.evaluate(() => window.nsoStudioLayerCodes());
  check('a fan test for Studio: the fan at 20, 50, 80 % (M106 S51 / S128 / S204), from the layer the fan comes on, then at 5.2 and 10.2 mm',
    studio && studio.codes.map((c) => c.z + ' ' + c.gcode).slice(0, 3), ['0.8 M106 S51', '5.2 M106 S128', '10.2 M106 S204']);
  const xml = await page.evaluate(() => new Promise((go) => {
    const keep = window.downloadBlob;
    window.downloadBlob = (blob) => { window.downloadBlob = keep; blob.arrayBuffer().then((b) => { const z = window.NSO3MFRead.openZip(new Uint8Array(b)); return z.has('Metadata/custom_gcode_per_layer.xml') ? z.read('Metadata/custom_gcode_per_layer.xml').then((d) => go(new TextDecoder().decode(d))) : go(null); }); };
    window.export3MF();
  }));
  check('...the plate\'s 3MF export carries them as Studio writes them (type 4, extra and gcode, SingleExtruder)',
    !!xml && /<plate_info id="1"\/>/.test(xml) && /<layer top_z="5\.2" type="4" extruder="1" color="" extra="M106 S128" gcode="M106 S128"\/>/.test(xml) && /<mode value="SingleExtruder"\/>/.test(xml), true);

  /* THE NEW TESTS (the owner, 2026-12-08): first layers fan, elephant foot, bed temperature, waves, the wave stair */
  const gcodeOf = () => page.evaluate(() => window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes()).read('Metadata/plate_1.gcode').then((d) => new TextDecoder().decode(d)));
  const put = async (id) => { await page.evaluate((i) => { clearPlaced && clearPlaced(); return window.NSO_Calibrate.card.putOnPlate(i); }, id); await settle(); };
  console.log('-- cooling fan: first layers (each tile its own fan on the fan-off layers)');
  await put('firstfan');
  const ffT = await page.evaluate(() => state.models.filter((m) => /^First layers fan tile/.test(m.name)).map((m) => m.nsoPrintOver && m.nsoPrintOver.firstFan));
  await sliceNow();
  const ffG = await gcodeOf();
  const ffL1 = (() => { const seen = {}; let z = 0, f = 0; ffG.split('\n').forEach((l) => { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)$/.exec(l))) z = +m[1]; if ((m = /^M106 S([\d.]+)$/.exec(l))) f = +m[1];
    if (Math.abs(z - 0.2) < 1e-6 && /^G1 X[\d.]+ Y[\d.]+ E[\d.]/.test(l)) seen[Math.round(f / 2.55)] = 1; }); return Object.keys(seen).map(Number).sort((a, b) => a - b); })();
  check('PETG: five tiles at 0, 15, 30, 45, 60 % on the first layers, each its own part setting, the first layer sliced at each of them', [ffT, ffL1], [[0, 15, 30, 45, 60], [0, 15, 30, 45, 60]]);
  /* the owner, 2026-12-10: "make the first layer cooling test only throw down 2 layers" */
  const ffZ = [...new Set(ffG.split('\n').map((l) => /^; Z_HEIGHT: ([\d.]+)$/.exec(l)).filter(Boolean).map((m) => +m[1]))];
  check('...two layers and no more (their tags cut through), both at the tile\'s fan: the Fan-off layers row 2 for it, 2 in the file',
    [ffZ.length, await val('slice-set-fan-off'), +(/^; close_fan_the_first_x_layers = (\d+)/m.exec(ffG) || [])[1]], [2, '2', 2]);
  /* THE PA TOWER, EVERY CORNER THE SAME (the owner, 2026-12-10: "maybe 1-2 of the 4 corners on levels looking good ... we might need more
     time between modifiers"): Band and Layer time on its card; every layer waited out to it (Cool wait), and the row back as it was on Lock */
  console.log('-- the PA tower: its band');
  await set('slice-set-cool-wait', '');
  await put('pa');
  check('PA tower: Band 5 mm on its card, no layer time (the owner, 2026-12-11: "Scratch the pausing between layers")', [await val('cal-pa-band'), await page.evaluate(() => !!document.getElementById('cal-pa-wait')), await val('slice-set-cool-wait')], ['5', false, '']);
  await set('cal-pa-band', 8);
  await put('pa');
  const paRead = await sliceNow();
  const paG = await gcodeOf();
  const paM900 = [...paG.matchAll(/^M900 K([\d.]+) L1000 M10 ; NSO PA test: K [\d.]+ from z ([\d.]+)/gm)].map((m) => +m[2]);
  check('...Band 8: a K every 8 mm, run straight through (no wait off the tower)', [paM900.slice(0, 3), /^; NSO cool wait/m.test(paG)], [[0.2, 8, 16], false]);
  console.log('   ' + paRead);
  await set('cal-pa-band', 5);
  console.log('-- elephant foot (each block its own compensation)');
  await put('efoot');
  const efT = await page.evaluate(() => state.models.filter((m) => /^Elephant foot block/.test(m.name)).map((m) => m.nsoPrintOver && m.nsoPrintOver.efComp));
  const efRead = await sliceNow();
  check('six blocks, 0 to 0.25 mm by 0.05, each its own Elephant foot, and it slices', [efT, /layers/i.test(efRead)], [[0, 0.05, 0.1, 0.15, 0.2, 0.25], true]);
  await tick('efoot', [0.15]); await page.click('#cal-efoot-lock');
  check('Lock 0.15: the Elephant foot row holds it', [await val('slice-set-ef-comp'), await text('cal-efoot-done')], ['0.15', 'Locked: elephant foot 0.15 mm']);
  console.log('-- small perimeters (each swatch its own small-perimeter speed, the threshold 5 mm)');
  await put('smallperim');
  const spT = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.printOver ? p.printOver.smallPerimSpeed + '/' + p.printOver.smallPerimR : ''));
  const spRead = await sliceNow();
  check('six swatches on fives, up to the share the max flow reaches (10 to 85 % by 15 here), each its own speed under 5 mm, and it slices', [spT, /layers/i.test(spRead)], [['10/5', '25/5', '40/5', '55/5', '70/5', '85/5'], true]);
  await tick('smallperim', [55]); await page.click('#cal-smallperim-lock');
  check('Lock 55: the Small perimeters rows hold 55 % up to 5 mm', [await val('slice-set-small-perim-speed'), await val('slice-set-small-perim-r'), await text('cal-smallperim-done')],
    ['55', '5', 'Locked: small perimeters 55 % (loops under 10 mm across)']);
  await set('slice-set-small-perim-r', 0);   /* (off again: the tests after it print as they did) */
  console.log('-- bed temperature: one value a print, every print kept');
  await set('cal-bed-value', 65); await put('bed');
  check('a 65 °C pad: the Bed row at 65, one pad, one choice', [await val('slice-set-bed-temp'), await page.evaluate(() => window.NSO_Print.card.readPieces().map((m) => m.name)), await chips('bed')], ['65', ['Bed temperature pad 65 C'], ['65 °C']]);
  await set('cal-bed-value', 70); await put('bed');
  check('...then 70: both prints to pick from, the newest on the plate', [await val('slice-set-bed-temp'), await chips('bed'), /^Printed so far/.test(await text('cal-bed-round'))], ['70', ['1: 65 °C', '2: 70 °C'], true]);
  await tick('bed', [65]); await page.click('#cal-bed-lock');
  check('Lock the 65 print: the Bed row back at 65, locked', [await val('slice-set-bed-temp'), await text('cal-bed-done')], ['65', 'Locked: bed 65 °C on the Textured PEI Plate']);
  /* a test's rows don't outlive it (the owner, 2026-12-09: "locked settings might not be holding through other tests") */
  await set('cal-bed-value', 75); await put('bed');
  const bed75 = await val('slice-set-bed-temp');
  await put('efoot');
  check('a 75 °C pad tried after the lock, then the elephant foot blocks: the Bed row back at the locked 65 for them', [bed75, await val('slice-set-bed-temp'), await val('slice-set-ef-comp')], ['75', '65', '0.15']);
  /* THE PLATE ON CALIBRATE (the owner, 2026-12-11: "add a plate type selection to the calibrate tab ... Have cool plates for both printers
     now, and would like to simplify plate temp testing going forward") */
  console.log('-- the plate, picked on Calibrate; a bed a plate');
  await page.focus('#cal-plate');     /* (opening it takes the Print card's list again: after the reload above it filled later) */
  const plates = await page.evaluate(() => [[...document.getElementById('cal-plate').options].map((o) => o.value).join(), [...document.getElementById('slice-set-plate').options].map((o) => o.value).join(), document.getElementById('cal-plate').value]);
  check('Calibrate\'s Plate: the printer\'s plates, as the Print card\'s, on the one it is set to', [plates[0] === plates[1], /Cool Plate/.test(plates[0]), plates[2]], [true, true, 'Textured PEI Plate']);
  await set('cal-plate', 'Cool Plate');
  const coolOwn = await val('slice-set-bed-temp');
  check('...Cool Plate picked here: the Print card\'s Plate follows, the bed the filament\'s own for it (no bed locked on it), the bed test open again',
    [await val('slice-set-plate'), coolOwn !== '65', await page.evaluate(() => document.getElementById('cal-test-bed').classList.contains('is-done'))], ['Cool Plate', true, false]);
  await set('cal-bed-value', 40); await put('bed');
  await tick('bed', [40]); await page.click('#cal-bed-lock');
  check('...a 40 °C pad locked on it: the Bed row 40, locked on the Cool Plate', [await val('slice-set-bed-temp'), await text('cal-bed-done')], ['40', 'Locked: bed 40 °C on the Cool Plate']);
  /* first layer flow a plate (the owner, 2026-12-11: "I'm getting gaps on the clear using cold plate, which was very solid before on the textured") */
  const firstDone = () => page.evaluate(() => document.getElementById('cal-test-first').classList.contains('is-done'));
  await put('first'); await tick('first', [120]); await page.click('#cal-first-lock');
  check('first layer flow 120 locked on the Cool Plate: in the row, the lock names the plate', [await val('slice-set-first-flow'), await text('cal-first-done'), await firstDone()],
    ['120', 'Locked: first layer flow 120 % on the Cool Plate', true]);
  await set('cal-plate', 'Textured PEI Plate');
  check('...the Textured PEI: not the Cool Plate\'s 120, its test open', [await val('slice-set-first-flow') !== '120', await firstDone()], [true, false]);
  await set('cal-plate', 'Cool Plate');
  check('...the Cool Plate again: 120, locked', [await val('slice-set-first-flow'), await firstDone()], ['120', true]);
  /* several good ones (the owner, 2026-12-11: "I need to lock multiple temps that work so I don't get stuck on one temp") */
  await set('cal-bed-value', 35); await put('bed');
  await set('cal-bed-value', 45); await put('bed');
  await tick('bed', [35, 45]);
  check('...35 and 45 printed too, both ticked: Lock open, and it says all three are kept, the middle in the row', [await page.evaluate(() => document.getElementById('cal-bed-lock').disabled), await text('cal-bed-next')],
    [false, 'Lock keeps 35, 40, 45 °C as good on the Cool Plate; the middle, 40 °C, goes in the Bed row - the buttons under it switch to another.']);
  await page.click('#cal-bed-lock');
  const goodBtns = () => page.evaluate(() => [...document.querySelectorAll('#cal-bed-good button')].map((b) => b.textContent + (b.classList.contains('is-on') ? '*' : '')));
  check('...locked: 40 in the row, the three good ones as buttons (40 on), the words list them', [await val('slice-set-bed-temp'), await goodBtns(), await text('cal-bed-done')],
    ['40', ['35 °C', '40 °C*', '45 °C'], 'Locked: bed 40 °C on the Cool Plate (good: 35, 40, 45 °C)']);
  await page.click('#cal-bed-good button:nth-child(3)');
  check('...45 pressed: the Bed row 45, and it stays the one used', [await val('slice-set-bed-temp'), await goodBtns()], ['45', ['35 °C', '40 °C', '45 °C*']]);
  await set('cal-plate', 'Textured PEI Plate');
  check('...the Textured PEI keeps its one (no buttons)', [await val('slice-set-bed-temp'), await page.evaluate(() => document.getElementById('cal-bed-good').hidden)], ['65', true]);
  await set('cal-plate', 'Cool Plate');
  check('...the Cool Plate again: 45, as picked', await val('slice-set-bed-temp'), '45');
  await page.click('#cal-bed-good button:nth-child(2)');
  await set('cal-plate', 'Textured PEI Plate');
  check('...back to Textured PEI: its own locked 65, still locked', [await val('slice-set-bed-temp'), await text('cal-bed-done')], ['65', 'Locked: bed 65 °C on the Textured PEI Plate']);
  await set('cal-plate', 'Cool Plate');
  check('...and the Cool Plate again: 40', await val('slice-set-bed-temp'), '40');
  /* PETG on the Cool Plate (the owner, 2026-12-11: "I couldn't get PETG to stick well at anything under 65 on the P1s"): Bambu's preset gives
     it 0 there - the Bed row and the bed pad take its Smooth PEI temperature instead of the heater off */
  const coolFilWas = await val('cal-filament');
  await page.selectOption('#cal-filament', 'elegoo-petg'); await page.waitForTimeout(100);
  /* ...and the owner's cool plate on the mini is a TMYPN (PETG 50-70 by its maker, 2026-12-11): the middle, 60, with the ranges in view */
  check('PETG on the mini\'s Cool Plate (a TMYPN): the Bed row at the middle of its PETG 50-70, 60, not 0; the bed test shows the maker\'s ranges',
    [await val('slice-set-bed-temp'), await text('cal-bed-range')],
    ['60', 'TMYPN cool plate (the A1 mini\'s Cool Plate), its maker says: PLA 30–50 °C · PETG 50–70 °C. With none locked on it, this PETG starts in the middle, 60 °C.']);
  await page.selectOption('#cal-filament', coolFilWas); await page.waitForTimeout(100);
  await set('cal-plate', 'Textured PEI Plate');
  console.log('-- retraction: one test, the piece from its Shape (the owner, 2026-12-30)');
  check('no cones test of its own: Pillars, Cones, Needles, Cluster in Retraction\'s Shape', await page.evaluate(() => [!!document.getElementById('cal-test-retcone'), [...document.getElementById('cal-retract-shape').options].map((o) => o.value)]), [false, ['pillars', 'cones', 'needles', 'cluster']]);
  await page.evaluate(() => { const el = document.getElementById('cal-retract-shape'); el.value = 'needles'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await put('retract');
  const rcNames = await page.evaluate(() => window.NSO_Print.card.readPieces().map((m) => m.name));
  const rcRow = await val('slice-set-retract-test'), rcRead = await sliceNow(), rcG = await gcodeOf();
  const rcOwn = (rcG.match(/; NSO retraction: [\d.]+ mm, this part's own/g) || []), rcBands = (rcG.match(/; NSO retraction test: [\d.]+ mm/g) || []).length;
  await page.evaluate(() => { const el = document.getElementById('cal-retract-shape'); el.value = 'pillars'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  check('Needles on the plate: a set for each length (the owner, 2026-12-31), each its own piece, no band row, and each set\'s own length in the file',
    [rcNames.length >= 5, rcNames.every((n) => /^Retraction needles [\d.]+ mm$/.test(n)), rcRow, /layers/i.test(rcRead), new Set(rcOwn).size, rcBands], [true, true, '', true, rcNames.length, 0]);
  await put('retract');
  const rpNames = await page.evaluate(() => window.NSO_Print.card.readPieces().map((m) => m.name));
  const rpRow = await val('slice-set-retract-test'), rpRead = await sliceNow(), rpG = await gcodeOf();
  check('Pillars: one piece, the Retraction test row set (it never was, 2026-12-10: the pillars printed one length), and its bands in the file',
    [rpNames.length, /^Retraction pins [\d.]+-[\d.]+ mm$/.test(rpNames[0]), /^[\d.]+, [\d.]+, 4$/.test(rpRow), /layers/i.test(rpRead), (rpG.match(/; NSO retraction test: [\d.]+ mm/g) || []).length >= 5], [1, true, true, true, true]);
  console.log('-- quick temperature: Start / Stop and the cluster (2026-12-10: "Tower or cluster covers both bases")');
  await page.evaluate(() => { const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
    set('cal-qtemp-start', '250'); set('cal-qtemp-step', '5'); set('cal-qtemp-stop', '235'); set('cal-qtemp-shape', 'cluster'); });
  const qRange = await page.evaluate(() => { const el = document.getElementById('cal-qtemp-range'); return [!el.hidden, el.textContent, !document.getElementById('cal-temp-range')]; });
  check('the filament\'s stated range over the temperature test\'s Start and Stop (one test now)', [qRange[0], /: \d+ to \d+ °C stated, \d+ °C its own\. A test can go past the top to the hotend's 300 °C/.test(qRange[1]), qRange[2]], [true, true, true]);
  await put('qtemp');
  const qcNames = await page.evaluate(() => window.NSO_Print.card.readPieces().map((m) => m.name));
  const qcRows = [await val('slice-set-nozzle-temp'), await val('slice-set-temp-step'), await val('slice-set-temp-band')];
  await sliceNow();
  const qcG = await gcodeOf(), qcSteps = (qcG.match(/^M104 S(\d+) ; NSO temperature step$/gm) || []).map((l) => +/S(\d+)/.exec(l)[1]);
  check('the cluster from 250 to 235 °C: four bands up five cones, the rows set, each band\'s M104 in the file', [qcNames, qcRows, qcSteps], [['Temperature cluster 250-235'], ['250', '-5', '5'], [250, 245, 240, 235]]);
  await page.evaluate(() => { const el = document.getElementById('cal-qtemp-shape'); el.value = 'tower'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  const clRowsWas = [await val('slice-set-density'), await val('slice-set-walls'), await val('slice-set-speed-pct')];
  console.log('-- clarity: solid blocks a flow each, the glass print in the rows');
  await put('clarity');
  const clNames = await page.evaluate(() => window.NSO_Print.card.readPieces().map((m) => m.name));
  const clRows = [await val('slice-set-density'), await val('slice-set-pattern'), await val('slice-set-walls'), await val('slice-set-speed-pct')];
  const clRead = await sliceNow();
  check('five Clarity blocks, 100 % aligned rectilinear infill, one wall, half speed, and it slices', [clNames, clRows, /layers/i.test(clRead)],
    [['Clarity block 0 %', 'Clarity block +3 %', 'Clarity block +6 %', 'Clarity block +9 %', 'Clarity block +12 %'], ['100', 'alignedrectilinear', '1', '50'], true]);
  await put('efoot');
  check('...the next test: the infill, walls and speed back as they were', [await val('slice-set-density'), await val('slice-set-walls'), await val('slice-set-speed-pct')], [clRowsWas[0], clRowsWas[1], clRowsWas[2]]);
  console.log('-- waves: the wide band at one value of each lever');
  await page.evaluate(() => { document.getElementById('cal-sec-special').open = true; document.getElementById('cal-sec-overhangs').open = true; });
  check('PETG on the A1 mini starts at 4 mm/s, 300, fan 35, 0.35 / 0.15', await page.evaluate(() => ['speed', 'accel', 'fan', 'spacing', 'flow'].map((k) => document.getElementById('cal-waves-' + k).value)), ['4', '300', '35', '0.35', '0.15']);
  const own = await page.evaluate(() => ['temp', 'floorFan', 'floorSpeed', 'floorWallSpeed', 'floorWalls', 'capSpeed'].map((k) => { const el = document.getElementById('cal-waves-' + k); return [el.value, el.placeholder]; }));
  check('...the fields on "the profile\'s" empty, the number they stand for in grey (the owner, 2026-12-20: "a reference point to adjust from")',
        [own.every((o) => o[0] === ''), own.every((o) => /^\d+(\.\d+)?(-\d+)?$/.test(o[1])), own[5][1]], [true, true, '4']); console.log('   shown:', JSON.stringify(own));
  await set('cal-waves-speed', 6);
  check('...the cap speed\'s follows the wave speed', await page.evaluate(() => document.getElementById('cal-waves-capSpeed').placeholder), '6');
  await set('cal-waves-speed', 4);
  await put('waves');
  const wRows = await page.evaluate(() => [document.getElementById('slice-set-wave').checked, document.getElementById('slice-set-wave-cap').checked, document.getElementById('slice-set-wave-outline').checked,
    document.getElementById('slice-set-wave-fan').value, document.getElementById('slice-set-wave-speed').value, window.NSO_Print.card.readPieces().map((m) => m.name)]);
  check('...on the plate: waves on, cap on, the floor\'s perimeter on (wave_overhang_outline), fan 35, speed 4, tied above (where every print starts), the band named for its values', wRows, [true, true, true, '35', '4', ['Wave band 4 mm/s, accel 300, fan 35 %, 0.35 / 0.15, tied above, floor perimeter + 2 floors']]);
  await sliceNow();
  const wG = await gcodeOf();
  check('...and sliced: the band\'s strands under M204 S300 and fan 35 % (M106 S89)', [/M204 S300/.test(wG), /M106 S89\b/.test(wG), /; FEATURE: Overhang wall/.test(wG)], [true, true, true]);
  await set('cal-waves-fan', 45); await put('waves');
  /* (the Waves card no longer shows "Printed so far", its ticks or Lock - the owner, 2026-12-23; the checks below still lock a winner, so they show it) */
  check('the Waves card shows no "Printed so far" list, ticks or Lock', await page.evaluate(() => ['cal-waves-round', 'cal-waves-pick', 'cal-waves-lock'].map((i) => getComputedStyle(document.getElementById(i)).display === 'none' || getComputedStyle(document.getElementById(i).parentElement).display === 'none')), [true, true, true]);
  check('...and still has its Put on plate and Slice buttons, shown (they were hidden with the list for a day: "making the waves test non op")', await page.evaluate(() => { document.getElementById('cal-test-waves').open = true; return ['cal-waves-put', 'cal-waves-slice'].map((i) => { const e = document.getElementById(i), r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && r.width > 0 && r.height > 0; }); }), [true, true]);
  await page.addStyleTag({ content: '.cal-history-off .cal-round, .cal-history-off .cal-pick, .cal-history-off .cal-lock, .cal-history-off .cal-done-row { display: revert !important; }' });
  check('...fan 45 the next print: both kept to pick from', await chips('waves'), ['1: 4 mm/s, accel 300, fan 35 %, 0.35 / 0.15, tied above, floor perimeter + 2 floors', '2: 4 mm/s, accel 300, fan 45 %, 0.35 / 0.15, tied above, floor perimeter + 2 floors']);
  await tick('waves', [0]); await page.click('#cal-waves-lock');
  check('Lock the first print: the wave rows hold its values, saved with the filament', [await val('slice-set-wave-fan'), await text('cal-waves-done')], ['35', 'Locked: waves 4 mm/s, accel 300, fan 35 %, 0.35 / 0.15, tied above, floor perimeter + 2 floors']);
  check('...after the lock "Tie above as it grows" still ticked (the owner, 2026-12-19: "the default mode we need to build from"), Floor walls last there and off, Floor along the waves gone',
        await page.evaluate(() => [document.getElementById('cal-waves-tie').checked, document.getElementById('cal-waves-fillFirst').checked, !!document.getElementById('cal-waves-along')]), [true, false, false]);
  await page.uncheck('#cal-waves-tie'); await put('waves');
  check('Untick "Tie as it grows": the next print lays the band and then its floors - Wave lines still, as their boxes say, in their own layers - named for it', (await chips('waves')).join(' | '), '4 mm/s, accel 300, fan 45 %, 0.35 / 0.15 + 2 floors (floors wave lines > wave lines)');
  await page.check('#cal-waves-tie');
  console.log('-- the wave stair');
  await put('stair');
  const stair = await page.evaluate(() => { const p = window.NSO_Print.card.readPieces()[0]; let z0 = Infinity, z1 = -Infinity, x0 = Infinity, x1 = -Infinity; for (let i = 0; i < p.soup.length; i += 3) { z0 = Math.min(z0, p.soup[i + 2]); z1 = Math.max(z1, p.soup[i + 2]); x0 = Math.min(x0, p.soup[i]); x1 = Math.max(x1, p.soup[i]); }
    return [p.name, +(z1 - z0).toFixed(2), +(x1 - x0).toFixed(2), document.getElementById('slice-set-wave').checked]; });
  check('three steps on 5 mm pillars, each as far out as the locked band (30 mm): 17 mm tall, 96 mm long, waves on', stair, ['Wave stair 3 x 30 mm', 17, 96, true]);
  const stRead = await sliceNow();
  check('...and it slices', /layers/i.test(stRead), true);
  console.log('-- the step-back limit (the owner, 2026-12-20: "how many layers we can step")');
  await put('wavestep');
  const wst = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => [p.name, p.printOver ? p.printOver.stepLevels : null]));
  check('stairs by default: one piece of four stairs, 20 levels, the stair and dip', [await val('cal-wavestep-shape'), wst, await page.evaluate(() => window.NSO_Print.card.readPieces()[0].printOver.stepProbe)], ['stairs', [['Step-back stairs', 20]], 1]);
  check('...and it slices', /layers/i.test(await sliceNow()), true);
  /* the slabs stay as a method: the sweep itself (the owner, 2026-12-20: "make the step-back test not a wave test") */
  await set('cal-wavestep-shape', 'slabs'); await put('wavestep');
  check('Slabs: five on solid ground, 2 to 10 levels swept, each its own', await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => [p.name, p.printOver ? p.printOver.stepLevels : null])),
    [['Step-back 2 levels', 2], ['Step-back 4 levels', 4], ['Step-back 6 levels', 6], ['Step-back 8 levels', 8], ['Step-back 10 levels', 10]]);
  check('...on the plate side by side, none on another (they were all on one spot)', await page.evaluate(() => { const xs = state.placed.map((e) => Math.round(e.x)).sort((a, b) => a - b); return xs.length === 5 && xs.every((x, i) => !i || x - xs[i - 1] >= 30); }), true);
  await set('cal-wavestep-shape', 'stairs');
  check('the Waves Floor pattern: a dropdown, Rectilinear to begin with - no "the profile\'s" (the owner, 2026-12-22: "call it what it is"), Hilbert curve among them', await page.evaluate(() => { const e = document.getElementById('cal-waves-floorPattern'); return [e.value, [...e.options].some((o) => o.value === 'hilbertcurve')]; }), ['zigzag', true]);
  check('the Waves card says what the Print card adds: Build above 2 mm over 2 floors counted out - sparse, the bridge layer, solid, the top - and nothing built above without it', await page.evaluate(() => { const ab = document.getElementById('cal-waves-above'), was = ab.value, rd = () => document.getElementById('cal-waves-card-note').textContent; ab.value = '2'; ab.dispatchEvent(new Event('change', { bubbles: true })); const a = rd(); ab.value = '0'; ab.dispatchEvent(new Event('change', { bubbles: true })); const b = rd(); ab.value = was; ab.dispatchEvent(new Event('change', { bubbles: true })); return [/Build above is 10 layers over the 2 floors: 5 of 15 % grid infill, then 1 bridge layer/.test(a) && /then 3 solid/.test(a) && /then the top/.test(a), /Nothing is built above the floors: the last floor is the top/.test(b), /Above the wave: 2 floors \+ 0 layers = 2 layers\./.test(b) && /straight to the slicer/.test(b)]; }), [true, true, true]);
  check('the Waves card has its own print settings - layer height, walls, top and bottom layers, infill and its pattern - at 0.2 / 2 / 5 / 3 / 15 / grid', [await val('cal-waves-layer'), await val('cal-waves-walls'), await val('cal-waves-topLayers'), await val('cal-waves-botLayers'), await val('cal-waves-density'), await val('cal-waves-infill')], ['0.2', '2', '5', '3', '15', 'grid']);
  check('a pattern box for each floor: two floors, two boxes, Wave lines with the tie on; three floors, a third like the second; the Advanced levers folded away', await page.evaluate(() => { const f = document.getElementById('cal-waves-floors'), was = f.value, rd = () => [...document.querySelectorAll('#cal-waves-floorSel select')].map((s) => s.value).join(' '); const a = rd(); f.value = '3'; f.dispatchEvent(new Event('change', { bubbles: true })); const b = rd(); f.value = was; f.dispatchEvent(new Event('change', { bubbles: true })); return [a, b, rd(), document.getElementById('cal-waves-floorList').value, document.getElementById('cal-waves-adv').open, !!document.querySelector('#cal-waves-adv #cal-waves-spacing'), !document.querySelector('#cal-waves-floorPattern option[value=profile]')]; }), ['wave wave', 'wave wave wave', 'wave wave', 'wave, wave', false, true, true]);
  /* BUILD ABOVE AS IT GOES (the owner, 2026-12-20: "hilbert curve floors with build above as it goes ticked. keep everything else adjustable") */
  check('Cascade: off to begin with, every 2 mm, 0.6 mm back, the floors only (0 layers after them)', [await val('cal-waves-build'), await val('cal-waves-buildStep'), await val('cal-waves-buildBack'), await val('cal-waves-buildLayers')], [false, '2', '0.6', '0']);
  await page.check('#cal-waves-build'); await set('cal-waves-floorPattern', 'hilbertcurve'); await set('cal-waves-buildBack', 0.8); await set('cal-waves-buildLead', 6); await put('waves');
  check('...ticked, Hilbert floors, 0.8 back, a 6 mm head start, on the plate: the card\'s rows hold them, and the band is named for it',
    [await val('slice-set-wave-build-up'), await val('slice-set-wave-build-step'), await val('slice-set-wave-build-back'), await val('slice-set-wave-build-lead'), await val('slice-set-wave-floor-pattern'), /cascade \(every 2 mm, 0\.8 back, 6 mm head start, the floors only\)/.test((await chips('waves')).pop()), /hilbert curve over the ties/.test((await chips('waves')).pop())],
    [true, '2', '0.8', '6', 'hilbertcurve', true, true]);
  check('...and it slices', /layers/i.test(await sliceNow()), true);
  await page.uncheck('#cal-waves-build'); await set('cal-waves-floorPattern', 'profile'); await set('cal-waves-buildBack', 0.6); await set('cal-waves-buildLead', 0);
  /* the floor dialed in the Waves test (the owner, 2026-12-08: "a floor option that can be dialed in ... find a max clean wave+floor combo") */
  await set('cal-waves-reach', 40); await set('cal-waves-floors', 3); await set('cal-waves-floorFan', 30); await set('cal-waves-floorWalls', 1);
  await put('waves');
  check('Waves with its floor: 40 mm out, 3 floor layers at fan 30, one wall, tied - the card\'s floor rows set to them, fill first off',
    await page.evaluate(() => [window.NSO_Print.card.readPieces()[0].name, document.getElementById('slice-set-wave-floor').value, document.getElementById('slice-set-wave-floor-fan').value,
      document.getElementById('slice-set-wave-floor-walls').value, document.getElementById('slice-set-wave-floor-first').checked]),
    ['Wave band 4 mm/s, accel 300, fan 45 %, 0.35 / 0.15, tied above, floor perimeter, 40 mm out + 3 floors (fan 30 %, 1 wall)', '3', '30', '1', false]);
  const wfRead = await sliceNow();
  check('...and it slices', /layers/i.test(wfRead), true);
  /* ...WIDER (the owner, 2026-12-21: "a width lever to test wider than 40mm"): the band and its post 50 wide */
  await set('cal-waves-width', 50); await put('waves');
  check('...Width 50: the piece named so and 50 mm across', await page.evaluate(() => { const p = window.NSO_Print.card.readPieces()[0]; let lo = 1e9, hi = -1e9;
    for (let i = 1; i < p.soup.length; i += 3) { lo = Math.min(lo, p.soup[i]); hi = Math.max(hi, p.soup[i]); } return [/, 50 mm wide/.test(p.name), Math.round(hi - lo)]; }), [true, 50]);
  await set('cal-waves-width', 40);
  /* ...THE OTHER SHAPES (the owner, 2026-12-21: "round, inside corner, outside corner ... in a drop down"): each named and sized */
  const shapeOf = async (v) => { await page.selectOption('#cal-waves-shape', v); await put('waves');
    return page.evaluate(() => { const p = window.NSO_Print.card.readPieces()[0]; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let i = 0; i < p.soup.length; i += 3) { x0 = Math.min(x0, p.soup[i]); x1 = Math.max(x1, p.soup[i]); y0 = Math.min(y0, p.soup[i + 1]); y1 = Math.max(y1, p.soup[i + 1]); }
      return [p.name.replace(/^Wave band ([a-z ]*?), .*$/, '$1'), Math.round(x1 - x0), Math.round(y1 - y0)]; }); };
  check('...Shape: round (a disc 40 out: 92 across), outside corner (50 square), inside corner (46 square)',
    [await shapeOf('round'), await shapeOf('cornerOut'), await shapeOf('cornerIn')], [['round', 92, 92], ['outside corner', 50, 50], ['inside corner', 46, 46]]);
  const shRead = await sliceNow();
  check('...and the inside corner slices', /layers/i.test(shRead), true);
  await page.selectOption('#cal-waves-shape', 'straight');
  const cnt = await page.evaluate(() => document.querySelectorAll('#cal-waves-pick input').length);
  await tick('waves', [cnt - 1]); await page.click('#cal-waves-lock');
  check('Lock it: the floor saved with the waves, and the stair\'s steps take its 40 mm reach', [await text('cal-waves-done'), await val('cal-stair-reach')],
    ['Locked: waves 4 mm/s, accel 300, fan 45 %, 0.35 / 0.15, tied above, floor perimeter, 40 mm out + 3 floors (fan 30 %, 1 wall)', '40']);
  for (const [shape, nm] of [['round', 'Wave stair round 3 x 15 mm'], ['spiral', 'Wave stair spiral 8 x 30 mm'], ['open', 'Wave stair open 8 x 10 mm']]) {
    await set('cal-stair-shape', shape); await put('stair');
    const got = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.name));
    const rd = await sliceNow(), g = await gcodeOf();
    check('the ' + shape + ' stair: ' + nm + ' on the plate, sliced, its overhangs laid as waves', [got, /layers/i.test(rd), /; FEATURE: Overhang wall/.test(g)], [[nm], true, true]);
  }

  console.log('-- the Waves test slices from its own card, not the Print card\'s rows (the owner, 2026-12-23)');
  {
    const wallsRow = await val('slice-set-walls');
    await page.evaluate(() => { const b = document.getElementById('cal-waves-build'); if (!b.checked) b.click(); });
    for (const [k, v] of [['buildLead', 60], ['returnRetract', 0.4], ['buildPhase', 60], ['ease', 30], ['above', 1.2], ['layer', 0.24], ['walls', 3], ['topLayers', 2], ['density', 40], ['infill', 'gyroid'], ['bridgePat', 'fishbone']]) await set('cal-waves-' + k, v);
    await put('waves');
    const ov = await page.evaluate(() => window.NSO_Print.card.testOverride());
    check('Head start 60 and Eased layers 30 (each past its Print card row\'s old limit) and the print settings reach the slicer as typed; Phased Layers 60 is cut to the A1 mini\'s 18 a climb', ov && [ov.waveBuildLead, ov.waveBuildPhase, ov.waveEase, ov.layer, ov.walls, ov.topLayers, ov.density, ov.pattern], [60, 18, 30, 0.24, 3, 2, 40, 'gyroid']);
    check('...and the card says so', /Phased Layers 60 is cut to 18.*The cascade is 1 phase of up to 18 layers: for a second, Cascade Layers over \d+ and a taller Build above/.test(await page.evaluate(() => document.getElementById('cal-waves-card-note').textContent)), true);
    await sliceNow();
    const cfg = await page.evaluate(() => window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes()).read('Metadata/project_settings.config').then((b) => JSON.parse(new TextDecoder().decode(b))));
    check('...and the sliced file has them: head start 60, phases of 18, 30 eased layers, 0.24 mm layers, 3 walls, 2 top layers, 40 % gyroid',
      [cfg.wave_overhang_build_lead, cfg.wave_overhang_build_phase, cfg.wave_overhang_ease_layers, cfg.layer_height, cfg.wall_loops, cfg.top_shell_layers, cfg.sparse_infill_density, cfg.sparse_infill_pattern],
      ['60', '18', '30', '0.24', '3', '2', '40%', 'gyroid']);
    check('...Return retract 0.4 is in the file', cfg.wave_overhang_return_retract, '0.4');
    check('...Bridge layer pattern: fishbone in the file, and named in the card\'s note', [cfg.wave_overhang_bridge_pattern, /1 bridge layer over it \(fishbone, Bridge layer pattern\)/.test(await page.evaluate(() => document.getElementById('cal-waves-card-note').textContent))], ['fishbone', true]);
    check('...the Print card\'s own Walls row is as it was', await val('slice-set-walls'), wallsRow);
    /* a head start for each floor: boxes under Head start for the floors not tied, theirs only (the owner, 2026-12-25) */
    {
      const rows = () => page.evaluate(() => [...document.querySelectorAll('#cal-waves-floorLeadSel label')].filter((l) => l.offsetParent).map((l) => l.textContent.trim()));
      const tick = (id, on) => page.evaluate(([i, v]) => { const b = document.getElementById(i); if (b.checked !== v) b.click(); }, [id, on]);
      const was = [await val('cal-waves-floors'), await page.evaluate(() => document.getElementById('cal-waves-tie').checked), await val('cal-waves-floorList')];
      await set('cal-waves-floors', 3); for (const i of [1, 2, 3]) await set('cal-waves-floor-' + i, 'wave');
      await tick('cal-waves-tie', true); const tied = await rows();
      await tick('cal-waves-tie', false); const untied = await rows();
      await tick('cal-waves-build', false); const flat = await rows();
      await tick('cal-waves-build', true);
      await set('cal-waves-floorLead-2', 20); await put('waves');
      const one = await page.evaluate(() => window.NSO_Print.card.testOverride().waveFloorLeads);
      await set('cal-waves-floors', 4); const kept = [await val('cal-waves-floorLead-2'), (await rows()).length];
      check('a head start box for each floor after the first: none while tied, or with no cascade; Floor 2 and 3 untied; 20 on Floor 2 reaches the slicer, and stays when a floor is added',
        [tied, untied, flat, one, kept], [[], ['Floor 2 head startmm', 'Floor 3 head startmm'], [], '20', ['20', 3]]);
      if (process.env.SHOT) await (await page.$('#cal-waves-floorLeadSel')).evaluate((e) => e.scrollIntoView({ block: 'center' })).then(() => page.screenshot({ path: process.env.SHOT }));
      await set('cal-waves-floorLead-2', ''); await set('cal-waves-floors', +was[0]); await tick('cal-waves-tie', was[1]);
      const wl = was[2].split(', '); for (let i = 0; i < wl.length; i++) if (wl[i]) await set('cal-waves-floor-' + (i + 1), wl[i].split(' ')[0]);
    }
    await page.evaluate(() => { clearPlaced && clearPlaced(); });
    await set('cal-waves-infill', 'wavelines'); await put('waves');
    check('Infill pattern "Lines along the wave": the lines on every layer over the wave (waveInfillAll), the profile\'s pattern left at grid', await page.evaluate(() => { const o = window.NSO_Print.card.testOverride(); return o && [o.waveInfillAll, o.pattern]; }), [true, 'grid']);
    await set('cal-waves-infill', 'sawspokes'); await put('waves');
    check('Infill pattern "Spokes: sawtooth": both switches, the profile\'s pattern left at grid', await page.evaluate(() => { const o = window.NSO_Print.card.testOverride(); return o && [o.waveInfillSpokes, o.waveInfillTeeth, o.pattern]; }), [true, true, 'grid']);
    await page.evaluate(() => { clearPlaced && clearPlaced(); });
    check('...and with the piece off the plate the card slices by its own rows again', await page.evaluate(() => window.NSO_Print.card.testOverride()), null);
  }

  console.log('-- the nonplanar domes (the owner, 2026-12-24: "a nonplanar test with adjustable slope ... row of domes")');
  {
    const npRow = await page.evaluate(() => document.getElementById('slice-set-np').checked);
    check('the Nonplanar domes card: 8 to 20 degrees in steps of 4, 40 mm across, the top shell\'s layers curved, 60 mm/s', [await val('cal-npdome-start'), await val('cal-npdome-step'), await val('cal-npdome-stop'), await val('cal-npdome-width'), await val('cal-npdome-count'), await val('cal-npdome-speed')], ['8', '4', '20', '40', '0', '60']);
    await set('cal-npdome-stop', 12); await set('cal-npdome-top', 'concentric'); await set('cal-npdome-under', 'concentric'); await put('npdome');
    const nd = await page.evaluate(() => [window.NSO_Print.card.readPieces().map((p) => p.name), window.NSO_Print.card.testOverride()]);
    check('...Stop 12: two domes on the plate, nonplanar layers on for them up to 13 degrees - straight to the slicer', nd, [['Nonplanar dome 8\u00b0 (1.4 mm rise)', 'Nonplanar dome 12\u00b0 (2.1 mm rise)'], { npOn: true, npAngle: 13, npHeight: 2.5, npCount: 0, npSpeed: 60, topSurf: 'concentric', solidSurf: 'concentric', timelapse: false }]);
    const rdN = await sliceNow();
    const cfgN = await page.evaluate(() => window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes()).read('Metadata/project_settings.config').then((b) => JSON.parse(new TextDecoder().decode(b))));
    check('...sliced with curved layers on the top; the file says nonplanar on, 13 degrees, both patterns concentric as picked; the Print card\'s own Nonplanar row as it was', [/curved layer/.test(rdN), cfgN.top_surface_pattern, cfgN.internal_solid_infill_pattern, cfgN.nonplanar_layers, cfgN.nonplanar_max_angle, await page.evaluate(() => document.getElementById('slice-set-np').checked)], [true, 'concentric', 'concentric', '1', '13', npRow]);
    /* PRINT LOCKED (the owner, 2026-12-24: "a way to reprint a locked setting ... a final check on just the locked value") */
    await put('npdome');
    check('Print locked: not shown before a winner is locked', await page.evaluate(() => document.getElementById('cal-npdome-relock').hidden), true);
    await tick('npdome', [12]); await page.click('#cal-npdome-lock'); await settle();
    check('...12 degrees locked: the button is there', await page.evaluate(() => { const b = document.getElementById('cal-npdome-relock'); return !b.hidden && b.getBoundingClientRect().width > 0; }), true);
    const chipsWas = await chips('npdome');
    await page.click('#cal-npdome-relock'); await settle();
    check('...pressed: the 12 degree dome alone on the plate; the round\'s two domes still the ones to tick, the lock as it was', [await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.name)), JSON.stringify(await chips('npdome')) === JSON.stringify(chipsWas), /12/.test(await text('cal-npdome-done'))], [['Nonplanar dome 12\u00b0 (2.1 mm rise)'], true, true]);
    await page.click('#cal-npdome-unlock'); await settle();
    await set('cal-npdome-shape', 'one'); await set('cal-npdome-start', 14); await put('npdome');
    check('...Print: One dome - Start\'s alone on the plate (the owner: "a single dome test as well, since these jump from one piece to another")', await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.name)), ['Nonplanar dome 14\u00b0 (2.46 mm rise)']);
    await set('cal-npdome-shape', 'row'); await set('cal-npdome-start', 8);
    await set('cal-npdome-stop', 20);
    await page.evaluate(() => { clearPlaced && clearPlaced(); });
  }

  console.log('-- the ironing cards (the owner, 2026-12-24)');
  for (const [id, n, nm] of [['ironflat', 4, 'tile'], ['ironcurve', 4, 'dome']]) {
    await set('cal-' + id + '-stop', 10); await set('cal-' + id + '-scount', 2); await set('cal-' + id + '-vcount', 1); await set('cal-' + id + '-pattern', 'concentric'); await put(id);
    const on = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => [p.name, p.printOver && p.printOver.ironFlow, p.printOver && p.printOver.ironSpeed, p.printOver && p.printOver.ironPattern]));
    check(id + ': the card and ' + n + ' ' + nm + 's on the plate, each with its own flow, speed and the pattern picked', [on.length, on[0][0], on.slice(1).map((q) => q[1]).join(), on.slice(1).every((q) => q[2] === 20 && q[3] === 'concentric')], [n + 1, 'Ironing card', '5,10,5,10', true]);
    const rdI = await sliceNow(), gI = await gcodeOf();
    check('...and slices with ironing' + (nm === 'dome' ? ' on curved layers' : ''), [/; FEATURE: Ironing/.test(gI), nm !== 'dome' || /curved layer/.test(rdI)], [true, true]);
    await page.click('#cal-' + id + '-pick input'); await page.click('#cal-' + id + '-lock'); await settle();
    check('...locked: the Print card\'s Ironing rows hold it', [await val('slice-set-iron-flow'), await val('slice-set-iron-spacing'), await val('slice-set-iron-speed'), await val('slice-set-iron-pattern')], ['5', '0.1', '20', 'concentric']);
    await page.click('#cal-' + id + '-unlock'); await settle();
  }
  await page.evaluate(() => { clearPlaced && clearPlaced(); });

  console.log('-- the torture test (NSO\'s own, the owner, 2026-12-08), and What\'s wrong? picking its module');
  await set('cal-torture-shape', 'all'); await put('torture');
  const tt = await page.evaluate(() => { const p = window.NSO_Print.card.readPieces()[0]; const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.soup.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], p.soup[i + k]); b[k + 3] = Math.max(b[k + 3], p.soup[i + k]); }
    return [p.name, Math.round(b[3] - b[0]), Math.round(b[4] - b[1]), Math.round(b[5] - b[2])]; });
  check('all in one: every module on an 84 x 58 mm base, 21.6 mm tall', tt, ['Torture test all in one', 84, 58, 22]);
  const ttRead = await sliceNow();
  check('...and it slices at the card\'s settings', /layers/i.test(ttRead), true);
  await page.evaluate(() => { document.getElementById('cal-group-wrong').open = true; });
  await page.selectOption('#cal-symptom', 'overhangs');
  check('"Overhangs droop or curl": the torture test marked and set to its wedges', [await val('cal-torture-shape'),
    await page.evaluate(() => document.getElementById('cal-test-torture').classList.contains('is-suggested'))], ['overhangs', true]);
  await put('torture');
  check('...Put on plate prints the wedges alone', await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.name)), ['Torture test overhangs']);
  await page.selectOption('#cal-symptom', 'strings');
  check('"Strings and blobs": the spikes, then Retraction', [await val('cal-torture-shape'), await page.evaluate(() => [...document.querySelectorAll('.cal-test.is-suggested')].map((e) => e.id).sort())],
    ['strings', ['cal-test-qtemp', 'cal-test-retract', 'cal-test-torture']]);

  {
    await page.evaluate(() => { document.getElementById('cal-sec-overhangs').open = true; });
    const up = async (id) => { await page.evaluate((i) => { const e = document.getElementById(i); delete e.dataset.touched; }, id); const was = await val(id); await page.focus('#' + id); await page.keyboard.press('ArrowUp'); const now = await val(id); await page.keyboard.press('ArrowDown'); await page.dispatchEvent('#' + id, 'change'); await page.evaluate((i) => { delete document.getElementById(i).dataset.touched; }, id); return [was, now]; };
    check('a test\'s arrows step by its own step, not by 1 (the owner, 2027-01-01: "it jumps from .1 where it starts to 1 with a single uptick"): the bottom Z test\'s Start 0.1 to 0.15, elephant foot\'s 0 to 0.01, the temperature\'s by 5',
      [await up('cal-supbot-start'), await up('cal-efoot-start'), (await up('cal-qtemp-start')).map(Number).reduce((a, b) => b - a)], [['0.1', '0.15'], ['0', '0.01'], 5]);
  }
  console.log('-- Slice becomes Preview (the owner, 2026-12-31: "the card would stay exactly where it was left upon preview and return")');
  {
    await page.evaluate(() => { document.getElementById('cal-sec-flow').open = true; });
    const lab = (id) => page.evaluate((i) => document.getElementById('cal-' + i + '-slice').textContent, id);
    await put('efoot'); await page.waitForTimeout(700);
    const before = await lab('efoot');
    await page.click('#cal-efoot-slice');
    const wait = await page.waitForFunction(() => { const w = document.getElementById('cal-efoot-wait'); if (!w || w.hidden) return null; const f = w.querySelector('.sup-progress-fill'), r = w.getBoundingClientRect(), b = document.getElementById('cal-efoot-slice').getBoundingClientRect();
      return [getComputedStyle(f).animationName, w.querySelector('.cal-wait-line').textContent, r.top >= b.bottom && r.top - b.bottom < 30, document.querySelectorAll('.cal-wait:not([hidden])').length]; }, null, { timeout: 15000, polling: 50 }).then((h) => h.jsonValue()).catch(() => null);
    await page.waitForFunction(() => window.NSO_Print.card.state().busy, null, { timeout: 10000 }).catch(() => {});
    await page.waitForFunction(() => !window.NSO_Print.card.state().busy && window.NSO_Print.card.fresh(), null, { timeout: 180000 });
    await page.waitForTimeout(900);
    check('while a test slices: the card\'s sweeping bar and its stage line right under that test\'s two buttons (the owner, 2026-12-31: "it would be great right there while waiting for preview"), that test\'s alone; gone when it is sliced',
      [wait && wait[0], !!wait && /\S/.test(wait[1]), wait && wait[2], wait && wait[3], await page.evaluate(() => document.getElementById('cal-efoot-wait').hidden)], ['sup-sweep', true, true, 1, true]);
    console.log('       (the line read: ' + (wait && wait[1]) + ')');
    const after = await lab('efoot'), others = await page.evaluate(() => [...document.querySelectorAll('.cal-slice')].filter((b) => b.textContent === 'Preview').map((b) => b.id));
    const startWas = await val('cal-efoot-start');
    await set('cal-efoot-start', 0.05); await page.waitForTimeout(800);
    const changed = await lab('efoot');
    const ahead = await page.evaluate(() => { const b = document.getElementById('cal-efoot-slice'), n = document.getElementById('cal-efoot-stale'); return [b.disabled, !!n && !n.hidden, n ? n.textContent : '', n ? getComputedStyle(n).color : '']; });
    const piecesWas = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.name).join());
    await page.click('#cal-efoot-put'); await settle(); await page.waitForTimeout(800);
    const reput = await page.evaluate(() => { const b = document.getElementById('cal-efoot-slice'), n = document.getElementById('cal-efoot-stale'); return [b.disabled, b.textContent, !n || n.hidden, window.NSO_Print.card.readPieces().map((p) => p.name).join()]; });
    check('a box changed after the test went on the plate: its Slice greyed and a red line says to Put on plate first (the owner, 2026-12-31); Put on plate - the new pieces on, Slice live again, the line gone',
      [ahead[0], ahead[1], ahead[2], /^rgb\(2[0-9]{2}, 1[0-9]{2}, 1[0-9]{2}\)$/.test(ahead[3]), reput[0], reput[1], reput[2], reput[3] !== piecesWas],
      [true, true, 'A box changed: Put on plate to update the piece before slicing.', true, false, 'Slice', true, true]);
    await set('cal-efoot-start', startWas); await page.waitForTimeout(300);
    await page.click('#cal-efoot-put'); await settle();
    await page.click('#cal-efoot-slice');
    await page.waitForFunction(() => window.NSO_Print.card.state().busy, null, { timeout: 10000 }).catch(() => {});
    await page.waitForFunction(() => !window.NSO_Print.card.state().busy && window.NSO_Print.card.fresh(), null, { timeout: 180000 });
    await page.waitForTimeout(900);
    await set('cal-efoot-start', 0.05); await page.waitForTimeout(800);
    await set('cal-efoot-start', startWas); await page.waitForTimeout(800);
    const back = await lab('efoot'), scrollWas = await page.evaluate(() => document.getElementById('cal-test-efoot').getBoundingClientRect().top);
    await page.click('#cal-efoot-slice'); await page.waitForTimeout(1500);
    const open = await page.evaluate(() => { const c = document.getElementById('ms-preview-card'); return !!c && !c.hidden; });
    const busyNow = await page.evaluate(() => window.NSO_Print.card.state().busy);
    await page.click('#ms-pv-back').catch(() => {}); await page.waitForTimeout(1200);
    const scrollNow = await page.evaluate(() => document.getElementById('cal-test-efoot').getBoundingClientRect().top);
    check('a test\'s Slice: Slice before, Preview once its slice stands (that test\'s alone), Slice again with a box changed, Preview with it put back; pressed as Preview it opens G-scope without slicing, and back from it the card is where it was',
      [before, after, others, changed, back, open, busyNow, Math.abs(scrollNow - scrollWas) < 2], ['Slice', 'Preview', ['cal-efoot-slice'], 'Slice', 'Preview', true, false, true]);
    /* a box holding a value the card never saw typed (a browser puts a form's values back after a reload): the owner, 2026-12-31 */
    await page.evaluate(() => { document.getElementById('cal-sec-temp').open = true; const e = document.getElementById('cal-qtemp-stop'); delete e.dataset.touched; e.value = '265'; });
    await page.click('#cal-qtemp-put'); await settle(); await page.waitForTimeout(900);
    check('a box the browser filled (never typed): Put on plate builds from it and leaves it as it was - the box and the plate agree, Slice live, no red line ("Clicked put on plate once, and that is all")',
      await page.evaluate(() => { const b = document.getElementById('cal-qtemp-slice'), n = document.getElementById('cal-qtemp-stale');
        return [document.getElementById('cal-qtemp-stop').value, /265/.test(window.NSO_Print.card.readPieces().map((p) => p.name).join() + ' ' + document.getElementById('cal-status').textContent), b.disabled, !n || n.hidden]; }),
      ['265', true, false, true]);
    await page.evaluate(() => { const e = document.getElementById('cal-qtemp-stop'); delete e.dataset.touched; });
    await put('efoot'); await page.waitForTimeout(600);
    await set('slice-set-walls', 3); await page.waitForTimeout(800);
    const rowChanged = await lab('efoot');
    await put('qtop'); await page.waitForTimeout(800);
    check('...a Print card row changed: Slice again; another test put on: neither says Preview', [rowChanged, await lab('efoot'), await lab('qtop')], ['Slice', 'Slice', 'Slice']);
  }
  console.log('-- pressure advance: one test, Tower or Lines (the owner, 2026-12-30)');
  {
    await page.evaluate(() => { document.getElementById('cal-sec-pa').open = true; });
    const boxes = () => Promise.all(['start', 'step', 'stop'].map((k) => val('cal-pa-' + k)));
    const tw = await boxes();
    await set('cal-pa-shape', 'lines');
    const ln = await boxes();
    await page.evaluate(() => { clearPlaced && clearPlaced(); return window.NSO_Calibrate.card.putOnPlate('pa'); }); await settle();
    const lnNames = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.name));
    await set('cal-pa-shape', 'tower');
    const back = await boxes();
    await page.evaluate(() => { clearPlaced && clearPlaced(); return window.NSO_Calibrate.card.putOnPlate('pa'); }); await settle();
    const twNames = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.name));
    check('no lines test of its own; Shape Lines puts the lines\' own range in the boxes and the lines on the plate, Tower puts the tower\'s back',
      [await page.evaluate(() => !!document.getElementById('cal-test-paline')), ln.join() !== tw.join(), back, lnNames.length > 3 && lnNames.every((n) => /^PA line/.test(n)), twNames.length === 1 && /^PA tower/.test(twNames[0])],
      [false, true, tw, true, true]);
    console.log('   tower ' + tw.join(' / ') + ', lines ' + ln.join(' / '));
  }
  console.log('-- the wall speed towers (the owner, 2026-12-16): square and round, each its own row, the lock in the Print card\'s Speed rows');
  {
    await set('cal-wallout-shape', 'round'); await put('wallout');
    await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('wallout')); await settle();
    check('Put on plate twice: one wall speed tower on the plate - the earlier one taken off (the owner, 2026-12-17: they stacked)', await page.evaluate(() => state.placed.length), 1);
    const wName = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.name)), wRow = await val('slice-set-outer-speed-test');
    const wStart = await val('cal-wallout-start');
    const wRead = await sliceNow(), wg = await gcodeOf();
    check('Outer wall speed, Round: the cylinder on the plate, the row set from Start, sliced with a speed comment a band, the inner test row off',
      [/^Outer wall speed cylinder /.test(wName[0] || ''), wRow.split(',')[0].trim() === wStart, /layers/i.test(wRead), /; NSO outer wall speed test: \d+ mm\/s from z /.test(wg), await val('slice-set-inner-speed-test')],
      [true, true, true, true, '']);
    const wChips = await chips('wallout'), wv = parseInt(wChips[2].replace(/^\d+ · /, ''), 10);
    await tick('wallout', [wv]); await page.click('#cal-wallout-lock');
    check('Lock the third band: the Outer wall speed row holds it, the test row off', [await val('slice-set-outer-speed'), await val('slice-set-outer-speed-test')], [String(wv), '']);
    await set('cal-wallin-shape', 'square'); await put('wallin');
    check('Inner wall speed, Square: the tower, its own row', [(await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => p.name)))[0].indexOf('Inner wall speed tower ') === 0,
      /^\d+, \d+, 5$/.test(await val('slice-set-inner-speed-test')), await val('slice-set-outer-speed-test')], [true, true, '']);
  }

  console.log('-- the fuzzy skin wall (the owner, 2026-12-18): a wall and its tiles, each its own noise type, thickness and feature size, the lock in the Fuzzy skin rows');
  {
    await put('fuzzy');
    const fz = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => [p.name, p.printOver ? p.printOver.fuzzyNoise + '/' + p.printOver.fuzzyThick + '/' + p.printOver.fuzzyScale : '']));
    check('Put on plate: the wall and 30 tiles, each its own noise type, thickness and feature size', [fz.length, fz[0][0], fz.filter((x) => x[1]).length, fz.some((x) => x[1] === 'voronoi/0.3/0.9')],
      [31, 'Fuzzy skin wall', 30, true]);
    /* each tile in its own row's window, not seated on the bed (they once all dropped into the bottom row) */
    const lows = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => { let z = Infinity; for (let v = 2; v < p.soup.length; v += 3) z = Math.min(z, p.soup[v]); return Math.round(z * 10) / 10; }));
    const rowsAt = [...new Set(lows.slice(1))].sort((a, b) => a - b);
    check('...the wall on the bed, its tiles held in their windows: six heights, 19.3 mm apart, five tiles each', [lows[0] < 0.5, rowsAt.length, Math.round((rowsAt[1] - rowsAt[0]) * 10) / 10, lows.slice(1).filter((z) => z === rowsAt[5]).length],
      [true, 6, 19.3, 5]);
    const fRead = await sliceNow(), fg = await gcodeOf();
    let ft = '', ow = 0; fg.split('\n').forEach((l) => { const m = /^; FEATURE: (.*)/.exec(l); if (m) ft = m[1]; else if (ft === 'Outer wall' && /^G1 X[\d.]+ Y[\d.]+ E/.test(l)) ow++; });
    check('...it slices, the tiles\' walls rough: tens of thousands of outer wall moves', [/layers/i.test(fRead), ow > 20000], [true, true]);
    check('a reference (2026-12-30): in Reference tests, nothing to tick or lock',
      await page.evaluate(() => [!!document.getElementById('cal-test-fuzzy').closest('#cal-sec-reference'), !!document.getElementById('cal-fuzzy-pick'), !!document.getElementById('cal-fuzzy-lock')]), [true, false, false]);
  }

  console.log('-- the walls and infill grid (the owner, 2026-12-30): 25 blocks, each its own wall loops and infill density, open on top');
  {
    await put('wallfill');
    const wf = await page.evaluate(() => window.NSO_Print.card.readPieces().map((p) => [p.name, p.printOver ? [p.printOver.walls, p.printOver.density, p.printOver.pattern, p.printOver.topLayers].join('/') : '']));
    check('Put on plate: 25 blocks, each its own walls and density, gyroid, no top', [wf.length, wf.filter((x) => x[1]).length, wf.some((x) => x[1] === '1/10/gyroid/0'), wf.some((x) => x[1] === '5/50/gyroid/0'), wf.some((x) => x[0] === 'Walls and infill block 3 walls 30 %')],
      [25, 25, true, true, true]);
    const wRead = await sliceNow(), wg = await gcodeOf();
    /* per block (M624 ... M625): its inner wall and sparse infill lengths at one layer, 10 mm up; no top surface anywhere over the first layers */
    let ft = '', ob = '', z = 0, x = 0, y = 0, tops = 0; const per = {};
    wg.split('\n').forEach((l) => { let m; if ((m = /^M624 (\S+)/.exec(l))) ob = m[1]; else if (/^M625/.test(l)) ob = ''; else if ((m = /^; FEATURE: (.*)/.exec(l))) ft = m[1].trim(); else if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z = +m[1];
      else if ((m = /^G1 X([-\d.]+) Y([-\d.]+)(.*)$/.exec(l))) { const nx = +m[1], ny = +m[2]; if (/ E[\d.]/.test(m[3])) { if (ft === 'Top surface' && z > 2) tops++; if (ob && Math.abs(z - 10) < 0.01) { const p = per[ob] || (per[ob] = { wall: 0, fill: 0 }); const d = Math.hypot(nx - x, ny - y); if (/wall/i.test(ft)) p.wall += d; else if (ft === 'Sparse infill') p.fill += d; } } x = nx; y = ny; } });
    const blocks = Object.values(per), walls = blocks.map((b) => b.wall).sort((a, b) => a - b), fills = blocks.map((b) => b.fill).sort((a, b) => a - b);
    check('...it slices: 25 blocks at 10 mm up, the walls laid from one loop\'s length to about five times it, the infill from the thinnest to several times it, no top surface',
      [/layers/i.test(wRead), blocks.length, walls[24] / walls[0] > 3.5 && walls[24] / walls[0] < 5.2, fills[24] / fills[0] > 2.5, tops], [true, 25, true, true, 0]);
  }

  check('no page error', errors, []);
  await browser.close(); if (served.srv && served.srv.close) served.srv.close();
  process.exit(check.report() ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
