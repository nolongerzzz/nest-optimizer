#!/usr/bin/env node
/* The Bar part of the Wall mount card, in the real app (tools/nso_app_harness.js):
     node tools/nso_wallbar_drive_check.js        exit 0 = every gate held

   1. Bar is the eighth part tile; picking it opens its panel alone and previews one bar for the locked shell plate:
      209 x 40 x 20.8 at the top, seven tabs in the top row
   2. the picker: clicking the drawn slots takes tabs away and gives them back; None makes it a backer; All puts them back
   3. the fields: At Bottom with Tabs off is a backer; Make Mirrored pair is two bars, the second's tabs mirrored; a bar too
      shallow for its pockets is refused in words
   4. Add bar drops it lying on its back (29.2 tall with its tabs), Add on a pair drops Bar A and Bar B; one Undo each;
      after a drop the ghost rests until a click in the card
   5. the Rail part made for the locked plate: a pad and seven tabs, two taken away with clicks on its own view, Tabs and
      Pad off make it plain again, Add rail drops it on its back
   6. Bottom rail on: both rails previewed; Print Bottom drops the bottom rail alone; Bracket pocket off on the Strip part,
      previewed, and the card reopened with it saved - and no page error in the whole run */
'use strict';

const { withApp } = require('./nso_app_harness');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const ST = page => page.evaluate(() => nsoWallBar.state());
const settled = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 90000 });
const ready = page => settled(page, () => { const s = nsoWallBar.state(); return s.last && !document.getElementById('wb-readout').textContent.startsWith('Building'); });
const setField = (page, id, v) => page.evaluate(([i, val]) => { const el = document.getElementById(i); if (el.type === 'checkbox') el.checked = val; else el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
/* the canvas point of a top-row slot (wall view x) */
const clickSlot = async (page, wallX) => {
  const pt = await page.evaluate(x => {
    const P = nsoWallBar.plan(), c = document.getElementById('wb-map'), r = c.getBoundingClientRect(), q = P.cand.find(s => Math.abs(s.wall - x) < 0.06);
    const W = +P.pattern.w, H = +P.pattern.h, k = Math.min((r.width - 16) / W, (r.height - 16) / H);
    return { x: r.left + r.width / 2 + q.wall * k, y: r.top + r.height / 2 - q.y * k };
  }, wallX);
  await page.mouse.click(pt.x, pt.y);
};

withApp(async (page) => {
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.evaluate(() => { try { ['nso.wallbar.v1', 'nso.wallhook.v1', 'nso.wallstrip.v3', 'nso.wallplate.v1', 'nso.wallmount.part.v1', 'nso.wallmount.plates.v1'].forEach(k => localStorage.removeItem(k)); } catch (e) { /* none */ } });
  await page.reload();
  await page.waitForFunction(() => window.nsoWallMount && window.nsoWallBar && window.nsoWallPlate && typeof state !== 'undefined', null, { timeout: 90000 });
  await page.evaluate(() => { document.getElementById('menu-wallmount').open = true; });
  await page.evaluate(() => { nsoWallPlate.setSpec({ w: 250, h: 220, body: 'shell', holes: { w: 5.1, l: 15.1, px: 32, py: 23, layout: 'stagger' }, screws: { inset: 8, standoff: 5 } }); });
  await page.fill('#inp-wm-name', 'Shop plate');
  await page.click('#btn-wm-save');

  console.log('1. the Bar part');
  const tiles = await page.evaluate(() => [...document.querySelectorAll('#wm-part-row .fs-tile')].map(b => b.getAttribute('data-part')).join());
  check('Bar is the eighth part tile', tiles.split(',')[7] === 'bar', tiles);
  await page.click('#wm-part-row [data-part="bar"]');
  await ready(page);
  let st = await ST(page);
  const open = await page.evaluate(() => [...document.querySelectorAll('#menu-wallmount .wm-panel')].filter(d => d.open).map(d => d.id).join());
  check('its panel alone is open, one bar previewed for the locked plate', open === 'menu-wallbar' && st.ok && st.ghosts === 1 && st.source && st.source.locked, open + ' ' + (st.last.text || st.last.reason));
  check('209 x 40 x 20.8 at the top, seven tabs', st.last.info.len === 209 && Math.abs(st.last.info.depth - 20.8) < 1e-9 && st.last.info.tabs[0] === 7, JSON.stringify(st.last.info));

  console.log('2. the picker');
  await clickSlot(page, 96); await ready(page);
  await clickSlot(page, 64); await ready(page);
  st = await ST(page);
  check('two clicks take two tabs away (the cradle\'s slots)', st.last.info.tabs[0] === 5 && await page.evaluate(() => JSON.stringify(nsoWallBar.spec().tabs) === '[32,0,-32,-64,-96]'), await page.evaluate(() => JSON.stringify(nsoWallBar.spec().tabs)));
  check('the drawing counts them', /5 tabs/.test(await page.evaluate(() => document.getElementById('wb-size').textContent)));
  await clickSlot(page, 64); await ready(page);
  check('a third click gives one back', (await ST(page)).last.info.tabs[0] === 6);
  await page.click('#btn-wb-none'); await ready(page);
  st = await ST(page);
  check('None: no tabs, a backer, and it says so', st.last.info.tabs[0] === 0 && /a backer/.test(st.last.text) && st.last.warnings.some(w => /no tab picked/.test(w)), st.last.text);
  await page.click('#btn-wb-all'); await ready(page);
  check('All: seven again', (await ST(page)).last.info.tabs[0] === 7);

  console.log('3. the fields');
  await setField(page, 'sel-wb-at', 'bottom'); await setField(page, 'chk-wb-tab', false);
  await settled(page, () => { const s = nsoWallBar.state(); return s.ok && s.last.info.tabs[0] === 0 && /bottom/.test(s.last.text); });
  check('At Bottom, Tabs off: a backer behind the plate\'s bottom', /a backer/.test((await ST(page)).last.text));
  await setField(page, 'sel-wb-at', 'top'); await setField(page, 'chk-wb-tab', true);
  await page.evaluate(() => nsoWallBar.setSpec({ tabs: [32, 0, -32, -64, -96] }));
  await setField(page, 'sel-wb-make', 'pair');
  await settled(page, () => { const s = nsoWallBar.state(); return s.ok && s.last.info.bars === 2; });
  st = await ST(page);
  check('Mirrored pair: two bars, five tabs each, previewed', st.last.info.tabs.join() === '5,5' && st.ghosts === 2, JSON.stringify(st.last.info));
  await setField(page, 'inp-wb-depth', '5');
  await settled(page, () => /deep: its pockets/.test(document.getElementById('wb-readout').textContent));
  check('a 5 mm deep bar is refused in words, Add is off', await page.evaluate(() => document.getElementById('btn-wb-add').disabled && document.getElementById('wb-readout').classList.contains('is-bad')));
  await setField(page, 'inp-wb-depth', '0');
  await settled(page, () => nsoWallBar.state().ok);

  console.log('4. Add bar, Undo');
  const before = await page.evaluate(() => state.placed.length);
  await page.click('#btn-wb-add');
  await page.waitForFunction(n => state.placed.length === n + 2, before, { timeout: 60000 });
  const made = await page.evaluate(() => state.models.slice(-2).map(m => ({ name: m.name, y: +(m.size.y).toFixed(2) })));
  check('Bar A 1 and Bar B 1, lying on their backs, 29.2 tall with the tabs', made.map(m => m.name).join() === 'Bar A 1,Bar B 1' && made.every(m => m.y === 29.2), JSON.stringify(made));
  await page.waitForTimeout(1200);
  check('after the drop the ghost rests: none on the plate beside what landed', await page.evaluate(() => nsoPiecePreview.state().count === 0 && nsoPiecePreview.state().resting === 'wallbar'));
  await page.click('#inp-wb-high');
  await settled(page, () => nsoPiecePreview.state().count === 2 && !nsoPiecePreview.state().resting);
  check('a click on a field in the card wakes it: both ghosts back', (await ST(page)).ghosts === 2);
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('one Undo takes both', (await page.evaluate(() => state.placed.length)) === before);
  await setField(page, 'sel-wb-make', 'one');
  await settled(page, () => nsoWallBar.state().ok && nsoWallBar.state().last.info.bars === 1);
  await page.click('#btn-wb-add');
  await page.waitForFunction(n => state.placed.length === n + 1, before, { timeout: 60000 });
  check('One: Bar 1', await page.evaluate(() => state.models[state.models.length - 1].name === 'Bar 1'));
  await page.evaluate(() => undoLast());

  console.log('5. the Rail part, made for the plate');
  await page.click('#wm-part-row [data-part="rail"]');
  const railReady = () => settled(page, () => { const s = nsoWallStrip.state(); return s.last && s.last.part === 'rail' && !document.getElementById('ws-readout').textContent.startsWith('Building'); });
  await railReady();
  let rs = await page.evaluate(() => nsoWallStrip.state());
  check('the rail has a pad and seven tabs for the locked plate', rs.ok && rs.last.info.railPad && rs.last.info.railTabs === 7, JSON.stringify(rs.last && rs.last.info));
  check('it says how it prints and goes up', /on its back/.test(await page.evaluate(() => document.getElementById('ws-readout').textContent)));
  const railPt = x => page.evaluate(wx => {
    const F = nsoWallStrip.railFit(), B = F.bar, c = document.getElementById('ws-rail-map'), r = c.getBoundingClientRect(), q = B.cand.find(s => Math.abs(s.wall - wx) < 0.06);
    const W = +B.pattern.w, k = Math.min((r.width - 12) / W, (r.height - 12) / 70);
    return { x: r.left + r.width / 2 + q.wall * k, y: r.top + 6 + (+B.pattern.h / 2 - q.y) * k };
  }, x);
  for (const x of [96, 64]) { const pt = await railPt(x); await page.mouse.click(pt.x, pt.y); await railReady(); }
  rs = await page.evaluate(() => nsoWallStrip.state());
  check('two clicks on its view take two tabs away', rs.last.info.railTabs === 5 && await page.evaluate(() => JSON.stringify(nsoWallStrip.spec().rail.tabs) === '[32,0,-32,-64,-96]'), await page.evaluate(() => JSON.stringify(nsoWallStrip.spec().rail.tabs)));
  const n0 = await page.evaluate(() => state.placed.length);
  await page.click('#btn-ws-add');
  await page.waitForFunction(n => state.placed.length === n + 1, n0, { timeout: 60000 });
  check('Add rail: one piece on its back, 29.2 tall', await page.evaluate(() => Math.abs(state.models[state.models.length - 1].size.y - 29.2) < 0.01));
  await page.evaluate(() => undoLast());
  await setField(page, 'chk-ws-railtab', false); await setField(page, 'chk-ws-railpad', false);
  await settled(page, () => { const s = nsoWallStrip.state(); return s.ok && s.last.part === 'rail' && s.last.info.railTabs === 0 && !s.last.info.railPad; });
  check('Tabs and Pad off: the plain rail again', /front face down/.test(await page.evaluate(() => document.getElementById('ws-readout').textContent)));

  console.log('6. the bottom rail, and no bracket pocket');
  await setField(page, 'chk-ws-railtab', true); await setField(page, 'chk-ws-railpad', true);
  await setField(page, 'chk-ws-railbottom', true);
  await settled(page, () => { const s = nsoWallStrip.state(); return s.ok && s.last.part === 'rail' && s.last.info.bottomRail && s.last.info.bottomPad; });
  check('Bottom rail on: the Rail part previews both rails, the bottom one a pad for the plate', /Header rail and Bottom rail/.test(await page.evaluate(() => document.getElementById('ws-readout').textContent)) && (await page.evaluate(() => nsoWallStrip.state().ghosts)) === 2);
  await page.evaluate(() => { const el = document.getElementById('sel-ws-railmake'); el.value = 'bottom'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await settled(page, () => { const s = nsoWallStrip.state(); return s.ok && s.last.part === 'rail' && /^Bottom rail for/.test(document.getElementById('ws-readout').textContent); });
  const n1 = await page.evaluate(() => state.placed.length);
  await page.click('#btn-ws-add');
  await page.waitForFunction(n => state.placed.length === n + 1, n1, { timeout: 60000 });
  check('Print Bottom, Add rail: the bottom rail alone, on its back (20.8)', await page.evaluate(() => { const m = state.models[state.models.length - 1]; return /^Bottom rail/.test(m.name) && Math.abs(m.size.y - 20.8) < 0.01; }), await page.evaluate(() => state.models[state.models.length - 1].name));
  await page.evaluate(() => undoLast());
  await page.click('#wm-part-row [data-part="strip"]');
  await setField(page, 'chk-ws-pocket', false);
  await settled(page, () => { const s = nsoWallStrip.state(); return s.ok && s.last.part === 'strip' && nsoWallStrip.spec().bracket.pocket === false && !document.getElementById('ws-readout').textContent.startsWith('Building'); });
  check('Bracket pocket off: the strip still makes, with the bottom rail\'s sockets in its top piece', await page.evaluate(() => { const P = nsoWallStrip.plan(); return P.ok && !P.segs[P.segs.length - 1].pocket && P.segs[P.segs.length - 1].lowRail !== null; }));
  check('and it is previewed: the drawing did not stop it (a bracket with no tab)', (await page.evaluate(() => nsoWallStrip.state().ghosts)) > 0);
  /* the card opened afresh with the pocket off saved (how the user met it): no error, ghosts on the plate */
  await page.reload();
  await page.waitForFunction(() => window.nsoWallStrip && typeof state !== 'undefined', null, { timeout: 90000 });
  await page.evaluate(() => { document.getElementById('menu-wallmount').open = true; });
  await settled(page, () => { const s = nsoWallStrip.state(); return s.ok && s.ghosts > 0; });
  check('the card opened afresh with the pocket off: ghosts on the plate', (await page.evaluate(() => nsoWallStrip.state().ghosts)) > 0);
  check('no page errors anywhere in this run', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
}).then(() => {
  console.log(fails ? '\nFAIL: ' + fails + ' gate(s)' : '\nall gates held');
  process.exit(fails ? 1 : 0);
}).catch(err => { console.error(err); process.exit(1); });
