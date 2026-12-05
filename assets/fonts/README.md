# Fonts

The Almanac's four type families, served from this folder so that no reader's
browser asks a third party for a font (decision D-039 in `DECISIONS.md`).

| Family | Role | Files | Weights | Licence |
| :-- | :-- | :-- | :-- | :-- |
| Fraunces | headings, figures | `Fraunces-*.woff2`, `Fraunces-Italic-*.woff2` | 500–800, italic 500–700 | `OFL-Fraunces.txt` |
| Atkinson Hyperlegible Next | reading text | `AtkinsonHyperlegibleNext-*.woff2`, `…-Italic-*.woff2` | 400–700, both styles | `OFL-AtkinsonHyperlegibleNext.txt` |
| Atkinson Hyperlegible Mono | dates, data, code | `AtkinsonHyperlegibleMono-*.woff2` | 400–600 | `OFL-AtkinsonHyperlegibleMono.txt` |
| Big Shoulders | small signage plates | `BigShoulders-*.woff2` | 700–800 | `OFL-BigShoulders.txt` |

All four are published under the SIL Open Font License 1.1, which allows
redistribution with the licence text alongside. The files are unmodified.

## Where they came from

Fetched on 2026-12-06 from Google Fonts, which serves each family as
variable-font files cut to the requested weights and split by script. Each
face is kept in two files: `-latin` and `-latin-ext`. The stylesheet gives
each its `unicode-range`, so a browser fetches the extended file only when a
page holds a character from that range.

Versions at the time: Fraunces v38, Atkinson Hyperlegible Next v7, Atkinson
Hyperlegible Mono v8, Big Shoulders v4. The licence texts are the `OFL.txt`
files from the `google/fonts` repository on GitHub.

## Changing them

- The `@font-face` rules are in `css/app.css`, section 0. `index.html`
  preloads two of the files; those addresses must match the stylesheet's.
- A new weight or style means a new file from the same place, cut to the
  range the page uses, with a matching `@font-face` rule.
- A new family needs its licence text here too. `tools/check.py` fails if
  the stylesheet names a file that is missing, if a font file here is not
  used, or if a family has no licence beside it.
- Only open-licence fonts. Nothing is ever loaded from a font service.
