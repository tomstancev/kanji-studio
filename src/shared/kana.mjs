// Small, dependency-free helpers for Japanese scripts.
// Shared by the browser (preview) and Node (server, build scripts).

const HIRAGANA_START = 0x3041;
const HIRAGANA_END = 0x3096;
const KATAKANA_START = 0x30a1;
const KATAKANA_END = 0x30f6;
const KANA_OFFSET = KATAKANA_START - HIRAGANA_START;

/** True for CJK ideographs, including the iteration mark 々 and 〆, which take readings. */
export function isKanji(ch) {
  if (!ch) return false;
  const cp = ch.codePointAt(0);
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK Unified Ideographs
    (cp >= 0x3400 && cp <= 0x4dbf) || // Extension A
    (cp >= 0x20000 && cp <= 0x2ebef) || // Extensions B–F
    (cp >= 0xf900 && cp <= 0xfaff) || // Compatibility Ideographs
    cp === 0x3005 || // 々
    cp === 0x3006 // 〆
  );
}

export function isHiragana(ch) {
  const cp = ch?.codePointAt(0);
  return cp >= 0x3041 && cp <= 0x309f;
}

export function isKatakana(ch) {
  const cp = ch?.codePointAt(0);
  return (cp >= 0x30a0 && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff);
}

export function isKana(ch) {
  return isHiragana(ch) || isKatakana(ch);
}

/** True when every character is kana (and the string is not empty). */
export function isAllKana(text) {
  return [...text].length > 0 && [...text].every(isKana);
}

export function hasKanji(text) {
  return [...(text ?? "")].some(isKanji);
}

/** Katakana → hiragana. Leaves ー and other characters untouched. */
export function toHiragana(text) {
  let out = "";
  for (const ch of text ?? "") {
    const cp = ch.codePointAt(0);
    out += cp >= KATAKANA_START && cp <= KATAKANA_END ? String.fromCodePoint(cp - KANA_OFFSET) : ch;
  }
  return out;
}

/** Hiragana → katakana. */
export function toKatakana(text) {
  let out = "";
  for (const ch of text ?? "") {
    const cp = ch.codePointAt(0);
    out += cp >= HIRAGANA_START && cp <= HIRAGANA_END ? String.fromCodePoint(cp + KANA_OFFSET) : ch;
  }
  return out;
}

const SMALL_KANA = new Set([..."ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿ"]);

/** Small kana sit in the upper-right corner of their cell in vertical writing. */
export function isSmallKana(ch) {
  return SMALL_KANA.has(ch);
}

/** Characters that must be rotated 90° when set vertically. */
export function isVerticalRotated(ch) {
  return ch === "ー" || ch === "～" || ch === "〜" || ch === "…" || ch === "‥";
}

/** Unique kanji of a string, in order of first appearance. */
export function extractKanji(text) {
  const seen = new Set();
  const out = [];
  for (const ch of text ?? "") {
    if (isKanji(ch) && ch !== "々" && !seen.has(ch)) {
      seen.add(ch);
      out.push(ch);
    }
  }
  return out;
}

/**
 * Formats a dictionary reading for display.
 * KANJIDIC uses "あか.るい", the Jōyō table "あか-るい"; both become
 * { stem: "あか", okurigana: "るい" }. Leading/trailing "-" mark affixes.
 */
export function splitOkurigana(reading) {
  const prefix = reading.startsWith("-") ? "-" : "";
  const suffix = reading.endsWith("-") && reading.length > 1 ? "-" : "";
  const core = reading.replace(/^-|-$/g, "");
  const sep = core.includes(".") ? "." : core.includes("-") ? "-" : null;
  if (!sep) return { prefix, stem: core, okurigana: "", suffix };
  const [stem, ...rest] = core.split(sep);
  return { prefix, stem, okurigana: rest.join(""), suffix };
}
