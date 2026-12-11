#!/usr/bin/env node
/* Wall strips, headless: nso_wallstrip.js's plan and solids on the vendored Manifold kernel.
     node tools/nso_wallstrip_test.js        exit 0 = every gate held

   1. the default (460 mm, P1S) plans as two pieces with a foot and a bracket; every piece is no longer than the bed allows,
      the seam sits between two rows of holes and no screw point is lost
   2. every piece is CLOSED (each directed edge met by its reverse exactly once, at exact float bits), lies on z = 0 and is
      the size the plan says: the strip pieces on their backs, the bracket on its side
   3. the joint: put together as on the wall the two pieces do not overlap (the tongue is in the socket with the fit to
      spare), the socket has its cap in front of the tongue, and the two make the full height
   4. screw points fit the 250 x 220 wall plate: fitPlate gives a 17 pitch, a 17 spread, 251 across and 221 up; rows 204
      apart are both there, on both columns
   5. the foot stands `out` forward and `w` wide; without it the piece is the bare strip
   6. the bracket: arm x (leg + arm + lip) x thick on its side, two screw holes through the lip that line up with the pilot
      holes in the strip's top end, a window in the triangle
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
  check('two pieces, a foot below and the bracket holes above', P.segs.length === 2 && P.segs[0].foot && !P.segs[0].tongue && P.segs[0].socket && P.segs[1].tongue && !P.segs[1].socket && P.segs[1].endHoles);
  check('no piece longer than the P1S allows (246)', P.segs.every(g => g.printLen <= 246 + 1e-9), P.segs.map(g => g.printLen.toFixed(1)).join(' + '));
  check('the seam is between two rows of holes, none lost', P.onGrid && P.lost === 0 && P.holeYs.every(y => Math.abs(y - P.seams[0]) > P.holeR + 1.2));
  check('first row of holes just above the foot', near(P.holeYs[0], 56, 1e-9) && P.footTop === 48, P.holeYs[0] + '');

  console.log('2. every piece closed, on the bed, the size planned');
  const R = WS.make(wasm, {});
  check('made', R.ok, R.ok ? R.text : R.reason);
  if (!R.ok) { process.exit(1); }
  check('3 parts: foot piece, top piece, bracket', R.parts.length === 3 && R.parts[2].kind === 'bracket', R.parts.map(p => p.label).join(', '));
  R.parts.forEach(p => {
    const b = bounds(p.soup), bad = closed(p.soup);
    check(p.label + ' closed, z from 0, ' + b.x.toFixed(1) + ' x ' + b.y.toFixed(1) + ' x ' + b.z.toFixed(1), bad === 0 && near(b.lo[2], 0, 1e-4) && near(b.lo[1], 0, 1e-4), bad ? bad + ' unpaired' : '');
  });
  {
    const b0 = bounds(R.parts[0].soup), b1 = bounds(R.parts[1].soup);
    check('foot piece: 60 wide, seam long, 16 + 40 tall', near(b0.x, 60, 0.01) && near(b0.y, P.seams[0], 0.01) && near(b0.z, 56, 0.01));
    check('top piece: 40 wide, its length + the 8 mm tongue, 16 deep', near(b1.x, 40, 0.01) && near(b1.y, 460 - P.seams[0] + 8, 0.05) && near(b1.z, 16, 0.01), b1.y.toFixed(2));
    check('the parts stand side by side, 6 mm apart', near(b1.lo[0], b0.hi[0] + 6, 0.01));
  }

  console.log('3. the joint');
  {
    const b0 = bounds(R.parts[0].soup), b1 = bounds(R.parts[1].soup), seam = P.seams[0];
    const lower = solidOf(R.parts[0].soup, [-(b0.lo[0] + b0.hi[0]) / 2, 0, 0]);
    const upper = solidOf(R.parts[1].soup, [-(b1.lo[0] + b1.hi[0]) / 2, seam - 8, 0]);
    const both = lower.add(upper), over = lower.intersect(upper);
    check('together they do not overlap', over.volume() < 0.01, over.volume().toExponential(2) + ' mm³');
    const bb = both.boundingBox();
    check('together they are 460 tall', near(bb.max[1] - bb.min[1], 460, 0.01));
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
    check('rows 204 apart are both there, and the next plate up 221 on', has(56) && has(56 + 204) && has(56 + 221), ys.length + ' rows');
    check('two columns 17 apart', P.holeXs.length === 2 && near(P.holeXs[1] - P.holeXs[0], 17, 1e-9));
    const g = WS.fitPlate({ rows: 180, inset: 10, h: 200, w: 300, gap: 0 });
    check('another plate: 180 rows, 200 tall -> 20 pitch, no gap', g.ok && g.pitch === 20 && g.gapUp === 0 && g.spread === 20, JSON.stringify(g));
    check('a plate with no screws is refused in words', !WS.fitPlate({ rows: 0, inset: 0, h: 220, w: 250 }).ok);
    const one = WS.plan({ holes: { spread: 0 } });
    check('Spread 0 is one column down the middle', one.ok && one.holeXs.length === 1 && one.holeXs[0] === 0);
    const none = WS.make(wasm, { holes: { on: false }, bracket: { on: false } });
    check('no holes: made, closed', none.ok && none.info.screwPoints === 0 && none.parts.every(p => closed(p.soup) === 0), none.ok ? none.text : none.reason);
  }

  console.log('5. the foot');
  {
    const r = WS.make(wasm, { foot: { on: false }, bracket: { on: false }, height: 200 });
    check('no foot, no bracket, 200 tall: one bare piece 40 x 200 x 16', r.ok && r.parts.length === 1 && near(bounds(r.parts[0].soup).x, 40, 0.01) && near(bounds(r.parts[0].soup).y, 200, 0.01) && near(bounds(r.parts[0].soup).z, 16, 0.01), r.ok ? r.text : r.reason);
    const w = WS.make(wasm, { foot: { out: 25, w: 80, toe: 5 }, bracket: { on: false }, height: 200 });
    const b = w.ok ? bounds(w.parts[0].soup) : null;
    check('a 25 out, 80 wide foot', w.ok && near(b.x, 80, 0.01) && near(b.z, 41, 0.01) && closed(w.parts[0].soup) === 0, w.ok ? '' : w.reason);
    const bare = r.ok ? r.parts[0].volume : 0, withFoot = w.ok ? w.parts[0].volume : 0;
    check('the foot adds plastic', withFoot > bare + 20000, ((withFoot - bare) / 1000).toFixed(1) + ' cm³');
  }

  console.log('6. the bracket');
  {
    const b = bounds(R.parts[2].soup);
    check('on its side: 240 x 156 x 24', near(b.x, 240, 0.01) && near(b.y, 156, 0.01) && near(b.z, 24, 0.01), b.x.toFixed(1) + ' x ' + b.y.toFixed(1) + ' x ' + b.z.toFixed(1));
    const solid = WS.make(wasm, { bracket: { web: 500 } });
    check('the triangle has a window (less plastic than a solid one)', solid.ok && R.parts[2].volume < solid.parts[2].volume * 0.8, (R.parts[2].volume / 1000).toFixed(1) + ' vs ' + (solid.parts[2].volume / 1000).toFixed(1) + ' cm³');
    check('its two screws line up with the top end pilot holes', P.endXs.length === 2 && near(P.endXs[0], -6, 1e-9) && near(P.endXs[1], 6, 1e-9) && near(P.shelfTop, 470, 1e-9));
    /* on the wall: bracket (a, b, c) -> strip (x = c - thick / 2, y = top + b, z = a); a probe pin down each screw hole
       touches neither the bracket nor the strip */
    const top = bounds(R.parts[1].soup), up = solidOf(R.parts[1].soup, [-(top.lo[0] + top.hi[0]) / 2, 0, 0]);
    const br = solidOf(R.parts[2].soup, [-b.lo[0], -b.lo[1], -b.lo[2]]);
    const pinStrip = x => wasm.Manifold.cylinder(14, 1.5, 1.5, 16).rotate([-90, 0, 0]).translate([x, top.hi[1] - 14.5, 8]);
    const pinBr = c => wasm.Manifold.cylinder(9, 1.9, 1.9, 16).rotate([-90, 0, 0]).translate([8, 140 + 0.5, c]);
    check('pins fit the strip end holes', up.intersect(pinStrip(-6)).volume() < 1e-6 && up.intersect(pinStrip(6)).volume() < 1e-6 && up.intersect(pinStrip(0)).volume() > 10);
    check('pins fit the bracket lip holes', br.intersect(pinBr(6)).volume() < 1e-6 && br.intersect(pinBr(18)).volume() < 1e-6 && br.intersect(pinBr(12)).volume() > 10);
    const big = WS.plan({ bed: 'a1mini' });
    check('on an A1 mini the 240 arm is flagged', big.ok && big.warnings.some(w => /bracket/.test(w)), big.warnings.join('; '));
    const thin = WS.plan({ bracket: { thick: 14 } });
    check('a 14 mm bracket has one screw', thin.ok && thin.endXs.length === 1 && thin.endXs[0] === 0, thin.ok ? '' : thin.reason);
  }

  console.log('7. other beds and heights');
  {
    const a = WS.make(wasm, { bed: 'a1mini', bracket: { arm: 160, leg: 100 } });
    check('A1 mini: 3 pieces, each 170 or less, all closed', a.ok && a.info.pieces === 3 && a.plan.segs.every(g => g.printLen <= 170 + 1e-9) && a.parts.every(p => closed(p.soup) === 0), a.ok ? a.text : a.reason);
    check('and no screw point lost', a.ok && a.plan.lost === 0);
    const tall = WS.plan({ height: 2400, bracket: { on: false } });
    check('floor to ceiling, 2400: pieces all fit', tall.ok && tall.segs.length >= 10 && tall.segs.every(g => g.printLen <= 246 + 1e-9) && near(tall.segs[tall.segs.length - 1].y1, 2400, 1e-9), tall.ok ? tall.segs.length + ' pieces' : tall.reason);
    const odd = WS.make(wasm, { holes: { pitch: 9 }, bracket: { on: false } });
    check('a pitch too tight for the joint: made, the rows at the joint left out and said', odd.ok && odd.plan.lost > 0 && odd.warnings.some(w => /left out/.test(w)) && odd.parts.every(p => closed(p.soup) === 0), odd.ok ? odd.warnings.join('; ') : odd.reason);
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
