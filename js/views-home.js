/* Vice City Almanac · views-home.js
 *
 * Today (#/), setup (#/start) and You (#/me): the pages built around the
 * reader's position. See blueprint/02-blueprint.md §2–§4 and
 * blueprint/03-frontend-contract.md.
 *
 * Rules kept here: no filtering by spoiler, horizon or status outside
 * VCA.vis; every list that withholds renders its veil; entity names reach
 * the page only through ui.entityChip or vis.name.
 */
(function () {
  'use strict';

  var VCA = (window.VCA = window.VCA || {});

  function ui() { return VCA.ui; }
  function store() { return VCA.store; }
  function profile() { return VCA.profile; }
  function vis() { return VCA.vis; }
  function track() { return VCA.track; }
  function esc(s) { return VCA.ui.esc(s); }
  function href(kind, key, query) { return VCA.href(kind, key, query); }

  // VCA.route and VCA.act are defined in store.js, the first script to load.
  var route = VCA.route, act = VCA.act;

  function page(html) { return '<div class="page stack">' + html + '</div>'; }
  function section(html, label) {
    return '<section class="stack"' + (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + html + '</section>';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  // The "On this page" row (ui.jumpRow) on Today (UX-068), built from the
  // sections it prints, before the section that holds the first heading.
  function withJump(html) {
    var h = html.indexOf('<h2 class="shead-title"');
    if (h < 0) return html;
    var i = html.lastIndexOf('<section', h);
    if (i < 0) i = h;
    var row = ui().jumpRow(html.slice(i));
    return row ? html.slice(0, i) + row + html.slice(i) : html;
  }

  /* ================================================================
     Shared position helpers (also used by views-play.js via VCA.views)
     ================================================================ */

  function orderOf(e) { return e ? store().storyOrder(e) : null; }

  // The reader's chapter for display: 1–5, or null when not started or finished.
  function chapterNow() {
    var p = profile().get();
    if (!profile().isSet() || p.stage !== 'playing') return p.stage === 'before' && profile().isSet() ? 1 : null;
    return p.chapter;
  }

  // "Chapter 3" plus its title, the title only when the chapter may be named.
  // The two chapter pickers (setup step 2, the Position select on #/me):
  // every choice carries its number, even a chapter ahead of the reader,
  // because the control exists to pick one of five and the five are already
  // shown (overseer's ruling, 20 Dec). Only the bare "Chapter N" is printed
  // past the redactor; a held chapter's name never reaches the label, since
  // chapterLabel names only a chapter vis opens. Nothing else D-059 hides
  // changes: this is for these two controls alone.
  function pickerNumber(text, fn) {
    return /^Chapter [1-5]$/.test(text) && vis().reveal ? vis().reveal(fn) : fn();
  }

  function chapterLabel(n) {
    var ch = store().chapters()[n - 1];
    if (ch && vis().entity(ch).open && ch.name) {
      return /^chapter\s+\d/i.test(ch.name) ? ch.name : 'Chapter ' + n + ': ' + ch.name;
    }
    return 'Chapter ' + n;
  }

  // One thing, one row: a row that points at an entry is ticked under the
  // entry, so the same thing listed in two checklists (Francisco's LMG in the
  // Chapter 4 list and in Unique weapons) is one tracked item, not two.
  function tickKeyOf(it) {
    var ci = store().checklistItem ? store().checklistItem(it.key) : null;
    return (ci && ci.tickKey) || it.tickKey || it.key;
  }

  // Everything trackable as a missable: checklist items, plus missable
  // entries that no checklist covers yet (ticked under their own key).
  // De-duplicated by tick identity; the chapter missables lists win, so a
  // row keeps the wording of the list a reader is most likely to tick.
  function trackedItems() {
    var out = [], covered = {}, seen = {};
    var lists = store().checklists().map(function (cl, i) { return { cl: cl, i: i }; }).sort(function (a, b) {
      var am = /^missables-/.test(a.cl.key) ? 0 : 1, bm = /^missables-/.test(b.cl.key) ? 0 : 1;
      return am - bm || a.i - b.i;
    });
    lists.forEach(function (x) {
      x.cl.items.forEach(function (it) {
        if (it.entity) covered[it.entity] = true;
        if (!track().forPlatform(it)) return;
        var k = tickKeyOf(it);
        if (seen[k]) return;
        seen[k] = true;
        out.push(it);
      });
    });
    store().entities().forEach(function (e) {
      if (e.missable && !covered[e.key] && !seen[e.key]) { seen[e.key] = true; out.push(entityItem(e)); }
    });
    return out;
  }

  /* ---------- closing points: where tracked things close ---------- */

  // A closing point is a story mission at which tracked things close for
  // good: every documented point of no return, plus every mission named as an
  // item's cutoff (the Chapter 3 finale closes most of that chapter's
  // missables without being flagged a point of no return). In story order.
  function closingPoints() {
    var s = store(), by = {}, list = [];
    function add(m) {
      if (!m || by[m.key] || orderOf(m) === null) return;
      by[m.key] = { mission: m, order: orderOf(m), ponr: !!(m.sub && m.sub.isPointOfNoReturn), items: [] };
      list.push(by[m.key]);
    }
    s.cutoffs().forEach(add);
    trackedItems().forEach(function (it) {
      if (!it.cutoff) return;
      var m = s.entity(it.cutoff);
      add(m);
      if (m && by[m.key]) by[m.key].items.push(it);
    });
    return list.sort(function (a, b) { return a.order - b.order; });
  }

  // Rows a list keeps though they are probably not missable (ui.unlikelyMissable)
  // are not counted as things closing: they would read as a warning.
  function openAt(point) {
    var u = ui();
    return point.items.filter(function (it) { return track().state(it.key) === 'open' && !(u.unlikelyMissable && u.unlikelyMissable(it)); });
  }

  // The closing points still ahead of the reader that matter: a point of no
  // return always, any other only while something tracked there is open.
  function closingAhead() {
    var pr = profile();
    if (!pr.isSet() || pr.get().stage === 'finished') return [];
    var at = pr.bookmarkOrder();
    return closingPoints().filter(function (p) { return p.order > at && (p.ponr || openAt(p).length); });
  }
  function nextClosing() { return closingAhead()[0] || null; }

  // How far a closing point is, in story missions, counting it.
  function missionsUntil(point) {
    var at = profile().bookmarkOrder();
    return store().missions().filter(function (m) { var o = orderOf(m); return o > at && o <= point.order; }).length;
  }
  function whenPhrase(point) {
    var k = missionsUntil(point);
    if (k <= 1) return 'It is your next story mission.';
    return 'It is ' + k + ' story missions away, counting it' + (point.mission.chapter ? ', in ' + chapterLabel(point.mission.chapter) : '') + '.';
  }

  // A title that reads whether or not the mission may be named.
  function closingTitle(point) {
    var m = point.mission;
    // UX-039: a point where everything is had inside the mission is "During".
    var word = duringOnly(point) ? 'During ' : 'Before ';
    if (vis().entity(m).open) return word + vis().name(m);
    var ch = m.chapter ? store().missions(m.chapter) : [];
    var last = ch.length && ch[ch.length - 1].key === m.key;
    // A mission outside the story order (a side mission) has no number to give.
    if (point.order === null || point.order === undefined) return word + (m.chapter ? 'a mission in Chapter ' + m.chapter : 'a later mission');
    return last ? word + 'the last story mission of Chapter ' + m.chapter : word + 'story mission ' + point.order;
  }
  // Not a point of no return, and every tracked row that closes there is had,
  // or can be lost, only inside the mission (missable.window "during" or "risk").
  function duringOnly(point) {
    return !point.ponr && point.items.length > 0 && point.items.every(function (it) { return it.window === 'during' || it.window === 'risk'; });
  }

  /* ---------- the fast way to say where you are ---------- */

  // A move made outside setup can be undone from the page; a move made in
  // setup is the reader's starting point, not a move (walkthrough P1.2).
  var lastMove = null;
  var stepping = false; // the one-at-a-time stepper is in use: keep its fold open
  function noteMove(text) { lastMove = text || 'Your last move'; }
  function forgetMove() { lastMove = null; }

  // UX-090: what the last Restore brought in and what it replaced, with the
  // backup text of the profile from before it, for the rest of the visit.
  // { line, before } — before is null when nothing was set.
  var lastRestore = null;
  // UX-097: the undo is one step, like a move's. The reader's next write of
  // any kind (a tick, a star, a limit, a lens, a move, another restore)
  // withdraws it, so it can never take what was done after the restore. The
  // count line stays for the visit without its button.
  var restoring = false;
  if (VCA.profile && VCA.profile.onChange) VCA.profile.onChange(function (st, what) {
    // UX-102: another tab reset or restored the profile: the last move and
    // the last restore were this tab's, under the profile it replaced.
    if (what && what.replaced) { lastMove = null; lastRestore = null; return; }
    if (!restoring && lastRestore) lastRestore.before = null;
  });
  function profileSummary(st) {
    var where = st.stage === 'before' ? 'not started' : st.stage === 'finished' ? 'story finished' : 'Chapter ' + st.chapter;
    var ticks = Object.keys(st.ticks || {}).length, stars = (st.stars || []).length;
    return [where, ticks ? plural(ticks, 'tick') : null, stars ? plural(stars, 'saved note') : null].filter(Boolean).join(', ');
  }

  // The missions of one chapter in a single drop-down: "the last story
  // mission I finished". Options carry story numbers, never keys: a held-back
  // mission's key would name it. Names come from vis.name; a held-back one is
  // listed by number.
  function missionPicker(n, opts) {
    opts = opts || {};
    var u = ui(), pr = profile(), p = pr.get();
    var missions = store().missions(n);
    if (!missions.length) return u.empty('gap', 'The story missions of this chapter are not documented yet, so your chapter is as exact as it gets.');
    var at = pr.isSet() ? pr.bookmarkOrder() : 0;
    var held = 0, chosen = '';
    var options = missions.map(function (m, i) {
      var open = vis().entity(m).open;
      if (!open) held++;
      var o = orderOf(m);
      if (pr.isSet() && p.bookmark === m.key) chosen = String(o);
      var text = (i + 1) + '. ' + (open ? vis().name(m) : 'Story mission ' + o + ' (name held back)');
      return '<option value="' + esc(o) + '"' + (pr.isSet() && p.bookmark === m.key ? ' selected' : '') + '>' + esc(text) + '</option>';
    });
    var id = 'pick-' + n + (opts.id ? '-' + opts.id : '');
    // In setup (opts.numbered) the chapter's bare number is printed, as on the
    // chapter pickers: a typed address (#/start?step=3&ch=4) is a way in too.
    // These two lines carry the number and fixed words, never a name.
    var chText = function (t) { return opts.numbered ? pickerNumber('Chapter ' + n, esc.bind(null, t)) : esc(t); };
    var startOpt = '<option value=""' + (chosen ? '' : ' selected') + '>' + chText('None yet: I am at the start of Chapter ' + n) + '</option>';
    var done = missions.filter(function (m) { return orderOf(m) <= at; }).length;
    return '<form class="stack picker" data-submit="pick-mission" data-chapter="' + esc(n) + '"' + (opts.doneHref ? ' data-done="' + esc(opts.doneHref) + '"' : '') + (opts.bell ? ' data-bell="1"' : '') + '>' +
      '<label class="stack" for="' + esc(id) + '"><span><b>' + chText('Last story mission you finished in Chapter ' + n) + '</b></span>' +
      '<span class="muted">' + esc(missions.length + ' story missions, in order. The pause menu’s story list shows the last one you finished.') + '</span></label>' +
      '<select id="' + esc(id) + '" name="mission">' + startOpt + options.join('') + '</select>' +
      (held ? '<p class="muted">' + esc(plural(held, 'name is', 'names are') + ' held back by your spoiler setting and listed by number.') + '</p>' : '') +
      '<div class="cluster"><button type="submit" class="btn btn-primary">' + u.icon('check') + '<span>' + esc(opts.submit || 'Set my place') + '</span></button>' +
      (opts.extra || '') + '</div>' +
      (pr.isSet() && p.stage === 'playing' && p.chapter === n ? '<p class="muted">' + esc(done ? plural(done, 'story mission') + ' of this chapter behind you now.' : 'You are at the start of this chapter now.') + '</p>' : '') +
      '</form>';
  }

  // Finishing the story lifts the spoiler limit to everything, with an undo
  // (overseer ruling).
  function finishStory() {
    // profile.finish() places the reader at finished and lifts the limit;
    // undoAdvance() puts back both the place and the limit.
    var pr = profile();
    pr.finish();
    return function undo() { pr.undoAdvance(); };
  }

  function entityItem(e) {
    return {
      key: e.key, checklist: 'missable', label: null, labelIsOwn: false,
      entity: e.key, claim: e.missable.claim || null, cutoff: e.missable.cutoff || null,
      window: e.missable.window || 'before', isMissable: true, chapter: e.chapter || e.missable.cutoffChapter || null,
      spoiler: e.spoiler || 0, platform: null, note: e.missable.note || null
    };
  }

  // The chapter in which an item stops being available, when known.
  function closeChapter(it) {
    if (it.cutoff) {
      var m = store().entity(it.cutoff);
      if (m && m.chapter) return m.chapter;
    }
    var e = it.entity ? store().entity(it.entity) : null;
    if (e && e.missable && e.missable.cutoffChapter) return e.missable.cutoffChapter;
    return null;
  }

  // Walk a ranked list and keep the prefix that yields n visible claims, so
  // the veil counts only what would have ranked above the cut.
  function topVisible(list, n, scope) {
    var out = [], seen = 0;
    for (var i = 0; i < list.length && seen < n; i++) {
      var v = vis().claim(list[i], { scope: scope });
      out.push(list[i]);
      if (v.open || v.action) seen++;
    }
    return out;
  }

  /* ---------- the mission-by-mission stepper ("Be more exact") ---------- */

  // Shows one main mission of chapter n at a time: "Have you finished X?".
  // Names after the bookmark are never rendered; vis.name decides each one.
  // opts.doneHref: where "That's where I am" goes.
  function missionStepper(n, opts) {
    opts = opts || {};
    var u = ui(), p = profile();
    var missions = store().missions(n);
    if (!missions.length) return u.empty('gap', 'The missions of this chapter are not documented yet.');
    var at = p.isSet() ? p.bookmarkOrder() : 0;
    var done = missions.filter(function (m) { return orderOf(m) <= at; });
    var current = null;
    for (var i = 0; i < missions.length; i++) if (orderOf(missions[i]) > at) { current = missions[i]; break; }
    var out = '';
    if (done.length) {
      var last = done[done.length - 1];
      out += '<p>' + esc(plural(done.length, 'story mission') + ' of ' + missions.length + ' done in this chapter. Last: ') + u.entityChip(last) + '</p>';
    } else {
      out += '<p>' + esc('None of this chapter’s ' + missions.length + ' story missions marked yet.') + '</p>';
    }
    if (!current) {
      out += u.note('info', esc(n < 5 ? 'That was the last story mission of the chapter.' : 'That was the last story mission.'));
      out += '<div class="cluster">' + u.btn('Continue', { href: opts.doneHref || href('page', 'today'), kind: 'primary' }) + '</div>';
      return out;
    }
    var open = vis().entity(current).open;
    if (open) {
      out += '<h2>' + esc('Have you finished ' + vis().name(current) + '?') + '</h2>';
    } else {
      out += '<h2>' + esc('Have you finished the next story mission?') + '</h2>' +
        u.note('info', esc('Your spoiler setting keeps its name back. Raise your spoiler level to grade 1 or more to step through by name, or stop here: your chapter is enough for most pages.'));
    }
    out += '<div class="cluster">' +
      (open ? u.btn('Yes, done', { act: 'step-yes', data: { mission: current.key }, kind: 'primary', icon: 'check' }) : '') +
      u.btn('Not yet: I am here', { href: opts.doneHref || href('page', 'today'), kind: 'quiet' }) +
      (p.canUndo() && lastMove && done.length ? u.btn('Undo last', { act: 'undo-move', kind: 'ghost' }) : '') +
      '</div>';
    return out;
  }

  // "Be more exact": the picker first (one choice, one tap to save), the
  // one-at-a-time stepper second for a reader who does not know the name.
  function exactPlace(n, opts) {
    opts = opts || {};
    var u = ui();
    return missionPicker(n, { doneHref: opts.doneHref, bell: opts.bell, id: opts.id, numbered: opts.numbered }) +
      u.fold('Not sure which it was? Go one mission at a time', '<div class="stack">' + missionStepper(n, opts) + '</div>', { open: !!opts.stepOpen || stepping });
  }
  VCA.views = VCA.views || {};
  VCA.views.exactPlace = exactPlace;

  VCA.views = VCA.views || {};
  VCA.views.missionStepper = missionStepper;
  VCA.views.trackedItems = trackedItems;
  VCA.views.closeChapter = closeChapter;
  VCA.views.chapterLabel = chapterLabel;
  VCA.views.topVisible = topVisible;
  VCA.views.tickKeyOf = tickKeyOf;
  VCA.views.closingPoints = closingPoints;
  VCA.views.closingAhead = closingAhead;
  VCA.views.nextClosing = nextClosing;
  VCA.views.missionsUntil = missionsUntil;
  VCA.views.openAt = openAt;
  VCA.views.whenPhrase = whenPhrase;
  VCA.views.closingTitle = closingTitle;
  VCA.views.duringOnly = duringOnly;
  VCA.views.missionPicker = missionPicker;
  VCA.views.noteMove = noteMove;
  VCA.views.finishStory = finishStory;

  /* ================================================================
     Today (#/)
     ================================================================ */

  var STATUS_RANK = { confirmed: 6, reported: 5, disputed: 4, anecdotal: 3, patched: 2, lead: 1, debunked: 0 };

  // The quick-reference row: the six things readers come back for.
  function firstRow() {
    var u = ui(), s = store(), links = [];
    function guide(key, label, icon) {
      var g = s.guide(key);
      if (g && vis().split([g], { scope: 'today-quick' }).shown.length) {
        links.push(u.btn(label, { href: href('guide', key), kind: 'ghost', icon: icon }));
      }
    }
    links.push(u.btn('Controls', { href: href('type', 'control'), kind: 'ghost', icon: 'control' }));
    links.push(u.btn('Settings', { href: href('type', 'setting'), kind: 'ghost', icon: 'setting' }));
    guide('money', 'Money', 'item');
    guide('stat-training', 'Stats', 'stat');
    guide('heat-and-profile', 'Wanted', 'warn');
    if (s.checklists().length) links.push(u.btn('Missables', { href: href('page', 'track'), kind: 'ghost', icon: 'track' }));
    links.push(u.btn('Stuck?', { href: href('page', 'stuck'), kind: 'ghost', icon: 'gap' }));
    return '<nav class="cluster" aria-label="Quick reference">' + links.join('') + '</nav>';
  }

  // Shown only after a move the reader made here (not their setup answers).
  function undoControl() {
    if (!lastMove || !profile().canUndo()) return '';
    return '<div class="cluster">' + ui().btn('Undo: ' + lastMove, { act: 'undo-move', kind: 'ghost', icon: 'undo' }) + '</div>';
  }

  // The before-you-start guide inline, when it exists. The first section is
  // open; the rest fold, so Today stays short (walkthrough P1.1: 10,040 px).
  function guideInline(g) {
    var u = ui(), out = '';
    var split = vis().split([g], { scope: 'today-guide' });
    if (!split.shown.length) return u.veil(split.held, 'today-guide');
    out += u.sectionHead(g.title, { kicker: 'Before you press start', href: href('guide', g.key), linkLabel: 'Open the guide' });
    if (g.summary) out += '<p class="lede">' + esc(g.summary) + '</p>';
    g.sections.forEach(function (sec, i) {
      var body = '';
      sec.blocks.forEach(function (b) {
        if (b.kind === 'prose' && b.prose) body += u.prose(b.prose);
        else if (b.kind === 'claim' && b.claim) body += u.claimCard(b.claim, { scope: 'today-guide:' + b.claim });
        else if (b.kind === 'entity' && b.entity) body += u.entityCard(b.entity);
        else if (b.kind === 'checklist' && b.checklist) {
          var cl = store().checklist(b.checklist);
          if (cl) body += '<p><a href="' + esc(href('checklist', cl.key)) + '">' + esc(cl.title) + '</a></p>' + u.progress(track().progress(cl));
        }
      });
      out += i === 0
        ? section((sec.heading ? '<h3>' + esc(sec.heading) + '</h3>' : '') + body)
        : u.fold(sec.heading || 'More', '<div class="stack">' + body + '</div>');
    });
    return section(out, 'Before you press start');
  }

  function essentials(scope, limit) {
    var u = ui();
    var cands = store().claims({ audience: 'beginner' }).filter(function (c) {
      // The spoiler-free essentials are, by definition, the grade 0 notes for
      // every chapter; vis still decides what of them is shown.
      return c.spoiler === 0 && !c.chapterFrom && c.impact >= 2 && c.status !== 'debunked';
    }).sort(function (a, b) {
      return (b.impact - a.impact) || (STATUS_RANK[b.status] - STATUS_RANK[a.status]) || (a.key < b.key ? -1 : 1);
    });
    return u.claimList(topVisible(cands, limit, scope), {
      scope: scope, sort: 'none', limit: limit, dismissable: true,
      empty:'The essentials are still being written up.'
    });
  }

  function beforeYouStart(scope) {
    var g = store().guide('before-you-start');
    if (g) return guideInline(g);
    return section(ui().sectionHead('Before you press start', { kicker: 'New-player essentials' }) + essentials(scope, 6));
  }

  // Today for a reader with no place set (#/today): set it, the quick row,
  // and what to know before starting.
  function todayUnset() {
    var u = ui();
    var out = u.pageHead('Today', { crumbs: [{ label: 'Home', href: href('page', '') }, { label: 'Today' }] }) + youSwitch('today');
    out += '<div class="cluster">' + u.btn('Set your place', { href: href('page', 'start'), kind: 'primary', icon: 'chev' }) + '</div>';
    out += firstRow();
    out += beforeYouStart('today-essentials');
    return { title: 'Today', html: page(withJump(out)) };
  }

  // The You section's two pages (D-091): links, not script tabs.
  function youSwitch(here) {
    var items = [['today', 'Today'], ['me', 'Place and settings']];
    return '<nav class="you-switch cluster" aria-label="Your section">' + items.map(function (it) {
      return '<a class="btn btn-' + (it[0] === here ? 'you' : 'ghost') + '" href="' + esc(href('page', it[0])) + '"' +
        (it[0] === here ? ' aria-current="page"' : '') + '><span>' + esc(it[1]) + '</span></a>';
    }).join('') + '</nav>';
  }

  // Claims whose check history moved since the reader last looked.
  function changedSince(p) {
    var runs = store().runs(), newer = {};
    if (p.seenRun) {
      for (var i = 0; i < runs.length && runs[i].key !== p.seenRun; i++) newer[runs[i].key] = true;
    }
    if (!p.lastVisit && !p.seenRun) return null;
    return store().claims().filter(function (c) {
      return c.checks.some(function (k) {
        if (k.outcome === 'held') return false;
        return (p.lastVisit && k.on > p.lastVisit) || (k.run && newer[k.run]);
      });
    });
  }

  function spoilerWords(p) {
    if (p.stage === 'finished' && p.ceiling >= 3) return 'Nothing is held back.';
    // D-043 wording (spoiler-rule engineer, round four). A reader with no
    // position, or not started, has no chapter of their own yet: at grade 0
    // that means no names at all, so the line says so.
    if (p.ceiling === 0 && !p.set) return 'No names until you say where you are.';
    if (p.ceiling === 0 && p.stage === 'before') return 'No names until you start playing.';
    return p.ceiling === 0 ? 'Nothing ahead of where you are.' : 'Spoilers ahead of you up to grade ' + p.ceiling + '.';
  }

  function positionLine(p) {
    var u = ui(), s, exact = '';
    if (p.stage === 'before') s = esc('You have not started yet.');
    else if (p.stage === 'finished') s = esc('You have finished the story.');
    else {
      var bm = p.bookmark ? store().entity(p.bookmark) : null;
      if (bm) s = esc(chapterLabel(p.chapter)) + esc(', after ') + u.entityChip(bm) + '.';
      else {
        // Choosing a chapter is not the same as being at its start (P3.1).
        s = esc(chapterLabel(p.chapter) + '. Your last mission is not set, so you count as at the chapter’s start.');
        exact = ' <a href="' + esc(href('chapter', p.chapter, { exact: 1 })) + '" data-land="exact-1">Set your last mission</a>.';
      }
    }
    return '<p class="lede">' + s + exact + ' <span class="muted">' + esc(spoilerWords(p)) + '</span> ' +
      '<a href="' + esc(href('page', 'me')) + '">Change</a></p>';
  }

  function listOpen(cl) {
    var n = 0, total = 0;
    cl.items.forEach(function (it) {
      if (!track().forPlatform(it)) return;
      total++;
      if (track().state(it.key) === 'open' && !track().isClosed(it)) n++;
    });
    return { open: n, total: total };
  }

  function soonWords(point) {
    var k = missionsUntil(point);
    return k <= 1 ? 'when your next story mission starts' : 'in ' + k + ' story missions';
  }

  // Claims about the next few story missions and the next closing point come
  // first, so Today moves when the reader moves (walkthrough P3.9).
  function rankedForPosition(claims) {
    var at = profile().bookmarkOrder(), keys = {};
    store().missions().filter(function (m) { return orderOf(m) > at; }).slice(0, 3).forEach(function (m) { keys[m.key] = true; });
    var nc = nextClosing();
    if (nc) keys[nc.mission.key] = true;
    // A note for the other console is not something that matters today.
    var mine = profile().get().platform;
    var ranked = VCA.rank.now(claims.filter(function (c) { return !c.platform || c.platform === mine; }));
    var ahead = [], rest = [];
    ranked.forEach(function (c) { (c.entities.some(function (k) { return keys[k]; }) ? ahead : rest).push(c); });
    return ahead.concat(rest);
  }

  function editionFigure(p) {
    var changed = changedSince(p);
    if (changed) return { number: changed.length, label: 'notes changed since your last visit', href: href('page', 'changes'), none: 'Nothing new' };
    return { number: store().meta.counts.claims, label: 'notes in this edition', href: href('page', 'changes') };
  }

  function figs(list) {
    return '<div class="figs">' + list.map(function (f) { return ui().figure(f.number, f.label, f); }).join('') + '</div>';
  }

  // The tail every Today shares: community, changes, guides, saved notes.
  // shownAbove: notes Today already printed higher up; the tail does not
  // print them again (round three, 6).
  function todayTail(p, ch, guideFilter, shownAbove) {
    var u = ui(), s = store(), out = '';
    var seen = {};
    (shownAbove || []).forEach(function (c) { seen[c.key] = true; });
    function fresh(c) { return !seen[c.key]; }
    var comm = s.claims({ community: true }).filter(function (c) { return c.status !== 'debunked' && fresh(c); })
      .sort(function (a, b) { return (b.firstSeen || '').localeCompare(a.firstSeen || '') || (b.heat - a.heat); });
    comm = VCA.rank.now(comm.slice(0, 60), { keepDismissed: true });
    if (comm.length) {
      out += section(u.sectionHead('From the community', { href: href('page', 'pulse'), linkLabel: 'Pulse' }) +
        u.claimList(topVisible(comm, 2, 'today-community'), { scope: 'today-community', sort: 'none', limit: 2, compact: true }), 'From the community');
    }
    var changed = changedSince(p);
    if (changed && changed.length) {
      var recent = changed.filter(fresh).sort(function (a, b) { return (b.lastChecked || '').localeCompare(a.lastChecked || ''); });
      out += section(u.sectionHead('Changed since you last looked', { count: changed.length, href: href('page', 'changes'), linkLabel: 'All changes' }) +
        u.claimList(topVisible(recent, 3, 'today-changed'), { scope: 'today-changed', sort: 'none', limit: 3, compact: true }), 'Changed since you last looked');
    }
    var guides = s.guides().filter(guideFilter);
    if (guides.length) {
      var gs = u.splitGuides(guides, { scope: 'today-guides' });
      out += section(u.sectionHead('Guides for where you are', { href: href('page', 'guides'), linkLabel: 'All guides' }) +
        (gs.shown.length ? '<ul class="stack">' + gs.shown.map(function (g) {
          return '<li><a href="' + esc(href('guide', g.key)) + '">' + esc(g.title) + '</a>' + (g.summary ? ' <span class="muted">' + esc(g.summary) + '</span>' : '') + '</li>';
        }).join('') + '</ul>' : '') + u.veil(gs.held, 'today-guides'), 'Guides');
    }
    var stars = track().starred();
    if (stars.length) {
      out += section(u.sectionHead('Saved', { count: stars.length, href: href('page', 'me'), linkLabel: 'Manage' }) +
        u.claimList(stars, { scope: 'today-saved', sort: 'none', limit: 5, compact: true, moreHref: href('page', 'me') }), 'Saved notes');
    }
    return out;
  }

  /* ---------- Today for someone who has not started: setup ---------- */

  function todayBefore(p) {
    var u = ui(), s = store(), pr = profile(), out = '';
    var bys = s.checklist('before-you-start');
    var list = [];
    if (bys) {
      var r = listOpen(bys);
      list.push({ number: r.open, label: 'of the ' + r.total + ' things to sort out before you start, still open', href: href('checklist', bys.key), accent: true, none: 'None' });
    }
    list.push(editionFigure(p));
    out += figs(list);
    out += firstRow();
    out += beforeYouStart('today-essentials');
    var next = pr.nextMission();
    if (next) {
      out += section(u.sectionHead('Started playing?') +
        '<p>' + esc('Tell the Almanac once you have played the first story mission, and Today turns to what matters where you are.') + '</p>' +
        '<p>' + u.entityChip(next) + '</p>' +
        '<div class="cluster">' + u.btn('I finished it', { act: 'advance', kind: 'you', icon: 'check' }) +
        u.btn('I am further on', { href: href('page', 'start', { step: 2 }), kind: 'ghost' }) + '</div>', 'Started playing?');
    }
    out += todayTail(p, 1, function (g) { return !g.chapterFrom && g.key !== 'before-you-start' && g.audiences.indexOf('beginner') >= 0; });
    return out;
  }

  /* ---------- Today for someone playing ---------- */

  function todayPlaying(p, ch) {
    var u = ui(), s = store(), pr = profile(), out = '';
    var cl = s.checklist('missables-chapter-' + ch);
    var nc = nextClosing();
    var list = [];
    if (cl) {
      var r = listOpen(cl);
      list.push({ number: r.open, label: 'of the ' + r.total + ' on the Chapter ' + ch + ' missables list still open', href: href('checklist', cl.key), accent: true, none: 'None' });
    } else {
      list.push({ number: 0, label: 'Chapter ' + ch + ' missables list', none: 'No list yet', href: href('page', 'track') });
    }
    if (nc) {
      var oa = openAt(nc).length;
      list.push({ number: oa, label: (oa === 1 ? 'thing you have not ticked closes ' : 'things you have not ticked close ') + soonWords(nc), href: href('before'), none: 'Nothing open' });
    } else {
      list.push({ number: 0, label: 'closing points ahead of you', href: href('before'), none: 'None documented' });
    }
    list.push(editionFigure(p));
    out += figs(list);
    out += firstRow();

    if (nc) out += u.ponrPanel(nc.mission, { compact: true, items: nc.items, when: whenPhrase(nc), moreHref: href('before') });

    var next = pr.nextMission();
    if (next) {
      out += section(u.sectionHead('Next story mission', { href: href('chapter', ch), linkLabel: 'Whole chapter' }) +
        '<p>' + u.entityChip(next) + '</p>' +
        '<div class="cluster">' + u.btn('Mark done', { act: 'advance', kind: 'you', icon: 'check' }) +
        u.btn('I am further on', { href: href('chapter', ch, { exact: 1 }), kind: 'ghost', land: 'exact-1' }) + '</div>', 'Next story mission');
    }

    var ranked = rankedForPosition(s.claims());
    var now = topVisible(ranked, 5, 'today-now');
    out += section(u.sectionHead('What matters where you are', { kicker: chapterLabel(ch), href: href('chapter', ch), linkLabel: 'Everything in this chapter' }) +
      u.claimList(now, { scope: 'today-now', sort: 'none', limit: 5, dismissable: true,
        empty: 'Nothing left to flag here. Notes you marked “Got it” can be brought back on You.' }), 'What matters where you are');

    out += todayTail(p, ch, function (g) {
      return (g.chapterFrom || 1) <= ch && (g.chapterTo || 5) >= ch && g.key !== 'before-you-start';
    }, now);
    return out;
  }

  /* ---------- Today for someone who has finished: what is left ---------- */

  var RECOVERABLE = { 'later-chapter': 1, 'post-story': 1, 'reload-only': 1 };

  function recoveryOf(it) {
    var e = it.entity ? store().entity(it.entity) : null;
    return e && e.missable ? e.missable.recovery || 'unknown' : 'unknown';
  }

  // What is left at the end, read from data (checklist audiences, round
  // seven): the list the others are counted by, then what it counts in the
  // order its rows count them (each list's counted_by); then, apart, the
  // completionist lists it does not count that close at no chapter. No list
  // is named here.
  function leftLists() {
    var s = store(), cls = ui().splitGuides(s.checklists(), { scope: 'today-left' }).shown;
    var counters = {};
    cls.forEach(function (cl) { if (cl.countedBy) counters[cl.countedBy.split('/')[0]] = true; });
    var counter = cls.filter(function (cl) { return counters[cl.key]; })[0] || null;
    function rowAt(cl) {
      var by = cl.countedBy ? s.checklist(cl.countedBy.split('/')[0]) : null;
      return by ? by.items.map(function (it) { return it.key; }).indexOf(cl.countedBy) : -1;
    }
    var counted = cls.filter(function (cl) { return rowAt(cl) >= 0; })
      .sort(function (a, b) { return rowAt(a) - rowAt(b); });
    var open = cls.filter(function (cl) {
      return cl !== counter && counted.indexOf(cl) < 0 && !cl.chapterTo &&
        (cl.audiences || []).indexOf('completionist') >= 0;
    });
    return { counter: counter, counted: counted, open: open };
  }

  function closedBehind(it) {
    var cut = it.cutoff ? store().entity(it.cutoff) : null, co = cut ? orderOf(cut) : null;
    return co !== null && co <= profile().bookmarkOrder();
  }

  function todayFinished(p) {
    var u = ui(), s = store(), out = '';
    var left = leftLists();
    var lists = (left.counter ? [left.counter] : []).concat(left.counted);
    var figLists = [left.counter, left.open[0]].filter(Boolean);
    var recover = [], unanswered = 0;
    trackedItems().forEach(function (it) {
      var st = track().state(it.key);
      if (st === 'missed' && RECOVERABLE[recoveryOf(it)]) recover.push(it);
      // As Catch up counts them: a row that is probably not missable (D-043)
      // is set apart there, so it is not counted here either.
      else if (st !== 'missed' && u.unlikelyMissable && u.unlikelyMissable(it)) return;
      else if (st === 'missed') { if (recoveryOf(it) !== 'never') unanswered++; }
      // Closed as Catch up decides it: the cutoff has a place in the story and
      // the reader is past it. A cutoff with no story order (a Strangers and
      // Freaks mission) may never have been played, so it is not counted.
      else if (st === 'unsure' || (st === 'open' && closedBehind(it))) unanswered++;
    });
    var list = figLists.map(function (cl, i) {
      var r = track().progress(cl);
      return { number: r.total - r.done, label: 'left of ' + r.total + ' on ' + cl.title, href: href('checklist', cl.key), accent: i === 0, none: 'None left' };
    });
    list.push({ number: recover.length, label: 'missed, still recoverable', href: href('page', 'catch-up'), none: 'None marked' });
    list.push({ number: unanswered, label: 'closed and not answered yet', href: href('page', 'catch-up'), none: 'None' });
    out += figs(list);
    out += firstRow();

    out += section(u.sectionHead('What is left', { href: href('page', 'track'), linkLabel: 'All checklists' }) +
      (lists.length ? lists.map(function (cl) { return u.checklistRow(cl); }).join('') : u.empty('gap', 'The completion checklists are not compiled yet.')), 'What is left');
    if (left.open.length) out += section(u.sectionHead('Not counted toward 100%, still open') +
      left.open.map(function (cl) { return u.checklistRow(cl); }).join(''), 'Not counted toward 100%');

    out += section(u.sectionHead('Missed, but you can still get it', { count: recover.length || null, href: href('page', 'catch-up'), linkLabel: 'Catch up' }) +
      (recover.length ? u.checkList(recover, { scope: 'today-recover', foldDone: false })
        : u.empty('none', unanswered
          ? 'Nothing is marked missed and recoverable yet. ' + plural(unanswered, 'thing') + ' closed during the story and ' + (unanswered === 1 ? 'is' : 'are') + ' not answered: Catch up lets you answer them in a few taps.'
          : 'Nothing you marked missed can be recovered.', { action: unanswered ? { label: 'Catch up', href: href('page', 'catch-up'), kind: 'quiet' } : null })), 'Recoverable');

    var credits = s.guide('after-the-credits');
    if (credits) {
      var gs = vis().split([credits], { scope: 'today-credits' });
      if (gs.shown.length) out += section(u.sectionHead('After the credits', { kicker: 'Guide', href: href('guide', credits.key), linkLabel: 'Read' }) +
        (credits.summary ? '<p>' + esc(credits.summary) + '</p>' : ''), 'After the credits');
    }

    var post = s.claims().filter(function (c) {
      return c.domain === 'completion' || c.chapterFrom === 5 || c.audiences.indexOf('completionist') >= 0;
    });
    var postShown = topVisible(VCA.rank.now(post), 4, 'today-post');
    out += section(u.sectionHead('Worth knowing for the clean-up', { kicker: 'After the story' }) +
      u.claimList(postShown, { scope: 'today-post', sort: 'none', limit: 4, dismissable: true,
        empty: 'Nothing left to flag. Notes you marked “Got it” can be brought back on You.' }), 'Worth knowing');

    out += todayTail(p, 5, function (g) { return g.key !== 'after-the-credits' && (g.chapterTo === null || g.chapterTo === undefined || g.chapterTo >= 5) && g.audiences.indexOf('completionist') >= 0; }, postShown);
    return out;
  }

  function today() {
    var u = ui(), pr = profile(), p = pr.get();
    if (!pr.isSet()) return todayUnset();
    var out = u.pageHead('Today', { crumbs: [{ label: 'Home', href: href('page', '') }, { label: 'Today' }] }) + youSwitch('today');
    out += positionLine(p);
    out += undoControl();
    if (p.stage === 'before') out += todayBefore(p);
    else if (p.stage === 'finished') out += todayFinished(p);
    else {
      var ch = pr.chapterNow();
      out += todayPlaying(p, ch >= 1 && ch <= 5 ? ch : 1);
    }
    return { title: 'Today', html: page(withJump(out)) };
  }

  /* ================================================================
     Setup (#/start?step=1..5)
     ================================================================ */

  // Two paths: playing (where, chapter, last mission, spoilers, console) and
  // the short one for not started, finished or skipped (where, spoilers,
  // console). The counter counts the three steps every path has (UX-066):
  // the chapter and the last mission are part of the first, "where", so the
  // total is the same on every screen whatever the reader answers or skips.
  var COUNTED = { 1: 1, 2: 1, 3: 1, 4: 2, 5: 3 };

  function stepKicker(step) {
    return 'Set your place · step ' + (COUNTED[step] || 1) + ' of 3';
  }

  function stepHref(n, extra) { return href('page', 'start', Object.assign({ step: n }, extra || {})); }

  // where: a short line beside the step in the kicker (step 3 names the chapter there, UX-053).
  function setupChrome(step, title, lede, body, nav, where) {
    var u = ui();
    var head = u.pageHead(title, { kicker: stepKicker(step) + (where ? ' · ' + where : ''), lede: lede, crumbs: [{ label: 'You', href: href('page', 'me') }, { label: 'Set your place' }] });
    var foot = '<div class="cluster">' +
      (step > 1 ? u.btn('Back', { act: 'back', kind: 'ghost' }) : u.btn('Back to Today', { href: href('page', 'today'), kind: 'ghost' })) +
      (nav || '') + '</div>';
    return { title: 'Set your place', html: page(head + body + foot) };
  }

  function choice(text, act, data, pressed, note) {
    var u = ui();
    return '<div class="stack">' + u.btn(text, { act: act, data: data, kind: pressed ? 'you' : 'quiet', pressed: !!pressed }) +
      (note ? '<p class="muted">' + esc(note) + '</p>' : '') + '</div>';
  }

  function setupStep1() {
    var p = profile().get(), set = profile().isSet();
    var body = '<div class="stack">' +
      choice('I have not started yet', 'setup-stage', { value: 'before' }, set && p.stage === 'before', 'You get the spoiler-free essentials and settings first.') +
      choice('I am playing', 'setup-stage', { value: 'playing' }, set && p.stage === 'playing', 'Next you pick your chapter, then the last story mission you finished.') +
      choice('I have finished the story', 'setup-stage', { value: 'finished' }, set && p.stage === 'finished', 'Nothing is held back any more, and what is left to collect comes first. You can undo it.') +
      '</div>';
    return setupChrome(1, 'Where are you?', 'Each answer is kept in this browser as soon as you tap it, and you can change any of it later, on the You page. Every step can be skipped.', body,
      ui().btn('Skip', { href: stepHref(4), kind: 'ghost' }));
  }

  function setupStep2(query) {
    var p = profile().get(), set = profile().isSet();
    var chosen = +query.ch || (set && p.stage === 'playing' ? p.chapter : 0);
    var body = '<div class="stack">';
    for (var n = 1; n <= 5; n++) {
      // Titles only for chapters at or before the chosen one, and only when vis allows.
      var text = n <= Math.max(chosen, 1) ? chapterLabel(n) : 'Chapter ' + n;
      body += pickerNumber(text, choice.bind(null, text, 'setup-chapter', { value: n }, chosen === n));
    }
    body += choice('Not sure: start from Chapter 1', 'setup-chapter', { value: 1, unsure: 1 }, false,
      'The next step lets you pick the last story mission you finished, or go one mission at a time.');
    body += '</div>';
    return setupChrome(2, 'Which chapter are you in?', 'The pause menu shows your chapter. Titles of later chapters stay hidden.', body,
      ui().btn('Skip', { href: stepHref(4), kind: 'ghost' }));
  }

  function setupStep3(query) {
    var u = ui(), pr = profile(), p = pr.get();
    var ch = +query.ch || (pr.isSet() && p.stage === 'playing' ? p.chapter : 1);
    if (!(ch >= 1 && ch <= 5)) ch = 1;
    var next = u.btn('Skip: my chapter is enough', { href: stepHref(4), kind: 'ghost' });
    var body = '';
    if (pr.isSet() && p.stage === 'playing' && p.chapter !== ch) {
      // Only reachable by a typed address whose chapter differs from the saved
      // one: ask for the chapter rather than list a chapter the reader is not in.
      body = u.note('info', esc('Choose this chapter first, so its missions can be listed.')) +
        '<div class="cluster">' + u.btn('Choose your chapter', { href: stepHref(2), kind: 'primary' }) + '</div>';
      return setupChrome(3, 'Your last story mission', null, body, next);
    }
    body = exactPlace(ch, { doneHref: stepHref(4), id: 'setup', stepOpen: !!query.exact, numbered: true });
    // The heading carries the chapter's number, never a held name (chapterLabel
    // names only a chapter vis opens): as on the pickers, a bare "Chapter N"
    // is printed past the redactor. The body is built already; only the head
    // and the fixed buttons are rendered inside the reveal.
    var label = chapterLabel(ch);
    // UX-053: the chapter goes in the small line above, so the picker starts
    // under a short heading at 320.
    return pickerNumber(label, setupChrome.bind(null, 3, 'Your last story mission',
      'Pick the last story mission you finished. Points of no return and what closes there follow from it.',
      body, next, label));
  }

  var GRADES = [
    ['Grade 0: nothing ahead', 'How things work, plus the names and timing of what you have already reached: your own chapter and earlier. Nothing from later chapters. Until you say where you are, no names at all.'],
    ['Grade 1: light (suggested)', 'Names and timing from anywhere in the game: what a later mission is called, roughly when a tool or service unlocks. Story events stay held.'],
    ['Grade 2: moderate', 'Story events ahead of you, hinted: that a chapter change costs you something, that someone becomes available later. Events you have already played past show at every grade.'],
    ['Grade 3: heavy', 'Plot outcomes, who is still around at the end, the endings. No example here, because an example would be one.']
  ];
  var HORIZONS = [
    ['chapter', 'This chapter only', 'Nothing from later chapters, even harmless names.'],
    ['next', 'Through the next chapter (suggested)', 'Enough warning to plan ahead.'],
    ['all', 'The whole game', 'Everything within your spoiler grade, however far ahead.']
  ];

  function setupStep4() {
    var p = profile().get();
    var body = '<div class="stack">' + GRADES.map(function (g, i) {
      return choice(g[0], 'setup-set', { field: 'ceiling', value: i }, p.ceiling === i, g[1]);
    }).join('') + '</div>';
    body += ui().sectionHead('How far ahead to look') + '<div class="stack">' + HORIZONS.map(function (h) {
      return choice(h[1], 'setup-set', { field: 'horizon', value: h[0] }, p.horizon === h[0], h[2]);
    }).join('') + '</div>';
    body += '<p class="muted">' + esc('Anything held back is always counted, with a way to look for one visit.') + '</p>';
    return setupChrome(4, 'How much story will you see?', 'Pick the most you are happy to read. You can change it any time on You.', body,
      ui().btn('Next', { href: stepHref(5), kind: 'primary' }));
  }

  var LENS_TEXT = {
    beginner: ['New to it', 'The essentials for the first hours.'],
    casual: ['Just enjoying it', 'Quality-of-life finds and hidden features.'],
    optimiser: ['Making the most of it', 'Money, routines and efficient order.'],
    completionist: ['Not missing anything', 'Missables, collectibles and trophies.'],
    curious: ['Reading about it', 'What the community argues about and finds.']
  };

  function setupStep5() {
    var p = profile().get(), u = ui();
    var body = u.sectionHead('Your console') + '<div class="cluster">' +
      choice('PlayStation 5', 'setup-set', { field: 'platform', value: 'ps5' }, p.platform === 'ps5') +
      choice('Xbox Series X|S', 'setup-set', { field: 'platform', value: 'xbox' }, p.platform === 'xbox') + '</div>' +
      '<p class="muted">' + esc('Button prompts and platform-only notes follow this.') + '</p>';
    body += u.sectionHead('What do you want from it?') +
      '<p>' + esc('Pick any. Lenses change what comes first. They never hide anything.') + '</p><div class="stack">' +
      profile().options.lenses.map(function (l) {
        var t = LENS_TEXT[l] || [l, ''];
        return choice(t[0], 'setup-lens', { value: l }, p.lenses.indexOf(l) >= 0, t[1]);
      }).join('') + '</div>';
    return setupChrome(5, 'Last two things', null, body, u.btn('Finish', { href: href('page', 'today'), kind: 'primary', icon: 'check' }));
  }

  function setup(params, query) {
    var step = +query.step || 1;
    if (step === 2) return setupStep2(query);
    if (step === 3) return setupStep3(query);
    if (step === 4) return setupStep4();
    if (step === 5) return setupStep5();
    return setupStep1();
  }

  /* ================================================================
     You (#/me)
     ================================================================ */

  function setRow(field, options, current) {
    var u = ui();
    return '<div class="cluster" role="group">' + options.map(function (o) {
      var on = String(current) === String(o[0]);
      return u.btn(o[1], { act: 'me-set', data: { field: field, value: o[0] }, kind: on ? 'you' : 'quiet', pressed: on });
    }).join('') + '</div>';
  }

  function positionChooser(p) {
    var pr = profile();
    var stageVal = !pr.isSet() ? '' : p.stage === 'playing' ? String(p.chapter) : p.stage;
    var opts = [['', 'Not set'], ['before', 'Not started']];
    for (var n = 1; n <= 5; n++) {
      opts.push([String(n), n <= (p.stage === 'playing' ? p.chapter : p.stage === 'finished' ? 5 : 1) ? chapterLabel(n) : 'Chapter ' + n]);
    }
    opts.push(['finished', 'Finished the story']);
    var out = '<label class="stack"><span>Where you are</span><select data-change="me-chapter">' + opts.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === stageVal ? ' selected' : '') + (o[0] === '' ? ' disabled' : '') + '>' + pickerNumber(o[1], esc.bind(null, o[1])) + '</option>';
    }).join('') + '</select></label>';
    if (pr.isSet() && p.stage === 'playing') {
      // Every story mission of the chapter, named as vis allows; a held-back
      // one is listed by number (walkthrough P3.8: one choice, not 23 taps).
      var next = pr.nextMission();
      out += missionPicker(p.chapter, { id: 'me', bell: true,
        extra: next && next.chapter === p.chapter ? ui().btn('Mark the next one done', { act: 'advance', kind: 'quiet', icon: 'check' }) : '' });
    }
    return out;
  }

  function me() {
    var u = ui(), pr = profile(), p = pr.get(), s = store();
    var out = u.pageHead('You', { lede: 'Your place in the game and what the Almanac shows you. All of it lives in this browser only.',
      crumbs: [{ label: 'Home', href: href('page', '') }, { label: 'You' }] }) + youSwitch('me');

    if (!pr.isPersisted()) {
      out += u.note('warn', esc('This browser is not saving your progress (private browsing, or storage is full or blocked). It will be gone when you close the tab. Use “Back up” below to keep a copy.'));
    }
    out += undoControl();
    // Contract P3: eight settings, each one press away.
    var jumpAt = out.length;

    // Position.
    var where = !pr.isSet() ? 'Not set yet.' : p.stage === 'before' ? 'Not started.' : p.stage === 'finished' ? 'Story finished.' : null;
    var posLine = where ? esc(where) : esc(chapterLabel(p.chapter)) + (p.bookmark ? esc(', after ') + u.entityChip(p.bookmark) : esc(', at its start')) + '.';
    out += section(u.sectionHead('Position') + '<p>' + posLine + '</p>' + positionChooser(p) +
      '<div class="cluster">' + u.btn(pr.isSet() ? 'Run setup again' : 'Run setup', { href: href('page', 'start'), kind: 'ghost' }) + '</div>', 'Position');

    // What you see.
    out += section(u.sectionHead('Spoilers') +
      setRow('ceiling', [[0, 'Grade 0'], [1, 'Grade 1'], [2, 'Grade 2'], [3, 'Grade 3']], p.ceiling) +
      '<p class="muted">' + esc(GRADES[p.ceiling] ? GRADES[p.ceiling][1] : '') + '</p>' +
      u.sectionHead('How far ahead to look', { level: 3 }) +
      setRow('horizon', HORIZONS.map(function (h) { return [h[0], h[1].replace(' (suggested)', '')]; }), p.horizon) +
      '<p class="muted">' + esc((HORIZONS.filter(function (h) { return h[0] === p.horizon; })[0] || ['', '', ''])[2]) + '</p>', 'Spoilers');

    var FLOOR_TEXT = {
      reported: 'Only notes an established outlet or two community sources back. Weaker ones are counted, not shown.',
      anecdotal: 'Single community reports too, labelled as such. The default.',
      lead: 'Unverified leads as well: things worth checking, not worth believing yet.'
    };
    out += section(u.sectionHead('Evidence floor') +
      setRow('floor', [['reported', 'Reported and up'], ['anecdotal', 'Anecdotal and up'], ['lead', 'Everything, leads too']], p.floor) +
      '<p class="muted">' + esc(FLOOR_TEXT[p.floor] || '') + ' ' + esc('Disputed, patched and debunked notes always show.') + '</p>', 'Evidence floor');

    out += section(u.sectionHead('Console') + setRow('platform', [['ps5', 'PlayStation 5'], ['xbox', 'Xbox Series X|S']], p.platform) +
      u.sectionHead('Lenses', { level: 3 }) + '<p class="muted">' + esc('They change what comes first. They never hide anything.') + '</p>' +
      '<div class="cluster" role="group">' + pr.options.lenses.map(function (l) {
        var on = p.lenses.indexOf(l) >= 0;
        return u.btn((LENS_TEXT[l] || [l])[0], { act: 'setup-lens', data: { value: l }, kind: on ? 'you' : 'quiet', pressed: on });
      }).join('') + '</div>' +
      u.sectionHead('Theme', { level: 3 }) + setRow('theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'Match device']], p.theme), 'Console, lenses and theme');

    // Progress.
    var cls = s.checklists(), prog = '';
    if (cls.length) {
      // Graded like the Track page (round six): a held list's title is
      // neither printed nor linked here either.
      var clSplit = u.splitGuides(cls, { scope: 'me-lists' });
      prog += clSplit.shown.map(function (cl) {
        var r = track().progress(cl);
        var extra = [r.missed ? r.missed + ' missed' : null, r.closed ? r.closed + ' closed, unanswered' : null].filter(Boolean).join(' · ');
        return '<div class="stack"><a href="' + esc(href('checklist', cl.key)) + '">' + esc(cl.title) + '</a>' + u.progress(r) +
          (extra ? '<p class="muted">' + esc(extra) + '</p>' : '') + '</div>';
      }).join('') + u.veil(clSplit.held, 'me-lists');
    } else {
      prog += '<p>' + esc('Checklists are being compiled.') + '</p>';
    }
    var items = trackedItems().filter(function (it) { return it.checklist === 'missable'; });
    if (items.length) {
      var c = { done: 0, missed: 0, unsure: 0, open: 0 };
      items.forEach(function (it) { c[track().state(it.key)]++; });
      prog += '<p>' + esc('Documented missables outside checklists: ' + c.done + ' done, ' + c.missed + ' missed, ' + c.unsure + ' not sure, ' + c.open + ' open.') +
        ' <a href="' + esc(href('page', 'catch-up')) + '">Catch up</a></p>';
    }
    out += section(u.sectionHead('Progress') + prog, 'Progress');

    // Saved and dismissed.
    var stars = track().starred();
    out += section(u.sectionHead('Saved notes', { count: stars.length || null }) +
      (stars.length ? u.claimList(stars, { scope: 'me-saved', sort: 'none' }) : '<p class="muted">' + esc('Nothing saved yet. Tap the star on any note.') + '</p>'), 'Saved notes');
    var dismissed = track().dismissed();
    if (dismissed.length) {
      out += section(u.sectionHead('Marked “Got it”', { count: dismissed.length }) +
        '<p>' + esc(plural(dismissed.length, 'note is', 'notes are') + ' kept off Today because you marked ' + (dismissed.length === 1 ? 'it' : 'them') + ' “Got it”.') + '</p>' +
        '<div class="cluster">' + u.btn(dismissed.length === 1 ? 'Bring it back' : 'Bring them back', { act: 'me-undismiss', kind: 'quiet' }) + '</div>', 'Dismissed notes');
    }

    // Backup.
    var ticks = Object.keys(p.ticks).length;
    var age = p.lastExport ? VCA.daysBetween(p.lastExport, VCA.today()) : null;
    var nudge = ticks > 10 && (age === null || age > 14);
    out += section(u.sectionHead('Back up and restore') +
      '<p>' + esc('Your progress lives in this browser only' + (pr.isPersisted() ? '' : ', and right now it is not being saved') + '. Clearing site data or switching device loses it.') + '</p>' +
      '<p>' + esc('Last backup copied: ' + (p.lastExport ? u.date(p.lastExport, 'long') : 'never') + '.') + '</p>' +
      (nudge ? u.note('warn', esc('You have ' + ticks + ' ticks and no recent backup. Making one takes a few seconds.')) : '') +
      '<div class="cluster">' + u.btn('Back up as text', { act: 'me-export', kind: nudge ? 'primary' : 'quiet', icon: 'save' }) + '</div>' +
      '<label class="stack"><span>Restore from text</span><textarea id="me-import-text" rows="3" spellcheck="false" autocomplete="off" placeholder="vca1.…"></textarea></label>' +
      '<div class="cluster">' + u.btn('Restore', { act: 'me-import', kind: 'quiet' }) + '</div>' +
      (lastRestore ? '<p id="me-restored">' + esc(lastRestore.line) + '</p>' + (lastRestore.before ?
        '<div class="cluster">' + u.btn('Undo the restore', { act: 'me-import-undo', kind: 'ghost', icon: 'undo' }) + '</div>' : '') : ''), 'Back up and restore');

    out += section(u.sectionHead('Start over') +
      '<p>' + esc('Forget your place, ticks, saved notes and settings in this browser.') + '</p>' +
      '<div class="cluster">' + u.btn('Reset everything', { act: 'me-reset', kind: 'ghost' }) + '</div>', 'Start over');

    return { title: 'You', html: page(out.slice(0, jumpAt) + u.jumpRow(out.slice(jumpAt)) + out.slice(jumpAt)) };
  }

  /* ================================================================
     Acts
     ================================================================ */

  function rerender() { VCA.rerender({ keepScroll: true }); }

  act('setup-stage', function (el, ev, d) {
    forgetMove();
    if (d.value === 'before') { profile().placeAt({ stage: 'before' }); VCA.go(stepHref(4)); }
    else if (d.value === 'finished') {
      var undo = finishStory();
      VCA.toast('Story finished: nothing is held back now', { undo: function () { undo(); rerender(); } });
      VCA.go(stepHref(4));
    }
    else VCA.go(stepHref(2));
  });

  act('setup-chapter', function (el, ev, d) {
    var n = +d.value;
    if (!(n >= 1 && n <= 5)) return;
    forgetMove();
    profile().placeAt({ chapter: n });
    // Step 3 is always offered: the last mission finished places the reader
    // far better than the chapter alone, and it can be skipped.
    VCA.go(stepHref(3, { ch: n }));
  });

  // The picker's form: one choice of the last story mission finished.
  act('pick-mission', function (form) {
    var sel = form.querySelector('select');
    var n = +form.getAttribute('data-chapter');
    if (!sel || !(n >= 1 && n <= 5)) return;
    var pr = profile(), from = pr.bookmarkOrder(), v = sel.value, target = null;
    if (v) {
      target = store().missions(n).filter(function (m) { return String(orderOf(m)) === v; })[0] || null;
      if (!target) return;
      pr.placeAt({ mission: target.key });
    } else {
      pr.placeAt({ chapter: n });
    }
    stepping = false;
    var done = form.getAttribute('data-done');
    var text = target ? 'Placed after ' + vis().name(target) : 'Placed at the start of Chapter ' + n;
    if (done) forgetMove(); else noteMove(text);
    var undo = function () { pr.undoAdvance(); forgetMove(); if (VCA.sheet.isOpen()) VCA.sheet.close(); rerender(); };
    // Inside setup the move raises no toast: the next step's own Back is
    // the undo, and a toast would lie over its first choice (UX-092).
    if (done) { VCA.go(done); return; }
    rerender();
    // Moving forward past places where things close: ask about them. The
    // bell then carries the undo, and no toast lies over it (UX-076).
    var crossed = [];
    if (form.getAttribute('data-bell') && target && VCA.views.ringBell) {
      var to = orderOf(target);
      store().missions().forEach(function (m) { var o = orderOf(m); if (o > from && o <= to) crossed.push(m.key); });
    }
    if (!(crossed.length && VCA.views.ringBell(crossed, { undo: undo, undoLabel: 'Undo: placed' }))) VCA.toast(text, { undo: undo });
  });

  act('step-yes', function (el, ev, d) {
    if (!d.mission) return;
    stepping = true;
    profile().placeAt({ mission: d.mission });
    if (VCA.current().path !== '/start') noteMove('Marked done: ' + vis().name(store().entity(d.mission)));
    rerender();
  });

  act('undo-move', function () {
    if (profile().undoAdvance()) VCA.toast('Moved back');
    forgetMove();
    rerender();
  });

  function coerce(field, value) {
    return field === 'ceiling' ? +value : value;
  }

  act('setup-set', function (el, ev, d) {
    if (!d.field) return;
    var patch = {};
    patch[d.field] = coerce(d.field, d.value);
    profile().set(patch);
    rerender();
  });

  act('me-set', function (el, ev, d) {
    if (!d.field) return;
    var patch = {};
    patch[d.field] = coerce(d.field, d.value);
    profile().set(patch);
    rerender();
  });

  act('setup-lens', function (el, ev, d) {
    var lenses = profile().get().lenses.slice(), i = lenses.indexOf(d.value);
    if (i >= 0) lenses.splice(i, 1); else lenses.push(d.value);
    profile().set({ lenses: lenses });
    rerender();
  });

  act('me-chapter', function (el) {
    var v = el.value, pr = profile(), from = pr.bookmarkOrder();
    if (v === 'finished') {
      var undo = finishStory();
      noteMove('Story finished');
      VCA.toast('Story finished: nothing is held back now', { undo: function () { undo(); forgetMove(); rerender(); } });
      rerender();
      return;
    }
    if (v === 'before') pr.placeAt({ stage: v });
    else if (+v >= 1 && +v <= 5) pr.placeAt({ chapter: +v });
    else return;
    noteMove('Position changed');
    // UX-103: a move by chapter rings no bell (Catch up takes what closed),
    // so the toast says when earlier answers stand again, by the bell's own
    // count, and points at Catch up. Nothing for a move back.
    var back = VCA.views.answersBack ? VCA.views.answersBack(from, pr.bookmarkOrder()).length : 0;
    VCA.toast('Position changed' + (back ? '. ' + VCA.views.answersBackLine(back) : ''), {
      undo: function () { pr.undoAdvance(); forgetMove(); rerender(); },
      go: back ? { label: 'Catch up', href: href('page', 'catch-up') } : null
    });
    rerender();
  });

  act('dismiss', function (el, ev, d) {
    if (!d.claim) return;
    var key = d.claim;
    track().dismiss(key, true);
    VCA.toast('Kept off Today', { undo: function () { track().dismiss(key, false); rerender(); } });
    rerender();
  });

  act('me-undismiss', function () {
    var list = track().dismissed();
    list.forEach(function (k) { track().dismiss(k, false); });
    VCA.toast(plural(list.length, 'note') + ' back on Today');
    rerender();
  });

  act('me-export', function () {
    var u = ui();
    // "Last backup" is recorded only when Copy succeeds (app.js "copy" with
    // data-backup calls profile.markExported()).
    var pr = profile();
    var text = pr.exportText();
    VCA.sheet.open({
      title: 'Your backup',
      html: '<div class="stack"><p>' + esc('Copy this text somewhere safe, such as a note or an email to yourself. Paste it into “Restore from text” to get everything back.') + '</p>' +
        '<label class="stack"><span class="sr-only">Backup text</span><textarea readonly rows="5" spellcheck="false">' + esc(text) + '</textarea></label>' +
        '<div class="cluster">' + u.btn('Copy', { act: 'copy', data: { text: text, backup: 1 }, kind: 'primary', icon: 'save' }) +
        u.btn('Close', { act: 'sheet-close', kind: 'ghost' }) + '</div></div>',
      onClose: rerender
    });
  });

  act('me-import', function () {
    var box = document.getElementById('me-import-text');
    var text = box ? box.value : '';
    if (!String(text).trim()) { VCA.toast('Paste your backup text first'); return; }
    var pr = profile();
    var was = pr.isSet() ? { text: pr.exportText(), sum: profileSummary(pr.get()) } : null;
    restoring = true;
    var r;
    try { r = pr.importText(text); } finally { restoring = false; }
    if (!r.ok) { VCA.toast(r.error); return; }
    // The move undo belonged to the profile that was replaced.
    forgetMove();
    lastRestore = { line: 'Restored: ' + profileSummary(pr.get()) + '.' + (was ? ' Before it: ' + was.sum + '.' : ''), before: was ? was.text : null };
    if (box) box.value = '';
    VCA.toast(lastRestore.line, was ? { undo: undoRestore } : undefined);
    rerender();
    // What came in can change the length of the page above the box: keep
    // the line that says so, and its undo, in view.
    var said = document.getElementById('me-restored');
    if (said && said.scrollIntoView) said.scrollIntoView({ block: 'center' });
  });

  function undoRestore() {
    // The toast's Undo can outlive the step by a few seconds: say why it
    // does nothing.
    if (!lastRestore || !lastRestore.before) { VCA.toast('Not undone: something changed after the restore'); return; }
    restoring = true;
    var r;
    try { r = profile().importText(lastRestore.before); } finally { restoring = false; }
    lastRestore = null;
    forgetMove();
    VCA.toast(r.ok ? 'Put back what this browser held before the restore' : r.error);
    rerender();
  }
  act('me-import-undo', undoRestore);

  act('me-reset', function () {
    var u = ui();
    VCA.sheet.open({
      title: 'Reset everything?',
      html: '<div class="stack"><p>' + esc('This forgets your place, every tick, saved notes and settings in this browser. It cannot be undone. Back up first if you might want them.') + '</p>' +
        '<div class="cluster">' + u.btn('Reset everything', { act: 'me-reset-confirm', kind: 'primary' }) +
        u.btn('Keep my progress', { act: 'sheet-close', kind: 'ghost' }) + '</div></div>'
    });
  });

  act('me-reset-confirm', function () {
    profile().reset();
    forgetMove();
    lastRestore = null;
    VCA.sheet.close();
    VCA.toast('Everything reset');
    VCA.go(href('page', 'today'));
  });

  /* ================================================================
     The front page (#/), D-091: a wiki-style overview for every reader,
     leaning toward the reader's place. Nothing here decides visibility:
     names go through vis.name or the entity components, pictures through
     vis.image (ui.entityPicture / entityFigure), lists through vis.split
     and its veil. The daily choices go through frontChoice(date), one
     function, so smoke can check every day the rotation can reach.
     ================================================================ */

  // Lines marked COPY come from the editor's draft (front-page-copy.md, 18
  // Dec); lines marked PLACEHOLDER are the engineer's, until copy lands.

  // Picture keys the image scout chose as featured-entry candidates and as
  // the face of each kind (docs/images/FRONT-PAGE.md, 18 Dec). They come
  // first in the rotation; every other entry that meets the rule follows.
  var FEATURE_POOL = ['vice-city-3', 'grassrivers-2', 'leonida-keys-1', 'jasons-house-1', 'lucia-caminos-2',
    'jason-duval-2', 'wyman-1', 'hauners-rhino-tank-2', 'hauners-p-996-lazer-3', 'wymans-67-dominator-buggy-1',
    'deever-tech-glr40-1', 'hauners-h-at-1', 'shrewsbury-sm-69-1', 'one-eyed-willies-auto-shop-1', 'rideout-customs-1',
    'back-country-radio-2', 'flash-fm-2', 'hogfish-1', 'bluegill-1', 'largemouth-bass-1'];
  var FACES = {
    vehicle: ['pegassi-tempesta-4', 'hauners-rhino-tank-2', 'albany-hermes-2', 'vapid-dominator-2', 'pegassi-infernus-2'],
    weapon: ['duke-1922-1', 'duke-mustang-357-1', 'deever-tech-glr40-1', 'kozlov-kz-59-1', 'molotov-1'],
    animal: ['american-black-bear-1', 'green-sea-turtle-1', 'northern-cardinal-1', 'green-iguana-3', 'hogfish-1'],
    character: ['lucia-caminos-2', 'jason-duval-2', 'boobie-ike-1', 'raul-bautista-1', 'real-dimez-1'],
    location: ['jasons-house-1', 'one-eyed-willies-auto-shop-1', 'rideout-customs-1'],
    media: ['flash-fm-2', 'back-country-radio-2', 'afrobank-fm-2', 'cocoteo-fm-2', 'the-chamber-106-6-2'],
    region: ['vice-city-3', 'leonida-keys-1', 'grassrivers-2', 'ambrosia-4']
  };
  // The editor's "Did you know" notes (COPY): the "Final list" at the foot
  // of front-page-copy.md (19 Dec), in its order. Each still passes the rule
  // below at every position; a note it refuses is skipped, not shown.
  var DYK_POOL = ['world-activities.fog-does-not-lock-areas', 'law-crime.hollow-stars-unknown-suspect',
    'law-crime.flashing-stars-line-of-sight-lost', 'law-crime.split-up-to-clear-couple-icon',
    'settings-controls.no-difficulty-setting', 'economy.no-property-or-business-income',
    'story-structure.hourglass-time-sensitive', 'arsenal.glr40-sunrise-motel',
    'settings-controls.invert-swim-aircraft-map', 'arsenal.drug-mule-location', 'law-crime.six-star-maximum',
    'world-activities.fog-clears-by-segment', 'arsenal.uniques-not-modifiable', 'settings-controls.photo-studio-access'];
  // A mission's or a chapter's name ahead of the reader is a spoiler, and a
  // feature should not lead with the story: neither is featured or a face.
  var NOT_FEATURED = { mission: true, chapter: true };
  // "Did you know" is for curiosities: a code, a cheat, an exploit or a
  // glitch is an answer, and ages fastest (overseer's ruling, D-091).
  var ANSWER_KINDS = { exploit: true, bug: true };
  var ANSWER_TAG = /^(cheats?|exploits?|glitch(es)?|bugs?|codes?|safe-codes?|error-code)$/;
  function isAnswer(c) {
    if (ANSWER_KINDS[c.kind]) return true;
    if (c.tags.some(function (t) { return ANSWER_TAG.test(t); })) return true;
    if (c.entities.some(function (k) { var e = store().entity(k); return e && e.type === 'cheat'; })) return true;
    // A safe or door code is an answer by the editor's `code` tag (the tag
    // test above), not by the word: "a safe with no code" is not one.
    return false;
  }

  function localDate() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  // Days since 1970 for a YYYY-MM-DD date; 0 for anything else.
  function dayNumber(date) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : 0;
  }
  function mod(n, len) { return ((n % len) + len) % len; }
  // The reader's chapter for "at or behind": 0 with no place or not started,
  // 6 once finished (behind every chapter).
  function ownChapterNow() {
    var pr = profile(), p = pr.get();
    if (!pr.isSet() || p.stage === 'before') return 0;
    return p.stage === 'finished' ? 6 : chapterNow();
  }
  function placedBehind(chapter, own) { return own > 0 && !!chapter && chapter <= own; }

  function openNotes(e, scope) {
    var s = store(), mine = profile().get().platform;
    return (e.claims || []).map(function (k) { return s.claim(k); }).filter(function (c) {
      return c && (!c.platform || c.platform === mine) && vis().claim(c, { scope: scope }).open;
    });
  }

  // A feature should be an entry worth reading (overseer's ruling, D-091):
  // its picture opens for this reader, it is not a mission or chapter, its
  // summary is a sentence or more (ten words, at least sixty characters,
  // ending as a sentence ends), and five notes or more are open to the
  // reader, two of them confirmed or reported. The scout's twenty need only
  // the picture, the vis rule and one line to show (exempt).
  var SETTLED = { confirmed: 1, reported: 2 };
  function summaryIsSentence(e) {
    var t = String(e.summary || '').trim();
    return t.length >= 60 && t.split(/\s+/).length >= 10 && /[.!?)\u201d"]$/.test(t);
  }
  // The lines a feature may show: never an answer (as "Did you know" refuses),
  // never disputed or a lead; confirmed first, then reported, then anecdotal
  // only to fill. Within a status, notes placed at or behind the reader first.
  var LINE_ORDER = { confirmed: 0, reported: 1, anecdotal: 2 };
  function featureLines(notes, own) {
    var ranked = VCA.rank && VCA.rank.now ? VCA.rank.now(notes) : notes;
    var ok = ranked.filter(function (c) { return LINE_ORDER[c.status] !== undefined && !isAnswer(c); });
    var pos = {};
    ok.forEach(function (c, i) { pos[c.key] = i; });
    return ok.slice().sort(function (a, b) {
      return LINE_ORDER[a.status] - LINE_ORDER[b.status] ||
        (placedBehind(b.chapterFrom, own) - placedBehind(a.chapterFrom, own)) || pos[a.key] - pos[b.key];
    });
  }
  function featureOf(im, scope, exempt) {
    var e = im && store().entity(im.entity);
    if (!e || e.isStub || NOT_FEATURED[e.type]) return null;
    // The entry itself, not only its picture's grade (spoiler review, D-091).
    if (!vis().entity(e, { scope: scope }).open) return null;
    if (!vis().image(im, { scope: scope }).open) return null;
    var notes = openNotes(e, scope);
    if (!featureLines(notes, 0).length) return null;
    if (!exempt) {
      if (notes.length < 5 || !summaryIsSentence(e)) return null;
      if (notes.filter(function (c) { return SETTLED[c.status]; }).length < 2) return null;
    }
    return { entity: e, image: im, notes: notes };
  }

  function imagesByKey() {
    var m = {};
    store().images().forEach(function (im) { m[im.key] = im; });
    return m;
  }

  // Every feature this reader may get, one per entry: the scout's twenty
  // first, then every other entry that meets the rule, most notes first.
  function featureCandidates() {
    var scope = 'front-feature', byKey = imagesByKey(), list = [], rest = [], seen = {};
    FEATURE_POOL.forEach(function (k) {
      var f = featureOf(byKey[k], scope, true);
      if (f && !seen[f.entity.key]) { seen[f.entity.key] = true; list.push(f); }
    });
    store().images().forEach(function (im) {
      if (seen[im.entity]) return;
      var f = featureOf(im, scope);
      if (f) { seen[im.entity] = true; rest.push(f); }
    });
    rest.sort(function (a, b) { return b.notes.length - a.notes.length || a.entity.key.localeCompare(b.entity.key); });
    return list.concat(rest);
  }

  // "Did you know": confirmed or reported notes this reader may see, short,
  // about an entry, for this reader's console, in no open dispute, and not
  // an answer (above). Notes placed at or behind the reader come first; the
  // editor's list follows.
  function dykCandidates() {
    var s = store(), own = ownChapterNow(), mine = profile().get().platform, scope = 'front-dyk';
    function ok(c) {
      return !!c && (c.status === 'confirmed' || c.status === 'reported') && !c.dispute && !c.community &&
        (!c.platform || c.platform === mine) && c.entities.length > 0 && String(c.text || '').length <= 170 &&
        !isAnswer(c) && vis().claim(c, { scope: scope }).open;
    }
    var behind = own > 0 ? s.claims().filter(function (c) { return placedBehind(c.chapterFrom, own) && ok(c); }) : [];
    var inBehind = {};
    behind.forEach(function (c) { inBehind[c.key] = true; });
    var curated = DYK_POOL.map(function (k) { return s.claim(k); }).filter(function (c) { return ok(c) && !inBehind[c.key]; });
    return { behind: behind, curated: curated };
  }

  // n items from list, spread across it, starting where the day decides:
  // neighbours in the store's order tend to be about one thing.
  function rotate(list, day, n) {
    if (!list.length) return [];
    var len = list.length, k = Math.min(n, len), step = Math.max(1, Math.floor(len / k));
    var start = mod(day, len), out = [], seen = {};
    for (var i = 0; out.length < k && i < len * 2; i++) {
      var j = (start + i * step + Math.floor(i / k)) % len;
      if (!seen[j]) { seen[j] = true; out.push(list[j]); }
    }
    return out;
  }

  // The pictures a kind may show as its face: the scout's that open, else,
  // by rule, every picture of an entry of that kind that opens.
  function facePicks(byKey) {
    var scope = 'front-faces', ofType = {}, picks = {};
    store().images().forEach(function (im) {
      var e = store().entity(im.entity);
      if (e) (ofType[e.type] = ofType[e.type] || []).push(im);
    });
    store().types().forEach(function (t) {
      function opens(im) {
        var e = im && store().entity(im.entity);
        return !!e && e.type === t.code && !NOT_FEATURED[e.type] && vis().image(im, { scope: scope }).open;
      }
      var list = (FACES[t.code] || []).map(function (k) { return byKey[k]; }).filter(opens);
      picks[t.code] = list.length ? list : (ofType[t.code] || []).filter(opens);
    });
    return picks;
  }

  // The candidates depend on the reader's settings, not on the day: worked
  // out once per settings, so a new day (or smoke's every day) is cheap.
  // The key is the profile and the edition, not a peek: a peek opened for
  // this visit is not in it. That is safe only because every section asks
  // vis again as it prints (the entry, its picture, each line through
  // vis.split); a section added later must do the same, and never print a
  // memo result unchecked.
  var frontMemo = { key: null };
  function frontPools() {
    var key = JSON.stringify(profile().get()) + '|' + (store().meta.digest || '');
    if (frontMemo.key !== key) {
      var byKey = imagesByKey(), own = ownChapterNow(), feats = featureCandidates();
      frontMemo = {
        key: key, feats: feats, dyk: dykCandidates(), faces: facePicks(byKey),
        behind: feats.filter(function (f) { return placedBehind(f.entity.chapter, own); })
      };
    }
    return frontMemo;
  }

  // Everything the day decides, for this reader. date: YYYY-MM-DD.
  // A placed reader's feature comes on alternate days from the entries at
  // or behind their place and from everything they may see (overseer's
  // ruling: weight, do not restrict).
  function frontChoice(date) {
    var day = dayNumber(date || (VCA.today ? VCA.today() : localDate()));
    var pools = frontPools(), all = pools.feats, behind = pools.behind, feature = null;
    if (behind.length && mod(day, 2) === 0) feature = behind[mod(Math.floor(day / 2), behind.length)];
    else if (all.length) feature = all[mod(behind.length ? Math.floor(day / 2) : day, all.length)];
    var d = pools.dyk;
    var dyk = d.behind.length >= 4 ? rotate(d.behind, day, 4) : d.behind.concat(rotate(d.curated, day, 4 - d.behind.length));
    var own = ownChapterNow();
    if (feature) {
      var notes = featureLines(feature.notes, own);
      feature = { entity: feature.entity, image: feature.image, notes: notes.slice(0, 3) };
    }
    var faces = {};
    Object.keys(pools.faces).forEach(function (t) {
      var list = pools.faces[t];
      if (list.length) faces[t] = list[mod(day, list.length)];
    });
    return { day: day, feature: feature, featureCount: all.length, behindCount: behind.length, dyk: dyk,
      // The pool "Did you know" draws from: the notes behind the reader once
      // there are four, else those and the editor's list.
      dykCount: d.behind.length >= 4 ? d.behind.length : d.behind.length + d.curated.length, faces: faces };
  }

  // Which kinds the reader's lenses lean to: a kind whose notes carry a
  // lens at one and a half times that lens's share of all notes, with ten
  // notes or more. Counted once; the data does not change while the page runs.
  var lensShares = null;
  function kindLeans() {
    if (lensShares) return lensShares;
    var s = store(), byType = {}, all = { n: 0 };
    s.claims().forEach(function (c) {
      all.n++;
      c.audiences.forEach(function (a) { all[a] = (all[a] || 0) + 1; });
      var types = {};
      c.entities.forEach(function (k) { var e = s.entity(k); if (e) types[e.type] = true; });
      Object.keys(types).forEach(function (t) {
        var r = byType[t] || (byType[t] = { n: 0 });
        r.n++;
        c.audiences.forEach(function (a) { r[a] = (r[a] || 0) + 1; });
      });
    });
    lensShares = { byType: byType, all: all };
    return lensShares;
  }
  function kindIsMine(type, lenses) {
    var L = kindLeans(), r = L.byType[type];
    if (!r || r.n < 10) return false;
    return lenses.some(function (a) {
      var overall = (L.all[a] || 0) / (L.all.n || 1);
      return overall > 0 && (r[a] || 0) / r.n >= 1.5 * overall;
    });
  }

  // One figure from Today, as text with its link: the open missables for
  // the reader's chapter, the before-you-start list, or what is left at the end.
  function personalFigure(p) {
    var s = store(), ch = chapterNow();
    var key = p.stage === 'before' ? 'before-you-start' : p.stage === 'finished' ? 'hundred-percent' : 'missables-chapter-' + ch;
    var cl = s.checklist(key);
    if (cl && !ui().splitGuides([cl], { scope: 'front-place' }).shown.length) cl = null;
    if (!cl) return { text: 'Your checklists are on Today', href: href('page', 'today') };
    var r = listOpen(cl);
    var text = p.stage === 'before' ? r.open + ' of ' + r.total + ' before-you-start items still open'
      : p.stage === 'finished' ? r.open + ' of ' + r.total + ' left on the 100% checklist'
      : r.open + ' of ' + r.total + ' Chapter ' + ch + ' missables still open';
    return { text: text, href: href('checklist', cl.key) };
  }

  // The reader's place as one line in the welcome band (D-091, second pass).
  function frontPlace(lines) {
    var u = ui(), pr = profile(), p = pr.get();
    if (!pr.isSet()) {
      // PLACEHOLDER
      return '<div class="fp-place cluster"><span>' + esc('Tell the Almanac where you are in the story and this page follows you, showing nothing ahead of you.') + '</span>' +
        u.btn('Set your place', { href: href('page', 'start'), kind: 'primary', icon: 'chev' }) + '</div>';
    }
    var where;
    if (p.stage === 'before') where = esc('You have not started yet.');
    else if (p.stage === 'finished') where = esc('You have finished the story.');
    else {
      var bm = p.bookmark ? store().entity(p.bookmark) : null;
      where = esc(chapterLabel(p.chapter)) + (bm ? esc(', after ') + u.entityChip(bm) : esc(', at its start')) + '.';
    }
    var f = personalFigure(p);
    return '<p class="fp-place">' + where + ' <a href="' + esc(f.href) + '">' + esc(f.text) + '</a>. ' +
      '<a href="' + esc(href('page', 'today')) + '">Open Today</a> · ' +
      // What the brief says in this line: the known problems where the reader is.
      (lines || briefLines()).filter(function (l) { return l.place; }).map(function (l) { return l.html + ' · '; }).join('') +
      '<a href="' + esc(href('page', 'me')) + '">Change</a></p>';
  }

  // The brief of the next hour (UX-I01): up to three lines for a reader who
  // is playing, each left out when it has nothing to say. What closes next,
  // what the mission just finished opened, and whether a problem is recorded
  // for where the reader is. It reads only the reader's own place, and only
  // through the functions the play pages print from (nextClosing, openAt,
  // closingTitle, problemsFor) and VCA.vis: it compares no grade and writes
  // no name itself. briefLines gives the lines, so the smoke can count them.
  // The brief's words for each window a tracked row can have at its closing
  // mission, other than closing when the mission starts. A window with no
  // line here is counted with the rows that close at the start, the cautious
  // reading; a new window gets its words by one line in this table.
  var BRIEF_WINDOWS = {
    during: 'can only be had during it',
    risk: 'can be lost during it'
  };
  // The closing point the brief speaks of. A point where nothing closes at
  // the start (every open row is had, or can be lost, inside the mission)
  // asks nothing of the reader until they reach it, so it earns the line only
  // within BRIEF_NEAR story missions. Past that the line goes to the first
  // point further on that the reader can act on now: one where something
  // closes at the start, or a point of no return.
  var BRIEF_NEAR = 3;
  function briefPoint() {
    var ahead = closingAhead();
    for (var i = 0; i < ahead.length; i++) {
      if (missionsUntil(ahead[i]) <= BRIEF_NEAR || ahead[i].ponr ||
        openAt(ahead[i]).some(function (it) { return !BRIEF_WINDOWS[it.window]; })) return ahead[i];
    }
    return null;
  }
  function briefLines() {
    var u = ui(), pr = profile(), p = pr.get(), s = store(), v = vis(), lines = [];
    if (!pr.isSet() || p.stage !== 'playing') return lines;
    var scope = { scope: 'front-brief' };
    var point = briefPoint();
    if (point) {
      // The line is worded from the rows still open, a count for each window
      // (UX-039). Rows that close when the mission starts are "not ticked";
      // a row of another window is said in that window's words, and is never
      // counted among the ones that close. With nothing closing at the start
      // the line is "Coming up", not "Closes next".
      var k = missionsUntil(point), open = openAt(point), other = {}, nOther = 0;
      open.forEach(function (it) { if (BRIEF_WINDOWS[it.window]) { other[it.window] = (other[it.window] || 0) + 1; nOther++; } });
      var n = open.length - nOther, parts = [];
      if (n) parts.push(plural(n, 'thing') + ' you have not ticked');
      Object.keys(BRIEF_WINDOWS).forEach(function (w) {
        if (other[w]) parts.push((parts.length ? (other[w] === 1 ? '1 more' : other[w] + ' more') : plural(other[w], 'thing')) + ' ' + BRIEF_WINDOWS[w]);
      });
      var said = parts.length > 2 ? parts.slice(0, -1).join(', ') + ', and ' + parts[parts.length - 1] : parts.join(', and ');
      var coming = !n && nOther > 0;
      // closingTitle is safe when the mission is held. Its first word is the
      // Before page's ("Before", "During") and is dropped: the line says
      // which mission, and the counts say what to do about it.
      var title = closingTitle(point).replace(/^(?:Before|During) /, '');
      // #/before is the page of the reader's next closing point, with the
      // later ones listed under it. A point further on is linked by its own
      // address only when its mission may be named.
      var first = nextClosing();
      var to = first && first.mission.key !== point.mission.key && v.entity(point.mission).open ? href('before', point.mission.key) : href('before');
      lines.push({ key: coming ? 'coming' : 'closes', icon: 'noreturn', count: n, windows: other, mission: point.mission.key, html: '<b>' + (coming ? 'Coming up.' : 'Closes next.') + '</b> ' +
        '<a href="' + esc(to) + '">' + esc(title.charAt(0).toUpperCase() + title.slice(1)) + '</a>' +
        esc(', ' + (k <= 1 ? 'your next story mission' : k + ' story missions away') + ': ' +
          (said ? said + '.' : 'a point of no return, and nothing you track is open there.')) });
    }
    var bm = p.bookmark ? s.entity(p.bookmark) : null;
    if (bm) {
      // What the mission just finished opened. vis.edges leaves out a link
      // whose note is held; split leaves out a held far end. The next story
      // mission is not news.
      var got = v.split(v.edges(bm, 'out', 'unlocks').map(function (r) { return s.entity(r.to); })
        .filter(function (e) { return e && e.type !== 'mission'; }), scope).shown;
      if (got.length) {
        lines.push({ key: 'opened', icon: 'star', under: true, count: got.length, html: '<b>Just opened.</b> ' +
          got.slice(0, 3).map(function (e) { return u.entityChip(e); }).join(' ') +
          (got.length > 3 ? ' <a href="' + esc(href('entity', bm.key)) + '">' + esc('and ' + (got.length - 3) + ' more') + '</a>' : '') });
      }
    }
    // Known problems for the last story mission and the next one: the same
    // two the Stuck page puts first, counted through the rule.
    var here = [bm, pr.nextMission ? pr.nextMission() : null].filter(Boolean).map(function (m) { return m.key; });
    var probs = here.length && views().problemsFor ? v.split(views().problemsFor(here), scope).shown : [];
    // Said in the place line, not as a line of its own (place: true): the
    // first screen of a small phone keeps the search box.
    if (probs.length) {
      lines.push({ key: 'stuck', place: true, count: probs.length, html: '<a href="' + esc(href('page', 'stuck')) + '">' +
        esc(plural(probs.length, 'known problem') + ' here') + '</a>' });
    }
    return lines;
  }
  // The brief's lines that stand as lines. A line marked `place` is said in
  // the place line (frontPlace); one marked `under` stands under the search
  // box, so that on a small phone the first screen holds the place, what
  // closes and the box. part 'lead' or 'under' gives one group; none gives both.
  function frontBrief(all, part) {
    var lines = (all || briefLines()).filter(function (l) { return !l.place && (!part || (part === 'under') === !!l.under); });
    if (!lines.length) return '';
    return '<ul class="fp-brief" aria-label="Your next hour">' + lines.map(function (l) {
      return '<li data-brief="' + esc(l.key) + '">' + ui().icon(l.icon) + '<span>' + l.html + '</span></li>';
    }).join('') + '</ul>';
  }

  function frontWelcome() {
    var u = ui(), m = store().meta, c = m.counts || {};
    // A reader who has said where they are has read the welcome: their own
    // line leads, then the search box, and the paragraph is left out.
    var set = profile().isSet();
    // COPY: the editor's welcome, first sentence and the alternative second.
    var out = u.pageHead('Welcome to the Vice City Almanac', set ? {} : {
      lede: 'A sourced guide to Grand Theft Auto VI: missions, places, vehicles, weapons, collectibles and the rest, every fact tied to the pages and player reports it comes from. Each note carries a grade for how well it is known, and nothing is shown that lies ahead of where you have told it you are.'
    });
    var brief = set ? briefLines() : [];
    if (set) out += frontPlace(brief) + frontBrief(brief, 'lead');
    out += '<form role="search" class="fp-search" data-submit="search">' + u.field({
      type: 'search', name: 'q', label: 'Search the Almanac',
      placeholder: 'Ask a question or type a name' // COPY (fits a 320 px screen)
    }) + '<button type="submit" class="btn btn-primary fp-go">' + u.icon('search') + '<span>Search</span></button></form>';
    if (set) out += frontBrief(brief, 'under');
    out += figs([
      { number: c.entities || 0, label: 'entries', href: href('page', 'browse'), none: 'None documented yet' },
      { number: c.claims || 0, label: 'notes', none: 'None documented yet' },
      { number: c.sources || 0, label: 'sources', href: href('page', 'sources'), none: 'None documented yet' }
    ]);
    out += '<p class="muted">' + esc(m.dataAsOf ? 'Edition of ' + u.date(m.dataAsOf, 'long') + '.' : 'Edition not built.') + '</p>';
    return out + (set ? '' : frontPlace());
  }

  // A note as one plain line: its status (mark and word), the sentence as a
  // link to the note, where the sources are, and its entry's chip.
  function noteLine(c, chip) {
    var u = ui();
    var ent = chip ? (c.entities || []).map(function (k) { return store().entity(k); }).filter(function (e) { return e && !NOT_FEATURED[e.type] && vis().entity(e).open; })[0] : null;
    return '<li class="fp-line">' + u.statusChip(c.status, { quiet: true }) + ' <a href="' + esc(href('claim', c.key)) + '">' + esc(c.text) + '</a>' +
      (ent ? ' ' + u.entityChip(ent) : '') + '</li>';
  }
  function noteLines(list, scope, chip) {
    var sp = vis().split(list, { scope: scope, noActions: true });
    return (sp.shown.length ? '<ul class="fp-lines">' + sp.shown.map(function (c) { return noteLine(c, chip); }).join('') + '</ul>' : '') + ui().veil(sp.held, scope);
  }

  function frontFeature(ch) {
    var u = ui(), scope = 'front-feature', f = ch.feature;
    var head = u.sectionHead('Featured entry', { level: 2 });
    if (!f) {
      return section(head + u.empty('gap', 'No featured entry for your place yet: no entry with a picture and three notes is open at your settings.'), 'Featured entry');
    }
    var e = f.entity;
    // Asked again where its name and address are printed (spoiler review).
    if (!vis().entity(e, { scope: scope }).open) {
      return section(head + u.empty('gap', 'No featured entry for your place yet: no entry with a picture and three notes is open at your settings.'), 'Featured entry');
    }
    return section(head + '<article class="fp-feature">' +
      u.entityFigure(e, { image: f.image.key, scope: scope, cls: 'fp-fig' }) +
      '<div class="stack"><h3 class="fp-name"><a href="' + esc(href('entity', e.key)) + '">' + esc(vis().name(e, { scope: scope })) + '</a></h3>' +
      (e.summary ? '<p>' + esc(e.summary) + '</p>' : '') + '</div>' +
      '<div class="fp-notes stack">' + noteLines(f.notes, scope, false) +
      '<div class="cluster">' + u.btn('Read the entry', { href: href('entity', e.key), kind: 'quiet', icon: 'chev' }) + '</div></div>' +
      '</article>', 'Featured entry');
  }

  function frontDyk(ch) {
    var u = ui();
    var head = u.sectionHead('Did you know', { level: 2 });
    if (!ch.dyk.length) return section(head + u.empty('none', 'Nothing to show here yet for where you are.'), 'Did you know'); // COPY
    return section(head + noteLines(ch.dyk, 'front-dyk', true), 'Did you know');
  }

  // The kinds as even tiles, grouped as Browse groups them (D-091, second
  // pass). A tile is too small for a caption: the pictures' credits are one
  // line under the grid, each linked as an entry page links it.
  function frontBrowse(ch) {
    var u = ui(), V = views(), p = profile().get(), scope = 'front-faces';
    var head = u.sectionHead('Browse the Almanac', { level: 2, href: href('page', 'browse'), linkLabel: 'Browse' });
    if (!V.kindGroups || !V.typeTile) return section(head + u.empty('gap', 'The index could not be loaded.'), 'Browse the Almanac');
    var groups = V.kindGroups();
    if (!groups.length) return section(head + u.empty('gap', 'No entries documented yet.'), 'Browse the Almanac');
    var lenses = p.lenses || [], lede = '';
    if (lenses.length) {
      var mine = function (t) { return kindIsMine(t.code, lenses); };
      groups = groups.map(function (g) { return [g[0], g[1].filter(mine).concat(g[1].filter(function (t) { return !mine(t); }))]; });
      groups = groups.filter(function (g) { return g[1].some(mine); }).concat(groups.filter(function (g) { return !g[1].some(mine); }));
      lede = '<p class="muted">' + esc('Ordered for your lenses (' + lenses.map(function (a) { return ui().label('audience', a); }).join(', ') +
        '): the kinds they lean to come first. Nothing is left out.') + ' <a href="' + esc(href('page', 'me')) + '">Change</a></p>';
    }
    var credits = [];
    var body = groups.map(function (g) {
      return '<h3 class="fp-group">' + esc(g[0]) + '</h3><div class="fp-tiles">' + g[1].map(function (t) {
        var im = ch.faces[t.code], e = im ? store().entity(im.entity) : null;
        var pic = e ? u.entityPicture(e, { image: im.key, scope: scope, lazy: true }) : '';
        if (pic) credits.push(esc(vis().name(e, { scope: scope })) + ': ' + u.pictureCredit(e, { image: im.key, scope: scope }));
        return V.typeTile(t, { picture: pic });
      }).join('') + '</div>';
    }).join('');
    return section(head + lede + body + (credits.length ? '<p class="fp-credits">Pictures: ' + credits.join('; ') + '.</p>' : ''), 'Browse the Almanac');
  }

  // Which guides fit the reader's place, as Today's tail chooses them.
  function guidesFor(p, ch) {
    if (!profile().isSet() || p.stage === 'before') return function (g) { return !g.chapterFrom && g.audiences.indexOf('beginner') >= 0; };
    if (p.stage === 'finished') return function (g) { return (g.chapterTo === null || g.chapterTo === undefined || g.chapterTo >= 5) && g.audiences.indexOf('completionist') >= 0; };
    return function (g) { return (g.chapterFrom || 1) <= ch && (g.chapterTo || 5) >= ch; };
  }

  function frontGuides() {
    var u = ui(), s = store(), scope = 'front-guides', p = profile().get();
    var fits = guidesFor(p, chapterNow());
    // Those that fit the reader's place first, then the rest, six at most.
    var all = s.guides(), ordered = all.filter(fits).concat(all.filter(function (g) { return !fits(g); }));
    var sg = u.splitGuides(ordered, { scope: scope });
    var head = u.sectionHead('Guides', { level: 2, count: sg.shown.length || null });
    var body = sg.shown.length ? '<ul class="fp-guides">' + sg.shown.slice(0, 6).map(function (g) {
      return '<li><a class="fp-guide" href="' + esc(href('guide', g.key)) + '"><b>' + esc(g.title) + '</b>' +
        (g.summary ? '<span class="muted">' + esc(g.summary) + '</span>' : '') + '</a></li>';
    }).join('') + '</ul>'
      : u.empty(sg.held.total ? 'none' : 'gap', sg.held.total ? 'Every guide is held back at your settings.' : 'No guides written yet.');
    var cls = s.checklists().length;
    return section(head + body + u.veil(sg.held, scope) +
      '<p><a href="' + esc(href('page', 'guides')) + '">All guides</a>' +
      (cls ? esc(' · ' + plural(cls, 'checklist') + ' (missables, 100% and the rest) are on ') + '<a href="' + esc(href('page', 'track')) + '">Track</a>' : '') + '.</p>', 'Guides');
  }

  function frontChanges() {
    var u = ui(), s = store(), run = s.runs()[0], out = '';
    out += u.sectionHead('What changed', { level: 2, href: href('page', 'changes'), linkLabel: 'Changes' });
    if (!run) out += u.empty('none', 'No research run is recorded yet.');
    else {
      var st = run.stats || {};
      out += '<p>' + esc('Latest research run: ' + u.date(run.endedOn || run.startedOn, 'long') + ', ' + u.label('run_kind', run.kind).toLowerCase() + '. ' +
        (st.added ? plural(st.added, 'note') + ' added' : 'No notes added') + ', ' + (st.changed ? st.changed + ' changed' : 'none changed') + '.') + '</p>';
      if (run.domains && run.domains.length) {
        out += '<p class="cluster"><span class="muted">Touched</span>' + run.domains.map(function (dm) {
          return '<a href="' + esc(href('topic', dm)) + '">' + esc(u.label('domain', dm)) + '</a>';
        }).join('') + '</p>';
      }
    }
    var open = s.disputes().filter(function (d) { return !d.resolvedOn; });
    out += '<h3 class="fp-sub">What players disagree about</h3>';
    if (!open.length) out += u.empty('none', 'No open disputes documented yet.');
    else if (!views().shownDisputes) out += u.empty('gap', 'The disputes could not be loaded.');
    else {
      var sd = views().shownDisputes(open, 'front-disputes');
      // The three where most rides on the answer, as question links (the
      // Disputes page's "test first" order).
      var impact = function (x) { return x.claims.reduce(function (m, c) { return Math.max(m, c.impact || 1); }, 0); };
      var top = sd.shown.slice().sort(function (a, b) { return impact(b) - impact(a) || a.d.key.localeCompare(b.d.key); }).slice(0, 3);
      out += '<p>' + esc(plural(open.length, 'open question') + '.') + '</p>';
      if (top.length) out += '<ul class="fp-lines">' + top.map(function (x) {
        return '<li class="fp-line"><a href="' + esc(href('dispute', x.d.key)) + '">' + esc(x.d.question) + '</a></li>';
      }).join('') + '</ul>';
      else out += u.empty('none', 'Every open dispute is held back at your settings.');
      out += u.veil(sd.held, 'front-disputes') + '<p><a href="' + esc(href('page', 'disputes')) + '">All disputes</a></p>';
    }
    return section(out, 'What changed');
  }

  function frontKnows() {
    var u = ui(), s = store();
    // COPY: the editor's lines under the grades key.
    var lines = {
      confirmed: 'Two established sources agree, or the game’s maker says so.',
      reported: 'One established source.',
      anecdotal: 'Players’ reports, not yet confirmed.',
      lead: 'Worth checking, not yet worth believing.'
    };
    var rows = Object.keys(lines).map(function (st) {
      var n = s.claims({ status: st }).length;
      return '<div class="fact"><dt>' + u.statusChip(st) + '</dt><dd>' + esc((n ? plural(n, 'note') : 'None documented yet') + '. ' + lines[st]) + '</dd></div>';
    }).join('');
    // PLACEHOLDER: the spoiler rule in two sentences.
    return section(u.sectionHead('How the Almanac knows', { level: 2 }) + '<dl class="facts">' + rows + '</dl>' +
      '<p>' + esc('Every entry, note and picture has a spoiler grade and a place in the story. You see what is behind your place and what your spoiler level allows; the rest is counted and named only as held back.') + '</p>' +
      '<p class="cluster"><a href="' + esc(href('page', 'about')) + '">About the Almanac</a><a href="' + esc(href('page', 'sources')) + '">Sources</a></p>', 'How the Almanac knows');
  }

  function frontPage(date) {
    var ch = frontChoice(date);
    var cell = function (html, wide) { return '<div class="fp-cell' + (wide ? ' fp-wide' : '') + '">' + html + '</div>'; };
    var out = '<div class="fp-welcome stack">' + frontWelcome() + '</div>' + firstRow() + frontBrowse(ch) +
      '<div class="fp-cols">' +
      cell(frontFeature(ch)) + cell(frontDyk(ch)) +
      cell(frontGuides()) + cell(frontChanges()) + cell(frontKnows(), true) +
      '</div>';
    return { title: 'Home', html: '<div class="page page-front stack">' + out + '</div>' };
  }

  function views() { return VCA.views || {}; }
  VCA.views = VCA.views || {};
  VCA.views.frontPage = frontPage;
  VCA.views.frontChoice = frontChoice;
  VCA.views.frontBrief = frontBrief;
  VCA.views.frontPlace = frontPlace;
  VCA.views.briefLines = briefLines;
  VCA.views.featureCandidates = featureCandidates;
  // The parts the day decides, as printed: smoke hunts these for every day
  // the rotation reaches (spoiler review, D-091).
  VCA.views.frontDaily = function (ch) { return frontFeature(ch) + frontDyk(ch); };

  /* ================================================================
     Routes
     ================================================================ */

  route('/', function () { return frontPage(); });
  route('/today', function () { return today(); });
  route('/start', setup);
  route('/me', function () { return me(); });
})();
