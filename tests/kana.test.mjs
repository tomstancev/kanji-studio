import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractKanji,
  hasKanji,
  isKana,
  isKanji,
  isSmallKana,
  isVerticalRotated,
  splitOkurigana,
  toHiragana,
  toKatakana,
} from "../src/shared/kana.mjs";

test("classifies kanji and kana", () => {
  assert.equal(isKanji("明"), true);
  assert.equal(isKanji("々"), true);
  assert.equal(isKanji("あ"), false);
  assert.equal(isKanji("A"), false);
  assert.equal(isKana("あ"), true);
  assert.equal(isKana("ア"), true);
  assert.equal(isKana("ー"), true);
  assert.equal(isKana("明"), false);
  assert.equal(hasKanji("あかるい"), false);
  assert.equal(hasKanji("明るい"), true);
});

test("converts between hiragana and katakana", () => {
  assert.equal(toHiragana("メイ"), "めい");
  assert.equal(toHiragana("ミョウ"), "みょう");
  assert.equal(toKatakana("めい"), "メイ");
  assert.equal(toHiragana("あかるい"), "あかるい");
});

test("extracts each distinct kanji in order, ignoring other characters", () => {
  assert.deepEqual(extractKanji("日本語の日々、明日 abc"), ["日", "本", "語", "明"]);
  assert.deepEqual(extractKanji("ひらがな only"), []);
});

test("splits KANJIDIC-style kun readings", () => {
  assert.deepEqual(splitOkurigana("あか.るい"), { prefix: "", stem: "あか", okurigana: "るい", suffix: "" });
  assert.deepEqual(splitOkurigana("-ぐるま"), { prefix: "-", stem: "ぐるま", okurigana: "", suffix: "" });
});

test("knows small and rotated kana for vertical furigana", () => {
  assert.equal(isSmallKana("ゃ"), true);
  assert.equal(isSmallKana("っ"), true);
  assert.equal(isSmallKana("や"), false);
  assert.equal(isVerticalRotated("ー"), true);
  assert.equal(isVerticalRotated("あ"), false);
});
