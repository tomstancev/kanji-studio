// The user's own example sentences (browser and Node).
//
// Sentences are typed with furigana in brackets after the kanji they belong to:
//     図書館[としょかん]で 本[ほん]を 読[よ]みます。
// A reading applies to the run of kanji just before it. To give a reading to only part of a run,
// mark where its base starts with ｜ (as in Aozora Bunko): 日本｜語[ご]. Braces make words bold:
// {図書館[としょかん]}. Without braces, the worksheet makes the practised word bold.
// The worksheet engine uses its own markup ("[図書館|としょかん]"); this module converts both ways.
import { isKanji, isKana } from './kanji-db.js';
import { parseMarkup, unitsToMarkup, splitReading, kataToHira } from './worksheet.js';

const OPEN = new Set(['[', '［']);
const CLOSE = new Set([']', '］']);
const MARK = new Set(['|', '｜']);
const BOLD_ON = new Set(['{', '｛']);
const BOLD_OFF = new Set(['}', '｝']);
const SPACE = /[\s　]/u;
const READING_RE = /^[ぁ-ゖァ-ヺー]+$/u;

/**
 * Parse a sentence typed by the user.
 * @returns {{markup: string, units: object[], text: string, errors: string[], missing: string[]}}
 *   `missing` lists kanji that have no furigana.
 */
export function parseUserSentence(input) {
  const cps = Array.from(String(input || '').normalize('NFC'));
  const units = [];
  const errors = [];
  let bold = false;
  let mark = null;
  for (let i = 0; i < cps.length; i++) {
    const c = cps[i];
    if (BOLD_ON.has(c)) { if (bold) errors.push('A “{” is opened twice.'); bold = true; continue; }
    if (BOLD_OFF.has(c)) { if (!bold) errors.push('A “}” has no matching “{”.'); bold = false; continue; }
    if (MARK.has(c)) { mark = units.length; continue; }
    if (SPACE.test(c)) {
      if (units.length && !units[units.length - 1].space) units.push({ space: true });
      continue;
    }
    if (OPEN.has(c)) {
      let j = i + 1;
      while (j < cps.length && !CLOSE.has(cps[j])) j++;
      if (j >= cps.length) { errors.push('A “[” has no closing “]”.'); break; }
      const reading = cps.slice(i + 1, j).join('').trim();
      i = j;
      if (!reading) { errors.push('Empty furigana “[]”.'); continue; }
      if (!READING_RE.test(reading)) { errors.push(`Furigana “${reading}” must be written in hiragana or katakana.`); continue; }
      let start = units.length;
      if (mark !== null) start = mark;
      else while (start > 0 && !units[start - 1].space && !units[start - 1].ruby && isKanji(units[start - 1].base)) start--;
      mark = null;
      const base = units.slice(start);
      if (!base.length || base.some((u) => u.space || u.ruby)) {
        errors.push(`Furigana “[${reading}]” must follow the kanji it belongs to.`);
        continue;
      }
      units.splice(start, base.length, { base: base.map((u) => u.base).join(''), ruby: reading, bold: base.some((u) => u.bold) });
      continue;
    }
    if (CLOSE.has(c)) { errors.push('A “]” has no matching “[”.'); continue; }
    units.push({ base: c, ruby: null, bold });
  }
  if (bold) errors.push('A “{” has no closing “}”.');
  while (units.length && units[units.length - 1].space) units.pop();
  const text = units.map((u) => (u.space ? ' ' : u.base)).join('');
  const missing = units.filter((u) => !u.space && !u.ruby && isKanji(u.base)).map((u) => u.base);
  return { markup: unitsToMarkup(units), units, text, errors, missing };
}

/** Worksheet markup -> the bracket syntax above (to edit a copy of an automatic example). */
export function toUserSyntax(markup) {
  const units = parseMarkup(markup);
  let out = '';
  let bold = false;
  units.forEach((u, i) => {
    if (u.space) { out += ' '; return; }
    if (!!u.bold !== bold) { out += u.bold ? '{' : '}'; bold = !!u.bold; }
    if (u.ruby) {
      const prev = units[i - 1];
      const needsMark = Array.from(u.base).some((c) => !isKanji(c))
        || (prev && !prev.space && !prev.ruby && isKanji(prev.base));
      out += `${needsMark ? '｜' : ''}${u.base}[${u.ruby}]`;
    } else out += u.base;
  });
  return bold ? `${out}}` : out;
}

/** Plain text of a sentence in the bracket syntax (no furigana or braces). */
export function userPlainText(input) {
  return parseUserSentence(input).text;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Worksheet markup -> HTML with <ruby> (for previews in the app). */
export function markupToHtml(markup, { furigana = true } = {}) {
  let html = '';
  let bold = false;
  for (const u of parseMarkup(markup)) {
    if (u.space) { html += ' '; continue; }
    if (!!u.bold !== bold) { html += u.bold ? '<b>' : '</b>'; bold = !!u.bold; }
    html += u.ruby && furigana ? `<ruby>${esc(u.base)}<rt>${esc(u.ruby)}</rt></ruby>` : esc(u.base);
  }
  return bold ? `${html}</b>` : html;
}

function stem(reading) {
  return kataToHira(reading.replace(/^-+|-+$/g, '').split('-')[0]);
}

/** Best guess for one kanji with no word around it. */
// Kana a dictionary-form ending can turn into when the word is conjugated (会う -> 会い, 会わ, 会っ).
const GODAN = {
  う: 'わいうえおっ', く: 'かきくけこい', ぐ: 'がぎぐげごい', す: 'さしすせそ', つ: 'たちつてとっ',
  ぬ: 'なにぬねのん', ぶ: 'ばびぶべぼん', む: 'まみむめもん', る: 'らりるれろっ',
};
const ADJECTIVE = 'くかけさそすい'; // 長い -> 長く, 長かった, 長ければ, 長さ, 長そう, 長すぎる

/** Does the kana after a kanji fit the okurigana `okuri` of one of its kun readings? 2 exact, 1 conjugated, 0 no. */
function okuriganaFit(okuri, after) {
  if (!after) return 0;
  if (after.startsWith(okuri)) return 2;
  const s = okuri.slice(0, -1);
  const last = okuri.slice(-1);
  if (!after.startsWith(s)) return 0;
  const c = after[s.length];
  if (!c) return 0;
  if (last === 'る' && (s || 'らりるれろっ'.includes(c))) return 1;   // 食べる -> 食べ, 走る -> 走っ
  if (GODAN[last] && GODAN[last].includes(c)) return 1;
  if (last === 'い' && ADJECTIVE.includes(c)) return 1;
  return 0;
}

// 来る is irregular: 来ます/来て/来た き, 来ない/来よう/来られる/来い こ, 来る/来れば く
function readKuru(after) {
  if (!after) return null;
  if ('まてたち'.includes(after[0])) return 'き';
  if ('なよらさい'.includes(after[0])) return 'こ';
  if ('るれ'.includes(after[0])) return 'く';
  return null;
}

/**
 * Most likely reading of one kanji, from its neighbours. `after` is the kana written right after it
 * (its okurigana, if any); `prev`/`next` are the neighbouring units.
 */
function guessKanji(rec, prev, next, after = '') {
  if (!rec) return null;
  const nextKana = next && !next.space && !next.ruby && isKana(next.base) ? kataToHira(next.base) : null;
  const afterKana = kataToHira(after || nextKana || '');
  const afterKanji = prev && !prev.space && isKanji(prev.base);
  const inCompound = [prev, next].some((u) => u && !u.space && isKanji(u.base) && u.base !== '々');
  if (nextKana && rec.o && rec.o[nextKana]) return rec.o[nextKana][1];        // 食べ -> た, 好き -> す
  if (afterKana && !afterKanji) {
    // kun readings whose okurigana fit what is written: exactly (見る) first, then conjugated (会い, 長く)
    let best = null;
    for (const k of rec.kun || []) {
      if (k.startsWith('-') || !k.includes('-')) continue;
      const fit = okuriganaFit(kataToHira(k.split('-')[1]), afterKana);
      if (fit && (!best || fit > best.fit)) best = { k, fit };
    }
    if (best) return stem(best.k);
  }
  if (inCompound && rec.on && rec.on.length) return kataToHira(rec.on[0]);     // 会社 -> かい・しゃ
  if (rec.w) return rec.w[0];                                                    // 本 -> ほん
  const kun = (rec.kun || []).find((k) => !k.startsWith('-') && !k.endsWith('-'));
  if (kun) return stem(kun);
  if (rec.on && rec.on.length) return kataToHira(rec.on[0]);
  return null;
}

/**
 * Add suggested furigana to every kanji that has none, keeping the readings already typed.
 * Words of 2-4 characters are looked up in the dictionary first (図書館 としょかん); other kanji
 * get their most likely reading. The result is a suggestion for the user to check.
 * @param {string} input  sentence in the bracket syntax
 * @param {{getKanji: (c: string) => Promise<object|null>, getWord: (form: string) => Promise<object|null>}} lookup
 * @returns {Promise<{text: string, added: number, unknown: string[]}>}
 */
export async function suggestFurigana(input, lookup) {
  const parsed = parseUserSentence(input);
  if (parsed.errors.length) return { text: input, added: 0, unknown: [], errors: parsed.errors };
  const units = parsed.units.map((u) => ({ ...u }));
  const plain = (u) => u && !u.space && !u.ruby && Array.from(u.base).length === 1;
  let added = 0;
  const unknown = [];
  const out = [];
  let i = 0;
  while (i < units.length) {
    const u = units[i];
    if (!plain(u) || !isKanji(u.base)) { out.push(u); i++; continue; }
    let done = false;
    // words of kanji only first (今日 きょう), then words with kana (食べ物), so that a particle
    // after a word is not read as part of a longer entry (今日は こんにちは)
    const tries = [];
    for (const kanjiOnly of [true, false]) for (let len = 4; len >= 2; len--) tries.push([len, kanjiOnly]);
    for (const [len, kanjiOnly] of tries) {
      if (done) break;
      const chunk = units.slice(i, i + len);
      if (chunk.length < len || !chunk.every(plain)) continue;
      if (kanjiOnly !== chunk.every((c) => isKanji(c.base))) continue;
      const chars = chunk.map((c) => c.base);
      const word = await lookup.getWord(chars.join(''));
      if (!word) continue;
      const split = splitReading(chars, word.r);
      if (!split) continue;
      for (const seg of split) {
        if (seg.kana) out.push({ base: seg.text, ruby: null, bold: chunk[0].bold });
        else { out.push({ base: seg.text, ruby: seg.reading, bold: chunk.some((c) => c.bold) }); added += Array.from(seg.text).length; }
      }
      i += len;
      done = true;
    }
    if (done) continue;
    let reading = null;
    if (u.base === '々') {
      const prev = out[out.length - 1];
      reading = prev && prev.ruby && Array.from(prev.base).length === 1 ? prev.ruby : null;
    } else {
      let after = '';
      for (let j = i + 1; j < units.length && plain(units[j]) && isKana(units[j].base); j++) after += units[j].base;
      const prevUnit = out[out.length - 1];
      reading = u.base === '来' && after ? readKuru(kataToHira(after)) : null;
      if (!reading) reading = guessKanji(await lookup.getKanji(u.base), prevUnit && !prevUnit.space ? prevUnit : units[i - 1], units[i + 1], after);
    }
    if (reading) { out.push({ ...u, ruby: reading }); added++; } else { out.push(u); unknown.push(u.base); }
    i++;
  }
  return { text: toUserSyntax(unitsToMarkup(out)), added, unknown, errors: [] };
}

/** Kanji of a card a sentence must contain to be offered for it. */
export function sentenceMatchesCard(text, chars) {
  return chars.some((c) => isKanji(c) && c !== '々' && text.includes(c));
}
