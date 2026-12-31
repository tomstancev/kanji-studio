// HTTP API smoke tests: the real app with the real kanji data, a stand-in
// TTS (no network) and a stand-in exporter.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createApp } from "../src/server/app.mjs";
import { kanjiService, NEEDS_DB, NEEDS_FFMPEG, stubTts, tempDir } from "./helpers.mjs";

describe("HTTP API", { skip: NEEDS_DB || NEEDS_FFMPEG }, () => {
  let server;
  let base;
  const started = [];

  before(async () => {
    const kanji = await kanjiService();
    const tts = stubTts(tempDir());
    const exporter = {
      start(spec, speech) {
        const job = { id: "job-1", spec, speech, status: "queued", progress: 0 };
        started.push(job);
        return job;
      },
      get: (id) => started.find((j) => j.id === id) ?? null,
      publicView: ({ id, status, progress }) => ({ id, status, progress }),
    };
    server = createApp({ kanji, tts, exporter }).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => {
    server?.closeAllConnections();
    server?.close();
  });

  const get = (path) => fetch(base + path);
  const getJson = async (path) => {
    const res = await get(path);
    return { status: res.status, body: await res.json() };
  };

  test("GET /api/lookup returns kanji details", async () => {
    const { status, body } = await getJson(`/api/lookup?q=${encodeURIComponent("明")}`);
    assert.equal(status, 200);
    assert.equal(body.kanji[0].char, "明");
  });

  test("GET /api/lookup explains bad input", async () => {
    let r = await getJson("/api/lookup?q=abc");
    assert.equal(r.status, 400);
    assert.match(r.body.error, /kanji/);
    r = await getJson("/api/lookup");
    assert.equal(r.status, 400);
    r = await getJson(`/api/lookup?q=${"明".repeat(201)}`);
    assert.equal(r.status, 400);
  });

  test("GET /api/word and /api/strokes", async () => {
    let r = await getJson(`/api/word?text=${encodeURIComponent("明るい")}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.candidates[0].reading, "あかるい");
    r = await getJson(`/api/word?text=hello`);
    assert.equal(r.status, 400);
    r = await getJson(`/api/strokes?chars=${encodeURIComponent("女")}`);
    assert.equal(r.body["女"].length, 3);
  });

  test("GET /api/speech-text", async () => {
    const r = await getJson(`/api/speech-text?text=${encodeURIComponent("明日")}&reading=${encodeURIComponent("あした")}`);
    assert.deepEqual(r.body, { speech: "あした" });
  });

  test("GET /api/tts returns WAV audio with its duration", async () => {
    const res = await get(`/api/tts?text=${encodeURIComponent("あめ")}&voice=female`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "audio/wav");
    assert.equal(Number(res.headers.get("x-audio-duration")), 0.5);
    assert.ok((await res.arrayBuffer()).byteLength > 1000);
    assert.equal((await get(`/api/tts?text=${encodeURIComponent("<b>")}`)).status, 400);
    assert.equal((await get(`/api/tts?text=${encodeURIComponent("あめ")}&voice=robot`)).status, 400);
  });

  test("POST /api/export validates and queues the video", async () => {
    const post = (body) =>
      fetch(`${base}/api/export`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    let res = await post({ spec: { text: "abc" } });
    assert.equal(res.status, 400);
    res = await fetch(`${base}/api/export`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{oops" });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "Invalid request body." });

    res = await post({
      spec: {
        text: "明日",
        segments: [{ text: "明日", reading: "あした" }],
        meaning: "tomorrow",
        options: { format: "horizontal", showFurigana: false },
      },
    });
    assert.equal(res.status, 202);
    const job = started.at(-1);
    assert.equal(job.speech, "あした", "ambiguous word → kana pronunciation");
    assert.equal(job.spec.options.format, "horizontal");
    assert.equal(job.spec.options.showFurigana, false);
    assert.equal(job.spec.options.showMeaning, true);

    const status = await getJson(`/api/export/${job.id}`);
    assert.equal(status.body.status, "queued");
    assert.equal((await get("/api/export/nope")).status, 404);
    assert.equal((await get(`/api/export/${job.id}/download`)).status, 404, "not finished yet");
  });

  test("serves the web app, shared modules and fonts", async () => {
    let res = await get("/");
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Kanji Studio/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    res = await get("/shared/renderer.mjs");
    assert.match(res.headers.get("content-type"), /javascript/);
    await res.body.cancel();
    res = await get("/fonts/NotoSansJP-VF.ttf");
    assert.equal(res.status, 200);
    await res.body.cancel();
    res = await get("/api/nothing");
    assert.equal(res.status, 404);
    await res.body.cancel();
  });
});
