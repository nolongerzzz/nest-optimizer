#!/usr/bin/env node
/* A wall plate's pattern, headless: nso_wallpattern.js measuring plates that nso_wallplate.js made on the vendored kernel,
   so what is measured can be held against what was drawn.
     node tools/nso_wallpattern_test.js        exit 0 = every gate held

   1. the plate the workshop prints - 250 x 220 x 5, 5.1 x 15.1 slots staggered 32 x 23, shell body, round edge, corner
      screws 8 in on 5 mm posts - measured off its mesh gives the same numbers as its drawing: size, thickness, every one of
      its slots' middles, slot size to 0.01, pitches, stagger, the screws and their bore under the countersink, the posts
   2. the same holds for a solid grid plate with no posts (front and back cannot be told apart, and it says so)
   3. it does not matter how the mesh lies: back up or back down, turned a quarter (slots on their sides), stood on edge
      - never mirrored
   4. toSpec gives a Plate part spec whose own layout puts every slot where the pattern has it (exact); a plate with a slot
      switched off comes back with that slot off
   5. through a .3mf and back (nso-3mf.js writes, nso-3mf-read.js reads) the measurement is the same
   6. what is not a plate is refused in words: a block, a plate with no slots */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const WP = require('../nso_wallplate.js');
const PT = require('../nso_wallpattern.js');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const same = (A, B, tol) => A.length === B.length && A.every(a => B.some(b => near(a[0], b[0], tol) && near(a[1], b[1], tol)));
/* a soup with its axes moved: f(x, y, z) -> [x, y, z] */
const moved = (soup, f) => { const o = new Float32Array(soup.length); for (let i = 0; i < soup.length; i += 3) { const p = f(soup[i], soup[i + 1], soup[i + 2]); o[i] = p[0]; o[i + 1] = p[1]; o[i + 2] = p[2]; } return o; };

const SHOP = { w: 250, h: 220, thick: 5, edge: 'round', edgeR: 0.5, body: 'shell', face: 1.5, rim: 1.7,
  holes: { w: 5.1, l: 15.1, px: 32, py: 23, layout: 'stagger' }, screws: { mode: 'corners', d: 4.2, head: 8.5, csink: true, inset: 8, standoff: 5, postD: 11 } };

(async () => {
  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'vendor', 'manifold', 'manifold.js')).href);
  const wasm = await (mod.default || mod)();
  wasm.setup();

  console.log('1. the workshop plate: measured = drawn');
  const made = WP.make(wasm, SHOP);
  check('made', made.ok, made.ok ? made.text : made.reason);
  if (!made.ok) process.exit(1);
  const drawn = PT.fromLayout(made.layout).pattern, soup = made.parts[0].soup;
  const t0 = Date.now(), M = PT.measure(soup), ms = Date.now() - t0;
  check('measured', M.ok, M.ok ? PT.describe(M.pattern) + ' (' + ms + ' ms)' : M.reason);
  const p = M.pattern;
  check('250 x 220 x 5', near(p.w, 250, 0.01) && near(p.h, 220, 0.01) && near(p.thick, 5, 0.01));
  check('the slot is 5.1 x 15.1 to 0.01', near(p.slot.w, 5.1, 0.01) && near(p.slot.l, 15.1, 0.01), p.slot.w + ' x ' + p.slot.l);
  check('every slot where the drawing has it (' + drawn.slots.length + ')', same(p.slots, drawn.slots, 0.01), p.slots.length + ' measured');
  check('32 across, 23 up, staggered', p.px === 32 && p.py === 23 && p.layout === 'stagger', p.px + ' / ' + p.py + ' / ' + p.layout);
  check('4 screws where drawn, bore 4.2 (not the 8.5 countersink)', same(p.screws, drawn.screws, 0.01) && near(p.screwD, 4.2, 0.02), p.screwD + '');
  check('screws 8 in, 234 across, 204 up', near(p.inset, 8, 0.01) && near(p.across, 234, 0.01) && near(p.rows, 204, 0.01));
  check('5 mm posts, 11 across', near(p.standoff, 5, 0.01) && near(p.postD, 11, 0.05), p.standoff + ' / ' + p.postD);
  check('the drawing\'s own pattern says the same', drawn.px === 32 && drawn.py === 23 && drawn.layout === 'stagger' && drawn.rows === 204 && drawn.inset === 8 && drawn.standoff === 5 && drawn.source === 'card' && p.source === 'measured');
  check('in words', /250 x 220 x 5 mm, \d+ slots 5\.1 x 15\.1 every 32 across and 23 up, staggered, 4 screws Ø4\.2 234 x 204 apart \(8 in\), 5 mm posts/.test(PT.describe(p)), PT.describe(p));

  console.log('2. a solid grid plate, no posts');
  {
    const r = WP.make(wasm, {}), d = PT.fromLayout(r.layout).pattern, m = PT.measure(r.parts[0].soup);
    check('measured = drawn: slots, 10 x 20 grid, screws', r.ok && m.ok && same(m.pattern.slots, d.slots, 0.01) && m.pattern.px === 10 && m.pattern.py === 20 && m.pattern.layout === 'grid' && same(m.pattern.screws, d.screws, 0.01), m.ok ? PT.describe(m.pattern) : m.reason);
    check('no posts: 0 standoff, and it says front and back cannot be told apart', m.ok && m.pattern.standoff === 0 && m.pattern.notes.some(n => /cannot be told apart/.test(n)));
    const none = WP.make(wasm, { screws: { mode: 'none' } }), mn = PT.measure(none.parts[0].soup);
    check('no screws at all: still measured, 0 screws', mn.ok && mn.pattern.screws.length === 0 && mn.pattern.rows === 0 && mn.pattern.slots.length === d.slots.length + (mn.pattern.slots.length - d.slots.length), mn.ok ? PT.describe(mn.pattern) : mn.reason);
  }

  console.log('3. however the mesh lies');
  {
    /* nso_wallplate.js makes the plate face down (posts up); a slot is switched off so a mirror would show */
    const key = made.layout.holes.filter(h => h.status === 'on').sort((a, b) => (b.x - a.x) || (b.y - a.y))[0];
    const lop = WP.make(wasm, Object.assign({}, SHOP, { holes: Object.assign({}, SHOP.holes, { off: [key.key] }) }));
    const want = PT.fromLayout(lop.layout).pattern.slots, s = lop.parts[0].soup;
    const ways = {
      'as made (back up)': s,
      'turned over (back down)': moved(s, (x, y, z) => [-x, y, -z]),
      'a quarter turn (slots on their sides)': moved(s, (x, y, z) => [-y, x, z]),
      'stood on its edge': moved(s, (x, y, z) => [x, -z, y]),
      'moved off to one side': moved(s, (x, y, z) => [x + 300, y - 40, z + 12])
    };
    for (const name of Object.keys(ways)) {
      const m = PT.measure(ways[name]);
      /* a plate found lying on its side can be stood up either way round: the same plate, or the same plate hung the
         other way up (a half turn) - never its mirror */
      const half = want.map(q => [-q[0], -q[1]]), turned = /quarter|edge/.test(name);
      check(name + ': the same slots, the missing one on the same side' + (turned ? ' (or the plate a half turn round)' : ''), m.ok && (same(m.pattern.slots, want, 0.01) || (turned && same(m.pattern.slots, half, 0.01))) && near(m.pattern.w, 250, 0.01) && near(m.pattern.h, 220, 0.01), m.ok ? m.pattern.slots.length + ' slots, ' + m.pattern.w + ' x ' + m.pattern.h : m.reason);
    }
    const side = PT.measure(ways['a quarter turn (slots on their sides)']);
    check('the quarter turn is said', side.ok && side.pattern.notes.some(n => /turned so the slots stand up/.test(n)));
  }

  console.log('4. back to a Plate part spec');
  {
    const r = PT.toSpec(p, WP);
    check('a spec comes back, exact', r.ok && r.exact === true, r.ok ? JSON.stringify(r.spec.holes) : r.reason);
    const L = r.ok ? WP.layout(r.spec) : null;
    check('its layout has the same slots and screws', L && L.ok && same(PT.fromLayout(L).pattern.slots, p.slots, 0.01) && same(PT.fromLayout(L).pattern.screws, p.screws, 0.01));
    const key = made.layout.holes.filter(h => h.status === 'on')[7];
    const lop = WP.make(wasm, Object.assign({}, SHOP, { holes: Object.assign({}, SHOP.holes, { off: [key.key] }) }));
    const ml = PT.measure(lop.parts[0].soup), rl = PT.toSpec(ml.pattern, WP);
    check('a plate with one slot off: exact, with that slot off in the spec', rl.ok && rl.exact && rl.spec.holes.off.length === 1 && rl.spec.holes.off[0] === key.key, rl.ok ? JSON.stringify(rl.spec.holes.off) : rl.reason);
    const free = JSON.parse(JSON.stringify(p)); free.slots.push([3.3, 7.7]);
    const rf = PT.toSpec(Object.assign(free, PT.grid(free.slots)), WP);
    check('slots off the grid: said, no spec', !rf.ok && /not on one grid/.test(rf.reason), rf.reason || '');
  }

  console.log('5. through a .3mf');
  {
    const W3 = require('../nso-3mf.js'), R3 = require('../nso-3mf-read.js');
    const verts = Array.from(soup), tris = verts.map((_, i) => i).filter(i => i < soup.length / 3);
    const built = await W3.build3MF({ objects: [{ name: 'Wall plate 1', vertices: verts, triangles: tris }], plateName: 'x' });
    const back = await R3.parse3MF(new Uint8Array(built.bytes));
    const m = PT.measure(back.objects[0].positions);
    check('written and read back, it measures the same', m.ok && same(m.pattern.slots, p.slots, 0.01) && near(m.pattern.slot.w, 5.1, 0.01) && near(m.pattern.slot.l, 15.1, 0.01) && m.pattern.px === 32 && m.pattern.py === 23 && near(m.pattern.standoff, 5, 0.01), m.ok ? PT.describe(m.pattern) : m.reason);
  }

  console.log('6. refusals');
  {
    const cube = wasm.Manifold.cube([40, 40, 40]).getMesh(), cs = new Float32Array(cube.triVerts.length * 3);
    for (let i = 0; i < cube.triVerts.length; i++) for (let k = 0; k < 3; k++) cs[i * 3 + k] = cube.vertProperties[cube.triVerts[i] * cube.numProp + k];
    const a = PT.measure(cs);
    check('a block is not a plate', !a.ok && /does not look like a plate/.test(a.reason), a.reason);
    const blank = WP.make(wasm, { holes: { on: false } }), b = PT.measure(blank.parts[0].soup);
    check('a plate with no slots: only its round holes, said', !b.ok && /no slots were found - only 4 round holes/.test(b.reason), b.reason);
    check('nothing at all', !PT.measure(new Float32Array(0)).ok && !PT.fromLayout(null).ok);
  }

  console.log(fails ? '\n' + fails + ' FAILED' : '\nall gates held');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
