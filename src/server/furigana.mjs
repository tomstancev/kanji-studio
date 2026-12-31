// Furigana segmentation of words: which reading belongs to which characters.
//
// Dictionary words use the JmdictFurigana alignment. Other words (typed by
// the user) are aligned here from the kanji readings, the way a human would:
// kana in the word anchor the reading, and each kanji takes one of its
// readings, allowing sound changes (rendaku 本→ぼん, gemination 学→がっ).
import { isKanji, toHiragana } from "../shared/kana.mjs";

/**
 * Converts a JmdictFurigana alignment ("0:はく;1:ぶつ;2:かん", "0-1:おとな")
 * into segments covering the whole word: [{ text, reading }], where kana
 * segments have reading "".
 */
export function segmentsFromAlignment(text, segs) {
  const chars = [...text];
  const ruby = new Map(); // start → { end, reading }
  for (const part of segs.split(";").filter(Boolean)) {
    const [range, reading] = part.split(":");
    const [a, b] = range.split("-").map(Number);
    ruby.set(a, { end: Number.isNaN(b) || b === undefined ? a : b, reading });
  }
  const out = [];
  for (let i = 0; i < chars.length; ) {
    const r = ruby.get(i);
    if (r) {
      out.push({ text: chars.slice(i, r.end + 1).join(""), reading: r.reading });
      i = r.end + 1;
    } else {
      out.push({ text: chars[i], reading: "" });
      i++;
    }
  }
  return out;
}

const RENDAKU = {
  か: "が", き: "ぎ", く: "ぐ", け: "げ", こ: "ご",
  さ: "ざ", し: "じ", す: "ず", せ: "ぜ", そ: "ぞ",
  た: "だ", ち: "ぢ", つ: "づ", て: "で", と: "ど",
  は: "ば", ひ: "び", ふ: "ぶ", へ: "べ", ほ: "ぼ",
};
const HANDAKU = { は: "ぱ", ひ: "ぴ", ふ: "ぷ", へ: "ぺ", ほ: "ぽ" };

/** Surface variants of one kanji reading inside a compound. */
export function readingVariants(reading) {
  const r = toHiragana(reading);
  const out = new Set([r]);
  const first = r[0];
  if (RENDAKU[first]) out.add(RENDAKU[first] + r.slice(1));
  if (HANDAKU[first]) out.add(HANDAKU[first] + r.slice(1));
  if (first === "ち") out.add("じ" + r.slice(1));
  if (first === "つ") out.add("ず" + r.slice(1));
  if (r.length >= 2 && /[つちくき]$/.test(r)) out.add(r.slice(0, -1) + "っ");
  return [...out];
}

/** Candidate readings of a kanji (hiragana) from its dictionary record. */
export function kanjiReadingCandidates(info) {
  if (!info) return [];
  const all = [...(info.on ?? []), ...(info.onOther ?? []), ...(info.kun ?? []), ...(info.kunOther ?? [])];
  const out = new Set();
  for (const r of all) {
    const base = r.replace(/^-|-$/g, "");
    const stem = base.split(".")[0];
    for (const v of readingVariants(stem)) out.add(v);
    // Kun readings used with their okurigana absorbed (e.g. 受付 → うけ).
    if (base.includes(".")) for (const v of readingVariants(base.replace(".", ""))) out.add(v);
  }
  return [...out].filter(Boolean);
}

function splitRun(chars, reading, candidatesOf) {
  // Depth-first search for readings of each kanji that concatenate exactly.
  const results = [];
  const walk = (i, pos, acc) => {
    if (results.length > 1) return;
    if (i === chars.length) {
      if (pos === reading.length) results.push(acc);
      return;
    }
    const prev = chars[i - 1];
    const options = chars[i] === "々" && prev ? candidatesOf(prev) : candidatesOf(chars[i]);
    for (const option of options) {
      if (reading.startsWith(option, pos)) walk(i + 1, pos + option.length, [...acc, option]);
    }
  };
  walk(0, 0, []);
  return results.length === 1 ? results[0] : null;
}

/**
 * Aligns `reading` to `text`. Returns segments, or null when the kana in the
 * word do not appear in the reading at all (the reading is wrong).
 * @param {(ch: string) => string[]} candidatesOf  kanji → hiragana readings
 */
export function alignReading(text, reading, candidatesOf = () => []) {
  const chars = [...text];
  const hira = toHiragana(reading);
  const runs = [];
  for (const ch of chars) {
    const kind = isKanji(ch) ? "kanji" : "kana";
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) last.chars.push(ch);
    else runs.push({ kind, chars: [ch] });
  }
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = runs
    .map((r) => (r.kind === "kanji" ? "(.+?)" : `(${escape(toHiragana(r.chars.join("")))})`))
    .join("");
  const match = hira.match(new RegExp(`^${pattern}$`));
  if (!match) return null;

  const out = [];
  runs.forEach((run, idx) => {
    const part = match[idx + 1];
    if (run.kind === "kana") {
      for (const ch of run.chars) out.push({ text: ch, reading: "" });
      return;
    }
    if (run.chars.length === 1) {
      out.push({ text: run.chars[0], reading: part });
      return;
    }
    const split = splitRun(run.chars, part, candidatesOf);
    if (split) run.chars.forEach((ch, k) => out.push({ text: ch, reading: split[k] }));
    else out.push({ text: run.chars.join(""), reading: part }); // e.g. jukujikun 今日 → きょう
  });
  return out;
}

/** The full reading of a segmented word (kana segments read as themselves). */
export function readingOfSegments(segments) {
  return segments.map((s) => (s.reading ? s.reading : toHiragana(s.text))).join("");
}
