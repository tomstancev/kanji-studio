// Builds data/kanji.db from the downloaded sources (see scripts/sources.mjs).
// Run through `npm run setup`; it can also be run alone once the cache exists:
//   node scripts/build-db.mjs
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ATTRIBUTION, CACHE_DIR, DB_PATH, JOYO_PATH, SOURCES } from "./sources.mjs";
import { isKanji, hasKanji } from "../src/shared/kana.mjs";
import { isTrusted, parseIndexToken, rejectReason, scoreSentence } from "./lib/sentence-quality.mjs";

const JMDICT_MAX_ID = 5_000_000; // ids above belong to JMnedict (names) and Wikipedia titles

const SCHEMA = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE kanji (c TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE strokes (c TEXT PRIMARY KEY, paths TEXT NOT NULL);
CREATE TABLE entries (id INTEGER PRIMARY KEY, rank INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE forms (text TEXT NOT NULL, id INTEGER NOT NULL);
CREATE TABLE kanji_words (c TEXT NOT NULL, rank INTEGER NOT NULL, id INTEGER NOT NULL, PRIMARY KEY (c, rank, id)) WITHOUT ROWID;
CREATE TABLE furigana (text TEXT NOT NULL, reading TEXT NOT NULL, segs TEXT NOT NULL, PRIMARY KEY (text, reading)) WITHOUT ROWID;
CREATE TABLE sentences (id INTEGER PRIMARY KEY, text TEXT NOT NULL, score REAL NOT NULL);
CREATE TABLE sentence_kanji (c TEXT NOT NULL, score REAL NOT NULL, sid INTEGER NOT NULL, PRIMARY KEY (c, score, sid)) WITHOUT ROWID;
CREATE TABLE sentence_words (word TEXT NOT NULL, sid INTEGER NOT NULL, checked INTEGER NOT NULL, PRIMARY KEY (word, sid)) WITHOUT ROWID;
CREATE TABLE word_counts (word TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;
`;

const cachePath = (name) => path.join(CACHE_DIR, SOURCES[name].file);

function* readLines(file) {
  const text = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf("\n", start);
    if (end === -1) end = text.length;
    const line = text.slice(start, end).replace(/\r$/, "");
    if (line) yield line;
    start = end + 1;
  }
}

/** KANJIDIC writes okurigana with "."; the Jōyō table uses "-". Normalise to ".". */
const joyoKunToKanjidic = (r) => r.replace("-", ".");
const stripMarks = (r) => r.replace(/[.-]/g, "");

function buildKanji(db, jiyomi, joyo, log) {
  const insert = db.prepare("INSERT INTO kanji (c, data) VALUES (?, ?)");
  let count = 0;
  for (const { c, data } of jiyomi.prepare("SELECT c, data FROM kanji").iterate()) {
    const k = JSON.parse(data);
    const kdOn = k.on ?? [];
    const kdKun = k.kun ?? [];
    // The table is keyed by the common (JIS) form; the official 2010 form of
    // a few kanji differs (𠮟 / 叱): both get the jōyō readings.
    const j = joyo.kanji[c] ?? joyo.kanji[joyo.variants?.[c]];
    const record = {
      meanings: k.en ?? [],
      strokes: k.n ?? null,
      // School grade: 1–6 elementary, 8 secondary (rest of the jōyō list),
      // 9–10 jinmeiyō (KANJIDIC2), from the official table when jōyō.
      grade: j ? (j.grade === "S" ? 8 : j.grade) : (k.g ?? null),
      freq: k.f ?? null, // newspaper frequency rank (1 = most frequent)
      joyo: Boolean(j),
    };
    if (j) {
      record.on = j.on;
      record.kun = j.kun.map(joyoKunToKanjidic);
      record.special = (j.special ?? []).map(joyoKunToKanjidic);
      const main = new Set([...j.on, ...j.kun.map(stripMarks)]);
      record.onOther = kdOn.filter((r) => !main.has(r));
      record.kunOther = kdKun.filter((r) => !main.has(stripMarks(r)));
    } else {
      record.on = kdOn;
      record.kun = kdKun;
      record.special = [];
      record.onOther = [];
      record.kunOther = [];
    }
    insert.run(c, JSON.stringify(record));
    count++;
  }
  log(`  kanji: ${count}`);
}

function buildStrokes(db, jiyomi, log) {
  const insert = db.prepare("INSERT INTO strokes (c, paths) VALUES (?, ?)");
  let count = 0;
  for (const { c, d } of jiyomi.prepare("SELECT c, d FROM trait").iterate()) {
    insert.run(c, d);
    count++;
  }
  log(`  stroke sets: ${count}`);
}

function buildEntries(db, jiyomi, log) {
  const insertEntry = db.prepare("INSERT INTO entries (id, rank, data) VALUES (?, ?, ?)");
  const insertForm = db.prepare("INSERT INTO forms (text, id) VALUES (?, ?)");
  let entries = 0;
  let forms = 0;
  const query = jiyomi.prepare("SELECT id, freq, data FROM entry WHERE id < ?");
  for (const { id, freq, data } of query.iterate(JMDICT_MAX_ID)) {
    const e = JSON.parse(data);
    // Keep only what the app uses (drops French glosses, themes …).
    const slim = {
      k: e.k,
      r: e.r,
      s: e.s.map((s) => {
        const out = { en: s.en, pos: s.pos ?? [] };
        if (s.uk) out.uk = 1;
        if (s.fld) out.fld = s.fld;
        return out;
      }),
    };
    for (const key of ["b", "kp", "ki", "ri", "rr", "z", "zf"]) if (e[key] !== undefined) slim[key] = e[key];
    insertEntry.run(id, freq, JSON.stringify(slim));
    entries++;
    for (const text of new Set([...e.k, ...e.r])) {
      insertForm.run(text, id);
      forms++;
    }
  }
  db.exec("CREATE INDEX forms_text ON forms (text)");

  const insertKw = db.prepare("INSERT OR IGNORE INTO kanji_words (c, rank, id) VALUES (?, ?, ?)");
  let links = 0;
  for (const { c, freq, id } of jiyomi.prepare("SELECT c, freq, id FROM kanji_mot WHERE id < ?").iterate(JMDICT_MAX_ID)) {
    insertKw.run(c, freq, id);
    links++;
  }
  log(`  words: ${entries} entries, ${forms} forms, ${links} kanji→word links`);
}

function buildFurigana(db, log) {
  const insert = db.prepare("INSERT OR IGNORE INTO furigana (text, reading, segs) VALUES (?, ?, ?)");
  let count = 0;
  for (const line of readLines(cachePath("furigana"))) {
    const [text, reading, segs] = line.split("|");
    if (!text || !reading || segs === undefined || !hasKanji(text)) continue;
    insert.run(text, reading, segs);
    count++;
  }
  log(`  furigana alignments: ${count}`);
}

function loadTatoebaSignals(joyoSet) {
  const natives = new Set();
  for (const line of readLines(cachePath("userLanguages"))) {
    const [lang, level, user] = line.split("\t");
    if (lang === "jpn" && level === "5" && user && user !== "\\N") natives.add(user);
  }

  const tags = new Map();
  for (const line of readLines(cachePath("sentenceTags"))) {
    const [id, tag] = line.split("\t");
    if (!tag) continue;
    if (!tags.has(id)) tags.set(id, []);
    tags.get(id).push(tag);
  }

  const base = new Map();
  for (const line of readLines(cachePath("sentenceBase"))) {
    const [id, b] = line.split("\t");
    base.set(id, b === "\\N" || b === undefined ? "unknown" : b === "0" ? "original" : "translation");
  }

  const audio = new Set();
  for (const line of readLines(cachePath("sentenceAudio"))) audio.add(line.split("\t")[0]);

  const index = new Map(); // sentence id → [{ headword, checked }]
  for (const line of readLines(cachePath("indices"))) {
    const [id, , bline] = line.split("\t");
    if (!bline) continue;
    const words = [];
    for (const token of bline.split(" ")) {
      const t = parseIndexToken(token);
      if (t && hasKanji(t.headword)) words.push({ headword: t.headword, checked: t.checked });
    }
    index.set(id, words);
  }

  return { natives, tags, base, audio, index, joyoSet };
}

function loadReviews(sentenceIds, natives) {
  const reviews = new Map(); // id → { nativeOk, otherOk, negative }
  for (const line of readLines(cachePath("reviews"))) {
    const [user, id, value] = line.split("\t");
    if (!sentenceIds.has(id)) continue;
    let r = reviews.get(id);
    if (!r) reviews.set(id, (r = { nativeOk: 0, otherOk: 0, negative: 0 }));
    if (value === "1") natives.has(user) ? r.nativeOk++ : r.otherOk++;
    else if (value === "-1") r.negative++;
  }
  return reviews;
}

function buildSentences(db, joyoSet, log) {
  const signals = loadTatoebaSignals(joyoSet);
  const rows = [];
  for (const line of readLines(cachePath("sentences"))) {
    const [id, lang, text, owner] = line.split("\t");
    if (lang === "jpn" && text) rows.push({ id, text: text.trim(), owner });
  }
  const reviews = loadReviews(new Set(rows.map((r) => r.id)), signals.natives);

  const insert = db.prepare("INSERT INTO sentences (id, text, score) VALUES (?, ?, ?)");
  const insertKanji = db.prepare("INSERT OR IGNORE INTO sentence_kanji (c, score, sid) VALUES (?, ?, ?)");
  const insertWord = db.prepare("INSERT OR IGNORE INTO sentence_words (word, sid, checked) VALUES (?, ?, ?)");
  const seenText = new Set();
  const stats = { total: rows.length, kept: 0, untrusted: 0, duplicate: 0 };
  const reasons = new Map();

  for (const row of rows) {
    const tags = signals.tags.get(row.id) ?? [];
    const reason = rejectReason(row.text, tags);
    if (reason) {
      const key = reason.startsWith("tag:") ? "tag" : reason;
      reasons.set(key, (reasons.get(key) ?? 0) + 1);
      continue;
    }
    if (seenText.has(row.text)) {
      stats.duplicate++;
      continue;
    }
    const review = reviews.get(row.id) ?? { nativeOk: 0, otherOk: 0, negative: 0 };
    const words = signals.index.get(row.id) ?? [];
    const info = {
      text: row.text,
      tags,
      nativeOwner: signals.natives.has(row.owner),
      orphan: row.owner === "\\N" || !row.owner,
      nativeOk: review.nativeOk,
      otherOk: review.otherOk,
      negativeReviews: review.negative,
      hasAudio: signals.audio.has(row.id),
      base: signals.base.get(row.id) ?? "unknown",
      checkedIndex: words.some((w) => w.checked),
      isJoyo: (c) => joyoSet.has(c),
    };
    if (!isTrusted(info)) {
      stats.untrusted++;
      continue;
    }
    seenText.add(row.text);
    const score = scoreSentence(info);
    const sid = Number(row.id);
    insert.run(sid, row.text, score);
    for (const c of new Set([...row.text].filter((ch) => isKanji(ch) && ch !== "々"))) insertKanji.run(c, score, sid);
    for (const w of words) insertWord.run(w.headword, sid, w.checked ? 1 : 0);
    stats.kept++;
  }
  db.exec("CREATE INDEX sentence_words_sid ON sentence_words (sid)");
  // How often each word appears in trusted everyday sentences: a "practical
  // usage" signal that complements the (news/web-heavy) word frequencies.
  db.exec("INSERT INTO word_counts (word, n) SELECT word, count(*) FROM sentence_words GROUP BY word");
  log(`  sentences: kept ${stats.kept} of ${stats.total} (untrusted ${stats.untrusted}, duplicates ${stats.duplicate}, rejected ${JSON.stringify(Object.fromEntries(reasons))})`);
}

export function buildDatabase({ log = console.log } = {}) {
  const started = Date.now();
  const joyo = JSON.parse(fs.readFileSync(JOYO_PATH, "utf8"));
  const joyoSet = new Set(Object.keys(joyo.kanji));
  const jiyomi = new DatabaseSync(cachePath("jiyomi"), { readOnly: true });

  const tmp = `${DB_PATH}.tmp`;
  fs.rmSync(tmp, { force: true });
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(tmp);
  db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;");
  db.exec(SCHEMA);
  db.exec("BEGIN");
  try {
    buildKanji(db, jiyomi, joyo, log);
    buildStrokes(db, jiyomi, log);
    buildEntries(db, jiyomi, log);
    buildFurigana(db, log);
    buildSentences(db, joyoSet, log);
    const meta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
    meta.run("built", new Date().toISOString());
    meta.run("schema", "1");
    meta.run("attribution", JSON.stringify(ATTRIBUTION));
    meta.run("sources", JSON.stringify(Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, v.url]))));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  } finally {
    jiyomi.close();
  }
  db.exec("ANALYZE");
  db.close();
  fs.renameSync(tmp, DB_PATH);
  log(`  built ${path.relative(process.cwd(), DB_PATH)} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  buildDatabase();
}
