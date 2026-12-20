# Vice City Almanac — working notes for Claude

A sourced companion for Grand Theft Auto VI. Static site on GitHub Pages,
served from the root of `main`. The knowledge base is a relational database
compiled from text files; the site is plain scripts with no framework.

Read these before changing anything of substance:

- `blueprint/00-framing.md` — why it exists and who it is for
- `blueprint/01-research-contract.md` — the standard of proof for every claim
- `blueprint/02-blueprint.md` — what is built
- `blueprint/03-frontend-contract.md` — the interface between the scripts
- `blueprint/05-interface-contract.md` — what a page owes its reader, with the
  check for each rule, and the review a change to a page, a list or a control
  goes through before it is committed
- `DECISIONS.md` — every decision, with the options and the reason

## Layout

```
index.html              the shell: nameplate, dock, outlet, icon sprite
css/app.css             tokens, base, components, pages
assets/fonts/           the four open-licence type families, self-hosted, with licences
js/kb.js                GENERATED database export. Never edit by hand
js/kb-schema.js         GENERATED table definitions. Never edit by hand
js/kb-index.js          GENERATED search index, built by the page's own search code. Never edit by hand
js/kb-rank.js           GENERATED search re-ranker (D-051; 8-bit vectors, D-057), fetched when search starts. Never edit by hand
edition.json            GENERATED edition stamp: the data digest and a digest of index.html, css/ and js/. A page left open reads it to notice a newer edition. Never edit by hand
                        (the build also writes three kinds of value into index.html: the ?v= stamp on each script and
                        style address, the vca-file addresses and the vca-edition digest. Never edit those by hand)
js/store.js             export → objects and indexes; routes; registries
js/profile.js           the reader's position; the visibility rule; freshness; ticks
js/ui.js                every shared component, as functions returning HTML
js/views-*.js           pages, grouped; each registers its routes
js/lab.js               the SQL console (loads its engine on request)
js/app.js               router, shell wiring, sheets, toasts, events, boot
data/                   AUTHORING files: sources, entities, claims per domain;
                        disputes, guides, checklists, runs, vocab, redirects
db/schema.sql           the database schema, with its own integrity views
tools/build.py          data/ + schema → SQLite → js/kb.js (stdlib Python)
tools/check.py          the gate. Must pass before any push
tools/smoke-costs.json  GENERATED seconds per leak-hunt unit, which the sharded hunt is split by;
                        python tools/check.py --quick --write-smoke-costs writes it. Never edit by hand
tools/ask.js            the question harness: asks the seed bank the way the search
                        page does, at four reader positions; part of the gate
tools/build_index.js    writes js/kb-index.js; called by build.py (needs node)
tools/build_rank.js     writes js/kb-rank.js from tools/rank/; called by build.py (needs node)
tools/rank/             the frozen re-ranker files (sha1s on record); change only through a blind set
tools/apply_patch.py    applies an editor's patch file to data/ (checks first)
tools/rename_keys.py    renames natural keys everywhere; --redirect once published
tools/merge_entities.py merges a duplicate entity into the one kept, with a redirect
blueprint/              design documents (tracked)
docs/                   working notes, raw research, transcripts (git-ignored)
```

## Commands

```
python tools/build.py            build the database and regenerate js/kb.js
python tools/build.py --check    verify generated files are current; writes nothing
python tools/check.py --quick    the push check: build, scripts, leak hunt, house rules (minutes)
python tools/check.py            the full gate: the push check plus the question bank (over an hour)
node tools/ask.js --seed --no-write --positions std     the question bank alone
python -m http.server 8741 --bind 127.0.0.1     local preview (or the "site" launch config)
```

The page works from `file://` except the SQL console.

## Rules that are easy to break

**Data**

- The claim is the unit. Every claim has a status, sources with tiers, a
  first-seen date and a last-checked date. No claim without a source.
- A status is a rule applied to evidence, not a judgement. The build fails a
  claim whose status is above what its sources support.
- Reddit reaches the Almanac only by relay through a model that can query it.
  Relayed claims are capped at `anecdotal`. Do not try to open Reddit by
  another route.
- Paraphrase. Never reproduce a source's wording. No audio, anywhere.
- Images of the game are used only under the image policy (D-078): one per
  entry, to identify or explain that entry; low resolution; credited, with
  its source and reason in the image manifest; served from the site's own
  files; graded for spoilers like any other content. No galleries, no
  full-size art. An image not in the manifest is not on the site.
- Natural keys (`mission:tourist-trap`, `economy.family-savings-cap`) are
  public identity: addresses and saved progress use them. Do not rename one
  without a redirect in `data/redirects.json`
  (`python tools/rename_keys.py map.json --redirect`). Integer ids are reassigned on
  every build and mean nothing outside it.
- Keys appear in addresses. A key must not state a story outcome.
- Edit authoring files under `data/`, then build. Never edit `js/kb.js`.
  Commit `js/kb-index.js` with it: a change to data or to `js/store.js` makes
  the index stale, and the gate fails a stale one.
- `edition.json` and the stamps in `index.html` go stale with any change to
  data, `index.html`, `css/` or `js/`. Run `python tools/build.py` after the
  last edit and commit both with the change; the gate fails a stale one. A
  script or style is named in `index.html` by its bare path (`js/ui.js`); the
  build adds the stamp.

**Spoilers**

- The visibility rule has one implementation (`js/profile.js`). No view
  compares a spoiler grade to the ceiling or filters by status on its own.
- What is withheld is not in the page in any form, and is never a link.
  A veil shows a count and a reason.
- Never print an entity's name directly. Use `ui.entityChip`, `ui.entityCard`
  or `vis.name`. Mission and chapter names ahead of the reader are spoilers.
- When unsure of a grade, grade higher.

**Front end**

- Views return HTML strings. All data passes through `VCA.ui.esc` or a
  component. No inline handlers: `data-act` plus `VCA.act`.
- Build addresses with `VCA.href`. Deep links must survive a reload.
- Nothing scrolls sideways at 320px. Check in a browser, in both themes,
  before calling a visual change done.
- No third-party requests. The one exception is the SQL engine, fetched only
  when the reader presses the button that says so. Fonts are files under
  `assets/fonts/`, never a font service.
- Never call `localStorage.clear()`: the host is shared with other projects.
  The app owns one key, `vca-profile`.
- Never hide silently. A zero is "none documented yet", an empty page says
  why it is empty, a failure says what failed.

**Repository**

- Commit as the repository's configured identity (a GitHub noreply address).
  Nothing personal in tracked files: no names, emails or local paths.
- Stage explicit paths. Never `git add -A`.
- `docs/` is ignored on purpose: raw research and transcripts stay local.
- Pushing to `main` publishes. GitHub Pages caches scripts and styles for
  about ten minutes; a hard reload shows a new build sooner.
- The site is worked on live (D-095). Run `python tools/check.py --quick`
  before every push: a spoiler shown to a reader cannot be taken back, so the
  leak hunt is never skipped. Run the full gate afterwards on the pushed
  commit, in a copy outside the working tree, and fix what it finds in the
  next push. A change to search or `js/store.js` gets the question bank
  before its push.

## A knowledge run

The Almanac goes stale unless it is re-checked. A run is dated and recorded.

1. Add the run to `data/runs.json` (key `run-YYYY-MM-DD-<slug>`, kind
   `recheck`, `sweep` or `patch-review`).
2. Choose what to check: claims the freshness rule marks stale, open
   disputes ("what we would test first"), leads, and anything a new game
   update could have touched. Exploits, bugs and strategies age fastest.
3. Re-read the sources. For the community layer, ask the relay model for
   each thread's current state and for new threads since the last run, with
   URLs and dates. Record how each source was reached (read, snippet, relay).
4. Write `data/runs/<run-key>.json`: one check per claim looked at, including
   the ones that held, with an outcome (held, strengthened, weakened,
   revised, patched, refuted, unverifiable). When the status changed, give
   `was` (the status before), so the history shows the earlier belief. A
   claim first recorded by this run gets a row with outcome `initial`.
   Update the claim's status in its domain file when it changed. Add new
   claims and sources. A sub-agent writes a patch file instead of editing
   `data/`; the overseer applies it with `tools/apply_patch.py`.
5. Build. Read the Changes page as the run's report. Fix what the build
   flags. Commit the data and the regenerated export together.

`tools/README.md` has the file formats.

## Working with agents

- Sub-agents write to files they own and report to the overseer; they do not
  run git. Decisions go to the overseer, and the answer is logged in
  `DECISIONS.md`.
- Give every agent the research contract. A shared standard of proof is the
  only thing that makes parallel research mergeable.
- Long runs do not stop to ask. Make the cautious choice, carry on, and list
  it in the report.
