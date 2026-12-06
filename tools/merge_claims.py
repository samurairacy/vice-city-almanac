#!/usr/bin/env python3
"""Fold duplicate notes under data/, keeping one key and retiring the other.

    python tools/merge_claims.py map.json [--redirect] [--dry-run]

map.json is {"key-to-retire": "key-to-keep", ...}. Both must exist as claims.
The editor writes the kept note's text and detail first (with a patch): this
tool moves references, it does not write prose. For each pair:

  - the retired note's row is removed;
  - its sources are added to the kept note unless the kept note already cites
    that address (the kept note's stance and remark win);
  - its entities, tags and audiences are added to the kept note's;
  - every reference to the retired key (valuables rows, relations, missables,
    checklists, guides including [[claim:...]] links, run ledgers, the
    question banks under tools/) is pointed at the kept key;
  - in a run ledger, a check of the retired note is dropped when the same run
    also checked the kept note, or when it only records the note's first
    entry (`initial`); otherwise it is kept under the kept key, with a note
    saying which key it was recorded for;
  - with --redirect, a redirect is written to data/redirects.json, so old
    addresses still resolve. Use it for every key that has been published;
  - earlier redirects that pointed at the retired key are pointed at the
    kept one.

Nothing the kept note already says is changed: status, grade, chapter and
dispute stay the kept note's. Run python tools/build.py afterwards. Stdlib only.
"""
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"


def indent_of(raw, doc):
    """The indent a file is written with, or None for a hand-formatted file."""
    for n in (1, 2):
        if json.dumps(doc, indent=n, ensure_ascii=False) + "\n" == raw:
            return n
    return None


def swap(text, mapping):
    for old, new in mapping.items():
        text = text.replace(json.dumps(old), json.dumps(new))
        text = text.replace(f"[[claim:{old}]]", f"[[claim:{new}]]").replace(f"[[claim:{old}|", f"[[claim:{new}|")
    return text


def add_unique(row, field, values):
    have = row.setdefault(field, []) if isinstance(row.get(field), list) or row.get(field) is None else None
    if have is None:
        return
    if row.get(field) is None:
        row[field] = have = []
    for v in values or []:
        if v not in have:
            have.append(v)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dry, redirect = "--dry-run" in sys.argv, "--redirect" in sys.argv
    if len(args) != 1:
        print(__doc__)
        return 2
    mapping = json.loads(Path(args[0]).read_text(encoding="utf-8"))
    rows = {}
    for p in sorted((DATA / "claims").glob("*.json")):
        for c in json.loads(p.read_text(encoding="utf-8")):
            rows[c["id"]] = c
    problems = 0
    for old, new in mapping.items():
        for k in (old, new):
            if k not in rows:
                print(f"FAIL {k}: no such note")
                problems += 1
        if old == new or new in mapping:
            print(f"FAIL {old} -> {new}: a key cannot be both kept and retired")
            problems += 1
    if problems:
        return 1
    fold = {}
    for old, new in mapping.items():
        fold.setdefault(new, []).append(rows[old])

    changed = {}
    files = sorted(DATA.rglob("*.json")) + sorted((ROOT / "tools").glob("ask*.json"))
    for p in files:
        raw = p.read_text(encoding="utf-8")
        doc = json.loads(raw)
        ind = indent_of(raw, doc)
        if ind is None or p.parent == ROOT / "tools":
            text = swap(raw, mapping)                 # hand-formatted: keep the layout
            json.loads(text)
            if text != raw:
                changed[p] = text
            continue
        if p.parent.name == "claims":
            doc = [c for c in doc if c["id"] not in mapping]
            for c in doc:
                for gone in fold.get(c["id"], []):
                    cited = {s.get("url") for s in c.get("sources") or []}
                    for s in gone.get("sources") or []:
                        if s.get("url") not in cited:
                            c.setdefault("sources", []).append(s)
                            cited.add(s.get("url"))
                    add_unique(c, "entities", gone.get("entities"))
                    add_unique(c, "tags", gone.get("tags"))
                    add_unique(c, "audience", gone.get("audience"))
                    if gone.get("first_seen") and (not c.get("first_seen") or gone["first_seen"] < c["first_seen"]):
                        c["first_seen"] = gone["first_seen"]
        if p.parent.name == "runs" and isinstance(doc, dict) and isinstance(doc.get("checks"), list):
            kept_here = {ch.get("claim") for ch in doc["checks"]}
            out = []
            for ch in doc["checks"]:
                k = ch.get("claim")
                if k in mapping:
                    if mapping[k] in kept_here or ch.get("outcome") == "initial":
                        continue
                    ch = dict(ch, claim=mapping[k],
                              note=((ch.get("note") + " ") if ch.get("note") else "") + f"Recorded for `{k}`, since folded into this note.")
                    kept_here.add(mapping[k])
                out.append(ch)
            doc["checks"] = out
        if p.name == "redirects.json":
            cl = doc.setdefault("claims", [])
            for r in cl:
                if r.get("new") in mapping:
                    r["new"] = mapping[r["new"]]
            if redirect:
                have = {r["old"] for r in cl}
                for old, new in mapping.items():
                    if old not in have:
                        cl.append({"old": old, "new": new, "retired_on": date.today().isoformat(),
                                   "reason": "folded into the kept note"})
            text = json.dumps(doc, indent=ind, ensure_ascii=False) + "\n"
        else:
            text = swap(json.dumps(doc, indent=ind, ensure_ascii=False) + "\n", mapping)
            json.loads(text)
        if text != raw:
            changed[p] = text

    for p in sorted(changed):
        print(("would change " if dry else "changed ") + p.relative_to(ROOT).as_posix())
    if not dry:
        for p, text in changed.items():
            p.write_text(text, encoding="utf-8", newline="\n")
        print("Now run: python tools/build.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
