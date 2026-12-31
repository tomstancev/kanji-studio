import assert from "node:assert/strict";
import { test } from "node:test";
import { captionMeaning, cleanGloss, isCommonForm, isUsableForm, readingsForForm } from "../src/server/entries.mjs";

test("cleans glosses for video captions", () => {
  assert.equal(cleanGloss("(hard) candy"), "candy");
  assert.equal(cleanGloss("TV (abbr. of television)"), "TV");
  assert.equal(cleanGloss("to take (e.g. a photo)"), "to take (a photo)");
  assert.equal(cleanGloss("guidance (esp. for students) and counseling services"), "guidance and counseling services");
});

test("builds a short caption from the first senses", () => {
  const entry = {
    s: [
      { en: ["woman", "female"], pos: [] },
      { en: ["girlfriend", "mistress"], pos: [] },
    ],
  };
  assert.equal(captionMeaning(entry), "woman, female");
  const thin = { s: [{ en: ["rain"], pos: [] }, { en: ["rainy day"], pos: [] }] };
  assert.equal(captionMeaning(thin), "rain, rainy day");
});

test("applies reading restrictions and info tags", () => {
  // Readings: 0 → all forms, 1 → kana only, 2 → only form 1; reading 3 is a rare form (rk).
  const entry = { k: ["明日", "明くる日"], r: ["あした", "アシタ", "あくるひ", "みょうにち"], rr: [1, 0, [1], 1], ri: { 3: "rk" } };
  assert.deepEqual(readingsForForm(entry, 0), ["あした"]);
  assert.deepEqual(readingsForForm(entry, 1), ["あした", "あくるひ"]);
});

test("recognises search-only and uncommon written forms", () => {
  const entry = { k: ["助", "女"], b: 1, kp: [0], ki: { 1: "sK" } };
  assert.equal(isUsableForm(entry, 0), true);
  assert.equal(isUsableForm(entry, 1), false);
  assert.equal(isCommonForm(entry, 0), true);
  assert.equal(isCommonForm(entry, 1), false);
  assert.equal(isCommonForm({ k: ["x"] }, 0), false);
});
