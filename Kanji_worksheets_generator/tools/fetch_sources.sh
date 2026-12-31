#!/usr/bin/env bash
# Downloads the open datasets used to build data/ (only needed to rebuild the data).
# Usage: tools/fetch_sources.sh [destination-dir]   (default: tools/.sources)
set -euo pipefail
DEST="${1:-$(dirname "$0")/.sources}"
mkdir -p "$DEST"
cd "$DEST"
get() { # url filename
  if [ -s "$2" ]; then echo "have $2"; return; fi
  echo "fetch $2"
  curl -fsSL --retry 3 --retry-delay 2 -A "kanji-worksheet-builder/1.0" -o "$2.part" "$1" && mv "$2.part" "$2"
}
# Kanji dictionary (EDRDG, CC BY-SA 4.0)
get https://www.edrdg.org/kanjidic/kanjidic2.xml.gz kanjidic2.xml.gz
# Stroke order (KanjiVG, CC BY-SA 3.0)
get https://github.com/KanjiVG/kanjivg/releases/download/r20260714/kanjivg-20260714.xml.gz kanjivg.xml.gz
# Word dictionary (JMdict via jmdict-simplified, CC BY-SA 4.0)
get "https://github.com/scriptin/jmdict-simplified/releases/download/3.6.2%2B20261208010459/jmdict-eng-3.6.2%2B20261208010459.json.zip" jmdict-eng.json.zip
# JLPT levels (Jonathan Waller's lists: kanji via kanji-data (MIT), vocabulary via yomitan-jlpt-vocab (CC BY-SA 4.0))
get https://raw.githubusercontent.com/davidluzgouveia/kanji-data/master/kanji.json kanji-data.json
for n in 1 2 3 4 5; do
  get "https://raw.githubusercontent.com/stephenmk/yomitan-jlpt-vocab/main/original_data/n$n.csv" "jlpt-vocab-n$n.csv"
done
# Example sentences (Tatoeba, CC BY 2.0 FR)
T=https://downloads.tatoeba.org/exports/per_language
get $T/jpn/jpn_sentences.tsv.bz2 jpn_sentences.tsv.bz2
get $T/jpn/jpn_transcriptions.tsv.bz2 jpn_transcriptions.tsv.bz2
get $T/jpn/jpn-eng_links.tsv.bz2 jpn-eng_links.tsv.bz2
get $T/jpn/jpn_tags.tsv.bz2 jpn_tags.tsv.bz2
get $T/jpn/jpn_sentences_detailed.tsv.bz2 jpn_sentences_detailed.tsv.bz2
get $T/eng/eng_sentences.tsv.bz2 eng_sentences.tsv.bz2
get https://downloads.tatoeba.org/exports/jpn_indices.tar.bz2 jpn_indices.tar.bz2
# Official jōyō kanji readings (2010 list, as tabulated on English Wikipedia, CC BY-SA 4.0)
get "https://en.wikipedia.org/w/index.php?title=List_of_j%C5%8Dy%C5%8D_kanji&action=raw" joyo-wikipedia.wiki
# Font (Noto Sans JP, SIL OFL 1.1) - variable font; static instances are made by tools/make_fonts.py
get "https://github.com/google/fonts/raw/main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf" NotoSansJP-VF.ttf
get https://raw.githubusercontent.com/google/fonts/main/ofl/notosansjp/OFL.txt NotoSansJP-OFL.txt
echo "done: $DEST"
ls -la
