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

## D-010 · 2026-12-06 · The data architect's schema is adopted

**Decision.** `db/schema.sql` follows the round 1 data-architecture proposal:
about a hundred STRICT tables. An `entity` supertype with a typed subtype
table per kind of thing (composite keys stop a mission row attaching to a
weapon); lookup tables for every vocabulary; `claim_check` rows as the
history of what was believed; one `missable` table with cutoff edges; and
integrity rules written as `chk_` views (fail the build) and `warn_` views
(reported), so the same checks run in the browser's SQL lab.

**Options.** A lean schema of a dozen tables with JSON columns for
attributes. The typed design above.

**Why.** The owner asked for a sophisticated, normalised database. The typed
design is in third normal form, was tested against every foreign key and
fifteen deliberate violations, and makes "add a weapon class" a data change.
The cost is a longer build script, which is paid once.

## D-011 · 2026-12-06 · Integers are assigned in sorted key order, not from a registry

**Decision.** Surrogate integer ids are numbered in sorted natural-key order
at every build. There is no `ids.json` registry. Natural keys
(`economy.pocket-cash…`, `mission:tourist-trap`) are the only public
identity: routes, shared links and saved progress use them and nothing else.

**Options.** The architect recommended an append-only registry so integers
stay stable and diffs of the generated file stay small.

**Why.** The build stays a pure function of `data/`: no write-back step, no
`--assign` mode to forget, no merge conflicts on a registry file. Nothing
outside the generated file ever sees an integer. Revisit if the export
passes about 5 MB raw, when renumbering diffs would start to bloat history.

## D-012 · 2026-12-06 · Status is set by the author and capped by the evidence

**Decision.** Authors write a claim's status. The build derives the highest
status the linked sources allow (tier, read access, independence by
publisher, the relay cap from D-009) and reports any status above it. For
the first run this is a report, corrected by an editorial pass; afterwards
it fails the build. `disputed`, `patched` and `debunked` must each carry
their own evidence: a dispute with two sides, a named patch, a contradicting
source.

**Options.** Derive status entirely. Let authors set it freely.

**Why.** Derivation alone cannot see that a tier 2 article merely repeats a
Reddit post, and cannot express "patched". Free setting drifts across a
dozen agents, which is what D-004 was written to stop.

## D-013 · 2026-12-06 · Undefined entity references become stubs

**Decision.** A claim may name an entity no file defines. The build creates
a stub row, lists it with its reference count, and the overseer resolves the
list. A stub cited by a published guide fails the build.

**Why.** Research runs in parallel (D-008), so agents guess each other's
slugs. Failing the build would block integration. Dropping the link would
lose information.

## D-014 · 2026-12-06 · Authoring format v2

**Decision.** Accepted from the architect: patched claims name their patch
(`patched_by`); disputes get a body in `data/disputes.json` (the question
and what would settle it); research runs are listed in `data/runs.json` and
later runs record their checks in `data/runs/<run>.json`; `first_seen` means
the earliest supporting source; any entity may be missable, with a cutoff
and a recovery value; a control is one entity with a binding per platform;
sources may declare `copy_of`. The first run's files are v1 and the build
reads both shapes until an editorial pass migrates them.

Added from the product concept: claims may carry an `action` (an instruction
safe to show at a lower spoiler grade than its reason) and a point after
which they stop being a spoiler; sources get a short route-safe key;
missables record how to recover them.

## D-015 · 2026-12-06 · Audiences: play styles plus one "essential" flag

**Decision.** The audience vocabulary is `beginner` (shown as "new-player
essential"), `casual`, `optimiser`, `completionist`, `curious`. `midgame` is
dropped at build time.

**Options.** The product agent proposed dropping both `beginner` and
`midgame`, since position in the story is already the chapter window.

**Why.** `midgame` duplicates the chapter window and goes. `beginner` stays
because it answers a different question: of ninety spoiler-free claims with
no chapter, which dozen does someone need before pressing start. That is an
editorial judgement the chapter window cannot make.

## D-016 · 2026-12-06 · Entity ownership settles duplicate definitions

**Decision.** When several research domains define the same entity key, it
is one entity. Each entity type has an owning domain (missions, chapters and
characters belong to story-structure; settings and controls to
settings-controls; and so on, listed in `data/vocab.json`). The owner's name
and summary win, attributes merge by filling gaps, aliases and sources are
unioned, and a real conflict is reported.

**Why.** Seven domains named the same fences, gyms and patches. That is
agreement, not error, and should cost nothing to reconcile.

## D-017 · 2026-12-06 · Chapter titles are stored as the game prints them

**Decision.** The third chapter's title is stored uncensored, with the
censored spelling as an alias.

**Why.** It is the game's own title, the game is rated for adults, and an
almanac that renames things cannot be searched by what the player sees.

## D-018 · 2026-12-06 · Experience design adopted, with four changes

**Decision.** The experience concept ("a pocket annual printed for the night
shift") is the design. Its eleven open questions are ruled as follows.

| # | Proposal | Ruling |
| :-- | :-- | :-- |
| 1 | The neon accent means "you" only | Adopted |
| 2 | Claim status drawn as moon phases | Adopted, and the word always accompanies the mark |
| 3 | Four type families | Adopted, with system fallbacks so the page reads before fonts load |
| 4 | Dock with a playthrough tile; left-handed mirror | Dock adopted. Mirror deferred |
| 5 | Visibility rule | The product concept's rule is the rule (D-019); the design's veil is how it looks |
| 6 | Dark by default | Adopted, with Light and Match system |
| 7 | Protagonists as monograms | Adopted |
| 8 | Freshness at 7 and 30 days | Changed: shelf life depends on the kind of claim (D-020) |
| 9 | "I'm past it" advances the chapter | Adopted, with a short undo, and it rings the closing bell |
| 10 | Personal "you are here" on ladders | Deferred |
| 11 | Disputes side by side even at 390px | Changed: side by side from 520px, stacked below |

**Why the changes.** The overseer opened the concept mock in a browser at
375px. It scrolled sideways: the point-of-no-return panel, the dispute's
second column and the margin notes ran off the screen, and the dock was
misplaced. The concept had not been tested in a browser. Ruling 11 follows
from that, and the blueprint now carries layout rules and a browser check in
the release gate.

## D-019 · 2026-12-06 · One visibility rule, and it always counts what it hides

**Decision.** A claim shows when its spoiler grade is within the reader's
ceiling (or the story has passed the point where it spoils anything), it is
inside the reader's horizon (grade 0 ignores the horizon), and its status
meets the evidence floor (disputed, patched and debunked always pass).
Defaults: ceiling 1, horizon through the next chapter, floor anecdotal.
Anything withheld is replaced by a line that counts it and names the reason.
The rule has one implementation and no view may filter on its own.

**Options.** The design concept proposed a simpler rule (grade against
ceiling only). The product concept added the horizon, the floor, expiring
spoilers and "instruction before reason".

**Why.** The simple rule fails the mid-playthrough reader in both
directions: it hides chapter 1 facts from someone in chapter 4 because they
were once spoilers, and it shows a chapter 5 mechanic to someone in chapter
1 because it is "only" grade 1. Corrections pass the floor because a reader
who hides weak claims still needs to be told that a popular one is false.

## D-020 · 2026-12-06 · Freshness depends on what kind of claim it is

**Decision.** Shelf life before a claim is shown as ageing: 10 days for
exploits, bugs and strategies; 30 for tips, mechanics, recommendations and
sentiment; 90 for everything else. Any claim last checked before the newest
game update is flagged as not re-checked since that patch. Age is measured
against the reader's own date.

**Why.** A money exploit and a chapter count do not go stale at the same
rate. Measuring against the reader's date means an Almanac nobody has
refreshed for three months looks three months old, which is the truth.

## D-021 · 2026-12-06 · Navigation: Today, Browse, Search, Track, You

**Decision.** Five dock places. Pulse (the community layer) is not a dock
place; it is a first-row destination on Today and on Browse.

**Options.** The product concept gave Pulse a dock place and put position in
a status pill. The design concept gave position a dock tile.

**Why.** Position is the thing every page depends on, so it earns the
permanent place. Community findings matter as much as anything in the
Almanac, but they are already woven through every page as claims; a reader
meets them without going to a separate room. Pulse is where you go to read
them as a group.

## D-022 · 2026-12-06 · Version 1 is the whole route table, not a cut-down MVP

**Decision.** The first release includes every page in the blueprint,
including the catch-up audit, the point of no return assistant, the changes
log and the SQL lab. Offline install, share links, the left-handed dock,
personal ladder marks and a map are deferred.

**Why.** The owner asked for a considerably polished product, not a
prototype. What is deferred either needs assets that do not exist yet (a
map without game art) or adds a second way of storing state.

## D-023 · 2026-12-06 · Fonts and the SQL engine are loaded from public CDNs, and said so

**Decision.** Fonts come from Google Fonts by stylesheet link. The SQLite
WebAssembly engine is loaded from a public CDN, only when the lab page is
opened. Both are named on the About page. Self-hosting the fonts is listed
as a next step.

**Options.** (a) System fonts only. (b) Self-host font files in the repo.
(c) Link the CDN.

**Why.** (b) is the better end state: no third-party request at all. It
needs font files downloaded into the repository, and downloading files is
something the overseer asks the owner about first; the owner is away, so it
waits. (a) would cost the design most of its character. (c) is honest as
long as it is disclosed, and the page does not depend on it: every family
has a fallback.

## D-024 · 2026-12-06 · Publisher tiers for the first run

**Decision.** Tier 2: IGN, GameSpot, Eurogamer, PC Gamer, GamesRadar,
Polygon, Kotaku, VGC, The Guardian, Digital Foundry, Push Square, Pure Xbox,
Shacknews, PowerPyx, GTABase, Dexerto, Beebom, KeenGamer, Gfinity, Insider
Gaming, Notebookcheck, TrueAchievements, PSNProfiles guides. Tier 3: Reddit,
GTAForums, YouTube creators, gta.wiki and other crowd-edited wikis. Tier 4:
sites that restate other guides without their own testing (FinalBoss,
NeonLightsMedia, GTABoss, GameRiv and similar). Where two agents tiered the
same publisher differently, the lower trust wins. Two articles from one
publisher are one voice, not two.

**Why.** Research agents asked. A claim is `confirmed` on tier 1, or on two
independent tier 2 sources; counting one outlet twice would inflate that.
