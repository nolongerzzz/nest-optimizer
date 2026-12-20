/*
 * NSO G-code line editor (the engine under G-scope's Line edit)
 * ------------------------------------------------------------
 * Hand edits to the lines of an already-sliced file - nothing here makes a path: every edit is one the user asked for, on a line the
 * slicer already laid (the owner, 2026-12-20: "an easy to use full-scale editor ... standard g-code edits/modifiers"). A LINE (a run) is
 * one continuous stretch of extrusion: from where the nozzle starts laying to where it stops (a travel, a retract, a wipe, another
 * line type, the next layer).
 *
 *   runs(text)          every line of the file: { id, layer, z, feature, width, start, pts, len, e, f, fan, object, locked }
 *   apply(text, edits)  the file with the edits in: { text, notes, errors, edited }
 *
 * An edit names its line by id (the 0-based index of the line's first extruding G-code line in the text given):
 *   { run, op: 'speed', pct }       its speed, a share of what it is
 *   { run, op: 'flow', pct }        how much it lays, a share
 *   { run, op: 'fan', pct }         the part fan on it (0 - 100), put back after it
 *   { run, op: 'delete' }           not laid (its G-code lines commented out)
 *   { run, op: 'move', dx, dy }     the whole line moved over
 *   { run, op: 'start', to }        its first point put somewhere else (it reaches further, or stops shorter): what it lays kept per mm
 *   { run, op: 'end', to }          its last point likewise
 *   { run, op: 'reverse' }          laid from its other end
 *   { run, op: 'order', first | last | before: id | after: id }   when it is laid among its layer's lines (of the same object)
 *
 * WHAT IS REWRITTEN, and what is not. A line's own G-code is rewritten in place. Around it only what must follow: the travel that
 * arrives at it is aimed at its new start; the wipe after it (a retract drawn back along the old line) becomes a retract in place.
 * Where the order changes, the join between two lines that were not neighbours is written plainly - retract, lift, travel, lower,
 * prime (short hops just travel) - and the line's own state (line type, width, speed, acceleration, fan, nozzle temperature) is
 * stated before it. Every other line of the file is byte for byte what it was.
 *
 * Relative extrusion (M83 - Bambu's, NSO's) and absolute XY only: a line in a file that counts E absolutely is listed but locked.
 * Runs in the browser and in Node.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NSO_GcodeEdit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var RETRACT_MIN_MM = 1.5;      /* a join shorter than this just travels, no retract (a slicer's own rule of thumb) */
  var TAG = '; NSO_EDIT';

  function fmt(v, dp) {
    var s = (+v).toFixed(dp);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0') s = '0';
    return s.replace(/^(-?)0\./, '$1.');
  }
  var DP = { X: 3, Y: 3, Z: 3, E: 5, F: 3, S: 2 };

  /** A physical line: its code (before any ;), comment, command and number words. Words only for the commands the editor reads. */
  function parse(text) {
    var sc = text.indexOf(';'), code = (sc >= 0 ? text.slice(0, sc) : text), comment = sc >= 0 ? text.slice(sc + 1) : null;
    var m = /^\s*([GMT])\s*(\d+(?:\.\d+)?)/i.exec(code), cmd = m ? m[1].toUpperCase() + m[2] : null, w = null;
    if (cmd && /^(G0|G1|G2|G3|G92|M106|M107|M204|M104)$/.test(cmd)) {
      w = {};
      var re = /([A-Za-z])\s*(-?(?:\d+\.?\d*|\.\d+))/g, rest = code.slice(m.index + m[0].length), q;
      while ((q = re.exec(rest))) w[q[1].toUpperCase()] = parseFloat(q[2]);
    }
    return { cmd: cmd, w: w, comment: comment };
  }
  /** The line with these words set (added before the comment where it had none). */
  function setWords(text, words) {
    var sc = text.indexOf(';'), code = sc >= 0 ? text.slice(0, sc) : text, tail = sc >= 0 ? text.slice(sc) : '';
    var pad = /\s*$/.exec(code)[0];
    code = code.slice(0, code.length - pad.length);
    Object.keys(words).forEach(function (L) {
      var v = fmt(words[L], DP[L] != null ? DP[L] : 3), re = new RegExp('(\\s)' + L + '\\s*-?(?:\\d+\\.?\\d*|\\.\\d+)', 'i');
      if (re.test(code)) code = code.replace(re, '$1' + L + v);
      else {
        /* X, Y, Z before E and F, as a slicer writes them */
        var at = /\s[EF]\s*-?[\d.]/i.exec(code);
        if (at && /[XYZ]/.test(L)) code = code.slice(0, at.index) + ' ' + L + v + code.slice(at.index); else code += ' ' + L + v;
      }
    });
    return code + pad + tail;
  }

  /**
   * The file read once: every line's kind and the state it is run in, the runs, the gaps between them, the layers.
   * kinds: ext (lays plastic while moving), move (any other G0-G3 with X, Y or Z), eonly (E alone), fonly (F alone), modal (M106, M107,
   * M204, M104), feature, width, layer, object, wipe0, wipe1, other.
   */
  function scan(text) {
    var lines = text.split('\n'), n = lines.length, kind = new Array(n), P = new Array(n);
    var st = { x: 0, y: 0, z: 0, f: 0, feature: '', width: null, object: null, accel: null, fan: null, temp: null, relE: false, absXY: true, layer: -1, wipe: false };
    var runs = [], cur = null, travelF = {}, travelAccel = {}, retractF = {}, primeF = {};
    var bump = function (o, k) { if (k != null) o[k] = (o[k] || 0) + 1; };
    var close = function () { if (cur) { runs.push(cur); cur = null; } };
    for (var i = 0; i < n; i++) {
      var t = lines[i], p = P[i] = parse(t), k = 'other', c = p.comment != null && !p.cmd ? p.comment.trim() : null;
      if (c != null) {
        var m;
        if ((m = /^FEATURE:\s*(.*)$/.exec(c)) || (m = /^TYPE:\s*(.*)$/.exec(c))) { k = 'feature'; if (m[1] !== st.feature) close(); st.feature = m[1]; }
        else if ((m = /^LINE_WIDTH:\s*([\d.]+)/.exec(c))) { k = 'width'; st.width = +m[1]; }
        else if (/^Z_HEIGHT:|^LAYER_CHANGE/.test(c)) { k = 'layer'; close(); st.layer++; }
        else if ((m = /^OBJECT_ID:\s*(\d+)/.exec(c)) || (m = /printing object.*id:\s*(\d+)/.exec(c))) { k = 'object'; close(); st.object = /^stop printing/.test(c) ? null : +m[1]; }
        else if (/^WIPE_START/.test(c)) { k = 'wipe0'; close(); st.wipe = true; }
        else if (/^WIPE_END/.test(c)) { k = 'wipe1'; st.wipe = false; }
      } else if (p.cmd === 'G90') st.absXY = true;
      else if (p.cmd === 'G91') { st.absXY = false; close(); }
      else if (p.cmd === 'M83') st.relE = true;
      else if (p.cmd === 'M82') { st.relE = false; close(); }
      else if (p.cmd === 'M204') { k = 'modal'; st.accel = t; }
      else if (p.cmd === 'M106' || p.cmd === 'M107') { k = 'modal'; if (p.cmd === 'M107' || p.w.P == null || p.w.P === 1) st.fan = t; }
      else if (p.cmd === 'M104') { k = 'modal'; st.temp = t; }
      else if (p.cmd === 'M624' || p.cmd === 'M625') { k = 'object'; close(); }
      else if (p.w && /^G[0-3]$/.test(p.cmd)) {
        var w = p.w, hasXY = w.X != null || w.Y != null, hasZ = w.Z != null, hasE = w.E != null;
        if (w.F != null) st.f = w.F;
        if (hasXY && hasE && w.E > 0 && !st.wipe && st.absXY && st.layer >= 0) {
          k = 'ext';
          if (!cur) cur = { id: i, first: i, last: i, layer: st.layer, z: st.z, feature: st.feature, width: st.width, object: st.object, start: [st.x, st.y],
                            f: st.f, accel: st.accel, fan: st.fan, temp: st.temp, locked: st.relE ? null : 'this file counts extrusion absolutely (M82)', segs: [] };
          cur.last = i;
          cur.segs.push({ i: i, x: w.X != null ? w.X : st.x, y: w.Y != null ? w.Y : st.y, e: w.E, z: hasZ ? w.Z : null, arc: p.cmd !== 'G0' && p.cmd !== 'G1', f: st.f });
        } else if (hasXY || hasZ) {
          k = 'move'; close();
          if (st.layer >= 0 && hasXY && !hasE && !st.wipe) { bump(travelF, st.f); bump(travelAccel, st.accel); }
        } else if (hasE) {
          k = 'eonly'; close();
          if (st.layer >= 0) bump(w.E < 0 ? retractF : primeF, st.f);
        } else if (w.F != null) k = 'fonly';
        if (st.absXY) { if (w.X != null) st.x = w.X; if (w.Y != null) st.y = w.Y; if (w.Z != null) st.z = w.Z; }
      } else if (p.cmd === 'G92' || p.cmd === 'G28') close();
      kind[i] = k;
    }
    close();
    var top = function (o) { var b = null; Object.keys(o).forEach(function (k2) { if (b == null || o[k2] > o[b]) b = k2; }); return b; };
    var doc = { lines: lines, kind: kind, P: P, runs: runs, travelF: +top(travelF) || 12000, travelAccel: top(travelAccel), retractF: +top(retractF) || 1800, primeF: +top(primeF) || 1800, retract: 0, hop: 0 };
    /* the gaps: gap[k] lies between run k-1 and run k (gap[0] before the first, gap[n] after the last) */
    var retr = {}, hops = {};
    doc.gaps = [];
    for (var g = 0; g <= runs.length; g++) {
      var a = g ? runs[g - 1].last + 1 : 0, b = g < runs.length ? runs[g].first : n, gap = { a: a, b: b, layer: false, split: a, r: 0 };
      var wEnd = -1, j;
      for (j = a; j < b; j++) {
        if (kind[j] === 'layer') gap.layer = true;
        if (kind[j] === 'wipe1' && wEnd < 0) wEnd = j;
      }
      /* the tail (the line before's own end: its wipe and retract) | the lead (what arrives at the next line) */
      var neg = function (q) { return q < b && kind[q] === 'eonly' && P[q].w.E < 0; }, s = a;
      if (wEnd >= 0) { s = wEnd + 1; while (neg(s)) s++; }
      else { var q0 = a; while (q0 < b && (kind[q0] === 'fonly' || kind[q0] === 'modal')) q0++; if (neg(q0)) { s = q0 + 1; while (neg(s)) s++; } }
      gap.split = s;
      for (j = a; j < s; j++) { var pw = P[j].w; if (pw && pw.E != null && pw.E < 0 && /^G[01]$/.test(P[j].cmd)) gap.r -= pw.E; }
      gap.r = +gap.r.toFixed(5);
      var zTop = null;
      for (j = s; j < b; j++) { var pz = P[j].w; if (pz && pz.Z != null && /^G[0-3]$/.test(P[j].cmd) && (zTop == null || pz.Z > zTop)) zTop = pz.Z; }
      if (g && g < runs.length && gap.r > 0) bump(retr, gap.r);
      if (g < runs.length && zTop != null && zTop > runs[g].z + 1e-6 && gap.r > 0) bump(hops, +(zTop - runs[g].z).toFixed(3));
      doc.gaps.push(gap);
    }
    doc.retract = +top(retr) || 0;
    doc.hop = +top(hops) || 0;
    return doc;
  }

  /**
   * A layer's lines (ids, in the order they are laid) with one moved: first or last among its own object's lines (grp), or right
   * before / after another of them. Returns why not, or null (lst changed).
   */
  function reorder(lst, grp, id, ed) {
    var at = lst.indexOf(id), ref = ed.before != null ? ed.before : ed.after, to;
    if (at < 0) return 'the line is not on this layer';
    if (ref != null && (grp.indexOf(ref) < 0 || ref === id || lst.indexOf(ref) < 0)) return 'the other line is not one of this layer\'s lines of the same object';
    if (!ed.first && !ed.last && ref == null) return 'first, last, before or after';
    lst.splice(at, 1);
    var inGrp = lst.filter(function (q) { return grp.indexOf(q) >= 0; });
    if (ed.first) to = inGrp.length ? lst.indexOf(inGrp[0]) : at;
    else if (ed.last) to = inGrp.length ? lst.indexOf(inGrp[inGrp.length - 1]) + 1 : at;
    else if (ed.before != null) to = lst.indexOf(ed.before);
    else to = lst.indexOf(ed.after) + 1;
    lst.splice(to, 0, id);
    return null;
  }

  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  /** Every line of the file, for whoever draws and picks them. */
  function runs(text) {
    return scan(text).runs.map(function (r) {
      var pts = [r.start.slice()].concat(r.segs.map(function (s) { return [s.x, s.y]; })), len = 0, e = 0;
      for (var k = 1; k < pts.length; k++) len += dist(pts[k - 1], pts[k]);
      r.segs.forEach(function (s) { e += s.e; });
      var fanW = r.fan ? parse(r.fan) : null;
      return { id: r.id, first: r.first, last: r.last, layer: r.layer, z: r.z, feature: r.feature, width: r.width, object: r.object, start: r.start.slice(), pts: pts,
               len: +len.toFixed(3), e: +e.toFixed(5), f: r.f, fan: fanW ? (fanW.cmd === 'M107' ? 0 : fanW.w.S != null ? Math.round(fanW.w.S / 2.55) : 100) : null, locked: r.locked,
               lifts: r.segs.some(function (s) { return s.z != null; }), arcs: r.segs.some(function (s) { return s.arc; }) };
    });
  }

  /** The wipe of a tail made a retract in place: as much drawn back, the same lift, no trip along a line that is no longer there. */
  function canonTail(doc, tail) {
    var out = [], inW = false, sum = 0, z = null, did = false;
    tail.forEach(function (t) {
      var p = parse(t), c = p.comment != null && !p.cmd ? p.comment.trim() : '';
      if (/^WIPE_START/.test(c)) { inW = true; out.push(t); return; }
      if (/^WIPE_END/.test(c)) {
        inW = false;
        if (sum < 0) { out.push('G1 E' + fmt(sum, 5) + ' F' + fmt(doc.retractF, 3) + ' ' + TAG + ': the wipe, in place'); did = true; }
        if (z != null) out.push('G1 Z' + fmt(z, 3) + ' F' + fmt(doc.travelF, 3));
        out.push(t);
        return;
      }
      if (inW && p.w && /^G[0-3]$/.test(p.cmd) && (p.w.X != null || p.w.Y != null)) { if (p.w.E != null) sum += p.w.E; if (p.w.Z != null) z = p.w.Z; return; }
      out.push(t);
    });
    return { lines: out, changed: did };
  }

  /** The travel that arrives at a line, aimed at `to`: the last XY move of the lead. None there: one put in (and the speed put back). */
  function retarget(doc, lead, to, f) {
    var out = lead.slice(), inW = false, at = -1;
    for (var j = 0; j < out.length; j++) {
      var p = parse(out[j]), c = p.comment != null && !p.cmd ? p.comment.trim() : '';
      if (/^WIPE_START/.test(c)) inW = true; else if (/^WIPE_END/.test(c)) { inW = false; at = -1; }
      else if (!inW && p.w && /^G[0-3]$/.test(p.cmd) && (p.w.X != null || p.w.Y != null) && !(p.w.E > 0)) at = j;
    }
    if (at >= 0) { out[at] = setWords(out[at], { X: to[0], Y: to[1] }); return out; }
    var ins = out.length;
    for (var q = 0; q < out.length; q++) { var pq = parse(out[q]); if (pq.w && pq.cmd === 'G1' && pq.w.E > 0 && pq.w.X == null && pq.w.Y == null) { ins = q; break; } }
    out.splice(ins, 0, 'G1 X' + fmt(to[0], 3) + ' Y' + fmt(to[1], 3) + ' F' + fmt(doc.travelF, 3) + ' ' + TAG + ': to the line\'s start');
    if (f > 0) out.push('G1 F' + fmt(f, 3));
    return out;
  }

  /** A line's own state, said before it (where the order changed, what was set on the way to it may not have been). */
  function asserts(run) {
    var out = [];
    if (run.feature) out.push('; FEATURE: ' + run.feature);
    if (run.width != null) out.push('; LINE_WIDTH: ' + run.width);
    if (run.temp) out.push(run.temp);
    if (run.fan) out.push(run.fan);
    if (run.f > 0) out.push('G1 F' + fmt(run.f, 3));
    if (run.accel) out.push(run.accel);
    return out;
  }

  /**
   * The file with the edits in.
   * @returns {{text: string, edited: number, notes: string[], errors: string[]}} errors: edits that could not be made (the text then
   *          holds every other one)
   */
  function apply(text, edits) {
    var doc = scan(text), L = doc.lines, byId = {}, errors = [], notes = [];
    doc.runs.forEach(function (r, k) { r.k = k; byId[r.id] = r; });
    var W = {};          /* the lines being edited: id -> working copy */
    var work = function (r) {
      if (W[r.id]) return W[r.id];
      var items = [], ns = 0;
      for (var i = r.first; i <= r.last; i++) {
        if (doc.kind[i] === 'ext') { var s = r.segs[ns++]; items.push({ seg: true, text: L[i], x: s.x, y: s.y, e: s.e, z: s.z, arc: s.arc, f: s.f, hadF: doc.P[i].w.F != null }); }
        else items.push({ text: L[i], kind: doc.kind[i] });
      }
      return (W[r.id] = { r: r, items: items, start: r.start.slice(), pre: [], post: [], geom: false, deleted: false });
    };
    var segsOf = function (w) { return w.items.filter(function (it) { return it.seg; }); };
    var endOf = function (w) { var s = segsOf(w); return s.length ? [s[s.length - 1].x, s[s.length - 1].y] : w.start.slice(); };
    var perMm = function (w) { var s = segsOf(w), len = 0, e = 0, prev = w.start; s.forEach(function (q) { len += dist(prev, [q.x, q.y]); e += q.e; prev = [q.x, q.y]; }); return len > 1e-6 ? e / len : 0; };
    var order = {};      /* layer -> the runs' ids in their new order (only where an order edit lands) */
    var layerRuns = function (layer) { return doc.runs.filter(function (r) { return r.layer === layer; }); };

    (edits || []).forEach(function (ed, n) {
      var r = byId[ed.run], say = function (why) { errors.push('edit ' + (n + 1) + ' (' + ed.op + '): ' + why); };
      if (!r) return say('no line starts at G-code line ' + (ed.run + 1));
      if (r.locked && ed.op !== 'speed' && ed.op !== 'fan') return say(r.locked);
      var w = work(r), segs = segsOf(w), pct = +ed.pct;
      if (ed.op === 'speed') {
        if (!(pct > 0)) return say('a speed over 0 %');
        var k = pct / 100;
        w.items.forEach(function (it) {
          var p = parse(it.text);
          if (p.w && p.w.F != null && /^G[0-3]$/.test(p.cmd)) it.text = setWords(it.text, { F: p.w.F * k });
        });
        if (r.f > 0) { w.pre.push('G1 F' + fmt(r.f * k, 3) + ' ' + TAG + ': speed ' + fmt(pct, 1) + ' %'); w.post.push('G1 F' + fmt(segs.length ? segs[segs.length - 1].f : r.f, 3)); }
        w.speed = (w.speed || 1) * k;
      } else if (ed.op === 'flow') {
        if (!(pct > 0)) return say('a flow over 0 %');
        segs.forEach(function (s) { s.e *= pct / 100; s.touched = true; });
      } else if (ed.op === 'fan') {
        if (!(pct >= 0 && pct <= 100)) return say('a fan from 0 to 100 %');
        w.pre.push('M106 S' + fmt(pct * 2.55, 2) + ' ' + TAG + ': fan ' + fmt(pct, 0) + ' %');
        w.post.push(r.fan || 'M106 S0');
      } else if (ed.op === 'delete') {
        w.deleted = true; w.geom = true;
      } else if (ed.op === 'move') {
        var dx = +ed.dx || 0, dy = +ed.dy || 0;
        if (!isFinite(dx) || !isFinite(dy)) return say('a distance');
        w.start = [w.start[0] + dx, w.start[1] + dy];
        segs.forEach(function (s) { s.x += dx; s.y += dy; s.touched = true; });
        w.geom = true;
      } else if (ed.op === 'start' || ed.op === 'end') {
        var to = ed.to;
        if (!to || !isFinite(+to[0]) || !isFinite(+to[1])) return say('a point');
        to = [+to[0], +to[1]];
        if (!segs.length) return say('the line has no moves');
        var rate = perMm(w);
        if (ed.op === 'start') {
          var s0 = segs[0];
          if (s0.arc) return say('the line begins with an arc');
          var o0 = dist(w.start, [s0.x, s0.y]), n0 = dist(to, [s0.x, s0.y]);
          s0.e = o0 > 1e-6 ? s0.e * n0 / o0 : rate * n0; s0.touched = true;
          w.start = to;
        } else {
          var sl = segs[segs.length - 1], prev = segs.length > 1 ? [segs[segs.length - 2].x, segs[segs.length - 2].y] : w.start;
          if (sl.arc) return say('the line ends with an arc');
          var o1 = dist(prev, [sl.x, sl.y]), n1 = dist(prev, to);
          sl.e = o1 > 1e-6 ? sl.e * n1 / o1 : rate * n1; sl.x = to[0]; sl.y = to[1]; sl.touched = true;
        }
        w.geom = true;
      } else if (ed.op === 'reverse') {
        if (segs.some(function (s) { return s.arc; })) return say('the line has arcs');
        if (segs.some(function (s) { return s.z != null; })) return say('the line changes height as it goes');
        if (w.items.some(function (it) { return !it.seg && it.kind === 'modal'; })) return say('the line changes its fan or acceleration part-way');
        var pts = [w.start].concat(segs.map(function (s) { return [s.x, s.y]; })), items = [], fNow = null;
        for (var q = segs.length; q >= 1; q--) {
          var sg = segs[q - 1], f = sg.f * (w.speed || 1), line = 'G1 X' + fmt(pts[q - 1][0], 3) + ' Y' + fmt(pts[q - 1][1], 3) + ' E' + fmt(sg.e, 5);
          if (f > 0 && f !== fNow) { line += ' F' + fmt(f, 3); fNow = f; }
          items.push({ seg: true, text: line, x: pts[q - 1][0], y: pts[q - 1][1], e: sg.e, z: null, arc: false, f: sg.f, built: true });
        }
        w.items = items; w.start = pts[pts.length - 1]; w.geom = true;
      } else if (ed.op === 'order') {
        var grp = layerRuns(r.layer).filter(function (x) { return x.object === r.object; }).map(function (x) { return x.id; });
        var lst = order[r.layer] || layerRuns(r.layer).map(function (x) { return x.id; }), why = reorder(lst, grp, r.id, ed);
        if (why) return say(why);
        order[r.layer] = lst;
      } else say('not an edit this editor makes');
    });

    /* a line's own G-code, as edited */
    var body = function (r) {
      var w = W[r.id];
      if (!w) return L.slice(r.first, r.last + 1);
      var out = w.pre.slice();
      w.items.forEach(function (it) {
        if (!it.seg) { out.push(it.text); return; }
        var t = it.text;
        if (it.touched) t = setWords(t, { X: it.x, Y: it.y, E: it.e });
        out.push(w.deleted ? TAG + ' deleted: ' + t : t);
      });
      return out.concat(w.post);
    };
    var geom = function (r) { return !!(W[r.id] && W[r.id].geom); };
    var startOf = function (r) { return W[r.id] ? W[r.id].start : r.start; };
    var endAt = function (r) { return W[r.id] ? endOf(W[r.id]) : (r.segs.length ? [r.segs[r.segs.length - 1].x, r.segs[r.segs.length - 1].y] : r.start); };
    var hasTravel = function (lead) {
      var inW = false, yes = false;
      lead.forEach(function (t) { var p = parse(t), c = p.comment != null && !p.cmd ? p.comment.trim() : ''; if (/^WIPE_START/.test(c)) inW = true; else if (/^WIPE_END/.test(c)) inW = false;
        else if (!inW && p.w && /^G[0-3]$/.test(p.cmd) && (p.w.X != null || p.w.Y != null) && !(p.w.E > 0)) yes = true; });
      return yes;
    };
    var nonMotion = function (lead) {
      var inW = false;
      return lead.filter(function (t) { var p = parse(t), c = p.comment != null && !p.cmd ? p.comment.trim() : '';
        if (/^WIPE_START/.test(c)) { inW = true; return false; } if (/^WIPE_END/.test(c)) { inW = false; return false; }
        if (inW) return false;
        return !(p.w && /^G[0-3]$/.test(p.cmd) && (p.w.X != null || p.w.Y != null || p.w.Z != null || p.w.E != null)); });
    };

    /* the new sequence of runs */
    var seq = [], seen = {}, firstOf = {}, lastOf = {};
    doc.runs.forEach(function (r) {
      if (firstOf[r.layer] == null) firstOf[r.layer] = r;
      lastOf[r.layer] = r;
      if (order[r.layer]) { if (!seen[r.layer]) { seen[r.layer] = true; order[r.layer].forEach(function (id) { seq.push(byId[id]); }); } }
      else seq.push(r);
    });
    var out = [], push = function (arr) { for (var q = 0; q < arr.length; q++) out.push(arr[q]); };
    /* A FIXED GAP - the file's start, a layer change, the file's end - stays where it is: the wipe at its top is the line before's (in
       place, if that line changed or is another), the travel at its bottom arrives at the line after (aimed at it, if it changed or is another) */
    var fixedGap = function (g, A, wasA, B, wasB) {
      var tail = L.slice(g.a, g.split), lead = L.slice(g.split, g.b), tailCh = false;
      if (A && (A !== wasA || geom(A))) { var ct = canonTail(doc, tail); tail = ct.lines; tailCh = true; }
      if (B && (B !== wasB || geom(B) || (tailCh && !hasTravel(lead)))) lead = retarget(doc, lead, startOf(B), B.f);
      push(tail); push(lead);
      if (B && B !== wasB) push(asserts(B));
    };
    /** Two lines that were not neighbours, joined plainly: A's own retract (or one made, past a short hop), lift, travel, lower, prime. */
    var joinPlain = function (A, B) {
      var gA = doc.gaps[A.k + 1], gB = doc.gaps[B.k], tail = gA.layer ? [] : canonTail(doc, L.slice(gA.a, gA.split)).lines, r = 0;
      tail.forEach(function (t) { var p = parse(t); if (p.w && p.cmd === 'G1' && p.w.E < 0) r -= p.w.E; });
      push(tail);
      push(nonMotion(gB.layer ? [] : L.slice(gB.split, gB.b)));
      var from = endAt(A), to = startOf(B), d = dist(from, to);
      out.push(TAG + ': order changed - the join to this line');
      if (!(r > 0) && d > RETRACT_MIN_MM && doc.retract > 0) { r = doc.retract; out.push('G1 E-' + fmt(r, 5) + ' F' + fmt(doc.retractF, 3)); }
      if (doc.travelAccel) out.push(doc.travelAccel);
      if (r > 0 && doc.hop > 0) out.push('G1 Z' + fmt(B.z + doc.hop, 3) + ' F' + fmt(doc.travelF, 3));
      out.push('G1 X' + fmt(to[0], 3) + ' Y' + fmt(to[1], 3) + ' F' + fmt(doc.travelF, 3));
      out.push('G1 Z' + fmt(B.z, 3));
      if (r > 0) out.push('G1 E' + fmt(r, 5) + ' F' + fmt(doc.primeF, 3));
      push(asserts(B));
    };
    if (!seq.length) push(L);
    for (var n2 = 0; n2 < seq.length; n2++) {
      var B = seq[n2], A = n2 ? seq[n2 - 1] : null;
      if (!A) fixedGap(doc.gaps[0], null, null, B, doc.runs[0]);
      else if (A.layer !== B.layer) fixedGap(doc.gaps[firstOf[B.layer].k], A, lastOf[A.layer], B, firstOf[B.layer]);
      else if (B.k === A.k + 1) {
        var g = doc.gaps[B.k];
        if (!geom(A) && !geom(B)) push(L.slice(g.a, g.b));                                   /* as it was */
        else {
          var tail = L.slice(g.a, g.split), lead = L.slice(g.split, g.b);
          if (geom(A)) tail = canonTail(doc, tail).lines;
          if (geom(B) || (geom(A) && !hasTravel(lead))) lead = retarget(doc, lead, startOf(B), B.f);
          push(tail); push(lead);
        }
      } else joinPlain(A, B);
      push(body(B));
    }
    if (seq.length) { var lastRun = seq[seq.length - 1]; fixedGap(doc.gaps[doc.runs.length], lastRun, doc.runs[doc.runs.length - 1], null, null); }

    Object.keys(order).forEach(function (ly) { notes.push('layer ' + (+ly + 1) + ': the order its lines are laid in changed'); });
    return { text: out.join('\n'), edited: Object.keys(W).length + Object.keys(order).length, notes: notes, errors: errors };
  }

  return { runs: runs, apply: apply, reorder: reorder, scan: scan, parse: parse, setWords: setWords, fmt: fmt, RETRACT_MIN_MM: RETRACT_MIN_MM };
});
