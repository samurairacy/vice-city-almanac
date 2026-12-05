#!/usr/bin/env python3
"""Lint the authoring files under data/ against the research contract.

    python tools/intake_lint.py            # all domains
    python tools/intake_lint.py economy    # one domain

Stdlib only. Errors make the exit code 1. Warnings do not: they are the
overseer's reading list (dangling entity references, a status the evidence
does not earn, a source two domains tier differently).

The rules are blueprint/01-research-contract.md. This file and that one must
agree: change them together.
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

SOURCE_KINDS = {"official", "patch-notes", "review", "guide", "news", "database",
                "wiki", "forum-thread", "forum-comment", "video", "llm-report"}
ACCESS = {"read", "snippet", "relay"}
STANCE = {"supports", "contradicts", "mentions"}
CLAIM_KINDS = {"fact", "mechanic", "hidden-feature", "tip", "strategy", "warning",
               "exploit", "bug", "recommendation", "sentiment", "rumour",
               "easter-egg", "meta"}
STATUSES = {"confirmed", "reported", "anecdotal", "lead", "disputed", "patched",
            "debunked"}
AUDIENCES = {"beginner", "casual", "optimiser", "completionist", "midgame",
             "curious"}
ENTITY_TYPES = {"chapter", "mission", "character", "region", "location", "weapon",
                "gear", "vehicle", "app", "system", "stat", "activity", "setting",
                "control", "collectible-set", "collectible", "trophy", "item",
                "cheat", "patch", "faction", "media", "term"}
PLATFORMS = {None, "ps5", "xbox"}

DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ENTITY_ID = re.compile(r"^([a-z-]+):([a-z0-9]+(?:-[a-z0-9]+)*)$")
CLAIM_ID = re.compile(r"^([a-z-]+)\.([a-z0-9]+(?:-[a-z0-9]+)*)$")
DISPUTE_ID = re.compile(r"^dispute\.[a-z0-9]+(?:-[a-z0-9]+)*$")
TAG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

errors, warnings = [], []


def err(where, msg):
    errors.append(f"{where}: {msg}")


def warn(where, msg):
    warnings.append(f"{where}: {msg}")


def load(kind, domain):
    path = DATA / kind / f"{domain}.json"
    if not path.exists():
        return None
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        err(f"{kind}/{domain}.json", f"does not parse: {e}")
        return []
    if not isinstance(rows, list):
        err(f"{kind}/{domain}.json", "top level must be an array")
        return []
    return rows


def is_date(v, allow_null=True):
    if v is None:
        return allow_null
    return isinstance(v, str) and bool(DATE.match(v))


def norm_url(u):
    return u.strip().rstrip("/") if isinstance(u, str) else u


def main(argv):
    domains = sorted({p.stem for k in ("sources", "entities", "claims")
                      for p in (DATA / k).glob("*.json")})
    only = set(argv[1:])
    sources = {}          # normalised url -> (domain, row)
    entities = {}         # id -> domain
    claims = {}           # id -> (domain, row)
    disputes = defaultdict(list)

    # ---- sources -------------------------------------------------------
    for d in domains:
        for i, s in enumerate(load("sources", d) or []):
            w = f"sources/{d}.json[{i}]"
            url = s.get("url")
            if not isinstance(url, str) or not url.startswith("http"):
                err(w, f"url missing or not http(s): {url!r}")
                continue
            w = f"sources/{d}.json <{url[:70]}>"
            for f in ("title", "publisher"):
                if not s.get(f):
                    err(w, f"{f} missing")
            if s.get("kind") not in SOURCE_KINDS:
                err(w, f"kind {s.get('kind')!r} not in vocabulary")
            if s.get("tier") not in (1, 2, 3, 4, 5):
                err(w, f"tier {s.get('tier')!r} must be 1..5")
            if not is_date(s.get("published")):
                err(w, f"published {s.get('published')!r} is not YYYY-MM-DD or null")
            if not is_date(s.get("retrieved"), allow_null=False):
                err(w, f"retrieved {s.get('retrieved')!r} is not YYYY-MM-DD")
            if s.get("access") not in ACCESS:
                err(w, f"access {s.get('access')!r} not in {sorted(ACCESS)}")
            if s.get("kind") == "llm-report" and s.get("tier") != 5:
                err(w, "an llm-report is tier 5")
            key = norm_url(url)
            if key in sources:
                od, orow = sources[key]
                if orow.get("tier") != s.get("tier"):
                    warn(w, f"tier {s.get('tier')} here, tier {orow.get('tier')} in {od}")
                # prefer the row that was actually read
                if orow.get("access") != "read" and s.get("access") == "read":
                    sources[key] = (d, s)
            else:
                sources[key] = (d, s)

    # ---- entities ------------------------------------------------------
    for d in domains:
        for i, e in enumerate(load("entities", d) or []):
            eid = e.get("id")
            w = f"entities/{d}.json[{i}] {eid}"
            m = ENTITY_ID.match(eid) if isinstance(eid, str) else None
            if not m:
                err(w, "id must be <type>:<kebab-slug>")
                continue
            if m.group(1) not in ENTITY_TYPES:
                err(w, f"type prefix {m.group(1)!r} not in vocabulary")
            if e.get("type") != m.group(1):
                err(w, f"type {e.get('type')!r} does not match id prefix")
            if not e.get("name"):
                err(w, "name missing")
            if not e.get("summary"):
                warn(w, "summary missing")
            if e.get("spoiler") not in (0, 1, 2, 3):
                err(w, f"spoiler {e.get('spoiler')!r} must be 0..3")
            if e.get("chapter") is not None and not isinstance(e.get("chapter"), int):
                err(w, "chapter must be an integer or null")
            if not isinstance(e.get("attrs", {}), dict):
                err(w, "attrs must be an object")
            for u in e.get("sources", []) or []:
                if norm_url(u) not in sources:
                    warn(w, f"cites a source no sources file defines: {u[:70]}")
            if eid in entities:
                warn(w, f"also defined in {entities[eid]}")
            else:
                entities[eid] = d

    # ---- claims --------------------------------------------------------
    dangling = Counter()
    for d in domains:
        for i, c in enumerate(load("claims", d) or []):
            cid = c.get("id")
            w = f"claims/{d}.json[{i}] {cid}"
            m = CLAIM_ID.match(cid) if isinstance(cid, str) else None
            if not m:
                err(w, "id must be <domain>.<kebab-slug>")
                continue
            if m.group(1) != d:
                err(w, f"id prefix {m.group(1)!r} is not the file's domain {d!r}")
            if cid in claims:
                err(w, "duplicate claim id")
                continue
            claims[cid] = (d, c)
            text = c.get("text")
            if not text or not isinstance(text, str):
                err(w, "text missing")
            elif len(text) > 240:
                warn(w, f"text is {len(text)} characters (limit 240)")
            if c.get("kind") not in CLAIM_KINDS:
                err(w, f"kind {c.get('kind')!r} not in vocabulary")
            status = c.get("status")
            if status not in STATUSES:
                err(w, f"status {status!r} not in vocabulary")
            if c.get("spoiler") not in (0, 1, 2, 3):
                err(w, f"spoiler {c.get('spoiler')!r} must be 0..3")
            for f in ("chapter_from", "chapter_to"):
                v = c.get(f)
                if v is not None and not (isinstance(v, int) and 1 <= v <= 9):
                    err(w, f"{f} {v!r} must be an integer or null")
            cf, ct = c.get("chapter_from"), c.get("chapter_to")
            if isinstance(cf, int) and isinstance(ct, int) and cf > ct:
                err(w, "chapter_from is after chapter_to")
            if c.get("platform") not in PLATFORMS:
                err(w, f"platform {c.get('platform')!r} must be ps5, xbox or null")
            for a in c.get("audience", []) or []:
                if a not in AUDIENCES:
                    err(w, f"audience {a!r} not in vocabulary")
            for t in c.get("tags", []) or []:
                if not isinstance(t, str) or not TAG.match(t):
                    err(w, f"tag {t!r} is not kebab-case")
            if c.get("impact") not in (None, 1, 2, 3):
                err(w, f"impact {c.get('impact')!r} must be 1..3")
            for f in ("first_seen", "last_checked"):
                if not is_date(c.get(f)):
                    err(w, f"{f} {c.get(f)!r} is not YYYY-MM-DD or null")
            for ref in c.get("entities", []) or []:
                em = ENTITY_ID.match(ref) if isinstance(ref, str) else None
                if not em or em.group(1) not in ENTITY_TYPES:
                    err(w, f"entity reference {ref!r} is malformed")
                elif ref not in entities:
                    dangling[ref] += 1
            links = c.get("sources") or []
            if not links:
                err(w, "no sources: a claim needs at least one")
            tiers_read, tiers_any, access_modes = [], [], set()
            for link in links:
                u = norm_url(link.get("url"))
                if u not in sources:
                    err(w, f"cites a source no sources file defines: {str(u)[:70]}")
                    continue
                if link.get("stance") not in STANCE:
                    err(w, f"stance {link.get('stance')!r} not in vocabulary")
                acc = link.get("access") or sources[u][1].get("access")
                if acc not in ACCESS:
                    err(w, f"access {acc!r} not in vocabulary")
                if link.get("stance") == "supports":
                    tier = sources[u][1].get("tier")
                    tiers_any.append(tier)
                    access_modes.add(acc)
                    if acc == "read":
                        tiers_read.append(tier)
            dk = c.get("dispute")
            if dk is not None:
                if not isinstance(dk, str) or not DISPUTE_ID.match(dk):
                    err(w, f"dispute key {dk!r} must look like dispute.<slug>")
                else:
                    disputes[dk].append(cid)
            if status == "disputed" and not dk:
                err(w, "status is disputed but there is no dispute key")
            # status versus evidence: a tripwire, reviewed by the overseer
            t1 = tiers_read.count(1)
            t2 = tiers_read.count(2)
            t3 = tiers_read.count(3)
            if status == "confirmed" and not (t1 or t2 >= 2 or (t2 and t3)):
                warn(w, f"confirmed, but sources read are tiers {sorted(tiers_read)}")
            if status == "reported" and not (t1 or t2 or t3 >= 2):
                warn(w, f"reported, but sources read are tiers {sorted(tiers_read)}")
            if status in ("confirmed", "reported") and not tiers_read:
                warn(w, f"{status} with no source actually read")
            if status == "anecdotal" and tiers_any and min(tiers_any) == 5:
                warn(w, "anecdotal, but the only support is machine synthesis: lead")

    for dk, ids in sorted(disputes.items()):
        if len(ids) < 2:
            warn(dk, f"only one claim carries this dispute key ({ids[0]})")

    # ---- report --------------------------------------------------------
    def keep(line):
        return not only or any(f"/{d}.json" in line or f" {d}." in line for d in only)

    shown_e = [e for e in errors if keep(e)]
    shown_w = [w for w in warnings if keep(w)]
    print(f"domains: {', '.join(domains) or '(none)'}")
    per = defaultdict(Counter)
    for cid, (d, c) in claims.items():
        per[d][c.get("status")] += 1
    for d in domains:
        if only and d not in only:
            continue
        n_s = sum(1 for (od, _) in sources.values() if od == d)
        n_e = sum(1 for od in entities.values() if od == d)
        st = ", ".join(f"{k} {v}" for k, v in sorted(per[d].items()))
        print(f"  {d:18} sources {n_s:4}  entities {n_e:4}  claims {sum(per[d].values()):4}  ({st})")
    print(f"totals: {len(sources)} sources, {len(entities)} entities, "
          f"{len(claims)} claims, {len(disputes)} disputes")
    if dangling and not only:
        print(f"dangling entity references: {len(dangling)} distinct")
        for ref, n in dangling.most_common(60):
            print(f"  {n:3}  {ref}")
    if shown_w:
        print(f"\n{len(shown_w)} warning(s):")
        for w in shown_w[:200]:
            print("  W", w)
    if shown_e:
        print(f"\n{len(shown_e)} error(s):")
        for e in shown_e[:200]:
            print("  E", e)
    print("\nFAIL" if shown_e else "\nOK")
    return 1 if shown_e else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
