/* Vice City Almanac · views-search.js
 *
 * The search page (#/search, and #/search?tag=<tag> for one tag's notes).
 * store.query finds and ranks without knowing the reader; this file shows
 * what comes back through the visibility rule.
 *
 * Rules this file keeps (blueprint/03-frontend-contract.md):
 *  - Nothing here decides what a reader may see. Every result goes through
 *    VCA.vis, and the veil line that comes back is always rendered.
 *  - Every remark about the search itself (closest matches, words not
 *    found, a corrected spelling) is worked out from shown results only,
 *    so it never confirms that something held back exists.
 *  - Entity names reach the page only through ui components or vis.name.
 *  - Every address is built with VCA.href; every piece of data is escaped
 *    with ui.esc or passed raw to a ui component.
 */
(function () {
  'use strict';

  var VCA = (window.VCA = window.VCA || {});

  // VCA.route and VCA.act are defined in store.js, which loads first.
  function route(pattern, handler) { VCA.route(pattern, handler); }
  function act(name, fn) { VCA.act(name, fn); }

  /* ================================================================
     Small helpers
     ================================================================ */

  function ui() { return VCA.ui; }
  function store() { return VCA.store; }
  function vis() { return VCA.vis; }
  function esc(s) { return VCA.ui.esc(s); }
  function href(kind, key, query) { return VCA.href(kind, key, query); }

  function fmt(n) { return typeof n === 'number' ? n.toLocaleString('en-US') : String(n); }
  function plural(n, one, many) { return fmt(n) + ' ' + (n === 1 ? one : (many || one + 's')); }
  function int(v, d) { var n = parseInt(v, 10); return n > 0 ? n : d; }
  function withQ(query, patch) { return Object.assign({}, query || {}, patch || {}); }

  // Content the reader chose to see (a peeked list) renders without the
  // name redaction that ui.esc applies everywhere else.
  function openly(scope, fn) { return vis().isPeeked(scope) && vis().reveal ? vis().reveal(fn) : fn(); }

  // What the reader typed goes back into the field as typed, not redacted.
  function typed(fn) { return ui().typed(fn); }

  function page(html) { return '<div class="page stack">' + html + '</div>'; }
  function section(html) { return html ? '<section class="stack">' + html + '</section>' : ''; }
  function link(to, html) { return '<a href="' + esc(to) + '">' + html + '</a>'; }

  // Split once through the visibility rule, show a slice, count the rest.
  function paged(items, scope, n) {
    var split = vis().split(items, { scope: scope });
    return { shown: split.shown.slice(0, n), rest: Math.max(0, split.shown.length - n), held: split.held };
  }

  function moreControl(rest, param, next, step, noun) {
    if (rest <= 0) return '';
    return '<div class="cluster">' +
      ui().btn('Show ' + fmt(Math.min(rest, step)) + ' more', { act: 'search-more', data: { param: param, value: next }, kind: 'ghost', icon: 'chev' }) +
      '<span class="muted">' + esc(plural(rest, noun[0], noun[1]) + ' not shown yet') + '</span></div>';
  }

  // A list of claims, paged, through the visibility rule, ending with the veil.
  function claimsPaged(list, scope, n, step, opts) {
    return openly(scope, function () {
      var u = ui();
      opts = opts || {};
      var p = paged(list, scope, n);
      if (!p.shown.length && !p.held.total) return u.empty('none', opts.empty || 'None documented yet.');
      return (p.shown.length ? u.claimList(p.shown, Object.assign({ scope: scope, sort: 'none' }, opts.card || {})) : '') +
        u.veil(p.held, scope) + moreControl(p.rest, opts.param || 'n', n + step, step, ['more note', 'more notes']);
    });
  }

  /* ================================================================
     #/search — answers first, then entries, notes, guides, checklists,
     disputes and sources. store.query finds and ranks without knowing
     the reader; everything printed here goes through the visibility
     rule, and every remark about the search (closest matches, words
     not found, a corrected spelling) is worked out from what the reader
     can see, so it never confirms that something held back exists.
     ================================================================ */

  var SEARCH_KINDS = [
    ['entity', 'Entries', 8], ['claim', 'Notes', 10], ['guide', 'Guides', 5], ['checklist', 'Checklists', 4], ['page', 'Pages', 4],
    ['dispute', 'Disputes', 3], ['source', 'Sources', 6]
  ];
  var PAGE = 40;
  // Where a reader can tell us what the Almanac lacks. The query is not put
  // in the address: it is the reader's to share or not.
  var ASK_ISSUE = 'https://github.com/samurairacy/vice-city-almanac/issues/new/choose';

  // One search per address: the live box, the status line and the results
  // all ask for the same query, so it is answered once.
  // The reader's chapter goes along only so "this chapter" can be read as
  // a number; search ranks the same for every reader otherwise.
  // A search answered before the re-ranker arrived (D-051) is answered again
  // after: the order changes, so the cached answer is not reused.
  // The cache is keyed on the whole reader position: a link opens with the ceiling as well as the chapter.
  var lastRun = { q: null, here: null, pos: null, ranked: null, r: null };
  // Whether a link may be drawn for the reader (vis.relation): the store's ranking reads links only
  // through this, so a held note does not move a result (D-080).
  function edgeOpen(r, e) { return vis().relation(r, e).open; }
  function runQuery(q) {
    var p = VCA.profile, here = p && typeof p.chapterNow === 'function' ? p.chapterNow() : null;
    var pos = p && typeof p.get === 'function' ? JSON.stringify(p.get()) : null;
    var s = store();
    var ranked = typeof s.rankInfo === 'function' ? s.rankInfo().ready : null;
    if (lastRun.q === q && lastRun.here === here && lastRun.pos === pos && lastRun.ranked === ranked && lastRun.r) return lastRun.r;
    var r = typeof s.query === 'function' ? s.query(q, { chapter: here, edgeOpen: edgeOpen })
      : { q: q, terms: [], hits: s.search(q), total: 0, mode: 'all', missing: [], corrected: [], ignored: [] };
    lastRun = { q: q, here: here, pos: pos, ranked: ranked, r: r };
    return r;
  }

  // A guide or checklist as the visibility rule grades it: its grade and the
  // last chapter it covers (D-043 places it there). Its own rows hold
  // themselves, so no row chapter is passed.
  function asItem(o) { return { spoiler: o.spoiler || 0, chapterTo: o.chapterTo == null ? null : o.chapterTo }; }

  // What the reader may see of one hit: the object and whether it is open.
  // With the query's terms, an open hit found only through a held person's,
  // group's or place's name typed whole is not shown and not counted
  // (vis.hitAnswers); a held hit keeps its veil.
  function hitView(h, terms) {
    var s = store(), v = vis();
    var o, r;
    if (h.kind === 'claim') {
      o = s.claim(h.key); if (!o) return null;
      r = v.claim(o);
      if ((r.open || r.action) && terms && v.hitAnswers && !v.hitAnswers(o, 'claim', terms, h)) return null;
      // Held, and found only through its asks: not shown, not counted, so an
      // ask never tells more about a held note than its own words would.
      if (!r.open && h.asked) return null;
      return { obj: o, open: !!r.open, partial: !r.open && !!r.action };
    }
    if (h.kind === 'entity') {
      o = s.entity(h.key); if (!o) return null;
      var eo = !!v.entity(o).open;
      if (eo && terms && v.hitAnswers && !v.hitAnswers(o, 'entity', terms, h)) return null;
      return { obj: o, open: eo };
    }
    if (h.kind === 'guide') { o = s.guide(h.key); return o ? { obj: o, open: !!v.item(asItem(o)).open } : null; }
    if (h.kind === 'checklist') {
      o = s.checklist ? s.checklist(h.key) : null;
      return o ? { obj: o, open: !!v.item(asItem(o)).open } : null;
    }
    // A page (Stuck by symptom, Patches): a hub every reader may open.
    if (h.kind === 'page') { o = s.page ? s.page(h.key) : null; return o ? { obj: o, open: true } : null; }
    if (h.kind === 'source') { o = s.source(h.key); return o ? { obj: o, open: !!v.source(o).open } : null; }
    if (h.kind === 'dispute') {
      o = s.dispute(h.key); if (!o) return null;
      var dopen = (o.claims || []).some(function (k) { var c = s.claim(k); return c && v.claim(c).open; });
      if (dopen && terms && v.hitAnswers && !v.hitAnswers(o, 'dispute', terms, h)) return null;
      return { obj: o, open: dopen };
    }
    return null;
  }

  // Words of names the reader is not shown, for checking a spelling fix.
  function veiledWords() {
    var set = Object.create(null);
    (vis().veiledNames ? vis().veiledNames() : []).forEach(function (n) {
      // Folded as the search folds words: accents off, apostrophes closed up.
      var t = String(n).toLowerCase();
      if (t.normalize) t = t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      t.replace(/['\u2019]/g, '').split(/[^a-z0-9]+/).forEach(function (w) { if (w) set[w] = true; });
      t.split(/[^a-z0-9]+/).forEach(function (w) { if (w) set[w] = true; });
    });
    return set;
  }

  function searchGroup(kind, keys, q, query, single) {
    return openly('search:' + kind, function () { return searchGroupRaw(kind, keys, q, query, single); });
  }
  function searchGroupRaw(kind, keys, q, query, single) {
    var u = ui(), s = store();
    var meta = SEARCH_KINDS.filter(function (k) { return k[0] === kind; })[0];
    var n = single ? int(query.n, PAGE) : meta[2];
    var scope = 'search:' + kind;
    var seeAll = !single && keys.length > n ? href('search', q, { kind: kind, tag: query.tag }) : null;
    var head = u.sectionHead(meta[1], { count: keys.length, href: seeAll, linkLabel: 'See all ' + fmt(keys.length) });
    var body = '', more = '';

    if (kind === 'claim' || kind === 'entity') {
      var objs = keys.map(kind === 'claim' ? s.claim : s.entity).filter(Boolean);
      var p = paged(objs, scope, n);
      if (p.shown.length) {
        body = kind === 'claim'
          ? u.claimList(p.shown, { scope: scope, sort: 'none', compact: true, after: hubAfter(scope) })
          : u.entityList(p.shown, { scope: scope });
      }
      body += u.veil(p.held, scope);
      if (single) more = moreControl(p.rest, 'n', n + PAGE, PAGE, kind === 'claim' ? ['more note', 'more notes'] : ['more entry', 'more entries']);
    } else if (kind === 'source') {
      var peeked = vis().isPeeked(scope);
      var held = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] };
      var open = [];
      keys.map(s.source).filter(Boolean).forEach(function (src) {
        var v = vis().source(src);
        if (v.open || peeked) open.push(src);
        else { held.total++; held[v.reason || 'spoiler']++; held.items.push(src); }
      });
      body = open.slice(0, n).map(function (src) { return u.sourceCard(src); }).join('') + u.veil(held, scope);
      if (single) more = moreControl(open.length - n, 'n', n + PAGE, PAGE, ['more source', 'more sources']);
    } else if (kind === 'dispute') {
      var ds = keys.map(s.dispute).filter(Boolean);
      body = ds.slice(0, n).map(function (d) { return u.disputeBlock(d); }).join('');
      if (single) more = moreControl(ds.length - n, 'n', n + PAGE, PAGE, ['more dispute', 'more disputes']);
    } else if (kind === 'page') {
      var pgs = keys.map(s.page).filter(Boolean);
      body = pgs.slice(0, n).map(pageRow).join('');
      if (single) more = moreControl(pgs.length - n, 'n', n + PAGE, PAGE, ['more page', 'more pages']);
    } else if (kind === 'guide' || kind === 'checklist') {
      // No vis rule exists for guides or checklists; each is graded as an item.
      var gheld = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] };
      var gopen = [];
      keys.map(kind === 'guide' ? s.guide : s.checklist).filter(Boolean).forEach(function (g) {
        var v = vis().item(asItem(g), { scope: scope });
        if (v.open) gopen.push(g); else { gheld.total++; gheld[v.reason || 'spoiler']++; gheld.items.push(g); }
      });
      body = gopen.slice(0, n).map(function (g) {
        return kind === 'guide' ? u.guideRow(g) : u.checklistRow(g);
      }).join('') + u.veil(gheld, scope);
      if (single) more = moreControl(gopen.length - n, 'n', n + PAGE, PAGE, kind === 'guide' ? ['more guide', 'more guides'] : ['more checklist', 'more checklists']);
    }
    return section(head + '<div class="stack">' + body + '</div>' + more);
  }

  // The best answer the reader can see, shown in full above the lists.
  // A note on a big entry (more than 24 notes, so its page is paged): a
  // quieter second link that lands on the note there (?note=, the reference
  // pages' address). Only when that entry is open to the reader, and named
  // by the visibility rule. The note's own link stays the main one.
  var HUB_NOTES = 24;
  function onHub(c, scope) {
    var s = store(), e = s.entity((c.entities || [])[0]);
    if (!e || e.isStub || (e.claims || []).length <= HUB_NOTES) return '';
    if (!vis().entity(e, { scope: scope }).open) return '';
    return '<p class="muted search-hub">' + link(href('entity', e.key, { note: c.key }), esc('On ' + vis().name(e, { scope: scope }) + '’s page')) + '</p>';
  }

  // For ui's card hook (opts.after): it runs only for a card the reader may
  // see, so a held note never carries the link.
  function hubAfter(scope) { return function (c) { return onHub(c, scope); }; }

  // A page as a result: its title, linking to its address, and how many
  // notes it lists that this reader may open (D-094; a count only, so nothing held is named).
  function pageRow(p) {
    // Dormant: no page registers itself today, and a stand-in prints no count.
    var keys = typeof p.claims === 'function' ? p.claims() : p.claims || [];
    var s = store(), v = vis();
    var n = keys.filter(function (k) { var c = s.claim(k); return c && v.claim(c).open; }).length;
    var count = n ? plural(n, 'note') + ' on this page' : keys.length ? 'none open on this page' : 'none documented yet';
    return '<a class="lrow" href="' + esc(VCA.href.apply(null, p.route)) + '">' +
      '<span class="lrow-body"><span class="lrow-title">' + esc(p.title) + '</span>' +
      (p.lede ? '<span class="lrow-sum">' + esc(p.lede) + '</span>' : '') +
      // A stand-in (search's own copy of a page) may count differently from
      // the page itself, so only a page that registered itself gives a count.
      (p.standIn ? '' : '<span class="lrow-meta"><span>' + esc(count) + '</span></span>') + '</span>' +
      ui().icon('chev', { cls: 'lrow-chev' }) + '</a>';
  }

  // An open question (a note of kind open-question) says what is known and
  // what no source documents. When it is the best match and covers most of
  // what was asked, it is the honest answer, and the page says so plainly.
  var OPEN_COVER = 0.75;
  function isOpenQuestion(x) {
    return !!x && x.h.kind === 'claim' && x.open && x.obj && x.obj.kind === 'open-question' &&
      (typeof x.h.cov !== 'number' || x.h.cov >= OPEN_COVER);
  }

  function bestMatch(best, shownHits, r) {
    var u = ui(), s = store();
    if (!best) return { html: '', used: {} };
    var used = {};
    used[best.h.kind + ' ' + best.h.key] = true;
    var body = '';
    if (best.h.kind === 'claim') {
      body = u.claimCard(best.obj, { showEntities: true, scope: 'search:best', after: hubAfter('search:best') });
    } else if (best.h.kind === 'entity') {
      body = u.entityCard(best.obj, { scope: 'search:best' });
      // Notes about this entry that also answer the question, up to three.
      var about = shownHits.filter(function (x) {
        return x.h.kind === 'claim' && x.open && (x.obj.entities || []).indexOf(best.obj.key) >= 0;
      }).slice(0, 3);
      if (about.length) {
        about.forEach(function (x) { used['claim ' + x.h.key] = true; });
        body += u.claimList(about.map(function (x) { return x.obj; }), { scope: 'search:best', sort: 'none', compact: true });
      }
    } else if (best.h.kind === 'guide') {
      body = u.guideRow(best.obj);
    } else if (best.h.kind === 'page') {
      body = pageRow(best.obj);
    } else if (best.h.kind === 'checklist') {
      body = u.checklistRow(best.obj);
    } else {
      return { html: '', used: {} };
    }
    // D-047: "Best match" is never printed over a near miss. No bar on
    // score, coverage, lead over the next result, an ask saying the question
    // or a named entry held on both halves of the test questions (batch 1
    // and batch 2, round eight), so nothing found by its words is called the
    // answer. The heading says only what is true: the entry whose whole name
    // was typed, or the closest result. An open question as the closest is
    // marked as one (the remark above says what that means); "What is known
    // so far" sat over a near miss on 14 of 33 batch-2 pages.
    var head = isOpenQuestion(best)
      ? u.sectionHead('Closest match', { kicker: 'Open question' })
      : best.h.kind === 'entity' && best.h.exact
      ? u.sectionHead('The entry you named', { kicker: 'Top result' })
      : u.sectionHead('Closest match', { kicker: 'Top result' });
    return { html: '<section class="stack search-best">' + head + '<div class="stack">' + body + '</div></section>', used: used };
  }

  // A query that reads as a problem ("won't start", "stuck", "crash",
  // "softlock", "disappeared") is offered the Stuck page as a destination.
  // "Glitch" is left out: most glitch questions are about exploits.
  var PROBLEM_Q = new RegExp('\\b(' + [
    'wont', 'won t', 'doesnt', 'does not', 'didnt', 'did not', 'cant', 'can t', 'cannot',
    'not (?:working|starting|showing|appearing|loading|saving|spawning|unlocking|triggering)',
    'stuck', 'soft ?lock\\w*', 'crash\\w*', 'freez\\w*', 'froze', 'black screen', 'hangs?',
    'disappear\\w*', 'vanish\\w*', 'went missing', 'lost (?:my|all|progress|save)', 'bug\\w*', 'broken', 'corrupt\\w*'
  ].join('|') + ')\\b');
  function readsAsProblem(q) {
    return PROBLEM_Q.test(' ' + String(q || '').toLowerCase().replace(/['’]/g, '') + ' ');
  }
  function stuckLink(label) {
    return ui().btn(label || 'Stuck? Known problems by symptom', { href: href('page', 'stuck'), kind: 'ghost', icon: 'chev' });
  }

  // An honest-empty page: the best note the reader can open covers less than
  // half of what was asked (by the words' weight), or leaves out a word that
  // nothing open to the reader mentions at all. The page then says nothing
  // documented answers it and drops the "best match" framing; what shares
  // some of the words is still listed below, plainly as near misses.
  // Two more reasons, each tested on the bank (round seven):
  // the head word, the question's weightiest word, is in none of the first
  // three results (HEAD_RULE); or the question reads as a problem and none
  // of the first three is about something going wrong (FAULT_RULE).
  // Both off, on measurement (round seven, 728 questions): the head rule
  // made 2 more pages honest and 36 answered pages wrongly say nothing
  // answers; the fault rule 3 more honest for 7 false on main phrasings and
  // 3 for 19 on variants ("hang out" reads as a freeze, "can't find" is not
  // a fault).
  var WEAK_COVER = 0.5, HEAD_RULE = false, FAULT_RULE = false;
  var FAULT_TEXT = /\b(won ?t|doesn ?t|didn ?t|can ?t|cannot|not|no longer|never|stuck|bugs?|buggy|broken|glitch\w*|crash\w*|freez\w*|froze|fails?|failed|fix\w*|missing|disappear\w*|vanish\w*|lost|locked|soft ?lock\w*|blocked)\b/;
  function aboutAFault(x) {
    if (x.h.kind === 'page') return /^stuck:/.test(x.h.key);
    var o = x.obj || {};
    if (x.h.kind === 'claim' && (o.kind === 'bug' || (o.tags || []).some(function (t) { return /^symptom-/.test(t); }))) return true;
    var text = x.h.kind === 'claim' ? o.text : [o.name, o.title, o.summary].join(' ');
    return FAULT_TEXT.test(String(text || '').toLowerCase().replace(/['’]/g, ' '));
  }
  function weakWhy(r, shownHits, grouped) {
    if (grouped || !shownHits.length) return null;
    var terms = r.terms || [];
    var first = shownHits.slice(0, 3);
    if (terms.length >= 2) {
      var top = 0;
      shownHits.forEach(function (x) { if (typeof x.h.cov === 'number' && x.h.cov > top) top = x.h.cov; });
      if (top < WEAK_COVER) return 'cover';
      if (HEAD_RULE) {
        var head = 0;
        terms.forEach(function (t, i) { if ((t.imp || 0) > (terms[head].imp || 0)) head = i; });
        if (!first.some(function (x) { return (x.h.matched || []).indexOf(head) >= 0; })) return 'head';
      }
    }
    if (FAULT_RULE && readsAsProblem(r.q) && !first.some(aboutAFault)) return 'fault';
    return null;
  }
  function weakPage(r, shownHits, grouped) { return !!weakWhy(r, shownHits, grouped); }

  // Remarks above the results: what was searched for, a corrected spelling,
  // words nothing the reader can open mentions anywhere in the Almanac.
  function searchRemarks(r, shownHits, grouped, lead) {
    var u = ui();
    var terms = r.terms || [];
    if (!terms.length) return '';
    var lines = [];
    var seenTerm = {};
    shownHits.forEach(function (x) { (x.h.matched || []).forEach(function (ti) { seenTerm[ti] = true; }); });

    // A spelling fix is named only when a shown result rests on it and the
    // word used is not part of any name held back from this reader.
    var hidden = null;
    var fixes = [];
    terms.forEach(function (t, ti) {
      if (!t.typo) return;
      var rests = shownHits.some(function (x) { return x.h.via && x.h.via[ti] === 'typo'; });
      if (!rests) return;
      hidden = hidden || veiledWords();
      var parts = String(t.typo).toLowerCase().split(/[^a-z0-9]+/);
      if (parts.some(function (w) { return hidden[w]; })) return;
      fixes.push({ typed: t.word, used: t.typo });
    });
    if (fixes.length) {
      lines.push('<p class="search-fix">' + typed(function () {
        return 'Showing results for ' + fixes.map(function (f) { return '<b>' + esc(f.used) + '</b>'; }).join(', ') +
          ' <span class="muted">(you typed ' + fixes.map(function (f) { return '“' + ui().typed(f.typed) + '”'; }).join(', ') + ')</span>';
      }) + '</p>');
    }

    // A word is "not mentioned" only if nothing this reader can open holds
    // it, not merely nothing among these results.
    var absent = terms.filter(function (t, ti) {
      if (seenTerm[ti]) return false;
      var s = store();
      if (typeof s.mentions !== 'function' || !t.stems) return true;
      return !s.mentions(t.stems).some(function (d) { var v = hitView(d, [t]); return v && (v.open || v.partial); });
    }).map(function (t) { return t.word; });
    var anyFull = shownHits.some(function (x) { return (x.h.matched || []).length === terms.length; });
    var why = weakWhy(r, shownHits, grouped);
    if (!why && isOpenQuestion(lead)) {
      lines.push('<p class="search-note">' + typed(function () {
        return 'The first note below is an open question: what is known, and what no source read so far covers. Others may answer part of it.';
      }) + '</p>');
    } else if (why || (!grouped && shownHits.length && terms.length > 1 && !anyFull)) {
      lines.push('<p class="search-note">' + typed(function () {
        return (why === 'fault'
          ? 'Nothing documented yet describes that problem. These notes share some of its words; none is about it going wrong.'
          : why
          ? 'None of these notes matches all of that; each shares only some of its words.'
          : 'No single entry you can see matches every word, so these come closest.') +
          (absent.length ? ' Nothing documented that you can open mentions ' + absent.map(function (w) { return '“' + ui().typed(w) + '”'; }).join(' or ') + '.' : '') +
          ' If something is not working, ' + link(href('page', 'stuck'), 'Stuck? lists known problems by symptom') + '.';
      }) + '</p>');
    }

    if (r.ignored && r.ignored.length && terms.length) {
      lines.push('<p class="search-terms muted">' + typed(function () {
        return 'Searched for ' + terms.map(function (t) { return '<span class="search-word">' + ui().typed(t.word) + '</span>'; }).join(' ') +
          '<span class="sr-only">; common words were left out</span>';
      }) + '</p>');
    }
    return lines.length ? '<div class="search-remarks stack">' + lines.join('') + '</div>' : '';
  }

  // The list pages that hold a whole group, when the Almanac has one.
  var GROUP_CHECKLIST = { trophy: 'trophies', 'collectible-set': 'collectible-sets' };

  function groupLinks(g) {
    var u = ui(), s = store(), out = [];
    if (g.type === 'guide') return u.btn('All guides', { href: href('page', 'guides'), kind: 'ghost', icon: 'chev' });
    if (g.type === 'checklist') return u.btn('Track: every checklist', { href: href('page', 'track'), kind: 'ghost', icon: 'chev' });
    var cl = GROUP_CHECKLIST[g.type] && s.checklist ? s.checklist(GROUP_CHECKLIST[g.type]) : null;
    if (cl && vis().item(asItem(cl)).open) {
      out.push(u.btn('The ' + cl.title + ' checklist', { href: href('checklist', cl.key), kind: 'ghost', icon: 'track' }));
    }
    // The browse list, filtered the same way: Browse matches ?kind= against
    // an entry's kind or any of its services, as the group does, so
    // "gun shops" (services: weapons) opens the same list. A class of
    // weapon filters by ?class= instead.
    var filter = null;
    // A Progress-menu list ("Vans") opens the class its members share, or every vehicle.
    if (g.kind && (!g.menu || g.browse)) { filter = {}; filter[g.param || 'kind'] = g.browse || g.kind; }
    var name = String(g.label);
    out.push(u.btn('Browse ' + (/^[A-Z]{2,}/.test(name) ? name : name.toLowerCase()), { href: href('type', g.type, filter), kind: 'ghost', icon: 'browse' }));
    return out.join('');
  }

  // A query that names a group ("gyms", "gun shops", "trophies") is answered
  // by the group: every member the reader can see, the rest counted.
  function groupBlock(g, query) {
    var u = ui(), s = store();
    var scope = 'search:group';
    return openly(scope, function () {
      var n = int(query.gn, 12);
      var ents = [], pages = [], held = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] };
      (g.members || []).forEach(function (m) {
        if (m.kind === 'entity') { var e = s.entity(m.key); if (e) ents.push(e); return; }
        var o = m.kind === 'guide' ? s.guide(m.key) : s.checklist(m.key);
        if (!o) return;
        var v = vis().item(asItem(o), { scope: scope });
        if (v.open) pages.push({ kind: m.kind, obj: o });
        else { held.total++; held[v.reason || 'spoiler']++; held.items.push(o); }
      });
      var body = '', shown = 0;
      if (ents.length && g.sort) {
        var sorted = priceRows(ents, g.sort, scope, n);
        shown = sorted.shown;
        body = sorted.html;
      } else if (ents.length) {
        var p = paged(ents, scope, n);
        shown = p.shown.length + p.rest;
        body = (p.shown.length ? u.entityList(p.shown, { scope: scope }) : '') + u.veil(p.held, scope) +
          moreControl(p.rest, 'gn', n + 24, 24, ['more entry', 'more entries']);
      } else {
        shown = pages.length;
        body = pages.map(function (x) { return x.kind === 'guide' ? u.guideRow(x.obj) : u.checklistRow(x.obj); }).join('') + u.veil(held, scope);
      }
      var links = groupLinks(g);
      var html = '<section class="stack search-best search-group">' +
        u.sectionHead(g.label, { kicker: g.sort ? (g.sort.dir > 0 ? 'Cheapest first' : 'Most expensive first') : 'The whole list', count: (g.members || []).length }) +
        (links ? '<div class="cluster">' + links + '</div>' : '') +
        '<div class="stack">' + body + '</div></section>';
      return { html: html, shown: shown };
    });
  }

  // "cheapest garage": the members the reader may see, in the order of what they cost. A price whose note
  // is held orders nothing and says so; members without a price follow, A to Z; equal prices go by name.
  function priceRows(ents, sort, scope, n) {
    var u = ui(), s = store();
    var split = vis().split(ents, { scope: scope });
    var withV = [], without = [];
    var factIn = function (e, attr) { return (e.facts || []).filter(function (x) { return x.attribute === attr; })[0] || null; };
    split.shown.forEach(function (e) {
      // "Most expensive": the dearest figure where the entry has one, else its price, under the same rule.
      var hi = sort.high ? factIn(e, sort.high) : null;
      var hc = hi && hi.claim ? s.claim(hi.claim) : null;
      var f = hi && typeof hi.value === 'number' && (!hc || vis().claim(hc).open) ? hi : factIn(e, sort.attr);
      var c = f && f.claim ? s.claim(f.claim) : null;
      var open = f && typeof f.value === 'number' && (!c || vis().claim(c).open);
      (open ? withV : without).push({ e: e, v: open ? f.value : null, held: !!f && !open });
    });
    withV.sort(function (a, b) { return sort.dir * (a.v - b.v) || (a.e.name < b.e.name ? -1 : a.e.name > b.e.name ? 1 : 0); });
    without.sort(function (a, b) { return a.e.name < b.e.name ? -1 : a.e.name > b.e.name ? 1 : 0; });
    var all = withV.concat(without), rows = all.slice(0, n).map(function (x) {
      return {
        e: u.entityChip(x.e, { scope: scope }),
        v: x.v !== null ? esc('$' + fmt(x.v)) : x.held ? '<span class="muted">Held back at your place in the story</span>' : '<span class="muted">Not recorded</span>'
      };
    });
    var line = 'Ordered by ' + sort.what + '. ' + (withV.length ? plural(withV.length, 'has', 'have') : 'None has') + ' it recorded where you can see it' +
      (without.length ? '; ' + fmt(without.length) + ' without it follow, A to Z.' : '.');
    return {
      shown: all.length,
      html: '<p class="muted">' + esc(line) + '</p><div class="hub-vals">' + u.table([{ key: 'e', label: 'Entry', html: true }, { key: 'v', label: sort.label, html: true }], rows) + '</div>' +
        u.veil(split.held, scope) + moreControl(all.length - rows.length, 'gn', n + 24, 24, ['more entry', 'more entries'])
    };
  }

  // A tag keeps only the notes that carry it (the results and the status line).
  function tagged(hits, tag) {
    if (!tag) return hits;
    var s = store();
    return hits.filter(function (h) {
      if (h.kind !== 'claim') return false;
      var c = s.claim(h.key); return c && c.tags.indexOf(tag) >= 0;
    });
  }

  function searchResults(q, query) {
    var u = ui(), s = store();
    var tag = query.tag || null;
    var kind = query.kind && SEARCH_KINDS.some(function (k) { return k[0] === query.kind; }) ? query.kind : null;
    var r = runQuery(q);
    var hits = tagged(r.hits || [], tag);

    var out = '';
    var tagObj = tag ? s.tag(tag) : null;
    if (tag) {
      out += '<p class="muted">Notes tagged #' + esc(tagObj ? tagObj.label : tag) + ' only. ' + link(href('search', q), 'Search everything') + '</p>';
    }
    // A query that is exactly a tag gets a way to the tag's own list.
    var exact = !tag ? s.tag(String(q).trim().toLowerCase().replace(/\s+/g, '-')) : null;
    if (exact) out += '<p>' + link(href('tag', exact.key), 'Every note tagged #' + esc(exact.label) + ' (' + fmt(exact.count) + ')') + '</p>';

    var grp = r.group && !tag && !kind ? groupBlock(r.group, query) : null;

    if (!hits.length && !grp) {
      var gone = !(r.terms || []).length;
      return out + u.empty('gap', gone
        ? 'Those are all very common words. Name a thing in the game: a mission, a place, a setting.'
        : { html: u.typed(q, 'The Almanac has nothing documented on “\u0001” yet' + (tag ? ' among notes with that tag' : '') + '.') },
        { action: (readsAsProblem(q) ? stuckLink() : '') +
          u.btn('Browse instead', { href: href('page', 'browse'), kind: 'ghost', icon: 'browse' }) +
          (readsAsProblem(q) ? '' : stuckLink('Stuck? Known problems')) +
          (gone ? '' : u.btn('Tell us it is missing', { href: ASK_ISSUE, kind: 'ghost', icon: 'gap' })) });
    }

    // Visibility, once per hit, in rank order.
    var views = [];
    hits.forEach(function (h) { var v = hitView(h, r.terms || []); if (v) views.push({ h: h, obj: v.obj, open: v.open, partial: v.partial }); });
    var shownHits = views.filter(function (x) { return x.open || x.partial; });

    var by = {};
    SEARCH_KINDS.forEach(function (k) { by[k[0]] = []; });
    var total = 0;
    views.forEach(function (x) { if (by[x.h.kind]) { by[x.h.kind].push(x.h.key); total++; } });
    // total is keptCount(hits, r.terms), held results included; the tabs and the status line count what may be opened.

    // A tab counts what this reader may open (D-094); a section whose results are all held has no tab,
    // and the All view's groups still give it its veil, so it is counted, not hidden.
    var openBy = {}, openTotal = 0;
    shownHits.forEach(function (x) { if (by[x.h.kind]) { openBy[x.h.kind] = (openBy[x.h.kind] || 0) + 1; openTotal++; } });
    var tabItems = [{ key: 'all', label: 'All', count: openTotal, href: href('search', q, { tag: tag }) }];
    SEARCH_KINDS.forEach(function (k) {
      if (openBy[k[0]] || k[0] === kind) tabItems.push({ key: k[0], label: k[1], count: openBy[k[0]] || 0, href: href('search', q, { tag: tag, kind: k[0] }) });
    });

    // The best match, chosen as below, so the remarks can name an open question.
    var firstLead = (!grp || r.group.afterBest) ? shownHits.filter(function (x) {
      return x.open && x.h.kind !== 'source' && x.h.kind !== 'dispute' && x.h.kind !== 'page';
    })[0] || null : null;
    out += searchRemarks(r, shownHits, !!(grp && grp.shown), firstLead);
    // A page among the first three results is offered above them ("did the
    // update change X": Game updates; "mission won't start": that symptom on
    // Stuck?). A specific Stuck? page stands in for the general link. A page
    // that answers the kind of question asked (store: `answers`) ranks just
    // below the first three and is offered from the first five.
    var offered = !tag && !kind ? shownHits.slice(0, 5).filter(function (x, i) {
      return x.h.kind === 'page' && x.open && (i < 3 || !!x.h.answers);
    }) : [];
    var dest = offered.map(function (x) {
      return u.btn(x.obj.title, { href: VCA.href.apply(null, x.obj.route), kind: 'ghost', icon: 'chev' });
    });
    var stuckOffered = offered.some(function (x) { return /^stuck:/.test(x.h.key); });
    if (readsAsProblem(q) && !tag && !stuckOffered) dest.push(stuckLink());
    if (dest.length) out += '<div class="cluster search-dest">' + dest.join('') + '</div>';

    if (!shownHits.length && !(grp && grp.shown)) {
      out += u.empty('held', 'Everything that matches is held back by your settings. Each group below says why.',
        { action: { label: 'Change what I see', href: href('page', 'me'), kind: 'ghost' } });
    }

    // On a narrow screen All, Entries, Notes and Guides stay and the rest fold under More.
    if (tabItems.length > 1) out += u.tabs(tabItems, kind || 'all', { keep: ['all', 'entity', 'claim', 'guide'], over: 4 });

    if (kind) {
      if (!by[kind].length) return out + u.empty('none', 'None of that kind match.');
      return out + searchGroup(kind, by[kind], q, query, true);
    }

    // Answer first: the strongest open hit, then the groups, ordered by
    // where their first visible result ranks.
    // A group answers the question by itself; its members are not repeated.
    var best = { html: '', used: {} };
    if ((!grp || r.group.afterBest) && !weakPage(r, shownHits, !!(grp && grp.shown))) {
      var lead = shownHits.filter(function (x) {
        return x.open && x.h.kind !== 'source' && x.h.kind !== 'dispute' && offered.indexOf(x) < 0 &&
          !(grp && (r.group.members || []).some(function (m) { return m.kind === x.h.kind && m.key === x.h.key; }));
      })[0] || null;
      best = bestMatch(lead, shownHits, r);
    }
    if (grp) {
      best.html += grp.html;
      (r.group.members || []).forEach(function (m) { best.used[m.kind + ' ' + m.key] = true; });
    }
    out += best.html;

    var firstShown = {};
    views.forEach(function (x, i) { if ((x.open || x.partial) && firstShown[x.h.kind] === undefined) firstShown[x.h.kind] = i; });
    offered.forEach(function (x) { best.used['page ' + x.h.key] = true; });
    var order = SEARCH_KINDS.map(function (k) { return k[0]; }).filter(function (k) {
      by[k] = by[k].filter(function (key) { return !best.used[k + ' ' + key]; });
      return by[k].length;
    });
    order.sort(function (a, b) {
      var fa = firstShown[a] === undefined ? 1e9 : firstShown[a];
      var fb = firstShown[b] === undefined ? 1e9 : firstShown[b];
      return fa - fb;
    });
    out += order.map(function (k) { return searchGroup(k, by[k], q, query, false); }).join('');
    return out;
  }

  function tagListing(tag, query) {
    var u = ui(), s = store();
    var t = s.tag(tag);
    var claims = s.claims({ tag: tag });
    if (!t || !claims.length) return u.empty('none', 'No notes carry the tag #' + tag + '.', { action: { label: 'Popular tags', href: href('search') } });
    return section(u.sectionHead('Notes tagged #' + t.label, { count: claims.length }) +
      claimsPaged(claims, 'tag:' + tag, int(query.n, PAGE), PAGE, { card: { showEntities: true } }));
  }

  function searchLanding() {
    var u = ui(), s = store();
    var tags = s.tags().filter(function (t) { return t.count > 0; }).slice(0, 40);
    var quick = [
      ['Browse everything', 'browse', 'browse'], ['Glossary', 'glossary', 'term'], ['Disputes', 'disputes', 'unsure'],
      ['Patches', 'patches', 'patch'], ['Sources', 'sources', 'method']
    ].map(function (x) { return u.btn(x[0], { href: href('page', x[1]), kind: 'ghost', icon: x[2] }); }).join('');
    return section(u.sectionHead('Popular tags', { count: tags.length || null }) +
      (tags.length ? '<p class="cluster">' + tags.map(function (t) {
        return '<a href="' + esc(href('tag', t.key)) + '">#' + esc(t.label) + ' <span class="muted">' + esc(fmt(t.count)) + '</span></a>';
      }).join('') + '</p>' : u.empty('gap', 'No tags documented yet.'))) +
      section(u.sectionHead('Or go to') + '<nav class="cluster" aria-label="Quick links">' + quick + '</nav>');
  }

  // The search index is on its way (round ten: fetched when the reader opens
  // search, not before). A search typed meanwhile waits for it and says so;
  // the results replace this line when it is ready (whenReady below).
  function indexComing() {
    var s = store();
    return typeof s.searchLoading === 'function' && s.searchLoading();
  }
  var COMING = 'Getting search ready…';

  function resultsFor(q, query) {
    if (q && indexComing()) return '<p class="search-note" data-search-wait="1">' + esc(COMING) + '</p>';
    if (q) return searchResults(q, query);
    if (query.tag) return tagListing(query.tag, query);
    return searchLanding();
  }

  // How many results the page lists: the hits hitView keeps that the reader
  // may open, of the kinds the tabs count (the All tab's figure).
  function keptCount(hits, terms) {
    var kinds = {};
    SEARCH_KINDS.forEach(function (k) { kinds[k[0]] = true; });
    return hits.filter(function (h) { var v = kinds[h.kind] && hitView(h, terms); return v && (v.open || v.partial); }).length;
  }
  function heldCount(hits, terms) {
    var kinds = {};
    SEARCH_KINDS.forEach(function (k) { kinds[k[0]] = true; });
    return hits.filter(function (h) { var v = kinds[h.kind] && hitView(h, terms); return v && !v.open && !v.partial; }).length;
  }

  // statusText(q, query, asHtml): with asHtml, the line as HTML, the
  // reader's words printed as typed (ui.typed); without, plain text for the
  // live region's textContent, which no redactor reads.
  function statusText(q, query, asHtml) {
    var line = statusLine(q, query);
    return asHtml ? ui().typed(q, line) : line.split('\u0001').join(q);
  }
  function statusLine(q, query) {
    if (!q) return '';
    if (indexComing()) return COMING;
    // The count the tabs give (All): a hit the held-name rule takes off the
    // page is not counted here either.
    var r = runQuery(q), n = keptCount(tagged(r.hits || [], query.tag || null), r.terms || []);
    if (n) return plural(n, 'result') + ' for \u0001';
    var held = heldCount(tagged(r.hits || [], query.tag || null), r.terms || []);
    return held ? 'Everything for \u0001 is held back by your settings (' + plural(held, 'result') + ')' : 'Nothing documented yet for \u0001';
  }

  function searchPage(params, query) {
    var u = ui();
    query = query || {};
    var q = String(query.q || '').trim();
    var form = '<form role="search" data-submit="search">' + typed(function () {
      return u.field({
        type: 'search', name: 'q', label: 'Search the Almanac', value: q,
        placeholder: 'Missions, weapons, settings, tips…', input: 'search-live'
      });
    }) + '</form>';
    var title = q ? 'Search: ' + q : query.tag ? 'Tag: #' + query.tag : 'Search';
    // Once there is a question the answer is what the reader came for: no lede and a smaller heading, so the
    // box and the first result are in the first screen at 320 (UX-019). The lede is for the empty page.
    var html = (q ? u.pageHead('Search') : u.pageHead('Search', { kicker: 'Find', lede: 'Ask the way you would ask a friend. Anything held back by your settings is counted, not shown.' })) +
      form + '<p id="search-status" class="sr-only" aria-live="polite">' + statusText(q, query, true) + '</p>' +
      '<div id="search-results" class="stack">' + resultsFor(q, query) + '</div>';
    return {
      title: title,
      html: q ? '<div class="page page-asked stack">' + html + '</div>' : page(html),
      after: function (root) {
        var s = store();
        if (typeof s.searchIntent === 'function') s.searchIntent();
        if (q) whenReady(q, query);
        if (q || query.tag) return;
        var input = root && root.querySelector ? root.querySelector('form[data-submit="search"] [name="q"]') : null;
        if (input && document.activeElement !== input) {
          try { input.focus({ preventScroll: true }); } catch (err) { /* not focusable yet */ }
        }
      }
    };
  }

  /* ================================================================
     Acts
     ================================================================ */

  function currentAddress() {
    if (VCA.parseHash) return VCA.parseHash(window.location.hash);
    return { path: '/', query: {} };
  }

  // "Show more": the current page with a changed query, read from the
  // address bar (live typing updates it without a render).
  act('search-more', function (el, ev, d) {
    if (!d || !d.param) return;
    var cur = currentAddress();
    var patch = {};
    patch[d.param] = d.value;
    var hash = VCA.buildHash ? VCA.buildHash(cur.path, withQ(cur.query, patch)) : null;
    if (hash && VCA.go) VCA.go(hash, { replace: true, keepScroll: true });
    else if (VCA.setQuery) VCA.setQuery(patch);
  });

  act('search', function (form) {
    var input = form && form.querySelector ? form.querySelector('[name="q"]') : null;
    var v = input ? input.value.trim() : '';
    if (input) input.blur(); // let the phone keyboard close to show results
    var cur = currentAddress();
    if (cur.path === '/search') {
      VCA.go(href('search', v, { tag: cur.query.tag, kind: cur.query.kind }), { replace: true });
    } else {
      VCA.go(href('search', v));
    }
  });

  // The results region and the spoken status, for q.
  function fillResults(q, query) {
    var region = document.getElementById('search-results');
    if (!region) return false;
    region.innerHTML = resultsFor(q, query);
    var status = document.getElementById('search-status');
    if (status) status.textContent = statusText(q, query);
    return true;
  }
  // A search shown while the index was on its way: show its results when the
  // index is ready, if the reader is still on that search.
  function whenReady(q, query) {
    var s = store();
    var refill = function () {
      var cur = currentAddress();
      if (cur.path !== '/search' || String(cur.query.q || '').trim() !== q) return;
      fillResults(q, withQ(cur.query, {}));
    };
    if (indexComing()) s.whenSearchReady(refill);
    // The re-ranker on its way (D-051): the words' order is shown meanwhile,
    // and the search on screen is drawn again in the model's order when it
    // is here (once, whatever was typed meanwhile).
    if (!rankRefill && typeof s.rankInfo === 'function' && !s.rankInfo().ready && typeof s.whenRankReady === 'function') {
      rankRefill = true;
      s.whenRankReady(function () {
        rankRefill = false;
        var cur = currentAddress(), cq = String(cur.query.q || '').trim();
        if (cur.path !== '/search' || !cq || indexComing()) return;
        fillResults(cq, withQ(cur.query, {}));
      });
    }
  }
  var rankRefill = false;

  // Live results while typing: only the results region is replaced, so the
  // field keeps focus and caret. The address follows along without a render.
  // The first key also starts the index on its way, if it is not already.
  var liveTimer = null;
  act('search-live', function (el) {
    var s = store();
    if (typeof s.searchIntent === 'function') s.searchIntent();
    window.clearTimeout(liveTimer);
    liveTimer = window.setTimeout(function () {
      if (!document.body.contains(el)) return;
      var cur = currentAddress();
      if (cur.path !== '/search') return;
      var q = String(el.value || '').trim();
      var query = withQ(cur.query, { q: q || null, n: null });
      if (!fillResults(q, query)) return;
      try { window.history.replaceState(null, '', href('search', q, { tag: query.tag, kind: query.kind })); } catch (err) { /* file:// quirks */ }
      document.title = (q ? 'Search: ' + q : 'Search') + ' · Vice City Almanac';
      if (q) whenReady(q, query);
    }, 220);
  });

  /* ================================================================
     Routes
     ================================================================ */

  route('/search', searchPage);
})();
