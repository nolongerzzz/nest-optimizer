/* app-wallmount.js - the Wall mount card (left column, between Sculpt and Assemble): one card for every wall-mounted part.

   PART picks what is being set: Plate (the pegboard plate - app-wallplate.js) or a part of the strip system - Strip, Foot,
   Bracket, Rail (app-wallstrip.js) - or Hook and Cradle, which hang in the plate (app-wallhook.js, app-wallcradle.js), or Bar, which goes behind it (app-wallbar.js). The fields, the preview on the plate and Add all follow the picked part.

   The panels (#menu-wallplate, #menu-wallstrip, #menu-wallhook, #menu-wallbar, #menu-wallcradle) are <details> whose summary is not shown. This file opens the one the
   picked part lives in and shuts the other, so each module's own test - every <details> above it open - still decides
   whether its preview shows. After an Add the part's ghost RESTS (nsoPiecePreview.rest) until the next click or change in
   the card that is not an Add button. A NEW wall-mount part: a tile in #wm-part-row (index.html), an entry in PARTS here saying
   which panel holds it, and an icon in draw().

   THE PLATE LIBRARY. A plate can be SAVED from the Plate part (its spec and its pattern) or IMPORTED from a .3mf of a
   plate that already exists (nso-3mf-read.js reads the mesh, nso_wallpattern.js measures the slots, pitch, screws,
   thickness and posts off it). One saved plate can be LOCKED: its pattern is then what window.nsoWallMount.pattern()
   hands to every other part - the strips' Fit the plate today, hang-on parts as they come - whatever the Plate part is
   set to meanwhile. Nothing locked: pattern() is the Plate part as it stands. Open in card puts a saved plate back into
   the Plate part (a measured one through NSO_WallPattern.toSpec, which also says whether the card lays the same slots).

   The picked part and the library are kept in this browser (localStorage, a convenience). */

(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  var STORE = 'nso.wallmount.part.v1';
  /* part -> the panel it lives in */
  var PARTS = { plate: 'menu-wallplate', strip: 'menu-wallstrip', foot: 'menu-wallstrip', bracket: 'menu-wallstrip', rail: 'menu-wallstrip', hook: 'menu-wallhook', bar: 'menu-wallbar', cradle: 'menu-wallcradle' };
  var PANELS = ['menu-wallplate', 'menu-wallstrip', 'menu-wallhook', 'menu-wallbar', 'menu-wallcradle'];
  var LIB = 'nso.wallmount.plates.v1';
  var S = { part: 'plate', plates: [], locked: '', note: '', bad: false };
  function WPt() { return typeof NSO_WallPattern !== 'undefined' ? NSO_WallPattern : null; }

  function apply() {
    var row = $('wm-part-row');
    if (row) row.querySelectorAll('.fs-tile').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-part') === S.part ? 'true' : 'false'); });
    var want = PARTS[S.part];
    PANELS.forEach(function (id) { var d = $(id); if (d && d.open !== (id === want)) d.open = id === want; });
    if (want === 'menu-wallstrip' && window.nsoWallStrip && window.nsoWallStrip.setPart) window.nsoWallStrip.setPart(S.part);
  }
  function setPart(p) {
    if (!PARTS[p]) return S.part;
    S.part = p;
    try { localStorage.setItem(STORE, p); } catch (e) { /* private mode */ }
    apply();
    return S.part;
  }

  /* ================================================================ the plate library */

  function loadLib() {
    try {
      var j = JSON.parse(localStorage.getItem(LIB) || 'null');
      if (j && Array.isArray(j.plates)) { S.plates = j.plates.filter(function (p) { return p && p.id && p.pattern; }); S.locked = j.locked || ''; }
    } catch (e) { /* none */ }
    if (!S.plates.some(function (p) { return p.id === S.locked; })) S.locked = '';
  }
  function saveLib() {
    try { localStorage.setItem(LIB, JSON.stringify({ plates: S.plates, locked: S.locked })); } catch (e) { /* private mode */ }
    /* parts made to the locked plate (app-wallhook.js) remake themselves */
    try { window.dispatchEvent(new Event('nso-wallmount-plate')); } catch (e) { /* no window events */ }
  }
  function lockedPlate() { for (var i = 0; i < S.plates.length; i++) if (S.plates[i].id === S.locked) return S.plates[i]; return null; }
  function cardPattern() {
    var wp = window.nsoWallPlate, P = WPt();
    if (!wp || !P || typeof NSO_WallPlate === 'undefined') return null;
    var r = P.fromLayout(wp.layout() || NSO_WallPlate.layout(wp.spec()));
    return r.ok ? r.pattern : null;
  }
  /* What every other part fits: the locked plate, or the Plate part as it stands. */
  function pattern() {
    var L = lockedPlate();
    if (L) return { name: L.name, locked: true, pattern: L.pattern };
    var p = cardPattern();
    return p ? { name: null, locked: false, pattern: p } : null;
  }
  function freeName(base) {
    var name = base, n = 2, taken = function (x) { return S.plates.some(function (p) { return p.name === x; }); };
    while (taken(name)) name = base + ' ' + (n++);
    return name;
  }
  function put(plate) {
    plate.id = 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    S.plates.push(plate);
    S.locked = plate.id;
    saveLib();
    return plate;
  }
  function syncLib() {
    var sel = $('sel-wm-plate'), P = WPt();
    if (sel) {
      sel.innerHTML = '';
      var none = document.createElement('option'); none.value = ''; none.textContent = 'None - follow the Plate part'; sel.appendChild(none);
      S.plates.forEach(function (p) { var o = document.createElement('option'); o.value = p.id; o.textContent = p.name + (p.kind === 'measured' ? ' (measured)' : ''); sel.appendChild(o); });
      sel.value = S.locked;
    }
    var L = lockedPlate(), note = $('wm-lock-note');
    ['btn-wm-open', 'btn-wm-del'].forEach(function (id) { var b = $(id); if (b) b.disabled = !L; });
    if (note) {
      note.classList.toggle('is-bad', !!S.bad);
      note.textContent = S.note ? S.note : L ? 'Locked: ' + L.name + ' - ' + (P ? P.describe(L.pattern) : '') + '.' + (L.pattern.notes && L.pattern.notes.length ? ' ' + L.pattern.notes.join('; ') + '.' : '') + ' Other parts are made to fit it.'
        : 'No plate locked: parts follow the Plate part as it is set now.';
    }
  }
  function tell(msg, bad) { S.note = msg || ''; S.bad = !!bad; syncLib(); return msg; }
  function nameField() { var el = $('inp-wm-name'), v = el ? el.value.trim() : ''; if (el) el.value = ''; return v; }

  function savePlate(name) {
    var wp = window.nsoWallPlate, p = cardPattern();
    if (!wp || !p) { tell('The Plate part has no plate to save.', true); return { ok: false, reason: 'no plate' }; }
    if (!p.slots.length) { tell('The Plate part\'s plate has no slots to lock.', true); return { ok: false, reason: 'no slots' }; }
    var plate = put({ name: freeName(name || 'Plate'), kind: 'card', spec: wp.spec(), pattern: p });
    tell('');
    return { ok: true, plate: plate };
  }
  /* bytes of a .3mf -> the biggest object in it, measured */
  function importPlate(name, bytes) {
    var P = WPt(), R = window.NSO3MFRead;
    if (!P || !R) return Promise.resolve({ ok: false, reason: tell('The 3MF reader is not loaded.', true) });
    tell('Reading ' + name + '…');
    return R.parse3MF(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), { name: name }).then(function (res) {
      var best = null;
      res.objects.forEach(function (o) { if (o.positions && (!best || o.positions.length > best.positions.length)) best = o; });
      if (!best) throw new Error('no mesh in the file');
      var m = P.measure(best.positions);
      if (!m.ok) { tell(name + ': ' + m.reason + '.', true); return { ok: false, reason: m.reason }; }
      var base = String(name).replace(/\.3mf$/i, '').replace(/^.*[\\/]/, '');
      var plate = put({ name: freeName(nameField() || base || 'Plate'), kind: 'measured', file: name, pattern: m.pattern });
      tell('');
      return { ok: true, plate: plate, objects: res.objects.length };
    }).catch(function (err) { var why = err && err.message ? err.message : String(err); tell(name + ' could not be read: ' + why + '.', true); return { ok: false, reason: why }; });
  }
  function lock(id) {
    S.locked = S.plates.some(function (p) { return p.id === id; }) ? id : '';
    saveLib(); tell('');
    return lockedPlate();
  }
  function removePlate(id) {
    id = id || S.locked;
    S.plates = S.plates.filter(function (p) { return p.id !== id; });
    if (S.locked === id) S.locked = '';
    saveLib(); tell('');
  }
  function openInCard(id) {
    var plate = null, wp = window.nsoWallPlate, P = WPt();
    S.plates.forEach(function (p) { if (p.id === (id || S.locked)) plate = p; });
    if (!plate || !wp) return { ok: false, reason: 'no plate' };
    var spec = plate.spec, msg = '';
    if (!spec) {
      var r = P.toSpec(plate.pattern, typeof NSO_WallPlate !== 'undefined' ? NSO_WallPlate : null);
      if (!r.ok) { tell(plate.name + ': ' + r.reason + '.', true); return r; }
      spec = r.spec;
      msg = plate.name + ' opened in the Plate part: ' + (r.exact ? 'the card lays the same ' + plate.pattern.slots.length + ' slots and screws.' : 'close, not the same - ' + r.why + '.') + ' Body and edge are the card\'s own - a mesh does not say how it was built.';
    }
    wp.setSpec(spec);
    setPart('plate');
    tell(msg);
    return { ok: true, spec: spec };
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
      } else if (part === 'hook') {
        g.fillStyle = '#94a3b8'; g.fillRect(20, 4, 6, 14); g.fillRect(20, 30, 6, 30);
        g.fillStyle = '#38bdf8'; g.fillRect(26, 14, 5, 40); g.fillRect(14, 18, 12, 8); g.fillRect(12, 18, 4, 14); g.fillRect(26, 48, 26, 6); g.fillRect(46, 36, 6, 18);
      } else if (part === 'cradle') {
        g.fillStyle = '#94a3b8'; g.fillRect(6, 4, 5, 56);
        g.fillStyle = '#38bdf8'; g.strokeStyle = '#38bdf8'; g.lineWidth = 4;
        g.beginPath(); g.moveTo(13, 12); g.lineTo(13, 54); g.lineTo(56, 54); g.lineTo(56, 30); g.lineTo(13, 12); g.moveTo(13, 54); g.lineTo(34, 22); g.lineTo(56, 54); g.stroke();
        g.fillStyle = '#f59e0b'; g.save(); g.translate(18, 9); g.rotate(0.39); g.fillRect(0, -3, 38, 4); g.restore();
        g.lineWidth = 1.5; g.strokeStyle = '#94a3b8'; g.fillStyle = '#334155';
      } else if (part === 'bar') {
        g.fillStyle = '#94a3b8'; g.fillRect(34, 4, 5, 56);
        g.fillStyle = '#7c6a2e'; g.fillRect(8, 8, 26, 22);
        g.fillStyle = '#f59e0b'; g.fillRect(34, 16, 10, 4); g.fillRect(40, 10, 4, 10);
        g.fillStyle = '#7c6a2e'; g.fillRect(8, 40, 26, 16);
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
    card.addEventListener('toggle', function () { if (card.open) { draw(); apply(); syncLib(); } });
    /* after a drop the part's ghost rests (nsoPiecePreview.rest); the next click or change in the card wakes it - anything but
       an Add button, which is what put it to rest */
    var ADD = /^btn-w[a-z]-add/;
    var wakeUp = function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (b && ADD.test(b.id || '')) return;
      if (window.nsoPiecePreview && window.nsoPiecePreview.wake) window.nsoPiecePreview.wake();
    };
    ['pointerdown', 'input', 'change', 'keydown'].forEach(function (t) { card.addEventListener(t, wakeUp, true); });
    loadLib();
    var on = function (id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); };
    on('sel-wm-plate', 'change', function () { lock($('sel-wm-plate').value); });
    on('btn-wm-save', 'click', function () { savePlate(nameField()); });
    on('btn-wm-del', 'click', function () { removePlate(); });
    on('btn-wm-open', 'click', function () { openInCard(); });
    on('btn-wm-import', 'click', function () { var f = $('file-wm-plate'); if (f) { f.value = ''; f.click(); } });
    on('file-wm-plate', 'change', function () {
      var f = $('file-wm-plate').files && $('file-wm-plate').files[0];
      if (f) f.arrayBuffer().then(function (buf) { return importPlate(f.name, new Uint8Array(buf)); });
    });
    syncLib();
    draw();
    apply();
  }

  window.nsoWallMount = {
    part: function () { return S.part; }, setPart: setPart, parts: function () { return Object.keys(PARTS); },
    /* the library, and the pattern every other part fits: { name, locked, pattern } (NSO_WallPattern's pattern) */
    plates: function () { return JSON.parse(JSON.stringify(S.plates)); },
    lockedPlate: function () { var L = lockedPlate(); return L ? JSON.parse(JSON.stringify(L)) : null; },
    pattern: pattern, savePlate: savePlate, importPlate: importPlate, lock: lock, removePlate: removePlate, openInCard: openInCard,
    note: function () { return S.note; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
