#!/usr/bin/env node
/* Vice City Almanac · smoke test
 *
 * Loads the site's scripts the way index.html does (minus the DOM), then
 * calls every registered route in several reader positions with real keys.
 *
 *   1. No route may throw, and each must return { title, html }.
 *   2. Spoiler leak hunt: for a reader at the very start with the spoiler
 *      ceiling at 0, no page may contain the name of a story beat that is
 *      still ahead of them, anywhere in its HTML (text or attributes).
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
    'js/views-play.js', 'js/views-ref.js', 'js/views-know.js', 'js/lab.js', 'js/app.js'];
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
  { name: 'chapter 1 start, ceiling 0', setup: () => { profile.reset(); profile.placeAt({ chapter: 1 }); profile.set({ ceiling: 0, horizon: 'chapter' }); }, leakHunt: true },
  { name: 'chapter 1 start, defaults', setup: () => { profile.reset(); profile.placeAt({ chapter: 1 }); } },
  { name: 'mid chapter 3, xbox', setup: () => { profile.reset(); profile.placeAt({ mission: midCh3 ? midCh3.key : null, chapter: 3 }); profile.set({ platform: 'xbox', lenses: ['completionist'] }); } },
  { name: 'chapter 5, ceiling 3, leads shown', setup: () => { profile.reset(); profile.placeAt({ chapter: 5 }); profile.set({ ceiling: 3, horizon: 'all', floor: 'lead' }); } },
  { name: 'finished', setup: () => { profile.reset(); profile.placeAt({ stage: 'finished' }); } }
];

/* ---------- names that must not leak to a reader at the start ---------- */

function leakNames() {
  // Exactly the names the visibility rule says this reader may not see.
  const names = new Map();
  VCA.vis.veiledNames().forEach((n) => { names.set(n, n); });
  return names;
}

function decode(html) {
  return html.replace(/&amp;/g, '&').replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/* ---------- run ---------- */

let calls = 0;
const leaks = new Map();

for (const st of STATES) {
  try { st.setup(); } catch (err) { fail('could not set up state "' + st.name + '": ' + err.message); continue; }
  const forbidden = st.leakHunt ? leakNames() : null;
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
        if (forbidden) {
          const hay = decode(out.html) + ' ' + String(out.title || '');
          forbidden.forEach((key, name) => {
            if (hay.indexOf(name) >= 0 && new RegExp('(^|[^A-Za-z0-9])' + escapeRe(name) + '(?![A-Za-z0-9])').test(hay)) {
              const id = name + ' (' + key + ')';
              if (!leaks.has(id)) leaks.set(id, []);
              if (leaks.get(id).length < 3) leaks.get(id).push(route.pattern + ' ' + JSON.stringify(params));
            }
          });
        }
      }
    }
  }
}

leaks.forEach((wheres, id) => fail('spoiler leak at ceiling 0, chapter 1: "' + id + '" appears in ' + wheres.join('; ')));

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
