// Interpretation of dictionary entries (JMdict data as stored by Jiyomi).
//
// Entry fields: k = written forms, r = readings, s = senses ({ en, pos, uk }),
// b = common word, kp = indices of common written forms (absent = all),
// ki/ri = per-form / per-reading info tags, rr = reading restrictions
// (1 = every form, 0 = kana only, [i…] = only those forms),
// z / zf = word frequency (Zipf × 100) of the entry / of each form.

const BAD_FORM_TAGS = new Set(["sK", "rK", "oK", "iK", "io"]);
const BAD_READING_TAGS = new Set(["sk", "ok", "ik", "rk"]);

export function isUsableForm(entry, i) {
  return !BAD_FORM_TAGS.has(entry.ki?.[String(i)]);
}

export function isCommonForm(entry, i) {
  return Boolean(entry.b) && (entry.kp === undefined || entry.kp.includes(i));
}

/** Readings (in dictionary order) that may be used with written form `i`. */
export function readingsForForm(entry, i) {
  return entry.r.filter((reading, j) => {
    if (BAD_READING_TAGS.has(entry.ri?.[String(j)])) return false;
    const rule = entry.rr?.[j];
    if (rule === undefined || rule === 1) return true;
    if (rule === 0) return false;
    return Array.isArray(rule) && rule.includes(i);
  });
}

/** All readings any usable written form `text` can have, across entries. */
export function readingsOfText(entries, text) {
  const out = new Set();
  for (const e of entries) {
    const i = e.k.indexOf(text);
    if (i === -1 || !isUsableForm(e, i)) continue;
    for (const r of readingsForForm(e, i)) out.add(r);
  }
  return [...out];
}

export function formZipf(entry, form) {
  return (entry.zf?.[form] ?? entry.z ?? 0) / 100;
}

/** True when the word is normally written in kana rather than with this form. */
export function isUsuallyKana(entry, form, reading) {
  if (!entry.s[0]?.uk) return false;
  const kanjiFreq = entry.zf?.[form] ?? 0;
  const kanaFreq = entry.zf?.[reading] ?? 0;
  return kanaFreq - kanjiFreq > 60; // kana spelling ~4× more frequent
}

/** Proper nouns, eras etc. are poor vocabulary examples. */
export function looksProper(entry) {
  const first = entry.s[0]?.en?.[0] ?? "";
  return /^[A-Z]/.test(first) && !/^(I|OK|TV)\b/.test(first);
}

/**
 * A short English meaning for a video caption, in the style of the reference
 * videos ("to gather, to collect, to assemble", "woman, female, feminine
 * gender"): up to three glosses from the first senses, without qualifiers.
 */
export function captionMeaning(entry, maxGlosses = 3) {
  const out = [];
  for (const sense of entry.s.slice(0, 2)) {
    for (const raw of sense.en) {
      const gloss = cleanGloss(raw);
      if (gloss && !out.includes(gloss)) out.push(gloss);
      if (out.length >= maxGlosses) break;
    }
    // Only borrow from the second sense when the first is thin.
    if (out.length >= 2) break;
  }
  return out.join(", ");
}

export function cleanGloss(gloss) {
  let g = gloss
    .replace(/^\([^)]*\)\s+(?=\S)/, "") // "(hard) candy" → "candy"
    .replace(/\s*\((?:abbr|orig|lit)\.[^)]*\)/g, "");
  // Explanatory notes such as "(e.g. water)" are dropped unless the gloss would
  // become too vague without them ("to take (e.g. shower)" → "to take (shower)").
  const note = /\s*\((?:e\.g\.|esp\.|usu\.|i\.e\.)\s*([^)]*)\)/;
  const m = g.match(note);
  if (m) {
    const without = g.replace(note, "").trim();
    g = without.split(/\s+/).length <= 2 ? without + ` (${m[1]})` : without;
  }
  return g.replace(/\s+/g, " ").trim();
}
