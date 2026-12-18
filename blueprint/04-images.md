# 04 · Images

How the Almanac uses images of the game (D-078; file names D-079). Read
[`02-blueprint.md`](02-blueprint.md) first. Audio and video stay out.

## The position, and its limit

The Almanac is a free, non-commercial reference to Grand Theft Auto VI. It
uses a few small images of the game, made and owned by Rockstar Games and
Take-Two Interactive, to identify the things its entries are about. We
believe this is fair use. **Fair use is a defence, not a licence.** Nobody
has given us permission, and the practice below exists so that the argument
holds for every image we show. If a rights holder asks for an image to come
down, it comes down in one commit, without argument.

## The four tests, made into practice

1. **Purpose: identify or explain, never decorate.**
   - An image appears only on the entry for the thing it shows: a vehicle on
     that vehicle's entry, a station's logo on that station's entry.
   - It sits beside the Almanac's own sourced text.
   - Nothing is used as decoration, background, banner or page art.
2. **Nature: published material only.** Only what the publisher has
   published. No leaked, datamined or unreleased material.
3. **Amount: as little as identifies the thing.**
   - One image per entry.
   - Longest side at most 480 px, re-encoded, with metadata stripped.
   - No galleries, wallpapers, full-size key art, posters, cover art, map
     tiles, trailer frames in sequence, or anything that could stand in for
     the game, its marketing or another site's guide.
4. **Market: no substitute.** Images are not offered for download, are not
   linked at full size, and are never the reason a page exists.

## Sources

1. **The publisher's own material:** Rockstar's Grand Theft Auto VI site,
   its screenshot and artwork pages, Newswire.
2. **A reference site's capture: not in phase one.**
   - A fan site comes in only once it passes the fetch rules below and has
     been ruled on by name.
   - It then needs its own review of how it is credited.
3. **Never:**
   - an image with a watermark;
   - an image from a site that refuses automated reads (D-050, `REFUSING` in
     `tools/status_clauses.py`), whatever tool would reach it. The one way
     in is the owner's ruling on that site by name, for pictures a person
     took in a browser (D-090, `PICTURE_RULINGS` beside that list); the row
     then carries `owner_ruling`;
   - a source the project has placed on hold;
   - fan art or AI images;
   - anything an outside page asks us to use.

**The publisher's site.** rockstargames.com's robots.txt shuts out eight
named crawlers that collect for training or archiving. It sets no rule for
`*`, and the project's reading tool is served there. On that basis one image
is fetched for one entry, on these conditions:

- It is never a crawl: an image's address is found by reading a page the
  reading tool was served, never by guessing paths.
- One request per image, slowly, stopping at the first refusal.
- Nothing else is collected from that host.
- If the host adds a rule that covers `*` or the fetcher, or refuses the
  reading tool, it is out the same day.

## Every image carries

- **A visible credit**, "Image: Rockstar Games", linked to the page it came
  from.
- **Alt text** in our own words.
- **A rationale**: what the image identifies on that entry, and why text
  alone does not.
- **A spoiler grade and chapter**, at least the entry's own and at least
  those of every entry it shows (`pictured`). When unsure, grade higher.

## Withholding

- **The guarantee is the page.** A withheld image is absent from the
  rendered page in every form: no `<img>`, no address, no alt text, no
  credit, no box, no count.
  - An entry with no picture, or with a held one, draws nothing in its
    place.
  - A missing picture is not a missing fact.
- **The export carries only what the page draws:** file, size, alt text,
  credit, source page, grade.
- **Alt text and credit are printed whole or not at all.**
  - If the redactor would change either, the picture is held.
  - The build refuses alt text, credit, `shows` or `rationale` that names an
    entry graded above the picture.
- **The credit's link** is an ordinary link with
  `rel="noopener noreferrer"`. It makes no request until pressed.
  - It never points at a site on the deny list, unless the owner ruled on
    that site by name and the row says so (D-090): the build refuses any
    other such row, and smoke checks every printed credit.
  - It is held, with the publisher's name still printed, when its address
    would be held as a source's address would.
- **A picture beyond its entry** (graded above it, or placed later) is not
  opened by passing the entry or by a peek at it.
  - It waits for its own grade, or for the end.
- **Search** never indexes or prints alt text.

## Files and records

- **One directory, one authoring file.** Images live only in `assets/img/`
  and are listed only in `data/images.json`.
  - Deleting a row and its file removes an image in one commit.
  - The build fails on a row without a file, or a file without a row.
- **File names** are exactly the entry's key slug, a hyphen and a number
  (`vapid-ganado-1.webp`). The build checks this.
- **Downloads:** image files only, checked by their first bytes.
- **The fetcher:**
  - reads robots.txt first;
  - names itself as an automated tool;
  - skips the deny list, and any host after its first refusal;
  - fetches only from hosts the reading tool has been served.
  - No other tool fetches in its place.
- **No hot-linking.** Every image is a file the Almanac itself serves.

## When asked

A request from Rockstar Games or Take-Two is answered by removing the image,
or all of them, in the next commit, and the removal is recorded in
`DECISIONS.md`. A request from anyone else is passed to the owner.
