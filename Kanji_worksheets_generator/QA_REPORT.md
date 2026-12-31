# QA report: changes from `changes.txt`

*2026-12-23. Every number below is from the final code and data, rerun after the last fix.*

## Summary

| Test suite | Command | Result |
|---|---|---|
| Engine regression tests (fixed, edge-case and random sets, 5 option combinations) | `npm test` | **ALL CHECKS PASSED**: 247 worksheets, 1,976 examples |
| QA of the 1,000 most frequent kanji and common 1-, 2-, 3- and 4-character words | `node tools/qa.mjs` | **62,614 / 62,614 checks passed, 0 failed**: 3,076 worksheets, 24,608 examples |
| Data QA against the original sources (KANJIDIC2, JMdict, Tatoeba) | `.venv/bin/python tools/qa_data.py` | **0 errors**; 1 remark (see below) |
| Browser UI test (headless Chromium, the real app) | `node tools/ui_test.mjs` | **43 / 43 passed**, no console errors |
| Independent PDF check with PyMuPDF, including a 1200 dpi raster measurement | `.venv/bin/python tools/verify_pdf.py samples/*.pdf` | **7 / 7 PASS**: 224 cells of 10.000 × 10.000 mm on every sheet |

**Tests failed at the end: 0.** Along the way the QA found 11 bugs, all fixed (listed below). Two were in the
original app and its data; nine were in the new code and were caught before delivery.
Detailed results are in `tools/qa/engine-report.json` and `tools/qa/data-report.json`.

## What was implemented

1. **Example sentences.** Automatic examples work as before. New **My sentences** section: create,
   edit, save and delete your own sentences (Japanese with furigana + English). On each card, each
   example has a menu: *Automatic example*, any of your sentences that contain a kanji of that
   card, or *Write a new sentence…*. **Edit a copy** turns an automatic example into one of your own.
   Furigana syntax: `図書館[としょかん]で 本[ほん]を 読[よ]みます。`. **Suggest furigana** fills in
   likely readings. Deleting asks for confirmation. Everything is saved in the browser.
2. **Furigana switch.** The *Show furigana on the example sentences* checkbox updates the worksheet
   and the example list immediately, and is saved.
3. **Checkmarks.** *Checkmarks — show a tick box before each:* ☑ Example sentence ☑ Translation
   (each can be turned on or off). Every example has two independent checkboxes in the app,
   *Sentence done* and *Translation done*. A ticked one prints a check mark inside its box on the
   PDF. Settings and tick states are saved between sessions.
4. **Words of 3+ kanji.** A pair can now hold 1–4 characters: 図書館, 誕生日, 一生懸命, 食べ物, 人々. A
   dictionary word gets its reading and meaning as the card title (図書館（としょかん）library) and
   examples that use the whole word. Typing 図・書・館 still shows the three kanji separately. Word
   data: 17,436 words of 2–4 characters, 11,239 with example sentences.
5. **QA:** this report.

Existing design and behaviour are unchanged. The new sections sit below the Download button,
so the original controls keep their place. The 10 × 10 mm grid is untouched and verified on
every generated sheet.

## What the QA covered (`tools/qa.mjs`)

| Group | Checks | Result |
|---|---|---|
| 1,000 most frequent kanji, one per card, at all 3 levels and 4 option combinations | 11,346 | pass |
| The same kanji as separated pairs (日・月) | 375 | pass |
| Three kanji typed separately (図・書・館) | 75 | pass |
| 500 one-kanji words (日 ひ, 山 やま) | 375 | pass |
| 1,000 two-kanji words (仕事, 学校) | 18,483 | pass |
| 500 three-kanji words (図書館, 誕生日) | 8,968 | pass |
| 150 four-kanji words (一生懸命) | 2,634 | pass |
| 300 words with kana (食べ物, 新しい, お茶) | 5,223 | pass |
| 40 words with 々 (人々, 時々) | 639 | pass |
| Pair input parsing (1–4 characters, separators, error messages) | 16 | pass |
| Own sentences: furigana syntax | 17 | pass |
| Own sentences: "Edit a copy" of every example keeps text and furigana | 13,661 | pass |
| Own sentences: suggested furigana vs. reviewed Tatoeba furigana | 767 | pass |
| Own sentences on the worksheet (choice, bold word, fit, fallback when too long) | 18 | pass |
| Checkmarks: tick boxes and printed ticks | 13 | pass |
| Furigana switch | 4 | pass |

On every worksheet the checks include:
- the exact geometry (224 cells of 10 mm);
- the title, reading and meaning, and the info row for every kanji;
- 2 examples that contain the card's kanji, with all furigana in kana;
- no furigana in the PDF when furigana are off;
- tick boxes only where turned on;
- stroke order and trace cells.

On word cards they also check that the furigana over the word spell its dictionary reading.

**Readings, translations and sentences** (`tools/qa_data.py`, 1,000 kanji and 1,990 words):
- Every kanji reading and stroke count matches KANJIDIC2 (8,245 compounds checked against JMdict).
- All 15,265 kanji examples and 16,656 word examples are checked against Tatoeba:
  - the Japanese text is exactly Tatoeba's;
  - all 31,921 English translations are linked translations of that sentence;
  - all 144,571 furigana units equal Tatoeba's transcription and are plausible readings of their kanji.
- The 1 remark: one English translation is written as a headline ("Researchers Identify New Receptor
  Complex in Brain", for 研究者). It is a correct translation, so it was kept.

**Measured quality:**
- Kanji examples at the chosen difficulty level: 100 %.
- Word cards whose examples use the whole word:

  | Word type | Share |
  |---|---|
  | 2 kanji | 97.3 % |
  | 3 kanji | 91.7 % |
  | 4 kanji | 86.8 % |
  | with kana | 86.5 % |
  | with 々 | 70.0 % |

  The rest are words with fewer distinct sentences in the corpus than examples needed. The check
  now fails whenever 2 distinct sentences that fit were available but not used.
- Suggested furigana: 90.1 % of sentences fully right, 94.6 % of readings right.

## Bugs found and fixed

| # | Bug | In | Found by | Fix |
|---|---|---|---|---|
| 1 | About 270 Tatoeba sentences have wrong furigana (預 read あづ, 授 さづ, 水 ず, 古 いにしえ, the typo 開らける…). 48 of them were already being printed on worksheets. | original data | data QA | The data build now checks every reading against KANJIDIC/JMdict and drops implausible sentences (`tools/qa/furigana-dropped.json`). 舛 and 偲 lost their only sentences and now show a dictionary word instead. |
| 2 | The data build was not reproducible: homographs were ordered through a Python `set`, so 22 kanji records changed from build to build. | original build | rebuild comparison | Fixed order. Two builds with different hash seeds now give identical files. |
| 3 | Words split by the tokenizer (一生 懸命) were broken by a phrase space on the worksheet. | new | engine tests | The phrase spaces inside a word are removed. |
| 4 | Bold markup could close after a space, so the bold word was shifted. | new | engine tests | Bold now ends before the space. |
| 5 | Word cards often showed examples without the word although sentences with it existed (389 QA failures). | new | QA (words) | Word cards look for whole-word sentences first: at the chosen level, then at another level. |
| 6 | Word cards could show the word with another reading: 二十 read にじゅう on a 二十（はたち）card, 二十日 はつか, 如何 いか instead of いかが. | new | QA (words) | Such sentences are never used on that word's card. |
| 7 | The translation of your own sentence was silently cut with "…" when the line was too long. | new | QA (own sentences) | Your sentences are used whole or not at all. The editor refuses a sentence + translation that cannot fit; an older one that no longer fits shows a note and the automatic example. |
| 8 | With translation tick boxes on, the "—" before the English disappeared. | new | PyMuPDF check | Layout is now "— ☐ English", consistent with the sentence box. |
| 9 | Suggested furigana gave the on reading for conjugated verbs and adjectives: 会い かい, 行か ぎょう, 長く おさ, 来て らい. | new | QA (suggestions) | Conjugation-aware okurigana matching (godan, ichidan, い-adjectives, irregular 来る). |
| 10 | Suggested furigana read 今日は as こんにち + は (the greeting こんにちは). | new | QA (suggestions) | Words of kanji only are looked up before words with kana. |
| 11 | The settings panel could not be scrolled once it was taller than the window. | new (taller panel) | UI review | The panel scrolls on its own (on phones the page scrolls as before). |

Test-side corrections, which were not app bugs:
- The furigana-suggestion accuracy metric reported 41 % because it compared differently split
  units; it now compares the smallest spans both sides agree on.
- QA checks were too strict about glosses with parentheses, jukujikun readings and 金持 written 金持ち.
- QA counted near-identical sentences as distinct.
- KANJIDIC lists two stroke counts for 巨 and 離; the QA now accepts both.
- A "too long" test sentence actually fitted.
- The UI test still expected the old 2-character limit.

## Notes and known limitations (not failures)

- **Separated triples (図・書・館)** have 2 example lines for 3 kanji. Sentences containing a kanji
  not yet shown are preferred. 68 % of the kanji appear in an example; a separate line would change
  the card layout.
- **3-character words** have a 3-cell trace column, so its 4th cell stays empty.
- **Suggested furigana** are suggestions. About 1 sentence in 10 needs a correction, typically a
  kanji after a word (三年前 gets ぜん instead of まえ). The preview shows them before saving.
- On a word card, a whole-word sentence from another level is preferred to a same-level sentence
  without the word. This happened 4 times in 1,976 examples in `npm test`.
- Run `tools/ui_test.mjs` without overriding `TMPDIR` to a project folder: Chromium did not start
  with it set that way.

## Files

- **New:**
  - `js/custom-sentences.js` (own sentences, furigana syntax, suggestions);
  - `tools/qa.mjs`, `tools/qa_data.py`, `tools/furigana_check.py`, `tools/sheet-checks.mjs`;
  - `data/w/` (word data);
  - two new samples in `samples/`: 3-kanji words with tick boxes, and furigana off.
- **Changed:**
  - `index.html`, `css/app.css`, `js/app.js`, `js/worksheet.js`, `js/kanji-db.js`;
  - `tools/build_data.py`, `tools/test.mjs`, `tools/ui_test.mjs`, `tools/generate.mjs`,
    `tools/make_samples.sh`, `tools/verify_pdf.py`;
  - `README.md`, `data/`.
- **Backup** of everything before the changes: `.backup-before-changes-2026-12-23/`.
