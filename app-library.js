/* Library catalog - the owner's STLs, served from the nest-library repo.

   One row per file. A row click fetches that file and hands it to
   handleFiles, which is the same function the file input and the drop
   target call, so a catalog load and a file drop are one import: the same
   parse, the same rotateX(-90deg) then centre, the same rawTris captured
   before either. Nothing here re-implements loading, and nothing here
   touches pack, Subtract, wrap or Finish.

   The names below are the catalog. They are not derived from a directory
   listing - neither Pages nor raw.githubusercontent.com serves one - and they
   are not generated from anything, because a name this file invents is a 404
   the owner has to go and debug. They are the owner's list, spelled the way
   the files in nolongerzzz/nest-library are spelled. */
(function () {
  /* ---- where a library lives ----------------------------------------

     A SOURCE is a library: a label and the base URL its files hang off.
     Every entry names one, and every entry resolves through resolve() to a
     FULL ABSOLUTE URL - scheme, host and all - never a bare 'library/name'.

     That was written when there was one source, this origin, and it was a
     distinction without a difference. It is what made the SECOND library -
     nest-library, below - cheap to add. With a relative path, "the library" and
     "this repo" are the same statement, and every consumer - the fetch, the
     row's title, anything that later wants to show where a piece came from -
     has quietly assumed it; splitting them means finding all of those. With
     a base URL per source, a library in another repo is a new row in this
     object and nothing else:

         'nso-extras': { label: 'Extras', base: 'https://someone.github.io/nso-extras/library/' }

     and an entry that names it. No new code, no fetch changes, no UI change.

     The local base is resolved against document.baseURI rather than written
     as a literal, because a literal https://...github.io/... would be a
     different origin under the local test harness and on any fork. Resolved,
     it is absolute on every origin the page is served from and correct on all
     of them. */
  var SOURCES = {
    local: {
      label: 'This project',
      base: new URL('library/', document.baseURI).href
    },
    /* The catalog's own repository. Every row lives here. The 31 pieces only
       the catalog needed (4.6 MB) left this repo's library/; what stayed is
       the fixtures the checks load by name (see library/README.md), nine of
       them also catalog rows with a byte-identical copy in nest-library.

       A literal, not resolved against document.baseURI, and that is the one
       place the note above does not apply: this is not "a path on whatever
       origin serves the page" but one fixed repository, and it answers the
       same on Pages, on the wip mirror, on a fork and under the test harness.
       raw.githubusercontent.com sends Access-Control-Allow-Origin: *, so the
       fetch in loadOne() needs nothing added. The branch is main - the branch
       app-library-access.js writes saved pieces to, so a save is loadable the
       moment it lands. tools/nso_library_dir.js carries the same string for
       the harness that answers these requests offline, and
       tools/nso_library_browser_test.js asserts the two are equal. */
    'nest-library': {
      label: 'nest-library',
      base: 'https://raw.githubusercontent.com/nolongerzzz/nest-library/main/'
    }
  };

  /* The taxonomy. Deliberately a rough first cut and expected to grow -
     Supports is here with nothing in it yet because the shape of the list
     matters more than today's membership, and the UI simply does not draw a
     category that has no entries.

     NOT a home for templates. A template would store generator parameters,
     not a file, and resolve() has nothing to say about it; that is a
     different concept and it stays out of this list rather than being bent
     to fit. */
  /* ONE LINE, and it has to stay one line. app-library-save.js edits this
     declaration in place with a regex over "var CATEGORIES = [ ... ];" so a
     Save can add a category the file has never seen; wrapped across two lines
     it stops matching, and every save fails with it. tools/nso_library_save_test.js
     is what says so. */
  var CATEGORIES = ['Skins', 'Supports', 'Washers', 'Traced Lines', 'Shaped Pieces', 'Stock Blanks', 'Test Fixtures'];

  /* One row per file, as before, now carrying the category it belongs to and
     the source it lives in. The file names are still the owner's list,
     spelled the way the files on disk are spelled, and they are still
     written as plain quoted literals - tools/nso_skin_fine_test.js greps
     this file for "'<name>'" to prove the shipped catalog has not drifted
     from what the sample generator writes.

     On the patches: _loose and _sandwich are the relief itself with no rim,
     which is the skin. They came in as one block called "skin patches" and
     split across categories on the way in, which is the point of tagging them
     rather than inheriting a name.

     The other half of that split, the four _bordered washers, is GONE - see
     the note on the patch block below. Washers stays in CATEGORIES with
     nothing in it, exactly as Supports does: the taxonomy is what the list
     should be able to hold, not an inventory, and build() simply does not
     draw a category with no entries. */
  var CATALOG = [
    { file: 'box_bit_12x8x8.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'box_closed.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'box_hull_80x40x20-2.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'box_hull_80x40x20.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'CTH_fixture.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'hinge_knuckle_box.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'pin.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'soften_test_01_cube.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'soften_test_03_thinwall_tube.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'soften_test_04_slotted_block.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'soften_test_05_star_prism.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'tape_on-edge-single-B101_rounded_v8_FINAL.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'tape_on-edge-single.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'USB_bit.stl', category: 'Test Fixtures', source: 'local' },
    { file: 'v9_mirror_factory.stl', category: 'Test Fixtures', source: 'local' }
  ];

  /* The one way a file name becomes something fetchable. Absolute, always. */
  function resolve(entry) {
    var src = SOURCES[entry && entry.source];
    if (!src) return null;
    return new URL(encodeURIComponent(entry.file), src.base).href;
  }

  var GAP = 2;        // mm of clear plate between a new piece and anything placed

  function say(text, bad) {
    if (typeof setStatus === 'function') setStatus(text, !!bad);
  }

  /* ---- where the new piece goes ----

     handleFiles seats the piece it loads. That is the right default for a
     file the owner dropped, and the wrong one for a piece they picked from
     a list of parts meant to be joined: the second one lands on top of the
     first and the Join they were about to do is a no. The catalog puts each
     new piece clear of everything already on the plate, and it does it in
     the same units the plate uses - millimetres - so a gap of 2 is a gap of
     2 however the viewport is zoomed.

     The gap is measured from bounding boxes, not from centres, so a tall
     piece and a flat one still clear each other. The search is a spiral out
     from the origin, the same search the plate's own place-on-drop uses, so
     a catalog piece and a dropped file fight for the same empty spots and
     neither can land on the other. */
  function clearSpot(mesh) {
    var box = new THREE.Box3().setFromObject(mesh);
    var size = box.getSize(new THREE.Vector3());
    var half = size.clone().multiplyScalar(0.5);
    var step = Math.max(size.x, size.z) + GAP;
    var placed = false;
    for (var ring = 0; ring < 20 && !placed; ring++) {
      for (var a = 0; a < 8 && !placed; a++) {
        var ang = a * Math.PI / 4;
        var x = Math.cos(ang) * ring * step;
        var z = Math.sin(ang) * ring * step;
        var test = new THREE.Box3(
          new THREE.Vector3(x - half.x - GAP / 2, box.min.y, z - half.z - GAP / 2),
          new THREE.Vector3(x + half.x + GAP / 2, box.max.y, z + half.z + GAP / 2)
        );
        var hit = false;
        for (var i = 0; i < state.models.length; i++) {
          var m = state.models[i];
          if (!m || m === mesh) continue;
          var mb = new THREE.Box3().setFromObject(m);
          if (test.intersectsBox(mb)) { hit = true; break; }
        }
        if (!hit) {
          mesh.position.x = x;
          mesh.position.z = z;
          placed = true;
        }
      }
    }
  }

  /* Load one catalog entry. The fetch is the same one a file input uses, so
     a 404 is a 404 and a parse error is a parse error - nothing here invents
     a message. The blob is handed to handleFiles, which is the single import
     path; the catalog never parses an STL itself. */
  function loadOne(entry, row) {
    var url = resolve(entry);
    if (!url) { say('No source for ' + (entry && entry.file), true); return; }
    if (row) row.classList.add('loading');
    say('Loading ' + entry.file + '...');
    fetch(url).then(function (res) {
      if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
      return res.blob();
    }).then(function (blob) {
      var file = new File([blob], entry.file, { type: 'model/stl' });
      return handleFiles([file]);
    }).then(function () {
      say('Loaded ' + entry.file);
      if (row) row.classList.remove('loading');
      dismiss();
    }).catch(function (err) {
      say('Failed to load ' + entry.file + ': ' + (err && err.message || err), true);
      if (row) row.classList.remove('loading');
    });
  }

  /* The list the button opens. Built once, then left alone - a save adds a
     row by calling remember(), a delete removes one by calling forget(), and
     neither rebuilds the whole list. */
  function build() {
    var host = document.getElementById('library-list');
    if (!host || host._libBuilt) return;
    host._libBuilt = true;

    /* Grouped by category, in CATEGORIES order, using the same <details>
       convention the Finish menu's groups use so the two read as one system.
       A category with no entries is not drawn at all - Supports is in the
       taxonomy before it has members, and an empty heading is just a dead
       row to scroll past.

       Every group ships OPEN. The Finish menu's groups start shut because it
       is a tool palette you return to all day; this is a browser you opened
       to find one piece, and hiding all 26 behind five more clicks is the
       opposite of what the button was pressed for. The grouping is here to
       make the list scannable, not shorter. */
    var byCat = {};
    for (var i = 0; i < CATALOG.length; i++) {
      var e = CATALOG[i];
      (byCat[e.category] = byCat[e.category] || []).push(e);
    }
    // A category that is in no entry would silently vanish; say so instead.
    for (var k in byCat) {
      if (CATEGORIES.indexOf(k) === -1)
        console.warn('[library] entries tagged "' + k + '", which is not in CATEGORIES');
    }

    /* Accordion: at most one category open at a time, so the panel stays a
       fixed handful of rows tall instead of growing to every category's
       combined length and dragging the whole page into a scroll. Bound to
       the summary's CLICK, not the <details> 'toggle' event or its 'open'
       property - a test (or any other caller) that forces every section
       open with `sec.open = true` to reach a row across categories is not a
       user working the accordion and must keep working exactly as before;
       only an actual click on a heading closes the others. preventDefault
       stops the native toggle so this function is the only thing that sets
       .open, and it decides all of it in one place: already open -> close
       it; otherwise -> close every other section, then open this one. */
    function armAccordion(sec, head) {
      head.addEventListener('click', function (ev) {
        ev.preventDefault();
        var willOpen = !sec.open;
        var secs = host.querySelectorAll('.library-sec');
        for (var i = 0; i < secs.length; i++) {
          if (secs[i] !== sec) secs[i].open = false;
        }
        sec.open = willOpen;
      });
    }

    for (var c = 0; c < CATEGORIES.length; c++) {
      var cat = CATEGORIES[c];
      var rows = byCat[cat];
      if (!rows || !rows.length) continue;
      var sec = document.createElement('details');
      sec.className = 'vp-sec library-sec';
      sec.dataset.sec = cat;
      /* Shut, like the Finish menu's groups. They shipped open on the theory
         that a browser you opened to find one piece should show you the
         pieces - but that was written when the list was its own popover. In
         the Import dropdown it means every category's rows are in front of
         you before you have said which category you want, and you scroll
         past all of them to reach the one you do. Closed, the four headings
         and their counts fit at a glance and one click gets you there.
         Unlike Finish's groups, these are an ACCORDION: opening one closes
         whichever other category was open, so the list never stacks two
         categories' rows (and the page-level scroll that caused) at once. */
      sec.open = false;
      var sum = document.createElement('summary');
      sum.className = 'vp-sec-head';
      var label = document.createElement('span');
      label.textContent = cat;
      var count = document.createElement('span');
      count.className = 'library-count';
      count.textContent = rows.length;
      sum.appendChild(label);
      sum.appendChild(count);
      sec.appendChild(sum);
      armAccordion(sec, sum);

      var body = document.createElement('div');
      body.className = 'vp-sec-body';
      for (var r = 0; r < rows.length; r++) {
        var e = rows[r];
        var item = document.createElement('button');
        item.type = 'button';
        item.className = 'library-item';
        item.textContent = e.file;
        item.title = resolve(e) || e.file;
        item.addEventListener('click', (function (entry, row) {
          return function () { loadOne(entry, row); };
        })(e, item));
        body.appendChild(item);
      }
      sec.appendChild(body);
      host.appendChild(sec);
    }
  }

  /* The button and the list it opens. The list is a sibling of the button
     inside the Import dropdown, not a popover of its own, so it dismisses
     with the dropdown and never floats over the plate. */
  function btnEl() { return document.getElementById('library-btn'); }
  function listEl() { return document.getElementById('library-list'); }
  function menuEl() { return document.getElementById('import-menu'); }

  function anyOpen() {
    var list = listEl();
    return list && list.style.display !== 'none';
  }

  function setOpen(open) {
    var list = listEl();
    if (!list) return;
    list.style.display = open ? '' : 'none';
    var b = btnEl();
    if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function dismiss() { setOpen(false); }

  /* Click the button to open, click it again to close, click outside to
     close. The outside click is on pointerdown so it fires before a row's
     own click, and the row is excluded so a click on a row both loads and
     dismisses without the outside handler eating it. */
  function bind() {
    var b = btnEl();
    if (!b || b._libBound) return;
    b._libBound = true;
    b.addEventListener('click', function () {
      setOpen(!anyOpen());
    });
    if (!document._libBound) {
      document._libBound = true;
      document.addEventListener('pointerdown', function (ev) {
        if (!anyOpen()) return;
        var list = listEl(), b = btnEl(), m = menuEl();
        if (list && list.contains(ev.target)) return;
        if (b && b.contains(ev.target)) return;
        if (m && m.contains(ev.target)) return;
        dismiss();
      }, true);
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && anyOpen()) dismiss();
      }, true);
    }
    setOpen(false);
  }

  /* The catalog, readable from outside. The drive check proves every entry
     resolves to a full absolute URL and that each category holds what it
     should; neither is provable from the DOM alone, and neither should be
     re-derived by a test guessing at the base. */
  window.nsoLibrary = {
    categories: CATEGORIES.slice(),
    sources: SOURCES,
    entries: function () { return CATALOG.slice(); },
    urlFor: function (file) {
      for (var i = 0; i < CATALOG.length; i++)
        if (CATALOG[i].file === file) return resolve(CATALOG[i]);
      return null;
    },
    /* The local half of a delete, exposed so the drive check can watch the
       browser actually lose the row. NOT a delete: it touches this page and
       nothing else. The repository side is app-library-delete.js's. */
    forget: forget,
    /* Load one catalog entry onto the plate - what a row click does, for a
       caller with no row (Import > Recent). */
    load: function (entry) { loadOne(entry, null); },
    /* Put the list away without touching the Import dropdown around it. */
    close: function () { setOpen(false); },
    /* And the local half of a save. Same rule, same non-claim: it touches
       this page and nothing else. app-library-save.js calls it once the two
       commits have really landed. */
    add: remember
  };

  // Closed before anything else is wired, and again once the rows exist, so
  // it never depends on a first click - or on build() having got that far.
  setOpen(false);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () {
    setOpen(false);
    build();
  });
  else build();
  setTimeout(build, 0);
})();
