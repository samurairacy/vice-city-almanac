#!/usr/bin/env python3
"""Build the Vice City Almanac knowledge base.

    python tools/build.py                      build, gate, write js/kb.js, js/kb-schema.js
                                               and docs/build-report.md
    python tools/build.py --check              build and compare with the committed generated
                                               files; writes nothing; exit 1 on any difference
                                               or fatal failure
    python tools/build.py --sqlite db/kb.sqlite   also write the database file (never commit it)
    python tools/build.py --report PATH        write the markdown report somewhere else

Stdlib only (Python 3.14). Reads data/ (authoring JSON, natural keys) and
db/schema.sql, loads everything into an in-memory SQLite database in one
transaction with deferred foreign keys, runs foreign_key_check,
integrity_check, every chk_ view (failures) and every warn_ view (report),
then exports the tables. Same input gives byte-identical output: no clocks,
sorted inputs, integers assigned in sorted natural-key order.

How it works, how to add a domain, how to record a re-check run, and what
each check means: tools/README.md.
"""
import argparse
import datetime
import hashlib
import json
import re
import sqlite3
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
IMG = ROOT / "assets" / "img"           # published pictures (D-078); one row each in data/images.json
IMG_MAX_SIDE = 480
IMG_MAX_BYTES = 60 * 1024
SCHEMA = ROOT / "db" / "schema.sql"
KB_JS = ROOT / "js" / "kb.js"
SCHEMA_JS = ROOT / "js" / "kb-schema.js"
EDITION = ROOT / "edition.json"
DEFAULT_REPORT = ROOT / "docs" / "build-report.md"

# ---------------------------------------------------------------------------
# Gate switches. Every chk_ view fails the build unless it is excused here.
# The first run (2026-12-06) excused three views and made two findings
# non-fatal; tools/migrate_v2.py cleaned that data, so since round 3 every
# chk_ view and every rejected row fails the build again. Add an entry here
# only with a reason, and remove it as soon as the data is clean.
# ---------------------------------------------------------------------------
FATAL_STATUS_ABOVE_EVIDENCE = True      # status above what v_claim_evidence allows
FATAL_REJECTED_ROWS = True              # rows SQLite or the loader refuses (a malformed key)
FIRST_RUN_EXCUSED = {}                  # chk_ view -> reason; reported, not fatal
NONFATAL_CHK_VIEWS = set(FIRST_RUN_EXCUSED) | (set() if FATAL_STATUS_ABOVE_EVIDENCE else {"chk_status_above_evidence"})

FORMAT = 1
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ENTITY_KEY_RE = re.compile(r"^([a-z][a-z-]*):([a-z0-9]+(?:-[a-z0-9]+)*)$")
CLAIM_KEY_RE = re.compile(r"^([a-z0-9]+(?:-[a-z0-9]+)*)\.([a-z0-9]+(?:-[a-z0-9]+)*)$")
DISPUTE_KEY_RE = re.compile(r"^dispute\.[a-z0-9]+(?:-[a-z0-9]+)*$")
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
ACCESS_RANK = {"read": 0, "snippet": 1, "relay": 2, "refused": 3}  # refused: D-054, kept, never counted
ID_LIST_ATTRS = {"unlocks", "trains", "trained_by"}      # merged by union across files
TEXT_LIST_ATTRS = {"services", "functions"}               # free-text lists, also merged by union
GAME_RELEASE = "2026-11-19"                               # community posts before this are pre-release
OUTCOME_WORDS = {"ending", "endings", "dies", "die", "died", "death", "dead", "betray", "betrays", "betrayed",
                 "betrayal", "kill", "kills", "killed", "final", "finale", "twist", "survives", "survive",
                 "survived", "arrest", "arrested", "murder", "murdered", "fate", "reveal", "revealed", "traitor",
                 "captured", "jailed", "prison", "funeral", "sacrifice", "escape", "escapes", "fall", "falls"}
FATAL_VANISHED_KEYS = True              # public keys gone from the published js/kb.js without a redirect
RECOVERY_SYNONYMS = {"no": "never", "later": "later-chapter", "reload": "reload-only"}


# ---------------------------------------------------------------------------
# Report: every finding, grouped, deterministic order
# ---------------------------------------------------------------------------
class Report:
    def __init__(self):
        self.sections = defaultdict(list)   # section -> [line]
        self.counts = Counter()             # normalisation counters

    def add(self, section, line):
        self.sections[section].append(line)

    def count(self, what, n=1):
        self.counts[what] += n


R = Report()


def slugify(text):
    text = unicodedata.normalize("NFKD", str(text))
    text = "".join(ch for ch in text if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def fold(text):
    """Lower-case and strip diacritics, for search documents."""
    if text is None:
        return None
    text = unicodedata.normalize("NFKD", str(text))
    return "".join(ch for ch in text if not unicodedata.combining(ch)).lower()


def norm_url(url):
    return url.strip().rstrip("/") if isinstance(url, str) else url


def is_date(v):
    if not isinstance(v, str) or not DATE_RE.match(v):
        return False
    y, m, d = (int(x) for x in v.split("-"))
    try:
        datetime.date(y, m, d)
        return True
    except ValueError:
        return False


def read_json(path, rel):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        R.add("Unreadable files", f"`{rel}`: {e}. The file was skipped.")
        return None


# Facts the loader fills from other fields; an attr of the same name is not a declared fact.
FACTS_SET_ELSEWHERE = {"territory", "giver_name"}

VALUABLE_FIELDS = {"ordinal", "item", "label", "where", "opens_by", "code", "code_varies", "code_clue",
                   "value_low", "value_high", "value_basis", "value_claim", "value_note_kind", "is_key", "claim"}


def text_or_none(v):
    if v is None:
        return None
    if isinstance(v, str):
        v = v.strip()
        return v or None
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, (int, float)):
        return str(v)
    return json.dumps(v, ensure_ascii=False)


def as_list(v):
    if v is None:
        return []
    return v if isinstance(v, list) else [v]


def as_bool(v, where):
    if v is None or isinstance(v, bool):
        return None if v is None else int(v)
    R.add("Values not understood", f"{where}: expected true/false/null, got {v!r}; stored as unknown")
    return None


def as_int(v, where, lo=None):
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, int):
        R.add("Values not understood", f"{where}: expected an integer, got {v!r}; stored as unknown")
        return None
    if lo is not None and v < lo:
        R.add("Values not understood", f"{where}: {v} is below {lo}; stored as unknown")
        return None
    return v


# ---------------------------------------------------------------------------
# Loading authoring files
# ---------------------------------------------------------------------------
def load_domain_files():
    out = {"sources": {}, "entities": {}, "claims": {}}
    for kind in out:
        for path in sorted((DATA / kind).glob("*.json")):
            rows = read_json(path, f"data/{kind}/{path.name}")
            if rows is None:
                continue
            if not isinstance(rows, list):
                R.add("Unreadable files", f"`data/{kind}/{path.name}`: top level is not an array. Skipped.")
                continue
            out[kind][path.stem] = [r for r in rows if isinstance(r, dict)]
    return out


def input_files():
    files = [SCHEMA] + sorted(p for p in DATA.rglob("*.json") if p.is_file())
    return files


def input_digest():
    h = hashlib.sha256()
    for p in input_files():
        rel = p.relative_to(ROOT).as_posix()
        text = p.read_text(encoding="utf-8").replace("\r\n", "\n")
        h.update(rel.encode() + b"\0" + text.encode("utf-8") + b"\0")
    return h.hexdigest()


# ---------------------------------------------------------------------------
# The model the build assembles before touching SQLite
# ---------------------------------------------------------------------------
class Model:
    def __init__(self, vocab, lookups):
        self.vocab = vocab
        self.lookups = lookups               # table -> set(codes) after vocab seeding
        self.domains = []
        self.runs = {}                       # key -> dict
        self.run_domains = defaultdict(set)
        self.publishers = {}                 # name -> dict
        self.communities = {}                # key -> dict
        self.sources = {}                    # url -> dict
        self.retrievals = {}                 # (url, run) -> dict
        self.metrics = {}                    # (url, observed_on) -> dict
        self.entities = {}                   # key -> merged dict
        self.subtype = {}                    # key -> (table, {col: val})
        self.children = defaultdict(list)    # table -> [dict with *_key fields]
        self.relations = {}                  # (from, rel, to) -> claim_key
        self.missable = {}                   # key -> dict
        self.not_missable = {}               # key -> {"claim": key, "where": str}: missable {"never": claim}
        self.facts = {}                      # (key, attr) -> dict
        self.refs = Counter()                # entity key -> references
        self.ref_where = defaultdict(set)
        self.versions = {}                   # version key -> dict
        self.version_by_label = {}           # (label, platform or None) -> version key
        self.version_alias = {}              # (spelling, platform or None) -> (label, platform) it is another spelling of
        self.guide_links = []                # [[guide:<key>]] links, checked once every guide is read
        self.disputes = {}                   # key -> dict
        self.claims = {}                     # key -> dict
        self.claim_sources = []
        self.claim_entities = []
        self.tags = set()
        self.claim_tags = []
        self.claim_asks = []                 # {claim, ordinal, text}: reader phrasings, a search field
        self.claim_audiences = []
        self.checks = {}                     # (claim, run) -> dict
        self.patch_effects = {}              # (claim, patch) -> dict
        self.claim_relations = []
        self.chapter_numbers = {}            # chapter entity key -> number
        self.relation_rules = []
        self.entity_types = {}               # code -> subtype table
        self.entity_redirects = {}           # old key -> {"new", "retired_on", "reason"}
        self.claim_redirects = {}
        self.dispute_redirects = {}          # dispute keys (round sixteen): same shape
        self.patch_versions = {}             # patch key -> {"labels", "released_on", "aliases"}
        self.guides = {}                     # key -> dict (sections, blocks)
        self.checklists = {}                 # key -> dict (items)

    # -- lookups -------------------------------------------------------------
    def code(self, table, value, where, slug=True):
        if value is None:
            return None
        code = slugify(value) if slug else value
        if slug and code != value:
            R.count(f"{table} values normalised to kebab case ('{value}' to '{code}')")
        if code in self.lookups[table]:
            return code
        R.add("Unknown vocabulary", f"{where}: `{value}` is not in `{table}`; stored as unknown. Add it to data/vocab.json if it is real.")
        return None

    # -- entity references -----------------------------------------------------
    def ref(self, key, where, expect=None):
        """Validate an entity reference; count it; return the key or None.
        A retired key (data/redirects.json) is followed to its live key."""
        if not isinstance(key, str):
            R.add("Bad entity references", f"{where}: {key!r} is not an entity id")
            return None
        key = key.strip()
        if key in self.entity_redirects:
            R.add("References to retired keys", f"{where}: `{key}` is retired; followed the redirect to `{self.entity_redirects[key]['new']}`")
            key = self.entity_redirects[key]["new"]
        m = ENTITY_KEY_RE.match(key)
        if not m or m.group(1) not in self.entity_types:
            R.add("Bad entity references", f"{where}: `{key}` is not a valid `<type>:<slug>` id")
            return None
        if expect and m.group(1) not in (expect if isinstance(expect, (set, tuple, list)) else {expect}):
            R.add("Bad entity references", f"{where}: `{key}` should be a {expect}")
            return None
        self.refs[key] += 1
        self.ref_where[key].add(where.split(" ")[0])
        return key

    def claim_ref(self, key, where):
        """A claim key used outside its own file: follow a redirect, require it to exist."""
        if key is None:
            return None
        if not isinstance(key, str):
            R.add("Bad claim references", f"{where}: {key!r} is not a claim key")
            return None
        key = key.strip()
        if key in self.claim_redirects:
            R.add("References to retired keys", f"{where}: claim `{key}` is retired; followed the redirect to `{self.claim_redirects[key]['new']}`")
            key = self.claim_redirects[key]["new"]
        if key not in self.claims:
            R.add("Bad claim references", f"{where}: claim `{key}` does not exist")
            return None
        return key

    def relate(self, frm, rel, to, where, claim=None, note=None):
        if frm is None or to is None:
            return
        if frm == to:
            R.add("Bad entity references", f"{where}: `{frm}` {rel} itself; dropped")
            return
        cur = self.relations.setdefault((frm, rel, to), {"claim": claim, "note": note})
        if cur["claim"] is None and claim is not None:
            cur["claim"] = claim
        if cur["note"] is None and note is not None:
            cur["note"] = note


# ---------------------------------------------------------------------------
# Runs
# ---------------------------------------------------------------------------
def load_runs(model):
    runs = read_json(DATA / "runs.json", "data/runs.json") if (DATA / "runs.json").exists() else None
    if not runs:
        R.add("Fatal", "data/runs.json is missing or empty: every row must belong to a research run.")
        return
    extra = []
    for path in sorted((DATA / "runs").glob("*.json")) if (DATA / "runs").exists() else []:
        doc = read_json(path, f"data/runs/{path.name}")
        if isinstance(doc, dict) and isinstance(doc.get("run"), dict):
            extra.append((doc["run"], doc))
    for run, doc in [(r, None) for r in runs] + extra:
        key = run.get("key")
        if key in model.runs:
            if doc is None:
                R.add("Fatal", f"run `{key}` is defined twice in data/runs.json")
            else:
                model.runs[key]["doc"] = doc
            continue
        if not (isinstance(key, str) and re.match(r"^run-\d{4}-\d{2}-\d{2}[a-z0-9-]*$", key)):
            R.add("Fatal", f"run key {key!r} must look like run-YYYY-MM-DD-<slug>")
            continue
        if not (is_date(run.get("started_on")) and is_date(run.get("ended_on"))):
            R.add("Fatal", f"run `{key}` needs started_on and ended_on dates")
            continue
        model.runs[key] = {"key": key, "kind": run.get("kind"), "started_on": run["started_on"],
                           "ended_on": run["ended_on"], "model": run.get("model"),
                           "note": run.get("note"), "doc": doc}
        for d in as_list(run.get("domains")):
            model.run_domains[key].add(d)


def run_for(model, domain, date, where, first_after=False):
    """The run a v1 row belongs to: lists the domain and covers the date.

    first_after: the date is when the row's subject was first seen, not when a run
    touched it, so a date between runs, or before the domain's first run, belongs to
    the first run that ends on or after it (the earliest that could have recorded it).
    Only a date after every run listing the domain falls to the latest, with a finding."""
    cands = sorted(k for k, ds in model.run_domains.items() if domain in ds)
    if not cands:
        R.add("Fatal", f"no run in data/runs.json lists domain `{domain}` ({where})")
        return None
    if date:
        cover = [k for k in cands if model.runs[k]["started_on"] <= date <= model.runs[k]["ended_on"]]
        if len(cover) == 1:
            return cover[0]
        if len(cover) > 1:
            # Two runs on one day (a first round, then a second pass): a row with no
            # ledger entry belongs to the earliest; a later run claims its rows
            # explicitly through data/runs/<run>.json.
            cover.sort(key=lambda k: (model.runs[k]["started_on"], model.runs[k].get("kind") != "initial", k))
            return cover[0]
        if first_after:
            later = sorted((k for k in cands if model.runs[k]["ended_on"] >= date),
                           key=lambda k: (model.runs[k]["ended_on"], model.runs[k]["started_on"],
                                          model.runs[k].get("kind") != "initial", k))
            if later:
                R.count("notes first seen outside every run: recorded in the next run that lists their domain")
                return later[0]
        R.add("Run attribution", f"{where}: date {date} is outside every run listing `{domain}`; attributed to {cands[-1]}")
    return cands[-1]


# ---------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------
def canonical_publisher(model, name):
    if not isinstance(name, str) or not name.strip():
        return None
    name = name.strip()
    alias = model.vocab.get("publisher_alias", {})
    if name in alias:
        R.count("publisher names mapped by publisher_alias")
        return alias[name]
    for prefix, canon in model.vocab.get("publisher_alias_prefix", {}).items():
        if name.startswith(prefix):
            R.count("publisher names mapped by publisher_alias_prefix")
            return canon
    return name


def site_label(host):
    host = (host or "").lower()
    host = re.sub(r"^(www\d?|old|m|en|amp)\.", "", host)
    parts = host.split(".")
    if len(parts) >= 3 and parts[-2] in ("co", "com", "org", "net", "gov", "ac") and len(parts[-1]) == 2:
        return parts[-3]
    return parts[-2] if len(parts) >= 2 else (parts[0] or "source")


GENERIC_SEGMENTS = {"comments", "r", "u", "wiki", "wikis", "article", "articles", "news", "guide", "guides",
                    "en", "en-us", "en-gb", "us", "gaming", "games", "game", "post", "posts", "p", "watch",
                    "video", "videos", "status", "threads", "thread", "topic", "index", "amp", "s", "t"}


def source_key_base(url):
    parts = urlsplit(url)
    label = site_label(parts.hostname)
    segs = [s for s in parts.path.split("/") if s]
    q = parse_qs(parts.query)
    slug = ""
    if "v" in q and q["v"]:
        slug = slugify(q["v"][0])
    elif not segs and q.get("p") and q["p"][0].isdigit():
        slug = "p" + q["p"][0]      # a bare ?p=<post id> address: the id is the only stable name it has
    for seg in reversed(segs):
        if slug:
            break
        seg = re.sub(r"\.(html?|php|aspx?)$", "", seg, flags=re.I)
        cand = slugify(seg)
        if not cand or cand.isdigit() or cand in GENERIC_SEGMENTS:
            continue
        if re.fullmatch(r"[a-z0-9]{5,8}", cand) and re.search(r"\d", cand) and "/comments/" in parts.path:
            continue     # reddit post id
        if len(cand) > 24 and re.fullmatch(r"[a-z0-9]+", cand) and re.search(r"\d", cand):
            continue     # opaque article id
        slug = cand
    if len(slug) > 40:
        cut = slug[:40]
        slug = cut[:cut.rfind("-")] if "-" in cut[20:] else cut
        slug = slug.strip("-")
    return f"{label}-{slug}" if slug and slug != label else label


def load_sources(model, files):
    rows = defaultdict(list)       # url -> [(domain, row)]
    for domain in sorted(files):
        for i, s in enumerate(files[domain]):
            url = norm_url(s.get("url"))
            where = f"sources/{domain}.json[{i}]"
            if not isinstance(url, str) or not re.match(r"^https?://\S+$", url):
                R.add("Rejected rows", f"{where}: url {s.get('url')!r} is missing or not http(s)")
                continue
            rows[url].append((domain, s))
    tier_seen = defaultdict(lambda: defaultdict(set))
    vocab_tier = model.vocab.get("publisher_tier", {})
    for url in sorted(rows):
        group = rows[url]
        pref_domain, pref = sorted(group, key=lambda ds: (ACCESS_RANK.get(ds[1].get("access"), 9), ds[0]))[0]
        where = f"source <{url}>"

        def pick(field, group=group, pref=pref, where=where):
            norm = (lambda v: canonical_publisher(model, v)) if field == "publisher" else (lambda v: v)
            val = pref.get(field)
            others = {json.dumps(norm(r.get(field)), ensure_ascii=False) for d, r in group if r.get(field) is not None}
            if val is None:
                val = next((r.get(field) for d, r in group if r.get(field) is not None), None)
            if len(others) > 1:
                if field in ("title", "note"):
                    R.count(f"same URL with a differently worded {field} in another file (preferred row's kept)")
                else:
                    R.add("Source merge conflicts", f"{where}: `{field}` differs across files "
                          + "; ".join(f"{d}: {json.dumps(r.get(field), ensure_ascii=False)}" for d, r in group)
                          + f". Kept {json.dumps(val, ensure_ascii=False)}.")
            return val

        publisher = canonical_publisher(model, pick("publisher"))
        if publisher is None:
            R.add("Rejected rows", f"{where}: no publisher")
            continue
        tiers = {r.get("tier") for d, r in group if r.get("tier") in (1, 2, 3, 4, 5)}
        if not tiers:
            R.add("Rejected rows", f"{where}: no valid tier")
            continue
        for d, r in group:
            if r.get("tier") in (1, 2, 3, 4, 5):
                tier_seen[publisher][r["tier"]].add(d)
        if len(tiers) == 1:
            tier = tiers.pop()
        else:
            tier = vocab_tier.get(publisher, max(tiers))
            R.add("Source tier conflicts", f"{where}: tiers "
                  + ", ".join(f"{r.get('tier')} ({d})" for d, r in group) + f"; resolved to {tier}")
        kind = pick("kind")
        if kind not in model.lookups["source_kind"]:
            R.add("Rejected rows", f"{where}: kind {kind!r} not in vocabulary")
            continue
        if (kind == "llm-report") != (tier == 5):
            R.add("Rejected rows", f"{where}: kind {kind} with tier {tier} (an llm-report is tier 5, and only it)")
            continue
        published = pick("published")
        if published is not None and not is_date(published):
            R.add("Values not understood", f"{where}: published {published!r} is not a date; stored as unknown")
            published = None
        comm = pref.get("community") or next((r.get("community") for d, r in group if r.get("community")), None)
        community_key = None
        score = comments = None
        if comm or (tier == 3 and "reddit.com/r/" in url):
            platform = (comm or {}).get("platform") or ("reddit" if "reddit.com" in url else None)
            sub = (comm or {}).get("sub")
            if not sub and "reddit.com/r/" in url:
                sub = "r/" + url.split("reddit.com/r/")[1].split("/")[0]
                R.count("reddit communities derived from the URL")
            if comm:
                score, comments = comm.get("score"), comm.get("comments")
            if tier != 3:
                R.add("Values not understood", f"{where}: community given on a tier {tier} source; dropped")
            elif platform and sub:
                platform = slugify(platform)
                if platform not in model.lookups["community_platform"]:
                    R.add("Unknown vocabulary", f"{where}: community platform `{platform}` unknown; community dropped")
                else:
                    community_key = f"{platform}:{slugify(sub)}"
                    model.communities.setdefault(community_key, {"key": community_key, "platform": platform, "name": sub})
        best_access = pref.get("access") if pref.get("access") in ACCESS_RANK else None
        if best_access is None:
            R.add("Rejected rows", f"{where}: access {pref.get('access')!r} not in vocabulary")
            continue
        retrieved = sorted(r.get("retrieved") for d, r in group if is_date(r.get("retrieved")))
        if not retrieved:
            R.add("Rejected rows", f"{where}: no valid `retrieved` date")
            continue
        run = run_for(model, pref_domain, retrieved[0], where)
        if run is None:
            continue
        model.publishers.setdefault(publisher, {"name": publisher, "hosts": Counter()})
        model.publishers[publisher]["hosts"][urlsplit(url).hostname or ""] += 1
        # D-060: a headline's own grade. Across files the highest grade wins
        # (when unsure, grade higher), with the chapter given beside it.
        title_spoiler, title_chapter = 0, None
        for d, r in group:
            ts, tc = r.get("title_spoiler"), r.get("title_chapter")
            if ts is not None and (not isinstance(ts, int) or isinstance(ts, bool) or not 0 <= ts <= 3):
                R.add("Values not understood", f"{where}: title_spoiler {ts!r} is not 0 to 3; read as 3")
                ts = 3
            if tc is not None and (not isinstance(tc, int) or isinstance(tc, bool) or not 1 <= tc <= 5):
                R.add("Values not understood", f"{where}: title_chapter {tc!r} is not 1 to 5; dropped")
                tc = None
            if (ts or 0) > title_spoiler or ((ts or 0) == title_spoiler and title_chapter is None):
                title_spoiler, title_chapter = ts or 0, tc if ts else title_chapter
            elif tc is not None and title_chapter is None and title_spoiler:
                title_chapter = tc
        # The address's own grade (round twenty-four): the same reading, per
        # address; the highest across files wins.
        address_spoiler, address_chapter = 0, None
        for d, r in group:
            ag, ac = r.get("address_spoiler"), r.get("address_chapter")
            if ag is not None and (not isinstance(ag, int) or isinstance(ag, bool) or not 0 <= ag <= 3):
                R.add("Values not understood", f"{where}: address_spoiler {ag!r} is not 0 to 3; read as 3")
                ag = 3
            if ac is not None and (not isinstance(ac, int) or isinstance(ac, bool) or not 1 <= ac <= 5):
                R.add("Values not understood", f"{where}: address_chapter {ac!r} is not 1 to 5; dropped")
                ac = None
            if (ag or 0) > address_spoiler or ((ag or 0) == address_spoiler and address_chapter is None):
                address_spoiler, address_chapter = ag or 0, ac if ag else address_chapter
            elif ac is not None and address_chapter is None and address_spoiler:
                address_chapter = ac
        model.sources[url] = {
            "title_spoiler": title_spoiler, "title_chapter": title_chapter,
            "address_spoiler": address_spoiler, "address_chapter": address_chapter,
            "url": url, "title": text_or_none(pick("title")) or url, "publisher": publisher, "kind": kind,
            "tier": tier, "author": text_or_none(pick("author")), "published_on": published,
            "community_key": community_key, "copy_of": norm_url(pick("copy_of")), "note": text_or_none(pick("note")),
        }
        model.retrievals[(url, run)] = {"retrieved_on": retrieved[0], "access": best_access, "outcome": "ok"}
        if (isinstance(score, int) or isinstance(comments, int)) and community_key:
            model.metrics[(url, retrieved[0])] = {"run": run, "score": score if isinstance(score, int) else None,
                                                   "comment_count": comments if isinstance(comments, int) else None}
    # publisher tiers seen in data, for the report
    for pub in sorted(tier_seen, key=str.lower):
        seen = tier_seen[pub]
        if len(seen) > 1:
            R.add("Publisher tier conflicts", f"{pub}: " + "; ".join(
                f"tier {t} in {', '.join(sorted(ds))}" for t, ds in sorted(seen.items()))
                + f". vocab.json says {vocab_tier.get(pub, 'nothing')}.")
    for pub in sorted(model.publishers, key=str.lower):
        if pub not in vocab_tier:
            R.add("Publishers missing from vocab.json", f"{pub}: add a default tier to data/vocab.json publisher_tier")
    # The same page under two spellings of its URL (www or not, http or https):
    # reported, not merged, because the contract says one canonical URL.
    twins = defaultdict(list)
    for url in model.sources:
        twins[re.sub(r"^https?://(www\.)?", "", url).lower()].append(url)
    for k in sorted(twins):
        if len(twins[k]) > 1:
            R.add("Probable duplicate sources", " and ".join(f"<{u}>" for u in sorted(twins[k]))
                  + ": one page under two URLs; pick one canonical URL in the sources files")
    # copy_of must point at a known source
    for url, s in model.sources.items():
        if s["copy_of"] and s["copy_of"] not in model.sources:
            R.add("Bad source references", f"source <{url}>: copy_of <{s['copy_of']}> is not a known source; dropped")
            s["copy_of"] = None
    # ... and at a root: the evidence view counts a copy under its original's publisher
    # one step up only, so a chain would count the middle row as the voice. Fatal.
    for problem in copy_chain_problems({u: s["copy_of"] for u, s in model.sources.items()}):
        R.add("Fatal", problem)
    for failure in copy_chain_self_test():
        R.add("Fatal", failure)
    # route keys
    bases = defaultdict(list)
    for url in sorted(model.sources):
        bases[source_key_base(url)].append(url)
    # A route key that was published under an older rule is kept by pinning it (vocab.json, source_key_pin).
    pins = {norm_url(u): k for u, k in (model.vocab.get("source_key_pin") or {}).items()}
    taken = set()
    for url, key in sorted(pins.items()):
        if url not in model.sources:
            R.add("Bad source references", f"source_key_pin: <{url}> is not a known source")
        elif not re.fullmatch(r"[a-z0-9][a-z0-9.-]*", key or "") or key in taken:
            R.add("Bad source references", f"source_key_pin: key {key!r} for <{url}> is malformed or pinned twice")
        else:
            model.sources[url]["key"] = key
            taken.add(key)
    for base, urls in bases.items():
        free = [u for u in urls if not model.sources[u].get("key")]
        for url in free:
            alone = len(free) == 1 and base not in taken
            model.sources[url]["key"] = base if alone else f"{base}-{hashlib.sha1(url.encode()).hexdigest()[:6]}"


# ---------------------------------------------------------------------------
# Entities
# ---------------------------------------------------------------------------
def merge_entities(model, files):
    defs = defaultdict(list)    # key -> [(domain, row, where)]
    for domain in sorted(files):
        for i, e in enumerate(files[domain]):
            key = e.get("id")
            where = f"entities/{domain}.json[{i}] {key}"
            m = ENTITY_KEY_RE.match(key) if isinstance(key, str) else None
            if not m:
                R.add("Rejected rows", f"{where}: id must be `<type>:<kebab-slug>`")
                continue
            if m.group(1) not in model.entity_types:
                R.add("Rejected rows", f"{where}: type `{m.group(1)}` is not an entity type")
                continue
            if e.get("type") not in (None, m.group(1)):
                R.add("Rejected rows", f"{where}: type `{e.get('type')}` does not match the id prefix")
                continue
            if not isinstance(e.get("attrs", {}) or {}, dict):
                R.add("Rejected rows", f"{where}: attrs is not an object")
                continue
            defs[key].append((domain, e, where))
    owners = model.vocab.get("entity_owner", {})
    for key in sorted(defs):
        group = defs[key]
        etype = key.split(":")[0]
        domains = [d for d, _, _ in group]
        owner = owners.get(etype)
        owner = owner if owner in domains else domains[0]
        group.sort(key=lambda g: (g[0] != owner, g[0]))
        od, base, where = group[0]
        merged = {"key": key, "type": etype, "domain": od, "files": domains,
                  "name": text_or_none(base.get("name")), "summary": text_or_none(base.get("summary")),
                  "spoiler": base.get("spoiler"), "chapter": base.get("chapter"),
                  "aliases": [], "sources": [], "attrs": dict(base.get("attrs") or {})}
        for d, e, w in group[1:]:
            for f in ("name", "summary", "spoiler", "chapter"):
                v = e.get(f) if f in ("spoiler", "chapter") else text_or_none(e.get(f))
                if merged[f] is None and v is not None:
                    merged[f] = v
                elif v is not None and v != merged[f] and f in ("spoiler", "chapter"):
                    R.add("Entity merge conflicts", f"`{key}`: {f} {merged[f]!r} ({od}) vs {v!r} ({d}); kept {od}'s")
            for a, v in (e.get("attrs") or {}).items():
                cur = merged["attrs"].get(a)
                if cur in (None, [], {}, ""):
                    if v not in (None, [], {}, ""):
                        merged["attrs"][a] = v
                elif v not in (None, [], {}, "") and v != cur:
                    if a in ID_LIST_ATTRS | TEXT_LIST_ATTRS and isinstance(cur, list) and isinstance(v, list):
                        merged["attrs"][a] = cur + [x for x in v if x not in cur]
                        if a in TEXT_LIST_ATTRS:
                            R.count(f"`{a}` lists merged by union across domain files")
                    else:
                        R.add("Entity merge conflicts", f"`{key}`.{a}: {json.dumps(cur, ensure_ascii=False)[:120]} ({od}) vs "
                              f"{json.dumps(v, ensure_ascii=False)[:120]} ({d}); kept {od}'s")
        for d, e, w in group:
            for a in as_list(e.get("aliases")):
                a = text_or_none(a)
                if a and a not in merged["aliases"] and a != merged["name"]:
                    merged["aliases"].append(a)
            for u in as_list(e.get("sources")):
                u = norm_url(u)
                if u not in merged["sources"]:
                    merged["sources"].append(u)
        if len(group) > 1:
            R.count("entities defined in more than one domain file (merged)")
        if merged["name"] is None:
            R.add("Rejected rows", f"{where}: name missing")
            continue
        if merged["summary"] is None:
            R.add("Values not understood", f"`{key}`: summary missing; stored empty")
            merged["summary"] = ""
        if merged["spoiler"] not in (0, 1, 2, 3):
            R.add("Values not understood", f"`{key}`: spoiler {merged['spoiler']!r} invalid; stored as 0")
            merged["spoiler"] = 0
        model.entities[key] = merged


def map_entity(model, e):
    """Turn a merged entity's attrs into subtype columns, child rows, edges, facts."""
    key, t, attrs = e["key"], e["type"], dict(e["attrs"])
    w = f"`{key}`"
    cols = {}
    used = set()

    def take(name):
        used.add(name)
        return attrs.get(name)

    def child(table, **row):
        model.children[table].append(row)

    def missable(spec):
        if spec in (None, False):
            return
        if spec is True:
            model.missable[key] = {"recovery": "unknown", "recover_how": None, "claim": None,
                                   "stakes": "unknown", "replaceable_by": None, "note": None, "window": "before"}
            return
        if not isinstance(spec, dict):
            R.add("Values not understood", f"{w}.missable: {spec!r} is not true/false or an object")
            return
        # "Cannot be missed" (schema 8): {"never": "<claim key>"}, a note tied to
        # this entry that says so in terms. Checked once the claims are read.
        if "never" in spec:
            others = sorted(set(spec) - {"never"})
            if others:
                R.add("Fatal", f"`{key}` missable.never: takes no other fields, found {others} (an entry is either missable or cannot be missed, not both)")
                return
            model.not_missable[key] = {"claim": spec["never"], "where": f"{w}.missable.never"}
            return
        rec = spec.get("recovery") or spec.get("recoverable") or "unknown"
        rec = RECOVERY_SYNONYMS.get(rec, rec)
        if rec not in model.lookups["miss_recovery"]:
            R.add("Unknown vocabulary", f"{w}.missable.recovery `{rec}` unknown; stored as unknown")
            rec = "unknown"
        stakes = spec.get("stakes") or "unknown"
        if stakes not in model.lookups["miss_stakes"]:
            R.add("Unknown vocabulary", f"{w}.missable.stakes `{stakes}` unknown; stored as unknown")
            stakes = "unknown"
        extra = sorted(set(spec) - {"recovery", "recoverable", "recover_how", "claim", "cutoff", "closes_at",
                                    "available_after", "opens_at", "stakes", "replaceable_by", "note", "window"})
        if extra:
            R.add("Unknown attrs (not loaded)", f"missable fields {extra} on {w}")
        # "window": "during" (schema 9): had only inside the cutoff mission, not
        # before it starts. It needs exactly one cutoff, and that a mission:
        # "during" a chapter, or during one of several, says nothing a page can print.
        window = spec.get("window", "before")
        cuts = as_list(spec.get("cutoff") or spec.get("closes_at"))
        # "risk" (schema 10): not done before it nor had inside it, but can be
        # lost by what happens inside it. The same rule: one cutoff mission.
        if window not in ("before", "during", "risk"):
            R.add("Fatal", f"`{key}` missable.window: {window!r} is not \"before\", \"during\" or \"risk\"")
            window = "before"
        elif window in ("during", "risk") and (len(cuts) != 1 or not isinstance(cuts[0], str) or not cuts[0].startswith("mission:")):
            R.add("Fatal", f"`{key}` missable.window {window!r} needs one cutoff mission, found {cuts!r}")
            window = "before"
        model.missable[key] = {"recovery": rec, "recover_how": text_or_none(spec.get("recover_how")),
                               "claim": spec.get("claim"), "stakes": stakes,
                               "replaceable_by": text_or_none(spec.get("replaceable_by")),
                               "note": text_or_none(spec.get("note")), "window": window}
        for c in as_list(spec.get("cutoff") or spec.get("closes_at")):
            model.relate(key, "cutoff-before", model.ref(c, f"{w}.missable.cutoff", ("mission", "chapter")), w)
        for c in as_list(spec.get("available_after") or spec.get("opens_at")):
            model.relate(key, "available-after", model.ref(c, f"{w}.missable.available_after", ("mission", "chapter")), w)

    missable(take("missable"))

    if t == "chapter":
        num = as_int(take("number"), f"{w}.number", 0)
        if num is None:
            m = re.search(r"(\d+)$", key)
            num = int(m.group(1)) if m else None
        cols["number"] = num
        cols["ends_with_mission_id"] = model.ref(take("ends_with"), f"{w}.ends_with", "mission") if attrs.get("ends_with") else None
    elif t == "mission":
        cols["kind"] = model.code("mission_kind", take("kind"), f"{w}.kind")
        cols["story_order"] = as_int(take("order"), f"{w}.order", 1)
        giver = take("giver")
        if isinstance(giver, str) and ENTITY_KEY_RE.match(giver.strip()):
            cols["giver_id"] = model.ref(giver, f"{w}.giver", "character")
        elif giver is not None:
            model.facts[(key, "giver_name")] = {"value_text": text_or_none(giver)}
            R.add("Values kept in the escape hatch", f"{w}.giver is a name ({giver!r}), not a character id; kept as entity_fact giver_name")
        cols["is_point_of_no_return"] = as_bool(take("point_of_no_return"), f"{w}.point_of_no_return")
        prot = take("protagonist")
        pmap = model.vocab.get("protagonist_map", {})
        for p in as_list(prot):
            targets = pmap.get(p, [p]) if isinstance(p, str) else [p]
            for c in targets:
                model.relate(key, "played-as", model.ref(c, f"{w}.protagonist", "character"), w)
        for u in as_list(take("unlocks")):
            model.relate(key, "unlocks", model.ref(u, f"{w}.unlocks"), w)
    elif t == "character":
        cols["role"] = model.code("character_role", take("role"), f"{w}.role")
        fc = take("first_chapter")
        if fc is not None:
            if e["chapter"] is None:
                e["chapter"] = fc
            elif fc != e["chapter"]:
                R.add("Entity merge conflicts", f"{w}: chapter {e['chapter']} but first_chapter {fc}; kept chapter")
    elif t == "region":
        cols["parent_region_id"] = model.ref(take("parent"), f"{w}.parent", "region") if attrs.get("parent") else None
    elif t == "location":
        cols["region_id"] = model.ref(take("region"), f"{w}.region", "region") if attrs.get("region") else None
        cols["kind"] = model.code("location_kind", take("kind"), f"{w}.kind")
        for i, s in enumerate([x for x in (text_or_none(v) for v in as_list(take("services"))) if x], 1):
            child("location_service", location=key, ordinal=i, service=s)
        seen_ord = set()
        for i, v in enumerate(as_list(take("valuables")), 1):
            wv = f"{w}.valuables[{i}]"
            if not isinstance(v, dict):
                R.add("Values not understood", f"{wv}: {v!r} is not an object; dropped")
                continue
            extra = set(v) - VALUABLE_FIELDS
            if extra:
                R.add("Values not understood", f"{wv}: unknown fields {sorted(extra)}; ignored")
            ordinal = as_int(v.get("ordinal", i), f"{wv}.ordinal", lo=1)
            if ordinal is None or ordinal in seen_ord:
                R.add("Rejected rows", f"{wv}: ordinal {v.get('ordinal')!r} is missing or used twice")
                continue
            seen_ord.add(ordinal)
            if not v.get("claim"):
                R.add("Rejected rows", f"{wv}: a valuable needs the claim it rests on")
                continue
            code = text_or_none(v.get("code"))
            varies = as_bool(v.get("code_varies"), f"{wv}.code_varies") or 0
            if code is not None and varies:
                R.add("Values not understood", f"{wv}: a code that varies per save cannot also be given; code dropped")
                code = None
            child("location_valuable", location=key, ordinal=ordinal,
                  item=model.ref(v.get("item"), f"{wv}.item") if v.get("item") else None,
                  label=text_or_none(v.get("label")), where_text=text_or_none(v.get("where")),
                  opens_by=model.code("valuable_open_method", v.get("opens_by"), f"{wv}.opens_by"),
                  code=code, code_varies=varies, code_clue=text_or_none(v.get("code_clue")),
                  value_low=as_int(v.get("value_low"), f"{wv}.value_low", lo=0),
                  value_high=as_int(v.get("value_high"), f"{wv}.value_high", lo=0),
                  value_basis=model.code("valuable_value_basis", v.get("value_basis"), f"{wv}.value_basis"),
                  value_claim=v.get("value_claim"),
                  value_note_kind=model.code("valuable_note_kind", v.get("value_note_kind"), f"{wv}.value_note_kind"),
                  is_key=1 if v.get("is_key") is None else as_bool(v.get("is_key"), f"{wv}.is_key"),
                  claim=v.get("claim"))
    elif t == "weapon":
        cols["weapon_class"] = model.code("weapon_class", take("class"), f"{w}.class")
        cols["is_unique"] = as_bool(take("unique"), f"{w}.unique")
        cols["base_weapon_id"] = model.ref(take("base_weapon"), f"{w}.base_weapon", "weapon") if attrs.get("base_weapon") else None
        cols["acquisition"] = text_or_none(take("acquisition"))
        cols["preinstalled"] = text_or_none(take("preinstalled"))
        cols["is_carried_over"] = as_bool(take("carries_over"), f"{w}.carries_over")
    elif t == "gear":
        cols["category"] = model.code("gear_category", take("category"), f"{w}.category")
        cols["unlock_how"] = text_or_none(take("unlock_how"))
        cols["usage"] = text_or_none(take("use"))
    elif t == "vehicle":
        cols["vehicle_class"] = model.code("vehicle_class", take("class"), f"{w}.class")
        cols["acquisition"] = text_or_none(take("acquisition"))
        # A Standout: its own entry, built on a base model and in a set
        cols["is_standout"] = as_bool(take("standout"), f"{w}.standout")
        cols["base_vehicle_id"] = model.ref(take("base_vehicle"), f"{w}.base_vehicle", "vehicle") if attrs.get("base_vehicle") else None
        cols["standout_set"] = model.code("standout_set", take("standout_set"), f"{w}.standout_set")
        if cols["is_standout"] != 1 and (cols["base_vehicle_id"] or cols["standout_set"]):
            R.add("Values not understood", f"{w}: base_vehicle and standout_set need standout: true; dropped")
            cols["base_vehicle_id"] = cols["standout_set"] = None
    elif t == "app":
        cols["unlock_how"] = text_or_none(take("unlock_how"))
        for i, f in enumerate([x for x in (text_or_none(v) for v in as_list(take("functions"))) if x], 1):
            child("app_function", app=key, ordinal=i, description=f)
    elif t in ("system", "stat"):
        if t == "system":
            cols["is_per_character"] = as_bool(take("per_character"), f"{w}.per_character")
        else:
            cols["governs"] = text_or_none(take("governs"))
            for a in as_list(take("trained_by")):
                model.relate(model.ref(a, f"{w}.trained_by", "activity"), "trains", key, w)
        seen = set()
        for i, lv in enumerate(as_list(take("levels")), 1):
            if not isinstance(lv, dict):
                R.add("Values not understood", f"{w}.levels[{i}]: not an object")
                continue
            o = lv.get("ordinal", i)
            if not isinstance(o, int) or o in seen:
                R.add("Values not understood", f"{w}.levels[{i}]: ordinal {o!r} missing or repeated; used position {i}")
                o = i
            seen.add(o)
            th = lv.get("threshold")
            num = th if isinstance(th, (int, float)) and not isinstance(th, bool) else None
            if isinstance(th, str) and re.fullmatch(r"\$?[\d,]+(\.\d+)?", th.strip()):
                num = float(th.strip().lstrip("$").replace(",", ""))
            child("entity_level", entity=key, entity_type=t, ordinal=o, name=text_or_none(lv.get("name")),
                  threshold_text=text_or_none(th), threshold_value=float(num) if num is not None else None,
                  effect=text_or_none(lv.get("effect")))
    elif t == "activity":
        cols["kind"] = model.code("activity_kind", take("kind"), f"{w}.kind")
        cols["is_repeatable"] = as_bool(take("repeatable"), f"{w}.repeatable")
        cols["is_duo"] = as_bool(take("duo"), f"{w}.duo")
        for s in as_list(take("trains")):
            model.relate(key, "trains", model.ref(s, f"{w}.trains", "stat"), w)
        for i, r in enumerate([x for x in (text_or_none(v) for v in as_list(take("rewards"))) if x], 1):
            child("activity_reward", activity=key, ordinal=i, reward=r)
    elif t == "setting":
        cols["menu_path"] = text_or_none(take("menu_path"))
        cols["default_value"] = text_or_none(take("default"))
        opts = take("options")
        cols["value_range"] = None
        if isinstance(opts, list):
            seen = set()
            for o in opts:
                o = text_or_none(o)
                if o and o not in seen:
                    seen.add(o)
                    child("setting_option", setting=key, ordinal=len(seen), value=o)
        elif opts is not None:
            cols["value_range"] = text_or_none(opts)
        seen_aud = set()
        for r in as_list(take("recommended")):
            if not isinstance(r, dict):
                continue
            aud = r.get("audience")
            if aud == "midgame":
                R.count("audience `midgame` dropped from setting recommendations")
                continue
            if aud not in model.lookups["audience"]:
                R.add("Unknown vocabulary", f"{w}.recommended: audience {aud!r} unknown; dropped")
                continue
            if aud in seen_aud:
                R.add("Values not understood", f"{w}.recommended: two recommendations for `{aud}`; kept the first")
                continue
            seen_aud.add(aud)
            child("setting_recommendation", setting=key, audience=aud, value=text_or_none(r.get("value")) or "",
                  why=text_or_none(r.get("why")), claim=r.get("claim"))
    elif t == "control":
        cols["context"] = model.code("control_context", take("context"), f"{w}.context")
        cols["action"] = text_or_none(take("action"))
        bindings = take("bindings")
        if bindings is None:
            bindings = [{"platform": take("platform"), "input": take("input")}] if attrs.get("input") is not None else []
        else:
            take("platform"), take("input")
        seen = set()
        for b in as_list(bindings):
            if not isinstance(b, dict) or not text_or_none(b.get("input")):
                continue
            p = b.get("platform")
            if p not in (None, "ps5", "xbox"):
                R.add("Unknown vocabulary", f"{w}.platform {p!r} unknown; binding dropped")
                continue
            if p in seen:
                R.add("Values not understood", f"{w}: two bindings for platform {p!r}; kept the first")
                continue
            seen.add(p)
            child("control_binding", control=key, platform=p, input=text_or_none(b.get("input")),
                  note=text_or_none(b.get("note")))
    elif t == "collectible-set":
        cols["total_count"] = as_int(take("count"), f"{w}.count", 1)
        cols["reward"] = text_or_none(take("reward"))
    elif t == "collectible":
        cols["set_id"] = model.ref(take("set"), f"{w}.set", "collectible-set") if attrs.get("set") else None
        cols["set_ordinal"] = as_int(take("order"), f"{w}.order", 1)
        cols["where_text"] = text_or_none(take("where"))
        cols["location_id"] = model.ref(take("location"), f"{w}.location", "location") if attrs.get("location") else None
    elif t == "trophy":
        cols["grade"] = model.code("trophy_grade", take("grade"), f"{w}.grade")
        cols["gamerscore"] = as_int(take("gamerscore"), f"{w}.gamerscore", 0)
        cols["is_hidden"] = as_bool(take("hidden"), f"{w}.hidden")
        cols["requirement"] = text_or_none(take("requirement"))
    elif t == "item":
        cols["category"] = model.code("item_category", take("category"), f"{w}.category")
        cols["effect"] = text_or_none(take("effect"))
        price = take("price")
        if isinstance(price, str) and re.fullmatch(r"\$?\s*[\d,]+", price.strip()):
            R.count("item prices written as text ('$3') parsed to whole dollars")
            price = int(price.strip().lstrip("$").replace(",", ""))
        cols["price_dollars"] = as_int(price, f"{w}.price", 0)
    elif t == "cheat":
        cols["effect"] = text_or_none(take("effect"))
        cols["unlock_requirement"] = text_or_none(take("unlock_requirement"))
        cols["is_trophy_blocking"] = as_bool(take("blocks_trophies"), f"{w}.blocks_trophies")
        inp = take("input")
        if isinstance(inp, dict):
            items = [(p, v) for p, v in inp.items()]
        elif isinstance(inp, list):
            items = [(i.get("platform"), i.get("input")) for i in inp if isinstance(i, dict)]
        else:
            items = [(None, inp)]
        seen = set()
        for p, v in items:
            if text_or_none(v) and p in (None, "ps5", "xbox") and p not in seen:
                seen.add(p)
                child("cheat_input", cheat=key, platform=p, input=text_or_none(v))
    elif t == "patch":
        date = take("date")
        cols["released_on"] = date if is_date(date) else None
        plats = [p.strip() for p in (take("platform") or "").replace("/", ",").split(",") if p.strip()]
        plats = [p for p in plats if p in ("ps5", "xbox")]
        plat = plats[0] if len(plats) == 1 else None
        version = text_or_none(take("version"))
        labels = []
        if version:
            labels.append((version, plat))
        # v2: every number the update shows as, per platform (null: the same everywhere)
        for i, v in enumerate(as_list(take("versions"))):
            label = text_or_none(v.get("label")) if isinstance(v, dict) else None
            vp = v.get("platform") if isinstance(v, dict) else None
            if not label or vp not in (None, "ps5", "xbox"):
                R.add("Values not understood", f"{w}.versions[{i}]: needs a label and platform ps5, xbox or null")
                continue
            if (label, vp) not in labels:
                labels.append((label, vp))
        for i, h in enumerate([x for x in (text_or_none(v) for v in as_list(take("highlights"))) if x], 1):
            child("patch_highlight", patch=key, ordinal=i, text=h)
        given = {lb for lb, _ in labels}
        model.patch_versions[key] = {"labels": labels, "released_on": cols["released_on"],
                                     "aliases": [a for a in e["aliases"] if re.fullmatch(r"\d+(\.\d+)+", a) and a not in given]}
    elif t == "faction":
        terr = take("territory")
        if isinstance(terr, str) and ENTITY_KEY_RE.match(terr.strip()):
            model.relate(key, "operates-in", model.ref(terr, f"{w}.territory", ("region", "location")), w)
        elif terr is not None:
            model.facts[(key, "territory")] = {"value_text": text_or_none(terr)}
            R.count("faction territories kept as text (entity_fact territory)")
    elif t == "media":
        cols["kind"] = model.code("media_kind", take("kind"), f"{w}.kind")
    elif t == "resource":
        cols["kind"] = model.code("resource_kind", take("kind"), f"{w}.kind")
        url = text_or_none(take("url"))
        cols["url"] = url if url and re.match(r"^https?://\S+$", url) else None
    # term: nothing
    # Declared long-tail facts (vocab.json fact_attribute): a plain value, or
    # {"value": ..., "claim": "<note key>"} when a note carries the figure.
    for a in sorted(set(attrs) - used):
        fa = next((x for x in (model.vocab.get("fact_attribute") or [])
                   if x.get("code") == a and x.get("entity_type") in (None, t)), None)
        if fa is None or a in FACTS_SET_ELSEWHERE:
            continue
        raw = take(a)
        if raw in (None, "", [], {}):
            continue
        val, ck = (raw.get("value"), raw.get("claim")) if isinstance(raw, dict) else (raw, None)
        if isinstance(raw, dict) and set(raw) - {"value", "claim"}:
            R.add("Values not understood", f"{w}.{a}: a fact is a value, or an object with value and claim")
            continue
        vt = fa.get("value_type")
        if vt == "number" and isinstance(val, (int, float)) and not isinstance(val, bool):
            fact = {"value_number": val}
        elif vt == "boolean" and isinstance(val, bool):
            fact = {"value_number": 1 if val else 0}
        elif vt == "text" and isinstance(val, str) and val.strip():
            fact = {"value_text": val.strip()}
        else:
            R.add("Values not understood", f"{w}.{a}: {json.dumps(val, ensure_ascii=False)[:60]} is not a {vt}")
            continue
        if ck is not None:
            fact["claim"] = ck
        model.facts[(key, a)] = fact
    for a in sorted(set(attrs) - used):
        if attrs[a] not in (None, [], {}, ""):
            R.add("Unknown attrs (not loaded)", f"{t}.{a} on {w}: {json.dumps(attrs[a], ensure_ascii=False)[:100]}")
    table = model.entity_types[t]
    if table:
        model.subtype[key] = (table, cols)


def make_stubs(model):
    for key in sorted(model.refs):
        if key in model.entities:
            continue
        etype, slug = key.split(":", 1)
        stub = {"key": key, "type": etype, "domain": None, "name": slug.replace("-", " ").capitalize(),
                "summary": None, "spoiler": 0, "chapter": None, "aliases": [], "sources": [], "attrs": {}, "stub": True}
        model.entities[key] = stub
        table = model.entity_types[etype]
        if etype == "chapter":
            m = re.search(r"(\d+)$", slug)
            if not m:
                R.add("Bad entity references", f"`{key}` is referenced but undefined, and a chapter stub needs a number; refs dropped")
                del model.entities[key]
                continue
            model.subtype[key] = (table, {"number": int(m.group(1))})
        elif table:
            model.subtype[key] = (table, {})


# ---------------------------------------------------------------------------
# Claims
# ---------------------------------------------------------------------------
def version_key(model, label, platform, where):
    if label is None:
        return None
    label = str(label).strip()
    for k in ((label, platform), (label, None)):
        if k in model.version_by_label:
            return model.version_by_label[k]
    # a platform-specific number cited without a platform: only one platform shows it
    same = [v for (lb, p), v in model.version_by_label.items() if lb == label]
    if platform is None and len(same) == 1:
        return same[0]
    vkey = slugify(label).replace("-", ".") if platform is None else f"{platform}:{label}"
    vkey = re.sub(r"[^a-z0-9.:-]", "", vkey) or "unknown"
    model.versions[vkey] = {"key": vkey, "label": label, "platform": platform, "released_on": None, "patch": None}
    model.version_by_label[(label, platform)] = vkey
    R.add("Versions not tied to a patch", f"{where}: version `{label}` matches no patch entity version or alias")
    return vkey


def build_versions(model):
    for pkey in sorted(model.patch_versions):
        if pkey not in model.entities:
            continue
        pv = model.patch_versions[pkey]
        def bare(lb):
            return ".".join(p.lstrip("0") or "0" for p in str(lb).split("."))
        # "1.003.000" beside the console's "01.003.000": one version, two spellings. The
        # spelling with the leading zero is the one the console shows, so it is the one kept.
        own, labels = {}, []
        for lb, plat in sorted(pv["labels"], key=lambda x: (x[1] or "", -len(str(x[0])), str(x[0]))):
            k = (bare(lb), plat)
            if k in own:
                model.version_alias[(lb, plat)] = own[k]
            else:
                own[k] = (lb, plat)
                labels.append((lb, plat))
        by_bare = {}
        for (bl, plat), full in own.items():
            by_bare.setdefault(bl, full)
        for a in pv["aliases"]:
            if bare(a) in by_bare:
                model.version_alias[(a, None)] = by_bare[bare(a)]
            else:
                labels.append((a, None))
        for label, plat in labels:
            if (label, plat) in model.version_by_label:
                continue
            vkey = (f"{plat}:" if plat else "") + label
            model.versions[vkey] = {"key": vkey, "label": label, "platform": plat,
                                    "released_on": pv["released_on"], "patch": pkey}
            model.version_by_label[(label, plat)] = vkey
    for alias, target in model.version_alias.items():
        if target in model.version_by_label and alias not in model.version_by_label:
            model.version_by_label[alias] = model.version_by_label[target]


def load_claims(model, files):
    for domain in sorted(files):
        for i, c in enumerate(files[domain]):
            key = c.get("id")
            where = f"claims/{domain}.json[{i}] {key}"
            m = CLAIM_KEY_RE.match(key) if isinstance(key, str) else None
            if not m:
                R.add("Rejected rows", f"{where}: id must be `<domain>.<kebab-slug>` in lower case")
                continue
            if m.group(1) != domain:
                R.add("Rejected rows", f"{where}: id prefix is not the file's domain `{domain}`")
                continue
            if key in model.claims:
                R.add("Rejected rows", f"{where}: duplicate claim id")
                continue
            text = c.get("text")
            if not isinstance(text, str) or not text.strip() or len(text.strip()) > 240:
                R.add("Rejected rows", f"{where}: text missing or over 240 characters")
                continue
            bad = [f for f, ok in (("kind", c.get("kind") in model.lookups["claim_kind"]),
                                   ("status", c.get("status") in model.lookups["claim_status"]),
                                   ("spoiler", c.get("spoiler") in (0, 1, 2, 3)),
                                   ("impact", c.get("impact") in (1, 2, 3))) if not ok]
            if bad:
                R.add("Rejected rows", f"{where}: invalid {', '.join(f'{f}={c.get(f)!r}' for f in bad)}")
                continue
            chapters = set(model.chapter_numbers.values())
            ch = {}
            for f in ("chapter_from", "chapter_to"):
                v = c.get(f)
                if v is not None and v not in chapters:
                    R.add("Values not understood", f"{where}: {f} {v!r} is not a known chapter; stored as unknown")
                    v = None
                ch[f] = v
            if ch["chapter_from"] and ch["chapter_to"] and ch["chapter_from"] > ch["chapter_to"]:
                R.add("Rejected rows", f"{where}: chapter_from is after chapter_to")
                continue
            platform = c.get("platform")
            if platform not in (None, "ps5", "xbox"):
                R.add("Values not understood", f"{where}: platform {platform!r}; stored as both")
                platform = None
            run = run_for(model, domain, c.get("last_checked"), where)
            if run is None:
                continue
            # The run a note was first recorded in, for its origin and its generated
            # first-record row: the one covering its first_seen (an explicit `initial` in a
            # ledger still wins, in load_run_files). Not last_checked: a re-check moves that
            # date, and with it the row, to whatever run of the day sorts first. Links and
            # patch effects keep `run`.
            fs0 = c.get("first_seen") if is_date(c.get("first_seen")) else None
            origin = run_for(model, domain, fs0, where, first_after=True) if fs0 else run
            dispute = c.get("dispute")
            if dispute is not None and not (isinstance(dispute, str) and DISPUTE_KEY_RE.match(dispute)):
                R.add("Values not understood", f"{where}: dispute key {dispute!r} malformed; dropped")
                dispute = None
            if c.get("status") == "disputed" and not dispute:
                R.add("Rejected rows", f"{where}: disputed without a dispute key")
                continue
            if dispute:
                model.disputes.setdefault(dispute, {"key": dispute})
            first_seen = c.get("first_seen")
            if first_seen is not None and not is_date(first_seen):
                R.add("Values not understood", f"{where}: first_seen {first_seen!r} is not a date")
                first_seen = None
            vlabel, vplat = c.get("version"), platform
            if isinstance(vlabel, dict):
                vlabel, vplat = vlabel.get("label"), vlabel.get("platform") or platform
            elif isinstance(vlabel, str) and " " in vlabel.strip() and vlabel.split()[0] in ("ps5", "xbox"):
                vplat, vlabel = vlabel.split(None, 1)
            version = version_key(model, vlabel, vplat, where)
            action = text_or_none(c.get("action"))
            action_spoiler = c.get("action_spoiler")
            if action_spoiler is not None and (action is None or action_spoiler not in (0, 1, 2, 3)
                                               or action_spoiler > c["spoiler"]):
                R.add("Values not understood", f"{where}: action_spoiler {action_spoiler!r} needs an action and must not exceed spoiler; dropped")
                action_spoiler = None
            # "window" (schema 11): when the note applies to the closing mission it acts at.
            window = c.get("window")
            if window is not None and window not in ("before", "during", "after", "about"):
                R.add("Fatal", f"{where}: window {window!r} is not \"before\", \"during\", \"after\" or \"about\"")
                window = None
            su_ch = su_m = None
            su = c.get("spoils_until")
            if isinstance(su, int) and su in chapters:
                su_ch = su
            elif isinstance(su, str) and su.startswith("chapter:"):
                ref = model.ref(su, f"{where}.spoils_until", "chapter")
                su_ch = model.chapter_numbers.get(ref)
            elif isinstance(su, str) and su.startswith("mission:"):
                su_m = model.ref(su, f"{where}.spoils_until", "mission")
            elif su is not None:
                R.add("Values not understood", f"{where}: spoils_until {su!r} is not a chapter or mission")
            model.claims[key] = {
                "key": key, "domain": domain, "text": text.strip(), "detail": text_or_none(c.get("detail")),
                "kind": c["kind"], "status": c["status"], "spoiler": c["spoiler"],
                "chapter_from": ch["chapter_from"], "chapter_to": ch["chapter_to"], "platform": platform,
                "impact": c["impact"], "first_seen_on": first_seen, "version": version, "dispute": dispute,
                "run": origin, "action": action, "action_spoiler": action_spoiler, "window": window,
                "spoils_until_chapter": su_ch, "spoils_until_mission": su_m,
            }
            seen = set()
            for link in as_list(c.get("sources")):
                if not isinstance(link, dict):
                    continue
                u = norm_url(link.get("url"))
                if u not in model.sources:
                    R.add("Bad source references", f"{where}: cites <{u}>, which no sources file defines; link dropped")
                    continue
                if u in seen:
                    R.add("Values not understood", f"{where}: cites <{u}> twice; kept the first")
                    continue
                stance, access = link.get("stance"), link.get("access")
                if stance not in model.lookups["stance"] or access not in model.lookups["access_mode"]:
                    R.add("Bad source references", f"{where}: link <{u}> stance {stance!r} / access {access!r} invalid; dropped")
                    continue
                basis = link.get("basis")
                if basis is not None and basis not in model.lookups["evidence_basis"]:
                    R.add("Unknown vocabulary", f"{where}: link <{u}> basis {basis!r} unknown; stored as not recorded")
                    basis = None
                seen.add(u)
                model.claim_sources.append({"claim": key, "url": u, "stance": stance, "access": access,
                                            "basis": basis, "note": text_or_none(link.get("note")), "run": run})
            ordinal = 0
            seen_e = set()
            for ref in as_list(c.get("entities")):
                ek = model.ref(ref, where)
                if ek and ek not in seen_e:
                    seen_e.add(ek)
                    ordinal += 1
                    model.claim_entities.append({"claim": key, "entity": ek, "ordinal": ordinal})
            for t in as_list(c.get("tags")):
                if isinstance(t, str) and SLUG_RE.match(t):
                    model.tags.add(t)
                    model.claim_tags.append({"claim": key, "tag": t})
                else:
                    R.add("Values not understood", f"{where}: tag {t!r} is not kebab case; dropped")
            n_ask = 0
            for a in as_list(c.get("asks")):
                a = re.sub(r"\s+", " ", a).strip() if isinstance(a, str) else None
                if a and 4 <= len(a) <= 120:
                    n_ask += 1
                    model.claim_asks.append({"claim": key, "ordinal": n_ask, "text": a})
                else:
                    R.add("Values not understood", f"{where}: an ask is 4 to 120 characters of text; dropped")
            seen_a = set()
            for a in as_list(c.get("audience")):
                if a == "midgame":
                    R.count("audience `midgame` dropped from claims")
                    continue
                if a not in model.lookups["audience"]:
                    R.add("Unknown vocabulary", f"{where}: audience {a!r}; dropped")
                    continue
                if a not in seen_a:
                    seen_a.add(a)
                    model.claim_audiences.append({"claim": key, "audience": a})
            # Dated inside its run: first_seen where the run covers it, else the run's first day.
            r0 = model.runs[origin]
            if first_seen:
                checked = min(max(first_seen, r0["started_on"]), r0["ended_on"])
            else:
                checked = c.get("last_checked") if is_date(c.get("last_checked")) else r0["ended_on"]
            model.checks[(key, origin)] = {"checked_on": checked, "outcome": "initial", "status": c["status"],
                                           "version": version, "note": None}
            for pb in as_list(c.get("patched_by")):
                if isinstance(pb, str):
                    pb = {"patch": pb, "effect": "invalidates"}
                if not isinstance(pb, dict):
                    continue
                pk = model.ref(pb.get("patch"), f"{where}.patched_by", "patch")
                eff = pb.get("effect", "invalidates")
                if pk and eff in model.lookups["patch_effect_kind"]:
                    model.patch_effects[(key, pk)] = {"effect": eff, "run": run, "note": text_or_none(pb.get("note"))}
            # "related": [{"type": "works-around", "claim": "<key>", "note": ...}]: this note, to that one.
            for i, rel in enumerate(as_list(c.get("related")), 1):
                if not isinstance(rel, dict) or set(rel) - {"type", "claim", "note"}:
                    R.add("Values not understood", f"{where}.related[{i}]: needs type and claim (and an optional note); dropped")
                    continue
                if rel.get("type") not in model.lookups["claim_relation_type"]:
                    R.add("Unknown vocabulary", f"{where}.related[{i}]: type {rel.get('type')!r}; dropped")
                    continue
                model.claim_relations.append({"from": key, "type": rel["type"], "to": rel.get("claim"),
                                              "note": text_or_none(rel.get("note")), "where": f"{where}.related[{i}]"})
    load_disputes(model)


DISPUTE_FIELDS = ("key", "question", "settle_by", "opened_on", "resolved_on", "resolution", "resolved_run")


def load_disputes(model):
    """data/disputes.json (v2): an array of disputes, or {"disputes": [...]}, or an
    object keyed by dispute key. Claims name their dispute; this file says what it is."""
    path = DATA / "disputes.json"
    if not path.exists():
        return
    doc = read_json(path, "data/disputes.json")
    if isinstance(doc, dict) and isinstance(doc.get("disputes"), list):
        doc = doc["disputes"]
    elif isinstance(doc, dict):
        doc = [dict(v, key=v.get("key", k)) for k, v in doc.items() if isinstance(v, dict)]
    for i, d in enumerate(as_list(doc)):
        where = f"disputes.json[{i}]"
        if not isinstance(d, dict) or not isinstance(d.get("key"), str) or not DISPUTE_KEY_RE.match(d["key"]):
            R.add("Rejected rows", f"{where}: needs a key `dispute.<kebab-slug>`")
            continue
        key = d["key"]
        where += f" {key}"
        extra = sorted(set(d) - set(DISPUTE_FIELDS))
        if extra:
            R.add("Values not understood", f"{where}: unknown fields {extra}; ignored")
        row = {k: text_or_none(d.get(k)) for k in ("question", "settle_by", "resolution")}
        for f in ("opened_on", "resolved_on"):
            v = d.get(f)
            if v is not None and not is_date(v):
                R.add("Values not understood", f"{where}: {f} {v!r} is not a date; stored as unknown")
                v = None
            row[f] = v
        rr = d.get("resolved_run")
        if rr is not None and rr not in model.runs:
            R.add("Values not understood", f"{where}: resolved_run {rr!r} is not a run; dropped")
            rr = None
        row["resolved_run"] = rr
        if (row["resolved_on"] is None) != (row["resolution"] is None):
            R.add("Rejected rows", f"{where}: resolved_on and resolution go together (both or neither)")
            continue
        if key not in model.disputes:
            R.add("Values not understood", f"{where}: no claim names this dispute")
        model.disputes.setdefault(key, {"key": key}).update(row)


# ---------------------------------------------------------------------------
# Pictures (D-078): data/images.json, files under assets/img/
# ---------------------------------------------------------------------------
IMAGE_KEY_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def webp_size(data):
    """(width, height) from a WebP file's header, or None if it is not one."""
    if len(data) < 30 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return None
    kind = data[12:16]
    if kind == b"VP8 " and data[23:26] == b"\x9d\x01\x2a":
        return (int.from_bytes(data[26:28], "little") & 0x3FFF, int.from_bytes(data[28:30], "little") & 0x3FFF)
    if kind == b"VP8L" and data[20] == 0x2F:
        b = data[21:25]
        return (1 + (b[0] | (b[1] & 0x3F) << 8), 1 + (b[1] >> 6 | b[2] << 2 | (b[3] & 0x0F) << 10))
    if kind == b"VP8X":
        return (1 + int.from_bytes(data[24:27], "little"), 1 + int.from_bytes(data[27:30], "little"))
    return None


_HELD_NAMES = {}
_REVIEWED_PAIRS = None


def reviewed_name_pairs():
    """(open entry, held entry) pairs in tools/name-in-name-reviewed.json: an
    open name that contains a held one, read one by one as a look-alike."""
    global _REVIEWED_PAIRS
    if _REVIEWED_PAIRS is None:
        _REVIEWED_PAIRS = set()
        path = Path(ROOT) / "tools" / "name-in-name-reviewed.json"
        if path.exists():
            try:
                doc = json.loads(path.read_text(encoding="utf-8"))
            except ValueError as err:
                R.add("Values not understood", f"tools/name-in-name-reviewed.json does not parse ({err}); no reviewed pairs")
                doc = {}
            for p in doc.get("pairs") or []:
                if isinstance(p, dict) and isinstance(p.get("open"), str) and isinstance(p.get("held"), str) and p.get("why"):
                    _REVIEWED_PAIRS.add((p["open"], p["held"]))
    return _REVIEWED_PAIRS


def held_names(model, grade):
    """(key, lower-case name or alias) of every entry graded above `grade`."""
    if grade not in _HELD_NAMES:
        out = []
        for k, e in model.entities.items():
            if (e.get("spoiler", 0) or 0) > grade and not e.get("stub"):
                for n in [e.get("name")] + list(e.get("aliases") or []):
                    if isinstance(n, str) and len(n.strip()) >= 3:
                        out.append((k, n.strip().lower()))
        _HELD_NAMES[grade] = out
    return _HELD_NAMES[grade]


def load_images(model):
    """data/images.json: one row per published picture. Every check here is
    fatal: a picture is shown to readers, so a wrong one must not ship."""
    model.images = []
    path = DATA / "images.json"
    rows = read_json(path, "data/images.json") if path.exists() else []
    if rows is None:
        rows = []
    if not isinstance(rows, list):
        R.add("Fatal", "data/images.json: top level is not an array")
        rows = []
    seen_keys, seen_files, per_entity = set(), set(), Counter()
    for i, r in enumerate(rows):
        where = f"images.json[{i}]"
        if not isinstance(r, dict):
            R.add("Fatal", f"{where}: not an object")
            continue
        key, file = r.get("key"), r.get("file")
        where = f"images.json `{key}`"
        bad = [f for f in ("key", "entity", "file", "alt", "shows", "rationale", "publisher", "source_page", "retrieved_on")
               if not isinstance(r.get(f), str) or not r[f].strip()]
        if bad:
            R.add("Fatal", f"{where}: missing {', '.join(bad)}")
            continue
        if not IMAGE_KEY_RE.match(key) or key in seen_keys:
            R.add("Fatal", f"{where}: key is not kebab case, or is used twice")
            continue
        if file != key + ".webp" or file in seen_files:
            R.add("Fatal", f"{where}: the file must be named `{key}.webp`, once")
            continue
        seen_keys.add(key)
        seen_files.add(file)
        ent_key = r["entity"]
        if ent_key in model.entity_redirects:
            R.add("References to retired keys", f"{where}: `{ent_key}` is retired; followed the redirect to `{model.entity_redirects[ent_key]['new']}`")
            ent_key = model.entity_redirects[ent_key]["new"]
        e = model.entities.get(ent_key)
        if not e or e.get("stub"):
            R.add("Fatal", f"{where}: entity `{ent_key}` is not defined in data/entities/")
            continue
        slug = ent_key.split(":", 1)[1]
        if not re.fullmatch(re.escape(slug) + r"-[1-9][0-9]*", key):
            R.add("Fatal", f"{where}: the key must be exactly the entry's slug and a number, `{slug}-<n>`")
            continue
        fp = IMG / file
        if not fp.is_file():
            R.add("Fatal", f"{where}: assets/img/{file} does not exist")
            continue
        data = fp.read_bytes()
        size = webp_size(data)
        if size is None:
            R.add("Fatal", f"{where}: assets/img/{file} is not a WebP file")
            continue
        if len(data) > IMG_MAX_BYTES or max(size) > IMG_MAX_SIDE:
            R.add("Fatal", f"{where}: {len(data)} bytes, {size[0]}x{size[1]}; the caps are {IMG_MAX_BYTES} bytes and {IMG_MAX_SIDE} px")
            continue
        if r.get("sha1") != hashlib.sha1(data).hexdigest() or r.get("bytes") != len(data) or [r.get("width"), r.get("height")] != list(size):
            R.add("Fatal", f"{where}: bytes, sha1, width or height differ from assets/img/{file}")
            continue
        if not str(r["source_page"]).startswith("https://"):
            R.add("Fatal", f"{where}: source_page must be an https address")
            continue
        # The credit links this page: never a site that refuses automated
        # reads (D-050; the list has one home, tools/status_clauses.py).
        from status_clauses import refusing_host, PICTURE_RULINGS
        host = refusing_host(str(r["source_page"]))
        ruling = PICTURE_RULINGS.get(host) if host else None
        if host and not ruling:
            R.add("Fatal", f"{where}: source_page is on {host}, a site that refuses automated reads (D-050)")
            continue
        # The one way in (D-090): the owner ruled on the site by name, and
        # the row says so. A ruling on any other row is a mistake.
        if r.get("owner_ruling") != ruling:
            R.add("Fatal", f"{where}: owner_ruling must be `{ruling}` for a picture from {host}" if host
                  else f"{where}: owner_ruling is only for a picture from a site the owner ruled on by name (D-090)")
            continue
        # No intermediary in the credit: one would need its own review.
        if r.get("via") not in (None, ""):
            R.add("Fatal", f"{where}: `via` is not taken; an intermediary site needs its own review")
            continue
        if not is_date(r["retrieved_on"]):
            R.add("Fatal", f"{where}: retrieved_on is not a date")
            continue
        spoiler = r.get("spoiler", 0)
        chapter = r.get("chapter")
        if spoiler not in (0, 1, 2, 3) or not (chapter is None or chapter in model.chapter_numbers.values() or chapter in (1, 2, 3, 4, 5)):
            R.add("Fatal", f"{where}: spoiler must be 0 to 3 and chapter a chapter number or null")
            continue
        # Who and what the picture shows, as entry keys: it is graded at least
        # as high as each, and when graded, placed no earlier than each.
        pictured = r.get("pictured")
        if not isinstance(pictured, list) or ent_key not in [model.entity_redirects.get(k, {}).get("new", k) for k in pictured if isinstance(k, str)]:
            R.add("Fatal", f"{where}: pictured must be a list of entry keys that includes `{ent_key}`")
            continue
        low = []
        for pk in pictured:
            pk = model.entity_redirects.get(pk, {}).get("new", pk) if isinstance(pk, str) else pk
            pe = model.entities.get(pk) if isinstance(pk, str) else None
            if not pe or pe.get("stub"):
                low.append(f"`{pk}` is not an entry")
                continue
            pg, pc = pe.get("spoiler", 0) or 0, pe.get("chapter")
            if spoiler < pg or (pg > 0 and pc and (chapter is None or chapter < pc)):
                low.append(f"it shows `{pk}` (grade {pg}, chapter {pc})")
        if low:
            R.add("Fatal", f"{where}: graded {spoiler}, chapter {chapter}, below what it shows: " + "; ".join(low))
            continue
        # The alt text and credit are printed, and what it shows and why are in
        # this tracked file: none may name an entry graded above the picture
        # (D-079; the page would hold the picture, and the file would name it).
        said = " " + " ".join([r["alt"], r["publisher"], r["shows"], r["rationale"]]).lower() + " "
        # The entry's own name prints in its title wherever it is open. A held
        # name that is exactly that name is printed there too, as the redactor
        # reads it (js/profile.js); one it merely contains passes only as a
        # reviewed look-alike (tools/name-in-name-reviewed.json). Either way
        # the entry's own names are taken out first, so a held name said
        # anywhere else still refuses the picture.
        bound = lambda n: r"(?<![a-z0-9])" + re.escape(n) + r"(?![a-z0-9])"
        own = sorted({n.strip().lower() for n in [e.get("name")] + list(e.get("aliases") or []) if isinstance(n, str) and n.strip()}, key=len, reverse=True)
        bare = said
        for n in own:  # whole phrases, with a possessive or plural ending (as js/profile.js guards)
            bare = re.sub(r"(?<![a-z0-9])" + re.escape(n) + r"(?:['\u2019]s|e?s)?(?![a-z0-9])", " ", bare)
        pairs = reviewed_name_pairs()
        named = sorted({k for k, n in held_names(model, spoiler)
                        if n not in own and re.search(bound(n), bare if (ent_key, k) in pairs else said)})
        if named:
            R.add("Fatal", f"{where}: its alt, credit, shows or rationale names entries graded above the picture: {', '.join(named[:5])}")
            continue
        per_entity[ent_key] += 1
        if per_entity[ent_key] > 2:
            R.add("Fatal", f"{where}: `{ent_key}` already has two pictures")
            continue
        credit = r["publisher"].strip()
        model.images.append({"key": key, "entity": ent_key, "ordinal": per_entity[ent_key], "file": file,
                             "width": size[0], "height": size[1], "bytes": len(data), "alt": r["alt"].strip(),
                             "credit": credit, "source_page": r["source_page"], "spoiler": spoiler, "chapter": chapter})
    # A file with no row would be served with no credit, grade or reason.
    if IMG.is_dir():
        for fp in sorted(IMG.iterdir()):
            if fp.name not in seen_files:
                R.add("Fatal", f"assets/img/{fp.name} has no row in data/images.json")


# ---------------------------------------------------------------------------
# v2 side files: redirects, relations, guides, checklists
# ---------------------------------------------------------------------------
def load_redirects(model):
    """data/redirects.json: {"entities": [{old, new, retired_on, reason}], "claims": [...], "disputes": [...]}.
    Loaded before anything resolves a reference, so retired keys keep working."""
    path = DATA / "redirects.json"
    if not path.exists():
        return
    doc = read_json(path, "data/redirects.json") or {}
    for kind, target, pattern in (("entities", model.entity_redirects, ENTITY_KEY_RE),
                                  ("claims", model.claim_redirects, CLAIM_KEY_RE),
                                  ("disputes", model.dispute_redirects, DISPUTE_KEY_RE)):
        for i, r in enumerate(as_list(doc.get(kind))):
            where = f"redirects.json {kind}[{i}]"
            if not isinstance(r, dict) or not all(isinstance(r.get(f), str) for f in ("old", "new")):
                R.add("Rejected rows", f"{where}: needs old and new keys")
                continue
            if not pattern.match(r["new"]) or not is_date(r.get("retired_on")):
                R.add("Rejected rows", f"{where}: `{r['new']}` is not a valid key or retired_on is not a date")
                continue
            if r["old"] in target:
                R.add("Rejected rows", f"{where}: `{r['old']}` is redirected twice")
                continue
            target[r["old"]] = {"new": r["new"], "retired_on": r["retired_on"], "reason": text_or_none(r.get("reason"))}
    # follow chains (a -> b -> c) so every redirect points at a live key
    for target in (model.entity_redirects, model.claim_redirects, model.dispute_redirects):
        for old in sorted(target):
            seen, new = {old}, target[old]["new"]
            while new in target and new not in seen:
                seen.add(new)
                new = target[new]["new"]
            target[old]["new"] = new


def check_redirect_targets(model):
    for old, r in sorted(model.entity_redirects.items()):
        if r["new"] not in model.entities or model.entities[r["new"]].get("stub"):
            R.add("Fatal", f"redirect `{old}` points at `{r['new']}`, which no entities file defines")
    for old, r in sorted(model.claim_redirects.items()):
        if r["new"] not in model.claims:
            R.add("Fatal", f"redirect `{old}` points at claim `{r['new']}`, which does not exist")
    for old, r in sorted(model.dispute_redirects.items()):
        if r["new"] not in model.disputes:
            R.add("Fatal", f"redirect `{old}` points at dispute `{r['new']}`, which does not exist")


def load_relations(model):
    """data/relations.json: [{from, relation, to, claim?, note?}]: edges no attr expresses."""
    path = DATA / "relations.json"
    if not path.exists():
        return
    for i, r in enumerate(as_list(read_json(path, "data/relations.json"))):
        where = f"relations.json[{i}]"
        if not isinstance(r, dict):
            R.add("Rejected rows", f"{where}: not an object")
            continue
        extra = sorted(set(r) - {"from", "relation", "to", "claim", "note"})
        if extra:
            R.add("Values not understood", f"{where}: unknown fields {extra}; ignored")
        rel = r.get("relation")
        if rel not in model.lookups["relation_type"]:
            R.add("Rejected rows", f"{where}: relation {rel!r} is not a relation type")
            continue
        frm = model.ref(r.get("from"), f"{where}.from")
        to = model.ref(r.get("to"), f"{where}.to")
        claim = model.claim_ref(r.get("claim"), f"{where}.claim") if r.get("claim") is not None else None
        model.relate(frm, rel, to, where, claim=claim, note=text_or_none(r.get("note")))


INLINE_RE = re.compile(r"\[\[([a-z]+):([^\]|]*)(?:\|([^\]]*))?\]\]")
GUIDE_FIELDS = {"key", "title", "summary", "spoiler", "chapter_from", "chapter_to", "audiences", "state",
                "updated_on", "sections"}
CHECKLIST_FIELDS = {"key", "title", "summary", "spoiler", "chapter_from", "chapter_to", "state", "updated_on", "items",
                    "counted_by", "audiences"}
ITEM_FIELDS = {"key", "label", "entity", "claim", "cutoff", "missable", "chapter", "spoiler", "platform", "note", "group"}


def curated_header(model, doc, where, fields, kind):
    """Shared validation of a guide or checklist header; returns a row dict or None."""
    extra = sorted(set(doc) - fields)
    if extra:
        R.add("Values not understood", f"{where}: unknown fields {extra}; ignored")
    key = doc.get("key")
    if not (isinstance(key, str) and SLUG_RE.match(key)):
        R.add("Fatal", f"{where}: key {key!r} must be kebab case")
        return None
    if not text_or_none(doc.get("title")):
        R.add("Fatal", f"{where}: title missing")
        return None
    if doc.get("spoiler") not in (0, 1, 2, 3):
        R.add("Fatal", f"{where}: spoiler must be 0 to 3")
        return None
    state = doc.get("state", "draft")
    if state not in ("draft", "published"):
        R.add("Fatal", f"{where}: state {state!r} must be draft or published")
        return None
    if not is_date(doc.get("updated_on")):
        R.add("Fatal", f"{where}: updated_on must be a YYYY-MM-DD date")
        return None
    chapters = set(model.chapter_numbers.values())
    ch = {}
    for f in ("chapter_from", "chapter_to"):
        v = doc.get(f)
        if v is not None and v not in chapters:
            R.add("Values not understood", f"{where}: {f} {v!r} is not a known chapter; stored as unknown")
            v = None
        ch[f] = v
    if ch["chapter_from"] and ch["chapter_to"] and ch["chapter_from"] > ch["chapter_to"]:
        R.add("Fatal", f"{where}: chapter_from is after chapter_to")
        return None
    return {"key": key, "title": text_or_none(doc["title"]), "summary": text_or_none(doc.get("summary")),
            "spoiler": doc["spoiler"], "chapter_from": ch["chapter_from"], "chapter_to": ch["chapter_to"],
            "state": state, "updated_on": doc["updated_on"]}


def check_inline_links(model, text, where, guide):
    """[[claim:<key>]], [[entity:<key>]], [[guide:<key>]] (each with an optional |label) in prose
    must resolve.
    Unresolved is fatal in a published guide and reported in a draft."""
    sec = "Fatal" if guide["state"] == "published" else "Unresolved links in draft guides"
    for m in INLINE_RE.finditer(text):
        kind, key = m.group(1), m.group(2).strip()
        if not key:
            R.add(sec, f"{where}: [[{kind}:]] has no key")
            continue
        if kind == "claim":
            if key in model.claim_redirects:
                R.add("References to retired keys", f"{where}: [[claim:{key}]] is retired; link to `{model.claim_redirects[key]['new']}`")
                key = model.claim_redirects[key]["new"]
            if key not in model.claims:
                R.add(sec, f"{where}: [[claim:{key}]] does not resolve")
            elif model.claims[key]["spoiler"] > guide["spoiler"]:
                R.add("Guide links above the spoiler ceiling", f"{where}: [[claim:{key}]] is spoiler {model.claims[key]['spoiler']}, guide ceiling {guide['spoiler']}")
        elif kind == "entity":
            if key in model.entity_redirects:
                R.add("References to retired keys", f"{where}: [[entity:{key}]] is retired; link to `{model.entity_redirects[key]['new']}`")
                key = model.entity_redirects[key]["new"]
            e = model.entities.get(key)
            if e is None or e.get("stub"):
                R.add(sec, f"{where}: [[entity:{key}]] " + ("is only a stub" if e else "does not resolve"))
            elif e["spoiler"] > guide["spoiler"]:
                R.add("Guide links above the spoiler ceiling", f"{where}: [[entity:{key}]] is spoiler {e['spoiler']}, guide ceiling {guide['spoiler']}")
        elif kind == "guide":
            # checked in load_guides once every guide file has been read
            model.guide_links.append((where, key, sec, guide["key"], guide["spoiler"]))
        else:
            R.add(sec, f"{where}: [[{kind}:…]] is not a link kind (claim, entity or guide)")
    stray = INLINE_RE.sub("", text)
    if "[[" in stray or "]]" in stray:
        R.add(sec, f"{where}: unbalanced or malformed [[…]] link")


def load_checklists(model):
    for path in sorted((DATA / "checklists").glob("*.json")) if (DATA / "checklists").exists() else []:
        rel = f"checklists/{path.name}"
        doc = read_json(path, f"data/{rel}")
        if not isinstance(doc, dict):
            R.add("Fatal", f"{rel}: top level must be an object")
            continue
        row = curated_header(model, doc, rel, CHECKLIST_FIELDS, "checklist")
        if row is None:
            continue
        if row["key"] != path.stem:
            R.add("Values not understood", f"{rel}: key `{row['key']}` differs from the file name")
        if row["key"] in model.checklists:
            R.add("Fatal", f"{rel}: checklist `{row['key']}` defined twice")
            continue
        items, seen = [], set()
        for i, it in enumerate(as_list(doc.get("items"))):
            w = f"{rel} items[{i}]"
            if not isinstance(it, dict):
                R.add("Fatal", f"{w}: not an object")
                continue
            extra = sorted(set(it) - ITEM_FIELDS)
            if extra:
                R.add("Values not understood", f"{w}: unknown fields {extra}; ignored")
            ik = it.get("key")
            if not (isinstance(ik, str) and SLUG_RE.match(ik)):
                R.add("Fatal", f"{w}: item key {ik!r} must be kebab case (it is public identity: {row['key']}/<item>)")
                continue
            if ik in seen:
                R.add("Fatal", f"{w}: item key `{ik}` repeats in this checklist")
                continue
            seen.add(ik)
            w = f"{rel} {row['key']}/{ik}"
            ent = model.ref(it["entity"], f"{w}.entity") if it.get("entity") is not None else None
            claim = model.claim_ref(it["claim"], f"{w}.claim") if it.get("claim") is not None else None
            label = text_or_none(it.get("label"))
            if not (label or ent or claim):
                R.add("Fatal", f"{w}: needs at least one of label, entity or claim (that resolves)")
                continue
            cutoff = model.ref(it["cutoff"], f"{w}.cutoff", "mission") if it.get("cutoff") is not None else None
            chapter = it.get("chapter")
            if chapter is not None and chapter not in set(model.chapter_numbers.values()):
                R.add("Values not understood", f"{w}: chapter {chapter!r} unknown; stored as unknown")
                chapter = None
            sp = it.get("spoiler")
            if sp is not None and sp not in (0, 1, 2, 3):
                R.add("Values not understood", f"{w}: spoiler {sp!r} invalid; stored as unknown")
                sp = None
            plat = it.get("platform")
            if plat not in (None, "ps5", "xbox"):
                R.add("Values not understood", f"{w}: platform {plat!r}; stored as both")
                plat = None
            items.append({"key": ik, "label": label, "entity": ent, "claim": claim, "cutoff": cutoff,
                          "missable": as_bool(it.get("missable"), f"{w}.missable"), "chapter": chapter,
                          "spoiler": sp, "platform": plat, "note": text_or_none(it.get("note")),
                          "group": text_or_none(it.get("group"))})
        row["items"] = items
        row["audiences"] = []
        for a in as_list(doc.get("audiences")):
            if a in model.lookups["audience"] and a not in row["audiences"]:
                row["audiences"].append(a)
            elif a not in model.lookups["audience"]:
                R.add("Unknown vocabulary", f"{rel}: audience {a!r}; dropped")
        if not row["audiences"]:
            R.add("Fatal", f"{rel}: a checklist needs at least one audience (who it is for: {', '.join(sorted(model.lookups['audience']))})")
            continue
        cb = doc.get("counted_by")
        row["counted_by"] = cb if isinstance(cb, str) and cb.strip() else None
        if cb is not None and row["counted_by"] is None:
            R.add("Values not understood", f"{rel}: counted_by must be a '<checklist>/<item>' key; ignored")
        model.checklists[row["key"]] = row
    # counted_by names a row of another checklist; checked once all are read.
    for ck, cl in model.checklists.items():
        cb = cl.get("counted_by")
        if cb is None:
            continue
        other, _, ik = cb.partition("/")
        if other == ck or other not in model.checklists or ik not in {it["key"] for it in model.checklists[other]["items"]}:
            R.add("Values not understood", f"checklists/{ck}.json: counted_by `{cb}` is not a row of another checklist; ignored")
            cl["counted_by"] = None


def check_guide_links(model):
    """[[guide:<key>]]: the guide must exist. A link to a guide graded above the one that
    carries it is reported: the page veils it, so the sentence around it should still read."""
    for where, key, sec, from_key, from_spoiler in model.guide_links:
        g = model.guides.get(key)
        if g is None:
            R.add(sec, f"{where}: [[guide:{key}]] does not resolve")
        elif key == from_key:
            R.add(sec, f"{where}: [[guide:{key}]] links the guide to itself")
        elif g["spoiler"] > from_spoiler:
            R.add("Guide links above the spoiler ceiling",
                  f"{where}: [[guide:{key}]] is spoiler {g['spoiler']}, guide ceiling {from_spoiler}")


def load_guides(model):
    model.guide_links = []
    _load_guides(model)
    check_guide_links(model)


def _load_guides(model):
    for path in sorted((DATA / "guides").glob("*.json")) if (DATA / "guides").exists() else []:
        rel = f"guides/{path.name}"
        doc = read_json(path, f"data/{rel}")
        if not isinstance(doc, dict):
            R.add("Fatal", f"{rel}: top level must be an object")
            continue
        g = curated_header(model, doc, rel, GUIDE_FIELDS, "guide")
        if g is None:
            continue
        if g["key"] != path.stem:
            R.add("Values not understood", f"{rel}: key `{g['key']}` differs from the file name")
        if g["key"] in model.guides:
            R.add("Fatal", f"{rel}: guide `{g['key']}` defined twice")
            continue
        published = g["state"] == "published"
        miss = "Fatal" if published else "Unresolved links in draft guides"
        g["audiences"] = []
        for a in as_list(doc.get("audiences")):
            if a in model.lookups["audience"] and a not in g["audiences"]:
                g["audiences"].append(a)
            elif a not in model.lookups["audience"]:
                R.add("Unknown vocabulary", f"{rel}: audience {a!r}; dropped")
        sections, seen = [], set()
        for si, s in enumerate(as_list(doc.get("sections"))):
            w = f"{rel} sections[{si}]"
            if not isinstance(s, dict) or not (isinstance(s.get("key"), str) and SLUG_RE.match(s["key"])):
                R.add("Fatal", f"{w}: needs a kebab-case key")
                continue
            if s["key"] in seen:
                R.add("Fatal", f"{w}: section key `{s['key']}` repeats")
                continue
            seen.add(s["key"])
            w = f"{rel}#{s['key']}"
            heading = text_or_none(s.get("heading"))
            if not heading:
                R.add("Fatal", f"{w}: heading missing")
                continue
            blocks = []
            for bi, b in enumerate(as_list(s.get("blocks"))):
                bw = f"{w} block {bi + 1}"
                if not isinstance(b, dict):
                    R.add("Fatal", f"{bw}: not an object")
                    continue
                kinds = [k for k in ("claim", "entity", "checklist") if b.get(k) is not None]
                prose = text_or_none(b.get("prose"))
                extra = sorted(set(b) - {"prose", "claim", "entity", "checklist"})
                if extra:
                    R.add("Values not understood", f"{bw}: unknown fields {extra}; ignored")
                if len(kinds) > 1 or (not kinds and not prose):
                    R.add("Fatal", f"{bw}: a block is prose, or one claim, entity or checklist (with optional prose)")
                    continue
                if prose:
                    check_inline_links(model, prose, bw, g)
                blk = {"kind": kinds[0] if kinds else "prose", "prose": prose, "claim": None, "entity": None, "checklist": None}
                if blk["kind"] == "claim":
                    blk["claim"] = model.claim_ref(b["claim"], bw)
                    if blk["claim"] is None:
                        R.add(miss, f"{bw}: claim {b['claim']!r} does not resolve")
                        continue
                elif blk["kind"] == "entity":
                    blk["entity"] = model.ref(b["entity"], bw)
                    if blk["entity"] is None:
                        R.add(miss, f"{bw}: entity {b['entity']!r} is not a valid key")
                        continue
                elif blk["kind"] == "checklist":
                    if b["checklist"] not in model.checklists:
                        R.add(miss, f"{bw}: checklist {b['checklist']!r} does not exist")
                        continue
                    blk["checklist"] = b["checklist"]
                blocks.append(blk)
            sections.append({"key": s["key"], "heading": heading, "blocks": blocks})
        g["sections"] = sections
        model.guides[g["key"]] = g


# ---------------------------------------------------------------------------
# Editor review lists (warnings): shapes and dates, slugs, vanished keys
# ---------------------------------------------------------------------------
REDDIT_POST_RES = [
    re.compile(r"^https://(www\.|old\.|new\.)?reddit\.com/r/[A-Za-z0-9_]{2,21}/comments/[a-z0-9]{4,9}(/[^/?#\s]+(/[a-z0-9]{4,9})?)?$"),
    re.compile(r"^https://(www\.)?reddit\.com/comments/[a-z0-9]{4,9}(/[^/?#\s]+)?$"),
    re.compile(r"^https://redd\.it/[a-z0-9]{4,9}$"),
    re.compile(r"^https://(www\.)?reddit\.com/r/[A-Za-z0-9_]{2,21}/s/[A-Za-z0-9]{6,16}$"),
]


def check_sources(model):
    """Reddit URL shapes (D-009 relays are copied by hand, so typos happen) and
    community posts dated before the game existed. Listed, never changed."""
    for url in sorted(model.sources):
        s = model.sources[url]
        host = (urlsplit(url).hostname or "").lower()
        if host == "redd.it" or host.endswith("reddit.com"):
            if not any(r.match(url) for r in REDDIT_POST_RES):
                why = ("a subreddit, not a post" if re.match(r"^https://(www\.)?reddit\.com/r/[^/]+$", url)
                       else "has a query string or fragment" if ("?" in url or "#" in url)
                       else "not /r/<sub>/comments/<id>/<slug> or a short form")
                R.add("Reddit URLs to check", f"<{url}>: {why}")
        if s["community_key"] and s["published_on"] and s["published_on"] < GAME_RELEASE:
            R.add("Community posts dated before release", f"<{url}> ({s['community_key']}): published {s['published_on']}, "
                  f"before the game's release on {GAME_RELEASE}; check the date or the page")


def outcome_words(key):
    return sorted(set(re.split(r"[.:-]", key)) & OUTCOME_WORDS)


def check_slugs(model):
    """Keys are public and printed in URLs; a spoilery one gives the plot away
    in a link preview. Re-slug with a redirect; never renamed by the build."""
    for k in sorted(model.claims):
        c = model.claims[k]
        words = outcome_words(k.split(".", 1)[1])
        if c["spoiler"] >= 2 and words:
            R.add("Spoilery slugs to review", f"claim `{k}` (spoiler {c['spoiler']}): {', '.join(words)}")
    for k in sorted(model.entities):
        e = model.entities[k]
        words = outcome_words(k.split(":", 1)[1])
        if e["spoiler"] >= 3 and words:
            R.add("Spoilery slugs to review", f"entity `{k}` (spoiler {e['spoiler']}): {', '.join(words)}")


def copy_chain_problems(copy_of):
    """{url: original url or None} -> one line per copy whose original is itself a copy."""
    out = []
    for url in sorted(copy_of):
        orig = copy_of[url]
        if orig and copy_of.get(orig):
            out.append(f"source <{url}>: copy_of <{orig}>, which is itself a copy of <{copy_of[orig]}>; "
                       f"point copy_of at the root (chains are refused)")
    return out


def copy_chain_self_test():
    """The chain rule's own fixture: a chain must be caught, a copy of a root must not."""
    chain = {"https://a.test/1": "https://b.test/1", "https://b.test/1": "https://c.test/1", "https://c.test/1": None}
    flat = {"https://a.test/1": "https://c.test/1", "https://b.test/1": "https://c.test/1", "https://c.test/1": None}
    fails = []
    if len(copy_chain_problems(chain)) != 1:
        fails.append("copy_of chain rule: its fixture chain (a -> b -> c) was not caught")
    if copy_chain_problems(flat):
        fails.append("copy_of chain rule: its fixture of two copies of one root was refused")
    return fails


def check_key_names(model):
    """A key is printed in addresses. It must not spell the name of a thing its note can be
    shown before (tools/key_rule.py has the rule). Fatal: rename the key."""
    from key_rule import spoilery_keys, self_test
    for kind, key, hits in spoilery_keys(model):
        R.add("Fatal", f"{kind} `{key}` spells {'; '.join(hits)} in its key; rename it "
                       f"(python tools/rename_keys.py map.json, with --redirect once published)")
    for failure in self_test(model):
        R.add("Fatal", failure)


def read_previous_keys():
    """Public keys last published: {kind: set(keys)}.

    The published export is js/kb.js as origin/main has it. Where git or that ref is not
    available (a fresh copy, an agent's scratch folder), the js/kb.js about to be replaced
    stands in, which also counts keys that were only ever built locally.
    """
    text = None
    try:
        import subprocess
        got = subprocess.run(["git", "show", "origin/main:js/kb.js"], cwd=str(ROOT), capture_output=True, timeout=60)
        if got.returncode == 0 and got.stdout:
            text = got.stdout.decode("utf-8")
    except (OSError, ValueError, subprocess.SubprocessError):
        text = None
    if text is None:
        if not KB_JS.exists():
            return None
        text = KB_JS.read_text(encoding="utf-8")
    start, end = text.find("window.VCA_KB = "), text.rstrip().rfind(";")
    try:
        kb = json.loads(text[start + len("window.VCA_KB = "):end])
    except (ValueError, json.JSONDecodeError):
        R.add("Public keys that vanished without a redirect", "js/kb.js could not be read; vanished keys not checked")
        return None
    tables = kb.get("tables", {})

    def col(table, name):
        t = tables.get(table)
        if not t or name not in t["cols"]:
            return []
        i = t["cols"].index(name)
        return [r[i] for r in t["rows"]]

    out = {"claim": set(col("claim", "key")), "entity": set(col("entity", "key")),
           "guide": set(col("guide", "key")), "checklist": set(col("checklist", "key")),
           "source": set(col("source", "key"))}
    cl = dict(zip(col("checklist", "checklist_id"), col("checklist", "key")))
    out["checklist item"] = {f"{cl.get(c)}/{k}" for c, k in zip(col("checklist_item", "checklist_id"), col("checklist_item", "key"))}
    return out


def check_vanished_keys(prev, db):
    if prev is None:
        return 0
    now = {"claim": {r[0] for r in db.execute("SELECT key FROM claim")},
           "entity": {r[0] for r in db.execute("SELECT key FROM entity")},
           "dispute": {r[0] for r in db.execute("SELECT key FROM dispute")},
           "guide": {r[0] for r in db.execute("SELECT key FROM guide")},
           "checklist": {r[0] for r in db.execute("SELECT key FROM checklist")},
           "source": {r[0] for r in db.execute("SELECT key FROM source")},
           "checklist item": {r[0] for r in db.execute("SELECT cl.key || '/' || ci.key FROM checklist_item AS ci "
                                                       "JOIN checklist AS cl ON cl.checklist_id = ci.checklist_id")}}
    redirected = {"entity": {r[0] for r in db.execute("SELECT old_key FROM entity_redirect")},
                  "claim": {r[0] for r in db.execute("SELECT old_key FROM claim_redirect")},
                  "dispute": {r[0] for r in db.execute("SELECT old_key FROM dispute_redirect")}}
    n = 0
    for kind in ("claim", "entity", "dispute", "guide", "checklist", "checklist item", "source"):
        for k in sorted(prev.get(kind, set()) - now[kind] - redirected.get(kind, set())):
            n += kind != "source"
            R.add("Public keys that vanished without a redirect", f"{kind} `{k}`"
                  + (" (sources have no redirects yet)" if kind == "source" else ""))
    return n


def load_run_files(model):
    """data/runs/<key>.json: re-check ledgers (tools/README.md, section 'Re-check runs')."""
    was_at = defaultdict(list)          # claim -> [(started_on, checked_on, run, was)]
    for rkey in sorted(model.runs):
        doc = model.runs[rkey].get("doc")
        if not doc:
            continue
        w = f"runs/{rkey}.json"
        listed = {}                     # claim -> index of its first row in this ledger
        for i, ch in enumerate(as_list(doc.get("checks"))):
            ck = ch.get("claim") if isinstance(ch, dict) else None
            if ck not in model.claims:
                R.add("Bad run records", f"{w} checks[{i}]: unknown claim {ck!r}")
                continue
            if ck in listed:
                # One row per claim per run. The first is kept, so a later row can
                # never overwrite the run's `initial` (or any other row) unseen.
                R.add("Bad run records", f"{w} checks[{i}]: claim `{ck}` is listed again; "
                                         f"checks[{listed[ck]}] kept, this row dropped")
                continue
            listed[ck] = i
            if ch.get("outcome") not in model.lookups["check_outcome"] or ch.get("status") not in model.lookups["claim_status"]:
                R.add("Bad run records", f"{w} checks[{i}]: outcome/status invalid")
                continue
            vk = version_key(model, ch.get("version"), model.claims[ck]["platform"], f"{w} checks[{i}]") if ch.get("version") else None
            model.checks[(ck, rkey)] = {"checked_on": ch.get("checked_on") if is_date(ch.get("checked_on")) else model.runs[rkey]["ended_on"],
                                        "outcome": ch["outcome"], "status": ch["status"], "version": vk,
                                        "note": text_or_none(ch.get("note"))}
            others = [k for k in model.checks if k[0] == ck and k[1] != rkey and model.checks[k]["outcome"] == "initial"]
            if ch["outcome"] == "initial":
                # The ledger says this run is where the claim was first recorded: the
                # generated first-record row in another run gives way to it.
                for k in others:
                    del model.checks[k]
                model.claims[ck]["run"] = rkey
            elif ch.get("was") in model.lookups["claim_status"]:
                # `was` is the status before this check. Applied below, once every ledger
                # is read: the first-record row takes the `was` of the earliest check after it.
                was_at[ck].append((model.runs[rkey]["started_on"], model.checks[(ck, rkey)]["checked_on"], rkey, ch["was"]))
        for i, r in enumerate(as_list(doc.get("retrievals"))):
            u = norm_url(r.get("url")) if isinstance(r, dict) else None
            if u not in model.sources:
                R.add("Bad run records", f"{w} retrievals[{i}]: unknown source {u!r}")
                continue
            on = r.get("retrieved_on") if is_date(r.get("retrieved_on")) else model.runs[rkey]["ended_on"]
            model.retrievals[(u, rkey)] = {"retrieved_on": on, "access": r.get("access", "read"),
                                           "outcome": r.get("outcome", "ok"), "note": text_or_none(r.get("note"))}
            if isinstance(r.get("score"), int) or isinstance(r.get("comments"), int):
                model.metrics[(u, on)] = {"run": rkey, "score": r.get("score"), "comment_count": r.get("comments")}
        for i, pe in enumerate(as_list(doc.get("patch_effects"))):
            ck = pe.get("claim") if isinstance(pe, dict) else None
            pk = model.ref(pe.get("patch"), f"{w} patch_effects[{i}]", "patch") if ck in model.claims else None
            if pk and pe.get("effect") in model.lookups["patch_effect_kind"]:
                model.patch_effects[(ck, pk)] = {"effect": pe["effect"], "run": rkey, "note": text_or_none(pe.get("note"))}
            else:
                R.add("Bad run records", f"{w} patch_effects[{i}]: unknown claim, patch or effect")
    # A first-record row in another run (the generated one is written from today's status)
    # is put back to what the note was before its first later check that records a `was`.
    # Earliest by date, not the last run by key: with the generated row in the run of the
    # note's first_seen, several later checks can each carry a `was`.
    for ck, lst in was_at.items():
        for k in [k for k in model.checks if k[0] == ck and model.checks[k]["outcome"] == "initial"]:
            after = sorted(x for x in lst if x[2] != k[1] and x[0] >= model.runs[k[1]]["started_on"])
            if after:
                model.checks[k]["status"] = after[0][3]


# ---------------------------------------------------------------------------
# Writing the database
# ---------------------------------------------------------------------------
class Writer:
    def __init__(self, db):
        self.db = db
        self.rejected = 0

    def ins(self, table, row, what):
        cols = list(row)
        try:
            self.db.execute(f'INSERT INTO "{table}" ({", ".join(cols)}) VALUES ({", ".join("?" * len(cols))})',
                            [row[c] for c in cols])
            return True
        except sqlite3.Error as e:
            self.rejected += 1
            R.add("Rejected rows", f"{table} {what}: {e}")
            return False


def seed_vocab(db, vocab):
    for table, values in (vocab.get("lookups") or {}).items():
        existing = {r[0] for r in db.execute(f'SELECT code FROM "{table}"')}
        nxt = (db.execute(f'SELECT COALESCE(MAX(sort_order), 0) FROM "{table}"').fetchone()[0]) + 1
        cols = {r[1] for r in db.execute(f'PRAGMA table_info("{table}")')} - {"code", "sort_order"}
        for code, label in values.items():
            if code in existing:
                continue
            # a value is a label, or an object of that table's columns (a kind declared in data, D-067)
            row = dict(label) if isinstance(label, dict) else {"label": label}
            for k in sorted(set(row) - cols):
                R.add("Unknown vocabulary", f"vocab.json lookups.{table}.{code}: `{k}` is not a column of {table}; ignored")
                del row[k]
            if not row.get("label"):
                R.add("Unknown vocabulary", f"vocab.json lookups.{table}.{code}: no label; the code stands in")
                row["label"] = code
            names = ["code", "sort_order"] + sorted(row)
            db.execute(f'INSERT INTO "{table}" ({", ".join(names)}) VALUES ({", ".join("?" * len(names))})',
                       [code, nxt] + [row[k] for k in sorted(row)])
            nxt += 1
    # A relation rule that names a kind declared in data: seeded after the kinds, so the
    # foreign key to entity_type holds (D-067). [relation, from_type, to_type]; null = any type.
    for rr in vocab.get("relation_rule") or []:
        try:
            db.execute("INSERT OR IGNORE INTO relation_rule (relation_type, from_type, to_type) VALUES (?, ?, ?)", list(rr))
        except (sqlite3.Error, TypeError, ValueError) as err:
            R.add("Unknown vocabulary", f"vocab.json relation_rule {rr!r}: {err}; dropped")
    for i, fa in enumerate(vocab.get("fact_attribute") or [], 1):
        db.execute("INSERT INTO fact_attribute (code, label, sort_order, note, entity_type, value_type, unit) "
                   "VALUES (?, ?, ?, ?, ?, ?, ?)", (fa["code"], fa["label"], i, fa.get("note"),
                                                    fa.get("entity_type"), fa["value_type"], fa.get("unit")))


def search_words(v):
    """A vocabulary value as single folded words: a list, or words separated by spaces, commas or bars."""
    text = " ".join(str(x) for x in v) if isinstance(v, list) else str(v or "")
    return [x for x in re.split(r"[\s,;|]+", fold(text)) if x]


def write_search_vocab(model, W):
    """data/vocab.json "search" -> the search_* tables. One word per row."""
    sv = model.vocab.get("search") or {}
    known = {"_about", "synonyms", "phrases", "rewrites", "stop", "weak", "filler", "groups"}
    for k in sorted(set(sv) - known):
        R.add("Values not understood", f"vocab.json search.{k}: not a search table; ignored")
    for term, exp in (sv.get("synonyms") or {}).items():
        t = " ".join(search_words(term))
        if not t or " " in t:
            R.add("Values not understood", f"vocab.json search.synonyms `{term}`: a synonym is one word; put several words under phrases")
            continue
        for x in dict.fromkeys(search_words(exp)):
            if x != t:
                W.ins("search_synonym", {"term": t, "expands_to": x}, f"{t} -> {x}")
    for phrase, exp in (sv.get("phrases") or {}).items():
        ph = " ".join(search_words(phrase))
        if " " not in ph:
            R.add("Values not understood", f"vocab.json search.phrases `{phrase}`: a phrase is several words; put one word under synonyms")
            continue
        for x in dict.fromkeys(search_words(exp)):
            W.ins("search_phrase", {"phrase": ph, "expands_to": x}, f"{ph} -> {x}")
    rewrites = sv.get("rewrites") or []
    pairs = list(rewrites.items()) if isinstance(rewrites, dict) else [tuple(x) for x in rewrites]
    n = 0
    for pattern, repl in pairs:
        try:
            # Patterns run in the browser. Python reads the same syntax for
            # everything the vocabulary uses; a pattern that fails here is not shipped.
            re.compile(pattern)
        except (re.error, TypeError) as err:
            R.add("Values not understood", f"vocab.json search.rewrites `{pattern}`: not a regular expression ({err}); dropped")
            continue
        n += 1
        W.ins("search_rewrite", {"ordinal": n, "pattern": pattern, "replacement": "" if repl is None else str(repl)}, pattern)
    for role in ("stop", "weak", "filler"):
        for x in dict.fromkeys(search_words(sv.get(role) or [])):
            W.ins("search_word", {"word": x, "role": role}, f"{role} {x}")
    groups = sv.get("groups") or model.vocab.get("group_terms") or {}
    for term, g in groups.items():
        t = " ".join(search_words(term))
        if not isinstance(g, dict) or (g.get("type") not in model.entity_types and g.get("type") not in ("checklist", "guide")):
            R.add("Values not understood", f"vocab.json search.groups `{term}`: type must be an entity type, `checklist` or `guide`; dropped")
            continue
        W.ins("search_group", {"term": t, "label": text_or_none(g.get("label")) or term,
                               "entity_type": g["type"], "kind": text_or_none(g.get("kind"))}, t)


def write_not_person(model, W, ent_id, src_id):
    """data/vocab.json "not_this_person" -> not_person_phrase (D-069).

    Each row: phrase, entity (the person or group whose one-word name it
    holds), source (the source key that shows the phrase is not them), why.
    A row that does not fit is dropped and reported; it is never guessed."""
    rows = model.vocab.get("not_this_person") or []
    if not isinstance(rows, list):
        R.add("Values not understood", "vocab.json not_this_person: a list of {phrase, entity, source, why}; ignored")
        return
    by_key = {s["key"]: u for u, s in model.sources.items()}
    for i, r in enumerate(rows, 1):
        r = r if isinstance(r, dict) else {}
        ph, ek, sk, why = (str(r.get(f) or "").strip() for f in ("phrase", "entity", "source", "why"))
        e = model.entities.get(ek)
        names = [e["name"]] + list(e.get("aliases") or []) if e else []
        one = [n for n in names if n and " " not in n.strip()]
        fault = (not ph or " " not in ph) and "a phrase is two words or more" \
            or not e and f"`{ek}` is not an entity" \
            or e["type"] not in ("character", "faction") and f"`{ek}` is not a person or a group" \
            or not any(re.search(r"(?<![A-Za-z0-9])" + re.escape(n) + r"(?![A-Za-z0-9])", ph, re.I) for n in one) \
            and f"the phrase does not hold a one-word name of `{ek}`" \
            or sk not in by_key and f"`{sk}` is not a source key" \
            or not why and "why is empty"
        if fault:
            R.add("Values not understood", f"vocab.json not_this_person {i} `{ph}`: {fault}; dropped")
            continue
        W.ins("not_person_phrase", {"phrase": ph, "entity_id": ent_id[ek], "source_id": src_id[by_key[sk]], "why": why}, ph)


def write_author_bylines(model, W, src_id):
    """tools/other-name-uses.json rows with "field": "source.author" -> author_byline (D-069).

    Each row names the sources whose Author field is the phrase. A source
    that is unknown, or whose author is not exactly the phrase, is dropped
    and reported."""
    path = Path(ROOT) / "tools" / "other-name-uses.json"
    if not path.exists():
        return
    try:
        uses = json.loads(path.read_text(encoding="utf-8")).get("uses") or []
    except ValueError as err:
        R.add("Values not understood", f"tools/other-name-uses.json does not parse ({err}); no bylines")
        return
    by_key = {s["key"]: u for u, s in model.sources.items()}
    for i, u in enumerate(uses, 1):
        if not isinstance(u, dict) or u.get("field") != "source.author":
            continue
        ph, why = str(u.get("phrase") or "").strip(), str(u.get("why") or "").strip()
        for k in u.get("sources") or []:
            url = by_key.get(k)
            fault = not ph and "no phrase" or not why and "why is empty" or not url and f"`{k}` is not a source key" \
                or str(model.sources[url].get("author") or "").strip() != ph and f"`{k}`'s author is not `{ph}`"
            if fault:
                R.add("Values not understood", f"tools/other-name-uses.json {i} (source.author): {fault}; dropped")
                continue
            W.ins("author_byline", {"source_id": src_id[url], "author": ph, "why": why}, f"{k} byline")



NOT_MISSABLE_STATUSES = ("confirmed", "reported")


def check_not_missable(model):
    """`missable: {"never": "<claim key>"}` (schema 8). An entry prints "Cannot
    be missed" only where a note tied to it says so in terms. Four rules, each
    fatal, each message naming the entry, the claim and the rule:
      1. the claim exists;  2. it is tied to the entry (lists it in its
      entities);  3. it is confirmed or reported;  4. it is graded no higher
      than the entry (spoiler grade, and chapter where both have one).
    A bare `missable: false` is not this form: it stays silent, as before.
    Returns {entry key: claim key} for the rows that pass."""
    tied = {(ce["claim"], ce["entity"]) for ce in model.claim_entities}
    out = {}
    for k in sorted(model.not_missable):
        nm = model.not_missable[k]
        raw = nm["claim"]
        if not isinstance(raw, str) or not raw.strip():
            R.add("Fatal", f"`{k}` missable.never: {raw!r} is not a claim key (rule 1 of 4: the note must exist)")
            continue
        ck = raw.strip()
        if ck in model.claim_redirects:
            R.add("References to retired keys", f"{nm['where']}: claim `{ck}` is retired; followed the redirect to `{model.claim_redirects[ck]['new']}`")
            ck = model.claim_redirects[ck]["new"]
        c = model.claims.get(ck)
        if c is None:
            R.add("Fatal", f"`{k}` missable.never: claim `{ck}` does not exist (rule 1 of 4: the note must exist)")
            continue
        if (ck, k) not in tied:
            R.add("Fatal", f"`{k}` missable.never: claim `{ck}` is not tied to `{k}` (rule 2 of 4: the note must list the entry among its entities)")
            continue
        if c["status"] not in NOT_MISSABLE_STATUSES:
            R.add("Fatal", f"`{k}` missable.never: claim `{ck}` is {c['status']} (rule 3 of 4: the note must be confirmed or reported)")
            continue
        e = model.entities.get(k) or {}
        es, ech, cs, cch = e.get("spoiler") or 0, e.get("chapter"), c["spoiler"] or 0, c["chapter_from"]
        if cs > es or (cch is not None and ech is not None and cch > ech):
            R.add("Fatal", f"`{k}` missable.never: claim `{ck}` is graded above the entry: spoiler {cs} against {es}, "
                           f"chapter {cch} against {ech} (rule 4 of 4: the note may not be graded above the entry)")
            continue
        out[k] = ck
    return out

def write_db(model, db):
    W = Writer(db)
    ids = {}

    def assign(name, keys):
        ids[name] = {k: i for i, k in enumerate(sorted(keys), 1)}
        return ids[name]

    for i, d in enumerate(sorted(model.domains), 1):
        W.ins("domain", {"code": d, "label": model.vocab.get("domains", {}).get(d, d.replace("-", " ").capitalize()),
                         "sort_order": i}, d)
    write_search_vocab(model, W)
    # Runs are numbered in the order data/runs.json records them, so on one day
    # a later run's check is the later check (the views break ties by run_id).
    ids["run"] = run_id = {k: i for i, k in enumerate(model.runs, 1)}
    for k, r in model.runs.items():
        W.ins("research_run", {"run_id": run_id[k], "key": k, "kind": r["kind"], "started_on": r["started_on"],
                               "ended_on": r["ended_on"], "model": r["model"], "note": r["note"]}, k)
        for d in sorted(model.run_domains[k]):
            if d in model.domains:
                W.ins("run_domain", {"run_id": run_id[k], "domain": d}, f"{k}/{d}")
    tiers = model.vocab.get("publisher_tier", {})
    pub_keys = {}
    for name in model.publishers:
        k = slugify(name) or "publisher"
        while k in pub_keys.values():
            k += "-x"
        pub_keys[name] = k
    pub_id = {name: i for i, name in enumerate(sorted(model.publishers, key=lambda n: pub_keys[n]), 1)}
    for name in model.publishers:
        site = sorted(model.publishers[name]["hosts"].items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
        W.ins("publisher", {"publisher_id": pub_id[name], "key": pub_keys[name], "name": name,
                            "default_tier": tiers.get(name), "site": site or None}, name)
    com_id = assign("community", model.communities)
    for k, c in model.communities.items():
        W.ins("community", {"community_id": com_id[k], "key": k, "platform": c["platform"], "name": c["name"]}, k)
    src_id = assign("source", model.sources)
    for u, s in model.sources.items():
        W.ins("source", {"source_id": src_id[u], "url": u, "key": s["key"], "title": s["title"],
                         "publisher_id": pub_id[s["publisher"]], "kind": s["kind"], "tier": s["tier"],
                         "author": s["author"], "published_on": s["published_on"],
                         "community_id": com_id.get(s["community_key"]), "copy_of_source_id": src_id.get(s["copy_of"]),
                         "note": s["note"], "title_spoiler": s["title_spoiler"], "title_chapter": s["title_chapter"],
                         "address_spoiler": s["address_spoiler"], "address_chapter": s["address_chapter"]}, u)
    for (u, rk), r in model.retrievals.items():
        W.ins("source_retrieval", {"source_id": src_id[u], "run_id": run_id[rk], "retrieved_on": r["retrieved_on"],
                                   "access": r["access"], "outcome": r["outcome"], "note": r.get("note")}, u)
    for (u, on), m in model.metrics.items():
        if m["score"] is None and m["comment_count"] is None:
            continue
        W.ins("source_metric", {"source_id": src_id[u], "observed_on": on, "run_id": run_id[m["run"]],
                                "score": m["score"], "comment_count": m["comment_count"]}, u)
    # entities
    ent_id = assign("entity", model.entities)
    claim_id = assign("claim", model.claims)   # here, for entity.not_missable_claim_id
    not_missable = check_not_missable(model)
    for k, e in model.entities.items():
        stub = e.get("stub", False)
        ch = e["chapter"] if e["chapter"] in set(model.chapter_numbers.values()) else None
        if e["chapter"] is not None and ch is None:
            R.add("Values not understood", f"`{k}`: chapter {e['chapter']!r} is not a known chapter; stored as unknown")
        W.ins("entity", {"entity_id": ent_id[k], "key": k, "entity_type": e["type"], "name": e["name"],
                         "summary": e["summary"], "spoiler": e["spoiler"], "chapter_number": ch,
                         "domain": e["domain"], "is_stub": int(stub),
                         "not_missable_claim_id": claim_id.get(not_missable.get(k))}, k)
        for a in e["aliases"]:
            W.ins("entity_alias", {"entity_id": ent_id[k], "alias": a, "kind": "alternate"}, f"{k} alias {a!r}")
        for u in e["sources"]:
            if u in src_id:
                W.ins("entity_source", {"entity_id": ent_id[k], "source_id": src_id[u]}, f"{k} <{u}>")
            else:
                R.add("Bad source references", f"`{k}` cites <{u}>, which no sources file defines; dropped")
    write_not_person(model, W, ent_id, src_id)
    write_author_bylines(model, W, src_id)
    ref_cols = {"ends_with_mission_id", "giver_id", "parent_region_id", "region_id", "base_weapon_id", "base_vehicle_id", "set_id",
                "location_id"}
    for k, (table, cols) in model.subtype.items():
        row = {"entity_id": ent_id[k]}
        for c, v in cols.items():
            row[c] = ent_id.get(v) if c in ref_cols and v is not None else v
        W.ins(table, row, k)
    child_keys = {"location_service": ("location", "location_id"), "location_valuable": ("location", "location_id"),
                  "app_function": ("app", "app_id"),
                  "entity_level": ("entity", "entity_id"), "activity_reward": ("activity", "activity_id"),
                  "setting_option": ("setting", "setting_id"), "setting_recommendation": ("setting", "setting_id"),
                  "control_binding": ("control", "control_id"), "cheat_input": ("cheat", "cheat_id"),
                  "patch_highlight": ("patch", "patch_id")}
    for table in sorted(model.children):
        rows = model.children[table]
        fk, col = child_keys[table]
        if table in ("control_binding", "cheat_input"):
            rows = sorted(rows, key=lambda r: (r[fk], r["platform"] or ""))
            for i, r in enumerate(rows, 1):
                r[f"{table}_id"] = i
        for r in rows:
            row = {col: ent_id[r[fk]]}
            row.update({c: v for c, v in r.items() if c not in (fk, "claim", "item", "value_claim")})
            if table == "setting_recommendation":
                ck = model.claim_ref(r.get("claim"), f"setting recommendation on `{r[fk]}`")
                row["claim_id"] = claim_id.get(ck)
            elif table == "location_valuable":
                ck = model.claim_ref(r.get("claim"), f"valuable {r['ordinal']} at `{r[fk]}`")
                row["claim_id"] = claim_id.get(ck)
                row["item_entity_id"] = ent_id.get(r.get("item")) if r.get("item") else None
                if r.get("value_claim"):
                    vk = model.claim_ref(r["value_claim"], f"valuable {r['ordinal']} at `{r[fk]}` (value_claim)")
                    row["value_claim_id"] = claim_id.get(vk)
            W.ins(table, row, r[fk])
    for (frm, rel, to), ed in model.relations.items():
        if frm not in ent_id or to not in ent_id:
            continue
        ft, tt = model.entities[frm]["type"], model.entities[to]["type"]
        if not any(r == rel and f in (None, ft) and t in (None, tt) for r, f, t in model.relation_rules):
            R.add("Relations not allowed", f"`{frm}` {rel} `{to}` ({ft} to {tt}) is not in relation_rule; dropped")
            continue
        W.ins("entity_relation", {"from_entity_id": ent_id[frm], "relation_type": rel, "to_entity_id": ent_id[to],
                                  "claim_id": claim_id.get(ed["claim"]), "note": ed["note"]}, f"{frm} {rel} {to}")
    for k, m in model.missable.items():
        ck = model.claim_ref(m["claim"], f"`{k}`.missable.claim")
        W.ins("missable", {"entity_id": ent_id[k], "recovery": m["recovery"], "recover_how": m["recover_how"],
                           "stakes": m["stakes"], "replaceable_by": m["replaceable_by"],
                           "claim_id": claim_id.get(ck), "note": m.get("note"),
                           "cutoff_window": m.get("window", "before")}, k)
    for (k, a), f in model.facts.items():
        ck = model.claim_ref(f["claim"], f"`{k}`.{a}.claim") if f.get("claim") else None
        W.ins("entity_fact", {"entity_id": ent_id[k], "attribute": a, "value_text": f.get("value_text"),
                              "value_number": f.get("value_number"), "claim_id": claim_id.get(ck)}, f"{k}.{a}")
    # versions (sequence: by release date, unknown dates last, then label)
    vers = sorted(model.versions.values(), key=lambda v: (v["released_on"] is None, v["released_on"] or "", v["label"], v["key"]))
    ver_id = assign("version", model.versions)
    for seq, v in enumerate(vers, 1):
        W.ins("game_version", {"version_id": ver_id[v["key"]], "key": v["key"], "label": v["label"],
                               "platform": v["platform"], "released_on": v["released_on"], "sequence": seq,
                               "patch_id": ent_id.get(v["patch"])}, v["key"])
    # disputes, claims and their links
    dis_id = assign("dispute", model.disputes)
    for k, d in model.disputes.items():
        W.ins("dispute", {"dispute_id": dis_id[k], "key": k, "question": d.get("question"), "settle_by": d.get("settle_by"),
                          "opened_on": d.get("opened_on"), "resolved_on": d.get("resolved_on"),
                          "resolution": d.get("resolution"), "resolved_run_id": run_id.get(d.get("resolved_run"))}, k)
    ok_claims = set()
    for k, c in model.claims.items():
        if W.ins("claim", {"claim_id": claim_id[k], "key": k, "domain": c["domain"], "text": c["text"], "detail": c["detail"],
                           "kind": c["kind"], "status": c["status"], "spoiler": c["spoiler"],
                           "chapter_from": c["chapter_from"], "chapter_to": c["chapter_to"], "platform": c["platform"],
                           "impact": c["impact"], "first_seen_on": c["first_seen_on"],
                           "observed_version_id": ver_id.get(c["version"]), "dispute_id": dis_id.get(c["dispute"]),
                           "origin_run_id": run_id[c["run"]], "action": c["action"], "action_spoiler": c["action_spoiler"],
                           "mission_window": c["window"],
                           "spoils_until_chapter": c["spoils_until_chapter"],
                           "spoils_until_mission_id": ent_id.get(c["spoils_until_mission"])}, k):
            ok_claims.add(k)
    for cs in model.claim_sources:
        if cs["claim"] in ok_claims:
            W.ins("claim_source", {"claim_id": claim_id[cs["claim"]], "source_id": src_id[cs["url"]], "stance": cs["stance"],
                                   "access": cs["access"], "basis": cs["basis"], "note": cs["note"],
                                   "run_id": run_id[cs["run"]]}, cs["claim"])
    for ce in model.claim_entities:
        if ce["claim"] in ok_claims and ce["entity"] in ent_id:
            W.ins("claim_entity", {"claim_id": claim_id[ce["claim"]], "entity_id": ent_id[ce["entity"]],
                                   "ordinal": ce["ordinal"]}, ce["claim"])
    tag_id = assign("tag", model.tags)
    for t in model.tags:
        W.ins("tag", {"tag_id": tag_id[t], "key": t, "label": t.replace("-", " ")}, t)
    seen = set()
    for ct in model.claim_tags:
        if ct["claim"] in ok_claims and (ct["claim"], ct["tag"]) not in seen:
            seen.add((ct["claim"], ct["tag"]))
            W.ins("claim_tag", {"claim_id": claim_id[ct["claim"]], "tag_id": tag_id[ct["tag"]]}, ct["claim"])
    for ca in model.claim_asks:
        if ca["claim"] in ok_claims:
            W.ins("claim_ask", {"claim_id": claim_id[ca["claim"]], "ordinal": ca["ordinal"], "text": ca["text"]}, ca["claim"])
    for ca in model.claim_audiences:
        if ca["claim"] in ok_claims:
            W.ins("claim_audience", {"claim_id": claim_id[ca["claim"]], "audience": ca["audience"]}, ca["claim"])
    for (ck, rk), ch in model.checks.items():
        if ck in ok_claims:
            W.ins("claim_check", {"claim_id": claim_id[ck], "run_id": run_id[rk], "checked_on": ch["checked_on"],
                                  "outcome": ch["outcome"], "status": ch["status"], "version_id": ver_id.get(ch["version"]),
                                  "note": ch["note"]}, f"{ck} @ {rk}")
    for (ck, pk), pe in model.patch_effects.items():
        if ck in ok_claims and pk in ent_id:
            W.ins("claim_patch_effect", {"claim_id": claim_id[ck], "patch_id": ent_id[pk], "effect": pe["effect"],
                                         "run_id": run_id[pe["run"]], "note": pe["note"]}, f"{ck} {pk}")
    seen_rel = set()
    for cr in model.claim_relations:
        to = model.claim_ref(cr["to"], cr["where"])
        if cr["from"] not in ok_claims or to not in ok_claims:
            R.add("Fatal", f"{cr['where']}: `{cr['to']}` is not a note in the Almanac")
            continue
        if to == cr["from"] or (cr["from"], cr["type"], to) in seen_rel:
            R.add("Values not understood", f"{cr['where']}: a note related to itself, or the same link twice; dropped")
            continue
        seen_rel.add((cr["from"], cr["type"], to))
        W.ins("claim_relation", {"from_claim_id": claim_id[cr["from"]], "relation_type": cr["type"],
                                 "to_claim_id": claim_id[to], "note": cr["note"]}, cr["where"])
    # pictures (D-078)
    for n, im in enumerate(sorted(getattr(model, "images", []), key=lambda x: (x["entity"], x["ordinal"])), 1):
        if im["entity"] in ent_id:
            W.ins("entity_image", {"image_id": n, "key": im["key"], "entity_id": ent_id[im["entity"]], "ordinal": im["ordinal"],
                                   "file": im["file"], "width": im["width"], "height": im["height"], "bytes": im["bytes"],
                                   "alt": im["alt"], "credit": im["credit"], "source_page": im["source_page"],
                                   "spoiler": im["spoiler"], "chapter_number": im["chapter"]}, im["key"])
    # redirects
    for old, r in sorted(model.entity_redirects.items()):
        if r["new"] in ent_id:
            W.ins("entity_redirect", {"old_key": old, "entity_id": ent_id[r["new"]], "retired_on": r["retired_on"],
                                      "reason": r["reason"]}, old)
    for old, r in sorted(model.claim_redirects.items()):
        if r["new"] in claim_id:
            W.ins("claim_redirect", {"old_key": old, "claim_id": claim_id[r["new"]], "retired_on": r["retired_on"],
                                     "reason": r["reason"]}, old)
    for old, r in sorted(model.dispute_redirects.items()):
        if r["new"] in dis_id:
            W.ins("dispute_redirect", {"old_key": old, "dispute_id": dis_id[r["new"]], "retired_on": r["retired_on"],
                                       "reason": r["reason"]}, old)
    # checklists, then guides (a guide block can embed a checklist)
    cl_id = assign("checklist", model.checklists)
    item_keys = sorted((ck, it["key"]) for ck, cl in model.checklists.items() for it in cl["items"])
    item_id = {k: i for i, k in enumerate(item_keys, 1)}
    for ck in sorted(model.checklists):
        cl = model.checklists[ck]
        W.ins("checklist", {"checklist_id": cl_id[ck], **{c: cl[c] for c in ("key", "title", "summary", "spoiler",
              "chapter_from", "chapter_to", "state", "updated_on", "counted_by")}}, ck)
        for a in cl["audiences"]:
            W.ins("checklist_audience", {"checklist_id": cl_id[ck], "audience": a}, ck)
        for n, it in enumerate(cl["items"], 1):
            W.ins("checklist_item", {"item_id": item_id[(ck, it["key"])], "checklist_id": cl_id[ck], "key": it["key"],
                                     "ordinal": n, "label": it["label"], "entity_id": ent_id.get(it["entity"]),
                                     "claim_id": claim_id.get(it["claim"]), "cutoff_mission_id": ent_id.get(it["cutoff"]),
                                     "is_missable": it["missable"], "chapter_number": it["chapter"],
                                     "spoiler": it["spoiler"], "platform": it["platform"], "note": it["note"],
                                     "group_label": it["group"]},
                  f"{ck}/{it['key']}")
    g_id = assign("guide", model.guides)
    sec_keys = sorted((gk, s["key"]) for gk, g in model.guides.items() for s in g["sections"])
    sec_id = {k: i for i, k in enumerate(sec_keys, 1)}
    block_no = 0
    for gk in sorted(model.guides):
        g = model.guides[gk]
        W.ins("guide", {"guide_id": g_id[gk], **{c: g[c] for c in ("key", "title", "summary", "spoiler",
              "chapter_from", "chapter_to", "state", "updated_on")}}, gk)
        for a in g["audiences"]:
            W.ins("guide_audience", {"guide_id": g_id[gk], "audience": a}, gk)
        for n, s in enumerate(g["sections"], 1):
            sid = sec_id[(gk, s["key"])]
            W.ins("guide_section", {"section_id": sid, "guide_id": g_id[gk], "key": s["key"], "ordinal": n,
                                    "heading": s["heading"]}, f"{gk}#{s['key']}")
            for bn, b in enumerate(s["blocks"], 1):
                block_no += 1
                W.ins("guide_block", {"block_id": block_no, "section_id": sid, "ordinal": bn, "block_kind": b["kind"],
                                      "prose": b["prose"], "claim_id": claim_id.get(b["claim"]),
                                      "entity_id": ent_id.get(b["entity"]), "checklist_id": cl_id.get(b["checklist"])},
                      f"{gk}#{s['key']} block {bn}")
    # Foreign-key safety net: deferred violations are removed and reported.
    for table, rowid, parent, _ in db.execute("PRAGMA foreign_key_check").fetchall():
        R.add("Rejected rows", f"{table} rowid {rowid}: foreign key to {parent} does not resolve; row removed")
        db.execute(f'DELETE FROM "{table}" WHERE rowid = ?', (rowid,))
        W.rejected += 1
    return W.rejected


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------
def pk_order(db, table):
    info = db.execute(f'PRAGMA table_info("{table}")').fetchall()
    pk = [r[1] for r in sorted(info, key=lambda r: r[5]) if r[5] > 0]
    return ", ".join(f'"{c}"' for c in (pk or [info[0][1]]))


def dump_rows(cur):
    cols = [d[0] for d in cur.description]
    rows = cur.fetchall()
    head = "{\"cols\":" + json.dumps(cols, separators=(",", ":")) + ",\"rows\":["
    if not rows:
        return head + "]}"
    body = ",\n".join(json.dumps(list(r), ensure_ascii=False, separators=(",", ":")) for r in rows)
    return head + "\n" + body + "\n]}"


def export_kb(db, meta):
    tables = [r[0] for r in db.execute("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY rowid")]
    parts = ["// GENERATED by tools/build.py from data/ and db/schema.sql. Do not edit by hand.\n",
             "window.VCA_KB = {\"format\":" + json.dumps(meta["format"]) + ",\"schema_version\":" + json.dumps(meta["schema_version"])
             + ",\"data_as_of\":" + json.dumps(meta["data_as_of"]) + ",\"input_digest\":" + json.dumps(meta["input_digest"])
             + ",\"tables\":{\n"]
    # Base tables only. The derived d_claim_summary and d_search tables of the
    # first build were dropped in round 3: nothing read them, the app derives
    # from base tables (js/store.js) and the SQL lab has the v_ views.
    chunks = []
    for t in tables:
        chunks.append(json.dumps(t) + ":" + dump_rows(db.execute(f'SELECT * FROM "{t}" ORDER BY {pk_order(db, t)}')))
    parts.append(",\n".join(chunks))
    parts.append("\n}};\n")
    return "".join(parts)


def export_schema(ddl):
    lines = ddl.replace("\r\n", "\n").rstrip("\n").split("\n")
    body = ",\n".join(json.dumps(line, ensure_ascii=False) for line in lines)
    return ("// GENERATED by tools/build.py from db/schema.sql. Do not edit by hand.\n"
            "// The DDL as one string, so the SQL lab can rebuild the database without fetch().\n"
            "window.VCA_SCHEMA = [\n" + body + "\n].join(\"\\n\");\n")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def build():
    ddl = SCHEMA.read_text(encoding="utf-8")
    vocab = read_json(DATA / "vocab.json", "data/vocab.json") or {}
    db = sqlite3.connect(":memory:", isolation_level=None)
    db.execute("PRAGMA foreign_keys = ON")
    db.executescript(ddl)
    db.execute("BEGIN")
    db.execute("PRAGMA defer_foreign_keys = ON")
    seed_vocab(db, vocab)
    lookup_tables = [r[0] for r in db.execute("SELECT name FROM sqlite_schema WHERE type = 'table'")
                     if [c[1] for c in db.execute(f'PRAGMA table_info("{r[0]}")')][:2] == ["code", "label"]]
    lookups = {t: {r[0] for r in db.execute(f'SELECT code FROM "{t}"')} for t in lookup_tables}
    model = Model(vocab, lookups)
    model.entity_types = dict(db.execute("SELECT code, subtype_table FROM entity_type"))
    model.relation_rules = db.execute("SELECT relation_type, from_type, to_type FROM relation_rule").fetchall()

    files = load_domain_files()
    model.domains = sorted(set(files["sources"]) | set(files["entities"]) | set(files["claims"]))
    for d in model.domains:
        if not SLUG_RE.match(d):
            R.add("Fatal", f"domain file stem `{d}` is not kebab case")
    load_runs(model)
    if R.sections.get("Fatal"):
        return None, model, db
    load_sources(model, files["sources"])
    load_redirects(model)
    merge_entities(model, files["entities"])
    for k, e in model.entities.items():
        if e["type"] == "chapter":
            n = e["attrs"].get("number")
            if isinstance(n, int):
                model.chapter_numbers[k] = n
    for k in sorted(model.entities):
        map_entity(model, model.entities[k])
    build_versions(model)
    load_claims(model, files["claims"])
    load_run_files(model)
    load_relations(model)
    load_checklists(model)
    load_guides(model)
    load_images(model)
    check_redirect_targets(model)
    check_sources(model)
    check_slugs(model)
    check_key_names(model)
    make_stubs(model)
    rejected = write_db(model, db)
    runs = sorted(model.runs.values(), key=lambda r: r["ended_on"])
    meta = {"format": FORMAT, "schema_version": db.execute("PRAGMA user_version").fetchone()[0],
            "data_as_of": runs[-1]["ended_on"] if runs else None, "input_digest": input_digest(), "rejected": rejected}
    db.execute("INSERT OR REPLACE INTO schema_info (key, value) VALUES ('data_as_of', ?), ('input_digest', ?)",
               (meta["data_as_of"], meta["input_digest"]))
    db.execute("COMMIT")
    return meta, model, db


# Claim window (schema 11). One reading of chk_claim_window_unplaced over the
# authoring files, so tools/apply_patch.py refuses with the same line the build
# prints; the build fails if this reading and the view ever disagree.
WINDOW_FIX = "set window to before, during, after or about"


def window_unplaced_line(claim, mission):
    return (f"`{claim}` links {mission}, where things close, but does not say when it applies there "
            f"and has no action: {WINDOW_FIX}")


def windows_unplaced(entities, claims, checklists, redirect=None):
    """(claim, mission) pairs: a warning, tip or strategy linked to a closing
    mission with neither window nor action, that is not a note on one of the
    mission's own rows. entities, claims: authoring rows; checklists: documents."""
    red = redirect or {}
    rk = lambda k: red.get(k, k) if isinstance(k, str) else k
    as_l = lambda v: v if isinstance(v, list) else ([] if v is None else [v])
    cut_by = {}            # mission -> entities cut off before it
    own = {}               # mission -> claims that are a row's own note
    closing = set()
    for e in entities:
        a = e.get("attrs") or {}
        if e.get("type") == "mission" and a.get("point_of_no_return") is True:
            closing.add(e["id"])
        spec = a.get("missable")
        if isinstance(spec, dict):
            for c in as_l(spec.get("cutoff") or spec.get("closes_at")):
                c = rk(c)
                if isinstance(c, str) and c.startswith("mission:"):
                    closing.add(c)
                    cut_by.setdefault(c, set()).add(e["id"])
                    if spec.get("claim"):
                        own.setdefault(c, set()).add(spec["claim"])
    for doc in checklists:
        for it in doc.get("items") or []:
            c = rk(it.get("cutoff"))
            if isinstance(c, str) and c.startswith("mission:"):
                closing.add(c)
                if it.get("claim"):
                    own.setdefault(c, set()).add(it["claim"])
    out = set()
    for c in claims:
        if c.get("kind") not in ("warning", "tip", "strategy") or c.get("status") == "debunked":
            continue
        if c.get("window") is not None or c.get("action") is not None:
            continue
        ents = {rk(k) for k in c.get("entities") or []}
        for m in ents & closing:
            if ents & cut_by.get(m, set()) or c["id"] in own.get(m, set()):
                continue
            out.add((c["id"], m))
    return sorted(out)


def windows_unplaced_from_files():
    rd = DATA / "redirects.json"
    red = json.loads(rd.read_text(encoding="utf-8")) if rd.exists() else {}
    redirect = {r["old"]: r["new"] for r in red.get("entities", [])}
    load = lambda d: [row for p in sorted((DATA / d).glob("*.json")) for row in json.loads(p.read_text(encoding="utf-8"))]
    lists = [json.loads(p.read_text(encoding="utf-8")) for p in sorted((DATA / "checklists").glob("*.json"))]
    return windows_unplaced(load("entities"), load("claims"), lists, redirect)


def run_checks(db):
    out = {"fk": db.execute("PRAGMA foreign_key_check").fetchall(),
           "integrity": db.execute("PRAGMA integrity_check").fetchone()[0], "chk": {}, "warn": {}}
    for (name,) in db.execute("SELECT name FROM sqlite_schema WHERE type = 'view' AND (name LIKE 'chk\\_%' ESCAPE '\\' "
                              "OR name LIKE 'warn\\_%' ESCAPE '\\') ORDER BY name").fetchall():
        cur = db.execute(f'SELECT * FROM "{name}"')
        cols = [d[0] for d in cur.description]
        rows = cur.fetchall()
        out["chk" if name.startswith("chk_") else "warn"][name] = (cols, rows)
    return out


def md_table(cols, rows, limit=None):
    shown = rows if limit is None else rows[:limit]
    esc = lambda v: "" if v is None else str(v).replace("|", "\\|").replace("\n", " ")
    lines = ["| " + " | ".join(cols) + " |", "|" + " :-- |" * len(cols)]
    lines += ["| " + " | ".join(esc(v) for v in r) + " |" for r in shown]
    if limit is not None and len(rows) > limit:
        lines.append(f"\n… and {len(rows) - limit} more.")
    return "\n".join(lines)


def write_report(path, meta, model, db, checks, fatal):
    L = ["# Build report", "",
         "Generated by `tools/build.py`. Git-ignored. Regenerate rather than edit.", "",
         f"- data as of: {meta['data_as_of']}", f"- input digest: `{meta['input_digest'][:16]}…`",
         f"- result: **{'FAIL' if fatal else 'OK'}**" + (f" ({'; '.join(fatal)})" if fatal else ""), ""]
    L += ["## Row counts", "", md_table(["table", "rows"], table_counts(db)), ""]
    # status above evidence, by domain, in full
    cols, rows = checks["chk"].get("chk_status_above_evidence", ([], []))
    if rows:
        detail = db.execute("""
            SELECT c.domain, c.key, c.status, ev.evidence_grade,
                   (SELECT group_concat(s.tier || ':' || cs.stance || ':' || cs.access, ' ')
                      FROM claim_source AS cs JOIN source AS s ON s.source_id = cs.source_id
                     WHERE cs.claim_id = c.claim_id) AS links
            FROM chk_status_above_evidence AS x JOIN claim AS c ON c.key = x.key
            JOIN v_claim_evidence AS ev ON ev.claim_id = c.claim_id ORDER BY c.domain, c.key""").fetchall()
        by = Counter(r[0] for r in detail)
        L += ["## Status above evidence" + ("" if FATAL_STATUS_ABOVE_EVIDENCE else " (reported, not fatal: FATAL_STATUS_ABOVE_EVIDENCE is off)"), "",
              "Links are `tier:stance:access`.", "", md_table(["domain", "count"], sorted(by.items())), "",
              md_table(["domain", "claim", "status", "derived", "links"], detail), ""]
    for name, (cols, rows) in checks["chk"].items():
        if rows and name != "chk_status_above_evidence":
            why = f" (excused: {FIRST_RUN_EXCUSED[name]})" if name in FIRST_RUN_EXCUSED else " (fatal)"
            L += [f"## {name} ({len(rows)}){why}", "", md_table(cols, rows), ""]
            if name == "chk_claim_window_unplaced":
                L += [f"For each: {WINDOW_FIX} on the note (tools/README.md, claim window).", ""]
    stubs = sorted(((model.refs[k], k) for k, e in model.entities.items() if e.get("stub")), key=lambda x: (-x[0], x[1]))
    if stubs:
        L += [f"## Stub entities ({len(stubs)})", "", "Referenced but defined in no entities file. Counted over claims, "
              "attrs and relations.", "",
              md_table(["refs", "entity", "referenced from"],
                       [(n, k, ", ".join(sorted(model.ref_where[k]))[:120]) for n, k in stubs]), ""]
    for name, (cols, rows) in checks["warn"].items():
        if rows and name != "warn_stub_entity":
            L += [f"## {name} ({len(rows)})", "", md_table(cols, rows, 300), ""]
    order = ["Fatal", "Unreadable files", "Rejected rows", "Public keys that vanished without a redirect",
             "Unresolved links in draft guides", "Guide links above the spoiler ceiling", "References to retired keys",
             "Bad claim references", "Spoilery slugs to review", "Reddit URLs to check", "Community posts dated before release",
             "Probable duplicate sources", "Publisher tier conflicts", "Source tier conflicts",
             "Publishers missing from vocab.json", "Source merge conflicts", "Entity merge conflicts",
             "Unknown vocabulary", "Unknown attrs (not loaded)", "Values not understood", "Values kept in the escape hatch",
             "Bad entity references", "Bad source references", "Relations not allowed", "Versions not tied to a patch",
             "Run attribution", "Bad run records"]
    for sec in order + sorted(set(R.sections) - set(order)):
        lines = R.sections.get(sec)
        if lines:
            L += [f"## {sec} ({len(lines)})", ""] + [f"- {x}" for x in lines] + [""]
    if R.counts:
        L += ["## Normalisations applied", ""] + [f"- {n} × {what}" for what, n in sorted(R.counts.items())] + [""]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(L), encoding="utf-8", newline="\n")


def table_counts(db):
    out = []
    for (t,) in db.execute("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY rowid").fetchall():
        out.append((t, db.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]))
    return out


# ---- The prebuilt search index (search engineer, round eight) -------------
# The one hook search owns in this file. After js/kb.js is written (or found
# current by --check), tools/build_index.js builds the search index with
# js/store.js's own builder and writes js/kb-index.js (or, with check, only
# compares it). Without node the file is left alone and the page builds its
# index itself, as it always could. Then tools/build_rank.js writes (or
# compares) js/kb-rank.js, the re-ranker of D-051, from the frozen files in
# tools/rank/; without node it is left as committed. Returns the generated
# files that are not current (with check) or could not be written.
def build_search_index(check):
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        print("WARN: node not found; js/kb-index.js and js/kb-rank.js not " + ("checked" if check else "written")
              + " (the page builds the search index itself)")
        return []
    bad = []
    for script, out in (("build_index.js", "js/kb-index.js"), ("build_rank.js", "js/kb-rank.js")):
        cmd = [node, str(ROOT / "tools" / script)] + (["--check"] if check else [])
        if subprocess.run(cmd, cwd=ROOT).returncode:
            bad.append(out)
    return bad
# ---- end of the search index hook -------------------------------------------


# ---- the edition stamp --------------------------------------------------------
# Two things, so that a reader never runs a page made of two builds and a page
# left open can say when it is old.
#
# 1. Every script and style address in index.html carries the first eight hex
#    digits of that file's own sha1 (`js/ui.js?v=1a2b3c4d`), on the tags and on
#    the `vca-file` meta tags that name the files the page asks for later
#    (js/store.js and js/lab.js read those). A file that changed has a new
#    address, so a browser cannot serve an old copy of it beside a new
#    neighbour; a file that did not change keeps its address and its place in
#    the browser's store.
# 2. edition.json says which edition the site now serves, and index.html
#    carries the same digest in its `vca-edition` meta tag, so a page knows
#    which edition it is (js/app.js compares the two; same origin, nothing
#    stored). `data` is the digest of the authoring files, the one the export
#    carries; `site` is a digest of what a browser is served besides pictures
#    and type: index.html (with the stamps, without its own edition value) and
#    every script and style, the generated ones included.
#
# Carriage returns are dropped before hashing, so a checkout with CRLF line
# ends stamps the same; index.html is rewritten byte for byte but for the
# values, so its own line ends stay as they were. Everything is computed from
# the files on disk, after the others are written. index.html is otherwise
# written by hand: the build touches only these values.
INDEX = ROOT / "index.html"
STAMP_RE = re.compile(rb'((?:src|href|content)=")((?:js|css)/[A-Za-z0-9._-]+\.(?:js|css))(?:\?v=[0-9a-f]{8})?(")')
EDITION_META_RE = re.compile(rb'(<meta name="vca-edition" content=")[0-9a-f]*(")')


def site_files():
    found = [INDEX]
    for folder, suffix in (("css", ".css"), ("js", ".js")):
        found += [p for p in (ROOT / folder).rglob("*" + suffix) if p.is_file()]
    return sorted(found, key=lambda p: p.relative_to(ROOT).as_posix())


def file_stamp(rel):
    p = ROOT / rel
    return hashlib.sha1(p.read_bytes().replace(b"\r", b"")).hexdigest()[:8] if p.is_file() else None


def site_digest(index_bytes):
    h = hashlib.sha1()
    for p in site_files():
        data = EDITION_META_RE.sub(rb"\1\2", index_bytes) if p == INDEX else p.read_bytes()
        h.update(p.relative_to(ROOT).as_posix().encode() + b"\0" + data.replace(b"\r", b"") + b"\0")
    return h.hexdigest()


def edition_now(meta):
    """index.html as the build would write it, and edition.json's text."""
    def one(m):
        stamp = file_stamp(m.group(2).decode("ascii"))
        return m.group(1) + m.group(2) + (b"?v=" + stamp.encode("ascii") if stamp else b"") + m.group(3)
    index = STAMP_RE.sub(one, INDEX.read_bytes())
    digest = site_digest(index)
    index = EDITION_META_RE.sub(lambda m: m.group(1) + digest.encode("ascii") + m.group(2), index)
    text = json.dumps({"generated": "GENERATED by tools/build.py. Never edit by hand",
                       "dataAsOf": meta["data_as_of"], "data": meta["input_digest"], "site": digest},
                      indent=1) + "\n"
    return index, text


def edition_stale(meta):
    index, text = edition_now(meta)
    stale = []
    if INDEX.read_bytes() != index:
        stale.append("index.html (the values the build writes into it: the ?v= stamps and the edition)")
    if not EDITION.exists() or EDITION.read_bytes().replace(b"\r", b"") != text.encode("utf-8"):
        stale.append("edition.json")
    return stale


def write_edition(meta):
    index, text = edition_now(meta)
    if INDEX.read_bytes() != index:
        INDEX.write_bytes(index)
    if not EDITION.exists() or EDITION.read_bytes().replace(b"\r", b"") != text.encode("utf-8"):
        EDITION.write_bytes(text.encode("utf-8"))
# ---- end of the edition stamp -------------------------------------------------


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--check", action="store_true", help="compare with committed generated files; write nothing")
    ap.add_argument("--sqlite", metavar="PATH", help="also write the database to PATH (never commit it)")
    ap.add_argument("--report", metavar="PATH", help=f"markdown report path (default {DEFAULT_REPORT.relative_to(ROOT).as_posix()})")
    args = ap.parse_args(argv)

    prev_keys = read_previous_keys()        # before anything can overwrite js/kb.js
    meta, model, db = build()
    if meta is None:
        for line in R.sections["Fatal"]:
            print("FATAL", line)
        return 1
    checks = run_checks(db)
    # chk_claim_window_unplaced: one line each, saying what to do; and the
    # files' reading (apply_patch's) must be the view's.
    w_rows = sorted(tuple(r) for r in checks["chk"].get("chk_claim_window_unplaced", ([], []))[1])
    for k, mi in w_rows:
        print("WINDOW " + window_unplaced_line(k, mi))
    if w_rows != windows_unplaced_from_files():
        R.add("Fatal", "chk_claim_window_unplaced and tools/build.py windows_unplaced() disagree: "
              f"view only {sorted(set(w_rows) - set(windows_unplaced_from_files()))}, "
              f"files only {sorted(set(windows_unplaced_from_files()) - set(w_rows))}")
    vanished = check_vanished_keys(prev_keys, db)
    fatal = []
    if vanished and FATAL_VANISHED_KEYS:
        fatal.append(f"public keys vanished without a redirect: {vanished}")
    if R.sections.get("Fatal"):
        fatal.append(f"{len(R.sections['Fatal'])} fatal input problem(s)")
    if checks["fk"]:
        fatal.append(f"foreign_key_check: {len(checks['fk'])}")
    if checks["integrity"] != "ok":
        fatal.append(f"integrity_check: {checks['integrity']}")
    for name, (cols, rows) in checks["chk"].items():
        if rows and name not in NONFATAL_CHK_VIEWS:
            fatal.append(f"{name}: {len(rows)}")
    if meta["rejected"] or R.sections.get("Rejected rows"):
        n = len(R.sections.get("Rejected rows", []))
        if FATAL_REJECTED_ROWS:
            fatal.append(f"rejected rows: {n}")

    # stdout summary
    counts = dict(table_counts(db))
    show = ["source", "publisher", "entity", "claim", "claim_source", "claim_entity", "claim_check", "dispute",
            "entity_relation", "missable", "game_version", "tag", "guide", "checklist", "checklist_item",
            "entity_redirect", "claim_redirect"]
    print("rows: " + ", ".join(f"{t} {counts[t]}" for t in show))
    print(f"stubs: {sum(1 for e in model.entities.values() if e.get('stub'))}; "
          f"rejected rows: {len(R.sections.get('Rejected rows', []))}"
          + ("" if FATAL_REJECTED_ROWS else " (not fatal: FATAL_REJECTED_ROWS is off)"))
    above = checks["chk"].get("chk_status_above_evidence", ([], []))[1]
    if above:
        by = Counter(k.split(".")[0] for k, *_ in above)
        print(f"status above evidence: {len(above)}" + ("" if FATAL_STATUS_ABOVE_EVIDENCE else " (not fatal)")
              + ": " + ", ".join(f"{d} {n}" for d, n in sorted(by.items())))
    for name, (cols, rows) in checks["chk"].items():
        if rows and name != "chk_status_above_evidence":
            print(f"CHK {name}: {len(rows)}" + (f" (excused: {FIRST_RUN_EXCUSED[name]})"
                                                 if name in FIRST_RUN_EXCUSED else " FATAL"))
    print("warn: " + ", ".join(f"{n[5:]} {len(r)}" for n, (c, r) in checks["warn"].items() if r))
    other = {s: len(v) for s, v in R.sections.items() if s not in ("Rejected rows",)}
    if other:
        print("findings: " + ", ".join(f"{s} {n}" for s, n in sorted(other.items())))

    kb = export_kb(db, meta)
    schema_js = export_schema(SCHEMA.read_text(encoding="utf-8"))
    report_path = Path(args.report) if args.report else (None if args.check else DEFAULT_REPORT)
    if report_path:
        write_report(report_path, meta, model, db, checks, fatal)
    if args.sqlite:
        out = Path(args.sqlite)
        if out.exists():
            out.unlink()
        db.execute("VACUUM INTO ?", (str(out),))

    if args.check:
        stale = [p.relative_to(ROOT).as_posix() for p, text in ((KB_JS, kb), (SCHEMA_JS, schema_js))
                 if not p.exists() or p.read_bytes() != text.encode("utf-8")]
        if not stale:
            stale += build_search_index(check=True)
        if not stale:
            stale += edition_stale(meta)
        for s in stale:
            print(f"STALE {s}: differs from what the build produces; run python tools/build.py")
        if fatal or stale:
            print("FAIL" + (": " + "; ".join(fatal) if fatal else ""))
            return 1
        print("OK: generated files are current")
        return 0
    if fatal:
        print("FAIL: " + "; ".join(fatal) + ". Generated files not written."
              + (f" See {report_path.relative_to(ROOT).as_posix() if report_path.is_relative_to(ROOT) else report_path}." if report_path else ""))
        return 1
    for p, text in ((KB_JS, kb), (SCHEMA_JS, schema_js)):
        p.parent.mkdir(parents=True, exist_ok=True)
        if not p.exists() or p.read_bytes() != text.encode("utf-8"):
            p.write_bytes(text.encode("utf-8"))
    unbuilt = build_search_index(check=False)
    if unbuilt:
        print("FAIL: " + " and ".join(unbuilt) + " could not be built (tools/build_index.js, tools/build_rank.js)")
        return 1
    write_edition(meta)
    print(f"OK: wrote js/kb.js ({len(kb.encode('utf-8')) / 1e6:.2f} MB), js/kb-schema.js, edition.json, the stamps in index.html"
          + (f"; report {report_path.relative_to(ROOT).as_posix() if report_path.is_relative_to(ROOT) else report_path}" if report_path else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
