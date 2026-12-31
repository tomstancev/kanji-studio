// `npm run test:ui` — drives the real app in headless Chromium: all four tabs,
// both themes, three screen sizes. Needs `npm run setup` and Chromium/Chrome.
//   node scripts/ui-test.mjs [folder for screenshots]
// Works on a temporary data folder, so data/exports is never touched.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA_DIR, ROOT } from "./sources.mjs";

const PORT = 8790 + Math.floor(Math.random() * 100);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kanji-ui-"));
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const dataDir = path.join(tmp, "data");
const downloads = path.join(tmp, "downloads");
fs.mkdirSync(dataDir);
fs.mkdirSync(downloads);
for (const f of ["kanji.db", "descriptions.db"]) fs.symlinkSync(path.join(DATA_DIR, f), path.join(dataDir, f));
if (fs.existsSync(path.join(DATA_DIR, "tts-cache"))) fs.cpSync(path.join(DATA_DIR, "tts-cache"), path.join(dataDir, "tts-cache"), { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

const browserPath = process.env.CHROME ?? ["/usr/bin/chromium", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"].find((f) => fs.existsSync(f));
if (!browserPath) throw new Error("Chromium or Chrome was not found. Set CHROME=/path/to/chrome.");
const server = spawn(process.execPath, ["src/server/index.mjs"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: dataDir }, stdio: ["ignore", "ignore", "inherit"] });
const chrome = spawn(browserPath, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "--autoplay-policy=no-user-gesture-required", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((resolve, reject) => {
  let log = "";
  chrome.stderr.on("data", (d) => {
    log += d;
    const m = log.match(/DevTools listening on (ws:\S+)/);
    if (m) resolve(m[1]);
  });
  chrome.on("exit", () => reject(new Error(`Browser did not start: ${log}`)));
});

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = reject)));
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (!msg.id) return listeners.forEach((fn) => fn(msg));
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  };
  return {
    on: (fn) => listeners.push(fn),
    send: (method, params = {}) => new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    }),
  };
}

try {
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const browser = await connect(wsUrl);
  await browser.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await browser.send("Browser.grantPermissions", { origin: BASE, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  const targets = await (await fetch(`http://${new URL(wsUrl).host}/json/list`)).json();
  const page = await connect(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  const problems = [];
  page.on((m) => {
    if (m.method === "Runtime.exceptionThrown") problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) problems.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error") problems.push(`${m.params.entry.text} ${m.params.entry.url ?? ""}`);
  });
  for (const d of ["Runtime", "Log", "Page"]) await page.send(`${d}.enable`);
  const size = (width, height) => page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const run = async (expression) => {
    const r = await page.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression, what, timeout = 45000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await run(expression)) return;
      await sleep(60);
    }
    throw new Error(`Timed out waiting for: ${what}`);
  };
  const shot = async (name) => {
    if (!shots) return;
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, "base64"));
  };
  const tab = (name) => run(`document.querySelector('#tab-${name}').click()`);
  const text = (sel) => run(`document.querySelector(${JSON.stringify(sel)}).textContent`);
  const FRAME = "document.querySelector('#worksheets-frame').contentDocument";
  const TABS = ["learn", "video", "worksheets", "descriptions"];

  // ---- navigation
  await size(1440, 950);
  await page.send("Page.navigate", { url: BASE });
  await until("document.readyState === 'complete' && !document.querySelector('#view-learn').hidden", "the start page");
  check("four tabs, Learn first", (await run("[...document.querySelectorAll('.tab')].map((t) => t.dataset.view).join()")) === TABS.join());
  check("White is the default theme", (await run("document.documentElement.dataset.theme")) === "light");
  check("worksheet app is not loaded before it is needed", (await run("document.querySelector('#worksheets-frame').getAttribute('src')")) === null);

  // ---- Learn
  await run("document.querySelector('[data-example=\"明\"]').click()");
  await until("document.querySelectorAll('.kanji-card').length === 1", "a kanji card");
  check("Learn: readings, vocabulary and sentences", await run("document.querySelectorAll('.reading').length > 3 && document.querySelectorAll('.vocab li').length > 3 && document.querySelectorAll('.sentences li').length > 1"));
  await shot("learn");

  // ---- Video
  await run("[...document.querySelectorAll('.card-actions .btn')][0].click()");
  await until("!document.querySelector('#export-btn').disabled && document.querySelector('#player-message').hidden", "the video preview");
  check("Video: opens from a kanji card with a preview", (await run("location.hash")) === "#video");
  check("Video: both checkboxes on by default", await run("document.querySelector('#opt-furigana').checked && document.querySelector('#opt-meaning').checked"));
  await run("document.querySelector('#play-btn').click()");
  await until("Number(document.querySelector('#scrubber').value) > 0", "playback");
  check("Video: preview plays", true, await text("#time"));
  await shot("video");
  await run("document.querySelector('#export-btn').click()");
  await until("!document.querySelector('#download-link').hidden || document.querySelector('#export-status').classList.contains('error')", "the MP4 export", 90000);
  for (let i = 0; i < 50 && !fs.readdirSync(downloads).some((f) => f.endsWith(".mp4")); i++) await sleep(100);
  const mp4 = fs.readdirSync(downloads).find((f) => f.endsWith(".mp4"));
  check("Video: MP4 exports and downloads", Boolean(mp4), mp4 ?? (await text("#export-status")));

  // ---- Worksheets
  await tab("worksheets");
  await until(`${FRAME}?.querySelector('#status')?.textContent.startsWith('Showing the exported PDF')`, "the worksheet");
  check("Worksheets: PDF made and size check passed", (await run(`${FRAME}.querySelector('#verify').textContent`)).includes("224 writing cells"));
  check("Worksheets: own header hidden inside the Studio", await run(`getComputedStyle(${FRAME}.querySelector('.topbar')).display === 'none'`));
  await run(`(() => { const d = ${FRAME}; const i = d.querySelector('#pair1'); i.value = '図書館'; i.dispatchEvent(new d.defaultView.InputEvent('input', { bubbles: true })); d.querySelector('input[name=level][value=i]').click(); })()`);
  await until(`${FRAME}.querySelector('#pair1-msg').textContent.includes('としょかん') && ${FRAME}.querySelector('#status').textContent.includes('Intermediate')`, "a changed worksheet");
  check("Worksheets: words and difficulty can be changed", true);
  await run(`${FRAME}.querySelector('#new-sentence').click()`);
  await run(`(() => { const d = ${FRAME}; d.querySelector('#ed-ja').value = '図書館で本を読みます。'; d.querySelector('#ed-suggest').click(); })()`);
  await until(`${FRAME}.querySelector('#ed-ja').value.includes('[')`, "suggested furigana");
  await run(`(() => { const d = ${FRAME}; d.querySelector('#ed-en').value = 'I read books in the library.'; d.querySelector('#ed-save').click(); })()`);
  await until(`${FRAME}.querySelectorAll('#my-list li').length === 1`, "a saved sentence");
  check("Worksheets: own sentence saved with furigana", true, await run(`${FRAME}.querySelector('#my-list .my-ja').textContent`));
  await until(`!${FRAME}.querySelector('#download').disabled && ${FRAME}.querySelector('#status').textContent.startsWith('Showing')`, "the finished worksheet");
  await run(`${FRAME}.querySelector('#download').click()`);
  for (let i = 0; i < 50 && !fs.readdirSync(downloads).some((f) => f.endsWith(".pdf")); i++) await sleep(100);
  check("Worksheets: PDF downloads", fs.readdirSync(downloads).some((f) => f.endsWith(".pdf")), fs.readdirSync(downloads).find((f) => f.endsWith(".pdf")));
  await sleep(300);
  await shot("worksheets");

  // ---- Descriptions
  const area = (id) => `document.querySelector('#desc-text-${id}')`;
  const generate = async (word) => {
    await run(`(() => { document.querySelector('#desc-input').value = '${word}'; document.querySelector('#desc-form').requestSubmit(); })()`);
    await until(`document.querySelector('#desc-status').textContent.startsWith('${word}') && !document.querySelector('#desc-regenerate').disabled`, `a description of ${word}`);
  };
  const press = async (js) => {
    await run(js);
    await sleep(50);
    await until("!document.querySelector('#desc-regenerate').disabled", "regeneration");
  };
  const regen = (id) => press(`document.querySelector('[data-section="${id}"] .btn').click()`);
  await tab("descriptions");
  await generate("暗い");
  const reference = fs.readFileSync(path.join(ROOT, "ideal_description_ex.txt"), "utf8").trim().replace("Dog familiaris)", "Dog").replace(" (or other hashtags)", "");
  check("Descriptions: 暗い matches the reference text", (await text("#desc-final")) === reference);
  await shot("descriptions");
  for (const [word, type] of [["静か", "na"], ["図書館", "noun"], ["食べる", "verb"], ["必ず", "adv"], ["勉強する", "verb"]]) {
    await generate(word);
    const all = await text("#desc-final");
    const parts = ["📚 Examples:", "Kanji explanation:", "Kanji structure:", "Common usage:", "#LearnJapanese"];
    check(`Descriptions: ${word} has every section`, (await run("document.querySelector('#desc-category').value")) === type && parts.every((p) => all.includes(p)) && all.includes(type === "verb" ? "Conjugation (" : "Grammar (") && all.includes("Position in a sentence:") === (type === "adv"));
  }
  await run(`(() => { const a = ${area("header")}; a.value += '\\nMY EDIT'; a.dispatchEvent(new Event('input')); })()`);
  check("Descriptions: edits reach the final text", (await text("#desc-final")).includes("MY EDIT"));
  let before = await run(`[${area("examples")}.value, ${area("usage")}.value]`);
  await regen("examples");
  let after = await run(`[${area("examples")}.value, ${area("usage")}.value]`);
  check("Descriptions: regenerating examples keeps the other sections", before[0] !== after[0] && before[1] === after[1] && (await text("#desc-final")).includes("MY EDIT"));
  for (const id of ["explanation", "structure", "usage", "grammar", "hashtags"]) {
    before = await run(`${area(id)}.value`);
    await regen(id);
    check(`Descriptions: ${id} can be regenerated`, before !== (await run(`${area(id)}.value`)));
  }
  before = await text("#desc-final");
  await press("document.querySelector('#desc-regenerate').click()");
  check("Descriptions: regenerate all", before !== (await text("#desc-final")) && !(await text("#desc-final")).includes("MY EDIT"));
  await run("document.querySelector('#desc-undo').click()");
  check("Descriptions: undo restores the edited text", before === (await text("#desc-final")));
  await press("(() => { const c = document.querySelector('#desc-count'); c.value = '4'; c.dispatchEvent(new Event('change')); })()");
  check("Descriptions: number of examples", (await run(`${area("examples")}.value.match(/^\\d\\) /gm).length`)) === 4);
  await run(`document.querySelector('[data-section="grammar"] input').click()`);
  check("Descriptions: conjugation can be left out", !(await text("#desc-final")).includes("Conjugation ("));
  await run(`(() => { const a = ${area("usage")}; a.value = ''; a.dispatchEvent(new Event('input')); })()`);
  check("Descriptions: warns when a required section is empty", await run("!document.querySelector('[data-section=\"usage\"] .desc-warning').hidden"));
  await regen("usage");
  await run("document.querySelector('#desc-copy').click()");
  await until("document.querySelector('#desc-copy-status').textContent !== ''", "the copy message");
  await page.send("Page.bringToFront");
  check("Descriptions: copy to clipboard", (await run("navigator.clipboard.readText()")).replace(/\r/g, "") === (await text("#desc-final")), await text("#desc-copy-status"));
  await run("window.__saved = null; HTMLAnchorElement.prototype.click = function () { window.__saved = this.download; }; document.querySelector('#desc-save').click()");
  check("Descriptions: save as a text file", (await run("window.__saved")) === "勉強する_description.txt");
  await generate("勉強");
  await press("(() => { const c = document.querySelector('#desc-category'); c.value = 'verb'; c.dispatchEvent(new Event('change')); })()");
  check("Descriptions: word type can be changed", (await text("#desc-final")).startsWith("Verb (動詞)"));
  const saved = await text("#desc-final");
  const seen = problems.length;
  await run("(() => { document.querySelector('#desc-input').value = '遅'; document.querySelector('#desc-form').requestSubmit(); })()");
  await until("document.querySelector('#desc-status').classList.contains('error') && document.querySelectorAll('#desc-suggestions button').length", "suggestions");
  problems.splice(seen); // the 404 answer is expected here
  check("Descriptions: unknown word explains itself and suggests words", true, await text("#desc-suggestions"));
  await page.send("Page.reload");
  await until("document.readyState === 'complete' && !document.querySelector('#desc-result').hidden", "the restored draft");
  check("Descriptions: draft survives a reload", saved === (await text("#desc-final")));

  // ---- keyboard, theme, layout
  await run("document.querySelector('#tab-descriptions').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))");
  check("arrow keys wrap around the tabs", (await run("location.hash")) === "#learn");
  await tab("worksheets");
  await until(`${FRAME}?.querySelector('#status')?.textContent.startsWith('Showing')`, "the worksheet again");
  check("Worksheets: settings survive a reload", (await run(`${FRAME}.querySelector('#pair1').value`)) === "図書館");
  for (const theme of ["dark", "light"]) {
    await run(`document.querySelector('[data-theme-choice="${theme}"]').click()`);
    await sleep(80);
    const colours = await run(`[getComputedStyle(document.querySelector('.panel')).backgroundColor, getComputedStyle(${FRAME}.querySelector('.panel')).backgroundColor]`);
    check(`${theme} theme reaches the worksheet tab`, colours[0] === colours[1], colours.join(" / "));
    if (theme === "dark") {
      await shot("worksheets-dark");
      await tab("descriptions");
      await shot("descriptions-dark");
      await tab("worksheets");
    }
  }
  await run("document.querySelector('#lookup-input').value = '明'; document.querySelector('#lookup-form').requestSubmit()");
  for (const [width, height] of [[1440, 950], [1024, 768], [768, 1024], [390, 844], [340, 700]]) {
    await size(width, height);
    for (const name of TABS) {
      await tab(name);
      await sleep(name === "worksheets" ? 450 : 120);
      const wide = await run("document.documentElement.scrollWidth - document.documentElement.clientWidth");
      const inner = name === "worksheets" ? await run(`${FRAME}.documentElement.scrollWidth - ${FRAME}.documentElement.clientWidth`) : 0;
      check(`${name} fits ${width}px`, wide <= 0 && inner <= 0, wide > 0 || inner > 0 ? `overflow ${wide}/${inner}` : "");
      if (width === 390 || width === 768) await shot(`${name}-${width}`);
      if (name === "worksheets") {
        const canvas = await run(`${FRAME}.querySelector('#canvas').clientWidth`);
        const sheet = await run(`${FRAME}.querySelector('#sheet').clientWidth`);
        check(`worksheet preview fills its pane at ${width}px`, canvas > sheet * 0.85, `${canvas} of ${sheet}`);
        if (width <= 860) {
          const [frame, content] = await run(`[document.querySelector('#worksheets-frame').clientHeight, ${FRAME}.body.scrollHeight]`);
          check(`worksheet frame shows everything at ${width}px`, Math.abs(frame - content) <= 2, `${frame} / ${content}`);
        }
      }
    }
  }
  check("no errors in the browser console", problems.length === 0, problems.join(" | "));
} catch (err) {
  check("test run completed", false, err.stack);
} finally {
  server.kill();
  const gone = new Promise((r) => chrome.once("exit", r));
  chrome.kill();
  await gone;
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `\n${failed} check(s) failed.` : "\nAll UI checks passed.");
process.exit(failed ? 1 : 0);
