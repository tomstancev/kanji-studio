# Work summary: Kanji Practice Worksheet Generator

*Completed 2026-12-10. See `README.md` for full documentation.*

## What was built

A browser app (plus a command-line tool) that turns **4 kanji pairs** and a **difficulty level** into
a one-page A4 PDF worksheet in the layout of `File1.pdf` / `File2.pdf`.

- **Start:** `npm start`, which opens http://127.0.0.1:8000/. Only Node.js is needed: no installs, and
  it works offline.
- **Inputs:** 4 pairs, given as two kanji (`日・月`), a word (`仕事`) or a kanji with its kana ending
  (`好き`, `食べ`, `寒い`, as in File1). Invalid input is explained under the field.
- **Difficulty:** Easy (N5, the default), Intermediate (N4–N3), Advanced (N2–N1). Changing it
  regenerates the PDF and preview in about 0.4 s.
- **Each card:** title with reading and meaning; stroke count and on/kun readings with meanings
  for each kanji; **2 example sentences with furigana and English**; a 14 × 4 grid of 10 mm cells
  holding stroke order (numbered, with direction arrows), trace characters and blank practice
  columns, in File1's order.
- **Preview:** the preview *is* the exported PDF, rendered with PDF.js. **Download PDF** saves
  exactly what you see.
- `samples/` holds 5 finished worksheets (PDF + PNG), including File1's own pairs
  `仕事 好き 食べ 寒い`.

## Verification (all passing)

| Check | Result |
|---|---|
| Exported PDF, checked in the app after every change | page 210.00 × 297.00 mm, 224 cells of 10.000 × 10.000 mm, pitch 10 mm, PrintScaling None |
| Independent check with PyMuPDF (`tools/verify_pdf.py`) on all samples | vector cells 10.000 mm. **Rasterised at 1200 dpi** (as a printer would): cell 10.001 mm, row pitch 9.998–10.002 mm (±0.1 pixel). Fonts embedded, all 8 kanji, furigana and translations present |
| Engine tests (`npm test`; also run with 330 sheets) | fixed cases + random jōyō sets at all 3 levels: no overflow, 2 examples with the kanji per card, complete stroke order, File1 column order |
| Browser UI test in headless Chromium (`tools/ui_test.mjs`) | 15/15: load, edit, kana pairs, difficulty switch, error handling, download, zoom, no console errors |

## Deliberate differences from File1

File1 is 209.89 × 297.01 mm with 10.054 mm cells and about 2 mm margins. The output here is
**exact A4 with exact 10.000 mm cells and 6.6 mm margins**, so nothing falls in a printer's
unprintable edge. The example text uses an embedded font: File1's isn't embedded and renders
garbled in some viewers. Furigana were added, as the spec requires. The README lists all
differences.

## Known limitations

- Example sentences come from the Tatoeba corpus and are graded by an automatic JLPT-based
  score. They read naturally in the samples, but they are not hand-picked. The tokenizer
  occasionally puts a phrase space in an odd place, e.g. 日焼け 止め塗って.
- For rare kanji (e.g. 勅, 璽) the corpus has no sentence, so the example is a dictionary word
  with furigana and an English gloss instead (勅令 *edict*). This happened for 2.5 % of examples
  across 330 random jōyō worksheets. Kanji with no word at all show their reading and meaning.
  The app lists every such case.
- Only kanji with KanjiVG stroke-order data are accepted (6,417, including all 2,136 jōyō).
- Tested in Chromium-based browsers. Firefox and Safari were not tested, although the libraries
  used support them.
- The PDF is exact, but the printout is only 10 mm per cell when printed at **100 % / Actual
  size**. The app's "How to print" panel explains this.

## Housekeeping

- Temporary build files were removed.
- `.venv/` (Python tools, ~590 MB) and `tools/.sources/` (downloaded datasets, ~70 MB) are kept
  only for rebuilding data and for `verify_pdf.py`. Both can be deleted safely; the README
  explains how to recreate them.
- As requested, the computer was scheduled to power off after this work was finished.

## Update 2026-12-23: changes from `changes.txt`

- **Own example sentences:** create, edit, save and delete them (with furigana, `図書館[としょかん]`
  syntax and *Suggest furigana*). Choose them per example on each card, or *Edit a copy* of an
  automatic one. Automatic examples remain the default.
- **Furigana switch** for the example sentences, applied immediately.
- **Checkmarks:** tick boxes before the sentence and/or the translation (each can be turned on or
  off). Each example has independent *done* checkboxes, which print a check mark. All of this is
  saved between sessions.
- **Words of 3–4 characters** (図書館, 誕生日, 一生懸命, 食べ物, 人々) with their own reading,
  meaning and whole-word example sentences (17,436 words).
- **QA:**
  - 62,614 checks over the 1,000 most frequent kanji and common 1–4-character words: all pass;
  - `npm test`: 247 worksheets pass;
  - UI test: 43/43;
  - all 7 samples verified at 10.000 mm.

  11 bugs were found and fixed, including about 270 data sentences with wrong furigana. See
  **`QA_REPORT.md`**.
