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

  function page(html) { return '<div class="page stack">' + html + '</div>'; }
  function section(html, label) {
    return '<section class="stack"' + (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + html + '</section>';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function orderOf(e) { return e ? store().storyOrder(e) : null; }
  function chapterLabel(n) { return views().chapterLabel ? views().chapterLabel(n) : 'Chapter ' + n; }
  function trackedItems() { return views().trackedItems ? views().trackedItems() : []; }
  function topVisible(list, n, scope) { return views().topVisible ? views().topVisible(list, n, scope) : list.slice(0, n); }

  function needsPosition(title) {
    var u = ui();
    return {
      title: title,
      html: page(u.pageHead(title) + u.empty('none', 'This page works from your place in the game, and that is not set yet.',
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

  var bell = null; // { missions: [key], title }

  function bellHtml() {
    var u = ui();
    var items = closingItems(bell.missions);
    var last = store().entity(bell.missions[bell.missions.length - 1]);
    return '<div class="stack">' +
      '<p>' + esc('These closed when you went past ' + vis().name(last) + '. Did you get them?') + '</p>' +
      u.checkList(items, { scope: 'bell', foldDone: false }) +
      '<p class="muted">' + esc('Nothing is assumed. Anything you leave unanswered stays on your tracker as closed, unanswered.') + '</p>' +
      '<div class="cluster">' + u.btn('Done for now', { act: 'sheet-close', kind: 'primary' }) + '</div></div>';
  }

  function ringBell(missionKeys) {
    var open = closingItems(missionKeys).filter(function (it) { return track().state(it.key) === 'open'; });
    if (!open.length) return;
    bell = { missions: missionKeys };
    VCA.sheet.open({
      title: 'Closing bell',
      html: bellHtml(),
      onClose: function () { bell = null; VCA.rerender({ keepScroll: true }); }
    });
  }

  act('sheet-redraw', function () {
    var body = VCA.sheet.body();
    if (bell && body) body.innerHTML = bellHtml();
    else VCA.rerender({ keepScroll: true });
  });

  // data-mission given: move to just after that mission ("I'm past it").
  // Otherwise: one main mission on ("Mark done"). One undo either way.
  act('advance', function (el, ev, d) {
    var pr = profile(), s = store();
    var from = pr.bookmarkOrder();
    var crossed = [], last = null;
    if (d.mission || d.next) {
      var target = d.mission ? s.entity(d.mission) : pr.nextCutoff(); // data-next: a veiled cutoff is never named in the page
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
    VCA.toast('Marked done: ' + vis().name(last), {
      undo: function () { pr.undoAdvance(); VCA.sheet.close(); VCA.rerender({ keepScroll: true }); }
    });
    VCA.rerender({ keepScroll: true });
    ringBell(crossed);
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

  // A veiled mission's stand-in makes a poor title ("Before A later mission").
  function beforeTitle(m) {
    return vis().entity(m).open ? 'Before ' + vis().name(m) : 'Your next point of no return';
  }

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

  function assistant(m) {
    var u = ui(), pr = profile(), s = store();
    var at = pr.bookmarkOrder(), order = orderOf(m);
    var next = pr.nextCutoff();
    var name = vis().name(m);
    var out = '';
    var past = order !== null && order <= at;
    var where;
    if (past) where = 'You are past this one.';
    else if (next && next.key === m.key) where = 'This is your next point of no return.';
    else {
      var between = s.missions().filter(function (x) { var o = orderOf(x); return o > at && o < order; }).length;
      where = between ? plural(between, 'story mission') + ' before it.' : 'It is your next story mission.';
    }
    out += u.pageHead(beforeTitle(m), {
      kicker: 'Point of no return',
      lede: 'Starting this mission closes things for good. There is no mission replay.',
      crumbs: [{ label: 'Points of no return', href: href('before') }, { label: name }]
    });
    out += '<p>' + esc(where) + (m.chapter ? ' ' + esc(chapterLabel(m.chapter) + '.') : '') + '</p>';

    // Do first.
    var related = aboutMission(m, '*').concat(aboutMission(m, 'point-of-no-return'));
    var seen = {}, act = [];
    related.forEach(function (c) {
      if (seen[c.key] || !ACTION_KINDS[c.kind]) return;
      seen[c.key] = true;
      act.push(c);
    });
    // Only confirmed or reported notes are instructions. Weaker ones are listed
    // separately, never dropped.
    var firm = act.filter(function (c) { return c.status === 'confirmed' || c.status === 'reported'; });
    var soft = act.filter(function (c) { return firm.indexOf(c) < 0; });
    out += section(u.sectionHead('Do first') +
      u.note('info', '<b>' + esc('Make a manual save in a new slot') + '</b> ' + esc('before you start it, so you can come back if anything here turns out wrong.')) +
      u.claimList(firm, { scope: 'before-do:' + m.key, sort: 'impact', empty: 'No further confirmed steps are recorded for this one.' }) +
      (soft.length ? u.sectionHead('Some players also report', { level: 3 }) + u.claimList(soft, { scope: 'before-soft:' + m.key, sort: 'status', compact: true }) : ''), 'Do first');

    // Still open.
    var items = closingItems([m.key]);
    var still = '';
    if (items.length) {
      still += u.checkList(items, { scope: 'before-open:' + m.key, next: m.key });
    } else {
      still += u.empty('gap', 'No tracked missables are recorded as closing here yet.');
    }
    var missNotes = store().claims().filter(function (c) {
      return (c.tags.indexOf('missables') >= 0 || c.tags.indexOf('missable') >= 0) &&
        (c.entities.indexOf(m.key) >= 0 || (c.chapterTo === m.chapter && cutoffsInChapter(m.chapter).length === 1));
    });
    if (missNotes.length) {
      still += u.sectionHead('What the notes say about missables here', { level: 3 }) +
        u.claimList(missNotes, { scope: 'before-missnotes:' + m.key, sort: 'impact', compact: true, limit: 6 });
    }
    out += section(u.sectionHead('Still open', { count: items.filter(function (it) { return track().state(it.key) === 'open'; }).length || null }) + still, 'Still open');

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
    var scope = 'before-carry:' + m.key;
    var split = vis().split(carry, { scope: scope });
    var rows = split.shown.map(function (c) {
      var v = vis().claim(c, { scope: scope });
      var text = v.open ? c.text : c.action;
      return {
        topic: (TOPICS[topicOf(c)] || ['Other'])[0],
        note: '<a href="' + esc(href('claim', c.key)) + '">' + esc(text) + '</a>' +
          (c.dispute ? ' <a href="' + esc(href('dispute', c.dispute)) + '">' + esc('See both sides') + '</a>' : ''),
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
    if (!past && (vis().entity(m).open || (next && next.key === m.key))) {
      out += section('<div class="cluster">' + u.btn('I’m past it', { act: 'advance', data: vis().entity(m).open ? { mission: m.key } : { next: 1 }, kind: 'you', icon: 'chev' }) + '</div>' +
        '<p class="muted">' + esc('Moves your place to just after this mission and asks about anything that closed. You can undo it.') + '</p>', 'Move past it');
    }
    return out;
  }

  function cutoffList() {
    var u = ui(), pr = profile(), at = pr.bookmarkOrder(), next = pr.nextCutoff();
    var cuts = store().cutoffs();
    if (!cuts.length) return u.empty('gap', 'No points of no return are documented yet.');
    var rows = cuts.map(function (m) {
      var o = orderOf(m), state = o <= at ? 'Behind you' : next && next.key === m.key ? 'Next' : 'Ahead';
      var open = vis().entity(m).open;
      return {
        mission: u.entityChip(m) + (open ? ' <a href="' + esc(href('before', m.key)) + '">' + esc('Prepare') + '</a>' : ''),
        chapter: m.chapter ? 'Chapter ' + m.chapter : '',
        state: state
      };
    });
    return u.table([{ key: 'mission', label: 'Mission', html: true }, { key: 'chapter', label: 'Chapter' }, { key: 'state', label: 'For you' }], rows,
      { caption: 'Every documented point of no return' });
  }

  function before(params) {
    var u = ui(), pr = profile(), s = store();
    if (params.mission) {
      var m = s.entity('mission:' + params.mission);
      if (!m || m.type !== 'mission') {
        return { title: 'Point of no return', html: page(u.pageHead('Point of no return') +
          u.empty('none', 'There is no mission at this address. It may have been renamed.', { action: { label: 'All points of no return', href: href('before') } })) };
      }
      return { title: beforeTitle(m), html: page(assistant(m) + section(u.sectionHead('All points of no return') + cutoffList())) };
    }
    if (!pr.isSet()) {
      return { title: 'Points of no return', html: page(u.pageHead('Points of no return', { lede: 'Missions after which things close for good.' }) +
        u.note('info', esc('Set your place and this page prepares you for the next one.') + ' <a href="' + esc(href('page', 'start')) + '">Set your place</a>') +
        cutoffList()) };
    }
    var next = pr.nextCutoff();
    if (next) return { title: beforeTitle(next), html: page(assistant(next) + section(u.sectionHead('All points of no return') + cutoffList())) };
    return { title: 'Points of no return', html: page(u.pageHead('Points of no return') +
      u.note('info', esc('You are past every documented point of no return.')) + cutoffList()) };
  }

  /* ================================================================
     Catch-up audit (#/catch-up)
     ================================================================ */

  var RECOVERABLE = { 'later-chapter': 1, 'post-story': 1, 'reload-only': 1 };

  function recoveryOf(it) {
    var e = it.entity ? store().entity(it.entity) : null;
    return e && e.missable ? e.missable.recovery || 'unknown' : 'unknown';
  }

  function catchUp() {
    var u = ui(), pr = profile(), p = pr.get(), s = store();
    if (!pr.isSet()) return needsPosition('Catch up');
    if (p.stage === 'before') {
      return { title: 'Catch up', html: page(u.pageHead('Catch up') +
        u.empty('none', 'Nothing has closed yet: you have not started. Today has what to know before you do.', { action: { label: 'Go to Today', href: href('page', '') } })) };
    }
    var at = pr.bookmarkOrder(), next = pr.nextCutoff(), nextOrder = next ? orderOf(next) : null;
    var ch = pr.chapterNow();
    var piles = { soon: [], recover: [], gone: [], unsure: [], nocut: [] };
    var done = 0;
    trackedItems().forEach(function (it) {
      var st = track().state(it.key);
      var cut = it.cutoff ? s.entity(it.cutoff) : null;
      var co = cut ? orderOf(cut) : null;
      if (st === 'done') { done++; return; }
      var closed = co !== null && co <= at;
      if (!closed && st === 'open') {
        if (co !== null && nextOrder !== null && co <= nextOrder) piles.soon.push(it);
        else if (co === null && (it.chapter || 99) <= ch) piles.nocut.push(it);
        return;
      }
      if (st === 'missed') {
        var rec = recoveryOf(it);
        if (RECOVERABLE[rec]) piles.recover.push(it);
        else if (rec === 'never') piles.gone.push(it);
        else piles.unsure.push(it);
      } else {
        piles.unsure.push(it); // ticked "not sure", or closed and not answered yet
      }
    });

    var out = u.pageHead('Catch up', {
      lede: 'Everything that has closed behind you, sorted by what you can still do about it. Tick what you remember; “Not sure” is an honest answer.'
    });
    out += '<div class="figs">' +
      u.figure(piles.soon.length, 'still open, closing soon', { accent: true, none: 'None closing soon' }) +
      u.figure(piles.recover.length, 'missed, recoverable', { none: 'None' }) +
      u.figure(piles.gone.length, 'missed for good', { none: 'None' }) +
      u.figure(piles.unsure.length, 'not sure or unanswered', { none: 'None' }) + '</div>';
    if (done) out += '<p class="muted">' + esc(plural(done, 'tracked item') + ' already done.') + '</p>';

    function pile(title, lede, items, scope, emptyMsg) {
      return section(u.sectionHead(title, { count: items.length || null }) + (lede ? '<p class="muted">' + esc(lede) + '</p>' : '') +
        (items.length ? u.checkList(items, { scope: scope, next: next ? next.key : null, foldDone: false }) : u.empty('none', emptyMsg)), title);
    }
    out += pile('Still open, closing soon', next ? 'These close at or before your next point of no return.' : null, piles.soon, 'catchup-soon', 'Nothing tracked closes before your next point of no return.');
    out += pile('Missed, but recoverable', 'Each says how to get it back.', piles.recover, 'catchup-recover', 'Nothing you marked missed can be recovered, or nothing is marked missed.');
    out += pile('Missed for good', 'Gone for this save. Worth knowing, not worth worrying about.', piles.gone, 'catchup-gone', 'Nothing marked missed for good.');
    out += pile('Not sure', 'Closed and not answered yet, or you are not sure. Answer when you know.', piles.unsure, 'catchup-unsure', 'Nothing waiting for an answer.');

    if (piles.nocut.length) {
      out += pile('Missables with no recorded cutoff', 'We know these can be missed but not yet when they close. Tick them as you go.', piles.nocut, 'catchup-nocut', '');
    }

    var notes = s.claims().filter(function (c) {
      return (c.tags.indexOf('missables') >= 0 || c.tags.indexOf('missable') >= 0) && c.chapterFrom && c.chapterFrom <= ch;
    });
    if (notes.length) {
      out += section(u.sectionHead('What the notes say about missables behind you') +
        u.claimList(topVisible(notes.slice().sort(function (a, b) { return b.impact - a.impact || (a.key < b.key ? -1 : 1); }), 8, 'catchup-notes'),
          { scope: 'catchup-notes', sort: 'none', limit: 8, compact: true, moreHref: href('tag', 'missables') }), 'Notes on missables');
    }
    if (next) out += '<div class="cluster">' + u.btn('Before your next point of no return', { href: href('before', next.key), kind: 'you', icon: 'chev' }) + '</div>';
    return { title: 'Catch up', html: page(out) };
  }

  /* ================================================================
     One chapter (#/chapter/<n>)
     ================================================================ */

  var KIND_ORDER = ['warning', 'tip', 'strategy', 'mechanic', 'hidden-feature', 'fact', 'exploit', 'bug', 'recommendation', 'easter-egg', 'sentiment', 'rumour', 'meta'];

  function chapterPage(params, query) {
    var u = ui(), pr = profile(), s = store();
    var n = parseInt(params.n, 10);
    if (!(n >= 1 && n <= 5)) {
      return { title: 'Chapter', html: page(u.pageHead('No such chapter') + u.empty('none', 'The game has five chapters.', { action: { label: 'Chapter 1', href: href('chapter', 1) } })) };
    }
    var title = chapterLabel(n);
    var you = pr.isSet() ? pr.chapterNow() : null;
    var rel = you === null ? null : you === n ? 'You are here' : you > n ? 'Behind you' : 'Ahead of you';
    var tabs = [];
    for (var i = 1; i <= 5; i++) tabs.push({ key: i, label: 'Ch ' + i, href: href('chapter', i) });
    var out = u.tabs(tabs, n) + u.pageHead(title, { kicker: rel || 'Chapter ' + n + ' of 5' });

    if (query.exact && you === n) {
      out += section(u.sectionHead('Find your exact place') +
        (views().missionStepper ? views().missionStepper(n, { doneHref: href('chapter', n) }) : ''), 'Find your exact place');
    }

    // Missions in story order, relative to the bookmark.
    var missions = s.missions(n);
    var scope = 'chapter-missions:' + n;
    var split = vis().split(missions, { scope: scope });
    var at = pr.isSet() ? pr.bookmarkOrder() : 0, next = pr.isSet() ? pr.nextMission() : null;
    function row(m) {
      var o = orderOf(m);
      var state = !pr.isSet() ? '' : o <= at ? 'Done' : next && next.key === m.key ? 'Next' : 'Ahead';
      var flag = m.sub.isPointOfNoReturn && vis().entity(m, { scope: scope }).open
        ? ' <a href="' + esc(href('before', m.key)) + '">' + esc('Point of no return') + '</a>' : '';
      return { order: o, mission: u.entityChip(m) + flag, state: state };
    }
    var cols = [{ key: 'order', label: '#', num: true }, { key: 'mission', label: 'Mission', html: true }, { key: 'state', label: 'For you' }];
    var doneRows = split.shown.filter(function (m) { return pr.isSet() && orderOf(m) <= at; }).map(row);
    var restRows = split.shown.filter(function (m) { return !(pr.isSet() && orderOf(m) <= at); }).map(row);
    var mHtml = '';
    if (!missions.length) mHtml = u.empty('gap', 'The story missions of this chapter are not documented yet.');
    else {
      if (doneRows.length) mHtml += '<p>' + esc(plural(doneRows.length, 'story mission') + ' done in this chapter.') + '</p>' +
        (doneRows.length > 3 ? u.table(cols, doneRows.slice(-3), { caption: 'The last three you finished' }) : u.table(cols, doneRows, { caption: 'Done' }));
      if (restRows.length) mHtml += u.table(cols, restRows, { caption: doneRows.length ? 'Still to come' : 'Story missions in order' });
      mHtml += u.veil(split.held, scope);
      if (next && next.chapter === n) {
        mHtml += '<div class="cluster">' + u.btn('Mark the next one done', { act: 'advance', kind: 'you', icon: 'check' }) +
          (you === n && !query.exact ? u.btn('Be more exact', { href: href('chapter', n, { exact: 1 }), kind: 'ghost' }) : '') + '</div>';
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
    var ktabs = [{ key: 'top', label: 'Most useful', href: href('chapter', n) }].concat(kinds.map(function (k) {
      return { key: k, label: s.label('claim_kind', k), href: href('chapter', n, { kind: k }), count: byKind[k].length };
    }));
    var list = active === 'top'
      ? u.claimList(topVisible(claims.slice().sort(function (a, b) { return b.impact - a.impact; }), 8, 'chapter-top:' + n), { scope: 'chapter-top:' + n, sort: 'none', limit: 8 })
      : u.claimList(byKind[active], { scope: 'chapter-kind:' + n + ':' + active, sort: 'impact' });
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
    return { title: title, html: page(out) };
  }

  /* ================================================================
     Trackers (#/track, #/track/<list>)
     ================================================================ */

  function countsLine(r) {
    var parts = [r.done + ' done'];
    if (r.missed) parts.push(r.missed + ' missed');
    if (r.closed) parts.push(r.closed + ' closed, unanswered');
    if (r.unsure) parts.push(r.unsure + ' not sure');
    return parts.join(' · ');
  }

  function documentedMissables(scope) {
    var u = ui();
    var items = trackedItems().filter(function (it) { return it.checklist === 'missable'; });
    if (!items.length) return u.empty('gap', 'No missables are documented yet.');
    var next = profile().isSet() ? profile().nextCutoff() : null;
    return u.checkList(items, { scope: scope, next: next ? next.key : null });
  }

  function trackIndex() {
    var u = ui(), pr = profile(), s = store();
    var cls = s.checklists();
    var out = u.pageHead('Track', { lede: 'Checklists that survive between sessions, in this browser.' });
    if (pr.isSet()) out += '<div class="cluster">' + u.btn('Catch up', { href: href('page', 'catch-up'), kind: 'quiet' }) +
      (pr.nextCutoff() ? u.btn('Next point of no return', { href: href('before'), kind: 'quiet', icon: 'chev' }) : '') + '</div>';

    if (!cls.length) {
      out += u.note('info', esc('Checklists are being compiled. Until they land, the missables we have documented are below and can be ticked now.'));
      out += section(u.sectionHead('Documented missables') + documentedMissables('track-missables'), 'Documented missables');
      if (s.guides().length) out += '<div class="cluster">' + u.btn('Guides', { href: href('page', 'guides'), kind: 'ghost' }) + '</div>';
      return { title: 'Track', html: page(out) };
    }

    var at = pr.isSet() ? pr.bookmarkOrder() : 0, next = pr.isSet() ? pr.nextCutoff() : null, nextOrder = next ? orderOf(next) : null;
    var split = vis().split(cls.map(function (cl) { return Object.assign({}, cl, { chapter: cl.chapterFrom }); }), { scope: 'track-lists' });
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
    function card(cl) {
      var r = track().progress(cl);
      return '<div class="stack"><a href="' + esc(href('checklist', cl.key)) + '">' + esc(cl.title) + '</a>' +
        (cl.summary ? '<p class="muted">' + esc(cl.summary) + '</p>' : '') + u.progress(r) + '<p class="muted">' + esc(countsLine(r)) + '</p></div>';
    }
    if (soon.length) out += section(u.sectionHead('Closing soon') + soon.map(card).join(''), 'Closing soon');
    Object.keys(byCh).sort().forEach(function (c) { out += section(u.sectionHead(chapterLabel(+c)) + byCh[c].map(card).join(''), 'Chapter ' + c); });
    if (anytime.length) out += section(u.sectionHead('Any time') + anytime.map(card).join(''), 'Any time');
    out += u.veil(split.held, 'track-lists');
    var loose = trackedItems().filter(function (it) { return it.checklist === 'missable'; });
    if (loose.length) out += section(u.sectionHead('Missables not yet in a checklist') + documentedMissables('track-missables'), 'Other missables');
    return { title: 'Track', html: page(out) };
  }

  function trackList(params) {
    var u = ui(), pr = profile();
    var cl = store().checklist(params.list);
    if (!cl) {
      return { title: 'Checklist', html: page(u.pageHead('Checklist') +
        u.empty('none', 'There is no checklist at this address. It may have been renamed.', { action: { label: 'All checklists', href: href('page', 'track') } })) };
    }
    var lv = vis().entity(Object.assign({}, cl, { chapter: cl.chapterFrom }), { scope: 'list:' + cl.key });
    var title = lv.open ? cl.title : 'A checklist for later in the story';
    var out = u.pageHead(title, { lede: lv.open ? cl.summary : null, crumbs: [{ label: 'Track', href: href('page', 'track') }, { label: title }] });
    if (!lv.open) {
      out += u.veil({ total: 1, spoiler: lv.reason === 'spoiler' ? 1 : 0, horizon: lv.reason === 'horizon' ? 1 : 0, floor: 0, items: [] }, 'list:' + cl.key);
      return { title: title, html: page(out) };
    }
    var r = track().progress(cl);
    out += u.progress(r) + '<p class="muted">' + esc(countsLine(r)) + '</p>';
    var other = cl.items.filter(function (it) { return !track().forPlatform(it); }).length;
    if (other) out += '<p class="muted">' + esc(plural(other, 'item is', 'items are') + ' for the other console and not counted. Change console on You.') + '</p>';

    var scope = 'track:' + cl.key;
    var items = cl.items.filter(function (it) { return track().forPlatform(it); });
    var split = vis().split(items, { scope: scope });
    var next = pr.isSet() ? pr.nextCutoff() : null;
    var todo = [], missed = [], done = [];
    split.shown.forEach(function (it) {
      var st = track().state(it.key);
      (st === 'done' ? done : st === 'missed' ? missed : todo).push(it);
    });
    var opts = { checklist: cl, scope: scope, next: next ? next.key : null, foldDone: false };
    // Items may sit under a heading of their own ("Often called missable, but not").
    var groups = [], byGroup = {};
    todo.forEach(function (it) {
      var g = it.group || '';
      if (!byGroup[g]) { byGroup[g] = []; groups.push(g); }
      byGroup[g].push(it);
    });
    var todoHtml = groups.map(function (g) {
      return (g ? u.sectionHead(g, { level: 3, count: byGroup[g].length }) : '') + u.checkList(byGroup[g], opts);
    }).join('');
    out += section(u.sectionHead('To do', { count: todo.length || null }) +
      (todo.length ? todoHtml : u.empty('none', items.length ? 'Nothing left to do on this list.' : 'This list has no items yet.')), 'To do');
    if (missed.length) out += section(u.sectionHead('Missed', { count: missed.length }) + u.checkList(missed, opts), 'Missed');
    if (done.length) out += section(u.checkList(done, Object.assign({}, opts, { foldDone: true })), 'Done');
    out += u.veil(split.held, scope);
    return { title: title, html: page(out) };
  }

  /* ================================================================
     Routes
     ================================================================ */

  route('/before/:mission?', before);
  route('/catch-up', function () { return catchUp(); });
  route('/chapter/:n', chapterPage);
  route('/track', function () { return trackIndex(); });
  route('/track/:list', trackList);
})();
