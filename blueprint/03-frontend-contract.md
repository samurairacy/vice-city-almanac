# 03 · Front-end contract

The interface between the files in `js/`. Several people build these files at
the same time, so the names and shapes here are fixed. If something here is
wrong or missing, raise it with the overseer; do not work around it locally.

Read [`02-blueprint.md`](02-blueprint.md) first.

What a page owes its reader, with the check that stands behind each rule, and the review that keeps it so are
in [`05-interface-contract.md`](05-interface-contract.md). Read it before adding or changing a page, a list or a control.

## Ground rules

- Plain scripts, loaded in this order by `index.html`, each an IIFE that adds
  to one global, `window.VCA`:
  `kb.js`, `store.js`, `profile.js`, `ui.js`, `views-home.js`,
  `views-play.js`, `views-ref.js`, `views-search.js`, `views-know.js`,
  `lab.js`, `app.js`.
- No framework, no modules, no build step, no dependencies. ES2020 is fine.
- Generated, never edited by hand: `js/kb.js`, `js/kb-schema.js`,
  `js/kb-index.js`, `js/kb-rank.js` and `edition.json` (all written by
  `tools/build.py`; `--check` fails a stale one). In `index.html` the build
  writes three kinds of value and nothing else: the `?v=` stamp on every
  script and style address, the `vca-file` addresses and the `vca-edition`
  digest.
- **One build a page.** Every script and style address in `index.html`
  carries the first eight hex digits of that file's own sha1
  (`js/ui.js?v=1a2b3c4d`), so a changed file has a new address and a browser
  cannot pair an old copy of it with a new neighbour; an unchanged file keeps
  its address. A file the page asks for later (`js/kb-index.js`,
  `js/kb-rank.js`, `js/kb-schema.js`) is named with its stamp in a
  `<meta name="vca-file">` tag and asked for through `VCA.stamped(path)`
  (js/store.js), which gives the bare path where there is no page. Tools
  that read the script tags drop the query.
- Views return **HTML strings**. Every piece of data that reaches HTML goes
  through `VCA.ui.esc()`. Component functions escape their own inputs, so a
  view passes raw values to components and escapes only what it writes itself.
- No inline event handlers. Interactive elements carry `data-act="name"` and
  optional `data-*` arguments; handlers are registered with `VCA.act()`.
- Links are ordinary `<a href="#/...">`. Never build a route by hand: use
  `VCA.ui.href`.
- No view filters by spoiler grade, horizon or status. Lists of claims and
  entities go through `VCA.vis` (or the list components, which call it), and
  the veil line that comes back must be rendered.
- Dates in data are ISO `YYYY-MM-DD` strings. Format only with `VCA.ui.date`.
- Nothing may scroll sideways at 320px wide.
- **Withheld content is never in the page.** A veil renders a count and a
  reason, nothing else: no hidden element, no `<details>` holding the text,
  no title attribute. Peeking redraws with the content. A veiled entity is
  never a link: its address would name it.
- Other event hooks: `data-change="name"` (change), `data-input="name"`
  (input) and `<form data-submit="name">` dispatch to the same `VCA.act`
  registry. Facet chips write their state to the address query
  (`VCA.setQuery`), and a view reads it from the handler's `query`.
- Built-in acts (app.js): `peek`, `tick`, `star`, `facet`, `find-text`, `theme`, `back`,
  `copy`, `sheet-close`, `toast-undo`, `edition-reload`. A view may register `sheet-redraw`
  to redraw the open sheet after a tick or peek inside it.
- Shell bindings: any element with `data-bind="you-chapter | you-ceiling |
  edition | data-as-of"` gets its text from app.js; `data-bind-label="you-label"`
  gets an aria-label.

## Keys

Public identity is the natural key, never the integer id.

| Thing | Key | Example |
| :-- | :-- | :-- |
| claim | `<domain>.<slug>` | `economy.family-savings-cap` |
| entity | `<type>:<slug>` | `mission:tourist-trap` |
| source | short slug | `powerpyx-missables` |
| dispute | `dispute.<slug>` | `dispute.wardrobe-carryover` |
| guide, checklist | slug | `before-you-start` |
| checklist item | `<checklist>/<item>` | `ch1-missables/shirleys-rum` |
| run | slug | `run-2026-12-06-r1` |

## `VCA.store` (js/store.js)

Reads `window.VCA_KB` once and exposes objects. Objects are plain, frozen in
spirit (do not mutate), and cross-reference each other **by key**.

```
store.meta                → { dataAsOf, schemaVersion, digest, counts:{claims,entities,sources,...} }
store.label(table, code)  → display label from a lookup table ('claim_status','confirmed') → 'Confirmed'
store.lookup(table)       → rows of a lookup table in sort order [{code,label,note,...}]

store.claim(key)          → Claim | null        (follows redirects)
store.claims(filter?)     → Claim[]              filter: {domain, kind, status, tag, entity, audience, dispute}
store.entity(key)         → Entity | null        (follows redirects)
store.entities(type?)     → Entity[]             sorted by name; missions by story order
store.source(key)         → Source | null
store.sources()           → Source[]
store.dispute(key)        → Dispute | null
store.disputes()          → Dispute[]
store.guide(key) / store.guides()
store.checklist(key) / store.checklists()
store.run(key) / store.runs()                    newest first
store.patches()           → Entity[] of type patch, newest first
store.latestPatch()       → Entity | null
store.chapters()          → Entity[] (5), in order
store.missions(chapterNumber?) → Entity[] main missions in story order
store.cutoffs()           → Entity[] missions that are points of no return, in story order
store.tags()              → [{key,label,count}]
store.domains()           → [{code,label,count}]
store.types()             → [{code,label,count}]   entity types that have entries
store.search(q, {limit})  → [{kind:'claim'|'entity'|'guide'|'source'|'dispute', key, score}]
store.why(claim)          → one sentence: why the claim has the status it has, from its evidence
store.evidence(claim)     → { t1, t2, t3, t4, t5, read, relayed, against }   independent voices per tier

VCA.href(kind, key, query?) → the address of a thing. kind: claim | entity | source | dispute | guide |
                              checklist | run | chapter | type | topic | before | tag | search | page
```

**Claim**

```
{ key, domain, text, detail, kind, status, spoiler, chapterFrom, chapterTo,
  platform, impact, firstSeen, lastChecked, version,
  action, actionSpoiler, spoilsUntilChapter, spoilsUntilMission,
  dispute,                       // dispute key or null
  tags: [key], audiences: [code], entities: [entityKey],
  sources: [{ source: sourceKey, stance: 'supports'|'contradicts'|'mentions', access, note }],
  checks:  [{ run, on, outcome, status, note }],          // oldest first
  patchEffects: [{ patch: entityKey, effect, note }],
  related: [{ type, claim: claimKey }],
  bestTier,                      // lowest tier number among supporting sources
  supportCount, contradictCount,
  community,                     // true when its support is tier 3 only
  heat }                         // largest community score among its sources, or 0
```

**Entity**

```
{ key, type, slug, name, summary, spoiler, chapter, domain, isStub,
  aliases: [string],
  sub: { ...columns of its subtype table, with ids turned into keys },
  facts: [{ attribute, label, value, unit, claim }],
  levels: [{ ordinal, name, threshold, effect }],
  missable: { recovery, recoverHow, stakes, replaceableBy, cutoff: missionKey|null, cutoffChapter, claim, note } | null,
  notMissable: claimKey | null,   // schema 8: authored missable {"never": claimKey}; the note that says it cannot be missed
      // recovery: never | later-chapter | post-story | reload-only | unknown
      // stakes:   trophy | completion | reward | story | none | unknown   (what is lost if missed)
  out: [{ relation, label, to: entityKey, claim }],
  in:  [{ relation, label, from: entityKey, claim }],
  claims: [claimKey],            // claims that mention it, strongest first
  sources: [sourceKey] }
```

Type-specific extras live in `sub`, for example a mission has
`sub.storyOrder`, `sub.kind`, `sub.isPointOfNoReturn`; a control has
`sub.bindings: [{platform, input, note}]`; a setting has `sub.menuPath`,
`sub.defaultValue`, `sub.options: []`, `sub.recommendations: [{audience,
value, why, claim}]`; a cheat has `sub.inputs: [{platform, input}]`; a patch
has `sub.releasedOn`, `sub.highlights: []`.

A location has `sub.kind`, `sub.region`, `sub.services: []` and, where it is
a place with things to take, `sub.valuables`: rows in the order a guide walks
them, each `{ ordinal, item, label, where, opensBy, code, codeVaries,
codeClue, valueLow, valueHigh, isKey, claim }`. `item` is an entity key or
null (then `label` names the thing); `opensBy` is a code of the
`valuable_open_method` lookup; `code` is digits, or null when the row has
none or `codeVaries` is true; `claim` is the key of the note the row rests
on. A row is a reading of its claim: a view shows it only when
`vis.claim(store.claim(row.claim)).open` is true, counts the others in a
veil, and names `item` through `ui.entityChip` or `vis.name`. A view never
prints a row's code or position on its own authority.


**Source**

```
{ key, url, title, publisher, kind, tier, author, published,
  community: { platform, name } | null,
  access,                        // best access mode achieved: read | snippet | relay
  retrieved,                     // newest retrieval date
  score, comments,               // community metrics, or null
  copyOf: sourceKey|null, note,
  claims: [{ claim: claimKey, stance }] }
```

**Dispute** `{ key, question, settleBy, openedOn, resolvedOn, resolution, claims: [claimKey] }`

**Guide** `{ key, title, summary, spoiler, chapterFrom, chapterTo, audiences,
updatedOn, sections: [{ key, heading, blocks: [{ kind:'prose'|'claim'|'entity'|'checklist', prose, claim, entity, checklist }] }] }`

**Checklist** `{ key, title, summary, spoiler, chapterFrom, chapterTo,
items: [{ key, label, entity, claim, cutoff: missionKey|null, isMissable, chapter, spoiler, platform, note }] }`

**Run** `{ key, kind, startedOn, endedOn, model, note, domains: [code],
stats: { added, checked, changed }, changes: [{ claim, from, to, outcome, note }] }`

## `VCA.profile`, `VCA.vis`, `VCA.fresh`, `VCA.track` (js/profile.js)

```
profile.get()                 → the profile object (see blueprint §2); never null
profile.set(patch)            → merges, saves, notifies
profile.isSet()               → false until the reader has chosen a position
profile.reset()
profile.exportText() / profile.importText(str) → {ok, error}
profile.onChange(fn)
profile.bookmarkOrder()       → story order of the last completed main mission, or 0
profile.nextMission()         → Entity | null   the next main mission
profile.nextCutoff()          → Entity | null   the next point of no return at or after nextMission
profile.advance()             → moves the bookmark one mission on; returns { crossed: missionKey|null, chapterChanged }
profile.undoAdvance()

vis.claim(c, opts?)           → { open, reason: null|'spoiler'|'horizon'|'floor', action: bool }
vis.entity(e, opts?)          → { open, reason }
vis.item(checklistItem, opts?)→ { open, reason }      a checklist row's label can name a story beat
vis.source(s)                 → { open, reason }      when closed, name the publisher but not the headline
vis.split(items, opts?)       → { shown: [], held: { total, spoiler, horizon, floor, items: [] } }
                                 opts: { peek: bool, ignoreHorizon: bool, ignoreFloor: bool }
vis.name(e, opts?)            → the entity's name, or a neutral stand-in ("A later mission") when it is veiled.
                                 Pass {scope} inside a list so a peeked list names its entries
vis.peek(scopeId) / vis.isPeeked(scopeId)      open a veil for this visit only
vis.redact(text)              → the text with names of veiled entries swapped for stand-ins. ui.esc calls
                                 this on every string, so components and views get it for free
vis.reveal(fn)                → run fn with redaction off: wrap the rendering of content the reader has
                                 chosen to see (a peeked list, a peeked entry)
vis.claimGrade(c)             → the claim's effective grade (its own, or that of a story beat it names)
vis.edges(e, dir, code?, opts?) → the rows of e.out ('out') or e.in ('in'), of relation `code` or all,
                                 whose own note is open; the array carries .held { total, spoiler,
                                 horizon, floor, items } for the rows dropped for their note
vis.relation(r, e, opts?)     → { open, reason, note? }   one row of e.out/e.in: open when both ends
                                 and the row's note are open

fresh.of(c)                   → { level: 'fresh'|'ageing'|'stale', days, sincePatch: bool, label }

rank.now(claims, opts?)       → the claims worth showing now, best first: this chapter's before chapterless,
                                 closed windows and dismissed claims dropped. opts: { keepDismissed }

track.state(key)              → 'open'|'done'|'missed'|'unsure'. key is a checklist item key or an entity key:
                                 a row that points at an entry is ticked under the entry, so one thing has one tick
track.set(itemKey, state)
track.progress(checklist)     → { done, missed, unsure, open, total, closed: n }   closed = unticked items whose cutoff has passed
track.isClosed(item)          → true when the item's cutoff mission is at or before the bookmark
track.star(claimKey, on?) / track.isStarred(claimKey) / track.starred()
track.dismiss(claimKey, on?) / track.isDismissed(claimKey)       "Got it": drop a claim from Today
track.closingAt(missionKey)   → checklist items that close when that mission starts
profile.placeAt({stage} | {chapter} | {mission})                 set the position outright
                              (a profile call does not redraw the open page: the act that moves the reader calls VCA.rerender; a change from another tab redraws it through the storage event)
profile.canUndo() / profile.isPersisted() / profile.chapterNow() / profile.markRunSeen(key)
```

## `VCA.ui` (js/ui.js)

Pure functions that return HTML strings. They own every class name used for
components; views do not invent component markup.

```
ui.esc(s)                         ui.href(kind, key)  → '#/c/…', '#/e/…', '#/sources/…' etc.
ui.icon(name, {label})            ui.date(iso, 'short'|'long'|'rel')
ui.statusMark(status)             ui.statusChip(status)
ui.tierStamp(tier)                ui.sourceMark(source)          ui.spoilerTag(grade)
ui.freshGauge(freshResult)        ui.chapterTag(from, to)        ui.kindTag(kind)
ui.keys(inputString)              → keycap glyphs for a binding string such as "hold L2"
ui.binding(controlEntity)         → glyphs for the reader's platform

ui.claimCard(claim, {compact, showEntities, context})   one claim, in the treatment its status calls for
ui.claimList(claims, {scope, sort, limit, empty, compact, more})   applies vis.split, renders cards then the veil line;
                                    more(rest, all) returns the page's own control for the notes past `limit`
ui.claimFull(claim, {jump})       the claim page body: evidence, check history, patch effects, related;
                                  jump: print the "On this page" row (a string: the HTML the page prints after the note, counted in the row)
ui.jumpRow(html)                  the "On this page" row for the section headings in html, from four up; '' under four
ui.veil(held, scope)              the "N held back" line with a Peek control
ui.disputeBlock(dispute, {full, brief})   brief: the question, status and count for a list; positions not printed
ui.entityChip(entity)             inline link with type glyph; respects vis.name
ui.entityCard(entity, {scope, meta})   list row / card; meta replaces the count of notes on the right
ui.entityHeader(entity)           page header for an entry
ui.entityList(entities, {scope, empty, meta})   applies vis.split; meta(entity) gives each card's figure
ui.factTable(entity)              ui.levels(entity)              ui.relations(entity)
ui.sourceRow(source, {stance, access, note})                    ui.sourceCard(source)
ui.checkItem(item, {checklist})   one tickable row: Done · Missed · Not sure
ui.progress({done,total,missed})  segmented bar with a text equivalent
ui.ponrPanel(mission, {compact})  the point of no return panel
ui.figure(number, label, {href, accent})   one of the "day's figures"
ui.sectionHead(title, {kicker, href, linkLabel, count})
ui.pageHead(title, {kicker, lede, crumbs:[{label,href}]})
ui.facets(groups, active)         chip filters; emit data-act="facet"
ui.filterChips(groups, active)    the chips above a list: ui.facets, in a fold that names what it filters by when there are more than ten, open while a filter is on
ui.tabs(items, active)
ui.table(columns, rows, {caption})   a data table that reflows to stacked rows on narrow screens
ui.empty(kind, message, {action})    kind: 'none'|'gap'|'held'
ui.note(kind, html)               an aside: 'info'|'warn'|'method'
ui.btn(label, {act, href, kind:'primary'|'quiet'|'ghost', icon, data, pressed})
ui.choice(options, {act, value, label, data})   segmented buttons: options [{value, label, hint}], one pressed
ui.field({label, hint, name, value, type:'text'|'select'|'textarea', options, change, input, rows})
ui.fold(summary, html, {open, count})           a disclosure for content the reader MAY see (never for veiled text)
ui.guideRow(guide)                ui.checklistRow(checklist)     list rows with audience tags / progress
ui.prose(text)                    paragraphs from plain text; supports `code` and [[entity:key]] / [[claim:key]] links
```

Layout classes views may use directly: `page`, `stack` (vertical rhythm),
`cluster` (wrapping row), `grid` (auto-fit cards), `split` (main + margin
column on wide screens), `band` (full-bleed strip), `lede`, `muted`, `mono`,
`sr-only`. Anything else belongs in a component.

## `VCA` core (js/app.js)

```
VCA.route(pattern, handler)     (defined in store.js so views can register while loading)
                                pattern like '/e/:type/:slug' or '/disputes/:key?'
                                handler(params, query) → { title, html, crumb?, after?(root) }
VCA.go(hash, {replace})         navigate
VCA.noteQuery(patch)            change the address's query without rendering (a find box that redrew its own list)
VCA.rerender({keepScroll})      render the current route again
VCA.act(name, fn)               fn(el, event, data)   data = el.dataset
VCA.sheet.open({title, html, onClose, redraw}) / VCA.sheet.close()
                                redraw(bodyEl): called after a tick, star or peek inside the open sheet
VCA.toast(message, {undo: fn, undoLabel, ms})
VCA.edition.newer(mine, theirs) whether a reading of edition.json is news for a page that is `mine`
VCA.today()                     → 'YYYY-MM-DD' in the reader's time zone
```

### A newer edition

- `edition.json` at the site root is `{generated, dataAsOf, data, site}`:
  `data` is the digest of the authoring files, the one the export carries as
  `store.meta.digest`; `site` is a sha1 over `index.html` and every `.css`
  under `css/` and `.js` under `js/`, generated files included, with carriage
  returns dropped so that a CRLF checkout stamps the same.
- `index.html` carries the same `site` digest in `<meta name="vca-edition">`
  (the digest is taken with that one value left out), so the page knows which
  edition it is: its data from the export, the rest from the tag.
- The page reads `edition.json` at boot, when the tab is seen again and when
  the reader moves to another page, at most once in ten minutes: same origin,
  `cache: 'no-store'`, nothing stored.
- When either digest differs, the edition line of the nameplate becomes one
  button, "New edition · Reload", the same height as the date it replaces,
  so nothing on the page moves; if that line is out of sight a toast says it
  once, with the same control. The reload brings one whole edition, because
  the page is asked for afresh and names each file by its stamp.
- From `file://`, with no `fetch`, on a failed read or a reading that does
  not parse, the page does nothing and says nothing. The line claims a newer
  edition only when one was seen.

### Navigation (D-021, D-091)

The dock's five places, by `data-nav`: `home` (`#/`), `browse`, `search`,
`track`, `you`. Labels: Home, Browse, Search, Track, You. `app.js` lights a
place from the path: `you` for `/today`, `/me` and `/start`; `home` for `/`
only. It also points the You tile at `#/today` once a place is set and at
`#/me` before. A link that means the reader's Today is `VCA.href('page',
'today')`; a link that means home is `#/`.

The brief of the next hour. A reader who is playing gets up to three things, each left out when it has nothing
to say: what closes next (the play pages' `closingAhead`, `missionsUntil`, `openAt`, `closingTitle`), as a line
under the place line; what the story mission just finished opened (its "unlocks" links through `vis.edges`, the
far ends through `vis.split`, as chips), as a line under the search box; and how many known problems are
recorded for the last and the next story mission (`VCA.views.problemsFor` through `vis.split`), as a link in the
place line. The order is the first screen of a small phone: the place, what closes, the search box. It reads
the reader's own place and nothing else, compares no grade, and writes no name itself. It says where things
close, never what to do first. The closing line speaks of the first point ahead the reader can act on: one
within three story missions, or one where something closes at the start, or a point of no return; a point
further off where everything is had or lost inside the mission is passed over. `#/before` is linked for the
reader's next closing point, and a point further on by its own address only when its mission is open. It counts
the open rows by their window: the ones that close when the mission starts are "not ticked"; a row had only
inside the mission ("during") or one that can be lost inside it ("risk") is said in those words and never
counted among the others, and with only such rows the line reads "Coming up", not "Closes next". A window the
brief has no words for is counted as closing at the start; its words are one line in `BRIEF_WINDOWS`.

Shared from the views, for the front page (D-091):

```
VCA.views.frontPage(date?)      the front page; date 'YYYY-MM-DD', default today
VCA.views.frontChoice(date)     → {day, feature, featureCount, behindCount, dyk, dykCount, faces}: all the day decides
VCA.views.featureCandidates()   the features this reader may get, in rotation order
VCA.views.frontDaily(choice)    the featured entry and "Did you know" as printed for one day (smoke hunts every day)
VCA.views.frontBrief(lines, part) the brief's lines that stand as lines ('' when none): part 'lead' (above the
                                search box) or 'under' (below it); with no part, both
VCA.views.frontPlace(lines)     the place line, with the brief's lines marked `place` said in it
VCA.views.briefLines()          → [{key: 'closes'|'coming'|'opened'|'stuck', icon, count, html}]: the brief's lines;
                                the closing line also has windows: {during: n, risk: n}, its count leaves those rows out, and
                                mission is its point's key; a line may be marked place or under (where it is printed)
VCA.views.kindGroups()          (views-ref) Browse's groups of kinds: [[group, [type]]]
VCA.views.typeCard(t, {face})   (views-ref) Browse's card for a kind, with an optional picture
VCA.views.typeTile(t, {picture}) (views-ref) the front page's tile for a kind: picture or icon, name, count
VCA.views.shownDisputes(ds, scope) (views-know) → {shown: [{d, claims}], held}
VCA.ui.entityPicture(e, opts)   the <img> entityFigure would show, without its caption ('' when none opens)
VCA.ui.pictureCredit(e, opts)   that picture's credit, linked as entityFigure links it ('' when none opens)
VCA.ui.typeIcon(type)           the icon for a kind
```

The front page's rules (D-091): the feature is never a mission or a
chapter, and needs a picture that opens for the reader. By rule it also
needs five notes the reader may see, two of them confirmed or reported, and
a summary of a sentence or more (ten words, sixty characters, a closing
stop); the image scout's twenty are exempt from those counts, not from the
visibility rule. Its three lines are confirmed first, then reported,
anecdotal only to fill, never disputed, a lead or an answer (below). A
placed reader's feature comes on alternate days from the entries at or
behind their place and from everything they may see. "Did you know"
takes confirmed or reported notes only, and never one that gives a code, a
cheat, an exploit or a glitch (by kind, tag, a cheat entry, or the word
"code"). A tile too small for a caption gives its picture's credit on one
line under the grid, drawn from the same pictures, held ones absent.

A handler that cannot find its subject returns `VCA.ui.empty(...)` inside a
normal page, never a blank screen. Titles become `document.title` as
"<title> · Vice City Almanac"; a veiled subject's title uses `vis.name`.

## Reference pages (js/views-ref.js)

What the browse and entry pages promise. A change to an address or to the order of an entry page is a change to this section.

### Browse addresses

- `#/browse`: the index of types, plus destinations (Guides, Pulse, Disputes, Changes, Stuck).
- `#/browse/<type>`: one type's entries.

**Filters**, which combine:

| Parameter | Types | Meaning |
|---|---|---|
| `?kind=<code>` | location, activity, mission, media | Matches when `sub.kind` equals the code or any of `sub.services` does, ignoring case. This is the same rule as search's `groupMembers`. |
| `?region=region:<slug>` | any type whose entries have a region or a place (mission, region, location, weapon, vehicle, collectible) | The region and every region inside it. |
| `?chapter=<n>` | mission | |
| `?class=<code>` | weapon, vehicle | |
| `?role=<code>` | character | |
| `?context=<code>` | control | |
| `?grade=<code>` | trophy | |
| `?category=<code>` | gear, item | |
| `?menu=<code>` | setting | |
| `?missable=1` | all | Missable entries only. |
| `?n=<count>` | all | Page size. |
| `?find=<text>` | all | The text in the filter box. Written as the reader types, with `VCA.noteQuery` (the address changes, nothing renders). It narrows only what the reader may already see. |
| `?view=compact` | all but the table kinds | One line an entry: name and figure. Absent: cards. |
| `?sort=<key>` | all | The order. Absent: the type's default order. `rel` relevance, `name` A to Z, `notes` most notes, `new` newest notes, `chapter` the reader's own chapter first (offered only to a reader who is playing); and a fact where two or more listed entries carry it openly: `price`, `membership`, `slots` (location), `sale`, `register`, `seats` (vehicle), `price` (tattoo), `pelt` (animal), `tracks` (media). An unknown key is the default. |

On location, the Kind chips are the `location_kind` codes. The Services chips are the search group words whose kind is not a location kind. Both set `?kind=`.

- **One function:** list, heading count, chip counts and the region select's counts all come from `browseSet(type, query)`. A chip's count is what the list would hold with that chip chosen and the other filters kept.
- **Order ("Sort by"):** one select, shown when the type has more than five entries; its choice is `?sort=` and choosing drops `?n=`. The default is Relevance, except where a type's own order is the information: mission and chapter (story order), patch (newest first), control (by situation), setting (by menu), cheat (by kind), trophy (by grade), challenge (menu order), term (A to Z). The table `OWN_ORDER` in `js/views-ref.js` is the whole of that choice. Addresses from before the select (`?sort=name` on trophies; `price`, `membership`, `slots`, `sale`, `register`) keep their meaning. The count line names the order the list is in, and a card's right-hand figure is the one the order used (open notes, or the newest open note's date).
- **An order reads only what is open.** Relevance is, for one entry: each note the reader may open counts 1, shared between the entries of that type it names; each link whose note and far end are open counts a half, up to ten; a character adds 3 for each story mission given and 1 for any other, counting only missions the reader may see; ties A to Z. An entry with a `billing` fact (its place on the publisher's own cast page) comes before every entry without one, in that order; the fact is read with `factValue`, so a place whose note the reader may not open bills nobody. Every term is read through `VCA.vis` (`vis.claim`, `vis.edges`, `vis.entity`); none reads a grade, a chapter or a limit, and a peek changes nothing. Most notes, newest notes and the fact orders follow the same rule. So an order cannot tell a reader what lies ahead: remove everything held and no card moves. Smoke's order fixture plants held notes, a held link, a held mission, a held entry named in open notes and a billing place whose note is held, at every position, and fails any order that moves.
- **Empty:** an empty result names the filter in words and gives the type's total, with a Clear filters button:

  > “Gyms in Leonida Keys”: none documented yet. The Almanac has 216 locations in all.

### Entry page (`#/e/<type>/<slug>`)

A held entry renders the closed page: a count and a reason, no name, no link.

An open entry renders, in order:

1. **Header**, with the type's codes as labels.
2. **At a glance:** facts, then "Where" (place, then region chain; "Part of" on a region; "Starts at" on a mission), then the type's rows. One veil covers the block.
3. **The type's hub:**

   | Type | Hub |
   |---|---|
   | location | Valuables (below). What it stocks, when something is `sold-at` it. |
   | weapon | Sold at, Price, Other variants of its base, Stat bars, Variants of this weapon. |
   | mission | Chapter, Order, Given by, Played as, Opens after, Needs, Unlocks, Opens up, Point of no return, Missable before it, Can be missed in or around it; In the story (before / after, the next mission veiled when ahead of the reader) and "I am here", which uses the play pages' `pick-mission` act. |
   | region | Areas within, then Places here by group, each with an "As a list" link to `?kind=&region=`. Then Named in notes, Activities, Missions, Collectibles, Weapons and vehicles found here, Gangs and groups here. Every count includes sub-regions. |
   | trophy | What it needs (`requires`). |
   | collectible-set | Members, M of N. |
   | chapter | Its story missions. |
   | other types | The shared layout. |

   "Cannot be missed" (schema 8). An entry whose data reads `"missable": {"never": "<claim key>"}` (tools/README.md has the rules the build applies) shows one line in the missable block's place: "Cannot be missed." with an Evidence link to that note. It is printed only where the note opens for the reader (`vis.claim`, in the notes section's scope, so one Peek opens both). A held note leaves no line, no link and no count of its own: the entry's notes veil already counts it. A bare `missable: false` prints nothing.

4. **Notes,** in three groups when more than four are shown:
   - **"Where, how and what to do":** the kinds tip, strategy, recommendation, warning, hidden-feature and exploit; or an `action`; or a fact or mechanic naming a place, price, code or button.
   - **"Background."**
   - **"Bugs and disputes":** bugs and disputed notes. When it holds a bug, it ends with a link to `#/stuck`.

   One veil follows. No notes: "Not documented yet", with a link to the "something missing" issue template.
5. **Connected:**
   - relations both ways in plain words, leaving out those the hub showed. A row of more than twelve chips is in order of relevance, the same score the lists use (`VCA.views.standing`), and the section says so once above the rows; a shorter row, and a row with an order of its own (one made only of missions, or only of the pieces of a set), stays as recorded. Whether a row is put in order is counted over the chips shown, never over what is held;
   - **In the same notes**, up to 18;
   - one veil.
6. **In the same list:** the facet's list buttons, and up to 8 siblings.
7. **Sources.** A held source shows its publisher only, with no link.
8. **Footer:** "Something wrong? Report it" and "Something missing? Tell us".

**Rules:**
- Every name goes through `ui.entityChip`, `ui.entityCard` or `vis.name`.
- Every claim link is printed only when `vis.claim(c).open`.
- Every list goes through one `vis.split` with one veil.
- Every link between two entries is read through `vis.edges` (or tested with
  `vis.relation`), never from `e.out` or `e.in`. A link carries the note that
  makes it ("located in" a county, "sold at" a shop); while that note is held
  the link is not drawn on either end's page, whatever the two ends' grades.
  `vis.edges` tests only the note: the far end is still put through
  `vis.split` or a chip, which veils a held entry as usual. A view that has a
  veil adds `.held` to it, so the reader sees a count and a reason; a view
  without one prints nothing in the link's place. A row, heading or count
  that would be empty is left out, and a heading's count is the number of
  rows it shows. The one reader outside the rule is store.cutoffOf, which runs
  at load: cutoff links carry no note, and smoke fails if one gains one.
  Smoke's relation fixture renders both ends with each held link and without
  it at the twelve positions; the far end must not appear more often with it.
- A figure read from a note (price, stat bars) is shown only from an open note naming that entry alone, and carries the note's status, linked.

[[guide:<key>]] and [[guide:<key>|label]] in guide prose link one guide to another; the build checks the key, and a held guide prints as "a guide held back", never as a link.

### Note details and figures (round three)

- **Note details.** `ui.detailHtml(text)` prints every note detail. A newline starts a line. A line "Name —" opens an area, and the "- " lines after it are its spots. Details with two or more inline "Name — …" areas are shown one area per line. Views never print `c.detail` themselves.
- **Figures read from notes** (until the data has fields): a figure comes only from a note the reader may see, that names this entry and no other of its type, and is not debunked or a lead. It is shown with that note's status, linked. When only a held note gives it, the page says "A note gives it; held back at your place in the story", with no figure and no link. "Not documented yet" means no note gives it at all.
- **Valuables, the Cash cell.** A figure says what it is, from `valuable_value_basis` ("Cash inside: $900", "Sells for $5,855"). A figure stated by another note (`valueClaim`) shows only when the visibility rule shows that note; held, the cell says so with no figure and no link, and the note is counted in the block's veil. A row with no figure and a `valueNoteKind` links the note and says what its figure is, from `valuable_note_kind`.
- **Entry page per type, added:** vehicle: Standout set, Tracker, Register it for, Sells for, Keep it. Location: Price, With BuckMe Gold, Vehicle slots, Membership, Stock tier, Unlocked by, Opens after. Fence place, fence character and `term:fence`: "What fences pay". Collectible set: Counts for 100%, and "By district" when the set has two or more `located-in` links. Side, stranger or optional mission whose giver gives two or more: "The strand".
- **Filters added:** `#/browse/vehicle?set=<Standout set name>`, `#/browse/collectible-set?hundred=line|no-line`. `?region=` counts every `located-in` link of an entry, not only the first.

## Landing on a note, and entry facts (round four)

- A page's `after(outlet)` hook may return `true` when it has placed the reader itself (scrolled to a note and given it focus). The router then does not scroll to the top on a fresh visit. Back and forward still restore the remembered scroll.
- Declared facts on an entry (`e.facts`: attribute, label, value, unit, claim) come from `attrs` through `entity_fact`. The names are the `fact_attribute` list in `data/vocab.json`. `ui.js` renders them with the note's status mark, and holds a fact back when its note is held. A unit of `$` is written before the number.

## Who owns what

| File | Owner |
| :-- | :-- |
| `js/store.js`, `js/profile.js`, `js/app.js` | overseer |
| `index.html`, `css/app.css`, `js/ui.js` | experience design |
| `js/views-home.js` (`/`, `/today`, `/start`, `/me`), `js/views-play.js` (`/before`, `/catch-up`, `/chapter`, `/track`) | product |
| `js/views-ref.js` (`/browse`, `/e`, `/c`, `/topic`, `/glossary`) | reference build |
| `js/views-search.js` (`/search`), the search section of `js/store.js`, `tools/ask.js` | search |
| `js/views-know.js` (`/guides`, `/pulse`, `/disputes`, `/changes`, `/patches`, `/sources`, `/about`), `js/lab.js` (`/lab`) | knowledge build |
