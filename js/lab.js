/* Vice City Almanac · lab.js
 *
 * #/lab: the database, made tangible. A schema browser built from the
 * export that is already in the page (window.VCA_KB, window.VCA_SCHEMA),
 * and an SQL console that, only when the reader asks, fetches SQLite
 * compiled to WebAssembly (sql.js) from cdnjs, rebuilds the same database in
 * memory and runs read-only queries against it.
 *
 * The lab is the one deliberate exception to the visibility rule: raw rows
 * are unfiltered. Nothing from a table is shown until the reader has said,
 * once per visit, that they understand it can contain spoilers.
 *
 * Engine and database live in this module's scope, so leaving the page and
 * coming back does not load them again.
 */
(function () {
  'use strict';

  var VCA = (window.VCA = window.VCA || {});

  var CDN = 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/';
  var ENGINE = CDN + 'sql-wasm.js';
  var MAX_ROWS = 200;
  var COUNT_CAP = 100000;

  function ui() { return VCA.ui; }
  function esc(s) { return VCA.ui.esc(s); }
  function KB() { return window.VCA_KB || { tables: {} }; }
  function num(n) { return typeof n === 'number' ? n.toLocaleString('en-US') : String(n); }
  function plural(n, one, many) { return num(n) + ' ' + (n === 1 ? one : (many || one + 's')); }
  function para(text, cls) { return '<p' + (cls ? ' class="' + cls + '"' : '') + '>' + esc(text) + '</p>'; }
  function section(inner, id) { return '<section class="stack"' + (id ? ' id="' + id + '"' : '') + '>' + inner + '</section>'; }
  function labHref(query) { return VCA.href('page', 'lab', query); }

  /* ================================================================
     State (module scope: survives navigation, not a reload)
     ================================================================ */

  var state = {
    phase: 'idle',        // idle | loading | ready | failed
    progress: '',
    error: null,
    SQL: null, db: null, info: null,
    ack: false,           // "I understand": this visit only
    pending: null,        // { kind: 'sql'|'preview', value }
    previews: {},         // table name → true once its rows are shown
    sql: '',
    example: null,        // index of the worked example last chosen, while its SQL stands
    result: null
  };

  // UX-106: the answer and what it let through belong to the profile it was
  // given under. When the profile is replaced (a reset or a restore, in this
  // tab or another; its mark changes at exactly those), the console forgets
  // the answer, the result, the open rows, what waits for the answer and the
  // text in the box, as a fresh visit would. The engine, its phase and the
  // schema stay. A tick, a move or a limit changes no mark and forgets
  // nothing.
  function markOf(st) { return st ? st.replaced : undefined; }
  var seenMark = VCA.profile && VCA.profile.get ? markOf(VCA.profile.get()) : undefined;

  function forgetVisit() {
    state.ack = false;
    state.pending = null;
    state.previews = {};
    state.sql = '';
    state.example = null;
    state.result = null;
  }

  if (VCA.profile && VCA.profile.onChange) VCA.profile.onChange(function (st) {
    var mark = markOf(st);
    if (mark === seenMark) return;
    seenMark = mark;
    forgetVisit();
  });

  /* ================================================================
     The schema, read from kb-schema.js
     ================================================================ */

  var schemaCache = null;
  var schemaLoad = null;

  // index.html does not load kb-schema.js (100 KB that only this page
  // needs), so the lab fetches it from this site the first time it opens.
  function schemaReady() { return typeof window.VCA_SCHEMA === 'string' && window.VCA_SCHEMA.length > 0; }

  function ensureSchema() {
    if (schemaReady()) return Promise.resolve();
    if (!schemaLoad) {
      schemaLoad = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = VCA.stamped ? VCA.stamped('js/kb-schema.js') : 'js/kb-schema.js';
        s.async = true;
        s.onload = function () { schemaCache = null; if (schemaReady()) resolve(); else { schemaLoad = null; reject({ kind: 'schema' }); } };
        s.onerror = function () { if (s.parentNode) s.parentNode.removeChild(s); schemaLoad = null; reject({ kind: 'schema' }); };
        document.head.appendChild(s);
      });
    }
    return schemaLoad;
  }

  // Tables with their columns, comments and constraints; views with their
  // comment. Parsed from the DDL text as the build writes it.
  function parseSchema() {
    if (schemaCache) return schemaCache;
    var text = schemaReady() ? window.VCA_SCHEMA : '';
    var lines = text.split('\n');
    var tables = {}, views = [], comment = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var m;
      if (/^--/.test(line)) {
        if (/^-- ?=+/.test(line)) comment = [];
        else comment.push(line.replace(/^--\s?/, ''));
        continue;
      }
      if ((m = /^CREATE TABLE (\w+) \(/.exec(line))) {
        var t = { name: m[1], note: comment.join(' ').trim(), columns: [], constraints: [], ddl: [line] };
        var last = null;
        for (i = i + 1; i < lines.length; i++) {
          var l = lines[i];
          t.ddl.push(l);
          if (/^\)/.test(l)) break;
          if (!l.trim() || /^\s*--/.test(l)) continue;
          var body = l, note = '';
          var ci = l.indexOf(' -- ');
          if (ci >= 0) { body = l.slice(0, ci); note = l.slice(ci + 4).trim(); }
          var col = /^ {2}([a-z_][a-z0-9_]*)\s+(INTEGER|TEXT|REAL|BLOB|ANY|NUMERIC)\b(.*)$/.exec(body);
          if (col) {
            last = { name: col[1], type: col[2], rules: col[3].trim().replace(/,$/, '').trim(), note: note };
            t.columns.push(last);
          } else if (/^ {2}\S/.test(body)) {
            last = { rule: body.trim().replace(/,$/, ''), note: note };
            t.constraints.push(last);
          } else if (last) {
            var more = body.trim().replace(/,$/, '');
            if (last.rule !== undefined) last.rule += ' ' + more; else last.rules += ' ' + more;
            if (note) last.note = (last.note ? last.note + ' ' : '') + note;
          }
        }
        t.ddl = t.ddl.join('\n');
        tables[t.name] = t;
        comment = [];
        continue;
      }
      if ((m = /^CREATE VIEW (\w+) AS/.exec(line))) {
        views.push({ name: m[1], note: comment.join(' ').trim() });
        comment = [];
        continue;
      }
      // A table's or view's comment sits directly above it; anything else
      // (a blank line, another statement) ends the comment block.
      comment = [];
    }
    var parsed = { tables: tables, views: views };
    if (text) schemaCache = parsed;
    return parsed;
  }

  var GROUPS = [
    { key: 'lookups', title: 'Lookups', note: 'Every vocabulary is a table with a code, a label, an order and a note: statuses, tiers, kinds, outcomes. Adding a value is a data change, not a schema change.' },
    { key: 'sources', title: 'Sources', note: 'Who said it. A source is intrinsic facts; when and how it was read is a retrieval; how popular it was is a dated metric.' },
    { key: 'entities', title: 'Entities and subtypes', note: 'Every thing in the game is one row in entity. What only one type has lives in that type’s own table, keyed by the same id.' },
    { key: 'claims', title: 'Claims and links', note: 'The atom. Each claim joins to its sources (with a stance), the entities it is about, tags, audiences, disputes and patch effects.' },
    { key: 'history', title: 'History', note: 'Research runs, and one check per claim per run: what was believed when.' },
    { key: 'guides', title: 'Guides and checklists', note: 'Curated pages assembled from claims and entities.' },
    { key: 'derived', title: 'Derived', note: 'Computed by the build from the views and shipped with the export, for the pages to read directly. Not part of the schema.' }
  ];

  var EXPLICIT = {
    schema_info: 'lookups', relation_rule: 'lookups',
    publisher: 'sources', community: 'sources', source: 'sources', source_retrieval: 'sources', source_metric: 'sources',
    research_run: 'history', run_domain: 'history', claim_check: 'history',
    dispute: 'claims', tag: 'claims', game_version: 'entities'
  };

  function groupOf(name, cols) {
    if (/^d_/.test(name)) return 'derived';
    if (EXPLICIT[name]) return EXPLICIT[name];
    if (cols && cols.indexOf('code') >= 0 && cols.indexOf('label') >= 0) return 'lookups';
    if (/^claim/.test(name)) return 'claims';
    if (/^(guide|checklist)/.test(name)) return 'guides';
    return 'entities';
  }

  function tableNames() {
    return VCA.store && VCA.store.tableNames ? VCA.store.tableNames() : Object.keys(KB().tables).sort();
  }

  function colsOf(name) {
    var t = KB().tables[name];
    return t && t.cols ? t.cols : [];
  }

  function rowCount(name) {
    var t = KB().tables[name];
    return t && t.rows ? t.rows.length : 0;
  }

  /* ================================================================
     Cells
     ================================================================ */

  function cell(v, max) {
    if (v === null || v === undefined) return '<span class="muted">NULL</span>';
    if (typeof v === 'object' && v.length !== undefined && typeof v !== 'string') return '<span class="muted">[' + esc(plural(v.length, 'byte')) + ']</span>';
    var s = String(v);
    if (max && s.length > max) s = s.slice(0, max) + '…';
    return esc(s);
  }

  // What stands for a raw row while it is closed: its key, else its name, else
  // its first two columns (a join table has nothing else).
  var ROW_NAMES = ['key', 'name', 'label', 'title', 'code', 'slug'];
  function rowName(cols, r) {
    for (var i = 0; i < ROW_NAMES.length; i++) {
      var at = cols.indexOf(ROW_NAMES[i]);
      if (at >= 0 && r[at] !== null && r[at] !== undefined && r[at] !== '') return cell(r[at], 80);
    }
    return cols.slice(0, 2).map(function (c, j) { return '<span class="muted">' + esc(c) + '</span> ' + cell(r[j], 40); }).join(' · ');
  }

  // Raw rows (a table's first rows, a query's result), printed twice and shown
  // once (UX-081). Where there is room: a real table in a box of its own that
  // scrolls sideways, so a wide table never moves the page. Where there is
  // not: one line a row, its key, and the row's columns when it is opened;
  // twenty rows are twenty lines, not twenty screens.
  function dataTable(cols, rows, max) {
    var columns = cols.map(function (c, i) { return { key: 'c' + i, label: c, html: true }; });
    var data = rows.map(function (r) {
      var o = {};
      cols.forEach(function (c, i) { o['c' + i] = cell(r[i], max); });
      return o;
    });
    var lines = rows.map(function (r) {
      return '<details class="lab-row"><summary><span class="lab-row-key">' + rowName(cols, r) + '</span></summary><dl class="lab-cells">' +
        cols.map(function (c, i) { return '<div><dt>' + esc(c) + '</dt><dd>' + cell(r[i], max) + '</dd></div>'; }).join('') + '</dl></details>';
    }).join('');
    return '<div class="lab-rows"><div class="lab-rows-wide" tabindex="0" role="region" aria-label="Rows, scroll sideways for more columns">' +
      ui().table(columns, data) + '</div><div class="lab-rows-narrow">' + lines + '</div></div>';
  }

  /* ================================================================
     The spoiler warning
     ================================================================ */

  function ackNote() {
    var u = ui();
    return u.note('warn', '<p><b>The raw database is unfiltered.</b> It ignores your spoiler settings. Its rows can contain story spoilers of any grade: mission names, who you meet, how it ends. Nothing is shown until you say so, and the answer lasts for this visit only.</p>' +
      '<div class="cluster">' + u.btn('I understand, show me', { act: 'lab-ack', kind: 'primary' }) +
      u.btn('Not now', { act: 'lab-ack-cancel', kind: 'quiet' }) + '</div>');
  }

  /* ================================================================
     Read-only check
     ================================================================ */

  // One pass over the text: drop comments, blank out string literals and
  // quoted identifiers, so keywords and semicolons inside them do not count.
  function scan(sql) {
    var out = '', i = 0, n = sql.length;
    while (i < n) {
      var ch = sql[i], nx = sql[i + 1];
      if (ch === '-' && nx === '-') { while (i < n && sql[i] !== '\n') i++; out += ' '; continue; }
      if (ch === '/' && nx === '*') { var e = sql.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; out += ' '; continue; }
      if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
        var close = ch === '[' ? ']' : ch;
        i++;
        while (i < n) {
          if (sql[i] === close) { if (close !== ']' && sql[i + 1] === close) { i += 2; continue; } i++; break; }
          i++;
        }
        out += ch === "'" ? "''" : 'x';
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  var WRITE = /\b(insert\s+(or\s+\w+\s+)?into|replace\s+into|delete\s+from|update\s+\S+\s+set|create\s|drop\s|alter\s|attach\s|detach\s|vacuum\b|reindex\b|analyze\b|savepoint\b|release\b|begin\b|commit\b|rollback\b)/i;

  function check(sql) {
    var bare = scan(String(sql || '')).trim().replace(/(;\s*)+$/, '').trim();
    if (!bare) return { ok: false, why: 'Write a query first, or pick one of the worked examples.' };
    if (bare.indexOf(';') >= 0) {
      return { ok: false, why: 'One statement at a time. The console runs a single query, so it does not accept a semicolon between two statements.' };
    }
    var first = (/^([a-z]+)/i.exec(bare) || [])[1];
    first = first ? first.toLowerCase() : '';
    if (first === 'pragma') {
      if (/^pragma\s+(main\.)?table_info\s*\(\s*\S+\s*\)$/i.test(bare)) return { ok: true };
      return { ok: false, why: 'The only PRAGMA the console runs is PRAGMA table_info(<table>), which lists a table’s columns. Other pragmas can change the database.' };
    }
    if (first !== 'select' && first !== 'with' && first !== 'explain') {
      return { ok: false, why: 'This console only reads. A query starts with SELECT, WITH, EXPLAIN or PRAGMA table_info; ' + (first ? first.toUpperCase() + ' statements are' : 'that statement is') + ' not run here.' };
    }
    var w = WRITE.exec(bare);
    if (w) return { ok: false, why: 'This console only reads, and that query contains “' + w[1].trim().toUpperCase() + '”, which would write to the database.' };
    return { ok: true };
  }

  /* ================================================================
     Loading the engine and building the database
     ================================================================ */

  function setProgress(text) {
    state.progress = text;
    var el = document.getElementById('lab-status');
    if (el) el.textContent = text;
  }

  function refresh() {
    var cur = VCA.current ? VCA.current() : null;
    if (cur && cur.path === '/lab' && VCA.rerender) VCA.rerender({ keepScroll: true });
  }

  function withTimeout(promise, ms, kind) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject({ kind: 'timeout', during: kind }); }, ms);
      promise.then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
    });
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      if (typeof window.initSqlJs === 'function') return resolve();
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.referrerPolicy = 'no-referrer';
      s.onload = function () { resolve(); };
      s.onerror = function () { if (s.parentNode) s.parentNode.removeChild(s); reject({ kind: 'script' }); };
      document.head.appendChild(s);
    });
  }

  function q(id) { return '"' + String(id).replace(/"/g, '""') + '"'; }

  function nextTick() { return new Promise(function (r) { setTimeout(r, 0); }); }

  // The load plan, shared with the Node/Python check in docs/dev: which
  // statements build the database from the export, in order.
  function plan() {
    var kb = KB(), steps = [];
    Object.keys(kb.tables).forEach(function (name) {
      var t = kb.tables[name];
      if (!t || !t.cols) return;
      var derived = /^d_/.test(name);
      steps.push({
        table: name, derived: derived,
        create: 'CREATE TABLE IF NOT EXISTS ' + q(name) + ' (' + t.cols.map(q).join(', ') + ')',
        insert: 'INSERT OR REPLACE INTO ' + q(name) + ' (' + t.cols.map(q).join(', ') + ') VALUES (' + t.cols.map(function () { return '?'; }).join(', ') + ')',
        rows: t.rows || []
      });
    });
    return steps;
  }

  async function build(SQL) {
    var t0 = Date.now();
    var db = new SQL.Database();
    setProgress('Creating the tables and views from the schema…');
    await nextTick();
    if (!schemaReady()) throw { kind: 'schema' };
    db.exec(window.VCA_SCHEMA);
    var existing = {};
    db.exec("SELECT name FROM sqlite_master WHERE type = 'table'").forEach(function (res) {
      res.values.forEach(function (v) { existing[v[0]] = true; });
    });
    // Rows arrive in schema order, but subtypes point at each other: check
    // foreign keys once, after everything is in.
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');
    var steps = plan(), total = 0, rejected = 0, rejectedIn = [];
    for (var i = 0; i < steps.length; i++) {
      var st = steps[i];
      setProgress('Loading ' + st.table + ' (' + (i + 1) + ' of ' + steps.length + ', ' + num(st.rows.length) + ' rows)…');
      if (i % 4 === 0) await nextTick();
      if (!existing[st.table]) db.exec(st.create);
      var stmt = db.prepare(st.insert), bad = 0;
      for (var r = 0; r < st.rows.length; r++) {
        try { stmt.run(st.rows[r]); total++; } catch (err) { bad++; }
      }
      stmt.free();
      if (bad) { rejected += bad; rejectedIn.push(st.table + ' (' + bad + ')'); }
    }
    db.exec('COMMIT');
    setProgress('Checking foreign keys…');
    await nextTick();
    var fk = db.exec('PRAGMA foreign_key_check');
    var fkRows = fk.length ? fk[0].values : [];
    var fkTables = {};
    fkRows.forEach(function (v) { fkTables[v[0]] = (fkTables[v[0]] || 0) + 1; });
    db.exec('PRAGMA foreign_keys = ON');
    var version = db.exec('SELECT sqlite_version()')[0].values[0][0];
    var objects = {};
    db.exec("SELECT type, COUNT(*) FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' GROUP BY type").forEach(function (res) {
      res.values.forEach(function (v) { objects[v[0]] = v[1]; });
    });
    state.db = db;
    return {
      version: version, rows: total, rejected: rejected, rejectedIn: rejectedIn,
      fk: fkRows.length, fkTables: Object.keys(fkTables).map(function (k) { return k + ' (' + fkTables[k] + ')'; }),
      tables: objects.table || 0, views: objects.view || 0, ms: Date.now() - t0
    };
  }

  function explain(err) {
    var where = window.location && window.location.protocol === 'file:';
    var offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    var lines = [];
    if (err && err.kind === 'script') {
      lines.push('The engine could not be fetched from cdnjs.cloudflare.com.');
      if (offline) lines.push('Your browser reports that it is offline.');
      else if (where) lines.push('You opened this copy from disk (a file:// address), and the browser may refuse to fetch scripts for it.');
      else lines.push('A content blocker, a network filter or a dropped connection may have stopped it.');
    } else if (err && err.kind === 'timeout') {
      lines.push(err.during === 'script' ? 'Fetching the engine took too long and was stopped.' : 'Starting the engine took too long and was stopped.');
      if (offline) lines.push('Your browser reports that it is offline.');
    } else if (err && err.kind === 'schema') {
      lines.push('The table definitions (js/kb-schema.js, from this site) could not be loaded, so there is nothing to build the database from.');
      if (offline) lines.push('Your browser reports that it is offline.');
    } else if (err && err.kind === 'start') {
      lines.push('The engine script loaded but SQLite did not start. Its WebAssembly file (sql-wasm.wasm, from the same address) may have been blocked' +
        (where ? ', which browsers often do for pages opened from disk (file://)' : '') + '.');
      if (err.message) lines.push('The browser said: ' + err.message);
    } else {
      lines.push('The engine started, but the database could not be built.');
      if (err && err.message) lines.push('SQLite said: ' + err.message);
    }
    if (where) lines.push('To use the console, open the published site, or serve this folder over http.');
    lines.push('The schema browser above works without the engine.');
    return lines.join(' ');
  }

  function loadEngine() {
    if (state.phase === 'loading' || state.phase === 'ready') return;
    state.phase = 'loading';
    state.error = null;
    state.progress = 'Fetching the engine from cdnjs.cloudflare.com…';
    refresh();
    withTimeout(Promise.all([loadScript(ENGINE), ensureSchema()]), 30000, 'script').then(function () {
      if (typeof window.initSqlJs !== 'function') throw { kind: 'start', message: 'initSqlJs is missing.' };
      setProgress('Starting SQLite…');
      return withTimeout(window.initSqlJs({ locateFile: function (file) { return CDN + file; } }), 45000, 'start')
        .catch(function (e) { throw e && e.kind ? e : { kind: 'start', message: e && e.message ? e.message : String(e) }; });
    }).then(function (SQL) {
      state.SQL = SQL;
      return build(SQL);
    }).then(function (info) {
      state.info = info;
      state.phase = 'ready';
      state.progress = '';
      refresh();
    }).catch(function (err) {
      if (state.db) { try { state.db.close(); } catch (e) { /* ignore */ } state.db = null; }
      state.phase = 'failed';
      state.error = explain(err && (err.kind || err.message) ? err : { message: String(err) });
      if (window.console) console.warn('[lab]', err);
      refresh();
    });
  }

  /* ================================================================
     Running a query
     ================================================================ */

  function run(sql) {
    state.sql = sql;
    var verdict = check(sql);
    if (!verdict.ok) { state.result = { rejected: verdict.why }; return; }
    if (!state.db) { state.result = { rejected: 'Load the SQL engine first.' }; return; }
    var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
    var stmt = null;
    try {
      stmt = state.db.prepare(sql);
      var cols = stmt.getColumnNames(), rows = [], total = 0, capped = false;
      while (stmt.step()) {
        total++;
        if (rows.length < MAX_ROWS) rows.push(stmt.get());
        if (total >= COUNT_CAP) { capped = !!stmt.step(); break; }
      }
      var t1 = (window.performance && performance.now) ? performance.now() : Date.now();
      state.result = { cols: cols, rows: rows, total: total, capped: capped, ms: Math.max(0, Math.round(t1 - t0)) };
    } catch (err) {
      state.result = { error: err && err.message ? err.message : String(err) };
    } finally {
      if (stmt) { try { stmt.free(); } catch (e) { /* ignore */ } }
    }
  }

  function resultHtml() {
    var u = ui(), r = state.result;
    if (!r) return '';
    if (r.rejected) return u.note('info', '<p><b>Not run.</b> ' + esc(r.rejected) + '</p>');
    if (r.error) return u.note('warn', '<p><b>SQLite could not run that query.</b> It said: <code>' + esc(r.error) + '</code></p>');
    if (!state.ack) return ackNote();
    var line;
    if (!r.total) line = 'No rows.';
    else if (r.capped) line = 'More than ' + num(COUNT_CAP) + ' rows; showing the first ' + num(r.rows.length) + '.';
    else if (r.total > r.rows.length) line = num(r.total) + ' rows; showing the first ' + num(r.rows.length) + '.';
    else line = plural(r.total, 'row') + '.';
    line += ' ' + num(r.ms) + ' ms.';
    return '<div class="stack" id="lab-result">' + para(line, 'muted') +
      (r.cols.length ? (r.rows.length ? dataTable(r.cols, r.rows, 600) : para('Columns: ' + r.cols.join(', '), 'mono muted')) : '') + '</div>';
  }

  /* ================================================================
     Worked examples
     ================================================================ */

  var EXAMPLES = [
    {
      title: 'Claims by status in each domain',
      why: 'The claim is the atom. Counting them by status and research domain shows how sure the Almanac is, area by area.',
      sql: "SELECT domain,\n  SUM(status = 'confirmed') AS confirmed,\n  SUM(status = 'reported')  AS reported,\n  SUM(status = 'anecdotal') AS anecdotal,\n  SUM(status = 'lead')      AS lead,\n  SUM(status = 'disputed')  AS disputed,\n  SUM(status IN ('patched', 'debunked')) AS corrected,\n  COUNT(*) AS total\nFROM claim\nGROUP BY domain\nORDER BY total DESC;"
    },
    {
      title: 'The best-sourced claims',
      why: 'v_claim_evidence counts independent voices per tier: two articles from one publisher are one voice.',
      sql: "SELECT c.key, c.status,\n  ev.indep_t1 AS rockstar, ev.indep_t2 AS outlets, ev.indep_t3 AS community,\n  ev.support_count AS supporting_links\nFROM claim AS c\nJOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id\nORDER BY ev.indep_t1 DESC, ev.indep_t2 DESC, ev.support_count DESC\nLIMIT 25;"
    },
    {
      title: 'Claims resting only on relayed threads',
      why: 'The relay rule: Reddit threads reported to us by another model. Such claims stay anecdotal at most.',
      sql: "SELECT c.key, c.status, ev.support_relay AS relayed_threads, c.text\nFROM claim AS c\nJOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id\nWHERE ev.is_relay_only = 1\nORDER BY ev.support_relay DESC, c.key;"
    },
    {
      title: 'Status against evidence',
      why: 'The author sets a status; the build derives the highest status the sources allow. Where they differ is worth a look.',
      sql: "SELECT status, evidence_grade, COUNT(*) AS claims\nFROM v_claim_card\nGROUP BY status, evidence_grade\nORDER BY claims DESC;"
    },
    {
      title: 'Disputes, with sources on each side',
      why: 'A dispute is a group of claims that contradict each other. Each position keeps its own sources.',
      sql: "SELECT d.key AS dispute, c.key AS position,\n  ev.support_count AS sources_for, ev.contradict_count AS sources_against\nFROM dispute AS d\nJOIN claim AS c ON c.dispute_id = d.dispute_id\nJOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id\nORDER BY d.key, c.key;"
    },
    {
      title: 'What each game update touched',
      why: 'A patch is an entity, so claims can be about it; claim_patch_effect records what it did to a claim. Stubs are names referenced but not yet described.',
      sql: "SELECT e.key AS patch, e.is_stub, p.released_on,\n  (SELECT COUNT(*) FROM claim_entity AS ce WHERE ce.entity_id = p.entity_id) AS claims_about_it,\n  (SELECT COUNT(*) FROM claim_patch_effect AS x WHERE x.patch_id = p.entity_id) AS recorded_effects,\n  (SELECT group_concat(gv.label, ', ') FROM game_version AS gv WHERE gv.patch_id = p.entity_id) AS versions\nFROM patch AS p\nJOIN entity AS e ON e.entity_id = p.entity_id\nORDER BY p.released_on DESC;"
    },
    {
      title: 'Entities with the most claims',
      why: 'claim_entity joins the atom to the things it is about. Natural keys like mission:… are the identity.',
      sql: "SELECT e.key, e.entity_type, e.name, COUNT(*) AS claims\nFROM claim_entity AS ce\nJOIN entity AS e ON e.entity_id = ce.entity_id\nGROUP BY e.entity_id\nORDER BY claims DESC\nLIMIT 20;"
    },
    {
      title: 'Sources cited most',
      why: 'Each link between a claim and a source has a stance: supports, contradicts or mentions.',
      sql: "SELECT s.key, p.name AS publisher, s.tier,\n  COUNT(*) AS links,\n  SUM(cs.stance = 'supports') AS supports,\n  SUM(cs.stance = 'contradicts') AS contradicts\nFROM claim_source AS cs\nJOIN source AS s ON s.source_id = cs.source_id\nJOIN publisher AS p ON p.publisher_id = s.publisher_id\nGROUP BY s.source_id\nORDER BY links DESC\nLIMIT 20;"
    },
    {
      title: 'Missables and their cutoffs',
      why: 'v_missable follows cutoff-before edges in the entity graph to the mission or chapter that closes each one.',
      sql: "SELECT key, name, recovery, cutoff_name, cutoff_chapter, cutoff_story_order\nFROM v_missable\nORDER BY cutoff_story_order IS NULL, cutoff_story_order, cutoff_chapter, key;"
    },
    {
      title: 'How belief changed, run by run',
      why: 'claim_check keeps one row per claim per run. v_claim_status_history puts each status next to the one before it.',
      sql: "SELECT run_key, outcome, previous_status, status, COUNT(*) AS checks\nFROM v_claim_status_history\nGROUP BY run_key, outcome, previous_status, status\nORDER BY run_key, checks DESC;"
    },
    {
      title: 'The views you can query',
      why: 'v_ views are the shapes the pages use; chk_ views must be empty for a build to pass; warn_ views list things worth a look.',
      sql: "SELECT name,\n  CASE WHEN name LIKE 'chk\\_%' ESCAPE '\\' THEN 'must be empty'\n       WHEN name LIKE 'warn\\_%' ESCAPE '\\' THEN 'worth a look'\n       ELSE 'page shape' END AS role\nFROM sqlite_master\nWHERE type = 'view'\nORDER BY role, name;"
    },
    {
      title: 'The columns of one table',
      why: 'PRAGMA table_info lists a table’s columns, types and keys. Change claim to any table name.',
      sql: 'PRAGMA table_info(claim);'
    }
  ];

  /* ================================================================
     Acts
     ================================================================ */

  VCA.act('lab-load', function () { loadEngine(); });

  VCA.act('lab-ack', function () {
    state.ack = true;
    var p = state.pending;
    state.pending = null;
    if (p && p.kind === 'preview') state.previews[p.value] = true;
    VCA.rerender({ keepScroll: true });
  });

  VCA.act('lab-ack-cancel', function () {
    state.pending = null;
    if (state.result && !state.result.rejected && !state.result.error) state.result = null;
    VCA.rerender({ keepScroll: true });
  });

  VCA.act('lab-sql-input', function (el) { state.sql = el.value; });

  function runFromPage() {
    var el = document.querySelector('[name="lab-sql"]');
    run(el ? el.value : state.sql);
    VCA.rerender({ keepScroll: true });
    var out = document.getElementById('lab-output');
    if (out && out.scrollIntoView) out.scrollIntoView({ block: 'nearest' });
  }

  VCA.act('lab-run', function (el, ev) { if (ev && ev.preventDefault) ev.preventDefault(); runFromPage(); });
  VCA.act('lab-run-btn', function () { runFromPage(); });

  VCA.act('lab-example', function (el, ev, d) {
    var ex = EXAMPLES[parseInt(d.i, 10)];
    if (!ex) return;
    state.sql = ex.sql;
    state.example = parseInt(d.i, 10);
    if (state.phase === 'ready') run(ex.sql);
    else state.result = null;
    VCA.rerender({ keepScroll: true });
    var target = document.getElementById(state.phase === 'ready' ? 'lab-output' : 'lab-console');
    if (target && target.scrollIntoView) target.scrollIntoView({ block: 'start' });
  });

  VCA.act('lab-clear', function () { state.result = null; state.sql = ''; state.example = null; VCA.rerender({ keepScroll: true }); });

  VCA.act('lab-table', function (el, ev, d) {
    VCA.setQuery({ t: d.table || null });
    var target = document.getElementById(d.table ? 'lab-detail' : 'lab-schema');
    if (target && target.scrollIntoView) target.scrollIntoView({ block: 'start' });
  });

  VCA.act('lab-preview', function (el, ev, d) {
    if (!d.table) return;
    if (!state.ack) state.pending = { kind: 'preview', value: d.table };
    else state.previews[d.table] = !state.previews[d.table];
    VCA.rerender({ keepScroll: true });
  });

  /* ================================================================
     The page
     ================================================================ */

  function modelHtml() {
    var u = ui();
    return section(u.sectionHead('How the database is shaped', { kicker: 'The model' }) + '<ul>' +
      '<li><b>The claim is the atom.</b> Every statement is one row in <code>claim</code>, with its status, spoiler grade and chapter window. Its evidence is a set of rows in <code>claim_source</code>, one per source, each with a stance (supports, contradicts, mentions) and how the source was read.</li>' +
      '<li><b>One entity table, typed subtypes.</b> Every thing in the game is a row in <code>entity</code>. What only a mission has (story order, point of no return) lives in <code>mission</code>; what only a weapon has, in <code>weapon</code>; one table per type. A composite key on (entity_id, entity_type) stops a mission row hanging off a weapon.</li>' +
      '<li><b>Natural keys are the identity.</b> Rows carry a permanent key such as <code>mission:tourist-trap</code> or <code>economy.family-savings-cap</code>; addresses, saved progress and the authoring files use it. The integer ids (<code>claim_id</code>, <code>entity_id</code>) are assigned by the build in key order and change whenever data is added: join on them, never keep one.</li>' +
      '<li><b>Belief has a history.</b> <code>claim_check</code> holds one row per claim per research run, with what the check found and the status after it. <code>claim.status</code> is the latest; <code>v_claim_status_history</code> shows how it moved.</li>' +
      '<li><b>Rules live in the database.</b> Every vocabulary is a lookup table. Integrity rules are views: <code>chk_</code> views must come back empty for a build to pass, <code>warn_</code> views list things worth a look. They work here too.</li>' +
      '</ul>');
  }

  function groupsHtml(active) {
    var u = ui();
    var names = tableNames();
    var byGroup = {};
    names.forEach(function (n) { var g = groupOf(n, colsOf(n)); (byGroup[g] = byGroup[g] || []).push(n); });
    var html = '';
    GROUPS.forEach(function (g) {
      var list = byGroup[g.key] || [];
      if (!list.length) return;
      var rows = list.map(function (n) {
        return {
          name: n === active ? '<span class="cluster"><a href="' + esc(labHref({ t: n })) + '" data-act="lab-table" data-table="' + esc(n) + '" aria-current="true">' + esc(n) + '</a><span class="muted">(open)</span></span>'
                             : '<a href="' + esc(labHref({ t: n })) + '" data-act="lab-table" data-table="' + esc(n) + '">' + esc(n) + '</a>',
          rows: rowCount(n) ? num(rowCount(n)) : 'none yet',
          cols: num(colsOf(n).length)
        };
      });
      var total = list.reduce(function (a, n) { return a + rowCount(n); }, 0);
      var inner = para(g.note, 'muted') + u.table([
        { key: 'name', label: 'Table', html: true }, { key: 'rows', label: 'Rows', num: true, html: true }, { key: 'cols', label: 'Columns', num: true, html: true }
      ], rows);
      html += u.fold ? u.fold(g.title + ' · ' + plural(total, 'row'), inner, { count: list.length, open: list.indexOf(active) >= 0 })
                     : section(u.sectionHead(g.title, { level: 3, count: list.length }) + inner);
    });
    var views = parseSchema().views;
    if (views.length) {
      var kinds = [
        { title: 'Views: page shapes', test: function (v) { return /^v_/.test(v.name); } },
        { title: 'Views: integrity checks', test: function (v) { return /^(chk|warn)_/.test(v.name); } }
      ];
      kinds.forEach(function (k) {
        var list = views.filter(k.test);
        if (!list.length) return;
        var inner = para('Defined by the schema and computed on demand, so they have rows only once the engine is loaded.', 'muted') +
          u.table([{ key: 'name', label: 'View', html: true }, { key: 'note', label: 'What it is', html: true }], list.map(function (v) {
            return { name: '<code>' + esc(v.name) + '</code>', note: v.note ? esc(v.note) : '<span class="muted">No description</span>' };
          }));
        html += u.fold ? u.fold(k.title, inner, { count: list.length }) : section(u.sectionHead(k.title, { level: 3, count: list.length }) + inner);
      });
    }
    return html;
  }

  function detailHtml(name) {
    var u = ui();
    var cols = colsOf(name);
    var def = parseSchema().tables[name] || null;
    var g = GROUPS.filter(function (x) { return x.key === groupOf(name, cols); })[0];
    var html = u.sectionHead(name, { kicker: (g ? g.title : 'Table') + ' · ' + plural(rowCount(name), 'row'), href: labHref(), linkLabel: 'Close', land: 'here' });
    if (def && def.note) html += para(def.note);
    else if (/^d_/.test(name)) html += para('Derived by the build and shipped with the export. It is not in the schema, so it has no types or constraints here.', 'muted');
    if (def && def.columns.length) {
      html += u.table([
        { key: 'name', label: 'Column', html: true }, { key: 'type', label: 'Type', html: true },
        { key: 'rules', label: 'Rules', html: true }, { key: 'note', label: 'Note', html: true }
      ], def.columns.map(function (c) {
        return { name: '<code>' + esc(c.name) + '</code>', type: esc(c.type), rules: c.rules ? '<code>' + esc(c.rules) + '</code>' : '', note: esc(c.note || '') };
      }));
      if (def.constraints.length) {
        html += u.sectionHead('Table rules', { level: 3, count: def.constraints.length }) + '<ul>' +
          def.constraints.map(function (c) { return '<li><code>' + esc(c.rule) + '</code>' + (c.note ? ' <span class="muted">' + esc(c.note) + '</span>' : '') + '</li>'; }).join('') + '</ul>';
      }
    } else {
      html += para('Columns: ' + cols.join(', '), 'mono');
    }
    var n = rowCount(name);
    if (n) {
      if (state.previews[name] && state.ack) {
        var t = KB().tables[name];
        var hide = '<p>' + u.btn('Hide the rows', { act: 'lab-preview', data: { table: name }, kind: 'quiet' }) + '</p>';
        html += u.sectionHead('First ' + Math.min(20, n) + ' rows', { level: 3, count: n }) + hide + dataTable(t.cols, t.rows.slice(0, 20), 160) + hide;
      } else if (state.pending && state.pending.kind === 'preview' && state.pending.value === name) {
        html += ackNote();
      } else {
        html += '<p>' + u.btn('Show the first ' + Math.min(20, n) + ' rows', { act: 'lab-preview', data: { table: name }, kind: 'ghost' }) + '</p>';
      }
    } else {
      html += para('This table has no rows yet.', 'muted');
    }
    return section(html, 'lab-detail');
  }

  function consoleHtml() {
    var u = ui();
    var html = u.sectionHead('SQL console', { kicker: 'Query it yourself' });
    html += para('Rebuild the same database inside your browser and ask it questions in SQL. The console only reads: one SELECT, WITH, EXPLAIN or PRAGMA table_info statement at a time.');
    // An example chosen before the engine is here: say which one is waiting,
    // and show it, so the press is seen to have done something (UX-080).
    var waiting = state.phase !== 'ready' && state.sql && EXAMPLES[state.example] ? EXAMPLES[state.example] : null;
    if (waiting) {
      html += u.note('info', '<p><b>Waiting for the engine: ' + esc(waiting.title) + '.</b> It will be in the query box once the engine has loaded. Nothing runs until you press “Run the query”.</p>' +
        '<pre class="lab-sql">' + esc(waiting.sql) + '</pre>' +
        '<p>' + u.btn('Take it out', { act: 'lab-clear', kind: 'quiet' }) + '</p>');
    }
    if (state.phase === 'idle') {
      html += '<p>' + u.btn('Load the SQL engine', { act: 'lab-load', kind: 'primary' }) + '</p>' +
        para('This fetches SQLite compiled to WebAssembly (sql.js 1.10.3) from a public CDN, cdnjs.cloudflare.com. Nothing is sent anywhere: the database is built from the data already in this page.', 'muted');
      if (window.location && window.location.protocol === 'file:') {
        html += u.note('info', '<p>This copy was opened from disk (a file:// address). Some browsers refuse to fetch the engine for such pages; if loading fails, open the published site instead.</p>');
      }
    } else if (state.phase === 'loading') {
      html += '<p class="muted" id="lab-status" role="status" aria-live="polite">' + esc(state.progress || 'Loading…') + '</p>';
    } else if (state.phase === 'failed') {
      html += u.note('warn', '<p><b>The SQL engine could not load.</b> ' + esc(state.error || '') + '</p>') +
        '<p>' + u.btn('Try again', { act: 'lab-load', kind: 'ghost' }) + '</p>';
    } else if (state.phase === 'ready') {
      var i = state.info || {};
      var fkLine = i.fk ? 'Foreign key check: ' + plural(i.fk, 'problem') + ' found, in ' + i.fkTables.join(', ') + '.'
                        : 'Foreign key check: no problems found.';
      html += para('SQLite ' + i.version + ' is running in this page: ' + plural(i.tables, 'table') + ' and ' + plural(i.views, 'view') + ', ' +
        plural(i.rows, 'row') + ' loaded in ' + num(i.ms) + ' ms. ' + fkLine +
        (i.rejected ? ' ' + plural(i.rejected, 'row was', 'rows were') + ' refused while loading, in ' + i.rejectedIn.join(', ') + '.' : ''), 'muted');
    }
    if (state.phase === 'ready') {
      if (!state.ack && !(state.result && (state.result.rejected || state.result.error))) {
        html += para('Results come straight from the database and are not filtered by your spoiler settings. You will be asked once before any rows are shown.', 'muted');
      }
      html += '<form data-submit="lab-run" class="stack" id="lab-form">' +
        u.field({ type: 'textarea', name: 'lab-sql', label: 'Query', value: state.sql, rows: 7, input: 'lab-sql-input',
          placeholder: 'SELECT key, status FROM claim LIMIT 10;' }) +
        '<div class="cluster">' + u.btn('Run the query', { act: 'lab-run-btn', kind: 'primary' }) +
        (state.sql || state.result ? u.btn('Clear', { act: 'lab-clear', kind: 'quiet' }) : '') + '</div></form>';
      html += '<div id="lab-output" class="stack">' + resultHtml() + '</div>';
    }
    var exRows = EXAMPLES.map(function (ex, idx) {
      return '<li><b>' + esc(ex.title) + '.</b> ' + esc(ex.why) + ' ' +
        (waiting === ex ? '<span class="muted">Waiting for the engine, above.</span>'
          : u.btn(state.phase === 'ready' ? 'Run it' : 'Put it in the box', { act: 'lab-example', data: { i: idx }, kind: 'quiet' })) + '</li>';
    }).join('');
    html += u.sectionHead('Worked examples', { level: 3, count: EXAMPLES.length }) +
      (state.phase === 'ready' ? '' : para('Load the engine to run these. Each one teaches a part of the model.', 'muted')) +
      '<ul class="stack">' + exRows + '</ul>';
    return section(html, 'lab-console');
  }

  function labPage(params, query) {
    var u = ui();
    var m = VCA.store ? VCA.store.meta : {};
    var names = tableNames();
    var rows = names.reduce(function (a, n) { return a + rowCount(n); }, 0);
    var active = query && query.t && KB().tables[query.t] ? query.t : null;
    var head = u.pageHead('The lab', {
      kicker: 'The database', crumbs: [{ label: 'Browse', href: '#/browse' }],
      lede: 'Every page in the Almanac is drawn from one relational database. Here it is, table by table, and a console to query it in SQL.'
    });
    var body = para(plural(names.length, 'table') + ', ' + plural(rows, 'row') +
      (m.dataAsOf ? ', edition of ' + u.date(m.dataAsOf, 'long') : '') + '. Browsing the tables loads nothing; the console fetches its engine only when you ask.', 'muted');
    body += modelHtml();
    var schema = u.sectionHead('Tables', { kicker: 'Schema', count: names.length }) +
      para('Pick a table to see its columns, rules and first rows. Row counts come from the export in this page.', 'muted');
    if (query && query.t && !active) schema += u.empty('none', 'There is no table called ' + query.t + '.');
    if (active) schema += detailHtml(active);
    schema += groupsHtml(active);
    body += section(schema, 'lab-schema');
    body += consoleHtml();
    var after = schemaReady() ? null : function () { ensureSchema().then(refresh, function () { /* the browser shows columns only */ }); };
    var page = { title: 'The lab', html: '<div class="page">' + head + '<div class="stack">' + body + '</div></div>' };
    if (after) page.after = after;
    return page;
  }

  VCA.route('/lab', labPage);

  // For the checks in docs/dev: the pure parts, no engine needed.
  VCA.lab = { check: check, plan: plan, examples: EXAMPLES, groupOf: groupOf, parseSchema: parseSchema, state: function () { return state; } };
})();
