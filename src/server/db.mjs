// Read-only access to data/kanji.db (built by `npm run setup`).
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

export class MissingDatabaseError extends Error {
  constructor(file) {
    super(`Database not found at ${file}. Run "npm run setup" first.`);
    this.name = "MissingDatabaseError";
  }
}

export function openDatabase(file) {
  if (!fs.existsSync(file)) throw new MissingDatabaseError(file);
  const db = new DatabaseSync(file, { readOnly: true });
  const stmt = (sql) => db.prepare(sql);
  const q = {
    kanji: stmt("SELECT data FROM kanji WHERE c = ?"),
    strokes: stmt("SELECT paths FROM strokes WHERE c = ?"),
    entry: stmt("SELECT id, rank, data FROM entries WHERE id = ?"),
    entriesByForm: stmt("SELECT e.id, e.rank, e.data FROM forms f JOIN entries e ON e.id = f.id WHERE f.text = ? ORDER BY e.rank, e.id"),
    wordsForKanji: stmt("SELECT e.id, e.rank, e.data FROM kanji_words kw JOIN entries e ON e.id = kw.id WHERE kw.c = ? ORDER BY kw.rank, kw.id LIMIT ?"),
    furigana: stmt("SELECT segs FROM furigana WHERE text = ? AND reading = ?"),
    sentencesForKanji: stmt("SELECT s.id, s.text, s.score FROM sentence_kanji sk JOIN sentences s ON s.id = sk.sid WHERE sk.c = ? ORDER BY sk.score DESC LIMIT ?"),
    sentenceWords: stmt("SELECT word, checked FROM sentence_words WHERE sid = ?"),
    wordCount: stmt("SELECT n FROM word_counts WHERE word = ?"),
    meta: stmt("SELECT value FROM meta WHERE key = ?"),
  };
  const parseEntry = (row) => (row ? { id: row.id, rank: row.rank, ...JSON.parse(row.data) } : null);

  return {
    close: () => db.close(),
    getKanji(c) {
      const row = q.kanji.get(c);
      return row ? JSON.parse(row.data) : null;
    },
    getStrokes(c) {
      const row = q.strokes.get(c);
      return row ? JSON.parse(row.paths) : null;
    },
    getEntry: (id) => parseEntry(q.entry.get(id)),
    entriesByForm: (text) => q.entriesByForm.all(text).map(parseEntry),
    wordsForKanji: (c, limit = 400) => q.wordsForKanji.all(c, limit).map(parseEntry),
    getFurigana(text, reading) {
      const row = q.furigana.get(text, reading);
      return row ? row.segs : null;
    },
    sentencesForKanji: (c, limit = 300) => q.sentencesForKanji.all(c, limit),
    sentenceWords: (sid) => q.sentenceWords.all(sid),
    /** Number of trusted example sentences that use `word`. */
    wordUsage: (word) => q.wordCount.get(word)?.n ?? 0,
    meta(key) {
      const row = q.meta.get(key);
      return row ? row.value : null;
    },
  };
}
