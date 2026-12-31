// Data sources downloaded by `npm run setup`.
// Versioned sources are pinned and checksummed; Tatoeba publishes weekly
// exports without versions, so those are only size-checked.
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = path.join(ROOT, "data");
export const CACHE_DIR = path.join(DATA_DIR, "cache");
export const DB_PATH = path.join(DATA_DIR, "kanji.db");
export const DESCRIPTIONS_DB_PATH = path.join(DATA_DIR, "descriptions.db");
export const JOYO_PATH = path.join(ROOT, "resources", "joyo-readings.json");

const TATOEBA = "https://downloads.tatoeba.org/exports";

export const SOURCES = {
  // Jiyomi's public dictionary (the database behind https://jiyomi.app):
  // JMdict + KANJIDIC2 + KanjiVG stroke paths + wordfreq ranks. CC BY-SA.
  jiyomi: {
    url: "https://github.com/EternelDisciple/jiyomi-dico/releases/download/dico-68/jiyomi-dict-en.db.gz",
    file: "jiyomi-dict-en.db",
    gunzip: true,
    sha256: "434f18217a34c81280a973c017f5fe364aff0cdc562e903566b625340d366348",
    minBytes: 200_000_000,
  },
  // Per-kanji furigana alignment of every JMdict word. CC BY-SA 4.0.
  furigana: {
    url: "https://github.com/Doublevil/JmdictFurigana/releases/download/2.3.1%2B2026-11-25/JmdictFurigana.txt",
    file: "furigana/JmdictFurigana.txt",
    sha256: "7a9f4e1416b3b6f458f6c43a17e312ac466afb55d008f9861508eddb1d850e2e",
    minBytes: 10_000_000,
  },
  // Tatoeba example sentences (CC BY 2.0 FR) and their quality signals.
  sentences: { url: `${TATOEBA}/per_language/jpn/jpn_sentences_detailed.tsv.bz2`, file: "tatoeba/jpn_sentences_detailed.tsv", bunzip2: true, minBytes: 10_000_000 },
  sentenceBase: { url: `${TATOEBA}/per_language/jpn/jpn_sentences_base.tsv.bz2`, file: "tatoeba/jpn_sentences_base.tsv", bunzip2: true, minBytes: 1_000_000 },
  sentenceTags: { url: `${TATOEBA}/per_language/jpn/jpn_tags.tsv.bz2`, file: "tatoeba/jpn_tags.tsv", bunzip2: true, minBytes: 500_000 },
  sentenceAudio: { url: `${TATOEBA}/per_language/jpn/jpn_sentences_with_audio.tsv.bz2`, file: "tatoeba/jpn_sentences_with_audio.tsv", bunzip2: true, minBytes: 10_000 },
  userLanguages: { url: `${TATOEBA}/per_language/jpn/jpn_user_languages.tsv.bz2`, file: "tatoeba/jpn_user_languages.tsv", bunzip2: true, minBytes: 10_000 },
  indices: { url: `${TATOEBA}/jpn_indices.csv`, file: "tatoeba/jpn_indices.csv", minBytes: 5_000_000 },
  // Description generator: English translations, and kanji components.
  englishLinks: { url: `${TATOEBA}/per_language/jpn/jpn-eng_links.tsv.bz2`, file: "tatoeba/jpn-eng_links.tsv", bunzip2: true, minBytes: 1_000_000 },
  englishSentences: { url: `${TATOEBA}/per_language/eng/eng_sentences.tsv.bz2`, file: "tatoeba/eng_sentences.tsv", bunzip2: true, minBytes: 50_000_000 },
  kanjivg: {
    url: "https://github.com/KanjiVG/kanjivg/releases/download/r20260714/kanjivg-20260714.xml.gz",
    file: "kanjivg.xml",
    gunzip: true,
    sha256: "293dc9741cf6b6cb47aabb6235dca05da0ae4210590e139b5b1aebe37ddf72a4",
    minBytes: 5_000_000,
  },
  reviews: { url: `${TATOEBA}/users_sentences.csv`, file: "tatoeba/users_sentences.csv", minBytes: 20_000_000 },
};

export const ATTRIBUTION = [
  { source: "JMdict — Electronic Dictionary Research and Development Group (EDRDG)", licence: "CC BY-SA 4.0", url: "https://www.edrdg.org/jmdict/j_jmdict.html" },
  { source: "KANJIDIC2 — EDRDG", licence: "CC BY-SA 4.0", url: "https://www.edrdg.org/wiki/index.php/KANJIDIC_Project" },
  { source: "KanjiVG — Ulrich Apel (stroke order)", licence: "CC BY-SA 3.0", url: "https://kanjivg.tagaini.net" },
  { source: "Jiyomi dictionary database (jiyomi.app)", licence: "CC BY-SA 4.0", url: "https://github.com/EternelDisciple/jiyomi-dico" },
  { source: "wordfreq — Robyn Speer (word frequencies)", licence: "CC BY-SA 4.0", url: "https://github.com/rspeer/wordfreq" },
  { source: "JmdictFurigana — Doublevil", licence: "CC BY-SA 4.0", url: "https://github.com/Doublevil/JmdictFurigana" },
  { source: "Tatoeba example sentences", licence: "CC BY 2.0 FR", url: "https://tatoeba.org" },
  { source: "Jōyō kanji readings (常用漢字表, 2010) via Wikipedia", licence: "CC BY-SA 4.0", url: "https://en.wikipedia.org/wiki/List_of_j%C5%8Dy%C5%8D_kanji" },
];
