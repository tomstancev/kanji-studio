// Frame layout for the stroke-order videos.
//
// Vertical (9:16) follows the reference shorts: characters stacked in a
// column of grid boxes, the reading written vertically in green to the left
// of each character, the English meaning in red below. Horizontal (16:9) is
// the same design turned for a wide frame: boxes in a row, the reading above
// each box, the meaning below.
import { FONTS } from "./style.mjs";
import { isSmallKana, isVerticalRotated } from "./kana.mjs";

export const fontString = (font, size) => `${font.weight} ${Math.round(size * 100) / 100}px "${font.family}"`;

/**
 * Splits `text` into lines no wider than `maxWidth`, preferring a single
 * break right after a comma ("woman, female," / "feminine gender").
 */
export function wrapText(text, maxWidth, measure) {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean) return [];
  if (measure(clean) <= maxWidth) return [clean];

  const twoLineSplit = (separator) => {
    let best = null;
    let idx = clean.indexOf(separator);
    while (idx !== -1) {
      const cut = idx + separator.length;
      const a = clean.slice(0, cut).trim();
      const b = clean.slice(cut).trim();
      const w = Math.max(measure(a), measure(b));
      if (a && b && w <= maxWidth && (!best || w < best.w)) best = { lines: [a, b], w };
      idx = clean.indexOf(separator, idx + 1);
    }
    return best?.lines ?? null;
  };
  const split = twoLineSplit(", ") ?? twoLineSplit(" ");
  if (split) return split;

  // Greedy wrap (three or more lines; the caller shrinks the font).
  const lines = [];
  let current = "";
  for (const word of clean.split(" ")) {
    const next = current ? `${current} ${word}` : word;
    if (current && measure(next) > maxWidth) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  if (current) lines.push(current);
  return lines;
}

function fitMeaning(text, baseSize, maxWidth, measure, maxLines = 2) {
  let size = baseSize;
  let lines = wrapText(text, maxWidth, (s) => measure(s, fontString(FONTS.meaning, size)));
  // Shrink until it fits in two lines (or reaches 60 % of the base size).
  while (lines.length > maxLines && size > baseSize * 0.6) {
    size *= 0.94;
    lines = wrapText(text, maxWidth, (s) => measure(s, fontString(FONTS.meaning, size)));
  }
  // A single word wider than the frame: scale it down to fit.
  const widest = Math.max(...lines.map((l) => measure(l, fontString(FONTS.meaning, size))), 0);
  if (widest > maxWidth) size *= maxWidth / widest;
  return { lines, size };
}

/** Places a vertical reading so that it never runs into its neighbours. */
function verticalReading(text, centerX, centerY, available, baseSize) {
  const chars = [...text];
  const n = chars.length;
  let size = baseSize;
  let pitch = 1.39 * size; // reference: ~62 px per kana for a 37 px wide glyph (480 px frame)
  const extent = () => (n - 1) * pitch + size;
  if (n > 1 && extent() > available) pitch = Math.max(1.05 * size, (available - size) / (n - 1));
  if (extent() > available) {
    size = available / (1.05 * (n - 1) + 1);
    pitch = 1.05 * size;
  }
  const first = centerY - ((n - 1) * pitch) / 2;
  return chars.map((ch, k) => ({
    ch,
    x: centerX,
    y: first + k * pitch,
    size,
    small: isSmallKana(ch),
    rotate: isVerticalRotated(ch),
  }));
}

function verticalLayout({ width: W, height: H, count, segments, suffix, meaning, measure }) {
  let box;
  let gap = 0;
  if (count === 1) box = 0.72 * W;
  else {
    gap = 0.018 * H;
    box = Math.min(0.475 * W, (0.575 * H - (count - 1) * gap) / count);
  }
  const columnHeight = count * box + (count - 1) * gap;
  const top = 0.412 * H - columnHeight / 2;
  const left = (W - box) / 2;
  const boxes = Array.from({ length: count }, (_, i) => ({ x: left, y: top + i * (box + gap), size: box }));
  const bottom = top + columnHeight;

  const furiganaSize = Math.min(0.093 * W, 0.55 * box);
  const columnX = Math.min(0.09 * W, left - 0.62 * furiganaSize);
  const furigana = [];
  for (const seg of segments) {
    const y0 = boxes[seg.start].y;
    const y1 = boxes[seg.end - 1].y + box;
    furigana.push(...verticalReading(seg.text, columnX, (y0 + y1) / 2, y1 - y0 + 0.8 * gap, furiganaSize));
  }

  let suffixLayout = null;
  if (suffix) {
    const last = boxes[count - 1];
    const size = furiganaSize;
    const chars = [...suffix];
    const pitch = 1.38 * size;
    const lastY = last.y + box - 0.081 * W;
    suffixLayout = {
      vertical: true,
      chars: chars.map((ch, k) => ({
        ch,
        x: last.x + box + 0.046 * W,
        y: lastY - (chars.length - 1 - k) * pitch,
        size,
        small: isSmallKana(ch),
        rotate: isVerticalRotated(ch),
      })),
    };
  }

  let meaningLayout = null;
  if (meaning) {
    const { lines, size } = fitMeaning(meaning, 0.077 * W, 0.86 * W, measure);
    const lineHeight = 1.28 * size;
    const firstY = Math.max(0.796 * H, bottom + 0.075 * H);
    meaningLayout = { lines: lines.map((text, i) => ({ text, x: W / 2, y: firstY + i * lineHeight })), size };
  }
  return { boxes, furigana: { vertical: true, chars: furigana }, suffix: suffixLayout, meaning: meaningLayout };
}

function horizontalLayout({ width: W, height: H, count, segments, suffix, meaning, measure }) {
  let box;
  let gap = 0;
  if (count === 1) box = 0.58 * H;
  else {
    gap = 0.02 * W;
    box = Math.min(0.5 * H, (0.84 * W - (count - 1) * gap) / count);
  }
  const rowWidth = count * box + (count - 1) * gap;
  const left = (W - rowWidth) / 2;
  const top = 0.45 * H - box / 2;
  const boxes = Array.from({ length: count }, (_, i) => ({ x: left + i * (box + gap), y: top, size: box }));

  const baseSize = Math.min(0.07 * H, 0.5 * box);
  const items = [];
  for (const seg of segments) {
    const x0 = boxes[seg.start].x;
    const x1 = boxes[seg.end - 1].x + box;
    const available = x1 - x0 + 0.8 * gap;
    let size = baseSize;
    const w = measure(seg.text, fontString(FONTS.furigana, size));
    if (w > available) size *= available / w;
    items.push({ text: seg.text, x: (x0 + x1) / 2, y: top - 0.035 * H - baseSize / 2, size });
  }

  let suffixLayout = null;
  if (suffix) {
    const last = boxes[count - 1];
    suffixLayout = {
      vertical: false,
      text: suffix,
      x: last.x + box + 0.012 * W,
      y: last.y + box - 0.06 * H,
      size: baseSize,
    };
  }

  let meaningLayout = null;
  if (meaning) {
    const { lines, size } = fitMeaning(meaning, 0.068 * H, 0.85 * W, measure);
    const lineHeight = 1.25 * size;
    const firstY = top + box + 0.09 * H;
    meaningLayout = { lines: lines.map((text, i) => ({ text, x: W / 2, y: firstY + i * lineHeight })), size };
  }
  return { boxes, furigana: { vertical: false, items }, suffix: suffixLayout, meaning: meaningLayout };
}

/**
 * @param {object} p
 * @param {"vertical"|"horizontal"} p.format
 * @param {number} p.width
 * @param {number} p.height
 * @param {number} p.count       number of character boxes
 * @param {{start:number,end:number,text:string}[]} p.segments  reading per box range
 * @param {string} p.suffix      small trailing kana (する) or ""
 * @param {string} p.meaning     English meaning or "" (omitted)
 * @param {(text:string, font:string) => number} p.measure  text width
 */
export function computeLayout(p) {
  if (p.count < 1) throw new Error("Nothing to lay out");
  return p.format === "horizontal" ? horizontalLayout(p) : verticalLayout(p);
}
