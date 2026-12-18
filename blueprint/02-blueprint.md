# 02 · Blueprint

What is being built, and in what order. This is the synthesis of three concept
proposals written in parallel (product and information architecture, data
architecture, experience design), ruled on by the overseer. Where the
proposals disagreed, the ruling and its reason are in
[`DECISIONS.md`](../DECISIONS.md); this file states the outcome.

Read [`00-framing.md`](00-framing.md) for why, and
[`01-research-contract.md`](01-research-contract.md) for the standard of proof.

---

## 1. The product in one paragraph

The Almanac knows where you are in the game and how much you want to know.
You tell it once: which chapter, the last main mission you finished, how much
story you are willing to see, which console. From then on every page is
arranged around that position. It shows what matters now, what is about to
close for good, and what you already missed and whether it can be recovered.
Every statement on every page is a **claim** with a status, sources and
dates, so you always know how far to trust it.

Five principles carry every later choice:

1. **Position first.** The same knowledge base reads differently at hour zero
   and hour sixty. Nothing needs an account; position lives in the browser.
2. **Never hide silently.** Anything withheld (spoiler, evidence floor,
   horizon) is counted and named by reason, with a way to look.
3. **Quiet when confident, loud when not.** A confirmed fact reads as plain
   text with a small mark. A disputed or stale one takes up space.
4. **Community knowledge is first class, and labelled.** Grassroots findings
   get their own section and their own honest status. Heat (how much a thing
   is talked about) is never confused with truth.
5. **The record keeps its history.** Patched and debunked claims stay,
   marked. Every re-check is logged.

## 2. The player's position

Stored in `localStorage` under `vca-profile` as one JSON object, versioned.

| Field | Values | Default |
| :-- | :-- | :-- |
| `stage` | `before` (not started) · `playing` · `finished` | `playing` once a chapter is picked |
| `chapter` | 1–5 | 1 |
| `bookmark` | key of the last main mission completed, or none | none |
| `ceiling` | spoiler grade 0–3 the reader accepts | 1 |
| `horizon` | `chapter` (this chapter only) · `next` (through the next) · `all` | `next` |
| `floor` | lowest status shown open: `reported` · `anecdotal` · `lead` | `anecdotal` |
| `platform` | `ps5` · `xbox` | `ps5` |
| `lenses` | any of beginner, casual, optimiser, completionist, curious | none |
| `theme` | `dark` · `light` · `system` | `dark` |
| `ticks` | checklist item key → `done` / `missed` / `unsure` | empty |
| `stars` | claim keys the reader saved | empty |
| `seenRun` | newest research run the reader has seen | none |
| `lastVisit` | date | none |

Lenses reorder and highlight. They never remove anything.

### The visibility rule

A claim or entry is shown open when all three hold:

- its spoiler grade is at or below the ceiling, **or** the story has passed
  the point where it stops being a spoiler: an editor has said when
  (`spoils_until`), or every story mission the claim is about is already
  behind the reader. A chapter window alone does not expire a spoiler;
- it falls inside the horizon. Grade 0 content ignores the horizon: pure
  mechanics are never "too far ahead";
- its status is at or above the evidence floor. Disputed, patched and
  debunked claims always pass the floor, because hiding a correction is
  worse than showing a weak claim.

Names are graded as well as statements. A mission or chapter that belongs to
a later chapter than the reader's counts as grade 2 whatever it was given,
and a later chapter is printed as its number without its title. A side or
stranger mission outside the story order is not a story beat and keeps its
own grade (D-045): a reader at the middle setting sees its name inside the
horizon. Another exception is a point of no return in the reader's own
chapter, which is always named: the reader has to recognise it to act. Checklist rows and
source headlines are graded by the same rule.

Anything that fails is replaced by a **veil line** that says how many items
are withheld and why ("3 held back: story spoilers", "5 leads below your
evidence floor"). A veil can be opened in place for that visit. What a veil
withholds is not in the page in any form until then, and a veiled entry is
never a link, because its address would name it. Links shared between
people never carry a spoiler level.

**Instruction before reason.** Many warnings are safe to act on long before
their reason is safe to read ("make a manual save before this mission"
against "because a character leaves"). A claim may carry an `action` with its
own lower spoiler grade. When the claim is veiled but the action is not, the
action shows alone.

## 3. Pages

Hash routes. Every page survives a reload and can be linked to.

| Route | Page |
| :-- | :-- |
| `#/` | **The front page.** A wiki-style overview for every reader, leaning toward their place (D-091) |
| `#/today` | **Today.** The page built around the player's position |
| `#/start` | Setup: five short screens, each skippable |
| `#/me` | Position, spoiler and evidence settings, lenses, export and reset |
| `#/before` · `#/before/<mission>` | **Point of no return** assistant |
| `#/catch-up` | **Catch-up audit** for someone joining mid-playthrough |
| `#/chapter/<n>` | One chapter: missions in order, cutoffs, what opens and closes |
| `#/browse` | The index: every domain and entity type |
| `#/browse/<type>` | All entries of one type, with facets |
| `#/e/<type>/<slug>` | One entry: header, facts, its claims, relations |
| `#/c/<claim>` | One claim in full: evidence, history, dispute, patch effects |
| `#/topic/<domain>` | Everything in one research domain |
| `#/guides` · `#/guides/<slug>` | Guides assembled from claims |
| `#/track` · `#/track/<list>` | Checklists and progress |
| `#/pulse` | The community layer: discoveries, debates, myths, sentiment |
| `#/disputes` · `#/disputes/<key>` | Open questions, both sides, what would settle each |
| `#/changes` · `#/changes/<run>` | What each research run added, changed and re-checked |
| `#/patches` | Game updates and which claims each one touched |
| `#/search?q=` | Search across claims, entries, guides and sources |
| `#/sources` · `#/sources/<key>` | Every source, its tier and what rests on it |
| `#/lab` | The database: schema browser and SQL console |
| `#/about` · `#/about/method` | What this is, how it is sourced, how to correct it |
| `#/glossary` | Terms |

Navigation is a bottom dock on phones, a left rail from 960px:
**Home · Browse · Search · Track · You**. Search sits in the centre. "You"
is a tile showing chapter and spoiler ceiling. It is the reader's own
section: it opens Today once a place is set, and place and settings before
that. Today (`#/today`), place and settings (`#/me`) and setup (`#/start`)
all light it, and the first two share a two-link switch at the top (D-091).
Pulse, Guides and Changes are first-row destinations on Today and Browse.

## 4. Signature behaviours

**The front page.** One page for everyone, in the manner of a wiki's main
page. In order: a welcome band (heading, two sentences, a search field,
the edition's figures and date, and the reader's place as one line with
one figure from Today); the quick row; the kinds of entry as even tiles,
each with a picture or its icon, the pictures' credits on one line under
the grid; a featured entry (picture, name, summary, three notes as plain
lines) beside four "Did you know" notes; up to six guides beside the
latest research run and three open disputes as question links; and how
the Almanac grades what it knows. One column on a phone, two from about
900px. The feature, the notes and the pictures rotate by the date, through
one function, and each passes the visibility rule for this reader. Where a
place is set the feature alternates by day between what is at or behind
it and everything the reader may see, and "Did you know" prefers what is
behind it; the reader's console decides which platform notes can appear,
and the reader's lenses order the kinds. "Did you know" never gives a code,
a cheat, an exploit or a glitch. No feed, no checklist rows and no next
mission: those stay on Today (D-091).

**Today.** Nameplate and edition line, then the position line. Three figures:
missables still open in this chapter, cutoffs ahead, notes changed since the
last visit. If a point of no return is next, its panel. Then: what matters
where you are (highest-impact visible claims for the chapter and lenses),
fresh from the community, changed since you last looked, guides for this
stage. A reader who has not set a position gets a short Today with a
"Set your place" prompt and the spoiler-free essentials.

**Setting a position.** The chapter is the position. Setup then asks one
question per point of no return in that chapter ("Have you started Tourist
Trap?"). A mission-by-mission stepper is there for readers who want to be
exact; mission names ahead are revealed one at a time.

**Mark done.** The reader advances the bookmark one main mission at a time
from Today or the chapter page. The move can be undone, and not only for a
few seconds.

**Relevant now.** Today does not list everything that may be shown. It ranks
by the reader's position: claims about this chapter first, claims with no
chapter after, claims whose window has closed not at all. "Got it" dismisses
a claim so the list refills.

**Closing bell.** When the bookmark crosses a cutoff, a sheet lists the
tracked items that just closed and asks of each: Done · Missed · Not sure.
Nothing is assumed.

**Point of no return assistant.** For the next cutoff mission: *Do first*
(always starts with "make a manual save in a new slot", and only ever lists
confirmed or reported claims), *Still open* (the reader's unticked missables),
*What carries over* (money, weapons, vehicles, clothing: a table with a
status per row, because this is where sources disagree most), then "I'm past
it", which advances the position and can be undone for a few seconds.

**Catch-up audit.** For a reader who starts using the Almanac forty hours in.
Everything that closed before their bookmark, sorted into four piles: still
open but closing soon; missed and recoverable (with how); missed for good;
not sure. The last pile exists because "I don't remember" is an honest
answer.

**Claim card.** Status mark and word, the kind, the text, then one line of
provenance: best source with its tier stamp, first seen, last checked, a
freshness gauge. Tapping opens evidence: every source with stance, how it was
accessed (read, snippet, relay), and the check history. Per status:

| Status | Treatment |
| :-- | :-- |
| confirmed | Plain. A small full mark. No colour block |
| reported | Plain, with the source count visible |
| anecdotal | A tinted spine and the words "community report" |
| lead | Collapsed by default, under "Unverified leads. Help check these" |
| disputed | Rendered as a dispute: both positions, who holds each, what would settle it |
| patched | Struck through in summary, with the patch and date; the old text stays readable |
| debunked | Says what is false and what is true instead |

**Freshness.** Each claim kind has a shelf life: exploits, bugs and
strategies 10 days; tips, mechanics, recommendations and sentiment 30;
facts and the rest 90. A claim of a kind that patches plausibly change, last
checked before the newest game update, is marked "not re-checked since the
last patch" whatever its age. A fresh claim shows only its date. Age is
measured against the reader's real date, so the Almanac shows its own
staleness if nobody refreshes it.

**Pulse.** Four shelves: discoveries (hidden features and tips that started
in the community), debates (disputes and split opinion), myths (debunked and
patched things still being repeated), and mood (sentiment claims). Each card
says where it came from, when, and whether an outlet has since confirmed it.

## 5. Data

The full design is [`db/schema.sql`](../db/schema.sql) and the build's
README. In outline:

- **Authoring files** under `data/` are JSON, one set per research domain:
  sources, entities, claims; plus disputes, guides, checklists, research runs
  and vocabularies. Humans and agents edit these. They diff cleanly.
- **`tools/build.py`** (standard library only) loads them into an in-memory
  SQLite database built from `db/schema.sql`: about a hundred strict tables,
  an entity supertype with typed subtypes, lookup tables for every
  vocabulary, claims joined to sources, entities, tags and audiences, a
  check history, disputes, patch effects, guides and checklists.
- The schema's own `chk_` views must return no rows or the build fails.
  `warn_` views are reported.
- The build writes **`js/kb.js`**, a deterministic export of every table as
  columns and rows, and **`js/kb-schema.js`**, the table definitions. Both
  are committed. No binary database is committed.
- The site reads `js/kb.js` directly. On `#/lab` it loads SQLite compiled to
  WebAssembly, recreates the same tables from the same export, and lets the
  reader query them.
- Natural keys (`mission:tourist-trap`, `economy.family-savings-cap`) are
  the only public identity: routes, saved progress and redirects use them.
  Integer ids are reassigned on every build.

**Research runs.** A run is dated and named. Re-checking a claim appends a
row to its check history with an outcome (still holds, strengthened,
weakened, changed, patched, debunked, could not check). "Last checked" is
the newest of those. The Changes page is a view over this history.

## 6. Look and feel

**Identity.** A pocket annual printed for the night shift: a paper almanac's
structure (nameplate, edition line, tables, margins) in a dark, warm palette.
No game art as decoration, no console brand colours. The publisher's own
images appear only as one credited picture in an entry's header, to identify
it ([`04-images.md`](04-images.md)).

- **Certainty is drawn as moon phases.** Full for confirmed, gibbous for
  reported, half for anecdotal, a dashed crescent for a lead, split for
  disputed, banded for patched, crossed for debunked. The mark is always
  paired with the word.
- **Status colours mean certainty and nothing else.** The neon accent means
  "you": your position, your progress, your next cutoff.
- **Source tiers are ink stamps**: solid for tier 1 down to dotted for tier 5.
- **The veil** is diagonal hatching. **Freshness** is a three-bar gauge.
- **Protagonists** are monograms, J and L.
- **Type.** Four roles: a display serif for headings and figures, a
  hyperlegible sans for reading (17px body, claims a size up), a mono for
  dates and data, a condensed face for small signage plates. The families
  are Fraunces, Atkinson Hyperlegible Next and Mono, and Big Shoulders, all
  under the SIL Open Font License and served from `assets/fonts/` (D-039),
  so the page makes no third-party request. A system font stack stands
  behind each one and shows if a file does not arrive.
- **Themes.** Dark by default, light, or match the system. Tokens are in
  `css/app.css`; both themes meet WCAG AA for text.
- **Motion** is short (160–220ms), never loops, and is off under
  reduced-motion.

**Layout rules, learned from the first mock.** The concept mock overflowed
sideways at 375px. So:

- Nothing may cause horizontal scroll at 320px. The gate checks this in a
  browser before any release.
- Every grid child sets `min-width: 0`. Long strings wrap
  (`overflow-wrap: anywhere`).
- Two-column comparisons (disputes) sit side by side from 520px and stack
  below it.
- The dock is `position: fixed`, full width, with safe-area padding, and its
  five cells are equal fractions.

**Controls.** Button prompts are original monochrome keycap glyphs, switched
by the platform setting.

## 7. Front-end architecture

No framework, no bundler. Plain scripts loaded in order from `index.html`.

| File | Job |
| :-- | :-- |
| `index.html` | Shell: nameplate, dock, the outlet, the inline icon sprite |
| `css/app.css` | Tokens, base, components, pages |
| `js/kb.js` · `js/kb-schema.js` | Generated data. Never edited by hand |
| `js/store.js` | Turns exported tables into objects and indexes; lookups by key |
| `js/profile.js` | The profile, the visibility rule, freshness, ticks and stars |
| `js/ui.js` | Escaping, icons, and every shared component as a function returning HTML |
| `js/views-*.js` | One file per group of pages; each registers routes |
| `js/app.js` | Router, shell wiring, sheets, event delegation, boot |
| `js/lab.js` | The SQL console; loads the WebAssembly engine on demand |

Rules:

- Views return HTML strings; all user-visible data passes through one escape
  function. Events are delegated from the document by `data-act`.
- The visibility rule has exactly one implementation, in `profile.js`. No
  view filters by spoiler or status on its own.
- A view that withholds anything must render the veil line it gets back from
  the same call. There is no API that filters without counting.
- Routes resolve natural keys through redirect tables, so renamed entries
  keep working.
- The page works from `file://` except the SQL console, which says why.
- Third-party requests: none by default. The WebAssembly SQL engine is
  fetched from a public CDN only when the reader presses the button on the
  lab page that says so.
- A page is linked from navigation only once it has content. A count of
  zero reads "none documented yet".

## 8. Scope

**Version 1 (this build).** Everything in the route table above; setup;
position-aware Today; point of no return assistant; closing bell; catch-up
audit; checklists with progress; guides; pulse; disputes; changes; patches;
search; sources; the SQL lab; export and import of the profile as a file or
text; issue templates for corrections.

**Content that version 1 depends on.** Missables with a cutoff and a recovery
value; checklists (missables per chapter, trophies, unique weapons,
collectible sets, completion); eight guides (before you start, leaving
chapter 1, money, hidden controls, stat training, heat and Criminal Profile,
before the finale, after the credits); a stated question and "what would
settle it" for every dispute; safe-to-show actions on the warnings that
matter most. Without these the position-aware pages are empty frames.

**Next.** Installable offline copy. Share-a-position links. Left-handed dock.
Personal "you are here" marks on weapon and vehicle ladders. An interactive map layer (needs original cartography; no game map art).

**Later.** Online mode and PC, when they exist. Languages other than English.

## 9. The gate

`python tools/check.py` must pass before anything is pushed. It runs the
build in check mode (schema integrity, `chk_` views, generated files up to
date), lints the scripts and markup for the house rules (no unescaped
interpolation of data, no personal details, no absolute local paths), and
verifies every route in the table renders. A browser pass at 320, 375 and
1280 wide, in both themes, is part of a release and is recorded.

## 10. Keeping it current

A knowledge run is: pick up the open leads and the stalest claims; re-check
them against sources, with the community layer relayed and dated; append
check rows; add what is new; rebuild; read the Changes page as the run's own
report. The procedure is written down in `CLAUDE.md` so that a later run
starts from the method and not from memory.
