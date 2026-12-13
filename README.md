# Vice City Almanac

A sourced companion for **Grand Theft Auto VI**: what is known about the game,
who says so, how sure anyone can be, and when it was last checked.

**→ [Open the Almanac](https://samurairacy.github.io/vice-city-almanac/)**

It is built for the phone in your other hand while you play, and for every
kind of player: someone about to press start, someone forty hours in who just
heard about a thing they missed, an optimiser, a completionist, or a reader
who wants to know what the community is arguing about.

## Why it exists

A game this large and this new is surrounded by advice that is unverified,
copied from site to site, or already patched. Most guides tell you what to do.
Very few tell you how confident to be, where their sources disagree, or
whether the tip still works after the last update.

The Almanac's unit of knowledge is the **claim**. Every claim carries:

- what it says, in the Almanac's own words
- what kind of thing it is: a hard fact, a mechanic, a tip, an exploit, a
  community opinion, a rumour
- its sources, each with a reliability tier and a date
- a status, from `confirmed` down to `lead`
- when it was first seen and when it was last checked
- how much it spoils, and from which chapter it matters

Disagreements are shown, not averaged away. Things that were true and got
patched stay in the record, marked as patched.

## How it is sourced

| Tier | Sources | Treatment |
| :-- | :-- | :-- |
| 1 | Rockstar directly: Newswire, Support, patch notes, the in-game Help menu | Settles a question |
| 2 | Established outlets and guide makers with hands-on testing | Reliable, not infallible |
| 3 | First-hand community: Reddit, forums, creators, crowd-edited wikis | The grassroots layer. Dated, and labelled as community-sourced |
| 4 | Derivative and search-engine-bait sites | Corroboration only, never load-bearing |
| 5 | Machine synthesis (LLM reports) | Leads to check, never evidence |

Reddit threads reach the Almanac by relay (a model that can query Reddit
reports them, with the thread's URL). Claims that rest only on relayed threads
are capped at `anecdotal` and say so.

**Who did the reading.** The research and the writing were done by AI
models working under human direction: one reading the sources and writing
the claims, another relaying what Reddit threads say. Nobody on the project
tested these claims in the game. That is why every claim shows its sources
and its status, why "sources checked" never means "tested", and why
corrections from people who play are the most valuable thing the Almanac
can receive.

The knowledge base is refreshed in dated **research runs**. A re-check is
recorded as history, so you can see what was believed when, and what changed.

## Spoilers

Every claim and every entry is graded from 0 (pure mechanics) to 3 (plot
outcomes), and tied to the chapter where it becomes relevant. You tell the
Almanac where you are in the story and how much you want to know. Hidden
content is always counted, never silently dropped.

## Corrections

Open an issue. Say what is wrong and where you saw otherwise: a source beats
an assertion. Reports that something stopped working after a patch are
especially welcome.

## Technical

A static site on GitHub Pages: an HTML shell, a stylesheet and plain scripts.
No framework, no bundler, no tracking, no analytics, no accounts, and no
requests to any other site: the fonts are open-licence files served from
this repository (`assets/fonts/`, licences beside them). The one exception is
the SQL console, which fetches its database engine only when you press the
button that says so. Your progress is stored in your own browser and nowhere
else; the You page can export it as text to move it between devices.

The knowledge base is a normalised relational database. Authoring files under
[`data/`](data/) are compiled by a standard-library Python build into SQLite
using [`db/schema.sql`](db/schema.sql), checked for integrity, and exported to
the script the site loads. The same tables can be rebuilt as a real SQLite
database in your browser, for anyone who wants to query the Almanac in SQL.

```
python tools/build.py     # data/ + db/schema.sql -> js/kb.js
python tools/check.py     # the gate: integrity, every route, spoiler leaks, house rules
```

How it was designed, and every decision along the way, is in
[`blueprint/`](blueprint/) and [`DECISIONS.md`](DECISIONS.md).

## Licensing and attribution

This is a non-commercial fan project. It is not affiliated with, endorsed by,
or sponsored by Rockstar Games or Take-Two Interactive.

Grand Theft Auto, Grand Theft Auto VI and all associated names are trademarks
of Take-Two Interactive Software, Inc. The Almanac uses no audio or video.
It shows a few of the publisher's own published images, one small credited
picture per entry to identify what the entry is about, under a fair-use
policy ([`blueprint/04-images.md`](blueprint/04-images.md)); a rights
holder's request to remove one is met in the next commit.

Source material is **paraphrased, never reproduced**, and attributed with
links back to the originals. If you publish one of those sources and want
something changed or removed, open an issue and it will be.

The original writing, structure, data model and code are free to reference
and learn from. Please do not republish the Almanac wholesale.
