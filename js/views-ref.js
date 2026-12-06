/* Vice City Almanac · views-ref.js
 *
 * The reference pages: the index (#/browse), one kind of entry
 * (#/browse/<type>), one entry (#/e/<type>/<slug>), one claim (#/c/<key>),
 * one research domain (#/topic/<domain>), the glossary and legend
 * (#/glossary) and search (#/search).
 *
 * Rules this file keeps (blueprint/03-frontend-contract.md):
 *  - Nothing here decides what a reader may see. Every list goes through
 *    VCA.vis (vis.split, or the ui list components that call it) and the
 *    veil line that comes back is always rendered.
 *  - Withheld content is never in the page, not even hidden.
 *  - Entity names reach the page only through ui.entityChip, ui.entityCard,
 *    ui.entityHeader or vis.name.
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
  function label(table, code) { return VCA.store.label(table, code); }
  function platform() { return (VCA.profile && VCA.profile.get().platform) || 'ps5'; }

  function fmt(n) { return typeof n === 'number' ? n.toLocaleString('en-US') : String(n); }
  function plural(n, one, many) { return fmt(n) + ' ' + (n === 1 ? one : (many || one + 's')); }
  function int(v, d) { var n = parseInt(v, 10); return n > 0 ? n : d; }
  function withQ(query, patch) { return Object.assign({}, query || {}, patch || {}); }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  function clip(s, n) {
    s = String(s || '');
    if (s.length <= n) return s;
    var cut = s.slice(0, n - 1).replace(/\s+\S*$/, '');
    return (cut || s.slice(0, n - 1)) + '…';
  }

  function countBy(list, fn) {
    var m = {};
    list.forEach(function (x) {
      var k = fn(x);
      if (k === null || k === undefined || k === '') return;
      m[k] = (m[k] || 0) + 1;
    });
    return m;
  }

  // Order codes by a lookup table's sort order; unknown codes go last.
  function byLookup(table, codes) {
    var order = store().lookup(table).map(function (r) { return String(r.code); });
    return codes.slice().sort(function (a, b) {
      var ia = order.indexOf(String(a)), ib = order.indexOf(String(b));
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || cmp(String(a), String(b));
    });
  }

  // Content the reader chose to see (a peeked list or entry) renders without
  // the name redaction that ui.esc applies everywhere else.
  function openly(scope, fn) { return vis().isPeeked(scope) && vis().reveal ? vis().reveal(fn) : fn(); }

  // What the reader typed goes back into the field as typed, not redacted.
  function typed(fn) { return vis().reveal ? vis().reveal(fn) : fn(); }

  // Peek scope for one entry or claim. Must match the ids ui.entityHeader and
  // ui.claimFull use, and must not spell out the key: a data-scope that
  // names a veiled entry's slug would put the name in the page.
  function sid(prefix, key) {
    if (VCA.ui && typeof VCA.ui.sid === 'function') return VCA.ui.sid(prefix, key);
    var h = 5381, str = String(key);
    for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return prefix + '-' + (h >>> 0).toString(36);
  }

  function page(html) { return '<div class="page stack">' + html + '</div>'; }
  function section(html) { return html ? '<section class="stack">' + html + '</section>' : ''; }
  function muted(text) { return '<p class="muted">' + esc(text) + '</p>'; }
  function link(to, html) { return '<a href="' + esc(to) + '">' + html + '</a>'; }
  function browseCrumb() { return { label: 'Browse', href: href('page', 'browse') }; }

  // "121 held back at your spoiler level", named by the reason.
  function heldPhrase(held) {
    if (!held || !held.total) return '';
    var why = held.spoiler === held.total ? 'at your spoiler level'
      : held.horizon === held.total ? 'beyond your horizon'
      : held.floor === held.total ? 'below your evidence floor'
      : 'by your settings';
    return fmt(held.total) + ' held back ' + why;
  }

  function notFound(title, message, action) {
    var u = ui();
    return {
      title: title,
      html: page(u.pageHead(title, { crumbs: [browseCrumb()] }) +
        u.empty('none', message, { action: action || { label: 'Back to Browse', href: href('page', 'browse') } }))
    };
  }

  /* ---------- paging: split once, show a slice, count the rest ---------- */

  // find: optional filter text. It narrows only what the reader may already
  // see; the veil still counts everything held, so typing a word cannot
  // reveal whether a hidden entry matches it.
  function paged(items, scope, n, find) {
    var split = vis().split(items, { scope: scope });
    var shown = find ? split.shown.filter(matcher(find)) : split.shown;
    return {
      shown: shown.slice(0, n),
      rest: Math.max(0, shown.length - n),
      held: split.held,
      matched: shown.length
    };
  }

  /* ---------- the filter box on type lists ---------- */

  function norm(s) {
    return String(s === null || s === undefined ? '' : s).toLowerCase().normalize('NFKD')
      .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9$%+]+/g, ' ').trim();
  }

  // Everything a reader might type to find an open entry: its name, other
  // names, summary, and the text of its type-specific fields.
  function haystack(e) {
    var bits = [e.name, e.summary].concat(e.aliases || []);
    var s = e.sub || {};
    Object.keys(s).forEach(function (k) {
      var v = s[k];
      if (Array.isArray(v)) {
        v.forEach(function (x) {
          if (x && typeof x === 'object') Object.keys(x).forEach(function (j) { if (typeof x[j] === 'string') bits.push(x[j]); });
          else bits.push(x);
        });
      } else if (typeof v === 'string' && v.indexOf(':') < 0) {
        bits.push(v);
      }
    });
    if (s.context) bits.push(label('control_context', s.context));
    return norm(bits.join(' '));
  }

  function matcher(find) {
    var words = norm(find).split(' ').filter(Boolean);
    return function (e) {
      if (!words.length) return true;
      var h = haystack(e);
      return words.every(function (w) { return h.indexOf(w) >= 0; });
    };
  }

  // Filter text per type list, for this visit only. Kept out of the address
  // so a facet chip (which rewrites the query) never resurrects old text.
  var finds = {};

  function moreControl(rest, param, next, step, noun) {
    if (rest <= 0) return '';
    return '<div class="cluster">' +
      ui().btn('Show ' + fmt(Math.min(rest, step)) + ' more', { act: 'ref-more', data: { param: param, value: next }, kind: 'ghost', icon: 'chev' }) +
      '<span class="muted">' + esc(plural(rest, noun[0], noun[1]) + ' not shown yet') + '</span></div>';
  }

  // A list of claims, paged, through the visibility rule, ending with the veil.
  function claimsPaged(list, scope, n, step, opts) {
    return openly(scope, function () { return claimsPagedRaw(list, scope, n, step, opts || {}); });
  }
  function claimsPagedRaw(list, scope, n, step, opts) {
    var u = ui();
    var p = paged(list, scope, n);
    if (!p.shown.length && !p.held.total) return u.empty('none', opts.empty || 'None documented yet.');
    return (p.shown.length ? u.claimList(p.shown, Object.assign({ scope: scope, sort: 'none' }, opts.card || {})) : '') +
      u.veil(p.held, scope) + moreControl(p.rest, opts.param || 'n', n + step, step, ['more note', 'more notes']);
  }

  // A list of entries as cards, paged, ending with the veil.
  function entitiesPaged(list, scope, n, step, opts) {
    return openly(scope, function () { return entitiesPagedRaw(list, scope, n, step, opts || {}); });
  }
  function entitiesPagedRaw(list, scope, n, step, opts) {
    var u = ui();
    var p = paged(list, scope, n, opts.find);
    var none = opts.find && !p.matched ? u.empty('none', 'Nothing here matches “' + opts.find + '”.') : '';
    if (!p.shown.length && !p.held.total) return none || u.empty('none', opts.empty || 'None documented yet.');
    return none + (p.shown.length ? u.entityList(p.shown, { scope: scope }) : '') +
      u.veil(p.held, scope) + moreControl(p.rest, opts.param || 'n', n + step, step, ['more entry', 'more entries']);
  }

  // Link an open entity with text that is not its name (an action, an effect).
  function entLink(e, text, scope) {
    return text ? link(href('entity', e.key), esc(text)) : ui().entityChip(e, { scope: scope });
  }

  // Bullets through ui.prose, which escapes.
  function bullets(items) {
    var list = (items || []).filter(function (x) { return x !== null && x !== undefined && x !== ''; });
    if (!list.length) return '';
    return ui().prose(list.map(function (x) { return '- ' + String(x).replace(/\s*\n+\s*/g, ' '); }).join('\n'));
  }

  /* ================================================================
     What each type and domain is
     ================================================================ */

  var TYPES = {
    chapter: ['Chapters', 'chapter', 'chapters', 'The five chapters of the story, in order.'],
    mission: ['Missions', 'mission', 'missions', 'Story, side and stranger missions in story order, with points of no return.'],
    character: ['Characters', 'character', 'characters', 'Protagonists, contacts, vendors and allies.'],
    faction: ['Factions', 'faction', 'factions', 'Gangs, clubs and crews, and where they operate.'],
    region: ['Regions', 'region', 'regions', 'The counties and areas of Leonida.'],
    location: ['Locations', 'location', 'locations', 'Shops, garages, gyms, safehouses and places worth a stop.'],
    activity: ['Activities', 'activity', 'activities', 'Robberies, races, sports, hunting and other things to do.'],
    media: ['Radio and media', 'station or channel', 'stations and channels', 'Radio stations and other in-game media.'],
    weapon: ['Weapons', 'weapon', 'weapons', 'Guns, launchers and unique variants, with where to find them.'],
    gear: ['Gear', 'piece of gear', 'pieces of gear', 'Tools, wearables and bags you carry.'],
    vehicle: ['Vehicles', 'vehicle', 'vehicles', 'Cars, boats and aircraft worth knowing about.'],
    item: ['Items', 'item', 'items', 'Consumables, cash stashes and paid services.'],
    system: ['Systems', 'system', 'systems', 'The rules underneath: how each game system behaves.'],
    stat: ['Stats', 'stat', 'stats', 'Character stats and what each level does.'],
    app: ['Phone apps', 'app', 'apps', 'Phone apps and what each one is for.'],
    setting: ['Settings', 'setting', 'settings', 'Every menu setting, its default, and what to pick.'],
    control: ['Controls', 'control', 'controls', 'Button layouts for your console, by situation.'],
    trophy: ['Trophies', 'trophy', 'trophies', 'Trophies and achievements by grade, hidden ones veiled.'],
    'collectible-set': ['Collectible sets', 'set', 'sets', 'Collectible sets: how many there are and the reward.'],
    collectible: ['Collectibles', 'collectible', 'collectibles', 'Single collectibles and where they are.'],
    cheat: ['Cheats', 'cheat', 'cheats', 'Cheat inputs, what each one does, and whether it blocks trophies.'],
    patch: ['Patches', 'update', 'updates', 'Game updates, newest first, and what they changed.'],
    term: ['Glossary terms', 'term', 'terms', 'Words the game and its players use.'],
    resource: ['Resources', 'resource', 'resources', 'Maps, trackers and references outside the game.']
  };

  function typeInfo(code) {
    var t = TYPES[code];
    if (t) return { title: t[0], one: t[1], many: t[2], about: t[3] };
    var l = label('entity_type', code);
    return { title: l, one: l.toLowerCase(), many: l.toLowerCase(), about: '' };
  }

  var GROUPS = [
    ['Story', ['chapter', 'mission', 'character', 'faction']],
    ['World', ['region', 'location', 'activity', 'media']],
    ['Kit', ['weapon', 'gear', 'vehicle', 'item']],
    ['Systems', ['system', 'stat', 'app', 'setting', 'control']],
    ['Completion', ['trophy', 'collectible-set', 'collectible', 'cheat']],
    ['Meta', ['patch', 'term', 'resource']]
  ];

  function groupOf(code) {
    for (var i = 0; i < GROUPS.length; i++) if (GROUPS[i][1].indexOf(code) >= 0) return GROUPS[i][0];
    return 'Other';
  }

  var DOMAINS = {
    arsenal: 'Weapons, ammunition, attachments and where to find them.',
    community: 'What players found, argue about and believe, each with how far to trust it.',
    completion: 'Trophies, collectibles, 100% and what can be missed.',
    economy: 'Money: earning it, spending it, caps and what carries over.',
    'law-crime': 'Wanted levels, police, heat and the crime systems.',
    'meta-tech': 'Updates, performance, platforms and the game as a product.',
    progression: 'Unlocks, stats, skills and how the game opens up.',
    'settings-controls': 'Menu settings, button layouts and accessibility.',
    'story-structure': 'Chapters, missions, points of no return and what carries over.',
    'vehicles-travel': 'Cars, boats, aircraft, fast travel and getting around.',
    'world-activities': 'Places, activities and things to do in Leonida.'
  };

  function domainInfo(code) {
    var d = store().domains().filter(function (x) { return x.code === code; })[0];
    if (!d) return null;
    return { code: d.code, label: d.label, count: d.count, about: DOMAINS[code] || d.note || 'Everything the Almanac has on ' + d.label.toLowerCase() + '.' };
  }

  // Plural headings for groups of claims by kind.
  var KIND_PLURAL = {
    warning: 'Warnings', fact: 'Facts', mechanic: 'Mechanics', 'hidden-feature': 'Hidden features', tip: 'Tips',
    strategy: 'Strategies', exploit: 'Exploits', bug: 'Bugs', recommendation: 'Recommendations', sentiment: 'Sentiment',
    rumour: 'Rumours', 'easter-egg': 'Easter eggs', meta: 'About the game', missable: 'Missables'
  };

  /* ================================================================
     #/browse — the index
     ================================================================ */

  function typeCard(t) {
    var u = ui(), info = typeInfo(t.code);
    var docs = store().entities(t.code).filter(function (e) { return !e.isStub; });
    var held = vis().split(docs).held;
    var line = plural(docs.length, info.one, info.many) + (held.total ? ' · ' + heldPhrase(held) : '');
    return '<article class="stack">' +
      u.sectionHead(info.title, { level: 3, href: href('type', t.code), linkLabel: 'Open' }) +
      (info.about ? '<p>' + esc(info.about) + '</p>' : '') + muted(line) + '</article>';
  }

  function domainCard(d) {
    var u = ui(), info = domainInfo(d.code);
    var held = vis().split(store().claims({ domain: d.code })).held;
    var line = plural(d.count, 'note') + (held.total ? ' · ' + heldPhrase(held) : '');
    return '<article class="stack">' +
      u.sectionHead(d.label, { level: 3, href: href('topic', d.code), linkLabel: 'Open' }) +
      '<p>' + esc(info.about) + '</p>' + muted(line) + '</article>';
  }

  function browse() {
    var u = ui(), s = store();

    var dests = [];
    function dest(text, path, icon, n) {
      if (n === 0) return;
      dests.push(u.btn(text, { href: href('page', path), kind: 'ghost', icon: icon }));
    }
    dest('Guides', 'guides', 'entry', s.guides().length);
    dest('Pulse', 'pulse', 'community', s.claims({ community: true }).length + s.disputes().length);
    dest('Disputes', 'disputes', 'unsure', s.disputes().length);
    dest('Changes', 'changes', 'edit', s.runs().length);
    dest('Patches', 'patches', 'patch', s.patches().filter(function (p) { return !p.isStub; }).length);
    dest('Sources', 'sources', 'method', s.sources().length);
    dest('Glossary', 'glossary', 'term', null);
    dest('The Lab', 'lab', 'system', null);
    dest('About', 'about', 'info', null);

    var types = s.types(), byCode = {}, used = {};
    types.forEach(function (t) { byCode[t.code] = t; });
    var groups = GROUPS.concat([['Other', types.map(function (t) { return t.code; }).filter(function (c) { return groupOf(c) === 'Other'; })]]);
    var typeHtml = groups.map(function (g) {
      var cards = g[1].filter(function (c) { return byCode[c] && !used[c]; }).map(function (c) { used[c] = true; return typeCard(byCode[c]); });
      if (!cards.length) return '';
      return section(u.sectionHead(g[0], { kicker: 'Entries' }) + '<div class="grid">' + cards.join('') + '</div>');
    }).join('');

    var domains = s.domains();
    var domainHtml = domains.length
      ? section(u.sectionHead('Subjects', { kicker: 'Research domains', count: domains.length }) +
          '<div class="grid">' + domains.map(domainCard).join('') + '</div>')
      : '';

    var html = u.pageHead('Browse', { kicker: 'The index', lede: 'Every kind of entry and every subject the Almanac covers.' }) +
      '<nav class="cluster" aria-label="Destinations">' + dests.join('') + '</nav>' +
      (typeHtml || u.empty('gap', 'No entries documented yet.')) + domainHtml;
    return { title: 'Browse', html: page(html) };
  }

  /* ================================================================
     #/browse/:type — all entries of one type
     ================================================================ */

  function cheatKind(e) {
    var m = /^(.+?) cheat\b/i.exec(e.summary || '');
    return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : 'Other';
  }

  function cheatUnlock(e) {
    if (e.sub.unlockRequirement) return e.sub.unlockRequirement;
    var m = /Unlock:\s*(.+)$/i.exec(e.summary || '');
    return m ? m[1] : '';
  }

  function settingPath(e) {
    var p = e.sub.menuPath;
    if (!p) return 'Menu not recorded';
    var rest = p.replace(/^Pause\s*>\s*Settings\s*/i, '').replace(/^>\s*/, '');
    if (!rest || /^\(/.test(rest)) return 'Settings' + (rest ? ' ' + rest : '');
    return rest.split(/\s*>\s*/).join(' › ');
  }

  function settingSection(e) {
    return settingPath(e).split(' › ')[0];
  }

  var FACETS = {
    mission: [
      { group: 'chapter', label: 'Chapter', get: function (e) { return e.chapter; }, name: function (v) { return 'Ch ' + v; } },
      { group: 'kind', label: 'Kind', get: function (e) { return e.sub.kind; }, table: 'mission_kind' }
    ],
    weapon: [{ group: 'class', label: 'Class', get: function (e) { return e.sub.weaponClass; }, table: 'weapon_class' }],
    vehicle: [{ group: 'class', label: 'Class', get: function (e) { return e.sub.vehicleClass; }, table: 'vehicle_class' }],
    control: [{ group: 'context', label: 'Context', get: function (e) { return e.sub.context; }, table: 'control_context' }],
    trophy: [{ group: 'grade', label: 'Grade', get: function (e) { return e.sub.grade; }, table: 'trophy_grade' }],
    location: [{ group: 'kind', label: 'Kind', get: function (e) { return e.sub.kind; }, table: 'location_kind' }],
    activity: [{ group: 'kind', label: 'Kind', get: function (e) { return e.sub.kind; }, table: 'activity_kind' }],
    gear: [{ group: 'category', label: 'Category', get: function (e) { return e.sub.category; }, table: 'gear_category' }],
    item: [{ group: 'category', label: 'Category', get: function (e) { return e.sub.category; }, table: 'item_category' }],
    media: [{ group: 'kind', label: 'Kind', get: function (e) { return e.sub.kind; }, table: 'media_kind' }],
    cheat: [{ group: 'kind', label: 'Kind', get: cheatKind }],
    setting: [{ group: 'menu', label: 'Menu', get: settingSection }]
  };

  function facetGroups(defs, list) {
    return defs.map(function (d) {
      var counts = countBy(list, d.get);
      var values = Object.keys(counts);
      if (d.table) values = byLookup(d.table, values);
      else values.sort(function (a, b) { return (isFinite(a) && isFinite(b)) ? a - b : cmp(a, b); });
      return {
        group: d.group, label: d.label,
        options: values.map(function (v) {
          return { value: v, label: d.name ? d.name(v) : d.table ? label(d.table, v) : v, count: counts[v] };
        })
      };
    }).filter(function (g) { return g.options.length > 1; });
  }

  function applyFacets(defs, list, query) {
    return list.filter(function (e) {
      if (query.missable && !e.missable) return false;
      return defs.every(function (d) { return !query[d.group] || String(d.get(e)) === String(query[d.group]); });
    });
  }

  // Group entities into ordered sections: [{key, label, items}].
  function groupEntities(list, keyOf, table, labelOf) {
    var map = {}, keys = [];
    list.forEach(function (e) {
      var k = keyOf(e);
      k = k === null || k === undefined || k === '' ? '~' : String(k);
      if (!map[k]) { map[k] = []; keys.push(k); }
      map[k].push(e);
    });
    keys = table ? byLookup(table, keys) : keys.sort(function (a, b) { return (a === '~') - (b === '~') || (a === 'Other') - (b === 'Other') || cmp(a, b); });
    return keys.map(function (k) {
      return { key: k, label: k === '~' ? 'Other' : labelOf ? labelOf(k) : table ? label(table, k) : k, items: map[k] };
    });
  }

  // The claim that explains a non-obvious control or setting, one tap away.
  var EXPLAIN_KINDS = ['hidden-feature', 'tip', 'warning', 'mechanic', 'exploit', 'bug'];

  function knowCell(e, scope) {
    var s = store(), u = ui();
    var cs = (e.claims || []).map(s.claim).filter(Boolean);
    if (!cs.length) return '';
    var open = cs.filter(function (c) { return vis().claim(c, { scope: scope }).open; });
    var first = open.filter(function (c) { return EXPLAIN_KINDS.indexOf(c.kind) >= 0; })[0] || open[0];
    var html = first
      ? '<a href="' + esc(href('claim', first.key)) + '">' + u.statusMark(first.status) +
        '<span class="sr-only">' + esc(label('claim_status', first.status)) + ': </span>' + esc(clip(first.text, 110)) + '</a>'
      : '';
    var more = cs.length - (first ? 1 : 0);
    if (more) html += (html ? ' ' : '') + link(href('entity', e.key), esc(first ? '+' + plural(more, 'more note', 'more notes') : plural(more, 'note') + ' on its page'));
    return html;
  }

  function noMatch(find) {
    return ui().empty('none', 'Nothing here matches “' + find + '”. Try one word, or clear the filter.');
  }

  function forConsole(list) {
    var p = platform();
    return list.filter(function (e) {
      var b = e.sub.bindings || [];
      return !b.length || b.some(function (x) { return !x.platform || x.platform === p; });
    });
  }

  // An action or setting, with the note that explains it underneath.
  function withKnow(html, e, scope) {
    var k = knowCell(e, scope);
    return k ? html + '<br><span class="muted">' + k + '</span>' : html;
  }

  function controlsBody(list, scope, find) {
    var u = ui(), p = platform();
    // Two data shapes: one entry per console, or one entry with a binding per
    // console (platform null = the same on both). Keep entries that have a
    // binding for this console, a shared binding, or none recorded.
    var mine = forConsole(list), other = list.length - mine.length;
    var split = vis().split(mine, { scope: scope });
    var shown = find ? split.shown.filter(matcher(find)) : split.shown;
    var intro = u.note('info', 'Showing the <b>' + esc(label('platform', p)) + '</b> layout.' +
      (other ? ' ' + esc(plural(other, 'entry', 'entries')) + ' for the other console only are left out.' : '') +
      ' <a href="' + esc(href('page', 'me')) + '">Change console</a>');
    var cols = [
      { key: 'a', label: 'Action', html: true },
      { key: 'b', label: 'Input', html: true }
    ];
    var html = groupEntities(shown, function (e) { return e.sub.context; }, 'control_context').map(function (g) {
      return section(u.sectionHead(g.label, { level: 3, count: g.items.length }) +
        u.table(cols, g.items.map(function (e) {
          return { a: withKnow(entLink(e, e.sub.action, scope), e, scope), b: u.binding(e) };
        })));
    }).join('');
    if (find && !shown.length) html = noMatch(find);
    else if (!split.shown.length && !split.held.total) html = u.empty('none', 'No controls documented for this console yet.');
    return intro + html + u.veil(split.held, scope);
  }

  function recommendCell(e) {
    var recs = (e.sub.recommendations || []).slice();
    if (!recs.length) return '<span class="muted">None yet</span>';
    var lenses = (VCA.profile && VCA.profile.get().lenses) || [];
    recs.sort(function (a, b) { return (lenses.indexOf(b.audience) >= 0) - (lenses.indexOf(a.audience) >= 0); });
    return recs.map(function (r) { return '<b>' + esc(label('audience', r.audience)) + ':</b> ' + esc(r.value); }).join('<br>');
  }

  function settingsBody(list, scope, find) {
    var u = ui();
    var split = vis().split(list, { scope: scope });
    var shown = find ? split.shown.filter(matcher(find)) : split.shown;
    var cols = [
      { key: 's', label: 'Setting', html: true }, { key: 'd', label: 'Default' },
      { key: 'r', label: 'Recommended', html: true }
    ];
    var html = groupEntities(shown, settingPath, null).map(function (g) {
      return section(u.sectionHead(g.label, { level: 3, count: g.items.length }) +
        u.table(cols, g.items.map(function (e) {
          return { s: withKnow(u.entityChip(e, { scope: scope }), e, scope), d: e.sub.defaultValue || 'Not recorded', r: recommendCell(e) };
        })));
    }).join('');
    if (find && !shown.length) html = noMatch(find);
    else if (!split.shown.length && !split.held.total) html = u.empty('none', 'No settings documented yet.');
    var lenses = (VCA.profile && VCA.profile.get().lenses) || [];
    var intro = lenses.length ? '' : u.note('info', 'Recommendations are by kind of player. <a href="' + esc(href('page', 'me')) + '">Pick yours</a> and they come first.');
    return intro + html + u.veil(split.held, scope);
  }

  function cheatInputs(e) {
    var p = platform(), ins = e.sub.inputs || [];
    var mine = ins.filter(function (i) { return !i.platform || i.platform === p; });
    if (!mine.length) mine = ins;
    if (!mine.length) return '<span class="muted">Not recorded</span>';
    return mine.map(function (i) {
      return (i.platform && i.platform !== p ? '<span class="muted">' + esc(label('platform', i.platform)) + ':</span> ' : '') + ui().keys(i.input);
    }).join('<br>');
  }

  function cheatsBody(list, scope, find) {
    var u = ui();
    var split = vis().split(list, { scope: scope });
    var shown = find ? split.shown.filter(matcher(find)) : split.shown;
    var blocking = split.shown.filter(function (e) { return e.sub.isTrophyBlocking === true; }).length;
    var allBlock = split.shown.length > 0 && blocking === split.shown.length;
    var cols = [{ key: 'e', label: 'Effect', html: true }, { key: 'i', label: 'Input', html: true }, { key: 'u', label: 'Unlocked by' }];
    if (!allBlock && blocking) cols.push({ key: 't', label: 'Blocks trophies' });
    var intro = allBlock ? u.note('warn', 'Every cheat listed here is recorded as <b>blocking trophies</b>. Check the entry before you use one on a save you care about.') : '';
    var html = groupEntities(shown, cheatKind, null, function (k) { return k + ' cheats'; }).map(function (g) {
      return section(u.sectionHead(g.label, { level: 3, count: g.items.length }) +
        u.table(cols, g.items.map(function (e) {
          return {
            e: entLink(e, e.sub.effect, scope), i: cheatInputs(e), u: cheatUnlock(e) || 'Not recorded',
            t: e.sub.isTrophyBlocking === true ? 'Yes' : e.sub.isTrophyBlocking === false ? 'No' : 'Not recorded'
          };
        })));
    }).join('');
    if (find && !shown.length) html = noMatch(find);
    else if (!split.shown.length && !split.held.total) html = u.empty('none', 'No cheats documented yet.');
    return intro + html + u.veil(split.held, scope);
  }

  function trophiesBody(list, scope, query, find) {
    var u = ui();
    var sort = query.sort === 'name' ? 'name' : 'grade';
    var tabs = u.tabs([
      { key: 'grade', label: 'By grade', href: href('type', 'trophy', withQ(query, { sort: null, n: null })) },
      { key: 'name', label: 'A to Z', href: href('type', 'trophy', withQ(query, { sort: 'name', n: null })) }
    ], sort);
    if (sort === 'name' || find) return tabs + entitiesPaged(list, scope, int(query.n, 60), 60, { find: find });
    var html = groupEntities(list, function (e) { return e.sub.grade; }, 'trophy_grade').map(function (g) {
      return section(u.sectionHead(g.label, { level: 3, count: g.items.length }) +
        openly(scope + ':' + g.key, function () { return u.entityList(g.items, { scope: scope + ':' + g.key }); }));
    }).join('');
    return tabs + (html || u.empty('none', 'No trophies documented yet.'));
  }

  // A definition list of glossary terms already through the veil.
  function termList(terms, scope) {
    if (!terms.length) return '';
    return '<dl class="stack">' + terms.map(function (e) {
      return '<div><dt>' + ui().entityChip(e, { scope: scope }) + '</dt><dd>' + esc(e.summary || 'Definition not written yet.') +
        (e.aliases && e.aliases.length ? ' <span class="muted">Also: ' + esc(e.aliases.join(', ')) + '</span>' : '') + '</dd></div>';
    }).join('') + '</dl>';
  }

  function termsBody(list, scope, find) {
    var u = ui();
    var split = vis().split(list, { scope: scope });
    var shown = find ? split.shown.filter(matcher(find)) : split.shown;
    var body = termList(shown, scope);
    if (find && !shown.length) body = noMatch(find);
    else if (!body && !split.held.total) body = u.empty('none', 'No terms documented yet.');
    return u.note('info', 'The <a href="' + esc(href('page', 'glossary')) + '">glossary</a> has these from A to Z, with the Almanac’s own marks.') +
      body + u.veil(split.held, scope);
  }

  function stubsSection(stubs, scope) {
    if (!stubs.length) return '';
    return openly(scope, function () { return stubsSectionRaw(stubs, scope); });
  }
  function stubsSectionRaw(stubs, scope) {
    var u = ui();
    var split = vis().split(stubs, { scope: scope });
    return section(u.sectionHead('Mentioned but not yet documented', { count: stubs.length }) +
      muted('Named in notes, without an entry of their own yet.') +
      (split.shown.length ? '<p class="cluster">' + split.shown.map(function (e) { return u.entityChip(e, { scope: scope }); }).join('') + '</p>' : '') +
      u.veil(split.held, scope));
  }

  // The entries of a type after the facet chips: { docs, stubs, list, groups, active }.
  function typeLists(type, query) {
    var all = store().entities(type);
    var docs = all.filter(function (e) { return !e.isStub; });
    var stubs = all.filter(function (e) { return e.isStub; });
    var defs = FACETS[type] || [];
    var groups = facetGroups(defs, docs);
    var missables = docs.filter(function (e) { return e.missable; }).length;
    if (missables) groups.push({ group: 'missable', label: 'Missable', options: [{ value: '1', label: 'Missable only', count: missables }] });
    var active = {};
    groups.forEach(function (g) { if (query[g.group]) active[g.group] = query[g.group]; });
    return { all: all, docs: docs, stubs: stubs, list: applyFacets(defs, docs, query), groups: groups, active: active };
  }

  function typeSwitch(type, t, scope, query, find, filtered, info) {
    switch (type) {
      case 'control': return controlsBody(t.list, scope, find);
      case 'setting': return settingsBody(t.list, scope, find);
      case 'cheat': return cheatsBody(t.list, scope, find);
      case 'trophy': return trophiesBody(t.list, scope, query, find);
      case 'term': return termsBody(t.list, scope, find);
      default:
        return entitiesPaged(t.list, scope, int(query.n, 60), 60, {
          find: find, empty: filtered ? 'Nothing matches these filters.' : 'No ' + info.many + ' documented yet.'
        });
    }
  }

  // The part of a type page that the filter box redraws as the reader types.
  function typeBody(type, query, find) {
    var info = typeInfo(type);
    var t = typeLists(type, query);
    var scope = 'type:' + type;
    var filtered = t.list.length !== t.docs.length;
    var body = openly(scope, function () { return typeSwitch(type, t, scope, query, find, filtered, info); });
    // Controls count what exists for the reader's console.
    var docs = type === 'control' ? forConsole(t.docs) : t.docs;
    var list = type === 'control' ? forConsole(t.list) : t.list;
    var line;
    if (find) {
      var open = vis().split(list, { scope: scope }).shown.filter(matcher(find)).length;
      line = (open ? plural(open, info.one, info.many) : 'None') + ' match “' + find + '”';
    } else {
      line = filtered ? (list.length ? plural(list.length, info.one, info.many) : 'None') + ' match, of ' + fmt(docs.length) : plural(docs.length, info.one, info.many);
      if (type === 'control') line += ' for ' + label('platform', platform());
    }
    return '<p class="muted" role="status">' + esc(line) + '</p>' + body;
  }

  var FIND_HINT = {
    control: 'Try “phone”, “L3”, “swim” or “parachute”',
    setting: 'Try “aim”, “subtitles”, “camera” or “vibration”',
    cheat: 'Try “money”, “weather” or “armour”'
  };

  function browseType(params, query) {
    var u = ui(), s = store();
    query = query || {};
    var type = params.type;
    var info = typeInfo(type);
    var known = s.lookup('entity_type').byCode.get(type);
    var t = typeLists(type, query);
    if (!t.all.length) {
      if (!known) return notFound('No such list', 'There is no list of that kind in the Almanac.');
      return {
        title: info.title,
        html: page(u.pageHead(info.title, { kicker: groupOf(type), crumbs: [browseCrumb()] }) +
          u.empty('gap', 'No ' + info.many + ' documented yet.'))
      };
    }
    var find = finds[type] || '';
    var filterBox = t.docs.length > 15 && typeof u.field === 'function'
      ? '<div role="search">' + typed(function () {
          return u.field({
            type: 'search', name: 'find', label: 'Filter ' + info.many, value: find,
            placeholder: FIND_HINT[type] || 'Type to narrow the list', input: 'ref-find'
          });
        }) + '</div>'
      : '';
    var html = u.pageHead(info.title, { kicker: groupOf(type), lede: info.about || null, crumbs: [browseCrumb()] }) +
      filterBox +
      (t.groups.length ? u.facets(t.groups, t.active) : '') +
      '<div id="ref-list" class="stack">' + typeBody(type, query, find) + '</div>' +
      stubsSection(t.stubs, 'type:' + type + ':stubs');
    return { title: info.title, html: page(html) };
  }

  /* ================================================================
     #/e/:type/:slug — one entry
     ================================================================ */

  function closedEntity(e, v, scope) {
    var u = ui(), info = typeInfo(e.type), name = vis().name(e, { scope: scope });
    var why = v.reason === 'horizon'
      ? 'It belongs to a part of the story further ahead than you have chosen to look.'
      : 'Its name and details are a story spoiler at your current setting.';
    var actions = u.btn('Peek for this visit', { act: 'peek', data: { scope: scope }, kind: 'primary', icon: 'eye' }) +
      u.btn('Change what I see', { href: href('page', 'me'), kind: 'ghost' });
    var html = u.pageHead(name, {
      kicker: label('entity_type', e.type),
      crumbs: [browseCrumb(), { label: info.title, href: href('type', e.type) }]
    }) + u.empty('held', 'This entry is held back. ' + why, { action: actions });
    return { title: name, html: page(html) };
  }

  function yesNo(v) { return v === true ? 'Yes' : v === false ? 'No' : ''; }

  // Sub fields that ui.factTable does not show, as [label, html] rows.
  function extraRows(e) {
    var u = ui(), s = e.sub || {}, rows = [];
    function add(k, html) { if (html) rows.push({ k: k, v: html }); }
    function txt(v) { return v === null || v === undefined || v === '' ? '' : esc(v); }
    function chip(key) { return key ? u.entityChip(key) : ''; }
    switch (e.type) {
      case 'mission':
        add('Kind', txt(s.kind ? label('mission_kind', s.kind) : ''));
        if (e.chapter) add('Chapter', link(href('chapter', e.chapter), 'Chapter ' + esc(e.chapter)));
        break;
      case 'weapon':
        add('Comes fitted with', txt(s.preinstalled));
        add('Unique variant', yesNo(s.isUnique));
        add('Based on', chip(s.baseWeapon));
        add('Carries over', yesNo(s.isCarriedOver));
        break;
      case 'gear':
        add('Category', txt(s.category ? label('gear_category', s.category) : ''));
        add('How to get it', txt(s.unlockHow));
        add('What it does', txt(s.usage));
        break;
      case 'activity':
        add('Kind', txt(s.kind ? label('activity_kind', s.kind) : ''));
        add('Repeatable', yesNo(s.isRepeatable));
        add('Done as a duo', yesNo(s.isDuo));
        break;
      case 'app':
        add('How to get it', txt(s.unlockHow));
        break;
      case 'region':
        add('Part of', chip(s.parentRegion));
        break;
      case 'chapter':
        add('Ends with', chip(s.endsWithMission));
        if (s.number) add('Chapter page', link(href('chapter', s.number), 'Missions, cutoffs and what closes'));
        break;
      case 'system':
        add('Separate for each character', yesNo(s.isPerCharacter));
        break;
      case 'media':
        add('Kind', txt(s.kind ? label('media_kind', s.kind) : ''));
        break;
      case 'stat':
        add('Governs', s.governs ? (store().entity(String(s.governs)) ? chip(String(s.governs)) : txt(s.governs)) : '');
        break;
      case 'trophy':
        add('Hidden in the list', yesNo(s.isHidden));
        break;
      case 'cheat':
        add('Input', cheatInputs(e));
        add('Kind', txt(cheatKind(e) !== 'Other' ? cheatKind(e) : ''));
        break;
    }
    return rows;
  }

  function extrasTable(e) {
    var rows = extraRows(e);
    if (!rows.length) return '';
    return ui().table([{ key: 'k', label: 'Detail' }, { key: 'v', label: 'Value', html: true }], rows);
  }

  function listsFor(e) {
    var u = ui(), s = e.sub || {}, out = '';
    function block(title, items) {
      var b = bullets(items);
      if (b) out += section(u.sectionHead(title, { level: 3, count: items.length }) + b);
    }
    if (e.type === 'location') block('Services', s.services);
    if (e.type === 'app') block('What it does', s.functions);
    if (e.type === 'activity') block('Rewards', s.rewards);
    if (e.type === 'patch') block('Highlights', s.highlights);
    return out;
  }

  // Other entries and notes that point here through a sub field.
  function linkedLists(e) {
    var u = ui(), s = store(), out = '';
    var scope = sid('e', e.key);
    if (e.type === 'region') {
      var places = s.entities('location').filter(function (l) { return l.sub.region === e.key && !l.isStub; });
      var parts = s.entities('region').filter(function (r) { return r.sub.parentRegion === e.key; });
      if (parts.length) out += section(u.sectionHead('Areas within', { count: parts.length }) + openly(scope + ':areas', function () { return u.entityList(parts, { scope: scope + ':areas' }); }));
      if (places.length) out += section(u.sectionHead('Places here', { count: places.length }) + entitiesPaged(places, scope + ':places', 24, 24, { param: 'places' }));
    }
    if (e.type === 'character') {
      var given = s.entities('mission').filter(function (m) { return m.sub.giver === e.key; });
      if (given.length) out += section(u.sectionHead('Missions given', { count: given.length }) + openly(scope + ':given', function () { return u.entityList(given, { scope: scope + ':given' }); }));
    }
    if (e.type === 'patch') {
      var touched = s.claims().filter(function (c) {
        return c.patchEffects.some(function (p) { return p.patch === e.key; });
      });
      if (touched.length) {
        out += section(u.sectionHead('Notes this update touched', { count: touched.length }) +
          claimsPaged(touched, scope + ':touched', 20, 20, { param: 'touched', card: { showEntities: true } }));
      }
    }
    return out;
  }

  function missableBlock(e) {
    var m = e.missable;
    if (!m) return '';
    var u = ui(), s = store();
    var cut = m.cutoff ? s.entity(m.cutoff) : null;
    var when = cut ? 'Closes when ' + u.entityChip(cut) + ' starts.'
      : m.cutoffChapter ? 'Closes ' + (m.endOfChapter ? 'at the end of' : 'during') + ' chapter ' + esc(m.cutoffChapter) + '.'
      : 'When it closes is not documented yet.';
    var recNote = (s.lookup('miss_recovery').byCode.get(String(m.recovery)) || {}).note;
    var html = '<b>Missable.</b> ' + when + ' If missed: <b>' + esc(label('miss_recovery', m.recovery)) + '</b>' +
      (recNote ? ' (' + esc(recNote.charAt(0).toLowerCase() + recNote.slice(1)) + ')' : '') + '.' +
      (m.recoverHow ? ' How to get it back: ' + esc(m.recoverHow) : '') +
      (m.note ? ' ' + esc(m.note) : '') +
      (m.claim ? ' <a href="' + esc(href('claim', m.claim)) + '">Evidence</a>' : '');
    var out = u.note('warn', html);

    // Tickable when a checklist item covers this entry.
    var items = [];
    s.checklists().forEach(function (cl) {
      cl.items.forEach(function (it) { if (it.entity === e.key) items.push({ item: it, list: cl }); });
    });
    if (items.length) {
      var checks = typeof u.checkList === 'function'
        ? items.map(function (x) { return u.checkList([x.item], { checklist: x.list, scope: sid('e', e.key) + ':check' }); }).join('')
        : items.map(function (x) { return u.checkItem(x.item, { checklist: x.list }); }).join('');
      out += checks + '<p class="muted">On ' + items.map(function (x) { return link(href('checklist', x.list.key), esc(x.list.title)); }).join(', ') + '</p>';
    }
    return section(out);
  }

  var KIND_FIRST = ['warning', 'missable'];

  function claimsSection(e, query) {
    var u = ui(), s = store();
    var all = e.claims.map(s.claim).filter(Boolean);
    var head = u.sectionHead('What is known', { kicker: 'Notes', count: all.length || null });
    if (!all.length) return section(head + u.empty('gap', 'No notes about this entry yet.'));
    var scope = sid('e', e.key);
    var facets = '', list = all;
    if (all.length > 12) {
      var counts = countBy(all, function (c) { return c.status; });
      facets = u.facets([{
        group: 'status', label: 'Status',
        options: s.lookup('claim_status').filter(function (r) { return counts[r.code]; }).map(function (r) {
          return { value: r.code, label: r.label, count: counts[r.code], status: r.code };
        })
      }], { status: query.status });
      if (query.status) list = all.filter(function (c) { return c.status === query.status; });
    }
    var card = { showEntities: true, context: e.key };
    var body;
    if (list.length > 8) {
      var kindOf = function (c) {
        return c.kind === 'warning' ? 'warning' : (c.tags.indexOf('missables') >= 0 ? 'missable' : c.kind);
      };
      var order = KIND_FIRST.concat(s.lookup('claim_kind').map(function (r) { return r.code; }));
      var byKind = {};
      list.forEach(function (c) { (byKind[kindOf(c)] = byKind[kindOf(c)] || []).push(c); });
      Object.keys(byKind).forEach(function (k) { if (order.indexOf(k) < 0) order.push(k); });
      body = order.filter(function (k, i) { return byKind[k] && order.indexOf(k) === i; }).map(function (k) {
        return section(u.sectionHead(KIND_PLURAL[k] || label('claim_kind', k), { level: 3, count: byKind[k].length }) +
          openly(scope + ':' + k, function () { return u.claimList(byKind[k], Object.assign({ scope: scope + ':' + k }, card)); }));
      }).join('');
    } else {
      body = openly(scope, function () { return u.claimList(list, Object.assign({ scope: scope, empty: 'No notes with this status.' }, card)); });
    }
    return section(head + facets + body);
  }

  function heldSource(s) {
    var who = s.publisher || (s.community && s.community.name) || 'A source';
    return '<p>' + ui().tierStamp(s.tier) + ' ' + esc(who) + ' <span class="muted">· headline held back: story spoiler</span></p>';
  }

  function sourcesSection(e, query) {
    var u = ui(), s = store();
    var all = (e.sources || []).map(s.source).filter(Boolean);
    if (!all.length) return '';
    var showAll = query.sources === 'all';
    var list = showAll ? all : all.slice(0, 8);
    var rows = list.map(function (src) { return vis().source(src).open ? u.sourceRow(src) : heldSource(src); }).join('');
    var more = !showAll && all.length > list.length
      ? '<div class="cluster">' + u.btn('Show all ' + fmt(all.length) + ' sources', { act: 'ref-more', data: { param: 'sources', value: 'all' }, kind: 'ghost', icon: 'chev' }) + '</div>'
      : '';
    return section(u.sectionHead('Sources', { kicker: 'Where this entry comes from', count: all.length }) +
      '<div class="stack">' + rows + '</div>' + more);
  }

  function entityPage(params, query) {
    var u = ui(), s = store();
    query = query || {};
    var e = s.entity(params.type + ':' + params.slug);
    var info = typeInfo(params.type);
    if (!e) {
      var knownType = s.lookup('entity_type').byCode.get(params.type);
      return notFound('Entry not found', 'There is no entry at this address. It may have been renamed or merged.',
        knownType ? { label: 'All ' + info.title.toLowerCase(), href: href('type', params.type) } : null);
    }
    var scope = sid('entity', e.key);
    var v = vis().entity(e, { scope: scope });
    if (!v.open) return closedEntity(e, v, scope);

    // A peeked entry renders without redaction: the reader chose to see it.
    function render() {
    var parts = [u.entityHeader(e)];

    if (e.type === 'mission' && e.sub.isPointOfNoReturn) {
      parts.push(u.note('warn', '<b>Point of no return.</b> Starting this mission closes things for good. ' +
        '<a href="' + esc(href('before', e.key)) + '">Get ready for it</a>'));
    }
    if (e.type === 'cheat' && e.sub.isTrophyBlocking === true) {
      parts.push(u.note('warn', 'This cheat is recorded as <b>blocking trophies</b>.'));
    }

    var glance = u.factTable(e) + extrasTable(e);
    if (glance) parts.push(section(u.sectionHead('At a glance', { kicker: label('entity_type', e.type) }) + glance));
    parts.push(listsFor(e));
    var lv = u.levels(e);
    if (lv) parts.push(section(u.sectionHead('Levels', { count: e.levels.length }) + lv));
    parts.push(missableBlock(e));
    var rel = u.relations(e);
    if (rel) parts.push(section(u.sectionHead('Connections') + rel));
    parts.push(linkedLists(e));
    parts.push(claimsSection(e, query));
    parts.push(sourcesSection(e, query));
    parts.push('<p class="muted">' + link(href('page', 'about/corrections', { e: e.key }), 'Something wrong? Report it') + '</p>');

    return page(parts.join(''));
    }
    return { title: vis().name(e, { scope: scope }), html: v.peeked && vis().reveal ? vis().reveal(render) : render() };
  }

  /* ================================================================
     #/c/:key — one claim
     ================================================================ */

  function claimPage(params) {
    var u = ui(), s = store();
    var c = s.claim(params.key);
    if (!c) {
      return notFound('Note not found', 'There is no note at this address. It may have been merged into another or renamed.',
        { label: 'Search the Almanac', href: href('search') });
    }
    var scope = sid('claim', c.key);
    var v = vis().claim(c, { scope: scope });
    if (!v.open) {
      var why = v.reason === 'horizon' ? 'It is about a part of the story further ahead than you have chosen to look.'
        : v.reason === 'floor' ? 'Its evidence is below the floor you set.'
        : 'It is a story spoiler at your current setting.';
      // ui.claimFull renders only the action (when safe) or the veil with Peek.
      return {
        title: 'A note held back',
        html: page(u.pageHead('A note held back', { crumbs: [browseCrumb()], lede: why }) + u.claimFull(c))
      };
    }
    var domain = domainInfo(c.domain);
    var crumbs = [browseCrumb()];
    if (domain) crumbs.push({ label: domain.label, href: href('topic', c.domain) });
    var head = u.pageHead(label('claim_kind', c.kind) || 'Note', { kicker: 'Note' + (domain ? ' · ' + domain.label : ''), crumbs: crumbs });

    var extra = '';
    // claimFull already folds in the dispute of a disputed claim; a claim
    // that holds one side of a dispute without being disputed gets it here.
    if (c.dispute && c.status !== 'disputed') {
      var d = s.dispute(c.dispute);
      if (d) extra += section(u.sectionHead('The open question', { kicker: 'Dispute' }) + u.disputeBlock(d, { highlight: c.key }));
    }
    var report = '<p class="muted">' + link(href('page', 'about/corrections', { c: c.key }), 'Something wrong? Report this note') + '</p>';
    var full = v.peeked && vis().reveal ? vis().reveal(function () { return u.claimFull(c); }) : u.claimFull(c);
    return { title: clip(c.text, 70), html: page(head + full + extra + report) };
  }

  /* ================================================================
     #/topic/:domain — one research domain
     ================================================================ */

  function topicPage(params, query) {
    var u = ui(), s = store();
    query = query || {};
    var d = domainInfo(params.domain);
    if (!d) return notFound('No such subject', 'The Almanac has no subject by that name.');

    var all = s.claims({ domain: d.code });
    var chapter = int(query.chapter, 0);
    var filtered = s.claims({
      domain: d.code, kind: query.kind || null, status: query.status || null,
      audience: query.audience || null, chapter: chapter || null
    });
    if (query.sort === 'recent') {
      filtered = filtered.slice().sort(function (a, b) { return cmp(b.lastChecked || '', a.lastChecked || '') || (b.impact - a.impact); });
    }

    var byStatus = countBy(all, function (c) { return c.status; });
    var byKind = countBy(all, function (c) { return c.kind; });
    var byAud = {};
    all.forEach(function (c) { c.audiences.forEach(function (a) { byAud[a] = (byAud[a] || 0) + 1; }); });
    var chOpts = [1, 2, 3, 4, 5].map(function (n) {
      var k = all.filter(function (c) { return (c.chapterFrom || 1) <= n && (c.chapterTo || c.chapterFrom || 5) >= n; }).length;
      return { value: String(n), label: 'Ch ' + n, count: k };
    });
    var groups = [
      { group: 'status', label: 'Status', options: s.lookup('claim_status').filter(function (r) { return byStatus[r.code]; }).map(function (r) { return { value: r.code, label: r.label, count: byStatus[r.code], status: r.code }; }) },
      { group: 'kind', label: 'Kind', options: s.lookup('claim_kind').filter(function (r) { return byKind[r.code]; }).map(function (r) { return { value: r.code, label: r.label, count: byKind[r.code] }; }) },
      { group: 'chapter', label: 'Chapter', options: chOpts },
      { group: 'audience', label: 'For', options: s.lookup('audience').filter(function (r) { return byAud[r.code]; }).map(function (r) { return { value: r.code, label: r.label, count: byAud[r.code] }; }) }
    ].filter(function (g) { return g.options.length > 1; });
    var active = { status: query.status, kind: query.kind, chapter: query.chapter, audience: query.audience };

    var sortTabs = u.tabs([
      { key: 'strength', label: 'Strongest first', href: href('topic', d.code, withQ(query, { sort: null, n: null })) },
      { key: 'recent', label: 'Recently checked', href: href('topic', d.code, withQ(query, { sort: 'recent', n: null })) }
    ], query.sort === 'recent' ? 'recent' : 'strength');

    var held = vis().split(filtered).held;
    var isFiltered = filtered.length !== all.length;
    var line = (isFiltered ? (filtered.length ? plural(filtered.length, 'note') : 'None') + ' match, of ' + fmt(all.length) : plural(all.length, 'note')) +
      (held.total ? ' · ' + heldPhrase(held) : '');

    var list = claimsPaged(filtered, 'topic:' + d.code, int(query.n, 40), 40, {
      empty: isFiltered ? 'No notes match these filters.' : 'No notes documented yet.', card: { showEntities: true }
    });

    // Entries filed under this subject, as counts by type.
    var ents = s.entities().filter(function (e) { return e.domain === d.code && !e.isStub; });
    var entCounts = countBy(ents, function (e) { return e.type; });
    var entTypes = byLookup('entity_type', Object.keys(entCounts));
    var entHtml = entTypes.length
      ? section(u.sectionHead('Entries on this subject', { count: ents.length }) +
          '<nav class="cluster" aria-label="Entries on this subject">' + entTypes.map(function (t) {
            return u.btn(typeInfo(t).title + ' · ' + fmt(entCounts[t]), { href: href('type', t), kind: 'ghost' });
          }).join('') + '</nav>')
      : '';

    var html = u.pageHead(d.label, { kicker: 'Subject', lede: d.about, crumbs: [browseCrumb()] }) +
      muted(line) + (groups.length ? u.facets(groups, active) : '') + sortTabs +
      section(list) + entHtml;
    return { title: d.label, html: page(html) };
  }

  /* ================================================================
     #/glossary — game terms A to Z, and the Almanac's own marks
     ================================================================ */

  var STATUS_SHOWS = {
    confirmed: 'Plain text with a full mark.',
    reported: 'Plain text with the number of sources.',
    anecdotal: 'Tinted, and labelled as a community report.',
    lead: 'Folded away under “Unverified leads”.',
    disputed: 'Both positions side by side, and what would settle it.',
    patched: 'Struck through, with the update that changed it.',
    debunked: 'The myth, then what is true instead.'
  };

  var KIND_NOTES = {
    'hidden-feature': 'Something the game does not tell you',
    tip: 'Advice that saves time or trouble',
    strategy: 'A way to approach a mission or system',
    bug: 'Something broken, with or without a fix',
    rumour: 'Said around; not shown either way',
    'easter-egg': 'A joke, reference or secret'
  };

  var FRESH_ROWS = [
    ['fresh', 'Fresh', 'Checked within its shelf life.'],
    ['ageing', 'Ageing', 'Older than its shelf life. Probably still right.'],
    ['stale', 'Stale', 'More than twice its shelf life, or a fast-changing note not re-checked since the latest update.']
  ];

  function legend() {
    var u = ui(), s = store();
    var parts = [];
    function block(title, id, cols, rows, lead) {
      if (!rows.length) return;
      parts.push(section(u.sectionHead(title, { level: 3, id: id }) + (lead || '') + u.table(cols, rows)));
    }

    block('Status', 'gl-status',
      [{ key: 'm', label: 'Status', html: true }, { key: 'n', label: 'What it takes' }, { key: 't', label: 'How it shows' }],
      s.lookup('claim_status').map(function (r) { return { m: u.statusChip(r.code), n: r.note || '', t: STATUS_SHOWS[r.code] || '' }; }),
      muted('Every note carries one. It is a rule applied to the sources, not an opinion.'));

    block('Source tiers', 'gl-tiers',
      [{ key: 'm', label: 'Tier', html: true }, { key: 'n', label: 'Who' }],
      s.lookup('source_tier').map(function (r) { return { m: u.tierStamp(r.code) + ' ' + esc(r.label), n: r.note || '' }; }));

    var ceiling = VCA.profile ? VCA.profile.get().ceiling : null;
    block('Spoiler grades', 'gl-spoilers',
      [{ key: 'm', label: 'Grade', html: true }, { key: 'n', label: 'What it may reveal' }],
      s.lookup('spoiler_grade').map(function (r) { return { m: u.spoilerTag(r.code) || esc(r.code + ' · ' + r.label), n: r.note || '' }; }),
      ceiling === null ? '' : '<p class="muted">You see up to grade ' + esc(ceiling) + '. ' + link(href('page', 'me'), 'Change it') + '</p>');

    var shelves = {};
    s.lookup('claim_kind').forEach(function (r) {
      var d = VCA.fresh ? VCA.fresh.shelf(r.code) : 90;
      (shelves[d] = shelves[d] || []).push(r.label.toLowerCase());
    });
    var shelfText = Object.keys(shelves).map(Number).sort(function (a, b) { return a - b; }).map(function (d) {
      return d + ' days: ' + shelves[d].join(', ');
    }).join('. ');
    block('Freshness', 'gl-fresh',
      [{ key: 'm', label: 'Gauge', html: true }, { key: 'n', label: 'Means' }],
      FRESH_ROWS.map(function (r) { return { m: u.freshGauge({ level: r[0], label: r[1] }), n: r[2] }; }),
      muted('Each kind of note has a shelf life. ' + shelfText + '.'));

    block('Kinds of note', 'gl-kinds',
      [{ key: 'm', label: 'Kind', html: true }, { key: 'n', label: 'Means' }],
      s.lookup('claim_kind').map(function (r) { return { m: u.kindTag(r.code), n: r.note || KIND_NOTES[r.code] || '' }; }));

    block('How a source was read', 'gl-access',
      [{ key: 'm', label: 'Access' }, { key: 'n', label: 'Means' }, { key: 'e', label: 'Counts as evidence' }],
      s.lookup('access_mode').map(function (r) { return { m: r.label, n: r.note || '', e: r.counts_as_evidence ? 'Yes' : 'No' }; }));

    if (typeof u.impact === 'function') {
      block('Impact', 'gl-impact',
        [{ key: 'm', label: 'Pips', html: true }, { key: 'n', label: 'Means' }],
        s.lookup('impact_level').map(function (r) { return { m: u.impact(r.code), n: r.label }; }));
    }

    block('If you miss something', 'gl-missed',
      [{ key: 'm', label: 'Recovery' }, { key: 'n', label: 'Means' }],
      s.lookup('miss_recovery').map(function (r) { return { m: r.label, n: r.note || '' }; }));

    return parts.join('');
  }

  function jumpLink(text, target) {
    return '<a href="' + esc(href('page', 'glossary')) + '" data-act="ref-jump" data-target="' + esc(target) + '">' + esc(text) + '</a>';
  }

  function glossary() {
    var u = ui(), s = store();
    var terms = s.entities('term').filter(function (e) { return !e.isStub; });
    var scope = 'glossary';
    var split = vis().split(terms, { scope: scope });
    var letters = {}, order = [];
    split.shown.forEach(function (e) {
      var first = String(vis().name(e, { scope: scope }) || '').charAt(0).toUpperCase();
      var L = /[A-Z]/.test(first) ? first : '#';
      if (!letters[L]) { letters[L] = []; order.push(L); }
      letters[L].push(e);
    });
    order.sort(function (a, b) { return (a === '#') - (b === '#') || cmp(a, b); });
    var idOf = function (L) { return 'gl-' + (L === '#' ? 'num' : L); };

    var jumps = '<nav class="cluster" aria-label="Jump to">' +
      order.map(function (L) { return jumpLink(L, idOf(L)); }).join('') + jumpLink('The Almanac’s marks', 'gl-marks') + '</nav>';

    var termHtml = openly(scope, function () {
      return order.map(function (L) {
        return section(u.sectionHead(L === '#' ? '0–9' : L, { level: 3, id: idOf(L) }) + termList(letters[L], scope));
      }).join('');
    });
    if (!termHtml && !split.held.total) termHtml = u.empty('gap', 'No game terms documented yet.');

    var html = u.pageHead('Glossary', {
      kicker: 'Words and marks', crumbs: [browseCrumb()],
      lede: 'Words the game and its players use, then the marks this Almanac uses for status, sources, spoilers and freshness.'
    }) + jumps +
      section(u.sectionHead('Game terms', { kicker: 'A to Z', count: terms.length || null }) + termHtml + u.veil(split.held, scope)) +
      section(u.sectionHead('The Almanac’s marks', { kicker: 'Legend', id: 'gl-marks' }) + legend());
    return { title: 'Glossary', html: page(html) };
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
    ['entity', 'Entries', 8], ['claim', 'Notes', 10], ['guide', 'Guides', 5], ['checklist', 'Checklists', 4],
    ['dispute', 'Disputes', 3], ['source', 'Sources', 6]
  ];
  var PAGE = 40;
  // Where a reader can tell us what the Almanac lacks. The query is not put
  // in the address: it is the reader's to share or not.
  var ASK_ISSUE = 'https://github.com/samurairacy/vice-city-almanac/issues/new/choose';

  // One search per address: the live box, the status line and the results
  // all ask for the same query, so it is answered once.
  var lastRun = { q: null, r: null };
  function runQuery(q) {
    if (lastRun.q === q && lastRun.r) return lastRun.r;
    var s = store();
    var r = typeof s.query === 'function' ? s.query(q)
      : { q: q, terms: [], hits: s.search(q), total: 0, mode: 'all', missing: [], corrected: [], ignored: [] };
    lastRun = { q: q, r: r };
    return r;
  }

  // What the reader may see of one hit: the object and whether it is open.
  function hitView(h) {
    var s = store(), v = vis();
    var o, r;
    if (h.kind === 'claim') {
      o = s.claim(h.key); if (!o) return null;
      r = v.claim(o);
      return { obj: o, open: !!r.open, partial: !r.open && !!r.action };
    }
    if (h.kind === 'entity') { o = s.entity(h.key); return o ? { obj: o, open: !!v.entity(o).open } : null; }
    if (h.kind === 'guide') { o = s.guide(h.key); return o ? { obj: o, open: !!v.item({ spoiler: o.spoiler || 0 }).open } : null; }
    if (h.kind === 'checklist') {
      o = s.checklist ? s.checklist(h.key) : null;
      return o ? { obj: o, open: !!v.item({ spoiler: o.spoiler || 0 }).open } : null;
    }
    if (h.kind === 'source') { o = s.source(h.key); return o ? { obj: o, open: !!v.source(o).open } : null; }
    if (h.kind === 'dispute') {
      o = s.dispute(h.key); if (!o) return null;
      return { obj: o, open: (o.claims || []).some(function (k) { var c = s.claim(k); return c && v.claim(c).open; }) };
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
          ? u.claimList(p.shown, { scope: scope, sort: 'none', compact: true })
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
    } else if (kind === 'guide' || kind === 'checklist') {
      // No vis rule exists for guides or checklists; each is graded as an item.
      var gheld = { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] };
      var gopen = [];
      keys.map(kind === 'guide' ? s.guide : s.checklist).filter(Boolean).forEach(function (g) {
        var v = vis().item({ spoiler: g.spoiler || 0 }, { scope: scope });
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
  function bestMatch(best, shownHits, r) {
    var u = ui(), s = store();
    if (!best) return { html: '', used: {} };
    var used = {};
    used[best.h.kind + ' ' + best.h.key] = true;
    var full = best.h.matched && r.terms.length ? best.h.matched.length === r.terms.length : true;
    var body = '';
    if (best.h.kind === 'claim') {
      body = u.claimCard(best.obj, { showEntities: true, scope: 'search:best' });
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
    } else if (best.h.kind === 'checklist') {
      body = u.checklistRow(best.obj);
    } else {
      return { html: '', used: {} };
    }
    var head = u.sectionHead(full ? 'Best match' : 'Closest match', { kicker: 'Answer' });
    return { html: '<section class="stack search-best">' + head + '<div class="stack">' + body + '</div></section>', used: used };
  }

  // Remarks above the results: what was searched for, a corrected spelling,
  // words nothing visible mentions. All from shown results only.
  function searchRemarks(r, shownHits) {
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
          ' <span class="muted">(you typed ' + fixes.map(function (f) { return '“' + esc(f.typed) + '”'; }).join(', ') + ')</span>';
      }) + '</p>');
    }

    var absent = terms.filter(function (t, ti) { return !seenTerm[ti]; }).map(function (t) { return t.word; });
    var anyFull = shownHits.some(function (x) { return (x.h.matched || []).length === terms.length; });
    if (shownHits.length && terms.length > 1 && !anyFull) {
      lines.push('<p class="search-note">' + typed(function () {
        return 'No single entry you can see matches every word, so these come closest.' +
          (absent.length ? ' Nothing you can see mentions ' + absent.map(function (w) { return '“' + esc(w) + '”'; }).join(' or ') + '.' : '');
      }) + '</p>');
    }

    if (r.ignored && r.ignored.length && terms.length) {
      lines.push('<p class="search-terms muted">' + typed(function () {
        return 'Searched for ' + terms.map(function (t) { return '<span class="search-word">' + esc(t.word) + '</span>'; }).join(' ') +
          '<span class="sr-only">; common words were left out</span>';
      }) + '</p>');
    }
    return lines.length ? '<div class="search-remarks stack">' + lines.join('') + '</div>' : '';
  }

  function searchResults(q, query) {
    var u = ui(), s = store();
    var tag = query.tag || null;
    var kind = query.kind && SEARCH_KINDS.some(function (k) { return k[0] === query.kind; }) ? query.kind : null;
    var r = runQuery(q);
    var hits = r.hits || [];
    if (tag) {
      hits = hits.filter(function (h) {
        if (h.kind !== 'claim') return false;
        var c = s.claim(h.key); return c && c.tags.indexOf(tag) >= 0;
      });
    }

    var out = '';
    var tagObj = tag ? s.tag(tag) : null;
    if (tag) {
      out += '<p class="muted">Notes tagged #' + esc(tagObj ? tagObj.label : tag) + ' only. ' + link(href('search', q), 'Search everything') + '</p>';
    }
    // A query that is exactly a tag gets a way to the tag's own list.
    var exact = !tag ? s.tag(String(q).trim().toLowerCase().replace(/\s+/g, '-')) : null;
    if (exact) out += '<p>' + link(href('tag', exact.key), 'Every note tagged #' + esc(exact.label) + ' (' + fmt(exact.count) + ')') + '</p>';

    if (!hits.length) {
      var gone = !(r.terms || []).length;
      return out + u.empty('gap', gone
        ? 'Those are all very common words. Name a thing in the game: a mission, a place, a setting.'
        : 'The Almanac has nothing documented on “' + q + '” yet' + (tag ? ' among notes with that tag' : '') + '.',
        { action: u.btn('Browse instead', { href: href('page', 'browse'), kind: 'ghost', icon: 'browse' }) +
          (gone ? '' : u.btn('Tell us it is missing', { href: ASK_ISSUE, kind: 'ghost', icon: 'gap' })) });
    }

    // Visibility, once per hit, in rank order.
    var views = [];
    hits.forEach(function (h) { var v = hitView(h); if (v) views.push({ h: h, obj: v.obj, open: v.open, partial: v.partial }); });
    var shownHits = views.filter(function (x) { return x.open || x.partial; });

    var by = {};
    SEARCH_KINDS.forEach(function (k) { by[k[0]] = []; });
    var total = 0;
    views.forEach(function (x) { if (by[x.h.kind]) { by[x.h.kind].push(x.h.key); total++; } });

    var tabItems = [{ key: 'all', label: 'All', count: total, href: href('search', q, { tag: tag }) }];
    SEARCH_KINDS.forEach(function (k) {
      if (by[k[0]].length) tabItems.push({ key: k[0], label: k[1], count: by[k[0]].length, href: href('search', q, { tag: tag, kind: k[0] }) });
    });

    out += searchRemarks(r, shownHits);

    if (!shownHits.length) {
      out += u.empty('held', 'Everything that matches is held back by your settings. Each group below says why.',
        { action: { label: 'Change what I see', href: href('page', 'me'), kind: 'ghost' } });
    }

    out += u.tabs(tabItems, kind || 'all');

    if (kind) {
      if (!by[kind].length) return out + u.empty('none', 'None of that kind match.');
      return out + searchGroup(kind, by[kind], q, query, true);
    }

    // Answer first: the strongest open hit, then the groups, ordered by
    // where their first visible result ranks.
    var lead = shownHits.filter(function (x) { return x.open && x.h.kind !== 'source' && x.h.kind !== 'dispute'; })[0] || null;
    var best = bestMatch(lead, shownHits, r);
    out += best.html;

    var firstShown = {};
    views.forEach(function (x, i) { if ((x.open || x.partial) && firstShown[x.h.kind] === undefined) firstShown[x.h.kind] = i; });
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

  function resultsFor(q, query) {
    if (q) return searchResults(q, query);
    if (query.tag) return tagListing(query.tag, query);
    return searchLanding();
  }

  function statusText(q, query) {
    if (!q) return '';
    var n = (runQuery(q).hits || []).length;
    return n ? plural(n, 'result') + ' for ' + q : 'Nothing documented yet for ' + q;
  }

  function searchPage(params, query) {
    var u = ui();
    query = query || {};
    var q = String(query.q || '').trim();
    var form = '<form role="search" data-submit="search">' + typed(function () {
      return u.field({
        type: 'search', name: 'q', label: 'Search the Almanac', value: q,
        placeholder: 'Missions, weapons, settings, tips…', input: 'ref-search-live'
      });
    }) + '</form>';
    var title = q ? 'Search: ' + q : query.tag ? 'Tag: #' + query.tag : 'Search';
    var html = u.pageHead('Search', { kicker: 'Find', lede: 'Ask the way you would ask a friend. Anything held back by your settings is counted, not shown.' }) +
      form + '<p id="ref-status" class="sr-only" aria-live="polite">' + esc(statusText(q, query)) + '</p>' +
      '<div id="ref-results" class="stack">' + resultsFor(q, query) + '</div>';
    return {
      title: title,
      html: page(html),
      after: function (root) {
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

  // Go to the current page with a changed query, read from the address bar
  // (not app.js's memory of it, which live search updates bypass).
  function replaceQuery(patch) {
    var cur = currentAddress();
    var qy = withQ(cur.query, patch);
    var hash = VCA.buildHash ? VCA.buildHash(cur.path, qy) : null;
    if (hash && VCA.go) VCA.go(hash, { replace: true, keepScroll: true });
    else if (VCA.setQuery) VCA.setQuery(patch);
  }

  act('ref-more', function (el, ev, d) {
    if (!d.param) return;
    var patch = {};
    patch[d.param] = d.value;
    replaceQuery(patch);
  });

  act('ref-jump', function (el, ev, d) {
    var t = d.target ? document.getElementById(d.target) : null;
    if (!t) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    t.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  });

  // The filter box on a type list: redraw only the list as the reader types.
  var findTimer = null;
  act('ref-find', function (el) {
    window.clearTimeout(findTimer);
    findTimer = window.setTimeout(function () {
      var region = document.getElementById('ref-list');
      if (!region || !document.body.contains(el)) return;
      var cur = currentAddress();
      var m = /^\/browse\/([^/]+)$/.exec(cur.path || '');
      if (!m) return;
      var type = decodeURIComponent(m[1]);
      var v = String(el.value || '').trim();
      if (v) finds[type] = v; else delete finds[type];
      region.innerHTML = typeBody(type, withQ(cur.query, { n: null }), v);
    }, 150);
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

  // Live results while typing: only the results region is replaced, so the
  // field keeps focus and caret. The address follows along without a render.
  var liveTimer = null;
  act('ref-search-live', function (el) {
    window.clearTimeout(liveTimer);
    liveTimer = window.setTimeout(function () {
      var region = document.getElementById('ref-results');
      if (!region || !document.body.contains(el)) return;
      var cur = currentAddress();
      if (cur.path !== '/search') return;
      var q = String(el.value || '').trim();
      var query = withQ(cur.query, { q: q || null, n: null });
      region.innerHTML = resultsFor(q, query);
      var status = document.getElementById('ref-status');
      if (status) status.textContent = statusText(q, query);
      try { window.history.replaceState(null, '', href('search', q, { tag: query.tag, kind: query.kind })); } catch (err) { /* file:// quirks */ }
      document.title = (q ? 'Search: ' + q : 'Search') + ' · Vice City Almanac';
    }, 220);
  });

  /* ================================================================
     Routes
     ================================================================ */

  route('/browse', browse);
  route('/browse/:type', browseType);
  route('/e/:type/:slug', entityPage);
  route('/c/:key', claimPage);
  route('/topic/:domain', topicPage);
  route('/glossary', glossary);
  route('/search', searchPage);
})();
