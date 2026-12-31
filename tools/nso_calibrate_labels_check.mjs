#!/usr/bin/env node
/*
 * print:calibrate-labels - A TEST PRINTS WHAT IT SAYS (the owner, 2026-12-29: "I can't trust any of our calibration tests"). In the real
 * page, with a shipped foaming-TPU preset (flow 0.52, the case that found the misses): each test is put on the plate and sliced, and the
 * G-code is read back - the temperature, flow, fan, speed, K or retraction of every band and piece against its label. Not read here: fuzzy
 * skin, clarity, ironing, waves, wave stair, step-back limit, nonplanar domes, torture.
 */
import { chromium } from 'playwright';
import { serveRoot, routeCdn, launchOpts } from './cth-test/browser-lib.mjs';

const FIL = 'preset-tpu-siraya-tech-tpu-air-270c-65a', RATIO = 0.52, LINE = 0.0754, FIRST_LINE = 0.0914, FIL_AREA = 2.405;
const TESTS = ['bed', 'qtemp', 'first', 'firstfan', 'qflow', 'qtop', 'fan', 'maxflow', 'wallout', 'wallin', 'smallperim', 'retract', 'retract:cones', 'pa', 'pa:lines', 'efoot'];
/* Cooling: full part's layers from the third up, as its defaults lay them (3 solid at the bottom, then 5 sparse and 3 solid, 3 times):
   S solid, s sparse, B a bridge over sparse */
const COOL_LAYERS = 'S' + ('sssssBSS').repeat(3);
let passed = 0, failed = 0;
const check = (name, ok, got) => { if (ok) passed++; else failed++; console.log((ok ? '  ok    ' : '  FAIL  ') + name + (ok ? '' : '  ' + got)); };

/* every move of the print body: what was on (temperatures, fan, K, object) and what it laid */
function moves(g) {
  const out = []; let x = 0, y = 0, z = 0, F = 0, ft = '', body = false, nt = null, bt = null, fan = 0, K = null, ob = null, m;
  for (const l of g.split('\n')) {
    if (l.includes('MACHINE_END_GCODE_START')) break;
    if ((m = /^M10[49] S(\d+)/.exec(l))) nt = +m[1];
    if ((m = /^M1[49]0 S(\d+)/.exec(l))) bt = +m[1];
    if ((m = /^M106 (?:P1 )?S([\d.]+)/.exec(l))) fan = Math.round(+m[1] / 2.55);
    if (l.startsWith('M107')) fan = 0;
    if ((m = /^M900 K([\d.]+)/.exec(l))) K = +m[1];
    if (l.includes('MACHINE_START_GCODE_END')) body = true;
    if ((m = /^; start printing object, unique label id: (\d+)/.exec(l))) ob = +m[1];
    if (l.startsWith('; stop printing object')) ob = null;
    if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z = +m[1];
    if (l.startsWith('; FEATURE:')) ft = l.slice(11);
    if (!body || !/^G[0123] /.test(l)) continue;
    const X = /X([-\d.]+)/.exec(l), Y = /Y([-\d.]+)/.exec(l), E = / E(-?[\d.]+)/.exec(l), f = /F([\d.]+)/.exec(l);
    if (f) F = +f[1];
    const nx = X ? +X[1] : x, ny = Y ? +Y[1] : y;
    out.push({ x: nx, d: Math.hypot(nx - x, ny - y), e: E ? +E[1] : 0, v: F / 60, z, ft, nt, bt, fan, K, ob, xy: !!(X || Y) });
    x = nx; y = ny;
  }
  return out;
}
const most = (a) => { const c = new Map(); a.forEach((v) => c.set(v, (c.get(v) || 0) + 1)); return [...c].sort((p, q) => q[1] - p[1]).map((p) => p[0])[0]; };
const near = (a, b, tol) => a != null && Math.abs(a - b) <= tol;
const perMm = (q) => { const L = q.reduce((s, m) => s + m.d, 0); return L ? q.reduce((s, m) => s + m.e, 0) / L : 0; };

/* each band's [label, what the G-code does, do they agree] */
function read(id, bands, g) {
  const ms = moves(g), laid = ms.filter((m) => m.e > 0 && m.xy && m.d > 0), up = laid.filter((m) => m.z > 0.21);
  if (bands[0] && bands[0].fromZ != null) {
    return bands.map((b) => {
      const all = ms.filter((m) => m.z > b.fromZ + 1e-6 && m.z <= b.toZ + 1e-6), s = up.filter((m) => m.z > b.fromZ + 1e-6 && m.z <= b.toZ + 1e-6), v = b.value;
      let got, ok;
      if (id === 'temp' || id === 'qtemp') { got = most(s.map((m) => m.nt)); ok = got === v; }
      else if (id === 'wallout' || id === 'wallin') { got = most(s.filter((m) => m.ft === (id === 'wallout' ? 'Outer wall' : 'Inner wall')).map((m) => Math.round(m.v))); ok = near(got, v, 1); }
      else if (id === 'maxflow') { got = most(s.filter((m) => m.ft === 'Outer wall' && m.d > 5).map((m) => Math.round(m.e * FIL_AREA / (m.d / m.v) * 10) / 10)); ok = near(got, v, 0.15); }
      else if (id === 'pa') { got = most(s.map((m) => m.K)); ok = near(got, v, 1e-6); }
      else if (id === 'retract' || id === 'retcone') {
        /* the retractions past the first layer; 0 mm: none */
        /* one retraction is every negative E between two extrusions: before the wipe, along it and after */
        const r = []; let sum = 0;
        all.filter((m) => m.z > 0.21).forEach((m) => { if (m.e < 0) sum -= m.e; else if (m.e > 0 && sum) { r.push(Math.round(sum * 100) / 100); sum = 0; } });
        got = r.length ? most(r) : 0; ok = near(got, v, 0.011);
      } else { got = 'not read'; ok = false; }
      return [v, got, ok];
    });
  }
  const objs = [...new Set(laid.filter((m) => m.ob != null).map((m) => m.ob))].sort((a, b) => a - b);
  return bands.map((b, i) => {
    const s = laid.filter((m) => m.ob === objs[i]), v = b.value;
    let got = null, ok = false;
    if (id === 'bed') { got = most(laid.map((m) => m.bt)); ok = got === v; }
    else if (id === 'retcone') {
      /* A SET A LENGTH: every hop from one of this set's lines to the next of its lines - cone to cone, foot to tip - retracts the set's own
         length and no other; and there are such hops on most layers (the cones are a travel apart) */
      const r = []; let sum = 0, from = null;
      ms.filter((m) => m.z > 0.21).forEach((m) => {
        if (m.e < 0) sum -= m.e;
        else if (m.e > 0 && m.xy && m.d > 0) { if (sum && from === objs[i] && m.ob === objs[i]) r.push(Math.round(sum * 100) / 100); sum = 0; from = m.ob; }
      });
      const kinds = [...new Set(r)];
      got = kinds.join('/') + ' mm x' + r.length; ok = v === 0 ? r.length === 0 : kinds.length === 1 && near(kinds[0], v, 0.011) && r.length >= 60;   /* (0 mm: no retraction at all) */
    }
    else if (id === 'first') { got = Math.round(perMm(s.filter((m) => m.z < 0.21)) * FIL_AREA / FIRST_LINE / RATIO * 100); ok = near(got, v, 1.5); }
    else if (id === 'flow' || id === 'qflow') { got = Math.round(perMm(s.filter((m) => m.ft === 'Top surface')) * FIL_AREA / LINE * 1000) / 1000; ok = near(got, v, 0.008); }
    else if (id === 'qtop') { got = Math.round(perMm(s.filter((m) => m.ft === 'Top surface')) * FIL_AREA / LINE / RATIO * 100) / 100; ok = near(got, v, 0.02); }
    else if (id === 'fan') {
      /* COOLING: FULL PART - the tile's fan on every layer past the first two, its bridges included; and the layers as the card says: solid,
         then sparse and solid on repeat, each solid group begun by a bridge over the infill */
      const q = s.filter((m) => m.z > 0.41), zs = [...new Set(q.map((m) => m.z))].sort((a, b) => a - b);
      const kind = zs.map((z) => { const f = new Set(q.filter((m) => m.z === z).map((m) => m.ft)); return f.has('Bridge') ? 'B' : f.has('Sparse infill') ? 's' : 'S'; }).join('');
      got = most(q.map((m) => m.fan)) + ' ' + [...new Set(q.filter((m) => m.ft === 'Bridge').map((m) => m.fan))].join() + ' ' + kind;
      ok = got === v + ' ' + v + ' ' + COOL_LAYERS;
    }
    else if (id === 'firstfan') { got = most(s.filter((m) => m.z < 0.21).map((m) => m.fan)); ok = near(got, v, 1); }
    else if (id === 'paline') { got = most(s.filter((m) => m.z > 0.5).map((m) => m.K)); ok = got == null || near(got, v, 1e-6); }
    else if (id === 'smallperim') { got = most(s.filter((m) => m.ft === 'Outer wall' && m.z > 0.21).map((m) => Math.round(m.v))); ok = near(got, 60 * v / 100, 1); }
    else if (id === 'efoot') {
      const q = s.filter((m) => m.z < 0.21 && m.ft === 'Outer wall'); got = q.length ? Math.max(...q.map((m) => m.x)) - Math.min(...q.map((m) => m.x)) : null;
      ok = got != null;
    }
    return [v, got, ok];
  });
}

const served = await serveRoot();
const browser = await chromium.launch(launchOpts());
const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
routeCdn(page); page.on('dialog', (d) => d.accept());
await page.goto(served.base + '/index.html', { waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready');
await page.evaluate(() => { localStorage.clear(); });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready');
await page.evaluate(() => { const m = document.getElementById('menu-supports'); m.open = true; m.dispatchEvent(new Event('toggle')); });
await page.waitForFunction(() => window.NSO_Print && window.NSO_Calibrate && window.NSO_Print.card.state().template);
await page.click('#print-mode-cal');
await page.evaluate((f) => { const e = document.getElementById('cal-filament'); e.value = f; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, FIL);
await page.waitForTimeout(800);
await page.evaluate(() => document.querySelectorAll('details.cal-sec').forEach((d) => { d.open = true; }));

for (const entry of TESTS) {
  /* 'pa:lines': the test with its Shape set (and put back after) */
  const [tid, shape] = entry.split(':'), id = shape === 'lines' ? 'paline' : shape === 'cones' ? 'retcone' : tid;
  if (shape) await page.evaluate(([t, v]) => { const e = document.getElementById('cal-' + t + '-shape'); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, [tid, shape]);
  const put = await page.evaluate(async (i) => { const r = await window.NSO_Calibrate.card.putOnPlate(i); return r && { ok: r.ok, reason: r.reason }; }, tid);
  await page.waitForFunction(() => !window.NSO_Calibrate.card.busy(), null, { timeout: 60000 });
  if (!put || !put.ok) { check(id + ': goes on the plate as it comes', false, put && put.reason); continue; }
  await page.click('#btn-sup-all'); await page.waitForTimeout(500);
  await page.waitForFunction(() => !window.NSO_Print.card.state().busy, null, { timeout: 300000 });
  if (!(await page.evaluate(() => window.NSO_Print.card.fresh()))) { check(id + ': slices', false, await page.evaluate(() => document.getElementById('slice-readout').textContent)); continue; }
  const out = await page.evaluate(async (i) => {
    const d = await window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes()).read('Metadata/plate_1.gcode');
    const st = Object.values(JSON.parse(localStorage.getItem('nso.calibration.v1') || '{}'));
    const p = st.map((r) => r.progress && r.progress[i] && r.progress[i].params).filter(Boolean)[0] || null;
    return { g: new TextDecoder().decode(d), p };
  }, tid);
  /* the bands as the card planned them */
  const bands = await page.evaluate(([i, p]) => window.NSO_Calibrate.card.bands(i, p), [tid, out.p]);
  const rows = read(id, bands || [], out.g), bad = rows.filter((r) => !r[2]);
  check(id + ': ' + rows.length + ' labels, each as the G-code prints it', rows.length > 0 && !bad.length, JSON.stringify(bad.map((r) => ({ label: r[0], printed: r[1] }))) );
  if (shape) await page.evaluate((t) => { const e = document.getElementById('cal-' + t + '-shape'); e.selectedIndex = 0; e.dispatchEvent(new Event('change', { bubbles: true })); }, tid);
}
/* A PRESET IS IN THE FILE, not only in the rows: a shipped one and an imported one, sliced (2026-12-29: the slice worker did not load the
   shipped presets, and a preset's slice said Generic PLA with PLA's fan and speeds) */
const imported = await page.evaluate(async () => (await window.nsoCustomFilaments.importFile(new TextEncoder().encode(JSON.stringify({
  filament_settings_id: ['Check TPU'], filament_type: ['TPU'], nozzle_temperature: ['250'], fan_max_speed: ['60'], fan_min_speed: ['60'],
  initial_layer_speed: ['45'], outer_wall_speed: ['60'], different_settings_to_system: ['initial_layer_speed;outer_wall_speed'] })), 'check.json'))[0]);
for (const [fil, name] of [[FIL, 'Siraya Tech TPU Air 270C 65A'], [imported, 'Check TPU']]) {
  await page.evaluate((f) => { const e = document.getElementById('cal-filament'); e.value = f; e.dispatchEvent(new Event('change', { bubbles: true })); }, fil);
  await page.waitForTimeout(800);
  await page.evaluate(async () => window.NSO_Calibrate.card.putOnPlate('qflow'));
  await page.waitForFunction(() => !window.NSO_Calibrate.card.busy(), null, { timeout: 60000 });
  await page.click('#btn-sup-all'); await page.waitForTimeout(500);
  await page.waitForFunction(() => !window.NSO_Print.card.state().busy, null, { timeout: 300000 });
  const got = await page.evaluate(async () => {
    if (!window.NSO_Print.card.fresh()) return { readout: document.getElementById('slice-readout').textContent };
    const d = await window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes()).read('Metadata/project_settings.config'), j = JSON.parse(new TextDecoder().decode(d));
    return Object.fromEntries(['filament_settings_id', 'filament_type', 'fan_max_speed', 'initial_layer_speed', 'outer_wall_speed'].map((k) => [k, String([].concat(j[k])[0])]));
  });
  check(name + ': the file says the preset, its fan and its speeds', got.filament_settings_id === name && got.filament_type === 'TPU' && got.fan_max_speed === '60' &&
    got.initial_layer_speed === '45' && got.outer_wall_speed === '60', JSON.stringify(got));
}
await browser.close();
await served.close?.();
console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
