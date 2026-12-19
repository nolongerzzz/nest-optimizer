#!/usr/bin/env node
/* The wall bar, headless: nso_wallbar.js made to a plate's measured pattern, the PLATE PUT ON a tab bar (held high, pushed
   back over the tabs, dropped), a CRADLE hung on that plate over the tab bar and over a backer, all on the vendored
   Manifold kernel.
     node tools/nso_wallbar_test.js        exit 0 = every gate held

   1. the plan on the workshop plate (shell, 5.1 x 15.1 slots staggered 32 x 23, 5 mm posts): a bar 209 x 40 x 20.8 at the
      top, its back 26 behind the plate's face (16 mm strips + 5 mm posts); seven slots of the top row can take a tab
   2. the solids: closed; lying on its back, the tabs standing up (29.2 tall); a backer is 20.8
   3. the plate on a tab bar: held 5.5 high and pushed back over the tabs it touches nothing; dropped it touches nothing;
      hanging, it cannot come forward (the catches), go back (the bar) or down (the tabs)
   4. a cradle on that plate, its columns left without tabs: going in held high, dropping and hung, it touches neither the
      bar nor its tabs - the pockets take its hooks
   5. a backer at the bottom: the cradle's lowest hooks clear it; the plate pushed back lands on it
   6. the fields: a mirrored pair; the depth from the strips; refusals in words
   7. the HEADER RAIL made for the plate (nso_wallstrip.js, o.pattern): its pad and tabs hold the top plate the same way -
      the plate goes on and drops touching nothing, cannot come forward or back, a cradle hangs over it; plain without a
      plate; on its back
   8. the BOTTOM RAIL made for the plate: a pad with pockets behind the top plate's bottom - the plate lands on it pushed
      back, the cradle's lowest hooks clear it */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const WP = require('../nso_wallplate.js');
const PT = require('../nso_wallpattern.js');
const WB = require('../nso_wallbar.js');
const WC = require('../nso_wallcradle.js');
const WS = require('../nso_wallstrip.js');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;
function closed(s) {
  const key = i => s[i] + ',' + s[i + 1] + ',' + s[i + 2], E = new Map();
  for (let t = 0; t < s.length; t += 9) { const v = [key(t), key(t + 3), key(t + 6)]; for (let k = 0; k < 3; k++) { const e = v[k] + '|' + v[(k + 1) % 3]; E.set(e, (E.get(e) || 0) + 1); } }
  let bad = 0;
  for (const [e, n] of E) { const [a, b] = e.split('|'); if (n !== 1 || (E.get(b + '|' + a) || 0) !== 1) bad++; }
  return bad;
}
const SHOP = { w: 250, h: 220, thick: 5, edge: 'round', edgeR: 0.5, body: 'shell', face: 1.5, rim: 1.7,
  holes: { w: 5.1, l: 15.1, px: 32, py: 23, layout: 'stagger' }, screws: { mode: 'corners', d: 4.2, head: 8.5, csink: true, inset: 8, standoff: 5, postD: 11 } };

(async () => {
  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'vendor', 'manifold', 'manifold.js')).href);
  const wasm = await (mod.default || mod)();
  wasm.setup();
  const M = wasm.Manifold;
  const solidOf = soup => { const n = soup.length / 3, tri = new Uint32Array(n); for (let i = 0; i < n; i++) tri[i] = i; const mesh = new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(soup), triVerts: tri }); mesh.merge(); return new M(mesh); };
  const plateMade = WP.make(wasm, SHOP), pat = PT.measure(plateMade.parts[0].soup).pattern, plate = solidOf(plateMade.parts[0].soup);
  const hit = (a, b) => a.intersect(b).volume();
  /* a bar back where it goes: the plate's frame (face down: z = 0 its front, +z to the wall) */
  const back = part => solidOf(part.soup).translate([part.origin[0] - part.shift, part.origin[1], part.origin[2]]).rotate([0, 180, 0]);
  /* the plate moved: up `lift`, forward (away from the wall) `out` */
  const plateAt = (lift, out) => plate.translate([0, lift || 0, -(out || 0)]);

  console.log('1. the plan');
  const P = WB.plan({}, pat, {});
  check('plans against the measured plate', P.ok, P.ok ? '' : P.reason);
  check('209 long (250 less a 40 strip, less 1), 40 high, 20.8 deep (16 strip + 5 posts - 0.2)', P.len === 209 && P.high === 40 && near(P.depth, 20.8, 1e-9));
  check('at the top: 110 down to 70; its front 0.2 behind the plate, its back 26 from the face', P.y1 === 110 && P.y0 === 70 && near(P.z0, 5.2, 1e-9) && near(P.z1, 26, 1e-9));
  check('seven slots of the top row can take a tab, wall view 96 to -96', P.cand.map(q => q.wall).join() === '96,64,32,0,-32,-64,-96', P.cand.map(q => q.wall).join());
  check('the plate drops 5.5 (the Hook part\'s catch) onto them', P.drop === 5.5);

  console.log('2. the solids');
  const R = WB.make(wasm, {}, pat, { click: 0 });
  check('made', R.ok, R.ok ? R.text : R.reason);
  if (!R.ok) process.exit(1);
  check('closed', closed(R.parts[0].soup) === 0);
  check('lying on its back, the tabs standing up: 29.2 tall (20.8 + 5.2 + 0.2 + 3)', near(R.parts[0].size.z, 29.2, 0.01) && near(R.parts[0].size.x, 209, 0.01), JSON.stringify(R.parts[0].size));
  const bk = WB.make(wasm, { at: 'bottom', tab: false }, pat, {});
  check('a backer at the bottom: no tabs, 20.8 tall, pockets behind the 13 slots it covers', bk.ok && near(bk.parts[0].size.z, 20.8, 0.01) && bk.info.tabs[0] === 0 && bk.info.pockets === 13 && /a backer/.test(bk.text), bk.ok ? bk.text : bk.reason);

  /* the cradle's top-row columns: x -96 and -64 here (wall view 96 and 64); the tabs in the five others */
  const cradleTabs = [32, 0, -32, -64, -96];
  const TB = WB.make(wasm, { tabs: cradleTabs }, pat, { click: 0 }), bar = back(TB.parts[0]);

  console.log('3. the plate on a tab bar');
  {
    check('five tabs, where they were picked', TB.ok && TB.parts[0].tabs.join() === cradleTabs.join(), TB.parts[0].tabs.join());
    let push = 0, drop = 0;
    for (let out = 20; out >= 0; out -= 0.5) push = Math.max(push, hit(bar, plateAt(5.5, out)));
    for (let lift = 5.5; lift >= 0; lift -= 0.25) drop = Math.max(drop, hit(bar, plateAt(lift, 0)));
    /* the slot's round end sits right on the tab (that is what it hangs from): touching faces, which the kernel reports as
       hundredths of a mm³; a tab actually in the plate is whole mm³ (the gates after) */
    check('held 5.5 high and pushed back over the tabs, the plate touches nothing', push < 0.1, push.toExponential(1));
    check('dropped, it touches nothing; hanging, nothing', drop < 0.1 && hit(bar, plateAt(0, 0)) < 0.1, drop.toExponential(1));
    check('it cannot come forward: 0.5 out, the catches are in its face', hit(bar, plateAt(0, 0.5)) > 5, hit(bar, plateAt(0, 0.5)).toFixed(2) + ' mm³');
    check('it cannot go back: 0.5 in, it is in the bar', hit(bar, plateAt(0, -0.5)) > 50, hit(bar, plateAt(0, -0.5)).toFixed(1) + ' mm³');
    check('it cannot go down: 0.5 lower, the tabs are in the slots\' ends', hit(bar, plateAt(-0.5, 0)) > 3, hit(bar, plateAt(-0.5, 0)).toFixed(2) + ' mm³');
    const lone = WB.make(wasm, { tabs: [0] }, pat, {});
    check('one tab alone still holds it forward', lone.ok && hit(back(lone.parts[0]), plateAt(0, 0.5)) > 0.5);
  }

  /* a cradle (no click) put on the plate as tools/nso_wallcradle_test.js does: the plate's frame, slot (-96, 92) */
  const cr = WC.make(wasm, { make: 'one' }, pat, { click: 0 });
  const crSolid = solidOf(cr.parts[0].soup).translate([cr.parts[0].origin[0] - cr.parts[0].shift, cr.parts[0].origin[1], 0]);
  const slot = [-96, 92];
  const cradleAt = (lift, out) => crSolid.rotate([0, 90, 0]).translate([slot[0] - cr.plan.blade / 2, slot[1] - pat.slot.l / 2 + (lift || 0), -(out || 0)]);

  console.log('4. a cradle over the tab bar');
  {
    check('the cradle hangs in -96 and -64 (no tabs there)', cr.ok && WB.plan({ tabs: cradleTabs }, pat, {}).sets[0].tabs.every(q => q.x !== -96 && q.x !== -64));
    let worst = 0;
    for (let out = 12; out >= 0; out -= 1) worst = Math.max(worst, hit(bar, cradleAt(5.5, out)));
    for (let lift = 5.5; lift >= 0; lift -= 0.5) worst = Math.max(worst, hit(bar, cradleAt(lift, 0)));
    check('going in held 5.5 high, dropping and hung, the cradle touches neither the bar nor its tabs', worst < 0.01, worst.toExponential(1));
    check('and hung it still clears the plate', hit(plate, cradleAt(0, 0)) < 0.3);
    const full = WB.make(wasm, {}, pat, {});
    check('a tab left in a cradle column is in the way (so the picker matters)', hit(back(full.parts[0]), cradleAt(0, 0)) > 1, hit(back(full.parts[0]), cradleAt(0, 0)).toFixed(2) + ' mm³');
  }

  console.log('5. a backer at the bottom');
  {
    const B = back(bk.parts[0]);
    let worst = 0;
    for (let out = 12; out >= 0; out -= 1) worst = Math.max(worst, hit(B, cradleAt(5.5, out)));
    for (let lift = 5.5; lift >= 0; lift -= 0.5) worst = Math.max(worst, hit(B, cradleAt(lift, 0)));
    check('the cradle\'s lowest hooks go in, drop and hang in its pockets, touching nothing', worst < 0.01, worst.toExponential(1));
    check('the plate pushed back 0.5 lands on it', hit(B, plateAt(0, -0.5)) > 50, hit(B, plateAt(0, -0.5)).toFixed(1) + ' mm³');
    check('the plate as it hangs touches it nowhere', hit(B, plateAt(0, 0)) < 0.01);
  }

  console.log('6. the fields');
  {
    const pr = WB.make(wasm, { make: 'pair', tabs: cradleTabs }, pat, {});
    check('Pair: Bar A and Bar B, B\'s tabs mirrored', pr.ok && pr.parts.map(p => p.label).join() === 'Bar A,Bar B' && pr.parts[1].tabs.join() === '96,64,32,0,-32' && pr.parts.every(p => closed(p.soup) === 0), pr.ok ? pr.parts[1].tabs.join() : pr.reason);
    const d = WB.plan({ stripD: 20, stripW: 30 }, pat, {});
    check('strips 20 deep, 30 wide: a 24.8 deep, 219 long bar', d.ok && near(d.depth, 24.8, 1e-9) && d.len === 219);
    const set = WB.plan({ depth: 15, len: 150, high: 30, inset: 5 }, pat, {});
    check('Depth, Length, High and Inset set by hand', set.ok && set.depth === 15 && set.len === 150 && set.y1 === 105 && set.y0 === 75);
    const off = WB.plan({ tab: false }, pat, {});
    check('Tabs off: no tabs, pockets behind every slot it covers', off.ok && off.sets[0].tabs.length === 0 && off.sets[0].pockets.length === off.covers.length);
    const none = WB.plan({ tabs: [] }, pat, {});
    check('nothing picked: a backer, and it says so', none.ok && none.warnings.some(w => /no tab picked/.test(w)));
    const why = s => { const r = WB.plan(s, pat, {}); return r.ok ? '(planned)' : r.reason; };
    check('refused: too shallow for the pockets', /deep: its pockets/.test(why({ depth: 5 })), why({ depth: 5 }));
    check('refused: longer than the plate', /longer than the plate/.test(why({ len: 300 })), why({ len: 300 }));
    check('refused: off the plate', /lie on the plate/.test(why({ inset: 200 })), why({ inset: 200 }));
    check('refused: no plate', /no plate/.test(WB.plan({}, null, {}).reason));
    check('refused: no kernel', /kernel/.test(WB.make(null, {}, pat, {}).reason));
  }

  console.log('7. the header rail');
  {
    const r = WS.make(wasm, { rail: { tabs: cradleTabs } }, { only: 'rail', pattern: pat, hook: { click: 0 } });
    check('made for the plate: five tabs and a pad', r.ok && r.info.railTabs === 5 && r.info.railPad && r.parts.length === 1 && closed(r.parts[0].soup) === 0, r.ok ? JSON.stringify(r.info) : r.reason);
    const RF = WS.railPlate(r.plan, pat, { click: 0 }), q = r.parts[0], R = r.plan.rail, D = r.plan.d, rf = pat.thick + RF.stand;
    check('with a bracket the plate\'s top is 0.5 under the strips\' tops; the rail\'s band reaches it', RF.ok && RF.e === 0.5 && near(RF.high, 39.5, 1e-9));
    check('on its back: 29.2 tall (16 + the 4.8 pad + tabs), 40 high', near(q.size.z, 29.2, 0.01) && near(q.size.y, 40, 0.01), JSON.stringify(q.size));
    /* the rail back in its own frame (z = 0 its wall side), then in the plate's */
    const rail = solidOf(q.soup).translate([q.origin[0] - q.shift, q.origin[1], q.origin[2]]).translate([-R.len / 2, -RF.dy, -(D + rf)]).rotate([0, 180, 0]);
    let push = 0, drop = 0;
    for (let out = 20; out >= 0; out -= 0.5) push = Math.max(push, hit(rail, plateAt(5.5, out)));
    for (let lift = 5.5; lift >= 0; lift -= 0.25) drop = Math.max(drop, hit(rail, plateAt(lift, 0)));
    check('the plate held high, pushed over the rail\'s tabs and dropped, touches nothing', push < 0.1 && drop < 0.1, push.toExponential(1) + ' / ' + drop.toExponential(1));
    check('hanging, it cannot come forward (catches) or go back (the pad)', hit(rail, plateAt(0, 0.5)) > 5 && hit(rail, plateAt(0, -0.5)) > 50, hit(rail, plateAt(0, 0.5)).toFixed(2) + ' / ' + hit(rail, plateAt(0, -0.5)).toFixed(1) + ' mm³');
    let worst = 0;
    for (let out = 12; out >= 0; out -= 1) worst = Math.max(worst, hit(rail, cradleAt(5.5, out)));
    for (let lift = 5.5; lift >= 0; lift -= 0.5) worst = Math.max(worst, hit(rail, cradleAt(lift, 0)));
    check('a cradle goes in, drops and hangs over the rail touching nothing', worst < 0.01, worst.toExponential(1));
    const plain = WS.make(wasm, {}, { only: 'rail' });
    check('without a plate the rail is as before: plain, front face down, 16 tall', plain.ok && plain.info.railTabs === 0 && near(plain.parts[0].size.z, 16, 0.01));
    const off = WS.make(wasm, { rail: { tab: false, pad: false } }, { only: 'rail', pattern: pat });
    check('Tabs and Pad off: plain', off.ok && off.info.railTabs === 0 && !off.info.railPad && near(off.parts[0].size.z, 16, 0.01));
    const nb = WS.make(wasm, { bracket: { on: false }, rail: { tabs: cradleTabs } }, { only: 'rail', pattern: pat, hook: { click: 0 } });
    const RF2 = WS.railPlate(nb.plan, pat, {});
    check('no bracket: the top plate sits by the top screw row; the rail still reaches its top row', nb.ok && nb.info.railTabs === 5 && RF2.ok, nb.ok ? 'e ' + RF2.e : nb.reason);
  }

  console.log('8. the bottom rail');
  {
    const r = WS.make(wasm, { rail: { bottom: true, make: 'bottom' } }, { only: 'rail', pattern: pat, hook: { click: 0 } });
    check('made for the plate: a pad with pockets, no tabs, on its back (16 + 4.8 = 20.8)', r.ok && r.parts.length === 1 && r.info.bottomPad && closed(r.parts[0].soup) === 0 && near(r.parts[0].size.z, 20.8, 0.01), r.ok ? JSON.stringify(r.parts[0].size) : r.reason);
    const RF = WS.railPlate(r.plan, pat, {}, 'bottom'), q = r.parts[0], R = r.plan.rail, D = r.plan.d, rf = pat.thick + RF.stand;
    const low = solidOf(q.soup).translate([q.origin[0] - q.shift, q.origin[1], q.origin[2]]).translate([-R.len / 2, -RF.dy, -(D + rf)]).rotate([0, 180, 0]);
    check('the plate as it hangs touches it nowhere; pushed back 0.5 its bottom lands on it', hit(low, plateAt(0, 0)) < 0.01 && hit(low, plateAt(0, -0.5)) > 50, hit(low, plateAt(0, -0.5)).toFixed(1) + ' mm³');
    let worst = 0;
    for (let out = 12; out >= 0; out -= 1) worst = Math.max(worst, hit(low, cradleAt(5.5, out)));
    for (let lift = 5.5; lift >= 0; lift -= 0.5) worst = Math.max(worst, hit(low, cradleAt(lift, 0)));
    check('the cradle\'s lowest hooks go in, drop and hang in its pockets', worst < 0.01, worst.toExponential(1));
    check('its band is the plate\'s bottom 50 mm', near(RF.bar.y0, -110, 1e-9) && near(RF.bar.y1, -60, 1e-9));
  }

  console.log(fails ? '\n' + fails + ' FAILED' : '\nall gates held');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
