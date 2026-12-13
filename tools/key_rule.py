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
type the page redactor holds, and any of these is true (since round thirteen
a one-word name counts too when the entity is a character or a faction and
the word is not in ONE_WORD_ALLOW, the names that are also places or common
words; js/profile.js holds source addresses by the same list):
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

A one-word name of a person or a group means the ordinary word, and is
not flagged, when every note behind the key leaves the person out: none
links them, none writes the name with a capital, and each uses the word
in lower case in its text, detail, action or asks ("rob-almost-any-store",
"easter-egg-lucky-dog"; round twenty, item C). ONE_WORD_ALLOW stays for
words no note writes out.
One-word names (round thirteen) are judged the same way, with one narrowing:
in (c), a grade 1 name with a chapter no later than the earliest chapter at
which the note can pass is not "never passes": a reader past that point is
in that chapter or later, where D-043 shows the name at limit 0. (They keep
the action's floor: the Changes page lists a held note whose action is shown
with a link to it, so its key is printed.)
"""

import re

REDACTED_TYPES = {"mission", "chapter", "character", "faction", "location", "region", "trophy",
                  "collectible", "weapon", "vehicle", "activity", "media", "item", "gear"}
# Round thirteen: one-word names of these types count. A key that spells a
# person's or a gang's single name ("moses", "bret") says who is in a note the
# reader may see before meeting them.
ONE_WORD_TYPES = {"character", "faction"}
# One-word character or faction names that are also places or common words in
# keys: never flagged on their own. Keep this list short and say why.
ONE_WORD_ALLOW = {
    "gates",  # character:prologue-prison-counselor; "gates" is a verb in keys ("fee-gates-story")
}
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
            if not s or re.fullmatch(r"chapter-\d+", s):
                continue
            if "-" not in s and (e["type"] not in ONE_WORD_TYPES or len(s) < 3 or s in ONE_WORD_ALLOW):
                continue
            names.append((k, e, s, n))

    links = {}
    for row in model.claim_entities:
        links.setdefault(row["claim"], []).append(row["entity"])

    asks = {}
    for row in getattr(model, "claim_asks", []) or []:
        asks.setdefault(row["claim"], []).append(row.get("text") or "")

    def means_word(note_keys, word, ek):
        # Round twenty, item C (js/profile.js keyMeansWord reads keys the
        # same way). A key has no capitals, so a one-word name of a person
        # or a group in it means the ordinary word only when every note
        # behind the key leaves the person out: none links them, none writes
        # the name with a capital, and each uses it in lower case (text,
        # detail, action, or the ways a reader asks). Otherwise the person.
        if not note_keys:
            return False
        lower = re.compile(r"(?:^|[^A-Za-z0-9])" + re.escape(word) + r"(?![A-Za-z0-9])")
        upper = re.compile(r"(?:^|[^A-Za-z0-9])" + re.escape(word[:1].upper() + word[1:]) + r"(?![A-Za-z0-9])")
        for k in note_keys:
            c = model.claims.get(k) or {}
            if ek in links.get(k, []):
                return False
            prose = " \n ".join(x for x in (c.get("text"), c.get("detail"), c.get("action")) if x)
            if upper.search(prose):
                return False
            if not (lower.search(prose) or any(lower.search(a) for a in asks.get(k, []))):
                return False
        return True

    def story_ordered(ek):
        sub = model.subtype.get(ek)
        return bool(sub and sub[0] == "mission" and sub[1].get("story_order") is not None)

    def floor_of(c):
        g = c.get("spoiler") or 0
        if c.get("action"):
            g = min(g, c.get("action_spoiler") or 0)
        ch = 1 if c.get("action") else (c.get("chapter_from") or 1)
        return g, ch

    def placed(c, key):
        # D-043: where a note belongs. Its chapter_from; with none, the latest
        # chapter of the story missions it links, when it links any and each
        # has a chapter (js/profile.js noteChapter does the same).
        if c.get("chapter_from"):
            return c["chapter_from"]
        chs = [(model.entities.get(x) or {}).get("chapter") for x in links.get(key, []) if story_ordered(x)]
        if not chs or not all(chs):
            return None
        return max(chs)

    def pass_chapter(c, key):
        # The earliest chapter at which the note can pass, or None.
        chs = []
        if c.get("spoils_until_chapter"):
            chs.append(c["spoils_until_chapter"])
        m = c.get("spoils_until_mission")
        if m and (model.entities.get(m) or {}).get("chapter"):
            chs.append(model.entities[m]["chapter"])
        for x in links.get(key, []):
            if story_ordered(x) and (model.entities.get(x) or {}).get("chapter"):
                chs.append(model.entities[x]["chapter"])
        return min(chs) if chs else None

    def check(kind, key, tail, g, ch, claim_links, passes_base, pch=None, own=None, pass_ch=None, notes=()):
        # `own` is (grade, chapter) of the note itself, for one-word names.
        # D-043: a grade 1 note placed in a chapter shows at limit 0 there,
        # beside grade 1 things of that chapter or earlier; a grade 1 thing
        # with no chapter, or a later one, is still held at that limit.
        lim = 0 if (g == 1 and pch) else g

        def shown(e2):
            g2 = e2.get("spoiler") or 0
            if g2 <= lim:
                return True
            return bool(lim == 0 and pch and g2 == 1 and e2.get("chapter") and e2["chapter"] <= pch)

        def kept(s, ek, tail, ok):
            # Not flagged: a name inside a longer name the page may print, or
            # a name shared with an entry (not a mission or chapter) it may print.
            if any(s2 != s and s in s2 and ok(e2) and _spells(tail, s2) for _, e2, s2, _ in names):
                return True
            return any(s2 == s and k2 != ek and ok(e2) and not e2["type"] in ("mission", "chapter")
                       for k2, e2, s2, _ in names)

        hits = []
        g_all, ch_all, lim_all = g, ch, lim
        for ek, e, s, n in names:
            if not _spells(tail, s):
                continue
            one = "-" not in s
            if one and e["type"] in ONE_WORD_TYPES and means_word(notes, s, ek):
                continue
            g, ch = own if (one and own) else (g_all, ch_all)
            lim = (0 if (g == 1 and pch) else g) if one else lim_all
            eg = e.get("spoiler") or 0
            later = e["type"] == "mission" and (e.get("chapter") or 0) > ch
            passes = passes_base or (any(story_ordered(x) for x in claim_links) and ek not in claim_links)
            never_passes = e["type"] not in ("mission", "chapter") and eg >= 1
            if one and never_passes and eg == 1 and e.get("chapter") and pass_ch and e["chapter"] <= pass_ch:
                never_passes = False
            by_grade = (eg > g or later or (passes and never_passes)) and not kept(s, ek, tail, lambda x, g=g: (x.get("spoiler") or 0) <= g)
            # D-043: shown at limit 0 in its chapter while this name is held.
            # A linked entry other than a trophy raises the note to its own
            # grade when the key spells its name (js/profile.js printsWithout),
            # so the note is held with it; a trophy never raises (D-041).
            by_place = (lim == 0 and pch and not shown(e) and (ek not in claim_links or e["type"] == "trophy")
                        and not kept(s, ek, tail, shown))
            if not (by_grade or by_place):
                continue
            hit = f"{n} ({ek}, grade {eg}" + (f", chapter {e['chapter']}" if e.get("chapter") else "") + ")"
            if hit not in hits:
                hits.append(hit)
        return hits

    out = []
    by_dispute = {}
    for key in sorted(model.claims):
        c = dict(model.claims[key], _key=key)
        if c.get("dispute"):
            by_dispute.setdefault(c["dispute"], []).append(c)
        g, ch = floor_of(c)
        passes_base = c.get("spoils_until_mission") is not None or c.get("spoils_until_chapter") is not None
        hits = check("claim", key, key.split(".", 1)[1] if "." in key else key, g, ch, links.get(key, []), passes_base,
                     placed(c, key), None, pass_chapter(c, key), notes=(key,))
        if hits:
            out.append(("claim", key, hits))
    for key in sorted(model.disputes):
        cs = by_dispute.get(key, [])
        floors = [floor_of(c) for c in cs] or [(0, 1)]
        g = min(f[0] for f in floors)
        ch = min(f[1] for f in floors)
        pchs = [placed(c, c["_key"]) for c in cs if floor_of(c)[0] == 1 and c.get("_key")]
        pchs = [p for p in pchs if p]
        tail = key[len("dispute."):] if key.startswith("dispute.") else key
        hits = check("dispute", key, tail, g, ch, [], False, min(pchs) if pchs else None,
                     notes=tuple(c["_key"] for c in cs if c.get("_key")))
        if hits:
            out.append(("dispute", key, hits))
    return out


def self_test(model):
    """Round twenty, item C: the person-or-word reading, checked on this
    build's own data. Takes the first one-word person with a grade (by key)
    and the first grade 0 note with no action, and asks spoilery_keys about
    four copies of the note whose keys spell the person's name:
      a key the note means as the word (asked in lower case, never named,
      not linked): not flagged;
      the same key on a note that links the person, on a note that never
      uses the word, and on a note that writes the name with a capital:
      each flagged.
    -> [failure, ...]; empty when the rule reads keys as it should."""
    from types import SimpleNamespace
    person = next((k for k in sorted(model.entities)
                   if (model.entities[k].get("type") in ONE_WORD_TYPES and not model.entities[k].get("stub")
                       and (model.entities[k].get("spoiler") or 0) >= 1
                       and re.fullmatch(r"[a-z]{3,}", _slug(model.entities[k].get("name") or ""))
                       and _slug(model.entities[k].get("name")) not in ONE_WORD_ALLOW)), None)
    note = next((k for k in sorted(model.claims)
                 if not (model.claims[k].get("spoiler") or model.claims[k].get("action") or model.claims[k].get("dispute")
                         or model.claims[k].get("spoils_until_chapter") or model.claims[k].get("spoils_until_mission"))), None)
    if not person or not note:
        return ["key rule self-test: no graded one-word person or no grade 0 note in this build"]
    e = dict(model.entities[person])
    w = _slug(e["name"])
    base = dict(model.claims[note], chapter_from=None)
    text = re.sub(r"(?i)(?<![a-z0-9])" + re.escape(w) + r"(?![a-z0-9])", "it", base.get("text") or "")
    mk = lambda **kw: dict(base, text=text, detail=None, **kw)
    k_word, k_link, k_none, k_cap = (f"x.{w}-almost-any-store", f"x.{w}-sells-cars", f"x.{w}-third-case", f"x.{w}-fourth-case")
    shadow = SimpleNamespace(
        entities={person: e},
        claims={k_word: mk(), k_link: mk(), k_none: mk(), k_cap: dict(mk(), text=text + " " + e["name"] + " is there.")},
        claim_entities=[{"claim": k_link, "entity": person, "ordinal": 1}],
        claim_asks=[{"claim": k, "ordinal": 1, "text": f"can you {w} any store"} for k in (k_word, k_link, k_cap)],
        subtype={}, disputes={})
    flagged = {key for _, key, _ in spoilery_keys(shadow)}
    out = []
    if k_word in flagged:
        out.append(f"key rule self-test: a key that means the word is refused (as {k_word})")
    for k, why in ((k_link, "links the person"), (k_none, "never uses the word"), (k_cap, "writes the name with a capital")):
        if k not in flagged:
            out.append(f"key rule self-test: a key on a note that {why} is not refused (as {k})")
    return out
