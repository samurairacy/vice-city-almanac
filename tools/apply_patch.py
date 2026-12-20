#!/usr/bin/env python3
"""Apply editorial patch files to the v2 authoring files under data/.

    python tools/apply_patch.py docs/editorial/patch-foo.json [more.json ...]
    python tools/apply_patch.py --dry-run docs/editorial/patch-*.json

Patch format: docs/editorial/README.md. Stdlib only.

All patches are checked first, against the data as it will be after the
earlier patches in the list; if any check fails nothing is written and every
problem is printed (exit 1). Every key a patch touches must exist (or be
created by a patch in the same run); unknown fields are refused, never
ignored. Re-runnable: a patch that is already applied changes nothing
(sets to the same value, adds what is there, removes what is gone, and new
objects identical to the existing ones are skipped). Files are written in
the same canonical form as tools/migrate_v2.py, so diffs stay small. Run
python tools/build.py afterwards: the build is the real gate.
"""
import argparse
import json
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
sys.path.insert(0, str(ROOT / "tools"))
from migrate_v2 import CLAIM_ORDER, ENTITY_ORDER, LINK_ORDER, SOURCE_ORDER, dump, ordered  # noqa: E402
from build import CLAIM_KEY_RE, DISPUTE_KEY_RE, ENTITY_KEY_RE, SLUG_RE, is_date, norm_url, window_unplaced_line, windows_unplaced  # noqa: E402

TOP_FIELDS = {"claims", "entities", "sources", "claim_sources", "new_entities", "new_claims", "new_sources",
              "new_disputes", "checklists", "relations", "notes"}
DISPUTE_FIELDS = {"key", "question", "settle_by", "opened_on"}
CHECKLIST_EDIT_FIELDS = {"items", "why"}
CHECKLIST_ITEM_SET_FIELDS = {"label", "note", "group"}
CLAIM_EDIT_FIELDS = {"set", "audiences_add", "audiences_remove", "tags_add", "tags_remove",
                     "entities_add", "entities_remove", "entities_first", "why"}
CLAIM_SET_FIELDS = {"action", "action_spoiler", "window", "spoils_until", "spoiler", "chapter_from", "chapter_to", "impact",
                    "status", "dispute", "text", "detail", "kind", "first_seen", "last_checked", "patched_by", "version",
                    "related", "asks"}
SOURCE_SET_FIELDS = {"access", "retrieved", "published", "title", "author", "tier", "note", "kind", "publisher", "copy_of",
                     "title_spoiler", "title_chapter", "address_spoiler", "address_chapter"}


def title_grade_bad(s):
    """D-060: title_spoiler is 0 to 3, title_chapter 1 to 5 (or null), both optional."""
    ts, tc = s.get("title_spoiler"), s.get("title_chapter")
    if ts is not None and (not isinstance(ts, int) or isinstance(ts, bool) or not 0 <= ts <= 3):
        return f"title_spoiler {ts!r} is not 0 to 3"
    if tc is not None and (not isinstance(tc, int) or isinstance(tc, bool) or not 1 <= tc <= 5):
        return f"title_chapter {tc!r} is not 1 to 5"
    ag, ac = s.get("address_spoiler"), s.get("address_chapter")
    if ag is not None and (not isinstance(ag, int) or isinstance(ag, bool) or not 0 <= ag <= 3):
        return f"address_spoiler {ag!r} is not 0 to 3"
    if ac is not None and (not isinstance(ac, int) or isinstance(ac, bool) or not 1 <= ac <= 5):
        return f"address_chapter {ac!r} is not 1 to 5"
    return None
CLAIM_SOURCE_FIELDS = {"claim", "url", "stance", "access", "basis", "note"}
NEEDS_WHY = {"text", "status", "spoiler"}
ENTITY_EDIT_FIELDS = {"set", "attrs", "aliases_add", "aliases_remove", "why"}
ENTITY_SET_FIELDS = {"spoiler", "chapter", "summary", "name"}
MISSABLE_FIELDS = {"cutoff", "available_after", "recovery", "recover_how", "claim", "stakes", "replaceable_by", "note", "window"}
RELATION_FIELDS = {"from", "relation", "to", "claim", "note"}
CLAIM_FIELDS = set(CLAIM_ORDER)
ENTITY_FIELDS = set(ENTITY_ORDER) | {"domain"}
SOURCE_FIELDS = set(SOURCE_ORDER) | {"domain"}
# one row of a location's `valuables` attr (the location_valuable table)
VALUABLE_FIELDS = {"ordinal", "item", "label", "where", "opens_by", "code", "code_varies", "code_clue",
                   "value_low", "value_high", "value_basis", "value_claim", "value_note_kind", "is_key", "claim"}
# declared long-tail facts, filled from data/vocab.json fact_attribute at start-up
FACT_ATTRS = {}
# the attrs tools/build.py loads, per entity type (missable is allowed on every type)
ATTRS = {
    "chapter": {"number", "ends_with"},
    "mission": {"kind", "order", "giver", "point_of_no_return", "protagonist", "unlocks"},
    "character": {"role", "first_chapter"},
    "region": {"parent"},
    "location": {"region", "kind", "services", "valuables"},
    "weapon": {"class", "unique", "base_weapon", "acquisition", "preinstalled", "carries_over"},
    "gear": {"category", "unlock_how", "use"},
    "vehicle": {"class", "acquisition", "standout", "base_vehicle", "standout_set"},
    "app": {"unlock_how", "functions"},
    "system": {"per_character", "levels"},
    "stat": {"governs", "trained_by", "levels"},
    "activity": {"kind", "repeatable", "duo", "trains", "rewards"},
    "setting": {"menu_path", "default", "options", "recommended"},
    "control": {"context", "action", "bindings"},
    "collectible-set": {"count", "reward"},
    "collectible": {"set", "order", "where", "location"},
    "trophy": {"grade", "gamerscore", "hidden", "requirement"},
    "item": {"category", "effect", "price"},
    "cheat": {"effect", "unlock_requirement", "blocks_trophies", "input"},
    "patch": {"date", "platform", "version", "versions", "highlights"},
    "faction": {"territory"},
    "media": {"kind"},
    "resource": {"kind", "url"},
    "term": set(),
}


def codes():
    db = sqlite3.connect(":memory:")
    db.executescript((ROOT / "db" / "schema.sql").read_text(encoding="utf-8"))
    # the lookups vocab.json adds (data kinds, D-067) count as known codes, as the build seeds them
    extra = json.loads((DATA / "vocab.json").read_text(encoding="utf-8")).get("lookups") or {}
    get = lambda t: {r[0] for r in db.execute(f'SELECT code FROM "{t}"')} | set(extra.get(t) or {})
    return {"status": get("claim_status"), "kind": get("claim_kind"), "audience": get("audience"),
            "recovery": get("miss_recovery"), "relation": get("relation_type"), "stance": get("stance"),
            "access": get("access_mode"), "source_kind": get("source_kind"),
            "stakes": get("miss_stakes"), "basis": get("evidence_basis"),
            "entity_type": get("entity_type"), "open_method": get("valuable_open_method"),
            "value_basis": get("valuable_value_basis"), "value_note_kind": get("valuable_note_kind"), "claim_relation": get("claim_relation_type")}


class Data:
    def __init__(self):
        self.files = {}
        for kind in ("sources", "entities", "claims"):
            for p in sorted((DATA / kind).glob("*.json")):
                self.files[(kind, p.stem)] = json.loads(p.read_text(encoding="utf-8"))
        rp = DATA / "relations.json"
        self.relations = json.loads(rp.read_text(encoding="utf-8")) if rp.exists() else []
        rd = DATA / "redirects.json"
        red = json.loads(rd.read_text(encoding="utf-8")) if rd.exists() else {}
        self.redirect = {r["old"]: r["new"] for k in ("entities", "claims") for r in red.get(k, [])}
        dp = DATA / "disputes.json"
        self.disputes_doc = json.loads(dp.read_text(encoding="utf-8")) if dp.exists() else []
        self.disputes = self.disputes_doc["disputes"] if isinstance(self.disputes_doc, dict) else self.disputes_doc
        self.checklists = {}
        for cp in sorted((DATA / "checklists").glob("*.json")):
            doc = json.loads(cp.read_text(encoding="utf-8"))
            self.checklists[doc.get("key", cp.stem)] = (cp, doc)
        self.touched = Counter()       # file -> changes

    def domains(self, kind):
        return {stem for k, stem in self.files if k == kind}

    def claims(self):
        return {c["id"]: (stem, c) for (k, stem), rows in self.files.items() if k == "claims" for c in rows}

    def entities(self):
        out = defaultdict(list)
        for (k, stem), rows in self.files.items():
            if k == "entities":
                for e in rows:
                    out[e["id"]].append((stem, e))
        return out

    def urls(self):
        return {norm_url(s["url"]) for (k, _), rows in self.files.items() if k == "sources" for s in rows}

    def chapters(self):
        return {e["attrs"].get("number") for (k, _), rows in self.files.items() if k == "entities"
                for e in rows if e.get("type") == "chapter"}


class Patcher:
    def __init__(self, data, vocab):
        self.d, self.v = data, vocab
        self.errors = []
        self.valuables_to_check = []        # (where, location key, rows): references wait until the patch is in
        self.fact_claims_to_check = []      # (where, claim key): likewise

    def err(self, where, msg):
        self.errors.append(f"{where}: {msg}")

    def unknown(self, where, obj, allowed):
        extra = sorted(set(obj) - allowed)
        if extra:
            self.err(where, f"unknown field(s) {extra}")
        return not extra

    def entity_exists(self, key, where, types=None):
        if not isinstance(key, str) or not ENTITY_KEY_RE.match(key):
            self.err(where, f"{key!r} is not an entity key")
            return False
        if key not in self.d.entities():
            hint = f" (retired; use `{self.d.redirect[key]}`)" if key in self.d.redirect else ""
            self.err(where, f"entity `{key}` does not exist{hint}")
            return False
        if types and key.split(":")[0] not in types:
            self.err(where, f"`{key}` must be a {' or '.join(sorted(types))}")
            return False
        return True

    def claim_exists(self, key, where):
        if key not in self.d.claims():
            hint = f" (retired; use `{self.d.redirect[key]}`)" if key in self.d.redirect else ""
            self.err(where, f"claim `{key}` does not exist{hint}")
            return False
        return True

    def valuables_shape(self, where, key, rows):
        """Check a location's valuables list. References are checked once the whole patch is in."""
        if not isinstance(rows, list):
            self.err(where, "valuables must be a list")
            return False
        ok, seen = True, set()
        for i, v in enumerate(rows):
            wi = f"{where}.valuables[{i}]"
            if not isinstance(v, dict) or not self.unknown(wi, v, VALUABLE_FIELDS):
                if not isinstance(v, dict):
                    self.err(wi, "must be an object")
                ok = False
                continue
            o = v.get("ordinal")
            if isinstance(o, bool) or not isinstance(o, int) or o < 1 or o in seen:
                self.err(wi, f"ordinal {o!r} must be a positive integer used once")
                ok = False
            seen.add(o)
            if not v.get("item") and not (isinstance(v.get("label"), str) and v["label"].strip()):
                self.err(wi, "needs an item (entity key) or a label")
                ok = False
            if not isinstance(v.get("claim"), str):
                self.err(wi, "needs the claim it rests on")
                ok = False
            if v.get("opens_by") is not None and v["opens_by"] not in self.v["open_method"]:
                self.err(wi, f"opens_by {v['opens_by']!r} unknown; one of {sorted(self.v['open_method'])}")
                ok = False
            code = v.get("code")
            if code is not None and not (isinstance(code, str) and code.isdigit()):
                self.err(wi, f"code {code!r} must be a string of digits (keep leading zeros)")
                ok = False
            if code is not None and v.get("code_varies"):
                self.err(wi, "a code that varies per save cannot also be given")
                ok = False
            for f in ("code_varies", "is_key"):
                if v.get(f) is not None and not isinstance(v[f], bool):
                    self.err(wi, f"{f} must be true or false")
                    ok = False
            lo, hi = v.get("value_low"), v.get("value_high")
            for f, n in (("value_low", lo), ("value_high", hi)):
                if n is not None and (isinstance(n, bool) or not isinstance(n, int) or n < 0):
                    self.err(wi, f"{f} must be a whole number of dollars")
                    ok = False
            if isinstance(lo, int) and isinstance(hi, int) and hi < lo:
                self.err(wi, "value_high is below value_low")
                ok = False
            vb, has = v.get("value_basis"), lo is not None or hi is not None
            if has and vb not in self.v["value_basis"]:
                self.err(wi, f"a figure needs value_basis, one of {sorted(self.v['value_basis'])}: "
                             "what the figure is a figure of (a whole-site estimate does not go on a row)")
                ok = False
            nk = v.get("value_note_kind")
            if nk is not None and (has or nk not in self.v["value_note_kind"] or not v.get("value_claim")):
                self.err(wi, f"value_note_kind is for a row with no figure; it needs value_claim and one of {sorted(self.v['value_note_kind'])}")
                ok = False
            if not has and (vb is not None or (v.get("value_claim") is not None and nk is None)):
                self.err(wi, "value_basis and value_claim need a figure (value_low, value_high), or value_note_kind on a row with none")
                ok = False
            if v.get("value_claim") is not None and not isinstance(v["value_claim"], str):
                self.err(wi, "value_claim must be a claim key")
                ok = False
            for f in ("where", "code_clue", "label"):
                if v.get(f) is not None and not isinstance(v[f], str):
                    self.err(wi, f"{f} must be text")
                    ok = False
        if ok:
            self.valuables_to_check.append((where, key, rows))
        return ok

    def facts_shape(self, where, etype, attrs):
        """Declared facts (vocab.json fact_attribute): a value, or {"value", "claim"}."""
        ok = True
        for a, raw in attrs.items():
            fa = FACT_ATTRS.get(a)
            if fa is None or fa.get("entity_type") not in (None, etype) or raw is None:
                continue
            val, ck = (raw.get("value"), raw.get("claim")) if isinstance(raw, dict) else (raw, None)
            if isinstance(raw, dict) and set(raw) - {"value", "claim"}:
                self.err(where, f"attrs.{a}: a fact is a value, or an object with value and claim")
                ok = False
                continue
            vt = fa.get("value_type")
            good = ((vt == "number" and isinstance(val, (int, float)) and not isinstance(val, bool))
                    or (vt == "boolean" and isinstance(val, bool))
                    or (vt == "text" and isinstance(val, str) and val.strip()))
            if not good:
                self.err(where, f"attrs.{a}: {val!r} is not a {vt}")
                ok = False
            elif ck is not None:
                if not isinstance(ck, str):
                    self.err(where, f"attrs.{a}.claim: not a note key")
                    ok = False
                else:
                    self.fact_claims_to_check.append((f"{where}.attrs.{a}.claim", ck))
        return ok

    def valuables_refs(self):
        """Each row's claim must exist and name the site, and the item when there is one."""
        for where, ck in self.fact_claims_to_check:
            self.claim_exists(ck, where)
        for where, key, rows in self.valuables_to_check:
            for i, v in enumerate(rows):
                wi = f"{where}.valuables[{i}]"
                if v.get("item") and not self.entity_exists(v["item"], wi + ".item"):
                    continue
                if not self.claim_exists(v["claim"], wi + ".claim"):
                    continue
                linked = set(self.d.claims()[v["claim"]][1].get("entities") or [])
                for need in [key] + ([v["item"]] if v.get("item") else []):
                    if need not in linked:
                        self.err(wi, f"claim `{v['claim']}` does not name `{need}` (add it to the claim's entities)")
                vc = v.get("value_claim")
                if vc and self.claim_exists(vc, wi + ".value_claim"):
                    about = set(self.d.claims()[vc][1].get("entities") or [])
                    if not v.get("value_note_kind") and not ({key, v.get("item")} & about):
                        self.err(wi, f"value_claim `{vc}` names neither the item nor the site")

    def check_value(self, where, field, v):
        chapters = self.d.chapters()
        ok = {
            "spoiler": lambda: v in (0, 1, 2, 3), "action_spoiler": lambda: v is None or v in (0, 1, 2, 3),
            "window": lambda: v is None or v in ("before", "during", "after", "about"),
            "impact": lambda: v in (1, 2, 3), "status": lambda: v in self.v["status"],
            "kind": lambda: v in self.v["kind"],
            "chapter_from": lambda: v is None or v in chapters, "chapter_to": lambda: v is None or v in chapters,
            "chapter": lambda: v is None or v in chapters,
            "dispute": lambda: v is None or (isinstance(v, str) and DISPUTE_KEY_RE.match(v)),
            "text": lambda: isinstance(v, str) and 0 < len(v.strip()) <= 240,
            "detail": lambda: v is None or isinstance(v, str), "action": lambda: v is None or isinstance(v, str),
            "summary": lambda: isinstance(v, str) and v.strip(), "name": lambda: isinstance(v, str) and v.strip(),
            "first_seen": lambda: v is None or is_date(v), "last_checked": lambda: is_date(v),
            "version": lambda: v is None or isinstance(v, str),
            "asks": lambda: v is None or (isinstance(v, list) and len(v) <= 16 and all(
                isinstance(a, str) and 4 <= len(a.strip()) <= 120 for a in v)),
            "patched_by": lambda: v is None or (isinstance(v, list) and all(
                isinstance(x, dict) and set(x) <= {"patch", "effect", "note"}
                and self.entity_exists(x.get("patch"), where, {"patch"}) for x in v)),
            "related": lambda: v is None or (isinstance(v, list) and all(
                isinstance(x, dict) and set(x) <= {"type", "claim", "note"} and x.get("type") in self.v["claim_relation"]
                and isinstance(x.get("claim"), str) and self.claim_exists(x["claim"], where) for x in v)),
            "spoils_until": lambda: v is None or v in chapters or (isinstance(v, str) and v.startswith(("mission:", "chapter:"))
                                                                     and self.entity_exists(v, where, {"mission", "chapter"})),
        }[field]()
        if not ok:
            self.err(where, f"{field} {v!r} is not a valid value")
        return bool(ok)

    def mark(self, kind, stem):
        self.d.touched[f"data/{kind}/{stem}.json"] += 1

    # -- the sections --------------------------------------------------------
    def new_sources(self, rows, w):
        for i, s in enumerate(rows):
            wi = f"{w} new_sources[{i}]"
            if not isinstance(s, dict) or not self.unknown(wi, s, SOURCE_FIELDS):
                continue
            dom, url = s.get("domain"), norm_url(s.get("url"))
            if dom not in self.d.domains("sources"):
                self.err(wi, f"domain {dom!r} has no sources file")
                continue
            if not (isinstance(url, str) and re.match(r"^https?://\S+$", url)):
                self.err(wi, f"url {s.get('url')!r} is not http(s)")
                continue
            if s.get("tier") not in (1, 2, 3, 4, 5) or s.get("kind") not in self.v["source_kind"] \
                    or s.get("access") not in self.v["access"] or not is_date(s.get("retrieved")):
                self.err(wi, "needs tier 1-5, a known kind, a known access and a retrieved date")
                continue
            if title_grade_bad(s):
                self.err(wi, title_grade_bad(s))
                continue
            row = {k: v for k, v in s.items() if k != "domain"}
            rows_ = self.d.files[("sources", dom)]
            same = [r for r in rows_ if norm_url(r["url"]) == url]
            if same:
                if same[0] != row:
                    self.err(wi, f"<{url}> already exists in sources/{dom}.json with different fields")
                continue
            rows_.append(row)
            self.mark("sources", dom)

    def new_entities(self, rows, w):
        for i, e in enumerate(rows):
            wi = f"{w} new_entities[{i}]"
            if not isinstance(e, dict) or not self.unknown(wi, e, ENTITY_FIELDS):
                continue
            key, dom = e.get("id"), e.get("domain")
            m = ENTITY_KEY_RE.match(key) if isinstance(key, str) else None
            if not m or m.group(1) not in self.v["entity_type"] or e.get("type", m.group(1)) != m.group(1):
                self.err(wi, f"id {key!r} must be `<type>:<slug>` with a known type matching `type`")
                continue
            if dom not in self.d.domains("entities"):
                self.err(wi, f"domain {dom!r} has no entities file")
                continue
            if key in self.d.redirect:
                self.err(wi, f"`{key}` is a retired key; pick another")
                continue
            if not (self.check_value(wi, "name", e.get("name")) and self.check_value(wi, "summary", e.get("summary"))
                    and self.check_value(wi, "spoiler", e.get("spoiler")) and self.check_value(wi, "chapter", e.get("chapter"))):
                continue
            attrs = e.get("attrs") or {}
            if not self.unknown(wi + ".attrs", attrs, ATTRS.get(m.group(1), set()) | {"missable"}):
                continue
            if attrs.get("valuables") is not None and not self.valuables_shape(wi, key, attrs["valuables"]):
                continue
            if not self.facts_shape(wi, m.group(1), attrs):
                continue
            row = {"id": key, "type": m.group(1), "name": e["name"], "summary": e["summary"], "spoiler": e["spoiler"],
                   "chapter": e.get("chapter"), "aliases": e.get("aliases") or [], "attrs": attrs,
                   "sources": e.get("sources") or []}
            for u in row["sources"]:
                if norm_url(u) not in self.d.urls():
                    self.err(wi, f"source <{u}> is in no sources file (add it under new_sources)")
            existing = [x for d, x in self.d.entities().get(key, []) if d == dom]
            if existing:
                if ordered(existing[0], ENTITY_ORDER) != ordered(row, ENTITY_ORDER):
                    self.err(wi, f"`{key}` already exists in entities/{dom}.json with different fields")
                continue
            self.d.files[("entities", dom)].append(row)
            self.mark("entities", dom)

    def new_claims(self, rows, w):
        for i, c in enumerate(rows):
            wi = f"{w} new_claims[{i}]"
            if not isinstance(c, dict) or not self.unknown(wi, c, CLAIM_FIELDS):
                continue
            key = c.get("id")
            m = CLAIM_KEY_RE.match(key) if isinstance(key, str) else None
            if not m or m.group(1) not in self.d.domains("claims"):
                self.err(wi, f"id {key!r} must be `<domain>.<slug>` for a domain with a claims file")
                continue
            if key in self.d.redirect:
                self.err(wi, f"`{key}` is a retired key; pick another")
                continue
            ok = all(self.check_value(wi, f, c.get(f)) for f in ("text", "kind", "status", "spoiler", "impact"))
            ok &= all(self.check_value(wi, f, c.get(f)) for f in ("chapter_from", "chapter_to", "dispute", "spoils_until",
                                                                  "action_spoiler", "window") if f in c)
            links = c.get("sources") or []
            if not links and c.get("status") != "debunked":
                self.err(wi, "a claim needs at least one source link")
                ok = False
            for j, s in enumerate(links):
                if not isinstance(s, dict) or not self.unknown(f"{wi}.sources[{j}]", s, set(LINK_ORDER)):
                    ok = False
                    continue
                if norm_url(s.get("url")) not in self.d.urls():
                    self.err(f"{wi}.sources[{j}]", f"<{s.get('url')}> is in no sources file (add it under new_sources)")
                    ok = False
                if s.get("stance") not in self.v["stance"] or s.get("access") not in self.v["access"]:
                    self.err(f"{wi}.sources[{j}]", "stance or access not in the vocabulary")
                    ok = False
                if s.get("basis") is not None and s["basis"] not in self.v["basis"]:
                    self.err(f"{wi}.sources[{j}]", f"basis {s['basis']!r} not in the vocabulary")
                    ok = False
            for ek in c.get("entities") or []:
                ok &= self.entity_exists(ek, f"{wi}.entities")
            for a in c.get("audience") or []:
                if a not in self.v["audience"]:
                    self.err(wi, f"audience {a!r} unknown")
                    ok = False
            if not ok:
                continue
            existing = self.d.claims().get(key)
            if existing:
                if ordered(existing[1], CLAIM_ORDER) != ordered(c, CLAIM_ORDER):
                    self.err(wi, f"claim `{key}` already exists with different fields")
                continue
            self.d.files[("claims", m.group(1))].append(dict(c))
            self.mark("claims", m.group(1))

    def source_edits(self, edits, w):
        """sources: {url: {set: {...}, why}}. A URL filed under several domains is edited in each."""
        for url, ed in sorted(edits.items()):
            wi = f"{w} sources[{url}]"
            if not isinstance(ed, dict) or not self.unknown(wi, ed, {"set", "why"}):
                continue
            sets = ed.get("set") or {}
            if not self.unknown(wi + ".set", sets, SOURCE_SET_FIELDS):
                continue
            if "access" in sets and sets["access"] not in self.v["access"]:
                self.err(wi, f"access {sets['access']!r} not in the vocabulary")
                continue
            if "tier" in sets and sets["tier"] not in (1, 2, 3, 4, 5):
                self.err(wi, f"tier {sets['tier']!r} is not 1 to 5")
                continue
            if title_grade_bad(sets):
                self.err(wi, title_grade_bad(sets))
                continue
            bad = [f for f in ("retrieved", "published") if sets.get(f) is not None and not is_date(sets[f])]
            if bad:
                self.err(wi, f"{bad} must be ISO dates")
                continue
            if "copy_of" in sets:
                if not (isinstance(ed.get("why"), str) and ed["why"].strip()):
                    self.err(wi, "copy_of needs a why (what shows the page repeats the other)")
                    continue
                bad = self.copy_of_bad(norm_url(url), sets["copy_of"])
                if bad:
                    self.err(wi, bad)
                    continue
                if sets["copy_of"] is not None:
                    sets = dict(sets, copy_of=norm_url(sets["copy_of"]))
            want, hit = norm_url(url), False
            for (kind, stem), rows in self.d.files.items():
                if kind != "sources":
                    continue
                for row in rows:
                    if norm_url(row.get("url")) != want:
                        continue
                    hit = True
                    before = json.dumps(row, sort_keys=True)
                    row.update(sets)
                    if json.dumps(row, sort_keys=True) != before:
                        self.mark("sources", stem)
            if not hit:
                self.err(wi, "is in no sources file (add it under new_sources)")

    def copy_of_bad(self, url, target):
        """A copy names its original, and the original names none: chains are refused, so
        every copy points straight at its root (tools/README.md, "a source that repeats
        another"). None clears the mark."""
        if target is None:
            return None
        if not (isinstance(target, str) and re.match(r"^https?://\S+$", target)):
            return f"copy_of {target!r} is not an http(s) URL"
        target = norm_url(target)
        if target == url:
            return "copy_of names the row itself"
        rows = [r for (kind, _), rs in self.d.files.items() if kind == "sources" for r in rs]
        root = [r for r in rows if norm_url(r.get("url")) == target]
        if not root:
            return f"copy_of <{target}> is in no sources file (add the original first, under new_sources)"
        if any(r.get("copy_of") for r in root):
            return f"copy_of <{target}> is itself a copy of <{root[0].get('copy_of')}>: point at that root instead"
        copies = [r["url"] for r in rows if r.get("copy_of") and norm_url(r["copy_of"]) == url]
        if copies:
            return f"<{url}> is the original of {len(copies)} row(s) (<{copies[0]}>, ...): it cannot be a copy itself"
        return None

    def claim_source_links(self, rows, w):
        """claim_sources: add a source link to a claim, or update the stance, access, basis or note of one it has."""
        for i, ln in enumerate(rows):
            wi = f"{w} claim_sources[{i}]"
            if not isinstance(ln, dict) or not self.unknown(wi, ln, CLAIM_SOURCE_FIELDS):
                continue
            key, url = ln.get("claim"), ln.get("url")
            if not self.claim_exists(key, wi):
                continue
            if norm_url(url) not in self.d.urls():
                self.err(wi, f"<{url}> is in no sources file (add it under new_sources)")
                continue
            if ln.get("stance") not in self.v["stance"] or ln.get("access") not in self.v["access"]:
                self.err(wi, "stance or access not in the vocabulary")
                continue
            if ln.get("basis") is not None and ln["basis"] not in self.v["basis"]:
                self.err(wi, f"basis {ln['basis']!r} not in the vocabulary")
                continue
            stem, c = self.d.claims()[key]
            links = c.setdefault("sources", [])
            new = {k: ln.get(k) for k in ("url", "stance", "access", "basis", "note") if k in ln}
            new.setdefault("note", None)
            cur = next((x for x in links if norm_url(x.get("url")) == norm_url(url)), None)
            before = json.dumps(links, sort_keys=True)
            if cur is None:
                links.append(new)
            else:
                cur.update({k: v for k, v in new.items() if k != "url"})
            if json.dumps(links, sort_keys=True) != before:
                self.mark("claims", stem)

    def claim_edits(self, edits, w):
        for key, ed in sorted(edits.items()):
            wi = f"{w} claims[{key}]"
            if not isinstance(ed, dict) or not self.unknown(wi, ed, CLAIM_EDIT_FIELDS) or not self.claim_exists(key, wi):
                continue
            stem, c = self.d.claims()[key]
            sets = ed.get("set") or {}
            if not self.unknown(wi + ".set", sets, CLAIM_SET_FIELDS):
                continue
            if NEEDS_WHY & set(sets) and not (isinstance(ed.get("why"), str) and ed["why"].strip()):
                self.err(wi, f"setting {sorted(NEEDS_WHY & set(sets))} needs a `why`")
                continue
            if not all(self.check_value(wi, f, v) for f, v in sets.items()):
                continue
            # entities_first: the entry the note is about, moved to the front of its links.
            # The first link decides which page leads with the note, so the order needs a reason.
            first = ed.get("entities_first")
            if first is not None:
                if not (isinstance(first, str) and first):
                    self.err(wi, "entities_first must be one entity key")
                    continue
                if not (isinstance(ed.get("why"), str) and ed["why"].strip()):
                    self.err(wi, "entities_first needs a `why`")
                    continue
                if first in (ed.get("entities_remove") or []):
                    self.err(wi, f"entities_first {first!r} is also in entities_remove")
                    continue
                if first not in (c.get("entities") or []) and first not in (ed.get("entities_add") or []):
                    self.err(wi, f"entities_first {first!r} is not linked to the claim (add it with entities_add)")
                    continue
            before = json.dumps(c, sort_keys=True)
            for f, v in sets.items():
                if v is None and f in ("action", "action_spoiler", "spoils_until"):
                    c.pop(f, None)          # v2-only fields are omitted when empty
                else:
                    c[f] = v
            for field, add, rem in (("audience", "audiences_add", "audiences_remove"), ("tags", "tags_add", "tags_remove"),
                                    ("entities", "entities_add", "entities_remove")):
                cur = list(c.get(field) or [])
                for x in ed.get(add) or []:
                    if field == "audience" and x not in self.v["audience"]:
                        self.err(wi, f"audience {x!r} unknown")
                        continue
                    if field == "tags" and not (isinstance(x, str) and SLUG_RE.match(x)):
                        self.err(wi, f"tag {x!r} is not kebab case")
                        continue
                    if field == "entities" and not self.entity_exists(x, f"{wi}.{add}"):
                        continue
                    if x not in cur:
                        cur.append(x)
                for x in ed.get(rem) or []:
                    if x in cur:
                        cur.remove(x)
                if field == "entities" and first in cur:
                    cur.remove(first)
                    cur.insert(0, first)
                c[field] = cur
            if json.dumps(c, sort_keys=True) != before:
                self.mark("claims", stem)

    def entity_edits(self, edits, w):
        for key, ed in sorted(edits.items()):
            wi = f"{w} entities[{key}]"
            if not isinstance(ed, dict) or not self.unknown(wi, ed, ENTITY_EDIT_FIELDS) or not self.entity_exists(key, wi):
                continue
            rows = self.d.entities()[key]
            owners = self.v["owners"]
            owner = owners.get(key.split(":")[0])
            stem, e = next(((d, x) for d, x in rows if d == owner), rows[0])   # the row the build keeps
            sets = ed.get("set") or {}
            if not self.unknown(wi + ".set", sets, ENTITY_SET_FIELDS):
                continue
            if not all(self.check_value(wi, f, v) for f, v in sets.items()):
                continue
            attrs = ed.get("attrs") or {}
            if not self.unknown(wi + ".attrs", attrs, ATTRS.get(e["type"], set()) | {"missable"}):
                continue
            if attrs.get("valuables") is not None and not self.valuables_shape(wi, e["id"], attrs["valuables"]):
                continue
            if not self.facts_shape(wi, e["type"], attrs):
                continue
            mis = attrs.get("missable")
            if isinstance(mis, dict):
                if not self.unknown(wi + ".attrs.missable", mis, MISSABLE_FIELDS):
                    continue
                if mis.get("recovery") is not None and mis["recovery"] not in self.v["recovery"]:
                    self.err(wi, f"missable.recovery {mis['recovery']!r} unknown")
                    continue
                if mis.get("stakes") is not None and mis["stakes"] not in self.v["stakes"]:
                    self.err(wi, f"missable.stakes {mis['stakes']!r} unknown")
                    continue
                if mis.get("cutoff") is not None and not self.entity_exists(mis["cutoff"], wi + ".missable.cutoff", {"mission", "chapter"}):
                    continue
                if mis.get("window") is not None and mis["window"] not in ("before", "during", "risk"):
                    self.err(wi, f"missable.window {mis['window']!r} is not 'before', 'during' or 'risk'")
                    continue
                if mis.get("claim") is not None and not self.claim_exists(mis["claim"], wi + ".missable.claim"):
                    continue
            before = json.dumps(e, sort_keys=True)
            e.update(sets)
            for a, v in attrs.items():
                e.setdefault("attrs", {})[a] = v
            for a in ed.get("aliases_add") or []:
                if isinstance(a, str) and a.strip() and a not in e.setdefault("aliases", []):
                    e["aliases"].append(a)
            if json.dumps(e, sort_keys=True) != before:
                self.mark("entities", stem)
            gone = [a for a in ed.get("aliases_remove") or [] if isinstance(a, str)]
            if gone:
                if not ed.get("why"):
                    self.err(wi, "aliases_remove needs a why")
                    continue
                held = {a for _, x in rows for a in x.get("aliases") or []}
                for a in gone:
                    if a not in held:
                        self.err(wi, f"aliases_remove: {a!r} is not an alias of this entity")
                for dstem, x in rows:
                    kept = [a for a in x.get("aliases") or [] if a not in gone]
                    if kept != (x.get("aliases") or []):
                        x["aliases"] = kept
                        self.mark("entities", dstem)

    def new_disputes(self, rows, w):
        have = {d.get("key") for d in self.d.disputes}
        for i, r in enumerate(rows):
            wi = f"{w} new_disputes[{i}]"
            if not isinstance(r, dict) or not self.unknown(wi, r, DISPUTE_FIELDS):
                continue
            key = r.get("key")
            if not isinstance(key, str) or not DISPUTE_KEY_RE.match(key):
                self.err(wi, f"key {key!r} is not a dispute key (dispute.<slug>)")
                continue
            if not (isinstance(r.get("question"), str) and r["question"].strip().endswith("?")):
                self.err(wi, "question must be a question")
                continue
            if not (isinstance(r.get("settle_by"), str) and r["settle_by"].strip()):
                self.err(wi, "settle_by is required: what observation would settle it")
                continue
            if not is_date(r.get("opened_on")):
                self.err(wi, "opened_on must be a date (YYYY-MM-DD)")
                continue
            if key in have:
                same = next(d for d in self.d.disputes if d.get("key") == key)
                if any(same.get(f) != r.get(f) for f in ("question", "settle_by")):
                    self.err(wi, "this dispute already exists with a different question or settle_by")
                continue
            self.d.disputes.append({"key": key, "question": r["question"], "settle_by": r["settle_by"],
                                    "opened_on": r["opened_on"], "resolved_on": None, "resolution": None,
                                    "resolved_run": None})
            have.add(key)
            self.d.touched["data/disputes.json"] += 1

    def checklist_edits(self, edits, w):
        for key, ed in sorted(edits.items()):
            wi = f"{w} checklists[{key}]"
            if not isinstance(ed, dict) or not self.unknown(wi, ed, CHECKLIST_EDIT_FIELDS):
                continue
            if key not in self.d.checklists:
                self.err(wi, "no such checklist")
                continue
            if not ed.get("why"):
                self.err(wi, "a checklist edit needs a why")
                continue
            path, doc = self.d.checklists[key]
            items = {it.get("key"): it for it in doc.get("items") or []}
            for ikey, ie in sorted((ed.get("items") or {}).items()):
                wj = f"{wi}.items[{ikey}]"
                if ikey not in items:
                    self.err(wj, "no such item")
                    continue
                if not isinstance(ie, dict) or not self.unknown(wj, ie, {"set"}):
                    continue
                sets = ie.get("set") or {}
                if not self.unknown(wj + ".set", sets, CHECKLIST_ITEM_SET_FIELDS):
                    continue
                if any(v is not None and not isinstance(v, str) for v in sets.values()):
                    self.err(wj, "label, note and group are text or null")
                    continue
                it = items[ikey]
                before = json.dumps(it, sort_keys=True)
                for f, v in sets.items():
                    if v is None:
                        it.pop(f, None)
                    else:
                        it[f] = v
                if json.dumps(it, sort_keys=True) != before:
                    self.d.touched["data/checklists/" + path.name] += 1

    def relations(self, rows, w):
        for i, r in enumerate(rows):
            wi = f"{w} relations[{i}]"
            if not isinstance(r, dict) or not self.unknown(wi, r, RELATION_FIELDS):
                continue
            if r.get("relation") not in self.v["relation"]:
                self.err(wi, f"relation {r.get('relation')!r} unknown")
                continue
            ok = self.entity_exists(r.get("from"), wi + ".from") & self.entity_exists(r.get("to"), wi + ".to")
            if r.get("claim") is not None:
                ok &= self.claim_exists(r["claim"], wi + ".claim")
            if not ok:
                continue
            same = [x for x in self.d.relations if (x.get("from"), x.get("relation"), x.get("to")) ==
                    (r["from"], r["relation"], r["to"])]
            if same:
                if same[0] != r:
                    self.err(wi, "this edge already exists with a different claim or note")
                continue
            self.d.relations.append(dict(r))
            self.d.touched["data/relations.json"] += 1

    def apply(self, patch, w):
        if not isinstance(patch, dict):
            self.err(w, "top level must be an object")
            return
        self.unknown(w, patch, TOP_FIELDS)      # reported; the known sections are still checked
        # new objects first, so edits and relations in the same patch can use them
        self.new_sources(patch.get("new_sources") or [], w)
        self.new_entities(patch.get("new_entities") or [], w)
        self.new_disputes(patch.get("new_disputes") or [], w)
        self.new_claims(patch.get("new_claims") or [], w)
        self.source_edits(patch.get("sources") or {}, w)
        self.claim_edits(patch.get("claims") or {}, w)
        self.claim_source_links(patch.get("claim_sources") or [], w)
        self.entity_edits(patch.get("entities") or {}, w)
        self.checklist_edits(patch.get("checklists") or {}, w)
        self.relations(patch.get("relations") or [], w)
        self.valuables_refs()
        for n in patch.get("notes") or []:
            print(f"NOTE {w}: {n}")


def write(data):
    out = {}
    for (kind, stem), rows in data.files.items():
        if f"data/{kind}/{stem}.json" not in data.touched:
            continue
        if kind == "claims":
            rows = [ordered(dict(c, sources=[ordered(s, LINK_ORDER) for s in c.get("sources") or []]), CLAIM_ORDER) for c in rows]
        elif kind == "entities":
            rows = [ordered(e, ENTITY_ORDER) for e in rows]
        else:
            rows = [ordered(s, SOURCE_ORDER) for s in rows]
        out[DATA / kind / f"{stem}.json"] = dump(rows)
    if "data/relations.json" in data.touched:
        out[DATA / "relations.json"] = dump(data.relations)
    if "data/disputes.json" in data.touched:
        out[DATA / "disputes.json"] = json.dumps(data.disputes_doc, indent=1, ensure_ascii=False) + chr(10)
    for path, doc in data.checklists.values():
        if "data/checklists/" + path.name in data.touched:
            out[path] = dump(doc)
    written = []
    for path, text in out.items():
        if not path.exists() or path.read_text(encoding="utf-8") != text:
            path.write_text(text, encoding="utf-8", newline="\n")
            written.append(path.relative_to(DATA.parent).as_posix())
    return written


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("patches", nargs="+", help="patch files (docs/editorial/patch-*.json)")
    ap.add_argument("--dry-run", action="store_true", help="check and summarise; write nothing")
    args = ap.parse_args(argv)
    vocab = codes()
    vfile = json.loads((DATA / "vocab.json").read_text(encoding="utf-8"))
    vocab["owners"] = vfile.get("entity_owner", {})
    for fa in vfile.get("fact_attribute") or []:
        if fa["code"] in ("territory", "giver_name"):      # filled by the build from other fields
            continue
        FACT_ATTRS[fa["code"]] = fa
        # An any-kind fact applies to every kind: the built-in ones and those declared in
        # vocab (D-067), whether or not their own rows were read yet.
        for t in ([fa["entity_type"]] if fa.get("entity_type") else set(ATTRS) | set((vfile.get("lookups") or {}).get("entity_type") or {})):
            ATTRS.setdefault(t, set()).add(fa["code"])
    data = Data()
    p = Patcher(data, vocab)
    for name in args.patches:
        path = Path(name)
        try:
            patch = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as e:
            p.err(name, f"unreadable: {e}")
            continue
        p.apply(patch, path.name)
    # The build's claim-window rule (schema 11), on the data as patched, with
    # the build's own line, so a dry run says what the build would refuse.
    for k, mi in windows_unplaced([e for (kd, _), rows in data.files.items() if kd == "entities" for e in rows],
                                  [c for (kd, _), rows in data.files.items() if kd == "claims" for c in rows],
                                  [doc for _, doc in data.checklists.values()], data.redirect):
        p.err("window", window_unplaced_line(k, mi))
    if p.errors:
        print(f"REFUSED: {len(p.errors)} problem(s); nothing written")
        for e in p.errors:
            print("  " + e)
        return 1
    print("Changes per file" + (" (dry run, nothing written)" if args.dry_run else "") + ":")
    for f, n in sorted(data.touched.items()):
        print(f"  {n:4d}  {f}")
    if not data.touched:
        print("  none: every patch is already applied")
    if not args.dry_run:
        written = write(data)
        print(f"Files written: {len(written)}. Now run: python tools/build.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
