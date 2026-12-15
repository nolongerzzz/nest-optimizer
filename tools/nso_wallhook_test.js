#!/usr/bin/env node
/* The wall hook, headless: nso_wallhook.js made to a plate's pattern and then PUT IN that plate, both on the vendored
   Manifold kernel.
     node tools/nso_wallhook_test.js        exit 0 = every gate held

   The plate is the workshop's: 250 x 220 x 5, shell body (a 1.7 wall round each slot), 5.1 x 15.1 round-ended slots
   staggered 32 x 23, on 5 mm posts. Its pattern is MEASURED off its mesh, as an imported .3mf's would be.

   1. the plan: a 4.7 blade (5.1 less 0.2 each side) that seats 1.56 above the slot's round bottom, a neck that leaves the
      catch to spare, the peg 46 down (two rows on a stagger), the click placed under the slot's wall
   2. the solid: closed, 4.7 thick on its side, as long and tall as the plan says
   3. IN THE PLATE, with no click: held `catch` high it goes straight in touching nothing, all the way; it drops touching
      nothing; seated it touches nothing; and from there it cannot come forward (the tab), go down (the neck on the slot),
      or sideways. It lifts back out the way it went in.
   4. with the click: seated, the bump is clear (it is under the wall, in the hollow); half way down it is in the wall by
      the click - that is the snap
   5. it fits the room behind the plate: the tab and the bump stay inside the 5 mm the posts leave
   6. a solid plate (no wall to click under): the click rubs, and says so; a grid plate's peg is one row down; a plate
      with no posts warns how much room the tab needs
   7. refusals in words: no plate, a catch too long for the slot */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const WP = require('../nso_wallplate.js');
const PT = require('../nso_wallpattern.js');
const WH = require('../nso_wallhook.js');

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

  const plateMade = WP.make(wasm, SHOP);
  const pat = PT.measure(plateMade.parts[0].soup).pattern;
  const plate = solidOf(plateMade.parts[0].soup);
  /* a slot with another 46 below it in the same column */
  const slot = pat.slots.filter(s => pat.slots.some(q => near(q[0], s[0], 0.01) && near(q[1], s[1] - 46, 0.01))).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  /* the hook's (a, b, c) in the plate's mesh: the plate lies face down (front z = 0, back z = 5, posts up), so
     x = slot middle - blade / 2 + c, y = slot bottom + b, z = -a */
  const place = (r, lift, out) => solidOf(r.parts[0].soup).translate([r.parts[0].origin[0], r.parts[0].origin[1], 0]).rotate([0, 90, 0])
    .translate([slot[0] - r.plan.blade / 2, slot[1] - pat.slot.l / 2 + (lift || 0), -(out || 0)]);
  const hit = (a, b) => a.intersect(b).volume();

  console.log('1. the plan');
  const P = WH.plan({}, pat);
  check('plans against the measured plate', P.ok, P.ok ? '' : P.reason);
  check('a 4.7 blade seating 1.56 above the slot\'s round bottom', near(P.blade, 4.7, 1e-9) && near(P.seat, 1.56, 0.01), P.blade + ' / ' + P.seat.toFixed(3));
  check('neck = the slot\'s straight 11.98 less the 5.5 catch and the fit: 6.28', near(P.neck, 15.1 - 2 * P.seat - 5.5 - 0.2, 1e-9) && near(P.neck, 6.28, 0.01), P.neck.toFixed(3));
  check('the peg is 46 down (two rows of 23 on a stagger)', P.col === 46 && P.peg && near(P.peg.b1 - P.peg.b0, P.neck - 0.4, 1e-9));
  check('the click is placed under the slot\'s 1.7 wall', P.clickAt === 'under' && P.bump && near(P.bump[2][1], -1.85, 1e-9) && P.bump[0][1] >= P.seat - 5.5 - 1e-9, JSON.stringify(P.bump));
  check('no warnings', P.warnings.length === 0, P.warnings.join('; '));

  console.log('2. the solid');
  const R = WH.make(wasm, {}, pat);
  check('made', R.ok, R.ok ? R.text : R.reason);
  if (!R.ok) process.exit(1);
  {
    const s = R.parts[0].size;
    check('closed, 4.7 thick on its side, ' + s.x.toFixed(1) + ' x ' + s.y.toFixed(1), closed(R.parts[0].soup) === 0 && near(s.z, 4.7, 0.01) && near(s.x, P.size.a, 0.05) && near(s.y, P.size.b, 0.05), JSON.stringify(P.size));
    check('it reaches 29 in front of the plate and 8.2 behind its face', near(P.bounds.a1, 29, 1e-9) && near(P.bounds.a0, -8.2, 1e-9));
  }

  console.log('3. in the plate, no click');
  {
    const r = WH.make(wasm, { click: 0 }, pat), C = 5.5;
    let worstIn = 0, worstDrop = 0;
    for (let out = 12; out >= 0; out -= 0.5) worstIn = Math.max(worstIn, hit(plate, place(r, C, out)));
    for (let lift = C; lift >= 0; lift -= 0.25) worstDrop = Math.max(worstDrop, hit(plate, place(r, lift, 0)));
    check('held 5.5 high it goes straight in, touching nothing all the way', worstIn < 0.01, worstIn.toExponential(2) + ' mm³ at worst');
    check('it drops touching nothing', worstDrop < 0.01, worstDrop.toExponential(2) + ' mm³ at worst');
    const seated = place(r, 0, 0);
    check('seated it touches nothing', hit(plate, seated) < 0.01);
    check('pulled forward 0.5 the tab is in the plate\'s back', hit(plate, place(r, 0, 0.5)) > 1, hit(plate, place(r, 0, 0.5)).toFixed(2) + ' mm³');
    check('pushed down 0.5 the neck is in the slot\'s bottom', hit(plate, place(r, -0.5, 0)) > 0.3, hit(plate, place(r, -0.5, 0)).toFixed(2) + ' mm³');
    check('pushed 0.4 sideways the blade is in the slot\'s side', hit(plate, seated.translate([0.4, 0, 0])) > 1 && hit(plate, seated.translate([-0.4, 0, 0])) > 1);
    /* seated, the blade's bottom corners sit on the slot's round end - it centres itself, with no side play; a little
       higher, where the slot is its full width, the 0.2 fit is there */
    check('1 mm up, 0.15 sideways is inside the 0.2 fit', hit(plate, place(r, 1, 0).translate([0.15, 0, 0])) < 0.01 && hit(plate, place(r, 1, 0).translate([-0.15, 0, 0])) < 0.01);
    check('not lifted, it does not pull out: 3 mm forward it is still caught', hit(plate, place(r, 0, 3)) > 5);
    check('pushed into the plate the spine stops it', hit(plate, place(r, 0, -0.5)) > 5);
    const one = WH.make(wasm, { click: 0, twoSlot: false }, pat);
    check('with no second slot: shorter, still seats clear and is held', one.ok && !one.plan.peg && one.parts[0].size.y < r.parts[0].size.y - 20 && hit(plate, place(one, 0, 0)) < 0.01 && hit(plate, place(one, 0, 0.5)) > 1, one.ok ? one.parts[0].size.y.toFixed(1) + ' tall' : one.reason);
  }

  console.log('4. the click');
  {
    const seated = hit(plate, place(R, 0, 0));
    check('seated, the bump is clear - it sits under the wall, in the hollow', seated < 0.01, seated.toExponential(2));
    let peak = 0;
    for (let lift = 5.5; lift >= 0; lift -= 0.1) peak = Math.max(peak, hit(plate, place(R, lift, 0)));
    check('on the way down it is in the wall - the snap', peak > 0.3, peak.toFixed(2) + ' mm³ at most');
    const big = WH.make(wasm, { click: 0.6 }, pat);
    let peak2 = 0;
    for (let lift = 5.5; lift >= 0; lift -= 0.1) peak2 = Math.max(peak2, hit(plate, place(big, lift, 0)));
    check('a bigger Click is a harder snap, and still clear once seated', peak2 > peak * 1.5 && hit(plate, place(big, 0, 0)) < 0.01, peak2.toFixed(2));
    check('lifting 1 mm from seated the bump meets the wall again (it has to be pushed back over)', hit(plate, place(R, 1, 0)) > 0.05, hit(plate, place(R, 1, 0)).toFixed(3));
  }

  console.log('5. the room behind the plate');
  {
    const seated = place(R, 0, 0), bb = seated.boundingBox();
    check('nothing of the hook is further back than 8.2 of the 10 mm (5 plate + 5 posts)', bb.max[2] <= 8.2 + 1e-6 && bb.max[2] < 10, bb.max[2].toFixed(2));
    const wall = M.cube([40, 80, 2]).translate([slot[0] - 20, slot[1] - 60, 10]);
    check('it does not reach the wall', hit(wall, seated) === 0 && hit(wall, place(R, 5.5, 0)) === 0);
    const fat = WH.plan({ tab: 5 }, pat);
    check('a 5 mm tab is flagged: 5 mm behind the plate, Tab 4.3 or less', fat.ok && fat.warnings.some(w => /make Tab 4\.3 or less/.test(w)), fat.warnings.join('; '));
  }

  console.log('6. other plates');
  {
    const solidPlate = WP.make(wasm, {}), sp = PT.measure(solidPlate.parts[0].soup).pattern;
    const r = WH.make(wasm, {}, sp);
    check('a solid 5 x 15 grid plate: made, the click rubs, the peg is one row (20) down, and it warns about room for the tab', r.ok && r.plan.clickAt === 'rub' && r.plan.col === 20 && r.warnings.some(w => /no posts/.test(w)) && closed(r.parts[0].soup) === 0, r.ok ? r.text + ' | ' + r.warnings.join('; ') : r.reason);
    const short = WH.plan({ catch: 4 }, pat);
    check('a 4 mm catch on the shell plate cannot click under the wall, and says which Catch does', short.ok && short.clickAt === 'rub' && short.warnings.some(w => /Catch 5\.26 or more/.test(w)), short.warnings.join('; '));
    const card = WH.plan({}, PT.fromLayout(plateMade.layout).pattern);
    check('the same plate\'s drawn pattern gives the same hook as its measured one', card.ok && near(card.neck, P.neck, 1e-6) && card.clickAt === 'under' && card.col === 46 && near(card.seat, P.seat, 1e-9));
  }

  console.log('7. refusals');
  {
    check('no plate', /no plate to fit/.test(WH.plan({}, null).reason));
    const long = WH.plan({ catch: 10 }, pat);
    check('a catch too long for the slot says the most that fits', !long.ok && /8\.78 mm is the most/.test(long.reason), long.reason);
    check('no kernel', /kernel/.test(WH.make(null, {}, pat).reason));
  }

  console.log(fails ? '\n' + fails + ' FAILED' : '\nall gates held');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
