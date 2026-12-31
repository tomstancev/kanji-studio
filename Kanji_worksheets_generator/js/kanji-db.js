// Kanji database access (browser and Node).
// Records live in data/k/NN.json shards (NN = code point % shards), built by tools/build_data.py.

export class KanjiDB {
  /** @param {(path: string) => Promise<any>} loadJson  loads a JSON file relative to the app root */
  constructor(loadJson) {
    this.loadJson = loadJson;
    this.index = null;
    this.shards = new Map();
    this.wordShards = new Map();
    this.supported = new Set();
  }

  async init() {
    if (!this.index) {
      this.index = await this.loadJson('data/index.json');
      this.supported = new Set(Array.from(this.index.kanji));
    }
    return this.index;
  }

  has(ch) {
    return this.supported.has(ch);
  }

  async get(ch) {
    await this.init();
    if (!this.has(ch)) return null;
    const n = ch.codePointAt(0) % this.index.shards;
    if (!this.shards.has(n)) {
      const name = String(n).padStart(2, '0');
      this.shards.set(n, this.loadJson(`data/k/${name}.json`));
    }
    const shard = await this.shards.get(n);
    return shard[ch] ? { char: ch, ...shard[ch] } : null;
  }

  /**
   * A dictionary word of 2-4 characters (仕事, 図書館, 誕生日, 食べ物), or null.
   * @returns {Promise<{form: string, r: string, g: string, j?: number, x?: object}|null>}
   */
  async getWord(form) {
    await this.init();
    const cps = Array.from(form || '');
    if (cps.length < 2 || cps.length > MAX_CHARS || !this.index.words) return null;
    const n = cps[0].codePointAt(0) % this.index.words.shards;
    if (!this.wordShards.has(n)) {
      const name = String(n).padStart(2, '0');
      this.wordShards.set(n, this.loadJson(`data/w/${name}.json`));
    }
    const shard = await this.wordShards.get(n);
    return shard[form] ? { form, ...shard[form] } : null;
  }
}

/** Characters allowed in one pair field: a kanji pair, or a word such as 図書館 or 一生懸命. */
export const MAX_CHARS = 4;

const KANJI_RE = /[々㐀-䶿一-鿿豈-﫿\u{20000}-\u{2FFFF}]/u;
const KANA_RE = /^[\u3041-\u3096\u30a1-\u30fa\u30fc]$/u;

/** Hiragana or katakana: allowed next to a kanji, as in File1's 好き, 食べ, 寒い. */
export function isKana(ch) {
  return KANA_RE.test(ch);
}

export function isKanji(ch) {
  return KANJI_RE.test(ch);
}

/**
 * Parse one pair field: kanji ("日・月", "日 月"), a word ("仕事", "図書館", "誕生日"), or a kanji
 * with kana ("好き", "寒い", "食べ物").
 * `separated` is true when a separator was typed between the characters (日・月, 図・書・館: single
 * kanji); without one (仕事, 図書館) the characters may be shown as the word they form.
 * @returns {{chars: string[], error: string|null, separated: boolean}}
 */
export function parsePair(text, db) {
  const cps = Array.from((text || '').normalize('NFC'));
  const isSep = (c) => /[\s・･,、，/／|｜.。\-_]/u.test(c);
  const raw = cps.filter((c) => !isSep(c));
  const fail = (error) => ({ chars: [], error, separated: false });
  if (raw.length === 0) return fail('Enter 1–4 characters');
  const notKanji = raw.filter((c) => !isKanji(c) && !isKana(c));
  if (notKanji.length) return fail(`Not a kanji: ${notKanji.join(' ')}`);
  if (raw.length > MAX_CHARS) return fail(`Use at most ${MAX_CHARS} characters per pair`);
  if (!raw.some((c) => isKanji(c) && c !== '々')) return fail('Include a kanji (kana may follow it, as in 好き)');
  if (raw[0] === '々') return fail('々 repeats the kanji before it, so it cannot come first');
  if (db) {
    const unknown = raw.filter((c) => isKanji(c) && !db.has(c));
    if (unknown.length) return fail(`No stroke-order data for ${unknown.join(' ')}`);
  }
  const first = cps.indexOf(raw[0]);
  const last = cps.lastIndexOf(raw[raw.length - 1]);
  const separated = raw.length >= 2 && cps.slice(first, last + 1).some(isSep);
  return { chars: raw, error: null, separated };
}
