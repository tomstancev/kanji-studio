// Shared by tools/test.mjs and tools/qa.mjs: builds worksheets in Node exactly as the app does,
// and checks one worksheet (the PDF re-read from its bytes, and the layout plan).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { KanjiDB, parsePair } from '../js/kanji-db.js';
import {
  createWorksheetPdf, loadRecords, loadWords, plainText, parseMarkup, isKana, traceSequence, kataToHira,
  COLS, LAYOUT, FONT_SIZES,
} from '../js/worksheet.js';
import { verifyWorksheetPdf } from '../js/pdf-verify.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
export const PDFLib = require(path.join(ROOT, 'vendor/pdf-lib.min.js'));
const fontkit = require(path.join(ROOT, 'vendor/fontkit.umd.min.js'));

export const db = new KanjiDB(async (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8')));
await db.init();
export const fontBytes = {
  regular: new Uint8Array(fs.readFileSync(path.join(ROOT, 'fonts/NotoSansJP-Regular.ttf'))),
  bold: new Uint8Array(fs.readFileSync(path.join(ROOT, 'fonts/NotoSansJP-Bold.ttf'))),
};
const fontObjects = new Map();
export const cachingFontkit = { create: (b, n) => { if (!fontObjects.has(b)) fontObjects.set(b, fontkit.create(b, n)); return fontObjects.get(b); } };

/** Every kanji record in data/ (for picking test kanji). */
export function allRecords() {
  const all = new Map();
  for (let i = 0; i < db.index.shards; i++) {
    const shard = JSON.parse(fs.readFileSync(path.join(ROOT, `data/k/${String(i).padStart(2, '0')}.json`), 'utf8'));
    for (const [k, v] of Object.entries(shard)) all.set(k, v);
  }
  return all;
}

/** Parse 4 pair texts and build the worksheet, as the app does. */
export async function makeSheet(texts, level, { options = {}, custom = [] } = {}) {
  const parsed = texts.map((t) => {
    const r = parsePair(t, db);
    if (r.error) throw new Error(`${t}: ${r.error}`);
    return r;
  });
  const pairs = parsed.map((r) => r.chars);
  const separated = parsed.map((r) => r.separated);
  const records = await loadRecords(db, pairs);
  const words = await loadWords(db, pairs, separated);
  const { bytes, plan } = await createWorksheetPdf({
    PDFLib, fontkit: cachingFontkit, fontBytes, pairs, separated, words, level, records, custom, options,
  });
  return { bytes, plan, pairs, separated, words, records };
}

/** Decode the page content stream: font sizes used for text, and small square boxes (tick boxes). */
export async function inspectContent(bytes) {
  const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = PDFLib;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = doc.getPage(0);
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i)) : [contents];
  let src = '';
  for (const s of streams) {
    const data = s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
    src += Buffer.from(data).toString('latin1');
  }
  const textSizes = [...src.matchAll(/\/\S+ ([\d.]+) Tf/g)].map((m) => parseFloat(m[1]));
  const boxes = [...src.matchAll(/([\d.-]+) ([\d.-]+) ([\d.]+) ([\d.]+) re/g)]
    .map((m) => [parseFloat(m[3]), parseFloat(m[4])])
    .filter(([w, h]) => Math.abs(w - h) < 0.01 && w < 8 && w > 3);
  return { textSizes, checkBoxes: boxes.length, src };
}

/**
 * Check one worksheet; calls fail(where, message) for each problem and counts into stats.
 * `opts` are the options the sheet was made with.
 */
export async function checkSheet(label, sheet, level, fail, stats, opts = {}) {
  const { bytes, plan, records, words, separated } = sheet;
  const report = await verifyWorksheetPdf(PDFLib, bytes);
  stats.sheets = (stats.sheets || 0) + 1;
  if (!report.ok) fail(label, `PDF check: ${report.errors.join('; ')}`);
  const G = plan.geometry;
  const maxW = G.gridRight - G.gridLeft;
  const o = plan.options;
  if ((opts.furigana === false) !== (o.furigana === false)) fail(label, 'furigana option not applied');
  const show = { sentence: opts.show?.sentence !== false, translation: opts.show?.translation !== false };
  if (show.sentence !== o.show.sentence || show.translation !== o.show.translation) fail(label, 'show options not applied');
  const box = { sentence: show.sentence && o.checks.sentence, translation: show.translation && o.checks.translation };
  const inc = (k) => { stats[k] = (stats[k] || 0) + 1; };
  plan.cards.forEach((card, ci) => {
    const where = `${label} card ${ci + 1} (${card.chars.join('')}, ${level})`;
    const word = !separated[ci] ? words[ci] : null;
    if (card.title.width > maxW + 0.01) fail(where, `title overflows (${card.title.width.toFixed(1)} > ${maxW.toFixed(1)})`);
    if (!card.title.text || !card.title.meaning) fail(where, `title is missing its text or meaning: ${JSON.stringify(card.title)}`);
    if (word && card.title.word) {
      inc('wordTitles');
      const expect = kataToHira(word.r);
      const got = kataToHira(card.title.reading.replace(/・/g, ''));
      if (got !== expect) fail(where, `title reading ${card.title.reading} != dictionary ${word.r}`);
    } else if (card.chars.some(isKana)) {
      const parts = card.title.reading.split('・');
      if (card.title.text !== card.chars.join('') || parts.length !== card.chars.length || parts.some((r) => !r)) fail(where, `kana-pair title ${card.title.text}（${card.title.reading}）`);
      card.chars.forEach((c, i) => { if (isKana(c) && parts[i] !== c) fail(where, `reading part ${parts[i]} for ${c}`); });
    }
    if (word && !card.title.word) fail(where, `dictionary word ${word.form} not used for the title`);
    if (card.info.width > maxW + 0.01) fail(where, `info row overflows (${card.info.width.toFixed(1)})`);
    const infoKanji = card.info.runs.filter((r) => r.bold).map((r) => r.text);
    const wantInfo = [...new Set(card.chars.filter((c) => !isKana(c)))];
    if (infoKanji.join('') !== wantInfo.join('')) fail(where, `info row covers ${infoKanji.join('')} not ${wantInfo.join('')}`);
    if (card.boxX + card.boxW > G.gridRight + 0.376) fail(where, 'example box wider than the card');
    if (card.boxW > 150 * 72 / 25.4 + 0.01) inc('widened');
    if (card.examples.length !== 2) fail(where, `${card.examples.length} examples`);
    const cardKanji = card.chars.filter((c) => !isKana(c));
    card.examples.forEach((e, i) => {
      inc('examples');
      const end = card.textX + e.m.total;
      if (end > card.boxX + card.boxW + 0.01) fail(where, `example ${i + 1} overflows the box by ${(end - card.boxX - card.boxW).toFixed(2)} pt`);
      const text = plainText(e.ex.t);
      if (!e.ex.e || !text.trim()) fail(where, `example ${i + 1} is empty`);
      if (e.ex.kind === 'none') { inc('none'); fail(where, `no example for ${e.char}`); }
      else if (e.ex.kind === 'custom') {
        inc('custom');
        if (!cardKanji.some((k) => text.includes(k))) fail(where, `custom example ${i + 1} has none of the card's kanji`);
      } else if (!text.includes(e.char)) fail(where, `example ${i + 1} does not contain ${e.char}`);
      if (word && card.title.word && e.ex.kind === 'sentence') {
        inc('wordCardExamples');
        if (text.includes(word.form)) inc('wordCardExamplesWithWord');
      }
      if (e.ex.kind === 'word') inc('wordFallback');
      if (e.ex.kind === 'entry') inc('entryFallback');
      else if (e.ex.kind === 'sentence' && e.ex.level !== level) inc('levelFallback');
      if ((e.scale || 1) < 1) inc('shrunk');
      if ((e.scale || 1) < (e.ex.kind === 'custom' ? 0.6 : 0.7) - 1e-9) fail(where, `example scaled to ${e.scale}`);
      // furigana: every ruby is kana; none at all when furigana are off
      const units = parseMarkup(e.ex.t);
      for (const u of units) {
        if (u.ruby && !/^[ぁ-ゖァ-ヺー]+$/u.test(u.ruby)) fail(where, `example ${i + 1}: furigana "${u.ruby}" on ${u.base} is not kana`);
      }
      const rubyItems = e.m.sentence.items.filter((it) => it.ruby);
      if (o.furigana === false && rubyItems.length) fail(where, `example ${i + 1} has furigana although they are off`);
      if (o.furigana !== false && show.sentence && e.ex.kind === 'sentence' && units.some((u) => u.ruby) && !rubyItems.length) fail(where, `example ${i + 1} lost its furigana`);
      if (show.sentence !== e.m.sentence.items.length > 0) fail(where, `example ${i + 1}: sentence ${show.sentence ? 'missing' : 'shown although it is off'}`);
      if (show.translation !== e.m.en.length > 0) fail(where, `example ${i + 1}: translation ${show.translation ? 'missing' : 'shown although it is off'}`);
      // tick boxes
      if ((e.m.sentenceBox !== null) !== box.sentence) fail(where, `example ${i + 1}: sentence tick box ${e.m.sentenceBox !== null ? 'shown' : 'missing'}`);
      if ((e.m.translationBox !== null) !== box.translation) fail(where, `example ${i + 1}: translation tick box ${e.m.translationBox !== null ? 'shown' : 'missing'}`);
      if (e.m.translationBox !== null && e.m.translationBox < e.m.jpX + e.m.sentence.width) fail(where, `example ${i + 1}: translation box overlaps the sentence`);
    });
    const types = card.columns.map((c) => c.type);
    const blank = types.filter((t) => t === 'blank').length;
    const trace = types.filter((t) => t === 'trace').length;
    if (types.length !== COLS) fail(where, `${types.length} columns`);
    if (blank < 2) fail(where, `only ${blank} blank columns`);
    if (trace < 2) fail(where, `only ${trace} trace columns`);
    if (trace === 2) inc('twoTrace');
    // File1 structure, read right to left: stroke-order columns, then trace columns, then blank columns
    const rtl = card.columns.slice().reverse();
    if (!/^(strokes,)+(trace,)+(blank,)*blank$/.test(rtl.map((c) => c.type).join(','))) fail(where, `column order ${rtl.map((c) => c.type[0]).join('')}`);
    // every kanji of the pair (first kanji first) shows strokes 1..n with none skipped or repeated
    const runs = [];
    for (const c of rtl.filter((col) => col.type === 'strokes')) {
      const last = runs[runs.length - 1];
      if (last && last.char === c.char) last.frames.push(...c.frames);
      else runs.push({ char: c.char, frames: [...c.frames] });
    }
    const uniq = [...new Set(card.chars.filter((c) => !isKana(c)))];
    if (runs.map((r) => r.char).join('') !== uniq.join('')) fail(where, `stroke-order kanji ${runs.map((r) => r.char).join('')} != ${uniq.join('')}`);
    for (const r of runs) {
      const n = records.get(r.char).p.length;
      let next = 1;
      for (const f of r.frames) {
        if (f.from !== next || f.to < f.from) fail(where, `${r.char}: frame ${f.from}-${f.to} after stroke ${next - 1}`);
        next = f.to + 1;
      }
      if (next !== n + 1) fail(where, `${r.char}: stroke order ends at ${next - 1} of ${n}`);
      if (r.frames.some((f) => f.to > f.from)) inc('compressedKanji');
    }
    // trace columns: the pair repeated top to bottom (日月日月); a 3-character word once (図書館 + free cell)
    const want = traceSequence(card.chars);
    if (card.chars.length !== 3 && want.some((c) => !c)) fail(where, 'trace column has a free cell');
    for (const c of rtl.filter((col) => col.type === 'trace')) {
      if (c.chars.map((x) => x || '_').join('') !== want.map((x) => x || '_').join('')) fail(where, `trace column ${c.chars.join('')} != ${want.join('')}`);
      const seq = c.chars.filter(Boolean).join('');
      if (!seq.startsWith(card.chars.join(''))) fail(where, `trace column does not start with ${card.chars.join('')}`);
    }
  });
  // the PDF itself: furigana text (4.5 pt) only when on, and the expected number of tick boxes
  const content = await inspectContent(bytes);
  const rubySizes = content.textSizes.filter((s) => s <= FONT_SIZES.ruby + 1e-6);
  const anyRuby = plan.cards.some((c) => c.examples.some((e) => e.m.sentence.items.some((it) => it.ruby)));
  if (o.furigana === false && rubySizes.length) fail(label, `PDF has ${rubySizes.length} furigana runs although furigana are off`);
  if (o.furigana !== false && anyRuby && !rubySizes.length) fail(label, 'PDF has no furigana text');
  const wantBoxes = plan.cards.length * 2 * ((box.sentence ? 1 : 0) + (box.translation ? 1 : 0));
  if (content.checkBoxes !== wantBoxes) fail(label, `PDF has ${content.checkBoxes} tick boxes, expected ${wantBoxes}`);
  return { report, content };
}

export { LAYOUT };
