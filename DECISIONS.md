# Decision log

Every decision of consequence, newest at the bottom. Each entry says what was
decided, what else was on the table, and why. The project owner delegated all
decisions to the overseer on 2026-12-06 and asked for them to be written down,
so this file is the record. Agents raise open questions to the overseer and
the answers land here.

Format: `D-nnn · date · title`, then Decision / Options / Why.

---

## D-001 · 2026-12-06 · Static site on GitHub Pages, no bundler

**Decision.** The app is a static site served from the repository root on
GitHub Pages (`main`, `/`), with an HTML shell, plain scripts and hash routing.
No framework, no bundler, no CI.

**Options.** (a) Static, no build for the app code. (b) A framework app
(React/Svelte) with a build and an Actions deploy. (c) A hosted backend with a
real database server.

**Why.** The owner asked for the public repository to be the host. The sister
project (the Coiled Compendium) runs exactly this way and its conventions are
the house style: push to `main` publishes, a local Python checker is the gate.
A backend would add an account, a bill and an attack surface for a read-mostly
reference. The one thing a framework would buy, components, is cheap to do by
hand at this size.

## D-002 · 2026-12-06 · The knowledge base is a relational database, compiled from text

**Decision.** The source of truth is a set of JSON authoring files under
`data/` using natural keys. A stdlib Python build compiles them into a
normalised SQLite database defined by `db/schema.sql`, with foreign keys and
check constraints on. The build exports the tables to one generated script
the site loads. No binary database is committed.

**Options.** (a) Hand-written JS object literals, as in the Compendium.
(b) A committed `.sqlite` file fetched by the browser. (c) Text authoring
files compiled through SQLite to a generated script.

**Why.** The owner asked for a sophisticated normalised relational database.
(a) is not one. (b) is one, but a binary in git cannot be reviewed in a diff,
and fetching it rules out opening the site from disk. (c) keeps every fact
reviewable as text, lets SQLite enforce integrity at build time, and still
ships a real relational model: the browser can rebuild the SQLite database
from the same tables for ad hoc SQL.

## D-003 · 2026-12-06 · The claim is the unit of knowledge

**Decision.** Everything the Almanac asserts is a claim with a kind, a status,
sources (each with a tier, a publication date and a retrieval date), a
first-seen date, a last-checked date, a spoiler grade and a chapter window.
Re-checks are stored as history, not as overwrites. Contradictions are kept
as disputes.

**Options.** (a) Plain guide pages with footnotes. (b) Structured entities
only (weapons, missions) with prose around them. (c) Claims as the atom, with
entities and guides built on top.

**Why.** The owner asked for community and anecdotal knowledge to be tagged
and dated, and for future runs to re-check what still holds. That requires
each statement to be individually addressable. It is also the Compendium's
proven idea (source marks, tiers, open disputes) taken one step further.

## D-004 · 2026-12-06 · Source tiers and a status ladder, defined before research began

**Decision.** Five source tiers (Rockstar; established outlets; first-hand
community; derivative sites; machine synthesis) and seven statuses
(`confirmed`, `reported`, `anecdotal`, `lead`, `disputed`, `patched`,
`debunked`), with minimum evidence for each. See
`blueprint/01-research-contract.md`.

**Why.** The game is three weeks old and the web is full of pages that copy
each other. Without a rule written down first, twelve agents would each
invent their own standard of proof. Machine synthesis gets its own tier at
the bottom because the project's seed material is a ChatGPT report: useful
for leads, never enough on its own.

## D-005 · 2026-12-06 · Raw research stays out of the public repository

**Decision.** `docs/` is git-ignored and holds page dumps, ChatGPT
transcripts and concept drafts. Tracked files contain only paraphrased,
attributed knowledge and the project's own writing. Blueprint and decisions
are tracked (`blueprint/`, `DECISIONS.md`).

**Why.** The repository is public. Copying guide text or Reddit comments into
it would reproduce other people's work. The Compendium draws the same line.
The blueprint is tracked, unlike the Compendium's working notes, because the
owner asked for decisions to be documented thoroughly and a public project
benefits from showing its reasoning.

## D-006 · 2026-12-06 · Agents: Opus 5.5 at high effort, overseen by Fable 5.2

**Decision.** Every sub-agent runs on Opus 5.5 at high effort, as the owner
instructed. The overseer writes each brief, answers agents' questions itself,
reviews what comes back and does the integration.

**Why.** Owner instruction. Recorded so a later session keeps doing it.

## D-007 · 2026-12-06 · Repository name and identity

**Decision.** Public repository `samurairacy/vice-city-almanac`. Commits are
authored under the GitHub noreply address. Nothing personal in tracked files:
no real names, email addresses or local paths. Explicit paths are staged,
never `git add -A`.

**Why.** Matches `coiled-compendium` in naming and in privacy practice.

## D-008 · 2026-12-06 · Research and concept work run in parallel

**Decision.** Research agents start immediately against the v1 intake format,
while concept agents work on product, data and experience design. The intake
format is deliberately close to the authoring format, so whatever the
blueprint changes can be absorbed by the build script.

**Options.** Finish the blueprint first, then research.

**Why.** Research is the long pole and its shape (claims, sources, entities)
does not depend on the page design. Waiting would cost hours for no gain.

## D-009 · 2026-12-06 · Reddit reaches us by relay, and relayed claims are capped

**Decision.** Reddit threads are gathered through ChatGPT (in the owner's
Chrome), because the Chrome extension refuses reddit.com outright and
automated fetches are blocked. Each relayed thread is a tier 3 source marked
`access: "relay"` and must carry its exact URL. A claim that rests only on
relayed threads is `anecdotal` at most and is labelled as relayed in the app.
It can rise only when a source we read ourselves supports it.

**Options.** (a) Treat ChatGPT's account of a thread as if we had read it.
(b) Treat everything relayed as a bare `lead`. (c) The cap above.

**Why.** (a) hides a model's summary behind a human community's name, and
summaries drift. (b) throws away the grassroots layer the owner specifically
asked for. (c) keeps the community voice visible and dated while saying
plainly how it reached us. The owner anticipated this route: ChatGPT can
query Reddit directly and we cannot.
