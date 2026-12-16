#!/usr/bin/env node
/* The wall cradle, headless: nso_wallcradle.js made to a plate's measured pattern, its comb PUT ON (dropped into the arm,
   slid down it) and the cradle HUNG in that plate, all on the vendored Manifold kernel.
     node tools/nso_wallcradle_test.js        exit 0 = every gate held

   1. the plan on the workshop plate (shell, 5.1 x 15.1 slots staggered 32 x 23): one piece 36.7 thick hung by three
      columns of hooks - 5 down each outer face, 4 down the middle in the rows between; no rear fin, no lip; the arm 200
      long falling 61.8 at 18 degrees from 25 off the plate; two teeth 71 long between ribs at 35, 110 and 185, two keys
   2. the solids: a pair is cradle, comb, cradle, comb, all closed; the cradle 36.7 on its side; the comb 6 thick
   3. the comb: dropped straight in at its entry place it touches nothing, slid down the arm it touches nothing, home it
      touches nothing; home it cannot lift, go further down the arm (what a rib does) or across; slid back it lifts out
   4. HUNG in the plate (no click): all fourteen hooks go in held 5.5 high touching nothing, drop touching nothing, and
      seated the cradle touches nothing; from there it cannot come forward, go down or sideways; behind the plate's face
      there is nothing but three columns of hooks; the hooks printed over air are trimmed 0.1 on that face
   5. the ribs: a rib where the plan says one is touches no tooth; 2.5 mm off it is in a tooth
   6. the fields
   7. refusals in words */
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
  /* the cradle in its own frame (a out from the plate, b up, c across from the bed face); the comb on it, `back` mm up the
     arm from home and `up` mm above it */
  const own = r => solidOf(r.parts[0].soup).translate([r.parts[0].origin[0] - r.parts[0].shift, r.parts[0].origin[1], 0]);
  const combOn = (r, back, up, across) => {
    const P = r.plan, c = r.parts[1], th = P.spec.tilt;
    const local = solidOf(c.soup).translate([c.origin[0] - c.shift - (back || 0), c.origin[1] + (up || 0), 0]);
    return local.rotate([0, 0, -th]).translate([P.R[0], P.R[1], P.thick / 2 - P.comb.t / 2 + (across || 0)]);
  };

  console.log('1. the plan');
  const P = WC.plan({}, pat, {});
  check('plans against the measured plate', P.ok, P.ok ? '' : P.reason);
  check('5 hooks 46 apart down each outer face, a 206.8 back', P.n === 5 && P.col === 46 && near(P.back, 206.78, 0.01), P.back.toFixed(2));
  check('one piece 36.7 thick: the outer columns 32 apart', P.span === 1 && P.across === 32 && near(P.thick, 36.7, 1e-9));
  check('three columns: bed face (clean), middle and top face (over air, trimmed 0.1)', P.cols.map(c => c.name + ':' + c.rows.length + ':' + c.over).join() === 'bed face:5:false,middle:4:true,top face:5:true' && near(P.cols[1].c0, 18.35 - 2.35 + 0.1, 1e-9) && near(P.cols[2].c0, 32.1, 1e-9) && P.hookCount === 14, P.cols.map(c => c.c0.toFixed(2) + '-' + c.c1.toFixed(2)).join(' '));
  check('the middle column in the rows between: 23, 69, 115, 161 down', P.cols[1].rows.join() === '-23,-69,-115,-161');
  check('one click only, on the bed face\'s top hook (it prints clean)', P.cols.map(c => c.click).join() === 'true,false,false');
  check('no rear fin and no lip', !P.polys.some(q => q.n === 'fin' || q.n === 'lip'));
  check('the arm starts 25 off the plate, 200 long at 18°: it falls 61.8 and reaches 215.2', near(P.R[0], 25, 1e-9) && near(P.fall, 200 * Math.sin(18 * Math.PI / 180), 1e-9) && near(P.reach, 25 + 200 * Math.cos(18 * Math.PI / 180), 1e-9));
  check('two teeth: 38 to 108 and 112 to 182 down the arm (the outer ends trimmed 1); ribs at 35, 110, 185; two keys; it slides 6.25 to lock', P.comb.teeth.length === 2 && P.comb.len === 71 && P.comb.teeth[0].t0 === 38 && P.comb.teeth[0].t1 === 108 && P.comb.teeth[1].t0 === 112 && P.comb.teeth[1].t1 === 182 && P.comb.ribs.join() === '35,110,185' && P.comb.keys.length === 2 && near(P.comb.slide, 6.25, 1e-9), JSON.stringify(P.comb.ribs));
  check('223 x 207 on the bed: inside 256, no warnings', P.size.a < 256 && P.size.b < 256 && P.warnings.length === 0, P.size.a.toFixed(1) + ' x ' + P.size.b.toFixed(1) + ' ' + P.warnings.join('; '));

  console.log('2. the solids');
  const R = WC.make(wasm, {}, pat, {});
  check('made', R.ok, R.ok ? R.text : R.reason);
  if (!R.ok) process.exit(1);
  check('a pair: cradle, comb, cradle, comb', R.parts.map(p => p.kind).join() === 'cradle,comb,cradle,comb' && R.info.pieces === 4 && R.info.cradles === 2 && R.info.hookCount === 14, R.parts.map(p => p.label).join(', '));
  check('all closed', R.parts.every(p => closed(p.soup) === 0), R.parts.map(p => closed(p.soup)).join());
  check('the cradle 36.7 tall on its side; the comb 6', near(R.parts[0].size.z, 36.7, 0.01) && near(R.parts[1].size.z, 6, 0.01), R.parts[0].size.z.toFixed(2) + ' / ' + R.parts[1].size.z.toFixed(2));
  check('a cradle and its comb fit one 256 bed side by side', R.parts[0].size.x + 4 + Math.min(R.parts[1].size.x, R.parts[1].size.y) <= 256 && Math.max(R.parts[1].size.x, R.parts[1].size.y) <= 256, R.parts[0].size.x.toFixed(1) + ' + ' + R.parts[1].size.y.toFixed(1));

  const cr = WC.make(wasm, { make: 'one' }, pat, { click: 0 }), body = own(cr), S = cr.plan.comb.slide;
  const th = 18, d = [Math.cos(th * Math.PI / 180), -Math.sin(th * Math.PI / 180)], nrm = [-d[1], d[0]];
  const at = (t, h) => [cr.plan.R[0] + t * d[0] + h * nrm[0], cr.plan.R[1] + t * d[1] + h * nrm[1]];

  console.log('3. the comb');
  {
    let drop = 0, slide = 0;
    for (let up = 20; up >= 0; up -= 0.5) drop = Math.max(drop, hit(body, combOn(cr, S, up)));
    for (let b = S; b >= 0; b -= 0.25) slide = Math.max(slide, hit(body, combOn(cr, b, 0)));
    check('dropped straight in at its entry place, 6.25 up the arm, it touches nothing', drop < 0.01, drop.toExponential(1));
    check('slid down the arm to home it touches nothing', slide < 0.01, slide.toExponential(1));
    check('home it cannot lift: 0.5 up its feet are in the ledges', hit(body, combOn(cr, 0, 0.5)) > 1, hit(body, combOn(cr, 0, 0.5)).toFixed(2) + ' mm³');
    check('it cannot go further down the arm (what a rib does): 0.5 on, its rail and stems are in the channel ends', hit(body, combOn(cr, -0.5, 0)) > 1, hit(body, combOn(cr, -0.5, 0)).toFixed(2) + ' mm³');
    check('nor across, nor into the arm', hit(body, combOn(cr, 0, 0, 0.5)) > 10 && hit(body, combOn(cr, 0, 0, -0.5)) > 10 && hit(body, combOn(cr, 0, -0.5)) > 10);
    check('slid back up it lifts out', hit(body, combOn(cr, S, 3)) < 0.01);
    const tops = combOn(cr, 0, 0).translate([-cr.plan.R[0], -cr.plan.R[1], 0]).rotate([0, 0, th]).boundingBox();
    check('its teeth stand 12 above the arm, dead centre across', near(tops.max[1], 12, 0.01) && near((tops.min[2] + tops.max[2]) / 2, 18.35, 1e-6), tops.max[1].toFixed(3));
    check('nothing of the cradle stands above the arm under the teeth', hit(body, M.cube([60, 20, 80]).translate([0, 0.3, -20]).rotate([0, 0, -th]).translate([at(40, 0)[0], at(40, 0)[1], 0])) < 0.01);
  }

  console.log('4. hung in the plate');
  {
    /* the plate lies face down, so x = slot middle - blade / 2 + c, y = slot bottom + b, z = -a (as
       tools/nso_wallhook_test.js). Half A's column needs five slots, so does the column 32 on, and the one between four,
       in the rows between */
    const has = (x, y) => pat.slots.some(q => near(q[0], x, 0.01) && near(q[1], y, 0.01));
    const slot = pat.slots.filter(s => [0, 1, 2, 3, 4].every(k => has(s[0], s[1] - 46 * k) && has(s[0] + 32, s[1] - 46 * k)) && [0, 1, 2, 3].every(k => has(s[0] + 16, s[1] - 23 - 46 * k)) && Math.abs(s[0] + 16) < 60)[0];
    check('three columns of slots to hang in: 5, 4 and 5', !!slot, slot ? slot.join() : 'none');
    const place = (lift, out) => body.add(combOn(cr, 0, 0)).rotate([0, 90, 0]).translate([slot[0] - cr.plan.blade / 2, slot[1] - pat.slot.l / 2 + (lift || 0), -(out || 0)]);
    let worstIn = 0, worstDrop = 0;
    for (let out = 12; out >= 0; out -= 1) worstIn = Math.max(worstIn, hit(plate, place(5.5, out)));
    for (let lift = 5.5; lift >= 0; lift -= 0.5) worstDrop = Math.max(worstDrop, hit(plate, place(lift, 0)));
    /* the cradle's back lies ON the plate's face - two meshes in one plane, hundredths of a mm³; a hook actually in the
       plate is whole mm³ (the next gates) */
    check('held 5.5 high, all fourteen hooks go in touching nothing', worstIn < 0.3, worstIn.toExponential(2));
    check('it drops touching nothing, and seated touches nothing', worstDrop < 0.3 && hit(plate, place(0, 0)) < 0.3, worstDrop.toExponential(2));
    check('pulled forward 0.5 the tabs are in the plate\'s back - fourteen of them', hit(plate, place(0, 0.5)) > 14, hit(plate, place(0, 0.5)).toFixed(2) + ' mm³');
    check('pushed down 0.5 the necks are in the slots; sideways 0.4 the blades are', hit(plate, place(-0.5, 0)) > 4 && hit(plate, place(0, 0).translate([0.4, 0, 0])) > 14 && hit(plate, place(0, 0).translate([-0.4, 0, 0])) > 14, hit(plate, place(-0.5, 0)).toFixed(2));
    const seated = place(0, 0), behind = seated.intersect(M.cube([400, 400, 40]).translate([-200, -200, 0.001])), hb = behind.boundingBox();
    const cols = [0, 16, 32].map(dx => behind.intersect(M.cube([4.9, 400, 40]).translate([slot[0] - 2.45 + dx, -200, 0])).volume());
    check('behind the plate\'s face nothing but three columns of hooks, 36.7 across and 8.2 deep', near(hb.max[0] - hb.min[0], 36.7, 0.02) && hb.max[2] <= 8.2 + 1e-3 && near(cols[0] + cols[1] + cols[2], behind.volume(), 0.5), cols.map(v => v.toFixed(1)).join(' / ') + ' of ' + behind.volume().toFixed(1) + ' mm³, ' + (hb.max[0] - hb.min[0]).toFixed(3) + ' across, ' + hb.max[2].toFixed(3) + ' deep');
    const wall = M.cube([400, 400, 2]).translate([-200, -200, 10]);
    check('it does not reach the wall behind the 5 mm posts', hit(wall, seated) === 0 && hit(wall, place(5.5, 0)) === 0);
    check('the hooks over air are 4.6 thick, the bed face\'s 4.7', near(cols[1] / cols[0], 0.8 * 4.6 / 4.7, 0.01) && near(cols[2] / cols[0], 4.6 / 4.7, 0.01), (cols[2] / cols[0]).toFixed(4));
  }

  console.log('5. the ribs');
  {
    const C = cr.plan.comb;
    /* a 2 mm rib standing on the arm, as tall as the teeth, right across the cradle */
    const rib = t => { const p = at(t - 1, 0); return M.cube([2, 12, 50]).translate([0, 0.05, -5]).rotate([0, 0, -th]).translate([p[0], p[1], 0]); };
    const all = body.add(combOn(cr, 0, 0)), teeth = combOn(cr, 0, 0);
    check('between the teeth there is 4 mm: a 2 mm rib at 110 down the arm touches nothing', near(C.teeth[1].t0 - C.teeth[0].t1, 4, 1e-9) && hit(all, rib(110)) < 0.01, hit(all, rib(110)).toExponential(1));
    check('so do ribs at 35 and 185', hit(all, rib(35)) < 0.01 && hit(all, rib(185)) < 0.01);
    check('the box\'s end walls: 1 mm clear of each outer end', hit(all, rib(36)) < 0.01 && hit(all, rib(184)) < 0.01 && hit(teeth, rib(38)) > 1 && hit(teeth, rib(182)) > 1);
    /* the lead-in: a rib coming down 1 mm off its gap meets a chamfer, not a square top */
    const ribAt = (t, hh) => { const p = at(t - 1, hh); return M.cube([2, 30, 50]).translate([0, 0, -5]).rotate([0, 0, -th]).translate([p[0], p[1], 0]); };
    check('lowered 1 mm off its place, a rib at the top of a tooth meets the chamfer only', hit(teeth, ribAt(112, 11.6)) < 0.01 && hit(teeth, ribAt(112, 9)) > 0.5, hit(teeth, ribAt(112, 11.6)).toExponential(1));
    check('the same rib 2.5 mm off its place is in a tooth: the box cannot slide past', hit(teeth, rib(112.5)) > 5 && hit(teeth, rib(107.5)) > 5 && hit(teeth, rib(37.5)) > 5);
  }

  console.log('6. the fields');
  {
    const off = WC.make(wasm, { comb: false, make: 'one' }, pat, {});
    check('Comb off: the cradle alone, no pocket (more plastic)', off.ok && off.parts.length === 1 && off.plan.comb === null && off.info.volume > cr.info.volume + 1000 && /no comb/.test(off.text));
    const s2 = WC.make(wasm, { span: 2, make: 'one' }, pat, { click: 0 });
    check('Span 2: 68.7 thick, the middle column in the edges\' rows, fifteen hooks', s2.ok && near(s2.plan.thick, 68.7, 1e-9) && s2.plan.cols[1].rows.join() === '0,-46,-92,-138,-184' && s2.info.hookCount === 15 && s2.parts.every(p => closed(p.soup) === 0));
    const grid = WC.plan({}, Object.assign({}, pat, { layout: 'grid' }), {});
    check('a plain grid plate gets an even span by itself, so there is a column in the middle', grid.ok && grid.span === 2 && grid.cols.length === 3);
    const g1 = WC.plan({ span: 1 }, Object.assign({}, pat, { layout: 'grid' }), {});
    check('Span 1 on a grid: two columns, and it says why', g1.ok && g1.cols.length === 2 && g1.warnings.some(w => /no column of slots in the middle/.test(w)));
    const tr = WC.plan({ supFit: 0 }, pat, {});
    check('Trim 0: the hooks over air are full blades', tr.ok && near(tr.cols[2].c0, 32, 1e-9));
    const t3 = WC.plan({ teeth: 3 }, pat, {}), t3b = WC.plan({ teeth: 3, arm: 267 }, pat, {});
    check('three teeth need a 267 arm, and say so; at 267 it is over the bed, and says that', !t3.ok && /need an arm of 267 mm/.test(t3.reason) && t3b.ok && t3b.warnings.some(w => /over 256/.test(w)), (t3.reason || '') + ' | ' + t3b.warnings.join('; '));
    const wide = WC.plan({ pitch: 60, gap: 6 }, pat, {});
    check('Pitch 60, Gap 6: teeth 54 long', wide.ok && wide.comb.len === 54 && wide.comb.ribs.join() === '35,95,155');
    const sq = WC.plan({ endTrim: 0, lead: 0 }, pat, {});
    check('End trim 0, Lead-in 0: square teeth the full 71', sq.ok && sq.comb.teeth[0].t0 === 37 && sq.comb.teeth[1].t1 === 183 && sq.comb.teeth[0].pts.length === 4 && P.comb.teeth[0].pts.length === 6);
    const one1 = WC.plan({ teeth: 1 }, pat, {});
    check('one tooth still has two keys', one1.ok && one1.comb.keys.length === 2);
    const three = WC.plan({ hooks: 3 }, pat, {});
    check('3 hooks: a 114.8 back - the arm\'s lower end still above the strut; 2 in the middle', three.ok && near(three.back, 114.78, 0.01) && three.F[1] > three.bBot + 20 && three.cols[1].rows.length === 2, three.ok ? three.back.toFixed(2) : three.reason);
    const flat = WC.make(wasm, { tilt: 0, make: 'one' }, pat, {});
    check('Tilt 0: level, no fall, still closed', flat.ok && flat.plan.fall === 0 && flat.parts.every(p => closed(p.soup) === 0));
    const far = WC.plan({ arm: 260 }, pat, {});
    check('a 260 arm is over the 256 bed, and says so', far.ok && far.warnings.some(w => /over 256/.test(w)), far.warnings.join('; '));
    const tight = WC.plan({}, pat, { fit: 0.1, catch: 6 });
    check('the Hook part\'s fit carries over: Fit 0.1 is a 4.9 blade, Catch 6 a shorter neck', tight.ok && near(tight.blade, 4.9, 1e-9) && tight.hook.neck < P.hook.neck);
    const lip = WC.make(wasm, { lip: 10, rearFin: 15, make: 'one' }, pat, {});
    check('a front lip and a rear fin can still be had: made, closed', lip.ok && lip.parts.every(p => closed(p.soup) === 0) && lip.plan.polys.some(q => q.n === 'lip') && lip.plan.polys.some(q => q.n === 'fin'));
  }

  console.log('7. refusals');
  {
    const why = (s, h) => { const r = WC.plan(s, pat, h || {}); return r.ok ? '(planned)' : r.reason; };
    check('no plate', /no plate to fit/.test(WC.plan({}, null, {}).reason));
    check('teeth past the end of the arm', /run off the end of the arm/.test(why({ teeth: 4 })), why({ teeth: 4 }));
    check('a tooth too short', /or more long/.test(why({ pitch: 18 })), why({ pitch: 18 }));
    check('a comb too thick for the cradle', /6 mm of cradle each side/.test(why({ combT: 30 })), why({ combT: 30 }));
    check('a first rib too close to slide the comb on', /From top must be/.test(why({ combBack: 8 })), why({ combBack: 8 }));
    check('an arm too thin for the comb\'s channel and keys', /to take the comb/.test(why({ armT: 12 })), why({ armT: 12 }));
    check('a tilt past 45', /0 to 45/.test(why({ tilt: 60 })), why({ tilt: 60 }));
    check('a stand-off less than the frame', /stand-off/.test(why({ standoff: 4 })), why({ standoff: 4 }));
    check('no kernel', /kernel/.test(WC.make(null, {}, pat, {}).reason));
  }

  console.log(fails ? '\n' + fails + ' FAILED' : '\nall gates held');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
