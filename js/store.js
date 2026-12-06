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
    'these those there theres here what whats which who whom whose where wheres when whens why how hows ' +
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
    [/\bslow mo\b/g, 'slow motion']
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
    ['turn on', ['on', 'enable']]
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
      .replace(/['‘’`´]/g, '')
      .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
      .replace(/\$?(\d+(?:\.\d+)?)\s?k\b/g, function (_, n) { return String(Math.round(parseFloat(n) * 1000)); })
      .replace(/\$(\d+(?:\.\d+)?)\s?(m|million)\b/g, function (_, n) { return String(Math.round(parseFloat(n) * 1000000)); })
      .replace(/(\d)(fps|gb|hz)\b/g, '$1 $2')
      .replace(/\bgta\s?(v|5|five)\b/g, 'gta5')
      .replace(/\+/g, ' plus ').replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }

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

  var IX = null;   // the index, built on the first search

  function buildIndex() {
    var docs = [], post = new Map(), surface = new Map();
    var t0 = Date.now();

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
            Object.keys(x).forEach(function (j) { if (typeof x[j] === 'string') field(d, x[j], 1.2); });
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

    claimList.forEach(function (c) {
      var d = addDoc('claim', c.key, (STATUS_PRIOR[c.status] || 0.85) * (0.96 + 0.02 * (c.impact || 1)));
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
    });

    entList.forEach(function (e) {
      var d = addDoc('entity', e.key, e.isStub ? 0.7 : 1);
      field(d, e.name, 6, { name: true });
      if (e.type === 'chapter') field(d, e.name.replace(/^Chapter\s+\d+\s*[:.\-–—]\s*/i, ''), 5, { name: true });
      e.aliases.forEach(function (a) { field(d, a, 5, { name: true }); });
      field(d, label('entity_type', e.type), 1.5);
      field(d, e.summary, 2);
      subText(e, d);
      e.facts.forEach(function (f) { field(d, f.label + ' ' + (f.value === null ? '' : f.value) + ' ' + (f.unit || ''), 1.2); });
      e.levels.forEach(function (l) { field(d, (l.name || '') + ' ' + (l.effect || ''), 0.8); });
      if (e.missable) field(d, 'missable ' + (e.missable.note || '') + ' ' + (e.missable.recoverHow || ''), 1);
      e.out.forEach(function (r) { entityNames(r.to).forEach(function (n) { field(d, n, 0.8); }); });
      e.in.forEach(function (r) { entityNames(r.from).forEach(function (n) { field(d, n, 0.8); }); });
      if (e.chapter) field(d, 'chapter ' + e.chapter, 0.8);
      // "the latest patch" is whichever patch is newest in this build.
      if (patchList.length && patchList[0] === e) field(d, 'latest newest recent current update patch', 2);
    });

    guideList.forEach(function (g) {
      if (g.state !== 'published') return;
      var d = addDoc('guide', g.key, 1);
      field(d, g.title, 5, { name: true });
      field(d, g.summary, 2);
      g.sections.forEach(function (s) {
        field(d, s.heading, 1.2);
        s.blocks.forEach(function (b) { if (b.prose) field(d, b.prose, 0.8); });
      });
    });

    checklistList.forEach(function (cl) {
      if (cl.state !== 'published') return;
      var d = addDoc('checklist', cl.key, 1);
      field(d, cl.title, 5, { name: true });
      field(d, cl.summary, 2);
      if (cl.chapterFrom && cl.chapterFrom === cl.chapterTo) field(d, 'chapter ' + cl.chapterFrom, 1);
    });

    disputeList.forEach(function (dp) {
      var d = addDoc('dispute', dp.key, 0.9);
      field(d, dp.question || dp.key, 3);
      field(d, dp.settleBy, 1);
      field(d, dp.resolution, 1);
    });

    srcList.forEach(function (s) {
      var d = addDoc('source', s.key, 0.4);
      field(d, s.title, 2);
      field(d, s.publisher, 2);
      field(d, s.author, 1);
      if (s.community) field(d, s.community.name, 1);
    });

    // Postings: word → [doc, weight, doc, weight, ...]
    docs.forEach(function (d, i) {
      d.w.forEach(function (weight, s) {
        var p = post.get(s);
        if (!p) post.set(s, (p = []));
        p.push(i, weight);
      });
    });
    var vocab = Array.from(post.keys());
    var synonyms = new Map();
    Object.keys(SYNONYMS).forEach(function (k) {
      synonyms.set(stem(k), SYNONYMS[k].split(' ').map(stem));
    });
    var phrases = PHRASES.map(function (p) {
      return { words: words(p[0], true).map(function (x) { return x.w; }), alts: p[1].map(stem), text: p[0] };
    });
    return { docs: docs, post: post, vocab: vocab, surface: surface, synonyms: synonyms, phrases: phrases, ms: Date.now() - t0 };
  }

  function sharedRoot(a, b) {
    var n = Math.min(a.length, b.length), i = 0;
    while (i < n && a.charAt(i) === b.charAt(i)) i++;
    return i;
  }

  function idf(s) {
    var p = IX.post.get(s);
    return p ? Math.log(1 + IX.docs.length / (p.length / 2)) : 0;
  }

  // Bounded edit distance with adjacent transpositions; > max returns max + 1.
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

  // The reader's words, as terms. Each term has alternatives: the word
  // itself, words it is the start of, synonyms, and (only when nothing else
  // matches) the nearest spelling in the index.
  function parse(q) {
    var text = ' ' + norm(q) + ' ';
    var intent = { count: /\bhow (many|much)\b|\b(cost|costs|price|pay|pays|worth|limit|cap)\b/.test(text) };
    REWRITES.forEach(function (r) { text = text.replace(r[0], r[1]); });
    var raw = text.split(' ').filter(Boolean).map(function (w) { return CANON[w] || w; });
    var terms = [], ignored = [];

    var i = 0;
    while (i < raw.length) {
      var ph = null;
      for (var p = 0; p < IX.phrases.length && !ph; p++) {
        var pw = IX.phrases[p].words;
        if (pw.length && raw.slice(i, i + pw.length).join(' ') === pw.join(' ')) ph = IX.phrases[p];
      }
      if (ph) {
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
      if (!exact && !t.phrase && !alts.some(function (a) { return a.how === 'prefix' || a.how === 'synonym'; }) && t.surface.length >= 5 && !/\d/.test(t.surface)) {
        var max = t.surface.length >= 8 ? 2 : 1, best = max + 1, found = [];
        for (var x = 0; x < IX.vocab.length; x++) {
          var c2 = IX.vocab[x];
          if (Math.abs(c2.length - t.stem.length) > max || /\d/.test(c2)) continue;
          var dist = editDistance(t.stem, c2, max);
          if (dist < best) { best = dist; found = [c2]; } else if (dist === best && dist <= max) found.push(c2);
        }
        if (best <= max) {
          found.sort(function (a, b) { return idf(a) - idf(b); }).slice(0, 3).forEach(function (s) { add(s, 0.62, 'typo'); });
          var top = found[0];
          t.typo = top ? (IX.surface.get(top) || top) : null;
        }
      }
      t.alts = alts;
      t.imp = exact ? idf(alts[0].s) : (alts.length ? Math.max.apply(null, alts.map(function (a) { return idf(a.s) * a.q; })) : Math.log(1 + IX.docs.length));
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

  function query(q, opts) {
    opts = opts || {};
    if (!IX) IX = buildIndex();
    var P = parse(q);
    var T = P.terms, nT = T.length, N = IX.docs.length;
    var empty = { q: q, terms: [], hits: [], mode: 'none', missing: [], corrected: [], ignored: P.ignored };
    if (!nT) return empty;

    // Best contribution of each term to each document, and how it matched.
    var best = [], how = [], impTotal = 0;
    T.forEach(function (t, ti) {
      var b = new Float32Array(N), h = new Array(N);
      t.alts.forEach(function (a) {
        var p = IX.post.get(a.s), wIdf = a.w;
        for (var k = 0; k < p.length; k += 2) {
          var v = wIdf * p[k + 1];
          if (v > b[p[k]]) { b[p[k]] = v; h[p[k]] = a.how; }
        }
      });
      best.push(b); how.push(h);
      t.cover = FILLER[t.surface] ? 0 : t.imp;
      impTotal += t.cover;
    });
    var queryName = T.map(function (t) { return t.stem; }).join(' ');
    var altSet = Object.create(null);
    T.forEach(function (t) { t.alts.forEach(function (a) { altSet[a.s] = true; }); });

    var scored = [], maxCov = 0;
    for (var d = 0; d < N; d++) {
      var doc = IX.docs[d];
      if (opts.kind && doc.kind !== opts.kind) continue;
      var sum = 0, cov = 0, matched = [], vias = {};
      for (var ti = 0; ti < nT; ti++) {
        var v = best[ti][d];
        if (v > 0) { sum += v; cov += T[ti].cover; matched.push(ti); vias[ti] = how[ti][d]; }
      }
      if (!matched.length) continue;
      cov = impTotal ? cov / impTotal : 1;
      var score = sum * (0.15 + 0.85 * cov * cov);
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
      var exactName = false, namePrec = 0;
      for (var ni = 0; ni < doc.names.length; ni++) {
        var nm = doc.names[ni];
        if (!nm.s) continue;
        if (nm.s === queryName) { exactName = true; namePrec = 1; break; }
        var toks = nm.s.split(' '), got = 0;
        for (var tk = 0; tk < toks.length; tk++) if (altSet[toks[tk]]) got++;
        if (got / nm.n > namePrec) namePrec = got / nm.n;
        if (toks.length === nm.n && (' ' + queryName + ' ').indexOf(' ' + nm.s + ' ') >= 0) score += 2.5 * toks.length;
      }
      // A bare name wants the entry; a question that happens to be a name
      // ("how many trophies are there") wants the note that answers it.
      if (exactName) score += P.natural ? 8 : 30;
      // An entry that only shares a word with the query ("Back Country
      // Radio" for "radio stations") is not what was asked for.
      if (doc.names.length) score *= 0.55 + 0.45 * namePrec;
      score *= doc.prior;
      if (doc.kind === 'claim') {
        if (P.intent.count && doc.digits) score *= 1.35;
        if (P.intent.count) {
          for (var ci = 0; ci < nT; ci++) {
            if (T[ci].alts.some(function (a) { return doc.nb.has(a.s); })) { score *= 1.3; break; }
          }
        }
        if (P.natural) score *= 1.25;
      } else if (doc.kind === 'source' && P.natural) {
        score *= 0.6;
      }
      if (cov > maxCov) maxCov = cov;
      scored.push({ kind: doc.kind, key: doc.key, score: score, cov: cov, matched: matched, via: vias, exact: exactName });
    }

    // Keep what covers a fair share of the best coverage reached.
    var floor = maxCov * 0.6;
    var hits = scored.filter(function (h) { return h.cov >= floor - 1e-9; });
    hits.sort(function (a, b) { return b.score - a.score || cmp(a.key, b.key); });
    hits.forEach(function (h) { h.score = Math.round(h.score * 100) / 100; });

    var anyMatch = new Array(nT);
    scored.forEach(function (h) { h.matched.forEach(function (ti) { anyMatch[ti] = true; }); });
    return {
      q: q,
      terms: T.map(function (t) { return { word: t.surface, typo: t.typo, imp: t.imp }; }),
      hits: opts.limit ? hits.slice(0, opts.limit) : hits,
      total: hits.length,
      mode: !hits.length ? 'none' : maxCov >= 0.999 ? 'all' : 'partial',
      missing: T.filter(function (t, i) { return !anyMatch[i]; }).map(function (t) { return t.surface; }),
      corrected: T.filter(function (t) { return t.typo; }).map(function (t) { return { typed: t.surface, used: t.typo }; }),
      ignored: P.ignored,
      indexMs: IX.ms
    };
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

    search: search,
    query: query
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
