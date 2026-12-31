// Browser UI: inputs -> PDF (pdf-lib) -> preview of the exact PDF (PDF.js) -> size check -> download.
// Also: example options (furigana, checkmarks), the user's own sentences, and tick states.
import './polyfills.js'; // must come before PDF.js
import { KanjiDB, parsePair, isKanji } from './kanji-db.js';
import { createWorksheetPdf, loadRecords, loadWords, fitExample, LEVELS } from './worksheet.js';
import { verifyWorksheetPdf } from './pdf-verify.js';
import {
  parseUserSentence, toUserSyntax, markupToHtml, suggestFurigana, sentenceMatchesCard,
} from './custom-sentences.js';

const { PDFLib, fontkit } = window;
const STORAGE_KEY = 'kanji-worksheet-settings-v1';   // pairs, level, options, chosen sentences
const SENTENCES_KEY = 'kanji-worksheet-my-sentences-v1';
const TICKS_KEY = 'kanji-worksheet-ticks-v1';

const $ = (sel) => document.querySelector(sel);
const els = {
  form: $('#form'),
  inputs: [1, 2, 3, 4].map((i) => $(`#pair${i}`)),
  msgs: [1, 2, 3, 4].map((i) => $(`#pair${i}-msg`)),
  download: $('#download'),
  verify: $('#verify'),
  warnings: $('#warnings'),
  status: $('#status'),
  sheet: $('#sheet'),
  canvas: $('#canvas'),
  furigana: $('#opt-furigana'),
  showSentence: $('#opt-show-sentence'),
  showTranslation: $('#opt-show-translation'),
  checkSentence: $('#opt-check-sentence'),
  checkTranslation: $('#opt-check-translation'),
  exampleCards: $('#example-cards'),
  myList: $('#my-list'),
  myEmpty: $('#my-empty'),
  myCount: $('#my-count'),
  newSentence: $('#new-sentence'),
  editor: $('#editor'),
  editorTitle: $('#editor-title'),
  edJa: $('#ed-ja'),
  edEn: $('#ed-en'),
  edJaMsg: $('#ed-ja-msg'),
  edEnMsg: $('#ed-en-msg'),
  edPreview: $('#ed-preview'),
  edSuggest: $('#ed-suggest'),
  edSave: $('#ed-save'),
  edCancel: $('#ed-cancel'),
};

const state = {
  db: null, fontBytes: null, pdfjs: null,
  bytes: null, url: null, filename: null,
  gen: 0, zoom: 'fit', loadingTask: null, page: null, renderTask: null,
  sentences: [],        // the user's own sentences: {id, ja, en, created, updated}
  selections: {},       // card key (e.g. "日月/s", "図書館") -> [sentence id | null, sentence id | null]
  ticks: {},            // example id -> {s: bool, t: bool}
  results: null,        // parsed pairs of the worksheet on screen
  plan: null,
  editing: null,        // {id: string|null, target: {key, slot}|null}
  measureFonts: null,
};

// pdf-lib parses the 5.8 MB fonts on every embed; parse each font once and reuse it.
const fontObjects = new Map();
const cachingFontkit = {
  create(bytes, postscriptName) {
    let font = fontObjects.get(bytes);
    if (!font) {
      font = fontkit.create(bytes, postscriptName);
      fontObjects.set(bytes, font);
    }
    return font;
  },
};

async function loadJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function loadBytes(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function readStore(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    return v === null ? fallback : v;
  } catch (e) { return fallback; }
}

function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode, storage full */ }
}

function setStatus(text, kind = '') {
  els.status.textContent = text;
  els.status.className = `status ${kind}`.trim();
}

function currentLevel() {
  return els.form.querySelector('input[name="level"]:checked').value;
}

function currentOptions() {
  return {
    furigana: els.furigana.checked,
    show: { sentence: els.showSentence.checked, translation: els.showTranslation.checked },
    checks: { sentence: els.checkSentence.checked, translation: els.checkTranslation.checked },
    ticks: state.ticks,
  };
}

function readPairs() {
  return els.inputs.map((input, i) => {
    const result = parsePair(input.value, state.db);
    input.setAttribute('aria-invalid', result.error ? 'true' : 'false');
    els.msgs[i].className = `msg${result.error ? ' bad' : ''}`;
    if (result.error) els.msgs[i].textContent = result.error;
    return result;
  });
}

const cardKey = (r) => `${r.chars.join('')}${r.separated ? '/s' : ''}`;

/** Furigana and tick boxes have no effect on a hidden sentence / translation: grey them out. */
function syncOptionStates() {
  els.furigana.disabled = !els.showSentence.checked;
  els.checkSentence.disabled = !els.showSentence.checked;
  els.checkTranslation.disabled = !els.showTranslation.checked;
}

function saveSettings() {
  writeStore(STORAGE_KEY, {
    pairs: els.inputs.map((i) => i.value),
    level: currentLevel(),
    furigana: els.furigana.checked,
    show: { sentence: els.showSentence.checked, translation: els.showTranslation.checked },
    checks: { sentence: els.checkSentence.checked, translation: els.checkTranslation.checked },
    selections: state.selections,
  });
}

function restoreSettings() {
  const saved = readStore(STORAGE_KEY, null);
  if (saved && typeof saved === 'object') {
    if (Array.isArray(saved.pairs) && saved.pairs.length === 4) saved.pairs.forEach((v, i) => { els.inputs[i].value = String(v); });
    const radio = els.form.querySelector(`input[name="level"][value="${saved.level}"]`);
    if (radio) radio.checked = true;
    if (typeof saved.furigana === 'boolean') els.furigana.checked = saved.furigana;
    if (saved.show && typeof saved.show === 'object') {
      els.showSentence.checked = saved.show.sentence !== false;
      els.showTranslation.checked = saved.show.translation !== false;
    }
    if (saved.checks && typeof saved.checks === 'object') {
      els.checkSentence.checked = !!saved.checks.sentence;
      els.checkTranslation.checked = !!saved.checks.translation;
    }
    if (saved.selections && typeof saved.selections === 'object') {
      for (const [key, ids] of Object.entries(saved.selections)) {
        if (Array.isArray(ids)) state.selections[key] = [0, 1].map((i) => (typeof ids[i] === 'string' ? ids[i] : null));
      }
    }
  }
  const list = readStore(SENTENCES_KEY, []);
  state.sentences = Array.isArray(list)
    ? list.filter((s) => s && typeof s.id === 'string' && typeof s.ja === 'string' && typeof s.en === 'string') : [];
  const ticks = readStore(TICKS_KEY, {});
  state.ticks = ticks && typeof ticks === 'object' ? ticks : {};
}

const sentenceById = (id) => state.sentences.find((s) => s.id === id) || null;

/** The user's sentences that fit a card: they contain one of its kanji and parse cleanly. */
function sentencesFor(result) {
  return state.sentences.filter((s) => {
    const p = parseUserSentence(s.ja);
    return !p.errors.length && sentenceMatchesCard(p.text, result.chars);
  });
}

/** Chosen own sentences per card and slot, in worksheet markup. */
function customForCards(results) {
  return results.map((r) => {
    const chosen = state.selections[cardKey(r)] || [];
    const ok = new Set(sentencesFor(r).map((s) => s.id));
    return [0, 1].map((slot) => {
      const s = chosen[slot] && ok.has(chosen[slot]) ? sentenceById(chosen[slot]) : null;
      return s ? { id: s.id, t: parseUserSentence(s.ja).markup, e: s.en.trim() } : null;
    });
  });
}

let timer = null;
function schedule(delay = 300) {
  clearTimeout(timer);
  timer = setTimeout(regenerate, delay);
}

async function regenerate() {
  const gen = ++state.gen;
  const results = readPairs();
  if (results.some((r) => r.error)) {
    els.download.disabled = true;
    els.sheet.classList.add('stale');
    els.verify.classList.add('stale');
    els.exampleCards.classList.add('stale');
    setStatus('Fix the highlighted pair to update the worksheet.', 'error');
    return;
  }
  const pairs = results.map((r) => r.chars);
  const separated = results.map((r) => r.separated);
  const level = currentLevel();
  els.sheet.classList.add('stale');
  setStatus('Generating PDF…', 'busy');
  try {
    const [records, words] = await Promise.all([loadRecords(state.db, pairs), loadWords(state.db, pairs, separated)]);
    const { bytes, plan } = await createWorksheetPdf({
      PDFLib, fontkit: cachingFontkit, fontBytes: state.fontBytes, pairs, separated, words, level, records,
      custom: customForCards(results), options: currentOptions(),
    });
    if (gen !== state.gen) return; // superseded by newer input
    const report = await verifyWorksheetPdf(PDFLib, bytes);
    if (gen !== state.gen) return;
    await showPdf(bytes, gen);
    if (gen !== state.gen) return;
    publish({ bytes, pairs, level, plan, report, results });
    saveSettings();
  } catch (err) {
    if (gen !== state.gen) return;
    console.error(err);
    setStatus(`Could not generate the worksheet: ${err.message}`, 'error');
  }
}

function publish({ bytes, pairs, level, plan, report, results }) {
  if (state.url) URL.revokeObjectURL(state.url);
  state.bytes = bytes;
  state.url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const lv = LEVELS[level];
  state.filename = `kanji-worksheet_${pairs.map((p) => p.join('')).join('-')}_${lv.label.toLowerCase()}.pdf`;
  els.download.disabled = false;

  plan.cards.forEach((card, i) => {
    els.msgs[i].className = 'msg';
    const t = card.title;
    els.msgs[i].textContent = `${t.text}${t.reading ? `（${t.reading}）` : ''} ${t.meaning}`;
  });

  renderVerification(report);
  els.verify.classList.remove('stale');
  els.warnings.replaceChildren(...plan.warnings.map((w) => {
    const li = document.createElement('li');
    li.textContent = w;
    return li;
  }));
  state.results = results;
  state.plan = plan;
  renderExampleCards();
  els.sheet.classList.remove('stale');
  setStatus(`Showing the exported PDF · ${lv.label} (${lv.jlpt}) · ${(bytes.length / 1024).toFixed(0)} KB`);
}

function renderVerification(r) {
  const box = document.createElement('div');
  box.className = `box ${r.ok ? 'ok' : 'bad'}`;
  if (r.ok) {
    box.innerHTML = `<b>✓ Checked in the exported PDF</b><ul>
      <li>Page ${r.pageMm[0].toFixed(2)} × ${r.pageMm[1].toFixed(2)} mm (A4), no rotation or scaling</li>
      <li>${r.cellCount} writing cells, each ${r.cellMinMm.toFixed(3)} × ${r.cellMaxMm.toFixed(3)} mm</li>
      <li>Grid pitch exactly 10 mm · print scaling set to “None”</li></ul>`;
  } else {
    box.innerHTML = '<b>✗ Size check failed</b>';
    const ul = document.createElement('ul');
    for (const e of r.errors) {
      const li = document.createElement('li');
      li.textContent = e;
      ul.append(li);
    }
    box.append(ul);
  }
  els.verify.replaceChildren(box);
}

// ---------------------------------------------------------------------------
// Example sentences of the worksheet on screen
// ---------------------------------------------------------------------------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k in node && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function renderExampleCards() {
  const { plan, results } = state;
  if (!plan || !results) return;
  const focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.focus : null;
  const opts = currentOptions();
  const cards = plan.cards.map((card, ci) => {
    const r = results[ci];
    const key = cardKey(r);
    const mine = sentencesFor(r);
    const chosen = state.selections[key] || [];
    const t = card.title;
    const head = el('div', { class: 'ex-card-head', lang: 'ja' }, `${ci + 1} · ${t.text} `, el('span', {}, t.reading ? `（${t.reading}）` : ''));
    const items = card.examples.map((exa, slot) => {
      const ex = exa.ex;
      const id = String(ex.id);
      const select = el('select', {
        'aria-label': `Card ${ci + 1}, example ${slot + 1}: sentence`,
        dataset: { action: 'choose', key, slot: String(slot), focus: `choose-${ci}-${slot}` },
      });
      select.append(el('option', { value: '' }, 'Automatic example'));
      for (const s of mine) {
        const text = parseUserSentence(s.ja).text;
        select.append(el('option', { value: s.id }, `Mine: ${text.length > 28 ? `${text.slice(0, 27)}…` : text}`));
      }
      select.append(el('option', { value: '__new' }, '＋ Write a new sentence…'));
      const wanted = chosen[slot] && mine.some((s) => s.id === chosen[slot]) ? chosen[slot] : '';
      select.value = wanted;
      const note = wanted && ex.kind !== 'custom'
        ? el('p', { class: 'ex-note' }, 'Your sentence does not fit on one line, so the automatic example is used.') : null;
      const ticks = state.ticks[id] || {};
      const tickBox = (which, label) => el('label', { class: 'check' },
        el('input', {
          type: 'checkbox', checked: !!ticks[which],
          dataset: { action: 'tick', id, which, focus: `tick-${ci}-${slot}-${which}` },
        }), label);
      const tickRow = el('div', { class: 'ex-ticks' },
        opts.show.sentence && opts.checks.sentence ? tickBox('s', 'Sentence done') : null,
        opts.show.translation && opts.checks.translation ? tickBox('t', 'Translation done') : null,
        ex.kind === 'custom'
          ? el('button', { type: 'button', class: 'link', dataset: { action: 'edit', id, focus: `edit-${ci}-${slot}` } }, 'Edit my sentence')
          : el('button', { type: 'button', class: 'link', dataset: { action: 'copy', key, slot: String(slot), ci: String(ci), focus: `copy-${ci}-${slot}` } }, 'Edit a copy'));
      return el('div', { class: 'ex-item' },
        el('div', { class: 'ex-row' }, el('span', { class: 'ex-label', lang: 'ja' }, `例${slot + 1}`), select),
        opts.show.sentence && el('p', { class: 'ex-ja', lang: 'ja', html: markupToHtml(ex.t, { furigana: opts.furigana }) }),
        opts.show.translation && el('p', { class: 'ex-en' }, ex.e),
        note,
        tickRow);
    });
    return el('div', { class: 'ex-card' }, head, ...items);
  });
  els.exampleCards.replaceChildren(...cards);
  els.exampleCards.classList.remove('stale');
  if (focused) {
    const again = els.exampleCards.querySelector(`[data-focus="${focused}"]`);
    if (again) again.focus();
  }
}

function setSelection(key, slot, id) {
  const cur = (state.selections[key] || [null, null]).slice(0, 2);
  while (cur.length < 2) cur.push(null);
  cur[slot] = id || null;
  if (!cur[0] && !cur[1]) delete state.selections[key];
  else state.selections[key] = cur;
  saveSettings();
}

function onExampleEvent(e) {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const { action } = t.dataset;
  if (action === 'choose' && e.type === 'change') {
    const slot = Number(t.dataset.slot);
    if (t.value === '__new') {
      const ci = state.results.findIndex((r) => cardKey(r) === t.dataset.key);
      const r = state.results[ci];
      t.value = (state.selections[t.dataset.key] || [])[slot] || '';
      const word = r ? r.chars.join('') : '';
      openEditor({ ja: word, en: '', target: { key: t.dataset.key, slot } });
      return;
    }
    setSelection(t.dataset.key, slot, t.value);
    schedule(0);
  } else if (action === 'tick' && e.type === 'change') {
    const cur = { ...(state.ticks[t.dataset.id] || {}) };
    cur[t.dataset.which] = t.checked;
    if (!cur.s && !cur.t) delete state.ticks[t.dataset.id];
    else state.ticks[t.dataset.id] = cur;
    writeStore(TICKS_KEY, state.ticks);
    schedule(0);
  } else if (action === 'copy' && e.type === 'click') {
    const ci = Number(t.dataset.ci);
    const exa = state.plan.cards[ci].examples[Number(t.dataset.slot)];
    openEditor({ ja: toUserSyntax(exa.ex.t).replace(/[{}]/g, ''), en: exa.ex.e, target: { key: t.dataset.key, slot: Number(t.dataset.slot) } });
  } else if (action === 'edit' && e.type === 'click') {
    const s = sentenceById(t.dataset.id);
    if (s) openEditor({ id: s.id, ja: s.ja, en: s.en });
  }
}

// ---------------------------------------------------------------------------
// My sentences: list and editor
// ---------------------------------------------------------------------------
function renderMyList() {
  const opts = currentOptions();
  els.myCount.textContent = state.sentences.length ? `(${state.sentences.length})` : '';
  els.myEmpty.hidden = state.sentences.length > 0;
  els.myList.replaceChildren(...state.sentences.map((s) => {
    const p = parseUserSentence(s.ja);
    return el('li', { dataset: { id: s.id } },
      el('p', { class: 'my-ja', lang: 'ja', html: markupToHtml(p.markup, { furigana: opts.furigana }) }),
      el('p', { class: 'my-en' }, s.en),
      p.errors.length ? el('p', { class: 'ex-note' }, p.errors[0]) : null,
      el('div', { class: 'my-actions' },
        el('button', { type: 'button', class: 'link', dataset: { action: 'my-edit', id: s.id } }, 'Edit'),
        el('button', { type: 'button', class: 'link danger', dataset: { action: 'my-delete', id: s.id } }, 'Delete')));
  }));
}

function onMyListClick(e) {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const s = sentenceById(t.dataset.id);
  if (!s) return;
  if (t.dataset.action === 'my-edit') openEditor({ id: s.id, ja: s.ja, en: s.en });
  if (t.dataset.action === 'my-delete') {
    if (t.dataset.confirm !== 'yes') {
      // ask once more in place, instead of a dialog
      t.dataset.confirm = 'yes';
      t.textContent = 'Confirm delete';
      setTimeout(() => {
        if (t.isConnected) { delete t.dataset.confirm; t.textContent = 'Delete'; }
      }, 5000);
      return;
    }
    deleteSentence(s.id);
  }
}

function deleteSentence(id) {
  state.sentences = state.sentences.filter((s) => s.id !== id);
  for (const [key, ids] of Object.entries(state.selections)) {
    const next = ids.map((x) => (x === id ? null : x));
    if (!next[0] && !next[1]) delete state.selections[key];
    else state.selections[key] = next;
  }
  delete state.ticks[id];
  writeStore(SENTENCES_KEY, state.sentences);
  writeStore(TICKS_KEY, state.ticks);
  saveSettings();
  if (state.editing && state.editing.id === id) closeEditor();
  renderMyList();
  schedule(0);
}

function openEditor({ id = null, ja = '', en = '', target = null }) {
  state.editing = { id, target };
  els.editorTitle.textContent = id ? 'Edit sentence' : 'New sentence';
  els.edSave.textContent = id ? 'Save changes' : (target ? 'Save and use it' : 'Save sentence');
  els.edJa.value = ja;
  els.edEn.value = en;
  els.edEnMsg.textContent = '';
  els.edEnMsg.className = 'msg';
  els.editor.hidden = false;
  updatePreview();
  els.editor.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  els.edJa.focus();
}

function closeEditor() {
  state.editing = null;
  els.editor.hidden = true;
}

function setMsg(node, text, kind = '') {
  node.textContent = text;
  node.className = `msg${kind ? ` ${kind}` : ''}`;
}

/** Characters the worksheet font cannot print. */
function missingGlyphs(text) {
  const fonts = [cachingFontkit.create(state.fontBytes.regular), cachingFontkit.create(state.fontBytes.bold)];
  return [...new Set(Array.from(text).filter((c) => !/\s/u.test(c) && fonts.some((f) => !f.hasGlyphForCodePoint(c.codePointAt(0)))))];
}

function updatePreview() {
  const p = parseUserSentence(els.edJa.value);
  els.edPreview.innerHTML = markupToHtml(p.markup, { furigana: true });
  if (p.errors.length) setMsg(els.edJaMsg, p.errors[0], 'bad');
  else if (p.missing.length) setMsg(els.edJaMsg, `No furigana yet for ${[...new Set(p.missing)].join(' ')}.`, 'warn');
  else setMsg(els.edJaMsg, '');
  return p;
}

async function onSuggest() {
  els.edSuggest.disabled = true;
  try {
    const res = await suggestFurigana(els.edJa.value, {
      getKanji: (c) => state.db.get(c),
      getWord: (f) => state.db.getWord(f),
    });
    if (res.errors && res.errors.length) { setMsg(els.edJaMsg, res.errors[0], 'bad'); return; }
    els.edJa.value = res.text;
    updatePreview();
    if (res.added) setMsg(els.edJaMsg, `Added furigana to ${res.added} kanji. Check them; readings depend on context.`, 'warn');
    else if (!res.unknown.length) setMsg(els.edJaMsg, 'Every kanji already has furigana.');
    if (res.unknown.length) setMsg(els.edJaMsg, `No reading found for ${res.unknown.join(' ')}: add it in brackets.`, 'bad');
  } catch (err) {
    console.error(err);
    setMsg(els.edJaMsg, `Could not suggest furigana: ${err.message}`, 'bad');
  } finally {
    els.edSuggest.disabled = false;
  }
}

async function measureFonts() {
  if (!state.measureFonts) {
    const doc = await PDFLib.PDFDocument.create();
    doc.registerFontkit(cachingFontkit);
    state.measureFonts = {
      regular: await doc.embedFont(state.fontBytes.regular, { subset: true }),
      bold: await doc.embedFont(state.fontBytes.bold, { subset: true }),
    };
  }
  return state.measureFonts;
}

async function onSave() {
  const p = updatePreview();
  const en = els.edEn.value.trim().replace(/\s+/g, ' ');
  setMsg(els.edEnMsg, '');
  if (p.errors.length) { els.edJa.focus(); return; }
  if (!p.text.trim()) { setMsg(els.edJaMsg, 'Enter a Japanese sentence.', 'bad'); els.edJa.focus(); return; }
  if (!Array.from(p.text).some((c) => isKanji(c))) { setMsg(els.edJaMsg, 'Include at least one kanji, so the sentence can go on a card.', 'bad'); els.edJa.focus(); return; }
  const badJa = missingGlyphs(p.text);
  if (badJa.length) { setMsg(els.edJaMsg, `The worksheet font cannot print: ${badJa.join(' ')}`, 'bad'); els.edJa.focus(); return; }
  if (!en) { setMsg(els.edEnMsg, 'Enter the English translation.', 'bad'); els.edEn.focus(); return; }
  const badEn = missingGlyphs(en);
  if (badEn.length) { setMsg(els.edEnMsg, `The worksheet font cannot print: ${badEn.join(' ')}`, 'bad'); els.edEn.focus(); return; }
  const fit = fitExample(await measureFonts(), { t: p.markup, e: en }, {
    ...currentOptions(), // must fit with everything shown and tick boxes on, too
    show: { sentence: true, translation: true },
    checks: { sentence: true, translation: true },
  });
  if (!fit.fits) {
    setMsg(els.edJaMsg, 'Too long for one line of the worksheet (sentence + translation). Shorten the sentence or the translation.', 'bad');
    els.edJa.focus();
    return;
  }
  const now = new Date().toISOString();
  const { id, target } = state.editing || {};
  let saved;
  if (id && sentenceById(id)) {
    saved = sentenceById(id);
    Object.assign(saved, { ja: els.edJa.value.trim(), en, updated: now });
  } else {
    saved = { id: `my-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, ja: els.edJa.value.trim(), en, created: now, updated: now };
    state.sentences.push(saved);
  }
  writeStore(SENTENCES_KEY, state.sentences);
  if (target) setSelection(target.key, target.slot, saved.id);
  closeEditor();
  renderMyList();
  schedule(0);
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------
async function showPdf(bytes, gen) {
  // PDF.js takes ownership of the buffer it is given, so pass a copy.
  const task = state.pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
  const doc = await task.promise;
  const page = await doc.getPage(1);
  if (gen !== state.gen) {
    task.destroy();
    return;
  }
  const oldTask = state.loadingTask;
  state.loadingTask = task;
  state.page = page;
  await drawPage();
  if (oldTask) oldTask.destroy(); // frees the previous document in the PDF.js worker
}

function fitScale() {
  const base = state.page.getViewport({ scale: 1 });
  const avail = Math.max(200, els.sheet.clientWidth - 32);
  return avail / base.width;
}

async function drawPage() {
  if (!state.page) return;
  const scale = state.zoom === 'fit' ? fitScale() : state.zoom;
  const dpr = window.devicePixelRatio || 1;
  const vp = state.page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(vp.width * dpr);
  canvas.height = Math.floor(vp.height * dpr);
  canvas.style.width = `${Math.floor(vp.width)}px`;
  canvas.style.height = `${Math.floor(vp.height)}px`;
  canvas.setAttribute('aria-label', 'Rendered worksheet page');
  if (state.renderTask) state.renderTask.cancel();
  const task = state.page.render({
    canvasContext: canvas.getContext('2d'),
    viewport: vp,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
  });
  state.renderTask = task;
  try {
    await task.promise;
  } catch (err) {
    if (err && err.name === 'RenderingCancelledException') return;
    throw err;
  } finally {
    if (state.renderTask === task) state.renderTask = null;
  }
  canvas.id = 'canvas';
  els.canvas.replaceWith(canvas);
  els.canvas = canvas;
}

function download() {
  if (!state.url) return;
  const a = document.createElement('a');
  a.href = state.url;
  a.download = state.filename;
  document.body.append(a);
  a.click();
  a.remove();
}

function bindEvents() {
  els.form.addEventListener('submit', (e) => e.preventDefault());
  for (const input of els.inputs) {
    input.addEventListener('input', (e) => { if (!e.isComposing) schedule(); });
    input.addEventListener('compositionend', () => schedule());
  }
  els.form.querySelectorAll('input[name="level"]').forEach((r) => r.addEventListener('change', () => schedule(0)));
  for (const box of [els.showSentence, els.showTranslation, els.furigana, els.checkSentence, els.checkTranslation]) {
    box.addEventListener('change', () => {
      syncOptionStates();
      saveSettings();
      renderMyList();
      schedule(0);
    });
  }
  els.exampleCards.addEventListener('change', onExampleEvent);
  els.exampleCards.addEventListener('click', onExampleEvent);
  els.myList.addEventListener('click', onMyListClick);
  els.newSentence.addEventListener('click', () => openEditor({}));
  els.edJa.addEventListener('input', updatePreview);
  els.edSuggest.addEventListener('click', onSuggest);
  els.edSave.addEventListener('click', onSave);
  els.edCancel.addEventListener('click', closeEditor);
  els.editor.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeEditor(); els.newSentence.focus(); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSave(); }
  });
  els.download.addEventListener('click', download);
  document.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => {
    if (!state.page) return;
    const current = state.zoom === 'fit' ? fitScale() : state.zoom;
    if (b.dataset.zoom === 'fit') state.zoom = 'fit';
    else state.zoom = Math.min(4, Math.max(0.3, current * (b.dataset.zoom === 'in' ? 1.25 : 0.8)));
    drawPage();
  }));
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (state.zoom !== 'fit') return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(drawPage, 150);
  });
}

async function init() {
  setStatus('Loading kanji data, fonts and PDF engine…', 'busy');
  try {
    if (!PDFLib || !fontkit) throw new Error('the PDF libraries in vendor/ did not load');
    state.db = new KanjiDB(loadJson);
    const [, regular, bold, pdfjs] = await Promise.all([
      state.db.init(),
      loadBytes('fonts/NotoSansJP-Regular.ttf'),
      loadBytes('fonts/NotoSansJP-Bold.ttf'),
      import('../vendor/pdfjs/pdf.min.mjs'),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf-worker.js', import.meta.url).href;
    state.fontBytes = { regular, bold };
    state.pdfjs = pdfjs;
  } catch (err) {
    console.error(err);
    const hint = location.protocol === 'file:' ? ' Open the app through the local server (run “npm start”), not as a file.' : '';
    setStatus(`Could not load the app: ${err.message}.${hint}`, 'error');
    return;
  }
  restoreSettings();
  syncOptionStates();
  renderMyList();
  bindEvents();
  regenerate();
}

init();
