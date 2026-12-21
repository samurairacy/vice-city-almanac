/* Vice City Almanac · views-play.js
 *
 * The pages for someone in the middle of a playthrough: the point of no
 * return assistant (#/before), the catch-up audit (#/catch-up), one chapter
 * (#/chapter/<n>) and the trackers (#/track). Also the Mark done act and the
 * closing bell, used from Today and the chapter page.
 *
 * Shared helpers (trackedItems, closeChapter, chapterLabel, topVisible,
 * missionStepper) come from views-home.js through VCA.views; that file loads
 * first. Nothing here filters by spoiler, horizon or status outside VCA.vis.
 */
(function () {
  'use strict';

  var VCA = (window.VCA = window.VCA || {});

  function ui() { return VCA.ui; }
  function store() { return VCA.store; }
  function profile() { return VCA.profile; }
  function vis() { return VCA.vis; }
  function track() { return VCA.track; }
  function views() { return VCA.views || {}; }
  function esc(s) { return VCA.ui.esc(s); }
  function href(kind, key, query) { return VCA.href(kind, key, query); }

  // VCA.route and VCA.act are defined in store.js, the first script to load.
  var route = VCA.route, act = VCA.act;

  // The "On this page" row (ui.jumpRow) on a play page of four or more
  // sections (UX-060, UX-068), built from the sections it prints, placed
  // before the section that holds the first section heading; with `after`,
  // before the second, so the section the page leads with stays on the
  // first screen (Track and Catch up, UX-074).
  function withJump(html, after) {
    var h = html.indexOf('<h2 class="shead-title"');
    if (h < 0) return html;
    var i = html.lastIndexOf('<section', h);
    if (i < 0) i = h;
    var row = ui().jumpRow(html.slice(i));
    if (!row) return html;
    if (after) {
      var h2 = html.indexOf('<h2 class="shead-title"', h + 1), j = h2 < 0 ? -1 : html.lastIndexOf('<section', h2);
      if (j > i) i = j;
    }
    return html.slice(0, i) + row + html.slice(i);
  }
  function page(html) { return '<div class="page stack">' + html + '</div>'; }
  function section(html, label) {
    return '<section class="stack"' + (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + html + '</section>';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function orderOf(e) { return e ? store().storyOrder(e) : null; }
  function chapterLabel(n) { return views().chapterLabel ? views().chapterLabel(n) : 'Chapter ' + n; }
  function trackedItems() { return views().trackedItems ? views().trackedItems() : []; }
  function topVisible(list, n, scope) { return views().topVisible ? views().topVisible(list, n, scope) : list.slice(0, n); }

  function needsPosition(title, crumbs) {
    var u = ui();
    return {
      title: title,
      html: page(u.pageHead(title, crumbs ? { crumbs: crumbs } : undefined) + u.empty('none', 'This page works from your place in the game, and that is not set yet.',
        { action: { label: 'Set your place', href: href('page', 'start'), kind: 'primary' } }))
    };
  }

  // Tracked items that close when one of these missions starts.
  function closingItems(missionKeys) {
    var set = {};
    missionKeys.forEach(function (k) { set[k] = true; });
    return trackedItems().filter(function (it) { return it.cutoff && set[it.cutoff]; });
  }

  /* ================================================================
     Mark done, "I'm past it" and the closing bell
     ================================================================ */

  var bell = null; // { missions: [key], undo: fn, undoLabel, was: {key: state}, back: [key] }
  // UX-105: another tab reset or restored the profile: the bell, its
  // answers and its undo of the move were this tab's, under the profile it
  // replaced (app.js closes the sheet itself before the redraw).
  if (VCA.profile && VCA.profile.onChange) VCA.profile.onChange(function (st, what) {
    if (what && what.replaced) bell = null;
  });

  // UX-093: what changed in the bell since it opened. Its undo takes back
  // the move and these answers with it: they are answers about things the
  // reader has now not passed. An answer given before the bell is kept.
  function bellAnswered() {
    if (!bell || !bell.was) return [];
    return Object.keys(bell.was).filter(function (k) { return track().state(k) !== bell.was[k]; });
  }
  function bellUndoLabel() {
    var n = bellAnswered().length;
    return (bell.undoLabel || 'Undo') + (n ? ', and ' + (n === 1 ? 'the answer' : 'the ' + n + ' answers') + ' given here' : '');
  }

  // UX-078: the rows are grouped by the mission that closed them, in story
  // order, each group with its count and Catch up's answers for the whole
  // group. Over BELL_ROWS rows the bell lists no row of a group of two or
  // more: it says how many, keeps the groups' answers and hands the rows over
  // to Catch up. "Done for now" and the bell's own undo of the move (UX-076)
  // stand under its first line, before the rows; "Done for now" again at
  // the foot, where the last answer is given.
  var BELL_ROWS = 12, bellSets = {};
  function bellHtml() {
    var u = ui(), s = store();
    var items = closingItems(bell.missions);
    var last = s.entity(bell.missions[bell.missions.length - 1]);
    var groups = [], byKey = {};
    items.forEach(function (it) {
      if (!byKey[it.cutoff]) { byKey[it.cutoff] = { cut: s.entity(it.cutoff), items: [] }; groups.push(byKey[it.cutoff]); }
      byKey[it.cutoff].items.push(it);
    });
    groups.sort(function (a, b) { return (orderOf(a.cut) || 0) - (orderOf(b.cut) || 0); });
    bellSets = {};
    var many = items.length > BELL_ROWS;
    // UX-086: the first line counts what is still unanswered, so a group's
    // answer given with no rows on show still changes it.
    var open = items.filter(function (it) { return track().state(it.key) === 'open'; }).length;
    var out = '<p>' + esc(plural(items.length, 'thing') + ' closed when you went past ' + u.cutoffPhrase(last) +
      (groups.length > 1 ? ', at ' + groups.length + ' places' : '') + '. ' +
      (open === items.length ? (items.length === 1 ? 'Did you get it?' : 'Did you get them?') : open ? open + ' not answered yet.' : items.length === 1 ? 'Answered.' : 'All of them answered.')) + '</p>';
    // UX-099: answers given before the reader moved back stand again now
    // the mission is passed again: say so, so they are not taken as new.
    var back = (bell.back || []).filter(isAnswer).length;
    if (back) out += '<p>' + esc(backLine(back) + ' Change any that is no longer true.') + '</p>';
    out += '<div class="cluster bell-top">' + u.btn('Done for now', { act: 'sheet-close', kind: 'primary' }) +
      (bell.undo ? u.btn(bellUndoLabel(), { act: 'bell-undo', kind: 'ghost', icon: 'undo' }) : '') + '</div>';
    if (many) out += '<p>' + esc('Too many to go through here. Answer a whole group below, or go through them one at a time on Catch up.') + '</p>' +
      '<div class="cluster">' + u.btn('Go through them on Catch up', { href: href('page', 'catch-up'), kind: 'quiet', icon: 'chev' }) + '</div>';
    out += groups.map(function (g, i) {
      var head = 'Closed at ' + u.cutoffPhrase(g.cut);
      head = head.charAt(0).toUpperCase() + head.slice(1);
      var said = g.items.length > 1 ? answeredLine(g.items) : '';
      return '<div class="stack">' + (groups.length > 1 || many ? u.sectionHead(head, { level: 3, count: g.items.length }) : '') +
        (said ? '<p class="bell-answered">' + esc(said) + '</p>' : '') +
        bulkButtons(g.items, head, bellSets, true) + (many && g.items.length > 1 ? '' : u.checkList(g.items, { scope: 'bell:' + i, foldDone: false })) + '</div>';
    }).join('');
    out += '<p class="muted">' + esc('Nothing is assumed. Anything you leave unanswered stays on your tracker as closed, unanswered.') + '</p>';
    return '<div class="stack">' + out + '<div class="cluster">' + u.btn('Done for now', { act: 'sheet-close', kind: 'primary' }) + '</div></div>';
  }

  // UX-099, UX-103: the earlier answers a move brings back. The missions
  // are the ones the move passed, so a "missed" or "not sure" on their
  // things read open until now (UX-095): it was given before the reader
  // moved back. One count for the bell and for a move's toast.
  function isAnswer(k) { var st = track().state(k); return st === 'missed' || st === 'unsure'; }
  function answersBack(missionKeys) {
    return closingItems(missionKeys).filter(function (it) { return isAnswer(it.key); }).map(function (it) { return it.key; });
  }
  function backLine(n) { return (n === 1 ? 'An answer you gave earlier stands' : n + ' answers you gave earlier stand') + ' again.'; }
  // The story missions a move from one place to another passes: after
  // `from`, up to and including `to`. None for a move back.
  function passed(from, to) {
    var out = [];
    store().missions().forEach(function (m) { var o = orderOf(m); if (o !== null && o > from && o <= to) out.push(m.key); });
    return out;
  }
  VCA.views = VCA.views || {};
  VCA.views.answersBack = function (from, to) { return answersBack(passed(from, to)); };
  VCA.views.answersBackLine = backLine;

  // Opens the bell when anything that closed at these missions is still
  // open, or when an earlier answer came back with the move; says whether it
  // did, so the move's own toast is raised only when no bell carries the
  // undo. opts: { undo, undoLabel }.
  // UX-099: the missions are the ones this move passed, so a "missed" or
  // "not sure" on their things read open until now (UX-095): it was given
  // before the reader moved back. The bell shows it answered.
  function ringBell(missionKeys, opts) {
    var items = closingItems(missionKeys);
    var open = items.filter(function (it) { return track().state(it.key) === 'open'; });
    var back = answersBack(missionKeys);
    if (!open.length && !back.length) return false;
    opts = opts || {};
    var was = {};
    items.forEach(function (it) { was[it.key] = track().state(it.key); });
    bell = { missions: missionKeys, undo: opts.undo || null, undoLabel: opts.undoLabel || null, was: was,
      back: back };
    VCA.sheet.open({
      title: 'Closing bell',
      html: bellHtml(),
      onClose: function () { bell = null; VCA.rerender({ keepScroll: true }); }
    });
    return true;
  }
  VCA.views = VCA.views || {};
  VCA.views.ringBell = ringBell;
  VCA.views.bellHeld = function () { return !!bell; };

  act('sheet-redraw', function () {
    var body = VCA.sheet.body();
    if (bell && body) body.innerHTML = bellHtml();
    else VCA.rerender({ keepScroll: true });
  });

  act('bell-undo', function () {
    var f = bell && bell.undo;
    if (!f) return;
    var was = bell.was;
    bellAnswered().forEach(function (k) { track().set(k, was[k]); });
    f();
  });

  // data-mission given: move to just after that mission ("I'm past it").
  // Otherwise: one main mission on ("Mark done"). One undo either way.
  act('advance', function (el, ev, d) {
    var pr = profile(), s = store();
    var from = pr.bookmarkOrder();
    var crossed = [], last = null;
    if (d.mission || d.next || d.closing) {
      // data-next / data-closing: a veiled mission is never named in the page.
      var nc = d.closing && views().nextClosing ? views().nextClosing() : null;
      var target = d.mission ? s.entity(d.mission) : d.closing ? (nc ? nc.mission : null) : pr.nextCutoff();
      var to = orderOf(target);
      if (!target || to === null) return;
      if (to <= from) { VCA.toast('You are already past it'); return; }
      pr.placeAt({ mission: target.key });
      s.missions().forEach(function (m) { var o = orderOf(m); if (o > from && o <= to) crossed.push(m.key); });
      last = target;
    } else {
      var r = pr.advance();
      if (!r.mission) { VCA.toast('Nothing left to mark: the story is done'); return; }
      crossed = [r.mission];
      last = s.entity(r.mission);
    }
    var said = 'Marked done: ' + vis().name(last);
    if (views().noteMove) views().noteMove(said);
    var undo = function () { pr.undoAdvance(); VCA.sheet.close(); VCA.rerender({ keepScroll: true }); };
    VCA.rerender({ keepScroll: true });
    if (!ringBell(crossed, { undo: undo, undoLabel: 'Undo: marked done' })) VCA.toast(said, { undo: undo });
  });

  /* ================================================================
     Point of no return (#/before, #/before/<mission>)
     ================================================================ */

  var ACTION_KINDS = { warning: 1, tip: 1, strategy: 1 };

  var TOPICS = [
    ['Money', ['cash', 'money', 'banking', 'savings', 'stash', 'buckme', 'bank', 'income']],
    ['Weapons', ['weapons', 'unique-weapons', 'ammu-nation']],
    ['Vehicles', ['vehicles', 'ownership', 'garages', 'registration']],
    ['Clothing and looks', ['clothing', 'cosmetics', 'tattoos']],
    ['Home', ['safehouse', 'housing']],
    ['Stats and relationships', ['stats', 'fitness', 'relationship', 'focus']]
  ];

  function topicOf(c) {
    for (var i = 0; i < TOPICS.length; i++) {
      for (var j = 0; j < TOPICS[i][1].length; j++) if (c.tags.indexOf(TOPICS[i][1][j]) >= 0) return i;
    }
    return TOPICS.length;
  }

  // A closing point: a mission where tracked things close (see views-home).
  function pointFor(m) {
    var pts = views().closingPoints ? views().closingPoints() : [];
    return pts.filter(function (p) { return p.mission.key === m.key; })[0] ||
      { mission: m, order: orderOf(m), ponr: !!(m.sub && m.sub.isPointOfNoReturn), items: closingItems([m.key]) };
  }

  // A veiled mission's stand-in makes a poor title ("Before A later mission"):
  // name it by position instead ("Before the last story mission of Chapter 3").
  // The Before page's sentence for rows inside the mission: "during" rows are
  // had only inside it, "risk" rows can be lost inside it (UX-039, schema 10).
  // first: the sentence opens the lede; otherwise it follows "closes N" and
  // counts "more".
  function insideWords(had, lost, first) {
    var parts = [];
    if (had) parts.push((first ? plural(had, 'tracked thing') : plural(had, 'more', 'more')) + ' can only be had during ' + (first ? 'this mission' : 'it') + '.');
    if (lost) parts.push((first && !parts.length ? plural(lost, 'tracked thing') : plural(lost, 'more', 'more')) + ' can be lost during ' + (first && !parts.length ? 'this mission' : 'it') + '.');
    return parts.join(' ');
  }
  function beforeTitle(m) {
    return vis().title(views().closingTitle ? views().closingTitle(pointFor(m)) : (vis().entity(m).open ? 'Before ' + vis().name(m) : 'Before your next closing point'));
  }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

  function cutoffsInChapter(n) { return store().cutoffs().filter(function (m) { return m.chapter === n; }); }

  // Claims about this mission: linked to it, or tagged for the point of no
  // return of its chapter when it is that chapter's only one.
  function aboutMission(m, tag) {
    var only = cutoffsInChapter(m.chapter).length === 1;
    return store().claims().filter(function (c) {
      if (c.entities.indexOf(m.key) >= 0) return !tag || c.tags.indexOf(tag) >= 0 || tag === '*';
      return only && tag && tag !== '*' && c.tags.indexOf(tag) >= 0 && c.chapterFrom === m.chapter;
    });
  }

  // UX-046: the closing mission a note acts at: the earliest, in story order,
  // of the closing missions it links. Null when it links none.
  function actsAt(c) {
    var pts = views().closingPoints ? views().closingPoints() : [];
    var best = null, bo = Infinity;
    pts.forEach(function (p) {
      if (c.entities.indexOf(p.mission.key) < 0) return;
      var o = orderOf(p.mission);
      if (o !== null && o < bo) { bo = o; best = p.mission; }
    });
    return best;
  }

  // Schema 11: when a note applies at a closing point. Its own window, or
  // 'before' when it has an action (store); a note on one of the point's rows
  // takes the row's window; anything else is something to know.
  // A dispute's positions (its notes still marked disputed), and the earliest
  // closing mission any of them acts at (null: none links one).
  function positionsOf(k) {
    var d = store().dispute(k);
    return d ? (d.claims || []).map(function (x) { return typeof x === 'string' ? store().claim(x) : x; }).filter(function (c) { return c && isDisputed(c); }) : [];
  }
  function disputeActsAt(k) {
    var best = null;
    positionsOf(k).forEach(function (c) { var a = actsAt(c); if (a && (!best || orderOf(a) < orderOf(best))) best = a; });
    return best;
  }

  // A position of an open dispute: placed with its dispute, never by its own window.
  function isDisputed(c) { return c.status === 'disputed' && !!c.dispute && !!store().dispute(c.dispute); }

  function windowHere(c, point) {
    if (c.window) return c.window;
    var onRow = (point.items || []).filter(function (it) { return it.claim === c.key || (it.entity && c.entities.indexOf(it.entity) >= 0); });
    if (onRow.length) return onRow.some(function (it) { return it.window === 'during' || it.window === 'risk'; }) ? 'during' : 'before';
    return 'about';
  }

  function assistant(m) {
    var u = ui(), pr = profile(), s = store();
    var at = pr.bookmarkOrder(), order = orderOf(m);
    var point = pointFor(m);
    var nc = views().nextClosing ? views().nextClosing() : null;
    var isNext = !!(nc && nc.mission.key === m.key);
    var name = cap(u.cutoffPhrase(m));
    var out = '';
    var past = order !== null && order <= at;
    var where;
    if (past) where = 'You are past this one.';
    else where = (isNext ? 'This is the next place where things close for you. ' : '') + (views().whenPhrase ? views().whenPhrase(point) : '');
    // UX-039: rows had only inside this mission are not closed by starting
    // it: they are listed under "During this mission", and the lede counts
    // only what starting it closes.
    // "risk" rows (schema 10) are listed with them: not closed by starting it,
    // but can be lost by what happens inside it.
    var during = point.items.filter(function (it) { return it.window === 'during' || it.window === 'risk'; });
    var hadIn = during.filter(function (it) { return it.window === 'during'; }).length;
    var lostIn = during.length - hadIn;
    var beforeItems = point.items.filter(function (it) { return it.window !== 'during' && it.window !== 'risk'; });
    var nItems = beforeItems.length;
    var duringOnly = !point.ponr && !nItems && during.length > 0;
    // Scopes travel in data-scope; a held mission's key would spell its name
    // there, so they use the story number (spoiler-rule report, 1).
    var sid = order !== null ? 'm' + order : 'm';
    out += u.pageHead(beforeTitle(m), {
      kicker: point.ponr ? 'Point of no return' : 'Things close here',
      lede: (point.ponr ? 'Starting this mission closes things for good.'
        : duringOnly ? insideWords(hadIn, lostIn, true)
        : 'Starting this mission closes ' + plural(nItems, 'tracked thing') + ' for good.' + (during.length ? ' ' + insideWords(hadIn, lostIn, false) : '')) +
        ' There is no mission replay.',
      crumbs: [{ label: 'Where things close', href: href('before') }, { label: name }]
    });
    // The "when" phrase names the chapter already; add it only when it does not.
    var chapterWords = m.chapter ? chapterLabel(m.chapter) : '';
    out += '<p>' + esc(where) + (chapterWords && where.indexOf(chapterWords) < 0 ? ' ' + esc(chapterWords + '.') : '') + '</p>';

    // Do first.
    var related = aboutMission(m, '*').concat(aboutMission(m, 'point-of-no-return'));
    // UX-046: "Do first" holds a note only where it acts. A note acts at the
    // earliest closing mission it links (by its links, not its words); one
    // linking none acts here. A point of no return's own page keeps every
    // note it has; another page gives that point one line, while it is ahead.
    var isPonrPage = !!(m.sub && m.sub.isPointOfNoReturn);
    var ponrAhead = isPonrPage ? [] : cutoffsInChapter(m.chapter).filter(function (p) { var o = orderOf(p); return p.key !== m.key && o !== null && order !== null && o > order; });
    var ponrNotes = {};
    if (!isPonrPage) {
      var chPonr = cutoffsInChapter(m.chapter);
      related = related.filter(function (c) {
        // A note brought in only by its chapter's point-of-no-return tag acts there.
        var at = actsAt(c) || (c.entities.indexOf(m.key) < 0 && chPonr.length === 1 && c.tags.indexOf('point-of-no-return') >= 0 ? chPonr[0] : null);
        if (c.entities.indexOf(m.key) >= 0 && (!at || at.key === m.key)) return true;
        var ahead = at && ponrAhead.filter(function (p) { return p.key === at.key; })[0];
        // A position of a dispute counts there only for its own action (its "Do first" line).
        if (ahead && ACTION_KINDS[c.kind] && vis().claim(c).open && (isDisputed(c) ? !!c.action : windowHere(c, pointFor(ahead)) === 'before')) (ponrNotes[ahead.key] = ponrNotes[ahead.key] || {})[c.key] = true;
        return false;
      });
    }
    var seen = {}, act = [], duringNotes = [];
    // A note about a row had only inside this mission is not a step to take
    // before it: it goes with that row under "During this mission".
    var duringClaims = {}, duringEnts = {};
    during.forEach(function (it) { if (it.claim) duringClaims[it.claim] = true; if (it.entity) duringEnts[it.entity] = true; });
    // The rest by when they apply here (schema 11): a step before it, a
    // tactic inside it, or something to know. A note on one of this point's
    // rows goes with the row.
    var tactics = [], know = [];
    // A dispute is placed once, by the dispute, not by its positions: its
    // positions on this page leave every list and print as one card under
    // "Good to know". An argument is not a step.
    var disputed = [], dSeen = {};
    var takeDispute = function (c) {
      if (!isDisputed(c)) return false;
      if (!dSeen[c.key]) { dSeen[c.key] = true; disputed.push(c); }
      return true;
    };
    related.forEach(function (c) {
      if (seen[c.key] || !ACTION_KINDS[c.kind]) return;
      seen[c.key] = true;
      if (takeDispute(c)) return;
      if (duringClaims[c.key] || c.entities.some(function (k) { return duringEnts[k]; })) { duringNotes.push(c); return; }
      var w = windowHere(c, point);
      if (w === 'before') act.push(c);
      else if (w === 'during') tactics.push(c);
      else know.push(c);
    });
    // Only confirmed or reported notes are instructions. Weaker ones are listed
    // separately, never dropped.
    var firm = act.filter(function (c) { return c.status === 'confirmed' || c.status === 'reported'; });
    var soft = act.filter(function (c) { return firm.indexOf(c) < 0; });
    // The notes about missables (under "Still open") give up their disputes too.
    var missNotes = store().claims().filter(function (c) {
      if (seen[c.key]) return false;
      if (!(c.tags.indexOf('missables') >= 0 || c.tags.indexOf('missable') >= 0) ||
        !(c.entities.indexOf(m.key) >= 0 || (c.chapterTo === m.chapter && cutoffsInChapter(m.chapter).length === 1))) return false;
      if (!isDisputed(c)) return true;
      takeDispute(c);
      return false;
    });
    // One card per dispute, in the order its positions came; a "Do first"
    // line only where a position the reader can see carries its own action
    // (the cautious step, as the data words it), saying it is argued over.
    var dOrder = [], dBy = {};
    disputed.forEach(function (c) { if (!dBy[c.dispute]) { dBy[c.dispute] = []; dOrder.push(c.dispute); } });
    // UX-059: a dispute stands where its positions say taken together: on the
    // page of the earliest closing mission any of them links, and on every
    // page that reaches it only when none links one. One reached by none of
    // its positions here still stands on its own closing mission's page.
    dOrder = dOrder.filter(function (k) { var a = disputeActsAt(k); return !a || a.key === m.key; });
    s.disputes().forEach(function (d) {
      if (dOrder.indexOf(d.key) < 0 && positionsOf(d.key).length) { var a = disputeActsAt(d.key); if (a && a.key === m.key) dOrder.push(d.key); }
    });
    dOrder.forEach(function (k) { dBy[k] = positionsOf(k); });
    // The card's id is its place on the page, never the dispute's key: a key can
    // spell a name the reader may not see yet, and an id is in the page for all.
    var dId = function (k) { return 'before-dq-' + (dOrder.indexOf(k) + 1); };
    // A step whose earliest linked story mission the reader has already
    // finished can no longer be taken: no line, the card stays.
    var stepPassed = function (c) {
      var os = c.entities.map(function (k) { var e = s.entity(k); return e && e.type === 'mission' ? orderOf(e) : null; })
        .filter(function (o) { return o !== null && o !== undefined; });
      return os.length > 0 && Math.min.apply(null, os) <= at;
    };
    var dSteps = dOrder.map(function (k) {
      var c = dBy[k].filter(function (x) { return x.action && vis().claim(x).open && !stepPassed(x); })[0];
      if (!c) return '';
      // The fallback address is the dispute's page, unless its key spells a
      // name this reader may not see (disputes have no key backstop of their
      // own): then this page's own address, which the reader is already on.
      var to = vis().keySpellsHeld({ key: k, entities: [] }) ? href('before', m.key) : href('dispute', k);
      return '<p class="dispute-step">' + esc(c.action) + ' <a href="' + esc(to) + '" data-act="before-jump" data-target="' + esc(dId(k)) + '">' +
        esc('Whether you need to is argued over: see the question under Good to know') + '</a></p>';
    }).join('');
    out += section(u.sectionHead('Do first') +
      u.note('info', '<b>' + esc('Make a manual save in a new slot') + '</b> ' + esc('before you start it, so you can come back if anything here turns out wrong.')) +
      u.claimList(firm, { scope: 'before-do:' + sid, sort: 'impact', empty: 'No further confirmed steps are recorded for this one.' }) +
      (soft.length ? u.sectionHead('Some players also report', { level: 3 }) + u.claimList(soft, { scope: 'before-soft:' + sid, sort: 'status', compact: true }) : '') +
      dSteps +
      ponrAhead.map(function (p) {
        var n = Object.keys(ponrNotes[p.key] || {}).length;
        if (!n) return '';
        // The name through the rule; a held point gets no link (its address would name it).
        var label = 'Also before ' + u.cutoffPhrase(p) + ': ' + plural(n, 'thing');
        return '<p class="also-before">' + (vis().entity(p).open ? '<a href="' + esc(href('before', p.key)) + '">' + esc(label) + '</a>' : esc(label)) + '</p>';
      }).join(''), 'Do first');

    // During this mission (UX-039): what is had only inside it, with its
    // notes, then how to play it (tactics, schema 11): one section.
    if (during.length || tactics.length) {
      out += section(u.sectionHead('During this mission', { count: during.filter(function (it) { return track().state(it.key) === 'open'; }).length || null }) +
        (during.length ? '<p class="muted">' + esc(lostIn && !hadIn ? 'Starting the mission does not close these: they can be lost by what happens inside it.'
          : lostIn ? 'Starting the mission does not close these: they are had inside it, or can be lost by what happens inside it.'
          : 'Starting the mission does not close these: they are had inside it, and gone once it is over.') + '</p>' +
        u.checkList(during, { scope: 'before-during:' + sid, next: m.key }) +
        (duringNotes.length ? u.claimList(duringNotes, { scope: 'before-during-notes:' + sid, sort: 'impact', compact: true }) : '') : '') +
        // With rows above, the tactics get their own head; alone, one line says what they are.
        (tactics.length ? (during.length ? u.sectionHead('How to play it', { level: 3 }) : '<p class="muted">' + esc('How to play it: tactics for the mission itself, not steps to take before it.') + '</p>') +
          u.claimList(tactics, { scope: 'before-tactics:' + sid, sort: 'impact', compact: true }) : ''), 'During this mission');
    }

    // Still open: one row per thing, however many lists it is on.
    var items = beforeItems;
    var still = '';
    if (items.length) {
      still += u.checkList(items, { scope: 'before-open:' + sid, next: m.key });
    } else {
      still += u.empty('gap', during.length ? 'Nothing tracked closes when this mission starts; what closes here is ' + (lostIn && !hadIn ? 'lost' : hadIn && !lostIn ? 'had' : 'had or lost') + ' during it (above).' : 'No tracked missables are recorded as closing here yet.');
    }
    // Notes already under "Do first" are not repeated here (round three, 6);
    // missNotes is gathered above, with the disputes taken out.
    if (missNotes.length) {
      // Folded: background reading, not the thing to act on (round three, 6).
      still += u.fold('What the notes say about missables here',
        u.claimList(missNotes, { scope: 'before-missnotes:' + sid, sort: 'impact', compact: true, limit: 6 }), { count: Math.min(missNotes.length, 6) });
    }
    out += section(u.sectionHead('Still open', { count: items.filter(function (it) { return track().state(it.key) === 'open'; }).length || null }) + still, 'Still open');

    // Good to know (schema 11): what follows the mission, or is neither a step
    // before it nor a tactic inside it.
    if (know.length || dOrder.length) out += section(u.sectionHead('Good to know') +
      (know.length ? u.claimList(know, { scope: 'before-know:' + sid, sort: 'impact', compact: true }) : '') +
      // UX-059: compact here (the question, how many positions, what would
      // settle it, the way to its page); its positions are on that page.
      // None open: the list's veil, as before.
      dOrder.map(function (k) {
        var open = dBy[k].some(function (c) { return vis().claim(c).open; });
        return '<div class="before-dq" id="' + esc(dId(k)) + '">' + (open ? u.disputeBlock(s.dispute(k), { summary: true }) : u.claimList(dBy[k], { scope: 'before-dq:' + sid, sort: 'none', compact: true })) + '</div>';
      }).join(''), 'Good to know');

    // What carries over.
    var carry = s.claims({ tag: 'chapter-transition' }).filter(function (c) {
      // Instructions live under Do first; this table is what happens, not what to do.
      if (c.kind === 'sentiment' || ACTION_KINDS[c.kind]) return false;
      if (c.entities.indexOf(m.key) >= 0) return true;
      return cutoffsInChapter(m.chapter).length === 1 && c.chapterFrom === m.chapter && c.entities.every(function (k) {
        var e = s.entity(k);
        return !e || !e.sub || !e.sub.isPointOfNoReturn || e.key === m.key;
      });
    }).sort(function (a, b) { return topicOf(a) - topicOf(b) || (a.key < b.key ? -1 : 1); });
    var scope = 'before-carry:' + sid;
    var split = vis().split(carry, { scope: scope });
    var rows = split.shown.map(function (c) {
      var v = vis().claim(c, { scope: scope });
      var text = v.open ? c.text : c.action;
      return {
        topic: (TOPICS[topicOf(c)] || ['Other'])[0],
        // A held note shows only its action, and is not a link: its address
        // could spell what it holds back.
        note: (v.open ? '<a href="' + esc(href('claim', c.key)) + '">' + esc(text) + '</a>' : esc(text)) +
          (c.dispute && v.open ? ' <a href="' + esc(href('dispute', c.dispute)) + '">' + esc('See both sides') + '</a>' : ''),
        status: u.statusChip(c.status)
      };
    });
    var carryHtml = rows.length ? u.table([
      { key: 'topic', label: 'What' }, { key: 'note', label: 'What the notes say', html: true }, { key: 'status', label: 'Status', html: true }
    ], rows, { caption: 'What happens to your things here' }) : (split.held.total ? '' : u.empty('gap', 'Nothing is recorded yet about what carries over here.'));
    out += section(u.sectionHead('What carries over') +
      '<p class="muted">' + esc('Where sources disagree, both rows stay, marked disputed.') + '</p>' +
      carryHtml + u.veil(split.held, scope), 'What carries over');

    // I'm past it.
    if (!past && (vis().entity(m).open || isNext)) {
      out += section('<div class="cluster">' + u.btn('I’m past it', { act: 'advance', data: vis().entity(m).open ? { mission: m.key } : { closing: 1 }, kind: 'you', icon: 'chev' }) + '</div>' +
        '<p class="muted">' + esc('Moves your place to just after this mission and asks about anything that closed. You can undo it.') + '</p>', 'Move past it');
    }
    return out;
  }

  // Every closing point, the reader's next first, then the later ones, then
  // (folded) the ones behind. One row per mission, never one per list.
  function closingList(skipKey) {
    var u = ui(), pr = profile(), set = pr.isSet(), at = set ? pr.bookmarkOrder() : 0;
    var pts = views().closingPoints ? views().closingPoints() : [];
    if (!pts.length) return u.empty('gap', 'No points of no return or closing missions are documented yet.');
    var nc = views().nextClosing ? views().nextClosing() : null;
    function row(p) {
      var m = p.mission, open = vis().entity(m).open;
      var openN = views().openAt ? views().openAt(p).length : 0;
      // Open rows that are probably not missable are not counted as open
      // (views-home openAt) but are said, so the sum still adds up.
      var calmN = p.items.filter(function (it) { return track().state(it.key) === 'open' && u.unlikelyMissable && u.unlikelyMissable(it); }).length;
      var state = !set ? '' : p.order <= at ? 'Behind you' : nc && nc.mission.key === m.key ? 'Next' : 'Ahead';
      return {
        mission: (open ? u.entityChip(m) : esc(cap(u.cutoffPhrase(m)))) +
          (open && p.order > at ? ' <a href="' + esc(href('before', m.key)) + '">' + esc('Prepare') + '</a>' : ''),
        what: esc(p.ponr ? 'Point of no return' : views().duringOnly && views().duringOnly(p) ? (p.items.every(function (it) { return it.window === 'risk'; }) ? 'Can be lost during it' : p.items.some(function (it) { return it.window === 'risk'; }) ? 'Had or lost during it' : 'Had only during it') : 'Things close') + '<br><span class="muted">' +
          esc(p.items.length ? plural(p.items.length, 'tracked thing') + (set && p.order > at ? ', ' + openN + ' open' + (calmN ? ', ' + calmN + ' probably not missable' : '') : '') : 'nothing tracked yet') + '</span>',
        chapter: m.chapter ? 'Chapter ' + m.chapter : '',
        state: state
      };
    }
    var cols = [{ key: 'mission', label: 'Mission', html: true }, { key: 'what', label: 'What closes', html: true }, { key: 'chapter', label: 'Chapter' }, { key: 'state', label: 'For you' }];
    var ahead = pts.filter(function (p) { return p.order > at && (!skipKey || p.mission.key !== skipKey); });
    var behind = pts.filter(function (p) { return p.order <= at; });
    // The next five are shown; the rest of the story is folded (round three, 6).
    var SHOW = 5;
    var out = ahead.length ? u.table(cols, ahead.slice(0, SHOW).map(row), { caption: set ? 'Ahead of you, in story order' : 'In story order' })
      : '<p class="muted">' + esc('Nothing else closes ahead of you.') + '</p>';
    if (ahead.length > SHOW) {
      out += u.fold('Later in the story', u.table(cols, ahead.slice(SHOW).map(row), { caption: 'Further ahead, in story order' }), { count: ahead.length - SHOW });
    }
    if (behind.length && set) out += u.fold('Behind you', u.table(cols, behind.map(row), { caption: 'Already behind you' }), { count: behind.length });
    out += '<p class="muted">' + esc('Things you have missed behind you are sorted on ') + '<a href="' + esc(href('page', 'catch-up')) + '">Catch up</a>.</p>';
    return out;
  }

  function before(params) {
    var u = ui(), pr = profile(), s = store();
    // UX-044: every state of this page prints a trail, back to Track.
    var trail = [{ label: 'Track', href: href('page', 'track') }, { label: 'Where things close' }];
    if (params.mission) {
      var m = s.entity('mission:' + params.mission);
      if (!m || m.type !== 'mission') {
        return { title: 'Where things close', html: page(u.pageHead('Where things close', { crumbs: [{ label: 'Track', href: href('page', 'track') }, { label: 'Where things close', href: href('before') }, { label: 'Not found' }] }) +
          u.empty('none', 'There is no mission at this address. It may have been renamed.', { action: { label: 'Every closing point', href: href('before') } })) };
      }
      return { title: beforeTitle(m), html: page(withJump(assistant(m) + section(u.sectionHead('Every place things close') + closingList(m.key)))) };
    }
    if (!pr.isSet()) {
      return { title: 'Where things close', html: page(u.pageHead('Where things close', { lede: 'Story missions after which things close for good: points of no return, and the missions that end a missable.', crumbs: trail }) +
        u.note('info', esc('Set your place and this page prepares you for the next one.') + ' <a href="' + esc(href('page', 'start')) + '">Set your place</a>') +
        closingList()) };
    }
    if (pr.get().stage === 'finished') {
      return { title: 'Where things close', html: page(u.pageHead('Where things close', { crumbs: trail }) +
        u.note('info', esc('You have finished the story, so nothing more closes. What you missed, and what you can still get, is on Catch up.')) +
        '<div class="cluster">' + u.btn('Catch up', { href: href('page', 'catch-up'), kind: 'you', icon: 'chev' }) + '</div>' + closingList()) };
    }
    var nc = views().nextClosing ? views().nextClosing() : null;
    if (nc) return { title: beforeTitle(nc.mission), html: page(withJump(assistant(nc.mission) + section(u.sectionHead('Later places where things close') + closingList(nc.mission.key)))) };
    return { title: 'Where things close', html: page(u.pageHead('Where things close', { crumbs: trail }) +
      u.note('info', esc('Nothing tracked closes ahead of you, and you are past every documented point of no return.')) + closingList()) };
  }

  /* ================================================================
     Catch-up audit (#/catch-up)
     ================================================================ */

  var RECOVERABLE = { 'later-chapter': 1, 'post-story': 1, 'reload-only': 1 };

  function recoveryOf(it) {
    var e = it.entity ? store().entity(it.entity) : null;
    return e && e.missable ? e.missable.recovery || 'unknown' : 'unknown';
  }

  // Bulk answers. The keys of a group stay in this script, never in the page:
  // a row's key can name what a veiled row is. The page carries a group id.
  var bulkSets = {}, bulkSeq = 0;
  // The bell keeps its groups in a map of its own: Catch up drawn behind an
  // open bell starts its map again.
  function bulkId(keys, sets) { var id = 'g' + (++bulkSeq); (sets || bulkSets)[id] = keys.slice(); return id; }

  // UX-041: short words, one row of three at 320 px; the group's label says
  // what "all" means.
  var BULK_WORDS = { done: 'Got all', missed: 'Missed all', unsure: 'Not sure' };
  var ANSWER_WORDS = { done: 'got', missed: 'missed', unsure: 'not sure' };
  // mark (the bell, UX-086): the answer the whole group holds is pressed,
  // so a group answered with none of its rows on show says so.
  function bulkButtons(items, label, sets, mark) {
    var u = ui();
    if (items.length < 2) return '';
    var id = bulkId(items.map(function (it) { return it.key; }), sets);
    var held = null;
    if (mark) {
      held = track().state(items[0].key);
      items.forEach(function (it) { if (track().state(it.key) !== held) held = null; });
      if (held === 'open') held = null;
    }
    return '<div class="cluster bulk" role="group" aria-label="' + esc(label) + '">' +
      ['done', 'missed', 'unsure'].map(function (st) {
        var on = held === st;
        return u.btn(BULK_WORDS[st], { act: 'bulk-tick', data: { bulk: id, state: st }, kind: on ? 'you' : st === 'done' ? 'quiet' : 'ghost', pressed: mark ? on : undefined });
      }).join('') + '</div>';
  }

  // "2 of 2 answered: missed"; "3 of 4 answered: 2 got, 1 missed". Empty
  // while nothing in the group is answered.
  function answeredLine(items) {
    var c = { done: 0, missed: 0, unsure: 0 }, n = 0;
    items.forEach(function (it) { var st = track().state(it.key); if (c[st] !== undefined) { c[st]++; n++; } });
    if (!n) return '';
    var parts = ['done', 'missed', 'unsure'].filter(function (st) { return c[st]; });
    return n + ' of ' + items.length + ' answered: ' + (parts.length === 1 ? ANSWER_WORDS[parts[0]] :
      parts.map(function (st) { return c[st] + ' ' + ANSWER_WORDS[st]; }).join(', '));
  }

  act('bulk-tick', function (el, ev, d) {
    var keys = bulkSets[d.bulk] || bellSets[d.bulk];
    if (!keys || !keys.length || !d.state) return;
    var prev = keys.map(function (k) { return track().state(k); });
    keys.forEach(function (k) { track().set(k, d.state); });
    // In the bell the rows show their answers in place, and no toast lies
    // over them (UX-076).
    var body = VCA.sheet && VCA.sheet.isOpen() ? VCA.sheet.body() : null;
    if (bell && body && body.contains && body.contains(el)) { body.innerHTML = bellHtml(); return; }
    var words = { done: 'done', missed: 'missed', unsure: 'not sure' }[d.state];
    VCA.toast(plural(keys.length, 'item') + ' marked ' + words, {
      undo: function () { keys.forEach(function (k, i) { track().set(k, prev[i]); }); VCA.rerender({ keepScroll: true }); }
    });
    VCA.rerender({ keepScroll: true });
  });

  // Every tracked row, sorted into Catch up's piles. Each row once: tracked
  // items are de-duplicated by tick identity, so a row on two lists is one
  // row here. Track's total reads the same piles (round seven).
  function catchUpPiles() {
    var u = ui(), pr = profile(), s = store();
    var at = pr.bookmarkOrder(), ch = pr.chapterNow();
    var nc = views().nextClosing ? views().nextClosing() : null;
    var piles = { soon: [], recover: [], unknown: [], gone: [], unsure: [], nocut: [], calm: [] };
    var done = 0;
    trackedItems().forEach(function (it) {
      // Sort by the state the row had when the reader arrived, so a tick
      // changes the row in place instead of moving it to another pile.
      var st = u.placeState ? u.placeState(it.key) : track().state(it.key);
      var cut = it.cutoff ? s.entity(it.cutoff) : null;
      var co = cut ? orderOf(cut) : null;
      if (st === 'done') { done++; return; }
      var closed = co !== null && co <= at;
      // Probably not missable (D-043): kept apart, quietly, unless the reader
      // said they missed it.
      if (st !== 'missed' && u.unlikelyMissable && u.unlikelyMissable(it)) {
        if (closed || st === 'unsure') piles.calm.push(it);
        return;
      }
      if (!closed && st === 'open') {
        // Closing soon: before this chapter ends, or at the next closing point.
        if (co !== null && ((cut.chapter && cut.chapter <= ch) || (nc && co <= nc.order))) piles.soon.push(it);
        else if (co === null && (it.chapter || 99) <= ch) piles.nocut.push(it);
        return;
      }
      if (st === 'missed') {
        var rec = recoveryOf(it);
        if (RECOVERABLE[rec]) piles.recover.push(it);
        else if (rec === 'never') piles.gone.push(it);
        else piles.unknown.push(it); // answered, and no source says whether it returns (UX-077)
      } else {
        piles.unsure.push(it); // ticked "not sure", or closed and not answered yet
      }
    });
    piles.done = done;
    return piles;
  }

  // UX-012: a group over CATCH_FOLD rows starts closed. Closed, it prints its
  // heading, count and whole-group answer and no rows; "Show the rows" opens
  // it for this visit (and a tick keeps it open). Smaller groups show their
  // rows: folding them would save nothing.
  var CATCH_FOLD = 5, catchOpen = Object.create(null);
  act('catchup-open', function (el, ev, d) {
    if (!d.group) return;
    if (catchOpen[d.group]) delete catchOpen[d.group]; else catchOpen[d.group] = true;
    VCA.rerender({ keepScroll: true });
  });

  function catchUp() {
    var u = ui(), pr = profile(), p = pr.get(), s = store();
    if (!pr.isSet()) return needsPosition('Catch up', [{ label: 'Track', href: href('page', 'track') }, { label: 'Catch up' }]);
    if (p.stage === 'before') {
      return { title: 'Catch up', html: page(u.pageHead('Catch up', { crumbs: [{ label: 'Track', href: href('page', 'track') }, { label: 'Catch up' }] }) +
        u.empty('none', 'Nothing has closed yet: you have not started. Today has what to know before you do.', { action: { label: 'Go to Today', href: href('page', 'today') } })) };
    }
    bulkSets = {};
    var piles = catchUpPiles(), done = piles.done, ch = pr.chapterNow();
    var nc = views().nextClosing ? views().nextClosing() : null;
    var out = u.pageHead('Catch up', {
      crumbs: [{ label: 'Track', href: href('page', 'track') }, { label: 'Catch up' }],
      lede: 'Everything that has closed behind you, sorted by what you can still do about it. Answer a whole group at once, or one row at a time; “Not sure” is an honest answer.'
    });
    out += '<div class="figs">' +
      u.figure(piles.soon.length, 'still open, closing in this chapter', { accent: true, none: 'None closing soon' }) +
      u.figure(piles.recover.length, 'missed, recoverable', { none: 'None' }) +
      u.figure(piles.unknown.length, 'missed, return not known', { none: 'None' }) +
      u.figure(piles.gone.length, 'missed for good', { none: 'None' }) +
      u.figure(piles.unsure.length, 'not sure or unanswered', { none: 'None' }) + '</div>';
    if (done) out += '<p class="muted">' + esc(plural(done, 'tracked item') + ' already done.') + '</p>';

    var nextKey = nc ? nc.mission.key : null;
    function list(items, scope) { return u.checkList(items, { scope: scope, next: nextKey, foldDone: false }); }
    // The rows of a group, or, for a closed group over CATCH_FOLD rows, the
    // control that shows them. `bulk` (the whole-group answer) shows either way.
    function rowsOr(id, items, scope, bulk) {
      var big = items.length > CATCH_FOLD, open = !big || catchOpen[id];
      var ctl = big ? '<div class="cluster">' + u.btn(open ? 'Hide the rows' : 'Show the ' + items.length + ' rows',
        { act: 'catchup-open', data: { group: id }, kind: 'ghost', icon: 'chev', pressed: !!open }) + '</div>' : '';
      return (bulk || '') + ctl + (open ? list(items, scope) : '');
    }
    function pile(title, lede, items, scope, emptyMsg, extra) {
      return section(u.sectionHead(title, { count: items.length || null }) + (lede ? '<p class="muted">' + esc(lede) + '</p>' : '') +
        (items.length ? rowsOr(scope, items, scope, extra || '') : u.empty('none', emptyMsg)), title);
    }

    // Not sure: grouped by the mission where each closed, each group
    // answerable in one tap; the whole pile too (P9.2: 64 single answers).
    function unsurePile() {
      var items = piles.unsure;
      var title = 'Not sure, or not answered yet';
      if (!items.length) return pile(title, null, items, 'catchup-unsure', 'Nothing waiting for an answer.');
      var groups = [], byKey = {};
      items.forEach(function (it) {
        var cut = it.cutoff ? s.entity(it.cutoff) : null;
        var k = cut ? cut.key : '';
        if (!byKey[k]) { byKey[k] = { cut: cut, order: cut ? orderOf(cut) : 9999, items: [] }; groups.push(byKey[k]); }
        byKey[k].items.push(it);
      });
      groups.sort(function (a, b) { return a.order - b.order; });
      var body = '<p class="muted">' + esc('Closed and not answered, or answered “Not sure”. Grouped by the story mission where each one closed.') + '</p>';
      if (groups.length > 1) body += '<p>' + esc('All ' + items.length + ' at once:') + '</p>' + bulkButtons(items, 'Answer all ' + items.length);
      // Each group: its heading, count and whole-group answer; its rows when
      // small or opened (UX-012, replacing round five's folds, which printed
      // every row inside them).
      body += groups.map(function (g, i) {
        var head = g.cut ? 'Closed at ' + u.cutoffPhrase(g.cut) : 'No recorded closing mission';
        head = head.charAt(0).toUpperCase() + head.slice(1);
        var scope = 'catchup-unsure:' + i;
        return '<div class="stack">' + u.sectionHead(head, { level: 3, count: g.items.length }) +
          rowsOr('unsure:' + (g.cut ? g.cut.key : '-'), g.items, scope, bulkButtons(g.items, head)) + '</div>';
      }).join('');
      return section(u.sectionHead(title, { count: items.length }) + body, title);
    }

    out += pile('Still open, closing in this chapter', 'These close before your chapter ends, or at your next point of no return. Tick them as you get them.', piles.soon, 'catchup-soon', 'Nothing tracked closes before your chapter ends.');
    out += unsurePile();
    out += pile('Missed, but recoverable', 'Each says how to get it back.', piles.recover, 'catchup-recover',
      piles.unsure.length ? 'Nothing is marked missed and recoverable yet. Answer the rows above, and anything you missed that can be got back moves here with how.' : 'Nothing you marked missed can be recovered.');
    out += pile('Missed, and no source says whether it returns', 'You answered these. When a source says whether one can be got back, it moves to the pile that says so.', piles.unknown, 'catchup-unknown',
      'Nothing you marked missed is waiting on a source.');
    out += pile('Missed for good', 'Gone for this save. Worth knowing, not worth worrying about.', piles.gone, 'catchup-gone', 'Nothing marked missed for good.');

    if (piles.calm.length) {
      out += section(u.sectionHead('Probably done in the story already', { count: piles.calm.length }) +
        '<p class="muted">' + esc('Some guides list these as missable, but the story most likely gave them to you. Tick them if you can, or leave them: nothing here is a warning.') + '</p>' +
        rowsOr('catchup-calm', piles.calm, 'catchup-calm', bulkButtons(piles.calm, 'Answer these ' + piles.calm.length)), 'Probably done in the story');
    }

    if (piles.nocut.length) {
      out += section(u.sectionHead('Missables with no recorded cutoff', { count: piles.nocut.length }) +
        '<p class="muted">' + esc('We know these can be missed but not yet when they close. Tick them as you go.') + '</p>' +
        rowsOr('catchup-nocut', piles.nocut, 'catchup-nocut', ''), 'Missables with no recorded cutoff');
    }

    var notes = s.claims().filter(function (c) {
      return (c.tags.indexOf('missables') >= 0 || c.tags.indexOf('missable') >= 0) && c.chapterFrom && c.chapterFrom <= ch;
    });
    if (notes.length) {
      out += section(u.fold('What the notes say about missables behind you',
        u.claimList(topVisible(notes.slice().sort(function (a, b) { return b.impact - a.impact || (a.key < b.key ? -1 : 1); }), 6, 'catchup-notes'),
          { scope: 'catchup-notes', sort: 'none', limit: 6, compact: true, moreHref: href('tag', 'missables') })), 'Notes on missables');
    }
    if (nc) out += '<div class="cluster">' + u.btn('Before the next place things close', { href: href('before'), kind: 'you', icon: 'chev' }) + '</div>';
    return { title: 'Catch up', html: page(withJump(out, true)) };
  }

  /* ================================================================
     One chapter (#/chapter/<n>)
     ================================================================ */

  var KIND_FIRST = 20, KIND_STEP = 20;
  // "Show 20 more" under a kind tab: the address keeps how many, and the
  // page is drawn again where the reader is, so the new cards start under
  // the last one read.
  act('chapter-more', function (el, ev, d) {
    var k = parseInt(d.n, 10);
    if (k > 0) VCA.setQuery({ n: k });
  });
  var KIND_ORDER = ['warning', 'tip', 'strategy', 'mechanic', 'hidden-feature', 'fact', 'exploit', 'bug', 'recommendation', 'easter-egg', 'sentiment', 'rumour', 'meta'];

  function chapterPage(params, query) {
    var u = ui(), pr = profile(), s = store();
    var n = parseInt(params.n, 10);
    if (!(n >= 1 && n <= 5)) {
      return { title: 'Chapter', html: page(u.pageHead('No such chapter', { crumbs: [{ label: 'Browse', href: href('page', 'browse') }, { label: 'Chapters', href: href('type', 'chapter') }, { label: 'Not found' }] }) + u.empty('none', 'The game has five chapters.', { action: { label: 'Chapter 1', href: href('chapter', 1) } })) };
    }
    var title = chapterLabel(n);
    var you = pr.isSet() ? pr.chapterNow() : null;
    var rel = you === null ? null : you === n ? 'You are here' : you > n ? 'Behind you' : 'Ahead of you';
    var tabs = [];
    for (var i = 1; i <= 5; i++) tabs.push({ key: i, label: 'Ch ' + i, href: href('chapter', i) });
    // UX-040: the five tabs carry their numbers, ahead of the reader too, as
    // the chapter pickers do (overseer's ruling, 20 Dec): fixed labels, the
    // bare number and no name, printed past the redactor.
    var tabsHtml = '<div class="ch-tabs">' + (vis().reveal ? vis().reveal(function () { return u.tabs(tabs, n); }) : u.tabs(tabs, n)) + '</div>';
    var out = tabsHtml + u.pageHead(title, { kicker: rel || 'Chapter ' + n + ' of 5',
      crumbs: [{ label: 'Browse', href: href('page', 'browse') }, { label: 'Chapters', href: href('type', 'chapter') }, { label: title }] });
    // The chapter's own entry holds the notes about the chapter as a whole
    // (round five: "how many missions until the end" had no path from here).
    var ce = s.entity('chapter:chapter-' + n);
    if (ce && vis().entity(ce, { scope: 'chapter-entry:' + n }).open) {
      out += '<p class="muted">' + esc('Notes about the chapter as a whole are on its entry: ') + u.entityChip(ce, { scope: 'chapter-entry:' + n }) + '</p>';
    }

    // UX-083: the kind tabs and "Be more exact" each carry the other's
    // choice, so neither drops what the other set.
    var exactOn = !!(query.exact && you === n);
    var kindKeep = query.kind && KIND_ORDER.indexOf(query.kind) >= 0 ? query.kind : null;
    if (exactOn) {
      out += section(u.sectionHead('Find your exact place', { id: 'exact-1' }) +
        (views().exactPlace ? views().exactPlace(n, { doneHref: null, bell: true, id: 'chapter' }) : ''), 'Find your exact place');
    }

    // Missions in story order, relative to the bookmark.
    var missions = s.missions(n);
    var scope = 'chapter-missions:' + n;
    var split = vis().split(missions, { scope: scope });
    var at = pr.isSet() ? pr.bookmarkOrder() : 0, next = pr.isSet() ? pr.nextMission() : null;
    function row(m) {
      var o = orderOf(m);
      var state = !pr.isSet() ? '' : o <= at ? 'Done' : next && next.key === m.key ? 'Next' : 'Ahead';
      var vo = { scope: scope }, v = vis().entity(m, vo);
      var flag = m.sub.isPointOfNoReturn && v.open
        ? ' <a href="' + esc(href('before', m.key)) + '">' + esc('Point of no return') + '</a>' : '';
      // UX-101: a peek on this list opens the names, each marked "Peeked",
      // as every other peeked list does (the chip printed past the
      // redactor, as views-ref's openly does); the peeked line under the
      // table closes it again.
      var peeked = v.peeked && !vis().entity(m).open;
      var chip = peeked && vis().reveal ? vis().reveal(function () { return u.entityChip(m, vo); }) : u.entityChip(m, vo);
      return { order: o, mission: chip + (peeked ? u.peekedFlag() : '') + flag, state: state };
    }
    var cols = [{ key: 'order', label: '#', num: true }, { key: 'mission', label: 'Mission', html: true }, { key: 'state', label: 'For you' }];
    var doneRows = split.shown.filter(function (m) { return pr.isSet() && orderOf(m) <= at; }).map(row);
    var restRows = split.shown.filter(function (m) { return !(pr.isSet() && orderOf(m) <= at); }).map(row);
    var mHtml = '';
    if (!missions.length) mHtml = u.empty('gap', 'The story missions of this chapter are not documented yet.');
    else {
      // UX-025: at a narrow width each mission is one line (number, chip,
      // state), not two labelled rows: the .ms-line wrapper's own CSS.
      if (doneRows.length) mHtml += '<p>' + esc(plural(doneRows.length, 'story mission') + ' done in this chapter.') + '</p>' +
        '<div class="ms-line">' + (doneRows.length > 3 ? u.table(cols, doneRows.slice(-3), { caption: 'The last three you finished' }) : u.table(cols, doneRows, { caption: 'Done' })) + '</div>';
      if (restRows.length) mHtml += '<div class="ms-line">' + u.table(cols, restRows, { caption: doneRows.length ? 'Still to come' : 'Story missions in order' }) + '</div>';
      mHtml += u.veil(split.held, scope) + u.peekedLine(missions, scope, 'story mission');
      if (next && next.chapter === n) {
        mHtml += '<div class="cluster">' + u.btn('Mark the next one done', { act: 'advance', kind: 'you', icon: 'check' }) +
          (you === n && !query.exact ? u.btn('Be more exact', { href: href('chapter', n, kindKeep ? { exact: 1, kind: kindKeep } : { exact: 1 }), kind: 'ghost', land: 'exact-1' }) : '') + '</div>';
      }
    }
    out += section(u.sectionHead('Story missions', { count: missions.length || null }) + mHtml, 'Story missions');

    // Cutoffs.
    var cuts = cutoffsInChapter(n);
    var cHtml = cuts.length ? cuts.map(function (m) {
      var items = closingItems([m.key]);
      var open = items.filter(function (it) { return track().state(it.key) === 'open'; }).length;
      return '<div class="stack"><p>' + u.entityChip(m) + '</p><p class="muted">' +
        esc(items.length ? plural(items.length, 'tracked item') + ' close here, ' + open + ' still open.' : 'No tracked items recorded as closing here yet.') + '</p>' +
        (vis().entity(m).open ? '<div class="cluster">' + u.btn('Prepare for it', { href: href('before', m.key), kind: 'quiet' }) + '</div>' : '') + '</div>';
    }).join('') : u.empty('none', 'No point of no return is documented in this chapter.');
    out += section(u.sectionHead('Points of no return') + cHtml, 'Points of no return');

    // Notes windowed to this chapter, by kind.
    var claims = s.claims().filter(function (c) {
      if (!c.chapterFrom) return false;
      return c.chapterFrom === n || (c.chapterTo && c.chapterFrom <= n && c.chapterTo >= n);
    });
    var byKind = {};
    claims.forEach(function (c) { (byKind[c.kind] = byKind[c.kind] || []).push(c); });
    var kinds = KIND_ORDER.filter(function (k) { return byKind[k]; });
    var active = byKind[query.kind] ? query.kind : 'top';
    // UX-082: a kind tab changes the list under it and leaves the reader
    // where they are (contract C6).
    var ktabs = [{ key: 'top', label: 'Most useful', href: href('chapter', n, exactOn ? { exact: 1 } : undefined), land: 'here' }].concat(kinds.map(function (k) {
      return { key: k, label: s.label('claim_kind', k), href: href('chapter', n, exactOn ? { exact: 1, kind: k } : { kind: k }), count: byKind[k].length, land: 'here' };
    }));
    // UX-087 (L5): a kind prints its first 20 and a control for the next 20,
    // which keeps the reader where the new cards begin; ?n= holds how many.
    var kindLimit = Math.max(KIND_FIRST, parseInt(query.n, 10) || 0);
    var list = active === 'top'
      ? u.claimList(topVisible(claims.slice().sort(function (a, b) { return b.impact - a.impact; }), 8, 'chapter-top:' + n), { scope: 'chapter-top:' + n, sort: 'none', limit: 8 })
      : u.claimList(byKind[active], { scope: 'chapter-kind:' + n + ':' + active, sort: 'impact', limit: kindLimit, more: function (rest) {
        return '<div class="cluster">' + u.btn('Show ' + Math.min(KIND_STEP, rest) + ' more', { act: 'chapter-more', data: { n: kindLimit + KIND_STEP }, kind: 'ghost', icon: 'chev' }) +
          '<span class="muted">' + esc(plural(rest, 'more', 'more') + ' not shown yet') + '</span></div>';
      } });
    out += section(u.sectionHead('Notes for this chapter', { count: claims.length || null }) +
      (claims.length ? u.tabs(ktabs, active) + list : u.empty('gap', 'No notes are tied to this chapter yet.')), 'Notes for this chapter');

    // Entries first met here.
    var ents = s.entities().filter(function (e) { return e.chapter === n && !e.isStub && e.type !== 'mission' && e.type !== 'chapter'; })
      .sort(function (a, b) { return (b.claims.length - a.claims.length) || (a.key < b.key ? -1 : 1); });
    if (ents.length) {
      var eScope = 'chapter-ents:' + n;
      var eSplit = vis().split(ents, { scope: eScope });
      var shown = eSplit.shown.slice(0, 12);
      out += section(u.sectionHead('First met in this chapter', { count: ents.length }) +
        u.entityList(shown, { scope: eScope }) +
        (eSplit.shown.length > shown.length ? '<p class="muted">' + esc(plural(eSplit.shown.length - shown.length, 'more entry', 'more entries') + ' in Browse.') + '</p>' : '') +
        u.veil(eSplit.held, eScope), 'First met in this chapter');
    }
    return { title: vis().title(title), html: page(withJump(out)) };
  }

  /* ================================================================
     Trackers (#/track, #/track/<list>)
     ================================================================ */

  // What the progress bar does not say (it already gives "N of M done").
  function countsLine(r) {
    var parts = [];
    if (r.missed) parts.push(r.missed + ' missed');
    if (r.closed) parts.push(r.closed + ' closed, unanswered');
    if (r.unsure) parts.push(r.unsure + ' not sure');
    return parts.join(' · ');
  }
  function countsPara(r) {
    var t = countsLine(r);
    return t ? '<p class="muted">' + esc(t) + '</p>' : '';
  }

  function documentedMissables(scope) {
    var u = ui();
    var items = trackedItems().filter(function (it) { return it.checklist === 'missable'; });
    if (!items.length) return u.empty('gap', 'No missables are documented yet.');
    var nc = views().nextClosing ? views().nextClosing() : null;
    return u.checkList(items, { scope: scope, next: nc ? nc.mission.key : null });
  }

  // Any time, in the order a reader needs them: the hour-zero list, then the
  // list that counts others, then what it counts in the order its own rows
  // count them (a checklist's counted_by), then the rest as they come.
  // "before-you-start" is named because it is the hour-zero list Today
  // already names; no field says which list comes first in a playthrough.
  function anytimeOrder(list) {
    var s = store(), counters = {};
    list.forEach(function (cl) { if (cl.countedBy) counters[cl.countedBy.split('/')[0]] = true; });
    function rank(cl) {
      if (cl.key === 'before-you-start') return [0, 0];
      if (counters[cl.key]) return [1, 0];
      if (cl.countedBy) {
        var by = s.checklist(cl.countedBy.split('/')[0]);
        var at = by ? by.items.map(function (it) { return it.key; }).indexOf(cl.countedBy) : -1;
        if (at >= 0) return [2, at];
      }
      return [3, 0];
    }
    return list.map(function (cl, i) { return { cl: cl, r: rank(cl), i: i }; })
      .sort(function (a, b) { return a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.i - b.i; })
      .map(function (x) { return x.cl; });
  }

  function trackIndex() {
    var u = ui(), pr = profile(), s = store();
    var cls = s.checklists();
    var out = u.pageHead('Track', { lede: 'Checklists that survive between sessions, in this browser.' });
    if (pr.isSet()) out += '<div class="cluster">' + u.btn('Catch up', { href: href('page', 'catch-up'), kind: 'quiet' }) +
      (views().nextClosing && views().nextClosing() ? u.btn('Where things close next', { href: href('before'), kind: 'quiet', icon: 'chev' }) : '') + '</div>';
    // Across all lists, each row once: a row on two lists is counted on each
    // list below, but once here, as Catch up counts it (round seven).
    if (pr.isSet() && pr.get().stage !== 'before' && cls.length) {
      var unanswered = catchUpPiles().unsure.length;
      if (unanswered) out += '<p><a href="' + esc(href('page', 'catch-up')) + '">' + esc(unanswered + ' closed and not answered') + '</a>' +
        esc(' across all lists, each row counted once. A row on two lists counts on each list below.') + '</p>';
    }

    if (!cls.length) {
      out += u.note('info', esc('Checklists are being compiled. Until they land, the missables we have documented are below and can be ticked now.'));
      out += section(u.sectionHead('Documented missables') + documentedMissables('track-missables'), 'Documented missables');
      if (s.guides().length) out += '<div class="cluster">' + u.btn('Guides', { href: href('page', 'guides'), kind: 'ghost' }) + '</div>';
      return { title: 'Track', html: page(out) };
    }

    var nc0 = views().nextClosing ? views().nextClosing() : null;
    var at = pr.isSet() ? pr.bookmarkOrder() : 0, nextOrder = nc0 ? nc0.order : null;
    var split = ui().splitGuides(cls, { scope: 'track-lists' });
    function closesSoon(cl) {
      return nextOrder !== null && cl.items.some(function (it) {
        var m = it.cutoff ? s.entity(it.cutoff) : null, o = orderOf(m);
        return o !== null && o > at && o <= nextOrder && track().state(it.key) === 'open';
      });
    }
    var soon = [], byCh = {}, anytime = [];
    split.shown.forEach(function (cl) {
      if (closesSoon(cl)) soon.push(cl);
      else if (cl.chapterFrom) (byCh[cl.chapterFrom] = byCh[cl.chapterFrom] || []).push(cl);
      else anytime.push(cl);
    });
    // UX-026: one row a list: its name, its progress and what closes next.
    // The description is the list page's own lede, so it is read on opening.
    function nextOn(cl) {
      var best = null, bo = Infinity;
      cl.items.forEach(function (it) {
        if (it.isMissable === false || track().state(it.key) !== 'open') return;
        var m = it.cutoff ? s.entity(it.cutoff) : null, o = orderOf(m);
        if (o !== null && o > at && o < bo) { bo = o; best = m; }
      });
      return best;
    }
    function card(cl) {
      var r = track().progress(cl), nx = nextOn(cl);
      var bits = [r.done + ' of ' + r.total + ' done'];
      var counts = countsLine(r);
      if (counts) bits.push(counts);
      return '<div class="track-row"><a class="track-row-name" href="' + esc(href('checklist', cl.key)) + '">' + esc(cl.title) + '</a>' +
        '<span class="track-row-meta">' + esc(bits.join(' · ')) +
        (nx ? '<span class="track-row-next"> · ' + esc('next closes at ' + u.cutoffPhrase(nx, 'track-lists')) + '</span>' : '') + '</span>' +
        (r.total ? '<span class="prog-bar track-row-bar" aria-hidden="true"><i class="on" style="width:' + (r.done / r.total * 100).toFixed(2) + '%"></i><i class="miss" style="width:' + (r.missed / r.total * 100).toFixed(2) + '%"></i></span>' : '') +
        '</div>';
    }
    if (soon.length) out += section(u.sectionHead('Closing soon') + soon.map(card).join(''), 'Closing soon');
    Object.keys(byCh).sort().forEach(function (c) { out += section(u.sectionHead(chapterLabel(+c)) + byCh[c].map(card).join(''), 'Chapter ' + c); });
    if (anytime.length) out += section(u.sectionHead('Any time') + anytimeOrder(anytime).map(card).join(''), 'Any time');
    out += u.veil(split.held, 'track-lists');
    var loose = trackedItems().filter(function (it) { return it.checklist === 'missable'; });
    // Folded (round five): ten and more full rows pushed the lists' own
    // page far below the lists.
    if (loose.length) out += section(u.sectionHead('Missables not yet in a checklist', { count: loose.length }) +
      '<p class="muted">' + esc('Documented as missable, but not yet on any list above. They can be ticked here.') + '</p>' +
      u.fold('Show all ' + loose.length, documentedMissables('track-missables')), 'Other missables');
    return { title: 'Track', html: page(withJump(out, true)) };
  }

  // UX-017 / UX-042: a find box on a checklist over FIND_AT rows. The words
  // live in the address (?find=), so reload, Back and a shared link keep
  // them; typing goes through the app's find-text act, as on the reference
  // lists. Rows are matched on their printed words (redacted like the rest of
  // the page, so a find cannot match what is held back); the headings count
  // what the find leaves ("To do 4 of 135"), and no group is folded while a
  // find is on.
  var FIND_AT = 30;
  function foldText(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  function printedText(html) {
    return String(html || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  }
  function ofCount(n, all, want) { return want ? n + ' of ' + all : n; }

  // What a list's find box reads, said where it finds nothing.
  var FIND_READS = 'The find reads what a row prints: its name, its kind and its note.';
  function trackList(params, query) {
    var u = ui(), pr = profile();
    var cl = store().checklist(params.list);
    if (!cl) {
      return { title: 'Checklist', html: page(u.pageHead('Checklist', { crumbs: [{ label: 'Track', href: href('page', 'track') }, { label: 'Not found' }] }) +
        u.empty('none', 'There is no checklist at this address. It may have been renamed.', { action: { label: 'All checklists', href: href('page', 'track') } })) };
    }
    var lv = ui().visGuide(cl, { scope: 'list:' + cl.key });
    // A list with no recorded chapter is held as if ahead, but nothing says
    // it is later in the story (round five: Illegal Operations, any time).
    var title = lv.open ? cl.title : cl.chapterTo ? 'A checklist for later in the story' : 'A checklist held back';
    var out = u.pageHead(title, { lede: lv.open ? cl.summary : null, crumbs: [{ label: 'Track', href: href('page', 'track') }, { label: title }] });
    if (!lv.open) {
      out += u.veil(u.heldOne(lv, []), 'list:' + cl.key);
      return { title: title, html: page(out) };
    }
    var r = track().progress(cl);
    out += u.progress(r) + countsPara(r);
    var other = cl.items.filter(function (it) { return !track().forPlatform(it); }).length;
    if (other) out += '<p class="muted">' + esc(plural(other, 'item is', 'items are') + ' for the other console and not counted. Change console on You.') + '</p>';

    var scope = 'track:' + cl.key;
    var items = cl.items.filter(function (it) { return track().forPlatform(it); });
    var split = vis().split(items, { scope: scope });
    var nc = views().nextClosing ? views().nextClosing() : null;
    var next = nc ? nc.mission : null;
    var todo = [], missed = [], done = [];
    split.shown.forEach(function (it) {
      // Placed by the state the row had when the reader arrived (ui.placeState),
      // so a tick never moves the next row under the reader's thumb.
      var st = u.placeState ? u.placeState(it.key) : track().state(it.key);
      (st === 'done' ? done : st === 'missed' ? missed : todo).push(it);
    });
    var opts = { checklist: cl, scope: scope, next: next ? next.key : null, foldDone: false };
    var hasFind = split.shown.length > FIND_AT;
    var find = hasFind ? String((query && query.find) || '').trim().slice(0, 80) : '';
    var want = foldText(find);
    var matches = function (it) { return !want || foldText(printedText(u.checkItem(it, opts))).indexOf(want) >= 0; };
    var todoAll = todo.length, missedAll = missed.length, doneAll = done.length;
    if (want) { missed = missed.filter(matches); done = done.filter(matches); }
    // Items may sit under a heading of their own ("Often called missable, but not").
    var groups = [], byGroup = {};
    todo.forEach(function (it) {
      var g = it.group || '';
      if (!byGroup[g]) { byGroup[g] = []; groups.push(g); }
      byGroup[g].push(it);
    });
    // UX-010: within each group, To do runs in the order the rows close,
    // soonest first, by the story order of the mission that closes each one
    // (a row already past its point sorts first: it is asking what happened).
    // Rows that never close, or are probably not missable, follow in the
    // list's own order. The groups keep their order.
    // A row had only during its mission (UX-039) sorts at that mission, after
    // the rows that close when it starts.
    var closingAt = function (it) {
      var m = it.cutoff && it.isMissable !== false ? store().entity(it.cutoff) : null;
      var o = m ? store().storyOrder(m) : null;
      return o === null || o === undefined ? Infinity : o + (it.window === 'during' || it.window === 'risk' ? 0.5 : 0);
    };
    var closers = 0;
    groups.forEach(function (g) {
      var rows = byGroup[g], at = rows.map(closingAt);
      closers += at.filter(isFinite).length;
      byGroup[g] = rows.map(function (it, i) { return i; })
        .sort(function (a, b) { return (at[a] - at[b]) || (a - b); })
        .map(function (i) { return rows[i]; });
    });
    // A long list (round six: unique weapons grew to 135 rows in eight
    // groups) opens the groups holding a row that can still close, or the
    // first group when none does, and folds the rest under their names.
    // Short lists keep every group open.
    // Groups the reader may not see yet all print as one stand-in ("A group
    // you have not met"). When several share it, each is numbered, "(1 of
    // 5)", so they can be told apart, and they go last, in the order they
    // open: by chapter, then by grade, ties by how many rows they hold, then
    // as the list has them. Never in an order taken from their names, and
    // never in the slots their names would put them in.
    var headOf = Object.create(null), byShown = Object.create(null);
    groups.forEach(function (g) {
      headOf[g] = g;
      if (!g) return;
      var shown = vis().redact(g);
      if (shown !== g) (byShown[shown] = byShown[shown] || []).push(g);
    });
    var entityNamed = function (g) { return store().entities().find(function (e) { return e.name === g; }) || null; };
    var opensAt = function (g) { var e = entityNamed(g); return e ? [e.chapter || 99, e.spoiler || 0] : [99, 99]; };
    var veiledLast = [];
    Object.keys(byShown).forEach(function (shown) {
      var gs = byShown[shown];
      if (gs.length < 2) return;
      gs.sort(function (a, b) {
        var oa = opensAt(a), ob = opensAt(b);
        return oa[0] - ob[0] || oa[1] - ob[1] || byGroup[b].length - byGroup[a].length || groups.indexOf(a) - groups.indexOf(b);
      });
      gs.forEach(function (g, i) { headOf[g] = shown + ' (' + (i + 1) + ' of ' + gs.length + ')'; veiledLast.push(g); });
    });
    if (veiledLast.length) groups = groups.filter(function (g) { return veiledLast.indexOf(g) < 0; }).concat(veiledLast);
    // A find keeps, in each group, the rows it matches; a group it empties goes.
    var groupAll = {};
    groups.forEach(function (g) { groupAll[g] = byGroup[g].length; });
    if (want) {
      groups.forEach(function (g) { byGroup[g] = byGroup[g].filter(matches); });
      groups = groups.filter(function (g) { return byGroup[g].length; });
      todo = todo.filter(matches);
    }
    var LONG = 40;
    var foldGroups = !want && groups.length > 2 && todo.length > LONG;
    var urgent = groups.filter(function (g) { return byGroup[g].some(function (it) { return it.cutoff && it.isMissable; }); });
    if (!urgent.length) urgent = groups.slice(0, 1);
    var todoHtml = groups.map(function (g) {
      if (foldGroups && g && urgent.indexOf(g) < 0) return '<div class="track-group">' + u.fold(headOf[g], u.checkList(byGroup[g], opts), { count: byGroup[g].length }) + '</div>';
      return '<div class="track-group">' + (g ? u.sectionHead(headOf[g], { level: 3, count: ofCount(byGroup[g].length, groupAll[g], want) }) : '') + u.checkList(byGroup[g], opts) + '</div>';
    }).join('');
    var orderLine = closers > 1 ? '<p class="muted">' + esc('In the order they close, soonest first. Rows that do not close come after.') + '</p>' : '';
    var listOut = '';
    if (want && !todo.length && !missed.length && !done.length) {
      listOut += u.empty('none', { html: u.typed(find, 'No row on this list matches “\u0001”. ' + FIND_READS) }, { action: { label: 'Show every row', href: href('checklist', cl.key), kind: 'quiet' } });
    } else {
      listOut += section(u.sectionHead('To do', { count: want ? ofCount(todo.length, todoAll, want) : todo.length || null }) + orderLine +
        (todo.length ? todoHtml : u.empty('none', want ? { html: u.typed(find, 'No row to do matches “\u0001”. ' + FIND_READS) } : items.length ? 'Nothing left to do on this list.' : 'This list has no items yet.')), 'To do');
      if (missed.length) listOut += section(u.sectionHead('Missed', { count: ofCount(missed.length, missedAll, want) }) + u.checkList(missed, opts), 'Missed');
      if (done.length) listOut += section((want ? u.sectionHead('Done', { level: 3, count: ofCount(done.length, doneAll, want) }) : '') + u.checkList(done, Object.assign({}, opts, { foldDone: !want })), 'Done');
    }
    if (hasFind && typeof u.field === 'function') {
      var n = todo.length + missed.length + done.length;
      out += '<div role="search" class="track-find">' + u.typed(function () {
        return u.field({
          type: 'search', name: 'find', label: 'Find on this list', value: find,
          placeholder: 'Type part of a name', input: 'find-text'
        });
      }) + '<p class="muted" id="track-find-n" aria-live="polite">' +
        esc(want ? (n ? n + ' of ' + (todoAll + missedAll + doneAll) + (n === 1 ? ' row matches.' : ' rows match.') : '') : '') + '</p></div>';
    }
    out += '<div id="track-list">' + listOut + '</div>';
    out += u.veil(split.held, scope);
    return { title: title, html: page(out) };
  }

  /* ================================================================
     Stuck? Known problems by symptom (#/stuck)
     ================================================================ */

  // Built from what the store holds: claims of kind "bug", and claims tagged
  // as bugs, softlocks, progress blockers, crashes, saves or lockouts. Each
  // goes under the first symptom it matches (by tag, then by its own words).
  // The visibility rule still decides every card (claimList).
  var STUCK_TAGS = ['bug', 'bugs', 'softlock', 'progress-blocker', 'crash', 'character-lock', 'workaround'];
  var SYMPTOMS = [
    { key: 'wont-start', title: 'A mission will not start, or the story stops moving',
      lede: 'Missions that never appear, calls that never come, a character you cannot switch to.',
      tags: ['progress-blocker', 'character-switch', 'character-lock', 'phone', 'missions'],
      words: /mission|phone call|story call|switch|greyed|blocked|will not start|never (?:became|appear)/i },
    { key: 'crash-save', title: 'Crashes, freezes and saves',
      lede: 'The game crashing or hanging, autosaves not firing, progress lost.',
      tags: ['crash', 'saves', 'save', 'saving', 'stability'],
      words: /crash|freez|black.screen|autosave|save/i },
    { key: 'stuck-in-place', title: 'Stuck in place, or something will not stop',
      lede: 'Trapped inside a building, a wanted level you cannot lose, a camera that will not reset.',
      tags: ['softlock', 'wanted', 'wanted-level', 'camera'],
      words: /stuck|trapped|cannot lose|unable to lose|cannot interact|impossible to/i },
    { key: 'vanished', title: 'Something you own went missing',
      lede: 'Cars, garages, clothes or weapons that vanished.',
      tags: ['vehicles', 'garages', 'clothing', 'unique-weapons', 'weapons', 'registration'],
      words: /vanish|disappear|lost|missing/i },
    { key: 'money', title: 'Money, robberies and stores',
      lede: 'Payments that do not arrive, bags you cannot pick up, stores that stay shut.',
      tags: ['money', 'bank', 'interest', 'savings', 'robbery', 'fence', 'stash-bag', 'loot', 'price', 'dye-pack'],
      words: /money|interest|bag|store|price|robb/i },
    { key: 'other', title: 'Everything else', lede: 'Weather, graphics, controls and smaller problems.', tags: [], words: null }
  ];

  function stuckClaims() {
    return store().claims().filter(function (c) {
      if (c.status === 'debunked') return false;
      if (c.kind === 'bug') return true;
      if (c.tags.some(function (t) { return /^symptom-/.test(t); })) return true;
      return c.tags.some(function (t) { return STUCK_TAGS.indexOf(t) >= 0; });
    });
  }

  // The known problems recorded for a mission (or several), still-live ones
  // first. Not filtered by the rule: pass them to ui.claimList or vis.split.
  function problemsFor(keys) {
    keys = [].concat(keys || []);
    if (!keys.length) return [];
    return stuckClaims().filter(function (c) { return c.entities.some(function (k) { return keys.indexOf(k) >= 0; }); }).sort(stillFirst);
  }
  VCA.views.problemsFor = problemsFor;

  // A workaround is a note that says what to do about a problem: one linked
  // to it as "works-around" (preferred), or a non-bug note tagged
  // "workaround". It is listed under "What helps", not as a problem.
  function worksAround(c) {
    return (c.related || []).filter(function (r) { return r.type === 'works-around' && r.dir === 'out'; }).map(function (r) { return r.claim; });
  }
  function isWorkaround(c) {
    return c.kind !== 'bug' && (worksAround(c).length > 0 || c.tags.indexOf('workaround') >= 0);
  }

  // The data's own symptom tag wins ("symptom-<key>", round three, 5); the
  // guesses by tag and wording are the fallback.
  function symptomOf(c) {
    for (var k = 0; k < SYMPTOMS.length; k++) {
      if (c.tags.indexOf('symptom-' + SYMPTOMS[k].key) >= 0) return SYMPTOMS[k].key;
    }
    var target = worksAround(c).map(function (key) { return store().claim(key); }).filter(Boolean)[0];
    if (target && target !== c) return symptomOf(target);
    for (var i = 0; i < SYMPTOMS.length - 1; i++) {
      var sy = SYMPTOMS[i];
      if (c.tags.some(function (t) { return sy.tags.indexOf(t) >= 0; })) return sy.key;
    }
    for (var j = 0; j < SYMPTOMS.length - 1; j++) {
      if (SYMPTOMS[j].words && SYMPTOMS[j].words.test(c.text)) return SYMPTOMS[j].key;
    }
    return 'other';
  }

  // Still a problem first, then fixed by an update (with what the update did).
  // ...and within that, problems on the reader's own console before those
  // reported only on the other one.
  function stillFirst(a, b) {
    var ap = a.status === 'patched' ? 1 : 0, bp = b.status === 'patched' ? 1 : 0;
    var mine = profile().get().platform;
    var ao = a.platform && a.platform !== mine ? 1 : 0, bo = b.platform && b.platform !== mine ? 1 : 0;
    return ap - bp || ao - bo || (b.impact - a.impact) || (b.lastChecked || '').localeCompare(a.lastChecked || '') || (a.key < b.key ? -1 : 1);
  }

  // Problems that are not faults (round four: the judges' stuck readers asked
  // about dark nights, swapped buttons, subtitles, a mission they keep
  // failing, an update that will not install; none of it is a bug note, so
  // the page had no path to it). Each line leads to where the answer lives.
  // Guide links pass through ui.prose, which applies the visibility rule.
  function notAFault() {
    var u = ui(), pr = profile();
    var ch = pr.isSet() && pr.get().stage === 'playing' ? pr.chapterNow() : null;
    var rows = [
      ['A setting looks wrong: too dark, subtitles gone, buttons in the wrong place',
        'The settings and controls pages give each option, its menu path and its default. [[guide:before-you-start|Before you start]] has the values worth changing first, and [[guide:hidden-controls|Hidden controls]] the inputs the tutorial skips.',
        [['Settings', href('type', 'setting')], ['Controls', href('type', 'control')]]],
      ['A mission you keep failing',
        'Tips are kept on each mission’s own page. ' + (ch ? 'Your chapter’s page lists its missions.' : 'Each chapter’s page lists its missions.'),
        [[ch ? 'Chapter ' + ch + ' missions' : 'Chapters', ch ? href('chapter', ch) : href('page', 'browse')]]],
      ['An update will not install, or you are not sure you have it',
        'The patches page lists every update on record, with its version number for each console and what it fixed.',
        [['Patches', href('page', 'patches')]]]
    ];
    var body = u.sectionHead('Not a fault?', { level: 2, id: 'stuck-not-fault' }) + '<ul class="stack stuck-nf">' + rows.map(function (r) {
      return '<li><b>' + esc(r[0]) + '</b>' + u.prose(r[1]) + '<div class="cluster">' +
        r[2].map(function (l) { return u.btn(l[0], { href: l[1], kind: 'ghost' }); }).join('') + '</div></li>';
    }).join('') + '</ul>';
    return section(body, 'Not a fault?');
  }

  // query.see names the symptom the reader picked (round five): that group is
  // open and the others are folded; with no pick, the first two are open.
  // The pick is in the address, so a reload keeps it.
  var STUCK_FIRST_HERE = 5;
  function stuck(query) {
    var u = ui(), s = store();
    query = query || {};
    var arriving = !VCA.current || VCA.current().path !== '/stuck';
    var all = stuckClaims();
    var groups = {};
    all.forEach(function (c) { (groups[symptomOf(c)] = groups[symptomOf(c)] || []).push(c); });
    var out = u.pageHead('Stuck? Known problems', {
      crumbs: [{ label: 'Browse', href: href('page', 'browse') }, { label: 'Known problems' }],
      lede: 'Bugs, lockouts and missions that will not start, sorted by what you are seeing. Each note says how sure we are and whether an update fixed it.'
    });
    out += u.note('info', '<b>' + esc('First, in every case:') + '</b> ' +
      esc('make a manual save in a new slot if you can, then quit the game fully and start it again. Many of the problems below were fixed by an update, so check that yours is installed: ') +
      '<a href="' + esc(href('page', 'patches')) + '">Patches</a>.');
    var present = SYMPTOMS.filter(function (sy) { return groups[sy.key] && groups[sy.key].length; });
    if (!present.length) {
      out += u.empty('gap', 'No known problems are documented yet. If something is wrong in your game, search for what you see.', { action: { label: 'Search', href: href('page', 'search'), kind: 'quiet' } });
      return { title: 'Stuck? Known problems', html: page(out) };
    }
    // UX-011: "Where you are" first: the problems recorded for the reader's
    // last story mission and the next one. The rule decides every card
    // (claimList), and the missions are chips, which veil a held name.
    var pr = profile(), here = [];
    if (pr.isSet() && pr.get().stage === 'playing') {
      var bm = pr.get().bookmark ? s.entity(pr.get().bookmark) : null;
      var nx = pr.nextMission ? pr.nextMission() : null;
      [bm, nx].forEach(function (m) { if (m && here.indexOf(m) < 0) here.push(m); });
    }
    var hereKeys = here.map(function (m) { return m.key; });
    var hereNotes = problemsFor(hereKeys);
    if (hereNotes.length) {
      out += section(u.sectionHead('Where you are', { id: 'stuck-here', count: hereNotes.length }) +
        '<p class="muted">' + esc('Problems recorded for ') + here.map(function (m) { return u.entityChip(m, { scope: 'stuck-here' }); }).join(esc(' and ')) + '.</p>' +
        u.claimList(hereNotes, Object.assign({ scope: 'stuck-here', sort: 'none', compact: true }, query.all === 'here' ? { moreId: 'more-0-1', moreFrom: STUCK_FIRST_HERE } : { limit: STUCK_FIRST_HERE, moreHref: href('page', 'stuck', { all: 'here' }), moreLand: 'more-0-1' })), 'Where you are');
    }
    var picked = present.some(function (sy) { return sy.key === query.see; }) ? query.see : null;
    var openKeys = picked ? [picked] : present.slice(0, 2).map(function (sy) { return sy.key; });
    out += '<nav aria-label="Symptoms" class="stack">' + u.sectionHead('What are you seeing?', { level: 2 }) + '<ul class="stack">' +
      present.map(function (sy) {
        // The same counts as the group's own heading: problems, then helps.
        var list = groups[sy.key].filter(function (c) { return !isWorkaround(c); });
        var helpN = groups[sy.key].length - list.length;
        var fixed = list.filter(function (c) { return c.status === 'patched'; }).length;
        return '<li><a href="' + esc(href('page', 'stuck', { see: sy.key })) + '" data-act="stuck-jump" data-see="' + esc(sy.key) + '" data-target="' + esc('stuck-' + sy.key) + '"' +
          (picked === sy.key ? ' aria-current="true"' : '') + '>' + esc(sy.title) + '</a> ' +
          '<span class="muted">' + esc(plural(list.length, 'problem') + (fixed ? ', ' + fixed + ' fixed by an update' : '') + (helpN ? ', ' + helpN + (helpN === 1 ? ' that helps' : ' that help') : '')) + '</span></li>';
      }).join('') +
      '<li><a href="' + esc(href('page', 'stuck')) + '" data-act="stuck-jump" data-target="stuck-not-fault">' + esc('A setting, a mission you keep failing, an update') + '</a> ' +
      '<span class="muted">' + esc('not a fault') + '</span></li></ul></nav>';
    out += notAFault();
    // UX-011: each list in a group prints its first STUCK_FIRST notes and a
    // link to the rest (?all=<symptom>, so a reload keeps it open).
    // UX-089: the link lands on the first note it adds. The id is made from
    // the group's place and the list's (more-3-1), the same on both pages.
    var STUCK_FIRST = 5;
    var cap = function (key, id) {
      return query.all === key ? { moreId: id, moreFrom: STUCK_FIRST } : { limit: STUCK_FIRST, moreHref: href('page', 'stuck', { see: key, all: key }), moreLand: id };
    };
    present.forEach(function (sy, si) {
      var all = groups[sy.key].slice().sort(stillFirst);
      var helps = all.filter(isWorkaround);
      var list = all.filter(function (c) { return !isWorkaround(c); });
      var still = list.filter(function (c) { return c.status !== 'patched'; });
      var fixed = list.filter(function (c) { return c.status === 'patched'; });
      var head = u.sectionHead(sy.title, { id: 'stuck-' + sy.key, count: list.length }) + '<p class="muted">' + esc(sy.lede) + '</p>';
      var body = u.sectionHead('Still reported', { level: 3, count: still.length || null }) +
        u.claimList(still, Object.assign({ scope: 'stuck-still:' + sy.key, sort: 'none', compact: true,
          empty: 'Nothing here is reported as still happening. Everything recorded was fixed by an update (below).' }, cap(sy.key, 'more-' + (si + 1) + '-1')));
      if (helps.length) {
        body += u.sectionHead('What helps', { level: 3, count: helps.length }) +
          u.claimList(helps, Object.assign({ scope: 'stuck-helps:' + sy.key, sort: 'none', compact: true }, cap(sy.key, 'more-' + (si + 1) + '-2')));
      }
      if (fixed.length) {
        body += u.fold('Fixed by an update', u.claimList(fixed, Object.assign({ scope: 'stuck-fixed:' + sy.key, sort: 'none', compact: true }, cap(sy.key, 'more-' + (si + 1) + '-3'))), { count: fixed.length });
      }
      if (openKeys.indexOf(sy.key) < 0) {
        // Folded: the heading and what it holds stay in view, the notes wait.
        var what = [still.length ? still.length + ' still reported' : 'none still reported'];
        if (helps.length) what.push(helps.length + (helps.length === 1 ? ' that helps' : ' that help'));
        if (fixed.length) what.push(fixed.length + ' fixed by an update');
        body = u.fold('Show these notes: ' + what.join(', '), body);
      }
      out += section(head + body, sy.title);
    });
    out += section(u.sectionHead('Not here?') +
      '<p>' + esc('The Almanac holds only what a source has reported. If your problem is not listed, it is not documented yet: that is not the same as unknown. Search for what you see, in your own words.') + '</p>' +
      // Round five (development bank: "official list of known bugs", "where do
      // I report a bug"): Rockstar's own record, and an honest gap.
      (s.entity('term:rockstar-support') ? '<p>' + esc('Rockstar’s own list of what each update fixed is in its patch notes on ') +
        u.entityChip('term:rockstar-support') + '. ' +
        (s.claim('meta-tech.patch-notes-live-on-support') ? '<a href="' + esc(href('claim', 'meta-tech.patch-notes-live-on-support')) + '">' + esc('Where to find them') + '</a>. ' : '') +
        esc('The Almanac has no note yet on how to report a bug to Rockstar.') + '</p>' : '') +
      '<div class="cluster">' + u.btn('Search', { href: href('page', 'search'), kind: 'quiet' }) +
      u.btn('Where things close', { href: href('before'), kind: 'ghost' }) + '</div>', 'Not here?');
    var res = { title: 'Stuck? Known problems', html: page(out) };
    // Arriving by an address that names a pick (a reload, a shared link):
    // go to that group once the shell has finished placing the page.
    if (picked && arriving) res.after = function () { setTimeout(function () { jumpTo('stuck-' + picked); }, 0); };
    return res;
  }

  // A "Do first" line for a dispute goes to its card on the same page (hash routing owns the fragment).
  act('before-jump', function (el, ev, d) { jumpTo(d.target); });

  function jumpTo(id) {
    var t = id ? document.getElementById(id) : null;
    if (!t) return;
    t.scrollIntoView({ block: 'start' });
    t.setAttribute('tabindex', '-1');
    t.focus({ preventScroll: true });
  }

  act('stuck-jump', function (el, ev, d) {
    // A symptom: remember the pick in the address (which opens its group and
    // folds the rest), then go to it. "Not a fault" is only a jump.
    if (d.see && VCA.setQuery) VCA.setQuery({ see: d.see });
    jumpTo(d.target);
  });

  /* ================================================================
     Routes
     ================================================================ */

  route('/before/:mission?', before);
  route('/stuck', function (params, query) { return stuck(query); });
  route('/catch-up', function () { return catchUp(); });
  route('/chapter/:n', chapterPage);
  route('/track', function () { return trackIndex(); });
  route('/track/:list', trackList);
})();
