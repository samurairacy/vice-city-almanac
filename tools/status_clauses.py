#!/usr/bin/env python3
"""Vice City Almanac: notes whose status may stand on part of a note.

Read-only over data/. Standard library only. Run from the repository root:

    python tools/status_clauses.py                 summary and lists
    python tools/status_clauses.py --json out.json  the same, as data
    python tools/status_clauses.py --status confirmed --list partial

The status rule (blueprint/01-research-contract.md) is applied to a note's
main claim: a note is as strong as the pages that carry its main claim, and a
side clause on a single page stands only when the text credits that page by
name. The build checks the count of pages (chk_status_above_evidence). It
cannot check which part of the note each page carries. This tool lists the
notes where a person must look, in three lists:

  thin       a `confirmed` note whose supporting, read, tier 1-2 links come
             from fewer than two distinct publishers. A tier 1 support (the
             contract's own rule) and the tier 2 plus first-hand tier 3 rule
             are shown in their own column, not hidden. Copies count as their
             original (`copy_of`), as in the build.
  partial    a note with a supporting link whose own note says the page backs
             only part of it ("only", "alone", "backs only", "partly", "does
             not give", ...). Listed with the matching words, so a reader can
             judge whether the part missing is the main claim.
  unreadable a `confirmed` note whose second publisher is a site no tool can
             read today (GTABase, AlcastHQ, Dot Esports, GameWith). Their
             access stays as recorded; this only shows how many confirmations
             lean on them.
  refused    (D-054) any note whose current status depends on a page from a
             site that refuses automated readers: without its supporting links
             to those sites, the evidence grade the build computes would fall
             below the note's status. Shown with the status the note would have
             without them. Notes whose status is not on the evidence ladder
             (disputed, patched, debunked) are listed when those links are all
             their reading support.

A note on any list is not wrong for being there. Each list is a place to
apply the main-claim rule by reading.
"""

from __future__ import annotations

import argparse
import glob
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

UNREADABLE = ("gtabase.com", "alcasthq.com", "dotesports.com", "gamewith")

# D-054: sites that refuse automated readers. Pages from them recorded as read
# may have been fetched by scripts that posed as a browser.
REFUSING = ("gtabase.com", "alcasthq.com", "dotesports.com", "trueachievements.com", "rockstarintel.com",
            "tweaktown.com", "playnews.gg", "esports.gg", "insider-gaming.com", "gamewith.jp", "gamewith.net",
            "libertycity.net")
# D-090: a picture may credit a refusing site only where the owner ruled on
# that site by name, and only when a person took it in a browser. The row
# states the ruling (`owner_ruling`). Notes and source links stay refused.
PICTURE_RULINGS = {"gtabase.com": "D-090"}
LADDER = ["lead", "anecdotal", "reported", "confirmed"]

# Words in a supporting link's note that say it backs part of the note.
PARTIAL = [
    ("backs only", r"\bbacks? only\b"),
    ("only", r"\bonly\b"),
    ("alone", r"\balone\b"),
    ("partly", r"\bpart(ly|ially)\b|\bpart of\b"),
    ("not the", r"\bnot the\b"),
    ("but not", r"\bbut not\b"),
    ("no X", r"\bno (price|count|figure|date|number|location|place|button|input|chapter|mention|timing|amount|map)\b"),
    ("does not", r"\b(does not|doesn't|did not|didn't) (give|say|state|name|list|mention|show|cover|confirm|include|carry)\b"),
    ("silent", r"\bsilent on\b|\bsays nothing\b|\bnothing on\b"),
]
PARTIAL_RE = [(name, re.compile(rx, re.I)) for name, rx in PARTIAL]

# "only" and "alone" are also words of content ("sold only at", "Chapter 1
# only", "Lucia alone"). It counts as a word about the page's reach only when a verb of
# reporting comes shortly before it ("gives the county only", "names only"),
# or a "no"/"not" follows it in the same clause ("names only, no places").
REACH_BEFORE = re.compile(r"\b(gives?|names?|lists?|says?|covers?|mentions?|shows?|confirms?|backs?|supports?|carries|"
                          r"attributes?|credits?|describes?|states?|has|holds?|rests?|relies?)\b[^.;:]{0,40}$", re.I)
REACH_AFTER = re.compile(r"^[^.;]{0,25}?[,;]?\s*\b(no|not|nothing)\b", re.I)


def load(pattern: str) -> list:
    out = []
    for f in sorted(glob.glob(str(ROOT / pattern))):
        out += json.load(open(f, encoding="utf-8"))
    return out


def norm_url(url):
    return url.strip().rstrip("/") if isinstance(url, str) else url


def load_sources() -> dict:
    """One row per URL, merged across files the way tools/build.py merges them:
    publisher names through vocab.json's aliases; one tier if the files agree,
    else vocab.json's publisher_tier, else the highest."""
    vocab = json.load(open(ROOT / "data" / "vocab.json", encoding="utf-8"))
    alias = vocab.get("publisher_alias", {})
    prefix = vocab.get("publisher_alias_prefix", {})
    ptier = vocab.get("publisher_tier", {})

    def canon(name):
        if not isinstance(name, str) or not name.strip():
            return None
        name = name.strip()
        if name in alias:
            return alias[name]
        for p, c in prefix.items():
            if name.startswith(p):
                return c
        return name

    groups = defaultdict(list)
    for s in load("data/sources/*.json"):
        u = norm_url(s.get("url"))
        if isinstance(u, str):
            groups[u].append(s)
    out = {}
    for u, rows in groups.items():
        publisher = next((canon(r.get("publisher")) for r in rows if canon(r.get("publisher"))), None)
        tiers = {r.get("tier") for r in rows if r.get("tier") in (1, 2, 3, 4, 5)}
        if not tiers:
            continue
        tier = tiers.pop() if len(tiers) == 1 else ptier.get(publisher, max(tiers))
        copy = next((norm_url(r.get("copy_of")) for r in rows if r.get("copy_of")), None)
        kind = next((r.get("kind") for r in rows if r.get("kind")), None)
        out[u] = dict(url=u, publisher=publisher, tier=tier, copy_of=copy, kind=kind)
    return out


def domain(url: str) -> str:
    m = re.match(r"https?://(www\.)?([^/]+)", url or "")
    return m.group(2).lower() if m else url


def refusing_host(url: str):
    d = domain(url)
    return next((h for h in REFUSING if d == h or d.endswith("." + h)), None)


def evidence_grade(links, original, own=None) -> str | None:
    """The grade v_claim_evidence (db/schema.sql) gives a list of links.
    D-053: the tier 2 plus tier 3 route needs a first-hand tier 3 page (its
    link's basis is observed, tested or testimony, or no basis is recorded and
    the page is not a wiki)."""
    own = own or original
    keys = defaultdict(set)
    first_hand = set()
    relay_t3 = support = mention = 0
    for x in links:
        o = original(x["url"])
        tier = o.get("tier")
        if x.get("stance") == "mentions":
            mention += 1
        if x.get("stance") != "supports":
            continue
        support += 1
        if x.get("access") == "relay" and tier == 3:
            relay_t3 += 1
        if x.get("access") != "read" or tier not in (1, 2, 3, 4):
            continue
        key = ("source:" + (o.get("url") or norm_url(x["url"]))) if tier == 3 else ("publisher:" + (o.get("publisher") or domain(x["url"])))
        keys[tier].add(key)
        basis = x.get("basis")
        if tier == 3 and (basis in ("observed", "tested", "testimony") or (basis is None and own(x["url"]).get("kind") != "wiki")):
            first_hand.add(key)
    t1, t2, t3, t4 = (len(keys[t]) for t in (1, 2, 3, 4))
    if t1 >= 1 or t2 >= 2 or (t2 >= 1 and first_hand):
        return "confirmed"
    if t2 >= 1 or t3 >= 2:
        return "reported"
    if t3 >= 1 or t4 >= 1 or relay_t3 >= 1:
        return "anecdotal"
    if support or mention:
        return "lead"
    return None


def partial_hits(note: str) -> list[str]:
    if not note:
        return []
    hits = []
    for name, rx in PARTIAL_RE:
        for m in rx.finditer(note):
            if name in ("only", "alone"):
                sentence_start = max(note.rfind(".", 0, m.start()), note.rfind(";", 0, m.start()), -1) + 1
                if not (REACH_BEFORE.search(note[sentence_start:m.start()]) or REACH_AFTER.search(note[m.end():])):
                    continue
            hits.append(name)
            break
    return hits


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--json", help="write the lists to this file as JSON")
    ap.add_argument("--status", help="only notes with this status (default: every evidence status)")
    ap.add_argument("--list", choices=["thin", "partial", "unreadable", "refused"], help="print only this list")
    ap.add_argument("--limit", type=int, default=0, help="print at most this many rows per list (0: all)")
    args = ap.parse_args()

    sources = load_sources()
    claims = load("data/claims/*.json")

    def original(url: str) -> dict:
        s = sources.get(norm_url(url)) or {}
        c = s.get("copy_of")
        return sources.get(c, s) if c else s

    def own(url: str) -> dict:
        return sources.get(norm_url(url)) or {}

    def pub(url: str) -> str:
        return original(url).get("publisher") or domain(url)

    thin, partial, unreadable, refused = [], [], [], []
    for c in claims:
        status = c.get("status")
        if args.status and status != args.status:
            continue
        sup = [x for x in c.get("sources", []) if x.get("stance") == "supports"]
        read = [x for x in sup if x.get("access") == "read"]
        tier = lambda x: (original(x["url"]).get("tier") or 9)
        t12 = sorted({pub(x["url"]) for x in read if tier(x) <= 2})
        t1 = sorted({pub(x["url"]) for x in read if tier(x) == 1})
        t3 = sorted({x["url"] for x in read if tier(x) == 3})
        if status == "confirmed" and len(t12) < 2:
            how = "tier 1" if t1 else ("tier 2 + tier 3" if t12 and t3 else "below the rule")
            thin.append(dict(key=c["id"], status=status, publishers=t12, path=how,
                             supports=[x["url"] for x in sup]))
        rows = []
        for x in sup:
            hits = partial_hits(x.get("note") or "")
            if hits:
                rows.append(dict(url=x["url"], publisher=pub(x["url"]), tier=tier(x), access=x.get("access"),
                                 words=hits, note=x.get("note")))
        if rows:
            # would the note still have two tier 1-2 publishers without the partial links?
            whole = {pub(x["url"]) for x in read if tier(x) <= 2 and not partial_hits(x.get("note") or "")}
            partial.append(dict(key=c["id"], status=status, links=rows,
                                publishers_t12=t12, publishers_t12_whole=sorted(whole),
                                at_risk=(status == "confirmed" and not t1 and len(whole) < 2)))
        if status == "confirmed" and len(t12) >= 2 and not t1:
            readable = [p for p in t12 if not any(
                d in domain(original(x["url"]).get("url") or x["url"])
                for x in read if pub(x["url"]) == p for d in UNREADABLE)]
            if len(readable) < 2:
                unreadable.append(dict(key=c["id"], status=status, publishers=t12, readable=readable))
        links = c.get("sources", [])
        gone = [x for x in sup if refusing_host(original(x["url"]).get("url") or x["url"])]
        if gone:
            kept = [x for x in links if x not in gone]
            hosts = sorted({refusing_host(original(x["url"]).get("url") or x["url"]) for x in gone})
            without = evidence_grade(kept, original, own)
            if status in LADDER:
                rank = lambda g: LADDER.index(g) if g in LADDER else -1
                if rank(without) < rank(status):
                    refused.append(dict(key=c["id"], status=status, would_be=without or "none", hosts=hosts,
                                        pages=[x["url"] for x in gone]))
            elif not any(x.get("access") == "read" for x in sup if x not in gone):
                refused.append(dict(key=c["id"], status=status, would_be=without or "none", hosts=hosts,
                                    pages=[x["url"] for x in gone]))

    out = dict(thin=thin, partial=partial, unreadable=unreadable, refused=refused)
    if args.json:
        json.dump(out, open(args.json, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    n_status = Counter(c.get("status") for c in claims)
    print(f"notes: {len(claims)} ({', '.join(f'{k} {v}' for k, v in n_status.most_common())})")
    print(f"thin: {len(thin)} confirmed notes with fewer than two tier 1-2 publishers read "
          f"({', '.join(f'{k} {v}' for k, v in Counter(t['path'] for t in thin).most_common()) or 'none'})")
    print(f"partial: {len(partial)} notes with a supporting link that says it backs part "
          f"({', '.join(f'{k} {v}' for k, v in Counter(p['status'] for p in partial).most_common())}); "
          f"{sum(p['at_risk'] for p in partial)} confirmed notes would have fewer than two whole tier 1-2 publishers")
    print(f"unreadable: {len(unreadable)} confirmed notes whose second tier 1-2 publisher is a site no tool reads today")
    by_status = Counter(f"{r['status']} to {r['would_be']}" for r in refused)
    by_host = Counter(h for r in refused for h in r["hosts"])
    print(f"refused: {len(refused)} notes whose status depends on a page from a site that refuses automated readers "
          f"(D-054); by move: {', '.join(f'{k} {v}' for k, v in by_status.most_common()) or 'none'}; "
          f"by host: {', '.join(f'{k} {v}' for k, v in by_host.most_common()) or 'none'}")
    words = Counter(w for p in partial for l in p["links"] for w in l["words"])
    print("partial, by words matched: " + ", ".join(f"{k} {v}" for k, v in words.most_common()))

    def show(name, rows, line):
        if args.list and args.list != name:
            return
        print(f"\n== {name} ({len(rows)})")
        for r in rows[: args.limit or None]:
            print(line(r))

    show("thin", thin, lambda r: f"{r['key']}  [{r['path']}]  {', '.join(r['publishers']) or '-'}")
    show("partial", sorted(partial, key=lambda p: (not p["at_risk"], p["status"], p["key"])),
         lambda p: f"{'!' if p['at_risk'] else ' '} {p['key']} ({p['status']})  " + " | ".join(
             f"{l['publisher']} [{'/'.join(l['words'])}]: {(l['note'] or '')[:110]}" for l in p["links"]))
    show("refused", sorted(refused, key=lambda r: (r["hosts"], r["status"], r["key"])),
         lambda r: f"{r['key']}  {r['status']} -> {r['would_be']}  [{', '.join(r['hosts'])}]")
    show("unreadable", unreadable, lambda r: f"{r['key']}  {', '.join(r['publishers'])}  (readable: {', '.join(r['readable']) or '-'})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
