// Renders real frames with the shared renderer (as the exporter does) and
// checks what appears in them by colour.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createCanvas, createMeasure } from "../src/server/video/canvas.mjs";
import { renderFrame } from "../src/shared/renderer.mjs";
import { buildScene, normalizeSpec } from "../src/shared/scene.mjs";

const measure = createMeasure();
// Two simple strokes stand in for KanjiVG data.
const strokeData = { 女: ["M20,30 L90,30", "M50,10 L50,100"] };

function frame(options, at) {
  const spec = normalizeSpec({
    text: "女",
    segments: [{ text: "女", reading: "おんな" }],
    meaning: "woman, female",
    options,
  });
  const scene = buildScene({ spec, strokeData, measure });
  const canvas = createCanvas(scene.width, scene.height);
  const ctx = canvas.getContext("2d");
  const t = at === "end" ? scene.timeline.duration - 0.01 : at(scene);
  renderFrame(ctx, scene, t);
  return { data: ctx.getImageData(0, 0, scene.width, scene.height).data, scene };
}

function count(data, test) {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (test(data[i], data[i + 1], data[i + 2])) n++;
  return n;
}
const isFurigana = (r, g, b) => g > 100 && g - r > 60 && g - b > 40; // #18883e
const isMeaning = (r, g, b) => r > 200 && g < 60 && b > 30 && b < 110; // #ff163a
const isPen = (r, g, b) => r > 200 && g > 30 && g < 80 && b > 30 && b < 80; // #ee3333
const isWhite = (r, g, b) => r > 240 && g > 240 && b > 240;

test("draws furigana, meaning and white strokes on black", () => {
  const { data } = frame({}, "end");
  assert.deepEqual([...data.slice(0, 3)], [0, 0, 0], "black background");
  assert.ok(count(data, isFurigana) > 500, "green furigana");
  assert.ok(count(data, isMeaning) > 500, "red meaning");
  assert.ok(count(data, isWhite) > 1000, "white strokes");
});

test("Furigana unchecked → no furigana in the video", () => {
  const { data } = frame({ showFurigana: false }, "end");
  assert.equal(count(data, isFurigana), 0);
  assert.ok(count(data, isMeaning) > 500);
});

test("English Translation unchecked → no meaning in the video", () => {
  const { data } = frame({ showMeaning: false }, "end");
  assert.equal(count(data, isMeaning), 0);
  assert.ok(count(data, isFurigana) > 500);
});

test("shows the red pen tip while a stroke is being written", () => {
  const { data } = frame({}, (scene) => {
    const s = scene.timeline.cells[0].strokes[0];
    return (s.start + s.end) / 2;
  });
  assert.ok(count(data, isPen) > 50, "pen dot");
  assert.equal(count(frame({}, "end").data, isPen), 0, "no pen once finished");
});

test("horizontal frames are 1920×1080", () => {
  const { scene } = frame({ format: "horizontal" }, "end");
  assert.deepEqual([scene.width, scene.height], [1920, 1080]);
});
