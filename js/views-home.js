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

  // Everything trackable as a missable: checklist items, plus missable
  // entries that no checklist covers yet (ticked under their own key).
  function trackedItems() {
    var out = [], covered = {};
    store().checklists().forEach(function (cl) {
      cl.items.forEach(function (it) {
        if (it.entity) covered[it.entity] = true;
        if (track().forPlatform(it)) out.push(it);
      });
    });
    store().entities().forEach(function (e) {
      if (e.missable && !covered[e.key]) out.push(entityItem(e));
    });
    return out;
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
      (p.canUndo() && done.length ? u.btn('Undo last', { act: 'undo-move', kind: 'ghost' }) : '') +
      '</div>';
    return out;
  }

  VCA.views = VCA.views || {};
  VCA.views.missionStepper = missionStepper;
  VCA.views.trackedItems = trackedItems;
  VCA.views.closeChapter = closeChapter;
  VCA.views.chapterLabel = chapterLabel;
  VCA.views.topVisible = topVisible;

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
    return '<nav class="cluster" aria-label="Quick reference">' + links.join('') + '</nav>';
  }

  function undoControl() {
    if (!profile().canUndo()) return '';
    return '<div class="cluster">' + ui().btn('Undo last move', { act: 'undo-move', kind: 'ghost', icon: 'undo' }) + '</div>';
  }

  // The before-you-start guide inline, when it exists.
  function guideInline(g) {
    var u = ui(), out = '';
    var split = vis().split([g], { scope: 'today-guide' });
    if (!split.shown.length) return u.veil(split.held, 'today-guide');
    out += u.sectionHead(g.title, { kicker: 'Before you press start', href: href('guide', g.key), linkLabel: 'Open the guide' });
    if (g.summary) out += '<p class="lede">' + esc(g.summary) + '</p>';
    g.sections.forEach(function (sec) {
      var body = '';
      if (sec.heading) body += '<h3>' + esc(sec.heading) + '</h3>';
      sec.blocks.forEach(function (b) {
        if (b.kind === 'prose' && b.prose) body += u.prose(b.prose);
        else if (b.kind === 'claim' && b.claim) body += u.claimCard(b.claim, { scope: 'today-guide:' + b.claim });
        else if (b.kind === 'entity' && b.entity) body += u.entityCard(b.entity);
        else if (b.kind === 'checklist' && b.checklist) {
          var cl = store().checklist(b.checklist);
          if (cl) body += '<p><a href="' + esc(href('checklist', cl.key)) + '">' + esc(cl.title) + '</a></p>' + u.progress(track().progress(cl));
        }
      });
      out += section(body);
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

  function positionLine(p) {
    var u = ui(), s;
    if (p.stage === 'before') s = esc('You have not started yet.');
    else if (p.stage === 'finished') s = esc('You have finished the story.');
    else {
      var bm = p.bookmark ? store().entity(p.bookmark) : null;
      s = esc(chapterLabel(p.chapter)) + (bm ? esc(', after ') + u.entityChip(bm) : esc(', at its start')) + '.';
    }
    return '<p class="lede">' + s + ' <span class="muted">' + esc('Spoilers up to grade ' + p.ceiling + '.') + '</span> ' +
      '<a href="' + esc(href('page', 'me')) + '">Change</a></p>';
  }

  function today() {
    var u = ui(), s = store(), pr = profile(), p = pr.get();
    if (!pr.isSet()) return frontPage();
    var ch = pr.chapterNow();
    if (!(ch >= 1 && ch <= 5)) ch = null; // finished: past every chapter
    var out = u.pageHead('Today');
    out += positionLine(p);
    out += undoControl();

    // The day's figures.
    var items = trackedItems();
    var here = items.filter(function (it) {
      var cc = closeChapter(it);
      return cc ? cc === ch : it.chapter === ch;
    });
    var openHere = here.filter(function (it) { return track().state(it.key) === 'open' && !track().isClosed(it); });
    var at = pr.bookmarkOrder();
    var cutsAhead = s.cutoffs().filter(function (m) { return orderOf(m) > at; }).length;
    var changed = changedSince(p);
    var figs = [];
    if (p.stage !== 'finished') {
      figs.push({ number: openHere.length, label: 'missables still open in this chapter', href: href('page', 'track'), accent: true,
        none: here.length ? 'None left' : 'None documented yet' });
      figs.push({ number: cutsAhead, label: 'points of no return ahead', href: href('before'), none: 'None ahead' });
    }
    if (changed) figs.push({ number: changed.length, label: 'notes changed since your last visit', href: href('page', 'changes'), none: 'Nothing new' });
    else figs.push({ number: s.meta.counts.claims, label: 'notes in this edition', href: href('page', 'changes') });
    out += '<div class="figs">' + figs.map(function (f) { return u.figure(f.number, f.label, f); }).join('') + '</div>';

    out += firstRow();

    if (p.stage === 'before') out += beforeYouStart('today-essentials');

    // Point of no return in this chapter.
    var cut = pr.nextCutoff();
    if (cut && cut.chapter === ch) out += u.ponrPanel(cut, { compact: p.stage === 'before' });

    // Mark done.
    var next = pr.nextMission();
    if (next) {
      out += section(u.sectionHead(p.stage === 'before' ? 'Started playing?' : 'Next story mission', { href: ch ? href('chapter', ch) : null, linkLabel: 'Whole chapter' }) +
        '<p>' + u.entityChip(next) + '</p>' +
        '<div class="cluster">' + u.btn(p.stage === 'before' ? 'I finished it' : 'Mark done', { act: 'advance', kind: 'you', icon: 'check' }) + '</div>', 'Next story mission');
    }

    // What matters where you are.
    var ranked = VCA.rank.now(s.claims());
    out += section(u.sectionHead('What matters where you are', { kicker: p.stage === 'finished' ? 'After the story' : chapterLabel(ch || 1),
        href: ch ? href('chapter', ch) : null, linkLabel: 'Everything in this chapter' }) +
      u.claimList(topVisible(ranked, 6, 'today-now'), { scope: 'today-now', sort: 'none', limit: 6, dismissable: true,
        empty: 'Nothing left to flag here. Notes you marked “Got it” can be brought back on You.' }), 'What matters where you are');

    // From the community.
    var comm = s.claims({ community: true }).filter(function (c) { return c.status !== 'debunked'; })
      .sort(function (a, b) { return (b.firstSeen || '').localeCompare(a.firstSeen || '') || (b.heat - a.heat); });
    comm = VCA.rank.now(comm.slice(0, 60), { keepDismissed: true });
    if (comm.length) {
      out += section(u.sectionHead('From the community', { href: href('page', 'pulse'), linkLabel: 'Pulse' }) +
        u.claimList(topVisible(comm, 3, 'today-community'), { scope: 'today-community', sort: 'none', limit: 3, compact: true }), 'From the community');
    }

    // Changed since you last looked.
    if (changed && changed.length) {
      var recent = changed.slice().sort(function (a, b) { return (b.lastChecked || '').localeCompare(a.lastChecked || ''); });
      out += section(u.sectionHead('Changed since you last looked', { count: changed.length, href: href('page', 'changes'), linkLabel: 'All changes' }) +
        u.claimList(topVisible(recent, 4, 'today-changed'), { scope: 'today-changed', sort: 'none', limit: 4, compact: true }), 'Changed since you last looked');
    }

    // Guides for this stage.
    var guides = s.guides().filter(function (g) {
      if (p.stage === 'finished') return !g.chapterTo || g.chapterTo >= 5;
      var c = ch || 1;
      return (g.chapterFrom || 1) <= c && (g.chapterTo || 5) >= c && g.key !== (p.stage === 'before' ? 'before-you-start' : '');
    });
    if (guides.length) {
      var gs = vis().split(guides, { scope: 'today-guides' });
      out += section(u.sectionHead('Guides for where you are', { href: href('page', 'guides'), linkLabel: 'All guides' }) +
        (gs.shown.length ? '<ul class="stack">' + gs.shown.map(function (g) {
          return '<li><a href="' + esc(href('guide', g.key)) + '">' + esc(g.title) + '</a>' + (g.summary ? ' <span class="muted">' + esc(g.summary) + '</span>' : '') + '</li>';
        }).join('') + '</ul>' : '') + u.veil(gs.held, 'today-guides'), 'Guides');
    }

    // Saved notes.
    var stars = track().starred();
    if (stars.length) {
      out += section(u.sectionHead('Saved', { count: stars.length, href: href('page', 'me'), linkLabel: 'Manage' }) +
        u.claimList(stars, { scope: 'today-saved', sort: 'none', limit: 5, compact: true, moreHref: href('page', 'me') }), 'Saved notes');
    }

    return { title: 'Today', html: page(out) };
  }

  /* ================================================================
     Setup (#/start?step=1..5)
     ================================================================ */

  var STEPS = 5;

  function stepHref(n, extra) { return href('page', 'start', Object.assign({ step: n }, extra || {})); }

  function setupChrome(step, title, lede, body, nav) {
    var u = ui();
    var head = u.pageHead(title, { kicker: 'Set your place · step ' + step + ' of ' + STEPS, lede: lede });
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
      choice('I am playing', 'setup-stage', { value: 'playing' }, set && p.stage === 'playing', 'Next you pick your chapter.') +
      choice('I have finished the story', 'setup-stage', { value: 'finished' }, set && p.stage === 'finished', 'Story spoilers stop mattering; what is left to collect comes first.') +
      '</div>';
    return setupChrome(1, 'Where are you?', 'Nothing is saved until you choose. Every step can be skipped.', body,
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
      'The next step asks about each point of no return, so you can find your place.');
    body += '</div>';
    return setupChrome(2, 'Which chapter are you in?', 'The pause menu shows your chapter. Titles of later chapters stay hidden.', body,
      ui().btn('Skip', { href: stepHref(4), kind: 'ghost' }));
  }

  function setupStep3(query) {
    var u = ui(), pr = profile(), p = pr.get();
    var ch = +query.ch || (pr.isSet() && p.stage === 'playing' ? p.chapter : 1);
    if (!(ch >= 1 && ch <= 5)) ch = 1;
    var next = u.btn('Next', { href: stepHref(4), kind: 'primary' });

    if (query.exact) {
      return setupChrome(3, 'Your last story mission', 'One mission at a time, so nothing ahead of you is named.',
        missionStepper(ch, { doneHref: stepHref(4) }), next);
    }

    var cuts = store().cutoffs().filter(function (m) { return m.chapter === ch; });
    var exact = u.btn('Be more exact', { href: stepHref(3, { ch: ch, exact: 1 }), kind: 'ghost' });
    if (!cuts.length) {
      return setupChrome(3, 'Your place in ' + chapterLabel(ch),
        'This chapter has no recorded point of no return, so the start of the chapter is a good enough place.',
        '', next + exact);
    }
    var at = pr.isSet() ? pr.bookmarkOrder() : 0;
    var current = null, answered = 0;
    cuts.forEach(function (m) { if (orderOf(m) <= at) answered++; else if (!current) current = m; });
    var body = '';
    if (answered) body += '<p>' + esc('You are past ' + plural(answered, 'point of no return') + ' in this chapter.') + '</p>';
    if (current && !vis().entity(current).open) {
      // Only reachable by a typed address whose chapter differs from the saved
      // one: ask for the chapter rather than name (or embed) a later mission.
      body += u.note('info', esc('Choose this chapter first, so its point of no return can be named.')) +
        '<div class="cluster">' + u.btn('Choose your chapter', { href: stepHref(2), kind: 'primary' }) + '</div>';
    } else if (current) {
      body += '<h2>' + esc('Have you started ' + vis().name(current) + '?') + '</h2>' +
        '<p class="muted">' + esc('It is a point of no return: things close for good once it starts.') + '</p>' +
        '<div class="cluster">' +
        u.btn('Yes, I have', { act: 'setup-cutoff', data: { mission: current.key }, kind: 'primary', icon: 'check' }) +
        u.btn('Not yet', { href: stepHref(4), kind: 'quiet' }) + '</div>';
    } else {
      body += u.note('info', esc('You are past every point of no return in this chapter.'));
    }
    return setupChrome(3, 'Your place in ' + chapterLabel(ch), 'Your chapter is enough for most pages. These questions place you more exactly.', body, next + exact);
  }

  var GRADES = [
    ['Grade 0: none', 'How things work and nothing else: settings, controls, menus, prices.'],
    ['Grade 1: light (suggested)', 'Names and timing: what a mission is called, roughly when a tool or service unlocks.'],
    ['Grade 2: moderate', 'Story events hinted: that a chapter change costs you something, that someone becomes available later.'],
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
      // Only missions already behind the reader, plus the next, are offered by
      // name; later ones are reached with "Mark done" or "Be more exact".
      var at = pr.bookmarkOrder(), next = pr.nextMission();
      var mopts = [['', 'Start of the chapter']];
      store().missions(p.chapter).forEach(function (m) {
        if (orderOf(m) <= at) mopts.push([m.key, vis().name(m)]);
      });
      out += '<label class="stack"><span>Last story mission finished</span><select data-change="me-mission">' + mopts.map(function (o) {
        return '<option value="' + esc(o[0]) + '"' + ((o[0] || null) === p.bookmark ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
      }).join('') + '</select></label>';
      out += '<div class="cluster">' +
        (next && next.chapter === p.chapter ? ui().btn('Mark the next one done', { act: 'advance', kind: 'quiet', icon: 'check' }) : '') +
        ui().btn('Be more exact', { href: href('chapter', p.chapter, { exact: 1 }), kind: 'ghost' }) + '</div>';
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
      prog += cls.map(function (cl) {
        var r = track().progress(cl);
        var extra = [r.missed ? r.missed + ' missed' : null, r.closed ? r.closed + ' closed, unanswered' : null].filter(Boolean).join(' · ');
        return '<div class="stack"><a href="' + esc(href('checklist', cl.key)) + '">' + esc(cl.title) + '</a>' + u.progress(r) +
          (extra ? '<p class="muted">' + esc(extra) + '</p>' : '') + '</div>';
      }).join('');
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
      '<p>' + esc('Last backup: ' + (p.lastExport ? u.date(p.lastExport, 'long') : 'never') + '.') + '</p>' +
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
    if (d.value === 'before') { profile().placeAt({ stage: 'before' }); VCA.go(stepHref(4)); }
    else if (d.value === 'finished') { profile().placeAt({ stage: 'finished' }); VCA.go(stepHref(4)); }
    else VCA.go(stepHref(2));
  });

  act('setup-chapter', function (el, ev, d) {
    var n = +d.value;
    if (!(n >= 1 && n <= 5)) return;
    profile().placeAt({ chapter: n });
    var hasCuts = store().cutoffs().some(function (m) { return m.chapter === n; });
    VCA.go(hasCuts || d.unsure ? stepHref(3, { ch: n }) : stepHref(4));
  });

  act('setup-cutoff', function (el, ev, d) {
    if (!d.mission) return;
    profile().placeAt({ mission: d.mission });
    rerender();
  });

  act('step-yes', function (el, ev, d) {
    if (!d.mission) return;
    profile().placeAt({ mission: d.mission });
    rerender();
  });

  act('undo-move', function () {
    if (profile().undoAdvance()) VCA.toast('Moved back');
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
    var v = el.value;
    if (v === 'before' || v === 'finished') profile().placeAt({ stage: v });
    else if (+v >= 1 && +v <= 5) profile().placeAt({ chapter: +v });
    else return;
    VCA.toast('Position changed', { undo: function () { profile().undoAdvance(); rerender(); } });
    rerender();
  });

  act('me-mission', function (el) {
    var p = profile().get();
    if (el.value) profile().placeAt({ mission: el.value });
    else profile().placeAt({ chapter: p.chapter });
    VCA.toast('Position changed', { undo: function () { profile().undoAdvance(); rerender(); } });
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
    var text = profile().exportText();
    VCA.sheet.open({
      title: 'Your backup',
      html: '<div class="stack"><p>' + esc('Copy this text somewhere safe, such as a note or an email to yourself. Paste it into “Restore from text” to get everything back.') + '</p>' +
        '<label class="stack"><span class="sr-only">Backup text</span><textarea readonly rows="5" spellcheck="false">' + esc(text) + '</textarea></label>' +
        '<div class="cluster">' + u.btn('Copy', { act: 'copy', data: { text: text }, kind: 'primary', icon: 'save' }) +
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
