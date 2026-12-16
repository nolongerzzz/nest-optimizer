#!/usr/bin/env node
/* The wall cradle, headless: nso_wallcradle.js made to a plate's measured pattern, then HUNG in that plate and its comb
   slid in its tracks, all on the vendored Manifold kernel.
     node tools/nso_wallcradle_test.js        exit 0 = every gate held

   1. the plan on the workshop plate (shell, 5.1 x 15.1 slots staggered 32 x 23): 5 hooks 46 apart down one column, a back a
      plate tall, the arm 200 long falling 61.8 at 18 degrees from 25 off the plate; two comb teeth 71 long between ribs
      75 apart, a track under each; it fits a 256 bed
   2. the solids: a pair is a right cradle, a left one and four teeth, all closed; the cradles are 50 thick on their outer
      faces and mirror images of each other; a tooth is its ridge with one keel standing 24 tall
   3. HUNG in the plate (no click): all five hooks go in held 5.5 high touching nothing, drop touching nothing, and seated
      the cradle touches nothing; from there it cannot come forward, go down or sideways; nothing of it is behind the
      plate's face but the hooks
   4. the teeth in their tracks: anywhere across their 26 mm of travel they touch nothing of the cradle; lifted, or pushed
      along the arm (what a rib does), a tooth is in the cradle - the dovetail holds; its ridge stands 12 above the arm,
      square to it; between two teeth there is the 4 mm a rib needs, and a rib there touches neither
   5. the fields: Comb off leaves two plain cradles with no tracks; Left alone is one cradle and its two teeth; three
      teeth need a longer arm (and say how long); 3 hooks is a
      shorter back; Tilt 0 is level; a 260 arm is flagged as over the bed
   6. refusals in words */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const WP = require('../nso_wallplate.js');
const PT = require('../nso_wallpattern.js');
const WC = require('../nso_wallcradle.js');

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

  console.log('1. the plan');
  const P = WC.plan({}, pat, {});
  check('plans against the measured plate', P.ok, P.ok ? '' : P.reason);
  check('5 hooks 46 apart, a 206.8 back', P.n === 5 && P.col === 46 && near(P.back, 206.78, 0.01) && P.hooks.length === 10, P.back.toFixed(2));
  check('the arm starts 25 off the plate, 200 long at 18°: it falls 61.8 and reaches 215.2', near(P.R[0], 25, 1e-9) && near(P.fall, 200 * Math.sin(18 * Math.PI / 180), 1e-9) && near(P.reach, 25 + 200 * Math.cos(18 * Math.PI / 180), 1e-9), P.fall.toFixed(2) + ' / ' + P.reach.toFixed(2));
  check('two teeth 71 long (75 less a 4 mm gap) from 22 and 97 down the arm, a track under each, 26 mm of travel', P.tracks.length === 2 && P.comb && P.comb.travel === 26 && P.comb.teeth.length === 2 && P.comb.len === 71 && P.comb.teeth[0].t0 === 22 && P.comb.teeth[1].t0 === 97 && P.comb.ribs.join() === '20,95,170', JSON.stringify(P.comb.ribs));
  check('223 x 223 on the bed: inside 256, no warnings', P.size.a < 256 && P.size.b < 256 && P.warnings.length === 0, P.size.a.toFixed(1) + ' x ' + P.size.b.toFixed(1) + ' ' + P.warnings.join('; '));

  console.log('2. the solids');
  const R = WC.make(wasm, {}, pat, {});
  check('made', R.ok, R.ok ? R.text : R.reason);
  if (!R.ok) process.exit(1);
  check('a right cradle, a left one, four teeth', R.parts.map(p => p.kind + (p.side ? ':' + p.side : '')).join() === 'cradle:right,cradle:left,comb,comb,comb,comb', R.parts.map(p => p.label).join(', '));
  check('all closed', R.parts.every(p => closed(p.soup) === 0), R.parts.map(p => closed(p.soup)).join());
  check('cradles 50 thick lying on their outer faces, the same volume', near(R.parts[0].size.z, 50, 0.01) && near(R.parts[0].volume, R.parts[1].volume, 1) && near(solidOf(R.parts[1].soup).volume(), R.parts[0].volume, 5));
  {
    /* the left one is the right one mirrored in the bed's plane: laid over each other they differ */
    const a = solidOf(R.parts[0].soup), bb = a.boundingBox(), b = solidOf(R.parts[1].soup), b2 = b.boundingBox();
    const over = hit(a.translate([-bb.min[0], 0, 0]), b.translate([-b2.min[0], 0, 0])), flipped = hit(a.translate([-bb.min[0], 0, 0]).mirror([1, 0, 0]).translate([R.parts[0].size.x, 0, 0]), b.translate([-b2.min[0], 0, 0]));
    check('left is right mirrored, not a copy', flipped > R.parts[0].volume * 0.999 && over < R.parts[0].volume * 0.9, (over / R.parts[0].volume).toFixed(2) + ' as copies, ' + (flipped / R.parts[0].volume).toFixed(4) + ' mirrored');
    const c = R.parts[2].size;
    check('a tooth: 71 long, 12 + its 4.5 keel, 24 tall on the bed', near(c.x, 71, 0.01) && near(c.y, 16.5, 0.01) && near(c.z, 24, 0.01), c.x + ' x ' + c.y + ' x ' + c.z);
  }

  /* the right cradle as made, back in its own (a, b, c) frame */
  const cr = WC.make(wasm, { side: 'right' }, pat, { click: 0 });
  const own = solidOf(cr.parts[0].soup).translate([cr.parts[0].origin[0], cr.parts[0].origin[1], 0]);

  console.log('3. hung in the plate');
  {
    /* a slot with four more below it in its column, away from the plate's edges; the plate lies face down, so
       x = slot middle - blade / 2 + c, y = slot bottom + b, z = -a (as tools/nso_wallhook_test.js) */
    const has = (x, y) => pat.slots.some(q => near(q[0], x, 0.01) && near(q[1], y, 0.01));
    const slot = pat.slots.filter(s => [1, 2, 3, 4].every(k => has(s[0], s[1] - 46 * k)) && s[0] > -70 && s[0] < 20)[0];
    check('a column of five slots to hang in', !!slot, slot ? slot.join() : 'none');
    const place = (lift, out) => own.rotate([0, 90, 0]).translate([slot[0] - cr.plan.blade / 2, slot[1] - pat.slot.l / 2 + (lift || 0), -(out || 0)]);
    let worstIn = 0, worstDrop = 0;
    for (let out = 12; out >= 0; out -= 1) worstIn = Math.max(worstIn, hit(plate, place(5.5, out)));
    for (let lift = 5.5; lift >= 0; lift -= 0.5) worstDrop = Math.max(worstDrop, hit(plate, place(lift, 0)));
    /* the cradle's back lies ON the plate's face - 10,000 mm² of two meshes in one plane, which the kernel reports as a
       few hundredths of a mm³; a hook actually in the plate is whole mm³ (the next gates) */
    check('held 5.5 high, all five hooks go in touching nothing', worstIn < 0.2, worstIn.toExponential(2));
    check('it drops touching nothing, and seated touches nothing', worstDrop < 0.2 && hit(plate, place(0, 0)) < 0.2, worstDrop.toExponential(2));
    check('pulled forward 0.5 the tabs are in the plate\'s back - five of them', hit(plate, place(0, 0.5)) > 5, hit(plate, place(0, 0.5)).toFixed(2) + ' mm³');
    check('pushed down 0.5 the necks are in the slots; sideways 0.4 the blades are', hit(plate, place(-0.5, 0)) > 1.5 && hit(plate, place(0, 0).translate([0.4, 0, 0])) > 5 && hit(plate, place(0, 0).translate([-0.4, 0, 0])) > 5);
    const seated = place(0, 0), behind = seated.intersect(M.cube([400, 400, 40]).translate([-200, -200, 0.001]));
    const hooksOnly = behind.boundingBox();
    check('behind the plate\'s face there is nothing but the hooks: 4.7 wide, 8.2 deep', near(hooksOnly.max[0] - hooksOnly.min[0], 4.7, 0.02) && hooksOnly.max[2] <= 8.2 + 1e-6, (hooksOnly.max[0] - hooksOnly.min[0]).toFixed(2) + ' wide, ' + hooksOnly.max[2].toFixed(2) + ' deep');
    const wall = M.cube([400, 400, 2]).translate([-200, -200, 10]);
    check('it does not reach the wall behind the 5 mm posts', hit(wall, seated) === 0 && hit(wall, place(5.5, 0)) === 0);
  }

  console.log('4. the teeth in their tracks');
  {
    const C = cr.plan.comb, cm = cr.parts[1], th = 18;
    /* a tooth's own (t, h, z) -> the cradle's (a, b, c): t down the arm from where the tooth starts, h square up */
    const local = solidOf(cm.soup).translate([cm.origin[0] - cm.shift, cm.origin[1], 0]);
    const d = [Math.cos(th * Math.PI / 180), -Math.sin(th * Math.PI / 180)], n = [-d[1], d[0]];
    const at = (t, h) => [cr.plan.R[0] + t * d[0] + h * n[0], cr.plan.R[1] + t * d[1] + h * n[1]];
    const seat = (i, zs, alongT, upH) => { const p = at(C.teeth[i].t0 + (alongT || 0), upH || 0); return local.rotate([0, 0, -th]).translate([p[0], p[1], zs]); };
    const worst = Math.max(...[0, 1].map(i => Math.max(...[0, 6.5, 13, 19.5, 26].map(zs => hit(own, seat(i, zs))))));
    check('both teeth, anywhere across their 26 mm of travel, touch nothing of the cradle', worst < 0.01, worst.toExponential(2));
    check('lifted 0.5 off the arm the dovetail is in the cradle', hit(own, seat(0, 13, 0, 0.5)) > 0.5, hit(own, seat(0, 13, 0, 0.5)).toFixed(2) + ' mm³');
    check('pushed 0.5 along the arm, either way - what a rib does - the keel is in its track\'s wall', hit(own, seat(1, 13, 0.5, 0)) > 0.5 && hit(own, seat(1, 13, -0.5, 0)) > 0.5, hit(own, seat(1, 13, 0.5, 0)).toFixed(2) + ' mm³');
    check('pushed 0.5 into the arm it is in the arm', hit(own, seat(0, 13, 0, -0.5)) > 10);
    const top = seat(0, 0).boundingBox();
    check('its ridge stands 12 above the arm, square to it', near(top.max[1], at(C.teeth[0].t0, 12)[1], 0.02), top.max[1].toFixed(2));
    check('it is 4 thick across, its keel 24', C.t === 4 && near(top.min[2], 0, 0.01) && near(top.max[2], 24, 0.01));
    /* a 2 mm rib standing on the arm between the two teeth, as tall as they are */
    const rib = t => { const p = at(t - 1, 0); return M.cube([2, 12, 50]).rotate([0, 0, -th]).translate([p[0], p[1], 0]); };
    const two = seat(0, 0).add(seat(1, 0));
    check('between the teeth there is 4 mm: a 2 mm rib at 95 down the arm touches neither', near(C.teeth[1].t0 - C.teeth[0].t1, 4, 1e-9) && hit(two, rib(95)) < 0.01);
    check('the same rib 2.5 mm off its place is in a tooth: the box cannot slide past', hit(two, rib(97.5)) > 5 && hit(two, rib(92.5)) > 5);
  }

  console.log('5. the fields');
  {
    const off = WC.make(wasm, { comb: false }, pat, {});
    check('Comb off: two plain cradles, no tracks (more plastic in the arm)', off.ok && off.parts.length === 2 && off.plan.tracks.length === 0 && off.parts[0].volume > R.parts[0].volume + 2000, off.ok ? ((off.parts[0].volume - R.parts[0].volume) / 1000).toFixed(1) + ' cm³ more' : off.reason);
    const left = WC.make(wasm, { side: 'left' }, pat, {});
    check('Left alone: one left cradle and its two teeth', left.ok && left.parts.map(p => p.kind + (p.side || '')).join() === 'cradleleft,comb,comb');
    const t3 = WC.plan({ teeth: 3 }, pat, {}), t3b = WC.plan({ teeth: 3, arm: 245 }, pat, {});
    check('three teeth need a 243 arm, and say so; at 245 they fit the arm but it is over the bed, and it says that', !t3.ok && /need an arm of 243 mm/.test(t3.reason) && t3b.ok && t3b.comb.teeth.length === 3 && t3b.warnings.some(w => /over 256/.test(w)), (t3.reason || '') + ' | ' + t3b.warnings.join('; '));
    const wide = WC.plan({ pitch: 60, gap: 6 }, pat, {});
    check('Pitch 60, Gap 6: teeth 54 long', wide.ok && wide.comb.len === 54 && wide.comb.ribs.join() === '20,80,140');
    const three = WC.plan({ hooks: 3 }, pat, {});
    check('3 hooks: a 114.8 back - the arm\'s lower end is still above the strut', three.ok && near(three.back, 114.78, 0.01) && three.F[1] > three.bBot + 20, three.ok ? three.back.toFixed(2) : three.reason);
    const one = WC.plan({ hooks: 1, arm: 120, comb: false }, pat, {});
    check('1 hook: the strut drops to keep a truss under the arm', one.ok && one.bBot < one.F[1] - 12 / Math.cos(18 * Math.PI / 180) - 8 - 11.9, one.ok ? one.bBot.toFixed(1) : one.reason);
    const flat = WC.make(wasm, { tilt: 0 }, pat, {});
    check('Tilt 0: level, no fall, still closed', flat.ok && flat.plan.fall === 0 && near(flat.plan.reach, 225, 1e-9) && closed(flat.parts[0].soup) === 0);
    const far = WC.plan({ arm: 260 }, pat, {});
    check('a 260 arm is over the 256 bed, and says so', far.ok && far.warnings.some(w => /over 256/.test(w)), far.warnings.join('; '));
    const tight = WC.plan({}, pat, { fit: 0.1, catch: 6 });
    check('the Hook part\'s fit carries over: Fit 0.1 is a 4.9 blade, Catch 6 a shorter neck', tight.ok && near(tight.blade, 4.9, 1e-9) && tight.hook.neck < P.hook.neck);
    const lip = WC.make(wasm, { lip: 10, rearFin: 0 }, pat, {});
    check('a front lip and no rear fin: made, closed', lip.ok && closed(lip.parts[0].soup) === 0 && lip.plan.polys.some(q => q.n === 'lip') && !lip.plan.polys.some(q => q.n === 'fin'));
  }

  console.log('6. refusals');
  {
    const why = (s, h) => { const r = WC.plan(s, pat, h || {}); return r.ok ? '(planned)' : r.reason; };
    check('no plate', /no plate to fit/.test(WC.plan({}, null, {}).reason));
    check('teeth past the end of the arm', /run off the end of the arm/.test(why({ teeth: 4 })), why({ teeth: 4 }));
    check('a tooth too short for its keel', /or more long/.test(why({ pitch: 22 })), why({ pitch: 22 }));
    check('a keel longer than the cradle is thick', /keel/.test(why({ keel: 60 })), why({ keel: 60 }));
    check('an arm too thin for the tracks', /to take the comb/.test(why({ armT: 6 })), why({ armT: 6 }));
    check('a tilt past 45', /0 to 45/.test(why({ tilt: 60 })), why({ tilt: 60 }));
    check('a cradle thinner than a hook', /or more thick/.test(why({ thick: 6, comb: false })), why({ thick: 6, comb: false }));
    check('no kernel', /kernel/.test(WC.make(null, {}, pat, {}).reason));
  }

  console.log(fails ? '\n' + fails + ' FAILED' : '\nall gates held');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
