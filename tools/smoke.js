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

/* ---------- a window without a DOM ---------- */

const storage = {};
const noop = () => {};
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
  addEventListener: noop, removeEventListener: noop,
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

for (const rel of scriptOrder()) {
  if (/^https?:/.test(rel)) { fail('index.html loads a third-party script: ' + rel); continue; }
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) { fail('index.html names a script that does not exist: ' + rel); continue; }
  try {
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: rel });
  } catch (err) {
    fail('script failed to load: ' + rel + ' — ' + (err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err));
  }
  if (/(^|\/)kb\.js$/.test(rel)) { addFixture(); addClipFixture(); addAheadFixture(); addKeptFixture(); }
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
      { tag: (store.tags()[0] || {}).key || 'money' }, { q: 'gun', kind: 'entity' }];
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
  // The name as a word, not inside a longer word.
  const wordIn = (t, w) => new RegExp('(^|[^a-z0-9])' + w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])').test(String(t).toLowerCase());
  // The name as the data writes it, capital and all: "sandy tracks" is not the person Sandy.
  const nameIn = (t, w) => new RegExp('(^|[^A-Za-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9])').test(String(t));
  const counts = {};
  store.entities().forEach((e) => { const k = name(e).toLowerCase(); counts[k] = (counts[k] || 0) + 1; });
  const list = store.lookup('entity_type');
  const row = { code: CODE, label: 'Fixture kind', sort_order: 9999, note: null, subtype_table: null, plural: 'Gizmos', about: null, grp: null, standin: 'gizmo', redact: null };
  const pageOf = (c) => expectText(expectPages(c.key, ['page']).page);
  // A candidate counts only if its name shows on the note when its kind is
  // declared with redact 0: the note prints it once the kind is plain (not
  // held whole, not inside another word). That trial does not need item A.
  let trials = 0;
  const shows = (e, c) => {
    const t0 = e.type;
    trials++;
    try { row.redact = 0; list.push(row); list.byCode.set(CODE, row); e.type = CODE; place(); return wordIn(pageOf(c), name(e)); }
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
  const was = pick.e.type, n = name(pick.e).toLowerCase();
  const seen = () => { const p = expectPages(pick.c.key, ['card', 'page']); return [expectText(p.card), expectText(p.page)]; };
  let checked = 0;
  try {
    list.push(row); list.byCode.set(CODE, row); pick.e.type = CODE; place();
    seen().forEach((t, i) => {
      checked++;
      const where = i ? 'page' : 'card';
      if (wordIn(t, n)) fail('data-kind fixture: a held entry of a kind declared only in data prints its name on the note ' + where + ' (' + pick.c.key + ')');
      else if (t.indexOf('gizmo') < 0) fail('data-kind fixture: the row\'s stand-in is not used on the note ' + where + ' (' + pick.c.key + ')');
    });
    row.redact = 0; place();
    checked++;
    if (!wordIn(seen()[1], n)) fail('data-kind fixture: a row with redact 0 does not show the name (' + pick.c.key + ')');
    row.redact = null; list.byCode.delete(CODE); place();
    checked++;
    if (wordIn(seen()[1], n)) fail('data-kind fixture: a kind with no row at all prints a held name (' + pick.c.key + ')');
  } finally {
    pick.e.type = was; list.byCode.delete(CODE); const i = list.indexOf(row); if (i >= 0) list.splice(i, 1); place();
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
      if (vs.linkHeld) {
        linksHeld++;
        if (!vs.redacted) fail(tag + ': a link is held but the title is not');
        [['row', row], ['card', card], ['mark', mark]].forEach(([w, h]) => { if (sourceLinks(src, h).length) fail(tag + ': its address is a link on its ' + w + ', though it spells what the title held'); });
        if (recRoute) {
          const page = recRoute.handler({ key: src.key }, {}).html, text = huntDecode(page);
          if (text.indexOf(src.title) >= 0 || text.indexOf(half) >= 0 || (src.url && text.indexOf(src.url) >= 0)) fail(tag + ': its record page prints its title or address');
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
  // A reader who peeks on a held source's record has chosen to see it: the
  // full title and both links, and a way to hide it again.
  PEEK_FIXTURES.forEach((f) => {
    const src = store.source(f.source), tag = 'source peek [' + f.source + ' @ chapter ' + f.pos.chapter + ', ceiling ' + f.pos.ceiling + ']';
    if (!src || !recRoute) { fail(tag + ': no such source or no record route'); return; }
    profile.reset(); profile.placeAt({ chapter: f.pos.chapter }); profile.set({ ceiling: f.pos.ceiling });
    const scope = 'source:' + src.key;
    const before = recRoute.handler({ key: src.key }, {}).html;
    if (huntDecode(before).indexOf(src.title) >= 0 || sourceLinks(src, before).length) { fail(tag + ': title or link shown before the peek, so the fixture cannot bite'); return; }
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
      re: new RegExp('(^|[^A-Za-z0-9])(' + alts.join('|') + ')(?![A-Za-z0-9])', 'gi'),
      // One word counts for people and gangs (round thirteen), by the engine's list.
      slug: (vis.slugCounts ? vis.slugCounts(w, e && e.type) : w.length >= 2) ? new RegExp('(^|[^a-z0-9])' + w.map(reEsc).join('(?:[-_+ ]|%20)') + '(?![a-z0-9])') : null,
      slugText: w.join('-'), own
    };
  });
  const protRe = prot.length ? new RegExp(prot.slice().sort((a, b) => b.length - a.length).map(reEsc).join('|'), 'gi') : null;
  // The engine's list also holds the slugs of open entries whose names hold a held one.
  const protSlugs = vis.protectedSlugs ? vis.protectedSlugs() : prot.map((p) => words(p).join('-'));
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

// → [{ kind: 'text'|'address', name, key, at }]. `typed` is what the reader
// typed; `own` is the page's own address parts (the reader is already there).
function huntPage(hs, html, title, typed, own) {
  const out = [];
  const ownLc = (own || []).filter((v) => typeof v === 'string' && v).map((v) => v.toLowerCase());
  const typedLc = String(typed || '').toLowerCase();
  let hay = huntDecode(String(html || '')) + '\n' + String(title || '');
  if (typed) hay = hay.split(typed).join(' ');
  if (hs.protRe) hay = hay.replace(hs.protRe, ' ');
  const addrs = [];
  String(html || '').replace(/\s(?:href|src|action|id|data-[a-z-]+)="([^"]*)"/gi, (m, v) => { addrs.push(huntDecode(v).toLowerCase()); return m; });
  hs.hunters.forEach((x) => {
    if (typedLc && x.exact.some((n) => typedLc.indexOf(n.toLowerCase()) >= 0)) return;
    x.re.lastIndex = 0;
    let m;
    while ((m = x.re.exec(hay))) {
      const hit = m[2], start = m.index + m[1].length, after = hay.slice(start + hit.length);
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
      if (isName) {
        out.push({ kind: 'text', name: x.h.name, key: x.h.key, at: '…' + hay.slice(Math.max(0, start - 50), start + hit.length + 30).replace(/\s+/g, ' ') + '…' });
        break;
      }
    }
    if (x.slug && !(typedLc && typedLc.indexOf(x.slugText.replace(/-/g, ' ')) >= 0) && !ownLc.some((v) => v.indexOf(x.slugText) >= 0)) {
      const a = addrs.find((v) => x.slug.test(v) && !hs.protSlugs.some((p) => p.indexOf(x.slugText) >= 0 && v.indexOf(p) >= 0));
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
function heldTitlesNow() {
  return store.sources().filter((s) => s.title).map((s) => ({ s, v: vis.source(s) })).filter((x) => x.v.open && x.v.redacted).map((x) => {
    const half = vis.redact(x.s.title);
    return { s: x.s, half: half !== x.s.title && half.length > 12 && !/^\(/.test(half) ? half : null, linkHeld: !!x.v.linkHeld, rec: VCA.href('source', x.s.key) };
  });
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
function pageChecks(ctx, html, state, where) {
  if (!ctx) return;
  laterNumbersIn(html, ctx.bound).forEach((at) => pageFault('later chapter', state, at, where));
  heldTitlesIn(html, ctx.held).forEach((f) => pageFault('held ' + f.kind, state, f.key + ' (' + f.how + ')', where));
}
// A position the two checks apply at: ceiling 0 or 1, not finished.
function pageContext(st) {
  const c = profile.get().ceiling;
  if (st.name === 'finished' || (c !== 0 && c !== 1)) return null;
  return { bound: vis.chapterBound(), held: heldTitlesNow() };
}

/* ---------- run ---------- */

let calls = 0;
const leaks = new Map();      // "kind|state|name" -> [where]
const wording = new Map();    // "kind|state" -> [example]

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

for (const st of STATES) {
  try { st.setup(); } catch (err) { fail('could not set up state "' + st.name + '": ' + err.message); continue; }
  const hunt = st.name !== 'finished' ? huntSetup(VCA) : null;
  const ahead = hunt ? aheadActions(VCA) : [];
  if (hunt) streetCheck(VCA, st.name);
  if (hunt) keptCheck(VCA, st.name);
  if (hunt) standInsAhead(VCA, profile).forEach((x) => fail('stand-in from ahead [' + st.name + ']: ' + x.key + ' (Chapter ' + x.chapter + ') stands in as ' + JSON.stringify(x.label)));
  watching = false;
  const pageCtx = hunt ? pageContext(st) : null;
  currentState = st.name;
  watching = !!hunt;
  for (const route of routes) {
    if (route.pattern === '/lab' && !VCA.ui) continue;
    for (const params of paramSets(route)) {
      for (const query of querySets(route)) {
        calls++;
        const where = route.pattern + ' ' + JSON.stringify(params) + (Object.keys(query).length ? ' ?' + JSON.stringify(query) : '') + ' [' + st.name + ']';
        let out;
        try {
          out = route.handler(Object.assign({}, params), Object.assign({}, query));
        } catch (err) {
          fail('threw: ' + where + ' — ' + (err && err.stack ? err.stack.split('\n').slice(0, 2).join(' | ') : err));
          continue;
        }
        if (typeof out === 'string') out = { title: '', html: out };
        if (!out || typeof out.html !== 'string' || !out.html.trim()) { fail('returned no html: ' + where); continue; }
        if (/\bundefined\b|\[object Object\]|\bNaN\b/.test(out.html.replace(/<[^>]*>/g, ' '))) {
          const m = /.{0,40}(\bundefined\b|\[object Object\]|\bNaN\b).{0,40}/.exec(out.html.replace(/<[^>]*>/g, ' '));
          fail('prints "' + m[1] + '": ' + where + ' — …' + m[0].trim() + '…');
        }
        if (/<script/i.test(out.html)) fail('emits a script tag: ' + where);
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
          huntPage(hunt, out.html, out.title, query.q, Object.values(params)).forEach((f) => {
            const id = f.kind + '|' + st.name + '|' + f.name + ' (' + f.key + ')';
            if (!leaks.has(id)) leaks.set(id, []);
            const list = leaks.get(id);
            if (list.length < 2) list.push(route.pattern + ' ' + JSON.stringify(params) + (f.kind === 'address' ? ' → ' + f.at : ''));
          });
        }
      }
    }
  }
}

watching = false;

expectAbsent();
chapterGrammar();
proseFixtures();
grammarFixtures();
dataKindFixture();
tieFixtures();
keyChapters();
sourceTitles();

if (!KEPT || !KEPT.tested) fail('kept fixture: the fixture title was never held, so the kept-name rule was not tested');
if (!STREET.tested) fail('street fixture: no held one-word mission at any position, so the street rule was not tested');
else notes.push('street fixture: ' + STREET.tested + ' held one-word mission(s) checked; a street keeps its name, the mission stays held');
if (AHEAD) {
  if (!store.claim(AHEAD.key)) fail('ahead fixture: the store did not take the fixture note');
  else if (!AHEAD.shownWithin) fail('ahead fixture: its action was never offered within the horizon, so the path was not tested');
  notes.push('ahead fixture: action offered within the horizon ' + AHEAD.shownWithin + ' time(s); never past it');
}
if (CLIP) {
  if (!store.claim(CLIP.key)) fail('clip fixture: the store did not take the fixture note');
  else if (!CLIP.drawnHeld) fail('clip fixture: no page drew the clipped title while the name was held, so the clip boundary was not tested');
  notes.push('clip fixture: clipped title drawn ' + CLIP.drawnHeld + ' time(s) with the name held, ' + CLIP.drawnOpen + ' with it open');
}
if (FIX) {
  if (!store.claim(FIX.key)) fail('fixture: the store did not take the fixture note');
  else if (!FIX.seenAction) fail('fixture: the Changes page never showed the held note\'s action, so the held-with-an-action path was not tested');
  notes.push('fixture: ' + FIX.key + ' held on ' + FIX.seenHeld + ' renders; its action shown on the Changes page ' + FIX.seenAction + ' time(s)');
}

/* ---------- every dispute's corrections page (round eleven) ----------
 * The route table renders one dispute. A held dispute's report page must not
 * carry its notes' keys, so every dispute is hunted at every position. */
(function everyDisputeReport() {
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
        if (list.length < 2) list.push('/about/corrections ?d=' + d.key + (f.kind === 'address' ? ' → ' + f.at.slice(0, 120) : ''));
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
(function pageSweep() {
  const changes = routes.find((r) => r.pattern === '/changes/:run?');
  const guide = routes.find((r) => r.pattern === '/guides/:key?');
  const track = routes.find((r) => r.pattern === '/track/:list');
  const dispute = routes.find((r) => r.pattern === '/disputes/:key?');
  const record = routes.find((r) => r.pattern === '/sources/:key?');
  const sample = store.sources().map((s) => s.key).sort().filter((k, i) => i % 20 === 0);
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
        if (list.length < 2) list.push(label + (f.kind === 'address' ? ' → ' + f.at.slice(0, 120) : ''));
      });
      return out;
    };
    if (changes) store.runs().forEach((r) => render(changes, { run: r.key }, [r.key], '/changes/' + r.key));
    if (guide) store.guides().forEach((g) => render(guide, { key: g.key }, [g.key], '/guides/' + g.key));
    if (track) store.checklists().forEach((l) => render(track, { list: l.key }, [l.key], '/track/' + l.key));
    if (dispute) store.disputes().forEach((d) => render(dispute, { key: d.key }, [d.key], '/disputes/' + d.key));
    if (record) {
      const keys = new Set(sample.concat(ctx.held.map((h) => h.s.key)));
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
        if ((!v.open || v.linkHeld) && (shown || (s.url && out.html.indexOf('href="' + s.url) >= 0)))
          pageFault('held record', st.name, k + ' (prints its title or address)', '/sources/' + k);
      });
    }
  }
  notes.push('page sweep: ' + pages + ' page(s) at the ceiling-0 and ceiling-1 positions (every Changes page, guide, checklist and dispute; ' + records + ' source record(s): the held-title sources and every twentieth key of ' + store.sources().length + ')');
})();

pageFaults.forEach((wheres, id) => {
  const [kind, state, what] = id.split('|');
  fail(kind + ' [' + state + ']: ' + what + ' at ' + wheres.join('; '));
});

/* ---------- readers with no chapter of their own (D-043, round eleven) ----------
 * A first visit and a reader who has not started have been shown nothing. At
 * limit 0 they see no graded name from Chapter 1 on, a point of no return
 * included; at limit 1 the horizon gives them Chapter 1's grade-1 names. */
(function noChapterReaders() {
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
(function standoutsAndBases() {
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
(function dataKinds() {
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
(function oneWordAddresses() {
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

leaks.forEach((wheres, id) => {
  const [kind, state, name] = id.split('|');
  fail('spoiler leak [' + state + ']: held name "' + name + '" ' + (kind === 'address' ? 'spelled in an address' : 'in page text') + ' at ' + wheres.join('; '));
});
wording.forEach((examples, id) => {
  const [kind, state] = id.split('|');
  fail('redaction wording [' + state + ']: ' + kind + ': ' + examples.map((e) => '"' + e.slice(0, 160) + '"').join('; '));
});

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
 * The order checked is the reader's: the re-ranker (js/kb-rank.js, D-051)
 * is loaded and adopted first, as tools/ask.js does; the rest of this file
 * searches without it. */
(function searchOrder() {
  const file = path.join(ROOT, 'tools', 'search-order.json');
  if (!fs.existsSync(file)) return;
  const rankFile = path.join(ROOT, 'js', 'kb-rank.js');
  if (typeof store.adoptRank === 'function' && !(store.rankInfo && store.rankInfo().ready)) {
    if (!fs.existsSync(rankFile)) { fail('search order: js/kb-rank.js is missing, so the order checked would not be the reader\'s'); return; }
    vm.runInContext(fs.readFileSync(rankFile, 'utf8'), ctx, { filename: 'js/kb-rank.js' });
    if (!store.adoptRank()) { fail('search order: the re-ranker was not adopted (' + store.rankInfo().why + ')'); return; }
  }
  const has = (k) => !!(store.claim(k) || store.entity(k));
  const at = { first: () => profile.placeAt({ stage: 'before' }), finished: () => profile.placeAt({ stage: 'finished' }) };
  let ran = 0;
  JSON.parse(fs.readFileSync(file, 'utf8')).cases.forEach((c) => {
    const tag = 'search order [' + c.position + ']: "' + c.q + '"';
    if (c.when && !c.when.every(has)) { notes.push(tag + ': skipped, ' + c.when.filter((k) => !has(k)).join(', ') + ' not in the export'); return; }
    const gone = (c.expect || []).filter((k) => !has(k));
    if (gone.length) { fail(tag + ': expected key(s) not in the export: ' + gone.join(', ')); return; }
    profile.reset();
    if (/^ch\d+$/.test(c.position)) profile.placeAt({ chapter: +c.position.slice(2) }); else (at[c.position] || at.finished)();
    const r = store.query(c.q, { chapter: profile.chapterNow ? profile.chapterNow() : null });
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
  });
  profile.reset();
  notes.push('search order: ' + ran + ' case(s) checked');
})();

const expected = ['/', '/start', '/me', '/before/:mission?', '/catch-up', '/chapter/:n', '/browse', '/browse/:type',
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

console.log('smoke: ' + routes.length + ' routes, ' + STATES.length + ' reader positions, ' + calls + ' renders');
if (VERBOSE) notes.forEach((n) => console.log('  note: ' + n));
if (failures.length) {
  const shown = failures.slice(0, 60);
  shown.forEach((f) => console.log('  FAIL ' + f));
  if (failures.length > shown.length) console.log('  … and ' + (failures.length - shown.length) + ' more');
  console.log('smoke: ' + failures.length + ' failure(s)');
  process.exit(1);
}
console.log('smoke: ok');
