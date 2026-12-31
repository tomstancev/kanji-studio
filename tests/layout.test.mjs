import assert from "node:assert/strict";
import { test } from "node:test";
import { computeLayout, wrapText } from "../src/shared/layout.mjs";
import { FORMATS } from "../src/shared/style.mjs";
import { fakeMeasure } from "./helpers.mjs";

function layout(format, count, { meaning = "woman, female", segments, suffix = "" } = {}) {
  const { width, height } = FORMATS[format];
  const segs = segments ?? Array.from({ length: count }, (_, i) => ({ start: i, end: i + 1, text: "かん" }));
  return { width, height, ...computeLayout({ format, width, height, count, segments: segs, suffix, meaning, measure: fakeMeasure }) };
}

const inside = (l, x, y) => x >= 0 && y >= 0 && x <= l.width && y <= l.height;

test("vertical: one kanji fills ~72% of the width, centred like the references", () => {
  const l = layout("vertical", 1);
  const [box] = l.boxes;
  assert.ok(Math.abs(box.size / l.width - 0.72) < 0.01);
  assert.ok(Math.abs(box.x + box.size / 2 - l.width / 2) < 1);
  // Furigana column to the left of the box, meaning below it.
  for (const c of l.furigana.chars) assert.ok(c.x < box.x && inside(l, c.x, c.y));
  assert.ok(l.meaning.lines[0].y > box.y + box.size);
});

test("vertical: several characters are stacked without overlap and fit the frame", () => {
  for (const n of [2, 3, 5, 8]) {
    const l = layout("vertical", n);
    for (let i = 0; i < n; i++) {
      const b = l.boxes[i];
      assert.ok(inside(l, b.x, b.y) && inside(l, b.x + b.size, b.y + b.size), `box ${i} of ${n}`);
      if (i) assert.ok(b.y >= l.boxes[i - 1].y + l.boxes[i - 1].size - 0.01, `overlap ${i} of ${n}`);
    }
    const last = l.boxes[n - 1];
    for (const line of l.meaning.lines) assert.ok(line.y > last.y + last.size && line.y < l.height);
  }
});

test("vertical furigana stays next to its own character", () => {
  const l = layout("vertical", 3, {
    segments: [
      { start: 0, end: 1, text: "はく" },
      { start: 1, end: 2, text: "ぶつ" },
      { start: 2, end: 3, text: "かん" },
    ],
  });
  const chars = l.furigana.chars;
  assert.equal(chars.length, 6);
  chars.forEach((c, i) => {
    const box = l.boxes[Math.floor(i / 2)];
    assert.ok(c.y > box.y && c.y < box.y + box.size, `${c.ch} beside box`);
  });
});

test("horizontal: boxes in a row, readings above, meaning below", () => {
  const l = layout("horizontal", 3);
  for (let i = 1; i < 3; i++) assert.ok(l.boxes[i].x >= l.boxes[i - 1].x + l.boxes[i - 1].size);
  const right = l.boxes[2].x + l.boxes[2].size;
  assert.ok(l.boxes[0].x > 0 && right < l.width);
  for (const item of l.furigana.items) assert.ok(item.y < l.boxes[0].y);
  assert.ok(l.meaning.lines[0].y > l.boxes[0].y + l.boxes[0].size);
  assert.ok(layout("horizontal", 8).boxes.every((b) => b.x + b.size <= 1920));
});

test("suru-verbs get a small する beside the last box", () => {
  const l = layout("vertical", 2, { suffix: "する" });
  assert.equal(l.suffix.chars.length, 2);
  const last = l.boxes[1];
  for (const c of l.suffix.chars) assert.ok(c.x > last.x + last.size);
});

test("no meaning → no meaning layout", () => {
  assert.equal(layout("vertical", 1, { meaning: "" }).meaning, null);
});

test("wraps long meanings after a comma", () => {
  const measure = (s) => s.length * 10;
  assert.deepEqual(wrapText("woman, female, feminine gender", 200, measure), ["woman, female,", "feminine gender"]);
  assert.deepEqual(wrapText("museum", 200, measure), ["museum"]);
});
