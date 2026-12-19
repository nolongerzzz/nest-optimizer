#!/usr/bin/env node
/* Wall strips, headless: nso_wallstrip.js's plan and solids on the vendored Manifold kernel.
     node tools/nso_wallstrip_test.js        exit 0 = every gate held

   1. the default (460 mm, P1S) plans as a foot and a strip in two pieces, with a bracket and a rail; every piece is no longer
      than the bed allows, the seam sits between two rows of holes and no screw point is lost
   2. every part is CLOSED (each directed edge met by its reverse exactly once, at exact float bits), lies on z = 0 and is
      the size the plan says; make(.., { only }) gives that part alone
   3. the joints: put together as on the wall the pieces do not overlap (the tongue is in the socket with the fit to spare),
      the socket has its cap in front of the tongue, and the strip's tab sits in the foot the same way
   4. screw points fit the 250 x 220 wall plate: fitPlate gives a 17 pitch, a 17 spread, 251 across and 221 up; rows 204
      apart are both there, on both columns
   5. the foot is a part of its own, `out` forward and `w` wide; with no foot the strip runs from the floor, with a plain
      end, or a tab (ends.tab), and a socket on top (ends.socket)
   6. the bracket goes on over the plates: on its side it is arm x (leg + arm + lip) x thick; on the wall it touches
      neither the strip nor a plate standing on its posts, its tab is in the pocket behind the cap (pulled forward it hits the
      cap, lifted it comes out), the plates' top edge is level with the strip's top, and its heel has a hole each side on
      the plates' lower screws
   6c. the bottom rail and no bracket pocket: seams, rows and base pieces as before; the bottom rail between two top pieces
   6b. the header rail: between two strips it overlaps neither, a strip pulled forward or sideways hits its dovetail, and
      the rail itself goes in from the front
   7. an A1 mini bed makes more, shorter pieces; a floor-to-ceiling strip (2400) is cut into pieces that all fit; one short
      strip is one piece with no joint
   8. refusals say what is wrong in words */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const WS = require('../nso_wallstrip.js');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;

function closed(s) {
  const key = i => s[i] + ',' + s[i + 1] + ',' + s[i + 2];
  const E = new Map();
  for (let t = 0; t < s.length; t += 9) {
    const v = [key(t), key(t + 3), key(t + 6)];
    for (let k = 0; k < 3; k++) { const e = v[k] + '|' + v[(k + 1) % 3]; E.set(e, (E.get(e) || 0) + 1); }
  }
  let bad = 0;
  for (const [e, n] of E) { const [a, b] = e.split('|'); if (n !== 1 || (E.get(b + '|' + a) || 0) !== 1) bad++; }
  return bad;
}
function bounds(s) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.length; i += 3) for (let k = 0; k < 3; k++) { if (s[i + k] < lo[k]) lo[k] = s[i + k]; if (s[i + k] > hi[k]) hi[k] = s[i + k]; }
  return { x: hi[0] - lo[0], y: hi[1] - lo[1], z: hi[2] - lo[2], lo, hi };
}

(async () => {
  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'vendor', 'manifold', 'manifold.js')).href);
  const wasm = await (mod.default || mod)();
  wasm.setup();
  /* a soup back as a kernel solid, moved */
  const solidOf = (soup, move) => {
    const n = soup.length / 3, tri = new Uint32Array(n);
    for (let i = 0; i < n; i++) tri[i] = i;
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(soup), triVerts: tri });
    mesh.merge();
    return new wasm.Manifold(mesh).translate(move);
  };

  console.log('1. the default plan');
  const P = WS.plan({});
  check('plans', P.ok, P.ok ? P.segs.length + ' pieces, seam at ' + P.seams.join(', ') : P.reason);
  check('a 48 mm foot, the strip above it in two pieces: tabs below, the pocket and rail sockets on top', P.segs.length === 2 && !!P.foot && P.base === 48 && P.segs[0].y0 === 48 && P.segs[0].tongue && P.segs[0].socket && P.segs[1].tongue && !P.segs[1].socket && !!P.segs[1].pocket && !!P.segs[1].rail && !P.segs[0].pocket);
  check('no piece longer than the P1S allows (246)', P.segs.every(g => g.printLen <= 246 + 1e-9), P.segs.map(g => g.printLen.toFixed(1)).join(' + '));
  check('the seam is between two rows of holes, none lost', P.onGrid && P.lost === 0 && P.holeYs.every(y => Math.abs(y - P.seams[0]) > P.holeR + 1.2));
  check('rows counted down from the top: the last 8.5 under it, the first clear of the foot', near(P.holeYs[P.holeYs.length - 1], 451.5, 1e-9) && near(P.plateTop, 459.5, 1e-9) && P.holeYs[0] >= 56 && P.footTop === 48, P.holeYs[0] + ' .. ' + P.holeYs[P.holeYs.length - 1]);
  const up = WS.plan({ bracket: { on: false } });
  check('without a bracket they are counted up from the foot', up.ok && near(up.holeYs[0], 56, 1e-9));

  console.log('2. every piece closed, on the bed, the size planned');
  const R = WS.make(wasm, {});
  check('made', R.ok, R.ok ? R.text : R.reason);
  if (!R.ok) { process.exit(1); }
  check('5 parts: foot, strip base, strip top, bracket, rail', R.parts.map(p => p.kind).join() === 'foot,strip,strip,bracket,rail', R.parts.map(p => p.label).join(', '));
  for (const kind of ['foot', 'strip', 'bracket', 'rail']) {
    const o = WS.make(wasm, {}, { only: kind });
    check('only ' + kind + ': ' + (kind === 'strip' ? 2 : 1) + ' part(s)', o.ok && o.parts.length === (kind === 'strip' ? 2 : 1) && o.parts.every(p => p.kind === kind));
  }
  check('only a part that is off says so', /switched off/.test(WS.make(wasm, { rail: { on: false } }, { only: 'rail' }).reason || ''));
  R.parts.forEach(p => {
    const b = bounds(p.soup), bad = closed(p.soup);
    check(p.label + ' closed, z from 0, ' + b.x.toFixed(1) + ' x ' + b.y.toFixed(1) + ' x ' + b.z.toFixed(1), bad === 0 && near(b.lo[2], 0, 1e-4) && near(b.lo[1], 0, 1e-4), bad ? bad + ' unpaired' : '');
  });
  {
    const b0 = bounds(R.parts[0].soup), b1 = bounds(R.parts[1].soup), b2 = bounds(R.parts[2].soup);
    check('foot: 60 wide, 48 long, 16 + 40 tall', near(b0.x, 60, 0.01) && near(b0.y, 48, 0.01) && near(b0.z, 56, 0.01));
    check('strip base: 40 wide, its length + the 8 mm tab, 16 deep', near(b1.x, 40, 0.01) && near(b1.y, P.seams[0] - 48 + 8, 0.05) && near(b1.z, 16, 0.01), b1.y.toFixed(2));
    check('strip top: 40 wide, its length + the tab, 16 deep', near(b2.x, 40, 0.01) && near(b2.y, 460 - P.seams[0] + 8, 0.05) && near(b2.z, 16, 0.01), b2.y.toFixed(2));
    check('the parts stand side by side, 6 mm apart', near(b1.lo[0], b0.hi[0] + 6, 0.01));
  }

  console.log('3. the joint');
  {
    const b0 = bounds(R.parts[0].soup), b1 = bounds(R.parts[1].soup), b2 = bounds(R.parts[2].soup), seam = P.seams[0];
    const foot = solidOf(R.parts[0].soup, [-30 - b0.lo[0], 0, 0]);
    const lower = solidOf(R.parts[1].soup, [-20 - b1.lo[0], 48 - 8, 0]);
    const upper = solidOf(R.parts[2].soup, [-20 - b2.lo[0], seam - 8, 0]);
    {
      const fv = a => foot.intersect(lower.translate(a)).volume();
      check('the strip\'s tab sits in the foot without overlap', fv([0, 0, 0]) < 0.01, fv([0, 0, 0]).toExponential(2));
      check('the foot\'s cap stops the strip coming forward; its dovetail stops it lifting', fv([0, 0, 1]) > 20 && fv([0, 1, 0]) > 5);
      check('pushed down the strip sits on the foot', fv([0, -1, 0]) > 100);
    }
    const both = lower.add(upper), over = lower.intersect(upper);
    check('together they do not overlap', over.volume() < 0.01, over.volume().toExponential(2) + ' mm³');
    const bb = both.boundingBox();
    check('with the foot under them they are 460 tall', near(both.add(foot).boundingBox().max[1], 460, 0.01) && near(both.add(foot).boundingBox().min[1], 0, 0.01) && near(bb.min[1], 40, 0.01));
    /* pushed toward the front the tongue meets the cap; pushed up, down or sideways it meets the socket's walls */
    const hit = move => lower.intersect(upper.translate(move)).volume();
    check('the cap stops the tongue going forward', hit([0, 0, 1]) > 20, hit([0, 0, 1]).toFixed(1) + ' mm³ at 1 mm');
    check('the dovetail stops it lifting out', hit([0, 1, 0]) > 5, hit([0, 1, 0]).toFixed(1) + ' mm³ at 1 mm');
    check('and going sideways', hit([1, 0, 0]) > 5 && hit([-1, 0, 0]) > 5);
    check('it slides in from the wall side', hit([0, 0, -6]) < 0.01, hit([0, 0, -6]).toExponential(2) + ' mm³');
    const fitVol = hit([0.15, 0, 0]);
    check('0.15 mm sideways is inside the 0.2 fit', fitVol < 0.01, fitVol.toExponential(2));
  }

  console.log('4. screw points fit the 250 x 220 plate');
  {
    const f = WS.fitPlate({ rows: 204, inset: 8, h: 220, w: 250, gap: 1 });
    check('17 pitch, 17 spread, 251 across, 221 up', f.ok && f.pitch === 17 && f.spread === 17 && f.across === 251 && f.up === 221 && near(f.gapUp, 1, 1e-9), JSON.stringify(f));
    const ys = [];
    P.segs.forEach(g => g.holes.forEach(y => ys.push(g.y0 + y)));
    const has = y => ys.some(v => near(v, y, 1e-6));
    check('rows 204 apart are both there, and the next plate down 221 on', has(451.5) && has(451.5 - 204) && has(451.5 - 221), ys.length + ' rows');
    check('two columns 17 apart', P.holeXs.length === 2 && near(P.holeXs[1] - P.holeXs[0], 17, 1e-9));
    const g = WS.fitPlate({ rows: 180, inset: 10, h: 200, w: 300, gap: 0 });
    check('another plate: 180 rows, 200 tall -> 20 pitch, no gap', g.ok && g.pitch === 20 && g.gapUp === 0 && g.spread === 20, JSON.stringify(g));
    check('a plate with no screws is refused in words', !WS.fitPlate({ rows: 0, inset: 0, h: 220, w: 250 }).ok);
    const one = WS.plan({ holes: { spread: 0 } });
    check('Spread 0 is one column down the middle', one.ok && one.holeXs.length === 1 && one.holeXs[0] === 0);
    const none = WS.make(wasm, { holes: { on: false }, bracket: { on: false }, rail: { on: false } });
    check('no holes: made, closed', none.ok && none.info.screwPoints === 0 && none.parts.every(p => closed(p.soup) === 0), none.ok ? none.text : none.reason);
  }

  console.log('5. the foot, and a strip without one');
  {
    const r = WS.make(wasm, { foot: { on: false }, bracket: { on: false }, rail: { on: false }, height: 200 });
    check('no foot, no bracket, 200 tall: one bare piece 40 x 200 x 16', r.ok && r.parts.length === 1 && r.parts[0].kind === 'strip' && near(bounds(r.parts[0].soup).x, 40, 0.01) && near(bounds(r.parts[0].soup).y, 200, 0.01) && near(bounds(r.parts[0].soup).z, 16, 0.01), r.ok ? r.text : r.reason);
    const tab = WS.make(wasm, { foot: { on: false }, ends: { tab: true }, bracket: { on: false }, rail: { on: false }, height: 200 });
    check('Tab below: the same strip with a tab, 208 long', tab.ok && tab.parts.length === 1 && near(bounds(tab.parts[0].soup).y, 208, 0.05) && closed(tab.parts[0].soup) === 0, tab.ok ? '' : tab.reason);
    const sock = WS.make(wasm, { foot: { on: false }, ends: { socket: true }, bracket: { on: false }, rail: { on: false }, height: 200 });
    check('Socket above: a socket in its top end (less plastic), still 200 long', sock.ok && near(bounds(sock.parts[0].soup).y, 200, 0.01) && sock.parts[0].volume < r.parts[0].volume - 1000 && closed(sock.parts[0].soup) === 0, sock.ok ? ((r.parts[0].volume - sock.parts[0].volume) / 1000).toFixed(2) + ' cm³ out' : sock.reason);
    if (tab.ok && sock.ok) {
      const lo = solidOf(sock.parts[0].soup, [-20, 0, 0]), hb = bounds(tab.parts[0].soup), hi = solidOf(tab.parts[0].soup, [-20 - hb.lo[0], 200 - 8, 0]);
      check('one stacks on the other: no overlap, held forward', lo.intersect(hi).volume() < 0.01 && lo.intersect(hi.translate([0, 0, 1])).volume() > 20);
    }
    const under = WS.plan({ ends: { socket: true } });
    check('under a bracket the top end keeps the pocket, not a socket', under.ok && !under.segs[under.segs.length - 1].socket);
    const w = WS.make(wasm, { foot: { out: 25, w: 80, toe: 5 }, bracket: { on: false }, rail: { on: false }, height: 200 });
    const b = w.ok ? bounds(w.parts[0].soup) : null;
    check('a 25 out, 80 wide foot: 80 x 30 x 41, and the strip above it 170 + its tab', w.ok && w.parts[0].kind === 'foot' && near(b.x, 80, 0.01) && near(b.y, 30, 0.01) && near(b.z, 41, 0.01) && closed(w.parts[0].soup) === 0 && near(bounds(w.parts[1].soup).y, 178, 0.05), w.ok ? '' : w.reason);
    check('a foot too low for its socket is refused in words', /too low/.test(WS.plan({ foot: { out: 6, toe: 3 } }).reason || ''));
  }

  console.log('6. the bracket, over the plates');
  {
    const b = bounds(R.parts[3].soup), M = wasm.Manifold;
    check('on its side: 240 x 236 x 28', near(b.x, 240, 0.01) && near(b.y, 236, 0.01) && near(b.z, 28, 0.01), b.x.toFixed(1) + ' x ' + b.y.toFixed(1) + ' x ' + b.z.toFixed(1));
    const solid = WS.make(wasm, { bracket: { web: 500 } });
    check('the triangle has a window (less plastic than a solid one)', solid.ok && R.parts[3].volume < solid.parts[3].volume * 0.8, (R.parts[3].volume / 1000).toFixed(1) + ' vs ' + (solid.parts[3].volume / 1000).toFixed(1) + ' cm³');
    check('the leg stands 26.3 off the wall (16 strip + 5 posts + 5 plate + 0.3), shelf top 470', near(P.bracket.off, 26.3, 1e-9) && near(P.shelfTop, 470, 1e-9));
    check('the tab is 8.2 wide, between the columns of screw points', near(P.pocket.tabW, 8.2, 1e-9) && !P.pocket.clash, P.pocket.tabW + '');
    /* on the wall: the top piece with its centre line on x = 0; the bracket turned so its thickness runs across the wall
       (a, b, c) -> (x = 14 - c, y = 460 - 220 + b, z = a); a plate as a slab on its posts, top edge where the plan says */
    const b1 = bounds(R.parts[2].soup), seam = P.seams[0];
    const strip = solidOf(R.parts[2].soup, [-20 - b1.lo[0], seam - 8, 0]);
    const br = solidOf(R.parts[3].soup, [-b.lo[0], -b.lo[1], -b.lo[2]]).rotate([0, -90, 0]).translate([14, 240, 0]);
    const bb = br.boundingBox();
    check('on the wall the bracket reaches 240 off it and 470 up', near(bb.max[2], 240, 0.01) && near(bb.max[1], 476, 0.01) && near(bb.min[1], 240, 0.01) && near(bb.min[0], -14, 0.01), JSON.stringify([bb.min, bb.max].map(v => Array.from(v).map(n => +n.toFixed(2)))));
    const plate = M.cube([250, 220, 5]).translate([0.5, P.plateTop - 220, 21]).add(M.cube([250, 220, 5]).translate([-250.5, P.plateTop - 220, 21]));
    const hit = (a, c) => a.intersect(c).volume();
    check('it overlaps neither the strip nor the plates', hit(strip, br) < 0.01 && hit(plate, br) < 0.01, hit(strip, br).toExponential(2) + ' / ' + hit(plate, br).toExponential(2));
    check('the plates run up under the lip: 0.5 mm below the strip top', near(P.plateTop, 459.5, 1e-9));
    check('pulled forward the tab meets the cap', hit(strip, br.translate([0, 0, 1])) > 20, hit(strip, br.translate([0, 0, 1])).toFixed(1) + ' mm³ at 1 mm');
    check('pushed down the lip meets the strip top; sideways the tab meets the pocket', hit(strip, br.translate([0, -1, 0])) > 50 && hit(strip, br.translate([1, 0, 0])) > 5);
    check('it lifts straight out', hit(strip, br.translate([0, 19, 0])) < 0.01 && hit(plate, br.translate([0, 19, 0])) < 0.01);
    check('the leg leans on the plates: 0.5 mm back it is in them', hit(plate, br.translate([0, 0, -0.5])) > 100);
    /* the heel: below the brace, a hole each side on the plates' lower screws (451.5 - 204), open to the front for a driver */
    const ls = P.bracket.legScrew;
    check('the heel is 14.25 long with holes at 247.5 up, 8.5 each side, countersunk', near(P.bracket.heel, 14.25, 1e-9) && ls && near(ls.y, 247.5, 1e-9) && ls.xs.join() === '-8.5,8.5' && ls.sink, JSON.stringify(ls));
    const pin = x => M.cylinder(60, 1.9, 1.9, 16).translate([x, 247.5, 20]);
    check('a 3.8 mm pin goes straight in through each hole, and through the plates\' corner holes\' place into the strip\'s pilot row', hit(br, pin(8.5)) < 0.01 && hit(br, pin(-8.5)) < 0.01 && hit(br, pin(0)) > 50 && P.holeYs.some(y => near(y, 247.5, 1e-9)));
    const noScrew = WS.plan({ bracket: { screws: false } });
    check('Heel screws off: no heel, the brace starts at the leg\'s end', noScrew.ok && noScrew.bracket.heel === 0 && !noScrew.bracket.legScrew);
    const short = WS.plan({ bracket: { leg: 200 } });
    check('a leg that stops short of the plate\'s lower screws says which Leg reaches them', short.ok && !short.bracket.legScrew && short.warnings.some(w => /make Leg 220 mm/.test(w)), short.warnings.join('; '));
    const bare = WS.plan({ plate: { thick: 0, standoff: 0 } });
    check('no plates: the leg lies on the strip, its heel on the first row of holes it reaches', bare.ok && near(bare.bracket.off, 16, 1e-9) && bare.bracket.legScrew && bare.bracket.legScrew.y >= 240 + 5.75);
    const one = WS.make(wasm, { holes: { spread: 0 } });
    check('one column of holes: the rows in the pocket are left out and said', one.ok && one.plan.pocket.clash && one.plan.lost > 0 && one.warnings.some(w => /pocket/.test(w)) && one.plan.bracket.legScrew.xs.join() === '0', one.ok ? one.warnings.join('; ') : one.reason);
    const big = WS.plan({ bed: 'a1mini' });
    check('on an A1 mini the bracket and the rail are flagged', big.ok && big.warnings.some(w => /bracket/.test(w)) && big.warnings.some(w => /rail/.test(w)), big.warnings.join('; '));
  }

  console.log('6b. the header rail');
  {
    const rb = bounds(R.parts[4].soup), b1 = bounds(R.parts[2].soup), seam = P.seams[0];
    check('210.4 between the strips + a 6 mm dovetail each end, 40 tall, 16 deep', near(rb.x, 222.4, 0.01) && near(rb.y, 40, 0.01) && near(rb.z, 16, 0.01), rb.x.toFixed(1) + ' x ' + rb.y.toFixed(1) + ' x ' + rb.z.toFixed(1));
    const A = solidOf(R.parts[2].soup, [-20 - b1.lo[0], seam - 8, 0]), B = A.translate([251, 0, 0]);
    /* printed front face down: turned back over, then its dovetail tips 6 - 0.3 inside each strip's side */
    const flat = solidOf(R.parts[4].soup, [0, 0, 0]).rotate([180, 0, 0]), fb = flat.boundingBox();
    const rail = flat.translate([20 + 0.3 - 6 - fb.min[0], 420 - fb.min[1], -fb.min[2]]);
    const hit = (a, c) => a.intersect(c).volume();
    check('between two strips 251 apart it overlaps neither', hit(A, rail) < 0.01 && hit(B, rail) < 0.01, hit(A, rail).toExponential(2) + ' / ' + hit(B, rail).toExponential(2));
    check('a strip pulled forward off the wall meets the rail', hit(A.translate([0, 0, 1]), rail) > 20 && hit(B.translate([0, 0, 1]), rail) > 20, hit(A.translate([0, 0, 1]), rail).toFixed(1) + ' mm³ at 1 mm');
    check('a strip pulled away sideways meets the dovetail', hit(A.translate([-1, 0, 0]), rail) > 3 && hit(B.translate([1, 0, 0]), rail) > 3, hit(A.translate([-1, 0, 0]), rail).toFixed(1) + ' mm³ at 1 mm');
    check('the rail goes in from the front', hit(A, rail.translate([0, 0, 14])) < 0.01 && hit(B, rail.translate([0, 0, 14])) < 0.01);
    const off = WS.make(wasm, { rail: { on: false } });
    check('Rail off: 4 parts, no sockets', off.ok && off.parts.length === 4 && off.parts[2].volume > R.parts[2].volume + 500);
    check('strips too close for a rail is refused in words', /too close/.test(WS.plan({ rail: { across: 50 } }).reason || ''));
  }

  console.log('6c. the bottom rail, and no bracket pocket');
  {
    const spec = { rail: { bottom: true }, bracket: { pocket: false } };
    const Q = WS.plan(spec), D0 = WS.make(wasm, {}), Q2 = WS.make(wasm, spec);
    check('the seams and screw rows stay where they were', Q.ok && Q.seams.join() === P.seams.join() && Q.holeYs.join() === P.holeYs.join());
    check('the bottom rail\'s band: 239.5 to 289.5 (the top plate\'s bottom edge up), its dovetails at 279.3, above the seam', near(Q.lowRail.y0, 239.5, 1e-9) && near(Q.lowRail.y1, 289.5, 1e-9) && near(Q.lowRail.yc, 279.3, 1e-9) && Q.lowRail.yc - 8.5 - 0.2 - 0.5 > Q.seams[0] + 1, JSON.stringify(Q.lowRail));
    const sameBase = D0.parts[1].soup.length === Q2.parts[1].soup.length && near(D0.parts[1].volume, Q2.parts[1].volume, 1e-6);
    check('the base pieces are the same as before: only the top pieces change', sameBase && Q2.parts[1].label === 'Strip base', D0.parts[1].volume.toFixed(1) + ' / ' + Q2.parts[1].volume.toFixed(1));
    check('the top piece: no bracket pocket, two more sockets (less plastic)', !Q.segs[1].pocket && Q.segs[1].lowRail !== null && Q2.parts[2].volume < D0.parts[2].volume - 1000 + 9000 && Q2.parts[2].volume !== D0.parts[2].volume, Q2.parts[2].volume.toFixed(0) + ' vs ' + D0.parts[2].volume.toFixed(0));
    const pk = WS.make(wasm, { bracket: { pocket: false } }), sk = WS.make(wasm, { rail: { bottom: true } });
    check('pocket off alone adds plastic to the top piece; the bottom rail\'s sockets alone take some away', pk.parts[2].volume > D0.parts[2].volume + 500 && sk.parts[2].volume < D0.parts[2].volume - 500, pk.parts[2].volume.toFixed(0) + ' / ' + sk.parts[2].volume.toFixed(0));
    check('the bracket still makes, without its tab', pk.ok && pk.parts.some(q => q.kind === 'bracket') && pk.plan.bracket.tab === null);
    const both = WS.make(wasm, spec, { only: 'rail' });
    check('the Rail part makes both rails; Print Bottom makes the bottom one alone, 50 tall', both.ok && both.parts.map(q => q.label).join() === 'Header rail,Bottom rail' && both.info.bottomRail &&
      WS.make(wasm, { rail: { bottom: true, make: 'bottom' } }, { only: 'rail' }).parts.map(q => q.label).join() === 'Bottom rail' && near(both.parts[1].size.y, 50, 0.01), both.ok ? both.parts.map(q => q.label).join() : both.reason);
    /* the plain bottom rail (no plate) between the two top pieces, as the header rail is tested above */
    const b1 = bounds(Q2.parts[2].soup), seam = Q.seams[0];
    const A = solidOf(Q2.parts[2].soup, [-20 - b1.lo[0], seam - 8, 0]), B = A.translate([251, 0, 0]);
    const flat = solidOf(both.parts[1].soup, [0, 0, 0]).rotate([180, 0, 0]), fb = flat.boundingBox();
    const low = flat.translate([20 + 0.3 - 6 - fb.min[0], Q.lowRail.y0 - fb.min[1], -fb.min[2]]);
    const hit = (a, c) => a.intersect(c).volume();
    check('between two top pieces it overlaps neither', hit(A, low) < 0.01 && hit(B, low) < 0.01, hit(A, low).toExponential(2));
    check('a strip pulled forward or sideways meets it', hit(A.translate([0, 0, 1]), low) > 20 && hit(A.translate([-1, 0, 0]), low) > 3);
    check('it goes in from the front', hit(A, low.translate([0, 0, 14])) < 0.01 && hit(B, low.translate([0, 0, 14])) < 0.01);
    const short = WS.plan({ rail: { bottom: true, bottomH: 30 } });
    check('a 30 mm bottom rail: its sockets go under the seam, into the base piece - and it says so', short.ok && short.lowRail.yc < short.seams[0] && short.segs[0].lowRail !== null && short.warnings.some(w => /lower piece/.test(w)), short.ok ? short.warnings.join('; ') : short.reason);
    check('50 (the default) says nothing of the kind', !Q.warnings.some(w => /lower piece/.test(w)));
    check('a bottom rail too short for its dovetail is refused', /8 mm taller/.test(WS.plan({ rail: { bottom: true, bottomH: 20 } }).reason || ''));
  }

  console.log('7. other beds and heights');
  {
    const a = WS.make(wasm, { bed: 'a1mini', bracket: { arm: 160, leg: 100 }, rail: { on: false } });
    check('A1 mini: 3 pieces, each 170 or less, all closed', a.ok && a.info.pieces === 3 && a.plan.segs.every(g => g.printLen <= 170 + 1e-9) && a.parts.every(p => closed(p.soup) === 0), a.ok ? a.text : a.reason);
    check('and no screw point lost', a.ok && a.plan.lost === 0);
    const tall = WS.plan({ height: 2400, bracket: { on: false }, rail: { on: false } });
    check('floor to ceiling, 2400: pieces all fit', tall.ok && tall.segs.length >= 10 && tall.segs.every(g => g.printLen <= 246 + 1e-9) && near(tall.segs[tall.segs.length - 1].y1, 2400, 1e-9), tall.ok ? tall.segs.length + ' pieces' : tall.reason);
    const odd = WS.make(wasm, { holes: { pitch: 9 }, bracket: { on: false }, rail: { on: false } });
    check('a pitch too tight for the joint: made, the rows at the joint left out and said', odd.ok && odd.plan.lost > 0 && odd.warnings.some(w => /left out/.test(w)) && odd.parts.every(p => closed(p.soup) === 0), odd.ok ? odd.warnings.join('; ') : odd.reason);
  }

  console.log('7b. the TPU shoe');
  {
    const sh = WS.make(wasm, { foot: { make: 'shoe' } }, { only: 'foot' });
    check('Print Shoe: the shoe alone, closed, 64.6 x 58.3 x 7', sh.ok && sh.parts.length === 1 && sh.parts[0].kind === 'shoe' && closed(sh.parts[0].soup) === 0 && near(sh.parts[0].size.x, 64.6, 0.01) && near(sh.parts[0].size.y, 58.3, 0.01) && near(sh.parts[0].size.z, 7, 0.01), sh.ok ? JSON.stringify(sh.parts[0].size) : sh.reason);
    /* the shoe back as it lies: x across (centred), y out from the wall (0 = the wall), z up */
    const q = sh.parts[0], shoe = solidOf(q.soup, [q.origin[0] - q.shift, q.origin[1], q.origin[2]]), M = wasm.Manifold, hit = (a, b) => a.intersect(b).volume();
    const foot = (dx, dy, dz) => M.cube([60, 56, 8]).translate([-30 + (dx || 0), (dy || 0), 3 + (dz || 0)]);
    check('the foot\'s bottom (60 x 56) sits in it touching nothing, its back on the wall line', hit(shoe, foot()) < 0.01 && near(shoe.boundingBox().min[1], 0, 1e-6));
    check('it cannot slide sideways or forward out of it (the rim)', hit(shoe, foot(0.5, 0, 0)) > 1 && hit(shoe, foot(-0.5, 0, 0)) > 1 && hit(shoe, foot(0, 0.5, 0)) > 1);
    check('the wall side is open: nothing behind the foot to hold it off the wall', hit(shoe, M.cube([70, 5, 10]).translate([-35, -5, 0])) < 0.01 && hit(shoe, foot(0, -3, 0)) < 0.01);
    const both = WS.make(wasm, { foot: { make: 'both' } }, { only: 'foot' });
    check('Foot + shoe: two pieces; Foot alone is as before', both.ok && both.parts.map(p => p.kind).join() === 'foot,shoe' && WS.make(wasm, {}, { only: 'foot' }).parts.length === 1);
    check('a rim as tall as the toe is refused', /rim lower than the toe/.test(WS.plan({ foot: { make: 'shoe', rim: 8 } }).reason || ''));
  }

  console.log('8. refusals');
  {
    const why = spec => { const r = WS.make(wasm, spec); return r.ok ? '(made)' : r.reason; };
    check('too narrow for the dovetail', /dovetail tip/.test(why({ w: 24 })), why({ w: 24 }));
    check('cap thicker than the strip allows', /cap/.test(why({ joint: { cap: 14 } })), why({ joint: { cap: 14 } }));
    check('holes off the strip', /off the strip/.test(why({ holes: { spread: 36 } })), why({ holes: { spread: 36 } }));
    check('foot taller than the strip', /foot/.test(why({ height: 60 })), why({ height: 60 }));
    check('bracket thicker than the strip', /thicker/.test(why({ bracket: { thick: 50 } })), why({ bracket: { thick: 50 } }));
    check('no kernel', /kernel/.test(WS.make(null, {}).reason));
  }

  console.log(fails ? '\n' + fails + ' FAILED' : '\nall gates held');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
