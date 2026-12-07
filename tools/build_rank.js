#!/usr/bin/env node
/* Vice City Almanac · the search re-ranker file
 *
 * Writes js/kb-rank.js (GENERATED: never edit by hand) from the two frozen
 * files in tools/rank/, the re-ranker adopted under D-051 ("B′"):
 *
 *   b-prime.json      a linear model over 69 features of each of the first
 *                     twenty results (weights, means, spreads)
 *   vectors-k48.json  48-dimension word vectors learned from the Almanac's
 *                     own text (latent semantic analysis of the export the
 *                     model was trained on): the stems, their idf and the
 *                     vectors. No outside model and no download.
 *
 * The page ships the 8-bit form of the vectors (D-057): it ranked the same
 * as the float form on the third blind pre-batch, and the cheaper page
 * wins. The 8-bit form is made here from the frozen float vectors by a
 * fixed rule, so it needs no file of its own. For each stem's row of k
 * numbers, taken as 32-bit floats:
 *
 *   scale = float32(largest |value| / 127)
 *   q     = round(value / scale)            a whole number, -127 to 127
 *
 * The file carries q as bytes and the scales as 32-bit floats (little-
 * endian), each in base64. The page stores q × scale as a 32-bit float, which is exactly the 8-bit vector the blind test scored
 * (frozen-r11/b-prime-vectors-q8.json, sha1 4402f5f1…); checked here on
 * every write. A new model enters only through a blind set: the files
 * must match the hashes on record below, or nothing is written.
 *
 *   node tools/build_rank.js            write js/kb-rank.js if it changed
 *   node tools/build_rank.js --check    compare; write nothing; exit 1 if stale
 *
 * Called by tools/build.py (and its --check), beside tools/build_index.js.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'tools', 'rank');
const OUT = path.join(ROOT, 'js', 'kb-rank.js');
const CHECK = process.argv.slice(2).includes('--check');

// The frozen files, by sha1, as recorded when B′ was frozen (round eleven)
// and scored on pre-batch 2 (D-051).
const FROZEN = {
  'b-prime.json': '5e0376fdcb87675f37949c2bb3dfbcec08d3019c',
  'vectors-k48.json': '1b775eb00e2cd310035407acdf723056495b0ce8'
};
const FORMAT = 2;      // 2: 8-bit vectors, q and a scale per row (D-057)

function fail(msg) { console.error('build_rank: ' + msg); process.exit(1); }

function read(name) {
  const file = path.join(SRC, name);
  if (!fs.existsSync(file)) fail('tools/rank/' + name + ' is missing');
  const buf = fs.readFileSync(file);
  const sha = crypto.createHash('sha1').update(buf).digest('hex');
  if (sha !== FROZEN[name]) fail('tools/rank/' + name + ' is not the frozen file on record (sha1 ' + sha + ', expected ' + FROZEN[name] + '); a new model enters only through a blind set');
  return { json: JSON.parse(buf.toString('utf8')), sha };
}

function make() {
  const m = read('b-prime.json'), v = read('vectors-k48.json');
  const M = m.json, V = v.json;
  if (!Array.isArray(M.names) || M.names.length !== M.w.length || M.names.length !== M.mean.length || M.names.length !== M.sd.length) fail('b-prime.json: names, w, mean and sd differ in length');
  if (V.vocab.length !== V.idf.length || V.W.length !== V.vocab.length * V.k) fail('vectors-k48.json: vocab, idf and W do not agree with k');
  // 8-bit, one scale per row, made from the frozen floats as the 8-bit
  // candidate was (D-057). The page's floats must come out as that
  // candidate's, value for value.
  const k = V.k, rows = V.vocab.length, fr = Math.fround;
  const Q = new Int8Array(V.W.length), S = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    let mx = 0;
    for (let j = 0; j < k; j++) mx = Math.max(mx, Math.abs(fr(V.W[r * k + j])));
    const s = fr(mx / 127);
    S[r] = s;
    for (let j = 0; j < k; j++) {
      const i = r * k + j;
      const q = s ? Math.round(fr(V.W[i]) / s) : 0;
      if (!(q >= -127 && q <= 127)) fail('vectors-k48.json: row ' + r + ' does not fit in 8 bits');
      Q[i] = q;
    }
  }
  const qBytes = Buffer.from(Q.buffer);
  const sBytes = Buffer.alloc(rows * 4);
  for (let r = 0; r < rows; r++) sBytes.writeFloatLE(S[r], r * 4);
  // Read back as the page will, and check every float against the rule.
  for (let r = 0; r < rows; r++) {
    const s = sBytes.readFloatLE(r * 4);
    if (s !== S[r]) fail('vectors-k48.json: the scale of row ' + r + ' does not survive the file');
    for (let j = 0; j < k; j++) {
      const i = r * k + j;
      if (fr(qBytes.readInt8(i) * s) !== fr(Q[i] * S[r])) fail('vectors-k48.json: value ' + i + ' does not survive the file');
    }
  }
  const data = {
    format: FORMAT,
    name: 'B′ 8-bit (D-051, D-057)',
    sources: { 'b-prime.json': m.sha, 'vectors-k48.json': v.sha },
    model: { depth: M.depth, cross: !!M.cross, names: M.names, mean: M.mean, sd: M.sd, w: M.w },
    k: V.k,
    vocab: V.vocab,
    idf: V.idf,
    rows: rows,
    q64: qBytes.toString('base64'),
    scale64: sBytes.toString('base64')
  };
  return '/* GENERATED by tools/build_rank.js from tools/rank/ (never edit by hand).\n' +
    ' * The search re-ranker adopted under D-051, its vectors in 8 bits (D-057).\n' +
    ' * Fetched with the search index when the reader starts to search; until it\n' +
    ' * arrives, search ranks by its words alone. */\n' +
    'window.VCA_KB_RANK = ' + JSON.stringify(data) + ';\n';
}

const text = make();
const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : null;
if (CHECK) {
  if (now !== text) { console.log('STALE js/kb-rank.js: differs from what tools/build_rank.js writes; run python tools/build.py'); process.exit(1); }
  process.exit(0);
}
if (now !== text) {
  fs.writeFileSync(OUT, text);
  console.log('wrote js/kb-rank.js (' + (Buffer.byteLength(text) / 1e6).toFixed(2) + ' MB)');
}
