// Verb classes and conjugation tables. Every form is built by rule, once for
// the written word and once for its reading, so the two always agree.

const GODAN = {
  う: { a: "わ", i: "い", e: "え", o: "お", te: "って", ta: "った" },
  く: { a: "か", i: "き", e: "け", o: "こ", te: "いて", ta: "いた" },
  ぐ: { a: "が", i: "ぎ", e: "げ", o: "ご", te: "いで", ta: "いだ" },
  す: { a: "さ", i: "し", e: "せ", o: "そ", te: "して", ta: "した" },
  つ: { a: "た", i: "ち", e: "て", o: "と", te: "って", ta: "った" },
  ぬ: { a: "な", i: "に", e: "ね", o: "の", te: "んで", ta: "んだ" },
  ぶ: { a: "ば", i: "び", e: "べ", o: "ぼ", te: "んで", ta: "んだ" },
  む: { a: "ま", i: "み", e: "め", o: "も", te: "んで", ta: "んだ" },
  る: { a: "ら", i: "り", e: "れ", o: "ろ", te: "って", ta: "った" },
};

/** JMdict part-of-speech labels → conjugation class, or null if not a (modern) verb. */
export function verbClass(pos) {
  for (const p of pos ?? []) {
    if (/^Ichidan verb - kureru/.test(p)) return "kureru";
    if (/^Ichidan verb/.test(p) && !/zuru/.test(p)) return "ichidan";
    if (/^Kuru verb/.test(p)) return "kuru";
    if (/^suru verb - included/.test(p)) return "suru";
    if (/^suru verb - special class/.test(p)) return "suru-special";
    if (/^Godan verb - Iku/.test(p)) return "iku";
    if (/^Godan verb - -aru special/.test(p)) return "honorific";
    if (/^Godan verb with 'u' ending \(special/.test(p)) return "u-special";
    if (/^Godan verb with 'ru' ending \(irregular/.test(p)) return "aru";
    if (/^Godan verb with '\w+' ending$/.test(p)) return "godan";
  }
  return null;
}

export const VERB_GROUPS = {
  godan: ["Group 1", "godan verb", "五段動詞"],
  iku: ["Group 1", "godan verb, irregular て-form", "五段動詞"],
  "u-special": ["Group 1", "godan verb, irregular て-form", "五段動詞"],
  aru: ["Group 1", "godan verb, irregular negative", "五段動詞"],
  honorific: ["Group 1", "godan verb, irregular ます-form", "五段動詞"],
  ichidan: ["Group 2", "ichidan verb", "一段動詞"],
  kureru: ["Group 2", "ichidan verb, irregular imperative", "一段動詞"],
  suru: ["Group 3", "irregular する verb", "サ行変格活用"],
  "suru-special": ["Group 3", "irregular する verb", "サ行変格活用"],
  kuru: ["Group 3", "irregular verb", "カ行変格活用"],
};

const FORMS = [
  ["dictionary", "Dictionary form (辞書形)"],
  ["masu", "Polite form (ます形)"],
  ["nai", "Negative form (ない形)"],
  ["ta", "Past form (た形)"],
  ["te", "て-form (て形)"],
  ["potential", "Potential form (可能形)"],
  ["volitional", "Volitional form (意向形)"],
  ["imperative", "Imperative form (命令形)"],
  ["conditional", "Conditional form (ば形)"],
  ["passive", "Passive form (受身形)"],
  ["causative", "Causative form (使役形)"],
];

// These verbs already express ability or a state, so grammars list no
// potential, volitional, imperative, passive or causative for them.
const STATIVE = new Set(["分かる", "有る", "在る", "出来る", "要る", "見える", "聞こえる", "似合う", "足りる", "違う", "異なる"]);
const ACTIVE_ONLY = ["potential", "volitional", "imperative", "passive", "causative"];

function endings(cls, word) {
  const last = [...word].at(-1);
  const stem = word.slice(0, -1);
  if (cls === "ichidan" || cls === "kureru") {
    return {
      masu: `${stem}ます`, nai: `${stem}ない`, ta: `${stem}た`, te: `${stem}て`, potential: `${stem}られる`, volitional: `${stem}よう`,
      imperative: cls === "kureru" ? stem : `${stem}ろ`, conditional: `${stem}れば`, passive: `${stem}られる`, causative: `${stem}させる`,
    };
  }
  if (cls === "suru") {
    const s = word.slice(0, -2);
    return {
      masu: `${s}します`, nai: `${s}しない`, ta: `${s}した`, te: `${s}して`, potential: `${s}できる`, volitional: `${s}しよう`,
      imperative: `${s}しろ`, conditional: `${s}すれば`, passive: `${s}される`, causative: `${s}させる`,
    };
  }
  if (cls === "suru-special") {
    // 愛する and 達する differ outside these forms (愛さない / 達しない).
    const s = word.slice(0, -2);
    return { masu: `${s}します`, ta: `${s}した`, te: `${s}して`, conditional: `${s}すれば` };
  }
  const g = GODAN[last];
  if (!g) return null;
  const out = {
    masu: `${stem}${g.i}ます`, nai: `${stem}${g.a}ない`, ta: `${stem}${g.ta}`, te: `${stem}${g.te}`, potential: `${stem}${g.e}る`,
    volitional: `${stem}${g.o}う`, imperative: `${stem}${g.e}`, conditional: `${stem}${g.e}ば`, passive: `${stem}${g.a}れる`, causative: `${stem}${g.a}せる`,
  };
  if (cls === "iku") Object.assign(out, { ta: `${stem}った`, te: `${stem}って` });
  if (cls === "u-special") Object.assign(out, { ta: `${word}た`, te: `${word}て` });
  if (cls === "aru") out.nai = `${word.slice(0, -2)}ない`;
  if (cls === "honorific") Object.assign(out, { masu: `${stem}います`, imperative: `${stem}い` });
  return out;
}

/** くる changes its stem vowel, which only the reading shows. */
function kuruForms(word, inKana) {
  const base = word.slice(0, -2);
  const k = (kana) => (inKana ? base + kana : null);
  const w = word.slice(0, -1);
  const kanji = {
    masu: `${w}ます`, nai: `${w}ない`, ta: `${w}た`, te: `${w}て`, potential: `${w}られる`, volitional: `${w}よう`,
    imperative: `${w}い`, conditional: `${w}れば`, passive: `${w}られる`, causative: `${w}させる`,
  };
  if (!inKana) return kanji;
  return {
    masu: k("きます"), nai: k("こない"), ta: k("きた"), te: k("きて"), potential: k("こられる"), volitional: k("こよう"),
    imperative: k("こい"), conditional: k("くれば"), passive: k("こられる"), causative: k("こさせる"),
  };
}

/** [{ key, label, text, reading }] for a verb. */
export function conjugate(cls, word, reading) {
  const text = cls === "kuru" ? kuruForms(word, false) : endings(cls, word);
  const kana = cls === "kuru" ? kuruForms(reading, true) : endings(cls, reading);
  if (!text || !kana) return [];
  const skip = STATIVE.has(word) || cls === "aru" ? ACTIVE_ONLY : [];
  return FORMS.filter(([key]) => key === "dictionary" || (text[key] && !skip.includes(key))).map(([key, label]) => ({
    key,
    label,
    text: key === "dictionary" ? word : text[key],
    reading: key === "dictionary" ? reading : kana[key],
  }));
}

/** ます-stem (食べ, 飲み), used to build 〜たい, 〜始める and so on. */
export function masuStem(cls, word) {
  const forms = cls === "kuru" ? kuruForms(word, false) : endings(cls, word);
  return forms ? forms.masu.slice(0, -2) : null;
}

/** Stem of an い-adjective. いい conjugates as よい (格好いい → 格好よくない). */
export function adjectiveStem(word, isYoiClass) {
  return isYoiClass && word.endsWith("いい") ? `${word.slice(0, -2)}よ` : word.slice(0, -1);
}
