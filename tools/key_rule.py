"""The spoilery key rule: a key must not spell a name its note can be shown before.

A claim or dispute key is printed in addresses (#/c/<key>, #/d/<key>, data-*
attributes). It must not spell the name of a thing the note can be shown
before: a reader who may see the note may not yet see the name.

tools/build.py calls it next to check_slugs(model) and fails the build on each finding:

    for kind, key, hits in spoilery_keys(model):
        R.add("Fatal", f"{kind} `{key}` spells {'; '.join(hits)} in its key; rename it "
                       f"(python tools/rename_keys.py map.json --redirect once published)")

Inputs, as build.py's model holds them:
  model.claims      key -> {spoiler, action, action_spoiler, chapter_from,
                            spoils_until_chapter, spoils_until_mission, dispute}
  model.claim_entities  [{claim, entity, ordinal}]
  model.entities    key -> {type, name, aliases, spoiler, chapter, stub?}
  model.subtype     key -> (table, cols); a mission's cols carry story_order
  model.disputes    key -> {...}; a dispute's notes are the claims whose
                    `dispute` is its key

The rule. For each claim or dispute key, take the part after the domain
("economy.rainy-day-fund" -> "rainy-day-fund"). It is flagged when, as whole
hyphen-words, it contains the slug of a name or alias (article and
apostrophes dropped, two words or more, never "chapter-N") of an entity of a
type the page redactor holds, and any of these is true:
  (a) the entity's grade is above the note's floor grade: the note's own
      grade, or min(spoiler, action_spoiler) when it has an action, which is
      shown at the action's grade;
  (b) the entity is a mission from a later chapter than the note's
      chapter_from (a note with an action, or no chapter_from, counts as
      Chapter 1);
  (c) the note can pass (it has spoils_until, or it links a story-ordered
      mission and not this entity) and the entity is not a mission or a
      chapter and is graded 1 or more: such a thing never passes, so its
      name stays held while the note shows.
A name that sits whole inside another name spelled in the same key, graded
no higher than the note ("Ocean Beach" inside "Ocean Beach Lab"), is not
flagged: the reader sees the longer name. Nor is a name shared with an entry
that is not a mission or chapter and is graded no higher than the note
("Ocean Beach", a region and a mission): the page prints it as that entry's.
A dispute's floor grade and chapter are the lowest of its notes'.
"""

import re

REDACTED_TYPES = {"mission", "chapter", "character", "faction", "location", "region", "trophy",
                  "collectible", "weapon", "vehicle", "activity", "media", "item", "gear"}
_CHAPTER_PREFIX = re.compile(r"^Chapter\s+\d+\s*[:.\-–—]\s*", re.I)


def _slug(name):
    n = re.sub(r"^(the|a|an)\s+", "", name or "", flags=re.I).lower()
    n = re.sub(r"['’]", "", n)
    return "-".join(w for w in re.split(r"[^a-z0-9]+", n) if w)


def _spells(tail, s):
    """True when slug `s` sits in `tail` as whole hyphen-words."""
    return s in tail and ("-" + s + "-") in ("-" + tail + "-")


def spoilery_keys(model):
    """-> [(kind, key, [hit, ...])], kind is 'claim' or 'dispute'."""
    names = []  # (entity_key, entity, slug, name)
    for k, e in model.entities.items():
        if e.get("stub") or e.get("type") not in REDACTED_TYPES:
            continue
        cands = [e.get("name") or ""] + list(e.get("aliases") or [])
        if e["type"] == "chapter" and e.get("name"):
            cands.append(_CHAPTER_PREFIX.sub("", e["name"]))
        for n in cands:
            s = _slug(n)
            if "-" not in s or re.fullmatch(r"chapter-\d+", s):
                continue
            names.append((k, e, s, n))

    links = {}
    for row in model.claim_entities:
        links.setdefault(row["claim"], []).append(row["entity"])

    def story_ordered(ek):
        sub = model.subtype.get(ek)
        return bool(sub and sub[0] == "mission" and sub[1].get("story_order") is not None)

    def floor_of(c):
        g = c.get("spoiler") or 0
        if c.get("action"):
            g = min(g, c.get("action_spoiler") or 0)
        ch = 1 if c.get("action") else (c.get("chapter_from") or 1)
        return g, ch

    def check(kind, key, tail, g, ch, claim_links, passes_base):
        hits = []
        for ek, e, s, n in names:
            if not _spells(tail, s):
                continue
            eg = e.get("spoiler") or 0
            later = e["type"] == "mission" and (e.get("chapter") or 0) > ch
            passes = passes_base or (any(story_ordered(x) for x in claim_links) and ek not in claim_links)
            never_passes = e["type"] not in ("mission", "chapter") and eg >= 1
            if not (eg > g or later or (passes and never_passes)):
                continue
            if any(s2 != s and s in s2 and (e2.get("spoiler") or 0) <= g and _spells(tail, s2)
                   for _, e2, s2, _ in names):
                continue
            # The same name on something graded no higher ("Ocean Beach", a
            # region and a mission): the page prints the name as that thing's.
            if any(s2 == s and k2 != ek and (e2.get("spoiler") or 0) <= g and not e2["type"] in ("mission", "chapter")
                   for k2, e2, s2, _ in names):
                continue
            hit = f"{n} ({ek}, grade {eg}" + (f", chapter {e['chapter']}" if e.get("chapter") else "") + ")"
            if hit not in hits:
                hits.append(hit)
        return hits

    out = []
    by_dispute = {}
    for key in sorted(model.claims):
        c = model.claims[key]
        if c.get("dispute"):
            by_dispute.setdefault(c["dispute"], []).append(c)
        g, ch = floor_of(c)
        passes_base = c.get("spoils_until_mission") is not None or c.get("spoils_until_chapter") is not None
        hits = check("claim", key, key.split(".", 1)[1] if "." in key else key, g, ch, links.get(key, []), passes_base)
        if hits:
            out.append(("claim", key, hits))
    for key in sorted(model.disputes):
        cs = by_dispute.get(key, [])
        floors = [floor_of(c) for c in cs] or [(0, 1)]
        g = min(f[0] for f in floors)
        ch = min(f[1] for f in floors)
        tail = key[len("dispute."):] if key.startswith("dispute.") else key
        hits = check("dispute", key, tail, g, ch, [], False)
        if hits:
            out.append(("dispute", key, hits))
    return out
