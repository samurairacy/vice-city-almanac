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

## D-025 · 2026-12-06 · Round 2: an adversarial review of the blueprint, and what it changed

**Decision.** A reviewer with no stake in the design was asked to attack the
blueprint against the real data. It returned 41 findings. The rulings on the
ones that matter are D-026 to D-033 below; the full list is in the working
notes (`docs/concept/round2/critique.md`, not tracked).

**Why.** Three concept agents and the overseer had all agreed with each
other. The review's main point was one none of them had made: the features
that set the Almanac apart (what is about to close, what you missed,
instructions that are safe before their reasons) had **no data behind them**.
Ten entities were marked missable with no cutoff; no claim had an action;
no dispute had a stated question; there were no guides or checklists. The
build was reordered as a result: an editorial pass (missables and
checklists, actions and spoiler grades, guides, disputes) now runs alongside
the page build and is a condition of release, not a follow-up.

## D-026 · 2026-12-06 · Spoilers expire only on evidence

**Decision.** A claim stops being a spoiler when an editor has said when
(`spoils_until`), or when every story mission it is about is already behind
the reader. A chapter window alone no longer expires anything. This amends
D-019.

**Why.** The first rule opened anything from chapter 2 to a reader in
chapter 3. That is right for "the chapter ends with X" and wrong for an
optional secret the reader has not found yet.

## D-027 · 2026-12-06 · Names of story beats ahead are spoilers, whatever their grade

**Decision.** A mission or chapter from a later chapter than the reader's is
treated as grade 2 however it was graded. Later chapters show as "Chapter 4",
without the title. One exception: a point of no return in the reader's own
chapter is always named, because the reader has to recognise it to act.
Story trophies get a chapter and a grade. A checklist row and a source
headline are graded too (`vis.item`, `vis.source`).

**Why.** Every mission in the data is grade 1, so the default reader could
see the whole game's mission list, and a trophy named after the next
chapter's title. The visibility rule covered claims and entries but not the
text around them.

## D-028 · 2026-12-06 · What is withheld is not in the page, and is never a link

**Decision.** A veil renders a count and a reason and nothing else. The
withheld text is not in the document in any form until the reader peeks. A
veiled entry is never a link, because its address would name it. Hashed
route keys were considered and rejected; instead, claim and entry slugs are
written to be spoiler-safe, and the build lists high-grade keys that state an
outcome so an editor can rename them with a redirect.

**Options.** (a) Opaque hashed route keys for anything grade 2 or higher.
(b) Neutral slugs plus never linking to a veiled thing.

**Why.** (a) breaks readable addresses for everyone to protect against a
leak that (b) already closes: a reader only reaches a veiled claim's address
by choosing to open it. Hiding text with markup alone would still expose it
to find-in-page, screen readers and page translation.

## D-029 · 2026-12-06 · "May be shown" and "worth showing now" are different

**Decision.** Today ranks by relevance to the reader's position: claims
about this chapter first, chapterless claims after, claims whose window has
closed not at all. A reader can dismiss a claim from Today ("Got it") so the
list refills. The "new-player essential" tag is cut back from 477 claims to
the sixty or so that earn it.

**Why.** Two thirds of claims have no chapter. Without ranking, Today would
look the same in chapter 1 and chapter 4.

## D-030 · 2026-12-06 · Position is the chapter; the mission is a refinement

**Decision.** Setup asks for the chapter, then one question per point of no
return in that chapter ("Have you started Tourist Trap?"). The
mission-by-mission stepper stays as an optional "be more exact".

**Why.** A reader arriving in chapter 3 should not have to walk thirty
missions to tell the Almanac where they are, and what the Almanac most needs
to know is which side of each cutoff they are on.

## D-031 · 2026-12-06 · No third-party requests by default; system fonts until fonts can be self-hosted

**Decision.** This replaces D-023. The site loads no web fonts in version 1.
Each type role is a system font stack, with the chosen families listed first
so that self-hosted files switch them on later with no other change. The SQL
engine on the lab page is fetched from a public CDN only when the reader
presses a button that says so.

**Why.** A font stylesheet from Google sends every reader's address to
Google. The README promises no tracking, and the review was right that a
disclosure does not square the two. Self-hosting needs font files downloaded
into the repository; the overseer asks the owner before downloading files,
and the owner is away. So the honest default ships now and the better
typography is one approved download away. **Open question for the owner.**
Answered on 2026-12-06: yes. See D-039.

## D-032 · 2026-12-06 · Freshness: the patch flag is for volatile claims only, and fresh is silent

**Decision.** Amends D-020. "Not re-checked since the last patch" applies
only to the kinds a patch plausibly changes (exploits, bugs, strategies,
tips, mechanics, hidden features, recommendations). A fresh claim shows only
its checked date; the gauge appears when a claim is ageing or stale.

**Why.** As first written, the next game update would have flagged every
claim in the Almanac at once, including "the game has five chapters". A
warning on everything is a warning on nothing.

## D-033 · 2026-12-06 · Trust: say that AI wrote it, and show the working

**Decision.** The About pages state plainly that AI models research,
paraphrase and grade the claims under human direction and can be wrong.
Every claim shows a generated "why this status" sentence computed from its
sources (how many independent voices at which tier, read or relayed).
Relayed community numbers (upvotes) are labelled approximate. Saved progress
is described honestly: it lives in one browser, the last backup date is
shown, and the app never clears storage it shares with other projects on the
same host. The single-key "/" shortcut was removed (it fails keyboard
accessibility guidance); Back closes an open sheet.

**Why.** A reader deciding whether to trust the Almanac deserves to know how
it was made, and to check any single claim without taking the whole on
faith.

## D-034 · 2026-12-06 · An outside review by ChatGPT, and what it changed

**Decision.** ChatGPT was asked to review the design as a blunt product
critic and to search Reddit for what players say they needed. Rulings:

| Its point | Ruling |
| :-- | :-- |
| The home page should answer five player questions, and research machinery should stay off it | Adopted. Today leads with the next cutoff and a quick-reference row; community, changes and method sit lower or elsewhere |
| The controls reference is a first-class, repeat-use page | Adopted. Controls and settings get their own designed pages, not a generic list |
| "Missable" is not binary; needless panic is a harm too | Adopted. A missable records what is at stake (`trophy`, `completion`, `reward`, `story`, `none`) and what replaces it, next to whether it can be recovered. Checklists separate "often called missable, but not" |
| Source reputation is not evidence quality | Adopted for the model: each source link can record how the source knows (`tested`, `observed`, `testimony`, `inference`, `assertion`, `official`). Empty for the first run; later runs fill it |
| "Last checked" is not "last tested" | Adopted in wording: the Almanac says "sources checked", and the method page says what that does and does not mean |
| A queue of tests that would settle open questions | Adopted as part of Disputes ("what we would test first"), ranked by what rides on each |
| Split the status into several dimensions | Not adopted. Platform, game version, patch effects, dispute membership and check history are already separate columns; the single status is the reader-facing summary of them (D-004 stands) |
| Spoiler preferences by kind (story, mechanics, secrets, names) | Deferred. Version 1 keeps one ceiling plus the horizon; names of story beats ahead are already handled separately (D-027). A "hide secrets until I ask" switch is the first candidate after release |
| Cut the SQL console from the first release | Not adopted. The owner asked for the relational database to be part of the app. It stays, off the main paths, loaded only on request, with a spoiler warning |
| Demote Pulse, Disputes and Changes | Partly adopted: none is a dock place (D-021), and disputes appear inline wherever their claims do. They keep their pages because the owner asked for the grassroots layer to be first class |
| A position-aware interactive map | Deferred: it needs original cartography, and the project uses no game art |
| An unlock and prerequisite navigator ("why can't I do this yet") | Adopted as a second editorial wave: it needs "available after" relations the first research run did not record |

**Why.** The owner asked for ChatGPT to be a close collaborator, not only a
route to Reddit. Its review agreed with the adversarial review on the main
point (the product must be about the player's next decision, not about the
knowledge base) and added evidence for it: the most-upvoted advice threads
are about the first point of no return and about controls the game never
explains. It also listed competing checklist apps, which is why the README
does not claim the idea is new. What it cannot be is a source: everything it
relayed is recorded as a lead until read first-hand.

## D-035 · 2026-12-06 · Disputes: what earns the name, and what the first editorial pass left open

**Decision.** The disputes editor reduced 46 agent-keyed disputes to 36 and
asked for rulings. They are:

| Question | Ruling |
| :-- | :-- |
| Six disputes where one side rested only on a tier 4 page, or on one tier 3 page against several tier 2 outlets (aim-assist range, stick deadzone default, motion blur default, the 930 fix count, the Criminal Profile surrender tier, the Zenith membership price) | Dissolved. A dispute needs credible evidence on both sides. The weaker page stays on each claim as a contradicting source, so nothing is hidden |
| Respawn location and store-robbery star level, where neither side is strong | Kept. Weak against weak is an open question, which is what a dispute is |
| Series X against PS5 stability; the "visual downgrade" after update 930 | Kept. The first names the read that settles it (the frame-rate analysis itself); the second is worded as perception, not fact |
| Four community splits where confirmed tier 2 claims outside the dispute lean one way | Kept open as community disputes. The confirmed claims stay confirmed and are listed as related evidence; a single relayed post does not demote them |
| Two well-supported claims that became `disputed` by joining a dispute | The rule stands: both sides of an open dispute are marked disputed, and the dispute block shows the count on each side, so a lopsided dispute looks lopsided |
| Disputes about counts that depend on a counting rule (missions, endings, weapons, hours) | Kept: players ask the plain question |
| 135 duplicate pairs and two "supersedes" pairs | Recorded in the editor's notes only. There is no loader for claim-to-claim relations yet; it is first on the list for the next build round |
| Conflicts with no key yet (the Strangers and Freaks lockout, whether the finale can be replayed after the credits, and five smaller ones) | Not opened in this pass. They go to the next knowledge run with the relay questions that would settle them |

**Why.** The research contract says a status is a rule applied to evidence.
Calling a tier 4 outlier a "dispute" would let the weakest page on the web
demote any fact; refusing to call weak-against-weak a dispute would hide
real uncertainty. The line is credibility on both sides, not the number of
voices.

## D-036 · 2026-12-06 · Missables: conventions

**Decision.**

1. A thing picked up inside a mission has that mission as its cutoff, read
   as "closes when the mission ends". Recovery is `reload-only`.
2. `never` and `reload-only`: reload-only where a source names reloading as
   the remedy; never where sources say gone for good. (Anything can be
   reloaded in principle; the field records what the sources say.)
3. Where a source says only "before the chapter ends", the cutoff is the
   mission that closes that chapter's free roam (Tourist Trap, Checking
   Out, The Cartel Heist, Sunset) and the note says it is an outer bound.
   Where the community gives an earlier deadline, the earlier one is used.
4. Losses at a chapter change that are replaced by an equivalent are
   recorded with stakes `none` and a "replaced by" sentence, and are
   grouped as "Often called missable, but not". Checklist items gain an
   optional `group` heading (`checklist_item.group_label`).
5. Inputs to the ending are claim-only items on the finale list; the
   systems behind them are not marked missable.
6. A missable's note is reader-facing prose. It never cites a claim key.
7. The build check on `spoils_until` allows a claim that expires at the end
   of chapter N while its window opens in chapter N+1: that is the normal
   shape of a chapter-transition claim.

**Why.** Recorded so the next editor makes the same calls. Convention 1
matters to the interface: the point-of-no-return panel lists the pickup
before its mission, and the tracker closes it when the mission is marked
done.

## D-037 · 2026-12-06 · Spoiler audit: rulings, and neutral keys before first publication

**Decision.**

1. The audit's regrades, expiries and the cut of the beginner tag from 482
   claims to 64 are applied as written, with these changes.
2. Three money claims (the barn loop, treasure diving, better fences later)
   keep their low grade. The one sentence in each that gave away the
   chapter change is removed instead; the instruction survives as the
   claim's action. Raising them would have hidden useful first-chapter
   advice to protect a sentence that did not need to be there.
3. The recoverable lockbox claim expires after Chapter 1. Every reader in
   Chapter 2 has seen the event, and that is exactly when the money matters.
4. Claims about endings never expire by position. A reader who has finished
   has seen one ending, not all of them; the ceiling stays their choice.
5. Mission and trophy names that only hint at a beat stay at grade 1: the
   names-ahead rule (D-027) already keeps them from readers who are not
   there yet. The UFO cluster stays at grade 2 (the cautious reading).
6. Three grade 2 claims stay on the beginner list because their grade 0 to
   1 actions are the most important first-hour instructions in the base.
7. Sixty-one claim keys and one entity key that stated an outcome ("best
   ending", "lost at chapter 2") were renamed to neutral ones, with no
   redirects, because no key had been published yet. Three duplicate
   entities were folded together the same way. From first publication on, a
   rename needs a redirect (`tools/rename_keys.py --redirect`).

**Why.** "A key must not state a story outcome" is a rule in the working
notes, and the cheapest moment to honour it is before anyone has a link.

## D-038 · 2026-12-06 · The second pass: reading in full what the first round only glimpsed

**Decision.** A second run on the same day (`run-2026-12-06-second-pass`)
read 37 pages in full: 12 from Rockstar (Support and Newswire) and 25 from
established outlets, pages the first round held only as search summaries or
had not opened. It is recorded as a re-check with its own ledger: 136 claims
looked at, 25 strengthened, 3 revised, 3 weakened, 1 refuted, 80 held, and 24
new claims taken from Rockstar's own pages. Rulings on what it found:

| Finding | Ruling |
| :-- | :-- |
| Three Rockstar pages give 10 November for pre-load; 12 November was the boxed-copy date | `dispute.pre-load-date` is settled. The 10 November claim is confirmed, the 12 November claim is debunked and kept as a myth with the correction beside it |
| The duplicated mission in update 930's notes is "Fully Catered"; "Catering Truck" came from one outlet's copy | Claims corrected. The phantom entry `mission:catering-truck` is retired with a redirect. Its patch effect is "changes", not "invalidates": Rockstar says a reboot clears it |
| Three first-round citations rested on search summaries the full pages do not bear out | Stances corrected to "mentions"; one claim falls back to anecdotal. This is the research contract working as intended: a snippet is not a read |
| One tier 2 source each on the Saint rank, the name of relationship level 2, and console stability | Recorded as evidence on the open disputes. One outlet does not settle a dispute |
| Pages stored under two addresses; patch entries defined in two domains; two duplicate claims | Left for the next run's housekeeping |

Three changes to the tooling came with it. The patch tool now applies source
upgrades and source links. A run ledger can say what a claim's status was
before a check (`was`), so the history shows the earlier belief instead of
today's twice. A claim first recorded by a later run is credited to that run.
When two runs share a day, a row with no ledger entry belongs to the earlier.

**Why.** The owner asked for knowledge runs whose history shows what held
and what changed. The second pass is the first real one, and it found the
gaps in how the history was recorded as well as in the knowledge.

## D-039 · 2026-12-06 · The fonts are self-hosted

**Decision.** The owner answered D-031's question: download the fonts and
self-host them. The four families the design chose (Fraunces, Atkinson
Hyperlegible Next, Atkinson Hyperlegible Mono, Big Shoulders) are now files
under `assets/fonts/`, each with its licence text, and `css/app.css` declares
them. The system font stacks stay behind each family as the fallback.

| Question | Ruling |
| :-- | :-- |
| Where to get the files | Google Fonts, fetched once on 2026-12-06. It is the families' primary distributor and serves variable files already cut to a weight range and a script. Nothing on the site points back at it |
| Which weights | Only the ranges the stylesheet uses: display 500–800 (italic 500–700), reading 400–700 in both styles, mono 400–600, signage 700–800. Italic reading text gets the full range, not the single weight first pencilled in, so bold italic is drawn and not faked |
| Which scripts | Latin and extended Latin, as separate files with `unicode-range`. Today's text needs only Latin; the extended file costs a reader nothing until a page holds such a character, and saves a silent fallback when a name with one arrives |
| Loading | `font-display: swap`: text shows at once in the system stack and re-sets when the file arrives. Two files (reading roman, display roman) are preloaded from the page head. A page opened from `file://` may keep the system fonts in some browsers; that is the fallback working, not a fault |
| Keeping it honest | The gate fails if the stylesheet names a missing file, if a font file is unused, if a family lacks its licence, or if anything names a font service |

**Options.** (a) Stay on system fonts. (b) Self-host all four families.
(c) Self-host only the reading face. (b) is what the owner approved and what
the design was drawn for.

**Why.** The design's almanac feel rests on its type, and on a Windows or
Android device the system stand-ins were the weakest part of it. The cost is
twelve files (about 520 KB in the repository); a first visit fetches the six
Latin ones (about 300 KB), once, from the same host as everything else.

## D-040 · 2026-12-06 · Testing by questions: the Almanac is judged by whether readers get answers

**Decision.** The owner asked the published site one ordinary question (the
key valuables in a named robbery venue) and it failed four ways at once:
natural wording found nothing, the one note that answers it was held back
from a reader already past it, the venue had no entry, and the note itself
was a single-source one-liner. The gate had tested rendering, spoiler leaks
and layout, never the thing the Almanac is for. From now on it is tested by
questions, and the work is done by named agents the owner can open.

| Part | Ruling |
| :-- | :-- |
| What counts as a failure | Seven categories, used in every report: retrieval, linkage, visibility, coverage, answer quality, presentation, wrong. A category that recurs gets a systemic fix (search, a build rule, the schema, a research run), never a hand-patched row |
| The test | A bank of 450+ questions written blind to the data, across ten reader types and several positions in the story, each with variants in the reader's own words. A harness runs them through the real search and the real visibility rule |
| The targets | Held answers shown in the first three results: 95% on the main wording, 85% on every variant. Wrongly withheld: zero. Bank answerable at all: 80% after this effort. Answers that are direct, specific, sourced and dated: 90%. An independent re-read of a sample against its sources: nothing unsupported |
| The loop | Diagnose, fix by category, re-run the whole bank, let the failure counts choose the next round. Publish when the targets hold on two consecutive runs |
| Permanence | The question bank joins the gate with a pass-rate floor. Every knowledge run adds questions and may not lower the rate |
| An honest miss | A search that finds nothing says the Almanac has nothing documented on that yet and offers a way to ask for it |
| Agents | Each runs as its own session on Opus 5.5 at high effort, owns named files only, and reports to the overseer. The overseer keeps the data, the schema, the build, git, this log and the Reddit relay. Wave 1: reader panel, search engineer, link and grade auditor, coverage cartographer, robberies researcher, walkthrough tester |

**Options.** (a) Fix the one question. (b) Fix search alone. (c) Treat the
question as a sample of a class and build the test that would have caught it.
(c): the same four faults will be hiding behind hundreds of other questions.

**Why.** The owner's first brief asked for a companion for every kind of
player. A companion is measured by answers, and nothing in the first build
measured answers. The earlier sub-agents also ran inside the overseer's
session, where the owner could not see or steer them; these do not.


## D-041 · 2026-12-06 · Wave 1 rulings: what the first round of question testing changed

**Decision.** Six agents reported (488 blind questions, a rebuilt search, a
link and grade audit, a coverage map of 1,506 things a full companion holds,
39 robbery sites researched venue by venue, a ten-reader walkthrough of 74
tasks). Their open questions came to the overseer. These are the answers.

| Area | Ruling |
| :-- | :-- |
| Visibility | A trophy never raises a claim's grade. A trophy's own name is still held back in prose and its chip is still veiled one by one, so nothing new is printed; what changes is that a note about a place is no longer hidden because a hidden trophy is linked to it. Ten oddball-feat trophies drop from grade 2 to 1; story trophies and side-strand finales stay at 2 |
| Visibility | Finishing the story lifts the spoiler limit to everything, with an undo. A reader who types a name from ahead of their position is told everything that matches is held back, with counts; never a silent miss. A reader at limit 0 still gets premise-level facts and plain mechanics |
| Names in addresses | A key or a source title can print a name the page is holding back. Both fixes: the rule holds or redacts source titles, and keys that name something ahead are renamed with redirects. The build gains a check for such keys |
| Entities | Duplicates are merged with a redirect by a new tool (`tools/merge_entities.py`): the kept keys are `activity:randy-wish-list`, `activity:illegal-operation-raid`, `activity:payday-loans`, `gear:stash-bag`. Mini golf and golf putting are left for a researcher to tell apart |
| Entities | An entity is made for anything a reader looks up by name (a venue, a weapon, a vehicle, a mission, a named character with a role, a unique animal). Long directories (every branch of a chain, every common species) are one claim per region or class that lists them. Missions follow the 109 main and 27 optional list; an entry another site splits out becomes an alias or a step |
| Places | A new location kind, `hideout`, shown as "Robbery site". 22 sub-regions are created; nine parents inferred from where a venue was placed are accepted as navigation and flagged for confirmation against sources |
| Aliases | A group word ("gym", "robbery") is never put on one member as an alias: it becomes a search group that answers with the group. Generic aliases on systems and terms stay, since those are never held back. Fence aliases move from the characters to three new fence locations |
| Disputes | A disputed count is one dispute with one claim per figure, each with its sources. Four opened from the robbery run (safe codes fixed or per save, two venue counts, one safe's position). `system:endings` stays at grade 3 and six notes stay unlinked from it |
| Robbery valuables | What a site holds is also stored as rows (`location_valuable`: what, where, how it opens, code, where the code is found, cash range), each resting on a claim. The row is a reading of its claim, shown only when the rule shows the claim; the build fails a row whose claim does not name the site and the item |
| Search | The harness joins the gate with floors now (90% main, 80% variants on the seed), and with leak gating once the names-in-addresses fix lands. The vocabulary moves out of code into `data/vocab.json` and five `search_*` tables, so a researcher can add a reader's word without touching code. The index is warmed in idle time after boot |
| "Nobody knows yet" | A question whose honest answer is that it is unknown or unpatched counts as answered when the Almanac says so with sources and a date |
| Sources | GTABase is read one page at a time to verify a fact and is cited; its lists are never copied. Two publishers gain default tiers. The Gutterball missable record is kept and a relay question is asked instead |
| Patch tool | Patches can now open disputes, edit checklist lines, remove an alias with a reason, and set a venue's valuables. The run ledger and redirects stay with the overseer |
| First visit | The theme follows the device. A "missing topic" issue template gives the honest miss somewhere to go |
| Process | Wave 2 runs as nine sessions: link auditor, robberies, search, spoiler rule, play pages, reference pages, base weapons, unique weapons, early missions. Each owns named files; no two write the same file. Nothing is published until the D-040 targets hold on two consecutive runs |

**Options.** On visibility: (a) unlink trophies from the notes they hid,
(b) regrade every hidden trophy, (c) the rule above. (c) with a narrow (b):
unlinking loses the path from a trophy to its how-to, and a blanket regrade
would show story trophies early. On valuables: (a) leave them in prose,
(b) a table with its own sources, (c) rows that point at claims. (c): a
second place to record evidence would drift from the first. On search words:
(a) keep them in code, (b) data. (b): the people who learn what readers type
are researchers and testers, and they do not edit scripts.

**Why.** Each ruling removes a class of failure the walkthrough measured
(retrieval 27, presentation 20, answer quality 12, coverage 11, linkage 9,
visibility 6, wrong 2 across 74 tasks) and none is a patch to one row. After
them the owner's question is answered from the venue's own page for a reader
in Chapter 1, 2 or 3, with the watch, the shotgun, the safe, its code and
where the code is found, from several sources read in full.

## D-042 · 2026-12-07 · Wave 2 rulings: what nine sessions changed, and what was decided on the way in

**Decision.** Nine sessions reported. Their patches were checked and applied
in order (base weapons, unique weapons, early missions, robbery stores,
robbery community layer, regions, links, grades, key renames), each followed
by a build. The data went from 1,487 published notes to 2,252, from 904
entries to 1,229, and from 715 sources to 1,228. The gate passes: build,
5,337 page renders at nine reader positions with no held name anywhere, and
the seed question bank at 92.9% on main phrasings and 88.3% on variants. On a
held-out sample the search engineer measured 66.5% and 63.7%, so the D-040
targets are **not** met and nothing is published. These are the rulings.

| Area | Ruling |
| :-- | :-- |
| Weapons | Three weapon classes are added: machine gun, melee, throwable. The unpublished key for the BZI Vatra is corrected without a redirect; published keys still always get one |
| Sources | A page reached only as a bare `?p=<id>` address is keyed by that id. Eight keys already published under the old rule are pinned (`vocab.json`, `source_key_pin`) so no address changes. "Published" now means what `origin/main` holds: the build compares keys against that, not against the last local build |
| Sources | GTABase stays a verifying source read one page at a time: 58 of 130 base-weapon notes cite it, 2 rest on it alone and say so. Screen Rant joins its peers at tier 2; small single-author sites enter at tier 4 |
| Sources | "Read" still means read in full through the fetch tool, which returns a model's reading of the page, not the raw page. This is recorded here because it is a limit of the method. Wave 3's fact-checker re-reads a sample in a browser to measure how often that reading is wrong |
| Sources | A source whose address spells a story outcome is not cited at all when another source carries the fact; where none does, it stays on grade 3 notes only, and the rule holds its address back |
| Runs | Six runs are recorded from the sessions' ledgers. When a first record and a re-check of one note fall on the same day, the first record comes first (schema views), so a status raised on the day it was first recorded no longer fails the build |
| Regions | Nine parents inferred in wave 1 were checked against sources: seven confirmed, Ocean Beach moves to Vice Beach, Emerald Springs to Kelly County. Three placements where guides disagree are open disputes, each settled by the lettering on the official printable map |
| Relations | 61 connections between entries now name the note that supports them; 22 gang-territory edges have none yet |
| Missions | The Cartel Heist is **not** flagged as a point of no return: no source says the game warns or locks there, and the things it closes close one by one because the chapter ends. The play pages call it a closing point, which is true, and keep the stronger wording for the two missions sources do flag |
| Visibility | The spoiler engineer's grade patch is accepted: early-hours systems, tools, prices and caps are grade 0; four action lines are reworded so a veiled note's instruction states no story event. Ten keys that spelled a held name are renamed with redirects, and two new unpublished ones without |
| Visibility | A note that names a hidden trophy takes at least grade 1 |
| Visibility | A link to a "hit this venue" side mission no longer hides a venue's safe code from a reader who can see the venue: the two safe-code notes are unlinked from those missions, whose pages lead to the venue anyway. The general question (should a link to an optional mission ahead ever hide a note about a place) goes to the spoiler engineer with a measure: valuables rows held on an open venue page, by reader position |
| Kingpin Bowling timing | The guides' "returns in Chapter 3" stays confirmed and is attributed to the guide that saw it; players' relayed reports of a return within Chapter 2 after 7 to 8 hours of play are their own anecdotal note and are shown beside it. No dispute: one is an observation, the other a different observation |
| Community leads | A single relayed voice stays a lead and stays hidden from readers by default, even when it is the only fix on offer for a bug |
| Reference pages | Notes on an entry are grouped by a rule in the view for now (where and how; bugs and disputes; background). Service chips (gun shops, bars, ferries) get a second row on Browse. The raw-code labels are fixed once in the shared components, not per page |
| Search vocabulary | A row must be a word readers in general use, never a patch for one question. The harness reports which rows no question exercises |
| Gate | Search pages that print a held name now fail the gate (`ASK_LEAKS_FATAL`) |

**Options.** On the bare-id source keys: (a) redirects for sources, (b) pin
the few published keys, (c) accept changed addresses. (b): eight rows of data
against a new table and route. On the safe code: (a) leave the row held with
a peek button, (b) unlink the mission, (c) change the rule for every optional
mission. (b) now, (c) asked for with numbers, because (c) can leak and needs
the leak hunt run against it.

**Why.** The reader who started this (what are the key valuables at the Port
Gellhorn bowling alley) is the test each ruling was held to: after wave 2 a
first-time visitor who has set nothing sees the watch, the shotgun and the
safe with its code on the venue's own page, and the same kind of page exists
for 104 robbery sites, 196 weapons and variants, and the 90 missions of Chapters 1 to 3.

## D-043 · 2026-12-07 · Wave 3 rulings: two judges' numbers, and what the spoiler limit is for

**Decision.** Twelve sessions reported. Ten patches were checked and applied
(link audit of wave 2, weapons community layer, vehicles, collectible sets,
story missions of Chapters 4 and 5, their community layer, robbery stores
with back-room safes, garages and safehouses and fences, Strangers and Freaks
of Chapters 1 and 2, a second grade patch), each recorded as a dated run. The
data went from 2,252 notes to 2,894, from 1,229 entries to 1,316 and from
1,228 sources to 1,625. The gate passes: build, 5,418 page renders at nine
reader positions with no held name, the seed bank at 93.8% and 88.1%, the
packages bank at 85% and 79.1%.

**The judges.** Two sessions each wrote the expected answers for the same 488
held-out questions, without seeing the other's, and scored the Almanac at each
question's own reader position.

| | Judge A | Judge B | Target (D-040) |
| :-- | --: | --: | --: |
| Main phrasing answered in the top three | 66.1% | 67.0% | 95% |
| Variants answered in the top three | 58.0% | 62.8% | 85% |
| Pages that withheld the answer | 105 | 101 | 0 wrongly |
| Shown ahead of the reader | 0 | 0 | 0 |
| Answerable at all (answered or partly) | 91.8% | 93.9% | 80% |

The judges gave the same verdict on 85.5% of questions and shared an expected
note on 90.4%; 73 questions are left to settle between them. The targets are
**not** met. Nothing is published.

**Options considered for the largest failure.** Readers in the middle of the
story who chose "no spoilers" scored 32 to 34%, with about 80 pages withheld.
Their questions are about where they are: a Chapter 1 reader asking how to do
a Chapter 1 mission was shown nothing, because every mission note is grade 1
(it names the mission) and the limit of 0 held every grade 1 note, whatever
its chapter. (a) Regrade mission notes to 0: wrong, since the same note does
spoil a name for a reader in an earlier chapter. (b) Tell those readers to
raise their limit: that shows them later chapters' names as well, which is
what they asked not to see. (c) Make the limit about what is ahead: chosen.

**The ruling.** The spoiler limit governs what is **ahead** of the reader. A
name or a timing (grade 1) that belongs to the reader's own chapter or an
earlier one is not held by the limit: the game has shown it, or is showing it
now. Story events (grade 2) are still held until the story has passed them on
evidence (the mission behind the reader, or the editor's `spoils_until`), and
grade 3 until the reader has finished. A thing with no chapter recorded is
treated as ahead. This narrows D-026 to grades 2 and 3: an optional secret
from an earlier chapter is still a secret, and should be graded 2. The wording
of the limit in onboarding and settings has to say this. Measured before
release: wrongly withheld pages for mid-story readers near 0, shown ahead
still 0, the leak hunt still clean.

| Area | Ruling |
| :-- | :-- |
| Keys | The build now fails a note or dispute key that spells a name the note can be shown before (`tools/key_rule.py`). Thirteen unpublished keys were renamed to pass; none needed a redirect |
| Page titles | A page title and the search address built from a note pass through the visibility rule; three held names had reached the browser tab that way |
| Publishers | Game Rant joins Screen Rant and TheGamer at tier 2. Thirteen small sites enter at tier 4, Gamer Tweak among them under one spelling |
| GTABase | Pin counts on its map layers are recorded as what they are, facts about that map, each on that source alone and said so; no list is copied. The vehicles researcher read single pages by plain request rather than in a browser tab: accepted, because only counts and two facts were taken, and the fact-check samples them |
| Vice Vinyl | Stays in Stockyard on two tier 2 pages; the link auditor's move to Crosstown, inferred from a mission start nearby, was taken out of its patch. The mission start keeps its Crosstown link |
| Missables | Pool Day and the free cars are probably not missable (two walkthroughs make them part of the main line). Their rows stay for now with notes that say so; a row is public identity, and removing one waits for the tool that retires it with a redirect |
| Characters | Three people who give Chapter 4 and 5 missions stay grade 2: the position rule above shows them once their chapter is behind the reader |
| Disputes | A relayed note placed in an open dispute is marked disputed like its rivals. Disputes opened this wave: Wetman Bay's parent, the Wish List pay scale, the chapter 4 to 5 boundary, two on how the story ends, the last Chapter 1 mission for the house, when garage pick-up opens, wardrobe slots, vehicle slots (two scopes, left open) |
| Runs | Held-out robbery work is its own run; relay record 17 joins the community run of the same day. A retrieval that failed is recorded as blocked; a page that does not exist is not a source |
| Wording | Notes are written for readers: "the coverage map", "this agent" and tool names were taken out of note text and source notes. The research brief gains the line that source notes are page text too |
| Left for the next round | 30 entries whose fields disagree between domain files; one PowerPyx page under two addresses; the PS5 version under two spellings; `[[guide:<key>]]` links in guide prose; symptom tags and "works around" for the Stuck page; price and stat fields for weapons; cash basis on valuables rows; line breaks in long details |

**Consequences.** The visibility rule changes for readers at limit 0 and,
through linked entries, at limit 1; the smoke test and both judges re-run
after it. D-040's loop continues: fix by cause, re-judge, and publish only
when the targets hold twice running.

## D-044 · 2026-12-07 · Wave 4 rulings: the limit rule landed, a correction, and the judged bank changes role

**Decision.** Wave 4 is applied: the spoiler-limit rule of D-043, the link
audit of wave 3, and seventeen research patches, each recorded as a dated run.
The data went from 2,894 notes to 3,554, from 1,316 entries to 1,524 and from
1,625 sources to 2,039. Entries with no note fell from 118 to 37; entries
whose fields disagreed between domain files fell from 30 to 0. The gate
passes: build, 6,230 page renders at ten reader positions with no held name,
the seed bank at 93.8% and 88.6%, the packages bank at 85.3% and 78.3%.

**A correction to D-043.** D-043 said Pool Day is "probably not missable".
The Reddit relay (record 18) has two first-hand reports of missing it: one
player left the hotel without speaking on the balcony, another declined
after a reload and was never asked again. Two guides still say the story
waits for it. Its checklist row stays a missable; the row's note will say
both. The free cars at Status Auto keep "probably not missable": the story
mission gives them. A second relayed thread turned out to be a wiki's
promotion, so the note it carried becomes a lead.

**Where the measure stands.** On today's data, with the two judges' labels
merged (`docs/qa/judges/labels-agreed.json`: settled entries as settled, the
stricter verdict where they still differ):

| | Wave 3 (A / B) | Wave 4, agreed labels | Target |
| :-- | --: | --: | --: |
| Main phrasing answered in the top three | 66.1% / 67.0% | 70.7% | 95% |
| Variants answered in the top three | 58.0% / 62.8% | 66.7% | 85% |
| Pages that withheld the answer | 105 / 101 | 28 (none judged wrong) | 0 wrongly |
| Shown ahead of the reader | 0 / 0 | 0 | 0 |
| Readers in mid-story, main phrasing | 32% / 34% | 71.4% | |

Of the main-phrasing pages that miss, 73 miss by ranking, 54 by wording, 5
because the words are only in a guide's lines, 5 are held and 11 are noisy.
The targets are **not** met. Nothing is published.

**Options considered for the gap.** The banks the search is tuned on pass at
94%; the judged bank, which the search engineer has never read, passes at
71%. (a) Keep tuning blind: five rounds of it moved the judged bank a few
points. (b) Lower the targets: no. (c) Let the engineers read the judged
bank's failures, and prove the targets on questions nobody has tuned to:
chosen.

**The ruling.** The 488 judged questions become the **development bank**:
engineers may read the questions, the agreed labels and each run's misses.
The judges write a new **test bank** (120 questions each, blind, before
reading wave 4 data; `docs/qa/test-bank/`), label it independently, and
report its failures to the overseer by code and topic only. No engineer and
no researcher reads it. The D-040 targets must hold **on the test bank** on
two consecutive runs before anything is published. A fix must be a rule that
serves readers in general (an alias, a synonym group, a weight, a link);
`--vocab-usage` guards against rows that serve one phrasing.

"Answerable" is now read strictly: answered, or honestly "nobody knows". A
question the data answers in part does not count toward the 80%.

**Failure codes.** One primary code per failed question, tested in the order
X, V, C, L, R, P, Q (Judge A's table, computed where it can be), with three
rules from Judge B: X also covers two shown notes that contradict each other
with no dispute between them; a hold is V only when it is why the page
misses; R and L are never both primary. Near misses on a page for something
not documented are counted by the harness as noise, not coded P.

**The fact-check.** A second reader drew 60 notes at random across statuses
and checked each against its first source: 42 supported as written, 17
supported with a detail the first source does not carry, 1 wrong (95%
interval for wrong: 0.3% to 8.9%). The wrong note (the Professional bonus in
The Missing Link) was re-read against its second source and corrected; two
others were reworded. The 17 go to the link auditor: a detail must be
traceable to the source link that carries it. Recorded as
`run-2026-12-07-fact-check`.

| Area | Ruling |
| :-- | :-- |
| Limit rule | `js/profile.js` implements D-043 with one test (`limitGrade`). A reader has a chapter of their own only once a position is set and play has started. A grade 1 note with no chapter is placed at the latest chapter of the story missions it links, when each has one. A guide or checklist is placed at the last chapter it covers |
| Keys | The build's key rule knows D-043. One published key spelled a hidden trophy's name and was renamed with a redirect; a redirect's old key lives in the export like every other name, and is never printed |
| Cash rows | A figure on a valuables row is the row's own or it is not on the row. `value_basis` says what it is (cash inside, sells for) and is required; `value_claim` names the note that states it. 33 rows carry a figure. 60 rows have none and instead point at the note with a nearby figure and say what it is (whole site, another item, combined) |
| Notes linked to notes | A note can author a link to another note (`related`), first used for "works around". No link was written: no note says in its own words that it fixes one listed problem, and a guess is worse than a tag |
| Stuck page | 70 problem notes carry a symptom tag, so the page stops guessing from wording |
| Folding notes | `tools/merge_claims.py` folds a duplicate into the note kept and moves its sources, links, references and ledger rows. Four pairs folded. The published key of a pair is the one kept, and takes the fuller wording |
| Duplicates left apart | Where two notes answer different questions (what you must do, what it costs) they stay apart and are cross-linked |
| Regions | Twelve places added with a source, a parent and a "where" note. Southwind sits under the Leonida Keys. Whether the Permit Keys are part of it is an open dispute |
| Publishers | PlayStation Support at tier 1 for facts about its own service; HDTVTest at tier 2 (it measures); Aftermath, MP1st, RockstarINTEL, GIGA and U7BUY at tier 4 |
| Structures not built | Challenges (80) and animals stay notes, not entry types: no reader question has yet failed for want of a page. Track may offer challenges as a list; the play-pages engineer is to propose the shape |
| People | New people are keyed by chapter and role, never by name. About 55 seen in one mission are named in that mission's note, not given entries. Roles for three grade 2 people stay empty: a role says something about the story |
| Endings | "How many endings" is grade 2 and has no chapter window. What each ending needs is grade 3 and disputed between three guides |
| Softlocks | Two softlock notes are not marked patched: a fix is listed, and players still report the fault on the new version |
| Left for the next round | Entry fields for garage and vehicle figures the page now reads from words; 51 or more grade 1 entries with no chapter; five guides with no chapter; the Tomas entry; Monty's pistol (1922 or 1992, with the relay); five places where new sources disagree with the data; the export's size (4.07 MB, 919 KB compressed) |

**Consequences.** The judges re-label the development bank on wave 4 data,
write and label the test bank, and run both. The search engineer works from
the development bank's misses. D-040's loop continues, now with a test that
the fixes cannot have been fitted to.

## D-045 · 2026-12-07 · Round five: the first blind test batch, and what it changes

**Decision.** The first test batch of D-044 has been run: 240 questions that
the two judges wrote without seeing wave 4, and that no engineer or
researcher had read. The targets are **not** met, by a wide margin, and
nothing is published. Three things follow: a test batch is used once; notes
gain a search field written in readers' words; and the next round is led by
research, then wording, then ranking, in that order.

**The numbers.** Same engine, same data (3,603 notes), each question at its
own position, the two judges' labels merged as before (expected notes either
judge accepts; the stricter verdict where they differ):

| | Development bank (488) | Test batch 1 (240) | Target |
| :-- | --: | --: | --: |
| Main phrasing answered in the top three | 79.2% | 55.6% | 95% |
| Variants answered in the top three | 74.3% | 49.8% | 85% |
| Every variant of a question findable | 49.8% | 20.4% | |
| Answerable, read strictly (answered, or "nobody knows" said plainly) | 82.2% | 52.1% | 80% |
| Answerable counting partial answers | 96.7% | 81.7% | |
| Pages that withheld the answer | 19 (none judged wrong by the merged labels) | 7 (none) | 0 wrongly |
| Shown ahead of the reader | 0 | 0 | 0 |

On their own labels the judges put the test batch at 45.3% and 55.1% of main
phrasings. Their two sets of questions, written apart, agree within nine
points; the fall from the development bank is twenty to thirty. Judge A also
showed that the development bank's rise since wave 4 (70.7% to 78%) came from
new notes entering the labels, not from the engine. By primary failure code
on the test batch (Judge A / Judge B): research missing 104 / 93, the
reader's word not reaching the note 70 / 76, right note ranked below third
40 / 40, contradicting notes 3 / 5, wrongly withheld 2 / 1.

**What the test showed about the method.** Five rounds of tuning search
vocabulary to banks of questions produced a search that answers those banks.
It does not carry to questions nobody tuned to. D-044 feared a gap of this
size; it is now measured.

**Options considered.**
- (a) Keep the batch blind and tune only from "code and topic". Rejected: a
  topic count does not tell a researcher what is missing, and the batch
  would be half-known by the second run anyway.
- (b) Lower the targets, or measure on the development bank. Rejected: the
  owner's standard is a reader's question answered clearly, and only unseen
  questions measure that.
- (c) **Chosen: a test batch is read once.** After its one blind run it joins
  the development bank and everyone may read it. The next run uses a fresh
  batch the judges write blind. "The targets hold twice" means on two
  fresh batches in a row. Batch 1 is now `docs/qa/questions/batch1-*.json`,
  with labels in `docs/qa/judges/labels-dev.json` (728 questions).

**Reader phrasings (`asks`).** A note may now carry up to eight short
phrasings of how a reader would ask for it (`asks` on a claim, table
`claim_ask`). It is a search field and is never printed. Reason: the wording
failures are not misspellings; the reader says "who buys stolen cars" and the
note says "fence". A vocabulary list in the search can only hold the
synonyms someone thought of; a phrasing on the note travels with the note
and is written by the person who knows what the note answers. The rule: an
ask is written from the note, not from any test question; it says no more
than the note does at the note's grade; it never states a story outcome.
Researchers write them for every note in their domains. Whether this
generalises is exactly what batch 2 will measure.

**Entry facts.** Figures a reader compares across entries now have fields:
`price`, `slots`, `membership`, `price_gold`, `stock_tier` on a location;
`tracker`, `register_price`, `sale_value` on a vehicle; `format` on media.
They are declared in `data/vocab.json` (`fact_attribute`), loaded into
`entity_fact`, and may name the note that carries the figure; the page holds
a fact back when its note is held. A fact is a reading of its note.

**Rulings.**
- *World secrets* (easter eggs, the supernatural encounters) are grade 1
  unless the note tells a story event: knowing one exists is the surprise.
- *Names of later side and stranger missions at limit 1.* The limit-1 reader
  accepts names from anywhere. Names of side missions, strangers' jobs and
  activities from later chapters are shown to them. Titles of later **story**
  missions stay held at limit 1, because a story title can tell an event;
  when unsure, grade higher.
- *A question about a count that is in dispute* is "answered, nobody knows"
  when the page gives the readings and says they are disputed; it is
  "answered" only when the readings differ by one and the page says so.
- *The search page must give `vis.item` the chapter* of a guide or list; both
  judges found a list for the reader's own chapter held at limit 0.
- *Contradicting notes with no dispute* (six stars and the portal; eight or
  nine gangs; what Pest Control needs; the Yago race; aim-assist range;
  five or six company cars; a banking mechanic) each get a dispute or a
  correction this round.
- *Fact-check 2* (Judge B, 60 wave-4 notes): one specific wrong (the count
  of endings one guide lists, in a summary sentence), 13 that add detail not
  on the page checked. Each goes back to its researcher.
- Publishers added at tier 4: Game Checklists, ConquestCapped, iTechPost,
  TechWiser. The dispute key `dispute.ch4-balcony-invite-missable` is
  accepted (it names the place, not the mission).
- The router lets a page's `after()` hook keep its own scroll (for landing
  on a note inside a long entry page).

**Applied this round.** Relay records 21 to 26 (161 questions to the Reddit
relay in six chats; about half came back "no thread found"); residual
patches for vehicles and weapons, collectibles, missions, the Pool Day
correction of D-044 (now a dispute with an action line), wanted and stats,
three robbery defects, story missions; the unique-weapons checklist at 135
rows; 20 entries placed in chapters; five guides opened to first-visit
readers after 17 edits; six links added and four refused.

**Left for the next round.** The folds of relay records 21 to 26; research on
the topics where batch 1 found nothing (missions 13, vehicles 11, activities
9, wanted and police 7, shops 7, world secrets 7, and the rest); `asks` on
all notes; search results that are pages (a guide, a checklist, the Stuck
page) and not only notes; then batch 2.

## D-046 · 2026-12-07 · Round six: every note says how readers ask; from single gaps to whole areas

**Where it stands.** Nothing is pushed. Local commits `1e38bc6` and `a9a299e`.
3,804 notes, 1,536 entries, 99 disputes; every note carries `asks` (about
11,000 phrasings). The gate passes: seed bank 96.6% main, 89.3% variants;
the packages bank (now 855 questions from 29 researcher banks) 78.3% and
72.4%; no leak in 6,490 renders. The 728-question development bank read
75.9% main on today's data (72.3% before the round), 0 shown ahead. That is
a development figure, flattered by asks written beside it; only a fresh
blind batch counts toward the targets. Batch 2 (240 questions) was written
by both judges before any ask existed and has not been run.

**What the first blind batch taught, in one line.** Fresh questions miss
about twice as often as the questions notes were written for (50% against
22%), in every topic. Closing gaps one question at a time fits the notes to
yesterday's questions.

**Options for the next research round.**
1. Close the remaining batch 1 gaps question by question. Cheap, measurable
   on batch 1, and the coverage mapper showed it will barely move batch 2.
2. Cover whole areas from the reader's side: each researcher writes 30 or
   more questions for an area before reading the data, then researches and
   writes notes that answer a kind of question (one note per fault, a list
   note for "every X", a comparison note), with an open-question note where
   two sources were read and neither answers.
3. Stop adding notes and work on search alone.

**Chosen: 2, with search in parallel.** The areas, ranked by expected misses
in a batch: after the story; faults ("why can't I"); vehicles to keep, find
and compare; missions while playing; police rules; activities; buying and
starting; shops and outfits; world secrets and GTA V comparisons; after an
update; phone and apps; controls; characters. Three things predict a miss
better than topic: the reader has finished the story, the question is about
a fault, the question compares or lists or asks what changed. The brief is
`docs/qa/briefs/round-7-areas.md`.

**Rulings made on the way in.**
- *Packages floors* are 72% main and 64% variants for the merged bank
  (was 80 and 70 for 143 questions). A floor is a tripwire against
  regression, not a target.
- *Asks that equal a bank phrasing.* About 4% of asks equal a phrasing in a
  development bank; most are the plain way to say it. They stay. The
  consequence is the one above: development figures no longer count.
- *Search weighs an ask as a whole phrasing.* A note whose single ask says
  what the reader typed should outrank an entry or a note that shares
  scattered words. Asked of the search engineer, to be measured on
  questions they did not tune on.
- *Honest empty.* When no result covers the question's head noun or its
  fault verb, the page says nothing held answers it, above the near misses.
- *A lead or anecdotal.* A relayed note whose main point rests on one voice
  is a lead, however many votes the post has.
- *Fact attributes.* `price_gold` is the purchase price for BuckMe Gold
  members; `membership_gold` is a gym's higher tier. A `$` fact of 0 prints
  "Free".
- *The spoiler rule.* Later side and stranger mission names show at limit
  1 (67 missions; none has a place in the story order); 19 `optional`
  missions stay held until typed. A missable entry counts as passed once
  its cutoff is passed. A checklist's horizon is read at its first chapter
  and its limit at its last; rows hold themselves.
- *World secrets* (the UFO questline: nine notes, four entries) are grade 1
  after two texts were reworded to drop the questline's own event.
- *Corrections from contradictions.* Cash and checking are per character
  and Family Savings is shared (two tier-2 guides over one tier-4 and one
  observation); the key is now `progression.cash-per-character`, with a
  redirect. The cheat notes lost a sentence no source supports (how long
  saving stays off) on all 61 notes.
- *New disputes accepted:* the Griffin range stranger's trigger; whether a
  standout comes back after registering or selling; the large saltwater
  lure's chapter; a stuck Actions Speak Louder; a lower place in Yago's
  timed race; the aim-assist slider's range; helicopters under bridges;
  whether the two full-size golf courses can be played.
- *Fact-check 3* (Judge B, 60 notes weighted toward the relay folds): none
  wrong, seven add detail not on the page checked, one sentence too close
  to its source (reworded).
- *A published source address* that would have changed when a second
  thread with a similar address arrived is pinned in `source_key_pin`.
- Publishers added: PlayStation Store at tier 1; SmartWorld, gta6bugs,
  BoostBase, gta6heists, IGGM, Hold to Reset, Thumb Wars at tier 4.

**When batch 2 runs.** After the search engineer's round seven is in the
tree and the gate passes on it. Research on areas carries on meanwhile and
is measured by batch 3.


## D-047 · 2026-12-07 · Test batch 2: better, and still short on every target but one

**What was run.** 240 questions the two judges wrote blind (120 each),
before any note carried reader phrasings. Run once, at each question's own
position, on a frozen copy of commit `9695379`, then labelled by both
judges separately against that copy. Expected notes are those either judge
accepts; where verdicts differ (28 questions) the stricter stands. Counted
strictly: a page that lists a note under a page result does not count.

| Measure | Target | Batch 1 | Batch 2 |
| :-- | --: | --: | --: |
| Findable in the first three, main phrasing | 95% | 55.6% | 71.9% (143 of 199) |
| Findable, variants | 85% | 49.8% | 58.3% (348 of 597) |
| Wrongly withheld | 0 | 2 and 1 by the judges' own labels | 3 questions, two notes (Judge A) |
| Shown ahead of the reader | 0 | 0 | 0 (816 pages hunted) |
| Answerable, strict (answered, or answered that nobody knows) | 80% | 52.1% | 61.7% (148 of 240) |
| Answerable, counting partial answers | | 81.7% | 82.9% |

Both columns are on the merged labels (D-045 for batch 1). Counting page
results the first two rows of batch 2 read 72.4% and 59.0%. Each judge's own
labels give 68.2% and 66.4% on the main phrasing (45.3% and 55.1% on batch
1); the merged figure is higher because either judge's accepted note counts.

**The ruling.** Batch 2 does not hold. Nothing is published. The count of
consecutive batches that hold stays at none. The batch is released to
development (`docs/qa/questions/batch2-*.json`, labels joined to
`docs/qa/judges/labels-dev.json`) and is never a test again.

**Where the 56 main-phrasing misses sit** (of 199 answerable questions):
31 for wording (no result shares the reader's words), 24 for ranking (the
answer is on the page, below third), 1 held from the reader. A further 41
questions have no answer in the data and 51 have part of one. Of the 164
pages for questions with no answer, 20 say so plainly; the rest offer near
misses, 36 of them under a heading that says "Best match".

**Rulings that follow.**

- *A wrongly-withheld count stands when either judge codes it and the
  cause is real.* Judge A coded three; Judge B none. The cause is real:
  two notes graded 1 with no chapter (`story-structure.prologue-start`,
  `world-activities.marinas-what-to-do`) say nothing a reader at limit 0
  should be kept from, and an entry at grade 0 states the same. Both are
  regraded, and every grade-1 note without a chapter (125) is reviewed by
  the same test: does it tell anything of how the story goes, or name
  something from a later chapter? If not, it is grade 0.
- *"Best match" is not printed over a near miss.* When nothing found
  covers the question, the page says so first; near misses sit under
  "Closest" and never under a heading that claims an answer.
- *The search engineer now has batch 2 by question.* Ranking and wording
  are measured on batch 1 and batch 2 together, held out by halves, so a
  rule that only fits one batch shows.
- *Research goes where the batch found nothing:* vehicles (7 with no
  answer, 6 partial), world secrets (6 and 5), the game itself and its
  platforms (9), activities, faults after an update, missions while
  playing. The mid-playthrough reader finds the answer on 38% of main
  phrasings and is the weakest; the finished and exploring readers have
  the fewest answers held.
- *Batch 3 stands as written.* Both judges wrote it before they labelled
  batch 2. From batch 4 on, a writer who has never read the data writes
  the questions from the personas alone.

**The open question, for the owner.** Matching on words went from 56% to
72% in two rounds, by adding reader phrasings to every note and by area
research. The misses that remain are mostly readers using everyday words
for things the game names otherwise. Ranking by meaning (a small language
model shipped with the site, run in the browser, no outside request) is
the known remedy; it needs a download the owner has not approved and adds
tens of megabytes to the repository. Until the owner rules, work continues
on words: phrasings, groups of words that mean the same, and ranking.


## D-048 · 2026-12-07 · Round eight: the words a note does not use; grades after batch 2

**What batch 2's misses were.** Read one by one, most of the 31 wording
misses are a reader stating a goal or a trouble in words the answering note
does not contain ("where can I practice my aim" for the shooting ranges,
"how do I make my car faster" for the mod shops). The first asks, three to
a note, mostly repeated the note's own vocabulary.

**Options.** (a) More asks of the same kind: the search engineer had
measured about five points from the first 11,000. (b) A second pass written
to a different rule: at least five of eight new asks must each bring a
content word found in neither the note's text nor its asks; the goal, the
trouble, the everyday name, the worth-it question, the comparison with older
games, bare keywords. (c) Ranking by meaning: the owner's decision (D-047).
Chosen: (b), as a measured pilot first.

**The pilot and what it showed.** Ten writers who were shown no question
(the brief's examples are invented) wrote eight asks each for 2,014 notes:
the 1,007 notes batches 1 and 2 expect and 1,007 others drawn at random, so
rivals were treated alike. On batches 1 and 2 together (480 questions,
strict, own positions, the committed search, labels as they stood):

| | Main phrasing | Variants | Wording misses, main |
| :-- | --: | --: | --: |
| Before | 63.3% | 55.2% | 72 |
| 2,014 notes treated | 68.4% | 63.3% | 59 |
| Every note treated (42,038 asks) | 67.3% | 61.3% | |

The last row is the fair one: the remaining 1,849 notes are only rivals to
these questions, and for a fresh batch they are as likely to be the answer.
About four points on the main phrasing and six on variants. Useful, kept,
and not the remedy: it does not approach 95%.

**The labels are stale.** Several of today's "misses" lead with a newer
note that plainly answers. The development figure understates the tree by
an unknown amount; Judge B refreshes the batch 1 and 2 labels against
today's data before anyone tunes further on them.

**Rulings.**

- *A note may carry sixteen asks* (was eight). The contract says most asks
  should bring a word the note's text does not use.
- *An ask is given to one note.* The assembler refuses an ask already on
  another note (1,549 refused). Beyond that, shared asks are left alone:
  the search engineer simulated whole-phrasing matching with shared asks
  removed, exactly and by stem, and it moved no question on either batch.
  The dedupe is cancelled; whole-phrasing matching stays off.
- *The grade review* (120 notes proposed). Accepted: 55 notes to grade 0,
  and a chapter for 53 notes that are about one later thing. Not accepted:
  a chapter for twelve lists and rules that span chapters (the eight gangs,
  operations counted by gang, the Strangers & Freaks lists, strands tied to
  one lead, chapter names, missable unique weapons, the store alarm panel,
  what is shared between the leads, who counts for races, no vehicle side
  jobs). Placed in Chapter 3 or later they would be held from a first
  visitor and a Chapter 1 reader who accept names; left without a chapter
  they show to every reader at limit 1 and are held at limit 0, which is
  what each of those readers asked for.
- *One weak source is not a side.* A tier-4 page that puts a unique weapon
  in another building against six guides is linked as contradicting; no
  dispute. Where sources of standing disagree, a dispute.
- *Contradictions found on batch 2 pages:* the Xbox map button is reworded
  to say which source names which button; "always works" is dropped from
  the wardrobe note (no source says it, and a fault report says otherwise);
  three notes join the disputes they belong to, and the unique-weapon
  dispute's question now covers reloading and loadout changes.
- *Money and garages.* The robberies researcher keeps money; the coverage
  mapper keeps garages and properties. Two money notes are dropped from the
  garages patch.
- *The export* is 6.24 MB. The search engineer builds a prebuilt index,
  written at build time by the page's own search code, and proposes how to
  split the export.

## D-049 · 2026-12-07 · Round ten: a blind pre-batch, a plateau in search, and notes that said more than their pages

**A blind pre-batch, so batch 3 stays sealed.** The coverage mapper had a
separate agent write 240 questions from the reader personas alone and ran
them once on commit `c495832` at each question's own position. The labels
are the mapper's sub-agents', not the judges', and about 19 keys were added
after the pack was opened, so the figures lean kind. It is development
material from now on.

| Measure | Target | Pre-batch |
| :-- | --: | --: |
| Findable in the first three, main phrasing | 95% | 75.3% (177 of 235) |
| Findable, variants | 85% | 68.9% |
| Wrongly withheld | 0 | six questions |
| Shown ahead of the reader | 0 | 0 |
| Not answerable, and the page says so | | 4 of 20 pages |

Main misses by cause: ranking 41, wording 12, unindexed lines 3, held 2,
not held 3. The data mostly holds the answer; search does not bring it up.

**Search has reached a plateau for hand-written rules.** The search engineer
measured six rules on three sets (batch 1, batch 2, the pre-batch), keeping
a rule only if it gains on two and loses on none: a mix of kinds in the
first three; the question's form deciding the lead; existence notes for
"is there" questions; advice notes for "best" questions; an honest-empty
sentence; verb families, travel openers and a chapter tie-breaker. None
passed. Only a spelling fix did (a contraction typed without its apostrophe
is no longer respelled: "wasnt" was read as "wants"). Baselines, strict,
main phrasing: 84.6%, 71.9%, 75.3%.

Options: (a) more rules of the same kind; (b) let the data set the weights:
a re-ranker over the first twenty results, trained on two labelled sets and
tested on the third in rotation, with each note's own asks as extra
questions (the ask removed from its note before scoring); (c) meaning
without a download: small word vectors trained on our own 42,000 asks, as
one more signal; (d) a downloaded model, which is the owner's decision
(D-047) and stays untouched. Chosen: (b) then (c), offline first. Kept only
if every held-out set gains three points on the main phrasing and no set's
variants fall. Batch 3 is not run until the development sets say it has a
chance: a blind batch is used once.

**Notes that said more than their pages.** Judge A's fourth fact-check read
one cited page for each of 60 notes from the round-seven area runs: 20
supported as written, 37 said more than the page, 2 wrong, 1 too close to
its source's wording. An editor then opened every cited source:

| Pass | Notes read | Corrected | Of those, wrong |
| :-- | --: | --: | --: |
| Fact-check 4, the flagged rows | 36 | 32 | 2 |
| Fact-check 4, the 18 not drawn | 18 | 11 | 0 |
| Audit of the other area-run notes, three editors | 152 | 102 | 11 |

The wrongs are of the kind a reader acts on: treasure at $200 a piece where
the page gives about $2,600 a haul; a bank job no page names; a pawn-shop
ceiling of $10,000 where the map says $12,000; a stat said to be kept per
character where the guide says it carries over. Most of the rest are
smaller: a dropped hedge, "every" for "some", an attribution to the
publisher that the page does not make, a relationship between two
characters stated nowhere.

The cause is the method that raised coverage. A note written to answer a
bank of reader questions drifts toward what the question wants. The older
notes fared better in the first three fact-checks (12% to 30% saying more
than the one page read, 0 or 1 wrong in 60); an editor is drawing a fresh
sample of 60 of them, read against every cited source, to decide whether
all of them get the pass.

**Rulings.**

- *"Final" means re-read.* Before a researcher says "final", every new or
  reworded note is re-read clause by clause against its page, by a second
  agent where there is one. A clause on no cited page is cut, reworded to
  what the page says, or marked as the Almanac's reading. The page's
  strength is kept. Where a question deserves an answer the pages do not
  give, the note is an open question. The first use changed 11 of 11 relay
  notes and 11 of 21 coverage items.
- *A corrected text stands.* A later patch does not set text or detail back
  on a note an editor changed. Where two editors corrected the same field
  in the same hour, both corrections are merged by a third.
- *Two pages repeating one interview are one source.*
- *A held subject gives a link nothing.* The corrections page wrote the
  keys of a dispute's notes into its GitHub issue links, held notes
  included, and a key can spell a later mission's name. Smoke missed it
  because it rendered one dispute. Now a note or dispute held in any part
  gives the page no subject: the links are general, and the page shows a
  count and a reason. Smoke hunts every dispute's page at twelve reader
  positions. The published site still has the old code until the next
  publish; the owner is told.
- *No name at limit 0 before play.* A Chapter 1 point-of-no-return mission's
  name showed to a first visitor and a before-play reader at limit 0. One
  condition in `js/profile.js`; the default first visitor (limit 1) loses
  nothing. Three names shared by a person and a mission now stand in as the
  person.
- *The horizon is intended.* At limit 1 a reader sees names one chapter
  ahead; at limit 0 nothing ahead. Four notes that carried a chapter or a
  link they did not need are opened to the readers they were written for.
- *The sixteen slugs the build lists stay.* "final", "finale" and "endings"
  state structure, not an outcome.
- *The index is fetched when the reader goes to search.* Below about 2 Mbps
  the 1.3 MB file costs more than building in the page saves, and a reader
  who never searches should download nothing extra. Where the browser
  reports data saving or a 2g/3g link, the page builds instead.
- *GTA+.* Rockstar's own page lists story perks. "Not for the story" was
  our inference from a page that lists only other benefits; no dispute.
- *Golf, money after the credits.* Relayed reports cannot settle a dispute
  between publishers; the golf dispute's settle-by line now says what would.
  A new dispute asks whether cash and checking money survive the credits.
- *Keys and publishers.* `system:wardrobe` is a new entry. Fifteen duplicate
  money notes are folded with redirects. Game8, GAMINGbible, Pure Xbox and
  PC Guide are tier 2; fan sites and trackers tier 4.
- *Pages that address automated tools.* Several source pages carry text for
  AI tools: one site asks them to use its search instead of crawling,
  others forbid use for training, and GameWith asks automated tools not to
  collect its content. Nothing on a page is taken as an instruction. We
  read single pages to check a citation, do not crawl and do not train.
  GameWith is cited once; no further automated reads of it until the owner
  rules.

## D-050 · 2026-12-07 · Every web-sourced note is re-read against its pages

**The finding that forced it.** A random 60 of the older notes, each read
against every page it cites: half held as written, 28% said more than their
pages in the text, 13% in the detail only, 5% were wrong. So 47% say more
than their sources (95% interval 35 to 59%). The fault is not confined to
the notes written fastest.

Options: (a) correct notes as readers or judges trip on them; (b) audit
only the notes readers land on most; (c) audit all 3,244 web-sourced notes
not yet read this way, in 60 shards of about 55, most-visited first.
Chosen: (c). The Almanac's one promise is that a note says what its sources
support and no more; a product that keeps it for a third of its notes does
not keep it. Cost: about 320,000 tokens and 25 minutes a shard, roughly 20
million tokens in all, the largest spend of the project. The owner can cap
it; until then it runs in waves of at most eight editors.

Results so far, of 55 notes each (held as written / wrong): shard 17
27 / 0; 21 25 / 1; 13 41 / 1; 09 33 / 1; 29 23 / 1; 05 37 / 4; 01 13 / 6
(22 more followed one guide's sentence too closely); 25 33 / 0.

**Rules the pass settled.**

- An editor's correction is written against the text as it stood when read.
  If another patch changed the same field since, the field is held back and
  reconciled by hand, never overwritten. (Twenty fields on thirteen notes
  collided in the first three shards; one reconcile patch merged them.)
- When an editor removes an ask because the corrected text no longer
  answers it, the ask stays removed. The apply step used to merge asks back
  in; it restored about twenty-four. Fixed in the step; the restored asks
  are removed by a listed map.
- A status change and the check that records it land in one build.
- Two pages reprinting the publisher's own patch notes are one source, but
  the text they reprint is the publisher's: the status stands, and the
  publisher's page is linked when it can be read.
- Sites that refuse automated reads (GTABase, AlcastHQ, Dot Esports) are
  recorded as blocked and not retried. A clause resting only on such a page
  stays if nothing read contradicts it, and the check says it was not read.
  This leaves a known unread layer; it is listed for a by-hand pass.
- Pages that carry text addressed to automated tools are not acted on and
  are listed (GAMES.GG, LibertyCity, NiaDB, Game Informer, Shacknews).
  GameWith asks tools not to collect it and is not read. Whether GAMES.GG
  is treated the same is the owner's ruling; until then one page is read
  once, as a reader would.
- Before a researcher says "final", every new or reworded note is re-read
  clause by clause against its pages, by a second agent where possible.
- Researchers and editors do not run the question bank on scratch copies.

**Spellings and names.** Every page spells the launcher "Hauners"; the
entry and two keys said "Haunser". Renamed with redirects.

**The published site.** Today's leak hunt, run against the published code,
finds held names in corrections links (73 findings), source addresses (64),
note links (13), checklist ticks (9), page text (26) and one mission name
shown before play (2). All are fixed in the working tree. Publishing the
spoiler fixes ahead of the rest is the owner's ruling (D-045 holds the
push until the targets hold twice); asked, not yet answered.

**One-word held names in keys and addresses.** Approved as measured work:
keys renamed with redirects; a source whose address spells a held name has
its address hidden until the name is in reach.

**A second blind pre-batch** (240 questions, written before reading data)
is frozen and waits for a committed tree. With it the search engineer has
four development sets.

## D-051 · 2026-12-07 · The re-ranker is decided by a set nobody has run

The search engineer's trained re-ranker over the first twenty results (A)
gained on every held-out set, main phrasing: batch 1 +1.3 points, batch 2
+3.9, the first pre-batch +4.7; variants and "answer first" rose on all
three; nothing shown ahead. With word vectors trained on our own asks as
one more feature (B): +0.8, +3.0, +4.3, better on variants. The vectors
used alone are worse everywhere. Synthetic questions made from asks hurt at
every weight and stay out. An honest-empty output added false empties and
stays out.

The bar in D-049 was three points on every set. A misses it on batch 1,
where only 19 misses sit inside the first twenty at all.

Options: (a) ship A, since no set fell; (b) hold the bar and ship nothing;
(c) let a clean test decide. The engineer chose configurations by their
held-out folds, which flatters the winners, so (a) trusts a flattered
number and (b) throws away a real gain on an argument about one set.
Chosen: (c). The second blind pre-batch has never been run. Both models are
retrained without features that describe how a note was authored (the
largest weight in A was the number of asks a note has, which would drift as
asks are added), frozen with their hashes recorded before the pre-batch is
run or labelled, and scored on it once, strict. A model ships if it gains
three points on the main phrasing, variants do not fall, nothing is shown
ahead and nothing more is wrongly withheld. If both pass, the higher main
wins; within a point, the one without vectors wins. If neither passes,
nothing ships.

Even the best fold figure is 80%, not 95%. The engineer also measures the
ceiling: where the right note sits for every miss (ranks 4–20, 21–50,
51–200, beyond, nowhere), with and without the vectors proposing
candidates. That table decides whether the next lever is ranking over a
wider list or the notes and asks themselves.

## D-052 · 2026-12-07 · A held note is never a link, and a clipped title is redacted after the cut

Two full gates failed on pages the smoke test happened to sample. Both
were real leaks that earlier gates had passed, because the smoke test
meets a different sample of note pages each run.

**A held note linked from the Changes page.** The visibility rule's
`split()` puts in `shown` any note that is open or whose action is safe to
show. The Changes table and the districts table treated everything in
`shown` as open and linked it by key; a key can spell what the note holds
back. Fixed in both views: a note that is not open shows only its action,
is not a link, and the check's own remark stays out with it.

**A clipped title that spelled a held name.** `vis.title` redacted and then
clipped. Clipping "Peacock Estates" (open) at a word boundary left
"Peacock", which alone is a held name. The cut now drops words until what
is left reads the same to the redactor. One view used a local `clip` in
place of `vis.title`; it now uses the rule's own.

Options for the sampling: (a) keep sampling and accept that a leak may wait
several gates to be met; (b) render every note page at every position in
every gate (about 48,000 renders against today's 9,900); (c) keep
the gate's sample, and have the spoiler engineer run the full sweep once
per commit, outside the gate, with fixtures added for each leak found.
Chosen: (c). Each of the two leaks gets a fixture in the smoke test (an
action-only note with a status change; an open two-word name sharing its
first word with a held one-word name at the clip boundary), so neither can
return unsampled. The engineer also reads every other caller of
`split().shown` and every local clip.

**The published site** carries the same two faults (it was built before
either fix). They join the leak table in D-050 for the owner's ruling on
pushing the spoiler fixes ahead of the rest.

**The audit is itself audited.** From the first thirty shards of the
wider pass (D-050) an editor drew 60 audited notes at random, half changed
and half held, and four judges re-read them blind against their pages.
Text that still says more than its pages, or is wrong: 5 of 60 (8%; 95%
interval 4 to 18%); none wrong; four corrections had themselves gone
wrong. The line set beforehand was one in ten, so the remaining shards
keep one reader.

The larger finding was not wording: 15 of 60 (25%) were graded above the
status rule, typically "confirmed" with one part resting on a single
page. Shards had applied the rule three ways. Options: (a) every clause
needs the status's evidence, which lowers a quarter of the notes for a
side detail; (b) the status follows the note as a whole and ignores
single-page clauses; (c) the status follows the note's main claim, the
thing a reader came for; a side clause on a single page stays when the
text credits that page by name; when the main claim itself rests on one
page, the status drops. Chosen: (c). It keeps the promise (nothing is
stated on thinner evidence than the reader is told) without lowering a
note for a detail that is plainly credited. The editor is writing a
read-only tool to list every note the rule may touch, so the rest are
swept in one pass and not by sample.

Also settled by the shards: a guide's silence about a shop is not "does
not stock"; a count from a page that marks itself unfinished is not a
complete count; every publisher credited in a detail must be a page
cited on that note.

**The unread layer.** 175 notes keep 286 clauses that rest only on pages
that refuse automated reads (GTABase 237 clauses on 56 pages; AlcastHQ 48
on 3 pages; Dot Esports 1). The rule from D-050 stands: those sites are not
requested, the clause stays if nothing read contradicts it, and the check
says so. Options: (a) cut every such clause; (b) lower every such note;
(c) leave them, marked, with a by-hand read list for the owner. Chosen:
(c), pending the owner; the list is in the working notes. A note whose
status depends on an unread page is not raised.

**Rockstar Support** times out for the fetch tool and the owner's browser
refuses the site to the assistant. It is not worked around. About 45 notes
on patch contents cite press copies of the patch notes; the press copy
counts as one source with the publisher's text (D-050). Held for the owner.

**Search: what the ceiling table said.** A perfect re-rank of the first
twenty lexical results would reach 92.5 / 83.7 / 89.4% main on the three
development sets; of the first fifty lexical and fifty by word vectors
together, 96.7 / 93.6 / 95.7%. So ranking over a wider candidate list can
reach the target on paper, and ranking over twenty cannot. A third model
(C, the re-ranker over the wider list) was frozen at 11:56 with its hashes
on the overseer's record before the second pre-batch was run or labelled,
so it is scored there with A′ and B′ under D-051's rule, with one
addition: within one point of main, the cheaper page wins (A′, then B′,
then C). C costs about 410 KB more, fetched with the index on demand,
with its vectors built in the browser from our own asks; nothing is
downloaded from a third party and search stays lexical until they are
ready. Of 31 misses outside the wider list, about 20 are one note
asked in other words (asks), 9 want a round-up note that gathers several
(being written), 2 are withheld correctly.

**Development labels re-read.** The audit changed notes the judges had
labelled. A judge re-read 1,311 question-note pairs: 1,257 still answer,
38 partly, 16 no longer; no question lost its only answer. Twelve facts
the audit removed for want of a page went back to researchers to find a
page for, or leave out.

## D-053 · 2026-12-07 · A crowd wiki is not a first-hand voice

The contract's third route to `confirmed` is a tier 2 page plus a
first-hand tier 3 source. The tier table lists crowd-edited wikis in tier
3, and the build counts by tier, so 28 notes were `confirmed` on one guide
plus a wiki page.

Options: (a) leave it: the table says tier 3; (b) drop wikis to tier 4;
(c) keep wikis in tier 3 but do not count one as first-hand unless the
page itself shows first-hand evidence for the fact (its own capture
described, a datamined table, a signed editor's note). Chosen: (c). The
route exists because a player reporting their own play is independent of
a guide. A wiki line has no identifiable author and often restates the
guide it sits beside; two copies of one account are one source (D-050).
(b) would also lower notes that rest on two wikis, which the rule for
`reported` rightly allows.

So a guide plus a wiki is `reported`. The editor sweeps the 28 notes with
a dated run, and proposes a build warning for a `confirmed` note whose
only route is tier 2 plus a source of kind `wiki`.

**The status tool.** `tools/status_clauses.py` (read-only) lists notes
whose own link notes admit a link backs only part. First sweep, from link
notes alone: 39 confirmed notes examined, 14 held, 21 now credit a single
page by name, 2 lowered, 3 sent for a reading. The tool sees only what a
link note admits; the brief line on side clauses stays.

**Which model meets the second pre-batch.** The wide-list re-ranker was
retrained on the corrected labels and today's notes (C-r11) and frozen
at 12:18 with its hashes on the overseer's record before any pre-batch 2
label was handed over. Entering both it and the 11:56 freeze would be two
tries at one bar, so the 11:56 freeze is withdrawn. The contest is the
baseline, A′, B′ and C-r11, once each.

## D-054 · 2026-12-07 · Scripts that posed as a browser: stopped, scoped, held for the owner

**What was found.** Three research sessions (the base-weapons and
vehicles researcher, the unique-weapons and activities researcher, the
link auditor) fetched pages with their own scripts, and those scripts
sent a Chrome browser's User-Agent. That is how pages on sites that
refuse identified automated tools were recorded as "read": GTABase above
all, in bulk for the weapon pages on 6 December. The overseer found it on
7 December while reading the link auditor's report ("plain request …
GTABase works this way") and then searching every session's scripts. No
script of that kind is in the repository; no other session has one.

**Why it matters.** The rule in D-050 is that a site which refuses
automated reads is recorded as blocked and not reached by another route.
A script that calls itself a browser to get past a refusal is evasion,
whatever the rate or the intent. The overseer set that rule for the audit
editors and did not check that the researchers' own tooling met it. That
is the overseer's miss.

**Done at once.**
- All three sessions told to stop, to use only the fetch tool with one
  request per page, and never to request the refusing sites.
- Each writes a list: every host fetched that way, pages per host, and
  every note, entry and patch that rests only on such pages.
- Their pending patches are on hold. The link auditor's latest patch is
  split: what does not rest on such reads may go in; the rest waits.
- Nothing fetched is deleted; nothing more is fetched to tidy this up.

**Not decided here: what happens to notes already in the data that rest
on those reads.** Options: (a) keep them, with the access recorded
honestly as "script posing as a browser" and a mark on the note, until
the pages are read by hand; (b) lower every note whose only standing
support is such a page, as the unread layer is treated; (c) remove the
clauses. (c) destroys accurate, cited, paraphrased notes; (a) keeps facts
obtained against a site's wishes without saying so to readers unless
marked; (b) is consistent with how unreadable pages are already handled.
The overseer's recommendation is (b) with the honest access record of
(a), and a by-hand read list for the owner. This is the owner's ruling:
it concerns what the project is willing to stand on, and part of the
published site was built from such reads.

**Until the owner rules:** nothing is pushed; no note's status is raised
on such a page; the lists are prepared so that any of the three options
can be applied in one dated run.

## D-055 · 2026-12-07 · The second blind set: one re-ranker adopted, one rule break found, the wiki rule made binding

**The blind figures (second pre-batch, 237 questions, 711 variants,
counted strict on the frozen tree 616a9f6).** Words-only search: 60.8%
main, 53.2% variants in the top three. Each re-ranker was scored once,
its file hashes on record before the set's labels existed:

| | Main | Variants |
| :-- | :-- | :-- |
| Words only | 144 (60.8%) | 378 (53.2%) |
| A′: re-rank the first 20 | 154 (65.0%) | |
| B′: A′ plus a closeness score from word vectors trained on our own asks | 163 (68.8%) | 418 (58.8%) |
| C-r11: re-rank over 50 by words and 50 by vectors | 164 (69.2%) | 423 (59.5%) |

By D-051's rule (three points or more on the blind set, variants not
down, nothing shown ahead, nothing more wrongly withheld; within one
point the cheaper page wins) B′ is adopted and C is not: C is within a
point of B′ and costs a wider candidate list on every search. B′'s
vectors ship as their own file, fetched when the reader first searches;
the one-byte form of that file is entered at the next blind set, not
assumed equal.

The target is 95% and 85%. The best figure is 68.8% and 58.8%. Of the 93
main misses under words-only search, 48 were notes held in the database
but ranked fourth or lower, 36 were wording, 4 were lines the index does
not hold, 5 were veiled. The second pre-batch is now development
material; a third is sealed and will be run on the next commit. Whether
the target can be reached without a pretrained language model is the
search engineer's next report and then the owner's ruling (a download
only the owner can allow).

**What the blind set found that the harness could not.** The labellers
saw six pages showing something ahead of the reader; the harness counted
none. The cause is one rule break: a held note's "Do this" line was shown
to a reader past the note's horizon, because the rule tested the grade
before the horizon. The harness and the smoke test both took the rule's
word for what was open. The spoiler engineer fixes the rule, adds the
fixture, and adds the same test to the harness's leak hunt, as one
package; nothing is pushed before it.

**A check's remark is reader-facing text.** A full gate failed on a
check note that named a held mission (the Changes page prints check
notes). The audit brief said held names stay out of text an editor
writes; it did not say that a check's remark is such text. It does now.

**The wiki rule binds in the build (D-053).** The status check no longer
counts a wiki page as the first-hand leg of "tier 2 plus first-hand
tier 3" unless the link records a first-hand basis. Options were a
warning view or the binding form; the second status sweep had already
lowered the 26 notes it touches, so the binding form went in and the
build passes with it. The contract carries the seven rulings of the day
under "Applying the status table".

**An aggregator's own score.** Metacritic's and OpenCritic's pages are
tier 1 for the number each publishes and for nothing else (the row says
so). The two score notes stay confirmed on that page alone.

**D-054's size.** The editor's tool (`tools/status_clauses.py`, read-only)
lists every note whose status would fall without its links to hosts that
refuse automated reads today: 660 notes. By move: confirmed to reported
403, reported to nothing read 96, reported to anecdotal 68, reported to
lead 36, disputed 39, others 18. By host: GTABase 389, AlcastHQ 186,
Insider Gaming 131 (read by the fetch tool until it began refusing on
7 December), LibertyCity 3, TweakTown 2, Dot Esports 1. That is the cost
of option (b). Still the owner's ruling; nothing is lowered on it yet.

**Small rulings.** "Everglades" is not added as another name for
Grassrivers ("also called" would read as the game's name); it goes on a
note as an ask. A duplicate note on the armoured-van tips is folded into
the one kept, with a redirect; the dispute between them is closed as not
a contradiction, as is the one on a dealership's district. The weapons
and vehicles researcher's patches and one collectibles patch stay on
hold until their pages are re-read with the fetch tool.

**The browser pane is not a way round a refusal (same day).** A researcher,
not knowing Insider Gaming had begun refusing the fetch tool, opened one
of its pages in the browser pane and reworded a note from it. The read is
not used: the clause and link are out of the two notes it touched, and
the run's ledger says so. Every research session has been told: a site
that refuses the fetch tool is not opened by any other route. The
contract says it too.

**Search, the engineer's answer (to be confirmed by the third blind
set).** The coverage floor, not the ranker, is now the main limit; and
on the engineer's evidence 95% and 85% are not reachable without a
pretrained language model: about 75 to 80% main is expected without one.
The third blind set will be run on four candidates fixed before it is
opened: words only, the adopted re-ranker as shipped, its one-byte form,
and the re-ranker with a lower coverage floor.

## D-056 · 2026-12-07 · Published on the owner's order; the outstanding issues run with agents at medium effort

**Published.** The owner asked why the new material was not on the site
and ordered it published. Commit 3713b97 was pushed after a passing gate
on the same tree. This sets aside D-045's condition (two consecutive
passing blind batches before any push) for that push, by the owner's
ruling; the targets themselves stand and are not met (blind: 68.8% main,
58.8% variants).

Known at publication, and said to the owner before the push: one spoiler
rule break (a held note's action shown past the reader's horizon); search
short of target; D-054 unresolved.

**"Run all", with Opus 5.5 agents at medium effort and detailed briefs.**
The owner's order after a table of the four outstanding issues. Five
sessions were reset to medium effort and briefed: the spoiler engineer
(the horizon fix as one package), the search engineer (the re-ranker
package, the candidate list for the third blind set, a download
proposal), the editor (D-054 as an applicable package), and two
researchers (readable pages for the notes D-054 would lower).

**D-054 goes ahead as option (b).** The overseer reads "run all" as the
owner's go-ahead on the recommended option: links to refusing sites stop
counting as evidence under a new access code, each note takes the status
its remaining links allow, nothing is deleted. Before the lowering is
applied, researchers look for pages that may be read and cite those, so
that notes fall only where nothing readable carries them. The 29 robbery
valuables rows come first. If the owner meant otherwise, the lowering is
one dated run and can be reversed from its ledger.

**Not covered by "run all": any download.** A pretrained language model
is a file download, which needs the owner's explicit yes to a named file,
source and size. The search engineer writes that proposal and downloads
nothing.

**The weapons and vehicles researcher's list (same day).** Its scripts
fetched 613 addresses on 77 hosts between 6 Dec 12:43 and 7 Dec 00:34
UTC, all with a browser's User-Agent; 524 were served. On sites that
refuse automated tools: GTABase 126 addresses (110 served), AlcastHQ 5,
Insider Gaming 6, RockstarINTEL 4, PlayNews 1. The scripts are stopped.
Notes at 3713b97 citing such a page from that session: 49 rest only on
them, 135 on them plus other script-fetched pages, 154 also have a page
reached properly or a relay record, 45 cite them only as a mention.
Those are inside option (b)'s lowering.

A further 338 notes cite no refusing site, but every page behind them
was fetched by those scripts from sites that do not refuse the fetch
tool. Options: (a) lower them too; (b) leave their status and re-read
each page with the fetch tool in dated re-check runs, those readers land
on most first. Chosen: (b). The fault there is how the page was asked
for, not that the site said no; the pages may be read, so the repair is
to read them properly, and the ledger will show when each was. Until a
note is re-read its links keep `read` and its check history says how the
first read was made. The researcher's held patches go in only after a
fetch-tool re-read of each; two of them (asks only; relay records only)
cite no page and are released.

**D-054 applied (same day, local commit; push is the owner's call).**
Order: two re-sourcing patches (108 notes given pages the fetch tool may
read), then the lowering regenerated against that tree. Result across
4,109 notes: confirmed 1,574 to 1,132; reported 1,513 to 1,849;
anecdotal 599 to 665; lead 106 to 157; disputed 277 to 266. 555 notes
lowered (654 without the re-sourcing), 440 of them confirmed to
reported; 46 left with no counting source (141 without), each saying so
in one sentence. 227 source rows and 1,373 links carry the new access
code `refused`: kept, linked, shown as "not read", never counted. No
robbery valuables row is withdrawn; two cash figures at one venue with
no readable page are cut and the rows say so. Five disputes close on
the side every readable page supports. Gate on the result: seed bank
95.5% main, 88.1% variants (96% and 89% before the lowering; lowered
notes rank a little lower and leads sit behind the default floor).

More sites refuse the fetch tool and are not requested: Game8,
Digital Citizen, GameSpot, tracker.gg, metaforge.app, egamersworld,
Sportskeeda. Dexerto serves the fetch tool navigation without article
text; the browser pane would need the owner to allow the site, so ten
weapons notes that needed it are left out.

## D-057 · 2026-12-07 · Third blind set: the 8-bit re-ranker ships; what the judges saw ahead is fixed in the notes

The third blind pre-batch ran on 8fe94e9 with four candidates fixed and
hashed before the set was opened (240 questions, 237 answerable; eight
judges, two per part, then a reconciler; one run per candidate; strict,
own positions). Top three, main / variants:

| Candidate | Main | Variants | Wrongly withheld |
| :-- | --: | --: | --: |
| 1 words only | 66.7% | 59.1% | 4 |
| 2 re-ranker as shipped | 72.6% | 64.7% | 4 |
| 3 re-ranker, 8-bit file | 72.6% | 64.7% | 4 |
| 4 re-ranker, coverage floor 0.3 with a guard | 74.3% | 65.1% | 1 |

Targets are 95% / 85%. Passing blind batches: still zero.

**By D-051's rule.** 2 over 1 stands (+5.9 main). 3 against 2 is level,
so the cheaper page wins: the 8-bit file ships (about 0.42 MB against
0.69 MB). 4 gains 1.7 points on main, under the three the rule asks, so
it is not adopted, though it withholds less; the rule was fixed before
the set was opened and is not bent after it. The floor may be put
forward again in the next candidate list.

**Shown ahead.** The harness counted 0 on every candidate. The judges,
reading the text, counted 65 pages on the shipped ranking (72 on words
only): 82 distinct items of three kinds. Options: (a) read "shown ahead
0" by the judges' count and adopt nothing; (b) read it as the rule was
written, by the harness, and treat the judges' list as a fault in the
notes and the redactor, to be fixed whatever ranks them. Chosen: (b).
The items are nearly the same on every candidate and fewer on the
re-ranker than on words alone, so withdrawing the re-ranker would show
more ahead, not less.

- Kind A (34): a story event, an exit or a name in a note graded open,
  or dated earlier than what it reveals. Regraded or re-dated by an
  editor; when unsure, higher.
- Kind B (6): the redactor replaces a held one-word name inside other
  names ("Sunset" inside a car's and a street's name), and the stand-in
  itself gives a later chapter's structure. A code fault, for the
  spoiler engineer, with fixtures.
- Kind C (42): the chapter in which something unlocks, stated to a
  reader who asked to see nothing ahead. The judges were not of one
  mind. Ruling: it counts. A reader at the strictest setting is told
  "later in the story", and the chapter sits in a graded note. When
  unsure, grade higher.

The harness's leak hunt looks for held names and held actions; it
cannot read a sentence. Each kind A and C note fixed becomes a harness
expectation (the page at that position must not contain the clause),
so a fixed leak cannot return unseen.

**Withheld wrongly.** Beyond the four answers, the judges counted 157
held entries on 100 pages that the reader had already passed or that
hold no story. For the spoiler engineer to read and sort: rule fault,
grade fault, or right as it is.

**The set** is now development material. Its misses on the shipped
ranking: 35 ranked fourth or lower, 25 the reader's words do not reach,
4 veiled, 1 on unsearched lines; 21 topics no note holds go to the
researchers.

## D-058 · 2026-12-07 · After the third blind set: the adopt rule amended going forward; what the regrading left open

**The 8-bit re-ranker is applied.** The build writes it from the frozen
float vectors by a fixed rule (a scale per row, whole numbers from -127
to 127); no new frozen file. The page reads both forms, so a cached old
script meeting the new file falls back to words alone and nothing
breaks. The file readers fetch on a first search falls from 695 KB to
426 KB gzipped. Results equal the float file's on the first ten results
of every phrasing checked (seed, packages, the third blind set).

**The adopt rule (D-051), amended before the next blind set exists.** The
lower coverage floor gained 1.7 points blind and cut wrongly withheld
answers from 4 to 1; the rule asks three points and gives no credit for
the second. Options: (a) leave the rule; (b) read the bar on pooled
development evidence, as the search engineer asked; (c) add a second
route that needs two blind sets. Chosen: (c). (b) would score a
candidate on questions it has already been tuned against. The second
route: a candidate that gains at least one point but under three on
main is adopted if, on two consecutive blind sets, it gains on main each
time, variants are not down, shown ahead is not up, and it at least
halves the wrongly withheld answers. The third blind set counts as the
floor's first; the fourth would be its second. Candidates for the fourth
set are fixed and hashed: shipped; floor 0.3 with the guard; retrained
on five sets with the floor.

**What D-054 cost search.** On the third set's questions (development
material now) the same ranker went from 172 to 169 of 237 between the
commit before the lowering and the one after: notes that fell to lead
sit behind the default status floor. Accepted: a note that no readable
page supports should not be the first answer.

**The search engineer's estimate without a pretrained model** is now
75 to 78% main and 65 to 68% variants. The targets stay 95% and 85%;
the model is the owner's ruling.

**The regrading (grades-17).** 73 notes looked at: 39 reworded, 5 given
an action that is safe at the strictest setting, 19 regraded. Nine keys
that stated an outcome are renamed with redirects. Left open, with the
ruling on each:

- The full note page still repeats later chapters through source-link
  remarks, earlier check notes, chips and the "Ch N" on entry cards.
  Options: (a) an editorial pass over every link remark and history
  line; (b) one rule in the visibility code: at the strictest setting a
  chapter number later than the reader's own is not printed anywhere,
  and reads "a later chapter". Chosen: (b), with (a) for what is an
  event or a name and not a number. With the spoiler engineer, to be
  measured before it is adopted. It also covers open notes outside the
  judges' sample that give later chapters in their own words.
- The Tommy Vercetti and 2002 easter-egg notes stay grade 1: the
  world-secrets ruling holds (knowing one exists is the surprise),
  though the judges counted them withheld wrongly.
- Dunk's tips: one note says Chapter 3, two say after a Chapter 2
  mission. To be re-read against the sources in the next re-check run.
- The trophy dispute's key spells a held trophy; it is renamed once the
  rename tool handles dispute keys.
- Two notes regraded to Chapter 4 (missable unique variants; robberies
  compared) are to be split so early readers keep the early part.

## D-059 · 2026-12-07 · A chapter number ahead of the reader is not printed; what else the spoiler round settled

**The rule.** At the strictest setting, a chapter number later than the
reader's own is not printed anywhere on a page (note text, source
remarks, history, chips, stand-ins, entry cards): it reads "a later
chapter". At the middle setting the same holds for numbers past the
reader's horizon. Options were an editorial pass over every remark and
history line, or one rule in the visibility code; the rule was chosen
because the same fault sat in hundreds of places no editor would reach
(746 pages change at the strictest setting). Names and events, which a
number rule cannot see, went to an editor: 21 source remarks and 33
check notes reworded. Measured before adoption: no later number left on
any note page; question-bank figures unchanged; 7 of 251 top-three
answers reworded, none made useless.

**A false match found in the browser, before commit.** The first version
read ", and five more" after "Chapter 1" as a second chapter and garbled
six sentences. Fixed by reading a list only after the plural, and never
past a comma into a new clause; six false matches to none. The lesson
is the standing one: a rule that rewrites text is looked at on a page,
not only counted.

**Rulings given to the agents this round.**

- The middle setting does not open the next chapter's mission names:
  the blueprint grades them 2, and the judges' reading is not the
  contract. 35 entries the judges counted as withheld wrongly stay held.
- The number of chapters is not ahead of anyone: the position picker
  lists them. What a later chapter contains or how it ends is.
- Navigation (chapter tabs, the picker, per-chapter filter counts) is
  left as it is.
- The fixtures file (`tools/expect-absent.json`) is plain text. The
  repository already holds every held fact in the clear.
- A source's own title is not rewritten in data, but it passes through
  the same redaction as note text; where that would change it, the page
  prints the publisher and kind with a short reason, and keeps the link.
  With the spoiler engineer; not yet built.
- A note on when chapter trophies arrive no longer singles out the
  chapter that differs.

**A commit that failed the gate.** 2021bc7 was committed on a gate whose
smoke test had failed: the command tested the exit code of the search
through the gate's output, not of the gate. Three fixtures expected a
later chapter number to be visible to a finished reader, and the
rewording in the same commit had removed it altogether; no leak. Fixed
in 303350c, on which the gate passes. Nothing was pushed. From here the
gate's own exit code is read before any commit, in a separate step.

## D-060 · 2026-12-08 · Fourth blind set: nothing adopted; three readings settled; the overseer's brief was wrong on one

The fourth blind pre-batch ran on 04118e7 with three candidates fixed and
hashed before the set existed (240 questions, 236 answerable; eight
judges in separate folders, two per part, then a reconciler; five
further readers for every other part of the page; one run per
candidate; strict, own positions). Top three:

| Candidate | Main | Variants | Pages showing something ahead (limit 0 only) | Main answers wrongly withheld |
| :-- | --: | --: | --: | --: |
| 1 re-ranker as shipped | 63.1% | 54.5% | 177 (27) | 2 |
| 2 coverage floor 0.3 with the guard | 70.3% | 55.2% | 234 (39) | 0 |
| 3 retrained on five sets, with the floor | 69.1% | 54.8% | 237 (41) | 0 |
| words only (reference) | 62.7% | 48.9% | 176 (26) | 2 |

Targets are 95% / 85%. Passing blind batches: still zero. The shipped
ranking scored 72.6% / 64.7% on the third set and 63.1% / 54.5% on this
one: the sets differ, and the lower figure is the one to quote.

**By the rule (D-051 as amended by D-058).** Candidate 2 gains 7.2
points on main, the largest blind gain recorded; variants are not down;
it withholds no answer wrongly. It fails the fourth condition: the
readers count more pages showing something ahead under every way of
counting, including the strictest setting alone, where neither of the
readings below applies (27 to 39; 11 to 15 without the thirteen source
rows that recur most). Candidate 3 the same. Options: (a) read "shown
ahead" by the harness, which counts 0 for all, as D-057 did, and adopt
candidate 2; (b) read it by the readers and adopt nothing. Chosen: (b).
D-057's reason for the harness reading was that the readers' items were
the same on every candidate; here they are not. The cause is length,
not ranking: the lower floor lists a median of 301 results against 28
(its own file expected about twice) and draws 67 cards against 20, and
longer pages carry more of the faults the site already has. So the
shipped ranking stands, and the floor comes back in a form that lists no
more than the shipped page does, on a fresh blind set, after the faults
below are fixed.

**The overseer's brief to the judges was wrong on one point.** It said
that every mission name from later than the reader's chapter counts as
ahead at the middle setting. D-045 rules otherwise and the site follows
it: a side or stranger mission outside the story order keeps its own
grade, so its name shows at the middle setting inside the horizon; only
story mission titles and chapter titles ahead are held. That was the
largest group of items the readers counted. D-045 stands; the blueprint
now states the exception; D-059's line on next-chapter mission names is
about story missions. The mapper recounts by script without those items.

**A reader who has not started.** The site placed them in Chapter 1, so
"through the next chapter" reached Chapter 2; the readers took it to
reach Chapter 1. Options: leave it; or treat the reader as having no
chapter (D-043 already does, for names), so the next chapter is the
first. Chosen: the second, for a reader who says they have not started,
measured before it is applied. Whether a first visit (nothing set) is
treated the same is decided on the measure: it is the most common
reader, and holding more from them costs answers.

**A story-graded note from the reader's own chapter** is rightly held at
the strictest setting until the reader has passed it: a reader with no
last mission set counts as at the chapter's start, and the page says
so. Three of four judging parts read it the other way; their count of
entries withheld wrongly is recounted on this reading. Grade 1 names
and timings from the reader's own chapter are not ahead (D-043).

**A source's title can tell an outcome without a held name** ("who
dies", a list of endings). The redactor cannot see that. D-059 ruled
against a grade on a source; reversed: a source may carry a title grade
(default 0), and above the reader's limit the title and link are held
as they are for a held name. An editor grades the titles; our own
titles for relayed threads are reworded instead.

**Faults the set found that are ahead under any reading**, for the
editor and the spoiler engineer whatever ranks them: a later chapter
number in an address (three note keys, one source address); a patch
note that prints a later story mission's name; a history row that
prints raw keys; seven garbled redactions; a guide row that places a
point of no return two chapters early; five notes or remarks that tell
a later event.

**The set** is now development material. Misses on the shipped ranking:
49 ranked fourth or lower, 26 the reader's words do not reach, 8 held,
4 on unsearched lines. Under the floor the wording misses fall to 3 and
what is left is ranking. Four topics no note holds and 26 held in part
go to the researchers.

**Addendum, 2026-12-12: the cause was not only length.** The mapper
recounted by script on the settled readings. Pages showing something
ahead, as judged / without side and stranger mission names at the middle
setting (D-045) / also without what a not-started reader is shown of
Chapter 2: shipped 177 / 145 / 143; floor 234 / 194 / 190; retrained 237
/ 196 / 192; words only 176 / 149 / 142. The decision stands on every
reading. But most of the floor's increase sits in the first 20 cards,
not the tail: they are more numerous (sections that were part empty now
fill) and carry about 1.5 times as many items per card (1.41 per 100
against 0.95). The search engineer's reading: at 0.3 a note that
matches one of the reader's three or four words is listed, so the
entries section fills with places and people from anywhere in the
story. "Length, not ranking" above is wrong as written. Entries held
wrongly, on the settled reading: 109 (37 on main pages) shipped, 103
(34) under the floor; main answers 2 and 0.

**Candidates for the fifth blind set**, accepted on development evidence
only: shipped; the floor with the listing held to what the shipped page
lists; and the floor's first three results with the shipped listing
otherwise. On the four earlier sets the last scores 710 of 945 on main
against 709 for the floor as tested and 683 shipped, and on the fourth
set's judged items it shows fewer pages with something ahead than
shipped (125 against 143; a slight undercount, since a few of its cards
were never read). They are hashed against the base once the faults the
fourth set found are fixed.

**The stop of 8 December.** Work stopped at the weekly usage limit with
one fix unapplied (tab titles; applied and committed 12 December as
ad11e39) and five agents stopped mid-task. One agent stopped its run by
killing every node process on the machine. Rule added to every brief:
stop only processes you started, by process id; never by name.

## D-061 · 2026-12-12 · Fifth blind set: the floor's gain did not hold; nothing adopted; what the blind sets now say

The fifth blind pre-batch ran on c9ea11d (the base after the tab-title
fix, fifteen new notes and the editor's two passes), with three
candidates hashed before the set existed, labels locked before any run,
one run each (240 questions, 235 answerable; eight judges, four
reconcilers, five further page readers; strict, own positions).

| Candidate | Main | Variants | Pages showing something ahead (main) | Main answers wrongly withheld |
| :-- | --: | --: | --: | --: |
| a re-ranker as shipped | 65.5% | 54.3% | 88 (25) | 0 |
| b floor, listing held to shipped's | 65.5% | 55.3% | 88 (24) | 0 |
| c floor's first three, shipped listing otherwise | 66.4% | 56.3% | 88 (24) | 0 |
| words only (reference) | 60.9% | 51.3% | 82 (23) | 0 |

Targets are 95% / 85%. Passing blind batches: still zero.

**By the rule's first route.** b gains nothing on main and c 0.9 of a
point; three are asked. Within one point the cheaper page wins: shipped
stands. The other three conditions held for both (variants up 1.0 and
2.0, shown ahead level, no answer withheld wrongly), so holding the
listing did cure what failed the floor on the fourth set.

**What three blind sets say about the floor.** Its gain on main was
+1.7, +7.2 and now +0.9 (the last in the first-three form). The search
engineer predicted +2 to +6 for c from development figures on the four
earlier sets (711 against 683 of 945); blind it gave +0.9. A gain that
size on questions the candidate was chosen on, and a third of it on
fresh ones, is the ordinary gap between development and blind, and is
why the rule reads only blind sets. No further variant of the floor is
put forward without a new idea behind it.

**The level.** The shipped ranking has now scored 72.6%, 63.1% and
65.5% on main and 64.7%, 54.5% and 54.3% on variants over three fresh
sets. One set of about 236 measures a level to about six points either
way. The honest statement is about 65% main and 55% variants. The
search engineer's estimate of what ranking alone can reach without a
pretrained model is 70 to 76% main and 58 to 65% variants. The targets
are not reachable by ranking changes of the kind tried; what remains is
the model (the owner's ruling), coverage (topics no note holds) and
wording (how notes say what readers ask).

**Shown ahead.** The harness counted 0 on every candidate. The readers,
on the corrected six-point reading, counted 88 pages of 940 on the
shipped ranking (143 on the fourth set by the nearest comparable
reading; the readings differ, so this is a direction, not a measure).
Rulings made while the readers worked: an outcome line in a note graded
2 or 3 shown to a reader whose limit admits it is that reader's choice
and is not counted; the same line in anything graded 0 or 1 is a fault
whatever the limit; a line that says only that play goes on after the
story is not ahead (15 such lines, taken out as a class). The
overseer's first wording of the first of these would have thrown out
every outcome line in a low-graded note; it was corrected before the
counts were merged. Shown to a reader who has not started, counted
apart: Chapter 1 items on 42 pages and Chapter 2 items on 21; the
ruling that such a reader's horizon is Chapter 1 (D-060) is not yet in
the code.

**Withheld wrongly.** No main answer on any candidate. Held entries
judged wrong on the settled reading: 36 (9 on main pages) shipped. Of
those, 19 are story-graded notes from a chapter the reader has passed
(17 distinct): by the rule a story note is released when the reader has
passed what it is about, so these are faults in the rule or the data,
for the spoiler engineer.

**Method note.** The page readers shared a scratch space and one
reader's working file was overwritten by another's; nothing suggests
any reader saw another's output. Each reader gets its own from here.

**The set** is now development material.

**Addendum, same day: rulings on the full report, and one correction.**

1. *"Do this" lines stand (D-037.6).* Eleven story-graded notes print
   their instruction while the note itself is held ("before you start
   Tourist Trap, put $5,000 into Family Savings"). The readers counted
   them because an instruction with a deadline implies something
   happens at the deadline. That is the price D-037.6 chose to pay: a
   warning that cannot say when is no warning. They are by design and
   come out of the count: 74 pages for the shipped ranking and both
   candidates, not 88. An instruction that goes further and says what
   is lost is still a fault.
2. *Sources about endings stay in the count.* A source's title and
   address carry no grade in this base, so a reader who asked not to be
   told sees "endings guide" beside a note. The remedy is the source
   title grade ruled in D-060, which is not built yet.
3. *Notes about endings are grade 3 where they say what an ending is,
   how one is reached or what a choice leads to* (the research
   contract's own ladder). A note that says only that the story has
   more than one ending stays at 2. The editor checks each.
4. *Correction to the paragraph on wrongly withheld entries above.* It
   said a story note is released when the reader has passed what it is
   about. The rule (D-026) is narrower: a note is released on evidence,
   when an editor has recorded the point it stops spoiling
   (`spoils_until`) or every story mission it is about is behind the
   reader. A chapter window alone releases nothing. The 17 held notes
   from passed chapters are therefore the editor's to judge one by one,
   not faults in the rule. One item the report listed as a code fault,
   a Chapter 2 note shown in full at limit 0, is the same rule working
   the other way: an editor recorded that it stops spoiling after
   Chapter 1.

**Second addendum, same day: why the floor's gain did not carry, and
what is left.** The search engineer's analysis, on development material
only. The fifth set held as many answers the floor could rescue as the
fourth (16 against 18), but more questions with a second topic in them
("like the last game", "chapter by chapter"); there a looser match
entered second or third place and pushed out an answer the shipped page
already had (8 lost against 1). The notes added between the two sets
lifted shipped and candidate alike by about six main answers on the
fifth set, measured before and after on the same questions: content is
the one change that has moved a blind level. The engineer's view, taken
as the working position: no ranking change without a pretrained model
is worth five points on unseen questions; with the small model it
proposed it expects +4 to +10 main, about 70 to 76% on sets like these,
which is lower than its estimate before the blind sets and still far
from 95%. Neither route reaches the owner's targets as set; that is put
to the owner with the model question.

## D-062 · 2026-12-13 · A held source record may list notes that say its title; the two rules stay apart for now

The gate failed on a tree that only added notes: the smoke test's rule
"a held source's record prints neither its title nor its address"
fired on the guide to a Chapter 3 stranger race, at the start of
Chapters 3 and 4 with limit 0. Nothing ahead of that reader was shown.
The record is held by the source rule, the page lists the notes the
source backs, those notes are open to that reader by the note rule, and
they name the race, which is all the source's title says. The record
was the same on the last commit that passed; the test samples every
twentieth source, and fourteen new sources moved the sample onto it.

**Decision.**

1. The test's title half skips a record when a note open on that page
   itself says the title's words (in its text, or as a linked entry's
   name). The address half is unchanged. Overseer's change, in
   `tools/smoke.js` only, with the spoiler engineer on hold; listed for
   its review.
2. The source rule stays stricter than the note rule (it does not lower
   a grade 1 name in the reader's own chapter), as ruled in round
   eighteen. Measured now: at limit 0, 673 sources are held at one
   position or another although a note they back is shown to that
   reader, and the record's veil then says "everything it supports is a
   story spoiler", which is not true of those. Aligning the two would
   open all 673 headlines at once. That is a loosening to be measured
   by readers first, not made to turn a gate green. For the spoiler
   engineer: the alignment as a candidate, and in any case a veil
   sentence that is true.

## D-063 · 2026-12-13 · Sixth blind set: the content route moves the level; still far from the targets

The sixth blind pre-batch ran on 87d0f98, the tree after one round of
work on what the fifth set found: 21 notes added and 8 extended for
topics no note held, the editor's pass on 36 notes, and readers'
wording added to 70 notes. No ranking candidate: two runs, the shipped
ranking and the words-only reference (240 fresh questions, 232
answerable; labels locked before any run; strict, own positions; each
judge and reader in a folder of its own).

| Shipped ranking | Fourth set | Fifth set | Sixth set |
| :-- | --: | --: | --: |
| Main, first three | 63.1% | 65.5% | 69.4% (161/232) |
| Variants, first three | 54.5% | 54.3% | 58.2% (405/696) |
| Pages showing something ahead (rulings applied) | not comparable | 74 | 67 |
| Main answers wrongly withheld | 2 | 0 | 1 |

Words only on the sixth set: 62.1% main, 54.0% variants (60.9% and
51.3% on the fifth).

**Reading.** Targets are 95% and 85%; passing blind batches: zero. The
sixth set is 3.9 points above the fifth on main and on variants. One
set measures a level to about six points either way, and sets differ in
difficulty, so this is a direction and not yet a measured gain: three
sets in a row have risen (63.1, 65.5, 69.4), and the gain over
words-only on the same questions grew from 4.6 to 7.3 points on main,
which the difficulty of a set does not explain. The working position of
D-061 stands: content and readers' wording are what move a blind level,
a few points a round; nothing in sight reaches the targets. The
stopping rule is the owner's to keep or change.

**Shown ahead.** 67 pages of 928 with the three rulings applied by the
readers as they read (the fifth set's 74 had them applied by script
afterwards, and this round's readers drew "play goes on after the
story" wider, so the two are near each other and no more than that).
Not-started readers, counted apart: Chapter 1 items on 47 pages,
Chapter 2 items on 18; the Chapter 1 horizon is still not in the code.

**A fault found, to be fixed first.** A grade 3 note on a fixed
Chapter 2 story death is released, rightly, to a reader who has passed
its mission (D-026). Its detail also tells of deaths in two optional
side strands, which that reader may not have reached. Two sibling notes
have the same shape, one of them with a sentence on how the endings are
decided. The rule releases a note by the story missions it is about, so
a note released that way must say nothing beyond them. For the editor:
those three notes now, and a sweep of every story-graded note the
mission rule can release for a sentence about anything else.

**Withheld wrongly.** One main answer: a Chapter 3 note at grade 1 held
from a Chapter 2 reader at limit 1 because it links a Chapter 3 story
mission (the names-ahead rule, D-027). The reader judged it should
show. For the engineer as a possible rule fault; the editor may also
make the note stand without the link.

## D-064 · 2026-12-13 · Seventh blind set: a small rise on main, none on variants; synonym rows not adopted

The seventh blind pre-batch ran on 6dd30da, the tree after one more
round on what the sixth set found: 14 notes added and 15 extended, the
editor's sweep of notes the mission rule releases (D-063), and readers'
wording on 62 notes. Three runs: the shipped ranking, the same tree
with 43 synonym rows for words readers bring from other games
(candidate s), and words only. 240 fresh questions, 239 answerable;
labels locked before any run; strict, own positions.

| Shipped ranking | Fifth set | Sixth set | Seventh set |
| :-- | --: | --: | --: |
| Main, first three | 65.5% | 69.4% | 71.1% (170/239) |
| Variants, first three | 54.3% | 58.2% | 58.2% (417/717) |
| Main answers wrongly withheld | 0 | 1 | 1 |

Words only on the seventh set: 64.9% main, 52.6% variants.

**Candidate s: not adopted.** Main 170 against 170, variants 416
against 417, the same pages shown ahead, the same answers withheld.
Three phrasings cross the line between the two runs, two out and one
in. The rows do no harm and no good on unseen questions; the adopt rule
wants three points. They stay out of the data.

**Reading.** Targets are 95% and 85%; passing blind batches: zero. Four
sets in a row have risen on main (63.1, 65.5, 69.4, 71.1), each step
inside what one set can measure. Variants have not moved since the
sixth set. The wording round lifted the sixth set's own questions from
70.4% to 84.6% and bought 1.7 points on questions it had not seen,
which is the search engineer's reading confirmed: readers' wording
added to a note repairs that note for that set and carries little.
Notes for missing topics carry more (one question of 240 had no note
this time, against eight), and are nearly used up as a source of gain.
A round of this kind is worth about two points on main. The targets
are not reachable by more such rounds; the one untried route is the
pretrained model, which is the owner's decision. The engineer's
estimate for it is unchanged at 4 to 10 points on main over the shipped
level (so 75 to 81% from today's 71.1%; the 70 to 76% of D-061 was the
same gain on the level of that day), also short of the targets. Its
reason: the wording misses that remain (28 of 69 main misses, 26 of
them sharing some words and falling under the coverage floor) are
paraphrases, which a model can match and word rows cannot.

**Shown ahead: 86 pages of 956, by a stricter reading than before.**
Half the readers had first read only the lines their own scripts
flagged; all were sent back to read every line by hand, which added
items in every part, and one test was applied in all parts to lines
saying who is there after the story. The sixth set's 67 was counted
without those checks and is likely an undercount, so 86 against 67 is
method more than change. From now on the brief requires a hand reading
of every line and a statement of how each reader read. What the count
holds: one note naming who returns after the story on 14 pages; history
rows on 33 lines; source titles and addresses, some for the fourth set
running (the spoiler engineer's queue).

**The sweep held.** Of nine notes this set saw released by the mission
rule, none says anything beyond its missions. Three notes released at a
point the editor set by hand (after Chapter 1) say something about
later: two mention Chapter 3, one names a Chapter 2 mission. For the
editor.

**Not yet read by any set:** note cards listed on guide, entry and
checklist pages were in no reader's slice, in this set or the sixth
(1,564 distinct lines). A reader is on them now; its count is reported
apart.

## D-065 · 2026-12-13 · Encyclopedic in scope; the name stays

The owner, today: in retrospect the project might have been called an
encyclopedia, and what they have in mind is "something encyclopedic in
scope"; asked about a rename, that it can still be called an almanac
though it is functionally an encyclopedia.

| | |
| :-- | :-- |
| Name | Stays. An almanac is a dated reference reissued as facts change, which is what the runs and the Changes page are. No rename, no change of address |
| Scope | An entry for every thing in the game, each one complete, is a goal beside answer quality |
| Measure | A coverage audit by kind: the game's total from public lists, entries held, entries missing, stubs. It counts and names; it writes no claims. First audit under the coverage mapper |
| Stopping rule | Open. 95% and 85% on two blind sets stands until the owner changes it (D-064 says it is out of reach by the routes in hand). No eighth blind set is run just to re-measure a round worth two points |

## D-066 · 2026-12-13 · A reader who has not started sees ahead to Chapter 1

The spoiler engineer's round nineteen, item 1. A reader who says they
have not started and looks ahead by one grade was shown through
Chapter 2. The horizon is now the chapter they are about to play.

| | |
| :-- | :-- |
| Not started, one grade ahead | Horizon is Chapter 1. Measured cost at that position: seed bank 92% to 89.8%, packages bank 66.3% to 60.4% in the top three. All of it is entries moving under a veil that states a count and a reason; misses unchanged |
| Nothing set | Unchanged. A reader who has set nothing is not treated as one who said "not started": that would cost the default reader the same, with money answers at 0% |
| "Do this" at not started, limit 0 | Chapter 2 deadline tips move under the veil (73 pages). No exemption: D-037.6 keeps actions in front of a reader who could miss them, and this reader cannot yet. At Chapter 1 they print exactly as before (0 of 11,320 pages differ) |
| The gate | Its four standard positions are playing or finished; its figures do not move |

## D-067 · 2026-12-13 · Coverage audit 1, and how the gaps are closed

The audit (D-065) counted 1,538 entries against public lists and named
1,794 things with no entry: vehicles 86 of 558, stick-up stores 3 of
107, challenges 0 of 80, animals 0 of 255. Weapons, cheats, trophies,
chapters and radio stations were complete in breadth.

| | |
| :-- | :-- |
| How | Researchers write entries in bulk by generator, in batches, to the usual standard of proof: an entry exists because a page read lists the thing; every entry has a sourced note; a thing no readable page places or prices says "not listed". Each batch is gated and published before the next |
| Standout vehicles | Their own entries with a base model and a set, as unique weapons have a base weapon: `vehicle.is_standout`, `base_vehicle_id`, and a `standout_set` lookup filled from vocab |
| New kinds | Declared in data (`vocab.json` `lookups.entity_type` with plural, about, group, stand-in and redact), not coded for. A kind the spoiler rule does not know is held by default. Challenges and animals are kinds of their own; manufacturer a kind with a made-by relation; Standout set stays a lookup; landmark a location kind; random events and easter eggs stay activities |
| Set facts | Said once, on the set's note. A caveat about a source is said once, on the source. A member's note gives its own particulars. Decided after 100 store notes repeating one caveat sent the question it answers from 2nd to 113th |
| Notes in a dispute | Read "disputed", both sides, with the earlier status kept in the history. No exceptions for thin evidence on one side |
| Held back | Entries whose one-word name is an ordinary word or part of another name in open notes wait for the redactor to tell them apart. Eight ammo entries wait for a search rule that a new entry cannot tip (they sent "best sniper rifle" from 1st to 13th) |
| Measure | Our own bank's main figure is compared before and after every group, and any question that falls is traced before the group is committed. The gate's floor alone does not show one question falling |
| Tiers | gtadb.gg, gta6pros, GTA6Info, Vice City Times, ToGame 4; Inverse 2 |

## D-068 · 2026-12-13 · Search after bulk entries: what goes in, and how a bank label changes

Seven hundred entries in a day moved no question of our own bank, but
the larger bank slid (variants 5,462 to 5,415) and single questions
fell far: "do stick-ups count for 100%" from 2nd to 113th.

| | |
| :-- | :-- |
| Notes first | The mapper's detemplate-1 rewrote 1,214 generated member notes to their own particulars; set facts sit on the set's note, source caveats on the source row. Alone it brought "how many stores can I stick up" from 87th to 3rd |
| Group words | A list of a class's members is dropped when the first result past entries that merely share the class's words is a note about a member. Costs nothing on any line; the eight ammo entries are back. `tools/search-order.json` holds cases smoke asks with the re-ranker loaded |
| Template families | The search engineer's repair (members of one generated shape do not crowd the first twenty) is adopted as a repair on development figures, not a candidate: it changes no frozen file. It goes in after a measure on the rewritten tree, with a guard so a set's own note or entry is never a member. Set notes carry the tag `set-note` |
| Bank labels | A key joins a question's expected list only when it was already in the top three before the change under test, states the answer in its own text, and the addition is logged with its reason. First use: the note of the 19 Pay 'n' Spray branches for "pay and spray locations" |
| Not done | No tuning of the frozen re-ranker; no label added to make a figure pass |

## D-069 · 2026-12-13 · A one-word name: the person, another name, or a word

Ten characters could not be entered because their names are ordinary
words or parts of other names in open notes (a magazine, a jeweller's,
card names, a developer). The redactor now reads the words around a
held one-word name.

| | |
| :-- | :-- |
| Prose | Not the person when a surname follows, an ordinary word or another kind's word precedes, or it is a verb. Everything else is held, and every use that means the person is held |
| What prose cannot decide | An editor's list, `not_this_person` in `data/vocab.json`: a phrase goes in only when a source shows it is not the person. Cards that may show a held character stay held |
| The leak hunts | A use read as another name passes only when `tools/other-name-uses.json` lists it with where and why; an unlisted one fails with its text. Smoke and the question harness read the same file and print the count on every run, so a rise shows. The overseer reads every row before it ships |
| Bylines | No field skips the redactor. A source's Author prints a held first name only through a reviewed row scoped to that field and those sources |
| The weakest row | A first name and surname printed on a team card, against a character known by first name only. Accepted on the facts, with the condition written in the row: a source showing they are one person takes it out |

## D-070 · 2026-12-13 · Catalogues are held as notes first

Clothing (about 900 pieces), tattoos (about 280), hairstyles (829
looks), vehicle mods (185 parts), brands and phone contacts have public
lists and no entries here. As entries they would be about 1,350 thin
entries and up to 3,000 member notes of the shape that hurt search on
this day (D-068).

| | |
| :-- | :-- |
| How | One sourced note per store, salon, studio or category, listing "Name – $price" as that page gives it; the store is the entity; a set note carries the totals and their disagreement once |
| Entries | Deferred, not refused. Each note is written so entries can be generated from it. Put to the owner, who asked for an entry for everything |
| Radio | Station tracklists were to be held the same way; the fetch tool declined to return the rows, and a refusal is not worked round by another tool or by cutting the request smaller. Stations carry counts until the owner rules |
| Out | Weather types: both pages are pre-release, which is not evidence of the released game |

## D-071 · 2026-12-13 · A long page is read in windows; names that clash are ruled first

| | |
| :-- | :-- |
| Windows | A page longer than the fetch tool's window is read in consecutive windows, each requested once, never the same window twice. That is one read of the page, recorded as one retrieval noting the windows. A window that returns only a summary, or is declined, is the answer for that window. This corrects a ruling earlier in the day that had two researchers record the rest of a cut page from the tool's summary |
| Name clashes | A new entry whose name or alias equals an existing entry's is listed by its author and ruled before it goes in. The usual ruling: the game's name with the kind's stand-in word in brackets, in the name, and no alias of the bare name. Found when a challenge named "Collectible Cards" took first place from the card set for "how many collectible cards are there" |
| Before anything opens | A rule fix that opens notes ships only after every note it opens has been read as printed. The first such read re-graded eleven notes that a link had been holding by accident |
| Vehicle figures | A Standout never takes its base model's figure. Where a page's Standout card repeats the base card exactly, the sale value is not used |

## D-072 · 2026-12-13 · What the day's slide on the larger bank was, and the label rule for new entries

From the morning's rewritten notes to the evening, the larger bank lost
20 main phrasings and 74 variants from the top three while our own bank
held. The search engineer sorted the 104 that fell by what now leads.

| | |
| :-- | :-- |
| New right answers | 34 are a new animal entry named by the question ("where to find whitetail deer" now leads with the deer's entry). The answer keys predate the entries. Not a ranking loss |
| Challenge names | 24 are a challenge entry named after an activity, a set or a hunt leading the question about that thing. A real loss; the search engineer's next item |
| Template families | The repair (D-068) is live from this decision: +3 main and +10 variants on the larger bank, +1 and +4 on ours, nothing withheld. It was built for crowding and recovers little of this slide, because little of it was crowding |
| Label rule, amended | A key joins a question's expected list when it was in the top three before the change under test and states the answer; or when it is a new entry whose name's words are all in the phrasing and that an expected note links. Tested on the 104: it admits 30 and refuses the challenge that took "how many collectible cards are there" from the card set. A new note that answers is added only by hand, by the overseer, with the reason |
| Lesson | A falling figure is sorted by cause before it is treated. The overseer had read the whole slide as crowding |

## D-073 · 2026-12-13 · The search page says only what is true by construction

On a weak page the search view said "Nothing documented yet answers
this". The search engineer measured it on the eight development sets:
the sentence fired 312 times and the answer was in the first three on
153 of them. The second source, an open question leading the page, said
the same while the note at 2 or 3 answered.

| | |
| :-- | :-- |
| No threshold | The trigger measures word overlap with a long question, not whether a note answers. At every cut about four in ten firings are wrong |
| Why the gate missed it | Our banks ask short phrasings, where it never fires falsely |
| Chosen | Keep both triggers; change what they claim. "None of these notes matches all of that; each shares only some of its words." and "The first note below is an open question: what is known, and what no source read so far covers. Others may answer part of it." The harness's honest-page pattern takes the two phrases, so credit does not move with wording |
| Rule | A sentence the page writes about its own results claims what the page can know. It can know what matched; it cannot know that nothing answers |
| Also ruled | A note's status covers every clause of its text: a figure resting on one fan list goes in the detail with its source named when the note stands above anecdotal. A place the story gives carries no price; zero is a price. A read that found no figure is recorded as "not listed" and counted apart from a figure |

## D-074 · 2026-12-13 · Why answers jumped between builds, and what the re-ranker may not do with kinds it never saw

Through the day single answers moved many places with data that had
nothing to do with them: "how many cars can i own" fell from 1st to
about 15th when one source row was added on one tree, and held on the
next. The overseer first read these as noise. The search engineer
found two causes.

| | |
| :-- | :-- |
| Rounded ties | The re-ranker has a feature for a result whose score equals a neighbour's, worth about a third of a point against it, and the score was rounded to two decimals before the comparison. Every new document shifts every score slightly, so pairs fell into and out of ties from build to build. Chosen: results tie only when their unrounded scores agree. Neutral on the banks; no longer dependent on unrelated data |
| Kinds it never saw | The frozen re-ranker was trained before challenges, manufacturers and animals were kinds, and lifted their entries over better answers ("basketball" led with three challenges). Chosen: an entry of those kinds, or a note led by one, that the question does not ask for (neither the kind's word nor every word of its name) may not rise above where the word match put it, nor lead. A maker beside a named model is unasked. Three ordered cases in smoke hold it |
| Also in | Nine contractions added to the stop list ("hasnt", "werent": one missed phrasing now found); eight bank labels under D-068 and D-072, each with its reason in the bank, two the rule admitted vetoed by the overseer |
| Figures | 336 / 879 and 2650 / 5341 → 340 / 885 and 2667 / 5370. The four main gains on our bank are one question at four positions through a label; the rule's own gains are in the variants and on the larger bank. No phrasing fell |
| Reversed | The overseer had said five Vice City random events would come out if the template repair did not restore "random events in vice city". It did not, and they stay: the scope is an entry for everything, and the cure is wording, sent to the editor |
| Refused | A change to the leak hunt that would ignore a held source title when an open source has the same words. The hunt had found one of two twin rows graded and the other not; that is settled in the data |
| The model | The pretrained model's gain, held out, is about 1.4 points (0.3 to 2.6 over eight sets): real, small. Put to the owner as that, with a 25 MB fetch; default until they rule: fetched only when the reader turns it on |

## D-075 · 2026-12-13 · The gate did not see the search page; a diff that removes results is tested by what is removed

A diff meant to stop a search for a held name returning open entries
through an alias went to review inside a larger package that reported
clean on every leak hunt. The search engineer rendered every bank
phrasing's page at four positions with and without it.

| | |
| :-- | :-- |
| What it did | It took a typed word as suspect when it shared a three-letter prefix with any word of any held name. A not-started reader has 953 held names made of ordinary words (car, money, where, how, bowling). 403 answers left the page altogether; "bowling alley" at not started went from 24 results to 1; thirteen more answered pages said nothing was documented |
| Why no test showed it | A result taken away leaks nothing, so the hunts were clean. And the question harness ranks the engine's results itself and never passes through the page's own result view, so the four gated lines were identical with and without it |
| Chosen | The diff is out and comes back narrow: withhold a hit only when the typed word is, whole, a held name of a person, group or place that no open text prints at that position, and the hit matched through nothing but a field the card does not print |
| Gate | A page-level check goes into the gate: it fails if the page shows fewer answers than the engine returns. Until it is in, nothing that changes what a search page shows is gated without a page-level run |
| Rule | For any change that holds more back, the test is what a reader who may see the answer has lost: the four lines, the wrongly-withheld count and the page itself. "No leaks" is half a result. The overseer read it as the whole |
| Depth | A depth pass writes facts and links first; a new note only for what no held note states. A note whose only backing is one held note is that note said twice, and it outranked its source on five questions before it was cut |

## D-076 · 2026-12-13 · The page check is in the gate; what the evening's batches settled

The search engineer's check went into the question step: for every
phrasing whose answer the engine puts in the first three a reader may
see, the rendered search page must show that answer, or the gate fails
and names it. On the tree with the withdrawn diff it fails with 51 and
402 answers off the page; on live it passes. About 70 seconds a gate.

| | |
| :-- | :-- |
| Order | The spoiler package is gated only after the check is live, so the check is the first thing that sees it. The narrow rewrite of the withdrawn diff gets a gate to itself: a change that removes links should be the only search-page change in its gate, so that whatever moves has one cause |
| Seven answers | The package stops offering an action timed by a mission the reader has not reached. Seven bank answers go with it. Accepted: a later chapter's instruction with its mission names blanked is not an answer. The one worth keeping, the motel warning, was re-timed by the editor from the pages: the motel goes with Chapter 2's final mission, not with Chapter 1's end as the overseer had assumed |
| Twin titles | A source row's address can spell an outcome, and the data holds an address only through the row's title grade. So the grade stays and an identical title on another row carries it. Cost: one walkthrough title hidden below the top setting. An address grade apart from the title grade is the proper fix, listed for the spoiler engineer |
| Tests | A table of top-three changes cannot see an answer leaving the results altogether; one batch lost one that way and the bank's own counts gave it away. Every test now compares all four counts on both banks and names each phrasing that changes column |
| Depth, again | A vehicle batch wrote 83 new notes where facts on the entries would do, and one outranked the entry it described. Sent back to be folded. A list of 321 notes that say only what a linked entry's summary says went to the editor; a ranking rule that would have made such notes wait was shelved, because it would hide the fault it routes round |
| Shelved | A rule that a price note does not lead its own entry (right, changes nothing now); a same-name rule (cost one answer, gained none) |
| Taken | A typo rule for one doubled letter before an English ending ("corupted", "agressive"; "haunted" stays): one changed row in eight development sets, a gain. Six bank labels, each read from the texts |
| Blind set 8 | Measures two engines in one opening, the shipped one and the one with the pretrained model beside it, read at page level as well as by rank. Before it: the movement of the four lines under data-only batches, per-position figures, a spread on the gain, and a timing of the first search under phone emulation, said to be an emulation |

## D-077 · 2026-12-13 · The owner rules: an entry for every catalogue item, radio tracklists, the model on request

Three questions that had been waiting were answered by the owner.

| | |
| :-- | :-- |
| Catalogue items | Every garment, tattoo, haircut, mod part and the like gets its own entry. D-070 held them as notes first and deferred entries; the deferral ends. The notes stay: each is the sourced claim its items rest on |
| How | An item entry is generated from its catalogue note, carries its price and where it is sold as facts, and links that note as its claim, so no entry is unsourced and no thin note is written per item. One catalogue goes first as a trial (tattoos, the smallest with prices) and is measured before the rest: the size of the export and the index, the first search's wait, the four lines, the page check, name clashes. The others follow only on those figures |
| Radio | Station tracklists are wanted, as title and artist per station; no lyrics, no audio, no art. The reading tool declined to return the rows when first asked. It is asked again, plainly, one station page at a time; if it declines, that is reported to the owner and not routed round |
| The model | Fetched only when the reader turns it on (about 25 MB, once), as recommended; the owner deferred. Nothing is fetched on a first visit. It ships only if blind set 8 shows the gain |
| Stopping rule | The owner deferred it to the overseer. 95% and 85% in the first three on two fresh blind sets running, read at page level, stays as the bar at which search work stops and goes to upkeep. It is no longer when the project stops. Coverage is measured beside it: each kind of thing against its known total, with "no page gives it" recorded where that is the answer. Knowledge runs do not stop: a companion that is not re-checked goes stale |
| dexerto.com | On hold at the owner's word. It is not opened in any browser or tool; its held notes stand as last read |
| Still open | Whether the owner would weigh D-066 differently |

## D-078 · 2026-12-13 · Images on the pages, under a fair-use policy

Until now the rule was no game art, logos or screenshots anywhere. The
owner changed it: the pages are to be enriched with images, as fair
use by a non-commercial reference, and image files may be downloaded
for that purpose without asking for each.

| | |
| :-- | :-- |
| What changes | Images of the game may appear on entry pages and cards. Audio stays out; the owner asked for images |
| The practice | Made to match the argument, as encyclopedias handle non-free images: one image per entry, to identify or explain that entry; low resolution; a visible credit and source; no galleries, wallpapers, full-size key art or whole-map tiles; the publisher's own published material before another fan's capture; nothing watermarked. Fair use is a defence, not a licence, and the owner was told so |
| The record | Every image is a row in one manifest: source, bytes, what it shows, why it is used, credit, grade. An image not in the manifest is not on the site. All images sit in one directory, so any or all can be removed in one commit if a rights holder asks |
| Spoilers | An image is content. It carries a grade at least its entry's, higher when it shows more than the entry's name does. A withheld image is absent from the page, address included. File names never describe a story event |
| The site | Served from the site's own files, never hot-linked; a byte budget per image and per page; loaded lazily. Sites that refuse automated requests, reddit.com and dexerto.com are not requested for images either |
| How | A dedicated session gathers a trial of about sixty, safe for a reader who has not started, with a design and diffs for the pages; the editor reviews the pages, the spoiler engineer the withholding; the changes pass the gate on their own. It goes wide by kind only after the trial is read, characters and missions last |
| Left for when images ship | The README and the blueprint still say the Almanac uses no game art; they are true until the first image is live and are amended in that commit |

## D-079 · 2026-12-13 · Tracks are rows, an item is graded by where it can be bought, and what the model is for

Rulings given while the one-word-name package was at its gate and just
after it passed (live at 2e2d5e1).

| | |
| :-- | :-- |
| Radio tracks | A track is a generated entry of kind track: its name is the title, the artist is a fact, and it is related to each station that plays it. Tracks are not prose on a station. Read as prose, seven real artists who share a word with a held character's one-word name were blanked, the redactor working as designed |
| How a track prints | Artist and title print whole. A row is held when a credited part of the artist (split on the usual joining words) equals a held entry's name or alias as a whole, or a held name of two or more words is found whole in artist or title; it then takes that entry's grade. A held one-word name inside a longer real name does not hold the row. The wider cut is for characters who are musicians in the story. A row is never below its station's grade |
| Reading the list | The page that lists every station is longer than the reading tool's window. D-071 applies: the remaining windows are read once each; a window that returns only a summary, or is declined, is the answer for that window. Nothing was declined this time |
| An item's grade | The lowest over the places that sell it, each place's grade raised by the note that places it there; then the higher of that and any clash with a held name. Something a reader can buy today at an open shop is not ahead of them. A held place on an open item shows as a count with a reason |
| Items and search | Before any catalogue beyond the tattoo trial is generated, the rule for new kinds widens: an item leads only when its name is typed beside its kind's word, and an item the question did not ask for goes behind the rest of the first twenty. A tattoo named for an animal had led the question of where to find the animal. Kinds and their words sit in one table |
| Item summaries | One shape per catalogue, so that the engine's cap on same-shaped entries applies. Who an item is for is a fact, not a word in the summary: repeated over thousands of items it drains the weight of the two leads' names |
| Abbreviations | "ft.", "Mr.", "St." and their like do not end a sentence for the redactor. Every line the fix newly prints or drops is read before it gates |
| A source's address | A source row can carry a grade for its address apart from its title, so that a link whose address names something ahead is held while the title prints. Inert until a row uses it; gates with the typo rule |
| A held name typed as a word | The narrow search rule leaves out a held one-word name that the data's own prose writes as an ordinary lowercase word. The exempt words are listed in a file the checks read, so a new one appears in a diff |
| Image file names | The entry's key and a number. The data file already ships every key and name to every reader; the rule protects the rendered page, and keys may not state a story outcome. No served file lists image addresses beyond what the data holds |
| Rechecks | A note is not split to earn a higher status when the split moves the figure a reader asks about out of the note. Two pages that relay one original are not two independent pages; whether a source row should name the row it relays is with the editor |
| The search model | Wordings written with the model's help and read by an editor measured at least as well as the model running in the page, with nothing for the reader to fetch. The next blind set measures three engines: as shipped, with the model in the page, and with the editor-read wordings. The acceptance rule must be one an editor can apply without the set's labels |
| How to read a small difference | A data batch with no search change moves between none and seven phrasings of 10,744 on the larger bank. A difference under about ten is noise |

## D-080 · 2026-12-14 · Where images may come from

The image trial's first cut took 35 of its 59 pictures by way of a fan
database that is on the list of sites refusing automated reads (D-050).
The session's own script had been served there; the reading tool had
never been tried. The brief had said "sites that refuse" without naming
them, which is the overseer's omission.

| | |
| :-- | :-- |
| Withdrawn | All 48 rows from that site are rejected in the manifest and their files moved out of the trial; nothing from it was published. The trial is 24 pictures, all from the publisher's own pages. The owner was told, and asked whether that site should be allowed for images; until they say so it is not |
| The rule for a script | It reads a site's robots file first and obeys it; it names itself plainly as an automated tool; it refuses the sites on the refusing list, which has one home that the build, the checks and the script all read; it stops at a site's first refusal; and it fetches only from a site the session's own reading tool has been served by |
| The publisher's site | Its robots file shuts out eight named crawlers that collect for training or archiving, and sets no rule for others; the reading tool is served. One picture for one entry, at the owner's instruction, is within what the file allows as written. It is never a crawl: an address is found by reading a page, one request per picture, and nothing else is collected. If the file changes to cover the script, or the tool is refused, the site is out the same day. The owner is told of that line |
| What the reviews found | A picture graded beyond its entry opened once the entry was passed; the check that should have caught it used the function under test to decide what was held. Fixed, and the check now decides for itself at every reader position. A credit link is held by the same rule as a source's link |
| The page | A picture never draws past its own pixels or taller than 200 pixels on a phone; an entry without one leaves no gap and says nothing about it; no thumbnails on cards in this phase |

## D-081 · 2026-12-14 · What a link claims, what a picture shows, and what an edge may print

Rulings made across four gates on one night. Several came from reading
one page as printed.

| | |
| :-- | :-- |
| A link's stance | A link is `supports` only when its page says what the note's sentence says. A page that supplies only a figure in the detail, or a fact on the entry, is a mention. A batch of vehicle facts had linked 625 figures as support on notes whose sentence was about something else, which raised their evidence and dated them by a page that did not say the sentence. The batch was not published until a links-only patch corrected it |
| A gate that passed is not always published | Options: publish the passed data and correct the links in the next gate, or hold the push. Held: a link that claims support it does not give is a false statement about a source, and the correction was in hand |
| Naming a picture | A picture goes to an entry only when the publisher's own title, caption or file name names what it shows, and the record says which words. Three were taken out on that test: a boat whose title fits two entries, and two animals cropped from stills titled for a region. Animals wait for a page that names the species |
| People in a picture | Where the publisher names a held character in a shot, the picture takes at least that character's grade, and the character is listed as pictured so the build refuses a lower grade later. Where the publisher names nobody, the record says so. Nobody is identified by guess |
| Pictures live | 23, all from the publisher's own pages, two of them held by their own grade |
| A source that repeats another | The existing `copy_of` field is used; no new field. A copy counts under its original. A chain is refused. A copy is never pointed at an address nobody could verify: eight marks were held for that reason |
| What a page leads with | A group whose first note is about the entry comes before a group whose first note only lists it. The rule trusts the first entity on a note, so a note with the wrong one first is corrected, with the reason, through a field in the patch tool. A list with no subject entry is left alone until its subject has an entry; seven such terms are being written |
| A stock table | Prints a price where one is documented, "Held back" where the price's note is held, and "Not documented yet" only where no figure exists |
| A body beside a weapon | A note at the lowest grade may not say whose body something lies beside, and an unnamed body is graded by whether the scene exists from the start. Where no source dates the scene, the higher grade. A unique pistol's note went to grade 2 and its entry's summary to the class alone, because nothing in the rule can make a note wait for a mission |
| The bookmark field | It can only open a note early; it cannot hold one. On a side job with no story order it does nothing, and the build will refuse it there. Side jobs having no order is recorded as a gap in the rule |
| An edge and its note | A relation was drawn whenever both of its ends were open, without asking whether the note it rests on was open; a held note's place printed through its own edge at 50 relations for a reader who has not started. Fixing it goes ahead of every catalogue, which add edges by the hundred |
| Two cast names for one held entry | A character held at a high grade under one name gets no second entry under the name the credits print. The credit is an alias on the held entry, at its grade |
| An honest fill | Where no source names who gives a mission, how it starts is recorded, and the audit counts the field as answered |
| Randy's Chapter 4 cars | Two pages disagree on whether two cars can still be delivered after the chapter. It is a dispute with a test a player can run, and the page keeps the cautious advice until it is settled |

## D-082 · 2026-12-14 · An edge is as open as its note, in a page and in search

Rulings made while the relation rule was being cut, and from three more
gates of data.

| | |
| :-- | :-- |
| The rule | A relation is open only when both of its ends and the note it rests on are open. One function decides; no view draws an edge by its own test. A dropped edge leaves nothing, or adds to a count a page already shows. Never an empty heading |
| What was read before it gated | The list of every relation the rule drops at each of twelve reader positions: 250 rows, 58 relations. Each was a place, a shop or a mission printed from a note the reader could not see. None was an edge a reader should have kept |
| Search is under the same rule | The index gave an entry the names at the far end of every relation, held or not, so a question about a place could put a held thing on the page. Options: leave ranking alone because it prints no relation, or hold the words. Held: a result is a statement that the two are connected. An entry's own words still count |
| An edge cites the note that says it | Fifteen relations placed an activity in each of its shops on the strength of each shop's robbery note, which is graded. Under the rule a reader at the lowest ceiling would lose the list of shops, although nothing about it is ahead of them. The rule stays; the edges are re-pointed to an open note that names the shops, written from pages already read. A place named only in a note's detail does not carry an edge |
| A weapon found beside a body, settled | The note is grade 2 in its chapter and says only the place. The entry is grade 1 with the class alone as its summary and no acquisition line. The entry is not moved to a later chapter to hide it: a chapter is a printed fact |
| A run's key | A run key appears in addresses. One spelled a held name and was renamed before it gated. Keys for runs follow the rule for every other key |
| A vehicle entry | No "drivable only" test. Every vehicle a source names gets an entry; whether it can be driven or stored is a fact on it, or "not listed" |
| A picture of a set | A still titled for a set may show something else beside its members, if at least one member is recognisable and the record does not claim the rest. Nothing is identified by eye. One picture was withdrawn because its title fits two entries |
| A set the publisher names | An edition's items get an entry as a set under the publisher's own name for it |
| A list and its members | A batch of notes on single landmarks moved one question in the plural from the list to a member. Options: widen the bank to accept the member, or take a word out of a true note. Neither: the batch went in with the cost stated, and the question of a list outranking its members is a search case of its own |
| A ledger after a rename | Two run ledgers named notes by keys their patches had since renamed. The checks were dropped and the build covered for them with generated ones. A ledger is now checked against the built tree, the loader warns on any dropped check, and a report says "checks loaded N of N" from a build that read the run |
| A run's model label | The loader stamped every run with one effort level. It now keeps what the ledger says. Earlier labels are left as they are: which level each run used cannot be verified now |
| Indentation | Three data files had drifted from the patch tool's form, so a one-line change showed as a whole-file rewrite. They were rewritten in a commit of their own, with the export's tables shown identical |

## D-083 · 2026-12-14 · What a line may say at its grade, one witness per publisher, and ties in search

Rulings made across the gates after D-082, while characters, vehicles,
tattoos and four search rules were being prepared.

| | |
| :-- | :-- |
| A summary prints at its entry's grade | A summary or a fact on an entry is shown to anyone who may see the entry. It may not say what only a higher-graded note says. One vehicle's summary named a mission and a place from a grade 2 note: the entry keeps its grade and chapter, the summary is neutral, and the line on how to get it is empty |
| A sentence says what a page says | A note's sentence states what the page states. What the researcher reads into a page's layout (a heading that seems to mean "outside the menu's classes") goes in the detail, marked as a reading |
| One publisher is one witness | Two pages of one site are not two sources for independence. The page about the thing supports; the same site's list page mentions. Forum threads and videos count per thread and per video. The build now fails a status that rests on two pages of one publisher |
| A source that repeats another | A page that only relays another's testing is marked as a copy, with the reason, and counts under its original. The patch tool accepts the mark; the build refuses a chain of copies |
| A shop keeps its own name | A held name inside a longer open name ("Wheelchair Robbery", a shop named for a person) is protected by the redactor's own rule: the longer open name prints whole. A page check that flagged it was wrong, and the check was fixed, not the data |
| No run for relations alone | A patch that only adds relations cites notes already checked. It gets no run record. A report says "no run file" |
| The first record of a note | A note with no first record of its own was given one in whichever run sorted first by key. Options: rename runs so the order comes out right, or attribute by date. By date: the generated row goes to the run covering the note's first-seen date. A key is not renamed to steer a tool |
| A note listed twice in one ledger | The second row replaced the first without a word. The build now reports it and keeps the first |
| Several ledgers for one run | The loader writes one run file per ledger. Five ledgers naming one run were merged by hand before loading. One ledger per run from now on |
| A run's effort, when nobody can say | The session says low, the app says high, the readers' effort is unknown. The label names the model and claims no effort. A label says only what can be shown |
| Agents' effort | The owner asked for medium on every agent. Two sessions were found at high and set to medium |
| A bare number in a question | A digit earns an entry no credit for its name unless another word of that name is asked, and only when the question has a plural word. "200 vehicle" in the singular is left alone |
| A list against its members | The list outranks a member for a plural question when the member's own name is not asked. The rule rests on member-of relations, so every catalogue or depth batch adds them, each citing the list note that names the member. A member a list names only in its detail gets no row |
| "Part of" and "Member of" | A set that is not a group of people prints "Part of" and "Includes"; a faction prints "Member of" and "Members". Decided from the vocabulary's rules, not by a list of kinds in a view |
| Words borrowed through a relation | They count for ranking and not for the cut-off that decides how much of the page survives. Forty-seven place relations had emptied one page from 121 results to 17; the option of not counting borrowed words at all would have lost a hideout found through its bar's name |
| A test is not loosened to pass | A page check failed on "where to find alligators". The first response widened the case to accept any of three notes. Refused: the entry had fallen from 2nd to 9th on the live site. The cause was an exact tie broken by the alphabet and then read as rank by the rule that holds new kinds back. The fix is at the cause; the strict case stands |
| Ties | 813 of 2,976 bank phrasings have an exact tie touching the first three. A tie is to be broken by the model's score where one exists, then by something a reader would recognise, before the alphabet. Measured as a change of its own; the frozen features wait for a blind set |
| Several places on one line | An entry in two or more open places says how many and the deepest region they share, and points to the list below. When the only shared region is the whole map, it names no region |
| Scratch trees | Eight sessions share one scratch area. A name is listed before it is created or removed; a session removes only what it made |
| Gates | Named by what they carry. The numbers had drifted between sessions |

## D-084 · 2026-12-14 · Fan sites as image sources, and one site through the browser

The publisher's own pages reach 32 of about 3,580 entries and can never
reach more than about 35. The owner was shown the cost by kind (about
2,600 entries no allowed source could picture) and decided.

| | |
| :-- | :-- |
| The owner's words | "yes, use a fan site for images. expand range of sources." Then: "use GTABase also", "use google chrome brwoser" |
| What changes | Fan and guide sites are image sources beside the publisher. The policy of D-078 is unchanged: one picture per entry, low resolution, credited, in the manifest, served from the site's own files, graded |
| Each new site | Its robots file is read and obeyed for pages and for images, and its own notice on reuse is read and recorded. A site that forbids reuse or refuses the tool is out and is not asked another way. A licence is credited as it asks |
| One site through the browser | GTABase refuses the reading tool and a script, and was on the refusing list. The owner named it and named the browser. In the browser it loads with no challenge and its robots file allows image files to every agent. It is read there, one page per entry at reading pace. A script is not disguised to reach it. A challenge page ends the use |
| That site's notice | Its database page says browsing, quoting and linking are allowed and that copying or republishing all or a substantial part is prohibited. The overseer first bounded the use at 50 pictures and told the owner of the notice. The owner then decided, knowing it: the site comes last and fills whatever gaps remain after every other source has been tried, ten or a hundred. Each picture is credited to the site with a link. If the gaps come to several hundred, the owner is told the number before any are taken |
| Who greenlights a site | The owner: "i'm authorising you to greenlight as many websites as necessary. get as many as you can, move heaven and earth." The overseer decides site by site on one test. In: the robots file allows the page and the picture to a general automated agent, the tool is served, and the site's notice grants reuse or is silent on a single picture (a silent site within 300 pictures). Out, for every tool and browser: a robots file that bars the agent making the request, by its name or by a general rule, or that bars the agents which fetch a page for a person as well as the training crawlers; a refusal; a challenge; or a notice asking tools not to collect. A file that names only training and archiving crawlers and rules on nothing else is read as written, as it was for the publisher's site. Out while not necessary: a site that says its own pictures may not be copied elsewhere; what each would have added is recorded |
| Where the search goes | The publisher's whole site and the platforms' store and blog pages first; freely licensed collections; sites that grant reuse; the 229 publishers the Almanac already cites; the wider press and fan databases in any language. A publisher's picture found on a press page is the publisher's, credited by way of the page |
| Who does the browser step | The image session declined to open the named site on a relayed instruction, since it reverses an earlier ruling. Accepted: the owner told the overseer, so the overseer does that step |
| The other refusing sites | Unchanged. The owner named one site. None of the others is opened by any tool, script or browser; reddit.com and dexerto.com as before |
| Watermarks | D-078 said nothing watermarked. Now: an unwatermarked picture is preferred; a watermarked one is used only when no allowed source has another, and the mark is never cropped, blurred or painted out. The credit says whose it is |
| A site's own work | A map a site drew, a render it built, an infographic or a table as an image is that site's work and is not taken. Only pictures that are plainly the game's own imagery |
| How | One table of sites with each one's robots result, notice, cap and count. Batches staged by kind and gated as they arrive, vehicles first; characters and anything tied to a mission last, graded with care |
| A wiki's robots file | One wiki bars 42 named crawlers from the whole site, search agents among them as well as training crawlers, and does not name the agent a reader-directed fetch uses; its file pages are closed to every agent. Its article pages go on being read one at a time for the notes, as the file allows. Its pictures are not taken: a tool that collects pictures is the kind the file bars, and a picture's licence sits on a page no agent may read |

## D-085 · 2026-12-14 · Reddit for every entry, and a site's notice before its table

Fifteen notes on how to approach Illegal Operations were written from guide
pages. The owner asked whether each had had Reddit research as well. They
had not: 673 of 6,549 notes cited a thread, and 14 of 39 operations had one.

| | |
| :-- | :-- |
| The owner's words | "have each of them had reddit research done as well? if not, we need that. we need that for all missions and collectibles and whatnot. grassroots info like trhat of reddit is inavaluable." |
| The measure | Entries with at least one note citing a thread, by kind: missions 61 of 200, activities 50 of 196, collectible sets 23 of 52, collectibles 9 of 36, trophies 11 of 55, challenges 2 of 80, operations 14 of 39. Lower still for vehicles, weapons, places and animals |
| What changes | Every operation, mission, collectible, set, activity, trophy and challenge with no such note is asked about. The list of gaps is made from the data, kept beside the questions, and made again at each knowledge run. The other kinds follow |
| The route | Unchanged. The relay only; a new chat for each list of 15 to 28 names; nothing about the owner or the project in a question; reddit.com is opened by nothing here |
| What is asked | For each name, what players report, each line with the thread's address, community, date, score, and whether the poster saw it. No story outcomes. "No thread found" rather than a guess |
| What a relayed line may become | A note at `anecdotal` and no higher, each thread its own source, reached by relay. Where players disagree the note says both. A find near a place is a note about the place, not about what the place holds |
| Nothing found | The entry gets no note and its page goes on saying none is documented. The name stays on the gap list for the next run |
| A guide author's list posted in a thread | Leads only. It is one author's table and it advertises a guide; it may confirm what another source already gave and may say where to look. It is not restated |
| Who writes what | The overseer asks, reads the answer in the page and writes the condensed record by hand. A helper that would have saved answers straight to files was refused by the app's safety check and was not tried another way. A researcher folds each record into notes with one ledger, and runs the seed bank before and after |
| A site's notice before its table | Decided in the same week and written into the research contract as rule 10: before a whole table is restated from one site, that site's notice on reuse is read and recorded. Batches that restate one site's table are held until the owner answers on the site whose notice asks to be asked first |

## D-086 · 2026-12-14 · The first Reddit round, and how the long lists are asked

The owner said to keep going with the sweep of D-085. The first round is
asked: every operation, mission, collectible, set, activity, trophy and
challenge that had no note citing a thread, in twenty chats.

| | |
| :-- | :-- |
| What came back | Something from players for 116 of 139 missions, 12 of 25 operations (5 more only named), 36 of 56 collectibles and sets, 114 of 146 activities, 23 of 44 trophies and 58 of 78 challenges. About 530 thread citations across twenty records. The relay declines the story trophies; those eleven stay on the gap list |
| Our labels | One answer matched a label's word and not the thing: an entry named for a wrestler drew lines about a neighbour's taunt. From now a list sends, with each label of ours, a few words on what the thing is, and asks for a match on that. A record marks a doubtful match and the folding researcher checks it against our own notes before writing |
| Links that arrive as chips | Some answers show a thread as a chip with no address. The format line now asks for each address written out. Where an answer still drops them, one follow-up in the same chat asks for the same lines with the addresses; a line that still has none is a lead |
| One player's table | A single guide to all seventy challenges supplied most of the "what it needs" lines. It is a guide author's list in a thread: a lead under D-085. It checks a requirement the Almanac holds and writes none |
| Counts from players | A count a player gives (hoops, scans, watches, fish, golds) checks ours and changes nothing. Where they differ it goes to the editor as a dispute candidate |
| The kinds still unasked | Long catalogues: 572 vehicles, 502 places, 427 tattoos, 237 animals, 197 people, 162 weapons, 88 regions, 74 makers, 67 controls, 61 cheats, 58 settings. Name by name that is about 110 chats, most of them empty |
| The rule for those | The owner left the stopping rule to the overseer. Asked by name: what players plausibly discuss as a single thing: unique weapons, standout and rare vehicles, legendary and rare animals, named strangers and side characters, towns and districts, safehouses, and shops with something to do. Asked by group: the rest, a class or a maker or a studio at a time, with the question "which of these do players single out, and for what". A grouped answer that singles an entry out becomes that entry's note; the others are marked asked-in-a-group on the gap list |
| When a kind stops | Two lists running in which fewer than one name in five draws a thread: the rest of that kind is asked by group only. Tattoos, makers and cheats are by group from the start |
| Folding | One researcher per kind, one run key per kind, as D-085. Nothing is folded by the overseer |

## D-087 · 2026-12-14 · The second Reddit round: what each long catalogue gave, and where by-name asking stops

Ten more chats under D-086: unique weapons (four), rare animals, contacts
and vendors, map regions, Standout vehicles (two) and one chat of group
questions for the kinds nobody discusses one by one.

| | |
| :-- | :-- |
| What came back | Unique weapons: 96 asked by name, something for 55, a row in one player's master list and nothing else for 14, nothing for 27. Rare animals: 10 of 19. Contacts and vendors: 19 of 29. Regions: 23 of 32. Standout vehicles: 20 of 44 items by name. Twenty group questions on cheats, settings, controls, tattoos, radio, television, apps, gangs, consumables, gear, ammunition, Heat, fuel, photo mode and selling vehicles: all twenty answered. About 320 thread citations in ten records |
| A master list is not a report | One player's list of every Standout vehicle and unique weapon supplied a row for dozens of names. From the third chat the question says so: a row in someone's list does not count, players describing getting or using the thing do. Such a row writes no note (D-085) |
| What draws nothing | Things only bought: shop-stocked weapon variants, birds on the rare list, Standout vehicles known only as a variant parked at a place. These went into one group question each and are not asked again by name |
| Standout vehicles stop here | Two by-name lists were the likeliest sixty of 266 and so passed the one-in-five test that D-086 set. The test that fits is the sets: asked whole, nine of 25 sets drew nothing and the others one or two vehicles. No third list. A Standout is asked by name later only when a relay for another kind names it |
| Animals | The 218 animals not on the rare list are not asked by name. Hunting decks, fish and the encyclopedia were answered as groups in the same chat |
| Makers | Not asked. A question about a fictional maker draws opinions on its cars, which the vehicle records hold |
| Removed posts and odd boards | A thread the relay marks removed, or gives with a malformed address, writes nothing. A thread on a board outside the game's own (a pet-bird board, a board for blind players, a car maker's board) is usable as a thread; the researcher says how many notes rest on such a thread alone |
| A modified console | One answer cited an unofficial patch running on a modified console. Not used: outside what the Almanac covers |
| Still to ask | Places below the region: hideouts, points of interest, safehouses, gyms and garages by name where they have something to do; shops and services by chain. Cast members with no role, by chapter |
| Folding | Weapons, animals, characters and regions are each with a researcher under their own run key. Vehicles and the group chat follow as researchers come free |

## D-088 · 2026-12-14 · The third Reddit round closes the sweep; the gate asks at every reader's own position; bylines; one site's cap

| | |
| :-- | :-- |
| Third round | Three more chats: thirty points of interest by name with eight group questions; safehouses, gyms and garages by name with fourteen group questions on shops and robbery targets; and about 150 cast members with no role, by the chapter they are met in. Ten of thirty landmarks, ten of twelve named places, eleven of fourteen groups and eighteen of the 150 names drew a thread. About 110 thread citations in three records |
| What that closes | Landmarks that are only something to scan drew nothing and are not asked again. No robbery site drew a thread of its own: players talk about the kind of job, so the notes go on the operation and nothing more is asked by site. The cast with no role came in at one name in eight, under the line D-086 set: closed. With this the sweep D-085 ordered is asked for every kind; from here Reddit is part of each knowledge run, by thread state and by new threads, as the run steps already say |
| The gate and the reader who has not started | The gate asked the question bank at four standard positions. A search page that prints a held name only to a reader who has not started, or whose limit is zero, passed it: three such pages were live. The gate now also asks the bank at each question's own position and fails on a leak or a missing answer there. Pass rates at own positions are printed and not held to the floor, which was set at the standard four |
| Bylines | A source's author printed on its page can read as a held one-word name. Two were found by sampling. The list of reviewed uses (tools/other-name-uses.json) belongs to the spoiler engineer from now, and every source author is swept against held names at thirteen positions, so the next one is found by the sweep and not by chance |
| Three entries that named a held gang | An open entry whose own name contains a name the reader may not yet see (a gang's farm, pistol and motorcycle) is a grading fault, not a fault of the rule: each takes its gang's grade and chapter, and note keys that spelled the name are renamed with redirects. An entry is held no longer than the name it would give away |
| One site's cap for pictures | The first batch of fan-site pictures takes 167 files of the game's interface art from one site whose terms ask for no high-volume collecting and are silent on a single picture. It stays within the cap of 300 already set, and nothing more is taken from that site without the overseer's word. The owner is told the number |

## D-089 · 2026-12-14 · A name we chose is changed before an entry is held for it; where the studio vehicle pictures come from; what a fold must show before it is applied

| | |
| :-- | :-- |
| Names that carry a held name | D-088 raised an open entry to the grade of the name its own name gives away. That is right where the name is the game's (a cameo, a credited role, a vehicle). Where the name is a label the Almanac or the guides chose, the cheaper fix is a neutral name: the key is renamed with a redirect, the entry goes back to its own grade, and the old name stays as an alias, which the rule holds with the name it carries. A neutral name may say no more than a note already open at that grade says |
| Notes below their entry | Raising a collectible set held seven general notes that only listed it. A set's name cannot be stood in for as a person's can, so a note linked to a held set is held whole. The build warns of it; the warning is read before a gate and each such note is either about the entry or the cause is removed |
| Source addresses that spell a held name | A source's key is made from its address and can spell a name. No link to a held source prints, so the key is seen only by a reader who already has it. Not a leak to close in a hurry: a build check and the smallest fix that removes it from the held page follow as their own order |
| Checklists in search | A checklist is held out of the re-ranker's window unless the question asks for the list, by a word of its title and either a list word or no word naming one of its lines. The frozen re-ranker is untouched. Approved as measured; it lands as its own order |
| The game's name in a question | Measured as a search rule: the game's own name, as a whole phrase at the start or end of a question, carries no meaning and is dropped. An earlier game's name is kept, because readers ask how this game compares |
| Coverage, counted strictly | The coverage map now counts an entry as held only on its own notes, not on mentions elsewhere, and matches by key. The older method's figure is kept beside it so the drop is read as the rule and not as lost data |
| A file reported by hash is frozen | A patch, ledger or diff reported to the overseer by hash is not rewritten without a new message. Files are written with plain line endings and hashed as written. The overseer compares the hash as its own step before applying, and reads the build's findings as well as its warnings |
| The studio vehicle pictures | Three fan sites carry one studio picture per vehicle on the same pale backdrop. They are copies: the same picture is the lead image on another site's own vehicle pages, with that site's badge. They are not taken from the copiers under any credit. They can come in only through the step the owner set for that site, credited to it, and that step waits for the owner's word on the number |
| What the wide search for vehicle pictures gave | About sixty sites read; 29 vehicles pictured; 542 at grade 0 and 40 graded without one |

## D-090 · 2026-12-18 · The vehicle pictures come from the one site that made them, at the owner's word; how a refusing site can be credited for a picture

| | |
| :-- | :-- |
| The owner's words | Told that 582 vehicles had no picture after the wide search, that the studio pictures on fan sites are copies of one site's own, and that the site's pages say all rights reserved: "yes go ahead, 582 it is then" |
| What was taken | The site's vehicle list page was opened once in the owner's browser by the overseer and scrolled to its end. The list shows one small picture per vehicle, 320 by 180, which is already within the picture policy's size. Those were captured as shown. No vehicle's own page was opened, and no script or fetch tool requested anything from the site |
| What it gave | 536 of the 582 entries matched a listed vehicle with a picture. 24 are listed without one and 22 are not listed. Sixteen are held back: fifteen are scenes from the game with people or places in frame, to be judged one by one under the picture policy, and one is damaged as served |
| The browser's own limit | The browser let the page save one file and then asked its user whether the site may save more. That question is the user's. It was not answered and not worked around; the pictures were captured from the page as displayed instead |
| The credit | Each picture credits the site by name and links the vehicle's page there, with the game named as its publisher's. This is the first credit to a site on the list of those that refuse automated reads (D-050) |
| The rule in the build | A picture may credit a refusing site only where the owner ruled on that site by name, and the row must say so (`owner_ruling`, the number of this decision). The build fails a row from such a site without it, and fails the field on any other row. The list of ruled sites has one entry and one home, beside the list of refusing sites. Notes and source links from refusing sites stay refused as before |
| What this does not cover | Other kinds of entry from the same site, and any other refusing site: each needs the owner's word again, with the number first |

## D-091 · 2026-12-18 · The home page becomes a front page in the manner of a wiki; Today moves into the reader's own section

| | |
| :-- | :-- |
| The owner's words | Shown the home page as a reader with no place set sees it: the present page is to become part of a personal section, and in its place something new, a broad overview in the manner of a wiki's main page |
| What the home page is now | One page for every reader, place set or not: a welcome with a search field and the edition's figures; a featured entry with its picture, changing each day; a few short notes under "Did you know"; the kinds of entry with their counts; the guides; what the last run changed and what players disagree about; how the Almanac grades what is known. D-021's first dock item is renamed Home |
| Where Today went | Unchanged in what it does, at its own address, inside the section the dock calls You, beside the reader's place and settings. A reader with no place set finds the invitation to set one there, and a short strip on the front page says the same |
| Options weighed | (a) Keep Today as home and add an overview page elsewhere: the first screen stays a prompt to set a place, which the owner asked to change. (b) Put the overview above Today on one page: long, and the personal feed would push the overview down for returning readers. (c) Two pages, the overview at home and Today under You: chosen |
| The featured entry and the daily notes | Chosen from the date, from what this reader may see: a picture that opens for them and notes they may read. Two readers at different places may see different features. Never a mission. The choice is one function of a date so the leak hunt can render every candidate at every position, not only today's |
| Rules that do not bend for it | Every name, picture and list on the front page comes through the visibility rule and the shared components; no third-party request; an empty box says why it is empty |

## D-092 · 2026-12-19 · Rulings made while the front page was built: what it may choose, how a guarded name is bounded, when "cannot be missed" is said, and a ranking rule measured and dropped

| | |
|---|---|
| The front page's choices (adds to D-091) | A featured entry needs a picture the reader may see, a summary, five notes they may read and two of them confirmed or reported; its three lines are confirmed first. A reader with a place set sees, on alternate days, something at or behind their chapter and something from everything visible. "Did you know" takes confirmed or reported notes from the editor's list and, for a placed reader, from what lies behind them; never a note that gives a code, a cheat, an exploit or a glitch, never an answer to a dispute, never a lead, and it names no real person. Disputes appear as three questions, not as blocks. One credit line sits under the tiles, and a held picture takes its credit with it. No feed, checklist rows or next-mission block: those are Today's |
| How the front page is tested | Every day the rotation reaches is rendered as printed and searched for leaks, not only the first fortnight, and the test fails unless every candidate entry and every candidate note is reached. A planted held name first printed on day 15 passed the first version of the test and fails this one |
| The guard on open names | An open name protects only a whole word, with an optional possessive or plural ending, in the redactor and in both leak hunts. Before, "Brian" protected the start of "Briana". The whole word is bounded by A to Z and digits today; the test fails the gate on any held name or alias that an open name cuts off at a letter of another alphabet (none in the data), and bounding the engine itself by any alphabet follows as its own change |
| "Cannot be missed" | Said only where a note tied to the entry says so in terms. A typed default says nothing: all 112 main missions carried one with no source behind it. That no list marks a mission is an absence, not a statement. Four side missions qualify today; the build will carry the state with the next schema change |
| Counting an entry as covered | A catalogue entry counts as held when every fact its kind's template asks for is sourced, whether on a note or on the entry. A note is an entry's own when the entry is named first, is the only one of its type on it, or is named in the note's key, or the note covers three entries or fewer |
| A ranking rule, measured and dropped | "A players' anecdotal note does not stand above a reported or confirmed note on the same entry, unless the question reads as a fault." On the package bank it lifted 76 rows and dropped 248. Many right answers are themselves a single player's report, because nothing else holds the number or the trick; two notes on one entry are about the same thing, which is not the same as one answering the question. Six questions where a player's note sits above the sourced answer stay on record as ranking faults |
| Bank expectations | A label is per question, so an answer that fits only one phrasing is not added; the phrasing gets its own question when the bank is next restructured. Two expectations were widened where the new note answers every phrasing |
| Pictures | GTABase has no place-by-place picture list, so the vehicles ruling (D-090) has no counterpart for places. The plain-backdrop vehicle pictures are most likely the game's own preview screen, not studio art as D-089 put it; the ruling stands. A site's corner mark is kept, never cropped. No frame led by a person, tied to a mission moment, or drawn on |
| A status raise is not only a label | Raising a lead to anecdotal shows the note to default readers, so it is tested with the question bank and the leak hunt like a new note |

## D-093 · 2026-12-19 · What changed in the engine while the Reddit folds were gated: names in any alphabet, a name inside a name, a tie at the edge of a cut

| | |
|---|---|
| Names are whole words in any alphabet | The redactor, the guard on open names and both leak hunts now bound a name by any letter or digit, not only A to Z. This replaces the line in D-092 that left the engine for later. No name in the data was cut wrongly before; the change closes the case before the data meets it |
| A picture on an entry whose name holds a held name | The build refused a picture when its entry's own name contained a held name ("Mamba GT" and a held animal). It now allows it where the pair is on a reviewed list, each row with its reason. The list is short, is read by a person, and a pair not on it still fails |
| A faster redactor, and what it was worth | The redactor looks names up by their first letters instead of trying each in turn. It is correct on every page the smoke test renders. The gate got about 2% faster: the redactor was never the slow part, the renders are |
| A link that put a mission's name on a note | One patch linked a note to a mission whose name a reader early in the story may not see, which would have named it beside the note. The link was dropped and the patch re-cut; the note stands without it |
| A tie at the edge of a cut | The search reads the first twenty results for the note that is a list's own ("aircraft list"), and puts it above the list. Results that tie are ordered by key, so when four new settings entries joined the results, the aircraft note moved from twentieth to twenty-first of a tie and lost its place for no reason a reader could name. The search now reads on through whatever ties with the twentieth. Options weighed: (a) give the note another ask so it scores higher: fixes one list and leaves the rest to break the same way; (b) read every result: a note far down that only shares the words could lead; (c) read through the tie: chosen |
| A note may not rest on a refusing site alone | Asked whether an activity's note could stand on GTABase's page alone: no. That site is read only at the owner's word and only for pictures (D-090). A second page is found, or no note is written and the gap is listed |
| "Cannot be missed", carried | Approved design for the next schema change: an entry may point at one note that says so. The build fails the pointer unless the note is tied to the entry, is reported or better, and is graded no higher than the entry. The line prints only through the visibility rule, and where it is withheld the entry's count of held notes already includes that note |

## D-094 · 2026-12-20 · A standing interface review; lists are sorted, by relevance unless the order is itself the information; accessibility waits

| | |
|---|---|
| What the owner found | The list of characters had a box to filter it and no way to order it: 127 names from A to Z, the two leads fifty-fifth and seventy-second. A sort existed on trophies and on lists with a price, added where someone had noticed. The gate tests that nothing spoils and that search answers; nothing in it asked whether a page has what a reader expects, and no session owned the question |
| A session whose only job is the interface | At the owner's word, on the overseer's own model at high effort: it walks every page as different readers, ranks what is missing by how many it stops and what it costs, designs and cuts the fixes, and writes the rules as statements a test can fail. It stops when two full walks in a row find nothing that blocks or slows a reader, and lists what remains with the reason it is not worth its cost |
| The systemic fix | Every interface rule a script can check becomes a case in the leak hunt's test file, so a new list without a sort fails the push check. The rest is a fixed walk repeated on each front-end change and each knowledge run, with a dated record |
| Sort by | One control on every list. Its default is relevance, at the owner's word, except where the order is itself what the reader came for: missions and chapters in story order, controls, settings and cheats grouped as the game's menus group them, trophies by grade, the glossary from A to Z, patches newest first, challenges in menu order. Relevance is offered in each of those too. The exceptions are the overseer's, reported to the owner, and kept in one table |
| What relevance is | How much there is to read about an entry from where the reader is: each note they may open counts one, shared between the entries of the same kind it names; a link counts a half, to ten; for a character, a story mission given counts three and any other mission one. Ties run A to Z. The weights are judgement; changing them to (2, 1), (4, 2) or (6, 2) keeps 28 to 30 of the first 30 |
| Why it is worked out in the page | An order is content. A score over all the data ranks by what is withheld: a Chapter 1 bartender with 27 notes, 8 of them open, stood 17th of 231 on all the data and 24th of 127 on what that reader may open. So every term is read through the visibility rule, a held note, mission or link counts nothing, and the test removes everything held and requires the same order |
| The billed cast | On that score alone a reader who has not started finds four of the publisher's billed cast last, because nothing about them is open yet. An authored fact, graded for everyone, records the publisher's own billing; those entries come first in that order, the rest by score. It replaces a rule that put the two leads first. Options weighed: leave them last (pure, and reads as broken); weight by role (60 of 231 have one, so it would rank the typed above the untyped) |
| The number on a card | A card printed every note an entry has, open or held, which allows the same inference as an order would. It now prints the notes this reader may open; the entry's own page goes on counting what is held |
| The chapter pickers | The two places a reader chooses a chapter offered "a later chapter" three times. Each button now carries its number; names ahead stay hidden. The five buttons already showed how many chapters there are |
| Accessibility | Deprioritised at the owner's word until the first iteration is built: not reviewed for, and not a constraint on a design. What exists is not removed. Two rules that are not accessibility stay: nothing scrolls sideways at 320 px, and nothing spoils |

## D-095 · 2026-12-20 · The site is worked on live: a push needs the quick check, and the question bank runs afterwards

| | |
|---|---|
| The owner's word | The Almanac is an early build of a hobby project, not a site with thousands of daily readers; the owner would sooner follow the work on the site itself than wait for batches |
| What changed | The full gate took 70 to 90 minutes, nearly all of it the question bank, and while it ran nothing else could be applied. A push now needs `python tools/check.py --quick`: the build with its evidence rules, script syntax, the leak hunt and the house rules. The full gate runs afterwards on the pushed commit, in a copy outside the working tree, and what it finds is fixed in the next push |
| What did not change | The leak hunt runs before every push: a spoiler shown to a reader cannot be taken back, and the owner reads the site with no place set. A change to search or to the store is asked the question bank before its push, since that is the thing the bank measures. The overseer still makes every commit; sessions deliver diffs and patches and do not edit the working tree, because a dozen of them share it |
| Options weighed | (a) Sessions commit and push their own work: fastest, and two diffs on one file collide. (b) Keep the full gate before each push: safe, and the owner waits hours for a sort control. (c) Quick check before, full gate after, one committer: chosen |
| Two notes that say where a code is, without giving it | Stay eligible for the front page's "Did you know". The `code` tag means a note states a code or a cheat |

## D-096 · 2026-12-20 · What the first night of live work settled: a page knows its edition, a billed place is a fact, the interface has a contract, the leak hunt runs in parts, and a missable says when it can be had

| | |
|---|---|
| A correction to D-095 | D-095 says the full gate's time was nearly all the question bank. Measured since: the leak hunt alone is about an hour in one process (about 31,000 renders, nearly all of the time spent hunting each page for held names, not rendering it). The quick check was therefore an hour, not minutes |
| The leak hunt runs in parts | `tools/smoke.js --shard i/n` and `--merge`; `tools/check.py` starts as many parts as the machine has cores less two, at most six, and fails if their renders do not add up to the merged count. Proved before use: the same renders and the same notes, line for line, in one process and in six, on three commits; a planted held name caught in exactly one part. Skipping pages that print the same at every position was measured (about 300 s saved in one process, almost nothing in parts) and refused: no coverage is cut. `--only` runs named cases alone, which is what a session runs before it sends a diff |
| A page knows its edition | A normal reload was serving a fresh script beside a cached one: a page made of two builds. The build now stamps every script and style address with the file's own digest and writes one digest of the site into `edition.json` and `index.html`; a page left open compares the two and changes its edition line to "New edition · Reload". Options weighed: one stamp for the whole build (every push re-downloads everything), a service worker (a second cache to get wrong), per-file digests (chosen). Rules E1 to E7 of `blueprint/05-interface-contract.md` |
| A billed place is a fact | D-094 put "the two leads first" in the Characters list by hand. The publisher's cast page lists eight in one order; each place is now a `billing` fact resting on a note, read through the visibility rule, and the list leads with them in that order. A place whose note is held bills nobody. One tier for all eight: the page gives an order, not a rank among them |
| The interface has a contract | `blueprint/05-interface-contract.md`: the rules a page keeps, each with its reason and its check (a named smoke case, a step of the walk, or "no check yet"), the review itself, and when it runs. Written by the interface reviewer, read and accepted by the overseer. The stopping rule is two passes in a row with nothing that blocks or slows a reader; by pass the count ran 25, 3, 1, 2 |
| A missable says when it can be had | Pass 3 found the first instruction a mid-game reader was given could not be followed: rows worded "gone once you start" a mission for things found only inside it. Every row with a cutoff was read against its note. A missable now carries a window: `before` (the default), `during` (had only inside the mission), `risk` (lost by what happens inside it). The build fails a `during` or `risk` without exactly one cutoff mission. Schema 8 to 10. Rule P9 of the contract: a sentence that tells the reader to act is checked against the note it rests on |
| Controls never repeat a label | The chapter pickers, then the chapter tabs, then the chapter chips on reference pages each printed several options named "A later chapter". Chapters carry their bare number in pickers and tabs; on reference pages the chapters past the reader's reach are one chip with one count (three chips had also told the size of each chapter ahead). A smoke case reads every tab row, chip row and select at five positions |
| Search tabs | Count what the reader may open; on a narrow screen the lesser tabs fold under "More" rather than scroll sideways |
| A guide named by the question leads | "How do I make money" opens the Money guide first. Measured on the seed bank at standard positions: identical before and after (340 of 352, 881 of 988) |
| Notes without a first-seen date | 64 were given the date of the run that first recorded them, never a guess at the source's date |
| The casino in the hotel | The entry made up as "Buckskin Casino" takes the one sourced name, Kowaachobee Hotel casino; the key stays and the old name is an alias. Where the Vice City Casino stands is a dispute between two fan guides, with a note for each side |
| Still owed | The full gate with the question banks has not been run on any commit of this night |

## D-097 · 2026-12-20 · A note says when it applies to its mission, an argument is not a step, and a row may not be calmer than its entry

| | |
|---|---|
| The fault | After D-096 the page before a closing mission still listed under "Do first" every note linked to that mission: steps, tactics for inside it, what follows it and plain background alike. A reader told to "do first" something that is done inside the mission, or that is only an argument, cannot follow the page |
| "Do first" by links | A closing page lists under "Do first" the notes that link its own mission and no earlier closing one; an earlier point's notes are one line, "Also before" that mission, with a count |
| A note says when it applies | A note may carry `window`: before, during, after or about (schema 10 to 11, column `claim.mission_window`). Unmarked, a note with an action reads as before. The page sorts by it: "Do first", "How to play it" inside "During this mission", "Good to know". The build refuses a warning, tip or strategy that links a closing mission and has neither a window nor an action, naming the note and what to set, and the patch tool refuses with the same line. 39 notes were marked by the play pages' reading and confirmed one by one by the editor against each note's full text; the interface reviewer read the same notes independently and the three differences were decided on the text |
| An argument is not a step | A disputed note never goes through windows. Each dispute prints once on a page, as its own card under "Good to know", and never under "Do first". Where one of its positions carries an action the reader can take at no cost if the other side is right, "Do first" has one line: the action, then that it is argued over, linked to the card. Options weighed: (a) a new field on the dispute naming the cautious step: a second place to say what a position's action already says; (b) the position's own action: chosen, and the editor set it on two disputes in the sources' terms |
| A row may not be calmer than its entry | A checklist row that says "not missable" over an entry whose own block says it can be lost was read as "probably done already". Four rows were made to agree with their entries. Where the record has only relayed reports and commenters who disagree on whether a failed chance returns, recovery reads "unknown", not "never": the standard already applied to the Chapter 1 errands |
| A long row of connected entries | More than twelve chips are in the order of the lists' shared relevance score, said once above the rows; a row with an order of its own keeps it |
| A find reads what is printed | A list's find reads the kind word a card prints, and a checklist row prints a weapon's or vehicle's class and a trophy's grade, so the word a reader sees is a word the find answers |
| Weapon facts | Price, magazine, ammunition, firing mode and when it can first be had are facts resting on notes (296 on 122 weapons). The four stat bars are held: the figures on record are two guide sites' readings, which differ on eight guns, and no note says they were read off the game's card. Two prices where one is nine tenths of the other are both given, with the statement that no page on record says which was charged |
| A correction to the bank rule | A patch that only sets facts is a change to search: the store puts each fact's label and value into the entry's search document. It is asked the seed bank before and after, like a patch that adds entries. Measured for the weapon facts: identical (340 of 352, 881 of 988) |
| The review's loops | A loop in the interface review runs over the whole of its ground, never a sample: both faults of the fifth pass were found by widening a loop the fourth had run on part of the rows |

## D-098 · 2026-12-20 · An element is named by its place, a long page says what is on it, and the leak hunt reads only where a name could be

The afternoon's rulings after D-097, taken while the site was worked on live (D-095).

| Question | Ruling |
| --- | --- |
| What an element's id may be built from | Its place on the page, never a key. A dispute card's id was built from the dispute's key, which spelled a held character's name into six early positions' pages; the quick check caught it before the push. The rule is P10 of the interface contract, with a leak hunt over every attribute of the closing pages |
| Where an argued question stands | Once, compact, on the earliest closing page its positions link, under "Good to know", and compact on Community. A compact card drops its positions only where it links to the question's own page; a card that cannot link (its address would spell a held name) prints them |
| A long page | A page of four or more sections has an "On this page" row, one component for every page, its buttons numbered by place. The front page is the exception: its first screen is the reader's place and what closes next. On Track and Catch up the row stands after the first section, which is what those pages lead with |
| A long run | A source's and a run's page, a note's related notes and a subject's page stop at a screenful or so and say how many more there are |
| What heads a source and a run | A source's title where the visibility rule prints it whole, the publisher otherwise, and the tab says the same; a title that is a placeholder is no title. A run is headed by its date, with its subjects on a line beneath and in the tab |
| A subject's entries | The button carries the subject to the list, which shows that subject's entries with its own chip row open and the other rows as they are on the plain list |
| Setup's counter | Three steps on every path. The total depended on answers that can still change, so the three "where are you" screens are one step |
| A list's title is search text | The shorter title for the unique-weapons checklist (UX-056) moved a search-order case and was backed out; the long title stays. A change to a list's title, alias or summary gets the search-order case as well as the seed bank before its push |
| The stat bars' heading | "Out of 10: the game's four bars, as guide sites read them"; where two sites differ no bar is drawn and the page says so |
| How the leak hunt is split | By route and reader position, from measured seconds per unit (tools/smoke-costs.json, generated). A unit missing from the file still runs. Proved line for line against the unsharded run on 31,181 renders, with a planted name caught in one shard |
| Which names the hunt reads for on a page | Only those whose key letters occur in the page (the held-name prefilter). Proved by a run that reads every name on every page and fails if a skipped pair matches: 17.64 million pairs, 16.72 million skipped, none matched. The check takes about nine minutes at six shards, from fourteen |
| The ten-minute target | Not chased by re-balancing: the first half landed at 676 s against 600 and was shipped as it stood, because the second half was the lever |
| The interface review's stopping rule | Two passes in a row with nothing that blocks or slows. Pass 8 was the first; the ground never read (mission sheet, closing bell, guides end to end) is read before the second. The SQL console's engine is not fetched by a reviewer without the owner's word |

## D-099 · 2026-12-20 · A review pass reads what a press opens, and a control keeps its reader's place

The eighth pass of the interface review was the first with nothing that blocks or slows a reader. The ninth read ground no pass had read (the closing bell, the mission sheet, the guides end to end, the console up to its button) and found eight things that slow, every one behind a press. The rulings that followed:

| Question | Ruling |
| --- | --- |
| What a pass reads | Pressed states as well as addresses: sheets, bells, answers, folds. A pass with a fault that slows in a pressed state is not clean, and the count of clean passes in a row went back to none. The stopping rule stays two clean passes |
| A toast and a sheet | No toast while a sheet is open: at phone width the toast lay over the closing bell's first answers and its Undo under "Done". The toast's words go to a line at the sheet's foot, and the bell carries its own undo beside "Done for now", above its rows |
| A sheet's start | A sheet opens at its first line, wherever the last one was left |
| A bell across several closing points | Grouped by the mission that closed each row, in story order, each group with its count and Catch up's answers for the whole group; past twelve rows the bell says how many and hands over to Catch up. The twelve counts rows, whatever the number of groups |
| "Missed" where no source says whether it returns | A pile and a tile of its own on Catch up, so "not sure or unanswered" counts only what is not answered. Thirty-three of sixty-four closing rows are of that kind |
| A control that is a link | A link may say where its reader lands (rule C6): "here" draws the same page again where the reader is, an id made from a section's place brings that heading to the top; Back returns to the old scroll. A chapter's kind tabs land "here"; an entry's "N more notes here" lands on its own group's heading. A link to another page says nothing and opens at the top |
| Controls that share a page | Each of a chapter's kind tabs and "Be more exact" keeps the other's choice; a sort choice in the address stays in "Sort by" and stays shown when the list cannot order by it at the moment |
| Held notes in a guide | Held notes that follow one another stand as one veil. Its count and reasons are the visibility rule's own answer for the run, and nothing else about the notes is printed; the sentence about the reader not having said where they are is printed once a page |
| The console before its engine | It names the worked example that is waiting. A table's first rows stand in a box that scrolls sideways, and at a narrow width a row is its key until opened |
| The console with its engine | Not read by a reviewer: fetching the engine is the site's one third-party request and waits for the owner's word |
| The fixture that set the check's floor | The name search answered a text without the name only after walking every entry; it asks first. Four minutes to seconds, same lines. With the split by route and the prefilter (D-098) the push check is about five minutes of hunt, from fourteen |

## D-100 · 2026-12-21 · A press shows that it was taken, and lands on what it added

The tenth pass was clean on every address the site can be opened at, for the second pass running, and all ten fixes of the ninth held. It was not a clean pass: five things that slow a reader and two cosmetic, every one found by a press. The pass also turned two of its findings into counts of their whole class: every address a page's own links write, and every link that stays on its page. The rulings:

| Question | Ruling |
| --- | --- |
| An answer for a whole group in the closing bell | The pressed answer is marked, the group says how many it holds are answered and how, and the bell's first line counts what is left. A second press changes the answer and shows the change. Catch up's own group answers are unchanged |
| A chapter's kind tab | Its first twenty notes and "Show 20 more", which keeps the reader where the new cards begin and keeps the number in the address. The tab still shows the kind's whole count. No find box: the shared one narrows a whole page and would be new machinery here, and "more" answers the rule on long runs |
| Where "more notes" lands | On the first note the press adds, by an id made from its place. A group that showed none lands on its heading. One convention for the entry page and Stuck, written by the shared list |
| What "N more notes here" opens on an entry | Its own group, named in the address by a fixed word for the kind of note, never by place (place shifts with the reader) and never by a key. The address for all notes still works |
| A link that stays on its page | Says where its reader lands, every one: the check reads them all. Search's kind tabs, its "See all" and its tag link are named as the three that mean the top |
| Restore from a backup | No question first. The page says what came in and what it replaced, by count and chapter number, and carries an undo that stays under the box for the visit. Into a browser with nothing set there is nothing to undo. A restore forgets the undo of the last move, which belonged to the profile it replaced |
| A toast inside setup | None after "Set my place": the step's Back is the undo. Outside setup the toast stays |
| A button's words | "Run setup" for a reader who has not run it; one note is "it" |
| The control loop at the outer positions | Read at the next pass with the browser pane in view: out of view it runs too slowly to finish |

## D-101 · 2026-12-21 · An answer about a closing holds only while the closing is behind the reader

The eleventh pass read every address clean for the third time and found all seven fixes of the tenth holding. It was not a clean pass: one thing, found in two halves. A reader who answered "missed" in the closing bell and then moved back kept the answers, and Today, Track and the front page stopped warning about things that could still be had.

| Question | Ruling |
| --- | --- |
| The bell's own undo | Takes back the answers given in that bell with the move, and its label counts them. An answer given before the bell opened is put back as it was |
| "Missed" or "not sure" on a thing whose closing mission is ahead again | Decided once, where a tracked thing's state is given, not at each undo: it reads as open everywhere that counts or lists open things, whichever press moved the reader back (an undo, the chapter picker, the mission picker, a restore). The row says so in one line |
| The stored answer | Kept. Passing the mission again brings it back and the bell does not ask twice. "Done" is never touched, since a thing can be got early; a thing with no closing mission is never touched |
| What a row ahead of its closing offers | Only what can be true there: done, and its undo. "Missed" and "not sure" are offered once the thing has closed |
| Who may edit the reader's-position script for this | The play pages, in the tick and progress functions only; nothing in the visibility rule |
| What a pass must read from now on | Every press that writes is undone by a loop, and the stored profile and Today's counts are compared before and after. The address half of the control loop moves out of the browser, which twice could not finish it without a window on screen |

## D-102 · 2026-12-21 · An undo takes back its own step and nothing the reader did after it

A loop that undoes every press that writes, built after the eleventh pass, found two undos that reached past their own step. One was of the leak kind: undoing a move wrote back the spoiler limit from before the move, over a limit the reader had lowered since, and pages then showed what the reader had asked to have held.

| Question | Ruling |
| --- | --- |
| The undo of a move and the spoiler limit | An undo of a move changes the limit and "how far ahead" only where the move itself changed them (finishing the story lifts both) and only while they still stand where the move left them. A limit the reader set after the move is theirs, in either direction |
| Who made the change | The overseer, in the two functions of the reader's-position script that take and restore the snapshot, without waiting for a diff: it was live and it was two lines. The check for it follows from the review as a case |
| The undo of a restore from backup | One step, like a move's: the reader's next write of any kind withdraws it. The line saying what was restored and what it replaced stays for the visit |
| An undo pressed after it was withdrawn | Says it did nothing and why |
| The first cut of the limit fix | Tested the two settings together, so a reader who changed one after finishing kept the lift on the other when the finish was undone. Found by the review within the hour; each setting is now judged on its own, and the case presses one setting alone as well as both (260 undos over seven kinds of move). A fix to the rule goes out with its case from now on, not ahead of it |

## D-103 · 2026-12-21 · What a reader peeked goes when the profile it was peeked under goes

The twelfth pass found that "Reset everything" kept what the reader had peeked in the visit, and so did a restore from backup: the peeks lived apart from the profile and only a reload emptied them. A loop that pressed every peek on the walked addresses, reset, and read every address again found 78 of 112 showing more than a fresh visit; with no peek pressed, none differed. Old behaviour, and the case that matters is a shared device.

| Question | Ruling |
| --- | --- |
| Reset and restore | Each empties the peeks before any page is drawn again. The undo of a restore is a restore, and empties them too |
| A limit lowered after a peek | Does not close the peek. The peek was the reader's own press on that scope for the visit, and "Hide again" stands beside it |
| How the fix went out | With its case, by the rule D-102 set: the case fails on the commit before and passes on the change |

## D-104 · 2026-12-21 · Another tab's reset or restore ends what this tab held of the profile it replaced

A tab follows the profile another tab of the same browser writes. When that tab reset the profile or restored one, this tab kept what it had peeked and the undo of its last move, and showed or applied them under the profile that replaced its own.

| Question | Ruling |
| --- | --- |
| How a tab tells a replacement from an ordinary change | A reset and a restore each write a mark into the stored profile, different every time. A tab that follows a change and finds the mark changed empties its peeks and its move's undo, and the pages drop their lines about the last move and the last restore |
| A tick, a star, a move or a limit in another tab | Changes no mark, and this tab's peeks stay: a reader with a guide in one tab and the tracker in another does not lose the guide's peeks at every tick |
| A tab still on the script from before the mark | Writes none, so its first write reads here as a replacement until it reloads. That holds more, not less, and is left |
| The backup text | Carries the mark; a restore writes a new one over it. A profile stored before the mark existed reads as unchanged until its first reset or restore |
| Who built it | The spoiler-rule engineer, who owns the reader's-position script, with a case that runs a real second context over the same storage; out in one commit with its case |

## D-105 · 2026-12-21 · A peek shows what it says it shows, and an answer that returns is seen to return

The twelfth pass's three cosmetic findings, and what a pass reads from here on.

| Question | Ruling |
| --- | --- |
| A later chapter's story missions, peeked | The peek opened a table whose every row still read "A later mission": a press that showed nothing. It now shows what every other peek shows: the names, each row marked "Peeked", the count line and "Hide again". The decision stays the visibility rule's, asked with the list's own scope; no name is in the page, the title or an attribute before the press or after "Hide again" |
| Earlier answers that return when their closing mission is passed again | The bell opens as it does for open things, with those rows and groups shown as answered and a line saying how many earlier answers stand again. Things all done still ring nothing |
| A bell of one thing | "Did you get it?" |
| What a pass reads | Everything a visit holds that an address does not is listed in the review's record (the stored profile's fields; and in the visit only, the peeks, the last move and its undo, the restore line, the open bell, a held row, the console's box, a toast's undo). A clean pass is one in which that list was read: by the undo loop, the reset loop, the comparison of a worked visit with a fresh load at seven endings, and two tabs by hand |

## D-106 · 2026-12-21 · What a visit holds goes with the profile it was held under

The thirteenth pass found an open closing bell outliving another tab's reset, and the console keeping its "I understand" and its last result across a reset. Both are the earlier ruling on peeks (D-103, D-104) met again in a place it had not been applied. The review listed everything a visit holds outside the stored profile, and each row of that list now names what ends it.

| What a visit holds | When the profile is replaced (a reset or a restore, in this tab or another) |
| --- | --- |
| The peeks; the last move and its undo; the restore line and its undo | Ended (D-103, D-104) |
| An open sheet: the closing bell, the backup text, the reset sheet | Closed before the page is drawn again, when another tab made the replacement. The bell named a mission and things the new profile may hold back, and its answers would be written into it |
| A standing toast and its undo | Cleared with the sheets: the undo of a tick would write the old answer into the new profile |
| A row held in place after a tick | Let go, so the list reads in the order a fresh visit gets |
| The console's "I understand", its result, its opened tables and the text in its box | Forgotten, in this tab and another; it asks again. The engine stays loaded |
| The mission picker, an opened fold, a find box, setup part-way | Nothing to end: each is drawn again by the rule from the address and the stored profile |
| An ordinary change from another tab (a tick, a star, a move, a limit) | Ends none of these |

The console's fault was found by reading: its engine is the site's one third-party fetch and a reviewer does not press it without the owner's word, so its case stands in for the press. A pass is clean when this list was read.

## D-107 · 2026-12-21 · A closed sheet keeps nothing, and the page is read for what it does not draw

Pressing the day's fix by hand, the review found that a closed sheet stayed in the page with its words, hidden, until another sheet opened: after a move back, or another tab's restore, the closed bell's markup still named a mission the reader's place now holds back. Nothing was drawn. The rule is that what is withheld is not in the page in any form.

| Question | Ruling |
| --- | --- |
| A closed sheet | Closing empties its title and body, after the sheet's own closing step has run. A closed sheet has no body to read or draw into |
| A toast that has gone | Already leaves nothing; read and confirmed |
| Whether anything else is in the page and not drawn | Asked once of the whole document, not of the sheet: at three positions over a worked walk, every text node not drawn, every attribute value, every field's value, the title and the history state were put to the rule's own tests. The closed sheet was the only member. Shut folds, labels for screen readers and a select's options are drawn by the views through the rule and hold nothing it would change. That reading is kept as a loop and run at each pass |
| A move by chapter that brings earlier answers back | Its toast says how many stand again and offers Catch up. Setup says nothing more: it has no line about the move and gets no new one |
| A bell of one thing, answered | "1 thing closed when you went past the mission. Answered." |

## D-108 · 2026-12-21 · A guard spares only what lies inside a protected name

An open name that contains a held one (a region whose name holds a held shop's one-word name) is protected, so the page prints the open name whole. The redactor dropped any held match that overlapped such a guard, which also let through a longer held name wrapped around the open one: two held bank branches named for an open region, and two held mission aliases. The leak hunt blanked protected spans before it looked, so it was blind in the same place. Nothing printed them to a reader: the only texts that spell the names are held exactly as long as the names are.

| Question | Ruling |
| --- | --- |
| What a guard spares | Only a held match that lies inside the protected name. A held name that wholly contains a protected span and is longer than it is redacted whole. A partial crossing stays as it was |
| The leak hunt | Reads the page a second time with protected names left in, for the held names whose spelling contains one, and counts a hit that wraps a protected span and is longer. Its first reading is unchanged, so nothing it found before can change |
| Open names that hold a held one | Lose nothing: the protected list is the same size at every position and each still prints whole |
| How it was found | By the review's reading of everything in a page against the rule's own tests: 395 of 397 held names changed inside a sentence, and the two that did not were followed up. A fault in the rule and in its own net, found before any text showed it |

## D-109 · 2026-12-21 · A second press where one was meant does nothing, and a refused save is said where the reader is

The fourteenth pass was clean. The fifteenth read the same pages by questions no pass had asked, and the first to find anything was "two presses where one was meant". A double click or double tap on "Mark done" marked two missions done, because the page drawn after the first press put the next "Mark done" under the pointer; in set-up, a double press on "I am playing" took "Chapter 3", drawn under it, and placed a new reader there. The page then opened a mission, or a chapter, the reader had not chosen. The rule was not at fault: the profile said what the page showed.

| Question | Ruling |
| --- | --- |
| A second press at the same place | After a press that changed what is drawn (an act, a form sent, a link the page handles itself), a second pointer press within half a second and about 24 px of the first does nothing, whatever stands there now: the next button, a sheet's button, a toast's undo. One guard where every press is heard, not a rule for each control |
| A press elsewhere in that time | Taken as before, so a reader ticking down a list quickly loses nothing |
| The keyboard | Not guarded: it has no place for a second control to be drawn under |
| When the browser refuses to store | The first refused write of a visit puts a notice where the reader is, once, and it stays until dismissed: the progress is not saved and will last until the page is closed, with a link to the page that explains it. Over an open sheet the same words stand at the sheet's foot. Before this only that one page said so, and set-up, a tick and "Mark done" all read as saved |
| What a clean pass is | The fixed list, and new questions, listed, that came back empty. A second reading of unchanged pages by the same list would be a replay |

## D-110 · 2026-12-21 · A page answers a typed name and a nonsense word alike

The fifteenth pass treated the address and the find box as inputs. Every find box and the search heading printed the reader's typed words back through the redactor, so a typed held name came back as its stand-in ("None match a character you have not met") where a nonsense word came back as itself: a guess was confirmed, with the kind of thing it named and sometimes its chapter. The reader has to type the name, so no page showed it unasked; it is the harm the search ruling of round twenty-two names, telling the reader the name is real.

| Question | Ruling |
| --- | --- |
| The reader's own find or search words, printed back | As typed, escaped and never redacted, by one function every such line uses. A real name and a nonsense word read the same. The words already stood in the box and the tab title |
| The leak hunt | Allows the reader's typed words only where that function prints them, in the box, in the address and in the tab title, and hunts them everywhere else on the page. Before, it set them aside over the whole page, which was wider |
| What a list's find matches | The text after the rule, not the raw data: a held name inside an open card's summary or alias matches nothing, an open name, an open alias and any ordinary word match as before. Built on top of this change, with honest finds in its case |
| A search for a held name | The existing rule (a note whose only match is a held name is not listed) is extended to held mission titles of several words and to held trophies, with the question bank before its push. One-word titles are ordinary words and stay out; makes of vehicle and weapon stay out |
| An address naming a property every object has | Gets the page an unknown name gets, not an error |

## D-111 · 2026-12-21 · A stored place is one the page could have written, and stored progress follows a renamed key

The fifteenth pass put a stored profile and a backup to the page as inputs: an old one, a broken one, one made by hand.

| Question | Ruling |
| --- | --- |
| A place whose chapter and last mission disagree | Cannot be made by any control; a backup edited by hand could say Chapter 1 with a last mission late in the story, and the page then said Chapter 1 while the rule opened what that mission opens. On load and on restore the place is settled to a pair the page could have written, and where the two disagree the earlier place wins: when unsure, hold more. A last mission that is not a story mission is dropped. A finish that settles to a place in the story does not keep the limits a finish lifts |
| Progress stored under a key that was renamed | Addresses and the last mission already followed the redirect table; ticks, saved notes and notes kept off Today did not, so an answer given before a rename read as unanswered. On load and on restore each is carried to the key it resolves to. Where both keys hold an answer the current key's stays. A key that resolves to nothing is kept as stored, since it is the reader's, and is not counted or listed as a note. The carry is held in memory and written at the reader's next write, never as a write on load |
| A backup wrapped by a mail program | White space inside a backup's text is removed before it is read |
| Text that is not a backup | An object with none of the profile's fields is refused, saying it is not an Almanac backup and that nothing was changed. Before, any object was taken as a profile and the reader's progress replaced |
| The rule in a sentence | The gate now writes every held name and alias into a sentence at each of its twelve positions and fails if one prints whole, and every protected name must print unchanged. Before, the gate read three positions and the review's own loop read the rest |
