# tools

| file | what |
| :-- | :-- |
| `build.py` | compiles `data/` through `db/schema.sql` into the generated `js/kb.js` and `js/kb-schema.js`, and gates the data |
| `migrate_v2.py` | the round 3 one-off: rewrote `data/` from intake v1 to v2 (re-runnable; a second run changes nothing) |
| `apply_patch.py` | applies editorial patch files (`docs/editorial/patch-*.json`) to the v2 data files |
| `intake_lint.py` | the overseer's first quick linter for research files; **superseded by `build.py`**, which checks everything it did and more. Kept for reference |

Stdlib Python 3.14 only. No Node, no pip.

## Commands

    python tools/build.py                       build, gate, write js/kb.js, js/kb-schema.js, docs/build-report.md
    python tools/build.py --check               build and compare with the committed generated files; writes nothing;
                                                exit 1 on any difference or fatal check (run before every commit)
    python tools/build.py --sqlite db/kb.sqlite also write the database for local inspection (*.sqlite is git-ignored)
    python tools/build.py --report PATH         write the markdown report elsewhere (default docs/build-report.md, git-ignored)

    python tools/apply_patch.py --dry-run docs/editorial/patch-a.json [...]   check patches, print changes per file
    python tools/apply_patch.py docs/editorial/patch-a.json [...]             apply them, then run tools/build.py

    python tools/migrate_v2.py [--dry-run]      the v1 to v2 migration (already run on 2026-12-06)

`apply_patch.py` checks every patch before writing anything: every key it
touches must exist (or be created earlier in the same run), unknown fields
are refused, `set` on a claim's text, status or spoiler needs a `why`, and
a retired key is refused with the live key named. A claim edit's
`entities_first: "<entity key>"` moves one of its links to the front: the
first link names the entry the note is about, and that entry's page leads
with it, so the move needs a `why` and the key must be linked already (or
added by the same edit's `entities_add`). If any check fails,
nothing is written. Applying a patch twice changes nothing. Files are
rewritten in the canonical form below. The build remains the real gate.

**Canonical file form** (both scripts): 2-space indent, `\n` line ends,
UTF-8 with non-ASCII unescaped, and fixed key order (claims: `id text
detail action action_spoiler kind status spoiler spoils_until chapter_from
chapter_to platform audience tags entities sources first_seen last_checked
version patched_by related dispute impact`; entities: `id type name summary spoiler
chapter aliases attrs sources`). v2-only claim fields are omitted when empty.

The stdout summary gives row counts, stubs, rejected rows, status above
evidence by domain, every failing `chk_` view, `warn_` counts by view, and
how many findings of each kind the report holds. **The report is the
reading list**: every merge conflict, unknown value, dangling reference and
normalisation, with file and row.

**`js/kb.js` and `js/kb-schema.js` are generated. Never edit them by hand.**

`js/kb-index.js` is generated too: `build.py` calls `tools/build_index.js` (node), which
loads the export and `js/store.js` as the page does and writes the search index, stamped
with the export it was built from. The page adopts it only when the stamp and a sample of
documents match, and builds its own index otherwise. `build.py --check` fails a stale one.
The page fetches the file only when the reader opens search (a reader who never searches
downloads nothing extra and builds nothing), and builds instead when the browser asks to save data or reports a 2g/3g connection.
`--check` fails unless they are byte-identical to what the build produces.

`js/kb-rank.js` is generated too: the search re-ranker adopted under D-051 ("B′"), in
the 8-bit form chosen under D-057. `build.py` calls `tools/build_rank.js` (node), which
reads the two frozen files in `tools/rank/` (the model, `b-prime.json`, and the float word
vectors, `vectors-k48.json`), refuses either unless its sha1 is the one on record, and
writes the vectors in 8 bits: for each stem's row, a scale (the largest value ÷ 127, as a
32-bit float) and whole numbers from −127 to 127, both in base64. Nothing is learned at
build time and nothing is downloaded. The page fetches the file beside the search index,
only when search starts and never on save-data or 2g/3g connections; until it arrives, or
if it never does, search ranks by its words. `build.py --check` fails a stale one. A new
model or new vectors enter only through a blind set: change the files in `tools/rank/`
and the hashes in `tools/build_rank.js` together, under a decision.

## What the build does

1. Executes `db/schema.sql` in an in-memory SQLite database with
   `PRAGMA foreign_keys = ON`, then opens one transaction with
   `PRAGMA defer_foreign_keys = ON` (subtypes reference each other).
2. Seeds the open vocabularies from `data/vocab.json`.
3. Reads `data/runs.json` and any `data/runs/<run-key>.json` ledgers.
4. Reads `data/redirects.json` first, so a retired key used anywhere is
   followed to its live key (and listed under *References to retired
   keys*). Then reads `data/{sources,entities,claims}/<domain>.json` in sorted file
   order. The domain is the file stem. A file that does not parse (an agent
   may be mid-write) is skipped and listed under *Unreadable files*.
5. **Merges sources**: one source per URL, normalised by trimming and
   removing a trailing slash. The row read with `access: read` is preferred
   (then `snippet`, `relay`, `refused`; a `refused` row never counts, D-054),
   and its fields win, with nulls filled from the other rows. Publisher
   names are canonicalised through `publisher_alias` and
   `publisher_alias_prefix` (`Reddit r/GTA6` becomes publisher `Reddit`,
   community `r/GTA6`). Tier conflicts resolve to the publisher's
   `publisher_tier` when vocab.json has one, otherwise to the higher (more
   cautious) number. Each conflict is listed. Pages that appear under two
   spellings of a URL (www or not) are listed, not merged. Reddit URLs that
   are not a post (`/r/<sub>/comments/<id>/<slug>`, `redd.it/<id>`, a share
   link) and community posts dated before the release (2026-11-19) are
   listed for an editor; nothing is changed.
6. **Merges entities**: one entity per key. The owning domain comes from
   `entity_owner` (a `null` owner means the first definer in file order).
   The owner's name, summary, spoiler and chapter win. Attrs fill nulls
   from the other files. Id lists (`unlocks`, `trains`, `trained_by`) and
   free-text lists (`services`, `functions`) are unioned. Any other conflict between two non-null values is listed with
   both files. Aliases and sources are unioned.
7. **Maps attrs** onto subtype tables, child lists and relation edges (the
   field-by-field table is in the data-architecture note). An attr the
   build does not know is listed under *Unknown attrs (not loaded)*. It is
   not loaded: register it or promote it to a column.
8. **Loads claims**, their links, entities, tags and audiences, and one
   `claim_check` row (`initial`) per claim that no ledger gives one: in the
   run that covers its `first_seen`, else the first later run that lists its
   domain (by `last_checked` when there is no `first_seen`); then
   `data/disputes.json`, run ledgers, `data/relations.json`,
   `data/checklists/*.json` and `data/guides/*.json` (shapes below). Inline
   links in guide prose are resolved here.
9. **Creates stubs** for every entity key referenced but not defined
   (`is_stub = 1`, name from the slug), so foreign keys hold.
10. **Assigns integer IDs in sorted natural-key order** (overseer ruling 1:
    no registry). The browser never stores integers; localStorage holds
    natural keys.
11. Inserts every row. A row SQLite refuses is listed under *Rejected rows*
    and left out. A deferred foreign-key violation found before commit is
    removed and listed the same way.
12. Runs `foreign_key_check`, `integrity_check`, every `chk_` view and every
    `warn_` view, prints the summary and writes the report.
13. If nothing fatal happened, writes the generated files (or, with
    `--check`, compares them).

Same input, same bytes: sorted inputs, sorted IDs, `ORDER BY` primary key
on export, no clock anywhere (`data_as_of` is the latest run's `ended_on`),
`\n` line endings, and an `input_digest` (sha256 of `db/schema.sql` and
every `data/**/*.json`, with line endings normalised) in both the header
and `schema_info`.

## What gets generated

`js/kb.js`:

    window.VCA_KB = {"format":1,"schema_version":2,"data_as_of":"…","input_digest":"…","tables":{
    "<table>":{"cols":[…],"rows":[
    [row],
    …]},
    …}};

It holds every base table in schema order, rows in primary-key order, one
row per line, and nothing else. (The first build also shipped two derived
tables, `d_claim_summary` and `d_search`; round 3 dropped them: nothing read
them, the app derives from base tables, and the SQL lab has the `v_` views
they copied. That saved about 0.3 MB.)

`js/kb-schema.js` sets `window.VCA_SCHEMA` to the DDL as a string (written
as an array of lines joined with `\n`, so schema diffs stay line by line).
The SQL lab rebuilds the database with sql.js: run `VCA_SCHEMA`, turn
foreign keys off, then `INSERT OR REPLACE` every table from `VCA_KB` in
order (the seeded lookups are already present).

## The gate

Every `chk_` view must be empty, or the build fails and writes no generated
files. So must *Fatal* findings (a published guide with an unresolved link,
a redirect to a key nobody defines, a malformed guide or checklist) and
rejected rows. The switches at the top of `build.py`:

- `FATAL_STATUS_ABOVE_EVIDENCE = True`, `FATAL_REJECTED_ROWS = True`, and
  `FIRST_RUN_EXCUSED = {}`: the first run relaxed all three; the round 3
  migration cleaned the data and they are fatal again.
- `FATAL_VANISHED_KEYS = True`: the build reads the public keys last
  published (claims, entities, guides, checklists, checklist items,
  sources), which is `js/kb.js` as `origin/main` has it, and fails when one
  is gone without a redirect (*Public keys that vanished without a
  redirect*). Where git or that ref is missing (an agent's scratch copy)
  the `js/kb.js` on disk stands in. A key that was only ever built locally
  may be renamed freely. Sources have no redirects: they are listed but
  never counted, and a published source key is kept with `source_key_pin`.

Two editor review lists are report-only: *Spoilery slugs to review*
(claims graded 2 or 3, and entities graded 3, whose key contains an
outcome word such as ending, dies, betray, final; re-slug with a redirect)
and the source checks in step 5.

`tools/check.py` also asks the seed question bank (`tools/ask-seed.json`)
through the real search and the real visibility rule at four reader
positions (`tools/ask.js`). It fails when fewer than 90% of main phrasings
or 80% of reader-worded variants put a held answer in the first three
results. Every knowledge run adds questions; none may lower the rate. The seed
bank is then asked once more with each question at its own position
(`--positions own`: not started, limit 0 and the rest), and the gate fails
on that run's leak hunt or page check only; its pass rates are printed and
not held to the floor.

## Adding a domain

1. Pick a kebab-case domain key, for example `online`.
2. Add it to `data/runs.json` under the run that will produce it (a new
   run entry for a new round), and give it a label in `vocab.json`
   `domains`.
3. If it owns an entity type, add the type to `vocab.json` `entity_owner`.
   A new entity *type* is a schema change: add an `entity_type` row, a
   subtype table and a mapping in `build.py` `map_entity`.
4. The agent writes `data/sources/online.json`, `data/entities/online.json`
   and `data/claims/online.json` per `blueprint/01-research-contract.md`.
   Claim ids start with `online.`.
5. Run `python tools/build.py`. Then add any new publishers to
   `publisher_tier` and any new open-vocabulary codes to `lookups`, as the
   report asks.

## Recording a re-check run

Domain files hold **current state**. A run file holds **what one run did**,
and is append-only.

1. Add the run to `data/runs.json` (`key` `run-YYYY-MM-DD-<slug>`, `kind`
   `recheck`, dates, `model`, `domains`).
2. Write `data/runs/<run-key>.json`:

        {
          "run": { "key": "run-2026-12-20-recheck", "kind": "recheck",
                   "started_on": "2026-12-20", "ended_on": "2026-12-21",
                   "model": "…", "domains": ["economy"] },
          "checks": [
            { "claim": "economy.stash-bag-duplication", "checked_on": "2026-12-20",
              "outcome": "patched", "status": "patched", "was": "reported", "version": "930.087.001",
              "note": "One line on what was found." }
          ],
          "retrievals": [
            { "url": "https://…", "retrieved_on": "2026-12-20", "access": "read",
              "outcome": "changed", "score": 7100, "comments": 950 }
          ],
          "patch_effects": [
            { "claim": "economy.stash-bag-duplication",
              "patch": "patch:title-update-930-087-001", "effect": "invalidates" }
          ]
        }

   Record **every claim looked at**, including those that held (`outcome:
   held`). A claim with no row keeps its older last-checked date, so its
   staleness shows. List each claim once: a second row for a claim in one
   run file is a *Bad run records* finding, and the build keeps the first.

   `was` is the claim's status before this check; give it whenever the status
   changed, so the history shows what was believed before. A claim first
   recorded by this run gets a row with `outcome: initial`. Without one, the
   build writes the first-record row itself (step 8 of the build), and the
   `was` of the earliest later check that has one sets that row's status.

   - outcomes: `initial held strengthened weakened revised patched refuted
     unverifiable`;
   - retrieval outcomes: `ok changed moved gone paywalled blocked`;
   - patch effects: `introduces changes invalidates survives`.

   A retrieval is a re-read of a page the Almanac already holds, so its `url`
   must be a source row, written as that row has it: in `data/sources/`, or
   added by the run's own patch before the run file is built. A page read for
   the first time goes in as a source first. A retrieval whose `url` has no
   row is a *Bad run records* finding ("unknown source"), and it is dropped.
3. In the claim's domain file, change `status` if it changed, and add any
   new `sources` links.
4. Build. `chk_status_vs_latest_check` fails if the claim's status and its
   latest check disagree, which catches either half of the edit being
   forgotten.

`v_claim_status_history` and `v_claim_status_change` then show the
transitions.

## data/vocab.json

| key | what |
| :-- | :-- |
| `domains` | label per domain |
| `entity_owner` | entity type to owning domain (`null`: first definer) |
| `protagonist_map` | intake v1 `jason`/`lucia`/`both` to character ids |
| `publisher_alias`, `publisher_alias_prefix` | publisher name variants to one canonical name |
| `publisher_tier` | default tier per canonical publisher (resolves source tier conflicts; `warn_tier_differs_from_publisher`) |
| `publisher_tier_conflicts` | the record of agents' disagreements, for the overseer |
| `source_key_pin` | source address to route key, for a source whose key was published under an older rule. A source's key is its site label plus the last meaningful path segment; a bare `?p=<id>` address is keyed `<site>-p<id>`. Pinned keys win; a malformed or twice-pinned key is listed under *Bad source references* |
| `lookups` | rows added to open lookups: `weapon_class`, `activity_kind`, `item_category`, `control_context`, `community_platform` |
| `fact_attribute` | attributes allowed in the `entity_fact` escape hatch |
| `search` | the words readers use: `synonyms` (word to words), `phrases` (several words to words), `rewrites` (ordered pairs of pattern and replacement), `stop`, `weak`, `filler` (word lists), `groups` (a group word to `{label, type, kind}`). Loaded into the `search_*` tables, one word per row, folded to lower case without accents. Once a table has rows the client uses it in place of its built-in list, so each list is complete, never a delta. A rewrite pattern that is not a regular expression is dropped and listed |

Intake values for open vocabularies are slugified (`cash stash` becomes
`cash-stash`, and is counted in the report). A value that is still unknown
is stored as NULL and listed under *Unknown vocabulary*.

## Intake shapes the build accepts (v1 and v2)

| field | v1 | v2 |
| :-- | :-- | :-- |
| missable (any entity) | `true`/`false` | `{"cutoff": id or [ids], "available_after": …, "recovery": "never/later-chapter/post-story/reload-only/unknown", "recover_how": "…", "stakes": "trophy/completion/reward/story/none/unknown", "replaceable_by": "…", "claim": key}`. `stakes` (lookup `miss_stakes`, default unknown) says what missing it costs; `replaceable_by` says where an equivalent can be had. `"window": "during"` (schema 9, column `missable.cutoff_window`) says the thing is had only inside its cutoff mission and is gone once that mission is over; the default, `"before"`, says it must be done before the mission starts. Pages then read "Only during <mission>" and list it under "During this mission" on the Before page, never under "Do first" or in "Starting this mission closes N". `"window": "risk"` (schema 10) says the thing is neither done before the mission nor had inside it, but can be lost by what happens inside it; the row reads "Can be lost during <mission>" and is listed with the `during` rows. `during` and `risk` need exactly one cutoff, a mission: the build fails them otherwise. A checklist row takes the window of its entity when both name the same cutoff. **Cannot be missed** (schema 8): `{"never": "<claim key>"}` and nothing else, naming a note tied to this entry that says in terms it cannot be missed; the entry page then prints "Cannot be missed" with that note as its evidence, only where the note opens for the reader. The build fails the row, naming the entry, the claim and the rule, unless the claim (1) exists, (2) lists this entry among its entities, (3) is confirmed or reported and (4) is graded no higher than the entry (spoiler, and chapter where both have one); `never` with any other field fails too. A bare `false` says nothing and is not stored |
| control | `platform` + `input` | `bindings: [{"platform": "ps5"/"xbox"/null, "input": "…"}]` |
| mission protagonist | `jason`/`lucia`/`both` | character id or list of ids |
| claim version | `"01.002.002"` | `"ps5 1.02"` or `{"label", "platform"}` |
| claim patch | (in `detail`) | `patched_by: {"patch": id, "effect": …}` or a list |
| a note linked to another note | (none) | `related: [{"type": "works-around", "claim": key, "note": text}]` on the note the link starts from (types: `claim_relation_type`; for `works-around`, the workaround points at the problem). Loaded into `claim_relation`. A target that is not a note fails the build |
| claim spoiler point | none | `spoils_until`: chapter number, `chapter:` id or `mission:` id; `action`, `action_spoiler` |
| claim window (schema 11) | none | `window`: `before`, `during`, `after` or `about`: when the note applies to the closing mission it acts at (the earliest closing mission it links). The Before page puts `before` under "Do first", `during` under "During this mission" ("How to play it") and the rest under "Good to know". Unmarked with an `action` reads `before`; a note on a missable thing at that mission takes the thing's row. The build fails (`chk_claim_window_unplaced`) a warning, tip or strategy linked to a closing mission with neither, and (`chk_claim_window_without_mission`) a window on a note that links no mission |
| source copy | none | `copy_of`: URL of the original, on a source row that only repeats another page (a syndicated copy, a write-up of another outlet's interview, a guide that says it follows another guide). The page as a whole must repeat the original: a page that cites different originals line by line (Wikipedia, trackers) is not a copy. A copy counts under its original's publisher (tier 3: under the original row), at its own tier, so two write-ups of one interview are one voice and a repeat never stands in for a read of the original. Chains are refused (fatal): point every copy at the root. In a patch: `sources: {url: {set: {"copy_of": "<original url>"}, why}}`, with a `why` saying what shows the repeat; `"copy_of": null` clears it. **An original nobody has read** still gets a row, so later copies collapse onto it: its own tier and kind, `access` `snippet` when a search summary showed it (no other access mode applies), the date it was retrieved, no claim links, and a `note` saying which row named it ("Named by <url> as its source; not read"). It is not evidence by itself: it supports nothing until a later run reads it and links it |
| a source's headline grade (D-060) | none | `title_spoiler`: 0 to 3 (default 0) and `title_chapter`: 1 to 5, on the source row. For a headline, URL or key that states something ahead of a reader the redactor cannot see as a name (an outcome, "who you can save"). Above the reader's limit the title and both links are held, as for a held name; a grade 1 title from the reader's own chapter or before is in reach. Across files the highest grade wins. In a patch: `sources: {url: {set: {"title_spoiler": 2, "title_chapter": 4}}}` |
| a source's address grade | none | `address_spoiler`: 0 to 3 (default 0) and `address_chapter`: 1 to 5, on the source row. For a URL or key that states something ahead of a reader under a title that does not. Above the reader's limit both links are held and the title still prints, with the reason; read as for a title grade. Per address: other rows with the same title are not held with it. Across files the highest grade wins. In a patch: `sources: {url: {set: {"address_spoiler": 2, "address_chapter": 4}}}` |
| how a source knows | none | `sources[].basis`: `official tested observed testimony inference assertion` (lookup `evidence_basis`, stored on `claim_source.basis`; null means not recorded, as for the whole first run). Separate from the tier: the tier rates the publisher, the basis rates this passage's evidence |
| disputes | key only | `data/disputes.json`: `[{key, question, settle_by, opened_on, resolved_on, resolution, resolved_run}]` (also accepted: `{"disputes": [...]}` or an object keyed by dispute key) |
| recommendation evidence | none | `recommended[].claim`: claim key |
| what a robbery site holds | (in claims only) | `valuables` on a location: `[{"ordinal", "item": entity key or "label": text, "where", "opens_by": "code/break-open/explosive/snap-gun/staff/none", "code": "0300" (a string of digits), "code_varies": true when the game draws it per save (then no code), "code_clue": where the game shows it, "value_low", "value_high", "value_basis": "container/item", "value_claim": key, "is_key", "claim": key}]`. Loaded into `location_valuable`. A figure is the row's own or it is not on the row: `value_basis` says what it is a figure of (`container`: cash found inside; `item`: what the item sells for) and is required with a figure (`chk_valuable_value_basis`); a whole-site estimate stays in the site's notes. `value_claim` names the note that states the figure when the row's own claim does not; it must name the item or the site and be at least reported (`chk_valuable_value_claim`). A row with no figure may carry `value_claim` with `value_note_kind` (`site-estimate`, `other-row`, `combined`): the note that gives a figure nearby and what that figure is, so the page can say so without passing it off as the row's. Every row needs its claim, and the claim must name the site and the item (`chk_valuable_claim_not_linked`); a row is a reading of its claim, never a second source. A row on a lead or debunked claim fails the build |
| a figure on an entry (a garage's price and slots, a gym's membership, a vehicle's tracker, registration and sale value) | (in claims only) | a declared fact in `attrs`: `"price": 250000`, or `"price": {"value": 250000, "claim": "<note key>"}` when a note carries the figure. The names and types are the `fact_attribute` list in `data/vocab.json` (`price`, `slots`, `membership`, `price_gold`, `stock_tier` on a location; `tracker`, `register_price`, `sale_value` on a vehicle). Loaded into `entity_fact`. The entry page shows the fact with the note's status mark, and holds it back when the reader may not see the note, so give the claim whenever the figure is a story detail or is less than confirmed. A fact is a reading of its note, never a second source: write the note first |
| how a reader would ask for a note | (none) | `asks` on a claim: up to 16 short phrasings in a reader's own words (`["who buys stolen cars", "where do i sell a car i stole"]`), 4 to 120 characters each. Loaded into `claim_ask`. It is a search field and is never printed. Write the words a player would type who does not know the answer or the game's names for things: the symptom, the goal, the everyday word. An ask says no more than the note's text does at the note's grade, and never states a story outcome. In a patch: `"set": {"asks": [...]}` replaces the list |
| patch versions | `version` + numeric aliases | `versions: [{"label": "01.003.000", "platform": "ps5"}, …]`: every number the update shows as, per platform (`null`: the same everywhere). A claim version without a platform resolves to the one platform that shows that number |

A claim window, one example of each value (on the note, beside `action`):

- `"window": "before"`: "Random encounters around Key Lento should be done before Tourist Trap": a step before the mission.
- `"window": "during"`: "In Swamped's boat chase, get very close before the jump": a tactic inside it.
- `"window": "after"`: "Clock Out has a 16:00 in-game deadline after Day Release": what follows it.
- `"window": "about"`: "Tourist Trap does not time out": something to know, neither a step nor a tactic.

When the build or `tools/apply_patch.py` (dry run included) prints "`<note>` links mission:<key>, where things close, but does not say when it applies there and has no action: set window to before, during, after or about", add one of the four to that note. An action on the note also settles it (it reads `before`); an explicit window wins over that.

### v2 side files

- `data/redirects.json`: `{"entities": [{"old", "new", "retired_on", "reason"}], "claims": [...]}`.
  Loaded into `entity_redirect` and `claim_redirect`. Chains are followed;
  a target nobody defines is fatal; an old key that is still live fails
  `chk_redirect_shadows_live_key`. Every rename or merge must add one.
- `data/relations.json`: `[{"from", "relation", "to", "claim"?, "note"?}]`:
  edges no attr expresses, checked against `relation_rule`.
- `data/checklists/<key>.json`: `{key, title, summary, spoiler,
  chapter_from, chapter_to, state, updated_on, items: [{key, label?,
  entity?, claim?, cutoff?, missable?, chapter?, spoiler?, platform?,
  note?}], audiences, counted_by?}`. Item keys are kebab case, unique in the checklist
  and public (`<checklist>/<item>` in saved progress). Each item needs a
  label, an entity or a claim that resolves; `cutoff` is a mission key.
  `counted_by` names the row of another checklist that counts this one,
  the first when several do (`hundred-percent/challenges` on the
  challenges list). Track lists the lists it counts right after it, in the
  order of those rows; one that does not resolve is reported and ignored.
  `audiences` says who the list is for, in the claims' and guides'
  vocabulary (`beginner`, `casual`, `optimiser`, `completionist`,
  `curious`). It is required: the build fails a checklist without one, so a
  new list cannot be left out by accident. A finished reader's Today lists
  the lists the 100% list counts, then the `completionist` lists it does
  not count that close at no chapter (no `chapter_to`). Nothing else reads
  it yet: it filters no search and no other page.
- `data/guides/<key>.json`: `{key, title, summary, spoiler, chapter_from,
  chapter_to, audiences, state, updated_on, sections: [{key, heading,
  blocks: [{prose} | {claim} | {entity} | {checklist}]}]}`. A claim, entity
  or checklist block may also carry `prose` as a gloss. Prose may link
  inline with `[[claim:<key>]]`, `[[entity:<key>]]` or
  `[[entity:<key>|label]]`; every link must resolve to a claim or a
  defined (not stub) entity. An unresolved block or link is **fatal in a
  published guide** and listed under *Unresolved links in draft guides*
  otherwise. Inline links above the guide's spoiler ceiling are listed.

Unknown fields in these files are listed, not loaded.

The `midgame` audience is dropped (and counted) wherever it appears.

## What each check means

`chk_` fails the build (unless excused above). `warn_` is listed in the
report.

| view | means | usual fix |
| :-- | :-- | :-- |
| `chk_status_above_evidence` | status is higher than the contract's evidence rules allow (D-009: relayed tier 3 counts to anecdotal at most; pages of one publisher count once, except tier 3 forum threads and videos, one per source; a copy counts as its original) | lower the status, or add and read a better source |
| `chk_claim_window_unplaced` | a warning, tip or strategy links a closing mission (a missable's or checklist row's cutoff, or a point of no return) and has neither `window` nor `action`, and is not a note on one of that mission's rows | set `window` to before, during, after or about on the note |
| `chk_claim_window_without_mission` | a note has a `window` but links no mission | link the mission, or drop the window |
| `chk_claim_without_support` | no `supports` link (only `mentions` or `contradicts`), not debunked, and not a lead resting on a `mentions` link (that is a pointer, graded lead) | add the supporting source, or the claim is unsupported |
| `chk_debunked_without_counterevidence` | debunked with no contradicting source and no `refuted` check | add the source that shows it false |
| `chk_dispute_one_sided` | a dispute key on fewer than two claims | add the other side, or drop the key |
| `chk_patched_without_patch` | `patched` with no patch effect (`changes`/`invalidates`) | add `patched_by` (v2) or a run-file `patch_effects` entry |
| `chk_claim_without_check` | a claim with no history row | the build writes one (build step 8); a bug if it fires |
| `chk_status_vs_latest_check` | current status differs from the latest check's | edit both the claim and the run file |
| `chk_first_seen_after_sources` | `first_seen` later than the earliest supporting source's publication | set `first_seen` to that date |
| `chk_date_sanity` | published after retrieved; retrieval or check outside its run; check before first seen; dates before 2022 or after the data horizon; a version released after the claim was last checked | fix the date |
| `chk_missing_subtype_row` | a typed entity without its subtype row | build bug |
| `chk_fact_attribute_misuse` | an `entity_fact` value of the wrong type or on the wrong entity type | fix vocab.json `fact_attribute` or the data |
| `chk_checklist_cutoff_conflict` | a checklist item's cutoff contradicts its entity's cutoff edge | align them |
| `chk_redirect_shadows_live_key` | a redirect from a key that is still live | remove the redirect or the key |
| `warn_guide_block_above_guide` | a guide block more spoilery than its guide (allowed: the app veils blocks per reader; a guide's grade is the ceiling for its prose) | check the prose still reads with the block hidden |
| `chk_published_guide_cites_stub` | a published guide cites an undocumented (stub) entity | define the entity |
| `chk_spoils_until_before_window` | `spoils_until` earlier than the claim's own `chapter_from` | fix the point |
| `warn_status_below_evidence` | an editor downgrade (allowed) | none, if deliberate |
| `warn_first_seen_mismatch` | `first_seen` is not the earliest supporting publication | usually set it to that date |
| `warn_dispute_without_settle_by` | an open dispute with no question or settle-by | add it to `data/disputes.json` |
| `warn_checklist_row_not_missable_window` | a checklist row says `"missable": false` while its entry's missable `window` is `during` or `risk` | correct the row (or the entry's window) |
| `warn_dispute_status_drift` | an open dispute whose claims are not `disputed`, or a resolved one whose claims still are | update statuses |
| `warn_invalidated_but_not_patched` | a patch invalidates a claim still marked live | mark it `patched` |
| `warn_stub_entity` | an entity referenced but not defined, with counts | define it, or fix a near-miss slug |
| `warn_unsourced_recommendation` | a setting recommendation with no claim behind it | add `recommended[].claim` |
| `warn_recommendation_not_an_option` | a recommended value that is not literally an option ("Jog or Run") | none, or add an exact option |
| `warn_tier_differs_from_publisher` | a source tiered differently from its publisher's default | confirm or change |
| `warn_claim_spoiler_below_entity` | a claim card would name an entity graded more spoilery than the claim | raise the claim's grade or lower the entity's |
| `warn_guide_cites_weak_claim` | a published guide cites a lead or debunked claim without a gloss | add prose or swap the claim |

The report also lists findings that are not views: rejected rows,
unreadable files, merge conflicts, tier conflicts, probable duplicate
sources, unknown vocabulary and attrs, bad references, relations that
`relation_rule` forbids, versions not tied to a patch, references to retired
keys, vanished public keys, spoilery slugs, Reddit URL shapes, pre-release
community posts, and the normalisations applied.
