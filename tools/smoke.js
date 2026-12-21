#!/usr/bin/env node
/* Vice City Almanac · smoke test
 *
 * Loads the site's scripts the way index.html does (minus the DOM), then
 * calls every registered route in several reader positions with real keys.
 *
 *   1. No route may throw, and each must return { title, html }.
 *   2. Spoiler leak hunt: at every reader position but "finished", no page
 *      may contain a name the visibility rule holds from that reader, in its
 *      text, its attributes or its addresses, in any case, with or without a
 *      leading article; and no string the redactor rewrote may open a
 *      sentence with a lower-case stand-in, hold two stand-ins in one
 *      sentence, or put a stand-in straight after a type word.
 *
 * Run from the repository root:  node tools/smoke.js [--verbose]
 * Exit code 1 on any failure. Used by tools/check.py.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const VERBOSE = process.argv.includes('--verbose');

/* ---------- the runner: --list, --only, --shard, --merge, --times ----------
 *   node tools/smoke.js                       every case at every position (the gate)
 *   node tools/smoke.js --list                the case names, in the order they run
 *   node tools/smoke.js --only a,b            those cases alone ("pages" is the route
 *                                             table at every position); seconds, not minutes
 *   node tools/smoke.js --shard i/n --out f   shard i of n, its results written to f
 *   node tools/smoke.js --merge f1 f2 ...     the shards joined: the report one
 *                                             unsharded run prints, and its exit code
 *   --times                                   seconds per unit
 *   --write-costs f                           (unsharded or --merge) the seconds per
 *                                             unit, written to f for the next split
 * The units: each reader position's setup, each route at each position, and
 * each case. Each unit runs in exactly one shard; what every shard does alike (loading the scripts, the lines between
 * cases) is taken from shard 1, and the shards must agree on it. An unsharded
 * run is merged the same way, from itself, so the two cannot drift apart.
 * The checks that need the whole run (a fixture that must have been met
 * somewhere, the leak and page-fault lists, the counts in the report) are
 * made once, on the merged results (finalReport). */
const ARGV = process.argv.slice(2);
const argOf = (flag) => { const i = ARGV.indexOf(flag); return i >= 0 && i + 1 < ARGV.length ? ARGV[i + 1] : null; };
const RUN = { only: null, shard: null, out: argOf('--out'), times: ARGV.includes('--times') };
if (ARGV.includes('--only')) RUN.only = String(argOf('--only') || '').split(',').map((s) => s.trim()).filter(Boolean);
if (ARGV.includes('--shard')) {
  const m = /^(\d+)\/(\d+)$/.exec(argOf('--shard') || '');
  if (!m || +m[1] < 1 || +m[1] > +m[2]) { console.error('smoke: --shard wants i/n, with 1 <= i <= n'); process.exit(2); }
  RUN.shard = { i: +m[1], n: +m[2] };
  if (!RUN.out) { console.error('smoke: --shard needs --out <file>, for --merge'); process.exit(2); }
}
if (RUN.only && RUN.shard) { console.error('smoke: --only and --shard do not combine'); process.exit(2); }
// A flag this file does not know stops the run, rather than starting a full
// one ("--help" is not a request for an hour of smoke).
const KNOWN_FLAGS = ['--verbose', '--list', '--times', '--merge', '--only', '--shard', '--out', '--write-costs', '--verify-prefilter'];
const VALUE_FLAGS = ['--only', '--shard', '--out', '--write-costs'];
ARGV.forEach((a, i) => {
  if (/^--/.test(a) && KNOWN_FLAGS.indexOf(a) < 0) { console.error('smoke: unknown flag ' + a + '; flags: ' + KNOWN_FLAGS.join(' ')); process.exit(2); }
  if (!/^--/.test(a) && VALUE_FLAGS.indexOf(ARGV[i - 1]) < 0 && !(ARGV.indexOf('--merge') >= 0 && i > ARGV.indexOf('--merge'))) { console.error('smoke: what is "' + a + '"? (files follow --merge; flags: ' + KNOWN_FLAGS.join(' ') + ')'); process.exit(2); }
});
// The seconds each unit took, written by a run with --write-costs
// (python tools/check.py --quick --write-smoke-costs). Only the split reads
// them: a unit not listed counts 1, and a stale figure makes the shards
// uneven, never wrong. The report says when units are not measured.
const COST_FILE = path.join(ROOT, 'tools', 'smoke-costs.json');
let UNIT_COST = {};
try { UNIT_COST = JSON.parse(fs.readFileSync(COST_FILE, 'utf8')).seconds || {}; } catch (err) { UNIT_COST = {}; }

// The cases, read from this file: every top-level "name();" line and every
// "caseOf(function name() {" after the line that opens them.
function caseList() {
  const src = fs.readFileSync(__filename, 'utf8').split(/\r?\n/);
  const at = src.indexOf('/* ---------- the cases ---------- */');
  const out = [];
  src.slice(at + 1).forEach((l) => {
    let m = /^([A-Za-z_]\w*)\(\);$/.exec(l);
    if (m) { out.push(m[1]); return; }
    m = /^caseOf\(function (\w+)\(\) \{/.exec(l);
    if (m) out.push(m[1]);
  });
  return out;
}
if (ARGV.includes('--list')) {
  console.log('pages\t(the route table, at every reader position)');
  caseList().forEach((n) => console.log(n));
  process.exit(0);
}
if (RUN.only) {
  const known = new Set(['pages'].concat(caseList()));
  const bad = RUN.only.filter((n) => !known.has(n));
  if (bad.length || !RUN.only.length) { console.error('smoke: no such case: ' + (bad.join(', ') || '(none given)') + '; --list names them'); process.exit(2); }
}
if (ARGV.includes('--merge')) {
  const files = ARGV.slice(ARGV.indexOf('--merge') + 1).filter((a, i, all) => !/^--/.test(a) && !/^--(write-costs|out)$/.test(all[i - 1] || ''));
  let parts;
  try { parts = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (err) { console.error('smoke: a shard\'s results could not be read: ' + err.message); process.exit(1); }
  finalReport(mergeResults(parts));
}

// The route-table units, in the order an unsharded run meets them: at each
// position its setup ("pos:<position>"), then each route ("pos:<position>|<route>").
function routeRuns(route) { return !(route.pattern === '/lab' && !VCA.ui); }
function routeUnit(st, route) { return 'pos:' + st.name + '|' + route.pattern; }
function positionUnits() {
  const out = [];
  STATES.forEach((st) => { out.push('pos:' + st.name); routes.filter(routeRuns).forEach((r) => out.push(routeUnit(st, r))); });
  return out;
}

// Which shard runs a unit: the longest first, each to the shard with the
// least so far (ties to the lower number). The same in every shard.
let ASSIGN = null;
function assignment() {
  if (ASSIGN) return ASSIGN;
  const units = positionUnits().concat(caseList().map((n) => 'case:' + n));
  const cost = (u) => (UNIT_COST[u] !== undefined ? UNIT_COST[u] : 1);
  const order = units.slice().sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : a > b ? 1 : 0));
  const load = new Array(RUN.shard.n).fill(0);
  ASSIGN = {};
  order.forEach((u) => {
    let k = 0;
    for (let j = 1; j < load.length; j++) if (load[j] < load[k]) k = j;
    ASSIGN[u] = k + 1; load[k] += cost(u);
  });
  return ASSIGN;
}
function unitSelected(unit) {
  if (RUN.only) return RUN.only.indexOf(unit.startsWith('pos:') ? 'pages' : unit.slice(5)) >= 0;
  if (RUN.shard) return assignment()[unit] === RUN.shard.i;
  return true;
}
// A case runs through caseOf: in its own segment, or not at all here.
function caseOf(fn) {
  const name = fn.name;
  return function () {
    segBegin('case:' + name);
    try {
      if (unitSelected('case:' + name)) { SEG[SEG.length - 1].ran = true; return fn.apply(this, arguments); }
    } finally { segBegin('tail:' + name); }
  };
}
// The "name();" cases are bound to caseOf before they run (the
// function names are the cases' own, so this file's lines stay as written).
function bindCases(names) {
  // eslint-disable-next-line no-eval
  names.forEach((n) => { if (/^[A-Za-z_]\w*$/.test(n) && eval('typeof ' + n) === 'function') eval(n + ' = caseOf(' + n + ')'); });
}

/* ---------- a window without a DOM ---------- */

const storage = {};
const noop = () => {};
// The window's own listeners, kept so a case can deliver a storage event to
// them as the browser would (otherTabRules).
const WIN_ON = {};
const fakeEl = () => ({
  setAttribute: noop, removeAttribute: noop, getAttribute: () => null, appendChild: noop,
  addEventListener: noop, querySelector: () => null, querySelectorAll: () => [],
  contains: () => false, focus: noop, style: {}, dataset: {}, classList: { add: noop, remove: noop, toggle: noop },
  hidden: false, innerHTML: '', textContent: ''
});
const win = {
  console,
  localStorage: {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; }
  },
  addEventListener: (t, fn) => { (WIN_ON[t] = WIN_ON[t] || []).push(fn); }, removeEventListener: noop,
  setTimeout, clearTimeout,
  matchMedia: () => ({ matches: true, addEventListener: noop, addListener: noop }),
  navigator: { storage: null, clipboard: null, userAgent: 'smoke' },
  location: { hash: '#/', href: 'http://localhost/', protocol: 'http:' },
  history: { replaceState: noop, pushState: noop, back: noop, scrollRestoration: 'auto' },
  scrollTo: noop, scrollY: 0, innerWidth: 375,
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  document: {
    readyState: 'loading', // app.js waits for DOMContentLoaded, which never comes: no boot
    addEventListener: noop, getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [], createElement: fakeEl, documentElement: fakeEl(), body: fakeEl(),
    activeElement: null, title: ''
  }
};
const WIN_BASE = Object.keys(win); // what a second tab's window is built from
win.window = win;
win.self = win;
win.globalThis = win;
const ctx = vm.createContext(win);

/* ---------- load scripts in index.html order ---------- */

function scriptOrder() {
  const fallback = ['js/kb.js', 'js/store.js', 'js/profile.js', 'js/ui.js', 'js/views-home.js',
    'js/views-play.js', 'js/views-ref.js', 'js/views-search.js', 'js/views-know.js', 'js/lab.js', 'js/app.js'];
  const index = path.join(ROOT, 'index.html');
  if (!fs.existsSync(index)) return fallback;
  const html = fs.readFileSync(index, 'utf8');
  const found = [];
  const re = /<script\b[^>]*\bsrc="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) found.push(m[1].replace(/\?.*$/, ''));
  return found.length ? found : fallback;
}

const failures = [];
const notes = [];
function fail(msg) { failures.push(msg); }
// The run is kept in segments ("load", "pos:<position>", "case:<name>",
// "tail:<name>"): each holds the failures and notes it added, what it added to
// the lists kept by key (trackMap), what it added to the counters, and its
// seconds. --merge puts the segments of every shard back in one order.
const SEG = [];
const MAPS = [];
let COUNTERS = () => ({});
function lateMark() { return '\u0000late:'; } // a note whose {counter} is filled in from the whole run
function late(text) { return lateMark() + text; }
function trackMap(name, map, cap, dedup) { MAPS.push({ name, map, cap, dedup: !!dedup, seen: new Map() }); }
function segClose() {
  const s = SEG[SEG.length - 1];
  if (!s || s.closed) return;
  s.closed = true;
  s.failures = failures.slice(s.f0); s.notes = notes.slice(s.n0);
  s.seconds = Number(process.hrtime.bigint() - s.t0) / 1e9;
  s.maps = {};
  MAPS.forEach((m) => {
    const add = [];
    m.map.forEach((list, key) => {
      const had = m.seen.get(key) || 0;
      if (list.length > had || !m.seen.has(key)) { add.push([key, list.slice(had)]); m.seen.set(key, list.length); }
    });
    if (add.length) s.maps[m.name] = add;
  });
  const c = COUNTERS(), d = {};
  Object.keys(c).forEach((k) => { const v = c[k] - (s.c0[k] || 0); if (v) d[k] = v; });
  s.counters = d;
}
function segBegin(label) {
  segClose();
  SEG.push({ label, ran: !/^(case|pos):/.test(label), f0: failures.length, n0: notes.length, t0: process.hrtime.bigint(), c0: COUNTERS() });
}
segBegin('load');

for (const rel of scriptOrder()) {
  if (/^https?:/.test(rel)) { fail('index.html loads a third-party script: ' + rel); continue; }
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) { fail('index.html names a script that does not exist: ' + rel); continue; }
  try {
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: rel });
  } catch (err) {
    fail('script failed to load: ' + rel + ' — ' + (err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err));
  }
  if (/(^|\/)kb\.js$/.test(rel)) { addFixture(); addClipFixture(); addAheadFixture(); addKeptFixture(); addLeadFixture(); addMemberFixture(); addWhereFixture(); addPriceToFixture(); }
}

/* ---------- the held-with-an-action fixture (round thirteen) ----------
 * One note added to the export before the store reads it, whatever the data
 * holds: graded 2, so it is held from every reader short of the end, with a
 * grade 0 action, so its action is shown (vis.split passes it in `shown`).
 * Its key spells a grade 2 name of two words, and a run re-checks it with a
 * status change, so the Changes page lists it. While it is held, no page may
 * print its key, its text or the run's remark on it; its action may show.
 * A view that takes `split.shown` and prints a note itself, rather than
 * through ui.claimList, is caught here. */
/* ---------- the clip-boundary fixture (round fourteen) ----------
 * A held one-word name ("Quillfeather", a grade 3 person) and an open place
 * whose name begins with it ("Quillfeather Point", grade 0). An open grade 0
 * note on a control names the place so that a title clipped at 110 (the
 * Controls page, VCA.vis.title) would end on the held word alone. ui.esc
 * would then stand it in, so the title would read "a character you have not
 * met…" where the note names an open place. The drawn title must be the
 * note's own words cut short; the counts prove it was drawn. */
var CLIP; // set by addClipFixture(), while the scripts load
function addClipFixture() {
  const t = win.VCA_KB && win.VCA_KB.tables;
  if (!t || !t.claim || !t.entity || !t.claim_entity) { fail('clip fixture: the export lacks the tables it needs'); return; }
  const col = (tb) => Object.fromEntries(tb.cols.map((c, i) => [c, i]));
  const E = col(t.entity), C = col(t.claim), L = col(t.claim_entity);
  const ctl = t.entity.rows.find((r) => r[E.entity_type] === 'control' && r[E.spoiler] === 0 && !r[E.is_stub]);
  if (!ctl) { notes.push('clip fixture: no open control to hang the note on; not added'); return; }
  let eid = Math.max.apply(null, t.entity.rows.map((r) => r[E.entity_id]));
  const ent = (key, type, name, grade) => {
    const r = t.entity.rows[0].slice().map(() => null);
    r[E.entity_id] = ++eid; r[E.key] = key; r[E.entity_type] = type; r[E.name] = name; r[E.summary] = null;
    r[E.spoiler] = grade; r[E.chapter_number] = null; r[E.domain] = 'story-structure'; r[E.is_stub] = 0;
    t.entity.rows.push(r);
    return r;
  };
  ent('character:smoke-quillfeather', 'character', 'Quillfeather', 3);
  ent('region:smoke-quillfeather-point', 'region', 'Quillfeather Point', 0);
  // Pad so that slice(0, 109) ends inside "Point": the clip then drops "Po"
  // and the words before it end on "Quillfeather".
  const head = 'Smoke clip fixture: a title cut at a word must never end on the front of the open place ';
  const pad = 'so '.repeat(Math.max(0, Math.ceil((94 - head.length) / 3)));
  let pre = (head + pad).slice(0, 94);
  pre = pre.replace(/\s*\S*$/, '') + ' ';
  while (pre.length < 94) pre = pre.replace(/ $/, '. ');
  const text = pre + 'Quillfeather Point, which shares its first word with a held name.';
  const raw = text.slice(0, 109).replace(/\s+\S*$/, '');
  if (!/ Quillfeather$/.test(raw)) { fail('clip fixture: the text does not put the boundary inside the open name (' + JSON.stringify(raw.slice(-30)) + ')'); return; }
  const id = Math.max.apply(null, t.claim.rows.map((r) => r[C.claim_id])) + 1;
  const row = t.claim.rows[0].slice();
  const set = (k, v) => { if (k in C) row[C[k]] = v; };
  set('claim_id', id); set('key', 'settings-controls.smoke-clip-fixture'); set('domain', 'settings-controls'); set('text', text); set('detail', null);
  set('kind', 'tip'); set('status', 'confirmed'); set('spoiler', 0); set('chapter_from', null); set('chapter_to', null); set('dispute_id', null);
  set('platform', null); set('action', null); set('action_spoiler', null); set('spoils_until_chapter', null); set('spoils_until_mission_id', null);
  t.claim.rows.push(row);
  const link = t.claim_entity.cols.map(() => null);
  link[L.claim_id] = id; link[L.entity_id] = ctl[E.entity_id]; if ('ordinal' in L) link[L.ordinal] = -1;
  t.claim_entity.rows.push(link);
  CLIP = { key: 'settings-controls.smoke-clip-fixture', text, head: head.slice(0, 40), drawnHeld: 0, drawnOpen: 0 };
}

/* ---------- the action-past-the-horizon fixture (round fourteen) ----------
 * A grade 2 note from Chapter 5 with a grade 0 action, re-checked by a run
 * with a status change so the Changes page lists it. At a position whose
 * horizon is short of Chapter 5 its action must print nowhere (the check on
 * every page below); at Chapter 4 (horizon 5) it must be offered, so the
 * path is known to have been drawn. */
/* ---------- the lead-note fixture ----------
 * An entry's page leads with a note about the entry itself, even when that
 * note falls in a later group than a list note that names it among others.
 * One open place with two open notes: its own note (first link the place,
 * a plain fact: Background) and a list note whose first link is another open
 * place and whose wording puts it under "Where, how and what to do" ("is in").
 * The first note drawn on the place's page must be its own. */
var LEAD; // set by addLeadFixture(), while the scripts load
function addLeadFixture() {
  const t = win.VCA_KB && win.VCA_KB.tables;
  if (!t || !t.claim || !t.entity || !t.claim_entity) { fail('lead fixture: the export lacks the tables it needs'); return; }
  const col = (tb) => Object.fromEntries(tb.cols.map((c, i) => [c, i]));
  const E = col(t.entity), C = col(t.claim), L = col(t.claim_entity);
  const other = t.entity.rows.find((r) => r[E.entity_type] === 'region' && r[E.spoiler] === 0 && !r[E.is_stub]);
  if (!other) { fail('lead fixture: no open region to name in the list note'); return; }
  const place = t.entity.rows[0].slice().map(() => null);
  place[E.entity_id] = Math.max.apply(null, t.entity.rows.map((r) => r[E.entity_id])) + 1; place[E.key] = 'location:smoke-lead-fixture';
  place[E.entity_type] = 'location'; place[E.name] = 'Smoke Lead Fixture Plaza'; place[E.summary] = null; place[E.spoiler] = 0;
  place[E.chapter_number] = null; place[E.domain] = 'world-activities'; place[E.is_stub] = 0;
  t.entity.rows.push(place);
  let id = Math.max.apply(null, t.claim.rows.map((r) => r[C.claim_id]));
  const note = (key, text, links) => {
    const row = t.claim.rows[0].slice();
    const set = (k, v) => { if (k in C) row[C[k]] = v; };
    set('claim_id', ++id); set('key', key); set('domain', 'world-activities'); set('text', text); set('detail', null); set('kind', 'fact');
    set('status', 'confirmed'); set('spoiler', 0); set('chapter_from', null); set('chapter_to', null); set('platform', null); set('impact', null);
    set('dispute_id', null); set('action', null); set('action_spoiler', null); set('spoils_until_chapter', null); set('spoils_until_mission_id', null);
    t.claim.rows.push(row);
    links.forEach((eid, i) => { const l = t.claim_entity.cols.map(() => null); l[L.claim_id] = id; l[L.entity_id] = eid; l[L.ordinal] = i; t.claim_entity.rows.push(l); });
  };
  note('world-activities.smoke-lead-fixture-list', 'Smoke lead fixture list: one place is in the north and the plaza is in the south.', [other[E.entity_id], place[E.entity_id]]);
  note('world-activities.smoke-lead-fixture-own', 'Smoke lead fixture: the plaza is a public square with a fountain.', [place[E.entity_id]]);
  LEAD = { own: 'world-activities.smoke-lead-fixture-own', list: 'world-activities.smoke-lead-fixture-list' };
}
function leadFixture() {
  if (!LEAD) return;
  profile.reset(); profile.placeAt({ stage: 'finished' });
  const page = routes.find((r) => r.pattern === '/e/:type/:slug');
  if (!page) { fail('lead fixture: no entry page route'); return; }
  const html = page.handler({ type: 'location', slug: 'smoke-lead-fixture' }, {}).html || '';
  // By its heading: a page of four sections or more repeats every section
  // name in its "On this page" row, above the sections.
  const at = html.search(/<h2 class="shead-title"[^>]*>What is known/);
  const first = at < 0 ? null : (/data-claim="([^"]+)"/.exec(html.slice(at)) || [])[1];
  if (html.indexOf(LEAD.list) < 0) fail('lead fixture: the list note is not on the page, so the order was not tested');
  else if (first !== LEAD.own) fail('lead fixture: the page leads with ' + JSON.stringify(first) + ', not its own note, while a list note in an earlier group names it');
  else notes.push('lead fixture: the page leads with its own note ahead of a list note in an earlier group');
}

var MEMBER; // set by addMemberFixture(), while the scripts load
// member-of reads by the set's kind (vocab relation rules): into a group of
// people "Member of" / "Members", into any other set "Part of" / "Includes",
// and a collectible set lists its members once, in its own list. The export
// has no member-of link into a term, so the fixture adds one, weapon to term,
// with no note; the people and set cases use links the data has.
function addMemberFixture() {
  const t = win.VCA_KB && win.VCA_KB.tables;
  if (!t || !t.entity || !t.entity_relation) { fail('member fixture: the export lacks the tables it needs'); return; }
  const E = Object.fromEntries(t.entity.cols.map((c, i) => [c, i])), R = Object.fromEntries(t.entity_relation.cols.map((c, i) => [c, i]));
  const pick = (type) => t.entity.rows.find((r) => r[E.entity_type] === type && r[E.spoiler] === 0 && !r[E.is_stub]);
  const w = pick('weapon'), term = pick('term');
  if (!w || !term) { fail('member fixture: no open weapon and term to link'); return; }
  const row = t.entity_relation.cols.map(() => null);
  row[R.from_entity_id] = w[E.entity_id]; row[R.relation_type] = 'member-of'; row[R.to_entity_id] = term[E.entity_id];
  t.entity_relation.rows.push(row);
  MEMBER = { thing: w[E.key], set: term[E.key] };
}
function memberFixture() {
  if (!MEMBER) return;
  profile.reset(); profile.placeAt({ stage: 'finished' });
  const page = routes.find((r) => r.pattern === '/e/:type/:slug');
  if (!page) { fail('member fixture: no entry page route'); return; }
  const render = (key) => { const [type, slug] = key.split(':'); return page.handler({ type, slug }, {}).html || ''; };
  const ref = (key) => 'href="#/e/' + key.replace(':', '/') + '"';
  const row = (html, label) => { const m = new RegExp('<dt>' + label + '</dt><dd>([\\s\\S]*?)</dd>').exec(html); return m ? m[1] : null; };
  const check = (key, label, other, wrong) => {
    const html = render(key), dd = row(html, label);
    if (dd === null || dd.indexOf(ref(other)) < 0) fail('member fixture: ' + key + ' has no "' + label + '" row naming ' + other);
    else if (wrong.some((x) => row(html, x) !== null)) fail('member fixture: ' + key + ' also prints a ' + wrong.join(' / ') + ' row');
    else return true;
    return false;
  };
  let ok = check(MEMBER.set, 'Includes', MEMBER.thing, ['Members']) & check(MEMBER.thing, 'Part of', MEMBER.set, ['Member of']);
  // People: a faction's members, from the data.
  const open = (e) => e && !e.isStub && vis.entity(e).open;
  const fac = store.entities('faction').map((f) => [f, vis.edges(f, 'in', 'member-of').map((r) => store.entity(r.from)).find(open)]).find((x) => open(x[0]) && x[1]);
  if (!fac) notes.push('member fixture: no open faction member in the data; the people wording went untested');
  else ok &= check(fac[0].key, 'Members', fac[1].key, ['Includes']) & check(fac[1].key, 'Member of', fac[0].key, ['Part of']);
  // A collectible set: its linked members are in "In this set", not a connected row.
  const set = store.entities('collectible-set').map((c) => [c, vis.edges(c, 'in', 'member-of').map((r) => store.entity(r.from)).find(open)]).find((x) => open(x[0]) && x[1]);
  if (!set) notes.push('member fixture: no open collectible set with a linked member; the set list went untested');
  else {
    // The section's own heading, not the "On this page" chip of the same name above it.
    const html = render(set[0].key), at = html.indexOf('shead-title">In this set'), end = at < 0 ? -1 : html.indexOf('</section>', at);
    if (at < 0 || html.slice(at, end < 0 ? undefined : end).indexOf(ref(set[1].key)) < 0) { fail('member fixture: ' + set[0].key + ' does not list ' + set[1].key + ' in its own list'); ok = 0; }
    else if (['Members', 'Includes'].some((x) => row(html, x) !== null)) { fail('member fixture: ' + set[0].key + ' lists its members twice, in its list and a connected row'); ok = 0; }
  }
  if (ok) notes.push('member fixture: "Includes" / "Part of" for a term, "Members" / "Member of" for a faction, one list on a set page');
}

var WHERE; // set by addWhereFixture(), while the scripts load
// An entry "located in" several places has no single "where": the row gives
// the count and points at Connected, which lists them. The fixture links an
// open activity that has no place of its own to two open locations.
function addWhereFixture() {
  const t = win.VCA_KB && win.VCA_KB.tables;
  if (!t || !t.entity || !t.entity_relation) { fail('where fixture: the export lacks the tables it needs'); return; }
  const E = Object.fromEntries(t.entity.cols.map((c, i) => [c, i])), R = Object.fromEntries(t.entity_relation.cols.map((c, i) => [c, i]));
  const placed = new Set(t.entity_relation.rows.filter((r) => r[R.relation_type] === 'located-in').map((r) => r[R.from_entity_id]));
  const act = t.entity.rows.find((r) => r[E.entity_type] === 'activity' && r[E.spoiler] === 0 && !r[E.is_stub] && !placed.has(r[E.entity_id]));
  const locs = t.entity.rows.filter((r) => r[E.entity_type] === 'location' && r[E.spoiler] === 0 && !r[E.is_stub]).slice(0, 2);
  if (!act || locs.length < 2) { fail('where fixture: no open activity without a place, or fewer than two open locations'); return; }
  locs.forEach((l) => {
    const row = t.entity_relation.cols.map(() => null);
    row[R.from_entity_id] = act[E.entity_id]; row[R.relation_type] = 'located-in'; row[R.to_entity_id] = l[E.entity_id];
    t.entity_relation.rows.push(row);
  });
  WHERE = { entry: act[E.key], places: locs.map((l) => l[E.key]) };
}
function whereFixture() {
  if (!WHERE) return;
  profile.reset(); profile.placeAt({ stage: 'finished' });
  const page = routes.find((r) => r.pattern === '/e/:type/:slug');
  if (!page) { fail('where fixture: no entry page route'); return; }
  const [type, slug] = WHERE.entry.split(':');
  const html = page.handler({ type, slug }, {}).html || '';
  const row = (label) => { const m = new RegExp('<dt>' + label + '</dt><dd>([\\s\\S]*?)</dd>').exec(html); return m ? m[1] : null; };
  const ref = (key) => 'href="#/e/' + key.replace(':', '/') + '"';
  const where = row('Where'), found = row('Found at');
  if (where === null) fail('where fixture: ' + WHERE.entry + ' has no "Where" row');
  else if (WHERE.places.some((k) => where.indexOf(ref(k)) >= 0) || where.indexOf('2 places') < 0) fail('where fixture: the "Where" row names one place as if it were the only one: ' + JSON.stringify(where.replace(/<[^>]+>/g, '').slice(0, 120)));
  else if (found === null || WHERE.places.some((k) => found.indexOf(ref(k)) < 0)) fail('where fixture: Connected does not list both places under "Found at"');
  else notes.push('where fixture: two places give "2 places" in the row and both under Found at');
}

var PRICETO; // set by addPriceToFixture(), while the scripts load
// A catalogue item's stock cell reads "$A to $B" only when price_to's own
// note is open; held or absent, it reads "from $A". One shop sells three
// items: both figures open; the upper figure on a held note; no upper figure.
// The entry page prints "Up to" as its own fact row, held on its own note.
function addPriceToFixture() {
  const t = win.VCA_KB && win.VCA_KB.tables;
  if (!t || !t.entity || !t.claim || !t.claim_entity || !t.entity_fact || !t.entity_relation || !t.fact_attribute) { fail('price-to fixture: the export lacks the tables it needs'); return; }
  const col = (tb) => Object.fromEntries(tb.cols.map((c, i) => [c, i]));
  const E = col(t.entity), C = col(t.claim), L = col(t.claim_entity), F = col(t.entity_fact), R = col(t.entity_relation), A = col(t.fact_attribute);
  if (!t.fact_attribute.rows.some((r) => r[A.code] === 'price_to')) {
    const a = t.fact_attribute.cols.map(() => null);
    a[A.code] = 'price_to'; a[A.label] = 'Up to'; a[A.sort_order] = Math.max.apply(null, t.fact_attribute.rows.map((r) => r[A.sort_order])) + 1;
    a[A.value_type] = 'number'; a[A.unit] = '$';
    t.fact_attribute.rows.push(a);
  }
  let eid = Math.max.apply(null, t.entity.rows.map((r) => r[E.entity_id]));
  const entity = (key, type, name) => {
    const r = t.entity.rows[0].slice().map(() => null);
    r[E.entity_id] = ++eid; r[E.key] = key; r[E.entity_type] = type; r[E.name] = name; r[E.spoiler] = 0; r[E.domain] = 'world-activities'; r[E.is_stub] = 0;
    t.entity.rows.push(r);
    return eid;
  };
  const shop = entity('location:smoke-price-to-studio', 'location', 'Smoke Price-To Studio');
  const items = ['both', 'held', 'none'].map((k) => entity('item:smoke-price-to-' + k, 'item', 'Smoke Price-To Design ' + k.toUpperCase()));
  let cid = Math.max.apply(null, t.claim.rows.map((r) => r[C.claim_id]));
  const note = (key, text, spoiler, links) => {
    const row = t.claim.rows[0].slice();
    const set = (k, v) => { if (k in C) row[C[k]] = v; };
    set('claim_id', ++cid); set('key', key); set('domain', 'world-activities'); set('text', text); set('detail', null); set('kind', 'fact');
    set('status', 'confirmed'); set('spoiler', spoiler); set('chapter_from', null); set('chapter_to', null); set('platform', null); set('impact', null);
    set('dispute_id', null); set('action', null); set('action_spoiler', null); set('spoils_until_chapter', null); set('spoils_until_mission_id', null);
    t.claim.rows.push(row);
    links.forEach((x, i) => { const l = t.claim_entity.cols.map(() => null); l[L.claim_id] = cid; l[L.entity_id] = x; l[L.ordinal] = i; t.claim_entity.rows.push(l); });
    return cid;
  };
  const open = note('world-activities.smoke-price-to-open', 'Smoke price-to fixture: the three designs and their prices.', 0, items);
  const held = note('world-activities.smoke-price-to-held', 'Smoke price-to fixture: the dearest placement of the second design.', 3, [items[1]]);
  const fact = (x, attr, n, c) => { const r = t.entity_fact.cols.map(() => null); r[F.entity_id] = x; r[F.attribute] = attr; r[F.value_number] = n; r[F.claim_id] = c; t.entity_fact.rows.push(r); };
  fact(items[0], 'price_from', 1975, open); fact(items[0], 'price_to', 6825, open);
  fact(items[1], 'price_from', 2200, open); fact(items[1], 'price_to', 5100, held);
  fact(items[2], 'price_from', 1500, open);
  items.forEach((x) => { const r = t.entity_relation.cols.map(() => null); r[R.from_entity_id] = x; r[R.relation_type] = 'sold-at'; r[R.to_entity_id] = shop; t.entity_relation.rows.push(r); });
  PRICETO = true;
}
function priceToFixture() {
  if (!PRICETO) return;
  profile.reset();
  const page = routes.find((r) => r.pattern === '/e/:type/:slug');
  if (!page) { fail('price-to fixture: no entry page route'); return; }
  const render = (type, slug) => page.handler({ type, slug }, {}).html || '';
  const shop = render('location', 'smoke-price-to-studio');
  const cell = (k) => { const at = shop.indexOf('href="#/e/item/smoke-price-to-' + k + '"'); const end = at < 0 ? -1 : shop.indexOf('</tr>', at); return at < 0 ? null : shop.slice(at, end < 0 ? undefined : end).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); };
  let ok = true;
  const want = (k, has, hasnt) => {
    const c = cell(k);
    if (c === null) { fail('price-to fixture: the studio does not list design ' + k); ok = false; }
    else if (c.indexOf(has) < 0 || (hasnt && c.indexOf(hasnt) >= 0)) { fail('price-to fixture: design ' + k + ' reads ' + JSON.stringify(c.slice(0, 120)) + ', want "' + has + '"' + (hasnt ? ' and no "' + hasnt + '"' : '')); ok = false; }
  };
  want('both', '$1,975 to $6,825');
  want('held', 'from $2,200', '5,100');
  want('none', 'from $1,500');
  const row = (html, label) => { const m = new RegExp('<dt>' + label + '</dt><dd>([\\s\\S]*?)</dd>').exec(html); return m ? m[1].replace(/<[^>]+>/g, '') : null; };
  const a = render('item', 'smoke-price-to-both'), b = render('item', 'smoke-price-to-held');
  if (row(a, 'Up to') === null || row(a, 'Up to').indexOf('$6,825') < 0) { fail('price-to fixture: the open design has no "Up to $6,825" fact row'); ok = false; }
  if (row(b, 'Up to') === null || row(b, 'Up to').indexOf('5,100') >= 0 || b.indexOf('5,100') >= 0) { fail('price-to fixture: the held figure is on the page or its row is missing'); ok = false; }
  if (ok) notes.push('price-to fixture: a range when both notes are open, "from" when the upper is held or absent; "Up to" held on its own note');
}

var KEPT; // set by addKeptFixture(), while the scripts load
// A held one-word mission title inside a longer capitalised name (a car,
// "Gallivanter Pink Sunset Baller") is part of that name and is printed;
// the same word as the mission ("finish Sunset today") stays held (round
// sixteen, D-057). The fixture note carries both, with a title of a late
// mission that no other entry is called.
function addKeptFixture() {
  const t = win.VCA_KB && win.VCA_KB.tables;
  if (!t || !t.claim || !t.entity) { fail('kept fixture: the export lacks the tables it needs'); return; }
  const E = Object.fromEntries(t.entity.cols.map((c, i) => [c, i]));
  const names = {};
  t.entity.rows.forEach((r) => { names[r[E.name]] = (names[r[E.name]] || 0) + 1; });
  const m = t.entity.rows.filter((r) => r[E.entity_type] === 'mission' && /^[A-Z][a-z]{3,}$/.test(r[E.name]) && r[E.spoiler] >= 1 && r[E.chapter_number] >= 2 && names[r[E.name]] === 1)
    .sort((a, b) => b[E.chapter_number] - a[E.chapter_number])[0];
  if (!m) { fail('kept fixture: no graded one-word mission title to test with'); return; }
  const C = Object.fromEntries(t.claim.cols.map((c, i) => [c, i]));
  const row = t.claim.rows[0].slice();
  const set = (k, v) => { if (k in C) row[C[k]] = v; };
  const n = m[E.name];
  KEPT = { key: 'vehicles-travel.smoke-fixture-kept', n, kept: 'Pink ' + n + ' Baller', held: 'finish ' + n + ' today', tested: 0 };
  KEPT.text = 'Smoke kept fixture: the Gallivanter ' + KEPT.kept + ' waits in the garage; ' + KEPT.held + ', then rest.';
  set('claim_id', Math.max.apply(null, t.claim.rows.map((r) => r[C.claim_id])) + 1); set('key', KEPT.key); set('domain', 'vehicles-travel');
  set('text', KEPT.text); set('detail', null); set('status', 'confirmed'); set('spoiler', 0); set('chapter_from', null); set('chapter_to', null);
  set('dispute_id', null); set('action', null); set('action_spoiler', null); set('spoils_until_chapter', null); set('spoils_until_mission_id', null);
  t.claim.rows.push(row);
}
function keptCheck(VCA, name) {
  if (!KEPT) return;
  const vis = VCA.vis, probe = 'Finish the job ' + KEPT.n + ' first.';
  if (vis.redact(probe) === probe) return; // the title is open here
  KEPT.tested++;
  const r = vis.redact(KEPT.text);
  if (r.indexOf(KEPT.kept) < 0) fail('kept fixture [' + name + ']: a name that holds a held mission title lost its middle: ' + JSON.stringify(r));
  if (r.indexOf(KEPT.held) >= 0) fail('kept fixture [' + name + ']: the held mission title was printed as itself: ' + JSON.stringify(r));
}

// Stand-ins for things from a chapter ahead of the reader (round sixteen,
// D-057). The engine may say "a later mission", never "the Chapter 4 point of
// no return" or "a vehicle from Chapter 3" to a reader below that chapter:
// the number and the role tell the story's shape. Chapters stand in as their
// number by design. The reader's chapter is worked out here, not asked of the
// engine. -> [{ key, chapter, label }] for every stand-in that says too much.
function readerChapter(profile) {
  const p = profile.get();
  return p.stage === 'finished' ? 99 : (p.set && p.stage === 'playing' ? (p.chapter || 0) : 0);
}
function standInsAhead(VCA, profile) {
  const vis = VCA.vis, mine = readerChapter(profile), out = [];
  VCA.store.entities().forEach((e) => {
    if (e.type === 'chapter' || !(e.chapter > mine) || vis.entity(e).open) return;
    // Its own stand-in. A name that is also a chapter's title stands in as that
    // chapter's number, which is the chapter rule, not this one.
    const label = vis.name(e);
    if (/Chapter [0-9]|point of no return/i.test(label) && label !== e.name) out.push({ key: e.key, chapter: e.chapter, label });
  });
  return out;
}

var AHEAD; // set by addAheadFixture(), while the scripts load
// A one-word mission title used as a street name ("Sunset Dr") prints as the
// street; the same word as the mission, or before "Dr." and a capital, stays
// held (round sixteen).
const STREET = { tested: 0 };
function streetCheck(VCA, name) {
  const vis = VCA.vis;
  // A name a person or another entry also carries (as a name or an alias) stands in as that entry, and stays held.
  const shared = new Set([].concat(...VCA.store.entities().filter((x) => x.type !== 'mission').map((x) => [x.name].concat(x.aliases || []))));
  VCA.store.missions().filter((e) => !vis.entity(e).open && /^[A-Z][a-z]{3,}$/.test(e.name) && !shared.has(e.name)).forEach((e) => {
    const n = e.name, street = 'Wrecks are on ' + n + ' Dr, by the pier.';
    if (vis.redact('Finish the mission ' + n + ' first.') === 'Finish the mission ' + n + ' first.') return; // not redacted here at all
    STREET.tested++;
    if (vis.redact(street) !== street) fail('street fixture [' + name + ']: a street named like a held mission lost its name: ' + JSON.stringify(vis.redact(street)));
    const title = 'Meet ' + n + ' Dr. Lopez at noon.';
    if (vis.redact(title) === title) fail('street fixture [' + name + ']: a held mission before "Dr." and a name was printed: ' + n);
  });
}
function addAheadFixture() {
  const t = win.VCA_KB && win.VCA_KB.tables;
  if (!t || !t.claim || !t.claim_check || !t.research_run || !t.research_run.rows.length) { fail('ahead fixture: the export lacks the tables it needs'); return; }
  const C = Object.fromEntries(t.claim.cols.map((c, i) => [c, i]));
  const id = Math.max.apply(null, t.claim.rows.map((r) => r[C.claim_id])) + 1;
  const run = t.research_run.rows[0];
  const row = t.claim.rows[0].slice();
  const set = (k, v) => { if (k in C) row[C[k]] = v; };
  AHEAD = { key: 'story-structure.smoke-fixture-ahead', action: 'Smoke ahead fixture action: from the last chapter, never offered short of its horizon.', shownWithin: 0 };
  set('claim_id', id); set('key', AHEAD.key); set('domain', 'story-structure'); set('text', 'Smoke ahead fixture note, graded 2, from Chapter 5.'); set('detail', null);
  set('status', 'confirmed'); set('spoiler', 2); set('chapter_from', 5); set('chapter_to', null); set('dispute_id', null);
  set('origin_run_id', run[0]); set('action', AHEAD.action); set('action_spoiler', 0);
  set('spoils_until_chapter', null); set('spoils_until_mission_id', null);
  t.claim.rows.push(row);
  t.claim_check.rows.push([id, run[0], '2000-01-01', 'initial', 'reported', null, null]);
  t.claim_check.rows.push([id, run[0], '2000-01-02', 'revised', 'confirmed', null, 'Smoke ahead fixture remark.']);
}

var FIX; // set by addFixture(), which runs while the scripts load, before this line
function addFixture() {
  const kb = win.VCA_KB;
  const t = kb && kb.tables;
  if (!t || !t.claim || !t.entity || !t.claim_check || !t.research_run || !t.research_run.rows.length) { fail('fixture: the export lacks the tables it needs'); return; }
  const col = (tb) => Object.fromEntries(tb.cols.map((c, i) => [c, i]));
  const E = col(t.entity), C = col(t.claim);
  const words = (n) => n.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const who = t.entity.rows.find((r) => r[E.spoiler] === 2 && r[E.entity_type] === 'character' && !r[E.is_stub] && words(r[E.name]).length >= 2);
  if (!who) { notes.push('fixture: no grade 2 character with a two-word name; not added'); return; }
  const id = Math.max.apply(null, t.claim.rows.map((r) => r[C.claim_id])) + 1;
  const run = t.research_run.rows[0];
  const row = t.claim.rows[0].slice();
  const set = (k, v) => { if (k in C) row[C[k]] = v; };
  FIX = {
    key: 'story-structure.smoke-fixture-' + words(who[E.name]).join('-'),
    text: 'Smoke fixture note: this sentence must not print while the note is held.',
    action: 'Smoke fixture action: nothing to do here.',
    remark: 'Smoke fixture remark on the re-check.',
    seenAction: 0, seenHeld: 0
  };
  set('claim_id', id); set('key', FIX.key); set('domain', 'story-structure'); set('text', FIX.text); set('detail', null);
  set('status', 'confirmed'); set('spoiler', 2); set('chapter_from', null); set('chapter_to', null); set('dispute_id', null);
  set('origin_run_id', run[0]); set('action', FIX.action); set('action_spoiler', 0);
  set('spoils_until_chapter', null); set('spoils_until_mission_id', null);
  t.claim.rows.push(row);
  t.claim_check.rows.push([id, run[0], '2000-01-01', 'initial', 'reported', null, null]);
  t.claim_check.rows.push([id, run[0], '2000-01-02', 'revised', 'confirmed', null, FIX.remark]);
}

const VCA = win.VCA;
if (!VCA || !VCA.store || !VCA.store.ready) {
  console.error('smoke: the knowledge base did not load (js/kb.js missing or empty)');
  process.exit(1);
}
const { store, profile, vis } = VCA;
const routes = VCA._routes || [];

/* ---------- sample keys ---------- */

function sample(list, n) {
  if (list.length <= n) return list.slice();
  const out = [], step = (list.length - 1) / (n - 1);
  for (let i = 0; i < n; i++) out.push(list[Math.round(i * step)]);
  return Array.from(new Set(out));
}

const types = store.lookup('entity_type').map((t) => t.code);
const entitySamples = [];
types.forEach((t) => sample(store.entities(t), 5).forEach((e) => entitySamples.push(e)));
// Every entry with a picture is rendered too (D-078): the picture check
// below reads every address a page prints.
(store.images ? store.images() : []).forEach((im) => {
  const e = store.entity(im.entity);
  if (e && entitySamples.indexOf(e) < 0) entitySamples.push(e);
});

const claimSamples = [];
['confirmed', 'reported', 'anecdotal', 'lead', 'disputed', 'patched', 'debunked'].forEach((s) => {
  sample(store.claims({ status: s }), 6).forEach((c) => claimSamples.push(c));
});
[2, 3].forEach((g) => sample(store.claims().filter((c) => c.spoiler === g), 6).forEach((c) => claimSamples.push(c)));

const slugOf = (key) => key.slice(key.indexOf(':') + 1);

const PARAMS = {
  type: () => types.map((t) => ({ type: t })).concat([{ type: 'no-such-type' }]),
  domain: () => store.domains().map((d) => ({ domain: d.code })).concat([{ domain: 'no-such-domain' }]),
  n: () => [1, 2, 3, 4, 5, 9].map((n) => ({ n: String(n) })),
  mission: () => [{ mission: null }].concat(store.cutoffs().map((m) => ({ mission: slugOf(m.key) })), [{ mission: 'no-such-mission' }]),
  list: () => [{ list: null }].concat(store.checklists().map((c) => ({ list: c.key })), [{ list: 'no-such-list' }]),
  run: () => [{ run: null }].concat(store.runs().map((r) => ({ run: r.key })), [{ run: 'no-such-run' }]),
  page: () => [null, 'method', 'privacy', 'corrections', 'colophon', 'no-such-page'].map((p) => ({ page: p })),
  shelf: () => [null, 'discoveries', 'debates', 'myths', 'mood', 'no-such-shelf'].map((s) => ({ shelf: s })),
  step: () => [null, '1', '2', '3', '4', '5'].map((s) => ({ step: s }))
};

function paramSets(route) {
  const p = route.pattern;
  if (p === '/e/:type/:slug') {
    return entitySamples.map((e) => ({ type: e.type, slug: e.slug })).concat([{ type: 'mission', slug: 'no-such-thing' }]);
  }
  if (p.indexOf('/c/') === 0) return claimSamples.map((c) => ({ key: c.key })).concat([{ key: 'nothing.here' }]);
  if (p.indexOf('/disputes') === 0) {
    return [{ key: null }].concat(sample(store.disputes(), 8).map((d) => ({ key: d.key.replace(/^dispute\./, '') })), [{ key: 'no-such-dispute' }]);
  }
  if (p.indexOf('/sources') === 0) return [{ key: null }].concat(sample(store.sources(), 10).map((s) => ({ key: s.key })), [{ key: 'no-such-source' }]);
  if (p.indexOf('/guides') === 0) return [{ key: null }].concat(store.guides().map((g) => ({ key: g.key })), [{ key: 'no-such-guide' }]);
  if (!route.keys.length) return [{}];
  const name = route.keys[0];
  if (PARAMS[name]) return PARAMS[name]();
  notes.push('no sample parameters for route ' + p + ' (called with nulls)');
  const o = {};
  route.keys.forEach((k) => { o[k] = null; });
  return [o];
}

function querySets(route) {
  const p = route.pattern;
  if (p === '/search') {
    return [{}, { q: 'money' }, { q: 'tourist trap' }, { q: 'family savings' }, { q: 'zzzzqqq' }, { q: '<script>alert(1)</script>' },
      { tag: (store.tags()[0] || {}).key || 'money' }, { q: 'money', tag: (store.tags()[0] || {}).key || 'money' }, { q: 'gun', kind: 'entity' }];
  }
  if (p === '/start') return [{}, { step: '1' }, { step: '2' }, { step: '3' }, { step: '4' }, { step: '5' }, { step: 'x' }];
  if (p === '/about/:page?') return [{}, { c: (claimSamples[0] || {}).key }, { d: (store.disputes()[0] || {}).key }];
  if (/^\/(browse\/:type|topic\/:domain|sources|pulse)/.test(p)) return [{}, { show: '80' }, { status: 'disputed' }, { tier: '3' }, { chapter: '2' }, { sort: 'new' }];
  return [{}];
}

/* ---------- reader positions ---------- */

const midCh3 = store.missions(3)[Math.floor(store.missions(3).length / 2)];
const STATES = [
  { name: 'no position set', setup: () => { profile.reset(); } },
  { name: 'not started', setup: () => { profile.reset(); profile.placeAt({ stage: 'before' }); } },
  { name: 'no position set, ceiling 0', setup: () => { profile.reset(); profile.set({ ceiling: 0 }); } },
  { name: 'not started, ceiling 0', setup: () => { profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 }); } },
  { name: 'chapter 1 start, ceiling 0', setup: () => { profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0, horizon: 'chapter' }); } },
  { name: 'chapter 1 start, defaults', setup: () => { profile.reset(); profile.placeAt({ chapter: 1 }); } },
  { name: 'mid chapter 3, xbox', setup: () => { profile.reset(); profile.placeAt({ mission: midCh3 ? midCh3.key : null, chapter: 3 }); profile.set({ platform: 'xbox', lenses: ['completionist'] }); } },
  { name: 'chapter 3 start, ceiling 0, no bookmark', setup: () => { profile.reset(); profile.placeAt({ chapter: 3 }); profile.set({ ceiling: 0 }); } },
  { name: 'chapter 3 start, ceiling 1', setup: () => { profile.reset(); profile.placeAt({ chapter: 3 }); profile.set({ ceiling: 1 }); } },
  { name: 'chapter 4 start, ceiling 0', setup: () => { profile.reset(); profile.placeAt({ chapter: 4 }); profile.set({ ceiling: 0 }); } },
  { name: 'chapter 5, ceiling 3, leads shown', setup: () => { profile.reset(); profile.placeAt({ chapter: 5 }); profile.set({ ceiling: 3, horizon: 'all', floor: 'lead' }); } },
  { name: 'finished', setup: () => { profile.reset(); profile.placeAt({ stage: 'finished' }); } }
];

/* ---------- strings a page must not print (tools/expect-absent.json) ----------
 *
 * An editor who rewords a note to stop it telling a reader something ahead
 * writes down, for the position judged, the strings that must no longer
 * show. Each item is checked on the note's card as search shows it (the
 * note's own fields, without its chips) and, where "on" says so, on its full
 * page. An item that "bites" by the rule must still be printed to a finished
 * reader; one that does not would pass whatever the engine did. A key that
 * is gone, and is not redirected, fails.
 */
const EXPECT_FILE = path.join(ROOT, 'tools', 'expect-absent.json');
function expectItems() {
  if (!fs.existsSync(EXPECT_FILE)) return [];
  let ex;
  try { ex = JSON.parse(fs.readFileSync(EXPECT_FILE, 'utf8')); } catch (err) { fail('expect-absent: tools/expect-absent.json does not parse: ' + err.message); return []; }
  if (!ex || ex.format !== 1 || !Array.isArray(ex.items)) { fail('expect-absent: not a format 1 file with items'); return []; }
  return ex.items;
}
function expectStrings(it) {
  const plain = Array.isArray(it.absent) ? it.absent : [];
  const coded = Array.isArray(it.absent_b64) ? it.absent_b64.map((s) => Buffer.from(s, 'base64').toString('utf8')) : [];
  return plain.concat(coded).filter((s) => typeof s === 'string' && s.length);
}
function expectPlace(pos) {
  profile.reset();
  if (pos.stage === 'finished') profile.placeAt({ stage: 'finished' });
  else if (pos.stage === 'before') profile.placeAt({ stage: 'before' });
  else profile.placeAt({ chapter: pos.chapter || 1 });
  const patch = {};
  ['ceiling', 'horizon', 'floor'].forEach((k) => { if (pos[k] !== undefined && pos[k] !== null) patch[k] = pos[k]; });
  if (Object.keys(patch).length) profile.set(patch);
}
// Whole-word matching for expected-absent strings: "rent" is not found in
// "current". The start of the string must begin a word; its end must end one,
// or be followed by a plural or possessive ending ("heist" finds "heists").
function hasPhrase(t, s) {
  s = String(s).toLowerCase();
  const w = /[a-z0-9]/, n = s.length;
  for (let i = t.indexOf(s); i >= 0; i = t.indexOf(s, i + 1)) {
    if (w.test(s[0]) && i > 0 && w.test(t[i - 1])) continue;
    if (!w.test(s[n - 1])) return true;
    const rest = t.slice(i + n, i + n + 4);
    if (!w.test(rest[0] || '') || /^(?:e?s|['’]s)(?![a-z0-9])/.test(rest)) return true;
  }
  return false;
}
function expectText(html) { return huntDecode(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').toLowerCase(); }
function expectPages(key, on) {
  const route = (p) => routes.find((r) => r.pattern === p);
  const out = {};
  if (key.indexOf(':') > 0) {
    const e = store.entity(key); if (!e) return null;
    if (on.indexOf('card') >= 0) out.card = VCA.ui.entityCard(e);
    if (on.indexOf('page') >= 0) out.page = route('/e/:type/:slug').handler({ type: e.type, slug: e.key.slice(e.key.indexOf(':') + 1) }, {}).html;
  } else {
    const c = store.claim(key); if (!c) return null;
    if (on.indexOf('card') >= 0) out.card = VCA.ui.claimCard(c, { showEntities: false });
    if (on.indexOf('page') >= 0) out.page = route('/c/:key').handler({ key: c.key }, {}).html;
  }
  return out;
}
function expectAbsent() {
  const items = expectItems();
  let checked = 0, strings = 0;
  items.forEach((it, i) => {
    const pos = it.position || {};
    const tag = 'expect-absent [' + (it.key || 'item ' + i) + ' @ ' + [pos.stage || 'playing', pos.chapter ? 'chapter ' + pos.chapter : null, 'ceiling ' + pos.ceiling].filter(Boolean).join(', ') + ']';
    const absent = expectStrings(it), on = Array.isArray(it.on) && it.on.length ? it.on : ['card'];
    if (!it.key || !absent.length) { fail(tag + ': no key or no strings'); return; }
    expectPlace(pos);
    let pages;
    try { pages = expectPages(it.key, on); } catch (err) { fail(tag + ': a page threw: ' + err.message); return; }
    if (!pages) { fail(tag + ': no such note or entry, and no redirect'); return; }
    Object.keys(pages).forEach((where) => {
      const t = expectText(pages[where]);
      absent.forEach((s) => { if (hasPhrase(t, s)) fail(tag + ': "' + s + '" is printed on its ' + where); });
    });
    if (it.bites === 'rule') {
      expectPlace({ stage: 'finished' });
      const fin = expectPages(it.key, on), all = Object.keys(fin).map((w) => expectText(fin[w])).join(' ');
      absent.forEach((s) => { if (!hasPhrase(all, s)) fail(tag + ': "' + s + '" is not printed to a finished reader either, so the test cannot bite'); });
    }
    checked++; strings += absent.length;
  });
  if (items.length) notes.push('expect-absent: ' + checked + ' of ' + items.length + ' item(s), ' + strings + ' string(s) checked');
}

/* ---------- chapter lists and ranges (round seventeen, false-match fix) ----------
 *
 * A number joined to a chapter number is another chapter only in a real list
 * or range. "from Chapter 1, and five more open later" is a chapter and a
 * count: a Chapter 1 reader at ceiling 0 must see it as written, comma and
 * all. True lists and ranges past the reader are held whole.
 */
const CHAPTER_GRAMMAR = [
  ['Two fences buy from Chapter 1, and five more open later in the story.', 'Two fences buy from Chapter 1, and five more open later in the story.'],
  ['Chapters 2 to 4 add three more fences.', 'Later chapters add three more fences.'],
  ['It opens in Chapter 3 or 4, and two more after.', 'It opens in later chapters, and two more after.'],
  ['Sold in Chapter 3, 4, and 5.', 'Sold in later chapters.'],
  ['Not playable until Chapter 2, and Chapter 1\'s story has both.', 'Not playable until a later chapter, and Chapter 1\'s story has both.'],
];
function chapterGrammar() {
  const vis = VCA.vis;
  profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0 });
  if (vis.chapterBound() !== 1) { fail('chapter grammar: a Chapter 1 reader at ceiling 0 is not bounded at Chapter 1, so the fixtures cannot bite'); return; }
  CHAPTER_GRAMMAR.forEach(([text, want]) => {
    const got = vis.redact(text);
    if (got !== want) fail('chapter grammar: "' + text + '" printed as "' + got + '", expected "' + want + '"');
  });
  notes.push('chapter grammar: ' + CHAPTER_GRAMMAR.length + ' list and range sentence(s) checked at Chapter 1, ceiling 0');
}

/* ---------- text the redactor used to miss (round nineteen, item 3) ----------
 *
 * Prose drops a title's closing mark and may spell its apostrophe either
 * way; a note's key printed in prose is an address. Names and keys are taken
 * from the data at run time, so nothing held is written here.
 */
function proseFixtures() {
  const vis = VCA.vis;
  let checked = 0;
  // (a) a held title ending in "!" or "?", written without it, both apostrophes
  profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 });
  const marked = vis.heldNames().filter((h) => /[!?]$/.test(h.name) && /\s/.test(h.name.replace(/\s*[!?.…]+$/, '')));
  if (!marked.length) { fail('prose fixture: no held title ending in "!" or "?" before the start, so the closing-mark rule was not tested'); }
  marked.forEach((h) => {
    const core = h.name.replace(/\s*[!?.…]+$/, '');
    [core, core.replace(/'/g, '’'), core.replace(/’/g, "'")].forEach((form) => {
      const got = vis.redact('The update fixed the marker for ' + form + ' and two other faults.');
      checked++;
      if (got.toLowerCase().indexOf(form.toLowerCase()) >= 0) fail('prose fixture: a held title written without its closing mark was printed (' + h.key + ')');
    });
  });
  // (b) keys in prose, at Chapter 1, ceiling 0 and 1
  [0, 1].forEach((c) => {
    profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: c });
    const later = vis.chapterBound() + 1;
    const keyed = 'Contradicts two tips (economy.ch' + later + '-sample-tip, ch' + later + '-m01-sample) on this.';
    const got = vis.redact(keyed);
    checked++;
    if (got.indexOf('-sample') >= 0) fail('prose fixture [ch1/c' + c + ']: keys naming a later chapter were printed: ' + JSON.stringify(got));
    const spelt = vis.heldNames().find((h) => h.type === 'mission' && h.name.split(/\s+/).length >= 2);
    if (spelt) {
      const slug = spelt.name.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean).join('-') + '-sample-tip';
      const g2 = vis.redact('See the tip (' + slug + ') for the order.');
      checked++;
      if (g2.indexOf('-sample-tip') >= 0) fail('prose fixture [ch1/c' + c + ']: a key that spells a held mission was printed (' + spelt.key + ')');
    }
    // and what must stay: a hyphened phrase, a key alone, an open chapter
    [['A black-and-white photo of the long-range crew.', null], ['economy.ch' + later + '-sample-tip', null], ['Tips (economy.ch1-sample-tip) agree.', null]].forEach(([t]) => {
      checked++;
      if (vis.redact(t) !== t) fail('prose fixture [ch1/c' + c + ']: text with nothing held was changed: ' + JSON.stringify(t) + ' → ' + JSON.stringify(vis.redact(t)));
    });
  });
  notes.push('prose fixture: ' + checked + ' sentence(s): titles without their closing mark, either apostrophe; keys in prose');
}

/* ---------- stand-ins that read as English (round nineteen, item 4) ----------
 *
 * A held name used to name what belongs to it ("<group> variants", "the
 * <place> bank") reads as an owner; a chapter title's stand-in mid-sentence
 * takes a small letter; "on Chapter N complete" reads as finishing it.
 * Names come from the data at run time.
 */
function grammarFixtures() {
  const vis = VCA.vis;
  let checked = 0;
  const want = (text, test, what) => { const got = vis.redact(text); checked++; if (!test(got)) fail('grammar fixture: ' + what + ': printed as ' + JSON.stringify(got)); };
  profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 });
  const held = vis.heldNames().filter((h) => !h.alias);
  const pick = (type) => held.find((h) => h.type === type && h.name.split(/\s+/).length >= 2 && !/[!?.]$/.test(h.name));
  const grp = pick('faction'), place = pick('location'), wpn = pick('weapon'), ch = held.find((h) => h.type === 'chapter');
  if (grp) want('Base of the plain and ' + grp.name + ' variants.', (g) => /\bgroup's variants\b/.test(g), 'a group before "variants"');
  else fail('grammar fixture: no held two-word group before the start');
  if (place) want('It opens at the ' + place.name + ' bank.', (g) => /\bplace's bank\b/.test(g) && !/\bthe the\b/.test(g), 'a place before "bank"');
  else fail('grammar fixture: no held two-word place before the start');
  if (wpn) {
    want('Base of the plain and ' + wpn.name + ' variants.', (g) => /\bweapon's variants\b/.test(g), 'a weapon before "variants"');
    want('Select the ' + wpn.name + ' variant there.', (g) => !/'s variant\b/.test(g), 'a weapon before a single "variant" is not made an owner');
  }
  if (ch) want('Finishing it unlocks the trophy named ' + ch.name + '.', (g) => !/named A /.test(g), 'a chapter title mid-sentence');
  else fail('grammar fixture: no held chapter title before the start');
  profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0 });
  want('The trophy pops on Chapter 4 complete.', (g) => g === 'The trophy pops on finishing a later chapter.', '"on Chapter N complete"');
  want('Chapter 4 complete is the trigger.', (g) => !/finishing/.test(g), '"Chapter N complete" without "on" is left to the chapter rule');
  // "that" before a held name is a relative or a conjunction: the stand-in
  // keeps its article and "that" stays (round twenty-six).
  profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 });
  const who = store.entities('character').find((e) => !VCA.vis.entity(e).open && /^[A-Z][a-z]+$/.test(e.name) && VCA.vis.redact(e.name) !== e.name);
  if (who) {
    [['The man that ' + who.name + ' hired left.', /\bthat an? \S/], ['She said that ' + who.name + ' was there.', /\bthat an? \S/], ['The ' + who.name + ' file is gone.', /^The \S/], ['That ' + who.name + ' is here is known.', /^That (?!that |an? )\S/]].forEach(([t, want]) => {
      checked++;
      const r = VCA.vis.redact(t);
      if (r.indexOf(who.name) >= 0 || !want.test(r)) fail('grammar fixture: ' + JSON.stringify(t) + ' reads ' + JSON.stringify(r));
    });
  }
  profile.reset();
  notes.push('grammar fixture: ' + checked + ' sentence(s): owners before a noun, chapter titles mid-sentence, "on Chapter N complete"');
}

/* ---------- a kind declared in data is held by default (D-067) ----------
 *
 * A kind js/profile.js does not know takes its redaction and stand-in from
 * its entity_type row; with no row, or no redact value, its names are
 * redacted. Built from data at run time: a held grade-2 entry named in an
 * open note is given, in memory, a kind declared only by a row. On the
 * note's card and page its name must not print, and the row's stand-in
 * must. A row with redact 0 shows it; with no row it is held as "a thing".
 */
function dataKindFixture() {
  const vis = VCA.vis, CODE = 'fixture-kind';
  // The first position, of a few, with a held entry named in an open note.
  const POS = [[3, 1, 2], [3, 0, 2], [1, 1, 2], [1, 0, 1], [1, 0, 2]];
  let at = POS[0];
  const place = () => { profile.reset(); profile.placeAt({ chapter: at[0] }); profile.set({ ceiling: at[1] }); };
  const plainTypes = { weapon: 1, vehicle: 1, item: 1, gear: 1, location: 1, character: 1, faction: 1, activity: 1, collectible: 1 };
  const name = (e) => String(e.name || '');
  // The name as printed, as a word: case kept and not inside a longer word,
  // so an ordinary word that spells a held name in lower case ("sandy
  // tracks") is not taken for it, on the note or on the page.
  const wordRe = (w) => new RegExp('(^|[^A-Za-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9])', 'g');
  // Outside the span of any open name that holds it: the redactor leaves
  // such a span alone by rule (profile.js, "Names the reader may see that
  // contain a held name ... their spans are left alone"), so "Ernesto's
  // Pawn", an open shop, prints whole with its namesake held. A longer name
  // that is itself held gives no such span (round twenty-six).
  const nameIn = (t, w) => {
    t = String(t);
    // The name as typed must be in the text for its word pattern below to
    // match (the pattern is case-sensitive and the name is escaped), so a
    // text without it is answered before the walk over every entity's name.
    if (t.indexOf(w) < 0) return false;
    const lw = w.toLowerCase(), lt = t.toLowerCase(), spans = [];
    store.entities().forEach((x) => {
      const ln = name(x).toLowerCase();
      if (ln.length <= lw.length || ln.indexOf(lw) < 0 || !vis.entity(x).open) return;
      for (let i = lt.indexOf(ln); i >= 0; i = lt.indexOf(ln, i + 1)) spans.push([i, i + ln.length]);
    });
    const re = wordRe(w); let m;
    while ((m = re.exec(t))) {
      const s = m.index + m[1].length, e = s + w.length;
      if (!spans.some((sp) => s >= sp[0] && e <= sp[1])) return true;
      re.lastIndex = m.index + 1;
    }
    return false;
  };
  const counts = {};
  store.entities().forEach((e) => { const k = name(e).toLowerCase(); counts[k] = (counts[k] || 0) + 1; });
  const list = store.lookup('entity_type');
  const row = { code: CODE, label: 'Fixture kind', sort_order: 9999, note: null, subtype_table: null, plural: 'Gizmos', about: null, grp: null, standin: 'gizmo', redact: null };
  const caseText = (html) => huntDecode(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
  const pageOf = (c) => caseText(expectPages(c.key, ['page']).page);
  // A candidate counts only if its name shows on the note when its kind is
  // declared with redact 0: the note prints it once the kind is plain (not
  // held whole, not inside another word). That trial does not need item A.
  let trials = 0;
  const shows = (e, c) => {
    const t0 = e.type;
    trials++;
    try { row.redact = 0; list.push(row); list.byCode.set(CODE, row); e.type = CODE; place(); return nameIn(pageOf(c), name(e)); }
    finally { e.type = t0; list.byCode.delete(CODE); const i = list.indexOf(row); if (i >= 0) list.splice(i, 1); row.redact = null; place(); }
  };
  let pick = null;
  for (const pos of POS) {
    at = pos; place();
    const ents = store.entities().filter((e) => !e.isStub && plainTypes[e.type] && (e.spoiler || 0) === pos[2] && name(e).length >= 5 &&
      counts[name(e).toLowerCase()] === 1 && !vis.entity(e).open).sort((a, b) => (a.key < b.key ? -1 : 1));
    for (const e of ents) {
      if (trials >= 60) break;
      const c = store.claims().filter((c) => c.text && nameIn(c.text, name(e)) && vis.claim(c).open).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
      if (c && shows(e, c)) { pick = { e, c }; break; }
    }
    if (pick || trials >= 60) break;
  }
  if (!pick) { fail('data-kind fixture: no held entry is named, and printable, in an open note at ' + POS.length + ' positions (Chapter 3 or 1, ceiling 0 or 1; ' + trials + ' tried)'); return; }
  at = POS.find((x) => x === at); place();
  const was = pick.e.type, n = name(pick.e);
  const seen = () => { const p = expectPages(pick.c.key, ['card', 'page']); return [caseText(p.card), caseText(p.page)]; };
  let checked = 0;
  try {
    list.push(row); list.byCode.set(CODE, row); pick.e.type = CODE; place();
    seen().forEach((t, i) => {
      checked++;
      const where = i ? 'page' : 'card';
      if (nameIn(t, n)) fail('data-kind fixture: a held entry of a kind declared only in data prints its name on the note ' + where + ' (' + pick.c.key + ')');
      else if (!/gizmo/i.test(t)) fail('data-kind fixture: the row\'s stand-in is not used on the note ' + where + ' (' + pick.c.key + ')');
    });
    row.redact = 0; place();
    checked++;
    if (!nameIn(seen()[1], n)) fail('data-kind fixture: a row with redact 0 does not show the name (' + pick.c.key + ')');
    row.redact = null; list.byCode.delete(CODE); place();
    checked++;
    if (nameIn(seen()[1], n)) fail('data-kind fixture: a kind with no row at all prints a held name (' + pick.c.key + ')');
  } finally {
    pick.e.type = was; list.byCode.delete(CODE); const i = list.indexOf(row); if (i >= 0) list.splice(i, 1); place();
  }
  // Both directions of the longer-name rule, on a pair built in memory:
  // a held entry, and an open one whose name holds it as its first word.
  {
    profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 });
    const inner = store.entities().find((x) => !x.isStub && !vis.entity(x).open && /^[A-Z][a-z]{4,}$/.test(name(x)) && counts[name(x).toLowerCase()] === 1);
    const outer = inner && store.entities().find((x) => !x.isStub && vis.entity(x).open && x.type === 'location' && (x.spoiler || 0) === 0);
    if (!inner || !outer) fail('data-kind fixture: no held one-word name and open place to plant the longer-name pair with');
    else {
      const keep = outer.name; outer.name = name(inner) + "'s Fixture Shop";
      // The redactor rebuilds its lists when the position changes: set it
      // after each change to the pair.
      const again = () => { profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 }); };
      again();
      try {
        const line = 'They meet at ' + outer.name + ' at noon.';
        if (nameIn(line, name(inner))) fail('data-kind fixture: a held name inside an open longer name (' + outer.name + ') is taken for the held entry, which the redactor leaves whole');
        if (vis.redact(line) !== line) fail('data-kind fixture: the redactor no longer leaves an open longer name whole (' + JSON.stringify(vis.redact(line)) + ')');
        const g = outer.spoiler; outer.spoiler = 3; again();
        try {
          if (!vis.entity(outer).open && !nameIn(line, name(inner))) fail('data-kind fixture: a held name inside a longer name that is itself held is not looked for');
          if (vis.redact(line).indexOf(name(inner)) >= 0) fail('data-kind fixture: a held longer name prints the held name inside it (' + JSON.stringify(vis.redact(line)) + ')');
        } finally { outer.spoiler = g; again(); }
        if (!nameIn('They meet ' + name(inner) + ' at noon.', name(inner))) fail('data-kind fixture: a held name standing alone is not found');
      } finally { outer.name = keep; profile.reset(); }
    }
  }
  notes.push('data-kind fixture: ' + checked + ' check(s) on one held grade-' + at[2] + ' entry named in an open note at Chapter ' + at[0] + ', ceiling ' + at[1] + ', under a kind declared only in data');
}

/* ---------- one name, two held things (round twenty, item B) ----------
 *
 * When two held entries of different kinds share a name (a mission and the
 * trophy named for it, a person and their mission), the stand-in must not
 * depend on entity order: ids change on every build, so one added entry
 * anywhere would flip it. Built from data at run time: every such name is
 * redacted with the entries in their order and reversed, and must print the
 * same. And a kind word before the name ("the mission X") picks the entry
 * of that kind, so the sentence does not read "the mission a character you
 * have not met".
 */
function tieFixtures() {
  const vis = VCA.vis;
  const key = (n) => String(n).toLowerCase().replace(/[‘’]/g, "'").trim();
  const bare = (n) => String(n).replace(/\s*[!?.…]+$/, '');
  const HEAD = { mission: 'mission', trophy: 'trophy', character: 'character', chapter: 'chapter', location: 'place', faction: 'group', region: 'region' };
  let ties = 0, checked = 0;
  [['before', 0], ['ch1', 0], ['ch1', 1]].forEach(([st, c]) => {
    const place = () => { profile.reset(); profile.placeAt(st === 'before' ? { stage: 'before' } : { chapter: 1 }); profile.set({ ceiling: c }); };
    place();
    const by = {};
    store.entities().forEach((e) => {
      if (e.isStub || vis.entity(e).open) return;
      const n = e.name; if (!n || n.length < 4) return;
      const forms = [key(n)];
      if (bare(n) !== n && /\s/.test(bare(n))) forms.push(key(bare(n)));
      forms.forEach((k) => { (by[k] = by[k] || []).push(e); });
    });
    const groups = Object.keys(by).filter((k) => new Set(by[k].map((e) => e.type)).size > 1);
    if (!groups.length) return;
    const text = (k) => by[k].find((e) => key(e.name) === k) ? by[k].find((e) => key(e.name) === k).name : bare(by[k][0].name);
    const plain = groups.map((k) => 'Notes on ' + text(k) + ' are here.');
    const pointed = [];
    groups.forEach((k) => by[k].forEach((e) => { if (HEAD[e.type]) pointed.push([HEAD[e.type], 'It comes in the ' + HEAD[e.type] + ' ' + text(k) + ' there.']); }));
    const first = plain.map((t) => vis.redact(t));
    const orig = store.entities;
    store.entities = function () { return orig.apply(store, arguments).slice().reverse(); };
    try {
      place();
      plain.forEach((t, i) => { checked++; const got = vis.redact(t); if (got !== first[i]) fail('tie fixture (' + st + '/c' + c + '): a name two held entries share prints by entity order: ' + JSON.stringify(first[i]) + ' then, reversed, ' + JSON.stringify(got)); });
    } finally { store.entities = orig; place(); }
    pointed.forEach(([head, t]) => {
      checked++;
      const got = vis.redact(t);
      if (new RegExp('\\b' + head + '\\s+(?:a|an|the|that)\\s', 'i').test(got) || /One sentence held back/.test(got)) fail('tie fixture (' + st + '/c' + c + '): the kind word before a shared name does not pick its entry: printed as ' + JSON.stringify(got));
    });
    ties += groups.length;
  });
  notes.push('tie fixture: ' + ties + ' shared name(s) held at three positions, ' + checked + ' sentence(s): order-independent, and a kind word before the name picks its entry');
}

/* ---------- a one-word name: the person, or another name or a word (round twenty, item C) ----------
 *
 * Built from data at run time: the first held one-word person (by key) at
 * not started, ceiling 0, is written into sentences where the name is part
 * of another name, a title after a kind word, a title used with "the",
 * or a lower-case word; each must print it. The same name
 * as the person (after a role word, in a list, with "'s", bare, in a title-
 * case heading, after a title such as "Uncle", on a numbered card, after a
 * first name) must not print. Then a real
 * open note's key is made, in memory, to spell the name: a note that means
 * the word stays open; one that links the person, or writes the name with
 * a capital, is held.
 */
function oneWordFixture() {
  const vis = VCA.vis;
  profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 });
  const held = vis.heldNames().filter((h) => h.type === 'character' && /^[A-Z][a-z]{3,}$/.test(h.name) && !h.alias).sort((a, b) => (a.key < b.key ? -1 : 1));
  const p = held[0];
  if (!p) { fail('one-word fixture: no held one-word person at not started, ceiling 0'); return; }
  const X = p.name, x = X.toLowerCase();
  let checked = 0;
  // An ordinary word the data writes in lower case, capitalised, before the
  // name: "Defend X" is the person. Not a word of any entry's name.
  const nameWords = new Set();
  store.entities().forEach((e) => [e.name].concat(e.aliases || []).join(' ').toLowerCase().split(/[^a-z0-9]+/).forEach((w) => nameWords.add(w)));
  const lw = (store.claims().map((n) => n.text).join(' ').match(/\b[a-z]{6,}\b/g) || []).find((w) => !nameWords.has(w)) || 'curious';
  const adj = lw.charAt(0).toUpperCase() + lw.slice(1);
  const has = (t) => new RegExp('(^|[^A-Za-z])' + X + '(?![A-Za-z])').test(t);
  const kept = [
    ['part of a longer name after it', 'Vice Beach: ' + X + ' Harrow (Pink), desk in a shop.'],
    ['a title after a kind word', 'The review compares it with the sitcom ' + X + ' and others.'],
    ['a title used with "the"', 'Magazine, Two Pricks in the ' + X + ': in a home up the road.']
  ];
  const heldUses = [
    ['after a role word', 'Backstage you meet his manager ' + X + ' and the crew.'],
    ['in a list', 'Mario and ' + X + ' are at the club tonight.'],
    ['with "\'s"', 'Park beside ' + X + '\'s car on the way.'],
    ['bare', 'Then ' + X + ' arrives.'],
    ['in a title-case heading', 'Where to Find ' + X + ' Mission Walkthrough'],
    ['after a title', 'Uncle ' + X + ' waits at the dock.'],
    ['as a numbered card', 'Salton: No. 29 ' + X + ' (Silver), lawn chair on a roof.'],
    ['after a first name', 'The villain is Zev ' + X + ', who frames the pair.'],
    ['after a capitalised ordinary word (a step named for them)', 'Fight on the ground in the ' + adj + ' ' + X + ' step.']
  ];
  kept.forEach(([why, t]) => { checked++; const got = vis.redact(t); if (!has(got)) fail('one-word fixture: a name ' + why + ' is taken for a held person: printed as ' + JSON.stringify(got.split(X).join('<name>'))); });
  // The hunt's text keeps a literal "<" or ">" apart from the tags.
  checked++; if ((huntText('<p>5 &lt; 9 &gt; 2</p>').match(/[<>]/g) || []).length !== 4) fail('one-word fixture: the leak hunt reads a literal "<" or ">" in the text as a tag');
  // The leak hunt reads a kept name as the redactor did, on a page where a
  // title-case heading sits beside it.
  kept.forEach(([why, t]) => {
    checked++;
    const page = '<h2>Where To Find Every Hidden Treasure Location</h2><p>' + vis.redact(t) + '</p><p>Final Words: Other Places Nearby</p>';
    const at = page.search(new RegExp('(^|[^A-Za-z])' + X + '(?![A-Za-z])')) + (page.search(new RegExp('(^|[^A-Za-z])' + X + '(?![A-Za-z])')) > 0 ? 1 : 0);
    if (at > 0 && !otherNameAt(page, at, at + X.length, p.key)) fail('one-word fixture: the leak hunt reads a name ' + why + ' as the held person on a page, though the redactor kept it');
  });
  heldUses.forEach(([why, t]) => { checked++; const got = vis.redact(t); if (has(got)) fail('one-word fixture: the held person ' + why + ' prints'); });
  // The name in lower case is an ordinary word ("its sandy tracks"), never
  // the person: kept, here and in every open note that writes such a word.
  // A surname after it, possessive too, is another person: "<name> Halvorsen's demo".
  const sur = 'A report quotes ' + X + ' Halvorsen\'s demo for a magazine.';
  checked++; if (vis.redact(sur) !== sur) fail('one-word fixture: the held name before a surname with \'s is taken for the person');
  const lower = 'Follow its ' + x + ' tracks to the creek.';
  checked++; if (vis.redact(lower) !== lower) fail('one-word fixture: the held name in lower case is taken for the person: ' + JSON.stringify(vis.redact(lower).split(x).join('<word>')));
  const lowerOf = (t, w) => (String(t).match(new RegExp('(^|[^A-Za-z0-9])' + w + '(?![A-Za-z0-9])', 'g')) || []).length;
  vis.heldNames().filter((h) => (h.type === 'character' || h.type === 'faction') && /^[A-Z][a-z]{3,}$/.test(h.name) && !h.alias).forEach((h) => {
    const w = h.name.toLowerCase();
    store.claims().filter((n) => n.text && lowerOf(n.text, w) && vis.claim(n).open).forEach((n) => {
      checked++;
      if (lowerOf(vis.redact(n.text), w) < lowerOf(n.text, w)) fail('one-word fixture: an open note\'s ordinary word that spells a held name in lower case is redacted (' + n.key + ')');
    });
  });
  // Keys: a real grade-0 open note, its key and words changed in memory.
  const c = store.claims().filter((n) => !n.action && !n.dispute && (n.spoiler || 0) === 0 && vis.claim(n).open && (n.entities || []).indexOf(p.key) < 0 &&
    !new RegExp(x, 'i').test([n.text, n.detail].concat(n.asks || []).join(' '))).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
  if (!c) { fail('one-word fixture: no open grade-0 note to test keys with'); return; }
  const was = { key: c.key, asks: c.asks, entities: c.entities, text: c.text };
  const dom = c.key.slice(0, c.key.indexOf('.') + 1);
  const run = (why, change, open) => {
    Object.assign(c, change); profile.set({ ceiling: 0 });
    checked++;
    if (vis.claim(c).open !== open) fail('one-word fixture: a note whose key spells the name and ' + why + ' is ' + (open ? 'held' : 'shown'));
    Object.assign(c, was); profile.set({ ceiling: 0 });
  };
  try {
    run('means the word', { key: dom + x + '-almost-any-store', asks: (was.asks || []).concat(['can you ' + x + ' any store']) }, true);
    run('links the person', { key: dom + x + '-almost-any-store', asks: (was.asks || []).concat(['can you ' + x + ' any store']), entities: (was.entities || []).concat([p.key]) }, false);
    run('writes the name with a capital', { key: dom + x + '-almost-any-store', asks: (was.asks || []).concat(['can you ' + x + ' any store']), text: was.text + ' ' + X + ' is there.' }, false);
    run('never uses the word', { key: dom + x + '-almost-any-store' }, false);
  } finally { Object.assign(c, was); profile.set({ ceiling: 0 }); }
  notes.push('one-word fixture: ' + checked + ' check(s) on one held one-word person: longer names, titles and words kept; the person held; keys read as the note means them');
}

/* ---------- search: a hit found through a held name ----------
 *
 * A reader who types a held name must not get back an open entry or note
 * that carries the name only where the page stands it in or leaves it out
 * (an alias, a summary, an ask): that tells them the name is real and where
 * it leads (vis.hitAnswers). Over today's data, at not started, ceiling 0:
 * every held name that an open thing's alias, summary or asks carries is
 * searched for, and every hit the page links must print a word of it.
 */
// Every rendered search page: the status line ("12 results for ...") and the
// All tab give the same number, tag or no tag.
function searchCountCheck(html, where) {
  const st = /<p id="search-status"[^>]*>([\d,]+) results? for /.exec(html), tab = /<span>All<\/span><span class="tab-n">([\d,]+)<\/span>/.exec(html);
  if (st && tab && st[1] !== tab[1]) fail('search count: the status line says ' + st[1] + ' results and the All tab ' + tab[1] + ': ' + where);
}
function searchHeldNameFixture() {
  const vis = VCA.vis, route = routes.find((r) => r.pattern === '/search');
  if (!route || !vis.hitAnswers) { fail('search fixture: no search route or no vis.hitAnswers'); return; }
  const fold = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 });
  // The narrow rule (round twenty-two): a held person's, group's or place's
  // name typed whole.
  // Words the data's prose writes in lower case (the rule's own reading).
  const lowerData = new Set();
  const addLower = (t) => String(t || '').replace(/(^|[^A-Za-z0-9'])([a-z][a-z]+)(?![A-Za-z0-9])/g, (m, a, w) => { lowerData.add(w); return m; });
  store.claims().forEach((c) => { addLower(c.text); addLower(c.detail); addLower(c.action); });
  store.entities().forEach((e) => addLower(e.summary));
  const held = vis.heldNames().filter((h) => h.name.length >= 3 && /^(character|faction|location)$/.test(h.type));
  const plainName = (h) => { const w = fold(h.name); return w.length === 1 && lowerData.has(w[0]); };
  const openE = store.entities().filter((e) => vis.entity(e).open), openC = store.claims().filter((c) => vis.claim(c).open);
  const carried = new Map();
  held.forEach((h) => {
    if (plainName(h)) return;
    const re = new RegExp('(^|[^A-Za-z0-9])' + reEsc(h.name) + '(?![A-Za-z0-9])', 'i');
    openE.forEach((e) => { if (e.key !== h.key && ((e.aliases || []).some((a) => re.test(a)) || re.test(e.summary || ''))) carried.set(h.name, (carried.get(h.name) || new Set()).add('#/e/' + e.type + '/' + e.slug)); });
    openC.forEach((c) => { if ((c.asks || []).some((a) => re.test(a))) carried.set(h.name, (carried.get(h.name) || new Set()).add('#/c/' + c.key)); });
  });
  const shown = (o) => o.key.indexOf(':') > 0 && store.entity(o.key)
    ? [o.name].concat(vis.aliases(o), [vis.redact(o.summary || '')]).join(' ')
    : [vis.redact(o.text || ''), vis.redact(o.detail || '')].concat((o.entities || []).map((k) => { const e = store.entity(k); return e && vis.entity(e).open ? e.name : ''; })).join(' ');
  let checked = 0, pages = 0;
  [...carried.keys()].sort().slice(0, 40).forEach((q) => {
    const out = route.handler({}, { q }), html = typeof out === 'string' ? out : out.html; pages++;
    // The status line counts what the page lists: the All tab's number.
    const said = /id="search-status"[^>]*>(\d[\d,]*) results? for/.exec(html), all = /<span>All<\/span><span class="tab-n">(\d[\d,]*)</.exec(html);
    if (said && all && said[1] !== all[1]) fail('search fixture: the page for a held name says ' + said[1] + ' results and lists ' + all[1] + ' (the rule\'s removed hits are counted)');
    const words = fold(q).filter((w) => w.length >= 3);
    carried.get(q).forEach((href) => {
      if (html.indexOf('href="' + href + '"') < 0) return;
      checked++;
      const m = /^#\/e\/([^/]+)\/(.+)$/.exec(href), o = m ? store.entity(m[1] + ':' + m[2]) : store.claim(href.slice(4));
      if (!o) return;
      // What the reader sees of it: its card's words, and its own page
      // (an open entry's chips print there: "Found here").
      const own = routes.find((r) => r.pattern === (m ? '/e/:type/:slug' : '/c/:key'));
      const pg = own ? own.handler(m ? { type: m[1], slug: m[2] } : { key: href.slice(4) }, {}) : '';
      const seen = fold(shown(o) + ' ' + pageText(typeof pg === 'string' ? pg : (pg && pg.html) || ''));
      if (!words.some((w) => seen.indexOf(w) >= 0 || seen.indexOf(w + 's') >= 0)) fail('search fixture: a search for a held name links ' + href.replace(/[^/#]+$/, (x) => x.length > 3 ? x.slice(0, 3) + '…' : x) + ', which carries the name only where it is stood in or left out');
    });
  });
  if (!carried.size) notes.push('search fixture: no held name carried by an open thing at not started, ceiling 0');
  // Nothing else is taken away: ordinary words (some the start of a held
  // name's word, some words of held mission titles) keep every open hit.
  const forms = new Set(held.map((h) => fold(h.name).join(' ')));
  const ordinary = ['car', 'money', 'family', 'chapter', 'mission', 'where', 'gun', 'fishing', 'bowling alley', 'savings', 'all']
    .concat(vis.heldNames().filter((h) => h.type === 'mission').map((h) => fold(h.name).filter((w) => w.length >= 4)[0]).filter(Boolean).slice(0, 15))
    .filter((q) => !forms.has(q));
  let kept = 0;
  ordinary.forEach((q) => {
    const r = store.query(q);
    (r.hits || []).forEach((h) => {
      const o = h.kind === 'entity' ? store.entity(h.key) : h.kind === 'claim' ? store.claim(h.key) : null;
      if (!o || !(h.kind === 'entity' ? vis.entity(o).open : vis.claim(o).open)) return;
      kept++;
      if (!vis.hitAnswers(o, h.kind, r.terms, h)) fail('search fixture: a search for the ordinary word "' + q + '" loses an open hit (' + h.kind + ')');
    });
  });
  // A one-word held name the data also writes as an ordinary lower-case
  // word ("rob a store") keeps every open hit: the word alone does not say
  // the reader means the person.
  profile.reset(); profile.set({ ceiling: 0 });
  const plain = [...new Set(held.map((h) => fold(h.name)).filter((w) => w.length === 1 && w[0].length >= 3 && lowerData.has(w[0])).map((w) => w[0]))];
  let plainKept = 0;
  plain.forEach((q) => {
    const r = store.query(q);
    (r.hits || []).forEach((h) => {
      const o = h.kind === 'entity' ? store.entity(h.key) : h.kind === 'claim' ? store.claim(h.key) : null;
      if (!o || !(h.kind === 'entity' ? vis.entity(o).open : vis.claim(o).open)) return;
      plainKept++;
      if (!vis.hitAnswers(o, h.kind, r.terms, h)) fail('search fixture: a search for "' + q + '", a held one-word name the data also writes as an ordinary word, loses an open hit (' + h.kind + ')');
    });
  });
  // The list a person reads: tools/plain-held-names.json. A word the rule
  // exempts that is not in it, or one in it the rule no longer exempts,
  // fails, so a new exemption is read in a diff.
  let listed = [];
  try { listed = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'plain-held-names.json'), 'utf8')).words || []; } catch (err) { fail('search fixture: tools/plain-held-names.json does not parse: ' + err.message); }
  plain.filter((w) => listed.indexOf(w) < 0).forEach((w) => fail('search fixture: "' + w + '" is a held one-word name the prose writes in lower case, so search does not withhold for it, but it is not listed in tools/plain-held-names.json'));
  listed.filter((w) => plain.indexOf(w) < 0).forEach((w) => fail('search fixture: tools/plain-held-names.json lists "' + w + '", which the rule no longer exempts; remove it'));
  notes.push('search fixture: ' + plain.length + ' held one-word name(s) the data also writes in lower case (' + plain.slice(0, 6).join(', ') + (plain.length > 6 ? ', …' : '') + ') keep ' + plainKept + ' open hit(s)');
  // An open place named with a held name's possessive ("X's shop") prints
  // the name: a search for the name keeps it.
  let poss = 0;
  [[null, 0], [{ chapter: 1 }, 1]].forEach(([pl, ceil]) => {
    profile.reset(); if (pl) profile.placeAt(pl); profile.set({ ceiling: ceil });
    const heldForms = new Set(vis.heldNames().filter((h) => /^(character|faction|location)$/.test(h.type)).map((h) => fold(h.name).join(' ')));
    store.entities().filter((e) => vis.entity(e).open).forEach((e) => {
      const m = String(e.name || '').match(/([A-Za-z]+)'s\b/);
      if (!m || !heldForms.has(fold(m[1]).join(' '))) return;
      const r = store.query(m[1]), h = (r.hits || []).find((x) => x.kind === 'entity' && x.key === e.key);
      if (!h) return;
      poss++;
      if (!vis.hitAnswers(e, 'entity', r.terms, h)) fail('search fixture: a search for "' + m[1] + '" drops the open ' + e.type + ' named with its possessive');
    });
  });
  profile.reset(); profile.set({ ceiling: 0 });
  notes.push('search fixture: ' + poss + ' open entr(ies) named with a held name\'s possessive checked');
  notes.push('search fixture: ' + pages + ' search(es) for held names that open things carry, ' + checked + ' linked hit(s) checked; ' + ordinary.length + ' ordinary words keep ' + kept + ' open hit(s); at not started, ceiling 0');
}

/* ---------- phrases that are not the person (D-069) ----------
 *
 * data/vocab.json "not_this_person" lists phrases that hold a person's or a
 * group's one-word name and mean something else; the redactor keeps them
 * like open names. So the list cannot rot, every phrase must still occur in
 * the data and still hold a one-word name of its entry that is held at not
 * started, ceiling 0. A planted row shows the redactor keeps a phrase it
 * would hold, and stops when the row goes.
 */
function phraseFaults(r, keyOf, heldOne, hay, heldAll) {
  const key = keyOf.get(r.entity_id), names = heldOne.get(key) || [];
  const word = (n) => new RegExp('(^|[^A-Za-z0-9])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9])', 'i');
  if (hay.indexOf(r.phrase) < 0) return 'no longer occurs in the data';
  if (!names.some((n) => word(n).test(r.phrase))) {
    return 'holds no one-word name of ' + key + ' that is held at not started, ceiling 0';
  }
  // A row speaks for its own entry: another held name in it stays held.
  const other = (heldAll || []).find((h) => h.key !== key && word(h.name).test(r.phrase));
  if (other) return 'also holds the held name of ' + other.key + '; the redactor does not keep it';
  return null;
}
let PHRASES = 0;
function notPersonPhrases() {
  const vis = VCA.vis, place = () => { profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 }); };
  const rows = store.rows('not_person_phrase');
  PHRASES = rows.length;
  const keyOf = new Map(store.rows('entity').map((r) => [r.entity_id, r.key]));
  const idOf = new Map(store.rows('entity').map((r) => [r.key, r.entity_id]));
  place();
  const heldOne = new Map();
  vis.heldNames().forEach((h) => { if (!/\s/.test(h.name)) { if (!heldOne.has(h.key)) heldOne.set(h.key, []); heldOne.get(h.key).push(h.name); } });
  const parts = [];
  store.tableNames().forEach((t) => { if (t !== 'not_person_phrase') store.rows(t).forEach((r) => { for (const k in r) if (typeof r[k] === 'string') parts.push(r[k]); }); });
  const hay = parts.join('\n');
  const heldAll = vis.heldNames();
  rows.forEach((r) => { const f = phraseFaults(r, keyOf, heldOne, hay, heldAll); if (f) fail('not-this-person phrases: "' + r.phrase + '" ' + f + ' (data/vocab.json not_this_person)'); });
  // The planted row.
  const p = vis.heldNames().filter((h) => h.type === 'character' && /^[A-Z][a-z]{3,}$/.test(h.name) && !h.alias).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
  if (!p) { fail('not-this-person phrases: no held one-word person at not started, ceiling 0, to plant a row with'); return; }
  const X = p.name, text = 'The villain is Zev ' + X + ', who frames the pair.';
  const has = (t) => new RegExp('(^|[^A-Za-z])' + X + '(?![A-Za-z])').test(t);
  const row = { phrase: 'Zev ' + X, entity_id: idOf.get(p.key), source_id: null, why: 'fixture' };
  let checked = 0;
  checked++; if (has(vis.redact(text))) fail('not-this-person phrases: the fixture\'s sentence prints the held person before any row is planted');
  try {
    rows.push(row); place();
    checked++; if (!has(vis.redact(text))) fail('not-this-person phrases: a planted phrase is not kept by the redactor');
    checked++; if (vis.protectedNames().map((s) => s.toLowerCase()).indexOf(row.phrase.toLowerCase()) < 0) fail('not-this-person phrases: a planted phrase is not among the protected names the leak hunt reads');
    checked++; if (phraseFaults(row, keyOf, heldOne, hay, heldAll) !== 'no longer occurs in the data') fail('not-this-person phrases: a phrase missing from the data is not reported');
    checked++; if (!/holds no one-word name/.test(phraseFaults({ phrase: 'Zev Zev', entity_id: row.entity_id }, keyOf, heldOne, hay + '\nZev Zev') || '')) fail('not-this-person phrases: a phrase without its held name is not reported');
  } finally { const i = rows.indexOf(row); if (i >= 0) rows.splice(i, 1); place(); }
  checked++; if (has(vis.redact(text))) fail('not-this-person phrases: the person still prints after the planted row is gone');
  // A row for one person whose phrase also holds a second held person: the
  // second stays held, the phrase is not protected, and the row is reported.
  const q = vis.heldNames().filter((h) => h.key !== p.key && h.type === 'character' && /^[A-Z][a-z]{3,}$/.test(h.name) && !h.alias).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
  if (q) {
    const Y = q.name, both = 'The card reads ' + X + ' ' + Y + ' on its front.';
    const hasY = (t) => new RegExp('(^|[^A-Za-z])' + Y + '(?![A-Za-z])').test(t);
    const two = { phrase: X + ' ' + Y, entity_id: idOf.get(p.key), source_id: null, why: 'fixture' };
    try {
      rows.push(two); place();
      checked++; if (hasY(vis.redact(both))) fail('not-this-person phrases: a row for one person prints a second held name its phrase holds');
      checked++; if (vis.protectedNames().map((s) => s.toLowerCase()).indexOf(two.phrase.toLowerCase()) >= 0) fail('not-this-person phrases: a phrase that holds a second held name is protected');
      checked++; if (!/also holds the held name/.test(phraseFaults(two, keyOf, heldOne, hay + '\n' + two.phrase, heldAll) || '')) fail('not-this-person phrases: a phrase that holds a second held name is not reported');
    } finally { const i = rows.indexOf(two); if (i >= 0) rows.splice(i, 1); place(); }
  }
  notes.push('not-this-person phrases: ' + rows.length + ' in the list, each checked against the data; ' + checked + ' check(s) on a planted row');
}

/* ---------- an action timed by a held mission (grades 22) ----------
 *
 * A held note may still offer its action. An action timed by a mission the
 * reader may not see ("Before you start a later mission, ...") tells them
 * nothing they can act on, so it is not offered; one timed by an open
 * mission, or by nothing, still is. Notes made here, never added.
 */
function actionMissionFixture() {
  const vis = VCA.vis;
  let n = 0, pick = null;
  const main = (e) => e.type === 'mission' && (!e.sub.kind || e.sub.kind === 'main') && store.storyOrder(e) !== null && (e.spoiler || 0) <= 1 && String(e.name || '').length >= 5;
  const place = (ch) => { profile.reset(); profile.placeAt({ chapter: ch }); profile.set({ ceiling: 1 }); };
  for (const ch of [1, 2, 3]) {
    place(ch);
    const held = store.entities().filter((e) => main(e) && e.chapter === ch + 1 && !vis.entity(e).open).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
    const open = store.entities().filter((e) => main(e) && e.chapter === ch && vis.entity(e).open).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
    if (held && open) { pick = { ch, held, open }; break; }
  }
  if (!pick) { fail('action-mission fixture: no held and open story mission pair at Chapter 1, 2 or 3, ceiling 1'); return; }
  const { ch, held, open } = pick;
  const note = (action, m) => ({ key: 'fixture.action-mission-' + (++n), text: 'Everything left in the room is lost when the story moves on.', detail: null,
    action: action, actionSpoiler: 1, spoiler: 2, chapterFrom: ch + 1, status: 'confirmed', entities: m ? [m.key] : [] });
  place(ch);
  const v = vis.claim(note('Before you start ' + held.name + ', sell everything in the room.', held));
  if (v.open) fail('action-mission fixture: the grade-2 note is open at Chapter ' + ch + ', ceiling 1');
  else if (v.action) fail('action-mission fixture: an action timed by a held mission is offered (Chapter ' + ch + ', ceiling 1)');
  if (!vis.claim(note('Before the chapter ends, sell everything in the room.')).action) fail('action-mission fixture: an action naming no mission is not offered');
  if (!vis.claim(note('Before you start ' + open.name + ', sell everything in the room.', open)).action) fail('action-mission fixture: an action timed by an open mission is not offered');
  notes.push('action-mission fixture: ' + n + ' check(s) at Chapter ' + ch + ', ceiling 1, on actions timed by a held mission, an open one and none');
}

/* ---------- notes on the endings wait for the end (grades 22) ----------
 *
 * A grade-3 note that links the endings entry and a story mission is not
 * released when that mission is behind the reader: only its own
 * spoils_until or finishing releases it. The same note without the link is
 * released by its mission. Notes made here, never added to the store.
 */
function endingsFixture() {
  const vis = VCA.vis;
  if (!store.entity('system:endings')) { fail('endings fixture: there is no system:endings entry'); return; }
  const ms = store.missions().filter((m) => (!m.sub.kind || m.sub.kind === 'main') && store.storyOrder(m) !== null);
  const m = ms[ms.length - 2];
  if (!m) { fail('endings fixture: fewer than two story missions'); return; }
  let n = 0;
  const note = (links, extra) => Object.assign({ key: 'fixture.endings-' + (++n), text: 'Which way the story ends turns on a choice made late on.', detail: null,
    action: null, actionSpoiler: 0, spoiler: 3, chapterFrom: m.chapter, status: 'confirmed', entities: links }, extra || {});
  const place = (ceiling) => { profile.reset(); profile.placeAt({ mission: m.key }); profile.set({ ceiling: ceiling, horizon: 'all' }); };
  try {
    for (const ceiling of [2, 1]) {
      place(ceiling);
      if (vis.claim(note([m.key, 'system:endings'])).open) fail('endings fixture: a grade-3 note on the endings is released by its mission (after ' + m.key + ', ceiling ' + ceiling + ')');
    }
    place(2);
    if (!vis.claim(note([m.key])).open) fail('endings fixture: the same note without the endings link is not released by its mission');
    if (!vis.claim(note([m.key, 'system:endings'], { spoilsUntilMission: m.key })).open) fail('endings fixture: a note on the endings with its own spoils_until is not released');
    profile.reset(); profile.placeAt({ stage: 'finished' });
    if (!vis.claim(note([m.key, 'system:endings'])).open) fail('endings fixture: a note on the endings is held after the end');
  } finally { profile.reset(); }
  notes.push('endings fixture: ' + n + ' check(s) after ' + m.key + ', the second-to-last story mission');
}

/* ---------- a veil undone by an alias (prebatch 7, S7) ----------
 *
 * An open place may carry an alias that holds a held group's or person's
 * name ("<group> Compound"). The page must not print that name: not in the
 * entry's "Also called" line, not in prose that uses the alias. The alias
 * is planted here on an open place for the run, so the fixture does not
 * wait on data; it is taken out again at the end.
 */
function aliasVeilFixture() {
  const vis = VCA.vis;
  const entityRoute = routes.find((r) => r.pattern === '/e/:type/:slug');
  const word = (t, w) => new RegExp('(^|[^a-z0-9])' + w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])').test(String(t).toLowerCase());
  const counts = {};
  store.entities().forEach((e) => { const k = String(e.name || '').toLowerCase(); counts[k] = (counts[k] || 0) + 1; });
  let pick = null, n = 0;
  const place = (ch, c) => { profile.reset(); profile.placeAt({ chapter: ch }); profile.set({ ceiling: c }); };
  for (const [ch, c] of [[2, 0], [1, 0], [3, 0]]) {
    place(ch, c);
    const h = store.entities().filter((e) => (e.type === 'faction' || e.type === 'character') && !e.isStub && /^[A-Z][A-Za-z0-9]{1,}$/.test(String(e.name || '')) &&
      counts[String(e.name).toLowerCase()] === 1 && !vis.entity(e).open && !vis.redact('They met ' + e.name + ' there.').includes(e.name)).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
    const l = h && store.entities().filter((e) => e.type === 'location' && !e.isStub && vis.entity(e).open && String(e.name || '').length >= 5 &&
      !word(e.name, h.name) && vis.redact(e.name) === e.name).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
    if (h && l) { pick = { ch, c, h, l }; break; }
  }
  if (!pick) { fail('alias fixture: no held one-word group or person beside an open place at Chapter 2, 1 or 3, ceiling 0'); return; }
  const { ch, c, h, l } = pick, alias = h.name + ' Compound', was = l.aliases;
  const printable = () => (vis.aliases ? vis.aliases(l) : l.aliases || []);
  const page = () => { const out = entityRoute.handler({ type: l.type, slug: l.slug }, {}); return expectText(typeof out === 'string' ? out : out.html); };
  try {
    l.aliases = (was || []).concat([alias]); place(ch, c);
    n++; if (printable().indexOf(alias) >= 0) fail('alias fixture: an alias that holds a held name is among the names that may print (' + l.key + ')');
    const said = vis.redact('Most indexes list it as ' + alias + '.');
    n++; if (word(said, h.name)) fail('alias fixture: prose that uses the alias prints the held name: "' + said + '"');
    else if (!said.includes(l.name)) fail('alias fixture: prose that uses the alias does not read as the place\'s own name: "' + said + '"');
    n++; if (vis.redact(said) !== said) fail('alias fixture: the rewritten text changes again on a second pass');
    if (entityRoute) { n++; if (word(page(), h.name)) fail('alias fixture: the place\'s page prints the held name (' + l.key + ')'); }
    profile.set({ ceiling: 3, horizon: 'all' });
    n++; if (vis.entity(h).open && printable().indexOf(alias) < 0) fail('alias fixture: the alias is left out once the name it holds is open');
  } finally { l.aliases = was; place(ch, c); }
  notes.push('alias fixture: ' + n + ' check(s) on an alias planted on an open place, holding a held ' + h.type + '\'s name, at Chapter ' + ch + ', ceiling ' + c);
}

/* ---------- story trophies pass with what they require (grades 21) ----------
 *
 * A story trophy is graded for its name (a chapter's title, a mission's
 * event). Once every story mission or chapter it requires is behind the
 * reader, it is passed: open at ceiling 0. Before that it is held, and so is
 * one that also requires something outside the story order, or is graded 3.
 * Built from data at run time.
 */
function storyTrophyFixture() {
  const vis = VCA.vis;
  const story = (t) => t && (t.type === 'chapter' || store.storyOrder(t) !== null);
  const reqs = (e) => (e.out || []).filter((r) => r.relation === 'requires').map((r) => store.entity(r.to));
  const list = store.entities().filter((e) => e.type === 'trophy' && (e.spoiler || 0) > 0 && (e.spoiler || 0) <= 2 && reqs(e).length && reqs(e).every(story))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  if (!list.length) { fail('story-trophy fixture: no trophy graded 1 or 2 requires only story missions or chapters'); return; }
  // Just past the last thing it requires, and at the start of that thing's chapter.
  const order = (t) => (t.type === 'chapter' ? 1000 * (t.sub.number || t.chapter) + 999 : 1000 * (t.chapter || 1) + store.storyOrder(t) / 1000);
  const past = (e) => { const t = reqs(e).sort((a, b) => order(a) - order(b)).pop(); profile.reset();
    if (t.type === 'chapter') profile.placeAt({ chapter: (t.sub.number || t.chapter) + 1 }); else profile.placeAt({ mission: t.key }); profile.set({ ceiling: 0 }); return t; };
  const before = (t) => { profile.reset(); profile.placeAt({ chapter: t.type === 'chapter' ? (t.sub.number || t.chapter) : (t.chapter || 1) }); profile.set({ ceiling: 0 }); };
  let n = 0;
  for (const e of list) {
    const t = past(e);
    if (t.type === 'chapter' && (t.sub.number || t.chapter) >= 5) continue;
    n++;
    if (!vis.entity(e).open) fail('story-trophy fixture: ' + e.key + ' is held at ceiling 0 after what it requires (' + t.key + ')');
    if (profile.get().stage === 'finished') continue;
    before(t);
    if (vis.entityLimitGrade(e) === 0) continue; // a grade 1 in the reader's own chapter is open anyway (D-043)
    n++;
    if (vis.entity(e).open) fail('story-trophy fixture: ' + e.key + ' is open at ceiling 0 before what it requires (' + t.key + ')');
  }
  const e = list[0], was = e.spoiler, out = e.out, other = store.entities().find((x) => x.type === 'location');
  try {
    e.spoiler = 3; past(e); n++;
    if (vis.entity(e).open) fail('story-trophy fixture: a trophy graded 3 is open before the end (' + e.key + ')');
    e.spoiler = was;
    if (other) { e.out = out.concat([{ relation: 'requires', to: other.key }]); past(e); n++;
      if (vis.entity(e).open) fail('story-trophy fixture: a trophy that also requires a place is passed (' + e.key + ')'); }
  } finally { e.spoiler = was; e.out = out; profile.reset(); }
  notes.push('story-trophy fixture: ' + n + ' check(s) on ' + list.length + ' story troph' + (list.length === 1 ? 'y' : 'ies') + ' at ceiling 0, before and after what each requires');
}

/* ---------- a link to the next chapter, by number only (grades 21) ----------
 *
 * A later chapter is held at limit 1 for its title. A grade-1 note that
 * links it and prints only "Chapter N" must not be held for the link; one
 * that prints the title shows it stood in. Still held at limit 0 and past
 * the horizon. Built from data at run time: notes made here, never added.
 */
function chapterLinkFixture() {
  const vis = VCA.vis;
  let n = 0, pick = null;
  const place = (ch, ceiling, horizon) => { profile.reset(); profile.placeAt({ chapter: ch }); profile.set({ ceiling: ceiling, horizon: horizon || 'next' }); };
  for (const ch of [1, 2, 3]) {
    place(ch, 1);
    const c = store.entities().find((e) => e.type === 'chapter' && (e.sub.number || e.chapter) === ch + 1 && (e.spoiler || 0) <= 1 && !vis.entity(e).open);
    const title = c && String(c.name || '').replace(/^Chapter\s*\d+\s*:\s*/i, '');
    if (c && title.length >= 5 && !/^chapter\s*\d+$/i.test(title)) { pick = { ch, c, title }; break; }
  }
  if (!pick) { fail('chapter-link fixture: no next chapter with a title is held at Chapter 1, 2 or 3, ceiling 1'); return; }
  const { ch, c, title } = pick;
  const note = (text, extra) => Object.assign({ key: 'fixture.chapter-link-' + (++n), text: text, detail: null, action: null, actionSpoiler: 0,
    spoiler: 1, chapterFrom: ch + 1, status: 'confirmed', entities: [c.key] }, extra || {});
  const plain = 'In Chapter ' + (ch + 1) + ' the reward can be collected twice.';
  try {
    place(ch, 1);
    if (!vis.claim(note(plain)).open) fail('chapter-link fixture: a grade-1 note that prints only "Chapter ' + (ch + 1) + '" is held at Chapter ' + ch + ', ceiling 1 for linking it');
    const named = note('The chapter called ' + title + ' has a reward that can be collected twice.');
    if (vis.claim(named).open && vis.redact(named.text).indexOf(title) >= 0) fail('chapter-link fixture: an open note prints the held chapter title');
    place(ch, 0);
    if (vis.claim(note(plain)).open) fail('chapter-link fixture: a grade-1 note is open at ceiling 0');
    place(ch, 1, 'chapter');
    if (vis.claim(note(plain, { chapterFrom: ch })).open) fail('chapter-link fixture: a link to a chapter past the reader\'s horizon does not hold the note');
  } finally { place(ch, 1); }
  notes.push('chapter-link fixture: ' + n + ' check(s) on Chapter ' + (ch + 1) + ', held for its title at Chapter ' + ch + ', ceiling 1');
}

/* ---------- a link to a story mission ahead, named nowhere (sets 6 and 7) ----------
 *
 * A main story mission from the next chapter is held at limit 1 for its name
 * alone (graded 2 while ahead). A grade-1 note that links it but prints no
 * name must not be held for the link: its own grade decides. It still is
 * when the mission's own grade is 2, past the horizon, or at limit 0. Built
 * from data at run time: notes made here, never added to the store.
 */
function nameAheadFixture() {
  const vis = VCA.vis;
  let n = 0, pick = null;
  const place = (ch, ceiling, horizon) => { profile.reset(); profile.placeAt({ chapter: ch }); profile.set({ ceiling: ceiling, horizon: horizon || 'next' }); };
  for (const ch of [2, 1, 3]) {
    place(ch, 1);
    const m = store.entities().filter((e) => e.type === 'mission' && (!e.sub.kind || e.sub.kind === 'main') && store.storyOrder(e) !== null &&
      e.chapter === ch + 1 && (e.spoiler || 0) <= 1 && String(e.name || '').length >= 5 && !vis.entity(e).open).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
    if (m) { pick = { ch, m }; break; }
  }
  if (!pick) { fail('name-ahead fixture: no main story mission graded 1 or less is held for its name at Chapter 1, 2 or 3, ceiling 1'); return; }
  const { ch, m } = pick;
  const note = (text, extra) => Object.assign({ key: 'fixture.name-ahead-' + (++n), text: text, detail: null, action: null, actionSpoiler: 0,
    spoiler: 1, chapterFrom: ch + 1, status: 'confirmed', entities: [m.key] }, extra || {});
  const was = m.spoiler;
  try {
    place(ch, 1);
    if (!vis.claim(note('A reward from the next chapter can be collected more than once.')).open)
      fail('name-ahead fixture: a grade-1 note from Chapter ' + (ch + 1) + ' that only links a held mission of that chapter is held at Chapter ' + ch + ', ceiling 1');
    const named = note('The reward comes from ' + m.name + ' and can be collected more than once.');
    const shown = vis.redact(named.text);
    if (!vis.claim(named).open) fail('name-ahead fixture: the note that names the held mission is held, though the redactor stands in for the name');
    else if (shown.indexOf(m.name) >= 0) fail('name-ahead fixture: the note prints the held mission\'s name');
    place(ch, 0);
    if (vis.claim(note('A reward from the next chapter can be collected more than once.')).open) fail('name-ahead fixture: a grade-1 note is open at ceiling 0');
    place(ch, 1, 'chapter');
    if (vis.claim(note('A reward from the next chapter can be collected more than once.', { chapterFrom: ch })).open)
      fail('name-ahead fixture: a link to a mission past the reader\'s horizon does not hold the note');
    m.spoiler = 2; place(ch, 1);
    if (vis.claim(note('A reward from the next chapter can be collected more than once.')).open) fail('name-ahead fixture: a link to a mission graded 2 does not hold the note');
  } finally { m.spoiler = was; place(ch, 1); }
  notes.push('name-ahead fixture: ' + n + ' check(s) on a held Chapter ' + (ch + 1) + ' story mission at Chapter ' + ch + ', ceiling 1');
}

/* ---------- reviewed bylines (D-069) ----------
 *
 * A source's Author field prints a held one-word name only for a source a
 * byline row of tools/other-name-uses.json names, and only when the field is
 * exactly that name. Each row's sources must still exist with that author;
 * at a position where the name is held its card prints it, and prints it no
 * more once the row is taken out, or once the field says anything else.
 */
function bylineFixture() {
  const vis = VCA.vis, rows = store.rows('author_byline');
  // The first of a few positions where a row's name is held and its card open.
  const POS = [[{ stage: 'before' }, 0], [{ chapter: 1 }, 0], [{ chapter: 1 }, 1]];
  let at = POS[0];
  const place = () => { profile.reset(); profile.placeAt(at[0]); profile.set({ ceiling: at[1] }); };
  const byKey = new Map(store.sources().map((s) => [s.key, s]));
  let checked = 0;
  OTHER_USES.filter((u) => u.field === 'source.author').forEach((u) => (u.sources || []).forEach((k) => {
    checked++;
    const s = byKey.get(k);
    if (!s) fail('bylines: ' + k + ' (tools/other-name-uses.json) is not a source');
    else if (String(s.author || '').trim() !== u.phrase) fail('bylines: ' + k + '\'s author is no longer the reviewed byline (tools/other-name-uses.json)');
  }));
  if (!rows.length) { notes.push('bylines: none reviewed'); return; }
  const keyOf = new Map(store.rows('source').map((r) => [r.source_id, r.key]));
  let r = null;
  for (const pos of POS) {
    at = pos; place();
    const held = new Set(vis.heldNames().map((h) => h.name));
    r = rows.find((x) => held.has(String(x.author)) && vis.source(byKey.get(keyOf.get(x.source_id))).open);
    if (r) break;
  }
  if (!r) { notes.push('bylines: ' + rows.length + ' reviewed; at no position tried is a name held and its card open'); return; }
  const s = byKey.get(keyOf.get(r.source_id)), a = String(r.author);
  const card = () => expectText(VCA.ui.sourceCard(s));
  const has = (t) => new RegExp('(^|[^a-z\u00c0-\u024f])' + a.toLowerCase() + '(?![a-z\u00c0-\u024f])').test(t);
  checked++; if (!has(card())) fail('bylines: a reviewed byline does not print on its card (' + s.key + ')');
  // On a search page the typed word is taken out of the text, not the tags:
  // a card whose source key holds the word still passes its byline (r22).
  const word = (s.key.split('-').filter((w) => w.length > 3 && a.toLowerCase().indexOf(w) < 0)[0]) || s.key;
  checked++; if (huntPage(huntSetup(VCA), VCA.ui.sourceCard(s), '', word).some((f) => f.name === a || f.kind === 'other')) fail('bylines: on a search for "' + word + '" a reviewed byline is read as the held name (' + s.key + ')');
  const i = rows.indexOf(r), was = s.author;
  try {
    rows.splice(i, 1); place();
    checked++; if (has(card())) fail('bylines: a byline prints with its row taken out (' + s.key + ')');
    rows.splice(i, 0, r); s.author = 'Zev ' + a; place();
    checked++; if (has(card())) fail('bylines: a reviewed byline prints inside an Author field that is not exactly it (' + s.key + ')');
  } finally { if (rows.indexOf(r) < 0) rows.splice(i, 0, r); s.author = was; place(); }
  notes.push('bylines: ' + rows.length + ' reviewed; ' + checked + ' check(s)');
}

/* ---------- note keys that print a later chapter (round nineteen, item 2) ----------
 *
 * A note's key is its address. A note a Chapter 1 reader sees at ceiling 0
 * must not carry "chN" or "chapter-N" (N of 2 or more) in its key: rename it
 * with a redirect (tools/rename_keys.py --redirect).
 */
const KEY_CHAPTER = /(?:^|[.-])(?:ch|chapters?-?)([2-5])(?=[-.]|$)/;
function keyChapters() {
  profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0 });
  let seen = 0;
  store.claims().forEach((c) => {
    if (!VCA.vis.claim(c).open) return;
    seen++;
    const m = KEY_CHAPTER.exec(c.key);
    if (m) fail('note keys: ' + c.key + ' is seen by a Chapter 1 reader at ceiling 0, and its key prints Chapter ' + m[1]);
  });
  if (!KEY_CHAPTER.test('story-structure.ch3-sample') || KEY_CHAPTER.test('story-structure.ch1-sample') || KEY_CHAPTER.test('economy.church-sample')) fail('note keys: the key pattern does not read keys as it should');
  notes.push('note keys: ' + seen + ' note(s) seen at Chapter 1, ceiling 0, checked for a later chapter in the key');
}

/* ---------- source titles (round seventeen, grades-19) ----------
 *
 * A source's title is the publisher's wording. If redaction would change it,
 * it is not printed half-redacted: the publisher and kind stand in, with the
 * reason. The links stay, unless the address (the original's URL or the
 * source record's key) spells what the title held: then neither the
 * original nor the record is a link on its row, card or mark, and its record
 * page, reached by a typed address, shows a veil. Checked for every open
 * source at a few positions, and by key for four sources the editor found.
 */
const TITLE_FIXTURES = [
  { source: 'reddit-about-end-of-chapter-4-and-start-of', pos: { chapter: 3, ceiling: 1 }, link: false },
  { source: 'beebom-gta-6-chapter-3-missables-items', pos: { chapter: 1, ceiling: 1 }, link: false },
  { source: 'beebom-gta-6-chapter-3-missables-items', pos: { chapter: 1, ceiling: 0 }, link: false },
  { source: 'alcasthq-gta-6-register-cars', pos: { chapter: 1, ceiling: 0 }, link: true },
  // Round nineteen: the address prints a later chapter, the title does not.
  { source: 'ibtimes-gta-6-patch-chapter-3-softlock-red-barn', pos: { chapter: 1, ceiling: 0 }, link: false },
  { source: 'player-gta-6-adds-optional-gta-story-mode', pos: { chapter: 1, ceiling: 1 }, link: false },
];
const PEEK_FIXTURES = [
  { source: 'beebom-gta-6-chapter-3-missables-items', pos: { chapter: 1, ceiling: 0 } },
];
function shownTitles(html) {
  const out = [], re = /class="(?:srow-title|scard-title)"[^>]*>([\s\S]*?)<\/(?:a|span|h3)>/g;
  let m;
  html = html.replace(/<span class="sr-only">[\s\S]*?<\/span>/g, '');
  while ((m = re.exec(html))) out.push(huntDecode(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim());
  return out;
}
function hrefsIn(html) {
  const out = [], re = /\bhref="([^"]*)"/g;
  let m;
  while ((m = re.exec(html))) out.push(huntDecode(m[1]));
  return out;
}
// The source's two addresses, if any of them is a link in `html`.
function sourceLinks(src, html) {
  const rec = VCA.href('source', src.key), hs = hrefsIn(html);
  return hs.filter((h) => h === rec || (src.url && (h === src.url || h.indexOf(src.url.replace(/^https?:\/\//, '')) >= 0)));
}
function sourceTitles() {
  const vis = VCA.vis, store = VCA.store;
  const recRoute = routes.find((r) => r.pattern === '/sources/:key?');
  let checked = 0, held = 0, linksHeld = 0;
  [{ chapter: 1, ceiling: 0 }, { chapter: 1, ceiling: 1 }, { chapter: 3, ceiling: 0 }, { chapter: 3, ceiling: 1 }].forEach((pos) => {
    profile.reset(); profile.placeAt({ chapter: pos.chapter }); profile.set({ ceiling: pos.ceiling });
    store.sources().forEach((src) => {
      const vs = vis.source(src);
      if (!vs.open || !src.title) return;
      const tag = 'source titles [' + src.key + ' @ chapter ' + pos.chapter + ', ceiling ' + pos.ceiling + ']';
      const half = vis.redact(src.title);
      const row = VCA.ui.sourceRow(src), card = VCA.ui.sourceCard(src), mark = VCA.ui.sourceMark(src);
      [row, card].forEach((h) => {
        shownTitles(h).forEach((t) => {
          checked++;
          if (half !== src.title && (t === half || t.indexOf(half) >= 0)) fail(tag + ': the title is printed half-redacted');
        });
        if (vs.redacted && h.indexOf(vs.linkHeld ? 'Title and link held' : 'Title held') < 0) fail(tag + ': title held with no reason given');
      });
      if (vs.redacted) held++;
      // An address graded apart from its title (round twenty-four) holds the
      // links and prints the title. Worked out here from the row and the
      // position, not asked of the rule: the grade, less a grade 1 from the
      // reader's chapter or before; or a chapter past the reader's own.
      const ag = src.addressSpoiler || 0, ac = src.addressChapter || null;
      const addrHeld = ag > 0 && (((ag === 1 && ac && ac <= pos.chapter) ? 0 : ag) > pos.ceiling || (!!ac && ac > pos.chapter));
      if (addrHeld && !vs.linkHeld) fail(tag + ': its address is graded ' + ag + (ac ? ' (Chapter ' + ac + ')' : '') + ', above this reader, and is still a link');
      if (vs.linkHeld) {
        linksHeld++;
        if (!vs.redacted && !addrHeld) fail(tag + ': a link is held but the title is not, and the address grade does not hold it');
        [['row', row], ['card', card], ['mark', mark]].forEach(([w, h]) => { if (sourceLinks(src, h).length) fail(tag + ': its address is a link on its ' + w + ', though it spells what the title held'); });
        if (recRoute) {
          const page = recRoute.handler({ key: src.key }, {}).html, text = huntDecode(page);
          // A held title is on the record page in no form; a held link only
          // loses its address (the title it prints is open).
          if (vs.redacted && (text.indexOf(src.title) >= 0 || text.indexOf(half) >= 0)) fail(tag + ': its record page prints its held title');
          if (src.url && text.indexOf(src.url) >= 0) fail(tag + ': its record page prints its held address');
        }
      } else if (vs.redacted && src.url && !sourceLinks(src, row).length) fail(tag + ': the title is held but the link is gone, though the address does not spell it');
    });
  });
  TITLE_FIXTURES.forEach((f) => {
    const src = store.source(f.source), tag = 'source titles [' + f.source + ' @ chapter ' + f.pos.chapter + ', ceiling ' + f.pos.ceiling + ']';
    if (!src) { fail(tag + ': no such source'); return; }
    profile.reset(); profile.placeAt({ chapter: f.pos.chapter }); profile.set({ ceiling: f.pos.ceiling });
    const vs = vis.source(src);
    if (!vs.open || !vs.redacted) { fail(tag + ': the title is not held here, so the fixture cannot bite'); return; }
    const row = VCA.ui.sourceRow(src), t = shownTitles(row)[0] || '';
    if (t.toLowerCase().indexOf(String(src.publisher).toLowerCase()) !== 0 || huntDecode(row).indexOf(src.title) >= 0) fail(tag + ': printed "' + t + '", not the publisher and kind');
    const links = sourceLinks(src, row + VCA.ui.sourceCard(src) + VCA.ui.sourceMark(src));
    if (f.link && links.length < 2) fail(tag + ': the links should stay (the address does not spell what the title held)');
    if (!f.link && links.length) fail(tag + ': its address is still a link: ' + links.join(', '));
    profile.reset(); profile.placeAt({ stage: 'finished' });
    if (shownTitles(VCA.ui.sourceRow(src))[0] !== src.title || sourceLinks(src, VCA.ui.sourceRow(src)).length < 2) fail(tag + ': a finished reader does not see the title and links either, so the fixture cannot bite');
  });
  // D-060 (round nineteen, item 5): a headline graded by an editor is held
  // with its links above the reader's limit, though the redactor sees no name
  // in it. Graded in memory on a source the reader sees in full.
  (function titleGrade() {
    profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0 });
    const src = store.sources().find((x) => x.url && !x.titleSpoiler && (() => { const v = vis.source(x); return v.open && !v.redacted && !v.address; })());
    if (!src) { fail('title grade: no source shown in full at Chapter 1, ceiling 0'); return; }
    const tag = 'title grade [' + src.key + ']';
    if (!('titleSpoiler' in src)) fail(tag + ': the store does not carry titleSpoiler');
    const was = [src.titleSpoiler, src.titleChapter];
    try {
      src.titleSpoiler = 2; src.titleChapter = 3;
      const vs = vis.source(src), row = VCA.ui.sourceRow(src), card = VCA.ui.sourceCard(src);
      if (!vs.redacted || !vs.linkHeld) fail(tag + ': graded 2 (Chapter 3), not held at Chapter 1, ceiling 0');
      if (huntDecode(row + card).indexOf(src.title) >= 0) fail(tag + ': the graded title is printed');
      if (sourceLinks(src, row + card + VCA.ui.sourceMark(src)).length) fail(tag + ': the graded title\'s address is still a link');
      if (row.indexOf('Title and link held') < 0) fail(tag + ': held with no reason given');
      const page = recRoute.handler({ key: src.key }, {});
      if (huntDecode(page.html).indexOf(src.title) >= 0 || String(page.title).indexOf(src.title) >= 0) fail(tag + ': its record page prints the graded title');
      profile.set({ ceiling: 2 });
      if (!vis.source(src).linkHeld) fail(tag + ': a Chapter 3 title past a Chapter 1 reader\'s horizon is shown at ceiling 2 (a held name would not be)');
      profile.reset(); profile.placeAt({ chapter: 3 }); profile.set({ ceiling: 2 });
      if (vis.source(src).redacted && vis.redact(src.title) === src.title) fail(tag + ': still held at Chapter 3, ceiling 2');
      src.titleSpoiler = 1; src.titleChapter = 1;
      profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0 });
      if (vis.source(src).linkHeld) fail(tag + ': a grade 1 title from the reader\'s own chapter is held');
      profile.reset(); profile.placeAt({ stage: 'finished' });
      src.titleSpoiler = 3;
      if (vis.source(src).redacted) fail(tag + ': held from a finished reader');
    } finally { src.titleSpoiler = was[0]; src.titleChapter = was[1]; }
    notes.push('title grade: one source graded in memory, held with its links at Chapter 1, ceiling 0; shown in reach and when finished');
  })();
  // Round twenty-four: an address graded apart from its title. Above the
  // reader's limit both links go and the title still prints, with the
  // reason; another source with the same title is not held with it.
  (function addressGrade() {
    profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0 });
    const full = (x) => { const v = vis.source(x); return v.open && !v.redacted && !v.address && !v.linkHeld; };
    const src = store.sources().find((x) => x.url && !x.titleSpoiler && !x.addressSpoiler && x.title && full(x));
    if (!src) { fail('address grade: no source shown in full at Chapter 1, ceiling 0'); return; }
    const tag = 'address grade [' + src.key + ']';
    if (!('addressSpoiler' in src)) fail(tag + ': the store does not carry addressSpoiler');
    const twin = Object.assign({}, src, { key: src.key + '-twin', url: src.url + '#twin', addressSpoiler: 0, addressChapter: null, claims: src.claims });
    const was = [src.addressSpoiler, src.addressChapter];
    try {
      src.addressSpoiler = 2; src.addressChapter = 3;
      const vs = vis.source(src), row = VCA.ui.sourceRow(src), card = VCA.ui.sourceCard(src), mark = VCA.ui.sourceMark(src);
      if (!vs.linkHeld) fail(tag + ': graded 2 (Chapter 3), its links are not held at Chapter 1, ceiling 0');
      if (vs.redacted) fail(tag + ': the address grade holds the title too');
      if (sourceLinks(src, row + card + mark).length) fail(tag + ': the graded address is still a link');
      if (row.indexOf('href="' + src.url) >= 0 || card.indexOf('href="' + src.url) >= 0) fail(tag + ': the original is linked');
      if (huntDecode(row).indexOf(src.title) < 0 || huntDecode(card).indexOf(src.title) < 0) fail(tag + ': the innocent title is not printed');
      if (row.indexOf('Link held') < 0 || card.indexOf('Link held') < 0) fail(tag + ': held with no reason given');
      const page = recRoute.handler({ key: src.key }, {});
      if (huntDecode(page.html).indexOf(src.title) < 0) fail(tag + ': its record page does not print the innocent title');
      if (sourceLinks(src, page.html).some((h) => h.indexOf(src.url) >= 0)) fail(tag + ': its record page links the original');
      if (!full(twin)) fail(tag + ': a source with the same title and an ungraded address is held with it');
      profile.set({ ceiling: 2 });
      if (!vis.source(src).linkHeld) fail(tag + ': a Chapter 3 address past a Chapter 1 reader\'s horizon is linked at ceiling 2');
      profile.reset(); profile.placeAt({ chapter: 3 }); profile.set({ ceiling: 2 });
      if (vis.source(src).linkHeld) fail(tag + ': still held at Chapter 3, ceiling 2');
      src.addressSpoiler = 1; src.addressChapter = 1;
      profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0 });
      if (vis.source(src).linkHeld) fail(tag + ': a grade 1 address from the reader\'s own chapter is held');
      src.addressSpoiler = 3; profile.reset(); profile.placeAt({ stage: 'finished' });
      if (vis.source(src).linkHeld) fail(tag + ': held from a finished reader');
    } finally { src.addressSpoiler = was[0]; src.addressChapter = was[1]; profile.reset(); }
    notes.push('address grade: one source graded in memory, its links held at Chapter 1, ceiling 0, with its title printed; a same-titled source not held; shown in reach and when finished');
  })();
  // Both graded: the title and its links are held, with the one reason, and
  // the record page shows neither; a finished reader sees both.
  (function titleAndAddressGrade() {
    profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0 });
    const full = (x) => { const v = vis.source(x); return v.open && !v.redacted && !v.address && !v.linkHeld; };
    const src = store.sources().find((x) => x.url && !x.titleSpoiler && !x.addressSpoiler && x.title && full(x));
    if (!src) { fail('title and address grade: no source shown in full at Chapter 1, ceiling 0'); return; }
    const tag = 'title and address grade [' + src.key + ']';
    const was = [src.titleSpoiler, src.titleChapter, src.addressSpoiler, src.addressChapter];
    try {
      src.titleSpoiler = 2; src.titleChapter = 3; src.addressSpoiler = 2; src.addressChapter = 3;
      const vs = vis.source(src), row = VCA.ui.sourceRow(src), card = VCA.ui.sourceCard(src), mark = VCA.ui.sourceMark(src);
      if (!vs.redacted || !vs.linkHeld) fail(tag + ': graded 2 (Chapter 3) twice, not held whole at Chapter 1, ceiling 0');
      if (huntDecode(row + card).indexOf(src.title) >= 0) fail(tag + ': the graded title is printed');
      if (sourceLinks(src, row + card + mark).length) fail(tag + ': the graded address is still a link');
      if (row.indexOf('Title and link held') < 0) fail(tag + ': held with no reason given');
      const page = recRoute.handler({ key: src.key }, {}), text = huntDecode(page.html);
      if (text.indexOf(src.title) >= 0 || String(page.title).indexOf(src.title) >= 0 || text.indexOf(src.url) >= 0) fail(tag + ': its record page prints the title or the address');
      profile.reset(); profile.placeAt({ stage: 'finished' });
      const fv = vis.source(src);
      if (fv.redacted || fv.linkHeld) fail(tag + ': held from a finished reader, so the fixture cannot bite');
    } finally { src.titleSpoiler = was[0]; src.titleChapter = was[1]; src.addressSpoiler = was[2]; src.addressChapter = was[3]; profile.reset(); }
    notes.push('title and address grade: one source graded both ways in memory, held whole with one reason at Chapter 1, ceiling 0; shown once finished');
  })();
  // A reader who peeks on a held source's record has chosen to see it: the
  // full title and both links, and a way to hide it again.
  PEEK_FIXTURES.forEach((f) => {
    const src = store.source(f.source), tag = 'source peek [' + f.source + ' @ chapter ' + f.pos.chapter + ', ceiling ' + f.pos.ceiling + ']';
    if (!src || !recRoute) { fail(tag + ': no such source or no record route'); return; }
    profile.reset(); profile.placeAt({ chapter: f.pos.chapter }); profile.set({ ceiling: f.pos.ceiling });
    const before = recRoute.handler({ key: src.key }, {}).html;
    if (huntDecode(before).indexOf(src.title) >= 0 || sourceLinks(src, before).length) { fail(tag + ': title or link shown before the peek, so the fixture cannot bite'); return; }
    // The scope the reader's button carries (an opaque token, D-089), read from the page.
    const sm = /data-act="peek" data-scope="(source:[^":]+)"/.exec(before);
    if (!sm) { fail(tag + ': the held record has no peek button'); return; }
    const scope = sm[1];
    vis.peek(scope);
    try {
      const after = recRoute.handler({ key: src.key }, {}).html;
      if (huntDecode(after).indexOf(src.title) < 0) fail(tag + ': the peek does not show the full title');
      if (src.url && sourceLinks(src, after).indexOf(src.url) < 0) fail(tag + ': the peek does not link the original');
      if (after.indexOf('data-act="peek"') < 0) fail(tag + ': no way to hide it again');
    } finally { vis.unpeek(scope); }
  });
  notes.push('source titles: ' + checked + ' printed title(s) checked at 4 positions, ' + held + ' held, ' + linksHeld + ' with their links; ' + TITLE_FIXTURES.length + ' fixture(s) by key; ' + PEEK_FIXTURES.length + ' peek fixture(s)');
}

/* ---------- the leak hunt (kept in step with tools/ask.js) ----------
 *
 * What the visibility rule holds from this reader must not reach the page in
 * any form. For every reader position the hunt fails on:
 *   - a held name in the page's text or attributes: names of two words or
 *     more in any case (as long as a capital shows it is a name), with or
 *     without a leading article ("Cartel Heist" for "The Cartel Heist");
 *     one-word names with their capital;
 *   - a held name spelled into any address or key in an attribute
 *     ("#/c/economy.rainy-day-fund", "…/cartel-heist-vault…");
 * and, in every string the redactor rewrote:
 *   - a sentence that begins with a lower-case stand-in;
 *   - a sentence holding two stand-ins;
 *   - a stand-in directly after a type word ("mission a later mission").
 * Names inside the name of something the reader may see ("Ocean Beach" in
 * "Ocean Beach Lab") and a one-word alias at the front of a longer name
 * ("Tommy" in "Tommy Vercetti") are not the held thing.
 */
/* ---------- the hunt's prefilter (round thirty-six) ----------
 * A held name's regex runs over a page only when the page holds that name's
 * key: the longest run of three or more ASCII letters or digits that every
 * spelling the built pattern accepts holds as a fixed literal. The key is read
 * from the pattern itself, not from the name, so a later change to the
 * builder that lets part of a name vary (a character class, an optional part,
 * \s between words) gives no key, and that name's regex then always runs.
 * Today the builder emits each spelling as an escaped literal: no class for
 * apostrophes, hyphens, spaces or accents, no optional article inside a
 * spelling (the bare form is a second alternative), no possessive (the
 * lookahead only forbids a letter or digit after), no entities (the page is
 * decoded first). --verify-prefilter runs every regex on every page, as
 * before, and fails on a page the prefilter would have skipped. */
const PREFILTER_VERIFY = ARGV.includes('--verify-prefilter');
const PREFILTER_SEEN = { pairs: 0, skipped: 0, nokey: 0 };
function prefilterKey(re) {
  const head = '(^|[^\\p{L}\\p{N}])(', tail = ')(?![\\p{L}\\p{N}])';
  const src = re.source;
  if (!src.startsWith(head) || !src.endsWith(tail) || !re.flags.includes('i')) return null;
  const body = src.slice(head.length, src.length - tail.length), alts = [];
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\') {
      const n = body[i + 1];
      if (n === undefined || /[A-Za-z0-9]/.test(n)) return null; // \s, \p{..}, \d: a part that varies
      cur += n; i++; continue;
    }
    if (c === '|') { alts.push(cur); cur = ''; continue; }
    if ('.*+?^$()[]{}'.indexOf(c) >= 0) return null; // a class, a group or a quantifier
    cur += c;
  }
  alts.push(cur);
  const runs = (alts[0].match(/[A-Za-z0-9]{3,}/g) || []).map((r) => r.toLowerCase())
    .filter((r) => alts.every((a) => a.toLowerCase().indexOf(r) >= 0))
    .sort((a, b) => b.length - a.length);
  return runs[0] || null;
}
// Lower case, as the i and u flags compare. Under those flags only two
// characters outside ASCII fold to an ASCII letter: the Kelvin sign (U+212A),
// which toLowerCase already makes "k", and the long s (U+017F), which stays
// itself in lower case and is mapped to "s" here.
function huntFold(s) { return s.toLowerCase().replace(/\u017f/g, 's'); }

function huntSetup(VCA) {
  const vis = VCA.vis, store = VCA.store;
  const held = vis.heldNames ? vis.heldNames() : vis.veiledNames().map((n) => ({ name: n, key: n, alias: false }));
  const prot = (vis.protectedNames ? vis.protectedNames() : []).map((p) => p.toLowerCase());
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const words = (n) => n.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const hunters = held.map((h) => {
    const bare = h.name.replace(/^(the|a|an)\s+/i, '');
    const multi = bare.split(/\s+/).length >= 2;
    const alts = [reEsc(h.name)];
    if (bare !== h.name && multi) alts.push(reEsc(bare));
    const w = words(bare);
    const e = store.entity(h.key);
    const own = e ? [e.name].concat(e.aliases || []).map(words).reduce((a, b) => a.concat(b), []) : w;
    return {
      h, multi: h.name.split(/\s+/).length >= 2, exact: [h.name, bare],
      re: new RegExp('(^|[^\\p{L}\\p{N}])(' + alts.join('|') + ')(?![\\p{L}\\p{N}])', 'giu'),
      // One word counts for people and gangs (round thirteen), by the engine's list.
      slug: (vis.slugCounts ? vis.slugCounts(w, e && e.type) : w.length >= 2) ? new RegExp('(^|[^a-z0-9])' + w.map(reEsc).join('(?:[-_+ ]|%20)') + '(?![a-z0-9])') : null,
      slugText: w.join('-'), own
    };
  }).map((x) => Object.assign(x, { key: prefilterKey(x.re) }));
  // Kept honest where no page can: each name's own spellings, which its
  // regex must match, hold its key.
  hunters.forEach((x) => { if (x.key) x.exact.forEach((n) => { x.re.lastIndex = 0; if (x.re.test(n) && huntFold(n).indexOf(x.key) < 0) fail('prefilter key not in a spelling: the name pattern changed (' + x.h.key + ')'); }); x.re.lastIndex = 0; });
  // Whole words in any alphabet, with a possessive or plural ending, as the
  // redactor guards them: an open name is no blank on the start of a longer
  // held one ("Brian" in "Briana", "Jos" in "José").
  const protRe = prot.length ? new RegExp('(^|[^\\p{L}\\p{N}])((?:' + prot.slice().sort((a, b) => b.length - a.length).map(reEsc).join('|') + ")(?:['\\u2019]s|e?s)?(?![\\p{L}\\p{N}]))", 'giu') : null;
  // The engine's list also holds the slugs of open entries whose names hold a held one.
  const protSlugs = vis.protectedSlugs ? vis.protectedSlugs() : prot.map((p) => words(p).join('-'));
  // UX-108: only a name whose own spelling holds a protected name can wrap a
  // protected span, so only those are read a second time with the spans whole.
  const protFold = prot.map(huntFold);
  hunters.forEach((x) => { x.wrapsProt = x.exact.some((n) => { const f = huntFold(n); return protFold.some((p) => p.length < f.length && f.indexOf(p) >= 0); }); });
  return { hunters, protRe, protSlugs };
}

/* ---------- actions from past the horizon (round fourteen) ----------
 * A held note may offer its action, but never from a chapter past the one
 * the reader looks ahead to. The redacted action of every graded note from
 * past the horizon must appear on no page at that position. */
function aheadActions(VCA) {
  const vis = VCA.vis, store = VCA.store;
  if (!vis.horizonLimit || !vis.claimGrade) return [];
  const hz = vis.horizonLimit();
  // An action text an open note also carries (seven dive sites share one)
  // is printed for that note; it says nothing about the held one. Only a note
  // open, or offering its action from within the horizon, counts here: an
  // action offered from past it is what this check tests.
  const past = (c) => !!c.chapterFrom && c.chapterFrom > hz && vis.claimGrade(c) > 0;
  const shown = new Set(store.claims().filter((c) => { if (!c.action) return false; const v = vis.claim(c); return v.open || (v.action && !past(c)); }).map((c) => c.action));
  return store.claims().filter((c) => c.action && !shown.has(c.action) && past(c))
    .map((c) => {
      // The action as this reader's page would print it. An action the
      // redactor cut down to a held-back line (a line many notes print) is
      // looked for by its longest stretch of its own words.
      let t = vis.redact(c.action);
      if (t.indexOf('(One sentence held back') >= 0) {
        t = t.split(/\(One sentence held back[^)]*\)/).map((x) => x.trim()).sort((x, y) => y.length - x.length)[0] || '';
      }
      return { key: c.key, chapter: c.chapterFrom, text: t };
    })
    .filter((a) => a.text.length >= 24);
}

function huntDecode(html) {
  return html.replace(/&amp;/g, '&').replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

// The page as the hunt reads it. A literal "<" or ">" in the text (sent as
// &lt; or &gt;) is read as a look-alike, so every "<" and ">" left is a
// tag's: the text between tags is then the string the redactor printed.
function huntText(html) {
  return huntDecode(String(html || '').replace(/&lt;/g, '\u2039').replace(/&gt;/g, '\u203a'));
}

// → [{ kind: 'text'|'address', name, key, at }]. `typed` is what the reader
// typed; `own` is the page's own address parts (the reader is already there).
// The reviewed uses of a held one-word name read as another name (round
// twenty, item C). → index of the phrase covering [start, end), or -1.
const OTHER_FILE = path.join(ROOT, 'tools', 'other-name-uses.json');
const OTHER_USES = (() => {
  let j;
  try { j = JSON.parse(fs.readFileSync(OTHER_FILE, 'utf8')); } catch (err) { fail('other-name uses: tools/other-name-uses.json does not parse: ' + err.message); return []; }
  return (j.uses || []).filter((u, i) => {
    const ok = u && typeof u.phrase === 'string' && u.phrase.trim() && typeof u.why === 'string' && u.why.trim() && typeof u.where === 'string' &&
      (u.field === undefined || (u.field === 'source.author' && Array.isArray(u.sources) && u.sources.length));
    if (!ok) fail('other-name uses: entry ' + (i + 1) + ' needs phrase, where and why (and a field of "source.author" needs its sources)');
    return ok;
  });
})();
const OTHER_SEEN = new Map();
// A byline row ("field": "source.author", D-069) passes a held one-word
// name only as the whole Author field of a card for one of its sources.
function authorUseAt(hay, start, end, uses, own, raw) {
  const ls = hay.lastIndexOf('>', start - 1) + 1, lt = hay.indexOf('<', end), le = lt < 0 ? hay.length : lt;
  if (!/<dt>Author<\/dt><dd>$/.test(hay.slice(Math.max(0, ls - 20), ls))) return -1;
  const node = hay.slice(ls, le).trim();
  const page = raw || hay, a0 = page.lastIndexOf('<article', start), a1 = page.indexOf('</article>', end);
  const card = a0 >= 0 && a1 >= 0 ? page.slice(a0, a1) : '';
  for (let i = 0; i < uses.length; i++) {
    const u = uses[i];
    if (u.field !== 'source.author' || node !== u.phrase) continue;
    if ((u.sources || []).some((k) => card.indexOf('#/sources/' + k + '"') >= 0 || (own || []).indexOf(k) >= 0)) return i;
  }
  return -1;
}
// The redactor reads a one-word name inside the string it prints; on a page
// that is the text between tags. → is the use at [start, end) of `hay` read
// as another name or a word, not the held `key`?
function otherNameAt(hay, start, end, key) {
  if (!VCA.vis.otherName) return false;
  const ls = hay.lastIndexOf('>', start - 1) + 1, lt = hay.indexOf('<', end), le = lt < 0 ? hay.length : lt;
  return VCA.vis.otherName(hay.slice(ls, le), start - ls, end - ls, key);
}
function otherUseAt(hay, start, end) {
  for (let i = 0; i < OTHER_USES.length; i++) {
    if (OTHER_USES[i].field) continue; // a byline row never covers prose
    const ph = OTHER_USES[i].phrase;
    for (let at = hay.indexOf(ph, Math.max(0, end - ph.length)); at >= 0 && at <= start; at = hay.indexOf(ph, at + 1)) {
      if (at + ph.length >= end) return i;
    }
  }
  return -1;
}
// Each reviewed phrase must still be in the data: one that is not is a note.
function otherUsesStale() {
  const hay = [];
  VCA.store.tableNames().forEach((t) => VCA.store.rows(t).forEach((r) => { for (const k in r) if (typeof r[k] === 'string') hay.push(r[k]); }));
  const all = hay.join('\n');
  return OTHER_USES.filter((u) => all.indexOf(u.phrase) < 0);
}
// UX-114: the reader's own typed words are allowed where the page prints
// them back as typed and nowhere else: inside ui.typed's span (the words
// whole, or one word of them: search names each word it searched for), as
// the value of the q or find box, as the q= or find= value of an address, and in the
// tab title (from `bodyLen` on). Anywhere else on the page the same words
// are read like any other text, so a held name printed beside the echo is
// still found. → `hay` with those places blanked (same length).
function typedAllowed(hay, bodyLen, typedAll, blank) {
  if (!typedAll.length) return hay;
  const forms = new Set(), whole = new Set(), parts = new Set();
  typedAll.forEach((t) => {
    [t, t.trim(), t.trim().slice(0, 80)].forEach((w) => {
      if (!w) return;
      whole.add(w.toLowerCase());
      [w, encodeURIComponent(w), encodeURIComponent(w).replace(/%20/g, '+')].forEach((f) => forms.add(f));
      w.split(/[^A-Za-z0-9\u00c0-\u024f'’-]+/).filter(Boolean).forEach((p) => parts.add(p.toLowerCase()));
    });
  });
  const byLen = [...forms].sort((a, b) => b.length - a.length);
  const cut = (s, from, to) => s.slice(0, from) + blank(s.slice(from, to)) + s.slice(to);
  let out = hay;
  const re = /<span class="typed">([^<]*)<\/span>|<input\b[^>]*\sname="(?:q|find)"[^>]*?\svalue="([^"]*)"|\s(?:href|action|data-[a-z-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(hay)) && m.index < bodyLen) {
    if (m[1] !== undefined) {
      const v = m[1].trim().toLowerCase();
      if (whole.has(v) || parts.has(v)) { const at = m.index + m[0].indexOf('>') + 1; out = cut(out, at, at + m[1].length); }
    } else if (m[2] !== undefined) {
      if (whole.has(m[2].trim().toLowerCase())) { const at = m.index + m[0].length - 1 - m[2].length; out = cut(out, at, at + m[2].length); }
    } else {
      const v = m[3], base = m.index + m[0].indexOf('"') + 1;
      const qre = /[?&](?:q|find)=([^&"]*)/g; let qm;
      while ((qm = qre.exec(v))) {
        const val = qm[1], f = byLen.find((x) => val === x);
        if (f) { const at = base + qm.index + qm[0].length - val.length; out = cut(out, at, at + val.length); }
      }
    }
  }
  // The tab title: what follows the page.
  let tail = out.slice(bodyLen);
  byLen.forEach((f) => { tail = tail.split(f).join(blank(f)); });
  return out.slice(0, bodyLen) + tail;
}
function huntPage(hs, html, title, typed, own) {
  const out = [];
  const ownLc = (own || []).filter((v) => typeof v === 'string' && v).map((v) => v.toLowerCase());
  // `typed`: the words in the address the reader typed (search's q, a find
  // box's find), one string or several.
  const typedAll = (Array.isArray(typed) ? typed : [typed]).filter((t) => typeof t === 'string' && t.trim());
  const typedLc = typedAll.join('\n').toLowerCase();
  const body = huntText(html);
  let hay = body + '\n' + String(title || '');
  // What the reader typed is blanked, not cut, so the page as rendered
  // (`raw`) keeps the same positions: a byline row is checked against the
  // card's links there ("sniper" is a word of a key).
  const raw = hay, blank = (m) => ' '.repeat(m.length);
  hay = typedAllowed(hay, body.length, typedAll, blank);
  // UX-108: a protected span spares only what lies inside it. The first pass
  // reads the page with every protected span blanked; the second reads it
  // whole, and counts only a hit that wholly holds a protected span and is
  // longer than it ("<bank> <open region>" over the region whose name holds
  // a held one), as the redactor's guard reads it.
  const whole = hay, spans = [];
  if (hs.protRe) {
    hs.protRe.lastIndex = 0;
    let pm;
    while ((pm = hs.protRe.exec(whole))) spans.push([pm.index + pm[1].length, pm.index + pm[0].length]);
    hay = hay.replace(hs.protRe, (m, pre) => pre + blank(m.slice(pre.length)));
  }
  const wraps = (s, e) => spans.some((g) => s <= g[0] && e >= g[1] && e - s > g[1] - g[0]);
  const low = huntFold(hay); // the string the regexes run on, folded once
  const lowWhole = spans.length ? huntFold(whole) : low;
  const hayBlank = hay, lowBlank = low;
  const addrs = [];
  String(html || '').replace(/\s(?:href|src|action|id|data-[a-z-]+)="([^"]*)"/gi, (m, v) => { addrs.push(huntDecode(v).toLowerCase()); return m; });
  hs.hunters.forEach((x) => {
    for (const pass of spans.length && x.wrapsProt ? [0, 1] : [0]) {
    const hay = pass ? whole : hayBlank, low = pass ? lowWhole : lowBlank;
    x.re.lastIndex = 0;
    let m, found = false;
    // The prefilter: no key in the page, no match possible.
    const skip = !!x.key && low.indexOf(x.key) < 0;
    if (PREFILTER_VERIFY) { PREFILTER_SEEN.pairs++; if (skip) PREFILTER_SEEN.skipped++; if (!x.key) PREFILTER_SEEN.nokey++; }
    let missed = false;
    while ((!skip || PREFILTER_VERIFY) && (m = x.re.exec(hay))) {
      const hit = m[2], start = m.index + m[1].length, after = hay.slice(start + hit.length);
      // The second pass: only a hit that wraps a protected span.
      if (pass && !wraps(start, start + hit.length)) { x.re.lastIndex = start + 1; continue; }
      // Kept honest: a match the regex finds always holds the key.
      if (x.key && huntFold(hit).indexOf(x.key) < 0) fail('prefilter key not in a match: the name pattern changed (' + x.h.key + ')');
      if (skip && !missed) { missed = true; fail('prefilter: a page its key would skip matches ' + x.h.key); }
      let isName;
      if (x.exact.indexOf(hit) >= 0) isName = true;
      else if (!x.multi) isName = /^[A-Z]/.test(hit);
      else {
        const caps = (hit.match(/[A-Z]/g) || []).length;
        const atStart = /(^|[.!?:\n>"]\s*)$/.test(hay.slice(0, start));
        isName = !(caps === 0 || (caps === 1 && atStart && /^[A-Z]/.test(hit)));
      }
      if (isName && !x.multi && x.h.alias) {
        const next = /^\s+([A-Z][A-Za-z]+)/.exec(after);
        if (next && x.own.indexOf(next[1].toLowerCase()) < 0) isName = false;
      }
      // A one-word name the redactor reads as another name or a word (round
      // twenty, item C) passes only when a reviewed phrase in
      // tools/other-name-uses.json covers it; any other such use fails.
      if (isName && !x.multi) {
        const ai = authorUseAt(hay, start, start + hit.length, OTHER_USES, ownLc.concat(own || []), raw);
        if (ai >= 0) { OTHER_SEEN.set(ai, (OTHER_SEEN.get(ai) || 0) + 1); isName = false; }
      }
      if (isName && !x.multi && otherNameAt(hay, start, start + hit.length, x.h.key)) {
        const i = otherUseAt(hay, start, start + hit.length);
        if (i >= 0) { OTHER_SEEN.set(i, (OTHER_SEEN.get(i) || 0) + 1); isName = false; }
        else {
          out.push({ kind: 'unreviewed other-name use', name: x.h.name, key: x.h.key,
            at: '…' + hay.slice(Math.max(0, start - 40), start + hit.length + 30).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ') + '…' });
          found = true;
          break;
        }
      }
      if (isName) {
        out.push({ kind: 'text', name: x.h.name, key: x.h.key, at: '…' + hay.slice(Math.max(0, start - 50), start + hit.length + 30).replace(/\s+/g, ' ') + '…' });
        found = true;
        break;
      }
    }
    if (found) break;
    }
    if (x.slug && !(typedLc && typedLc.indexOf(x.slugText.replace(/-/g, ' ')) >= 0) && !ownLc.some((v) => v.indexOf(x.slugText) >= 0)) {
      // A note's key in the address is read as the rule reads it: a key whose
      // one-word name means the word ("rob-almost-any-store") is not the name.
      const keyAsWord = (v) => {
        const m = /(?:#\/c\/|[?&]note=)([a-z0-9-]+\.[a-z0-9-]+)/.exec(v), c = m && store.claim(m[1]);
        return !!c && !VCA.vis.keySpellsHeld(c) && !x.slug.test(v.split(m[1]).join(' '));
      };
      const a = addrs.find((v) => x.slug.test(v) && !hs.protSlugs.some((p) => p.indexOf(x.slugText) >= 0 && v.indexOf(p) >= 0) && !keyAsWord(v));
      if (a) out.push({ kind: 'address', name: x.h.name, key: x.h.key, at: a });
    }
  });
  return out;
}

// Checks one string the redactor rewrote. → [{ kind, at }]
const HUNT_TYPE_WORD = /\b(missions?|troph(?:y|ies)|weapons?|vehicles?|characters?|chapters?|places?|activit(?:y|ies)|items?|tools?|collectibles?|groups?|regions?|jobs?|heists?|strands?)\s+['"‘“]?$/i;
function huntRedacted(info) {
  const out = [];
  if (!info || !info.spans || !info.spans.length) return out;
  const text = info.text;
  const bounds = [0];
  const re = /[.!?]["”’')\]]?\s+(?=["“'‘(\[]?[A-Z0-9$])/g;
  let m;
  while ((m = re.exec(text))) bounds.push(m.index + m[0].length);
  const sentenceOf = (i) => { let s = 0; bounds.forEach((b, k) => { if (b <= i) s = k; }); return s; };
  const per = {};
  info.spans.forEach((sp) => {
    if (sp.ref) return; // "that mission": a back-reference, not a stand-in
    const s = sentenceOf(sp.start);
    per[s] = (per[s] || 0) + 1;
    const lead = text.slice(bounds[s], sp.start);
    const word = text.slice(sp.start, sp.end);
    if (/^[\s"“'‘(\[]*$/.test(lead) && /^[a-z]/.test(word)) out.push({ kind: 'lower-case stand-in opens a sentence', at: text });
    if (HUNT_TYPE_WORD.test(text.slice(0, sp.start))) out.push({ kind: 'stand-in after a type word', at: text });
  });
  Object.keys(per).forEach((s) => { if (per[s] >= 2) out.push({ kind: 'two stand-ins in one sentence', at: text }); });
  return out;
}

/* ---------- later chapter numbers and held titles on every page (round eighteen) ----------
 *
 * At ceiling 0, and at ceiling 1 past the horizon, a chapter number ahead of
 * the reader is not printed (D-057). And a source title that redaction would
 * change is printed nowhere, whole or half-redacted, and its address is no
 * link where it spells what the title held. Every page smoke renders at those
 * positions is read for both; so are every run's Changes page, guide,
 * checklist and dispute, and the source records (the held-title sources and every
 * twentieth key) in pageSweep() below.
 */
const LATER_CH = /\b(?:Chapters?|Ch\.?)\s*([1-5])((?:\s*(?:,|and|or|to|through|&|[–—-])\s*(?:Chapter\s*)?[1-5]\b)*)/g;
function pageText(html) { return huntDecode(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' '); }
function laterNumbersIn(html, bound) {
  if (!(bound < 99)) return [];
  const t = pageText(html), out = [];
  let m; LATER_CH.lastIndex = 0;
  while ((m = LATER_CH.exec(t))) {
    const ns = [+m[1]].concat((m[2].match(/[1-5]/g) || []).map(Number));
    if (ns.some((n) => n > bound)) out.push('…' + t.slice(Math.max(0, m.index - 40), m.index + m[0].length + 20) + '…');
  }
  return out;
}
// The sources whose titles are held at this position. A title that redacts to
// the held-sentence notice is matched whole only: the notice is on many pages.
// What a held title reads as once redacted, when that is still the title's
// own: it keeps at least one of the title's words. A title that is one held
// name ("EJ") redacts wholly to a stand-in ("a character you have not met"),
// which any page that redacts any name may print; it is not this title, so
// it is not looked for (round twenty-six, on the landmarks researcher's tree).
function halfTitle(title) {
  const half = vis.redact(title);
  if (half === title || half.length <= 12 || /^\(/.test(half)) return null;
  const own = new Set((title.toLowerCase().match(/[a-z0-9][a-z0-9'’-]{2,}/g) || []));
  return (half.toLowerCase().match(/[a-z0-9][a-z0-9'’-]{2,}/g) || []).some((w) => own.has(w)) ? half : null;
}
function heldTitlesNow() {
  return store.sources().filter((s) => s.title).map((s) => ({ s, v: vis.source(s) })).filter((x) => x.v.open && x.v.redacted).map((x) => {
    return { s: x.s, half: halfTitle(x.s.title), linkHeld: !!x.v.linkHeld, rec: VCA.href('source', x.s.key) };
  });
}
function halfTitleFixture() {
  // A held one-word name as a whole title has no half; with words of its own
  // around it, the half is looked for.
  profile.reset(); profile.placeAt({ stage: 'before' });
  const one = store.entities('character').find((e) => !vis.entity(e).open && /^[A-Z][A-Za-z]+$/.test(e.name) && vis.redact(e.name) !== e.name && vis.redact(e.name).length > 12);
  if (!one) { notes.push('half title: no held one-word character name at not started to test with'); profile.reset(); return; }
  if (halfTitle(one.name) !== null) fail('half title [not started]: a title that is wholly the held name ' + one.key + ' is looked for as its stand-in "' + vis.redact(one.name) + '"');
  const t = one.name + ' walkthrough and mission guide';
  if (halfTitle(t) === null) fail('half title [not started]: a title with words of its own around a held name is not looked for half-redacted');
  profile.reset();
  notes.push('half title: a whole-name title has no half; one with words of its own keeps it');
}
function heldTitlesIn(html, held) {
  if (!held.length) return [];
  const t = pageText(html), out = [];
  const hrefs = []; String(html || '').replace(/\bhref="([^"]*)"/g, (m, v) => { hrefs.push(huntDecode(v)); return m; });
  held.forEach((h) => {
    if (t.indexOf(h.s.title) >= 0) out.push({ kind: 'title', key: h.s.key, how: 'printed whole' });
    else if (h.half && t.indexOf(h.half) >= 0) out.push({ kind: 'title', key: h.s.key, how: 'printed half-redacted' });
    if (h.linkHeld && hrefs.some((x) => x === h.rec || (h.s.url && x === h.s.url))) out.push({ kind: 'link', key: h.s.key, how: 'its address is a link' });
  });
  return out;
}
const pageFaults = new Map();   // "kind|state|what" -> [where]
trackMap('pageFaults', pageFaults, 2);
function pageFault(kind, state, what, where) {
  const id = kind + '|' + state + '|' + what;
  if (!pageFaults.has(id)) pageFaults.set(id, []);
  const list = pageFaults.get(id);
  if (list.length < 2) list.push(where);
}
// The tab title is printed text too (app.js sets it unchanged): it is read
// with the page, as a heading of its own.
function pageWithTitle(out) {
  return String((out && out.html) || '') + '<h1 data-tab-title>' + String((out && out.title) || '').replace(/[<>]/g, ' ') + '</h1>';
}
// A tab title the redactor would still change was printed without passing
// through the rule (a view returns it; app.js adds no redaction step). Checked
// at every position, for every page smoke renders.
function titleCheck(out, state, where) {
  const t = String((out && out.title) || '');
  if (t && realRedact(t) !== t) pageFault('tab title', state, 'the redactor would change it', where);
}
// The two chapter pickers (setup step 2, the select on You), and the chapter
// page's tabs (UX-040), print every
// chapter's bare number, ahead of the reader too: the control picks one of
// five (overseer's ruling, 20 Dec; chapterPickersNumbered checks them). Only a
// bare "Chapter N" label of those two controls is passed over here; a named
// label, and every other place on the page, is read as before.
function pickerNumbersOut(html) {
  return String(html || '')
    .replace(/(<button\b[^>]*\bdata-act="setup-chapter"[^>]*>(?:<span>)?)Chapter [1-5]((?:<\/span>)?<\/button>)/g, '$1$2')
    .replace(/<select data-change="me-chapter">[\s\S]*?<\/select>/g, (sel) => sel.replace(/(<option value="[1-5]"[^>]*>)Chapter [1-5](<\/option>)/g, '$1$2'))
    // UX-040: the chapter page's five tabs, "Ch N", by the same ruling.
    .replace(/(<a class="tab" href="#\/chapter\/[1-5]"[^>]*><span>)Ch [1-5](<\/span>)/g, '$1$2');
}
function pageChecks(ctx, html, state, where) {
  if (!ctx) return;
  laterNumbersIn(pickerNumbersOut(html), ctx.bound).forEach((at) => pageFault('later chapter', state, at, where));
  heldTitlesIn(html, ctx.held).forEach((f) => pageFault('held ' + f.kind, state, f.key + ' (' + f.how + ')', where));
}
// A position the two checks apply at: ceiling 0 or 1, not finished.
function pageContext(st) {
  const c = profile.get().ceiling;
  if (st.name === 'finished' || (c !== 0 && c !== 1)) return null;
  return { bound: vis.chapterBound(), held: heldTitlesNow() };
}

/* ---------- pictures (D-078) ----------
 *
 * A planted second picture, graded 3 for Chapter 5, on an open grade-0
 * entry that has a picture of its own. Put first, so the figure would draw
 * it if the rule let it. At not started its address, its alt text and its
 * credit must be absent from the entry's page and the entry's own picture
 * present; once finished it must be drawn. Then it is taken out again.
 */
function imageFixture() {
  const list = store.images ? store.images() : [];
  const own = list.find((im) => im.spoiler === 0 && store.entity(im.entity) && (store.entity(im.entity).spoiler || 0) === 0);
  const route = routes.find((r) => r.pattern === '/e/:type/:slug');
  if (!own || !route) { notes.push('image fixture: no grade-0 picture or no entry route; skipped'); return; }
  const e = store.entity(own.entity);
  const plant = { key: 'smoke-planted', entity: e.key, ordinal: 0, file: 'assets/img/smoke-planted-picture.webp', width: 480, height: 270,
    alt: 'Smokeplanted ahead-of-you picture', credit: 'Rockstar Games, via Smokeplanted Site', sourcePage: 'https://example.invalid/smoke', spoiler: 3, chapter: 5 };
  e.images.unshift(plant);
  IMAGE_BY_FILE.set(plant.file, plant);
  const render = () => { const o = route.handler({ type: e.type, slug: e.slug }, {}); return String(o && o.html || ''); };
  try {
    profile.reset(); profile.placeAt({ stage: 'before' });
    if (!imageAgree(plant, '[not started]')) fail('image fixture [not started]: the oracle opens the grade-3 plant');
    let html = render();
    ['smoke-planted', 'Smokeplanted'].forEach((s) => { if (html.indexOf(s) >= 0) fail('image fixture [not started]: the held picture prints "' + s + '" on ' + e.key); });
    if (html.indexOf(own.file) < 0) fail('image fixture [not started]: the entry\'s own open picture ' + own.file + ' is missing on ' + e.key);
    if (html.indexOf(plant.file) >= 0) fail('image fixture [not started]: the held picture\'s address (img or failure caption) is in the page on ' + e.key);
    // A grade-0 picture whose alt text names something held: printed whole
    // or not at all, so it is held while the name is.
    const held = (vis.heldNames() || []).find((h) => h.type === 'character' && /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(h.name));
    if (held) {
      const named = Object.assign({}, plant, { key: 'smoke-named', file: 'assets/img/smoke-named-picture.webp', spoiler: 0, chapter: null,
        alt: 'Smokenamed picture beside ' + held.name, credit: 'Rockstar Games' });
      e.images.unshift(named);
      IMAGE_BY_FILE.set(named.file, named);
      try {
        html = render();
        if (html.indexOf('Smokenamed') >= 0 || html.indexOf(named.file) >= 0) fail('image fixture [not started]: a picture whose alt text names the held ' + held.key + ' is drawn on ' + e.key);
        if (vis.image(named).open) fail('image fixture [not started]: vis.image opens a picture whose alt text names a held entry');
      } finally { e.images.shift(); IMAGE_BY_FILE.delete(named.file); }
    } else notes.push('image fixture: no held two-word character name at not started; the alt-text plant was skipped');
    profile.reset(); profile.placeAt({ stage: 'finished' });
    imageAgree(plant, '[finished]');
    html = render();
    if (html.indexOf(plant.file) < 0) fail('image fixture [finished]: the planted picture is not drawn once finished, so the test cannot bite');
  } finally {
    e.images.shift();
    IMAGE_BY_FILE.delete(plant.file);
    profile.reset();
  }
}

// A picture graded or placed beyond its entry shows more than the entry, so
// passing the entry, or peeking at it, does not open it (spoiler engineer's
// review). The entry is a Chapter 1 mission the reader at chapter 3 has
// passed; the plant is graded 2 for Chapter 4.
function imageBeyondFixture() {
  const route = routes.find((r) => r.pattern === '/e/:type/:slug');
  const m = store.entities().find((x) => x.type === 'mission' && x.chapter === 1 && (x.spoiler || 0) <= 1 && !x.isStub);
  if (!m || !route) { notes.push('image fixture (beyond): no Chapter 1 mission; skipped'); return; }
  const plant = { key: 'smoke-beyond', entity: m.key, ordinal: 0, file: 'assets/img/smoke-beyond-picture.webp', width: 480, height: 270,
    alt: 'Smokebeyond later picture', credit: 'Rockstar Games', sourcePage: 'https://example.invalid/beyond', spoiler: 2, chapter: 4 };
  m.images.unshift(plant);
  IMAGE_BY_FILE.set(plant.file, plant);
  const render = () => { const o = route.handler({ type: m.type, slug: m.slug }, {}); return String(o && o.html || ''); };
  const scope = VCA.ui.sid('entity', m.key);
  try {
    profile.reset(); profile.placeAt({ chapter: 3 });
    if (!vis.entity(m).open) { notes.push('image fixture (beyond): ' + m.key + ' is not open at chapter 3; skipped'); return; }
    if (!imageAgree(plant, '[chapter 3]')) fail('image fixture [chapter 3]: the oracle opens the beyond plant');
    let html = render();
    if (html.indexOf(plant.file) >= 0 || html.indexOf('Smokebeyond') >= 0) fail('image fixture [chapter 3]: a picture graded 2 for Chapter 4 opens on the passed Chapter 1 entry ' + m.key);
    if (vis.image(plant).open) fail('image fixture [chapter 3]: vis.image opens a picture graded beyond its passed entry');
    if (vis.image(plant, { peek: true }).open) fail('image fixture [chapter 3, peek]: a peek opens a picture graded beyond its entry');
    // Same grade as the entry, placed later: a peek still does not open it.
    const later = Object.assign({}, plant, { spoiler: m.spoiler || 0, chapter: 4 });
    if (vis.image(later, { peek: true }).open) fail('image fixture [chapter 3, peek]: a peek opens a picture at its entry\'s grade but placed later (Chapter 4)');
    vis.peek(scope);
    try {
      html = render();
      if (html.indexOf(plant.file) >= 0) fail('image fixture [chapter 3, peek]: the peeked page draws a picture graded beyond its entry ' + m.key);
    } finally { vis.unpeek(scope); }
    profile.reset(); profile.placeAt({ stage: 'finished' });
    if (render().indexOf(plant.file) < 0) fail('image fixture (beyond) [finished]: the plant is not drawn once finished, so the test cannot bite');
  } finally {
    m.images.shift();
    IMAGE_BY_FILE.delete(plant.file);
    profile.reset();
  }
}

// Is this picture held at the current position? Decided here by its own
// arithmetic from the row and the position, not by asking vis.image, so a
// fault in vis.image shows as a disagreement (spoiler engineer's review).
function imageHeld(im) {
  const e = store.entity(im.entity);
  if (!e || !vis.entity(e).open) return true;
  const st = profile.get();
  const finished = st.stage === 'finished';
  const g = im.spoiler || 0, eg = e.spoiler || 0, ch = im.chapter || null;
  const own = vis.ownChapter();
  const lim = g === 1 && ch && ch <= own ? 0 : g;
  const now = st.stage === 'before' ? 1 : finished ? 6 : st.chapter;
  const horizon = finished || st.horizon === 'all' ? 99 : st.stage === 'before' ? 1 : st.horizon === 'chapter' ? now : now + 1;
  const fails = lim > st.ceiling || (g > 0 && !!ch && ch > horizon);
  const beyond = g > eg || (!!ch && (!e.chapter || ch > e.chapter));
  // The entry is open although its own grade is over the limit: it is open
  // because the reader has passed it.
  // (the entry is open here; it is open because it was passed when its own
  // grade is over the limit or it lies past the horizon)
  const passed = finished || vis.entityLimitGrade(e) > st.ceiling || ((e.spoiler || 0) > 0 && !!e.chapter && e.chapter > horizon);
  if (!finished && fails && (beyond || !passed)) return true;
  const alt = String(im.alt || ''), credit = String(im.credit || '');
  return vis.redact(alt) !== alt || vis.redact(credit) !== credit;
}

// The fixtures' plants are held where the real pictures (all grade 0 today)
// are not: check the oracle and vis.image agree on them too.
function imageAgree(im, tag) {
  const held = imageHeld(im);
  if (held !== !vis.image(im).open) fail('image rule ' + tag + ': smoke holds ' + im.key + (held ? ' but vis.image opens it' : ' open but vis.image holds it'));
  return held;
}

// The sites that refuse automated reads (D-050): one home, tools/status_clauses.py.
const REFUSING = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'tools', 'status_clauses.py'), 'utf8');
  const m = /^REFUSING\s*=\s*\(([\s\S]*?)\)/m.exec(src);
  if (!m) { fail('smoke: tools/status_clauses.py has no REFUSING tuple'); return []; }
  return (m[1].match(/"([^"]+)"|'([^']+)'/g) || []).map((x) => x.slice(1, -1).toLowerCase());
})();
// D-090: a refusing site the owner ruled on by name, for pictures only.
const PICTURE_RULED = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'tools', 'status_clauses.py'), 'utf8');
  const m = /^PICTURE_RULINGS\s*=\s*\{([\s\S]*?)\}/m.exec(src);
  if (!m) { fail('smoke: tools/status_clauses.py has no PICTURE_RULINGS'); return []; }
  return (m[1].match(/"([^"]+)"\s*:/g) || []).map((x) => x.replace(/"\s*:$/, '').slice(1).toLowerCase());
})();
function creditLinks(html) {
  const out = [], re = /<figcaption class="efig-cap"[^>]*>([\s\S]*?)<\/figcaption>/g;
  let m;
  while ((m = re.exec(String(html)))) {
    const hr = /href="([^"]+)"/g; let h;
    while ((h = hr.exec(m[1]))) out.push(h[1].replace(/&amp;/g, '&'));
  }
  return out;
}
function refusingHost(url) {
  const mm = /^https?:\/\/(?:www\.)?([^/]+)/i.exec(url || '');
  const d = mm ? mm[1].toLowerCase() : '';
  return REFUSING.find((h) => d === h || d.endsWith('.' + h)) || null;
}

/* ---------- run ---------- */

let calls = 0;
let frontRenders = 0;
// Every day the front page's rotation can reach for the reader now set: as
// many days as its longest pool (features, the editor's notes, a kind's
// faces), from a fixed first day, so the run is the same on any date.
// The days the front page is rendered on in full, hunts and all, at every
// position: a fortnight from 1 January, so both halves of the feature's
// alternation and several turns of "Did you know" are drawn. Every other
// day the rotation can reach is checked through frontChoice below.
function frontDays() {
  const out = [];
  for (let i = 0; i < 14; i++) out.push(dayFrom(i));
  return out;
}
function dayFrom(i) { return new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10); }
let imagesSeen = 0;
let heldAlts = [];
const IMAGE_BY_FILE = new Map((store.images ? store.images() : []).map((im) => [im.file, im]));
// Alt texts are matched as the hunt reads a page: decoded, lower case.
let IMAGE_ALTS = null;
function imageAlts() { return (store.images ? store.images() : []).map((im) => ({ file: im.file, text: huntDecode(im.alt) })); }
function imageAddresses(html) {
  const out = [], re = /assets\/img\/[a-z0-9.-]+\.webp/g;
  let m;
  while ((m = re.exec(String(html)))) out.push(m[0]);
  return out;
}
const leaks = new Map();      // "kind|state|name" -> [where]
const wording = new Map();    // "kind|state" -> [example]
trackMap('leaks', leaks, 2);
trackMap('wording', wording, 3, true);

// Every string the components print passes through vis.redact (ui.esc calls
// it). Watch what it rewrites while a position is hunted.
let watching = false;
const realRedact = vis.redact;
vis.redact = function (text) {
  const out = realRedact(text);
  if (watching && out !== text && vis.redactInfo) {
    huntRedacted(vis.redactInfo(text)).forEach((f) => {
      const k = f.kind + '|' + currentState;
      if (!wording.has(k)) wording.set(k, []);
      const list = wording.get(k);
      if (list.length < 3 && list.indexOf(f.at) < 0) list.push(f.at);
    });
  }
  return out;
};
let currentState = '';
// What the report counts over the whole run, read at each segment's edges.
COUNTERS = () => {
  const c = { calls, frontRenders, imagesSeen, kept: KEPT ? KEPT.tested : 0, street: STREET.tested, ahead: AHEAD ? AHEAD.shownWithin : 0,
    clipHeld: CLIP ? CLIP.drawnHeld : 0, clipOpen: CLIP ? CLIP.drawnOpen : 0, fixHeld: FIX ? FIX.seenHeld : 0, fixAction: FIX ? FIX.seenAction : 0, phrases: PHRASES, pfPairs: PREFILTER_SEEN.pairs, pfSkipped: PREFILTER_SEEN.skipped, pfNoKey: PREFILTER_SEEN.nokey };
  OTHER_SEEN.forEach((v, k) => { c['other:' + k] = v; });
  return c;
};

IMAGE_ALTS = imageAlts();
for (const st of STATES) {
  // A shard sets up every position it runs a unit of; the setup's own checks
  // count only where the position's setup unit runs.
  const head = unitSelected('pos:' + st.name);
  if (!head && !routes.some((r) => routeRuns(r) && unitSelected(routeUnit(st, r)))) continue;
  segBegin('pos:' + st.name); SEG[SEG.length - 1].ran = head;
  try { st.setup(); } catch (err) { fail('could not set up state "' + st.name + '": ' + err.message); continue; }
  const hunt = st.name !== 'finished' ? huntSetup(VCA) : null;
  const ahead = hunt ? aheadActions(VCA) : [];
  if (hunt) streetCheck(VCA, st.name);
  if (hunt) keptCheck(VCA, st.name);
  if (hunt) standInsAhead(VCA, profile).forEach((x) => fail('stand-in from ahead [' + st.name + ']: ' + x.key + ' (Chapter ' + x.chapter + ') stands in as ' + JSON.stringify(x.label)));
  watching = false;
  const pageCtx = hunt ? pageContext(st) : null;
  const heldNow = new Set();
  (store.images ? store.images() : []).forEach((im) => {
    const held = imageHeld(im);
    if (held) heldNow.add(im.file);
    if (held !== !vis.image(im).open) fail('image rule [' + st.name + ']: smoke holds ' + im.file + ' (' + im.entity + ', grade ' + im.spoiler + ', chapter ' + im.chapter + ') ' + (held ? 'but vis.image opens it' : 'open but vis.image holds it'));
  });
  heldAlts = (store.images ? store.images() : []).filter((im) => heldNow.has(im.file)).map((im) => ({ file: im.file, held: true, text: huntDecode(im.alt) }));
  currentState = st.name;
  watching = !!hunt;
  // The front page chooses by the day (D-091): it is rendered here for every
  // day its rotation can reach at this position, not only today, and each
  // day passes every check below.
  const days = route0 => route0.pattern === '/' && VCA.views && VCA.views.frontPage ? frontDays() : [null];
  for (const route of routes) {
    if (route.pattern === '/lab' && !VCA.ui) continue;
    if (!unitSelected(routeUnit(st, route))) continue;
    segBegin(routeUnit(st, route)); SEG[SEG.length - 1].ran = true;
    for (const params of paramSets(route)) {
      for (const query of querySets(route)) for (const day of days(route)) {
        calls++;
        if (day) frontRenders++;
        const where = route.pattern + ' ' + JSON.stringify(params) + (Object.keys(query).length ? ' ?' + JSON.stringify(query) : '') + (day ? ' on ' + day : '') + ' [' + st.name + ']';
        let out;
        try {
          out = day ? VCA.views.frontPage(day) : route.handler(Object.assign({}, params), Object.assign({}, query));
        } catch (err) {
          fail('threw: ' + where + ' — ' + (err && err.stack ? err.stack.split('\n').slice(0, 2).join(' | ') : err));
          continue;
        }
        if (typeof out === 'string') out = { title: '', html: out };
        if (!out || typeof out.html !== 'string' || !out.html.trim()) { fail('returned no html: ' + where); continue; }
        if (route.pattern === '/search') searchCountCheck(out.html, where);
        if (/\bundefined\b|\[object Object\]|\bNaN\b/.test(out.html.replace(/<[^>]*>/g, ' '))) {
          const m = /.{0,40}(\bundefined\b|\[object Object\]|\bNaN\b).{0,40}/.exec(out.html.replace(/<[^>]*>/g, ' '));
          fail('prints "' + m[1] + '": ' + where + ' — …' + m[0].trim() + '…');
        }
        if (/<script/i.test(out.html)) fail('emits a script tag: ' + where);
        // A held picture's alt text is printed nowhere, and search prints no
        // picture's alt text at all (D-078: alt is not indexed or shown there).
        {
          const lc = huntDecode(out.html);
          (/^\/search/.test(route.pattern) ? IMAGE_ALTS : heldAlts).forEach((a) => {
            if (lc.indexOf(a.text) >= 0) fail('image text [' + st.name + ']: the alt text of ' + a.file + (a.held ? ' (held)' : '') + ' is printed at ' + where);
          });
        }
        // A picture's address is printed only when vis.image opens it (D-078).
        imageAddresses(out.html).forEach((file) => {
          imagesSeen++;
          const im = IMAGE_BY_FILE.get(file);
          if (!im) fail('image: a page prints ' + file + ', which no row of data/images.json names: ' + where);
          else if (heldNow.has(file)) fail('image leak [' + st.name + ']: ' + file + ' (' + im.entity + ', grade ' + im.spoiler + ') is in the page at ' + where);
        });
        creditLinks(out.html).forEach((u) => { const h = refusingHost(u); if (h && PICTURE_RULED.indexOf(h) < 0) fail('image credit [' + st.name + ']: a credit links ' + h + ', a site that refuses automated reads (D-050), at ' + where); });
        if (/\son[a-z]+\s*=/i.test(out.html.replace(/>[^<]*</g, '><'))) fail('emits an inline event handler: ' + where);
        if (ahead.length) {
          const lc = huntDecode(out.html);
          ahead.forEach((a) => { if (lc.indexOf(a.text) >= 0) fail('an action from Chapter ' + a.chapter + ', past the horizon, is shown [' + st.name + ']: ' + a.key + ' at ' + where); });
        }
        if (AHEAD && hunt && vis.horizonLimit && vis.horizonLimit() >= 5 && /^\/changes/.test(route.pattern) && huntDecode(out.html).indexOf(AHEAD.action) >= 0) AHEAD.shownWithin++;
        if (CLIP && hunt && /^\/(browse|ref|controls)/.test(route.pattern)) {
          const lc = huntDecode(out.html);
          if (lc.indexOf(CLIP.head) >= 0 && lc.indexOf(CLIP.text) < 0) {
            // The clipped title was drawn. Held: the guard must have dropped the
            // held word; the hunt below checks the page for it too.
            if (vis.heldNames().some((h) => h.key === 'character:smoke-quillfeather')) {
              CLIP.drawnHeld++;
              // What is drawn must be the note's own words, cut short: never a
              // stand-in for the front of an open name, never the held word bare.
              const at = lc.indexOf(CLIP.head), end = lc.indexOf('…', at);
              const drawn = end > at ? lc.slice(at, end) : '';
              if (!drawn || CLIP.text.indexOf(drawn) !== 0) fail('clip fixture [' + st.name + ']: a clipped title is not the words of the note cut short (' + JSON.stringify(drawn.slice(-40)) + ') at ' + where);
              else if (/Quillfeather$/.test(drawn)) fail('clip fixture [' + st.name + ']: a clipped title ends on a held name at ' + where);
            } else CLIP.drawnOpen++;
          }
        }
        if (FIX && hunt) {
          const fc = store.claim(FIX.key);
          const v = fc ? vis.claim(fc) : { open: true };
          if (!v.open) {
            FIX.seenHeld++;
            const own = Object.values(params).some((p) => p === FIX.key);
            const lc = huntDecode(out.html);
            if (!own && lc.indexOf(FIX.key) >= 0) fail('fixture [' + st.name + ']: a held note\'s key is printed at ' + where);
            if (lc.indexOf(FIX.text) >= 0) fail('fixture [' + st.name + ']: a held note\'s text is printed at ' + where);
            if (lc.indexOf(FIX.remark) >= 0) fail('fixture [' + st.name + ']: a run\'s remark on a held note is printed at ' + where);
            if (v.action && lc.indexOf(FIX.action) >= 0 && /^\/changes/.test(route.pattern)) FIX.seenAction++;
          }
        }
        pageChecks(pageCtx, pageWithTitle(out), st.name, where.replace(/ \[[^\]]*\]$/, ''));
        // A search title repeats what the reader typed; the hunt allows that too.
        if (!query.q) titleCheck(out, st.name, where.replace(/ \[[^\]]*\]$/, ''));
        if (hunt) {
          huntPage(hunt, out.html, out.title, [query.q, query.find], Object.values(params)).forEach((f) => {
            const id = f.kind + '|' + st.name + '|' + f.name + ' (' + f.key + ')';
            if (!leaks.has(id)) leaks.set(id, []);
            const list = leaks.get(id);
            if (list.length < 2) list.push(route.pattern + ' ' + JSON.stringify(params) + (f.kind !== 'text' ? ' → ' + f.at : ''));
          });
        }
      }
    }
  }
}

watching = false;
segBegin('tail:pages');

/* ---------- the cases ---------- */
bindCases(caseList());
imageFixture();
imageBeyondFixture();
relationFixture();
orderFixture();
openCountRules();
interfaceRules();
listViewRules();
typedEcho();
addressNames();
pageToolRules();
editionRules();
frontBriefRules();
controlLabelRules();
pageTrailRules();
connectedOrderRules();
findReadsKindRules();
longRunRules();
sectionJumpRules();
halfTitleFixture();
priceCellFixture();
groupHeadsFixture();
heldSourceKeyFixture();
guardBoundsFixture();
nameInNameFixture();
notes.push(late('pictures: ' + IMAGE_BY_FILE.size + ' in the export, {imagesSeen} address(es) read on rendered pages'));
expectAbsent();
chapterGrammar();
proseFixtures();
grammarFixtures();
/* ---------- a period after an abbreviation (round twenty-four) ----------
 *
 * "ft.", "Mr.", "No." and the like do not end a sentence: a held name after
 * one is stood in mid-sentence, in small letters, and the words around it
 * stay one sentence. Notes made here, never added.
 */
function abbrevFixture() {
  const vis = VCA.vis;
  profile.reset(); profile.set({ ceiling: 0 });
  const h = vis.heldNames().filter((x) => x.type === 'character' && /^[A-Z][a-z]{3,}$/.test(x.name) && !x.alias).sort((a, b) => (a.key < b.key ? -1 : 1))[0];
  if (!h) { fail('abbreviation fixture: no held one-word character at ceiling 0'); return; }
  let n = 0;
  ['Mr.', 'Dr.', 'ft.', 'feat.', 'vs.'].forEach((ab) => {
    const t = 'A track by Kaidi ' + ab + ' ' + h.name + ' plays here.', r = vis.redact(t);
    n++;
    if (r.indexOf(h.name) >= 0) fail('abbreviation fixture: the held name prints after "' + ab + '"');
    else if (!/^ [a-z]/.test(r.slice(r.indexOf(ab) + ab.length, r.indexOf(ab) + ab.length + 2))) fail('abbreviation fixture: after "' + ab + '" the stand-in reads as if a sentence began');
  });
  const end = vis.redact('It ends here. ' + h.name + ' is next.');
  n++;
  if (!/here\. [A-Z]/.test(end)) fail('abbreviation fixture: a real sentence end no longer capitalises the stand-in after it');
  notes.push('abbreviation fixture: ' + n + ' check(s): a held name after "Mr.", "Dr.", "ft.", "feat." and "vs." is stood in mid-sentence; a real sentence end still opens one');
}

/* ---------- links whose own note is held (round twenty-five) ----------
 *
 * A link ("located in", "sold at") carries the note that makes it. When
 * that note is held and both ends are open, neither end's page may draw the
 * other through the link. Decided here without asking the link rule: the
 * link is held when vis.claim holds its note; the page is checked by
 * rendering it with the link and without, and the far end's address must
 * not appear more often with it. At every smoke position. A planted link
 * with a held note between two open entries shows the test bites: absent
 * while the note is held, drawn once it is open.
 */
function relationFixture() {
  const vis = VCA.vis, R = routes.find((r) => r.pattern === '/e/:type/:slug');
  const page = (e) => { const o = R.handler({ type: e.type, slug: e.slug }, {}); return String((o && o.html) || ''); };
  const href = (e) => '#/e/' + e.type + '/' + e.slug + '"';
  const count = (h, e) => h.split(href(e)).length - 1;
  const without = (a, r, fn) => {
    const b = store.entity(r.to), i = a.out.indexOf(r), j = b.in.findIndex((x) => x.from === a.key && x.relation === r.relation && x.claim === r.claim);
    a.out.splice(i, 1); const back = j >= 0 ? b.in.splice(j, 1)[0] : null;
    try { return fn(); } finally { a.out.splice(i, 0, r); if (back) b.in.splice(j, 0, back); }
  };
  let checked = 0;
  STATES.forEach((st) => {
    st.setup();
    store.entities().forEach((a) => (a.out || []).slice().forEach((r) => {
      if (!r.claim) return;
      const b = store.entity(r.to), c = store.claim(r.claim);
      if (!b || !c || !vis.entity(a).open || !vis.entity(b).open || vis.claim(c).open) return;
      checked++;
      const pa = page(a), pb = page(b);
      const [pa2, pb2] = without(a, r, () => [page(a), page(b)]);
      if (count(pa, b) > count(pa2, b)) fail('link held by its note [' + st.name + ']: ' + a.key + "'s page draws " + b.key + ' through ' + r.relation + ' (' + c.key + ')');
      if (count(pb, a) > count(pb2, a)) fail('link held by its note [' + st.name + ']: ' + b.key + "'s page draws " + a.key + ' through ' + r.relation + ' (' + c.key + ')');
    }));
  });
  // The plant: two open entries, not linked, and a note to hang between them.
  profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 });
  const a = store.entities('weapon').find((x) => vis.entity(x).open && !x.isStub && !(x.out || []).some((r) => r.relation === 'located-in'));
  const b = store.entities('region').find((x) => vis.entity(x).open && !x.isStub && !(a && page(a).indexOf(href(x)) >= 0));
  const heldNote = store.claims().find((c) => !vis.claim(c).open && (c.spoiler || 0) >= 2);
  if (!a || !b || !heldNote) { fail('relation fixture: no open weapon, open region or held note to plant with'); return; }
  const r = { relation: 'located-in', label: 'is located in', to: b.key, claim: heldNote.key, note: null };
  const ri = { relation: 'located-in', label: 'contains', from: a.key, claim: heldNote.key, note: null };
  a.out.push(r); b.in.push(ri);
  try {
    if (page(a).indexOf(href(b)) >= 0) fail('relation fixture [not started c0]: ' + a.key + "'s page draws the planted region through a link whose note is held");
    if (page(b).indexOf(href(a)) >= 0) fail('relation fixture [not started c0]: ' + b.key + "'s page draws the planted weapon through a link whose note is held");
    if (typeof vis.relation !== 'function') fail('relation fixture: there is no vis.relation');
    else if (vis.relation(r, a).open) fail('relation fixture: vis.relation opens a link whose note is held');
    profile.reset(); profile.placeAt({ stage: 'finished' });
    if (page(a).indexOf(href(b)) < 0) fail('relation fixture [finished]: the planted link is not drawn once its note is open, so the test cannot bite');
  } finally { a.out.splice(a.out.indexOf(r), 1); b.in.splice(b.in.indexOf(ri), 1); profile.reset(); }
  // A cutoff link ("missable before") is read at load by store.cutoffOf, out
  // of the rule's reach; none carries a note. One that gains a note must be
  // routed through vis.edges first, or a held note's mission would print.
  store.entities().forEach((x) => (x.out || []).forEach((r) => {
    if (r.relation === 'cutoff-before' && r.claim) fail('relation fixture: ' + x.key + ' cutoff-before ' + r.to + ' carries a note (' + r.claim + '), and store.cutoffOf draws it with no visibility test');
  }));
  // A district table's heading counts only the rows it shows.
  profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 });
  // The heading is found by its tag: the "On this page" row prints the same
  // words first, and from there the next </h2> belongs to another section
  // (which is how this check came to compare nothing for a while).
  let districts = 0, counted = 0;
  store.entities('collectible-set').forEach((x) => {
    if (!vis.entity(x).open) return;
    const h = page(x), m = /<h2 class="shead-title"[^>]*>By district[\s\S]*?<\/h2>/.exec(h);
    if (h.indexOf('By district') >= 0) districts++;
    if (!m) return;
    const n = /(\d+)\s*<\/span>\s*<\/h2>|class="count"[^>]*>(\d+)/.exec(m[0]);
    const tbl = h.slice(m.index).split('</table>')[0];
    const rows = (tbl.match(/<tr/g) || []).length - 1;
    const said = n ? Number(n[1] || n[2]) : null;
    if (said !== null) counted++;
    if (said !== null && rows >= 0 && said !== rows) fail('relation fixture [not started c0]: ' + x.key + ' "By district" says ' + said + ' and lists ' + rows);
  });
  if (districts && !counted) fail('relation fixture [not started c0]: ' + districts + ' page(s) print "By district" and the check read a count on none of them, so it tested nothing');
  notes.push('relation fixture: ' + counted + ' "By district" heading(s) count the rows their table shows');
  profile.reset();
  notes.push('relation fixture: ' + checked + ' link(s) held by their note between open ends, at ' + STATES.length + ' positions: neither end draws the other through them; a planted one is absent while its note is held and drawn once finished');
}

/* ---------- a list's find reads the kind a card prints (L9) ----------
 *
 * A card says "Location · Point of interest". The field behind it holds a
 * code ("poi"), and the find read the code: the words on 92 cards found
 * none of them. For every list of a kind with a find box, each word a card
 * prints as its kind is typed into the find, and every card that printed it
 * must still be there. The chapter mark ("Ch 2", "Later") is not a kind:
 * the chapter chips filter by it.
 */
function findReadsKindRules() {
  const vis = VCA.vis, B = routes.find((r) => r.pattern === '/browse/:type');
  if (!B) { fail('find reads kind: no /browse/:type route'); return; }
  const list = (type, find) => { const q = { n: '5000' }; if (find) q.find = find; const o = B.handler({ type: type }, q); return String((o && o.html) || ''); };
  // Each open card of a list: its entry and the words of its kind line.
  const cards = (h) => {
    const out = [], re = /<a class="ecard[^"]*" href="#\/e\/([^"\/]+)\/([^"]+)"[^>]*>[\s\S]*?<span class="ecard-kick">([^<]*)<\/span>/g;
    let m;
    while ((m = re.exec(h))) out.push({ key: m[1] + ':' + m[2], kinds: m[3].replace(/&amp;/g, '&').replace(/&#39;/g, "'").split(' · ').slice(1).map((x) => x.trim()).filter((x) => x && !/^Ch \d+$/.test(x) && x !== 'Later') });
    return out;
  };
  const types = Array.from(new Set(store.entities().map((e) => e.type)));
  let lists = 0, words = 0, held = 0;
  walkStates().forEach((st) => {
    st.setup();
    types.forEach((type) => {
      const base = list(type);
      if (base.indexOf('name="find"') < 0) return;
      const all = cards(base), by = {};
      all.forEach((c) => c.kinds.forEach((k) => { (by[k] = by[k] || []).push(c.key); }));
      if (!Object.keys(by).length) return;
      lists++;
      Object.keys(by).forEach((k) => {
        words++;
        const got = cards(list(type, k)).map((c) => c.key);
        const lost = by[k].filter((key) => got.indexOf(key) < 0);
        if (lost.length) fail('find reads kind [' + st.name + ']: ' + type + ' list ?find=' + k + ' shows ' + (by[k].length - lost.length) + ' of the ' + by[k].length + ' card(s) that print "' + k + '" (first lost: ' + lost[0] + ')');
        // What it reads is what is printed: a find shows no card the bare list did not.
        got.forEach((key) => { if (!all.some((c) => c.key === key)) { held++; fail('find reads kind [' + st.name + ']: ' + type + ' list ?find=' + k + ' shows ' + key + ', which the list without a find does not'); } });
      });
    });
  });
  profile.reset();
  if (!words) fail('find reads kind: no card with a kind was found on any list, so nothing was typed');
  notes.push('find reads kind: ' + words + ' kind word(s) printed on cards typed into the find of ' + lists + ' list render(s) at ' + walkStates().length + ' positions; each shows every card that prints it, and none the bare list does not');
}

/* ---------- an entry's long "Connected" rows are in order of relevance (L1, L14) ----------
 *
 * A row of more than twelve chips under "Connected" is put in the order the
 * lists call relevance; a shorter row, and a row with an order of its own
 * (missions, the pieces of a numbered set), keeps the order it had. The
 * page says how a long row is ordered once, and only when one is. Whether a
 * row is put in order is counted over the chips shown, so a held entry
 * cannot tip a row of twelve over the line. And the order reads only what
 * the reader may open: a held note, a link whose note is held, a link to a
 * held entry and a held entry in the row itself move no chip.
 */
function connectedOrderRules() {
  const vis = VCA.vis, V = VCA.views;
  const R = routes.find((r) => r.pattern === '/e/:type/:slug'), B = routes.find((r) => r.pattern === '/browse/:type');
  if (!R || !B || !V || typeof V.standing !== 'function') { fail('connected order: no entry route, no list route or no VCA.views.standing'); return; }
  const OVER = 12;
  const forget = () => { if (V.standingReset) V.standingReset(); };
  const page = (e) => { forget(); const o = R.handler({ type: e.type, slug: e.slug }, {}); return String((o && o.html) || ''); };
  // The rows of a page's "Connected" section, each with the entries of its
  // chips in the order printed, and how many times the page says the order.
  const read = (h) => {
    const at = h.indexOf('<h2 class="shead-title">Connected</h2>');
    if (at < 0) return { rows: [], said: 0 };
    const sec = h.slice(at, h.indexOf('</section>', at));
    const rows = [], re = /<div class="fact"><dt>([^<]*)<\/dt><dd><span class="cluster hub-chips"( data-order="rel")?>([\s\S]*?)<\/span><\/dd><\/div>/g;
    let m;
    while ((m = re.exec(sec))) {
      const keys = [], ce = /class="echip[^"]*" href="#\/e\/([^"\/]+)\/([^"]+)"/g;
      let c;
      while ((c = ce.exec(m[3]))) keys.push(c[1] + ':' + c[2]);
      rows.push({ label: m[1], ranked: !!m[2], keys: keys });
    }
    return { rows: rows, said: sec.split('data-conn-order').length - 1 };
  };
  const ownOrder = (keys) => { const t = keys.map((k) => k.split(':')[0]); return t.every((x) => x === 'mission') || t.every((x) => x === 'collectible'); };
  // The order worked out here, from the shared score alone.
  const byScore = (keys) => keys.slice().sort((a, b) => {
    const ea = store.entity(a), eb = store.entity(b), x = V.standing(ea), y = V.standing(eb);
    const na = String(ea.name || '').toLowerCase(), nb = String(eb.name || '').toLowerCase();
    return (x.billed || Infinity) - (y.billed || Infinity) || y.score - x.score || (na < nb ? -1 : na > nb ? 1 : 0);
  });
  // The order the list of a kind gives the same entries by relevance.
  const listOrder = {};
  const inList = (type, stName) => {
    const id = stName + '|' + type;
    if (!listOrder[id]) {
      const o = B.handler({ type: type }, { n: '5000', sort: 'rel' }), h = String((o && o.html) || ''), out = [], re = /class="ecard[^"]*" href="#\/e\/([^"\/]+)\/([^"]+)"/g;
      let m;
      while ((m = re.exec(h))) out.push(m[1] + ':' + m[2]);
      listOrder[id] = out;
    }
    return listOrder[id];
  };
  const subsequence = (part, whole) => { let i = 0; whole.forEach((k) => { if (k === part[i]) i++; }); return i === part.length; };
  const hubs = store.entities().filter((e) => !e.isStub && ((e.out || []).length + (e.in || []).length) > OVER);
  // Which links of `e` make the row `keys`: the direction and relation.
  const linksOf = (e, keys) => {
    let found = null;
    ['out', 'in'].forEach((dir) => {
      const by = {};
      vis.edges(e, dir).forEach((r) => { (by[r.relation] = by[r.relation] || []).push(dir === 'out' ? r.to : r.from); });
      Object.keys(by).forEach((rel) => { if (!found && keys.every((k) => by[rel].indexOf(k) >= 0)) found = { dir: dir, rel: rel }; });
    });
    return found;
  };
  let pages = 0, ranked = 0, kept = 0, own = 0, againstList = 0, heldPlants = 0, tipPlants = 0, lifted = 0;
  STATES.forEach((st) => {
    st.setup(); forget();
    const finished = profile.get().stage === 'finished';
    let plantedHere = 0, tippedHere = 0;
    hubs.forEach((e) => {
      if (!vis.entity(e).open) return;
      const got = read(page(e));
      if (!got.rows.length) return;
      pages++;
      const anyRanked = got.rows.some((r) => r.ranked);
      if (anyRanked && got.said !== 1) fail('connected order [' + st.name + ']: ' + e.key + ' has a row in order of relevance and says so ' + got.said + ' time(s); it is said once, above the rows (L1)');
      if (!anyRanked && got.said) fail('connected order [' + st.name + ']: ' + e.key + ' says its rows are by relevance and none is');
      const edgeKeys = { out: vis.edges(e, 'out').map((r) => r.to), 'in': vis.edges(e, 'in').map((r) => r.from) };
      got.rows.forEach((row) => {
        const long = row.keys.length > OVER, has = ownOrder(row.keys);
        if (long && !has) {
          ranked++;
          if (!row.ranked) { fail('connected order [' + st.name + ']: ' + e.key + ' "' + row.label + '" has ' + row.keys.length + ' chips and is not put in order of relevance'); return; }
          const want = byScore(row.keys);
          const at = want.findIndex((k, i) => k !== row.keys[i]);
          if (at >= 0) fail('connected order [' + st.name + ']: ' + e.key + ' "' + row.label + '" chip ' + (at + 1) + ' is ' + row.keys[at] + '; by the shared score it is ' + want[at]);
          // One meaning of the word: entries of one kind stand as they do
          // in that kind's own list by relevance.
          const types = Array.from(new Set(row.keys.map((k) => k.split(':')[0])));
          if (types.length === 1) {
            const list = inList(types[0], st.name), both = row.keys.filter((k) => list.indexOf(k) >= 0);
            if (both.length > 1) {
              againstList++;
              if (!subsequence(both, list)) fail('connected order [' + st.name + ']: ' + e.key + ' "' + row.label + '" orders its ' + types[0] + ' chips otherwise than the ' + types[0] + ' list does by relevance (L14)');
            }
          }
        } else {
          if (long) own++; else kept++;
          if (row.ranked) fail('connected order [' + st.name + ']: ' + e.key + ' "' + row.label + '" (' + row.keys.length + ' chip(s)' + (has ? ', an order of its own' : '') + ') is marked as put in order of relevance');
          else if (!subsequence(row.keys, edgeKeys.out) && !subsequence(row.keys, edgeKeys['in'])) fail('connected order [' + st.name + ']: ' + e.key + ' "' + row.label + '" is not in the order its links are recorded in, and is not marked as ordered');
        }
      });
      if (finished) return;
      // What is held moves nothing. Hung on the last chip of a row in order.
      const row = got.rows.find((r) => r.ranked && !store.entity(r.keys[r.keys.length - 1]).isStub);
      const heldNotes = store.claims().filter((c) => !vis.claim(c).open && !vis.claim(c).action && (c.spoiler || 0) >= 2).slice(0, 12).map((c) => c.key);
      const heldEnt = store.entities().find((x) => !x.isStub && !vis.entity(x).open);
      const openFar = store.entities('region').find((x) => !x.isStub && vis.entity(x).open && x.key !== e.key);
      if (row && plantedHere < 3 && heldNotes.length && heldEnt && openFar) {
        const last = store.entity(row.keys[row.keys.length - 1]);
        const openNote = (last.claims || []).find((k) => { const c = store.claim(k); return c && vis.claim(c).open; }) || null;
        const where = linksOf(e, row.keys);
        const before = row.keys.join(' ');
        const undo = [];
        // held notes
        const added = heldNotes.filter((k) => last.claims.indexOf(k) < 0);
        added.forEach((k) => last.claims.push(k));
        undo.push(() => added.forEach((k) => last.claims.splice(last.claims.indexOf(k), 1)));
        // a link to an open entry whose note is held
        const r1 = { relation: 'member-of', label: 'is a member of', to: openFar.key, claim: heldNotes[0], note: null };
        last.out.push(r1); undo.push(() => last.out.splice(last.out.indexOf(r1), 1));
        // a link to a held entry whose note is open (or that has no note)
        const r2 = { relation: 'member-of', label: 'is a member of', to: heldEnt.key, claim: openNote, note: null };
        last.out.push(r2); undo.push(() => last.out.splice(last.out.indexOf(r2), 1));
        // a held entry in the row itself
        if (where) {
          const r3 = where.dir === 'in' ? { relation: where.rel, label: '', from: heldEnt.key, claim: null, note: null } : { relation: where.rel, label: '', to: heldEnt.key, claim: null, note: null };
          e[where.dir].unshift(r3); undo.push(() => e[where.dir].splice(e[where.dir].indexOf(r3), 1));
        }
        let after;
        try { const g = read(page(e)).rows.find((r) => r.label === row.label); after = g ? g.keys.join(' ') : '(no row)'; } finally { undo.reverse().forEach((f) => f()); forget(); }
        plantedHere++; heldPlants++;
        if (after !== before) fail('connected order [' + st.name + ']: ' + added.length + ' held note(s), a link whose note is held, a link to a held entry and a held entry in the row moved a chip in ' + e.key + ' "' + row.label + '": the order must read only what the reader may open');
      }
      // A held entry does not tip a short row over the line.
      const short = got.rows.find((r) => !r.ranked && r.keys.length >= 2 && r.keys.length <= OVER && !ownOrder(r.keys));
      if (short && !anyRanked && tippedHere < 3 && heldEnt) {
        const where = linksOf(e, short.keys);
        if (where) {
          const extra = [];
          for (let i = 0; i <= OVER; i++) extra.push(where.dir === 'in' ? { relation: where.rel, label: '', from: heldEnt.key, claim: null, note: null, plant: i } : { relation: where.rel, label: '', to: heldEnt.key, claim: null, note: null, plant: i });
          // The same held entry many times would be one chip; the count that
          // matters is of chips shown, so one is as good as thirteen. Both
          // are tried: thirteen links, and thirteen different held entries.
          const many = store.entities().filter((x) => !x.isStub && !vis.entity(x).open).slice(0, OVER + 1);
          many.forEach((x, i) => { if (where.dir === 'in') extra[i].from = x.key; else extra[i].to = x.key; });
          extra.forEach((r) => e[where.dir].push(r));
          let g;
          try { g = read(page(e)); } finally { extra.forEach((r) => e[where.dir].splice(e[where.dir].indexOf(r), 1)); forget(); }
          tippedHere++; tipPlants++;
          const now = g.rows.find((r) => r.label === short.label);
          if (g.said || (now && now.ranked)) fail('connected order [' + st.name + ']: ' + (OVER + 1) + ' held entries added to ' + e.key + ' "' + short.label + '" (' + short.keys.length + ' shown) made the page say a row is in order: whether a row is ordered would count what is held');
          if (!now || now.keys.join(' ') !== short.keys.join(' ')) fail('connected order [' + st.name + ']: held entries added to ' + e.key + ' "' + short.label + '" changed the chips shown or their order');
        }
      }
    });
  });
  // The plant bites: with everything open, the same notes lift the last chip.
  profile.reset(); profile.placeAt({ stage: 'finished' }); forget();
  hubs.some((e) => {
    const row = read(page(e)).rows.find((r) => r.ranked && !store.entity(r.keys[r.keys.length - 1]).isStub);
    if (!row) return false;
    const last = store.entity(row.keys[row.keys.length - 1]);
    const extra = store.claims().filter((c) => (c.spoiler || 0) >= 2 && last.claims.indexOf(c.key) < 0).slice(0, 12).map((c) => c.key);
    extra.forEach((k) => last.claims.push(k));
    let now;
    try { const g = read(page(e)).rows.find((r) => r.label === row.label); now = g ? g.keys.indexOf(last.key) : -1; } finally { extra.forEach((k) => last.claims.splice(last.claims.indexOf(k), 1)); forget(); }
    if (now >= 0 && now < row.keys.length - 1) lifted++;
    else fail('connected order [finished]: ' + extra.length + ' open notes did not lift the last chip of ' + e.key + ' "' + row.label + '" (' + (row.keys.length - 1) + ' to ' + now + '), so the test cannot bite');
    return true;
  });
  profile.reset(); forget();
  if (!ranked) fail('connected order: no row of more than ' + OVER + ' chips was found on any page, so nothing was compared');
  if (!heldPlants) fail('connected order: nothing held could be planted at any position, so the order was not proved against what is held');
  if (!tipPlants) fail('connected order: no short row could be given held entries, so the count of chips was not proved to be of those shown');
  if (!lifted) fail('connected order: no plant with everything open, so the held plants were not shown to bite');
  notes.push('connected order: ' + pages + ' page(s) with rows read at ' + STATES.length + ' positions; ' + ranked + ' row(s) of more than ' + OVER + ' in order of the shared score (' + againstList +
    ' also read against their kind\'s list by relevance), ' + own + ' long row(s) with an order of their own and ' + kept + ' short row(s) left as recorded; ' + heldPlants +
    ' plant(s) of held notes, held links and a held entry moved nothing; ' + tipPlants + ' plant(s) of ' + (OVER + 1) + ' held entries tipped no short row; ' + lifted + ' open plant lifted its chip');
}

/* ---------- the order of a list says nothing about what is held ----------
 *
 * "Sort by" on a type list (views-ref.js). An order that counted everything
 * would put a minor early character near the top for what they do later,
 * and a reader would learn that from the order alone. So an order may read
 * only what the reader may open. Tested without asking the order how it
 * counts: at every position, held notes, a link whose note is held and a
 * held mission given are hung on the open entry that stands last among
 * those with a note open, and the list is rendered again in every order it
 * offers. No card may move. At "finished" the same plant is open, and the
 * entry must rise by relevance and by most notes, which proves the plant
 * bites. Characters carry the mission term; weapons stand for the kinds
 * that have none.
 * Also here, for every kind at three positions: a list of more than fifteen
 * entries offers "Sort by", its default order is the bare address, and its
 * count line names the order it is in.
 */
function orderFixture() {
  const vis = VCA.vis, R = routes.find((r) => r.pattern === '/browse/:type');
  if (!R) { fail('order fixture: no /browse/:type route'); return; }
  const forget = () => { if (VCA.views && VCA.views.standingReset) VCA.views.standingReset(); };
  const list = (type, sort) => {
    const q = { n: '5000' }; if (sort) q.sort = sort;
    const o = R.handler({ type: type }, q);
    return String((o && o.html) || '');
  };
  const cards = (html) => { const out = [], re = /class="ecard[^"]*" href="#\/e\/([^"]+)"/g; let m; while ((m = re.exec(html))) out.push(m[1]); return out; };
  const SORTS = ['', 'rel', 'notes', 'new', 'name', 'chapter'];
  const FACT_KEYS = { location: ['price', 'membership', 'slots'], vehicle: ['sale', 'register', 'seats'], tattoo: ['price'], animal: ['pelt'], media: ['tracks'] };
  const orders = (type) => SORTS.map((k) => cards(list(type, k)).join(' '));
  const openNote = (e) => (e.claims || []).some((k) => { const c = store.claim(k); return c && vis.claim(c).open; });
  // Hang notes, a link and (for a character) a mission on `e`; returns the undo.
  const plant = (e, noteKeys, far, mission) => {
    const added = noteKeys.filter((k) => e.claims.indexOf(k) < 0);
    added.forEach((k) => e.claims.push(k));
    const r = far && noteKeys.length ? { relation: 'member-of', label: 'is a member of', to: far.key, claim: noteKeys[0], note: null } : null;
    if (r) e.out.push(r);
    const was = mission ? mission.sub.giver : null;
    if (mission) mission.sub.giver = e.key;
    forget();
    return () => {
      added.forEach((k) => e.claims.splice(e.claims.indexOf(k), 1));
      if (r) e.out.splice(e.out.indexOf(r), 1);
      if (mission) mission.sub.giver = was;
      forget();
    };
  };
  // Name `other` (an entry of the same kind) in every open note of `e`;
  // returns the undo. A note the rule then holds back is left as it was.
  const share = (e, other) => {
    const done = [];
    (e.claims || []).forEach((k) => {
      const c = store.claim(k);
      if (!c || !vis.claim(c).open || (c.entities || []).indexOf(other.key) >= 0) return;
      c.entities.push(other.key);
      if (vis.claim(c).open) done.push(c); else c.entities.pop();
    });
    forget();
    return { n: done.length, undo: () => { done.forEach((c) => c.entities.splice(c.entities.indexOf(other.key), 1)); forget(); } };
  };
  // Give `e` a place on the publisher's cast page, said by the note `key`;
  // returns the undo.
  const bill = (e, n, key) => {
    const f = { attribute: 'billing', label: 'Place in the publisher\'s cast', value: n, unit: null, claim: key, order: 99 };
    (e.facts = e.facts || []).push(f); forget();
    return () => { e.facts.splice(e.facts.indexOf(f), 1); forget(); };
  };
  // The entries the data itself bills keep their places whatever their
  // scores, so a test that moves a card by its score takes one of the others.
  const isBilled = (e) => (e.facts || []).some((f) => f.attribute === 'billing');
  let planted = 0, skipped = 0, shared = 0, billed = 0;
  ['character', 'weapon'].forEach((type) => {
    STATES.forEach((st) => {
      st.setup(); forget();
      if (profile.get().stage === 'finished') return;
      const shown = cards(list(type, 'rel')).map((k) => store.entity(type + ':' + k.split('/').pop())).filter(Boolean);
      const target = shown.filter((e) => !e.isStub && openNote(e)).pop();
      const held = store.claims().filter((c) => !vis.claim(c).open && !vis.claim(c).action && (c.spoiler || 0) >= 2)
        .sort((a, b) => String(b.firstSeen || '').localeCompare(String(a.firstSeen || ''))).slice(0, 12).map((c) => c.key);
      const far = store.entities('region').find((x) => vis.entity(x).open && !x.isStub);
      const mission = type === 'character' ? store.entities('mission').find((m) => !vis.entity(m).open) : null;
      if (!target || !held.length || !far) { skipped++; return; }
      const before = orders(type);
      const undo = plant(target, held, far, mission);
      let after;
      try { after = orders(type); } finally { undo(); }
      planted++;
      SORTS.forEach((k, i) => {
        if (before[i] !== after[i]) {
          fail('order fixture [' + st.name + ']: ' + held.length + ' held note(s), a held link' + (mission ? ' and a held mission given' : '') +
            ' moved a card in the ' + type + ' list sorted by "' + (k || 'default') + '": an order must read only what the reader may open');
        }
      });
      // A place in the cast said by a note the reader may not open bills
      // nobody: the last card stays last.
      const heldNote = held[0];
      if (target && heldNote) {
        const unbill = bill(target, 1, heldNote);
        let after2;
        try { after2 = orders(type); } finally { unbill(); }
        billed++;
        SORTS.forEach((k, i) => {
          if (before[i] !== after2[i]) fail('order fixture [' + st.name + ']: a billing place whose note is held back moved ' + target.key + ' in the ' + type + ' list sorted by "' + (k || 'default') + '"');
        });
      }
      // A held entry of the same kind, named in the open notes of an entry
      // high in the list: the entry's share of each note must not thin.
      const hidden = store.entities(type).find((x) => !x.isStub && !vis.entity(x).open);
      const high = shown.filter((e) => !e.isStub && openNote(e) && !isBilled(e))[2];
      if (hidden && high) {
        const sh = share(high, hidden);
        let moved;
        try { moved = sh.n ? orders(type) : null; } finally { sh.undo(); }
        if (moved) {
          shared++;
          SORTS.forEach((k, i) => {
            if (before[i] !== moved[i]) fail('order fixture [' + st.name + ']: a held ' + type + ' named in ' + sh.n + ' open note(s) of ' + high.key +
              ' moved a card in the list sorted by "' + (k || 'default') + '": a note is shared among the entries the reader may open, not among all it names');
          });
        }
      }
    });
    // The plant bites: with everything open, the same weight lifts the entry.
    profile.reset(); profile.placeAt({ stage: 'finished' }); forget();
    const all = cards(list(type, 'rel')).map((k) => store.entity(type + ':' + k.split('/').pop())).filter(Boolean);
    const target = all.filter((e) => !e.isStub && openNote(e)).pop();
    const extra = target ? store.claims().filter((c) => (c.spoiler || 0) >= 2 && target.claims.indexOf(c.key) < 0).slice(0, 12).map((c) => c.key) : [];
    const far = store.entities('region').find((x) => !x.isStub);
    const mission = type === 'character' ? store.entities('mission').find((m) => m.sub && m.sub.giver !== (target && target.key)) : null;
    if (!target || extra.length < 2 || !far) { fail('order fixture: nothing to plant on a ' + type + ' at "finished", so the test cannot bite'); profile.reset(); return; }
    const slug = target.type + '/' + target.slug;
    const place = (k) => cards(list(type, k)).indexOf(slug);
    const was = { rel: place('rel'), notes: place('notes') };
    const undo = plant(target, extra, far, mission);
    let now;
    try { now = { rel: place('rel'), notes: place('notes') }; } finally { undo(); }
    if (!(now.rel >= 0 && now.rel < was.rel)) fail('order fixture [finished]: open notes, a link and a mission did not lift ' + target.key + ' by relevance (' + was.rel + ' to ' + now.rel + '), so the test cannot bite');
    if (!(now.notes >= 0 && now.notes < was.notes)) fail('order fixture [finished]: open notes did not lift ' + target.key + ' by most notes (' + was.notes + ' to ' + now.notes + '), so the test cannot bite');
    // Billing bites: with its note open, the last two cards, given the two
    // places ahead of every place in the data (a half and a quarter: the
    // data's start at 1), become the second and the first, whatever their
    // scores; and nothing else moves among the rest.
    const last2 = all.filter((e) => !e.isStub && openNote(e)).slice(-2);
    const ownNote = (e) => (e.claims || []).find((k) => { const c = store.claim(k); return c && vis.claim(c).open; });
    if (last2.length === 2) {
      const rest = cards(list(type, 'rel')).filter((k) => k !== last2[0].type + '/' + last2[0].slug && k !== last2[1].type + '/' + last2[1].slug).join(' ');
      const u1 = bill(last2[0], 0.5, ownNote(last2[0])), u2 = bill(last2[1], 0.25, ownNote(last2[1]));
      let top;
      try { top = cards(list(type, 'rel')); } finally { u2(); u1(); }
      if (top[0] !== last2[1].type + '/' + last2[1].slug || top[1] !== last2[0].type + '/' + last2[0].slug) fail('order fixture [finished]: two ' + type + ' entries billed ahead of every other are not the first two by relevance (' + top.slice(0, 2).join(', ') + ')');
      if (top.slice(2).join(' ') !== rest) fail('order fixture [finished]: billing two ' + type + ' entries moved other cards');
    }
    // The share plant bites: an open entry named in the same notes thins the
    // share and the entry falls.
    const high = all.filter((e) => !e.isStub && openNote(e) && !isBilled(e))[2];
    const other = all[all.length - 1];
    if (high && other && other !== high) {
      const hslug = high.type + '/' + high.slug, at = cards(list(type, 'rel')).indexOf(hslug);
      const sh = share(high, other);
      let then;
      try { then = cards(list(type, 'rel')).indexOf(hslug); } finally { sh.undo(); }
      if (!(sh.n && then > at)) fail('order fixture [finished]: naming an open ' + type + ' in ' + sh.n + ' note(s) of ' + high.key + ' did not lower it by relevance (' + at + ' to ' + then + '), so the share test cannot bite');
    }
    profile.reset(); forget();
  });
  // Every long list offers "Sort by" and says its order.
  let lists = 0;
  [STATES[0], STATES[Math.floor(STATES.length / 2)], STATES[STATES.length - 1]].forEach((st) => {
    st.setup(); forget();
    store.types().forEach((t) => {
      const docs = store.entities(t.code).filter((e) => !e.isStub);
      if (docs.length <= 15) return;
      lists++;
      const html = list(t.code, '');
      if (!/<select[^>]*name="sort"[^>]*data-change="ref-sort"/.test(html)) fail('order fixture [' + st.name + ']: the ' + t.code + ' list (' + docs.length + ' entries) offers no "Sort by"');
      else if (!/<option value="" selected>/.test(html.slice(html.indexOf('name="sort"')).split('</select>')[0])) fail('order fixture [' + st.name + ']: the ' + t.code + " list's default order is not the bare address");
      const m = /role="status" data-order="([^"]+)">([^<]*)</.exec(html);
      if (!m) fail('order fixture [' + st.name + ']: the ' + t.code + ' list does not name its order in its count line');
      else if (!/, (?:by |in |A to Z|most |newest |cheapest |best )/.test(m[2])) fail('order fixture [' + st.name + ']: the ' + t.code + ' list\'s count line does not say its order: "' + m[2] + '"');
      const bad = list(t.code, 'no-such-order');
      if (cards(bad).join(' ') !== cards(html).join(' ')) fail('order fixture [' + st.name + ']: an unknown ?sort= on the ' + t.code + ' list does not fall back to the default order');
    });
  });
  // Addresses from before the select keep their meaning: each old ?sort=
  // still gives the order it named, with everything open.
  profile.reset(); profile.placeAt({ stage: 'finished' }); forget();
  let old = 0;
  [['trophy', 'name'], ['location', 'price'], ['location', 'membership'], ['location', 'slots'], ['vehicle', 'sale'], ['vehicle', 'register']].forEach((p) => {
    const m = /role="status" data-order="([^"]+)"/.exec(list(p[0], p[1]));
    old++;
    if (!m || m[1] !== p[1]) fail('order fixture [finished]: the old address ?sort=' + p[1] + ' on the ' + p[0] + ' list gives the order "' + (m ? m[1] : 'none') + '"');
  });
  // "Your chapter first" is offered to a reader who is playing, and to no other.
  const offers = () => /<option value="chapter"/.test(list('mission', ''));
  if (offers()) fail('order fixture [finished]: "Your chapter first" is offered to a reader who is not playing');
  profile.reset(); forget();
  if (offers()) fail('order fixture [nothing set]: "Your chapter first" is offered to a reader with no place');
  profile.placeAt({ chapter: 1 }); forget();
  if (!offers()) fail('order fixture [chapter 1]: "Your chapter first" is not offered to a reader who is playing');
  profile.reset(); forget();
  // UX-084: a choice in the address stays offered and shown as chosen after
  // a chip press that leaves the list unable to order by it (no entry from
  // the reader's chapter; fewer than two with the fact). The rows' order is
  // not judged here. For the Chapter 3 reader, every chip of every list that
  // offers "Your chapter first", and of the lists with a fact order, the
  // first fact order offered.
  const sortSel = (html) => { const m = /<select[^>]*name="sort"[^>]*>([\s\S]*?)<\/select>/.exec(html); return m ? m[1] : null; };
  const chosenIn = (sel) => { const m = /<option value="([^"]*)" selected>/.exec(sel || ''); return m ? m[1] : null; };
  const ch3 = STATES.filter((s) => /^mid chapter 3/.test(s.name))[0] || STATES.filter((s) => /chapter 3/.test(s.name))[0];
  let presses = 0, fellBack = 0;
  const fellOn = new Set();
  if (!ch3) fail('order fixture: no Chapter 3 reader among the positions, so the kept choice cannot be tested');
  else {
    ch3.setup(); forget();
    store.types().forEach((t) => {
      const plainHtml = String((R.handler({ type: t.code }, {}) || {}).html || '');
      const plainSel = sortSel(plainHtml);
      if (!plainSel) return;
      const wants = [];
      if (/<option value="chapter"/.test(plainSel)) wants.push('chapter');
      const fk = (FACT_KEYS[t.code] || []).filter((k) => new RegExp('<option value="' + k + '"').test(plainSel))[0];
      if (fk) wants.push(fk);
      wants.forEach((want) => {
        const base = String((R.handler({ type: t.code }, { sort: want }) || {}).html || '');
        const chips = [], re = /data-act="facet" data-group="([^"]+)" data-value="([^"]+)"/g;
        let m;
        while ((m = re.exec(base))) chips.push([m[1], m[2].replace(/&amp;/g, '&')]);
        chips.forEach((c) => {
          const q = { sort: want }; q[c[0]] = c[1];
          const h = String((R.handler({ type: t.code }, q) || {}).html || ''), sel = sortSel(h);
          if (!sel) return;
          presses++;
          const order = (/role="status" data-order="([^"]+)"/.exec(h) || [])[1];
          if (order !== want) { fellBack++; fellOn.add(t.code + ':' + want); }
          if (chosenIn(sel) !== want) fail('order fixture [' + ch3.name + ']: ?sort=' + want + '&' + c[0] + '=' + c[1] + ' on the ' + t.code + ' list shows "Sort by" as "' + (chosenIn(sel) || 'nothing') + '", not the choice in the address');
          if ((sel.match(new RegExp('<option value="' + want + '"', 'g')) || []).length !== 1) fail('order fixture [' + ch3.name + ']: ?sort=' + want + '&' + c[0] + '=' + c[1] + ' on the ' + t.code + ' list does not offer the choice in the address once');
        });
      });
    });
    if (!fellBack) fail('order fixture [' + ch3.name + ']: no chip press left a list unable to order by the choice in its address, so the kept choice cannot bite');
    profile.reset(); forget();
  }
  notes.push('order fixture: ' + presses + ' chip press(es) with ?sort= at ' + (ch3 ? ch3.name : 'no position') + '; ' + fellBack + ' left the list unable to order by it, on ' + fellOn.size + ' list(s) and order(s): ' + Array.from(fellOn).join(', '));
  notes.push('order fixture: ' + old + ' old ?sort= address(es) keep their order; "Your chapter first" only for a reader who is playing');
  notes.push('order fixture: held notes, a held link and a held mission planted on the last open entry with a note, ' + planted + ' time(s) over 2 kinds (' + skipped +
    ' position(s) with nothing held to plant), and a held entry of the same kind named in an entry\'s open notes ' + shared + ' time(s), and a billing place with a held note ' + billed + ' time(s); no card moved in any of ' + SORTS.length + ' orders; open, the same plant lifts the entry; ' + lists + ' long list(s) offer "Sort by" and name their order');
}

/* ---------- a figure counts what the reader may open ----------
 *
 * A card's figure (ui.entityCard) and an entry header's status counts
 * (ui.entityHeader) are of the notes this reader may open, never of all
 * notes: "31 notes" over a page that opens none is a promise the page does
 * not keep, and a status count of held notes says more than a veil does.
 * The veil alone counts what is held. Decided here through vis.claim, at
 * three positions (nothing set, the middle one, the last), over every
 * ninth open entry of every kind for cards and every fortieth for headers.
 */
function openCountRules() {
  const vis = VCA.vis, ui = VCA.ui;
  const R = routes.find((r) => r.pattern === '/e/:type/:slug');
  const openOf = (e) => (e.claims || []).map((k) => store.claim(k)).filter((c) => c && vis.claim(c).open).length;
  let cards = 0, heads = 0, less = 0;
  [STATES[0], STATES[Math.floor(STATES.length / 2)], STATES[STATES.length - 1]].forEach((st) => {
    st.setup();
    store.types().forEach((t) => {
      const open = store.entities(t.code).filter((e) => !e.isStub && vis.entity(e).open);
      open.filter((e, i) => i % 9 === 0).forEach((e) => {
        const n = openOf(e);
        const want = !(e.claims || []).length ? '' : n ? n + (n === 1 ? ' note' : ' notes') : 'none open';
        const m = /class="ecard-meta">([^<]*)</.exec(ui.entityCard(e));
        cards++; if (n < (e.claims || []).length) less++;
        if (!m || m[1].replace(/,/g, '') !== want) fail('open counts [' + st.name + ']: the card of ' + e.key + ' says "' + (m ? m[1] : '') + '" and the reader may open ' + n + ' of its notes');
      });
      open.filter((e, i) => i % 40 === 0 && (e.claims || []).length).forEach((e) => {
        const o = R.handler({ type: e.type, slug: e.slug }, {}), page = String((o && o.html) || '');
        const sums = /class="ssums"[^>]*>([\s\S]*?)<\/p>/.exec(page);
        const total = sums ? (sums[1].match(/<b>(\d+)<\/b>/g) || []).reduce((a, b) => a + Number(b.replace(/\D/g, '')), 0) : 0;
        heads++;
        if (total !== openOf(e)) fail('open counts [' + st.name + ']: the header of ' + e.key + ' counts ' + total + ' notes by status and the reader may open ' + openOf(e));
      });
    });
  });
  profile.reset();
  if (!less) fail('open counts: no sampled entry has a held note, so the test cannot bite');
  notes.push('open counts: ' + cards + ' card figure(s) and ' + heads + ' entry header(s) count only the notes the reader may open, at 3 positions; ' + less + ' of the cards have held notes they do not count');
}

/* ---------- interface rules (docs: the interface contract) ----------
 *
 * Rules a reader's task depends on, each from a finding of the interface
 * review. At three positions (nothing set, the middle one, the last):
 *  - no two options of one "Sort by" or "Where" select share a label;
 *  - a note page's heading is quiet, so its sentence leads;
 *  - the front page of a reader with a place prints the place before the
 *    search box and leaves the welcome paragraph out; with nothing set the
 *    paragraph is there;
 *  - an entry page of four or more sections has an "On this page" row with
 *    one button for each;
 *  - the Changes page prints the latest run before the table of runs, and
 *    no more than 25 runs before a control.
 */
function interfaceRules() {
  const vis = VCA.vis;
  const R = (p) => routes.find((r) => r.pattern === p);
  const html = (p, params, q) => { const o = R(p).handler(params || {}, q || {}); return String((o && o.html) || ''); };
  let selects = 0, jumps = 0;
  [STATES[0], STATES[Math.floor(STATES.length / 2)], STATES[STATES.length - 1]].forEach((st) => {
    st.setup();
    const set = profile.isSet();
    store.types().forEach((t) => {
      const open = store.entities(t.code).filter((e) => !e.isStub && vis.entity(e).open);
      open.filter((e, i) => i % 40 === 0 && (e.claims || []).length).forEach((e) => {
        const page = html('/e/:type/:slug', { type: e.type, slug: e.slug });
        const h2 = (page.match(/<h2 class="shead-title"/g) || []).length, row = (page.match(/data-act="ref-jump-n"/g) || []).length;
        if (h2 >= 4) { jumps++; if (row !== h2) fail('interface rules [' + st.name + ']: ' + e.key + ' has ' + h2 + ' sections and an "On this page" row of ' + row); }
        else if (row) fail('interface rules [' + st.name + ']: ' + e.key + ' has an "On this page" row for ' + h2 + ' section(s)');
      });
      const list = html('/browse/:type', { type: t.code });
      (list.match(/<select[\s\S]*?<\/select>/g) || []).forEach((sel) => {
        const labels = (sel.match(/<option[^>]*>([^<]*)</g) || []).map((o) => o.replace(/<option[^>]*>/, '').replace(/<$/, '').replace(/\s*\(\d[\d,]*\)\s*$/, ''));
        selects++;
        const twice = labels.filter((l, i) => labels.indexOf(l) !== i);
        if (twice.length) fail('interface rules [' + st.name + ']: a select on the ' + t.code + ' list has two options named "' + twice[0] + '"');
      });
    });
    const front = html('/');
    const place = front.indexOf('class="fp-place'), search = front.indexOf('class="fp-search"'), lede = /<p class="lede">/.test(front.split('class="fp-search"')[0]);
    if (place < 0 || search < 0) fail('interface rules [' + st.name + ']: the front page has no place line or no search box');
    else if (set && (place > search || lede)) fail('interface rules [' + st.name + ']: with a place set the front page must print the place before the search box, without the welcome paragraph');
    else if (!set && !lede) fail('interface rules [' + st.name + ']: with nothing set the front page has lost its welcome paragraph');
    const c = store.claims().find((x) => vis.claim(x).open && x.status !== 'lead');
    if (c && !/<h1 class="phead-title is-quiet">/.test(html('/c/:key', { key: c.key }))) fail('interface rules [' + st.name + ']: the heading of a note page is not quiet, so the kind outranks the sentence (' + c.key + ')');
    const ch = html('/changes/:run?');
    const runsAt = ch.indexOf('>Runs<'), latestAt = ch.indexOf('>Latest: ');
    if (runsAt >= 0 && latestAt >= 0) {
      if (latestAt > runsAt) fail('interface rules [' + st.name + ']: the Changes page prints the table of runs before the latest run');
      const rows = (ch.slice(runsAt).split('</table>')[0].match(/<tr/g) || []).length - 1;
      if (rows > 25) fail('interface rules [' + st.name + ']: the Changes page prints ' + rows + ' runs before a control');
    }
  });
  profile.reset();
  notes.push('interface rules: ' + selects + ' select(s) with no repeated label; ' + jumps + ' long entry page(s) with a full "On this page" row; front page, note page and Changes page as ruled, at 3 positions');
}

/* ---------- list views: one line each, new since the last visit, disputes by topic ----------
 *
 * "Show as: one line each" changes how a type list is drawn and nothing
 * else: the same entries in the same order. "N new" on a card counts the
 * notes first recorded after the reader's last visit that the reader may
 * open, never a held one: with a last visit before every note, the figure
 * must equal the open notes that carry a first-seen date (a note without
 * one is never called new). A reader on a first visit sees no "new". A
 * card says "N new" and no date: since when is said once, in the line
 * above the list, with the number of cards that say it. The Topic chips on Disputes narrow the list to that topic.
 */
// Contract L5: no page prints a long run of rows before a control that asks
// for more. The page is parsed into a tree and the children of one shape are
// counted under each parent; what a closed <details> holds is not printed.
// Ground: every list of a kind in both views, every entry with more notes
// than its page holds, every source that stands behind more notes than a
// group holds, every run that changed more notes than its table holds.
function longRunRules() {
  const R = (p) => routes.find((r) => r.pattern === p);
  const html = (p, params, q) => { const o = R(p).handler(params || {}, q || {}); return String((o && o.html) || ''); };
  const VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, source: 1, track: 1, wbr: 1 };
  // The longest run under one parent of the children `want` names, and how many of them the page prints in all.
  const runOf = (h, want) => {
    const root = { tag: '#root', cls: '', kids: [], open: true }, stack = [root];
    const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g; let m;
    while ((m = re.exec(h))) {
      const tag = m[2].toLowerCase();
      if (m[1]) { for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === tag) { stack.length = i; break; } continue; }
      const c = /\bclass="([^"]*)"/.exec(m[3]);
      const node = { tag, cls: c ? ' ' + c[1] + ' ' : '', kids: [], open: tag !== 'details' || /\sopen\b/.test(m[3]) };
      stack[stack.length - 1].kids.push(node);
      if (!VOID[tag] && !/\/\s*$/.test(m[3])) stack.push(node);
    }
    let longest = 0, all = 0;
    const walk = (n) => { if (!n.open) return; const k = n.kids.filter(want).length; all += k; if (k > longest) longest = k; n.kids.forEach(walk); };
    walk(root);
    return { longest, all };
  };
  // A note is printed as its card or, when it is argued over, as its dispute's card.
  const card = (n) => n.cls.indexOf(' ecard ') >= 0, isNote = (n) => n.tag === 'article' && (n.cls.indexOf(' claim ') >= 0 || n.cls.indexOf(' dispute ') >= 0), row = (n) => n.tag === 'tr';
  // The contract's numbers, each with the few a page prints rather than a control for them.
  const ENTRIES = 60, ENTRY_NOTES = 24, SOURCE_NOTES = 20, TABLE = 30, RELATED = 12;
  const KIND_NOTES = 20;
  let tabbed = 0, tabbedCut = 0, tabbedPressed = 0;
  let topics = 0, topicsCut = 0, related = 0, relatedCut = 0, lists = 0, listsCut = 0, entries = 0, entriesCut = 0, sources = 0, sourcesCut = 0, runs = 0, runsCut = 0, positions = 0, morePresses = 0, movedPresses = 0;
  [STATES[0], STATES[Math.floor(STATES.length / 2)], STATES[STATES.length - 1]].forEach((st) => {
    st.setup(); positions++;
    const where = 'long runs [' + st.name + ']: ';
    store.types().forEach((t) => {
      [{}, { view: 'compact' }].forEach((q) => {
        const h = html('/browse/:type', { type: t.code }, q), n = runOf(h, card).longest;
        lists++;
        if (n > ENTRIES) fail(where + 'the list of ' + t.code + (q.view ? ', one line each,' : '') + ' prints ' + n + ' entries in a row (L5: ' + ENTRIES + ')');
        if (n === ENTRIES) { listsCut++; if (!/data-act="ref-more"/.test(h)) fail(where + 'the list of ' + t.code + (q.view ? ', one line each,' : '') + ' stops at ' + ENTRIES + ' with no control that asks for more'); }
      });
      store.entities(t.code).filter((e) => (e.claims || []).length > ENTRY_NOTES).forEach((e) => {
        const h = html('/e/:type/:slug', { type: e.type, slug: e.slug }), n = runOf(h, isNote).longest;
        entries++;
        if (n > ENTRY_NOTES) fail(where + 'the entry for ' + e.key + ' prints ' + n + ' notes in a row (L5: ' + ENTRY_NOTES + ')');
        if (/data-act="ref-more"[^>]*data-param="notes"|data-param="notes"[^>]*data-act="ref-more"/.test(h)) entriesCut++;
        // UX-082, UX-088 (C6): "N more notes here" opens its own group in
        // full (?notes=<kind>) and lands where the new notes start: on the
        // first note the press adds, by an id from its place in the group,
        // where the group already showed notes; on the group's heading where
        // it showed none. The other groups stay as the plain page printed them.
        const heads = (x) => { const out = []; for (const m of x.matchAll(/<h3 class="shead-title" id="([^"]+)">([\s\S]*?)<\/h3>/g)) out.push({ id: m[1], at: m.index, title: m[2].split('<span class="shead-count">')[0].trim() }); return out; };
        // The notes one group prints, in order: each card's own key, its id if it has one.
        const groupCards = (x, id) => {
          const at = x.indexOf(' id="' + id + '">'); if (at < 0) return null;
          const next = x.indexOf('<h3 class="shead-title"', at + 1), more = x.indexOf('<p class="more">', at);
          let end = next < 0 ? x.length : next; if (more >= 0 && more < end) end = more;
          const seg = x.slice(at, end), out = [];
          for (const m of seg.matchAll(/<article((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
            if (!/\sclass="claim(?: |")|\sclass="dispute(?: |")/.test(m[1]) || /claim--compact/.test(m[1])) continue;
            // A note card carries its key on its star; a dispute's card has
            // none and is known by its question.
            const nx = seg.indexOf('<article', m.index + 1), own = seg.slice(m.index, nx < 0 ? seg.length : nx);
            const k = /data-claim="([^"]+)"/.exec(own) || /<h3 class="dq">([\s\S]*?)<\/h3>/.exec(own), idm = /\sid="([^"]+)"/.exec(m[1]);
            out.push({ key: k ? k[1] : null, id: idm ? idm[1] : null });
          }
          return out;
        };
        const mores = [...h.matchAll(/<p class="more"><a href="([^"]+)"( data-land="([^"]*)")?>[^<]* more notes? here, shown in full<\/a><\/p>/g)];
        if (!mores.length) return;
        const hh = heads(h);
        mores.forEach((m) => {
          morePresses++;
          const id = m[3], at = where + 'the entry for ' + e.key + ': "more notes here"';
          if (!id) { fail(at + ' has no data-land, so a press opens the longer page at its top'); return; }
          const above = hh.filter((x) => x.at < m.index).pop();
          if (!above) { fail(at + ' stands under no heading'); return; }
          const q = {}; new URLSearchParams((m[1].replace(/&amp;/g, '&').split('?')[1]) || '').forEach((v, k) => { q[k] = v; });
          if (!q.notes || q.notes === 'all') { fail(at + ' opens ' + (q.notes ? 'every group' : 'no group') + ', not its own (?notes=' + (q.notes || '') + ')'); return; }
          const plain = groupCards(h, above.id) || [], seen = {}; plain.forEach((c) => { seen[c.key] = true; });
          const there = html('/e/:type/:slug', { type: e.type, slug: e.slug }, q), thereHeads = heads(there);
          const same = thereHeads.filter((x) => x.id === above.id)[0];
          if (!same) { fail(at + ' leads to a page without the heading of its group (' + above.id + ')'); return; }
          if (same.title !== above.title) { fail(at + ' leads to "' + same.title + '", not "' + above.title + '"'); return; }
          const full = groupCards(there, above.id) || [];
          if (full.length <= plain.length) fail(at + ' leads to a page that prints ' + full.length + ' notes of the group, no more than the ' + plain.length + ' it had');
          // The other groups are as the plain page printed them.
          hh.filter((x) => x.id !== above.id).forEach((x) => {
            const a = (groupCards(h, x.id) || []).length, b = (groupCards(there, x.id) || []).length;
            if (a !== b) fail(at + ' also opens "' + x.title + '": ' + a + ' notes before the press, ' + b + ' after');
          });
          if (!plain.length) {
            if (id !== above.id) fail(at + ' lands on ' + id + ', not the heading of its group (' + above.id + '), which showed no note before');
            return;
          }
          movedPresses++;
          const firstNew = full.findIndex((c) => !seen[c.key]);
          if (firstNew < 0) { fail(at + ': the longer page adds no note to the group'); return; }
          if (id !== full[firstNew].id) fail(at + ' lands on ' + id + ', not on the first note the press adds (' + (full[firstNew].id || 'a card with no id') + ', the ' + (firstNew + 1) + 'th printed)');
          if (full.filter((c) => c.id === id).length !== 1) fail(at + ': ' + full.filter((c) => c.id === id).length + ' cards of the longer page carry ' + id);
        });
      });
    });
    store.sources().filter((x) => (x.claims || []).length > SOURCE_NOTES).forEach((x) => {
      const bare = html('/sources/:key?', { key: x.key }), b = runOf(bare, isNote);
      const whole = runOf(html('/sources/:key?', { key: x.key }, { n: 100000, nc: 100000, nm: 100000 }), isNote);
      const asks = /data-act="know-more"/.test(bare);
      sources++;
      if (b.longest > SOURCE_NOTES) fail(where + 'a source that stands behind ' + x.claims.length + ' notes prints ' + b.longest + ' of them in a row (L5: ' + SOURCE_NOTES + ')');
      if (whole.all > b.all && !asks) fail(where + 'a source prints ' + b.all + ' of the ' + whole.all + ' notes it could and has no control that asks for more');
      if (whole.all === b.all && asks) fail(where + 'a source prints every note it has and still asks for more');
      if (whole.all > b.all) {
        sourcesCut++;
        const m = /data-act="know-more" data-param="([a-z]+)" data-n="(\d+)"/.exec(bare) || /data-param="([a-z]+)" data-n="(\d+)"[^>]*data-act="know-more"/.exec(bare);
        if (!m) fail(where + 'a source\'s control that asks for more names no number to show');
        else {
          const q = {}; q[m[1]] = m[2];
          const next = runOf(html('/sources/:key?', { key: x.key }, q), isNote);
          if (next.all <= b.all) fail(where + 'a source\'s "Show more" (?' + m[1] + '=' + m[2] + ') prints no more notes than the bare address');
          if (next.longest > Number(m[2])) fail(where + 'a source\'s "Show more" (?' + m[1] + '=' + m[2] + ') prints ' + next.longest + ' notes in a row');
        }
      }
    });
    store.runs().filter((r) => (r.changes || []).length > TABLE).forEach((r) => {
      const bare = html('/changes/:run?', { run: r.key }), b = runOf(bare, row);
      const whole = runOf(html('/changes/:run?', { run: r.key }, { changes: 'all' }), row);
      const asks = /data-act="ref-more"[^>]*data-param="changes"|data-param="changes"[^>]*data-act="ref-more"/.test(bare);
      runs++;
      if (b.longest > TABLE) fail(where + 'the run ' + r.key + ' prints a table of ' + b.longest + ' rows (L5: ' + TABLE + ')');
      if (whole.all > b.all && !asks) fail(where + 'the run ' + r.key + ' prints ' + b.all + ' of ' + whole.all + ' rows and has no control that asks for the rest');
      if (whole.all === b.all && asks) fail(where + 'the run ' + r.key + ' prints every row and still asks for more');
      if (whole.all > b.all) runsCut++;
    });
    // A subject's page: its notes, 20 and then more by the address.
    store.domains().forEach((d) => {
      const bare = html('/topic/:domain', { domain: d.code }), b = runOf(bare, isNote);
      const whole = runOf(html('/topic/:domain', { domain: d.code }, { n: '100000' }), isNote);
      const asks = /data-act="ref-more"[^>]*data-param="n"|data-param="n"[^>]*data-act="ref-more"/.test(bare);
      topics++;
      if (b.longest > ENTRY_NOTES) fail(where + 'the subject ' + d.code + ' prints ' + b.longest + ' notes in a row (L5: ' + ENTRY_NOTES + ')');
      if (whole.all > b.all && !asks) fail(where + 'the subject ' + d.code + ' prints ' + b.all + ' of ' + whole.all + ' notes and has no control that asks for more');
      if (whole.all === b.all && asks) fail(where + 'the subject ' + d.code + ' prints every note and still asks for more');
      if (whole.all > b.all) topicsCut++;
    });
    // UX-087: the addresses a chapter's own tabs write. A kind prints 20
    // notes and a control for 20 more, which asks for them by the address.
    store.chapters().forEach((chap) => {
      const cn = chap.sub.number, bare = html('/chapter/:n', { n: String(cn) });
      const seen = {};
      for (const m of bare.matchAll(/href="#\/chapter\/(\d+)\?([^"]*)"/g)) {
        if (m[1] !== String(cn) || seen[m[2]]) continue;
        seen[m[2]] = 1;
        const q = {}; new URLSearchParams(m[2].replace(/&amp;/g, '&')).forEach((v, k) => { q[k] = v; });
        if (!q.kind) continue;
        const h = html('/chapter/:n', { n: String(cn) }, q), b = runOf(h, isNote);
        const whole = runOf(html('/chapter/:n', { n: String(cn) }, Object.assign({}, q, { n: '100000' })), isNote);
        const at = where + 'chapter ' + cn + ' ?' + m[2].replace(/&amp;/g, '&');
        const ask = /data-act="chapter-more" data-n="(\d+)"/.exec(h) || /data-n="(\d+)"[^>]*data-act="chapter-more"/.exec(h);
        tabbed++;
        if (b.longest > KIND_NOTES) fail(at + ' prints ' + b.longest + ' notes in a row (L5: ' + KIND_NOTES + ')');
        if (whole.all > b.all && !ask) fail(at + ' prints ' + b.all + ' of ' + whole.all + ' notes and has no control that asks for more');
        if (whole.all === b.all && ask) fail(at + ' prints every note and still asks for more');
        if (whole.all > b.all && ask) {
          tabbedCut++;
          const next = runOf(html('/chapter/:n', { n: String(cn) }, Object.assign({}, q, { n: ask[1] })), isNote);
          if (next.all <= b.all) fail(at + ': "Show more" (?n=' + ask[1] + ') prints no more notes than the tab');
          if (next.longest > Number(ask[1])) fail(at + ': "Show more" (?n=' + ask[1] + ') prints ' + next.longest + ' notes in a row');
          tabbedPressed++;
        }
      }
    });
    // A note's own page: the notes it is related to, a group at a time.
    store.claims().filter((c) => (c.related || []).length > RELATED).forEach((c) => {
      const h = html('/c/:key', { key: c.key });
      if (h.indexOf('class="claim-full') < 0) return;
      const b = runOf(h, isNote), whole = (h.match(/<article class="(?:claim|dispute)[ "]/g) || []).length;
      related++;
      if (b.longest > RELATED) fail(where + 'the note ' + c.key + ' prints ' + b.longest + ' related notes in a row (L5: ' + RELATED + ')');
      if (whole > b.all) relatedCut++;
    });
    const index = runOf(html('/changes/:run?', {}, {}), row).longest;
    if (index > TABLE) fail(where + 'the Changes page prints a table of ' + index + ' rows (L5: ' + TABLE + ')');
  });
  if (!listsCut) fail('long runs: no list of a kind reached ' + ENTRIES + ' entries, so the stop was not read');
  if (!entries || !entriesCut) fail('long runs: no entry page with more notes than it prints was read (' + entries + ' read)');
  if (!morePresses) fail('long runs: no "more notes here" line was read on an entry page, so its landing cannot bite');
  if (!movedPresses) fail('long runs: no "more notes here" line stood under notes of its own group, so the landing on the first new note cannot bite');
  notes.push('long runs: ' + morePresses + ' "more notes here" line(s) read, each opening its own group alone; ' + movedPresses + ' under notes already shown, each landing on the first note the press adds');
  if (!sourcesCut) fail('long runs: no source with more notes than a group prints was read (' + sources + ' read)');
  if (!runsCut) fail('long runs: no run with more changes than its table prints was read (' + runs + ' read)');
  if (!topicsCut) fail('long runs: no subject with more notes than its page prints was read (' + topics + ' read)');
  if (!relatedCut) fail('long runs: no note with more related notes than a group prints was read (' + related + ' read)');
  if (!tabbedCut) fail('long runs: no chapter kind tab with more notes than it prints was read (' + tabbed + ' tab address(es) read)');
  notes.push('long runs: ' + tabbed + ' address(es) a chapter\'s own tabs write, ' + tabbedCut + ' cut at ' + KIND_NOTES + ' with "Show more", each pressed once');
  notes.push('long runs: ' + lists + ' list render(s), ' + listsCut + ' stopped at ' + ENTRIES + ' with a control for more; ' + entries + ' render(s) of entries with over ' + ENTRY_NOTES + ' notes, ' + entriesCut +
    ' with "Show all"; ' + sources + ' render(s) of sources behind over ' + SOURCE_NOTES + ' notes, ' + sourcesCut + ' cut with a control that shows more; ' + runs + ' render(s) of runs with over ' + TABLE +
    ' changes, ' + runsCut + ' cut with "Show all"; ' + related + ' render(s) of notes related to over ' + RELATED + ' others, ' + relatedCut + ' with the rest in a fold; ' + topics + ' render(s) of subjects, ' + topicsCut + ' cut with a control for more; at ' + positions + ' positions');
}

// Contract P3: a page of four or more sections gives a way to jump to each.
// Every page off the entry pages (theirs is in "interface rules"), at three
// positions: the "On this page" row has one button for each section heading of
// the page, none of them inside a closed fold, and is not printed over fewer
// than four, and each button reads as its heading does (the check the Before
// pages' case made for its own pages, made here for all); a page with its own
// way to jump is named here, and so is a page
// that waits for one, and a waiting page that has gained it fails so the list
// cannot go stale. Every control that jumps to a named element finds it.
function sectionJumpRules() {
  const R = (p) => routes.find((r) => r.pattern === p);
  const html = (p, params, q) => { const o = R(p).handler(params || {}, q || {}); return String((o && o.html) || ''); };
  const VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, source: 1, track: 1, wbr: 1 };
  // Section headings of a page: all of them, and those a closed fold holds.
  const heads = (h) => {
    const stack = [{ tag: '#root', shut: false }]; let all = 0, shut = 0;
    const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g; let m;
    while ((m = re.exec(h))) {
      const tag = m[2].toLowerCase();
      if (m[1]) { for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === tag) { stack.length = i; break; } continue; }
      const up = stack[stack.length - 1];
      const node = { tag, shut: up.shut || (tag === 'details' && !/\sopen\b/.test(m[3])) };
      if (tag === 'h2' && /\bclass="shead-title"/.test(m[3])) { all++; if (node.shut) shut++; }
      if (!VOID[tag] && !/\/\s*$/.test(m[3])) stack.push(node);
    }
    return { all, open: all - shut, shut };
  };
  const plain = (x) => x.replace(/<[^>]+>/g, '').trim();
  const headText = (h) => [...h.matchAll(/<h2 class="shead-title"[^>]*>([\s\S]*?)<\/h2>/g)].map((x) => plain(x[1].split('<span class="shead-count">')[0]));
  const rowText = (h) => [...h.matchAll(/<button[^>]*data-act="ref-jump-n"[^>]*>([\s\S]*?)<\/button>/g)].map((x) => plain(x[1].split('<span class="jump-n">')[0]));
  const count = (h, re) => (h.match(re) || []).length;
  // Pages that jump their own way (a guide's contents, the problem groups, the letters).
  const OWN = { '/stuck': 'stuck-jump', '/guides/:key?': 'know-jump', '/glossary': 'ref-jump' };
  // Pages of four or more sections with no way to jump yet, and whose they are.
  const WAITING = { '/': 'the front page' };
  const story = store.entities('mission').filter((e) => typeof e.sub.storyOrder === 'number');
  const pages = () => {
    const out = [];
    const add = (p, params, q) => out.push([p, params || {}, q || {}]);
    ['/', '/today', '/me', '/stuck', '/catch-up', '/track', '/browse', '/patches', '/glossary'].forEach((p) => add(p));
    // The shelves and the About pages are the ones their own front pages link.
    const linked = (p, word) => { const seen = {}; (html(p).match(new RegExp('#/' + word + '/[a-z0-9-]+', 'g')) || []).forEach((a) => { seen[a.split('/')[2]] = 1; }); return Object.keys(seen); };
    add('/pulse/:shelf?'); linked('/pulse/:shelf?', 'pulse').forEach((k) => add('/pulse/:shelf?', { shelf: k }));
    add('/about/:page?'); linked('/about/:page?', 'about').forEach((k) => add('/about/:page?', { page: k }));
    add('/guides/:key?'); store.guides().forEach((g) => add('/guides/:key?', { key: g.key }));
    add('/disputes/:key?'); store.disputes().forEach((d) => add('/disputes/:key?', { key: d.key }));
    add('/changes/:run?'); store.runs().slice(0, 40).forEach((r) => add('/changes/:run?', { run: r.key }));
    add('/sources/:key?'); store.sources().filter((x, i) => i % 40 === 0).forEach((x) => add('/sources/:key?', { key: x.key }));
    store.chapters().forEach((c) => add('/chapter/:n', { n: String(c.sub.number) }));
    store.domains().forEach((d) => add('/topic/:domain', { domain: d.code }));
    store.checklists().forEach((l) => add('/track/:list', { list: l.key }));
    add('/before/:mission?'); story.forEach((e) => add('/before/:mission?', { mission: e.slug }));
    store.claims().forEach((c) => add('/c/:key', { key: c.key }));
    return out;
  };
  const seen = {}, rowOn = {}, waited = {}; let renders = 0, four = 0, rows = 0, targets = 0, positions = 0;
  [STATES[0], STATES[Math.floor(STATES.length / 2)], STATES[STATES.length - 1]].forEach((st) => {
    st.setup(); positions++;
    pages().forEach((pg) => {
      const p = pg[0], at = 'section jumps [' + st.name + ']: ' + p + (Object.keys(pg[1]).length ? ' ' + JSON.stringify(pg[1]) : '');
      let h;
      try { h = html(p, pg[1], pg[2]); } catch (e) { fail(at + ' threw: ' + e.message); return; }
      // An address this case made up that the site does not have is ground not read.
      if (/<h1[^>]*>(?:No such [a-z]+|[A-Z][a-z]+ not found)</.test(h)) { fail(at + ' is not a page of the site: the case read nothing there'); return; }
      renders++; seen[p] = (seen[p] || 0) + 1;
      const hd = heads(h), buttons = count(h, /data-act="ref-jump-n"/g), navs = count(h, /<nav class="jump"/g);
      if (navs > 1) fail(at + ' prints ' + navs + ' "On this page" rows');
      if (navs) {
        rows++; rowOn[p] = (rowOn[p] || 0) + 1;
        if (hd.all < 4) fail(at + ' prints an "On this page" row over ' + hd.all + ' section(s) (P3: four or more)');
        if (buttons !== hd.all) fail(at + ' has ' + hd.all + ' section headings and ' + buttons + ' button(s) in its "On this page" row');
        const second = [...h.matchAll(/<h2 class="shead-title"/g)][1];
        if (second && h.indexOf('<nav class="jump"') > second.index) fail(at + ' prints its "On this page" row after its second section heading');
        if (hd.shut) fail(at + ' has an "On this page" button for a section a closed fold holds');
        const ns = []; const re = /data-act="ref-jump-n" data-n="(\d+)"/g; let m; while ((m = re.exec(h))) ns.push(Number(m[1]));
        if (ns.some((n, i) => n !== i)) fail(at + ' numbers its "On this page" buttons out of order');
        const labels = rowText(h).join(' / '), names = headText(h).join(' / ');
        if (labels !== names) fail(at + ' "On this page" reads ' + labels + ', the sections are ' + names);
      }
      if (hd.open >= 4) {
        four++;
        const own = OWN[p] && count(h, new RegExp('data-act="' + OWN[p] + '"', 'g'));
        if (WAITING[p]) {
          waited[p] = (waited[p] || 0) + 1;
          if (navs) fail(at + ' is listed as waiting for a way to jump and has one: take it off the list');
        } else if (!navs && !own) fail(at + ' has ' + hd.open + ' sections and no way to jump to them (P3)');
      }
      // A control that jumps to a named element: the element is on the page.
      const re2 = /data-act="[a-z-]*jump[a-z-]*"[^>]*data-target="([^"]+)"|data-target="([^"]+)"[^>]*data-act="[a-z-]*jump[a-z-]*"/g; let t;
      while ((t = re2.exec(h))) {
        const id = t[1] || t[2]; targets++;
        if (h.indexOf(' id="' + id + '"') < 0) fail(at + ' has a control that jumps to "' + id + '" and no element of that name');
      }
    });
  });
  ['/me', '/browse', '/patches', '/pulse/:shelf?', '/about/:page?', '/c/:key', '/before/:mission?'].forEach((p) => { if (!rowOn[p]) fail('section jumps: no render of ' + p + ' printed an "On this page" row, so the row was not read there'); });
  Object.keys(WAITING).forEach((p) => { if (!waited[p]) fail('section jumps: ' + p + ' is listed as waiting and no render of it had four sections: take it off the list'); });
  ['/guides/:key?', '/chapter/:n', '/topic/:domain', '/track/:list', '/disputes/:key?', '/before/:mission?'].forEach((p) => { if (!seen[p] || seen[p] < positions * 2) fail('section jumps: ' + (seen[p] || 0) + ' render(s) of ' + p + ' were read'); });
  if (!targets) fail('section jumps: no control that jumps to a named element was read');
  notes.push('section jumps: ' + renders + ' render(s) off the entry pages at ' + positions + ' positions, ' + four + ' with four or more sections; ' + rows +
    ' print the "On this page" row, one button a section; ' + Object.keys(waited).map((p) => waited[p] + ' of ' + p).join(', ') + ' wait for a way to jump (' +
    Object.keys(WAITING).map((p) => WAITING[p]).filter((x, i, a) => a.indexOf(x) === i).join('; ') + '); ' + targets + ' jump target(s) found on their pages');
}

function listViewRules() {
  const vis = VCA.vis, R = (p) => routes.find((r) => r.pattern === p);
  const html = (p, params, q) => { const o = R(p).handler(params || {}, q || {}); return String((o && o.html) || ''); };
  const cards = (h) => { const out = [], re = /class="ecard[^"]*" href="#\/e\/([^"]+)"/g; let m; while ((m = re.exec(h))) out.push(m[1]); return out.join(' '); };
  const forget = () => { if (VCA.views && VCA.views.standingReset) VCA.views.standingReset(); };
  let lists = 0, figures = 0, newLines = 0;
  // Stacked on a phone, a table cell is a grid of its label and its value,
  // so a value in several pieces must be one element or the pieces land in
  // the label's column.
  const cellOf = VCA.ui.table([{ key: 'a', label: 'A' }, { key: 'b', label: 'B', html: true }], [{ a: 'x', b: '<b>Lead:</b> text<br><b>Other:</b> more' }]);
  if (!/<td data-label="B"><span class="tbl-v"><b>Lead:<\/b> text<br><b>Other:<\/b> more<\/span><\/td>/.test(cellOf)) fail('list views: ui.table does not keep a cell value of several pieces as one element');
  STATES[STATES.length - 1].setup();
  ['setting', 'control', 'cheat'].forEach((type) => {
    const loose = html('/browse/:type', { type: type }).match(/<td[^>]*>(?!<span class="tbl-v">)[^<]*<(?!\/td>)[^>]*>/);
    if (loose) fail('list views: a cell of the ' + type + ' table holds loose pieces (' + loose[0].slice(0, 80) + ')');
  });
  [STATES[0], STATES[STATES.length - 1]].forEach((st) => {
    st.setup(); forget();
    ['character', 'vehicle', 'location'].forEach((type) => {
      const a = html('/browse/:type', { type: type }), b = html('/browse/:type', { type: type }, { view: 'compact' });
      lists++;
      if (!/name="view"[^>]*data-change="ref-view"/.test(a)) fail('list views [' + st.name + ']: the ' + type + ' list does not offer "Show as"');
      if (!/class="is-compact"/.test(b)) fail('list views [' + st.name + ']: ?view=compact does not draw the ' + type + ' list one line each');
      if (cards(a) !== cards(b)) fail('list views [' + st.name + ']: the ' + type + ' list holds other entries, or another order, one line each');
      if (/ new( since|<)/.test(a.replace(/<[^>]+>/g, '<'))) fail('list views [' + st.name + ']: a card says "new" to a reader with no last visit');
    });
    profile.set({ lastVisit: '1999-01-01' }); forget(); // before every note, the smoke fixtures' included
    const h = html('/browse/:type', { type: 'character' }, { n: 5000 });
    let saying = 0;
    const re = /class="ecard[^"]*" href="#\/e\/character\/([^"]+)"[\s\S]*?class="ecard-meta">([^<]*)</g; let m;
    while ((m = re.exec(h))) {
      const e = store.entity('character:' + m[1]); if (!e) continue;
      const mine = (e.claims || []).map((k) => store.claim(k)).filter((c) => c && vis.claim(c).open);
      const open = mine.length, dated = mine.filter((c) => c.firstSeen).length;
      const fig = /^([\d,]+) notes?(?: · ([\d,]+) new)?$/.exec(m[2]);
      figures++;
      if (/ new/.test(m[2])) saying++;
      if (/since/.test(m[2])) fail('list views [' + st.name + ']: the card of ' + e.key + ' repeats since when ("' + m[2] + '"); the line above the list says it once');
      if (open && (!fig || Number(fig[1].replace(/,/g, '')) !== open || Number((fig[2] || '0').replace(/,/g, '')) !== dated)) fail('list views [' + st.name + ']: ' + e.key + ' has ' + open + ' open note(s), ' + dated + ' of them dated and after the last visit, and its card says "' + m[2] + '"');
      if (!open && / new/.test(m[2])) fail('list views [' + st.name + ']: ' + e.key + ' has no open note and its card says "' + m[2] + '"');
    }
    const said = /<p class="muted" role="status"[^>]*>[^<]*· ([\d,]+) ha(?:s|ve) notes new since your visit on ([^<]+)</.exec(h);
    if (saying && (!said || Number(said[1].replace(/,/g, '')) !== saying)) fail('list views [' + st.name + ']: ' + saying + ' character card(s) say "new" and the line above the list says ' + (said ? said[1] : 'nothing'));
    if (!saying && said) fail('list views [' + st.name + ']: the line above the character list says ' + said[1] + ' have new notes and no card does');
    newLines += said ? 1 : 0;
    profile.set({ lastVisit: null }); forget();
  });
  // The filter text is read from the address: ?find= fills the box and
  // narrows the list to cards that were already in it, and to no other.
  profile.reset(); forget();
  let finds = 0;
  ['character', 'vehicle', 'location', 'weapon'].forEach((type) => {
    const full = html('/browse/:type', { type: type }, { n: 5000 });
    const first = (/class="ecard-name">([A-Za-z]{4,})/.exec(full) || [])[1];
    if (!first) return;
    const some = html('/browse/:type', { type: type }, { find: first, n: 5000 });
    const inFull = new Set(cards(full).split(' ')), got = cards(some).split(' ').filter(Boolean);
    finds++;
    if (!new RegExp('name="find"[^>]*value="' + first + '"').test(some) && !new RegExp('value="' + first + '"[^>]*name="find"').test(some)) fail('list views: ?find=' + first + ' does not fill the filter box on the ' + type + ' list');
    if (!got.length || got.length >= inFull.size) fail('list views: ?find=' + first + ' leaves ' + got.length + ' of ' + inFull.size + ' card(s) on the ' + type + ' list');
    got.forEach((k) => { if (!inFull.has(k)) fail('list views: ?find=' + first + ' on the ' + type + ' list shows ' + k + ', which the unfiltered list does not'); });
    if ((some.match(/class="veil[ "]/g) || []).length !== (full.match(/class="veil[ "]/g) || []).length) fail('list views: ?find=' + first + ' changes how many veils the ' + type + ' list prints');
  });
  // A list sorted by a figure leads with the entries that have it: the ones
  // without it wait in a fold and do not stand between the reader and the list.
  [['location', 'price'], ['vehicle', 'sale']].forEach((p) => {
    const h = html('/browse/:type', { type: p[0] }, { sort: p[1] });
    const lead = h.split('<details')[0];
    if (/Without it recorded/.test(h) && />Not recorded</.test(lead)) fail('list views: the ' + p[0] + ' list sorted by ' + p[1] + ' prints entries without the figure above the fold');
  });
  const all = html('/disputes/:key?');
  const chips = []; const cre = /data-group="topic" data-value="([^"]+)"[\s\S]*?class="facet-n">([\d,]+)</g; let cm;
  while ((cm = cre.exec(all))) chips.push([cm[1], Number(cm[2].replace(/,/g, ''))]);
  if (store.disputes().length > 1 && !chips.length) fail('list views: the Disputes page has no Topic chips');
  chips.slice(0, 3).forEach((c) => {
    const one = html('/disputes/:key?', {}, { topic: c[0] });
    const n = (one.match(/class="shead-count">([\d,]+)</g) || []).reduce((a, x) => a + Number(x.replace(/\D/g, '')), 0);
    if (n !== c[1]) fail('list views: the Disputes chip for ' + c[0] + ' says ' + c[1] + ' and the page lists ' + n);
  });
  if (!newLines) fail('list views: no list said how many of its cards have new notes, so that line was not tested');
  notes.push('list views: ' + lists + ' list(s) hold the same entries in the same order one line each; ' + figures + ' card(s) count as new only notes the reader may open, and ' + newLines + ' list(s) say once since when; ' + chips.length + ' Disputes topic chip(s), three checked against their lists; ?find= narrows ' + finds + ' list(s) to cards already in them; a table cell of several pieces stays one value');
}

/* ---------- the reader's own words, printed back as typed (UX-114) ----------
 * A find box and the search page print the reader's words back ("None
 * match …", "N results for …"). They print them as typed, escaped and not
 * redacted, through ui.typed: a held name typed in is not answered with its
 * stand-in, so a guess is not confirmed. Asked of every page with a find box
 * (and search's q) for a held name and for a nonsense word of the same
 * shape: the echo holds the words as typed, and the page for the name holds
 * the name's stand-in no more often than the page for the nonsense word.
 * Pages that differ in what they list (a word that is also part of open
 * text, search's ranking) are counted, not failed: the list is the rule's.
 * The hunt: the words are allowed only where ui.typed, the box, an address
 * or the title prints them; the same name printed anywhere else is found.
 * Ground: at no position set every find box with two held names (a name and
 * an alias) and the cheapest box with every held name and alias; at Chapter
 * 1 and Chapter 3 (the suggested limit) one box of each kind but the sources
 * list (a second a render) with three. */
function typedEcho() {
  const R = (p) => routes.find((r) => r.pattern === p);
  const render = (p, params, q) => { const o = R(p).handler(params || {}, q || {}) || {}; return { html: String(o.html || ''), title: String(o.title || '') }; };
  const escH = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const forms = (v) => [v, escH(v), encodeURIComponent(v), encodeURIComponent(v).replace(/%20/g, '+'), v.toLowerCase(), escH(v.toLowerCase())].sort((x, y) => y.length - x.length);
  // The words set aside where a page prints them: in the text between tags
  // and in attribute values, never inside a tag or an attribute's name
  // ("abe" is in aria-label).
  const asideIn = (t, v) => { forms(v).forEach((x) => { t = t.split(x).join('~'); }); return t; };
  const aside = (o, v) => o.html.replace(/<[^>]*>|[^<]+/g, (m) => m.charAt(0) !== '<' ? asideIn(m, v) : m.replace(/="([^"]*)"/g, (q, val) => '="' + asideIn(val, v) + '"')) + '\n' + asideIn(o.title, v);
  // UX-115: an entry's find text after the rule, read here from the data and
  // the rule alone: every string it holds, each through VCA.vis.redact.
  const fold = (x) => String(x || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9$%+]+/g, ' ').trim();
  const strings = (v, out) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach((x) => strings(x, out)); else if (v && typeof v === 'object') Object.keys(v).forEach((k) => strings(v[k], out)); return out; };
  const afterRule = (e) => ' ' + fold(strings([e.name, e.summary, e.aliases || [], e.sub || {}, VCA.ui.kindLabel ? VCA.ui.kindLabel(e) : ''], []).map((x) => vis.redact(x)).join(' ')) + ' ';
  const listedKeys = (x) => new Set([...x.matchAll(/href="#\/e\/([^"?/]+)\/([^"?/]+)"/g)].map((m) => decodeURIComponent(m[1]) + ':' + decodeURIComponent(m[2])));
  let byList = 0, listChecked = 0, honest = 0, honestKinds = { name: 0, summary: 0, alias: 0, field: 0 }, candidatesAsked = 0, namedField = 0;
  // The held names the oracle by the list could answer (UX-115): on each
  // list, every held name whose words all stand in an open entry's raw text
  // and not in its text after the rule. Read from the data, no render.
  const candidates = (boxes, held) => {
    const out = [];
    boxes.filter((pg) => pg.p === '/browse/:type' || pg.p === '/glossary').forEach((pg) => {
      const list = vis.split(pg.p === '/glossary' ? store.entities('term') : store.entities(pg.params.type), { scope: 'cand' }).shown;
      const rows = list.map((e) => ({ raw: ' ' + fold(strings([e.name, e.summary, e.aliases || [], e.sub || {}], []).join(' ')) + ' ', e }));
      held.forEach((h) => {
        const ws = fold(h.name).split(' ').filter(Boolean);
        if (!ws.length) return;
        if (rows.some((r) => ws.every((w) => r.raw.indexOf(w) >= 0) && !ws.every((w) => afterRule(r.e).indexOf(w) >= 0))) out.push([pg, h]);
      });
    });
    // The one the oracle was found on first (a held mission named in an open
    // mission's summary), then one a list, to 12. A held name whose words
    // stand in an open alias is no candidate: the alias is open text.
    const FOUND = ['mission:heavy-lifting'], seen = {};
    const pick = out.filter((x) => FOUND.indexOf(x[1].key) >= 0).concat(out.filter((x) => { const k = x[0].p + (x[0].params.type || ''); if (seen[k] || FOUND.indexOf(x[1].key) >= 0) return false; seen[k] = 1; return true; })).slice(0, 12);
    candidatesAsked += pick.length;
    return pick;
  };
  const count = (hay, needle) => needle ? hay.split(needle).length - 1 : 0;
  const pages = [];
  store.types().forEach((t) => pages.push({ p: '/browse/:type', params: { type: t.code }, nm: 'find', kind: 'list' }));
  pages.push({ p: '/glossary', params: {}, nm: 'find', kind: 'glossary' }, { p: '/sources/:key?', params: {}, nm: 'find', kind: 'sources' });
  store.checklists().forEach((l) => pages.push({ p: '/track/:list', params: { list: l.key.replace(/^checklist[:.]/, '') }, nm: 'find', kind: 'track' }));
  pages.push({ p: '/search', params: {}, nm: 'q', kind: 'search' });
  const POS = [['no position set', () => profile.reset()], ['Chapter 1', () => { profile.reset(); profile.placeAt({ chapter: 1 }); }], ['Chapter 3', () => { profile.reset(); profile.placeAt({ chapter: 3 }); }]];
  let asked = 0, renders = 0, differ = 0, hunted = 0, caught = 0, boxesSeen = 0, boxes = null, listed = 0;
  const differBy = {}, listedBy = {};
  const hunt = huntSetup(VCA);
  const ask = (pg, h, where, withHunt) => {
    const fake = h.name.replace(/[A-Za-z0-9]/g, 'q');
    const a = render(pg.p, pg.params, { [pg.nm]: h.name }), b = render(pg.p, pg.params, { [pg.nm]: fake });
    renders += 2;
    if (!new RegExp('name="' + pg.nm + '"').test(b.html)) return; // no box here at this position
    asked++;
    const at = 'typed echo [' + where + ']: ' + pg.p.replace(/:\w+\??/, (m) => pg.params[m.replace(/\W/g, '')] || '') + '?' + pg.nm + '=(a held ' + (h.alias ? 'alias' : 'name') + ', ' + h.key + ')';
    // The echo: each place that prints the words back holds them as typed
    // (whole, or one word of them), and the page prints them back where it
    // prints the nonsense word back.
    const spans = (x) => [...x.matchAll(/<span class="typed">([^<]*)<\/span>/g)].map((m) => m[1]);
    const words = (v) => [escH(v)].concat(v.split(/\s+/).map(escH));
    const ea = spans(a.html), eb = spans(b.html);
    if (!ea.length !== !eb.length) fail(at + ' prints the words back ' + ea.length + ' time(s), the nonsense word ' + eb.length);
    const odd = ea.filter((x) => words(h.name).indexOf(x) < 0);
    if (odd.length) fail(at + ' prints ' + odd.length + ' echo(es) that are not the words as typed');
    // The answer: with the words set aside, the lines that print them back
    // hold the name's stand-in no more often than for the nonsense word.
    // What the list shows (a card the find matches, search's ranking) is not
    // this case's question: a stand-in there is counted, not failed.
    const stand = vis.redact(h.name);
    // The lines that print the words back: a list's status line, an empty
    // page's message, search's status (found by where they stand, not by the
    // mark ui.typed puts on the words, so a page without it is read too).
    const lines = (x) => [...x.matchAll(/<p\b[^>]*(?:role="status"|id="search-status")[^>]*>[\s\S]*?<\/p>|<div class="empty"[\s\S]*?<\/p>/g)].map((m) => m[0]).join('\n');
    const sa0 = aside(a, h.name), sb0 = aside(b, fake);
    if (stand && stand !== h.name) {
      // Read without case: a stand-in begins with a capital only at the start of a sentence.
      const st = escH(stand).toLowerCase(), sa = count(lines(sa0).toLowerCase(), st), sb = count(lines(sb0).toLowerCase(), st);
      if (sa > sb) fail(at + ' is answered with the name\'s stand-in (' + sa + ' time(s), ' + sb + ' for a nonsense word of the same shape): the guess is confirmed');
      if (count(sa0.toLowerCase(), st) > count(sb0.toLowerCase(), st)) { listed++; listedBy[pg.kind] = (listedBy[pg.kind] || 0) + 1; }
    }
    if (sa0 !== sb0) { differ++; differBy[pg.kind] = (differBy[pg.kind] || 0) + 1; }
    // UX-115, the oracle by the list: a card the held name lists and the
    // nonsense word does not must hold the typed words in its text after
    // the rule; one that holds them only in text the reader cannot see
    // answers the guess.
    if (pg.kind === 'list' || pg.kind === 'glossary') {
      const la = listedKeys(a.html), lb = listedKeys(b.html), ws = fold(h.name).split(' ').filter(Boolean);
      la.forEach((k) => {
        if (lb.has(k)) return;
        const e = store.entity(k); if (!e) return;
        listChecked++;
        const t = afterRule(e);
        if (!ws.every((w) => t.indexOf(w) >= 0)) { byList++; fail(at + ' lists ' + k + ', whose text after the rule does not hold the typed words: the name matched what the reader cannot see'); }
      });
    }
    if (!withHunt) return;
    // The hunt allows the echo, and only the echo.
    hunted++;
    const own = huntPage(hunt, a.html, a.title, [h.name], Object.values(pg.params)).filter((f) => f.key === h.key && f.kind === 'text');
    if (own.length) fail(at + ': the leak hunt reads the reader\'s own words, printed back as typed, as the held name: ' + own[0].at);
    const planted = a.html.replace('</h1>', '</h1><p>' + escH(h.name) + '</p>');
    if (planted === a.html) { fail(at + ': no heading to plant the name beside'); return; }
    if (huntPage(hunt, planted, a.title, [h.name], Object.values(pg.params)).some((f) => f.key === h.key && f.kind === 'text')) caught++;
    else fail(at + ': the held name printed outside the echo, with the same words in the address, is not found by the leak hunt');
  };
  try {
    POS.forEach(([where, set], pi) => {
      set();
      const held = vis.heldNames().filter((h) => h.name && h.name.length >= 3);
      if (!held.length) { fail('typed echo [' + where + ']: nothing is held, so nothing was asked'); return; }
      // The pages with a box, found once (with no position set, where most is held).
      if (!boxes) { boxes = pages.filter((pg) => new RegExp('name="' + pg.nm + '"').test(render(pg.p, pg.params, { [pg.nm]: 'qqqqqq' }).html)); renders += pages.length; }
      if (!boxes.length) { fail('typed echo [' + where + ']: no page has a find box'); return; }
      const names = held.filter((h) => !h.alias), aliases = held.filter((h) => h.alias);
      const spread = (list, n) => list.filter((h, i) => i % Math.max(1, Math.floor(list.length / n)) === 0).slice(0, n);
      if (pi === 0) {
        boxesSeen = boxes.length;
        boxes.forEach((pg, bi) => spread(names, 1).concat(spread(aliases, 1)).forEach((h) => ask(pg, h, where, bi % 3 === 0 || pg.kind === 'search')));
        const cheap = boxes.find((pg) => pg.p === '/browse/:type' && pg.params.type === 'trophy') || boxes[0];
        held.forEach((h) => ask(cheap, h, where, false));
        candidates(boxes, held).forEach(([pg, h]) => ask(pg, h, where, false));
        // Pass 15's honest field match: a short held name that is part of a
        // word in an open trophy's requirement (which its card does not
        // print, its page does) still lists that trophy.
        const rob = held.find((h) => h.key === 'character:rob' && !h.alias), bowl = store.entity('trophy:lets-go-bowling');
        if (rob && bowl && vis.entity(bowl).open) {
          renders++; namedField++;
          if (!listedKeys(render('/browse/:type', { type: 'trophy' }, { find: rob.name, n: 5000 }).html).has(bowl.key)) fail('typed echo [' + where + ']: a find whose words stand in an open trophy\'s requirement no longer lists it (trophy:lets-go-bowling): the find withholds what the reader can see');
        } else notes.push('typed echo: the named requirement match (trophy:lets-go-bowling) is not in the data as it was, so it was not asked');
      } else {
        // One box of each kind; the sources list (a second a render) only at no position set.
        const one = {}; boxes.forEach((pg) => { if (!one[pg.kind] && pg.kind !== 'sources') one[pg.kind] = pg; });
        Object.values(one).forEach((pg) => spread(names, 2).concat(spread(aliases, 1)).forEach((h) => ask(pg, h, where, pg.kind === 'search')));
        candidates(boxes, held).forEach(([pg, h]) => ask(pg, h, where, false));
      }
      // Honest finds (UX-115): the fix must not withhold what the reader can
      // see. For a spread of open entries, a find for the entry's own name,
      // for a word of its printed summary, for an open alias and for a word
      // of an open field its card does not print lists it.
      const BIG = { n: 5000 };
      const open = [], aliased = [];
      store.types().forEach((t) => {
        const pg = boxes.find((x) => x.p === '/browse/:type' && x.params.type === t.code); if (!pg) return;
        const list = vis.split(store.entities(t.code), { scope: 'honest' }).shown.filter((e) => !e.isStub);
        if (list.length) open.push([pg, list[Math.floor(list.length / 2)]]);
        const al = list.filter((e) => (e.aliases || []).some((x) => vis.redact(x) === x && x.length >= 4))[0]; if (al) aliased.push([pg, al, 'alias']);
      });
      // A spread: eight entries of eight kinds, and three open aliases.
      const spreadOf = (l, n) => l.filter((x, i) => i % Math.max(1, Math.floor(l.length / n)) === 0).slice(0, n);
      open.splice(0, open.length, ...spreadOf(open, 8), ...spreadOf(aliased, 3));
      const word = (text, not) => (fold(vis.redact(text || '')).split(' ').filter((w) => w.length >= 6 && /^[a-z]+$/.test(w) && not.indexOf(w) < 0)[0]) || null;
      open.forEach(([pg, e, only]) => {
        const tries = [];
        const nm = vis.name ? vis.name(e) : e.name;
        if (!only) {
          if (nm && vis.redact(nm) === nm) tries.push(['name', nm]);
          const w = word(e.summary, fold(nm).split(' ')); if (w) tries.push(['summary', w]);
          const printed = fold(render(pg.p, pg.params, { find: nm }).html.replace(/<[^>]+>/g, ' '));
          // The fields the find reads: a string that is not a code, and the strings in a list.
          const read = []; Object.keys(e.sub || {}).forEach((k) => { const v = e.sub[k]; if (typeof v === 'string' && v.indexOf(':') < 0) read.push(v); else if (Array.isArray(v)) strings(v, read); });
          const fw = read.map((x) => word(x, fold(nm).split(' '))).filter((x) => x && printed.indexOf(x) < 0)[0];
          if (fw) tries.push(['field', fw]);
          renders++;
        } else tries.push(['alias', (e.aliases || []).find((x) => vis.redact(x) === x && x.length >= 4)]);
        tries.forEach(([kind, f]) => {
          renders++;
          if (!listedKeys(render(pg.p, pg.params, Object.assign({ find: f }, BIG)).html).has(e.key)) fail('typed echo [' + where + ']: an honest find for ' + e.key + ' (its ' + kind + ') does not list it: the find withholds what the reader can see');
          else { honest++; honestKinds[kind]++; }
        });
      });
    });
  } finally { profile.reset(); }
  if (!honestKinds.name || !honestKinds.summary || !honestKinds.alias || !honestKinds.field) fail('typed echo: an honest find of each kind was not asked (' + JSON.stringify(honestKinds) + '): the step cannot bite');
  if (!listChecked) fail('typed echo: no card listed for a held name and not for the nonsense word was read, so the list half cannot bite');
  if (!asked || !hunted || !caught) fail('typed echo: ' + asked + ' name(s) asked, ' + hunted + ' hunted, ' + caught + ' planted name(s) caught: the ground is missing');
  notes.push('typed echo: ' + asked + ' held name(s) and alias(es) typed into ' + boxesSeen + ' find box(es) at 3 positions (' + renders + ' renders), each against a nonsense word of the same shape: no stand-in answers; ' + differ + ' page(s) list something else (' + Object.keys(differBy).map((k) => k + ' ' + differBy[k]).join(', ') + '), as the list rule gives, ' + listed + ' of them with the stand-in in what is listed (' + Object.keys(listedBy).map((k) => k + ' ' + listedBy[k]).join(', ') + '); ' + hunted + ' hunted, the echo allowed and the same name planted beside it found ' + caught + ' time(s); ' + listChecked + ' card(s) listed for a held name and not for the nonsense word, each holding the words after the rule (' + candidatesAsked + ' of the asks: held names whose words stand in an open entry\'s raw text only); ' + honest + ' honest find(s) listed (' + Object.keys(honestKinds).map((k) => k + ' ' + honestKinds[k]).join(', ') + ')');
}

/* ---------- a name in the address that every object has ----------
 * A list kind or a Pulse shelf is read from the address and looked up in a
 * table of the page's own: "constructor", "toString" or "__proto__" is a
 * name the table does not have, and gets the page an unknown name gets,
 * not a throw. */
function addressNames() {
  const R = (p) => routes.find((r) => r.pattern === p);
  const ASK = [['/browse/:type', 'type', ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']], ['/pulse/:shelf?', 'shelf', ['constructor', '__proto__', 'toString']]];
  let n = 0;
  profile.reset();
  ASK.forEach(([p, key, names]) => {
    const page = (v) => { const o = R(p).handler({ [key]: v }, {}) || {}; return { html: String(o.html || '').split(v).join('~'), title: String(o.title || '') }; };
    const unknown = page('zz-no-such-name');
    names.forEach((v) => {
      n++;
      let got;
      try { got = page(v); } catch (err) { fail('address names: ' + p.replace(/:\w+\??/, v) + ' throws in its handler (' + String(err && err.message || err).slice(0, 80) + ')'); return; }
      if (got.title !== unknown.title || got.html !== unknown.html.split('zz-no-such-name').join('~')) fail('address names: ' + p.replace(/:\w+\??/, v) + ' does not give the page an unknown name gets ("' + got.title + '", not "' + unknown.title + '")');
    });
  });
  notes.push('address names: ' + n + ' address(es) naming a property every object has, each given the page an unknown name gets');
}

/* ---------- page tools: find boxes on Sources and the glossary, topic filters, shelf order ----------
 *
 * A find box narrows what the reader may already see and nothing else. On
 * Sources it reads the publisher and the title a card prints: a word that
 * stands only in titles the rule holds back or redacts must find nothing,
 * or typing a guess would show that a hidden title holds it. The veils
 * print the same counts whatever is typed.
 */
function pageToolRules() {
  const vis = VCA.vis, R = (p) => routes.find((r) => r.pattern === p);
  const html = (p, params, q) => { const o = R(p).handler(params || {}, q || {}); return String((o && o.html) || ''); };
  const count = (h, re) => (h.match(re) || []).length;
  const veils = (h) => (h.match(/class="veil[ "][\s\S]*?<\/(?:div|section|p)>/g) || []).map((v) => v.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).join('|');
  let hidden = 0, positions = 0, chipsFolded = 0, chipsOpen = 0, clearsRead = 0;
  [STATES[0], STATES[Math.floor(STATES.length / 2)]].forEach((st) => {
    st.setup(); positions++;
    const full = html('/sources/:key?', {}, { n: 100000 });
    if (!/name="find"[^>]*data-input="find-text"|data-input="find-text"[^>]*name="find"/.test(full)) fail('page tools [' + st.name + ']: the Sources page has no find box');
    const printed = [], held = [];
    store.sources().forEach((x) => {
      const v = vis.source(x);
      const pub = String(x.publisher || '').toLowerCase();
      if (v.open && !v.redacted) printed.push(pub + ' ' + String(x.title || '').toLowerCase());
      else { printed.push(pub); held.push(String(x.title || '').toLowerCase()); }
    });
    const all = printed.join(' \n ');
    // Up to three words that stand only in a title the reader is not shown.
    const only = [];
    held.some((t) => { (t.match(/[a-z]{6,}/g) || []).some((w) => { if (all.indexOf(w) < 0 && only.indexOf(w) < 0) { only.push(w); return true; } return false; }); return only.length >= 3; });
    only.forEach((w) => {
      const h = html('/sources/:key?', {}, { find: w, n: 100000 });
      hidden++;
      if (count(h, /class="scard"/g)) fail('page tools [' + st.name + ']: the Sources find box shows ' + count(h, /class="scard"/g) + ' card(s) for a word that stands only in a title held back');
      if (!/None you can open match/.test(h)) fail('page tools [' + st.name + ']: the Sources find box does not say that nothing the reader can open matches a word from a held title');
      if (veils(h) !== veils(full)) fail('page tools [' + st.name + ']: typing in the Sources find box changes what the veil prints');
    });
    const pub = (store.sources().find((x) => vis.source(x).open && /^[A-Za-z]{4,}$/.test(String(x.publisher || ''))) || {}).publisher;
    if (pub) {
      const h = html('/sources/:key?', {}, { find: pub, n: 100000 });
      const n = count(h, /class="scard"/g);
      if (!n || n >= count(full, /class="scard"/g)) fail('page tools [' + st.name + ']: finding "' + pub + '" on Sources leaves ' + n + ' of ' + count(full, /class="scard"/g) + ' cards');
      ['cited', 'new'].forEach((k) => { if (count(html('/sources/:key?', {}, { find: pub, sort: k, n: 100000 }), /class="scard"/g) !== n) fail('page tools [' + st.name + ']: Sort by ' + k + ' changes how many sources match "' + pub + '"'); });
    }
    const g = html('/glossary'), links = (h) => (h.match(/href="#\/e\/[^"]+"/g) || []);
    const word = (/href="#\/e\/[^"]+"[^>]*>(?:<[^>]+>)*([A-Za-z]{5,})/.exec(g) || [])[1];
    if (!/data-input="find-text"/.test(g)) fail('page tools [' + st.name + ']: the glossary has no find box');
    if (word) {
      const some = html('/glossary', {}, { find: word }), inFull = new Set(links(g)), got = links(some);
      if (!got.length || got.length >= inFull.size) fail('page tools [' + st.name + ']: finding "' + word + '" in the glossary leaves ' + got.length + ' of ' + inFull.size + ' links');
      got.forEach((k) => { if (!inFull.has(k)) fail('page tools [' + st.name + ']: finding "' + word + '" in the glossary shows ' + k + ', which the whole glossary does not'); });
      if (veils(some) !== veils(g)) fail('page tools [' + st.name + ']: typing in the glossary find box changes what the veil prints');
    }
    store.domains().slice(0, 4).forEach((d) => {
      const plain = html('/topic/:domain', { domain: d.code });
      if (!/data-act="facet"/.test(plain)) return;
      if (!/<details class="fold">(?:(?!<\/details>)[\s\S])*data-act="facet"/.test(plain)) fail('page tools [' + st.name + ']: the filters of the topic page ' + d.code + ' are not folded');
      const st1 = (/data-group="status" data-value="([a-z-]+)"/.exec(plain) || [])[1];
      if (st1 && !/<details class="fold" open>(?:(?!<\/details>)[\s\S])*data-act="facet"/.test(html('/topic/:domain', { domain: d.code }, { status: st1 }))) fail('page tools [' + st.name + ']: the topic page ' + d.code + ' closes its filters while one is on');
    });
    // The chips above a list (UX-054, P1): more than ten wait in a fold that
    // names what it filters by; closed on the bare address, open while a
    // filter is on. Ten or fewer stay in the open. Every list of a kind, and
    // the Sources page.
    const chipRule = (what, pattern, params) => {
      const plain = html(pattern, params);
      const chips = count(plain, /class="facet(?: facet--all)?"/g);
      if (!chips) return;
      const inFold = (h) => /<details class="fold"(?: open)?>(?:(?!<\/details>)[\s\S])*data-act="facet"/.test(h);
      const openFold = (h) => /<details class="fold" open>(?:(?!<\/details>)[\s\S])*data-act="facet"/.test(h);
      if (chips > 10 && !inFold(plain)) fail('page tools [' + st.name + ']: ' + what + ' prints ' + chips + ' filter chips in the open');
      if (chips <= 10 && inFold(plain)) fail('page tools [' + st.name + ']: ' + what + ' folds ' + chips + ' filter chips, a row or two');
      if (!inFold(plain)) { chipsOpen++; return; }
      chipsFolded++;
      if (openFold(plain)) fail('page tools [' + st.name + ']: ' + what + ' opens its filters with none on');
      if (!/<span class="fold-sum">Filter by [a-z][^<]*<\/span>/.test(plain)) fail('page tools [' + st.name + ']: the fold over the filters of ' + what + ' does not say what it filters by');
      const one = /data-group="([^"]+)" data-value="([^"]+)" aria-pressed="false">/.exec(plain);
      if (!one) return;
      const q = {}; q[one[1]] = one[2];
      const on = html(pattern, params, q);
      if (!/aria-pressed="true"/.test(on.replace(/class="facet facet--all"[^>]*>/g, ''))) fail('page tools [' + st.name + ']: ?' + one[1] + '=' + one[2] + ' on ' + what + ' presses no chip');
      if (inFold(on) && !openFold(on)) fail('page tools [' + st.name + ']: ' + what + ' closes its filters while ?' + one[1] + '=' + one[2] + ' is on');
    };
    Array.from(new Set(store.entities().map((e) => e.type))).forEach((t) => chipRule('the list of ' + t, '/browse/:type', { type: t }));
    chipRule('the Sources page', '/sources/:key?', {});
    // "Clear filters" on a list of a kind (UX-055's rider): there whenever a
    // chip of any row is on, absent on the bare list, and it clears the chips
    // and the place only: the order the reader chose stays in its address.
    const clearHref = (h) => { const m = /<a[^>]*href="([^"]+)"[^>]*>(?:(?!<\/a>)[\s\S])*?Clear filters/.exec(h); return m ? m[1].replace(/&amp;/g, '&') : null; };
    Array.from(new Set(store.entities().map((e) => e.type))).forEach((t) => {
      const plain = html('/browse/:type', { type: t });
      if (!count(plain, /class="facet(?: facet--all)?"/g)) return;
      if (clearHref(plain)) fail('page tools [' + st.name + ']: the bare list of ' + t + ' offers "Clear filters"');
      const sel = /<select[^>]*name="sort"[^>]*>([\s\S]*?)<\/select>/.exec(plain);
      const sort = sel ? (/<option value="([^"]+)"/.exec(sel[1]) || [])[1] : null;
      const groups = Array.from(new Set((plain.match(/data-act="facet" data-group="[^"]+"/g) || []).map((x) => /data-group="([^"]+)"/.exec(x)[1])));
      groups.forEach((g) => {
        const one = new RegExp('data-group="' + g + '" data-value="([^"]+)" aria-pressed="false">').exec(plain);
        if (!one) return;
        const q = {}; q[g] = one[1]; if (sort) q.sort = sort;
        const on = html('/browse/:type', { type: t }, q);
        if (!/class="ecard|<tbody|class="erow/.test(on)) return;
        const to = clearHref(on);
        clearsRead++;
        if (!to) { fail('page tools [' + st.name + ']: ?' + g + '=' + one[1] + ' on the list of ' + t + ' has no "Clear filters"'); return; }
        if (to.indexOf(g + '=') >= 0 || /[?&]region=/.test(to)) fail('page tools [' + st.name + ']: "Clear filters" on the list of ' + t + ' keeps a filter: ' + to);
        if (sort && to.indexOf('sort=' + sort) < 0) fail('page tools [' + st.name + ']: "Clear filters" on the list of ' + t + ' drops the order the reader chose (' + to + ')');
      });
    });
    // Sources leads with its find box and its list (UX-055): the table of
    // tiers is inside a closed fold that says what it is, ahead of the find
    // box, so one press from the top of the page reaches it.
    const src = html('/sources/:key?', {});
    const tiers = /<details class="fold"( open)?><summary>(?:(?!<\/summary>)[\s\S])*What the tiers mean(?:(?!<\/details>)[\s\S])*<\/details>/.exec(src);
    if (!tiers) fail('page tools [' + st.name + ']: the Sources page has no fold named "What the tiers mean"');
    else {
      if (tiers[1]) fail('page tools [' + st.name + ']: the Sources page opens its table of tiers');
      if (!/<table/.test(tiers[0]) || /<table/.test(src.replace(tiers[0], ''))) fail('page tools [' + st.name + ']: the table of tiers is not inside its fold, or another table stands outside it');
      const find = src.search(/data-input="find-text"/), card = src.search(/class="scard"/);
      if (!(tiers.index < find && (card < 0 || find < card))) fail('page tools [' + st.name + ']: the Sources page does not go fold of tiers, find box, list');
      if (/<section/.test(src.slice(src.search(/<\/header>/), tiers.index))) fail('page tools [' + st.name + ']: a section stands between the head of the Sources page and its fold of tiers');
    }
  });
  if (!clearsRead) fail('page tools: no "Clear filters" was read on any list, so that rule was not tested');
  if (!chipsFolded) fail('page tools: no list folded its filter chips, so that rule was not tested');
  // A list of disputes prints questions; the positions print on asking
  // (?view=full) and on each question's own page. Both views list the same
  // questions.
  profile.reset();
  [['/disputes/:key?', {}], ['/pulse/:shelf?', { shelf: 'debates' }]].forEach((p) => {
    const qs = (h) => (h.match(/class="dq"><a href="[^"]+"/g) || []).join(' ');
    const a = html(p[0], p[1]), b = html(p[0], p[1], { view: 'full' });
    if (!qs(a)) return;
    if (/class="pos[ "]/.test(a.split('class="dq"').slice(1).join(''))) fail('page tools: ' + p[0] + ' prints positions in its list of questions');
    if (!/class="pos[ "]/.test(b)) fail('page tools: ' + p[0] + '?view=full prints no position');
    if (qs(a) !== qs(b)) fail('page tools: ' + p[0] + ' lists other questions with ?view=full');
    if (!/data-act="know-view"/.test(a)) fail('page tools: ' + p[0] + ' has no way to show both positions');
  });
  notes.push('page tools: ' + hidden + ' word(s) from held source titles find nothing; find boxes on Sources and the glossary narrow to what was already shown and leave the veils as they were; topic filters folded, open when one is on; ' + chipsFolded + ' list(s) fold more than ten filter chips and open them while one is on, ' + chipsOpen + ' keep ten or fewer in the open (every list of a kind and the Sources page); "Clear filters" read with ' + clearsRead + ' chip(s) on, one of each row, clears the chips and keeps the order; Sources leads with its find box, its tiers in a closed fold above it; at ' + positions + ' positions');
}

/* ---------- the front page's brief of the next hour ----------
   A reader who is playing gets up to three lines under their place: what
   closes next, what the mission just finished opened, whether a problem is
   recorded for where they are. Each figure must equal what the play pages
   say (the Before page's count, the cards under "Where you are" on Stuck),
   and the brief must print and link nothing the reader may not open: at
   every story mission as the bookmark, at the strictest spoiler setting and
   the default, and with a held entry planted as a thing just opened. */
function frontBriefRules() {
  const vis = VCA.vis, V = VCA.views;
  if (!V.frontBrief || !V.briefLines) { fail('front brief: VCA.views.frontBrief is missing'); return; }
  const text = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const word = (n) => new RegExp('(^|[^A-Za-z0-9])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9])');
  const stuck = routes.find((r) => r.pattern === '/stuck');
  [['no position set', () => profile.reset()], ['not started', () => { profile.reset(); profile.placeAt({ stage: 'before' }); }],
    ['finished', () => { profile.reset(); profile.placeAt({ stage: 'finished' }); }]].forEach(([name, set]) => {
    set(); if (V.frontBrief() !== '') fail('front brief [' + name + ']: a brief is printed for a reader who is not playing');
  });
  let places = 0, lines = 0, links = 0, hereChecked = 0, todays = 0, todayMore = 0, mixedSaid = 0, passedOver = 0, noneNear = 0;
  const kinds = { closes: 0, coming: 0, opened: 0, stuck: 0 };
  const today = routes.find((r) => r.pattern === '/today');
  const num = (m) => (m ? +String(m[1]).replace(/,/g, '') : 0);
  // The windows a row can have other than closing when the mission starts,
  // with the words the brief and the Today panel both end their count on.
  const WINDOWS = [{ code: 'during', words: 'can only be had during it', say: 'can only be had during the mission' },
    { code: 'risk', words: 'can be lost during it', say: 'can be lost during the mission' }];
  const saidOf = { during: 0, risk: 0 };
  // How near a point where nothing closes at the start must be to earn the line.
  const NEAR = 3;
  store.missions().forEach((m) => {
    [0, null].forEach((ceiling) => {
      profile.reset(); profile.placeAt({ mission: m.key });
      if (ceiling !== null) profile.set({ ceiling: ceiling });
      if (profile.get().stage !== 'playing') return;
      const tag = 'front brief [after ' + m.key + (ceiling === null ? '' : ', ceiling ' + ceiling) + ']: ';
      const html = V.frontBrief(), got = V.briefLines(), by = {};
      got.forEach((l) => { by[l.key] = l; kinds[l.key]++; lines++; });
      places++;
      // Closes next: there exactly when the play pages have a next closing
      // point, with their count.
      // A row had only during the mission, or one that can be lost during
      // it (UX-039), is counted in its own words and never among the rows
      // that close when the mission starts: the line object, the printed
      // sentence and the Today page's panel must agree, window by window.
      // The brief's point, worked out here on its own: the first point ahead
      // that is within NEAR story missions, or has a row that closes when it
      // starts, or is a point of no return. A point further off where
      // nothing closes at the start asks nothing of the reader yet and is
      // passed over.
      const first = V.nextClosing(), nonWindow = (it) => !WINDOWS.some((w) => w.code === it.window);
      const point = V.closingAhead().find((pt) => V.missionsUntil(pt) <= NEAR || pt.ponr || V.openAt(pt).some(nonWindow)) || null;
      const cl = by.closes || by.coming, same = !!(first && point && first.mission.key === point.mission.key);
      if (first && point && !same) passedOver++;
      if (first && !point) noneNear++;
      if (by.closes && by.coming) fail(tag + 'the brief prints both "Closes next" and "Coming up"');
      if (!!point !== !!cl) fail(tag + 'the brief should ' + (point ? 'speak of ' + point.mission.key : 'have no closing line') + ' and ' + (cl ? 'prints one' : 'prints none'));
      if (point && cl && cl.mission !== point.mission.key) fail(tag + 'the brief speaks of ' + cl.mission + '; the first point this reader can act on is ' + point.mission.key);
      if (point && cl) {
        const k = V.missionsUntil(point);
        const open = V.openAt(point), n = {};
        WINDOWS.forEach((w) => { n[w.code] = open.filter((it) => it.window === w.code).length; });
        const nOther = WINDOWS.reduce((t, w) => t + n[w.code], 0), nBefore = open.length - nOther;
        if (cl.count !== nBefore) fail(tag + 'the brief counts ' + cl.count + ' open row(s) that close when the mission starts, the play pages ' + nBefore);
        if ((cl.key === 'coming') !== (!nBefore && nOther > 0)) fail(tag + 'the line is "' + cl.key + '" with ' + nBefore + ' row(s) closing at the start and ' + nOther + ' of another window');
        const li = text((html.match(/<li data-brief="(?:closes|coming)">[\s\S]*?<\/li>/) || [''])[0]);
        const saidBefore = num(li.match(/([\d,]+) things? you have not ticked/));
        if (saidBefore !== nBefore) fail(tag + 'the brief says ' + saidBefore + ' thing(s) "you have not ticked" and ' + nBefore + ' open row(s) close when the mission starts (' + nOther + ' more are of another window)');
        if (/^\s*(Closes next|Coming up)\.\s+(Before|During) /.test(li)) fail(tag + 'the brief\'s link keeps the Before page\'s first word: ' + li.trim().slice(0, 60));
        const away = /your next story mission/.test(li) ? 1 : num(li.match(/([\d,]+) story missions away/));
        if (away !== Math.max(k, 1)) fail(tag + 'the brief puts the point ' + away + ' story mission(s) away; it is ' + k);
        if (cl.key === 'coming' && k > NEAR) fail(tag + 'a "Coming up" line for a point ' + k + ' story missions away: nothing closes at its start, and it is past ' + NEAR);
        // The link: #/before is the page of the reader's next closing point.
        // A point further on has its own address, and only when it may be named.
        const to = (html.match(/<li data-brief="(?:closes|coming)">[\s\S]*?<a href="([^"]+)"/) || [])[1];
        const want = !same && vis.entity(point.mission).open ? VCA.href('before', point.mission.key) : VCA.href('before');
        if (to !== want) fail(tag + 'the closing line links ' + to + '; it should link ' + (want === VCA.href('before') ? '#/before' : 'the point\'s own page'));
        // The Today page's own panel, as printed, when it is for the same point.
        const th = same ? text(String((today.handler({}, {}) || {}).html || '')) : '';
        const tBefore = th.match(/([\d,]+) tracked items? still open closes? when it starts/);
        let tAny = !!tBefore, kindsHere = nBefore ? 1 : 0;
        WINDOWS.forEach((w) => {
          const got = (cl.windows || {})[w.code] || 0, said = num(li.match(new RegExp('([\\d,]+) (?:things?|more) ' + w.words)));
          if (got !== n[w.code]) fail(tag + 'the brief counts ' + got + ' open row(s) that ' + w.say + ', the play pages ' + n[w.code]);
          if (said !== n[w.code]) fail(tag + 'the brief says ' + said + ' thing(s) ' + w.say + '; ' + n[w.code] + ' such row(s) are open');
          const t = th.match(new RegExp('([\\d,]+) (?:tracked items? still open|more) ' + w.words));
          if (t) tAny = true;
          if ((tBefore || t) && num(t) !== n[w.code]) fail(tag + 'the brief says ' + n[w.code] + ' row(s) ' + w.say + '; the Today page says ' + num(t));
          if (n[w.code]) { saidOf[w.code]++; kindsHere++; }
        });
        if (kindsHere > 1) mixedSaid++;
        // UX-045: the panel leaves out a row marked unlikely to be missed, as
        // openAt (and so the brief) does: one count, so a difference fails.
        const unlikely = point.items.filter((it) => VCA.ui.unlikelyMissable && VCA.ui.unlikelyMissable(it) && !WINDOWS.some((w) => w.code === it.window) && VCA.track.state(it.key) === 'open').length;
        if (tAny) {
          todays++;
          if (num(tBefore) !== nBefore && num(tBefore) === nBefore + unlikely) { todayMore++; fail(tag + 'the Today panel counts ' + num(tBefore) + ' row(s) closing when the mission starts, the brief ' + nBefore + ': the panel counts ' + unlikely + ' row(s) marked unlikely to be missed (UX-045)'); }
          else if (num(tBefore) !== nBefore) fail(tag + 'the brief says ' + nBefore + ' row(s) close when the mission starts; the Today page says ' + num(tBefore) + ' (' + unlikely + ' unlikely row(s) there)');
        }
      }
      (html.match(/href="#\/before\/[^"]+"/g) || []).forEach((h) => {
        const e = store.entity('mission:' + h.slice(15, -1));
        if (!e || !vis.entity(e).open) fail(tag + 'the brief links ' + h + ', a mission this reader may not open');
      });
      // Known problems: the number of cards the Stuck page shows under
      // "Where you are" with all of them asked for. They are said in the
      // place line, never as a line of their own.
      const saidStuck = num(text(V.frontPlace ? V.frontPlace(got) : '').match(/([\d,]+) known problems? here/));
      if (saidStuck !== (by.stuck ? by.stuck.count : 0)) fail(tag + 'the place line says ' + saidStuck + ' known problem(s) here and the brief counts ' + (by.stuck ? by.stuck.count : 0));
      if (/data-brief="stuck"/.test(html)) fail(tag + 'the known problems are printed as a line of their own; they are said in the place line');
      const sh = String((stuck.handler({}, { all: 'here' }) || {}).html || ''), at = sh.indexOf('id="stuck-here"');
      const cards = at < 0 ? 0 : (sh.slice(at, sh.indexOf('</section>', at)).match(/data-claim="/g) || []).length;
      hereChecked++;
      if ((by.stuck ? by.stuck.count : 0) !== cards) fail(tag + 'the brief counts ' + (by.stuck ? by.stuck.count : 0) + ' known problem(s) here and the Stuck page shows ' + cards + ' under "Where you are"');
      // Nothing held is linked or named. The names that could slip in: the
      // closing mission, the next mission, and every far end of an "unlocks"
      // link of the bookmark, whether the link's note is open or not.
      (html.match(/href="#\/e\/[^"]+"/g) || []).forEach((h) => {
        links++;
        const e = store.entity(h.slice(10, -1).replace('/', ':'));
        if (!e || !vis.entity(e).open) fail(tag + 'the brief links ' + h + ', which this reader may not open');
      });
      const t = text(html), nx = profile.nextMission ? profile.nextMission() : null;
      const near = [point && point.mission, first && first.mission, nx].concat((m.out || []).filter((r) => r.relation === 'unlocks').map((r) => store.entity(r.to))).filter(Boolean);
      near.forEach((e) => {
        if (vis.entity(e).open || String(e.name).length < 4) return;
        if (word(e.name).test(t)) fail(tag + 'the brief prints the held name of ' + e.key);
      });
      const openEnds = vis.edges(m, 'out', 'unlocks').map((r) => store.entity(r.to)).filter((e) => e && e.type !== 'mission' && vis.entity(e).open).length;
      if ((by.opened ? by.opened.count : 0) !== openEnds) fail(tag + 'the brief counts ' + (by.opened ? by.opened.count : 0) + ' thing(s) just opened; ' + openEnds + ' open one(s) are linked by an open note');
    });
  });
  if (!kinds.closes || !kinds.coming || !kinds.opened || !kinds.stuck) fail('front brief: a kind of line never printed (' + JSON.stringify(kinds) + '), so it was not tested');
  WINDOWS.forEach((w) => { if (!saidOf[w.code]) fail('front brief: no place had an open row that ' + w.say + ' at its next closing point, so that window was not tested'); });
  if (!mixedSaid) fail('front brief: no place had rows of two windows open at its next closing point, so a line of two counts was not tested');
  if (!todays) fail('front brief: the Today page printed no count for the next closing point at any place, so the brief was compared with no page');
  // The windows, by plant: a row that closes when the next closing mission
  // starts is given each window in turn (it must leave "you have not ticked"
  // and be said in that window's words), then a window the brief has no
  // words for (it must stay among the rows that close at the start).
  let windowPlants = 0;
  store.missions().some((x) => {
    profile.reset(); profile.placeAt({ mission: x.key });
    if (profile.get().stage !== 'playing') return false;
    const point = V.nextClosing();
    const all = store.checklists().reduce((a, c) => a.concat(c.items), []);
    // Two such rows, so that the point still closes something at its start
    // with one of them planted, and the brief stays on it.
    const plain = point ? V.openAt(point).filter((it) => !WINDOWS.some((w) => w.code === it.window)) : [];
    const row = plain.length >= 2 && plain.find((it) => all.indexOf(it) >= 0);
    if (!row) return false;
    const was = row.window, a = V.briefLines().find((l) => l.key === 'closes');
    if (!a) return false;
    try {
      WINDOWS.forEach((w) => {
        row.window = w.code;
        const b = V.briefLines().find((l) => l.key === 'closes' || l.key === 'coming');
        if (!b || b.count !== a.count - 1 || ((b.windows || {})[w.code] || 0) !== ((a.windows || {})[w.code] || 0) + 1) fail('front brief plant: a row marked as one that ' + w.say + ' (' + point.mission.key + ') is still counted as closing when it starts (' + a.count + ' to ' + (b ? b.count : 'no line') + ')');
        else if (text(V.frontBrief()).indexOf(w.words) < 0) fail('front brief plant: a row marked "' + w.code + '" is counted but the line does not say it "' + w.words + '"');
        windowPlants++;
      });
      row.window = 'no-such-window';
      const c = V.briefLines().find((l) => l.key === 'closes');
      if (!c || c.count !== a.count) fail('front brief plant: a row with a window the brief has no words for is not counted as closing when the mission starts (' + a.count + ' to ' + (c ? c.count : 'no line') + ')');
      windowPlants++;
    } finally { row.window = was; }
    return true;
  });
  // Passing over, by plant: at a place whose next closing point is further
  // off than NEAR and is not a point of no return, every row that closes at
  // its start is marked "during". The brief must leave that point.
  let overPlants = 0;
  store.missions().some((x) => {
    profile.reset(); profile.placeAt({ mission: x.key });
    if (profile.get().stage !== 'playing') return false;
    const point = V.nextClosing(), all = store.checklists().reduce((a, c) => a.concat(c.items), []);
    if (!point || point.ponr || V.missionsUntil(point) <= NEAR) return false;
    const plain = V.openAt(point).filter((it) => !WINDOWS.some((w) => w.code === it.window));
    const a = V.briefLines().find((l) => l.key === 'closes');
    if (!plain.length || !a || a.mission !== point.mission.key || plain.some((it) => all.indexOf(it) < 0)) return false;
    const was = plain.map((it) => it.window);
    try {
      plain.forEach((it) => { it.window = 'during'; });
      const b = V.briefLines().find((l) => l.key === 'closes' || l.key === 'coming');
      if (b && b.mission === point.mission.key) fail('front brief plant: with every row at ' + point.mission.key + ' (' + V.missionsUntil(point) + ' story missions away) marked as had only during it, the brief still speaks of it');
      overPlants++;
    } finally { plain.forEach((it, i) => { it.window = was[i]; }); }
    return true;
  });
  if (!overPlants) fail('front brief plant: no place has a far next closing point made of checklist rows, so passing over could not be planted');
  if (!passedOver) fail('front brief: at no place was a far point with nothing closing at its start passed over, so that rule was not tested');
  if (!windowPlants) fail('front brief plant: no open checklist row closes at any next closing point, so the windows could not be planted');
  // The plant: a held entry as a thing the bookmark just opened, first by a
  // link with no note (the entry's own grade must hold it), then by a link
  // whose note is held (the link must not be read at all).
  let plants = 0;
  const bm = store.missions().find((x) => { profile.reset(); profile.placeAt({ mission: x.key }); return profile.get().stage === 'playing' && (x.out || []).length; });
  if (bm) {
    profile.reset(); profile.placeAt({ mission: bm.key });
    const held = store.entities('vehicle').concat(store.entities('weapon'), store.entities('location')).find((x) => !x.isStub && !vis.entity(x).open && String(x.name).length >= 5);
    const open = store.entities('gear').concat(store.entities('weapon')).find((x) => !x.isStub && vis.entity(x).open && String(x.name).length >= 5 && !(bm.out || []).some((r) => r.to === x.key));
    const heldNote = store.claims().find((c) => !vis.claim(c).open && !vis.claim(c).action);
    const before = V.briefLines().filter((l) => l.key === 'opened').map((l) => l.count)[0] || 0;
    if (!held || !open || !heldNote) fail('front brief: nothing held to plant after ' + bm.key + ', so the plant cannot bite');
    else {
      [{ relation: 'unlocks', label: null, to: held.key, claim: null, note: null, name: held.name },
        { relation: 'unlocks', label: null, to: open.key, claim: heldNote.key, note: null, name: open.name }].forEach((edge, i) => {
        bm.out.push(edge);
        let h, n;
        try { h = V.frontBrief(); n = V.briefLines().filter((l) => l.key === 'opened').map((l) => l.count)[0] || 0; } finally { bm.out.splice(bm.out.indexOf(edge), 1); }
        plants++;
        if (word(edge.name).test(text(h)) || h.indexOf('#/e/' + edge.to.replace(':', '/') + '"') >= 0) fail('front brief plant: ' + (i ? 'a thing opened by a link whose note is held' : 'a held entry linked as just opened') + ' is printed (' + edge.to + ')');
        if (n !== before) fail('front brief plant: the count of things just opened moved from ' + before + ' to ' + n + ' for ' + (i ? 'a link whose note is held' : 'a held entry'));
      });
      // The plant bites: the same open entry by a link with no note is printed.
      const edge = { relation: 'unlocks', label: null, to: open.key, claim: null, note: null };
      bm.out.push(edge);
      let n2;
      try { n2 = V.briefLines().filter((l) => l.key === 'opened').map((l) => l.count)[0] || 0; } finally { bm.out.splice(bm.out.indexOf(edge), 1); }
      if (n2 !== before + 1) fail('front brief plant: an open entry linked as just opened did not raise the count (' + before + ' to ' + n2 + '), so the plant cannot bite');
    }
  }
  // The page carries it.
  profile.reset(); if (bm) profile.placeAt({ mission: bm.key });
  const front = String((routes.find((r) => r.pattern === '/').handler({}, {}) || {}).html || '');
  if (bm && front.indexOf('class="fp-brief"') < 0) fail('front brief: the front page of a reader who is playing does not carry the brief');
  // The first screen: the place, what closes, the search box; what just
  // opened stands under the box. Read at the first place that has both lines.
  const both = store.missions().find((x) => {
    profile.reset(); profile.placeAt({ mission: x.key });
    const ks = profile.get().stage === 'playing' ? V.briefLines().map((l) => l.key) : [];
    return ks.indexOf('opened') >= 0 && (ks.indexOf('closes') >= 0 || ks.indexOf('coming') >= 0);
  });
  if (!both) fail('front brief: no place has both a closing line and a thing just opened, so the order on the page could not be checked');
  else {
    const page = String((routes.find((r) => r.pattern === '/').handler({}, {}) || {}).html || '');
    const iSearch = page.indexOf('class="fp-search"'), iLead = page.search(/data-brief="(closes|coming)"/), iUnder = page.indexOf('data-brief="opened"');
    if (iSearch < 0 || iLead < 0 || iUnder < 0) fail('front brief: the front page after ' + both.key + ' lacks the closing line, the search box or what just opened');
    else {
      if (!(iLead < iSearch)) fail('front brief: the closing line is printed under the search box (after ' + both.key + ')');
      if (!(iUnder > iSearch)) fail('front brief: what just opened is printed above the search box (after ' + both.key + ')');
    }
  }
  profile.reset();
  notes.push('front brief: ' + lines + ' line(s) at ' + places + ' place(s) (every story mission as the bookmark, strictest and default spoiler setting): closes next ' + kinds.closes + ', coming up ' + kinds.coming + ', just opened ' + kinds.opened + ', known problems in the place line ' + kinds.stuck +
    '; at ' + passedOver + ' place(s) a far point with nothing closing at its start is passed over for one further on, at ' + noneNear + ' there is none to speak of (' + overPlants + ' plant)' +
    '; each count equals the play pages\' own, window by window (' + todays + ' Today panels and ' + hereChecked + ' Stuck pages read; ' + saidOf.during + ' place(s) with a row had only during the mission, ' + saidOf.risk + ' with one that can be lost during it, ' + mixedSaid + ' with rows of two windows or more; ' + windowPlants + ' window plant(s) hold' +
    (todayMore ? '; at ' + todayMore + ' place(s) the Today panel counts a row marked unlikely to be missed that openAt and the brief leave out' : '') + '); ' + links + ' entry link(s), none to a held entry; ' + plants + ' held plant(s) not printed, and the open plant is');
}

/* ---------- C1: no two options of one control share a label ----------
   Every tab row, chip row, "On this page" row and select that any route
   prints, at five positions: two options with one label cannot be chosen
   between. (A tab row that folds its lesser tabs under "More" prints them
   twice by design; the fold is left out of the reading.) */
// A function, not a constant: the cases that use it are called above this line.
function walkStates() { return [0, 1, 4, 6, STATES.length - 1].map((i) => STATES[i]).filter(Boolean); }
function eachRender(fn) {
  walkStates().forEach((st) => {
    st.setup();
    routes.forEach((r) => {
      paramSets(r).slice(0, 60).forEach((params) => {
        let o;
        try { o = r.handler(params, {}); } catch (err) { fail('walk: ' + r.pattern + ' ' + JSON.stringify(params) + ' throws [' + st.name + ']: ' + err.message); return; }
        fn(r, params, String((o && o.html) || ''), st);
      });
    });
  });
  profile.reset();
}
function controlLabelRules() {
  const plain = (x) => x.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const kinds = {
    'tab row': { row: /<nav class="tabs"[\s\S]*?<\/nav>/g, clean: (h) => h.replace(/<details class="tabs-more">[\s\S]*?<\/details>/g, ''), label: /class="tab"[^>]*><span>([\s\S]*?)<\/span>/g },
    'chip row': { row: /<div class="facet-row"[\s\S]*?<\/div>/g, clean: (h) => h, label: /<button[^>]*class="facet[^"]*"[^>]*>(?:<span class="st-mark[\s\S]*?<\/span>)?(?:<svg[\s\S]*?<\/svg>)?<span>([\s\S]*?)<\/span>/g },
    '"On this page" row': { row: /<nav class="jump"[\s\S]*?<\/nav>/g, clean: (h) => h.replace(/<span class="jump-n">[\s\S]*?<\/span>/g, ''), label: /class="jump-b"[^>]*>([\s\S]*?)<\/button>/g },
    'select': { row: /<select[\s\S]*?<\/select>/g, clean: (h) => h, label: /<option[^>]*>([\s\S]*?)<\/option>/g }
  };
  const read = {}, said = {};
  Object.keys(kinds).forEach((k) => { read[k] = 0; });
  eachRender((r, params, html, st) => {
    Object.keys(kinds).forEach((k) => {
      const d = kinds[k];
      (html.match(d.row) || []).forEach((row) => {
        const labels = []; let m; const body = d.clean(row);
        d.label.lastIndex = 0;
        while ((m = d.label.exec(body))) labels.push(plain(m[1]));
        if (labels.length < 2) return;
        read[k]++;
        const twice = labels.filter((x, i) => x && labels.indexOf(x) !== i);
        const key = k + ' ' + r.pattern + ' ' + twice[0];
        if (twice.length && !said[key]) {
          said[key] = true;
          fail('control labels: a ' + k + ' on ' + r.pattern + ' ' + JSON.stringify(params) + ' has ' + (twice.length + 1) + ' options named "' + twice[0] + '" [' + st.name + ']: ' + labels.join(' | ').slice(0, 160));
        }
      });
    });
  });
  Object.keys(kinds).forEach((k) => { if (!read[k]) fail('control labels: no ' + k + ' of two or more options was read, so the rule was not tested on that kind of control'); });
  notes.push('control labels: ' + Object.keys(kinds).map((k) => read[k] + ' ' + k + '(s)').join(', ') + ' read at ' + walkStates().length + ' positions; no two options of one control share a label');
}

/* ---------- P5: a trail on every page below the top level ----------
   The top level is what the dock and the nameplate reach in one press: the
   front page, Browse, Search, Track, and About (whose own tabs are its way
   around). Every other page prints a trail, whatever the reader's place and
   whether or not the address names a thing that exists. The renders listed
   as waiting are known not to; a listed one that prints its trail at every
   position fails too, so the list cannot outlive its reason. */
function pageTrailRules() {
  const TOP = { '/': 1, '/browse': 1, '/search': 1, '/track': 1 };
  const isTop = (r, params) => TOP[r.pattern] || (r.pattern === '/about/:page?' && !params.page);
  const WAITING = {
  };
  const without = {}; let pages = 0, waiting = 0;
  eachRender((r, params, html, st) => {
    if (isTop(r, params)) return;
    pages++;
    if (/<nav class="crumbs"/.test(html)) return;
    const key = r.pattern + ' ' + JSON.stringify(params);
    without[key] = (without[key] || 0) + 1;
    if (WAITING[key]) { waiting++; return; }
    fail('page trails: ' + key + ' prints no trail [' + st.name + ']');
  });
  Object.keys(WAITING).forEach((key) => { if (!without[key]) fail('page trails: ' + key + ' is listed as waiting (' + WAITING[key] + ') and now prints its trail at every position; take it off the list'); });
  if (!pages) fail('page trails: no page below the top level was rendered, so the rule was not tested');
  notes.push('page trails: ' + pages + ' render(s) below the top level at ' + walkStates().length + ' positions; all print a trail but ' + waiting + ' render(s) of ' + Object.keys(WAITING).length + ' address(es) listed as waiting');
}

/* ---------- a newer edition ----------
   A page left open reads edition.json and says when the site has moved on.
   The line must appear for a changed digest and for nothing else: not for
   an equal reading, and not for a read that failed or came back broken
   (the page then says nothing). And the file the build wrote must name the
   data this page loaded, or every reader would be told to reload at once. */
function editionRules() {
  const ed = VCA.edition;
  if (!ed || !ed.newer || !ed.seen || !ed.reset) { fail('edition: js/app.js does not expose the compare the notice uses'); return; }
  const digest = store.meta.digest;
  if (!digest) { fail('edition: the store carries no data digest, so a page cannot tell its own edition'); return; }
  const same = (site) => ({ data: digest, site: site });
  const runs = [
    ['an equal reading', [same('s1'), same('s1')], false],
    ['a changed site digest', [same('s1'), same('s2')], true],
    ['a changed data digest', [same('s1'), { data: digest + 'x', site: 's1' }], true],
    ['a data digest that differs at the first reading', [{ data: digest + 'x', site: 's1' }], true],
    ['a read that failed', [same('s1'), null], false],
    ['a failed first read, then an equal one', [null, same('s1'), same('s1')], false],
    ['a failed first read, then a change', [null, same('s1'), same('s2')], true],
    ['a reading that is not an object', [same('s1'), 'edition'], false],
    ['a reading without digests', [same('s1'), {}], false],
    ['empty digests', [same('s1'), { data: '', site: '' }], false]
  ];
  runs.forEach(([name, readings, want]) => {
    ed.reset();
    let got = false;
    readings.forEach((r) => { got = ed.seen(r); });
    if (got !== want) fail('edition: ' + name + (want ? ' did not show' : ' showed') + ' the newer-edition line');
  });
  // A page that carries its own edition (the meta tag the build writes)
  // needs no first reading to learn it.
  ed.reset('s1');
  if (ed.seen(same('s1'))) fail('edition: a page that carries its edition calls an equal first reading newer');
  ed.reset('s1');
  if (!ed.seen(same('s2'))) fail('edition: a page that carries its edition misses a site digest that differs at the first reading');
  ed.reset();
  let stamp = null;
  try { stamp = JSON.parse(fs.readFileSync(path.join(ROOT, 'edition.json'), 'utf8')); } catch (e) { stamp = null; }
  if (!stamp) fail('edition: edition.json is missing or does not parse: run python tools/build.py');
  else {
    if (stamp.data !== digest) fail('edition: edition.json names another data digest than the export, so every page would be told a newer edition is out');
    if (!/^[0-9a-f]{40}$/.test(String(stamp.site))) fail('edition: edition.json carries no site digest');
    // The page and the file are written by one build: the page carries the
    // same digest, and every script and style address on it is stamped.
    const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const own = (page.match(/<meta name="vca-edition" content="([^"]*)"/) || [])[1];
    if (own !== stamp.site) fail('edition: index.html carries the edition ' + JSON.stringify(own) + ', edition.json ' + JSON.stringify(stamp.site) + ': run python tools/build.py');
    const bare = (page.match(/(?:src|href|content)="(?:js|css)\/[A-Za-z0-9._-]+\.(?:js|css)"/g) || []);
    if (bare.length) fail('edition: ' + bare.length + ' script or style address(es) in index.html carry no stamp (' + bare[0] + '): run python tools/build.py');
    ['js/kb-index.js', 'js/kb-rank.js', 'js/kb-schema.js'].forEach((f) => {
      if (page.indexOf('<meta name="vca-file" content="' + f + '?v=') < 0) fail('edition: index.html does not name ' + f + ' with its stamp, so the page would ask for it bare');
    });
    if (VCA.stamped('js/kb-index.js') !== 'js/kb-index.js') fail('edition: without a page, a file asked for later should keep its bare path');
    if (ed.seen(stamp) || ed.seen(stamp)) fail('edition: the page calls its own edition newer');
    ed.reset();
  }
  notes.push('edition: the newer-edition line shows for a changed data or site digest (4 cases) and not for an equal, failed or broken reading (6); a page that carries its edition needs no first reading; edition.json names the data this page loaded and index.html the same edition, with every script and style address stamped');
}

/* ---------- the Price cell points only at a section that prints ----------
 * "see How to get it" only on a weapon page that shows How to get it. At
 * every smoke position, over every open weapon.
 */
// Checklist group headings (round thirty): several groups the reader may not
// see yet all print as one stand-in. No list may print one heading twice, and
// a numbered run ("(1 of 5)" ...) counts from 1 to n in page order.
function groupHeadsFixture() {
  const R = routes.find((r) => r.pattern === '/track/:list');
  const lists = store.checklists ? store.checklists().map((c) => c.key) : [];
  let pages = 0, numbered = 0, twice = 0;
  STATES.forEach((st) => {
    st.setup();
    lists.forEach((k) => {
      const h = String((R.handler({ list: k }, {}) || {}).html || '');
      pages++;
      const heads = [...h.matchAll(/<h3 class="shead-title"[^>]*>([\s\S]*?)<span class="shead-count">|<h3 class="shead-title"[^>]*>([^<]*)<\/h3>|<span class="fold-sum">([\s\S]*?)<\/span>/g)]
        .map((m) => (m[1] || m[2] || m[3] || '').replace(/<[^>]+>/g, '').trim()).filter(Boolean);
      const seen = new Set();
      heads.forEach((t) => {
        if (seen.has(t)) { twice++; fail('group headings [' + st.name + '] /track/' + k + ': "' + t + '" is printed twice'); }
        seen.add(t);
      });
      const runs = new Map();
      heads.forEach((t) => {
        const m = t.match(/^(.*) \((\d+) of (\d+)\)$/);
        if (!m) return;
        numbered++;
        const r = runs.get(m[1]) || { next: 1, of: +m[3] };
        if (+m[2] !== r.next || +m[3] !== r.of) fail('group headings [' + st.name + '] /track/' + k + ': "' + t + '" out of order (expected ' + r.next + ' of ' + r.of + ')');
        r.next = +m[2] + 1; runs.set(m[1], r);
      });
      runs.forEach((r, base) => { if (r.next - 1 !== r.of) fail('group headings [' + st.name + '] /track/' + k + ': "' + base + '" numbered to ' + (r.next - 1) + ' of ' + r.of); });
    });
  });
  profile.reset();
  notes.push('group headings: ' + pages + ' checklist page(s), ' + numbered + ' numbered heading(s), ' + (twice ? twice + ' printed twice' : 'none printed twice'));
}

// A source held because its key or address spells a held name (D-089): its
// own page is reached only by its address, and must not print the key in any
// form, attributes included (the peek scope is an opaque token).
function heldSourceKeyFixture() {
  const R = routes.find((r) => r.pattern === '/sources/:key?');
  let pages = 0, carry = 0;
  STATES.forEach((st) => {
    st.setup();
    store.sources().forEach((src) => {
      const vs = vis.source(src);
      if (vs.open || !vs.address) return;
      pages++;
      const h = String((R.handler({ key: src.key }, {}) || {}).html || '');
      if (h.indexOf(src.key) >= 0) carry++, fail('held source key [' + st.name + '] /sources/' + src.key + ': the page prints its own key');
    });
  });
  profile.reset();
  notes.push('held source keys: ' + pages + ' held source page(s) rendered, ' + (carry ? carry + ' print their own key' : 'none prints its own key'));
}

// An open name guards only itself, as whole words: "Brian" is no guard on the
// held "Briana", which once printed in any sentence because the guard matched
// its first five letters. At every position, each held one-word person or
// group whose name has an open name inside it (not as a whole word) is put in
// a plain sentence; the redactor must not print it. "Inside" is read by
// any alphabet, so a name cut off by an accented letter is tried too. Each open name the
// guard covers must still be guarded with "'s" and with a plural "s".
function guardBoundsFixture() {
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let tried = 0, printed = 0, ended = 0, lost = 0;
  STATES.forEach((st) => {
    st.setup();
    const prot = vis.protectedNames().map((x) => x.toLowerCase());
    vis.heldNames().forEach((h) => {
      // Every held name and alias, of any kind, where an open guarded name
      // starts a word inside it and is cut off by a letter or digit of any
      // alphabet: "Brian" in "Briana", "Jos" in "José". Only these pairs can
      // slip past a guard bounded by A to Z; they are the ones tried.
      const lc = h.name.toLowerCase();
      if (prot.indexOf(lc) >= 0) return;
      if (!prot.some((p) => new RegExp('(^|[^\\p{L}\\p{N}])' + esc(p) + '[\\p{L}\\p{N}]', 'u').test(lc))) return;
      tried++;
      const out = vis.redact('Later that night ' + h.name + ' calls again.');
      if (new RegExp('(^|[^A-Za-z0-9])' + esc(h.name) + '(?![A-Za-z0-9])').test(out)) { printed++; fail('guard bounds [' + st.name + ']: the held ' + h.key + (h.alias ? ' (its alias "' + h.name + '")' : '') + ' prints in a plain sentence, guarded by an open name inside its own'); }
    });
    // The guard still covers an open name's possessive and plural.
    const openForm = new Map();
    store.entities().forEach((e) => { if (vis.entity(e).open) [e.name].concat(e.aliases || []).forEach((n) => { if (n && !openForm.has(n.toLowerCase())) openForm.set(n.toLowerCase(), n); }); });
    prot.forEach((p) => {
      const n = openForm.get(p);
      if (!n || /[^A-Za-z0-9]$/.test(n)) return;
      [['possessive', 'Later ' + n + '\'s car is gone.', n + '\'s'], ['plural', 'Two ' + n + 's were seen.', n + 's']].forEach(([kind, line, want]) => {
        ended++;
        if (vis.redact(line).indexOf(want) < 0) { lost++; fail('guard bounds [' + st.name + ']: the open name "' + n + '" is no longer guarded in its ' + kind + ' ("' + want + '")'); }
      });
    });
  });
  profile.reset();
  notes.push('guard bounds: ' + tried + ' held name(s) with an open name inside them tried, ' + (printed ? printed + ' printed' : 'none printed') + '; ' + ended + ' possessive and plural line(s), ' + (lost ? lost + ' not guarded' : 'all guarded'));
}

// An open entry whose own name contains, as whole words, the name of an entry
// held at the same position prints that held name in every title, row and
// result (titles go through vis.name, which asks only whether the entry itself
// is open). Each such pair is graded, renamed, or reviewed in
// tools/name-in-name-reviewed.json with a why.
function nameInNameFixture() {
  // Read here, not at the top level: the fixture is called before this point in the file.
  const NIN_FILE = path.join(ROOT, 'tools', 'name-in-name-reviewed.json');
  let reviewed = [];
  try { reviewed = JSON.parse(fs.readFileSync(NIN_FILE, 'utf8')).pairs || []; } catch (err) { fail('names in names: tools/name-in-name-reviewed.json does not parse: ' + err.message); return; }
  const ok = new Set(reviewed.map((r) => r.open + ' > ' + r.held)), met = new Set();
  const ntp = new Set(store.rows('not_person_phrase').map((r) => String(r.phrase).toLowerCase()));
  const words = (x) => String(x).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const namesOf = (e) => [e.name].concat(e.aliases || []).filter((n) => n && String(n).trim().length > 1);
  // Smoke's own planted entries (the clip fixture's held name inside an open
  // place, on purpose) are not the data under review.
  const ents = store.entities().filter((e) => !/^[a-z-]+:smoke-/.test(e.key));
  let pairs = 0, states = 0;
  STATES.forEach((st) => {
    st.setup(); states++;
    const open = [], held = new Map(), openForms = new Set();
    ents.forEach((e) => { if (vis.entity(e).open) { open.push(e); namesOf(e).forEach((n) => openForms.add(words(n).join(' '))); } });
    ents.forEach((e) => { if (vis.entity(e).open) return; namesOf(e).forEach((n) => { const f = words(n).join(' '); if (f && !openForms.has(f)) { if (!held.has(f)) held.set(f, []); held.get(f).push(e.key); } }); });
    open.forEach((o) => {
      const w = words(o.name), whole = w.join(' ');
      if (ntp.has(String(o.name).toLowerCase())) return;
      const seen = new Set();
      for (let i = 0; i < w.length; i++) for (let j = i + 1; j <= Math.min(w.length, i + 6); j++) {
        const f = w.slice(i, j).join(' ');
        if (f === whole || !held.has(f)) continue;
        held.get(f).forEach((hk) => {
          if (hk === o.key || seen.has(hk)) return; seen.add(hk);
          const id = o.key + ' > ' + hk; pairs++;
          if (ok.has(id)) { met.add(id); return; }
          fail('names in names [' + st.name + '] ' + o.key + ': its name contains the name of ' + hk + ', held here; grade it, rename it, or review the pair in tools/name-in-name-reviewed.json');
        });
      }
    });
  });
  profile.reset();
  reviewed.forEach((r) => { const id = r.open + ' > ' + r.held; if (!met.has(id)) fail('names in names: ' + id + ' (tools/name-in-name-reviewed.json) no longer occurs at any position; take the row out'); if (!r.why) fail('names in names: ' + id + ' has no why'); });
  notes.push('names in names: ' + states + ' position(s), ' + pairs + ' open name(s) containing a held one, ' + met.size + ' of ' + reviewed.length + ' reviewed pair(s) met');
}

function priceCellFixture() {
  const R = routes.find((r) => r.pattern === '/e/:type/:slug');
  let n = 0;
  STATES.forEach((st) => {
    st.setup();
    store.entities('weapon').forEach((w) => {
      if (!VCA.vis.entity(w).open) return;
      const h = String((R.handler({ type: w.type, slug: w.slug }, {}) || {}).html || '');
      if (h.indexOf('see How to get it') < 0) return;
      n++;
      if (!/<dt>How to get it<\/dt>/.test(h)) fail('price cell [' + st.name + ']: ' + w.key + ' says "see How to get it" and the page has no How to get it');
    });
  });
  // The plant: an open weapon sold nowhere loses its acquisition for the test.
  profile.reset(); profile.placeAt({ stage: 'finished' });
  const w = store.entities('weapon').find((x) => VCA.vis.entity(x).open && x.sub && x.sub.acquisition && !(x.out || []).some((r) => r.relation === 'sold-at') && !x.isStub);
  if (!w) { fail('price cell fixture: no open weapon sold nowhere with an acquisition to plant with'); return; }
  const keep = w.sub.acquisition; w.sub.acquisition = null;
  try {
    const h = String((R.handler({ type: w.type, slug: w.slug }, {}) || {}).html || '');
    if (h.indexOf('see How to get it') >= 0) fail('price cell fixture [finished]: ' + w.key + ' with no acquisition still says "see How to get it"');
    if (h.indexOf('No shop documented') < 0) fail('price cell fixture [finished]: ' + w.key + ' with no acquisition does not say no shop is documented');
  } finally { w.sub.acquisition = keep; profile.reset(); }
  notes.push('price cell: ' + n + ' weapon page(s) point at How to get it, each one showing it');
}

dataKindFixture();
tieFixtures();
oneWordFixture();
notPersonPhrases();
bylineFixture();
actionMissionFixture();
abbrevFixture();
endingsFixture();
aliasVeilFixture();
searchHeldNameFixture();
storyTrophyFixture();
chapterLinkFixture();
leadFixture();
memberFixture();
whereFixture();
priceToFixture();
nameAheadFixture();
keyChapters();
sourceTitles();

// The route-table fixtures (kept, street, ahead, clip, the held note) are
// judged in finalReport, on the whole run.

/* ---------- every dispute's corrections page (round eleven) ----------
 * The route table renders one dispute. A held dispute's report page must not
 * carry its notes' keys, so every dispute is hunted at every position. */
caseOf(function everyDisputeReport() {
  const about = routes.find((r) => /^\/about/.test(r.pattern));
  if (!about) return;
  for (const st of STATES) {
    if (st.name === 'finished') continue;
    st.setup();
    const hunt = huntSetup(VCA);
    for (const d of store.disputes()) {
      calls++;
      let out;
      try { out = about.handler({ page: 'corrections' }, { d: d.key }); } catch (err) { fail('threw: /about corrections ?d=' + d.key + ' [' + st.name + ']'); continue; }
      if (typeof out === 'string') out = { title: '', html: out };
      huntPage(hunt, out.html, out.title, null, ['corrections']).forEach((f) => {
        const id = f.kind + '|' + st.name + '|' + f.name + ' (' + f.key + ')';
        if (!leaks.has(id)) leaks.set(id, []);
        const list = leaks.get(id);
        if (list.length < 2) list.push('/about/corrections ?d=' + d.key + (f.kind !== 'text' ? ' → ' + f.at.slice(0, 120) : ''));
      });
    }
  }
})();

/* ---------- every Changes page, guide, checklist and a set of source records (round eighteen) ----------
 * The route table renders one of each. At the ceiling-0 and ceiling-1
 * positions every run's Changes page, guide, checklist and dispute is read
 * for later chapter numbers and held titles; and the source records of the
 * held-title sources, with every twentieth source key in sorted order, are
 * hunted as well. (Every record at every such position would add about three
 * minutes to smoke; the held-title sources are the ones the record rules
 * touch, and the sample keeps the rest in view.) */
caseOf(function pageSweep() {
  const changes = routes.find((r) => r.pattern === '/changes/:run?');
  const guide = routes.find((r) => r.pattern === '/guides/:key?');
  const track = routes.find((r) => r.pattern === '/track/:list');
  const dispute = routes.find((r) => r.pattern === '/disputes/:key?');
  const record = routes.find((r) => r.pattern === '/sources/:key?');
  const sample = store.sources().map((s) => s.key).sort().filter((k, i) => i % 20 === 0);
  const addrGraded = store.sources().filter((s) => (s.addressSpoiler || 0) > 0 || !!s.addressChapter).map((s) => s.key);
  let pages = 0, records = 0;
  for (const st of STATES) {
    st.setup();
    const ctx = pageContext(st);
    if (!ctx) continue;
    const hunt = huntSetup(VCA);
    const render = (route, params, own, label) => {
      calls++; pages++;
      let out;
      try { out = route.handler(params, {}); } catch (err) { fail('threw: ' + label + ' [' + st.name + ']'); return; }
      if (typeof out === 'string') out = { title: '', html: out };
      pageChecks(ctx, pageWithTitle(out), st.name, label);
      titleCheck(out, st.name, label);
      huntPage(hunt, out.html, out.title, null, own).forEach((f) => {
        const id = f.kind + '|' + st.name + '|' + f.name + ' (' + f.key + ')';
        if (!leaks.has(id)) leaks.set(id, []);
        const list = leaks.get(id);
        if (list.length < 2) list.push(label + (f.kind !== 'text' ? ' → ' + f.at.slice(0, 120) : ''));
      });
      return out;
    };
    if (changes) store.runs().forEach((r) => render(changes, { run: r.key }, [r.key], '/changes/' + r.key));
    if (guide) store.guides().forEach((g) => render(guide, { key: g.key }, [g.key], '/guides/' + g.key));
    if (track) store.checklists().forEach((l) => render(track, { list: l.key }, [l.key], '/track/' + l.key));
    if (dispute) store.disputes().forEach((d) => render(dispute, { key: d.key }, [d.key], '/disputes/' + d.key));
    if (record) {
      // Address-graded sources too, whatever the sample: one whose link is
      // held must be read wherever it is, not when the sort happens to land
      // on it (round twenty-six; a new source shifted the sample onto one).
      const keys = new Set(sample.concat(ctx.held.map((h) => h.s.key), addrGraded));
      keys.forEach((k) => {
        const s = store.source(k);
        const out = render(record, { key: k }, [k], '/sources/' + k);
        records++;
        if (!out || !s) return;
        const v = vis.source(s);
        // A held source's record prints neither its title nor its address.
        // The record also lists the notes the source backs, and vis.source is
        // the stricter rule (it does not lower a grade 1 name in the reader's
        // own chapter as vis.claim does), so a note shown below a held title
        // may itself say the words of that title ("Race Against Yago"). Those
        // words are then the note's, already judged by vis.claim and the hunt.
        const viaNote = !!s.title && s.claims.some((sc) => {
          const c = store.claim(sc.claim);
          if (!c || !vis.claim(c).open) return false;
          if ([c.text, c.detail, c.action].join(' ').indexOf(s.title) >= 0) return true;
          return c.entities.some((ek) => { const e = store.entity(ek); return !!e && e.name === s.title; });
        });
        // Only the notes list is exempt: the heading, the tab title and a
        // source card's title line are the source's own words and are tested
        // whatever its notes say (round nineteen, on the overseer's review).
        const own = (html) => (html.match(/<h1[^>]*>[\s\S]*?<\/h1>/g) || []).map((h) => pageText(h)).join(' ') + ' ' + shownTitles(html).join(' ');
        const shown = !s.title ? false : viaNote ? own(pageWithTitle(out)).indexOf(s.title) >= 0 : pageText(pageWithTitle(out)).indexOf(s.title) >= 0;
        // A held title is not printed; a held link (the address alone graded,
        // the title open) is not linked, and its title may print.
        if (!v.open && shown)
          pageFault('held record', st.name, k + ' (prints its held title)', '/sources/' + k);
        if ((!v.open || v.linkHeld) && s.url && out.html.indexOf('href="' + s.url) >= 0)
          pageFault('held record', st.name, k + ' (prints its held address)', '/sources/' + k);
      });
    }
  }
  notes.push('page sweep: ' + pages + ' page(s) at the ceiling-0 and ceiling-1 positions (every Changes page, guide, checklist and dispute; ' + records + ' source record(s): the held-title sources and every twentieth key of ' + store.sources().length + ')');
})();

// pageFaults, leaks and wording are reported in finalReport, on the whole run.

/* ---------- readers with no chapter of their own (D-043, round eleven) ----------
 * A first visit and a reader who has not started have been shown nothing. At
 * limit 0 they see no graded name from Chapter 1 on, a point of no return
 * included; at limit 1 the horizon gives them Chapter 1's grade-1 names. */
caseOf(function noChapterReaders() {
  const chOf = (e) => e.type === 'chapter' ? (e.sub.number || e.chapter) : e.chapter;
  const graded = store.entities().filter((e) => (e.spoiler || 0) >= 1 && chOf(e) >= 1);
  const ch1 = graded.filter((e) => e.spoiler === 1 && chOf(e) === 1);
  const READERS = [['no position set', () => { profile.reset(); }], ['not started', () => { profile.reset(); profile.placeAt({ stage: 'before' }); }]];
  READERS.forEach(([name, setup]) => {
    setup(); profile.set({ ceiling: 0 });
    const open = graded.filter((e) => vis.entity(e).open);
    if (open.length) fail('limit 0 [' + name + ']: ' + open.length + ' graded name(s) from Chapter 1 on are open: ' + open.slice(0, 5).map((e) => e.key).join(', '));
    setup(); profile.set({ ceiling: 1 });
    const shut = ch1.filter((e) => !vis.entity(e).open);
    if (ch1.length && shut.length === ch1.length) fail('limit 1 [' + name + ']: none of Chapter 1\'s ' + ch1.length + ' grade-1 names is open; the horizon should show them');
    notes.push('no-chapter reader [' + name + ']: limit 0 holds ' + graded.length + ' graded names from Chapter 1 on; limit 1 opens ' + (ch1.length - shut.length) + ' of ' + ch1.length + ' grade-1 Chapter 1 names' + (shut.length ? ' (held: ' + shut.slice(0, 4).map((e) => e.key).join(', ') + ')' : ''));
  });
})();

/* ---------- Standouts and their base models ----------
 * A Standout is its own entry built on a base model, as a unique weapon is.
 * For a finished reader, the base's page lists every Standout built on it,
 * and the Standout's page names its base. */
caseOf(function standoutsAndBases() {
  const route = routes.find((r) => r.pattern === '/e/:type/:slug');
  const kids = store.entities('vehicle').filter((v) => v.sub && v.sub.baseVehicle);
  if (!kids.length) { notes.push('standouts: no vehicle names a base model yet'); return; }
  profile.reset(); profile.placeAt({ stage: 'finished' });
  const slug = (k) => k.slice(k.indexOf(':') + 1);
  const pageOf = (k) => route.handler({ type: 'vehicle', slug: slug(k) }, {}).html;
  const hrefs = (html) => { const out = new Set(); String(html || '').replace(/\bhref="([^"]*)"/g, (m, v) => { out.add(huntDecode(v)); return m; }); return out; };
  const bases = new Map();
  kids.forEach((v) => {
    const b = store.entity(v.sub.baseVehicle);
    if (!b) { fail('standouts: ' + v.key + ' names a base model with no entry'); return; }
    if (b.sub && b.sub.isStandout) fail('standouts: ' + v.key + ' is built on another Standout, ' + b.key);
    if (!v.sub.isStandout) fail('standouts: ' + v.key + ' names a base model but is not marked a Standout');
    if (!bases.has(b.key)) bases.set(b.key, []);
    bases.get(b.key).push(v.key);
    if (!hrefs(pageOf(v.key)).has(VCA.href('entity', b.key))) fail('standouts: ' + v.key + '\'s page does not link its base ' + b.key);
  });
  bases.forEach((list, b) => {
    const hs = hrefs(pageOf(b));
    const missing = list.filter((k) => !hs.has(VCA.href('entity', k)));
    if (missing.length) fail('standouts: ' + b + '\'s page does not list ' + missing.join(', '));
  });
  notes.push('standouts: ' + kids.length + ' Standout(s) on ' + bases.size + ' base model(s), each linked both ways');
  profile.reset();
})();

/* ---------- kinds declared in data (D-067) ----------
 * A kind the schema does not list is declared in data/vocab.json
 * (lookups.entity_type) with its plural, its group and whether its held
 * names are redacted. One declared in part would ship with a bare label, sit
 * under "Other", or be redacted by default where its author meant otherwise:
 * every one of the three is required. The kind's index page then carries its
 * plural and its group, and the Browse page has a card for it. */
caseOf(function dataKinds() {
  const sql = fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8');
  const block = (sql.match(/INSERT INTO entity_type[^;]*;/) || [''])[0];
  const builtIn = new Set((block.match(/\(\s*'([a-z0-9-]+)'/g) || []).map((m) => m.replace(/\(\s*'|'/g, '')));
  if (!builtIn.size) { fail('data kinds: the schema\'s entity_type rows could not be read'); return; }
  const rows = store.lookup('entity_type').filter((t) => !builtIn.has(t.code));
  if (!rows.length) { notes.push('data kinds: none declared'); return; }
  profile.reset(); profile.placeAt({ stage: 'finished' });
  const index = routes.find((r) => r.pattern === '/browse/:type'), browse = routes.find((r) => r.pattern === '/browse');
  const browseHtml = String(browse.handler({}, {}).html || '');
  rows.forEach((t) => {
    const miss = ['plural', 'grp', 'redact'].filter((c) => t[c] === null || t[c] === undefined || t[c] === '');
    if (miss.length) { fail('data kinds: ' + t.code + ' is declared without ' + miss.join(', ') + ' (data/vocab.json lookups.entity_type)'); return; }
    if (!store.entities(t.code).length) return;
    const html = String(index.handler({ type: t.code }, {}).html || '');
    if (html.indexOf(VCA.ui.esc(t.plural)) < 0) fail('data kinds: /browse/' + t.code + ' does not carry its plural, ' + JSON.stringify(t.plural));
    if (html.indexOf(VCA.ui.esc(t.grp)) < 0) fail('data kinds: /browse/' + t.code + ' does not sit in its group, ' + JSON.stringify(t.grp) + ' (a group the Browse page has?)');
    if (browseHtml.indexOf('href="' + VCA.href('type', t.code) + '"') < 0) fail('data kinds: the Browse page has no card for ' + t.code);
  });
  notes.push('data kinds: ' + rows.map((t) => t.code).join(', ') + ' declared in data');
  profile.reset();
})();

/* ---------- one-word names in addresses (round thirteen) ----------
 * A person's or a gang's one-word name ("Yago", "Randy") counts in a key or a
 * URL. A source whose address spells one held from the reader shows its
 * publisher and tier with no link at all; a finished reader loses none; a
 * word on the allow-list ("gates") never counts. */
caseOf(function oneWordAddresses() {
  if (!vis.slugCounts) { fail('one-word names: vis.slugCounts is missing'); return; }
  const words = (n) => n.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  if (vis.slugCounts(['gates'], 'character')) fail('one-word names: an allow-listed word ("gates") counts as a name');
  if (vis.slugCounts(['moses'], 'mission')) fail('one-word names: a one-word mission name counts; only people and gangs should');
  const READERS = [['no position set', () => { profile.reset(); }], ['not started, ceiling 0', () => { profile.reset(); profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 }); }], ['finished', () => { profile.reset(); profile.placeAt({ stage: 'finished' }); }]];
  READERS.forEach(([name, setup]) => {
    setup();
    const one = vis.heldNames().filter((h) => { const e = store.entity(h.key); const w = words(h.name.replace(/^(the|a|an)\s+/i, '')); return e && w.length === 1 && vis.slugCounts(w, e.type); });
    if (name === 'finished') {
      const lost = store.sources().filter((src) => vis.source(src).address);
      if (lost.length) fail('one-word names [finished]: ' + lost.length + ' source(s) lose their link: ' + lost.slice(0, 3).map((x) => x.key).join(', '));
      return;
    }
    if (!one.length) { notes.push('one-word names [' + name + ']: no one-word person or gang name is held'); return; }
    const w0 = words(one[0].name)[0];
    if (!vis.spellsHeld('x-' + w0 + '-y')) fail('one-word names [' + name + ']: "' + w0 + '" is held but an address spelling it is not');
    let rows = 0;
    store.sources().forEach((src) => {
      const hay = '-' + (src.key + '-' + (src.url || '')).toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-';
      if (!one.some((h) => hay.indexOf('-' + words(h.name)[0] + '-') >= 0)) return;
      if (!vis.spellsHeld(src.key) && !vis.spellsHeld(src.url)) return; // inside an open name
      rows++;
      const html = VCA.ui.sourceRow(src);
      if (/<a\s/i.test(html)) fail('one-word names [' + name + ']: source ' + src.key + ' spells a held name and its row still links');
      if (!/Address held back/.test(html)) fail('one-word names [' + name + ']: source ' + src.key + ' row does not say its address is held back');
    });
    notes.push('one-word names [' + name + ']: ' + one.length + ' held, ' + rows + ' source row(s) shown without a link');
  });
})();

// (leaks and wording: reported in finalReport.)

/* ---------- search order (D-068) ----------
 * Questions whose first results the search must keep as the data grows:
 * tools/search-order.json. Each case names the reader position, the
 * question, and either the keys one of which must be in the first `top`
 * visible results, or `first: "claim"` with `noList: true` (the first
 * result is a note and no group list is put above it: "best sniper rifle"
 * answered by the note that ranks them, not by eighteen entries). A case
 * may say `when`: keys that must all be in the export for it to apply (the
 * entries that once broke it); without them it is noted and skipped. An
 * expected key missing from the export is a failure, so a rename is caught.
 * A case may also name `absent`: keys that must not be in the first `top`,
 * and `held`: notes it is about, held at its position (once one opens, the
 * case is noted and skipped). The store is asked as the page asks it, with
 * vis.relation as its link test (D-080).
 * The order checked is the reader's: the re-ranker (js/kb-rank.js, D-051)
 * is loaded and adopted first, as tools/ask.js does; the rest of this file
 * searches without it. */
caseOf(function searchOrder() {
  const file = path.join(ROOT, 'tools', 'search-order.json');
  if (!fs.existsSync(file)) return;
  const rankFile = path.join(ROOT, 'js', 'kb-rank.js');
  if (typeof store.adoptRank === 'function' && !(store.rankInfo && store.rankInfo().ready)) {
    if (!fs.existsSync(rankFile)) { fail('search order: js/kb-rank.js is missing, so the order checked would not be the reader\'s'); return; }
    vm.runInContext(fs.readFileSync(rankFile, 'utf8'), ctx, { filename: 'js/kb-rank.js' });
    if (!store.adoptRank()) { fail('search order: the re-ranker was not adopted (' + store.rankInfo().why + ')'); return; }
  }
  const has = (k) => !!(store.claim(k) || store.entity(k) || (store.checklist && store.checklist(k)) || (store.guide && store.guide(k)));
  const at = { first: () => profile.placeAt({ stage: 'before' }), finished: () => profile.placeAt({ stage: 'finished' }) };
  let ran = 0;
  JSON.parse(fs.readFileSync(file, 'utf8')).cases.forEach((c) => {
    const tag = 'search order [' + c.position + ']: "' + c.q + '"';
    if (c.when && !c.when.every(has)) { notes.push(tag + ': skipped, ' + c.when.filter((k) => !has(k)).join(', ') + ' not in the export'); return; }
    const gone = (c.expect || []).filter((k) => !has(k));
    if (gone.length) { fail(tag + ': expected key(s) not in the export: ' + gone.join(', ')); return; }
    profile.reset();
    if (/^ch\d+$/.test(c.position)) profile.placeAt({ chapter: +c.position.slice(2) }); else (at[c.position] || at.finished)();
    // `held`: notes the case is about, held at its position; once the data opens one, the case says so
    // and is skipped (it would pass for another reason).
    const opened = (c.held || []).filter((k) => store.claim(k) && vis.claim(store.claim(k)).open);
    if (opened.length) { notes.push(tag + ': skipped, ' + opened.join(', ') + ' is no longer held there'); return; }
    // As the page asks (D-080): links are read only where vis.relation opens them.
    const r = store.query(c.q, { chapter: profile.chapterNow ? profile.chapterNow() : null, edgeOpen: vis.relation ? (x, e) => vis.relation(x, e).open : undefined });
    const shown = r.hits.filter((h) => {
      if (h.kind === 'claim') { const v = vis.claim(store.claim(h.key)); return v.open; }
      if (h.kind === 'entity') return vis.entity(store.entity(h.key)).open;
      return true;
    });
    ran++;
    if (c.first) {
      if (!shown.length || shown[0].kind !== c.first) fail(tag + ': the first result should be a ' + c.first + ', is ' + (shown[0] ? shown[0].kind + ' ' + shown[0].key : 'nothing'));
      if (c.noList && r.group) fail(tag + ': a list of ' + r.group.keys.length + ' (' + r.group.label + ') is put above the notes that answer it');
    }
    if (c.expect) {
      const n = c.top || 3, i = shown.slice(0, n).findIndex((h) => c.expect.indexOf(h.key) >= 0);
      if (i < 0) { const j = shown.findIndex((h) => c.expect.indexOf(h.key) >= 0); fail(tag + ': none of ' + c.expect.join(', ') + ' in the first ' + n + ' (at ' + (j < 0 ? 'none' : j + 1) + ')'); }
    }
    if (c.absent) {
      const n = c.top || 3, there = shown.slice(0, n).filter((h) => c.absent.indexOf(h.key) >= 0);
      if (there.length) fail(tag + ': ' + there.map((h) => h.key).join(', ') + ' in the first ' + n + ', which the question does not ask for');
    }
    // `listOrder`: [a, b], entries the page's list puts in that order ("most expensive tattoo": the
    // design with the dearest tier above a one-price design that costs less than it).
    if (c.listOrder) {
      const sr = routes.find((x) => x.pattern === '/search');
      const o = sr.handler({}, { q: c.q, gn: '1000' }), html = typeof o === 'string' ? o : o.html;
      const g = html.indexOf('search-group'), at = (k) => g < 0 ? -1 : html.indexOf('/e/' + k.replace(':', '/') + '"', g);
      const [a, b] = c.listOrder.map(at);
      if (g < 0) fail(tag + ': no list on the page');
      else if (a < 0 || b < 0) fail(tag + ': ' + c.listOrder.filter((k, i) => [a, b][i] < 0).join(', ') + ' not in the list');
      else if (a > b) fail(tag + ': ' + c.listOrder[1] + ' is listed above ' + c.listOrder[0]);
    }
  });
  profile.reset();
  notes.push('search order: ' + ran + ' case(s) checked');
})();

/* ---------- search head once asked (UX-019) ----------
 * With a question the head is the heading alone, under the page-asked class that makes it small, so the
 * box and the first result are in a phone's first screen; the empty page keeps its kicker and lede. */
caseOf(function searchHeadAsked() {
  const sr = routes.find((r) => r.pattern === '/search');
  if (!sr) { fail('search head: no /search route'); return; }
  profile.reset();
  const asked = String((sr.handler({}, { q: 'best car' }) || {}).html || '');
  const empty = String((sr.handler({}, {}) || {}).html || '');
  const head = (h) => (h.match(/<header class="phead">[\s\S]*?<\/header>/) || [''])[0];
  if (asked.indexOf('page-asked') < 0) fail('search head: a page with a question lacks the page-asked class');
  if (/class="lede"|class="plate"/.test(head(asked))) fail('search head: a page with a question still prints the kicker or lede above the box');
  if (!/class="lede"/.test(head(empty)) || empty.indexOf('page-asked') >= 0) fail('search head: the empty search page lost its lede or took the asked class');
})();

/* ---------- search tabs (D-094) ----------
 * A tab counts what the reader may open: no tab prints a 0 (bar the one asked for), and a section whose
 * results are all held has no tab while the All view still veils them ("where is the gold blammer" before
 * the story: its notes are held). With more than four tabs, All, Entries, Notes and Guides stay in the row
 * and the rest also sit under one More fold (shown on a narrow screen only). */
caseOf(function searchTabs() {
  const sr = routes.find((r) => r.pattern === '/search');
  if (!sr) { fail('search tabs: no /search route'); return; }
  const nav = (h) => (h.match(/<nav class="tabs"[\s\S]*?<\/nav>/) || [''])[0];
  const row = (n) => n.replace(/<li class="tab-more">[\s\S]*$/, '');
  profile.reset(); profile.placeAt({ stage: 'before' });
  ['best car', 'golf', 'how do i make money', 'where is the gold blammer'].forEach((q) => {
    const n = row(nav(String((sr.handler({}, { q }) || {}).html || '')));
    if (/<span class="tab-n">0<\/span>/.test(n)) fail('search tabs [before]: "' + q + '": a tab counts 0, so it lists nothing the reader may open');
  });
  const gb = String((sr.handler({}, { q: 'where is the gold blammer' }) || {}).html || '');
  const held = store.claim('community.gold-blammer-not-found') && !vis.claim(store.claim('community.gold-blammer-not-found')).open;
  if (!held) notes.push('search tabs: the gold blammer case skipped, its note is open before the story');
  else if (/kind=claim/.test(row(nav(gb)))) fail('search tabs [before]: "where is the gold blammer": a Notes tab for notes that are all held');
  else if (gb.indexOf('data-scope="search:claim"') < 0) fail('search tabs [before]: "where is the gold blammer": the held notes have no tab and no veil, so they are hidden silently');
  const bc = nav(String((sr.handler({}, { q: 'best car' }) || {}).html || ''));
  const extras = (bc.match(/<li class="tab-extra">/g) || []).length;
  const fold = (bc.match(/<li class="tab-more">([\s\S]*)<\/ul><\/details>/) || [])[1] || '';
  if (!extras || !fold) fail('search tabs [before]: "best car" has more than four tabs and no More fold');
  else if (/kind=(entity|claim|guide)"/.test(fold) || (fold.match(/<li>/g) || []).length !== extras) fail('search tabs [before]: "best car": the More fold holds a kept tab, or not exactly the tabs it stands in for');
  const zs = nav(String((sr.handler({}, { q: 'zoom scope' }) || {}).html || ''));
  if (/tab-more/.test(zs)) fail('search tabs [before]: "zoom scope" has four tabs or fewer and still folds some under More');
  profile.reset();
})();

/* ---------- Track's Any time order (round seven) ----------
 * Under Any time a reader meets the hour-zero list, then the list that counts
 * the others, then what it counts in the order its rows count them (each
 * list's counted_by), then the rest. The order is read from data, so this
 * works the expected order out from the store and reads it off the page. */
caseOf(function anytimeOrder() {
  const track = routes.find((r) => r.pattern === '/track');
  if (!track) { fail('track order: no /track route'); return; }
  profile.reset(); profile.placeAt({ stage: 'before' });
  const html = String((track.handler({}, {}) || {}).html || '');
  const m = html.match(/<section class="stack" aria-label="Any time">([\s\S]*?)<\/section>/);
  if (!m) { fail('track order: no Any time section at "not started"'); return; }
  const seen = [];
  (m[1].match(/\/track\/[a-z0-9-]+/g) || []).forEach((h) => { const k = h.slice(7); if (seen.indexOf(k) < 0) seen.push(k); });
  const lists = seen.map((k) => store.checklist(k)).filter(Boolean);
  const counters = new Set(lists.filter((c) => c.countedBy).map((c) => c.countedBy.split('/')[0]));
  const rowAt = (c) => { const by = store.checklist(c.countedBy.split('/')[0]); return by ? by.items.map((it) => it.key).indexOf(c.countedBy) : -1; };
  const rank = (c) => c.key === 'before-you-start' ? 0 : counters.has(c.key) ? 1 : (c.countedBy && rowAt(c) >= 0) ? 2 : 3;
  const want = lists.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) ||
    (rank(a.c) === 2 ? rowAt(a.c) - rowAt(b.c) : 0) || a.i - b.i).map((x) => x.c.key);
  if (want.join() !== seen.join()) fail('track order: Any time reads ' + seen.join(', ') + '; expected ' + want.join(', '));
  if (seen[0] !== 'before-you-start' && store.checklist('before-you-start')) fail('track order: Before you start is not first under Any time');
  const counted = lists.filter((c) => c.countedBy);
  if (!counted.length) fail('track order: no list under Any time says which row counts it (counted_by)');
  notes.push('track order: Any time at "not started" reads ' + seen.join(', ') + ' (' + counted.length + ' counted by another list)');
})();

/* ---------- Today and Catch up count the same rows (round seven) ----------
 * At the end of the story Today's "closed and not answered yet" links to
 * Catch up, so the two must give one number. They drifted twice: rows set
 * apart as probably not missable, then cutoffs with no story order. */
caseOf(function todayMatchesCatchUp() {
  const today = routes.find((r) => r.pattern === '/today'), cu = routes.find((r) => r.pattern === '/catch-up');
  if (!today || !cu) { fail('today vs catch up: a route is missing'); return; }
  profile.reset(); profile.placeAt({ stage: 'finished' });
  const text = (r) => String((r.handler({}, {}) || {}).html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const a = (text(today).match(/(\d+|None) closed and not answered yet/) || [])[1];
  const b = (text(cu).match(/(\d+|None) not sure or unanswered/) || [])[1];
  if (a === undefined || b === undefined) fail('today vs catch up: a count is missing (Today ' + a + ', Catch up ' + b + ')');
  else if (a !== b) fail('today vs catch up: Today says ' + a + ' closed and not answered, Catch up says ' + b + ' not sure or unanswered');
  notes.push('today vs catch up at "finished": ' + a + ' and ' + b);
})();

/* ---------- Today's "What is left" at the end (checklist audiences, round seven) ----------
 * A finished reader's Today lists the list the others are counted by, then
 * every list it counts (counted_by), in the order of its rows; then, under
 * their own heading, the completionist lists it does not count that close at
 * no chapter. Worked out from the store and read off the page, so a counted
 * list missing from the first group, or an uncounted one in it, fails. */
caseOf(function whatIsLeft() {
  const today = routes.find((r) => r.pattern === '/today');
  if (!today) { fail('what is left: no /today route'); return; }
  profile.reset(); profile.placeAt({ stage: 'finished' });
  const html = String((today.handler({}, {}) || {}).html || '');
  const keysIn = (label) => {
    const m = html.match(new RegExp('<section class="stack" aria-label="' + label + '">([\\s\\S]*?)</section>'));
    if (!m) return null;
    const seen = [];
    (m[1].match(/\/track\/[a-z0-9-]+/g) || []).forEach((h) => { const k = h.slice(7); if (seen.indexOf(k) < 0) seen.push(k); });
    return seen;
  };
  const lists = store.checklists();
  const counterKeys = new Set(lists.filter((c) => c.countedBy).map((c) => c.countedBy.split('/')[0]));
  const rowAt = (c) => { const by = c.countedBy && store.checklist(c.countedBy.split('/')[0]); return by ? by.items.map((it) => it.key).indexOf(c.countedBy) : -1; };
  const counter = lists.filter((c) => counterKeys.has(c.key)).map((c) => c.key);
  const counted = lists.filter((c) => rowAt(c) >= 0).sort((a, b) => rowAt(a) - rowAt(b)).map((c) => c.key);
  const open = lists.filter((c) => !counterKeys.has(c.key) && rowAt(c) < 0 && !c.chapterTo && (c.audiences || []).indexOf('completionist') >= 0).map((c) => c.key);
  const first = keysIn('What is left'), second = keysIn('Not counted toward 100%');
  if (!first) { fail('what is left: no "What is left" section at "finished"'); return; }
  const want1 = counter.concat(counted);
  want1.filter((k) => first.indexOf(k) < 0).forEach((k) => fail('what is left: ' + k + ' is counted toward 100% but missing from "What is left"'));
  first.filter((k) => want1.indexOf(k) < 0).forEach((k) => fail('what is left: ' + k + ' is not counted toward 100% but is in "What is left"'));
  if (want1.join() !== first.join() && want1.length === first.length) fail('what is left: reads ' + first.join(', ') + '; expected ' + want1.join(', '));
  const got2 = second || [];
  open.filter((k) => got2.indexOf(k) < 0).forEach((k) => fail('what is left: ' + k + ' is open after the story and not counted, but missing from its own group'));
  got2.filter((k) => open.indexOf(k) < 0).forEach((k) => fail('what is left: ' + k + ' is in the not-counted group but the data does not put it there'));
  lists.forEach((c) => { if (!(c.audiences || []).length) fail('what is left: checklist ' + c.key + ' has no audience'); });
  notes.push('what is left: ' + first.join(', ') + ' | not counted: ' + (got2.join(', ') || 'none'));
})();

/* ---------- Setup counts its steps one way on every path (UX-066) ----------
 * Each path through #/start, walked with the profile each screen is reached
 * with (the answers set it as the acts do: "I am playing" sets nothing, a
 * chapter sets the place): every step's kicker states the same total, the
 * first says step 1, the last says the total, and a step never goes back
 * or jumps by more than one. */
caseOf(function setupStepCounter() {
  const rStart = routes.find((r) => r.pattern === '/start');
  if (!rStart) { fail('setup counter: /start route missing'); return; }
  const U = () => profile.reset(), B = () => { profile.reset(); profile.placeAt({ stage: 'before' }); };
  const F = () => { profile.reset(); profile.placeAt({ stage: 'finished' }); }, P = () => { profile.reset(); profile.placeAt({ chapter: 3 }); };
  // [name, [[step, profile as the reader reaches it], ...]]
  const PATHS = [
    ['playing', [[1, U], [2, U], [3, P], [4, P], [5, P]]],
    ['playing, chapter skipped', [[1, U], [2, U], [4, U], [5, U]]],
    ['not started', [[1, U], [4, B], [5, B]]],
    ['finished', [[1, U], [4, F], [5, F]]],
    ['skipped at once', [[1, U], [4, U], [5, U]]],
    ['run again while playing', [[1, P], [2, P], [3, P], [4, P], [5, P]]],
    ['run again, not started', [[1, B], [4, B], [5, B]]],
  ];
  const totals = {}; let read = 0;
  PATHS.forEach(([name, steps]) => {
    const got = steps.map(([n, setup]) => {
      setup();
      const h = String((rStart.handler({}, { step: String(n) }) || {}).html || '');
      const k = /step (\d+)(?: of (\d+))?/.exec((/<header class="phead">[\s\S]*?<p class="plate">([^<]*)<\/p>/.exec(h) || [])[1] || '');
      read++;
      if (!k) { fail('setup counter: step ' + n + ' on the ' + name + ' path prints no step number'); return null; }
      return { n: +k[1], of: k[2] ? +k[2] : null, step: n };
    }).filter(Boolean);
    if (got.length !== steps.length) return;
    got.forEach((g) => { if (g.of === null) fail('setup counter: step ' + g.step + ' on the ' + name + ' path says "step ' + g.n + '" with no total'); else totals[g.of] = (totals[g.of] || []).concat(name + ' ' + g.step); });
    const line = got.map((g) => g.n + (g.of ? ' of ' + g.of : '')).join(', ');
    if (got[0].n !== 1) fail('setup counter: the ' + name + ' path starts at step ' + got[0].n + ' (' + line + ')');
    const last = got[got.length - 1];
    if (last.of !== null && last.n !== last.of) fail('setup counter: the ' + name + ' path ends at step ' + last.n + ' of ' + last.of + ' (' + line + ')');
    got.forEach((g, i) => { if (i && (g.n < got[i - 1].n || g.n > got[i - 1].n + 1)) fail('setup counter: the ' + name + ' path goes from step ' + got[i - 1].n + ' to ' + g.n + ' (' + line + ')'); });
  });
  profile.reset();
  if (Object.keys(totals).length > 1) fail('setup counter: the steps state ' + Object.keys(totals).length + ' totals: ' + Object.keys(totals).map((t) => t + ' (' + totals[t].slice(0, 3).join('; ') + ')').join(', '));
  if (!read) fail('setup counter: no setup step was read');
  notes.push('setup counter: ' + PATHS.length + ' paths, ' + read + ' step(s) read, one total: ' + (Object.keys(totals)[0] || 'none'));
})();

/* ---------- The chapter pickers number every chapter (ruling, 20 Dec) ----------
 * Setup step 2 and the Position select on #/me: at every position each of
 * the five chapter choices has a distinct label that starts with its own
 * number, and no held chapter's name (or alias) is in either control. */
caseOf(function chapterPickersNumbered() {
  const rStart = routes.find((r) => r.pattern === '/start'), rMe = routes.find((r) => r.pattern === '/me');
  if (!rStart || !rMe) { fail('chapter pickers: /start or /me route missing'); return; }
  const text = (h) => h.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
  let read = 0, tabRows = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const where = ' [' + st.name + ']';
    const held = [];
    store.chapters().forEach((ch) => { if (!vis.entity(ch).open) [ch.name].concat(ch.aliases || []).forEach((n) => { if (n && !/^chapter\s*\d+$/i.test(n)) held.push(n); }); });
    const step2 = String((rStart.handler({}, { step: '2' }) || {}).html || '');
    const btns = [...step2.matchAll(/<button[^>]*data-act="setup-chapter"([^>]*)>([\s\S]*?)<\/button>/g)].filter((m) => !/data-unsure/.test(m[1]));
    const me = String((rMe.handler({}, {}) || {}).html || '');
    const sel = (me.match(/<select data-change="me-chapter">([\s\S]*?)<\/select>/) || [])[1] || '';
    const opts = [...sel.matchAll(/<option value="([1-5])"[^>]*>([^<]*)<\/option>/g)];
    [['setup step 2', btns.map((m) => text(m[2]))], ['#/me Position', opts.map((m) => text(m[2]))]].forEach(([name, labels]) => {
      if (labels.length !== 5) { fail('chapter pickers: ' + name + ' shows ' + labels.length + ' chapter choices, not 5' + where); return; }
      labels.forEach((l, i) => { if (!new RegExp('^Chapter ' + (i + 1) + '(:|$)').test(l)) fail('chapter pickers: ' + name + ' choice ' + (i + 1) + ' reads "' + l + '"' + where); });
      if (new Set(labels).size !== 5) fail('chapter pickers: ' + name + ' has repeated labels: ' + labels.join(' / ') + where);
      read++;
    });
    const both = text(step2) + ' ' + text(sel);
    held.forEach((n) => { if (both.indexOf(n) >= 0) fail('chapter pickers: the held chapter name "' + n + '" is printed' + where); });
    // Setup step 3 by a typed address (#/start?step=3&ch=N): the heading, the
    // picker's label and its "None yet" option carry the number, never a held
    // name, and no held mission of that chapter is named on the page.
    for (let n = 1; n <= 5; n++) {
      const h3 = String((rStart.handler({}, { step: '3', ch: String(n) }) || {}).html || '');
      if (!/data-submit="pick-mission"/.test(h3)) continue;   // a saved chapter that differs asks for the chapter first
      const head = text((h3.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '');
      // UX-053: a short heading; the chapter in the small line above it.
      const kick = text((h3.match(/<header class="phead">[\s\S]*?<p class="plate">([\s\S]*?)<\/p>/) || [])[1] || '');
      const lab = text((h3.match(/<label class="stack" for="pick-[^"]*"><span><b>([\s\S]*?)<\/b>/) || [])[1] || '');
      const start = text((h3.match(/<option value=""[^>]*>([^<]*)<\/option>/) || [])[1] || '');
      if (head !== 'Your last story mission') fail('chapter pickers: setup step 3 ch=' + n + ' heading reads "' + head + '", not "Your last story mission"' + where);
      if (!new RegExp(' · Chapter ' + n + '(:|$)').test(kick)) fail('chapter pickers: setup step 3 ch=' + n + ' small line reads "' + kick + '", without its chapter' + where);
      [['label', lab, 'Last story mission you finished in Chapter ' + n], ['start option', start, 'None yet: I am at the start of Chapter ' + n]].forEach(([what, got, want]) => {
        if (got.indexOf(want) !== 0) fail('chapter pickers: setup step 3 ch=' + n + ' ' + what + ' reads "' + got + '"' + where);
      });
      const page3 = text(h3);
      held.forEach((nm) => { if (page3.indexOf(nm) >= 0) fail('chapter pickers: setup step 3 ch=' + n + ' prints the held chapter name "' + nm + '"' + where); });
      store.missions(n).forEach((m) => { if (!vis.entity(m).open && m.name && page3.indexOf(m.name) >= 0) fail('chapter pickers: setup step 3 ch=' + n + ' names the held mission ' + m.key + where); });
      read++;
    }
    // UX-040: the chapter page's tabs read "Ch 1" to "Ch 5" on every chapter page.
    const rCh = routes.find((r) => r.pattern === '/chapter/:n');
    for (let n = 1; n <= 5 && rCh; n++) {
      const hc = String((rCh.handler({ n: String(n) }, {}) || {}).html || '');
      const nav = (/<nav class="tabs"[^>]*>[\s\S]*?<\/nav>/.exec(hc) || [''])[0];   // the first tab row: the chapters
      const tabs = [...nav.matchAll(/<a class="tab" href="#\/chapter\/([1-5])"[^>]*><span>([^<]*)<\/span>/g)];
      if (tabs.length !== 5) { fail('chapter pickers: #/chapter/' + n + ' shows ' + tabs.length + ' chapter tabs, not 5' + where); continue; }
      tabs.forEach((t) => { if (text(t[2]) !== 'Ch ' + t[1]) fail('chapter pickers: #/chapter/' + n + ' tab ' + t[1] + ' reads "' + text(t[2]) + '"' + where); });
      const labels = tabs.map((t) => text(t[2]));
      if (new Set(labels).size !== labels.length) fail('chapter pickers: #/chapter/' + n + ' has tabs sharing a label: ' + labels.join(' / ') + where);
      held.forEach((nm) => { if (labels.some((l) => l.indexOf(nm) >= 0)) fail('chapter pickers: #/chapter/' + n + ' tabs print the held chapter name "' + nm + '"' + where); });
      tabRows++;
      read++;
    }
  }
  if (!tabRows) fail('chapter pickers: no chapter page tab row was read');
  notes.push('chapter pickers: ' + read + ' picker(s) read across positions, each chapter numbered (setup step 3 by typed address included); ' + tabRows + ' chapter tab row(s), labels distinct');
})();

/* ---------- An unnumbered mission says why, as a sentence ----------
 * "This one is a stranger mission, so it does not move it": the kind's own
 * label with its article, for every kind an unnumbered mission has. */
caseOf(function unnumberedMissionSentence() {
  const entRoute = routes.find((r) => r.pattern === '/e/:type/:slug');
  if (!entRoute) return;
  profile.reset(); profile.set({ ceiling: 3 }); profile.placeAt({ stage: 'finished' });
  const done = {};
  store.entities('mission').filter((e) => store.storyOrder(e) === null || !e.chapter).forEach((e) => {
    const kind = (e.sub && e.sub.kind) || '';
    if (done[kind] || !vis.entity(e).open) return;
    done[kind] = true;
    const html = String((entRoute.handler({ type: e.type, slug: e.slug }, {}) || {}).html || '');
    const m = html.match(/Your place in the story is kept by the numbered story missions\. ([^<]*)/);
    if (!m) { fail('unnumbered mission: ' + e.key + ' (' + (kind || 'no kind') + ') does not say why it does not move the place'); return; }
    const row = kind ? store.lookup('mission_kind').byCode.get(kind) : null;
    const word = row ? String(row.label).toLowerCase() : '';
    const want = kind ? 'This one is ' + (/^[aeiou]/.test(word) ? 'an ' : 'a ') + word + ' mission' : 'This one is not one of them';
    if (m[1].indexOf(want) !== 0 || !/, so it does not move it\.$/.test(m[1].trim())) fail('unnumbered mission: ' + e.key + ' reads "' + m[1].trim() + '"');
  });
  notes.push('unnumbered mission sentence: ' + Object.keys(done).length + ' kind(s) read (' + Object.keys(done).map((k) => k || 'none').join(', ') + ')');
})();

/* ---------- "Cannot be missed" (schema 8) ----------
 * An entry with missable {"never": <claim>} prints the line only where that
 * note opens for the reader, linked to it. Where the note is held there is
 * no line and no link, and the entry's notes veil counts it: the reader never
 * sees fewer held notes counted than the rule holds. Each note is also held
 * by force (its grade raised for one render) wherever it opens, and a bare
 * `missable: false` prints nothing. */
caseOf(function cannotBeMissed() {
  const entRoute = routes.find((r) => r.pattern === '/e/:type/:slug');
  if (!entRoute) { fail('cannot be missed: no entry route'); return; }
  const draw = (e) => String((entRoute.handler({ type: e.type, slug: e.slug }, {}) || {}).html || '');
  const heldShown = (html) => { const m = html.match(/<b>(\d+) held back<\/b>/g) || []; return m.map((x) => parseInt(x.replace(/\D+/g, ''), 10)); };
  const nm = store.entities().filter((e) => e.notMissable);
  if (!nm.length) notes.push('cannot be missed: no entry carries the form yet');
  let lines = 0, held = 0, planted = 0;
  const check = (e, c, where) => {
    const html = draw(e), link = VCA.href('claim', c.key);
    if (vis.claim(c).open) {
      if (html.indexOf('Cannot be missed') < 0) fail('cannot be missed: ' + e.key + ' has an open note but no line' + where);
      else lines++;
      return;
    }
    held++;
    if (html.indexOf('Cannot be missed') >= 0) fail('cannot be missed: ' + e.key + ' prints the line though ' + c.key + ' is held' + where);
    if (html.indexOf('href="' + link + '"') >= 0) fail('cannot be missed: ' + e.key + ' links the held note ' + c.key + where);
    const want = vis.split(e.claims.map((k) => store.claim(k)).filter(Boolean)).held.total;
    const got = heldShown(html);
    if (!got.some((n) => n >= want)) fail('cannot be missed: ' + e.key + ' counts ' + (got.join('+') || 'no') + ' held note(s); the rule holds ' + want + where);
  };
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    nm.forEach((e) => {
      if (!vis.entity(e).open) return;   // the whole page is veiled; the page hunts cover it
      const c = store.claim(e.notMissable);
      if (!c) { fail('cannot be missed: ' + e.key + ' names a note the store lacks'); return; }
      check(e, c, ' [' + st.name + ']');
      if (vis.claim(c).open) {
        const was = c.spoiler;
        c.spoiler = 3;
        try { if (!vis.claim(c).open) { planted++; check(e, c, ' [' + st.name + ', note held by force]'); } } finally { c.spoiler = was; }
      }
    });
  }
  // A bare `missable: false` is not the form: it says nothing.
  profile.reset(); profile.set({ ceiling: 3 }); profile.placeAt({ stage: 'finished' });
  const bare = store.entities('mission').filter((e) => !e.notMissable && !e.missable && vis.entity(e).open).slice(0, 25);
  bare.forEach((e) => { if (draw(e).indexOf('Cannot be missed') >= 0) fail('cannot be missed: ' + e.key + ' prints the line without the form'); });
  notes.push('cannot be missed: ' + nm.length + ' entries; ' + lines + ' line(s) printed, ' + held + ' held (no line, counted), ' + planted + ' held by force; ' + bare.length + ' bare entries silent');
})();

/* ---------- UX-029: a trail on the play pages ----------
 * #/today, #/me, #/start (every step), #/catch-up and #/chapter/<n> print a
 * breadcrumb at every position, and no trail names a held chapter. */
caseOf(function playTrails() {
  const pages = [['/today', {}, {}], ['/me', {}, {}], ['/catch-up', {}, {}]];
  for (let k = 1; k <= 5; k++) pages.push(['/start', {}, { step: String(k) }]);
  for (let n = 1; n <= 5; n++) pages.push(['/chapter/:n', { n: String(n) }, {}]);
  let read = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const heldNames = store.chapters().filter((ch) => !vis.entity(ch).open).map((ch) => ch.name).filter(Boolean);
    pages.forEach(([pat, params, query]) => {
      const r = routes.find((x) => x.pattern === pat);
      if (!r) { fail('trails: ' + pat + ' missing'); return; }
      const html = String((r.handler(params, query) || {}).html || '');
      const nav = (html.match(/<nav class="crumbs" aria-label="Breadcrumb">([\s\S]*?)<\/nav>/) || [])[1];
      if (!nav) { fail('trails: ' + pat + ' ' + JSON.stringify(params) + JSON.stringify(query) + ' has no trail [' + st.name + ']'); return; }
      const plain = nav.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
      heldNames.forEach((nm) => { if (plain.indexOf(nm) >= 0) fail('trails: ' + pat + ' trail names a held chapter [' + st.name + ']'); });
      read++;
    });
  }
  notes.push('trails: ' + read + ' play page render(s) with a trail');
})();

/* ---------- UX-025: a chapter's missions are one line each ----------
 * Every missions table on #/chapter/<n> sits in .ms-line (number, chip,
 * state on one line), at every position. The look is checked by eye. */
caseOf(function chapterMissionLines() {
  const r = routes.find((x) => x.pattern === '/chapter/:n');
  if (!r) { fail('mission lines: /chapter/:n missing'); return; }
  let tables = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    for (let n = 1; n <= 5; n++) {
      const html = String((r.handler({ n: String(n) }, {}) || {}).html || '');
      const sec = (html.match(/<section class="stack" aria-label="Story missions">([\s\S]*?)<\/section>/) || [])[1] || '';
      const all = (sec.match(/<div class="tbl">/g) || []).length, lined = (sec.match(/<div class="ms-line"><div class="tbl">/g) || []).length;
      if (all !== lined) fail('mission lines: chapter ' + n + ' has ' + (all - lined) + ' missions table(s) outside .ms-line [' + st.name + ']');
      tables += lined;
    }
  }
  notes.push('mission lines: ' + tables + ' chapter missions table(s) one line a mission');
})();

/* ---------- UX-026: the Track index is one row a list ----------
 * At every position each list the reader may see is one row: its name as a
 * link, "n of m done" with the counts, no description (that is the list's
 * own lede), and "next closes at" only with a closing point ahead. */
caseOf(function trackIndexRows() {
  const r = routes.find((x) => x.pattern === '/track');
  if (!r) { fail('track rows: /track missing'); return; }
  let rows = 0, nexts = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const html = String((r.handler({}, {}) || {}).html || '');
    const shown = VCA.ui.splitGuides(store.checklists(), { scope: 'track-lists' }).shown;
    shown.forEach((cl) => {
      const link = 'href="' + VCA.href('checklist', cl.key) + '"';
      const at = html.indexOf('<a class="track-row-name" ' + link);
      if (at < 0) { fail('track rows: ' + cl.key + ' has no row [' + st.name + ']'); return; }
      const row = html.slice(html.lastIndexOf('<div class="track-row">', at), html.indexOf('</div>', at));
      if (!/\d+ of \d+ done/.test(row)) fail('track rows: ' + cl.key + ' row has no progress [' + st.name + ']');
      if (cl.summary && row.indexOf(VCA.ui.esc(cl.summary)) >= 0) fail('track rows: ' + cl.key + ' prints its description on the index [' + st.name + ']');
      if (/next closes at/.test(row)) nexts++;
      rows++;
    });
  }
  notes.push('track rows: ' + rows + ' list row(s) across positions, ' + nexts + ' with a next closing point');
})();

/* ---------- UX-012: closed Catch up groups print no rows ----------
 * At every position: a group with a "Show the n rows" control prints none
 * of its rows, and a group of 5 rows or fewer has no such control. */
caseOf(function catchUpFolded() {
  const r = routes.find((x) => x.pattern === '/catch-up');
  if (!r) { fail('catch up folds: /catch-up missing'); return; }
  let closed = 0, most = 0, bulks = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const html = String((r.handler({}, {}) || {}).html || '');
    most = Math.max(most, (html.match(/data-act="tick"/g) || []).length);
    // UX-041: a whole-group answer is one row of three short buttons.
    for (const g of html.matchAll(/<div class="cluster bulk"[^>]*>([\s\S]*?)<\/div>/g)) {
      bulks++;
      const labels = [...g[1].matchAll(/<button[^>]*data-act="bulk-tick"[^>]*>([\s\S]*?)<\/button>/g)].map((b) => b[1].replace(/<[^>]+>/g, '').trim());
      if (labels.length !== 3) fail('catch up bulk: a whole-group answer has ' + labels.length + ' buttons, not 3 [' + st.name + ']');
      labels.forEach((l) => { if (l.length > 10) fail('catch up bulk: "' + l + '" is too long for one row of three at 320 px [' + st.name + ']'); });
    }
    html.split(/<section|<div class="stack"><header class="shead">/).forEach((chunk) => {
      const m = chunk.match(/data-act="catchup-open"[^>]*>(?:<[^>]+>)*Show the (\d+) rows/);
      // A closed group (it has a whole-group answer) of more than five rows
      // is folded; one printed open is the fault this case is for.
      const printed = (chunk.match(/<li class="check"/g) || []).length;
      if (!m && /class="cluster bulk"/.test(chunk) && printed > 5 && !/data-act="catchup-open"/.test(chunk)) fail('catch up folds: a closed group prints its ' + printed + ' rows with no fold [' + st.name + ']');
      if (!m) return;
      closed++;
      if (/<li class="check"/.test(chunk)) fail('catch up folds: a closed group of ' + m[1] + ' prints rows [' + st.name + ']');
      if (+m[1] <= 5) fail('catch up folds: a group of ' + m[1] + ' rows is folded [' + st.name + ']');
    });
  }
  if (!bulks) fail('catch up bulk: no whole-group answer was read');
  if (!closed) fail('catch up folds: no folded group was read at any position');
  notes.push('catch up folds: ' + closed + ' closed group(s) across positions print no rows; at most ' + most + ' tick controls on one page; ' + bulks + ' whole-group answer(s) read');
})();

/* ---------- the closing bell and Catch up's answered piles (UX-076 to 078) ----------
 * The acts are pressed as the page presses them, with the sheet, the toast
 * and the redraw stood in by recorders. A move that rings the bell raises no
 * toast: the bell carries "Undo: marked done" (or "Undo: placed") beside
 * "Done for now" under its first line, before its rows, and the undo puts
 * the place back. A move that rings
 * no bell raises its toast with an undo. A whole-group answer in the bell
 * redraws the bell and raises no toast. The bell's rows are grouped by the
 * mission that closed them, in story order, each group headed with its count
 * when there are several, with a whole-group answer for two rows or more;
 * over twelve rows it lists no row of a group of two or more and hands over
 * to Catch up. On Catch up a row answered "Missed" whose return no source
 * gives stands in a pile and a tile of its own, and leaves "not sure or
 * unanswered". Where the toast stands over the sheet at 320 is read in a
 * browser (app.js keeps no toast while a sheet is open); this case reads
 * what the acts do. */
caseOf(function closingBellRules() {
  const A = VCA._acts, u = VCA.ui, views = VCA.views;
  if (!A.advance || !A['bell-undo'] || !A['bulk-tick'] || !views.ringBell || !views.trackedItems) { fail('closing bell: an act or view it needs is missing'); return; }
  const order = (m) => store.storyOrder(m);
  const items = views.trackedItems().filter((it) => it.cutoff && store.entity(it.cutoff));
  const byCut = {};
  items.forEach((it) => { (byCut[it.cutoff] = byCut[it.cutoff] || []).push(it); });
  const cuts = Object.keys(byCut).map((k) => store.entity(k)).filter((m) => order(m) !== null).sort((a, b) => order(a) - order(b));
  const story = store.missions().filter((m) => order(m) !== null).sort((a, b) => order(a) - order(b));
  const before = (m) => story.filter((x) => order(x) < order(m)).pop();
  const keep = { sheet: VCA.sheet, toast: VCA.toast, rerender: VCA.rerender };
  let rec;
  const body = { innerHTML: '', contains: () => true, querySelector: () => null, querySelectorAll: () => [] };
  const stand = () => {
    rec = { opened: 0, closed: 0, toasts: [], html: '' };
    let open = false;
    VCA.sheet = {
      open: (o) => { open = true; rec.opened++; body.innerHTML = o.html; rec.html = o.html; rec.onClose = o.onClose; },
      close: () => { if (!open) return; open = false; rec.closed++; const f = rec.onClose; rec.onClose = null; if (f) f(); },
      isOpen: () => open, body: () => (open ? body : null)
    };
    VCA.toast = (msg, o) => rec.toasts.push({ msg, undo: !!(o && o.undo), go: o && o.go ? o.go.href : null });
    VCA.rerender = () => {};
  };
  // The bell's buttons under its first line, before any row or group.
  const foot = (h) => { const m = h.match(/<div class="cluster bell-top">([\s\S]*?)<\/div>/); return m && m.index < Math.min.apply(null, [h.length].concat(['<li class="check"', '<h3 ', 'data-act="bulk-tick"'].map((x) => (h.indexOf(x) < 0 ? h.length : h.indexOf(x))))) ? m[1] : ''; };
  const label = (h, act) => [...h.matchAll(new RegExp('<button[^>]*data-act="' + act + '"[^>]*>([\\s\\S]*?)<\\/button>', 'g'))].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
  const heads = (h) => [...h.matchAll(/<h3 class="shead-title"[^>]*>([\s\S]*?)<\/h3>/g)].map((m) => {
    const parts = m[1].split('<span class="shead-count">');
    return { text: parts[0].replace(/<[^>]+>/g, '').trim(), n: parts[1] ? parseInt(parts[1], 10) : null };
  });
  let read = { single: 0, jump: 0, many: 0, silent: 0, bulk: 0, picker: 0, piles: 0 };
  try {
    // 1. Mark done across one closing point, from the mission before it.
    const one = cuts.find((m) => byCut[m.key].length >= 2 && byCut[m.key].length <= 12 && before(m));
    if (!one) fail('closing bell: no closing mission with two to twelve rows to ring');
    else {
      stand(); profile.reset(); profile.placeAt({ mission: before(one).key });
      // UX-093: one thing answered before the bell opens; the undo keeps it.
      const early = byCut[one.key][0].key;
      VCA.track.set(early, 'unsure');
      const pre = {}; byCut[one.key].forEach((it) => { pre[it.key] = VCA.track.state(it.key); });
      const at = profile.bookmarkOrder();
      A.advance(null, {}, {});
      const h = rec.html, where = ' (Mark done into ' + one.key + ')';
      if (rec.opened !== 1) fail('closing bell: Mark done into a closing point opened ' + rec.opened + ' bell(s)' + where);
      if (rec.toasts.length) fail('closing bell: Mark done raised a toast over the bell: "' + rec.toasts[0].msg + '"' + where);
      const f = foot(h);
      if (label(f, 'sheet-close').join() !== 'Done for now') fail('closing bell: "Done for now" does not stand before the bell\'s rows' + where);
      if (label(f, 'bell-undo').join() !== 'Undo: marked done') fail('closing bell: no "Undo: marked done" beside "Done for now" before the rows' + where);
      if ((h.match(/<li class="check"/g) || []).length !== byCut[one.key].length) fail('closing bell: ' + byCut[one.key].length + ' rows closed and the bell prints ' + (h.match(/<li class="check"/g) || []).length + ' rows' + where);
      if (heads(h).length) fail('closing bell: one closing point is headed as a group' + where);
      if (label(h, 'bulk-tick').length !== 3) fail('closing bell: ' + byCut[one.key].length + ' rows and no whole-group answer' + where);
      // A whole-group answer in the bell: no toast, the bell drawn again, the rows answered.
      const id = (h.match(/data-act="bulk-tick" data-bulk="([^"]+)"/) || h.match(/data-bulk="([^"]+)"[^>]*data-act="bulk-tick"/) || [])[1];
      body.innerHTML = '';
      A['bulk-tick'](body, {}, { bulk: id, state: 'missed' });
      if (rec.toasts.length) fail('closing bell: a whole-group answer in the bell raised a toast' + where);
      if (!body.innerHTML) fail('closing bell: a whole-group answer did not draw the bell again' + where);
      byCut[one.key].forEach((it) => { if (VCA.track.state(it.key) !== 'missed') fail('closing bell: "Missed all" left ' + it.key + ' ' + VCA.track.state(it.key) + where); });
      read.bulk++;
      // UX-093: the undo says it takes the answers given here back too.
      const n = byCut[one.key].length, wantUndo = 'Undo: marked done, and the ' + (n === 1 ? 'answer' : n + ' answers') + ' given here';
      if (label(foot(body.innerHTML), 'bell-undo').join() !== wantUndo) fail('closing bell: after "Missed all" the bell\'s undo reads "' + label(foot(body.innerHTML), 'bell-undo').join() + '", not "' + wantUndo + '"' + where);
      A['bell-undo']();
      byCut[one.key].forEach((it) => { if (VCA.track.state(it.key) !== pre[it.key]) fail('closing bell: the bell\'s undo left ' + it.key + ' ' + VCA.track.state(it.key) + ', not ' + pre[it.key] + ' as before the bell' + (it.key === early ? ' (answered before it opened)' : '') + where); });
      if (profile.bookmarkOrder() !== at) fail('closing bell: "Undo: marked done" left the place at ' + profile.bookmarkOrder() + ', not ' + at + where);
      if (rec.closed !== 1) fail('closing bell: "Undo: marked done" did not close the bell' + where);
      read.single++;
      // UX-095: "Missed all", "Done for now", then Today's own undo: the
      // answers stay stored, read as open, and Today counts them again.
      if (A['undo-move'] && views.openAt && views.nextClosing) {
        stand(); profile.reset(); profile.placeAt({ mission: before(one).key });
        const count = () => { const nc = views.nextClosing(); return nc ? views.openAt(nc).length : null; };
        const c0 = count();
        A.advance(null, {}, {});
        const id2 = (rec.html.match(/data-act="bulk-tick" data-bulk="([^"]+)"/) || rec.html.match(/data-bulk="([^"]+)"[^>]*data-act="bulk-tick"/) || [])[1];
        A['bulk-tick'](body, {}, { bulk: id2, state: 'missed' });
        VCA.sheet.close();
        A['undo-move'](null, {}, {});
        if (profile.bookmarkOrder() !== at) fail('closing bell: Today\'s undo after "Done for now" left the place at ' + profile.bookmarkOrder() + where);
        if (count() !== c0) fail('closing bell: after "Missed all", "Done for now" and Today\'s undo, Today counts ' + count() + ' things closing, not ' + c0 + ' as before the move' + where);
        byCut[one.key].forEach((it) => {
          if (VCA.track.state(it.key) !== 'open') fail('closing bell: after Today\'s undo ' + it.key + ' reads ' + VCA.track.state(it.key) + ' ahead of its closing mission' + where);
          if (VCA.track.stored(it.key) !== 'missed') fail('closing bell: Today\'s undo threw away the answer stored for ' + it.key + where);
        });
        read.reopened = (read.reopened || 0) + 1;
        // UX-099: passing the mission again brings the answers back, and the
        // bell opens to show them answered: nothing unanswered, the group's
        // answer marked, a word that they are earlier answers.
        stand();
        A.advance(null, {}, {});
        const h3 = rec.html, n3 = byCut[one.key].length;
        if (rec.opened !== 1) fail('closing bell: passing ' + one.key + ' again with ' + n3 + ' earlier "missed" answers opened ' + rec.opened + ' bell(s)' + where);
        else {
          if (rec.toasts.length) fail('closing bell: the bell of returning answers came with a toast: "' + rec.toasts[0].msg + '"' + where);
          const first = ((h3.match(/<p>([\s\S]*?)<\/p>/) || [])[1] || '');
          if (!/All of them answered\.$/.test(first)) fail('closing bell: the bell of returning answers opens "' + first + '", not with "All of them answered."' + where);
          const want = (n3 === 1 ? 'An answer you gave earlier stands' : n3 + ' answers you gave earlier stand') + ' again.';
          if (h3.indexOf(want) < 0) fail('closing bell: the bell of returning answers does not say "' + want + '"' + where);
          const rows = [...h3.matchAll(/<li class="check" data-state="([^"]+)"/g)].map((m) => m[1]);
          if (rows.length !== n3 || rows.some((st) => st !== 'missed')) fail('closing bell: the returning answers are drawn as ' + rows.join(',') + ', not ' + n3 + ' rows answered missed' + where);
          if (n3 > 1 && h3.indexOf(n3 + ' of ' + n3 + ' answered: missed') < 0) fail('closing bell: the group of returning answers has no "' + n3 + ' of ' + n3 + ' answered: missed" line' + where);
          if (n3 > 1 && !/aria-pressed="true"[^>]*data-act="bulk-tick"[^>]*data-state="missed"|data-act="bulk-tick"[^>]*data-state="missed"[^>]*aria-pressed="true"/.test(h3)) fail('closing bell: the group\'s "missed" answer is not marked in the bell of returning answers' + where);
          read.returned = (read.returned || 0) + 1;
        }
        VCA.sheet.close();
      } else fail('closing bell: undo-move, openAt or nextClosing is missing');
    }
    // 2. "I'm past it" across several closing points, and the bell over a dozen rows.
    const runs = [];
    for (let i = 0; i < cuts.length; i++) for (let j = i + 1; j < cuts.length; j++) {
      const span = cuts.slice(i, j + 1), n = span.reduce((a, m) => a + byCut[m.key].length, 0);
      if (before(cuts[i])) runs.push({ from: before(cuts[i]), to: cuts[j], span, n });
    }
    const small = runs.filter((r) => r.n <= 12).sort((a, b) => b.span.length - a.span.length)[0];
    const big = runs.filter((r) => r.n > 12 && r.span.some((m) => byCut[m.key].length > 1)).sort((a, b) => b.span.length - a.span.length)[0];
    [small, big].forEach((r) => {
      if (!r) { fail('closing bell: no jump across closing points of ' + (r === small ? 'twelve rows or fewer' : 'more than twelve rows') + ' to ring'); return; }
      stand(); profile.reset(); profile.placeAt({ mission: r.from.key });
      A.advance(null, {}, { mission: r.to.key });
      const h = rec.html, where = ' (past ' + r.to.key + ' from ' + r.from.key + ', ' + r.n + ' rows at ' + r.span.length + ' places)';
      if (rec.opened !== 1 || rec.toasts.length) fail('closing bell: the jump opened ' + rec.opened + ' bell(s) and raised ' + rec.toasts.length + ' toast(s)' + where);
      const got = heads(h), want = r.span.map((m) => { const t = 'Closed at ' + u.cutoffPhrase(m); return { text: t.charAt(0).toUpperCase() + t.slice(1), n: byCut[m.key].length }; });
      if (JSON.stringify(got) !== JSON.stringify(want)) fail('closing bell: the groups read ' + JSON.stringify(got) + ', in story order they are ' + JSON.stringify(want) + where);
      const bulks = label(h, 'bulk-tick').length / 3, wantBulks = r.span.filter((m) => byCut[m.key].length > 1).length;
      if (bulks !== wantBulks) fail('closing bell: ' + bulks + ' whole-group answers for ' + wantBulks + ' groups of two rows or more' + where);
      const ticks = (h.match(/<li class="check"/g) || []).length;
      const wantTicks = r.n > 12 ? r.span.filter((m) => byCut[m.key].length === 1).length : r.n;
      if (ticks !== wantTicks) fail('closing bell: ' + ticks + ' rows printed, ' + wantTicks + ' expected' + where);
      const hands = new RegExp('href="' + VCA.href('page', 'catch-up').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"').test(h);
      if (r.n > 12 && !hands) fail('closing bell: over twelve rows and no way on to Catch up' + where);
      else if (r.n > 12 && h.indexOf('href="' + VCA.href('page', 'catch-up') + '"') > h.indexOf('<h3 ')) fail('closing bell: the way on to Catch up stands after the first group' + where);
      if (r.n <= 12 && hands) fail('closing bell: twelve rows or fewer and the rows are handed to Catch up' + where);
      if (!new RegExp('^<div class="stack"><p>' + r.n + ' things closed').test(h)) fail('closing bell: the bell does not open with how many closed' + where);
      if (!/^<button/.test(foot(h)) || label(foot(h), 'bell-undo').length !== 1) fail('closing bell: the jump\'s bell has no undo beside "Done for now" before its groups' + where);
      // UX-086: a group answered with no rows on show says its answer.
      if (r.n > 12) {
        const g = r.span.find((m) => byCut[m.key].length > 1), n = byCut[g.key].length;
        const firstId = (x) => (x.match(/data-bulk="([^"]+)"/) || [])[1];
        const pressed = (x) => [...x.matchAll(/<button[^>]*aria-pressed="true"[^>]*data-act="bulk-tick"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
        const said = (x) => (x.match(/<p class="bell-answered">([^<]*)<\/p>/) || [])[1] || '';
        [['missed', 'Missed all', 'missed'], ['unsure', 'Not sure', 'not sure']].forEach(([st, word, line], k) => {
          const was = k ? body.innerHTML : h;
          A['bulk-tick'](body, {}, { bulk: firstId(was), state: st });
          const h2 = body.innerHTML;
          if (h2 === was) fail('closing bell: "' + word + '" on a group with no rows drew the bell exactly as it was' + where);
          if (pressed(h2).join() !== word) fail('closing bell: after "' + word + '" the pressed answers are [' + pressed(h2).join(', ') + ']' + where);
          if (said(h2) !== n + ' of ' + n + ' answered: ' + line) fail('closing bell: after "' + word + '" the group says "' + said(h2) + '"' + where);
          if (!new RegExp('^<div class="stack"><p>' + r.n + ' things closed[^<]*\\. ' + (r.n - n) + ' not answered yet\\.</p>').test(h2)) fail('closing bell: after "' + word + '" the first line does not count ' + (r.n - n) + ' unanswered' + where);
          if (rec.toasts.length) fail('closing bell: "' + word + '" in the bell raised a toast' + where);
        });
      }
      read[r.n > 12 ? 'many' : 'jump']++;
      VCA.sheet.close();
    });
    // 3. A move that closes nothing open rings no bell and keeps its toast.
    const quiet = story.find((m, i) => i > 0 && !byCut[m.key]);
    if (quiet) {
      stand(); profile.reset(); profile.placeAt({ mission: before(quiet).key });
      A.advance(null, {}, {});
      if (rec.opened) fail('closing bell: Mark done into ' + quiet.key + ', where nothing closes, opened a bell');
      if (rec.toasts.length !== 1 || !rec.toasts[0].undo) fail('closing bell: Mark done with no bell raised ' + rec.toasts.length + ' toast(s), ' + (rec.toasts[0] && rec.toasts[0].undo ? 'with' : 'without') + ' an undo');
      read.silent++;
    }
    // UX-099: things all ticked done before the move bring no answer back:
    // still no bell, still the toast.
    if (one) {
      stand(); profile.reset(); profile.placeAt({ mission: before(one).key });
      byCut[one.key].forEach((it) => VCA.track.set(it.key, 'done'));
      A.advance(null, {}, {});
      if (rec.opened) fail('closing bell: Mark done into ' + one.key + ' with every thing there ticked done opened a bell');
      if (rec.toasts.length !== 1) fail('closing bell: Mark done with every thing ticked done raised ' + rec.toasts.length + ' toast(s)');
      read.silent++;
    }
    // UX-103: a move by chapter on You rings no bell; its toast says how
    // many earlier answers stand again, by the bell's count, and points at
    // Catch up. The path pressed at pass 13: six answered "missed" at Coming
    // Home, back to Feng Shui, the chapter picker to Chapter 2. An answer
    // behind the reader already (not brought back) is not counted.
    if (A['me-chapter'] && one && views.answersBack) {
      stand(); profile.reset(); profile.placeAt({ mission: before(one).key });
      const behind = cuts.find((m) => order(m) < order(before(one)));
      if (behind) VCA.track.set(byCut[behind.key][0].key, 'missed');
      byCut[one.key].forEach((it) => VCA.track.set(it.key, 'missed'));
      const n6 = byCut[one.key].length;
      A['me-chapter']({ value: '2' }, {}, {});
      const t = rec.toasts[rec.toasts.length - 1] || {};
      const want = 'Position changed. ' + n6 + ' answers you gave earlier stand again.';
      if (rec.opened) fail('closing bell: the chapter picker opened a bell');
      if (t.msg !== want) fail('closing bell: the chapter picker past ' + one.key + ' with ' + n6 + ' earlier answers says "' + t.msg + '", not "' + want + '"');
      if (!t.undo || !t.go || !/catch-up/.test(t.go)) fail('closing bell: the toast of returning answers has ' + (t.undo ? '' : 'no undo, ') + (t.go ? 'a link to ' + t.go : 'no link to Catch up'));
      // Back to Chapter 1: a move back says "Position changed" as before.
      stand();
      A['me-chapter']({ value: '1' }, {}, {});
      const t2 = rec.toasts[rec.toasts.length - 1] || {};
      if (t2.msg !== 'Position changed' || t2.go) fail('closing bell: a move back by chapter says "' + t2.msg + '"' + (t2.go ? ' with a link' : ''));
      // A move that brings no answer back: "Position changed" as before.
      stand(); profile.reset(); profile.placeAt({ chapter: 1 });
      A['me-chapter']({ value: '2' }, {}, {});
      const t3 = rec.toasts[rec.toasts.length - 1] || {};
      if (t3.msg !== 'Position changed' || t3.go) fail('closing bell: a move by chapter that brings no answer back says "' + t3.msg + '"' + (t3.go ? ' with a link' : ''));
      read.chapterMove = 1;
    } else fail('closing bell: me-chapter, a closing mission or views.answersBack is missing');
    // UX-100: a bell of one thing asks "Did you get it?".
    const lone = cuts.find((m) => byCut[m.key].length === 1 && before(m));
    if (!lone) fail('closing bell: no closing mission with one row to ring');
    else {
      stand(); profile.reset(); profile.placeAt({ mission: before(lone).key });
      A.advance(null, {}, {});
      const first = ((rec.html.match(/<p>([\s\S]*?)<\/p>/) || [])[1] || '');
      if (rec.opened !== 1) fail('closing bell: Mark done into ' + lone.key + ', where one thing closes, opened ' + rec.opened + ' bell(s)');
      else if (!/^1 thing closed [^<]*\. Did you get it\?$/.test(first)) fail('closing bell: the bell of one thing opens "' + first + '", not "1 thing closed … Did you get it?" (' + lone.key + ')');
      read.lone = 1;
      // UX-104: answered, the bell of one says "Answered.", not "All of them".
      if (rec.opened === 1) {
        VCA.track.set(byCut[lone.key][0].key, 'missed');
        body.innerHTML = '';
        A['sheet-redraw'](body, {}, {});
        const first2 = ((body.innerHTML.match(/<p>([\s\S]*?)<\/p>/) || [])[1] || '');
        if (!/^1 thing closed [^<]*\. Answered\.$/.test(first2)) fail('closing bell: the bell of one thing, answered, opens "' + first2 + '", not "1 thing closed … Answered." (' + lone.key + ')');
      }
      VCA.sheet.close();
    }
    // 4. The mission picker (Be more exact) across a closing point.
    if (one && A['pick-mission']) {
      stand(); profile.reset(); profile.placeAt({ mission: before(one).key });
      const form = { querySelector: () => ({ value: String(order(one)) }), getAttribute: (k) => (k === 'data-chapter' ? String(one.chapter) : k === 'data-bell' ? '1' : null) };
      A['pick-mission'](form, {}, {});
      if (rec.opened !== 1 || rec.toasts.length) fail('closing bell: the picker past ' + one.key + ' opened ' + rec.opened + ' bell(s) and raised ' + rec.toasts.length + ' toast(s)');
      else if (label(foot(rec.html), 'bell-undo').join() !== 'Undo: placed') fail('closing bell: the picker\'s bell has no "Undo: placed" beside "Done for now"');
      read.picker++;
      VCA.sheet.close();
    }
  } finally { VCA.sheet = keep.sheet; VCA.toast = keep.toast; VCA.rerender = keep.rerender; }
  // 5. Catch up: "Missed" with no word on its return has a pile and a tile of its own.
  const cu = routes.find((r) => r.pattern === '/catch-up');
  const unknown = items.filter((it) => { const e = it.entity ? store.entity(it.entity) : null; const rcv = e && e.missable ? e.missable.recovery || 'unknown' : 'unknown'; return rcv === 'unknown' && !(u.unlikelyMissable && u.unlikelyMissable(it)); });
  const last = cuts[cuts.length - 1];
  if (!cu || !unknown.length || !last) fail('closing bell: Catch up, a row of unknown return or a last closing point is missing');
  else {
    const fig = (h, words) => { const m = h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').match(new RegExp('(\\d+|None) ' + words)); return m ? (m[1] === 'None' ? 0 : +m[1]) : null; };
    profile.reset(); profile.placeAt({ mission: last.key }); u.clearPins && u.clearPins();
    const h0 = String(cu.handler({}, {}).html);
    const take = unknown.slice(0, 3);
    take.forEach((it) => VCA.track.set(it.key, 'missed')); u.clearPins && u.clearPins();
    const h1 = String(cu.handler({}, {}).html);
    const a0 = fig(h0, 'not sure or unanswered'), a1 = fig(h1, 'not sure or unanswered'), k1 = fig(h1, 'missed, return not known');
    if (a0 === null || a1 === null) fail('closing bell: Catch up gives no "not sure or unanswered" count');
    else if (a0 - a1 !== take.length) fail('closing bell: ' + take.length + ' rows answered "Missed" with no word on their return moved "not sure or unanswered" from ' + a0 + ' to ' + a1);
    if (k1 !== take.length) fail('closing bell: Catch up\'s "missed, return not known" reads ' + k1 + ' after ' + take.length + ' such answers');
    const sec = (h1.split(/<section/).find((x) => />Missed, and no source says whether it returns</.test(x)) || '');
    if ((sec.match(/<li class="check"/g) || []).length !== take.length) fail('closing bell: the pile "Missed, and no source says whether it returns" holds ' + (sec.match(/<li class="check"/g) || []).length + ' rows, not ' + take.length);
    read.piles++;
    profile.reset();
  }
  notes.push('closing bell: Mark done ' + read.single + ', jumps ' + read.jump + ' and ' + read.many + ' over twelve rows, ' + read.silent + ' move with no bell, ' + read.picker + ' picker, ' + read.bulk + ' group answer in the bell, ' + (read.returned || 0) + ' bell of returning answers, ' + (read.lone || 0) + ' bell of one, ' + (read.chapterMove || 0) + ' move by chapter; Catch up piles ' + read.piles);
})();

/* ---------- UX-011: #/stuck pages its groups; "Where you are" first ----------
 * At every position: no list of notes prints more than 5 cards before its
 * "more" link (leads, folded apart, aside); with a bookmark, the problems
 * the rule opens for the last and the next story mission lead the page. */
// UX-090: Restore says what came in and what it replaced, by count, and
// carries an undo that puts back the stored profile exactly; it stays on You
// for the visit. Into a browser with nothing set: the count, no undo.
caseOf(function restoreUndoRules() {
  const sansMark = (t) => { const o = JSON.parse(t); delete o.replaced; return JSON.stringify(o); };
  const A = VCA._acts, rMe = routes.find((r) => r.pattern === '/me');
  if (!A['me-import'] || !A['me-import-undo'] || !rMe) { fail('restore: me-import, me-import-undo or the /me route is missing'); return; }
  const keys = VCA.views.trackedItems().map((it) => it.key).slice(0, 3);
  const claim = store.claims ? store.claims()[0] : null;
  const keep = { toast: VCA.toast, rerender: VCA.rerender, get: win.document.getElementById };
  const toasts = [];
  let pasted = '';
  VCA.toast = (msg, o) => toasts.push({ msg, undo: o && o.undo });
  VCA.rerender = () => {};
  win.document.getElementById = (id) => (id === 'me-import-text' ? { value: pasted } : null);
  const me = () => String(rMe.handler({}, {}).html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  try {
    // The backup: Chapter 3, two ticks, one saved note.
    profile.reset(); profile.placeAt({ chapter: 3 });
    VCA.track.set(keys[0], 'done'); VCA.track.set(keys[1], 'missed');
    if (claim) VCA.track.star(claim.key, true);
    pasted = profile.exportText();
    // 1. Into a browser with nothing set: the count, no undo.
    profile.reset(); toasts.length = 0;
    A['me-import'](null, {}, {});
    const want = 'Restored: Chapter 3, 2 ticks' + (claim ? ', 1 saved note' : '') + '.';
    if (!toasts.length || toasts[0].msg !== want || toasts[0].undo) fail('restore: into an empty browser the toast reads ' + JSON.stringify(toasts[0] && toasts[0].msg) + (toasts[0] && toasts[0].undo ? ', with an undo' : '') + ', not "' + want + '" alone');
    const h1 = String(rMe.handler({}, {}).html);
    if (me().indexOf(want) < 0) fail('restore: You does not say what the restore brought in');
    if (/data-act="me-import-undo"/.test(h1)) fail('restore: an undo is offered with nothing to put back');
    // 2. Over a set profile: Chapter 1, one tick.
    profile.reset(); profile.placeAt({ chapter: 1 }); VCA.track.set(keys[2], 'done');
    const stored = storage['vca-profile'];
    toasts.length = 0;
    A['me-import'](null, {}, {});
    const line = want + ' Before it: Chapter 1, 1 tick.';
    if (!toasts.length || toasts[0].msg !== line || typeof toasts[0].undo !== 'function') fail('restore: over a set profile the toast reads ' + JSON.stringify(toasts[0] && toasts[0].msg) + (toasts[0] && toasts[0].undo ? '' : ', with no undo') + ', not "' + line + '" with an undo');
    if (profile.get().chapter !== 3) fail('restore: the backup did not come in');
    const h2 = String(rMe.handler({}, {}).html);
    if (me().indexOf(line) < 0) fail('restore: You does not carry the line "' + line + '"');
    if (!/data-act="me-import-undo"/.test(h2)) fail('restore: You carries no undo of the restore');
    else if (h2.indexOf('data-act="me-import-undo"') < h2.indexOf('data-act="me-import"')) fail('restore: the undo stands before the restore box');
    A['me-import-undo'](null, {}, {});
    // UX-102: the undo of a restore is a restore, so it writes a new mark;
    // everything else must be back exactly.
    if (sansMark(storage['vca-profile']) !== sansMark(stored)) fail('restore: the undo did not put back the stored profile exactly');
    if (JSON.parse(storage['vca-profile']).replaced === JSON.parse(stored).replaced) fail('restore: the undo of a restore wrote no new mark');
    if (/data-act="me-import-undo"/.test(String(rMe.handler({}, {}).html))) fail('restore: the undo is still offered after it was used');
    // 3. UX-097: one step. A tick after the restore withdraws the undo; the
    // count line stays, and the undo can no longer take the tick.
    profile.reset(); profile.placeAt({ chapter: 1 }); VCA.track.set(keys[2], 'done');
    A['me-import'](null, {}, {});
    VCA.track.set(keys[2], 'missed');
    const after = storage['vca-profile'];
    if (/data-act="me-import-undo"/.test(String(rMe.handler({}, {}).html))) fail('restore: a tick after the restore left "Undo the restore" on You');
    if (me().indexOf(line) < 0) fail('restore: a tick after the restore took away the count line');
    A['me-import-undo'](null, {}, {});
    if (storage['vca-profile'] !== after) fail('restore: the restore\'s undo, pressed after a tick, changed the stored profile');
  } finally {
    VCA.toast = keep.toast; VCA.rerender = keep.rerender; win.document.getElementById = keep.get;
    profile.reset();
  }
})();

// UX-096: an undo of a move never changes the spoiler limit or "how far
// ahead" unless the move itself changed them (finishing lifts both), and then
// only while they still stand where the move left them, each setting judged
// on its own: a finish, then only the limit lowered, and the undo must not
// leave "the whole game" on. For a plain move with
// and without a bell, a finish by "Mark done", a finish from the mission
// picker, from You's chapter picker and from setup, and You's chapter picker
// to another chapter: make the move, set the limit and the horizon to other
// values with You's own control (both, or one alone), press each undo on offer (the toast's, the
// bell's, "Done for now" then the line "Undo: ..." on You): both are the ones
// the reader set, and the place is back. And the untouched path: finish,
// change nothing, undo: the limit from before the finish is back.
caseOf(function undoLimitRules() {
  const A = VCA._acts, rMe = routes.find((r) => r.pattern === '/me');
  const need = ['advance', 'bell-undo', 'pick-mission', 'me-chapter', 'setup-stage', 'undo-move', 'me-set', 'me-reset-confirm'];
  if (need.some((n) => !A[n]) || !rMe || !VCA.views.trackedItems) { fail('undo and limit: an act it needs, or the /me route, is missing'); return; }
  const order = (m) => store.storyOrder(m);
  const story = store.missions().filter((m) => order(m) !== null).sort((a, b) => order(a) - order(b));
  const closes = {};
  VCA.views.trackedItems().forEach((it) => { if (it.cutoff) closes[it.cutoff] = true; });
  const last = story[story.length - 1], penult = story[story.length - 2];
  // A mission well inside the story whose successor closes something (a bell) and one whose successor closes nothing (a toast).
  const inner = story.slice(2, story.length - 4);
  const beforeBell = inner.find((m, i) => closes[(story[story.indexOf(m) + 1] || {}).key]);
  const beforeQuiet = inner.find((m) => !closes[(story[story.indexOf(m) + 1] || {}).key]);
  if (!last || !penult || !beforeBell || !beforeQuiet) { fail('undo and limit: the story gives no mission before a closing point, or none before a quiet one'); return; }
  const keep = { sheet: VCA.sheet, toast: VCA.toast, rerender: VCA.rerender, go: VCA.go };
  let rec;
  const body = { innerHTML: '', contains: () => true, querySelector: () => null, querySelectorAll: () => [] };
  const stand = () => {
    rec = { toast: null, html: '' };
    let open = false, onClose = null;
    VCA.sheet = {
      open: (o) => { open = true; body.innerHTML = o.html; rec.html = o.html; onClose = o.onClose || null; },
      close: () => { if (!open) return; open = false; rec.html = ''; const f = onClose; onClose = null; if (f) f(); },
      isOpen: () => open, body: () => (open ? body : null)
    };
    VCA.toast = (msg, o) => { rec.toast = { msg, undo: (o && o.undo) || null }; };
    VCA.rerender = () => {};
    VCA.go = () => {};
  };
  const pick = (m) => ({ querySelector: () => ({ value: String(order(m)) }), getAttribute: (k) => (k === 'data-chapter' ? String(m.chapter) : k === 'data-bell' ? '1' : null) });
  const MOVES = [
    { name: 'Mark done where nothing closes', from: beforeQuiet, lifts: false, press: () => A.advance(null, {}, {}) },
    { name: 'Mark done into a closing point', from: beforeBell, lifts: false, press: () => A.advance(null, {}, {}) },
    { name: 'You\'s chapter picker to another chapter', from: beforeQuiet, lifts: false, press: () => A['me-chapter']({ value: String(beforeQuiet.chapter >= 5 ? 4 : beforeQuiet.chapter + 1) }, {}, {}) },
    { name: 'a finish by Mark done', from: penult, lifts: true, press: () => A.advance(null, {}, {}) },
    { name: 'a finish from the mission picker', from: penult, lifts: true, press: () => A['pick-mission'](pick(last), {}, {}) },
    { name: 'a finish from You\'s chapter picker', from: beforeQuiet, lifts: true, press: () => A['me-chapter']({ value: 'finished' }, {}, {}) },
    { name: 'a finish from setup', from: beforeQuiet, lifts: true, press: () => A['setup-stage'](null, {}, { value: 'finished' }) }
  ];
  // What the reader presses after the move: both settings (lower, higher, mixed), or one alone.
  const SETS = [null, { ceiling: 0, horizon: 'chapter' }, { ceiling: 3, horizon: 'all' }, { ceiling: 2, horizon: 'all' }, { ceiling: 3, horizon: 'chapter' }, { ceiling: 0, horizon: 'next' },
    { ceiling: 0 }, { ceiling: 2 }, { horizon: 'chapter' }, { horizon: 'next' }];
  const said = (x) => (x.ceiling !== undefined ? 'limit ' + x.ceiling : '') + (x.ceiling !== undefined && x.horizon !== undefined ? ' and ' : '') + (x.horizon !== undefined ? '"' + x.horizon + '"' : '');
  const LIFT = { ceiling: 3, horizon: 'all' };
  const START = [{ ceiling: 1, horizon: 'next' }, { ceiling: 2, horizon: 'chapter' }];
  const lineOnYou = () => /data-act="undo-move"/.test(String(rMe.handler({}, {}).html));
  // Each returns false when that undo is not on offer for this move.
  const UNDOS = {
    'the toast': () => { if (!rec.toast || !rec.toast.undo) return false; rec.toast.undo(); },
    'the bell': () => { if (!/data-act="bell-undo"/.test(rec.html)) return false; A['bell-undo'](null, {}, {}); },
    'the line on You': () => { if (VCA.sheet.isOpen()) VCA.sheet.close(); if (!lineOnYou()) return false; A['undo-move'](null, {}, {}); }
  };
  const pressed = { 'the toast': 0, 'the bell': 0, 'the line on You': 0 };
  let trials = 0, untouched = 0, lifted = 0, alone = 0;
  try {
    MOVES.forEach((mv) => {
      START.forEach((st0) => {
        SETS.forEach((set) => {
          Object.keys(UNDOS).forEach((un) => {
            stand();
            // As a reader who reset and set a place: the page's own reset forgets the last move.
            A['me-reset-confirm'](null, {}, {});
            profile.placeAt({ mission: mv.from.key });
            profile.set({ ceiling: st0.ceiling, horizon: st0.horizon });
            rec.toast = null;
            const at = profile.bookmarkOrder(), where = ' (' + mv.name + ', from limit ' + st0.ceiling + ' and "' + st0.horizon + '", ' + (set ? 'then ' + said(set) + ' pressed' : 'nothing set since') + ', undone by ' + un + ')';
            mv.press();
            const mid = profile.get();
            if (mv.lifts && (mid.stage !== 'finished' || mid.ceiling !== 3 || mid.horizon !== 'all')) { fail('undo and limit: the move did not finish the story and lift the limit' + where); return; }
            if (!mv.lifts && (mid.ceiling !== st0.ceiling || mid.horizon !== st0.horizon)) { fail('undo and limit: a move that is not a finish changed the limit' + where); return; }
            if (set) {
              // The reader's own control on You. A press that raises no toast leaves the move's toast up.
              const t = rec.toast;
              if (set.ceiling !== undefined) A['me-set'](null, {}, { field: 'ceiling', value: String(set.ceiling) });
              if (set.horizon !== undefined) A['me-set'](null, {}, { field: 'horizon', value: set.horizon });
              if (rec.toast !== t) { fail('undo and limit: setting the limit on You raised a toast, so the case no longer reads the move\'s' + where); return; }
            }
            if (UNDOS[un]() === false) return;
            pressed[un]++; trials++;
            const p = profile.get();
            if (profile.bookmarkOrder() !== at || p.stage === 'finished') fail('undo and limit: the undo did not put the place back' + where);
            // What is owed, setting by setting: the reader's own where they pressed one, unless it is the very
            // value the lift left (it cannot be told from "untouched"); otherwise the one from before the move.
            const want = {};
            ['ceiling', 'horizon'].forEach((f) => {
              const theirs = set && set[f] !== undefined && !(mv.lifts && set[f] === LIFT[f]);
              want[f] = theirs ? set[f] : st0[f];
            });
            if (set && (set.ceiling === undefined || set.horizon === undefined)) alone++;
            if (p.ceiling !== want.ceiling || p.horizon !== want.horizon) fail('undo and limit: after the undo the limit is ' + p.ceiling + ' and "' + p.horizon + '", owed ' + want.ceiling + ' and "' + want.horizon + '"' + where);
            if (!set) untouched++;
            if (!set && mv.lifts) lifted++;
          });
        });
      });
    });
  } finally {
    VCA.sheet = keep.sheet; VCA.toast = keep.toast; VCA.rerender = keep.rerender; VCA.go = keep.go;
    profile.reset();
  }
  if (!pressed['the toast'] || !pressed['the bell'] || !pressed['the line on You'] || !lifted || !alone) fail('undo and limit: ground too small (toast ' + pressed['the toast'] + ', bell ' + pressed['the bell'] + ', line ' + pressed['the line on You'] + ', finishes undone untouched ' + lifted + ')');
  notes.push('undo and limit: ' + MOVES.length + ' kinds of move, ' + trials + ' undo(s) pressed (the toast ' + pressed['the toast'] + ', the bell ' + pressed['the bell'] + ', the line on You ' + pressed['the line on You'] + '); ' + (trials - untouched) + ' after the reader set the limit (' + alone + ' with one setting alone), ' + untouched + ' untouched, ' + lifted + ' of them a finish whose lift came back');
})();

// UX-098: a peek is "for this visit" under the profile it was pressed under.
// "Reset everything" and a restore forget every peek before any page is drawn
// again: a peeked entry's page and a peeked list then render exactly as they
// do for a reader who pressed nothing. A peek that survived would show a
// later mission's name and notes to a reader with nothing set.
caseOf(function peekResetRules() {
  const A = VCA._acts, vis = VCA.vis;
  const rEnt = routes.find((r) => r.pattern === '/e/:type/:slug'), rCh = routes.find((r) => r.pattern === '/chapter/:n');
  if (!A['me-reset-confirm'] || !A['me-import'] || !A['me-import-undo'] || !rEnt || !rCh || !vis.peek || !vis.isPeeked) { fail('peek and reset: an act, a route or vis.peek is missing'); return; }
  const order = (m) => store.storyOrder(m);
  const story = store.missions().filter((m) => order(m) !== null).sort((a, b) => order(a) - order(b));
  const last = story[story.length - 1];
  const ent = () => String(rEnt.handler({ type: 'mission', slug: last.slug }, {}).html);
  const chap = () => String(rCh.handler({ n: '5' }, {}).html);
  const scopesOf = (html) => { const out = [], re = /data-act="peek" data-scope="([^"]+)"/g; let m; while ((m = re.exec(html))) if (out.indexOf(m[1]) < 0) out.push(m[1]); return out; };
  const keep = { sheet: VCA.sheet, toast: VCA.toast, rerender: VCA.rerender, go: VCA.go, get: win.document.getElementById };
  let pasted = '';
  VCA.sheet = { open: () => {}, close: () => {}, isOpen: () => false, body: () => null };
  VCA.toast = () => {}; VCA.rerender = () => {}; VCA.go = () => {};
  win.document.getElementById = (id) => (id === 'me-import-text' ? { value: pasted } : null);
  let peeks = 0, read = 0;
  try {
    // What a reader who pressed nothing is shown: with nothing set, and with a backup restored.
    profile.reset();
    const fresh = { ent: ent(), chap: chap() };
    profile.placeAt({ chapter: 1 });
    const atOne = { ent: ent(), chap: chap() };
    profile.placeAt({ chapter: 2 });
    pasted = profile.exportText();
    const restored = { ent: ent(), chap: chap() };
    if (fresh.ent.indexOf(last.name) >= 0 || restored.ent.indexOf(last.name) >= 0) { fail('peek and reset: the last story mission is named to a reader who has not reached it, so the case cannot bite'); return; }
    const peekAll = () => {
      const scopes = scopesOf(ent()).concat(scopesOf(chap()));
      scopes.forEach((sc) => { if (!vis.isPeeked(sc)) { vis.peek(sc); peeks++; } });
      return scopes;
    };
    // 1. Peek at Chapter 1, then the page's own reset.
    profile.reset(); profile.placeAt({ chapter: 1 });
    let scopes = peekAll();
    if (scopes.length < 2) { fail('peek and reset: the held entry and the later chapter offer ' + scopes.length + ' peek(s); ground too small'); return; }
    if (ent().indexOf(last.name) < 0) { fail('peek and reset: the peek does not open the entry, so the case cannot bite'); return; }
    A['me-reset-confirm'](null, {}, {});
    scopes.forEach((sc) => { if (vis.isPeeked(sc)) fail('peek and reset: after "Reset everything" the peek of ' + sc + ' is still open'); });
    if (ent() !== fresh.ent) fail('peek and reset: after "Reset everything" the peeked entry\'s page does not render as for a reader who pressed nothing' + (ent().indexOf(last.name) >= 0 ? ' (it names the mission)' : ''));
    if (chap() !== fresh.chap) fail('peek and reset: after "Reset everything" the later chapter\'s page does not render as for a reader who pressed nothing');
    read += 2;
    // 2. Peek at Chapter 1, then a restore of a backup made elsewhere.
    profile.reset(); profile.placeAt({ chapter: 1 });
    scopes = peekAll();
    A['me-import'](null, {}, {});
    if (profile.get().chapter !== 2) { fail('peek and reset: the restore did not come in'); return; }
    scopes.forEach((sc) => { if (vis.isPeeked(sc)) fail('peek and reset: after a restore the peek of ' + sc + ' is still open'); });
    if (ent() !== restored.ent) fail('peek and reset: after a restore the peeked entry\'s page does not render as for a reader who pressed nothing' + (ent().indexOf(last.name) >= 0 ? ' (it names the mission)' : ''));
    if (chap() !== restored.chap) fail('peek and reset: after a restore the later chapter\'s page does not render as for a reader who pressed nothing');
    read += 2;
    // 3. A restore, a peek under the restored profile, then "Undo the restore":
    // what comes back is the profile from before, and it starts with nothing peeked.
    profile.reset(); profile.placeAt({ chapter: 1 });
    A['me-import'](null, {}, {});
    if (profile.get().chapter !== 2) { fail('peek and reset: the second restore did not come in'); return; }
    scopes = peekAll();
    if (ent().indexOf(last.name) < 0) { fail('peek and reset: the peek under the restored profile does not open the entry, so the case cannot bite'); return; }
    A['me-import-undo'](null, {}, {});
    if (profile.get().chapter !== 1) { fail('peek and reset: "Undo the restore" did not put the earlier profile back'); return; }
    scopes.forEach((sc) => { if (vis.isPeeked(sc)) fail('peek and reset: after "Undo the restore" the peek of ' + sc + ' is still open'); });
    if (ent() !== atOne.ent) fail('peek and reset: after "Undo the restore" the peeked entry\'s page does not render as for a reader who pressed nothing' + (ent().indexOf(last.name) >= 0 ? ' (it names the mission)' : ''));
    if (chap() !== atOne.chap) fail('peek and reset: after "Undo the restore" the later chapter\'s page does not render as for a reader who pressed nothing');
    read += 2;
  } finally {
    VCA.sheet = keep.sheet; VCA.toast = keep.toast; VCA.rerender = keep.rerender; VCA.go = keep.go; win.document.getElementById = keep.get;
    profile.reset();
  }
  if (!peeks || read < 6) fail('peek and reset: ground too small (' + peeks + ' peeks, ' + read + ' pages compared)');
  notes.push('peek and reset: ' + peeks + ' peek(s) pressed on a held entry and a later chapter; after the page\'s reset, after a restore and after "Undo the restore" none is open and ' + read + ' page(s) render as for a reader who pressed nothing');
})();

// UX-107: a closed sheet keeps nothing it said. The real VCA.sheet runs
// here over a stand-in #sheet element (the shell is not booted): after the
// bell's "Done for now", the bell's undo, the backup sheet's Close, the
// reset sheet's "Keep my progress" and its confirm, and another tab's
// replace (app.js dropStanding), the sheet's title and body are empty, so
// no mission, no answer and no backup text stays in the page, hidden.
caseOf(function sheetEmptyRules() {
  const A = VCA._acts, views = VCA.views;
  if (!A.advance || !A['sheet-close'] || !A['bell-undo'] || !A['me-export'] || !A['me-reset'] || !A['me-reset-confirm'] || !VCA.dropStanding || !views.trackedItems) { fail('sheet empty: an act, the bell or dropStanding is missing'); return; }
  const keep = { toast: VCA.toast, rerender: VCA.rerender, go: VCA.go, get: win.document.getElementById };
  const title = { textContent: '' };
  const body = { innerHTML: '', scrollTop: 0, querySelectorAll: () => [], querySelector: () => null, contains: () => true };
  // app.js keeps the element it found. Once the case ends the stand-in
  // stays closed whatever is asked of it, so later cases meet a sheet that
  // opens nothing, as before this case ran.
  let live = true, hid = true;
  const el = Object.assign(fakeEl(), { focus: noop });
  Object.defineProperty(el, 'hidden', { get: () => (live ? hid : true), set: (v) => { if (live) hid = !!v; } });
  el.querySelector = (sel) => (sel === '[data-sheet-title]' ? title : sel === '[data-sheet-body]' ? body : sel === '.sheet-panel' ? null : null);
  win.document.getElementById = (id) => (id === 'sheet' ? el : keep.get(id));
  VCA.rerender = () => {}; VCA.go = () => {};
  const order = (m) => store.storyOrder(m);
  const byCut = {};
  views.trackedItems().forEach((it) => { if (it.cutoff) (byCut[it.cutoff] = byCut[it.cutoff] || []).push(it); });
  const story = store.missions().filter((m) => order(m) !== null).sort((a, b) => order(a) - order(b));
  const before = (m) => story.filter((x) => order(x) < order(m)).pop();
  const one = story.find((m) => byCut[m.key] && byCut[m.key].length >= 2 && byCut[m.key].length <= 12 && before(m));
  let closed = 0;
  const shut = (how) => {
    if (VCA.sheet.isOpen()) fail('sheet empty: ' + how + ' left the sheet open');
    if (title.textContent || body.innerHTML) fail('sheet empty: after ' + how + ' the closed sheet still holds ' + (title.textContent ? 'its title "' + title.textContent + '"' : '') + (body.innerHTML ? ' ' + body.innerHTML.length + ' characters of body' : ''));
    if (VCA.sheet.body()) fail('sheet empty: after ' + how + ' VCA.sheet.body() still hands out the closed body');
    closed++;
  };
  const opened = (what) => {
    if (!VCA.sheet.isOpen() || !title.textContent || !body.innerHTML) { fail('sheet empty: ' + what + ' did not open a sheet with a title and a body, so the case cannot bite'); return false; }
    return true;
  };
  const bell = () => { profile.reset(); profile.placeAt({ mission: before(one).key }); A.advance(null, {}, {}); return opened('Mark done into ' + one.key); };
  try {
    if (!one) { fail('sheet empty: no closing mission with two to twelve rows'); return; }
    if (bell()) { A['sheet-close'](null, {}, {}); shut('the bell\'s "Done for now"'); }
    if (bell()) { A['bell-undo'](null, {}, {}); shut('the bell\'s undo of the move'); }
    if (bell()) { VCA.dropStanding({ external: true, replaced: true }); shut('another tab\'s reset or restore'); }
    profile.reset(); profile.placeAt({ chapter: 2 });
    A['me-export'](null, {}, {});
    if (opened('the backup')) { A['sheet-close'](null, {}, {}); shut('the backup sheet\'s Close'); }
    A['me-reset'](null, {}, {});
    if (opened('Reset everything')) { A['sheet-close'](null, {}, {}); shut('the reset sheet\'s "Keep my progress"'); }
    A['me-reset'](null, {}, {});
    if (opened('Reset everything')) { A['me-reset-confirm'](null, {}, {}); shut('the reset sheet\'s confirm'); }
  } finally {
    if (VCA.sheet.isOpen()) VCA.sheet.close();
    live = false; title.textContent = ''; body.innerHTML = '';
    VCA.toast = keep.toast; VCA.rerender = keep.rerender; VCA.go = keep.go; win.document.getElementById = keep.get;
    profile.reset();
  }
  if (closed < 6) fail('sheet empty: ground too small (' + closed + ' closes read)');
  notes.push('sheet empty: the real sheet over a stand-in element; ' + closed + ' closes (the bell\'s Done for now, its undo, another tab\'s replace, the backup, the reset\'s cancel and confirm) leave its title and body empty');
})();

// UX-101: a later chapter's "Story missions", peeked, shows what every other
// peeked list shows: the names, each row marked "Peeked", the peeked line
// with its count and "Hide again" on the same scope. Before the press and
// after "Hide again" (or the page's reset) no name of those missions is in
// the page, its title or any attribute: the page is the one from before.
caseOf(function chapterPeekRules() {
  const A = VCA._acts, vis = VCA.vis, esc = VCA.ui.esc;
  const rCh = routes.find((r) => r.pattern === '/chapter/:n');
  if (!rCh || !vis.peek || !vis.unpeek || !vis.isPeeked || !vis.reveal || !A['me-reset-confirm']) { fail('chapter peek: the chapter route, vis.peek or the reset is missing'); return; }
  const keep = { sheet: VCA.sheet, toast: VCA.toast, rerender: VCA.rerender, go: VCA.go };
  VCA.sheet = { open: () => {}, close: () => {}, isOpen: () => false, body: () => null };
  VCA.toast = () => {}; VCA.rerender = () => {}; VCA.go = () => {};
  const scope = 'chapter-missions:5';
  const page = () => { const r = rCh.handler({ n: '5' }, {}); return { html: String(r.html), title: String(r.title) }; };
  const section = (h) => (h.split('<section').find((x) => /<h2 class="shead-title">Story missions</.test(x)) || '');
  const button = (h, word) => { const m = h.match(new RegExp('data-act="peek" data-scope="([^"]+)">[^]*?<span>' + word + '</span>')); return m ? m[1] : null; };
  let rows = 0;
  try {
    profile.reset(); profile.placeAt({ chapter: 1 });
    if (vis.isPeeked(scope)) vis.unpeek(scope);
    const held = store.missions(5).filter((m) => !vis.entity(m).open && m.name && m.name.length > 3);
    if (!held.length) { fail('chapter peek: no mission of Chapter 5 is held at Chapter 1, so the case cannot bite'); return; }
    // The name as printed past the redactor: esc() alone would give the stand-in.
    const real = {}; held.forEach((m) => { real[m.key] = vis.reveal(() => esc(m.name)); });
    const named = (p) => held.filter((m) => p.html.indexOf(real[m.key]) >= 0 || p.title.indexOf(m.name) >= 0).map((m) => m.key);
    const p0 = page();
    if (named(p0).length) fail('chapter peek: before the press Chapter 5 names ' + named(p0).join(', '));
    const sc = button(section(p0.html), 'Peek for this visit');
    if (sc !== scope) { fail('chapter peek: the story missions offer a peek on ' + sc + ', not ' + scope); return; }
    vis.peek(sc);
    const p1 = page(), s1 = section(p1.html);
    const trs = s1.split('<tr>').slice(1).filter((x) => x.indexOf('<th scope="row"') >= 0);
    rows = trs.length;
    const unmarked = trs.filter((x) => x.indexOf('peeked-flag') < 0).length;
    if (rows !== held.length) fail('chapter peek: after the peek the table has ' + rows + ' rows, not the ' + held.length + ' held missions');
    if (unmarked) fail('chapter peek: after the peek ' + unmarked + ' of ' + rows + ' rows are not marked "Peeked"');
    const missing = held.filter((m) => s1.indexOf(real[m.key]) < 0).map((m) => m.key);
    if (missing.length) fail('chapter peek: after the peek ' + missing.length + ' rows still read veiled (' + missing.slice(0, 3).join(', ') + ')');
    const line = (s1.match(/<p class="peeked-text">[^]*?<span>(\d+) story missions? shown because you peeked\./) || [])[1];
    if (+line !== rows) fail('chapter peek: the peeked line counts ' + line + ' story missions over ' + rows + ' rows');
    const hide = button(s1, 'Hide again');
    if (hide !== scope) { fail('chapter peek: the peeked table has ' + (hide ? '"Hide again" on ' + hide : 'no "Hide again"') + ', not on ' + scope); return; }
    vis.unpeek(hide);
    const p2 = page();
    if (p2.html !== p0.html || p2.title !== p0.title) fail('chapter peek: after "Hide again" the page is not the one from before the press' + (named(p2).length ? ' (it names ' + named(p2).join(', ') + ')' : ''));
    vis.peek(scope);
    A['me-reset-confirm'](null, {}, {});
    profile.placeAt({ chapter: 1 });
    const p3 = page();
    if (p3.html !== p0.html || p3.title !== p0.title) fail('chapter peek: after the page\'s reset the page is not the one from before the press' + (named(p3).length ? ' (it names ' + named(p3).join(', ') + ')' : ''));
  } finally {
    VCA.sheet = keep.sheet; VCA.toast = keep.toast; VCA.rerender = keep.rerender; VCA.go = keep.go;
    if (vis.isPeeked(scope)) vis.unpeek(scope);
    profile.reset();
  }
  notes.push('chapter peek: Chapter 5 from Chapter 1, ' + rows + ' rows peeked open and marked, hidden again and reset to the page from before');
})();

// UX-112: a double press. After "Mark done" the page is drawn again and the
// next control stands under the pointer: the next mission's "Mark done", the
// bell's "Done for now", or the toast's Undo. A second pointer press at the
// same point within the time does nothing, whatever stands there: the place
// moved by one, nothing more is written, the bell stays open, the undo is not
// pressed. The same press 600 ms later, or 100 px away, or from the keyboard,
// is taken. A press after an act or an in-app link is held; after a link
// out of the site it is not.
// The harness has no pointer: the click handler itself is pressed through its
// seam (VCA._press.click, the event's point and the time passed in).
caseOf(function doublePressRules() {
  const A = VCA._acts, P = VCA._press;
  if (!P || !P.click || !P.reset || !A.advance || !A['sheet-close'] || !A['toast-undo']) { fail('double press: the click handler\'s seam (VCA._press) or an act it presses is missing'); return; }
  const K = 'vca-profile';
  const keep = { sheet: VCA.sheet, toast: VCA.toast, rerender: VCA.rerender, go: VCA.go, undo: A['toast-undo'] };
  let rec, open = false;
  const stand = () => {
    rec = { opened: 0, closed: 0, toasts: 0, undone: 0 }; open = false;
    VCA.sheet = { open: () => { open = true; rec.opened++; }, close: () => { if (open) { open = false; rec.closed++; } }, isOpen: () => open, body: () => null };
    VCA.toast = () => { rec.toasts++; };
    VCA.rerender = () => {}; VCA.go = () => {};
  };
  // The toast's own undo needs the toast element; a stand-in counts presses.
  A['toast-undo'] = () => { rec.undone++; };
  const button = (act) => ({ tagName: 'BUTTON', disabled: false, dataset: {},
    getAttribute: (a) => (a === 'data-act' ? act : null), hasAttribute: (a) => a === 'data-act',
    closest: function (sel) { return sel === '[data-act]' ? this : null; } });
  const link = (h) => ({ tagName: 'A', dataset: {}, getAttribute: (a) => (a === 'href' ? h : null), hasAttribute: () => false,
    closest: function (sel) { return sel === 'a[href]' ? this : null; } });
  const press = (el, t, x, y, keyboard) => {
    // A keyboard click carries no press (detail 0); its point is left at the
    // press point, so only that tells it apart.
    const ev = { target: el, detail: keyboard ? 0 : 1, clientX: x, clientY: y, button: 0,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    P.click(ev, t);
    return ev;
  };
  const order = (m) => store.storyOrder(m);
  const story = store.missions().filter((m) => order(m) !== null).sort((a, b) => order(a) - order(b));
  const read = { places: 0, held: 0, bell: 0, next: 0, undo: 0, taken: 0 };
  const place = (i) => { P.reset(); stand(); profile.reset(); profile.placeAt({ mission: story[i].key }); };
  try {
    for (let i = 0; i + 1 < story.length; i++) {
      const where = ' (from ' + story[i].key + ')';
      place(i);
      const o0 = profile.bookmarkOrder();
      press(button('advance'), 1000, 200, 300);
      const at = profile.bookmarkOrder();
      if (!(at > o0)) { fail('double press: the first "Mark done" did not move the place' + where); continue; }
      read.places++;
      const s1 = storage[K], o1 = open, t1 = rec.toasts, c1 = rec.closed;
      const kind = open ? 'sheet-close' : (i % 2 ? 'toast-undo' : 'advance');
      const ev = press(button(kind), 1150, 205, 296);
      const what = ' (second press on ' + kind + ' 150 ms later, 6 px away)' + where;
      if (profile.bookmarkOrder() !== at) fail('double press: the place moved on again' + what);
      if (storage[K] !== s1) fail('double press: the second press wrote to the profile' + what);
      if (open !== o1 || rec.closed !== c1) fail('double press: the second press closed the bell' + what);
      if (rec.undone) fail('double press: the second press pressed the toast\'s undo' + what);
      if (rec.toasts !== t1) fail('double press: the second press raised a toast' + what);
      if (!ev.defaultPrevented) fail('double press: the held press was passed on to the browser' + what);
      read.held++; read[kind === 'sheet-close' ? 'bell' : kind === 'advance' ? 'next' : 'undo']++;
      if (i % 4 || !profile.nextCutoff || !story.some((m) => order(m) > at)) continue;
      // Taken: later, elsewhere, from the keyboard.
      [[600, 0, false, '600 ms later'], [100, 100, false, '100 px away, 100 ms later'], [100, 0, true, 'from the keyboard, 100 ms later']].forEach(([dt, dx, kb, how]) => {
        place(i);
        press(button('advance'), 1000, 200, 300);
        const a1 = profile.bookmarkOrder();
        press(button('advance'), 1000 + dt, 200 + dx, 300, kb);
        if (!(profile.bookmarkOrder() > a1)) fail('double press: a second "Mark done" ' + how + ' was not taken' + where);
        else read.taken++;
      });
    }
    // A link after an act is held; a press after an in-app link is held; a
    // press after a link out of the site is taken.
    place(0);
    press(button('advance'), 1000, 200, 300);
    if (!press(link('#/browse'), 1100, 200, 300).defaultPrevented) fail('double press: a link pressed 100 ms after "Mark done", at the same point, was followed');
    P.reset();
    press(link('#/browse'), 2000, 200, 300);
    const atLink = profile.bookmarkOrder();
    press(button('advance'), 2100, 200, 300);
    if (profile.bookmarkOrder() !== atLink) fail('double press: "Mark done" pressed 100 ms after an in-app link, at the same point, was taken');
    P.reset();
    press(link('https://example.org/'), 3000, 200, 300);
    if (press(link('#/track'), 3100, 200, 300).defaultPrevented) fail('double press: a press 100 ms after a link out of the site was held');
  } finally {
    A['toast-undo'] = keep.undo;
    VCA.sheet = keep.sheet; VCA.toast = keep.toast; VCA.rerender = keep.rerender; VCA.go = keep.go;
    P.reset(); profile.reset();
  }
  if (read.places < 20 || !read.bell || !read.next || !read.undo) fail('double press: ground too small (' + JSON.stringify(read) + ')');
  notes.push('double press: ' + read.held + ' places held the second press (' + read.next + ' on the next Mark done, ' + read.undo + ' on the undo, ' + read.bell + ' on the bell\'s Done for now); ' + read.taken + ' later, farther or keyboard presses taken');
})();

// UX-112, set-up: a new reader's double press. Each step is drawn at once
// after a choice, with the next step's choices under the pointer ("I am
// playing", then "Chapter 3"). For every choice of every step (its acts, its
// in-app links, its form's submit button), a press, then a second press at
// once at the same point on each thing the next drawn step offers: the second
// is held, and the profile is what the one press gave, with no further page.
// The pages are the real route's; the presses go through the click handler's
// seam (VCA._press.click), with the elements built from the drawn markup.
caseOf(function setupDoublePressRules() {
  const A = VCA._acts, P = VCA._press, K = 'vca-profile';
  const rStart = routes.find((r) => r.pattern === '/start');
  if (!P || !P.click || !rStart || !A['setup-stage'] || !A['setup-chapter'] || !A['pick-mission']) { fail('set-up double press: the seam, the /start route or a set-up act is missing'); return; }
  const keep = { sheet: VCA.sheet, toast: VCA.toast, rerender: VCA.rerender, go: VCA.go };
  let gone = [];
  VCA.sheet = { open: () => {}, close: () => {}, isOpen: () => false, body: () => null };
  VCA.toast = () => {}; VCA.rerender = () => {}; VCA.go = (h) => { gone.push(h); };
  const unesc = (v) => v.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const attrs = (src) => { const o = {}; src.replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => { o[k] = unesc(v); return ''; }); return o; };
  const camel = (k) => k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  // What a step offers to a press: acts, in-app links, a form's submit button.
  const pressables = (html) => {
    const out = [];
    const forms = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)].map((m) => ({ at: m.index, end: m.index + m[0].length, a: attrs(m[1]), inner: m[2] }));
    for (const m of html.matchAll(/<(a|button|input)\b([^>]*)>/g)) {
      const tag = m[1].toUpperCase(), a = attrs(m[2]);
      const form = forms.find((f) => m.index > f.at && m.index < f.end && f.a['data-submit']);
      const kind = a['data-act'] ? 'act' : tag === 'A' && a.href && a.href.charAt(0) === '#' ? 'link'
        : form && tag !== 'A' && (a.type || 'submit') === 'submit' ? 'submit' : null;
      if (!kind || 'disabled' in a) continue;
      const ds = {}; Object.keys(a).filter((k) => k.indexOf('data-') === 0).forEach((k) => { ds[camel(k)] = a[k]; });
      out.push({ tag, a, kind, ds, form, label: (a['data-act'] || a.href || 'submit') + (a['data-value'] !== undefined ? '=' + a['data-value'] : '') + (a['data-field'] ? ':' + a['data-field'] : '') });
    }
    return out;
  };
  const elementOf = (x) => {
    const formEl = x.form ? { tagName: 'FORM', getAttribute: (k) => (k in x.form.a ? x.form.a[k] : null), dataset: {} } : null;
    const el = { tagName: x.tag, type: x.a.type || (x.tag === 'BUTTON' ? 'submit' : ''), disabled: false, dataset: Object.assign({}, x.ds),
      getAttribute: (k) => (k in x.a ? x.a[k] : null), hasAttribute: (k) => k in x.a };
    el.closest = (sel) => {
      if (sel === '[data-act]') return x.kind === 'act' ? el : null;
      if (sel === 'a[href]') return x.tag === 'A' && x.a.href ? el : null;
      if (sel === 'button, input') return x.tag !== 'A' ? el : null;
      if (sel === 'form[data-submit]') return formEl;
      return null;
    };
    if (formEl) formEl.querySelector = (sel) => {
      if (sel !== 'select') return null;
      const opt = (x.form.inner.match(/<option\b[^>]*value="([^"]+)"/) || [])[1];
      return opt ? { value: unesc(opt) } : null;
    };
    return { el, formEl };
  };
  const press = (x, t, keyboard) => {
    const { el, formEl } = elementOf(x);
    const ev = { target: el, detail: keyboard ? 0 : 1, clientX: 160, clientY: 300, button: 0,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    P.click(ev, t);
    // The browser sends the form when its submit button's click is not held.
    if (x.kind === 'submit' && !ev.defaultPrevented) A[x.form.a['data-submit']](formEl, ev, {});
    return ev;
  };
  const query = (h) => { const q = {}; const m = String(h).match(/^#?\/start(?:\?(.*))?$/); if (!m) return null; (m[1] || '').split('&').filter(Boolean).forEach((kv) => { const [k, v] = kv.split('='); q[decodeURIComponent(k)] = decodeURIComponent(v || ''); }); return q; };
  const page = (q) => String(rStart.handler({}, q).html);
  // Where each step starts, as a new reader comes to it.
  const starts = [
    { q: {}, set: () => {} },
    { q: { step: '2' }, set: () => {} },
    { q: { step: '3', ch: '1' }, set: () => profile.placeAt({ chapter: 1 }) },
    { q: { step: '3', ch: '3' }, set: () => profile.placeAt({ chapter: 3 }) },
    { q: { step: '4' }, set: () => profile.placeAt({ chapter: 1 }) },
    { q: { step: '5' }, set: () => profile.placeAt({ chapter: 1 }) }
  ];
  const read = { firsts: 0, held: 0 };
  let playing = null;
  try {
    starts.forEach((st) => {
      const where = ' (step ' + (st.q.step || '1') + (st.q.ch ? ', Chapter ' + st.q.ch : '') + ')';
      const firsts = pressables(page(st.q));
      if (!firsts.length) fail('set-up double press: nothing to press' + where);
      firsts.forEach((c, ci) => {
        const begin = () => { P.reset(); gone = []; profile.reset(); st.set(); };
        begin();
        const s0 = storage[K];
        press(c, 1000);
        const s1 = storage[K], g1 = gone.slice();
        const to = g1.length ? query(g1[g1.length - 1]) : c.kind === 'link' ? query(c.a.href) : st.q;
        const nexts = to ? pressables(page(to)) : firsts;
        read.firsts++;
        if (st.q.step === undefined && c.ds.value === 'playing') playing = { s0, s1, to, n: nexts.length };
        nexts.forEach((d, di) => {
          begin();
          press(c, 1000);
          const s1b = storage[K], g = gone.length;
          const ev = press(d, 1150);
          const what = ' (' + c.label + ', then ' + d.label + ' 150 ms later at the same point)' + where;
          if (!ev.defaultPrevented) fail('set-up double press: the second press was passed on' + what);
          if (storage[K] !== s1b) fail('set-up double press: the second press changed the profile' + what);
          if (gone.length !== g) fail('set-up double press: the second press went to ' + gone[gone.length - 1] + what);
          read.held++;
        });
      });
    });
    // "I am playing": step 2, nothing set.
    if (!playing) fail('set-up double press: no "I am playing" on step 1');
    else {
      const blank = playing.s0;
      if (!playing.to || playing.to.step !== '2') fail('set-up double press: "I am playing" did not go to step 2');
      if (playing.s1 !== blank) { const x = JSON.parse(blank), y = JSON.parse(playing.s1); fail('set-up double press: "I am playing" alone set ' + Object.keys(y).filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k])).map((k) => k + '=' + JSON.stringify(y[k]) + ' (was ' + JSON.stringify(x[k]) + ')').join(', ')); }
      if (playing.n < 6) fail('set-up double press: step 2 offers ' + playing.n + ' things to press, so the case cannot bite');
    }
    // Taken: the same second press from the keyboard, or 600 ms later.
    const p1 = pressables(page({})).find((c) => c.ds.value === 'playing');
    const ch3 = pressables(page({ step: '2' })).find((c) => c.a['data-act'] === 'setup-chapter' && c.ds.value === '3' && !c.ds.unsure);
    [[600, false, '600 ms later'], [150, true, 'from the keyboard']].forEach(([dt, kb, how]) => {
      P.reset(); gone = []; profile.reset();
      press(p1, 1000); press(ch3, 1000 + dt, kb);
      if (profile.get().chapter !== 3) fail('set-up double press: "Chapter 3" ' + how + ' after "I am playing" was not taken');
    });
  } finally {
    VCA.sheet = keep.sheet; VCA.toast = keep.toast; VCA.rerender = keep.rerender; VCA.go = keep.go;
    P.reset(); profile.reset();
  }
  if (read.held < 50) fail('set-up double press: ground too small (' + JSON.stringify(read) + ')');
  notes.push('set-up double press: ' + read.firsts + ' first presses over steps 1 to 5, ' + read.held + ' second presses on what the next step draws, all held; Chapter 3 after I am playing taken 600 ms later and from the keyboard');
})();

// UX-113: storage refused. The first refused write in a visit raises the
// notice, once, and it stands; with storage working, no notice. Setup's last
// step, a tick and Mark done are each pressed from a fresh visit, then all
// three in one visit.
caseOf(function unsavedRules() {
  const A = VCA._acts, U = VCA.unsaved;
  if (!U || !U.reset || !A.advance || !A['pick-mission'] || !VCA.track || !VCA.track.set || !VCA.views.trackedItems) { fail('unsaved: VCA.unsaved, an act or the tracker is missing'); return; }
  const keep = { sheet: VCA.sheet, toast: VCA.toast, rerender: VCA.rerender, go: VCA.go, setItem: win.localStorage.setItem };
  VCA.sheet = { open: () => {}, close: () => {}, isOpen: () => false, body: () => null };
  VCA.toast = () => {}; VCA.rerender = () => {}; VCA.go = () => {};
  const refuse = (on) => { win.localStorage.setItem = on ? () => { throw new Error('QuotaExceededError'); } : keep.setItem; };
  const order = (m) => store.storyOrder(m);
  const m1 = store.missions(1).filter((m) => order(m) !== null).sort((a, b) => order(a) - order(b))[1];
  const item = VCA.views.trackedItems().find((it) => !it.cutoff) || VCA.views.trackedItems()[0];
  const presses = {
    'setup\'s last step': () => A['pick-mission']({ querySelector: () => ({ value: String(order(m1)) }), getAttribute: (a) => (a === 'data-chapter' ? '1' : a === 'data-done' ? '#/' : null) }, {}, {}),
    'a tick': () => VCA.track.set(item.key, VCA.track.state(item.key) === 'done' ? 'open' : 'done'),
    'Mark done': () => A.advance(null, {}, {})
  };
  let read = 0;
  try {
    if (!m1 || !item) { fail('unsaved: no Chapter 1 mission or tracked item to press'); return; }
    [true, false].forEach((refused) => {
      Object.keys(presses).forEach((name) => {
        refuse(false); profile.reset(); profile.placeAt({ chapter: 1 }); U.reset();
        refuse(refused);
        presses[name]();
        const n = U.raised(), st = U.standing();
        if (refused && (n !== 1 || !st)) fail('unsaved: with storage refused, ' + name + ' raised the notice ' + n + ' time(s)' + (st ? '' : ', and it is not standing'));
        if (!refused && (n || st)) fail('unsaved: with storage working, ' + name + ' raised the notice');
        read++;
      });
    });
    refuse(false); profile.reset(); profile.placeAt({ chapter: 1 }); U.reset();
    refuse(true);
    Object.keys(presses).forEach((name) => presses[name]());
    presses['a tick']();
    if (U.raised() !== 1) fail('unsaved: four refused writes in one visit raised the notice ' + U.raised() + ' times');
    A['unsaved-dismiss'](null, {}, {});
    presses['a tick']();
    if (U.standing() || U.raised() !== 1) fail('unsaved: a refused write after "Dismiss" raised the notice again');
  } finally {
    refuse(false);
    VCA.sheet = keep.sheet; VCA.toast = keep.toast; VCA.rerender = keep.rerender; VCA.go = keep.go;
    profile.reset(); U.reset();
  }
  notes.push('unsaved: ' + read + ' presses from a fresh visit (setup\'s last step, a tick, Mark done; refused and working); one visit of four refused writes says it once');
})();

// UX-102: another tab's reset or restore replaces the profile this tab shows:
// this tab's peeks, its move's snapshot and its lines about the last move and
// the last restore go with the profile they were made under. A tick, a star,
// a move or a limit in the other tab keeps the profile and so keeps the peeks.
// The other tab is a real one: a second context that loads the scripts up to
// js/profile.js over the same storage, whose writes reach this tab as the
// browser would deliver them (the value already stored, then the event).
caseOf(function otherTabRules() {
  const A = VCA._acts, vis = VCA.vis, K = 'vca-profile';
  const rEnt = routes.find((r) => r.pattern === '/e/:type/:slug'), rCh = routes.find((r) => r.pattern === '/chapter/:n');
  const rMe = routes.find((r) => r.pattern === '/me'), rToday = routes.find((r) => r.pattern === '/today');
  if (!A.advance || !A['me-import'] || !rEnt || !rCh || !rMe || !rToday || !vis.peek || !(WIN_ON.storage || []).length) { fail('other tab: an act, a route, vis.peek or the storage listener is missing'); return; }
  // Tab B.
  const bw = {}, bOn = {};
  WIN_BASE.forEach((k) => { bw[k] = win[k]; });
  bw.addEventListener = (t, fn) => { (bOn[t] = bOn[t] || []).push(fn); };
  bw.window = bw; bw.self = bw; bw.globalThis = bw;
  const bc = vm.createContext(bw), order0 = scriptOrder();
  for (const rel of order0.slice(0, order0.findIndex((r) => /(^|\/)profile\.js$/.test(r)) + 1)) vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), bc, { filename: 'tab B: ' + rel });
  const B = bw.VCA;
  const event = (oldValue) => ({ key: K, oldValue, newValue: storage[K] === undefined ? null : storage[K], storageArea: win.localStorage, url: 'http://localhost/' });
  const notices = [];
  profile.onChange((st, what) => notices.push(what || {}));
  // B first follows whatever this tab wrote; then it acts; its write reaches this tab.
  let sent = 0;
  const inB = (fn) => {
    (bOn.storage || []).forEach((h) => h(event(null)));
    const old = storage[K] === undefined ? null : storage[K];
    fn(B);
    if ((storage[K] === undefined ? null : storage[K]) === old) { fail('other tab: tab B\'s step wrote nothing, so the case cannot bite'); return null; }
    notices.length = 0; sent++;
    WIN_ON.storage.forEach((h) => h(event(old)));
    return notices[notices.length - 1] || null;
  };
  const order = (m) => store.storyOrder(m);
  const story = store.missions().filter((m) => order(m) !== null).sort((a, b) => order(a) - order(b));
  const last = story[story.length - 1];
  const ent = () => String(rEnt.handler({ type: 'mission', slug: last.slug }, {}).html);
  const chap = () => String(rCh.handler({ n: '5' }, {}).html);
  const page = (r) => String(r.handler({}, {}).html);
  const scopesOf = (html) => { const out = [], re = /data-act="peek" data-scope="([^"]+)"/g; let m; while ((m = re.exec(html))) if (out.indexOf(m[1]) < 0) out.push(m[1]); return out; };
  const keep = { sheet: VCA.sheet, toast: VCA.toast, rerender: VCA.rerender, go: VCA.go, get: win.document.getElementById };
  let pasted = '';
  VCA.sheet = { open: () => {}, close: () => {}, isOpen: () => false, body: () => null };
  VCA.toast = () => {}; VCA.rerender = () => {}; VCA.go = () => {};
  win.document.getElementById = (id) => (id === 'me-import-text' ? { value: pasted } : null);
  const keys = VCA.views.trackedItems().map((it) => it.key);
  const claim = store.claims ? store.claims()[0] : null;
  let peeks = 0, read = 0, undos = 0, kept = 0, stood = 0;
  const peekAll = () => {
    const scopes = scopesOf(ent()).concat(scopesOf(chap()));
    scopes.forEach((sc) => { if (!vis.isPeeked(sc)) { vis.peek(sc); peeks++; } });
    return scopes;
  };
  try {
    // What a reader who pressed nothing is shown: nothing set, and the backup restored.
    profile.reset();
    const fresh = { ent: ent(), chap: chap() };
    profile.placeAt({ chapter: 2 });
    pasted = profile.exportText();
    const restored = { ent: ent(), chap: chap() };
    if (fresh.ent.indexOf(last.name) >= 0 || restored.ent.indexOf(last.name) >= 0) { fail('other tab: the last story mission is named to a reader who has not reached it, so the case cannot bite'); return; }
    const REPLACE = [
      ['resets', (b) => b.profile.reset(), fresh, 1],
      ['restores a backup made elsewhere', (b) => { const r = b.profile.importText(pasted); if (!r.ok) fail('other tab: tab B could not restore the backup'); }, restored, 2]
    ];
    // (i) and (ii): peeks here at Chapter 1; the other tab replaces the profile.
    REPLACE.forEach(([how, step, want, ch]) => {
      profile.reset(); profile.placeAt({ chapter: 1 });
      const scopes = peekAll();
      if (scopes.length < 2 || ent().indexOf(last.name) < 0) { fail('other tab: the peeks do not open the held entry (' + scopes.length + ' scope(s)), so the case cannot bite'); return; }
      const n = inB(step);
      if (!n) return;
      if (profile.get().chapter !== ch || profile.isSet() !== (ch === 2)) fail('other tab: after the other tab ' + how + ' this tab does not follow it');
      if (!n.replaced) fail('other tab: after the other tab ' + how + ' the notice does not say the profile was replaced');
      scopes.forEach((sc) => { if (vis.isPeeked(sc)) fail('other tab: after the other tab ' + how + ' the peek of ' + sc + ' is still open here'); });
      if (ent() !== want.ent) fail('other tab: after the other tab ' + how + ' the peeked entry\'s page does not render as for a reader who pressed nothing' + (ent().indexOf(last.name) >= 0 ? ' (it names the mission)' : ''));
      if (chap() !== want.chap) fail('other tab: after the other tab ' + how + ' the later chapter\'s page does not render as for a reader who pressed nothing');
      read += 2;
    });
    // (iii): a restore and then a move here; the other tab replaces the profile.
    REPLACE.forEach(([how, step]) => {
      profile.reset(); profile.placeAt({ chapter: 1 });
      A['me-import'](null, {}, {});
      profile.placeAt({ chapter: 3 });
      A.advance(null, {}, {});
      const offers = () => /data-act="undo-move"/.test(page(rMe)) || /data-act="undo-move"/.test(page(rToday));
      if (!profile.canUndo() || !offers() || page(rMe).indexOf('Restored:') < 0) { fail('other tab: the move here offers no undo, or You has no restore line, so the case cannot bite'); return; }
      if (!inB(step)) return;
      if (profile.canUndo()) fail('other tab: after the other tab ' + how + ' this tab can still undo its move');
      if (offers()) fail('other tab: after the other tab ' + how + ' a page here still offers the undo of the move');
      if (page(rMe).indexOf('Restored:') >= 0) fail('other tab: after the other tab ' + how + ' You still says what this tab restored');
      undos++;
    });
    // (iv): peeks here; the other tab only ticks, stars, moves or changes a limit.
    profile.reset(); profile.placeAt({ chapter: 1 });
    const scopes = peekAll();
    const SAME = [
      ['ticks', (b) => b.track.set(keys[0], 'done'), () => VCA.track.stored(keys[0]) === 'done'],
      ['stars a note', (b) => { if (claim) b.track.star(claim.key, true); else b.track.set(keys[1], 'missed'); }, () => (claim ? VCA.track.isStarred(claim.key) : VCA.track.stored(keys[1]) === 'missed')],
      ['moves', (b) => b.profile.placeAt({ chapter: 2 }), () => profile.get().chapter === 2],
      ['lowers the limit', (b) => b.profile.set({ ceiling: 0 }), () => profile.get().ceiling === 0],
      ['changes how far ahead', (b) => b.profile.set({ horizon: 'chapter' }), () => profile.get().horizon === 'chapter']
    ];
    SAME.forEach(([how, step, followed]) => {
      const n = inB(step);
      if (!n) return;
      if (!followed()) fail('other tab: after the other tab ' + how + ' this tab does not follow it');
      if (n.replaced) fail('other tab: the notice says the profile was replaced when the other tab only ' + how);
      scopes.forEach((sc) => { if (!vis.isPeeked(sc)) fail('other tab: the other tab ' + how + ' and the peek of ' + sc + ' here closed'); });
      kept++;
    });
    // (v) UX-105: a closing bell open here, or a toast standing here. The
    // other tab's reset or restore closes the sheet and clears the toast
    // before the redraw, and the bell is forgotten; its tick leaves both.
    // The app's shell is not booted here: the step registers what boot
    // registers (app.js's dropStanding on every notice) over a sheet and a
    // toast that keep their state; the real shell is pressed in a browser.
    if (!VCA.dropStanding || !VCA.views.bellHeld || !A['bell-undo'] || !A['sheet-redraw'] || !VCA.views.trackedItems) fail('other tab: app.js\'s dropStanding, the bell or its acts are missing');
    else {
      const byCut = {};
      VCA.views.trackedItems().forEach((it) => { if (it.cutoff) (byCut[it.cutoff] = byCut[it.cutoff] || []).push(it); });
      const before = (m) => story.filter((x) => order(x) < order(m)).pop();
      const one = story.find((m) => byCut[m.key] && byCut[m.key].length >= 2 && byCut[m.key].length <= 12 && before(m));
      const quiet = story.find((m, i) => i > 0 && !byCut[m.key]);
      const sh = { open: false, closed: 0, html: '', onClose: null }, ts = { standing: false, cleared: 0 };
      const body = { innerHTML: '', contains: () => true, querySelector: () => null, querySelectorAll: () => [] };
      VCA.sheet = {
        open: (o) => { sh.open = true; sh.html = o.html; body.innerHTML = o.html; sh.onClose = o.onClose; },
        close: () => { if (!sh.open) return; sh.open = false; sh.closed++; const f = sh.onClose; sh.onClose = null; if (f) f(); },
        isOpen: () => sh.open, body: () => (sh.open ? body : null)
      };
      VCA.toast = (msg, o) => { if (!sh.open) ts.standing = true; };
      VCA.toast.clear = () => { ts.standing = false; ts.cleared++; };
      let live = true;
      profile.onChange((st, what) => { if (live) VCA.dropStanding(what); });
      const rows = (h) => (h.match(/<li class="check"/g) || []).length;
      const n1 = one ? byCut[one.key].length : 0;
      // A reader who pressed nothing, under each profile the other tab leaves.
      profile.reset();
      const nothing = { [1]: page(rToday) };
      profile.placeAt({ chapter: 2 });
      nothing[2] = page(rToday);
      const raise = (what) => {
        profile.reset();
        sh.open = false; sh.onClose = null; ts.standing = false;
        if (what === 'bell') {
          profile.placeAt({ mission: before(one).key });
          A.advance(null, {}, {});
          return sh.open && VCA.views.bellHeld() && rows(sh.html) === n1;
        }
        profile.placeAt({ mission: before(quiet).key });
        A.advance(null, {}, {});
        return ts.standing && !sh.open;
      };
      try {
        if (!one || !quiet) fail('other tab: no closing mission with two to twelve rows, or no quiet one, to stand a bell and a toast on');
        else {
          REPLACE.forEach(([how, step, want, ch]) => {
            ['bell', 'toast'].forEach((what) => {
              if (!raise(what)) { fail('other tab: the ' + what + ' did not stand here, so the case cannot bite'); return; }
              const n = inB(step);
              if (!n) return;
              if (sh.open) fail('other tab: after the other tab ' + how + ' the ' + what + '\'s sheet is still open here');
              if (VCA.views.bellHeld()) fail('other tab: after the other tab ' + how + ' this tab still holds the closing bell');
              if (ts.standing) fail('other tab: after the other tab ' + how + ' the move\'s toast still stands here');
              const was = storage[K];
              A['bell-undo']();
              if (storage[K] !== was) fail('other tab: after the other tab ' + how + ' the bell\'s undo still wrote into the new profile');
              if (page(rToday) !== nothing[ch]) fail('other tab: after the other tab ' + how + ' with a ' + what + ' open here, Today does not render as for a reader who pressed nothing');
              stood++;
            });
          });
          [['bell', (b) => b.track.set(keys[0], 'done')], ['toast', (b) => b.track.set(keys[0], 'missed')]].forEach(([what, step]) => {
            if (!raise(what)) { fail('other tab: the ' + what + ' did not stand here, so the case cannot bite'); return; }
            const closed = sh.closed, cleared = ts.cleared;
            const n = inB(step);
            if (!n) return;
            if (what === 'bell') {
              if (!sh.open || sh.closed !== closed) fail('other tab: the other tab only ticked and the closing bell here closed');
              if (!VCA.views.bellHeld()) fail('other tab: the other tab only ticked and this tab forgot its closing bell');
              body.innerHTML = '';
              A['sheet-redraw'](body, {}, {});
              if (rows(body.innerHTML) !== n1) fail('other tab: the other tab only ticked and the bell here redraws ' + rows(body.innerHTML) + ' rows, not ' + n1);
            } else if (!ts.standing || ts.cleared !== cleared) fail('other tab: the other tab only ticked and the toast here was cleared');
            stood++;
          });
          // A row held in place here after a tick: the other tab's reset
          // drops the hold, and the list is drawn in a fresh visit's order;
          // a tick from the other tab leaves the hold.
          const u = VCA.ui, rList = routes.find((r) => r.pattern === '/track/:list');
          profile.reset();
          const cl = rList && u.pin && u.placeState && store.checklists().find((c) => (String(rList.handler({ list: c.key }, {}).html).match(/<li class="check" data-state="open"/g) || []).length >= 3);
          if (!cl) fail('other tab: no open checklist of three rows to hold a row on');
          else {
            const list = () => String(rList.handler({ list: cl.key }, {}).html);
            const drawn = String(rList.handler({ list: cl.key }, {}).html);
            const row = cl.items.find((it) => VCA.track.forPlatform(it) && drawn.indexOf(u.itemToken ? u.itemToken(it.key) : it.key) >= 0) || cl.items.find((it) => VCA.track.forPlatform(it));
            const key = row.key; // the key the checklist page places a row by (ui.placeState(it.key))
            const hold = () => { u.clearPins(); VCA.track.set(key, 'done'); u.clearPins(); u.pin(key, 'done'); VCA.track.set(key, 'open'); };
            u.clearPins();
            const fresh0 = list();
            hold();
            if (list() === fresh0) fail('other tab: a row unticked and held in place draws the list as a fresh visit does, so the case cannot bite');
            else if (inB((b) => b.profile.reset())) {
              if (u.placeState(key) !== VCA.track.state(key)) fail('other tab: after the other tab resets, a row here is still held as ' + u.placeState(key));
              if (list() !== fresh0) fail('other tab: after the other tab resets, the checklist here is not drawn in the order a fresh visit gets');
              stood++;
            }
            hold();
            if (inB((b) => b.track.set(keys[1], 'missed'))) {
              if (u.placeState(key) !== 'done') fail('other tab: the other tab only ticked and the row held here let go');
              stood++;
            }
            u.clearPins();
          }
          if (sh.open) VCA.sheet.close();
        }
      } finally { live = false; }
    }
  } finally {
    VCA.sheet = keep.sheet; VCA.toast = keep.toast; VCA.rerender = keep.rerender; VCA.go = keep.go; win.document.getElementById = keep.get;
    profile.reset();
  }
  if (!peeks || read < 4 || undos < 2 || kept < 5 || stood < 6) fail('other tab: ground too small (' + peeks + ' peeks, ' + read + ' pages compared, ' + undos + ' undo(s), ' + kept + ' kept, ' + stood + ' bell or toast)');
  notes.push('other tab: ' + sent + ' write(s) from a second tab over the same storage; after its reset and its restore no peek is open here, ' + read + ' page(s) render as for a reader who pressed nothing and the move here cannot be undone (' + undos + '); after its tick, star, move and two limits (' + kept + ') every peek here stays open; a bell or toast here: ' + stood + ' step(s), gone after its reset and restore, standing after its tick');
})();

// UX-095: "missed" and "not sure" are answers about a thing that has
// closed. For every tracked thing with a closing mission: placed before that
// mission, a stored "missed" reads open, counts as open on its list and its
// row says why with only "Done" to press; placed at it, "missed" again.
caseOf(function reopenRules() {
  const T = VCA.track, u = VCA.ui, order = (m) => store.storyOrder(m);
  if (!T.stored || !u.checkItem) { fail('reopened: track.stored or ui.checkItem is missing'); return; }
  const story = store.missions().filter((m) => order(m) !== null).sort((a, b) => order(a) - order(b));
  const items = [];
  store.checklists().forEach((cl) => cl.items.forEach((it) => { if (it.cutoff && T.forPlatform(it)) items.push({ it, cl }); }));
  VCA.views.trackedItems().forEach((it) => { if (it.cutoff && !store.checklistItem(it.key)) items.push({ it, cl: null }); });
  let read = 0, rows = 0, kept = 0;
  const byCut = {};
  items.forEach((x) => { (byCut[x.it.cutoff] = byCut[x.it.cutoff] || []).push(x); });
  Object.keys(byCut).forEach((ck) => {
    const cut = store.entity(ck), o = cut ? order(cut) : null;
    if (o === null) return;
    const prev = story.filter((m) => order(m) < o).pop();
    profile.reset();
    if (prev) profile.placeAt({ mission: prev.key }); else profile.placeAt({ stage: 'before' });
    byCut[ck].forEach(({ it, cl }) => {
      const open0 = cl ? T.progress(cl).open : null;
      T.set(it.key, 'missed');
      read++;
      if (T.state(it.key) !== 'open') fail('reopened: ' + it.key + ' marked missed reads ' + T.state(it.key) + ' with ' + ck + ' still ahead');
      if (T.stored(it.key) !== 'missed') fail('reopened: ' + it.key + ' lost its stored answer');
      if (cl && T.progress(cl).open !== open0) fail('reopened: ' + cl.key + ' counts ' + T.progress(cl).open + ' open with ' + it.key + ' marked missed ahead of its close, not ' + open0);
      if (rows < 40) {
        const h = u.checkItem(it, { checklist: cl || undefined });
        if (h.indexOf('data-veiled="true"') < 0) {
          rows++;
          if (!/open again here/.test(h)) fail('reopened: the row for ' + it.key + ' does not say it is open again');
          if (/data-state="missed"[^>]*aria-pressed|class="tri"/.test(h)) fail('reopened: the row for ' + it.key + ' offers "Missed" or "Not sure" ahead of its close');
        }
      }
      T.set(it.key, null);
    });
    // Placed at the closing mission: the stored answer is back.
    const x = byCut[ck][0];
    T.set(x.it.key, 'unsure');
    profile.placeAt({ mission: ck });
    if (T.state(x.it.key) !== 'unsure') fail('reopened: ' + x.it.key + ' marked not sure reads ' + T.state(x.it.key) + ' once ' + ck + ' is passed');
    else kept++;
    T.set(x.it.key, null);
  });
  profile.reset();
  if (!read || !rows || !kept) fail('reopened: ground too small (' + read + ' things, ' + rows + ' rows, ' + kept + ' passed again)');
  notes.push('reopened: ' + read + ' tracked thing(s) marked missed ahead of their close read open and counted open; ' + rows + ' row(s) read; ' + kept + ' closing mission(s) passed again brought the answer back');
})();

caseOf(function stuckPaged() {
  const r = routes.find((x) => x.pattern === '/stuck');
  if (!r) { fail('stuck paging: /stuck missing'); return; }
  let lists = 0, here = 0, biggest = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const html = String((r.handler({}, {}) || {}).html || '');
    html.split('<div class="claims">').slice(1).forEach((chunk) => {
      const body = chunk.split('<details class="leads">')[0];
      const n = (body.match(/<article class="claim/g) || []).length;
      biggest = Math.max(biggest, n);
      if (n > 5 && !/class="more"/.test(chunk.split('<div class="claims">')[0])) fail('stuck paging: a list prints ' + n + ' notes with no "more" link [' + st.name + ']');
      lists++;
    });
    const p = profile.get();
    if (profile.isSet() && p.stage === 'playing') {
      const ks = [p.bookmark, profile.nextMission() && profile.nextMission().key].filter(Boolean);
      const open = store.claims().filter((c) => c.entities.some((k) => ks.indexOf(k) >= 0) && vis.claim(c).open &&
        (c.kind === 'bug' || c.tags.some((t) => /^symptom-/.test(t) || ['bug', 'bugs', 'softlock', 'progress-blocker', 'crash', 'character-lock', 'workaround'].indexOf(t) >= 0)) && c.status !== 'debunked');
      const at = html.indexOf('id="stuck-here"'), nav = html.indexOf('aria-label="Symptoms"');
      if (open.length && at < 0) fail('stuck paging: ' + open.length + ' open problem(s) for the reader\'s missions but no "Where you are" [' + st.name + ']');
      if (at >= 0 && nav >= 0 && at > nav) fail('stuck paging: "Where you are" is not first [' + st.name + ']');
      if (at >= 0) here++;
    }
  }
  notes.push('stuck paging: ' + lists + ' note list(s) read, largest prints ' + biggest + '; "Where you are" at ' + here + ' position(s)');
})();

/* ---------- UX-010: To do runs in closing order ----------
 * On every checklist the reader may open, at every position: within each
 * group the To do rows close in non-decreasing story order, rows that never
 * close (or are probably not missable) after them; the list says so. */
caseOf(function todoClosingOrder() {
  const r = routes.find((x) => x.pattern === '/track/:list');
  if (!r || !VCA.ui.itemFromToken) { fail('closing order: /track/:list or ui.itemFromToken missing'); return; }
  // A row had only during its mission (UX-039) closes at it, after the rows that close when it starts.
  const at = (it) => { const m = it.cutoff && it.isMissable !== false ? store.entity(it.cutoff) : null; const o = m ? store.storyOrder(m) : null; return o === null || o === undefined ? Infinity : o + (it.window === 'during' || it.window === 'risk' ? 0.5 : 0); };
  let lists = 0, rows = 0, finds = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    store.checklists().forEach((cl) => {
      if (!VCA.ui.visGuide(cl, {}).open) return;
      const html = String((r.handler({ list: cl.key }, {}) || {}).html || '');
      const todoPart = html;
      const byKey = new Map(cl.items.map((it) => [(it.key.indexOf('/') >= 0 ? it.key : cl.key + '/' + it.key), it]));
      const seenG = new Map();
      let closers = 0;
      const read = new Set();   // a row past its point carries a second Done button (Done / Missed / Not sure)
      for (const m of todoPart.matchAll(/data-item="([^"]+)" data-state="done"/g)) {
        if (read.has(m[1])) continue;
        read.add(m[1]);
        const key = VCA.ui.itemFromToken(m[1]);
        const it = byKey.get(key) || cl.items.find((x) => x.key === key);
        if (!it) continue;
        const stNow = VCA.ui.placeState ? VCA.ui.placeState(key) : VCA.track.state(key);
        if (stNow === 'done' || stNow === 'missed') continue;   // the Missed and Done sections keep their own order
        const o = at(it), g = it.group || '';
        if (isFinite(o)) closers++;
        if (seenG.has(g) && o < seenG.get(g)) { fail('closing order: ' + cl.key + ' row ' + it.key + ' (closes at ' + o + ') after a later one (' + seenG.get(g) + ') [' + st.name + ']'); }
        seenG.set(g, Math.max(o, seenG.get(g) === undefined ? -Infinity : seenG.get(g)));
        rows++;
      }
      if (closers > 1 && !/In the order they close, soonest first/.test(html)) fail('closing order: ' + cl.key + ' does not say its order [' + st.name + ']');
      // UX-017: a list over 30 shown rows has a find box; a shorter one has none.
      const shownRows = (html.match(/<li class="check"/g) || []).length;
      const hasFind = /name="find"[^>]*data-input="find-text"|data-input="find-text"[^>]*name="find"/.test(html) || /<div role="search" class="track-find">/.test(html);
      if (shownRows > 30 && !hasFind) fail('find box: ' + cl.key + ' shows ' + shownRows + ' rows and no find box [' + st.name + ']');
      if (shownRows <= 30 && hasFind) fail('find box: ' + cl.key + ' shows only ' + shownRows + ' rows but has a find box [' + st.name + ']');
      if (hasFind) finds++;
      lists++;
    });
  }
  notes.push('closing order: ' + lists + ' list render(s), ' + rows + ' To do row(s) read in order; ' + finds + ' with a find box');
})();

/* ---------- UX-042: a checklist's find is in the address ----------
 * #/track/<list>?find=<words>: the box shows the words, every row printed
 * holds them in its printed text, and the To do heading counts what the find
 * leaves out of the whole ("To do 4 of 135"). A find for a held entry's name
 * prints no row for it: rows match on what the page prints. Each check
 * counts what it compared and fails on none. */
caseOf(function trackFindInAddress() {
  const r = routes.find((x) => x.pattern === '/track/:list');
  if (!r) { fail('find in address: /track/:list missing'); return; }
  const txt = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').toLowerCase();
  const rowsIn = (html) => [...String(html).matchAll(/<li class="check"[\s\S]*?<\/li>/g)].map((m) => m[0]);
  const rowKey = (li) => { const tok = /data-item="([^"]+)"/.exec(li); return tok ? VCA.ui.itemFromToken(tok[1]) : ''; };
  let finds = 0, heldTried = 0, kindFinds = 0;
  [STATES[0], STATES[Math.floor(STATES.length / 2)], STATES[STATES.length - 1]].forEach((st) => {
    try { st.setup(); } catch (err) { return; }
    const where = ' [' + st.name + ']';
    store.checklists().forEach((cl) => {
      if (!VCA.ui.visGuide(cl, {}).open) return;
      const whole = String((r.handler({ list: cl.key }, {}) || {}).html || '');
      if (!/<div role="search" class="track-find">/.test(whole)) return;
      const todoAll = +(((/aria-label="To do"><header class="shead"><div class="shead-row"><h2 class="shead-title">To do<span class="shead-count">([\d,]+)</.exec(whole)) || [])[1] || '0').replace(/,/g, '');
      // A word from a printed, open row's name.
      const open = rowsIn(whole).find((li) => !/data-veiled/.test(li));
      const lab = open ? txt((/<span class="check-label">([\s\S]*?)<\/span>/.exec(open) || [])[1] || '') : '';
      const word = (lab.match(/[a-z]{5,}/) || [])[0];
      if (!word) return;
      const html = String((r.handler({ list: cl.key }, { find: word }) || {}).html || '');
      finds++;
      if (!new RegExp('name="find"[^>]*value="' + word + '"|value="' + word + '"[^>]*name="find"').test(html)) fail('find in address: ' + cl.key + ' ?find=' + word + ' is not in the box' + where);
      const rows = rowsIn(html);
      if (!rows.length) fail('find in address: ' + cl.key + ' ?find=' + word + ' prints no row, though a row holds it' + where);
      rows.forEach((li) => { if (txt(li).indexOf(word) < 0) fail('find in address: ' + cl.key + ' ?find=' + word + ' prints a row without it' + where); });
      const m = /<h2 class="shead-title">To do<span class="shead-count">(\d+) of (\d+)</.exec(html);
      if (todoAll && !m) fail('find in address: ' + cl.key + ' ?find=' + word + ': the To do heading does not count "n of ' + todoAll + '"' + where);
      else if (m && +m[2] !== todoAll) fail('find in address: ' + cl.key + ' To do counts ' + m[1] + ' of ' + m[2] + ', but the list has ' + todoAll + ' to do' + where);
      // The class of a weapon or a vehicle, and the grade of a trophy, is
      // printed on its row, so the word a reader types ("pistol", "gold")
      // finds it: the first open row with one is found by it.
      const classed = cl.items.find((it) => {
        const e = it.entity ? store.entity(it.entity) : null;
        return e && (e.type === 'weapon' || e.type === 'vehicle' || e.type === 'trophy') && vis.item(it).open && vis.entity(e).open && VCA.ui.kindLabel(e) && rowsIn(whole).some((li) => rowKey(li) === it.key || rowKey(li) === it.tickKey);
      });
      if (classed) {
        const kind = VCA.ui.kindLabel(store.entity(classed.entity)).toLowerCase();
        const kh = String((r.handler({ list: cl.key }, { find: kind }) || {}).html || '');
        kindFinds++;
        if (!rowsIn(kh).some((li) => rowKey(li) === classed.key || rowKey(li) === classed.tickKey)) fail('find in address: ' + cl.key + ' ?find=' + kind + ' does not find ' + classed.key + ', which is one' + where);
      }
      // A find that matches nothing says what the find reads.
      const none = String((r.handler({ list: cl.key }, { find: 'zzqqxx' }) || {}).html || '');
      if (rowsIn(none).length) fail('find in address: ' + cl.key + ' ?find=zzqqxx prints a row' + where);
      else if (txt(none).indexOf('the find reads what a row prints') < 0) fail('find in address: ' + cl.key + ' finds nothing for "zzqqxx" and does not say what the find reads' + where);
      // A held row's name finds nothing.
      cl.items.forEach((it) => {
        if (!it.entity || heldTried > 40) return;
        const e = store.entity(it.entity);
        if (!e || vis.entity(e).open || !e.name || e.name.length < 5) return;
        if (vis.item(it).open) return;
        const hh = String((r.handler({ list: cl.key }, { find: e.name }) || {}).html || '');
        heldTried++;
        rowsIn(hh).forEach((li) => { const tok = /data-item="([^"]+)"/.exec(li); const k = tok ? VCA.ui.itemFromToken(tok[1]) : ''; if (k === it.key || k === it.tickKey) fail('find in address: ' + cl.key + ' finds the held row ' + it.key + ' by its name' + where); });
      });
    });
  });
  if (!finds) fail('find in address: no list with a find box was read');
  if (!kindFinds) fail('find in address: no row of a weapon, a vehicle or a trophy was found by the class it prints, so that was not tested');
  notes.push('find in address: ' + finds + ' find(s) read, ' + kindFinds + ' row(s) found by the class they print, ' + heldTried + ' held name(s) tried');
})();

/* ---------- UX-039: a row had only during its mission ----------
 * missable.window "during": the thing is had inside the cutoff mission, not
 * before it starts. At every position, on every page that prints such a row
 * (the Before page of its mission, each list holding it, Today, Catch up):
 * the row never says "Gone once you start", and never sits under "Do first",
 * nor does its note. On every closing point's Before page, "closes N tracked
 * things" equals the rows it lists under "Still open". In closing order such a row follows the
 * rows that close when its mission starts (a planted row checks it). Each
 * check says how many it compared and fails on none.
 * Schema 10 adds "risk": not had inside the mission, but can be lost by what
 * happens inside it. Such a row is held to the same places, reads "Can be lost
 * during", and Today, when the next closing point holds one open, says "can
 * be lost during it". A "during" row reads "Only during". */
caseOf(function duringWindow() {
  const rBefore = routes.find((r) => r.pattern === '/before/:mission?');
  const rList = routes.find((r) => r.pattern === '/track/:list');
  const rToday = routes.find((r) => r.pattern === '/today'), rCatch = routes.find((r) => r.pattern === '/catch-up');
  if (!rBefore || !rList || !rToday || !rCatch) { fail('during: a route is missing'); return; }
  const inside = (it) => it.window === 'during' || it.window === 'risk';
  const during = VCA.views.trackedItems().filter(inside);
  const duringKeys = new Set(), duringClaims = new Set(), missions = new Set(), lists = new Set(), winOf = new Map();
  store.checklists().forEach((cl) => cl.items.forEach((it) => {
    if (!inside(it)) return;
    duringKeys.add(it.key); if (it.tickKey) duringKeys.add(it.tickKey); if (it.claim) duringClaims.add(it.claim);
    winOf.set(it.key, it.window); if (it.tickKey) winOf.set(it.tickKey, it.window);
    missions.add(it.cutoff); lists.add(cl.key);
  }));
  during.forEach((it) => { duringKeys.add(it.key); winOf.set(it.key, it.window); if (it.claim) duringClaims.add(it.claim); missions.add(it.cutoff); });
  const riskN = [...winOf.values()].filter((w) => w === 'risk').length;
  if (!riskN) fail('during: no row is marked "risk", so its wording cannot be compared');
  if (!duringKeys.size) { fail('during: no row is marked "during", so nothing can be compared'); return; }
  // Every closing point's Before page is read for its count; the marked rows' missions for the rest.
  (VCA.views.closingPoints ? VCA.views.closingPoints() : []).forEach((p) => missions.add(p.mission.key));
  const sectionOf = (html, label) => { const i = html.indexOf('<section class="stack" aria-label="' + label + '">'); if (i < 0) return null; const j = html.indexOf('</section>', i); return html.slice(i, j < 0 ? html.length : j); };
  const rowsIn = (html) => [...String(html).matchAll(/<li class="check"[\s\S]*?<\/li>/g)].map((m) => m[0]);
  const keyOf = (li) => { const m = /data-item="([^"]+)"/.exec(li); return m ? VCA.ui.itemFromToken(m[1]) : null; };
  let rowsRead = 0, doFirstRead = 0, ledesRead = 0, stillRead = 0, riskRead = 0, todayRisk = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const where = ' [' + st.name + ']';
    const pages = [];
    missions.forEach((mk) => { const m = store.entity(mk); if (m) pages.push(['before ' + mk, String((rBefore.handler({ mission: m.slug }, {}) || {}).html || ''), mk]); });
    lists.forEach((lk) => pages.push(['list ' + lk, String((rList.handler({ list: lk }, {}) || {}).html || ''), null]));
    const todayHtml = String((rToday.handler({}, {}) || {}).html || '');
    pages.push(['today', todayHtml, null]);
    const np = VCA.views.nextClosing ? VCA.views.nextClosing() : null;
    if (np && !np.ponr && VCA.views.openAt(np).some((it) => it.window === 'risk')) {
      todayRisk++;
      if (!/can be lost during it/.test(todayHtml)) fail('during: Today does not say what "can be lost during" ' + np.mission.key + where);
    }
    pages.push(['catch up', String((rCatch.handler({}, {}) || {}).html || ''), null]);
    pages.forEach(([name, html, mk]) => {
      if (/\b(?:mission|Chapter) (?:null|undefined)\b/.test(html)) fail('during: ' + name + ' prints a mission or chapter as null' + where);
      rowsIn(html).forEach((li) => {
        const k = keyOf(li);
        if (!k || !duringKeys.has(k)) return;
        rowsRead++;
        if (/Gone once you start/.test(li)) fail('during: ' + k + ' says "Gone once you start" on ' + name + where);
        // A row still ahead says when it closes; the wording must be its window's.
        const says = /Only during /.test(li) ? 'during' : /Can be lost during /.test(li) ? 'risk' : /Gone once you start /.test(li) ? 'before' : null;
        if (says) { if (winOf.get(k) === 'risk') riskRead++; if (says !== winOf.get(k)) fail('during: ' + k + ' (' + winOf.get(k) + ') reads as "' + says + '" on ' + name + where); }
      });
      if (!mk) return;
      const doFirst = sectionOf(html, 'Do first');
      if (doFirst !== null) {
        doFirstRead++;
        rowsIn(doFirst).forEach((li) => { const k = keyOf(li); if (k && duringKeys.has(k)) fail('during: ' + k + ' is listed under "Do first" on ' + name + where); });
        duringClaims.forEach((ck) => { if (doFirst.indexOf('href="' + VCA.href('claim', ck) + '"') >= 0) fail('during: the note ' + ck + ' of a row had during the mission is under "Do first" on ' + name + where); });
      }
      const lede = /Starting this mission closes (\d+) tracked thing/.exec(html.replace(/<[^>]+>/g, ' '));
      if (lede) {
        ledesRead++;
        const still = sectionOf(html, 'Still open') || '';
        // Rows the rule holds are counted by the veil right after the rows ("6
        // held back"); the notes' fold below has a veil of its own.
        const notesAt = still.indexOf('<span class="fold-sum">What the notes say');
        const rowsPart = notesAt < 0 ? still : still.slice(0, still.lastIndexOf('<details', notesAt));
        const bare = rowsPart.replace(/<li class="check"[\s\S]*?<\/li>/g, '');
        const listed = rowsIn(rowsPart).length, held = +((/<div class="veil"[^>]*>[\s\S]*?<b>(\d+) held back<\/b>/.exec(bare) || [])[1] || 0);
        if (+lede[1] !== listed + held) fail('during: ' + name + ' says starting it closes ' + lede[1] + ' tracked thing(s) but lists ' + listed + ' under "Still open" (' + held + ' held)' + where);
      }
      const stillAll = sectionOf(html, 'Still open');
      if (stillAll !== null) {
        stillRead++;
        rowsIn(stillAll).forEach((li) => { const k = keyOf(li); if (k && duringKeys.has(k)) fail('during: ' + k + ' is under "Still open" (closes when it starts) on ' + name + where); });
      }
    });
  }
  if (!rowsRead) fail('during: no marked row was read on any page');
  if (!doFirstRead) fail('during: no "Do first" section was read');
  if (!ledesRead) fail('during: no Before page lede with a count was read');
  if (!stillRead) fail('during: no "Still open" section was read');
  // Today, with the reader placed just before each risk row's mission.
  during.filter((it) => it.window === 'risk').forEach((it) => {
    const ms = store.missions(), i = ms.findIndex((m) => m.key === it.cutoff);
    for (let k = i - 1; k >= 0; k--) {
      profile.reset(); profile.set({ ceiling: 3 }); profile.placeAt({ mission: ms[k].key });
      const np = VCA.views.nextClosing ? VCA.views.nextClosing() : null;
      if (!np || np.mission.key !== it.cutoff) continue;
      if (!VCA.views.openAt(np).some((x) => x.window === 'risk')) break;
      todayRisk++;
      const t = String((rToday.handler({}, {}) || {}).html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      if (!/can be lost during it/.test(t)) fail('during: Today, just before ' + it.cutoff + ', does not say what "can be lost during it"');
      break;
    }
  });
  profile.reset();
  if (!riskRead) fail('during: no "risk" row was read on any page');
  if (!todayRisk) fail('during: no position had a "risk" row open at the next closing point, so Today was not compared');
  // Closing order: a row planted to close when a during row's mission starts
  // sorts before it, though the list puts it after.
  let planted = 0;
  const cl = store.checklists().find((c) => c.items.some((it) => it.window === 'during' && it.isMissable !== false && !it.group));
  if (cl) {
    const d = cl.items.find((it) => it.window === 'during' && it.isMissable !== false && !it.group);
    const plant = Object.assign({}, d, { key: cl.key + '/smoke-plant-before', tickKey: cl.key + '/smoke-plant-before', entity: null, claim: null, label: 'Smoke plant', labelIsOwn: true, window: 'before' });
    const idx = cl.items.indexOf(d);
    profile.reset(); profile.set({ ceiling: 3 }); profile.placeAt({ stage: 'before' });
    cl.items.splice(idx + 1, 0, plant);
    try {
      const html = String((rList.handler({ list: cl.key }, {}) || {}).html || '');
      const order = rowsIn(html).map(keyOf);
      const a = order.indexOf(plant.key), b = order.indexOf(d.key) >= 0 ? order.indexOf(d.key) : order.indexOf(d.tickKey);
      if (a < 0 || b < 0) fail('during: the planted closing-order rows were not printed on ' + cl.key);
      else { planted++; if (!(a < b)) fail('during: on ' + cl.key + ' a row closing when ' + d.cutoff + ' starts is listed after ' + d.key + ', which is had during it'); }
    } finally { cl.items.splice(cl.items.indexOf(plant), 1); profile.reset(); }
  }
  if (!planted) fail('during: the closing-order plant found no list to plant in');
  notes.push('during: ' + duringKeys.size + ' marked key(s); ' + rowsRead + ' row render(s) read, ' + doFirstRead + ' "Do first" section(s), ' + ledesRead + ' Before ledes compared with their rows, ' + stillRead + ' "Still open" section(s); closing order planted ' + planted + '; risk: ' + riskN + ' key(s), ' + riskRead + ' row render(s), Today compared at ' + todayRisk + ' position(s)');
})();

/* ---------- UX-046: "Do first" holds what is done before this mission ----------
 * On every closing point's Before page, at every position: a note under
 * "Do first" acts at this mission, by its links: it links this mission and no
 * earlier closing mission. On a page that is not a point of no return, the
 * chapter's point of no return gets one line ("Also before <mission>: N
 * things") only while it is ahead of this page's mission, and the line
 * links only when that mission may be named. Each check counts and fails on none. */
caseOf(function doFirstHere() {
  const rBefore = routes.find((r) => r.pattern === '/before/:mission?');
  if (!rBefore) { fail('do first: /before/:mission? missing'); return; }
  const pts = VCA.views.closingPoints ? VCA.views.closingPoints() : [];
  const order = (m) => store.storyOrder(m);
  const closing = new Map(pts.map((p) => [p.mission.key, p.mission]));
  const sectionOf = (html, label) => { const i = html.indexOf('<section class="stack" aria-label="' + label + '">'); if (i < 0) return null; const j = html.indexOf('</section>', i); return html.slice(i, j < 0 ? html.length : j); };
  let notesRead = 0, linesRead = 0, behindRead = 0, pagesRead = 0;
  // Schema 11: each note card, by its own key, sits in the section its window
  // says: "Do first" a step before, "How to play it" a tactic inside,
  // "Good to know" the rest. A note on one of the point's rows takes the
  // row's window; an action alone reads "before".
  const cardsIn = (html) => [...new Set([...String(html || '').matchAll(/data-act="star" data-claim="([^"]+)"/g)].map((x) => x[1]))];
  const windowAt = (c, p) => {
    if (c.window) return c.window;
    const on = p.items.filter((it) => it.claim === c.key || (it.entity && c.entities.indexOf(it.entity) >= 0));
    if (on.length) return on.some((it) => it.window === 'during' || it.window === 'risk') ? 'during' : 'before';
    return c.action ? 'before' : 'about';
  };
  const placed = { 'Do first': 0, 'How to play it': 0, 'Good to know': 0 };
  // A dispute is placed once on a page, by the dispute: never under "Do
  // first", its question in one section only, and a "Do first" line for it
  // goes to its card on the same page.
  let disputesRead = 0, disputeLines = 0, stepsPassed = 0, huntedPages = 0, huntFails = 0, attrsRead = 0;
  // UX-059: a dispute stands on one closing page (its positions' earliest
  // closing mission) unless none of them links one; its card there is
  // compact (no position's text). (UX-060, the "On this page" row of a
  // Before page, is read by "section jumps" with every other page's.)
  let compactRead = 0, unlinkedRead = 0, manyPlaced = 0;
  const disputeAt = (k) => {
    const d = store.dispute(k); if (!d) return null;
    let best = null;
    (d.claims || []).map((x) => (typeof x === 'string' ? store.claim(x) : x)).filter((c) => c && c.status === 'disputed').forEach((c) => {
      c.entities.forEach((e) => { const mm = closing.get(e); if (mm && (!best || order(mm) < order(best))) best = mm; });
    });
    return best;
  };
  // A dispute's line is a step still to take: none once the reader has
  // finished the earliest story mission its position links.
  const firstOrder = (c) => {
    const os = c.entities.map((k) => { const e = store.entity(k); return e && e.type === 'mission' ? store.storyOrder(e) : null; }).filter((o) => o !== null && o !== undefined);
    return os.length ? Math.min(...os) : null;
  };
  const unesc = (t) => t.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const sectionsOf = (html) => {
    const at = [...html.matchAll(/<section class="stack" aria-label="([^"]+)">/g)];
    return at.map((x, i) => [x[1], html.slice(x.index, i + 1 < at.length ? at[i + 1].index : html.length)]);
  };
  const questionsIn = (part) => [...part.matchAll(/<article class="dispute[^"]*"[^>]*>[\s\S]*?<h3 class="dq">(?:<a href="#\/disputes\/([^"]+)">)?([^<]*)/g)].map((x) => x[1] ? 'dispute.' + decodeURIComponent(x[1]) : x[2]);
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const where = ' [' + st.name + ']';
    // The leak hunt on these pages (the route sweep's), and an exact one: no
    // attribute holds the key of a note, an entry or a dispute the reader may not see.
    const hunt = st.name !== 'finished' ? huntSetup(VCA) : null;
    const heldKeys = [];
    if (hunt) {
      store.claims().forEach((c) => { if (!vis.claim(c).open) heldKeys.push(c.key); });
      store.entities().forEach((e) => { if (!vis.entity(e).open) heldKeys.push(e.key); });
      (store.disputes ? store.disputes() : []).forEach((d) => {
        const cs = store.claims().filter((c) => c.dispute === d.key);
        if (cs.length && cs.every((c) => !vis.claim(c).open)) heldKeys.push(d.key, d.key.replace(/^dispute\./, ''));
      });
    }
    const placedOn = {};
    pts.forEach((p) => {
      const m = p.mission, isPonr = !!(m.sub && m.sub.isPointOfNoReturn);
      const html = String((rBefore.handler({ mission: m.slug }, {}) || {}).html || '');
      [...html.matchAll(/<article class="dispute[^"]*"[^>]*>([\s\S]*?)<\/article>/g)].forEach((x) => {
        compactRead++;
        // A compact card that links to its page holds no position; one that
        // cannot link prints them (a compact card linking nowhere would hide them).
        const q = /<h3 class="dq">(?:<a href="#\/disputes\/([^"]+)">)?([^<]*)/.exec(x[1]);
        const holds = /class="pos[ "]/.test(x[1]) || /class="dpos"/.test(x[1]);
        if (q && q[1] && holds) fail('do first: #/before/' + m.slug + ' prints a dispute card that links to its page with its positions, not compact' + where);
        if (q && !q[1] && !holds) fail('do first: #/before/' + m.slug + ' prints a dispute card that cannot link to its page without its positions' + where);
        if (q && !q[1]) unlinkedRead++;
        const k = q && q[1] ? 'dispute.' + decodeURIComponent(q[1]) : (q ? q[2] : '?');
        (placedOn[k] = placedOn[k] || []).push(m.slug);
      });
      if (hunt) {
        huntedPages++;
        huntPage(hunt, html, '', null, [m.slug]).forEach((f) => {
          if (huntFails++ < 10) fail('do first: leak hunt on #/before/' + m.slug + ': ' + f.kind + ' ' + f.name + ' (' + f.key + ')' + (f.at ? ' ' + f.at : '') + where);
        });
        [...html.matchAll(/\s(id|href|data-[a-z-]+)="([^"]*)"/g)].forEach((x) => {
          attrsRead++;
          const v = decodeURIComponent(x[2].replace(/&amp;/g, '&'));
          const k = heldKeys.find((hk) => v === hk || v.indexOf(hk + '"') >= 0 || new RegExp('(^|[^a-z0-9.-])' + hk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9-])').test(v));
          if (k && huntFails++ < 10) fail('do first: #/before/' + m.slug + ' prints ' + x[1] + '="' + x[2] + '", the key of ' + k + ', held for this reader' + where);
        });
      }
      const df = sectionOf(html, 'Do first');
      if (df === null) return;
      pagesRead++;
      const seenQ = {};
      sectionsOf(html).forEach(([label, part]) => {
        [...new Set(questionsIn(part))].forEach((q) => {
          disputesRead++;
          if (label === 'Do first') fail('do first: the dispute ' + q + ' stands under "Do first" on #/before/' + m.slug + where);
          if (seenQ[q] && seenQ[q] !== label) fail('do first: the dispute ' + q + ' prints under "' + seenQ[q] + '" and "' + label + '" on #/before/' + m.slug + where);
          seenQ[q] = seenQ[q] || label;
        });
      });
      const readerAt = profile.bookmarkOrder();
      const lineActs = [...df.matchAll(/<p class="dispute-step">([^<]*) <a /g)].map((x) => unesc(x[1]));
      sectionsOf(html).forEach(([, part]) => questionsIn(part).forEach((q) => {
        store.claims().filter((c) => c.dispute === q && c.status === 'disputed' && c.action && vis.claim(c).open).forEach((c) => {
          const o = firstOrder(c);
          if (o === null || o > readerAt) return;
          stepsPassed++;
          if (lineActs.indexOf(c.action) >= 0) fail('do first: #/before/' + m.slug + ' prints the step "' + c.action + '" for ' + q + ', but the reader has finished its mission' + where);
        });
      }));
      [...df.matchAll(/<p class="dispute-step">[\s\S]*?data-target="([^"]+)"[\s\S]*?<\/p>/g)].forEach((x) => {
        disputeLines++;
        const i = html.indexOf('id="' + x[1] + '"');
        if (i < 0 || html.slice(i, i + 600).indexOf('<article class="dispute') < 0) fail('do first: #/before/' + m.slug + ' has a dispute line for ' + x[1] + ', whose card is not on the page' + where);
      });
      [...new Set([...df.matchAll(/href="#\/c\/([^"]+)"/g)].map((x) => decodeURIComponent(x[1])))].forEach((k) => {
        const c = store.claim(k); if (!c) return;
        notesRead++;
        if (isPonr) return;   // a point of no return's own page keeps every note it has
        if (c.entities.indexOf(m.key) < 0) fail('do first: ' + k + ' is under "Do first" on #/before/' + m.slug + ', but does not link that mission' + where);
        const earlier = c.entities.filter((e) => e !== m.key && closing.has(e) && order(closing.get(e)) < order(m));
        if (earlier.length) fail('do first: ' + k + ' is under "Do first" on #/before/' + m.slug + ', but acts at ' + earlier.join(', ') + ', which comes first' + where);
      });
      const du = sectionOf(html, 'During this mission') || '', at = du.indexOf('How to play it');
      [['Do first', df, ['before']], ['How to play it', at < 0 ? '' : du.slice(at), ['during']], ['Good to know', sectionOf(html, 'Good to know'), ['after', 'about']]].forEach(([label, part, ok]) => {
        cardsIn(part).forEach((k) => {
          const c = store.claim(k); if (!c) return;
          placed[label]++;
          const w = windowAt(c, p);
          if (ok.indexOf(w) < 0) fail('do first: ' + k + ' (window ' + w + ') is under "' + label + '" on #/before/' + m.slug + where);
        });
      });
      if (isPonr) return;
      const ponrs = store.cutoffs().filter((x) => x.chapter === m.chapter && x.key !== m.key);
      const lines = [...df.matchAll(/<p class="also-before">([\s\S]*?)<\/p>/g)].map((x) => x[1]);
      ponrs.forEach((x) => {
        if (order(x) < order(m)) {
          behindRead++;
          if (lines.length) fail('do first: #/before/' + m.slug + ' points to the point of no return ' + x.key + ', which is behind it' + where);
        }
      });
      lines.forEach((l) => {
        linesRead++;
        if (!/^(?:<a href="#\/before\/[^"]+">)?Also before .+: \d+ things?(?:<\/a>)?$/.test(l)) fail('do first: #/before/' + m.slug + ' prints the line "' + l.replace(/<[^>]+>/g, '') + '"' + where);
        const ahead = ponrs.filter((x) => order(x) > order(m));
        if (!ahead.length) fail('do first: #/before/' + m.slug + ' has an "Also before" line with no point of no return ahead of it' + where);
        const a = /href="#\/before\/([^"]+)"/.exec(l);
        if (a && !ahead.some((x) => x.slug === a[1] && vis.entity(x).open)) fail('do first: #/before/' + m.slug + ' links #/before/' + a[1] + ', not an open point of no return ahead' + where);
      });
    });
    Object.keys(placedOn).forEach((k) => {
      if (placedOn[k].length < 2) return;
      manyPlaced++;
      const at = disputeAt(k);
      if (at) fail('do first: ' + k + ' stands on ' + placedOn[k].length + ' closing pages (' + placedOn[k].join(', ') + '), but its positions link ' + at.key + where);
    });
  }
  if (!pagesRead) fail('do first: no Before page "Do first" section was read');
  if (!compactRead) fail('do first: no dispute card was read on a Before page');
  if (!notesRead) fail('do first: no note under "Do first" was read');
  if (!linesRead) fail('do first: no "Also before" line was read');
  if (!behindRead) fail('do first: no page with its chapter\'s point of no return behind it was read');
  Object.keys(placed).forEach((l) => { if (!placed[l]) fail('do first: no note card was read under "' + l + '"'); });
  if (!disputesRead) fail('do first: no dispute card was read on a Before page');
  if (!disputeLines) fail('do first: no "Do first" line for a dispute was read');
  if (!stepsPassed) fail('do first: no dispute step the reader has already passed was read');
  if (!huntedPages || !attrsRead) fail('do first: no Before page was hunted for held names and keys');
  // Fixture (no data reaches it today): a dispute whose key spells a name held
  // from the reader, with one position made open. Its card must not link the
  // dispute's address; for a finished reader it does.
  (() => {
    const real = store.dispute('dispute.randy-chapter-4-cars-deadline');
    if (!real) { fail('do first: the fixture dispute dispute.randy-chapter-4-cars-deadline is missing'); return; }
    profile.reset();
    const open = store.claims().find((c) => !c.dispute && c.status === 'confirmed' && vis.claim(c).open);
    if (!vis.keySpellsHeld({ key: real.key, entities: [] }) || !open) { fail('do first: fixture: an unset reader does not hold the name in ' + real.key + ', or has no open note'); return; }
    const fx = Object.assign({}, real, { claims: [open.key] });
    const addr = '#/disputes/' + real.key.replace(/^dispute\./, '');
    const held = VCA.ui.disputeBlock(fx, {});
    if (held.indexOf(addr) >= 0) fail('do first: fixture: the card of ' + real.key + ' links ' + addr + ' for a reader from whom its key\'s name is held');
    if (!/<h3 class="dq">[^<]/.test(held)) fail('do first: fixture: the card of ' + real.key + ' does not print its question as plain text');
    // Compact (summary on), as the Before pages print it: unlinked, so its positions stay.
    const pos = '#/c/' + open.key;
    const heldSum = VCA.ui.disputeBlock(fx, { summary: true });
    if (heldSum.indexOf(addr) >= 0) fail('do first: fixture: the compact card of ' + real.key + ' links ' + addr + ' for a reader from whom its key\'s name is held');
    if (!/class="dpos"/.test(heldSum) || heldSum.indexOf(pos) < 0) fail('do first: fixture: the compact card of ' + real.key + ' cannot link to its page and does not print its open position');
    profile.placeAt({ stage: 'finished' });
    if (VCA.ui.disputeBlock(fx, {}).indexOf(addr) < 0) fail('do first: fixture: the card of ' + real.key + ' does not link ' + addr + ' for a finished reader');
    const openSum = VCA.ui.disputeBlock(fx, { summary: true });
    if (openSum.indexOf(addr) < 0 || /class="dpos"/.test(openSum)) fail('do first: fixture: the compact card of ' + real.key + ' for a finished reader does not link ' + addr + ' with its positions left out');
    profile.reset();
    notes.push('do first: fixture: a dispute whose key spells a held name, one position open: question unlinked, compact card keeps its position; linked and compact for a finished reader');
  })();
  notes.push('do first: ' + pagesRead + ' Before page(s), ' + notesRead + ' note(s) under "Do first" read against their links; ' + linesRead + ' "Also before" line(s); ' + behindRead + ' page(s) with the point of no return behind, no line; cards by window: Do first ' + placed['Do first'] + ', How to play it ' + placed['How to play it'] + ', Good to know ' + placed['Good to know'] + '; ' + disputesRead + ' dispute card(s), ' + disputeLines + ' dispute line(s), ' + stepsPassed + ' passed step(s) without a line; ' + huntedPages + ' page(s) hunted, ' + attrsRead + ' attribute(s) read; ' + compactRead + ' compact dispute card(s) (' + unlinkedRead + ' unlinked, positions printed), ' + manyPlaced + ' on several pages (no closing link)');
})();

/* ---------- Track's total counts a shared row once (round seven) ----------
 * A row on two lists is counted on each list's own line, but Track's
 * total across all lists counts it once, as Catch up does. */
caseOf(function trackTotalOnce() {
  const track = routes.find((r) => r.pattern === '/track'), cu = routes.find((r) => r.pattern === '/catch-up');
  if (!track || !cu) { fail('track total: a route is missing'); return; }
  const text = (r) => String((r.handler({}, {}) || {}).html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const seen = [];
  [['chapter 3', () => { profile.reset(); profile.placeAt({ chapter: 3 }); }],
   ['chapter 4', () => { profile.reset(); profile.placeAt({ chapter: 4 }); }],
   ['finished', () => { profile.reset(); profile.placeAt({ stage: 'finished' }); }]].forEach(([name, setup]) => {
    setup();
    const t = text(track), c = text(cu);
    const total = (t.match(/(\d+) closed and not answered across all lists/) || [])[1] || '0';
    const want = (c.match(/(\d+|None) not sure or unanswered/) || [])[1];
    const perList = (t.match(/(\d+) closed, unanswered/g) || []).reduce((a, m) => a + parseInt(m, 10), 0);
    if (want === undefined) { fail('track total [' + name + ']: Catch up gives no count'); return; }
    if ((want === 'None' ? '0' : want) !== total) fail('track total [' + name + ']: Track says ' + total + ' across all lists, Catch up says ' + want);
    seen.push(name + ' ' + total + ' (lists add to ' + perList + ')');
  });
  notes.push('track total, each row once: ' + seen.join('; '));
})();

/* ---------- the front page's daily choice (D-091) ----------
 * Everything the day decides comes from VCA.views.frontChoice(date). At
 * every reader position and every day the rotation reaches: the featured
 * entry is no mission or chapter, its picture opens, and it and its notes
 * are open to this reader; each "Did you know" note is open and confirmed or
 * reported; each kind's face opens. The same date gives the same choice.
 * The page itself is rendered for each of these days in the main loop. */
caseOf(function frontChoiceRule() {
  if (!VCA.views || !VCA.views.frontChoice || !VCA.views.featureCandidates) { fail('front page: VCA.views.frontChoice or featureCandidates is missing'); return; }
  // Written apart from the view's own test, so one cannot drift with the other.
  const answerTag = /^(cheats?|exploits?|glitch(es)?|bugs?|codes?|safe-codes?|error-code)$/;
  const isAnswer = (c) => c.kind === 'exploit' || c.kind === 'bug' || c.tags.some((t) => answerTag.test(t)) ||
    c.entities.some((k) => { const e = store.entity(k); return e && e.type === 'cheat'; });
  const seen = [];
  let huntedAll = 0, huntFailsAll = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const where0 = ' [' + st.name + ']';
    // Every candidate, by rule: the plant is caught here whichever day it would fall on.
    const cands = VCA.views.featureCandidates();
    const thinFeatures = new Set();
    const keys = new Set();
    cands.forEach((f) => {
      const e = f.entity, w = ' (' + e.key + ')' + where0;
      keys.add(e.key);
      if (e.type === 'mission' || e.type === 'chapter') fail('front page: a feature candidate is a ' + e.type + w);
      if (!vis.entity(e).open) fail('front page: a feature candidate is held for this reader' + w);
      if (!vis.image(f.image).open) fail('front page: a feature candidate\'s picture, ' + f.image.file + ', is held for this reader' + w);
      if (!f.notes.length) fail('front page: a feature candidate has no open note' + w);
      // Five open notes, two settled, unless it is one of the scout's picks (the view's list, shown here by count).
      const settled = f.notes.filter((c) => c.status === 'confirmed' || c.status === 'reported').length;
      if (f.notes.length < 5 || settled < 2) thinFeatures.add(e.key);
      f.notes.forEach((c) => { if (!vis.claim(c).open) fail('front page: a feature candidate\'s note, ' + c.key + ', is held for this reader' + w); });
    });
    // Every day the rotation can reach: the feature alternates, so twice the
    // pool and one more covers every candidate on both halves; "Did you know"
    // starts one further along its pool each day, so its pool's length covers it.
    // Each of those days, the feature and "Did you know" are drawn as printed
    // and hunted as a page is (spoiler review): their notes reach far past the
    // pages smoke samples.
    const ch0 = VCA.views.frontChoice(dayFrom(0));
    const reach = Math.max(2 * Math.max(cands.length, 2) + 1, ch0.dykCount || 0), feats = new Set(), dyks = new Set();
    const hunt = st.name !== 'finished' && VCA.views.frontDaily ? huntSetup(VCA) : null;
    const pageCtx = hunt ? pageContext(st) : null;
    let hunted = 0, huntFails = 0;  // huntFails counts every finding; only the first ten a position are failed by name
    for (let i = 0; i < reach; i++) {
      const day = dayFrom(i), ch = VCA.views.frontChoice(day), where = ' on ' + day + where0;
      if (i < 14) {
        const again = VCA.views.frontChoice(day);
        if ((ch.feature && ch.feature.entity.key) !== (again.feature && again.feature.entity.key) ||
            ch.dyk.map((c) => c.key).join() !== again.dyk.map((c) => c.key).join()) fail('front page: the same date chose differently' + where);
      }
      if (ch.feature) {
        const f = ch.feature;
        feats.add(f.entity.key);
        if (!keys.has(f.entity.key)) fail('front page: the feature ' + f.entity.key + ' is not a candidate' + where);
        f.notes.forEach((c) => { if (!vis.claim(c).open) fail('front page: a featured note, ' + c.key + ', is held for this reader' + where); });
        // Its lines: confirmed, then reported, anecdotal only to fill; never an answer, a dispute or a lead.
        const rankOf = { confirmed: 0, reported: 1, anecdotal: 2 };
        f.notes.forEach((c, k) => {
          if (rankOf[c.status] === undefined) fail('front page: a featured line, ' + c.key + ', is ' + c.status + where);
          if (isAnswer(c)) fail('front page: a featured line, ' + c.key + ', gives a code, a cheat, an exploit or a glitch' + where);
          if (k && rankOf[c.status] < rankOf[f.notes[k - 1].status]) fail('front page: featured lines out of order at ' + c.key + where);
        });
      } else if (cands.length) fail('front page: no feature chosen though ' + cands.length + ' qualify' + where);
      ch.dyk.forEach((c) => {
        dyks.add(c.key);
        if (!vis.claim(c).open) fail('front page: a "Did you know" note, ' + c.key + ', is held for this reader' + where);
        if (c.status !== 'confirmed' && c.status !== 'reported') fail('front page: a "Did you know" note, ' + c.key + ', is ' + c.status + where);
        if (isAnswer(c)) fail('front page: a "Did you know" note, ' + c.key + ', gives a code, a cheat, an exploit or a glitch' + where);
      });
      Object.keys(ch.faces).forEach((t) => { if (!vis.image(ch.faces[t]).open) fail('front page: the face of ' + t + ', ' + ch.faces[t].file + ', is held for this reader' + where); });
      if (hunt) {
        const html = VCA.views.frontDaily(ch);
        hunted++;
        huntPage(hunt, html, '', null, []).forEach((f) => {
          if (huntFails++ < 10) fail('front page: leak hunt on the day\'s lines: ' + f.kind + ' ' + f.name + ' (' + f.key + ')' + (f.at ? ' ' + f.at : '') + where);
        });
        // The page checks too, failed here: the page faults are reported before this case runs.
        if (pageCtx) {
          laterNumbersIn(html, pageCtx.bound).forEach((at) => { if (huntFails++ < 10) fail('front page: a later chapter in the day\'s lines: ' + at + where); });
          heldTitlesIn(html, pageCtx.held).forEach((x) => { if (huntFails++ < 10) fail('front page: a held ' + x.kind + ' in the day\'s lines: ' + x.key + ' (' + x.how + ')' + where); });
        }
      }
    }
    if (dyks.size < (ch0.dykCount || 0)) fail('front page: the rotation reaches ' + dyks.size + ' of ' + ch0.dykCount + ' "Did you know" notes' + where0);
    // The scout's twenty are exempt from the count; no more than twenty may be thin.
    if (thinFeatures.size > 20) fail('front page: ' + thinFeatures.size + ' feature candidates have fewer than five open notes or two settled ones' + where0);
    if (feats.size !== cands.length) fail('front page: the rotation reaches ' + feats.size + ' of ' + cands.length + ' feature candidates' + where0);
    seen.push(st.name + ' ' + cands.length + ' candidates (' + thinFeatures.size + ' exempt and thin), ' + feats.size + ' reached in ' + reach + ' days, ' + dyks.size + ' of ' + ch0.dykCount + ' "Did you know" notes, ' + hunted + ' days hunted, ' + huntFails + ' finding(s)' + (huntFails > 10 ? ' (first 10 failed above)' : ''));
    huntedAll += hunted; huntFailsAll += huntFails;
  }
  notes.push('front page: day lines hunted on ' + huntedAll + ' day(s) across all positions, ' + huntFailsAll + ' finding(s) in all');
  notes.push(late('front page: {frontRenders} full renders over 14 days; ' + seen.join('; ')));
})();

/* A weapon's figures print once (UX, 20 Dec): where a Price or Magazine fact
 * is declared, "At a glance" shows it as the fact and nowhere else in that
 * section (not again in "How to get it", not as a second Price row), and the
 * stat bars do not repeat the magazine. Every weapon, every reader position. */
caseOf(function weaponFiguresOnce() {
  const route = routes.find((r) => r.pattern === '/e/:type/:slug');
  if (!route) { fail('weapon figures: no entry route'); return; }
  const text = (h) => h.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
  const glanceOf = (html) => {
    const i = html.indexOf('>At a glance<');
    if (i < 0) return '';
    const end = html.indexOf('</section>', i);
    return html.slice(i, end < 0 ? html.length : end);
  };
  const weapons = store.entities('weapon').filter((w) => !w.isStub);
  const withFacts = weapons.filter((w) => (w.facts || []).some((f) => f.attribute === 'weapon_price' || f.attribute === 'magazine'));
  if (!withFacts.length) notes.push('weapon figures: no weapon has a declared Price or Magazine; the case checks repeats only');
  let pages = 0, pricedSeen = 0, barsSeen = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    for (const w of weapons) {
      let html;
      try { const o = route.handler({ type: w.type, slug: w.slug }, {}); html = String(o && o.html || ''); } catch (err) { fail('weapon figures: ' + w.key + ' failed to render [' + st.name + ']: ' + err.message); continue; }
      pages++;
      const g = text(glanceOf(html));
      const dollars = g.match(/\$\s?[\d,]+/g) || [];
      const seen = {};
      dollars.forEach((d) => {
        const v = d.replace(/[$,\s]/g, '');
        if (seen[v]) fail('weapon figures: $' + v + ' printed twice in At a glance on ' + w.key + ' [' + st.name + ']');
        seen[v] = true;
      });
      const prices = (g.match(/(^| )Price /g) || []).length;
      if (prices > 1) fail('weapon figures: ' + prices + ' Price rows in At a glance on ' + w.key + ' [' + st.name + ']');
      if ((w.facts || []).some((f) => f.attribute === 'weapon_price')) pricedSeen++;
      // A weapon with a bars note the reader may see never says it has none.
      const barsNote = (w.claims || []).some((k) => { const c = store.claim(k); return c && vis.claim(c).open && /stat bars \(/i.test((c.text || '') + ' ' + (c.detail || '')) && (c.entities || []).filter((x) => x.indexOf('weapon:') === 0).length === 1; });
      if (barsNote && /Not documented yet for this weapon/.test(html)) fail('weapon figures: ' + w.key + ' has an open bars note but prints "Not documented yet" under the bars [' + st.name + ']');
      if (barsNote) barsSeen++;
      if ((w.facts || []).some((f) => f.attribute === 'magazine') && /Magazine: \d+ rounds/.test(text(html))) {
        fail('weapon figures: the magazine prints as a fact and again under the stat bars on ' + w.key + ' [' + st.name + ']');
      }
    }
  }
  if (withFacts.length && !pricedSeen) fail('weapon figures: no weapon with a declared Price was rendered, so the case cannot bite');
  if (!barsSeen) fail('weapon figures: no weapon with an open bars note was rendered, so the bars line cannot bite');
  notes.push('weapon figures: ' + pages + ' weapon page(s) at ' + STATES.length + ' position(s); ' + withFacts.length + ' weapon(s) with a declared Price or Magazine');
})();

// UX-067: a source's page is headed with its own title where the card
// prints that title whole, and with the publisher where the card holds or
// redacts it; the tab title is the same string. At every position: no
// heading or tab title carries a title the card does not print whole, and
// among sources whose title is open no two share a heading unless their
// titles are the same. A run's heading carries its subjects.
caseOf(function sourceHeadings() {
  const R = (p) => routes.find((r) => r.pattern === p);
  const SP = R('/sources/:key?'), RP = R('/changes/:run?');
  if (!SP || !RP) { fail('source headings: no /sources or /changes route'); return; }
  const unesc = (t) => t.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  const h1 = (html) => { const m = /<h1 class="phead-title[^"]*">([\s\S]*?)<\/h1>/.exec(html); return m ? unesc(m[1]) : null; };
  const cardTitle = (html) => { const m = /<h3 class="scard-title">([\s\S]*?)<\/h3>/.exec(html); return m ? unesc(m[1].replace(/<span class="sr-only">[\s\S]*?<\/span>/, '')) : null; };
  const sources = store.sources();
  let pages = 0, titled = 0, heldSeen = 0, placeholder = 0, removedSeen = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const byHead = new Map();
    for (const src of sources) {
      let o;
      try { o = SP.handler({ key: src.key }, {}); } catch (err) { fail('source headings: ' + src.key + ' failed to render [' + st.name + ']: ' + err.message); continue; }
      pages++;
      const html = String((o && o.html) || ''), head = h1(html), tab = String((o && o.title) || '');
      const card = cardTitle(VCA.ui.sourceCard(src));
      const whole = !!src.title && card === src.title.trim();
      if (head === null) { fail('source headings: no heading on ' + src.key + ' [' + st.name + ']'); continue; }
      if (head !== tab) fail('source headings: heading and tab title differ on ' + src.key + ' [' + st.name + ']');
      if (src.title && !whole) {
        heldSeen++;
        const t = src.title.trim(), cut = t.slice(0, 30);
        if (head.indexOf(cut) >= 0 || tab.indexOf(cut) >= 0) fail('source headings: ' + src.key + ' prints a title the card does not print whole [' + st.name + ']');
      }
      if (vis.redact(head) !== head) fail('source headings: the heading of ' + src.key + ' carries something the redactor holds [' + st.name + ']');
      if (!head.trim() || /^\[(removed|deleted)\]$/i.test(head.trim())) { placeholder++; fail('source headings: ' + src.key + ' is headed "' + head + '", a placeholder, not a name [' + st.name + ']'); }
      if (src.title && /^\s*\[(removed|deleted)\]\s*$/i.test(src.title)) removedSeen++;
      if (whole) {
        titled++;
        const k = head, t = src.title.trim();
        if (!byHead.has(k)) byHead.set(k, new Set());
        byHead.get(k).add(t);
      }
    }
    byHead.forEach((ts, h) => { if (ts.size > 1) fail('source headings: ' + ts.size + ' different titles share the heading "' + h.slice(0, 60) + '" [' + st.name + ']'); });
  }
  if (!titled) fail('source headings: no source printed its title whole, so the case cannot bite');
  if (!removedSeen) fail('source headings: no source titled "[removed]" was read, so the placeholder check cannot bite');
  // Runs (UX-072): the heading is the date alone; the subjects stand on one
  // line under it and name the first of them; the tab title carries both.
  // The "Latest:" heading on Changes is split the same way.
  const subjLine = (html) => { const m = /<p class="muted run-subjects">([\s\S]*?)<\/p>/.exec(html); return m ? unesc(m[1]) : null; };
  const dateOf = (run) => 'Research run of ' + VCA.ui.date(run.endedOn || run.startedOn, 'long');
  let runs = 0;
  store.runs().forEach((run) => {
    const ds = (run.domains || []).filter(Boolean);
    const o = RP.handler({ run: run.key }, {}), page = String((o && o.html) || ''), head = h1(page) || '', tab = String((o && o.title) || '');
    runs++;
    if (head !== dateOf(run)) fail('source headings: run ' + run.key + ' is headed "' + head + '", not its date alone');
    const line = subjLine(page);
    if (!ds.length) { if (line) fail('source headings: run ' + run.key + ' has no subjects but prints a subjects line'); return; }
    const first = store.label('domain', ds[0]);
    if (!line || line.indexOf(first) < 0) fail('source headings: run ' + run.key + ' has no subjects line naming ' + first);
    if (tab.indexOf(head) !== 0 || tab.indexOf(first) < 0) fail('source headings: the tab title of run ' + run.key + ' is "' + tab + '", not its date and subjects');
  });
  const CP = RP.handler({}, {}), cpage = String((CP && CP.html) || ''), newest = store.runs()[0];
  if (newest) {
    const m = /<h2 class="shead-title"[^>]*>(Latest: [\s\S]*?)<\/h2>/.exec(cpage);
    if (m && unesc(m[1]) !== 'Latest: ' + dateOf(newest)) fail('source headings: Changes heads the newest run "' + unesc(m[1]) + '", not its date alone');
    const nd = (newest.domains || []).filter(Boolean);
    if (nd.length && (subjLine(cpage) || '').indexOf(store.label('domain', nd[0])) < 0) fail('source headings: Changes prints no subjects line for the newest run');
  }
  notes.push('source headings: ' + pages + ' source page(s) at ' + STATES.length + ' position(s); ' + titled + ' headed with an open title; ' + heldSeen + ' with a title held or redacted; ' + removedSeen + ' placeholder title(s) read; ' + runs + ' run heading(s)');
})();

// UX-069: a subject page's entries buttons open the list of that kind on
// that subject (the list shows as many as the button says, and its chips
// say so), and on a subject page an argued question prints compact where
// it links to its own page.
caseOf(function subjectLists() {
  const R = (p) => routes.find((r) => r.pattern === p);
  const TP = R('/topic/:domain'), BP = R('/browse/:type');
  if (!TP || !BP) { fail('subject lists: no /topic or /browse route'); return; }
  const html = (r, params, q) => { const o = r.handler(params || {}, q || {}); return String((o && o.html) || ''); };
  // The chip rows above a list's first card: which group each row is, and
  // whether it stands open (outside a fold, or in an open one).
  const rowsOf = (h) => {
    const top = h.slice(0, Math.max(0, h.indexOf('<div id="ref-list"')));
    const re = /<details class="fold"( open)?>|<\/details>|<div class="facet-row" role="group" aria-label="([^"]*)">((?:(?!<\/div>)[\s\S])*?data-group="([^"]+)")?/g;
    const stack = [], out = [];
    let m;
    while ((m = re.exec(top))) {
      if (m[0].indexOf('<details') === 0) stack.push(!!m[1]);
      else if (m[0] === '</details>') stack.pop();
      else out.push({ group: m[4] || m[2], open: stack.every(Boolean) });
    }
    return out;
  };
  const openRows = (rows) => rows.filter((r) => r.open).length;
  let buttons = 0, compact = 0, rowsRead = 0, worst = 0, plainWorst = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const plainOf = new Map();
    for (const d of store.domains()) {
      const page = html(TP, { domain: d.code }, { n: '100000' });
      const nav = /<nav class="cluster" aria-label="Entries on this subject">([\s\S]*?)<\/nav>/.exec(page);
      if (nav) {
        const re = /href="#\/browse\/([a-z-]+)([^"]*)"[^>]*>(?:(?!<\/a>)[\s\S])*?· ([\d,]+)/g;
        let m, any = false;
        while ((m = re.exec(nav[1]))) {
          any = true; buttons++;
          const type = m[1], qs = m[2].replace(/&amp;/g, '&'), n = Number(m[3].replace(/,/g, ''));
          if (qs.indexOf('subject=' + d.code) < 0) { fail('subject lists: the ' + type + ' button on ' + d.code + ' leads to the whole list [' + st.name + ']'); continue; }
          const want = store.entities(type).filter((e) => !e.isStub && e.domain === d.code).length;
          if (want !== n) fail('subject lists: the ' + type + ' button on ' + d.code + ' says ' + n + ', the subject has ' + want + ' [' + st.name + ']');
          const list = html(BP, { type: type }, { subject: d.code, n: '100000' });
          if (!/Clear filters/.test(list)) fail('subject lists: the ' + type + ' list on ' + d.code + ' offers no "Clear filters" [' + st.name + ']');
          if (!/data-act="facet"[^>]*data-group="subject"|data-group="subject"[^>]*data-act="facet"/.test(list) && list.indexOf('>Subject<') < 0) fail('subject lists: the ' + type + ' list on ' + d.code + ' does not say it is filtered by subject [' + st.name + ']');
          // UX-073: only the subject's row stands open of those the plain
          // list does not show open; every other row stands as it does on
          // the list without the subject.
          if (!plainOf.has(type)) plainOf.set(type, rowsOf(html(BP, { type: type }, { n: '100000' })));
          const plain = plainOf.get(type), rows = rowsOf(list);
          rowsRead += rows.length;
          const subj = rows.filter((r) => r.group === 'subject');
          if (!subj.length || !subj.every((r) => r.open)) fail('subject lists: the subject row on the ' + type + ' list on ' + d.code + ' does not stand open [' + st.name + ']');
          const was = new Map(plain.map((r) => [r.group, r.open]));
          rows.forEach((r) => {
            if (r.group === 'subject' || !r.open) return;
            if (!was.get(r.group)) fail('subject lists: the ' + r.group + ' row stands open on the ' + type + ' list on ' + d.code + ' but is folded on the plain list [' + st.name + ']');
          });
          worst = Math.max(worst, openRows(rows)); plainWorst = Math.max(plainWorst, openRows(plain));
        }
        if (!any) fail('subject lists: could not read the entries buttons on ' + d.code);
      }
      const arts = page.match(/<article class="dispute[\s\S]*?<\/article>/g) || [];
      arts.forEach((a) => {
        if (a.indexOf('prov-ev') < 0) return;
        compact++;
        if (a.indexOf('class="dpos"') >= 0) fail('subject lists: an argued question on ' + d.code + ' prints its positions in full where it links to its page [' + st.name + ']');
      });
    }
  }
  if (!buttons) fail('subject lists: no entries button was read, so the case cannot bite');
  if (!compact) fail('subject lists: no linked argued question on any subject page, so the compact line cannot bite');
  if (!rowsRead) fail('subject lists: no chip row was read on any subject list, so the fold check cannot bite');
  notes.push('subject lists: ' + buttons + ' entries button(s) and ' + compact + ' linked question(s) read at ' + STATES.length + ' position(s); ' + rowsRead + ' chip row(s) read; at most ' + worst + ' open row(s) above the first card on a subject list, ' + plainWorst + ' on a plain list');
})();

// The tile credits under Browse (D-078, D-091): one credit per tile picture,
// drawn from the same pictures; a held picture takes its credit with it,
// with no gap and no count. Each face in turn is held by force and the page
// drawn again.
caseOf(function frontTileCredits() {
  if (!VCA.views || !VCA.views.frontPage) return;
  const tileImgs = (html) => (html.match(/<span class="fp-tile-pic"><img [^>]*>/g) || []).length;
  const creditLine = (html) => { const m = /<p class="fp-credits">([\s\S]*?)<\/p>/.exec(html); return m ? m[1] : ''; };
  const creditCount = (line) => (line ? line.replace(/^Pictures: /, '').split('; ').length : 0);
  let checked = 0;
  for (const st of STATES) {
    try { st.setup(); } catch (err) { continue; }
    const day = '2026-01-01', ch = VCA.views.frontChoice(day), html = VCA.views.frontPage(day).html;
    const n = tileImgs(html), line = creditLine(html);
    if (n !== creditCount(line)) fail('front page: ' + n + ' tile picture(s) but ' + creditCount(line) + ' credit(s) [' + st.name + ']');
    if (/;\s*;|: ;|Pictures: \./.test(line)) fail('front page: a gap in the tile credit line [' + st.name + ']');
    const real = vis.image;
    Object.keys(ch.faces).forEach((t) => {
      const im = ch.faces[t];
      vis.image = function (x, o) { return x && x.key === im.key ? { open: false, linkOpen: false } : real.call(vis, x, o); };
      try {
        const h2 = VCA.views.frontPage(day).html, l2 = creditLine(h2);
        if (h2.indexOf(im.file) >= 0) fail('front page: the held face ' + im.file + ' is still drawn [' + st.name + ']');
        // Its credit goes too, unless another picture of the same entry, drawn in its place, shares the page.
        const sibling = (store.images() || []).some((o) => o.entity === im.entity && o.key !== im.key && h2.indexOf(o.file) >= 0);
        // Credits are told apart by their entry's name: one source page may serve several pictures.
        const named = VCA.ui.esc(vis.name(store.entity(im.entity))) + ': ';
        const entries = l2.replace(/^Pictures: /, '').split('; ');
        if (!sibling && entries.some((x) => x.indexOf(named) === 0)) fail('front page: the held face ' + im.key + ' still has its credit [' + st.name + ']');
        if (tileImgs(h2) !== creditCount(l2)) fail('front page: with ' + im.key + ' held, ' + tileImgs(h2) + ' tile picture(s) but ' + creditCount(l2) + ' credit(s) [' + st.name + ']');
        if (/;\s*;|: ;|Pictures: \./.test(l2)) fail('front page: a gap in the tile credit line with ' + im.key + ' held [' + st.name + ']');
        checked++;
      } finally { vis.image = real; }
    });
  }
  notes.push('front page: tile credits checked with each face held in turn, ' + checked + ' page(s)');
})();

/* ---------- a chapter's kind tabs and "Be more exact" (UX-082, UX-083) ----------
 * On the reader's own chapter, with and without each parameter: every kind
 * tab is a link that lands "here" (it changes the list under it, C6); with
 * "Find your exact place" open every kind tab keeps it open, and with a kind
 * chosen "Be more exact" keeps the kind. The chapter tabs lead to other
 * pages and carry no landing. */
caseOf(function chapterTabsKeep() {
  const r = routes.find((x) => x.pattern === '/chapter/:n');
  if (!r) { fail('chapter tabs: /chapter/:n missing'); return; }
  const unamp = (x) => x.replace(/&amp;/g, '&');
  const navs = (h) => [...h.matchAll(/<nav class="tabs"[^>]*>([\s\S]*?)<\/nav>/g)].map((m) => m[1]);
  const links = (x) => [...x.matchAll(/<a class="tab" href="([^"]*)"([^>]*)>/g)].map((m) => ({ href: unamp(m[1]), land: (/data-land="([^"]*)"/.exec(m[2]) || [])[1] || null }));
  let read = 0, tabsRead = 0, exactRead = 0;
  for (let n = 1; n <= 5; n++) {
    profile.reset(); profile.placeAt({ chapter: n });
    const base = String(r.handler({ n: String(n) }, {}).html);
    const ks = navs(base).find((x) => />Most useful</.test(x));
    if (!ks) continue;
    const kind = (links(ks).map((l) => (/[?&]kind=([^&]+)/.exec(l.href) || [])[1]).filter(Boolean))[0];
    [{}, { kind }, { exact: '1' }, { exact: '1', kind }].forEach((q) => {
      const h = String(r.handler({ n: String(n) }, q).html), where = ' (Chapter ' + n + ', ' + JSON.stringify(q) + ')';
      read++;
      const all = navs(h), kt = all.find((x) => />Most useful</.test(x));
      if (!kt) { fail('chapter tabs: no kind tabs' + where); return; }
      all.filter((x) => x !== kt).forEach((x) => links(x).forEach((l) => { if (l.land) fail('chapter tabs: ' + l.href + ' leads to another page and lands "' + l.land + '"' + where); }));
      links(kt).forEach((l) => {
        tabsRead++;
        if (l.land !== 'here') fail('chapter tabs: the kind tab ' + l.href + ' does not land "here"' + where);
        if (q.exact && !/[?&]exact=1\b/.test(l.href)) fail('chapter tabs: the kind tab ' + l.href + ' closes "Find your exact place"' + where);
        if (!q.exact && /[?&]exact=/.test(l.href)) fail('chapter tabs: the kind tab ' + l.href + ' opens "Find your exact place"' + where);
      });
      const exact = [...h.matchAll(/<a[^>]*href="([^"]*)"[^>]*>(?:<[^>]+>)*Be more exact/g)].map((m) => unamp(m[1]));
      if (q.exact) { if (exact.length) fail('chapter tabs: "Be more exact" shows with the exact place already open' + where); }
      else if (exact.length !== 1) fail('chapter tabs: ' + exact.length + ' "Be more exact" link(s) on the reader\'s own chapter' + where);
      else {
        exactRead++;
        if (!/[?&]exact=1\b/.test(exact[0])) fail('chapter tabs: "Be more exact" (' + exact[0] + ') does not open the exact place' + where);
        if (q.kind && exact[0].indexOf('kind=' + q.kind) < 0) fail('chapter tabs: "Be more exact" (' + exact[0] + ') drops the kind tab ' + q.kind + where);
        if (!q.kind && /[?&]kind=/.test(exact[0])) fail('chapter tabs: "Be more exact" (' + exact[0] + ') chooses a kind' + where);
      }
    });
  }
  profile.reset();
  if (!exactRead) fail('chapter tabs: no "Be more exact" was read');
  notes.push('chapter tabs: ' + read + ' render(s) of the reader\'s own chapter, ' + tabsRead + ' kind tab(s) read, ' + exactRead + ' "Be more exact" link(s)');
})();

/* ---------- a guide's held notes stand together ----------
   Held notes that follow one another in a guide's section are one veil, not
   one each, and the sentence about the reader's place is printed once a page.
   At every position, on every guide: the notes the rule holds are counted
   here from the rule itself, and the veils the page prints for them must add
   up to that count; no two such veils stand next to each other; a veil
   prints a count, known reason words, and no address but the two every veil
   has; and no address or control on the page carries a held note's key. The case must have met a run of two or more somewhere. */
caseOf(function guideVeilRules() {
  const R = routes.find((r) => r.pattern === '/guides/:key?');
  if (!R) { fail('guide veils: no guide route'); return; }
  const SAID = 'You have not said where you are in the story';
  const OWN = [VCA.href('page', 'start'), VCA.href('page', 'me')];
  let pages = 0, heldNotes = 0, printed = 0, joined = 0, saidOnce = 0;
  STATES.forEach((st) => {
    st.setup();
    store.guides().forEach((g) => {
      const at = 'guide veils [' + st.name + ']: ' + g.key;
      let h;
      try { h = String(R.handler({ key: g.key }, {}).html || ''); } catch (e) { fail(at + ' threw: ' + e.message); return; }
      pages++;
      const whole = /<h1[^>]*>A guide held back</.test(h);
      let expect = 0;
      if (!whole) {
        g.sections.forEach((s) => s.blocks.forEach((b) => {
          const c = b.kind === 'claim' && b.claim ? store.claim(b.claim) : null;
          if (!c) return;
          const v = vis.claim(c);
          if (v.open || (v.action && c.action)) return;
          expect++;
          // A held note is on the page as a count and nothing else: no address
          // and no control carries its key. (Its words are the leak hunt's to
          // read: the store hands this case a held note's text already redacted.)
          if (h.indexOf(VCA.ui.esc(c.key) + '"') >= 0) fail(at + ' prints the key of a note it holds, in an address or on a control');
        }));
      }
      heldNotes += expect;
      const veils = [...h.matchAll(/<div class="veil" role="note">[\s\S]*?<\/div><\/div>/g)].map((m) => {
        const scope = (/data-scope="([^"]*)"/.exec(m[0]) || [])[1] || '';
        const n = Number((/<b>(\d+) held back<\/b>/.exec(m[0]) || [])[1] || NaN);
        return { at: m.index, end: m.index + m[0].length, html: m[0], scope, n, run: /^guide-/.test(scope) };
      });
      let sum = 0;
      veils.forEach((v, i) => {
        if (!(v.n >= 1)) fail(at + ' prints a veil without a count');
        if (v.run) { sum += v.n; if (v.n > 1) joined++; }
        const next = veils[i + 1];
        if (v.run && next && next.run && next.at === v.end) fail(at + ' prints two veils for held notes next to each other: ' + v.n + ' and ' + next.n + ' (they stand as one)');
        [...v.html.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)].forEach((a) => { if (OWN.indexOf(a[1].replace(/&amp;/g, '&')) < 0) fail(at + ' has a veil with an address of its own: ' + a[1]); });
        const words = v.html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
          .replace(/Peek for this visit(Say where you are)?Change what I see$/, '')
          .replace('. ' + SAID + ', so the Almanac treats you as just starting it.', '');
        if (!/^\d+ held back(: \d+ [a-z ]+(, \d+ [a-z ]+)*)?$/.test(words)) fail(at + ' has a veil that says more than a count and its reasons: ' + JSON.stringify(words.slice(0, 120)));
      });
      printed += sum;
      if (!whole && sum !== expect) fail(at + ' holds ' + expect + ' note(s) by the rule and its veils count ' + sum);
      const said = h.split(SAID).length - 1;
      if (said > 1) fail(at + ' says ' + said + ' times that the reader has not given their place (once a page)');
      if (said === 1) saidOnce++;
    });
  });
  profile.reset();
  if (!pages) fail('guide veils: no guide was rendered, so the rule was not tested');
  if (!joined) fail('guide veils: no guide holds two notes in a row at any position, so the joining was not tested');
  if (!saidOnce) fail('guide veils: no guide page said that the reader has not given their place, so "once a page" was not tested');
  notes.push('guide veils: ' + pages + ' guide page(s) at ' + STATES.length + ' positions; ' + heldNotes + ' held note(s) by the rule, ' + printed + ' counted by the veils; ' + joined + ' veil(s) stand for two or more; the place sentence once on ' + saidOnce + ' page(s)');
})();

/* ---------- where a link leaves its reader ----------
   A link may carry data-land: "here" (the same page, drawn where the reader
   is) or the id of the element to land on. The router's rule is read from
   js/app.js and tried on the cases it must tell apart; then every rendered
   page, at five positions: the attribute stands only on a link the router
   reads (a plain "#" address, no act of its own), "here" only on a link to
   the page it is on, and an id is made from a place (letters, then numbers),
   never from a key, and is on the page the link leads to, at the same
   position.
   Then the other half (UX-089): every link that stays on its page with
   another query says where its reader lands, or an act takes it. Three
   kinds mean the top and are named: search's own links (a kind, a tag,
   another question), a step of setup (each step is a screen of its own),
   and the tab that is the page's own name, leading to its plain address.
   The addresses such links write are read one step on as well, so a link
   that only stands once a tab is pressed is asked the same. */
caseOf(function landRules() {
  const L = VCA.land && VCA.land.decide;
  if (typeof L !== 'function') { fail('landing: js/app.js does not expose the rule the router lands by'); return; }
  const t = (got, want, what) => { if (got !== want) fail('landing: ' + what + ' gives ' + JSON.stringify(got) + ', not ' + JSON.stringify(want)); };
  t(L({ hash: '#/chapter/3?kind=warning', land: 'here' }, '#/chapter/3?kind=warning', '/chapter/3'), 'here', 'a tab of the page the reader is on');
  t(L({ hash: '#/browse/location?kind=mini golf', land: 'here' }, '#/browse/location?kind=mini%20golf', '/browse/location'), 'here', 'the same address written two ways');
  t(L({ hash: '#/chapter/3?kind=warning', land: 'here' }, '#/chapter/4', '/chapter/3'), null, 'an instruction given for another address');
  t(L({ hash: '#/chapter/4', land: 'here' }, '#/chapter/4', '/chapter/3'), null, '"here" on a link to another page');
  t(L({ hash: '#/guides/a-guide', land: 'g-3' }, '#/guides/a-guide', '/guides'), 'g-3', 'a section of another page');
  t(L({ hash: '#/guides/a-guide', land: 'g-3' }, '#/guides/another', '/guides'), null, 'an id given for another address');
  t(L({ hash: '#/a', land: 'x" onclick="' }, '#/a', '/a'), null, 'a value that is not a name');
  t(L({ hash: '#/a', land: '' }, '#/a', '/a'), null, 'an empty value');
  t(L(null, '#/a', '/a'), null, 'no instruction');
  const pathOf = (r, params) => r.pattern.split('/').map((seg) => {
    const m = /^:(\w+)\??$/.exec(seg);
    return m ? (params[m[1]] === undefined || params[m[1]] === null ? null : encodeURIComponent(String(params[m[1]]))) : seg;
  }).filter((x) => x !== null).join('/') || '/';
  // open('#/stuck?see=x') → the page at that address, at the position that stands; null when no route takes it.
  const split = (hash) => {
    const h = String(hash).replace(/&amp;/g, '&').replace(/^#/, ''), i = h.indexOf('?'), q = {};
    if (i >= 0) h.slice(i + 1).split('&').filter(Boolean).forEach((kv) => { const j = kv.indexOf('='); q[decodeURIComponent(j < 0 ? kv : kv.slice(0, j))] = decodeURIComponent((j < 0 ? '' : kv.slice(j + 1)).replace(/\+/g, ' ')); });
    return { path: decodeURIComponent(i >= 0 ? h.slice(0, i) : h).replace(/\/+$/, '') || '/', q };
  };
  const open = (hash) => {
    const a = split(hash), parts = a.path.split('/').filter(Boolean);
    for (const r of routes) {
      const pp = r.pattern.split('/').filter(Boolean), params = {}; let ok = parts.length <= pp.length;
      for (let i = 0; ok && i < pp.length; i++) {
        const seg = pp[i], name = seg.replace(/^:|\?$/g, '');
        if (seg[0] === ':') { if (parts[i] === undefined) ok = /\?$/.test(seg); else params[name] = parts[i]; }
        else ok = seg === parts[i];
      }
      if (!ok) continue;
      try { const o = r.handler(params, a.q); return String((o && o.html) || ''); } catch (err) { return null; }
    }
    return null;
  };
  // Search's own links mean the top: the answer starts under the box. A step of setup is a screen of its own.
  const TOP = { '/search': { kind: 1, tag: 1, q: 1 }, '/start': { step: 1 } };
  const sameQ = (x, y) => { const k = Object.keys(Object.assign({}, x, y)); return k.every((n) => x[n] === y[n]); };
  let pages = 0, links = 0, here = 0, ids = 0, led = 0, stay = 0, stayLand = 0, stayAct = 0, stayTop = 0, stayOwn = 0, onward = 0;
  const said = {};
  // The links of one page that stay on it with another query; returns the addresses they write.
  const staying = (html, ownPath, ownQ, pattern, where) => {
    const wrote = [];
    [...html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/a>/g)].forEach((m) => {
      const href = (/\shref="#([^"]*)"/.exec(' ' + m[1]) || [])[1];
      if (href === undefined) return;
      const to = split(href);
      if (to.path !== ownPath || sameQ(to.q, ownQ)) return;
      stay++;
      wrote.push(href);
      if (/\sdata-land="/.test(' ' + m[1])) { stayLand++; return; }
      if (/\sdata-act="/.test(' ' + m[1])) { stayAct++; return; }
      const changed = Object.keys(Object.assign({}, to.q, ownQ)).filter((k) => to.q[k] !== ownQ[k]).sort();
      if (TOP[pattern] && changed.every((k) => TOP[pattern][k])) { stayTop++; return; }
      // The tab that is the page's own name, leading to its plain address: the page from its start.
      if (/\saria-current="page"/.test(' ' + m[1]) && !Object.keys(to.q).length) { stayOwn++; return; }
      const key = pattern + ' ' + changed.join('+');
      if (said[key]) return;
      said[key] = true;
      fail('landing ' + where + ': the link "' + m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) + '" to #' + href.slice(0, 80).replace(/&amp;/g, '&') + ' stays on its page (it changes ' + changed.join(', ') + ') and says nothing about where its reader lands: the page is drawn from its top');
    });
    return wrote;
  };
  const seenOnward = {};
  eachRender((r, params, html, st) => {
    pages++;
    const own = pathOf(r, params);
    const ownPath = decodeURIComponent(own).replace(/\/+$/, '') || '/';
    staying(html, ownPath, {}, r.pattern, '[' + st.name + '] ' + own).forEach((href) => {
      const k = st.name + ' ' + href;
      if (seenOnward[k]) return;
      seenOnward[k] = true;
      const h2 = open('#' + href);
      if (h2 === null) return;
      onward++;
      staying(h2, ownPath, split(href).q, r.pattern, '[' + st.name + '] ' + href.slice(0, 80));
    });
    [...html.matchAll(/<([a-zA-Z][\w-]*)\b((?:"[^"]*"|'[^']*'|[^>"'])*)\sdata-land="([^"]*)"((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)].forEach((m) => {
      links++;
      const at = 'landing [' + st.name + ']: ' + own + ' data-land="' + m[3] + '"', attrs = m[2] + ' ' + m[4];
      const href = (/\shref="([^"]*)"/.exec(' ' + attrs) || [])[1];
      if (m[1].toLowerCase() !== 'a' || !href || href.charAt(0) !== '#') { fail(at + ' is not on a link to a page of the site: the router does not read it'); return; }
      if (/\sdata-act="/.test(' ' + attrs)) { fail(at + ' is on a link with an act of its own: the act decides, the router does not read it'); return; }
      const to = decodeURIComponent(href.slice(1).split('?')[0].replace(/&amp;/g, '&')).replace(/\/+$/, '') || '/';
      if (m[3] === 'here') {
        here++;
        if (to !== decodeURIComponent(own)) fail(at + ' leads to ' + to + ': "here" holds only on the page the reader is on');
      } else {
        ids++;
        if (!/^[a-z]+(-\d+)+$/.test(m[3])) { fail(at + ' is not an id made from a place (letters, then numbers)'); return; }
        const dest = open(href);
        if (dest === null) { fail(at + ' leads to ' + to + ', which no route takes'); return; }
        led++;
        if (dest.indexOf(' id="' + m[3] + '"') < 0) fail(at + ' names an element the page it leads to (#' + href.slice(1, 80).replace(/&amp;/g, '&') + ') does not have');
      }
    });
  });
  if (!pages) fail('landing: no page was rendered, so the links were not read');
  if (!stay || !onward) fail('landing: no link that stays on its page was read (' + stay + '), or none of the addresses they write (' + onward + '): the second half was not tested');
  if (!stayTop || !stayOwn) fail('landing: no link of search\'s or of setup\'s was read as meaning the top (' + stayTop + '), or no tab that is the page\'s own name (' + stayOwn + '): the named kinds were not tested');
  notes.push('landing: the router\'s rule tried on 9 cases; ' + pages + ' render(s) read at ' + walkStates().length + ' positions, ' + links + ' link(s) carry data-land (' + here + ' "here", ' + ids + ' by id, ' + led + ' id(s) found on the page led to)');
  notes.push('landing: ' + stay + ' link(s) stay on their page with another query, on the pages and on ' + onward + ' address(es) they write: ' + stayLand + ' say where the reader lands, ' + stayAct + ' are taken by an act, ' + stayTop + ' are search\'s or a step of setup and mean the top, ' + stayOwn + ' are the page\'s own tab');
})();

/* ---------- the lab before its engine, and its raw rows ----------
   An example chosen before the engine is loaded is named as waiting, with
   its SQL, at every phase but ready, and never when none was chosen. Raw
   rows (a table's first rows, a query's result) are printed in both forms:
   a table in the box that scrolls sideways and one line a row, each line the
   row's key; "Hide the rows" stands above them as well as below. */
caseOf(function labStates() {
  const R = routes.find((r) => r.pattern === '/lab'), L = VCA.lab;
  if (!R || !L || typeof L.state !== 'function' || !VCA.ui) { fail('lab states: no lab page, or it does not expose its state'); return; }
  const s = L.state(), keep = Object.assign({}, s), esc = VCA.ui.esc;
  const page = (q) => String(R.handler({}, q || {}).html || '');
  const count = (h, re) => (h.match(re) || []).length;
  let waits = 0, rowsRead = 0;
  try {
    profile.reset();
    Object.assign(s, { phase: 'idle', sql: '', example: null, result: null, pending: null, previews: {}, ack: false });
    if (/Waiting for the engine:/.test(page())) fail('lab states: says an example is waiting when none was chosen');
    L.examples.forEach((ex, i) => {
      s.sql = ex.sql; s.example = i;
      ['idle', 'loading', 'failed'].forEach((ph) => {
        s.phase = ph;
        const h = page(), at = 'lab states: "' + ex.title + '" chosen while the engine is ' + ph;
        waits++;
        if (h.indexOf('Waiting for the engine: ' + esc(ex.title)) < 0) fail(at + ' is not named as waiting');
        if (h.indexOf(esc(ex.sql)) < 0) fail(at + ' does not show its SQL');
        if (count(h, /data-act="lab-example"/g) !== L.examples.length - 1) fail(at + ': the waiting example still offers to be put in the box, or another has lost its button');
        if (count(h, /data-act="lab-clear"/g) !== 1) fail(at + ' cannot be taken out again');
      });
      s.phase = 'ready';
      const hr = page();
      if (/Waiting for the engine:/.test(hr)) fail('lab states: "' + ex.title + '" is still said to be waiting once the engine is ready');
      if (hr.indexOf(esc(ex.sql)) < 0) fail('lab states: "' + ex.title + '" is not in the query box once the engine is ready');
    });
    // Raw rows: a table with a key column, and one without (a join table).
    const KBT = (win.VCA_KB || {}).tables || {};
    const withKey = Object.keys(KBT).find((n) => KBT[n].cols.indexOf('key') >= 0 && KBT[n].rows.length >= 20 && KBT[n].cols.length >= 6);
    const noName = Object.keys(KBT).find((n) => !['key', 'name', 'label', 'title', 'code', 'slug'].some((c) => KBT[n].cols.indexOf(c) >= 0) && KBT[n].rows.length >= 2);
    if (!withKey || !noName) { fail('lab states: no table with a key column and twenty rows, or none without a name column: the rows were not read'); return; }
    Object.assign(s, { phase: 'idle', sql: '', example: null, result: null, ack: true });
    [withKey, noName].forEach((name) => {
      s.previews = {}; s.previews[name] = true;
      const h = page({ t: name }), T = KBT[name], n = Math.min(20, T.rows.length), at = 'lab states: the first rows of ' + name;
      const box = /<div class="lab-rows">[\s\S]*?<div class="lab-rows-narrow">[\s\S]*?<\/details><\/div><\/div>/.exec(h);
      if (!box) { fail(at + ' are not in the box that scrolls sideways with a line for each row'); return; }
      rowsRead += n;
      if (count(box[0], /<details class="lab-row">/g) !== n) fail(at + ': ' + count(box[0], /<details class="lab-row">/g) + ' line(s) for ' + n + ' row(s)');
      if (count(box[0].split('<div class="lab-rows-narrow">')[0], /<tr>/g) !== n + 1) fail(at + ': the table in the box has ' + (count(box[0].split('<div class="lab-rows-narrow">')[0], /<tr>/g) - 1) + ' row(s), not ' + n);
      const sums = [...box[0].matchAll(/<summary><span class="lab-row-key">([\s\S]*?)<\/span><\/summary>/g)].map((m) => m[1]);
      if (name === withKey) {
        const k = T.cols.indexOf('key');
        T.rows.slice(0, n).forEach((r, i) => { if (sums[i] !== esc(String(r[k]))) fail(at + ': line ' + (i + 1) + ' reads ' + JSON.stringify(sums[i]) + ', not the row\'s key'); });
      } else if (sums.some((x) => x.indexOf(esc(T.cols[0])) < 0 || x.indexOf(esc(T.cols[1] || T.cols[0])) < 0)) fail(at + ': a line of a table with no key does not name its first two columns');
      const hides = [...h.matchAll(/data-act="lab-preview"[^>]*>[\s\S]*?Hide the rows/g)].map((m) => m.index);
      if (hides.length !== 2 || !(hides[0] < box.index && hides[1] > box.index)) fail(at + ': "Hide the rows" does not stand both above and below them');
    });
    // A query's result is drawn by the same component.
    Object.assign(s, { phase: 'ready', sql: 'SELECT 1', result: { cols: ['n', 'key'], rows: [[1, 'a.b'], [2, 'c.d']], total: 2, capped: false, ms: 1 }, previews: {} });
    const hq = page();
    if (count(hq, /<details class="lab-row">/g) !== 2 || hq.indexOf('<div class="lab-rows-wide"') < 0) fail('lab states: a query\'s result is not drawn in the box with a line for each row');
    rowsRead += 2;
  } finally {
    Object.keys(s).forEach((k) => { if (!(k in keep)) delete s[k]; });
    Object.assign(s, keep);
  }
  notes.push('lab states: ' + waits + ' waiting state(s) read over ' + L.examples.length + ' examples; ' + rowsRead + ' raw row(s) read in both forms');
})();

// UX-106: the console's "I understand" and what it let through belong to
// the profile it was given under. After a reset, a restore or "Undo the
// restore" here, or a reset or a restore in another tab, the console is as a
// fresh visit finds it: no answer, no result, no rows open, nothing waiting,
// an empty box; the engine and its phase stay. A tick, a move or a limit,
// here or in the other tab, forgets nothing. The engine is not loaded: the
// state is set as the engine would leave it. The other tab is a second
// context over the same storage, as in otherTabRules.
caseOf(function labForgetRules() {
  const R = routes.find((r) => r.pattern === '/lab'), L = VCA.lab, A = VCA._acts, K = 'vca-profile';
  if (!R || !L || typeof L.state !== 'function' || !VCA.ui || !A['me-import'] || !A['me-import-undo'] || !A.advance || !(WIN_ON.storage || []).length) { fail('lab forget: the lab, its state, an act or the storage listener is missing'); return; }
  const s = L.state(), keep = Object.assign({}, s);
  const KBT = (win.VCA_KB || {}).tables || {};
  const tbl = Object.keys(KBT).find((n) => KBT[n].cols.indexOf('key') >= 0 && KBT[n].rows.length >= 3);
  if (!tbl) { fail('lab forget: no table with a key and three rows to open'); return; }
  const page = (q) => String(R.handler({}, q || {}).html || '');
  const rowsIn = (h) => (h.match(/<details class="lab-row">/g) || []).length;
  const SQL = 'SELECT 7 AS lab_forget_marker';
  const ENGINE = { SQL: { engine: 1 }, db: { db: 1 }, info: { version: 'x', tables: 1, views: 1, rows: 1, ms: 1, fk: 0, fkTables: [], rejected: 0, rejectedIn: [] } };
  // Tab B: the scripts up to js/profile.js over the same storage.
  const bw = {}, bOn = {};
  WIN_BASE.forEach((k) => { bw[k] = win[k]; });
  bw.addEventListener = (t, fn) => { (bOn[t] = bOn[t] || []).push(fn); };
  bw.window = bw; bw.self = bw; bw.globalThis = bw;
  const bc = vm.createContext(bw), order0 = scriptOrder();
  for (const rel of order0.slice(0, order0.findIndex((r) => /(^|\/)profile\.js$/.test(r)) + 1)) vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), bc, { filename: 'tab B: ' + rel });
  const B = bw.VCA;
  const event = (oldValue) => ({ key: K, oldValue, newValue: storage[K] === undefined ? null : storage[K], storageArea: win.localStorage, url: 'http://localhost/' });
  const inB = (fn) => {
    (bOn.storage || []).forEach((h) => h(event(null)));
    const old = storage[K] === undefined ? null : storage[K];
    fn(B);
    if ((storage[K] === undefined ? null : storage[K]) === old) { fail('lab forget: tab B\'s step wrote nothing, so the case cannot bite'); return false; }
    WIN_ON.storage.forEach((h) => h(event(old)));
    return true;
  };
  const kp = { sheet: VCA.sheet, toast: VCA.toast, rerender: VCA.rerender, go: VCA.go, get: win.document.getElementById };
  let pasted = '';
  VCA.sheet = { open: () => {}, close: () => {}, isOpen: () => false, body: () => null };
  VCA.toast = () => {}; VCA.rerender = () => {}; VCA.go = () => {};
  win.document.getElementById = (id) => (id === 'me-import-text' ? { value: pasted } : null);
  const keys = VCA.views.trackedItems().map((it) => it.key);
  let forgot = 0, keptN = 0, phases = 0;
  // What the engine leaves once the reader has answered, run a query and opened a table.
  const answer = (phase) => {
    Object.assign(s, ENGINE, { phase, progress: '', error: null, ack: true, pending: { kind: 'preview', value: tbl }, previews: { [tbl]: true }, sql: SQL, example: 0,
      result: { cols: ['n', 'key'], rows: [[1, 'lab.forget-a'], [2, 'lab.forget-b']], total: 2, capped: false, ms: 1 } });
  };
  // A fresh visit with the engine as it stands.
  const freshPages = (phase) => {
    const was = Object.assign({}, s);
    Object.assign(s, ENGINE, { phase, progress: '', error: null, ack: false, pending: null, previews: {}, sql: '', example: null, result: null });
    const out = { console: page(), table: page({ t: tbl }) };
    Object.assign(s, was);
    return out;
  };
  try {
    profile.reset(); profile.placeAt({ chapter: 2 });
    pasted = profile.exportText();
    const REPLACE = [
      ['a reset here', () => { profile.reset(); return true; }],
      ['a restore here', () => profile.importText(pasted).ok && profile.get().chapter === 2],
      ['"Undo the restore" here', null],
      ['a reset in another tab', () => inB((b) => b.profile.reset())],
      ['a restore in another tab', () => inB((b) => { if (!b.profile.importText(pasted).ok) fail('lab forget: tab B could not restore the backup'); })]
    ];
    REPLACE.forEach(([how, step]) => {
      ['ready', 'loading'].forEach((phase) => {
        if (!step) {
          // A restore made in the page, then its undo.
          profile.reset(); profile.placeAt({ chapter: 1 });
          A['me-import'](null, {}, {});
        } else { profile.reset(); profile.placeAt({ chapter: 3 }); }
        answer(phase);
        if (phase === 'ready' && (rowsIn(page()) !== 2 || rowsIn(page({ t: tbl })) < 3 || page().indexOf(SQL) < 0)) { fail('lab forget: the result, the open rows or the box\'s text are not on the page before ' + how + ', so the case cannot bite'); return; }
        const ok = step ? step() : (A['me-import-undo'](), profile.get().chapter === 1);
        if (!ok) { fail('lab forget: ' + how + ' did not happen'); return; }
        const at = 'lab forget: after ' + how + ' (engine ' + phase + ')';
        if (s.ack) fail(at + ' "I understand" still stands');
        if (s.result) fail(at + ' the last result is still kept');
        if (Object.keys(s.previews || {}).length) fail(at + ' the table\'s rows are still open');
        if (s.pending) fail(at + ' a press still waits for the answer');
        if (s.sql || s.example !== null) fail(at + ' the box still holds the last query or example');
        if (s.phase !== phase || s.SQL !== ENGINE.SQL || s.db !== ENGINE.db || s.info !== ENGINE.info) fail(at + ' the engine or its phase was dropped');
        else phases++;
        const want = freshPages(phase), got = { console: page(), table: page({ t: tbl }) };
        if (got.console !== want.console || got.table !== want.table) fail(at + ' the lab does not render as a fresh visit finds it' + (rowsIn(got.console) + rowsIn(got.table) ? ' (it draws raw rows)' : ''));
        if (phase === 'ready' && got.console.indexOf('You will be asked once before any rows are shown') < 0) fail(at + ' the lab does not say it will ask again');
        forgot++;
      });
    });
    // Ordinary changes, here and in the other tab, forget nothing.
    profile.reset(); profile.placeAt({ chapter: 1 });
    const SAME = [
      ['a tick here', () => { VCA.track.set(keys[0], 'done'); return true; }],
      ['a move here', () => { A.advance(null, {}, {}); return true; }],
      ['a limit here', () => { profile.set({ ceiling: 0 }); return true; }],
      ['a tick in another tab', () => inB((b) => b.track.set(keys[0], 'missed'))],
      ['a move in another tab', () => inB((b) => b.profile.placeAt({ chapter: 2 }))],
      ['a limit in another tab', () => inB((b) => b.profile.set({ ceiling: 2 }))]
    ];
    SAME.forEach(([how, step]) => {
      answer('ready');
      const before = { console: page(), table: page({ t: tbl }) };
      if (!step()) return;
      const at = 'lab forget: after ' + how;
      if (!s.ack || !s.result || !s.previews[tbl] || s.sql !== SQL || s.example !== 0 || !s.pending || s.phase !== 'ready') fail(at + ' the console forgot what the reader answered, ran or opened');
      else keptN++;
      if (rowsIn(page()) !== 2 || page({ t: tbl }) !== before.table) fail(at + ' the result or the open rows are no longer drawn');
    });
  } finally {
    VCA.sheet = kp.sheet; VCA.toast = kp.toast; VCA.rerender = kp.rerender; VCA.go = kp.go; win.document.getElementById = kp.get;
    profile.reset();
    Object.keys(s).forEach((k) => { if (!(k in keep)) delete s[k]; });
    Object.assign(s, keep);
  }
  if (forgot < 10 || keptN < 6 || phases < 10) fail('lab forget: ground too small (' + forgot + ' replacement(s), ' + keptN + ' ordinary change(s), ' + phases + ' engine phase(s) kept)');
  notes.push('lab forget: after ' + forgot + ' replacement(s) (a reset, a restore and its undo here, a reset and a restore in a second tab, with the engine ready and loading) the console is as a fresh visit finds it and the engine stays; after ' + keptN + ' tick(s), move(s) and limit(s) here and there it forgets nothing');
})();

// UX-108: a protected span spares only what lies inside it. A held name that
// wholly holds a protected name and is longer than it ("<bank> <open
// region>", where the region's name holds a held one) is redacted whole, and
// the hunt reads it; an open name that holds a held one still prints whole
// and is not flagged. At each early position, for every such name the data
// has: a sentence that names it, the hunt over it printed raw (what the old
// guard printed) and as the engine prints it; and an open note's page with
// the sentence in place of its text.
caseOf(function guardWrapRules() {
  const vis = VCA.vis, rNote = routes.find((r) => r.pattern === '/c/:key');
  if (!vis.protectedNames || !vis.heldNames || !rNote) { fail('guard wrap: protectedNames, heldNames or the note page is missing'); return; }
  const fold = (s) => String(s).toLowerCase();
  // Plain HTML, as a page would carry text the redactor never saw (ui.esc redacts).
  const html = (s) => '<p>' + String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</p>';
  const word = (inner, outer) => fold(outer).indexOf(fold(inner)) >= 0 && new RegExp('(^|[^\\p{L}\\p{N}])' + inner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'iu').test(outer);
  // The open names at this position, by their lower case.
  let openBy = null;
  const openNameOf = (lc) => {
    if (!openBy) {
      openBy = new Map();
      store.entities().forEach((e) => { if (vis.entity(e).open) [e.name].concat(e.aliases || []).forEach((n) => { if (n && !openBy.has(fold(n))) openBy.set(fold(n), n); }); });
    }
    return openBy.get(lc) || null;
  };
  const feng = store.entity('mission:feng-shui');
  const POS = [
    ['Feng Shui', () => profile.placeAt({ mission: feng ? feng.key : null })],
    ['not started', () => profile.placeAt({ stage: 'before' })],
    ['not started, ceiling 0', () => { profile.placeAt({ stage: 'before' }); profile.set({ ceiling: 0 }); }]
  ];
  let wrapped = 0, kept = 0, pages = 0, atFeng = 0;
  try {
    POS.forEach(([nm, place]) => {
      profile.reset(); place(); openBy = null;
      const prot = vis.protectedNames().map(fold), held = vis.heldNames(), hs = huntSetup(VCA);
      // Held names that wholly hold a protected one.
      held.filter((h) => prot.some((p) => p.length < h.name.length && word(p, h.name))).forEach((h) => {
        const s = 'Robbing ' + h.name + ' pays well.', r = vis.redact(s), at = 'guard wrap [' + nm + ']: ' + h.key + (h.alias ? ' (an alias)' : '');
        wrapped++; if (nm === 'Feng Shui') atFeng++;
        if (fold(r).indexOf(fold(h.name)) >= 0) fail(at + ': a sentence that names it still prints it');
        if (!huntPage(hs, html(s), '', null, []).some((f) => f.kind === 'text' && f.key === h.key)) fail(at + ': the hunt does not read it printed whole');
        if (huntPage(hs, html(r), '', null, []).some((f) => f.key === h.key)) fail(at + ': the hunt flags the sentence as the engine prints it');
      });
      // Open names that hold a held one: still printed whole, not flagged.
      prot.forEach((p) => {
        const inner = held.filter((h) => fold(h.name) !== p && word(h.name, p));
        if (!inner.length) return;
        const n = openNameOf(p);
        if (!n) return;
        const s = 'Near ' + n + ' today.';
        kept++;
        if (vis.redact(s) !== s) fail('guard wrap [' + nm + ']: the open name ' + JSON.stringify(n) + ' that holds a held one is no longer printed whole');
        if (huntPage(hs, html(s), '', null, []).some((f) => inner.some((h) => h.key === f.key))) fail('guard wrap [' + nm + ']: the hunt flags the held name inside the open name ' + JSON.stringify(n));
      });
    });
    // An open note's page, its text a sentence that names a held bank.
    profile.reset(); POS[0][1]();
    const hs = huntSetup(VCA), prot = vis.protectedNames().map(fold);
    const h = vis.heldNames().find((x) => !x.alias && x.type === 'location' && prot.some((p) => p.length < x.name.length && word(p, x.name)));
    const c = h && store.claims().find((x) => vis.claim(x).open && !x.detail && !x.action);
    if (!h || !c) fail('guard wrap: no held place wraps a protected name at Feng Shui, or no open note to plant it in, so the case cannot bite');
    else {
      const was = c.text;
      try {
        c.text = 'Robbing ' + h.name + ' pays well.';
        profile.set({});
        const page = String(rNote.handler({ key: c.key }, {}).html);
        pages++;
        if (fold(huntText(page)).indexOf(fold(h.name)) >= 0) fail('guard wrap: a note page at Feng Shui prints the held place ' + h.key);
        if (huntPage(hs, page, '', null, [c.key]).some((f) => f.key === h.key)) fail('guard wrap: the hunt flags the held place on the note page as the engine prints it');
      } finally { c.text = was; profile.set({}); }
    }
  } finally { profile.reset(); }
  if (!feng || atFeng < 2 || !kept) fail('guard wrap: ground too small (' + atFeng + ' held name(s) wrapping a protected one at Feng Shui, ' + kept + ' open name(s) holding a held one)');
  notes.push('guard wrap: ' + wrapped + ' held name(s) wrapping a protected one at three early positions, each redacted whole and read by the hunt when printed raw; ' + kept + ' open name(s) that hold a held one still printed whole and not flagged; ' + pages + ' note page with a held bank planted');
})();

// The rule in a sentence at every position the gate reads (UX-108's second
// alias was first left whole at "not started", which the case above does not
// read at every limit). At each of the twelve positions: every held name and
// alias the rule holds, written into two sentences, no longer prints whole;
// every protected name (an open name that holds a held one), written into a
// sentence, prints whole. The names that wrap a protected one keep their own
// steps above. Failures name keys, never a held name.
caseOf(function heldSentenceRules() {
  const vis = VCA.vis;
  if (!vis.heldNames || !vis.protectedNames || !vis.redact) { fail('held sentence: heldNames, protectedNames or redact is missing'); return; }
  const FRAMES = [(n) => 'Then you meet ' + n + ' at the dock.', (n) => n + ' is where it starts, and the crew leaves ' + n + ' behind.'];
  const ALNUM = /[\p{L}\p{N}]/u;
  // Whole-word copies of n in t, case folded.
  const count = (t, n) => {
    t = String(t).toLowerCase(); n = String(n).toLowerCase();
    let k = 0;
    for (let i = t.indexOf(n); i >= 0; i = t.indexOf(n, i + 1)) if (!(i > 0 && ALNUM.test(t[i - 1])) && !ALNUM.test(t[i + n.length] || '')) k++;
    return k;
  };
  const left = new Map(), broken = new Map();
  let states = 0, withHeld = 0, asked = 0, sentences = 0, protAsked = 0, maxHeld = 0;
  try {
    STATES.forEach((st) => {
      st.setup(); states++;
      const held = vis.heldNames(), prot = vis.protectedNames();
      if (held.length) withHeld++;
      maxHeld = Math.max(maxHeld, held.length);
      held.forEach((h) => {
        asked++;
        FRAMES.forEach((f) => {
          sentences++;
          // More copies than the frame's own words hold: the name printed whole.
          if (count(vis.redact(f(h.name)), h.name) > count(f('\u0000'), h.name)) {
            const id = h.key + (h.alias ? ' (an alias)' : ' (its name)'), slot = left.get(id) || { n: 0, first: st.name };
            if (!slot.seen || slot.seen !== st.name) { slot.n++; slot.seen = st.name; }
            left.set(id, slot);
          }
        });
      });
      prot.forEach((p) => {
        protAsked++;
        const s = 'They drove out to ' + p + ' in the morning.';
        if (vis.redact(s) !== s) { const slot = broken.get(p) || { n: 0, first: st.name }; slot.n++; broken.set(p, slot); }
      });
    });
  } finally { profile.reset(); }
  left.forEach((v, id) => fail('held sentence: ' + id + ' still prints whole in a sentence at ' + v.n + ' position(s), first at ' + v.first));
  broken.forEach((v, p) => fail('held sentence: the protected name ' + JSON.stringify(p) + ' no longer prints whole at ' + v.n + ' position(s), first at ' + v.first));
  if (states !== STATES.length || withHeld < STATES.length - 2 || asked < 1000 || !protAsked) fail('held sentence: ground too small (' + states + ' position(s), ' + withHeld + ' with a held name, ' + asked + ' name(s) asked, ' + protAsked + ' protected name(s) asked)');
  notes.push('held sentence: at ' + states + ' position(s) (' + withHeld + ' with a held name, at most ' + maxHeld + '), ' + asked + ' held name(s) and alias(es) in ' + sentences + ' sentence(s), none printed whole; ' + protAsked + ' protected name(s) in a sentence, each printed whole');
})();

// UX-111: a stored or restored place is a pair that placeAt could have
// written; where the chapter (or stage) and the bookmark disagree, the
// earlier place wins. By restore and by the loader (another tab's write,
// read through the storage listener): for every chapter and every story
// mission as bookmark, the profile equals what placeAt gives for the earlier
// of the two (judged by the rule's own bookmarkOrder); "not started" with any
// bookmark is not started; a finish with any bookmark is the bookmark's
// place, its lifted limits not kept; the honest places (every mission, every
// chapter, the finish, not started) come through byte for byte; and the
// analyst's pair (Chapter 1 with a bookmark late in Chapter 5) holds as many
// names as an honest Chapter 1.
caseOf(function placePairRules() {
  const K = 'vca-profile', listeners = WIN_ON.storage || [];
  if (!listeners.length || !profile.importText || !VCA.vis.heldNames) { fail('place pair: the storage listener, importText or heldNames is missing'); return; }
  const enc = (o) => 'vca1.' + Buffer.from(JSON.stringify(o), 'utf8').toString('base64');
  const strip = (o) => { o = Object.assign({}, o); delete o.replaced; delete o.lastVisit; delete o.thisVisit; return JSON.stringify(o); };
  const viaRestore = (raw) => { const r = profile.importText(enc(raw)); return r.ok ? strip(profile.get()) : 'refused'; };
  const viaLoad = (raw) => { const old = storage[K]; storage[K] = JSON.stringify(raw); listeners.forEach((h) => h({ key: K, oldValue: old, newValue: storage[K], storageArea: win.localStorage })); return strip(profile.get()); };
  const story = store.missions().filter((m) => store.storyOrder(m) !== null).sort((a, b) => store.storyOrder(a) - store.storyOrder(b));
  const placed = (how) => { profile.reset(); how(); return { raw: JSON.parse(JSON.stringify(profile.get())), order: profile.bookmarkOrder(), held: VCA.vis.heldNames().length }; };
  let pairs = 0, honest = 0, mixed = 0, finishMixed = 0, beforeMixed = 0, analyst = null;
  try {
    const atCh = [1, 2, 3, 4, 5].map((c) => placed(() => profile.placeAt({ chapter: c })));
    const atM = story.map((m) => placed(() => profile.placeAt({ mission: m.key })));
    const fin = placed(() => profile.placeAt({ stage: 'finished' })), before = placed(() => profile.placeAt({ stage: 'before' }));
    const last = story[story.length - 1], finLast = placed(() => { profile.placeAt({ stage: 'finished' }); profile.placeAt({ mission: last.key }); });
    const check = (what, raw, want) => {
      pairs++;
      const r = viaRestore(raw), l = viaLoad(raw), w = strip(want.raw);
      if (r !== w) fail('place pair: restored, ' + what + ' became ' + r.slice(0, 160) + ', not ' + w.slice(0, 160));
      if (l !== w) fail('place pair: loaded, ' + what + ' became ' + l.slice(0, 160) + ', not ' + w.slice(0, 160));
    };
    // Every chapter with every story mission as bookmark.
    atCh.forEach((ch, ci) => atM.forEach((bm, mi) => {
      const raw = Object.assign({}, ch.raw, { bookmark: story[mi].key });
      const same = bm.raw.stage === ch.raw.stage && bm.raw.chapter === ch.raw.chapter;
      if (!same) mixed++;
      check('Chapter ' + (ci + 1) + ' with ' + story[mi].key, raw, same || bm.order <= ch.order ? bm : ch);
    }));
    // Not started with any bookmark, in any chapter: not started.
    story.forEach((m, i) => { if (i % 4) return; beforeMixed++; check('not started with ' + m.key, Object.assign({}, before.raw, { bookmark: m.key, chapter: 1 + (i % 5) }), before); });
    // A finish with any bookmark: the bookmark's place, the lift not kept; with the last mission, a finish placeAt writes.
    story.forEach((m, i) => { finishMixed++; check('finished with ' + m.key, Object.assign({}, fin.raw, { bookmark: m.key }), m === last ? finLast : atM[i]); });
    // A finish stored outside Chapter 5 with no bookmark: that chapter's start, the lift not kept.
    [1, 2, 3, 4].forEach((c) => { finishMixed++; check('finished in Chapter ' + c, Object.assign({}, fin.raw, { chapter: c }), atCh[c - 1]); });
    // A bookmark that is no story mission is dropped.
    const notStory = store.entities().find((e) => e.type !== 'mission') || {};
    check('Chapter 2 with a bookmark that is not a mission', Object.assign({}, atCh[1].raw, { bookmark: notStory.key || 'x:y' }), atCh[1]);
    check('Chapter 2 with a bookmark that does not exist', Object.assign({}, atCh[1].raw, { bookmark: 'mission:no-such-mission' }), atCh[1]);
    // The honest places, byte for byte, by the loader; by restore, all but the new mark.
    atCh.concat(atM, [fin, before, finLast]).forEach((h) => {
      honest++;
      const text = JSON.stringify(h.raw), old = storage[K];
      storage[K] = text;
      listeners.forEach((fn) => fn({ key: K, oldValue: old, newValue: text, storageArea: win.localStorage }));
      if (JSON.stringify(profile.get()) !== text) fail('place pair: the honest place ' + text.slice(0, 120) + ' is not loaded byte for byte');
      if (viaRestore(h.raw) !== strip(h.raw)) fail('place pair: the honest place ' + text.slice(0, 120) + ' is not restored as it was');
    });
    // The analyst's pair: Chapter 1 with a bookmark late in Chapter 5.
    const ch5 = story.filter((m) => (m.chapter || 1) === 5), late = ch5[ch5.length - 2];
    if (late) {
      profile.importText(enc(Object.assign({}, atCh[0].raw, { bookmark: late.key })));
      analyst = { held: VCA.vis.heldNames().length, honest: atCh[0].held };
      if (analyst.held !== analyst.honest) fail('place pair: Chapter 1 with a bookmark late in Chapter 5 holds ' + analyst.held + ' name(s), an honest Chapter 1 ' + analyst.honest);
    }
  } finally { profile.reset(); }
  if (story.length < 20 || !mixed || !analyst) fail('place pair: ground too small (' + story.length + ' story mission(s), ' + mixed + ' mixed pair(s), ' + (analyst ? 'the analyst\'s pair' : 'no late Chapter 5 mission') + ')');
  notes.push('place pair: ' + pairs + ' stored place(s), each restored and loaded (' + mixed + ' chapter-and-bookmark pairs that disagree, ' + beforeMixed + ' not started with a bookmark, ' + finishMixed + ' finishes with a bookmark or outside Chapter 5), each the earlier place placeAt writes; ' + honest + ' honest place(s) through byte for byte; the analyst\'s pair holds ' + (analyst ? analyst.held : '?') + ' name(s), as an honest Chapter 1');
})();

// UX-109: progress kept under a renamed key is carried to the key the store
// resolves it to, in the cleaning, without a write. For every redirect in
// the built data: a profile holding a tick under each old entry key and a
// saved and a dismissed note under each old note key is, restored or loaded,
// the profile holding them under the new keys, and draws the same You,
// Today and lists; holding both, the current key's answer stays and each
// note is listed once; a key that resolves to nothing is kept as stored and
// neither counted nor listed; and loading writes nothing.
caseOf(function renamedProgressRules() {
  const K = 'vca-profile', listeners = WIN_ON.storage || [], t = win.VCA_KB && win.VCA_KB.tables;
  const rMe = routes.find((r) => r.pattern === '/me'), rToday = routes.find((r) => r.pattern === '/today'), rTrack = routes.find((r) => r.pattern === '/track/:list');
  if (!listeners.length || !t || !rMe || !rToday || !rTrack) { fail('renamed progress: the storage listener, the export or a page is missing'); return; }
  const oldKeys = (name) => { const tb = t[name]; if (!tb) return []; const i = tb.cols.indexOf('old_key'); return tb.rows.map((r) => r[i]); };
  const ents = oldKeys('entity_redirect').map((o) => [o, store.entity(o)]).filter((x) => x[1] && x[1].key !== x[0]).map((x) => [x[0], x[1].key]);
  const claims = oldKeys('claim_redirect').map((o) => [o, store.claim(o)]).filter((x) => x[1] && x[1].key !== x[0]).map((x) => [x[0], x[1].key]);
  const enc = (o) => 'vca1.' + Buffer.from(JSON.stringify(o), 'utf8').toString('base64');
  const strip = (o) => { o = Object.assign({}, o); delete o.replaced; delete o.lastVisit; delete o.thisVisit; return JSON.stringify(o); };
  const load = (raw) => { const old = storage[K], text = JSON.stringify(raw); storage[K] = text; listeners.forEach((h) => h({ key: K, oldValue: old, newValue: text, storageArea: win.localStorage })); return text; };
  const uniq = (a) => a.filter((x, i) => a.indexOf(x) === i);
  const lists = uniq(store.checklists().filter((cl) => cl.items.some((it) => ents.some((x) => x[1] === it.tickKey))).map((cl) => cl.key));
  const pages = () => [rMe.handler({}, {}).html, rToday.handler({}, {}).html].concat(lists.map((k) => rTrack.handler({ list: k }, {}).html)).map(String);
  const POS = [['finished', () => profile.placeAt({ stage: 'finished' })], ['chapter 1 start', () => profile.placeAt({ chapter: 1 })]];
  let drawn = 0;
  try {
    POS.forEach(([nm, place]) => {
      profile.reset(); place();
      const base = JSON.parse(JSON.stringify(profile.get()));
      const make = (tk, ck) => Object.assign({}, base, { ticks: Object.fromEntries(ents.map((x) => [tk(x), 'done'])), stars: uniq(claims.map(ck)), dismissed: uniq(claims.map(ck)) });
      const OLD = make((x) => x[0], (x) => x[0]), NEW = make((x) => x[1], (x) => x[1]);
      profile.importText(enc(NEW)); const wantState = strip(profile.get()), want = pages();
      profile.importText(enc(OLD));
      if (strip(profile.get()) !== wantState) fail('renamed progress [' + nm + ']: restored under the old keys, the profile is not the one under the new keys');
      if (JSON.stringify(pages()) !== JSON.stringify(want)) fail('renamed progress [' + nm + ']: restored under the old keys, You, Today or a list draws differently');
      const text = load(OLD);
      if (strip(profile.get()) !== wantState) fail('renamed progress [' + nm + ']: loaded under the old keys, the profile is not the one under the new keys');
      if (JSON.stringify(pages()) !== JSON.stringify(want)) fail('renamed progress [' + nm + ']: loaded under the old keys, You, Today or a list draws differently');
      if (storage[K] !== text) fail('renamed progress [' + nm + ']: loading wrote the carried keys back');
      drawn += 2 * (2 + lists.length);
    });
    // Both keys held: the current key's answer stays, each note once.
    profile.reset(); profile.placeAt({ stage: 'finished' });
    const both = Object.assign(JSON.parse(JSON.stringify(profile.get())), {
      ticks: Object.fromEntries([].concat(ents.map((x) => [x[0], 'missed']), ents.map((x) => [x[1], 'done']))),
      stars: [].concat(claims.map((x) => x[0]), claims.map((x) => x[1])), dismissed: [].concat(claims.map((x) => x[1]), claims.map((x) => x[0]))
    });
    profile.importText(enc(both));
    const st = profile.get(), news = uniq(claims.map((x) => x[1]));
    if (ents.some((x) => st.ticks[x[1]] !== 'done' || x[0] in st.ticks)) fail('renamed progress: with both keys ticked, the old key\'s answer won or stayed behind');
    if (VCA.track.starred().length !== news.length || st.stars.length !== news.length || st.dismissed.length !== news.length) fail('renamed progress: with both keys saved, a note is listed twice (' + VCA.track.starred().length + ' saved, ' + news.length + ' notes)');
    if (news.some((k) => !VCA.track.isStarred(k) || !VCA.track.isDismissed(k))) fail('renamed progress: with both keys saved, a note does not read as saved and kept off Today');
    // A key that resolves to nothing: kept as stored, neither counted nor listed.
    const gone = Object.assign(JSON.parse(JSON.stringify(profile.get())), { ticks: { 'entity:no-such-entry': 'done' }, stars: ['no-such.note'], dismissed: ['no-such.note'] });
    profile.importText(enc(gone));
    const g = profile.get();
    if (g.ticks['entity:no-such-entry'] !== 'done' || g.stars[0] !== 'no-such.note' || g.dismissed[0] !== 'no-such.note') fail('renamed progress: a key that resolves to nothing was not kept as stored');
    if (VCA.track.starred().length || VCA.track.dismissed().length) fail('renamed progress: a note that does not exist is counted as saved or kept off Today');
    if (/Marked “Got it”/.test(String(rMe.handler({}, {}).html))) fail('renamed progress: You counts a note that does not exist as kept off Today');
  } finally { profile.reset(); }
  if (ents.length < 50 || claims.length < 50 || !drawn) fail('renamed progress: ground too small (' + ents.length + ' entry redirect(s), ' + claims.length + ' note redirect(s), ' + drawn + ' page(s) drawn)');
  const kinds = {}; ents.forEach((x) => { const k = x[1].split(':')[0]; kinds[k] = (kinds[k] || 0) + 1; });
  notes.push('renamed progress: ' + ents.length + ' entry redirect(s) as ticks (' + Object.keys(kinds).sort().map((k) => kinds[k] + ' ' + k).join(', ') + '), ' + claims.length + ' note redirect(s) as saved and dismissed notes; no list-row redirects exist; restored and loaded, each the profile under the new keys, ' + drawn + ' page(s) drawn alike over ' + lists.length + ' list(s); both keys held, once each; a key that resolves to nothing kept, not counted');
})();

// UX-110: Restore reads a backup that a mail program wrapped or that picked
// up spaces as the backup itself, and refuses an object that is not a
// profile without touching the stored one. For every honest place's backup,
// wrapped at 76 (line breaks and CR LF) and with spaces: the same stored
// profile as unwrapped. {} and three other programs' settings, bare and
// encoded: refused, saying so, the stored profile byte for byte as before.
// A damaged backup keeps the refusal it had.
caseOf(function backupTextRules() {
  const K = 'vca-profile';
  const enc = (o) => 'vca1.' + Buffer.from(JSON.stringify(o), 'utf8').toString('base64');
  const strip = (t) => { const o = JSON.parse(t); delete o.replaced; return JSON.stringify(o); };
  const wrap = (s, n, sep) => s.replace(new RegExp('(.{' + n + '})', 'g'), '$1' + sep);
  const story = store.missions().filter((m) => store.storyOrder(m) !== null);
  const keys = VCA.views.trackedItems().map((it) => it.key).slice(0, 2), claim = store.claims()[0];
  const PLACES = [() => profile.placeAt({ stage: 'before' }), () => profile.placeAt({ stage: 'finished' })]
    .concat([1, 2, 3, 4, 5].map((c) => () => profile.placeAt({ chapter: c })), story.map((m) => () => profile.placeAt({ mission: m.key })));
  const FOREIGN = [{}, { theme: 'blue', volume: 7, name: 'x' }, { set: 'yes', stage: 'level 3', ticks: [1, 2] }, { settings: { dark: true }, version: '2.1' }];
  let wrapped = 0, refused = 0;
  try {
    PLACES.forEach((place, i) => {
      profile.reset(); place();
      if (i % 3 === 0) { keys.forEach((k) => VCA.track.set(k, 'done')); if (claim) VCA.track.star(claim.key, true); }
      const text = profile.exportText();
      profile.reset();
      if (!profile.importText(text).ok) { fail('backup text: a backup the page wrote is refused'); return; }
      const want = strip(storage[K]);
      [['wrapped at 76', wrap(text, 76, '\n')], ['wrapped at 76 with CR LF', wrap(text, 76, '\r\n')], ['with spaces', wrap(text, 40, ' ') + ' \t'], ['a line break in the middle', text.slice(0, 30) + '\n' + text.slice(30)]].forEach(([how, t]) => {
        profile.reset(); wrapped++;
        const r = profile.importText(t);
        if (!r.ok || strip(storage[K]) !== want) fail('backup text: a backup ' + how + ' is ' + (r.ok ? 'restored to another profile' : 'refused (' + r.error + ')'));
      });
    });
    // Not a backup: refused, saying so, the profile untouched.
    profile.reset(); profile.placeAt({ chapter: 3 }); VCA.track.set(keys[0], 'missed');
    const before = storage[K];
    FOREIGN.forEach((o) => [JSON.stringify(o), enc(o)].forEach((t) => {
      refused++;
      const r = profile.importText(t);
      if (r.ok) fail('backup text: ' + JSON.stringify(o) + (t[0] === 'v' ? ', encoded,' : '') + ' is taken as a profile');
      else if (!/not an Almanac backup/.test(r.error || '')) fail('backup text: ' + JSON.stringify(o) + ' is refused with ' + JSON.stringify(r.error) + ', which does not say it is not a backup');
      if (storage[K] !== before) fail('backup text: refusing ' + JSON.stringify(o) + ' changed the stored profile');
    }));
    // A damaged backup keeps the refusal it had.
    const good = profile.exportText(), cut = profile.importText(good.slice(0, Math.floor(good.length / 2)));
    if (cut.ok || !/could not be read/.test(cut.error || '') || storage[K] !== before) fail('backup text: a backup cut short is not refused as it was, or the profile changed');
  } finally { profile.reset(); }
  if (wrapped < 100 || refused !== 8) fail('backup text: ground too small (' + wrapped + ' wrapped backup(s), ' + refused + ' foreign object(s))');
  notes.push('backup text: ' + wrapped + ' wrapped or spaced backup(s) of ' + PLACES.length + ' place(s), each restored to the same stored profile as unwrapped; ' + refused + ' other object(s) ({} and three foreign, bare and encoded) refused, the profile byte for byte as before; a backup cut short refused as before');
})();

const expected = ['/', '/today', '/start', '/me', '/before/:mission?', '/catch-up', '/chapter/:n', '/browse', '/browse/:type',
  '/e/:type/:slug', '/c/:key', '/topic/:domain', '/guides/:key?', '/track/:list?', '/pulse/:shelf?', '/disputes/:key?',
  '/changes/:run?', '/patches', '/search', '/sources/:key?', '/lab', '/about/:page?', '/glossary'];
const have = new Set(routes.map((r) => r.pattern));
// A route written as two patterns ('/guides' and '/guides/:key') is as good as one optional pattern.
expected.forEach((p) => {
  if (have.has(p)) return;
  const base = p.replace(/\/:[a-z]+\?$/, '');
  if (p !== base && have.has(base) && have.has(p.replace(/\?$/, ''))) return;
  fail('route missing from the blueprint table: ' + p);
});

/* ---------- the report ----------
 * This run's segments and what the report needs from this process; then, in
 * the gate's run, the merge of this one result and the report. A shard
 * writes its result for --merge instead. */
segBegin('end'); segClose();
const RESULT = {
  shard: RUN.shard, only: RUN.only,
  states: STATES.map((st) => st.name), plan: positionUnits(), cases: caseList(),
  maps: MAPS.map((m) => ({ name: m.name, cap: m.cap, dedup: m.dedup })),
  segments: SEG.filter((s) => s.label !== 'end').map((s) => ({ label: s.label, ran: s.ran, failures: s.failures, notes: s.notes, maps: s.maps, counters: s.counters, seconds: s.seconds })),
  meta: {
    routes: routes.length,
    otherUses: OTHER_USES.length, otherDistinct: new Set(OTHER_USES.map((u) => u.phrase)).size,
    otherStale: otherUsesStale().map((u) => ({ phrase: u.phrase, where: u.where })),
    kept: !!KEPT, ahead: AHEAD ? !!store.claim(AHEAD.key) : null, clip: CLIP ? !!store.claim(CLIP.key) : null,
    fix: FIX ? { key: FIX.key, taken: !!store.claim(FIX.key) } : null
  }
};
if (RUN.shard) {
  fs.writeFileSync(RUN.out, JSON.stringify(RESULT));
  const ran = RESULT.segments.filter((s) => s.ran && /^(pos|case):/.test(s.label));
  const renders = RESULT.segments.reduce((a, s) => a + (s.counters.calls || 0), 0);
  console.log('smoke: shard ' + RUN.shard.i + '/' + RUN.shard.n + ': ' + ran.filter((s) => s.label.startsWith('pos:')).length + ' route-table unit(s), ' +
    ran.filter((s) => s.label.startsWith('case:')).length + ' case(s), ' + renders + ' renders, ' + Math.round(RESULT.segments.reduce((a, s) => a + s.seconds, 0)) + ' s');
  process.exit(0);
}
finalReport(mergeResults([RESULT]));

// The shards' results in the order of one unsharded run: loading, the
// positions in order, then each case and the lines after it. Each position and
// each case must come from exactly one shard (or, with --only, none); what
// every shard does alike comes from shard 1, and the others must agree.
function mergeResults(parts) {
  const bad = [];
  const one = parts[0];
  if (!one) { console.error('smoke: nothing to merge'); process.exit(1); }
  const n = one.shard ? one.shard.n : 1;
  const seenShard = new Set();
  parts.forEach((p) => {
    if (JSON.stringify(p.states) !== JSON.stringify(one.states) || JSON.stringify(p.plan) !== JSON.stringify(one.plan) || JSON.stringify(p.cases) !== JSON.stringify(one.cases)) bad.push('shards disagree on the positions or the cases (were they run on the same files?)');
    const i = p.shard ? p.shard.i : 1;
    if ((p.shard ? p.shard.n : 1) !== n) bad.push('shards of different splits: ' + (p.shard ? p.shard.n : 1) + ' and ' + n);
    if (seenShard.has(i)) bad.push('shard ' + i + '/' + n + ' given twice');
    seenShard.add(i);
  });
  for (let i = 1; i <= n; i++) if (!seenShard.has(i)) bad.push('shard ' + i + '/' + n + ' is missing');
  const first = parts.find((p) => !p.shard || p.shard.i === 1) || one;
  const segsOf = (p, label) => p.segments.filter((s) => s.label === label);
  const order = ['load'].concat(one.plan, ['tail:pages'], ...one.cases.map((c) => ['case:' + c, 'tail:' + c]));
  const segs = [];
  order.forEach((label) => {
    if (/^(pos|case):/.test(label)) {
      const got = [];
      parts.forEach((p) => segsOf(p, label).forEach((s) => { if (s.ran) got.push(s); }));
      if (got.length > 1) bad.push(label.replace(':', ' ') + ' ran in ' + got.length + ' shards');
      if (!got.length && !one.only) bad.push(label.replace(':', ' ') + ' ran in no shard');
      got.slice(0, 1).forEach((s) => segs.push(s));
    } else {
      const mine = segsOf(first, label);
      const sig = (list) => JSON.stringify(list.map((s) => [s.failures, s.notes]));
      parts.forEach((p) => { if (p !== first && sig(segsOf(p, label)) !== sig(mine)) bad.push('shards disagree on what they all run (' + label + ')'); });
      mine.forEach((s) => segs.push(s));
    }
  });
  const R = { failures: [], notes: [], maps: {}, counters: {}, segments: segs, meta: first.meta, routes: first.meta.routes,
    positions: one.states.length, allPositions: one.plan.every((u) => segs.some((x) => x.label === u)),
    unmeasured: one.plan.concat(one.cases.map((c) => 'case:' + c)).filter((u) => UNIT_COST[u] === undefined).length,
    only: one.only, shards: parts.map((p) => ({ i: p.shard ? p.shard.i : 1, seconds: p.segments.reduce((a, s) => a + s.seconds, 0), renders: p.segments.reduce((a, s) => a + ((s.ran || !/^(pos|case):/.test(s.label)) && (p === first || !/^(load|tail:|end)/.test(s.label)) ? (s.counters.calls || 0) : 0), 0) })) };
  one.maps.forEach((m) => { R.maps[m.name] = new Map(); });
  segs.forEach((s) => {
    s.failures.forEach((f) => R.failures.push(f));
    s.notes.forEach((x) => R.notes.push(x));
    Object.keys(s.counters).forEach((k) => { R.counters[k] = (R.counters[k] || 0) + s.counters[k]; });
    one.maps.forEach((m) => (s.maps[m.name] || []).forEach(([key, values]) => {
      const map = R.maps[m.name];
      if (!map.has(key)) map.set(key, []);
      const list = map.get(key);
      values.forEach((v) => { if (list.length < m.cap && (!m.dedup || list.indexOf(v) < 0)) list.push(v); });
    }));
  });
  bad.forEach((b) => R.failures.push('shards: ' + b));
  return R;
}

// Everything that needs the whole run, then the report. The words are the
// ones the checks printed before the run could be split.
function finalReport(R) {
  const failures = R.failures, notes = R.notes, C = R.counters, M = R.meta;
  const fail = (msg) => failures.push(msg);
  for (let i = 0; i < notes.length; i++) {
    if (typeof notes[i] === 'string' && notes[i].indexOf(lateMark()) === 0) notes[i] = notes[i].slice(lateMark().length).replace(/\{(\w+)\}/g, (x, k) => String(C[k] || 0));
  }
  // The fixtures met on the route table: only a run of every position can say
  // one was never met.
  if (R.allPositions) {
    if (!M.kept || !C.kept) fail('kept fixture: the fixture title was never held, so the kept-name rule was not tested');
    if (!C.street) fail('street fixture: no held one-word mission at any position, so the street rule was not tested');
    else notes.push('street fixture: ' + C.street + ' held one-word mission(s) checked; a street keeps its name, the mission stays held');
    if (M.ahead !== null) {
      if (!M.ahead) fail('ahead fixture: the store did not take the fixture note');
      else if (!C.ahead) fail('ahead fixture: its action was never offered within the horizon, so the path was not tested');
      notes.push('ahead fixture: action offered within the horizon ' + (C.ahead || 0) + ' time(s); never past it');
    }
    if (M.clip !== null) {
      if (!M.clip) fail('clip fixture: the store did not take the fixture note');
      else if (!C.clipHeld) fail('clip fixture: no page drew the clipped title while the name was held, so the clip boundary was not tested');
      notes.push('clip fixture: clipped title drawn ' + (C.clipHeld || 0) + ' time(s) with the name held, ' + (C.clipOpen || 0) + ' with it open');
    }
    if (M.fix) {
      if (!M.fix.taken) fail('fixture: the store did not take the fixture note');
      else if (!C.fixAction) fail('fixture: the Changes page never showed the held note\'s action, so the held-with-an-action path was not tested');
      notes.push('fixture: ' + M.fix.key + ' held on ' + (C.fixHeld || 0) + ' renders; its action shown on the Changes page ' + (C.fixAction || 0) + ' time(s)');
    }
  } else notes.push('route-table fixtures (kept, street, ahead, clip, held note) not judged: not every position ran');
  (R.maps.pageFaults || new Map()).forEach((wheres, id) => {
    const [kind, state, what] = id.split('|');
    fail(kind + ' [' + state + ']: ' + what + ' at ' + wheres.join('; '));
  });
  (R.maps.leaks || new Map()).forEach((wheres, id) => {
    const [kind, state, name] = id.split('|');
    fail('spoiler leak [' + state + ']: held name "' + name + '" ' + (kind === 'address' ? 'spelled in an address' : kind === 'text' ? 'in page text' : 'in page text, read as another name but in no reviewed phrase of tools/other-name-uses.json') + ' at ' + wheres.join('; '));
  });
  (R.maps.wording || new Map()).forEach((examples, id) => {
    const [kind, state] = id.split('|');
    fail('redaction wording [' + state + ']: ' + kind + ': ' + examples.map((e) => '"' + e.slice(0, 160) + '"').join('; '));
  });
  if (C.pfPairs) notes.push('prefilter verify: ' + C.pfPairs + ' (page, name) pair(s) scanned in full, ' + (C.pfSkipped || 0) + ' of them ones the prefilter skips, ' + (C.pfNoKey || 0) + ' with no key (always scanned); a skipped one that matches fails the run');
  M.otherStale.forEach((u) => notes.push('other-name uses: "' + u.phrase + '" (' + u.where + ') no longer occurs in the data; take it out of tools/other-name-uses.json'));
  const other = Object.keys(C).filter((k) => /^other:/.test(k) && C[k] > 0);
  const otherSummary = 'other-name uses: ' + M.otherUses + ' reviewed phrase(s), ' + M.otherDistinct + ' distinct; ' +
    other.length + ' met by the leak hunt (' + other.reduce((a, k) => a + C[k], 0) + ' use(s)); ' + M.otherStale.length + ' no longer in the data';
  console.log('smoke: ' + M.routes + ' routes, ' + R.positions + ' reader positions, ' + (C.calls || 0) + ' renders');
  console.log('smoke: ' + otherSummary + '; not-this-person phrases: ' + (C.phrases || 0));
  if (R.shards.length > 1) console.log('smoke: ' + R.shards.length + ' shards: ' + R.shards.sort((a, b) => a.i - b.i).map((s) => s.renders).join(' + ') + ' = ' + R.shards.reduce((a, s) => a + s.renders, 0) + ' renders');
  if (R.shards.length > 1) {
    const t = R.shards.map((s) => Math.round(s.seconds));
    console.log('smoke: shard times ' + Math.min(...t) + ' to ' + Math.max(...t) + ' s' + (R.unmeasured ? '; costs: ' + R.unmeasured + ' unit(s) not measured (python tools/check.py --quick --write-smoke-costs)' : ''));
  }
  const costsTo = argOf('--write-costs');
  if (costsTo) {
    const lines = R.segments.filter((s) => s.ran && /^(pos|case):/.test(s.label)).map((s) => '    ' + JSON.stringify(s.label) + ': ' + (Math.round(s.seconds * 10) / 10));
    fs.writeFileSync(costsTo, '{\n  "about": "Seconds per smoke unit, written by tools/smoke.js --write-costs; tools/smoke.js splits its shards by them.",\n  "seconds": {\n' + lines.join(',\n') + '\n  }\n}\n');
    console.log('smoke: costs written for ' + lines.length + ' unit(s)');
  }
  if (R.only) console.log('smoke: only ' + R.only.join(', ') + ' (not the gate: the full run is)');
  if (RUN.times || ARGV.includes('--times')) R.segments.filter((s) => s.seconds >= 0.5).forEach((s) => console.log('  time: ' + s.seconds.toFixed(1) + ' s  ' + s.label));
  if (VERBOSE) notes.forEach((n) => console.log('  note: ' + n));
  if (failures.length) {
    const shown = failures.slice(0, 60);
    shown.forEach((f) => console.log('  FAIL ' + f));
    if (failures.length > shown.length) console.log('  … and ' + (failures.length - shown.length) + ' more');
    console.log('smoke: ' + failures.length + ' failure(s)');
    process.exit(1);
  }
  console.log('smoke: ok');
  process.exit(0);
}
