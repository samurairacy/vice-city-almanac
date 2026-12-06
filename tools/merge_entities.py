#!/usr/bin/env python3
"""Merge duplicate entities under data/, keeping one key and redirecting the other.

    python tools/merge_entities.py map.json [--dry-run]

map.json is {"key-to-retire": "key-to-keep", ...}. Both must exist as
entities. For each pair:

  - every reference to the retired key (claim links, relations, guides,
    checklists, missables, other entities' attrs) is pointed at the kept key;
  - the retired entity's rows are removed. Its name and aliases become aliases
    of the kept entity, its sources are added, and its attrs fill any attr the
    kept entity leaves empty. Nothing the kept entity already says is changed;
  - a redirect is written to data/redirects.json, so old addresses and saved
    progress still resolve;
  - lists that would now hold the kept key twice are de-duplicated.

Run python tools/build.py afterwards. Stdlib only.
"""
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"


def indent_of(raw: str, doc):
    """The indent a file is written with, or None for a hand-formatted file."""
    for n in (1, 2):
        if json.dumps(doc, indent=n, ensure_ascii=False) + "\n" == raw:
            return n
    return None


def dedupe(node):
    """Drop repeated strings in lists, and repeated relation edges."""
    if isinstance(node, list):
        out, seen = [], set()
        for x in node:
            x = dedupe(x)
            mark = x if isinstance(x, str) else None
            if isinstance(x, dict) and {"from", "relation", "to"} <= set(x):
                mark = ("edge", x["from"], x["relation"], x["to"])
            if mark is not None:
                if mark in seen:
                    continue
                seen.add(mark)
            out.append(x)
        return out
    if isinstance(node, dict):
        return {k: dedupe(v) for k, v in node.items()}
    return node


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dry = "--dry-run" in sys.argv
    if len(args) != 1:
        print(__doc__)
        return 2
    mapping = json.loads(Path(args[0]).read_text(encoding="utf-8"))
    ent_files = sorted((DATA / "entities").glob("*.json"))
    rows_by_key = {}
    for p in ent_files:
        for e in json.loads(p.read_text(encoding="utf-8")):
            rows_by_key.setdefault(e["id"], []).append((p, e))
    problems = 0
    for old, new in mapping.items():
        for k in (old, new):
            if k not in rows_by_key:
                print(f"FAIL {k}: no such entity")
                problems += 1
        if old == new or new in mapping:
            print(f"FAIL {old} -> {new}: a key cannot be both kept and retired")
            problems += 1
    if problems:
        return 1

    owners = json.loads((DATA / "vocab.json").read_text(encoding="utf-8")).get("entity_owner", {})
    retired_names = {}     # new key -> what to fold in
    for old, new in mapping.items():
        fold = retired_names.setdefault(new, {"aliases": [], "sources": [], "attrs": {}})
        for _, e in rows_by_key[old]:
            fold["aliases"] += [e.get("name")] + list(e.get("aliases") or [])
            fold["sources"] += list(e.get("sources") or [])
            for a, v in (e.get("attrs") or {}).items():
                if v not in (None, [], "") and a != "missable":
                    fold["attrs"].setdefault(a, v)

    changed = {}
    for p in sorted(DATA.rglob("*.json")):
        raw = p.read_text(encoding="utf-8")
        doc = json.loads(raw)
        ind = indent_of(raw, doc)
        if ind is None:
            # Hand-formatted (guides): replace the keys in place and keep the layout.
            text = raw
            for old, new in mapping.items():
                text = text.replace(json.dumps(old), json.dumps(new))
            json.loads(text)
            if text != raw:
                changed[p] = text
            continue
        if p.parent.name == "entities":
            kept_rows = []
            for e in doc:
                if e["id"] in mapping:
                    continue
                kept_rows.append(e)
            doc = kept_rows
        text = json.dumps(doc, indent=ind, ensure_ascii=False) + "\n"
        if p.name != "redirects.json":
            for old, new in mapping.items():
                text = text.replace(json.dumps(old), json.dumps(new))
        doc = dedupe(json.loads(text)) if p.name != "redirects.json" else json.loads(text)
        if p.parent.name == "entities":
            for e in doc:
                fold = retired_names.get(e["id"])
                if not fold:
                    continue
                rows = [r for r in doc if r["id"] == e["id"]]
                owner_file = owners.get(e["id"].split(":")[0])
                # fold into the row the build keeps: the owner domain's, else the first
                all_rows = rows_by_key[e["id"]]
                keeper = next((q for q, _ in all_rows if q.stem == owner_file), all_rows[0][0])
                if p != keeper:
                    continue
                same_type = True
                for a in fold["aliases"]:
                    if a and a != e.get("name") and a not in e.setdefault("aliases", []):
                        e["aliases"].append(a)
                for s in fold["sources"]:
                    if s not in e.setdefault("sources", []):
                        e["sources"].append(s)
                for a, v in fold["attrs"].items():
                    if same_type and (e.get("attrs") or {}).get(a) in (None, [], "") and a in (e.get("attrs") or {}):
                        e["attrs"][a] = v
        if p.name == "redirects.json":
            today = date.today().isoformat()
            ents = doc.setdefault("entities", [])
            for r in ents:                                  # chains: point earlier redirects at the kept key
                if r.get("new") in mapping:
                    r["new"] = mapping[r["new"]]
            have = {r["old"] for r in ents}
            for old, new in mapping.items():
                if old not in have:
                    ents.append({"old": old, "new": new, "retired_on": today, "reason": "merged into the kept entry"})
        text = json.dumps(doc, indent=ind, ensure_ascii=False) + "\n"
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
