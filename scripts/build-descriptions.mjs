// Builds data/descriptions.db, used by the YouTube description generator:
//   sentences   Japanese sentences with an English translation and a word index
//   word_sentences   which sentences use a dictionary word
//   structures  components of each kanji (KanjiVG)
// The sentences are the quality-checked ones already in kanji.db, so run this
// after build-db.mjs. It can be run alone once the cache exists:
//   node scripts/build-descriptions.mjs
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { readStructures } from "./lib/kanjivg-structure.mjs";
import { CACHE_DIR, DB_PATH, DESCRIPTIONS_DB_PATH, SOURCES } from "./sources.mjs";

const SCHEMA = `
CREATE TABLE sentences (id INTEGER PRIMARY KEY, text TEXT NOT NULL, en TEXT NOT NULL, score REAL NOT NULL, tokens TEXT NOT NULL);
CREATE TABLE word_sentences (word TEXT NOT NULL, sid INTEGER NOT NULL, PRIMARY KEY (word, sid)) WITHOUT ROWID;
CREATE TABLE structures (c TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID;
`;

const readCache = (name) => fs.readFileSync(path.join(CACHE_DIR, SOURCES[name].file), "utf8");

/**
 * One word of a Tatoeba index line, e.g. "昨夜(ゆうべ)[02]{ゆうべ}~":
 * dictionary form, (reading or #JMdict id), [sense], {form in the sentence}.
 */
export function parseToken(token) {
  const m = token.match(/^([^(\[{~|]+)(?:\|\d+)?(?:\(([^)]*)\))?(?:\[(\d+)\])?(?:\{([^}]*)\})?~?$/);
  if (!m) return null;
  const [, word, paren, sense, surface] = m;
  const out = { w: word };
  if (paren?.startsWith("#")) out.id = Number(paren.slice(1));
  else if (paren) out.r = paren;
  if (sense) out.n = Number(sense);
  if (surface && surface !== word) out.s = surface;
  return out;
}

export function buildDescriptionsDatabase() {
  const source = new DatabaseSync(DB_PATH, { readOnly: true });
  const wanted = new Map(source.prepare("SELECT id, text, score FROM sentences").all().map((r) => [r.id, r]));
  const kanji = new Set(source.prepare("SELECT c FROM kanji").all().map((r) => r.c));
  source.close();

  // Japanese sentence id → [preferred English id, tokens]
  const index = new Map();
  for (const line of readCache("indices").split("\n")) {
    const [jp, en, words] = line.split("\t");
    if (!words || !wanted.has(Number(jp))) continue;
    const tokens = words.trim().split(/\s+/).map(parseToken);
    if (tokens.every(Boolean)) index.set(Number(jp), { en: Number(en), tokens });
  }
  const links = new Map();
  for (const line of readCache("englishLinks").split("\n")) {
    const [jp, en] = line.split("\t").map(Number);
    if (!en || !index.has(jp)) continue;
    if (!links.has(jp)) links.set(jp, []);
    links.get(jp).push(en);
  }
  const needed = new Set([...links.values()].flat());
  const english = new Map();
  for (const line of readCache("englishSentences").split("\n")) {
    const [id, , text] = line.split("\t");
    if (needed.has(Number(id))) english.set(Number(id), text.trim());
  }

  const tmp = `${DESCRIPTIONS_DB_PATH}.part`;
  fs.rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;");
  db.exec(SCHEMA);
  db.exec("BEGIN");
  const addSentence = db.prepare("INSERT INTO sentences VALUES (?, ?, ?, ?, ?)");
  const addWord = db.prepare("INSERT OR IGNORE INTO word_sentences VALUES (?, ?)");
  let count = 0;
  for (const [id, { en, tokens }] of index) {
    const ids = links.get(id);
    if (!ids) continue;
    // The index names the translation it was checked against; it is only used
    // while the two sentences are still linked.
    const text = english.get(ids.includes(en) ? en : ids[0]);
    if (!text) continue;
    const s = wanted.get(id);
    addSentence.run(id, s.text, text, s.score, JSON.stringify(tokens));
    for (const t of tokens) addWord.run(t.w, id);
    count++;
  }
  const addStructure = db.prepare("INSERT INTO structures VALUES (?, ?)");
  const structures = readStructures(readCache("kanjivg"), (c) => kanji.has(c));
  for (const [c, data] of structures) addStructure.run(c, JSON.stringify(data));
  db.exec("COMMIT");
  db.exec("VACUUM");
  db.close();
  fs.renameSync(tmp, DESCRIPTIONS_DB_PATH);
  console.log(`  ✓ ${count} translated sentences, ${structures.size} kanji structures`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) buildDescriptionsDatabase();
