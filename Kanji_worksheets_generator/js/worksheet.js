// Kanji practice worksheet: layout + PDF generation.
// Runs unchanged in the browser and in Node: pdf-lib and fontkit are passed in.
//
// Geometry is defined in millimetres and converted to PDF points (1 mm = 72/25.4 pt).
// Every writing cell is an exact 10.000 x 10.000 mm square (its border lines are
// centred on the cell edges, so the grid pitch is exactly 10 mm) on an exact
// 210 x 297 mm A4 page. Nothing is scaled: no page transforms are applied.

export const MM = 72 / 25.4;
export const PAGE_W = 210 * MM;
export const PAGE_H = 297 * MM;
export const CELL_MM = 10;
export const CELL = CELL_MM * MM;
export const COLS = 14;
export const ROWS = 4;
export const CARDS = 4;

export const LEVELS = {
  e: { label: 'Easy', jlpt: 'N5' },
  i: { label: 'Intermediate', jlpt: 'N4–N3' },
  a: { label: 'Advanced', jlpt: 'N2–N1' },
};

// Layout, reproduced from File1.pdf / File2.pdf (offsets in pt from the card's top border line).
export const LAYOUT = {
  marginX: 6.6 * MM,        // page edge -> card border (File1: 2.1 mm, too close for most printers)
  cardGap: 4.0,             // between cards
  gridPadX: 6.0,            // card border -> first/last column line (File1: 6.0 pt)
  titleBase: 17.4,          // title baseline (File1: 17.6)
  infoBase: 30.6,           // kanji info baseline (File1: 31.1)
  boxTop: 36.6,             // example box (File1: 37.9 .. 71.6)
  boxPadTop: 2.6,
  boxPadBottom: 2.8,
  linePitch: 15.8,          // example line pitch (furigana + text, 1.8 pt clear between lines)
  rubyGap: 0.5,             // between furigana and base text
  sepGap: 4.1,              // box bottom -> separator line
  gridGap: 3.75,            // separator -> top of grid (File1: 3.75)
  cardPadBottom: 5.25,      // grid bottom -> card border (File1: 5.25)
  boxDefaultW: 150 * MM,    // example box width in File1/File2 (425.25 pt)
  boxBar: 2.25,
  labelInset: 10.82,        // box left edge -> "例1：" (File1)
  boxPadRight: 6,
  traceCols: 3,
  minBlankCols: 2,
  diagramInset: 0.04,       // KanjiVG 109x109 box inset inside a cell (fraction of the cell)
  checkSize: 6.6,           // tick box before an example sentence / translation (2.3 mm)
  checkGap: 2.6,            // tick box -> text
  enGap: 4,                 // Japanese sentence -> translation
};

/** Default worksheet options (the app's settings). */
export const DEFAULT_OPTIONS = {
  furigana: true,                                  // furigana over the example sentences
  show: { sentence: true, translation: true },     // print the example sentences / their translations
  checks: { sentence: false, translation: false }, // tick boxes before sentences / translations
  ticks: {},                                       // example id -> {s: bool, t: bool} (ticked boxes)
};

function normalizeOptions(o = {}) {
  return {
    furigana: o.furigana !== false,
    show: { sentence: !(o.show && o.show.sentence === false), translation: !(o.show && o.show.translation === false) },
    checks: { sentence: !!(o.checks && o.checks.sentence), translation: !!(o.checks && o.checks.translation) },
    ticks: o.ticks || {},
  };
}

export const FONT_SIZES = {
  title: 15, reading: 9.5, meaning: 9.5, info: 8.5, label: 9, jp: 9, ruby: 4.5, en: 8.5,
  trace: 21, strokeNo: 4.6,
};

// Colours from File1.pdf (Tailwind slate palette).
const HEX = {
  cardBorder: '#94a3b8', boxBg: '#f8fafc', boxBar: '#64748b', separator: '#e2e8f0',
  grid: '#475569', guide: '#cbd5e1', title: '#0f172a', reading: '#475569', meaning: '#334155',
  info: '#334155', label: '#1e293b', jp: '#1e293b', jpHi: '#0f172a', ruby: '#475569', en: '#475569',
  trace: '#0f172a', strokeOld: '#949ead', strokeNew: '#0f172a', arrow: '#db2626', strokeNo: '#db2626',
  checkBox: '#64748b', checkTick: '#1e293b',
};
const TRACE_OPACITY = 0.302;

const ASC = 0.88;  // Noto Sans JP typo ascender / descender (em box -0.12 .. 0.88)
const DESC = 0.12;

// ---------------------------------------------------------------------------
// Derived geometry
// ---------------------------------------------------------------------------
function cardMetrics() {
  const L = LAYOUT;
  const fs = FONT_SIZES;
  const rubyToBase = DESC * fs.ruby + L.rubyGap + ASC * fs.jp;
  const firstBase = L.boxPadTop + ASC * fs.ruby + rubyToBase;     // from box top
  const lineBases = [firstBase, firstBase + L.linePitch];
  const boxH = lineBases[1] + DESC * fs.jp + L.boxPadBottom;
  const boxBottom = L.boxTop + boxH;
  const sepY = boxBottom + L.sepGap;
  const gridTop = sepY + L.gridGap;
  const gridBottom = gridTop + ROWS * CELL;
  const cardH = gridBottom + L.cardPadBottom;
  return { rubyToBase, lineBases, boxH, boxBottom, sepY, gridTop, gridBottom, cardH };
}

export function pageGeometry() {
  const L = LAYOUT;
  const m = cardMetrics();
  const stack = CARDS * m.cardH + (CARDS - 1) * L.cardGap;
  const marginY = (PAGE_H - stack) / 2;
  const cardX = L.marginX;
  const cardW = PAGE_W - 2 * L.marginX;
  const gridLeft = cardX + L.gridPadX;
  const gridRight = cardX + cardW - L.gridPadX;
  const colPitch = (gridRight - gridLeft - CELL) / (COLS - 1);
  const cards = [];
  for (let i = 0; i < CARDS; i++) cards.push({ top: marginY + i * (m.cardH + L.cardGap) });
  const colX = [];
  for (let c = 0; c < COLS; c++) colX.push(gridLeft + c * colPitch);
  return { ...m, marginY, cardX, cardW, gridLeft, gridRight, colPitch, colX, cards };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function hexToRgb(PDFLib, hex) {
  const n = parseInt(hex.slice(1), 16);
  return PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function rgbParts(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const KANA_CHAR = /^[\u3041-\u3096\u30a1-\u30fa\u30fc]$/u;
/** Kana in a pair (好き, 食べ, 寒い) are traced and shown in the title, but have no record. */
const isKana = (c) => KANA_CHAR.test(c);
const kanjiOf = (chars) => chars.filter((c) => !isKana(c));
const shortGloss = (g) => g.split(';').map((x) => x.trim()).filter(Boolean).slice(0, 2).join(' / ');

function kataToHira(s) {
  return Array.from(s).map((c) => {
    const cp = c.codePointAt(0);
    return cp >= 0x30a1 && cp <= 0x30f6 ? String.fromCodePoint(cp - 0x60) : c;
  }).join('');
}

/** Parse example markup: "[漢|かん][字|じ]を {[書|か]く}" -> units */
export function parseMarkup(t) {
  const cps = Array.from(t);
  const units = [];
  let bold = false;
  for (let i = 0; i < cps.length; i++) {
    const c = cps[i];
    if (c === '{') { bold = true; continue; }
    if (c === '}') { bold = false; continue; }
    if (c === ' ') { units.push({ space: true }); continue; }
    if (c === '[') {
      let j = i + 1;
      while (j < cps.length && cps[j] !== ']') j++;
      const parts = cps.slice(i + 1, j).join('').split('|');
      const base = parts[0];
      const readings = parts.slice(1);
      const baseChars = Array.from(base);
      if (readings.length === baseChars.length && baseChars.length > 1) {
        baseChars.forEach((b, k) => units.push({ base: b, ruby: readings[k], bold }));
      } else {
        units.push({ base, ruby: readings.join(''), bold });
      }
      i = j;
      continue;
    }
    units.push({ base: c, ruby: null, bold });
  }
  return units;
}

export function plainText(t) {
  return parseMarkup(t).map((u) => (u.space ? ' ' : u.base)).join('');
}

/** Units -> markup (inverse of parseMarkup, with one ruby group per unit). */
export function unitsToMarkup(units) {
  let out = '';
  let bold = false;
  for (const u of units) {
    const b = !!u.bold && !u.space;
    if (b !== bold) { out += b ? '{' : '}'; bold = b; }
    if (u.space) out += ' ';
    else out += u.ruby ? `[${u.base}|${u.ruby}]` : u.base;
  }
  return bold ? `${out}}` : out;
}

/**
 * Remove phrase spaces that fall inside a word (the tokenizer splits 一生懸命 as 一生 懸命).
 */
export function joinWord(markup, form) {
  if (!form || !markup.includes(' ')) return markup;
  const units = parseMarkup(markup);
  let text = '';
  const at = []; // text offset of each unit
  for (const u of units) {
    at.push(text.length);
    if (!u.space) text += u.base;
  }
  const inside = new Set();
  for (let i = text.indexOf(form); i >= 0; i = text.indexOf(form, i + 1)) {
    units.forEach((u, k) => { if (u.space && at[k] > i && at[k] < i + form.length) inside.add(k); });
  }
  if (!inside.size) return markup;
  const kept = units.filter((_, k) => !inside.has(k));
  // a bold word split by the space becomes one bold run again
  return unitsToMarkup(kept);
}

const UNVOICE = Object.fromEntries(Array.from('がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ').map((c, i) => [c, 'かきくけこさしすせそたちつてとはひふへほはひふへほ'[i]]));
const unvoiced = (s) => (s && UNVOICE[s[0]] ? UNVOICE[s[0]] + s.slice(1) : s);

/**
 * How a sentence uses a word: 'none' (not in it), 'match' (read as `reading`), or 'mismatch'
 * (written there but read differently: 二十 as にじゅう when the card is 二十 はたち).
 * Allows okurigana the written form leaves out (金持 = 金持ち かねもち) and rendaku (大金持ち).
 */
export function wordUse(markup, form, reading) {
  if (!form) return 'none';
  const units = parseMarkup(markup).filter((u) => !u.space);
  const starts = [];
  let text = '';
  for (const u of units) { starts.push(text.length); text += u.base; }
  const at = text.indexOf(form);
  if (at < 0) return 'none';
  if (!reading) return 'match';
  let got = '';
  let k = 0;
  for (; k < units.length; k++) {
    const a = starts[k];
    const b = a + units[k].base.length;
    if (b <= at) continue;
    if (a >= at + form.length) break;
    if (a < at || b > at + form.length) return 'mismatch'; // one reading over more than the word (二十日 はつか)
    got += units[k].ruby || units[k].base;
  }
  const want = kataToHira(reading);
  got = kataToHira(got);
  for (;;) {
    if (got === want || unvoiced(got) === unvoiced(want)) return 'match';
    const u = units[k];
    if (!u || u.ruby || !isKana(u.base) || got.length >= want.length) return 'mismatch';
    got += kataToHira(u.base);
    k++;
  }
}

/**
 * Bold the target word in a sentence that has no bold markup (the user's own sentences):
 * the first of `targets` (e.g. the word 図書館, then the kanji 図) found in the sentence.
 */
export function emphasize(markup, targets) {
  if (markup.includes('{')) return markup;
  const units = parseMarkup(markup);
  const starts = [];
  let text = '';
  for (const u of units) {
    starts.push(text.length);
    text += u.space ? ' ' : u.base;
  }
  for (const target of targets) {
    if (!target) continue;
    const at = text.indexOf(target);
    if (at < 0) continue;
    const end = at + target.length;
    units.forEach((u, i) => {
      const a = starts[i];
      const b = a + (u.space ? 1 : u.base.length);
      if (!u.space && a < end && at < b) u.bold = true;
    });
    return unitsToMarkup(units);
  }
  return markup;
}

// ---------------------------------------------------------------------------
// Measuring with pdf-lib fonts
// ---------------------------------------------------------------------------
function makeMeasure(fonts) {
  const cache = new Map();
  return (text, size, bold = false) => {
    const key = `${bold ? 'B' : 'R'}|${text}`;
    let w = cache.get(key);
    if (w === undefined) {
      w = (bold ? fonts.bold : fonts.regular).widthOfTextAtSize(text, 1000);
      cache.set(key, w);
    }
    return (w * size) / 1000;
  };
}

function layoutSentence(units, measure, scale = 1) {
  const fs = FONT_SIZES;
  const jp = fs.jp * scale;
  const ruby = fs.ruby * scale;
  // Consecutive kanji with furigana form a run (a word such as 食欲 or 一晩中).
  const segs = [];
  for (const u of units) {
    const last = segs[segs.length - 1];
    if (u.space) segs.push({ type: 'space' });
    else if (u.ruby) {
      if (last && last.type === 'run') last.units.push(u);
      else segs.push({ type: 'run', units: [u] });
    } else segs.push({ type: 'plain', u });
  }
  // Furigana may overhang a neighbour without furigana (kana, punctuation, line edge)
  // by up to one furigana character, as in Japanese typesetting (JIS X 4051).
  const overhangOK = (seg) => !seg || seg.type === 'plain';
  const items = [];
  let x = 0;
  segs.forEach((seg, k) => {
    if (seg.type === 'space') {
      x += measure(' ', jp);
      return;
    }
    if (seg.type === 'plain') {
      const bw = measure(seg.u.base, jp, seg.u.bold);
      items.push({ ...seg.u, x, bw, rw: 0, bx: 0, rx: 0 });
      x += bw;
      return;
    }
    const bws = seg.units.map((u) => measure(u.base, jp, u.bold));
    const rws = seg.units.map((u) => measure(u.ruby, ruby));
    const B = bws.reduce((a, b) => a + b, 0);
    const R = rws.reduce((a, b) => a + b, 0);
    const half = Math.max(0, R - B) / 2;
    const padL = half - Math.min(half, overhangOK(segs[k - 1]) ? ruby : 0);
    const padR = half - Math.min(half, overhangOK(segs[k + 1]) ? ruby : 0);
    const perChar = seg.units.every((u, i) => rws[i] <= bws[i]);
    let bx = padL;
    let rx = padL + B / 2 - R / 2; // group ruby: one continuous reading centred on the word
    seg.units.forEach((u, i) => {
      const r = perChar ? bx + bws[i] / 2 - rws[i] / 2 : rx; // mono ruby when every reading fits its kanji
      items.push({ ...u, x, bw: bws[i], rw: rws[i], bx, rx: r });
      bx += bws[i];
      rx += rws[i];
    });
    x += padL + B + padR;
  });
  return { items, width: x };
}

// ---------------------------------------------------------------------------
// Planning (pure data; no PDF calls except measuring)
// ---------------------------------------------------------------------------

/**
 * @param {object} opts
 * @param {string[][]} opts.pairs   4 arrays of 1-2 kanji
 * @param {'e'|'i'|'a'} opts.level
 * @param {Map<string, object>} opts.records  kanji -> database record
 * @param {{regular: any, bold: any}} opts.fonts  pdf-lib PDFFont objects (for measuring)
 */
export function planWorksheet({ pairs, level, records, fonts, separated = [], words = [], custom = [], options = {} }) {
  const G = pageGeometry();
  const measure = makeMeasure(fonts);
  const warnings = [];
  const opts = normalizeOptions(options);
  const used = { ids: new Set(), grams: [] };
  // the user's own sentences are reserved first, so an automatic example never repeats one
  for (const slots of custom) for (const c of slots || []) if (c) used.ids.add(c.id);
  const cards = pairs.map((chars, idx) => planCard({
    chars, idx, level, records, measure, G, warnings, used, opts,
    separated: !!separated[idx], word: separated[idx] ? null : words[idx] || null, custom: custom[idx] || [],
  }));
  return { geometry: G, cards, level, warnings, options: opts };
}

/**
 * Split a word's reading over its characters: kana read as themselves, each run of kanji takes
 * the reading between them (食べ物 たべもの -> た・べ・もの). Returns null if it does not align.
 */
export function splitReading(chars, reading) {
  const segs = [];
  for (const c of chars) {
    const last = segs[segs.length - 1];
    if (!isKana(c) && last && !last.kana) last.text += c;
    else segs.push({ text: c, kana: isKana(c) });
  }
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${segs.map((s) => (s.kana ? `(${esc(kataToHira(s.text))})` : '(.+?)')).join('')}$`, 'u');
  const m = kataToHira(reading).match(re);
  if (!m) return null;
  return segs.map((s, i) => ({ text: s.text, kana: s.kana, reading: m[i + 1] }));
}

function headword(rec) {
  if (rec.w) return { reading: rec.w[0], meaning: rec.w[1] };
  const meaning = (rec.m || []).slice(0, 2).join(' / ');
  if (rec.kun && rec.kun.length) return { reading: rec.kun[0], meaning };
  if (rec.on && rec.on.length) return { reading: rec.on[0], meaning };
  return { reading: '', meaning };
}

function titleWidth(t, measure) {
  const fs = FONT_SIZES;
  return measure(t.text, fs.title, true) + 6
    + (t.reading ? measure(`（${t.reading}）`, fs.reading) + 6 : 0)
    + measure(t.meaning, fs.meaning, true);
}

function planTitle(chars, records, measure, maxW, separated, word) {
  const recs = chars.map((c) => records.get(c));
  let t;
  const split = word && chars.some(isKana) ? splitReading(chars, word.r) : null;
  if (word && (split || !chars.some(isKana))) {
    // a dictionary word: 仕事（しごと）, 図書館（としょかん）; with kana as in File1: 食べ物（た・べ・もの）
    const reading = split ? split.map((s) => s.reading).join('・') : word.r;
    t = { text: chars.join(''), reading, meaning: shortGloss(word.g), compound: chars.join(''), word: true };
  } else if (chars.some(isKana)) {
    // kanji + kana, as in File1: 好き（す・き）, 食べ（た・べ）, 寒い（さむ・い）
    const readings = [];
    let meaning = '';
    chars.forEach((c, i) => {
      if (isKana(c)) {
        readings.push(c);
        return;
      }
      const rec = records.get(c);
      const next = chars[i + 1];
      const word = next && isKana(next) && rec.o && rec.o[kataToHira(next)];
      if (word) {
        readings.push(word[1]);
        meaning = meaning || shortGloss(word[2]);
      } else {
        const hw = headword(rec);
        readings.push(kataToHira(hw.reading.replace(/^-+|-+$/g, '').split('-')[0]));
        meaning = meaning || hw.meaning;
      }
    });
    t = { text: chars.join(''), reading: readings.join('・'), meaning, compound: chars.join('') };
  } else if (!separated && chars.length === 2 && recs[0] && recs[0].c && recs[0].c[chars[1]]) {
    const [reading, gloss] = recs[0].c[chars[1]];
    const meaning = shortGloss(gloss);
    t = { text: chars.join(''), reading, meaning, compound: chars.join('') };
  } else {
    const hw = recs.map(headword);
    t = {
      text: chars.join('・'),
      reading: hw.map((h) => h.reading).join('・'),
      meaning: hw.map((h) => h.meaning).join('  ・  '),
      compound: null,
    };
  }
  while (titleWidth(t, measure) > maxW && t.meaning.length > 4) {
    t.meaning = `${t.meaning.slice(0, -2).trimEnd()}…`;
  }
  t.width = titleWidth(t, measure);
  return t;
}

function infoRuns(rec, nOn, nKun, nMean) {
  const on = (rec.on || []).slice(0, nOn);
  const kun = (rec.kun || []).slice(0, nKun);
  const mean = (rec.m || []).slice(0, nMean);
  const runs = [{ text: rec.char, bold: true }, { text: ` (${rec.s}画)：` }];
  const parts = [];
  if (on.length) parts.push(`音 ${on.join('・')}`);
  if (kun.length) parts.push(`訓 ${kun.join('・')}`);
  runs.push({ text: parts.join(' ／ ') || '—' });
  if (mean.length) runs.push({ text: `（${mean.join(' / ')}）` });
  return runs;
}

function planInfo(chars, records, measure, maxW) {
  // one entry per distinct kanji (日日, 人々: 々 is described after the kanji it repeats)
  const recs = [...new Set(kanjiOf(chars))].map((c) => records.get(c));
  // three or four kanji (図書館, 一生懸命) need the shorter variants and sizes
  const variants = [[3, 4, 3], [3, 3, 2], [2, 3, 2], [2, 2, 1], [1, 2, 1], [1, 1, 1], [1, 1, 0], [1, 0, 0]];
  for (const size of [FONT_SIZES.info, 8, 7.5, 7, 6.5]) {
    for (const [nOn, nKun, nMean] of variants) {
      const runs = [];
      recs.forEach((r, i) => {
        if (i > 0) runs.push({ text: '  |  ' });
        runs.push(...infoRuns(r, nOn, nKun, nMean));
      });
      const w = runs.reduce((s, r) => s + measure(r.text, size, !!r.bold), 0);
      if (w <= maxW) return { runs, size, width: w };
    }
  }
  const runs = [];
  recs.forEach((r, i) => {
    if (i > 0) runs.push({ text: '  |  ' });
    runs.push(...infoRuns(r, 1, 1, 0));
  });
  return { runs, size: 7, width: runs.reduce((s, r) => s + measure(r.text, 7, !!r.bold), 0) };
}

/** Candidate examples for one kanji, best first: chosen level, then neighbouring levels, then words. */
function candidatesFor(rec, level, compound, word) {
  const order = { e: ['e', 'i', 'a'], i: ['i', 'e', 'a'], a: ['a', 'i', 'e'] }[level];
  const seen = new Set();
  const list = [];
  for (const lv of order) {
    // sentences that use the whole word (図書館), read as in the dictionary, come first
    const fromWord = (word && word.x && word.x[lv]) || [];
    for (const ex of [...fromWord, ...((rec.x && rec.x[lv]) || [])]) {
      if (seen.has(ex.id)) continue;
      seen.add(ex.id);
      list.push({ ...ex, t: joinWord(ex.t, compound), level: lv, kind: 'sentence' });
    }
  }
  if (compound) {
    // prefer sentences that use the pair as a word (仕事), keeping level order otherwise
    const has = (ex) => plainText(ex.t).includes(compound);
    list.sort((a, b) => (a.level === b.level ? (has(b) ? 1 : 0) - (has(a) ? 1 : 0) : 0));
    const inLevel = list.filter((ex) => ex.level === level);
    const rest = list.filter((ex) => ex.level !== level);
    list.length = 0;
    list.push(...inLevel.filter(has), ...inLevel.filter((ex) => !has(ex)), ...rest);
  }
  for (const [form, reading, gloss] of rec.v || []) {
    list.push({ t: `{[${form}|${reading}]}`, e: gloss, id: `w:${form}`, level: 'w', kind: 'word' });
  }
  list.push(...entryExamples(rec));
  return list;
}

/** Last resort when the corpus has neither a sentence nor a word: the kanji's own dictionary
 *  entry, one line per reading, e.g. {[升|ます]} — measuring box / 1.8 liter. */
function entryExamples(rec) {
  const ch = rec.char;
  const meaning = (rec.m || []).slice(0, 2).join(' / ');
  if (!meaning) return [];
  const out = [];
  const add = (t, e, key) => out.push({ t, e, id: `k:${ch}:${key}`, level: 'w', kind: 'entry' });
  if (rec.w) add(`{[${ch}|${rec.w[0]}]}`, rec.w[1], rec.w[0]);
  for (const kun of rec.kun || []) {
    if (kun.startsWith('-') || kun.endsWith('-')) continue; // prefixes and suffixes
    const [stem, okuri = ''] = kun.split('-');
    if (rec.w && rec.w[0] === stem && !okuri) continue;
    add(`{[${ch}|${stem}]${okuri}}`, meaning, kun);
  }
  for (const on of rec.on || []) add(`{[${ch}|${kataToHira(on)}]}`, meaning, on);
  return out;
}

/**
 * Width and positions of one example line (offsets from the text start):
 * [tick box] Japanese sentence [gap] "— " [tick box] English
 * A part switched off in opts.show takes no room; the English alone has no dash.
 */
function exampleWidth(ex, measure, scale = 1, opts = normalizeOptions()) {
  const { show } = opts;
  const sentenceCheck = show.sentence && opts.checks.sentence;
  const translationCheck = show.translation && opts.checks.translation;
  let units = show.sentence ? parseMarkup(ex.t) : [];
  if (!opts.furigana) units = units.map((u) => (u.ruby ? { ...u, ruby: null } : u));
  const s = layoutSentence(units, measure, scale);
  const box = LAYOUT.checkSize * scale;
  const boxStep = box + LAYOUT.checkGap * scale;
  const jpX = sentenceCheck ? boxStep : 0;
  const enStart = show.sentence ? jpX + s.width + LAYOUT.enGap * scale : 0;
  // with a tick box the dash stays first, as in the line without one: "— ☐ English"
  const dash = translationCheck && show.sentence ? '— ' : null;
  const dashW = dash ? measure(dash, FONT_SIZES.en * scale) : 0;
  const enX = translationCheck ? enStart + dashW + boxStep : enStart;
  let en = '';
  if (show.translation) en = translationCheck || !show.sentence ? ex.e : `— ${ex.e}`;
  const total = show.translation ? enX + measure(en, FONT_SIZES.en * scale) : jpX + s.width;
  return {
    sentence: s, en, total, jpX, enX, box, dash, dashX: enStart,
    sentenceBox: sentenceCheck ? 0 : null,
    translationBox: translationCheck ? enStart + dashW : null,
  };
}

// Near-duplicate test for example sentences (この電車はボストン行きです / これはボストン行きの電車です)
const NOT_TEXT = /[\s、。，．・！？!?「」『』（）()…〜~,.:;：；"']/u;
function bigramSet(t) {
  const cs = Array.from(plainText(t)).filter((c) => !NOT_TEXT.test(c));
  const set = new Set();
  for (let i = 0; i + 1 < cs.length; i++) set.add(cs[i] + cs[i + 1]);
  if (!set.size) set.add(cs.join(''));
  return set;
}
function nearDuplicate(a, b) {
  let inter = 0;
  for (const g of a) if (b.has(g)) inter++;
  return inter / (a.size + b.size - inter) >= 0.5 || inter / Math.min(a.size, b.size) >= 0.8;
}

/**
 * Fit a line into `wide`: shrink it (down to minScale), then shorten the English
 * (not with keepText: the user's own sentences are used whole or not at all).
 */
function squeeze(ex0, measure, wide, opts, minScale, keepText = false) {
  const ex = { ...ex0 };
  const m0 = exampleWidth(ex, measure, 1, opts);
  const scale = Math.min(1, Math.max(minScale, wide / m0.total));
  let m = exampleWidth(ex, measure, scale, opts);
  while (!keepText && m.total > wide && ex.e.length > 8) {
    ex.e = `${ex.e.slice(0, -2).trimEnd()}…`;
    m = exampleWidth(ex, measure, scale, opts);
  }
  return { ex, m, scale, fits: m.total <= wide + 0.01 };
}

function planExamples(chars, title, level, records, measure, G, sheetWarnings, used, opts, word, custom, idx) {
  // Automatic examples are chosen as if everything were shown, so hiding the sentences or the
  // translations never swaps them for others. With both hidden there is nothing to warn about.
  const pickOpts = { ...opts, show: { sentence: true, translation: true } };
  const partHidden = !opts.show.sentence || !opts.show.translation;
  const warnings = opts.show.sentence || opts.show.translation ? sheetWarnings : [];
  const fs = FONT_SIZES;
  const boxX = G.gridLeft - 0.375;
  const boxMaxW = G.gridRight + 0.375 - boxX;
  const labelW = measure('例1：', fs.label, true);
  const textX = boxX + LAYOUT.labelInset + labelW;
  const narrow = boxX + LAYOUT.boxDefaultW - LAYOUT.boxPadRight - textX;
  const wide = boxX + boxMaxW - LAYOUT.boxPadRight - textX;
  const ks = kanjiOf(chars);
  const distinct = [...new Set(ks)];
  // one example per kanji for a pair (日・月); a single kanji gets two. For a word (図書館) or
  // 3-4 kanji, the second example is looked up from the second kanji (the word's sentences first).
  const slots = ks.length === 2 ? [ks[0], ks[1]] : [ks[0], distinct[1] || ks[0]];
  const wordForm = title.compound;
  const wordReading = title.compound && title.reading ? title.reading.replace(/・/g, '') : null;
  const picked = [];
  slots.forEach((ch, slot) => {
    const mine = custom[slot];
    if (mine) {                          // the user's own sentence for this slot
      const ex = { t: emphasize(mine.t, [wordForm, ch, ...distinct]), e: mine.e, id: mine.id, level, kind: 'custom' };
      let choice = null;
      const m = exampleWidth(ex, measure, 1, opts);
      if (m.total <= wide) choice = { ex, m, scale: 1 };
      else {
        const sq = squeeze(ex, measure, wide, opts, 0.6, true);
        if (sq.fits) choice = { ex: sq.ex, m: sq.m, scale: sq.scale };
      }
      if (choice) {
        picked.push({ char: ch, ...choice });
        return;
      }
      warnings.push(`Card ${idx + 1}, 例${slot + 1}: your sentence is too long for one line, so an automatic example is shown instead. Shorten it to use it.`);
    }
    const rec = records.get(ch);
    // On a word card (二十 はたち), never show the word with another reading (二十四時間 にじゅう).
    const use = (ex) => (ex.kind === 'sentence' ? wordUse(ex.t, wordForm, wordReading) : 'none');
    const all = candidatesFor(rec, level, wordForm, word)
      .filter((ex) => !used.ids.has(ex.id) && use(ex) !== 'mismatch');
    const fresh = all.filter((ex) => ex.kind !== 'sentence' || !used.grams.some((g) => nearDuplicate(bigramSet(ex.t), g)));
    const cands = fresh.some((ex) => ex.kind === 'sentence') || !all.some((ex) => ex.kind === 'sentence') ? fresh : all;
    let choice = null;
    let top = cands.filter((ex) => ex.kind === 'sentence' && ex.level === level);
    if (distinct.length > 2 && !wordForm) {
      // 図・書・館: prefer sentences that also show the card's kanji no other example shows yet
      const shown = new Set(picked.flatMap((p) => Array.from(plainText(p.ex.t))));
      const extra = (ex) => distinct.filter((k) => k !== ch && !shown.has(k) && plainText(ex.t).includes(k)).length;
      top = top.map((ex, i) => ({ ex, i, n: extra(ex) })).sort((a, b) => b.n - a.n || a.i - b.i).map((o) => o.ex);
    }
    const pool = top.length ? top : cands;
    // Passes, in order: 1) fits the original 150 mm box, 2) fits once the box is widened to the
    // full card, 3) any level / dictionary words. A word card first looks for sentences that use
    // the whole word: at the chosen level, then at another level, before the others.
    const passes = [[pool, narrow], [pool, wide], [cands, wide]];
    let wordFirst = [];
    if (wordForm) {
      const using = cands.filter((ex) => use(ex) === 'match');
      const atLevel = using.filter((ex) => ex.level === level);
      const elsewhere = using.filter((ex) => ex.level !== level);
      wordFirst = [...atLevel, ...elsewhere];
      passes.unshift([atLevel, narrow], [atLevel, wide], [elsewhere, narrow], [elsewhere, wide]);
    }
    for (const [list, maxW] of passes) {
      for (const ex of list) {
        const m = exampleWidth(ex, measure, 1, pickOpts);
        if (m.total <= maxW) { choice = { ex, m, scale: 1 }; break; }
      }
      if (choice) break;
    }
    const first = wordFirst[0] || cands[0];
    if (!choice && first) {             // 4) shrink the line (down to 70 %), then shorten the English
      const { ex, m, scale } = squeeze(first, measure, wide, pickOpts, 0.7);
      choice = { ex, m, scale, full: first };
    }
    if (!choice) {
      warnings.push(`No example sentence found for ${ch}.`);
      choice = { ex: { t: ch, e: '(no example available)', id: `none:${ch}`, level, kind: 'none' }, scale: 1 };
      choice.m = exampleWidth(choice.ex, measure, 1, opts);
    } else if (choice.ex.kind === 'word') {
      warnings.push(`${ch}: no example sentence in the corpus — showing a dictionary word instead.`);
    } else if (choice.ex.kind === 'entry') {
      warnings.push(`${ch}: no example sentence or word in the dictionary data — showing its reading and meaning.`);
    } else if (choice.ex.level !== level) {
      warnings.push(`${ch}: no ${LEVELS[level].label} example found — using a ${LEVELS[choice.ex.level].label} one.`);
    }
    used.ids.add(choice.ex.id);
    if (choice.ex.kind === 'sentence') used.grams.push(bigramSet(choice.ex.t));
    if (partHidden) {                   // lay the line out again with only the parts shown
      const { ex, m, scale } = squeeze(choice.full || choice.ex, measure, wide, opts, 0.7, !opts.show.translation);
      choice = { ex, m, scale };
    }
    picked.push({ char: ch, ...choice });
  });
  for (const p of picked) {
    const tk = opts.ticks[p.ex.id] || {};
    p.ticks = { s: !!tk.s, t: !!tk.t };
  }
  const need = Math.max(...picked.map((p) => p.m.total));
  const boxW = Math.min(boxMaxW, Math.max(LAYOUT.boxDefaultW, textX - boxX + need + LAYOUT.boxPadRight));
  return { boxX, boxW, labelW, textX, examples: picked };
}

/**
 * Does a sentence fit one example line of the worksheet? (Used by the app's sentence editor.)
 * @returns {{fits: boolean, scale: number, shortened: boolean}}
 */
export function fitExample(fonts, ex, options = {}) {
  const G = pageGeometry();
  const measure = makeMeasure(fonts);
  const opts = normalizeOptions(options);
  const boxX = G.gridLeft - 0.375;
  const textX = boxX + LAYOUT.labelInset + measure('例1：', FONT_SIZES.label, true);
  const wide = G.gridRight + 0.375 - LAYOUT.boxPadRight - textX;
  const m = exampleWidth(ex, measure, 1, opts);
  if (m.total <= wide) return { fits: true, scale: 1, shortened: false };
  const sq = squeeze(ex, measure, wide, opts, 0.6, true);
  return { fits: sq.fits, scale: sq.scale, shortened: false };
}

/**
 * Stroke-order frames per kanji (File1: one stroke per cell, 4 cells per column, right to left).
 * If the pair needs more columns than remain after the trace and blank columns, the trace
 * columns drop from 3 to 2; if it still does not fit, some cells show two or more new strokes.
 * Each frame is {from, to}: strokes 1..from-1 are already drawn, from..to are new.
 */
function planStrokeColumns(chars, records) {
  // a repeated kanji (日日) shows its stroke order once
  const items = [...new Set(kanjiOf(chars))].map((c) => ({ char: c, n: records.get(c).p.length }));
  const need = items.map((it) => Math.ceil(it.n / ROWS));
  const total = need.reduce((a, b) => a + b, 0);
  let traceCols = LAYOUT.traceCols;
  if (total > COLS - traceCols - LAYOUT.minBlankCols) traceCols = 2;
  const maxCols = COLS - traceCols - LAYOUT.minBlankCols;
  const cols = need.slice();
  while (cols.reduce((a, b) => a + b, 0) > maxCols) {
    const i = cols.indexOf(Math.max(...cols));
    cols[i] -= 1;
  }
  const strokes = items.map((it, i) => {
    const cells = cols[i] * ROWS;
    const ends = [];
    if (it.n <= cells) {
      for (let k = 1; k <= it.n; k++) ends.push(k);
    } else {
      for (let k = 1; k <= cells; k++) ends.push(Math.round((k * it.n) / cells));
    }
    const frames = ends.map((to, k) => ({ from: k ? ends[k - 1] + 1 : 1, to }));
    return { char: it.char, strokes: it.n, cols: cols[i], frames, compressed: it.n > cells };
  });
  return { strokes, traceCols };
}

/** Trace cells of one column, top to bottom: 日月日月, 仕事仕事, 好き好き; a 3-character word
 *  (図書館) is written once, leaving the fourth cell free. */
export function traceSequence(chars) {
  const seq = [];
  for (let r = 0; r < ROWS; r++) seq.push(ROWS % chars.length === 0 || r < chars.length ? chars[r % chars.length] : null);
  return seq;
}

function planCard({ chars, idx, level, records, measure, G, warnings, used, separated, opts, word, custom }) {
  const maxInfoW = G.gridRight - G.gridLeft;
  const title = planTitle(chars, records, measure, maxInfoW, separated, word);
  const info = planInfo(chars, records, measure, maxInfoW);
  const ex = planExamples(chars, title, level, records, measure, G, warnings, used, opts, title.word ? word : null, custom, idx);
  const { strokes, traceCols } = planStrokeColumns(chars, records);
  for (const s of strokes) {
    if (s.compressed) {
      const most = Math.max(...s.frames.map((f) => f.to - f.from + 1));
      warnings.push(`${s.char} has ${s.strokes} strokes: some stroke-order cells show ${most === 2 ? 'two' : `up to ${most}`} new strokes, to keep practice space.`);
    }
  }
  // Columns are filled right to left: stroke order (kanji 1, then kanji 2, ...), trace, blank.
  const columns = new Array(COLS).fill(null).map(() => ({ type: 'blank' }));
  let col = COLS - 1;
  for (const s of strokes) {
    for (let k = 0; k < s.cols; k++) {
      const frames = s.frames.slice(k * ROWS, (k + 1) * ROWS);
      columns[col] = { type: 'strokes', char: s.char, frames, total: s.strokes };
      col -= 1;
    }
  }
  const traceSeq = traceSequence(chars);
  for (let k = 0; k < traceCols; k++) {
    columns[col] = { type: 'trace', chars: traceSeq };
    col -= 1;
  }
  return { index: idx, chars, title, info, ...ex, columns, top: G.cards[idx].top };
}

// ---------------------------------------------------------------------------
// SVG path helpers (KanjiVG) for the direction arrows
// ---------------------------------------------------------------------------
function parsePathPoints(d) {
  const tokens = d.match(/[MmCcSsLlHhVvZz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
  const pts = [];
  let i = 0;
  let cmd = null;
  let cx = 0; let cy = 0; let sx = 0; let sy = 0;
  let lastC2 = null;
  const num = () => parseFloat(tokens[i++]);
  const bez = (x0, y0, x1, y1, x2, y2, x3, y3) => {
    for (let k = 1; k <= 16; k++) {
      const t = k / 16; const u = 1 - t;
      pts.push([
        u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
        u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
      ]);
    }
  };
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) cmd = tokens[i++];
    switch (cmd) {
      case 'M': case 'm': {
        const x = num(); const y = num();
        cx = cmd === 'm' ? cx + x : x; cy = cmd === 'm' ? cy + y : y;
        sx = cx; sy = cy; pts.push([cx, cy]); lastC2 = null;
        cmd = cmd === 'm' ? 'l' : 'L';
        break;
      }
      case 'L': case 'l': {
        const x = num(); const y = num();
        cx = cmd === 'l' ? cx + x : x; cy = cmd === 'l' ? cy + y : y;
        pts.push([cx, cy]); lastC2 = null;
        break;
      }
      case 'H': case 'h': { const x = num(); cx = cmd === 'h' ? cx + x : x; pts.push([cx, cy]); lastC2 = null; break; }
      case 'V': case 'v': { const y = num(); cy = cmd === 'v' ? cy + y : y; pts.push([cx, cy]); lastC2 = null; break; }
      case 'C': case 'c': {
        let x1 = num(); let y1 = num(); let x2 = num(); let y2 = num(); let x = num(); let y = num();
        if (cmd === 'c') { x1 += cx; y1 += cy; x2 += cx; y2 += cy; x += cx; y += cy; }
        bez(cx, cy, x1, y1, x2, y2, x, y);
        lastC2 = [x2, y2]; cx = x; cy = y;
        break;
      }
      case 'S': case 's': {
        let x2 = num(); let y2 = num(); let x = num(); let y = num();
        if (cmd === 's') { x2 += cx; y2 += cy; x += cx; y += cy; }
        const x1 = lastC2 ? 2 * cx - lastC2[0] : cx;
        const y1 = lastC2 ? 2 * cy - lastC2[1] : cy;
        bez(cx, cy, x1, y1, x2, y2, x, y);
        lastC2 = [x2, y2]; cx = x; cy = y;
        break;
      }
      case 'Z': case 'z': cx = sx; cy = sy; pts.push([cx, cy]); lastC2 = null; break;
      default: i++;
    }
  }
  return pts;
}

/** Red arrow beside the start of a stroke, pointing in the writing direction (File1 style). */
function arrowPath(d) {
  const pts = parsePathPoints(d);
  if (pts.length < 2) return null;
  const seg = [];
  let total = 0;
  for (let k = 1; k < pts.length; k++) {
    const l = Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    seg.push(l); total += l;
  }
  if (total < 1) return null;
  const want = Math.min(38, Math.max(14, total * 0.42), total);
  const part = [pts[0]];
  let acc = 0;
  for (let k = 1; k < pts.length; k++) {
    if (acc + seg[k - 1] >= want) {
      const t = (want - acc) / seg[k - 1];
      part.push([pts[k - 1][0] + t * (pts[k][0] - pts[k - 1][0]), pts[k - 1][1] + t * (pts[k][1] - pts[k - 1][1])]);
      break;
    }
    acc += seg[k - 1];
    part.push(pts[k]);
  }
  // offset to the left of the writing direction (screen coords: up for →, right for ↓)
  const OFF = 6.5;
  const off = [];
  for (let k = 0; k < part.length; k++) {
    const a = part[Math.max(0, k - 1)];
    const b = part[Math.min(part.length - 1, k + 1)];
    let dx = b[0] - a[0]; let dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    off.push([part[k][0] + dy * OFF, part[k][1] - dx * OFF]);
  }
  // shorten slightly at the start so the arrow does not touch the stroke start
  const simplified = off.filter((_, k) => k % 2 === 0 || k === off.length - 1);
  const end = simplified[simplified.length - 1];
  const prev = simplified[Math.max(0, simplified.length - 3)];
  let dx = end[0] - prev[0]; let dy = end[1] - prev[1];
  const l = Math.hypot(dx, dy) || 1;
  dx /= l; dy /= l;
  const HEAD = 6.5; const ANG = (28 * Math.PI) / 180;
  const rot = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const h1 = rot(-dx, -dy, ANG); const h2 = rot(-dx, -dy, -ANG);
  const f = (n) => n.toFixed(2);
  let p = `M${f(simplified[0][0])},${f(simplified[0][1])}`;
  for (const q of simplified.slice(1)) p += `L${f(q[0])},${f(q[1])}`;
  p += `M${f(end[0] + h1[0] * HEAD)},${f(end[1] + h1[1] * HEAD)}L${f(end[0])},${f(end[1])}L${f(end[0] + h2[0] * HEAD)},${f(end[1] + h2[1] * HEAD)}`;
  return p;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/**
 * Build the worksheet PDF.
 * @returns {Promise<{bytes: Uint8Array, plan: object}>}
 */
export async function createWorksheetPdf({
  PDFLib, fontkit, fontBytes, pairs, level, records, separated = [], words = [], custom = [], options = {}, meta = {},
}) {
  const {
    PDFDocument, PrintScaling, LineCapStyle, LineJoinStyle,
    pushGraphicsState, popGraphicsState, setLineWidth, setStrokingRgbColor, setFillingRgbColor,
    rectangle, stroke, fill, setDashPattern, moveTo, lineTo, setLineJoin, setLineCap,
  } = PDFLib;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fonts = {
    regular: await doc.embedFont(fontBytes.regular, { subset: true }),
    bold: await doc.embedFont(fontBytes.bold, { subset: true }),
  };
  const plan = planWorksheet({ pairs, level, records, fonts, separated, words, custom, options });
  const G = plan.geometry;

  const allChars = pairs.flat().join('');
  doc.setTitle(meta.title || `Kanji Writing Practice Sheet — ${allChars}`, { showInWindowTitleBar: true });
  doc.setAuthor(meta.author || 'Kanji Worksheet Generator');
  doc.setSubject(`Kanji practice (${LEVELS[level].label} ${LEVELS[level].jlpt}); A4; writing cells 10 x 10 mm; print at 100% / Actual size`);
  doc.setKeywords(['kanji', 'worksheet', 'A4', '10mm cells', ...pairs.flat()]);
  doc.setCreator('Kanji Worksheet Generator');
  doc.setProducer('Kanji Worksheet Generator (pdf-lib)');
  doc.setLanguage('ja');
  if (meta.date) { doc.setCreationDate(meta.date); doc.setModificationDate(meta.date); }
  const vp = doc.catalog.getOrCreateViewerPreferences();
  vp.setPrintScaling(PrintScaling.None);   // ask viewers to print at 100% (Actual size)
  vp.setPickTrayByPDFSize(true);

  const page = doc.addPage([PAGE_W, PAGE_H]);
  page.setMediaBox(0, 0, PAGE_W, PAGE_H);
  const Y = (y) => PAGE_H - y;            // layout uses top-down y
  const col = (name) => hexToRgb(PDFLib, HEX[name]);
  const ops = (...o) => page.pushOperators(...o.filter(Boolean));
  const text = (str, x, yBase, size, font, color, extra = {}) => {
    if (!str) return;
    page.drawText(str, { x, y: Y(yBase), size, font, color, ...extra });
  };
  const measure = makeMeasure(fonts);
  const fs = FONT_SIZES;
  /** Empty tick box (x = left edge, midY = vertical centre); a ticked one shows a check mark. */
  const drawCheckBox = (x, midY, size, ticked) => {
    ops(pushGraphicsState(), setFillingRgbColor(1, 1, 1), setStrokingRgbColor(...rgbParts(HEX.checkBox)), setLineWidth(0.6),
      rectangle(x, Y(midY + size / 2), size, size), PDFLib.fillAndStroke(), popGraphicsState());
    if (ticked) {
      ops(pushGraphicsState(), setStrokingRgbColor(...rgbParts(HEX.checkTick)), setLineWidth(size * 0.14),
        setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round),
        moveTo(x + size * 0.2, Y(midY + size * 0.02)), lineTo(x + size * 0.42, Y(midY + size * 0.24)),
        lineTo(x + size * 0.82, Y(midY - size * 0.26)), stroke(), popGraphicsState());
    }
  };

  for (const card of plan.cards) {
    const top = card.top;
    // card border (File1: 0.75 pt #94a3b8)
    ops(pushGraphicsState(), setStrokingRgbColor(...rgbParts(HEX.cardBorder)), setLineWidth(0.75),
      rectangle(G.cardX, Y(top + G.cardH), G.cardW, G.cardH), stroke(), popGraphicsState());

    // title row: word (bold 15) （reading） meaning (bold 9.5)
    let x = card.boxX;
    const tb = top + LAYOUT.titleBase;
    text(card.title.text, x, tb, fs.title, fonts.bold, col('title'));
    x += measure(card.title.text, fs.title, true) + 6;
    if (card.title.reading) {
      const r = `（${card.title.reading}）`;
      text(r, x, tb, fs.reading, fonts.regular, col('reading'));
      x += measure(r, fs.reading) + 6;
    }
    text(card.title.meaning, x, tb, fs.meaning, fonts.bold, col('meaning'));

    // kanji info row
    x = card.boxX;
    const ib = top + LAYOUT.infoBase;
    for (const run of card.info.runs) {
      text(run.text, x, ib, card.info.size, run.bold ? fonts.bold : fonts.regular, col('info'));
      x += measure(run.text, card.info.size, !!run.bold);
    }

    // example box (File1: #f8fafc with a 2.25 pt #64748b bar)
    const boxTop = top + LAYOUT.boxTop;
    const { show } = plan.options;
    const anyShown = show.sentence || show.translation;
    if (anyShown) ops(pushGraphicsState(), setFillingRgbColor(...rgbParts(HEX.boxBg)),
      rectangle(card.boxX, Y(boxTop + G.boxH), card.boxW, G.boxH), fill(),
      setFillingRgbColor(...rgbParts(HEX.boxBar)),
      rectangle(card.boxX, Y(boxTop + G.boxH), LAYOUT.boxBar, G.boxH), fill(), popGraphicsState());

    if (anyShown) card.examples.forEach((exa, i) => {
      const base = boxTop + G.lineBases[i];
      const lx = card.boxX + LAYOUT.labelInset;
      text(`例${i + 1}：`, lx, base, fs.label, fonts.bold, col('label'));
      const sc = exa.scale || 1;
      const m = exa.m;
      const s = m.sentence;
      const rubyBase = base - G.rubyToBase * sc;
      const jx = card.textX + m.jpX;
      for (const it of s.items) {
        text(it.base, jx + it.x + it.bx, base, fs.jp * sc, it.bold ? fonts.bold : fonts.regular, col(it.bold ? 'jpHi' : 'jp'));
        if (it.ruby) {
          text(it.ruby, jx + it.x + it.rx, rubyBase, fs.ruby * sc, fonts.regular, col('ruby'));
        }
      }
      if (m.dash) text(m.dash, card.textX + m.dashX, base, fs.en * sc, fonts.regular, col('en'));
      if (m.en) text(m.en, card.textX + m.enX, base, fs.en * sc, fonts.regular, col('en'));
      // tick boxes, centred on the Japanese text (CJK em box centre = 0.38 em above the baseline)
      const midY = base - 0.38 * fs.jp * sc;
      if (m.sentenceBox !== null) drawCheckBox(card.textX + m.sentenceBox, midY, m.box, exa.ticks && exa.ticks.s);
      if (m.translationBox !== null) drawCheckBox(card.textX + m.translationBox, midY, m.box, exa.ticks && exa.ticks.t);
    });

    // separator line
    const sepY = top + G.sepY;
    ops(pushGraphicsState(), setStrokingRgbColor(...rgbParts(HEX.separator)), setLineWidth(0.75),
      moveTo(card.boxX, Y(sepY)), lineTo(G.gridRight + 0.375, Y(sepY)), stroke(), popGraphicsState());

    // writing grid: dashed centre guides, then the exact 10 x 10 mm cells
    const gTop = top + G.gridTop;
    const guideOps = [];
    const cellOps = [];
    for (let c = 0; c < COLS; c++) {
      const cx = G.colX[c];
      for (let r = 0; r < ROWS; r++) {
        const cy = gTop + r * CELL;
        guideOps.push(moveTo(cx + CELL / 2, Y(cy)), lineTo(cx + CELL / 2, Y(cy + CELL)));
        guideOps.push(moveTo(cx, Y(cy + CELL / 2)), lineTo(cx + CELL, Y(cy + CELL / 2)));
        cellOps.push(rectangle(cx, Y(cy + CELL), CELL, CELL));
      }
    }
    ops(pushGraphicsState(), setStrokingRgbColor(...rgbParts(HEX.guide)), setLineWidth(0.75),
      setDashPattern([2.25, 1.5], 0), ...guideOps, stroke(), popGraphicsState());
    ops(pushGraphicsState(), setStrokingRgbColor(...rgbParts(HEX.grid)), setLineWidth(0.75),
      ...cellOps, stroke(), popGraphicsState());

    // column contents
    for (let c = 0; c < COLS; c++) {
      const column = card.columns[c];
      const cx = G.colX[c];
      if (column.type === 'trace') {
        column.chars.forEach((ch, r) => {
          if (!ch) return; // the free cell under a 3-character word
          const cy = gTop + r * CELL;
          const w = measure(ch, fs.trace);
          const baseline = cy + CELL / 2 + ((ASC - DESC) / 2) * fs.trace;
          text(ch, cx + (CELL - w) / 2, baseline, fs.trace, fonts.regular, col('trace'), { opacity: TRACE_OPACITY });
        });
      } else if (column.type === 'strokes') {
        const rec = records.get(column.char);
        column.frames.forEach((frame, r) => {
          const cy = gTop + r * CELL;
          drawStrokeFrame(page, PDFLib, rec.p, frame, cx, cy, Y, { LineCapStyle, LineJoinStyle, pushGraphicsState, popGraphicsState, setLineJoin, setLineCap });
          const label = frame.from === frame.to ? String(frame.to) : `${frame.from}-${frame.to}`;
          text(label, cx + 1.6, cy + 5.0, fs.strokeNo, fonts.regular, col('strokeNo'));
        });
      }
    }
  }

  const bytes = await doc.save({ useObjectStreams: false });
  return { bytes, plan };
}

function drawStrokeFrame(page, PDFLib, paths, frame, cx, cy, Y, o) {
  const inset = CELL * LAYOUT.diagramInset;
  const scale = (CELL - 2 * inset) / 109;
  const ox = cx + inset;
  const oy = Y(cy + inset);
  const old = hexToRgb(PDFLib, HEX.strokeOld);
  const cur = hexToRgb(PDFLib, HEX.strokeNew);
  const red = hexToRgb(PDFLib, HEX.arrow);
  page.pushOperators(o.pushGraphicsState(), o.setLineJoin(o.LineJoinStyle.Round));
  for (let k = 0; k < frame.from - 1; k++) {
    page.drawSvgPath(paths[k], { x: ox, y: oy, scale, borderColor: old, borderWidth: 1.2 / scale, borderLineCap: o.LineCapStyle.Round });
  }
  for (let k = frame.from - 1; k < frame.to; k++) {
    page.drawSvgPath(paths[k], { x: ox, y: oy, scale, borderColor: cur, borderWidth: 1.35 / scale, borderLineCap: o.LineCapStyle.Round });
  }
  for (let k = frame.from - 1; k < frame.to; k++) {
    const arrow = arrowPath(paths[k]);
    if (arrow) {
      page.drawSvgPath(arrow, { x: ox, y: oy, scale, borderColor: red, borderWidth: 0.6 / scale, borderLineCap: o.LineCapStyle.Round });
    }
  }
  page.pushOperators(o.popGraphicsState());
}

/** Load the records a worksheet needs. */
export async function loadRecords(db, pairs) {
  const records = new Map();
  for (const ch of new Set(kanjiOf(pairs.flat()))) {
    const rec = await db.get(ch);
    if (!rec) throw new Error(`No data for ${ch}`);
    records.set(ch, rec);
  }
  return records;
}

/** The dictionary word each card forms (仕事, 図書館), or null; separated pairs (日・月) form none. */
export async function loadWords(db, pairs, separated = []) {
  return Promise.all(pairs.map((chars, i) => (
    !separated[i] && chars.length >= 2 && db.getWord ? db.getWord(chars.join('')) : null)));
}

export { kataToHira, isKana };
