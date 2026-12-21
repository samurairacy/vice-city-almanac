/* Vice City Almanac · views-know.js
 *
 * The pages about the knowledge itself: guides (#/guides), the community
 * layer (#/pulse), open questions (#/disputes), what each research run did
 * (#/changes), game updates (#/patches), every source (#/sources) and the
 * about pages (#/about, #/about/<page>).
 *
 * Rules kept here (blueprint/03-frontend-contract.md):
 *  - Every piece of data reaches HTML through VCA.ui.esc or a ui component.
 *  - Nothing is filtered by spoiler, horizon or status outside VCA.vis, and
 *    every veil line vis.split produces is rendered. Choosing which claims
 *    belong on a shelf (by kind, status or dispute) is a query, not a
 *    visibility decision; what the reader may see of that shelf is vis.split.
 *  - Withheld content is never in the page: a veil is a count and a reason.
 *  - Entity names only through ui.entityChip / ui.entityCard / vis.name.
 *  - Addresses through VCA.href.
 */
(function () {
  'use strict';

  var VCA = (window.VCA = window.VCA || {});

  function ui() { return VCA.ui; }
  // A name from the address looked up in a table of this file: its own
  // entries only, so "constructor" or "__proto__" is an unknown name, not
  // a property every object has.
  function ownOf(table, name) { return Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined; }
  function store() { return VCA.store; }
  function vis() { return VCA.vis; }
  function esc(s) { return VCA.ui.esc(s); }
  function href(kind, key, query) { return VCA.href(kind, key, query); }
  function page(path, query) { return VCA.href('page', path, query); }

  // VCA.route and VCA.act are defined in store.js, which loads first.
  function route(pattern, handler) { VCA.route(pattern, handler); }
  function act(name, fn) { VCA.act(name, fn); }

  /* ================================================================
     Small helpers
     ================================================================ */

  function num(n) { return typeof n === 'number' ? n.toLocaleString('en-US') : String(n); }

  // "none yet" for zero, never "0".
  function count(n, one, many) {
    if (!n) return 'none yet';
    return num(n) + ' ' + (n === 1 ? one : (many || one + 's'));
  }

  function plural(n, one, many) { return num(n) + ' ' + (n === 1 ? one : (many || one + 's')); }

  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

  function label(table, code) { return store().label(table, code); }

  function lookupRow(table, code) {
    var rows = store().lookup(table);
    return rows && rows.byCode ? rows.byCode.get(String(code)) || null : null;
  }

  function intParam(v, dflt, min, max) {
    var n = parseInt(v, 10);
    if (!(n >= min)) return dflt;
    return Math.min(n, max);
  }

  // Contract P3: a page of four or more sections gets the "On this page" row
  // under its head, unless the page brings its own way to jump (a guide's
  // contents, a row placed under the page's tabs).
  function wrap(head, body) {
    var row = /data-act="[a-z-]*jump[a-z-]*"/.test(body) ? '' : ui().jumpRow(body);
    return '<div class="page">' + head + row + '<div class="stack">' + body + '</div></div>';
  }

  function section(inner) { return '<section class="stack">' + inner + '</section>'; }

  function para(text, cls) { return '<p' + (cls ? ' class="' + cls + '"' : '') + '>' + esc(text) + '</p>'; }

  var BROWSE = { label: 'Browse', href: '#/browse' };

  function notFound(title, kicker, message, crumbs, back) {
    return {
      title: title,
      html: wrap(ui().pageHead(title, { kicker: kicker, crumbs: crumbs }),
        ui().empty('none', message, back ? { action: back } : undefined))
    };
  }

  // Dispute keys arrive with or without their 'dispute.' prefix: VCA.href
  // strips it, ui.href keeps it. Accept both.
  function disputeKey(param) {
    var k = String(param || '');
    return k.indexOf('dispute.') === 0 ? k : 'dispute.' + k;
  }

  // Disputed claims of one dispute are one item on a list.
  function itemCount(claims) {
    var seen = {}, n = 0;
    claims.forEach(function (c) {
      var k = c.status === 'disputed' && c.dispute ? c.dispute : c.key;
      if (!seen[k]) { seen[k] = true; n++; }
    });
    return n;
  }

  // Does any supporting source of this claim come from tier `t`?
  function supportTiers(c) {
    var s = store(), tiers = {};
    c.sources.forEach(function (l) {
      if (l.stance !== 'supports') return;
      var src = s.source(l.source);
      if (src) tiers[src.tier] = true;
    });
    return tiers;
  }

  // "Community" in the store means the best support is tier 3 or weaker;
  // for the community layer the claim must actually rest on a tier 3 voice.
  function isCommunity(c) { return !!c.community && !!supportTiers(c)[3]; }

  // The busiest community thread behind a claim, and how it reached us.
  function heatLine(c) {
    if (!c.heat) return '';
    var s = store(), relayed = false;
    c.sources.forEach(function (l) {
      var src = s.source(l.source);
      if (src && src.score === c.heat && (l.access || src.access) === 'relay') relayed = true;
    });
    return '<p class="muted">About ' + esc(num(c.heat)) + ' upvotes on its busiest thread' +
      (relayed ? ', as relayed' : '') + '. Approximate.</p>';
  }

  /* A paged list of claim cards.
   *  opts: { scope, limit, step, param, moreHref, moreLabel, heat, compact, empty }
   * vis.split decides what is shown; the veil counts the rest. Disputed claims
   * of one dispute render once (the card becomes the dispute block). */
  function cards(list, opts) {
    var u = ui();
    var scope = opts.scope;
    var split = vis().split(list, { scope: scope });
    var seen = {}, shown = [];
    split.shown.forEach(function (c) {
      if (c.status === 'disputed' && c.dispute) {
        if (seen[c.dispute]) return;
        seen[c.dispute] = true;
      }
      shown.push(c);
    });
    if (!shown.length && !split.held.total) return u.empty('none', opts.empty || 'Nothing here yet.');
    var limit = opts.limit || 30, step = opts.step || 30;
    var html = shown.slice(0, limit).map(function (c) {
      return '<div>' + u.claimCard(c, { scope: scope, compact: !!opts.compact, brief: !!opts.brief }) + (opts.heat ? heatLine(c) : '') + '</div>';
    }).join('');
    var rest = shown.length - Math.min(limit, shown.length);
    if (rest > 0) {
      if (opts.moreHref) {
        html += '<p>' + u.btn(opts.moreLabel || 'See all ' + num(shown.length), { href: opts.moreHref, kind: 'ghost', icon: 'chev' }) + '</p>';
      } else {
        html += '<div class="cluster">' +
          u.btn('Show ' + Math.min(step, rest) + ' more', { act: 'know-more', data: { param: opts.param || 'n', n: limit + step } }) +
          '<span class="muted">' + esc(plural(rest, 'more', 'more')) + ' not shown yet</span></div>';
      }
    }
    return '<div class="stack">' + html + u.veil(split.held, scope) + '</div>';
  }

  act('know-more', function (el, ev, d) {
    var patch = {};
    patch[d.param || 'n'] = d.n || null;
    VCA.setQuery(patch);
  });

  // "Sort by" as a select (Sources): the choice goes into the address.
  act('know-order', function (el) {
    VCA.setQuery({ sort: el.value || null, n: null });
  });

  // Disputes in a list: the questions alone, or each with both positions.
  act('know-view', function (el, ev, d) {
    VCA.setQuery({ view: d.value === 'full' ? 'full' : null });
  });
  function disputeView(query) {
    var brief = query.view !== 'full';
    return { brief: brief, html: ui().choice ? ui().choice([{ value: 'brief', label: 'Questions' }, { value: 'full', label: 'With both positions' }],
      { act: 'know-view', value: brief ? 'brief' : 'full', label: 'Show' }) : '' };
  }

  act('know-sort', function (el, ev, d) {
    VCA.setQuery({ sort: d.value === 'heat' ? null : d.value, n: null });
  });

  // In-page contents: hash routing owns the fragment, so jump by script.
  act('know-jump', function (el, ev, d) {
    var t = d.target ? document.getElementById(d.target) : null;
    if (!t) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    t.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
    t.focus({ preventScroll: true });
  });

  // Guides and checklists are graded through VCA.ui.visGuide / splitGuides:
  // the limit at their last chapter, the horizon at their first (round six).

  /* ================================================================
     Guides
     ================================================================ */

  var STAGES = [
    { key: 'before', title: 'Before you start', lede: 'Spoiler-light reading for the first hours.' },
    { key: 'chapter', title: 'By chapter', lede: 'Tied to a stretch of the story.' },
    { key: 'any', title: 'Any time', lede: 'Systems, settings and habits that matter throughout.' }
  ];

  function guideStage(g) {
    if (g.audiences.indexOf('beginner') >= 0 && !(g.chapterFrom > 1)) return 'before';
    if (g.chapterFrom || g.chapterTo) return 'chapter';
    return 'any';
  }

  function guideMeta(g) {
    var u = ui(), parts = [];
    if (g.audiences.length) parts.push('<span>' + esc(g.audiences.map(function (a) { return label('audience', a); }).join(' · ')) + '</span>');
    if (g.chapterFrom || g.chapterTo) parts.push(u.chapterTag(g.chapterFrom, g.chapterTo));
    if (g.spoiler) parts.push(u.spoilerTag(g.spoiler));
    if (g.updatedOn) parts.push('<span class="muted">Updated ' + esc(u.date(g.updatedOn, 'long')) + '</span>');
    return parts.length ? '<p class="cluster">' + parts.join('') + '</p>' : '';
  }

  function guideRow(g) {
    var u = ui();
    if (u.guideRow) return u.guideRow(g);
    return '<div class="stack">' + u.sectionHead(g.title, { level: 3, href: href('guide', g.key), linkLabel: 'Read' }) +
      (g.summary ? para(g.summary) : '') + guideMeta(g) + '</div>';
  }

  function guidesIndex(query) {
    var u = ui();
    var head = u.pageHead('Guides', {
      kicker: 'Assembled from notes', crumbs: [BROWSE],
      lede: 'Short guides built from the Almanac’s own notes, so every step keeps its status and sources.'
    });
    var all = store().guides();
    if (!all.length) {
      return {
        title: 'Guides',
        html: wrap(head, u.empty('gap', 'No guides yet. The first ones are being written from the notes. Until then, Browse and Track cover the same ground one note at a time.',
          { action: { label: 'Browse the notes', href: '#/browse' } }))
      };
    }
    var body = '';
    STAGES.forEach(function (st) {
      var list = all.filter(function (g) { return guideStage(g) === st.key; });
      if (!list.length) return;
      if (st.key === 'chapter') {
        list = list.slice().sort(function (a, b) { return (a.chapterFrom || 9) - (b.chapterFrom || 9) || a.title.localeCompare(b.title); });
      }
      var scope = 'guides:' + st.key;
      var split = VCA.ui.splitGuides(list, { scope: scope });
      var rows = split.shown.map(function (p) { return guideRow(p); }).join('');
      body += section(u.sectionHead(st.title, { count: list.length }) + para(st.lede, 'muted') + rows + u.veil(split.held, scope));
    });
    return { title: 'Guides', html: wrap(head, body) };
  }

  // A dispute is shown once per guide: its block already lists every side,
  // so a second claim from the same dispute adds a repeated heading, not news
  // (walkthrough P5.7). `seen` lives for one rendering of one guide.
  function guideBlock(b, seen) {
    var u = ui();
    seen = seen || {};
    switch (b.kind) {
      case 'prose': return u.prose(b.prose);
      case 'claim': {
        var c = b.claim ? store().claim(b.claim) : null;
        if (c && c.status === 'disputed' && c.dispute && vis().claim(c).open) {
          if (seen[c.dispute]) {
            return (b.prose ? u.prose(b.prose) : '') + '<p class="muted">' + esc('Sources disagree here; every side is shown earlier in this guide. ') +
              '<a href="' + esc(href('dispute', c.dispute)) + '">' + esc('See both sides') + '</a></p>';
          }
          seen[c.dispute] = true;
        }
        return (b.prose ? u.prose(b.prose) : '') + u.claimCard(b.claim, { showEntities: true });
      }
      case 'entity': {
        var e = b.entity ? store().entity(b.entity) : null;
        return (b.prose ? u.prose(b.prose) : '') + (e ? u.entityCard(e) : '');
      }
      case 'checklist': {
        var cl = b.checklist ? store().checklist(b.checklist) : null;
        if (!cl) return b.prose ? u.prose(b.prose) : '';
        var scope = 'checklist:' + cl.key;
        var split = VCA.ui.splitGuides([cl], { scope: scope });
        if (!split.shown.length) return u.veil(split.held, scope);
        if (u.checklistRow) return (b.prose ? u.prose(b.prose) : '') + u.checklistRow(cl);
        return '<div class="stack">' + (b.prose ? u.prose(b.prose) : '') +
          u.sectionHead(cl.title, { level: 3, kicker: 'Checklist', href: href('checklist', cl.key), linkLabel: 'Open the checklist' }) +
          (cl.summary ? para(cl.summary, 'muted') : '') + u.progress(VCA.track.progress(cl)) + '</div>';
      }
      default: return '';
    }
  }

  // A note in a guide that this reader may not see, and whose instruction may
  // not be shown either: all that is printed for it is a veil. Asked of the
  // rule without a scope, so the answer is the same before and after a peek.
  function heldNote(b) {
    var c = b.kind === 'claim' && b.claim ? store().claim(b.claim) : null;
    if (!c) return null;
    var v = vis().claim(c);
    return !v.open && !(v.action && c.action) ? c : null;
  }

  // A guide's section, block by block. Held notes that follow one another
  // stand as one veil, not one each (UX-079): its count and its reasons are
  // the rule's own answer for the run (vis.split), and nothing else about the
  // notes is printed. A block's own sentence is the guide's text, so it ends a
  // run. The scope that opens a run is made from its place in the guide (P10),
  // and it closes the same run again.
  function guideBlocks(g, s, i, seen) {
    var u = ui(), out = '', run = [], runs = 0;
    var flush = function () {
      if (!run.length) return;
      runs++;
      var scope = u.sid('guide', g.key + '#' + (i + 1) + '.' + runs);
      var split = vis().split(run, { scope: scope, noActions: true });
      if (split.held.total === run.length) {
        out += u.veil(split.held, scope);
      } else {
        // Peeked (or the rule let some through): each as its own card, a
        // dispute once as everywhere in a guide, and one line that closes
        // the run again whatever its cards turn out to be.
        out += run.map(function (c) {
          if (c.status === 'disputed' && c.dispute) {
            if (seen[c.dispute]) return '<p class="muted">' + esc('Sources disagree here; every side is shown earlier in this guide.') + '</p>';
            seen[c.dispute] = true;
          }
          return u.claimCard(c, { showEntities: true, scope: scope });
        }).join('') + u.peekedLine(run, scope, 'note');
      }
      run = [];
    };
    s.blocks.forEach(function (b) {
      var c = heldNote(b);
      if (!c) { flush(); out += guideBlock(b, seen); return; }
      if (b.prose) { flush(); out += u.prose(b.prose); }
      run.push(c);
    });
    flush();
    return out;
  }

  function guidePage(key) {
    var u = ui();
    var crumbs = [BROWSE, { label: 'Guides', href: '#/guides' }];
    var g = store().guide(key);
    if (!g || g.state !== 'published') {
      return notFound('Guide not found', 'Guide', 'There is no guide at this address. It may have been renamed.', crumbs, { label: 'All guides', href: '#/guides' });
    }
    var scope = 'guide:' + g.key;
    var v = VCA.ui.splitGuides([g], { scope: scope });
    if (!v.shown.length) {
      return {
        title: 'A guide held back',
        html: wrap(u.pageHead('A guide held back', { kicker: 'Guide', crumbs: crumbs }), u.veil(v.held, scope))
      };
    }
    var head = u.pageHead(g.title, { kicker: 'Guide', crumbs: crumbs, lede: g.summary || null, meta: guideMeta(g) });
    var body = '';
    if (g.sections.length > 3) {
      body += '<nav aria-label="Contents" class="stack">' + u.sectionHead('Contents', { level: 2 }) + '<ol>' +
        // A section's id is its place in the guide, not its key (contract P10).
        g.sections.map(function (s, i) {
          return '<li><a href="' + esc(href('guide', g.key)) + '" data-act="know-jump" data-target="' + esc('g-' + (i + 1)) + '">' + esc(s.heading || s.key) + '</a></li>';
        }).join('') + '</ol></nav>';
    }
    var seenDisputes = {};
    // The sentence about the reader's place is printed once on the page, in
    // its first veil, however many veils the guide's sections end up with.
    u.onePlaceSentence(function () {
      g.sections.forEach(function (s, i) {
        body += section(u.sectionHead(s.heading || '', { id: 'g-' + (i + 1) }) + guideBlocks(g, s, i, seenDisputes));
      });
    });
    if (!g.sections.length) body += u.empty('gap', 'This guide has no sections yet.');
    return { title: g.title, html: wrap(head, body) };
  }

  route('/guides/:key?', function (params, query) {
    return params.key ? guidePage(params.key) : guidesIndex(query);
  });

  /* ================================================================
     Pulse: the community layer
     ================================================================ */

  var DISCOVERY_KINDS = ['hidden-feature', 'tip', 'easter-egg', 'mechanic', 'strategy'];
  var STATUS_ORDER = { confirmed: 1, reported: 2, disputed: 3, anecdotal: 4, patched: 5, debunked: 6, lead: 7 };

  function isSplitSentiment(c) {
    return c.kind === 'sentiment' && c.status !== 'disputed' && (c.contradictCount > 0 || c.tags.indexOf('debate') >= 0);
  }

  // Heat and impact, each scaled to 0..1, weighted equally.
  function blendSort(list) {
    var max = 0;
    list.forEach(function (c) { if (c.heat > max) max = c.heat; });
    var lmax = Math.log(1 + max) || 1;
    function score(c) { return 0.5 * (c.impact || 1) / 3 + 0.5 * Math.log(1 + (c.heat || 0)) / lmax; }
    return list.slice().sort(function (a, b) {
      return score(b) - score(a) || (b.firstSeen || '').localeCompare(a.firstSeen || '') || a.key.localeCompare(b.key);
    });
  }

  function newestSort(list) {
    return list.slice().sort(function (a, b) {
      return (b.firstSeen || '').localeCompare(a.firstSeen || '') || (b.heat - a.heat) || a.key.localeCompare(b.key);
    });
  }

  function heatSort(list) {
    return list.slice().sort(function (a, b) {
      return (b.heat - a.heat) || (b.impact - a.impact) || (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) || a.key.localeCompare(b.key);
    });
  }

  // Disputes travel as a group: their sort key is their hottest claim.
  function debateSort(list) {
    var disputeHeat = {};
    list.forEach(function (c) {
      if (c.dispute) disputeHeat[c.dispute] = Math.max(disputeHeat[c.dispute] || 0, c.heat || 0);
    });
    function h(c) { return c.dispute && c.status === 'disputed' ? disputeHeat[c.dispute] : c.heat; }
    return list.slice().sort(function (a, b) {
      return (h(b) - h(a)) || (b.impact - a.impact) || (a.dispute || a.key).localeCompare(b.dispute || b.key);
    });
  }

  var SHELVES = {
    discoveries: {
      title: 'Discoveries',
      lede: 'Hidden features, tips, easter eggs and mechanics that players found and shared first.',
      empty: 'No community discoveries recorded yet.',
      pick: function () {
        return store().claims().filter(function (c) {
          return DISCOVERY_KINDS.indexOf(c.kind) >= 0 && isCommunity(c) &&
            c.status !== 'disputed' && c.status !== 'patched' && c.status !== 'debunked';
        });
      },
      sort: blendSort, heat: true
    },
    debates: {
      title: 'Debates',
      lede: 'Open questions where sources disagree, and opinions that split the community.',
      empty: 'No open debates recorded yet.',
      pick: function () {
        var open = {};
        store().disputes().forEach(function (d) { if (!d.resolvedOn) open[d.key] = true; });
        return store().claims().filter(function (c) {
          return (c.status === 'disputed' && c.dispute && open[c.dispute]) || isSplitSentiment(c);
        });
      },
      sort: debateSort, heat: true
    },
    myths: {
      title: 'Myths',
      lede: 'Things people still repeat that were checked and found false, or that an update has since changed.',
      empty: 'No myths or patched notes recorded yet.',
      pick: function () { return store().claims({ status: ['debunked', 'patched'] }); },
      sort: function (list) {
        return list.slice().sort(function (a, b) {
          return (a.status === 'debunked' ? 0 : 1) - (b.status === 'debunked' ? 0 : 1) || (b.heat - a.heat) ||
            (b.impact - a.impact) || (b.lastChecked || '').localeCompare(a.lastChecked || '') || a.key.localeCompare(b.key);
        });
      },
      heat: true
    },
    mood: {
      title: 'Mood',
      lede: 'What players think of the game, and what they recommend to each other.',
      empty: 'No community opinion recorded yet.',
      pick: function () {
        return store().claims().filter(function (c) {
          if (c.kind === 'sentiment') return c.status !== 'disputed' && !isSplitSentiment(c);
          return c.kind === 'recommendation' && isCommunity(c) && c.status !== 'disputed';
        });
      },
      sort: heatSort, heat: true
    }
  };
  var SHELF_ORDER = ['discoveries', 'debates', 'myths', 'mood'];

  // Found by the community, since backed by Rockstar or an outlet: a tier 3
  // voice supports it, a tier 1 or 2 voice too, and the outlet did not come
  // first (when both are dated).
  function confirmedSince() {
    var s = store();
    return s.claims({ status: ['confirmed', 'reported'] }).filter(function (c) {
      var t3 = null, t12 = null, has3 = false, has12 = false;
      c.sources.forEach(function (l) {
        if (l.stance !== 'supports') return;
        var src = s.source(l.source);
        if (!src) return;
        if (src.tier === 3) { has3 = true; if (src.published && (!t3 || src.published < t3)) t3 = src.published; }
        if (src.tier <= 2) { has12 = true; if (src.published && (!t12 || src.published < t12)) t12 = src.published; }
      });
      return has3 && has12 && !(t3 && t12 && t12 < t3);
    }).sort(function (a, b) {
      return (b.impact - a.impact) || (b.heat - a.heat) || (b.firstSeen || '').localeCompare(a.firstSeen || '') || a.key.localeCompare(b.key);
    });
  }

  function relayExplainer() {
    return ui().note('method',
      '<b>Where this comes from.</b> Most of these notes started with players. Reddit threads reach the Almanac through another AI model that can read Reddit and reports each thread with its address; we cannot open them ourselves. ' +
      'Those notes are marked <b>relayed</b> and stay at <b>anecdotal</b> at most until a source we read ourselves backs them. Upvote counts are as relayed and approximate. ' +
      '<a href="' + esc(page('about/method')) + '">How sourcing works</a>');
  }

  function shelfTabs(active, counts) {
    var items = [{ key: 'front', label: 'Front', href: page('pulse') }];
    SHELF_ORDER.forEach(function (k) {
      items.push({ key: k, label: SHELVES[k].title, href: page('pulse/' + k), count: counts[k] });
    });
    return ui().tabs(items, active);
  }

  function shelfCounts() {
    var counts = {};
    SHELF_ORDER.forEach(function (k) { counts[k] = itemCount(SHELVES[k].pick()); });
    return counts;
  }

  function pulseFront(query) {
    var u = ui();
    var counts = shelfCounts();
    var head = u.pageHead('Pulse', {
      kicker: 'The community layer', crumbs: [BROWSE],
      lede: 'What players have found, what they disagree about, and what turned out not to be true, each with where it came from and how far it has been checked.'
    });
    var body = relayExplainer() + shelfTabs('front', counts);
    SHELF_ORDER.forEach(function (k) {
      var sh = SHELVES[k];
      var list = sh.sort(sh.pick());
      body += section(u.sectionHead(sh.title, { count: counts[k] || null, href: page('pulse/' + k), linkLabel: 'Whole shelf' }) +
        para(sh.lede, 'muted') +
        cards(list, { scope: 'pulse:' + k, limit: k === 'debates' ? 2 : 3, heat: sh.heat, compact: true, empty: sh.empty,
          moreHref: page('pulse/' + k), moreLabel: 'See the whole shelf' }));
    });
    var since = confirmedSince();
    body += section(u.sectionHead('Confirmed since', { kicker: 'From the community up', count: since.length || null }) +
      para('Things players reported first that Rockstar or an established outlet has since backed.', 'muted') +
      cards(since, { scope: 'pulse:since', limit: intParam(query.cs, 4, 1, 2000), step: 10, param: 'cs', compact: true,
        empty: 'No community find has been backed by an outlet yet.' }));
    return { title: 'Pulse', html: wrap(head, body) };
  }

  function pulseShelf(key, query) {
    var u = ui();
    var sh = ownOf(SHELVES, key);
    var crumbs = [BROWSE, { label: 'Pulse', href: page('pulse') }];
    if (!sh) return notFound('No such shelf', 'Pulse', 'Pulse has four shelves: discoveries, debates, myths and mood.', crumbs, { label: 'Back to Pulse', href: page('pulse') });
    var counts = shelfCounts();
    var list = sh.pick();
    // The front of Pulse carries the note on where this comes from in full;
    // a shelf starts with its notes and keeps the same words one press away.
    var body = shelfTabs(key, counts) + (u.fold ? u.fold('Where these notes come from', relayExplainer()) : relayExplainer());
    var newest = query.sort === 'new';
    if (key === 'discoveries') {
      list = newest ? newestSort(list) : blendSort(list);
      var opts = [{ value: 'heat', label: 'Discussion and impact' }, { value: 'new', label: 'Newest first' }];
      body += (u.choice ? u.choice(opts, { act: 'know-sort', value: newest ? 'new' : 'heat', label: 'Order' })
        : '<div class="cluster" role="group" aria-label="Order">' + opts.map(function (o) {
          return u.btn(o.label, { act: 'know-sort', data: { value: o.value }, pressed: (o.value === 'new') === newest, kind: 'ghost' });
        }).join('') + '</div>') +
        para(newest ? 'Ordered by when a source first reported each find.'
                    : 'Ordered by a blend of how much each find has been discussed (the upvotes on its busiest thread, as relayed and approximate) and how much it changes how you play.', 'muted');
    } else {
      // Every shelf can be read newest first; its own order is the default.
      list = newest ? newestSort(list) : sh.sort(list);
      if (itemCount(list) > 10 && u.choice) {
        body += u.choice([{ value: 'heat', label: 'Shelf order' }, { value: 'new', label: 'Newest first' }],
          { act: 'know-sort', value: newest ? 'new' : 'heat', label: 'Order' }) +
          (newest ? para('Ordered by when a source first reported each one.', 'muted') : '');
      }
    }
    var dview = key === 'debates' ? disputeView(query) : null;
    if (dview) body += dview.html;
    body += cards(list, { scope: 'pulse:' + key, limit: intParam(query.n, 30, 1, 5000), step: 30, heat: sh.heat, empty: sh.empty, brief: !!(dview && dview.brief) });
    return { title: sh.title + ' · Pulse', html: wrap(u.pageHead(sh.title, { kicker: 'Pulse', crumbs: crumbs, lede: sh.lede }), body) };
  }

  route('/pulse/:shelf?', function (params, query) {
    return params.shelf ? pulseShelf(params.shelf, query) : pulseFront(query);
  });

  /* ================================================================
     Disputes
     ================================================================ */

  function sortPositions(d) {
    var s = store();
    return d.claims.map(function (k) { return s.claim(k); }).filter(Boolean)
      .sort(function (a, b) { return (a.firstSeen || '9').localeCompare(b.firstSeen || '9') || a.key.localeCompare(b.key); });
  }

  // A neutral line when nobody has written the question down: what the
  // positions are about, else the dispute's own key in words.
  function fallbackQuestion(d, claims, scope) {
    var s = store();
    var o = scope ? { scope: scope } : undefined;
    var common = claims.length ? claims.reduce(function (acc, c) {
      return acc.filter(function (k) { return c.entities.indexOf(k) >= 0; });
    }, claims[0].entities.slice()) : [];
    for (var i = 0; i < common.length; i++) {
      var e = s.entity(common[i]);
      if (e && !e.isStub && vis().entity(e, o).open) return 'Sources disagree about ' + vis().name(e, o);
    }
    var words = d.key.replace(/^dispute\./, '').replace(/-/g, ' ');
    return 'Sources disagree: ' + words;
  }

  function sideCounts(claims) {
    if (claims.length > 8) return '';   // a long list says nothing a reader can use; the positions above show their sides
    return '<p class="muted">' + esc(claims.map(function (c, i) {
      return 'Position ' + (i < 26 ? String.fromCharCode(65 + i) : String(i + 1)) + ': ' + plural(c.supportCount, 'source') + ' for' +
        (c.contradictCount ? ', ' + num(c.contradictCount) + ' against' : '');
    }).join(' · ')) + '</p>';
  }

  // The open research queue: open disputes ranked by what rides on them
  // (the highest impact among their claims, then how many sources are
  // involved), each with what would settle it.
  function testFirst(open) {
    var u = ui();
    var scope = 'disputes:queue';
    var held = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] };
    var ranked = open.map(function (d) {
      var claims = sortPositions(d);
      var impact = 0, seen = {};
      claims.forEach(function (c) {
        impact = Math.max(impact, c.impact || 1);
        (c.sources || []).forEach(function (s) { if (s.stance !== 'mentions') seen[s.source] = true; });
      });
      return { d: d, claims: claims, impact: impact, srcs: Object.keys(seen).length };
    }).sort(function (a, b) { return b.impact - a.impact || b.srcs - a.srcs || a.d.key.localeCompare(b.d.key); });
    var rows = [];
    ranked.forEach(function (x) {
      if (rows.length >= 8) return;
      var sp = vis().split(x.claims, { scope: scope, ignoreFloor: true });
      if (sp.held.total) {
        held.total++;
        held[sp.held.spoiler ? 'spoiler' : sp.held.horizon ? 'horizon' : 'floor']++;
        held.items.push(x.d);
        return;
      }
      // A list, not a table: the settle line is long and squeezes the
      // short columns to a letter wide.
      rows.push('<li class="stack">' +
        '<a href="' + esc(href('dispute', x.d.key)) + '"><b>' + esc(x.d.question || fallbackQuestion(x.d, x.claims, scope)) + '</b></a>' +
        '<span class="muted">What rides on it: ' + esc(label('impact_level', x.impact)) + ' · ' + esc(plural(x.srcs, 'source')) + ' involved</span>' +
        (x.d.settleBy ? '<span>What would settle it: ' + esc(x.d.settleBy) + '</span>' : '<span class="muted">What would settle it is not written down yet.</span>') +
        '</li>');
    });
    return section(u.sectionHead('What we would test first', { kicker: 'Open research queue', count: rows.length || null }) +
      para('The open questions where the most rides on the answer. If you can test one of these in your own game, a careful first-hand report is how it gets settled.', 'muted') +
      (rows.length ? '<ol class="stack">' + rows.join('') + '</ol>' : '') + u.veil(held, scope) +
      '<p><a href="' + esc(page('about/corrections')) + '">How to report a test</a></p>');
  }

  // The disputes of ds this reader may see, each with its question filled
  // in, and a veil count for the rest. A dispute is as spoilery as its most
  // spoilery claim. The front page reads this too (D-091).
  function shownDisputes(ds, scope) {
    var held = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] };
    var shown = [];
    ds.forEach(function (d) {
      var claims = sortPositions(d);
      var sp = vis().split(claims, { scope: scope, ignoreFloor: true });
      if (sp.held.total) {
        held.total++;
        var r = sp.held.spoiler ? 'spoiler' : sp.held.horizon ? 'horizon' : 'floor';
        held[r]++;
        held.items.push(d);
        return;
      }
      shown.push({ d: Object.assign({}, d, { question: d.question || fallbackQuestion(d, claims, scope) }), claims: claims });
    });
    return { shown: shown, held: held };
  }
  VCA.views = VCA.views || {};
  VCA.views.shownDisputes = shownDisputes;

  function disputesIndex(query) {
    var u = ui();
    var all = store().disputes();
    // A dispute's topic is the topic of its notes (the first one's). The
    // Topic chips narrow both lists; their counts are of every dispute, held
    // ones included, as the veil's are.
    var topicOf = function (d) { var c = (d.claims || []).map(function (k) { return store().claim(k); }).filter(Boolean)[0]; return c ? c.domain : null; };
    var topicN = {};
    all.forEach(function (d) { var t = topicOf(d); if (t) topicN[t] = (topicN[t] || 0) + 1; });
    var topic = query.topic && topicN[query.topic] ? String(query.topic) : null;
    var topicChips = Object.keys(topicN).length > 1 ? u.facets([{ group: 'topic', label: 'Topic', options: Object.keys(topicN)
      .sort(function (a, b) { return topicN[b] - topicN[a] || a.localeCompare(b); })
      .map(function (t) { return { value: t, label: label('domain', t), count: topicN[t] }; }) }], { topic: topic }) : '';
    var inTopic = function (d) { return !topic || topicOf(d) === topic; };
    var open = all.filter(function (d) { return !d.resolvedOn && inTopic(d); });
    var closed = all.filter(function (d) { return !!d.resolvedOn && inTopic(d); });
    var head = u.pageHead('Disputes', {
      kicker: 'Open questions', crumbs: [BROWSE],
      lede: 'Where credible sources disagree. Each question keeps both positions and who holds each. Nothing is averaged away.'
    });
    if (!all.length) return { title: 'Disputes', html: wrap(head, u.empty('none', 'No disputes recorded yet.')) };

    function list(ds, scope, limit, param) {
      var sd = shownDisputes(ds, scope), shown = sd.shown, held = sd.held;
      var html = shown.slice(0, limit).map(function (x) {
        return '<div>' + u.disputeBlock(x.d, { brief: view.brief }) + sideCounts(x.claims) + '</div>';
      }).join('');
      var rest = shown.length - Math.min(limit, shown.length);
      if (rest > 0) {
        html += '<div class="cluster">' + u.btn('Show ' + Math.min(15, rest) + ' more', { act: 'know-more', data: { param: param, n: limit + 15 } }) +
          '<span class="muted">' + esc(plural(rest, 'more', 'more')) + ' not shown yet</span></div>';
      }
      return '<div class="stack">' + html + u.veil(held, scope) + '</div>';
    }

    var body = u.figures ? u.figures([
      { number: open.length || 'None', label: open.length === 1 ? 'open question' : 'open questions' },
      { number: closed.length || 'None', label: 'settled' }
    ]) : '';
    body += topicChips;
    var view = disputeView(query);
    if (open.length && !topic) body += testFirst(open);
    body += view.html;
    body += section(u.sectionHead('Open', { count: open.length || null }) +
      (open.length ? list(open, 'disputes', intParam(query.n, 15, 1, 1000), 'n')
        : u.empty('none', topic ? 'No open dispute on ' + label('domain', topic) + '.' : 'No open disputes. Every recorded disagreement has been settled.')));
    if (closed.length) {
      body += section(u.sectionHead('Settled', { count: closed.length }) + list(closed, 'disputes:settled', intParam(query.s, 10, 1, 1000), 's'));
    }
    body += u.note('info', 'Played through one of these yourself? A first-hand report is how most of them get settled. <a href="' +
      esc(page('about/corrections')) + '">How to report</a>');
    return { title: 'Disputes', html: wrap(head, body) };
  }

  function disputePage(param) {
    var u = ui();
    var crumbs = [BROWSE, { label: 'Disputes', href: page('disputes') }];
    var d = store().dispute(disputeKey(param));
    if (!d) return notFound('Dispute not found', 'Dispute', 'There is no dispute at this address. It may have been renamed or settled under another name.', crumbs, { label: 'All disputes', href: page('disputes') });
    var claims = sortPositions(d);
    var scope = 'dispute:' + d.key;   // the scope ui.disputeBlock uses, so one Peek opens both
    var sp = vis().split(claims, { scope: scope, ignoreFloor: true });
    var anyHeld = sp.held.total > 0;
    var question = anyHeld ? 'An open question held back' : (d.question || fallbackQuestion(d, claims, scope));
    var resolved = !!d.resolvedOn;
    var head = u.pageHead(question, {
      kicker: resolved ? 'Settled question' : 'Open question', crumbs: crumbs,
      meta: d.openedOn ? '<span class="muted">Open since ' + esc(u.date(d.openedOn, 'long')) + '</span>' : null
    });
    var body = u.disputeBlock(Object.assign({}, d, { question: 'What each side says' }), { full: true });
    body += sideCounts(claims);
    if (!resolved && !d.settleBy) {
      body += u.note('info', '<b>What would settle it.</b> Nobody has written that down for this question yet. As a rule, a statement from Rockstar, or a careful first-hand test on the current game version, would settle most of these.');
    }
    var cards = claims.map(function (c) { return u.claimCard(c, { noDispute: true, scope: scope, showEntities: true }); }).join('');
    body += section(u.sectionHead('Each note in full', { kicker: 'Evidence', count: claims.length }) +
      (claims.length > 8 ? '<details class="fold"><summary>Show all ' + esc(String(claims.length)) + ' notes</summary>' + cards + '</details>' : cards));
    body += u.note('info', '<b>Seen this first-hand?</b> Tell us what happened in your game, on which platform and version. ' +
      '<a href="' + esc(page('about/corrections', { d: d.key })) + '">Report what you saw</a>');
    return { title: vis().title(question, 70), html: wrap(head, body) };
  }

  route('/disputes/:key?', function (params, query) {
    return params.key ? disputePage(params.key) : disputesIndex(query);
  });

  /* ================================================================
     Changes: what each research run did
     ================================================================ */

  // A run's heading is its date. What it looked at (its own domains, by
  // their labels) is one line under it, so the heading stays short at 320;
  // the tab title carries both, so the runs of one busy day do not all read
  // alike in a tab. Past three subjects the rest are counted.
  var RUN_SUBJECTS = 3;
  function runDate(run) { return 'Research run of ' + ui().date(run.endedOn || run.startedOn, 'long'); }
  function runSubjects(run) {
    var ds = (run.domains || []).filter(function (d, i, a) { return d && a.indexOf(d) === i; }).map(function (d) { return label('domain', d); });
    if (!ds.length) return '';
    var shown = ds.slice(0, RUN_SUBJECTS), rest = ds.length - shown.length;
    return rest ? shown.join(', ') + ' and ' + plural(rest, 'more subject') : shown.length > 1 ? shown.slice(0, -1).join(', ') + ' and ' + shown[shown.length - 1] : shown[0];
  }
  function runTitle(run) { var l = runSubjects(run); return runDate(run) + (l ? ': ' + l : ''); }
  function runSubjectsLine(run) { var l = runSubjects(run); return l ? '<p class="muted run-subjects">' + esc('Subjects: ' + l) + '</p>' : ''; }

  function initialChecks(run) {
    var n = 0;
    store().claims().forEach(function (c) {
      c.checks.forEach(function (k) { if (k.run === run.key && k.outcome === 'initial') n++; });
    });
    return n;
  }

  function runSummary(run) {
    var u = ui();
    var rechecked = Math.max(0, run.stats.checked - initialChecks(run));
    var when = run.startedOn && run.endedOn && run.startedOn !== run.endedOn
      ? u.date(run.startedOn, 'long') + ' to ' + u.date(run.endedOn, 'long') : u.date(run.endedOn || run.startedOn, 'long');
    var line = [when, label('run_kind', run.kind), run.model ? 'run by ' + run.model : 'an editorial pass by hand'].join(' · ');
    var html = para(line, 'muted');
    if (run.note) html += para(run.note);
    var figs = [
      { number: run.stats.added || 'None', label: run.stats.added === 1 ? 'note added' : 'notes added' },
      { number: rechecked || 'None', label: 're-checked' },
      { number: run.stats.changed || 'None', label: 'changed' }
    ];
    html += u.figures ? u.figures(figs) : '<div class="cluster">' + figs.map(function (f) { return u.figure(f.number, f.label); }).join('') + '</div>';
    if (run.domains.length) {
      html += '<p class="cluster"><span class="muted">Domains</span>' + run.domains.map(function (dm) {
        return '<a href="' + esc(href('topic', dm)) + '">' + esc(label('domain', dm)) + '</a>';
      }).join('') + '</p>';
    }
    return html;
  }

  var CHANGES_PAGE = 25;
  function changeTable(run, query) {
    var u = ui();
    var s = store();
    var scope = 'run:' + run.key;
    var claims = run.changes.map(function (ch) { return s.claim(ch.claim); }).filter(Boolean);
    var split = vis().split(claims, { scope: scope });
    var open = {};
    split.shown.forEach(function (c) { open[c.key] = true; });
    var rows = run.changes.filter(function (ch) { return open[ch.claim]; }).map(function (ch) {
      var c = s.claim(ch.claim);
      // split() also passes a held note whose action is safe. Such a note
      // shows only its action, and is not a link: its address could spell
      // what it holds back. The check's own remark stays out with it.
      var v = vis().claim(c, { scope: scope });
      var link = v.open ? '<a href="' + esc(href('claim', c.key)) + '">' + esc(c.text) + '</a>' : esc(c.action || '');
      return {
        note: ch.note && v.open ? '<span class="stack">' + link + '<span class="muted">' + esc(ch.note) + '</span></span>' : link,
        from: ch.from ? u.statusChip(ch.from) : '<span class="muted">New</span>',
        to: u.statusChip(ch.to),
        outcome: esc(label('check_outcome', ch.outcome))
      };
    });
    if (!rows.length && !split.held.total) return u.empty('none', 'This run changed no status.');
    // Contract L5: a run can change over a thousand notes. The table prints
    // its first CHANGES_PAGE rows and a control that asks for the rest; the
    // choice is in the address (?changes=all).
    var all = (query && query.changes === 'all') || rows.length <= CHANGES_PAGE + 5;
    return (rows.length ? u.table([
      { key: 'note', label: 'Note', html: true },
      { key: 'from', label: 'From', html: true },
      { key: 'to', label: 'To', html: true },
      { key: 'outcome', label: 'What the check found', html: true }
    ], all ? rows : rows.slice(0, CHANGES_PAGE)) : '') +
      (all ? '' : '<div class="cluster">' + u.btn('Show all ' + num(rows.length) + ' changes', { act: 'ref-more', data: { param: 'changes', value: 'all' }, kind: 'ghost', icon: 'chev' }) +
        '<span class="muted">' + esc('The first ' + CHANGES_PAGE + ' are shown.') + '</span></div>') +
      u.veil(split.held, scope);
  }

  function editionContents() {
    var u = ui(), s = store();
    var byStatus = {};
    s.claims().forEach(function (c) { byStatus[c.status] = (byStatus[c.status] || 0) + 1; });
    var statusRows = s.lookup('claim_status').map(function (r) {
      return { status: u.statusChip(r.code), n: byStatus[r.code] ? num(byStatus[r.code]) : 'none yet', rule: esc(r.note || '') };
    });
    var domainRows = s.domains().map(function (d) {
      return { domain: '<a href="' + esc(href('topic', d.code)) + '">' + esc(d.label) + '</a>', n: num(d.count) };
    });
    return section(u.sectionHead('What the first edition contains', { kicker: 'By status', count: s.meta.counts.claims }) +
        u.table([{ key: 'status', label: 'Status', html: true }, { key: 'n', label: 'Notes', num: true }, { key: 'rule', label: 'Needs', html: true }], statusRows)) +
      section(u.sectionHead('By research domain', { kicker: 'By domain', count: domainRows.length }) +
        u.table([{ key: 'domain', label: 'Domain', html: true }, { key: 'n', label: 'Notes', num: true }], domainRows));
  }

  function recheckExplainer() {
    var outcomes = store().lookup('check_outcome').filter(function (r) { return r.code !== 'initial'; })
      .map(function (r) { return r.label.toLowerCase(); });
    return section(ui().sectionHead('What a re-check run adds', { kicker: 'Next' }) +
      para('A re-check run starts with the open leads and the notes closest to the end of their shelf life. It reads their sources again, looks for new ones, and records one check per note with what it found: ' +
        outcomes.join(', ') + '.') +
      para('Every check is kept, so a note’s history shows what was believed when. Status moves (reported to confirmed, confirmed to patched) appear on this page as from and to, each linking to the note.'));
  }

  function staleness(c) {
    var f = VCA.fresh.of(c);
    var shelf = f.shelf || VCA.fresh.shelf(c.kind) || 90;
    var rank = (f.level === 'stale' ? 2 : f.level === 'ageing' ? 1 : 0) * 1000 + (f.sincePatch ? 500 : 0) + (f.days === null ? 999 : f.days / shelf * 100);
    return { f: f, rank: rank };
  }

  function stalestSection() {
    var u = ui();
    var ranked = store().claims().map(function (c) { return { c: c, s: staleness(c) }; })
      .sort(function (a, b) { return b.s.rank - a.s.rank || (b.c.impact - a.c.impact) || a.c.key.localeCompare(b.c.key); });
    var top = ranked.slice(0, 20);
    var anyStale = top.some(function (x) { return x.s.f.level !== 'fresh'; });
    return section(u.sectionHead(anyStale ? 'Most overdue for a re-check' : 'Due for a re-check soonest', { kicker: 'Stalest first', count: top.length }) +
      para(anyStale ? 'Notes past their shelf life, or not re-checked since the newest game update, most overdue first.'
                    : 'Nothing is past its shelf life yet. These are the notes that will go stale first: exploits, bugs and strategies keep for 10 days, tips and mechanics for 30, the rest for 90.', 'muted') +
      u.claimList(top.map(function (x) { return x.c; }), { scope: 'stale', sort: 'none', compact: true, empty: 'Nothing to re-check.' }));
  }

  var RUNS_PAGE = 20;
  function changesIndex(query) {
    var u = ui();
    query = query || {};
    var runs = store().runs();
    var head = u.pageHead('Changes', {
      kicker: 'Research runs', crumbs: [BROWSE],
      lede: 'What each research run added, re-checked and changed. The Almanac keeps its history: a changed note shows what it was before.'
    });
    if (!runs.length) return { title: 'Changes', html: wrap(head, u.empty('none', 'No research run is recorded yet.')) };
    var newest = runs[0];
    VCA.profile.markRunSeen(newest.key);
    var body = '';
    if (runs.length === 1 && !newest.changes.length) {
      body += u.note('info', '<b>This is the first edition.</b> Everything in the Almanac comes from one research run, finished on ' +
        esc(u.date(newest.endedOn, 'long')) + '. Nothing has been re-checked yet, so there are no changes to list. The next run will fill this page.');
      body += section(u.sectionHead(runDate(newest), { href: href('run', newest.key), linkLabel: 'The run' }) + runSubjectsLine(newest) + runSummary(newest));
      body += editionContents() + recheckExplainer();
    } else {
      var rows = runs.map(function (r) {
        return {
          run: '<a href="' + esc(href('run', r.key)) + '">' + esc(u.date(r.endedOn, 'long')) + '</a>',
          kind: esc(label('run_kind', r.kind)),
          added: r.stats.added ? num(r.stats.added) : 'none',
          changed: r.stats.changed ? num(r.stats.changed) : 'none'
        };
      });
      // The newest run is what a returning reader came for: it leads, and
      // the table of every run follows, twenty at a time.
      body += section(u.sectionHead('Latest: ' + runDate(newest), { href: href('run', newest.key), linkLabel: 'The run' }) +
        runSubjectsLine(newest) + runSummary(newest) + u.sectionHead('Status changes', { level: 3, count: newest.changes.length || null }) + changeTable(newest, query));
      var allRuns = query.runs === 'all' || rows.length <= RUNS_PAGE + 5;
      body += section(u.sectionHead('Runs', { count: runs.length }) + u.table([
        { key: 'run', label: 'Run', html: true }, { key: 'kind', label: 'Kind', html: true },
        { key: 'added', label: 'Added', num: true }, { key: 'changed', label: 'Changed', num: true }
      ], allRuns ? rows : rows.slice(0, RUNS_PAGE)) +
        (allRuns ? '' : '<div class="cluster">' + u.btn('Show all ' + num(rows.length) + ' runs', { act: 'ref-more', data: { param: 'runs', value: 'all' }, kind: 'ghost', icon: 'chev' }) +
          '<span class="muted">' + esc('The newest ' + RUNS_PAGE + ' are shown.') + '</span></div>'));
    }
    body += stalestSection();
    return { title: 'Changes', html: wrap(head, body) };
  }

  function runPage(key, query) {
    var u = ui();
    var crumbs = [BROWSE, { label: 'Changes', href: page('changes') }];
    var run = store().run(key);
    if (!run) return notFound('Run not found', 'Research run', 'There is no research run with that name.', crumbs, { label: 'All runs', href: page('changes') });
    var runs = store().runs();
    if (runs[0] && runs[0].key === run.key) VCA.profile.markRunSeen(run.key);
    var body = runSummary(run);
    body += section(u.sectionHead('Status changes', { count: run.changes.length || null }) +
      (run.changes.length ? changeTable(run, query)
        : u.empty('none', run.kind === 'initial' ? 'This was the first run: it created the notes, so it has no changes to show.' : 'This run changed no status.')));
    if (run.kind === 'initial') body += editionContents();
    return { title: runTitle(run), html: wrap(u.pageHead(runDate(run), { kicker: label('run_kind', run.kind), crumbs: crumbs, meta: runSubjectsLine(run) || null }), body) };
  }

  route('/changes/:run?', function (params, query) {
    return params.run ? runPage(params.run, query) : changesIndex(query);
  });

  /* ================================================================
     Patches
     ================================================================ */

  var EFFECTS = [
    ['invalidates', 'Invalidated'], ['changes', 'Changed'], ['introduces', 'Introduced'], ['survives', 'Survived']
  ];

  // Version numbers recorded for each patch. game_version points at the
  // patch by integer id; the join stays inside this function.
  // The same version can be recorded in two spellings ("01.003.000" and
  // "1.003.000" for PS5): it is printed once, with the other spelling noted
  // (walkthrough P8.2).
  function versionsByPatch() {
    var s = store(), keyOf = {}, out = {}, seen = {};
    s.rows('entity').forEach(function (r) { keyOf[r.entity_id] = r.key; });
    function norm(v) { return String(v || '').split('.').map(function (p) { return p.replace(/^0+(?=\d)/, ''); }).join('.'); }
    s.rows('game_version').slice().sort(function (a, b) { return a.sequence - b.sequence; }).forEach(function (r) {
      var k = keyOf[r.patch_id];
      if (!k) return;
      var id = k + '|' + norm(r.label) + '|' + (r.platform || '');
      if (seen[id]) {
        if (seen[id].alts.indexOf(r.label) < 0 && seen[id].label !== r.label) seen[id].alts.push(r.label);
        return;
      }
      seen[id] = { label: r.label, platform: r.platform, alts: [] };
      (out[k] = out[k] || []).push(seen[id]);
    });
    Object.keys(out).forEach(function (k) {
      out[k] = out[k].map(function (v) {
        return v.label + (v.platform ? ' (' + label('platform', v.platform) + (v.alts.length ? ', also written ' + v.alts.join(', ') : '') + ')' : (v.alts.length ? ' (also written ' + v.alts.join(', ') + ')' : ''));
      });
    });
    return out;
  }

  function patchesPage(query) {
    var u = ui(), s = store();
    var head = u.pageHead('Game updates', {
      kicker: 'Patches', crumbs: [BROWSE],
      lede: 'Each update to the game, what it fixed, and which notes it touched.'
    });
    var patches = s.patches().filter(function (p) { return !p.isStub; });
    var versions = versionsByPatch();
    var body = '';
    var latest = patches.filter(function (p) { return p.sub && p.sub.releasedOn; })[0] || null;
    if (latest && vis().entity(latest, { scope: 'patches' }).open) {
      var before = s.claims().filter(function (c) { return c.lastChecked && c.lastChecked < latest.sub.releasedOn; }).length;
      // Its version numbers are printed once, in its own section below
      // (walkthrough P8.2: they were printed here and there).
      body += u.note('info', '<b>Newest update on record:</b> ' + u.entityChip(latest, { scope: 'patches' }) + ', released ' + esc(u.date(latest.sub.releasedOn, 'long')) + '.' + ' ' +
        (before ? esc(plural(before, 'note was', 'notes were')) + ' last checked before it.' : 'Every note has been checked since it came out.'));
    } else if (!patches.length) {
      body += u.empty('none', 'No game update is recorded yet.');
    }

    // "The update will not install": the space the game needs, then each
    // update's download size first among its notes (round four, judges'
    // stuck-028: the page had neither).
    var space = s.claims().filter(function (c) { return c.tags.indexOf('install-size') >= 0 && c.status !== 'debunked'; });
    if (space.length) {
      body += section(u.sectionHead('Space you need', { level: 2 }) +
        u.claimList(space, { scope: 'patches:space', compact: true, sort: 'impact', limit: 2 }), 'Space you need');
    }
    function isSize(x) { var c = typeof x === 'string' ? s.claim(x) : x; return c && c.tags.indexOf('download-size') >= 0 ? 0 : 1; }
    function sizeFirst(a, b) { return isSize(a) - isSize(b); }

    var effectsByPatch = {};
    s.claims().forEach(function (c) {
      c.patchEffects.forEach(function (pe) {
        var g = (effectsByPatch[pe.patch] = effectsByPatch[pe.patch] || {});
        (g[pe.effect] = g[pe.effect] || []).push(c);
      });
    });

    var held = vis().split(patches, { scope: 'patches' });
    held.shown.forEach(function (p) {
      var scope = 'patch:' + p.key;
      var html = u.sectionHead(vis().name(p, { scope: 'patches' }), {
        kicker: p.sub.releasedOn ? 'Released ' + u.date(p.sub.releasedOn, 'long') : 'Release date not recorded',
        href: href('entity', p.key), linkLabel: 'Entry'
      });
      if (p.summary) html += para(p.summary);
      var vs = versions[p.key] || [];
      if (vs.length) html += para('Version numbers: ' + vs.join(', '), 'muted');
      var hl = p.sub.highlights || [];
      html += hl.length ? '<ul>' + hl.map(function (h) { return '<li>' + esc(h) + '</li>'; }).join('') + '</ul>'
                        : u.empty('gap', 'No highlights recorded for this update.');
      var groups = effectsByPatch[p.key] || {};
      var anyEffect = false;
      EFFECTS.forEach(function (ef) {
        var list = groups[ef[0]];
        if (!list || !list.length) return;
        anyEffect = true;
        html += u.sectionHead(ef[1], { level: 3, count: list.length }) +
          // Three first, the rest folded (round five: one update's 45 fixes
          // made the page 13,000px tall at 320px).
          u.claimList(list, { scope: scope + ':' + ef[0], compact: true, sort: 'impact', limit: 3, foldRest: true });
      });
      if (!anyEffect) html += para('No note records yet what this update did to it.', 'muted');
      if (p.claims.length) {
        html += u.sectionHead('Notes about this update', { level: 3, count: p.claims.length }) +
          u.claimList(p.claims.slice().sort(sizeFirst), { scope: scope, compact: true, sort: 'none', limit: 5, moreHref: href('entity', p.key) });
      }
      body += section(html);
    });
    body += u.veil(held.held, 'patches');

    var unnamed = s.claims({ status: 'patched' }).filter(function (c) { return !c.patchEffects.length; })
      .sort(function (a, b) { return (b.impact - a.impact) || (b.lastChecked || '').localeCompare(a.lastChecked || '') || a.key.localeCompare(b.key); });
    body += section(u.sectionHead('Patched, update not named yet', { kicker: 'To link', count: unnamed.length || null }) +
      para('Notes marked patched whose record does not yet say which update changed them. Their own text and sources usually do.', 'muted') +
      cards(unnamed, { scope: 'patches:unnamed', limit: intParam(query.n, 10, 1, 2000), step: 20, compact: true,
        empty: 'Every patched note names its update.' }));
    return { title: 'Game updates', html: wrap(head, body) };
  }

  route('/patches', function (params, query) { return patchesPage(query); });

  /* ================================================================
     Sources
     ================================================================ */

  function tierWhat(t) {
    var r = lookupRow('source_tier', t);
    return r ? r.note || '' : '';
  }

  var TIER_USE = {
    1: 'Settles a question.',
    2: 'Reliable, not infallible.',
    3: 'The grassroots layer: dated and labelled as community.',
    4: 'Corroboration only. Never carries a note on its own.',
    5: 'A lead to check. Never evidence.'
  };

  function sourceName(src) { return src.community && src.community.name ? src.community.name : (src.publisher || 'Unknown publisher'); }

  function sourceOpen(src, scope) {
    return vis().isPeeked(scope) || vis().source(src).open;
  }

  function sourcesIndex(query) {
    var u = ui(), s = store();
    var all = s.sources();
    var head = u.pageHead('Sources', {
      kicker: 'Who says so', crumbs: [BROWSE],
      lede: 'Every source behind a note, with its tier, how it was read and what rests on it.'
    });
    if (!all.length) return { title: 'Sources', html: wrap(head, u.empty('none', 'No sources recorded yet.')) };

    var tierCount = {};
    all.forEach(function (x) { tierCount[x.tier] = (tierCount[x.tier] || 0) + 1; });
    var tierRows = s.lookup('source_tier').map(function (r) {
      return {
        tier: '<span class="cluster">' + u.tierStamp(r.code) + '<span>' + esc(r.label) + '</span></span>',
        what: TIER_USE[r.code] ? '<span class="stack"><span>' + esc(tierWhat(r.code)) + '</span><span class="muted">' + esc(TIER_USE[r.code]) + '</span></span>' : esc(tierWhat(r.code)),
        n: tierCount[r.code] ? num(tierCount[r.code]) : 'none yet'
      };
    });
    // The page leads with its find box and its list (UX-055, contract P1): a
    // reader who came for one publisher scrolled past two screens of table
    // on a phone every time. The table of tiers waits in a fold that says
    // what it is, one press from the first screen.
    var body = u.fold('What the tiers mean', u.table([
      { key: 'tier', label: 'Tier', html: true }, { key: 'what', label: 'What it means', html: true }, { key: 'n', label: 'Sources', num: true }
    ], tierRows) + para('Two articles from one publisher count as one voice. Pages that copy another count as the original.', 'muted') +
      '<p><a href="' + esc(page('about/method')) + '">How tiers and statuses work</a></p>');

    var active = { tier: query.tier || null, kind: query.kind || null, pub: query.pub || null, access: query.access || null };
    function match(x, skip) {
      if (skip !== 'tier' && active.tier && String(x.tier) !== String(active.tier)) return false;
      if (skip !== 'kind' && active.kind && x.kind !== active.kind) return false;
      if (skip !== 'pub' && active.pub && x.publisherKey !== active.pub) return false;
      if (skip !== 'access' && active.access && x.access !== active.access) return false;
      return true;
    }
    function tally(group, keyOf) {
      var m = {};
      all.forEach(function (x) { if (match(x, group)) { var k = keyOf(x); if (k !== null && k !== undefined) m[k] = (m[k] || 0) + 1; } });
      return m;
    }
    var tierT = tally('tier', function (x) { return x.tier; });
    var kindT = tally('kind', function (x) { return x.kind; });
    var accT = tally('access', function (x) { return x.access; });
    var pubT = tally('pub', function (x) { return x.publisherKey; });
    var pubName = {};
    all.forEach(function (x) { if (x.publisherKey) pubName[x.publisherKey] = x.publisher; });
    var pubs = Object.keys(pubT).sort(function (a, b) { return pubT[b] - pubT[a] || pubName[a].localeCompare(pubName[b]); });
    var topPubs = pubs.slice(0, 12);
    if (active.pub && topPubs.indexOf(active.pub) < 0 && pubName[active.pub]) topPubs.push(active.pub);

    var groups = [
      { group: 'tier', label: 'Tier', options: s.lookup('source_tier').map(function (r) { return { value: String(r.code), label: r.code + ' · ' + r.label, count: tierT[r.code] || 0 }; }) },
      { group: 'access', label: 'How it was read', options: s.lookup('access_mode').map(function (r) { return { value: r.code, label: r.label, count: accT[r.code] || 0 }; }) },
      { group: 'kind', label: 'Kind', options: s.lookup('source_kind').filter(function (r) { return kindT[r.code] || active.kind === r.code; })
          .map(function (r) { return { value: r.code, label: r.label, count: kindT[r.code] || 0 }; }) },
      { group: 'pub', label: 'Publisher', options: topPubs.map(function (k) { return { value: k, label: pubName[k] || k, count: pubT[k] || 0 }; }) }
    ];

    var list = all.filter(function (x) { return match(x, null); });
    var scope = 'sources';
    var shown = [], heldList = [];
    list.forEach(function (x) { (sourceOpen(x, scope) ? shown : heldList).push(x); });
    // The find box reads what a card prints and nothing else: the publisher,
    // and the title only where the rule prints it (not a held or redacted
    // one), so typing a guess cannot show whether a hidden title matches.
    // Held sources stay in the veil's count whatever is typed.
    var find = String(query.find || '').trim().slice(0, 80);
    var openCount = shown.length;
    if (find) {
      var words = find.toLowerCase().split(/\s+/).filter(Boolean);
      shown = shown.filter(function (x) {
        var v = vis().source(x);
        var hay = (sourceName(x) + ' ' + (v.open && !v.redacted ? (x.title || '') : '')).toLowerCase();
        return words.every(function (w) { return hay.indexOf(w) >= 0; });
      });
    }
    var order = { cited: 1, 'new': 1 }[query.sort] ? query.sort : '';
    if (order === 'cited') shown = shown.slice().sort(function (a, b) { return (b.claims || []).length - (a.claims || []).length || sourceName(a).localeCompare(sourceName(b)); });
    if (order === 'new') shown = shown.slice().sort(function (a, b) { return String(b.published || b.retrieved || '').localeCompare(String(a.published || a.retrieved || '')) || sourceName(a).localeCompare(sourceName(b)); });
    var tools = u.field ? '<div class="hub-pickers">' +
      '<div role="search">' + u.typed(function () { return u.field({ type: 'search', name: 'find', label: 'Find a source', value: find, placeholder: 'Publisher or title', input: 'find-text' }); }) + '</div>' +
      '<div class="hub-sort">' + u.field({ type: 'select', name: 'sort', label: 'Sort by', change: 'know-order', value: order,
        options: [{ value: '', label: 'As recorded' }, { value: 'cited', label: 'Most notes rest on it' }, { value: 'new', label: 'Newest' }] }) + '</div></div>' : '';
    var orderWords = order === 'cited' ? ', most cited first' : order === 'new' ? ', newest first' : '';
    var findLine = find || order ? '<p class="muted" role="status">' + u.typed(find, (find
      ? (shown.length ? plural(shown.length, 'source') + ' you can open ' + (shown.length === 1 ? 'matches' : 'match') : 'None you can open match') + ' “\u0001”'
      : plural(openCount, 'source')) + orderWords) + '</p>' : '';
    var limit = intParam(query.n, 30, 1, 5000);
    var filtered = active.tier || active.kind || active.pub || active.access;
    var listHtml = shown.length
      ? '<div class="grid">' + shown.slice(0, limit).map(function (x) { return u.sourceCard(x); }).join('') + '</div>' : '';
    var rest = shown.length - Math.min(limit, shown.length);
    if (rest > 0) {
      listHtml += '<div class="cluster">' + u.btn('Show ' + Math.min(30, rest) + ' more', { act: 'know-more', data: { param: 'n', n: limit + 30 } }) +
        '<span class="muted">' + esc(plural(rest, 'more', 'more')) + ' not shown yet</span></div>';
    }
    if (heldList.length) {
      var pubsHeld = {};
      heldList.forEach(function (x) { var n = sourceName(x); pubsHeld[n] = (pubsHeld[n] || 0) + 1; });
      listHtml += u.veil({ total: heldList.length, spoiler: heldList.length, horizon: 0, floor: 0, items: heldList }, scope) +
        para('Headlines held back, from: ' + Object.keys(pubsHeld).sort().map(function (n) { return n + (pubsHeld[n] > 1 ? ' (' + pubsHeld[n] + ')' : ''); }).join(', ') + '.', 'muted');
    }
    if (!list.length) listHtml = u.empty('none', 'No source matches these filters.', filtered ? { action: { label: 'Show every source', href: page('sources') } } : undefined);
    body += section(u.sectionHead(filtered ? 'Matching sources' : 'Every source', { count: list.length }) + tools + u.filterChips(groups, active) + findLine + listHtml);
    return { title: 'Sources', html: wrap(head, body) };
  }

  function scopeToken(k) {
    var h = 2166136261;
    for (var i = 0; i < k.length; i++) { h ^= k.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return 's' + h.toString(36);
  }

  // Contract L5: a source can stand behind hundreds of notes. Each group
  // prints its first SOURCE_NOTES and a control that asks for more; how many
  // each group shows is in the address, one parameter a group.
  var SOURCE_NOTES = 20, SOURCE_STEP = 40;
  var SOURCE_PARAM = { supports: 'n', contradicts: 'nc', mentions: 'nm' };
  function sourcePage(key, query) {
    var u = ui(), s = store();
    var crumbs = [BROWSE, { label: 'Sources', href: page('sources') }];
    var src = s.source(key);
    if (!src) return notFound('Source not found', 'Source', 'There is no source at this address.', crumbs, { label: 'All sources', href: page('sources') });
    // The peek scope is printed in the page (data-scope). A source held for
    // its key must not print that key, so the scope is an opaque token made
    // from it: the same for the whole visit, and naming nothing (D-089).
    var scope = 'source:' + scopeToken(src.key);
    var open = sourceOpen(src, scope);
    // The heading and the tab title are printed text: through the rule, as a
    // note's are. A name the redactor would change stands in as publisher and
    // kind (as a held title does on the card), not as a half-redacted string,
    // and stays so after a peek: the peeked card below shows the full title.
    // The source's own title is the heading where the card prints it whole
    // (open, and not redacted by the rule); otherwise the publisher, as
    // before. The tab title is the same string, so a held title never
    // reaches it. A peek does not change the heading.
    var vs = vis().source(src);
    // A placeholder left where a post was taken down ("[removed]") or a blank
    // title is no title: the publisher stands in.
    var own = (src.title || '').trim(), usable = own && !/^\[(removed|deleted)\]$/i.test(own);
    var name = usable && vs.open && !vs.redacted && vis().redact(src.title) === src.title ? src.title : sourceName(src);
    if (name !== src.title && (vis().redact(name) !== name || vs.redacted)) {
      var kind = label('source_kind', src.kind), pub = src.publisher || '';
      name = pub && kind ? pub + ' · ' + kind : (pub || kind || 'Source');
    }
    name = vis().title(name, 70);
    var head = u.pageHead(name, { kicker: 'Source · tier ' + src.tier, crumbs: crumbs });
    var body = '';
    // Reached by a typed or saved address: a source whose title and link are
    // held prints neither here either, only a veil with the reason.
    // A reader who peeks has chosen to see what is held: the full card, title
    // and links, without redaction (as a peeked note shows its text).
    var peeked = vis().isPeeked(scope);
    var vsrc = vis().source(src);
    // Held for its address alone (its own grade): the card prints the title
    // with no link, and says why.
    var linkHeld = !peeked && vsrc.linkHeld && vsrc.redacted;
    if (peeked) {
      body += vis().reveal(function () { return u.sourceCard(src, { peeked: true }); }) +
        '<div class="peeked" role="note"><p class="peeked-text">' + u.icon('eye') + '<span>Shown in full because you peeked.</span></p>' +
        '<button type="button" class="veil-btn" data-act="peek" data-scope="' + esc(scope) + '">' + u.icon('veil') + '<span>Hide again</span></button></div>';
    } else if (open && linkHeld) {
      body += u.veil({ total: 1, spoiler: 1, horizon: 0, floor: 0, items: [src] }, scope) +
        para('The title and address of this source are held back: they name something ahead of you. Its tier, kind and how it was read are below.', 'muted');
    } else if (open) {
      body += u.sourceCard(src);
    } else {
      body += u.veil({ total: 1, spoiler: 1, horizon: 0, floor: 0, items: [src] }, scope) +
        para('The headline and address of this source are held back: everything it supports is a story spoiler at your settings. Its tier, kind and how it was read are below.', 'muted');
    }
    var tierRow = lookupRow('source_tier', src.tier);
    var acc = src.access ? lookupRow('access_mode', src.access) : null;
    var facts = [
      '<b>Tier ' + esc(src.tier) + ', ' + esc(tierRow ? tierRow.label.toLowerCase() : '') + '.</b> ' + esc(tierWhat(src.tier)) + '. ' + esc(TIER_USE[src.tier] || ''),
      '<b>Publisher.</b> ' + esc(src.publisher || 'Not recorded') + (src.community && src.community.name && vis().redact(src.community.name) === src.community.name ? ' · ' + esc(src.community.name) : '') + ' · ' + esc(label('source_kind', src.kind))
    ];
    if (acc && src.access === 'refused') {
      // D-054: one plain sentence; the table's label and note would repeat it.
      facts.push('<b>How it was read.</b> Not read: this site refuses automated readers. A tool reached the page anyway' +
        (src.retrieved ? ' (recorded ' + esc(u.date(src.retrieved, 'long')) + ')' : '') +
        ', so the Almanac does not count it: it is listed on its notes for the record and supports no status.');
    } else if (acc) {
      facts.push('<b>How it was read.</b> ' + esc(acc.label) + (acc.note ? ': ' + esc(acc.note.charAt(0).toLowerCase() + acc.note.slice(1)) : '') +
        (src.retrieved ? ', on ' + esc(u.date(src.retrieved, 'long')) : '') + '.' +
        (src.access === 'relay' ? ' A relayed source can lift a note to anecdotal at most.' : src.access === 'snippet' ? ' A snippet alone cannot lift a note above lead.' : ''));
    }
    if (src.score || src.comments || src.views) {
      var m = [];
      if (src.score) m.push(num(src.score) + ' upvotes');
      if (src.comments) m.push(num(src.comments) + ' comments');
      if (src.views) m.push(num(src.views) + ' views');
      facts.push('<b>Reach.</b> ' + esc(m.join(', ')) + (src.access === 'relay' ? ', as relayed' : '') + ' when it was retrieved. Approximate: these numbers change over time.');
    }
    if (src.copyOf) {
      var orig = s.source(src.copyOf);
      if (orig) facts.push('<b>A copy.</b> This page repeats ' + u.sourceMark(orig) + ', so it counts as that source, not as a second voice.');
    }
    var copies = s.sources().filter(function (x) { return x.copyOf === src.key; });
    if (copies.length) facts.push('<b>Copied by.</b> ' + copies.map(function (x) { return u.sourceMark(x); }).join(' '));
    body += u.note('method', facts.map(function (f) { return '<p>' + f + '</p>'; }).join(''));

    var groups = { supports: [], contradicts: [], mentions: [] };
    src.claims.forEach(function (l) { var c = s.claim(l.claim); if (c) (groups[l.stance] || groups.mentions).push(c); });
    var heads = { supports: 'Notes it supports', contradicts: 'Notes it contradicts', mentions: 'Notes it mentions' };
    var any = false;
    ['supports', 'contradicts', 'mentions'].forEach(function (st) {
      if (!groups[st].length) return;
      any = true;
      var asked = parseInt((query || {})[SOURCE_PARAM[st]], 10);
      var limit = asked > SOURCE_NOTES ? asked : SOURCE_NOTES;
      body += section(u.sectionHead(heads[st], { kicker: label('stance', st), count: groups[st].length }) +
        u.claimList(groups[st], { scope: scope + ':' + st, compact: true, limit: limit, more: function (rest) {
          return '<div class="cluster">' + u.btn('Show ' + num(Math.min(SOURCE_STEP, rest)) + ' more', { act: 'know-more', data: { param: SOURCE_PARAM[st], n: limit + SOURCE_STEP } }) +
            '<span class="muted">' + esc(plural(rest, 'more', 'more')) + ' not shown yet</span></div>';
        } }));
    });
    if (!any) body += u.empty('gap', 'No note rests on this source. It was recorded for an entry, not a note.');
    return { title: name, html: wrap(head, body) };
  }

  route('/sources/:key?', function (params, query) {
    return params.key ? sourcePage(params.key, query) : sourcesIndex(query);
  });

  /* ================================================================
     About
     ================================================================ */

  var ISSUES = 'https://github.com/samurairacy/vice-city-almanac/issues/new';
  var REPO = 'https://github.com/samurairacy/vice-city-almanac';

  var ABOUT_PAGES = [
    { key: 'about', label: 'About', title: 'About the Almanac' },
    { key: 'method', label: 'Method', title: 'How it is sourced' },
    { key: 'privacy', label: 'Privacy', title: 'Privacy' },
    { key: 'corrections', label: 'Corrections', title: 'Corrections' },
    { key: 'colophon', label: 'Colophon', title: 'How it is built' }
  ];

  function aboutTabs(active) {
    return ui().tabs(ABOUT_PAGES.map(function (p) {
      return { key: p.key, label: p.label, href: p.key === 'about' ? page('about') : page('about/' + p.key) };
    }), active);
  }

  function ext(url, text) {
    return '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(text) + '</a>';
  }

  function ps(list) { return list.map(function (t) { return '<p>' + t + '</p>'; }).join(''); }

  function aboutPage() {
    var u = ui(), m = store().meta, c = m.counts;
    return ps([
      'The Vice City Almanac is a companion for Grand Theft Auto VI. It tells you what is known about the game, who says so, how sure anyone can be, and when it was last checked.',
      'It is made for the phone in your other hand while you play: someone about to press start, someone forty hours in who wants to know what they missed, an optimiser, a completionist, or someone who wants to know what players are arguing about.',
      'Every statement here is a note with a status, its sources and its dates. When sources disagree, both sides are shown. When an update changes something, the old note stays, marked as patched. You tell the Almanac where you are in the story and how much you want to know, and anything it holds back is counted, never silently dropped.',
      esc('This edition holds ' + plural(c.claims, 'note') + ' about ' + plural(c.entities, 'entry', 'entries') + ', drawn from ' + plural(c.sources, 'source') +
        (m.dataAsOf ? ', as of ' + u.date(m.dataAsOf, 'long') : '') + '.')
    ]) +
    section(u.sectionHead('A fan project', { level: 2 }) + ps([
      'The Almanac is a non-commercial fan project. It is not affiliated with, endorsed by or sponsored by Rockstar Games or Take-Two Interactive.',
      'Grand Theft Auto, Grand Theft Auto VI and all associated names are trademarks of Take-Two Interactive Software, Inc. They are used here only to say what the Almanac is about.',
      'It uses no game art, logos, screenshots or audio. The marks and icons are drawn for the Almanac.',
      'Source material is paraphrased, never reproduced, and every note links back to where it came from. If you publish one of those sources and want something changed or removed, <a href="' +
        esc(page('about/corrections')) + '">say so</a> and it will be.'
    ])) +
    section(u.sectionHead('Read next', { level: 2 }) + '<ul>' +
      '<li><a href="' + esc(page('about/method')) + '">How it is sourced</a>: tiers, statuses, the relay rule, and the part AI models play.</li>' +
      '<li><a href="' + esc(page('about/privacy')) + '">Privacy</a>: what is stored, where, and how to erase it.</li>' +
      '<li><a href="' + esc(page('about/corrections')) + '">Corrections</a>: how to tell us something is wrong.</li>' +
      '<li><a href="' + esc(page('about/colophon')) + '">How it is built</a>: the database behind the pages.</li></ul>');
  }

  function aboveEvidence() {
    // Notes whose status claims more than their recorded sources allow, per
    // the build's own evidence grade (d_claim_summary). The integer id joins
    // two rows of the same export and goes no further.
    var s = store(), rank = { confirmed: 4, reported: 3, anecdotal: 2, lead: 1 };
    var grade = {};
    s.rows('d_claim_summary').forEach(function (r) { grade[r.claim_id] = r.evidence_grade; });
    var ranked = 0, above = 0;
    s.rows('claim').forEach(function (r) {
      if (!rank[r.status]) return;
      ranked++;
      if (rank[r.status] > (rank[grade[r.claim_id]] || 0)) above++;
    });
    return { ranked: ranked, above: above };
  }

  function methodPage() {
    var u = ui(), s = store();
    var runs = s.runs();
    var latest = runs[0] || null;
    var ae = aboveEvidence();
    var relayed = s.sources().filter(function (x) { return x.access === 'relay'; }).length;

    var html = ps([
      'Everything in the Almanac is a note: one statement in our own words, with the sources behind it. A note’s status is a rule applied to those sources, not a feeling about them.'
    ]);

    html += section(u.sectionHead('Who does the research', { level: 2 }) + ps([
      'The research is done by AI models working under human direction.' +
        (latest && latest.model ? ' The current edition was gathered by ' + esc(latest.model) + '.' : '') +
        ' The models search the web, read sources, write each note in their own words, grade how much it spoils and propose its status.',
      'They can be wrong. A model can misread a page, trust a source too far, summarise a thread unfairly, or grade a spoiler too low. The Almanac is designed on the assumption that this will happen:'
    ]) + '<ul>' +
      '<li><b>Sources on every note.</b> Each one lists its sources, with tier, how each was read and when, so you can check it against the original.</li>' +
      '<li><b>A generated “why this status” line.</b> It is computed from the recorded sources, not written by the model, so it cannot say more than the evidence does.</li>' +
      '<li><b>The build checks every status against its sources.</b> ' + esc(ae.above
        ? 'In this edition ' + plural(ae.above, 'note claims', 'notes claim') + ' more certainty than the recorded evidence allows (of ' + num(ae.ranked) + ' graded notes). They are listed for correction, and once the first editorial pass is done, the build will refuse such a note.'
        : 'No note in this edition claims more certainty than its recorded evidence allows.') + '</li>' +
      '<li><b>Disputes are shown, not averaged.</b> When credible sources disagree, both positions appear with who holds each.</li>' +
      '<li><b>Check history.</b> Every re-check is kept, so a change of mind is visible, not overwritten.</li>' +
      '<li><b>Corrections.</b> Players can report what they see in their own game. <a href="' + esc(page('about/corrections')) + '">How to report</a></li>' +
      '</ul>');

    var tierRows = s.lookup('source_tier').map(function (r) {
      return { tier: '<span class="cluster">' + u.tierStamp(r.code) + '<span>' + esc(r.label) + '</span></span>', what: esc(r.note || ''), use: esc(TIER_USE[r.code] || '') };
    });
    html += section(u.sectionHead('Source tiers', { level: 2, count: tierRows.length }) +
      u.table([{ key: 'tier', label: 'Tier', html: true }, { key: 'what', label: 'Who', html: true }, { key: 'use', label: 'Treatment', html: true }], tierRows) +
      ps(['Two articles from one publisher are one voice. A page that copies another counts as the original. Many new sites about the game restate other guides without testing anything; they are tier 4, and agreement among them is not corroboration.']));

    var TREAT = {
      confirmed: 'Plain, with a small full mark.',
      reported: 'Plain, with its source count.',
      anecdotal: 'Marked as a community report.',
      lead: 'Folded away under “Unverified leads”.',
      disputed: 'Shown as a dispute: both positions, side by side.',
      patched: 'Struck through, with the update that changed it.',
      debunked: 'Says what is false and what is true instead.'
    };
    var statusRows = s.lookup('claim_status').map(function (r) {
      return { status: u.statusChip(r.code), rule: esc(r.note || ''), look: esc(TREAT[r.code] || '') };
    });
    html += section(u.sectionHead('The status ladder', { level: 2, count: statusRows.length }) +
      u.table([{ key: 'status', label: 'Status', html: true }, { key: 'rule', label: 'Needs', html: true }, { key: 'look', label: 'How it looks', html: true }], statusRows) +
      ps(['Only sources read in full count above a lead. A search-engine snippet is a reason to look, not evidence. A page from a site that refuses automated readers is marked <b>not read</b> and counts toward nothing. Disputed, patched and debunked notes are always shown, whatever your evidence floor: hiding a correction would be worse than showing a weak note.']));

    html += section(u.sectionHead('The relay rule', { level: 2 }) + ps([
      'Much of what players find first is posted on Reddit, and the Almanac’s own research tools cannot open Reddit. So Reddit threads reach the Almanac by relay: another AI model, one that can query Reddit, reports what a thread says together with the thread’s address.',
      'A relayed thread counts as a first-hand community source (tier 3), but we have not read it ourselves, and a model’s summary can drift from what people actually wrote. So a note that rests only on relayed threads is capped at <b>anecdotal</b>, however many threads agree, and it is labelled <b>relayed</b> wherever it appears. It can rise only when a source we read ourselves supports it. A relayed report without a thread address is only a <b>lead</b>.',
      esc('In this edition ' + plural(relayed, 'source') + ' reached the Almanac by relay.')
    ]));

    var outcomes = s.lookup('check_outcome').map(function (r) { return '<li><b>' + esc(r.label) + '.</b> ' + esc(r.note || '') + '</li>'; }).join('');
    html += section(u.sectionHead('Research runs and re-checks', { level: 2 }) + ps([
      'The Almanac is built in dated research runs. A run covers a set of research domains: it adds notes, and later runs re-check old ones against their sources and look for new ones. Each check is stored with its outcome:'
    ]) + '<ul>' + outcomes + '</ul>' + ps([
      '<b>A check is a reading, not a play-test.</b> When the Almanac says a note’s sources were checked, it means its sources were read again and still say it. It does not mean anyone working on the Almanac tested it in the game, unless one of the sources is someone who did.',
      'A note’s “last checked” date is its newest check. ' + esc(runs.length
        ? 'Runs so far: ' + num(runs.length) + '. The latest ended on ' + u.date(latest.endedOn, 'long') + '.'
        : 'No run is recorded yet.') + ' <a href="' + esc(page('changes')) + '">See what each run changed</a>'
    ]));

    var shelves = {};
    s.lookup('claim_kind').forEach(function (r) {
      var d = VCA.fresh.shelf(r.code);
      (shelves[d] = shelves[d] || []).push(r.label.toLowerCase());
    });
    var shelfItems = Object.keys(shelves).map(Number).sort(function (a, b) { return a - b; }).map(function (d) {
      return '<li><b>' + esc(d + ' days:') + '</b> ' + esc(shelves[d].join(', ')) + '.</li>';
    }).join('');
    html += section(u.sectionHead('Freshness', { level: 2 }) + ps([
      'Some things go stale faster than others. A money exploit can be patched next week; a chapter count will not change. Each kind of note has a shelf life: how long its sources can go without being read again before the note is shown as ageing. At twice that, it is shown as stale:'
    ]) + '<ul>' + shelfItems + '</ul>' + ps([
      'A tip, mechanic, exploit or other fast-moving note that was last checked before the newest game update is marked “not re-checked since” that update, whatever its age.',
      'Age is measured against your own date, not the date of the edition. If nobody refreshes the Almanac for three months, it will look three months old, which is the truth.'
    ]));

    var gradeRows = s.lookup('spoiler_grade').map(function (r) {
      return { grade: esc(String(r.code)), name: esc(r.label), what: esc(r.note || '') };
    });
    html += section(u.sectionHead('Spoiler grades', { level: 2 }) +
      u.table([{ key: 'grade', label: 'Grade', html: true, num: true }, { key: 'name', label: 'Name', html: true }, { key: 'what', label: 'Covers', html: true }], gradeRows) +
      ps([
        'Every note and every entry is graded, and tied to the chapter where it starts to matter. You set a ceiling, how far ahead you are willing to look, and the weakest evidence you want shown open. The ceiling is about what is ahead of you: names and timing from your own chapter and earlier are always shown once you have said where you are, because the game has already shown them; story events are held until you have played past them. Anything that does not fit is replaced by a line that counts it and says why, with a way to look anyway for this visit.',
        'Names of things still ahead of you (a later mission, a character you have not met) are replaced by a neutral stand-in. Some warnings are safe to act on long before their reason is safe to read, so a note can show its instruction alone (“make a manual save first”) while its reason stays held back.',
        '<a href="' + esc(page('me')) + '">Change what you see</a>'
      ]));
    return html;
  }

  function privacyPage() {
    var u = ui();
    return ps([
      'No accounts, no analytics, no advertising, no cookies, no tracking.'
    ]) +
    section(u.sectionHead('What is stored, and where', { level: 2 }) + ps([
      'Your place in the story, your spoiler and evidence settings, lenses, platform and theme, what you have ticked off, the notes you saved or set aside, the newest research run you have seen, and the dates of your last two visits.',
      'All of it is kept in this browser’s local storage, under one key, <code>vca-profile</code>, and nowhere else. It never leaves your device unless you export it yourself. Another browser or another device starts fresh, and a private window may forget it when it closes.',
      'The first time you tick something off, the Almanac asks your browser to keep this storage from being cleared automatically. Your browser may ask you first, or decide on its own.'
    ])) +
    section(u.sectionHead('Taking it with you, or erasing it', { level: 2 }) + ps([
      'On <a href="' + esc(page('me')) + '">You</a>, export your progress as a short text or a file, and import it in another browser.',
      'On the same page, Reset erases it: it rewrites the Almanac’s own key and touches nothing else. Clearing this site’s data in your browser settings erases it too.'
    ])) +
    section(u.sectionHead('Requests to other sites', { level: 2 }) + '<ul>' +
      '<li><b>The site itself</b> is served by GitHub Pages. Like any web host, GitHub receives the usual request details (your IP address and browser) when you load it. Everything the pages need comes from there: the Almanac’s fonts are files on this site, and it loads no third-party scripts or trackers.</li>' +
      '<li><b>The SQL engine</b> is the only request to another site, and only if you press “Load the SQL engine” on the <a href="' + esc(page('lab')) + '">lab</a> page: your browser fetches sql.js from <code>cdnjs.cloudflare.com</code>. The database is then built inside your browser. No query and nothing about you is sent anywhere.</li>' +
      '<li><b>Sources</b> open the original sites in a new tab when you follow them. Those sites have their own policies.</li>' +
      '</ul>' + ps(['Nothing else. Unless you press that button, the Almanac makes no request to any other site.'])) +
    section(u.sectionHead('Reports', { level: 2 }) + ps([
      'A correction is a public GitHub issue. The <a href="' + esc(page('about/corrections')) + '">corrections</a> page only prepares the text; nothing is sent unless you submit it on GitHub, which needs a GitHub account.'
    ]));
  }

  var REPORT_KINDS = [
    { key: 'wrong', label: 'It is wrong', hint: 'It does not match what happens in your game.', ask: 'What happens in your game instead, and where you saw it (a link, or what you did):' },
    { key: 'patched', label: 'It stopped working after an update', hint: 'It used to be true and an update changed it.', ask: 'Which update, which platform, and what happens now:' },
    { key: 'first-hand', label: 'I tested it myself', hint: 'A first-hand report: what you did and what happened.', ask: 'What you did, on which platform and game version, and what happened:' },
    { key: 'spoiler', label: 'The spoiler grade is off', hint: 'It gives away more, or less, than its grade says.', ask: 'What it gives away, and from which chapter it would be safe:' },
    { key: 'source', label: 'There is a better source', hint: 'A source that settles it, or a stronger one.', ask: 'The link, and what it says:' }
  ];

  function issueUrl(kind, subject) {
    var m = store().meta;
    var title = '[' + kind.label + '] ' + (subject ? subject.titleKey : 'General correction');
    var lines = ['**Report:** ' + kind.label, ''];
    if (subject) lines = lines.concat(subject.lines, '');
    lines.push('**Data edition:** ' + (m.dataAsOf || 'unknown') + (m.digest ? ' (' + String(m.digest).slice(0, 12) + ')' : ''), '');
    lines.push('**' + kind.ask + '**', '', '');
    return ISSUES + '?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(lines.join('\n'));
  }

  function correctionsPage(query) {
    var u = ui(), s = store();
    var subject = null, intro = '';
    if (query.c) {
      var c = s.claim(query.c);
      if (c) {
        // A key is an address and can spell a name: a note the reader may not
        // see gives the report nothing, not even its key (round eleven).
        var csp = vis().split([c], { scope: 'corrections-subject' });
        if (csp.held.total) {
          intro = u.note('info', 'The note at this address is held back by your spoiler settings, so the reports below are general ones and carry nothing from it.') +
            u.veil(csp.held, 'corrections-subject');
        } else {
          subject = {
            titleKey: c.key,
            lines: [
              '**Note:** ' + c.text,
              '**Key:** `' + c.key + '`',
              '**Status shown:** ' + label('claim_status', c.status)
            ]
          };
          intro = u.claimCard(c, { compact: true });
        }
      } else {
        intro = u.empty('none', 'No note has that key. You can still send a general report below.');
      }
    } else if (query.d) {
      var d = s.dispute(disputeKey(query.d));
      if (d) {
        var claims = sortPositions(d);
        var sp = vis().split(claims, { scope: 'corrections-subject', ignoreFloor: true });
        if (sp.held.total) {
          // Held in any part: no key, question or position goes into a link,
          // since a key is an address and can spell a name (round eleven).
          intro = u.note('info', 'This question is held back by your spoiler settings, so the reports below are general ones and carry nothing from it.') +
            u.veil(sp.held, 'corrections-subject');
        } else {
          var q = d.question || fallbackQuestion(d, claims, 'corrections-subject');
          subject = {
            titleKey: d.key,
            lines: [
              '**Question:** ' + q,
              '**Key:** `' + d.key + '`',
              '**Positions:** ' + claims.map(function (x) { return '`' + x.key + '`'; }).join(', ')
            ]
          };
          intro = u.disputeBlock(Object.assign({}, d, { question: q }));
        }
      } else {
        intro = u.empty('none', 'No dispute has that key. You can still send a general report below.');
      }
    }
    var html = ps([
      'If something here is wrong, out of date or spoils too much, tell us. A source beats an assertion, and a careful first-hand test beats both. Reports that something stopped working after an update are especially useful.'
    ]);
    if (intro) html += section(u.sectionHead(subject ? 'You are reporting on' : 'Report', { level: 2 }) + intro);
    html += section(u.sectionHead('What kind of report', { level: 2, count: REPORT_KINDS.length }) +
      '<ul>' + REPORT_KINDS.map(function (k) {
        return '<li><b>' + esc(k.label) + '.</b> ' + esc(k.hint) + ' ' + ext(issueUrl(k, subject), 'Open a GitHub issue for this') + '</li>';
      }).join('') + '</ul>' +
      ps([
        'Each link opens a new GitHub issue in a new tab, with a title and the details above filled in for you to edit. Nothing is sent anywhere unless you submit it there. Issues are public and need a GitHub account.',
        'Not on GitHub? The same reports are welcome however they reach the project; include the note’s key so it can be found.'
      ]));
    html += section(u.sectionHead('What happens next', { level: 2 }) + ps([
      'A report is checked against sources in the next research run. If it holds, the note’s status changes and the change is recorded in its history and on the <a href="' + esc(page('changes')) + '">Changes</a> page. If two credible accounts still disagree, the note becomes a dispute and both are shown.',
      'If you publish one of the sources and want it paraphrased differently or removed, say so in the issue and it will be.'
    ]));
    return html;
  }

  function colophonPage() {
    var u = ui(), m = store().meta, c = m.counts;
    var rows = [
      ['Notes', c.claims], ['Entries', c.entities], ['Sources', c.sources], ['Disputes', c.disputes],
      ['Guides', c.guides], ['Checklists', c.checklists], ['Research runs', c.runs], ['Database tables', c.tables]
    ].map(function (r) { return { what: esc(r[0]), n: r[1] ? esc(num(r[1])) : 'none yet' }; });
    return ps([
      'A static site: one HTML page, one stylesheet and plain scripts, with no framework, no build step for the pages and no server of its own. It is served by GitHub Pages and works the same on a phone and a desktop.'
    ]) +
    section(u.sectionHead('The database', { level: 2 }) + ps([
      'The knowledge lives in text files, one set per research domain: sources, entries, notes, disputes, guides, checklists and research runs. A small Python program compiles them into a relational database (SQLite): every vocabulary is a lookup table, every entry has a typed record, every note is joined to its sources, entries and tags, and every check is kept as history.',
      'The build checks the result (foreign keys, and a set of rules written as database views that must come back empty), then exports every table to a script this site reads. No binary database is stored. The text files are the source of truth, and every change to them is a readable diff.',
      'You can rebuild the same database inside your browser and query it in SQL in the <a href="' + esc(page('lab')) + '">lab</a>.'
    ])) +
    section(u.sectionHead('This edition', { level: 2 }) +
      u.table([{ key: 'what', label: 'What', html: true }, { key: 'n', label: 'Count', html: true, num: true }], rows) +
      ps([
        esc('Data as of ' + (m.dataAsOf ? u.date(m.dataAsOf, 'long') : 'an unknown date') + '. Schema version ' + (m.schemaVersion || 'unknown') + '.'),
        'Input digest: <code>' + esc(m.digest || 'not recorded') + '</code>. It is a SHA-256 hash of the schema and every data file, so two copies with the same digest hold exactly the same data.'
      ])) +
    section(u.sectionHead('Type and marks', { level: 2 }) + ps([
      'Headings and figures are set in Fraunces, reading text in Atkinson Hyperlegible Next, dates and data in Atkinson Hyperlegible Mono, and the small signage plates in Big Shoulders. All four are open-licence typefaces (SIL Open Font License) and are served from this site, so no font is fetched from anyone else. If a font file does not arrive, the text falls back to the fonts already on your device.',
      'The status marks, tier stamps, controller glyphs and icons are drawn for the Almanac and ship inside the page.'
    ])) +
    section(u.sectionHead('Who made it', { level: 2 }) + ps([
      'Designed, researched and built by AI models working under the direction of the project’s owner. Every decision of consequence is written down in the repository, with the options that were considered and why one was chosen.',
      ext(REPO, 'The repository on GitHub')
    ]));
  }

  route('/about/:page?', function (params, query) {
    var u = ui();
    var key = params.page || 'about';
    var p = ABOUT_PAGES.filter(function (x) { return x.key === key; })[0];
    var crumbs = key === 'about' ? [] : [{ label: 'About', href: page('about') }];
    if (!p) return notFound('No such page', 'About', 'The about pages are: about, method, privacy, corrections and colophon.', crumbs, { label: 'About the Almanac', href: page('about') });
    var body;
    switch (key) {
      case 'method': body = methodPage(); break;
      case 'privacy': body = privacyPage(); break;
      case 'corrections': body = correctionsPage(query); break;
      case 'colophon': body = colophonPage(); break;
      default: body = aboutPage();
    }
    return { title: p.title, html: wrap(u.pageHead(p.title, { kicker: 'About', crumbs: crumbs.length ? crumbs : undefined }), aboutTabs(key) + u.jumpRow(body) + body) };
  });
})();
