// Japanese data checks against the built database (skipped until
// `npm run setup` has been run).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { kanjiService, NEEDS_DB } from "./helpers.mjs";

const JAPANESE_ONLY = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆、。！？「」『』・…]+$/u;
const readingsOf = (list) => list.map((r) => r.reading);

describe("kanji lookup", { skip: NEEDS_DB }, () => {
  test("明: official on'yomi and kun'yomi in hiragana, English meanings", async () => {
    const svc = await kanjiService();
    const [k] = svc.lookup("明").kanji;
    assert.equal(k.char, "明");
    assert.deepEqual(readingsOf(k.readings.on), ["めい", "みょう"]);
    assert.ok(readingsOf(k.readings.kun).includes("あか.るい"));
    assert.ok(readingsOf(k.readings.kun).includes("あき.らか"));
    assert.ok(k.meanings.includes("bright"));
    assert.equal(k.strokes, 8);
    assert.equal(k.joyo, true);
  });

  test("no romaji or katakana in the displayed readings", async () => {
    const svc = await kanjiService();
    for (const k of svc.lookup("明生行雨食学").kanji) {
      for (const r of [...k.readings.on, ...k.readings.kun]) {
        assert.match(r.reading, /^[\p{Script=Hiragana}.\-ー]+$/u, `${k.char}: ${r.reading}`);
      }
    }
  });

  test("marks limited-use official readings (雨: あま)", async () => {
    const svc = await kanjiService();
    const [k] = svc.lookup("雨").kanji;
    const ama = k.readings.kun.find((r) => r.reading === "あま");
    assert.ok(ama?.special);
    assert.equal(k.readings.kun.find((r) => r.reading === "あめ").special, false);
  });

  test("vocabulary and sentences are Japanese only and use the kanji", async () => {
    const svc = await kanjiService();
    for (const k of svc.lookup("明女食駅雨").kanji) {
      assert.ok(k.vocabulary.length >= 5, `${k.char}: vocabulary`);
      assert.ok(k.sentences.length >= 3, `${k.char}: sentences`);
      for (const v of k.vocabulary) {
        assert.ok(v.text.includes(k.char), v.text);
        assert.match(v.text, JAPANESE_ONLY, v.text);
      }
      for (const s of k.sentences) {
        assert.ok(s.text.includes(k.char), s.text);
        assert.match(s.text, JAPANESE_ONLY, s.text);
      }
    }
  });

  test("everyday words come first (明るい and 説明 for 明)", async () => {
    const svc = await kanjiService();
    const words = svc.lookup("明").kanji[0].vocabulary.map((v) => v.text);
    assert.ok(words.includes("明るい"));
    assert.ok(words.includes("説明"));
  });

  test("looks up every distinct kanji of the input, ignoring other text", async () => {
    const svc = await kanjiService();
    assert.deepEqual(svc.lookup("日本語 abc 日本").kanji.map((k) => k.char), ["日", "本", "語"]);
    const many = svc.lookup("一二三四五六七八九十百千万円");
    assert.equal(many.kanji.length, 12);
    assert.equal(many.truncated, true);
  });

  test("jōyō variants: 籠, 𠮟 and 叱 are jōyō kanji", async () => {
    const svc = await kanjiService();
    for (const c of ["籠", "𠮟", "叱"]) assert.equal(svc.getKanjiInfo(c)?.joyo, true, c);
  });

  test("works for kanji outside the jōyō list", async () => {
    const svc = await kanjiService();
    const [k] = svc.lookup("飴").kanji;
    assert.equal(k.found, true);
    assert.equal(k.joyo, false);
    assert.ok(readingsOf(k.readings.kun).includes("あめ"));
  });
});

describe("video word details", { skip: NEEDS_DB }, () => {
  test("okurigana word: 明るい → 明(あか)るい", async () => {
    const svc = await kanjiService();
    const [c] = svc.wordInfo("明るい").candidates;
    assert.equal(c.reading, "あかるい");
    assert.deepEqual(c.segments, [
      { text: "明", reading: "あか" },
      { text: "る", reading: "" },
      { text: "い", reading: "" },
    ]);
    assert.match(c.meaning, /bright/);
  });

  test("compound: 博物館 → はく・ぶつ・かん", async () => {
    const svc = await kanjiService();
    const [c] = svc.wordInfo("博物館").candidates;
    assert.deepEqual(c.segments.map((s) => s.reading), ["はく", "ぶつ", "かん"]);
    assert.equal(c.meaning, "museum");
  });

  test("suru-verb: 案内する → 案内 + する", async () => {
    const svc = await kanjiService();
    const info = svc.wordInfo("案内する");
    assert.equal(info.text, "案内");
    assert.equal(info.suffix, "する");
    assert.deepEqual(info.candidates[0].segments.map((s) => s.reading), ["あん", "ない"]);
  });

  test("single kanji: the everyday word first", async () => {
    const svc = await kanjiService();
    const first = (w) => svc.wordInfo(w).candidates[0].reading;
    assert.equal(first("女"), "おんな");
    assert.equal(first("人"), "ひと");
    assert.equal(first("雨"), "あめ");
    assert.equal(first("本"), "ほん");
    assert.equal(first("今日"), "きょう");
  });

  test("unknown words get a guessed reading marked for checking", async () => {
    const svc = await kanjiService();
    const [c] = svc.wordInfo("東京駅").candidates;
    assert.equal(c.verified, false);
    assert.deepEqual(c.segments.map((s) => s.reading), ["とう", "きょう", "えき"]);
  });

  test("pronunciation text: kana whenever the written word is ambiguous", async () => {
    const svc = await kanjiService();
    assert.equal(svc.speechText("明日", "", "あした"), "あした");
    assert.equal(svc.speechText("生", "", "なま"), "なま");
    assert.equal(svc.speechText("今日", "", "きょう"), "きょう");
    assert.equal(svc.speechText("博物館", "", "はくぶつかん"), "博物館");
    assert.equal(svc.speechText("雨", "", "あめ"), "雨");
    assert.equal(svc.speechText("案内", "する", "あんない"), "案内する");
    assert.equal(svc.speechText("明日", "", "みょうにち"), "みょうにち");
  });

  test("stroke data for kanji and kana", async () => {
    const svc = await kanjiService();
    const s = svc.strokes("明るい");
    assert.equal(s["明"].length, 8);
    assert.ok(s["る"].length >= 1);
    assert.ok(s["い"].length === 2);
  });
});
