#!/usr/bin/env node
// End-to-end UI test: starts the local server, drives headless Chromium over the DevTools
// protocol, exercises the inputs/difficulty/download, and saves screenshots + the PDF.
// Usage: node tools/ui_test.mjs [outDir]     (CHROME=/path/to/chrome to choose the browser)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'test-output', 'ui'));
const PORT = 8765;
const CDP_PORT = 9333;
const CHROME = process.env.CHROME || ['chromium', 'google-chrome', 'google-chrome-stable'].find((c) => {
  try { return fs.existsSync(`/usr/bin/${c}`); } catch { return false; }
}) || 'chromium';
fs.mkdirSync(OUT, { recursive: true });
const DOWNLOADS = path.join(OUT, 'downloads');
fs.rmSync(DOWNLOADS, { recursive: true, force: true });
fs.mkdirSync(DOWNLOADS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const server = spawn(process.execPath, ['server.js', '--port', String(PORT)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve) => server.stdout.on('data', (d) => { if (String(d).includes('running at')) resolve(); }));

const profile = fs.mkdtempSync(path.join(ROOT, '.ui-profile-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1440,1100', 'about:blank',
], { stdio: 'ignore' });

async function json(url) {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(url); if (r.ok) return r.json(); } catch { /* not up yet */ }
    await sleep(100);
  }
  throw new Error(`no response from ${url}`);
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    } else if (msg.method) {
      listeners.forEach((l) => l(msg));
    }
  };
  const ready = new Promise((r) => { ws.onopen = r; });
  return {
    ready,
    send: (method, params = {}) => new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    }),
    on: (fn) => listeners.push(fn),
    close: () => ws.close(),
  };
}

let exitCode = 0;
try {
  const version = await json(`http://127.0.0.1:${CDP_PORT}/json/version`);
  const browser = connect(version.webSocketDebuggerUrl);
  await browser.ready;
  await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS, eventsEnabled: true });
  const targets = await json(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const pageTarget = targets.find((t) => t.type === 'page');
  const page = connect(pageTarget.webSocketDebuggerUrl);
  await page.ready;
  const problems = [];
  page.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') problems.push(`exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(`console.${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(`log: ${m.params.entry.text} ${m.params.entry.url || ''}`);
  });
  await page.send('Runtime.enable');
  await page.send('Log.enable');
  await page.send('Page.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });

  const evaluate = async (expression) => (await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const waitFor = async (expression, timeout = 30000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (await evaluate(expression)) return Date.now() - t0;
      await sleep(100);
    }
    const st = await evaluate("document.querySelector('#status').textContent + ' | level=' + document.querySelector('input[name=level]:checked').value");
    throw new Error(`timeout waiting for: ${expression} (status: ${st}; console: ${problems.join(' || ')})`);
  };
  const shot = async (name) => {
    const { data } = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
  };
  const status = () => evaluate("document.querySelector('#status').textContent");
  const setPair = (i, value) => evaluate(`(() => { const el = document.querySelector('#pair${i}'); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new InputEvent('input', { bubbles: true })); return true; })()`);

  // 1. first load: default pairs, Easy level
  const t0 = Date.now();
  await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  await waitFor("document.querySelector('#status').textContent.startsWith('Showing the exported PDF')", 60000);
  check('first load generates the worksheet', true, `${Date.now() - t0} ms; status: ${await status()}`);
  check('Easy is the default level', await evaluate("document.querySelector('input[name=level]:checked').value === 'e'"));
  const verifyText = await evaluate("document.querySelector('#verify').innerText");
  check('in-app PDF size check passes', verifyText.includes('✓') && verifyText.includes('224 writing cells') && verifyText.includes('10.000 × 10.000 mm'), verifyText.replace(/\s+/g, ' '));
  const msgs = await evaluate("[...document.querySelectorAll('.pair .msg')].map((m) => m.textContent)");
  check('pair summaries shown', msgs.every(Boolean), msgs.join(' | '));
  check('download enabled', await evaluate("!document.querySelector('#download').disabled"));
  await shot('1-default-easy.png');

  // 2. difficulty change regenerates
  let t = Date.now();
  await evaluate("document.querySelector('input[name=level][value=a]').click()");
  await waitFor("document.querySelector('#status').textContent.includes('Advanced')");
  check('switching to Advanced regenerates preview + PDF', true, `${Date.now() - t} ms`);
  await shot('2-advanced.png');
  t = Date.now();
  await evaluate("document.querySelector('input[name=level][value=i]').click()");
  await waitFor("document.querySelector('#status').textContent.includes('Intermediate')");
  check('switching to Intermediate regenerates preview + PDF', true, `${Date.now() - t} ms`);

  // 3. invalid input is reported and blocks the download
  await setPair(2, 'abc');
  await waitFor("document.querySelector('#pair2-msg').classList.contains('bad')");
  check('invalid pair reported', true, await evaluate("document.querySelector('#pair2-msg').textContent"));
  check('download disabled while invalid', await evaluate("document.querySelector('#download').disabled"));
  await shot('3-invalid.png');
  await setPair(2, '日月火水木');
  await waitFor("document.querySelector('#pair2-msg').textContent.includes('at most 4')");
  check('more than four characters rejected', true, await evaluate("document.querySelector('#pair2-msg').textContent"));

  // 4. File1's words, single kanji and a compound
  await setPair(1, '仕事');
  await setPair(2, '好き');
  await setPair(3, '食べ');
  await setPair(4, '寒い');
  await waitFor("document.querySelector('#pair1-msg').textContent.includes('しごと') && document.querySelector('#pair2-msg').textContent.includes('す・き') && document.querySelector('#status').textContent.startsWith('Showing')");
  check('compound pair shows the word reading', true, await evaluate("document.querySelector('#pair1-msg').textContent"));
  check('kanji + kana pairs as in File1 (好き, 食べ, 寒い)', true, await evaluate("[2, 3, 4].map((i) => document.querySelector(`#pair${i}-msg`).textContent).join(' | ')"));
  await shot('4-file1-words.png');

  // 5. download the PDF
  await setPair(1, '日・月'); await setPair(2, '火・水'); await setPair(3, '木・金'); await setPair(4, '土・山');
  await evaluate("document.querySelector('input[name=level][value=e]').click()");
  await waitFor("document.querySelector('#pair4-msg').textContent.includes('やま') && document.querySelector('#status').textContent.includes('Easy') && !document.querySelector('#download').disabled");
  await evaluate("document.querySelector('#download').click()");
  let file = null;
  for (let i = 0; i < 100 && !file; i++) {
    await sleep(100);
    file = fs.readdirSync(DOWNLOADS).find((f) => f.endsWith('.pdf'));
  }
  check('download produces a PDF file', !!file, file || 'none');
  if (file) fs.copyFileSync(path.join(DOWNLOADS, file), path.join(OUT, 'downloaded.pdf'));

  // 6. zoom controls
  await evaluate("document.querySelector('[data-zoom=in]').click()");
  await sleep(800);
  const zoomed = await evaluate("document.querySelector('#canvas').style.width");
  check('zoom in enlarges the preview', parseFloat(zoomed) > 900, zoomed);
  await evaluate("document.querySelector('[data-zoom=fit]').click()");
  await sleep(500);

  const ready = "document.querySelector('#status').textContent.startsWith('Showing the exported PDF')";
  const regenerated = async (fn) => {
    // run fn, then wait until a new worksheet has been published
    await evaluate("document.querySelector('#status').textContent = 'waiting'; true");
    await fn();
    await waitFor(ready);
  };
  const verifyOk = () => evaluate("document.querySelector('#verify').innerText.includes('224 writing cells') && document.querySelector('#verify').innerText.includes('10.000 × 10.000 mm')");
  const click = (sel) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const setValue = (sel, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new InputEvent('input', { bubbles: true })); return true; })()`);
  const choose = (sel, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);

  // 7. three- and four-kanji words, separated kanji, 々
  await regenerated(async () => { await setPair(1, '図書館'); await setPair(2, '誕生日'); await setPair(3, '一生懸命'); await setPair(4, '人々'); });
  const wordMsgs = await evaluate("[1,2,3,4].map((i) => document.querySelector(`#pair${i}-msg`).textContent)");
  check('three- and four-kanji words are recognised (図書館, 誕生日, 一生懸命, 人々)',
    wordMsgs[0].includes('としょかん') && wordMsgs[1].includes('たんじょうび') && wordMsgs[2].includes('いっしょうけんめい') && wordMsgs[3].includes('ひとびと'), wordMsgs.join(' | '));
  check('size check still passes with words', await verifyOk());
  // text of the example without its furigana (<rt>)
  const panelWord = await evaluate(`[...document.querySelectorAll('.ex-card')].map((c) => {
    const ja = c.querySelector('.ex-ja').cloneNode(true);
    ja.querySelectorAll('rt').forEach((r) => r.remove());
    return ja.textContent.includes(c.querySelector('.ex-card-head').textContent.split(' ')[2]);
  }).join()`);
  check('examples for the word cards use the whole word', !panelWord.includes('false'), panelWord);
  await shot('5-three-kanji-words.png');
  await regenerated(() => setPair(1, '図・書・館'));
  check('separated three kanji are shown as single kanji', (await evaluate("document.querySelector('#pair1-msg').textContent")).startsWith('図・書・館'), await evaluate("document.querySelector('#pair1-msg').textContent"));

  // 8. furigana switch
  check('furigana are on by default', await evaluate("document.querySelector('#opt-furigana').checked && document.querySelectorAll('#example-cards rt').length > 0"));
  await regenerated(() => click('#opt-furigana'));
  check('turning furigana off updates the worksheet and the example list', await evaluate("!document.querySelector('#opt-furigana').checked && document.querySelectorAll('#example-cards rt').length === 0"));
  await shot('6-furigana-off.png');

  // 8b. show / hide the example sentences and the translations on the worksheet
  const shown = () => evaluate("[document.querySelectorAll('#example-cards .ex-ja').length, document.querySelectorAll('#example-cards .ex-en').length].join()");
  const pixels = () => evaluate("document.querySelector('#canvas').toDataURL()");
  const japanese = () => evaluate("[...document.querySelectorAll('#example-cards .ex-ja')].map((p) => p.textContent).join('|')");
  const fullPage = await pixels();
  const fullJa = await japanese();
  await regenerated(() => click('#opt-show-translation'));
  check('turning Translation off removes the translations only', (await shown()) === '8,0' && (await pixels()) !== fullPage, await shown());
  check('…and keeps the same example sentences', (await japanese()) === fullJa);
  await shot('6b-no-translation.png');
  await regenerated(() => click('#opt-show-sentence'));
  check('turning both off removes all example text', (await shown()) === '0,0' && await verifyOk(), await shown());
  await shot('6c-no-examples.png');
  await regenerated(() => click('#opt-show-translation'));
  check('turning Example sentences off removes the sentences only', (await shown()) === '0,8' && await verifyOk(), await shown());
  await shot('6d-no-sentence.png');
  await page.send('Page.reload');
  await waitFor(ready, 60000);
  check('the show / hide choice is kept after a reload', (await shown()) === '0,8', await shown());
  await regenerated(() => click('#opt-show-sentence'));
  check('turning them back on restores the worksheet', (await shown()) === '8,8' && (await pixels()) === fullPage, await shown());

  // 9. checkmarks: settings, independent ticks, saved between sessions
  check('checkmark settings default to sentences + translations', await evaluate("document.querySelector('#opt-check-sentence').checked && document.querySelector('#opt-check-translation').checked"));
  const tickCount = () => evaluate("[document.querySelectorAll('[data-action=tick][data-which=s]').length, document.querySelectorAll('[data-action=tick][data-which=t]').length].join()");
  check('each example has a sentence and a translation checkbox', (await tickCount()) === '8,8', await tickCount());
  await regenerated(() => click('#opt-check-translation'));
  check('translation checkmarks can be turned off on their own', (await tickCount()) === '8,0', await tickCount());
  await regenerated(() => click('.ex-card:nth-child(2) [data-action=tick][data-which=s]'));
  const tickedId = await evaluate("document.querySelector('.ex-card:nth-child(2) [data-action=tick][data-which=s]').dataset.id");
  check('ticking an example is saved', await evaluate(`JSON.parse(localStorage.getItem('kanji-worksheet-ticks-v1'))[${JSON.stringify(tickedId)}].s === true`), tickedId);
  check('size check passes with tick boxes', await verifyOk());
  await shot('7-checkmarks.png');

  // 10. my sentences: create with suggested furigana, choose for an example, edit, delete
  await click('#new-sentence');
  await setValue('#ed-ja', '図書館で 本を 読みます。');
  await click('#ed-suggest');
  await waitFor("document.querySelector('#ed-ja').value.includes('[')");
  const suggested = await evaluate("document.querySelector('#ed-ja').value");
  check('suggest furigana fills in readings', suggested.includes('図書館[としょかん]') && suggested.includes('本[ほん]') && suggested.includes('読[よ]'), suggested);
  check('editor preview shows ruby', await evaluate("document.querySelectorAll('#ed-preview rt').length >= 3"));
  await click('#ed-save');
  check('saving without a translation is refused', await evaluate("document.querySelector('#ed-en-msg').textContent.includes('translation') && !document.querySelector('#editor').hidden"));
  await setValue('#ed-ja', '図書館[としょかん で 本を');
  await click('#ed-save');
  check('a broken furigana bracket is reported', await evaluate("document.querySelector('#ed-ja-msg').textContent.includes('closing')"), await evaluate("document.querySelector('#ed-ja-msg').textContent"));
  await setValue('#ed-ja', suggested);
  await setValue('#ed-en', 'I read books at the library.');
  await regenerated(() => click('#ed-save'));
  await waitFor("document.querySelector('#editor').hidden && document.querySelectorAll('#my-list li').length === 1");
  check('a sentence is saved to My sentences', true, await evaluate("document.querySelector('#my-list li').innerText.replace(/\\s+/g, ' ')"));
  const myId = await evaluate("document.querySelector('#my-list li').dataset.id");
  const offered = await evaluate(`[...document.querySelectorAll('.ex-card:nth-child(1) select option')].map((o) => o.value).includes(${JSON.stringify(myId)})`);
  check('the sentence is offered for the card with its kanji', offered);
  const notOffered = await evaluate(`![...document.querySelectorAll('.ex-card:nth-child(2) select option')].some((o) => o.value === ${JSON.stringify(myId)})`);
  check('…and not for cards without them', notOffered);
  await regenerated(() => choose('.ex-card:nth-child(1) .ex-item:nth-of-type(2) select', myId));
  const used = await evaluate("document.querySelector('.ex-card:nth-child(1) .ex-item:nth-of-type(2) .ex-en').textContent");
  check('choosing it puts it on the worksheet', used === 'I read books at the library.', used);
  check('size check passes with my sentence', await verifyOk());
  await shot('8-my-sentence.png');
  await click(`#my-list li[data-id="${myId}"] [data-action=my-edit]`);
  check('edit opens the sentence', await evaluate("!document.querySelector('#editor').hidden && document.querySelector('#ed-ja').value.includes('図書館[としょかん]')"));
  await setValue('#ed-en', 'I read a book in the library.');
  await regenerated(() => click('#ed-save'));
  check('edits update the worksheet', (await evaluate("document.querySelector('.ex-card:nth-child(1) .ex-item:nth-of-type(2) .ex-en').textContent")) === 'I read a book in the library.');

  // 11. settings, sentences and ticks survive a reload
  await page.send('Page.reload');
  await waitFor(ready, 60000);
  const after = await evaluate(`[document.querySelector('#opt-furigana').checked, document.querySelector('#opt-check-translation').checked,
    document.querySelectorAll('#my-list li').length, document.querySelector('.ex-card:nth-child(1) .ex-item:nth-of-type(2) .ex-en').textContent,
    !!document.querySelector('.ex-card:nth-child(2) [data-action=tick][data-which=s]:checked'), document.querySelector('#pair1').value].join('|')`);
  check('settings, my sentences, choices and ticks are kept after a reload', after === 'false|false|1|I read a book in the library.|true|図・書・館', after);

  // 12. edit a copy of an automatic example
  await click('.ex-card:nth-child(3) [data-action=copy]');
  const copy = await evaluate("document.querySelector('#ed-ja').value");
  check('“Edit a copy” opens the example with its furigana', !(await evaluate("document.querySelector('#editor').hidden")) && /\[[ぁ-ゖ]+\]/u.test(copy), copy);
  await click('#ed-cancel');

  // 13. delete (asks once more in place)
  await click(`#my-list li[data-id="${myId}"] [data-action=my-delete]`);
  check('delete asks for confirmation', (await evaluate("document.querySelectorAll('#my-list li').length")) === 1 && (await evaluate(`document.querySelector('#my-list li[data-id="${myId}"] [data-action=my-delete]').textContent`)) === 'Confirm delete');
  await regenerated(() => click(`#my-list li[data-id="${myId}"] [data-action=my-delete]`));
  check('deleting removes the sentence and the worksheet goes back to an automatic example',
    (await evaluate("document.querySelectorAll('#my-list li').length")) === 0
    && (await evaluate("document.querySelector('.ex-card:nth-child(1) .ex-item:nth-of-type(2) select').value")) === ''
    && (await evaluate("document.querySelector('.ex-card:nth-child(1) .ex-item:nth-of-type(2) .ex-en').textContent")) !== 'I read a book in the library.');

  // 14. restore defaults and download once more
  await regenerated(async () => { await click('#opt-furigana'); await click('#opt-check-translation'); });
  check('defaults restored; size check passes', await verifyOk() && await evaluate("document.querySelector('#opt-furigana').checked"));
  fs.rmSync(path.join(DOWNLOADS), { recursive: true, force: true });
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  await evaluate("document.querySelector('#download').click()");
  let file2 = null;
  for (let i = 0; i < 100 && !file2; i++) {
    await sleep(100);
    file2 = fs.readdirSync(DOWNLOADS).find((f) => f.endsWith('.pdf'));
  }
  check('download with the new features produces a PDF', !!file2, file2 || 'none');
  if (file2) fs.copyFileSync(path.join(DOWNLOADS, file2), path.join(OUT, 'downloaded-features.pdf'));
  await shot('9-final.png');

  check('no console errors or exceptions', problems.length === 0, problems.join(' || '));
  await browser.send('Browser.close').catch(() => {});
} catch (err) {
  check('UI test run', false, err.stack || String(err));
} finally {
  chrome.kill();
  server.kill();
  await sleep(300);
  fs.rmSync(profile, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} UI checks passed; screenshots in ${OUT}`);
  exitCode = failed ? 1 : 0;
}
process.exit(exitCode);
