// Kanji lookup: readings, meanings, practical vocabulary and example
// sentences, plus word details (reading + furigana + meaning) for videos.
import { extractKanji, hasKanji, isKanji, toHiragana } from "../shared/kana.mjs";
import {
  captionMeaning,
  formZipf,
  isCommonForm,
  isUsableForm,
  isUsuallyKana,
  looksProper,
  readingsForForm,
} from "./entries.mjs";
import { alignReading, kanjiReadingCandidates, readingVariants, segmentsFromAlignment } from "./furigana.mjs";

export const MAX_LOOKUP_KANJI = 12;
const AFFIX_POS = /^(?:suffix|prefix|counter|noun, used as a (?:suffix|prefix))$/;
const JAPANESE_WORD = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆]+$/u;
const isArchaic = (entry) => entry.s.every((s) => (s.pos ?? []).some((p) => p.includes("(archaic)")));
const VOCAB_LIMIT = 8;
const SENTENCE_LIMIT = 5;

const GRADE_LABELS = {
  1: "Grade 1", 2: "Grade 2", 3: "Grade 3", 4: "Grade 4", 5: "Grade 5", 6: "Grade 6",
  8: "Secondary school", 9: "Jinmeiyō (names)", 10: "Jinmeiyō (names)",
};

function readingsForDisplay(info) {
  const special = new Set(info.special ?? []);
  return {
    // On'yomi are stored in katakana; the app shows every reading in hiragana.
    on: (info.on ?? []).map((r) => ({ reading: toHiragana(r), special: special.has(r) })),
    kun: (info.kun ?? []).map((r) => ({ reading: r, special: special.has(r) })),
  };
}

function readingTypeOf(segmentReading, info) {
  const h = toHiragana(segmentReading);
  const on = (info.on ?? []).flatMap((r) => readingVariants(r));
  const kun = (info.kun ?? []).flatMap((r) => readingVariants(r.replace(/^-|-$/g, "").split(".")[0]));
  if (on.includes(h)) return "on";
  if (kun.includes(h)) return "kun";
  return "other";
}

/**
 * Returns a predicate telling whether a sentence uses the word `form`,
 * tolerating conjugation (明るい → 明るく) by matching on the stem.
 */
function wordMatcher(form, kanji) {
  const chars = [...form];
  if (chars.length === 1) {
    // A one-kanji word only counts when it is not part of a compound (女 ≠ 男女).
    return (text) => {
      const t = [...text];
      return t.some((ch, i) => ch === form && !isKanji(t[i - 1]) && !isKanji(t[i + 1]));
    };
  }
  let stem = form;
  if (!isKanji(chars[chars.length - 1])) {
    const candidate = chars.slice(0, -1).join("");
    if (candidate.includes(kanji)) stem = candidate;
  }
  return (text) => text.includes(stem);
}

// Strongly colloquial or slangy endings are poor teaching examples.
const SLANG = /なくね|じゃね[ぇー？]|っしょ|マジ|まじで|ヤバ|やば[いく]|やべ|すげ|っす|だぜ|めんどくさ|ウザ|うざ|キモ|ってか/;
const CASUAL = /てる[。？！]|ちゃった|じゃん|なきゃ|だろ[。？]|んだよ|かよ[。？]/;
const POLITE_END = /(です|ます|ました|ません|でした|ましょう|ください)[かね]?[。？！]$/;
// "予定ある？" style questions drop particles; fine in speech, weaker as examples.
const BARE_QUESTION = /[？?]$/;
const PROPER_QUESTION = /(か|の|ね|よ|な|でしょう|だろう|かしら)[？?]$/;

function registerBonus(text) {
  let bonus = 0;
  if (SLANG.test(text)) bonus -= 2;
  else if (CASUAL.test(text)) bonus -= 0.5;
  if (BARE_QUESTION.test(text) && !PROPER_QUESTION.test(text)) bonus -= 0.6;
  if (POLITE_END.test(text)) bonus += 0.8;
  return bonus;
}

function similarity(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  let common = 0;
  for (const ch of A) if (B.has(ch)) common++;
  return common / Math.max(1, Math.min(A.size, B.size));
}

export function createKanjiService(db) {
  const kanjiCache = new Map();
  const getKanjiInfo = (c) => {
    if (!kanjiCache.has(c)) kanjiCache.set(c, db.getKanji(c));
    return kanjiCache.get(c);
  };
  const candidatesOf = (ch) => kanjiReadingCandidates(getKanjiInfo(ch));

  function segmentsFor(text, reading) {
    const segs = db.getFurigana(text, reading);
    if (segs !== null) return { segments: segmentsFromAlignment(text, segs), verified: true };
    const aligned = alignReading(text, reading, candidatesOf);
    if (aligned) return { segments: aligned, verified: true };
    return { segments: [{ text, reading }], verified: false };
  }

  /** Practical vocabulary for a kanji, most useful first. */
  function vocabulary(c, limit = VOCAB_LIMIT) {
    const info = getKanjiInfo(c) ?? {};
    const seen = new Set();
    const candidates = [];
    for (const entry of db.wordsForKanji(c, 600)) {
      let best = null;
      // Classical forms (賜ふ) and numerals (１００億) make poor vocabulary.
      if (isArchaic(entry)) continue;
      entry.k.forEach((form, i) => {
        if (!form.includes(c) || !isUsableForm(entry, i) || !JAPANESE_WORD.test(form)) return;
        const reading = readingsForForm(entry, i)[0];
        if (!reading) return;
        const z = formZipf(entry, form);
        if (!best || z > best.z) best = { form, i, reading, z };
      });
      if (!best || seen.has(best.form)) continue;
      if (isUsuallyKana(entry, best.form, best.reading)) continue;
      // Skip words that need other rare kanji: they teach little.
      const others = [...best.form].filter((ch) => isKanji(ch) && ch !== c && ch !== "々");
      if (others.some((ch) => !getKanjiInfo(ch)?.joyo)) continue;
      seen.add(best.form);
      const common = isCommonForm(entry, best.i);
      // Written frequency (news/web) + everyday usage in example sentences,
      // so 明るい outranks news words such as 判明 for a learner.
      const usage = db.wordUsage(best.form);
      let score = best.z + (common ? 1.5 : 0) + 0.8 * Math.log10(1 + usage);
      if (looksProper(entry)) score -= 1.5;
      if ([...best.form].length > 4) score -= 0.5;
      const { segments } = segmentsFor(best.form, best.reading);
      const idx = segments.findIndex((s) => s.text.includes(c));
      const type = idx >= 0 && segments[idx].text === c ? readingTypeOf(segments[idx].reading, info) : "other";
      candidates.push({ text: best.form, reading: best.reading, entryId: entry.id, common, score, type, zipf: best.z });
    }
    candidates.sort((a, b) => b.score - a.score);

    const picked = candidates.filter((w) => w.common).slice(0, limit);
    // Keep both reading families when the kanji has them (e.g. 明: 説明 and 明るい):
    // a missing family replaces the lowest-ranked word of an over-represented one.
    const pool = candidates.filter((w) => w.common).slice(0, 40);
    for (const type of ["kun", "on"]) {
      if (picked.some((w) => w.type === type)) continue;
      const extra = pool.find((w) => w.type === type);
      if (!extra) continue;
      if (picked.length >= limit) {
        const counts = (t) => picked.filter((w) => w.type === t).length;
        for (let i = picked.length - 1; i >= 0; i--) {
          if (counts(picked[i].type) > 1) {
            picked.splice(i, 1);
            break;
          }
        }
      }
      if (picked.length < limit) picked.push(extra);
    }
    // Rare kanji may have few common words: add the most frequent other ones,
    // but never obscure entries.
    if (picked.length < 2) {
      for (const w of candidates) {
        if (picked.length >= 5) break;
        if (!picked.includes(w) && w.zipf >= 3) picked.push(w);
      }
    }
    return picked.map(({ text, reading, entryId, type }) => ({ text, reading, entryId, type }));
  }

  /** Example sentences for a kanji, preferring ones that use its vocabulary. */
  function sentences(c, vocab, limit = SENTENCE_LIMIT) {
    const matchers = vocab.map((v) => wordMatcher(v.text, c));
    // Easier sentences first: each secondary-school kanji (besides c) costs a little.
    const difficulty = (text) =>
      [...text].filter((ch) => ch !== c && isKanji(ch) && getKanjiInfo(ch)?.grade === 8).length * 0.25;
    const scored = db.sentencesForKanji(c, 400).map((s) => {
      const vocabIndex = matchers.findIndex((matches) => matches(s.text));
      let total = s.score + registerBonus(s.text) - difficulty(s.text);
      if (vocabIndex >= 0) {
        total += 2 - vocabIndex * 0.15;
        const checked = db.sentenceWords(s.id).some((w) => w.checked && w.word === vocab[vocabIndex].text);
        if (checked) total += 1;
      }
      return { id: s.id, text: s.text, total, vocabIndex };
    });
    scored.sort((a, b) => b.total - a.total || a.text.length - b.text.length);

    const out = [];
    const usedVocab = new Set();
    // First pass: one sentence per vocabulary word; second pass: fill up.
    for (const pass of [0, 1]) {
      for (const s of scored) {
        if (out.length >= limit) break;
        if (out.includes(s)) continue;
        if (pass === 0 && (s.vocabIndex < 0 || usedVocab.has(s.vocabIndex))) continue;
        if (out.some((o) => similarity(o.text, s.text) > 0.7)) continue;
        out.push(s);
        usedVocab.add(s.vocabIndex);
      }
    }
    return out.map(({ id, text }) => ({ id, text }));
  }

  function kanjiDetails(c) {
    const info = getKanjiInfo(c);
    if (!info) return { char: c, found: false };
    const vocab = vocabulary(c);
    return {
      char: c,
      found: true,
      meanings: info.meanings,
      strokes: info.strokes,
      grade: info.grade,
      gradeLabel: GRADE_LABELS[info.grade] ?? null,
      joyo: info.joyo,
      frequency: info.freq,
      readings: readingsForDisplay(info),
      hasStrokeData: db.getStrokes(c) !== null,
      vocabulary: vocab,
      sentences: sentences(c, vocab),
    };
  }

  /** Looks up every distinct kanji in `text` (max MAX_LOOKUP_KANJI). */
  function lookup(text) {
    const chars = extractKanji(text);
    return {
      kanji: chars.slice(0, MAX_LOOKUP_KANJI).map(kanjiDetails),
      truncated: chars.length > MAX_LOOKUP_KANJI,
    };
  }

  /**
   * Details needed to make a video of `text` (a kanji or a word): candidate
   * readings with furigana segments and an English caption.
   */
  function wordInfo(text) {
    const clean = (text ?? "").trim();
    let base = clean;
    let suffix = "";
    const candidates = [];
    const addFromEntries = (form, suffixText) => {
      const seen = new Set(candidates.map((c) => c.reading));
      for (const entry of db.entriesByForm(form)) {
        const i = entry.k.indexOf(form);
        if (i === -1 || !isUsableForm(entry, i)) continue;
        for (const reading of readingsForForm(entry, i)) {
          if (seen.has(reading)) continue;
          seen.add(reading);
          const { segments, verified } = segmentsFor(form, reading);
          candidates.push({
            reading: reading + suffixText,
            segments,
            meaning: captionMeaning(entry),
            common: isCommonForm(entry, i),
            verified,
            source: "dictionary",
            entryId: entry.id,
            affixOnly: isAffixOnly(entry),
            altForm: i > 0, // 本 as a variant spelling of もと (元)
            rank: entry.rank ?? 99, // 99 = no frequency data
          });
        }
      }
    };

    if (hasKanji(clean)) addFromEntries(clean, "");
    // Suru-verbs (案内する) are shown as the noun plus a small する.
    if (!candidates.length && /.+する$/.test(clean) && hasKanji(clean.slice(0, -2))) {
      base = clean.slice(0, -2);
      suffix = "する";
      addFromEntries(base, suffix);
    }
    const chars = [...base];
    // A single kanji is offered, in order: common words (雨: あめ), other
    // ranked words (串: くし "skewer"), the kanji's own readings — on'yomi
    // and whole-word kun'yomi, with the kanji's meaning (a kun stem such as
    // あ of あ.かり is not a reading of the bare kanji) — and last the
    // remaining dictionary senses ("明 (みょう): vidya, mantra").
    if (chars.length === 1 && isKanji(chars[0])) {
      const info = getKanjiInfo(chars[0]);
      const common = candidates.filter((c) => c.common).sort(byStandalone);
      const ranked = candidates
        .filter((c) => !c.common && !c.affixOnly && c.rank < 99)
        .sort((a, b) => a.rank - b.rank);
      const taken = new Set([...common, ...ranked].map((c) => c.reading));
      const own = [];
      for (const reading of [...(info?.on ?? []).map(toHiragana), ...(info?.kun ?? []).filter((r) => !/[.-]/.test(r))]) {
        if (taken.has(reading)) continue;
        taken.add(reading);
        own.push({
          reading,
          segments: [{ text: chars[0], reading }],
          meaning: (info?.meanings ?? []).slice(0, 3).join(", "),
          common: false,
          verified: true,
          source: "kanji",
        });
      }
      const rare = candidates.filter((c) => !taken.has(c.reading));
      candidates.splice(0, candidates.length, ...common, ...ranked, ...own, ...rare);
    } else {
      candidates.sort((a, b) => Number(b.common) - Number(a.common) || byStandalone(a, b));
    }
    for (const c of candidates) {
      delete c.affixOnly;
      delete c.altForm;
      delete c.rank;
    }
    if (!candidates.length && hasKanji(base)) {
      candidates.push({ ...guessWord(chars), suffix });
    }
    for (const c of candidates) {
      const reading = c.reading ?? c.segments.map((s) => s.reading || toHiragana(s.text)).join("");
      c.speech = speechText(base, suffix, suffix && c.reading ? reading.slice(0, -suffix.length) : reading);
    }
    return { text: base, suffix, candidates };
  }

  /**
   * Best-effort reading for a word missing from the dictionary (e.g. 東京駅):
   * longest dictionary words first (東京 + 駅), single-kanji readings last.
   * Always marked unverified so the user is asked to check it.
   */
  function guessWord(chars) {
    const segments = [];
    for (let i = 0; i < chars.length; ) {
      let matched = false;
      for (let j = chars.length; j > i + 1 && !matched; j--) {
        const part = chars.slice(i, j).join("");
        const entry = db.entriesByForm(part).find((e) => {
          const k = e.k.indexOf(part);
          return k !== -1 && isUsableForm(e, k) && isCommonForm(e, k);
        });
        const reading = entry && readingsForForm(entry, entry.k.indexOf(part))[0];
        if (reading) {
          segments.push(...segmentsFor(part, reading).segments);
          i = j;
          matched = true;
        }
      }
      if (matched) continue;
      const ch = chars[i];
      segments.push({ text: ch, reading: isKanji(ch) ? candidatesOf(ch)[0] ?? "" : "" });
      i++;
    }
    return { reading: null, segments, meaning: "", common: false, verified: false, source: "guess" };
  }

  /** Words used only as a suffix, prefix or counter (人 → じん in 日本人). */
  function isAffixOnly(entry) {
    return !entry.s.some((s) => (s.pos ?? []).some((p) => !AFFIX_POS.test(p)));
  }
  const byStandalone = (a, b) =>
    Number(Boolean(a.affixOnly)) - Number(Boolean(b.affixOnly)) || Number(Boolean(a.altForm)) - Number(Boolean(b.altForm));

  /**
   * Text sent to the speech synthesiser. The written word gives the most
   * natural pitch accent (雨 vs 飴, both あめ), but a synthesiser may misread
   * a word that has several readings (明日: あした / あす, 生: なま / せい).
   * So the written word is used only when the dictionary leaves no realistic
   * alternative; otherwise the kana reading is spoken, which guarantees the
   * reading. The user can always change this text before exporting.
   */
  function speechText(text, suffix, reading) {
    const target = toHiragana(reading ?? "");
    if (!target) return "";
    let known = false;
    let targetCommon = false;
    let targetRank = Infinity;
    const rivals = [];
    for (const e of db.entriesByForm(text)) {
      const i = e.k.indexOf(text);
      // Readings used only as a suffix, prefix or counter (山 → さん in 富士山)
      // are not how the word is read on its own: they neither make the
      // written form safe nor ambiguous.
      if (i === -1 || !isUsableForm(e, i) || isAffixOnly(e)) continue;
      const readings = new Set(readingsForForm(e, i).map(toHiragana));
      if (readings.has(target)) {
        known = true;
        targetCommon ||= isCommonForm(e, i);
        targetRank = Math.min(targetRank, e.rank ?? 99);
      }
      for (const r of readings) if (r !== target) rivals.push({ common: isCommonForm(e, i), rank: e.rank ?? 99 });
    }
    // A clearly dominant, common reading over rare unranked alternatives
    // (女: おんな vs archaic おみな) is still safe to leave to the synthesiser.
    const dominant = targetCommon && targetRank <= 10 && rivals.every((r) => !r.common && r.rank >= 99);
    const useWritten = known && (rivals.length === 0 || dominant);
    return (useWritten ? text : target) + (suffix ?? "");
  }

  function strokes(chars) {
    const out = {};
    for (const ch of new Set([...chars])) out[ch] = db.getStrokes(ch);
    return out;
  }

  return { lookup, kanjiDetails, vocabulary, sentences, wordInfo, speechText, strokes, getKanjiInfo };
}
