/* Vice City Almanac · app.js
 *
 * The core: hash router, shell wiring, sheets, toasts and one delegated
 * event listener per event type. Loaded last. Views register themselves
 * with VCA.route() before this file boots the first render.
 *
 * See blueprint/03-frontend-contract.md.
 */
(function () {
  'use strict';

  var VCA = (window.VCA = window.VCA || {});
  var doc = document;
  var SITE = 'Vice City Almanac';

  /* ---------- registries (views call these while loading) ---------- */

  // VCA.route and VCA.act are defined in store.js so views can register
  // while loading; this file only reads what they registered.
  var routes = VCA._routes;
  var acts = VCA._acts;

  /* ---------- reading the address ---------- */

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (err) { return s; }
  }

  function parseHash(hash) {
    var h = (hash || '').replace(/^#/, '');
    if (!h || h.charAt(0) !== '/') h = '/';
    var qi = h.indexOf('?');
    var path = qi < 0 ? h : h.slice(0, qi);
    var query = {};
    if (qi >= 0) {
      h.slice(qi + 1).split('&').forEach(function (pair) {
        if (!pair) return;
        var eq = pair.indexOf('=');
        var k = safeDecode(eq < 0 ? pair : pair.slice(0, eq));
        var v = eq < 0 ? '' : safeDecode(pair.slice(eq + 1).replace(/\+/g, ' '));
        query[k] = v;
      });
    }
    return { path: path.length > 1 ? path.replace(/\/+$/, '') : path, query: query };
  }

  function buildHash(path, query) {
    var parts = [];
    Object.keys(query || {}).forEach(function (k) {
      var v = query[k];
      if (v === null || v === undefined || v === '') return;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    });
    return '#' + path + (parts.length ? '?' + parts.join('&') : '');
  }

  function match(path) {
    for (var i = 0; i < routes.length; i++) {
      var m = routes[i].regex.exec(path);
      if (!m) continue;
      var params = {};
      routes[i].keys.forEach(function (k, j) { params[k] = m[j + 1] === undefined ? null : safeDecode(m[j + 1]); });
      return { route: routes[i], params: params };
    }
    return null;
  }

  /* ---------- which dock place a path belongs to ---------- */

  var NAV = [
    ['home', ['/']],
    ['search', ['/search']],
    ['track', ['/track', '/before', '/catch-up', '/chapter']],
    // The reader's own section (D-091): Today, place and settings, setup.
    ['you', ['/today', '/me', '/start']],
    ['browse', ['/browse', '/stuck', '/e', '/c', '/topic', '/glossary', '/guides', '/pulse', '/disputes', '/changes', '/patches', '/sources', '/lab', '/about']]
  ];

  function navPlace(path) {
    for (var i = 0; i < NAV.length; i++) {
      var prefixes = NAV[i][1];
      for (var j = 0; j < prefixes.length; j++) {
        var p = prefixes[j];
        if (p === '/' ? path === '/' : (path === p || path.indexOf(p + '/') === 0)) return NAV[i][0];
      }
    }
    return null;
  }

  /* ---------- rendering ---------- */

  var outlet = null;
  var current = { path: null, query: {}, hash: null };
  var scrollMemory = Object.create(null);
  var navByLink = false;
  var firstRender = true;

  function fallbackPage(title, message) {
    var ui = VCA.ui || {};
    var esc = ui.esc || function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
    var head = ui.pageHead ? ui.pageHead(title, {}) : '<h1>' + esc(title) + '</h1>';
    var body = ui.empty ? ui.empty('none', message, { action: { label: 'Go to the front page', href: '#/' } })
      : '<p>' + esc(message) + '</p><p><a href="#/">Go to the front page</a></p>';
    return { title: title, html: '<div class="page">' + head + body + '</div>' };
  }

  function resolve(path, query) {
    if (!VCA.store || !VCA.store.ready) {
      return fallbackPage('The knowledge base did not load',
        'The data file (js/kb.js) is missing or empty. If you are running a local copy, build it with: python tools/build.py');
    }
    var m = match(path);
    if (!m) return fallbackPage('No such page', 'Nothing lives at this address. It may have been renamed.');
    try {
      var out = m.route.handler(m.params, query);
      if (typeof out === 'string') out = { title: '', html: out };
      if (!out || typeof out.html !== 'string') return fallbackPage('No such page', 'This page had nothing to show.');
      return out;
    } catch (err) {
      if (window.console) console.error(err);
      return fallbackPage('Something broke on this page',
        'The page could not be drawn. The rest of the Almanac still works. (' + (err && err.message ? err.message : 'unknown error') + ')');
    }
  }

  /* A link may say where its reader should be once the page it leads to is
     drawn (interface contract, C6):
       data-land="here"   the same page, drawn again where the reader is: a tab,
                          "more notes here", a sort, any link that changes what
                          is under the reader's thumb and nothing above it
       data-land="<id>"   the element with that id is brought to the top: a
                          section's heading. The id is made from its place
                          (P10), never from a key.
     Without the attribute a link opens its page at the top, as before.
     VCA.go(hash, { land: ... }) says the same for a control that is not a link.
     The instruction holds for the address it was given with and for the next
     drawing only; "here" holds only when that address is the same page. */
  var landNext = null;
  function sameAddress(a, b) {
    var pa = parseHash(a), pb = parseHash(b);
    return buildHash(pa.path, pa.query) === buildHash(pb.path, pb.query);
  }
  // landFor(note, liveHash, leavingPath) → 'here', an id, or null (open at the top).
  function landFor(note, liveHash, leavingPath) {
    if (!note || typeof note.land !== 'string' || !note.land || typeof note.hash !== 'string') return null;
    if (!sameAddress(note.hash, liveHash)) return null;
    if (note.land === 'here') return parseHash(liveHash).path === leavingPath ? 'here' : null;
    return /^[A-Za-z][\w-]*$/.test(note.land) ? note.land : null;
  }
  function landOn(id) {
    var t = doc.getElementById(id);
    if (!t || !outlet.contains(t)) return false;
    // What the reader is landed on may stand in a fold: open it first.
    for (var f = t.closest('details:not([open])'); f; f = f.parentElement && f.parentElement.closest('details:not([open])')) f.open = true;
    (t.closest('.shead') || t).scrollIntoView({ block: 'start', behavior: 'auto' });
    if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
    t.focus({ preventScroll: true });
    return true;
  }
  VCA.land = { decide: landFor };

  function foldText(d) {
    var sm = d.querySelector('summary');
    return sm ? sm.textContent.replace(/\d+/g, '#').trim() : '';
  }

  function render(opts) {
    opts = opts || {};
    var parsed = parseHash(window.location.hash);
    var leaving = current.hash;
    if (leaving && !opts.keepScroll) scrollMemory[leaving] = window.scrollY;
    var land = landFor(landNext, window.location.hash, current.path);
    landNext = null;

    // Remember what had focus so a re-render (ticking a box) does not lose it.
    var focusSel = null;
    if (opts.keepScroll && doc.activeElement && outlet.contains(doc.activeElement)) {
      focusSel = focusSelector(doc.activeElement);
    }
    var y = window.scrollY;

    // A re-render in place (a tick) keeps open folds open: otherwise the
    // reader's place inside a folded group closes under them. Matched by
    // position and summary text, so a changed page does not open the wrong one.
    var openFolds = [];
    if ((opts.keepScroll || land === 'here') && parsed.path === current.path) {
      Array.prototype.forEach.call(outlet.querySelectorAll('details'), function (d, i) {
        if (d.open) openFolds.push({ i: i, text: foldText(d) });
      });
    }

    // Leaving a page settles its ticks: rows ticked there may move next time.
    if (parsed.path !== current.path && VCA.ui && VCA.ui.clearPins) VCA.ui.clearPins();

    var page = resolve(parsed.path, parsed.query);
    current = { path: parsed.path, query: parsed.query, hash: window.location.hash };

    outlet.innerHTML = page.html;
    doc.title = page.title ? page.title + ' · ' + SITE : SITE;
    setNav(navPlace(parsed.path));
    bindShell();

    // A page's after() hook returns true when it has placed the reader itself
    // (scrolled to a note and given it focus): the router then leaves the
    // scroll alone on a fresh visit.
    var landed = false;
    if (typeof page.after === 'function') {
      try { landed = page.after(outlet) === true; } catch (err) { if (window.console) console.error(err); }
    }

    if (openFolds.length) {
      var all = outlet.querySelectorAll('details');
      openFolds.forEach(function (f) {
        var d = all[f.i];
        if (d && foldText(d) === f.text) d.open = true;
      });
    }

    if (opts.keepScroll) {
      window.scrollTo(0, y);
      if (focusSel) {
        var again = outlet.querySelector(focusSel);
        if (again) again.focus({ preventScroll: true });
      }
    } else if (land === 'here') {
      window.scrollTo(0, y);
      var pressed = Array.prototype.filter.call(outlet.querySelectorAll('a[data-land="here"]'), function (a) {
        return sameAddress(a.getAttribute('href') || '', current.hash);
      })[0];
      if (pressed) pressed.focus({ preventScroll: true });
    } else if (land && landOn(land)) {
      // placed on the heading the link named
    } else if (!navByLink && !firstRender && scrollMemory[current.hash] !== undefined) {
      window.scrollTo(0, scrollMemory[current.hash]); // back or forward
    } else if (!landed) {
      window.scrollTo(0, 0);
      if (!firstRender) outlet.focus({ preventScroll: true });
    }
    navByLink = false;
    firstRender = false;
  }

  // A selector that will find "the same" control after the outlet is redrawn.
  function focusSelector(el) {
    if (el.id) return '#' + cssEscape(el.id);
    var d = el.dataset || {};
    if (!d.act) return null;
    var sel = '[data-act="' + d.act + '"]';
    ['item', 'state', 'scope', 'group', 'value', 'key', 'claim'].forEach(function (k) {
      if (d[k] !== undefined) sel += '[data-' + k + '="' + String(d[k]).replace(/"/g, '\\"') + '"]';
    });
    return sel;
  }

  function cssEscape(s) {
    return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  VCA.rerender = function (opts) { render(opts || { keepScroll: true }); };

  VCA.go = function (hash, opts) {
    if (hash.charAt(0) !== '#') hash = '#' + hash;
    navByLink = true;
    landNext = opts && opts.land ? { hash: hash, land: opts.land } : null;
    if (opts && opts.replace) {
      window.history.replaceState(null, '', hash);
      render(opts.keepScroll ? { keepScroll: true } : {});
    } else if (window.location.hash === hash) {
      render({});
    } else {
      window.location.hash = hash; // fires hashchange
    }
  };

  VCA.current = function () { return { path: current.path, query: Object.assign({}, current.query) }; };

  // Change query parameters on the current page without adding history.
  VCA.setQuery = function (patch, opts) {
    // Start from the live address, not the last render: a view may have
    // rewritten the query itself (search-as-you-type, "show more").
    var live = parseHash(window.location.hash);
    var q = Object.assign({}, live.path === current.path ? live.query : current.query, patch || {});
    window.history.replaceState(null, '', buildHash(current.path, q));
    render(opts || { keepScroll: true });
  };

  // Record a change to the query that the page has already drawn for itself
  // (a find box that redraws its own list): the address changes and nothing
  // renders. The router's memory moves with it, so a chip pressed next starts
  // from the same query, and Back returns to the same scroll.
  VCA.noteQuery = function (patch) {
    var live = parseHash(window.location.hash);
    if (live.path !== current.path) return;
    var hash = buildHash(current.path, Object.assign({}, live.query, patch || {}));
    try { window.history.replaceState(null, '', hash); } catch (err) { return; }
    if (current.hash && scrollMemory[current.hash] !== undefined) scrollMemory[hash] = scrollMemory[current.hash];
    current = { path: current.path, query: parseHash(hash).query, hash: window.location.hash };
  };

  /* ---------- the shell: dock, position tile, edition line, theme ---------- */

  function setNav(place) {
    doc.querySelectorAll('[data-nav]').forEach(function (a) {
      if (a.getAttribute('data-nav') === place) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function shortDate(iso) {
    if (!iso) return '';
    var p = iso.split('-');
    return Number(p[2]) + ' ' + MONTHS[Number(p[1]) - 1] + ' ' + p[0];
  }

  function shellValues() {
    var p = VCA.profile.get(), set = VCA.profile.isSet();
    // With no place set the tile says what pressing it does, not "Ch –".
    var chapter = !set ? 'Start' : p.stage === 'before' ? '0' : p.stage === 'finished' ? '✓' : String(p.chapter);
    var chapterLabel = !set ? 'Position not set' : p.stage === 'before' ? 'Not started yet'
      : p.stage === 'finished' ? 'Story finished' : 'Chapter ' + p.chapter + ' of 5';
    var meta = VCA.store ? VCA.store.meta : {};
    return {
      'you-chapter': chapter,
      'you-chapter-word': set ? 'Ch' : '',
      'you-chapter-label': chapterLabel,
      'you-ceiling': '≤' + p.ceiling,
      'you-ceiling-label': 'Spoilers ahead of you up to grade ' + p.ceiling,
      'you-label': chapterLabel + ', spoilers ahead of you up to grade ' + p.ceiling,
      'edition': meta.dataAsOf ? 'Edition of ' + shortDate(meta.dataAsOf) : 'Edition not built',
      'data-as-of': meta.dataAsOf ? shortDate(meta.dataAsOf) : ''
    };
  }

  // Any element with data-bind="name" gets its text from here; with
  // data-bind-label="name" its aria-label. Works in the shell and in views.
  function bindShell() {
    var v = shellValues();
    doc.querySelectorAll('[data-bind]').forEach(function (el) {
      var k = el.getAttribute('data-bind');
      if (v[k] !== undefined) el.textContent = v[k];
    });
    doc.querySelectorAll('[data-bind-label]').forEach(function (el) {
      var k = el.getAttribute('data-bind-label');
      if (v[k] !== undefined) el.setAttribute('aria-label', v[k]);
    });
    // You opens Today once a place is set, and place and settings before.
    var you = doc.querySelector('[data-nav="you"]');
    if (you && VCA.href) you.setAttribute('href', VCA.href('page', VCA.profile.isSet() ? 'today' : 'me'));
  }

  // "system" follows the device: light only when the device asks for light,
  // dark when it asks for dark or states no preference (overseer ruling).
  var systemLight = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function applyTheme() {
    var t = VCA.profile.get().theme;
    if (t === 'system') t = systemLight && systemLight.matches ? 'light' : 'dark';
    doc.documentElement.setAttribute('data-theme', t);
    doc.documentElement.setAttribute('data-platform', VCA.profile.get().platform);
  }

  /* ---------- sheet (modal bottom sheet / dialog) ---------- */

  var sheetEl = null, sheetReturn = null, sheetOnClose = null, sheetPushed = false, sheetRedraw = null;

  // After a tick or a peek inside an open sheet, redraw the sheet, not the page.
  function redrawAfter(el, ev, d) {
    if (VCA.sheet.isOpen() && VCA.sheet.body() && VCA.sheet.body().contains(el)) {
      if (sheetRedraw) { sheetRedraw(VCA.sheet.body(), el, d); return; }
      if (acts['sheet-redraw']) { acts['sheet-redraw'](el, ev, d); return; }
    }
    render({ keepScroll: true });
  }

  function focusable(root) {
    return Array.prototype.filter.call(
      root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'),
      function (el) { return el.offsetParent !== null || el === doc.activeElement; });
  }

  VCA.sheet = {
    open: function (opts) {
      // Boot finds the element; a sheet opened before boot (the smoke
      // harness, which never boots) looks it up itself.
      if (!sheetEl) sheetEl = doc.getElementById('sheet');
      if (!sheetEl) return;
      opts = opts || {};
      var title = sheetEl.querySelector('[data-sheet-title]'), body = sheetEl.querySelector('[data-sheet-body]');
      if (title) title.textContent = opts.title || '';
      if (body) body.innerHTML = opts.html || '';
      sheetReturn = doc.activeElement;
      sheetOnClose = opts.onClose || null;
      sheetRedraw = opts.redraw || null;
      clearToast();
      unsavedDraw();
      sheetEl.hidden = false;
      // The Back button closes the sheet instead of leaving the page.
      try { window.history.pushState({ vcaSheet: true }, ''); sheetPushed = true; } catch (err) { sheetPushed = false; }
      sheetEl.setAttribute('data-open', 'true');
      // A sheet starts at its first line, wherever the last one was left.
      if (body) body.scrollTop = 0;
      doc.documentElement.setAttribute('data-sheet-open', 'true');
      var first = body ? focusable(body)[0] : null;
      (first || sheetEl.querySelector('[data-act="sheet-close"]') || sheetEl).focus({ preventScroll: true });
    },
    close: function (fromHistory) {
      if (!sheetEl || sheetEl.hidden) return;
      if (sheetPushed && !fromHistory) { sheetPushed = false; window.history.back(); }
      sheetPushed = false;
      sheetEl.hidden = true;
      sheetEl.removeAttribute('data-open');
      sheetSaid('');
      doc.documentElement.removeAttribute('data-sheet-open');
      var cb = sheetOnClose;
      sheetOnClose = null;
      sheetRedraw = null;
      if (sheetReturn && doc.contains(sheetReturn)) sheetReturn.focus({ preventScroll: true });
      sheetReturn = null;
      if (cb) cb();
      // UX-107: what a closed sheet said is not kept in the page, hidden,
      // under whatever profile comes next (a bell's mission, a backup's
      // text). Emptied once onClose has run, and only if that did not open
      // another sheet. The sheet has no closing transition: hidden is set
      // above, so nothing is drawn empty.
      if (sheetEl.hidden) {
        var t = sheetEl.querySelector('[data-sheet-title]'), bd = sheetEl.querySelector('[data-sheet-body]');
        if (t) t.textContent = '';
        if (bd) bd.innerHTML = '';
      }
    },
    isOpen: function () { return !!sheetEl && !sheetEl.hidden; },
    // A closed sheet has no body to read or draw into.
    body: function () { return sheetEl && !sheetEl.hidden ? sheetEl.querySelector('[data-sheet-body]') : null; }
  };

  /* ---------- toast ---------- */

  var toastEl = null, toastTimer = null, toastUndo = null, saidTimer = null;

  // A toast goes; the notice that storage is refused (below) stays.
  function dropToast() {
    Array.prototype.slice.call(toastEl.childNodes || []).forEach(function (n) { if (n !== stayEl) toastEl.removeChild(n); });
  }

  // UX-113: the browser refuses to store the profile (private browsing, a
  // full quota, storage blocked). The profile goes on in memory, and every
  // press reads as saved, so the first refusal in a visit is said where the
  // reader is: a notice in the toast region that does not time out, kept
  // when a toast comes and goes, until the reader dismisses it. While a
  // sheet is open the same words stand at the sheet's foot (no toast stands
  // over a sheet, UX-076). Said once a visit, never at each press; You
  // keeps its own line. It reads the profile's isPersisted() after each
  // change (every write that notifies), and once at boot (the visit's own
  // write at load notifies no one).
  var stayEl = null, unsaved = { raised: 0, standing: false };
  var UNSAVED = 'Not saved: this browser is refusing to store your progress. It will last until you close this page.';
  function unsavedNode(tag, cls) {
    var box = doc.createElement(tag);
    box.className = cls;
    var msg = doc.createElement('span');
    msg.className = 'toast__msg';
    msg.textContent = UNSAVED + ' ';
    var a = doc.createElement('a');
    a.href = VCA.href('page', 'me');
    a.textContent = 'Why, and how to keep a copy';
    msg.appendChild(a);
    box.appendChild(msg);
    var b = doc.createElement('button');
    b.type = 'button';
    b.className = 'toast__undo';
    b.setAttribute('data-act', 'unsaved-dismiss');
    b.textContent = 'Dismiss';
    box.appendChild(b);
    return box;
  }
  function unsavedDraw() {
    if (!toastEl) toastEl = doc.getElementById('toast');
    if (stayEl && !unsaved.standing) { if (stayEl.parentNode) stayEl.parentNode.removeChild(stayEl); stayEl = null; }
    if (toastEl && !stayEl && unsaved.standing) {
      stayEl = unsavedNode('div', 'toast toast--stay');
      toastEl.insertBefore(stayEl, toastEl.firstChild || null);
    }
    var panel = sheetEl ? sheetEl.querySelector('.sheet-panel') : null;
    var line = panel ? panel.querySelector('.sheet-stay') : null;
    if (line && !unsaved.standing) line.parentNode.removeChild(line);
    if (panel && !line && unsaved.standing) panel.appendChild(unsavedNode('p', 'sheet-said sheet-stay'));
  }
  function unsavedCheck() {
    if (unsaved.raised || !VCA.profile.isPersisted || VCA.profile.isPersisted()) return false;
    unsaved.raised++;
    unsaved.standing = true;
    unsavedDraw();
    return true;
  }
  VCA.profile.onChange(function () { unsavedCheck(); });
  VCA.unsaved = {
    check: unsavedCheck,
    raised: function () { return unsaved.raised; },
    standing: function () { return unsaved.standing; },
    // The smoke harness: a fresh visit.
    reset: function () { unsaved.raised = 0; unsaved.standing = false; unsavedDraw(); }
  };

  // No toast stands over an open sheet (UX-076): its words go to a line at
  // the sheet's foot, in the flow and over nothing, with no undo there. An
  // answer in a sheet shows its state in place and can be changed in place;
  // the closing bell carries its own undo of the move.
  function clearToast() {
    if (!toastEl) return;
    window.clearTimeout(toastTimer);
    dropToast();
    toastUndo = null;
  }
  function sheetSaid(text) {
    var panel = sheetEl ? sheetEl.querySelector('.sheet-panel') : null;
    var p = panel ? panel.querySelector('.sheet-said') : null;
    if (!p && panel && text) {
      p = doc.createElement('p');
      p.className = 'sheet-said';
      p.setAttribute('role', 'status');
      panel.appendChild(p);
    }
    if (!p) return;
    window.clearTimeout(saidTimer);
    p.textContent = text || '';
    p.hidden = !text;
    if (text) saidTimer = window.setTimeout(function () { p.textContent = ''; p.hidden = true; }, 3500);
  }

  VCA.toast = function (message, opts) {
    if (!toastEl) return;
    if (VCA.sheet.isOpen()) { clearToast(); sheetSaid(message); return; }
    opts = opts || {};
    window.clearTimeout(toastTimer);
    toastUndo = opts.undo || null;
    dropToast();
    var box = doc.createElement('div');
    box.className = 'toast';
    var msg = doc.createElement('span');
    msg.className = 'toast__msg';
    msg.textContent = message;
    box.appendChild(msg);
    if (toastUndo) {
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = 'toast__undo';
      b.setAttribute('data-act', 'toast-undo');
      b.textContent = opts.undoLabel || 'Undo';
      box.appendChild(b);
    }
    // opts.go: { label, href }, a page the message points at (UX-103:
    // Catch up, after a move that brought earlier answers back).
    if (opts.go && opts.go.href) {
      var g = doc.createElement('button');
      g.type = 'button';
      g.className = 'toast__undo';
      g.setAttribute('data-act', 'toast-go');
      g.setAttribute('data-href', opts.go.href);
      g.textContent = opts.go.label || 'Open';
      box.appendChild(g);
    }
    toastEl.appendChild(box);
    toastTimer = window.setTimeout(function () { dropToast(); toastUndo = null; }, opts.ms || (toastUndo ? 6000 : 3500));
  };
  VCA.toast.clear = clearToast;

  // UX-105: another tab reset or restored the profile. What stands over
  // the page was said under the profile it replaced: an open sheet (the
  // closing bell names a mission and things that profile held back, and its
  // answers and its undo would write into the new one) and a toast with its
  // undo. Both go before the page is drawn again, and so do the rows held
  // in place after a tick (ui pins): they hold the order of a list under the
  // profile that was replaced. An ordinary change from another tab (a tick,
  // a star, a move, a limit) leaves all three standing.
  // Says whether it dropped anything.
  function dropStanding(what) {
    if (!(what && what.external && what.replaced)) return false;
    if (VCA.sheet.isOpen()) VCA.sheet.close();
    if (VCA.toast.clear) VCA.toast.clear();
    if (VCA.ui && VCA.ui.clearPins) VCA.ui.clearPins();
    return true;
  }
  VCA.dropStanding = dropStanding;

  /* ---------- a newer edition ---------- */

  // A page left open keeps the edition it loaded, and nothing on it says so.
  // edition.json (GENERATED by tools/build.py) names what the site serves
  // now: the data digest the export also carries, and a digest of the page,
  // its scripts and its styles. The page knows which edition it is: its data
  // from the export, the rest from the `vca-edition` meta tag the same build
  // wrote into index.html. It reads edition.json at boot, when the tab is
  // seen again and when the reader moves to another page, at most once in
  // ten minutes. Same origin; nothing stored. From a file, or when the read
  // fails, it does nothing and says nothing: the line claims a newer edition
  // only when one was seen. A reload then brings one whole edition: every
  // script and style address carries its file's own stamp.
  var EDITION_EVERY = 10 * 60 * 1000;
  var edition = { site: null, read: 0, newer: false, shown: false };

  // What one reading means for a page that is `mine`. A reading that is
  // missing, broken or without a digest is never news.
  function editionNewer(mine, theirs) {
    var has = function (o, k) { return !!o && typeof o === 'object' && typeof o[k] === 'string' && o[k].length > 0; };
    return ['data', 'site'].some(function (k) { return has(mine, k) && has(theirs, k) && mine[k] !== theirs[k]; });
  }

  // A page whose index.html carries no edition (an older copy) learns its
  // scripts from the first reading instead. A digest that already differs
  // at the first reading means the page came from the browser's own copy
  // and is behind.
  function editionSeen(theirs) {
    var meta = (VCA.store && VCA.store.meta) || {};
    if (editionNewer({ data: meta.digest, site: edition.site }, theirs)) edition.newer = true;
    else if (!edition.site && theirs && typeof theirs.site === 'string') edition.site = theirs.site;
    return edition.newer;
  }

  // One line where the edition date stands, the same height, so nothing on
  // the page moves; and a word where the reader is, if that line is out of
  // sight.
  function editionShow() {
    var line = doc.querySelector('.np-edition');
    if (edition.shown || !line) return;
    edition.shown = true;
    Array.prototype.forEach.call(line.children, function (c) { c.hidden = true; });
    var b = doc.createElement('button');
    b.type = 'button';
    b.className = 'np-new';
    b.setAttribute('data-act', 'edition-reload');
    b.textContent = 'New edition · Reload';
    line.appendChild(b);
    if (line.getBoundingClientRect().bottom < 0) {
      VCA.toast('A newer edition is out.', { undo: function () { window.location.reload(); }, undoLabel: 'Reload', ms: 12000 });
    }
  }

  function editionCheck() {
    var now = Date.now();
    if (edition.newer || doc.visibilityState === 'hidden') return;
    if (edition.read && now - edition.read < EDITION_EVERY) return;
    if (!window.fetch || !/^https?:$/.test(window.location.protocol)) return;
    edition.read = now;
    window.fetch('edition.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (theirs) {
        if (editionSeen(theirs)) editionShow();
      })
      .catch(function () { /* offline, or no such file: say nothing */ });
  }

  VCA.edition = {
    newer: editionNewer,
    seen: editionSeen,
    reset: function (site) { edition.site = site || null; edition.newer = false; }
  };

  VCA.act('edition-reload', function () { window.location.reload(); });

  /* ---------- built-in actions ---------- */

  VCA.act('sheet-close', function () { VCA.sheet.close(); });

  VCA.act('toast-go', function (el, ev, d) {
    clearToast();
    if (d.href) VCA.go(d.href);
  });

  VCA.act('unsaved-dismiss', function () {
    unsaved.standing = false;
    unsavedDraw();
  });

  VCA.act('toast-undo', function () {
    var fn = toastUndo;
    toastUndo = null;
    window.clearTimeout(toastTimer);
    dropToast();
    if (fn) fn();
  });

  // Open a veil for this visit.
  VCA.act('peek', function (el, ev, d) {
    if (!d.scope) return;
    if (VCA.vis.isPeeked(d.scope)) VCA.vis.unpeek(d.scope); else VCA.vis.peek(d.scope);
    redrawAfter(el, ev, d);
  });

  // Tick a checklist item. Pressing the state it already has clears it.
  // The row stays where it is until the reader leaves the page (ui.pin), so a
  // second quick tap lands on the same row, not the one that moved up. Focus
  // stays on the control (render restores it), and the toast offers an undo.
  var TICK_WORDS = { done: 'Ticked as done', missed: 'Marked missed', unsure: 'Marked not sure', open: 'Tick cleared' };
  VCA.act('tick', function (el, ev, d) {
    var key = d.item && VCA.ui.itemFromToken ? VCA.ui.itemFromToken(d.item) : null;
    if (!key) return;
    var now = VCA.track.state(key);
    var want = d.state || 'done';
    var next = now === want ? 'open' : want;
    var sel = focusSelector(el);
    if (VCA.ui.pin) VCA.ui.pin(key, now);
    VCA.track.set(key, next);
    redrawAfter(el, ev, d);
    VCA.toast(TICK_WORDS[next] || 'Ticked', {
      undo: function () {
        VCA.track.set(key, now);
        if (VCA.sheet.isOpen() && acts['sheet-redraw']) acts['sheet-redraw'](el, ev, d);
        else render({ keepScroll: true });
        var again = sel ? doc.querySelector(sel) : null;
        if (again) again.focus({ preventScroll: true });
      }
    });
  });

  VCA.act('star', function (el, ev, d) {
    if (!d.claim) return;
    var on = VCA.track.star(d.claim);
    VCA.toast(on ? 'Saved to your list' : 'Removed from your list');
    redrawAfter(el, ev, d);
  });

  // Facet chips keep their state in the address, so a filtered list can be
  // linked to and survives a reload. Choosing the active value clears it.
  VCA.act('facet', function (el, ev, d) {
    if (!d.group) return;
    var patch = {};
    if (d.group === '*') {
      // "Clear filters": drop every parameter except the search text.
      Object.keys(current.query).forEach(function (k) { if (k !== 'q') patch[k] = null; });
    } else {
      patch[d.group] = current.query[d.group] === d.value ? null : d.value;
    }
    VCA.setQuery(patch);
  });

  // A find box that narrows its whole page (Sources, the glossary): the text
  // goes to ?find= and the page is drawn again in place, the caret where it
  // was. A type list redraws only its list instead (ref-find, views-ref.js).
  var findTimer = null;
  VCA.act('find-text', function (el) {
    window.clearTimeout(findTimer);
    findTimer = window.setTimeout(function () {
      if (!doc.body.contains(el)) return;
      var v = String(el.value || '').trim().slice(0, 80);
      if (v === String(current.query.find || '')) return;
      var at = el.selectionStart;
      VCA.setQuery({ find: v || null, n: null });
      var again = el.id ? doc.getElementById(el.id) : null;
      if (again && again !== el) {
        again.focus({ preventScroll: true });
        try { again.setSelectionRange(at, at); } catch (err) { /* not a text field */ }
      }
    }, 200);
  });

  VCA.act('theme', function (el, ev, d) {
    var order = ['dark', 'light', 'system'];
    var next = d.value || order[(order.indexOf(VCA.profile.get().theme) + 1) % order.length];
    VCA.profile.set({ theme: next });
    VCA.toast(next === 'system' ? 'Theme follows your device' : (next === 'dark' ? 'Dark theme' : 'Light theme'));
  });

  VCA.act('back', function () { window.history.back(); });

  VCA.act('copy', function (el, ev, d) {
    var text = d.text || '';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        // A backup counts as made only once it is copied (walkthrough D12).
        if (d.backup) {
          VCA.profile.markExported();
        }
        VCA.toast(d.backup ? 'Copied. Keep it somewhere safe.' : 'Copied');
      }, function () { VCA.toast('Could not copy. Select the text and copy it by hand.'); });
    } else {
      // Some browsers give no clipboard to a page opened from a file: say
      // what to do instead of only what failed.
      VCA.toast('This browser will not copy from here. Select the text and copy it by hand.');
    }
  });

  /* ---------- delegated events ---------- */

  function dispatch(attr, ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[' + attr + ']') : null;
    if (!el) return false;
    var fn = acts[el.getAttribute(attr)];
    if (!fn) return false;
    fn(el, ev, el.dataset);
    return true;
  }

  // UX-112: a double press. A press draws the page again, and what stands
  // under the pointer then is often the next control of its kind (the next
  // mission's "Mark done", the bell's "Done for now", the toast's Undo,
  // set-up's next step). So after a press that changed what is drawn (an
  // act, an in-app link the router takes, a form's submit button), a
  // pointer press within PRESS_MS and PRESS_PX of that press's point does
  // nothing, whatever stands there now: no act, no link followed, no form
  // sent, no box ticked (its default is prevented), and nothing shown. A
  // press elsewhere in that time is taken at once, and holds the next one in
  // its turn. A tap is the same rule on the click it produces. A keyboard
  // press (a click with no pointer: detail 0) is never held and holds
  // nothing. A press that changed nothing (a link out of the site, plain
  // text, the bare page) holds nothing, and a hold already standing stays.
  // `at` is the smoke harness's clock; the browser passes only the event.
  var PRESS_MS = 500, PRESS_PX = 24, lastPress = null;
  function pressPoint(ev) {
    return ev && ev.detail > 0 && typeof ev.clientX === 'number' ? { x: ev.clientX, y: ev.clientY } : null;
  }
  function pressHeld(t, p) {
    if (!p || !lastPress) return false;
    var dt = t - lastPress.t, dx = p.x - lastPress.x, dy = p.y - lastPress.y;
    return dt >= 0 && dt < PRESS_MS && dx * dx + dy * dy <= PRESS_PX * PRESS_PX;
  }

  function onClick(ev, at) {
    var t = typeof at === 'number' ? at : (window.performance && window.performance.now ? window.performance.now() : Date.now());
    var p = pressPoint(ev);
    if (pressHeld(t, p)) { ev.preventDefault(); return; }
    var hold = function () { lastPress = p ? { t: t, x: p.x, y: p.y } : null; };
    var link = ev.target.closest ? ev.target.closest('a[href]') : null;
    if (link && link.getAttribute('href').charAt(0) === '#' && !link.hasAttribute('data-act')) {
      navByLink = true;
      if (VCA.sheet.isOpen()) { sheetPushed = false; VCA.sheet.close(true); }
      // Read only on a plain press: a link opened in another tab changes nothing here.
      var plain = !ev.defaultPrevented && !ev.button && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !ev.altKey;
      if (plain) hold();
      landNext = plain && link.hasAttribute('data-land') ? { hash: link.getAttribute('href'), land: link.getAttribute('data-land') } : null;
      if (link.getAttribute('href') === window.location.hash) { ev.preventDefault(); render({}); }
      return;
    }
    var el = ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!el) {
      // A form's submit button: the submit listener below runs its act.
      var sub = ev.target.closest ? ev.target.closest('button, input') : null;
      if (sub && sub.type === 'submit' && !sub.disabled && sub.closest('form[data-submit]')) hold();
      return;
    }
    if (el.disabled) return;
    var tag = el.tagName;
    // Selects, text inputs and forms act on change / input / submit instead.
    if (tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'FORM') return;
    if (tag === 'INPUT' && ['checkbox', 'radio', 'button', 'submit'].indexOf(el.type) < 0) return;
    var fn = acts[el.getAttribute('data-act')];
    if (!fn) return;
    if (tag === 'A' || tag === 'BUTTON') ev.preventDefault();
    hold();
    fn(el, ev, el.dataset);
  }
  VCA._press = { click: onClick, ms: PRESS_MS, px: PRESS_PX, reset: function () { lastPress = null; } };

  function onKeydown(ev) {
    if (ev.key === 'Escape' && VCA.sheet.isOpen()) { ev.preventDefault(); VCA.sheet.close(); return; }
    if (ev.key === 'Tab' && VCA.sheet.isOpen()) {
      var f = focusable(sheetEl);
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (ev.shiftKey && doc.activeElement === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && doc.activeElement === last) { ev.preventDefault(); first.focus(); }
      return;
    }
  }

  /* ---------- boot ---------- */

  function boot() {
    outlet = doc.getElementById('outlet') || doc.querySelector('main') || doc.body;
    sheetEl = doc.getElementById('sheet');
    toastEl = doc.getElementById('toast');
    if (sheetEl) sheetEl.hidden = true;
    if (!unsavedCheck()) unsavedDraw();

    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';

    // A picture that fails to load says so, with its address (D-078). Load
    // errors do not bubble, so this listens in the capture phase.
    doc.addEventListener('error', function (ev) {
      var img = ev.target;
      if (!img || img.tagName !== 'IMG' || !img.parentNode || !img.parentNode.classList || !img.parentNode.classList.contains('efig')) return;
      var fig = img.parentNode, cap = fig.querySelector('.efig-cap');
      if (fig.classList.contains('is-failed')) return;
      fig.classList.add('is-failed');
      if (cap) {
        var note = doc.createElement('span');
        note.className = 'efig-fail';
        note.textContent = 'The picture did not load (' + (cap.getAttribute('data-file') || 'unknown file') + '). ';
        cap.insertBefore(note, cap.firstChild);
      }
    }, true);
    doc.addEventListener('click', onClick);
    doc.addEventListener('keydown', onKeydown);
    doc.addEventListener('change', function (ev) { dispatch('data-change', ev); });
    doc.addEventListener('input', function (ev) { dispatch('data-input', ev); });
    doc.addEventListener('submit', function (ev) {
      var form = ev.target && ev.target.closest ? ev.target.closest('form[data-submit]') : null;
      if (!form) return;
      ev.preventDefault();
      var fn = acts[form.getAttribute('data-submit')];
      if (fn) fn(form, ev, form.dataset);
    });

    window.addEventListener('hashchange', function () {
      if (VCA.sheet.isOpen()) { sheetPushed = false; VCA.sheet.close(true); }
      render({});
      editionCheck();
    });
    doc.addEventListener('visibilitychange', editionCheck);
    window.addEventListener('popstate', function () {
      if (VCA.sheet.isOpen()) VCA.sheet.close(true);
    });

    if (systemLight) {
      var onScheme = function () { applyTheme(); };
      if (systemLight.addEventListener) systemLight.addEventListener('change', onScheme);
      else if (systemLight.addListener) systemLight.addListener(onScheme);
    }

    VCA.profile.onChange(function (state, what) {
      applyTheme();
      bindShell();
      dropStanding(what);
      if (what && what.external) render({ keepScroll: true });
    });

    applyTheme();
    doc.documentElement.setAttribute('data-ready', 'true');
    render({});
    var own = doc.querySelector('meta[name="vca-edition"]');
    edition.site = (own && own.getAttribute('content')) || null;
    editionCheck();

    // The store decides what an idle moment is for. Since round ten it does
    // nothing here: the search index is fetched or built when the reader goes
    // to search, so a reader who never searches pays for neither.
    var warm = function () { if (VCA.store && VCA.store.warmSearch) VCA.store.warmSearch(); };
    if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 4000 });
    else window.setTimeout(warm, 1500);
  }

  VCA.parseHash = parseHash;
  VCA.buildHash = buildHash;

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
