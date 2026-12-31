// YouTube description generator.
//
// Every fact comes from the dictionary data: readings and meanings from the
// jōyō table, KANJIDIC2 and JMdict; examples and their translations from
// Tatoeba; word lists from Tatoeba's word index; components from KanjiVG.
// Wording that data cannot give is in phrases.mjs and components.mjs (reviewed
// by hand), and grammar-data.mjs. The layout follows ideal_description_ex.txt.
// When neither has something, it is left out rather than guessed.
import { hasKanji, isKana, isKanji, toHiragana } from "../../shared/kana.mjs";
import { captionMeaning, cleanGloss, formZipf, isCommonForm, isUsableForm, looksProper, readingsForForm } from "../entries.mjs";
import { componentInfo, DISPLAY, isDisplayable } from "./components.mjs";
import { adjectiveStem, conjugate, masuStem, verbClass, VERB_GROUPS } from "./conjugate.mjs";
import { ADVERBS, DEFAULT_CATEGORY, pastTense, DEFAULT_READING, PREDICATE_ENGLISH, PRONOUN_ENGLISH, UNCOUNTABLE, VERB_ENGLISH, WORD_EXAMPLES } from "./grammar-data.mjs";
import { ADJECTIVE_ENGLISH, ADJECTIVE_NOUNS, COLLOCATIONS, SURU_ENGLISH, WORD_ENGLISH, WORD_PHRASES } from "./phrases.mjs";

export const CATEGORIES = { i: "い-adjective", na: "な-adjective", noun: "Noun", verb: "Verb", adv: "Adverb" };
export const SECTION_IDS = ["header", "examples", "usage", "position", "grammar", "explanation", "structure", "hashtags"];
export const MAX_EXAMPLES = 4;
const TITLES = {
  header: "Classification and readings",
  examples: "Examples",
  explanation: "Kanji explanation",
  structure: "Kanji structure",
  usage: "Common usage",
  position: "Position in a sentence",
  hashtags: "Hashtags",
};
const USAGE_ITEMS = 6;

/** A word the generator cannot describe; the message is shown to the user. */
export class DescriptionError extends Error {
  constructor(message, suggestions = []) {
    super(message);
    this.suggestions = suggestions;
  }
}

// ---------------------------------------------------------------- text helpers

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** Also nested ones: "dog (Canis (lupus) familiaris)" → "dog". */
function withoutParentheses(s) {
  const shorter = s.replace(/\s*\([^()]*\)/g, "");
  return shorter === s ? s.replace(/\s*\(.*$|\)/g, "") : withoutParentheses(shorter);
}
// "(not) at all" keeps its note: without it the meaning would be the opposite.
const stripNotes = (s) => (/^\(not\) /.test(s) ? "(not) " : "") + withoutParentheses(cleanGloss(s)).replace(/^\.\.\.\s*|\s*\.\.\.$/g, "").trim();
const sentence = (s) => (/[.!?…]$/.test(s) ? s : `${s}.`);
const article = (phrase) => `${/^(?:[aeio]|un(?!i)|u[^ns]|hon|hour)/i.test(phrase) ? "an" : "a"} ${phrase}`;
const list = (items, joiner = "and") =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")}${items.length > 2 ? "," : ""} ${joiner} ${items.at(-1)}`;
const quoted = (s) => `“${s}”`;
const pair = (ja, en) => `${ja}${ja.endsWith("）") ? "" : " "}– ${en}`;
const annotated = (text, reading) => (reading && hasKanji(text) ? `${text}（${reading}）` : text);
const formatKun = (r) => {
  const [stem, okurigana] = r.replace(/^-|-$/g, "").split(".");
  return okurigana ? `${stem}（${okurigana}）` : stem;
};
const rotate = (items, by) => (items.length ? items.map((_, i) => items[(i + by) % items.length]) : items);
const distinct = (items) => [...new Set(items)];

// ------------------------------------------------------------- word categories

const POS = {
  i: /^adjective \(keiyoushi\)/,
  na: /^adjectival nouns/,
  noun: /^(?:noun \(common\)|pronoun|numeric|nouns which may take)/,
  suru: /aux\. verb suru/,
  adv: /^(?:adverb|nouns?,? adverbial)/,
};

function categoriesOf(entry) {
  const out = [];
  for (const sense of entry.s) {
    for (const p of sense.pos ?? []) {
      if (POS.i.test(p)) out.push("i");
      else if (POS.na.test(p)) out.push("na");
      else if (POS.noun.test(p)) out.push("noun");
      else if (POS.adv.test(p)) out.push("adv");
      else if (POS.suru.test(p) || verbClass([p])) out.push("verb");
    }
  }
  return distinct(out);
}

const matchesCategory = (sense, category) =>
  (sense.pos ?? []).some((p) => (category === "verb" ? POS.suru.test(p) || verbClass([p]) : POS[category].test(p)));

// ------------------------------------------------------------------- sentences

// Not suitable under a learning video, even when correct.
const SENSITIVE =
  /\b(?:kill|murder|suicid|dead\b|death|die[ds]?\b|dying|corpse|rape|sex|naked|nude|drunk|drug|gun\b|guns\b|shot\b|shoot|bomb|blood|hell\b|damn|shit|fuck|bitch|bastard|idiot|stupid|fool|ugly|hate|terroris|weapon|cancer|prison|arrest|abus|porn|whore|slave|nazi|hitler|jew|muslim|christian|god\b|allah|breast|penis|vagina|pregnan|abortion|toilet|poop|pee\b|fart|divorc|affair|virgin|beat (?:him|her|me|you)|steal|stole|robb|thief)/i;
const NOT_PLAIN = /[A-Za-zＡ-Ｚａ-ｚ0-9０-９「」『』（）()［］[\]～…]/;
const NAMES = /トム|メアリー|メアリ|ジョン|ボブ|ジム|マイク|ケン|ナンシー|ジェーン|ビル|ベティ/;
const POLITE = /(?:です|ます|ました|ません|でした|ましょう|ください)[かねよ]?[。？]$/;
const ROUGH = /(?:ぜ|ぞ|やがる|だろうが|かよ|てめ|ねえよ)[。！]?$/;

const STOP_WORDS = new Set("to a an the be is of in on at for with do get go one's one oneself something someone and or it by up".split(" "));
const words = (s) => s.toLowerCase().match(/[a-z']+/g) ?? [];

/** True when a gloss is the word the translation actually uses. */
function appearsIn(gloss, en) {
  const content = words(gloss).filter((w) => !STOP_WORDS.has(w));
  if (!content.length) return false;
  const target = words(en);
  return content.every((w) => target.some((t) => t === w || (w.length >= 4 && t.startsWith(w.replace(/[ey]$/, "")) && t.length - w.length <= 3)));
}

const SKIPPED_POS = /^(?:particle|auxiliary|copula|interjection|suffix|prefix|counter|noun, used as a (?:suffix|prefix))/;
// Helper verbs written in kana (食べている, 見てくれる) are grammar, not vocabulary.
const HELPERS = new Set(["為る", "居る", "呉れる", "仕舞う", "行く", "来る", "見る", "下さる", "頂く", "貰う", "する", "いる", "御座る", "致す", "置く", "欲しい", "成る", "様", "為", "事", "物", "訳", "筈", "積もり", "の", "ん", "さん", "君", "ちゃん", "様だ", "のです", "のだ", "だけ", "所", "とする", "です", "だ", "無い", "ない", "そうだ", "有る", "ある"]);

export function createDescriptionService({ db, kanji, store }) {
  // ------------------------------------------------------------ dictionary

  function rankEntries(entries, w) {
    const affix = (e) => e.s.every((s) => (s.pos ?? []).every((p) => SKIPPED_POS.test(p)));
    const kanaOnly = (e) => !e.k.length || e.s[0]?.uk;
    return entries
      .filter((e) => (hasKanji(w) ? e.k.includes(w) : e.r.includes(w)))
      .sort(
        (a, b) =>
          affix(a) - affix(b) ||
          (hasKanji(w) ? 0 : Number(Boolean(kanaOnly(b))) - Number(Boolean(kanaOnly(a)))) ||
          Number(Boolean(b.b)) - Number(Boolean(a.b)) ||
          a.rank - b.rank,
      );
  }

  /** は, から, たい, ですか… : grammar words, whatever kanji words sound the same. */
  function isGrammarWord(w) {
    if (hasKanji(w)) return false;
    if (/^(?:です|でしょ|ます|ませ|だろ|じゃ|ちゃ|って)/.test(w)) return true;
    if (/^(?:には|にも|では|でも|とは|とも|からは|ながら|ほど|まで|として|について|によって|による|において|ために|ように|ような|という|といった|どころか|いないいないばー)$/.test(w)) return true;
    return db.entriesByForm(w).some(
      (e) => e.r.includes(w) && (!e.k.length || e.s[0].uk) && /^(?:particle|auxiliary|copula|conjunction|suffix)/.test(e.s[0].pos?.[0] ?? ""),
    );
  }

  /** First gloss of an entry, without notes in parentheses. */
  const firstGloss = (entry) => entry.s.flatMap((x) => x.en.map(stripNotes)).find(Boolean) ?? "";

  /** One short translation, preferring the reviewed wording. */
  const shortEnglish = (text, entry) => (WORD_ENGLISH[text] ?? ADJECTIVE_ENGLISH[text] ?? firstGloss(entry)).replace(/;.*$/, "").toLowerCase().replace(/\b(?:japan|japanese|english|i)\b/g, capital);

  function entryForToken(t) {
    if (t.id) return db.getEntry(t.id);
    const ranked = rankEntries(db.entriesByForm(t.w), t.w);
    return (t.r && ranked.find((e) => e.r.some((r) => toHiragana(r) === toHiragana(t.r)))) || ranked[0] || null;
  }

  function tokenReading(t, entry) {
    if (t.r) return toHiragana(t.r);
    const i = entry.k.indexOf(t.w);
    return (i >= 0 && readingsForForm(entry, i)[0]) || entry.r[0];
  }

  /** "車 – くるま – Car", or null for particles, endings and unknown words. */
  function vocabularyLine(t, en) {
    const surface = t.s ?? t.w;
    if (HELPERS.has(t.w) && !hasKanji(surface)) return null;
    if (!WORD_ENGLISH[t.w] && (isGrammarWord(t.w) || ([...t.w].length === 1 && !hasKanji(t.w)))) return null;
    const entry = entryForToken(t);
    if (!entry) return null;
    if ((entry.s[0].pos ?? []).every((p) => SKIPPED_POS.test(p))) return null;
    if (t.w === "良い" && surface.endsWith("く")) return "良く – よく – Well";
    let gloss = WORD_ENGLISH[t.w];
    if (!gloss) {
      const all = entry.s.flatMap((s) => s.en.map(stripNotes)).filter(Boolean);
      gloss = all.find((g) => appearsIn(g, en)) ?? all[0];
    }
    if (!gloss) return null;
    const reading = tokenReading(t, entry);
    if (!hasKanji(surface)) return `${hasKanji(t.w) ? reading : t.w} – ${capital(gloss)}`;
    // The index may list another spelling (綺麗 for 奇麗): show the one used.
    const shown = [...t.w].filter(isKanji).every((c) => surface.includes(c)) ? t.w : null;
    return shown ? `${shown} – ${reading} – ${capital(gloss)}` : null;
  }

  // ------------------------------------------------------------ resolving

  function suggestionsFor(text) {
    const chars = distinct([...text].filter(isKanji)).slice(0, 3);
    return distinct(chars.flatMap((c) => (kanji.getKanjiInfo(c) ? kanji.vocabulary(c, 4).map((v) => v.text) : []))).filter((w) => w !== text).slice(0, 6);
  }

  /** Finds the dictionary word, its reading and the category to describe. */
  function resolve(input, wantedCategory, wantedReading) {
    const text = (input ?? "").trim();
    if (!hasKanji(text)) throw new DescriptionError("Enter a word that contains at least one kanji (e.g. 遅い or 図書館).");
    if (![...text].every((c) => isKanji(c) || isKana(c))) throw new DescriptionError("Use only kanji and kana.");
    const info = kanji.wordInfo(text);
    const typedSuru = info.suffix === "する";
    const base = info.text;
    const options = [];
    for (const c of info.candidates) {
      if (c.source !== "dictionary") continue;
      const entry = db.getEntry(c.entryId);
      let categories = categoriesOf(entry);
      if (typedSuru) categories = categories.filter((x) => x === "verb");
      if (!categories.length) continue;
      options.push({ entry, reading: typedSuru ? c.reading.slice(0, -2) : c.reading, segments: c.segments, categories });
    }
    if (!options.length) {
      const known = info.candidates.some((c) => c.source === "dictionary");
      throw new DescriptionError(
        known
          ? `${text} is in the dictionary, but not as an adjective, noun, verb or adverb.`
          : `${text} was not found in the dictionary. Enter the dictionary form of a word (遅い, not 遅く).`,
        suggestionsFor(text),
      );
    }
    const usual = (o) => Number(o.reading === DEFAULT_READING[base]);
    options.sort((a, b) => usual(b) - usual(a));
    const readings = distinct(options.map((o) => o.reading));
    const pool = options.filter((o) => !wantedReading || o.reading === wantedReading);
    const usable = pool.length ? pool : options;
    const detectedOption = usable.find((o) => o.categories.includes(DEFAULT_CATEGORY[base])) ?? usable[0];
    let [detected] = detectedOption.categories;
    const firstSense = detectedOption.entry.s[0].pos ?? [];
    // 普通, 当然: "の-adjectives" that also take な, not nouns.
    if (detected === "noun" && firstSense.some((p) => POS.na.test(p)) && !firstSense.some((p) => /^noun \(common\)/.test(p))) detected = "na";
    if (detectedOption.categories.includes(DEFAULT_CATEGORY[base])) detected = DEFAULT_CATEGORY[base];
    if (typedSuru) detected = "verb";
    const listed = distinct(usable.filter((o) => o.reading === detectedOption.reading).flatMap((o) => o.categories));
    // Nouns, な-adjectives and adverbs overlap in Japanese, so those can be
    // chosen by hand. い-adjectives and verbs must conjugate, which only a word
    // the dictionary lists as one can do.
    const flexible = listed.some((c) => ["na", "noun", "adv"].includes(c)) ? ["na", "noun", "adv"] : [];
    const allowed = distinct([...listed, ...flexible]);
    const category = wantedCategory || detected;
    const option = wantedCategory ? (usable.find((o) => o.categories.includes(wantedCategory)) ?? detectedOption) : detectedOption;
    if (!option.categories.includes(category) && !allowed.includes(category)) {
      throw new DescriptionError(`${text} cannot be described with the ${CATEGORIES[category]} template. The dictionary lists it as: ${listed.map((c) => CATEGORIES[c]).join(", ")}.`);
    }
    const { entry, segments } = option;

    const sense = entry.s.find((s) => matchesCategory(s, category)) ?? entry.s[0];
    const word = { base, text: base, reading: option.reading, entry, segments, category, sense, readings };
    word.categories = allowed;
    word.detected = detected;
    word.listed = option.categories.includes(category);
    word.listedAs = listed;
    word.ambiguous = readings.length > 1;
    if (category === "verb") {
      word.verbClass = verbClass(sense.pos);
      if (!word.verbClass) {
        // 勉強 → 勉強する
        word.verbClass = "suru";
        word.isSuruNoun = true;
        word.text = `${base}する`;
        word.reading = `${option.reading}する`;
      }
    }
    word.isYoi = (sense.pos ?? []).some((p) => /yoi\/ii/.test(p));
    word.meaning = captionMeaning({ s: [sense] }, 2);
    word.english = englishFor(word);
    if (word.isSuruNoun && word.english) word.meaning = `to ${word.english}`;
    word.glosses = word.isSuruNoun && word.english ? [word.meaning] : distinct(sense.en.map(stripNotes).filter(Boolean)).slice(0, 2);
    const better = category === "verb" && !word.isSuruNoun && VERB_ENGLISH[`${base}:${word.reading}`];
    if (better) {
      word.english = better;
      word.meaning = `to ${better}`;
      word.glosses = distinct([word.meaning, ...word.glosses]).slice(0, 2);
    }
    word.kanji = distinct([...base].filter((c) => isKanji(c) && c !== "々"));
    return word;
  }

  /** English that fits in a phrase: an adjective, or a verb without "to". */
  function englishFor(word) {
    const gloss = stripNotes(word.sense.en[0]);
    if (word.category === "i" || word.category === "na") {
      if (word.base in ADJECTIVE_ENGLISH) return ADJECTIVE_ENGLISH[word.base];
      if (/^(?:to|the|a|an|I|I'm|there) /.test(gloss) || gloss.split(" ").length > 2) return null;
      // A na-adjective glossed with a noun ("danger") cannot be used as an adjective.
      if (word.category === "na" && (/(?:ness|ity|ment|tion|sion|ance|ence|ety|cy|ism|ing|er|or)$/.test(gloss) || !/ $|(?:al|ic|ive|ous|ful|less|able|ible|ant|ent|ary|ed|ish|ct|te|ld|nt|le|ure|re|ar|id|in|ly)$/.test(gloss))) return null;
      return gloss;
    }
    if (word.category === "adv") return ADVERBS[word.base]?.en ?? null;
    if (word.isSuruNoun) return SURU_ENGLISH[word.base] ?? null;
    if (word.category === "verb") return /^to \S/.test(gloss) ? gloss.slice(3).replace(/,.*$/, "") : null;
    return null;
  }

  // ------------------------------------------------------------- sections

  function classification(word) {
    if (word.category === "i") return "い-adjective (い形容詞)";
    if (word.category === "na") return "な-adjective (な形容詞)";
    if (word.category === "noun") return "Noun (名詞)";
    if (word.category === "adv") return "Adverb (副詞)";
    const [group, name, ja] = VERB_GROUPS[word.verbClass];
    const pos = word.sense.pos ?? [];
    const kinds = [];
    if (pos.includes("transitive verb")) kinds.push("transitive (他動詞)");
    if (pos.includes("intransitive verb")) kinds.push("intransitive (自動詞)");
    return [`Verb (動詞) – ${group}: ${name} (${ja})`, kinds.length && capital(list(kinds, "or"))].filter(Boolean).join("\n");
  }

  function kanjiReadings(word, c) {
    const info = kanji.getKanjiInfo(c) ?? {};
    const special = new Set(info.special ?? []);
    const on = (info.on ?? []).filter((r) => !special.has(r));
    let kun = distinct((info.kun ?? []).filter((r) => !special.has(r)).map((r) => r.replace(/^-|-$/g, "")));
    if (word.kanji.length === 1) {
      // As in the reference: only the kun'yomi the word itself uses.
      const same = kun.filter((r) => r.replace(".", "") === word.reading);
      const segment = word.segments.find((s) => s.text === c)?.reading;
      const stem = kun.filter((r) => r.split(".")[0] === segment);
      if (same.length || stem.length) kun = same.length ? same : stem;
    }
    return { on: on.length ? on : (info.on ?? []), kun: kun.map(formatKun) };
  }

  function headerSection(word) {
    const blocks = [classification(word)];
    const single = word.kanji.length === 1;
    const rows = word.kanji.map((c) => ({ c, ...kanjiReadings(word, c) }));
    const covered = single && (rows[0].kun.some((r) => r.replace(/[（）]/g, "") === word.reading) || rows[0].on.some((r) => toHiragana(r) === word.reading));
    if (!covered) blocks.push(`Reading (読み方): ${word.reading}`);
    const rowsOut = [];
    for (const [key, label] of [["on", "Onyomi (音読み)"], ["kun", "Kunyomi (訓読み)"]]) {
      const filled = rows.filter((r) => r[key].length);
      if (!filled.length) continue;
      rowsOut.push(single ? `${label}: ${filled[0][key].join("、")}` : `${label}:\n${filled.map((r) => `${r.c} – ${r[key].join("、")}`).join("\n")}`);
    }
    blocks.push(rowsOut.join(single ? "\n" : "\n\n"));
    return blocks.filter(Boolean).join("\n\n");
  }

  /** Example sentences for the word, best first. */
  function findSentences(word) {
    const forms = word.isSuruNoun ? [word.text, word.base] : distinct([word.base, ...word.entry.k]);
    const kanaStem = word.base.length > 1 && !isKanji([...word.base].at(-1)) ? word.reading.slice(0, -1) : word.reading.replace(/する$/, "");
    const kanjiStem = word.base.length > 1 && !isKanji([...word.base].at(-1)) ? word.base.slice(0, -1) : word.base;
    const seen = new Set();
    const scored = [];
    for (const row of forms.flatMap((f) => store.sentencesForWord(f))) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const s = { ...row };
      const at = s.tokens.findIndex((t) => forms.includes(t.w));
      const token = s.tokens[at];
      let surface = token.s ?? token.w;
      let respelled = false;
      if (!surface.includes(kanjiStem)) {
        // The sentence writes the word in kana (きれい): show it in kanji (綺麗).
        if (!surface.startsWith(kanaStem) || kanaStem.length < 2 || s.text.split(surface).length !== 2) continue;
        const inKanji = kanjiStem + surface.slice(kanaStem.length);
        s.text = s.text.replace(surface, inKanji);
        surface = inKanji;
        respelled = true;
      }
      if (!s.text.includes(surface)) continue;
      const followedBySuru = token.w === word.text || s.tokens[at + 1]?.w === "為る";
      if (word.isSuruNoun && !followedBySuru) continue;
      const tokenRead = token.r && toHiragana(token.r);
      if (tokenRead && tokenRead !== word.reading && tokenRead !== word.reading.replace(/する$/, "")) continue;
      if (!tokenRead && word.ambiguous && word.reading !== word.readings[0]) continue;
      const length = [...s.text].length;
      if (length < 5 || length > 34 || !/[。？！]$/.test(s.text) || NOT_PLAIN.test(s.text)) continue;
      if (s.en.length > 110 || SENSITIVE.test(s.en)) continue;
      let score = s.score - Math.abs(length - 14) * 0.07;
      if (respelled) score -= 1.5;
      if (POLITE.test(s.text)) score += 1;
      if (ROUGH.test(s.text)) score -= 2;
      if (NAMES.test(s.text)) score -= 1;
      if (surface.includes(word.base)) score += 0.6;
      if (word.category === "noun" && followedBySuru) score -= 1;
      // 大変な仕事 shows the な-adjective, 大変便利 the adverb.
      const after = s.text.slice(s.text.indexOf(surface) + surface.length);
      if (word.category === "na") score += surface !== word.base || /^(?:な|に|で|だ|じゃ)/.test(after) ? 1 : -2;
      if (word.category === "adv" && /^(?:の|な[^い]|です|だ|で[すしは]|は|が|を|も)/.test(after)) score -= 2;
      if (word.sense.en.some((g) => appearsIn(stripNotes(g), s.en))) score += 1.2;
      score -= [...s.text].filter((c) => isKanji(c) && !word.base.includes(c) && (kanji.getKanjiInfo(c)?.grade ?? 9) >= 8).length * 0.35;
      scored.push({ text: s.text, en: s.en, tokens: s.tokens, score });
    }
    scored.sort((a, b) => b.score - a.score || a.text.length - b.text.length);
    const picked = [];
    for (const s of scored) {
      if (picked.length >= 24) break;
      if (picked.some((p) => p.en === s.en || overlap(p.text, s.text) > 0.72)) continue;
      picked.push(s);
    }
    return picked;
  }

  const overlap = (a, b) => {
    const A = new Set(a);
    const B = new Set(b);
    return [...A].filter((c) => B.has(c)).length / Math.min(A.size, B.size);
  };

  /** Sentences about the word itself: correct for any word, used as a last resort. */
  function fallbackSentences(word) {
    const w = word.text;
    const gloss = quoted(word.glosses[0]);
    const kotoba = "言葉 – ことば – Word";
    return [
      { text: `${w}という言葉を覚えました。`, en: `I learned the word ${w} (${gloss}).`, lines: [kotoba, "覚える – おぼえる – To memorize"] },
      { text: `${w}の意味を教えてください。`, en: `Please tell me the meaning of ${w} (${gloss}).`, lines: ["意味 – いみ – Meaning", "教える – おしえる – To teach"] },
      { text: `${w}という言葉を知っていますか。`, en: `Do you know the word ${w} (${gloss})?`, lines: [kotoba, "知る – しる – To know"] },
      { text: `${w}という言葉を使ってみましょう。`, en: `Let's try using the word ${w} (${gloss}).`, lines: [kotoba, "使う – つかう – To use"] },
    ];
  }

  function pickExamples(word, variant, count) {
    const own = word.category === "i" ? (WORD_EXAMPLES[word.base] ?? []) : [];
    const real = [...own, ...findSentences(word).filter((s) => !own.some((o) => o.text === s.text))];
    const start = real.length > count ? (variant * count) % real.length : 0;
    const chosen = rotate(real, start).slice(0, count).map((s) => {
      if (!s.tokens) return s;
      return { ...s, lines: sentenceVocabulary(word, s) };
    });
    const missing = count - chosen.length;
    if (missing > 0) chosen.push(...rotate(fallbackSentences(word), variant).slice(0, missing));
    return { chosen, real, found: real.length, missing: Math.max(0, missing) };
  }

  /** The words of a sentence with their readings, without the described word. */
  function sentenceVocabulary(word, s) {
    const target = (t) => t.w === word.base || t.w === word.text || (!word.isSuruNoun && word.entry.k.includes(t.w));
    const lines = distinct(s.tokens.filter((t) => !target(t)).map((t) => vocabularyLine(t, s.en)).filter(Boolean));
    return lines.length ? lines : [annotatedLine(word)];
  }

  const annotatedLine = (word) => `${word.text} – ${word.reading} – ${capital(stripNotes(word.sense.en[0]))}`;

  const examplesSection = (examples) => `📚 Examples:\n${examples.map((s, i) => [`${i + 1}) ${s.text}`, ...s.lines, s.en].join("\n")).join("\n\n")}`;

  /** Other everyday words written with `c`, as "食事（しょくじ）– meal". */
  function relatedWords(word, c, variant, count) {
    const items = kanji
      .vocabulary(c)
      .filter((v) => v.text !== word.base && !word.base.includes(v.text) && v.text.length > 1)
      .map((v) => `${v.text}（${v.reading}）– ${shortEnglish(v.text, db.getEntry(v.entryId))}`);
    return rotate(items, variant * count).slice(0, count);
  }

  /** KANJIDIC2 meanings without index labels such as "one radical (no.1)". */
  const kanjiMeanings = (info, n) => distinct((info?.meanings ?? []).filter((m) => !/radical|\bno\. ?\d/i.test(m)).map(stripNotes).filter(Boolean)).slice(0, n);

  function explanationSection(word, variant) {
    const single = word.kanji.length === 1;
    const paragraphs = word.kanji.map((c, i) => {
      const info = kanji.getKanjiInfo(c);
      if (!info) return `The kanji ${c} has no dictionary entry of its own.`;
      const meanings = list(kanjiMeanings(info, 3).map(quoted), "or");
      const opening = [
        `The kanji ${c} represents the idea of ${meanings}.`,
        `The basic meaning of the kanji ${c} is ${meanings}.`,
        `${c} is a kanji that expresses ${meanings}.`,
      ][(variant + i) % 3];
      const parts = [meanings ? opening : `The kanji ${c} is used mainly for its sound.`];
      const reading = word.segments.find((s) => s.text === c)?.reading;
      if (single) parts.push(`In ${annotated(word.text, word.reading)} it expresses ${list(word.glosses.map(quoted), "or")}.`);
      else if (reading) parts.push(`In ${word.base} it is read ${toHiragana(reading)}.`);
      const related = relatedWords(word, c, variant, single ? 3 : 2);
      if (related.length) parts.push(`It is also used in ${related.length > 1 ? "words such as" : "the word"} ${list(related)}.`);
      if (single && info.strokes) {
        const grade = info.grade >= 1 && info.grade <= 6 ? ` and is taught in grade ${info.grade} of Japanese elementary school` : "";
        parts.push(`It is written with ${info.strokes} stroke${info.strokes === 1 ? "" : "s"}${grade}.`);
      }
      return parts.join(" ");
    });
    if (!single) {
      paragraphs.push(`Together, ${list(word.kanji)} form the word ${annotated(word.text, word.reading)}, which means ${list(word.glosses.map(quoted), "or")}.`);
    }
    return `Kanji explanation:\n${paragraphs.join("\n\n")}`;
  }

  /** Name and meaning of a component; null when nothing reliable is known. */
  function describeComponent(part, parentInfo) {
    const shown = DISPLAY[part.c] ?? part.c;
    if (!isDisplayable(shown)) return null;
    const info = kanji.getKanjiInfo(part.c);
    const named = componentInfo(part.o === "曰" ? "曰" : part.c);
    let out;
    if (named) out = { shown, name: named.name, meaning: named.meaning, short: named.short };
    else if (info?.joyo && kanjiMeanings(info, 1).length) {
      const kun = info.kun?.find((r) => !/[.-]/.test(r)) ?? info.kun?.[0];
      const name = kun ? kun.replace(/[.-]/g, "") : toHiragana(info.on?.[0] ?? "");
      const glosses = kanjiMeanings(info, 2);
      out = { shown, name, meaning: capital(glosses.join(" or ")), short: glosses[0] };
    } else out = { shown, name: info?.on?.[0] ? toHiragana(info.on[0]) : "", meaning: "A component rarely used on its own in modern Japanese", short: null };
    // A sound component is only mentioned when its reading really matches.
    if (part.phon === part.c) {
      const shared = (info?.on ?? []).find((r) => (parentInfo?.on ?? []).includes(r));
      if (shared) out.sound = shared;
    }
    return out;
  }

  function structureOf(c, variant) {
    const info = kanji.getKanjiInfo(c);
    const structure = store.getStructure(c);
    const described = (structure?.parts ?? []).map((p) => ({ part: p, d: describeComponent(p, info) }));
    const seen = new Set();
    const known = described.filter(({ d }) => d && !seen.has(d.shown + d.name) && seen.add(d.shown + d.name));
    if (!known.length) {
      const own = componentInfo(c);
      const strokes = info?.strokes ? ` written with ${info.strokes} stroke${info.strokes === 1 ? "" : "s"}` : "";
      const meaning = own?.meaning ?? capital(kanjiMeanings(info, 2).join(" or "));
      return structure && !structure.parts.length
        ? `${c}${own ? `（${own.name}）` : " "}– ${sentence(meaning)}\nThe character ${c} is a basic shape${strokes}. It is usually learned as one unit rather than as a combination of parts.`
        : `${c} – ${sentence(meaning)}\nThe character ${c} is${strokes || " a single character"}; its parts have no common names of their own.`;
    }
    const rows = known.map(({ d }) => `${d.shown}${d.name ? `（${d.name}）` : " "}– ${sentence(d.meaning)}`);
    const tag = (d) => (d.short ? `${d.shown} (${d.short})` : d.shown);
    const extra = structure.rest || described.some(({ d }) => !d) ? " and additional strokes" : "";
    const [first, ...others] = known.map(({ d }) => tag(d));
    const lines = [];
    if (others.length) {
      lines.push(
        variant % 2 === 0
          ? `The character ${c} combines ${first} with ${list(others)}${extra ? `,${extra.replace(" and", " plus")}` : ""}.`
          : `${c} is built from ${list([first, ...others])}${extra ? `, plus${extra.replace(" and", "")}` : ""}.`,
      );
    } else {
      lines.push(extra ? `The character ${c} is made of ${first}${extra}.` : `The character ${c} repeats or extends ${first}.`);
    }
    const radical = known.filter(({ part }) => part.rad);
    if (radical.length === 1 && others.length) lines.push(`${radical[0].d.shown} is its radical (部首).`);
    const sound = known.find(({ d }) => d.sound);
    if (sound) lines.push(`${sound.d.shown} also gives a hint to the sound: both are read ${sound.d.sound}.`);
    return `${rows.join("\n")}\n${lines.join(" ")}`;
  }

  function structureSection(word, variant) {
    const single = word.kanji.length === 1;
    const blocks = word.kanji.map((c) => (single ? structureOf(c, variant) : `【${c}】\n${structureOf(c, variant)}`));
    return `Kanji structure:\n${blocks.join("\n\n")}`;
  }

  // -------------------------------------------------------- common usage

  function setPhrases(word) {
    if (word.category === "adv") return ADVERBS[word.base]?.usage ?? [];
    const out = [...(WORD_PHRASES[word.base] ?? [])];
    for (const [noun, nounReading, particle, verb, verbReading, english] of COLLOCATIONS) {
      if (word.category === "verb" && verb === word.base && verbReading === word.reading) {
        out.push([`${annotated(noun, nounReading)}${particle}${verb}`, english]);
      } else if (word.category === "noun" && noun === word.base && nounReading === word.reading) {
        out.push([`${noun}${particle}${annotated(verb, verbReading)}`, english]);
      }
    }
    return out;
  }

  function patternPhrases(word, sentences) {
    const e = word.english;
    const w = word.base;
    const used = (re) => sentences.some((s) => re.test(s.text));
    const out = [];
    if (word.category === "i" && e) {
      const stem = adjectiveStem(w, word.isYoi);
      out.push([`とても${w}`, `Very ${e}`], [`${stem}くない`, `Not ${e}`], [`${stem}くなる`, `To become ${e}`], [`${stem}すぎる`, `Too ${e}`]);
    } else if (word.category === "na" && e) {
      const absolute = /^(?:best|necessary|eternal|permanent|impossible|possible|unique|all right|perfect|favorite|sudden)$/.test(e);
      if (!absolute) out.push([`とても${w}だ`, `To be very ${e}`]);
      out.push([`${w}ではない`, `Not ${e}`], [`${w}になる`, `To become ${e}`]);
    } else if (word.category === "verb" && e) {
      const stem = masuStem(word.verbClass, word.text);
      const te = conjugate(word.verbClass, word.text, word.reading).find((f) => f.key === "te")?.text;
      const nai = conjugate(word.verbClass, word.text, word.reading).find((f) => f.key === "nai")?.text;
      if (SENSITIVE.test(e)) return [[`${word.text}時（とき）`, `When one ${thirdPerson(e)}`]];
      // Wishes, requests and habits do not suit every verb, so they need a
      // real sentence that uses them.
      if (used(new RegExp(`${stem}た[いくか]`))) out.push([`${stem}たい`, `To want to ${e}`]);
      if (te && !/^be /.test(e) && used(new RegExp(`${te}(?:ください|下さい)`))) out.push([`${te}ください`, `Please ${e}`]);
      if (used(new RegExp(`${word.text}(?:こと|事)が(?:でき|出来)`))) out.push([`${word.text}ことができる`, `To be able to ${e}`]);
      if (used(new RegExp(`${stem}(?:始|はじ)め`))) out.push([`${stem}始める（はじめる）`, `To start to ${e}`]);
      if (used(new RegExp(`${word.text}(?:こと|事)があ`))) out.push([`${word.text}ことがある`, `To sometimes ${e}`]);
      if (nai) out.push([nai, `To not ${e}`]);
      // "When one …" needs a verb that people do (not 混む, 降る).
      const personal = (word.sense.pos ?? []).includes("transitive verb") || used(new RegExp(`${stem}(?:た[いくか]|ましょう)`));
      if (personal) out.push([`${word.text}時（とき）`, `When one ${thirdPerson(e)}`]);
    } else if (word.category === "noun" && word.glosses[0].split(" ").length <= 2) {
      const plural = /(?:[^s]s|people|children)$/.test(word.glosses[0]);
      const noun = word.glosses[0];
      for (const [ja, one, many] of [["この", "This", "These"], ["その", "That", "Those"], ["私（わたし）の", "My", "My"], ["あなたの", "Your", "Your"]]) {
        const before = ja.replace(/（.*）/, "");
        if (used(new RegExp(`${before}${w}(?![\\p{Script=Han}])`, "u"))) out.push([`${ja}${w}`, `${plural ? many : one} ${noun}`]);
      }
    }
    return out;
  }

  function thirdPerson(e) {
    const [verb, ...rest] = e.split(" ");
    const s = verb === "be" ? "is" : verb === "have" ? "has" : /(?:s|sh|ch|x|z|o)$/.test(verb) ? `${verb}es` : /[^aeiou]y$/.test(verb) ? `${verb.slice(0, -1)}ies` : `${verb}s`;
    return [s, ...rest].join(" ");
  }

  /** Adjective + noun, only for pairs that really occur in the sentences. */
  function nounPhrases(word) {
    if (!word.english || !["i", "na"].includes(word.category)) return [];
    const link = word.category === "na" ? "な" : "";
    const text = store.sentencesForWord(word.base).map((s) => s.text).join("\n");
    const taken = new Set();
    return ADJECTIVE_NOUNS.filter(([noun, , english]) => {
      const at = text.indexOf(`${word.base}${link}${noun}`);
      // 人 must not be the start of 人生.
      const next = at < 0 ? "" : [...text.slice(at + word.base.length + link.length + noun.length)][0];
      if (at < 0 || (next && isKanji(next)) || taken.has(english)) return false;
      return taken.add(english);
    }).map(([noun, reading, english]) => [`${word.base}${link}${annotated(noun, reading)}`, capital(article(`${word.english} ${english}`))]);
  }

  /** Dictionary words and expressions that contain the word. */
  function dictionaryPhrases(word) {
    const core = word.category === "verb" && !word.isSuruNoun && word.verbClass !== "suru" ? masuStem(word.verbClass, word.base) : word.category === "i" ? word.base.slice(0, -1) : word.base;
    if ([...core].length === 1 && word.category !== "noun") return []; // 出: too unspecific
    const out = [];
    for (const entry of db.wordsForKanji(word.kanji[0], 600)) {
      if (entry.id === word.entry.id || looksProper(entry)) continue;
      const i = entry.k.findIndex((k, n) => k.includes(core) && k !== word.base && isUsableForm(entry, n));
      if (i < 0 || !(isCommonForm(entry, i) || formZipf(entry, entry.k[i]) >= 3)) continue;
      const form = entry.k[i];
      if (NOT_PLAIN.test(form) || [...form].length > 9) continue;
      const reading = readingsForForm(entry, i)[0];
      if (!reading) continue;
      // The shared part must be read the same way (人 ひと ≠ 人 じん).
      const coreReading = toHiragana(word.reading.replace(/する$/, "")).slice(0, Math.max(1, word.reading.replace(/する$/, "").length - ([...word.base].length - [...core].length)));
      if (!toHiragana(reading).includes(coreReading)) continue;
      const meaning = stripNotes(captionMeaning(entry, 2));
      if (!meaning || /"/.test(meaning) || SENSITIVE.test(meaning) || /[āīūēō]/i.test(meaning)) continue;
      out.push({ item: [annotated(form, reading), capital(meaning)], z: formZipf(entry, form) });
    }
    return out.sort((a, b) => b.z - a.z).slice(0, 12).map((x) => x.item);
  }

  /** Verb + adverb pairs that occur in real sentences. */
  function adverbPhrases(word, sentences) {
    const known = ADVERBS[word.base];
    if (word.category !== "adv" || !known || known.negative || known.pairs === false) return [];
    const out = new Map();
    for (const s of sentences) {
      const next = s.tokens[s.tokens.findIndex((t) => t.w === word.base) + 1];
      if (!next || !hasKanji(next.w) || HELPERS.has(next.w) || SENSITIVE.test(s.en)) continue;
      const entry = entryForToken(next);
      const pos = entry?.s[0].pos ?? [];
      const gloss = entry && stripNotes(entry.s[0].en[0]);
      if (!verbClass(pos) || !/^to [a-z]+$/.test(gloss ?? "") || !appearsIn(gloss, s.en)) continue;
      const seen = out.get(next.w)?.seen ?? 0;
      out.set(next.w, { seen: seen + 1, item: [`${word.base}${annotated(next.w, tokenReading(next, entry))}`, `${capital(gloss)} ${known.en}`] });
    }
    return [...out.values()].filter((x) => x.seen > 1).sort((a, b) => b.seen - a.seen).slice(0, 6).map((x) => x.item);
  }

  function usageSection(word, variant, sentences) {
    const groups = [setPhrases(word), adverbPhrases(word, sentences), nounPhrases(word), dictionaryPhrases(word), patternPhrases(word, sentences)];
    // Take turns between the kinds of phrase; each regeneration starts further on.
    const base = ([ja]) => ja.replace(/（.*?）/g, "");
    const queues = groups.map((g) => rotate(g, variant * 2));
    const picked = [];
    while (picked.length < USAGE_ITEMS && queues.some((q) => q.length)) {
      for (const q of queues) {
        const next = q.shift();
        if (next && picked.length < USAGE_ITEMS && !picked.some((p) => base(p) === base(next))) picked.push(next);
      }
    }
    if (picked.length < 3) {
      const w = word.text;
      const about = [[`${w}という言葉（ことば）`, `The word ${w}`], [`${w}の意味（いみ）`, `The meaning of ${w}`], [`${w}の読み方（よみかた）`, `How to read ${w}`]];
      picked.push(...about.slice(0, 3 - picked.length));
    }
    return ["Common usage:", ...picked.map(([ja, en]) => pair(ja, sentence(en)))].join("\n");
  }

  // ------------------------------------------------------------- grammar

  /** "a library", "water", or null when the article is not certain. */
  function nounEnglish(word) {
    const gloss = word.glosses[0];
    const pos = word.sense.pos ?? [];
    if (pos.some((p) => /^pronoun/.test(p))) return PRONOUN_ENGLISH[gloss?.toLowerCase()] ?? null;
    if (!pos.some((p) => /^noun \(common\)/.test(p)) || !word.listed || !gloss || !/^[a-z]+(?: [a-z]+)?$/i.test(gloss)) return null;
    if (UNCOUNTABLE.has(gloss.toLowerCase())) return gloss;
    if (/(?:[^su]s|people|children)$/.test(gloss)) return null;
    const { articles, plurals, total } = store.countEnglish(gloss.split(" ").at(-1));
    if (articles >= 2 || (articles && plurals > 1)) return article(gloss);
    return total >= 30 && !articles && !plurals ? gloss : null;
  }

  function nounGrammar(word, show) {
    const w = word.base;
    const en = nounEnglish(word);
    const is = (verb) => `${verb} ${en ?? quoted(word.glosses[0])}`;
    const rows = [
      `Topic (は): ${pair(show("は"), `Marks what the sentence is about: “As for…”`)}`,
      `Subject (が): ${pair(show("が"), `Marks who or what does or is something`)}`,
      `Object (を): ${pair(show("を"), `Marks what the verb acts on`)}`,
      `Linking (の): ${show("の")} + noun – Connects it to another noun: “of” or “’s”`,
      "",
      `Polite: ${pair(show("です"), is("It is"))}`,
      `Negative: ${pair(show("じゃない"), is("It is not"))}`,
      `Past: ${pair(show("でした"), is("It was"))}`,
    ];
    if (word.entry.s.some((s) => (s.pos ?? []).some((p) => POS.suru.test(p)))) {
      const e = SURU_ENGLISH[w];
      rows.push(`As a verb: ${show("する")}${e ? ` – To ${e}` : ""}`);
    }
    return `Grammar (noun):\nA noun does not change its form. A particle after it shows its role in the sentence, and です, じゃない or でした ends the sentence.\n\n${rows.join("\n")}`;
  }

  /** How the ます-form is built, shown with the word itself. */
  function verbRule(word) {
    const { verbClass: cls, text: w } = word;
    const masu = `${masuStem(cls, w)}ます`;
    if (cls === "ichidan" || cls === "kureru") return `A Group 2 verb drops the final る and adds the ending: ${w} → ${masu}.`;
    if (cls === "suru" || cls === "suru-special") return `する is irregular: it becomes し before most endings (${w} → ${masu}).`;
    if (cls === "kuru") return `来る is irregular: the reading of 来 changes between く, き and こ.`;
    if (cls === "honorific") return `A Group 1 verb changes its final kana before an ending. This one is slightly irregular: ${w} → ${masu}.`;
    return `A Group 1 verb changes its final kana before an ending: ${w} → ${masu}.`;
  }

  /** ない-form of 愛する (愛さない) and 達する (達しない), which conjugate() leaves open. */
  function suruSpecialNegative(word) {
    const stem = word.text.slice(0, -2);
    const readingStem = word.reading.slice(0, -2);
    const kana = !readingStem.endsWith("っ") && db.entriesByForm(`${stem}す`).some((e) => e.k.includes(`${stem}す`)) ? "さない" : "しない";
    return { key: "nai", text: stem + kana, reading: readingStem + kana };
  }

  function verbGrammar(word, show) {
    const forms = Object.fromEntries(conjugate(word.verbClass, word.text, word.reading).map((f) => [f.key, f]));
    if (!forms.masu) return null;
    if (!forms.nai && word.verbClass === "suru-special") forms.nai = suruSpecialNegative(word);
    // 食べます → 食べません, 食べました, 食べませんでした
    const polite = (ending) => ({ text: forms.masu.text.replace(/ます$/, ending), reading: forms.masu.reading.replace(/ます$/, ending) });
    const e = word.english;
    const be = e?.startsWith("be ") ? e.slice(3) : null;
    const english = e && {
      dictionary: `To ${e}`,
      masu: be ? `Is / will be ${be}` : `${capital(thirdPerson(e))} / will ${e}`,
      masen: be ? `Is not / will not be ${be}` : `Does not / will not ${e}`,
      mashita: capital(pastTense(e)),
      masendeshita: be ? `Was not ${be}` : `Did not ${e}`,
      te: be ? `Is ${be}, and…` : `${capital(thirdPerson(e))}, and…`,
      nai: be ? `Is not / will not be ${be}` : `Does not / will not ${e}`,
      ta: capital(pastTense(e)),
    };
    const row = (label, form, key) => form && `${label}: ${english?.[key] ? pair(show(form.text, form.reading), english[key]) : show(form.text, form.reading)}`;
    const main = [
      row("Dictionary form", forms.dictionary, "dictionary"),
      row("Polite (ます)", forms.masu, "masu"),
      row("Polite negative (ません)", polite("ません"), "masen"),
      row("Polite past (ました)", polite("ました"), "mashita"),
      row("Polite past negative (ませんでした)", polite("ませんでした"), "masendeshita"),
      row("て-form (joining)", forms.te, "te"),
      row("ない-form (plain negative)", forms.nai, "nai"),
      row("た-form (plain past)", forms.ta, "ta"),
    ];
    const more = [["potential", "Potential (可能形)"], ["volitional", "Volitional (意向形)"], ["imperative", "Imperative (命令形)"], ["conditional", "Conditional (ば形)"], ["passive", "Passive (受身形)"], ["causative", "Causative (使役形)"]]
      .map(([key, label]) => row(label, forms[key]));
    const [group, name] = VERB_GROUPS[word.verbClass];
    return `Conjugation (${group} – ${name}):\n${verbRule(word)}\n\n${main.filter(Boolean).join("\n")}\n\nOther forms:\n${more.filter(Boolean).join("\n")}`;
  }

  function adverbGrammar(word) {
    const w = word.base;
    const pos = distinct(word.entry.s.flatMap((s) => s.pos ?? []));
    const note = ADVERBS[w]?.note;
    const lines = ["An adverb describes a verb, an adjective or a whole sentence. It does not conjugate: tense and politeness go on the word at the end."];
    if (note) lines.push(note);
    else {
      const senses = word.entry.s.filter((s) => matchesCategory(s, "adv"));
      if (/^\(not\)/.test(senses[0]?.en[0] ?? "")) lines.push(`In this sense it is used with a negative ending: ${w}〜ない.`);
      if (pos.some((p) => /^adverb taking the 'to'/.test(p))) lines.push(`It can also be followed by と: ${w}と.`);
      if (word.listedAs.includes("na")) lines.push(`It is also a な-adjective: ${w}な + noun.`);
      else if (pos.some((p) => /^nouns which may take/.test(p))) lines.push(`Before a noun it takes の: ${w}の + noun.`);
    }
    return `Grammar (adverb):\n${lines.join("\n")}`;
  }

  /** Where the adverb stands, shown with real sentences when there are any. */
  function positionSection(word, variant, examples) {
    const w = word.base;
    const used = new Set(examples.chosen.map((s) => s.text));
    const pool = rotate(examples.real.filter((s) => s.tokens && !used.has(s.text)), variant * 2);
    const at = (s) => (word.listed ? s.text.indexOf(w) : -1);
    const start = pool.find((s) => at(s) === 0);
    const middle = pool.find((s) => at(s) > 0);
    const block = (label, s) => s && [label, s.text, ...sentenceVocabulary(word, s), s.en].join("\n");
    const intro = `Position in a sentence:\n${w} usually goes right before the word it describes (${w} + verb or adjective). It can also come earlier, for example at the beginning of the sentence, but not after the final verb.`;
    return [intro, block("At the beginning:", start), block("In the middle:", middle)].filter(Boolean).join("\n\n");
  }

  function grammarSection(word, variant) {
    const w = word.base;
    // Another version shows the reading of every form.
    const show = (text, reading) => (variant % 2 === 1 || word.verbClass === "kuru" ? annotated(text, reading) : text);
    const ending = (x) => show(w + x, word.reading + x);
    if (word.category === "verb") return verbGrammar(word, show);
    if (word.category === "adv") return adverbGrammar(word);
    if (word.category === "noun") return nounGrammar(word, ending);

    const e = word.english ?? PREDICATE_ENGLISH[w] ?? (word.glosses[0] && !/^to /.test(word.glosses[0]) ? quoted(word.glosses[0]) : null);
    const row = (label, text, english) => english && e ? `${label}: ${pair(text, english)}` : `${label}: ${text}`;
    if (word.category === "i") {
      const stem = adjectiveStem(w, word.isYoi);
      const readingStem = adjectiveStem(word.reading, word.isYoi);
      const form = (x) => show(stem + x, readingStem + x);
      return `Grammar (い-adjective):\nAn い-adjective goes directly before a noun (${w} + noun) or ends the sentence (${w}です). To change the tense, change the final い, not です.\n\n${[
        row("Polite", ending("です"), `Is ${e}`),
        row("Negative", form("くない"), `Is not ${e}`),
        row("Past", form("かった"), `Was ${e}`),
        row("Past negative", form("くなかった"), `Was not ${e}`),
        row("て-form (joining)", form("くて"), `Is ${e}, and…`),
        row("Before a verb", form("く")),
      ].join("\n")}`;
    }
    const same = w === "同じ";
    const intro = same
      ? "同じ is an exception: it goes directly before a noun, without な (同じ + noun). At the end of a sentence it takes だ or です (同じです)."
      : `A な-adjective needs な before a noun (${w}な + noun). At the end of a sentence it takes だ or です (${w}です), without な.`;
    return `Grammar (な-adjective):\n${intro}\n\n${[
      `Before a noun: ${same ? show(w, word.reading) : ending("な")} + noun`,
      row("Polite", ending("です"), `Is ${e}`),
      row("Negative", ending("じゃない"), `Is not ${e}`),
      row("Past", ending("でした"), `Was ${e}`),
      row("Past negative", ending("じゃなかった"), `Was not ${e}`),
      row("て-form (joining)", ending("で"), `Is ${e}, and…`),
      row("Before a verb (に-form)", ending("に")),
    ].join("\n")}\nIn writing and formal speech, じゃ becomes では: ${w}ではない.`;
  }

  // ------------------------------------------------------------ hashtags

  const TAGS = {
    i: ["#い形容詞", "#JapaneseAdjectives"],
    na: ["#な形容詞", "#JapaneseAdjectives"],
    noun: ["#名詞", "#JapaneseNouns"],
    verb: ["#動詞", "#JapaneseVerbs"],
    adv: ["#副詞", "#JapaneseAdverbs"],
  };
  const GENERAL_TAGS = [
    "#JapaneseVocabulary", "#JLPT", "#日本語", "#漢字", "#StudyJapanese", "#JapaneseLesson", "#日本語勉強", "#KanjiWriting", "#StrokeOrder", "#Nihongo",
    "#JapaneseLanguage", "#LearnKanji", "#JapaneseForBeginners", "#書き順", "#Shorts",
  ];

  function hashtagsSection(word, variant) {
    // YouTube shows the first three above the title, so those stay fixed.
    return ["#LearnJapanese", "#Kanji", `#${word.text}`, ...TAGS[word.category], ...rotate(GENERAL_TAGS, variant * 7).slice(0, 7)].join(" ");
  }

  // ------------------------------------------------------------ assembly

  /**
   * @param {object} o
   * @param {string} o.word        dictionary form, e.g. 遅い, 図書館, 勉強する
   * @param {string} [o.category]  i | na | noun | verb | adv (default: from the dictionary)
   * @param {string} [o.reading]   for words with several readings
   * @param {object} [o.variants]  { sectionId: n } — another n gives another version
   * @param {number} [o.examples]  number of example sentences (2–4)
   */
  function describe({ word: input, category, reading, variants = {}, examples: count = 2 }) {
    const word = resolve(input, category, reading);
    const v = (id) => variants[id] ?? 0;
    const examples = pickExamples(word, v("examples"), count);
    const sentences = store.sentencesForWord(word.base);
    const text = {
      header: headerSection(word),
      examples: examplesSection(examples.chosen),
      usage: usageSection(word, v("usage"), sentences),
      position: word.category === "adv" ? positionSection(word, v("position"), examples) : null,
      grammar: grammarSection(word, v("grammar")),
      explanation: explanationSection(word, v("explanation")),
      structure: structureSection(word, v("structure")),
      hashtags: hashtagsSection(word, v("hashtags")),
    };
    const notices = [];
    if (examples.missing) {
      notices.push(
        `${examples.found ? `Only ${examples.found}` : "No"} suitable example sentence${examples.found === 1 ? " was" : "s were"} found for this word, so ${examples.missing === 1 ? "one simple sentence" : `${examples.missing} simple sentences`} about the word ${examples.missing === 1 ? "was" : "were"} added. You may want to replace ${examples.missing === 1 ? "it" : "them"} with your own.`,
      );
    }
    if (!word.listed) {
      notices.push(`The dictionary lists ${word.base} as: ${word.listedAs.map((c) => CATEGORIES[c]).join(", ")}. You chose ${CATEGORIES[word.category]}, so check that the examples and grammar fit.`);
    }
    return {
      word: word.text,
      reading: word.reading,
      meaning: word.meaning,
      category: word.category,
      detected: word.detected,
      // Every type, so the choice can be shown; `available` ones can be selected.
      categories: Object.entries(CATEGORIES).map(([id, label]) => ({ id, label, available: word.categories.includes(id) })),
      readings: word.readings,
      sections: SECTION_IDS.filter((id) => text[id]).map((id) => ({
        id,
        title: id === "grammar" ? (word.category === "verb" ? "Conjugation" : "Grammar") : TITLES[id],
        text: text[id],
      })),
      notices,
    };
  }

  return { describe };
}
