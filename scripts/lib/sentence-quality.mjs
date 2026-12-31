// Build-time quality model for Tatoeba example sentences.
//
// Goal: show learners only short, natural, modern Japanese. A sentence is
// rejected outright when any signal says it may be wrong or unsuitable, and
// otherwise scored by how much trustworthy evidence supports it (native
// author, positive native reviews, "OK" tag, native audio recording, …).
import { isKanji } from "../../src/shared/kana.mjs";

/** Tags that disqualify a sentence for a learner-facing example list. */
const REJECT_TAGS = new Set([
  "not a sentence", "non-sentence", "incomplete sentence", "not for WWWJDIC",
  "Classical Japanese (Bungo)", "文語", "old kana", "historical orthography", "archaic", "old-fashioned",
  "dialectal", "Japanese dialects", "Kansai dialect",
  "poetry", "haiku", "俳句", "tanka", "575", "57577", "7775", "senryuu",
  "extra-long sentence", "Japanglish", "い抜き言葉", "ら抜き言葉",
  "proverb", "translated proverb", "translated-proverb", "quote", "translated quote",
  "Bible", "from the Bible", "New Testament", "from the New Testament", "psalm-26",
  "Matsuo Bashō", "Yosa Buson", "kokin-wakashū", "man'yōshū", "Hamlet", "Anne of Green Gables",
  "from Animal Farm", "translated lyrics", "possible copyright violation",
  "less than natural", "possibly unnatural", "unnatural", "literal translation",
  "vulgar", "sexual", "misogynistic", "slang", "Internet slang", "internet meme",
  "baby talk", "children's speech", "若者言葉", "tongue twister", "pun", "impolite",
  "controversial", "lie", "false", "outdated information", "near-duplicate", "duplicate",
  "puhekieli", "headline", "caption", "sign", "blurb", "CYOA - Cave Escape",
  "ambiguous", "multiple readings",
]);

/** Tags that are fine but make a sentence a less typical example. */
const PENALTY_TAGS = new Map([
  ["colloquial", 0.6], ["casual", 0.4], ["informal", 0.4], ["familiar", 0.3],
  ["idiom", 1], ["idiomatic expression", 1], ["saying", 1], ["set expression", 0.5],
  ["figurative", 0.8], ["女性語", 0.5], ["male", 0.2], ["female", 0.2],
  ["male speaker", 0.2], ["female speaker", 0.2],
]);

/**
 * Western names that mark sentences translated from Tatoeba's English
 * corpus ("トムは…"). They are grammatical but read like translations.
 */
const TRANSLATED_NAMES = /トム|メアリー|ジョン|ボブ|マイク|ナンシー|ジェーン|ジム|ベティー|ルーシー|ビル|ジャック|ポール|アリス|ジョージ|エミリー|ケイト|フレッド|ピーター|ジュディー|ヘレン|トニー|リサ|クリス/;

const ALLOWED_CHARS = /^[　-〿぀-ゟ゠-ヿ一-鿿㐀-䶿！-～０-９、。・ー「」『』（）！？!?…―〜～0-9０-９\s]+$/u;
const ENDINGS = /[。！？!?」』]$/;

/** Hard filters shared by every sentence. Returns a rejection reason or null. */
export function rejectReason(text, tags = []) {
  for (const tag of tags) {
    if (tag.startsWith("@") || tag.startsWith("by ") || REJECT_TAGS.has(tag)) return `tag:${tag}`;
  }
  const len = [...text].length;
  if (len < 5) return "too-short";
  if (len > 40) return "too-long";
  if (/[A-Za-zＡ-Ｚａ-ｚ]/.test(text)) return "latin";
  if (!ALLOWED_CHARS.test(text)) return "charset";
  if (!ENDINGS.test(text)) return "no-ending";
  if (![...text].some(isKanji)) return "no-kanji";
  // Unbalanced quotes usually mean an excerpt.
  if ((text.match(/「/g) || []).length !== (text.match(/」/g) || []).length) return "quotes";
  if (/[（(]/.test(text)) return "parenthetical";
  return null;
}

/**
 * Scores a sentence that passed the hard filters. Higher is better.
 * @param {object} s
 * @param {string} s.text
 * @param {string[]} s.tags
 * @param {boolean} s.nativeOwner      owner declared Japanese as native (level 5)
 * @param {boolean} s.orphan           no current owner (old Tanaka corpus import)
 * @param {number} s.nativeOk          positive reviews by native speakers
 * @param {number} s.otherOk           positive reviews by other users
 * @param {boolean} s.hasAudio         recorded by a (native) speaker
 * @param {"original"|"translation"|"unknown"} s.base
 * @param {boolean} s.checkedIndex     marked as a good example (~) in the Tanaka/JMdict index
 * @param {(ch: string) => boolean} s.isJoyo
 */
export function scoreSentence(s) {
  let score = 0;
  if (s.nativeOwner) score += 3;
  score += Math.min(s.nativeOk, 2) * 1.5 + Math.min(s.otherOk, 2) * 0.5;
  if (s.tags.includes("OK")) score += 2;
  if (s.hasAudio) score += 1.5;
  if (s.checkedIndex) score += 1;
  if (s.base === "original") score += 1;
  else if (s.base === "unknown") score += 0.3;

  const len = [...s.text].length;
  if (len >= 8 && len <= 24) score += 1.2;
  else if (len <= 30) score += 0.4;
  else score -= 0.6;

  for (const tag of s.tags) score -= PENALTY_TAGS.get(tag) ?? 0;
  if (TRANSLATED_NAMES.test(s.text)) score -= 2;

  const kanji = [...s.text].filter(isKanji).filter((c) => c !== "々");
  if (kanji.some((c) => !s.isJoyo(c))) score -= 1.5;
  return Math.round(score * 100) / 100;
}

/**
 * Whether there is enough evidence that a native speaker wrote or approved
 * the sentence. Sentences without such evidence are not shown at all.
 */
export function isTrusted(s) {
  if (s.negativeReviews > 0) return false;
  return s.nativeOwner || s.nativeOk > 0 || s.tags.includes("OK") || s.hasAudio || (s.orphan && s.checkedIndex);
}

/** Parses one token of a Tanaka-corpus "B line", e.g. `為る(する){した}[01]~`. */
export function parseIndexToken(token) {
  const m = token.match(/^([^([{~|]+)(?:\(([^)]*)\))?(?:\[(\d+)\])?(?:\{([^}]*)\})?(?:\[(\d+)\])?(~)?$/);
  if (!m) return null;
  return { headword: m[1], reading: m[2] ?? null, surface: m[4] ?? m[1], checked: Boolean(m[6]) };
}
