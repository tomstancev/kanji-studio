// `npm run verify-data` — checks the Japanese data in data/kanji.db.
//
// Offline (always):
//   • all 2,136 jōyō kanji are present with exactly the official readings
//     (常用漢字表, 2010), stroke counts and stroke-order data;
//   • vocabulary: every word contains its kanji, is a JMdict word with that
//     reading, and its furigana spells the reading;
//   • example sentences contain the kanji and pass the quality rules.
// Online (`-- --online`):
//   • KANJIDIC2 (EDRDG) cross-check of the official readings;
//   • spot-check of kanji readings and word readings / furigana against
//     https://jiyomi.app (polite: one request at a time, with a pause).
//
// Options: --online, --all (check vocabulary for every jōyō kanji instead of
// a sample), --sample N (kanji checked online, default 25).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { openDatabase } from "../src/server/db.mjs";
import { isUsableForm, readingsForForm } from "../src/server/entries.mjs";
import { createKanjiService } from "../src/server/kanji-service.mjs";
import { toHiragana } from "../src/shared/kana.mjs";
import { rejectReason } from "./lib/sentence-quality.mjs";
import { CACHE_DIR, DB_PATH, JOYO_PATH } from "./sources.mjs";

const args = process.argv.slice(2);
const ONLINE = args.includes("--online");
const ALL = args.includes("--all");
const SAMPLE = Number(args[args.indexOf("--sample") + 1]) || 25;
const JIYOMI = "https://jiyomi.app/en";
const KANJIDIC_URL = "http://www.edrdg.org/kanjidic/kanjidic2.xml.gz";
const USER_AGENT = "kanji-studio-verify/1.0";

const joyo = JSON.parse(fs.readFileSync(JOYO_PATH, "utf8"));
const db = openDatabase(DB_PATH);
const service = createKanjiService(db);

const problems = [];
const warnings = [];
const fail = (msg) => problems.push(msg);
const warn = (msg) => warnings.push(msg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const officialKun = (r) => r.replace("-", "."); // あか-るい → あか.るい
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Deterministic spread of jōyō kanji across the list (all grades). */
function sampleKanji(n) {
  const list = Object.keys(joyo.kanji);
  if (n >= list.length) return list;
  const step = list.length / n;
  return Array.from({ length: n }, (_, i) => list[Math.floor(i * step)]);
}

// ---------------------------------------------------------------- offline

function checkJoyo() {
  let ok = 0;
  for (const [c, j] of Object.entries(joyo.kanji)) {
    const info = service.getKanjiInfo(c);
    if (!info) {
      fail(`${c}: missing from the database`);
      continue;
    }
    if (!info.joyo) fail(`${c}: not marked as jōyō`);
    const on = j.on;
    const kun = j.kun.map(officialKun);
    if (!same(info.on, on)) fail(`${c}: on'yomi ${info.on.join("、")} ≠ official ${on.join("、")}`);
    if (!same(info.kun, kun)) fail(`${c}: kun'yomi ${info.kun.join("、")} ≠ official ${kun.join("、")}`);
    const strokes = db.getStrokes(c);
    if (!strokes) fail(`${c}: no stroke-order data`);
    else if (strokes.length !== j.strokes) warn(`${c}: ${strokes.length} strokes in KanjiVG, ${j.strokes} in the official table`);
    if (info.strokes !== j.strokes) warn(`${c}: stroke count ${info.strokes} in KANJIDIC2, ${j.strokes} official`);
    ok++;
  }
  console.log(`  jōyō kanji checked: ${ok} / ${Object.keys(joyo.kanji).length}`);
}

function checkVocabularyAndSentences(chars) {
  let words = 0;
  let sentences = 0;
  let thin = 0;
  for (const c of chars) {
    const d = service.kanjiDetails(c);
    if (!d.found) continue;
    if (d.vocabulary.length < 3 || d.sentences.length < 2) thin++;
    for (const v of d.vocabulary) {
      words++;
      if (!v.text.includes(c)) fail(`${c}: vocabulary ${v.text} does not contain the kanji`);
      const entry = db.getEntry(v.entryId);
      const i = entry?.k.indexOf(v.text) ?? -1;
      if (!entry || i === -1 || !isUsableForm(entry, i)) {
        fail(`${c}: vocabulary ${v.text} is not a JMdict written form`);
        continue;
      }
      if (!readingsForForm(entry, i).includes(v.reading)) fail(`${c}: ${v.text} cannot be read ${v.reading}`);
      const info = service.wordInfo(v.text);
      const readingOf = (x) => x.reading ?? x.segments.map((s) => s.reading).join("");
      const cand =
        info.candidates.find((x) => x.entryId === v.entryId && readingOf(x).startsWith(v.reading)) ??
        info.candidates.find((x) => readingOf(x) === v.reading);
      if (!cand) {
        fail(`${c}: no video reading for ${v.text} (${v.reading})`);
      } else {
        const spelled = cand.segments.map((s) => s.reading || toHiragana(s.text)).join("") + info.suffix;
        if (toHiragana(spelled) !== toHiragana(v.reading)) fail(`${c}: furigana of ${v.text} spells ${spelled}, not ${v.reading}`);
        if (!cand.verified) warn(`${c}: furigana split of ${v.text} not confirmed`);
      }
    }
    const seen = new Set();
    for (const s of d.sentences) {
      sentences++;
      if (!s.text.includes(c)) fail(`${c}: sentence without the kanji: ${s.text}`);
      const reason = rejectReason(s.text, []);
      if (reason) fail(`${c}: sentence fails quality rule "${reason}": ${s.text}`);
      if (seen.has(s.text)) fail(`${c}: duplicate sentence ${s.text}`);
      seen.add(s.text);
    }
  }
  console.log(`  vocabulary checked: ${words} words, ${sentences} sentences for ${chars.length} kanji`);
  if (thin) console.log(`  kanji with fewer than 3 words or 2 sentences: ${thin}`);
}

// ---------------------------------------------------------------- online

async function fetchText(url) {
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return res.text();
}

const decode = (s) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .trim();

async function checkKanjidic() {
  const file = path.join(CACHE_DIR, "edrdg", "kanjidic2.xml.gz");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const res = await fetch(KANJIDIC_URL, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) throw new Error(`KANJIDIC2 download failed (${res.status})`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const xml = zlib.gunzipSync(fs.readFileSync(file)).toString("utf8");
  const kd = new Map();
  for (const m of xml.matchAll(/<character>([\s\S]*?)<\/character>/g)) {
    const literal = m[1].match(/<literal>(.*?)<\/literal>/)?.[1];
    const on = [...m[1].matchAll(/<reading r_type="ja_on"[^>]*>(.*?)<\/reading>/g)].map((x) => x[1]);
    const kun = [...m[1].matchAll(/<reading r_type="ja_kun"[^>]*>(.*?)<\/reading>/g)].map((x) => x[1]);
    if (literal) kd.set(literal, { on, kun: kun.map((r) => r.replace(/^-|-$/g, "")) });
  }
  let missing = 0;
  for (const [c, j] of Object.entries(joyo.kanji)) {
    const k = kd.get(c) ?? kd.get(j.official);
    if (!k) {
      warn(`KANJIDIC2 has no entry for ${c}`);
      continue;
    }
    for (const r of j.on) if (!k.on.includes(r)) (missing++, warn(`KANJIDIC2 lacks on'yomi ${r} of ${c}`));
    for (const r of j.kun.map(officialKun)) if (!k.kun.includes(r)) (missing++, warn(`KANJIDIC2 lacks kun'yomi ${r} of ${c}`));
  }
  console.log(`  KANJIDIC2 cross-check: ${missing} official readings absent from KANJIDIC2 (the official table is used)`);
  return kd;
}

/** On / Kun readings listed on a jiyomi.app kanji page (hiragana, あか.るい form). */
function parseJiyomiKanji(html) {
  const list = (label) => {
    const m = html.match(new RegExp(`<dt[^>]*>${label}</dt>\\s*<dd[^>]*>([\\s\\S]*?)</dd>`));
    if (!m) return [];
    return [...m[1].matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((x) =>
      toHiragana(decode(x[1])).replace(/\((.+)\)/, ".$1").replace(/[‐-]/g, ""),
    );
  };
  return { on: list("On"), kun: list("Kun") };
}

/** Reading of a word page title: <ruby>明<rt>あか</rt></ruby>るい → あかるい. */
function parseJiyomiWord(html) {
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "";
  const reading = decode(h1.replace(/<ruby>([\s\S]*?)<rt>([\s\S]*?)<\/rt><\/ruby>/g, "$2"));
  const written = decode(h1.replace(/<rt>[\s\S]*?<\/rt>/g, ""));
  return { written, reading };
}

/**
 * @param {string[]} chars
 * @param {Map<string, {on: string[], kun: string[]}>} kanjidic  KANJIDIC2 readings, to tell
 *        a reading jiyomi.app omits (but the official table and KANJIDIC2 list) from an error
 */
async function checkJiyomi(chars, kanjidic) {
  let kanjiOk = 0;
  let wordsOk = 0;
  let words = 0;
  for (const c of chars) {
    const info = service.getKanjiInfo(c);
    let page;
    try {
      page = parseJiyomiKanji(await fetchText(`${JIYOMI}/kanji/${encodeURIComponent(c)}`));
    } catch (err) {
      warn(`jiyomi.app: could not check ${c} (${err.message})`);
      continue;
    }
    const kd = kanjidic?.get(c);
    const missing = [
      ...info.on.filter((r) => !page.on.includes(toHiragana(r))).map((r) => [toHiragana(r), kd?.on.includes(r)]),
      ...info.kun.map((r) => r.replace(/^-|-$/g, "")).filter((r) => !page.kun.includes(r)).map((r) => [r, kd?.kun.includes(r)]),
    ];
    const confirmed = missing.filter(([, inKanjidic]) => inKanjidic).map(([r]) => r);
    const unconfirmed = missing.filter(([, inKanjidic]) => !inKanjidic).map(([r]) => r);
    if (confirmed.length) warn(`jiyomi.app omits ${c} ${confirmed.join("、")} (listed in the official table and KANJIDIC2)`);
    if (unconfirmed.length) fail(`jiyomi.app ${c}: readings not listed there: ${unconfirmed.join("、")}`);
    else kanjiOk++;
    await sleep(400);

    for (const v of service.vocabulary(c).slice(0, 3)) {
      words++;
      try {
        const w = parseJiyomiWord(await fetchText(`${JIYOMI}/word/${v.entryId}`));
        if (toHiragana(w.reading) !== toHiragana(v.reading) && w.written === v.text) {
          fail(`jiyomi.app ${v.text}: reading ${w.reading}, ours ${v.reading}`);
        } else wordsOk++;
      } catch (err) {
        warn(`jiyomi.app: could not check ${v.text} (${err.message})`);
      }
      await sleep(400);
    }
  }
  console.log(`  jiyomi.app: kanji readings match for ${kanjiOk}/${chars.length}, word readings for ${wordsOk}/${words}`);
}

// ---------------------------------------------------------------- main

console.log("Offline checks");
checkJoyo();
checkVocabularyAndSentences(ALL ? Object.keys(joyo.kanji) : sampleKanji(150));

if (ONLINE) {
  console.log("Online checks");
  let kanjidic = null;
  try {
    kanjidic = await checkKanjidic();
  } catch (err) {
    warn(`KANJIDIC2 check skipped: ${err.message}`);
  }
  const fixed = ["明", "生", "行", "女", "雨", "食", "日", "人", "学", "駅"];
  const chars = [...new Set([...fixed, ...sampleKanji(SAMPLE)])].slice(0, Math.max(SAMPLE, fixed.length));
  await checkJiyomi(chars, kanjidic);
}

if (warnings.length) {
  console.log(`\n${warnings.length} note(s):`);
  for (const w of warnings.slice(0, 40)) console.log(`  · ${w}`);
  if (warnings.length > 40) console.log(`  … and ${warnings.length - 40} more`);
}
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems.slice(0, 60)) console.log(`  ✗ ${p}`);
  process.exitCode = 1;
} else {
  console.log("\nAll checks passed.");
}
db.close();
