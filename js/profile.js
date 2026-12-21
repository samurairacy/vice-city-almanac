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
      lenses: [], theme: 'system', ticks: {}, stars: [], dismissed: [],
      seenRun: null, lastVisit: null, thisVisit: null, lastExport: null,
      replaced: null
    };
  }

  // UX-102: a mark that a reset or a restore writes into the stored profile,
  // different every time, so another tab can tell "this profile replaced the
  // one I was showing" from a tick, a star, a move or a limit made under the
  // same profile. Time and chance together: it never comes round again, as a
  // counter that a reset returns to 0 would. A profile stored before the mark
  // existed has none (null), which reads as unchanged until its first reset
  // or restore.
  function newMark() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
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
    carryKeys(p);
    settlePlace(p);
    if (typeof raw.lastExport === 'string') p.lastExport = raw.lastExport;
    if (typeof raw.seenRun === 'string') p.seenRun = raw.seenRun;
    if (typeof raw.lastVisit === 'string') p.lastVisit = raw.lastVisit;
    if (typeof raw.thisVisit === 'string') p.thisVisit = raw.thisVisit;
    if (typeof raw.replaced === 'string' && raw.replaced.length <= 40) p.replaced = raw.replaced;
    return p;
  }

  var hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  // UX-109: progress kept under a key that has since been renamed is carried
  // to the key the store resolves it to (data/redirects.json): a tick to the
  // entry's key (or a list row's tick key), a saved or dismissed note to the
  // note's key. Where the old and the new key both hold an answer, the one
  // under the current key stays (the stored shape carries no time); nothing
  // is listed twice. A key that resolves to nothing is kept as stored: it is
  // the reader's, and the entry may come back. This is a step of the
  // cleaning, held in memory: the stored text changes at the reader's next
  // write, never on load.
  function tickHome(k) {
    var item = store.checklistItem(k);
    if (item) return item.tickKey;
    var e = store.entity(k);
    return e ? e.key : k;
  }
  function claimHome(k) {
    var c = store.claim(k);
    return c ? c.key : k;
  }
  function carryList(list) {
    var own = Object.create(null), out = [], seen = Object.create(null);
    list.forEach(function (k) { if (claimHome(k) === k) own[k] = true; });
    list.forEach(function (k) {
      var to = claimHome(k);
      if (to !== k && own[to]) return; // the current key holds it, in its own place
      if (seen[to]) return;
      seen[to] = true;
      out.push(to);
    });
    return out;
  }
  function carryKeys(p) {
    var ticks = {}, moved = [];
    Object.keys(p.ticks).forEach(function (k) {
      var to = tickHome(k);
      if (to === k) ticks[k] = p.ticks[k];
      else moved.push([to, p.ticks[k]]);
    });
    if (moved.length) {
      moved.forEach(function (x) { if (!hasOwn(ticks, x[0])) ticks[x[0]] = x[1]; });
      p.ticks = ticks;
    }
    p.stars = carryList(p.stars);
    p.dismissed = carryList(p.dismissed);
  }

  // UX-111: a stored or restored place is always a pair that placeAt could
  // have written. A bookmark that is not a story mission (after redirects)
  // is dropped. Where the stored chapter and stage disagree with the place
  // placeAt({ mission }) gives for the bookmark, the earlier of the two
  // wins (when unsure, hold more): an earlier chapter keeps the chapter and
  // drops the bookmark, as placeAt({ chapter }) does; a later one takes the
  // bookmark's place. "Not started" is the earliest place: it keeps no
  // bookmark and stands in Chapter 1. "Finished" is the latest: with a
  // bookmark that is not the last story mission it takes the bookmark's
  // place; with no bookmark it is the finish placeAt writes only in Chapter
  // 5, so a finish stored in another chapter is that chapter's start. When a
  // stored finish comes out as a place in the story, the limits the finish
  // lifted are not kept: a limit of 3 becomes the default 1, "everything
  // ahead" becomes the default "the next chapter"; a lower limit or a
  // nearer horizon stands.
  function settlePlace(p) {
    var wasFinished = p.stage === 'finished';
    var m = p.bookmark !== null ? store.entity(p.bookmark) : null;
    if (m && store.storyOrder(m) === null) m = null;
    p.bookmark = m ? m.key : null;
    if (p.stage === 'before') {
      p.chapter = 1; p.bookmark = null;
    } else if (m) {
      var o = store.storyOrder(m), list = store.missions(), next = null;
      for (var i = 0; i < list.length; i++) if (list[i].sub.storyOrder > o) { next = list[i]; break; }
      var stage = next ? 'playing' : 'finished', chapter = next ? (next.chapter || p.chapter) : p.chapter;
      var rank = function (st, ch) { return st === 'finished' ? 6 : ch; };
      if (p.stage === stage && p.chapter === chapter) { /* a pair placeAt writes */ }
      else if (rank(p.stage, p.chapter) < rank(stage, chapter)) { p.stage = 'playing'; p.bookmark = null; }
      else { p.stage = stage; p.chapter = chapter; }
    } else if (p.stage === 'finished' && p.chapter !== 5) {
      p.stage = 'playing';
    }
    if (wasFinished && p.stage !== 'finished') {
      if (p.ceiling === 3) p.ceiling = defaults().ceiling;
      if (p.horizon === 'all') p.horizon = defaults().horizon;
    }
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

  // Another tab changed the profile: follow it. When that tab reset the
  // profile or restored one (UX-102: its mark changed), what this tab peeked
  // and the snapshot its last move could be undone to belong to the profile
  // that was replaced, and go with it before any page is drawn again; the
  // notice says so, so the pages drop their own lines about the last move
  // and the last restore. A tick, a star, a move or a limit in the other tab
  // keeps this tab's peeks.
  window.addEventListener('storage', function (ev) {
    if (ev.key !== STORAGE_KEY) return;
    var was = state.replaced;
    state = load();
    stamp++;
    if (state.replaced !== was) {
      peeked = Object.create(null);
      undo = null;
      notify({ external: true, replaced: true });
    } else notify({ external: true });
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
    return { stage: state.stage, chapter: state.chapter, bookmark: state.bookmark, set: state.set, ceiling: state.ceiling, horizon: state.horizon };
  }

  // Finishing the story lifts the spoiler limit to everything (overseer
  // ruling, matching what onboarding promises). The snapshot taken before
  // the move keeps the old limit and notes that this move lifted it, so
  // undoAdvance() can put it back.
  function liftForFinish() {
    state.ceiling = 3;
    state.horizon = 'all';
    if (undo) undo.lifted = true;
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
    if (state.stage === 'finished') liftForFinish();
    save();
    var closes = closingAt(m.key).length > 0 || !!m.sub.isPointOfNoReturn;
    notify({ position: true });
    return { mission: m.key, crossed: closes ? m.key : null, chapterChanged: state.chapter !== before || state.stage === 'finished' };
  }

  function undoAdvance() {
    if (!undo) return false;
    state.stage = undo.stage; state.chapter = undo.chapter; state.bookmark = undo.bookmark; state.set = undo.set;
    // UX-096: the limit goes back only where the move itself lifted it
    // (finishing) and it still stands where the move left it. A limit the
    // reader set after the move is theirs: an undo of the move never
    // changes it, so it can never show what they asked to have held. Each
    // of the two settings is judged on its own: a reader who changed one
    // after finishing does not keep the lift on the other.
    if (undo.lifted) {
      if (state.ceiling === 3) state.ceiling = undo.ceiling;
      if (state.horizon === 'all') state.horizon = undo.horizon;
    }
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
      liftForFinish();
    } else if (opts.mission) {
      placeAfter(store.entity(opts.mission));
      if (state.stage === 'finished') liftForFinish();
    } else if (opts.chapter) {
      state.set = true; state.stage = 'playing'; state.chapter = opts.chapter; state.bookmark = null;
    }
    save();
    notify({ position: true });
  }

  /* ---------- the visibility rule ---------- */

  var FLOOR_RANK = { confirmed: 4, reported: 3, anecdotal: 2, lead: 1 };
  var peeked = Object.create(null);

  // A reader who has not started (D-060, round nineteen): Chapter 1 is the
  // horizon whether the setting is "this chapter" or "the next one". A first
  // visit (nothing set) counts too only when the switch below is on;
  // measured, not adopted (round nineteen, item 1, variant ii).
  var NOT_STARTED_FIRST_VISIT = false;
  function notStarted() { return state.stage === 'before' || (NOT_STARTED_FIRST_VISIT && !state.set && state.stage !== 'finished'); }
  function horizonLimit() {
    if (state.stage === 'finished' || state.horizon === 'all') return 99;
    if (notStarted()) return 1;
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
      if (ENDS_STORY[c.entities[i]]) return false;
      var e = store.entity(c.entities[i]);
      if (!e) continue;
      var so = store.storyOrder(e);
      if (so !== null) { if (so > at) return false; story++; }
      else if (entityLimitGrade(e) > state.ceiling && !entityPassed(e)) return false;
    }
    return story > 0;
  }

  // An entry about how the story ends: a note that links it is released by
  // its own spoils_until or by finishing, never by the missions it links
  // (grades 22). The endings entry is graded 2, so at limit 2 it held
  // nothing, and notes on how the endings are reached opened once the
  // missions they link were behind the reader, one mission before the end.
  var ENDS_STORY = { 'system:endings': 1 };

  function entityPassed(e) {
    if (state.stage === 'finished') return true;
    var o = store.storyOrder(e);
    if (o !== null) return o <= bookmarkOrder();
    if (e.type === 'chapter') return chapterNow() > (e.sub.number || e.chapter || 99);
    // A missable entry graded for the event that closes it ("the Chapter 1
    // checking balance is lost at Tourist Trap") is passed once the reader
    // has played past that story mission (round seven). Grade 3 waits for
    // the end, as everything graded 3 does.
    // A story trophy (grades 21) is passed once every story mission or
    // chapter it requires is behind the reader: the game has awarded it, or
    // shown what it is named for. A trophy that requires anything else, or
    // nothing, is not; one graded 3 waits for the end.
    if (e.type === 'trophy' && trophyPassed(e)) return true;
    var m = e.missable, cut = m && m.cutoff ? store.entity(m.cutoff) : null;
    if (cut && cut !== e && (e.spoiler || 0) <= 2) {
      var co = store.storyOrder(cut);
      if (co !== null) return co <= bookmarkOrder();
    }
    return false;
  }

  function trophyPassed(e) {
    if ((e.spoiler || 0) > 2) return false;
    var n = 0, out = e.out || [];
    for (var i = 0; i < out.length; i++) {
      if (out[i].relation !== 'requires') continue;
      var t = store.entity(out[i].to);
      if (!t || (t.type !== 'chapter' && store.storyOrder(t) === null) || !entityPassed(t)) return false;
      n++;
    }
    return n > 0;
  }

  // Names of story beats that are still ahead are spoilers in themselves,
  // whatever grade the entry was given: a later chapter's title, a later
  // chapter's mission names, a story trophy (critique F11). The one
  // exception is a point of no return in the reader's own chapter: the
  // reader has to be able to recognise it to act on the warning.
  var STORY_TYPES = { mission: 1, chapter: 1 };

  //
  // A side or stranger mission is not a story beat (D-045, Judge A's finding
  // 4): a reader at limit 1 has agreed to know that optional things lie ahead
  // and what they are called, so its own grade stands. Only kinds the data
  // marks side or stranger, outside the story order; 'optional' errands sit
  // inside the story's chapters and are held as story until the data tells
  // them apart. A grade 2 of its own is unchanged, and so is the horizon.
  function sideStrand(e) {
    return e.type === 'mission' && (e.sub.kind === 'side' || e.sub.kind === 'stranger') && store.storyOrder(e) === null;
  }

  function effectiveSpoiler(e) {
    var g = e.spoiler || 0;
    if (state.stage === 'finished') return g;
    var ch = chapterOf(e);
    if (STORY_TYPES[e.type] && ch && ch > chapterNow() && !sideStrand(e)) return Math.max(g, 2);
    // The exception is for a reader in that chapter: a first visit and a
    // reader who has not started have no chapter of their own (D-043), so a
    // point of no return keeps its grade for them (round eleven).
    if (e.type === 'mission' && e.sub.isPointOfNoReturn && ch === ownChapter()) return 0;
    return g;
  }

  function chapterOf(e) { return e.type === 'chapter' ? (e.sub.number || e.chapter) : e.chapter; }

  // The spoiler limit governs what is ahead of the reader (D-043). A name or
  // a timing (grade 1) that belongs to the reader's own chapter or an
  // earlier one is not held by the limit: the game has shown it, or is
  // showing it now. Grades 2 and 3 are unchanged: held until passed on
  // evidence, or finished. A thing with no chapter is treated as ahead.
  //
  // Only a reader who has said where they are and is playing has a chapter
  // of their own. A first visit (nothing set) and a reader who has not
  // started have been shown nothing, so grade 1 stays held for them at
  // limit 0. A bookmark inside the chapter changes nothing: mission order
  // varies, and readers ask about the mission they are on.
  function ownChapter() { return state.set && state.stage === 'playing' ? (state.chapter || 0) : 0; }
  function inReach(ch) { return !!ch && ch <= ownChapter(); }
  function limitGrade(g, ch) { return g === 1 && inReach(ch) ? 0 : g; }

  // The grade the limit is tested against: the effective grade, less a
  // grade 1 name from the reader's own chapter or before.
  function entityLimitGrade(e) { return limitGrade(effectiveSpoiler(e), chapterOf(e)); }

  // Where a note belongs: its chapter_from; with none, the latest chapter of
  // the story missions it links, when it links any and each has a chapter.
  // A note placed by neither is treated as ahead.
  var placed = Object.create(null);
  function noteChapter(c) {
    if (c.chapterFrom) return c.chapterFrom;
    if (c.key in placed) return placed[c.key];
    var ch = 0;
    for (var i = 0; i < c.entities.length && ch !== null; i++) {
      var e = store.entity(c.entities[i]);
      if (!e || e.type !== 'mission' || store.storyOrder(e) === null) continue;
      ch = e.chapter ? Math.max(ch, e.chapter) : null;
    }
    placed[c.key] = ch || null;
    return placed[c.key];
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
  //
  // A link is navigation (round three). A link to a side mission, a place, a
  // person, a group or a thing graded 0 or 1 does not raise the note's grade
  // when the redactor stands in for that thing's name everywhere the note
  // prints it: what such an entry can give away is its name, and the name is
  // not printed. The note's own grade and chapter window still apply. Main
  // story missions, chapters and anything graded 2 or 3 still raise it: a
  // story beat or a story event gives itself away without its name.
  function claimGrade(c) {
    var g = c.spoiler || 0;
    if (state.stage === 'finished') return g;
    for (var i = 0; i < c.entities.length; i++) {
      var e = store.entity(c.entities[i]);
      if (!e || e.type === 'trophy' || entityPassed(e)) continue;
      var eg = effectiveSpoiler(e);
      if (eg <= g) continue;
      if (isNavigation(e) && standsIn(c, e)) continue;
      if (nameAheadOnly(e) && standsIn(c, e)) { eg = e.spoiler || 0; if (eg <= g) continue; }
      g = eg;
    }
    return g;
  }

  // The same, as the limit sees it (D-043): the note's own grade 1 is not
  // held in its chapter or after, nor is a link's grade 1 in the linked
  // thing's chapter or after. claimGrade stays the grade a tag prints.
  function claimLimitGrade(c) {
    var g = limitGrade(c.spoiler || 0, noteChapter(c));
    if (state.stage === 'finished') return g;
    for (var i = 0; i < c.entities.length; i++) {
      var e = store.entity(c.entities[i]);
      if (!e || e.type === 'trophy' || entityPassed(e)) continue;
      var eg = entityLimitGrade(e);
      if (eg <= g) continue;
      if (isNavigation(e) && standsIn(c, e)) continue;
      if (nameAheadOnly(e) && standsIn(c, e)) { eg = limitGrade(e.spoiler || 0, chapterOf(e)); if (eg <= g) continue; }
      g = eg;
    }
    return g;
  }

  // A later chapter, or a story mission, is raised to grade 2 only because
  // its title is ahead of the reader (effectiveSpoiler), and the redactor
  // stands in for the title wherever the note prints it. A note that prints
  // only the chapter's number gives away no more than its own chapter does
  // (grades 21); one that links a mission but names none gives away no more
  // than its own grade (sets 6 and 7: a grade-1 note from the next chapter
  // was held at limit 1 for linking that chapter's mission). Such a link
  // raises the note to the thing's own grade, not to 2. Only within the
  // horizon the reader looks ahead to. A mission graded 2 or 3 of its own
  // is a story event and still raises the note, named or not.
  function nameAheadOnly(e) {
    if (e.type === 'mission' ? sideStrand(e) : e.type !== 'chapter') return false;
    var ch = chapterOf(e);
    return !!ch && ch <= horizonLimit() && effectiveSpoiler(e) > (e.spoiler || 0);
  }

  // Which link names a thing whose name is all it gives away?
  function isNavigation(e) {
    if (!redactsType(e.type) || e.type === 'chapter') return false;
    if ((e.spoiler || 0) > 1) return false;
    if (e.type === 'mission' && (!e.sub.kind || e.sub.kind === 'main' || e.sub.kind === 'intro')) return false;
    return true;
  }

  // Does the note print without this entity's name, as readable text?
  var navCache = { stamp: -1, map: null };
  function standsIn(c, e) {
    if (navCache.stamp !== stamp) navCache = { stamp: stamp, map: Object.create(null) };
    var id = c.key + '|' + e.key;
    if (!(id in navCache.map)) {
      var saved = revealDepth;
      revealDepth = 0;
      try { navCache.map[id] = printsWithout(c, e); } finally { revealDepth = saved; }
    }
    return navCache.map[id];
  }

  function printsWithout(c, e) {
    ensure();
    // A chapter's number is never a spoiler, its title is: "Chapter 3" in
    // the text does not count as printing the chapter's name.
    var names = namesOf(e).map(function (n) { return (n || '').trim(); }).filter(function (n) {
      return n.length >= 3 && !redactor.openNames[n.toLowerCase()] && !(e.type === 'chapter' && /^(?:chapter|ch\.?)\s*\d+$/i.test(n));
    });
    names = names.concat(names.map(bareOf).filter(function (n) { return n.split(/\s+/).length >= 2; }));
    // The note's key is printed in its address: it must not spell the name.
    var keySlug = '-' + String(c.key || '').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-';
    for (var k = 0; k < names.length; k++) {
      var w = wordsOf(names[k]);
      if (slugCounts(w, e.type) && keySlug.indexOf('-' + w.join('-') + '-') >= 0) return false;
    }
    var parts = [c.text, c.detail, c.action];
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      var r = redactInfo(parts[i]);
      if (r.held || r.onlyStandIns) return false;
      var t = redactor.protect ? r.text.replace(redactor.protect, function (m, pre) { return pre + ' '; }) : r.text;
      for (var j = 0; j < names.length; j++) {
        if (new RegExp('(^|[^A-Za-z0-9])' + reEsc(names[j]) + '(?![A-Za-z0-9])').test(t)) return false;
      }
    }
    return true;
  }

  function visClaim(c, opts) {
    opts = opts || {};
    if (opts.peek || (opts.scope && peeked[opts.scope])) return { open: true, reason: null, action: false, peeked: true };
    var reason = null;
    var lg = claimLimitGrade(c);
    if (lg > state.ceiling && !claimPassed(c)) {
      reason = 'spoiler';
    } else if (!opts.ignoreHorizon && claimGrade(c) > 0 && c.chapterFrom && c.chapterFrom > horizonLimit()) {
      reason = 'horizon';
    } else if (!opts.ignoreFloor && FLOOR_RANK[c.status] && FLOOR_RANK[c.status] < FLOOR_RANK[state.floor]) {
      reason = 'floor';
    }
    // A note's key is printed in its address. A note whose key spells a name
    // still held from this reader stays held with it, whatever its grades say
    // (the build's key rule should have caught it; this is the backstop).
    if (!reason && keySpellsHeld(c)) {
      return withWhy({ open: false, reason: 'spoiler', action: false }, 'spoiler', 'names', Math.max(lg, 1), c.chapterFrom || noteChapter(c));
    }
    if (!reason) return { open: true, reason: null, action: false };
    // Instruction before reason: the action may be safe when the claim is not.
    // It still meets the horizon and the floor (round fifteen): a note from
    // past the chapter the reader looks ahead to offers nothing, not even its
    // action, because the spoiler test above runs before the horizon test.
    var action = reason === 'spoiler' && !!c.action && limitGrade(c.actionSpoiler || 0, noteChapter(c)) <= state.ceiling &&
      !(!opts.ignoreHorizon && claimGrade(c) > 0 && c.chapterFrom && c.chapterFrom > horizonLimit()) &&
      (!FLOOR_RANK[c.status] || FLOOR_RANK[c.status] >= FLOOR_RANK[state.floor]) && actionReadable(c);
    return withWhy({ open: false, reason: reason, action: action }, reason,
      reason === 'spoiler' ? claimKind(c) : null, reason === 'spoiler' ? lg : claimGrade(c), c.chapterFrom || noteChapter(c));
  }

  var keyCache = { stamp: -1, map: null };
  function keySpellsHeld(c) {
    if (state.stage === 'finished') return false;
    if (keyCache.stamp !== stamp) keyCache = { stamp: stamp, map: Object.create(null) };
    if (!(c.key in keyCache.map)) keyCache.map[c.key] = !!spellsHeld(String(c.key).replace(/^[^.]*\./, ''), function (word, ent) { return keyMeansWord(c, word, ent); });
    return keyCache.map[c.key];
  }

  // An action line that names two things still ahead of the reader would
  // print as a held line ("One sentence held back…"); a lone stand-in with
  // nothing else is no instruction either. Nor is one whose mission is
  // held ("Before you start a later mission, finish ..."): the reader cannot
  // tell when to act, and learns only that something is lost (grades 22).
  // Such an action is not offered: the claim is held and counted like any
  // other.
  var actionCache = { stamp: -1, map: null };
  function actionReadable(c) {
    if (actionCache.stamp !== stamp) actionCache = { stamp: stamp, map: Object.create(null) };
    if (!(c.key in actionCache.map)) {
      var r = redactInfo(c.action);
      actionCache.map[c.key] = !r.held && !r.onlyStandIns && !r.spans.some(function (sp) { return /(^|\+)mission:/.test(sp.key); });
    }
    return actionCache.map[c.key];
  }

  // Why a thing is held, truthfully (round three). `reason` keeps its three
  // codes for the pages that count by it; `kind` says which of four it is:
  //   story  a story beat or event ahead: a main story mission or chapter
  //          not reached, or anything graded 2 or 3
  //   names  a name or timing (grade 1) above the reader's spoiler limit
  //   ahead  from a later chapter than the reader looks ahead to
  //   floor  weaker evidence than the reader chose to see
  // `unset` is true while the reader has not said where they are, so a veil
  // can offer that beside the peek. `grade` and `chapter` say what held it.
  function positionUnset() { return !state.set && state.stage !== 'finished'; }

  function withWhy(v, reason, kind, grade, chapter) {
    v.kind = reason === 'horizon' ? 'ahead' : reason === 'floor' ? 'floor' : (kind || 'story');
    v.grade = grade || 0;
    v.chapter = chapter || null;
    v.unset = positionUnset();
    return v;
  }

  function isStoryBeat(e) {
    return e.type === 'chapter' || (e.type === 'mission' && (!e.sub.kind || e.sub.kind === 'main' || e.sub.kind === 'intro'));
  }

  function entityKind(e) {
    return (e.spoiler || 0) >= 2 || isStoryBeat(e) ? 'story' : 'names';
  }

  // What holds a claim: its own grade, or the link that raises it.
  // 'unplaced' (round six): a name or timing held at limit 0 only because
  // nothing records its chapter, so no position will ever reach it. When
  // one cause has a chapter ahead and another has none, it says 'names'.
  function claimKind(c) {
    if ((c.spoiler || 0) > state.ceiling && (c.spoiler || 0) >= 2) return 'story';
    var ahead = false, none = false, ch = noteChapter(c);
    if (limitGrade(c.spoiler || 0, ch) > state.ceiling) { if (ch) ahead = true; else none = true; }
    for (var i = 0; i < c.entities.length; i++) {
      var e = store.entity(c.entities[i]);
      if (!e || e.type === 'trophy' || entityPassed(e)) continue;
      if (entityLimitGrade(e) <= state.ceiling || (isNavigation(e) && standsIn(c, e))) continue;
      if (entityKind(e) === 'story') return 'story';
      if (chapterOf(e)) ahead = true; else none = true;
    }
    return none && !ahead ? 'unplaced' : 'names';
  }

  function heldKind(e) {
    var k = entityKind(e);
    return k === 'names' && !chapterOf(e) ? 'unplaced' : k;
  }

  function visEntity(e, opts) {
    opts = opts || {};
    if (opts.peek || (opts.scope && peeked[opts.scope])) return { open: true, reason: null, peeked: true };
    var g = effectiveSpoiler(e), lg = limitGrade(g, chapterOf(e));
    if (lg > state.ceiling && !entityPassed(e)) return withWhy({ open: false, reason: 'spoiler' }, 'spoiler', heldKind(e), lg, e.chapter);
    if (!opts.ignoreHorizon && g > 0 && e.chapter && e.chapter > horizonLimit()) return withWhy({ open: false, reason: 'horizon' }, 'horizon', null, g, e.chapter);
    return { open: true, reason: null };
  }

  // A picture of an entry (D-078). It is drawn only when its entry is open,
  // and is then tested as an entry is, on its own grade and chapter: a
  // picture can show more than the entry's name does (another person, a
  // later place). A peek of the entry opens only a picture graded no higher
  // than the entry: one graded above it shows more than the reader asked to
  // see. Its alt text and credit are printed whole or not at all, as a
  // source's title is: if redaction would change either, the picture is
  // held. `linkOpen` says whether the credit may link the page it came from:
  // not when that address spells a held name or a chapter past the bound.
  // A held picture is not drawn at all, so it needs no stand-in.
  // A link between two entries ("located in", "sold at", "unlocks"). It is
  // open only when both its ends are open and so is the note it carries:
  // the note that places a pistol in a county is held, so the county is not
  // printed as where the pistol is, on either entry's page (round
  // twenty-five). `r` is a row of e.out or e.in; `e` is the entry it hangs on.
  function visRelation(r, e, opts) {
    var near = typeof e === 'string' ? store.entity(e) : e;
    var far = r && store.entity(r.to || r.from);
    if (!near || !far) return { open: false, reason: 'missing' };
    var vn = visEntity(near, opts); if (!vn.open) return vn;
    var vf = visEntity(far, opts); if (!vf.open) return vf;
    var c = r.claim ? store.claim(r.claim) : null;
    if (c) { var vc = visClaim(c, opts); if (!vc.open) return { open: false, reason: vc.reason || 'spoiler', note: c.key }; }
    return { open: true, reason: null };
  }
  // The links of `e` in one direction (and of one kind) that a view may
  // draw: every one whose own note is open. The far end is left to the
  // caller, which veils a held entry as it veils any (a chip that counts);
  // a link held for its note is counted on the list's `held`, so a view that
  // veils can say so, and one that does not prints nothing in its place.
  // Every view that draws a link reads it here, none from e.out or e.in.
  function edges(e, dir, code, opts) {
    var list = (e && (dir === 'in' ? e.in : e.out)) || [];
    var held = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] };
    var out = list.filter(function (r) {
      if (code && r.relation !== code) return false;
      var c = r.claim ? store.claim(r.claim) : null;
      var v = c ? visClaim(c, opts) : null;
      if (!v || v.open) return true;
      held.total++; held[v.reason] = (held[v.reason] || 0) + 1; held.items.push(c);
      return false;
    });
    out.held = held;
    return out;
  }

  function visImage(im, opts) {
    opts = opts || {};
    var e = im && store.entity(im.entity);
    if (!e) return { open: false, reason: 'missing' };
    var ev = visEntity(e, opts);
    if (!ev.open) return ev;
    var g = im.spoiler || 0, eg = e.spoiler || 0;
    // A picture graded above its entry, or placed later than it, shows more
    // than the entry: neither passing the entry nor a peek at it opens it.
    var beyond = g > eg || (!!im.chapter && (!e.chapter || im.chapter > e.chapter));
    if (ev.peeked) {
      if (beyond && state.stage !== 'finished') return { open: false, reason: 'spoiler' };
    } else {
      var passed = state.stage === 'finished' || (entityPassed(e) && !beyond);
      if (limitGrade(g, im.chapter || null) > state.ceiling && !passed) return { open: false, reason: 'spoiler' };
      if (!opts.ignoreHorizon && !passed && g > 0 && im.chapter && im.chapter > horizonLimit()) return { open: false, reason: 'horizon' };
    }
    var alt = String(im.alt || ''), credit = String(im.credit || '');
    if (redact(alt) !== alt || redact(credit) !== credit) return { open: false, reason: 'spoiler', redacted: true };
    var page = String(im.sourcePage || '');
    var linkOpen = !!page && !spellsHeld(page) && !addressChapter({ url: page, key: '' });
    // The same address as a source row: that row's address grade holds it too.
    if (linkOpen) {
      if (!visImage.byUrl) {
        visImage.byUrl = new Map();
        store.sources().forEach(function (s) { if (s.url && !visImage.byUrl.has(s.url)) visImage.byUrl.set(s.url, s); });
      }
      var src = visImage.byUrl.get(page);
      if (src) { var vs = visSource(src); if (!vs.open || vs.address || vs.linkHeld) linkOpen = false; }
    }
    return { open: true, reason: null, peeked: !!ev.peeked, linkOpen: linkOpen };
  }

  // A checklist row: its label can name a story beat, so it is graded too.
  function visItem(item, opts) {
    opts = opts || {};
    if (opts.peek || (opts.scope && peeked[opts.scope])) return { open: true, reason: null, peeked: true };
    var e = item.entity ? store.entity(item.entity) : null;
    if (e && !item.labelIsOwn) return visEntity(e, opts);
    // Its place: the row's chapter, or the last chapter a guide or list
    // covers. One that runs on with no end, or has none, is treated as ahead.
    var ig = limitGrade(item.spoiler || 0, item.chapter || item.chapterTo || null);
    if (ig > state.ceiling && !(e && entityPassed(e)) && state.stage !== 'finished') {
      return withWhy({ open: false, reason: 'spoiler' }, 'spoiler', ig >= 2 ? 'story' : (item.chapter || item.chapterTo) ? 'names' : 'unplaced', ig, item.chapter || null);
    }
    // The horizon, as for an entry: a graded row from a chapter past it is
    // held whatever the limit (round five). Only the row's own chapter counts;
    // a guide or list as a whole starts to matter at its first chapter, and
    // each of its rows and notes holds itself.
    var hz = item.chapter || null;
    if (!opts.ignoreHorizon && (item.spoiler || 0) > 0 && hz && hz > horizonLimit() && !(e && entityPassed(e))) {
      return withWhy({ open: false, reason: 'horizon' }, 'horizon', null, item.spoiler || 0, hz);
    }
    // A row with its own label can be shown while the entry it points at is
    // still held. `link` says whether the row may link to that entry: its
    // address spells the held name.
    return { open: true, reason: null, link: !e || visEntity(e, opts).open };
  }

  function isClaim(x) { return x && typeof x.text === 'string' && typeof x.status === 'string'; }

  // `noActions`: for a view that prints only open notes (a table of counts),
  // a note offering just its action is held and counted like any other.
  function split(items, opts) {
    var noActions = !!(opts && opts.noActions);
    var shown = [], held = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [],
      byKind: { story: 0, names: 0, unplaced: 0, ahead: 0, floor: 0 }, unset: positionUnset() };
    (items || []).forEach(function (x) {
      if (!x) return;
      var v = isClaim(x) ? visClaim(x, opts) : (x.checklist && x.key ? visItem(x, opts) : visEntity(x, opts));
      if (v.open || (v.action && !noActions)) { shown.push(x); return; }
      held.total++;
      held[v.reason]++;
      if (v.kind) held.byKind[v.kind] = (held.byKind[v.kind] || 0) + 1;
      held.items.push(x);
    });
    return { shown: shown, held: held };
  }

  /* ---------- stand-ins: what a held name becomes ---------- */

  // A stand-in says what kind of thing is held and roughly when, and no more
  // than the reader's own position implies: "a Chapter 4 mission", "the
  // Chapter 4 point of no return", "a weapon from later in the story". A
  // chapter number is never a spoiler; a chapter's title is. Each stand-in
  // carries the forms grammar needs: with its own article (full), after the
  // writer's own article (bare), possessive, and plural ("X and Y").
  var KIND = {
    character: ['character', 'characters', ' you have not met', 'an unmet character\'s', 'character'],
    faction: ['group', 'groups', ' you have not met', 'an unmet group\'s', 'group|gang|faction|crew'],
    location: ['place', 'places', ' you have not reached', 'an unreached place\'s', 'place|location'],
    region: ['region', 'regions', ' you have not reached', 'an unreached region\'s', 'region|area|district'],
    weapon: ['weapon', 'weapons', null, null, 'weapon|gun'],
    vehicle: ['vehicle', 'vehicles', null, null, 'vehicle|car'],
    collectible: ['collectible', 'collectibles', null, null, 'collectible'],
    item: ['item', 'items', null, null, 'item'],
    gear: ['tool', 'tools', null, null, 'tool|gear'],
    activity: ['activity', 'activities', null, null, 'activity'],
    media: ['title', 'titles', null, null, 'station|show|song|title']
  };
  var COUNT_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

  function articleFor(phrase) {
    return /^(?:[aeio]|u(?!ni|s[eu]))/i.test(phrase) && !/^one\b/i.test(phrase) ? 'an' : 'a';
  }

  // Is this mission the only point of no return in its chapter?
  function onlyCutoffIn(ch) {
    return store.missions().filter(function (m) { return m.sub.isPointOfNoReturn && m.chapter === ch; }).length === 1;
  }

  function makeStandIn(e) {
    var now = chapterNow();
    var c = e.type === 'chapter' ? (e.sub.number || e.chapter) : e.chapter;
    var sameChapter = c && c === now && state.stage === 'playing';
    var si = { key: e.key, type: e.type, chapter: c || null, proper: false, definite: false };
    // A thing from a chapter ahead of the reader stands in as "later" only
    // (round sixteen, D-057): its chapter number, and what it is in the
    // story ("the Chapter 4 point of no return"), would tell a reader below
    // that chapter about the story's shape. At or behind the reader's
    // chapter the thing is held for its grade alone, and its chapter is said.
    var ahead = !!c && state.stage !== 'finished' && c > ownChapter();
    if (e.type === 'chapter') {
      si.proper = true;
      si.bare = si.full = 'Chapter ' + c;
      si.poss = 'Chapter ' + c + '\'s';
      si.noun = 'chapter'; si.nouns = 'chapters'; si.pre = 'Chapter ' + c; si.post = '';
      si.heads = 'chapter';
      si.plural = null;
      return si;
    }
    if (e.type === 'mission') {
      var when = c && !ahead ? (sameChapter ? 'later Chapter ' + c : 'Chapter ' + c) : 'later';
      if (ahead) {
        si.noun = 'mission'; si.nouns = 'missions';
      } else if (e.sub.isPointOfNoReturn && c) {
        si.noun = 'point of no return'; si.nouns = 'points of no return';
        si.definite = onlyCutoffIn(c);
      } else if (/^(optional|side|stranger)$/.test(e.sub.kind || '')) {
        si.noun = 'side mission'; si.nouns = 'side missions';
      } else {
        si.noun = 'mission'; si.nouns = 'missions';
      }
      si.pre = when; si.post = '';
      si.heads = 'mission|missions|job|heist|side mission|story mission|main mission|point of no return';
    } else if (e.type === 'trophy') {
      si.pre = 'hidden'; si.noun = 'trophy'; si.nouns = 'trophies'; si.post = '';
      si.heads = 'trophy';
    } else {
      var k = kindOf(e.type);
      si.noun = k[0]; si.nouns = k[1]; si.pre = ''; si.heads = k[4];
      if (k[2]) { si.post = k[2]; si.possForm = k[3]; }
      // A chapter behind the reader is named too: the thing is held for its
      // grade, and "later" would be untrue.
      else if (ahead) si.post = ' from later in the story';
      else if (c && !sameChapter) si.post = ' from Chapter ' + c;
      else if (sameChapter) si.post = ' from later in Chapter ' + c;
      else si.post = ' from later in the story';
      if (!k[2]) si.possForm = c && !sameChapter && !ahead ? 'a Chapter ' + c + ' ' + k[0] + '\'s' : 'a later ' + k[0] + '\'s';
    }
    si.bare = (si.pre ? si.pre + ' ' : '') + si.noun + si.post;
    si.full = (si.definite ? 'the' : articleFor(si.bare)) + ' ' + si.bare;
    si.poss = si.possForm || (si.full + '\'s');
    si.plural = function (n, either) {
      var count = COUNT_WORDS[n] || String(n);
      return (either ? (n === 2 ? 'either of two ' : 'one of ' + count + ' ') : count + ' ') +
        (si.pre ? si.pre + ' ' : '') + si.nouns + si.post;
    };
    return si;
  }

  function capFirst(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // The name of a thing, or a stand-in that reads as a name: "A Chapter 4
  // mission", "The Chapter 4 point of no return", "A hidden trophy".
  // redact() knows these labels, so "Gone after " + vis.name(m) reads
  // "Gone after a Chapter 4 mission" once ui.esc has seen the whole string.
  var nameStandIns = Object.create(null), nameStamp = -1;
  function visName(e, opts) {
    if (!e) return '';
    if (visEntity(e, opts).open) return e.name;
    if (nameStamp !== stamp) { nameStandIns = Object.create(null); nameStamp = stamp; }
    var si = makeStandIn(e);
    var label = capFirst(si.full);
    if (!si.proper && !nameStandIns[label]) { nameStandIns[label] = si; redactor.stamp = -1; }
    return label;
  }

  /* ---------- redaction: names inside prose ---------- */

  // Veiling a claim or an entry is not enough: the name of a later mission
  // can sit inside the text of something the reader IS allowed to see (a
  // stat's summary, a source's headline, a guide's prose). Every string the
  // components print goes through redact(); ui.esc calls it. It swaps each
  // held name for a stand-in and keeps the sentence readable:
  //
  //  - a name is matched whole, never inside a longer word, with or without
  //    its leading article ("Cartel Heist" for "The Cartel Heist"), in any
  //    case for names of two words or more ("That's Where The Money Is");
  //  - a one-word alias is not matched when it is the first half of a longer
  //    name ("Tommy" in "Tommy Vercetti"), and nothing is matched inside the
  //    name of something the reader may see ("Ocean Beach Lab");
  //  - "the Chapter 2 mission X", "the mission 'X'" and "X trophy" become one
  //    stand-in, not a type word followed by a stand-in;
  //  - after the writer's own article the stand-in drops its own
  //    ("a $5,000 item from Chapter 2"), and "a"/"an" is put right;
  //  - "X's" becomes a possessive stand-in; "X (Chapter 4)" loses the
  //    repeated chapter; a stand-in that opens a sentence is capitalised;
  //  - "X and Y" of the same kind becomes "two Chapter 4 missions"; the same
  //    thing named twice becomes "that mission" the second time;
  //  - a sentence that would still hold two stand-ins is held back whole and
  //    replaced by HELD_LINE, so no sentence is left as a row of stand-ins.
  //
  // redactInfo(text) says what happened, so a view can show a veil line
  // instead of a sentence made of stand-ins.
  var REDACT_TYPES = {
    mission: 1, chapter: 1, character: 1, faction: 1, location: 1, region: 1, trophy: 1,
    collectible: 1, weapon: 1, vehicle: 1, activity: 1, media: 1, item: 1, gear: 1
  };
  // The kinds whose names are ordinary words ("Cheats", "Switching"), as
  // they stood when kinds could be declared in data (D-067). Their rows
  // carry no redact value, and they keep today's behaviour.
  var PLAIN_TYPES = {
    app: 1, system: 1, stat: 1, setting: 1, control: 1, 'collectible-set': 1, cheat: 1, patch: 1, term: 1, resource: 1
  };
  // A kind declared in data (D-067): its entity_type row says whether its
  // names are redacted, and gives its stand-in. A kind this file does not
  // know is held unless its row says redact = 0: an unset value, or no row
  // at all, redacts (when unsure, redact).
  function typeRow(t) {
    var l = store.lookup ? store.lookup('entity_type') : null;
    return (l && l.byCode && l.byCode.get(String(t))) || null;
  }
  function redactsType(t) {
    if (REDACT_TYPES[t]) return true;
    if (PLAIN_TYPES[t]) return false;
    var r = typeRow(t);
    return !(r && r.redact != null && Number(r.redact) === 0);
  }
  function kindOf(t) {
    if (KIND[t]) return KIND[t];
    var r = typeRow(t);
    var one = r && r.standin ? String(r.standin).trim().toLowerCase() : '';
    if (!one) return ['thing', 'things', null, null, 'thing'];
    var many = r.plural ? String(r.plural).trim().toLowerCase() : one + 's';
    return [one, many, null, null, reEsc(one)];
  }
  var WEAPON_KIND = /^\s+((?:(?:bolt-action|scoped|suppressed|compact|pump|pump-action|sawn-off|small-game|full-auto|semi-auto|hunting|sniper|assault|heavy|combat|sporting|stubby|light|\.\d+)\s+){0,2}(?:machine pistol|machine gun|sniper rifle|shotgun|rifle|revolver|pistol|SMG|carbine|LMG|launcher))\b/i;
  var HELD_LINE ='(One sentence held back: it names more than one thing still ahead of you.)';
  var MODIFIERS = '(?:Chapter\\s+\\d+|side|story|main|optional|stranger|final|first|last|next|later|hidden|unique|early|late|free|missable)';
  var DETERMINER = /(^|[^A-Za-z0-9$])(the|a|an|this|that|its|his|her|their|your|our|my)(\s+(?:\$[\d,.]+[kKmM]?|\d[\d,.]*|[A-Za-z]+-[A-Za-z]+)\s+|\s+)$/i;
  var ADJUNCT_TYPES = { character: 1, faction: 1, location: 1, region: 1 };
  var ADJUNCT = /^\s+(?:garage|garages|strand|job|jobs|missions?|side missions?|race|races|house|safehouse|apartment|crew|boat|boatyard|yard|car|trailer|lockup|fence|store|shop|warehouse|bar|club|hideouts?|calls?|requests?|outfit|questline|easter egg|errands?|favou?rs?|safes?|safe codes?|codes?|members?|boss|base|turf|territory|compound|ranch|farm|marina|docks?|headquarters|operations?|stash(?: house)?|deals?|jobs? board|bank|banks|branch|variants?)\b/i;
  // A weapon or vehicle named before its variants ("the X and Y variants"):
  // "a later weapon's variants" (round nineteen, item 4).
  var THING_ADJUNCT_TYPES = { weapon: 1, vehicle: 1, gear: 1 };
  var THING_ADJUNCT = /^\s+(?:variants|skins|liveries)\b/i; // plural: "the X variant" reads as it is
  var redactor = { stamp: -1, re: null, forms: null, names: [], held: [], protect: null, protectList: [], streets: [], streetRe: null, slugRe: null, openSlugs: [], siCache: null, nameRe: null };
  var revealDepth = 0;

  function namesOf(e) {
    var out = [e.name];
    if (e.type === 'chapter') out.push(e.name.replace(/^Chapter\s+\d+\s*[:.\-–—]\s*/i, ''));
    out = out.concat(e.aliases || []);
    // Prose drops a title's closing mark ("met at It's a Date" for a title
    // that ends in "!"), so the bare form is a name too. Only for two words
    // or more: a one-word core ("Buddy" from "Buddy?") is an ordinary word.
    out.slice().forEach(function (n) {
      var core = String(n || '').replace(/\s*[!?.\u2026]+$/, '');
      if (core !== n && /\s/.test(core) && out.indexOf(core) < 0) out.push(core);
    });
    return out;
  }
  function reEsc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  // A straight and a curly apostrophe are the same letter in a name.
  function formKey(n) { return String(n).toLowerCase().replace(/[\u2018\u2019]/g, "'"); }
  function formPat(n) { return reEsc(n).replace(/['\u2018\u2019]/g, "['\u2018\u2019]"); }
  function wordsOf(n) { return n.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean); }
  function bareOf(n) { return n.replace(/^(the|a|an)\s+/i, ''); }
  // A name the redactor can tell apart in prose: four characters or more,
  // or a short one that starts with a capital (round six: "M7", "PTT",
  // "Mia" were never redacted, so a gang heading printed a held name).
  function nameLongEnough(n) { return n.length >= 4 || (n.length >= 2 && /^[A-Z]/.test(n)); }

  // Names in addresses (keys, URLs, slugs) are matched as whole hyphen-words.
  // Two words or more always count. Since round thirteen one word counts too
  // when it is the name of a person or a gang ("moses", "bret"), except the
  // words below, which are also places or common words in addresses.
  // tools/key_rule.py keeps the same two lists for the build's key rule.
  var ONE_WORD_TYPES = { character: true, faction: true };
  var ONE_WORD_ALLOW = { gates: true };
  function slugCounts(words, type) {
    return words.length >= 2 || (words.length === 1 && words[0].length >= 3 && !!ONE_WORD_TYPES[type] && !ONE_WORD_ALLOW[words[0]]);
  }

  var STREET_WORDS = ['Dr', 'Drive', 'St', 'Street', 'Rd', 'Road', 'Ave', 'Avenue', 'Blvd', 'Boulevard', 'Ln', 'Lane', 'Ct', 'Court', 'Hwy', 'Highway', 'Pkwy', 'Parkway'];
  // A held one-word mission title inside a longer capitalised name ("Gallivanter
  // Pink Sunset Baller", round sixteen, D-057) is part of that name. Such names
  // are found once in the Almanac's own text and kept like the streets above:
  // the word before and the word after start with a capital, and neither is a
  // word that comes before or after a mission's title in prose ("after",
  // "finish", "mission") or a word of a person's name, and the word before
  // does not start a sentence. Anything else stays held (when unsure, redact).
  var RUN_STOP = Object.create(null);
  ('the a an and or but nor after before finish finishing finished complete completing completed replay replaying start starting started ' +
   'during in on at of to from for with until since through by into mission missions job heist chapter chapters beat beating fail failed failing ' +
   'skip play playing then when once while is was are be see read do does did if as so also only even not no yes my your his her their our its ' +
   'this that these those i you he she we they it').split(' ').forEach(function (w) { RUN_STOP[w] = true; });
  var runCache = null;
  function runTexts() {
    var out = [];
    store.claims().forEach(function (c) { out.push(c.text || '', c.detail || '', c.action || ''); });
    store.entities().forEach(function (e) { out.push(e.name || '', e.summary || ''); (e.aliases || []).forEach(function (a) { out.push(a); }); });
    return out;
  }
  function runsOf(n) {
    if (!runCache) {
      runCache = { texts: runTexts(), by: Object.create(null), people: Object.create(null) };
      store.entities().forEach(function (e) {
        if (e.type !== 'character') return;
        [e.name].concat(e.aliases || []).forEach(function (a) { wordsOf(a || '').forEach(function (w) { runCache.people[w] = true; }); });
      });
    }
    if (runCache.by[n]) return runCache.by[n];
    var W = "[A-Z][A-Za-z0-9'\u2019&-]*";
    var re = new RegExp("(^|[^A-Za-z0-9'\u2019])(" + W + ") " + reEsc(n) + " (" + W + ")(?![A-Za-z0-9])", 'g');
    var ok = function (w) { var lc = w.toLowerCase().replace(/['\u2019]s$/, ''); return !RUN_STOP[lc] && !runCache.people[lc]; };
    var found = Object.create(null);
    runCache.texts.forEach(function (t) {
      if (t.indexOf(n) < 0) return;
      re.lastIndex = 0;
      var m;
      while ((m = re.exec(t))) {
        var at = m.index + m[1].length;
        if (ok(m[2]) && ok(m[3]) && !/(^|[.!?:;]["\u201d')\]]?\s+|\n)$/.test(t.slice(0, at))) found[m[2] + ' ' + n + ' ' + m[3]] = true;
        re.lastIndex = at + m[2].length + 1;
      }
    });
    runCache.by[n] = Object.keys(found);
    return runCache.by[n];
  }
  // Which held forms an open name or a not_this_person phrase contains
  // depends on the strings alone, and the strings are fixed for a load: only
  // which of them are held changes with the reader's position. So the
  // containment is worked out once per string, against every form key the
  // redactor can ever have, and a rebuild only asks which of those are held
  // now. A rebuild with a form outside that set (it cannot happen while
  // formKey and bareOf stay pure) takes the full comparison instead.
  var formIndex = { ents: null, n: -1, all: null, set: null, protect: null, ntp: null };
  function formUniverse() {
    var ents = store.entities();
    if (formIndex.ents === ents && formIndex.n === ents.length) return formIndex;
    var set = Object.create(null);
    ents.forEach(function (e) {
      if (e.isStub || !redactsType(e.type)) return;
      namesOf(e).forEach(function (n) {
        n = (n || '').trim();
        if (!nameLongEnough(n)) return;
        set[formKey(n)] = true;
        set[formKey(bareOf(n))] = true;
      });
    });
    // Every form is two characters or more (nameLongEnough), so the forms
    // are filed by their first two: a string holds a form only where those
    // two characters occur in it.
    var all = Object.keys(set), byTwo = Object.create(null);
    all.forEach(function (f) { (byTwo[f.slice(0, 2)] = byTwo[f.slice(0, 2)] || []).push(f); });
    formIndex = { ents: ents, n: ents.length, all: all, set: set, byTwo: byTwo, protect: Object.create(null), ntp: Object.create(null) };
    return formIndex;
  }
  // The forms a string holds anywhere, each once, in no set order.
  function substringForms(s, U) {
    var seen = Object.create(null), out = [];
    for (var i = 0; i + 1 < s.length; i++) {
      var b = U.byTwo[s.slice(i, i + 2)];
      if (!b) continue;
      for (var j = 0; j < b.length; j++) {
        var f = b[j];
        if (!seen[f] && s.startsWith(f, i)) { seen[f] = true; out.push(f); }
      }
    }
    return out;
  }
  function formsInside(lc, U) {
    var c = U.protect[lc];
    if (!c) c = U.protect[lc] = substringForms(lc, U).filter(function (f) { return f !== lc; });
    return c;
  }
  function formsInPhrase(lc, U) {
    var c = U.ntp[lc];
    if (!c) {
      var k = formKey(lc);
      c = U.ntp[lc] = substringForms(k, U).filter(function (f) { return new RegExp('(^|[^a-z0-9])' + reEsc(formKey(f)) + '(?![a-z0-9])').test(k); });
    }
    return c;
  }

  function buildRedactor() {
    var openNames = Object.create(null), openEnt = Object.create(null), veiled = Object.create(null), held = [];
    var primary = Object.create(null), aliasOnly = Object.create(null);
    var openName = function (n, e, i) {
      var lc = n.toLowerCase();
      openNames[lc] = n; openEnt[lc] = e;
      if (i === 0) { primary[lc] = true; delete aliasOnly[lc]; } else if (!primary[lc]) aliasOnly[lc] = e;
    };
    store.entities().forEach(function (e) {
      if (e.isStub) return;
      var isOpen = visEntity(e).open;
      // Concept names ("Cheats", "Switching") are ordinary words; only the
      // names of people, places, story beats and things are redacted in prose.
      if (!redactsType(e.type)) { if (isOpen) namesOf(e).forEach(function (n, i) { if (n && nameLongEnough(n)) openName(n, e, i); }); return; }
      namesOf(e).forEach(function (n, i) {
        n = (n || '').trim();
        if (!nameLongEnough(n)) return;
        if (isOpen) { openName(n, e, i); return; }
        // Every held thing that carries the name is kept; which one a match
        // stands for is settled below, never by entity order (ids change on
        // every build: round twenty, item B).
        (veiled[n.toLowerCase()] = veiled[n.toLowerCase()] || []).push({ name: n, entity: e, alias: i > 0 && !(e.type === 'chapter' && i === 1) });
      });
    });
    // A name shared with something the reader may see (a district and a
    // mission with the same name) cannot be told apart in prose: leave it.
    // Chapter numbers alone are not spoilers. Of two held things with one
    // name, the first in TIE_ORDER is the name in the lists below; the
    // others are kept on the form, for a sentence whose own words point at
    // one of them (tieBreak).
    var heldAlts = Object.create(null);
    Object.keys(veiled).forEach(function (lc) {
      if (openNames[lc] || /^chapter\s+\d+$/.test(lc)) return;
      var c = veiled[lc].sort(tieOrder);
      held.push(c[0]);
      if (c.length > 1) heldAlts[lc] = c.slice(1);
    });
    var cands = Object.create(null);
    var addCand = function (k, h, bare) { (cands[k] = cands[k] || []).push({ held: h, bare: bare }); };
    held.forEach(function (h) {
      [h].concat(heldAlts[h.name.toLowerCase()] || []).forEach(function (x) {
        addCand(formKey(x.name), x, false);
        var bare = bareOf(x.name);
        if (bare !== x.name && bare.split(/\s+/).length >= 2 && !openNames[bare.toLowerCase()]) addCand(formKey(bare), x, true);
      });
    });
    var forms = Object.create(null);
    Object.keys(cands).forEach(function (k) {
      // A name written in full outranks a title met without its mark;
      // then TIE_ORDER. One thing twice (its name and its bare form) once.
      var seen = Object.create(null);
      var c = cands[k].sort(function (a, b) { return tieOrder(a.held, b.held) || (a.bare ? 1 : 0) - (b.bare ? 1 : 0); })
        .filter(function (x) { return seen[x.held.entity.key] ? false : (seen[x.held.entity.key] = true); });
      var top = c[0], nWords = top.held.name.split(/\s+/).length;
      forms[k] = top.bare ? { held: top.held, multi: true, single: false, words: wordsOf(top.held.name), bare: true }
        : { held: top.held, multi: nWords >= 2, single: nWords === 1, words: wordsOf(top.held.name) };
      if (c.length > 1) forms[k].alts = c.slice(1).map(function (x) { return x.held; });
    });
    var list = Object.keys(forms).sort(function (a, b) { return b.length - a.length; });
    var U = formUniverse();
    if (!list.every(function (f) { return U.set[f]; })) U = null;
    var isForm = function (f) { return forms[f] !== undefined; };
    // Names the reader may see that contain a held name ("Ocean Beach Lab"
    // holds "Ocean Beach"): their spans are left alone.
    var protect = Object.keys(openNames).filter(U ? function (lc) {
      return formsInside(lc, U).some(isForm);
    } : function (lc) {
      return list.some(function (f) { return f !== lc && lc.indexOf(f) >= 0; });
    }).sort(function (a, b) { return b.length - a.length; });
    // Only a name protects. An alias is what a guide or an index calls a
    // thing, and one that holds a held name ("<group> Compound" for an open
    // junkyard, with the gang still held) would print that name whole
    // (prebatch 7, S7). Such an alias is written as the open thing's own
    // name instead: true, readable, and it gives nothing away.
    // Only the name of a person, a group or a place is taken from an alias
    // this way: an alias that is an ordinary word ("carjacking") keeps it.
    // One whose held name the thing's own name also prints gains nothing by
    // it and is left alone too.
    var rewrite = protect.filter(function (lc) {
      var own = aliasOnly[lc] && String(aliasOnly[lc].name || '').toLowerCase();
      return own && list.some(function (f) {
        var h = forms[f] && forms[f].held;
        return f !== lc && lc.indexOf(f) >= 0 && own.indexOf(f) < 0 && h && ADJUNCT_TYPES[h.entity.type] && new RegExp('(^|[^a-z0-9])' + reEsc(f) + '(?![a-z0-9])').test(lc);
      });
    });
    protect = protect.filter(function (lc) { return rewrite.indexOf(lc) < 0; });
    redactor.aliasTo = Object.create(null);
    rewrite.forEach(function (lc) { redactor.aliasTo[formKey(lc)] = aliasOnly[lc].name; });
    // The thing's own name does not hold that held name, so a second pass
    // changes nothing.
    rewrite.sort(function (a, b) { return b.length - a.length; });
    redactor.aliasRe = rewrite.length ? new RegExp('(^|[^A-Za-z0-9])(' + rewrite.map(formPat).join('|') + ')(?![A-Za-z0-9])', 'gi') : null;
    // Phrases the editor has shown are not the person (vocab
    // not_this_person, D-069): kept like an open name that holds a held one.
    // A row speaks for its own entry only: a phrase that also holds another
    // held name ("<name> <other held name>") stays held.
    var keyOfId = Object.create(null);
    store.rows('entity').forEach(function (r) { keyOfId[r.entity_id] = r.key; });
    store.rows('not_person_phrase').forEach(function (r) {
      var lc = String(r.phrase || '').toLowerCase(), own = keyOfId[r.entity_id];
      if (!lc || protect.indexOf(lc) >= 0) return;
      var inside = U ? formsInPhrase(lc, U).filter(isForm)
        : list.filter(function (f) { return new RegExp('(^|[^\\p{L}\\p{N}])' + reEsc(formKey(f)) + '(?![\\p{L}\\p{N}])', 'u').test(formKey(lc)); });
      if (inside.length && inside.every(function (f) {
        var fm = forms[formKey(f)];
        return fm && fm.held.entity.key === own && !(fm.alts || []).some(function (a) { return a.entity.key !== own; });
      })) protect.push(lc);
    });
    protect.sort(function (a, b) { return b.length - a.length; });
    var slugs = [], slugOne = Object.create(null);
    held.forEach(function (h) {
      var w = wordsOf(bareOf(h.name));
      if (slugCounts(w, h.entity.type)) { slugs.push(w.map(reEsc).join('(?:[-_+ ]|%20)')); if (w.length === 1) slugOne[w[0]] = h.entity; }
    });
    var labels = Object.keys(nameStandIns);
    redactor.stamp = stamp;
    redactor.held = held;
    redactor.openNames = openNames;
    redactor.names = held.map(function (h) { return h.name; });
    redactor.forms = forms;
    redactor.siCache = Object.create(null);
    // Held names and stand-ins are whole words in any alphabet, as the guard
    // reads them: a held "Ali" is not redacted out of "Alié".
    redactor.re = list.length ? new RegExp('(^|[^\\p{L}\\p{N}])(' + list.map(formPat).join('|') + ')(?![\\p{L}\\p{N}])', 'giu') : null;
    redactor.nameRe = labels.length ? new RegExp('(^|[^\\p{L}\\p{N}])(' + labels.map(reEsc).join('|') + ')(?![\\p{L}\\p{N}])', 'gu') : null;
    // Whole words only, in any alphabet, with a possessive or plural ending:
    // an open name guards itself ("Brian's", "Brians"), not the start of a
    // longer held name ("Brian" is no guard on "Briana", "Jos" none on "José").
    redactor.protectList = protect.slice();
    redactor.protect = protect.length ? new RegExp('(^|[^\\p{L}\\p{N}])((?:' + protect.map(reEsc).join('|') + ")(?:['\\u2019]s|e?s)?(?![\\p{L}\\p{N}]))", 'giu') : null;
    // A held one-word mission title used as a street name ("Sunset Dr",
    // round sixteen) is the street, not the mission: it is kept like an open
    // name that holds a held one. Only a name held as a mission (a name a
    // person shares stands in as the person, and stays held). The street
    // word must end there, and "Dr." before a capital may be a title, so
    // that stays held (when unsure, redact).
    var streets = [];
    held.forEach(function (h) {
      if (h.entity.type !== 'mission' || /\s/.test(h.name)) return;
      STREET_WORDS.forEach(function (w) { streets.push(h.name + ' ' + w); });
    });
    held.forEach(function (h) {
      if (h.entity.type !== 'mission' || /\s/.test(h.name)) return;
      runsOf(h.name).forEach(function (r) { streets.push(r); });
    });
    redactor.streets = streets;
    redactor.streetRe = streets.length ? new RegExp('(^|[^A-Za-z0-9])(' + streets.map(reEsc).join('|') + ')(?![A-Za-z0-9])(?!\\.\\s+[A-Z])', 'gi') : null;
    redactor.slugOne = slugOne;
    redactor.slugRe = slugs.length ? new RegExp('(^|[^a-z0-9])(' + slugs.join('|') + ')(?![a-z0-9])', 'i') : null;
    // An open entry whose name holds a held one keeps its own address too:
    // "#/e/location/lori-scott-hair-and-beauty" is the address of an open
    // place, though its slug and its name differ ("&" and "and").
    redactor.openSlugs = protect.map(function (lc) { return wordsOf(lc).join('-'); }).concat(protect.map(function (lc) {
      var oe = openEnt[lc];
      return oe ? String(oe.slug || oe.key.slice(oe.key.indexOf(':') + 1)).toLowerCase() : null;
    }).filter(Boolean));
  }

  // A source's Author field (D-069): it goes through the redactor like any
  // text, except that a reviewed byline (table author_byline: a source and
  // the exact text of its Author field) prints as it is. → the text to
  // print as it stands, or null (print it through the redactor).
  var bylines = null, bylineN = -1;
  function byline(src) {
    var rows = store.rows('author_byline');
    if (!src || !src.author || !rows.length) return null;
    if (!bylines || bylineN !== rows.length) {
      var keyOf = new Map(store.rows('source').map(function (r) { return [r.source_id, r.key]; }));
      bylines = new Map(); bylineN = rows.length;
      rows.forEach(function (r) { bylines.set(keyOf.get(r.source_id) || r.source_key, String(r.author)); });
    }
    var a = String(src.author).trim();
    return bylines.get(src.key) === a ? a : null;
  }

  // Two held things with one name (round twenty, item B): which one a
  // sentence means. A person over a mission (one name for both): prose means the
  // person far more often, and "a character you have not met" tells less
  // than "a Chapter 3 mission". A place over a mission, for the same
  // reason. A chapter over the trophy named for it, a mission over its
  // trophy: the trophy is named for the thing, and prose means the thing.
  // Kinds not listed (a kind declared in data) come after, by type, then
  // by key: the order never depends on how many entries exist.
  var TIE_ORDER = ['character', 'faction', 'location', 'region', 'chapter', 'mission', 'trophy',
    'activity', 'collectible', 'weapon', 'vehicle', 'gear', 'item', 'media'];
  function tieRank(t) { var i = TIE_ORDER.indexOf(t); return i < 0 ? TIE_ORDER.length : i; }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function tieOrder(a, b) {
    return tieRank(a.entity.type) - tieRank(b.entity.type) || cmp(a.entity.type, b.entity.type) ||
      (a.alias ? 1 : 0) - (b.alias ? 1 : 0) || cmp(a.entity.key, b.entity.key);
  }
  // The sentence's own words first: "his mission X", "the optional job X".
  // The kind word right before the name (after any modifiers) picks the
  // held thing whose stand-in has that word for a head; that stand-in then
  // takes the kind word in, where the other would leave "the mission a
  // character you have not met". A kind word after the name ("X trophy")
  // does not pick: the first one's stand-in reads well before it ("a later
  // chapter trophy", "an unmet character's mission"). Otherwise TIE_ORDER.
  function tieBreak(form, text, s) {
    if (!form.alts) return form.held;
    var all = [form.held].concat(form.alts), before = text.slice(0, s).replace(/['"‘“]$/, '');
    for (var i = 0; i < all.length; i++) {
      var heads = standInOf(all[i].entity).heads;
      if (heads && new RegExp('(?:^|[^A-Za-z0-9])(?:' + heads + ')\\s+(?:' + MODIFIERS + '\\s+)*$', 'i').test(before)) return all[i];
    }
    return form.held;
  }

  function ensure() { if (redactor.stamp !== stamp) buildRedactor(); }

  function standInOf(e) {
    if (!redactor.siCache[e.key]) redactor.siCache[e.key] = makeStandIn(e);
    return redactor.siCache[e.key];
  }

  // A one-word name of a person or a group (round twenty, item C): does
  // this use mean them? Not when it is part of a longer name ("<Name> Harris",
  // a capitalised word after it that is not one of their
  // own names, and not a title such as "Uncle" or "Dr"); not after a kind word for something other than a
  // person ("the sitcom X", "the magazine X"); not a person's name used
  // with "the" and nothing after it ("in the <Name>:"); not a word the data
  // also uses in lower case, at a sentence's start, before an object ("<Name>
  // any store"). Lower case is never a name (accepts). Anything else, a
  // bare capitalised use included, is the person: when unsure, hold.
  var TITLE_WORD = /^(?:Mr|Mrs|Ms|Miss|Mx|Dr|Doc|Uncle|Aunt|Auntie|Cousin|Grandma|Grandpa|Mama|Papa|Officer|Agent|Detective|Det|Sheriff|Deputy|Sergeant|Sgt|Captain|Capt|Lieutenant|Lt|Chief|Judge|Coach|Senator|Mayor|Governor|Father|Brother|Sister|Saint|St|Big|Lil|Little|Old|Young|Baby|Lady|Lord|Sir|Don|Dona|King|Queen|Prince|Princess|DJ|MC|Professor|Prof|Boss|Señor|Senor|Señora|Senora)\.?$/;
  var OTHER_KIND = /(?:^|[^A-Za-z0-9])(?:sitcom|show|series|film|movie|song|album|track|band|magazine|book|novel|comic|card|cards|brand|label|store|shop|boat|yacht|dog|cat|horse|bar|club|restaurant|station|channel|game|app|website|site|street|road)\s+$/i;
  var BESIDE_PERSON = /^(?:Mission|Missions|Guide|Walkthrough|Location|Locations|Unlock|Unlocks|Quest|Questline|Story|Chapter|Contact|Character|Boss|Car|Cars|Requests?|Deliveries|Delivery|Jobs?|Side|Strand|Garage|House|Crew|Gang)$/;
  function titleCase(text) {
    var w = String(text).match(/[A-Za-z][A-Za-z'’]{3,}/g) || [];
    if (w.length < 3) return false;
    var up = w.filter(function (x) { return /^[A-Z]/.test(x); }).length;
    return up / w.length >= 0.6;
  }
  var VERB_OBJECT =/^\s+(?:a|an|the|any|every|some|all|it|them|him|her|this|that|these|those|stores?|shops?|people|criminals?|banks?|someone|anyone|everyone|one|two|three|four|five|six|seven|eight|nine|ten|\d[\d,]*)\b/;
  // A capitalised word beside a one-word name that can make a longer name
  // with it: a plain word ("Harris", "Funny"), not a word of any entry's
  // name or alias ("Jason" beside a held name is two people), not a title
  // or a function word ("Isn't", "Who Is"), not an acronym or a hyphenated
  // label ("SUV", "Drop-Offs"), not what belongs to a person ("Garage").
  var FUNCTION_WORD = /^(?:The|And|Or|But|Nor|Not|Is|Isn|Are|Was|Were|Has|Have|Had|Does|Did|Will|Can|Could|Would|Should|May|Might|Must|Who|Whom|Whose|Why|What|Which|How|Where|When|Then|Than|That|This|These|Those|There|Here|Of|In|On|At|By|For|With|From|To|Into|Onto|Over|Under|After|Before|As|If|Vs|Versus|Plus|Also|Only|Just|Meet|Call|Find|Ask|Help|Follow|Talk|Visit|Join)$/;
  var lowerCache = null;
  // Does the data write this word in lower case somewhere (an ordinary word)?
  function lowerWord(w) {
    if (!lowerCache) {
      lowerCache = Object.create(null);
      var add = function (t) { (String(t || '').match(/(?:^|[^A-Za-z0-9])[a-z][a-z]+/g) || []).forEach(function (x) { lowerCache[x.replace(/^[^a-z]+/, '')] = true; }); };
      store.claims().forEach(function (c) { add(c.text); add(c.detail); add(c.action); });
      store.entities().forEach(function (e) { add(e.summary); });
    }
    return !!lowerCache[String(w).toLowerCase()];
  }
  var nameWordCache = null;
  function plainNeighbour(w) {
    if (!nameWordCache) {
      nameWordCache = Object.create(null);
      store.entities().forEach(function (e) { wordsOf([e.name].concat(e.aliases || []).join(' ')).forEach(function (x) { nameWordCache[x] = true; }); });
    }
    return !nameWordCache[w.toLowerCase()] && !TITLE_WORD.test(w) && !FUNCTION_WORD.test(w) && !ADJUNCT.test(' ' + w.toLowerCase());
  }
  function personMeant(text, start, end, e) {
    var before = text.slice(0, start), after = text.slice(end), q;
    if (/^['’]s\b/.test(after)) return true; // "X's garage": the person
    // In title case ("Where to Find X Mission Walkthrough") a capital beside
    // the name says nothing: the longer-name readings are not used there.
    // Nor when the word beside it is what belongs to the person ("X Garage").
    // Read on the clause the name is in, without the name: between the
    // nearest line break, colon or semicolon on each side ("Vice Beach:
    // ...", a list of names "A; B; C").
    var ls = 0, le = text.length, di;
    ['\n', ':', ';'].forEach(function (d) {
      di = text.lastIndexOf(d, start - 1); if (di + 1 > ls) ls = di + 1;
      di = text.indexOf(d, end); if (di >= 0 && di < le) le = di;
    });
    var titled = titleCase(text.slice(ls, start) + ' ' + text.slice(end, le));
    // After the name, only a surname-like word: one the data never writes
    // in lower case ("Harris", "Nelson"; not "Medium", "Very"), possessive
    // or not ("Nelson's demo").
    if (!titled && (q = /^ ([A-Z][a-z]{2,})(?:['’]s)?(?![A-Za-z'’-])/.exec(after)) && plainNeighbour(q[1]) && !BESIDE_PERSON.test(q[1]) && !lowerWord(q[1])) return false;
    // A capitalised word before the name is not read as a longer name: an
    // ordinary word there is as often a step or a title named for the person
    // ("Defend <Name>") as another thing ("Funny <Name>"). Those that are not
    // the person are listed, after reading, in vocab not_this_person.
    if (OTHER_KIND.test(before)) return false;
    if (e.type === 'character' && /(?:^|[^A-Za-z0-9])(?:the|a|an)\s+$/i.test(before) && /^\s*(?:[,.;:!?)\]"”’]|$)/.test(after)) return false;
    // A verb: at a sentence's or a label's start ("Unlock: <Name> 50 stores").
    if ((isSentenceStart(before) || /:\s*$/.test(before)) && lowerWord(text.slice(start, end)) && VERB_OBJECT.test(after)) return false;
    return true;
  }

  // Does this match count as the name? (Case and "longer name" rules.)
  function accepts(text, m, form) {
    var hit = m[2], start = m.index + m[1].length, end = start + hit.length;
    // A one-word alias at the front of a longer name ("Tommy Vercetti") is
    // not this thing. Its own other names ("Tommy Caminos") still count.
    if (form.single && form.held.alias) {
      var next = /^\s+([A-Z][A-Za-z]+)/.exec(text.slice(end));
      if (next && wordsOf(form.held.entity.name).indexOf(next[1].toLowerCase()) < 0 &&
          !(form.held.entity.aliases || []).some(function (a) { return wordsOf(a).indexOf(next[1].toLowerCase()) >= 0; })) return false;
    }
    if (form.single && ONE_WORD_TYPES[form.held.entity.type] && !personMeant(text, start, end, form.held.entity)) return false;
    if (hit === form.held.name || hit === bareOf(form.held.name)) return true;
    if (form.single) return /^[A-Z]/.test(hit); // "pipework" is a word, not a mission
    // Two words or more, in any case, as long as it reads as a name: a
    // capital that is not only there because a sentence starts here.
    var caps = (hit.match(/[A-Z]/g) || []).length;
    var atStart = /(^|[.!?:\n]\s*|^\W*)$/.test(text.slice(0, start));
    return !(caps === 0 || (caps === 1 && atStart && /^[A-Z]/.test(hit)));
  }

  // A period after one of these does not end a sentence: "Kaidi Tatham ft.
  // Bembe Segue", "Mr. Groove", "Op. 27" (the radio lists, round twenty-four).
  var ABBREV_END = /(?:^|[^A-Za-z0-9])(?:ft|feat|Mr|Mrs|Ms|Dr|St|No|Op|Pt|vs|Vol|Jr|Sr)\.$/;
  function abbrevAt(text, i) { return text.charAt(i) === '.' && ABBREV_END.test(text.slice(Math.max(0, i - 6), i + 1)); }
  function sentenceBounds(text) {
    var out = [], re = /[.!?]["”’')\]]?\s+(?=["“'‘(\[]?[A-Z0-9$])/g, at = 0, m;
    while ((m = re.exec(text))) {
      if (abbrevAt(text, m.index)) continue;
      out.push([at, m.index + m[0].length]); at = m.index + m[0].length;
    }
    out.push([at, text.length]);
    return out;
  }

  function isSentenceStart(out) {
    var m = /[.!?]["”’')\]]?\s+["“'‘(\[]?$/.exec(out);
    return /^[\s"“'‘(\[]*$/.test(out) || (!!m && !abbrevAt(out, m.index)) || /\n\s*$/.test(out);
  }

  // Find every held name in the text, with the span it will replace.
  function findUnits(text) {
    var units = [], m, guard = [];
    if (redactor.protect) {
      redactor.protect.lastIndex = 0;
      while ((m = redactor.protect.exec(text))) guard.push([m.index + m[1].length, m.index + m[0].length]);
    }
    if (redactor.streetRe) {
      redactor.streetRe.lastIndex = 0;
      while ((m = redactor.streetRe.exec(text))) { guard.push([m.index + m[1].length, m.index + m[0].length]); redactor.streetRe.lastIndex = m.index + m[0].length; }
    }
    // A guard spares only what lies inside a protected name (UX-108): a held
    // name that wholly holds a protected one and is longer than it spells
    // more than the open name does ("<bank> <open region>" over the region
    // whose name holds a held one) and is redacted whole. One that only
    // crosses a protected name is spared, as before.
    var inGuard = function (s, e) {
      return guard.some(function (g) { return s < g[1] && e > g[0] && !(s <= g[0] && e >= g[1] && e - s > g[1] - g[0]); });
    };
    if (redactor.re) {
      redactor.re.lastIndex = 0;
      while ((m = redactor.re.exec(text))) {
        var form = redactor.forms[formKey(m[2])];
        var s = m.index + m[1].length, e = s + m[2].length;
        if (!form || inGuard(s, e) || !accepts(text, m, form)) { redactor.re.lastIndex = s + 1; continue; }
        // Two names overlap ("the Guardia Brothers FRA": a group, and a
        // weapon named after it): the one that reaches further is the name.
        for (;;) {
          redactor.re.lastIndex = s + 1;
          var m2 = redactor.re.exec(text);
          if (!m2) break;
          var s3 = m2.index + m2[1].length, e3 = s3 + m2[2].length, f3 = redactor.forms[formKey(m2[2])];
          if (s3 >= e || e3 <= e || !f3 || inGuard(s3, e3) || !accepts(text, m2, f3)) break;
          m = m2; form = f3; s = s3; e = e3;
        }
        var pick = tieBreak(form, text, s);
        units.push({ s: s, e: e, form: form, entity: pick.entity, si: standInOf(pick.entity) });
        redactor.re.lastIndex = e;
      }
    }
    if (redactor.nameRe) {
      redactor.nameRe.lastIndex = 0;
      while ((m = redactor.nameRe.exec(text))) {
        var s2 = m.index + m[1].length, e2 = s2 + m[2].length;
        if (units.some(function (u) { return s2 < u.e && e2 > u.s; })) continue;
        var si = nameStandIns[m[2]];
        units.push({ s: s2, e: e2, si: si, entity: store.entity(si.key), fixed: true, label: m[2] });
      }
    }
    units.sort(function (a, b) { return a.s - b.s; });
    // Widen each span to take in the words around the name that the stand-in replaces.
    units.forEach(function (u) {
      var si = u.si, before = text.slice(0, u.s), after = text.slice(u.e), q;
      // A stand-in that names its chapter swallows the same chapter said again
      // after it: "a Chapter 4 side mission in Chapter 4".
      var sameCh = si.chapter && si.full.indexOf('Chapter ' + si.chapter) >= 0 ?
        new RegExp('^\\s+(?:in|during)\\s+Chapter\\s+' + si.chapter + '(?![0-9])(?=\\s*[,.;:!?)]|\\s*$)') : null;
      if (u.fixed) {
        // A label from vis.name that a view put after a type word: "the mission A Chapter 4 mission".
        var kindF = new RegExp('(^|[^A-Za-z0-9])((?:(?:the|a|an|this|that)\\s+)?(?:' + MODIFIERS + '\\s+)*(?:' + si.heads + ')\\s+)$', 'i').exec(before);
        if (kindF) u.s -= kindF[2].length;
        if (sameCh && (q = sameCh.exec(after))) u.e += q[0].length;
        u.mode = 'full';
        return;
      }
      // Quotation marks around the name.
      if (/['"‘“]$/.test(before) && /^['"’”]/.test(after)) { u.s--; u.e++; before = text.slice(0, u.s); after = text.slice(u.e); }
      // Possessive.
      if ((q = /^['’]s\b/.exec(after))) { u.poss = true; u.e += q[0].length; after = text.slice(u.e); }
      // A person, group or place used to name what belongs to it: "X garage",
      // "X strand" read as "an unmet group's garage".
      else if (ADJUNCT_TYPES[si.type] && ADJUNCT.test(after)) u.poss = true;
      else if (THING_ADJUNCT_TYPES[si.type] && THING_ADJUNCT.test(after)) u.poss = true;
      // A weapon's kind after its name ("X shotgun", "X bolt-action rifle")
      // becomes the stand-in's noun: "a shotgun from later in the story".
      if (!u.poss && si.type === 'weapon' && (q = WEAPON_KIND.exec(after))) {
        u.e += q[0].length; after = text.slice(u.e);
        u.kindNoun = q[1].replace(/\b(smg|lmg)\b/gi, function (w) { return w.toUpperCase(); }).replace(/^[A-Z](?=[a-z])/, function (w) { return w.toLowerCase(); });
      }
      // The thing's own kind after the name: "X trophy", "X mission".
      if (!u.poss && !u.kindNoun &&(q = new RegExp('^\\s+(?:' + si.heads + ')\\b', 'i').exec(after)) && !si.proper) { u.e += q[0].length; after = text.slice(u.e); }
      // A repeated chapter: "X (Chapter 4)".
      if (si.chapter && (q = new RegExp('^\\s*\\(\\s*Chapter\\s+' + si.chapter + '\\s*\\)').exec(after))) { u.e += q[0].length; }
      else if (sameCh && (q = sameCh.exec(after))) { u.e += q[0].length; }
      // "X is the point of no return": the stand-in must not say it twice.
      if (si.noun === 'point of no return' && /^\s+(?:is|was|marks|acts as)\s+(?:the|its|this chapter's|the chapter's)\s+point of no return\b/i.test(text.slice(u.e))) u.plain = true;
      // The kind named before it: "the Chapter 2 mission X", "the optional job X".
      var kind = new RegExp('(^|[^A-Za-z0-9])((?:(?:the|a|an|this|that)\\s+)?(?:' + MODIFIERS + '\\s+)*(?:' + si.heads + ')\\s+)$', 'i').exec(before);
      if (kind) { u.s -= kind[2].length; u.mode = 'full'; return; }
      var det = DETERMINER.exec(before);
      // "that" straight before a name is a relative or a conjunction ("the
      // man that X hired", "that X was there"), not a determiner: a common
      // stand-in keeps its own article, and "that" stays. A proper stand-in
      // ("that mission") still takes the writer's word's place, and so does
      // a capitalised "That" opening a sentence, which may be either.
      if (det && !si.proper && det[2] === 'that' && /^\s+$/.test(det[3]) && /[A-Za-z,]\s+$/.test(before.slice(0, before.length - det[2].length - det[3].length))) det = null;
      if (det && !si.proper) {
        u.mode = 'bare';
        // "a"/"an" directly before: put it right for the stand-in.
        if (/^an?$/i.test(det[2]) && /^\s+$/.test(det[3])) { u.s -= det[2].length + det[3].length; u.reArticle = det[2]; }
        return;
      }
      if (det && si.proper) { u.s -= det[2].length + det[3].length; }
      u.mode = 'full';
    });
    // Spans that now overlap: keep the first.
    var kept = [];
    units.forEach(function (u) { if (!kept.length || u.s >= kept[kept.length - 1].e) kept.push(u); });
    return kept;
  }

  function withNoun(si, noun) {
    var c = Object.create(si);
    c.noun = noun; c.nouns = noun + 's';
    c.bare = (si.pre ? si.pre + ' ' : '') + noun + si.post;
    c.full = (si.definite ? 'the' : articleFor(c.bare)) + ' ' + c.bare;
    c.possForm = null; c.poss = c.full + '\'s';
    return c;
  }

  function phraseOf(u, repeat) {
    var si = u.kindNoun ? withNoun(u.si, u.kindNoun) : u.si;
    if (u.fixed) return si.full;
    if (u.plain && !repeat && !u.poss) {
      var pm = si.pre + ' mission';
      return u.mode === 'bare' ? pm : articleFor(pm) + ' ' + pm;
    }
    if (repeat) return (u.mode === 'bare' ? '' : 'that ') + si.noun + (u.poss ? '\'s' : '');
    if (u.mode === 'bare') {
      var b = u.poss ? (si.possForm ? si.possForm.replace(/^an? /, '') : si.bare + '\'s') : si.bare;
      if (u.reArticle) { var a = articleFor(b); return (/^A/.test(u.reArticle) ? capFirst(a) : a) + ' ' + b; }
      return b;
    }
    return u.poss ? si.poss : si.full;
  }

  /* ---------- chapter numbers ahead of the reader (D-057, round seventeen) ---------- */

  // At ceiling 0 a reader is told nothing about the story ahead, and a
  // chapter number later than their own is itself a fact about it ("the
  // vaults open in Chapter 4"). So on an open page such a number is not
  // printed: "a later chapter", "later chapters", "Later" in a kicker.
  // Chapter 1 is never ahead: every reader is at it or past it.
  // At ceiling 1 the reader may read up to their horizon, so only a number
  // past the horizon is held (adopted with the list-grammar fix).
  // Above ceiling 1, and for a reader who has finished, nothing changes.
  var CH_AT_CEILING_1 = true;
  function chapterBound() {
    if (revealDepth > 0 || state.stage === 'finished') return 99;
    if (state.ceiling === 1 && CH_AT_CEILING_1) return Math.max(horizonLimit(), 1);
    if (state.ceiling !== 0) return 99;
    return Math.max(ownChapter(), 1);
  }
  function chapterShown(n) { return !n || +n <= chapterBound(); }

  // The story has five chapters: "Chapter 4 and 7 in Chapter 5" is a count.
  var CH_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  var CH_ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
  var CH_N = '(?:[1-5]|one|two|three|four|five)';
  var CH_WORD = '(?:[Cc]hapters?|Ch\\.?)';
  var CH_JOIN = '(?:\\s*(?:,\\s*(?:and\\s+|or\\s+)?|\\s(?:to|through|and|or|&)\\s|\\s*[–—-]\\s*)\\s*(?:' + CH_WORD + '\\s*)?' + CH_N + '\\b)';
  var CH_RE = new RegExp('(\\b(?:[Mm]id|[Ee]arly|[Ll]ate)(?:-|\\s+(?:in\\s+)?))?' +
    '(\\b(?:[Tt]he|[Aa]n?|[Tt]his|[Tt]hat|[Ee]ach|[Ee]very)\\s+)?' +
    '(?:(' + CH_WORD + ')\\s*(' + CH_N + ')\\b((?:' + CH_JOIN + ')*)' +
    '|\\b(first|second|third|fourth|fifth)\\s+([Cc]hapters?)\\b)' +
    '([\'’]s)?', 'g');
  // Words that follow a chapter used as a modifier: "the Chapter 3 heist".
  var CH_NOUN = /^\s+(?:side\s+|story\s+|main\s+|optional\s+|final\s+|last\s+|first\s+|big\s+|early\s+|late\s+)?(?:missions?|heists?|jobs?|rewards?|cars?|vehicles?|guns?|weapons?|garages?|homes?|houses?|safehouses?|contacts?|strands?|gangs?|fences?|unlocks?|content|sets?|collectibles?|points?|finale|ending|cutoff|cut-off|boss|lawyer|fee|events?|activit(?:y|ies)|robber(?:y|ies)|tasks?|quests?|trophy|trophies|tier|balance|money|cash|pay|payouts?|stash|tips|deadline|timer|vault|vaults|business(?:es)?|properties|property|shops?|stores?|clubs?|races?|parts?|section|areas?|map|region|chase|club)\b/i;
  var CH_PREP = /\b(?:in|by|until|till|from|before|after|at|during|through|of|to|into|since|on|past|beyond|around|near|for|with|about|across|throughout|than|as|reach|reaching|reached|start|starts|starting|started|end|ends|finish|finishing|finished|enter|entering|complete|completing|completed|unlocks?|opens?|until)\s+$/i;

  // Words after a chapter number that show it is a noun, not a modifier.
  var CH_FUNC = /^(?:on|onward|onwards|and|or|to|of|in|is|was|were|are|be|been|you|it|its|for|with|at|by|from|as|that|which|when|while|if|so|but|then|itself|ends?|ended|starts?|started|begins?|began|opens?|opened|closes?|closed|unlocks?|unlocked|brings?|comes?|came|has|had|have|will|can|could|may|might|does|did|do|the|a|an|before|after|until|only|too|also|alone|itself|there|here|unless|because|where|nor|once|though|although|even|yet|now|again|instead|onward)$/i;

  // A number joined to a chapter number is another chapter only in a real
  // list or range: "Chapters 3 and 4", "Chapter 3 or 4", "Chapters 2 to 4",
  // "Chapter 3, 4 and 5". "Chapter 1, and five more open later" is a chapter
  // and a count. The joined parts are read in order and the first that fails
  // ends the expression; what follows it, its comma included, stays as written.
  //  - after a comma and "and"/"or", only a digit that ends the list
  //    ("Chapter 3, 4, and 5." is a list; "Chapter 1, and 2 players" is not);
  //  - otherwise a part that names the chapter again ("or Chapter 4") is one,
  //    and so is a digit: the notes write chapters in digits and counts in
  //    words, and when unsure the number is held ("Chapter 1 and 3 pages");
  //  - a number word is one only after "Chapters" and not before a further
  //    word ("Chapters two and three" is a list; "Chapters 1 and 2, and five
  //    more" ends at the 2); after the singular "Chapter"/"Ch", never.
  // When a part fails, the chapter number before it is still read (and held
  // if it is ahead); the part itself is left alone.
  var CH_WORD_RE = new RegExp(CH_WORD);
  function chapterFollow(s) {
    if (/^(?:\s*$|\s*[^\w\s])/.test(s)) return 'end';
    var w = (s.match(/^\s+([A-Za-z][\w'’-]*)/) || [])[1];
    if (!w) return 'other';
    if (CH_FUNC.test(w)) return 'func';
    return CH_NOUN.test(s) ? 'noun' : 'other';
  }
  function chapterJoinOk(p, plural, follow) {
    var digit = /[1-5]$/.test(p), f = chapterFollow(follow);
    // ", and …" / ", or …" opens a new clause; it continues the list only
    // when the list ends there ("Chapter 3, 4, and 5."). A chapter named
    // after it ("…until Chapter 2, and Chapter 1's story…") is read on its own.
    if (/^\s*,\s*(?:and|or)\s/.test(p)) return digit && !CH_WORD_RE.test(p) && (f === 'end' || (plural && f !== 'other'));
    if (CH_WORD_RE.test(p) || digit) return true;
    return plural && f !== 'other';
  }

  function laterChapters(text) {
    var bound = chapterBound();
    if (bound >= 99 || typeof text !== 'string' || !/hapter|Ch\.?\s*\d/.test(text)) return text;
    var res = '', from = 0, g;
    CH_RE.lastIndex = 0;
    while ((g = CH_RE.exec(text))) {
      var at = g.index, rep = chapterRewrite(g, text, bound);
      res += text.slice(from, at) + rep.out;
      from = at + rep.len;
      CH_RE.lastIndex = from > at ? from : at + 1;
    }
    return from ? res + text.slice(from) : text;
  }

  // A note's key printed in prose ("tips (ch4-m20-tip, the-missing-link-choice)")
  // is an address, and the name rule for addresses applies: a key that spells
  // a held name or a later chapter's number is held. Round nineteen: a
  // history row printed four such keys to a Chapter 1 reader.
  var KEY_RE = /(^|[\s(\[,;"\u201c\u2018])((?:[a-z][a-z-]*\.)?[a-z0-9]+(?:-[a-z0-9]+)+)(?=[\s)\],;:!?"\u201d\u2019]|\.(?:\s|$)|$)/g;
  var KEY_STANDIN = 'a note further on';
  function keyHeld(k) {
    var bound = chapterBound(), w = k.split(/[^a-z0-9]+/);
    // Prose has its own hyphened words ("bank-robbery guides"): an undotted
    // token is read as a key only from three words up, or with a chapter word.
    var dotted = k.indexOf('.') > 0, chWord = w.some(function (x) { return /^(?:ch|chapters?)[1-5]?$/.test(x); });
    if (!dotted && !chWord && w.length < 3) return false;
    for (var i = 0; i < w.length; i++) {
      var glued = w[i].match(/^(?:ch|chapters?)([1-5])$/);
      if (glued && +glued[1] > bound) return true;
      if (/^chapters?$/.test(w[i]) && /^[1-5]$/.test(w[i + 1] || '') && +w[i + 1] > bound) return true;
    }
    return spellsHeld(k);
  }
  function heldKeys(text) {
    if (typeof text !== 'string' || text.indexOf('-') < 0) return text;
    // A string that is only a key is an address or an attribute, not prose:
    // links are held by the link rule, and rewriting one would break it.
    if (/^(?:[a-z][a-z-]*\.)?[a-z0-9]+(?:-[a-z0-9]+)+$/.test(text)) return text;
    KEY_RE.lastIndex = 0;
    var out = text.replace(KEY_RE, function (m, pre, k) { return keyHeld(k) ? pre + KEY_STANDIN : m; });
    if (out === text) return out;
    return out.replace(/a note further on(?:,? (?:and |or )?a note further on)+/g, 'notes further on');
  }
  function inProse(text) { return heldKeys(chapterBound() < 99 ? laterChapters(text) : text); }

  function chapterRewrite(g, whole, bound) {
    var m = g[0], pre = g[1], det = g[2], word = g[3], n0 = g[4], rest = g[5], ord = g[6], ordWord = g[7], poss = g[8], at = g.index;
    var keep = function (s) { return { out: s, len: s.length }; };
    var res = (function () {
      var before = whole.slice(0, at);
      // A key or address ("/chapter/3", "#Chapter3") is not prose.
      if (!pre && !det && /[\/:#._]$/.test(before)) return keep(m);
      var nums = [];
      if (ord) nums.push(CH_ORD[ord.toLowerCase()]);
      else {
        var num = function (s) { s = s.toLowerCase(); return CH_NUM[s] || +s; };
        nums.push(num(n0));
        var plural0 = /s$/i.test(word);
        var restAt = at + m.length - (poss || '').length - (rest || '').length;
        var joinRe = new RegExp(CH_JOIN, 'g'), p, used = 0;
        while (rest && (p = joinRe.exec(rest))) {
          var partEnd = p.index + p[0].length;
          if (!chapterJoinOk(p[0], plural0, whole.slice(restAt + partEnd))) break;
          var v = num(p[0].match(new RegExp(CH_N + '\\b$'))[0]);
          var last = nums[nums.length - 1];
          if (/to|through|[–—-]/.test(p[0]) && v > last) for (var k = last + 1; k < v; k++) nums.push(k);
          nums.push(v);
          used = partEnd;
        }
        if (rest && used < rest.length) {
          // The expression ends before the part that failed: no possessive.
          m = m.slice(0, restAt - at + used);
          rest = rest.slice(0, used);
          poss = undefined;
        }
      }
      if (nums.every(function (v) { return v <= bound; })) return m;
      var known = nums.filter(function (v) { return v <= bound; });
      var after = whole.slice(at + m.length);
      var startS = !pre && !det && /(?:^|[.!?:]\s+|\n\s*)$/.test(before);
      // Used as a modifier ("the Chapter 3 heist", "Optional Chapter 2 work",
      // "Chapter 2 mission X" opening a sentence) or as a noun ("in Chapter 4",
      // "Chapter 3 brings…").
      var nextWord = (after.match(/^\s+([A-Za-z][\w'’-]*)/) || [])[1] || '';
      var modifies = !!nextWord && !CH_FUNC.test(nextWord);
      var attributive = !poss && modifies && (pre ? !/in\s+$/i.test(pre) && CH_NOUN.test(after) :
        !!det || (!CH_PREP.test(before) && (!startS || CH_NOUN.test(after))));
      // A source named before its chapter ("Beebom Chapter 4 (2 Dec): …").
      var named = !pre && !det && !attributive && !poss && !startS && !CH_PREP.test(before) && /\b[A-Z][\w'’$]*\s+$/.test(before);
      var out;
      if (known.length) {
        var k0 = known[0], k1 = known[known.length - 1];
        var head = (k0 === k1 ? 'Chapter ' + k0 : 'Chapters ' + k0 + (k1 === k0 + 1 ? ', ' : ' to ') + k1) + ' and later';
        out = (pre || '') + (det || '') + head + (poss ? ' chapters\'' : '');
        if (!det && startS) out = capFirst(out);
        return out;
      }
      var plural = nums.length > 1 || /s$/i.test(word || ordWord || '');
      if (attributive) {
        var d = det ? (/^an?\s/i.test(det) ? det.replace(/^(a)n?/i, '$1') : det) : '';
        out = (pre ? pre.replace(/\s+in\s+$/i, ' ') : '') + d + 'later-chapter';
      } else if (poss) {
        out = plural ? 'later chapters\'' : 'a later chapter\'s';
      } else {
        out = plural ? 'later chapters' : 'a later chapter';
        // "on Chapter 4 complete" (when it is finished) → "on finishing a later chapter"
        var done = /^\s+complete\b/.exec(after);
        if (done && /\bon\s+$/.test(before)) return { out: 'finishing ' + out, len: m.length + done[0].length };
        if (named) out = 'in ' + out;
        // "later in Chapter 3" → "later in the story", not "later in a later chapter"
        if (!pre && !det && /\blater,?\s+in\s+$/i.test(before)) out = 'the story';
        // "mid-Chapter 3" → "partway through a later chapter"
        if (pre) out = (/^mid/i.test(pre) ? 'partway through ' : /^early/i.test(pre) ? 'early in ' : 'late in ') + out;
      }
      if (/^[A-Z]/.test(pre || det || '') || (!pre && !det && startS)) out = capFirst(out);
      return out;
    })();
    return typeof res === 'string' ? { out: res, len: m.length } : res;
  }

  function unitKey(u) { return u.fixed ? 'label:' + u.label : u.entity.key; }

  // An alias that would print a held name whole becomes the open thing's
  // own name (see buildRedactor), before anything else is read.
  function unalias(text) {
    if (revealDepth > 0 || state.stage === 'finished' || typeof text !== 'string' || text.length < 2) return text;
    ensure();
    if (!redactor.aliasRe) return text;
    redactor.aliasRe.lastIndex = 0;
    return text.replace(redactor.aliasRe, function (m, pre, a) { return pre + (redactor.aliasTo[formKey(a)] || a); });
  }

  function redactInfo(text) {
    var t = unalias(text);
    var info = redactInfoOf(t);
    if (t !== text) info.changed = true;
    return info;
  }

  function redactInfoOf(text) {
    var info = { text: text, changed: false, standIns: 0, held: 0, sentences: 0, onlyStandIns: false, spans: [] };
    if (revealDepth > 0 || state.stage === 'finished' || typeof text !== 'string' || text.length < 2) return info;
    var units = [];
    ensure();
    if (redactor.re || redactor.nameRe) units = findUnits(text);
    if (!units.length) {
      info.text = inProse(text);
      info.changed = info.text !== text;
      return info;
    }
    // A boundary inside a held name ("Spin On This! (Tyrone)") is not one.
    var bounds = [];
    sentenceBounds(text).forEach(function (b) {
      var prev = bounds[bounds.length - 1];
      if (prev && units.some(function (u) { return u.s < b[0] && u.e >= b[0] - 1; })) prev[1] = b[1];
      else bounds.push(b.slice());
    });
    info.sentences = bounds.length;
    var out = '', at = 0, firstSeen = Object.create(null);
    bounds.forEach(function (b) {
      var inS = units.filter(function (u) { return u.s >= b[0] && u.s < b[1]; });
      if (!inS.length) return;
      // Same kind, side by side: "X and Y" → "two Chapter 4 missions".
      var groups = [];
      inS.forEach(function (u) {
        var g = groups[groups.length - 1];
        var gap = g ? text.slice(g.units[g.units.length - 1].e, u.s) : null;
        if (g && !u.poss && !u.fixed && !g.units[0].fixed && !u.si.proper && !g.units[0].poss && g.units[0].si.bare === u.si.bare && g.units[0].entity !== u.entity &&
            /^\s*(?:,\s*(?:and\s+|or\s+)?|,?\s+(?:and|or)\s+)$/.test(gap)) {
          g.units.push(u);
          if (/\bor\b/.test(gap)) g.either = true;
        } else {
          groups.push({ units: [u], either: false });
        }
      });
      var distinct = Object.create(null), count = 0;
      groups.forEach(function (g) {
        if (g.units[0].si.proper) return; // "Chapter 4" reads as ordinary text
        var k = g.units.map(unitKey).join('+');
        if (!distinct[k]) { distinct[k] = true; count++; }
      });
      if (count >= 2) {
        // Still two things held in one sentence: hold the sentence.
        out += text.slice(at, b[0]) + HELD_LINE + (/\s$/.test(text.slice(b[0], b[1])) ? ' ' : '');
        at = b[1];
        info.held++;
        return;
      }
      groups.forEach(function (g) {
        var first = g.units[0], last = g.units[g.units.length - 1], repeat = false;
        var key = g.units.map(unitKey).join('+');
        var phrase;
        if (g.units.length > 1) {
          phrase = first.si.plural(g.units.length, g.either);
        } else {
          var repeat = !!firstSeen[key] && !first.si.proper;
          phrase = phraseOf(first, repeat);
        }
        firstSeen[key] = true;
        out += text.slice(at, first.s);
        // "three that group's safe codes" → "three of that group's safe codes"
        if (repeat && first.poss && /\b(?:\d+|two|three|four|five|six|several|some|all|both|many)\s+$/i.test(out)) phrase = 'of ' + phrase;
        if (isSentenceStart(out)) phrase = capFirst(phrase);
        else if (first.fixed && /^(A|An|The) /.test(phrase)) phrase = phrase.charAt(0).toLowerCase() + phrase.slice(1);
        // `ref` marks a back-reference ("that mission"), not a second stand-in.
        info.spans.push({ start: out.length, end: out.length + phrase.length, key: key, ref: g.units.length === 1 && !!repeat });
        out += phrase;
        at = last.e;
        info.standIns++;
      });
    });
    out += text.slice(at);
    // A capitalised stand-in from vis.name that now sits mid-sentence was handled
    // above; the only thing left to say is whether anything else is left.
    var rest = out;
    info.spans.slice().reverse().forEach(function (sp) { rest = rest.slice(0, sp.start) + ' ' + rest.slice(sp.end); });
    rest = rest.split(HELD_LINE).join(' ');
    info.onlyStandIns = !/[A-Za-z]{3,}/.test(rest.replace(/\b(the|and|or|of|in|at|to|by|from|after|before|with|for|on|its|this|that|then|gone|done)\b/gi, ' '));
    // Chapter numbers ahead of the reader, in the text and in its stand-ins.
    // Keys in the text that spell what is held (heldKeys).
    {
      var rebuilt = '', pos = 0;
      info.spans.forEach(function (sp) {
        rebuilt += inProse(out.slice(pos, sp.start));
        var phrase = inProse(out.slice(sp.start, sp.end));
        // A stand-in rewritten on its own reads as if it opened a sentence
        // ("through A later chapter"): mid-sentence it takes a small letter.
        if (phrase !== out.slice(sp.start, sp.end) && !isSentenceStart(rebuilt)) phrase = phrase.replace(/^(A|Later)\b/, function (w) { return w.toLowerCase(); });
        pos = sp.end;
        sp.start = rebuilt.length; rebuilt += phrase; sp.end = rebuilt.length;
      });
      out = rebuilt + inProse(out.slice(pos));
    }
    info.changed = out !== text;
    info.text = out;
    return info;
  }

  function redact(text) { return redactOf(unalias(text)); }

  function redactOf(text) {
    if (revealDepth > 0 || state.stage === 'finished' || typeof text !== 'string' || text.length < 2) return text;
    ensure();
    if (!redactor.re && !redactor.nameRe) return inProse(text);
    redactor.re && (redactor.re.lastIndex = 0);
    var hit = (redactor.re && redactor.re.test(text));
    if (!hit && redactor.nameRe) { redactor.nameRe.lastIndex = 0; hit = redactor.nameRe.test(text); }
    if (!hit) return inProse(text);
    return redactInfo(text).text;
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
    ensure();
    return redactor.names.slice();
  }

  // Search: may an open hit be returned for the words the reader typed?
  // Narrowly (round twenty-two, the overseer's ruling): not when
  //  (a) a word the reader typed is, as a whole word (or a run of whole
  //      words), a held name or held alias of a person, group or place
  //      (character, faction, location): not a prefix of one, and not a word
  //      inside a mission title or a trophy name, and not a one-word name
  //      the data also writes as an ordinary lower-case word ("rob"); and
  //  (b) the hit matched the query through nothing else: every query word it
  //      matched is such a word, matched literally (exact, alias or phrase;
  //      not a stem, synonym, typo fix or prefix), and the hit, as this
  //      reader sees it, prints none of those words. It was
  //      found through an alias left out, or text or asks where the name is
  //      stood in, and would tell the reader the name is real and where it
  //      leads.
  // Anything else the reader may see stays. `terms` are store.query's terms
  // ({ word, ... }); `h` is the hit ({ matched: [term index], via: {index:
  // how} }). A hit without `matched` (a mention) is read as matching every
  // term literally.
  function foldWords(t) {
    var x = String(t || '').toLowerCase();
    if (x.normalize) x = x.normalize('NFKD').replace(/[̀-ͯ]/g, '');
    return x.replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  }
  var HIT_TYPES = { character: true, faction: true, location: true };
  var LITERAL = { exact: true, alias: true, phrase: true };
  var hitCache = { stamp: -1, forms: null, seen: null };
  // Words the data's own prose writes in lower case, as ordinary words ("rob
  // a store", "a lucky shot"); not the asks, which are written in lower case
  // throughout. A one-word held name that is one of them does
  // not tell us the reader typed the person: it is not a held form here.
  var lowerWords = null;
  function ordinaryWords() {
    if (lowerWords) return lowerWords;
    lowerWords = Object.create(null);
    var add = function (t) { String(t || '').replace(/(^|[^A-Za-z0-9'])([a-z][a-z]+)(?![A-Za-z0-9])/g, function (m, a, w) { lowerWords[w] = true; return m; }); };
    store.claims().forEach(function (c) { add(c.text); add(c.detail); add(c.action); });
    store.entities().forEach(function (e) { add(e.summary); });
    return lowerWords;
  }
  function heldForms() {
    ensure();
    if (hitCache.stamp !== stamp) {
      var f = Object.create(null), ord = ordinaryWords();
      heldNames().forEach(function (n) {
        if (!HIT_TYPES[n.type]) return;
        var w = foldWords(n.name);
        if (w.length === 1 && ord[w[0]]) return;
        if (w.length && w.join(' ').length >= 3) f[w.join(' ')] = w;
      });
      hitCache = { stamp: stamp, forms: Object.keys(f).map(function (k) { return f[k]; }), seen: Object.create(null) };
    }
    return hitCache.forms;
  }
  // → the indexes of the query terms that make up, as whole words, a held
  // form (a run of consecutive terms for a name of more than one word).
  function heldTermIndexes(terms) {
    var words = terms.map(function (t) { var w = foldWords(t && t.word); return w.length === 1 ? w[0] : (w.length ? w.join(' ') : ''); });
    var out = Object.create(null);
    heldForms().forEach(function (form) {
      for (var i = 0; i + form.length <= words.length; i++) {
        var ok = true;
        for (var j = 0; j < form.length && ok; j++) ok = words[i + j] === form[j];
        if (!ok && form.length > 1 && words[i] === form.join(' ')) { out[i] = true; continue; }
        if (ok) for (var k = 0; k < form.length; k++) out[i + k] = true;
      }
    });
    return out;
  }
  function hitPrints(obj, kind) {
    var ck = kind + ':' + obj.key, seen = hitCache.seen[ck];
    if (seen) return seen;
    // What the hit and its page print, read as the index reads them: an
    // entry's name, the aliases it may show, its summary, facts, levels,
    // rows and missable note, and the names of the open entries it links
    // (its chips: "Found here"); a note's text, detail, readable action and
    // the open entries it links, with their regions; a dispute's question
    // and its open notes. A held entry's name is never among them.
    var openNames = function (k) {
      var e = store.entity(k);
      return e && visEntity(e).open ? [e.name].concat((e.aliases || []).filter(function (a) { return redact(a) === a; })) : [];
    };
    // A row's string: an entry's key prints as that entry's name, and only
    // when it is open; a note's key prints nothing; anything else as written.
    var strings = function (v, out) {
      if (typeof v === 'string') {
        if (/^[a-z][a-z0-9-]*:[a-z0-9-]+$/.test(v) && store.entity(v)) Array.prototype.push.apply(out, openNames(v));
        else if (!(/^[a-z][a-z0-9-]*\.[a-z0-9-]+$/.test(v) && store.claim(v))) out.push(redact(v));
      }
      else if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { strings(v[k], out); });
      return out;
    };
    var claimParts = function (c) {
      return [redact(c.text || ''), redact(c.detail || ''), c.action && actionReadable(c) ? redact(c.action) : '']
        .concat.apply([], (c.entities || []).map(function (k) {
          var e = store.entity(k), reg = e && e.sub && e.sub.region;
          return openNames(k).concat(reg && openNames(reg).length && openNames(k).length ? openNames(reg) : []);
        }));
    };
    var entityParts = function (e) {
      var out = [e.name].concat((e.aliases || []).filter(function (a) { return redact(a) === a; }), [redact(e.summary || '')]);
      (e.facts || []).forEach(function (x) { out.push(redact(String(x.label || '') + ' ' + (x.value == null ? '' : x.value))); });
      (e.levels || []).forEach(function (x) { out.push(redact(String(x.name || '') + ' ' + (x.effect || ''))); });
      if (e.missable) out.push(redact(String(e.missable.note || '') + ' ' + (e.missable.recoverHow || '')));
      strings(e.sub || {}, out);
      (e.out || []).forEach(function (r) { out = out.concat(openNames(r.to)); });
      (e.in || []).forEach(function (r) { out = out.concat(openNames(r.from)); });
      return out;
    };
    var parts = kind === 'entity'
      ? (visEntity(obj).open ? entityParts(obj) : [])
      : kind === 'claim' ? claimParts(obj)
      : [redact(obj.question || '')].concat.apply([redact(obj.question || '')], (obj.claims || []).map(function (k) {
        var c = store.claim(k); return c && visClaim(c).open ? claimParts(c) : [];
      }));
    var set = Object.create(null);
    foldWords(parts.join(' ')).forEach(function (w) { set[w] = true; });
    return (hitCache.seen[ck] = set);
  }
  function hitAnswers(obj, kind, terms, h) {
    if (state.stage === 'finished' || !obj || !terms || !terms.length) return true;
    if (kind !== 'entity' && kind !== 'claim' && kind !== 'dispute') return true;
    var held = heldTermIndexes(terms), any = false;
    for (var k in held) { any = true; break; }
    if (!any) return true;                                   // (a) no held name typed
    var matched = h && h.matched && h.matched.length ? h.matched : terms.map(function (t, i) { return i; });
    var via = (h && h.via) || {};
    if (!matched.every(function (ti) { return held[ti] && (!h || !h.matched || !h.matched.length || LITERAL[via[ti]]); })) return true; // (b) found through something else
    // Matched through a field it prints when any of those words prints
    // (the index gives how a word matched, not in which field): kept.
    // A possessive prints the word folded with its s ("Randy's" as
    // "randys"): it still prints the name.
    var seen = hitPrints(obj, kind);
    return matched.some(function (ti) { return foldWords(terms[ti] && terms[ti].word).every(function (w) { return seen[w] || seen[w + 's']; }); });
  }

  // The held names with what they belong to, for leak hunts.
  function heldNames() {
    if (state.stage === 'finished') return [];
    ensure();
    return redactor.held.map(function (h) {
      return { name: h.name, key: h.entity.key, type: h.entity.type, alias: !!h.alias, standIn: standInOf(h.entity).full };
    });
  }

  // Names the reader may see that contain a held name ("Ocean Beach Lab").
  function protectedNames() {
    if (state.stage === 'finished') return [];
    ensure();
    return (redactor.protect ? redactor.protectList.slice() : []).concat(redactor.streets);
  }

  // A note's key spells a one-word held name of a person or a group
  // ("rob-almost-any-store"): does the key mean the person, or the word?
  // Keys have no capitals, so the note's own words decide (round twenty,
  // item C; tools/key_rule.py reads keys the same way). The word, when the
  // note does not link the person, never writes the name with a capital,
  // and does use it in lower case (its text, detail, action or the ways a
  // reader asks for it). Otherwise the person: when unsure, hold.
  function keyMeansWord(c, word, ent) {
    if (!ent || !ONE_WORD_TYPES[ent.type]) return false;
    if ((c.entities || []).indexOf(ent.key) >= 0) return false;
    var prose = [c.text, c.detail, c.action].filter(Boolean).join(' \n ');
    var w = reEsc(word);
    if (new RegExp('(?:^|[^A-Za-z0-9])' + w + '(?![A-Za-z0-9])', 'i').test(prose) &&
        new RegExp('(?:^|[^A-Za-z0-9])' + w.charAt(0).toUpperCase() + w.slice(1) + '(?![A-Za-z0-9])').test(prose)) return false;
    var lower = new RegExp('(?:^|[^A-Za-z0-9])' + w + '(?![A-Za-z0-9])');
    return lower.test(prose) || (c.asks || []).some(function (a) { return lower.test(String(a)); });
  }

  // Does this address or key spell a held name ("cartel-heist")? `asWord`,
  // for a note's key, says when a one-word name there means the word.
  function spellsHeld(s, asWord) {
    if (state.stage === 'finished' || !s) return false;
    ensure();
    if (!redactor.slugRe) return false;
    var lc = String(s).toLowerCase(), flat = lc.replace(/(?:[-_+ ]|%20)/g, '-');
    // Every match counts, not only the first: an address can hold an open
    // name ("kenton-sets") before a held one ("search-the-dive-sites").
    var re = new RegExp(redactor.slugRe.source, 'gi'), m;
    while ((m = re.exec(lc))) {
      // Not when the name only appears inside the name of something open.
      var found = m[2].replace(/(?:[-_+ ]|%20)/g, '-');
      if (!redactor.openSlugs.some(function (o) { return o.indexOf(found) >= 0 && flat.indexOf(o) >= 0; }) &&
          !(asWord && found.indexOf('-') < 0 && asWord(found, redactor.slugOne[found]))) return true;
      re.lastIndex = m.index + m[1].length + 1; // overlapping names are tried too
    }
    return false;
  }

  // Does a source's address spell what its title held? `shown` is the title
  // as redaction prints it. The URL and key are read as words: a later
  // chapter's number ("chapter-4-missables") counts, and so does any word
  // redaction took out of the title ("bank-robbery").
  var ADDRESS_STOP = /^(?:the|and|for|with|from|how|what|gta|vi|guide|best|all|every|your|you|get|to|in|of|on|a|an)$/;
  function addressWords(s) { return (String(s.url || '') + ' ' + String(s.key || '')).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); }
  // Does the address print a chapter number past the chapter-number rule's
  // bound (ceilings 0 and 1)? Round nineteen: this holds the link whether or
  // not the title says the chapter ("patch-chapter-3-softlock-…" under a
  // title that does not).
  function addressChapter(s) {
    var words = addressWords(s), bound = chapterBound();
    if (bound >= 99) return false;
    for (var i = 0; i < words.length; i++) {
      // "chapter-4", and "chapter_24" for "Chapter 2-4" with its dash dropped
      if (/^chapters?$/.test(words[i]) && /^[1-5]{1,2}$/.test(words[i + 1] || '') &&
        words[i + 1].split('').some(function (d) { return +d > bound; })) return true;
      var glued = words[i].match(/^(?:chapters?|ch)([1-5])$/);
      if (glued && +glued[1] > bound) return true;
    }
    return false;
  }
  function addressShows(s, shown) {
    var words = addressWords(s);
    if (addressChapter(s)) return true;
    var kept = shown.toLowerCase().split(/[^a-z0-9]+/);
    var gone = s.title.toLowerCase().split(/[^a-z0-9]+/).filter(function (w) {
      return w.length > 2 && !ADDRESS_STOP.test(w) && !/^chapters?$|^\d+$/.test(w) && kept.indexOf(w) < 0;
    });
    // "Bret's" in a title is "brets" in an address
    return gone.some(function (w) { return words.indexOf(w) >= 0 || words.indexOf(w + 's') >= 0; });
  }

  // A source's headline can give the story away ("How to get the best
  // ending"). It is shown when the source backs at least one claim the
  // reader may see; otherwise only the publisher is named. A source whose
  // address or key spells a held name is held whatever it backs: its link
  // and its record address would print the name. A headline is the
  // publisher's wording: it passes through the same redaction as note text
  // (held names, later chapter numbers), and if that would change it, it is
  // not printed half-redacted. `redacted` says so; the views print the
  // publisher and kind in its place, with the reason. The links stay unless
  // the address itself (the original's URL or the source record's key)
  // spells what the title held: then `linkHeld`, and neither is a link.
  function visSource(s) {
    if (!s) return { open: false, reason: 'spoiler' };
    if (state.stage === 'finished') return { open: true, reason: null };
    if (spellsHeld(s.key) || spellsHeld(s.url)) return withWhy({ open: false, reason: 'spoiler', address: true }, 'spoiler', 'names', 1, null);
    var redacted = false, linkHeld = false;
    // D-060: a headline graded above the reader's limit is held with its
    // links, as a held name is: the same reason and the same veil. A grade 1
    // title from the reader's own chapter or before is in reach (limitGrade),
    // and a graded title from past the horizon is held as a name would be.
    var tg = s.titleSpoiler || 0;
    if (tg > 0 && (limitGrade(tg, s.titleChapter) > state.ceiling || (s.titleChapter && s.titleChapter > horizonLimit()))) {
      redacted = true; linkHeld = true;
    } else if (s.title) {
      var shown = redact(s.title);
      // An address with a later chapter's number holds the link, and the
      // title with it: one veil and one reason, as when the title says it.
      var laterCh = addressChapter(s);
      redacted = shown !== s.title || laterCh;
      linkHeld = laterCh || (redacted && addressShows(s, shown));
    }
    // The address's own grade (round twenty-four): above the reader's limit
    // the links are held, read as for a title; the title is left to its own
    // grade and the redactor.
    var ag = s.addressSpoiler || 0;
    if (ag > 0 && (limitGrade(ag, s.addressChapter) > state.ceiling || (s.addressChapter && s.addressChapter > horizonLimit()))) linkHeld = true;
    for (var i = 0; i < s.claims.length; i++) {
      var c = store.claim(s.claims[i].claim);
      if (c && (claimGrade(c) <= state.ceiling || claimPassed(c))) return { open: true, reason: null, redacted: redacted, linkHeld: linkHeld };
    }
    if (!s.claims.length) return { open: true, reason: null, redacted: redacted, linkHeld: linkHeld };
    // Held with the claims it backs: say why the first of them is held.
    var first = store.claim(s.claims[0].claim);
    return withWhy({ open: false, reason: 'spoiler' }, 'spoiler', first ? claimKind(first) : 'story', first ? claimGrade(first) : 0, null);
  }

  // A pattern that finds the stand-ins this file writes, for checks.
  var STAND_IN_PATTERN = '(?:(?:an?|the|that|two|three|four|five|either of two|one of (?:three|four|five))\\s+)?' +
    '(?:(?:later\\s+)?Chapter\\s+\\d\\s+(?:side\\s+)?(?:missions?|points? of no return)|later\\s+(?:side\\s+)?missions?|hidden\\s+troph(?:y|ies)|' +
    '(?:characters?|groups?)\\s+you\\s+have\\s+not\\s+met|(?:places?|regions?)\\s+you\\s+have\\s+not\\s+reached|unmet\\s+(?:character|group)\'s|unreached\\s+(?:place|region)\'s|' +
    '(?:weapons?|vehicles?|collectibles?|items?|tools?|activit(?:y|ies)|titles?)\\s+from\\s+(?:later\\s+in\\s+the\\s+story|later\\s+in\\s+Chapter\\s+\\d|Chapter\\s+\\d)|' +
    'later\\s+(?:weapon|vehicle|collectible|item|tool|activity|title)\'s)';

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

  // The answer as stored, whatever the reader's place.
  function storedTick(itemKey) { return state.ticks[tickKey(itemKey)] || state.ticks[itemKey] || 'open'; }

  // The mission at whose start this thing closes: a list row's own, or for
  // an entry tracked outside any list, the entry's.
  function cutoffOf(itemKey) {
    var item = store.checklistItem(itemKey);
    if (item) return item.cutoff || null;
    var e = store.entity(itemKey);
    return e && e.missable ? e.missable.cutoff || null : null;
  }

  // UX-095: "missed" and "not sure" are answers about a thing that has
  // closed. While its closing mission is still ahead of the reader (they
  // moved back, or restored an older place) it reads as open, everywhere
  // that counts or lists open things. The stored answer is kept: passing
  // the mission again brings it back. "done" is never touched (a thing can
  // be got early), nor a thing with no closing mission.
  function tickState(itemKey) {
    var s = storedTick(itemKey);
    if (s !== 'missed' && s !== 'unsure') return s;
    var cut = cutoffOf(itemKey);
    var o = cut ? missionOrder(cut) : null;
    return o !== null && o > bookmarkOrder() ? 'open' : s;
  }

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

  // Building the text records nothing: the page calls markExported() once
  // the copy has actually succeeded.
  function exportText() {
    var json = JSON.stringify(state);
    return 'vca' + VERSION + '.' + window.btoa(unescape(encodeURIComponent(json)));
  }

  // Some field of a profile holds a value the profile takes as it is.
  function isBackup(raw) {
    if (Array.isArray(raw)) return false;
    return Object.keys(defaults()).some(function (k) {
      if (!hasOwn(raw, k)) return false;
      var one = {}; one[k] = raw[k];
      return JSON.stringify(clean(one)[k]) === JSON.stringify(raw[k]);
    });
  }

  function importText(text) {
    try {
      var s = String(text || '').trim();
      // UX-110: a backup that a mail program wrapped, or that picked up
      // spaces, is read as one line.
      if (/^vca/.test(s)) s = s.replace(/\s+/g, '');
      var m = /^vca(\d+)\.([A-Za-z0-9+/=]+)$/.exec(s);
      var json = m ? decodeURIComponent(escape(window.atob(m[2]))) : s;
      var raw = JSON.parse(json);
      if (!raw || typeof raw !== 'object') return { ok: false, error: 'That does not look like an Almanac profile.' };
      // An object with none of a profile's fields, or none holding a value a
      // profile could ({}, another program's settings), is not taken as an
      // empty profile.
      if (!isBackup(raw)) return { ok: false, error: 'That is not an Almanac backup. Nothing was changed.' };
      state = clean(raw);
      state.set = true;
      state.replaced = newMark();
      // UX-098: a restored profile starts with nothing peeked, and the move
      // made under the profile it replaced can no longer be undone.
      peeked = Object.create(null);
      undo = null;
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
    // UX-098: what was peeked in this visit goes with the profile it was
    // peeked under, before any page is drawn again.
    reset: function () { state = defaults(); state.thisVisit = today(); state.replaced = newMark(); undo = null; peeked = Object.create(null); save(); notify({ position: true, reset: true }); },
    exportText: exportText,
    markExported: function () { state.lastExport = today(); save(); notify({ exported: true }); },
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
    // The reader has finished the story: position and spoiler limit in one
    // step, undone together by undoAdvance(). Returns the limit it replaced.
    finish: function () {
      var was = { ceiling: state.ceiling, horizon: state.horizon };
      placeAt({ stage: 'finished' });
      return was;
    },
    markRunSeen: function (key) { if (state.seenRun !== key) { state.seenRun = key; save(); } },
    options: { stages: STAGES, horizons: HORIZONS, floors: FLOORS, platforms: PLATFORMS, themes: THEMES, lenses: LENSES }
  };

  VCA.vis = {
    claim: visClaim,
    // A row that carries only a claim key (a venue's valuables row): is that
    // claim shown to this reader? A key that does not resolve is not shown.
    claimShown: function (key, opts) {
      var c = key && store.claim(key);
      return !!c && visClaim(c, opts).open;
    },
    claimGrade: claimGrade,
    // D-043: the grade the spoiler limit is tested against, and the
    // reader's own chapter (0 until a position is set and play started).
    claimLimitGrade: claimLimitGrade,
    entityLimitGrade: entityLimitGrade,
    ownChapter: ownChapter,
    entity: visEntity,
    relation: visRelation,
    edges: edges,
    image: visImage,
    item: visItem,
    source: visSource,
    split: split,
    name: visName,
    redact: redact,
    // The other names of an open entry that may be printed: those the
    // redactor leaves as they are. One that holds a held name is left out.
    aliases: function (e) { return ((e && e.aliases) || []).filter(function (a) { return redact(a) === a; }); },
    chapterBound: chapterBound,
    chapterShown: chapterShown,
    laterChapters: laterChapters,
    // A page title from data: redacted first, then clipped at a word, so a
    // clip can never split a held name into a piece the redactor misses.
    title: function (text, max) {
      var s = redact(String(text || ''));
      if (!max || s.length <= max) return s;
      var cut = s.slice(0, max - 1).replace(/\s+\S*$/, '');
      // The cut must not leave the front of an open name that, standing
      // alone, spells a held one ("Peacock" from "Peacock Estates"): drop
      // words until what is left reads the same to the redactor.
      var kept = cut, guard = 0;
      while (kept && guard++ < 12 && redact(kept) !== kept) kept = kept.replace(/[\s,;:]*\S+$/, '');
      // Should the words run out, or twelve not be enough, stand the fragment
      // in rather than print it: redact is idempotent on its own output.
      cut = kept && redact(kept) === kept ? kept.replace(/[\s,;:]+$/, '') : redact(cut);
      return (cut || redact(s.slice(0, max - 1))) + '…';
    },
    reveal: reveal,
    redactInfo: redactInfo,
    heldNames: heldNames,
    protectedNames: protectedNames,
    spellsHeld: spellsHeld,
    keySpellsHeld: keySpellsHeld,
    byline: byline,
    // The reading of a one-word name (round twenty, item C), for the leak
    // hunt: true when the use at [start, end) is read as another name or a
    // word, not as the held person or group `key`.
    otherName: function (text, start, end, key) {
      var e = store.entity(key);
      return !!(e && ONE_WORD_TYPES[e.type] && !personMeant(String(text), start, end, e));
    },
    slugCounts: slugCounts,
    protectedSlugs: function () { ensure(); return redactor.openSlugs.slice(); },
    standInPattern: STAND_IN_PATTERN,
    heldLine: HELD_LINE,
    veiledNames: veiledNames,
    hitAnswers: hitAnswers,
    peek: function (scope) { peeked[scope] = true; },
    unpeek: function (scope) { delete peeked[scope]; },
    isPeeked: function (scope) { return !!peeked[scope]; },
    horizonLimit: horizonLimit
  };

  VCA.rank = { now: rankNow, relevance: relevance };

  VCA.fresh = { of: fresh, shelf: function (kind) { return SHELF[kind] || 90; } };

  VCA.track = {
    state: tickState,
    stored: storedTick,
    set: setTick,
    progress: progress,
    isClosed: isClosed,
    forPlatform: forPlatform,
    closingAt: closingAt,
    star: star,
    dismiss: dismiss,
    isDismissed: function (claimKey) { return state.dismissed.indexOf(claimKey) >= 0; },
    // A key kept as stored that resolves to no note (UX-109) is neither
    // counted nor listed.
    dismissed: function () { return state.dismissed.filter(function (k) { return !!store.claim(k); }); },
    isStarred: function (claimKey) { return state.stars.indexOf(claimKey) >= 0; },
    starred: function () { return state.stars.filter(function (k) { return !!store.claim(k); }); }
  };
})();
