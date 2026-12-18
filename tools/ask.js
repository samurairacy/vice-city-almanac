#!/usr/bin/env node
/* Vice City Almanac · question harness
 *
 * Asks the Almanac the questions readers ask, the way the search page does,
 * and records what each reader would see.
 *
 * For every question, every phrasing (the main one and each variant) and
 * every reader position, it runs the real search (VCA.store) and the real
 * visibility rule (VCA.vis), and records the first ten results: rank, kind,
 * key, shown or held back, and the text a reader would see. It also renders
 * the real search page and hunts it for names the reader may not see.
 *
 *   node tools/ask.js [options]
 *
 *   --bank <file|dir>   questions: a JSON file or a folder of them
 *                       (default: docs/qa/questions/ if it holds any, else
 *                       tools/ask-seed.json)
 *   --seed              use tools/ask-seed.json whatever else exists, then ask
 *                       the packages bank (tools/ask-packages.json) in its
 *                       own run, with its own lines ("main phrasing
 *                       (packages)") and, when --floor is given, its own
 *                       floors (PACKAGES_FLOOR); --seed-only skips it
 *   --name <name>       name this bank on its summary and floor lines
 *   --label <name>      results go to docs/qa/results/<name>.json (default: run)
 *   --positions <list>  own | std | a comma list of first,ch3c1,ch3c2,finished
 *                       own: each question's own position (default)
 *                       std: all four standard positions
 *   --no-write          print the summary only
 *   --no-page-hits      count a guide, checklist or page result only when its
 *                       own key is expected (by default it also counts when
 *                       an expected note is on it and open to the reader)
 *   --help, -h          print this and stop; writes nothing
 *   --floor <pct>       exit 1 when the main-phrasing pass rate is below pct
 *   --variant-floor <pct>  the same for variants
 *   --verbose           list every phrasing that did not pass
 *   --store <file>      load this file in place of js/store.js (to measure
 *                       an earlier search engine against the same questions)
 *   --lexical           leave out the re-ranker (js/kb-rank.js, D-051): the
 *                       order the words give, as the page shows it before
 *                       the file arrives or on a connection that saves data
 *   --judge-pack        also write docs/qa/results/judge-pack-<label>.json:
 *                       each question at its own position, the page a reader
 *                       sees for every phrasing (first eight visible results
 *                       with their full text, what was held and why, and the
 *                       page's remarks), for judges who do not run anything
 *   --labels <file>     the judges' labels ({ id, expect, verdict, code }):
 *                       expect replaces the question's own; a verdict of
 *                       not-documented passes when the page honestly says so;
 *                       pass rates are also given by failure code
 *   --agree <a> <b>     ask nothing: compare two judges' label files (same
 *                       verdict, an expected key in common, same codes) and
 *                       list the questions to settle
 *   --build             run python tools/build.py first, so the export (and
 *                       a judges' pack) is of data/ as it is now:
 *                         node tools/ask.js --build --judge-pack --label judges-<date>
 *   --why               give each page that missed a cause: 1 ranking (found,
 *                       visible, below third), 2 wording (held, words do not
 *                       match), 3 unindexed (the words are only in a guide's
 *                       or checklist's lines), 4 held from this reader,
 *                       5 not held and the page is noisy; counted in the
 *                       summary (byCause) and on each result (cause)
 *   --vocab-usage       ask nothing: for every rewrite, phrase and synonym
 *                       row in data/vocab.json ("search"), count the
 *                       phrasings and questions it fires on (in every bank
 *                       at once, per bank, unless --bank or --seed names
 *                       one), list the rows no phrasing exercises, write
 *                       docs/qa/results/vocab-usage.json, and list for review
 *                       the rewrite and phrase rows that fire on one phrasing
 *                       or fewer (a row should serve readers in general, not
 *                       rescue one question)
 *
 * A question may carry `expect`: keys (a `*` in a key matches any run of
 * characters, so `location:*-garage` names a family) (claim, entity, guide, dispute or
 * source) that count as the answer. It passes when one of them is among the
 * first three results the reader can see. A question with expect but no
 * visible answer is classed as:
 *   top3    an expected key is shown in the first three visible results
 *   lower   shown, but below the first three
 *   veiled  found, but every expected key is held back for this reader
 *   missed  results, none of them expected
 *   none    no results at all
 * A question without expect is classed by what came back: some, veiled, none.
 *
 * Questions format: see docs/qa/questions/README.md (id, persona, position,
 * question, variants, type, topic, good_answer, expect). position is an
 * object { stage, chapter, ceiling, mission, horizon, floor } or one of the
 * standard names.
 *
 * Exit code 1 when a page leaks a veiled name, or a floor is not met.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);

// --help prints the options (the comment above, as written) and writes nothing.
if (argv.indexOf('--help') >= 0 || argv.indexOf('-h') >= 0) {
  const src = fs.readFileSync(__filename, 'utf8');
  const head = src.slice(src.indexOf('/*') + 2, src.indexOf('*/'));
  process.stdout.write(head.split(/\r?\n/).map((l) => l.replace(/^ ?\* ?/, '')).join('\n').trim() + '\n');
  process.exit(0);
}
function arg(name, dflt) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt;
}
const has = (name) => argv.includes(name);

// --build: rebuild the database and js/kb.js from data/ first, so a judges'
// pack is of the data as it is now (python tools/build.py; stops on failure).
if (has('--build')) {
  const py = process.platform === 'win32' ? 'python' : 'python3';
  const b = require('child_process').spawnSync(py, [path.join(ROOT, 'tools', 'build.py')], { cwd: ROOT, stdio: 'inherit' });
  if (b.status !== 0) { console.error('ask: tools/build.py failed; nothing asked'); process.exit(1); }
}

/* ---------- a window without a DOM (as tools/smoke.js) ---------- */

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
  navigator: { storage: null, clipboard: null, userAgent: 'ask' },
  location: { hash: '#/', href: 'http://localhost/', protocol: 'http:' },
  history: { replaceState: noop, pushState: noop, back: noop, scrollRestoration: 'auto' },
  scrollTo: noop, scrollY: 0, innerWidth: 375,
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  performance: { now: () => Number(process.hrtime.bigint()) / 1e6 },
  document: {
    readyState: 'loading', addEventListener: noop, getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [], createElement: fakeEl, documentElement: fakeEl(), body: fakeEl(),
    activeElement: null, title: ''
  }
};
win.window = win;
win.self = win;
win.globalThis = win;
const ctx = vm.createContext(win);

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
  const list = found.length ? found.filter((f) => !/^https?:/.test(f)) : fallback;
  // The search page lives in its own script; load it after the views even
  // before index.html lists it.
  if (fs.existsSync(path.join(ROOT, 'js', 'views-search.js')) && list.indexOf('js/views-search.js') < 0) {
    const at = list.indexOf('js/views-ref.js');
    list.splice(at >= 0 ? at + 1 : Math.max(0, list.length - 2), 0, 'js/views-search.js');
  }
  return list;
}

const storeOverride = arg('--store', null);
// The packages bank and its floors in a gate run (see the end of main).
const PACKAGES_BANK = path.join(ROOT, 'tools', 'ask-packages.json');
// Round six: the bank grew from 143 to 855 questions (75.7% / 68.4% at 844);
// provisional floors, about four points under, for the overseer to set.
const PACKAGES_FLOOR = { main: 72, variants: 64 };
for (const rel of scriptOrder()) {
  const file = rel === 'js/store.js' && storeOverride ? path.resolve(storeOverride) : path.join(ROOT, rel);
  try {
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: rel });
  } catch (err) {
    // Another page's script failing does not stop a search measurement, but
    // it is said out loud: the gate (tools/smoke.js) is where it must pass.
    console.error('ask: warning: ' + rel + ' failed to load: ' + err.message);
  }
}
const VCA = win.VCA;
if (!VCA || !VCA.store || !VCA.store.ready) {
  console.error('ask: the knowledge base did not load');
  process.exit(1);
}
const { store, profile, vis } = VCA;
// The re-ranker (D-051). The page fetches js/kb-rank.js with the search
// index when the reader starts to search, and adopts it through the store
// when it arrives; the harness loads it at once and adopts it the same way,
// so it measures what a search after the file arrived shows. --lexical
// leaves it out. A file that is missing or refused is said out loud.
const LEXICAL = has('--lexical');
let RANKED = 'lexical (--lexical)';
if (!LEXICAL && typeof store.adoptRank === 'function') {
  const rankFile = path.join(ROOT, 'js', 'kb-rank.js');
  if (!fs.existsSync(rankFile)) RANKED = 'lexical: js/kb-rank.js is missing';
  else {
    try {
      vm.runInContext(fs.readFileSync(rankFile, 'utf8'), ctx, { filename: 'js/kb-rank.js' });
      RANKED = store.adoptRank() ? 're-ranked (js/kb-rank.js)' : 'lexical: ' + store.rankInfo().why;
    } catch (err) { RANKED = 'lexical: js/kb-rank.js failed to load (' + err.message + ')'; }
  }
  if (/^lexical:/.test(RANKED)) console.error('ask: warning: search is ' + RANKED);
} else if (!LEXICAL) RANKED = 'lexical: this store has no re-ranker';
const searchRoute = (VCA._routes || []).find((r) => r.pattern === '/search');

/* ---------- the vocabulary read from data takes effect ---------- */

// Once a search_rewrite table has rows it replaces the rewrites in code, so a
// loader that misreads it (a '\b' that became a backspace) silently turns
// every rewrite off. Ask the search, for each rewrite whose pattern is plain
// words, the pattern itself: its words must not survive as terms. A failure
// is a warning, which the gate (tools/check.py) counts as a problem.
function vocabCheck() {
  if (typeof store.query !== 'function') return { checked: 0, failed: [] }; // an older engine (--store)
  const kbT = (win.VCA_KB && win.VCA_KB.tables) || {};
  const t = kbT.search_rewrite;
  if (!t || !t.rows || !t.rows.length) return { checked: 0, failed: [] };
  const ci = t.cols.indexOf('pattern'), ri = t.cols.indexOf('replacement');
  const failed = [];
  let checked = 0;
  t.rows.forEach((row) => {
    const pat = String(row[ci] || ''), rep = String(row[ri] == null ? ' ' : row[ri]);
    if (!/^[a-z0-9]+( [a-z0-9]+)*$/.test(pat)) return; // only plain words can be asked as they are
    const pw = pat.split(' '), rw = rep.toLowerCase().split(/\s+/).filter(Boolean);
    if (pw.some((w) => rw.indexOf(w) >= 0)) return;    // the replacement keeps a word: nothing to tell apart
    checked++;
    const terms = store.query(pat).terms.map((x) => x.word).join(' ').split(' ');
    if (pw.some((w) => terms.indexOf(w) >= 0)) failed.push(pat + ' → ' + rep.trim());
  });
  if (!checked) failed.push('(no rewrite in the table is plain words, so none could be tested)');
  return { checked, failed };
}
{
  const vc = vocabCheck();
  vc.failed.forEach((f) => console.error('ask: warning: vocabulary rewrite from data/vocab.json did not fire: ' + f));
}

/* ---------- questions ---------- */

function loadBank() {
  const seedFile = path.join(ROOT, 'tools', 'ask-seed.json');
  let target = arg('--bank', null);
  if (!target && !has('--seed')) {
    const dir = path.join(ROOT, 'docs', 'qa', 'questions');
    if (fs.existsSync(dir) && fs.readdirSync(dir).some((f) => /\.json$/.test(f))) target = dir;
  }
  if (!target) target = seedFile;
  target = path.resolve(ROOT, target);
  const files = fs.statSync(target).isDirectory()
    ? fs.readdirSync(target).filter((f) => /\.json$/.test(f)).sort().map((f) => path.join(target, f))
    : [target];
  const out = [];
  files.forEach((f) => {
    let data;
    try { data = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) {
      console.error('ask: cannot read ' + path.relative(ROOT, f) + ': ' + err.message);
      process.exitCode = 1;
      return;
    }
    const list = Array.isArray(data) ? data : (data.questions || []);
    list.forEach((q) => { if (q && q.question) out.push(Object.assign({ _file: path.relative(ROOT, f).replace(/\\/g, '/') }, q)); });
  });
  return { source: path.relative(ROOT, target).replace(/\\/g, '/'), questions: out };
}

// Every bank at once, each question marked with the bank it came from: the
// question bank, the seed and the packages bank (for --vocab-usage).
function everyBank() {
  const parts = [];
  const dir = path.join(ROOT, 'docs', 'qa', 'questions');
  if (fs.existsSync(dir) && fs.readdirSync(dir).some((f) => /\.json$/.test(f))) parts.push(['bank', dir]);
  parts.push(['seed', path.join(ROOT, 'tools', 'ask-seed.json')]);
  if (fs.existsSync(PACKAGES_BANK)) parts.push(['packages', PACKAGES_BANK]);
  const questions = [];
  parts.forEach(([name, target]) => {
    const files = fs.statSync(target).isDirectory()
      ? fs.readdirSync(target).filter((f) => /\.json$/.test(f)).sort().map((f) => path.join(target, f)) : [target];
    files.forEach((f) => {
      const data = JSON.parse(fs.readFileSync(f, 'utf8'));
      (Array.isArray(data) ? data : (data.questions || [])).forEach((q) => { if (q && q.question) questions.push(Object.assign({ _bank: name }, q)); });
    });
  });
  return { source: parts.map((x) => x[0]).join(' + '), banks: parts.map((x) => x[0]), questions };
}

/* ---------- expect keys follow renames ---------- */

// A renamed key must never silently break a question: each expect key is
// looked up as the site looks it up (store.claim / store.entity follow
// data/redirects.json), replaced by the current key, and a key or pattern
// that names nothing in the data is a warning (which fails the gate).
function resolveExpect(questions, source) {
  let allKeys = null;
  const keysNow = () => allKeys || (allKeys = []
    .concat(store.claims().map((c) => c.key), store.entities().map((e) => e.key),
      (store.guides ? store.guides() : []).map((g) => g.key), (store.checklists ? store.checklists() : []).map((c) => c.key),
      (store.disputes ? store.disputes() : []).map((d) => d.key)));
  let followed = 0;
  const broken = [];
  questions.forEach((q) => {
    if (!Array.isArray(q.expect)) return;
    q.expect = q.expect.map((k) => {
      if (k.indexOf('group:') === 0) return k;
      if (k.indexOf('*') >= 0) {
        const re = new RegExp('^' + k.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
        if (!keysNow().some((x) => re.test(x))) broken.push(q.id + ': pattern ' + k);
        return k;
      }
      const c = store.claim(k);
      if (c) { if (c.key !== k) followed++; return c.key; }
      const e = store.entity(k);
      if (e) { if (e.key !== k) followed++; return e.key; }
      if ((store.guide && store.guide(k)) || (store.checklist && store.checklist(k)) || (store.dispute && store.dispute(k)) || (store.source && store.source(k))) return k;
      broken.push(q.id + ': ' + k);
      return k;
    });
  });
  if (followed) console.log('ask: ' + followed + ' expect key(s) in ' + source + ' follow a redirect to their new key');
  broken.forEach((b) => console.error('ask: warning: expect key in ' + source + ' names nothing in the data: ' + b));
}

/* ---------- judges' labels, read back ---------- */

// A labels file: an array, or { questions: [...] } / { labels: [...] }, of
//   { id, expect: [keys], verdict, code, note }
// expect replaces the question's own. verdict is the judges' word for the
// answer the Almanac should give; 'not-documented' (or 'nothing-held',
// 'unknown') means the honest answer is "nothing documented yet", which
// passes when the page shows nothing or says plainly that nothing it can
// show mentions the question's words. code is the failure code the judges
// gave (R L V C Q P X), used to group pass rates.
const HONEST_EMPTY = new Set(['not-documented', 'nothing-held', 'unknown', 'not-known', 'none']);

function applyLabels(questions, file) {
  const data = JSON.parse(fs.readFileSync(path.resolve(ROOT, file), 'utf8'));
  const list = Array.isArray(data) ? data : (data.questions || data.labels || []);
  const byId = new Map(list.filter((l) => l && l.id).map((l) => [l.id, l]));
  let used = 0;
  questions.forEach((q) => {
    const l = byId.get(q.id);
    if (!l) return;
    used++;
    // The judges' expect replaces the question's own, even when it is empty
    // (an empty one says nothing in the data answers it).
    if (Array.isArray(l.expect)) q.expect = l.expect.length ? l.expect : null;
    else if (typeof l.expect === 'string') q.expect = l.expect ? [l.expect] : null;
    q.labelled = true;
    q.verdict = l.verdict || null;
    q.code = l.code || (Array.isArray(l.codes) ? l.codes.join('') : null);
    q.wantsEmpty = !!(l.verdict && HONEST_EMPTY.has(String(l.verdict).toLowerCase()) && !(q.expect && q.expect.length));
  });
  return { labelled: used, unknown: list.length - used };
}

/* ---------- the page as a reader sees it (for judges) ---------- */

function plainText(html) {
  return decode(String(html || '').replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// What the page says about the search itself: corrections, closest-match
// notes, the words searched for, empty and held messages, the answer block.
function pageRemarks(html) {
  const out = [];
  const re = /<p class="search-(fix|note|terms)[^"]*">([\s\S]*?)<\/p>/g;
  let m;
  while ((m = re.exec(html))) out.push(plainText(m[2]));
  const em = /<div class="empty"[^>]*>[\s\S]*?<p>([\s\S]*?)<\/p>/g;
  while ((m = em.exec(html))) out.push(plainText(m[1]));
  if (/Best match/.test(html)) out.push('[answer block: Best match]');
  else if (/Closest match/.test(html)) out.push('[answer block: Closest match]');
  else if (/The entry you named/.test(html)) out.push('[answer block: The entry you named]');
  return out;
}

// The answer block at the top of the page: its heading (best, closest,
// open) and the key of what it shows first (a note, or the entry, guide,
// checklist or page it links to), or null when the page has none.
function bestBlock(html) {
  const at = html.indexOf('<section class="stack search-best">');
  if (at < 0) return null;
  const next = html.indexOf('<section class="stack', at + 10);
  const block = html.slice(at, next < 0 ? undefined : next);
  const head = /What is known so far|>Open question</.test(block) ? 'open' : /Best match/.test(block) ? 'best' : /Closest match/.test(block) ? 'closest' : /The entry you named/.test(block) ? 'named' : '?';
  const route = (h) => {
    const parts = decode(h).split('/').map((s) => { try { return decodeURIComponent(s); } catch (e) { return s; } });
    return parts[0] === 'e' && parts.length >= 3 ? parts[1] + ':' + parts.slice(2).join('/')
      : parts[0] === 'c' ? parts[1] : parts[0] === 'disputes' ? 'dispute.' + parts[1]
      : parts.length === 2 ? parts[1] : parts.join('/');
  };
  // Whichever comes first: a note card's own key (its save button; a note
  // card may link its dispute first), or the link of what else is shown. A
  // dispute shown in a note's place also gives the notes of its positions.
  const f = /<article class="claim"[\s\S]*?data-claim="([^"]+)"|href="#\/([^"?]+)/.exec(block);
  const key = !f ? null : f[1] ? decode(f[1]) : route(f[2]);
  const out = { head, key };
  if (/^dispute\./.test(key || '')) {
    out.positions = [...block.matchAll(/class="claim-link" href="#\/c\/([^"?]+)/g)].map((x) => decode(x[1]));
  }
  return out;
}

// The full text a result shows, through the same redaction as the page.
function fullText(hit) {
  const red = (s) => (vis.redact ? vis.redact(String(s || '')) : String(s || ''));
  const s = seen(hit);
  if (!s.shown) return null;
  if (hit.kind === 'claim') {
    const c = store.claim(hit.key);
    if (s.partial) return { text: s.text, status: c.status };
    return { text: red(c.text), detail: c.detail ? red(c.detail) : undefined, action: c.action ? red(c.action) : undefined, status: c.status, claimKind: c.kind };
  }
  if (hit.kind === 'entity') {
    const e = store.entity(hit.key);
    return { text: e.name + (e.summary ? ' — ' + red(e.summary) : ''), type: e.type };
  }
  if (hit.kind === 'guide' || hit.kind === 'checklist') {
    const g = hit.kind === 'guide' ? store.guide(hit.key) : store.checklist(hit.key);
    return { text: red(g.title) + (g.summary ? ' — ' + red(g.summary) : '') };
  }
  if (hit.kind === 'source') {
    const src = store.source(hit.key);
    return { text: red(src.title) + (src.publisher ? ' (' + src.publisher + ')' : '') };
  }
  return { text: s.text };
}

function judgePage(hits, meta, html) {
  const results = [], held = { total: 0, byReason: {}, first: [] };
  let rank = 0;
  hits.forEach((h, i) => {
    const s = seen(h);
    if (s.shown) {
      rank++;
      if (rank <= 8) results.push(Object.assign({ rank, kind: h.kind, key: h.key, inGroup: h.group ? true : undefined }, fullText(h)));
    } else {
      held.total++;
      held.byReason[s.reason || 'unknown'] = (held.byReason[s.reason || 'unknown'] || 0) + 1;
      if (i < 20 && held.first.length < 10) held.first.push({ kind: h.kind, key: h.key, reason: s.reason || null });
    }
  });
  return {
    group: meta && meta.group ? meta.group : undefined, place: meta && meta.place ? meta.place : undefined,
    remarks: html ? pageRemarks(html) : [], results, held, total: hits.length
  };
}

/* ---------- reader positions ---------- */

const STD = {
  first: { name: 'first', label: 'first visit (chapter 1, ceiling 1)', stage: 'playing', chapter: 1, ceiling: 1 },
  ch3c1: { name: 'ch3c1', label: 'chapter 3, ceiling 1', stage: 'playing', chapter: 3, ceiling: 1 },
  ch3c2: { name: 'ch3c2', label: 'chapter 3, ceiling 2', stage: 'playing', chapter: 3, ceiling: 2 },
  finished: { name: 'finished', label: 'finished', stage: 'finished', chapter: 5, ceiling: 3 }
};

function positionOf(q) {
  const p = q.position;
  if (!p) return STD.first;
  if (typeof p === 'string') return STD[p] || STD.first;
  const stage = p.stage || 'playing';
  const name = stage === 'finished' ? 'finished' : stage === 'before' ? 'before' : 'ch' + (p.chapter || 1) + 'c' + (p.ceiling === undefined ? 1 : p.ceiling) + (p.mission ? '@' + p.mission : '');
  return Object.assign({ name: name, label: name }, p, { stage: stage });
}

function place(pos) {
  profile.reset();
  if (pos.stage === 'finished') profile.placeAt({ stage: 'finished' });
  else if (pos.stage === 'before') profile.placeAt({ stage: 'before' });
  else if (pos.mission && store.entity(pos.mission)) profile.placeAt({ mission: pos.mission });
  else profile.placeAt({ chapter: pos.chapter || 1 });
  const patch = {};
  if (pos.ceiling !== undefined) patch.ceiling = pos.ceiling;
  if (pos.horizon) patch.horizon = pos.horizon;
  if (pos.floor) patch.floor = pos.floor;
  if (Object.keys(patch).length) profile.set(patch);
}

/* ---------- one result, as the reader sees it ---------- */

function seen(hit) {
  const red = (s) => (vis.redact ? vis.redact(String(s || '')) : String(s || ''));
  if (hit.kind === 'claim') {
    const c = store.claim(hit.key);
    if (!c) return { shown: false, reason: 'missing', text: '' };
    const v = vis.claim(c);
    if (v.open) return { shown: true, text: red(c.text) };
    if (v.action) return { shown: true, partial: true, reason: v.reason, text: 'Do this: ' + red(c.action) };
    return { shown: false, reason: v.reason, text: '' };
  }
  if (hit.kind === 'entity') {
    const e = store.entity(hit.key);
    if (!e) return { shown: false, reason: 'missing', text: '' };
    const v = vis.entity(e);
    if (!v.open) return { shown: false, reason: v.reason, text: vis.name(e) };
    return { shown: true, text: e.name + (e.summary ? ' — ' + red(e.summary) : '') };
  }
  if (hit.kind === 'guide') {
    const g = store.guide(hit.key);
    if (!g) return { shown: false, reason: 'missing', text: '' };
    const v = vis.item({ spoiler: g.spoiler || 0, chapterTo: g.chapterTo == null ? null : g.chapterTo });
    return v.open ? { shown: true, text: red(g.title) } : { shown: false, reason: v.reason, text: '' };
  }
  if (hit.kind === 'checklist') {
    const cl = store.checklist(hit.key);
    if (!cl) return { shown: false, reason: 'missing', text: '' };
    const v = vis.item({ spoiler: cl.spoiler || 0, chapterTo: cl.chapterTo == null ? null : cl.chapterTo });
    return v.open ? { shown: true, text: red(cl.title) } : { shown: false, reason: v.reason, text: '' };
  }
  if (hit.kind === 'page') {
    // A page (Stuck by symptom, Patches): open to every reader.
    const p = store.page ? store.page(hit.key) : null;
    if (!p) return { shown: false, reason: 'missing', text: '' };
    return { shown: true, text: '[page] ' + p.title };
  }
  if (hit.kind === 'source') {
    const s = store.source(hit.key);
    if (!s) return { shown: false, reason: 'missing', text: '' };
    const v = vis.source(s);
    return v.open ? { shown: true, text: red(s.title) } : { shown: false, reason: v.reason, text: s.publisher || '' };
  }
  if (hit.kind === 'dispute') {
    const d = store.dispute(hit.key);
    if (!d) return { shown: false, reason: 'missing', text: '' };
    // A dispute is shown when any claim in it may be seen (the page renders
    // it through ui.disputeBlock, which redacts); otherwise it is held.
    const cs = d.claims.map((k) => store.claim(k)).filter(Boolean);
    const open = !cs.length || cs.some((c) => vis.claim(c).open);
    return open ? { shown: true, text: red(d.question || d.key) } : { shown: false, reason: 'spoiler', text: '' };
  }
  return { shown: false, reason: 'unknown', text: '' };
}

/* ---------- the leak hunt on the rendered page ---------- */

function decode(html) {
  return html.replace(/&amp;/g, '&').replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/* The leak hunt below is a copy of the one in tools/smoke.js; keep them in step.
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
      re: new RegExp('(^|[^\\p{L}\\p{N}])(' + alts.join('|') + ')(?![\\p{L}\\p{N}])', 'giu'),
      slug: w.length >= 2 ? new RegExp('(^|[^a-z0-9])' + w.map(reEsc).join('(?:[-_+ ]|%20)') + '(?![a-z0-9])') : null,
      slugText: w.join('-'), own
    };
  });
  // Whole words in any alphabet, with a possessive or plural ending, as the
  // redactor guards them: an open name is no blank on the start of a longer
  // held one ("Brian" in "Briana", "Jos" in "José").
  const protRe = prot.length ? new RegExp('(^|[^\\p{L}\\p{N}])((?:' + prot.slice().sort((a, b) => b.length - a.length).map(reEsc).join('|') + ")(?:['\\u2019]s|e?s)?(?![\\p{L}\\p{N}]))", 'giu') : null;
  // As smoke reads them (round twenty-two): the open names and the open
  // entries' own keys, so an alias the rule no longer protects (it holds a
  // held name) leaves the entry's own address passed.
  const protSlugs = VCA.vis.protectedSlugs ? VCA.vis.protectedSlugs() : prot.map((p) => words(p).join('-'));
  return { hunters, protRe, protSlugs };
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

// → [{ kind: 'text'|'address', name, key, at }]
// The reviewed uses of a held one-word name read as another name (round
// twenty, item C), shared with tools/smoke.js: a use the redactor reads that
// way passes only when a phrase in tools/other-name-uses.json covers it.
const OTHER_USES = (() => {
  const file = path.join(ROOT, 'tools', 'other-name-uses.json');
  if (!fs.existsSync(file)) return [];
  try { return (JSON.parse(fs.readFileSync(file, 'utf8')).uses || []).filter((u) => u && typeof u.phrase === 'string' && u.phrase); }
  catch (err) {
    // Not zero phrases in silence: the run fails, as expect-absent.json does.
    console.error('ask: tools/other-name-uses.json does not parse: ' + err.message);
    process.exitCode = 1;
    return [];
  }
})();
const otherMet = new Map();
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
  const u = OTHER_USES.find((x) => {
    if (x.field) return false; // a byline row never covers prose
    for (let at = hay.indexOf(x.phrase, Math.max(0, end - x.phrase.length)); at >= 0 && at <= start; at = hay.indexOf(x.phrase, at + 1)) if (at + x.phrase.length >= end) return true;
    return false;
  });
  return u ? u.phrase : null;
}

function huntPage(hs, html, title, typed) {
  const out = [];
  const typedLc = String(typed || '').toLowerCase();
  let hay = huntText(html) + '\n' + String(title || '');
  // What the reader typed and the open names are blanked, not cut, so the
  // page as rendered (`raw`) keeps the same positions: a byline row is
  // checked against the card's links there ("sniper" is a word of a key).
  const raw = hay, blank = (m) => ' '.repeat(m.length);
  if (typed) hay = hay.split(typed).join(blank(typed));
  if (hs.protRe) hay = hay.replace(hs.protRe, (m, pre) => pre + blank(m.slice(pre.length)));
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
      if (isName && !x.multi) {
        const ai = authorUseAt(hay, start, start + hit.length, OTHER_USES, [], raw);
        if (ai >= 0) { const k = OTHER_USES[ai].phrase + ' (byline)'; otherMet.set(k, (otherMet.get(k) || 0) + 1); isName = false; }
      }
      if (isName && !x.multi && otherNameAt(hay, start, start + hit.length, x.h.key)) {
        const ph = otherUseAt(hay, start, start + hit.length);
        if (ph) { otherMet.set(ph, (otherMet.get(ph) || 0) + 1); isName = false; }
        else {
          out.push({ kind: 'other', name: x.h.name, key: x.h.key, at: '…' + hay.slice(Math.max(0, start - 40), start + hit.length + 30).replace(/\s+/g, ' ') + '…' });
          break;
        }
      }
      if (isName) {
        out.push({ kind: 'text', name: x.h.name, key: x.h.key, at: '…' + hay.slice(Math.max(0, start - 50), start + hit.length + 30).replace(/\s+/g, ' ') + '…' });
        break;
      }
    }
    if (x.slug && !(typedLc && typedLc.indexOf(x.slugText.replace(/-/g, ' ')) >= 0)) {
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

// Every string the search page prints passes through vis.redact (ui.esc
// calls it); while a page is hunted, what the redactor rewrote is checked.
let wordingSink = null;
const realRedact = vis.redact;
vis.redact = function (text) {
  const out = realRedact(text);
  if (wordingSink && out !== text && vis.redactInfo) {
    huntRedacted(vis.redactInfo(text)).forEach((f) => {
      const s = 'wording: ' + f.kind + ': "' + f.at.slice(0, 120) + '"';
      if (wordingSink.indexOf(s) < 0) wordingSink.push(s);
    });
  }
  return out;
};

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

// tools/expect-absent.json, as tools/smoke.js reads it: at an item's own
// position, a search page that shows the item's note (or entry) must not
// print its strings inside that note's card. Other notes on the page may
// say the same words; only the card is the item's.
const EXPECT = (() => {
  const f = path.join(ROOT, 'tools', 'expect-absent.json');
  if (!fs.existsSync(f)) return [];
  try {
    const ex = JSON.parse(fs.readFileSync(f, 'utf8'));
    return (ex.items || []).map((it) => Object.assign({}, it, {
      strings: (it.absent || []).concat((it.absent_b64 || []).map((s) => Buffer.from(s, 'base64').toString('utf8'))).filter(Boolean)
    }));
  } catch (err) { console.error('ask: tools/expect-absent.json does not parse: ' + err.message); process.exitCode = 1; return []; }
})();
function expectAt(p) {
  return EXPECT.filter((it) => {
    const q = it.position || {};
    const stage = q.stage || 'playing';
    if (stage !== p.stage) return false;
    if (stage === 'playing' && (q.chapter || 1) !== p.chapter) return false;
    if (q.ceiling !== undefined && q.ceiling !== p.ceiling) return false;
    if (q.horizon && q.horizon !== p.horizon) return false;
    return true;
  });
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
function expectHits(items, html) {
  if (!items.length) return [];
  const blocks = String(html || '').split(/(?=<article\b)/);
  const out = [];
  items.forEach((it) => {
    const e = it.key.indexOf(':') > 0 ? store.entity(it.key) : null;
    const c = e ? null : store.claim(it.key);
    const addr = e ? VCA.href('entity', e.key) : c ? VCA.href('claim', c.key) : null;
    if (!addr) return;
    blocks.filter((b) => b.indexOf('href="' + addr + '"') >= 0).forEach((b) => {
      // The card's own words: its entry chips print names the reader may see, and are left out (as smoke does).
      const own = b.split('</article>')[0].replace(/<div class="claim-ents">[\s\S]*?<\/div>/g, ' ');
      const t = huntDecode(own.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').toLowerCase();
      it.strings.forEach((s) => { if (hasPhrase(t, s)) out.push('an expected-absent string for ' + it.key + ': "' + s + '"'); });
    });
  });
  return out;
}

let huntCache = { key: null, hs: null };
function leaksIn(html, typed) {
  const p = profile.get();
  const key = [p.stage, p.chapter, p.bookmark, p.ceiling, p.horizon, p.floor].join('|');
  if (huntCache.key !== key) huntCache = { key, hs: huntSetup(VCA), ahead: aheadActions(VCA), standIns: standInsAhead(VCA, profile), expect: expectAt(p) };
  const lc = huntDecode(String(html || ''));
  return huntPage(huntCache.hs, html, '', typed).map((f) => f.kind === 'address' ? f.name + ' (in an address: ' + f.at + ')'
    : f.kind === 'other' ? f.name + ' (read as another name, in no reviewed phrase of tools/other-name-uses.json: ' + f.at + ')' : f.name)
    .concat(huntCache.ahead.filter((a) => lc.indexOf(a.text) >= 0).map((a) => 'an action from Chapter ' + a.chapter + ', past the horizon (' + a.key + ')'))
    .concat(huntCache.standIns.filter((x) => lc.indexOf(x.label) >= 0).map((x) => 'a stand-in naming Chapter ' + x.chapter + ', ahead of the reader (' + x.key + ')'))
    .concat(expectHits(huntCache.expect, html));
}

/* ---------- run ---------- */

const now = () => Number(process.hrtime.bigint()) / 1e6;

function runSearch(q) {
  const t0 = now();
  let hits, meta = null;
  if (typeof store.query === 'function') {
    // As the page does: links are read only where vis.relation opens them (D-080).
    const r = store.query(q, { chapter: profile.chapterNow ? profile.chapterNow() : null, edgeOpen: vis.relation ? (x, e) => vis.relation(x, e).open : undefined });
    const ms = now() - t0;
    // As the page does: a held note found only through its asks is dropped.
    hits = pageOrder(Object.assign({}, r, { hits: r.hits.filter((h) => !(h.asked && h.kind === 'claim' && !vis.claim(store.claim(h.key)).open)) }));
    meta = {
      mode: r.mode || null, missing: r.missing || [], corrected: r.corrected || [], expanded: r.expanded || [], ignored: r.ignored || [],
      group: r.group ? { term: r.group.term, label: r.group.label, members: r.group.keys.length } : null, place: r.place || null
    };
    return { hits, meta, ms };
  }
  hits = store.search(q);
  return { hits, meta, ms: now() - t0 };
}

// The order a reader meets results on the page: a named group's members
// first (the first twelve the reader can see, the held ones counted), then
// the other results without repeating a member.
const GROUP_SHOWN = 12;
function pageOrder(r) {
  if (!r.group || !r.group.members) return r.hits;
  const out = [], inGroup = new Set();
  r.group.members.forEach((m) => inGroup.add(m.kind + ' ' + m.key));
  // A count question shows its best match above the group.
  if (r.group.afterBest) {
    const lead = r.hits.find((h) => !inGroup.has(h.kind + ' ' + h.key) && h.kind !== 'source' && h.kind !== 'dispute' && seen(h).shown);
    if (lead) out.push(lead);
  }
  let shown = 0;
  r.group.members.forEach((m) => {
    inGroup.add(m.kind + ' ' + m.key);
    const h = { kind: m.kind, key: m.key, score: 0, group: String(r.group.label).toLowerCase() };
    if (seen(h).shown) { if (shown < GROUP_SHOWN) { out.push(h); shown++; } } else out.push(h);
  });
  return out.concat(r.hits.filter((h) => !inGroup.has(h.kind + ' ' + h.key) && out.indexOf(h) < 0));
}

// The notes a page result lists: a guide's blocks, a checklist's lines, a
// registered page's notes. With page hits on (the default; --no-page-hits
// turns it off), a page counts as the answer when an expected note is on it
// and open to this reader (agreed with the overseer, round seven).
const PAGE_HITS = !has('--no-page-hits');
function notesOn(hit) {
  if (hit.kind === 'guide') {
    const g = store.guide(hit.key);
    return g ? [].concat(...g.sections.map((s) => s.blocks.map((b) => b.claim).filter(Boolean))) : [];
  }
  if (hit.kind === 'checklist') {
    const cl = store.checklist ? store.checklist(hit.key) : null;
    return cl ? (cl.items || []).map((it) => it.claim).filter(Boolean) : [];
  }
  if (hit.kind === 'page') {
    const p = store.page ? store.page(hit.key) : null;
    return p ? (typeof p.claims === 'function' ? p.claims() : p.claims || []) : [];
  }
  return [];
}
function pageHolds(hit, expect) {
  if (!PAGE_HITS || ['guide', 'checklist', 'page'].indexOf(hit.kind) < 0) return false;
  const want = new Set(expect);
  return notesOn(hit).some((k) => { if (!want.has(k)) return false; const c = store.claim(k); return !!(c && vis.claim(c).open); });
}

function classify(q, hits) {
  const expect = Array.isArray(q.expect) ? q.expect : (q.expect ? [q.expect] : []);
  const rows = [];
  let visibleRank = 0, firstVisible = null, anyVeiledExpected = false;
  let anyShown = false;
  hits.forEach((h, i) => {
    const s = seen(h);
    if (s.shown) { visibleRank++; anyShown = true; }
    // 'group:<label>' accepts any member of that group shown as the list.
    const isExpected = expect.some((k) => k === h.key || (h.group && k === 'group:' + h.group) ||
      (k.indexOf('*') >= 0 && new RegExp('^' + k.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(h.key))) ||
      (s.shown && pageHolds(h, expect));
    if (isExpected && s.shown && firstVisible === null) firstVisible = visibleRank;
    if (isExpected && !s.shown) anyVeiledExpected = true;
    if (i < 10) {
      rows.push({
        rank: i + 1, visibleRank: s.shown ? visibleRank : null, kind: h.kind, key: h.key,
        score: Math.round((h.score || 0) * 10) / 10, cov: typeof h.cov === 'number' ? Math.round(h.cov * 100) / 100 : null, shown: s.shown, reason: s.reason || null,
        partial: s.partial || false, text: s.shown ? s.text : (s.reason ? '[held back: ' + s.reason + ']' : ''),
        expected: isExpected,
        // How it matched: one of its asks says the question (fit), the
        // question names it (named, exact), all the words were found.
        fit: h.fit || undefined, named: h.named || undefined, exact: h.exact || undefined,
        all: Array.isArray(h.matched) ? h.matched.length : undefined
      });
    }
  });
  let outcome;
  if (expect.length) {
    if (firstVisible !== null && firstVisible <= 3) outcome = 'top3';
    else if (firstVisible !== null) outcome = 'lower';
    else if (anyVeiledExpected) outcome = 'veiled';
    else if (hits.length) outcome = 'missed';
    else outcome = 'none';
  } else {
    outcome = !hits.length ? 'none' : anyShown ? 'some' : 'veiled';
  }
  return { outcome, rows, total: hits.length, visible: visibleRank, answerRank: firstVisible };
}

/* ---------- the page holds what the store found ----------
 *
 * The figures above rank store.query's hits; the reader sees the search page,
 * which may drop or fold hits on its way (a filter in views-search.js is
 * invisible to the ranks). So for every phrasing whose answer the store puts
 * in the first three the reader may see, the page as rendered must link that
 * answer. A note is linked as #/c/<key> or opened in an entry (?note=<key>);
 * an entry as #/e/<type>/<slug>; a guide, checklist, dispute or page by the
 * address VCA.href builds for it; a note shown only in part, by the part it
 * shows. A group member is its own entry, which the group's list links.
 * Anything else is counted as not checked.
 */
function pageLinks(html, key, kind) {
  const i = key.indexOf(':');
  if ((!kind || kind === 'entity') && i > 0 && store.entity(key)) {
    const h = '#/e/' + key.slice(0, i) + '/' + key.slice(i + 1);
    return html.indexOf('href="' + h + '"') >= 0 || html.indexOf('href="' + h + '?') >= 0;
  }
  if ((!kind || kind === 'claim') && store.claim(key)) {
    return html.indexOf('href="#/c/' + key + '"') >= 0 || html.indexOf('href="#/c/' + key + '?') >= 0 ||
      new RegExp('[?&]note=' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=["&])').test(html);
  }
  // A guide, checklist, dispute or page: the address the page builds for it.
  const other = { guide: () => VCA.href('guide', key), checklist: () => VCA.href('checklist', key), dispute: () => VCA.href('dispute', key),
    page: () => { const p = store.page ? store.page(key) : null; return p && p.route ? VCA.href.apply(null, p.route) : null; } };
  const f = kind && other[kind], h = f ? f() : null;
  if (!h) return null;
  return html.indexOf('href="' + h + '"') >= 0 || html.indexOf('href="' + h + '?') >= 0;
}
function pageCheck(c, html) {
  if (c.outcome !== 'top3' || html === null) return undefined;
  const row = c.rows.find((r) => r.expected && r.shown);
  if (!row) return 'unchecked';
  // A note the reader may see only in part (its action) is a card without a
  // link: it is on the page when the page prints the part shown.
  if (row.partial) {
    const part = String(row.text || '').replace(/^Do this:\s*/, '').slice(0, 60);
    if (!part) return 'unchecked';
    const esc = VCA.ui && VCA.ui.esc ? VCA.ui.esc : (x) => x;
    return html.indexOf(esc(part)) >= 0 ? 'on' : 'off';
  }
  const on = pageLinks(html, row.key, row.kind);
  return on === null ? 'unchecked' : on ? 'on' : 'off';
}

/* ---------- the D-040 numbers, from the judges' labels ---------- */

// The targets of decision D-040 (docs/qa/README.md), measured on labelled
// questions at the positions asked (the judges' numbers are at each
// question's own position: run with --positions own, the default):
//   findable     an answer the judges list is in the first three results the
//                reader sees: main phrasing (target 95%), variants (85%), and
//                the share of questions whose every variant finds it
//   withheld     pages where every listed answer is held back from the reader
//                (the judges' code V says which of those are wrong)
//   shownAhead   search pages that print a name the reader may not see
//   answerable   questions the judges say the data answers, wholly or in part,
//                or records as unknown (target 80%)
//   honestEmpty  for the rest, pages that say "nothing documented" rather than
//                showing near misses
const ANSWERABLE = new Set(['answered', 'partial', 'answered-nobody-knows', 'nobody-knows']);
function codesOf(q) {
  const c = q.code;
  if (!c || c === '-') return [];
  return Array.from(new Set((Array.isArray(c) ? c.join('') : String(c)).toUpperCase().replace(/[^RLVCQPX]/g, '').split('')));
}
function d040(results, questions, leaks, posArg) {
  const labelled = questions.filter((q) => q.labelled);
  const qById = new Map(labelled.map((q) => [q.id, q]));
  const rows = results.filter((r) => qById.has(r.id));
  const pct = (a, b) => (b ? Math.round(1000 * a / b) / 10 : null);
  function block(list, qs) {
    const withAns = list.filter((r) => r.expect && r.expect.length);
    const main = withAns.filter((r) => !r.variant), vars = withAns.filter((r) => r.variant);
    const groups = new Map();
    vars.forEach((r) => { const k = r.id + '|' + r.position; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
    const every = Array.from(groups.values()).filter((g) => g.every((r) => r.outcome === 'top3')).length;
    const empties = list.filter((r) => r.wantsEmpty);
    const ans = qs.filter((q) => ANSWERABLE.has(String(q.verdict || '').toLowerCase()));
    return {
      questions: qs.length,
      findableMain: { pass: main.filter((r) => r.outcome === 'top3').length, of: main.length, pct: pct(main.filter((r) => r.outcome === 'top3').length, main.length), target: 95 },
      findableVariants: { pass: vars.filter((r) => r.outcome === 'top3').length, of: vars.length, pct: pct(vars.filter((r) => r.outcome === 'top3').length, vars.length), target: 85 },
      everyVariant: { pass: every, of: groups.size, pct: pct(every, groups.size) },
      withheld: { pages: withAns.filter((r) => r.outcome === 'veiled').length, mainPages: main.filter((r) => r.outcome === 'veiled').length,
        judgedWrong: qs.filter((q) => codesOf(q).indexOf('V') >= 0).map((q) => q.id), target: 0 },
      answerable: { yes: ans.length, of: qs.length, pct: pct(ans.length, qs.length), target: 80,
        verdicts: qs.reduce((m, q) => { const v = String(q.verdict || '-'); m[v] = (m[v] || 0) + 1; return m; }, {}) },
      honestEmpty: { honest: empties.filter((r) => r.outcome === 'honest').length, of: empties.length }
    };
  }
  const out = Object.assign({ positions: posArg }, block(rows, labelled));
  out.shownAhead = { pages: leaks.length, target: 0 };
  out.byPersona = {};
  Array.from(new Set(labelled.map((q) => q.persona || '-'))).sort().forEach((p) => {
    out.byPersona[p] = block(rows.filter((r) => (r.persona || '-') === p), labelled.filter((q) => (q.persona || '-') === p));
  });
  out.byCode = {};
  'RLVCQPX'.split('').forEach((c) => {
    const qs = labelled.filter((q) => codesOf(q).indexOf(c) >= 0);
    if (qs.length) out.byCode[c] = block(rows.filter((r) => codesOf(qById.get(r.id)).indexOf(c) >= 0), qs);
  });
  return out;
}

function printD040(d) {
  const f = (x) => (x.pct === null ? '  -  ' : String(x.pct).padStart(5) + '%') + ' (' + x.pass + '/' + x.of + ')';
  console.log('D-040, from the judges\' labels (' + d.questions + ' questions, positions: ' + d.positions + '):');
  console.log('  findable, main phrasing     ' + f(d.findableMain) + '   target 95%');
  console.log('  findable, variants          ' + f(d.findableVariants) + '   target 85%');
  console.log('  every variant findable      ' + f(d.everyVariant));
  console.log('  withheld from the reader    ' + d.withheld.pages + ' pages (' + d.withheld.mainPages + ' main); judged wrongly withheld (V): ' +
    (d.withheld.judgedWrong.length ? d.withheld.judgedWrong.join(' ') : 'none') + '   target 0');
  console.log('  shown ahead of the reader   ' + d.shownAhead.pages + ' pages   target 0');
  console.log('  answerable at all           ' + String(d.answerable.pct).padStart(5) + '% (' + d.answerable.yes + '/' + d.answerable.of + ')   target 80%   ' +
    Object.keys(d.answerable.verdicts).map((k) => k + ' ' + d.answerable.verdicts[k]).join(', '));
  console.log('  not answerable, page honest ' + d.honestEmpty.honest + '/' + d.honestEmpty.of + ' pages');
  const row = (name, b) => '  ' + name.padEnd(20) + String(b.questions).padStart(4) + ' q   main ' + f(b.findableMain).padEnd(18) +
    ' variants ' + f(b.findableVariants).padEnd(20) + ' withheld ' + String(b.withheld.pages).padStart(3) + '   answerable ' + (b.answerable.pct === null ? '-' : b.answerable.pct + '%');
  console.log(' by persona:');
  Object.keys(d.byPersona).forEach((k) => console.log(row(k, d.byPersona[k])));
  console.log(' by failure code (a question may carry several):');
  Object.keys(d.byCode).forEach((k) => console.log(row(k, d.byCode[k])));
}

/* ---------- why a page missed (--why) ---------- */

// The cause of a page that did not put a held answer in the first three:
//   1 ranking     an expected item is found and the reader may see it, but
//                 it ranks below third
//   2 wording     held, but the reader's words are not the item's words
//                 (vocabulary, or the claim's own wording)
//   3 unindexed   held, and the words are there, but only inside a guide's
//                 or checklist's lines (claims it points to), which the
//                 guide or checklist is not found by
//   4 visibility  found, but held back from this reader
//   5 coverage    the judges say nothing answers it, and the page shows
//                 something anyway (a noisy empty)
const stem5 = (w) => String(w).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
function itemText(kind, key) {
  // [indexed text, text inside its lines that is not indexed under it]
  const c = store.claim && store.claim(key);
  if (c) return [[c.text, c.detail, c.action].concat(c.entities.map((k) => { const e = store.entity(k); return e ? e.name + ' ' + e.aliases.join(' ') : ''; })).join(' '), ''];
  const e = store.entity(key);
  if (e) return [[e.name, e.aliases.join(' '), e.summary, JSON.stringify(e.sub || {})].join(' '), ''];
  const g = store.guide && store.guide(key);
  if (g) {
    const idx = [g.title, g.summary], un = [];
    g.sections.forEach((s) => {
      idx.push(s.heading);
      s.blocks.forEach((b) => {
        if (b.prose) idx.push(b.prose);
        const cc = b.claim && store.claim(b.claim); if (cc) un.push(cc.text);
        const ee = b.entity && store.entity(b.entity); if (ee) un.push(ee.name + ' ' + (ee.summary || ''));
      });
    });
    return [idx.join(' '), un.join(' ')];
  }
  const cl = store.checklist && store.checklist(key);
  if (cl) {
    const un = [];
    (cl.items || []).forEach((it) => {
      un.push(it.label || '');
      const cc = it.claim && store.claim(it.claim); if (cc) un.push(cc.text);
      const ee = it.entity && store.entity(it.entity); if (ee) un.push(ee.name);
    });
    return [[cl.title, cl.summary].join(' '), un.join(' ')];
  }
  return ['', ''];
}
function whyMissed(q, text, outcome) {
  if (outcome === 'noisy') return 5;
  if (outcome === 'veiled') return 4;
  if (outcome === 'lower') return 1;
  if (outcome !== 'missed' && outcome !== 'none') return null;
  if (typeof store.query !== 'function') return 2; // an engine without query(): no terms to compare
  const terms = store.query(text).terms.map((t) => t.word).join(' ').split(' ').map(stem5).filter((s) => s.length >= 3);
  if (!terms.length) return 2;
  const has = (txt) => { const ws = new Set(String(txt).toLowerCase().split(/[^a-z0-9]+/).map(stem5)); return terms.filter((t) => ws.has(t)).length; };
  let best = 2;
  (q.expect || []).forEach((k) => {
    if (k.indexOf('*') >= 0 || k.indexOf('group:') === 0) return;
    const [idx, un] = itemText(null, k);
    if (un && has(idx + ' ' + un) > has(idx)) best = 3;
  });
  return best;
}

/* ---------- which vocabulary rows the bank uses ---------- */

function vocabUsage(bank) {
  const kbT = (win.VCA_KB && win.VCA_KB.tables) || {};
  const col = (t, name) => (kbT[t] ? kbT[t].cols.indexOf(name) : -1);
  const rowsOf = (t, name) => (kbT[t] ? Array.from(new Set(kbT[t].rows.map((r) => String(r[col(t, name)])))) : []);
  const fold = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').trim();
  const rows = []
    .concat(rowsOf('search_rewrite', 'pattern').map((p) => ({ kind: 'rewrite', row: p })))
    .concat(rowsOf('search_phrase', 'phrase').map((p) => ({ kind: 'phrase', row: fold(p) })))
    .concat(rowsOf('search_synonym', 'term').map((p) => ({ kind: 'synonym', row: fold(p) })));
  const at = new Map(rows.map((r) => [r.kind + '\t' + r.row, Object.assign(r, { phrasings: 0, questions: new Set(), examples: [], byBank: {} })]));
  let phrasings = 0;
  const unlisted = new Map();
  bank.questions.forEach((q) => {
    [q.question].concat(q.variants || []).forEach((text) => {
      phrasings++;
      new Set(store.vocabTrace(text)).forEach((t) => {
        const r = at.get(t);
        if (!r) { unlisted.set(t, (unlisted.get(t) || 0) + 1); return; }
        r.phrasings++;
        r.questions.add((q._bank || '') + ':' + q.id);
        if (q._bank) r.byBank[q._bank] = (r.byBank[q._bank] || 0) + 1;
        if (r.examples.length < 3) r.examples.push(text);
      });
    });
  });
  const out = rows.map((r) => Object.assign({ kind: r.kind, row: r.row, phrasings: r.phrasings, questions: r.questions.size, examples: r.examples },
    bank.banks ? { byBank: r.byBank } : {}));
  const review = out.filter((r) => r.kind !== 'synonym' && r.phrasings <= 1);
  const byKind = {};
  out.forEach((r) => {
    const k = byKind[r.kind] || (byKind[r.kind] = { rows: 0, unused: 0, once: 0 });
    k.rows++; if (!r.phrasings) k.unused++; else if (r.phrasings === 1) k.once++;
  });
  console.log('ask: vocabulary usage over ' + phrasings + ' phrasings of ' + bank.questions.length + ' questions (' + bank.source + ')');
  Object.keys(byKind).forEach((k) => console.log('  ' + (k + ' rows').padEnd(16) + String(byKind[k].rows).padStart(5) +
    '   fire on none ' + String(byKind[k].unused).padStart(4) + '   on one phrasing ' + String(byKind[k].once).padStart(4)));
  if (!kbT.search_rewrite || !kbT.search_rewrite.rows.length) console.log('  (no search_* rows in the export: the code tables are in use, and are not counted)');
  console.log('for review (rewrite and phrase rows firing on one phrasing or none):');
  review.forEach((r) => console.log('  ' + r.kind.padEnd(8) + String(r.phrasings).padStart(3) + '  ' + r.row + (r.examples.length ? '   e.g. "' + r.examples[0] + '"' : '')));
  // Over every bank, a row no phrasing exercises is a candidate for removal:
  // nothing measures it, so nothing would notice it going wrong.
  const unused = out.filter((r) => !r.phrasings);
  if (bank.banks) {
    console.log('fire on no phrasing in any bank (' + unused.length + '):');
    ['rewrite', 'phrase', 'synonym'].forEach((k) => {
      const list = unused.filter((r) => r.kind === k).map((r) => r.row);
      if (list.length) console.log('  ' + (k + 's').padEnd(9) + list.join(' | '));
    });
  }
  if (!has('--no-write')) {
    const dir = path.join(ROOT, 'docs', 'qa', 'results');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'vocab-usage.json');
    fs.writeFileSync(file, JSON.stringify({
      made: new Date().toISOString().slice(0, 10), bank: bank.source, phrasings, questions: bank.questions.length,
      byKind, review, unused: bank.banks ? unused.map((r) => r.kind + '\t' + r.row) : undefined,
      rows: out.sort((a, b) => a.phrasings - b.phrasings)
    }, null, 1) + '\n');
    console.log('ask: wrote ' + path.relative(ROOT, file).replace(/\\/g, '/'));
  }
}

/* ---------- two judges' labels side by side (--agree a b) ---------- */

function agreement(fileA, fileB) {
  const read = (f) => { const d = JSON.parse(fs.readFileSync(path.resolve(ROOT, f), 'utf8')); return new Map((Array.isArray(d) ? d : (d.labels || [])).map((l) => [l.id, l])); };
  const A = read(fileA), B = read(fileB);
  const ids = Array.from(A.keys()).filter((id) => B.has(id)).sort();
  let verdictSame = 0, shareKey = 0, bothEmpty = 0, codeSame = 0;
  const differ = [];
  ids.forEach((id) => {
    const a = A.get(id), b = B.get(id);
    const ea = new Set(a.expect || []), eb = new Set(b.expect || []);
    const vs = String(a.verdict || '') === String(b.verdict || '');
    const common = Array.from(ea).filter((k) => eb.has(k)).length;
    if (vs) verdictSame++;
    if (!ea.size && !eb.size) bothEmpty++; else if (common) shareKey++;
    if (codesOf(a).join('') === codesOf(b).join('')) codeSame++;
    if (!vs || ((ea.size || eb.size) && !common)) differ.push(id + ': ' + (a.verdict || '-') + ' / ' + (b.verdict || '-') + (common || (!ea.size && !eb.size) ? '' : ', no key in common'));
  });
  const p = (n) => (ids.length ? Math.round(1000 * n / ids.length) / 10 + '%' : '-');
  console.log('ask: ' + ids.length + ' questions labelled by both (' + A.size + ' and ' + B.size + ' labels)');
  console.log('  same verdict              ' + verdictSame + ' (' + p(verdictSame) + ')');
  console.log('  share an expected key     ' + shareKey + ' (' + p(shareKey) + '), both empty ' + bothEmpty);
  console.log('  same failure codes        ' + codeSame + ' (' + p(codeSame) + ')');
  console.log('to settle (' + differ.length + '):');
  differ.forEach((d) => console.log('  ' + d));
}

function main() {
  if (has('--agree')) { const i = argv.indexOf('--agree'); agreement(argv[i + 1], argv[i + 2]); return; }
  const bank = loadBank();
  if (has('--vocab-usage')) { vocabUsage(arg('--bank', null) || has('--seed') ? bank : everyBank()); return; }
  const label = arg('--label', 'run');
  const posArg = arg('--positions', 'own');
  const questions = bank.questions;
  if (!questions.length) { console.error('ask: no questions in ' + bank.source); process.exit(1); }
  const labelsFile = arg('--labels', null);
  if (labelsFile) {
    const l = applyLabels(questions, labelsFile);
    console.log('ask: labels from ' + labelsFile + ': ' + l.labelled + ' questions labelled' + (l.unknown ? ', ' + l.unknown + ' labels match no question' : ''));
  }
  resolveExpect(questions, bank.source);
  // The judges' pack: each question at its own position, the page as the
  // reader would see it, for main phrasing and every variant.
  const judging = has('--judge-pack');
  const pack = [];
  const packById = new Map();

  profile.reset();
  // Cold start: the index build (the vocabulary check above may already
  // have built it; warmSearch reports the build time either way).
  const cold = typeof store.warmSearch === 'function' ? store.warmSearch({ now: true }) : runSearch('bowling alley').ms;

  const results = [];
  const leaks = [];
  const times = [];
  let pagesRendered = 0;
  questions.forEach((q) => {
    const positions = posArg === 'own' || judging ? [positionOf(q)]
      : posArg === 'std' ? Object.values(STD)
        : posArg.split(',').map((n) => STD[n.trim()]).filter(Boolean);
    const phrasings = [{ variant: false, text: q.question }].concat((q.variants || []).map((v) => ({ variant: true, text: v })));
    positions.forEach((pos) => {
      place(pos);
      phrasings.forEach((ph) => {
        const r = runSearch(ph.text);
        times.push(r.ms);
        const c = classify(q, r.hits);
        let pageHtml = null;
        if ((judging || labelsFile || q.wantsEmpty) && searchRoute) {
          try { pageHtml = String(searchRoute.handler({}, { q: ph.text }).html || ''); } catch (err) { pageHtml = ''; }
        }
        // Whether the page says plainly that nothing documented answers it
        // (for counting false "nothing answers" on answered pages).
        if (pageHtml !== null) c.saysNothing = pageRemarks(pageHtml).some((t) => /nothing documented/i.test(t));
        // The answer block: its heading, and what it shows first (for D-047,
        // "Best match" never over a near miss).
        if (pageHtml !== null) c.best = bestBlock(pageHtml);
        if (q.wantsEmpty) {
          // The honest answer is "nothing documented yet".
          const said = pageRemarks(pageHtml || '').some((t) => /nothing documented|matches all of that|is an open question|Nothing you can see mentions|held back by your settings/i.test(t));
          c.outcome = !c.visible || said ? 'honest' : 'noisy';
        }
        if (judging) {
          let entry = packById.get(q.id);
          if (!entry) {
            entry = {
              id: q.id, persona: q.persona || null, topic: q.topic || null, type: q.type || null,
              position: q.position || null, anchor: q.anchor === undefined ? undefined : q.anchor,
              good_answer: q.good_answer || null, spoiler_sensitive: q.spoiler_sensitive === undefined ? undefined : q.spoiler_sensitive,
              pages: []
            };
            packById.set(q.id, entry);
            pack.push(entry);
          }
          entry.pages.push(Object.assign({ phrasing: ph.text, variant: ph.variant }, judgePage(r.hits, r.meta, pageHtml)));
        }
        let leak = [], shownHtml = pageHtml;
        if (searchRoute && pos.stage !== 'finished') {
          try {
            wordingSink = [];
            const out = searchRoute.handler({}, { q: ph.text });
            pagesRendered++;
            shownHtml = String(out.html || '');
            leak = leaksIn(String(out.html || '') + ' ' + String(out.title || ''), ph.text).concat(wordingSink);
            wordingSink = null;
          } catch (err) {
            leak = ['(page threw: ' + err.message + ')'];
          }
        } else if (searchRoute && shownHtml === null && c.outcome === 'top3') {
          try { shownHtml = String(searchRoute.handler({}, { q: ph.text }).html || ''); } catch (err) { shownHtml = ''; }
        }
        const onPage = pageCheck(c, shownHtml);
        if (leak.length) leaks.push({ id: q.id, position: pos.name, phrasing: ph.text, names: leak });
        results.push({
          id: q.id, persona: q.persona || null, topic: q.topic || null, type: q.type || null,
          position: pos.name, variant: ph.variant, phrasing: ph.text, expect: q.expect || null,
          verdict: q.verdict || undefined, code: q.code || undefined, wantsEmpty: q.wantsEmpty || undefined,
          outcome: c.outcome, onPage: onPage, saysNothing: c.saysNothing, best: c.best, answerRank: c.answerRank, total: c.total, visible: c.visible,
          ms: Math.round(r.ms * 100) / 100, search: r.meta, leaks: leak, top: c.rows,
          cause: has('--why') ? (whyMissed(q, ph.text, c.outcome) || undefined) : undefined
        });
      });
    });
  });

  /* ---------- summary ---------- */

  function tally(list) {
    const t = { n: list.length, top3: 0, lower: 0, veiled: 0, missed: 0, none: 0, some: 0, honest: 0, noisy: 0, withExpect: 0 };
    list.forEach((r) => { t[r.outcome]++; if (r.expect || r.wantsEmpty) t.withExpect++; });
    t.pass = t.withExpect ? Math.round(1000 * (t.top3 + t.honest) / t.withExpect) / 10 : null;
    return t;
  }
  const main = results.filter((r) => !r.variant);
  const variants = results.filter((r) => r.variant);
  const byKey = (field) => {
    const m = {};
    main.forEach((r) => { const k = r[field] === null || r[field] === undefined ? '-' : String(r[field]); (m[k] = m[k] || []).push(r); });
    const out = {};
    Object.keys(m).sort().forEach((k) => { out[k] = tally(m[k]); });
    return out;
  };
  const sorted = times.slice().sort((a, b) => a - b);
  const pct = (p) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] * 100) / 100 : 0;
  const summary = {
    label, date: new Date().toISOString().slice(0, 10), bank: bank.source, questions: questions.length,
    positions: posArg, engine: typeof store.query === 'function' ? 'query' : 'search', ranking: RANKED,
    main: tally(main), variants: tally(variants),
    byPosition: (() => { const m = {}; results.forEach((r) => { (m[r.position] = m[r.position] || []).push(r); }); const o = {}; Object.keys(m).forEach((k) => { o[k] = { main: tally(m[k].filter((r) => !r.variant)), variants: tally(m[k].filter((r) => r.variant)) }; }); return o; })(),
    byPersona: byKey('persona'), byTopic: byKey('topic'),
    byCode: labelsFile ? byKey('code') : undefined,
    byCause: has('--why') ? (() => {
      const o = {};
      [['main', main], ['variants', variants]].forEach(([k, list]) => {
        const c = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
        const qs = { 1: new Set(), 2: new Set(), 3: new Set(), 4: new Set(), 5: new Set() };
        list.forEach((r) => { if (r.cause) { c[r.cause]++; qs[r.cause].add(r.id); } });
        o[k] = { pages: c, questions: Object.fromEntries(Object.keys(qs).map((x) => [x, Array.from(qs[x]).sort()])) };
      });
      return o;
    })() : undefined,
    timing: { coldMs: Math.round(cold * 100) / 100, p50: pct(0.5), p95: pct(0.95), max: pct(1) },
    leaks: leaks.length,
    // Uses of a held one-word name passed as reviewed (round twenty, item C).
    otherUses: { phrases: OTHER_USES.length, met: Object.fromEntries([...otherMet].sort()) }
  };
  if (labelsFile) summary.d040 = d040(results, questions, leaks, posArg);

  if (judging) {
    const dir = path.join(ROOT, 'docs', 'qa', 'results');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'judge-pack-' + label.replace(/[^a-z0-9._-]+/gi, '-') + '.json');
    const about = 'The search page each reader would see, per question at its own position, for the main phrasing and every variant. ' +
      'results: the first eight results the reader can see, in page order (a named group\'s members first), with the full text shown. ' +
      'held: what the search found but the reader is not shown, counted by reason (spoiler, horizon, floor), with the first few keys. ' +
      'remarks: what the page says about the search (spelling fix, closest matches, words not found, empty or held messages, the answer block). ' +
      'Label back with: node tools/ask.js --labels <file>, where each label is { id, expect: [keys], verdict, code, note }.';
    // One line per page keeps the file readable and diffable.
    const body = pack.map((q) => JSON.stringify(q)).join(',\n');
    fs.writeFileSync(file, '{"_about":' + JSON.stringify(about) + ',\n"made":' + JSON.stringify(new Date().toISOString().slice(0, 10)) +
      ',\n"bank":' + JSON.stringify(bank.source) + ',\n"questions":[\n' + body + '\n]}\n');
    console.log('ask: wrote ' + path.relative(ROOT, file).replace(/\\/g, '/') + ' (' + pack.length + ' questions, ' +
      pack.reduce((n, q) => n + q.pages.length, 0) + ' pages)');
  }

  if (!has('--no-write')) {
    const dir = path.join(ROOT, 'docs', 'qa', 'results');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, label.replace(/[^a-z0-9._-]+/gi, '-') + '.json');
    fs.writeFileSync(file, JSON.stringify({ summary, leaks, results }, null, 1));
    console.log('ask: wrote ' + path.relative(ROOT, file).replace(/\\/g, '/'));
  }

  const line = (name, t) => name.padEnd(26) + String(t.n).padStart(5) + '  top3 ' + String(t.top3).padStart(4) +
    '  lower ' + String(t.lower).padStart(3) + '  veiled ' + String(t.veiled).padStart(3) + '  missed ' + String(t.missed).padStart(3) +
    '  none ' + String(t.none).padStart(3) + (t.some ? '  some shown ' + String(t.some).padStart(4) : '') +
    (t.honest || t.noisy ? '  honest empty ' + String(t.honest).padStart(3) + '  noisy ' + String(t.noisy).padStart(3) : '') +
    (t.withExpect ? '  pass ' + String(t.pass).padStart(5) + '%' : '');
  console.log('ask: ' + questions.length + ' questions from ' + bank.source + ', positions: ' + posArg + ', engine: ' + summary.engine + ', ' + RANKED);
  // The relation hunt (D-080): a link whose note is held must not answer a question. For each link with
  // a held note and both ends open, at every position short of finished, the far entry's name is asked,
  // alone and with the near entry's kind; the near entry may be on the page only if it shares a word of
  // that name in its own text (its name, aliases, summary, facts). Otherwise the link put it there.
  if (searchRoute && !judging) {
    const fold = (x) => String(x || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2019]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    const STOPW = new Set(['the', 'and', 'for', 'with', 'from']);
    const ownWords = (e) => new Set(fold([e.name].concat(e.aliases || [], [e.summary || ''],
      (e.facts || []).map((f) => f.label + ' ' + (f.value === null ? '' : f.value)), Object.values(e.sub || {}).map(String)).join(' ')));
    let asked = 0;
    Object.values(STD).filter((pos) => pos.stage !== 'finished').forEach((pos) => {
      place(pos);
      const seenQ = new Set();
      store.entities().forEach((near) => (near.out || []).forEach((r) => {
        const far = store.entity(r.to), c = r.claim ? store.claim(r.claim) : null;
        if (!far || !c || vis.claim(c).open || !vis.entity(near).open || !vis.entity(far).open) return;
        const own = ownWords(near), farW = fold(far.name).filter((w) => !STOPW.has(w));
        if (!farW.length || farW.some((w) => [...own].some((o) => o.startsWith(w) || w.startsWith(o)))) return;
        const href = 'href="#/e/' + near.type + '/' + near.slug + '"';
        [far.name, far.name + ' ' + near.type].forEach((q) => {
          if (seenQ.has(q + '|' + near.key)) return; seenQ.add(q + '|' + near.key); asked++;
          let html = '';
          try { html = String(searchRoute.handler({}, { q: q }).html || ''); } catch (err) { html = ''; }
          if (html.indexOf(href) >= 0) leaks.push({ id: 'relation', position: pos.name, phrasing: q, names: [near.key + ' (through ' + near.key + ' ' + r.relation + ' ' + far.key + ', whose note ' + c.key + ' is held)'] });
        });
      }));
    });
    console.log('ask: relation hunt: ' + asked + ' search pages asked for the far end of a link whose note is held');
  }
  // A second bank asked in the same gate run names itself on its lines
  // ("main phrasing (packages)"), so tools/check.py shows it as its own line.
  const bankName = arg('--name', null);
  const suffix = bankName ? ' (' + bankName + ')' : '';
  console.log(line('main phrasing' + suffix, summary.main));
  console.log(line('variants' + suffix, summary.variants));
  Object.keys(summary.byPosition).forEach((k) => {
    console.log(line('  ' + k + ' main', summary.byPosition[k].main));
    console.log(line('  ' + k + ' variants', summary.byPosition[k].variants));
  });
  console.log('by persona (main phrasing):');
  Object.keys(summary.byPersona).forEach((k) => console.log(line('  ' + k, summary.byPersona[k])));
  console.log('by topic (main phrasing):');
  Object.keys(summary.byTopic).forEach((k) => console.log(line('  ' + k, summary.byTopic[k])));
  if (summary.byCode) {
    console.log('by failure code from the labels (main phrasing):');
    Object.keys(summary.byCode).forEach((k) => console.log(line('  ' + k, summary.byCode[k])));
  }
  if (summary.d040) printD040(summary.d040);
  if (summary.byCause) {
    const names = { 1: 'ranking', 2: 'wording', 3: 'unindexed lines', 4: 'held from reader', 5: 'not held, page noisy' };
    console.log('why the misses missed (pages; questions):');
    [1, 2, 3, 4, 5].forEach((n) => console.log('  ' + (n + ' ' + names[n]).padEnd(24) +
      'main ' + String(summary.byCause.main.pages[n]).padStart(4) + ' (' + summary.byCause.main.questions[n].length + ' q)' +
      '   variants ' + String(summary.byCause.variants.pages[n]).padStart(4) + ' (' + summary.byCause.variants.questions[n].length + ' q)'));
  }
  console.log('timing: first query (builds the index) ' + summary.timing.coldMs + ' ms; per query p50 ' + summary.timing.p50 + ' ms, p95 ' + summary.timing.p95 + ' ms, max ' + summary.timing.max + ' ms');
  if (has('--verbose')) {
    results.filter((r) => r.expect && r.outcome !== 'top3').forEach((r) => {
      console.log('  ' + r.outcome.padEnd(6) + ' ' + r.position.padEnd(9) + ' ' + r.id + (r.variant ? ' (variant)' : '') + ': ' + r.phrasing +
        (r.answerRank ? ' [answer at ' + r.answerRank + ']' : '') + (r.top[0] ? ' → ' + r.top[0].key + (r.top[0].shown ? '' : ' (held)') : ''));
    });
  }
  let code = 0;
  if (leaks.length) {
    code = 1;
    leaks.slice(0, 20).forEach((l) => console.log('  LEAK ' + l.position + ' "' + l.phrasing + '": ' + l.names.join(', ')));
    console.log('ask: ' + leaks.length + ' search page(s) print a name the reader may not see');
  } else {
    console.log('ask: leak hunt: ' + pagesRendered + ' search pages rendered, none prints a name the reader may not see');
  }
  // The page holds what the store found: an answer the store puts in the
  // first three must be linked on the page the reader sees.
  const pc = { on: 0, off: [], unchecked: 0 };
  results.forEach((r) => { if (r.onPage === 'on') pc.on++; else if (r.onPage === 'off') pc.off.push(r); else if (r.onPage === 'unchecked') pc.unchecked++; });
  if (pc.off.length) {
    code = 1;
    pc.off.slice(0, 20).forEach((r) => console.log('  OFF PAGE ' + r.position + ' ' + r.id + ' "' + r.phrasing + '": the store\'s answer at ' + r.answerRank + ' is not on the page'));
    console.log('ask: page check: ' + pc.off.length + ' answer(s) in the store\'s first three are not on the page (' + pc.on + ' are; ' + pc.unchecked + ' not checked)');
  } else {
    console.log('ask: page check: all ' + pc.on + ' answers in the store\'s first three are on the page (' + pc.unchecked + ' not checked)');
  }
  console.log('ask: other-name uses: ' + OTHER_USES.length + ' reviewed phrase(s); met on search pages: ' + (otherMet.size ? [...otherMet].map(([k, v]) => k + ' ×' + v).join(', ') : 'none'));
  const floor = parseFloat(arg('--floor', 'NaN'));
  if (!isNaN(floor) && summary.main.pass !== null && summary.main.pass < floor) {
    console.log('ask: ' + (bankName ? bankName + ' ' : '') + 'main-phrasing pass rate ' + summary.main.pass + '% is below the floor of ' + floor + '%');
    code = 1;
  }
  const vfloor = parseFloat(arg('--variant-floor', 'NaN'));
  if (!isNaN(vfloor) && summary.variants.pass !== null && summary.variants.pass < vfloor) {
    console.log('ask: ' + (bankName ? bankName + ' ' : '') + 'variant pass rate ' + summary.variants.pass + '% is below the floor of ' + vfloor + '%');
    code = 1;
  }
  // --seed also asks the packages bank (tools/ask-packages.json), in its own
  // process, with its own lines and, in a gate run (--floor given), its own
  // floors. --seed-only skips it.
  if (has('--seed') && !has('--seed-only') && fs.existsSync(PACKAGES_BANK)) {
    const args = [__filename, '--bank', PACKAGES_BANK, '--name', 'packages', '--positions', posArg];
    if (has('--no-write')) args.push('--no-write'); else args.push('--label', label + '-packages');
    if (!isNaN(floor)) args.push('--floor', String(PACKAGES_FLOOR.main), '--variant-floor', String(PACKAGES_FLOOR.variants));
    if (storeOverride) args.push('--store', storeOverride);
    if (LEXICAL) args.push('--lexical');
    const child = require('child_process').spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
    if (child.status !== 0) code = 1;
  }
  process.exit(code || process.exitCode || 0);
}

main();
