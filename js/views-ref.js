/* Vice City Almanac · views-ref.js
 *
 * The reference pages: the index (#/browse), one kind of entry
 * (#/browse/<type>), one entry (#/e/<type>/<slug>), one claim (#/c/<key>),
 * one research domain (#/topic/<domain>), and the glossary and legend
 * (#/glossary). Search lives in js/views-search.js.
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
  // A name from the address looked up in a table of this file: its own
  // entries only, so "constructor" or "__proto__" is an unknown name, not
  // a property every object has.
  function ownOf(table, name) { return Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined; }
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
  function typed(fn) { return ui().typed(fn); }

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
  // names, summary, the kind its card prints ("Point of interest": the
  // field holds a code, "poi", and a reader types the word they see), and
  // the text of its type-specific fields. UX-115: each piece as the rule
  // gives it (VCA.vis.redact), so a held name inside an open entry's text
  // is its stand-in here too: typing it finds nothing the reader cannot
  // see, and the stand-in's own words find the cards that print them. An
  // open alias or field the entry page shows still matches.
  function haystack(e) {
    var bits = [e.name, e.summary].concat(e.aliases || []);
    var s = e.sub || {};
    var kl = ui().kindLabel;
    if (typeof kl === 'function') bits.push(kl(e));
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
    var redact = vis().redact;
    return norm(bits.map(function (b) { return b === null || b === undefined ? '' : redact ? redact(String(b)) : String(b); }).join(' '));
  }

  function matcher(find) {
    var words = norm(find).split(' ').filter(Boolean), memo = {};
    return function (e) {
      if (!words.length) return true;
      var h = memo[e.key] === undefined ? (memo[e.key] = haystack(e)) : memo[e.key];
      return words.every(function (w) { return h.indexOf(w) >= 0; });
    };
  }

  // Filter text on a type list lives in the address (?find=), written as the
  // reader types (VCA.noteQuery), so the box and the address never differ: a
  // reload, a shared link and Back keep it, and a chip pressed next keeps it too.
  function findOf(query) { return String((query && query.find) || '').trim().slice(0, 80); }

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
    var none = opts.find && !p.matched ? u.empty('none', { html: u.typed(opts.find, 'Nothing here matches “\u0001”.') }) : '';
    if (!p.shown.length && !p.held.total) return none || u.empty('none', opts.empty || 'None documented yet.');
    return none + (p.shown.length ? u.entityList(p.shown, { scope: scope, meta: opts.meta }) : '') +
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
    var t = ownOf(TYPES, code);
    if (t) return { title: t[0], one: t[1], many: t[2], about: t[3] };
    // A kind declared in data (D-067) describes itself in its entity_type row.
    var r = store().lookup('entity_type').byCode.get(code) || {}, l = label('entity_type', code);
    return { title: r.plural || l, one: l.toLowerCase(), many: String(r.plural || l).toLowerCase(), about: r.about || '' };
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
    var r = store().lookup('entity_type').byCode.get(code);
    return r && r.grp && GROUPS.some(function (g) { return g[0] === r.grp; }) ? r.grp : 'Other';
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
     Hub helpers. Local for now; each is listed in
     docs/qa/reports/reference-pages.md as a candidate to move into
     store.js (data shape) or ui.js (markup).
     ================================================================ */

  function ent(key) { return key ? store().entity(key) : null; }
  function lc(v) { return String(v === null || v === undefined ? '' : v).toLowerCase(); }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

  // The "Something is missing" issue form, as the About page links to the
  // issue forms. A link, not a request: nothing leaves until the reader
  // follows it. Only an open subject's name goes into the title.
  var ISSUE_NEW = 'https://github.com/samurairacy/vice-city-almanac/issues/new';
  function missingHref(what) {
    return ISSUE_NEW + '?template=6-missing.yml&title=' + encodeURIComponent('Missing: ' + (what || ''));
  }
  function missingLink(what, text) {
    return '<a href="' + esc(missingHref(what)) + '" target="_blank" rel="noopener">' + esc(text || 'Tell us what is missing') + '</a>';
  }

  /* ---------- regions: the tree the store exposes through parentRegion ---------- */

  var kidsCache = null;
  function regionKids() {
    if (kidsCache) return kidsCache;
    kidsCache = {};
    store().entities('region').forEach(function (r) {
      var p = r.sub && r.sub.parentRegion;
      if (p) (kidsCache[p] = kidsCache[p] || []).push(r.key);
    });
    return kidsCache;
  }

  // The region and every region inside it, at any depth: { key: true }.
  var setCache = {};
  function regionSet(key) {
    if (!key) return {};
    if (setCache[key]) return setCache[key];
    var set = {};
    (function walk(k, depth) {
      if (set[k] || depth > 16) return;
      set[k] = true;
      (regionKids()[k] || []).forEach(function (c) { walk(c, depth + 1); });
    })(key, 0);
    return (setCache[key] = set);
  }

  // This region, then its parent, and so on up: [key, ...].
  function regionChain(key) {
    var out = [], seen = {}, k = key;
    while (k && !seen[k]) {
      seen[k] = true;
      out.push(k);
      var r = ent(k);
      k = r && r.sub ? r.sub.parentRegion : null;
    }
    return out;
  }

  // The place an entry is at: itself for a place, its own location field,
  // or the target of its "is located in" link.
  function placeKeyOf(e) {
    if (!e) return null;
    if (e.type === 'location') return e.key;
    if (e.sub && e.sub.location) return e.sub.location;
    var r = vis().edges(e, 'out', 'located-in')[0];
    return r ? r.to : null;
  }

  // The region an entry is in: its own region field, or its place's.
  function regionOf(e) {
    if (!e) return null;
    if (e.type === 'region') return e.key;
    if (e.sub && e.sub.region) return e.sub.region;
    var p = placeKeyOf(e);
    if (p && p !== e.key) {
      var pe = ent(p);
      if (pe) return pe.type === 'region' ? pe.key : (pe.sub && pe.sub.region) || null;
    }
    return null;
  }

  // In a region when its own region is, or any place it is linked to as
  // "located in" lies there: a set spread over five counties is in each.
  function inRegion(e, set) {
    var r = regionOf(e);
    if (r && set[r]) return true;
    return vis().edges(e, 'out', 'located-in').some(function (x) {
      var p = ent(x.to);
      var pr = p ? (p.type === 'region' ? p.key : p.sub && p.sub.region) : null;
      return !!(pr && set[pr]);
    });
  }

  /* ---------- kinds: the membership rule search's group words use ---------- */

  // An entry belongs to a kind when its own kind is that kind, or one of a
  // place's services is (case-insensitive). The same rule as groupMembers in
  // js/store.js, so "gun shops" counts the same here as in search.
  function kindMatch(e, want) {
    want = lc(want);
    if (!want) return true;
    if (lc(e.sub && e.sub.kind) === want) return true;
    var sv = e.sub && e.sub.services;
    sv = Array.isArray(sv) ? sv : String(sv || '').split(/[,;]\s*/);
    return sv.some(function (x) { return lc(x) === want; });
  }

  // What a place offers, by the first entry of its services list (the data
  // puts the kind first: clothing, electronics, haircuts, tattoos, train…).
  // A figure ("1 slot", "membership: $600", "$15,000") is not a kind, and a
  // place whose own kind already says what it is (a gym, a safehouse, a
  // garage) has none. The same word then matches through kindMatch, as
  // search's groups do.
  var SERVICE_KIND_OF = { shop: 1, service: 1, poi: 1 };
  function serviceKind(e) {
    if (!e || !e.sub || !SERVICE_KIND_OF[e.sub.kind]) return null;
    var sv = e && e.sub && e.sub.services;
    sv = Array.isArray(sv) ? sv : sv ? [sv] : [];
    var w = String(sv[0] || '').trim();
    return w && !/[\d:$]/.test(w) ? lc(w) : null;
  }

  var KIND_TABLE = { location: 'location_kind', activity: 'activity_kind', mission: 'mission_kind', media: 'media_kind' };

  // "Gun shops" for location/weapons: search's own word for the group first,
  // then the lookup table's label, then the word itself.
  function kindLabel(type, kind) {
    var rows = store().rows ? store().rows('search_group') : [];
    var g = rows.filter(function (r) { return r.entity_type === type && lc(r.kind) === lc(kind) && r.label; })[0];
    if (g) return g.label;
    var table = KIND_TABLE[type];
    if (table) {
      var row = store().lookup(table).byCode.get(String(kind));
      if (row) return row.label;
    }
    return cap(kind);
  }

  // Plural label for a location kind on a region page.
  var PLACE_GROUPS = [
    ['hideout', 'Robbery sites'], ['weapons', 'Gun shops'], ['shop', 'Shops'], ['garage', 'Garages'],
    ['safehouse', 'Safehouses'], ['gym', 'Gyms'], ['range', 'Shooting ranges'], ['service', 'Services'],
    ['interior', 'Interiors'], ['poi', 'Points of interest']
  ];
  // Groups a region page always names, so an empty one says so.
  var PLACE_GROUPS_ALWAYS = { hideout: 1, weapons: 1, shop: 1, garage: 1, safehouse: 1, gym: 1 };

  /* ---------- one function for every list, count and chip ---------- */

  // An entry passes the filters in the address. skip: one filter group to
  // leave out (to count the options of that group against the others).
  function passes(e, q, defs, skip) {
    if (skip !== 'missable' && q.missable && !e.missable) return false;
    if (skip !== 'region' && q.region && !inRegion(e, regionSet(q.region))) return false;
    if (skip !== 'kind' && q.kind) {
      var kd = defs.filter(function (d) { return d.group === 'kind'; })[0];
      var ok = kd && !kd.table ? lc(kd.get(e)) === lc(q.kind) : kindMatch(e, q.kind);
      if (!ok) return false;
    }
    return defs.every(function (d) {
      return d.group === 'kind' || d.group === skip || !q[d.group] || String(d.get(e)) === String(q[d.group]);
    });
  }

  // Everything a type list shows and counts, in order. The heading, the
  // chips, the index card and every "N in this list" link read this.
  function browseSet(type, query) {
    query = query || {};
    var all = store().entities(type);
    var docs = all.filter(function (e) { return !e.isStub; });
    var stubs = all.filter(function (e) { return e.isStub; });
    var defs = (ownOf(FACETS, type) || []).concat([SUBJECT_FACET]);
    var region = query.region ? ent(query.region) : null;
    if (region && region.type !== 'region') region = null;
    var q = Object.assign({}, query, { region: region ? region.key : null });
    var list = docs.filter(function (e) { return passes(e, q, defs, null); });
    return { type: type, all: all, docs: docs, stubs: stubs, defs: defs, query: q, region: region, list: list };
  }

  function countIn(type, query) { return browseSet(type, query).list.length; }

  // The address of a filtered list, built the one way.
  function listHref(type, query) { return href('type', type, query); }

  /* ---------- small renderers ---------- */

  // Chips for entries through the visibility rule, with the veil when any
  // is held. Returns { html, shown, held }.
  // chipsVeiled(keys, scope, {rank}): with rank, a row of more than
  // RANK_OVER chips is put in order of relevance, the score the lists use
  // (standing: billed cast, then the better documented, then A to Z). A row
  // with an order of its own keeps it: one made only of missions (the
  // story's) or only of collectibles (their set's numbers). The order is
  // taken over the chips shown, and standing reads only what is open, so
  // nothing held can move a chip. `ranked` says the row was put in order.
  var RANK_OVER = 12;
  function ownOrder(list) {
    return list.every(function (x) { return x.type === 'mission'; }) || list.every(function (x) { return x.type === 'collectible'; });
  }
  function chipsVeiled(keys, scope, opts) {
    var list = [], seen = {};
    (keys || []).forEach(function (k) { var e = ent(k); if (e && !seen[e.key]) { seen[e.key] = true; list.push(e); } });
    var split = vis().split(list, { scope: scope });
    var u = ui(), shown = split.shown;
    var ranked = !!(opts && opts.rank) && shown.length > RANK_OVER && !ownOrder(shown);
    if (ranked) shown = shown.slice().sort(orderCmp('rel'));
    var html = shown.length ? '<span class="cluster hub-chips"' + (ranked ? ' data-order="rel"' : '') + '>' + shown.map(function (e) { return u.entityChip(e, { scope: scope }); }).join('') + '</span>' : '';
    return { html: html, shown: shown, held: split.held, ranked: ranked };
  }

  function heldBits(held) {
    return { total: held.total, spoiler: held.spoiler, horizon: held.horizon, floor: held.floor, items: held.items || [] };
  }

  function addHeld(into, held) {
    into.total += held.total; into.spoiler += held.spoiler; into.horizon += held.horizon; into.floor += held.floor;
    into.items = into.items.concat(held.items || []);
    return into;
  }

  function noHeld() { return { total: 0, spoiler: 0, horizon: 0, floor: 0, items: [] }; }

  // A [label, html] ledger in the markup ui.factTable uses, so the two read
  // as one list. v is trusted HTML; k is escaped here.
  function ledger(rows) {
    rows = rows.filter(function (r) { return r && r.v; });
    if (!rows.length) return '';
    return '<dl class="facts">' + rows.map(function (r) {
      return '<div class="fact"><dt>' + esc(r.k) + '</dt><dd>' + r.v + '</dd></div>';
    }).join('') + '</dl>';
  }

  // The fact table and a ledger, joined into one list when they meet.
  function joinFacts(a, b) {
    if (/<\/dl>$/.test(a) && /^<dl class="facts">/.test(b)) return a.slice(0, -5) + b.slice('<dl class="facts">'.length);
    return a + b;
  }

  /* ================================================================
     #/browse — the index
     ================================================================ */

  // opts.face: a picture (trusted HTML from ui.entityFigure) the front page
  // puts on the card; Browse passes none.
  function typeCard(t, opts) {
    var u = ui(), info = typeInfo(t.code);
    var docs = store().entities(t.code).filter(function (e) { return !e.isStub; });
    var held = vis().split(docs).held;
    var line = plural(docs.length, info.one, info.many) + (held.total ? ' · ' + heldPhrase(held) : '');
    return '<article class="stack' + (opts && opts.face ? ' has-face' : '') + '">' +
      u.sectionHead(info.title, { level: 3, href: href('type', t.code), linkLabel: 'Open' }) + (opts && opts.face ? opts.face : '') +
      (info.about ? '<p>' + esc(info.about) + '</p>' : '') + muted(line) + '</article>';
  }

  // The kinds of entry, grouped as Browse groups them: [[group, [type]]],
  // empty groups dropped. The front page reads the same groups (D-091).
  function kindGroups() {
    var types = store().types(), byCode = {}, used = {};
    types.forEach(function (t) { byCode[t.code] = t; });
    var codes = types.map(function (t) { return t.code; });
    return GROUPS.map(function (g) {
      return [g[0], g[1].concat(codes.filter(function (c) { return g[1].indexOf(c) < 0 && groupOf(c) === g[0]; }))];
    }).concat([['Other', codes.filter(function (c) { return groupOf(c) === 'Other'; })]]).map(function (g) {
      return [g[0], g[1].filter(function (c) { return byCode[c] && !used[c]; }).map(function (c) { used[c] = true; return byCode[c]; })];
    }).filter(function (g) { return g[1].length; });
  }
  VCA.views = VCA.views || {};
  VCA.views.kindGroups = kindGroups;
  VCA.views.typeCard = typeCard;

  // The front page's tile for a kind (D-091): a picture (trusted HTML from
  // ui.entityPicture) or the kind's icon, the name, the count with what is
  // held back, and the kind's one line (shown only on wide screens).
  function typeTile(t, opts) {
    var u = ui(), info = typeInfo(t.code);
    var docs = store().entities(t.code).filter(function (e) { return !e.isStub; });
    var held = vis().split(docs).held;
    var line = (docs.length ? plural(docs.length, info.one, info.many) : 'None documented yet') + (held.total ? ' · ' + heldPhrase(held) : '');
    var pic = opts && opts.picture ? '<span class="fp-tile-pic">' + opts.picture + '</span>'
      : '<span class="fp-tile-pic is-icon">' + u.typeIcon(t.code) + '</span>';
    return '<a class="fp-tile" href="' + esc(href('type', t.code)) + '">' + pic +
      // Name, then the line about the kind, then the count, as Browse's card
      // has them; the count is shown before the line by the style sheet.
      '<span class="fp-tile-name">' + esc(info.title) + '</span>' +
      (info.about ? '<span class="fp-tile-about">' + esc(info.about) + '</span>' : '') +
      '<span class="fp-tile-n">' + esc(line) + '</span></a>';
  }
  VCA.views.typeTile = typeTile;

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
    dest('Stuck? Known problems', 'stuck', 'warn', null);
    dest('Guides', 'guides', 'entry', s.guides().length);
    dest('Pulse', 'pulse', 'community', s.claims({ community: true }).length + s.disputes().length);
    dest('Disputes', 'disputes', 'unsure', s.disputes().length);
    dest('Changes', 'changes', 'edit', s.runs().length);
    dest('Patches', 'patches', 'patch', s.patches().filter(function (p) { return !p.isStub; }).length);
    dest('Sources', 'sources', 'method', s.sources().length);
    dest('Glossary', 'glossary', 'term', null);
    dest('The Lab', 'lab', 'system', null);
    dest('About', 'about', 'info', null);

    var typeHtml = kindGroups().map(function (g) {
      return section(u.sectionHead(g[0], { kicker: 'Entries' }) + '<div class="grid">' + g[1].map(function (t) { return typeCard(t); }).join('') + '</div>');
    }).join('');

    var domains = s.domains();
    var domainHtml = domains.length
      ? section(u.sectionHead('Subjects', { kicker: 'Research domains', count: domains.length }) +
          '<div class="grid">' + domains.map(domainCard).join('') + '</div>')
      : '';

    var html = u.pageHead('Browse', { kicker: 'The index', lede: 'Every kind of entry and every subject the Almanac covers.' }) +
      '<nav class="cluster" aria-label="Destinations">' + dests.join('') + '</nav>' +
      jumpRow(typeHtml + domainHtml) +
      (typeHtml || u.empty('gap', 'No entries documented yet.')) + domainHtml +
      '<p class="muted">Looked for something and it is not here? ' + missingLink('', 'Tell us what is missing') + '.</p>';
    return { title: 'Browse', html: page(html) };
  }

  /* ================================================================
     #/browse/:type — all entries of one type
     ================================================================ */

  function cheatKind(e) {
    var m = /^(.+?) cheat\b/i.exec(e.summary || '');
    return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : 'Other';
  }

  // A station's format, read from its description until media has a field
  // for it: "Music radio station: …", "Talk radio station, …", "Hidden …".
  function mediaFormat(e) {
    var fv = factValue(e, 'format');
    if (fv) return String(fv);
    var t = e.summary || '';
    var m = /^(Music|Talk) (?:radio )?station\b/i.exec(t);
    if (m) return m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
    if (/^Hidden\b/i.test(t)) return 'Hidden, unlocked in play';
    return 'Other';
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

  // UX-069: a subject page's "Activities · 12" opens the list with
  // ?subject=, so it shows the twelve. The row is a chip row of its own,
  // shown only while it is on (every list would otherwise grow a row of
  // subjects), and "Clear filters" clears it with the rest.
  var SUBJECT_FACET = { group: 'subject', label: 'Subject', get: function (e) { return e.domain; }, table: 'domain', onlyActive: true };

  var FACETS = {
    mission: [
      // The chapters past the reader's reach are one chip, "Later": a chip
      // for each would be several chips of one name (C1), and would sort the
      // missions ahead into chapters, which their cards do not say.
      { group: 'chapter', label: 'Chapter', get: function (e) { return !e.chapter || vis().chapterShown(e.chapter) ? e.chapter : 'later'; },
        name: function (v) { return v === 'later' ? 'Later' : 'Ch ' + v; } },
      { group: 'kind', label: 'Kind', get: function (e) { return e.sub.kind; }, table: 'mission_kind' }
    ],
    character: [{ group: 'role', label: 'Role', get: function (e) { return e.sub.role; }, table: 'character_role', openOnly: true }],
    weapon: [{ group: 'class', label: 'Class', get: function (e) { return e.sub.weaponClass; }, table: 'weapon_class' }],
    vehicle: [
      { group: 'class', label: 'Class', get: function (e) { return e.sub.vehicleClass; }, table: 'vehicle_class' },
      { group: 'set', label: 'Standout set', get: function (e) { return setOfVehicle(e); } },
      { group: 'tracker', fact: 'tracker', get: function (e) { return factValue(e, 'tracker'); } }
    ],
    'collectible-set': [{ group: 'hundred', label: '100% checklist', get: onHundred,
      name: function (v) { return v === 'line' ? 'A line of its own' : 'Not a line of its own'; } }],
    control: [{ group: 'context', label: 'Context', get: function (e) { return e.sub.context; }, table: 'control_context' }],
    trophy: [{ group: 'grade', label: 'Grade', get: function (e) { return e.sub.grade; }, table: 'trophy_grade' }],
    location: [{ group: 'kind', label: 'Kind', get: function (e) { return e.sub.kind; }, table: 'location_kind' },
      { group: 'slots', fact: 'slots', get: function (e) { return factValue(e, 'slots'); },
        name: function (v) { return plural(Number(v), 'slot'); } }],
    activity: [{ group: 'kind', label: 'Kind', get: function (e) { return e.sub.kind; }, table: 'activity_kind' }],
    gear: [{ group: 'category', label: 'Category', get: function (e) { return e.sub.category; }, table: 'gear_category' }],
    item: [{ group: 'category', label: 'Category', get: function (e) { return e.sub.category; }, table: 'item_category' }],
    media: [{ group: 'kind', label: 'Kind', get: function (e) { return e.sub.kind; }, table: 'media_kind' },
      { group: 'format', fact: 'format', get: mediaFormat }],
    cheat: [{ group: 'kind', label: 'Kind', get: cheatKind }],
    setting: [{ group: 'menu', label: 'Menu', get: settingSection }]
  };

  // Chips counted the way the list is filtered: each option's count is what
  // the list would hold with that option chosen and the other filters kept.
  function facetGroups(set) {
    var defs = set.defs, docs = set.docs, q = set.query;
    return defs.map(function (d) {
      var base = docs.filter(function (e) { return passes(e, q, defs, d.group); });
      var viaKind = d.group === 'kind' && !!d.table;
      var values = Object.keys(countBy(docs, d.get));
      if (d.table) values = byLookup(d.table, values);
      else values.sort(function (a, b) { return (isFinite(a) && isFinite(b)) ? a - b : cmp(a, b); });
      var options = values.map(function (v) {
        var n = base.filter(function (e) { return viaKind ? kindMatch(e, v) : String(d.get(e)) === String(v); }).length;
        return { value: v, label: d.name ? d.name(v) : d.table ? label(d.table, v) : v, count: n };
      }).filter(function (o) { return o.count || lc(q[d.group]) === lc(o.value); });
      // A facet marked openOnly offers a value only when the reader can open
      // an entry that has it: a role held by nobody they have met is not a chip.
      if (d.openOnly) {
        options = options.filter(function (o) {
          return lc(q[d.group]) === lc(o.value) || docs.some(function (e) { return String(d.get(e)) === String(o.value) && vis().entity(e).open; });
        });
      }
      return { group: d.group, label: d.fact ? factLabel(d.fact) : d.label, options: options, onlyActive: !!d.onlyActive };
    }).filter(function (g) { return q[g.group] || (g.options.length > 1 && !g.onlyActive); });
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
        '<span class="sr-only">' + esc(label('claim_status', first.status)) + ': </span>' + esc(VCA.vis.title(first.text, 110)) + '</a>'
      : '';
    var more = cs.length - (first ? 1 : 0);
    if (more) html += (html ? ' ' : '') + link(href('entity', e.key), esc(first ? '+' + plural(more, 'more note', 'more notes') : plural(more, 'note') + ' on its page'));
    return html;
  }

  function noMatch(find) {
    return ui().empty('none', { html: ui().typed(find, 'Nothing here matches “\u0001”. Try one word, or clear the filter.') });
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

  // The groups of a grouped table, or one unnamed group in the order the
  // reader chose ("Sort by").
  function groupsOrFlat(shown, order, keyOf, table, labelOf) {
    if (order && order.cmp) return shown.length ? [{ key: 'all', label: null, items: shown.slice().sort(order.cmp) }] : [];
    return groupEntities(shown, keyOf, table, labelOf);
  }
  function groupHead(g) { return g.label ? ui().sectionHead(g.label, { level: 3, count: g.items.length }) : ''; }

  function controlsBody(list, scope, find, order) {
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
    var html = groupsOrFlat(shown, order, function (e) { return e.sub.context; }, 'control_context').map(function (g) {
      return section(groupHead(g) +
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

  function settingsBody(list, scope, find, order) {
    var u = ui();
    var split = vis().split(list, { scope: scope });
    var shown = find ? split.shown.filter(matcher(find)) : split.shown;
    var cols = [
      { key: 's', label: 'Setting', html: true }, { key: 'd', label: 'Default' },
      { key: 'r', label: 'Recommended', html: true }
    ];
    var html = groupsOrFlat(shown, order, settingPath, null).map(function (g) {
      return section(groupHead(g) +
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

  function cheatsBody(list, scope, find, order) {
    var u = ui();
    var split = vis().split(list, { scope: scope });
    var shown = find ? split.shown.filter(matcher(find)) : split.shown;
    var blocking = split.shown.filter(function (e) { return e.sub.isTrophyBlocking === true; }).length;
    var allBlock = split.shown.length > 0 && blocking === split.shown.length;
    var cols = [{ key: 'e', label: 'Effect', html: true }, { key: 'i', label: 'Input', html: true }, { key: 'u', label: 'Unlocked by' }];
    if (!allBlock && blocking) cols.push({ key: 't', label: 'Blocks trophies' });
    var intro = allBlock ? u.note('warn', 'Every cheat listed here is recorded as <b>blocking trophies</b>. Check the entry before you use one on a save you care about.') : '';
    var html = groupsOrFlat(shown, order, cheatKind, null, function (k) { return k + ' cheats'; }).map(function (g) {
      return section(groupHead(g) +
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

  function trophiesBody(list, scope, query, find, order) {
    var u = ui(), meta = cardFigure(order.key);
    if (order.cmp || find) {
      return entitiesPaged(order.cmp ? list.slice().sort(order.cmp) : list, scope, int(query.n, 60), 60, { find: find, meta: meta });
    }
    var html = groupEntities(list, function (e) { return e.sub.grade; }, 'trophy_grade').map(function (g) {
      return section(u.sectionHead(g.label, { level: 3, count: g.items.length }) +
        openly(scope + ':' + g.key, function () { return u.entityList(g.items, { scope: scope + ':' + g.key, meta: meta }); }));
    }).join('');
    return html || u.empty('none', 'No trophies documented yet.');
  }

  // A definition list of glossary terms already through the veil.
  function termList(terms, scope) {
    if (!terms.length) return '';
    return '<dl class="stack">' + terms.map(function (e) {
      var kind = e.type !== 'term' ? ' <span class="muted">' + esc(label('entity_type', e.type)) + '</span>' : '';
      return '<div><dt>' + ui().entityChip(e, { scope: scope }) + kind + '</dt><dd>' + esc(e.summary || 'Definition not written yet.') +
        (VCA.vis.aliases(e).length ? ' <span class="muted">Also: ' + esc(VCA.vis.aliases(e).join(', ')) + '</span>' : '') + '</dd></div>';
    }).join('') + '</dl>';
  }

  function termsBody(list, scope, find, order) {
    var u = ui();
    var split = vis().split(list, { scope: scope });
    var shown = find ? split.shown.filter(matcher(find)) : split.shown;
    if (order && order.cmp) shown = shown.slice().sort(order.cmp);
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
    var set = browseSet(type, query);
    var groups = facetGroups(set);
    // A second row for the kinds a place has as a service (gun shops, bars,
    // ferries…): the words search knows, counted by the same rule, and
    // setting the same ?kind=, so either row narrows the one list.
    var svc = serviceGroup(set);
    if (svc) {
      var at = -1;
      groups.forEach(function (g, i) { if (g.group === 'kind') at = i; });
      groups.splice(at + 1, 0, svc);
    }
    var missables = set.docs.filter(function (e) { return e.missable && passes(e, set.query, set.defs, 'missable'); }).length;
    if (missables) groups.push({ group: 'missable', label: 'Missable', options: [{ value: '1', label: 'Missable only', count: missables }] });
    var active = {};
    groups.forEach(function (g) { if (set.query[g.group]) active[g.group] = set.query[g.group]; });
    // A row that shows only while it is on (the subject) stands open by
    // itself; the other rows fold as they would on the list without it, so a
    // list opened from a subject's button starts where the plain list does.
    var restChips = null;
    groups.forEach(function (g) { if (g.onlyActive && active[g.group]) g.pinned = true; });
    if (groups.some(function (g) { return g.pinned; })) {
      var plain = {};
      groups.forEach(function (g) { if (g.pinned) plain[g.group] = null; });
      restChips = chipCount(typeLists(type, Object.assign({}, query, plain)).groups);
    }
    return Object.assign(set, { groups: groups, active: active, restChips: restChips });
  }

  function chipCount(groups) {
    return groups.reduce(function (sum, g) { return sum + (g.options || []).length + (g.all === false ? 0 : 1); }, 0);
  }

  function serviceGroup(set) {
    var table = KIND_TABLE[set.type];
    if (!table || !store().rows) return null;
    var kinds = store().lookup(table).byCode;
    var seen = {}, codes = [];
    store().rows('search_group').forEach(function (g) {
      var k = lc(g.kind);
      if (g.entity_type !== set.type || !k || seen[k] || kinds.get(String(g.kind))) return;
      seen[k] = true; codes.push(String(g.kind));
    });
    // And what places offer first, where two or more places offer it.
    if (set.type === 'location') {
      var firsts = countBy(set.docs, serviceKind);
      Object.keys(firsts).forEach(function (k) {
        if (firsts[k] < 2 || seen[k] || kinds.get(k)) return;
        seen[k] = true; codes.push(k);
      });
    }
    if (!codes.length) return null;
    var base = set.docs.filter(function (e) { return passes(e, set.query, set.defs, 'kind'); });
    var options = codes.map(function (k) {
      return { value: k, label: kindLabel(set.type, k), count: base.filter(function (e) { return kindMatch(e, k); }).length };
    }).filter(function (o) { return o.count || lc(set.query.kind) === lc(o.value); })
      .sort(function (a, b) { return cmp(lc(a.label), lc(b.label)); });
    return options.length ? { group: 'kind', label: 'Services', all: false, options: options } : null;
  }

  // Types whose entries can be placed in a region (their own field, or a place).
  function regionable(docs) {
    return docs.some(function (e) { return !!regionOf(e); });
  }

  // Regions in tree order, each with how many entries of the list (other
  // filters kept) lie in it or in the regions inside it.
  function regionOptions(set) {
    var base = set.docs.filter(function (e) { return passes(e, set.query, set.defs, 'region'); });
    var out = [];
    var roots = store().entities('region').filter(function (r) { return !r.sub.parentRegion || !ent(r.sub.parentRegion); });
    (function walk(list, depth) {
      list.slice().sort(function (a, b) { return cmp(a.name, b.name); }).forEach(function (r) {
        if (!vis().entity(r).open) return;
        var inSet = regionSet(r.key);
        var n = base.filter(function (e) { return inRegion(e, inSet); }).length;
        if (n || (set.region && set.region.key === r.key)) {
          out.push({ value: r.key, label: new Array(depth + 1).join(' ') + vis().name(r) + ' (' + fmt(n) + ')' });
        }
        walk((regionKids()[r.key] || []).map(ent).filter(Boolean), depth + 1);
      });
    })(roots, 0);
    return out;
  }

  // "Gun shops in Port Gellhorn": the filters in plain words, or ''.
  function filterWords(set) {
    var q = set.query, bits = [];
    if (q.kind) bits.push(kindLabel(set.type, q.kind));
    if (set.region) bits.push('in ' + vis().name(set.region));
    if (q.subject) bits.push('on ' + label('domain', q.subject));
    return bits.join(' ');
  }

  function filteredEmpty(t, info) {
    var words = filterWords(t);
    return (words ? '“' + cap(words) + '”: none documented yet.' : 'Nothing matches these filters.') +
      ' The Almanac has ' + plural(t.docs.length, info.one, info.many) + ' in all.';
  }

  function typeSwitch(type, t, scope, query, find, filtered, info, order) {
    if (filtered && !t.list.length) return ui().empty('gap', filteredEmpty(t, info), { action: { label: 'Clear filters', href: listHref(type, {}) } });
    if (order.fact) return factSorted(t.list, scope, find, order.fact);
    switch (type) {
      case 'control': return controlsBody(t.list, scope, find, order);
      case 'setting': return settingsBody(t.list, scope, find, order);
      case 'cheat': return cheatsBody(t.list, scope, find, order);
      case 'trophy': return trophiesBody(t.list, scope, query, find, order);
      case 'term': return termsBody(t.list, scope, find, order);
      default:
        return entitiesPaged(order.cmp ? t.list.slice().sort(order.cmp) : t.list, scope, int(query.n, 60), 60, {
          find: find, empty: filtered ? filteredEmpty(t, info) : 'No ' + info.many + ' documented yet.', meta: cardFigure(order.key)
        });
    }
  }

  /* ================================================================
     Order: "Sort by" on a type list
     ================================================================ */

  // How much there is to read about an entry from where this reader is.
  // Every term is read through the visibility rule and none reads a grade,
  // a chapter or a limit: a held note, a held mission and a link whose note
  // is held count nothing. So an order tells a reader only what they could
  // count for themselves on the pages they may open, and a minor early
  // character does not rise on what they do later. A peek does not change
  // it: an entry shown only because the list was peeked stands on what was
  // open before.
  //   notes   each note the reader may open counts 1, shared between the
  //           entries of this kind that it names
  //   links   half a point for each link whose note and far end are open,
  //           up to ten links
  //   a character: 3 for each story mission they give and 1 for any other
  //           (missions the reader may see)
  //   billing an entry with a `billing` fact (its place on the publisher's
  //           own cast page) comes before every entry without one, in that
  //           order; the fact is read through the rule (factValue), so a
  //           place whose note is held back bills nobody
  // Ties fall in A to Z order. Smoke plants a quiet and a loud character
  // and fails any order that lets what is held move a card.
  var standings = { sig: null, map: null, givers: null };

  function standingSig() {
    var p = (VCA.profile && VCA.profile.get()) || {};
    return [p.set, p.stage, p.chapter, p.bookmark, p.ceiling, p.horizon, p.floor, p.lastVisit].join('|');
  }

  function missionsGivenBy(key) {
    if (!standings.givers) {
      var map = standings.givers = Object.create(null);
      store().entities('mission').forEach(function (m) {
        var g = m.sub && m.sub.giver;
        if (g) (map[g] = map[g] || []).push(m);
      });
    }
    return standings.givers[key] || [];
  }

  function isStoryMission(m) {
    return store().storyOrder(m) !== null && (!m.sub.kind || m.sub.kind === 'main' || m.sub.kind === 'intro');
  }

  function standing(e) {
    var sig = standingSig();
    if (standings.sig !== sig) { standings.sig = sig; standings.map = Object.create(null); }
    if (standings.map[e.key]) return standings.map[e.key];
    var s = store(), v = vis();
    var notes = 0, open = 0, newest = '', fresh = 0;
    // The day of the reader's visit before this one (null on a first visit).
    var since = ((VCA.profile && VCA.profile.get()) || {}).lastVisit || null;
    (e.claims || []).forEach(function (k) {
      var c = s.claim(k);
      if (!c || !v.claim(c).open) return;
      // The share is taken among the entries of this kind the reader may
      // open: a held entry named by the same note must not thin it, or its
      // existence would move a card.
      var same = 0;
      (c.entities || []).forEach(function (x) { var y = s.entity(x); if (y && y.type === e.type && v.entity(y).open) same++; });
      open++;
      notes += 1 / (same || 1);
      if ((c.firstSeen || '') > newest) newest = c.firstSeen;
      if (since && (c.firstSeen || '') > since) fresh++;
    });
    var links = 0, main = 0, side = 0;
    ['out', 'in'].forEach(function (dir) {
      v.edges(e, dir).forEach(function (r) { var far = ent(r.to || r.from); if (far && v.entity(far).open) links++; });
    });
    if (e.type === 'character') {
      missionsGivenBy(e.key).forEach(function (m) {
        if (!v.entity(m).open) return;
        if (isStoryMission(m)) main++; else side++;
      });
    }
    var score = Math.round((notes + 3 * main + side + 0.5 * Math.min(links, 10)) * 1e6) / 1e6;
    var billed = factValue(e, 'billing');
    return (standings.map[e.key] = { billed: typeof billed === 'number' ? billed : 0, score: score, open: open, newest: newest, fresh: fresh, since: since });
  }
  VCA.views.standing = standing;
  VCA.views.standingReset = function () { standings.sig = null; standings.givers = null; };

  function byName(a, b) { return cmp(lc(a.name), lc(b.name)); }

  // Kinds printed as tables, which have no card to shrink.
  var GROUPED_TABLE = { control: 1, setting: 1, cheat: 1, term: 1 };

  // [option label, words for the count line]
  var ORDERS = {
    rel: ['Relevance', 'by relevance'],
    name: ['A to Z', 'A to Z'],
    notes: ['Most notes', 'most notes first'],
    'new': ['Newest notes', 'newest notes first'],
    chapter: ['Your chapter first', 'your chapter first']
  };
  // Kinds whose own order is the information: it stays the default, and
  // Relevance is an option. Everything else opens by relevance. This table
  // is the whole of the choice: take a line out and that kind opens by
  // relevance.
  var OWN_ORDER = {
    mission: ['Story order', 'in story order'],
    chapter: ['Story order', 'in story order'],
    patch: ['Newest first', 'newest first'],
    control: ['By situation', 'by situation'],
    setting: ['By menu', 'by menu'],
    cheat: ['By kind', 'by kind'],
    trophy: ['By grade', 'by grade'],
    challenge: ['Menu order', 'in menu order']
  };

  // A challenge's place in the game's own menu: its category, then its
  // place within it (two declared facts; see factValue for a held one).
  function challengeCmp(a, b) {
    var ca = factValue(a, 'challenge_category'), cb = factValue(b, 'challenge_category');
    var na = factValue(a, 'challenge_menu_order'), nb = factValue(b, 'challenge_menu_order');
    return cmp(lc(ca === null ? '~' : ca), lc(cb === null ? '~' : cb)) ||
      (typeof na === 'number' ? na : 1e9) - (typeof nb === 'number' ? nb : 1e9) || byName(a, b);
  }

  // "Your chapter first": for a reader who is playing, the entries of the
  // chapter they are in, then the rest, each by relevance. It reads the
  // reader's own chapter and the chapter of entries they may already see.
  function readerChapter() {
    var pr = VCA.profile, p = pr && pr.get();
    return p && pr.isSet() && p.stage === 'playing' && p.chapter ? Number(p.chapter) : null;
  }

  function orderCmp(key) {
    switch (key) {
      case 'rel': return function (a, b) {
        var x = standing(a), y = standing(b);
        return (x.billed || Infinity) - (y.billed || Infinity) || y.score - x.score || byName(a, b);
      };
      case 'notes': return function (a, b) { return standing(b).open - standing(a).open || byName(a, b); };
      case 'new': return function (a, b) { return cmp(standing(b).newest, standing(a).newest) || byName(a, b); };
      case 'name': return byName;
      case 'chapter':
        var here = readerChapter(), rel = orderCmp('rel');
        return function (a, b) { return (Number(b.chapter) === here) - (Number(a.chapter) === here) || rel(a, b); };
      default: return null;
    }
  }

  // Sorting a list by a declared fact (price, slots, sale value). The
  // option appears only when two or more entries in the list carry the fact
  // where the reader may see it; a held fact never orders a list. Entries
  // without the fact follow, in name order, and the line says how many.
  var FACT_SORTS = {
    location: [{ key: 'price', label: 'Cheapest first', attr: 'price', dir: 1 }, { key: 'membership', label: 'Cheapest membership', attr: 'membership', dir: 1 },
      { key: 'slots', label: 'Most slots', attr: 'slots', dir: -1 }],
    vehicle: [{ key: 'sale', label: 'Best sale value', attr: 'sale_value', dir: -1 }, { key: 'register', label: 'Cheapest to register', attr: 'register_price', dir: 1 },
      { key: 'seats', label: 'Most seats', attr: 'seats', dir: -1 }],
    tattoo: [{ key: 'price', label: 'Cheapest first', attr: 'price_from', dir: 1 }],
    animal: [{ key: 'pelt', label: 'Most valuable pelt', attr: 'pelt_value', dir: -1 }],
    media: [{ key: 'tracks', label: 'Most tracks', attr: 'track_count', dir: -1 }]
  };

  // The order of a type list: what the address asks for, or the kind's
  // default (no ?sort=). { key, isDefault, cmp, fact, label, words, options }
  function orderOf(type, query, list) {
    var own = OWN_ORDER[type] || null;
    var def = own ? 'own' : type === 'term' ? 'name' : 'rel';
    var names = function (k) { return k === 'own' ? own : ORDERS[k]; };
    var plain = [def].concat(['rel', 'name', 'notes', 'new'].filter(function (k) { return k !== def; }));
    var here = readerChapter();
    if (here && (list || []).some(function (e) { return Number(e.chapter) === here; }) && type !== 'chapter') plain.splice(plain.indexOf('rel') + 1, 0, 'chapter');
    var facts = (FACT_SORTS[type] || []).filter(function (d) {
      return (list || []).filter(function (e) { return typeof factValue(e, d.attr) === 'number'; }).length >= 2;
    });
    var want = query && query.sort ? String(query.sort) : '';
    var fact = facts.filter(function (d) { return d.key === want; })[0] || null;
    var key = fact ? fact.key : plain.indexOf(want) >= 0 && want !== 'own' ? want : def;
    var options = plain.map(function (k) { return { value: k === def ? '' : k, label: names(k)[0] }; })
      .concat(facts.map(function (d) { return { value: d.key, label: d.label }; }));
    // A choice in the address that this list cannot order by (a chip left no
    // entry from the reader's chapter, or fewer than two with the fact) stays
    // offered and shown as chosen, so "Sort by" does not jump to another
    // choice without a word (UX-084). The rows keep the order they fall back
    // to; taking the chip off orders them by the choice again.
    var shown = key === def ? '' : key;
    if (want && want !== key) {
      var wantFact = (FACT_SORTS[type] || []).filter(function (d) { return d.key === want; })[0] || null;
      var kept = wantFact ? { value: want, label: wantFact.label }
        : want === 'chapter' && here && type !== 'chapter' ? { value: want, label: names('chapter')[0] } : null;
      if (kept) {
        if (wantFact) options.push(kept);
        else options.splice(Math.max(0, plain.indexOf('rel')) + 1, 0, kept);
        shown = want;
      }
    }
    return {
      key: key, isDefault: key === def, cmp: fact ? null : key === 'own' && type === 'challenge' ? challengeCmp : orderCmp(key), fact: fact,
      label: fact ? fact.label : names(key)[0], words: fact ? lc(fact.label) : names(key)[1],
      value: shown, options: options
    };
  }

  // The figure on a card's right: what the order counted, so the order can
  // be checked by eye. Notes are the ones this reader may open.
  function cardFigure(key) {
    return function (e) {
      var st = standing(e);
      if (key === 'new') return st.newest ? ui().date(st.newest, 'short') : '';
      // "3 new": notes first recorded after the reader's last visit. Since
      // when is said once, in the line above the list (newLine), not on
      // every card.
      return st.open ? plural(st.open, 'note') + (st.fresh ? ' · ' + fmt(st.fresh) + ' new' : '')
        : (e.claims || []).length ? 'none open' : '';
    };
  }

  // "8 have notes new since your visit on 19 Dec": said once for the list,
  // so a card needs only "1 new". Counts the entries given, which are the
  // open ones; empty on a first visit and when nothing is new.
  function newLine(entries) {
    var n = 0, since = null;
    entries.forEach(function (e) { var st = standing(e); if (st.fresh) { n++; since = st.since; } });
    return n ? fmt(n) + (n === 1 ? ' has' : ' have') + ' notes new since your visit on ' + ui().date(since, 'short') : '';
  }

  // One sentence on how the list is ordered, for the orders that need one.
  function orderWhy(type, order, info) {
    if (order.key === 'rel') {
      return 'By how much there is to read about each one from where you are. Every note you can open counts one, shared between the ' +
        info.many + ' it names; a link to another entry you can open counts a half, up to ten links.' +
        (type === 'character' ? ' A story mission a character gives counts three and any other mission one. The characters Rockstar lists on its own cast page come first, in that page’s order.' : '') +
        ' Ties are in A to Z order. Nothing held back is counted, so the order says nothing about what lies ahead of you.';
    }
    if (order.key === 'notes') return 'By the number of notes you can open on each one. Notes held back are not counted.';
    if (order.key === 'new') return 'By the date the newest note you can open on each one was first recorded.';
    if (order.key === 'chapter') return 'The ' + info.many + ' of the chapter you are in come first, then the rest; each part is by relevance.';
    return '';
  }

  function factSorted(list, scope, find, cur) {
    var u = ui();
    return openly(scope + ':sort', function () {
      var split = vis().split(list, { scope: scope });
      var shown = find ? split.shown.filter(matcher(find)) : split.shown;
      if (find && !shown.length) return noMatch(find) + u.veil(split.held, scope);
      var withV = [], without = [];
      shown.forEach(function (e) { var v = factValue(e, cur.attr); (typeof v === 'number' ? withV : without).push({ e: e, v: v }); });
      withV.sort(function (a, b) { return cur.dir * (a.v - b.v) || cmp(a.e.name, b.e.name); });
      without.sort(function (a, b) { return cmp(a.e.name, b.e.name); });
      var f0 = withV[0] && factOf(withV[0].e, cur.attr);
      var money$ = f0 && f0.unit === '$';
      var colLabel = f0 ? f0.label : cur.label;
      var row = function (x) {
        return {
          e: u.entityChip(x.e, { scope: scope }),
          v: x.v !== null && x.v !== undefined ? (money$ && x.v === 0 ? 'Free' : esc(money$ ? money(x.v) : fmt(x.v)))
            : hasFact(x.e, cur.attr) ? '<span class="muted">Held back at your place in the story</span>' : '<span class="muted">Not recorded</span>'
        };
      };
      var cols = [{ key: 'e', label: 'Entry', html: true }, { key: 'v', label: colLabel, html: true }];
      var table = function (xs) { return '<div class="hub-vals">' + u.table(cols, xs.map(row)) + '</div>'; };
      // The entries that have the figure are the list. The rest have nothing
      // to sort by: they wait in a fold, A to Z, so 500 of them do not bury
      // the 80 that answer the question.
      var line = plural(withV.length, 'entry has', 'entries have') + ' this recorded where you can see it' + (without.length ? '; the ' + fmt(without.length) + ' without it are listed below, A to Z.' : '.');
      return muted(line) + (withV.length ? table(withV) : '') +
        (without.length ? (without.length > 12 && withV.length ? u.fold('Without it recorded', table(without), { count: without.length }) : table(without)) : '') +
        u.veil(split.held, scope);
    });
  }

  // The part of a type page that the filter box redraws as the reader types.
  function typeBody(type, query, find) {
    var info = typeInfo(type);
    var t = typeLists(type, query);
    var scope = 'type:' + type;
    var filtered = t.list.length !== t.docs.length;
    var order = orderOf(type, query, t.list);
    var body = openly(scope, function () { return typeSwitch(type, t, scope, query, find, filtered, info, order); });
    // Controls count what exists for the reader's console.
    var docs = type === 'control' ? forConsole(t.docs) : t.docs;
    var list = type === 'control' ? forConsole(t.list) : t.list;
    var line;
    // Every list says its order (a list of one has none to say).
    var by = list.length > 1 ? ', ' + order.words : '';
    if (find) {
      var open = vis().split(list, { scope: scope }).shown.filter(matcher(find)).length;
      line = (open ? plural(open, info.one, info.many) : 'None') + ' match “\u0001”' + (open > 1 ? by : '');
    } else {
      var words = filterWords(t);
      line = filtered ? (list.length ? plural(list.length, info.one, info.many) : 'None') + (words ? ': ' + words : ' match') + ', of ' + fmt(docs.length) : plural(docs.length, info.one, info.many);
      if (type === 'control') line += ' for ' + label('platform', platform());
      line += by;
      var heldN = vis().split(list, { scope: scope }).held.total;
      if (heldN) line += ' (' + fmt(heldN) + ' held back, counted below)';
    }
    // The lists drawn as cards carry "N new" on a card; the tables do not.
    if (!order.fact && ['control', 'setting', 'cheat', 'term'].indexOf(type) < 0) {
      var cards = vis().split(list, { scope: scope }).shown;
      var fresh = newLine(find ? cards.filter(matcher(find)) : cards);
      if (fresh) line += ' · ' + fresh;
    }
    var why = by ? orderWhy(type, order, info) : '';
    if (query.view === 'compact') body = '<div class="is-compact">' + body + '</div>';
    return '<p class="muted" role="status" data-order="' + esc(order.key) + '">' + ui().typed(find, line) + '</p>' +
      (why ? ui().fold('How is this ordered?', '<p>' + esc(why) + '</p>') : '') + body;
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
    var find = findOf(query);
    var filterBox = t.docs.length > 15 && typeof u.field === 'function'
      ? '<div role="search">' + typed(function () {
          return u.field({
            type: 'search', name: 'find', label: 'Filter ' + info.many, value: find,
            placeholder: FIND_HINT[type] || 'Type to narrow the list', input: 'ref-find'
          });
        }) + '</div>'
      : '';
    var regionBox = '';
    if (regionable(t.docs) && typeof u.field === 'function') {
      var ropts = regionOptions(t);
      if (ropts.length) {
        regionBox = '<div class="hub-region">' + u.field({
          type: 'select', name: 'region', label: 'Where', change: 'ref-region',
          value: t.region ? t.region.key : '',
          options: [{ value: '', label: 'Everywhere (' + fmt(countIn(type, withQ(query, { region: null }))) + ')' }].concat(ropts)
        }) + '</div>';
      }
    }
    // "Sort by": one select, its choice in the address; the kind's default
    // order leaves the address bare.
    var sortBox = '';
    if (t.docs.length > 5 && typeof u.field === 'function') {
      var order = orderOf(type, query, t.list);
      sortBox = '<div class="hub-sort">' + u.field({
        type: 'select', name: 'sort', label: 'Sort by', change: 'ref-sort', value: order.value, options: order.options
      }) + '</div>';
      // "Show as": cards, or one line an entry for scanning a long list.
      if (t.docs.length > 30 && !GROUPED_TABLE[type]) {
        sortBox += '<div class="hub-sort">' + u.field({
          type: 'select', name: 'view', label: 'Show as', change: 'ref-view', value: query.view === 'compact' ? 'compact' : '',
          options: [{ value: '', label: 'Cards' }, { value: 'compact', label: 'One line each' }]
        }) + '</div>';
      }
    }
    // "Clear filters" whenever a chip of any row or a place is on (it showed
    // only for a kind or a place: a class, a set or "missable only" had no
    // way back but each row's "All"). It clears the chips and the place and
    // nothing else: the order, the view and the find text stay (C3).
    var on = Object.keys(t.active || {});
    var cleared = { region: null };
    t.groups.forEach(function (g) { cleared[g.group] = null; });
    var clear = (on.length || t.region)
      ? '<div class="cluster">' + u.btn('Clear filters', { href: listHref(type, withQ(query, cleared)), kind: 'ghost', icon: 'cross' }) + '</div>'
      : '';
    var html = u.pageHead(info.title, { kicker: groupOf(type), lede: info.about || null, crumbs: [browseCrumb()] }) +
      filterBox + (regionBox || sortBox ? '<div class="hub-pickers">' + regionBox + sortBox + '</div>' : '') +
      u.filterChips(t.groups, t.active, { restChips: t.restChips }) + clear +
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
    return { title: vis().title(name), html: page(html) };
  }

  function yesNo(v) { return v === true ? 'Yes' : v === false ? 'No' : ''; }

  // Sub fields that ui.factTable does not show, as [label, html] rows.
  function extraRows(e) {
    var u = ui(), s = e.sub || {}, rows = [];
    function add(k, html) { if (html) rows.push({ k: k, v: html }); }
    function txt(v) { return v === null || v === undefined || v === '' ? '' : esc(v); }
    function chip(key) { return key ? u.entityChip(key) : ''; }
    switch (e.type) {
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

  function listsFor(e) {
    var u = ui(), s = e.sub || {}, out = '';
    function block(title, items) {
      var b = bullets(items);
      if (b) out += section(u.sectionHead(title, { level: 3, count: items.length }) + b);
    }
    if (e.type === 'location') block('Services', serviceParts(e).rest);
    if (e.type === 'app') block('What it does', s.functions);
    if (e.type === 'activity') block('Rewards', s.rewards);
    if (e.type === 'patch') block('Highlights', s.highlights);
    return out;
  }

  // Other entries and notes that point here through a sub field.
  function linkedLists(e) {
    var u = ui(), s = store(), out = '';
    var scope = sid('e', e.key);
    if (e.type === 'character') {
      var given = strandOrder(s.entities('mission').filter(function (m) { return m.sub.giver === e.key; }));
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
    if (!m) return notMissableLine(e);
    var u = ui(), s = store();
    var cut = m.cutoff ? s.entity(m.cutoff) : null;
    var when = cut ? (m.window === 'during' ? 'Can only be had during ' + u.entityChip(cut) + '; gone once it is over.'
      : m.window === 'risk' ? 'Can be lost during ' + u.entityChip(cut) + ', by what happens inside it.' : 'Closes when ' + u.entityChip(cut) + ' starts.')
      : m.cutoffChapter ? 'Closes ' + (m.endOfChapter ? 'at the end of' : 'during') + ' chapter ' + esc(m.cutoffChapter) + '.'
      : 'When it closes is not documented yet.';
    var recNote = (s.lookup('miss_recovery').byCode.get(String(m.recovery)) || {}).note;
    var html = '<b>Missable.</b> ' + when + ' If missed: <b>' + esc(label('miss_recovery', m.recovery)) + '</b>' +
      (recNote ? ' (' + esc(recNote.charAt(0).toLowerCase() + recNote.slice(1)) + ')' : '') + '.' +
      (m.recoverHow ? ' How to get it back: ' + esc(m.recoverHow) : '') +
      (m.note ? ' ' + esc(m.note) : '') +
      // The evidence link only when the rule shows that note; a held one is not a link.
      (m.claim && s.claim(m.claim) && vis().claim(s.claim(m.claim)).open ? ' <a href="' + esc(href('claim', m.claim)) + '">Evidence</a>' : '');
    var out = u.note('warn', html);

    // Tickable when a checklist item covers this entry.
    // Only lists the guide rule lets the reader see (ui.splitGuides); a held
    // list is counted in a veil, never named or linked.
    var scope = sid('e', e.key) + ':check';
    var lists = u.splitGuides(s.checklists().filter(function (cl) {
      return cl.items.some(function (it) { return it.entity === e.key; });
    }), { scope: scope });
    var items = [];
    lists.shown.forEach(function (cl) {
      cl.items.forEach(function (it) { if (it.entity === e.key) items.push({ item: it, list: cl }); });
    });
    if (items.length) {
      var checks = typeof u.checkList === 'function'
        ? items.map(function (x) { return u.checkList([x.item], { checklist: x.list, scope: scope }); }).join('')
        : items.map(function (x) { return u.checkItem(x.item, { checklist: x.list }); }).join('');
      out += checks + '<p class="muted">On ' + items.map(function (x) { return link(href('checklist', x.list.key), esc(x.list.title)); }).join(', ') + '</p>';
    }
    if (lists.held.total) out += '<p class="muted">Also on ' + esc(plural(lists.held.total, 'checklist')) + ' held back at your place in the story.</p>' + u.veil(lists.held, scope);
    return section(out);
  }


  // "Cannot be missed" (schema 8): printed only where the note that says so
  // opens for the reader, linked to it. A held note leaves nothing here, no
  // line, no link and no count: the notes section below already counts it in
  // its veil (same scope, so one Peek opens both).
  function notMissableLine(e) {
    if (!e.notMissable) return '';
    var s = store(), c = s.claim(e.notMissable);
    if (!c || !vis().claim(c, { scope: sid('e', e.key) }).open) return '';
    return section(ui().note('info', '<b>Cannot be missed.</b> <a href="' + esc(href('claim', c.key)) + '">Evidence</a>'));
  }

  function claimsSection(e, query) {
    var u = ui(), s = store();
    var all = e.claims.map(s.claim).filter(Boolean);
    var head = u.sectionHead('What is known', { kicker: 'Notes', count: all.length || null });
    if (!all.length) {
      var what = typeInfo(e.type).one;
      return section(head + u.empty('gap', 'Not documented yet: the Almanac holds no notes about this ' + what +
        ', only what is shown on this page. If you know something about it, tell us.',
        { action: u.btn('Tell us what is missing', { href: missingHref(vis().name(e)), kind: 'ghost', icon: 'gap' }) }));
    }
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
    // A big hub shows its first NOTES_PAGE notes (the groups in order, each
    // group's own order) and a "Show all" in the address. ?note=<key> lands
    // on one note: the whole list is shown, and after() scrolls to it.
    var showAll = query.notes === 'all' || (!!query.note && e.claims.indexOf(query.note) >= 0);
    // One split for the whole list, one veil at the end: the groups below
    // hold only what the reader may see, so a group's heading never hints
    // at a held note. Every group uses the same scope, so one Peek opens all.
    // The veil counts the whole set, never only the notes on the first page.
    var body = openly(scope, function () {
      var split = vis().split(list, { scope: scope });
      var shown = split.shown, groups = { act: [], context: [], trouble: [] };
      shown.forEach(function (c) { groups[noteGroup(c)].push(c); });
      var many = shown.length > 4;
      var paged = !showAll && shown.length > NOTES_PAGE + 4;
      // UX-088: ?notes=<kind> opens one group's notes in full and leaves the
      // others on their first page. The group is named by its kind (act,
      // context, trouble): fixed words, never a key, so the address can
      // spell nothing held. ?notes=all still opens every group.
      var openGroup = paged && NOTE_GROUPS.some(function (g) { return g[0] === query.notes; }) ? query.notes : null;
      // The first page: notes that name this entry first, from every group
      // in group order, then the rest in group order, to NOTES_PAGE. Leads
      // stay (folded away under each group). Each group keeps its order.
      var picked = {};
      NOTE_GROUPS.forEach(function (g) { groups[g[0]] = ownFirst(groups[g[0]], e.key); });
      // The page leads with a note about this entry: a group holding one
      // comes before a group of notes that only name it among others, so a
      // place's own "where it is" note in Background is not put behind
      // another place's list. Bugs and disputes stay last.
      var order = groupOrder(groups, e.key);
      if (paged) {
        var room = NOTES_PAGE;
        [true, false].forEach(function (ownPass) {
          order.forEach(function (g) {
            groups[g[0]].forEach(function (c) {
              if (room <= 0 || picked[c.key] || c.status === 'lead') return;
              if (ownPass && (c.entities || [])[0] !== e.key) return;
              picked[c.key] = true; room--;
            });
          });
        });
      }
      // A group's heading carries an id made from its place among the
      // groups (notes-1, notes-2…; P10), the same on the first page and on
      // the page with all notes, so "N more notes here" lands on its own
      // group's heading in the longer page, not at the top of it (C6).
      // UX-088: where a group already showed notes, "N more notes here"
      // lands on the first note the press adds, which carries an id from
      // its group's place (more-1: ui.claimList's moreId); a group that
      // showed none lands on its heading. The press opens that group alone
      // (?notes=<kind>), the others stay on their first page.
      var shownCount = 0;
      var out = order.map(function (g, gi) {
        var items = groups[g[0]];
        if (!items.length) return '';
        var inFirst = function (c) { return picked[c.key] || c.status === 'lead'; };
        var onFirst = paged && openGroup !== g[0] ? items.filter(inFirst) : items;
        var rest = items.length - onFirst.length;
        var gid = 'notes-' + (gi + 1);
        var mid = 'more-' + (gi + 1), past = paged && addsNote(items, inFirst);
        shownCount += onFirst.filter(function (c) { return c.status !== 'lead'; }).length;
        var moreLine = rest ? '<p class="more"><a href="' + esc(href('entity', e.key, withQ(query, { notes: g[0], note: null }))) + '" data-land="' +
          (past && onFirst.some(function (c) { return c.status !== 'lead'; }) ? mid : gid) + '">' +
          esc(plural(rest, 'more note') + ' here, shown in full') + '</a></p>' : '';
        if (!onFirst.length) return section(u.sectionHead(g[1], { level: 3, count: items.length, id: gid }) + moreLine);
        var listHtml = u.claimList(onFirst, Object.assign({ scope: scope, sort: 'none' }, past ? { moreId: mid, moreFrom: function (c) { return !inFirst(c); } } : {}, card)) + moreLine;
        // A bug here is one of many: the Stuck page groups them by symptom.
        if (g[0] === 'trouble' && items.some(function (c) { return c.kind === 'bug'; })) {
          listHtml += '<p class="muted">' + link(href('page', 'stuck'), 'More known problems') + ', grouped by what goes wrong.</p>';
        }
        return many ? section(u.sectionHead(g[1], { level: 3, count: items.length, id: gid }) + listHtml) : listHtml;
      }).join('');
      if (!shown.length && !split.held.total) out = u.empty('none', 'No notes with this status.');
      var more = paged
        ? '<div class="cluster notes-more"><p class="muted">' + esc((openGroup ? fmt(shownCount) : 'The first ' + fmt(NOTES_PAGE)) + ' of the ' + fmt(shown.length) + ' notes you can see.') + '</p>' +
          u.btn('Show all ' + fmt(shown.length) + ' notes', { act: 'ref-more', data: { param: 'notes', value: 'all' }, kind: 'ghost', icon: 'chev' }) + '</div>'
        : '';
      return out + more + u.veil(split.held, scope);
    });
    return section(head + facets + body);
  }

  // Notes a reader acts on come first (where, how, codes, prices, steps),
  // then context, then what is broken or argued over. Presentation only:
  // which notes may be seen is decided by VCA.vis before this runs.
  var NOTES_PAGE = 20;
  // Within a group: notes that name this entry first (it is what they are
  // about) before notes that mention it among others; then the order every
  // list uses (impact, then status, then the latest check).
  var LIST_RANK = { confirmed: 6, reported: 5, disputed: 4, anecdotal: 3, patched: 2, lead: 1, debunked: 0 };
  // addsNote(items, inFirst): whether the longer page prints a card the
  // first page did not: a note not on the first page that is not a lead
  // (leads stay folded) nor argued over in a dispute already printed
  // (claimList prints a dispute once, at its first note). Without one the
  // link lands on the group's heading.
  function addsNote(items, inFirst) {
    var disputes = {};
    return items.some(function (c) {
      if (c.status === 'lead') return false;
      var argued = c.status === 'disputed' && c.dispute, dup = argued && disputes[c.dispute];
      if (argued) disputes[c.dispute] = true;
      return !dup && !inFirst(c);
    });
  }
  function ownFirst(list, key) {
    return list.slice().sort(function (x, y) {
      return ((x.entities || [])[0] === key ? 0 : 1) - ((y.entities || [])[0] === key ? 0 : 1) ||
        (y.impact || 0) - (x.impact || 0) || ((LIST_RANK[y.status] || 0) - (LIST_RANK[x.status] || 0)) ||
        (y.lastChecked || '').localeCompare(x.lastChecked || '');
    });
  }
  // "On this page": one button for each section of a long entry page, with
  // its count, so the last section is one press away and the reader sees
  // what the page holds before scrolling it. Read from the sections' own
  // headings (already escaped by ui.sectionHead), so the row can name
  // nothing the page does not print. Shown from four sections up.
  // The row is ui.jumpRow: every page of four or more sections uses the one.
  function jumpRow(body) { return ui().jumpRow(body); }

  var NOTE_GROUPS = [['act', 'Where, how and what to do'], ['context', 'Background'], ['trouble', 'Bugs and disputes']];
  // The groups in print order for one entry: groups whose first note is
  // about the entry (names it first) before those that only mention it;
  // otherwise the fixed order. 'trouble' is always last.
  function groupOrder(groups, key) {
    function own(g) { var first = groups[g[0]][0]; return first && (first.entities || [])[0] === key ? 0 : 1; }
    return NOTE_GROUPS.map(function (g, i) { return { g: g, i: i }; }).sort(function (a, b) {
      var ta = a.g[0] === 'trouble' ? 1 : 0, tb = b.g[0] === 'trouble' ? 1 : 0;
      return ta - tb || (ta ? 0 : own(a.g) - own(b.g)) || a.i - b.i;
    }).map(function (x) { return x.g; });
  }
  var ACT_KINDS = { tip: 1, strategy: 1, recommendation: 1, warning: 1, 'hidden-feature': 1, exploit: 1 };
  var ACT_WORDS = /\$\s?\d|\b\d{3,}\b|\bcodes?\b|\bprices?\b|\bcosts?\b|\b(north|south|east|west)(-?(east|west))?\b|\blocated\b|\b(is|are|lies|sits) (in|on|at|behind|beside|near|inside|under|upstairs|downstairs)\b|\bfound (in|on|at)\b|\b(press|hold|tap)\b|\bunlock/i;
  function noteGroup(c) {
    if (c.kind === 'bug' || c.dispute) return 'trouble';
    if (ACT_KINDS[c.kind] || c.action) return 'act';
    if ((c.kind === 'fact' || c.kind === 'mechanic') && ACT_WORDS.test(c.text || '')) return 'act';
    return 'context';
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

  /* ================================================================
     Entry hubs: what is here, what to do with it, what links to it
     ================================================================ */

  function relKeys(e, dir, code) {
    return vis().edges(e, dir, code)
      .map(function (r) { return dir === 'out' ? r.to : r.from; });
  }

  // A hub collects chip rows and their held entries, so the page shows one
  // veil (one Peek) for the whole block.
  function hubCtx(e, name) {
    var scope = sid('e', e.key) + ':' + name;
    var held = noHeld();
    return {
      scope: scope, held: held, used: {},
      chips: function (keys) {
        var c = chipsVeiled(keys, scope);
        addHeld(held, c.held);
        return c;
      },
      row: function (k, keys, rel) {
        if (rel) this.used[rel] = true;
        var c = this.chips(keys);
        if (!c.shown.length && !c.held.total) return null;
        return { k: k, v: c.html || '<span class="muted">' + esc(heldPhrase(c.held)) + '</span>' };
      },
      veil: function () { return ui().veil(heldBits(held), scope); }
    };
  }

  // "Kingpin Bowling, in Port Gellhorn, in Kelly County, in Leonida".
  // A place and the regions it lies in, nearest first.
  function placeChain(key) {
    var x = ent(key);
    return x && x.type === 'location' ? [key].concat(x.sub && x.sub.region ? regionChain(x.sub.region) : []) : regionChain(key);
  }

  // The open places an entry is "located in", leaving out one that holds
  // another of them (a shop and its county: the shop says where).
  function placesOf(e, scope) {
    var keys = [];
    vis().edges(e, 'out', 'located-in', { scope: scope }).forEach(function (r) { if (keys.indexOf(r.to) < 0) keys.push(r.to); });
    return keys.filter(function (a) {
      return !keys.some(function (b) { return b !== a && placeChain(b).slice(1).indexOf(a) >= 0; });
    });
  }

  // An entry at several places has no single "where": the row gives the
  // count, the region they all lie in when they share one below the root of
  // the map, and points at the
  // list in Connected, which keeps the "Found at" row.
  function manyWhereRow(e, h, word, keys) {
    var common = null, first = placeChain(keys[0]);
    for (var i = 0; i < first.length && !common; i++) {
      if (keys.every(function (k) { return placeChain(k).indexOf(first[i]) >= 0; })) common = first[i];
    }
    // The top of the map ("in Leonida") tells the reader nothing: leave it out.
    var chain = common ? placeChain(common) : [];
    var c = chain.length > 1 ? h.chips(chain) : { shown: [] };
    var u = ui();
    var inWhat = c.shown.length ? ' <span class="muted">in</span> ' + c.shown.map(function (x) { return u.entityChip(x, { scope: h.scope }); }).join(' <span class="muted">in</span> ') : '';
    return { k: word, v: esc(fmt(keys.length) + ' places') + inWhat + ' <span class="muted">' + esc('· listed under Connected, below') + '</span>' };
  }

  function whereRow(e, h) {
    var word = e.type === 'region' ? 'Part of' : e.type === 'mission' ? 'Starts at' : 'Where';
    if (e.type !== 'location' && e.type !== 'region' && !(e.sub && e.sub.location)) {
      var many = placesOf(e, h.scope);
      if (many.length > 1) return manyWhereRow(e, h, word, many);
    }
    var r = e.type === 'region' ? (e.sub && e.sub.parentRegion) : regionOf(e);
    var place = e.type !== 'location' && e.type !== 'region' ? placeKeyOf(e) : null;
    var keys = (place && place !== e.key ? [place] : []).concat(r ? regionChain(r) : []);
    if (!keys.length) return null;
    // One place: the row says it, so Connected need not say it again.
    if (place && relKeys(e, 'out', 'located-in').length <= 1) h.used['out:located-in'] = true;
    var c = h.chips(keys);
    if (!c.shown.length) return c.held.total ? { k: word, v: '<span class="muted">' + esc(heldPhrase(c.held)) + '</span>' } : null;
    var u = ui();
    return {
      k: word,
      v: c.shown.map(function (x) { return u.entityChip(x, { scope: h.scope }); }).join(' <span class="muted">in</span> ')
    };
  }

  /* ---------- robbery venue: what is there to take ---------- */

  function money(n) { return '$' + fmt(n); }
  // What the figure is a figure of, from the lookup: "Cash inside: $900",
  // "Sells for $5,855". A label ending in a linking word takes no colon.
  function cashFigure(v) {
    var lo = v.valueLow, hi = v.valueHigh;
    var fig = lo !== null && hi !== null ? (lo === hi ? money(lo) : money(lo) + '–' + money(hi)) : 'about ' + money(lo !== null ? lo : hi);
    if (!v.valueBasis) return fig.charAt(0).toUpperCase() + fig.slice(1);
    var l = label('valuable_value_basis', v.valueBasis);
    return l + (/\b(for|at|of|to|by)$/i.test(l) ? ' ' : ': ') + fig;
  }

  // A note the row points at, through the visibility rule. Shown: a link
  // with words of the caller's; held: counted into figHeld for the block's
  // veil, and the cell says so with no figure and no link.
  function figureNote(key, scope, figHeld, shown, heldWords) {
    var fc = key ? store().claim(key) : null;
    if (!fc) return null;
    var vv = vis().claim(fc, { scope: scope });
    if (!vv.open) {
      if (figHeld) { figHeld.total++; figHeld[vv.reason] = (figHeld[vv.reason] || 0) + 1; figHeld.items.push(fc); }
      return '<span class="muted">' + esc(heldWords + ' held back at your place in the story') + '</span>';
    }
    return '<a href="' + esc(href('claim', fc.key)) + '">' + ui().statusMark(fc.status) + ' ' + esc(shown) + '</a>';
  }

  // figHeld (optional) collects the notes behind figures the reader is not
  // shown, for the block's veil.
  function cashCell(v, e, scope, figHeld) {
    var lo = v.valueLow, hi = v.valueHigh;
    if (lo === null && hi === null) {
      // No figure of its own: the row may point at the note that gives one
      // nearby, and say what that figure is (valuable_note_kind).
      // No figure: none recorded, or cut because its only page could not be read (D-054).
      if (!v.valueClaim) return '<span class="muted">No figure from a page we have read</span>';
      var words = v.valueNoteKind ? label('valuable_note_kind', v.valueNoteKind) : 'A note on this place gives a figure for the whole site or another item';
      var cell = figureNote(v.valueClaim, scope, figHeld, words, 'A note gives a figure nearby; it is');
      return cell ? '<span class="hub-cell">Not in the table yet. ' + cell + '</span>' : '<span class="muted">Not recorded</span>';
    }
    // The figure rests on the row's own note (already shown) unless the row
    // names another note: then the visibility rule decides on that note.
    if (!v.valueClaim || v.valueClaim === v.claim || !store().claim(v.valueClaim)) return esc(cashFigure(v));
    return figureNote(v.valueClaim, scope, figHeld, cashFigure(v),
      (v.valueBasis ? label('valuable_value_basis', v.valueBasis) + ': figure' : 'Figure'));
  }

  function codeCell(v) {
    var out;
    if (v.codeVaries) out = '<b>Changes each save</b>';
    else if (v.code) out = '<span class="mono hub-code">' + esc(v.code) + '</span>';
    else if (v.opensBy === 'code') out = '<span class="muted">Not recorded</span>';
    else out = '<span class="muted">No code</span>';
    if (v.codeClue) out += '<span class="hub-clue muted">Shown: ' + esc(v.codeClue) + '</span>';
    // One child per cell: a stacked row is a two-column grid (label, value).
    return '<span class="hub-cell">' + out + '</span>';
  }

  function valuablesBlock(e) {
    var vals = (e.sub && e.sub.valuables || []).slice().sort(function (a, b) { return (a.ordinal || 0) - (b.ordinal || 0); });
    if (!vals.length) return '';
    var s = store(), u = ui();
    var scope = sid('e', e.key) + ':vals';
    return openly(scope, function () {
      var held = noHeld(), unsourced = 0, rows = [];
      // A row is shown only when the visibility rule shows the note it rests on.
      vals.forEach(function (v) {
        var c = v.claim ? s.claim(v.claim) : null;
        if (!c) { unsourced++; return; }
        var vv = vis().claim(c, { scope: scope });
        if (!vv.open) { held.total++; held[vv.reason] = (held[vv.reason] || 0) + 1; held.items.push(c); return; }
        rows.push({ v: v, c: c });
      });
      var keyN = rows.filter(function (r) { return r.v.isKey; }).length;
      var figHeld = noHeld();
      var cols = [
        { key: 'w', label: 'What', html: true }, { key: 'p', label: 'Where', html: true },
        { key: 'o', label: 'How it opens', html: true }, { key: 'k', label: 'Code', html: true },
        { key: 'm', label: 'Cash', html: true }, { key: 'n', label: 'Note', html: true }
      ];
      var body = rows.length ? u.table(cols, rows.map(function (r) {
        var v = r.v, c = r.c;
        var what = v.item ? u.entityChip(v.item, { scope: scope }) + (v.label ? ' <span class="muted">' + esc(v.label) + '</span>' : '') : '<b>' + esc(v.label || 'Unnamed valuable') + '</b>';
        what += v.isKey ? ' <span class="hub-key">Key valuable</span>' : ' <span class="hub-extra">Extra, not key</span>';
        return {
          w: what,
          p: v.where ? esc(v.where) : '<span class="muted">Not recorded</span>',
          o: v.opensBy ? esc(label('valuable_open_method', v.opensBy)) : '<span class="muted">Not recorded</span>',
          k: codeCell(v),
          m: cashCell(v, e, scope, figHeld),
          n: '<a href="' + esc(href('claim', c.key)) + '">' + u.statusMark(c.status) + ' ' + esc(label('claim_status', c.status)) + '</a>'
        };
      })) : '';
      var line = rows.length
        ? plural(rows.length, 'valuable') + ' documented here, ' + fmt(keyN) + ' of them key. In the order a guide walks them.'
        : 'None of the valuables documented here can be shown at your setting.';
      // One veil for the block: rows held, and notes behind a figure held.
      var figLine = figHeld.total
        ? muted(figHeld.total === 1 ? 'One figure in the table rests on a note of its own, held back at your place in the story.'
          : fmt(figHeld.total) + ' figures in the table rest on notes of their own, held back at your place in the story.')
        : '';
      var count = rows.length + held.total;
      var veilHeld = addHeld(heldBits(held), figHeld);
      return section(u.sectionHead('What is there to take', { kicker: 'Valuables', count: count }) +
        muted(line) + (body ? '<div class="hub-vals">' + body + '</div>' : '') + figLine + u.veil(veilHeld, scope) +
        (unsourced ? muted(plural(unsourced, 'row has', 'rows have') + ' no note behind it yet, so it is not shown.') : ''));
    });
  }

  /* ---------- mission: where it sits, who, what it opens, I am here ---------- */

  function seqItem(m, word, scope) {
    if (!m) return null;
    var u = ui();
    var v = vis().entity(m, { scope: scope });
    if (v.open) return openly(scope, function () { return u.entityChip(m, { scope: scope }); });
    // Never named, never a link: the address would name it.
    return '<span>' + esc(word) + '</span>' + u.veil({ total: 1, spoiler: v.reason === 'spoiler' ? 1 : 0, horizon: v.reason === 'horizon' ? 1 : 0, floor: v.reason === 'floor' ? 1 : 0, items: [m] }, scope);
  }

  // Why a mission does not move the reader's place, as a sentence, in the
  // kind's own label: "This one is a stranger mission", "an optional mission".
  function notNumbered(e) {
    var kind = e.sub && e.sub.kind;
    if (!kind) return 'This one is not one of them';
    var word = label('mission_kind', kind).toLowerCase();
    var phrase = (/^[aeiou]/.test(word) ? 'an ' : 'a ') + word + ' mission';
    return kind === 'main' ? 'This one is ' + phrase + ' with no number in that order yet' : 'This one is ' + phrase;
  }

  function hereControl(e) {
    var s = store(), u = ui(), pr = VCA.profile;
    var order = s.storyOrder(e);
    if (order === null || !e.chapter) {
      return muted('Your place in the story is kept by the numbered story missions. ' + notNumbered(e) + ', so it does not move it.') +
        (e.chapter ? '<p>' + link(href('chapter', e.chapter), 'Set your place on the Chapter ' + esc(e.chapter) + ' page') + '</p>' : '');
    }
    var ms = s.missions(e.chapter);
    var idx = -1;
    ms.forEach(function (m, i) { if (m.key === e.key) idx = i; });
    var prevIn = idx > 0 ? ms[idx - 1] : null;
    var state = '';
    if (pr && pr.isSet()) {
      var p = pr.get();
      var next = pr.nextMission ? pr.nextMission() : null;
      if (p.stage === 'finished') state = 'You have finished the story.';
      else if (p.bookmark === e.key) state = 'Your place: you have finished this one.';
      else if (next && next.key === e.key) state = 'Your place: this is your next story mission.';
      else if (pr.bookmarkOrder() > order) state = 'You are past this mission.';
      else state = 'This mission is ahead of your place.';
    } else {
      state = 'You have not set your place yet.';
    }
    var aboutVal = prevIn ? String(s.storyOrder(prevIn)) : '';
    var cur = pr && pr.isSet() && pr.get().bookmark === e.key ? String(order) : aboutVal;
    // The play pages' own picker act (pick-mission): the same form, the same
    // storage, the same undo. Values are story numbers, never keys.
    return '<form class="stack hub-here" data-submit="pick-mission" data-chapter="' + esc(e.chapter) + '" data-bell="1">' +
      '<p class="muted" role="status">' + esc(state) + '</p>' +
      u.field({
        type: 'select', name: 'mission', label: 'I am here', value: cur,
        options: [{ value: aboutVal, label: 'About to play this one' }, { value: String(order), label: 'Just finished this one' }]
      }) +
      '<div class="cluster"><button type="submit" class="btn btn-primary">' + u.icon('check') + '<span>Set my place</span></button></div></form>';
  }

  function missionHub(e, h) {
    var s = store(), u = ui(), sub = e.sub || {};
    var rows = [];
    var order = s.storyOrder(e);
    if (e.chapter) rows.push({ k: 'Chapter', v: vis().chapterShown(e.chapter) ? link(href('chapter', e.chapter), 'Chapter ' + esc(e.chapter)) : esc('A later chapter') });
    rows.push({ k: 'Order', v: esc(order !== null ? 'Story mission ' + order + ' of ' + s.missions().length : (sub.kind ? label('mission_kind', sub.kind) : 'Mission') + ', outside the numbered story order') });
    rows.push(h.row('Given by', sub.giver ? [sub.giver] : []));
    rows.push(h.row('Played as', relKeys(e, 'out', 'played-as'), 'out:played-as'));
    rows.push(h.row('Opens after', relKeys(e, 'out', 'available-after'), 'out:available-after'));
    rows.push(h.row('Needs', relKeys(e, 'out', 'requires'), 'out:requires'));
    rows.push(h.row('Unlocks', relKeys(e, 'out', 'unlocks'), 'out:unlocks'));
    rows.push(h.row('Opens up', relKeys(e, 'in', 'available-after'), 'in:available-after'));
    rows.push({ k: 'Point of no return', v: sub.isPointOfNoReturn ? '<b>Yes.</b> ' + link(href('before', e.key), 'What closes and how to get ready') : 'No' });
    // UX-039: entries had only inside this mission (missable.window "during")
    // are listed apart from those that close when it starts.
    var winOf = function (k) { var x = s.entity(k); return x && x.missable && x.missable.cutoff === e.key ? x.missable.window : 'before'; };
    var isDuring = function (k) { return winOf(k) === 'during'; };
    var isRisk = function (k) { return winOf(k) === 'risk'; };
    var cutKeys = relKeys(e, 'in', 'cutoff-before');
    var cut = h.row('Missable before it', cutKeys.filter(function (k) { return !isDuring(k) && !isRisk(k); }), 'in:cutoff-before');
    var closingAll = VCA.track && VCA.track.closingAt ? VCA.track.closingAt(e.key) : [];
    var closing = closingAll.filter(function (it) { return it.window !== 'during' && it.window !== 'risk'; });
    var closingRisk = closingAll.filter(function (it) { return it.window === 'risk'; });
    var closingDuring = closingAll.filter(function (it) { return it.window === 'during'; });
    if (cut || closing.length) {
      var v = cut ? cut.v : '';
      if (closing.length) v += (v ? '<br>' : '') + link(href('before', e.key), esc(plural(closing.length, 'checklist item closes', 'checklist items close') + ' when it starts'));
      rows.push({ k: 'Missable before it', v: v });
    }
    var only = h.row('Only during it', cutKeys.filter(isDuring), 'in:cutoff-before');
    if (only || closingDuring.length) {
      var ov = only ? only.v : '';
      if (closingDuring.length) ov += (ov ? '<br>' : '') + link(href('before', e.key), esc(plural(closingDuring.length, 'checklist item', 'checklist items') + ' can only be had during it'));
      rows.push({ k: 'Only during it', v: ov });
    }
    // Schema 10: entries that can be lost by what happens inside it.
    var lost = h.row('Can be lost during it', cutKeys.filter(isRisk), 'in:cutoff-before');
    if (lost || closingRisk.length) {
      var lv = lost ? lost.v : '';
      if (closingRisk.length) lv += (lv ? '<br>' : '') + link(href('before', e.key), esc(plural(closingRisk.length, 'checklist item', 'checklist items') + ' can be lost during it'));
      rows.push({ k: 'Can be lost during it', v: lv });
    }
    // Missed inside it: entries with a missable record that a visible note
    // names together with this mission. Entries marked "during" are listed
    // above; this reads the notes for the rest.
    var before = relKeys(e, 'in', 'cutoff-before');
    var during = namedWith([e.key], ['weapon', 'item', 'gear', 'collectible', 'vehicle', 'trophy', 'mission', 'activity', 'character'])
      .filter(function (x) { return x.missable && before.indexOf(x.key) < 0; }).map(function (x) { return x.key; });
    if (during.length) rows.push(h.row('Can be missed in or around it', during));

    var seq = '';
    if (order !== null) {
      var ms = s.missions(), i = -1;
      ms.forEach(function (m, j) { if (m.key === e.key) i = j; });
      var base = sid('e', e.key);
      var prev = seqItem(ms[i - 1], 'The previous mission', base + ':prev');
      var next = seqItem(ms[i + 1], 'The next mission', base + ':next');
      seq = '<div class="hub-seq">' +
        '<div class="hub-seq-item"><p class="plate">Before this</p>' + (prev || muted('Nothing: this is the first story mission.')) + '</div>' +
        '<div class="hub-seq-item"><p class="plate">After this</p>' + (next || muted('Nothing: this is the last story mission.')) + '</div></div>';
    }
    return {
      rows: rows,
      html: section(u.sectionHead('In the story', { kicker: 'Order and place' }) + seq + hereControl(e))
    };
  }

  /* ---------- region: everything inside it, at any depth ---------- */

  function areaTree(key, scope, depth) {
    var kids = (regionKids()[key] || []).map(ent).filter(Boolean).sort(function (a, b) { return cmp(a.name, b.name); });
    if (!kids.length || depth > 8) return '';
    var u = ui();
    var split = vis().split(kids, { scope: scope });
    var places = store().entities('location').filter(function (l) { return !l.isStub; });
    return '<ul class="hub-tree">' + split.shown.map(function (r) {
      var n = places.filter(function (l) { return inRegion(l, regionSet(r.key)); }).length;
      return '<li>' + u.entityChip(r, { scope: scope }) + ' <span class="muted">' + esc(n ? plural(n, 'place') : 'no places documented yet') + '</span>' +
        areaTree(r.key, scope, depth + 1) + '</li>';
    }).join('') + '</ul>' + u.veil(split.held, scope);
  }

  // Entries of the given types named in a note the reader may see that also
  // names this region or a place in it.
  function namedWith(keys, types) {
    var s = store(), want = {}, out = {}, order = [];
    keys.forEach(function (k) { want[k] = true; });
    s.claims().forEach(function (c) {
      if (!c.entities.some(function (k) { return want[k]; })) return;
      if (!vis().claim(c).open) return;
      c.entities.forEach(function (k) {
        if (want[k] || out[k]) return;
        var x = ent(k);
        if (x && !x.isStub && types.indexOf(x.type) >= 0) { out[k] = x; order.push(x); }
      });
    });
    return order;
  }

  function regionHub(e, query) {
    var s = store(), u = ui();
    var base = sid('e', e.key);
    var set = regionSet(e.key);
    var name = vis().name(e);
    var places = s.entities('location').filter(function (l) { return !l.isStub && inRegion(l, set); });
    var out = '';
    var nones = [];

    var tree = areaTree(e.key, base + ':areas', 0);
    if (tree) out += section(u.sectionHead('Areas within', { count: Object.keys(set).length - 1 }) + tree);

    // Places, by kind, with the same membership rule as Browse and Search.
    var listed = {}, groupsHtml = '', emptyKinds = [];
    // Shops, services and points of interest split by what each offers first
    // (serviceKind), each
    // such group just before the general one; that one keeps what is left.
    var known = {}, groups = [];
    PLACE_GROUPS.forEach(function (g) { known[g[0]] = true; });
    PLACE_GROUPS.forEach(function (g) {
      if (SERVICE_KIND_OF[g[0]]) {
        // Only kinds Browse offers as a Services filter (two or more places).
        var subs = {}, firstsAll = countBy(s.entities('location').filter(function (l) { return !l.isStub; }), serviceKind);
        places.forEach(function (l) { var k = l.sub.kind === g[0] ? serviceKind(l) : null; if (k && !known[k] && firstsAll[k] >= 2) subs[k] = true; });
        Object.keys(subs).map(function (k) { return [k, kindLabel('location', k), g[0]]; })
          .sort(function (a, b) { return cmp(lc(a[1]), lc(b[1])); })
          .forEach(function (x) { known[x[0]] = true; groups.push(x); });
      }
      groups.push(g);
    });
    groups.forEach(function (g) {
      var members = places.filter(function (l) { return kindMatch(l, g[0]); });
      if (!members.length) { if (PLACE_GROUPS_ALWAYS[g[0]]) emptyKinds.push(g); return; }
      var fresh = members.filter(function (l) { return !listed[l.key]; });
      // A general group whose places all sit in the groups above is not repeated.
      if (!fresh.length && SERVICE_KIND_OF[g[0]]) return;
      var again = members.length - fresh.length;
      fresh.forEach(function (l) { listed[l.key] = true; });
      groupsHtml += section(u.sectionHead(g[1], {
        level: 3, count: members.length,
        href: listHref('location', { kind: g[0], region: e.key }), linkLabel: 'As a list'
      }) + (fresh.length ? entitiesPaged(fresh, base + ':pl-' + g[0], int(query['pl-' + g[0]], 12), 24, { param: 'pl-' + g[0] }) : '') +
        (again ? muted(plural(again, 'of these is', 'of these are') + ' listed above.') : ''));
    });
    var rest = places.filter(function (l) { return !listed[l.key]; });
    if (rest.length) {
      groupsHtml += section(u.sectionHead('Other places', { level: 3, count: rest.length }) +
        entitiesPaged(rest, base + ':pl-other', int(query['pl-other'], 12), 24, { param: 'pl-other' }));
    }
    out += section(u.sectionHead('Places here', {
      kicker: 'Including the areas within', count: places.length,
      href: listHref('location', { region: e.key }), linkLabel: 'All as a list'
    }) + (places.length ? groupsHtml : u.empty('gap', 'No places documented in ' + name + ' yet.')));

    // Places filed under a wider area that notes about this one name.
    var ancestors = {};
    regionChain(e.key).slice(1).forEach(function (k) { ancestors[k] = true; });
    var near = namedWith([e.key], ['location']).filter(function (l) {
      var r = regionOf(l);
      return !inRegion(l, set) && (!r || ancestors[r]);
    });
    var nearKinds = [];
    emptyKinds.forEach(function (g) {
      var n = near.filter(function (l) { return kindMatch(l, g[0]); }).length;
      if (n) nearKinds.push(plural(n, g[1].toLowerCase().replace(/s$/, ''), g[1].toLowerCase()));
      else nones.push(g[1]);
    });
    if (near.length) {
      out += section(u.sectionHead('Named in notes about ' + name, { level: 3, count: near.length }) +
        muted('Filed under a wider area, so not counted above. Notes about ' + name + ' name them; whether each is inside it is not recorded yet.' +
          (nearKinds.length ? ' Among them: ' + nearKinds.join(', ') + '.' : '')) +
        entitiesPaged(near, base + ':near', int(query.near, 12), 24, { param: 'near' }));
    }

    var spots = Object.keys(set).concat(places.map(function (l) { return l.key; }));
    var spotSet = {};
    spots.forEach(function (k) { spotSet[k] = true; });

    function block(title, list, param, lead) {
      if (!list.length) { nones.push(title); return; }
      out += section(u.sectionHead(title, { count: list.length }) + (lead ? muted(lead) : '') +
        entitiesPaged(list, base + ':' + param, int(query[param], 12), 24, { param: param }));
    }

    var activities = namedWith(spots, ['activity']);
    block('Activities', activities, 'act', 'Named in notes about this area or the places in it.');

    var missions = s.entities('mission').filter(function (m) {
      return !m.isStub && relKeys(m, 'out', 'located-in').some(function (k) { return spotSet[k]; });
    });
    namedWith(spots, ['mission']).forEach(function (m) { if (missions.indexOf(m) < 0) missions.push(m); });
    missions.sort(function (a, b) {
      var oa = s.storyOrder(a), ob = s.storyOrder(b);
      return (a.chapter || 9) - (b.chapter || 9) || (oa === null ? 999 : oa) - (ob === null ? 999 : ob) || cmp(a.name, b.name);
    });
    block('Missions', missions, 'mis', 'Missions set here, or named in notes about this area or its places.');

    var collect = s.entities('collectible').filter(function (c) { return !c.isStub && inRegion(c, set); });
    block('Collectibles', collect, 'col');

    var found = s.entities('weapon').concat(s.entities('vehicle'), s.entities('item'), s.entities('gear')).filter(function (x) {
      return !x.isStub && relKeys(x, 'out', 'located-in').some(function (k) { return spotSet[k]; });
    });
    block('Weapons and vehicles found here', found, 'fnd');

    var groups = s.entities('faction').filter(function (f) {
      return relKeys(f, 'out', 'operates-in').some(function (k) { return spotSet[k]; });
    });
    block('Gangs and groups here', groups, 'fac');

    if (nones.length) out += u.note('info', '<b>None documented yet</b> in ' + esc(name) + ': ' + esc(nones.join(', ').toLowerCase()) + '. ' +
      missingLink(name, 'Tell us what is missing') + '.');
    return out;
  }

  /* ---------- other types ---------- */

  /* ---------- weapon figures, read from the notes ----------
     Price and stat bars are not columns yet: they sit in the text of
     sourced notes. A figure is shown only from a note the rule lets the
     reader see, and always with that note's status, linked. A note that
     names more than one weapon is not read for figures: its "it" could be
     the other one. */

  var STAT_NAMES = ['Damage', 'Accuracy', 'Handling', 'Range'];
  var STAT_SLASH = /stat bars \(damage\/accuracy\/handling\/range, of 10\):\s*(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)/i;
  var STAT_WORDS = /damage (\d+(?:\.\d+)?),\s*accuracy (\d+(?:\.\d+)?),\s*handling (\d+(?:\.\d+)?),?\s*(?:and\s+)?range (\d+(?:\.\d+)?)/i;
  var MAGAZINE = /\bmagazine (\d+)\b|\b(\d+)-round magazine/i;
  var PRICE = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)/g;

  function openNote(key, scope) {
    var c = key ? store().claim(key) : null;
    return c && vis().claim(c, { scope: scope }).open ? c : null;
  }
  function aboutOnly(c, w) {
    var ws = (c.entities || []).filter(function (k) { return k.indexOf(w.type + ':') === 0; });
    return ws.length === 1 && ws[0] === w.key;
  }
  // A figure the reader is not shown: some note about this entry alone gives
  // it, but that note is held at their place in the story. The page then says
  // so instead of "not documented", and shows nothing of the note.
  var HELD_FIGURE = 'A note gives it; held back at your place in the story';
  function heldGives(e, keys, scope, test) {
    return (keys || e.claims || []).some(function (k) {
      var c = store().claim(k);
      if (!c || NOT_A_FIGURE[c.status] || vis().claim(c, { scope: scope }).open || !aboutOnly(c, e)) return false;
      return test((c.text || '') + ' ' + (c.detail || ''));
    });
  }
  function priceKeys(w) {
    var keys = [];
    w.out.forEach(function (r) { if (r.relation === 'sold-at' && r.claim) keys.push(r.claim); });
    (w.claims || []).forEach(function (k) { if (/-price$/.test(k) && keys.indexOf(k) < 0) keys.push(k); });
    return keys;
  }
  function priceHeld(w, scope) { return heldGives(w, priceKeys(w), scope, function (t) { return /\$\s?\d/.test(t); }); }
  function statsHeld(w, scope) { return heldGives(w, null, scope, function (t) { return STAT_SLASH.test(t) || STAT_WORDS.test(t) || STAT_NOTE.test(t); }); }

  function statusLink(c) {
    return '<a href="' + esc(href('claim', c.key)) + '">' + ui().statusMark(c.status) + ' ' + esc(label('claim_status', c.status)) + '</a>';
  }

  // The price: the note behind a "sold at" link first, then a note keyed
  // as the price. The first dollar figure in its statement.
  function weaponPrice(w, scope) {
    var keys = priceKeys(w);
    for (var i = 0; i < keys.length; i++) {
      var c = openNote(keys[i], scope);
      if (!c || NOT_A_FIGURE[c.status] || !aboutOnly(c, w)) continue;
      // Several figures in one statement ("six knives: $125 … $315") are a
      // range, not a price; say so rather than pick one.
      // The statement first; when it gives none, its detail (where guides
      // that disagree give their figures: shown as the range they span).
      var all = figuresIn(c.text), fromDetail = false;
      if (!all.length) { all = figuresIn(c.detail); fromDetail = true; }
      if (!all.length) continue;
      var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
      // Two figures from guides that disagree are one price or the other,
      // not a range: "$1,557 or $1,730". More than two stay a span.
      var distinct = all.filter(function (v, j) { return all.indexOf(v) === j; }).length;
      return { amount: lo, high: hi > lo ? hi : null, either: fromDetail && distinct === 2, claim: c };
    }
    return null;
  }

  function figuresIn(t) {
    var all = [], m;
    PRICE.lastIndex = 0;
    while ((m = PRICE.exec(t || ''))) all.push(Number(m[1].replace(/,/g, '')));
    return all;
  }

  function priceText(p) { return p.from ? 'from ' + money(p.amount) : p.high ? money(p.amount) + (p.either ? ' or ' : ' to ') + money(p.high) : money(p.amount); }

  // A price declared as a fact (`price_from`, a starting price in whole
  // dollars: tattoos): used only when the reader may see the note behind it.
  // `price_to`, the dearest figure a source shows, makes it a range, but only
  // when its own note is open too: held or absent, the cell says "from $N".
  function factPrice(x, scope) {
    var v = factValue(x, 'price_from');
    if (v === null || !isFinite(Number(v))) return null;
    var f = factOf(x, 'price_from');
    var t = factValue(x, 'price_to');
    var high = t !== null && isFinite(Number(t)) && Number(t) > Number(v) ? Number(t) : null;
    return { amount: Number(v), from: high === null, high: high, claim: f && f.claim ? openNote(f.claim, scope) : null };
  }
  // A declared figure the reader may not see yet: say "Held back", not
  // "Not documented yet".
  function factHeld(x, attr) {
    var f = factOf(x, attr);
    return !!f && f.value !== null && f.value !== undefined && f.value !== '' && factValue(x, attr) === null;
  }

  // A bars note the reader may see but whose figures are not one set: two
  // guide sites give different bars ("Dexerto 4.2/4/7.9/4, GTABase
  // 4.2/5/6.9/4"). The page points at it instead of saying there is none.
  var STAT_NOTE = /stat bars \(damage\/accuracy\/handling\/range, of 10\)/i;
  var STAT_SET = /\d+(?:\.\d+)?\/\d+(?:\.\d+)?\/\d+(?:\.\d+)?\/\d+(?:\.\d+)?/g;
  function weaponStatsNote(w, scope) {
    var cs = (w.claims || []).map(function (k) { return openNote(k, scope); });
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i];
      if (!c || NOT_A_FIGURE[c.status] || !aboutOnly(c, w)) continue;
      var t = (c.text || '') + ' ' + (c.detail || '');
      if (STAT_NOTE.test(t)) return { claim: c, sets: (t.match(STAT_SET) || []).length };
    }
    return null;
  }

  function weaponStats(w, scope) {
    var cs = (w.claims || []).map(function (k) { return openNote(k, scope); });
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i];
      if (!c || NOT_A_FIGURE[c.status] || !aboutOnly(c, w)) continue;
      var t = (c.text || '') + ' ' + (c.detail || '');
      var m = STAT_SLASH.exec(t) || STAT_WORDS.exec(t);
      if (!m) continue;
      var mag = MAGAZINE.exec(t);
      return { vals: [m[1], m[2], m[3], m[4]], magazine: mag ? (mag[1] || mag[2]) : null, claim: c };
    }
    return null;
  }

  function statBars(st) {
    return '<dl class="hub-stats">' + STAT_NAMES.map(function (n, i) {
      var v = Math.max(0, Math.min(10, parseFloat(st.vals[i]) || 0));
      return '<div class="hub-stat"><dt>' + esc(n) + '</dt><dd><span class="hub-bar" aria-hidden="true"><i style="width:' + (v * 10).toFixed(0) + '%"></i></span>' +
        '<b>' + esc(st.vals[i]) + '</b><span class="sr-only"> out of 10</span></dd></div>';
    }).join('') + '</dl>';
  }

  // "5.4 · 5.2 · 5.2 · 6.5", for a table cell.
  function statLine(st) {
    return '<span class="hub-statline">' + st.vals.map(function (v, i) {
      return '<span class="hub-pair"><abbr title="' + esc(STAT_NAMES[i]) + '">' + esc(STAT_NAMES[i].charAt(0)) + '</abbr> ' + esc(v) + '</span>';
    }).join(' · ') + '</span>';
  }

  // "How to get it" with the price taken out: the figure prints once, as the
  // Price fact (shown or held back with its note) or, with no fact, as the
  // Price row read from the note. Stores, conditions and unlock stay.
  function weaponAcquisition(e, scope) {
    var t = e.sub && e.sub.acquisition;
    if (!t) return t;
    var drop = {};
    var f = factOf(e, 'weapon_price');
    if (f && f.value !== null && f.value !== undefined && f.value !== '') drop[Number(f.value)] = true;
    else {
      var p = weaponPrice(e, scope);
      if (p) { drop[p.amount] = true; if (p.high) drop[p.high] = true; }
    }
    if (!Object.keys(drop).length) return t;
    var out = String(t).replace(/(,\s*|\s+)?(?:from |at )?\$\s?([\d,]+)/g, function (m, lead, n) { return drop[dollars(n)] ? '' : m; });
    // A range in brackets whose figures both went leaves "(-)": take it out.
    out = out.replace(/\s*\(\s*(?:[-\u2013]|to)?\s*\)/g, '').replace(/\s{2,}/g, ' ').replace(/^[\s,;]+/, '').replace(/\s+([;,)])/g, '$1');
    return out || t;
  }

  function weaponHub(e, h) {
    var s = store(), u = ui(), scope = h.scope;
    var rows = [];
    var at = relKeys(e, 'out', 'located-in');
    if (at.length > 1) rows.push(h.row('Found at', at, 'out:located-in'));

    // Where it is sold, and for how much. Not sold: How to get it says how.
    // A declared Price fact is the figure (the fact table prints it, or holds
    // it back): no second Price row.
    var shops = relKeys(e, 'out', 'sold-at');
    var price = weaponPrice(e, scope);
    if (shops.length) rows.push(h.row('Sold at', shops, 'out:sold-at'));
    if (!hasFact(e, 'weapon_price')) rows.push({ k: 'Price', v: price
      ? '<b>' + esc(priceText(price)) + '</b> <span class="muted">·</span> ' + statusLink(price.claim)
      : '<span class="muted">' + (priceHeld(e, scope) ? HELD_FIGURE : shops.length ? 'Not documented yet' : e.sub && e.sub.acquisition ? 'No shop documented: see How to get it' : 'No shop documented') + '</span>' }); // the pointer only where the section prints

    // A variant's siblings: the other variants of the same base.
    var base = e.sub && e.sub.baseWeapon;
    if (base) {
      var sibs = s.entities('weapon').filter(function (w) { return w.sub && w.sub.baseWeapon === base && w.key !== e.key; }).map(function (w) { return w.key; });
      if (sibs.length) rows.push(h.row('Other variants of its base', sibs));
    }

    var st = weaponStats(e, scope);
    // The game's card has four bars out of 10; the figures are guide sites'
    // readings of them (two sites differ on some guns), not the game's own.
    // The magazine is a fact in "At a glance" where one is declared.
    var magHere = st && st.magazine && !hasFact(e, 'magazine'), sn = null;
    var html = section(u.sectionHead('Stat bars', { kicker: 'Out of 10: the game\'s four bars, as guide sites read them' }) + (st
      ? statBars(st) + '<p class="muted">' + esc((magHere ? 'Magazine: ' + st.magazine + ' rounds. ' : '') + 'From a note: ') + statusLink(st.claim) + '</p>'
      : statsHeld(e, scope) ? muted(HELD_FIGURE + '.' + (base ? ' Variants can differ from their base, so the base\'s bars are not copied here.' : ''))
      : (sn = weaponStatsNote(e, scope)) ? '<p class="muted">' + esc(sn.sets > 1 ? 'Two guide sites give different figures for these bars, so none are drawn here. The note: ' : 'A note gives bars that could not be read as one set. The note: ') + statusLink(sn.claim) + '</p>'
      : muted('Not documented yet for this weapon.' + (base ? ' Variants can differ from their base, so the base\'s bars are not copied here.' : ''))));

    var variants = s.entities('weapon').filter(function (w) { return w.sub && w.sub.baseWeapon === e.key; });
    if (variants.length) {
      html += section(u.sectionHead('Variants of this weapon', { count: variants.length }) +
        entitiesPaged(variants, sid('e', e.key) + ':variants', 24, 24, { param: 'variants' }));
    }
    return { rows: rows, html: html };
  }

  /* ---------- round three: vehicles, priced places, fences, sets, strands ---------- */

  function dollars(s) { return Number(String(s).replace(/[$,\s]/g, '')); }
  var NOTE_RANK = { confirmed: 1, reported: 2, disputed: 3, anecdotal: 4, patched: 5 };
  var NOT_A_FIGURE = { debunked: 1, lead: 1 };

  // What the reader may read about this entry alone: open notes that name it
  // and no other entry of its type, strongest first, then its own
  // description. Figures are read from these, never from a held note.
  function ownTexts(e, scope) {
    var out = [];
    (e.claims || []).forEach(function (k) {
      var c = openNote(k, scope);
      if (c && !NOT_A_FIGURE[c.status] && aboutOnly(c, e)) out.push({ text: (c.text || '') + ' ' + (c.detail || ''), claim: c });
    });
    out.sort(function (a, b) { return (NOTE_RANK[a.claim.status] || 9) - (NOTE_RANK[b.claim.status] || 9); });
    if (e.summary) out.push({ text: e.summary, claim: null });
    return out;
  }
  function firstMatch(texts, res) {
    for (var i = 0; i < texts.length; i++) {
      for (var j = 0; j < res.length; j++) {
        var m = res[j].exec(texts[i].text);
        if (m) return { m: m, claim: texts[i].claim };
      }
    }
    return null;
  }
  function figureRow(k, f, valueHtml) {
    return { k: k, v: valueHtml + ' <span class="muted">·</span> ' + (f.claim ? statusLink(f.claim) : '<span class="muted">from its description</span>') };
  }

  // A vehicle: can it be kept, what it costs to keep and what it sells for,
  // and which Standout set it belongs to. The data has no fields for these
  // yet, so they are read from notes about this vehicle alone (round three).
  var REGISTER = [/\$\s?([\d,]+) to register/i, /regist\w*(?: it| one)? (?:costs |for )(?:about )?\$\s?([\d,]+)/i];
  var SALE = [/sale value (?:of )?\$\s?([\d,]+)(?: to \$\s?([\d,]+))?/i, /sells? for (?:about )?\$\s?([\d,]+)/i, /pays (?:about )?\$\s?([\d,]+) for it/i,
    /\bsell(?: it)? for (?:over|more than) \$\s?([\d,]+)/i];
  var TRACKER = [/\b(no|standard|advanced) tracker\b/i];
  var NO_REGISTER = [/cannot be registered/i];
  var TRACKER_WORD = { no: 'None', standard: 'Standard', advanced: 'Advanced: registering waits until that tier opens' };
  var STANDOUT = /^(?:Ultimate Edition )?([A-Z][\w'’-]*(?: [A-Z][\w'’-]*){0,2}) Standout\b/;

  var SET_NOTE = /^The (.+?) Standout set has (\d+)/;
  // A Standout's set: the declared one, else the one its summary opens with.
  function standoutSet(v) {
    if (v && v.sub && v.sub.standoutSet) return label('standout_set', v.sub.standoutSet);
    var m = STANDOUT.exec((v && v.summary) || ''); return m ? m[1] : null;
  }
  // The Browse chip: a vehicle's set from the notes the reader may read on
  // the list page, worked out once per reader position.
  var setCache = { stamp: null, map: null };
  function setOfVehicle(v) {
    var stamp = JSON.stringify(VCA.profile && VCA.profile.get ? VCA.profile.get() : null);
    if (setCache.stamp !== stamp) {
      var map = {}, sets = standoutSets('type:vehicle');
      Object.keys(sets).sort().forEach(function (n) { Object.keys(sets[n].members).forEach(function (k) { if (!map[k]) map[k] = n; }); });
      setCache = { stamp: stamp, map: map };
    }
    return setCache.map[v.key] || null;
  }
  // A checklist by key, only when the one rule for guides and checklists
  // (ui.visGuide) lets the reader see it; null when held or not there.
  function openChecklist(key, scope) {
    var cl = (store().checklists ? store().checklists() : []).filter(function (x) { return x.key === key; })[0];
    return cl && ui().visGuide(cl, { scope: scope }).open ? cl : null;
  }
  // 'line' / 'no-line'; null (no filter value) while the 100% list is held.
  function onHundred(e) {
    var cl = openChecklist('hundred-percent');
    if (!cl) return null;
    return cl.items.some(function (i) { return i.entity === e.key; }) ? 'line' : 'no-line';
  }
  // The Standout sets the reader may read about: name -> { note, count,
  // members }, from the open "The X Standout set has N vehicles" notes and
  // the vehicles whose own description names the set.
  function standoutSets(scope) {
    var out = {};
    function get(n) { return out[n] || (out[n] = { name: n, note: null, count: null, members: {} }); }
    store().claims().forEach(function (c) {
      var m = SET_NOTE.exec(c.text || '');
      if (!m || !openNote(c.key, scope)) return;
      var x = get(m[1]);
      x.note = c; x.count = Number(m[2]);
      (c.entities || []).forEach(function (k) { if (k.indexOf('vehicle:') === 0) x.members[k] = true; });
    });
    store().entities('vehicle').forEach(function (v) { var n = standoutSet(v); if (n) get(n).members[v.key] = true; });
    return out;
  }

  function vehicleHub(e, h) {
    var rows = [], texts = ownTexts(e, h.scope);
    var sets = standoutSets(h.scope);
    Object.keys(sets).filter(function (n) { return sets[n].members[e.key]; }).forEach(function (n) {
      var x = sets[n];
      var c = h.chips(Object.keys(x.members).filter(function (k) { return k !== e.key; }));
      rows.push({ k: 'Standout set', v: '<b>' + esc(x.name) + '</b>' +
        (x.count ? ' <span class="muted">·</span> ' + esc(plural(x.count, 'vehicle')) + ' in all' : '') +
        (x.note ? ' <span class="muted">·</span> ' + statusLink(x.note) : '') +
        (c.shown.length ? '<br><span class="muted">Others with an entry here:</span> ' + c.html : '') });
    });
    // A declared fact wins over a figure read from a note: the fact table
    // shows it, so the note-read row is not added.
    var fTr = hasFact(e, 'tracker'), fReg = hasFact(e, 'register_price'), fSale = hasFact(e, 'sale_value');
    var noReg = firstMatch(texts, NO_REGISTER), tr = fTr ? null : firstMatch(texts, TRACKER);
    var reg = noReg || fReg ? null : firstMatch(texts, REGISTER), sale = fSale ? null : firstMatch(texts, SALE);
    if (tr) rows.push(figureRow(factLabel('tracker'), tr, esc(TRACKER_WORD[tr.m[1].toLowerCase()])));
    if (noReg) rows.push(figureRow('Keep it', noReg, '<b>Cannot be registered</b>, so it cannot be kept'));
    else if (reg) rows.push(figureRow(factLabel('register_price'), reg, '<b>' + esc(money(dollars(reg.m[1]))) + '</b>'));
    if (sale) rows.push(figureRow(factLabel('sale_value'), sale, '<b>' + esc((/for (?:over|more than) \$/i.test(sale.m[0]) ? 'Over ' : '') +
      money(dollars(sale.m[1])) + (sale.m[2] ? ' to ' + money(dollars(sale.m[2])) : '')) + '</b>'));
    if (!tr && !reg && !noReg && !sale && !fTr && !fReg && !fSale) {
      var any = REGISTER.concat(SALE, TRACKER, NO_REGISTER);
      var held = heldGives(e, null, h.scope, function (t) { return any.some(function (re) { return re.test(t); }); });
      rows.push({ k: 'Keep or sell', v: '<span class="muted">' + (held ? HELD_FIGURE + '.' : 'Not documented yet: no note gives its tracker, register cost or sale value.') + '</span>' });
    }
    // A Standout and its base model, as a unique weapon and its base.
    var s = store(), base = e.sub && e.sub.baseVehicle, html = '';
    if (base) {
      rows.push(h.row('Built on', [base]));
      var sibs = s.entities('vehicle').filter(function (v) { return v.sub && v.sub.baseVehicle === base && v.key !== e.key; }).map(function (v) { return v.key; });
      if (sibs.length) rows.push(h.row('Other Standouts of its base', sibs));
    }
    var outs = s.entities('vehicle').filter(function (v) { return v.sub && v.sub.baseVehicle === e.key; });
    if (outs.length) {
      html = section(ui().sectionHead('Standouts of this model', { count: outs.length }) +
        entitiesPaged(outs, sid('e', e.key) + ':standouts', 24, 24, { param: 'standouts' }));
    }
    return { rows: rows, html: html };
  }

  // A place's services list carries a few figures as words ("1 slot",
  // "$15,000", "$12,000 with BuckMe Gold", "membership: $600"). Those become
  // rows of their own; the rest stay a list. A declared fact replaces its row.
  // [pattern, value, the fact attribute it is, fact only]; the row's label is
  // the attribute's label in the vocabulary (fact_attribute), never a word of
  // ours. "Fact only": the words are never shown, as a row or in the list; the
  // figure shows only as a declared fact (a garage's slots: six garages have
  // none declared, and nothing makes one up from the words).
  var SERVICE_FIELDS = [
    [/^\$\s?([\d,]+)$/, function (m) { return money(dollars(m[1])); }, 'price'],
    [/^\$\s?([\d,]+) with BuckMe Gold$/i, function (m) { return money(dollars(m[1])); }, 'price_gold'],
    [/^(\d+) slots?$/i, function (m) { return m[1]; }, 'slots', true],
    [/^gold membership:\s*(.+)$/i, function (m) { return cap(m[1]); }, 'membership_gold'],
    [/^membership:\s*(.+)$/i, function (m) { return cap(m[1]); }, 'membership'],
    [/^stock tier:\s*(.+)$/i, function (m) { return cap(m[1]); }, 'stock_tier']
  ];
  // A fact attribute's label from the vocabulary.
  function factLabel(code) {
    var r = store().lookup('fact_attribute').byCode.get(code);
    return r && r.label ? r.label : cap(String(code).replace(/_/g, ' '));
  }
  // A declared fact (e.facts, from entity_fact) and whether the reader may
  // see it: a fact whose note is held is not used for a figure, a sort or a
  // filter. ui.factTable prints facts, held ones as held.
  function factOf(e, attr) {
    return (e && e.facts || []).filter(function (f) { return f.attribute === attr; })[0] || null;
  }
  function hasFact(e, attr) { return !!factOf(e, attr); }
  function factValue(e, attr) {
    var f = factOf(e, attr);
    if (!f || f.value === null || f.value === undefined || f.value === '') return null;
    var c = f.claim ? store().claim(f.claim) : null;
    return c && !vis().claim(c).open ? null : f.value;
  }
  function serviceParts(e) {
    var sv = e.sub && e.sub.services;
    sv = Array.isArray(sv) ? sv : sv ? [sv] : [];
    var rows = [], rest = [];
    sv.forEach(function (x) {
      var hit = null, t = String(x).trim();
      SERVICE_FIELDS.forEach(function (f) { var m = !hit && f[0].exec(t); if (m) hit = { k: factLabel(f[2]), v: esc(f[1](m)), fact: f[2], factOnly: !!f[3] }; });
      // The same figure as a declared fact: the fact table shows it (or holds
      // it back), so the words are not shown a second time.
      if (hit) { if (!hit.factOnly && !hasFact(e, hit.fact)) rows.push(hit); } else if (t) rest.push(cap(t));
    });
    return { rows: rows, rest: rest };
  }

  // Fences: the note that tabulates what each one pays ("Narcotics / jewelry
  // / marked bills: Brian very low / very low / very low; …"), on the page
  // of every fence it names, every place that fences, and the term.
  var RATE = /^(very low|low|medium|high|very high)$/i;
  function parseRates(text) {
    var m = /(?:^|[.:;]\s+)((?:[A-Za-z ]+ \/ )+[A-Za-z ]+):\s*([^.]+)\./.exec(text || '');
    if (!m) return null;
    var heads = m[1].split(' / ').map(function (x) { return x.trim(); });
    var rows = [];
    m[2].split(/;\s*/).forEach(function (part) {
      var r = /^([A-Z][\w'’.-]*(?: [A-Z][\w'’.-]*)*)\s+(.+)$/.exec(part.trim());
      if (!r) return;
      var vals = r[2].split(/\s*\/\s*/);
      if (vals.length === heads.length && vals.every(function (v) { return RATE.test(v.trim()); })) rows.push({ name: r[1], vals: vals });
    });
    return rows.length >= 2 ? { heads: heads, rows: rows } : null;
  }
  function firstWord(s) { return lc(String(s || '').split(/\s+/)[0]).replace(/['’]s$/, ''); }
  function fenceRates(scope) {
    var t = ent('term:fence');
    var keys = t ? t.claims || [] : [];
    var held = null;
    for (var i = 0; i < keys.length; i++) {
      var any = store().claim(keys[i]);
      if (!any || NOT_A_FIGURE[any.status] || !(parseRates(any.detail) || parseRates(any.text))) continue;
      var c = openNote(keys[i], scope);
      if (!c) { held = held || any; continue; }
      var p = parseRates(c.detail) || parseRates(c.text);
      var people = (c.entities || []).map(ent).filter(function (x) { return x && x.type === 'character'; });
      p.rows.forEach(function (r) {
        var who = people.filter(function (x) { return firstWord(x.name) === lc(r.name); })[0];
        r.key = who ? who.key : null;
      });
      p.claim = c;
      return p;
    }
    return held ? { held: held } : null;
  }
  function fenceBlock(e) {
    var isFence = e.key === 'term:fence' ||
      (e.type === 'location' && (Array.isArray(e.sub.services) ? e.sub.services : []).some(function (x) { return lc(x) === 'fence'; }));
    var scope = sid('e', e.key) + ':rates';
    return openly(scope, function () {
      var p = fenceRates(scope);
      if (!p) return '';
      if (p.held) {
        // The table is in a note this reader is not shown: say so, once.
        if (!isFence) return '';
        return section(ui().sectionHead('What fences pay', { kicker: 'Rate tiers, very low to very high' }) +
          ui().veil(vis().split([p.held], { scope: scope }).held, scope));
      }
      var mine = null;
      p.rows.forEach(function (r) {
        if (r.key && r.key === e.key) mine = r;
        else if (e.type === 'location' && firstWord(e.name) === lc(r.name)) mine = r;
      });
      if (!isFence && !mine) return '';
      var u = ui();
      var people = p.rows.map(function (r) { return r.key ? ent(r.key) : null; }).filter(Boolean);
      var split = vis().split(people, { scope: scope });
      var shown = {};
      split.shown.forEach(function (x) { shown[x.key] = true; });
      var rows = p.rows.filter(function (r) { return !r.key || shown[r.key]; }).map(function (r) {
        var row = { who: (r.key ? u.entityChip(r.key, { scope: scope }) : esc(vis().redact(r.name))) + (r === mine ? ' <span class="muted">(this one)</span>' : '') };
        p.heads.forEach(function (hd, i) { row['r' + i] = (r === mine ? '<b>' : '') + esc(cap(r.vals[i].trim().toLowerCase())) + (r === mine ? '</b>' : ''); });
        return row;
      });
      var cols = [{ key: 'who', label: 'Fence', html: true }].concat(p.heads.map(function (hd, i) { return { key: 'r' + i, label: cap(hd), html: true }; }));
      return section(u.sectionHead('What fences pay', { kicker: 'Rate tiers, very low to very high' }) +
        '<div class="hub-vals">' + u.table(cols, rows) + '</div>' + u.veil(split.held, scope) +
        '<p class="muted">From a note: ' + statusLink(p.claim) + '. The game shows tiers, not dollar figures.</p>');
    });
  }

  // A collectible set: how many in each district (the "located in" links
  // carry the note that places them), and whether it is a line on the 100%
  // checklist.
  function setDistricts(e) {
    var rels = (e.out || []).filter(function (r) { return r.relation === 'located-in' && r.claim && store().claim(r.claim); });
    if (rels.length < 2) return '';
    var u = ui(), scope = sid('e', e.key) + ':districts';
    return openly(scope, function () {
      // Only the links whose note is open are rows, and the heading counts
      // the rows; a held link goes on the veil with its reason.
      var drawn = vis().edges(e, 'out', 'located-in', { scope: scope });
      var heldLinks = drawn.held;
      rels = drawn.filter(function (r) { return r.claim && store().claim(r.claim); });
      var notes = rels.map(function (r) { return store().claim(r.claim); });
      var split = vis().split(notes, { scope: scope, noActions: true });
      ['total', 'spoiler', 'horizon', 'floor'].forEach(function (k) { split.held[k] += heldLinks[k] || 0; });
      split.held.items = split.held.items.concat(heldLinks.items);
      var open = {};
      split.shown.forEach(function (c) { if (vis().claim(c, { scope: scope }).open) open[c.key] = true; }); // a row links the note by its key
      var placed = 0, total = e.sub && e.sub.totalCount;
      var rows = rels.filter(function (r) { return open[r.claim]; }).map(function (r) {
        var c = store().claim(r.claim);
        var m = /:\s*(\d+) of (\d+)/.exec(c.text || '');
        if (m) placed += Number(m[1]);
        return { n: m ? Number(m[1]) : -1, row: {
          d: u.entityChip(r.to, { scope: scope }),
          c: m ? esc(m[1]) : '<span class="muted">Not given</span>',
          w: '<a href="' + esc(href('claim', c.key)) + '">Each one’s spot</a> <span class="muted">·</span> ' + u.statusMark(c.status) + ' ' + esc(label('claim_status', c.status))
        } };
      }).sort(function (a, b) { return b.n - a.n; }).map(function (x) { return x.row; });
      var line = placed ? fmt(placed) + (total ? ' of the ' + fmt(total) : '') + ' placed district by district in the notes linked here.' : '';
      return section(u.sectionHead('By district', { count: rows.length, kicker: 'Where they are' }) + (line ? muted(line) : '') +
        (rows.length ? '<div class="hub-vals">' + u.table([{ key: 'd', label: 'District', html: true }, { key: 'c', label: 'How many', html: true }, { key: 'w', label: 'Where', html: true }], rows) + '</div>' : '') +
        u.veil(split.held, scope));
    });
  }
  // A chain (one entry, many branches): one note per county says how many
  // branches and in which districts, and links those districts. Read until
  // the chain has a located-in link per district with its count.
  var BRANCH_NOTE = /\bin ([A-Z][\w'’-]*(?: [A-Z][\w'’-]*){0,2} County):\s*(\d+) branch(?:es)?\b/;
  function chainBranches(e) {
    if (e.type !== 'location') return '';
    var s = store(), u = ui();
    var notes = (e.claims || []).map(s.claim).filter(function (c) {
      return c && BRANCH_NOTE.test(c.text || '') && aboutOnly(c, e) && !NOT_A_FIGURE[c.status];
    });
    if (!notes.length) return '';
    var scope = sid('e', e.key) + ':branches';
    return openly(scope, function () {
      var split = vis().split(notes, { scope: scope, noActions: true });
      var total = 0;
      var rows = split.shown.filter(function (c) { return vis().claim(c, { scope: scope }).open; }).map(function (c) {
        var m = BRANCH_NOTE.exec(c.text);
        var n = Number(m[2]);
        total += n;
        var at = (c.entities || []).filter(function (k) { return k.indexOf('region:') === 0; });
        return { n: n, row: {
          c: esc(m[1]),
          b: esc(fmt(n)),
          // "Ocean Beach (4)": the count after a district's own name (matched,
          // never printed: the chip prints the name).
          w: at.length ? at.map(function (k) {
            var r = ent(k), nm = r && r.name ? r.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : null;
            var cm = nm ? new RegExp(nm + '\\s*\\((\\d+)\\)').exec(c.text) : null;
            return u.entityChip(k, { scope: scope }) + (cm ? ' <span class="muted">×' + esc(cm[1]) + '</span>' : '');
          }).join(' ') : '<span class="muted">Not linked yet</span>',
          s: '<a href="' + esc(href('claim', c.key)) + '">' + u.statusMark(c.status) + ' ' + esc(label('claim_status', c.status)) + '</a>'
        } };
      }).sort(function (a, b) { return b.n - a.n; }).map(function (x) { return x.row; });
      var line = rows.length ? plural(total, 'branch', 'branches') + ' placed county by county in the notes linked here. A district with more than one says how many.' : '';
      return section(u.sectionHead('Branches', { count: notes.length, kicker: 'Where it is' }) + (line ? muted(line) : '') +
        (rows.length ? '<div class="hub-vals">' + u.table([{ key: 'c', label: 'County', html: true }, { key: 'b', label: 'Branches', html: true },
          { key: 'w', label: 'Districts', html: true }, { key: 's', label: 'Note', html: true }], rows) + '</div>' : '') +
        u.veil(split.held, scope));
    });
  }

  // Challenges by the category the game files them under, read from the
  // notes' own form "Name (Category challenge): what to do", with the note
  // that says what a category's challenges unlock ("Combat challenge
  // rewards: …"). Shown on an entry with six or more such notes, until
  // challenges have a field of their own.
  var CHALLENGE_NOTE = /^(.+?) \(([A-Z][\w-]*(?: [A-Z][\w-]*)?) challenge\):\s*(.+)$/;
  var CHALLENGE_REWARD = /^([A-Z][\w-]*(?: [A-Z][\w-]*)?) challenge rewards:/;
  function challengeBlock(e) {
    var s = store(), u = ui();
    var all = (e.claims || []).map(s.claim).filter(Boolean);
    var notes = all.filter(function (c) { return CHALLENGE_NOTE.test(c.text || '') && !NOT_A_FIGURE[c.status]; });
    if (notes.length < 6) return '';
    var scope = sid('e', e.key) + ':challenges';
    return openly(scope, function () {
      var split = vis().split(notes, { scope: scope, noActions: true });
      var cats = {}, names = [];
      split.shown.filter(function (c) { return vis().claim(c, { scope: scope }).open; }).forEach(function (c) {
        var m = CHALLENGE_NOTE.exec(vis().redact(c.text));
        if (!m) return;
        if (!cats[m[2]]) { cats[m[2]] = []; names.push(m[2]); }
        cats[m[2]].push({ c: c, name: m[1], task: m[3] });
      });
      var rewards = {};
      all.forEach(function (c) {
        var m = CHALLENGE_REWARD.exec(c.text || '');
        if (m && vis().claim(c, { scope: scope }).open) rewards[m[1]] = c;
      });
      names.sort(cmp);
      var groups = names.map(function (n) {
        var items = cats[n].sort(function (a, b) { return cmp(a.name, b.name); });
        var rw = rewards[n];
        return '<details class="hub-group"><summary><b>' + esc(n) + '</b> <span class="muted">· ' + esc(plural(items.length, 'challenge')) + '</span></summary>' +
          (rw ? '<p class="muted">' + link(href('claim', rw.key), 'What finishing them unlocks') + ' · ' + u.statusMark(rw.status) + ' ' + esc(label('claim_status', rw.status)) + '</p>' : '') +
          '<ul class="hub-list">' + items.map(function (x) {
            return '<li><a href="' + esc(href('claim', x.c.key)) + '">' + u.statusMark(x.c.status) + ' <b>' + esc(x.name) + '</b></a> <span class="muted">' + esc(x.task) + '</span></li>';
          }).join('') + '</ul></details>';
      }).join('');
      var shownN = names.reduce(function (t, n) { return t + cats[n].length; }, 0);
      var line = shownN ? fmt(shownN) + ' challenges in the notes, in ' + plural(names.length, 'category', 'categories') + '. Open a category to see each one and what it asks.' : '';
      return section(u.sectionHead('Challenges by category', { kicker: 'Challenges', count: notes.length }) + (line ? muted(line) : '') +
        (groups ? '<div class="stack">' + groups + '</div>' : '') + u.veil(split.held, scope));
    });
  }

  function hundredRow(e, scope) {
    var all = (store().checklists ? store().checklists() : []).filter(function (x) { return x.key === 'hundred-percent'; })[0];
    if (!all) return null;
    var cl = openChecklist('hundred-percent', scope);
    if (!cl) return { k: 'Counts for 100%', v: '<span class="muted">The 100% checklist is held back at your place in the story.</span>' };
    var item = cl.items.filter(function (i) { return i.entity === e.key; })[0];
    var to = link(href('checklist', cl.key), 'The 100% checklist');
    if (!item) {
      var how = /100%/.test(String(e.sub && e.sub.reward || '')) ? ' The reward above says how it counts.' : '';
      return { k: 'Counts for 100%', v: '<span class="muted">Not a line of its own on the 100% checklist.' + how + '</span> ' + to };
    }
    if (!vis().item(item, { scope: scope }).open) return { k: 'Counts for 100%', v: '<span class="muted">Held back at your place in the story.</span>' };
    return { k: 'Counts for 100%', v: '<b>Yes:</b> ' + esc(vis().redact(item.label)) + ' <span class="muted">·</span> ' + to };
  }

  // A strand: the side missions one person gives, in the order the unlock
  // links run (parts with no link go by chapter), and where each starts.
  var STRAND_KINDS = { stranger: 1, side: 1, optional: 1 };
  function strandOrder(list) {
    var inSet = {}, indeg = {}, out = [], done = {};
    list.forEach(function (m) { inSet[m.key] = m; indeg[m.key] = 0; });
    list.forEach(function (m) { vis().edges(m, 'out', 'unlocks').forEach(function (r) { if (inSet[r.to]) indeg[r.to]++; }); });
    function so(m) { var o = store().storyOrder(m); return o === null || o === undefined ? 999 : o; }
    function before(a, b) { return (a.chapter || 99) - (b.chapter || 99) || so(a) - so(b) || cmp(lc(a.name), lc(b.name)); }
    var ready = list.filter(function (m) { return !indeg[m.key]; });
    while (ready.length) {
      ready.sort(before);
      var m = ready.shift();
      if (done[m.key]) continue;
      done[m.key] = true; out.push(m);
      vis().edges(m, 'out', 'unlocks').forEach(function (r) { if (inSet[r.to] && --indeg[r.to] === 0) ready.push(inSet[r.to]); });
    }
    list.slice().sort(before).forEach(function (m) { if (!done[m.key]) out.push(m); });
    return out;
  }
  function strandBlock(e) {
    var g = e.sub && e.sub.giver;
    if (!g || !STRAND_KINDS[e.sub.kind]) return '';
    var list = store().entities('mission').filter(function (m) { return m.sub && m.sub.giver === g && STRAND_KINDS[m.sub.kind]; });
    if (list.length < 2) return '';
    list = strandOrder(list);
    var u = ui(), scope = sid('e', e.key) + ':strand';
    return openly(scope, function () {
      var split = vis().split(list, { scope: scope });
      var open = {};
      split.shown.forEach(function (m) { open[m.key] = true; });
      var rows = list.map(function (m, i) {
        if (!open[m.key]) return null;
        var at = relKeys(m, 'out', 'located-in');
        return {
          n: String(i + 1),
          m: u.entityChip(m, { scope: scope }) + (m.key === e.key ? ' <span class="muted">(this one)</span>' : ''),
          ch: m.chapter ? (vis().chapterShown(m.chapter) ? link(href('chapter', m.chapter), 'Chapter ' + esc(m.chapter)) : esc('A later chapter')) : '<span class="muted">Any</span>',
          at: at.length ? at.map(function (k) { return u.entityChip(k, { scope: scope }); }).join(' ') : '<span class="muted">Not in the data yet</span>'
        };
      }).filter(Boolean);
      return section(u.sectionHead('The strand', { count: list.length, kicker: 'Side jobs from the same person, in order' }) +
        '<div class="hub-vals">' + u.table([{ key: 'n', label: 'Part', html: true }, { key: 'm', label: 'Mission', html: true }, { key: 'ch', label: 'Chapter', html: true }, { key: 'at', label: 'Starts at', html: true }], rows) + '</div>' +
        u.veil(split.held, scope) +
        muted('The order follows the unlock links in the data; a part with no link is placed by its chapter.'));
    });
  }

  /* ---------- shop: what it stocks ---------- */

  var STOCK_FIRST = 15;
  function stockBlock(e, h, query) {
    var s = store(), u = ui();
    var rels = (e.in || []).filter(function (r) { return r.relation === 'sold-at'; }); // counted only; drawn through vis().edges below
    if (!rels.length) return '';
    h.used['in:sold-at'] = true;
    var scope = sid('e', e.key) + ':stock';
    var items = rels.map(function (r) { return ent(r.from); }).filter(Boolean);
    return openly(scope, function () {
      var open = vis().edges(e, 'in', 'sold-at', { scope: scope });
      rels = open;
      var split = vis().split(open.map(function (r) { return ent(r.from); }).filter(Boolean), { scope: scope });
      ['total', 'spoiler', 'horizon', 'floor'].forEach(function (k) { split.held[k] += open.held[k] || 0; });
      split.held.items = split.held.items.concat(open.held.items);
      var classes = (s.lookup('weapon_class') || []).map(function (c) { return c.code; });
      var rows = split.shown.map(function (x) {
        var r = rels.filter(function (y) { return y.from === x.key; })[0];
        var priced = x.type === 'weapon' ? weaponPrice(x, scope) : factPrice(x, scope);
        // A note behind the link itself, when it gives the figure for this shop.
        var own = r && r.claim ? openNote(r.claim, scope) : null;
        return { x: x, price: priced, claim: priced && priced.claim ? priced.claim : own, stats: x.type === 'weapon' ? weaponStats(x, scope) : null };
      }).sort(function (a, b) {
        var ca = classes.indexOf(a.x.sub && a.x.sub.weaponClass), cb = classes.indexOf(b.x.sub && b.x.sub.weaponClass);
        if (ca < 0) ca = 999; if (cb < 0) cb = 999; // gear and the rest after the guns
        return ca - cb || ((a.price ? a.price.amount : 1e9) - (b.price ? b.price.amount : 1e9)) || cmp(lc(a.x.name), lc(b.x.name));
      });
      // Stat bars are a weapon's; a shop that sells none has no such column.
      // A class column is left out only for one kind with no classes of its
      // own (every row would say "Tattoo").
      var anyStats = rows.some(function (r) { return r.x.type === 'weapon'; });
      var kinds = {}; rows.forEach(function (r) { kinds[r.x.type === 'weapon' ? 'w:' + (r.x.sub && r.x.sub.weaponClass) : r.x.type] = 1; });
      var cols = [{ key: 'w', label: 'What', html: true }].concat(
        anyStats || Object.keys(kinds).length > 1 ? [{ key: 'c', label: 'Class', html: true }] : [],
        [{ key: 'p', label: 'Price', html: true }],
        anyStats ? [{ key: 's', label: 'Stat bars', html: true }] : [],
        [{ key: 'n', label: 'Note', html: true }]);
      var all = rows.length, showAll = (query && query.stock === 'all') || all <= STOCK_FIRST + 3;
      var more = showAll ? '' : '<div class="cluster">' + u.btn('Show all ' + fmt(all) + ' on sale', { act: 'ref-more', data: { param: 'stock', value: 'all' }, kind: 'ghost', icon: 'chev' }) + '</div>';
      var priced = rows.filter(function (r) { return r.price; }).length;
      if (!showAll) rows = rows.slice(0, STOCK_FIRST);
      var body = rows.length ? u.table(cols, rows.map(function (r) {
        var x = r.x;
        return {
          w: u.entityChip(x, { scope: scope }),
          c: esc(x.type === 'weapon' && x.sub.weaponClass ? label('weapon_class', x.sub.weaponClass) : label('entity_type', x.type)),
          p: r.price ? esc(priceText(r.price)) : '<span class="muted">' + ((x.type === 'weapon' ? priceHeld(x, scope) : factHeld(x, 'price_from')) ? 'Held back' : 'Not documented yet') + '</span>',
          s: r.stats ? statLine(r.stats) : '<span class="muted">' + (x.type === 'weapon' && statsHeld(x, scope) ? 'Held back' : 'Not documented yet') + '</span>',
          n: r.claim ? statusLink(r.claim) : '<span class="muted">No note yet</span>'
        };
      })) : '';
      var line = all
        ? plural(all, 'item') + ' documented on sale here, ' + fmt(priced) + ' with a price. Cheapest first' + (anyStats || Object.keys(kinds).length > 1 ? ' within each class' : '') + (showAll ? '.' : '; the first ' + fmt(rows.length) + ' below.')
        : 'None of what is documented on sale here can be shown at your setting.';
      return section(u.sectionHead('What it stocks', { kicker: 'On sale here', count: items.length }) + muted(line) +
        (body ? '<div class="hub-vals">' + body + '</div>' : '') + more + u.veil(split.held, scope));
    });
  }

  // The set's own list: its collectibles, then whatever else the data links
  // into it (animals, landmarks), each link open only when its note is. The
  // connected section leaves member-of out on this page so the list is drawn
  // once.
  function setHub(e) {
    var s = store(), u = ui();
    var scope = sid('e', e.key) + ':members';
    return openly(scope, function () {
      var members = s.entities('collectible').filter(function (c) { return c.sub && c.sub.set === e.key; });
      var seen = {};
      members.forEach(function (c) { seen[c.key] = true; });
      var linked = vis().edges(e, 'in', 'member-of', { scope: scope });
      linked.forEach(function (r) { var x = ent(r.from); if (x && !seen[x.key]) { seen[x.key] = true; members.push(x); } });
      var total = e.sub && e.sub.totalCount;
      var line = total
        ? (members.length ? fmt(members.length) + ' of the ' + fmt(total) + ' documented one by one so far.' : 'The set has ' + fmt(total) + '; none is documented one by one yet.')
        : (members.length ? plural(members.length, 'member') + ' documented; how many the set has is not recorded.' : 'No members documented one by one yet.');
      return section(u.sectionHead('In this set', { count: members.length }) + muted(line) +
        (members.length ? entitiesPaged(members, scope, 24, 24, { param: 'members' }) : '') + u.veil(linked.held, scope));
    });
  }

  function chapterHub(e) {
    var u = ui(), n = e.sub && e.sub.number;
    if (!n) return '';
    var ms = store().missions(n);
    if (!ms.length) return '';
    return section(u.sectionHead('Story missions', { count: ms.length, href: href('chapter', n), linkLabel: 'Chapter page' }) +
      entitiesPaged(ms, sid('e', e.key) + ':missions', 40, 40, { param: 'missions' }));
  }

  /* ---------- connected: links both ways, and entries that share notes ---------- */

  // member-of reads two ways. Into a group of people (a faction) it is
  // "Member of" / "Members"; into any other set (a collectible set, a
  // catalogue, a term) its things are "Part of" it and it "Includes" them.
  // Which is which comes from the vocab, not a list of keys: a kind holds
  // people when its member-of rules let only characters in.
  var peopleKinds = {};
  function holdsPeople(type) {
    if (!(type in peopleKinds)) {
      var rules = store().lookup('relation_rule').filter(function (r) { return r.relation_type === 'member-of' && r.to_type === type; });
      peopleKinds[type] = rules.length > 0 && rules.every(function (r) { return r.from_type === 'character'; });
    }
    return peopleKinds[type];
  }

  // The rows one relation gives, each with its label. An entry in sets of
  // both sorts gets one row of each.
  function relGroups(dir, rel, e, keys) {
    var plain = REL_WORDS[dir][rel] || cap(rel);
    if (rel !== 'member-of') return [{ k: plain, keys: keys }];
    if (dir === 'in') return [{ k: holdsPeople(e.type) ? plain : 'Includes', keys: keys }];
    var people = [], other = [];
    keys.forEach(function (k) { var x = ent(k); (x && holdsPeople(x.type) ? people : other).push(k); });
    var out = [];
    if (people.length) out.push({ k: plain, keys: people });
    if (other.length) out.push({ k: 'Part of', keys: other });
    return out;
  }

  var REL_WORDS = {
    out: {
      unlocks: 'Unlocks', requires: 'Needs', 'located-in': 'Found at', 'cutoff-before': 'Missable before',
      'available-after': 'Opens after', 'played-as': 'Played as', trains: 'Trains', 'sold-at': 'Sold at',
      'member-of': 'Member of', 'operates-in': 'Operates in', 'made-by': 'Made by', 'played-on': 'Played on'
    },
    'in': {
      unlocks: 'Unlocked by', requires: 'Needed by', 'located-in': 'Found here', 'cutoff-before': 'Missable before this',
      'available-after': 'Opens up after this', 'played-as': 'Played in', trains: 'Trained by', 'sold-at': 'Sells',
      'member-of': 'Members', 'operates-in': 'Groups operating here', 'made-by': 'Makes', 'played-on': 'Plays'
    }
  };

  function connectedSection(e, used) {
    var s = store(), u = ui();
    var scope = sid('e', e.key) + ':conn';
    return openly(scope, function () {
      var held = noHeld(), rows = [], inRel = {}, ranked = 0;
      var codes = s.lookup('relation_type').map(function (r) { return r.code; });
      ['out', 'in'].forEach(function (dir) {
        var byRel = {};
        var open = vis().edges(e, dir, null, { scope: scope });
        addHeld(held, open.held);
        open.forEach(function (r) {
          var k = dir === 'out' ? r.to : r.from;
          inRel[k] = true;
          if (used[dir + ':' + r.relation]) return;
          (byRel[r.relation] = byRel[r.relation] || []).push(k);
        });
        Object.keys(byRel).sort(function (a, b) { return codes.indexOf(a) - codes.indexOf(b); }).forEach(function (rel) {
          relGroups(dir, rel, e, byRel[rel]).forEach(function (g) {
            var c = chipsVeiled(g.keys, scope, { rank: true });
            addHeld(held, c.held);
            if (c.ranked) ranked++;
            if (c.shown.length) rows.push({ k: g.k, v: c.html });
          });
        });
      });
      // Entries named in the same notes, most shared first. Only notes the
      // reader may see count, so a held note links nothing.
      var counts = {};
      (e.claims || []).forEach(function (k) {
        var c = s.claim(k);
        if (!c || !vis().claim(c).open) return;
        c.entities.forEach(function (x) { if (x !== e.key && !inRel[x]) counts[x] = (counts[x] || 0) + 1; });
      });
      var shared = Object.keys(counts).filter(function (k) { var x = ent(k); return x && !x.isStub; })
        .sort(function (a, b) { return counts[b] - counts[a] || cmp(a, b); });
      var sharedHtml = '';
      if (shared.length) {
        var c = chipsVeiled(shared.slice(0, 18), scope);
        addHeld(held, c.held);
        if (c.shown.length) {
          sharedHtml = '<div class="stack"><p class="plate">In the same notes</p>' + c.html +
            (shared.length > 18 ? muted('And ' + plural(shared.length - 18, 'more entry', 'more entries') + ' named in the notes above.') : '') + '</div>';
        }
      }
      if (!rows.length && !sharedHtml && !held.total) return '';
      // How a long row is ordered, said once above the rows (L1).
      var orderLine = ranked ? '<p class="muted" data-conn-order>' + esc('A row of more than ' + RANK_OVER + ' is by relevance: the entries with the most written about them come first.') + '</p>' : '';
      return section(u.sectionHead('Connected', { kicker: 'Linked entries' }) + orderLine + ledger(rows) + sharedHtml + u.veil(heldBits(held), scope));
    });
  }

  /* ---------- the list it belongs to ---------- */

  function sameListSection(e) {
    var u = ui(), info = typeInfo(e.type);
    var defs = FACETS[e.type] || [];
    var btns = [], q = {};
    var all = countIn(e.type, {});
    var d = defs[0];
    var v = d ? d.get(e) : null;
    if (d && v !== null && v !== undefined && v !== '') {
      q[d.group] = v;
      var word = d.group === 'kind' ? kindLabel(e.type, v) : (d.name ? d.name(v) : d.table ? label(d.table, v) : String(v));
      btns.push(u.btn(word + ' · ' + fmt(countIn(e.type, q)), { href: listHref(e.type, q), kind: 'ghost' }));
      var r = e.type === 'location' ? regionOf(e) : null;
      var re = r ? ent(r) : null;
      if (re && vis().entity(re).open) {
        var qr = withQ(q, { region: r });
        btns.push(u.btn(word + ' in ' + vis().name(re) + ' · ' + fmt(countIn(e.type, qr)), { href: listHref(e.type, qr), kind: 'ghost' }));
      }
    }
    btns.push(u.btn('All ' + info.many + ' · ' + fmt(all), { href: href('type', e.type), kind: 'ghost' }));
    var scope = sid('e', e.key) + ':same';
    var sibs = browseSet(e.type, q).list.filter(function (x) { return x.key !== e.key; });
    var shown = vis().split(sibs, { scope: scope }).shown.slice(0, 8);
    var chips = shown.length ? '<p class="plate">Others in it</p><p class="cluster hub-chips">' + shown.map(function (x) { return u.entityChip(x, { scope: scope }); }).join('') + '</p>' : '';
    return section(u.sectionHead('In the same list', { kicker: info.title }) + '<nav class="cluster" aria-label="Lists this entry is in">' + btns.join('') + '</nav>' + chips);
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

    // What it is: the ledger, then the type's own hub.
    var h = hubCtx(e, 'hub');
    // A set found in several districts lists them in its own table.
    var districts = e.type === 'collectible-set' ? setDistricts(e) : '';
    if (districts) h.used['out:located-in'] = true;
    var rows = [districts ? null : whereRow(e, h)], hubHtml = '';
    if (e.type === 'mission') { var mh = missionHub(e, h); rows = rows.concat(mh.rows); hubHtml = mh.html + strandBlock(e); }
    if (e.type === 'vehicle') { var vh = vehicleHub(e, h); rows = rows.concat(vh.rows); hubHtml = vh.html; }
    if (e.type === 'location') {
      rows = rows.concat(serviceParts(e).rows);
      rows.push(h.row('Unlocked by', relKeys(e, 'in', 'unlocks'), 'in:unlocks'));
      rows.push(h.row('Opens after', relKeys(e, 'out', 'available-after'), 'out:available-after'));
    }
    // The fact table leaves out a count it does not have: say so, never skip it.
    if (e.type === 'collectible-set' && (e.sub.totalCount === null || e.sub.totalCount === undefined)) {
      rows.push({ k: 'How many', v: '<span class="muted">Not recorded yet. A note below may give a count.</span>' });
    }
    if (e.type === 'collectible-set') rows.push(hundredRow(e, h.scope));
    if (e.type === 'weapon') { var wh = weaponHub(e, h); rows = rows.concat(wh.rows); hubHtml = wh.html; }
    if (e.type === 'trophy') rows.push(h.row('What it needs', relKeys(e, 'out', 'requires'), 'out:requires'));
    if (e.type === 'collectible-set') { hubHtml = districts + setHub(e); h.used['in:member-of'] = true; }
    if (e.type === 'chapter') hubHtml = chapterHub(e);
    if (e.type === 'region') hubHtml = regionHub(e, query);
    var plain = e;
    if (e.type === 'location' || e.type === 'collectible') {
      // The "Where" row names the place and its regions; drop the bare chip.
      plain = Object.assign({}, plain, { sub: Object.assign({}, plain.sub, { region: null, location: null }) });
    }
    // A mission's order and giver are in its own rows, in words.
    if (e.type === 'mission') plain = Object.assign({}, plain, { sub: Object.assign({}, plain.sub, { storyOrder: null, giver: null }) });
    // A weapon's price prints once, in its Price fact or row: "How to get it"
    // keeps the stores and the unlock and drops its own copy of the figure.
    if (e.type === 'weapon' && plain.sub && plain.sub.acquisition) {
      var acq = weaponAcquisition(e, h.scope);
      if (acq !== plain.sub.acquisition) plain = Object.assign({}, plain, { sub: Object.assign({}, plain.sub, { acquisition: acq }) });
    }
    var glance = openly(h.scope, function () { return joinFacts(u.factTable(plain), ledger(extraRows(e).concat(rows))) + h.veil(); });
    if (glance) parts.push(section(u.sectionHead('At a glance', { kicker: label('entity_type', e.type) }) + glance));
    parts.push(valuablesBlock(e));
    parts.push(stockBlock(e, h, query));
    if (e.type === 'location' || e.type === 'character' || e.type === 'term') parts.push(fenceBlock(e));
    if (e.type === 'location') parts.push(chainBranches(e));
    parts.push(challengeBlock(e));
    parts.push(hubHtml);
    parts.push(listsFor(e));
    var lv = u.levels(e);
    if (lv) parts.push(section(u.sectionHead('Levels', { count: e.levels.length }) + lv));
    parts.push(missableBlock(e));
    parts.push(claimsSection(e, query));
    parts.push(connectedSection(e, h.used));
    parts.push(linkedLists(e));
    parts.push(sameListSection(e));
    parts.push(sourcesSection(e, query));
    parts.push('<p class="muted">' + link(href('page', 'about/corrections', { e: e.key }), 'Something wrong? Report it') +
      ' · Something missing? ' + missingLink(vis().name(e, { scope: scope }), 'Tell us') + '</p>');

    return page(parts[0] + jumpRow(parts.slice(1).join('')) + parts.slice(1).join(''));
    }
    var out = { title: vis().title(vis().name(e, { scope: scope })), html: v.peeked && vis().reveal ? vis().reveal(render) : render() };
    if (query.note) out.after = function (root) { return landOnNote(root, query.note); };
    return out;
  }

  // ?note=<key> on an entry page: scroll to that note's card. A note the
  // reader may not see has no card, so nothing moves and nothing is said
  // about it; the page's veil already counts it.
  function landOnNote(root, key) {
    var links = (root || document).querySelectorAll('a.claim-link, [data-claim]');
    var want = href('claim', key), el = null;
    for (var i = 0; i < links.length && !el; i++) {
      if (links[i].getAttribute('href') === want || links[i].getAttribute('data-claim') === key) el = links[i];
    }
    var card = el && el.closest ? el.closest('article, .pos') || el : el;
    if (!card) return false;
    var d = card.closest ? card.closest('details') : null;
    if (d) d.open = true;
    card.classList.add('is-target');
    if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1');
    card.scrollIntoView({ block: 'start' });
    if (card.focus) card.focus({ preventScroll: true });
    // The reader is placed: the router leaves the scroll where it is.
    return true;
  }

  /* ================================================================
     #/c/:key — one claim
     ================================================================ */

  // ui.claimFull lists the entries a note names. This adds what it does
  // not: the regions its places are in, so a reader gets from the note to
  // the area; and, for a note linked to nothing, a plain "not linked yet".
  function claimAbout(c, scope) {
    var u = ui(), sc = scope + ':where';
    var list = (c.entities || []).map(ent).filter(Boolean);
    if (!list.length) {
      return section(u.sectionHead('What this note is about', { kicker: 'Entries' }) +
        u.empty('gap', 'This note is not linked to any entry yet.', {
          action: u.btn('Search for what it names', { href: href('search', VCA.vis.title(c.text, 60)), kind: 'ghost', icon: 'search' })
        }));
    }
    return openly(sc, function () {
      var named = {}, where = [];
      vis().split(list, { scope: sc }).shown.forEach(function (e) { named[e.key] = true; });
      list.forEach(function (e) {
        if (!named[e.key] || e.type === 'region') return;
        var r = regionOf(e);
        if (r && !named[r] && where.indexOf(r) < 0) where.push(r);
      });
      if (!where.length) return '';
      var wc = chipsVeiled(where, sc);
      if (!wc.shown.length && !wc.held.total) return '';
      return section(u.sectionHead('Where', { kicker: 'The places it names are in', level: 3 }) + wc.html + u.veil(heldBits(wc.held), sc));
    });
  }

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
    // The sentence is what the reader came for: the kind is a small heading over it.
    var head = u.pageHead(label('claim_kind', c.kind) || 'Note', { kicker: 'Note' + (domain ? ' · ' + domain.label : ''), crumbs: crumbs, quiet: true });

    var extra = '';
    // claimFull already folds in the dispute of a disputed claim; a claim
    // that holds one side of a dispute without being disputed gets it here.
    if (c.dispute && c.status !== 'disputed') {
      var d = s.dispute(c.dispute);
      if (d) extra += section(u.sectionHead('The open question', { kicker: 'Dispute' }) + u.disputeBlock(d, { highlight: c.key }));
    }
    var report = '<p class="muted">' + link(href('page', 'about/corrections', { c: c.key }), 'Something wrong? Report this note') + '</p>';
    // What follows the note on its page: its sections go in the note's
    // "On this page" row with the note's own (contract P3).
    var after = inContext(c, scope) + claimAbout(c, scope) + extra;
    var full = v.peeked && vis().reveal ? vis().reveal(function () { return u.claimFull(c, { jump: after || true }); }) : u.claimFull(c, { jump: after || true });
    return { title: VCA.vis.title(c.text, 70), html: page(head + full + after + report) };
  }

  // The note among the others on the entry it is about (its first entry):
  // a link that lands on it there (?note=), even past the first 20. Only
  // when that entry is open at the reader's place and holds other notes.
  function inContext(c, scope) {
    var e = ent((c.entities || [])[0]);
    if (!e || e.isStub || (e.claims || []).length < 2) return '';
    if (!vis().entity(e, { scope: scope }).open) return '';
    return '<p class="muted">' + link(href('entity', e.key, { note: c.key }), esc('See it among the ' + fmt(e.claims.length) + ' notes on ' + vis().name(e, { scope: scope }))) + '</p>';
  }

  /* ================================================================
     #/topic/:domain — one research domain
     ================================================================ */

  var TOPIC_NOTES = 20;
  function topicPage(params, query) {
    var u = ui(), s = store();
    query = query || {};
    var d = domainInfo(params.domain);
    if (!d) return notFound('No such subject', 'The Almanac has no subject by that name.');

    var all = s.claims({ domain: d.code });
    var chapter = int(query.chapter, 0);
    // The chapters past the reader's reach are one choice, "Later" (C1), in
    // the chips and in the address: a number past the reach is read as it.
    var laterNs = [1, 2, 3, 4, 5].filter(function (n) { return !vis().chapterShown(n); });
    var inChapter = function (c, n) { return (c.chapterFrom || 1) <= n && (c.chapterTo || c.chapterFrom || 5) >= n; };
    var isLater = function (c) { return laterNs.some(function (n) { return inChapter(c, n); }); };
    var later = laterNs.length > 0 && (query.chapter === 'later' || laterNs.indexOf(chapter) >= 0);
    var filtered = s.claims({
      domain: d.code, kind: query.kind || null, status: query.status || null,
      audience: query.audience || null, chapter: later ? null : chapter || null
    });
    if (later) filtered = filtered.filter(isLater);
    if (query.sort === 'recent') {
      filtered = filtered.slice().sort(function (a, b) { return cmp(b.lastChecked || '', a.lastChecked || '') || (b.impact - a.impact); });
    }

    var byStatus = countBy(all, function (c) { return c.status; });
    var byKind = countBy(all, function (c) { return c.kind; });
    var byAud = {};
    all.forEach(function (c) { c.audiences.forEach(function (a) { byAud[a] = (byAud[a] || 0) + 1; }); });
    var chOpts = [1, 2, 3, 4, 5].filter(function (n) { return laterNs.indexOf(n) < 0; }).map(function (n) {
      return { value: String(n), label: 'Ch ' + n, count: all.filter(function (c) { return inChapter(c, n); }).length };
    });
    if (laterNs.length) chOpts.push({ value: 'later', label: 'Later', count: all.filter(isLater).length });
    var groups = [
      { group: 'status', label: 'Status', options: s.lookup('claim_status').filter(function (r) { return byStatus[r.code]; }).map(function (r) { return { value: r.code, label: r.label, count: byStatus[r.code], status: r.code }; }) },
      { group: 'kind', label: 'Kind', options: s.lookup('claim_kind').filter(function (r) { return byKind[r.code]; }).map(function (r) { return { value: r.code, label: r.label, count: byKind[r.code] }; }) },
      { group: 'chapter', label: 'Chapter', options: chOpts },
      { group: 'audience', label: 'For', options: s.lookup('audience').filter(function (r) { return byAud[r.code]; }).map(function (r) { return { value: r.code, label: r.label, count: byAud[r.code] }; }) }
    ].filter(function (g) { return g.options.length > 1; });
    var active = { status: query.status, kind: query.kind, chapter: later ? 'later' : chapter ? String(chapter) : null, audience: query.audience };

    var sortTabs = u.tabs([
      { key: 'strength', label: 'Strongest first', href: href('topic', d.code, withQ(query, { sort: null, n: null })), land: 'here' },
      { key: 'recent', label: 'Recently checked', href: href('topic', d.code, withQ(query, { sort: 'recent', n: null })), land: 'here' }
    ], query.sort === 'recent' ? 'recent' : 'strength');

    var held = vis().split(filtered).held;
    var isFiltered = filtered.length !== all.length;
    var line = (isFiltered ? (filtered.length ? plural(filtered.length, 'note') : 'None') + ' match, of ' + fmt(all.length) : plural(all.length, 'note')) +
      (held.total ? ' · ' + heldPhrase(held) : '');

    // Contract L5: the first 20 notes, then 40 more a press (?n=). Forty full
    // cards were 30 to 57 screens on a phone before the control for more.
    var list = claimsPaged(filtered, 'topic:' + d.code, int(query.n, TOPIC_NOTES), 40, {
      empty: isFiltered ? 'No notes match these filters.' : 'No notes documented yet.', card: { showEntities: true, disputeSummary: true }
    });

    // Entries filed under this subject, as counts by type: a fold above the
    // notes, beside their filters, so it is not under the whole list of them.
    var ents = s.entities().filter(function (e) { return e.domain === d.code && !e.isStub; });
    var entCounts = countBy(ents, function (e) { return e.type; });
    var entTypes = byLookup('entity_type', Object.keys(entCounts));
    var entHtml = entTypes.length
      ? u.fold('Entries on this subject', '<nav class="cluster" aria-label="Entries on this subject">' + entTypes.map(function (t) {
          return u.btn(typeInfo(t).title + ' · ' + fmt(entCounts[t]), { href: listHref(t, { subject: d.code }), kind: 'ghost' });
        }).join('') + '</nav>', { count: ents.length })
      : '';

    var html = u.pageHead(d.label, { kicker: 'Subject', lede: d.about, crumbs: [browseCrumb()] }) +
      muted(line) + (groups.length ? u.fold('Filter these notes', u.facets(groups, active), {
        open: !!(query.status || query.kind || query.chapter || query.audience)
      }) : '') + entHtml + sortTabs +
      section(list);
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

  var GLOSSARY_TYPES = ['term', 'system', 'app', 'stat'];

  function glossary(params, query) {
    var u = ui(), s = store();
    var find = findOf(query);
    // The game's words, its systems, its phone apps and its stats: the plain
    // mechanics a reader meets first, whatever their spoiler setting.
    var terms = GLOSSARY_TYPES.reduce(function (acc, t) { return acc.concat(s.entities(t)); }, [])
      .filter(function (e) { return !e.isStub; })
      .sort(function (a, b) { return cmp(lc(a.name), lc(b.name)); });
    var scope = 'glossary';
    var split = vis().split(terms, { scope: scope });
    var letters = {}, order = [];
    // The find box narrows the words the reader may already see; the veil
    // below still counts everything held, whatever is typed.
    var words = find ? split.shown.filter(matcher(find)) : split.shown;
    words.forEach(function (e) {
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
    if (find && !words.length) termHtml = noMatch(find);
    else if (!termHtml && !split.held.total) termHtml = u.empty('gap', 'No game terms documented yet.');
    var findBox = split.shown.length > 15 && typeof u.field === 'function'
      ? '<div role="search">' + u.typed(function () { return u.field({ type: 'search', name: 'find', label: 'Find a word', value: find, placeholder: 'A word, an app, a stat', input: 'find-text' }); }) + '</div>' +
        (find && words.length ? '<p class="muted" role="status">' + u.typed(find, plural(words.length, 'word') + (words.length === 1 ? ' matches' : ' match') + ' “\u0001”') + '</p>' : '')
      : '';

    var html = u.pageHead('Glossary', {
      kicker: 'Words and marks', crumbs: [browseCrumb()],
      lede: 'Words the game and its players use, its systems, apps and stats, then the marks this Almanac uses for status, sources, spoilers and freshness.'
    }) + jumps +
      '<p class="muted">' + esc('Terms, game systems, phone apps and stats, ' + fmt(terms.length) + ' in all. Each links to its entry.') + ' ' +
        GLOSSARY_TYPES.map(function (t) { return link(href('type', t), esc(typeInfo(t).title)); }).join(' · ') + '</p>' +
      section(u.sectionHead('Words and systems', { kicker: 'A to Z', count: terms.length || null }) + findBox + termHtml + u.veil(split.held, scope)) +
      section(u.sectionHead('The Almanac’s marks', { kicker: 'Legend', id: 'gl-marks' }) + legend());
    return { title: 'Glossary', html: page(html) };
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

  // The region drop-down on a type list: the choice goes into the address.
  act('ref-region', function (el) {
    replaceQuery({ region: el.value || null, n: null });
  });

  // "Show as" on a type list: the choice goes into the address.
  act('ref-view', function (el) {
    replaceQuery({ view: el.value || null });
  });

  // "Sort by" on a type list: the choice goes into the address, and the
  // list starts again from its first page.
  act('ref-sort', function (el) {
    replaceQuery({ sort: el.value || null, n: null });
  });

  act('ref-jump', function (el, ev, d) {
    var t = d.target ? document.getElementById(d.target) : null;
    if (!t) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    t.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  });

  // "On this page": scroll to the nth section heading of the page.
  act('ref-jump-n', function (el, ev, d) {
    // The page's headings, in print order: the row may sit inside a part of it.
    var root = el.closest('.page') || (el.closest('.jump') || el).parentNode;
    var heads = root ? root.querySelectorAll('h2.shead-title') : [];
    var t = heads[Number(d.n)];
    if (!t) return;
    var to = t.closest('.shead') || t;
    // A long way is a jump, not a three-second glide.
    var far = Math.abs(to.getBoundingClientRect().top) > 2 * window.innerHeight;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    to.scrollIntoView({ block: 'start', behavior: reduce || far ? 'auto' : 'smooth' });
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
      var v = findOf({ find: el.value });
      if (VCA.noteQuery) VCA.noteQuery({ find: v || null, n: null });
      region.innerHTML = typeBody(type, withQ(cur.query, { find: v || null, n: null }), v);
    }, 150);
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
})();
