import assert from "node:assert/strict";
import { test } from "node:test";
import { isTrusted, rejectReason, scoreSentence } from "../scripts/lib/sentence-quality.mjs";

test("accepts a short natural sentence", () => {
  assert.equal(rejectReason("明日は雨です。"), null);
  assert.equal(rejectReason("駅はどこですか？"), null);
});

test("rejects sentences that would show non-Japanese text or are unsuitable", () => {
  assert.equal(rejectReason("Tomは学生です。"), "latin");
  assert.equal(rejectReason("明日は雨"), "too-short");
  assert.equal(rejectReason("明日は雨が降るでしょう"), "no-ending");
  assert.equal(rejectReason("あいうえおかきくけこ。"), "no-kanji");
  assert.equal(rejectReason("明日（あした）は雨です。"), "parenthetical");
  assert.equal(rejectReason("明日は雨です。".repeat(8)), "too-long");
});

test("rejects tagged classical, proverb or unchecked sentences", () => {
  assert.equal(rejectReason("明日は雨です。", ["proverb"]), "tag:proverb");
  assert.match(rejectReason("明日は雨です。", ["@needs native check"]), /^tag:/);
});

const base = {
  text: "明日は雨です。",
  tags: [],
  nativeOwner: false,
  nativeOk: 0,
  otherOk: 0,
  negativeReviews: 0,
  hasAudio: false,
  checkedIndex: false,
  orphan: false,
  base: "unknown",
  isJoyo: () => true,
};

test("trusts sentences by native speakers or reviewed ones only", () => {
  assert.equal(isTrusted(base), false);
  assert.equal(isTrusted({ ...base, nativeOwner: true }), true);
  assert.equal(isTrusted({ ...base, nativeOk: 1 }), true);
  assert.equal(isTrusted({ ...base, nativeOwner: true, negativeReviews: 1 }), false);
});

test("scores native, reviewed sentences above unreviewed ones", () => {
  const good = scoreSentence({ ...base, nativeOwner: true, nativeOk: 2, hasAudio: true });
  const plain = scoreSentence(base);
  assert.ok(good > plain);
  const rareKanji = scoreSentence({ ...base, isJoyo: (c) => c !== "雨" });
  assert.ok(rareKanji < plain);
});
