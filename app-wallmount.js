/* app-wallmount.js - the Wall mount card (left column, between Sculpt and Assemble): one card for every wall-mounted part.

   PART picks what is being set: Plate (the pegboard plate - app-wallplate.js) or a part of the strip system - Strip, Foot,
   Bracket, Rail (app-wallstrip.js). The fields, the preview on the plate and Add all follow the picked part.

   The two panels (#menu-wallplate, #menu-wallstrip) are <details> whose summary is not shown. This file opens the one the
   picked part lives in and shuts the other, so each module's own test - every <details> above it open - still decides
   whether its preview shows. A NEW wall-mount part: a tile in #wm-part-row (index.html), an entry in PARTS here saying
   which panel holds it, and an icon in draw().

   The picked part is kept in this browser (localStorage, a convenience). */

(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  var STORE = 'nso.wallmount.part.v1';
  /* part -> the panel it lives in */
  var PARTS = { plate: 'menu-wallplate', strip: 'menu-wallstrip', foot: 'menu-wallstrip', bracket: 'menu-wallstrip', rail: 'menu-wallstrip' };
  var S = { part: 'plate' };

  function apply() {
    var row = $('wm-part-row');
    if (row) row.querySelectorAll('.fs-tile').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-part') === S.part ? 'true' : 'false'); });
    var want = PARTS[S.part];
    ['menu-wallplate', 'menu-wallstrip'].forEach(function (id) { var d = $(id); if (d && d.open !== (id === want)) d.open = id === want; });
    if (S.part !== 'plate' && window.nsoWallStrip && window.nsoWallStrip.setPart) window.nsoWallStrip.setPart(S.part);
  }
  function setPart(p) {
    if (!PARTS[p]) return S.part;
    S.part = p;
    try { localStorage.setItem(STORE, p); } catch (e) { /* private mode */ }
    apply();
    return S.part;
  }

  function draw() {
    var row = $('wm-part-row'); if (!row) return;
    row.querySelectorAll('.fs-tile').forEach(function (b) {
      var c = b.querySelector('canvas'); if (!c) return;
      var g = c.getContext('2d'), part = b.getAttribute('data-part');
      g.clearRect(0, 0, c.width, c.height);
      g.fillStyle = '#334155'; g.strokeStyle = '#94a3b8'; g.lineWidth = 1.5;
      var box = function (x, y, w, h) { g.beginPath(); g.rect(x, y, w, h); g.fill(); g.stroke(); };
      var poly = function (pts) { g.beginPath(); pts.forEach(function (q, i) { if (i) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); }); g.closePath(); g.fill(); g.stroke(); };
      if (part === 'plate') {
        box(10, 12, 44, 40);
        g.fillStyle = '#0b1220';
        for (var y = 20; y <= 44; y += 12) for (var x = 18; x <= 46; x += 7) g.fillRect(x - 1, y - 4, 2, 8);
      } else if (part === 'strip') {
        box(25, 6, 14, 52);
        g.fillStyle = '#0b1220';
        for (var sy = 12; sy <= 52; sy += 8) { g.fillRect(28, sy, 2, 2); g.fillRect(34, sy, 2, 2); }
        g.strokeStyle = '#f59e0b'; g.beginPath(); g.moveTo(25, 32); g.lineTo(29, 32); g.lineTo(28, 36); g.lineTo(36, 36); g.lineTo(35, 32); g.lineTo(39, 32); g.stroke();
      } else if (part === 'foot') {
        g.strokeStyle = '#64748b'; g.beginPath(); g.moveTo(14, 6); g.lineTo(14, 52); g.lineTo(58, 52); g.stroke();
        g.strokeStyle = '#94a3b8'; g.setLineDash([3, 3]); g.strokeRect(14, 8, 12, 18); g.setLineDash([]);
        poly([[14, 52], [50, 52], [50, 44], [26, 26], [14, 26]]);
      } else if (part === 'bracket') {
        poly([[8, 12], [56, 12], [56, 8], [58, 8], [58, 18], [50, 18], [22, 52], [16, 52], [16, 18], [8, 18]]);
        g.fillStyle = '#0b1220'; g.beginPath(); g.moveTo(22, 22); g.lineTo(42, 22); g.lineTo(22, 44); g.closePath(); g.fill();
      } else if (part === 'rail') {
        box(6, 10, 10, 46); box(48, 10, 10, 46);
        g.fillStyle = '#7c6a2e'; box(16, 12, 32, 12);
      }
    });
  }

  function wire() {
    var card = $('menu-wallmount'), row = $('wm-part-row');
    if (!card || !row) return;
    try { var p = localStorage.getItem(STORE); if (p && PARTS[p]) S.part = p; } catch (e) { /* none */ }
    row.addEventListener('click', function (ev) {
      var b = ev.target.closest('.fs-tile');
      if (b) setPart(b.getAttribute('data-part'));
    });
    card.addEventListener('toggle', function () { if (card.open) { draw(); apply(); } });
    draw();
    apply();
  }

  window.nsoWallMount = { part: function () { return S.part; }, setPart: setPart, parts: function () { return Object.keys(PARTS); } };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
