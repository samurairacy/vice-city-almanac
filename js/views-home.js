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
    if (vis().entity(m).open) return 'Before ' + vis().name(m);
    var ch = m.chapter ? store().missions(m.chapter) : [];
    var last = ch.length && ch[ch.length - 1].key === m.key;
    return last ? 'Before the last story mission of Chapter ' + m.chapter : 'Before story mission ' + point.order;
  }

  /* ---------- the fast way to say where you are ---------- */

  // A move made outside setup can be undone from the page; a move made in
  // setup is the reader's starting point, not a move (walkthrough P1.2).
  var lastMove = null;
  var stepping = false; // the one-at-a-time stepper is in use: keep its fold open
  function noteMove(text) { lastMove = text || 'Your last move'; }
  function forgetMove() { lastMove = null; }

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
    var startOpt = '<option value=""' + (chosen ? '' : ' selected') + '>' + esc('None yet: I am at the start of Chapter ' + n) + '</option>';
    var done = missions.filter(function (m) { return orderOf(m) <= at; }).length;
    return '<form class="stack picker" data-submit="pick-mission" data-chapter="' + esc(n) + '"' + (opts.doneHref ? ' data-done="' + esc(opts.doneHref) + '"' : '') + (opts.bell ? ' data-bell="1"' : '') + '>' +
      '<label class="stack" for="' + esc(id) + '"><span><b>' + esc('Last story mission you finished in Chapter ' + n) + '</b></span>' +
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
      isMissable: true, chapter: e.chapter || e.missable.cutoffChapter || null,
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
      out += '<div class="cluster">' + u.btn('Continue', { href: opts.doneHref || href('page', ''), kind: 'primary' }) + '</div>';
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
      u.btn('Not yet: I am here', { href: opts.doneHref || href('page', ''), kind: 'quiet' }) +
      (p.canUndo() && lastMove && done.length ? u.btn('Undo last', { act: 'undo-move', kind: 'ghost' }) : '') +
      '</div>';
    return out;
  }

  // "Be more exact": the picker first (one choice, one tap to save), the
  // one-at-a-time stepper second for a reader who does not know the name.
  function exactPlace(n, opts) {
    opts = opts || {};
    var u = ui();
    return missionPicker(n, { doneHref: opts.doneHref, bell: opts.bell, id: opts.id }) +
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
  VCA.views.openAt = openAt;
  VCA.views.whenPhrase = whenPhrase;
  VCA.views.closingTitle = closingTitle;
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

  function frontPage() {
    var u = ui(), s = store();
    var out = u.pageHead('Vice City Almanac', {
      lede: 'A companion for Grand Theft Auto VI that keeps track of how well each thing is known. Tell it where you are and it shows what matters there, without spoiling what is ahead.'
    });
    out += '<div class="cluster">' + u.btn('Set your place', { href: href('page', 'start'), kind: 'primary', icon: 'chev' }) + '</div>';
    out += firstRow();
    out += beforeYouStart('today-essentials');
    return { title: 'Today', html: page(out) };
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
        exact = ' <a href="' + esc(href('chapter', p.chapter, { exact: 1 })) + '">Set your last mission</a>.';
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
        u.btn('I am further on', { href: href('chapter', ch, { exact: 1 }), kind: 'ghost' }) + '</div>', 'Next story mission');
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

  function closedBehind(it) {
    var cut = it.cutoff ? store().entity(it.cutoff) : null, co = cut ? orderOf(cut) : null;
    return co !== null && co <= profile().bookmarkOrder();
  }

  function todayFinished(p) {
    var u = ui(), s = store(), out = '';
    var lists = ['hundred-percent', 'trophies', 'collectible-sets', 'unique-weapons'].map(function (k) { return s.checklist(k); }).filter(Boolean);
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
    var list = lists.slice(0, 2).map(function (cl, i) {
      var r = track().progress(cl);
      return { number: r.total - r.done, label: 'left of ' + r.total + ' on ' + cl.title, href: href('checklist', cl.key), accent: i === 0, none: 'None left' };
    });
    list.push({ number: recover.length, label: 'missed, still recoverable', href: href('page', 'catch-up'), none: 'None marked' });
    list.push({ number: unanswered, label: 'closed and not answered yet', href: href('page', 'catch-up'), none: 'None' });
    out += figs(list);
    out += firstRow();

    out += section(u.sectionHead('What is left', { href: href('page', 'track'), linkLabel: 'All checklists' }) +
      (lists.length ? lists.map(function (cl) { return u.checklistRow(cl); }).join('') : u.empty('gap', 'The completion checklists are not compiled yet.')), 'What is left');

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
    if (!pr.isSet()) return frontPage();
    var out = u.pageHead('Today');
    out += positionLine(p);
    out += undoControl();
    if (p.stage === 'before') out += todayBefore(p);
    else if (p.stage === 'finished') out += todayFinished(p);
    else {
      var ch = pr.chapterNow();
      out += todayPlaying(p, ch >= 1 && ch <= 5 ? ch : 1);
    }
    return { title: 'Today', html: page(out) };
  }

  /* ================================================================
     Setup (#/start?step=1..5)
     ================================================================ */

  // Two paths: playing (where, chapter, last mission, spoilers, console) and
  // the short one for not started, finished or skipped (where, spoilers,
  // console). Step numbers follow the path the reader is on (P1.2).
  var SHORT = { 1: 1, 4: 2, 5: 3 };

  function onLongPath() {
    var pr = profile();
    return pr.isSet() && pr.get().stage === 'playing';
  }

  function stepKicker(step) {
    if (step === 1 && !profile().isSet()) return 'Set your place · step 1';
    if (onLongPath()) return 'Set your place · step ' + step + ' of 5';
    return 'Set your place · step ' + (SHORT[step] || step) + ' of 3';
  }

  function stepHref(n, extra) { return href('page', 'start', Object.assign({ step: n }, extra || {})); }

  function setupChrome(step, title, lede, body, nav) {
    var u = ui();
    var head = u.pageHead(title, { kicker: stepKicker(step), lede: lede });
    var foot = '<div class="cluster">' +
      (step > 1 ? u.btn('Back', { act: 'back', kind: 'ghost' }) : u.btn('Back to Today', { href: href('page', ''), kind: 'ghost' })) +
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
    return setupChrome(1, 'Where are you?', 'Each answer is kept in this browser as soon as you tap it, and You can change any of it later. Every step can be skipped.', body,
      ui().btn('Skip', { href: stepHref(4), kind: 'ghost' }));
  }

  function setupStep2(query) {
    var p = profile().get(), set = profile().isSet();
    var chosen = +query.ch || (set && p.stage === 'playing' ? p.chapter : 0);
    var body = '<div class="stack">';
    for (var n = 1; n <= 5; n++) {
      // Titles only for chapters at or before the chosen one, and only when vis allows.
      var text = n <= Math.max(chosen, 1) ? chapterLabel(n) : 'Chapter ' + n;
      body += choice(text, 'setup-chapter', { value: n }, chosen === n);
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
    body = exactPlace(ch, { doneHref: stepHref(4), id: 'setup', stepOpen: !!query.exact });
    return setupChrome(3, 'Your last story mission in ' + chapterLabel(ch),
      'Pick the last story mission you finished: one choice, saved when you press the button. Points of no return and what closes there follow from it.',
      body, next);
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
    return setupChrome(5, 'Last two things', null, body, u.btn('Finish', { href: href('page', ''), kind: 'primary', icon: 'check' }));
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
      return '<option value="' + esc(o[0]) + '"' + (o[0] === stageVal ? ' selected' : '') + (o[0] === '' ? ' disabled' : '') + '>' + esc(o[1]) + '</option>';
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
    var out = u.pageHead('You', { lede: 'Your place in the game and what the Almanac shows you. All of it lives in this browser only.' });

    if (!pr.isPersisted()) {
      out += u.note('warn', esc('This browser is not saving your progress (private browsing, or storage is full or blocked). It will be gone when you close the tab. Use “Back up” below to keep a copy.'));
    }
    out += undoControl();

    // Position.
    var where = !pr.isSet() ? 'Not set yet.' : p.stage === 'before' ? 'Not started.' : p.stage === 'finished' ? 'Story finished.' : null;
    var posLine = where ? esc(where) : esc(chapterLabel(p.chapter)) + (p.bookmark ? esc(', after ') + u.entityChip(p.bookmark) : esc(', at its start')) + '.';
    out += section(u.sectionHead('Position') + '<p>' + posLine + '</p>' + positionChooser(p) +
      '<div class="cluster">' + u.btn('Run setup again', { href: href('page', 'start'), kind: 'ghost' }) + '</div>', 'Position');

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
        '<p>' + esc(plural(dismissed.length, 'note is', 'notes are') + ' kept off Today because you marked them “Got it”.') + '</p>' +
        '<div class="cluster">' + u.btn('Bring them back', { act: 'me-undismiss', kind: 'quiet' }) + '</div>', 'Dismissed notes');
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
      '<div class="cluster">' + u.btn('Restore', { act: 'me-import', kind: 'quiet' }) + '</div>', 'Back up and restore');

    out += section(u.sectionHead('Start over') +
      '<p>' + esc('Forget your place, ticks, saved notes and settings in this browser.') + '</p>' +
      '<div class="cluster">' + u.btn('Reset everything', { act: 'me-reset', kind: 'ghost' }) + '</div>', 'Start over');

    return { title: 'You', html: page(out) };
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
    VCA.toast(text, { undo: function () { pr.undoAdvance(); forgetMove(); rerender(); } });
    if (done) { VCA.go(done); return; }
    rerender();
    // Moving forward past places where things close: ask about them.
    if (form.getAttribute('data-bell') && target && VCA.views.ringBell) {
      var to = orderOf(target), crossed = [];
      store().missions().forEach(function (m) { var o = orderOf(m); if (o > from && o <= to) crossed.push(m.key); });
      if (crossed.length) VCA.views.ringBell(crossed);
    }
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
    var v = el.value, pr = profile();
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
    VCA.toast('Position changed', { undo: function () { pr.undoAdvance(); forgetMove(); rerender(); } });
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
    var r = profile().importText(text);
    VCA.toast(r.ok ? 'Restored' : r.error);
    if (r.ok) rerender();
  });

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
    VCA.sheet.close();
    VCA.toast('Everything reset');
    VCA.go(href('page', ''));
  });

  /* ================================================================
     Routes
     ================================================================ */

  route('/', function () { return today(); });
  route('/start', setup);
  route('/me', function () { return me(); });
})();
