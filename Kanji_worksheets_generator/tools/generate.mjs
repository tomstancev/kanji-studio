#!/usr/bin/env node
// Command-line worksheet generator (same code as the browser app).
// Usage: node tools/generate.mjs [--level e|i|a] [--out file.pdf] [--plan] [--no-furigana]
//        [--hide sentence,translation] [--checks sentence,translation] 日・月 火・水 図書館 誕生日
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { KanjiDB, parsePair } from '../js/kanji-db.js';
import { createWorksheetPdf, loadRecords, loadWords, LEVELS } from '../js/worksheet.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const PDFLib = require(path.join(ROOT, 'vendor/pdf-lib.min.js'));
const fontkit = require(path.join(ROOT, 'vendor/fontkit.umd.min.js'));

const args = process.argv.slice(2);
let level = 'e';
let out = null;
let showPlan = false;
const options = { furigana: true, checks: { sentence: false, translation: false } };
const pairTexts = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--level') level = args[++i];
  else if (args[i] === '--out') out = args[++i];
  else if (args[i] === '--plan') showPlan = true;
  else if (args[i] === '--no-furigana') options.furigana = false;
  else if (args[i] === '--hide') {
    const hide = args[++i].split(',');
    options.show = { sentence: !hide.includes('sentence'), translation: !hide.includes('translation') };
  } else if (args[i] === '--checks') {
    const want = args[++i].split(',');
    options.checks = { sentence: want.includes('sentence'), translation: want.includes('translation') };
  }
  else pairTexts.push(args[i]);
}
if (!LEVELS[level]) throw new Error(`--level must be one of ${Object.keys(LEVELS).join(', ')}`);
const texts = pairTexts.length ? pairTexts : ['日・月', '火・水', '木・金', '土・山'];
if (texts.length !== 4) throw new Error('Give exactly four pairs');

const db = new KanjiDB(async (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8')));
await db.init();
const parsed = texts.map((t) => {
  const r = parsePair(t, db);
  if (r.error) throw new Error(`${t}: ${r.error}`);
  return r;
});
const pairs = parsed.map((r) => r.chars);
const separated = parsed.map((r) => r.separated);
const records = await loadRecords(db, pairs);
const words = await loadWords(db, pairs, separated);
const fontBytes = {
  regular: fs.readFileSync(path.join(ROOT, 'fonts/NotoSansJP-Regular.ttf')),
  bold: fs.readFileSync(path.join(ROOT, 'fonts/NotoSansJP-Bold.ttf')),
};
const t0 = Date.now();
const { bytes, plan } = await createWorksheetPdf({ PDFLib, fontkit, fontBytes, pairs, separated, words, level, records, options });
const file = out || path.join(ROOT, 'samples', `worksheet-${pairs.flat().join('')}-${level}.pdf`);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, bytes);
console.log(`${file}  (${(bytes.length / 1024).toFixed(0)} KB, ${Date.now() - t0} ms)`);
for (const w of plan.warnings) console.log('warning:', w);
if (showPlan) {
  for (const c of plan.cards) {
    console.log(`card ${c.index + 1}: ${c.title.text} （${c.title.reading}） ${c.title.meaning}`);
    console.log('   ', c.info.runs.map((r) => r.text).join(''), `[${c.info.size}pt]`);
    c.examples.forEach((e, i) => console.log(`    例${i + 1} [${e.ex.level}] ${e.ex.t}  — ${e.ex.e}`));
    console.log('    columns:', c.columns.map((k) => (k.type === 'strokes' ? `${k.char}${k.frames.map((f) => (f.from === f.to ? f.to : `${f.from}-${f.to}`)).join(',')}` : k.type[0])).join(' | '));
  }
}
