/* Vice City Almanac · store.js
 *
 * Reads the generated database export (window.VCA_KB, written by
 * tools/build.py into js/kb.js) and exposes it as plain objects that
 * reference each other by natural key. See blueprint/03-frontend-contract.md.
 *
 * Integer ids exist only inside this file. Nothing outside it should ever
 * see one: they are reassigned on every build.
 */
(function () {
  'use strict';

  var VCA = (window.VCA = window.VCA || {});
  var KB = window.VCA_KB || { tables: {} };
  var TABLES = KB.tables || {};

  /* ---------- raw table access ---------- */

  var rowCache = {};

  function rows(name) {
    if (rowCache[name]) return rowCache[name];
    var t = TABLES[name];
    if (!t || !t.cols || !t.rows) return (rowCache[name] = []);
    var cols = t.cols, n = cols.length, src = t.rows, out = new Array(src.length);
    for (var i = 0; i < src.length; i++) {
      var r = src[i], o = {};
      for (var j = 0; j < n; j++) o[cols[j]] = r[j];
      out[i] = o;
    }
    return (rowCache[name] = out);
  }

  function camel(s) {
    return s.replace(/_([a-z0-9])/g, function (_, c) { return c.toUpperCase(); });
  }

  function byOrdinal(a, b) { return (a.ordinal || 0) - (b.ordinal || 0); }

  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  function push(map, key, value) {
    var list = map.get(key);
    if (!list) map.set(key, (list = []));
    list.push(value);
  }

  /* ---------- lookup tables ---------- */

  var lookupCache = {};

  function lookup(table) {
    if (lookupCache[table]) return lookupCache[table];
    var list = rows(table).slice().sort(function (a, b) {
      return (a.sort_order || 0) - (b.sort_order || 0);
    });
    var map = new Map();
    list.forEach(function (r) { map.set(String(r.code), r); });
    list.byCode = map;
    return (lookupCache[table] = list);
  }

  function label(table, code) {
    if (code === null || code === undefined) return '';
    var row = lookup(table).byCode.get(String(code));
    if (row && row.label) return row.label;
    var s = String(code).replace(/[-_]/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  var STATUS_ORDER = { confirmed: 1, reported: 2, disputed: 3, anecdotal: 4, patched: 5, debunked: 6, lead: 7 };
  // refused (D-054) outranks read: a page reached against the site's refusal
  // shows as not read, whatever an earlier retrieval recorded.
  var ACCESS_RANK = { refused: 4, read: 3, snippet: 2, relay: 1 };

  /* ---------- claims: first pass (identity only) ---------- */

  var claimById = new Map(), claimByKey = new Map(), claimList = [];

  rows('claim').forEach(function (r) {
    var c = {
      key: r.key, domain: r.domain, text: r.text, detail: r.detail || null,
      kind: r.kind, status: r.status, spoiler: r.spoiler || 0,
      chapterFrom: r.chapter_from, chapterTo: r.chapter_to,
      platform: r.platform || null, impact: r.impact || 1,
      firstSeen: r.first_seen_on || null, lastChecked: null, version: null,
      action: r.action || null,
      actionSpoiler: r.action === null || r.action === undefined ? null : (r.action_spoiler || 0),
      // Schema 11: when the note applies to the closing mission it acts at;
      // unmarked with an action reads 'before', unmarked without one is null.
      window: r.mission_window || (r.action ? 'before' : null),
      spoilsUntilChapter: r.spoils_until_chapter, spoilsUntilMission: null,
      dispute: null, originRun: null,
      tags: [], asks: [], audiences: [], entities: [], sources: [], checks: [],
      patchEffects: [], related: [],
      bestTier: null, supportCount: 0, contradictCount: 0, community: false, heat: 0
    };
    c._row = r;
    claimById.set(r.claim_id, c);
    claimByKey.set(c.key, c);
    claimList.push(c);
  });

  function claimKeyOf(id) {
    var c = id === null || id === undefined ? null : claimById.get(id);
    return c ? c.key : null;
  }

  /* ---------- entities ---------- */

  var entById = new Map(), entByKey = new Map(), entList = [];

  rows('entity').forEach(function (r) {
    var i = r.key.indexOf(':');
    var e = {
      key: r.key, type: r.entity_type, slug: i < 0 ? r.key : r.key.slice(i + 1),
      name: r.name, summary: r.summary || null, spoiler: r.spoiler || 0,
      chapter: r.chapter_number, domain: r.domain || null, isStub: !!r.is_stub,
      aliases: [], sub: {}, facts: [], levels: [], missable: null,
      // "Cannot be missed" (schema 8): the claim key that says so, or null.
      notMissable: r.not_missable_claim_id ? claimKeyOf(r.not_missable_claim_id) : null,
      out: [], in: [], claims: [], sources: [], images: []
    };
    entById.set(r.entity_id, e);
    entByKey.set(e.key, e);
    entList.push(e);
  });

  function entKeyOf(id) {
    var e = id === null || id === undefined ? null : entById.get(id);
    return e ? e.key : null;
  }

  // Subtype rows: every column becomes a camelCase field on entity.sub.
  // *_id columns point at other entities and become keys; is_* become booleans.
  lookup('entity_type').forEach(function (t) {
    if (!t.subtype_table) return;
    rows(t.subtype_table).forEach(function (r) {
      var e = entById.get(r.entity_id);
      if (!e) return;
      Object.keys(r).forEach(function (col) {
        if (col === 'entity_id' || col === 'entity_type') return;
        var v = r[col];
        if (/_id$/.test(col)) {
          e.sub[camel(col.replace(/_id$/, ''))] = entKeyOf(v);
        } else if (/^is_/.test(col)) {
          e.sub[camel(col)] = v === null || v === undefined ? null : !!v;
        } else {
          e.sub[camel(col)] = v;
        }
      });
    });
  });

  // Child tables that hang lists off a subtype.
  function childList(table, fk, field, map) {
    var sorted = rows(table).slice().sort(byOrdinal);
    sorted.forEach(function (r) {
      var e = entById.get(r[fk]);
      if (!e) return;
      (e.sub[field] = e.sub[field] || []).push(map(r));
    });
  }
  childList('location_service', 'location_id', 'services', function (r) { return r.service; });
  // What a robbery site holds. Each row rests on a claim: a view shows a
  // row only when the visibility rule (js/profile.js) shows that claim.
  childList('location_valuable', 'location_id', 'valuables', function (r) {
    var item = r.item_entity_id ? entById.get(r.item_entity_id) : null;
    return {
      ordinal: r.ordinal, item: item ? item.key : null, label: r.label || null, where: r.where_text || null,
      opensBy: r.opens_by || null, code: r.code || null, codeVaries: !!r.code_varies, codeClue: r.code_clue || null,
      valueLow: r.value_low == null ? null : r.value_low, valueHigh: r.value_high == null ? null : r.value_high,
      // What the figure is a figure of (container, item), and the note that states it when that is not the row's own.
      valueBasis: r.value_basis || null, valueClaim: r.value_claim_id ? claimKeyOf(r.value_claim_id) : null,
      // A row with no figure: what the figure in valueClaim's note is (site-estimate, other-row, combined).
      valueNoteKind: r.value_note_kind || null,
      isKey: !!r.is_key, claim: claimKeyOf(r.claim_id)
    };
  });
  childList('app_function', 'app_id', 'functions', function (r) { return r.description; });
  childList('activity_reward', 'activity_id', 'rewards', function (r) { return r.reward; });
  childList('setting_option', 'setting_id', 'options', function (r) { return r.value; });
  childList('patch_highlight', 'patch_id', 'highlights', function (r) { return r.text; });
  childList('setting_recommendation', 'setting_id', 'recommendations', function (r) {
    return { audience: r.audience, value: r.value, why: r.why || null, claim: claimKeyOf(r.claim_id) };
  });
  childList('control_binding', 'control_id', 'bindings', function (r) {
    return { platform: r.platform || null, input: r.input, note: r.note || null };
  });
  childList('cheat_input', 'cheat_id', 'inputs', function (r) {
    return { platform: r.platform || null, input: r.input };
  });

  rows('entity_level').slice().sort(byOrdinal).forEach(function (r) {
    var e = entById.get(r.entity_id);
    if (!e) return;
    e.levels.push({
      ordinal: r.ordinal, name: r.name || null,
      threshold: r.threshold_text !== null && r.threshold_text !== undefined ? r.threshold_text : r.threshold_value,
      effect: r.effect || null
    });
  });

  rows('entity_alias').forEach(function (r) {
    var e = entById.get(r.entity_id);
    if (e) e.aliases.push(r.alias);
  });

  var factAttr = new Map();
  rows('fact_attribute').forEach(function (r) { factAttr.set(r.code, r); });
  rows('entity_fact').forEach(function (r) {
    var e = entById.get(r.entity_id);
    if (!e) return;
    var a = factAttr.get(r.attribute) || {};
    e.facts.push({
      attribute: r.attribute, label: a.label || label('fact_attribute', r.attribute),
      value: r.value_text !== null && r.value_text !== undefined ? r.value_text : r.value_number,
      unit: a.unit || null, claim: claimKeyOf(r.claim_id), order: a.sort_order || 0
    });
  });
  entList.forEach(function (e) {
    e.facts.sort(function (a, b) { return a.order - b.order || cmp(a.label, b.label); });
  });

  var relLabel = lookup('relation_type').byCode;
  rows('entity_relation').forEach(function (r) {
    var from = entById.get(r.from_entity_id), to = entById.get(r.to_entity_id);
    if (!from || !to) return;
    var rt = relLabel.get(r.relation_type) || {};
    var claim = claimKeyOf(r.claim_id);
    from.out.push({ relation: r.relation_type, label: rt.label || r.relation_type, to: to.key, claim: claim, note: r.note || null });
    to.in.push({ relation: r.relation_type, label: rt.inverse_label || rt.label || r.relation_type, from: from.key, claim: claim, note: r.note || null });
  });

  function storyOrder(e) {
    return e && e.type === 'mission' && typeof e.sub.storyOrder === 'number' ? e.sub.storyOrder : null;
  }

  // The earliest thing that closes an entity: a mission (closes when the
  // mission starts) or a chapter (closes when the chapter ends).
  function cutoffOf(e) {
    var best = null;
    e.out.forEach(function (rel) {
      if (rel.relation !== 'cutoff-before') return;
      var t = entByKey.get(rel.to);
      if (!t) return;
      var mission = null, chapter = null;
      if (t.type === 'mission') {
        mission = t; chapter = t.chapter;
      } else if (t.type === 'chapter') {
        chapter = t.sub.number || t.chapter;
        mission = t.sub.endsWithMission ? entByKey.get(t.sub.endsWithMission) : null;
      }
      var order = storyOrder(mission);
      var rank = order !== null ? order : (chapter || 99) * 1000 + 999;
      if (!best || rank < best.rank) {
        best = { rank: rank, mission: mission ? mission.key : null, chapter: chapter || null, endOfChapter: t.type === 'chapter' };
      }
    });
    return best;
  }

  rows('missable').forEach(function (r) {
    var e = entById.get(r.entity_id);
    if (!e) return;
    var cut = cutoffOf(e);
    e.missable = {
      recovery: r.recovery || 'unknown', recoverHow: r.recover_how || null,
      stakes: r.stakes || 'unknown', replaceableBy: r.replaceable_by || null,
      cutoff: cut ? cut.mission : null,
      cutoffChapter: cut ? cut.chapter : null,
      endOfChapter: cut ? cut.endOfChapter : false,
      // 'during' (schema 9): had only inside the cutoff mission, gone once it
      // is over; 'before': done before the mission starts. An older export has
      // no column: everything reads 'before', as it did.
      // 'risk' (schema 10): not had inside it, but can be lost inside it.
      window: (r.cutoff_window === 'during' || r.cutoff_window === 'risk') && cut && cut.mission ? r.cutoff_window : 'before',
      claim: claimKeyOf(r.claim_id), note: r.note || null
    };
  });

  /* ---------- sources ---------- */

  var srcById = new Map(), srcByKey = new Map(), srcList = [];
  var publisherById = new Map(), communityById = new Map();
  rows('publisher').forEach(function (r) { publisherById.set(r.publisher_id, r); });
  rows('community').forEach(function (r) { communityById.set(r.community_id, r); });

  rows('source').forEach(function (r) {
    var p = publisherById.get(r.publisher_id), cm = communityById.get(r.community_id);
    var s = {
      key: r.key || 'source-' + r.source_id, url: r.url, title: r.title || r.url,
      publisher: p ? p.name : null, publisherKey: p ? p.key : null,
      kind: r.kind, tier: r.tier, author: r.author || null,
      published: r.published_on || null,
      community: cm ? { platform: cm.platform, name: cm.name } : null,
      access: null, retrieved: null, score: null, comments: null, views: null,
      copyOf: null, note: r.note || null, claims: [],
      // D-060: the headline's own grade; read only by the rule in profile.js
      titleSpoiler: r.title_spoiler || 0, titleChapter: r.title_chapter || null,
      addressSpoiler: r.address_spoiler || 0, addressChapter: r.address_chapter || null
    };
    s._copy = r.copy_of_source_id;
    srcById.set(r.source_id, s);
    srcByKey.set(s.key, s);
    srcList.push(s);
  });
  srcList.forEach(function (s) {
    var o = s._copy === null || s._copy === undefined ? null : srcById.get(s._copy);
    s.copyOf = o ? o.key : null;
    delete s._copy;
  });

  rows('source_retrieval').forEach(function (r) {
    var s = srcById.get(r.source_id);
    if (!s) return;
    if (!s.access || (ACCESS_RANK[r.access] || 0) > (ACCESS_RANK[s.access] || 0)) s.access = r.access;
    if (!s.retrieved || r.retrieved_on > s.retrieved) s.retrieved = r.retrieved_on;
  });

  var metricSeen = new Map();
  rows('source_metric').forEach(function (r) {
    var s = srcById.get(r.source_id);
    if (!s) return;
    var prev = metricSeen.get(r.source_id);
    if (prev && prev >= r.observed_on) return;
    metricSeen.set(r.source_id, r.observed_on);
    s.score = r.score; s.comments = r.comment_count; s.views = r.view_count;
  });

  rows('entity_source').forEach(function (r) {
    var e = entById.get(r.entity_id), s = srcById.get(r.source_id);
    if (e && s) e.sources.push(s.key);
  });

  /* ---------- research runs and game versions ---------- */

  var runById = new Map(), runByKey = new Map(), runList = [];
  rows('research_run').forEach(function (r) {
    var run = {
      key: r.key, kind: r.kind, startedOn: r.started_on, endedOn: r.ended_on,
      model: r.model || null, note: r.note || null, domains: [],
      stats: { added: 0, checked: 0, changed: 0 }, changes: []
    };
    runById.set(r.run_id, run);
    runByKey.set(run.key, run);
    runList.push(run);
  });
  rows('run_domain').forEach(function (r) {
    var run = runById.get(r.run_id);
    if (run) run.domains.push(r.domain);
  });
  runList.sort(function (a, b) { return cmp(b.endedOn, a.endedOn) || cmp(b.key, a.key); });

  var versionById = new Map();
  rows('game_version').forEach(function (r) { versionById.set(r.version_id, r); });

  /* ---------- disputes ---------- */

  var disputeById = new Map(), disputeByKey = new Map(), disputeList = [];
  rows('dispute').forEach(function (r) {
    var d = {
      key: r.key, question: r.question || null, settleBy: r.settle_by || null,
      openedOn: r.opened_on || null, resolvedOn: r.resolved_on || null,
      resolution: r.resolution || null, claims: []
    };
    disputeById.set(r.dispute_id, d);
    disputeByKey.set(d.key, d);
    disputeList.push(d);
  });

  /* ---------- claims: second pass (everything else) ---------- */

  claimList.forEach(function (c) {
    var r = c._row;
    var v = versionById.get(r.observed_version_id);
    c.version = v ? (v.label || v.key) : null;
    c.spoilsUntilMission = entKeyOf(r.spoils_until_mission_id);
    var d = disputeById.get(r.dispute_id);
    if (d) { c.dispute = d.key; d.claims.push(c.key); }
    var run = runById.get(r.origin_run_id);
    if (run) { c.originRun = run.key; run.stats.added++; }
    delete c._row;
  });

  rows('claim_source').forEach(function (r) {
    var c = claimById.get(r.claim_id), s = srcById.get(r.source_id);
    if (!c || !s) return;
    c.sources.push({ source: s.key, stance: r.stance, access: r.access || s.access || null, basis: r.basis || null, note: r.note || null });
    s.claims.push({ claim: c.key, stance: r.stance });
    if (r.stance === 'supports') {
      c.supportCount++;
      if (c.bestTier === null || s.tier < c.bestTier) c.bestTier = s.tier;
    } else if (r.stance === 'contradicts') {
      c.contradictCount++;
    }
    if (s.score && s.score > c.heat) c.heat = s.score;
  });

  var STANCE_ORDER = { supports: 0, contradicts: 1, mentions: 2 };
  claimList.forEach(function (c) {
    // The community layer is what rests on first-hand community sources
    // (tier 3) and nothing stronger. Tier 4 and 5 pages are not "the community".
    c.community = c.bestTier === 3;
    c.sources.sort(function (a, b) {
      var sa = srcByKey.get(a.source), sb = srcByKey.get(b.source);
      return (STANCE_ORDER[a.stance] - STANCE_ORDER[b.stance]) || (sa.tier - sb.tier) ||
        cmp(sb.published || '', sa.published || '');
    });
  });

  rows('claim_entity').slice().sort(byOrdinal).forEach(function (r) {
    var c = claimById.get(r.claim_id), e = entById.get(r.entity_id);
    if (!c || !e) return;
    c.entities.push(e.key);
    e.claims.push(c.key);
  });

  var tagById = new Map(), tagByKey = new Map();
  rows('tag').forEach(function (r) {
    var t = { key: r.key, label: r.label || r.key, count: 0 };
    tagById.set(r.tag_id, t);
    tagByKey.set(t.key, t);
  });
  rows('claim_tag').forEach(function (r) {
    var c = claimById.get(r.claim_id), t = tagById.get(r.tag_id);
    if (c && t) { c.tags.push(t.key); t.count++; }
  });
  // Reader phrasings: a search field, never printed (overseer, round six).
  rows('claim_ask').forEach(function (r) {
    var c = claimById.get(r.claim_id);
    if (c) c.asks.push(r.text);
  });

  rows('claim_audience').forEach(function (r) {
    var c = claimById.get(r.claim_id);
    if (c) c.audiences.push(r.audience);
  });

  rows('claim_check').slice().sort(function (a, b) {
    return cmp(a.checked_on, b.checked_on) || (a.run_id - b.run_id);
  }).forEach(function (r) {
    var c = claimById.get(r.claim_id), run = runById.get(r.run_id);
    if (!c) return;
    var prev = c.checks.length ? c.checks[c.checks.length - 1] : null;
    var check = { run: run ? run.key : null, on: r.checked_on, outcome: r.outcome, status: r.status, note: r.note || null };
    c.checks.push(check);
    if (!c.lastChecked || r.checked_on > c.lastChecked) c.lastChecked = r.checked_on;
    if (run) {
      run.stats.checked++;
      if (r.outcome !== 'initial' && r.outcome !== 'held') {
        run.stats.changed++;
        run.changes.push({ claim: c.key, from: prev ? prev.status : null, to: r.status, outcome: r.outcome, note: r.note || null });
      }
    }
  });

  rows('claim_patch_effect').forEach(function (r) {
    var c = claimById.get(r.claim_id), p = entById.get(r.patch_id);
    if (c && p) c.patchEffects.push({ patch: p.key, effect: r.effect, note: r.note || null });
  });

  rows('claim_relation').forEach(function (r) {
    var a = claimById.get(r.from_claim_id), b = claimById.get(r.to_claim_id);
    if (!a || !b) return;
    a.related.push({ type: r.relation_type, claim: b.key, dir: 'out' });
    b.related.push({ type: r.relation_type, claim: a.key, dir: 'in' });
  });

  function claimStrength(a, b) {
    return (STATUS_ORDER[a.status] || 9) - (STATUS_ORDER[b.status] || 9) ||
      (b.impact - a.impact) || cmp(a.key, b.key);
  }

  entList.forEach(function (e) {
    e.claims = e.claims
      .map(function (k) { return claimByKey.get(k); })
      .sort(claimStrength)
      .map(function (c) { return c.key; });
  });

  /* ---------- redirects ---------- */

  var claimRedirect = new Map(), entRedirect = new Map();
  rows('claim_redirect').forEach(function (r) {
    var c = claimById.get(r.claim_id);
    if (c) claimRedirect.set(r.old_key, c);
  });
  // A renamed dispute keeps its old address (round sixteen).
  var disputeRedirect = new Map();
  rows('dispute_redirect').forEach(function (r) {
    var d = disputeById.get(r.dispute_id);
    if (d) disputeRedirect.set(r.old_key, d);
  });
  rows('entity_redirect').forEach(function (r) {
    var e = entById.get(r.entity_id);
    if (e) entRedirect.set(r.old_key, e);
  });

  /* ---------- pictures (D-078) ---------- */

  // An entry's pictures, in order. Each carries its own grade and chapter:
  // only vis.image (js/profile.js) decides whether one is drawn.
  var imageList = [];
  rows('entity_image').forEach(function (r) {
    var e = entById.get(r.entity_id);
    if (!e) return;
    var im = {
      key: r.key, entity: e.key, ordinal: r.ordinal, file: 'assets/img/' + r.file,
      width: r.width, height: r.height, alt: r.alt, credit: r.credit, sourcePage: r.source_page,
      spoiler: r.spoiler || 0, chapter: r.chapter_number || null
    };
    e.images.push(im);
    imageList.push(im);
  });
  entList.forEach(function (e) { if (e.images.length > 1) e.images.sort(function (a, b) { return a.ordinal - b.ordinal; }); });

  /* ---------- guides and checklists ---------- */

  var checklistById = new Map(), checklistByKey = new Map(), checklistList = [];
  rows('checklist').forEach(function (r) {
    var cl = {
      key: r.key, title: r.title, summary: r.summary || null, spoiler: r.spoiler || 0,
      chapterFrom: r.chapter_from, chapterTo: r.chapter_to, state: r.state || 'published',
      updatedOn: r.updated_on || null, countedBy: r.counted_by || null, audiences: [], items: []
    };
    checklistById.set(r.checklist_id, cl);
    checklistByKey.set(cl.key, cl);
    checklistList.push(cl);
  });

  rows('checklist_audience').forEach(function (r) {
    var cl = checklistById.get(r.checklist_id);
    if (cl) cl.audiences.push(r.audience);
  });

  var itemByKey = new Map();
  rows('checklist_item').slice().sort(byOrdinal).forEach(function (r) {
    var cl = checklistById.get(r.checklist_id);
    if (!cl) return;
    var e = entById.get(r.entity_id) || null, c = claimById.get(r.claim_id) || null;
    var cutoff = entKeyOf(r.cutoff_mission_id) || (e && e.missable ? e.missable.cutoff : null);
    var missable = r.is_missable === null || r.is_missable === undefined ? !!(e && e.missable) : !!r.is_missable;
    var item = {
      key: cl.key + '/' + r.key, checklist: cl.key,
      label: r.label || (e ? e.name : null) || (c ? c.text : r.key),
      entity: e ? e.key : null, claim: c ? c.key : null,
      cutoff: cutoff, isMissable: missable,
      // A row is 'during' (or 'risk') when its entity is and both name the same cutoff.
      window: e && e.missable && e.missable.window !== 'before' && e.missable.cutoff === cutoff ? e.missable.window : 'before',
      chapter: r.chapter_number || (e ? e.chapter : null) || (c ? c.chapterFrom : null) || null,
      spoiler: Math.max(r.spoiler || 0, e ? e.spoiler : 0, c ? c.spoiler : 0),
      labelIsOwn: !!r.label,
      tickKey: e ? e.key : cl.key + '/' + r.key,
      platform: r.platform || (c ? c.platform : null) || null,
      note: r.note || null,
      group: r.group_label || null
    };
    cl.items.push(item);
    itemByKey.set(item.key, item);
  });

  var guideById = new Map(), guideByKey = new Map(), guideList = [];
  rows('guide').forEach(function (r) {
    var g = {
      key: r.key, title: r.title, summary: r.summary || null, spoiler: r.spoiler || 0,
      chapterFrom: r.chapter_from, chapterTo: r.chapter_to, state: r.state || 'published',
      updatedOn: r.updated_on || null, audiences: [], sections: []
    };
    guideById.set(r.guide_id, g);
    guideByKey.set(g.key, g);
    guideList.push(g);
  });
  rows('guide_audience').forEach(function (r) {
    var g = guideById.get(r.guide_id);
    if (g) g.audiences.push(r.audience);
  });
  var sectionById = new Map();
  rows('guide_section').slice().sort(byOrdinal).forEach(function (r) {
    var g = guideById.get(r.guide_id);
    if (!g) return;
    var s = { key: r.key, heading: r.heading || null, blocks: [] };
    sectionById.set(r.section_id, s);
    g.sections.push(s);
  });
  rows('guide_block').slice().sort(byOrdinal).forEach(function (r) {
    var s = sectionById.get(r.section_id);
    if (!s) return;
    var cl = checklistById.get(r.checklist_id);
    s.blocks.push({
      kind: r.block_kind, prose: r.prose || null, claim: claimKeyOf(r.claim_id),
      entity: entKeyOf(r.entity_id), checklist: cl ? cl.key : null
    });
  });

  /* ---------- story structure ---------- */

  var chapterList = entList.filter(function (e) { return e.type === 'chapter'; })
    .sort(function (a, b) { return (a.sub.number || a.chapter || 0) - (b.sub.number || b.chapter || 0); });

  var mainMissions = entList.filter(function (e) {
    return e.type === 'mission' && storyOrder(e) !== null && (!e.sub.kind || e.sub.kind === 'main' || e.sub.kind === 'intro');
  }).sort(function (a, b) { return a.sub.storyOrder - b.sub.storyOrder; });

  var cutoffList = mainMissions.filter(function (e) { return !!e.sub.isPointOfNoReturn; });

  var patchList = entList.filter(function (e) { return e.type === 'patch'; })
    .sort(function (a, b) { return cmp(b.sub.releasedOn || '', a.sub.releasedOn || '') || cmp(b.key, a.key); });

  /* ---------- sorted views ---------- */

  function entitySort(a, b) {
    if (a.type === 'mission' && b.type === 'mission') {
      var oa = storyOrder(a), ob = storyOrder(b);
      if (oa !== null && ob !== null) return oa - ob;
      if (oa !== null) return -1;
      if (ob !== null) return 1;
      return (a.chapter || 99) - (b.chapter || 99) || cmp(a.name, b.name);
    }
    if (a.type === 'chapter' && b.type === 'chapter') return (a.sub.number || 0) - (b.sub.number || 0);
    if (a.type === 'patch' && b.type === 'patch') return cmp(b.sub.releasedOn || '', a.sub.releasedOn || '');
    return cmp(a.name.toLowerCase(), b.name.toLowerCase());
  }

  var entsByType = new Map();
  entList.forEach(function (e) { push(entsByType, e.type, e); });
  entsByType.forEach(function (list) { list.sort(entitySort); });
  entList.sort(entitySort);
  claimList.sort(claimStrength);
  srcList.sort(function (a, b) { return (a.tier - b.tier) || cmp((a.publisher || a.title).toLowerCase(), (b.publisher || b.title).toLowerCase()); });
  disputeList.sort(function (a, b) { return cmp(a.resolvedOn ? 1 : 0, b.resolvedOn ? 1 : 0) || cmp(a.key, b.key); });

  /* ---------- search ---------- */

  // Readers ask in their own words ("what are all the key valuables inside
  // the Port Gellhorn bowling alley?"); the data uses its own ("Kingpin
  // Bowling", "robbery", "vehicle"). This engine closes the gap:
  //
  //  - one normaliser for data and query alike: case, accents, apostrophes,
  //    hyphens, "$5,000" and "5k", British spellings;
  //  - filler and question words are dropped; a light stemmer folds plurals
  //    and -ing/-ed; a small table of plain-word synonyms; prefixes for
  //    words cut short; edit distance for typos in longer words;
  //  - every document is indexed by what a reader would search it by: a
  //    claim by its text, detail, tags and the names, aliases and region of
  //    the entries it is linked to; an entry by its names, summary, facts,
  //    type-specific fields and the names of what it is related to;
  //  - ranking: field weight × rarity of the word, scaled by how much of the
  //    query a document covers; adjacent words and exact names count extra;
  //    status and impact break ties; a question favours a note that answers
  //    it over an entry that is merely named in it.
  //
  // Search knows nothing about spoilers. It returns every match; the page
  // passes each one through VCA.vis exactly as before, and decides what it
  // may say about the query (words not found, corrections) from the results
  // the reader can see. Nothing here prints anything.

  function setOf(list) {
    var o = Object.create(null);
    list.split(/\s+/).forEach(function (w) { if (w) o[w] = true; });
    return o;
  }

  // Filler and question words. A query made only of these keeps them.
  var STOP = setOf(
    'a an the and or of in inside into on onto at to from for with by about as is are was were be been being am ' +
    'do does did done doing i im ive id me my mine myself you your youre yours we our us it its itself this that ' +
    'these those there theres here what whats which who whos whom whose where wheres when whens why how hows ok okay ' +
    'can could should would will shall may might must have has had having get gets got getting all any some ' +
    'every each just really please tell know find show list let way then than so if but not dont doesnt didnt ' +
    'cant cannot wont isnt arent many much gtavi grand theft percent per cent also anyone someone ' +
    'thing things else there wanna gonna ones ever actually exactly go going goes ' +
    'them they theyre their theirs he him his she her hers');

  // British and American spellings, folded to one.
  var CANON = {
    armour: 'armor', armoured: 'armored', jewellery: 'jewelry', jeweller: 'jeweler', jewellers: 'jewelers',
    colour: 'color', colours: 'colors', favour: 'favor', favours: 'favors', honour: 'honor', behaviour: 'behavior',
    neighbour: 'neighbor', centre: 'center', theatre: 'theater', metre: 'meter', metres: 'meters', tyre: 'tire',
    tyres: 'tires', grey: 'gray', defence: 'defense', licence: 'license', offence: 'offense', programme: 'program',
    travelling: 'traveling', refuelling: 'refueling', cheque: 'check', aeroplane: 'airplane', organise: 'organize',
    realise: 'realize', recognise: 'recognize', recognised: 'recognized', practise: 'practice', catalogue: 'catalog'
  };

  // Rewrites on the normalised query before it is split into words:
  // abbreviations and phrases the data spells another way.
  var REWRITES = [
    [/\b(grand theft auto|gta)\s*(vi|6|six)\b/g, ' '],
    [/\bgta6\b/g, ' '],
    [/\bponr\b/g, 'point of no return'],
    [/\bch\s?([1-5])\b/g, 'chapter $1'],
    [/\b(frame rate|framerate|frames per second)\b/g, 'fps'],
    [/\bads\b/g, 'aim down sights'],
    [/\b1st person\b/g, 'first person'],
    [/\b3rd person\b/g, 'third person'],
    [/\b(one hundred|hundred) (percent|per cent)\b/g, '100 completion'],
    [/\b100\s*(percent|per cent)\b/g, '100 completion'],
    [/\bone hundred\b/g, '100'],
    [/\bso far\b/g, ' '],
    [/\b(after (the )?(story|credits|ending|main story)|post ?game|end ?game)\b/g, 'post story'],
    [/\bslow mo\b/g, 'slow motion'],
    // Real-world and run-together names for things the Almanac holds.
    [/\b(rpg|rpgs)\b/g, 'rocket launcher'],
    [/\bmiami\b/g, 'vice city'],
    [/\bammunation\b/g, 'ammu nation'],
    [/\bsoft lock(ed)?\b/g, 'softlock'],
    [/\bplat\b/g, 'platinum']
  ];

  // Phrases a reader uses for one thing the data names another way. The
  // phrase becomes one word of the query, matched by any of the words given.
  var PHRASES = [
    ['bowling alley', ['bowling']],
    ['aim assist', ['targeting', 'aim']],
    ['easter egg', ['easter', 'secret']],
    ['side mission', ['optional', 'side', 'strand']],
    ['side missions', ['optional', 'side', 'strand']],
    ['strip club', ['strip', 'cabaret']],
    ['strip clubs', ['strip', 'cabaret']],
    ['level up', ['level', 'raise', 'train']],
    ['money glitch', ['glitch', 'dupe', 'duplication']],
    ['make money', ['money', 'earn', 'income']], ['making money', ['money', 'earn', 'income']], ['earn money', ['money', 'earn', 'income']],
    ['motion sickness', ['sickness', 'bob', 'shake']],
    ['cheat code', ['cheat']],
    ['cheat codes', ['cheat']],
    ['jet ski', ['jetski', 'ski']],
    ['save file', ['save']],
    ['game over', ['wasted', 'busted']],
    ['bullet time', ['focus', 'slow']],
    ['wont start', ['blocker', 'block', 'trigger', 'start']],
    ['doesnt start', ['blocker', 'block', 'trigger', 'start']],
    ['not starting', ['blocker', 'block', 'trigger', 'start']],
    ['wont take', ['refuse', 'reject', 'accept']],
    ['doesnt take', ['refuse', 'reject', 'accept']],
    ['wont buy', ['refuse', 'reject', 'buy']],
    ['wont accept', ['refuse', 'reject', 'accept']],
    ['turn off', ['off', 'disable']],
    ['turn on', ['on', 'enable']],
    // From the walkthrough (docs/qa/reports/walkthrough.md, D1 and the tasks).
    ['cover system', ['cover']],
    ['switch characters', ['switch', 'protagonist']],
    ['switch character', ['switch', 'protagonist']],
    ['play as', ['protagonist', 'switch']],
    ['not showing up', ['blocker', 'trigger', 'appear']],
    ['not appearing', ['blocker', 'trigger', 'appear']],
    ['never came', ['blocker', 'arrive', 'call']],
    ['lost progress', ['progress', 'save', 'autosave']],
    ['trophy list', ['trophy']],
    ['achievement list', ['trophy']]
  ];

  // Plain words for what the data calls something else. Each word also
  // matches the words listed, a little less strongly than itself.
  var SYNONYMS = {
    cop: 'police officer', cops: 'police officer', police: 'cop', officer: 'police',
    car: 'vehicle', vehicle: 'car', auto: 'vehicle car', truck: 'vehicle', ride: 'vehicle car',
    bike: 'motorbike motorcycle bicycle', motorcycle: 'motorbike bike', motorbike: 'motorcycle bike',
    gun: 'weapon firearm ammunation', weapon: 'gun', firearm: 'gun weapon', rifle: 'weapon',
    shop: 'store', store: 'shop',
    heist: 'robbery rob job raid vault', rob: 'robbery robb hold stick', robbery: 'rob robb heist', robb: 'robbery rob',
    steal: 'theft stolen', stolen: 'steal theft', theft: 'steal stolen',
    money: 'cash dollar earn income', cash: 'money', dollar: 'money cash', rich: 'money',
    die: 'death wasted dead dying', death: 'die wasted dead', dead: 'die death wasted', dying: 'die wasted', killed: 'wasted death',
    arrest: 'busted arrested', arrested: 'busted arrest', busted: 'arrest arrested', jail: 'busted arrest',
    health: 'strength', hp: 'health strength', stamina: 'cardio', run: 'cardio sprint', sprint: 'cardio run',
    price: 'cost', cost: 'price', expensive: 'cost price', cheap: 'cost price',
    buy: 'purchase bought', purchase: 'buy', bought: 'buy',
    sell: 'fence sale sold', sale: 'sell', sold: 'sell',
    trophy: 'achievement', achievement: 'trophy', platinum: 'trophy',
    corrupt: 'corrupted corruption', corrupted: 'corrupt', crash: 'crashes crashing freeze', freeze: 'crash',
    quest: 'mission questline strand', questline: 'quest mission', mission: 'quest job',
    secret: 'easter hidden', hidden: 'secret',
    glitch: 'bug exploit dupe', bug: 'glitch issue broken fix', exploit: 'glitch', dupe: 'duplication duplicate glitch',
    duplicate: 'dupe duplication', duplication: 'dupe duplicate', broken: 'bug fix', fix: 'bug fixed', fixed: 'fix bug',
    patch: 'update tu', update: 'patch', tu: 'update patch',
    fps: 'frame framerate', missable: 'miss missed lost cutoff', miss: 'missable missed', missed: 'missable miss',
    teleport: 'travel', house: 'safehouse home', home: 'safehouse house', safehouse: 'house home',
    gym: 'workout', workout: 'gym exercise training', exercise: 'workout', training: 'workout train', train: 'training workout',
    clothes: 'outfit clothing wardrobe', outfit: 'clothes clothing', clothing: 'clothes outfit', wardrobe: 'clothes outfit',
    phone: 'app', app: 'phone',
    dog: 'pet animal', cat: 'pet animal', pet: 'animal', animal: 'pet',
    boat: 'kayak jetski', plane: 'aircraft jet biplane airplane', airplane: 'plane aircraft', helicopter: 'heli aircraft', heli: 'helicopter',
    subtitle: 'caption', caption: 'subtitle', captions: 'subtitle',
    bigger: 'resize size larger', larger: 'resize size bigger', smaller: 'resize size', resize: 'size', size: 'resize',
    multiplayer: 'online', crouch: 'stealth', stealth: 'crouch sneak', sneak: 'stealth crouch',
    swim: 'dive underwater swimming', swimming: 'swim dive underwater', dive: 'diving underwater scuba', diving: 'dive underwater scuba', scuba: 'dive diving',
    treasure: 'doubloon wreck', girlfriend: 'relationship partner', boyfriend: 'relationship partner', partner: 'relationship',
    relationship: 'bond', bond: 'relationship', tow: 'impound', towed: 'impound', impounded: 'impound',
    fence: 'buyer', jewelry: 'jewel jeweler', jewel: 'jewelry',
    eat: 'food eating', food: 'eat', drink: 'drinking', ammo: 'ammunition', ammunition: 'ammo',
    ending: 'endings end', endings: 'ending', grind: 'farm farming', farm: 'grind farming',
    fastest: 'quickest fast', quickest: 'fastest fast', make: 'earn income', earn: 'make income', income: 'earn',
    spot: 'location place', place: 'location spot', location: 'spot place', locations: 'location spot',
    completion: '100', completionist: 'completion 100', checklist: '100',
    lockout: 'blocker softlock', softlock: 'blocker stuck', stuck: 'softlock blocker',
    disable: 'block off', disables: 'block off', block: 'disable', enable: 'on',
    escape: 'evade lose', evade: 'escape lose', lose: 'loss lost escape', loss: 'lose lost',
    raise: 'train increase boost', increase: 'raise boost', boost: 'raise increase', improve: 'raise increase',
    history: 'timeline', latest: 'newest recent', newest: 'latest recent', recent: 'latest newest',
    property: 'house garage safehouse business', business: 'property',
    refuse: 'reject', reject: 'refuse', unfog: 'fog clear', fog: 'unfog'
  };

  // Light stemming: plurals, -ing, -ed, a final e. Applied to data and query alike.
  function undouble(s) { return s.length >= 5 && /([bdfgkmnprt])\1$/.test(s) ? s.slice(0, -1) : s; }
  function stem(w) {
    if (w.length < 4 || /\d/.test(w)) return w;
    var s = w;
    if (s.length > 4 && /ies$/.test(s)) s = s.slice(0, -3) + 'y';
    else if (/(ss|us|is)$/.test(s)) { /* glass, focus, this */ }
    else if (/(sh|ch|x|z|ss)es$/.test(s)) s = s.slice(0, -2);
    else if (/s$/.test(s)) s = s.slice(0, -1);
    if (s.length > 5 && /ing$/.test(s)) s = undouble(s.slice(0, -3));
    else if (s.length > 5 && /ed$/.test(s)) s = undouble(s.slice(0, -2));
    if (s.length > 3 && /e$/.test(s)) s = s.slice(0, -1);
    return s;
  }

  function norm(s) {
    return String(s === null || s === undefined ? '' : s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      // A name ending in s is written both ways: "Moses's" and "Moses'".
      .replace(/s['‘’`´]s\b/g, 's')
      .replace(/['‘’`´]/g, '')
      .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
      .replace(/\$?(\d+(?:\.\d+)?)\s?k\b/g, function (_, n) { return String(Math.round(parseFloat(n) * 1000)); })
      .replace(/\$(\d+(?:\.\d+)?)\s?(m|million)\b/g, function (_, n) { return String(Math.round(parseFloat(n) * 1000000)); })
      .replace(/(\d)(fps|gb|hz)\b/g, '$1 $2')
      .replace(/\bgta\s?(v|5|five)\b/g, 'gta5')
      .replace(/\+/g, ' plus ').replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // Kinds the frozen re-ranker never saw (each added after it was trained), with the words that ask
  // for one; and, for a maker, the words that ask for its range rather than for one of its models.
  var NEW_KINDS = { challenge: ['challenge'], manufacturer: ['manufacturer', 'maker', 'brand'], animal: ['animal'] };
  // Catalogue items (D-077): one row per catalogue, the kind (its keys' prefix) and the words that ask
  // for one. An item's name is ordinary words ("Tiger", "Aim and Fire"), so only a kind word with a
  // word of its name asks for it. Without the kind word, an item whose name of two words or more is typed whole and in order keeps its
  // place but may not rise or lead; any other item goes behind the rest of the first twenty.
  // A new catalogue is a row here and a search-order case.
  // Not kind words: a garment's noun ("jacket") and a part's ("exhaust") are words of its name; "spoiler",
  // "wrap" and "tint" mean other things here. Tracks: provisional, to be measured with the radio rows.
  var ITEM_KINDS = {
    tattoo: ['tattoo', 'ink', 'inked'],
    garment: ['clothes', 'clothing', 'outfit', 'garment', 'wear'],
    look: ['haircut', 'hairstyle', 'hair', 'beard', 'makeup', 'nails', 'dye'],
    'mod-part': ['mod', 'upgrade', 'part'],
    track: ['song', 'tune']
  };
  Object.keys(ITEM_KINDS).forEach(function (k) { NEW_KINDS[k] = ITEM_KINDS[k]; });
  var NEW_KIND_STEMS = null, MAKER_GENERIC = null, NEW_KIND_DEPTH = 20;
  var MAKER_WORDS = 'car cars vehicle vehicles model models make makes made range list all every which what manufacturer maker brand bike bikes boat boats truck trucks';

  // Words of a text, as index terms: stop words and stray letters dropped.
  // Returns [{w: word as normalised, s: stem}].
  function words(text, keepStops) {
    var out = [];
    norm(text).split(' ').forEach(function (w) {
      if (!w) return;
      w = CANON[w] || w;
      if (w.length === 1 && !/\d/.test(w)) return;
      if (!keepStops && STOP[w]) return;
      out.push({ w: w, s: stem(w) });
    });
    return out;
  }

  var WEAK = setOf('need needs needed require required requirement requirements best good better way ways use used using ' +
    'fastest quickest easiest fast quick easy put give keep add try see look ' +
    'work works working happen happens mean means thing stuff help tip tips guide possible want make like ' +
    'puts putting gives giving keeps kept keeping adds adding tries trying sees seeing looks looking helps wants wanting makes making');

  // Weak words that say nothing about the subject ("the fastest way to
  // make money" is about money): they rank, but a result need not have them.
  var FILLER = setOf('best good better fastest quickest easiest fast quick easy way ways tip tips guide possible stuff help like');

  var NUMBER_WORDS = setOf('two three four five six seven eight nine ten eleven twelve twenty thirty forty fifty hundred thousand');

  var GROUPS = [];  // group words; data only (search_group)

  // The vocabulary is authored in data/vocab.json ("search") and exported as
  // the search_* tables. Each table that has rows replaces the matching
  // table above; an empty or missing one leaves the table above in force,
  // so an older export still searches well. British spellings (CANON) and
  // number words stay here: they are language, not game vocabulary.
  var vocabLoaded = false;
  // expands_to: a list, or words separated by spaces, commas or bars.
  function vocabWords(v) {
    return (Array.isArray(v) ? v.join(' ') : String(v || '')).split(/[\s,;|]+/).filter(Boolean);
  }
  function loadVocab() {
    if (vocabLoaded) return;
    vocabLoaded = true;
    var syn = rows('search_synonym');
    if (syn.length) {
      var sm = {};
      syn.forEach(function (r) {
        var k = norm(r.term);
        if (!k || k.indexOf(' ') >= 0) return; // a several-word term is a phrase
        var add = vocabWords(r.expands_to).map(norm).join(' ').split(' ').filter(Boolean);
        sm[k] = ((sm[k] ? sm[k] + ' ' : '') + add.join(' ')).trim();
      });
      SYNONYMS = sm;
    }
    var phr = rows('search_phrase');
    if (phr.length) {
      var pm = {}, order = [];
      phr.forEach(function (r) {
        var k = norm(r.phrase);
        if (!k) return;
        if (!pm[k]) { pm[k] = []; order.push(k); }
        vocabWords(r.expands_to).map(norm).join(' ').split(' ').forEach(function (w) { if (w && pm[k].indexOf(w) < 0) pm[k].push(w); });
      });
      // Longer phrases first, so "doesnt start" is tried before "start".
      PHRASES = order.filter(function (k) { return pm[k].length; })
        .sort(function (x, y) { return y.split(' ').length - x.split(' ').length; })
        .map(function (k) { return [k, pm[k]]; });
    }
    var rw = rows('search_rewrite');
    if (rw.length) {
      var list = [];
      rw.forEach(function (r) {
        // pattern: a regular expression over the normalised query, matched
        // as whole words; replacement may use $1, $2.
        try { list.push([new RegExp('\\b(?:' + String(r.pattern) + ')\\b', 'g'), String(r.replacement == null ? ' ' : r.replacement) || ' ', String(r.pattern)]); }
        catch (err) { /* a bad pattern is skipped; tools/build.py should catch it */ }
      });
      if (list.length) REWRITES = list;
    }
    var wd = rows('search_word');
    if (wd.length) {
      var roles = { stop: [], weak: [], filler: [] };
      wd.forEach(function (r) { if (roles[r.role]) roles[r.role].push(norm(r.word)); });
      if (roles.stop.length) STOP = setOf(roles.stop.join(' '));
      if (roles.weak.length) WEAK = setOf(roles.weak.join(' '));
      if (roles.filler.length) FILLER = setOf(roles.filler.join(' '));
    }
    GROUPS = rows('search_group').map(function (r) {
      return { term: norm(r.term), label: r.label || r.term, type: r.entity_type || null, kind: r.kind || null };
    }).filter(function (g) { return g.term; });
  }

  // Pages as results (round seven). A page is a document like any other:
  // its own title, its own address (route arguments for VCA.href) and its
  // own visibility (a hub page is open to every reader). It is searched by
  // its title, lede and own words; it also ranks just below the best of the
  // notes it lists (CONTAINER, grade-0 notes only, so a held note never
  // brings a page up), and a page with `answers: 'update'` is offered on
  // update questions.
  // A page module registers its pages with store.searchPage({ key, title,
  // lede, route: ['page', 'stuck', { see: 'money' }], words, claims:
  // function () { return [claim keys]; } }). Until the Stuck and Patches
  // pages register their own, search registers stand-ins from the data:
  // one Stuck page per symptom tag, and the Patches page.
  var PAGES = [];
  function searchPage(def) {
    if (!def || !def.key || !def.title || !def.route) return;
    PAGES = PAGES.filter(function (p) { return p.key !== def.key; });
    PAGES.push(def);
    IX = null; building = null; pageCache = null; containerCache = null; TPL_COMMON = null;   // a page registered late joins the next build
    if (PRE.checked && PRE.why === 'adopted') PRE.why = 'a page registered after it was adopted';
    PRE.data = null;   // made for the old pages
  }
  var STUCK_PAGES = {
    'wont-start': 'Stuck? A mission will not start, or the story stops moving',
    'crash-save': 'Stuck? Crashes, freezes and saves',
    'stuck-in-place': 'Stuck? Stuck in place, or something will not stop',
    'vanished': 'Stuck? Something you own went missing',
    'money': 'Stuck? Money, robberies and stores'
  };
  function standInPages() {
    var out = [];
    Object.keys(STUCK_PAGES).forEach(function (k) {
      out.push({ key: 'stuck:' + k, title: STUCK_PAGES[k], route: ['page', 'stuck', { see: k }], standIn: true,
        words: 'problem bug fix known issue not working',
        claims: function () { return claimList.filter(function (c) { return c.tags.indexOf('symptom-' + k) >= 0; }).map(function (c) { return c.key; }); } });
    });
    out.push({ key: 'patches', title: 'Game updates', route: ['page', 'patches'], standIn: true, answers: 'update',
      words: 'patch patches update updates title update fixed changed patch notes',
      claims: function () { return claimList.filter(function (c) { return c.status === 'patched' || (c.patchEffects || []).length; }).map(function (c) { return c.key; }); } });
    return out;
  }
  function pageList() {
    var own = {};
    PAGES.forEach(function (p) { own[p.key] = true; });
    return PAGES.concat(standInPages().filter(function (p) { return !own[p.key]; }));
  }
  var pageCache = null;
  function page(key) {
    if (!pageCache) { pageCache = {}; pageList().forEach(function (p) { pageCache[p.key] = p; }); }
    return pageCache[key] || null;
  }

  // The pages and checklists a note is on, as 'kind key' (for CONTAINER).
  var containerCache = null;
  function containersOf(claimKey) {
    if (!containerCache) {
      containerCache = {};
      var add = function (k, ck) { (containerCache[k] || (containerCache[k] = [])).push(ck); };
      pageList().forEach(function (p) {
        (typeof p.claims === 'function' ? p.claims() : p.claims || []).forEach(function (k) { add(k, 'page ' + p.key); });
      });
      checklistList.forEach(function (cl) {
        if (cl.state !== 'published') return;
        (cl.items || []).forEach(function (it) { if (it.claim) add(it.claim, 'checklist ' + cl.key); });
      });
    }
    return containerCache[claimKey] || [];
  }

  var IX = null;   // the index, made when the reader first shows they will search

  // The index is made on demand (round ten). A reader who never searches
  // downloads nothing extra and builds nothing: the app's idle call
  // (warmSearch()) does nothing. When the reader shows they will search (the
  // search page opens, or its field is typed in: searchIntent()), the store
  // fetches the prebuilt file and adopts it in idle slices; on a connection
  // that reports data saving or 2g/3g speed it builds the index here in idle
  // slices instead, which costs less than the download there. A search that
  // comes before either finishes still answers: index() finishes a build in
  // progress at once, and the search page waits for a fetch in flight
  // (searchLoading(), whenSearchReady()). indexInfo() says how the index was
  // made and why. warmSearch({ now: true }) builds at once (tools).
  var building = null, readyWaiters = [];
  var SLICE_MS = 8, FETCH_WAIT_MS = 15000;
  function indexReady() {
    var list = readyWaiters;
    readyWaiters = [];
    list.forEach(function (fn) { try { fn(); } catch (err) { if (window.console) window.console.error(err); } });
  }
  function index() {
    if (IX) return IX;
    if (!building) {
      var pre = prebuilt();
      if (!pre && !PRE.checked && PRE.state !== 'done') {
        PRE.why = PRE.state === 'loading' ? 'built here: a search came before the file arrived' : 'built here: a search came before the file was asked for';
      }
      building = indexBuilder(pre);
    }
    building.step(null);
    IX = building.result();
    building = null;
    indexReady();
    return IX;
  }
  // Why the file is not worth fetching on this connection, or null. Where
  // the browser does not say (Safari, Firefox), the file is fetched.
  function slowLink() {
    var c = window.navigator && window.navigator.connection;
    if (!c) return null;
    if (c.saveData) return 'the browser asks to save data';
    if (/^(slow-2g|2g|3g)$/.test(String(c.effectiveType || ''))) return 'a ' + c.effectiveType + ' connection';
    return null;
  }
  function idleLater(fn, timeout) {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout: timeout });
    else window.setTimeout(fn, 30);
  }
  // Make (or adopt) the index in slices of a few milliseconds across idle
  // callbacks, so no single task holds the page.
  function buildInSlices(pre) {
    if (IX || building) return;
    building = indexBuilder(pre);
    function slice(deadline) {
      if (IX || !building) return;          // a search finished it meanwhile
      var end = Date.now() + SLICE_MS;
      var useDeadline = deadline && typeof deadline.timeRemaining === 'function' && !deadline.didTimeout;
      var stop = useDeadline
        ? function () { return deadline.timeRemaining() < 1 || Date.now() >= end; }
        : function () { return Date.now() >= end; };
      if (building.step(stop)) { IX = building.result(); building = null; indexReady(); return; }
      idleLater(slice, 2000);
    }
    idleLater(slice, 2000);
  }
  // The reader is about to search: start making the index, never blocking.
  function searchIntent() {
    requestRank();
    if (IX || building || PRE.state !== 'none') return;
    var slow = slowLink();
    if (slow) {
      PRE.state = 'skipped';
      PRE.why = 'built here: not fetched, ' + slow;
      buildInSlices(null);
      return;
    }
    requestPrebuilt(function () {
      if (IX || building) { window.VCA_KB_INDEX = undefined; return; }
      idleLater(function () {
        if (IX || building) { window.VCA_KB_INDEX = undefined; return; }
        var pre = prebuilt();
        if (!pre && PRE.why === 'on its way') PRE.why = 'built here: the file loaded but held no index';
        buildInSlices(pre);
      }, 500);
    });
  }
  // The app's idle call after first paint: nothing, on purpose (see above).
  // { now: true } builds at once and returns the milliseconds it took.
  function warmSearch(opts) {
    if (IX) return IX.ms;
    if (opts && opts.now) return index().ms;
    return null;
  }
  // True while the prebuilt file is on its way and nothing is built yet: a
  // search page then waits (whenSearchReady) rather than building at once.
  function searchLoading() { return !IX && !building && PRE.state === 'loading'; }
  function whenSearchReady(fn) {
    if (IX) { fn(); return; }
    readyWaiters.push(fn);
  }

  // Every document that holds any of these word forms (a query term's
  // `stems`), as { kind, key }, at most `cap` of them. For the page, to say
  // "nothing you can see mentions X" only when that is true.
  function mentions(stems, cap) {
    index();
    var seen = Object.create(null), out = [];
    cap = cap || 400;
    (stems || []).forEach(function (s) {
      var p = IX.post.get(s);
      if (!p) return;
      for (var k = 0; k < p.length && out.length < cap; k += 2) {
        if (seen[p[k]]) continue;
        seen[p[k]] = true;
        var d = IX.docs[p[k]];
        out.push({ kind: d.kind, key: d.key });
      }
    });
    return out;
  }

  // Which vocabulary rows a query uses: "rewrite\t<pattern>",
  // "phrase\t<phrase>", "synonym\t<word>". For the harness's vocabulary
  // report (tools/ask.js --vocab-usage); the page never calls it.
  var TRACE = null;
  function vocabTrace(q) {
    index();
    TRACE = [];
    try { parse(q); return TRACE; } finally { TRACE = null; }
  }


  // The index, built a slice at a time: step(stop) works until stop() says
  // to (checked every few documents) or the build is done (null: run to the
  // end), and returns whether it is done; result() is the index.
  function indexBuilder(pre) {
    loadVocab();
    var docs = [], post = new Map(), surface = new Map();
    var spent = 0;
    // From a prebuilt index (js/kb-index.js): its documents and surface
    // forms; everything else is made from them below.
    if (pre) for (var si = 0; si < pre.surface.length; si += 2) surface.set(pre.strings[pre.surface[si]], pre.strings[pre.surface[si + 1]]);

    function addDoc(kind, key, prior, extra) {
      var d = { kind: kind, key: key, prior: prior, w: new Map(), bi: new Set(), nb: new Set(), names: [], digits: false };
      if (extra) Object.keys(extra).forEach(function (k) { d[k] = extra[k]; });
      docs.push(d);
      return d;
    }

    // One field of a document: each word at this weight (the best weight a
    // word gets in any field counts), adjacent pairs remembered for phrases.
    function field(d, text, weight, opts) {
      if (text === null || text === undefined || text === '') return;
      var ws = words(text);
      if (!ws.length && opts && opts.name) ws = words(text, true);
      for (var i = 0; i < ws.length; i++) {
        var s = ws[i].s;
        if ((d.w.get(s) || 0) < weight) d.w.set(s, weight);
        if (!surface.has(s)) surface.set(s, ws[i].w);
        if (i > 0) d.bi.add(ws[i - 1].s + ' ' + s);
        // Words that follow a number ("22 stations", "two updates"): what a
        // "how many" question is after.
        var afterChapter = i > 0 && ws[i - 1].s === 'chapter';
        if (i > 0 && !afterChapter && (/^\d+$/.test(ws[i - 1].s) || NUMBER_WORDS[ws[i - 1].s])) d.nb.add(s);
        if (!afterChapter && (/\d/.test(s) || NUMBER_WORDS[s])) d.digits = true;
      }
      if (opts && opts.name) {
        // The name as stems, and how many words it really has (a dropped
        // letter still counts: "Radio On-U" is not just "radio").
        var real = norm(text).split(' ').filter(function (x) { return x && !STOP[x]; }).length;
        d.names.push({ s: ws.map(function (x) { return x.s; }).join(' '), n: Math.max(real, ws.length) });
        // Run-together forms of short names: "Ammu-Nation" → ammunation,
        // "Pay 'n' Spray" → paynspray, "Ryde Me" → rydeme.
        var raw = norm(text).split(' ').filter(Boolean);
        if (raw.length >= 2 && raw.length <= 4) {
          var joined = raw.join('');
          if ((d.w.get(joined) || 0) < weight) d.w.set(joined, weight);
          if (!surface.has(joined)) surface.set(joined, joined);
        }
      }
    }

    function entityNames(key) {
      var e = entByKey.get(key);
      return e ? [e.name].concat(e.aliases) : [];
    }

    function subText(e, d) {
      var s = e.sub || {};
      Object.keys(s).forEach(function (k) {
        var v = s[k];
        (Array.isArray(v) ? v : [v]).forEach(function (x) {
          if (x === null || x === undefined || typeof x === 'boolean') return;
          if (typeof x === 'object') {
            Object.keys(x).forEach(function (j) {
              var y = x[j];
              if (!ROW_TEXT) { if (typeof y === 'string') field(d, y, 1.2); return; }
              // A row of an entry (a venue's safe, a shop's stock): its
              // words, the names of the entries it points to, and its
              // figures with what they are ("value low 4465"), so "how much
              // is in the safe" and "where is the code" reach the entry.
              if (typeof y === 'string') {
                if (claimByKey.has(y)) return;
                if (/^[a-z-]+:[a-z0-9-]+$/.test(y) && entByKey.has(y)) { entityNames(y).forEach(function (n) { field(d, n, 1); }); return; }
                field(d, y, 1.2);
              } else if (typeof y === 'number' && !/^(ordinal|sort|id)/i.test(j)) {
                field(d, j.replace(/([a-z])([A-Z])/g, '$1 $2') + ' ' + y, 1.2);
              }
            });
          } else if (typeof x === 'string' && /^[a-z-]+:[a-z0-9-]+$/.test(x) && entByKey.has(x)) {
            entityNames(x).forEach(function (n) { field(d, n, k === 'region' ? 1.5 : 1); });
          } else if (typeof x === 'string' || typeof x === 'number') {
            field(d, String(x), 1.2);
          }
        });
      });
    }

    var STATUS_PRIOR = { confirmed: 1, reported: 0.97, anecdotal: 0.9, disputed: 0.92, lead: 0.78, patched: 0.85, debunked: 0.75 };
    var domainLabel = function (code) { return code ? label('domain', code) : ''; };
    var tagLabel = function (k) { var t = tagByKey.get(k); return t ? t.label : k; };

    // Template families: notes written to one pattern ("X is a convenience store in Y ...", "Registering
    // the X costs ..."), the same text once the note's own entry names and the figures are taken out.
    // A family of TPL_MIN or more counts as one document when a word's rarity is weighed (idf), so a
    // hundred notes sharing "registering" or "random traffic" do not make those words cheap for every
    // other note that uses them.
    var TPL_MIN = 8, TPLN = null;
    function tplSig(text) {
      var t = String(text || '').replace(/(^|[^\w'’])([A-Z0-9$'’][\w'’.,–-]*)/g, '$1 qqnameqq ');
      return norm(t).replace(/(qqnameqq\s*)+/g, '# ').replace(/\s+/g, ' ').trim();
    }
    function ownStems(text) {   // the stems of its names: words that start with a capital, after the first word
      var out = [];
      String(text || '').replace(/(^|[^\w'’])([A-Z][\w'’.,–-]*)/g, function (m, a, w) { words(w).forEach(function (x) { if (!STOP[x.s] && out.indexOf(x.s) < 0) out.push(x.s); }); return m; });
      return out;
    }
    var TPLE = null;
    function entSig(e) { return e.type + ' | ' + tplSig(e.summary || ''); }
    // A set's own entry is never a member of a family: an entry that heads TPL_MIN or more notes of its own (a card
    // set, a cheat's challenge list). D-068. Set notes are not exempted: where they are alike (the 21 Standout set
    // notes) they are members of the set above them, and exempting them crowds that set's own count note.
    var TPLHEAD = null;
    function tplHead(k) {
      if (!TPLHEAD) { TPLHEAD = new Map(); claimList.forEach(function (x) { (x.entities || []).forEach(function (ek) { TPLHEAD.set(ek, (TPLHEAD.get(ek) || 0) + 1); }); }); }
      return (TPLHEAD.get(k) || 0) >= TPL_MIN;
    }
    function tplOf(c) {
      if (!TPLN) { TPLN = new Map(); claimList.forEach(function (x) { var g = tplSig(x.text); TPLN.set(g, (TPLN.get(g) || 0) + 1); }); }
      var g = tplSig(c.text); return TPLN.get(g) >= TPL_MIN ? g : null;
    }
    function tplOfEnt(e) {
      if (!e.summary || tplHead(e.key)) return null;
      if (!TPLE) { TPLE = new Map(); entList.forEach(function (x) { if (x.summary) { var g = entSig(x); TPLE.set(g, (TPLE.get(g) || 0) + 1); } }); }
      var g = entSig(e); return TPLE.get(g) >= TPL_MIN ? g : null;
    }
    function claimDoc(c) {
      var d = addDoc('claim', c.key, (STATUS_PRIOR[c.status] || 0.85) * (0.96 + 0.02 * (c.impact || 1)));
      var tg = tplOf(c); if (tg) { d.tpl = tg; d.own = ownStems(c.text); }
      // A note that states a moment: a chapter, "after" a mission, what unlocks or opens.
      d.timing = TIMING_TEXT.test(c.text);
      field(d, c.text, 3);
      field(d, c.detail, 1.5);
      field(d, c.action, 1.2);
      field(d, c.tags.map(tagLabel).join(' '), 1.5);
      c.entities.forEach(function (k) {
        var e = entByKey.get(k);
        if (!e) return;
        entityNames(k).forEach(function (n) { field(d, n, 2); });
        if (e.sub && e.sub.region) entityNames(e.sub.region).forEach(function (n) { field(d, n, 1); });
      });
      field(d, domainLabel(c.domain), 0.6);
      if (c.chapterFrom) field(d, 'chapter ' + c.chapterFrom, 0.8);
      // How a reader would ask for it (the note's asks): searched, never
      // printed, a little below the note's own words. The words only its
      // asks hold are remembered, so a held note found by them alone is
      // neither shown nor counted.
      // A note about something going wrong: a tip, bug or open question
      // whose text or asks carry a fault word answers the fault signal of a
      // question (FAULT_SIGNAL, in query()).
      if (FAULT_SIGNAL && !FAULT_SKIP[c.kind] && FAULT_TEXT.test(' ' + norm([c.text, c.detail].concat(c.asks || []).join(' ')) + ' ')) d.w.set(FAULT_STEM, 1);
      if (c.asks && c.asks.length) {
        var had = new Set(d.w.keys());
        c.asks.forEach(function (a) { field(d, a, ASK_WEIGHT); });
        // Each ask also as a whole phrasing (ASK_PHRASE, in query()).
        if (ASK_PHRASE !== 1 || ASK_OVER_ENTRIES) d.askSets = c.asks.map(function (a) { return words(a).map(function (x) { return x.s; }); })
          .filter(function (ws) { return ws.length; });
        d.w.forEach(function (w, s) { if (!had.has(s)) (d.askOnly || (d.askOnly = new Set())).add(s); });
      }
    }

    function entityDoc(e) {
      var d = addDoc('entity', e.key, e.isStub ? 0.7 : 1);
      var tge = tplOfEnt(e); if (tge) { d.tpl = 'e ' + tge; d.own = words(e.name).map(function (x) { return x.s; }).filter(function (x) { return !STOP[x]; }); }
      field(d, e.name, 6, { name: true });
      if (e.type === 'chapter') field(d, e.name.replace(/^Chapter\s+\d+\s*[:.\-–—]\s*/i, ''), 5, { name: true });
      e.aliases.forEach(function (a) { field(d, a, 5, { name: true }); });
      field(d, label('entity_type', e.type), 1.5);
      d.kindStems = words(label('entity_type', e.type)).map(function (x) { return x.s; });
      // An entry about something going wrong ("Progress blocker") answers a
      // fault question's signal too.
      if (FAULT_SIGNAL && FAULT_TEXT.test(' ' + norm([e.name, e.summary].join(' ')) + ' ')) d.w.set(FAULT_STEM, 1);
      field(d, e.summary, 2);
      subText(e, d);
      e.facts.forEach(function (f) { field(d, f.label + ' ' + (f.value === null ? '' : f.value) + ' ' + (f.unit || ''), 1.2); });
      e.levels.forEach(function (l) { field(d, (l.name || '') + ' ' + (l.effect || ''), 0.8); });
      if (e.missable) field(d, 'missable ' + (e.missable.note || '') + ' ' + (e.missable.recoverHow || ''), 1);
      // The words it has only through the names at the far end of its links, and from which links ('o '
      // or 'i ' and the far entry): a link's note can be held, and then the far name does not find it
      // (D-080; edgeOpen, in query()). A link's own label ("is unlocked by") names no far end, so its
      // words stay the entry's.
      var hadE = new Set(d.w.keys()), via = Object.create(null);
      var note = function (ref, text) { words(text).forEach(function (x) { if (!hadE.has(x.s)) (via[x.s] || (via[x.s] = [])).indexOf(ref) < 0 && via[x.s].push(ref); }); };
      e.out.forEach(function (r) { entityNames(r.to).forEach(function (n) { field(d, n, 0.8); note('o ' + r.to, n); }); });
      e.in.forEach(function (r) { entityNames(r.from).forEach(function (n) { field(d, n, 0.8); note('i ' + r.from, n); }); });
      // What its links say it does: a shop "sells", a region "contains", a
      // mission "unlocks", so "what does Chuck's sell" reaches the shop.
      if (REL_WEIGHT) {
        var said = Object.create(null);
        e.out.concat(e.in).forEach(function (r) { said[r.label] = true; });
        Object.keys(said).forEach(function (t) { field(d, t, REL_WEIGHT); words(t).forEach(function (x) { delete via[x.s]; }); });
      }
      if (e.chapter) field(d, 'chapter ' + e.chapter, 0.8);
      // "the latest patch" is whichever patch is newest in this build.
      if (patchList.length && patchList[0] === e) field(d, 'latest newest recent current update patch', 2);
      // A stem its own fields give as well (those above the links and these two) is its own, not the links'.
      if (e.chapter) words('chapter ' + e.chapter).forEach(function (x) { delete via[x.s]; });
      if (patchList.length && patchList[0] === e) words('latest newest recent current update patch').forEach(function (x) { delete via[x.s]; });
      d.w.forEach(function (w, st) { if (via[st]) (d.edgeOnly || (d.edgeOnly = new Map())).set(st, via[st]); });
    }

    function guideDoc(g) {
      if (g.state !== 'published') return;
      var d = addDoc('guide', g.key, 1);
      field(d, g.title, 5, { name: true });
      field(d, g.summary, 2);
      g.sections.forEach(function (s) {
        field(d, s.heading, 1.2);
        s.blocks.forEach(function (b) {
          if (b.prose) field(d, b.prose, 0.8);
          // The notes and entries a guide lists are part of what it is
          // about, but only those no more of a spoiler than the guide
          // itself, so a later name never leads to an earlier page.
          if (!LINE_WEIGHT) return;
          var bc = b.claim ? claimByKey.get(b.claim) : null;
          if (bc && (bc.spoiler || 0) <= (g.spoiler || 0)) field(d, bc.text, LINE_WEIGHT);
          var be = b.entity ? entByKey.get(b.entity) : null;
          if (be && (be.spoiler || 0) <= (g.spoiler || 0)) field(d, be.name, LINE_WEIGHT);
        });
      });
    }

    function checklistDoc(cl) {
      if (cl.state !== 'published') return;
      var d = addDoc('checklist', cl.key, 1);
      field(d, cl.title, 5, { name: true });
      field(d, cl.summary, 2);
      if (cl.chapterFrom && cl.chapterFrom === cl.chapterTo) field(d, 'chapter ' + cl.chapterFrom, 1);
      // Its lines, by the same rule as a guide's.
      if (LINE_WEIGHT) (cl.items || []).forEach(function (it) {
        if ((it.spoiler || 0) <= (cl.spoiler || 0)) field(d, it.label, LINE_WEIGHT);
      });
    }

    function disputeDoc(dp) {
      var d = addDoc('dispute', dp.key, 0.9);
      field(d, dp.question || dp.key, 3);
      field(d, dp.settleBy, 1);
      field(d, dp.resolution, 1);
    }

    function sourceDoc(s) {
      var d = addDoc('source', s.key, 0.4);
      field(d, s.title, 2);
      field(d, s.publisher, 2);
      field(d, s.author, 1);
      if (s.community) field(d, s.community.name, 1);
    }

    function pageDoc(p) {
      var d = addDoc('page', p.key, 0.9);
      field(d, p.title, 5, { name: true });
      field(d, p.lede, 2);
      field(d, p.words, 1.5);
      if (FAULT_SIGNAL && FAULT_TEXT.test(' ' + norm([p.title, p.lede, p.words].join(' ')) + ' ')) d.w.set(FAULT_STEM, 1);
      // Its notes' words are not its own: a page that gathers forty notes
      // would otherwise match any two words from two different notes. It
      // rises with the notes it holds instead (CONTAINER, in query()).
    }

    // Postings: word → [doc, weight, doc, weight, ...]
    function postDoc(d, i) {
      d.w.forEach(function (weight, s) {
        var p = post.get(s);
        if (!p) post.set(s, (p = []));
        p.push(i, weight);
      });
    }

    // Every name and alias of an entry, as stems, to the entry's other
    // names: "gang hideouts" is also "illegal operations", so a note that
    // says the one answers a question that says the other.
    var aliasOf = new Map();
    function aliasDoc(e) {
      if (!ALIAS_WEIGHT) return;
      var names = [e.name].concat(e.aliases).map(function (n) {
        return words(n).map(function (x) { return x.s; }).filter(function (s) { return !STOP[s]; });
      }).filter(function (n) { return n.length; });
      if (names.length < 2) return;
      names.forEach(function (n, i) {
        var k = n.join(' ');
        var others = [];
        names.forEach(function (m, j) { if (j !== i) m.forEach(function (s) { if (n.indexOf(s) < 0 && others.indexOf(s) < 0) others.push(s); }); });
        if (!others.length) return;
        var prev = aliasOf.get(k);
        // A name shared by two entries says nothing about which one is meant.
        aliasOf.set(k, prev && prev.key !== e.key ? { key: null, others: [] } : { key: e.key, others: others });
      });
    }

    // Every document's source, as 'kind key' → [build, item] (for a
    // prebuilt index's check). By key, not position: the entries' order
    // comes from a sort that is not a total order (missions by story order,
    // the rest by name), and engines break its ties differently.
    function docSources() {
      var out = new Map();
      var pub = function (x) { return x.state === 'published'; };
      [['claim', claimList, claimDoc], ['entity', entList, entityDoc], ['guide', guideList.filter(pub), guideDoc],
        ['checklist', checklistList.filter(pub), checklistDoc], ['dispute', disputeList, disputeDoc],
        ['source', srcList, sourceDoc], ['page', pageList(), pageDoc]].forEach(function (j) {
        j[1].forEach(function (x) { out.set(j[0] + ' ' + x.key, [j[2], x]); });
      });
      return out;
    }

    var jobs = pre ? [
      [function () { return pre.docs; }, function (row) { docs.push(decodeDoc(row, pre.strings)); }],
      [function () { return docs; }, postDoc],
      [function () { return entList; }, aliasDoc]
    ] : [
      [function () { return claimList; }, claimDoc],
      [function () { return entList; }, entityDoc],
      [function () { return guideList; }, guideDoc],
      [function () { return checklistList; }, checklistDoc],
      [function () { return disputeList; }, disputeDoc],
      [function () { return srcList; }, sourceDoc],
      [pageList, pageDoc],
      [function () { return docs; }, postDoc],
      [function () { return entList; }, aliasDoc]
    ];
    var job = 0, at = 0, result = null;

    function step(stop) {
      var s0 = Date.now();
      while (job < jobs.length) {
        var list = jobs[job][0](), fn = jobs[job][1];
        while (at < list.length) {
          fn(list[at], at);
          at++;
          if (stop && (at & 3) === 0 && stop()) { spent += Date.now() - s0; return false; }
        }
        job++; at = 0;
      }
      if (!result) result = finish();
      spent += Date.now() - s0;
      result.ms = spent;
      return true;
    }

    function finish() {
      var vocab = Array.from(post.keys());
      var synonyms = new Map();
      Object.keys(SYNONYMS).forEach(function (k) {
        synonyms.set(stem(k), SYNONYMS[k].split(' ').map(stem));
      });
      if (pre) PRE.data = null;   // adopted: the file's arrays are no longer needed
      var phrases = PHRASES.map(function (p) {
        return { words: words(p[0], true).map(function (x) { return x.w; }), alts: p[1].map(stem), text: p[0] };
      });
      // Catalogue items (ITEM_KINDS) count neither in a word's document count nor in the total, so adding
      // a catalogue leaves what every word weighs for the rest of the Almanac as it was.
      var isItemDoc = function (d) { return d.kind === 'entity' && !!ITEM_KINDS[String(d.key).split(':')[0]]; };
      var df = new Map(), nItems = 0;
      docs.forEach(function (d) { if (isItemDoc(d)) nItems++; });
      post.forEach(function (p, st) { var seen = new Set(), n = 0; for (var q = 0; q < p.length; q += 2) { var d = docs[p[q]]; if (isItemDoc(d)) continue; var t = d.tpl; if (t) { if (seen.has(t)) continue; seen.add(t); } n++; } df.set(st, n || 1); });
      return { nDocs: docs.length - nItems, docs: docs, post: post, df: df, vocab: vocab, surface: surface, synonyms: synonyms, phrases: phrases, aliasOf: aliasOf, ms: 0, prebuilt: !!pre };
    }

    return {
      step: step,
      result: function () { return result; },
      sources: docSources,
      // A document as this build makes it, on its own (for the check).
      make: function (kindKey, list) {
        var src = (list || docSources()).get(kindKey);
        if (!src) return null;
        var n = docs.length;
        src[0](src[1]);
        return docs.length > n ? docs[docs.length - 1] : null;
      }
    };
  }

  // ---- A prebuilt index (round eight) ----
  // tools/build_index.js runs this file's own builder over the export, as
  // the page loads it, and writes js/kb-index.js: every document's words,
  // pairs, names and marks, and the surface forms. When search warms up the
  // page loads that file and adopts it only when it was made from this
  // export (input_digest), by this builder (a hash of its source) and for
  // these pages, and when a sample of documents rebuilt here comes out the
  // same. Otherwise, or when the file is missing or fails to load, the index
  // is built in idle slices as before. Postings, aliases, synonyms and
  // phrases are always made here from the documents. The file is local: no
  // request leaves the site, and a script tag works from file://.
  // A file the page asks for later is named in index.html with the stamp the
  // build gave it (a `vca-file` meta tag), so that it comes from the same
  // build as the scripts that ask for it. Without a page, or without the
  // tag, the bare path.
  function stamped(path) {
    var doc = window.document, m = null;
    try { m = doc && doc.querySelector ? doc.querySelector('meta[name="vca-file"][content^="' + path + '"]') : null; } catch (err) { m = null; }
    return (m && m.getAttribute && m.getAttribute('content')) || path;
  }
  VCA.stamped = stamped;

  var TPL_KEEP = 0, TPL_TOP = 10, TPL_COMMON = null;
  var GROUP_LOOK = 6;
  var INDEX_FILE = 'js/kb-index.js', INDEX_FORMAT = 2, INDEX_SAMPLE = 64;
  var DOC_FIELDS = { kind: 1, key: 1, prior: 1, w: 1, bi: 1, nb: 1, names: 1, digits: 1, timing: 1, askOnly: 1, askSets: 1, kindStems: 1, tpl: 1, own: 1, edgeOnly: 1 };
  var PRE = { state: 'none', data: null, checked: false, why: 'not requested' };

  function fnv(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function indexStamp() {
    return {
      format: INDEX_FORMAT,
      digest: KB.input_digest || null,
      code: fnv([indexBuilder, words, stem, norm, loadVocab, decodeDoc].map(String).join('\n')),
      pages: fnv(pageList().map(function (p) { return [p.key, p.title, p.lede || '', p.words || ''].join('\t'); }).join('\n'))
    };
  }

  function encodeIndex(ix) {
    var strings = [], at = new Map();
    var s = function (x) { var i = at.get(x); if (i === undefined) { i = strings.length; strings.push(x); at.set(x, i); } return i; };
    var docs = ix.docs.map(function (d) { return docRow(d, s); });
    var surface = [];
    ix.surface.forEach(function (v, k) { surface.push(s(k), s(v)); });
    return { stamp: indexStamp(), strings: strings, docs: docs, surface: surface };
  }
  // A document as a row; `s` turns a string into what the row holds.
  function docRow(d, s) {
    Object.keys(d).forEach(function (k) { if (!DOC_FIELDS[k]) throw new Error('index: a document field the prebuilt format does not carry: ' + k); });
    var w = [];
    d.w.forEach(function (v, k) { w.push(s(k), v); });
    var x = {};
    if (d.timing !== undefined) x.t = d.timing ? 1 : 0;
    if (d.askOnly) x.a = Array.from(d.askOnly, s);
    if (d.askSets) x.p = d.askSets.map(function (a) { return a.map(s); });
    if (d.kindStems) x.k = d.kindStems.map(s);
    if (d.tpl) { x.f = s(d.tpl); x.o = (d.own || []).map(s); }
    if (d.edgeOnly) { x.e = []; d.edgeOnly.forEach(function (refs, st) { x.e.push(s(st), refs.map(s)); }); }
    // Word pairs as their two words (format 2): the pair strings were most
    // of the file.
    var bi = [];
    d.bi.forEach(function (pair) { var sp = pair.indexOf(' '); bi.push(s(pair.slice(0, sp)), s(pair.slice(sp + 1))); });
    return [d.kind, d.key, d.prior, w, bi, Array.from(d.nb, s),
      d.names.map(function (n) { return [s(n.s), n.n]; }), d.digits ? 1 : 0, x];
  }
  function decodeDoc(row, strings) {
    var S = function (i) { return strings[i]; };
    var w = new Map(), rw = row[3];
    for (var i = 0; i < rw.length; i += 2) w.set(strings[rw[i]], rw[i + 1]);
    var bi = new Set(), rb = row[4];
    for (var j = 0; j < rb.length; j += 2) bi.add(strings[rb[j]] + ' ' + strings[rb[j + 1]]);
    var d = { kind: row[0], key: row[1], prior: row[2], w: w, bi: bi, nb: new Set(row[5].map(S)),
      names: row[6].map(function (n) { return { s: strings[n[0]], n: n[1] }; }), digits: !!row[7] };
    var x = row[8] || {};
    if (x.t !== undefined) d.timing = !!x.t;
    if (x.a) d.askOnly = new Set(x.a.map(S));
    if (x.p) d.askSets = x.p.map(function (a) { return a.map(S); });
    if (x.k) d.kindStems = x.k.map(S);
    if (x.f !== undefined) { d.tpl = strings[x.f]; d.own = (x.o || []).map(S); }
    if (x.e) { d.edgeOnly = new Map(); for (var ei = 0; ei < x.e.length; ei += 2) d.edgeOnly.set(strings[x.e[ei]], x.e[ei + 1].map(S)); }
    return d;
  }

  // Whether this prebuilt index may stand in for a build here.
  function checkPrebuilt(pre) {
    if (!pre || !pre.stamp || !Array.isArray(pre.docs) || !Array.isArray(pre.strings)) return 'not an index';
    var st = indexStamp();
    if (pre.stamp.format !== st.format) return 'format';
    if (pre.stamp.digest !== st.digest) return 'made from another export';
    if (pre.stamp.code !== st.code) return 'made by another builder';
    if (pre.stamp.pages !== st.pages) return 'made for other pages';
    var b = indexBuilder(null), list = b.sources();
    if (list.size !== pre.docs.length) return 'document count';
    for (var r = 0; r < pre.docs.length; r++) if (!list.has(pre.docs[r][0] + ' ' + pre.docs[r][1])) return 'a document this export does not have';
    var same = function (i) {
      var lit = function (x) { return x; };
      var made = b.make(pre.docs[i][0] + ' ' + pre.docs[i][1], list);
      return made && JSON.stringify(docRow(made, lit)) === JSON.stringify(docRow(decodeDoc(pre.docs[i], pre.strings), lit));
    };
    var n = pre.docs.length;
    for (var k = 0; k < INDEX_SAMPLE; k++) if (!same(Math.floor((k + 0.5) * n / INDEX_SAMPLE))) return 'a sampled document differs';
    for (var j = 0; j < n; j++) if (pre.docs[j][0] === 'page' && !same(j)) return 'a page document differs';
    return null;
  }
  // The prebuilt index, checked once, or null.
  function prebuilt() {
    if (PRE.checked) return PRE.data;
    var pre = window.VCA_KB_INDEX;
    if (!pre) return null;               // not loaded (yet): build here
    PRE.checked = true;
    var why = null;
    try { why = checkPrebuilt(pre); } catch (err) { why = 'check failed: ' + err.message; }
    PRE.why = why ? 'built here: the file does not match (' + why + ')' : 'adopted';
    PRE.data = why ? null : pre;
    window.VCA_KB_INDEX = undefined;     // held here only while it is in use
    return PRE.data;
  }
  function requestPrebuilt(done) {
    PRE.state = 'loading';
    PRE.why = 'on its way';
    var over = false, timer = null;
    var finish = function (why) {
      if (over) { window.VCA_KB_INDEX = undefined; return; }   // late: not used
      over = true;
      if (timer) window.clearTimeout(timer);
      if (why) PRE.why = why;
      PRE.state = 'done';
      done();
    };
    var doc = window.document;
    if (window.VCA_KB_INDEX || !doc || !doc.createElement || !doc.head) { finish(); return; }
    try {
      var el = doc.createElement('script');
      el.src = stamped(INDEX_FILE);
      el.async = true;
      el.onload = function () { finish(); };
      el.onerror = function () { finish('built here: the file is missing or failed to load'); };
      timer = window.setTimeout(function () { finish('built here: the file took longer than ' + (FETCH_WAIT_MS / 1000) + ' seconds'); }, FETCH_WAIT_MS);
      doc.head.appendChild(el);
    } catch (err) { finish('built here: the file could not be requested (' + err.message + ')'); }
  }
  // For tools/build_index.js: the index built here from the export, as the
  // file holds it. And how the current index was made, for the harness.
  function indexExport() {
    var b = indexBuilder(null);
    b.step(null);
    return encodeIndex(b.result());
  }
  function indexInfo() {
    return { built: !!IX, prebuilt: !!(IX && IX.prebuilt), why: PRE.why, ms: IX ? IX.ms : null,
      state: IX ? 'ready' : building ? 'building' : PRE.state };
  }

  /* ---------- the re-ranker (D-051, "B′") ---------- */

  // The words find the results and score them (query(), below). A fixed
  // linear model then re-orders the first twenty, from 69 features of each:
  // how its words matched, how it scored against its neighbours, what kind
  // of thing it is, the question's form, and the cosine between the
  // question and the result in a 48-dimension word space learned from the
  // Almanac's own text (latent semantic analysis; no outside model). It
  // was trained on three labelled sets, frozen, and met a blind set before
  // adoption (D-051). Its numbers come in js/kb-rank.js (GENERATED by
  // tools/build_rank.js from tools/rank/), fetched with the search index
  // when the reader shows they will search. Until it arrives, and on a
  // connection that asks to save data, search ranks by its words alone.
  // Results the model does not see (past the twentieth) keep their places.
  // Format 2 (D-057) carries the vectors in 8 bits with a scale per row;
  // format 1 (the float form) is still read, for a cached older file.
  var RANK_FILE = 'js/kb-rank.js', RANK_FORMATS = { 1: true, 2: true }, RANK_DEPTH = 20;
  var RANK = null, RANKING = { state: 'none', why: 'not requested' }, rankWaiters = [];
  function requestRank() {
    if (RANK || RANKING.state !== 'none') return;
    if (window.VCA_KB_RANK) { adoptRank(); return; }
    var slow = slowLink();
    if (slow) { RANKING.state = 'skipped'; RANKING.why = 'not fetched, ' + slow + ': search ranks by its words'; return; }
    var doc = window.document;
    if (!doc || !doc.createElement || !doc.head) { RANKING.state = 'skipped'; RANKING.why = 'no page to load it into'; return; }
    RANKING.state = 'loading';
    RANKING.why = 'on its way';
    try {
      var el = doc.createElement('script');
      el.src = stamped(RANK_FILE);
      el.async = true;
      el.onload = function () { adoptRank(); };
      el.onerror = function () { RANKING.state = 'failed'; RANKING.why = 'the file is missing or failed to load: search ranks by its words'; rankWaiters = []; };
      doc.head.appendChild(el);
    } catch (err) { RANKING.state = 'failed'; RANKING.why = 'the file could not be requested (' + err.message + ')'; }
  }
  // Take the loaded file into use (the page's script tag calls this; tools
  // load the file themselves and call it). Returns whether it was adopted.
  function adoptRank() {
    if (RANK) return true;
    var R = window.VCA_KB_RANK;
    window.VCA_KB_RANK = undefined;
    var why = null;
    var W = null;
    if (!R || !RANK_FORMATS[R.format] || !R.model || !Array.isArray(R.vocab) || !Array.isArray(R.idf)) why = 'not a re-ranker file this page reads';
    else if (!(W = rankVectors(R))) why = 'its vectors do not agree with their size';
    else if (R.idf.length !== R.vocab.length) why = 'its vectors do not agree with their size';
    else if (R.model.names.length !== R.model.w.length) why = 'its model does not agree with its features';
    else if (R.model.cross) why = 'its model uses feature crosses, which this page does not make';
    if (why) {
      RANKING.state = 'failed';
      RANKING.why = why + ': search ranks by its words';
      rankWaiters = [];
      return false;
    }
    var ix = new Map();
    R.vocab.forEach(function (w, j) { ix.set(w, j); });
    RANK = { model: R.model, k: R.k, ix: ix, idf: R.idf, W: W, docs: new Map(), askSets: new Map(), q: null, qv: null };
    RANKING.state = 'ready';
    RANKING.why = 'adopted';
    var list = rankWaiters;
    rankWaiters = [];
    list.forEach(function (fn) { try { fn(); } catch (err) { if (window.console) window.console.error(err); } });
    return true;
  }
  // The vectors as 32-bit floats, the ones the blind test used; null if the
  // file's numbers do not agree with its size.
  function rankVectors(R) {
    var n = R.vocab.length * R.k, W, i;
    if (R.format === 1) {
      if (!Array.isArray(R.W) || R.W.length !== n) return null;
      W = new Float32Array(n);
      for (i = 0; i < n; i++) W[i] = R.W[i] / R.scale;
      return W;
    }
    var q = rankBase64(R.q64), s = rankBase64(R.scale64);
    if (!q || !s || q.length !== n || s.length !== R.vocab.length * 4) return null;
    var sv = new DataView(s.buffer), k = R.k;
    W = new Float32Array(n);
    for (var r = 0; r < R.vocab.length; r++) {
      var sc = sv.getFloat32(r * 4, true);
      for (var j = 0; j < k; j++) { var b = q[r * k + j]; W[r * k + j] = (b > 127 ? b - 256 : b) * sc; }
    }
    return W;
  }
  // Base64 to bytes, without relying on atob (tools/ask.js runs this too).
  function rankBase64(str) {
    if (typeof str !== 'string' || str.length % 4) return null;
    var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', map = {}, i;
    for (i = 0; i < 64; i++) map[A.charAt(i)] = i;
    var pad = str.charAt(str.length - 1) === '=' ? (str.charAt(str.length - 2) === '=' ? 2 : 1) : 0;
    var out = new Uint8Array(str.length / 4 * 3 - pad), o = 0;
    for (i = 0; i < str.length; i += 4) {
      var a = map[str.charAt(i)], b = map[str.charAt(i + 1)], c = map[str.charAt(i + 2)], d = map[str.charAt(i + 3)];
      if (a === undefined || b === undefined) return null;
      var v = (a << 18) | (b << 12) | ((c || 0) << 6) | (d || 0);
      out[o++] = (v >> 16) & 255;
      if (o < out.length) out[o++] = (v >> 8) & 255;
      if (o < out.length) out[o++] = v & 255;
    }
    return out;
  }
  function rankInfo() { return { state: RANKING.state, why: RANKING.why, ready: !!RANK }; }
  // Call fn once the re-ranker is in use (now, if it is); never, if it is
  // not coming.
  function whenRankReady(fn) {
    if (RANK) { fn(); return; }
    if (RANKING.state === 'loading' || RANKING.state === 'none') rankWaiters.push(fn);
  }

  // A text as counts of the stems the word space knows, in order of first
  // appearance; its vector is the idf-weighted sum, made unit length.
  function rankBag(text) {
    var m = new Map();
    words(text).forEach(function (w) { var i = RANK.ix.get(w.s); if (i !== undefined) m.set(i, (m.get(i) || 0) + 1); });
    return m;
  }
  function rankEmbed(m) {
    var k = RANK.k, W = RANK.W, v = new Float64Array(k), any = false;
    m.forEach(function (tf, i) {
      var wt = (1 + Math.log(tf)) * RANK.idf[i];
      for (var r = 0; r < k; r++) v[r] += wt * W[i * k + r];
      any = true;
    });
    if (!any) return null;
    var n = 0;
    for (var r2 = 0; r2 < k; r2++) n += v[r2] * v[r2];
    n = Math.sqrt(n) || 1;
    for (var r3 = 0; r3 < k; r3++) v[r3] /= n;
    return v;
  }
  // A note is its text, detail and asks; an entry its name, aliases and
  // summary. Other kinds have no vector.
  function rankDocVec(kind, key) {
    var id = kind + ' ' + key;
    if (RANK.docs.has(id)) return RANK.docs.get(id);
    var v = null;
    if (kind === 'claim') {
      var c = claimByKey.get(key);
      if (c) v = rankEmbed(rankBag([c.text, c.detail || ''].concat(c.asks || []).join(' ')));
    } else if (kind === 'entity') {
      var e = entByKey.get(key);
      if (e) v = rankEmbed(rankBag([e.name].concat(e.aliases || [], [e.summary || '']).join(' ')));
    }
    RANK.docs.set(id, v);
    return v;
  }
  // The cosine of the question and a result, to four places, or null.
  function rankCos(q, kind, key) {
    if (RANK.q !== q) { RANK.q = q; RANK.qv = rankEmbed(rankBag(q)); }
    var qv = RANK.qv, dv = rankDocVec(kind, key);
    if (!qv || !dv) return null;
    var d = 0;
    for (var r = 0; r < RANK.k; r++) d += qv[r] * dv[r];
    return Math.round(d * 1e4) / 1e4;
  }
  // A note's asks as stem lists (as the index builder makes them).
  function rankAskSets(key) {
    if (RANK.askSets.has(key)) return RANK.askSets.get(key);
    var c = claimByKey.get(key), sets = null;
    if (c && c.asks && c.asks.length) sets = c.asks.map(function (a) { return words(a).map(function (x) { return x.s; }); }).filter(function (ws) { return ws.length; });
    RANK.askSets.set(key, sets);
    return sets;
  }
  // One of the note's asks says what the reader said: that single ask holds
  // most of the question's weight and the question most of the ask (the
  // test query() applies when ASK_PHRASE is on; here only as a feature).
  function rankAskFit(sets, T, nT, impTotal) {
    for (var ai = 0; ai < sets.length; ai++) {
      var aw = sets[ai], aImp = 0, aGot = Object.create(null), aN = 0;
      for (var at = 0; at < nT; at++) {
        if (!T[at].cover) continue;
        var inAsk = false;
        for (var aa = 0; aa < T[at].alts.length; aa++) {
          var parts = T[at].alts[aa].s.split(' '), all = true;
          for (var ap = 0; ap < parts.length; ap++) if (aw.indexOf(parts[ap]) < 0) { all = false; break; }
          if (all) { inAsk = true; parts.forEach(function (x) { if (!aGot[x]) { aGot[x] = true; aN++; } }); break; }
        }
        if (inAsk) aImp += T[at].cover;
      }
      if (impTotal && aImp / impTotal >= ASK_FIT_Q && aN / aw.length >= ASK_FIT_A) return true;
    }
    return false;
  }
  var RANK_STEMS = new Map();
  function rankStems(key, text) {
    var k = key + '|' + text.length;
    var s = RANK_STEMS.get(k);
    if (!s) { s = new Set(words(text).map(function (x) { return x.s; })); RANK_STEMS.set(k, s); }
    return s;
  }
  // The share of the question's weight (shown terms) that a set of stems holds.
  function rankCover(T, nShown, imp, set) {
    if (!imp) return 0;
    var got = 0;
    for (var i = 0; i < nShown; i++) {
      var t = T[i];
      if (!t.cover) continue;
      for (var a = 0; a < t.alts.length; a++) {
        var parts = t.alts[a].s.split(' '), all = true;
        for (var p = 0; p < parts.length; p++) if (!set.has(parts[p])) { all = false; break; }
        if (all) { got += t.cover; break; }
      }
    }
    return got / imp;
  }
  var RANK_CLAIM_KIND = { fact: 'fact', mechanic: 'mechanic', tip: 'tip', warning: 'warning', bug: 'bug', 'open-question': 'open', recommendation: 'advice', strategy: 'advice', 'hidden-feature': 'hidden', meta: 'meta' };
  var RANK_STATUS = { confirmed: 'confirmed', reported: 'reported', anecdotal: 'anecdotal', disputed: 'disputed' };
  var RANK_ENTITY_TYPE = { location: 'place', region: 'place', mission: 'mission', chapter: 'mission', activity: 'activity', vehicle: 'thing', weapon: 'thing', gear: 'thing', item: 'thing', collectible: 'thing', 'collectible-set': 'thing', character: 'person', group: 'person', term: 'term', control: 'control', setting: 'control', system: 'control', app: 'control', cheat: 'control' };
  // The features of the first twenty results, as the model was trained on
  // them (the trainer's names; a feature the model has no weight for is
  // made and not used).
  function rankFeatures(q, P, T, nT, nShown, impTotal, hits, stemOf, opts) {
    var nq = norm(q), raw = nq.split(' ').filter(Boolean);
    var form = {
      how: /^\s*how\b/.test(nq) ? 1 : 0,
      why: /^\s*why\b/.test(nq) ? 1 : 0,
      can: /^\s*(can|could|is there|are there|is it possible|does|do|did|will|would|has|have)\b/.test(nq) ? 1 : 0,
      where: /\bwhere\b/.test(nq) ? 1 : 0,
      best: /\b(best|which|worth|should|better|fastest|cheapest|good)\b/.test(nq) ? 1 : 0,
      what: /^\s*(what|who|whats)\b/.test(nq) ? 1 : 0,
      when: P.intent.when ? 1 : 0,
      count: P.intent.count ? 1 : 0,
      fault: FAULT_TEXT.test(' ' + nq + ' ') ? 1 : 0,
      bare: P.natural ? 0 : 1
    };
    var top = hits.length ? hits[0].score : 1;
    var n = Math.min(hits.length, RANK_DEPTH);
    // pairs of the reader's words with one stop word in them ("show off")
    var spairs = [];
    for (var r = 0; r + 1 < raw.length; r++) {
      var sa = !!STOP[raw[r]], sb = !!STOP[raw[r + 1]];
      if ((sa || sb) && !(sa && sb) && raw[r].length > 1 && raw[r + 1].length > 1) spairs.push(' ' + raw[r] + ' ' + raw[r + 1] + ' ');
    }
    for (var i = 0; i < n; i++) {
      var h = hits[i], d = h._d;
      if (d === undefined) { if (!IX._rankIx) { IX._rankIx = new Map(); IX.docs.forEach(function (dd, ii) { IX._rankIx.set(dd.kind + ' ' + dd.key, ii); }); } d = IX._rankIx.get(h.kind + ' ' + h.key); }
      if (d === undefined) continue;
      var doc = IX.docs[d], f = {}, k = h.kind;
      var prev = i ? hits[i - 1] : null, next = hits[i + 1] || null;
      var sets = k === 'claim' ? rankAskSets(h.key) : null;
      f.lscore = Math.log(1 + h.score); f.rinv = 1 / (i + 1); f.rel = h.score / (top || 1);
      f.gap = next ? (h.score - next.score) / (top || 1) : 0;
      var same = function (o) { return o && (o.raw !== undefined && h.raw !== undefined && o.score === h.score ? Math.abs(o.raw - h.raw) <= 1e-9 * Math.max(1, Math.abs(h.raw)) : o.score === h.score); };
      f.tie = same(next) || same(prev) ? 1 : 0;
      var vc = rankCos(q, k, h.key);
      f.vcos = vc === null ? 0 : vc; f.vhas = vc === null ? 0 : 1;
      f.cov = h.cov; f.prior = doc.prior;
      f.named = h.named ? 1 : 0; f.exact = h.exact ? 1 : 0; f.nprec = h._np || 0;
      f.fit = sets && h._nm >= 2 && rankAskFit(sets, T, nT, impTotal) ? 1 : 0;
      var nm = h.matched.length || 1, via = { exact: 0, prefix: 0, synonym: 0, typo: 0, alias: 0, phrase: 0 };
      h.matched.forEach(function (ti) { var v = h.via[ti]; if (via[v] !== undefined) via[v]++; });
      for (var vk in via) f['via_' + vk] = via[vk] / nm;
      // the share of the question found only through the note's asks
      var ao = 0;
      if (doc.askOnly) for (var mi = 0; mi < h.matched.length; mi++) { var ti2 = h.matched[mi]; if (doc.askOnly.has(stemOf[ti2][d])) ao += T[ti2].cover; }
      f.askOnlyCov = impTotal ? ao / impTotal : 0;
      // the best single ask
      var bsa = 0, nA = 0;
      if (sets) { nA = sets.length; for (var ai = 0; ai < sets.length; ai++) { var cv = rankCover(T, nShown, impTotal, new Set(sets[ai])); if (cv > bsa) bsa = cv; } }
      f.bestAsk = bsa; f.nAsks = Math.log(1 + nA);
      // the question's words side by side, as in the result
      var bh = 0, bn = 0;
      for (var pi = 0; pi + 1 < nShown; pi++) {
        bn++;
        var hit2 = false;
        for (var a1 = 0; a1 < T[pi].alts.length && !hit2; a1++) for (var a2 = 0; a2 < T[pi + 1].alts.length && !hit2; a2++) if (doc.bi.has(T[pi].alts[a1].s + ' ' + T[pi + 1].alts[a2].s)) hit2 = true;
        if (hit2) bh++;
      }
      f.phrase = bn ? bh / bn : 0;
      f.k_entity = k === 'entity' ? 1 : 0; f.k_claim = k === 'claim' ? 1 : 0; f.k_page = k === 'page' ? 1 : 0;
      f.k_guide = k === 'guide' || k === 'checklist' ? 1 : 0; f.k_source = k === 'source' ? 1 : 0; f.k_dispute = k === 'dispute' ? 1 : 0;
      f.textCov = 0; f.detailCov = 0; f.nameCov = 0; f.nameTaken = 0; f.stopPhrase = 0;
      f.ch_in = 0; f.ch_past = 0; f.ch_ahead = 0;
      ['fact', 'mechanic', 'tip', 'warning', 'bug', 'open', 'advice', 'hidden', 'meta', 'other'].forEach(function (x) { f['c_' + x] = 0; });
      ['confirmed', 'reported', 'anecdotal', 'disputed', 'weak'].forEach(function (x) { f['s_' + x] = 0; });
      ['place', 'mission', 'activity', 'thing', 'person', 'term', 'control', 'other'].forEach(function (x) { f['e_' + x] = 0; });
      var hay = '';
      if (k === 'claim') {
        var c = claimByKey.get(h.key);
        if (c) {
          f.textCov = rankCover(T, nShown, impTotal, rankStems('t ' + c.key, c.text || ''));
          f.detailCov = c.detail ? rankCover(T, nShown, impTotal, rankStems('d ' + c.key, c.detail)) : 0;
          var en = (c.entities || []).map(function (ek) { var e = entByKey.get(ek); return e ? e.name : ''; }).join(' ');
          if (en) {
            var ens = rankStems('n ' + c.key, en), ts = rankStems('t ' + c.key, c.text || ''), rest = new Set();
            ts.forEach(function (s) { if (!ens.has(s)) rest.add(s); });
            f.nameTaken = Math.max(0, f.textCov - rankCover(T, nShown, impTotal, rest));
          }
          f['c_' + (RANK_CLAIM_KIND[c.kind] || 'other')] = 1;
          f['s_' + (RANK_STATUS[c.status] || 'weak')] = 1;
          var here = opts.chapter;
          if (here >= 1 && here <= 5 && c.chapterFrom) {
            var cf = c.chapterFrom, ct = c.chapterTo || 5;
            if (cf <= here && ct >= here) f.ch_in = 1; else if (ct < here) f.ch_past = 1; else f.ch_ahead = 1;
          }
          hay = ' ' + norm([c.text, c.detail].concat(c.asks || []).join(' ')) + ' ';
        }
      } else if (k === 'entity') {
        var e2 = entByKey.get(h.key);
        if (e2) {
          f.nameCov = rankCover(T, nShown, impTotal, rankStems('en ' + e2.key, [e2.name].concat(e2.aliases || []).join(' ')));
          f.textCov = rankCover(T, nShown, impTotal, rankStems('es ' + e2.key, e2.summary || ''));
          f['e_' + (RANK_ENTITY_TYPE[e2.type] || 'other')] = 1;
          hay = ' ' + norm([e2.name, e2.summary].join(' ')) + ' ';
        }
      }
      if (hay) for (var sp = 0; sp < spairs.length; sp++) if (hay.indexOf(spairs[sp]) >= 0) { f.stopPhrase = 1; break; }
      for (var fk in form) f['q_' + fk] = form[fk];
      f.q_nterms = Math.log(1 + nShown);
      h.f = f;
    }
  }
  // Re-order the results that have features by the model's score; a result
  // without features keeps its place, and ties keep the words' order.
  function rankHits(q, P, T, nT, nShown, impTotal, hits, stemOf, opts) {
    rankFeatures(q, P, T, nT, nShown, impTotal, hits, stemOf, opts);
    var M = RANK.model, n = Math.min(hits.length, M.depth || RANK_DEPTH);
    var sc = [], slots = [];
    for (var i = 0; i < n; i++) {
      var f = hits[i].f;
      if (!f) continue;
      var s = 0;
      for (var j = 0; j < M.names.length; j++) s += M.w[j] * ((f[M.names[j]] || 0) - M.mean[j]) / M.sd[j];
      sc.push({ h: hits[i], s: s, i: i }); slots.push(i);
    }
    sc.sort(function (a, b) { return b.s - a.s || a.i - b.i; });
    for (var k2 = 0; k2 < sc.length; k2++) { hits[slots[k2]] = sc[k2].h; sc[k2].h.f = undefined; }
  }

  function sharedRoot(a, b) {
    var n = Math.min(a.length, b.length), i = 0;
    while (i < n && a.charAt(i) === b.charAt(i)) i++;
    return i;
  }

  function idf(s) {
    var p = IX.post.get(s);
    return p ? Math.log(1 + (IX.nDocs || IX.docs.length) / (IX.df ? IX.df.get(s) : p.length / 2)) : 0;
  }

  // Bounded edit distance with adjacent transpositions; > max returns max + 1.
  // A spelling fix is for a slip of the fingers, never for a real word the
  // Almanac does not use: "haunted", "expansion" and "furious" are left as
  // typed. A word with an English ending is taken as meant.
  var READS_AS_ENGLISH = /(ed|ous|ness|ful|less|ive|ity|ise|ize|ly|ship|hood)$/;
  function doubledFrom(a, b) {   // b is a with one letter doubled, or with one doubled letter single
    if (Math.abs(a.length - b.length) !== 1) return false;
    var lo = a.length < b.length ? a : b, hi = a.length < b.length ? b : a;
    for (var i = 0; i < hi.length; i++) if (hi.charAt(i) !== lo.charAt(i)) break;
    return i > 0 && hi.charAt(i) === hi.charAt(i - 1) && hi.slice(i + 1) === lo.slice(i) && READS_AS_ENGLISH.test(b);
  }
  // A contraction typed without its apostrophe is a word, not a slip:
  // "wasnt" was respelled "wants" and "hadnt" "hasnt" (round ten).
  var CONTRACTIONS = setOf(
    'wasnt werent isnt arent aint doesnt dont didnt cant couldnt wont wouldnt shouldnt mustnt neednt ' +
    'havent hasnt hadnt im ive id ill youre youve youd youll theyre theyve weve thats whats itll');
  // English words a spelling fix must never change (round seven): every
  // word of the US English word list that this search, at one slip, would
  // otherwise respell into a word of the Almanac ("hunger" is not "hunter",
  // "latter" is not "later"). Made by expanding the list with its suffix
  // rules and asking the engine to respell each word; 2371 words.
  // A word the Almanac starts using later may bring new near neighbours;
  // the list is then remade (search engineer report, round seven).
  //
  // Word list: SCOWL, via the en_US Hunspell dictionary.
  // Copyright 2000-2018 by Kevin Atkinson. Permission to use, copy, modify,
  // distribute and sell these word lists, the associated scripts, the output
  // created from the scripts, and its documentation for any purpose is hereby
  // granted without fee, provided that the above copyright notice appears in
  // all copies and that both that copyright notice and this permission notice
  // appear in supporting documentation. Kevin Atkinson makes no
  // representations about the suitability of this array for any purpose. It
  // is provided "as is" without express or implied warranty.
  var ENGLISH = setOf(
    'abide abides abiding aches aching acorn acorns acquit acquits acquitting acres acrid adder adders ' +
    'addiction addictions addling adhere adheres adhering adios adman adware adzes aeries afire aground ' +
    'ailing aloes aloha alohas alpine alpines alright alums amble ambler amblers ambles ambling anger ' +
    'angering angers anteing antes anther anthers antis antler antlers apexes apologies apology applies ' +
    'apses argent arias armrest armrests arrant arsing artiest arums ashier aside asides assents asserts ' +
    'auction auctioning auctions auntie avert averting averts avian axles baaing babes backslash ' +
    'backslashes bacon badman bairn bairns bakes baking baldies balding balds baldy baler balers balking ' +
    'balks ballet ballets balms barbies barer barfing barfs barley baron barons barter bartering barters ' +
    'baser basil baster basters batman battier bauds bawling bawls beading beads beaker beakers beaming ' +
    'beams beaning beans beaus bedhead bedheads beery beets begat beguine beguines begum begums being ' +
    'beings belies bellow bellowing bellows belying bents berate berates berating beset betake betakes ' +
    'betaking beware bewares bewaring biases biasing bicker bickering bickers bidding biers bilker ' +
    'bilkers bilking bilks binding bindings binds blagging blags blamer bland blank blanker blanking ' +
    'blanks blare blares blaring blats bleak blear bleat bleating bleats bleep bleeping bleeps blench ' +
    'blenches blenching blend blending blends blight blighting blights blintz blintze blintzes bloat ' +
    'bloating bloats blobbing blobs bloke blokes bloomer bloomers blotch blotches blotching blots ' +
    'blotting bluer bluff bluffing bluffs blush blushes blushing boarder boarders boast boaster boasters ' +
    'boasting boasts bodge bodges bodging bogon bolder bonce bonces boogie boogieing boogies booing ' +
    'boonies boors boozer boozers borer borers boron bosom bosoms botcher botchers bother bothering ' +
    'bothers bowel bowing bowmen boxer boxers brads braes bragging brags braises braising brasher brats ' +
    'braver braying brays breach breaches breaching breadth breadths bream breams breast breasting ' +
    'breasts bridle bridles bridling brier briers briny brocade brocades brocading brogan brogans broom ' +
    'brooms brunch brunches brunching brunt buckeye buckeyes bugler buglers bulky bumpier buoying buoys ' +
    'burbs burgher burghers buries burka burls burying bushwhack bushwhacking bushwhacks bushy byres ' +
    'byroad byroads cadge cadre cadres cakes caking calking calks calla callouses callousing calve camber ' +
    'cambering cambers camel camels campier canape canapes candler candlers canine canines canon canons ' +
    'canst canter cantering canters canton cantons caper capering capers capos carat carats cardies carer ' +
    'carers caret caries carnal carol caroling carols carpi carrel carrels cartons caster casters cation ' +
    'cations catting causal cawing cayuse cayuses cease ceases ceasing chads chafe chafes chaffing ' +
    'chafing chalky champers chancel chancels chant chanting chants chaos chaplet chaplets chard charger ' +
    'chargers charlies chary chaster chattier cheery chefs chicle chink chinking chinks chits choppier ' +
    'choral chorale chorales chorals chord chowing chows chute chutes cirrus clamming clamp clamping ' +
    'clamps clams clans clash clashes clashing clasp cleat cleats clits clods clopping clops clover ' +
    'clovers clunkier coach coaches coaching coaling coals coeds coffer cohos collate collates collating ' +
    'colon colones colons comer comers compere comperes compering compliant condor congest congesting ' +
    'congests conic conics contuse contuses contusing contusion contusions cooing cooker cookers coolie ' +
    'coons cooper coopering coopers cooping coops corer corers corms cornet cornets cornier corral ' +
    'corrals cosine cosines cosmic cosmos cotes could courtier courtiers covet coveting covets coxes ' +
    'coxing crags cramp cramping cramps crape crapes crapping craps crave craves craving cravings ' +
    'crawlier crays creak creaking creaks creel creels crepe crepes crispier croak croaking croaks ' +
    'croquette croquettes croup crustal cruxes cunts curate curates curating curbing curbs curds cures ' +
    'curies curing curter cusses cussing cuter czars daces daemon daemons dafter damming dander darer ' +
    'darers darling darlings dater daters daubing daubs daunt daunting daunts dazes dazing deader deadest ' +
    'deafer deafest dearth dearths deaves decade decades decal decals defecate defecates defecating ' +
    'defect defecting defector defectors defects deffer defiant defter deign deigning deigns delis delude ' +
    'deludes deluding delver delvers denies denser denting dents denying deprives depriving derivable ' +
    'dessert desserts diaries diary dickey dikes diking dimer dines dining dinker dirge dirges ditties ' +
    'ditty dogie donor donors dooming dooms dopes doping dories doses dosing doves downfall downfalls ' +
    'drabs draftier drays dread dreading dreads dressier drier driers droll drown drowning drownings ' +
    'drowns drubbing drubbings drubs drupe drupes ducal dueling duelings duels duets dunes duress durst ' +
    'durum dustier dusty earthier elate elates elating ellipse ellipses emoticon emoticons entree entrees ' +
    'erase erases erasing ester esters ether excerpt excerpting excerpts excite excites exciting exert ' +
    'exerting exerts expanse expanses expedience expediences facet faille fainer fakir fakirs farce ' +
    'fatten fattening fattens fauns faves faxes faxing fearing fears feast feaster feasters feasting ' +
    'feasts fella fests fetes fiats fiber fibers fiddlier fiend fiends fifes fifties fifty filer filers ' +
    'finesse finesses finessing finial finials firth firths fixer fixers flail flailing flails flair ' +
    'flairs flake flakes flaking flambes flange flanges flare flares flaring flavor flavoring flavorings ' +
    'flavors flaying flays fleet fleeting fleets flexes flexing flits flitting floes flogging floggings ' +
    'flogs flounder floundering flounders fluent flues flunk flunking flunks flurries flurry flurrying ' +
    'foaming foams fogies foist foisting foists fonder fonts forage forages foraging fording fords fores ' +
    'forger forgers forums foyer foyers frail frats fraying frays freedman freshmen frets fretting fries ' +
    'fright frighting frights frill frills fritz froth frothing froths frying fugal fugue fugues fumes ' +
    'fuming furling furls gable gables gales gallon gallons gamboling gamete gametes gamier gantlet ' +
    'gantlets garbage garbing garbs garner garnering garners gassy gauche gauze gelid geneses genome ' +
    'genomes geode geodes ghats gibes gibing gillies gilts girding girds girting girts glade glades glads ' +
    'glance glances glancing glaze glazes glazing gnats gofer gofers goofing goofs gosling goslings grams ' +
    'granter granters grate grater graters grates gratin grating gratings gratins graze grazes grazing ' +
    'groper gropers grower growers grunge grunges guild guilds guile guises habituate habituates ' +
    'habituating hafts haler hales haling halting halts halve halves halving hammier hardier hardiest ' +
    'harem harems hares haring harking harks hashes hashing hater haters hatreds hatting haulier hauliers ' +
    'haying hayseeds header headers headpin headpins heaver heavers hedger hedgers heirs helix herder ' +
    'herders herding herds herpes hieing hinge hinges hinging hings hither hoard hoarder hoarders ' +
    'hoarding hoardings hoards hoarse hoeing hoers hoggish hoist hoisting hoists hokes hoking homey ' +
    'homeys hones honing hoofing hoofs hooting hoots hoover hoovering hoovers hopping horas hoses hosing ' +
    'hostel hosteling hostels hotpot hotpots hugging hunger hungering hungers hyperlink hyperlinking ' +
    'hyperlinks immobilizer immobilizers immoral impute imputes imputing inane incest inert inferior ' +
    'inferiors infest infesting infests ingest ingesting ingests intestate inure inures inuring invitee ' +
    'invitees irking jades jading jammier jarring jelling jells jokey jowls joying judgment judgments ' +
    'jumble jumbles jumbling keeling keels kelvin kelvins ketone ketones kikes kines knits knitting krill ' +
    'laddies lades lading ladings lager lagers lamas lames laming lancer lancers larch larches larder ' +
    'larders larding lards lardy laser lasers lather lathering lathers latrine latrines latter laves ' +
    'laving laxer lazes lazier lazing learner learners leaser leasers leaver leavers leering leers lefter ' +
    'lemon lemons levier leviers lewder lexis liege lieges liens lifer lifers liker lilting lilts limes ' +
    'limier liming lineman lings liter liters livable loafer loafers loafing loafs lobes locket lockets ' +
    'locos loins lolcat lolcats loner loners looming looms lopes loping lopping loris loser losers ' +
    'lounger loungers louring lours louse louses lousing louver louvers lunch lunches lunching lutes ' +
    'lyres maces macing maiming maims mamas manga manger mangers manky manna manta mantas mantes marge ' +
    'margin margins marlin marlins marrieds maser masers masker maskers massif massifs mates mating ' +
    'matins matrices mauling mauls mayst meanies meany medial medication medications melding melds ' +
    'mercies mercy methane metier metiers mewling mewls miens milking milks mince minces mincing minis ' +
    'minks minster minsters minuet minuets minxes mires miring misdeeds mistier miter mitering miters ' +
    'mixer mixers moaning moans moats mobster mobsters modalities moiling moils moire moist moister ' +
    'molting molts monkey monkeying monkeys monks moods moron morons morose mosey moseying moseys moshes ' +
    'motes motif motifs motto mottoes moues mourn mourning mourns mover movers mowing muddier muses ' +
    'musing musings muter neaps neater neatest nether newts nickle nickles niffy nippier noose nosher ' +
    'noshers noshes noshing notch notches notching nudes oaring odder offend offending offends orate ' +
    'orates orating ounce ounces ouster ousters outdid outfight outfighting outfights overate overbear ' +
    'overbearing overbears overplay overplaying overplays overrate overrates overrating pacer pacers ' +
    'pacier packet packets pager pagers pails palate palates paler palmier palsies palsy palsying pampas ' +
    'pamper pampering pampers panes pantos parch parches parching parities parka parkour parole paroles ' +
    'paroling parries parry parrying parson parsons pasta pates patron patrons patties patty paunch ' +
    'paunches pauper paupers paves paving pavings payable pealing peals peeking peeks peeling peelings ' +
    'peels peeping peeps pence peptic peptics petty pewee pewees phage phages phials phrase phrases ' +
    'phrasing phrasings piazza piazzas piing piker pikers pikes piking pilaster pilasters pints piper ' +
    'pipers pitting plaice plaid plaids plaint plaints planer planers planet pleat pleating pleats pliant ' +
    'pliers plopping plops ploys plump plumper plumping plumps plunder plundering plunders plunk plunking ' +
    'plunks poets pointier poising ponce ponces poncing ponder pondering ponders pones poofs pooing ' +
    'poplar poplars poppa poppet poppets pores poring portiere portieres poser posers posies potter ' +
    'pottering potters pouffe pouffes pounce pounces pouncing pouring pourings pours pouting pouts poxes ' +
    'prate prater praters prates prating prats prawn prawning prawns predicable prefect prefects preform ' +
    'preforming preforms premix premixes premixing prevision previsions pricker prickers pride prides ' +
    'priding prier priers prigs primp primping primps prion prions prism privier priviest profane ' +
    'profanes profaning prong prongs prosper prospering prospers protean psalm psalms pubic pules puling ' +
    'pulping pulps pulse pulses pulsing purser pursers puttying pwning pyres quire quires quirt quirts ' +
    'quoit quoiting quoits quota rabid racier radon ragas raider raiders rakes raking rangier ransom ' +
    'ransoming ransoms ranter ranters raper rapers rapid rapids rapine raster rater raters ratter ratters ' +
    'raver ravers raves raving ravings readier reaming reams recon recons rector rectors recuse recuses ' +
    'recusing redact redacting redactor redactors redacts redcap redcaps redlining redye redyes reedy ' +
    'reefer reefers reeking reeks reeve reeving refection reflate reflates reflating reflation reflations ' +
    'refract refracting refracts regal regaling reline relines relining renal repel repels requite ' +
    'requites requiting reseal resits retain retaining retains retard retarding retards revel reveling ' +
    'revelings revels reverence reverences reverencing ricer ricers rices ricing rifer riffle riles ' +
    'riling rinsing riser risers rives rivet riveting rivets riviera rivieras riving roans roarer roarers ' +
    'roaster roasters rocker rockers roger rogering rogers roister roistering roisters roods rooter ' +
    'rooters rotund rouse roust roves roving rubes ruble rubles rugby ruing rumple rumples rumpling ' +
    'runnier ruses sable sables sabra sabras sachem sachems sacking sackings sacks sacra sades safer ' +
    'sagas sager sages sallow sallower salver salvers saner sapper sappers saran sashes satay sates satin ' +
    'sating satire satires satrap satraps saucier scabbing scabs scads scald scandal scandals scats ' +
    'scatting schema scion scions scoffing scone scones scour scouring scours scraper scrapers screeds ' +
    'scumming scums scurf seaweeds sedate sedates sedating seeder seeders seeding seeds seedy seeking ' +
    'seeks seeping seeps seers seethe seethes seething seine seines seining seizes seizing selves semen ' +
    'semis sentient sepal sepals sewing shadier shalt shandies shandy sharer sharers shave shaver shavers ' +
    'shaves shaving shavings shear shearing shears sheen sheer sheering sheers sheller shies shiftier ' +
    'shingle shingles shingling shirr shirrs shogun shoguns shone shook showier shrift shtick shticks ' +
    'shuck shucking shucks shunning shuns shutout shutouts shyster shysters sickies sifter sifters ' +
    'sifting sifts sills silting silts simmer simmering simmers sines singer singers sires siring sises ' +
    'sitar sitars sixties sixty sizable skein skeins skewer skewering skewers skidding skids skimming ' +
    'skims skits skuas skulk skulking skulks slain slake slakes slaking slapping slaps slave slaver ' +
    'slavering slavers slaves slaving slice slicer slicers slices slicing slick slicking slicks slier ' +
    'slink slinking slinks slits slitting sliver slivering slivers sloes slogging slogs slumming slums ' +
    'slunk slurring slurs smack smacking smacks smear smearing smears smell smelling smells smogs smother ' +
    'smothering smothers smugger smuggest smurf smurfs snail snailing snails snappier snare snares ' +
    'snaring snark snarks sneakier snick snicking snicks snide snifter snifters snits snogging snogs ' +
    'snoot snoots snore snores snoring snort snorter snorters snorting snorts snots snuggest snugging ' +
    'snuggle snuggles snuggling snugs socking socks sodas soigne soiling soils solar solder soldering ' +
    'solders soles solider soling sonar sonars sooth soothe soother soothers soothes soothing soppy sores ' +
    'sorta sorter sorters sough soughing soughs souks souping soups sower sowers sowing spake spamming ' +
    'spams spatter spattering spatters spavin spaying spays speedier speller spellers spewer spewers ' +
    'spiffing spline splines spool spooling spools spoon spooning spoons sprain spraining sprains sprat ' +
    'sprats spume spumes spuming spunk spunks spurring spurs squad squads squall squalling squalls staid ' +
    'stalk stalking stalkings stalks stance stances staple staples stapling starer starers stark stater ' +
    'stdio steak steaks steamer steamers steeds steep steeping steeps stein steins stent stents stets ' +
    'stetting stimulate stimulates stimulating stimulation stink stinking stinks stoat stoats stoke ' +
    'stokes stoking stolid stonier stork storks strati stratus stray straying strays strep strop ' +
    'stropping strops strove stung sturdy sturgeon sturgeons suave suaver suede supine supper suppers ' +
    'suppler swabbing swabs swagging swags swanning swans swear swearing swears swede swedes sweller ' +
    'swigs swoon swooning swoons tabla tacker tackers taint tainting taints talker talkers talkies talky ' +
    'tallier talliers tames taming taxes taxing teaks tease teases teasing teats teeing teeming teems ' +
    'tench tenet terns terrapin terrapins terrine terrines terror thees thereat therm therms thickset ' +
    'thirties thirty thorax thoraxes thorn thorns thorough thrash thrashes thrashing thrashings threw ' +
    'thrust thrusting thrusts thugs tickler ticklers tilde tildes tiler tilers timbre timbres tines tinge ' +
    'tingeing tinges tinging tings tinniest tippling tirade tirades titan titans titch titches tittle ' +
    'toadies toady toadying toast toasting toasts toiler toilers tokes toking tolling tolls tonnes ' +
    'tootsies topic topical topics torso torsos totes toting totter tottering totters touting touts ' +
    'tracer tracers trance transmit transmits transmitting triad triads tribal trier triers trike trikes ' +
    'trill trilling trills trios tripos trons trough troughs trowel troweling trowels trowing trows troys ' +
    'trucker truckers truest trugs tryst trysting trysts tubas tuber tubers tufting tufts tugging turds ' +
    'turnkey turnkeys tusks twain tweeds twill twixt umber underflow unerring unfit unfits unfitting ' +
    'unison unlit unshakable uptight usher ushering ushers vales valid vamping vamps vapor vapors varlet ' +
    'varlets varnish varnishes varnishing velar verge verges verging verifies versification verso vetoes ' +
    'vetoing vials viking vikings viler viola violas vireo vireos wader waders wafer wafers wafting wafts ' +
    'wages waging waifs wailing wails waist waists waken wakening wakens wales waling walkaway walkaways ' +
    'walleye walleyes waltzer waltzers wanker wankers wanking wanks warming warms washier waster wasters ' +
    'waver wavering wavers wavier weaning weans wearying weasel weaseling weasels wedding weddings weest ' +
    'wench wenches wharves wheal wheals wheelies whine whines whinge whingeing whinges whinging whining ' +
    'whirring whirs whisker whiskers whomever whopping whops wield wielding wields wight wights wildest ' +
    'winder winders windrow windrows winker winkers winking winks wiper wipers wires wiring wiser wises ' +
    'wisest wising witting wives wiving woken wolds wolves woodmen woofing woofs wordy worming worms ' +
    'wounder wreak wreaking wreaks wreath wreathe wreathes wreathing wreaths wright wrights wring ' +
    'wringing wrings writhe writhes writhing wroth xerox xterm yelping yelps ');
  // One letter apart: a key pressed next to the right one, a letter doubled,
  // dropped or swapped with its neighbour. Not "skill" for "still".
  var KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
  function keysTouch(a, b) {
    function at(c) { for (var r = 0; r < 3; r++) { var i = KEY_ROWS[r].indexOf(c); if (i >= 0) return [r, i]; } return null; }
    var p = at(a), q = at(b);
    if (!p || !q) return false;
    return Math.abs(p[0] - q[0]) <= 1 && Math.abs(p[1] - q[1] + (p[0] - q[0]) * 0.5) <= 1;
  }
  function likelySlip(a, b) {
    if (a.length === b.length) {
      var diff = [];
      for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
      // A vowel for a vowel makes another word ("skill", "skull"), not a slip.
      if (diff.length === 1) return keysTouch(a[diff[0]], b[diff[0]]) && !(/[aeiou]/.test(a[diff[0]]) && /[aeiou]/.test(b[diff[0]]));
      return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
    }
    // A letter dropped or added (not the first: checked above), and in a
    // short word not the last ("remake" is not "remark").
    var lo = a.length < b.length ? a : b, hi = a.length < b.length ? b : a, j = 0;
    while (j < lo.length && lo[j] === hi[j]) j++;
    return !(lo.length < 7 && j >= lo.length - 1);
  }
  function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev.push(j);
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      var best = i;
      for (j = 1; j <= b.length; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (prev2 && i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) v = Math.min(v, prev2[j - 2] + 1);
        cur.push(v);
        if (v < best) best = v;
      }
      if (best > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }

  var GAME_NAME = '(?:grand theft auto|gta)(?: ?(?:vi|6))?', GAME_HEAD = new RegExp('^ ' + GAME_NAME + ' (?!(?:iv|iii|ii|sa|vc|\\d+)\\b)'), GAME_TAIL = new RegExp(' ' + GAME_NAME + ' $');
  var GAME_NAMED = null;
  function gameNameOff(text) {
    if (!GAME_HEAD.test(text) && !GAME_TAIL.test(text)) return null;
    if (!GAME_NAMED) {
      GAME_NAMED = [];
      entList.forEach(function (e) {
        [e.name].concat(e.aliases || []).forEach(function (n) {
          if (/\bgta\b|grand theft auto/i.test(n)) GAME_NAMED.push(norm(n).split(' ').filter(Boolean));
        });
      });
    }
    var have = {}; text.split(' ').forEach(function (w) { if (w) have[w] = true; });
    if (GAME_NAMED.some(function (ws) { return ws.length > 1 && ws.every(function (w) { return have[w]; }); })) return null;
    var out = text, prev;
    do { prev = out; out = out.replace(GAME_HEAD, ' ').replace(GAME_TAIL, ' '); } while (out !== prev);
    return out.trim() ? out : null;
  }

  // The reader's words, as terms. Each term has alternatives: the word
  // itself, words it is the start of, synonyms, and (only when nothing else
  // matches) the nearest spelling in the index.
  function parse(q, here) {
    var text = ' ' + norm(q) + ' ';
    // "this chapter" is the reader's own, when the page says which that is
    // (opts.chapter, 1 to 5); nothing else about the reader reaches search.
    if (here >= 1 && here <= 5) {
      text = text.replace(/ (this|current|my) chapter /g, ' chapter ' + here + ' ');
      if (here < 5) text = text.replace(/ next chapter /g, ' chapter ' + (here + 1) + ' ');
    }
    var intent = { count: /\bhow (many|much)\b|\b(cost|costs|price|pay|pays|worth|limit|cap)\b/.test(text),
      // "when can I buy a garage": the note that gives the moment.
      when: /^\s*when\b|\bwhen (can|do|does|did|will|is|are|should|would)\b|\bhow (soon|early)\b|\bwhat chapter\b|\bwhich chapter\b/.test(text) };
    REWRITES.forEach(function (r) {
      var before = text;
      text = text.replace(r[0], r[1]);
      if (TRACE && text !== before) TRACE.push('rewrite\t' + (r[2] || String(r[0].source).replace(/^\\b\(\?:|\)\\b$|^\\b|\\b$/g, '')));
    });
    // One-letter words ("a", "i") count for nothing, here as in a phrase
    // row, so "keep a car" matches the row "keep a car".
    var raw = text.split(' ').filter(Boolean).map(function (w) { return CANON[w] || w; })
      .filter(function (w) { return w.length > 1 || /\d/.test(w); });
    var terms = [], ignored = [];

    var i = 0;
    while (i < raw.length) {
      var ph = null;
      for (var p = 0; p < IX.phrases.length && !ph; p++) {
        var pw = IX.phrases[p].words;
        if (pw.length && raw.slice(i, i + pw.length).join(' ') === pw.join(' ')) ph = IX.phrases[p];
      }
      if (ph) {
        if (TRACE) TRACE.push('phrase\t' + ph.text);
        terms.push({ surface: ph.text, stem: ph.alts[0], phrase: ph.alts });
        i += ph.words.length;
        continue;
      }
      var w = raw[i++];
      if (w.length === 1 && !/\d/.test(w)) continue;
      if (STOP[w]) { ignored.push(w); continue; }
      terms.push({ surface: w, stem: stem(w) });
    }
    if (!terms.length && ignored.length) {
      ignored.forEach(function (w) { terms.push({ surface: w, stem: stem(w) }); });
      ignored = [];
    }
    var seen = {};
    terms = terms.filter(function (t) { if (seen[t.stem]) return false; seen[t.stem] = true; return true; });

    // A run of the reader's words that is exactly one entry's name or alias
    // also matches the entry's other names (longest run first; a run of one
    // word only when the word is long enough to be a name, not a common word).
    if (IX.aliasOf && IX.aliasOf.size) {
      for (var ai = 0; ai < terms.length; ai++) {
        for (var len = Math.min(4, terms.length - ai); len >= 1; len--) {
          var span = terms.slice(ai, ai + len);
          if (span.some(function (t) { return t.phrase || t.aliasAlts; })) continue;
          if (len === 1 && span[0].stem.length < ALIAS_SINGLE_MIN) continue;
          var hit = IX.aliasOf.get(span.map(function (t) { return t.stem; }).join(' '));
          if (!hit || !hit.key) continue;
          span.forEach(function (t) { t.aliasAlts = hit.others; });
          if (TRACE) TRACE.push('alias\t' + hit.key);
          ai += len - 1;
          break;
        }
      }
    }

    terms.forEach(function (t) {
      var alts = [], have = {};
      function add(s, q, how) {
        if (!IX.post.has(s)) return;
        if (have[s] !== undefined && alts[have[s]].q >= q) return;
        if (have[s] !== undefined) { alts[have[s]] = { s: s, q: q, how: how }; return; }
        have[s] = alts.length;
        alts.push({ s: s, q: q, how: how });
      }
      if (t.phrase) {
        t.phrase.forEach(function (s, k) { add(s, k === 0 ? 1 : 0.85, 'phrase'); });
      } else {
        add(t.stem, 1, 'exact');
        if (t.surface !== t.stem) add(t.surface, 1, 'exact');
      }
      var exact = alts.length > 0;
      // A word cut short ("kingp" → kingpin), or a longer form of a word
      // the stemmer does not fold ("register" → registration). Short words
      // only when they are not indexed themselves, so "car" never means "cardio".
      if (!t.phrase && !/^\d+$/.test(t.stem) && (exact ? t.stem.length >= 5 : t.stem.length >= 4)) {
        var pref = [], root = t.stem.length >= 7 ? t.stem.slice(0, 6) : null;
        for (var v = 0; v < IX.vocab.length; v++) {
          var cand = IX.vocab[v];
          if (cand.length > t.stem.length && cand.length <= t.stem.length + (exact ? 6 : 12) && cand.lastIndexOf(t.stem, 0) === 0) pref.push(cand);
          // A shared root of six letters or more, most of the shorter word:
          // register / registration, complete / completion, robbery / robber.
          else if (root && cand !== t.stem && cand.lastIndexOf(root, 0) === 0 && sharedRoot(t.stem, cand) >= Math.max(6, 0.75 * Math.min(t.stem.length, cand.length))) pref.push(cand);
        }
        pref.sort(function (a, b) { return a.length - b.length; }).slice(0, 24).forEach(function (cand) {
          var isPrefix = cand.lastIndexOf(t.stem, 0) === 0;
          add(cand, isPrefix ? Math.max(0.5, (exact ? 0.78 : 0.85) - 0.04 * (cand.length - t.stem.length)) : 0.72, 'prefix');
        });
      }
      (t.aliasAlts || []).forEach(function (s) { add(s, ALIAS_WEIGHT, 'alias'); });
      // The rows as written ("update", "updates"), not the stem they share.
      if (TRACE && !t.phrase && IX.synonyms.get(t.stem)) {
        Object.keys(SYNONYMS).forEach(function (k) { if (stem(k) === t.stem) TRACE.push('synonym\t' + k); });
      }
      (IX.synonyms.get(t.stem) || []).forEach(function (s) { add(s, 0.7, 'synonym'); });
      // A phrase's synonyms never bring back the words the phrase folded away
      // ("make money" does not match every "makes").
      if (t.phrase) t.phrase.forEach(function (ps) {
        (IX.synonyms.get(ps) || []).forEach(function (s) {
          if (t.surface.split(' ').map(stem).indexOf(s) < 0) add(s, 0.6, 'synonym');
        });
      });
      // A typo: nothing matched the word or its start; try the nearest
      // spellings of a word of five letters or more.
      t.typo = null;
      if (!exact && !t.phrase && !alts.some(function (a) { return a.how === 'prefix' || a.how === 'synonym'; }) && t.surface.length >= 5 && !/\d/.test(t.surface) && !ENGLISH[t.surface] && !CONTRACTIONS[t.surface]) {
        // A word with an English ending is taken as meant, unless it is one doubled letter from a word
        // the Almanac uses with the same ending ("corupted", "succesful").
        var engEnd = READS_AS_ENGLISH.test(t.surface);
        // One slip only: every correction readers needed in the banks is one
        // edit away, and two-edit fixes turned real words into others
        // (blackjack → backpack).
        var max = 1, best = max + 1, found = [];
        for (var x = 0; x < IX.vocab.length; x++) {
          var c2 = IX.vocab[x];
          if (Math.abs(c2.length - t.stem.length) > max || /\d/.test(c2)) continue;
          if (c2.charAt(0) !== t.stem.charAt(0)) continue;
          var dist = editDistance(t.stem, c2, max);
          if (engEnd && !doubledFrom(t.surface, IX.surface.get(c2) || c2)) continue;
          if (dist === 1 && !likelySlip(t.stem, c2)) {
            // The words as typed may show the slip the stems hide ("vehicel").
            // (Its fuller forms only as a swap of two letters: "vehicel".)
            var forms = [IX.surface.get(c2) || c2, c2], swaps = [c2 + 'e', c2 + 's'];
            if (!forms.some(function (sf) {
              return (sf.length === t.surface.length || editDistance(t.surface, sf, 1) <= 1) && likelySlip(t.surface, sf);
            }) && !swaps.some(function (sf) { return sf.length === t.surface.length && likelySlip(t.surface, sf); })) continue;
          }
          if (dist < best) { best = dist; found = [c2]; } else if (dist === best && dist <= max) found.push(c2);
        }
        if (best <= max) {
          found.sort(function (a, b) { return idf(a) - idf(b); }).slice(0, 3).forEach(function (s) { add(s, 0.62, 'typo'); });
          var top = found[0];
          t.typo = top ? (IX.surface.get(top) || top) : null;
        }
      }
      t.alts = alts;
      t.imp = exact ? idf(alts[0].s) : (alts.length ? Math.max.apply(null, alts.map(function (a) { return idf(a.s) * a.q; })) : Math.log(1 + (IX.nDocs || IX.docs.length)));
      // A rare synonym must not outweigh the word the reader typed: no
      // alternative counts as rarer than the word itself.
      alts.forEach(function (a) { a.w = Math.min(idf(a.s), exact ? t.imp : idf(a.s)) * a.q; });
      // Words that carry little of a question ("need", "best", "way") still
      // score, but a result does not have to contain them.
      // Matched on the word as typed: "wanted" (a wanted level) is not "want".
      if (WEAK[t.surface]) { t.imp *= 0.3; t.weak = true; }
    });
    var natural = ignored.length >= 2 || /^\s*(what|where|how|when|which|who|why|is|are|can|do|does|should)\b/.test(norm(q));
    return { terms: terms, ignored: ignored, intent: intent, natural: natural };
  }

  var LISTS_BY = null;
  function query(q, opts) {
    var pluralAsked;
    opts = opts || {};
    index();
    // The game's own name at the start or end of a question ("sedans gta 6", "gta 6 heists") says nothing
    // a page does not: every page is about the game. Its words were already no terms, but the re-ranker
    // read them in the question's text, and the per-car notes whose asks end in it won their ties
    // ("sedans gta 6" put the Albany Emperor above the Sedans note). Never the digit alone, never when it
    // is the whole question, never when it is part of a name the Almanac holds ("GTA Online", "GTA+").
    var bare = gameNameOff(' ' + norm(q) + ' ');
    if (bare !== null) q = bare.trim();
    // The page's edge test (D-080): whether a link may be drawn for the reader. The store asks it and
    // knows nothing of the reader itself. Asked once a link, for this query.
    var edgeOk = typeof opts.edgeOpen === 'function' ? opts.edgeOpen : null, edgeSeen = Object.create(null);
    var edgeOpenRef = function (key, ref) {
      var id = key + ' ' + ref;
      if (id in edgeSeen) return edgeSeen[id];
      var e = entByKey.get(key), far = ref.slice(2), dir = ref.charAt(0), ok = false;
      if (e) (dir === 'o' ? e.out : e.in).forEach(function (r) { if (!ok && (dir === 'o' ? r.to : r.from) === far && edgeOk(r, e)) ok = true; });
      return (edgeSeen[id] = ok);
    };
    var P = parse(q, opts.chapter);
    var T = P.terms, nT = T.length, N = IX.docs.length;
    var empty = { q: q, terms: [], hits: [], mode: 'none', missing: [], corrected: [], ignored: P.ignored };
    if (!nT) return empty;

    // Best contribution of each term to each document, and how it matched.
    var best = [], how = [], stemOf = [], impTotal = 0;
    // A group word ("full cheat list"): the words beside it that change
    // nothing count for nothing, so the group's own entry is not dropped
    // for want of "full".
    var group = opts.noGroup ? null : groupFor(q);
    var fill = Object.create(null);
    if (group && GROUP_FILL) {
      var ex = groupExtra();
      T.forEach(function (t) { if (group.stems.indexOf(t.stem) < 0 && (ex.plain[t.stem] || ex.most[t.stem])) fill[t.stem] = true; });
    }
    // "Did the update change the trophies": the update is the setting, the
    // trophies are the subject. The update's words count for less, and a
    // result must touch an update or a fix to rank in full.
    var upd = null;
    if (UPDATE_TERM !== 1) {
      var us = updateStems(), ut = T.filter(function (t) { return t.alts.some(function (a) { return a.how === 'exact' && us[a.s]; }); });
      var frame = setOf(UPDATE_FRAME);
      var ft = T.filter(function (t) { return ut.indexOf(t) < 0 && (frame[t.surface] || frame[t.stem]); });
      if (ut.length && ut.length + ft.length < T.length) {
        upd = us;
        ut.concat(ft).forEach(function (t) { t.imp *= UPDATE_TERM; t.alts.forEach(function (a) { a.w *= UPDATE_TERM; }); });
      }
    }
    // A fault question ("my car won't start", "the button is greyed out"):
    // the negation is the content. It becomes one hidden term that matches
    // the notes about something going wrong; the nouns do the selecting.
    var nShown = nT;
    if (FAULT_SIGNAL && IX.post.has(FAULT_STEM) && FAULT_TEXT.test(' ' + norm(q) + ' ')) {
      T = T.concat([{ surface: '', word: '', stem: FAULT_STEM, imp: FAULT_W, hidden: true, alts: [{ s: FAULT_STEM, w: FAULT_W, how: 'fault' }] }]);
      nT = T.length;
    }
    T.forEach(function (t, ti) {
      var b = new Float32Array(N), h = new Array(N), from = new Array(N);
      t.alts.forEach(function (a) {
        var p = IX.post.get(a.s), wIdf = a.w;
        for (var k = 0; k < p.length; k += 2) {
          var v = wIdf * p[k + 1];
          if (v > b[p[k]]) { b[p[k]] = v; h[p[k]] = a.how; from[p[k]] = a.s; }
        }
      });
      best.push(b); how.push(h); stemOf.push(from);
      t.cover = FILLER[t.surface] || fill[t.stem] ? 0 : t.imp;
      impTotal += t.cover;
    });
    var queryName = T.map(function (t) { return t.stem; }).join(' ');
    var altSet = Object.create(null);
    T.forEach(function (t) { t.alts.forEach(function (a) { altSet[a.s] = true; }); });

    var scored = [], maxCov = 0;
    var negated = NAMED_BOOST !== 1 && NEGATION_Q.test(norm(q));
    for (var d = 0; d < N; d++) {
      var doc = IX.docs[d];
      if (opts.kind && doc.kind !== opts.kind) continue;
      var sum = 0, cov = 0, ownCov = 0, matched = [], vias = {};
      // A word it has only through links whose notes the page holds does not find it (D-080): every use
      // of the match below reads best[][], so the word is taken out there.
      if (edgeOk && doc.edgeOnly) for (var te = 0; te < nT; te++) {
        var refs = best[te][d] > 0 && doc.edgeOnly.get(stemOf[te][d]);
        if (refs && !refs.some(function (ref) { return edgeOpenRef(doc.key, ref); })) best[te][d] = 0;
      }
      for (var ti = 0; ti < nT; ti++) {
        var v = best[ti][d];
        if (v > 0) {
          sum += v; cov += T[ti].cover; matched.push(ti); vias[ti] = how[ti][d];
          if (!doc.edgeOnly || !doc.edgeOnly.has(stemOf[ti][d])) ownCov += T[ti].cover;
        }
      }
      if (!matched.length) continue;
      // Matched only through the note's asks (its reader phrasings): the
      // page must not show or count it when it is held (round seven).
      var asked = !!doc.askOnly && matched.every(function (x) { return doc.askOnly.has(stemOf[x][d]); });
      cov = impTotal ? cov / impTotal : 1;
      ownCov = impTotal ? ownCov / impTotal : 1;
      var score = sum * (0.15 + 0.85 * cov * cov);
      // One of the note's asks says what the reader said: that single ask
      // holds most of the question's weight and the question holds most of
      // the ask. Words scattered over several asks do not count here.
      var askFit = false;
      if (doc.askSets && matched.length >= 2) {
        for (var ai = 0; ai < doc.askSets.length && !askFit; ai++) {
          var aw = doc.askSets[ai], aImp = 0, aGot = Object.create(null), aN = 0;
          for (var at = 0; at < nT; at++) {
            if (!T[at].cover) continue;
            var inAsk = false;
            for (var aa = 0; aa < T[at].alts.length; aa++) {
              var parts = T[at].alts[aa].s.split(' '), all = true;
              for (var ap = 0; ap < parts.length; ap++) if (aw.indexOf(parts[ap]) < 0) { all = false; break; }
              if (all) { inAsk = true; parts.forEach(function (x) { if (!aGot[x]) { aGot[x] = true; aN++; } }); break; }
            }
            if (inAsk) aImp += T[at].cover;
          }
          if (impTotal && aImp / impTotal >= ASK_FIT_Q && aN / aw.length >= ASK_FIT_A) askFit = true;
        }
        if (askFit) score *= ASK_PHRASE;
      }
      // Words side by side in the document as in the query.
      for (var pi = 0; pi + 1 < nT; pi++) {
        if (!(best[pi][d] > 0 && best[pi + 1][d] > 0)) continue;
        var hit = false;
        for (var a1 = 0; a1 < T[pi].alts.length && !hit; a1++) {
          for (var a2 = 0; a2 < T[pi + 1].alts.length && !hit; a2++) {
            if (doc.bi.has(T[pi].alts[a1].s + ' ' + T[pi + 1].alts[a2].s)) hit = true;
          }
        }
        if (hit) score += 1.5 * Math.min(T[pi].imp, T[pi + 1].imp);
      }
      // Exact names first; a name the question contains counts too.
      var exactName = false, namePrec = 0, named = 0;
      if (pluralAsked === undefined) pluralAsked = T.some(function (t) { return !/^\d+$/.test(t.stem) && /s$/.test(t.surface) && t.surface !== t.stem; });
      for (var ni = 0; ni < doc.names.length; ni++) {
        var nm = doc.names[ni];
        if (!nm.s) continue;
        if (nm.s === queryName) { exactName = true; namePrec = 1; named = nm.n; break; }
        var toks = nm.s.split(' '), got = 0;
        // A number alone earns no part of a name when the question counts in the plural ("200 vehicles"
        // asks how many, not for the DZY 200); beside another word of the name ("dzy 200"), or with no
        // plural ("305", "305 store", a number read off a sign), it does. It still matches as text.
        var gotWord = 0, gotNum = 0;
        for (var tk = 0; tk < toks.length; tk++) if (altSet[toks[tk]]) { if (/^\d+$/.test(toks[tk])) gotNum++; else gotWord++; }
        got = gotWord || !pluralAsked ? gotWord + gotNum : 0;
        if (got / nm.n > namePrec) namePrec = got / nm.n;
        if (toks.length === nm.n && (' ' + queryName + ' ').indexOf(' ' + nm.s + ' ') >= 0) {
          score += 2.5 * toks.length;
          if (nm.n > named) named = nm.n;
        }
      }
      // A bare name wants the entry; a question that happens to be a name
      // ("how many trophies are there") wants the note that answers it.
      if (exactName) score += P.natural ? 8 : 30;
      // Asked for by its kind, with every other word answered.
      var byKind = false;
      // One thing ("a trophy"), not a list ("which trophies", "how many").
      if (KIND_BOOST && doc.kindStems && P.natural && !P.intent.count && !exactName && !named && cov > 0.999 && matched.length >= 2) {
        for (var ki = 0; ki < nT && !byKind; ki++) {
          if (/s$/.test(T[ki].surface) && T[ki].surface !== T[ki].stem) continue;
          for (var ka = 0; ka < T[ki].alts.length; ka++) {
            if (T[ki].alts[ka].how === 'exact' && doc.kindStems.indexOf(T[ki].alts[ka].s) >= 0) { byKind = true; break; }
          }
        }
      }
      // An entry that only shares a word with the query ("Back Country
      // Radio" for "radio stations") is not what was asked for.
      if (doc.names.length && !byKind) score *= 0.55 + 0.45 * namePrec;
      if (byKind) score *= KIND_BOOST;
      // An entry the question names in full is about it; a note that
      // mentions the name is not, unless it answers the rest too.
      // A question about something going wrong ("Lucia never called") is
      // answered by the note on the problem, not by the entry.
      if (named && doc.kind === 'entity' && P.natural && !exactName && !negated) score *= NAMED_BOOST;
      score *= doc.prior;
      if (upd) {
        var touches = false;
        for (var us2 in upd) if (doc.w.has(us2)) { touches = true; break; }
        if (!touches) score *= UPDATE_MISS;
      }
      if (doc.kind === 'claim') {
        if (P.intent.count && doc.digits) score *= 1.35;
        if (P.intent.count) {
          for (var ci = 0; ci < nT; ci++) {
            if (T[ci].alts.some(function (a) { return doc.nb.has(a.s); })) { score *= 1.3; break; }
          }
        }
        if (P.natural) score *= 1.25;
        if (P.intent.when && doc.timing) score *= WHEN_BOOST;
      } else if (doc.kind === 'source' && P.natural) {
        score *= 0.6;
      }
      // The floor is set by what a document covers in its own words: words it has only through the
      // names at the far end of its links rank it, but do not show that the question has a full answer
      // (an open link gave Key Lento "new" and emptied "lost my outfits new safehouse").
      if (ownCov > maxCov) maxCov = ownCov;
      scored.push({ kind: doc.kind, key: doc.key, score: score, cov: cov, matched: nShown < nT ? matched.filter(function (x) { return x < nShown; }) : matched, via: vias, exact: exactName, named: named, asked: asked || undefined, fit: askFit || undefined,
        _d: d, _np: namePrec, _nm: matched.length });
    }

    var scoredBy = {};
    scored.forEach(function (h) { if (h.kind === 'page' || h.kind === 'checklist') scoredBy[h.kind + ' ' + h.key] = h; });

    // Keep what covers a fair share of the best coverage reached.
    var floor = maxCov * COVER_FLOOR;
    var hits = scored.filter(function (h) { return h.cov >= floor - 1e-9; });
    hits.sort(function (a, b) { return b.score - a.score || cmp(a.key, b.key); });
    // A note one of whose asks says what the reader typed is not outranked
    // by an entry, unless the reader typed that entry's exact name.
    if (ASK_OVER_ENTRIES) {
      var fitAt = -1;
      for (var fi = 0; fi < Math.min(hits.length, ASK_OVER_TOP) && fitAt < 0; fi++) if (hits[fi].kind === 'claim' && hits[fi].fit) fitAt = fi;
      if (fitAt > 0) {
        var moved = false;
        for (var ei = 0; ei < fitAt; ei++) {
          var eh = hits[ei];
          if (eh.kind === 'entity' && !eh.exact) { eh.score = hits[fitAt].score * 0.99; moved = true; }
        }
        if (moved) hits.sort(function (a, b) { return b.score - a.score || cmp(a.key, b.key); });
      }
    }

    // A page that gathers notes (Stuck by symptom, Game updates, a
    // checklist) is offered with the best of them: when one of the first
    // CONTAINER_TOP notes is on it and its own words answer part of the
    // question, it ranks just below that note. Only notes every reader may
    // open (grade 0) lift a page, so a page result never stands for a note
    // the reader cannot see.
    if (CONTAINER) {
      var topNotes = [];
      for (var hi = 0; hi < hits.length && topNotes.length < CONTAINER_TOP; hi++) {
        if (hits[hi].kind === 'claim') topNotes.push(hits[hi]);
      }
      var lifted = false;
      topNotes.forEach(function (nh) {
        var c = claimByKey.get(nh.key);
        if (!c || (c.spoiler || 0)) return;
        containersOf(c.key).forEach(function (ck) {
          var own = scoredBy[ck];
          if (!own || own.score >= nh.score * CONTAINER) return;
          own.score = nh.score * CONTAINER;
          own.holds = c.key;
          if (hits.indexOf(own) < 0) hits.push(own);
          lifted = true;
        });
      });
      // A page that answers a kind of question (its `answers`) is offered
      // when the question is of that kind: "did the update change X" offers
      // Game updates. It ranks just below the third result, not the first
      // (UPDATE_PAGE_AT): placed second, it pushed the answering note out of
      // the first three on 6 main and 11 variant phrasings of batches 1 and
      // 2, and below the third it gains on both halves (round eight). The
      // page marks it (`answers`) so it is still offered as a destination.
      if (upd && hits.length) {
        var byScore = hits.slice().sort(function (a, b) { return b.score - a.score; });
        var below = byScore[Math.min(UPDATE_PAGE_AT, byScore.length) - 1].score * CONTAINER;
        pageList().forEach(function (pg) {
          if (pg.answers !== 'update') return;
          var own = scoredBy['page ' + pg.key] || { kind: 'page', key: pg.key, score: 0, cov: 0, matched: [], via: {} };
          own.answers = pg.answers;
          var want = below;
          if (own.score >= want) return;
          own.score = want;
          if (hits.indexOf(own) < 0) hits.push(own);
          lifted = true;
        });
      }
      if (lifted) hits.sort(function (a, b) { return b.score - a.score || cmp(a.key, b.key); });
    }
    // The score is shown rounded; the unrounded one is kept for the re-ranker's tie:
    // two results tie when their evidence is the same, not when rounding makes them look so.
    hits.forEach(function (h) { h.raw = h.score; h.score = Math.round(h.score * 100) / 100; });

    // A question about a place: the place first, what is linked to it next.
    var place = null;
    if (P.natural && (PLACE_Q.test(norm(q)) || (STOCK_Q && STOCK_Q.test(norm(q))))) {
      var lead = null;
      for (var li = 0; li < Math.min(hits.length, 6) && !lead; li++) {
        var lh = hits[li];
        if (lh.kind === 'entity' && /^(region|location):/.test(lh.key) && lh.cov >= 0.999) lead = lh;
      }
      if (lead) {
        place = lead.key;
        var near = placeLinks(place, edgeOk);
        hits.forEach(function (h) { if (near[h.kind + ' ' + h.key]) h.score = Math.round(h.score * 160) / 100; });
        var top = 0;
        hits.forEach(function (h) { if (h !== lead && h.score > top) top = h.score; });
        lead.score = Math.round((top + 1) * 100) / 100;
        hits.sort(function (a, b) { return b.score - a.score || cmp(a.key, b.key); });
      }
    }

    // A question that names a thing (a character, an activity, a vehicle)
    // wants what is attached to it: the notes that link it and the entries
    // related to it rank above notes that merely share its words ("leaving
    // early" is not about making money early).
    var subject = null;
    if (!place && SUBJECT_BOOST !== 1) {
      for (var si = 0; si < Math.min(hits.length, 10) && !subject; si++) {
        if (hits[si].kind === 'entity' && hits[si].named) subject = hits[si];
      }
      if (subject) {
        var att = placeLinks(subject.key, edgeOk);
        att['entity ' + subject.key] = true;
        hits.forEach(function (h) { if (att[h.kind + ' ' + h.key]) h.score = Math.round(h.score * SUBJECT_BOOST * 100) / 100; });
        hits.sort(function (a, b) { return b.score - a.score || cmp(a.key, b.key); });
      }
    }

    // A count question ("how many trophies") is answered by the note that
    // counts; the group follows it.
    // The group's own entry ("Cheats" for "full cheat list") comes before
    // its members, and so does the best match when the reader asks for the
    // best or cheapest of a group.
    var leadNote = null;
    if (group) {
      var lead = null;
      for (var gi = 0; gi < Math.min(hits.length, 3) && !lead; gi++) {
        var gh = hits[gi];
        if (gh.kind !== 'entity' || !gh.named || group.keys.indexOf(gh.key) >= 0) continue;
        var ge = entByKey.get(gh.key);
        var gn = ge ? words(ge.name).map(function (x) { return x.s; }) : [];
        if (gn.length && gn.every(function (x) { return group.stems.indexOf(x) >= 0; })) lead = gh;
      }
      // ...and so does the list's own note: one that is asked for as the list ("all muscle cars", "van
      // list"), which gives the count and where the game keeps it. The list follows it.
      var gx = groupExtra();
      // Read in the first twenty, before the re-ranker: the note says what it answers.
      // And in whatever ties with the twentieth: a tie is ordered by key, so a cut inside one would turn on
      // how a note is named ("aircraft": the list's note sat twenty-first of a tie once four settings were added).
      // Not when the question ranks the members ("cheapest tattoo", "best smg"): the note that ranks them answers it.
      var gd = Math.min(hits.length, RANK_DEPTH);
      while (gd > 0 && gd < hits.length && hits[gd].score === hits[gd - 1].score) gd++;
      for (var gj = 0; gj < gd && !lead && !group.ranked && !group.buying; gj++) {
        var gc = hits[gj].kind === 'claim' ? claimByKey.get(hits[gj].key) : null;
        if (gc && (gc.asks || []).some(function (a) {
          // every word, the list words too (words() reads "all" and "list" as stop words)
          var as = norm(a).split(' ').filter(Boolean).map(stem);
          return group.stems.every(function (x) { return as.indexOf(x) >= 0; }) &&
            as.some(function (x) { return gx.list[x]; }) &&
            as.every(function (x) { return group.stems.indexOf(x) >= 0 || gx.list[x] || gx.plain[x] || (group.menu && (gx.vehicle[x] || gx.car[x])); });
        })) { lead = hits[gj]; leadNote = lead; }
      }
      if (lead && hits[0] !== lead) {
        hits.splice(hits.indexOf(lead), 1);
        hits.unshift(lead);
      }
      group.lead = lead ? lead.key : null;
      group.afterBest = !!(P.intent.count || lead || group.buying);
      // "best sniper rifle": when the best match is a note about one of the
      // members, the notes that rank them answer it and the list would only
      // push them down; when it is a note that only shares the words ("best
      // smg"), the list answers it.
      // The best match is read past what only shares the group's words: an entry that is neither the group's own
      // entry nor a member ("Sniper rifle ammo" for "best sniper rifle"), and the notes about such entries only,
      // are skipped; the first other note decides, as hits[0] did (D-068). A member or the group's entry first: as before.
      var top = null;
      if (group.ranked) {
        var bys = {};
        for (var gt = 0; gt < Math.min(hits.length, GROUP_LOOK); gt++) {
          var th = hits[gt];
          if (th.kind === 'entity') { if (th === lead || group.keys.indexOf(th.key) >= 0) break; bys[th.key] = true; continue; }
          if (th.kind !== 'claim') break;
          var tc = claimByKey.get(th.key);
          if (!tc) break;
          var mem = tc.entities.some(function (k) { return group.keys.indexOf(k) >= 0; });
          if (!mem && tc.entities.length && tc.entities.every(function (k) { return bys[k]; })) continue;
          if (mem) top = tc;
          break;
        }
      }
      // "cheapest garage", "most expensive tattoo": where the members carry what they cost, the list in that
      // order answers it, below the notes that give prices. A price the reader may not see orders nothing (the page).
      var sortBy = group.price ? priceSort(group) : null;
      if (sortBy) { group.sort = sortBy; group.afterBest = true; }
      else if (group.ranked && top) group = null;
      // "most expensive tattoo": a catalogue's list (D-077) has no field to rank its items by, so it does
      // not answer a question that ranks them; the notes that give prices do.
      else if (group.ranked && ITEM_KINDS[group.type]) group = null;
      // "best fence": the group's own entry leads, and the notes that rank
      // its members follow it; the whole list would push them down.
      else if (group.ranked && lead) group = null;
    }

    // An entry of a new kind, or a note whose subject is one, that the question does
    // not ask for: it does not say the kind ("challenge", "maker"), and it lacks a word of the entry's
    // own name. A challenge named after an activity, a set or a hunt is then not the thing asked about.
    // A maker is not asked for beside a model's name ("albany emperor"): only with words for its range.
    function newKindUnasked(h, qs, qs0, seq) {
      if (!NEW_KIND_STEMS) {
        NEW_KIND_STEMS = {}; Object.keys(NEW_KINDS).forEach(function (k) { NEW_KIND_STEMS[k] = NEW_KINDS[k].map(function (w) { return stem(w); }); });
        MAKER_GENERIC = MAKER_WORDS.split(' ').map(function (w) { return stem(w); });
      }
      var subj = null;
      if (h.kind === 'entity') subj = h.key;
      else if (h.kind === 'claim') {
        // A challenge's own note links the challenges system first; its subject is the challenge.
        var c = claimByKey.get(h.key), es = (c && c.entities) || [];
        subj = es[0] === 'system:challenges' ? (es.filter(function (k) { return k.indexOf('challenge:') === 0; })[0] || es[0]) : es[0];
      }
      if (!subj) return false;
      var kind = subj.split(':')[0]; if (!NEW_KINDS[kind]) return false;
      var kindTyped = NEW_KIND_STEMS[kind].some(function (x) { return qs.has(x); });
      if (kindTyped && !ITEM_KINDS[kind]) return false;
      var e = entByKey.get(subj); if (!e) return false;
      var own = words(String(e.name || ''));
      // The kind's own words ("Koi Tattoo") are not words of an item's name.
      if (ITEM_KINDS[kind]) { var bare = own.filter(function (x) { return NEW_KIND_STEMS[kind].indexOf(x.s) < 0; }); if (bare.length) own = bare; }
      // An item asks for itself with its kind word and a word of its own name ("skull tattoo"); the
      // kind word alone ("where to get tattoos") asks for no one item of hundreds, nor does it with a word
      // that ranks ("best tattoo" is not Reaper's Best Friend).
      // A ranking word ("best tattoo") is not a word of the name, even where the name has it.
      if (kindTyped) { var most = groupExtra().most; return !own.some(function (x) { return qs.has(x.s) && !most[x.s]; }); }
      if (!own.every(function (x) { return qs.has(x.s); })) return true;
      if (ITEM_KINDS[kind]) {
        var ns = own.filter(function (x) { return !STOP[x.w]; }).map(function (x) { return x.s; });
        if (ns.length < 2) return true;
        var at = seq.indexOf(ns[0]); if (at < 0) return true;
        for (var j = 1; j < ns.length; j++) if (seq[at + j] !== ns[j]) return true;
        return 'named';
      }
      if (kind !== 'manufacturer') return false;
      var mine = {}; own.forEach(function (x) { mine[x.s] = 1; }); MAKER_GENERIC.forEach(function (x) { mine[x] = 1; });
      var other = false; qs0.forEach(function (x) { if (!mine[x]) other = true; }); return other;
    }
    // Template families (D-065): a family of notes or entries written to one pattern shows at most
    // TPL_KEEP members the question does not name before the re-ranker reads the first twenty; the rest
    // go to the end of the list, in their order. A member
    // is named when the question has one of its own names' words that most of its family lacks.
    if (TPL_KEEP >= 0) {
      var famCommon = TPL_COMMON || (TPL_COMMON = (function () {
        var m = new Map(), n = new Map();
        IX.docs.forEach(function (d) { if (!d.tpl || !d.own) return; n.set(d.tpl, (n.get(d.tpl) || 0) + 1); d.own.forEach(function (x) { var k = d.tpl + '\u0001' + x; m.set(k, (m.get(k) || 0) + 1); }); });
        var common = new Set(); m.forEach(function (v, k) { var f = k.split('\u0001')[0]; if (v * 2 > n.get(f)) common.add(k); });
        return common;
      })());
      var qs = new Set(); T.forEach(function (t) { t.alts.forEach(function (a) { qs.add(a.s); }); });
      var kept = [], later = [], seenF = {};
      hits.forEach(function (h, i) {
        var d = IX.docs[h._d];
        if (d && d.tpl) {
          var named = (d.own || []).some(function (x) { return qs.has(x) && !famCommon.has(d.tpl + '\u0001' + x); });
          if (!named) { seenF[d.tpl] = (seenF[d.tpl] || 0) + 1; if (seenF[d.tpl] > TPL_KEEP) { later.push(h); return; } }
        }
        kept.push(h);
      });
      if (later.length) { hits.length = 0; Array.prototype.push.apply(hits, kept.concat(later)); }
    }
    // The re-ranker may not lift such an item above what stood above it before, nor may it lead.
    var nkQs = new Set(); T.forEach(function (t) { t.alts.forEach(function (a) { nkQs.add(a.s); }); });
    var nkQs0 = new Set(); T.forEach(function (t) { if (t.stem) nkQs0.add(t.stem); });
    var nkSeq = T.map(function (t) { return t.stem; });
    // A checklist enters the re-ranker's twenty only when the question asks for that list: it has a word
    // of the checklist's title, and either no word of one of its lines' own names ("golf rookie challenge"
    // asks for one challenge, not the eighty) or a word that asks for a list. Otherwise it keeps its
    // lexical order just below the twenty ("how do i register 10 vehicles" matched one word of the
    // challenges' summary, and the re-ranker put the list of eighty first).
    if (RANK) (function () {
      var depth = Math.min(hits.length, (RANK.model && RANK.model.depth) || RANK_DEPTH);
      // The title may be named by a word's other forms; a line only by the reader's own word.
      var qs = new Set(), own = new Set();
      T.forEach(function (t) { if (t.stem) { qs.add(t.stem); own.add(t.stem); } t.alts.forEach(function (a) { qs.add(a.s); }); });
      var listy = ['all', 'list', 'every', 'full', 'complete', 'whole', 'each', 'checklist'].some(function (w) { return qs.has(stem(w)); });
      var held = [];
      for (var i = 0; i < depth; i++) {
        var h = hits[i]; if (h.kind !== 'checklist') continue;
        var cl = checklistByKey.get(h.key); if (!cl) continue;
        var tw = words(cl.title).map(function (x) { return x.s; }).filter(function (x) { return !STOP[x]; });
        var named = tw.some(function (x) { return qs.has(x); });
        var member = !listy && (cl.items || []).some(function (it) {
          return words(it.label || '').some(function (x) { return !STOP[x.w] && tw.indexOf(x.s) < 0 && own.has(x.s); });
        });
        if (!named || member) held.push(h);
      }
      if (!held.length) return;
      var rest = hits.filter(function (h) { return held.indexOf(h) < 0; });
      Array.prototype.splice.apply(rest, [Math.min(rest.length, depth), 0].concat(held));
      hits.length = 0; Array.prototype.push.apply(hits, rest);
    })();
    var lexOrder = hits.slice(0, NEW_KIND_DEPTH);
    // D-051: the re-ranker re-orders the first twenty, once its file is here.
    if (RANK) rankHits(q, P, T, nT, nShown, impTotal, hits, stemOf, opts);
    (function () {
      var un = function (h) { return newKindUnasked(h, nkQs, nkQs0, nkSeq); };
      // The subject's kind, as newKindUnasked reads it: is it a catalogue item?
      var isItem = function (h) {
        var k = h.kind === 'entity' ? h.key : null;
        if (!k && h.kind === 'claim') { var c = claimByKey.get(h.key); k = c && c.entities && c.entities[0]; }
        return !!(k && ITEM_KINDS[k.split(':')[0]]);
      };
      var parked = function (h) { return isItem(h) && un(h) === true; };
      var pos = new Map(); lexOrder.forEach(function (h, i) { pos.set(h, i); });
      var n = Math.min(hits.length, NEW_KIND_DEPTH), out = [], wait = [], done = new Set();
      // What stood above it: a result tied with it at the same score did not (the order of a tie is the
      // alphabet's; "where to find alligators" put the animal behind a one-note easter egg that way).
      var ready = function (h) { if (parked(h)) return false; var p = pos.get(h); for (var i = 0; i < p; i++) if (!done.has(lexOrder[i]) && !parked(lexOrder[i]) && lexOrder[i].score !== h.score) return false; return true; };
      var flush = function () { for (var j = 0; j < wait.length; j++) if (ready(wait[j])) { out.push(wait[j]); done.add(wait[j]); wait.splice(j, 1); j = -1; } };
      for (var i = 0; i < n; i++) { var h = hits[i]; if (un(h) && !ready(h)) { wait.push(h); continue; } out.push(h); done.add(h); flush(); }
      out = out.concat(wait);
      if (out.length > 1 && un(out[0])) { var f = 1; while (f < out.length && un(out[f])) f++; if (f < out.length) out.unshift(out.splice(f, 1)[0]); }
      for (var k = 0; k < n; k++) hits[k] = out[k];
    })();
    // A guide whose subject is the question comes first: its title's words, less the weak ones, are the
    // question's own, less the weak ones ("how do i make money" is the Money guide, which sat 79th; UX-020).
    // The sets must be equal, so "money cheat" keeps its notes. The list's own note still leads it.
    (function () {
      var subj = function (t) { var o = {}; words(t).forEach(function (x) { if (!WEAK[x.w]) o[x.s] = 1; }); return Object.keys(o).sort().join(' '); };
      var qs = subj(q); if (!qs) return;
      for (var i = 1; i < hits.length; i++) {
        if (hits[i].kind !== 'guide') continue;
        var g = guideByKey.get(hits[i].key);
        if (g && subj(g.title) === qs) { hits.unshift(hits.splice(i, 1)[0]); return; }
      }
    })();
    // The list's own note stays first, where the re-ranker would read only its words ("vans" put a van
    // with a tiger in it above the note that counts the vans).
    if (leadNote && hits[0] !== leadNote && hits.indexOf(leadNote) > 0) { hits.splice(hits.indexOf(leadNote), 1); hits.unshift(leadNote); }

    // A list over its own members: a note about one member of a set does not stand above a
    // list of that set when the question asks a word of the set's name and none of the member's own.
    // Membership is the member-of link, counted only while the reader may see it (edgeOpen).
    (function () {
      if (!LISTS_BY) {
        // A list is a note that links a set and at least three of the set's members (member-of links).
        LISTS_BY = new Map();
        claimList.forEach(function (c) {
          c.entities.forEach(function (sk) {
            var S = entByKey.get(sk); if (!S) return;
            var mem = new Set(S.in.filter(function (r) { return r.relation === 'member-of'; }).map(function (r) { return r.from; }));
            if (!mem.size) return;
            var n = c.entities.filter(function (k) { return mem.has(k); });
            if (n.length < 3) return;
            var lc = { key: c.key, entities: [sk].concat(c.entities.filter(function (k) { return k !== sk; })), members: mem };
            n.forEach(function (k) { (LISTS_BY.get(k) || LISTS_BY.set(k, []).get(k)).push(lc); });
          });
        });
      }
      var qs = new Set(); T.forEach(function (t) { t.alts.forEach(function (a) { qs.add(a.s); }); });
      var stemsOf = function (k) { var e = entByKey.get(k); return e ? words(e.name).map(function (x) { return x.s; }).filter(function (x) { return !STOP[x]; }) : []; };
      var n = Math.min(hits.length, NEW_KIND_DEPTH);
      for (var i = 0; i < n; i++) {
        var h = hits[i]; if (h.kind !== 'claim') continue;
        var m = claimByKey.get(h.key); if (!m || !m.entities[0]) continue;
        var ls = LISTS_BY.get(m.entities[0]); if (!ls) continue;
        for (var j = i + 1; j < n; j++) {
          var L = hits[j]; if (L.kind !== 'claim') continue;
          var lc = ls.filter(function (x) { return x.key === L.key; })[0]; if (!lc) continue;
          // A member note is about one member; a note on several members is a list of its own.
          if (m.entities.filter(function (k) { return lc.members.has(k); }).length > 1) continue;
          if (edgeOk) {
            var me = entByKey.get(m.entities[0]), open = false;
            if (me) me.out.forEach(function (r) { if (!open && r.relation === 'member-of' && r.to === lc.entities[0] && edgeOk(r, me)) open = true; });
            if (!open) continue;
          }
          if (!stemsOf(lc.entities[0]).some(function (x) { return qs.has(x); })) continue;
          var others = new Set(); lc.entities.forEach(function (k) { if (k !== m.entities[0]) stemsOf(k).forEach(function (x) { others.add(x); }); });
          var own = stemsOf(m.entities[0]).filter(function (x) { return !others.has(x); });
          if (own.some(function (x) { return qs.has(x); })) continue;
          hits.splice(i, 0, hits.splice(j, 1)[0]); break;
        }
      }
    })();
    // Below the re-ranker's depth the order is the words' alone, and an exact tie fell to the alphabet.
    // Within a run of equal scores there, an entry comes before a note, a note before anything else,
    // then the key. Inside the depth the model's score sets the order; its position features are frozen.
    (function () {
      var from = RANK ? Math.min(hits.length, (RANK.model && RANK.model.depth) || RANK_DEPTH) : 0;
      var rankOf = function (h) { return h.kind === 'entity' ? 0 : h.kind === 'claim' ? 1 : 2; };
      for (var i = from; i < hits.length;) {
        var j = i + 1; while (j < hits.length && hits[j].score === hits[i].score) j++;
        if (j - i > 1) {
          var run = hits.slice(i, j).sort(function (a, b) { return rankOf(a) - rankOf(b) || cmp(a.key, b.key); });
          for (var r = 0; r < run.length; r++) hits[i + r] = run[r];
        }
        i = j;
      }
    })();
    var anyMatch = new Array(nT);
    scored.forEach(function (h) { h.matched.forEach(function (ti) { anyMatch[ti] = true; }); });
    return {
      q: q,
      group: group,
      place: place,
      subject: subject ? subject.key : null,
      terms: T.slice(0, nShown).map(function (t) { return { word: t.surface, typo: t.typo, imp: t.imp, stems: t.alts.map(function (a) { return a.s; }) }; }),
      fault: nShown < nT || undefined,
      hits: opts.limit ? hits.slice(0, opts.limit) : hits,
      total: hits.length,
      mode: !hits.length ? 'none' : maxCov >= 0.999 ? 'all' : 'partial',
      missing: T.slice(0, nShown).filter(function (t, i) { return !anyMatch[i]; }).map(function (t) { return t.surface; }),
      corrected: T.filter(function (t) { return t.typo; }).map(function (t) { return { typed: t.surface, used: t.typo }; }),
      ignored: P.ignored,
      indexMs: IX.ms
    };
  }

  /* ---------- group words and place questions ---------- */

  // A group word names a set ("gyms", "gun shops", "radio stations"). The
  // answer is the set itself, every member, before any single match. Data
  // (search_group) replaces this table when it has rows. kind matches an
  // entry's kind or one of its listed services ("weapons" finds the gun
  // shops among the shops). type 'checklist' or 'guide' lists those pages;
  // for a checklist, kind is a key prefix.
  var GROUP_TABLE = [
    ['gun shop', 'Gun shops', 'location', 'weapons'], ['gun store', 'Gun shops', 'location', 'weapons'],
    ['ammu nation', 'Gun shops', 'location', 'weapons'], ['weapon shop', 'Gun shops', 'location', 'weapons'],
    ['gym', 'Gyms', 'location', 'gym'], ['garage', 'Garages', 'location', 'garage'],
    ['safehouse', 'Safehouses', 'location', 'safehouse'], ['shooting range', 'Shooting ranges', 'location', 'range'],
    ['robbery site', 'Robbery sites', 'location', 'hideout'], ['gang hideout', 'Robbery sites', 'location', 'hideout'],
    ['strip club', 'Strip clubs', 'location', 'strip club'], ['bar', 'Bars', 'location', 'bar'],
    ['impound lot', 'Impound lots', 'location', 'impound'], ['impound', 'Impound lots', 'location', 'impound'],
    ['ferry', 'Ferries', 'location', 'ferry'], ['mini golf', 'Mini golf', 'location', 'mini golf'],
    ['golf course', 'Golf', 'location', 'golf'], ['mod shop', 'Mod shops', 'location', 'mods'],
    ['radio station', 'Radio stations', 'media', 'radio'], ['radio', 'Radio stations', 'media', 'radio'],
    ['side mission', 'Side missions', 'mission', 'side'], ['stranger mission', 'Strangers', 'mission', 'stranger'],
    ['optional mission', 'Optional missions', 'mission', 'optional'], ['story mission', 'Story missions', 'mission', 'main'],
    ['main mission', 'Story missions', 'mission', 'main'], ['robbery', 'Robberies', 'activity', 'robbery'],
    ['race', 'Races', 'activity', 'race'], ['easter egg', 'Easter eggs', 'activity', 'easter-egg'],
    ['collectible', 'Collectible sets', 'collectible-set', null], ['achievement', 'Trophies', 'trophy', null],
    ['trophy list', 'Trophies', 'trophy', null], ['missable', 'Missables, chapter by chapter', 'checklist', 'missables-'],
    ['checklist', 'Checklists', 'checklist', null], ['guide', 'Guides', 'guide', null]
  ];
  // Words that may stand beside a group word without changing the question.
  var GROUP_EXTRA = setOf('all every list full whole complete nearest near closest location locations where map ' +
    'number count many total available different types kinds which');
  // "which garages can I buy": buying is what the list is for. The best match
  // still goes above the list, since "buy boat" is answered by the note that
  // boats cannot be bought.
  var GROUP_BUY = 'buy buyable purchasable purchase own';

  var groupList = null;
  function groups() {
    if (groupList) return groupList;
    loadVocab();
    var src = GROUPS.length ? GROUPS : GROUP_TABLE.map(function (g) { return { term: g[0], label: g[1], type: g[2], kind: g[3] }; });
    var list = src.slice();
    // Every kind of entry is a group by its plural ("trophies", "cheats",
    // "controls"), unless a group above already claims the word.
    rows('entity_type').forEach(function (t) {
      var l = String(t.label || t.code).toLowerCase();
      if (t.code === 'media' || t.code === 'resource') return;
      list.push({ term: l, label: pluralLabel(t.label || t.code), type: t.code, kind: null });
    });
    // Each class of weapon, by its label and its code ("Machine gun", "lmg"):
    // the Browse list of weapons filters by ?class=.
    if (CLASS_GROUPS) rows('weapon_class').forEach(function (c) {
      var lab = String(c.label || c.code);
      [lab.toLowerCase(), String(c.code).replace(/-/g, ' ')].forEach(function (term) {
        list.push({ term: term, label: classLabel(lab), type: 'weapon', kind: c.code, param: 'class', field: 'weaponClass' });
      });
    });
    // And each class of vehicle ("boats", "bikes", "aircraft").
    if (CLASS_GROUPS) rows('vehicle_class').forEach(function (c) {
      if (c.code === 'other') return;
      var lab = String(c.label || c.code);
      list.push({ term: lab.toLowerCase(), label: /craft$/i.test(lab) ? lab : pluralLabel(lab), type: 'vehicle', kind: c.code, param: 'class', field: 'vehicleClass' });
    });
    // And each list a vehicle is filed under in the game's Progress menu below the classes ("vans",
    // "sedans", "military vehicles"), from the menu_class fact: a reader asking "vans" wants the fourteen.
    // Standouts are their own section of the menu, so they are not in these lists, and a menu that is a
    // whole class already ("Bikes", "Watercraft") is that class's list. A menu named by a plain word
    // ("Utility", "Transport", "Off-Road") is a list only beside a vehicle word ("utility vehicles", "off
    // road cars"): alone it means other things. Browse has no filter by menu, so the link opens the cars
    // when every member is a car, else every vehicle.
    if (CLASS_GROUPS) {
      var menus = Object.create(null);
      (entsByType.get('vehicle') || []).forEach(function (e) {
        var m = menuOf(e);
        if (m) (menus[m] = menus[m] || Object.create(null))[e.sub.vehicleClass] = true;
      });
      var browseOne = function (cls) { return cls.length === 1 && cls[0] === 'car' ? 'car' : null; };
      Object.keys(menus).sort().forEach(function (m) {
        var cls = Object.keys(menus[m]);
        if (cls.length === 1 && cls[0] !== 'car' && cls[0] !== 'other') return;
        list.push({ term: m.toLowerCase(), label: /s$/.test(m) ? m : m + ' vehicles', type: 'vehicle', kind: m, param: browseOne(cls) ? 'class' : null, field: null, menu: true,
          browse: browseOne(cls), needs: !/s$/.test(m) });
      });
    }
    var seen = Object.create(null);
    groupList = list.map(function (g) {
      var st = words(g.term).map(function (x) { return x.s; });
      return { term: g.term, label: g.label, type: g.type, kind: g.kind, param: g.param || null, field: g.field || null, menu: !!g.menu, browse: g.browse || null, needs: !!g.needs, stems: st };
    }).filter(function (g) {
      var id = g.stems.join(' ');
      if (!g.stems.length || seen[id]) return false;
      seen[id] = true;
      return true;
    });
    return groupList;
  }
  // The Progress-menu list a vehicle is filed under, below its class; none for a Standout (its own section).
  function menuOf(e) {
    if (e.isStub || e.sub.isStandout) return null;
    var f = (e.facts || []).filter(function (x) { return x.attribute === 'menu_class' && typeof x.value === 'string'; })[0];
    return f ? f.value : null;
  }
  // "Sniper rifles", "SMGs", but "Melee weapons", "Throwable weapons".
  function classLabel(l) {
    return /(rifle|pistol|revolver|shotgun|gun|launcher|smg|lmg)$/i.test(l) ? pluralLabel(l) : l + ' weapons';
  }
  function pluralLabel(l) {
    l = String(l);
    if (/y$/.test(l) && !/[aeiou]y$/.test(l)) return l.slice(0, -1) + 'ies';
    if (/(s|x|ch|sh)$/.test(l)) return l + 'es';
    return l + 's';
  }

  // The group a query names, or null. Every word of the group must be in
  // the query, and anything else in it must be a word that changes nothing.
  function groupFor(q) {
    var raw = ' ' + norm(q) + ' ', text = raw;
    REWRITES.forEach(function (r) { text = text.replace(r[0], r[1]); });
    // The reader's own words first: a rewrite may turn a word that changes
    // nothing ("complete") into one that would.
    // "when can I buy a garage", "how do I get a boat": a question about
    // doing something, not a request for the list.
    if (/\b(when|why)\b|\bhow (do|does|did|can|long|soon|come)\b/.test(raw)) return null;
    var tries = [raw, text].map(function (t) { return words(t).map(function (x) { return x.s; }); });
    var extra = groupExtra();
    var best = null, ranked = false, buying = false, price = 0;
    tries.forEach(function (qs) {
      if (!qs.length) return;
      groups().forEach(function (g) {
        if (!g.stems.every(function (s) { return qs.indexOf(s) >= 0; })) return;
        var rest = qs.filter(function (s) { return g.stems.indexOf(s) < 0; });
        if (rest.length > 2) return;
        // "best smg", "cheapest sniper rifle": the group, with the best
        // single match above it.
        var sup = false, buy = false;
        if (!rest.every(function (s) {
          if (extra.plain[s]) return true;
          if (extra.buy[s]) { buy = true; return true; }
          if (extra.most[s]) { sup = true; return true; }
          return (g.field === 'weaponClass' && extra.weapon[s]) || (g.field === 'vehicleClass' && extra.vehicle[s]) || (g.menu && (extra.vehicle[s] || extra.car[s]));
        })) return;
        if (g.needs && !rest.some(function (s) { return extra.vehicle[s] || extra.car[s]; })) return;
        // A catalogue's list (D-077: hundreds of items, by name) is for a question that asks for the list
        // ("tattoos", "all tattoos", "which tattoos"); "where can i get a tattoo" asks for the studios.
        if (ITEM_KINDS[g.type] && (/\b(where|how)\b/.test(raw) || rest.some(function (s) { return !extra.list[s] && !extra.most[s]; }))) return;
        if (!best || g.stems.length > best.stems.length) {
          best = g; ranked = sup; buying = buy;
          // A question that ranks by what things cost: lowest first for "cheapest", highest for "most expensive".
          price = rest.some(function (s) { return extra.dear[s]; }) ? -1 : rest.some(function (s) { return extra.cheap[s]; }) ? 1 : 0;
        }
      });
    });
    // "which safehouses do I still have after the story": a question that
    // opens on a kind in the plural asks for the list, whatever follows;
    // the best single match goes above it.
    var opened = false;
    if (!best && LIST_OPENER) {
      // ...about the kind or the reader ("which safehouses do I", "what
      // boats are there"), not about someone else ("what cars does Moses want").
      var m = /^ (?:which|what) (?:are |were )?(?:the |all )*([a-z]+s) (?:are|were|is|can|could|do|did|should|will|would|have|has|there|to|i|you) /.exec(raw);
      if (m && stem(m[1]) !== m[1]) {
        var ms = stem(m[1]);
        groups().forEach(function (g) { if (!best && g.stems.length === 1 && g.stems[0] === ms) best = g; });
        opened = !!best;
      }
    }
    if (!best) return null;
    var members = groupMembers(best);
    if (!members.length) return null;
    return {
      term: best.term, label: best.label, type: best.type, kind: best.kind, param: best.param, browse: best.browse, menu: best.menu,
      stems: best.stems, ranked: ranked, buying: buying || opened, price: ranked ? price : 0,
      keys: members.map(function (m) { return m.key; }), members: members
    };
  }
  // The words that may stand beside a group word, as stems: those that
  // change nothing, those that rank ("best", "cheapest"), and for a class
  // of weapon the word for weapons itself.
  var SUPERLATIVES = 'best cheapest strongest fastest deadliest top good better most powerful worst expensive strong cheap';
  var extraStems = null;
  function groupExtra() {
    if (extraStems) return extraStems;
    function st(list) { var o = Object.create(null); list.split(' ').forEach(function (w) { o[w] = true; o[stem(w)] = true; }); return o; }
    extraStems = { list: st('all list every full complete whole which what every each'), plain: st(Object.keys(GROUP_EXTRA).join(' ')), most: st(SUPERLATIVES), buy: st(GROUP_BUY), weapon: st('weapon weapons gun guns'), vehicle: st('vehicle vehicles'), car: st('car cars'),
      cheap: st('cheapest cheap'), dear: st('expensive') };
    return extraStems;
  }

  // The fact a kind's price is kept in, where it answers "cheapest": what a garage is bought for (not the
  // BuckMe Gold price), the lowest price a tattoo design is sold at. "Most expensive" reads `high` where
  // the kind has one (a tattoo's dearest tier, price_to, stored only above price_from) and the price
  // otherwise. A car's register fee and a pelt's sale value are not what it costs, so cars and animals have none.
  var PRICE_SORTS = {
    location: { attr: 'price', label: 'Price to buy', what: 'the price to buy each one' },
    tattoo: { attr: 'price_from', label: 'Lowest price', what: 'the lowest price each design is sold at',
      high: 'price_to', highLabel: 'Highest price', highWhat: 'the highest price a source shows for each design, or its only price' }
  };
  function priceSort(g) {
    var d = PRICE_SORTS[g.type];
    if (!d) return null;
    var n = 0;
    (g.members || []).forEach(function (m) {
      var e = m.kind === 'entity' ? entByKey.get(m.key) : null;
      if (e && (e.facts || []).some(function (f) { return f.attribute === d.attr && typeof f.value === 'number'; })) n++;
    });
    if (n < 2) return null;
    var up = g.price < 0 && d.high;
    return { attr: d.attr, high: up ? d.high : null, label: up ? d.highLabel : d.label, what: up ? d.highWhat : d.what, dir: g.price };
  }

  function groupMembers(g) {
    if (g.type === 'guide') return guideList.map(function (x) { return { kind: 'guide', key: x.key }; });
    if (g.type === 'checklist') {
      return checklistList.filter(function (x) { return !g.kind || x.key.indexOf(g.kind) === 0; })
        .map(function (x) { return { kind: 'checklist', key: x.key }; });
    }
    var want = g.kind ? String(g.kind).toLowerCase() : null;
    return (entsByType.get(g.type) || []).filter(function (e) {
      if (e.isStub) return false;
      if (!want) return true;
      if (g.menu) return menuOf(e) === g.kind;
      if (String(e.sub.kind || '').toLowerCase() === want) return true;
      if (g.field) return String(e.sub[g.field] || '') === g.kind;
      var sv = e.sub.services;
      sv = Array.isArray(sv) ? sv : String(sv || '').split(/[,;]\s*/);
      return sv.some(function (x) { return String(x).toLowerCase() === want; });
    }).map(function (e) { return { kind: 'entity', key: e.key }; });
  }

  // "what is at Port Gellhorn", "things to do in Vice Beach": the place first,
  // then what is linked to it.
  // How much a named subject lifts what is attached to it (1 turns it off).
  var SUBJECT_BOOST = 1;
  // The weight of a guide's or checklist's lines in its own entry (0 turns it off).
  var LINE_WEIGHT = 0;
  // An entry's other names, when the reader uses one of them (0 turns it off),
  // and the shortest single word that counts as a name.
  var ALIAS_WEIGHT = 0;
  var ALIAS_SINGLE_MIN = 5;
  // The words an entry's links say about it ("sells", "contains") (0 turns it off).
  var REL_WEIGHT = 0.8;
  // An entry's rows (a venue's safes, a shop's stock) indexed by what they
  // say and point to, figures included (false: their strings only).
  var ROW_TEXT = true;
  // Weapon classes are groups ("shotguns", "sniper rifles") (false turns it off).
  var CLASS_GROUPS = true;
  // Words beside a group word that do not change it ("all", "full", "list")
  // count for nothing toward a match (false turns it off).
  var GROUP_FILL = true;
  // How much an entry the question names in full lifts itself (1 turns it off).
  var NAMED_BOOST = 2.5;
  // A note's asks (reader phrasings) weigh this much; its text weighs 3.
  var ASK_WEIGHT = 2.5;
  // A page or checklist holding one of the first CONTAINER_TOP notes ranks
  // at CONTAINER times that note's score (0 turns it off).
  var CONTAINER = 0.9, CONTAINER_TOP = 3;
  // A page that answers the kind of question asked (Game updates for an
  // update question) ranks just below this many results (round eight).
  var UPDATE_PAGE_AT = 3;
  // A note one of whose asks matches the question as a whole phrasing: at
  // least ASK_FIT_Q of the question's weight is in that one ask, and at
  // least ASK_FIT_A of the ask's words are in the question. Its score is
  // multiplied by ASK_PHRASE (1 turns it off). Off: measured in round
  // seven at x2 and x3, with asks at 2.5 and 1.5, it lowered the hold-out
  // (main 70.1 to 68.2-69.5) and a fresh list (70.0 to 66.7).
  var ASK_PHRASE = 1, ASK_FIT_Q = 0.75, ASK_FIT_A = 0.5;
  // Such a note is not outranked by an entry found in the first
  // ASK_OVER_TOP results, unless the reader typed the entry's exact name
  // (false turns it off). Off: measured in round seven on the hold-out
  // (ids ending 1 or 6), it lost two main questions and the dev half did
  // not gain.
  var ASK_OVER_ENTRIES = false, ASK_OVER_TOP = 20;
  // A fault question's negation as one hidden term of weight FAULT_W,
  // matching notes whose text or asks carry a fault word (false turns it
  // off). Any note but a sentiment or rumour, any entry, any page: tips,
  // bugs and open questions alone lost the plain how-to notes ("can't
  // switch characters") and the update that fixed the fault.
  var FAULT_SIGNAL = true, FAULT_W = 2, FAULT_STEM = '~fault';
  var FAULT_SKIP = { sentiment: true, rumour: true };
  var FAULT_TEXT = / (wont|won t|cant|can t|cannot|doesnt|does not|didnt|did not|isnt|is not|arent|not working|not showing|not appearing|no longer|never|greyed out|grayed out|stuck|missing|gone|disappeared|disappears|vanished|vanishes|broken|bugged|glitched|crash|crashes|crashed|freezes|frozen|fails|failed|blocked|softlock|softlocked|will not|would not|wouldnt) /;
  // An entry asked for by its kind and what it is ("the trophy for 100%
  // completion", "the mission where you rob the bank"): the reader does not
  // know its name, so it is not cut for a name that shares no word with the
  // question, and lifts by this much (0 turns the rule off).
  var KIND_BOOST = 2.5;
  // A result must cover this share of the best coverage any result reaches.
  var COVER_FLOOR = 0.6;
  // A question opening on a kind in the plural lists it (false turns it off).
  var LIST_OPENER = true;
  // An update question ("did the patch change the derby payout", "is the
  // duplication glitch still working"): its update words weigh UPDATE_TERM of
  // their usual weight, so the thing asked about leads, and a result that
  // mentions no update or fix is scaled by UPDATE_MISS (1 and 1 turn it off).
  // Round six: +1.0 main on the judged bank, seed and packages unchanged.
  var UPDATE_TERM = 0.4, UPDATE_MISS = 0.5;
  // ...and so do the words that frame such a question ("change", "still").
  var UPDATE_FRAME = 'change changed changes changing anything something still anymore work works working affect affected different after since same now';
  var UPDATE_WORDS = 'update updates updated patch patches patched hotfix fix fixes fixed nerf nerfed title';
  var updStems = null;
  function updateStems() {
    if (!updStems) { updStems = Object.create(null); UPDATE_WORDS.split(' ').forEach(function (w) { updStems[stem(w)] = true; updStems[w] = true; }); }
    return updStems;
  }
  // A "when" question lifts notes that state a moment (1 turns it off).
  var WHEN_BOOST = 1;
  // A moment: a chapter, a named mission ("after Daily Driver"), an unlock.
  var TIMING_TEXT = /\b([Cc]hapter \d|[Cc]h ?\d|[Pp]rologue|[Uu]nlocks?|[Uu]nlocked|opens up|from the start)\b|\b[Aa]fter (the )?[A-Z][a-z]/;
  var NEGATION_Q = /\b(not|never|no|wont|cant|cannot|didnt|doesnt|isnt|dont|wasnt|arent|havent|stopped|missing|broken|bug|bugged|glitch|stuck)\b/;
  var PLACE_Q = /\b(at|in|near|around|inside|on)\b/;
  // "what does Chuck's sell": a shop's own page lists what it stocks (null turns it off).
  var STOCK_Q = /\b(sell|sells|selling|stock|stocks|carry|carries)\b/;
  // `edgeOk(r, e)`, when the page gives one, says whether the link r of entry e may be drawn; the store
  // knows no reader position, so without one every link counts (the index build, tools).
  function placeLinks(key, edgeOk) {
    var set = Object.create(null);
    claimList.forEach(function (c) { if (c.entities.indexOf(key) >= 0) set['claim ' + c.key] = true; });
    entList.forEach(function (e) {
      if (e.sub && (e.sub.region === key || e.sub.location === key)) set['entity ' + e.key] = true;
    });
    var e = entByKey.get(key);
    if (e) {
      e.out.forEach(function (r) { if (!edgeOk || edgeOk(r, e)) set['entity ' + r.to] = true; });
      e.in.forEach(function (r) { if (!edgeOk || edgeOk(r, e)) set['entity ' + r.from] = true; });
    }
    return set;
  }

  function search(q, opts) {
    return query(q, opts).hits;
  }

  /* ---------- counts ---------- */

  function countBy(list, field) {
    var m = new Map();
    list.forEach(function (x) { m.set(x[field], (m.get(x[field]) || 0) + 1); });
    return m;
  }

  var domainCounts = countBy(claimList, 'domain');
  var typeCounts = countBy(entList.filter(function (e) { return !e.isStub; }), 'type');

  var schemaInfo = {};
  rows('schema_info').forEach(function (r) { schemaInfo[r.key] = r.value; });

  /* ---------- why a claim has the status it has ---------- */

  // One plain sentence, generated from the evidence itself, so a reader can
  // see the status is a rule applied to sources and not an opinion.
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function evidence(c) {
    var voices = { 1: new Set(), 2: new Set(), 3: new Set(), 4: new Set(), 5: new Set() };
    var read = 0, relayed = 0, against = 0, refused = 0;
    c.sources.forEach(function (l) {
      var s = srcByKey.get(l.source);
      if (!s) return;
      if (l.stance === 'contradicts') { against++; return; }
      if (l.stance !== 'supports') return;
      // D-054: a page from a site that refuses automated readers is listed, not counted.
      if (l.access === 'refused') { refused++; return; }
      // Two articles from one publisher are one voice; two Reddit threads are two.
      var voice = s.tier === 3 && s.community ? s.key : (s.publisherKey || s.key);
      (voices[s.tier] || voices[5]).add(voice);
      if (l.access === 'read') read++; else relayed++;
    });
    return {
      t1: voices[1].size, t2: voices[2].size, t3: voices[3].size, t4: voices[4].size, t5: voices[5].size,
      read: read, relayed: relayed, against: against, refused: refused
    };
  }

  function why(c) {
    var e = evidence(c);
    switch (c.status) {
      case 'confirmed':
        if (e.t1) return 'Rockstar states this directly.';
        if (e.t2 >= 2) return plural(e.t2, 'established source', 'independent established sources') + ' agree.';
        if (e.t2 && e.t3) return 'An established source and first-hand player reports agree.';
        return 'Supported by ' + plural(c.supportCount, 'source', 'sources') + '.';
      case 'reported':
        if (e.t2 === 1) return 'One established source reports this. Nobody independent has confirmed it yet.';
        if (e.t2 > 1) return plural(e.t2, 'established source', 'established sources') + ' report this.';
        if (e.t3 >= 2) return plural(e.t3, 'first-hand player report', 'separate first-hand player reports') + ', no outlet yet.';
        return 'Reported by ' + plural(c.supportCount, 'source', 'sources') + '.';
      case 'anecdotal':
        if (e.t3 && !e.read) return 'Player reports from ' + plural(e.t3, 'community thread', 'community threads') + ', relayed to the Almanac and not read first-hand.';
        if (e.t3) return plural(e.t3, 'first-hand player report', 'first-hand player reports') + ', not confirmed by an outlet.';
        if (e.t4) return 'Only sites that repeat other guides say this.';
        return 'Thin evidence: treat as a player report.';
      case 'lead':
        if (e.refused && !e.read && !e.relayed) return 'An unverified lead. Its supporting pages come from sites that refuse automated readers, so the Almanac has not read them.';
        return 'An unverified lead. No source that supports it has been read yet.';
      case 'disputed':
        return 'Credible sources disagree: ' + c.supportCount + ' for, ' + e.against + ' against.';
      case 'patched': {
        var pe = c.patchEffects.length ? entByKey.get(c.patchEffects[0].patch) : null;
        return pe ? 'This was true. ' + pe.name + ' changed it.' : 'This was true. A game update changed it.';
      }
      case 'debunked':
        return 'Checked and found false. Kept here because people still repeat it.';
      default:
        return '';
    }
  }

  /* ---------- public interface ---------- */

  function claims(filter) {
    if (!filter) return claimList;
    return claimList.filter(function (c) {
      if (filter.domain && c.domain !== filter.domain) return false;
      if (filter.kind && (Array.isArray(filter.kind) ? filter.kind.indexOf(c.kind) < 0 : c.kind !== filter.kind)) return false;
      if (filter.status && (Array.isArray(filter.status) ? filter.status.indexOf(c.status) < 0 : c.status !== filter.status)) return false;
      if (filter.tag && c.tags.indexOf(filter.tag) < 0) return false;
      if (filter.entity && c.entities.indexOf(filter.entity) < 0) return false;
      if (filter.audience && c.audiences.indexOf(filter.audience) < 0) return false;
      if (filter.dispute && c.dispute !== filter.dispute) return false;
      if (filter.community !== undefined && c.community !== filter.community) return false;
      if (filter.chapter && !(((c.chapterFrom || 1) <= filter.chapter) && ((c.chapterTo || c.chapterFrom || 5) >= filter.chapter))) return false;
      return true;
    });
  }

  VCA.store = {
    ready: claimList.length > 0 || entList.length > 0,

    meta: {
      dataAsOf: KB.data_as_of || schemaInfo.data_as_of || null,
      schemaVersion: KB.schema_version || schemaInfo.schema_version || null,
      digest: KB.input_digest || schemaInfo.input_digest || null,
      counts: {
        claims: claimList.length,
        entities: entList.filter(function (e) { return !e.isStub; }).length,
        sources: srcList.length, disputes: disputeList.length,
        guides: guideList.length, checklists: checklistList.length,
        runs: runList.length, tables: Object.keys(TABLES).length
      }
    },

    rows: rows,
    tableNames: function () { return Object.keys(TABLES).sort(); },
    lookup: lookup,
    label: label,

    claim: function (key) { return claimByKey.get(key) || claimRedirect.get(key) || null; },
    claims: claims,
    claimStrength: claimStrength,
    evidence: evidence,
    why: why,

    entity: function (key) { return entByKey.get(key) || entRedirect.get(key) || null; },
    entities: function (type) { return type ? (entsByType.get(type) || []) : entList; },
    images: function () { return imageList; },

    source: function (key) { return srcByKey.get(key) || null; },
    sources: function () { return srcList; },

    dispute: function (key) { return disputeByKey.get(key) || disputeRedirect.get(key) || null; },
    disputes: function () { return disputeList; },

    guide: function (key) { return guideByKey.get(key) || null; },
    guides: function () { return guideList.filter(function (g) { return g.state === 'published'; }); },

    checklist: function (key) { return checklistByKey.get(key) || null; },
    checklists: function () { return checklistList.filter(function (c) { return c.state === 'published'; }); },
    checklistItem: function (key) { return itemByKey.get(key) || null; },

    run: function (key) { return runByKey.get(key) || null; },
    runs: function () { return runList; },

    patches: function () { return patchList; },
    latestPatch: function () { return patchList.length ? patchList[0] : null; },

    chapters: function () { return chapterList; },
    missions: function (chapter) {
      return chapter ? mainMissions.filter(function (m) { return m.chapter === chapter; }) : mainMissions;
    },
    cutoffs: function () { return cutoffList; },
    storyOrder: storyOrder,

    tags: function () {
      return Array.from(tagByKey.values()).sort(function (a, b) { return b.count - a.count || cmp(a.key, b.key); });
    },
    tag: function (key) { return tagByKey.get(key) || null; },
    domains: function () {
      return lookup('domain').map(function (d) {
        return { code: d.code, label: d.label || label('domain', d.code), note: d.note || null, count: domainCounts.get(d.code) || 0 };
      }).filter(function (d) { return d.count > 0; });
    },
    types: function () {
      return lookup('entity_type').map(function (t) {
        return { code: t.code, label: t.label, count: typeCounts.get(t.code) || 0 };
      }).filter(function (t) { return t.count > 0; });
    },

    search: search,
    query: query,
    warmSearch: warmSearch,
    searchIntent: searchIntent,
    searchLoading: searchLoading,
    whenSearchReady: whenSearchReady,
    searchPage: searchPage,
    page: page,
    pages: pageList,
    mentions: mentions,
    vocabTrace: vocabTrace,
    indexExport: indexExport,
    indexInfo: indexInfo,
    adoptRank: adoptRank,
    rankInfo: rankInfo,
    whenRankReady: whenRankReady
  };
})();

/* Routes for things, in one place. ui.href and the views use this; nobody
 * builds an address by hand. */
(function () {
  'use strict';
  var VCA = window.VCA;

  function enc(s) { return encodeURIComponent(String(s)).replace(/%3A/gi, ':'); }

  VCA.href = function (kind, key, query) {
    var path;
    switch (kind) {
      case 'claim': path = '/c/' + enc(key); break;
      case 'entity': {
        var i = String(key).indexOf(':');
        path = i < 0 ? '/browse' : '/e/' + enc(key.slice(0, i)) + '/' + enc(key.slice(i + 1));
        break;
      }
      case 'source': path = '/sources/' + enc(key); break;
      case 'dispute': path = '/disputes/' + enc(String(key).replace(/^dispute\./, '')); break;
      case 'guide': path = '/guides/' + enc(key); break;
      case 'checklist': path = '/track/' + enc(key); break;
      case 'run': path = '/changes/' + enc(key); break;
      case 'chapter': path = '/chapter/' + enc(key); break;
      case 'type': path = '/browse/' + enc(key); break;
      case 'topic': path = '/topic/' + enc(key); break;
      case 'before': path = key ? '/before/' + enc(String(key).replace(/^mission:/, '')) : '/before'; break;
      case 'tag': path = '/search'; query = Object.assign({ tag: key }, query || {}); break;
      case 'search': path = '/search'; query = Object.assign(key ? { q: key } : {}, query || {}); break;
      case 'page': path = '/' + String(key || '').replace(/^\/+/, ''); break;
      default: path = '/';
    }
    var parts = [];
    Object.keys(query || {}).forEach(function (k) {
      var v = query[k];
      if (v === null || v === undefined || v === '') return;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    });
    return '#' + path + (parts.length ? '?' + parts.join('&') : '');
  };
})();

/* Route and action registries. Defined here, in the first script to load,
 * so that view files can register while they load; app.js (last) runs them. */
(function () {
  'use strict';
  var VCA = window.VCA;
  VCA._routes = VCA._routes || [];
  VCA._acts = VCA._acts || {};

  function compile(pattern) {
    var keys = [];
    var src = pattern.replace(/\/:([a-zA-Z]+)(\?)?/g, function (_, name, optional) {
      keys.push(name);
      return optional ? '(?:/([^/]+))?' : '/([^/]+)';
    });
    return { pattern: pattern, regex: new RegExp('^' + (src || '/') + '/?$'), keys: keys };
  }

  VCA.route = function (pattern, handler) {
    var r = compile(pattern);
    r.handler = handler;
    // A later registration of the same pattern replaces the earlier one.
    for (var i = 0; i < VCA._routes.length; i++) {
      if (VCA._routes[i].pattern === pattern) { VCA._routes[i] = r; return; }
    }
    VCA._routes.push(r);
  };

  VCA.act = function (name, fn) { VCA._acts[name] = fn; };
})();
