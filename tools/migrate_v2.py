#!/usr/bin/env python3
"""Migrate the authoring files under data/ from intake v1 to v2 (round 3).

    python tools/migrate_v2.py            rewrite data/ in place and print what changed
    python tools/migrate_v2.py --dry-run  print what would change; write nothing

Stdlib only. Re-runnable: every step looks at the data as it is and changes
only what is still v1, so a second run changes nothing. Files are written
with stable key order, 2-space indent, "\\n" line ends and UTF-8 with
non-ASCII unescaped, so diffs stay small.

The steps, in order (numbers match the round 3 assignment):
  0  vocab: publisher tiers per DECISIONS.md D-024; source rows aligned to them
  1  controls: each PS5/Xbox pair becomes one entity with bindings; redirects
  2  stubs: retarget to the defined entity, or write a minimal definition
  3  patched claims get patched_by; patch entities list their per-platform versions
  5  the one bad claim id; one canonical URL per page (www or bare host)
  6  missable: true becomes {"recovery": "unknown"}
     duplicate links inside one claim are dropped; two mentions-only leads
     whose cited source does support them get stance supports
  4  status clamps and first_seen, computed by tools/build.py on the result
  7  unknown attrs and vocabulary, as tools/build.py reports them

Every item an editor should look at is printed under "For editors".
"""
import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
sys.path.insert(0, str(ROOT / "tools"))
import build as B  # noqa: E402  (the build's own evidence rules decide the clamps)

MIGRATED_ON = "2026-12-06"      # a constant, not the clock: re-runs must not change the files

# ---------------------------------------------------------------------------
# Canonical key order (fields not listed keep their place after these)
# ---------------------------------------------------------------------------
CLAIM_ORDER = ["id", "text", "detail", "action", "action_spoiler", "window", "kind", "status", "spoiler", "spoils_until",
               "chapter_from", "chapter_to", "platform", "audience", "tags", "asks", "entities", "sources", "first_seen",
               "last_checked", "version", "patched_by", "related", "dispute", "impact"]
LINK_ORDER = ["url", "stance", "access", "basis", "note"]
ENTITY_ORDER = ["id", "type", "name", "summary", "spoiler", "chapter", "aliases", "attrs", "sources"]
SOURCE_ORDER = ["url", "title", "publisher", "kind", "tier", "author", "published", "retrieved", "access",
                "community", "copy_of", "note", "title_spoiler", "title_chapter"]


def ordered(d, order):
    out = {k: d[k] for k in order if k in d}
    out.update({k: v for k, v in d.items() if k not in out})
    return out


# ---------------------------------------------------------------------------
# Step 2 tables: stub keys with a confident match, and minimal definitions
# ---------------------------------------------------------------------------
STUB_MAP = {
    "patch:930-087-001": "patch:title-update-930-087-001",
    "patch:01-002-002": "patch:launch-update-01-002-002",
    "patch:launch-update": "patch:launch-update-01-002-002",
    "character:lucia": "character:lucia-caminos",
    "character:jason": "character:jason-duval",
    "system:relationship": "system:relationship-status",
    "system:buckme": "app:buckme",
    "setting:targeting-mode": "setting:targeting",
    "activity:bank-jobs": "activity:small-bank-jobs",
    "activity:vaults": "activity:large-bank-vaults",
    "activity:jewelry-stores": "activity:jewelry-jobs",
    "activity:yasmanis-jewelry-jobs": "activity:jewelry-jobs",
    "activity:vehicle-fencing": "activity:moses-car-sales",
    "mission:dons-gone": "mission:don-gone",
    "weapon:hl-38-revolver": "weapon:donnies-hl-38",
    "location:ammu-nation": "term:weapon-locker",
}

# Stubs left as stubs on purpose (no confident match, and a definition could duplicate one)
STUB_LEFT = {
    "mission:take-a-vehicle-to-moses": "could be mission:moses (Chapter 2, opens vehicle fencing) or "
                                       "mission:steal-vehicles-for-moses; the one claim does not settle it",
}

MISSION_ATTRS = {"kind": None, "order": None, "protagonist": None, "giver": None, "point_of_no_return": None,
                 "missable": None, "unlocks": []}
LOCATION_ATTRS = {"region": None, "kind": None, "services": []}

# (owning domain, entity without spoiler/sources: those are derived from the referencing claims)
NEW_ENTITIES = [
    ("world-activities", {"id": "location:starlet-motel", "type": "location", "name": "Starlet Motel",
        "summary": "Motel safehouse used in Chapter 2, with a bed, wardrobe and save point; it is gone for good after the mission Checking Out.",
        "chapter": 2, "attrs": dict(LOCATION_ATTRS, kind="safehouse")}),
    ("story-structure", {"id": "character:dolores", "type": "character", "name": "Dolores",
        "summary": "Jason's pet snake at his Key Lento house; feeding her a mouse gives a small Focus gain.",
        "chapter": 1, "attrs": {"role": None, "first_chapter": 1}}),
    ("story-structure", {"id": "mission:brother-to-brother", "type": "mission", "name": "Brother to Brother",
        "summary": "Mission in Yago's strand, unlocked by Race Against Yago.",
        "chapter": None, "attrs": dict(MISSION_ATTRS)}),
    ("story-structure", {"id": "mission:veteran-hunted", "type": "mission", "name": "Veteran Hunted",
        "summary": "Chapter 2 side mission in which Jason meets Bret Vogel; it starts his hunting quests and gives the Killtelligence SM-69 rifle.",
        "chapter": 2, "attrs": dict(MISSION_ATTRS, kind="side", protagonist="jason", giver="character:bret-vogel")}),
    ("story-structure", {"id": "character:wyman", "type": "character", "name": "Wyman",
        "summary": "Contact whose Chapter 2 missions can still be done in Chapter 3.",
        "chapter": 2, "attrs": {"role": "contact", "first_chapter": 2}}),
    ("arsenal", {"id": "gear:scuba-gear", "type": "gear", "name": "Scuba Gear",
        "summary": "Diving gear that comes with certain boats: take such a boat to a dive site, then dive.",
        "chapter": None, "attrs": {"category": "wearable", "unlock_how": "Comes with certain boats", "use": "Diving at dive sites"}}),
    ("world-activities", {"id": "location:la-cascara-motel", "type": "location", "name": "La Cascara Motel",
        "summary": "Kolt Associates hideout in Port Gellhorn in Chapter 2; the Scrapper VF5C SMG is in a weapon case on its top floor.",
        "chapter": 2, "attrs": dict(LOCATION_ATTRS, region="region:port-gellhorn", kind="poi")}),
    ("world-activities", {"id": "location:manatee-motel", "type": "location", "name": "Manatee Motel",
        "summary": "Illegal Operation site in Gullet Marsh where the Kingfishers Laird 350 rifle can be looted.",
        "chapter": None, "attrs": dict(LOCATION_ATTRS, kind="poi")}),
    ("world-activities", {"id": "location:turtle-head-power-station", "type": "location", "name": "Turtle Head Power Station",
        "summary": "Power station with the Vice City portal easter egg, open from 19:00 to 06:00.",
        "chapter": None, "attrs": dict(LOCATION_ATTRS, kind="poi")}),
    ("story-structure", {"id": "mission:by-invitation-only", "type": "mission", "name": "By Invitation Only",
        "summary": "Secret mission in Capri during which the CPD Moreland 850 can be taken.",
        "chapter": None, "attrs": dict(MISSION_ATTRS)}),
    ("story-structure", {"id": "mission:catering-truck", "type": "mission", "name": "Catering Truck",
        "summary": "Mission that at launch could appear twice and block completion, until Title Update 930.087.001.",
        "chapter": None, "attrs": dict(MISSION_ATTRS)}),
    ("story-structure", {"id": "mission:missing-tourists", "type": "mission", "name": "Missing Tourists",
        "summary": "Chapter 3 mission after which, at launch, character switching could stay blocked until Title Update 930.087.001.",
        "chapter": 3, "attrs": dict(MISSION_ATTRS)}),
    ("story-structure", {"id": "mission:join-a-street-race", "type": "mission", "name": "Join a Street Race",
        "summary": "Yago's optional Chapter 3 mission, after Dre'Quan adds you to a group chat; it opens the Hit 'N Run VC street races.",
        "chapter": 3, "attrs": dict(MISSION_ATTRS, kind="optional", unlocks=["activity:unique-races"])}),
    ("story-structure", {"id": "mission:maritime-dispute", "type": "mission", "name": "Maritime Dispute",
        "summary": "Mission in Kenton's dive-site strand; the last two of his seven dive sites unlock after it.",
        "chapter": None, "attrs": dict(MISSION_ATTRS)}),
    ("arsenal", {"id": "weapon:hellspawn-comshot-12", "type": "weapon", "name": "Hellspawn Comshot 12",
        "summary": "Unique shotgun given by the Chapter 2 side quest Circles of Hell.",
        "chapter": 2, "attrs": {"class": "shotgun", "unique": True, "base_weapon": None,
                                "acquisition": "Circles of Hell side quest (Chapter 2)", "preinstalled": None, "carries_over": None}}),
    ("world-activities", {"id": "activity:pawn-shops", "type": "activity", "name": "Pawn Shop Jobs",
        "summary": "Pawn shop jobs, opened by the Chapter 2 mission Coffee Break.",
        "chapter": 2, "attrs": {"kind": "robbery", "repeatable": None, "duo": None, "trains": [], "rewards": None}}),
]
# spoiler when no claim references it (only an attr does): the referencing entity's grade
SPOILER_FROM_ENTITY = {"weapon:hellspawn-comshot-12": "mission:circles-of-hell"}
MIN_SPOILER = {"mission": 1}

# ---------------------------------------------------------------------------
# Step 3 tables
# ---------------------------------------------------------------------------
TU, LAUNCH = "patch:title-update-930-087-001", "patch:launch-update-01-002-002"
TU_RE = re.compile(r"930\.087\.001|title update|01\.003\.000|1\.0\.3\.0|1\.003\.000", re.I)
LAUNCH_RE = re.compile(r"launch update|23 nov|01\.002\.002|1\.0\.2\.2", re.I)
TU_SOURCES = ("shacknews.com/article/151506", "2Xfk96a8GyQSMKFrogTzNL")
LAUNCH_SOURCES = ("shacknews.com/article/151462", "sN5pEdFYZdlvijKXd6xpJ")
PATCHED_OVERRIDES = {
    "meta-tech.bug-autosave-not-working": [
        {"patch": LAUNCH, "effect": "invalidates"},
        {"patch": TU, "effect": "changes", "note": "Removed false 'unable to autosave' warnings."}],
    "meta-tech.bug-weather-stuck": [
        {"patch": LAUNCH, "effect": "changes", "note": "First weather fix; the bug persisted for some."},
        {"patch": TU, "effect": "invalidates"}],
}
PATCH_VERSIONS = {
    TU: [{"label": "930.087.001", "platform": None}, {"label": "01.003.000", "platform": "ps5"},
         {"label": "1.003.000", "platform": "ps5"}, {"label": "1.0.3.0", "platform": "xbox"}],
    LAUNCH: [{"label": "01.002.002", "platform": None}, {"label": "1.0.2.2", "platform": "xbox"}],
}

# ---------------------------------------------------------------------------
# Step 5 and 6 tables
# ---------------------------------------------------------------------------
CLAIM_RENAMES = {"completion.1010-not-wainK": "completion.1010-not-waink"}
# mentions-only leads whose one source does support them, per the link's own note
STANCE_FIXES = {
    ("vehicles-travel.joey-free-chapter-1", "https://dotesports.com/gta/guides/gta-6-how-to-retrieve-lost-cars"):
        "the note says search summaries of the guides call the Chapter 1 service free",
    ("vehicles-travel.waink-binocular-scan", "https://chatgpt.com"):
        "the lead comes from the ChatGPT seed report, which states it",
}
MENTION_LEADS_KEPT = {
    "settings-controls.base-ps5-dips": "VGC link only names a related headline, no figures",
    "settings-controls.cinematic-mode-hud": "GTABase link names Cinematic Mode but gives no visual detail",
    "world-activities.no-pet-ownership": "seed report mentions feeding Dolores, not that pets cannot be owned",
}


# ---------------------------------------------------------------------------
class Log:
    def __init__(self):
        self.counts = Counter()
        self.editor = defaultdict(list)

    def n(self, what, k=1):
        self.counts[what] += k

    def ed(self, section, line):
        if line not in self.editor[section]:
            self.editor[section].append(line)


L = Log()


def load():
    files = {}
    for kind in ("sources", "entities", "claims"):
        for p in sorted((DATA / kind).glob("*.json")):
            files[(kind, p.stem)] = json.loads(p.read_text(encoding="utf-8"))
    return files


def dump(obj):
    return json.dumps(obj, indent=2, ensure_ascii=False) + "\n"


def write_all(files, vocab, redirects, dry):
    changed = []
    out = {}
    for (kind, stem), rows in files.items():
        if kind == "claims":
            rows = [ordered(dict(c, sources=[ordered(s, LINK_ORDER) for s in c.get("sources") or []]), CLAIM_ORDER) for c in rows]
        elif kind == "entities":
            rows = [ordered(e, ENTITY_ORDER) for e in rows]
        else:
            rows = [ordered(s, SOURCE_ORDER) for s in rows]
        out[DATA / kind / f"{stem}.json"] = dump(rows)
    out[DATA / "vocab.json"] = dump(vocab)
    if redirects["entities"] or redirects["claims"]:
        out[DATA / "redirects.json"] = dump(redirects)
    for path, text in out.items():
        old = path.read_text(encoding="utf-8") if path.exists() else None
        if old != text:
            changed.append(path.relative_to(ROOT).as_posix())
            if not dry:
                path.write_text(text, encoding="utf-8", newline="\n")
    return changed


# ---------------------------------------------------------------------------
# Reference rewriting
# ---------------------------------------------------------------------------
def walk_replace(value, mapping):
    """Replace exact string values (keys) anywhere inside attrs-like JSON."""
    if isinstance(value, str):
        return mapping.get(value, value), int(value in mapping)
    if isinstance(value, list):
        out, n = [], 0
        for v in value:
            nv, k = walk_replace(v, mapping)
            n += k
            out.append(nv)
        return out, n
    if isinstance(value, dict):
        out, n = {}, 0
        for k, v in value.items():
            nv, c = walk_replace(v, mapping)
            n += c
            out[k] = nv
        return out, n
    return value, 0


def dedupe(seq):
    seen, out = set(), []
    for x in seq:
        key = json.dumps(x, sort_keys=True) if not isinstance(x, str) else x
        if key not in seen:
            seen.add(key)
            out.append(x)
    return out


def retarget_entities(files, mapping, relations):
    """Point every entity reference at its new key. Not claim text or detail."""
    n = 0
    for (kind, stem), rows in files.items():
        if kind == "entities":
            for e in rows:
                new, k = walk_replace(e.get("attrs") or {}, mapping)
                if k:
                    for a in ("unlocks", "trains", "trained_by"):
                        if isinstance(new.get(a), list):
                            new[a] = dedupe(new[a])
                    e["attrs"] = new
                    n += k
        elif kind == "claims":
            for c in rows:
                ents = c.get("entities") or []
                if any(x in mapping for x in ents):
                    n += sum(x in mapping for x in ents)
                    c["entities"] = dedupe(mapping.get(x, x) for x in ents)
                if isinstance(c.get("spoils_until"), str) and c["spoils_until"] in mapping:
                    c["spoils_until"] = mapping[c["spoils_until"]]
                    n += 1
                if c.get("patched_by"):
                    c["patched_by"], k = walk_replace(c["patched_by"], mapping)
                    n += k
    if relations is not None:
        for r in relations:
            for f in ("from", "to"):
                if r.get(f) in mapping:
                    r[f] = mapping[r[f]]
                    n += 1
    return n


def all_claims(files):
    for (kind, stem), rows in files.items():
        if kind == "claims":
            for c in rows:
                yield stem, c


def all_entities(files):
    for (kind, stem), rows in files.items():
        if kind == "entities":
            for e in rows:
                yield stem, e


def add_redirect(redirects, kind, old, new, reason):
    cur = {r["old"]: r for r in redirects[kind]}
    if old in cur:
        return
    redirects[kind].append({"old": old, "new": new, "retired_on": MIGRATED_ON, "reason": reason})
    L.n(f"redirects added ({kind})")


# ---------------------------------------------------------------------------
# Steps
# ---------------------------------------------------------------------------
def step0_tiers(files, vocab):
    tiers = vocab["publisher_tier"]
    if tiers.get("KeenGamer") != 2:
        tiers["KeenGamer"] = 2
        L.n("0 vocab: KeenGamer tier 4 -> 2 (D-024)")
    for pub, t in (("Dexerto", 2), ("Beebom", 2), ("Gfinity Esports", 2), ("Insider Gaming", 2), ("Notebookcheck", 2),
                   ("Shacknews", 2), ("esports.gg", 4), ("GAMES.GG", 4), ("GTA BOOM", 4), ("gta.wiki", 3)):
        if tiers.get(pub) != t:
            tiers[pub] = t
            L.n(f"0 vocab: {pub} tier set to {t} (D-024)")
    ptc = vocab.get("publisher_tier_conflicts")
    if isinstance(ptc, dict):
        ptc["_about"] = ("Publishers two agents tiered differently on 2026-12-06. Settled by DECISIONS.md D-024: "
                         "publisher_tier holds the ruling and tools/migrate_v2.py aligned the source rows to it.")
    model = B.Model(vocab, {})
    for (kind, stem), rows in files.items():
        if kind != "sources":
            continue
        for s in rows:
            pub = B.canonical_publisher(model, s.get("publisher"))
            want = tiers.get(pub)
            if want in (2, 3, 4) and s.get("tier") in (2, 3, 4) and s["tier"] != want:
                L.n(f"0 source rows re-tiered to their publisher's D-024 tier ({pub}: {s['tier']} -> {want})")
                s["tier"] = want


def step1_controls(files, redirects):
    rows = files[("entities", "settings-controls")]
    by = {e["id"]: e for e in rows}
    pairs = {}
    for e in rows:
        m = re.match(r"^(control:.+)-(ps5|xbox)$", e["id"])
        if e["type"] == "control" and m:
            pairs.setdefault(m.group(1), {})[m.group(2)] = e
    mapping, out = {}, []
    merged_keys = set()
    for base in sorted(pairs):
        pr = pairs[base]
        if set(pr) != {"ps5", "xbox"}:
            L.ed("Controls not merged", f"`{base}`: only {sorted(pr)}; left as is")
            continue
        p, x = pr["ps5"], pr["xbox"]
        pa, xa = p["attrs"], x["attrs"]
        pname, xname = re.sub(r" \(PS5\)$", "", p["name"]), re.sub(r" \(Xbox\)$", "", x["name"])
        same = (pname == xname and pa.get("action") == xa.get("action") and pa.get("context") == xa.get("context")
                and p["spoiler"] == x["spoiler"] and p["chapter"] == x["chapter"] and base not in by)
        if not same:
            L.ed("Controls not merged", f"`{base}`: PS5 and Xbox rows differ in name, action, context, spoiler or chapter; left as is")
            continue
        pin, xin = pa["input"], xa["input"]
        if pin == xin:
            bindings = [{"platform": None, "input": pin}]
            summary = p["summary"]
        else:
            bindings = [{"platform": "ps5", "input": pin}, {"platform": "xbox", "input": xin}]
            head = f"{pa['action']}: {pin}"
            if p["summary"].startswith(head):
                summary = f"{pa['action']}: {pin} on PS5, {xin} on Xbox" + p["summary"][len(head):]
            else:
                summary = p["summary"].rstrip(".") + f" (Xbox: {xin})."
                L.ed("Control summaries to read", f"`{base}`: summary rebuilt by fallback: {summary}")
            xhead = f"{xa['action']}: {xin}"
            rest = x["summary"][len(xhead):] if x["summary"].startswith(xhead) else ""
            prest = p["summary"][len(head):] if p["summary"].startswith(head) else ""
            extra = rest[len(prest):].strip() if rest.startswith(prest) else ""
            if extra and extra != "Xbox input as stated by the source.":
                summary += " " + extra
        new = {"id": base, "type": "control", "name": pname, "summary": summary, "spoiler": p["spoiler"],
               "chapter": p["chapter"], "aliases": dedupe((p.get("aliases") or []) + (x.get("aliases") or [])),
               "attrs": {"context": pa.get("context"), "action": pa.get("action"), "bindings": bindings},
               "sources": dedupe((p.get("sources") or []) + (x.get("sources") or []))}
        out.append((p["id"], new))
        merged_keys |= {p["id"], x["id"]}
        for old in (p["id"], x["id"]):
            mapping[old] = base
            add_redirect(redirects, "entities", old, base, "PS5 and Xbox controls merged into one entity with per-platform bindings")
        L.n("1 control pairs merged")
    if out:
        first = dict(out)
        new_rows = []
        for e in rows:
            if e["id"] in first:
                new_rows.append(first[e["id"]])
            elif e["id"] not in merged_keys:
                new_rows.append(e)
        rows[:] = new_rows
    # single-platform-agnostic controls: v1 platform/input -> v2 bindings
    for e in rows:
        a = e.get("attrs") or {}
        if e["type"] == "control" and "bindings" not in a and "input" in a:
            e["attrs"] = {"context": a.get("context"), "action": a.get("action"),
                          "bindings": [{"platform": a.get("platform"), "input": a.get("input")}]}
            e["attrs"].update({k: v for k, v in a.items() if k not in ("context", "action", "platform", "input")})
            L.n("1 single controls rewritten to the bindings shape")
    return mapping


def referencing(files, key):
    claims = [c for _, c in all_claims(files) if key in (c.get("entities") or [])]
    ents = [e for _, e in all_entities(files) if key in json.dumps(e.get("attrs") or {})]
    return claims, ents


def step2_stubs(files, redirects, relations):
    defined = {e["id"] for _, e in all_entities(files)}
    mapping = {}
    for old, new in STUB_MAP.items():
        if new not in defined:
            raise SystemExit(f"STUB_MAP target {new} is not defined; fix the table")
        if old in defined:
            continue
        claims, ents = referencing(files, old)
        if claims or ents:
            mapping[old] = new
        add_redirect(redirects, "entities", old, new, "stub resolved to the defined entity")
    n = retarget_entities(files, mapping, relations)
    L.n("2 stub references retargeted", n)
    L.n("2 stub keys resolved to a defined entity", len(mapping))
    for domain, ent in NEW_ENTITIES:
        if ent["id"] in defined:
            continue
        claims, ents = referencing(files, ent["id"])
        etype = ent["type"]
        if claims:
            sp = max(c["spoiler"] for c in claims) - 1
        elif ent["id"] in SPOILER_FROM_ENTITY:
            src = next(e for _, e in all_entities(files) if e["id"] == SPOILER_FROM_ENTITY[ent["id"]])
            sp = src["spoiler"]
        else:
            sp = 0
        sp = max(sp, MIN_SPOILER.get(etype, 0), 0)
        urls = []
        for c in claims:
            links = c.get("sources") or []
            for s in [s for s in links if s.get("stance") == "supports"] or links:
                if s["url"] not in urls and "chatgpt.com" not in s["url"]:
                    urls.append(s["url"])
        row = {"id": ent["id"], "type": etype, "name": ent["name"], "summary": ent["summary"], "spoiler": sp,
               "chapter": ent["chapter"], "aliases": [], "attrs": ent["attrs"], "sources": urls[:4]}
        files[("entities", domain)].append(row)
        defined.add(ent["id"])
        L.n("2 stub entities given a minimal definition")
        L.ed("New minimal entity definitions (review)", f"`{ent['id']}` in entities/{domain}.json: spoiler {sp}, "
             f"chapter {ent['chapter']}; from {', '.join(c['id'] for c in claims) or 'attrs only'}")
    for k, why in STUB_LEFT.items():
        L.ed("Stubs left for an editor", f"`{k}`: {why}")


def step3_patched(files):
    for _, c in all_claims(files):
        if c.get("status") != "patched" or c.get("patched_by"):
            continue
        if c["id"] in PATCHED_OVERRIDES:
            c["patched_by"] = PATCHED_OVERRIDES[c["id"]]
            L.n("3 patched claims given patched_by (from text naming both updates)")
            continue
        text = " ".join(filter(None, (c.get("text"), c.get("detail"))))
        tu, launch = bool(TU_RE.search(text)), bool(LAUNCH_RE.search(text))
        how = "text"
        if not tu and not launch:
            urls = [s["url"] for s in c.get("sources") or []]
            tu = any(t in u for u in urls for t in TU_SOURCES)
            launch = any(t in u for u in urls for t in LAUNCH_SOURCES)
            how = "sources"
        # an observed version (the bug was seen on it) is not the fixing patch
        if tu and launch:
            # 'version 01.002.002' in text names where the bug was seen; the fix is the one the text says fixed it
            if re.search(r"(fixed|patched)[^.;]*(930\.087\.001|title update)", text, re.I) and not re.search(
                    r"(launch update|01\.002\.002)[^.;]*fix", text, re.I):
                launch = False
            elif re.search(r"(launch update|01\.002\.002)[^.;]*fix", text, re.I) and not re.search(
                    r"(930\.087\.001|title update)[^.;]*fix", text, re.I):
                tu = False
        if tu == launch:
            L.ed("Patched claims that do not name their patch", f"`{c['id']}`: {c['text']}")
            continue
        c["patched_by"] = [{"patch": TU if tu else LAUNCH, "effect": "invalidates"}]
        L.n(f"3 patched claims given patched_by (from {how})")
    for key, versions in PATCH_VERSIONS.items():
        own = owner_patch(files, key)      # the owning domain's row is the one the build keeps
        if own is not None and own["attrs"].get("versions") != versions:
            own["attrs"]["versions"] = versions
            L.n("3 patch entities given per-platform versions")


def owner_patch(files, key):
    rows = [e for d, e in all_entities(files) if e["id"] == key and d == "meta-tech"]
    return rows[0] if rows else None


def step5_ids_urls(files, relations):
    # the one bad claim id: lower case, everywhere it is used as a key
    for stem, c in all_claims(files):
        if c["id"] in CLAIM_RENAMES:
            c["id"] = CLAIM_RENAMES[c["id"]]
            L.n("5 claim ids lower-cased")
    for _, e in all_entities(files):
        e["attrs"], k = walk_replace(e.get("attrs") or {}, CLAIM_RENAMES)
        L.n("5 references to the renamed claim updated", k) if k else None
    if relations is not None:
        for r in relations:
            if r.get("claim") in CLAIM_RENAMES:
                r["claim"] = CLAIM_RENAMES[r["claim"]]
    # one canonical URL per page: www and bare host spellings
    uses = Counter()
    for (kind, stem), rows in files.items():
        for r in rows:
            if kind == "sources":
                uses[B.norm_url(r["url"])] += 1
            elif kind == "claims":
                for s in r.get("sources") or []:
                    uses[B.norm_url(s["url"])] += 1
            else:
                for u in r.get("sources") or []:
                    uses[B.norm_url(u)] += 1
    twins = defaultdict(set)
    for u in uses:
        twins[re.sub(r"^https?://(www\.)?", "", u).lower()].add(u)
    canon = {}
    for k, us in twins.items():
        if len(us) > 1:
            keep = sorted(us, key=lambda u: (-uses[u], "://www." not in u, u))[0]
            for u in us:
                if u != keep:
                    canon[u] = keep
            L.n("5 pages cited under two URLs merged to one")
            L.ed("URL merges (for the record)", f"<{keep}> kept; " + ", ".join(f"<{u}>" for u in sorted(us - {keep})) + " retired")
    if canon:
        for (kind, stem), rows in files.items():
            if kind == "sources":
                for r in rows:
                    if B.norm_url(r["url"]) in canon:
                        r["url"] = canon[B.norm_url(r["url"])]
                        L.n("5 source rows re-pointed to the canonical URL")
                # two rows for one URL in one file: keep the better-accessed one
                best = {}
                for i, r in enumerate(rows):
                    u = B.norm_url(r["url"])
                    rank = (B.ACCESS_RANK.get(r.get("access"), 9), i)
                    if u not in best or rank < best[u][0]:
                        best[u] = (rank, i)
                keepi = {i for _, i in best.values()}
                if len(keepi) < len(rows):
                    L.n("5 duplicate source rows dropped after URL merge", len(rows) - len(keepi))
                    rows[:] = [r for i, r in enumerate(rows) if i in keepi]
            elif kind == "claims":
                for c in rows:
                    for s in c.get("sources") or []:
                        if B.norm_url(s["url"]) in canon:
                            s["url"] = canon[B.norm_url(s["url"])]
                            L.n("5 claim links re-pointed to the canonical URL")
            else:
                for e in rows:
                    if any(B.norm_url(u) in canon for u in e.get("sources") or []):
                        e["sources"] = dedupe(canon.get(B.norm_url(u), u) for u in e["sources"])
                        L.n("5 entity source lists re-pointed")


def step6_missables_links(files):
    for _, e in all_entities(files):
        if (e.get("attrs") or {}).get("missable") is True:
            e["attrs"]["missable"] = {"recovery": "unknown"}
            L.n("6 missable: true migrated to {recovery: unknown}")
            L.ed("Missables with no cutoff or recovery yet", f"`{e['id']}` ({e['name']})")
    for _, c in all_claims(files):
        links = c.get("sources") or []
        seen, out = {}, []
        for s in links:
            u = B.norm_url(s.get("url"))
            if u in seen:
                if (s.get("stance"), s.get("access")) != (seen[u].get("stance"), seen[u].get("access")):
                    # one link per page and claim (schema); keep the other reading in the note
                    extra = f"The same page also {s.get('stance')}: {s.get('note') or 'no note'}"
                    if extra not in (seen[u].get("note") or ""):
                        seen[u]["note"] = ((seen[u].get("note") or "").rstrip() + " " + extra).strip()
                    L.ed("Duplicate links that disagreed (first kept, the other's note appended)", f"`{c['id']}` <{u}>: "
                         f"{seen[u].get('stance')}/{seen[u].get('access')} kept, {s.get('stance')}/{s.get('access')} dropped")
                L.n("6 duplicate links inside a claim dropped")
                continue
            seen[u] = s
            out.append(s)
        if len(out) != len(links):
            c["sources"] = out
        for s in out:
            k = (c["id"], B.norm_url(s.get("url")))
            if k in STANCE_FIXES and s.get("stance") == "mentions":
                s["stance"] = "supports"
                L.n("6 mentions-only leads whose source supports them: stance -> supports")
                L.ed("Stance changes (for the record)", f"`{c['id']}`: mentions -> supports, because {STANCE_FIXES[k]}")
    for k, why in MENTION_LEADS_KEPT.items():
        L.ed("Leads kept on a mentions-only link (the check now accepts these)", f"`{k}`: {why}")


def fresh_build():
    B.R = B.Report()
    meta, model, db = B.build()
    if meta is None:
        raise SystemExit("build failed: " + "; ".join(B.R.sections.get("Fatal", [])))
    return model, db


def step4_clamps(files):
    model, db = fresh_build()
    above = {k: g for k, s, g in db.execute("SELECT key, status, evidence_grade FROM chk_status_above_evidence")}
    first = {k: e for k, f, e in db.execute("SELECT key, first_seen_on, earliest_support_on FROM chk_first_seen_after_sources")}
    for _, c in all_claims(files):
        if c["id"] in above:
            g = above[c["id"]]
            if g is None:
                L.ed("Claims above their evidence with no grade at all", f"`{c['id']}` ({c['status']})")
                continue
            L.n(f"4 status clamped to the evidence ({c['status']} -> {g})")
            L.ed("Status clamps (for the record)", f"`{c['id']}`: {c['status']} -> {g}")
            c["status"] = g
        if c["id"] in first:
            L.n("4 first_seen moved to the earliest supporting source")
            L.ed("first_seen corrections (for the record)", f"`{c['id']}`: {c.get('first_seen')} -> {first[c['id']]}")
            c["first_seen"] = first[c["id"]]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--dry-run", action="store_true", help="print what would change; write nothing")
    args = ap.parse_args(argv)
    files = load()
    vocab = json.loads((DATA / "vocab.json").read_text(encoding="utf-8"))
    rpath = DATA / "redirects.json"
    redirects = json.loads(rpath.read_text(encoding="utf-8")) if rpath.exists() else {"entities": [], "claims": []}
    redirects.setdefault("entities", [])
    redirects.setdefault("claims", [])
    relpath = DATA / "relations.json"
    relations = json.loads(relpath.read_text(encoding="utf-8")) if relpath.exists() else None

    step0_tiers(files, vocab)
    ctl_map = step1_controls(files, redirects)
    n = retarget_entities(files, ctl_map, relations)
    L.n("1 control references retargeted", n)
    step2_stubs(files, redirects, relations)
    step3_patched(files)
    step5_ids_urls(files, relations)
    step6_missables_links(files)
    redirects["entities"].sort(key=lambda r: r["old"])
    redirects["claims"].sort(key=lambda r: r["old"])
    changed = write_all(files, vocab, redirects, args.dry_run)
    if relations is not None and not args.dry_run:
        text = dump(relations)
        if relpath.read_text(encoding="utf-8") != text:
            relpath.write_text(text, encoding="utf-8", newline="\n")
            changed.append("data/relations.json")
    if not args.dry_run:
        # step 4 needs the files on disk: the build's own evidence rules decide
        step4_clamps(files)
        changed = sorted(set(changed) | set(write_all(files, vocab, redirects, False)))
        model, db = fresh_build()
        for sec in ("Unknown vocabulary", "Unknown attrs (not loaded)"):
            for line in B.R.sections.get(sec, []):
                L.ed("Unknown attrs and vocabulary still needing a ruling", line)
        left = db.execute("SELECT COUNT(*) FROM chk_status_above_evidence").fetchone()[0]
        L.n("4 status above evidence remaining after clamps", left) if left else None
    print("Changes:")
    for what, k in sorted(L.counts.items()):
        print(f"  {k:5d}  {what}")
    print("Files " + ("that would change" if args.dry_run else "rewritten") + f": {len(changed)}")
    for p in changed:
        print("  " + p)
    if L.editor:
        print("\nFor editors:")
        for sec in sorted(L.editor):
            print(f"\n## {sec} ({len(L.editor[sec])})")
            for line in L.editor[sec]:
                print("- " + line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
