#!/usr/bin/env node
/*
 * tools/nso_calibrate_markup.js - write each Calibrate test's head, what it fixes and what to look for into index.html from
 * app-calibrate.js, so the page's words are the code's. Run after changing a test's title, minutes, fixes or read:
 *
 *   node tools/nso_calibrate_markup.js          (rewrites index.html; prints the tests it changed)
 *   node tools/nso_calibrate_markup.js --check  (changes nothing; exit 1 if the page is behind)
 *
 * print:calibrate runs the check.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CAL = require(path.join(ROOT, 'app-calibrate.js'));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function sync(html) {
  const changed = [];
  /* (numbered as Dial in shows them: every test block in the page's order, the ones not built yet too) */
  const order = [...html.matchAll(/<div class="cal-test[^"]*"(?: id="cal-test-([a-z]+)")?/g)].map(m => m[1] || null);
  [CAL.QUICK, CAL.TESTS].forEach((list) => list.forEach((t) => {
    const i = order.indexOf(t.id);
    const at = html.indexOf('id="cal-test-' + t.id + '"');
    if (at < 0) throw new Error('no block for ' + t.id);
    const end = html.indexOf('id="cal-' + t.id + '-done"', at);
    let block = html.slice(at, end);
    const was = block;
    block = block.replace(/<p class="cal-test-head">[\s\S]*?<\/p>/, '<p class="cal-test-head"><span class="cal-n">' + (i + 1) + '</span> ' + esc(t.title) +
      (t.minutes ? ' <span class="cal-min">about ' + t.minutes + ' min</span>' : '') + '</p>');
    block = block.replace(/<p class="hint cal-fixes">[\s\S]*?<\/p>/, '<p class="hint cal-fixes">' + esc(t.fixes) + '</p>');
    block = block.replace(/<p class="hint cal-read">[\s\S]*?<\/p>/, '<p class="hint cal-read">' + esc(t.read) + '</p>');
    if (block !== was) { changed.push(t.id); html = html.slice(0, at) + block + html.slice(end); }
  }));
  return { html, changed };
}

if (require.main === module) {
  const file = path.join(ROOT, 'index.html');
  const r = sync(fs.readFileSync(file, 'utf8'));
  if (process.argv.includes('--check')) {
    console.log(r.changed.length ? 'behind: ' + r.changed.join(', ') : 'the page has every test\'s words');
    process.exit(r.changed.length ? 1 : 0);
  }
  if (r.changed.length) fs.writeFileSync(file, r.html);
  console.log(r.changed.length ? 'rewrote: ' + r.changed.join(', ') : 'nothing to do');
}
module.exports = { sync };
