import assert from "node:assert/strict";
import { test } from "node:test";
import { alignReading, readingOfSegments, readingVariants } from "../src/server/furigana.mjs";

const READINGS = {
  博: ["はく"],
  物: ["ぶつ", "もつ", "もの"],
  館: ["かん"],
  今: ["こん", "いま"],
  日: ["にち", "じつ", "ひ", "か"],
  学: ["がく"],
  校: ["こう"],
};
const candidatesOf = (ch) => READINGS[ch] ?? [];

test("aligns okurigana words", () => {
  assert.deepEqual(alignReading("明るい", "あかるい", candidatesOf), [
    { text: "明", reading: "あか" },
    { text: "る", reading: "" },
    { text: "い", reading: "" },
  ]);
});

test("splits kanji compounds using each kanji's readings", () => {
  assert.deepEqual(alignReading("博物館", "はくぶつかん", candidatesOf), [
    { text: "博", reading: "はく" },
    { text: "物", reading: "ぶつ" },
    { text: "館", reading: "かん" },
  ]);
});

test("keeps irregular readings (jukujikun) on the whole word", () => {
  assert.deepEqual(alignReading("今日", "きょう", candidatesOf), [{ text: "今日", reading: "きょう" }]);
});

test("returns null when the reading cannot belong to the word", () => {
  assert.equal(alignReading("明るい", "くらい", candidatesOf), null);
});

test("generates sound-change variants (rendaku, gemination)", () => {
  const v = readingVariants("はく");
  for (const r of ["はく", "ばく", "ぱく", "はっ"]) assert.ok(v.includes(r), r);
  assert.ok(readingVariants("がく").includes("がっ"));
});

test("joins segments back into the full reading", () => {
  const segs = alignReading("明るい", "あかるい", candidatesOf);
  assert.equal(readingOfSegments(segs), "あかるい");
});
