#!/usr/bin/env python3
"""Vice City Almanac: the gate.

Run from the repository root before every push:

    python tools/check.py --quick     the push check: everything but the question bank
    python tools/check.py             the full gate, question bank included

The site is worked on live (decision D-095): a push needs the quick check.
The full gate takes over an hour, nearly all of it the question bank, and is
run afterwards on the pushed commit, in a copy, so the next change is not
held up; what it finds is fixed in the next push.

It runs, in order:

  1. the database build in check mode (schema integrity, every chk_ view,
     generated files up to date with data/);
  2. a syntax check of every script, then the route smoke test and spoiler
     leak hunt (tools/smoke.js). These two need Node; without it they are
     skipped and the gate says so;
  3. house-rule lints over the tracked source: no third-party requests, no
     inline handlers, no storage wipes, nothing personal, scripts loaded in
     the contract's order, font files present, used and licensed.

Exit code 0 only if everything that ran passed. Standard library only.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SCRIPT_ORDER = [
    "js/kb.js", "js/store.js", "js/profile.js", "js/ui.js", "js/views-home.js",
    "js/views-play.js", "js/views-ref.js", "js/views-search.js", "js/views-know.js", "js/lab.js", "js/app.js",
]

# External addresses the source may mention, and where.
ALLOWED_URLS = [
    (re.compile(r"^https://github\.com/samurairacy/vice-city-almanac"), None),
    (re.compile(r"^https://samurairacy\.github\.io/vice-city-almanac"), None),
    (re.compile(r"^http://www\.w3\.org/"), None),                      # XML namespaces
    (re.compile(r"^https://cdnjs\.cloudflare\.com/ajax/libs/sql\.js/"), "js/lab.js"),
    (re.compile(r"^https?://(localhost|127\.0\.0\.1)"), None),
]

problems: list[str] = []
notices: list[str] = []

# --quick: the push check. Everything but the question bank (decision D-095).
QUICK = "--quick" in sys.argv[1:]


# The smoke run is split across processes (tools/smoke.js --shard i/n): each
# unit (a position's setup, a route at a position, a case) runs in one of
# them, and --merge joins them into the report one process would print.
# --smoke-shards N sets how many (1: one process, as before); the default is
# the cores less two, at most six. --write-smoke-costs writes this run's
# seconds per unit to tools/smoke-costs.json, which the split is made by.
WRITE_COSTS = "--write-smoke-costs" in sys.argv[1:]
def smoke_shards() -> int:
    args = sys.argv[1:]
    if "--smoke-shards" in args:
        i = args.index("--smoke-shards")
        try:
            return max(1, int(args[i + 1]))
        except (IndexError, ValueError):
            sys.exit("check: --smoke-shards wants a number")
    return max(1, min(6, (os.cpu_count() or 2) - 2))


def problem(msg: str) -> None:
    problems.append(msg)


def tracked_files() -> list[Path]:
    """Files git knows about, or would if added (untracked but not ignored)."""
    try:
        out = subprocess.run(
            ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
            cwd=ROOT, capture_output=True, text=True, check=True,
        ).stdout
        return [ROOT / line for line in out.splitlines() if line.strip()]
    except (OSError, subprocess.CalledProcessError):
        notices.append("git not available: linting every file outside docs/")
        return [p for p in ROOT.rglob("*") if p.is_file() and "docs" not in p.relative_to(ROOT).parts
                and ".git" not in p.relative_to(ROOT).parts]


def rel(p: Path) -> str:
    return p.relative_to(ROOT).as_posix()


def read(p: Path) -> str:
    try:
        return p.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return ""


# --------------------------------------------------------------------------
# 1. The build
# --------------------------------------------------------------------------

def check_build() -> None:
    build = ROOT / "tools" / "build.py"
    if not build.exists():
        problem("tools/build.py is missing")
        return
    r = subprocess.run([sys.executable, str(build), "--check"], cwd=ROOT, capture_output=True, text=True)
    tail = "\n".join((r.stdout + r.stderr).strip().splitlines()[-25:])
    if r.returncode != 0:
        problem("build --check failed:\n" + tail)
    else:
        print("build: ok")
        for line in (r.stdout or "").splitlines():
            if re.search(r"\b(warn|stub|claims|entities|sources)\b", line, re.I) and len(line) < 160:
                print("  " + line.strip())


# --------------------------------------------------------------------------
# 2. Scripts: syntax, routes, spoiler leaks
# --------------------------------------------------------------------------

def check_scripts() -> None:
    node = shutil.which("node")
    if not node:
        notices.append("Node is not installed: script syntax, route smoke test and spoiler leak hunt were SKIPPED")
        return
    for p in sorted((ROOT / "js").glob("*.js")) + [ROOT / "tools" / "smoke.js"]:
        r = subprocess.run([node, "--check", str(p)], cwd=ROOT, capture_output=True, text=True)
        if r.returncode != 0:
            problem("syntax error in " + rel(p) + ":\n" + (r.stderr or r.stdout).strip()[:600])
    run_smoke(node)
    if QUICK:
        notices.append("quick check: the question bank was NOT asked; run the full gate on this commit afterwards")
        return
    check_questions(node)


def run_smoke(node: str) -> None:
    smoke = str(ROOT / "tools" / "smoke.js")
    n = smoke_shards()
    costs = ["--write-costs", str(ROOT / "tools" / "smoke-costs.json")] if WRITE_COSTS else []
    if n == 1:
        r = subprocess.run([node, smoke] + costs, cwd=ROOT, capture_output=True, text=True)
        out = (r.stdout + r.stderr).strip()
        if r.returncode != 0:
            problem("smoke test failed:\n" + "\n".join(out.splitlines()[-40:]))
        else:
            print(out.splitlines()[0] if out else "smoke: ok")
            print("smoke: ok")
        return
    with tempfile.TemporaryDirectory(prefix="vca-smoke-") as tmp:
        files = [str(Path(tmp) / ("shard-%d.json" % i)) for i in range(1, n + 1)]
        procs = [subprocess.Popen([node, smoke, "--shard", "%d/%d" % (i, n), "--out", files[i - 1]], cwd=ROOT,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) for i in range(1, n + 1)]
        outs = [p.communicate()[0].strip() for p in procs]
        broken = [i for i, p in enumerate(procs, 1) if p.returncode != 0]
        if broken:
            problem("smoke shard(s) %s of %d did not finish:\n" % (", ".join(map(str, broken)), n)
                    + "\n".join("\n".join(outs[i - 1].splitlines()[-15:]) for i in broken))
            return
        r = subprocess.run([node, smoke, "--merge"] + files + costs, cwd=ROOT, capture_output=True, text=True)
    out = (r.stdout + r.stderr).strip()
    lines = out.splitlines()
    # Each shard says how many pages it rendered; they must add up to the
    # merged run's count, the first line of its report.
    each = [int(m.group(1)) for o in outs for m in [re.search(r" (\d+) renders", o)] if m]
    total = re.search(r" (\d+) renders$", lines[0]) if lines else None
    if len(each) != n or not total or sum(each) != int(total.group(1)):
        problem("smoke shards do not add up: %s renders in %d shard(s), %s in the merged report"
                % (" + ".join(map(str, each)) or "none", n, total.group(1) if total else "no count"))
    if r.returncode != 0:
        problem("smoke test failed:\n" + "\n".join(lines[-40:]))
    else:
        print(lines[0] if lines else "smoke: ok")
        for line in lines:
            if line.startswith(("smoke: shard times", "smoke: costs")):
                print(line)
        print("smoke: ok (%d shards: %s renders)" % (n, " + ".join(map(str, each))))


# The question harness (decision D-040): the seed bank, asked the way the
# search page asks, at four reader positions. Below a floor the gate fails.
ASK_FLOOR_MAIN = 90        # % of main phrasings answered in the first three results
ASK_FLOOR_VARIANTS = 80    # % of reader-worded variants
# A search page that prints a held-back name inside an address. Known and
# being fixed (decision D-041, names in addresses); fatal once that lands.
ASK_LEAKS_FATAL = True


def check_questions(node: str) -> None:
    ask = ROOT / "tools" / "ask.js"
    if not ask.exists():
        problem("tools/ask.js is missing: the question bank was not asked")
        return
    r = subprocess.run([node, str(ask), "--seed", "--no-write", "--positions", "std",
                        "--floor", str(ASK_FLOOR_MAIN), "--variant-floor", str(ASK_FLOOR_VARIANTS)],
                       cwd=ROOT, capture_output=True, text=True)
    lines = (r.stdout + r.stderr).strip().splitlines()
    summary = [x.strip() for x in lines if x.startswith(("main phrasing", "variants"))]
    below = [x for x in lines if "below the floor" in x]
    leaks = [x for x in lines if "print a name the reader may not see" in x]
    warnings = [x for x in lines if x.startswith("ask: warning")]
    off_page = [x for x in lines if x.startswith("ask: page check") and "not on the page" in x]
    if not summary:
        problem("question harness did not run:\n" + "\n".join(lines[-15:]))
        return
    for x in summary:
        print("questions: " + " ".join(x.split()))
    for x in below:
        problem("question bank: " + x.replace("ask: ", ""))
    for x in warnings:
        problem("question bank: " + x.replace("ask: warning: ", ""))
    if leaks:
        msg = leaks[0].replace("ask: ", "") + " (held names inside addresses)"
        if ASK_LEAKS_FATAL:
            problem("question bank: " + msg + ":\n" + "\n".join(x for x in lines if x.strip().startswith("LEAK"))[:1500])
        else:
            notices.append("question bank: " + msg + "; not yet fatal, see ASK_LEAKS_FATAL in tools/check.py")
    # The page holds what the store found (ask's page check): an answer the
    # store puts in the first three must be on the page the reader sees.
    # Each bank prints its OFF PAGE lines just before its own summary line.
    start = 0
    for i, x in enumerate(lines):
        if x.startswith("ask: page check"):
            if "not on the page" in x:
                own = [y for y in lines[start:i] if y.strip().startswith("OFF PAGE")]
                problem("question bank: " + x.replace("ask: ", "") + ":\n" + "\n".join(own)[:1500])
            start = i + 1
    if r.returncode != 0 and not below and not leaks and not off_page:
        problem("question harness failed:\n" + "\n".join(lines[-15:]))
    check_questions_own(node, ask)


# The same seed bank once more, each question at its own position (not
# started, limit 0 and the rest that std does not reach): a reader the std
# run never is. Only its leak hunt and its page check fail the gate; its pass
# rates are printed, not held to the floor, which was set at std.
def check_questions_own(node: str, ask: Path) -> None:
    r = subprocess.run([node, str(ask), "--seed", "--no-write", "--positions", "own"],
                       cwd=ROOT, capture_output=True, text=True)
    lines = (r.stdout + r.stderr).strip().splitlines()
    summary = [x.strip() for x in lines if x.startswith(("main phrasing", "variants"))]
    if not summary:
        problem("question harness (own positions) did not run:\n" + "\n".join(lines[-15:]))
        return
    for x in summary:
        print("questions (own positions): " + " ".join(x.split()))
    leaks = [x for x in lines if "print a name the reader may not see" in x]
    if leaks:
        problem("question bank (own positions): " + leaks[0].replace("ask: ", "") + ":\n" +
                "\n".join(x for x in lines if x.strip().startswith("LEAK"))[:1500])
    start, off_page = 0, False
    for i, x in enumerate(lines):
        if x.startswith("ask: page check"):
            if "not on the page" in x:
                off_page = True
                own = [y for y in lines[start:i] if y.strip().startswith("OFF PAGE")]
                problem("question bank (own positions): " + x.replace("ask: ", "") + ":\n" + "\n".join(own)[:1500])
            start = i + 1
    if r.returncode != 0 and not leaks and not off_page:
        problem("question harness (own positions) failed:\n" + "\n".join(lines[-15:]))


# --------------------------------------------------------------------------
# 3. House rules
# --------------------------------------------------------------------------

URL_RE = re.compile(r"""https?://[^\s"'<>)\\`]+""")
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
LOCAL_PATH_RE = re.compile(r"(?i)\b[a-z]:\\users\\|/users/[a-z0-9._-]+/|/home/[a-z0-9._-]+/")


def url_allowed(url: str, where: str) -> bool:
    for pattern, only_in in ALLOWED_URLS:
        if pattern.match(url) and (only_in is None or only_in == where):
            return True
    return False


def check_house_rules() -> None:
    files = tracked_files()
    site = [p for p in files if rel(p) == "index.html" or rel(p).startswith(("css/", "js/"))]
    generated = {"js/kb.js", "js/kb-schema.js", "js/kb-rank.js"}

    # The site itself makes no third-party requests.
    for p in site:
        name = rel(p)
        if name in generated:
            continue  # data: source URLs are content, not requests
        text = read(p)
        for m in URL_RE.finditer(text):
            url = m.group(0).rstrip(".,;")
            if not url_allowed(url, name):
                line = text.count("\n", 0, m.start()) + 1
                problem(f"{name}:{line}: external address in site code: {url}")
        for needle, why in [
            ("localStorage.clear(", "never clear storage: the host is shared with other projects"),
            ("sessionStorage.clear(", "never clear storage"),
            ("document.write(", "document.write is not used"),
            ("fonts.googleapis", "no third-party fonts (decisions D-031, D-039)"),
            ("fonts.gstatic", "no third-party fonts (decisions D-031, D-039)"),
            ("google-analytics", "no analytics"),
            ("googletagmanager", "no analytics"),
        ]:
            if needle in text:
                line = text.count("\n", 0, text.index(needle)) + 1
                problem(f"{name}:{line}: {needle} — {why}")

    index = ROOT / "index.html"
    if index.exists():
        html = read(index)
        # Inline handlers. Ignore the contents of <script> blocks and of the SVG sprite's text.
        body = re.sub(r"<script\b[^>]*>.*?</script>", "", html, flags=re.S | re.I)
        for m in re.finditer(r"<[^>]+\son[a-z]+\s*=", body, flags=re.I):
            line = html.count("\n", 0, html.find(m.group(0))) + 1
            problem(f"index.html:{line}: inline event handler")
        srcs = [s.split("?")[0] for s in re.findall(r'<script\b[^>]*\bsrc="([^"]+)"', html)]
        if srcs != SCRIPT_ORDER:
            problem("index.html: scripts are not the contract's list in the contract's order.\n"
                    f"  expected {SCRIPT_ORDER}\n  found    {srcs}")
        for s in srcs:
            if not (ROOT / s).exists():
                problem(f"index.html: script does not exist: {s}")
        for href in re.findall(r'<link\b[^>]*\bhref="([^"]+)"', html):
            if href.startswith(("http:", "https:", "//")):
                problem(f"index.html: external stylesheet or link: {href}")
        if 'name="viewport"' not in html:
            problem("index.html: no viewport meta tag")
    else:
        problem("index.html is missing")

    # Self-hosted fonts (decision D-039): every file the stylesheet or the
    # page head names exists, every font file is used, every family has its
    # licence text beside it, and a preloaded file is one the stylesheet uses.
    css = read(ROOT / "css" / "app.css")
    css_code = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    css_fonts = set()
    for m in re.finditer(r"""url\(\s*["']?([^"')]+)["']?\s*\)""", css_code):
        target = m.group(1).strip()
        if target.startswith(("data:", "#")):
            continue
        resolved = (ROOT / "css" / target.split("?")[0].split("#")[0]).resolve()
        if not resolved.is_file():
            problem(f"css/app.css: url() names a file that does not exist: {target}")
        elif resolved.suffix == ".woff2":
            css_fonts.add(resolved.name)
    fonts_dir = ROOT / "assets" / "fonts"
    on_disk = {p.name for p in fonts_dir.glob("*.woff2")} if fonts_dir.is_dir() else set()
    for name in sorted(on_disk - css_fonts):
        problem(f"assets/fonts/{name}: a font file no @font-face rule uses")
    for name in sorted(on_disk):
        family = re.sub(r"(-Italic)?-(latin|latin-ext)$", "", name[:-len(".woff2")])
        if not (fonts_dir / f"OFL-{family}.txt").is_file():
            problem(f"assets/fonts/{name}: no licence text beside it (expected OFL-{family}.txt)")
    if index.exists():
        for tag in re.findall(r"<link\b[^>]*\brel=\"preload\"[^>]*>", read(index)):
            href = re.search(r'\bhref="([^"]+)"', tag)
            if not href:
                continue
            name = href.group(1)
            if not (ROOT / name).is_file():
                problem(f"index.html: preloads a file that does not exist: {name}")
            elif name.endswith(".woff2"):
                if Path(name).name not in css_fonts:
                    problem(f"index.html: preloads a font the stylesheet does not use: {name}")
                if "crossorigin" not in tag:
                    problem(f"index.html: a font preload needs the crossorigin attribute: {name}")

    # Views do not filter by spoiler on their own: the rule lives in profile.js.
    for p in site:
        name = rel(p)
        if not re.match(r"js/(views-.*|lab)\.js$", name):
            continue
        text = read(p)
        for m in re.finditer(r"\.spoiler\s*(?:<=?|>=?)\s*[\w.()]*ceiling|ceiling\s*(?:<=?|>=?)\s*[\w.]*\.spoiler", text):
            line = text.count("\n", 0, m.start()) + 1
            problem(f"{name}:{line}: compares a spoiler grade to the ceiling (use VCA.vis)")
        for m in re.finditer(r"\.innerHTML\s*=", text):
            line = text.count("\n", 0, m.start()) + 1
            notices.append(f"{name}:{line}: sets innerHTML directly (allowed in after() hooks; make sure the string came from VCA.ui)")

    # Nothing personal in tracked files.
    text_ext = {".html", ".css", ".js", ".py", ".md", ".json", ".sql", ".yml", ".yaml", ".txt", ""}
    for p in files:
        name = rel(p)
        if p.suffix.lower() not in text_ext or name in generated:
            continue
        text = read(p)
        if name.startswith("data/"):
            # Authoring data holds source URLs and author handles; only local paths matter here.
            m = LOCAL_PATH_RE.search(text)
            if m:
                problem(f"{name}: local filesystem path: {m.group(0)}")
            continue
        m = LOCAL_PATH_RE.search(text)
        if m and name != "tools/check.py":
            line = text.count("\n", 0, m.start()) + 1
            problem(f"{name}:{line}: local filesystem path: {m.group(0)}")
        for m in EMAIL_RE.finditer(text):
            addr = m.group(0)
            if addr.endswith(("users.noreply.github.com", "noreply.github.com", "example.com", "example.org")):
                continue
            if "@" in addr and re.search(r"@(media|font-face|import|keyframes|supports|charset|page|layer)\b", "@" + addr.split("@", 1)[1]):
                continue
            line = text.count("\n", 0, m.start()) + 1
            problem(f"{name}:{line}: an email address in a tracked file: {addr}")

    # Generated files say they are generated.
    for g in sorted(generated):
        p = ROOT / g
        if p.exists():
            head = p.read_text(encoding="utf-8", errors="replace")[:200]
            if "GENERATED" not in head:
                problem(f"{g}: missing the GENERATED header (was it edited by hand?)")
        else:
            problem(f"{g} is missing: run python tools/build.py")

    for required in ["README.md", "CLAUDE.md", "DECISIONS.md", ".nojekyll", "css/app.css", "db/schema.sql"]:
        if not (ROOT / required).exists():
            problem(f"{required} is missing")


def main() -> int:
    print("Vice City Almanac: gate")
    check_build()
    check_scripts()
    check_house_rules()
    for n in notices:
        print("note: " + n)
    if problems:
        print()
        for p in problems:
            print("FAIL " + p)
        print(f"\ngate: {len(problems)} problem(s)")
        return 1
    print("gate: ok (quick: build, scripts, leak hunt, house rules)" if QUICK else "gate: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
