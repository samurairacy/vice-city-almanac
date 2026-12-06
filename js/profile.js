/* Vice City Almanac · profile.js
 *
 * The reader's position in the game, and the three things that follow from
 * it: what may be shown (VCA.vis), how fresh a claim is (VCA.fresh) and what
 * has been ticked off (VCA.track).
 *
 * The visibility rule lives here and nowhere else. See blueprint §2 and
 * decision D-019.
 */
(function () {
  'use strict';

  var VCA = (window.VCA = window.VCA || {});
  var store = VCA.store;
  var STORAGE_KEY = 'vca-profile';
  var VERSION = 1;

  var STAGES = ['before', 'playing', 'finished'];
  var HORIZONS = ['chapter', 'next', 'all'];
  var FLOORS = ['reported', 'anecdotal', 'lead'];
  var PLATFORMS = ['ps5', 'xbox'];
  var THEMES = ['dark', 'light', 'system'];
  var LENSES = ['beginner', 'casual', 'optimiser', 'completionist', 'curious'];
  var TICKS = ['done', 'missed', 'unsure'];

  function defaults() {
    return {
      v: VERSION, set: false, stage: 'playing', chapter: 1, bookmark: null,
      ceiling: 1, horizon: 'next', floor: 'anecdotal', platform: 'ps5',
      lenses: [], theme: 'dark', ticks: {}, stars: [], dismissed: [],
      seenRun: null, lastVisit: null, thisVisit: null, lastExport: null
    };
  }

  /* ---------- dates ---------- */

  function today() {
    var d = new Date();
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }

  function daysBetween(fromIso, toIso) {
    if (!fromIso || !toIso) return null;
    var a = Date.parse(fromIso + 'T00:00:00Z'), b = Date.parse(toIso + 'T00:00:00Z');
    if (isNaN(a) || isNaN(b)) return null;
    return Math.round((b - a) / 86400000);
  }

  VCA.today = today;
  VCA.daysBetween = daysBetween;

  /* ---------- load, clean, save ---------- */

  // Whatever is in storage may be old, hand-edited or corrupt. Take each
  // field only if it is a value we understand; otherwise keep the default.
  function clean(raw) {
    var p = defaults();
    if (!raw || typeof raw !== 'object') return p;
    p.set = raw.set === true;
    if (STAGES.indexOf(raw.stage) >= 0) p.stage = raw.stage;
    if (raw.chapter >= 1 && raw.chapter <= 5) p.chapter = Math.floor(raw.chapter);
    if (typeof raw.bookmark === 'string') p.bookmark = raw.bookmark;
    if (raw.ceiling >= 0 && raw.ceiling <= 3) p.ceiling = Math.floor(raw.ceiling);
    if (HORIZONS.indexOf(raw.horizon) >= 0) p.horizon = raw.horizon;
    if (FLOORS.indexOf(raw.floor) >= 0) p.floor = raw.floor;
    if (PLATFORMS.indexOf(raw.platform) >= 0) p.platform = raw.platform;
    if (THEMES.indexOf(raw.theme) >= 0) p.theme = raw.theme;
    if (Array.isArray(raw.lenses)) p.lenses = raw.lenses.filter(function (l) { return LENSES.indexOf(l) >= 0; });
    if (raw.ticks && typeof raw.ticks === 'object') {
      Object.keys(raw.ticks).forEach(function (k) {
        if (TICKS.indexOf(raw.ticks[k]) >= 0) p.ticks[k] = raw.ticks[k];
      });
    }
    if (Array.isArray(raw.stars)) p.stars = raw.stars.filter(function (s) { return typeof s === 'string'; });
    if (Array.isArray(raw.dismissed)) p.dismissed = raw.dismissed.filter(function (s) { return typeof s === 'string'; });
    if (typeof raw.lastExport === 'string') p.lastExport = raw.lastExport;
    if (typeof raw.seenRun === 'string') p.seenRun = raw.seenRun;
    if (typeof raw.lastVisit === 'string') p.lastVisit = raw.lastVisit;
    if (typeof raw.thisVisit === 'string') p.thisVisit = raw.thisVisit;
    return p;
  }

  var persisted = true;

  function load() {
    try {
      var text = window.localStorage.getItem(STORAGE_KEY);
      return clean(text ? JSON.parse(text) : null);
    } catch (err) {
      return defaults();
    }
  }

  var state = load();
  var listeners = [];
  var undo = null;

  var stamp = 0; // changes whenever the profile does; derived caches key on it

  function save() {
    stamp++;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      persisted = true;
    } catch (err) {
      persisted = false; // private mode or a full quota: carry on in memory
    }
  }

  function notify(what) {
    listeners.slice().forEach(function (fn) {
      try { fn(state, what || {}); } catch (err) { if (window.console) console.error(err); }
    });
  }

  // Another tab changed the profile: follow it.
  window.addEventListener('storage', function (ev) {
    if (ev.key !== STORAGE_KEY) return;
    state = load();
    stamp++;
    notify({ external: true });
  });

  /* ---------- position ---------- */

  function missionOrder(key) {
    var m = key ? store.entity(key) : null;
    return m ? store.storyOrder(m) : null;
  }

  // Story order of the last main mission the reader has finished.
  // With a chapter but no bookmark, the reader stands at the chapter's start.
  function bookmarkOrder() {
    if (state.stage === 'before') return 0;
    if (state.stage === 'finished') return Infinity;
    var o = missionOrder(state.bookmark);
    if (o !== null) return o;
    var last = 0;
    store.missions().forEach(function (m) {
      if ((m.chapter || 1) < state.chapter && m.sub.storyOrder > last) last = m.sub.storyOrder;
    });
    return last;
  }

  function chapterNow() {
    if (state.stage === 'before') return 1;
    if (state.stage === 'finished') return 6; // past every chapter
    return state.chapter;
  }

  function nextMission() {
    var at = bookmarkOrder(), list = store.missions();
    for (var i = 0; i < list.length; i++) if (list[i].sub.storyOrder > at) return list[i];
    return null;
  }

  function nextCutoff() {
    var at = bookmarkOrder(), list = store.cutoffs();
    for (var i = 0; i < list.length; i++) if (list[i].sub.storyOrder > at) return list[i];
    return null;
  }

  function snapshot() {
    return { stage: state.stage, chapter: state.chapter, bookmark: state.bookmark, set: state.set };
  }

  function placeAfter(mission) {
    state.set = true;
    state.stage = 'playing';
    state.bookmark = mission ? mission.key : null;
    var next = nextMission();
    if (next) state.chapter = next.chapter || state.chapter;
    else if (mission) state.stage = 'finished';
  }

  function advance() {
    var m = nextMission();
    if (!m) return { mission: null, crossed: null, chapterChanged: false };
    undo = snapshot();
    var before = state.chapter;
    placeAfter(m);
    save();
    var closes = closingAt(m.key).length > 0 || !!m.sub.isPointOfNoReturn;
    notify({ position: true });
    return { mission: m.key, crossed: closes ? m.key : null, chapterChanged: state.chapter !== before || state.stage === 'finished' };
  }

  function undoAdvance() {
    if (!undo) return false;
    state.stage = undo.stage; state.chapter = undo.chapter; state.bookmark = undo.bookmark; state.set = undo.set;
    undo = null;
    save();
    notify({ position: true });
    return true;
  }

  // Put the reader just after a given mission (or at a chapter's start).
  function placeAt(opts) {
    undo = snapshot();
    if (opts.stage === 'before') {
      state.set = true; state.stage = 'before'; state.chapter = 1; state.bookmark = null;
    } else if (opts.stage === 'finished') {
      state.set = true; state.stage = 'finished'; state.chapter = 5; state.bookmark = null;
    } else if (opts.mission) {
      placeAfter(store.entity(opts.mission));
    } else if (opts.chapter) {
      state.set = true; state.stage = 'playing'; state.chapter = opts.chapter; state.bookmark = null;
    }
    save();
    notify({ position: true });
  }

  /* ---------- the visibility rule ---------- */

  var FLOOR_RANK = { confirmed: 4, reported: 3, anecdotal: 2, lead: 1 };
  var peeked = Object.create(null);

  function horizonLimit() {
    if (state.stage === 'finished' || state.horizon === 'all') return 99;
    var ch = chapterNow();
    return state.horizon === 'chapter' ? ch : ch + 1;
  }

  // Has the story gone past the point where this claim spoils anything?
  // Only on evidence: an editor said when it expires, or every story mission
  // the claim is about is already behind the reader. A chapter window alone
  // is not enough: an optional secret from chapter 2 is still a secret in
  // chapter 3 (decision D-026).
  function claimPassed(c) {
    if (state.stage === 'finished') return true;
    var at = bookmarkOrder();
    if (c.spoilsUntilMission) {
      var o = missionOrder(c.spoilsUntilMission);
      if (o !== null) return o <= at;
    }
    if (c.spoilsUntilChapter !== null && c.spoilsUntilChapter !== undefined) {
      return chapterNow() > c.spoilsUntilChapter;
    }
    var story = 0;
    for (var i = 0; i < c.entities.length; i++) {
      var e = store.entity(c.entities[i]);
      if (!e) continue;
      var so = store.storyOrder(e);
      if (so !== null) { if (so > at) return false; story++; }
      else if (e.spoiler > state.ceiling && !entityPassed(e)) return false;
    }
    return story > 0;
  }

  function entityPassed(e) {
    if (state.stage === 'finished') return true;
    var o = store.storyOrder(e);
    if (o !== null) return o <= bookmarkOrder();
    if (e.type === 'chapter') return chapterNow() > (e.sub.number || e.chapter || 99);
    return false;
  }

  // Names of story beats that are still ahead are spoilers in themselves,
  // whatever grade the entry was given: a later chapter's title, a later
  // chapter's mission names, a story trophy (critique F11). The one
  // exception is a point of no return in the reader's own chapter: the
  // reader has to be able to recognise it to act on the warning.
  var STORY_TYPES = { mission: 1, chapter: 1 };

  function effectiveSpoiler(e) {
    var g = e.spoiler || 0;
    if (state.stage === 'finished') return g;
    var ch = e.type === 'chapter' ? (e.sub.number || e.chapter) : e.chapter;
    if (STORY_TYPES[e.type] && ch && ch > chapterNow()) return Math.max(g, 2);
    if (e.type === 'mission' && e.sub.isPointOfNoReturn && ch === chapterNow()) return 0;
    return g;
  }

  // A claim is at least as spoilery as the things it names. Research agents
  // graded statements; a grade 0 mechanic that names a chapter 3 mission
  // still gives that mission away to a reader in chapter 1.
  //
  // A trophy never raises a claim's grade (decision D-041). A trophy is
  // graded for its own name and description, which the trophy list hides;
  // a practical note about how to earn it carries its own grade. The
  // trophy's name is still redacted in the note's text and its chip is
  // still veiled one by one, so nothing the reader may not see is printed.
  function claimGrade(c) {
    var g = c.spoiler || 0;
    if (state.stage === 'finished') return g;
    for (var i = 0; i < c.entities.length; i++) {
      var e = store.entity(c.entities[i]);
      if (!e || e.type === 'trophy' || entityPassed(e)) continue;
      var eg = effectiveSpoiler(e);
      if (eg > g) g = eg;
    }
    return g;
  }

  function visClaim(c, opts) {
    opts = opts || {};
    if (opts.peek || (opts.scope && peeked[opts.scope])) return { open: true, reason: null, action: false, peeked: true };
    var reason = null;
    if (claimGrade(c) > state.ceiling && !claimPassed(c)) {
      reason = 'spoiler';
    } else if (!opts.ignoreHorizon && claimGrade(c) > 0 && c.chapterFrom && c.chapterFrom > horizonLimit()) {
      reason = 'horizon';
    } else if (!opts.ignoreFloor && FLOOR_RANK[c.status] && FLOOR_RANK[c.status] < FLOOR_RANK[state.floor]) {
      reason = 'floor';
    }
    if (!reason) return { open: true, reason: null, action: false };
    // Instruction before reason: the action may be safe when the claim is not.
    var action = reason === 'spoiler' && !!c.action && (c.actionSpoiler || 0) <= state.ceiling &&
      (!FLOOR_RANK[c.status] || FLOOR_RANK[c.status] >= FLOOR_RANK[state.floor]);
    return { open: false, reason: reason, action: action };
  }

  function visEntity(e, opts) {
    opts = opts || {};
    if (opts.peek || (opts.scope && peeked[opts.scope])) return { open: true, reason: null, peeked: true };
    var g = effectiveSpoiler(e);
    if (g > state.ceiling && !entityPassed(e)) return { open: false, reason: 'spoiler' };
    if (!opts.ignoreHorizon && g > 0 && e.chapter && e.chapter > horizonLimit()) return { open: false, reason: 'horizon' };
    return { open: true, reason: null };
  }

  // A checklist row: its label can name a story beat, so it is graded too.
  function visItem(item, opts) {
    opts = opts || {};
    if (opts.peek || (opts.scope && peeked[opts.scope])) return { open: true, reason: null, peeked: true };
    var e = item.entity ? store.entity(item.entity) : null;
    if (e && !item.labelIsOwn) return visEntity(e, opts);
    if ((item.spoiler || 0) > state.ceiling && !(e && entityPassed(e)) && state.stage !== 'finished') return { open: false, reason: 'spoiler' };
    return { open: true, reason: null };
  }

  // A source's headline can give the story away ("How to get the best
  // ending"). It is shown when the source backs at least one claim the
  // reader may see; otherwise only the publisher is named.
  function visSource(s) {
    if (state.stage === 'finished') return { open: true, reason: null };
    for (var i = 0; i < s.claims.length; i++) {
      var c = store.claim(s.claims[i].claim);
      if (c && (claimGrade(c) <= state.ceiling || claimPassed(c))) return { open: true, reason: null };
    }
    return s.claims.length ? { open: false, reason: 'spoiler' } : { open: true, reason: null };
  }

  function isClaim(x) { return x && typeof x.text === 'string' && typeof x.status === 'string'; }

  function split(items, opts) {
    var shown = [], held = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] };
    (items || []).forEach(function (x) {
      if (!x) return;
      var v = isClaim(x) ? visClaim(x, opts) : (x.checklist && x.key ? visItem(x, opts) : visEntity(x, opts));
      if (v.open || v.action) { shown.push(x); return; }
      held.total++;
      held[v.reason]++;
      held.items.push(x);
    });
    return { shown: shown, held: held };
  }

  var STAND_INS = {
    mission: 'A later mission', character: 'A character you have not met', chapter: 'A later chapter',
    location: 'A place you have not reached', region: 'A region you have not reached',
    weapon: 'A weapon from later on', vehicle: 'A vehicle from later on', trophy: 'A hidden trophy',
    collectible: 'A collectible from later on', activity: 'An activity that opens later',
    faction: 'A group you have not met'
  };

  function visName(e, opts) {
    if (!e) return '';
    if (visEntity(e, opts).open) return e.name;
    return STAND_INS[e.type] || 'Something from later in the story';
  }

  /* ---------- redaction: names inside prose ---------- */

  // Veiling a claim or an entry is not enough: the name of a later mission
  // can sit inside the text of something the reader IS allowed to see (a
  // stat's summary, a source's headline, a guide's prose). Every string the
  // components print goes through redact(), which swaps the names of veiled
  // entries for neutral stand-ins. One choke point: ui.esc calls this.
  var INLINE_STAND_INS = {
    mission: 'a later mission', chapter: 'a later chapter', character: 'someone you have not met',
    location: 'a place you have not reached', region: 'a region you have not reached',
    weapon: 'a later weapon', vehicle: 'a later vehicle', trophy: 'a hidden trophy',
    collectible: 'a later collectible', activity: 'a later activity', faction: 'a group you have not met'
  };
  var REDACT_TYPES = {
    mission: 1, chapter: 1, character: 1, faction: 1, location: 1, region: 1, trophy: 1,
    collectible: 1, weapon: 1, vehicle: 1, activity: 1, media: 1, item: 1, gear: 1
  };
  var redactor = { stamp: -1, re: null, map: null, names: [] };
  var revealDepth = 0;

  function namesOf(e) {
    var out = [e.name];
    if (e.type === 'chapter') out.push(e.name.replace(/^Chapter\s+\d+\s*[:.\-–—]\s*/i, ''));
    return out.concat(e.aliases || []);
  }

  function buildRedactor() {
    var openNames = Object.create(null), veiled = Object.create(null);
    store.entities().forEach(function (e) {
      if (e.isStub) return;
      var isOpen = visEntity(e).open;
      // Concept names ("Cheats", "Switching") are ordinary words; only the
      // names of people, places, story beats and things are redacted in prose.
      if (!isOpen && !REDACT_TYPES[e.type]) return;
      namesOf(e).forEach(function (n) {
        n = (n || '').trim();
        if (n.length < 4) return;
        if (isOpen) openNames[n] = true;
        else if (!veiled[n]) veiled[n] = INLINE_STAND_INS[e.type] || 'something from later in the story';
      });
    });
    // A name shared with something the reader may see (a district and a
    // mission with the same name) cannot be told apart in prose: leave it.
    var names = Object.keys(veiled).filter(function (n) { return !openNames[n] && !/^Chapter\s+\d+$/i.test(n); });
    names.sort(function (a, b) { return b.length - a.length; });
    redactor.stamp = stamp;
    redactor.names = names;
    redactor.map = veiled;
    redactor.re = names.length
      ? new RegExp('(^|[^A-Za-z0-9])(' + names.map(function (n) { return n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ")(?:'s|’s|s)?(?![A-Za-z0-9])", 'g')
      : null;
  }

  function redact(text) {
    if (revealDepth > 0 || state.stage === 'finished' || typeof text !== 'string' || text.length < 4) return text;
    if (redactor.stamp !== stamp) buildRedactor();
    if (!redactor.re) return text;
    redactor.re.lastIndex = 0;
    if (!redactor.re.test(text)) return text;
    redactor.re.lastIndex = 0;
    return text.replace(redactor.re, function (_, lead, name) { return lead + redactor.map[name]; });
  }

  // Render something the reader has chosen to see (a peeked list, an opened
  // entry) without redaction. Rendering is synchronous, so a depth counter
  // is enough.
  function reveal(fn) {
    revealDepth++;
    try { return fn(); } finally { revealDepth--; }
  }

  function veiledNames() {
    if (state.stage === 'finished') return [];
    if (redactor.stamp !== stamp) buildRedactor();
    return redactor.names.slice();
  }

  /* ---------- freshness ---------- */

  var SHELF = {
    exploit: 10, bug: 10, strategy: 10,
    tip: 30, mechanic: 30, 'hidden-feature': 30, recommendation: 30, sentiment: 30
  };

  function fresh(c) {
    var checked = c.lastChecked || c.firstSeen || null;
    var days = daysBetween(checked, today());
    var shelf = SHELF[c.kind] || 90;
    var patch = store.latestPatch();
    var released = patch && patch.sub ? patch.sub.releasedOn : null;
    var settled = c.status === 'patched' || c.status === 'debunked';
    var volatile = !!SHELF[c.kind];
    var sincePatch = volatile && !settled && !!released && !!checked && checked < released;
    var level = 'fresh';
    if (days === null) level = 'stale';
    else if (sincePatch || days > shelf * 2) level = 'stale';
    else if (days > shelf) level = 'ageing';
    var text;
    if (days === null) text = 'Never checked';
    else if (sincePatch) text = 'Not re-checked since ' + patch.name;
    else if (days <= 0) text = 'Sources checked today';
    else if (days === 1) text = 'Sources checked yesterday';
    else text = 'Sources checked ' + days + ' days ago';
    return { level: level, days: days, shelf: shelf, sincePatch: sincePatch, label: text };
  }

  /* ---------- ticks and stars ---------- */

  // One identity per thing. A checklist row that points at an entry is
  // ticked under the entry's key, so the same thing ticked in two lists, or
  // ticked before any list covered it, stays ticked.
  function tickKey(key) {
    var item = store.checklistItem(key);
    return item ? item.tickKey : key;
  }

  function tickState(itemKey) { return state.ticks[tickKey(itemKey)] || state.ticks[itemKey] || 'open'; }

  var askedPersist = false;
  function askToPersist() {
    if (askedPersist) return;
    askedPersist = true;
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    } catch (err) { /* not available: nothing to do */ }
  }

  function setTick(itemKey, value) {
    askToPersist();
    var k = tickKey(itemKey);
    if (TICKS.indexOf(value) >= 0) state.ticks[k] = value;
    else { delete state.ticks[k]; delete state.ticks[itemKey]; }
    save();
    notify({ ticks: true });
  }

  function forPlatform(item) { return !item.platform || item.platform === state.platform; }

  function isClosed(item) {
    if (!item || !item.cutoff) return false;
    var o = missionOrder(item.cutoff);
    return o !== null && o <= bookmarkOrder();
  }

  function progress(checklist) {
    var p = { done: 0, missed: 0, unsure: 0, open: 0, total: 0, closed: 0 };
    (checklist ? checklist.items : []).forEach(function (item) {
      if (!forPlatform(item)) return;
      p.total++;
      var s = tickState(item.key);
      p[s]++;
      if (s === 'open' && isClosed(item)) p.closed++;
    });
    return p;
  }

  // Checklist items (across every list) that close when this mission starts.
  function closingAt(missionKey) {
    var out = [];
    store.checklists().forEach(function (cl) {
      cl.items.forEach(function (item) {
        if (item.cutoff === missionKey && forPlatform(item)) out.push(item);
      });
    });
    return out;
  }

  function star(claimKey, on) {
    var i = state.stars.indexOf(claimKey);
    var want = on === undefined ? i < 0 : !!on;
    if (want && i < 0) state.stars.push(claimKey);
    if (!want && i >= 0) state.stars.splice(i, 1);
    save();
    notify({ stars: true });
    return want;
  }

  /* ---------- what matters now ---------- */

  // "May be shown" and "worth showing now" are different questions. Today
  // asks the second: a claim about the reader's own chapter outranks one
  // with no chapter, and a claim whose window has closed is not news.
  function relevance(c) {
    var ch = chapterNow(), from = c.chapterFrom;
    // A window with no end is open-ended ("from Chapter 2 on"), not one chapter long.
    var to = (c.chapterTo === null || c.chapterTo === undefined) ? 99 : c.chapterTo;
    var score = c.impact * 10;
    if (from) {
      if (to < ch) return -1;                                          // its moment has passed
      if (from === ch || (to !== 99 && from <= ch)) score += 40;       // about this chapter
      else if (from < ch) score += 15;                                 // began earlier, still true
      else if (from === ch + 1) score += 10;                           // coming up
      else score -= 20;
    } else if (state.stage === 'before' || (ch === 1 && bookmarkOrder() < 6)) {
      if (c.audiences.indexOf('beginner') >= 0) score += 25;           // first hours
    }
    for (var i = 0; i < state.lenses.length; i++) {
      if (c.audiences.indexOf(state.lenses[i]) >= 0) { score += 15; break; }
    }
    if (c.kind === 'warning') score += 12;
    if (c.status === 'lead' || c.status === 'debunked') score -= 15;
    return score;
  }

  function rankNow(claims, opts) {
    opts = opts || {};
    var out = [];
    (claims || []).forEach(function (c) {
      if (!opts.keepDismissed && state.dismissed.indexOf(c.key) >= 0) return;
      var r = relevance(c);
      if (r < 0) return;
      out.push({ c: c, r: r });
    });
    out.sort(function (a, b) { return b.r - a.r || (a.c.key < b.c.key ? -1 : 1); });
    return out.map(function (x) { return x.c; });
  }

  function dismiss(claimKey, on) {
    var i = state.dismissed.indexOf(claimKey);
    var want = on === undefined ? true : !!on;
    if (want && i < 0) state.dismissed.push(claimKey);
    if (!want && i >= 0) state.dismissed.splice(i, 1);
    save();
    notify({ dismissed: true });
  }

  /* ---------- export and import ---------- */

  function exportText() {
    state.lastExport = today();
    save();
    var json = JSON.stringify(state);
    return 'vca' + VERSION + '.' + window.btoa(unescape(encodeURIComponent(json)));
  }

  function importText(text) {
    try {
      var s = String(text || '').trim();
      var m = /^vca(\d+)\.([A-Za-z0-9+/=]+)$/.exec(s);
      var json = m ? decodeURIComponent(escape(window.atob(m[2]))) : s;
      var raw = JSON.parse(json);
      if (!raw || typeof raw !== 'object') return { ok: false, error: 'That does not look like an Almanac profile.' };
      state = clean(raw);
      state.set = true;
      save();
      notify({ position: true, imported: true });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: 'That text could not be read. Paste the whole thing, starting with "vca".' };
    }
  }

  /* ---------- visit bookkeeping ---------- */

  (function recordVisit() {
    var t = today();
    if (state.thisVisit !== t) {
      state.lastVisit = state.thisVisit;
      state.thisVisit = t;
      save();
    }
  })();

  /* ---------- public interface ---------- */

  VCA.profile = {
    get: function () { return state; },
    set: function (patch) {
      var merged = {};
      Object.keys(state).forEach(function (k) { merged[k] = state[k]; });
      Object.keys(patch || {}).forEach(function (k) { merged[k] = patch[k]; });
      state = clean(merged);
      save();
      notify({ position: true });
      return state;
    },
    isSet: function () { return state.set; },
    isPersisted: function () { return persisted; },
    // Reset rewrites this app's one key. It never clears storage: the
    // address is shared with other projects on the same host.
    reset: function () { state = defaults(); state.thisVisit = today(); undo = null; save(); notify({ position: true, reset: true }); },
    exportText: exportText,
    importText: importText,
    onChange: function (fn) { listeners.push(fn); },
    bookmarkOrder: bookmarkOrder,
    chapterNow: chapterNow,
    nextMission: nextMission,
    nextCutoff: nextCutoff,
    advance: advance,
    undoAdvance: undoAdvance,
    canUndo: function () { return !!undo; },
    placeAt: placeAt,
    markRunSeen: function (key) { if (state.seenRun !== key) { state.seenRun = key; save(); } },
    options: { stages: STAGES, horizons: HORIZONS, floors: FLOORS, platforms: PLATFORMS, themes: THEMES, lenses: LENSES }
  };

  VCA.vis = {
    claim: visClaim,
    claimGrade: claimGrade,
    entity: visEntity,
    item: visItem,
    source: visSource,
    split: split,
    name: visName,
    redact: redact,
    reveal: reveal,
    veiledNames: veiledNames,
    peek: function (scope) { peeked[scope] = true; },
    unpeek: function (scope) { delete peeked[scope]; },
    isPeeked: function (scope) { return !!peeked[scope]; },
    horizonLimit: horizonLimit
  };

  VCA.rank = { now: rankNow, relevance: relevance };

  VCA.fresh = { of: fresh, shelf: function (kind) { return SHELF[kind] || 90; } };

  VCA.track = {
    state: tickState,
    set: setTick,
    progress: progress,
    isClosed: isClosed,
    forPlatform: forPlatform,
    closingAt: closingAt,
    star: star,
    dismiss: dismiss,
    isDismissed: function (claimKey) { return state.dismissed.indexOf(claimKey) >= 0; },
    dismissed: function () { return state.dismissed.slice(); },
    isStarred: function (claimKey) { return state.stars.indexOf(claimKey) >= 0; },
    starred: function () { return state.stars.slice(); }
  };
})();
