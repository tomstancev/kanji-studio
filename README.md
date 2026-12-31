# Kanji Studio

A local web app for learning kanji, making stroke-order short videos and printable worksheets, and writing YouTube descriptions. It has four tabs:

- **Learn**: enter one or more kanji to see their readings in hiragana, with on'yomi (音読み) and kun'yomi (訓読み) shown separately. Each kanji also gets its English meanings, everyday vocabulary and example sentences. Vocabulary and sentences are shown in Japanese only.
- **Worksheets**: the Kanji Worksheet Generator (`Kanji_worksheets_generator/`), with all its features: A4 PDFs with stroke order and exact 10 × 10 mm cells. See its own [README](Kanji_worksheets_generator/README.md).
- **Descriptions**: writes a YouTube description for an い-adjective, な-adjective, noun, verb or adverb, each with its own template. Every part can be edited or regenerated.
- **Themes**: White (the default) and Dark, switched from the top bar. The choice is remembered.
- **Video**: makes a stroke-order short for any kanji or word, in the style of the reference videos in `reference/Kanji_world_frames`. You can preview it live, then export a 1080p MP4 (vertical 1080×1920 or horizontal 1920×1080). Two checkboxes, **Furigana** and **English Translation**, are both on by default and can be switched off independently. The only sound is the Japanese pronunciation of the word: once while the kanji is being drawn, and again after the last stroke. There is no music, sound effects or narration.

## Requirements

| | Version | Needed for |
|---|---|---|
| [Node.js](https://nodejs.org/) | 22.13 or newer (tested with 24) | everything |
| [ffmpeg](https://ffmpeg.org/) with libx264 | any recent build (tested with 9.0) | MP4 export, pronunciation audio |
| Internet connection | | first setup (~360 MB download), pronunciation audio |

On Debian, Ubuntu or Kali: `sudo apt install ffmpeg`. On macOS: `brew install ffmpeg`.

## Setup

```bash
npm install          # dependencies (Express, @napi-rs/canvas, msedge-tts, seek-bzip)
npm run setup        # downloads the dictionary data and builds the databases (~1 minute plus download time)
npm start            # → http://localhost:3000
```

`npm run setup` keeps its downloads in `data/cache`. Running it again reuses them, after checking their checksums, and only rebuilds the database. Use `npm run setup -- --refresh` to fetch the latest Tatoeba sentence exports.

Settings (environment variables):

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | The app only listens on this computer by default |
| `DATA_DIR` | `./data` | Database, caches and exports |

`npm run dev` restarts the server when a file changes.

## Using the app

1. **Learn**: type kanji (for example `明` or `日本語`) and press *Look up*. Up to 12 different kanji are shown, and any other text in the input is ignored.
   - Faded kana after a dot (あか·るい) are okurigana.
   - A dashed chip marks an official reading used in only a few words, such as 雨 → あま in 雨戸.
2. Press **Make a stroke-order video** on a kanji card, or open the **Video** tab and type any word containing kanji (e.g. 明るい, 博物館, 案内する).
   - **Reading**: choose between the dictionary readings. For a single kanji, its everyday word comes first.
   - **Furigana**: check or edit the reading shown above each character. Kana show themselves (明 → あか, る, い), as in the reference videos. A notice appears when the word is not in the dictionary and its reading was guessed.
   - **English translation**: edit freely.
   - **Show in video**: the Furigana and English Translation checkboxes.
   - **Format**: Vertical 9:16 or Horizontal 16:9.
   - **Writing speed**: Slow, Normal (the reference speed) or Fast.
   - **Pronunciation**: female (Nanami) or male (Keita) neural voice. *Text read aloud* is what the voice reads. It defaults to the written word when only one reading is possible, which gives the most natural accent (雨 rather than あめ). Otherwise it uses the kana reading, which guarantees the reading (明日 → あした). *Listen* plays it.
3. Play the **preview**, which uses the same drawing code as the exporter. Then press **Export MP4**. The file downloads when it is ready and is also kept in `data/exports` for 24 hours.

4. **Worksheets**: works as it does on its own. In the Studio it follows the White/Dark theme. Its settings and "My sentences" are saved per address, so those saved in the standalone app (port 8000) do not appear here.
5. **Descriptions**: type the dictionary form of a word (暗い, 静か, 図書館, 食べる, 勉強する, 必ず) and press *Generate*.
   - **Word type** is detected and can be changed by hand. Nouns, な-adjectives and adverbs can be swapped freely, with a notice when the dictionary disagrees. い-adjectives and verbs are only offered for words that conjugate as one.
   - **Reading** can be changed when the dictionary has more than one.
   - Edit any section directly. *Regenerate* replaces one section, and *Regenerate all* replaces every section except the readings. *Undo* goes back one step.
   - Verbs get their group and conjugations, adjectives their forms, nouns their particles, and adverbs their position in a sentence and usage notes. These parts can be left out with their *Include* box.
   - *Copy to clipboard* copies the final text, *Save as .txt* downloads it. The counter shows YouTube's 5,000-character limit. The draft is kept in the browser.
   - A notice appears when too few real sentences exist for a word and simple ones about the word itself were added.

## How descriptions are written

Descriptions are put together from data, without an AI service or internet connection:

- **Examples, translations, word lists:** 54,365 Tatoeba sentences that passed the quality rules, have an English translation and are in Tatoeba's word index. A word that a sentence writes in kana may be shown in kanji (きれい → 綺麗). Sentences with Latin letters, digits or sensitive topics are left out.
- **Readings and meanings:** the same sources as the Learn tab. Conjugations are built by rule.
- **Kanji structure:** KanjiVG components, with names and meanings reviewed by hand (`src/server/description/components.mjs`). It describes how the character looks today, not its history. A sound hint is given only when both on'yomi match.
- **Common usage:** reviewed set phrases (`phrases.mjs`), adjective + noun pairs found in the sentences, dictionary compounds, and grammar patterns.
- **Layout:** follows `ideal_description_ex.txt`; a test checks that 暗い gives that text.
- **Adverb notes, default word types and everyday verb meanings:** reviewed by hand (`grammar-data.mjs`). Adverbs without a note get general ones from the dictionary labels.

Words that are not in the dictionary (東京駅), particles and words written only in kana are refused with a message.

## Video format

- H.264 (High profile, yuv420p, BT.709), 30 fps, plus AAC 48 kHz stereo, in MP4 with faststart.
- Sizes: 1080×1920 (9:16, the reference aspect ratio) or 1920×1080 (16:9).
- The style was measured from the reference frames:
  - black background with a dashed grid box per character
  - grey "ghost" strokes that are traced in white at the reference pen speed, behind a red pen-tip dot
  - green vertical furigana to the left of each character
  - red English meaning below
  - okurigana written in their own boxes, and a small する beside suru-verbs
  - the reference pauses between strokes and between characters
- Timing:
  - the first stroke starts 0.15 s in
  - the first pronunciation plays 2.2 s in, while the kanji is being drawn
  - the final pronunciation plays 0.35 s after the last stroke, followed by 0.7 s of silence
  - for very short drawings (一, 人, 二…) the final pronunciation waits until 0.6 s after the first one ends, so they never overlap
- The reference frames' watermark is not reproduced.
- Stroke order comes from KanjiVG (kanji and kana). Characters without stroke data are typeset and revealed instead.

## Japanese data and accuracy

| Data | Source |
|---|---|
| Kanji readings | The official jōyō table (常用漢字表, 2010) for all 2,136 jōyō kanji, including its limited-use readings. KANJIDIC2 for other kanji. |
| Meanings, words, word readings | JMdict and KANJIDIC2 (EDRDG), as packaged in the database behind [jiyomi.app](https://jiyomi.app/en/) |
| Stroke order | KanjiVG |
| Furigana per character | JmdictFurigana |
| Example sentences | Tatoeba. Only sentences written or approved by native speakers are kept. Sentences tagged as classical, dialect, slang, unnatural, proverb or quote are removed, and so are sentences with Latin letters. |
| Word frequency | wordfreq. Everyday words such as 明るい rank above news vocabulary. |

Check the data with:

```bash
npm run verify-data                 # offline checks (a sample of 150 kanji for vocabulary)
npm run verify-data -- --all        # vocabulary and sentence checks for all 2,136 jōyō kanji
npm run verify-data -- --online     # also cross-checks KANJIDIC2 and spot-checks jiyomi.app
```

**Offline checks.** Each jōyō kanji must have exactly the official readings and stroke-order data. Each vocabulary word must contain its kanji, be a JMdict word with that reading, and have furigana that spell the reading. Each sentence must contain the kanji and pass the quality rules. The current data passes all of these for all 2,136 jōyō kanji: 10,480 words and 9,787 sentences.

**Online checks.**
- **KANJIDIC2:** it lacks 12 official readings, for example 塞 → ふさがる. The app uses the official table.
- **jiyomi.app:** 25 kanji and 70 vocabulary words were spot-checked. Every word reading matched. Only two kanji readings were not listed on jiyomi.app: 雨 → あま and 日 → か. Both are official readings, and KANJIDIC2 confirms them.
- **Stroke counts:** a few differ between sources because the 2010 table changed some glyphs (e.g. 餌, 遡). The app shows the KANJIDIC2 count, which matches the strokes drawn.

## Tests

```bash
npm test            # unit, API and export tests
npm run test:ui     # drives all four tabs in headless Chromium (temporary data folder; first run needs internet for the voice)
```

97 tests (`node:test`) cover:
- kana utilities and furigana alignment
- sentence-quality rules and dictionary entry handling
- the SVG stroke parser, frame layout and animation timeline
- video settings validation, including that both checkboxes are on by default and work independently
- rendered frames, checked by colour that furigana, meaning and pen tip appear or disappear as configured
- the kanji data on real words
- the HTTP API
- the description generator: conjugations, word types, a grammar template per type, the reference text, and the worksheet routes
- a real MP4 export, checked with ffprobe for size, codec, frame rate and audio, plus frame checks

Tests that need the database or ffmpeg are skipped, with a reason, until `npm run setup` has been run and ffmpeg is installed. A tone stands in for the voice, so the tests need no internet.

## Project layout

```
src/
  shared/          browser + Node: video style, layout, timeline, frame renderer, kana helpers
  server/          Express app (app.mjs), entry point (index.mjs), data access, kanji service,
                   furigana alignment, text-to-speech, video/ (canvas + ffmpeg exporter),
                   description/ (YouTube description generator)
  web/             the single-page UI (no build step): index.html, styles.css, js/
scripts/           setup (download + build database), verify-data, jōyō table extraction
resources/         official jōyō readings (JSON) and the bundled fonts (Noto Sans JP, Inter)
Kanji_worksheets_generator/   the worksheet app, served under /worksheets/ (also runs on its own)
tests/             node:test suites
data/              generated: downloads, kanji.db, descriptions.db, pronunciation cache, exports (git-ignored)
```

## Privacy and deployment

- The app runs locally and listens on `127.0.0.1` only. **It has not been deployed anywhere.** Do not expose it publicly without reviewing it first. It has no user accounts or rate limiting.
- Pronunciation uses Microsoft's online Edge neural voices (through `msedge-tts`). The text being pronounced (the Japanese word) is sent to that service, and nothing else is. Audio is cached in `data/tts-cache`, so each word is requested once per voice. Without internet, the preview plays silently, and export reports that the pronunciation could not be generated.

## Troubleshooting

- **"Database not found … Run npm run setup first"**: run `npm run setup`.
- **Export fails with an ffmpeg error**: install ffmpeg with libx264 and make sure `ffmpeg` is on your PATH.
- **"Could not generate the pronunciation audio"**: check your internet connection. The voice service is online.
- **Port in use**: run `PORT=3001 npm start`.

## Licences and attribution

- JMdict and KANJIDIC2: © EDRDG, CC BY-SA 4.0.
- KanjiVG: © Ulrich Apel, CC BY-SA 3.0.
- Jiyomi dictionary database: CC BY-SA 4.0.
- wordfreq: © Robyn Speer, CC BY-SA 4.0.
- JmdictFurigana: CC BY-SA 4.0.
- Tatoeba sentences: CC BY 2.0 FR.
- Jōyō table text: via Wikipedia (CC BY-SA 4.0), from the official 内閣告示第2号 (2010).
- Fonts: Noto Sans JP and Inter, SIL Open Font License (`resources/fonts`).

The app's footer credits the data sources, and `/api/health` lists them.
