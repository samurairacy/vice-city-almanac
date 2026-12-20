# 05 · Interface contract

What a page of the Almanac owes its reader, and the review that keeps it so.

[`03-frontend-contract.md`](03-frontend-contract.md) fixes how the scripts fit
together and already binds every page to the visibility rule, to names through
components, to addresses through `VCA.href`, to no third-party requests and to
"an empty page says why". This file does not restate those. It holds the rules
that come from watching a reader try to do something: find one entry in a long
list, learn what closes next, tick a row, get unstuck. A rule is here only
because a reader was blocked or slowed without it.

Each rule has three parts: the rule, the reason in one line, and the check as
it stands. A check is one of three things, and says which:

- **smoke "name"**: a case of `tools/smoke.js` that fails the build. The name
  is the one the case prints in its note line.
- **by eye, in the walk**: a step of the review in part 2.
- **no check yet**: nothing but the reader would notice. These are the rules
  most likely to be broken next; turning one into a smoke case is always
  welcome work.

The ids (L, C, P, E, T and a number) are permanent. Findings, smoke notes and
commit messages cite them. A retired rule keeps its number.

Accessibility is deferred by D-094 and is not reviewed here; what still binds
is that nothing scrolls sideways at 320 px and that the visibility rule holds
on every page. Nothing already in the pages for it is to be removed.

---

## 1. The rules

### Lists

**L1. A list of more than 15 entries offers "Sort by", and the line above it names the order it is in.**
Why: a reader cannot use a long list whose order they have to guess.
Check: smoke "order fixture" (every long list offers the control and names its order). A row of chips has no control: one of more than twelve under an entry's "Connected" is in order of relevance and the section says so once, smoke "connected order".

**L2. An order reads only what the reader may open.** Take away everything held and no card moves.
Why: an order that counts what is held tells the reader who or what matters later in the story.
Check: smoke "order fixture" (held notes, a held link and a held mission are planted on an entry; no card may move in any order); smoke "connected order" (the same on a row of chips: held notes, a link whose note is held, a link to a held entry and a held entry in the row move no chip, and thirteen held entries do not make a short row an ordered one).

**L3. The default order is the one most readers want first: relevance, unless the kind has an order that is itself the information** (story order, menu order, a grade). The default is the bare address; an unknown `?sort=` falls back to it.
Why: A to Z answers "where is X", which the find box already answers.
Check: smoke "order fixture" for the bare address and the fallback. Which order is the right default for a kind: by eye, in the walk.

**L4. A figure on a card or a page header counts what the page behind it shows.** What is held is counted once, by the veil.
Why: "31 notes" over a page that opens none is a promise broken, and a count of held notes says more than a veil may.
Check: smoke "open counts".

**L5. No page prints a long run of rows before a control that asks for more.** A list of entries stops at 60, an entry's notes at 20, a subject's notes at 20, the notes a source stands behind at 20 a group, the notes a note is related to at 8 a group, a folded group of notes on a play page at about 6, a table of runs or of one run's changes at 25. A page may print a handful over its number in place of a control for them. What the reader asked for is in the address (C2).
Why: one page once printed 482 note cards, 39 screens on a phone. While this rule's check read "no check yet" for the pages nobody opened, a source's page printed 643 note cards, 259 screens, and a run's page a table of 1,214 rows, 577 screens. The same loop, run over the note pages alone, found a note that printed the 61 notes it lists in one row, 25 screens. That loop had made addresses for the subject pages that the site does not have, and read eleven "not found" pages as clean: each subject printed 40 full note cards, 30 to 57 screens, above its control for more.
Check: smoke "stuck paging" (known problems), "catch up folds" (Catch up), "interface rules" (the Changes page) and "long runs": every list of a kind in both views, every entry with more notes than its page holds, every source behind more than twenty notes, every run with more changes than its table holds, every subject and every note related to more than twelve others is parsed, and the longest run under one parent is counted, leaving out what a closed fold holds; the control that asks for more is there when there is more, is not there when there is not, and shows more when its address is opened. Every other page: the review's loop counts the longest run of every shape on every address the route table can make (see "Loops before eyes"); a shape nobody named is how the two pages above were found.

**L6. A list or checklist of more than 30 rows has a find box.**
Why: finding one name in 135 rows by scrolling.
Check: checklists: smoke "closing order" (its failures read "find box"). Other lists: the review's loop (the longest run of rows on every address, against a find box on the page).

**L7. A list of things that close is in closing order from the reader's place, soonest first, and says so.**
Why: the row to act on now should be the first row.
Check: smoke "closing order".

**L8. A list sorted by a figure leads with the entries that have it.** The entries without it wait in a fold.
Why: eight priced places once stood above 509 unpriced ones.
Check: smoke "list views".

**L9. A find box reads what the page prints, and nothing else.** A held or redacted title is not matched, and a veil's count does not move with what is typed.
Why: a guess typed into a box must not reveal whether hidden text contains it.
Check: smoke "page tools" (words taken from held titles find nothing; the veils stay as they were) and "list views". What is printed is read: smoke "find reads kind" (each kind word a card prints, typed into its list's find, shows every card that prints it) and smoke "find in address" (a checklist row is found by the class or grade it prints).

**L10. Text typed into a find box is in the address.** A reload, a shared link and Back keep it; the box and the address are written together.
Why: a filter lost on reload is typed twice.
Check: the lists of a kind: smoke "list views". Checklists do not keep this rule yet, and nothing checks it there.

**L11. A share is taken among what the reader may open.** Where a score divides a note between the entries it names, only open entries are counted.
Why: a held entry once thinned a note's share and moved a card, which is L2 broken by arithmetic.
Check: smoke "order fixture" (a held entry is named in every open note of an entry high in the list; no card may move).

**L12. A place given by a source is a fact with its note.** The publisher's billed cast leads the Characters list in the publisher's order because each place is a fact said by a note; a place whose note the reader may not open bills nobody.
Why: a hand-kept order cannot be checked or held back; a fact can.
Check: smoke "order fixture" (a billing place with a held note moves nothing; with an open note it leads).

**L13. In a table stacked for a narrow screen, a cell's value is one element.**
Why: a value in several pieces was laid out one piece a column and read out of order.
Check: smoke "list views".

**L14. What is true of every row is said once, above the rows.** A card says "1 new"; the line above the list says how many cards have new notes and since when.
Why: the same date on each of the first eight cards was the loudest thing on the list.
Check: smoke "list views" (no card says "since"; the line's count equals the cards that say "new"; neither appears on a first visit).

**L15. Raw rows never move the page, and are a line each until opened.** Where there is room they are a table in a box of its own that scrolls sideways; where there is not, each row is one line, its key, and opens to its columns. The control that hides them stands above them as well as below.
Why: twenty rows of a 21-column table scrolled the whole page sideways at 1280 and took 37 screens at 320, with "Hide the rows" at the foot.
Check: smoke "lab states" (both forms are printed for a table with a key, a table without one and a query's result; a line reads the row's key; the hide control is on both sides). Which form shows at which width: by eye, at 320 and at 1280.

### Controls and state

**C1. No two options of one control share a label.**
Why: three options all named "A later chapter" cannot be chosen between.
Check: smoke "control labels" (every tab row, chip row, "On this page" row and select that any route prints, at five positions) and, for the chapter pickers, smoke "chapter pickers". A control is read at every reader's place, not one: a row with a single unnamed option for a reader in Chapter 3 has four for a reader who has not started. Where several options would carry one name because their difference is withheld, they are one option: the chapters past the reader's reach are a single "Later" chip.

**C2. What the reader chose is in the address:** the order, the filters, the page size, the filter text, the view. A reload shows the same page, and an old address keeps working.
Why: a choice lost on reload is made twice, and a shared link shows something else.
Check: smoke "order fixture" (orders, and old `?sort=` addresses) and "list views" (`?find=`, `?view=`). Filter chips: by eye, in the walk.

**C3. One control never changes another without saying so.** "Clear filters" clears the chips and the place and nothing else: the order, the view and the find text stay.
Why: typing in the filter box once dropped the order the reader had chosen.
Check: smoke "page tools" (on every list of a kind, with one chip of each row on, "Clear filters" is there, drops the chip and keeps the order). The other controls: by eye, in the walk (step 2).

**C4. A control that is cryptic when empty says what to do instead.**
Why: the one control a new reader needs read "Ch – ≤1".
Check: by eye, in the walk.

**C5. A page says when it is old.** See E2 and E3.
Check: smoke "edition".

**C6. A control that changes what is under the reader leaves the reader there.** A tab, an order, "more notes here": the page is drawn again where the reader is, not from its top. A link says so with `data-land="here"`; a link to a section says `data-land="<id>"` and lands on that heading, the id made from its place (P10). A control that is not a link passes the same to `VCA.go`. A link that says neither opens its page at the top. Every link that stays on its page with another query says one or the other, or an act takes it; three kinds mean the top and are named in the check: search's own links, a step of setup, and the tab that is the page's own name. A link to more of a list lands on the first card it adds: the short list's link carries `moreLand`, the longer list writes that id with `moreId` and `moreFrom` (`ui.claimList`). Check: smoke "landRules".
Why: a tab pressed three thousand pixels down a chapter's page drew the page again from its top, and the reader scrolled back to find what they had asked for.
Check: smoke "landing" (the router's rule on the cases it must tell apart; on every rendered page the attribute stands only where the router reads it, "here" only on a link to its own page, an id only if made from a place and present). That each tab row and each "more here" carries it: the pressed states of a review pass.

**C7. A press is seen to have been taken.** Where what a control starts cannot happen yet, the page says what is waiting and for what.
Why: "Put it in the box" before the SQL engine was loaded changed nothing a reader could see.
Check: smoke "lab states" (an example chosen at each phase before ready is named as waiting, with its SQL, and can be taken out). Elsewhere: the pressed states of a review pass.

### Pages

**P1. The first screen at 320 by 640 holds what the page is for.** On the front page, once a place is set: the place, then what closes next. On search: the first result. On a list: its first row within a screen and a half. More than ten filter chips above a list wait in a fold that names what it filters by, open while a filter is on. A page that is a list leads with its find box and its rows; what explains the list (the table of tiers on Sources) waits in a fold that says what it is, one press from the first screen.
Why: a phone during play is the main case.
Check: smoke "interface rules" (the front page prints the place before the search box, and no welcome paragraph, once a place is set) and "front brief"; "page tools" (every list of a kind, and the Sources page, folds more than ten filter chips and opens them while one is on; Sources goes fold of tiers, find box, list). A first row's place on the screen cannot be read without a browser: the walk measures it on every list (`late`), and the eye reads the rest.

**P2. The largest text on a page is its subject, not its category.**
Why: a note page was headed with the kind of note, above the sentence that is the note.
Check: smoke "interface rules" (a note page's heading is quiet).

**P3. A page of four or more sections gives a way to jump to each.**
Why: a section sat on screen 23 of 27. While the check read "by eye" off the entry pages, the updates page ran 22 screens with seven sections, the method page 13 with seven, and the reader's own settings were eight sections with the last on screen seven.
Check: entry pages: smoke "interface rules" (an "On this page" row with one button a section, and none on a shorter page). Every other page: smoke "section jumps" (every page off the entry pages, every note and every Before page among them, at three positions: the row has one button for each section heading of the page, in order, each named by its place and reading as its heading does, none for a section a closed fold holds, and it is not printed over fewer than four; a control that jumps to a named element finds it on the page). A page that jumps its own way (a guide's contents, the groups of known problems, the glossary's letters) is named in the case. So is a page that waits for a way to jump: the front page, Today, Catch up, Track and a chapter's page; a waiting page that gains one fails the case until it is taken off the list.

**P4. Sections come in the same order on every kind:** what to do, then background, then bugs and disputes.
Why: a reader learns the page once.
Check: no check yet. (Smoke "lead fixture" checks only that an entry's own note leads its page.)

**P5. Every page below the top level prints a trail.**
Why: several routes had no named way back.
Check: smoke "page trails" (every route below the top level, at five positions, whether or not the address names a thing that exists; the top level is the front page, Browse, Search, Track and About) and smoke "trails" (the play pages, which also fails a trail that names a held chapter). Five renders of play pages that find nothing, or have no place to work from, print no trail yet; they are listed in the case as waiting, and the case fails a listed one that has gained its trail.

**P6. No word breaks inside itself, and nothing scrolls sideways at 320 px.**
Check: sideways scroll: the scripted half of the walk, at every address and width. Word breaks: the review's loop reads every word on screen on the walk's addresses, at 320 and at 1280, and reports one whose boxes sit on two lines (see "Loops before eyes"). By eye it was one word on one page; the loop found ten pages at 1280, every one a cell of a real table.

**P7. No page is over 25 screens at 320 px without a way through it:** a find box, a jump row, folds or paging.
Check: the scripted half of the walk reports every page over 25 screens; each is then looked at for its tool. No smoke check yet.

**P8. A note of method is printed once in full where a section starts, and folded where it repeats.**
Check: by eye, in the walk.

**P9. A sentence that tells the reader to act is checked against the note it rests on.** A wording shared by every row of a kind is a claim about every row.
Why: every closing row was worded "gone once you start" its mission, and seven of them were things found only inside that mission. Counts, order and layout were all right; the instruction could not be followed.
Check: by eye, in the walk: on every page that tells the reader to do something, take five rows, open each row's note, and ask whether the sentence can be followed as worded. On the Before page, smoke `doFirstHere` checks each note card against its claim window (schema 11): "Do first" holds only steps before the mission, "How to play it" only tactics inside it, "Good to know" the rest; the build refuses an unmarked note at a closing mission (`chk_claim_window_unplaced`). The wording itself stays by eye.

**P10. An element is named by its place, never by a key.** An id, an anchor, a scope or any other attribute that names a card, a group or a section is made from its place on the page (`before-dq-2`), from the story number, or from a token made for the visit. A key stands in a page only where the reader may open the thing it names: as that thing's address, built by `VCA.href`, or on the control that acts on it.
Why: a key is public identity and can spell a name, and a card can be on the page while the name its key spells is still held. A dispute's card took its id from the dispute's key and printed a held name on a closing page at six early positions; the text of the page was clean.
Check: smoke "pages" (the leak hunt reads every attribute and address, at every position). In review, a new id or data attribute says what it is made from.

**P11. What is held in a row is said once.** In a guide, held notes that follow one another stand as one veil with their count and their reasons, and the sentence about the reader not having said where they are is printed once a page. The count and the reasons are the visibility rule's own answer for the run; nothing else about what is held is added.
Why: a guide read by someone who had not set their place was fourteen identical veils, each with the same three lines, between the paragraphs.
Check: smoke "guide veils" (at every position, on every guide: the veils add up to the notes the rule holds, no two stand next to each other, each prints a count, known reason words and no address of its own, the sentence at most once, and no address or control carries a held note's key). What a held note says is read by the leak hunt, smoke "pages".

### Caching and editions

The reader's two failures these prevent: a page made of two builds (a new script beside an old one from the browser's store, which looks fine and is wrong), and a page left open for days that prints an old edition as if it were current.

**E1. A file's address names its content.** Every script and style the page loads, on a tag or later, is asked for by its path and the first eight hex digits of its own digest (`?v=`). A file is written in `index.html` and in code by its bare path; the build adds the stamp. A file fetched later is named in a `vca-file` tag in `index.html` and asked for through `VCA.stamped(path)`; a new one needs both in the same change.
Why: a changed file gets a new address and cannot be paired with an old neighbour; an unchanged file keeps its address, so a small change costs the reader a small download.
Check: `python tools/build.py --check` fails a missing, wrong or hand-edited stamp. Smoke "edition" fails a bare `js/` or `css/` address in `index.html` and a later-fetched file not named with its stamp.

**E2. A page knows which edition it is, and the site says which edition it serves.** The build writes one digest of `index.html`, `css/` and `js/` into `edition.json` and into `index.html`. The page compares them at boot, when its tab is seen again and when the reader moves to another page, at most once in ten minutes.
Check: `build.py --check` fails a stale value in either file. Smoke "edition" fails when the two disagree.

**E3. An old page says so once, quietly, and offers the cure.** The edition line of the nameplate becomes "New edition · Reload" in place, and nothing on the page moves; if that line is out of sight a toast says it once. The reload lands at the same address in one whole edition. Never a sheet, never a blocking notice, never a reload the reader did not ask for.
Why: the reader may be mid-sentence or half way down a checklist.
Check: smoke "edition" (the line shows for a changed digest and for nothing else). That the page does not move: by eye, at 320 and at 1024, at the top of a page and scrolled down.

**E4. Silence on doubt.** From a file address, without `fetch`, offline, or on a read that failed or does not parse, the page does nothing and says nothing.
Check: smoke "edition" (the failed, broken and equal readings).

**E5. Nothing stored, nothing sent.** The check is one same-origin read with `cache: 'no-store'`. It writes nothing to the reader's device.
Check: by reading the code when it changes. No smoke check yet.

**E6. Hashing ignores line ends.** Every digest is taken with carriage returns dropped, and the build rewrites `index.html` value by value, leaving every other byte.
Why: a checkout with other line ends must stamp the same.
Check: by hand, when the build's hashing changes: convert three files to the other line end and run `build.py --check`.

**E7. The generated values are part of every change that moves them.** A change to data, `index.html`, `css/` or `js/` makes the stamps and the edition stale: run `python tools/build.py` after the last edit, and commit `index.html` and `edition.json` with the change.
Check: `build.py --check`, which the push check runs.

What these do not cover, so that nobody assumes otherwise:

- Pictures and type files are not stamped. A picture corrected for a spoiler needs a new file name.
- The host ignores the query. A browser holding an old `index.html` that asks for a script it no longer holds is given the new file under the old address. E1 alone does not stop that; E2 and E3 do, because that page's own edition then differs from `edition.json` at its first read. Neither half works without the other.
- For the host's cache time after a push, a reader can be given the old `index.html`: the old edition whole, then the line.
- A tab that is neither shown again nor moved does not check.
- A service worker would defeat the reload in E3. If one is ever added, E1 to E3 are redesigned as one piece.
- A new kind of file the page loads is in scope of E1 the day it is added: extend the build's pattern and the smoke line together.

### Tests

These bind `tools/smoke.js`, because each was learned from a check that passed while proving nothing.

**T1. A test finds a section by its heading tag, never by its bare words.** A page with an "On this page" row or group chips repeats every section name above the sections.
Why: two fixtures found a section by its words. One began to fail; the other went on passing while it compared nothing on 29 pages.
Check: by reading, whenever a control that repeats names on the page is added: read the smoke file for tests that find those names bare, and anchor them in the same change.

**T2. A check that compares says how many it compared, and fails on none.**
Why: the same silent check.
Check: by reading, when a comparing check is written or reviewed. Smoke "relation fixture", "list views" and "front brief" are written this way and can be copied.

**T3. A fixture holds beside the real data.** A planted value must not tie with a real one, and a test that expects a card to move picks a card that is free to move.
Why: a fixture written before the data it was for gave planted entries the places real entries then took, and its other half landed on an entry whose place was fixed, where it could not fail.
Check: a mutation run on a tree that holds the real values, before the change is sent (part 2).

---

## 2. The review

### Who walks

Five readers, each with a task. A pass is walked as each of them.

| Reader | Profile | Comes to |
|---|---|---|
| A, not started | nothing set | understand what this is, set a place, look something up without spoilers |
| B, mid-game on a phone | Chapter 3, last mission in the middle of it | find what closes next, tick things, get unstuck |
| C, completionist | as B, with some ticks | work a checklist to its end |
| D, arrives by a link | nothing set, lands on a note or an entry | read the one thing, then find the way to the rest |
| E, finished | story finished | look up anything, read what was held |

### What one pass is

A pass is the scripted half, then the eleven steps by eye, on one named commit, in a browser, on a copy of the site served locally. Never on the public address: a reader's saved progress lives on that origin.

**The scripted half.** A script in the page visits every address of a fixed list (every route, one entry of each main kind, every checklist, and every address a page tool can write: an order, a filter, a find, a view). It does so at seven combinations: nothing set at 320 px light; Chapter 3 at 320 light, 360 dark, 480 dark and 600 light; finished at 768 dark, 1024 dark and 1280 light. For each address it reports four things: sideways scroll (with the elements that stick out), an empty page, a page with no heading, and the length in screens. The console is read for errors afterwards. A new route or a new address a control can write is added to the list in the change that adds it.

**Loops before eyes.** Before the pass by eye, each question the pass asks of one place is asked by a loop over every place, row or bookmark where a loop can answer it: where the search box ends on the first screen with every story mission as the bookmark; a control's labels at every reader's place; every row that instructs, printed beside the note it rests on; a find tried with the word a reader would type; where the first row starts on every list; the longest run of one shape under one parent on every address the route table can make, at three positions, naming no shape in advance; the section headings of every address, with the controls that jump to them, and every heading that two addresses of one route share; every word on screen, for one broken inside itself; the longest run of rows against a find box. A loop asks each route for a name that cannot exist and stops when a real address prints the same heading: an address the site does not have is ground not read. One look at one place has missed each of these. The eye then reads what a loop cannot judge.

**By eye.** At each step: load the address, note what the first screen holds, do the task, and note every stop: a scroll past three screens, a control that needed a second try, a label that had to be guessed, a page that did not say why it was empty.

1. A: the front page, then set a place through setup; every option can be told from the others (C1).
2. A: Browse, a kind with over 200 entries: change the order, filter, type in the find box, reload (L1, C2, C3).
3. A: three questions in search; the first result is in the first screen (P1).
4. B: the front page and Today: the place and the next closing thing in the first screen (P1).
5. B: the Before page, Catch up, Track and the current chapter's missables: order, ticking, undo (L7, L5). Read five rows against their notes (P9).
6. B: Stuck: reach a problem on the current mission in under three screens (L5).
7. B: the last mission's entry and its giver's entry: jump to a section (P3, P4).
8. C: two long checklists: find one row and tick it (L6).
9. D: an open note, a held note, a held entry, an address that does not exist: each says what it is and where to go (P2, P5).
10. E: a long list, the last chapter, Disputes, Changes, Sources, the glossary: volume and controls (L5, L6).
11. Every reader: the dock and nameplate on each page; nothing sideways (P6, C4). Every control read at every reader's place (C1).

Both themes are looked at for any change that draws something new.

### The record a pass leaves

One file a pass: the commit, the steps walked, each finding with its id, and one line of trend (findings that block a task, that slow one, that are cosmetic; opened, closed, still open). It states what was not looked at. A finding is recorded with where it is, what the reader hits, the evidence (address, position, width), the fix proposed, its cost and who owns the page.

A finding **blocks** when the reader cannot do the task or is told something they cannot act on; **slows** when they can, with guessing, scrolling or a second try; and is **cosmetic** otherwise. A finding that shows withheld content is not a finding of this review: it goes to whoever commits, at once.

### The stopping rule

The review of a batch is finished after two passes in a row with no finding that blocks or slows a task. Cosmetic findings do not reset the count. The trend is reported with every pass, and a pass that finds something says how the earlier passes missed it.

### Working rules, each learned the hard way

- A check is reported as passing only from a run that printed its line.
- A fixture is run beside the real data before its change is sent (T3), and every new check is shown to fail: put the fault back, run, see the failure, restore.
- A probe that finds no control proves only that its selector found none. Look at the page before building what seems to be missing.
- Plant every input of an order. A fixture that plants on three of four inputs is not a "remove everything held" check.
- A test is anchored on a heading tag (T1), and a comparing check counts what it compared (T2).
- Counts, order and layout can all be right while the sentence is wrong. Read the words against the note (P9).
- A control is read at every reader's place, not only the one being walked (C1).
- When a diff is proved in a scratch copy that sits inside the repository, `git apply` skips a file whose header is `diff --git` and still succeeds; count the files it says it applied.
- A new case is run once in the real file, where it is called, before its diff is sent: `node tools/smoke.js --only <case>` (`--list` names the cases, `--verbose` prints what each case says it compared, `--shard i/n` runs a part). A runner that copies a case out and calls it after everything else proves the case, not its place in the file.
- A case reads nothing declared with `const` or `let` further down the file than the place it is called from, unless that declaration is inside a function: a function is lifted to the top of the file, a `const` is not, and the run stops at the first read.

---

## 3. When the review runs

- **On every change to `index.html`, `css/` or `js/` that adds or changes a page, a list or a control, before it is sent to whoever commits:** the steps of part 2 that touch it, at 320 px and at a wide screen, in both themes; the smoke cases named beside the rules it touches, by name; and, for a new check, the run that shows it fail.
- **One whole pass after any batch that lands more than a handful of such changes,** on the commit that holds the batch.
- **A change to search or to `js/store.js`** also owes the question bank, as `CLAUDE.md` says; that is not part of this review.

A rule is added to part 1 when a pass finds a reader blocked or slowed and no rule covers it. It is added with its reason and with its check stated as one of the three kinds. A rule whose check is "no check yet" is not weaker than the others; it is only easier to break.
