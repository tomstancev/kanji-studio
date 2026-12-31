import assert from "node:assert/strict";
import { test } from "node:test";
import { buildScene, DEFAULT_OPTIONS, normalizeSpec, SpecError, spokenReading } from "../src/shared/scene.mjs";
import { fakeMeasure } from "./helpers.mjs";

const akarui = {
  text: "明るい",
  segments: [
    { text: "明", reading: "あか" },
    { text: "る", reading: "" },
    { text: "い", reading: "" },
  ],
  meaning: "bright, light",
};

test("Furigana and English translation are both on by default", () => {
  assert.equal(DEFAULT_OPTIONS.showFurigana, true);
  assert.equal(DEFAULT_OPTIONS.showMeaning, true);
  const spec = normalizeSpec(akarui);
  assert.equal(spec.options.showFurigana, true);
  assert.equal(spec.options.showMeaning, true);
  assert.equal(spec.options.format, "vertical");
});

test("each option can be switched off independently", () => {
  const a = normalizeSpec({ ...akarui, options: { showFurigana: false } });
  assert.deepEqual([a.options.showFurigana, a.options.showMeaning], [false, true]);
  const b = normalizeSpec({ ...akarui, options: { showMeaning: false } });
  assert.deepEqual([b.options.showFurigana, b.options.showMeaning], [true, false]);
});

test("rejects invalid video settings with readable messages", () => {
  const bad = [
    { ...akarui, text: "" },
    { ...akarui, text: "あかるい", segments: [{ text: "あかるい", reading: "" }] },
    { ...akarui, text: "abc", segments: [{ text: "abc", reading: "" }] },
    { ...akarui, segments: [{ text: "明", reading: "あか" }] }, // does not cover the word
    { ...akarui, segments: [{ text: "明", reading: "" }, { text: "るい", reading: "" }] }, // no reading for 明
    { ...akarui, segments: [{ text: "明", reading: "aka" }, { text: "るい", reading: "" }] },
    { ...akarui, meaning: "x".repeat(121) },
    { ...akarui, text: "一二三四五六七八九", segments: [{ text: "一二三四五六七八九", reading: "いち" }] },
  ];
  for (const spec of bad) assert.throws(() => normalizeSpec(spec), SpecError, JSON.stringify(spec).slice(0, 60));
});

test("normalises katakana furigana to hiragana and unknown options to defaults", () => {
  const spec = normalizeSpec({
    ...akarui,
    segments: [{ text: "明", reading: "アカ" }, { text: "る", reading: "" }, { text: "い", reading: "" }],
    options: { format: "square", speed: "warp", voice: "robot" },
  });
  assert.equal(spec.segments[0].reading, "あか");
  assert.equal(spec.options.format, "vertical");
  assert.equal(spec.options.speed, "normal");
  assert.equal(spec.options.voice, "female");
});

test("spoken reading joins furigana, kana and the suffix", () => {
  assert.equal(spokenReading(normalizeSpec(akarui)), "あかるい");
  const annai = normalizeSpec({
    text: "案内",
    suffix: "する",
    segments: [{ text: "案", reading: "あん" }, { text: "内", reading: "ない" }],
  });
  assert.equal(spokenReading(annai), "あんないする");
});

test("builds a renderable scene in both formats", () => {
  const strokeData = { 明: ["M10,10 L90,10", "M10,50 L90,50"], る: ["M20,20 L80,80"], い: null };
  for (const format of ["vertical", "horizontal"]) {
    const spec = normalizeSpec({ ...akarui, options: { format } });
    const scene = buildScene({ spec, strokeData, measure: fakeMeasure, speechDuration: 0.5 });
    assert.equal(scene.width, format === "vertical" ? 1080 : 1920);
    assert.equal(scene.height, format === "vertical" ? 1920 : 1080);
    assert.equal(scene.cells.length, 3);
    assert.equal(scene.cells[2].strokes, null, "い has no stroke data here → typeset");
    assert.equal(scene.layout.boxes.length, 3);
    assert.equal(scene.timeline.speech.length, 2);
  }
});
