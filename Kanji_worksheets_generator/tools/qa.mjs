#!/usr/bin/env node
// QA run: the 1,000 most frequent kanji and common 1-, 2-, 3- and 4-kanji words (tools/qa/lists.json,
// made by tools/build_data.py) at all three levels, plus the custom-sentence, furigana and
// checkmark features. Every worksheet goes through the same checks as tools/test.mjs.
// Usage: node tools/qa.mjs [--quick] [--jobs N]
// --jobs N shares the worksheets between N processes (same checks, same totals).
// A full run writes tools/qa/engine-report.json; --quick leaves it alone.
import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { LEVELS, plainText, parseMarkup, kataToHira, fitExample } from '../js/worksheet.js';
import { parsePair } from '../js/kanji-db.js';
import { parseUserSentence, toUserSyntax, suggestFurigana, markupToHtml, sentenceMatchesCard } from '../js/custom-sentences.js';
import { ROOT, db, makeSheet, checkSheet, inspectContent, PDFLib, cachingFontkit, fontBytes } from './sheet-checks.mjs';

// fonts for measuring lines (fitExample), as the app's editor does
const measureDoc = await PDFLib.PDFDocument.create();
measureDoc.registerFontkit(cachingFontkit);
const measureFonts = {
  regular: await measureDoc.embedFont(fontBytes.regular, { subset: true }),
  bold: await measureDoc.embedFont(fontBytes.bold, { subset: true }),
};

// The worksheet never shows two near-identical sentences (この電車はボストン行きです / これはボストン行きの
//電車です): same rule as the engine, written out here as the specification.
const NOT_TEXT = /[\s、。，．・！？!?「」『』（）()…〜~,.:;：；"']/u;
function bigrams(t) {
  const cs = Array.from(plainText(t)).filter((c) => !NOT_TEXT.test(c));
  const set = new Set();
  for (let i = 0; i + 1 < cs.length; i++) set.add(cs[i] + cs[i + 1]);
  if (!set.size) set.add(cs.join(''));
  return set;
}
function similar(a, b) {
  let inter = 0;
  for (const g of a) if (b.has(g)) inter++;
  return inter / (a.size + b.size - inter) >= 0.5 || inter / Math.min(a.size, b.size) >= 0.8;
}
const VOICED = 'がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ';
const PLAIN = 'かきくけこさしすせそたちつてとはひふへほはひふへほ';
const unvoice = (r) => (VOICED.includes(r[0]) ? PLAIN[VOICED.indexOf(r[0])] + r.slice(1) : r);

const quick = process.argv.includes('--quick');
const argOf = (name) => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const jobs = Number(argOf('--jobs') || 1);
if (!Number.isInteger(jobs) || jobs < 1) throw new Error('--jobs must be a whole number of at least 1');
const shard = argOf('--shard') ? argOf('--shard').split('/').map(Number) : null; // [k, n], set by --jobs
const lists = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/qa/lists.json'), 'utf8'));
const results = [];          // {group, name, passed, failed, details[]}
let current = null;
const stats = {};
const failures = [];
/** A group whose worksheets are shared between the --jobs processes (see sheets()). */
const splitGroup = (name, fn) => group(name, fn, true);
function group(name, fn, split = false) {
  return async (index) => {
    if (shard && !split && index % shard[1] !== shard[0]) return; // another process runs this group
    current = { group: name, checks: 0, failed: 0, details: [] };
    const t0 = Date.now();
    try { await fn(); } catch (e) { fail(name, e.stack); }
    current.seconds = (Date.now() - t0) / 1000;
    current.index = index;
    results.push(current);
    if (!shard) console.log(`${current.failed ? 'FAIL' : 'PASS'}  ${name}: ${current.checks - current.failed}/${current.checks} checks passed (${current.seconds.toFixed(1)} s)`);
  };
}
function fail(where, msg) {
  current.failed++;
  current.checks++;
  failures.push(`${current.group} | ${where}: ${msg}`);
  if (current.details.length < 60) current.details.push(`${where}: ${msg}`);
}
const pass = () => { current.checks++; };
function expect(cond, where, msg) { if (cond) pass(); else fail(where, msg); }

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
const OPTION_CYCLE = [{}, { checks: { sentence: true, translation: true } }, { furigana: false }, { furigana: false, checks: { sentence: true, translation: false } }];

/** Generate sheets of 4 texts at every level; each sheet runs checkSheet (counted as one check). */
async function sheets(label, texts, extra = () => {}) {
  const sets = chunk(texts, 4).map((s) => (s.length === 4 ? s : [...s, ...texts.slice(0, 4 - s.length)]));
  let n = 0;
  for (const level of Object.keys(LEVELS)) {
    for (const [i, set] of sets.entries()) {
      if (shard && i % shard[1] !== shard[0]) continue;
      const opts = OPTION_CYCLE[(i + n) % OPTION_CYCLE.length];
      const where = `${label} ${set.join(' ')} [${level}]`;
      let sheet;
      try { sheet = await makeSheet(set, level, { options: opts }); } catch (e) { fail(where, e.message); continue; }
      const before = current.failed;
      await checkSheet(where, sheet, level, (w, m) => fail(w, m), stats, opts);
      if (current.failed === before) pass();
      extra(sheet, set, level, where);
    }
    n++;
  }
}

// ---------------------------------------------------------------------------
const kanji = Array.from(lists.kanji_by_frequency);
const limit = (a, n) => (quick ? a.slice(0, n) : a);

const groups = [
  splitGroup('1,000 most frequent kanji, one per card (readings, examples, furigana, layout)', async () => {
    await sheets('kanji', limit(kanji, 40), (sheet, set, level, where) => {
      sheet.plan.cards.forEach((card, i) => {
        const rec = sheet.records.get(set[i]);
        // title: the kanji's reading and meaning
        expect(card.title.reading && card.title.meaning, `${where} ${set[i]}`, 'title without reading or meaning');
        const hw = rec.w ? rec.w[0] : null;
        if (hw) expect(card.title.reading === hw, `${where} ${set[i]}`, `title reading ${card.title.reading} != headword ${hw}`);
        // info row lists the kanji's readings and stroke count
        const info = card.info.runs.map((r) => r.text).join('');
        expect(info.includes(`(${rec.s}画)`), `${where} ${set[i]}`, `info row lacks the stroke count ${rec.s}`);
        if (rec.on && rec.on.length) expect(info.includes(rec.on[0]), `${where} ${set[i]}`, `info row lacks on reading ${rec.on[0]}`);
        // examples come from the kanji's own lists or dictionary words, at the chosen level when available
        for (const e of card.examples) {
          if (e.ex.kind === 'sentence' && rec.x && rec.x[level].length) {
            stats.kanjiLevelHits = (stats.kanjiLevelHits || 0) + (e.ex.level === level ? 1 : 0);
            stats.kanjiLevelTotal = (stats.kanjiLevelTotal || 0) + 1;
          }
        }
      });
    });
  }),
  splitGroup('1,000 most frequent kanji as separated pairs (日・月)', async () => {
    const pairs = chunk(limit(kanji, 40), 2).map(([a, b]) => `${a}・${b || a}`);
    await sheets('pair', pairs);
  }),
  splitGroup('three kanji typed separately (図・書・館)', async () => {
    const triples = chunk(limit(kanji, 24).slice(0, quick ? 24 : 300), 3).map((t) => t.join('・'));
    await sheets('triple', triples, (sheet, set, level, where) => {
      sheet.plan.cards.forEach((card) => {
        const shown = new Set(card.examples.flatMap((e) => Array.from(plainText(e.ex.t))));
        const k = card.chars.filter((c) => shown.has(c)).length;
        stats.tripleCovered = (stats.tripleCovered || 0) + k;
        stats.tripleTotal = (stats.tripleTotal || 0) + card.chars.length;
      });
    });
  }),
  splitGroup('one-kanji words (日 ひ, 山 やま)', async () => {
    await sheets('word1', limit(lists.words1, 20));
  }),
  ...[['words2', 'two-kanji words (仕事, 学校)'], ['words3', 'three-kanji words (図書館, 誕生日)'],
    ['words4', 'four-kanji words (一生懸命)'], ['words_kana', 'words with kana (食べ物, 新しい, お茶)'],
    ['words_odoriji', 'words with 々 (人々, 時々)']].map(([key, name]) => splitGroup(name, async () => {
    await sheets(key, limit(lists[key], 20), (sheet, set, level, where) => {
      sheet.plan.cards.forEach((card, i) => {
        const w = sheet.words[i];
        expect(!!w, `${where} ${set[i]}`, 'word not found in the dictionary data');
        if (!w) return;
        expect(card.title.text === set[i], `${where} ${set[i]}`, `title ${card.title.text}`);
        expect(kataToHira(card.title.reading.replace(/・/g, '')) === kataToHira(w.r), `${where} ${set[i]}`, `title reading ${card.title.reading} != ${w.r}`);
        const withWord = card.examples.filter((e) => plainText(e.ex.t).includes(set[i])).length;
        // sentences the card could show: distinct (not near-copies of each other or of a sentence
        // on another card), fitting the line at full size, and not used by another card
        const others = sheet.plan.cards.filter((_, j) => j !== i).flatMap((c) => c.examples.map((e) => e.ex));
        const otherIds = new Set(others.map((x) => x.id));
        const otherGrams = others.filter((x) => x.kind === 'sentence').map((x) => bigrams(x.t));
        const opts = sheet.plan.options;
        const distinct = [];
        for (const x of new Map(Object.values(w.x || {}).flat().map((x) => [x.id, x])).values()) {
          if (otherIds.has(x.id)) continue;
          const g = bigrams(x.t);
          if (otherGrams.some((o) => similar(g, o)) || distinct.some((d) => similar(g, d.g))) continue;
          if (fitExample(measureFonts, x, opts).scale !== 1) continue;
          distinct.push({ x, g });
        }
        const available = distinct.length;
        stats[`${key}Examples`] = (stats[`${key}Examples`] || 0) + 2;
        stats[`${key}WithWord`] = (stats[`${key}WithWord`] || 0) + withWord;
        // when the data has 2+ sentences for the word, both examples must use the word
        if (available >= 2) expect(withWord === 2, `${where} ${set[i]}`, `${withWord}/2 examples use the word although ${available} distinct sentences that fit exist`);
        // the furigana over the word spell its dictionary reading
        for (const e of card.examples) {
          const units = parseMarkup(e.ex.t).filter((u) => !u.space);
          const text = units.map((u) => u.base).join('');
          const at = text.indexOf(set[i]);
          if (at < 0 || e.ex.kind !== 'sentence') continue;
          let pos = 0;
          let got = '';
          let after = '';
          let open = true; // kana right after the word, up to the next kanji
          for (const u of units) {
            if (pos >= at && pos < at + set[i].length) got += u.ruby || u.base;
            else if (pos >= at + set[i].length && open) {
              if (u.ruby) open = false;
              else after += u.base;
            }
            pos += u.base.length;
          }
          after = after.slice(0, 4);
          // the written form may leave out okurigana (金持 = 金持ち かねもち); rendaku after a prefix (大金持ち)
          const want = unvoice(kataToHira(w.r));
          let ok = false;
          for (let n = 0; n <= after.length && !ok; n++) ok = unvoice(kataToHira(got + after.slice(0, n))) === want;
          expect(ok, `${where} ${set[i]}`, `furigana over the word "${got}" != ${w.r} in ${e.ex.t}`);
        }
      });
    });
  })),
  group('pair input parsing (1-4 characters, words, separators, errors)', async () => {
    const cases = [
      ['日・月', ['日', '月'], true], ['仕事', ['仕', '事'], false], ['図書館', ['図', '書', '館'], false],
      ['図・書・館', ['図', '書', '館'], true], ['誕生日', ['誕', '生', '日'], false], ['一生懸命', ['一', '生', '懸', '命'], false],
      ['食べ物', ['食', 'べ', '物'], false], ['人々', ['人', '々'], false], [' 日 月 ', ['日', '月'], true], ['好き', ['好', 'き'], false],
      ['日月火水木', null, 'at most 4'], ['abc', null, 'Not a kanji'], ['すき', null, 'Include a kanji'], ['々', null, 'Include a kanji'],
      ['々日', null, 'cannot come first'], ['', null, 'Enter'],
    ];
    for (const [text, chars, sep] of cases) {
      const r = parsePair(text, db);
      if (chars) expect(!r.error && r.chars.join('') === chars.join('') && r.separated === sep, text, JSON.stringify(r));
      else expect(r.error && r.error.includes(sep), text, `expected error "${sep}", got ${JSON.stringify(r)}`);
    }
  }),
  group('custom sentences: furigana syntax', async () => {
    const ok = [
      ['図書館[としょかん]で 本[ほん]を 読[よ]みます。', '[図書館|としょかん]で [本|ほん]を [読|よ]みます。'],
      ['図[と]書[しょ]館[かん]に 行[い]く。', '[図|と][書|しょ][館|かん]に [行|い]く。'],
      ['日本｜語[ご]を 話[はな]す。', '日本[語|ご]を [話|はな]す。'],
      ['{図書館[としょかん]}は 静[しず]かです。', '{[図書館|としょかん]}は [静|しず]かです。'],
      ['誕生日［たんじょうび］おめでとう！', '[誕生日|たんじょうび]おめでとう！'],
      ['人々[ひとびと]が いる。', '[人々|ひとびと]が いる。'],
      ['  東京[とうきょう]　へ 行[い]く。 ', '[東京|とうきょう] へ [行|い]く。'],
    ];
    for (const [input, markup] of ok) {
      const p = parseUserSentence(input);
      expect(!p.errors.length && p.markup === markup, input, `${p.markup} (errors: ${p.errors.join('; ')})`);
    }
    const bad = [
      ['図書館[としょかん', 'no closing'], ['です[です]', 'must follow'], ['本[book]', 'hiragana or katakana'],
      ['{図書館', 'no closing'], ['図書館}', 'no matching'], ['本[]', 'Empty'],
    ];
    for (const [input, msg] of bad) {
      const p = parseUserSentence(input);
      expect(p.errors.some((e) => e.includes(msg)), input, `expected "${msg}", got ${JSON.stringify(p.errors)}`);
    }
    const miss = parseUserSentence('図書館で 本[ほん]を 読む。');
    expect(miss.missing.join('') === '図書館読', 'missing furigana', miss.missing.join(''));
    expect(markupToHtml('{[図書館|としょかん]}で <b>', {}) === '<b><ruby>図書館<rt>としょかん</rt></ruby></b>で &lt;b&gt;', 'html', markupToHtml('{[図書館|としょかん]}で <b>'));
    expect(markupToHtml('[本|ほん]', { furigana: false }) === '本', 'html without furigana', markupToHtml('[本|ほん]', { furigana: false }));
    expect(sentenceMatchesCard('図書館で 読む', ['図', '書', '館']) && !sentenceMatchesCard('本を 読む', ['図', '書']), 'card match', '');
  }),
  group('custom sentences: editing a copy of every example keeps text and furigana', async () => {
    // toUserSyntax -> parseUserSentence must give back the same characters and readings
    const all = [];
    for (const ch of limit(kanji, 60)) {
      const rec = await db.get(ch);
      for (const lv of ['e', 'i', 'a']) for (const ex of (rec.x && rec.x[lv]) || []) all.push(ex.t);
    }
    const flat = (t) => parseMarkup(t).filter((u) => !u.space).map((u) => `${u.base}:${u.ruby || ''}`).join(' ');
    const joined = (t) => { const us = parseMarkup(t).filter((u) => !u.space); return [us.map((u) => u.base).join(''), us.map((u) => u.ruby || u.base).join('')]; };
    let n = 0;
    for (const t of new Set(all)) {
      const back = parseUserSentence(toUserSyntax(t));
      n++;
      if (back.errors.length) { fail(t, back.errors.join('; ')); continue; }
      const same = flat(back.markup) === flat(t) || JSON.stringify(joined(back.markup)) === JSON.stringify(joined(t));
      expect(same && plainText(back.markup) === plainText(t), t, `round trip gave ${back.markup}`);
    }
    stats.roundTrips = n;
  }),
  group('custom sentences: suggested furigana (accuracy against reviewed Tatoeba furigana)', async () => {
    const lookup = { getKanji: (c) => db.get(c), getWord: (f) => db.getWord(f) };
    let kanjiTotal = 0; let kanjiRight = 0; let sentences = 0; let perfect = 0;
    const samples = [];
    const seen = new Set();
    for (const ch of limit(kanji, 30).slice(0, quick ? 30 : 400)) {
      const rec = await db.get(ch);
      const ex = rec.x && rec.x.e && rec.x.e[0];
      if (!ex || seen.has(ex.id)) continue;
      seen.add(ex.id);
      const units = parseMarkup(ex.t).filter((u) => !u.space);
      const want = [];
      for (const u of units) {
        if (!u.ruby) continue;
        const cs = Array.from(u.base);
        if (cs.length === 1) want.push([u.base, kataToHira(u.ruby)]);
        else want.push([u.base, kataToHira(u.ruby)]);
      }
      const res = await suggestFurigana(plainText(ex.t), lookup);
      expect(!res.errors.length, ex.t, res.errors.join('; '));
      const got = parseMarkup(parseUserSentence(res.text).markup).filter((u) => !u.space);
      // compare the reading of every kanji run: the whole sentence reading must match
      const readingOf = (us) => us.map((u) => kataToHira(u.ruby || u.base)).join('');
      const textOf = (us) => us.map((u) => u.base).join('');
      expect(textOf(got) === textOf(units), ex.t, `suggestion changed the text: ${textOf(got)}`);
      sentences++;
      if (readingOf(got) === readingOf(units)) perfect++;
      else if (samples.length < 25) samples.push(`${plainText(ex.t)}  →  ${res.text}  (Tatoeba: ${readingOf(units)})`);
      // per reading: the two sides may split a word differently (図書館[としょかん] vs 図[と]書[しょ]館[かん]),
      // so group units into the smallest spans both sides agree on, and compare each span's reading
      const spans = (us) => { let p = 0; return us.map((u) => { const a = p; p += u.base.length; return { a, b: p, r: kataToHira(u.ruby || u.base), ruby: !!u.ruby }; }); };
      const sw = spans(units);
      const sg = spans(got);
      let i = 0; let j = 0;
      while (i < sw.length && j < sg.length) {
        let bw = sw[i].b; let bg = sg[j].b;
        let rw = sw[i].r; let rg = sg[j].r; let n = sw[i].ruby ? 1 : 0;
        i++; j++;
        while (bw !== bg) {
          if (bw < bg) { rw += sw[i].r; n += sw[i].ruby ? 1 : 0; bw = sw[i++].b; } else { rg += sg[j].r; bg = sg[j++].b; }
        }
        kanjiTotal += n;
        if (rw === rg) kanjiRight += n;
      }
    }
    stats.suggest = { sentences, perfect, kanjiTotal, kanjiRight, samples };
    expect(perfect / sentences >= 0.6, 'accuracy', `${perfect}/${sentences} sentences read fully right`);
  }),
  group('custom sentences on the worksheet (choice, bold word, fit, fallback)', async () => {
    const mine = (id, ja, en) => ({ id, t: parseUserSentence(ja).markup, e: en });
    const custom = [
      [mine('my-1', '図書館[としょかん]で 勉強[べんきょう]します。', 'I study at the library.'), null],
      [null, mine('my-2', '誕生日[たんじょうび]に ケーキを 食[た]べました。', 'I ate cake on my birthday.')],
      [mine('my-3', 'これは とても とても とても 長[なが]い 文[ぶん]で、一行[いちぎょう]には 絶対[ぜったい]に 入[はい]らない はずの 日本語[にほんご]の 例文[れいぶん]です。 小[ちい]さく しても 入[はい]りません。', 'This is a very, very long example sentence about Japanese that should never fit on one line of the worksheet, even when it is printed at the smallest size.'), null],
      [mine('my-4', '一生懸命[いっしょうけんめい] 働[はたら]く。', 'I work as hard as I can.'), mine('my-5', '命[いのち]を 大切[たいせつ]に。', 'Value life.')],
    ];
    for (const opts of [{}, { furigana: false, checks: { sentence: true, translation: true } }]) {
      const sheet = await makeSheet(['図書館', '誕生日', '日本語', '一生懸命'], 'e', { options: opts, custom });
      const before = current.failed;
      await checkSheet('custom sheet', sheet, 'e', (w, m) => fail(w, m), stats, opts);
      if (current.failed === before) pass();
      const c = sheet.plan.cards;
      expect(c[0].examples[0].ex.kind === 'custom' && c[0].examples[0].ex.id === 'my-1', 'card 1 例1', c[0].examples[0].ex.id);
      expect(c[0].examples[0].ex.t.startsWith('{[図書館|としょかん]}'), 'card 1 例1 bold', c[0].examples[0].ex.t);
      expect(c[0].examples[1].ex.kind !== 'custom', 'card 1 例2 automatic', c[0].examples[1].ex.kind);
      expect(c[1].examples[1].ex.id === 'my-2' && c[1].examples[0].ex.kind !== 'custom', 'card 2 slots', `${c[1].examples[0].ex.id} ${c[1].examples[1].ex.id}`);
      expect(c[2].examples[0].ex.kind !== 'custom', 'card 3 too long', 'the overlong sentence was used');
      expect(sheet.plan.warnings.some((w) => w.includes('Card 3, 例1') && w.includes('too long')), 'card 3 warning', sheet.plan.warnings.join(' | '));
      expect(c[3].examples.every((e) => e.ex.kind === 'custom'), 'card 4 both custom', c[3].examples.map((e) => e.ex.id).join());
      const auto = sheet.plan.cards.flatMap((k) => k.examples).filter((e) => e.ex.kind !== 'custom').map((e) => e.ex.id);
      expect(!auto.some((id) => String(id).startsWith('my-')), 'no duplicate', auto.join());
    }
  }),
  group('checkmarks: tick boxes and printed ticks', async () => {
    const base = await makeSheet(['日・月', '火・水', '木・金', '土・山'], 'e', { options: { checks: { sentence: true, translation: true } } });
    const ids = base.plan.cards.flatMap((c) => c.examples.map((e) => String(e.ex.id)));
    const ticks = { [ids[0]]: { s: true, t: true }, [ids[3]]: { s: true }, [ids[6]]: { t: true } };
    const tickColor = /0\.1176\d* 0\.1607\d* 0\.2313\d* RG/g;
    for (const [checks, want] of [[{ sentence: true, translation: true }, 4], [{ sentence: true, translation: false }, 2], [{ sentence: false, translation: true }, 2], [{ sentence: false, translation: false }, 0]]) {
      const opts = { checks, ticks };
      const sheet = await makeSheet(['日・月', '火・水', '木・金', '土・山'], 'e', { options: opts });
      const before = current.failed;
      const { content } = await checkSheet(`ticks ${JSON.stringify(checks)}`, sheet, 'e', (w, m) => fail(w, m), stats, opts);
      if (current.failed === before) pass();
      const printed = (content.src.match(tickColor) || []).length;
      expect(printed === want, `ticks ${JSON.stringify(checks)}`, `${printed} printed ticks, expected ${want}`);
      const boxes = (checks.sentence ? 8 : 0) + (checks.translation ? 8 : 0);
      expect(content.checkBoxes === boxes, `boxes ${JSON.stringify(checks)}`, `${content.checkBoxes} boxes, expected ${boxes}`);
    }
    // the 10 mm cells are untouched by the extra boxes
    const { report } = await checkSheet('cells with boxes', base, 'e', (w, m) => fail(w, m), stats, { checks: { sentence: true, translation: true } });
    expect(report.ok && report.cellCount === 224 && Math.abs(report.cellMinMm - 10) < 0.001 && Math.abs(report.cellMaxMm - 10) < 0.001, 'cells', JSON.stringify(report.errors));
  }),
  group('furigana switch', async () => {
    for (const texts of [['図書館', '誕生日', '日本語', '自動車'], ['日・月', '火・水', '木・金', '土・山']]) {
      const on = await makeSheet(texts, 'i', { options: { furigana: true } });
      const off = await makeSheet(texts, 'i', { options: { furigana: false } });
      const a = await inspectContent(on.bytes);
      const b = await inspectContent(off.bytes);
      const rubyOn = a.textSizes.filter((s) => s <= 4.5).length;
      const rubyOff = b.textSizes.filter((s) => s <= 4.5).length;
      expect(rubyOn > 0 && rubyOff === 0, texts.join(' '), `furigana text runs: on ${rubyOn}, off ${rubyOff}`);
      const same = on.plan.cards.every((c, i) => c.examples.every((e, j) => e.ex.id === off.plan.cards[i].examples[j].ex.id));
      expect(same, texts.join(' '), 'turning furigana off changed the chosen examples');
    }
  }),
];

const t0 = Date.now();
if (jobs > 1 && !shard) await runShards();
else for (const [i, g] of groups.entries()) await g(i);
if (shard) {
  await new Promise((done) => { process.send({ results, stats, failures }, done); });
  process.exit(0);
}

/** Run the groups in `jobs` child processes and add up what they report. */
async function runShards() {
  const parts = await Promise.all(Array.from({ length: jobs }, (_, k) => new Promise((resolve, reject) => {
    const child = fork(process.argv[1], [...(quick ? ['--quick'] : []), '--shard', `${k}/${jobs}`]);
    let part = null;
    child.on('message', (m) => { part = m; });
    child.on('error', reject);
    child.on('close', (code) => (part && code === 0 ? resolve(part) : reject(new Error(`QA process ${k + 1}/${jobs} stopped early (exit ${code})`))));
  })));
  for (const part of parts) {
    failures.push(...part.failures);
    for (const [k, v] of Object.entries(part.stats)) stats[k] = typeof v === 'number' ? (stats[k] || 0) + v : v;
    for (const r of part.results) {
      const same = results.find((x) => x.index === r.index);
      if (!same) { results.push(r); continue; }
      same.checks += r.checks;
      same.failed += r.failed;
      same.details = [...same.details, ...r.details].slice(0, 60);
      same.seconds = Math.max(same.seconds, r.seconds);
    }
  }
  results.sort((a, b) => a.index - b.index);
  if (results.length !== groups.length) throw new Error(`${results.length} of ${groups.length} QA groups ran`);
  for (const r of results) console.log(`${r.failed ? 'FAIL' : 'PASS'}  ${r.group}: ${r.checks - r.failed}/${r.checks} checks passed (${r.seconds.toFixed(1)} s)`);
}
const total = results.reduce((s, r) => s + r.checks, 0);
const failed = results.reduce((s, r) => s + r.failed, 0);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '-');
console.log(`\n${total - failed}/${total} checks passed, ${failed} failed; ${stats.sheets} worksheets, ${stats.examples} examples in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(`kanji examples at the chosen level: ${pct(stats.kanjiLevelHits, stats.kanjiLevelTotal)}; dictionary-word fallbacks: ${stats.wordFallback || 0}; reading+meaning fallbacks: ${stats.entryFallback || 0}`);
for (const k of ['words2', 'words3', 'words4', 'words_kana', 'words_odoriji']) {
  if (stats[`${k}Examples`]) console.log(`${k}: examples using the whole word ${pct(stats[`${k}WithWord`], stats[`${k}Examples`])}`);
}
if (stats.tripleTotal) console.log(`separated 3-kanji cards: ${pct(stats.tripleCovered, stats.tripleTotal)} of their kanji appear in an example`);
if (stats.suggest) {
  const s = stats.suggest;
  console.log(`furigana suggestions: ${pct(s.perfect, s.sentences)} of ${s.sentences} sentences fully right, ${pct(s.kanjiRight, s.kanjiTotal)} of ${s.kanjiTotal} readings`);
}
if (failures.length) console.log(`\nFailures (first 40):\n  ${failures.slice(0, 40).join('\n  ')}`);
if (!quick) fs.writeFileSync(path.join(ROOT, 'tools/qa/engine-report.json'), JSON.stringify({ date: new Date().toISOString(), quick, total, failed, stats, groups: results }, null, 1));
process.exit(failed ? 1 : 0);
