// A "scene" is everything needed to render a video: characters with their
// stroke polylines, the frame layout and the timeline. Built from a video
// spec (what the user chose) plus stroke data and a text measuring function.
import { isKana, isKanji, toHiragana } from "./kana.mjs";
import { computeLayout } from "./layout.mjs";
import { FORMATS, TIMING } from "./style.mjs";
import { flattenPath } from "./svg-path.mjs";
import { buildTimeline } from "./timeline.mjs";

export const MAX_VIDEO_CHARS = 8;
export const MAX_MEANING_LENGTH = 120;

export const DEFAULT_OPTIONS = Object.freeze({
  format: "vertical",
  showFurigana: true,
  showMeaning: true,
  speed: "normal",
  voice: "female",
  speakAtStart: true,
  speakAtEnd: true,
});

export class SpecError extends Error {
  constructor(message) {
    super(message);
    this.name = "SpecError";
  }
}

const KANA_ONLY = /^[ぁ-ゟ゠-ヿー]*$/;

/**
 * Validates and normalises a video spec:
 * { text, suffix, segments: [{ text, reading }], meaning, options }.
 * Throws SpecError with a user-readable message when invalid.
 */
export function normalizeSpec(raw) {
  if (!raw || typeof raw !== "object") throw new SpecError("Missing video settings.");
  const text = String(raw.text ?? "").trim();
  const chars = [...text];
  if (!chars.length) throw new SpecError("Enter a kanji or word for the video.");
  if (chars.length > MAX_VIDEO_CHARS) throw new SpecError(`Videos support up to ${MAX_VIDEO_CHARS} characters.`);
  if (!chars.some(isKanji)) throw new SpecError("The video word must contain at least one kanji.");
  if (!chars.every((c) => isKanji(c) || isKana(c))) throw new SpecError("Only kanji and kana can be written in a video.");

  const suffix = String(raw.suffix ?? "").trim();
  if (suffix && (!KANA_ONLY.test(suffix) || [...suffix].length > 3)) throw new SpecError("Invalid suffix.");

  const segments = (Array.isArray(raw.segments) ? raw.segments : []).map((s) => ({
    text: String(s?.text ?? ""),
    reading: toHiragana(String(s?.reading ?? "").trim()),
  }));
  if (segments.map((s) => s.text).join("") !== text) throw new SpecError("The furigana does not match the word.");
  for (const s of segments) {
    if (!KANA_ONLY.test(s.reading)) throw new SpecError(`Furigana must be written in kana: "${s.reading}".`);
    if ([...s.text].some(isKanji) && !s.reading) throw new SpecError(`Enter the reading of ${s.text}.`);
  }

  const meaning = String(raw.meaning ?? "").trim().replace(/\s+/g, " ");
  if (meaning.length > MAX_MEANING_LENGTH) throw new SpecError(`The meaning is too long (max ${MAX_MEANING_LENGTH} characters).`);

  const o = { ...DEFAULT_OPTIONS, ...(raw.options ?? {}) };
  const options = {
    format: FORMATS[o.format] ? o.format : DEFAULT_OPTIONS.format,
    showFurigana: o.showFurigana !== false,
    showMeaning: o.showMeaning !== false,
    speed: TIMING.speeds[o.speed] ? o.speed : DEFAULT_OPTIONS.speed,
    voice: o.voice === "male" ? "male" : "female",
    speakAtStart: o.speakAtStart !== false,
    speakAtEnd: o.speakAtEnd !== false,
  };
  return { text, suffix, segments, meaning, options };
}

/** The full reading of the word as spoken (used for pronunciation). */
export function spokenReading(spec) {
  return spec.segments.map((s) => s.reading || toHiragana(s.text)).join("") + toHiragana(spec.suffix ?? "");
}

/**
 * @param {object} p
 * @param {object} p.spec            normalised spec
 * @param {Record<string, string[]|null>} p.strokeData  KanjiVG paths per character
 * @param {(text: string, font: string) => number} p.measure
 * @param {number} [p.speechDuration]  seconds of one pronunciation clip (0 = silent)
 */
export function buildScene({ spec, strokeData, measure, speechDuration = 0 }) {
  const { width, height } = FORMATS[spec.options.format];
  const chars = [...spec.text];
  const cells = chars.map((char) => {
    const paths = strokeData?.[char];
    return { char, strokes: Array.isArray(paths) && paths.length ? paths.map((d) => flattenPath(d)) : null };
  });

  const segments = [];
  let pos = 0;
  for (const s of spec.segments) {
    const n = [...s.text].length;
    // Kana show themselves as their reading, as in the reference videos (明る い → る, い).
    segments.push({ start: pos, end: pos + n, text: s.reading || toHiragana(s.text) });
    pos += n;
  }

  const layout = computeLayout({
    format: spec.options.format,
    width,
    height,
    count: chars.length,
    segments,
    suffix: spec.suffix ?? "",
    meaning: spec.meaning ?? "",
    measure,
  });
  const timeline = buildTimeline({
    cells: cells.map((c) => ({ strokes: c.strokes })),
    speed: spec.options.speed,
    speechDuration,
    speakAtStart: spec.options.speakAtStart,
    speakAtEnd: spec.options.speakAtEnd,
  });
  return {
    width,
    height,
    format: spec.options.format,
    cells,
    layout,
    timeline,
    options: { showFurigana: spec.options.showFurigana, showMeaning: spec.options.showMeaning },
  };
}
