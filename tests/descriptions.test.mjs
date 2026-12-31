// The description generator on the real dictionary data.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { createApp } from "../src/server/app.mjs";
import { openDatabase } from "../src/server/db.mjs";
import { componentInfo } from "../src/server/description/components.mjs";
import { adjectiveStem, conjugate, verbClass } from "../src/server/description/conjugate.mjs";
import { COLLOCATIONS } from "../src/server/description/phrases.mjs";
import { ADVERBS } from "../src/server/description/grammar-data.mjs";
import { createDescriptionService } from "../src/server/description/service.mjs";
import { openDescriptionStore } from "../src/server/description/store.mjs";
import { parseToken } from "../scripts/build-descriptions.mjs";
import { DB_FILE, kanjiService, NEEDS_DB, ROOT } from "./helpers.mjs";

const STORE_FILE = path.join(ROOT, "data", "descriptions.db");
const SKIP = NEEDS_DB || (fs.existsSync(STORE_FILE) ? false : "data/descriptions.db is missing — run `npm run setup` first");

const table = (cls, word, reading) => Object.fromEntries(conjugate(cls, word, reading).map((f) => [f.key, [f.text, f.reading]]));

test("conjugates every verb group", () => {
  const forms = (cls, w, r) => {
    const t = table(cls, w, r);
    return ["masu", "nai", "ta", "te", "potential", "volitional", "imperative", "conditional", "passive", "causative"].map((k) => t[k][0]).join(" ");
  };
  assert.equal(forms("godan", "書く", "かく"), "書きます 書かない 書いた 書いて 書ける 書こう 書け 書けば 書かれる 書かせる");
  assert.equal(forms("godan", "買う", "かう"), "買います 買わない 買った 買って 買える 買おう 買え 買えば 買われる 買わせる");
  assert.equal(forms("godan", "泳ぐ", "およぐ"), "泳ぎます 泳がない 泳いだ 泳いで 泳げる 泳ごう 泳げ 泳げば 泳がれる 泳がせる");
  assert.equal(forms("godan", "話す", "はなす"), "話します 話さない 話した 話して 話せる 話そう 話せ 話せば 話される 話させる");
  assert.equal(forms("godan", "待つ", "まつ"), "待ちます 待たない 待った 待って 待てる 待とう 待て 待てば 待たれる 待たせる");
  assert.equal(forms("godan", "死ぬ", "しぬ"), "死にます 死なない 死んだ 死んで 死ねる 死のう 死ね 死ねば 死なれる 死なせる");
  assert.equal(forms("godan", "遊ぶ", "あそぶ"), "遊びます 遊ばない 遊んだ 遊んで 遊べる 遊ぼう 遊べ 遊べば 遊ばれる 遊ばせる");
  assert.equal(forms("godan", "読む", "よむ"), "読みます 読まない 読んだ 読んで 読める 読もう 読め 読めば 読まれる 読ませる");
  assert.equal(forms("godan", "帰る", "かえる"), "帰ります 帰らない 帰った 帰って 帰れる 帰ろう 帰れ 帰れば 帰られる 帰らせる");
  assert.equal(forms("ichidan", "食べる", "たべる"), "食べます 食べない 食べた 食べて 食べられる 食べよう 食べろ 食べれば 食べられる 食べさせる");
  assert.equal(forms("suru", "勉強する", "べんきょうする"), "勉強します 勉強しない 勉強した 勉強して 勉強できる 勉強しよう 勉強しろ 勉強すれば 勉強される 勉強させる");
});

test("handles irregular verbs", () => {
  const iku = table("iku", "行く", "いく");
  assert.deepEqual([iku.te, iku.ta, iku.nai], [["行って", "いって"], ["行った", "いった"], ["行かない", "いかない"]]);
  const kuru = table("kuru", "来る", "くる");
  assert.deepEqual([kuru.masu, kuru.nai, kuru.imperative], [["来ます", "きます"], ["来ない", "こない"], ["来い", "こい"]]);
  assert.equal(table("aru", "有る", "ある").nai[1], "ない");
  assert.equal(table("u-special", "問う", "とう").te[0], "問うて");
  const wakaru = table("godan", "分かる", "わかる");
  assert.equal(wakaru.potential, undefined, "分かる has no potential form");
  assert.equal(table("suru-special", "愛する", "あいする").nai, undefined, "愛さない / 達しない differ, so it is left out");
});

test("reads verb classes from JMdict labels", () => {
  assert.equal(verbClass(["Godan verb - Iku/Yuku special class"]), "iku");
  assert.equal(verbClass(["Ichidan verb", "transitive verb"]), "ichidan");
  assert.equal(verbClass(["Nidan verb (lower class) with 'mu' ending (archaic)"]), null);
  assert.equal(verbClass(["noun (common) (futsuumeishi)"]), null);
});

test("いい conjugates as よい, かわいい does not", () => {
  assert.equal(adjectiveStem("格好いい", true), "格好よ");
  assert.equal(adjectiveStem("かわいい", false), "かわい");
});

test("parses Tatoeba index words", () => {
  assert.deepEqual(parseToken("昨夜(ゆうべ)[02]{ゆうべ}~"), { w: "昨夜", r: "ゆうべ", n: 2, s: "ゆうべ" });
  assert.deepEqual(parseToken("が(#2028930)"), { w: "が", id: 2028930 });
  assert.deepEqual(parseToken("遅い{遅く}"), { w: "遅い", s: "遅く" });
});

describe("descriptions", { skip: SKIP }, () => {
  let service;
  let server;
  let base;
  let store;
  let db;

  before(async () => {
    const kanji = await kanjiService();
    db = openDatabase(DB_FILE);
    store = openDescriptionStore(STORE_FILE);
    service = createDescriptionService({ db, kanji, store });
    server = createApp({ kanji, tts: {}, exporter: {}, descriptions: service }).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => {
    server?.closeAllConnections();
    server?.close();
    store?.close();
    db?.close();
  });

  const make = (word, options = {}) => {
    const d = service.describe({ word, ...options });
    return { ...d, text: Object.fromEntries(d.sections.map((s) => [s.id, s.text])), full: d.sections.map((s) => s.text).join("\n\n") };
  };
  const exampleSentences = (d) => d.text.examples.match(/^\d\) .+$/gm).map((l) => l.replace(/^\d\) /, ""));

  test("暗い matches ideal_description_ex.txt", () => {
    // Apart from two slips in the file: a leftover "familiaris)" and the note after the hashtags.
    const ideal = fs.readFileSync(path.join(ROOT, "ideal_description_ex.txt"), "utf8").trim().replace("Dog familiaris)", "Dog").replace(" (or other hashtags)", "");
    assert.equal(make("暗い").full, ideal);
  });

  test("each word type gets its own grammar, and no other", () => {
    const has = (word, parts, options) => {
      const { grammar } = make(word, options).text;
      for (const p of parts) assert.ok(grammar.includes(p), `${word}: ${p} in\n${grammar}`);
      return grammar;
    };
    has("寒い", ["寒くない", "寒かった", "寒くなかった", "寒くて"]);
    has("静か", ["静かな + noun", "静かです", "静かじゃない", "静かでした", "静かじゃなかった", "静かに"]);
    const noun = has("図書館", ["図書館は", "図書館が", "図書館を", "図書館の", "図書館です – It is a library", "図書館じゃない", "図書館でした"]);
    assert.doesNotMatch(noun, /て-form|ます|Conjugation/);
    has("書く", ["Group 1", "書く – To write", "書きます", "書きません", "書きました – Wrote", "書きませんでした", "書いて", "書かない"]);
    has("勉強する", ["Group 3", "勉強しませんでした", "勉強しない"]);
    has("来る", ["来ません（きません）", "来ない（こない）"]);
    has("愛する", ["愛さない"]);
    has("達する", ["達しない"]);
    assert.doesNotMatch(has("必ず", ["does not conjugate"]), /ます|て-form/);
  });

  test("word types can be chosen by hand where the word allows it", () => {
    const d = make("図書館", { category: "adv" });
    assert.equal(d.category, "adv");
    assert.equal(d.detected, "noun");
    assert.match(d.notices.join(" "), /dictionary lists 図書館 as: Noun/);
    assert.deepEqual(make("食べる").categories.filter((c) => c.available).map((c) => c.id), ["verb"]);
    assert.throws(() => make("食べる", { category: "i" }), /cannot be described/);
  });

  test("the reviewed adverbs are dictionary adverbs", () => {
    for (const word of Object.keys(ADVERBS)) assert.equal(make(word, { category: "adv" }).notices.some((n) => n.startsWith("The dictionary lists")), false, word);
  });

  test("the five word types are recognised", () => {
    for (const [word, category] of [["寒い", "i"], ["静か", "na"], ["有名", "na"], ["図書館", "noun"], ["食べる", "verb"], ["来る", "verb"], ["勉強する", "verb"], ["勉強", "noun"], ["必ず", "adv"], ["全然", "adv"], ["時々", "adv"], ["突然", "adv"], ["一緒に", "adv"], ["普通", "na"], ["大変", "na"]]) {
      assert.equal(make(word).category, category, word);
    }
    assert.equal(make("勉強", { category: "verb" }).word, "勉強する");
  });

  test("every description has the required parts, two clean examples and their translations", () => {
    const words = ["遅い", "大きい", "格好いい", "綺麗", "元気", "同じ", "学校", "今日", "新幹線", "一生懸命", "人々", "行く", "分かる", "愛する", "案内する", "死ぬ", "鬱", "饅頭", "必ず", "決して", "再び"];
    for (const word of words) {
      for (const n of [0, 1, 2]) {
        const d = make(word, { variants: Object.fromEntries(["examples", "explanation", "structure", "usage", "position", "grammar", "hashtags"].map((k) => [k, n])) });
        for (const id of ["header", "examples", "usage", "grammar", "explanation", "structure", "hashtags"]) assert.ok(d.text[id], `${word}: ${id}`);
        assert.equal(Boolean(d.text.position), d.category === "adv", `${word}: only adverbs have a position section`);
        const examples = exampleSentences(d);
        assert.ok(examples.length >= 2, word);
        for (const block of d.text.examples.replace(/^.*\n/, "").split("\n\n")) assert.match(block.split("\n").at(-1), /^[^–]*[A-Za-z][^–]*$/, `${word}: each example ends with its translation`);
        for (const s of examples) assert.doesNotMatch(s, /[A-Za-z（）()]/, `no romaji or furigana in: ${s}`);
        assert.ok(d.text.usage.split("\n").length >= 4, `${word}: at least three usage phrases`);
        assert.doesNotMatch(d.full, /undefined|null|NaN|“”/, word);
        assert.doesNotMatch(d.full, /[<>]/, "YouTube refuses angle brackets");
      }
    }
  });

  test("word lists leave out particles and give the sense used in the sentence", () => {
    for (const word of ["静か", "図書館", "食べる", "学校"]) {
      assert.doesNotMatch(make(word).text.examples, /^(?:は|が|を|に|たい|ですか|には) – /m, word);
    }
  });

  test("readings follow the reference: only the word's own kun'yomi for one kanji, a list for several", () => {
    assert.match(make("寒い").text.header, /Onyomi \(音読み\): カン\nKunyomi \(訓読み\): さむ（い）/);
    const d = make("図書館").text.header;
    assert.match(d, /Reading \(読み方\): としょかん/);
    assert.match(d, /図 – ズ、ト\n書 – ショ\n館 – カン/);
  });

  test("verbs state their group and transitivity", () => {
    assert.match(make("飲む").text.header, /Group 1: godan verb \(五段動詞\)\nTransitive/);
    assert.match(make("起きる").text.header, /Group 2: ichidan verb \(一段動詞\)\nIntransitive/);
    assert.match(make("来る").text.grammar, /来ない（こない）/);
  });

  test("a reading can be chosen", () => {
    assert.equal(make("辛い", { reading: "つらい" }).reading, "つらい");
    assert.match(make("辛い", { reading: "からい" }).text.header, /から（い）/);
  });

  test("sound hints are only given when the readings really match", () => {
    assert.match(make("図書館").text.structure, /官 also gives a hint to the sound: both are read カン/);
    assert.doesNotMatch(make("飲む").text.structure, /hint to the sound/);
  });

  test("words with few sentences say so", () => {
    const d = make("饅頭");
    assert.equal(d.notices.length, exampleSentences(d).some((s) => s.includes("言葉") || s.includes("意味")) ? 1 : 0);
  });

  test("set phrases use dictionary words with the readings given", async () => {
    const kanji = await kanjiService();
    for (const [noun, nounReading, , verb, verbReading] of COLLOCATIONS) {
      for (const [w, r] of [[noun, nounReading], [verb, verbReading]]) {
        if (!r) continue;
        assert.ok(kanji.wordInfo(w).candidates.some((c) => c.reading === r), `${w} is read ${r}`);
      }
    }
    assert.equal(componentInfo("氵").name, "さんずい");
  });

  test("GET /api/description", async () => {
    const get = async (q) => {
      const res = await fetch(`${base}/api/description?${new URLSearchParams(q)}`);
      return { status: res.status, body: await res.json() };
    };
    let r = await get({ word: "食べる", variants: "examples:1,usage:2", examples: "3" });
    assert.equal(r.status, 200);
    assert.equal(r.body.sections.find((s) => s.id === "examples").text.match(/^\d\) /gm).length, 3);
    r = await get({ word: "遅" });
    assert.equal(r.status, 404);
    assert.ok(r.body.suggestions.includes("遅い"));
    for (const bad of [{ word: "" }, { word: "食べる", category: "toString" }, { word: "食べる", examples: "9" }, { word: "食べる", variants: "nope:1" }, { word: "食べる", variants: "usage:-1" }]) {
      assert.equal((await get(bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await get({ word: "hello" })).status, 404);
  });

  test("the worksheet app is served, its private files are not", async () => {
    const status = async (p) => {
      const res = await fetch(base + p);
      await res.body?.cancel();
      return res.status;
    };
    for (const p of ["/worksheets/", "/worksheets/js/app.js", "/worksheets/data/index.json", "/worksheets/css/studio.css"]) assert.equal(await status(p), 200, p);
    for (const p of ["/worksheets/server.js", "/worksheets/tools/test.mjs", "/worksheets/js/nope.js", "/worksheets/js/..%2fserver.js"]) assert.notEqual(await status(p), 200, p);
  });
});
