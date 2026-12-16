#!/usr/bin/env node
/* The wall cradle, headless: nso_wallcradle.js made to a plate's measured pattern, PUT TOGETHER (half A, half B turned
   over onto it, the spine between them) and HUNG in that plate, all on the vendored Manifold kernel.
     node tools/nso_wallcradle_test.js        exit 0 = every gate held

   1. the plan on the workshop plate (shell, 5.1 x 15.1 slots staggered 32 x 23): 5 hooks 46 apart down each edge, the two
      columns 32 apart, so halves 18.35 thick and a cradle 36.7; 4 more on the spine in the column between, in the rows
      between; no rear fin, no lip; the arm 200 long falling 61.8 at 18 degrees from 25 off the plate; two teeth 71 long
      between ribs at 35, 110 and 185; five pegs
   2. the solids: a pair is 2 x half A, 2 x half B, 2 x spine, all closed; halves lie on their outer faces, B is A's mirror
      image but for pegs and sockets; the spine is a blade (4.7) thick
   3. PUT TOGETHER: the three touch nowhere; the halves cannot slide on each other (pegs); the spine cannot move along the
      arm, lift or sink; the teeth stand 12 above the arm in the middle of a cradle 36.7 across
   4. HUNG in the plate (no click): all fourteen hooks go in held 5.5 high touching nothing, drop touching nothing, and
      seated the cradle touches nothing; from there it cannot come forward, go down or sideways; behind the plate's face
      there is nothing but three columns of hooks
   5. the ribs: a rib where the plan says one is touches no tooth; 2.5 mm off it is in a tooth
   6. the fields: Comb off leaves the spine without teeth; One is three pieces; Span 2 is a 68.7 cradle with the spine's
      hooks in the halves' rows; a plain grid plate gets an even span by itself; three teeth need a longer arm (and say how
      long); 3 hooks is a shorter back; Tilt 0 is level; a 260 arm is flagged as over the bed; a rear fin and a lip can
      be had; the Hook part's fit carries over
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
  /* the three pieces of one cradle, back in the cradle's own frame (a out from the plate, b up, c across; half A's outer
     face at c = 0): A as made; B un-mirrored then turned over onto A; the spine in the middle */
  const together = r => {
    const [pa, pb, ps] = r.parts, hT = r.plan.halfT, t = r.plan.spine.t;
    const A = solidOf(pa.soup).translate([pa.origin[0] - pa.shift, pa.origin[1], 0]);
    const B = solidOf(pb.soup).translate([-pb.shift - pa.size.x, 0, 0]).mirror([1, 0, 0]).translate([pb.origin[0], pb.origin[1], 0]).mirror([0, 0, 1]).translate([0, 0, 2 * hT]);
    const S = solidOf(ps.soup).translate([ps.origin[0] - ps.shift, ps.origin[1], hT - t / 2]);
    return { A, B, S, all: A.add(B).add(S) };
  };

  console.log('1. the plan');
  const P = WC.plan({}, pat, {});
  check('plans against the measured plate', P.ok, P.ok ? '' : P.reason);
  check('5 hooks 46 apart down each edge, a 206.8 back', P.n === 5 && P.col === 46 && near(P.back, 206.78, 0.01) && P.hooks.length === 10, P.back.toFixed(2));
  check('the two columns one pitch (32) apart: halves 18.35 thick, the cradle 36.7', P.span === 1 && P.across === 32 && near(P.halfT, 18.35, 1e-9) && near(P.thick, 36.7, 1e-9), P.halfT + ' / ' + P.thick);
  check('the spine: a blade thick, 4 hooks in the rows between (23, 69, 115, 161 down)', near(P.spine.t, P.blade, 1e-12) && P.spine.mid.join() === '-23,-69,-115,-161' && P.spine.hooks.length === 8, P.spine.mid.join());
  check('no rear fin and no lip', !P.polys.some(q => q.n === 'fin' || q.n === 'lip'));
  check('the arm starts 25 off the plate, 200 long at 18°: it falls 61.8 and reaches 215.2', near(P.R[0], 25, 1e-9) && near(P.fall, 200 * Math.sin(18 * Math.PI / 180), 1e-9) && near(P.reach, 25 + 200 * Math.cos(18 * Math.PI / 180), 1e-9), P.fall.toFixed(2) + ' / ' + P.reach.toFixed(2));
  check('two teeth 71 long (75 less a 4 mm gap) from 37 and 112 down the arm; ribs at 35, 110, 185', P.comb === P.spine && P.comb.teeth.length === 2 && P.comb.len === 71 && P.comb.teeth[0].t0 === 37 && P.comb.teeth[1].t0 === 112 && P.comb.ribs.join() === '35,110,185', JSON.stringify(P.comb.ribs));
  check('five pegs: two along the strut, three through the spine', P.pegs.length === 5 && P.pegs.filter(q => q.comb).length === 3);
  check('223 x 207 on the bed: inside 256, no warnings', P.size.a < 256 && P.size.b < 256 && P.warnings.length === 0, P.size.a.toFixed(1) + ' x ' + P.size.b.toFixed(1) + ' ' + P.warnings.join('; '));

  console.log('2. the solids');
  const R = WC.make(wasm, {}, pat, {});
  check('made', R.ok, R.ok ? R.text : R.reason);
  if (!R.ok) process.exit(1);
  check('a pair: half A, half B, half A, half B, two spines', R.parts.map(p => p.label.replace('Cradle ', '')).join() === 'half A,half B,half A,half B,spine,spine' && R.info.pieces === 6 && R.info.cradles === 2 && R.info.hookCount === 14, R.parts.map(p => p.label).join(', '));
  check('all closed', R.parts.every(p => closed(p.soup) === 0), R.parts.map(p => closed(p.soup)).join());
  {
    const a = R.parts[0], b = R.parts[1], s = R.parts[4];
    check('half B lies 18.35 tall; half A the same with its pegs standing above (3 mm past the spine)', near(b.size.z, 18.35, 0.01) && near(a.size.z, 18.35 + 4.7 / 2 + 0.1 + 3, 0.01), a.size.z.toFixed(2) + ' / ' + b.size.z.toFixed(2));
    check('B is A\'s mirror image, less sockets for pegs: within 1 cm³', Math.abs(a.volume - b.volume) < 1000 && a.volume > b.volume, ((a.volume - b.volume) / 1000).toFixed(2) + ' cm³');
    const sa = solidOf(a.soup).translate([-a.shift, 0, 0]), sb = solidOf(b.soup).translate([-b.shift, 0, 0]);
    const asCopy = hit(sa, sb), flipped = hit(sa, sb.translate([-a.size.x, 0, 0]).mirror([1, 0, 0]));
    check('laid over each other they differ; mirrored they match', flipped > b.volume * 0.995 && asCopy < b.volume * 0.9, (asCopy / b.volume).toFixed(2) + ' as copies, ' + (flipped / b.volume).toFixed(4) + ' mirrored');
    check('the spine: 4.7 thick, as tall as its hooks need', near(s.size.z, 4.7, 0.01) && s.size.y > 170 && s.size.y < 207, s.size.x.toFixed(1) + ' x ' + s.size.y.toFixed(1) + ' x ' + s.size.z.toFixed(2));
  }

  /* one cradle, no click, put together */
  const cr = WC.make(wasm, { make: 'one' }, pat, { click: 0 }), T = together(cr), th = 18;
  const d = [Math.cos(th * Math.PI / 180), -Math.sin(th * Math.PI / 180)], nrm = [-d[1], d[0]];
  const at = (t, h) => [cr.plan.R[0] + t * d[0] + h * nrm[0], cr.plan.R[1] + t * d[1] + h * nrm[1]];

  console.log('3. put together');
  {
    /* the halves meet on one plane and the spine lies on its pocket's floor: faces in one plane, which the kernel reports
       as hundredths of a mm³; a peg out of its socket is whole mm³ */
    check('One is three pieces', cr.ok && cr.parts.map(p => p.kind).join() === 'half,half,spine');
    check('the halves and the spine touch nowhere', hit(T.A, T.B) < 0.2 && hit(T.A, T.S) < 0.2 && hit(T.B, T.S) < 0.2, [hit(T.A, T.B), hit(T.A, T.S), hit(T.B, T.S)].map(v => v.toExponential(1)).join(' '));
    const bb = T.all.boundingBox();
    check('together 36.7 across, the spine in the middle of it', near(bb.min[2], 0, 0.01) && near(bb.max[2], 36.7, 0.01) && near((T.S.boundingBox().min[2] + T.S.boundingBox().max[2]) / 2, 18.35, 0.01));
    const sl = (m, v) => m.translate(v);
    check('the halves cannot slide on each other: 0.5 any way and a peg is in the other half', [[0.5, 0, 0], [-0.5, 0, 0], [0, 0.5, 0], [0, -0.5, 0]].every(v => hit(T.A, sl(T.B, v)) > 1), [[0.5, 0, 0], [0, 0.5, 0]].map(v => hit(T.A, sl(T.B, v)).toFixed(1)).join(' / ') + ' mm³');
    const along = k => [k * d[0], k * d[1], 0], up = k => [k * nrm[0], k * nrm[1], 0];
    check('the spine cannot move along the arm (what a rib does), either way', hit(T.A, sl(T.S, along(0.5))) > 1 && hit(T.A, sl(T.S, along(-0.5))) > 1, hit(T.A, sl(T.S, along(0.5))).toFixed(2) + ' mm³');
    check('it cannot lift out (pegs) or sink (the pocket\'s floor)', hit(T.A, sl(T.S, up(0.5))) > 1 && hit(T.A, sl(T.S, up(-0.5))) > 10, hit(T.A, sl(T.S, up(0.5))).toFixed(2) + ' / ' + hit(T.A, sl(T.S, up(-0.5))).toFixed(1));
    check('the pegs reach through the spine into half B: B alone holds it too', hit(T.B, sl(T.S, along(0.5))) > 0.3, hit(T.B, sl(T.S, along(0.5))).toFixed(2) + ' mm³');
    /* the arm laid level about its top end: the highest thing on the spine is then a tooth's top */
    const tops = T.S.translate([-cr.plan.R[0], -cr.plan.R[1], 0]).rotate([0, 0, th]).boundingBox().max[1];
    check('its teeth stand 12 above the arm, square to it', near(tops, 12, 0.01), tops.toFixed(3));
    const above = T.all.subtract(T.S).intersect(M.cube([400, 400, 100]).translate([at(40, 0.5)[0], at(40, 0.5)[1], -20]).rotate([0, 0, 0])).volume();
    check('nothing of the halves stands above the arm at the teeth', hit(T.A.add(T.B), M.cube([60, 20, 80]).translate([0, 0.3, -20]).rotate([0, 0, -th]).translate([at(40, 0)[0], at(40, 0)[1], 0])) < 0.01 && above >= 0);
  }

  console.log('4. hung in the plate');
  {
    /* the plate lies face down, so x = slot middle - blade / 2 + c, y = slot bottom + b, z = -a (as
       tools/nso_wallhook_test.js). Half A's column needs five slots, so does the column 32 on, and the one between four,
       in the rows between */
    const has = (x, y) => pat.slots.some(q => near(q[0], x, 0.01) && near(q[1], y, 0.01));
    const slot = pat.slots.filter(s => [0, 1, 2, 3, 4].every(k => has(s[0], s[1] - 46 * k) && has(s[0] + 32, s[1] - 46 * k)) && [0, 1, 2, 3].every(k => has(s[0] + 16, s[1] - 23 - 46 * k)) && Math.abs(s[0] + 16) < 60)[0];
    check('three columns of slots to hang in: 5, 4 and 5', !!slot, slot ? slot.join() : 'none');
    const place = (lift, out) => T.all.rotate([0, 90, 0]).translate([slot[0] - cr.plan.blade / 2, slot[1] - pat.slot.l / 2 + (lift || 0), -(out || 0)]);
    let worstIn = 0, worstDrop = 0;
    for (let out = 12; out >= 0; out -= 1) worstIn = Math.max(worstIn, hit(plate, place(5.5, out)));
    for (let lift = 5.5; lift >= 0; lift -= 0.5) worstDrop = Math.max(worstDrop, hit(plate, place(lift, 0)));
    /* the cradle's back lies ON the plate's face - two meshes in one plane, hundredths of a mm³; a hook actually in the
       plate is whole mm³ (the next gates) */
    check('held 5.5 high, all fourteen hooks go in touching nothing', worstIn < 0.3, worstIn.toExponential(2));
    check('it drops touching nothing, and seated touches nothing', worstDrop < 0.3 && hit(plate, place(0, 0)) < 0.3, worstDrop.toExponential(2));
    const one = WC.make(wasm, { make: 'one', hooks: 1 }, pat, { click: 0 });
    check('pulled forward 0.5 the tabs are in the plate\'s back - fourteen of them', hit(plate, place(0, 0.5)) > 14, hit(plate, place(0, 0.5)).toFixed(2) + ' mm³');
    check('pushed down 0.5 the necks are in the slots; sideways 0.4 the blades are', hit(plate, place(-0.5, 0)) > 4 && hit(plate, place(0, 0).translate([0.4, 0, 0])) > 14 && hit(plate, place(0, 0).translate([-0.4, 0, 0])) > 14, hit(plate, place(-0.5, 0)).toFixed(2));
    const seated = place(0, 0), behind = seated.intersect(M.cube([400, 400, 40]).translate([-200, -200, 0.001])), hb = behind.boundingBox();
    const cols = [0, 16, 32].map(dx => behind.intersect(M.cube([4.9, 400, 40]).translate([slot[0] - 2.45 + dx, -200, 0])).volume());
    check('behind the plate\'s face nothing but three columns of hooks, 36.7 across and 8.2 deep', near(hb.max[0] - hb.min[0], 36.7, 0.02) && hb.max[2] <= 8.2 + 1e-3 && near(cols[0] + cols[1] + cols[2], behind.volume(), 0.5) && near(cols[0], cols[2], 0.5) && near(cols[1], cols[0] * 0.8, 0.5), cols.map(v => v.toFixed(1)).join(' / ') + ' of ' + behind.volume().toFixed(1) + ' mm³, ' + (hb.max[0] - hb.min[0]).toFixed(3) + ' across, ' + hb.max[2].toFixed(3) + ' deep');
    const wall = M.cube([400, 400, 2]).translate([-200, -200, 10]);
    check('it does not reach the wall behind the 5 mm posts', hit(wall, seated) === 0 && hit(wall, place(5.5, 0)) === 0 && one.ok);
  }

  console.log('5. the ribs');
  {
    const C = cr.plan.comb;
    /* a 2 mm rib standing on the arm, as tall as the teeth, right across the cradle */
    const rib = t => { const p = at(t - 1, 0); return M.cube([2, 12, 50]).translate([0, 0.05, -5]).rotate([0, 0, -th]).translate([p[0], p[1], 0]); };
    check('between the teeth there is 4 mm: a 2 mm rib at 110 down the arm touches nothing', near(C.teeth[1].t0 - C.teeth[0].t1, 4, 1e-9) && hit(T.all, rib(110)) < 0.01, hit(T.all, rib(110)).toExponential(1));
    check('so do ribs at 35 and 185', hit(T.all, rib(35)) < 0.01 && hit(T.all, rib(185)) < 0.01);
    check('the same rib 2.5 mm off its place is in a tooth: the box cannot slide past', hit(T.S, rib(112.5)) > 5 && hit(T.S, rib(107.5)) > 5 && hit(T.S, rib(37.5)) > 5);
  }

  console.log('6. the fields');
  {
    const off = WC.make(wasm, { comb: false, make: 'one' }, pat, {});
    check('Comb off: still three pieces, the spine with its hooks but no teeth', off.ok && off.parts.length === 3 && off.plan.comb === null && off.plan.spine.teeth.length === 0 && off.info.midHooks === 4 && off.parts[2].volume < cr.parts[2].volume - 3000 && /no comb/.test(off.text), off.ok ? off.text.slice(-40) : off.reason);
    const s2 = WC.make(wasm, { span: 2, make: 'one' }, pat, { click: 0 });
    check('Span 2: columns 64 apart, a 68.7 cradle, the spine\'s five hooks in the halves\' rows', s2.ok && s2.plan.across === 64 && near(s2.plan.thick, 68.7, 1e-9) && s2.plan.spine.mid.join() === '0,-46,-92,-138,-184' && s2.info.hookCount === 15, s2.ok ? s2.plan.thick + '' : s2.reason);
    if (s2.ok) { const T2 = together(s2); check('and it goes together too', hit(T2.A, T2.B) < 0.2 && hit(T2.A, T2.S) < 0.2 && hit(T2.B, T2.S) < 0.2 && closed(s2.parts[2].soup) === 0); }
    const grid = WC.plan({}, Object.assign({}, pat, { layout: 'grid' }), {});
    check('a plain grid plate gets an even span by itself, so there is a column in the middle', grid.ok && grid.span === 2 && grid.spine.mid.length === 5);
    const g1 = WC.plan({ span: 1 }, Object.assign({}, pat, { layout: 'grid' }), {});
    check('Span 1 on a grid: no column between, the spine has no hooks (and is only the rail)', g1.ok && g1.spine.mid.length === 0 && g1.spine.body.length === 2);
    const t3 = WC.plan({ teeth: 3 }, pat, {}), t3b = WC.plan({ teeth: 3, arm: 266 }, pat, {});
    check('three teeth need a 266 arm, and say so; at 266 they fit the arm but it is over the bed, and it says that', !t3.ok && /need an arm of 266 mm/.test(t3.reason) && t3b.ok && t3b.comb.teeth.length === 3 && t3b.warnings.some(w => /over 256/.test(w)), (t3.reason || '') + ' | ' + t3b.warnings.join('; '));
    const wide = WC.plan({ pitch: 60, gap: 6 }, pat, {});
    check('Pitch 60, Gap 6: teeth 54 long', wide.ok && wide.comb.len === 54 && wide.comb.ribs.join() === '35,95,155');
    const three = WC.plan({ hooks: 3 }, pat, {});
    check('3 hooks: a 114.8 back - the arm\'s lower end is still above the strut; 2 on the spine', three.ok && near(three.back, 114.78, 0.01) && three.F[1] > three.bBot + 20 && three.spine.mid.length === 2, three.ok ? three.back.toFixed(2) : three.reason);
    const one = WC.plan({ hooks: 1, arm: 120, teeth: 1 }, pat, {});
    check('1 hook: the strut drops to keep a truss under the arm; the spine is the rail alone', one.ok && one.bBot < one.F[1] - 12 / Math.cos(18 * Math.PI / 180) - 8 - 11.9 && one.spine.mid.length === 0, one.ok ? one.bBot.toFixed(1) : one.reason);
    const flat = WC.make(wasm, { tilt: 0, make: 'one' }, pat, {});
    check('Tilt 0: level, no fall, still closed', flat.ok && flat.plan.fall === 0 && near(flat.plan.reach, 225, 1e-9) && flat.parts.every(p => closed(p.soup) === 0));
    const far = WC.plan({ arm: 260 }, pat, {});
    check('a 260 arm is over the 256 bed, and says so', far.ok && far.warnings.some(w => /over 256/.test(w)), far.warnings.join('; '));
    const tight = WC.plan({}, pat, { fit: 0.1, catch: 6 });
    check('the Hook part\'s fit carries over: Fit 0.1 is a 4.9 blade (and spine), Catch 6 a shorter neck', tight.ok && near(tight.blade, 4.9, 1e-9) && near(tight.spine.t, 4.9, 1e-9) && tight.hook.neck < P.hook.neck);
    const lip = WC.make(wasm, { lip: 10, rearFin: 15, make: 'one' }, pat, {});
    check('a front lip and a rear fin can still be had: made, closed', lip.ok && lip.parts.every(p => closed(p.soup) === 0) && lip.plan.polys.some(q => q.n === 'lip') && lip.plan.polys.some(q => q.n === 'fin'));
  }

  console.log('7. refusals');
  {
    const why = (s, h) => { const r = WC.plan(s, pat, h || {}); return r.ok ? '(planned)' : r.reason; };
    check('no plate', /no plate to fit/.test(WC.plan({}, null, {}).reason));
    check('teeth past the end of the arm', /run off the end of the arm/.test(why({ teeth: 4 })), why({ teeth: 4 }));
    check('a tooth too short', /or more long/.test(why({ pitch: 14 })), why({ pitch: 14 }));
    check('an arm too thin for the spine\'s rail', /to take the spine/.test(why({ armT: 6 })), why({ armT: 6 }));
    check('a tilt past 45', /0 to 45/.test(why({ tilt: 60 })), why({ tilt: 60 }));
    check('a stand-off less than the frame', /stand-off/.test(why({ standoff: 4 })), why({ standoff: 4 }));
    check('no kernel', /kernel/.test(WC.make(null, {}, pat, {}).reason));
  }

  console.log(fails ? '\n' + fails + ' FAILED' : '\nall gates held');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
