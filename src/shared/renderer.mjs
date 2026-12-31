// Draws one frame of a stroke-order video onto a 2D canvas context.
// The same code runs in the browser (live preview) and in Node with
// @napi-rs/canvas (MP4 export), so what you preview is what you export.
import { COLORS, FONTS, KANJIVG_SIZE, STROKE, TIMING } from "./style.mjs";
import { fontString } from "./layout.mjs";
import { pointAt, tracePolyline } from "./svg-path.mjs";
import { frameState } from "./timeline.mjs";

const metricsCache = new Map();

/**
 * Vertical offset that centres glyphs on a y coordinate. Measured from the
 * font itself rather than relying on textBaseline = "middle", whose meaning
 * differs slightly between canvas implementations.
 */
function centerOffset(ctx, font, kind) {
  const key = `${font}|${kind}`;
  let offset = metricsCache.get(key);
  if (offset === undefined) {
    ctx.save();
    ctx.font = font;
    ctx.textBaseline = "alphabetic";
    const m = ctx.measureText(kind === "latin" ? "H" : "国");
    ctx.restore();
    offset = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    if (!Number.isFinite(offset) || offset <= 0) offset = 0;
    metricsCache.set(key, offset);
  }
  return offset;
}

function fillCentered(ctx, text, x, y, font, kind = "cjk") {
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, x, y + centerOffset(ctx, font, kind));
}

function drawGrid(ctx, box, scene) {
  const unit = Math.min(scene.width, scene.height);
  const lw = Math.max(1, STROKE.gridLine * unit);
  ctx.save();
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = lw;
  ctx.setLineDash(STROKE.gridDash.map((d) => Math.max(1, d * unit)));
  const { x, y, size } = box;
  ctx.beginPath();
  ctx.rect(x + lw / 2, y + lw / 2, size - lw, size - lw);
  ctx.moveTo(x + size / 2, y);
  ctx.lineTo(x + size / 2, y + size);
  ctx.moveTo(x, y + size / 2);
  ctx.lineTo(x + size, y + size / 2);
  ctx.stroke();
  ctx.restore();
}

function strokeAll(ctx, strokes, color, progress = null) {
  ctx.strokeStyle = color;
  ctx.beginPath();
  strokes.forEach((poly, i) => {
    const p = progress ? progress[i] : 1;
    if (p > 0) tracePolyline(ctx, poly, p >= 1 ? Infinity : p * poly.length);
  });
  ctx.stroke();
}

function drawStrokeCell(ctx, cell, box, active, state) {
  ctx.save();
  ctx.translate(box.x, box.y);
  const s = box.size / KANJIVG_SIZE;
  ctx.scale(s, s);
  ctx.lineWidth = STROKE.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (!active) {
    strokeAll(ctx, cell.strokes, COLORS.ink);
  } else {
    strokeAll(ctx, cell.strokes, COLORS.ghost);
    strokeAll(ctx, cell.strokes, COLORS.ink, state.progress);
    if (state.penStroke >= 0) {
      const poly = cell.strokes[state.penStroke];
      const p = pointAt(poly, state.progress[state.penStroke] * poly.length);
      ctx.fillStyle = COLORS.pen;
      ctx.beginPath();
      ctx.arc(p.x, p.y, STROKE.penRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Characters without stroke data are typeset and revealed top-to-bottom. */
function drawGlyphCell(ctx, cell, box, active, state) {
  const font = fontString(FONTS.glyph, box.size * 0.78);
  const cx = box.x + box.size / 2;
  const cy = box.y + box.size / 2;
  if (!active) {
    ctx.fillStyle = COLORS.ink;
    fillCentered(ctx, cell.char, cx, cy, font);
    return;
  }
  ctx.fillStyle = COLORS.ghost;
  fillCentered(ctx, cell.char, cx, cy, font);
  const p = state.progress[0] ?? 0;
  if (p > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.size, box.size * p);
    ctx.clip();
    ctx.fillStyle = COLORS.ink;
    fillCentered(ctx, cell.char, cx, cy, font);
    ctx.restore();
  }
}

function drawVerticalChars(ctx, chars, color, font) {
  ctx.fillStyle = color;
  for (const c of chars) {
    const f = fontString(font, c.size);
    if (c.rotate) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(Math.PI / 2);
      fillCentered(ctx, c.ch, 0, 0, f);
      ctx.restore();
    } else if (c.small) {
      // Small kana (ゃ, っ …) sit towards the upper right in vertical writing.
      fillCentered(ctx, c.ch, c.x + 0.14 * c.size, c.y - 0.12 * c.size, f);
    } else {
      fillCentered(ctx, c.ch, c.x, c.y, f);
    }
  }
}

/**
 * @param {CanvasRenderingContext2D} ctx  context sized scene.width × scene.height
 *        (apply a scale transform first to draw a smaller preview)
 * @param {object} scene  from buildScene()
 * @param {number} t      time in seconds
 */
export function renderFrame(ctx, scene, t) {
  const { width, height, layout, cells, timeline, options } = scene;
  const state = frameState(timeline, t);

  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, width, height);

  layout.boxes.forEach((box) => drawGrid(ctx, box, scene));
  cells.forEach((cell, i) => {
    const active = i === state.active;
    if (cell.strokes) drawStrokeCell(ctx, cell, layout.boxes[i], active, state);
    else drawGlyphCell(ctx, cell, layout.boxes[i], active, state);
  });

  if (options.showFurigana) {
    const f = layout.furigana;
    if (f.vertical) drawVerticalChars(ctx, f.chars, COLORS.furigana, FONTS.furigana);
    else {
      ctx.fillStyle = COLORS.furigana;
      for (const item of f.items) fillCentered(ctx, item.text, item.x, item.y, fontString(FONTS.furigana, item.size));
    }
  }

  if (layout.suffix) {
    const sfx = layout.suffix;
    if (sfx.vertical) drawVerticalChars(ctx, sfx.chars, COLORS.suffix, FONTS.suffix);
    else {
      ctx.fillStyle = COLORS.suffix;
      ctx.font = fontString(FONTS.suffix, sfx.size);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(sfx.text, sfx.x, sfx.y + centerOffset(ctx, ctx.font, "cjk"));
    }
  }

  if (options.showMeaning && layout.meaning) {
    ctx.fillStyle = COLORS.meaning;
    const font = fontString(FONTS.meaning, layout.meaning.size);
    for (const line of layout.meaning.lines) fillCentered(ctx, line.text, line.x, line.y, font, "latin");
  }
}

export { TIMING };
