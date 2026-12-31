// Read-only access to data/descriptions.db (built by `npm run setup`).
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

export function openDescriptionStore(file) {
  if (!fs.existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true });
  const byWord = db.prepare(
    "SELECT s.id, s.text, s.en, s.score, s.tokens FROM word_sentences w JOIN sentences s ON s.id = w.sid WHERE w.word = ?",
  );
  const structure = db.prepare("SELECT data FROM structures WHERE c = ?");
  // All translations as one text, read on first use: shows how English uses a noun.
  let english = null;
  const count = (re) => (english.match(re) ?? []).length;
  return {
    /** How often a noun has "a / an", is plural, and occurs at all. */
    countEnglish(noun) {
      english ??= db.prepare("SELECT en FROM sentences").all().map((r) => r.en.toLowerCase()).join("\n");
      const n = noun.toLowerCase();
      return {
        articles: count(new RegExp(`\\ban? ${n}(?:[.,?!]| (?:is|was|in|on|at|to|for|of|and|with|that|which|from|by)\\b)`, "g")),
        plurals: count(new RegExp(`\\b${n}s\\b`, "g")),
        total: count(new RegExp(`\\b${n}\\b`, "g")),
      };
    },
    close: () => db.close(),
    sentencesForWord: (word) => byWord.all(word).map((r) => ({ ...r, tokens: JSON.parse(r.tokens) })),
    getStructure(c) {
      const row = structure.get(c);
      return row ? JSON.parse(row.data) : null;
    },
  };
}
