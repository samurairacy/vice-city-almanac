# 00 · Framing brief

Written by the overseer on 2026-12-06, before any agent was started. It is the
fixed point every concept round and every research run works from. Later
blueprint files refine it. Where they disagree with it, DECISIONS.md says which
one won and why.

## What Vice City Almanac is

A companion web app for Grand Theft Auto VI (released 19 Nov 2026, PS5 and
Xbox Series X|S). It consolidates what is known about the game, from official
facts to grassroots community discoveries, and keeps track of how well each
thing is known. It is an ongoing project: the knowledge base is refreshed in
dated research runs, and every claim remembers when it was first seen and when
it was last checked.

It is a fan project. It is not affiliated with Rockstar Games or Take-Two, uses
none of their art or logos, and paraphrases its sources instead of reproducing
them.

## Who it is for

Every kind of player, and the app has to serve each without drowning the others:

- **Fresh start.** Has not played yet, or is in the first hours. Wants the few
  things that matter before pressing start, with no spoilers.
- **Mid-playthrough.** Already some chapters in. Wants to know what is still
  actionable, what they have already missed, whether a miss is recoverable, and
  what to do before the next point of no return.
- **Casual or immersive player.** Wants quality-of-life wins and hidden
  features, not spreadsheets.
- **Optimiser.** Wants the meta: efficient routines, investment order, exploits
  and their patch status.
- **Completionist.** Wants missables, cutoffs, collectibles, trophies and a
  tracker that survives across sessions.
- **Curious reader.** Wants the community's discourse, debates, myths and
  discoveries, and how the picture changed over time.

The app is used as a second screen while playing on a console, so a phone held
in one hand is the primary device. Desktop is the secondary one.

## The idea that makes it an almanac and not another tips site

Most of what is written about a three-week-old game is unverified, copied
between sites, or already patched. The Almanac's unit of knowledge is the
**claim**, and a claim always carries:

1. what it says, in the Almanac's own words;
2. what kind of thing it is (hard fact, mechanic, tip, strategy, exploit,
   community sentiment, rumour and so on);
3. who says so: one or more sources, each with a reliability tier, a
   publication date and the date we read it;
4. how sure we are: a status from `confirmed` down to `lead`;
5. when it was first seen and when it was last checked, and against which game
   version where that is known;
6. how much it spoils, and from which chapter it is relevant.

Disagreement is shown, never averaged away. When sources contradict each other
both positions are recorded with what would settle the question. Something
that used to be true and was patched stays in the base, marked `patched`.

## Shape of the system (provisional until the blueprint lands)

- **Static site on GitHub Pages**, public repository, deploy from `main` root,
  no CI. Same family as the Coiled Compendium: an HTML shell, plain scripts,
  hash routing, no bundler, a local Python checker as the gate.
- **A normalised relational database is the knowledge base.** Authoring files
  under `data/` (JSON, natural keys) are compiled by a stdlib Python build into
  SQLite using `db/schema.sql`, validated by foreign keys and checks, and
  exported to a generated script the site loads. The browser can also rebuild
  the real SQLite database for ad hoc SQL.
- **Playthrough state lives in the browser** (localStorage): where the player
  is, what they have ticked off, how much spoiler they accept.
- **Research runs** are first-class rows in the database. A re-check of an old
  claim is a new row, so the history of what we believed is queryable.

## Working method

- The overseer (Fable 5.2) frames, decides, reviews and integrates. Agents
  (Opus 5.5, high effort) research and draft. Agents bring open decisions to
  the overseer, never to the project owner.
- Every decision of consequence is logged in `DECISIONS.md` with its date,
  the options considered and the reason.
- Concept work happens in rounds: independent proposals, overseer synthesis,
  adversarial critique, then the blueprint.
- Raw research (page dumps, LLM transcripts, concept drafts) goes in `docs/`,
  which is git-ignored. Only paraphrased, attributed knowledge is tracked.
