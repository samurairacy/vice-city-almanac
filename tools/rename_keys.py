#!/usr/bin/env python3
"""Rename natural keys across the authoring files under data/.

    python tools/rename_keys.py map.json [--redirect] [--prose] [--dry-run]

map.json is {"old-key": "new-key", ...} for claim keys (`domain.slug`),
entity keys (`type:slug`) and dispute keys (`dispute.slug`). Every exact occurrence of an old key as a JSON
string is replaced, wherever it sits (ids, links, relations, guides,
checklists, disputes, runs). With --redirect each pair is also added to
data/redirects.json, which is required once a key has been published:
addresses and saved progress use natural keys. Occurrences inside longer
strings (prose) are reported, and changed only with --prose. Stdlib only.
"""
import json
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    flags = {a for a in sys.argv[1:] if a.startswith("--")}
    if len(args) != 1:
        print(__doc__)
        return 2
    mapping = json.loads(Path(args[0]).read_text(encoding="utf-8"))
    news = list(mapping.values())
    if len(set(news)) != len(news):
        print("two old keys map to one new key; merge entities by hand first")
        return 1
    files = sorted(DATA.rglob("*.json"))
    texts = {p: p.read_text(encoding="utf-8") for p in files}
    whole = "\n".join(texts.values())
    problems = 0
    for old, new in mapping.items():
        if f'"{old}"' not in whole:
            print(f"not found: {old}")
            problems += 1
        if re.search(r'"id":\s*' + re.escape(json.dumps(new)), whole) and not new.split(":")[0] in (
                "character", "mission", "activity"):
            print(f"new key already defined: {new}")
            problems += 1
    if problems and "--force" not in flags:
        return 1
    total = 0
    for p, text in texts.items():
        if p.name == "redirects.json":
            continue
        out = text
        for old, new in mapping.items():
            n = out.count(f'"{old}"')
            if n:
                out = out.replace(f'"{old}"', f'"{new}"')
                total += n
            pat = re.compile(r"(?<![\w.:\"-])" + re.escape(old) + r"(?![\w-])")
            if pat.search(out):
                if "--prose" in flags:
                    out = pat.sub(new, out)
                else:
                    print(f"in prose, left alone: {old} in {p.relative_to(ROOT).as_posix()}")
        if out != text and "--dry-run" not in flags:
            p.write_text(out, encoding="utf-8", newline="\n")
    if "--redirect" in flags and "--dry-run" not in flags:
        rp = DATA / "redirects.json"
        red = json.loads(rp.read_text(encoding="utf-8"))
        for old, new in mapping.items():
            bucket = red["entities"] if ":" in old else red.setdefault("disputes", []) if old.startswith("dispute.") else red["claims"]
            if not any(r.get("old") == old for r in bucket):
                bucket.append({"old": old, "new": new, "retired_on": date.today().isoformat(), "reason": "renamed"})
        rp.write_text(json.dumps(red, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{total} occurrence(s) of {len(mapping)} key(s) {'would be ' if '--dry-run' in flags else ''}renamed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
