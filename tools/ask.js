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
 *   --seed              use tools/ask-seed.json whatever else exists
 *   --label <name>      results go to docs/qa/results/<name>.json (default: run)
 *   --positions <list>  own | std | a comma list of first,ch3c1,ch3c2,finished
 *                       own: each question's own position (default)
 *                       std: all four standard positions
 *   --no-write          print the summary only
 *   --floor <pct>       exit 1 when the main-phrasing pass rate is below pct
 *   --variant-floor <pct>  the same for variants
 *   --verbose           list every phrasing that did not pass
 *   --store <file>      load this file in place of js/store.js (to measure
 *                       an earlier search engine against the same questions)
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
function arg(name, dflt) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt;
}
const has = (name) => argv.includes(name);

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
    'js/views-play.js', 'js/views-ref.js', 'js/views-know.js', 'js/lab.js', 'js/app.js'];
  const index = path.join(ROOT, 'index.html');
  if (!fs.existsSync(index)) return fallback;
  const html = fs.readFileSync(index, 'utf8');
  const found = [];
  const re = /<script\b[^>]*\bsrc="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) found.push(m[1].replace(/\?.*$/, ''));
  return found.length ? found.filter((f) => !/^https?:/.test(f)) : fallback;
}

const storeOverride = arg('--store', null);
for (const rel of scriptOrder()) {
  const file = rel === 'js/store.js' && storeOverride ? path.resolve(storeOverride) : path.join(ROOT, rel);
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: rel });
}
const VCA = win.VCA;
if (!VCA || !VCA.store || !VCA.store.ready) {
  console.error('ask: the knowledge base did not load');
  process.exit(1);
}
const { store, profile, vis } = VCA;
const searchRoute = (VCA._routes || []).find((r) => r.pattern === '/search');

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
    if (v.action) return { shown: true, partial: true, reason: v.reason, text: '[instruction only] ' + red(c.action) };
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
    const v = vis.item({ spoiler: g.spoiler || 0 });
    return v.open ? { shown: true, text: red(g.title) } : { shown: false, reason: v.reason, text: '' };
  }
  if (hit.kind === 'checklist') {
    const cl = store.checklist(hit.key);
    if (!cl) return { shown: false, reason: 'missing', text: '' };
    const v = vis.item({ spoiler: cl.spoiler || 0 });
    return v.open ? { shown: true, text: red(cl.title) } : { shown: false, reason: v.reason, text: '' };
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

function leaksIn(html, typed) {
  if (!vis.veiledNames) return [];
  const names = vis.veiledNames();
  // The reader's own words go back into the field and the headline as typed;
  // a name the reader typed is not a leak. Strip every occurrence of the
  // typed text before hunting.
  let hay = decode(html);
  if (typed) hay = hay.split(typed).join(' ');
  const typedLc = String(typed || '').toLowerCase();
  const out = [];
  const lcHay = hay.toLowerCase();
  names.forEach((n) => {
    if (typedLc && typedLc.indexOf(n.toLowerCase()) >= 0) return;
    if (hay.indexOf(n) >= 0 && new RegExp('(^|[^A-Za-z0-9])' + escapeRe(n) + '(?![A-Za-z0-9])').test(hay)) { out.push(n); return; }
    // The name without its article ("Cartel Heist" for "The Cartel Heist"),
    // when what is left is two words or more.
    const bare = n.replace(/^(the|a|an)\s+/i, '');
    if (bare !== n && bare.split(/\s+/).length >= 2 && (!typedLc || typedLc.indexOf(bare.toLowerCase()) < 0) &&
        new RegExp('(^|[^A-Za-z0-9])' + escapeRe(bare) + '(?![A-Za-z0-9])').test(hay)) { out.push(n + ' (as "' + bare + '")'); return; }
    // The name spelled as an address ("cartel_heist", "cartel-heist") in a
    // link: two words or more, so single common words are not flagged.
    const words = bare.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
    if (words.length >= 2 && (!typedLc || typedLc.indexOf(words.join(' ')) < 0)) {
      const slug = new RegExp('(^|[^a-z0-9])' + words.map(escapeRe).join('[-_]') + '(?![a-z0-9])');
      const hrefs = lcHay.match(/href="[^"]*"/g) || [];
      if (hrefs.some((h) => slug.test(h))) out.push(n + ' (in an address)');
    }
  });
  return out;
}

/* ---------- run ---------- */

const now = () => Number(process.hrtime.bigint()) / 1e6;

function runSearch(q) {
  const t0 = now();
  let hits, meta = null;
  if (typeof store.query === 'function') {
    const r = store.query(q);
    hits = r.hits;
    meta = { mode: r.mode || null, missing: r.missing || [], corrected: r.corrected || [], expanded: r.expanded || [], ignored: r.ignored || [] };
  } else {
    hits = store.search(q);
  }
  return { hits, meta, ms: now() - t0 };
}

function classify(q, hits) {
  const expect = Array.isArray(q.expect) ? q.expect : (q.expect ? [q.expect] : []);
  const rows = [];
  let visibleRank = 0, firstVisible = null, anyVeiledExpected = false;
  let anyShown = false;
  hits.forEach((h, i) => {
    const s = seen(h);
    if (s.shown) { visibleRank++; anyShown = true; }
    const isExpected = expect.some((k) => k === h.key ||
      (k.indexOf('*') >= 0 && new RegExp('^' + k.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(h.key)));
    if (isExpected && s.shown && firstVisible === null) firstVisible = visibleRank;
    if (isExpected && !s.shown) anyVeiledExpected = true;
    if (i < 10) {
      rows.push({
        rank: i + 1, visibleRank: s.shown ? visibleRank : null, kind: h.kind, key: h.key,
        score: Math.round((h.score || 0) * 10) / 10, shown: s.shown, reason: s.reason || null,
        partial: s.partial || false, text: s.shown ? s.text : (s.reason ? '[held back: ' + s.reason + ']' : ''),
        expected: isExpected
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

function main() {
  const bank = loadBank();
  const label = arg('--label', 'run');
  const posArg = arg('--positions', 'own');
  const questions = bank.questions;
  if (!questions.length) { console.error('ask: no questions in ' + bank.source); process.exit(1); }

  // Cold start: the first query builds the index.
  profile.reset();
  const cold = runSearch('bowling alley').ms;

  const results = [];
  const leaks = [];
  const times = [];
  let pagesRendered = 0;
  questions.forEach((q) => {
    const positions = posArg === 'own' ? [positionOf(q)]
      : posArg === 'std' ? Object.values(STD)
        : posArg.split(',').map((n) => STD[n.trim()]).filter(Boolean);
    const phrasings = [{ variant: false, text: q.question }].concat((q.variants || []).map((v) => ({ variant: true, text: v })));
    positions.forEach((pos) => {
      place(pos);
      phrasings.forEach((ph) => {
        const r = runSearch(ph.text);
        times.push(r.ms);
        const c = classify(q, r.hits);
        let leak = [];
        if (searchRoute && pos.stage !== 'finished') {
          try {
            const out = searchRoute.handler({}, { q: ph.text });
            pagesRendered++;
            leak = leaksIn(String(out.html || '') + ' ' + String(out.title || ''), ph.text);
          } catch (err) {
            leak = ['(page threw: ' + err.message + ')'];
          }
        }
        if (leak.length) leaks.push({ id: q.id, position: pos.name, phrasing: ph.text, names: leak });
        results.push({
          id: q.id, persona: q.persona || null, topic: q.topic || null, type: q.type || null,
          position: pos.name, variant: ph.variant, phrasing: ph.text, expect: q.expect || null,
          outcome: c.outcome, answerRank: c.answerRank, total: c.total, visible: c.visible,
          ms: Math.round(r.ms * 100) / 100, search: r.meta, leaks: leak, top: c.rows
        });
      });
    });
  });

  /* ---------- summary ---------- */

  function tally(list) {
    const t = { n: list.length, top3: 0, lower: 0, veiled: 0, missed: 0, none: 0, some: 0, withExpect: 0 };
    list.forEach((r) => { t[r.outcome]++; if (r.expect) t.withExpect++; });
    t.pass = t.withExpect ? Math.round(1000 * t.top3 / t.withExpect) / 10 : null;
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
    positions: posArg, engine: typeof store.query === 'function' ? 'query' : 'search',
    main: tally(main), variants: tally(variants),
    byPosition: (() => { const m = {}; results.forEach((r) => { (m[r.position] = m[r.position] || []).push(r); }); const o = {}; Object.keys(m).forEach((k) => { o[k] = { main: tally(m[k].filter((r) => !r.variant)), variants: tally(m[k].filter((r) => r.variant)) }; }); return o; })(),
    byPersona: byKey('persona'), byTopic: byKey('topic'),
    timing: { coldMs: Math.round(cold * 100) / 100, p50: pct(0.5), p95: pct(0.95), max: pct(1) },
    leaks: leaks.length
  };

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
    (t.withExpect ? '  pass ' + String(t.pass).padStart(5) + '%' : '');
  console.log('ask: ' + questions.length + ' questions from ' + bank.source + ', positions: ' + posArg + ', engine: ' + summary.engine);
  console.log(line('main phrasing', summary.main));
  console.log(line('variants', summary.variants));
  Object.keys(summary.byPosition).forEach((k) => {
    console.log(line('  ' + k + ' main', summary.byPosition[k].main));
    console.log(line('  ' + k + ' variants', summary.byPosition[k].variants));
  });
  console.log('by persona (main phrasing):');
  Object.keys(summary.byPersona).forEach((k) => console.log(line('  ' + k, summary.byPersona[k])));
  console.log('by topic (main phrasing):');
  Object.keys(summary.byTopic).forEach((k) => console.log(line('  ' + k, summary.byTopic[k])));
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
  const floor = parseFloat(arg('--floor', 'NaN'));
  if (!isNaN(floor) && summary.main.pass !== null && summary.main.pass < floor) {
    console.log('ask: main-phrasing pass rate ' + summary.main.pass + '% is below the floor of ' + floor + '%');
    code = 1;
  }
  const vfloor = parseFloat(arg('--variant-floor', 'NaN'));
  if (!isNaN(vfloor) && summary.variants.pass !== null && summary.variants.pass < vfloor) {
    console.log('ask: variant pass rate ' + summary.variants.pass + '% is below the floor of ' + vfloor + '%');
    code = 1;
  }
  process.exit(code || process.exitCode || 0);
}

main();
