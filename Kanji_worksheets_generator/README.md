# Kanji Practice Worksheet Generator

Makes a one-page A4 kanji writing worksheet from **4 pairs of kanji** (1–4 characters per pair:
two kanji, or a word such as 仕事, 図書館, 誕生日 or 一生懸命), in the layout of `File1.pdf` /
`File2.pdf`. Each pair gets one card with:

- the pair as a title, with reading and meaning (a real word such as 仕事 or 図書館 is shown as that word),
- an info line per kanji: stroke count, on/kun readings, meanings,
- **two example sentences** with furigana and English translations, chosen for the selected
  difficulty (the word containing the kanji is shown in bold). Each can be replaced by one of
  **your own sentences**; furigana can be turned off; optional **tick boxes** before each
  sentence and translation,
- a 14 × 4 grid of **10 × 10 mm** writing cells. Reading the grid right to left, as in File1, it
  holds the stroke order (one new stroke per cell, numbered, with direction arrows), then grey
  characters to trace, then empty columns for free practice.

The preview in the app is the exported PDF itself, rendered by PDF.js. Changing a pair or the
difficulty rebuilds the PDF and preview in about 0.4 s.

## Running it

Requires [Node.js](https://nodejs.org) 18 or newer (22 or newer for the browser UI test). There are
no packages to install.

```sh
npm start            # serves the app on http://127.0.0.1:8000/ and opens the browser
# or: node server.js [--port 8000]
```

1. Enter the 4 pairs, for example `日・月`, `火・水`, `木・金`, `土・山`. With a separator (`・`, `,` or a
   space) the card treats the kanji separately (`図・書・館`). Typed together, 2–4 characters are
   shown as the word they form if it is a common word (`仕事`, `図書館`, `誕生日`, `一生懸命`, `人々`),
   with examples that use the whole word. As in File1, a pair can also be a kanji with its kana
   ending (`好き`, `食べ`, `寒い`, `食べ物`). The kana is shown in the title and trace columns, while
   stroke order and readings cover the kanji. A 3-character word is written once per trace column,
   leaving the fourth cell free.
2. Pick the difficulty: **Easy (N5)** (the default), **Intermediate (N4–N3)** or **Advanced (N2–N1)**.
3. Under **Example sentences**, choose what the examples show (all settings are saved in the browser):
   - **Example sentences** / **Translation**: turn either off to remove it from the worksheet (both
     off leaves the example area empty). The chosen examples and the writing grid stay the same.
   - **Furigana**: furigana over the example sentences, on or off at any time.
   - **Small □ to tick when done**: a tick box before each *example sentence* and/or each *translation*, for the
     student to tick. Under each example in the app, **Sentence done** / **Translation done** tick
     the box on the worksheet itself; the ticks are kept between sessions.
   - For each example, the list offers **Automatic example** (the default) or one of *your own
     sentences* that contains a kanji of that card. **Edit a copy** turns the automatic example
     into one of your own sentences.
4. Under **My sentences**, create, edit and delete your own sentences. Write furigana in brackets
   after the kanji: `図書館[としょかん]で 本[ほん]を 読[よ]みます。` (`｜` marks where a reading starts inside
   a run of kanji: `日本｜語[ご]`; `{ }` makes a word bold). **Suggest furigana** fills in likely
   readings to check. Sentences that would not fit on one line are refused. They are stored in this
   browser (localStorage), so they survive restarts but not clearing the site data.
5. Click **Download PDF**.

The app has to be opened through the server. Browsers block the data files when `index.html` is
opened directly from the disk. The page then shows a message with the address to use.

`js/polyfills.js` adds the newer JavaScript functions PDF.js needs, so the app also runs in
Firefox 140 ESR.

### Command line

```sh
node tools/generate.mjs [--level e|i|a] [--out file.pdf] [--plan] [--no-furigana]
                        [--hide sentence,translation] [--checks sentence,translation] PAIR PAIR PAIR PAIR
node tools/generate.mjs --level i 仕事 好 食 寒       # → samples/worksheet-仕事好食寒-i.pdf
node tools/generate.mjs --checks sentence,translation 図書館 誕生日 一生懸命 食べ物
```

`--plan` prints what was chosen for each card: readings, example sentences and column layout.

## Printing at the exact size

Print on **A4** at **100 % / Actual size**. Do not use "Fit to page", "Shrink oversized pages" or
"Fit to printable area". The PDF sets `PrintScaling /None`, so most readers default to actual
size, but some print dialogs still need the setting changed by hand.

To check a printout: each cell is 10 mm wide, and a column of 4 cells is 40 mm tall, measured
between the centres of the border lines. All content stays more than 6 mm from the paper edge,
so nothing falls in a printer's non-printable margin.

## How the 10 mm size is guaranteed and verified

- The page is exactly 595.276 × 841.890 pt (210 × 297 mm), with no rotation and CropBox equal to
  MediaBox.
- Every cell is a 28.3465 pt (= 10 mm) square drawn in page units, with no scaling transform.
  The border lines are centred on the cell edges, so the grid pitch is exactly 10 mm.
- Every PDF is checked **after export**, from its bytes:
  - **In the app** (`js/pdf-verify.js`): it re-opens the downloaded bytes with pdf-lib, decodes the
    page content stream and measures every grid rectangle, including the transformation matrices
    in effect. It checks the page size, 224 cells of 10.000 × 10.000 mm (±0.001 mm), the 10 mm
    pitch and the print-scaling flag. The result appears under the Download button.
  - **Independently** (`tools/verify_pdf.py`, PyMuPDF): it checks the page and vector geometry,
    then *rasterises* the page at 1200 dpi as a printer at 100 % would and measures the cell size
    in pixels. It also checks that all fonts are embedded and that the 8 kanji, furigana and
    English translations are present.

    ```sh
    .venv/bin/python tools/verify_pdf.py samples/*.pdf --kanji 日月火水木金土山
    ```

## Tests

```sh
npm test                          # tools/test.mjs: fixed + random jōyō worksheets at all 3 levels, each PDF re-verified
node tools/qa.mjs --jobs 4        # QA: 1,000 most frequent kanji + common 1-4 kanji words, new features
.venv/bin/python tools/qa_data.py # data QA against the original sources (needs tools/.sources and .venv)
node tools/ui_test.mjs            # drives the real UI in headless Chromium (inputs, options, my sentences, download)
```

`tools/test.mjs` and `tools/qa.mjs` check every generated sheet with the same rules
(`tools/sheet-checks.mjs`). Each must pass the PDF check, have no text overflowing the card or
example box, and include two examples per card that contain the target kanji (or the whole
word). The column order must be stroke order, then trace, then blank, and each stroke order must
be complete (strokes 1…n, none skipped). Word titles must carry the dictionary reading;
furigana must be kana, and absent from the PDF when turned off; the PDF must contain exactly
the tick boxes the settings ask for.

`tools/qa.mjs` runs this for the 1,000 most frequent kanji (KANJIDIC2 newspaper ranking), as
single kanji, separated pairs and separated triples, and for 2,000 common words (1, 2, 3 and 4
kanji, words with kana, words with 々), at all three levels and with the option combinations. It
also tests the custom-sentence syntax, the furigana suggestions, own sentences on the sheet,
printed ticks and the furigana switch. `tools/qa_data.py` re-checks the data against KANJIDIC2,
JMdict and Tatoeba: readings, stroke counts, that every sentence and translation is the Tatoeba
pair with that id, that the furigana equal Tatoeba's transcription, and that every reading is
plausible for its kanji. Results go to `tools/qa/` (see `QA_REPORT.md`).

## Difficulty levels and examples

Example sentences come from the Tatoeba corpus (sentences with an English translation and
furigana), about 207,000 usable sentences. For every kanji, each level gets its own ranked list.

| Level | Prefers |
|---|---|
| Easy (N5) | short sentences built from N5 kanji and vocabulary; the target word itself is easy |
| Intermediate (N4–N3) | medium-length sentences with N4–N3 vocabulary |
| Advanced (N2–N1) | longer, natural sentences with N2–N1 vocabulary and kanji compounds |

Sentences tagged as colloquial or slang, ら抜き forms and near-duplicates are excluded. Sentences
with sensitive words or personal names are ranked down. Each sheet uses a sentence only once.
About 270 sentences whose Tatoeba furigana are implausible for the kanji (預 read あづ, 水 read ず,
開らける…) are dropped during the build; `tools/qa/furigana-dropped.json` lists them.

Words of 2–4 characters (図書館, 誕生日, 一生懸命, 食べ物, 人々) have their own sentence lists,
about 11,000 words in all (`data/w/`): a sentence counts only if the word is a whole token in it and
its furigana spell the dictionary reading. A word card shows these sentences first, at the chosen
level if possible, otherwise at another level. It never shows the word with another reading
(二十 read にじゅう on a 二十 *はたち* card).

If a kanji is too rare to appear in any sentence, the sheet shows a dictionary word containing
it, with furigana and an English gloss (勅 → 勅語 *imperial rescript*). Failing that, it shows
the kanji's own reading and meaning. The app lists such cases below the verification box.

## Differences from the reference PDFs (deliberate)

| | File1 / File2 | This generator | Why |
|---|---|---|---|
| Page | 594.96 × 841.92 pt (209.89 × 297.01 mm) | exactly 210 × 297 mm | the spec requires exact A4 |
| Cells | 28.5 pt = 10.054 mm | exactly 10.000 mm | the spec requires exactly 10 mm |
| Page margins | ≈ 2 mm | 6.6 mm | 2 mm falls inside most printers' unprintable margin |
| Example sentences | font not embedded (renders garbled in some viewers) | Noto Sans JP, embedded subset | prints the same everywhere |
| Furigana | none on example sentences | on every kanji in the examples | requested in the spec |
| Kanji with many strokes | n/a | 3 → 2 trace columns, then 2 strokes per cell where needed | the grid stays 14 columns, with at least 2 blank columns |
| Words of 3–4 kanji | n/a (pairs only) | stroke order for every kanji; a 3-character word fills 3 of the 4 trace cells | the grid stays 4 cells high |
| Tick boxes | none | optional 2.3 mm boxes before each example sentence / translation | requested; off leaves the File1 line unchanged |

Everything else follows File1: card structure, column order, colours, line weights, dashed
centre guides, trace opacity, the stroke-diagram style and the type sizes.

## Project layout

```
index.html, css/, js/app.js   browser UI
js/worksheet.js               layout + PDF engine (same code in the browser and in Node)
js/kanji-db.js                kanji and word data loader, pair validation
js/custom-sentences.js        own sentences: furigana syntax, suggestions, previews
js/pdf-verify.js              exported-PDF size check
server.js                     small static file server (no dependencies)
data/                         kanji database: index.json, k/ (6,418 kanji incl. 々), w/ (17,436 words of 2-4 characters)
fonts/                        Noto Sans JP Regular/Bold (static instances) + OFL licence
vendor/                       pdf-lib 1.17.1, @pdf-lib/fontkit 1.1.1, PDF.js 6.5.438 (+ licences)
samples/                      example worksheets
tools/                        CLI, tests, QA (qa.mjs, qa_data.py, qa/ results), verifier, data/font build scripts
```

### Rebuilding the data (optional)

`data/` and `fonts/` are already built. To regenerate them from the original sources:

```sh
tools/fetch_sources.sh                       # downloads about 70 MB into tools/.sources
python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt
.venv/bin/python tools/make_fonts.py         # static Regular/Bold from the Noto Sans JP variable font
.venv/bin/python tools/build_data.py         # about 3 minutes
```

`.venv/` (about 590 MB) and `tools/.sources/` are needed only for these steps and for
`verify_pdf.py`. Both can be deleted and recreated with the commands above.

## Credits and licences

- **KANJIDIC2** and **JMdict**: © EDRDG, CC BY-SA 4.0 (readings, meanings, words)
- **KanjiVG**: © Ulrich Apel, CC BY-SA 3.0 (stroke order)
- **Tatoeba**: CC BY 2.0 FR (example sentences, furigana, translations)
- **JLPT lists**: Jonathan Waller (tanos.co.uk), via kanji-data (MIT) and yomitan-jlpt-vocab (CC BY-SA 4.0)
- **Jōyō kanji readings**: Wikipedia "List of jōyō kanji", CC BY-SA 4.0
- **Noto Sans JP**: SIL Open Font License 1.1 (`fonts/OFL.txt`)
- **pdf-lib**, **fontkit**: MIT. **PDF.js**: Apache 2.0 (see `vendor/`)

The kanji data in `data/` is a derived work of the CC BY-SA sources and is shared under the
same licence.
