#!/usr/bin/env node
// Engine tests: generates worksheets for fixed scenarios and random jōyō kanji pairs at all
// three levels, then checks every PDF (re-parsed from the saved bytes) and every layout plan.
// Usage: node tools/test.mjs [randomPairsPerLevel=40] [seed=1]
import { LEVELS } from '../js/worksheet.js';
import { makeSheet, checkSheet, allRecords } from './sheet-checks.mjs';

const N = Number(process.argv[2] || 40);
let seed = Number(process.argv[3] || 1);
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

const all = allRecords();
const joyo = [...all.keys()].filter((k) => all.get(k).jy);
const noSentence = [...all.keys()].find((k) => all.get(k).jy && !all.get(k).x && all.get(k).v);
const nothing = [...all.keys()].find((k) => !all.get(k).x && !all.get(k).v);

let failures = 0;
const stats = {};
const fail = (label, msg) => { failures++; console.log(`FAIL  ${label}: ${msg}`); };

async function run(label, texts, level, opts = {}) {
  const sheet = await makeSheet(texts, level, { options: opts });
  await checkSheet(label, sheet, level, fail, stats, opts);
  return sheet;
}

const t0 = Date.now();
const fixed = [
  ['default', ['日・月', '火・水', '木・金', '土・山']],
  ['File1 pairs', ['仕事', '好き', '食べ', '寒い']],
  ['kanji only', ['仕事', '好', '食', '寒']],
  ['kana first', ['お茶', 'ご飯', '日', '月']],
  ['complex', ['議・曜', '職・響', '驚・麗', '鬱・靴']],
  ['singles', ['一', '二', '三', '四']],
  ['repeat', ['日日', '月・月', '人', '口']],
  ['compounds', ['火山', '学校', '電車', '先生']],
  ['three-kanji words', ['図書館', '誕生日', '日本語', '自動車']],
  ['three kanji separated', ['図・書・館', '誕・生・日', '日・本・語', '自・動・車']],
  ['four-kanji words', ['一生懸命', '自己紹介', '高等学校', '天気予報']],
  ['words with kana', ['食べ物', '新しい', '落ち着く', 'お土産']],
  ['iteration mark', ['人々', '時々', '色々', '様々']],
  ['mixed lengths', ['日', '仕事', '図書館', '一生懸命']],
  ['complex three-kanji', ['議事録', '警察署', '鬱・麗・驚', '響・曜・職']],
];
if (noSentence) fixed.push(['no-sentence kanji', [noSentence, '日', '月', '火']]);
if (nothing) fixed.push(['no-example kanji', [nothing, '日', '月', '火']]);
const optionSets = [
  {},
  { furigana: false },
  { checks: { sentence: true, translation: true } },
  { furigana: false, checks: { sentence: true, translation: false } },
  { checks: { sentence: false, translation: true } },
  { show: { translation: false } },
  { show: { sentence: false }, checks: { sentence: true, translation: true } },
  { show: { sentence: false, translation: false }, checks: { sentence: true, translation: true } },
];
for (const [label, texts] of fixed) {
  for (const level of Object.keys(LEVELS)) {
    for (const [k, opts] of optionSets.entries()) {
      if (k && level !== 'e' && label !== 'complex three-kanji') continue; // options: Easy only, to keep the run short
      try { await run(`${label}${k ? ` opts#${k}` : ''}`, texts, level, opts); } catch (e) { fail(label, e.stack); }
    }
  }
}
for (const level of Object.keys(LEVELS)) {
  for (let i = 0; i < N; i++) {
    const texts = Array.from({ length: 4 }, () => {
      const pick = () => joyo[Math.floor(rand() * joyo.length)];
      const r = rand();
      if (r < 0.15) return pick();
      if (r < 0.25) return `${pick()}・${pick()}・${pick()}`;
      return `${pick()}・${pick()}`;
    });
    const opts = i % 3 === 1 ? { checks: { sentence: true, translation: true } } : i % 3 === 2 ? { furigana: false } : {};
    try { await run(`random#${i}`, texts, level, opts); } catch (e) { fail(`random#${i} ${texts.join(' ')}`, e.stack); }
  }
}
const s = (k) => stats[k] || 0;
console.log(`\n${s('sheets')} worksheets, ${s('examples')} examples in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(`examples taken from another level's list: ${s('levelFallback')}; dictionary-word fallbacks (no sentence available): ${s('wordFallback')}; reading+meaning fallbacks: ${s('entryFallback')}; no example at all: ${s('none')}`);
console.log(`lines shrunk to fit: ${s('shrunk')}; example boxes widened beyond 150 mm: ${s('widened')}; cards with 2 trace columns: ${s('twoTrace')}; kanji with condensed stroke order: ${s('compressedKanji')}`);
console.log(`word cards: ${s('wordTitles')}; their sentence examples containing the whole word: ${s('wordCardExamplesWithWord')}/${s('wordCardExamples')}`);
console.log(`edge-case kanji used: no sentences → ${noSentence || '-'}, no examples at all → ${nothing || '-'}`);
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL CHECKS PASSED');
process.exit(failures ? 1 : 0);
