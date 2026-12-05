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
  var ACCESS_RANK = { read: 3, snippet: 2, relay: 1 };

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
      spoilsUntilChapter: r.spoils_until_chapter, spoilsUntilMission: null,
      dispute: null, originRun: null,
      tags: [], audiences: [], entities: [], sources: [], checks: [],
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
      out: [], in: [], claims: [], sources: []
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
      copyOf: null, note: r.note || null, claims: []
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
  rows('entity_redirect').forEach(function (r) {
    var e = entById.get(r.entity_id);
    if (e) entRedirect.set(r.old_key, e);
  });

  /* ---------- guides and checklists ---------- */

  var checklistById = new Map(), checklistByKey = new Map(), checklistList = [];
  rows('checklist').forEach(function (r) {
    var cl = {
      key: r.key, title: r.title, summary: r.summary || null, spoiler: r.spoiler || 0,
      chapterFrom: r.chapter_from, chapterTo: r.chapter_to, state: r.state || 'published',
      updatedOn: r.updated_on || null, items: []
    };
    checklistById.set(r.checklist_id, cl);
    checklistByKey.set(cl.key, cl);
    checklistList.push(cl);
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

  // A small in-memory index: one lower-cased haystack per document, with the
  // heading text kept apart so that a hit in a name outranks a hit in a body.
  var searchDocs = null;

  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9$%]+/g, ' ').trim();
  }

  function buildSearch() {
    var docs = [];
    claimList.forEach(function (c) {
      docs.push({ kind: 'claim', key: c.key, head: norm(c.text), body: norm((c.detail || '') + ' ' + c.tags.join(' ') + ' ' + (c.action || '')), weight: c.impact });
    });
    entList.forEach(function (e) {
      docs.push({ kind: 'entity', key: e.key, head: norm(e.name + ' ' + e.aliases.join(' ')), body: norm(e.summary || ''), weight: e.isStub ? 0 : 3 });
    });
    guideList.forEach(function (g) {
      if (g.state !== 'published') return;
      docs.push({ kind: 'guide', key: g.key, head: norm(g.title), body: norm(g.summary || ''), weight: 4 });
    });
    disputeList.forEach(function (d) {
      docs.push({ kind: 'dispute', key: d.key, head: norm(d.question || d.key), body: norm(d.settleBy || ''), weight: 2 });
    });
    srcList.forEach(function (s) {
      docs.push({ kind: 'source', key: s.key, head: norm(s.title + ' ' + (s.publisher || '')), body: norm((s.author || '') + ' ' + (s.community ? s.community.name : '')), weight: 0 });
    });
    return docs;
  }

  function search(q, opts) {
    opts = opts || {};
    var terms = norm(q).split(' ').filter(Boolean);
    if (!terms.length) return [];
    if (!searchDocs) searchDocs = buildSearch();
    var phrase = terms.join(' ');
    var hits = [];
    for (var i = 0; i < searchDocs.length; i++) {
      var d = searchDocs[i], score = 0, ok = true;
      if (opts.kind && d.kind !== opts.kind) continue;
      for (var t = 0; t < terms.length; t++) {
        var term = terms[t];
        var h = d.head.indexOf(term), b = h < 0 ? d.body.indexOf(term) : -1;
        if (h < 0 && b < 0) { ok = false; break; }
        if (h >= 0) {
          score += 10;
          if (h === 0 || d.head.charAt(h - 1) === ' ') score += 6;
        } else {
          score += 3;
        }
      }
      if (!ok) continue;
      if (terms.length > 1 && d.head.indexOf(phrase) >= 0) score += 12;
      if (d.head === phrase) score += 30;
      score += d.weight;
      hits.push({ kind: d.kind, key: d.key, score: score });
    }
    hits.sort(function (a, b) { return b.score - a.score || cmp(a.key, b.key); });
    return opts.limit ? hits.slice(0, opts.limit) : hits;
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
    var read = 0, relayed = 0, against = 0;
    c.sources.forEach(function (l) {
      var s = srcByKey.get(l.source);
      if (!s) return;
      if (l.stance === 'contradicts') { against++; return; }
      if (l.stance !== 'supports') return;
      // Two articles from one publisher are one voice; two Reddit threads are two.
      var voice = s.tier === 3 && s.community ? s.key : (s.publisherKey || s.key);
      (voices[s.tier] || voices[5]).add(voice);
      if (l.access === 'read') read++; else relayed++;
    });
    return {
      t1: voices[1].size, t2: voices[2].size, t3: voices[3].size, t4: voices[4].size, t5: voices[5].size,
      read: read, relayed: relayed, against: against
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

    source: function (key) { return srcByKey.get(key) || null; },
    sources: function () { return srcList; },

    dispute: function (key) { return disputeByKey.get(key) || null; },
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

    search: search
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
