/* Vice City Almanac · ui.js
 *
 * Every shared component, as a pure function that returns an HTML string.
 * See blueprint/03-frontend-contract.md (section VCA.ui) for the interface and
 * blueprint/02-blueprint.md §4 and §6 for the behaviour and the look.
 *
 * Rules this file keeps:
 *  - Every component escapes its own inputs. A caller passes raw values.
 *    The only parameters taken as trusted HTML are the ones documented as
 *    such (ui.note's body, table cells in a column marked {html:true},
 *    ui.empty's action when it is already a string).
 *  - Nothing here filters by spoiler, horizon or status on its own. Every
 *    such decision goes through VCA.vis, and anything withheld is counted
 *    by ui.veil.
 *  - Status is never shown by colour alone: a moon-phase mark and the word.
 *  - The neon accent means "you" (position, progress, the next cutoff). It
 *    is never used for a status, and status colours never mark navigation.
 *  - Class names belong to this file and css/app.css. Views do not invent
 *    component markup.
 *
 * Other modules are looked up at call time, never at load time, so this file
 * can load before or after them and works on a specimen page with stubs.
 */
(function () {
  'use strict';

  var VCA = (window.VCA = window.VCA || {});

  /* ================================================================
     0. Access to the other modules
     ================================================================ */

  function S() { return VCA.store || null; }
  function P() { return VCA.profile || null; }
  function V() { return VCA.vis || null; }
  function T() { return VCA.track || null; }
  function F() { return VCA.fresh || null; }

  function call(obj, fn) {
    if (!obj || typeof obj[fn] !== 'function') return undefined;
    try { return obj[fn].apply(obj, Array.prototype.slice.call(arguments, 2)); }
    catch (err) { if (window.console) console.error('[ui] ' + fn, err); return undefined; }
  }

  function claimOf(x) { return typeof x === 'string' ? call(S(), 'claim', x) || null : x || null; }
  function entityOf(x) { return typeof x === 'string' ? call(S(), 'entity', x) || null : x || null; }
  function sourceOf(x) { return typeof x === 'string' ? call(S(), 'source', x) || null : x || null; }

  function profile() { return call(P(), 'get') || {}; }
  // A chapter number the reader may be shown (D-057): at ceiling 0 none later
  // than their own. Kickers and tags print "Later" in its place.
  function chapterShown(n) { var r = call(V(), 'chapterShown', n); return r === undefined ? true : r; }
  function chapterBound() { var r = call(V(), 'chapterBound'); return r === undefined ? 99 : r; }
  function profileSet() { return !!call(P(), 'isSet'); }

  function visClaim(c, opts) {
    var r = call(V(), 'claim', c, opts);
    return r || { open: true, reason: null, action: false };
  }
  function visEntity(e, opts) {
    var r = call(V(), 'entity', e, opts);
    return r || { open: true, reason: null };
  }
  // A claim is graded by what it names (vis.claimGrade), not its stored grade.
  function claimGrade(c) {
    var g = call(V(), 'claimGrade', c);
    return typeof g === 'number' ? g : (c.spoiler || 0);
  }
  function visItem(item, opts) {
    var r = call(V(), 'item', item, opts);
    return r || visEntity(item, opts);
  }
  function visSource(s) {
    var r = call(V(), 'source', s);
    return r || { open: true, reason: null };
  }
  function visSplit(items, opts) {
    var r = call(V(), 'split', items, opts);
    return r || { shown: (items || []).slice(), held: { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] } };
  }
  function visName(e, opts) {
    if (!e) return '';
    var n = call(V(), 'name', e, opts);
    return n === undefined ? e.name : n;
  }

  /* ================================================================
     1. Text, attributes, labels
     ================================================================ */

  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(s) {
    if (s === null || s === undefined) return '';
    // Every printed string passes through the redactor first: it swaps the
    // names of entries the reader may not see yet for neutral stand-ins.
    s = String(s);
    if (window.VCA && VCA.vis && VCA.vis.redact) s = VCA.vis.redact(s);
    return s.replace(/[&<>"']/g, function (c) { return ESC[c]; });
  }

  // attrs({href:'#', 'aria-pressed': false, hidden: true}) → ' href="#" aria-pressed="false" hidden'
  // null/undefined drop out; booleans become bare attributes except aria-*/data-*.
  function attrs(o) {
    var out = '';
    Object.keys(o || {}).forEach(function (k) {
      var v = o[k];
      if (v === null || v === undefined) return;
      if (typeof v === 'boolean' && !/^(aria|data)-/.test(k)) { if (v) out += ' ' + k; return; }
      out += ' ' + k + '="' + esc(v) + '"';
    });
    return out;
  }

  function dataAttrs(data) {
    var o = {};
    Object.keys(data || {}).forEach(function (k) {
      var name = 'data-' + k.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); });
      o[name] = data[k] === null || data[k] === undefined ? null : String(data[k]);
    });
    return attrs(o);
  }

  function humanize(code) {
    var s = String(code).replace(/[-_]+/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // Labels come from the database's lookup tables. These copies keep the
  // specimen page and a missing table readable; the database wins.
  var FALLBACK = {
    claim_status: { confirmed: 'Confirmed', reported: 'Reported', anecdotal: 'Anecdotal', lead: 'Lead', disputed: 'Disputed', patched: 'Patched', debunked: 'Debunked' },
    spoiler_grade: { 0: 'None', 1: 'Light', 2: 'Moderate', 3: 'Heavy' },
    source_tier: { 1: 'Rockstar', 2: 'Established outlet', 3: 'First-hand community', 4: 'Derivative or unknown', 5: 'Machine synthesis' },
    access_mode: { read: 'Read in full', snippet: 'Search snippet only', relay: 'Relayed by a tool', refused: 'Not read: the site refuses automated readers' },
    impact_level: { 1: 'Nice to know', 2: 'Useful', 3: 'Changes how you play' },
    platform: { ps5: 'PlayStation 5', xbox: 'Xbox Series X|S' },
    audience: { beginner: 'New-player essential', casual: 'Casual', optimiser: 'Optimiser', completionist: 'Completionist', curious: 'Curious reader' }
  };

  function label(table, code) {
    if (code === null || code === undefined || code === '') return '';
    var f = FALLBACK[table];
    var s = S();
    if (s && typeof s.label === 'function') {
      try {
        var rows = s.lookup ? s.lookup(table) : null;
        if (!rows || !rows.length) { if (f && f[code] !== undefined) return f[code]; }
        return s.label(table, code);
      } catch (err) { /* fall through */ }
    }
    if (f && f[code] !== undefined) return f[code];
    return humanize(code);
  }

  function lookupNote(table, code) {
    var rows = call(S(), 'lookup', table);
    if (!rows || !rows.byCode) return null;
    var r = rows.byCode.get(String(code));
    return r && r.note ? r.note : null;
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  function fmtNum(v) {
    if (typeof v === 'number' && isFinite(v)) return v.toLocaleString('en-US');
    return v === null || v === undefined ? '' : String(v);
  }

  function safeUrl(u) {
    return typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null;
  }

  /* ================================================================
     2. Routes and dates
     ================================================================ */

  // href(kind, key, query): addresses are spelt in one place, VCA.href at the
  // end of js/store.js. This file never builds one itself.
  function href(kind, key, query) {
    if (typeof VCA.href === 'function') {
      try { return VCA.href(kind, key, query); } catch (err) { /* below */ }
    }
    return '#/';
  }
  function pageHref(name) { return href('page', name); }

  // Scope ids for Peek end up in the page (data-scope), so they must not
  // spell a veiled thing's key: a short hash stands in for it.
  function sid(prefix, key) {
    var h = 5381, s = String(key);
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return prefix + '-' + (h >>> 0).toString(36);
  }

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function parseIso(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return null;
    return { y: +m[1], m: +m[2], d: +m[3] };
  }

  function todayIso() {
    if (typeof VCA.today === 'function') { try { return VCA.today(); } catch (e) { /* below */ } }
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function dayDiff(a, b) {
    var x = Date.parse(a + 'T00:00:00Z'), y = Date.parse(b + 'T00:00:00Z');
    if (isNaN(x) || isNaN(y)) return null;
    return Math.round((y - x) / 86400000);
  }

  // date(iso, 'short'|'long'|'rel') → plain text, safe to place in HTML.
  function date(iso, mode) {
    var p = parseIso(iso);
    if (!p) return '';
    var now = parseIso(todayIso());
    var short = p.d + ' ' + MONTHS[p.m - 1].slice(0, 3) + (now && now.y !== p.y ? ' ' + p.y : '');
    if (mode === 'long') return p.d + ' ' + MONTHS[p.m - 1] + ' ' + p.y;
    if (mode === 'rel') {
      var n = dayDiff(String(iso).slice(0, 10), todayIso());
      if (n === null) return short;
      if (n === 0) return 'today';
      if (n === 1) return 'yesterday';
      if (n === -1) return 'tomorrow';
      if (n < 0) return 'in ' + plural(-n, 'day');
      if (n < 14) return n + ' days ago';
      if (n < 60) return Math.round(n / 7) + ' weeks ago';
      return short;
    }
    return short;
  }

  function timeTag(iso, mode) {
    var t = date(iso, mode || 'short');
    if (!t) return '';
    return '<time datetime="' + esc(String(iso).slice(0, 10)) + '" title="' + esc(date(iso, 'long')) + '">' + esc(t) + '</time>';
  }

  /* ================================================================
     3. Icons and small marks
     ================================================================ */

  // icon(name, {label, cls}) → an inline SVG from the sprite in index.html.
  // Decorative by default; with a label it becomes an image with that name.
  function icon(name, opts) {
    opts = opts || {};
    var cls = 'ico' + (opts.cls ? ' ' + opts.cls : '');
    var a = opts.label
      ? ' role="img" aria-label="' + esc(opts.label) + '"'
      : ' aria-hidden="true"';
    return '<svg class="' + esc(cls) + '"' + a + ' focusable="false"><use href="#i-' + esc(name) + '"></use></svg>';
  }

  var TYPE_ICON = {
    chapter: 'chapter', mission: 'mission', character: 'character', region: 'region', location: 'location',
    weapon: 'weapon', gear: 'gear', vehicle: 'vehicle', app: 'app', system: 'system', stat: 'stat',
    activity: 'activity', setting: 'setting', control: 'control', 'collectible-set': 'collection',
    collectible: 'collectible', trophy: 'trophy', item: 'item', cheat: 'cheat', patch: 'patch',
    faction: 'faction', media: 'media', term: 'term', resource: 'resource'
  };
  function typeIcon(type) { return icon(TYPE_ICON[type] || 'entry'); }

  var STATUSES = ['confirmed', 'reported', 'anecdotal', 'lead', 'disputed', 'patched', 'debunked'];
  function normStatus(s) { return STATUSES.indexOf(s) >= 0 ? s : 'lead'; }

  // The moon-phase mark alone. Always decorative: callers pair it with the word.
  function statusMark(status) {
    var s = normStatus(status);
    return '<svg class="smark" data-s="' + s + '" aria-hidden="true" focusable="false"><use href="#m-' + s + '"></use></svg>';
  }

  // The status as a pill (loud) or a line (quiet: mark and word, no fill).
  function statusChip(status, opts) {
    var s = normStatus(status);
    var quiet = opts && opts.quiet;
    return '<span class="' + (quiet ? 'sline' : 'schip') + '" data-s="' + s + '">' + statusMark(s) +
      '<span class="s-word">' + esc(label('claim_status', status || s)) + '</span></span>';
  }

  function tierStamp(tier) {
    var t = parseInt(tier, 10);
    if (!(t >= 1 && t <= 5)) return '';
    var name = label('source_tier', t);
    return '<span class="tier" data-t="' + t + '" title="Tier ' + t + ': ' + esc(name) + '">' +
      '<span class="sr-only">Tier </span>' + t + '<span class="sr-only">, ' + esc(name) + ': </span></span>';
  }

  function sourceName(src) {
    if (!src) return '';
    if (src.community && src.community.name) return src.community.name;
    return src.publisher || src.title || src.key;
  }

  function accessFlag(access) {
    if (access === 'relay') return '<span class="acc" data-acc="relay" title="' + esc(label('access_mode', 'relay')) + ': seen through a relay, not read first-hand">relayed</span>';
    if (access === 'snippet') return '<span class="acc" data-acc="snippet" title="' + esc(label('access_mode', 'snippet')) + '">snippet</span>';
    if (access === 'refused') return '<span class="acc" data-acc="refused" title="Not read: this site refuses automated readers. Listed, not counted.">not read</span>';
    return '';
  }

  // A source as a compact mark: tier stamp + name, linking to its record.
  function sourceMark(source, opts) {
    var src = sourceOf(source);
    if (!src) return '';
    var access = opts && opts.access !== undefined ? opts.access : src.access;
    // A source whose key or address spells a held name, or what its held
    // title says (vis.source(...).address / .linkHeld), is not a link: the
    // publisher stands in, unlinked.
    var vm = visSource(src);
    if (vm.address || (vm.open && vm.linkHeld)) {
      return '<span class="src" data-veiled="true">' + tierStamp(src.tier) +
        '<span class="src-name">' + esc(publisherName(src)) + '</span>' + accessFlag(access) +
        '<span class="sr-only"> (' + (vm.address ? 'source held back: its address names a story spoiler' : 'link held: it names something ahead of you') + ')</span></span>';
    }
    return '<a class="src" href="' + esc(href('source', src.key)) + '">' + tierStamp(src.tier) +
      '<span class="src-name">' + esc(sourceName(src)) + '</span>' + accessFlag(access) + '</a>';
  }

  function spoilerTag(grade) {
    var g = parseInt(grade, 10);
    if (!(g >= 1 && g <= 3)) return '';
    return '<span class="spl" data-g="' + g + '" title="Spoiler grade ' + g + ': ' + esc(label('spoiler_grade', g)) + '">' +
      icon('eye') + '<span>Spoiler ' + g + '<span class="spl-word"> · ' + esc(label('spoiler_grade', g).toLowerCase()) + '</span></span></span>';
  }

  function isoMinusDays(days) {
    var t = Date.parse(todayIso() + 'T00:00:00Z');
    if (isNaN(t) || typeof days !== 'number') return null;
    return new Date(t - days * 86400000).toISOString().slice(0, 10);
  }

  // freshGauge(result of VCA.fresh.of) — quiet when fresh: only "Checked <date>".
  // Ageing and stale add the three-bar tide gauge and the word, so an old
  // note is noticed without every fresh one shouting that it is fine.
  // Optional r.checked (ISO) names the date; otherwise it is worked out from r.days.
  function freshGauge(r) {
    if (!r || !r.level) return '';
    var level = ['fresh', 'ageing', 'stale'].indexOf(r.level) >= 0 ? r.level : 'stale';
    if (level === 'fresh') {
      var on = r.checked || isoMinusDays(r.days);
      var txt = esc(r.label || 'Sources checked recently');
      return '<span class="fresh" data-f="fresh">' + (on ? '<time datetime="' + esc(on) + '">' + txt + '</time>' : txt) + '</span>';
    }
    var words = { ageing: 'Ageing', stale: 'Stale' }[level];
    return '<span class="fresh" data-f="' + level + '">' +
      '<span class="tide" aria-hidden="true"><i></i><i></i><i></i></span>' +
      '<b class="fresh-w">' + words + '</b><span>' + esc(r.label || '') + '</span>' +
      (r.sincePatch ? icon('warn', { cls: 'fresh-warn' }) : '') + '</span>';
  }

  function claimFresh(c) {
    var r = call(F(), 'of', c);
    if (!r) return '';
    if (!r.checked) r = Object.assign({}, r, { checked: c.lastChecked || c.firstSeen || null });
    return freshGauge(r);
  }

  // Five cells for the five chapters: the window filled, the reader's chapter ringed.
  function chapterTag(from, to) {
    var f = from === null || from === undefined ? null : +from;
    var t = to === null || to === undefined ? null : +to;
    var text, bound = chapterBound();
    if (f === null && t === null) text = 'All chapters';
    else if (f !== null && f > bound) text = f === t ? 'A later chapter' : 'Later chapters';
    else if (t !== null && t > bound) text = f === null ? 'Up to a later chapter' : 'Ch ' + f + ' and later';
    else if (f !== null && t !== null && f === t) text = 'Ch ' + f + ' only';
    else if (f !== null && t === null) text = 'Ch ' + f + ' on';
    else if (f === null) text = 'Up to ch ' + t;
    else text = 'Ch ' + f + '–' + t;
    var lo = f === null ? 1 : f, hi = t === null ? 5 : t;
    // A window that starts or ends in a later chapter would give its number
    // through the cells: those past the reader's bound are drawn empty.
    if (f !== null && f > bound) hi = 0;
    else if (t !== null && t > bound) hi = bound;
    var you = profileSet() ? (call(P(), 'chapterNow') || profile().chapter || null) : null;
    var cells = '';
    for (var i = 1; i <= 5; i++) {
      cells += '<i' + (i >= lo && i <= hi ? ' class="on' + (i === you ? ' you' : '') + '"' : (i === you ? ' class="you"' : '')) + '></i>';
    }
    var sr = you && you <= 5 ? (you >= lo && you <= hi ? ' (includes your chapter)' : ' (not your chapter)') : '';
    return '<span class="chap"><span class="chap-cells" aria-hidden="true">' + cells + '</span><span>' + esc(text) +
      '</span>' + (sr ? '<span class="sr-only">' + sr + '</span>' : '') + '</span>';
  }

  function kindTag(kind) {
    if (!kind) return '';
    return '<span class="kind">' + esc(label('claim_kind', kind)) + '</span>';
  }

  function impactPips(n) {
    var v = Math.max(0, Math.min(3, parseInt(n, 10) || 0));
    if (!v) return '';
    var pips = '';
    for (var i = 1; i <= 3; i++) pips += '<i' + (i <= v ? ' class="on"' : '') + '></i>';
    return '<span class="imp" title="' + esc(label('impact_level', v)) + '"><span aria-hidden="true" class="imp-pips">' + pips +
      '</span><span class="sr-only">Impact: ' + esc(label('impact_level', v)) + '</span></span>';
  }

  function platformTag(platform) {
    if (!platform) return '';
    return '<span class="plat">' + icon('control') + esc(platform === 'ps5' ? 'PS5 only' : platform === 'xbox' ? 'Xbox only' : label('platform', platform)) + '</span>';
  }

  // Protagonist monogram: J or L in a deco diamond. Never a colour.
  var PROTAGONISTS = {
    'character:jason-duval': { letter: 'J', name: 'Jason' },
    'character:lucia-caminos': { letter: 'L', name: 'Lucia' }
  };
  function monogram(who) {
    var p = PROTAGONISTS[who] || (who === 'jason' ? PROTAGONISTS['character:jason-duval'] : who === 'lucia' ? PROTAGONISTS['character:lucia-caminos'] : null);
    if (!p) return '';
    return '<span class="mono-g" title="Played as ' + esc(p.name) + '"><b aria-hidden="true">' + p.letter + '</b><span class="sr-only">played as ' + esc(p.name) + '</span></span>';
  }
  function monogramsOf(e) {
    if (!e || !e.out || !V()) return '';
    var out = '';
    V().edges(e, 'out', 'played-as').forEach(function (r) { if (PROTAGONISTS[r.to]) out += monogram(r.to); });
    return out;
  }

  /* ================================================================
     4. Controller glyphs
     ================================================================ */

  // Generic shapes drawn for this project, monochrome. No console colours.
  var KEYS = {
    triangle: { k: 'face', g: 'tri', n: 'Triangle' }, circle: { k: 'face', g: 'cir', n: 'Circle' },
    cross: { k: 'face', g: 'crs', n: 'Cross' }, square: { k: 'face', g: 'sq', n: 'Square' },
    a: { k: 'letter', t: 'A', n: 'A' }, b: { k: 'letter', t: 'B', n: 'B' },
    x: { k: 'letter', t: 'X', n: 'X' }, y: { k: 'letter', t: 'Y', n: 'Y' },
    l1: { k: 'sh', t: 'L1' }, r1: { k: 'sh', t: 'R1' }, l2: { k: 'tr', t: 'L2' }, r2: { k: 'tr', t: 'R2' },
    lb: { k: 'sh', t: 'LB' }, rb: { k: 'sh', t: 'RB' }, lt: { k: 'tr', t: 'LT' }, rt: { k: 'tr', t: 'RT' },
    l3: { k: 'stick', side: 'L', press: true, t: 'L3', n: 'L3' }, r3: { k: 'stick', side: 'R', press: true, t: 'R3', n: 'R3' },
    ls: { k: 'stick', side: 'L', press: true, t: 'LS', n: 'Left stick click' }, rs: { k: 'stick', side: 'R', press: true, t: 'RS', n: 'Right stick click' },
    options: { k: 'sys', t: 'Options' }, create: { k: 'sys', t: 'Create' }, share: { k: 'sys', t: 'Share' },
    menu: { k: 'sys', t: 'Menu' }, view: { k: 'sys', t: 'View' },
    'touch pad': { k: 'sys', t: 'Touch pad' }, touchpad: { k: 'sys', t: 'Touch pad' },
    'ps button': { k: 'sys', t: 'PS button' }, 'xbox button': { k: 'sys', t: 'Xbox button' }
  };
  var DIRS = { up: 'up', down: 'down', left: 'left', right: 'right', forward: 'up', back: 'down', backward: 'down', backwards: 'down' };
  var VERBS = [
    [/^double[- ]?tap\s+/i, 'Double-tap'], [/^half[- ]?press\s+/i, 'Half-press'], [/^hold\s+/i, 'Hold'],
    [/^tap\s+/i, 'Tap'], [/^press\s+/i, null], [/^release\s+/i, 'Release'], [/^mash\s+/i, 'Mash'],
    [/^repeatedly\s+(tap|press)\s+/i, 'Mash'], [/^click\s+/i, '@click']
  ];

  function keycap(def, extra) {
    var sr = '<span class="sr-only">' + esc(def.n || def.t) + (extra || '') + '</span>';
    switch (def.k) {
      case 'face':
        return '<kbd class="kc kc-face" data-g="' + def.g + '"><svg aria-hidden="true" focusable="false"><use href="#g-' + def.g + '"></use></svg>' + sr + '</kbd>';
      case 'letter':
        return '<kbd class="kc kc-face"><span aria-hidden="true">' + esc(def.t) + '</span>' + sr + '</kbd>';
      case 'sh': case 'tr':
        return '<kbd class="kc kc-' + def.k + (def.half ? ' kc-half' : '') + '"><span aria-hidden="true">' + esc(def.t) + '</span>' + sr + '</kbd>';
      case 'pad':
        return '<kbd class="kc kc-pad"><svg aria-hidden="true" focusable="false"><use href="#g-pad-' + def.dir + '"></use></svg><span class="sr-only">D-pad ' + def.dir + '</span></kbd>';
      case 'stick': {
        var glyph = def.press ? 'stick-press' : def.dir ? 'stick-' + def.dir : 'stick';
        var name = def.n || ((def.side === 'L' ? 'Left' : 'Right') + ' stick' + (def.press ? ' click' : def.dir ? ' ' + def.dir : ''));
        return '<kbd class="kc kc-stick"><svg aria-hidden="true" focusable="false"><use href="#g-' + glyph + '"></use></svg>' +
          '<span aria-hidden="true">' + esc(def.t || def.side) + '</span><span class="sr-only">' + esc(name) + '</span></kbd>';
      }
      case 'sys':
        return '<kbd class="kc kc-sys"><span aria-hidden="true">' + esc(def.t) + '</span>' + sr + '</kbd>';
      default:
        return '<kbd class="kc kc-txt">' + esc(def.t) + '</kbd>';
    }
  }

  // One "press": optional verb, then a single control. Returns {html, stick}.
  function parsePress(raw, prevStick) {
    var s = raw.trim(), verb = null, click = false, guard = 0;
    var matched = true;
    while (matched && guard++ < 4) {
      matched = false;
      for (var i = 0; i < VERBS.length; i++) {
        if (VERBS[i][0].test(s)) {
          s = s.replace(VERBS[i][0], '');
          if (VERBS[i][1] === '@click') click = true; else if (VERBS[i][1]) verb = VERBS[i][1];
          matched = true;
          break;
        }
      }
    }
    if (/\s+click$/i.test(s)) { click = true; s = s.replace(/\s+click$/i, ''); }
    if (/\s+twice$/i.test(s)) { verb = 'Double-tap'; s = s.replace(/\s+twice$/i, ''); }
    var low = s.toLowerCase().replace(/\s+/g, ' ').replace(/^(d-pad|dpad|d pad)\b/, 'dpad').trim();
    var vh = verb ? '<span class="kverb">' + esc(verb) + '</span>' : '';
    var m, def = null, stick = null;

    if (KEYS[low]) {
      def = Object.assign({}, KEYS[low]);
      if (def.k === 'tr' && verb === 'Half-press') def.half = true;
    } else if ((m = /^(left|right) stick(?: (up|down|left|right|forward|back|backward|backwards))?$/.exec(low))) {
      def = { k: 'stick', side: m[1] === 'left' ? 'L' : 'R', dir: m[2] ? DIRS[m[2]] : null, press: click };
      stick = def.side;
    } else if ((m = /^dpad (up|down|left|right)$/.exec(low))) {
      def = { k: 'pad', dir: m[1] };
    } else if (DIRS[low] && prevStick) {
      def = { k: 'stick', side: prevStick, dir: DIRS[low] };   // "Left Stick back / forward"
      stick = prevStick;
    } else if (/^(up|down|left|right)$/.test(low)) {
      def = { k: 'pad', dir: low };
    } else if (/^(up|down|left|right)( (up|down|left|right))+$/.test(low)) {
      // A cheat-style sequence: "Down Down Up Right …"
      return {
        html: vh + '<span class="kseq">' + low.split(' ').map(function (d) { return keycap({ k: 'pad', dir: d }); }).join('') + '</span>',
        stick: null
      };
    }
    if (!def && / /.test(low)) {
      // A sequence of known presses: "Down Down Up Right Left Square", "R1 R2 L1".
      var words = low.split(' ');
      if (words.every(function (wd) { return KEYS[wd] || /^(up|down|left|right)$/.test(wd); })) {
        return {
          html: vh + '<span class="kseq">' + words.map(function (wd) {
            return KEYS[wd] ? keycap(Object.assign({}, KEYS[wd])) : keycap({ k: 'pad', dir: wd });
          }).join('') + '</span>',
          stick: null
        };
      }
    }
    if (def && def.k === 'stick' && click) def.press = true;
    return { html: vh + (def ? keycap(def) : (s ? keycap({ k: 'txt', t: s }) : '')), stick: stick };
  }

  // keys("Hold D-pad Down + Options, then hold Circle") → keycap glyphs.
  // Grammar: steps joined by "then"; alternatives by " / "; chords by "+";
  // each press may carry a verb (hold, tap, double-tap, half-press, click…);
  // "(…)" is kept as a note. Unknown tokens become plain text keycaps.
  function keys(input) {
    var text = String(input === null || input === undefined ? '' : input).trim();
    if (!text) return '';
    try {
      var notes = [];
      var body = text.replace(/\s*\(([^)]*)\)/g, function (_, n) { notes.push(n); return ''; }).trim();
      var steps = body.split(/\s*,?\s+then\s+/i);
      var htmlSteps = steps.map(function (step) {
        var prevStick = null;
        return step.split(/\s+\/\s+/).map(function (alt) {
          return alt.split(/\s*\+\s*/).map(function (press) {
            var r = parsePress(press, prevStick);
            prevStick = r.stick || prevStick;
            return r.html;
          }).filter(Boolean).join('<span class="kjoin" aria-hidden="true">+</span>');
        }).join('<span class="kjoin kor" aria-hidden="true">or</span>');
      });
      return '<span class="keys"><span class="sr-only">' + esc(text) + '</span><span class="keys-v" aria-hidden="true">' +
        htmlSteps.join('<span class="kjoin kthen">then</span>') +
        notes.map(function (n) { return '<span class="knote">' + esc(n) + '</span>'; }).join('') +
        '</span></span>';
    } catch (err) {
      return '<span class="keys">' + keycap({ k: 'txt', t: text }) + '</span>';
    }
  }

  // binding(control) → glyphs for the reader's platform; falls back to the
  // other platform and says so.
  function binding(control) {
    var e = entityOf(control);
    if (!e) return '';
    var list = (e.sub && (e.sub.bindings || e.sub.inputs)) || [];
    if (!list.length) return '<span class="binding binding-none muted">No binding recorded</span>';
    var plat = profile().platform || 'ps5';
    var mine = list.filter(function (b) { return !b.platform || b.platform === plat; });
    var other = false;
    if (!mine.length) { mine = list; other = true; }
    return '<span class="binding">' + mine.map(function (b) {
      return keys(b.input) + (b.note ? '<span class="knote">' + esc(b.note) + '</span>' : '');
    }).join('<span class="kjoin kor">or</span>') +
      (other ? '<span class="knote">' + esc(label('platform', mine[0].platform)) + ' layout; yours is not recorded</span>' : '') + '</span>';
  }

  /* ================================================================
     5. Buttons, notes, empty states, heads
     ================================================================ */

  // btn(label, {act, href, kind:'primary'|'quiet'|'ghost', icon, data, pressed, title, srLabel})
  function btn(text, opts) {
    opts = opts || {};
    var kind = ['primary', 'quiet', 'ghost', 'you'].indexOf(opts.kind) >= 0 ? opts.kind : 'quiet';
    var inner = (opts.icon ? icon(opts.icon) : '') + '<span>' + esc(text) + '</span>';
    var common = {
      'class': 'btn btn-' + kind + (opts.cls ? ' ' + opts.cls : ''),
      'aria-label': opts.srLabel || null, title: opts.title || null
    };
    if (opts.href) {
      // opts.land: where the reader is once the page is drawn (contract, C6).
      return '<a' + attrs(Object.assign({ href: opts.href }, common)) + dataAttrs(Object.assign({ act: opts.act || null, land: opts.land || null }, opts.data || {})) + '>' + inner + '</a>';
    }
    return '<button type="button"' + attrs(Object.assign(common, {
      'aria-pressed': opts.pressed === undefined ? null : String(!!opts.pressed),
      disabled: !!opts.disabled
    })) + dataAttrs(Object.assign({ act: opts.act || null }, opts.data || {})) + '>' + inner + '</button>';
  }

  // note(kind, html): an aside. The body is trusted HTML from the caller.
  function note(kind, html) {
    var k = ['info', 'warn', 'method'].indexOf(kind) >= 0 ? kind : 'info';
    var ic = { info: 'info', warn: 'warn', method: 'method' }[k];
    var word = { info: 'Note', warn: 'Warning', method: 'How we know' }[k];
    return '<aside class="note" data-kind="' + k + '">' + icon(ic) + '<div class="note-body"><span class="sr-only">' + word + ': </span>' + (html || '') + '</div></aside>';
  }

  // empty(kind, message, {action}) kind: none (nothing here) · gap (known gap) · held (hidden by you)
  // typed(words) — the reader's own find or search words, printed back as
  // typed: escaped, never redacted, so a held name and a nonsense word read
  // the same (UX-114). The words already stand in the box and the tab title.
  // The span marks them for the leak hunt, which allows them there and
  // nowhere else. typed(fn) renders fn's output the same way (the box).
  // typed(words, line): the line escaped as any text, each \u0001 in it
  // standing for the words.
  function typed(words, line) {
    var V = window.VCA && VCA.vis;
    if (typeof words === 'function') return V && V.reveal ? V.reveal(words) : words();
    var w = String(words === null || words === undefined ? '' : words);
    var out = '<span class="typed">' + (V && V.reveal ? V.reveal(function () { return esc(w); }) : esc(w)) + '</span>';
    if (line === undefined) return out;
    return esc(String(line)).split('\u0001').join(out);
  }
  // A message that may hold the reader's words: a string is escaped; { html }
  // (built with esc and typed) is printed as it is.
  function textOf(m) { return m && typeof m === 'object' && typeof m.html === 'string' ? m.html : esc(m); }

  function empty(kind, message, opts) {
    var k = ['none', 'gap', 'held'].indexOf(kind) >= 0 ? kind : 'none';
    var ic = { none: 'empty', gap: 'gap', held: 'veil' }[k];
    var a = opts && opts.action;
    var action = '';
    if (typeof a === 'string') action = a;
    else if (a && a.label) action = btn(a.label, a);
    return '<div class="empty" data-kind="' + k + '">' + icon(ic) + '<div><p>' + textOf(message || 'Nothing here yet.') + '</p>' +
      (action ? '<div class="cluster">' + action + '</div>' : '') + '</div></div>';
  }

  // sectionHead(title, {kicker, href, linkLabel, count, id, level})
  var RELATED_NOTES = 8, RELATED_SLACK = 4;

  // "On this page" (contract P3): one button for each section of a page of
  // four or more, with its count. Read from the sections' own headings
  // (already escaped by sectionHead), so the row names nothing the page does
  // not print. The buttons' act ('ref-jump-n') scrolls to the nth heading.
  function jumpRow(body) {
    var re = /<h2 class="shead-title"[^>]*>([\s\S]*?)<\/h2>/g, m, items = [];
    while ((m = re.exec(String(body || '')))) {
      var parts = m[1].split('<span class="shead-count">');
      items.push('<button type="button" class="jump-b" data-act="ref-jump-n" data-n="' + items.length + '">' + parts[0] +
        (parts[1] ? ' <span class="jump-n">' + parts[1].replace('</span>', '') + '</span>' : '') + '</button>');
    }
    return items.length >= 4 ? '<nav class="jump" aria-label="On this page"><span class="plate">On this page</span><div class="jump-row">' + items.join('') + '</div></nav>' : '';
  }

  function sectionHead(title, opts) {
    opts = opts || {};
    var lvl = opts.level === 3 ? 'h3' : 'h2';
    var id = opts.id ? ' id="' + esc(opts.id) + '"' : '';
    var count = opts.count === null || opts.count === undefined || opts.count === '' ? '' : '<span class="shead-count">' + esc(fmtNum(opts.count)) + '</span>';
    var link = opts.href ? '<a class="shead-link" href="' + esc(opts.href) + '"' + (opts.land ? ' data-land="' + esc(opts.land) + '"' : '') + '>' + esc(opts.linkLabel || 'See all') + icon('chev') + '</a>' : '';
    return '<header class="shead">' + (opts.kicker ? '<p class="plate">' + esc(opts.kicker) + '</p>' : '') +
      '<div class="shead-row"><' + lvl + ' class="shead-title"' + id + '>' + esc(title) + count + '</' + lvl + '>' + link + '</div></header>';
  }

  // pageHead(title, {kicker, lede, crumbs:[{label, href}], meta}) — meta is trusted HTML
  function pageHead(title, opts) {
    opts = opts || {};
    var crumbs = (opts.crumbs || []).filter(Boolean);
    var nav = crumbs.length ? '<nav class="crumbs" aria-label="Breadcrumb"><ol>' + crumbs.map(function (c) {
      return '<li>' + (c.href ? '<a href="' + esc(c.href) + '">' + esc(c.label) + '</a>' : '<span>' + esc(c.label) + '</span>') + '</li>';
    }).join('') + '</ol></nav>' : '';
    return '<header class="phead">' + nav + (opts.kicker ? '<p class="plate">' + esc(opts.kicker) + '</p>' : '') +
      '<h1 class="phead-title' + (opts.quiet ? ' is-quiet' : '') + '">' + esc(title) + '</h1>' +
      (opts.lede ? '<p class="lede">' + esc(opts.lede) + '</p>' : '') +
      (opts.meta ? '<div class="phead-meta">' + opts.meta + '</div>' : '') + '</header>';
  }

  // figure(number, label, {href, accent, none}) — one of the day's figures.
  // With {none: "none documented yet"} a zero shows those words, not a bare 0.
  function figure(number, text, opts) {
    opts = opts || {};
    var zero = opts.none && (number === 0 || number === '0');
    var n = zero ? '<span class="fig-none">' + esc(opts.none) + '</span>' : esc(fmtNum(number));
    var inner = '<b class="fig-n' + (opts.accent && !zero ? ' is-you' : '') + (zero ? ' is-none' : '') + '">' + n + '</b><span class="fig-l">' + esc(text) + '</span>';
    return opts.href ? '<a class="fig" href="' + esc(opts.href) + '">' + inner + '</a>' : '<div class="fig">' + inner + '</div>';
  }
  // figures([{number, label, href, accent}]) — the row that holds them.
  function figures(list) {
    return '<div class="figs">' + (list || []).map(function (f) { return figure(f.number, f.label, f); }).join('') + '</div>';
  }

  /* ================================================================
     6. The veil: what is withheld, counted and named
     ================================================================ */

  // Why something is held, in plain words (round three, 2). profile.js names
  // the kind of each withheld thing (vis: `kind`, and `byKind` on a split):
  //   story  a story event ahead of the reader
  //   names  a name or timing from further on than the reader (D-043: the
  //          limit no longer holds one from their own chapter or before)
  //   ahead  from a later chapter than the reader looks ahead to
  //   floor  weaker evidence than the reader chose to see
  // and `unset` while the reader has not said where they are. Older reason
  // codes (spoiler, horizon, floor) are still read, and a code this table
  // does not know is still counted and said, never folded into "spoiler".
  var REASONS = {
    story: { one: 'story event you have not reached', many: 'story events you have not reached', short: 'a story event you have not reached' },
    names: { one: 'name or timing from further on than you are', many: 'names or timings from further on than you are', short: 'a name or timing from further on than you are' },
    ahead: { one: 'from a later chapter than you look ahead to', many: 'from later chapters than you look ahead to', short: 'from a later chapter than you look ahead to' },
    floor: { one: 'with weaker evidence than you chose to see', many: 'with weaker evidence than you chose to see', short: 'weaker evidence than you chose to see' },
    // unplaced: a name or timing graded 1 whose chapter is not recorded, so
    // the rule treats it as ahead (D-043). Said as what is known (round five);
    // read as soon as profile.js names this kind.
    unplaced: { one: 'name not yet placed in the story', many: 'names not yet placed in the story', short: 'a name not yet placed in the story' },
    spoiler: { one: 'spoiler from further on than you are', many: 'spoilers from further on than you are', short: 'story spoiler' }
  };
  REASONS.horizon = REASONS.ahead;
  var KIND_ORDER = ['story', 'names', 'unplaced', 'ahead', 'floor'];
  var REASON_ORDER = ['spoiler', 'horizon', 'floor'];
  var NOT_REASONS = { total: 1, items: 1, byKind: 1, unset: 1 };

  function reasonWords(code, n) {
    var r = REASONS[code];
    if (r) return n === 1 ? r.one : r.many;
    return 'held for another reason (' + humanize(code).toLowerCase() + ')';
  }
  // reasonShort(v): the one-item phrase, as in "Held back: story spoiler".
  // Takes a vis result (its kind, else its reason) or a code.
  function reasonShort(v) {
    var code = v && typeof v === 'object' ? (v.kind || v.reason) : v;
    var r = REASONS[code || 'spoiler'];
    return r ? r.short : humanize(code).toLowerCase();
  }
  // heldOne(v, items): the held object for a single withheld thing, from its
  // vis result (or a bare reason code).
  function heldOne(v, items) {
    var reason = v && typeof v === 'object' ? v.reason : v;
    var h = { total: 1, items: items || [] };
    h[reason || 'spoiler'] = 1;
    if (v && typeof v === 'object') {
      if (v.kind) { h.byKind = {}; h.byKind[v.kind] = 1; }
      if (v.unset !== undefined) h.unset = v.unset;
    }
    return h;
  }
  function noPositionSet(held) {
    if (held && typeof held.unset === 'boolean') return held.unset;
    var p = profile();
    return !!p && p.set === false && p.stage !== 'finished';
  }

  function heldReasons(held) {
    var parts = [];
    var by = held.byKind;
    var kinds = by ? KIND_ORDER.concat(Object.keys(by).filter(function (k) { return KIND_ORDER.indexOf(k) < 0; })) : [];
    var byTotal = 0;
    kinds.forEach(function (k) { if (typeof by[k] === 'number') byTotal += by[k]; });
    if (by && byTotal === held.total) {
      kinds.forEach(function (k) { if (by[k]) parts.push(by[k] + ' ' + reasonWords(k, by[k])); });
      return parts;
    }
    var codes = REASON_ORDER.concat(Object.keys(held).filter(function (k) { return REASON_ORDER.indexOf(k) < 0; }));
    codes.forEach(function (k) {
      if (NOT_REASONS[k]) return;
      var n = held[k];
      if (typeof n !== 'number' || !n) return;
      parts.push(n + ' ' + reasonWords(k, n));
    });
    return parts;
  }

  // veil(held, scope) → "N held back: …" with Peek. Empty string when nothing is held.
  // A reader who has not said where they are is offered that beside the peek:
  // most veils lift once the Almanac knows their place.
  // onePlaceSentence(fn): while fn draws (a page with many veils, such as a
  // guide), only the first veil carries the sentence about the reader not
  // having given their place; the link to say it stays on each.
  var placeOnce = null;
  function onePlaceSentence(fn) {
    var was = placeOnce;
    placeOnce = { said: false };
    try { return fn(); } finally { placeOnce = was; }
  }
  function veil(held, scope) {
    if (!held || !held.total) return '';
    var parts = heldReasons(held);
    var what = held.total === 1 ? '1 held back' : held.total + ' held back';
    var unset = noPositionSet(held);
    var say = unset && !(placeOnce && placeOnce.said);
    if (unset && placeOnce) placeOnce.said = true;
    var place = (unset ? '<a class="veil-link veil-place" href="' + esc(pageHref('start')) + '">Say where you are</a>' : '') +
      '<a class="veil-link" href="' + esc(pageHref('me')) + '">Change what I see</a>';
    return '<div class="veil" role="note">' +
      '<p class="veil-text">' + icon('veil') + '<span><b>' + esc(what) + '</b>' + (parts.length ? ': ' + esc(parts.join(', ')) : '') +
      (say ? esc('. You have not said where you are in the story, so the Almanac treats you as just starting it.') : '') + '</span></p>' +
      '<div class="veil-acts">' +
      '<button type="button" class="veil-btn" data-act="peek" data-scope="' + esc(scope || 'page') + '">' + icon('eye') + '<span>Peek for this visit</span></button>' +
      place + '</div></div>';
  }

  /* ================================================================
     7. Claims
     ================================================================ */

  var STATUS_RANK = { confirmed: 6, reported: 5, disputed: 4, anecdotal: 3, patched: 2, lead: 1, debunked: 0 };

  function supports(c) { return (c.sources || []).filter(function (s) { return s.stance === 'supports'; }); }
  function isRelayed(c) {
    var sup = supports(c);
    if (!sup.length) return false;
    // Relayed when no supporting source was read first-hand.
    return sup.every(function (s) {
      var a = s.access || (sourceOf(s.source) || {}).access;
      return a === 'relay' || a === 'snippet' || a === 'refused';
    }) && sup.some(function (s) { return (s.access || (sourceOf(s.source) || {}).access) === 'relay'; });
  }

  function bestSource(c) {
    var best = null;
    supports(c).forEach(function (s) {
      var src = sourceOf(s.source);
      if (src && (!best || src.tier < best.src.tier)) best = { src: src, access: s.access };
    });
    return best;
  }

  function patchLine(c) {
    var eff = (c.patchEffects || []).filter(function (p) { return p.effect !== 'survives' && p.effect !== 'introduces'; })[0] || (c.patchEffects || [])[0];
    if (!eff) return '<p class="claim-patch">' + icon('patch') + '<span>Changed by a game update. Which one is not yet recorded.</span></p>';
    var p = entityOf(eff.patch);
    var name = p ? visName(p) : 'an update';
    var when = p && p.sub && p.sub.releasedOn ? ', ' + timeTag(p.sub.releasedOn) : '';
    var verb = label('patch_effect_kind', eff.effect) || 'Changed by';
    return '<p class="claim-patch">' + icon('patch') + '<span>' + esc(verb) + ' ' +
      (p ? '<a href="' + esc(href('entity', p.key)) + '">' + esc(name) + '</a>' : esc(name)) + when +
      (eff.note ? '. ' + esc(eff.note) : '') + '</span></p>';
  }

  // What is true instead of a debunked claim: a related claim that
  // supersedes it, else the claim's own detail.
  function truthOf(c) {
    var rel = (c.related || []).filter(function (r) { return r.type === 'supersedes' && r.dir !== 'out'; })[0] ||
              (c.related || []).filter(function (r) { return r.type === 'supersedes'; })[0];
    var other = rel ? claimOf(rel.claim) : null;
    if (other && visClaim(other).open) return { html: '<a href="' + esc(href('claim', other.key)) + '">' + esc(other.text) + '</a>' };
    if (c.detail) return { html: esc(c.detail), usedDetail: true };
    return null;
  }

  function starBtn(c) {
    var on = !!call(T(), 'isStarred', c.key);
    return '<button type="button" class="star" data-act="star" data-claim="' + esc(c.key) + '" aria-pressed="' + on + '"' +
      ' aria-label="Save this note">' + icon(on ? 'star-on' : 'star') + '</button>';
  }

  function statusHead(c) {
    var s = normStatus(c.status);
    var relayed = isRelayed(c);
    switch (s) {
      case 'confirmed': return statusChip(s, { quiet: true });
      case 'reported':
        return statusChip(s, { quiet: true }) + (c.supportCount > 1 ? '<span class="s-extra">' + plural(c.supportCount, 'source') + '</span>' : '');
      case 'anecdotal':
        return statusChip(s) + '<span class="s-extra s-comm">' + icon('community') + (c.community ? 'Community report' : 'Single report') + (relayed ? ' · relayed' : '') + '</span>';
      default: return statusChip(s);
    }
  }

  function provenance(c, opts) {
    var parts = [];
    var best = bestSource(c);
    if (best) {
      var more = c.supportCount > 1 ? '<span class="prov-more">+' + (c.supportCount - 1) + '</span>' : '';
      parts.push('<span class="prov-src">' + sourceMark(best.src, { access: best.access }) + more + '</span>');
    } else if ((c.sources || []).length) {
      parts.push('<span class="prov-src">' + plural(c.sources.length, 'source') + ', none in support</span>');
    } else {
      parts.push('<span class="prov-src muted">No source recorded</span>');
    }
    if (isRelayed(c) && c.status !== 'anecdotal') parts.push('<span class="relay" title="Seen through a relay of the thread, not read first-hand">' + icon('relay') + 'Relayed</span>');
    if (!opts.compact && c.firstSeen) parts.push('<span><span class="prov-l">Seen</span> ' + timeTag(c.firstSeen) + '</span>');
    var fr = claimFresh(c);
    if (fr) parts.push(fr);
    else if (c.lastChecked) parts.push('<span><span class="prov-l">Checked</span> ' + timeTag(c.lastChecked) + '</span>');
    if (!opts.compact && (c.chapterFrom || c.chapterTo)) parts.push(chapterTag(c.chapterFrom, c.chapterTo));
    if (!opts.compact && claimGrade(c)) parts.push(spoilerTag(claimGrade(c)));
    if (c.platform) parts.push(platformTag(c.platform));
    if (c.version && !opts.compact) parts.push('<span class="prov-v">' + esc(c.version) + '</span>');
    parts.push('<a class="prov-ev" href="' + esc(href('claim', c.key)) + '">Evidence' + icon('chev') + '</a>');
    return '<div class="prov">' + parts.join('') + '</div>';
  }

  function entityChips(keys, exclude, scope) {
    var list = (keys || []).filter(function (k) { return k !== exclude; }).slice(0, 6);
    if (!list.length) return '';
    return '<div class="claim-ents">' + list.map(function (k) { return entityChip(k, { scope: scope }); }).join('') + '</div>';
  }

  // The claim veiled but its instruction safe: show the instruction alone and
  // a neutral line. The claim's text, detail, key and sources stay out of the
  // page (no link either: the address would name it). No Got it or Save
  // control either: both would have to carry the key.
  function actionCard(c, scope, opts) {
    opts = opts || {};
    return '<article class="claim claim--action" data-s="' + normStatus(c.status) + '">' +
      '<div class="claim-head"><span class="aflag">' + icon('noreturn') + 'Do this</span>' + statusChip(c.status, { quiet: true }) + '</div>' +
      '<p class="claim-text">' + esc(c.action) + '</p>' +
      '<p class="claim-held">' + icon('veil') + '<span>The reason is held back: story spoiler.</span>' +
      '<button type="button" class="veil-btn" data-act="peek" data-scope="' + esc(scope) + '">' + icon('eye') + '<span>Peek</span></button></p>' +
      '</article>';
  }

  // "Got it": drops the claim from Today (track.dismiss), handled by app.js.
  function gotItBtn(c) {
    return '<button type="button" class="gotit" data-act="dismiss" data-claim="' + esc(c.key) + '">' + icon('check') + '<span>Got it</span></button>';
  }

  function whyLine(c) {
    var w = call(S(), 'why', c);
    return w ? '<p class="claim-why">' + esc(w) + '</p>' : '';
  }

  function heldCard(c, v, scope) {
    return veil(heldOne(v, [c]), scope);
  }

  // claimCard(claim, {compact, showEntities, context, scope, dismissable, after})
  // context: an entity key the card is shown on (its chip is left out).
  // after(c): HTML the caller adds at the foot of the card, inside the
  // article, built with components (escaped by the caller). Called only for
  // a card the reader may see: never for a held card, an action-only card
  // or a dispute block.
  // The full (non-compact) card carries the one-line "why this status".
  // detailHtml(text): a note's detail as readers see it (reference pages,
  // round three). A newline starts a new paragraph. A line "Area —" opens
  // that area, and the lines after it that start "- " are its spots, one
  // each. Details written before that form put areas inline ("… Hamlet —
  // spot. Salton — spot."): with two or more such areas, each gets a line.
  var DETAIL_LINK_WORD = /^(of|the|and|de|del|la|el|&|on|at|in|du)$/;
  function detailAreaName(name) {
    var words = name.split(/\s+/);
    return !!name && name.length <= 40 && words.length <= 6 &&
      words.every(function (w) { return /^[A-Z0-9'’]/.test(w) || DETAIL_LINK_WORD.test(w); });
  }
  function detailAreasInline(t) {
    var parts = t.split(' — ');
    if (parts.length < 3) return null;
    var names = [], bodies = [];
    for (var i = 0; i < parts.length - 1; i++) {
      var m = /^([\s\S]*[.!?:;)])\s+([^.!?:;]+)$/.exec(parts[i]) || (i === 0 ? [null, '', parts[i]] : null);
      if (!m || !detailAreaName(m[2].trim())) return null;
      names.push(m[2].trim()); bodies.push(m[1].trim());
    }
    bodies.push(parts[parts.length - 1].trim());
    return { intro: bodies[0], areas: names.map(function (n, j) { return { name: n, body: bodies[j + 1], spots: [] }; }) };
  }
  function detailAreasLines(t) {
    var intro = [], areas = [], cur = null;
    t.split(/\n+/).forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      var spot = /^[-•]\s+(.+)$/.exec(line);
      var area = /^(.{1,40}?)\s+—\s*(.*)$/.exec(line);
      if (spot && cur) cur.spots.push(spot[1]);
      else if (area && detailAreaName(area[1])) areas.push(cur = { name: area[1], body: area[2], spots: [] });
      else if (cur) cur.spots.push(spot ? spot[1] : line);
      else intro.push(spot ? spot[1] : line);
    });
    return { introLines: intro, areas: areas };
  }
  function detailHtml(text) {
    var t = String(text || '').trim();
    if (!t) return '';
    var d = /\n/.test(t) ? detailAreasLines(t) : detailAreasInline(t);
    if (!d) return '<p class="claim-detail">' + esc(t) + '</p>';
    var lines = d.introLines || (d.intro ? [d.intro] : []);
    var out = lines.map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('');
    if (d.areas.length) {
      out += '<dl class="cd-areas">' + d.areas.map(function (a) {
        return '<div><dt>' + esc(a.name) + '</dt><dd>' + (a.body ? esc(a.body) : '') +
          (a.spots.length ? '<ul>' + a.spots.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</dd></div>';
      }).join('') + '</dl>';
    }
    return '<div class="claim-detail">' + out + '</div>';
  }

  function claimCard(claim, opts) {
    opts = opts || {};
    var c = claimOf(claim);
    if (!c) return '';
    var scope = opts.scope || sid('claim', c.key);
    var v = opts._open ? { open: true } : visClaim(c, { scope: scope });
    if (!v.open) {
      return v.action && c.action ? actionCard(c, scope, opts) : heldCard(c, v, scope);
    }
    var s = normStatus(c.status);
    if (s === 'disputed' && c.dispute && !opts.noDispute) {
      var d = call(S(), 'dispute', c.dispute);
      if (d) return disputeBlock(d, { highlight: c.key, compact: opts.compact, brief: opts.brief, summary: opts.disputeSummary });
    }
    var compact = !!opts.compact;
    // Open only because the reader peeked: say so, so it is not mistaken for
    // something the setting allows. The list's "Hide again" closes it.
    var peeked = call(V(), 'isPeeked', scope) && !visClaim(c).open && !visClaim(c).action;
    var body = '';
    if (s === 'debunked') {
      var truth = truthOf(c);
      body = '<p class="claim-false"><span class="claim-lbl">Myth</span><s class="claim-text">' + esc(c.text) + '</s></p>' +
        '<p class="claim-true"><span class="claim-lbl">In fact</span><span>' + (truth ? truth.html : 'This was checked and does not hold.') + '</span></p>';
      if (truth && truth.usedDetail) c = Object.assign({}, c, { detail: null });
    } else if (s === 'patched') {
      body = '<p class="claim-text"><s><a class="claim-link" href="' + esc(href('claim', c.key)) + '">' + esc(c.text) + '</a></s></p>' + patchLine(c);
    } else {
      body = '<p class="claim-text"><a class="claim-link" href="' + esc(href('claim', c.key)) + '">' + esc(c.text) + '</a></p>';
    }
    if (!compact && c.detail) body += detailHtml(c.detail);
    if (!compact && c.action && s !== 'debunked') body += '<p class="claim-action">' + icon('noreturn') + '<span><b>Do this:</b> ' + esc(c.action) + '</span></p>';
    if (opts.showEntities) body += entityChips(c.entities, opts.context, opts.scope);
    return '<article class="claim' + (compact ? ' claim--compact' : '') + '" data-s="' + s + '" data-kind="' + esc(c.kind || '') + '">' +
      '<div class="claim-head"><span class="claim-meta">' + (peeked ? peekedFlag() : '') + statusHead(c) + kindTag(c.kind) + impactPips(c.impact) + '</span>' +
      '<span class="claim-ctl">' + (peeked && !opts._open
        ? '<button type="button" class="veil-btn" data-act="peek" data-scope="' + esc(scope) + '">' + icon('veil') + '<span>Hide again</span></button>' : '') +
      (opts.dismissable ? gotItBtn(c) : '') + starBtn(c) + '</span></div>' +
      (compact ? '' : whyLine(c)) + body + provenance(c, { compact: compact }) +
      (typeof opts.after === 'function' ? String(opts.after(c) || '') : '') + '</article>';
  }

  function sortClaims(list, sort) {
    if (sort === 'none') return list;
    var a = list.slice();
    if (sort === 'recent') {
      a.sort(function (x, y) { return (y.lastChecked || '').localeCompare(x.lastChecked || '') || (y.impact - x.impact); });
    } else if (sort === 'status') {
      a.sort(function (x, y) { return (STATUS_RANK[y.status] - STATUS_RANK[x.status]) || (y.impact - x.impact); });
    } else {
      a.sort(function (x, y) {
        return (y.impact || 0) - (x.impact || 0) || (STATUS_RANK[y.status] - STATUS_RANK[x.status]) ||
          (y.lastChecked || '').localeCompare(x.lastChecked || '');
      });
    }
    return a;
  }

  // claimList(claims, {scope, sort:'impact'|'recent'|'status'|'none', limit, empty, compact, moreHref, moreLand, moreId, moreFrom, showEntities, context, after})
  // Applies the visibility rule, folds disputes into one block, gathers leads
  // under "Unverified leads", and always ends with the veil when anything is held.
  // A short list and the longer one it leads to (contract, C6):
  //   moreLand  on the short list, beside moreHref: the id the "N more notes"
  //             link lands its reader on (data-land).
  //   moreId    on the longer list: the id written on the first card the
  //             short list did not print. An id is made from a place
  //             (more-2, more-3-1), never from a key.
  //   moreFrom  which card that is: the number of cards the short list
  //             prints, or a function (claim) that is true for a note the
  //             short list did not print.
  function claimList(claims, opts) {
    opts = opts || {};
    var scope = opts.scope || 'list';
    var list = (claims || []).map(claimOf).filter(Boolean);
    var split = visSplit(list, { scope: scope });
    var shown = sortClaims(split.shown, opts.sort || 'impact');
    var seenDispute = {};
    var main = [], leads = [];
    shown.forEach(function (c) {
      if (c.status === 'disputed' && c.dispute) {
        if (seenDispute[c.dispute]) return;
        seenDispute[c.dispute] = true;
      }
      if (c.status === 'lead') leads.push(c); else main.push(c);
    });
    var limit = opts.limit > 0 ? opts.limit : Infinity;
    var cut = main.length > limit ? main.length - limit : 0;
    var cardOpts = { compact: opts.compact, showEntities: opts.showEntities, context: opts.context, scope: scope, dismissable: opts.dismissable, after: opts.after, disputeSummary: opts.disputeSummary };
    var cards = main.slice(0, limit).map(function (c) {
      var v = visClaim(c, { scope: scope });
      return v.open ? claimCard(c, Object.assign({ _open: true }, cardOpts)) : (c.action ? actionCard(c, scope, cardOpts) : '');
    });
    if (opts.moreId && /^[A-Za-z][\w-]*$/.test(opts.moreId) && opts.moreFrom) {
      var added = typeof opts.moreFrom === 'function' ? opts.moreFrom : function (c, i) { return i >= opts.moreFrom; };
      for (var mi = 0; mi < cards.length; mi++) {
        if (!cards[mi] || !added(main[mi], mi) || !/^<article\b/.test(cards[mi])) continue;
        cards[mi] = cards[mi].replace(/^<article\b/, '<article id="' + opts.moreId + '"');
        break;
      }
    }
    var html = cards.join('');
    if (cut && opts.foldRest) {
      // opts.foldRest (round five): the rest stay on the page, folded, for a
      // page whose lists have no page of their own to send "more" to.
      html += fold(cut === 1 ? 'One more note' : 'The other notes', main.slice(limit).map(function (c) {
        var v = visClaim(c, { scope: scope });
        return v.open ? claimCard(c, Object.assign({ _open: true }, cardOpts)) : (c.action ? actionCard(c, scope, cardOpts) : '');
      }).join(''), { count: cut });
    } else if (cut && typeof opts.more === 'function') {
      // opts.more (contract L5): the page's own control that asks for the rest,
      // given how many cards are left and how many there are of them all.
      html += opts.more(cut, main.length);
    } else if (cut) {
      html += '<p class="more">' + (opts.moreHref
        ? '<a href="' + esc(opts.moreHref) + '"' + (opts.moreLand ? ' data-land="' + esc(opts.moreLand) + '"' : '') + '>' + esc(plural(cut, 'more note')) + icon('chev') + '</a>'
        : esc(plural(cut, 'more note')) + ' not shown here') + '</p>';
    }
    if (leads.length) {
      html += '<details class="leads"><summary>' + statusMark('lead') + '<span><b>Unverified leads (' + leads.length + ').</b> Help check these</span>' + icon('chev', { cls: 'leads-chev' }) + '</summary>' +
        '<div class="leads-body">' + leads.map(function (c) { return claimCard(c, Object.assign({ _open: true }, cardOpts, { compact: true })); }).join('') + '</div></details>';
    }
    if (!html && !split.held.total) return empty('none', opts.empty || 'Nothing recorded here yet.');
    return '<div class="claims">' + html + veil(split.held, scope) + peekedLine(list, scope, 'note') + '</div>';
  }

  function sourceRowsFor(c) {
    var groups = { supports: [], contradicts: [], mentions: [] };
    (c.sources || []).forEach(function (s) { (groups[s.stance] || groups.mentions).push(s); });
    var out = '';
    ['supports', 'contradicts', 'mentions'].forEach(function (st) {
      if (!groups[st].length) return;
      out += '<h3 class="ev-h">' + esc(label('stance', st)) + ' <span class="shead-count">' + groups[st].length + '</span></h3>' +
        '<div class="srows">' + groups[st].map(function (s) { return sourceRow(s.source, { stance: s.stance, access: s.access, note: s.note }); }).join('') + '</div>';
    });
    return out;
  }

  // How a note relation reads from its far end. The schema's labels read from
  // the note that holds the relation; entity relations carry an inverse label
  // in the data, note relations do not yet.
  var REL_INVERSE = {
    'supersedes': 'Superseded by',
    'refines': 'Refined by',
    'duplicates': 'Duplicated by',
    'depends-on': 'Listed in',
    'works-around': 'Worked around by'
  };

  // claimFull(claim) — the body of #/c/<key>: statement, evidence, history,
  // patch effects, related notes. The view supplies the page head.
  function claimFull(claim, opts) {
    opts = opts || {};
    var c = claimOf(claim);
    if (!c) return empty('none', 'This note is not in the Almanac.');
    var scope = opts.scope || sid('claim', c.key);
    var v = visClaim(c, { scope: scope });
    if (!v.open) {
      return (v.action && c.action ? actionCard(c, scope) : heldCard(c, v, scope));
    }
    var s = normStatus(c.status);
    var out = '<div class="claim-full stack" data-s="' + s + '">';
    out += '<div class="claim-status">' + '<div class="cluster">' + statusChip(s) + kindTag(c.kind) + impactPips(c.impact) + spoilerTag(claimGrade(c)) +
      ((c.chapterFrom || c.chapterTo) ? chapterTag(c.chapterFrom, c.chapterTo) : chapterTag(null, null)) + platformTag(c.platform) +
      '<span class="claim-ctl">' + starBtn(c) + '</span></div>' + whyLine(c) + '</div>';
    if (s === 'debunked') {
      var t = truthOf(c);
      out += '<p class="claim-false claim-big"><span class="claim-lbl">Myth</span><s>' + esc(c.text) + '</s></p>' +
        '<p class="claim-true claim-big"><span class="claim-lbl">In fact</span><span>' + (t ? t.html : 'This was checked and does not hold.') + '</span></p>';
      if (c.detail && !(t && t.usedDetail)) out += detailHtml(c.detail);
    } else {
      out += '<p class="claim-big">' + (s === 'patched' ? '<s>' + esc(c.text) + '</s>' : esc(c.text)) + '</p>';
      if (s === 'patched') out += patchLine(c);
      if (c.detail) out += detailHtml(c.detail);
    }
    if (c.action) out += '<p class="claim-action">' + icon('noreturn') + '<span><b>Do this:</b> ' + esc(c.action) + '</span></p>';
    if (s === 'disputed' && c.dispute) {
      var d = call(S(), 'dispute', c.dispute);
      if (d) out += disputeBlock(d, { highlight: c.key, full: true });
    }
    var why = lookupNote('claim_status', s);
    if (why) out += note('method', '<b>' + esc(label('claim_status', s)) + '</b> means: ' + esc(why) + '. ' +
      '<a href="' + esc(pageHref('about/method')) + '">How statuses work</a>');
    if (isRelayed(c)) out += note('info', 'The community evidence for this note reached us through a relay (a tool summarising a thread we could not open). It is capped at <b>anecdotal</b> until someone reads a source first-hand.');
    var refusedN = (c.sources || []).filter(function (l) { return l.access === 'refused'; }).length;
    if (refusedN) out += note('info', esc(refusedN === 1 ? 'One source below is' : refusedN + ' sources below are') + ' marked <b>not read</b>: the site refuses automated readers, so the Almanac has not read the page. ' + (refusedN === 1 ? 'It is listed for the record and does not count' : 'They are listed for the record and do not count') + ' toward the status.');

    // opts.jump (contract P3): the note's own page gets the "On this page"
    // row here, under the sentence and above the first section. A string is
    // what the page prints after the note, so its sections are in the row too.
    var jumpAt = out.length;
    out += '<section class="ev">' + sectionHead('Evidence', { kicker: 'Sources', count: (c.sources || []).length, level: 2 }) +
      '<div class="cluster ev-meta">' +
      (c.firstSeen ? '<span><span class="prov-l">First seen</span> ' + timeTag(c.firstSeen, 'long') + '</span>' : '') +
      (c.lastChecked ? '<span><span class="prov-l">Last checked</span> ' + timeTag(c.lastChecked, 'long') + '</span>' : '') +
      claimFresh(c) + (c.version ? '<span><span class="prov-l">Game version</span> ' + esc(c.version) + '</span>' : '') + '</div>' +
      (sourceRowsFor(c) || empty('gap', 'No source is recorded for this note.')) + '</section>';

    if ((c.checks || []).length) {
      out += '<section>' + sectionHead('History', { kicker: 'Re-checks', count: c.checks.length }) + '<ol class="history">' +
        c.checks.slice().reverse().map(function (k) {
          var run = k.run ? call(S(), 'run', k.run) : null;
          return '<li class="hist">' + '<span class="hist-when">' + timeTag(k.on, 'long') + '</span>' +
            '<span class="hist-what">' + esc(label('check_outcome', k.outcome)) + (k.status ? ' · ' + statusChip(k.status, { quiet: true }) : '') + '</span>' +
            (k.note ? '<span class="hist-note">' + esc(k.note) + '</span>' : '') +
            // A reader sees the run by its date and kind, never its internal key.
            (run ? '<a class="hist-run" href="' + esc(href('run', run.key)) + '">' + esc('Research run of ' + date(run.endedOn || run.startedOn, 'long') +
              (run.kind ? ' (' + String(label('run_kind', run.kind) || run.kind).toLowerCase() + ')' : '')) + '</a>' : '') + '</li>';
        }).join('') + '</ol></section>';
    }

    if ((c.patchEffects || []).length) {
      out += '<section>' + sectionHead('Game updates', { kicker: 'Patches' }) + '<ul class="plain-list">' +
        c.patchEffects.map(function (pe) {
          var p = entityOf(pe.patch);
          return '<li>' + esc(label('patch_effect_kind', pe.effect)) + ' ' + (p ? entityChip(p, { scope: scope }) : esc(pe.patch)) +
            (p && p.sub && p.sub.releasedOn ? ' <span class="muted">' + timeTag(p.sub.releasedOn) + '</span>' : '') +
            (pe.note ? '<span class="hist-note">' + esc(pe.note) + '</span>' : '') + '</li>';
        }).join('') + '</ul></section>';
    }

    if ((c.entities || []).length) {
      out += '<section>' + sectionHead('About', { kicker: 'Entries' }) + '<div class="cluster">' +
        c.entities.map(function (k) { return entityChip(k, { scope: scope }); }).join('') + '</div></section>';
    }

    if ((c.related || []).length) {
      // Grouped by type and direction: a relation reads from the note that
      // holds it ("Depends on"), and the other way on the far note ("Listed in").
      var byType = {}, order = [];
      c.related.forEach(function (r) {
        var g = r.type + (r.dir === 'in' ? ':in' : '');
        if (!byType[g]) { byType[g] = []; order.push(g); }
        byType[g].push(r.claim);
      });
      order.sort(function (a, b) { return (a.slice(-3) === ':in') - (b.slice(-3) === ':in'); });
      out += '<section>' + sectionHead('Related notes', { kicker: 'Connections' }) + order.map(function (g) {
        var inward = g.slice(-3) === ':in', t = inward ? g.slice(0, -3) : g;
        return '<h3 class="ev-h">' + esc(inward ? (REL_INVERSE[t] || label('claim_relation_type', t)) : label('claim_relation_type', t)) + '</h3>' +
          // Contract L5: a note can stand in a relation with sixty others. A group
          // prints its first RELATED_NOTES; the rest wait in a fold on the page
          // (a group only a few over prints whole: a fold of two is no help).
          claimList(byType[g], { scope: sid('rel', c.key + ':' + g), compact: true, sort: 'none',
            limit: byType[g].length > RELATED_NOTES + RELATED_SLACK ? RELATED_NOTES : 0, foldRest: true });
      }).join('') + '</section>';
    }

    if ((c.tags || []).length) {
      out += '<p class="cluster tags">' + c.tags.map(function (t) {
        var tag = call(S(), 'tag', t);
        return '<a class="tag" href="' + esc(href('tag', t)) + '">#' + esc(tag ? tag.label : t) + '</a>';
      }).join('') + '</p>';
    }
    // The row counts every heading of the page, so the nth button is the nth.
    if (opts.jump) out = out.slice(0, jumpAt) + jumpRow(out + (typeof opts.jump === 'string' ? opts.jump : '')) + out.slice(jumpAt);
    return out + '</div>';
  }

  /* ================================================================
     8. Disputes
     ================================================================ */

  // disputeBlock(dispute, {full, highlight, compact, brief})
  // brief: for a list a reader scans. The question (a link to the whole
  // question), its status and how many positions; the positions themselves
  // are not printed. Held positions are still counted by the veil.
  // Positions sit side by side from 520px of container width and stack below.
  // Order is by first-seen date, never by tier, so the layout does not judge.
  function disputeBlock(dispute, opts) {
    opts = opts || {};
    var d = typeof dispute === 'string' ? call(S(), 'dispute', dispute) : dispute;
    if (!d) return '';
    var scope = sid('dispute', d.key);
    var claims = (d.claims || []).map(claimOf).filter(Boolean)
      .sort(function (a, b) { return (a.firstSeen || '9').localeCompare(b.firstSeen || '9') || a.key.localeCompare(b.key); });
    var resolved = !!d.resolvedOn;
    var held = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] };
    // Notes that share one pattern of voices (the same publishers for and
    // against, one status) are one position about many things: three or more
    // print as one block, its two sides side by side, with the things listed
    // once, each a link to its note. A held note never joins a group.
    var groups = groupPositions(claims, scope);
    var positions = groups.map(function (g, i) {
      var c = g.claims[0];
      var letter = positionLabel(i);
      var glyph = i % 2 === 0 ? 'm-pos-a' : 'm-pos-b';
      if (g.claims.length > 1) return groupedPosition(g, letter, glyph, opts);
      var v = visClaim(c, { scope: scope, ignoreFloor: true });
      if (!v.open) {
        held.total++; held[v.reason || 'spoiler'] = (held[v.reason || 'spoiler'] || 0) + 1; held.items.push(c);
        if (v.kind) { held.byKind = held.byKind || {}; held.byKind[v.kind] = (held.byKind[v.kind] || 0) + 1; }
        if (v.unset !== undefined) held.unset = v.unset;
        return '<section class="pos pos--held" aria-label="Position ' + letter + ', held back">' +
          '<p class="pos-lbl"><svg aria-hidden="true" focusable="false"><use href="#' + glyph + '"></use></svg>Position ' + letter + '</p>' +
          '<p class="pos-txt muted">Held back: ' + esc(reasonShort(v)) + '.</p></section>';
      }
      var srcs = supports(c).slice(0, opts.full ? 8 : 3).map(function (s) { return sourceMark(s.source, { access: s.access }); }).join('');
      var extra = supports(c).length > (opts.full ? 8 : 3) ? '<span class="prov-more">+' + (supports(c).length - (opts.full ? 8 : 3)) + '</span>' : '';
      return '<section class="pos' + (opts.highlight === c.key ? ' is-here' : '') + '" aria-label="Position ' + letter + '">' +
        '<p class="pos-lbl"><svg aria-hidden="true" focusable="false"><use href="#' + glyph + '"></use></svg>Position ' + letter +
        (c.status !== 'disputed' ? statusChip(c.status, { quiet: true }) : '') + '</p>' +
        '<p class="pos-txt"><a class="claim-link" href="' + esc(href('claim', c.key)) + '">' + esc(c.text) + '</a></p>' +
        (opts.full && c.detail ? detailHtml(c.detail) : '') +
        '<div class="pos-src">' + (srcs || '<span class="muted">No source in support</span>') + extra + '</div>' +
        (c.firstSeen ? '<p class="pos-date">since ' + timeTag(c.firstSeen) + '</p>' : '') + '</section>';
    });
    // Disputes carry no spoiler grade of their own; when every position is
    // held back, the question could name what they hide, so it is held too.
    var allHeld = claims.length > 0 && held.total === claims.length;
    var q = allHeld ? 'A question about a part of the story you have not reached' : (d.question || 'Sources disagree');
    // The dispute's address prints its key. It links only when a position is
    // open and the key spells no name held from this reader (the rule's own
    // test, as for a note's key); otherwise the question is plain text.
    var linked = !opts.full && !allHeld && !(V() && V().keySpellsHeld && V().keySpellsHeld({ key: d.key, entities: [] }));
    var head = '<div class="claim-head">' + statusChip(resolved ? 'confirmed' : 'disputed', { quiet: resolved }) +
      (resolved ? '<span class="s-extra">Resolved ' + timeTag(d.resolvedOn) + '</span>' : '<span class="s-extra">' + plural(groups.length, 'position') + '</span>') + '</div>';
    var brief = !!opts.brief && !opts.full;
    // summary (UX-059): the question, the count, what would settle it and the
    // way to its page, no position's text.
    // Only where the question links to its page (the key guard below): with
    // no way to the positions, they print here as before.
    var body = brief || (opts.summary && !opts.full && linked) ? '' : '<div class="dpos" data-n="' + groups.length + '">' + positions.join('') + '</div>';
    var settle = d.settleBy && !resolved && !allHeld && !brief ? '<div class="settle"><p class="plate">What would settle it</p><p>' + esc(d.settleBy) + '</p></div>' : '';
    var res = resolved && d.resolution && !allHeld && !brief ?'<div class="settle settle--done"><p class="plate">How it was settled</p><p>' + esc(d.resolution) + '</p></div>' : '';
    var foot = opts.full && !d.openedOn ? '' : '<div class="prov">' + (d.openedOn && !opts.full ? '<span><span class="prov-l">Open since</span> ' + timeTag(d.openedOn) + '</span>' : '') +
      (linked ? '<a class="prov-ev" href="' + esc(href('dispute', d.key)) + '">The whole question' + icon('chev') + '</a>' : '') + '</div>';
    return '<article class="dispute' + (resolved ? ' is-resolved' : '') + '" data-s="' + (resolved ? 'confirmed' : 'disputed') + '">' +
      head + '<h3 class="dq">' + (linked ? '<a href="' + esc(href('dispute', d.key)) + '">' + esc(q) + '</a>' : esc(q)) + '</h3>' +
      settle + body + (held.total ? veil(held, scope) : '') + res + foot + '</article>';
  }

  // Position labels: A to Z, then numbers, never both in one list.
  function positionLabel(i) { return i < 26 ? String.fromCharCode(65 + i) : String(i + 1); }

  // The voices of a note, for grouping: stance and publisher of each source
  // that takes a side (two pages of one publisher are one voice).
  function voicePattern(c) {
    var seen = {};
    (c.sources || []).forEach(function (s) {
      if (s.stance === 'mentions') return;
      var src = sourceOf(s.source);
      seen[s.stance + ':' + (src ? (src.publisherKey || src.key) : s.source)] = true;
    });
    return c.status + '|' + Object.keys(seen).sort().join('|');
  }
  function groupPositions(claims, scope) {
    var by = {}, order = [];
    claims.forEach(function (c) {
      var v = visClaim(c, { scope: scope, ignoreFloor: true });
      var k = v.open ? voicePattern(c) : 'held:' + c.key;
      if (!by[k]) { by[k] = { claims: [] }; order.push(k); }
      by[k].claims.push(c);
    });
    var out = [];
    order.forEach(function (k) {
      var g = by[k];
      if (g.claims.length >= 3) out.push(g);
      else g.claims.forEach(function (c) { out.push({ claims: [c] }); });
    });
    return out;
  }
  function groupedPosition(g, letter, glyph, opts) {
    var side = function (stance) {
      var marks = {}, list = [];
      g.claims.forEach(function (c) {
        (c.sources || []).forEach(function (s) {
          if (s.stance !== stance) return;
          var src = sourceOf(s.source); var vk = src ? (src.publisherKey || src.key) : s.source;
          if (!marks[vk]) { marks[vk] = 1; list.push(sourceMark(s.source, { access: s.access })); }
        });
      });
      return list.join('');
    };
    var things = g.claims.map(function (c) {
      var e = (c.entities || [])[0];
      var name = e ? entityChipText(e, c) : c.key;
      return '<li><a class="claim-link" href="' + esc(href('claim', c.key)) + '">' + name + '</a></li>';
    }).join('');
    var n = g.claims.length;
    return '<section class="pos pos--group" aria-label="Position ' + letter + ', ' + n + ' notes">' +
      '<p class="pos-lbl"><svg aria-hidden="true" focusable="false"><use href="#' + glyph + '"></use></svg>Position ' + letter + '</p>' +
      '<p class="muted pos-sub">' + esc(plural(n, 'note')) + ', each with the same sources on each side</p>' +
      '<div class="pos-sides"><div><p class="plate">For</p><div class="pos-src">' + (side('supports') || '<span class="muted">No source in support</span>') + '</div></div>' +
      '<div><p class="plate">Against</p><div class="pos-src">' + (side('contradicts') || '<span class="muted">None</span>') + '</div></div></div>' +
      '<p class="pos-txt"><span class="muted">For example: </span>' + esc(g.claims[0].text) + '</p>' +
      '<p class="muted">The same is said of each of these (' + esc(String(n)) + '):</p><ul class="pos-things">' + things + '</ul></section>';
  }
  // A note's first entry as link text: its name if the reader may see it.
  function entityChipText(key, c) {
    var e = entityOf(key);
    if (!e) return esc(c.key);
    return esc(visName(e));
  }

  /* ================================================================
     9. Entities
     ================================================================ */

  function typeLabel(type) { return label('entity_type', type); }

  // entityChip(entity or key) — inline link with a type glyph; respects vis.name.
  function entityChip(entity, opts) {
    var vo = opts && opts.scope ? { scope: opts.scope } : undefined;
    var e = entityOf(entity);
    if (!e) {
      if (typeof entity === 'string') return '<span class="echip echip--missing">' + icon('entry') + '<span>' + esc(humanize(entity.split(':').pop())) + '</span></span>';
      return '';
    }
    var open = visEntity(e, vo).open;
    // A veiled entry is never a link: its address would name it.
    if (!open) {
      return '<span class="echip echip--veiled" data-type="' + esc(e.type) + '">' + icon('veil') + '<span>' + esc(visName(e, vo)) + '</span></span>';
    }
    return '<a class="echip' + (e.isStub ? ' echip--stub' : '') + '" href="' + esc(href('entity', e.key)) + '" data-type="' + esc(e.type) + '">' +
      typeIcon(e.type) + '<span>' + esc(e.name) + '</span>' + monogramsOf(e) + '</a>';
  }

  // The notes on an entry that this reader may open. A card and a header
  // count these, not every note: "31 notes" over a page that opens none of
  // them is a promise the page does not keep. The veil counts the rest.
  function openNotes(e) {
    return (e.claims || []).map(claimOf).filter(function (c) { return c && visClaim(c).open; });
  }
  function claimCounts(e) {
    if (!(e.claims || []).length) return '';
    var n = openNotes(e).length;
    return n ? plural(n, 'note') : 'none open';
  }

  // entityCard(entity, {scope, meta}) — one row in a list of entries. meta:
  // the figure on the right in place of the count of notes (a list that is
  // sorted prints the figure it was sorted by).
  function entityCard(entity, opts) {
    var e = entityOf(entity);
    if (!e) return '';
    var v = visEntity(e, opts && opts.scope ? { scope: opts.scope } : undefined);
    if (!v.open) {
      // Stand-in name, type and reason only; a <span>, never a link.
      return '<span class="ecard is-veiled" data-type="' + esc(e.type) + '">' +
        '<span class="ecard-ico">' + icon('veil') + '</span>' +
        '<span class="ecard-body"><span class="ecard-kick">' + esc(typeLabel(e.type)) + '</span>' +
        '<span class="ecard-name">' + esc(visName(e, opts && opts.scope ? { scope: opts.scope } : undefined)) + '</span>' +
        '<span class="ecard-sum">Held back: ' + esc(reasonShort(v)) + '.</span></span></span>';
    }
    var sub = kindLabel(e) || null;
    var kick = typeLabel(e.type) + (sub ? ' · ' + sub : '') + (e.chapter ? ' · ' + (chapterShown(e.chapter) ? 'Ch ' + e.chapter : 'Later') : '');
    var summary = e.summary || '';
    return '<a class="ecard' + (e.isStub ? ' is-stub' : '') + '" href="' + esc(href('entity', e.key)) + '" data-type="' + esc(e.type) + '">' +
      '<span class="ecard-ico">' + typeIcon(e.type) + '</span>' +
      '<span class="ecard-body"><span class="ecard-kick">' + esc(kick) + '</span>' +
      '<span class="ecard-name">' + esc(e.name) + monogramsOf(e) +
      (e.sub && e.sub.isPointOfNoReturn ? '<span class="ponr-flag">' + icon('noreturn') + '<span class="sr-only">Point of no return</span></span>' : '') +
      (e.missable ? '<span class="miss-flag">Missable</span>' : '') + '</span>' +
      (summary ? '<span class="ecard-sum">' + esc(summary) + '</span>' : '') + '</span>' +
      '<span class="ecard-meta">' + esc(opts && opts.meta !== undefined && opts.meta !== null ? opts.meta : claimCounts(e)) + icon('chev') + '</span></a>';
  }

  // entityList(entities, {scope, empty, meta}) — meta(entity) gives a card's figure
  function entityList(entities, opts) {
    opts = opts || {};
    var scope = opts.scope || 'entities';
    var list = (entities || []).map(entityOf).filter(Boolean);
    var split = visSplit(list, { scope: scope });
    if (!split.shown.length && !split.held.total) return empty('none', opts.empty || 'No entries here yet.');
    var meta = typeof opts.meta === 'function' ? opts.meta : null;
    return '<div class="elist">' + split.shown.map(function (e) { return entityCard(e, { scope: scope, meta: meta ? meta(e) : undefined }); }).join('') + '</div>' + veil(split.held, scope) +
      peekedLine(list, scope, 'entry');
  }

  function statusSummary(e) {
    var counts = {};
    openNotes(e).forEach(function (c) { counts[c.status] = (counts[c.status] || 0) + 1; });
    var parts = STATUSES.filter(function (s) { return counts[s]; }).map(function (s) {
      return '<span class="ssum" data-s="' + s + '">' + statusMark(s) + '<b>' + counts[s] + '</b><span class="ssum-w">' + esc(label('claim_status', s).toLowerCase()) + '</span></span>';
    });
    return parts.length ? '<p class="ssums" aria-label="Notes by status">' + parts.join('') + '</p>' : '';
  }

  // entityHeader(entity) — the head of #/e/<type>/<slug>.
  function entityHeader(entity) {
    var e = entityOf(entity);
    if (!e) return pageHead('Not in the Almanac', { kicker: 'Entry' });
    var v = visEntity(e, { scope: sid('entity', e.key) });
    var sub = kindLabel(e) || null;
    var kick = v.open ? [typeLabel(e.type), sub, e.chapter ? (chapterShown(e.chapter) ? 'Chapter ' + e.chapter : 'Later') : null].filter(Boolean).join(' · ') : typeLabel(e.type);
    var out = '<header class="ehead" data-type="' + esc(e.type) + '">' +
      '<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="' + esc(pageHref('browse')) + '">Browse</a></li>' +
      '<li><a href="' + esc(href('type', e.type)) + '">' + esc(typeLabel(e.type)) + '</a></li></ol></nav>' +
      '<p class="plate">' + typeIcon(e.type) + esc(kick) + '</p>' +
      '<h1 class="phead-title">' + esc(v.open ? e.name : visName(e)) + (v.open ? monogramsOf(e) : '') + '</h1>';
    if (!v.open) {
      out += veil(heldOne(v, [e]), sid('entity', e.key));
      return out + '</header>';
    }
    out += entityFigure(e, { scope: sid('entity', e.key) });
    if (e.summary) out += '<p class="lede">' + esc(e.summary) + '</p>';
    var aka = VCA.vis.aliases(e);
    if (aka.length) out += '<p class="ehead-aka">Also called ' + aka.map(function (a) { return '<i>' + esc(a) + '</i>'; }).join(', ') + '</p>';
    var flags = '';
    if (e.sub && e.sub.isPointOfNoReturn) flags += '<span class="flag flag--you">' + icon('noreturn') + 'Point of no return</span>';
    if (e.missable) {
      var cut = e.missable.cutoff ? entityOf(e.missable.cutoff) : null;
      flags += '<span class="flag">' + icon('warn') + 'Missable' + (cut ? (e.missable.window === 'during' ? ' only during ' : e.missable.window === 'risk' ? ': can be lost during ' : ' before ') + esc(visName(cut)) : e.missable.cutoffChapter ? ' by the end of chapter ' + esc(e.missable.cutoffChapter) : '') +
        ' · ' + esc(label('miss_recovery', e.missable.recovery)) + '</span>';
    }
    if (e.isStub) flags += '<span class="flag">' + icon('gap') + 'Named in notes, not yet described</span>';
    if (v.peeked && !visEntity(e).open) flags += peekedFlag();
    if (flags) out += '<p class="cluster ehead-flags">' + flags + '</p>';
    out += peekedLine([e], sid('entity', e.key), 'entry');
    out += statusSummary(e);
    return out + '</header>';
  }

  // entityFigure(entity, {scope}) — the entry's first picture this reader may
  // see (D-078), with its credit; '' when it has none, or none is open. A
  // held picture leaves nothing: no <img>, no address, no alt, no box.
  // The credit links the page the picture came from (a link, not a fetch).
  // opts.image: the picture key to try first (the front page's chosen face);
  // opts.cls: a class on the figure; opts.lazy: below the fold.
  // The picture and its credit, as one figure or (for a tile too small for a
  // caption) apart: entityPicture gives the <img> alone, pictureCredit its
  // credit for a line elsewhere on the page. All three choose the same way.
  function openPicture(entity, opts) {
    var e = entityOf(entity);
    if (!e || !e.images || !e.images.length) return null;
    var vo = opts && opts.scope ? { scope: opts.scope } : undefined;
    var ims = e.images.slice();
    if (opts && opts.image) ims.sort(function (a, b) { return (b.key === opts.image) - (a.key === opts.image); });
    for (var i = 0; i < ims.length; i++) {
      var iv = VCA.vis.image(ims[i], vo);
      if (iv.open) return { im: ims[i], iv: iv };
    }
    return null;
  }
  function pictureImg(im, opts) {
    return '<img src="' + esc(im.file) + '" width="' + (im.width | 0) + '" height="' + (im.height | 0) +
      '" alt="' + esc(im.alt) + '" decoding="async"' + (opts && opts.lazy ? ' loading="lazy"' : '') + '>';
  }
  function pictureCredit(entity, opts) {
    var pk = openPicture(entity, opts);
    if (!pk) return '';
    var credit = esc(String(pk.im.credit));
    // The link opens only when pressed: no request until then (D-078).
    return pk.iv.linkOpen ? '<a href="' + esc(pk.im.sourcePage) + '" rel="noopener noreferrer nofollow">' + credit + '</a>' : credit;
  }
  function entityPicture(entity, opts) {
    var pk = openPicture(entity, opts);
    return pk ? pictureImg(pk.im, opts) : '';
  }
  function entityFigure(entity, opts) {
    var pk = openPicture(entity, opts);
    if (!pk) return '';
    // The header figure is above the fold: not lazy (editor's review).
    return '<figure class="efig' + (opts && opts.cls ? ' ' + esc(opts.cls) : '') + '">' + pictureImg(pk.im, opts) +
      '<figcaption class="efig-cap" data-file="' + esc(pk.im.file) + '">Image: ' + pictureCredit(entity, opts) + '</figcaption></figure>';
  }

  // Which lookup table names each coded field, per entity type. Every shared
  // component reads a code through this, so no page prints "assault-rifle" or
  // "hideout" (round three, 1). The first field listed is the type's own
  // "kind" for card and header kickers.
  var CODE_FIELDS = {
    mission: [['kind', 'mission_kind']],
    location: [['kind', 'location_kind']],
    activity: [['kind', 'activity_kind']],
    media: [['kind', 'media_kind']],
    weapon: [['weaponClass', 'weapon_class'], ['class', 'weapon_class']],
    vehicle: [['vehicleClass', 'vehicle_class'], ['class', 'vehicle_class']],
    item: [['category', 'item_category']],
    gear: [['category', 'gear_category']],
    trophy: [['grade', 'trophy_grade']],
    control: [['context', 'control_context']],
    character: [['role', 'character_role']]
  };
  function codeTable(type, field) {
    var list = CODE_FIELDS[type] || [];
    for (var i = 0; i < list.length; i++) if (list[i][0] === field) return list[i][1];
    return null;
  }
  // subLabel(entity, field): the lookup label for a coded field, or ''.
  function subLabel(e, field) {
    var v = e && e.sub ? e.sub[field] : null;
    if (v === null || v === undefined || v === '') return '';
    var t = codeTable(e.type, field);
    return t ? (label(t, v) || humanize(v)) : String(v);
  }
  // kindLabel(entity): the type's own kind (mission kind, weapon class, ...).
  function kindLabel(e) {
    var list = e ? CODE_FIELDS[e.type] || [] : [];
    for (var i = 0; i < list.length; i++) {
      var l = subLabel(e, list[i][0]);
      if (l) return l;
    }
    return '';
  }

  var SUB_FIELDS = {
    mission: [['storyOrder', 'Story order'], ['giver', 'Given by', 'entity']],
    setting: [['menuPath', 'Menu path', 'mono'], ['defaultValue', 'Default'], ['valueRange', 'Range']],
    weapon: [['weaponClass', 'Class'], ['class', 'Class'], ['acquisition', 'How to get it']],
    vehicle: [['vehicleClass', 'Class'], ['class', 'Class'], ['acquisition', 'How to get it']],
    location: [['region', 'Region', 'entity'], ['kind', 'Kind']],
    collectible: [['set', 'Set', 'entity'], ['whereText', 'Where'], ['location', 'Location', 'entity']],
    'collectible-set': [['totalCount', 'How many'], ['reward', 'Reward']],
    trophy: [['grade', 'Grade'], ['gamerscore', 'Gamerscore'], ['requirement', 'Requirement']],
    item: [['category', 'Category'], ['effect', 'Effect'], ['priceDollars', 'Price', 'money']],
    cheat: [['effect', 'Effect'], ['unlockRequirement', 'Unlocked by'], ['isTrophyBlocking', 'Blocks trophies', 'bool']],
    patch: [['releasedOn', 'Released', 'date']],
    control: [['context', 'Context'], ['action', 'Action']],
    character: [['role', 'Role']]
  };

  function subValue(e, f) {
    var v = e.sub ? e.sub[f[0]] : null;
    if (v === null || v === undefined || v === '') return null;
    if (!f[2] && codeTable(e.type, f[0])) return esc(subLabel(e, f[0]));
    switch (f[2]) {
      case 'entity': return entityChip(v);
      case 'mono': return '<span class="mono">' + esc(v) + '</span>';
      case 'money': return '$' + esc(fmtNum(v));
      case 'bool': return v ? 'Yes' : 'No';
      case 'date': return timeTag(v, 'long');
      default: return esc(fmtNum(v));
    }
  }

  // factTable(entity) — key facts as a ledger, each with the status of the
  // claim behind it. Settings also get their recommendations by audience.
  function factTable(entity) {
    var e = entityOf(entity);
    if (!e) return '';
    var rows = [];
    var seenLabels = {};
    (SUB_FIELDS[e.type] || []).forEach(function (f) {
      var v = subValue(e, f);
      if (v === null || seenLabels[f[1]]) return;
      seenLabels[f[1]] = true;
      rows.push('<div class="fact"><dt>' + esc(f[1]) + '</dt><dd>' + v + '</dd></div>');
    });
    if (e.type === 'control') {
      rows.push('<div class="fact"><dt>Input</dt><dd>' + binding(e) + '</dd></div>');
    }
    if (e.type === 'setting' && e.sub && (e.sub.options || []).length) {
      rows.push('<div class="fact"><dt>Options</dt><dd>' + e.sub.options.map(function (o) {
        return '<span class="opt' + (o === e.sub.defaultValue ? ' is-default' : '') + '">' + esc(o) + '</span>';
      }).join('') + '</dd></div>');
    }
    (e.facts || []).forEach(function (f) {
      var c = f.claim ? claimOf(f.claim) : null;
      var held = c && !visClaim(c, { scope: sid('fact', e.key) }).open;
      // A currency unit goes before the number ("$250,000"); any other unit
      // after it. A price of nothing reads "Free", not "$0".
      var value = held ? '<span class="muted">Held back (spoiler)</span>'
        : f.unit === '$' ? (Number(f.value) === 0 ? 'Free' : esc('$' + fmtNum(f.value)))
        : esc(fmtNum(f.value)) + (f.unit ? ' <span class="muted">' + esc(f.unit) + '</span>' : '');
      var mark = c && !held ? '<a class="fact-claim" href="' + esc(href('claim', c.key)) + '" title="' + esc(label('claim_status', c.status)) + '">' +
        statusMark(c.status) + '<span class="sr-only">' + esc(label('claim_status', c.status)) + '</span></a>' : '';
      rows.push('<div class="fact"><dt>' + esc(f.label) + '</dt><dd>' + value + mark + '</dd></div>');
    });
    var out = rows.length ? '<dl class="facts">' + rows.join('') + '</dl>' : '';
    if (e.type === 'setting' && e.sub && (e.sub.recommendations || []).length) {
      var lenses = profile().lenses || [];
      out += '<div class="recs"><p class="plate">Recommended</p><dl class="rec-list">' + e.sub.recommendations.map(function (r) {
        var mine = lenses.indexOf(r.audience) >= 0;
        var c = r.claim ? claimOf(r.claim) : null;
        var same = r.value === e.sub.defaultValue;
        return '<div class="rec' + (mine ? ' is-you' : '') + '"><dt>' + esc(label('audience', r.audience)) + (mine ? '<span class="sr-only"> (your lens)</span>' : '') + '</dt>' +
          '<dd><b>' + esc(same ? 'Keep default (' + r.value + ')' : r.value) + '</b>' +
          (c && visClaim(c, { scope: sid('fact', e.key) }).open ? ' <a class="fact-claim" href="' + esc(href('claim', c.key)) + '">' + statusMark(c.status) + '<span class="sr-only">' + esc(label('claim_status', c.status)) + '</span></a>' : '') +
          (r.why ? '<span class="rec-why">' + esc(r.why) + '</span>' : '') + '</dd></div>';
      }).join('') + '</dl></div>';
    }
    return out;
  }

  // levels(entity) — a tiered ladder rising from the lowest rung.
  function levels(entity) {
    var e = entityOf(entity);
    if (!e || !(e.levels || []).length) return '';
    return '<ol class="ladder">' + e.levels.map(function (l) {
      var thr = l.threshold === null || l.threshold === undefined || l.threshold === '' ? null : l.threshold;
      var gap = !l.effect && !l.name;
      return '<li class="rung' + (gap ? ' is-gap' : '') + '">' +
        '<span class="rung-thr">' + (thr === null ? '<span class="muted">' + esc(String(l.ordinal)) + '</span>' : esc(fmtNum(thr))) + '</span>' +
        '<span class="rung-node" aria-hidden="true"></span>' +
        '<span class="rung-body">' + (l.name ? '<b class="rung-name">' + esc(l.name) + '</b>' : '') +
        '<span class="rung-eff">' + esc(l.effect || (gap ? 'Not yet documented' : '')) + '</span></span></li>';
    }).join('') + '</ol>';
  }

  // relations(entity) — what it unlocks, requires, sits in, and so on.
  function relations(entity) {
    var e = entityOf(entity);
    if (!e) return '';
    var groups = [];
    var idx = {};
    function add(lbl, key) {
      if (!idx[lbl]) { idx[lbl] = { label: lbl, keys: [] }; groups.push(idx[lbl]); }
      if (idx[lbl].keys.indexOf(key) < 0) idx[lbl].keys.push(key);
    }
    if (!V()) return '';
    V().edges(e, 'out').forEach(function (r) { if (r.relation !== 'played-as') add(r.label, r.to); });
    V().edges(e, 'in').forEach(function (r) { add(r.label, r.from); });
    if (!groups.length) return '';
    return '<dl class="rels">' + groups.map(function (g) {
      return '<div class="rel"><dt>' + esc(humanize(g.label)) + '</dt><dd>' + g.keys.map(function (k) { return entityChip(k); }).join('') + '</dd></div>';
    }).join('') + '</dl>';
  }

  /* ================================================================
     10. Sources
     ================================================================ */

  var STANCE_ICON = { supports: 'check', contradicts: 'cross', mentions: 'dot' };

  // sourceRow(source, {stance, access, note}) — one source in a claim's evidence.
  function sourceRow(source, opts) {
    opts = opts || {};
    var src = sourceOf(source);
    if (!src) return '<div class="srow"><span class="muted">' + esc(typeof source === 'string' ? source : 'Unknown source') + ' (not in the source list)</span></div>';
    var vs = visSource(src);
    var open = vs.open;
    // Held for its address: no link to the original and no record link,
    // since both would spell the held name.
    var linkHeld = open && !!vs.linkHeld;
    var url = vs.address || linkHeld ? null : safeUrl(src.url);
    var access = opts.access || src.access;
    // Closed: the publisher stands in for the headline, which can give the story away.
    // Open but naming something ahead: publisher and kind stand in; the links
    // stay unless the address spells it too.
    var titleHeld = open && vs.redacted;
    var title = titleHeld ? heldTitle(src) : open ? (src.title || src.url || src.key) : publisherName(src);
    var meta = [open && !titleHeld ? sourceName(src) : null, titleHeld ? null : label('source_kind', src.kind), src.published ? timeTag(src.published) : null];
    var metaHtml = meta.map(function (m, i) { return m ? (i === 2 ? m : esc(m)) : null; }).filter(Boolean).join(' · ');
    return '<div class="srow"' + (opts.stance ? ' data-stance="' + esc(opts.stance) + '"' : '') + (open ? '' : ' data-veiled="true"') + '>' +
      '<div class="srow-main">' + tierStamp(src.tier) + '<div class="srow-txt">' +
      (url ? '<a class="srow-title" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(title) + icon('ext') + '<span class="sr-only"> (opens the original in a new tab)</span></a>'
           : '<span class="srow-title">' + esc(title) + '</span>') +
      (open ? '' : '<span class="srow-held">' + icon('veil') + (vs.address ? 'Address held back: it spells a name your spoiler settings hide, so there is no link' : 'Headline held back: story spoiler') + '</span>') +
      (metaHtml ? '<span class="srow-meta">' + metaHtml + '</span>' : '') + '</div></div>' +
      '<div class="srow-tags">' +
      (opts.stance ? '<span class="stance" data-stance="' + esc(opts.stance) + '">' + icon(STANCE_ICON[opts.stance] || 'dot') + esc(label('stance', opts.stance)) + '</span>' : '') +
      accessLabel(access) + (titleHeld ? titleHeldTag(linkHeld) : linkHeld ? linkHeldTag() : '') + metrics(src, access) +
      (vs.address || linkHeld ? '' : '<a class="srow-rec" href="' + esc(href('source', src.key)) + '">Source record</a>') + '</div>' +
      (opts.note && open ? '<p class="srow-note">' + esc(opts.note) + '</p>' : '') + '</div>';
  }

  function publisherName(src) {
    return src.publisher || (src.community && src.community.name) || label('source_kind', src.kind) || 'Source';
  }
  // An open source whose headline names something ahead of the reader
  // (vis.source(...).redacted): "Beebom · Guide", never a half-redacted headline.
  function heldTitle(src) {
    var kind = label('source_kind', src.kind);
    var pub = src.publisher || (src.community && src.community.name) || '';
    return pub && kind ? pub + ' · ' + kind : (pub || kind || 'Source');
  }
  function titleHeldText(linkHeld) { return linkHeld ? 'Title and link held: they name something ahead of you' : 'Title held: it names something ahead of you'; }
  var LINK_HELD_TEXT = 'Link held: its address names something ahead of you';
  function linkHeldTag() { return '<span class="acc-full" data-acc="held">' + icon('veil') + LINK_HELD_TEXT + '</span>'; }
  function titleHeldTag(linkHeld) { return '<span class="acc-full" data-acc="held">' + icon('veil') + titleHeldText(linkHeld) + '</span>'; }

  // Per-row access in plain words; first-hand reading needs no flag.
  function accessLabel(access) {
    if (access === 'relay') return '<span class="acc-full" data-acc="relay">' + icon('relay') + 'Relayed, not read first-hand</span>';
    if (access === 'snippet') return '<span class="acc-full" data-acc="snippet">Search snippet only</span>';
    if (access === 'read') return '<span class="acc-full" data-acc="read">' + icon('check') + 'Read in full</span>';
    if (access === 'refused') return '<span class="acc-full" data-acc="refused">Not read: this site refuses automated readers</span>';
    return '';
  }

  // Community metrics are approximate and often relayed: "about 2,900 upvotes, as relayed".
  function approx(n) {
    if (typeof n !== 'number' || !isFinite(n)) return null;
    if (n < 100) return String(Math.round(n));
    var mag = Math.pow(10, Math.floor(Math.log10(n)) - 1);
    return fmtNum(Math.round(n / mag) * mag);
  }
  function metrics(src, access) {
    var unit = src.community && /reddit/i.test(src.community.platform || '') ? 'upvotes' : 'points';
    var parts = [];
    if (approx(src.score)) parts.push('about ' + approx(src.score) + ' ' + unit);
    if (approx(src.comments)) parts.push('about ' + approx(src.comments) + ' comments');
    if (!parts.length) return '';
    return '<span class="metric">' + esc(parts.join(', ') + ((access || src.access) === 'relay' ? ', as relayed' : '')) + '</span>';
  }

  // A source's Author field: through the redactor, unless the visibility
  // rule says it is a reviewed byline (vis.byline, D-069).
  function authorText(src) {
    var b = VCA.vis && VCA.vis.byline ? VCA.vis.byline(src) : null;
    return b === null ? esc(src.author) : String(b).replace(/[&<>"']/g, function (c) { return ESC[c]; });
  }

  // sourceCard(source, {peeked}) — a source on the Sources page or its own
  // record. `peeked`: the reader chose to see it (render it inside vis.reveal).
  function sourceCard(source, opts) {
    var src = sourceOf(source);
    if (!src) return '';
    var vsc = opts && opts.peeked ? { open: true, reason: null } : visSource(src);
    var open = vsc.open;
    var linkHeld = open && !!vsc.linkHeld;
    var url = vsc.address || linkHeld ? null : safeUrl(src.url);
    var titleHeld = open && vsc.redacted;
    var title = titleHeld ? heldTitle(src) : open ? (src.title || url || src.key) : publisherName(src);
    var reach = metrics(src, src.access);
    var rows = [
      ['Tier', tierStamp(src.tier) + ' ' + esc(label('source_tier', src.tier))],
      ['Kind', esc(label('source_kind', src.kind))],
      src.author && open ? ['Author', authorText(src)] : null,
      src.published ? ['Published', timeTag(src.published, 'long')] : null,
      src.retrieved ? ['Retrieved', timeTag(src.retrieved, 'long')] : null,
      src.access ? ['Access', accessLabel(src.access)] : null,
      src.community && open ? ['Community', esc(label('community_platform', src.community.platform)) + (src.community.name ? ' · ' + esc(src.community.name) : '')] : null,
      reach ? ['Reach', reach] : null,
      src.copyOf ? ['Copy of', sourceMark(src.copyOf)] : null
    ].filter(Boolean);
    var n = (src.claims || []).length;
    return '<article class="scard" data-t="' + esc(src.tier) + '"' + (open ? '' : ' data-veiled="true"') + '>' +
      '<p class="plate">' + esc(open ? sourceName(src) : publisherName(src)) + '</p>' +
      '<h3 class="scard-title">' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(title) + icon('ext') + '<span class="sr-only"> (opens the original in a new tab)</span></a>' : esc(title)) + '</h3>' +
      (open ? (titleHeld ? '<p class="srow-held">' + icon('veil') + titleHeldText(linkHeld) + '</p>' : linkHeld ? '<p class="srow-held">' + icon('veil') + LINK_HELD_TEXT + '</p>' : '') : '<p class="srow-held">' + icon('veil') + (vsc.address ? 'Source held back: its address names a story spoiler' : 'Headline held back: story spoiler') + '</p>') +
      '<dl class="facts facts--tight">' + rows.map(function (r) { return '<div class="fact"><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>'; }).join('') + '</dl>' +
      (src.note && open ? '<p class="srow-note">' + esc(src.note) + '</p>' : '') +
      '<p class="scard-foot">' + (vsc.address || linkHeld ? '<span class="muted">' + esc(n ? plural(n, 'note rests', 'notes rest') + ' on it' : 'No note rests on it yet') + '</span>'
        : '<a href="' + esc(href('source', src.key)) + '">' + (n ? esc(plural(n, 'note rests', 'notes rest')) + ' on it' : 'No note rests on it yet') + icon('chev') + '</a>') + '</p></article>';
  }

  /* ================================================================
     11. Checklists and progress
     ================================================================ */

  // A checklist item's key can spell a held name ("…/save-before-checking-out"),
  // so the page carries a short token instead (spoiler-rule report, 6). The
  // token is a hash of the key, the same on every render and reload, so focus
  // can be put back; app.js turns it back into the key with itemFromToken.
  var tokenToItem = {};
  function itemToken(key) {
    var h = 5381;
    for (var i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
    var t = 'i' + h.toString(36);
    tokenToItem[t] = key;
    return t;
  }
  function itemFromToken(t) { return tokenToItem[t] || null; }

  function itemKeyOf(item, checklist) {
    var k = item.key || '';
    if (k.indexOf('/') >= 0 || !checklist) return k;
    return (typeof checklist === 'string' ? checklist : checklist.key) + '/' + k;
  }

  // Rows stay where they were while the reader is ticking. A tick changes the
  // row's look at once, but the list keeps sorting it by the state it had
  // before this visit to the page, so the next row never slides under the
  // thumb. app.js pins on every tick and clears the pins when the reader
  // leaves the page.
  var pins = Object.create(null);
  function pin(key, prev) { if (key && !(key in pins)) pins[key] = prev || 'open'; }
  function clearPins() { pins = Object.create(null); }
  function placeState(key) { return key in pins ? pins[key] : (call(T(), 'state', key) || 'open'); }

  // Where a cutoff mission's name is held back, say where it falls instead of
  // printing a stand-in ("Gone after A later mission" reads as nonsense).
  function cutoffPhrase(cut, scope) {
    var opts = scope ? { scope: scope } : undefined;
    if (visEntity(cut, opts).open) return visName(cut, opts);
    var o = call(S(), 'storyOrder', cut);
    return o ? 'story mission ' + o : 'a later story mission';
  }

  // The line under a peeked list: what is showing only because the reader
  // peeked, with a way to hide it again. Empty when nothing was peeked open.
  function peekedLine(items, scope, kind) {
    if (!scope || !call(V(), 'isPeeked', scope)) return '';
    var n = visSplit(items || [], {}).held.total;
    if (!n) return '';
    return '<div class="peeked" role="note"><p class="peeked-text">' + icon('eye') + '<span>' +
      esc(plural(n, kind || 'item') + ' shown because you peeked. ' + (n === 1 ? 'It is' : 'They are') + ' marked “Peeked”.') + '</span></p>' +
      '<button type="button" class="veil-btn" data-act="peek" data-scope="' + esc(scope) + '">' + icon('veil') + '<span>Hide again</span></button></div>';
  }
  function peekedFlag() { return '<span class="peeked-flag">' + icon('eye') + 'Peeked</span>'; }

  // A guide or checklist as the visibility rule sees it (round four, D-043):
  // graded like an entry, placed at the LAST chapter it covers, since its
  // names run to there. One with no end chapter is treated as ahead (the
  // rule's own default for a thing with no chapter). Every page that veils
  // a guide or a list goes through this, so they cannot disagree.
  function gradedGuide(x) {
    return { key: x.key, type: 'guide', spoiler: x.spoiler || 0, chapter: x.chapterTo || null, sub: {}, _of: x };
  }

  // visGuide(x, opts) — whether a guide or list as a whole may be shown
  // (round six, the spoiler-rule engineer's decision 4). The spoiler limit
  // reads its LAST chapter (gradedGuide: its names run to there). The horizon
  // reads a CHECKLIST's FIRST chapter: a list whose early rows are the
  // reader's own is not hidden whole because its last section is ahead; each
  // row holds itself (vis.item). A GUIDE keeps its last chapter for the
  // horizon too: its prose sections carry no grade of their own, so nothing
  // inside would hold a later chapter's paragraphs. One with no first
  // chapter has no horizon, as an entry with no chapter has none.
  function visGuide(x, opts) {
    opts = opts || {};
    if (!x || !x.items) return visEntity(gradedGuide(x), opts);
    var v = visEntity(gradedGuide(x), Object.assign({}, opts, { ignoreHorizon: true }));
    if (!v.open || v.peeked || opts.ignoreHorizon || !x.chapterFrom) return v;
    return visEntity({ key: x.key, type: 'guide', spoiler: x.spoiler || 0, chapter: x.chapterFrom, sub: {} }, opts);
  }
  // splitGuides(list, opts) → {shown, held}, as vis.split gives, for guides
  // and checklists through visGuide. `shown` holds the objects given.
  function splitGuides(list, opts) {
    var held = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [], byKind: { story: 0, names: 0, ahead: 0, floor: 0 } };
    var shown = [];
    (list || []).forEach(function (x) {
      if (!x) return;
      var v = visGuide(x, opts);
      if (v.open) { shown.push(x); return; }
      held.total++;
      held[v.reason || 'spoiler'] = (held[v.reason || 'spoiler'] || 0) + 1;
      if (v.kind) held.byKind[v.kind] = (held.byKind[v.kind] || 0) + 1;
      if (v.unset !== undefined) held.unset = v.unset;
      held.items.push(x);
    });
    return { shown: shown, held: held };
  }

  // A row a list keeps although it is probably not missable (D-043: the free
  // cars): the row's own flag says so, and only the flag. A note's wording
  // never decides it, so a row whose evidence turns (Pool Day, round five)
  // warns the moment its flag says missable. It reads as information, never
  // as a warning, and the counts of things closing leave it out.
  function unlikelyMissable(item) {
    return !!(item && item.cutoff && item.isMissable === false);
  }

  // checkItem(item, {checklist, next}) → one <li> of a <ul class="checks">.
  // The main box toggles done/open; once the cutoff has passed (or the reader
  // has answered), the row offers Done · Missed · Not sure.
  // Every control: data-act="tick" data-item="<itemToken(itemKey)>" data-state="<state it sets>".
  function checkItem(item, opts) {
    opts = opts || {};
    if (!item) return '';
    var key = itemKeyOf(item, opts.checklist);
    var state = call(T(), 'state', key) || 'open';
    var closed = !!call(T(), 'isClosed', item);
    var v = visItem(item, opts.scope ? { scope: opts.scope } : undefined);
    var ent = item.entity ? entityOf(item.entity) : null;
    var name;
    // A veiled row keeps its box (it can still be ticked) but not its words.
    if (!v.open) name = 'A hidden item · ' + reasonShort(v);
    else if (ent && !item.labelIsOwn) name = ent.name;
    else name = item.label || (ent ? ent.name : key);
    var claim = item.claim && v.open ? claimOf(item.claim) : null;
    var cut = item.cutoff ? entityOf(item.cutoff) : null;
    var isNext = !!(opts.next && item.cutoff && opts.next === item.cutoff);
    var meta = [];
    // A note opening "Probably not missable:" says what the calm tag says; the tag keeps it.
    var noteText = item.note && unlikelyMissable(item) ? item.note.replace(/^probably not missable\b[:;,.]?\s*/i, '') : item.note;
    if (noteText && noteText !== item.note) noteText = noteText.charAt(0).toUpperCase() + noteText.slice(1);
    // The class of a weapon or a vehicle: it is the word a reader types into
    // a list's find box ("pistol", "shotgun"), and the find reads only what a
    // row prints. Said only when the row and the entry itself are open.
    if (v.open && ent && (ent.type === 'weapon' || ent.type === 'vehicle' || ent.type === 'trophy') && visEntity(ent).open) {
      var kindOf = kindLabel(ent);
      if (kindOf) meta.push(esc(kindOf));
    }
    if (v.open && noteText) meta.push(esc(noteText));
    if (item.chapter) meta.push(chapterShown(item.chapter) ? 'Ch ' + esc(item.chapter) : 'Later');
    if (item.platform) meta.push(esc(item.platform === 'ps5' ? 'PS5 only' : 'Xbox only'));
    var tags = '';
    var calm = unlikelyMissable(item);
    if (calm && state === 'open') {
      tags += '<span class="due is-calm">' + icon('info') + (closed ? 'Probably done in the story already. Did you get it?' : 'Probably not missable') + '</span>';
    } else if (cut && state === 'open' && !closed) {
      // UX-039: a row had only inside its cutoff mission says so; the rest
      // close when the mission starts.
      tags += '<span class="due' + (isNext ? ' is-next' : '') + '">' + icon('noreturn') + (item.window === 'during' ? 'Only during ' : item.window === 'risk' ? 'Can be lost during ' : 'Gone once you start ') + esc(cutoffPhrase(cut, opts.scope)) + '</span>';
    }
    if (closed && state === 'open' && !calm) tags += '<span class="due is-closed">' + icon('warn') + 'Closed' + (cut ? ' at ' + esc(cutoffPhrase(cut, opts.scope)) : '') + '. What happened?</span>';
    if (state === 'missed') {
      var rec = ent && ent.missable && v.open ? label('miss_recovery', ent.missable.recovery) : null;
      tags += '<span class="tag-state" data-state="missed">' + icon('cross') + 'Missed' + (rec ? ' · ' + esc(rec) : '') + '</span>';
      if (v.open && ent && ent.missable && ent.missable.recoverHow) tags += '<span class="check-rec">' + esc(ent.missable.recoverHow) + '</span>';
    }
    if (state === 'unsure') tags += '<span class="tag-state" data-state="unsure">' + icon('unsure') + 'Not sure</span>';
    // UX-095: an answer given further on stays stored while its closing
    // mission is ahead again; the row reads open and says why, in one line.
    if (state === 'open' && !closed) {
      var kept = call(T(), 'stored', key);
      if (kept === 'missed' || kept === 'unsure') tags += '<span class="check-rec">' + esc('You marked this ' + (kept === 'missed' ? 'missed' : 'not sure') + ' when you were further on. It is open again here.') + '</span>';
    }

    // app.js toggles: pressing the state an item already has clears it, so each
    // control always names the state it stands for (stable for focus restore).
    var done = state === 'done';
    var box = '<button type="button" class="check-box" data-act="tick" data-item="' + esc(itemToken(key)) + '" data-state="done"' +
      ' aria-pressed="' + done + '" aria-label="' + esc('Done: ' + name) + '">' + icon('check') + '</button>';
    var tri = '';
    if (closed || state === 'missed' || state === 'unsure') {
      tri = '<div class="tri" role="group" aria-label="' + esc('What happened: ' + name) + '">' +
        [['done', 'Done'], ['missed', 'Missed'], ['unsure', 'Not sure']].map(function (o) {
          var on = state === o[0];
          return '<button type="button" class="tri-btn" data-act="tick" data-item="' + esc(itemToken(key)) + '" data-state="' + o[0] + '" aria-pressed="' + on + '">' + esc(o[1]) + '</button>';
        }).join('') + '</div>';
    }
    // The evidence mark links to its note only when that note is open: the
    // note's address can spell a held name. Held, it shows the status alone.
    var claimOpen = claim && visClaim(claim, opts.scope ? { scope: opts.scope } : undefined).open;
    var mark = !claim ? '' : claimOpen
      ? '<a class="check-claim" href="' + esc(href('claim', claim.key)) + '" title="' + esc(label('claim_status', claim.status)) + '">' + statusMark(claim.status) +
        '<span class="sr-only">Evidence: ' + esc(label('claim_status', claim.status)) + '</span></a>'
      : '<span class="check-claim" title="' + esc(label('claim_status', claim.status)) + '">' + statusMark(claim.status) +
        '<span class="sr-only">Evidence: ' + esc(label('claim_status', claim.status)) + ' (the note itself is held back)</span></span>';
    // A row that names an entry leads to it (a trophy row to what it needs).
    // A veiled row is never a link, nor a row whose own label is open while
    // the entry it points at is held (vis.item(...).link): the address would
    // name it.
    var labelHtml = ent && v.open && v.link !== false
      ? '<a class="check-link" href="' + esc(href('entity', ent.key)) + '">' + esc(name) + '</a>'
      : esc(name);
    var peekedOpen = v.peeked && !visItem(item).open;
    return '<li class="check" data-state="' + esc(state) + '"' + (closed ? ' data-closed="true"' : '') + (v.open ? '' : ' data-veiled="true"') + '>' + box +
      '<div class="check-body"><span class="check-label">' + labelHtml + (ent && v.open && v.link !== false ? monogramsOf(ent) : '') + (peekedOpen ? peekedFlag() : '') + '</span>' +
      (meta.length ? '<span class="check-meta">' + meta.join(' · ') + '</span>' : '') +
      (tags ? '<span class="check-tags">' + tags + '</span>' : '') + tri + '</div>' + mark + '</li>';
  }

  // checkList(items, {checklist, scope, next, foldDone}) — a whole list: applies
  // the visibility rule, folds finished items away, ends with the veil.
  function checkList(items, opts) {
    opts = opts || {};
    var scope = opts.scope || 'checklist:' + (opts.checklist && opts.checklist.key || 'list');
    var list = (items || []).filter(function (it) { return call(T(), 'forPlatform', it) !== false; });
    var split = visSplit(list, { scope: scope });
    var open = [], finished = [];
    split.shown.forEach(function (it) {
      var st = placeState(itemKeyOf(it, opts.checklist));
      (opts.foldDone !== false && st === 'done' ? finished : open).push(it);
    });
    var row = function (it) { return checkItem(it, { checklist: opts.checklist, next: opts.next, scope: scope }); };
    var html = open.length ? '<ul class="checks">' + open.map(row).join('') + '</ul>' : '';
    if (finished.length) {
      html += '<details class="done-fold"><summary>' + icon('chev', { cls: 'fold-chev' }) + 'Done (' + finished.length + ')</summary><ul class="checks">' + finished.map(row).join('') + '</ul></details>';
    }
    if (!html && !split.held.total) return empty('none', opts.empty || 'Nothing to track here.');
    return html + veil(split.held, scope) + peekedLine(list, scope, 'item');
  }

  // progress({done, total, missed}) — segmented bar (one per item up to 24)
  // with its text equivalent.
  function progress(p) {
    p = p || {};
    var total = Math.max(0, p.total | 0), done = Math.min(total, p.done | 0), missed = Math.min(total - done, p.missed | 0);
    var bar;
    if (total <= 24) {
      var segs = '';
      for (var i = 0; i < total; i++) segs += '<i' + (i < done ? ' class="on"' : i < done + missed ? ' class="miss"' : '') + '></i>';
      bar = '<span class="prog-segs" aria-hidden="true">' + segs + '</span>';
    } else {
      var pd = total ? (done / total * 100) : 0, pm = total ? (missed / total * 100) : 0;
      bar = '<span class="prog-bar" aria-hidden="true"><i class="on" style="width:' + pd.toFixed(2) + '%"></i><i class="miss" style="width:' + pm.toFixed(2) + '%"></i></span>';
    }
    return '<div class="prog">' + bar + '<p class="prog-num"><b>' + done + '</b> of ' + total + ' done' +
      (missed ? '<span class="prog-miss"> · ' + missed + ' missed</span>' : '') + '</p></div>';
  }

  /* ================================================================
     12. Point of no return
     ================================================================ */

  // ponrPanel(mission, {compact}) — what to do before the next cutoff.
  // Lists only confirmed or reported claims under "Do first", after the
  // standing first step: a manual save in a new slot.
  function ponrPanel(mission, opts) {
    opts = opts || {};
    var m = entityOf(mission);
    if (!m) return '';
    var name = cutoffPhrase(m);
    var isPonr = !!(m.sub && m.sub.isPointOfNoReturn);
    // opts.items: the tracked rows that close here, already de-duplicated by the view.
    var closing = opts.items || call(T(), 'closingAt', m.key) || [];
    // UX-045: a row marked unlikely to be missed is not counted as open, as
    // openAt (Track, the brief) leaves it out: one count everywhere.
    var open = closing.filter(function (it) { return (call(T(), 'state', it.key) || 'open') === 'open' && !unlikelyMissable(it); });
    // UX-039: rows had only inside the mission do not close when it starts.
    // "risk" rows (schema 10) are not closed by starting it either: they can be lost inside it.
    var openDuring = open.filter(function (it) { return it.window === 'during'; });
    var openRisk = open.filter(function (it) { return it.window === 'risk'; });
    var openBefore = open.filter(function (it) { return it.window !== 'during' && it.window !== 'risk'; });
    var duringOnly = !isPonr && closing.length > 0 && closing.every(function (it) { return it.window === 'during' || it.window === 'risk'; });
    var doFirst = [];
    if (!opts.compact) {
      var cands = (m.claims || []).map(claimOf).filter(function (c) {
        return c && (c.status === 'confirmed' || c.status === 'reported') && ['warning', 'tip', 'strategy'].indexOf(c.kind) >= 0;
      });
      visSplit(cands, { scope: sid('ponr', m.key) }).shown.slice(0, 3).forEach(function (c) {
        var v = visClaim(c, { scope: sid('ponr', m.key) });
        // An action-only claim gives its instruction, unlinked: the address would name it.
        var txt = v.open ? '<a href="' + esc(href('claim', c.key)) + '">' + esc(c.text) + '</a>' : (c.action ? esc(c.action) : '');
        if (txt) doFirst.push('<li><span>' + txt + ' ' + statusChip(c.status, { quiet: true }) + '</span></li>');
      });
    }
    var steps = '<li><span><b>Make a manual save in a new slot</b> before you start it.</span></li>';
    if (openBefore.length) steps += '<li><span><b>' + esc(plural(openBefore.length, 'tracked item')) + ' still open</b> that ' + (openBefore.length === 1 ? 'closes' : 'close') + ' when it starts.</span></li>';
    if (openDuring.length) steps += '<li><span><b>' + esc(plural(openDuring.length, 'tracked item')) + ' still open</b> that ' + 'can only be had during it.</span></li>';
    if (openRisk.length) steps += '<li><span><b>' + esc(plural(openRisk.length, 'tracked item')) + ' still open</b> that can be lost during it.</span></li>';
    steps += doFirst.join('');
    var named = visEntity(m).open;
    var acts = '<div class="cluster ponr-acts">' +
      (named ? btn('Open the checklist', { href: href('before', m.key), kind: 'ghost', icon: 'track' })
        : opts.moreHref ? btn('Open the checklist', { href: opts.moreHref, kind: 'ghost', icon: 'track' }) : '') +
      // A held-back mission's key stays out of the page: "closing" means "the next closing point".
      btn('I’m past it', { act: 'advance', data: named ? { mission: m.key } : { closing: 1 }, kind: 'you', icon: 'chev' }) + '</div>';
    var band = isPonr ? 'Point of no return' : 'Things close here';
    var title = duringOnly ? (named ? 'During “' + name + '”' : 'During ' + name) : named ? 'Before you start “' + name + '”' : 'Before you start ' + name;
    var compactLede = function () {
      var parts = [];
      if (openBefore.length) parts.push(plural(openBefore.length, 'tracked item') + ' still open ' + (openBefore.length === 1 ? 'closes' : 'close') + ' when it starts.');
      if (openDuring.length) parts.push((openBefore.length ? (openDuring.length === 1 ? '1 more' : openDuring.length + ' more') : plural(openDuring.length, 'tracked item') + ' still open') + ' can only be had during it.');
      if (openRisk.length) parts.push((parts.length ? (openRisk.length === 1 ? '1 more' : openRisk.length + ' more') : plural(openRisk.length, 'tracked item') + ' still open') + ' can be lost during it.');
      if (parts.length) return esc(parts.join(' '));
      return duringOnly ? 'Things close for good inside it.' : 'Things close for good when it starts.';
    };
    var fullLede = duringOnly ? 'What is listed here is had, or can be lost, inside this mission. There is no mission replay, so what you leave behind stays missed.'
      : 'Starting this mission closes things for good. There is no mission replay, so what you leave behind stays missed.';
    return '<section class="ponr' + (opts.compact ? ' ponr--compact' : '') + '" aria-label="' + esc(band + ': ' + name) + '">' +
      '<p class="ponr-band">' + icon('noreturn') + '<span>' + esc(band) + '</span><span class="ponr-chev" aria-hidden="true">›››</span></p>' +
      '<h2 class="ponr-title">' + esc(title) + '</h2>' +
      (opts.when ? '<p class="ponr-lede">' + esc(opts.when) + '</p>' : '') +
      (opts.compact ? '<p class="ponr-lede">' + compactLede() + '</p>'
                    : '<p class="ponr-lede">' + esc(fullLede) + '</p><ol class="todo">' + steps + '</ol>') +
      acts + '</section>';
  }

  /* ================================================================
     13. Facets, tabs, tables
     ================================================================ */

  // facets(groups, active)
  //  groups: [{ group, label, options: [{ value, label, count, status }], all }]
  //  active: { <group>: value }   (the view passes its handler's query)
  // Every chip: data-act="facet" data-group data-value, aria-pressed. app.js
  // writes the choice to the address; choosing the active value clears it.
  // Each row starts with an "All" chip (data-value="") that clears the group;
  // g.all names it ("All kinds"), or g.all === false leaves it out.
  function facets(groups, active) {
    active = active || {};
    var isOn = function (g, v) {
      var a = active[g];
      return Array.isArray(a) ? a.indexOf(v) >= 0 : a !== undefined && a !== null && a !== '' && String(a) === String(v);
    };
    var rows = (groups || []).map(function (g) {
      var a = active[g.group];
      var none = a === undefined || a === null || a === '' || (Array.isArray(a) && !a.length);
      var all = g.all === false ? '' : '<button type="button" class="facet facet--all" data-act="facet" data-group="' + esc(g.group) + '" data-value="" aria-pressed="' + none + '">' +
        '<span>' + esc(g.all || 'All') + '</span></button>';
      var opts = all + (g.options || []).map(function (o) {
        var on = isOn(g.group, o.value);
        var zero = o.count === 0 && !on;
        return '<button type="button" class="facet" data-act="facet" data-group="' + esc(g.group) + '" data-value="' + esc(o.value) + '" aria-pressed="' + on + '"' + (zero ? ' disabled' : '') + '>' +
          (o.status ? statusMark(o.status) : '') + '<span>' + esc(o.label) + '</span>' +
          (o.count === null || o.count === undefined ? '' : '<span class="facet-n">' + esc(fmtNum(o.count)) + '</span>') + '</button>';
      }).join('');
      return '<div class="facet-row" role="group" aria-label="' + esc(g.label || g.group) + '">' +
        (g.label ? '<span class="facet-lbl">' + esc(g.label) + '</span>' : '') + opts + '</div>';
    }).join('');
    return '<div class="facets">' + rows + '</div>';
  }

  // filterChips(groups, active) — the chips above a list (UX-054, contract
  // P1). Chips stood between the reader and the first row: two and a half
  // screens of them on a phone for the vehicles. More than ten (each row's
  // "All" counted, as the reader would count) wait in a fold that names what
  // it filters by, open while a filter is on, as a subject page's do. Ten or
  // fewer are a row or two and stay in the open. The number is the one that
  // keeps every list's first row within a screen and a half at 320 px; the
  // walk measures that.
  // A group marked `pinned` (a row shown only while it is on, such as the
  // subject) stands open above the others; the others fold by their own
  // count, or by opts.restChips, the count on the list without the pinned
  // rows, so they stand exactly as they do there (UX-073).
  var CHIPS_OVER = 10;
  function filterChips(groups, active, opts) {
    groups = groups || [];
    opts = opts || {};
    if (!groups.length) return '';
    var pinned = groups.filter(function (g) { return g.pinned; });
    var rest = groups.filter(function (g) { return !g.pinned; });
    var top = pinned.length ? facets(pinned, active) : '';
    if (!rest.length) return top;
    var chips = facets(rest, active);
    var n = typeof opts.restChips === 'number' ? opts.restChips
      : rest.reduce(function (sum, g) { return sum + (g.options || []).length + (g.all === false ? 0 : 1); }, 0);
    if (n <= CHIPS_OVER) return top + chips;
    var by = rest.map(function (g) { return String(g.label || g.group).toLowerCase(); });
    var said = by.length > 1 ? by.slice(0, -1).join(', ') + ' or ' + by[by.length - 1] : by[0];
    var on = Object.keys(active || {}).some(function (k) {
      var a = active[k];
      return !(a === undefined || a === null || a === '' || (Array.isArray(a) && !a.length)) && rest.some(function (g) { return g.group === k; });
    });
    return top + fold('Filter by ' + said, chips, { open: on });
  }

  // tabs(items, active) items: [{ key, label, href, count }]. Links when they
  // have an href (aria-current), otherwise buttons with data-act="tab" data-key.
  // tabs(items, active, {keep, over}) — with `keep` (keys) and more than `over` items, the others also sit
  // under one "More" fold that opens in place; on a narrow screen the fold stands in for them, on a wide
  // one the row is whole and the fold is not shown. The active tab always stays in the row.
  function tabs(items, active, opts) {
    opts = opts || {};
    var list = items || [];
    var one = function (t, cls) {
      var on = String(t.key) === String(active);
      var inner = '<span>' + esc(t.label) + '</span>' + (t.count === null || t.count === undefined ? '' : '<span class="tab-n">' + esc(fmtNum(t.count)) + '</span>');
      return '<li' + (cls ? ' class="' + cls + '"' : '') + '>' + (t.href
        ? '<a class="tab" href="' + esc(t.href) + '"' + (t.land ? ' data-land="' + esc(t.land) + '"' : '') + (on ? ' aria-current="page"' : '') + '>' + inner + '</a>'
        : '<button type="button" class="tab" data-act="tab" data-key="' + esc(t.key) + '" aria-pressed="' + on + '">' + inner + '</button>') + '</li>';
    };
    var extra = opts.keep && list.length > (opts.over || 4) ? list.filter(function (t) {
      return opts.keep.indexOf(t.key) < 0 && String(t.key) !== String(active);
    }) : [];
    var fold = extra.length ? '<li class="tab-more"><details class="tabs-more"><summary class="tab"><span>More</span>' +
      '<span class="tab-n">' + esc(fmtNum(extra.length)) + '</span></summary><ul>' +
      extra.map(function (t) { return one(t); }).join('') + '</ul></details></li>' : '';
    return '<nav class="tabs" aria-label="Sections"><ul>' + list.map(function (t) {
      return one(t, extra.indexOf(t) >= 0 ? 'tab-extra' : '');
    }).join('') + fold + '</ul></nav>';
  }

  // table(columns, rows, {caption}) — reflows to stacked rows in narrow containers.
  //  columns: [{ key, label, num, html }]; html:true means the cell is trusted HTML
  //  (output of other ui functions), otherwise it is escaped.
  function table(columns, rows, opts) {
    opts = opts || {};
    var cols = columns || [];
    var head = '<thead><tr>' + cols.map(function (c) { return '<th scope="col"' + (c.num ? ' class="num"' : '') + '>' + esc(c.label) + '</th>'; }).join('') + '</tr></thead>';
    var body = '<tbody>' + (rows || []).map(function (r) {
      return '<tr>' + cols.map(function (c, i) {
        var v = r[c.key];
        var cell = c.html ? (v === null || v === undefined ? '' : String(v)) : esc(fmtNum(v));
        var tag = i === 0 ? 'th scope="row"' : 'td';
        // Stacked, a cell is a grid of its label and its value: a value made
        // of several pieces (a lead-in and its text, two lines) is wrapped
        // so that it stays one value, not one grid cell a piece.
        if (i > 0 && c.html && cell) cell = '<span class="tbl-v">' + cell + '</span>';
        return '<' + tag + ' data-label="' + esc(c.label) + '"' + (c.num ? ' class="num"' : '') + '>' + cell + '</' + (i === 0 ? 'th' : 'td') + '>';
      }).join('') + '</tr>';
    }).join('') + '</tbody>';
    return '<div class="tbl"><table>' + (opts.caption ? '<caption>' + esc(opts.caption) + '</caption>' : '') + head + body + '</table></div>';
  }

  /* ================================================================
     14. Prose
     ================================================================ */

  function inlineProse(text) {
    var out = '';
    var re = /\[\[(entity|claim|guide):([^\]|]+)(?:\|([^\]]*))?\]\]|`([^`]+)`/g;
    var last = 0, m;
    while ((m = re.exec(text))) {
      out += esc(text.slice(last, m.index));
      if (m[4] !== undefined) {
        out += '<code>' + esc(m[4]) + '</code>';
      } else if (m[1] === 'guide') {
        out += guideLink(m[2].trim(), m[3]);
      } else if (m[1] === 'entity') {
        var e = entityOf(m[2].trim());
        out += e ? entityChip(e) : '<span class="echip echip--missing">' + esc(m[3] || humanize(m[2].split(':').pop())) + '</span>';
      } else {
        var c = claimOf(m[2].trim());
        if (!c) out += esc(m[3] || 'a note');
        else if (!visClaim(c, { scope: sid('claim', c.key) }).open) out += '<span class="clink is-veiled">' + icon('veil') + 'a note held back</span>';
        else out += '<a class="clink" href="' + esc(href('claim', c.key)) + '">' + statusMark(c.status) + '<span class="sr-only">' + esc(label('claim_status', c.status)) + ': </span>' + esc(m[3] || c.text) + '</a>';
      }
      last = re.lastIndex;
    }
    return out + esc(text.slice(last));
  }

  // [[guide:<key>]] or [[guide:<key>|label]] in prose (round three, 3). A
  // guide is graded like an entry (spoiler grade, first chapter); a held one
  // is named only as "a guide held back" and is never a link, like a held
  // note. An unknown key prints its label, or nothing linkable.
  function guideLink(key, text) {
    var g = call(S(), 'guide', key);
    if (!g) return esc(text || 'another guide');
    var v = visGuide(g, { scope: sid('guide', g.key) });
    if (!v.open) return '<span class="clink is-veiled">' + icon('veil') + 'a guide held back</span>';
    return '<a class="glink" href="' + esc(href('guide', g.key)) + '">' + esc(text || g.title) + '</a>';
  }

  // prose(text) — paragraphs from blank lines, "- " bullet lists, single
  // newlines as line breaks, `code`, and [[entity:key]] / [[claim:key|label]] /
  // [[guide:key|label]] links.
  function prose(text) {
    if (text === null || text === undefined || text === '') return '';
    return '<div class="prose">' + String(text).replace(/\r\n?/g, '\n').split(/\n{2,}/).map(function (block) {
      var lines = block.split('\n');
      if (lines.every(function (l) { return /^\s*[-*]\s+/.test(l); })) {
        return '<ul>' + lines.map(function (l) { return '<li>' + inlineProse(l.replace(/^\s*[-*]\s+/, '')) + '</li>'; }).join('') + '</ul>';
      }
      return '<p>' + lines.map(inlineProse).join('<br>') + '</p>';
    }).join('') + '</div>';
  }

  /* ================================================================
     15. Controls and rows: choice, field, fold, guideRow, checklistRow
     ================================================================ */

  // choice(options, {act, value, label, data}) — segmented buttons that wrap.
  // options: [{ value, label, hint }]; the one equal to `value` is pressed.
  // Each button: data-act=<act> data-value=<value> plus any `data`.
  function choice(options, opts) {
    opts = opts || {};
    var cur = opts.value === undefined || opts.value === null ? null : String(opts.value);
    return '<div class="choice" role="group"' + (opts.label ? ' aria-label="' + esc(opts.label) + '"' : '') + '>' +
      (options || []).map(function (o) {
        var on = cur !== null && String(o.value) === cur;
        return '<button type="button" class="choice-btn"' + dataAttrs(Object.assign({ act: opts.act || null }, opts.data || {}, { value: o.value })) +
          ' aria-pressed="' + on + '"><span class="choice-l">' + esc(o.label) + '</span>' +
          (o.hint ? '<span class="choice-h">' + esc(o.hint) + '</span>' : '') + '</button>';
      }).join('') + '</div>';
  }

  var fieldSeq = 0;
  // field({label, hint, name, value, type:'text'|'select'|'textarea', options, change, input, rows, placeholder})
  // options: [{value, label}] or plain strings. change/input → data-change/data-input.
  function field(o) {
    o = o || {};
    var type = ['text', 'select', 'textarea', 'search', 'number'].indexOf(o.type) >= 0 ? o.type : 'text';
    // A named field keeps the same id across renders, so focus can be restored.
    var id = 'f-' + String(o.name || 'field').replace(/[^a-zA-Z0-9_-]/g, '-') + (o.name ? '' : '-' + (++fieldSeq));
    var hintId = o.hint ? id + '-hint' : null;
    var common = attrs({ id: id, name: o.name || null, 'aria-describedby': hintId, 'data-change': o.change || null, 'data-input': o.input || null, placeholder: o.placeholder || null,
      autocomplete: type === 'search' ? 'off' : null, enterkeyhint: type === 'search' ? 'search' : null });
    var ctl;
    if (type === 'select') {
      var cur = o.value === undefined || o.value === null ? '' : String(o.value);
      ctl = '<select class="field-ctl"' + common + '>' + (o.options || []).map(function (op) {
        var v = typeof op === 'object' ? op.value : op, l = typeof op === 'object' ? op.label : op;
        return '<option value="' + esc(v) + '"' + (String(v) === cur ? ' selected' : '') + '>' + esc(l) + '</option>';
      }).join('') + '</select>';
    } else if (type === 'textarea') {
      ctl = '<textarea class="field-ctl" rows="' + esc(o.rows || 4) + '"' + common + '>' + esc(o.value || '') + '</textarea>';
    } else {
      ctl = '<input class="field-ctl" type="' + type + '"' + common + attrs({ value: o.value === undefined || o.value === null ? '' : String(o.value) }) + '>';
    }
    return '<div class="field"><label class="field-lbl" for="' + id + '">' + esc(o.label || o.name || '') + '</label>' +
      (o.hint ? '<p class="field-hint" id="' + hintId + '">' + esc(o.hint) + '</p>' : '') + ctl + '</div>';
  }

  // fold(summary, html, {open, count}) — a disclosure for content the reader
  // MAY see (a Done pile, finished missions). Never for veiled text: the veil
  // keeps withheld content out of the page altogether. html is trusted.
  function fold(summary, html, opts) {
    opts = opts || {};
    var count = opts.count === null || opts.count === undefined ? '' : '<span class="fold-n">' + esc(fmtNum(opts.count)) + '</span>';
    return '<details class="fold"' + (opts.open ? ' open' : '') + '><summary>' + icon('chev', { cls: 'fold-chev' }) +
      '<span class="fold-sum">' + esc(summary) + '</span>' + count + '</summary><div class="fold-body">' + (html || '') + '</div></details>';
  }

  // guideRow(guide) — a guide in a list: the whole row is a link.
  function guideRow(guide) {
    var g = typeof guide === 'string' ? call(S(), 'guide', guide) : guide;
    if (!g) return '';
    var lenses = profile().lenses || [];
    var aud = (g.audiences || []).map(function (a) {
      var mine = lenses.indexOf(a) >= 0;
      return '<span class="aud' + (mine ? ' is-you' : '') + '">' + esc(label('audience', a)) + (mine ? '<span class="sr-only"> (your lens)</span>' : '') + '</span>';
    }).join('');
    var meta = [];
    if (g.chapterFrom || g.chapterTo) meta.push(chapterTag(g.chapterFrom, g.chapterTo));
    if (g.updatedOn) meta.push('<span>Updated ' + timeTag(g.updatedOn) + '</span>');
    return '<a class="lrow" href="' + esc(href('guide', g.key)) + '">' +
      '<span class="lrow-ico">' + icon('chapter') + '</span>' +
      '<span class="lrow-body"><span class="lrow-title">' + esc(g.title) + '</span>' +
      (g.summary ? '<span class="lrow-sum">' + esc(g.summary) + '</span>' : '') +
      (aud || meta.length ? '<span class="lrow-meta">' + aud + meta.join('') + '</span>' : '') + '</span>' +
      icon('chev', { cls: 'lrow-chev' }) + '</a>';
  }

  // checklistRow(checklist) — a checklist in a list, with the reader's progress.
  function checklistRow(checklist) {
    var cl = typeof checklist === 'string' ? call(S(), 'checklist', checklist) : checklist;
    if (!cl) return '';
    var p = call(T(), 'progress', cl) || { done: 0, total: (cl.items || []).length, missed: 0 };
    return '<a class="lrow" href="' + esc(href('checklist', cl.key)) + '">' +
      '<span class="lrow-ico">' + icon('track') + '</span>' +
      '<span class="lrow-body"><span class="lrow-title">' + esc(cl.title) + '</span>' +
      (cl.summary ? '<span class="lrow-sum">' + esc(cl.summary) + '</span>' : '') +
      progress(p) + '</span>' + icon('chev', { cls: 'lrow-chev' }) + '</a>';
  }

  /* ================================================================
     16. Public interface
     ================================================================ */

  VCA.ui = {
    esc: esc, typed: typed, href: href, icon: icon, date: date, time: timeTag,
    statusMark: statusMark, statusChip: statusChip,
    tierStamp: tierStamp, sourceMark: sourceMark, spoilerTag: spoilerTag,
    freshGauge: freshGauge, chapterTag: chapterTag, kindTag: kindTag,
    impact: impactPips, platformTag: platformTag, monogram: monogram,
    keys: keys, binding: binding,
    claimCard: claimCard, claimList: claimList, claimFull: claimFull,
    veil: veil, onePlaceSentence: onePlaceSentence, disputeBlock: disputeBlock,
    entityChip: entityChip, entityCard: entityCard, entityFigure: entityFigure, entityPicture: entityPicture, pictureCredit: pictureCredit, typeIcon: typeIcon, heldOne: heldOne, reasonShort: reasonShort, reasonWords: reasonWords, kindLabel: kindLabel, subLabel: subLabel, entityHeader: entityHeader, entityList: entityList,
    factTable: factTable, levels: levels, relations: relations,
    sourceRow: sourceRow, sourceCard: sourceCard,
    checkItem: checkItem, checkList: checkList, progress: progress,
    pin: pin, clearPins: clearPins, placeState: placeState, cutoffPhrase: cutoffPhrase, peekedLine: peekedLine, peekedFlag: peekedFlag,
    itemToken: itemToken, itemFromToken: itemFromToken, unlikelyMissable: unlikelyMissable, gradedGuide: gradedGuide, visGuide: visGuide, splitGuides: splitGuides,
    ponrPanel: ponrPanel, figure: figure, figures: figures,
    sectionHead: sectionHead, pageHead: pageHead,
    facets: facets, filterChips: filterChips, tabs: tabs, table: table, jumpRow: jumpRow,
    empty: empty, note: note, btn: btn, prose: prose,
    choice: choice, field: field, fold: fold, guideRow: guideRow, checklistRow: checklistRow,
    label: label, sid: sid
  };
})();
