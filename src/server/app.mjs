// HTTP API and static files. Created by a factory so tests can run the app
// against stub services without opening a port.
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { hasKanji, isKana, isKanji, toHiragana } from "../shared/kana.mjs";
import { FORMATS, TIMING } from "../shared/style.mjs";
import { DEFAULT_OPTIONS, MAX_MEANING_LENGTH, MAX_VIDEO_CHARS, normalizeSpec, SpecError, spokenReading } from "../shared/scene.mjs";
import { MAX_LOOKUP_KANJI } from "./kanji-service.mjs";
import { TtsError, VOICES } from "./tts.mjs";
import { CATEGORIES, DescriptionError, MAX_EXAMPLES, SECTION_IDS } from "./description/service.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAX_QUERY_LENGTH = 200;
const MAX_SPEECH_LENGTH = 40;
const SPEECH_TEXT = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆、。！？]+$/u;

// The worksheet generator is a self-contained static app; only these parts are public.
const WORKSHEETS_DIR = path.join(ROOT, "Kanji_worksheets_generator");
const WORKSHEET_FOLDERS = ["css", "js", "vendor", "fonts", "data"];

class BadRequest extends Error {}

function param(req, name, max = MAX_QUERY_LENGTH) {
  const value = String(req.query[name] ?? "").trim();
  if (!value) throw new BadRequest(`Missing "${name}".`);
  if (value.length > max) throw new BadRequest(`"${name}" is too long.`);
  return value;
}

function checkSpeech(text) {
  const clean = String(text ?? "").trim();
  if (!clean) throw new BadRequest("Pronunciation text is empty.");
  if (clean.length > MAX_SPEECH_LENGTH) throw new BadRequest("Pronunciation text is too long.");
  if (!SPEECH_TEXT.test(clean)) throw new BadRequest("Pronunciation text must be Japanese (kana or kanji).");
  return clean;
}

/**
 * @param {object} deps
 * @param {object} deps.kanji     kanji service
 * @param {object} deps.tts       TTS service
 * @param {object} deps.exporter  video exporter
 * @param {object} [deps.descriptions]  description service (null when its data is not built)
 * @param {object} [deps.meta]    data source information for /api/health
 */
export function createApp({ kanji, tts, exporter, descriptions = null, meta = {} }) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "no-referrer");
    next();
  });

  const api = express.Router();
  // Parsed inside the router so malformed JSON reaches the JSON error handler below.
  api.use(express.json({ limit: "32kb" }));

  api.get("/health", (req, res) => res.json({ ok: true, data: meta }));

  api.get("/config", (req, res) => {
    res.json({
      formats: FORMATS,
      voices: Object.fromEntries(Object.entries(VOICES).map(([k, v]) => [k, v.label])),
      speeds: Object.keys(TIMING.speeds),
      defaults: DEFAULT_OPTIONS,
      limits: { lookupKanji: MAX_LOOKUP_KANJI, videoChars: MAX_VIDEO_CHARS, meaning: MAX_MEANING_LENGTH, speech: MAX_SPEECH_LENGTH },
    });
  });

  api.get("/lookup", (req, res) => {
    const q = param(req, "q");
    if (!hasKanji(q)) throw new BadRequest("Enter at least one kanji (e.g. 明 or 日本語).");
    res.json(kanji.lookup(q));
  });

  api.get("/word", (req, res) => {
    const text = param(req, "text", 20);
    const chars = [...text];
    if (!chars.some(isKanji)) throw new BadRequest("The word must contain at least one kanji.");
    if (!chars.every((c) => isKanji(c) || isKana(c))) throw new BadRequest("Use only kanji and kana.");
    const info = kanji.wordInfo(text);
    if ([...info.text].length > MAX_VIDEO_CHARS) throw new BadRequest(`Videos support up to ${MAX_VIDEO_CHARS} characters.`);
    res.json(info);
  });

  api.get("/speech-text", (req, res) => {
    const text = param(req, "text", 20);
    const reading = toHiragana(param(req, "reading", 60));
    const suffix = String(req.query.suffix ?? "").trim();
    if (suffix && !/^[ぁ-ゖー]{1,3}$/.test(suffix)) throw new BadRequest("Invalid suffix.");
    res.json({ speech: kanji.speechText(text, suffix, reading) });
  });

  api.get("/strokes", (req, res) => {
    const chars = [...param(req, "chars", 20)].filter((c) => isKanji(c) || isKana(c));
    res.set("Cache-Control", "public, max-age=86400");
    res.json(kanji.strokes(chars.join("")));
  });

  api.get("/tts", async (req, res) => {
    const text = checkSpeech(req.query.text);
    const voice = String(req.query.voice ?? "female");
    if (!VOICES[voice]) throw new BadRequest("Unknown voice.");
    const clip = await tts.speak(text, voice);
    res.set("X-Audio-Duration", clip.duration.toFixed(4));
    res.set("Cache-Control", "private, max-age=86400");
    res.type("audio/wav").sendFile(clip.file);
  });

  api.post("/export", (req, res) => {
    const spec = normalizeSpec(req.body?.spec);
    const reading = spokenReading(spec);
    const speech = req.body?.speech
      ? checkSpeech(req.body.speech)
      : kanji.speechText(spec.text, spec.suffix, reading.slice(0, reading.length - spec.suffix.length));
    const job = exporter.start(spec, speech);
    res.status(202).json(exporter.publicView(job));
  });

  api.get("/description", (req, res) => {
    if (!descriptions) {
      return res.status(503).json({ error: 'The description data is missing. Run "npm run setup" once, then restart the app.' });
    }
    const word = param(req, "word", 20);
    const category = String(req.query.category ?? "");
    if (category && !Object.hasOwn(CATEGORIES, category)) throw new BadRequest("Unknown word type.");
    const examples = Number(req.query.examples ?? 2);
    if (!Number.isInteger(examples) || examples < 2 || examples > MAX_EXAMPLES) throw new BadRequest(`Choose 2–${MAX_EXAMPLES} example sentences.`);
    // Section versions, e.g. variants=examples:2,usage:1
    const variants = {};
    for (const part of String(req.query.variants ?? "").split(",").filter(Boolean)) {
      const [id, n] = part.split(":");
      if (!SECTION_IDS.includes(id) || !/^\d{1,4}$/.test(n ?? "")) throw new BadRequest("Invalid section version.");
      variants[id] = Number(n);
    }
    res.json(descriptions.describe({ word, category, reading: String(req.query.reading ?? "").slice(0, 60), variants, examples }));
  });

  api.get("/export/:id", (req, res) => {
    const job = exporter.get(req.params.id);
    if (!job) return res.status(404).json({ error: "Export not found." });
    res.json(exporter.publicView(job));
  });

  api.get("/export/:id/download", (req, res) => {
    const job = exporter.get(req.params.id);
    if (!job || job.status !== "done") return res.status(404).json({ error: "Export not found or not finished." });
    res.download(job.file, job.filename);
  });

  api.use((req, res) => res.status(404).json({ error: "Not found." }));

  // Errors → JSON with a readable message.
  api.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof BadRequest || err instanceof SpecError) return res.status(400).json({ error: err.message });
    if (err instanceof DescriptionError) return res.status(404).json({ error: err.message, suggestions: err.suggestions });
    if (err instanceof TtsError) return res.status(502).json({ error: err.message });
    if (err?.type === "entity.parse.failed" || err?.type === "entity.too.large") {
      return res.status(400).json({ error: "Invalid request body." });
    }
    console.error(err);
    res.status(500).json({ error: "Something went wrong on the server." });
  });

  app.use("/api", api);
  app.use("/shared", express.static(path.join(ROOT, "src/shared"), { index: false }));
  app.use("/fonts", express.static(path.join(ROOT, "resources/fonts"), { index: false, maxAge: "7d" }));
  for (const folder of WORKSHEET_FOLDERS) {
    app.use(`/worksheets/${folder}`, express.static(path.join(WORKSHEETS_DIR, folder), { index: false, fallthrough: false }));
  }
  app.get("/worksheets/", (req, res) => res.sendFile(path.join(WORKSHEETS_DIR, "index.html")));
  app.use(express.static(path.join(ROOT, "src/web")));
  // Static-file errors (missing worksheet file, bad path) without a stack trace.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    res.status(err.status ?? 500).type("text").send(err.status === 404 ? "Not found" : "Error");
  });
  return app;
}
