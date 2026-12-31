// Shared helpers for the test suite.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DB_FILE = path.join(ROOT, "data", "kanji.db");

/** Reason to skip tests that need the built database (false when it exists). */
export const NEEDS_DB = fs.existsSync(DB_FILE) ? false : "data/kanji.db is missing — run `npm run setup` first";

export const HAS_FFMPEG = spawnSync("ffmpeg", ["-hide_banner", "-version"]).status === 0;
export const NEEDS_FFMPEG = HAS_FFMPEG ? false : "ffmpeg is not installed";

let service = null;
let database = null;

/** Lazily opened kanji service over the real database. */
export async function kanjiService() {
  if (!service) {
    const { openDatabase } = await import("../src/server/db.mjs");
    const { createKanjiService } = await import("../src/server/kanji-service.mjs");
    database = openDatabase(DB_FILE);
    service = createKanjiService(database);
  }
  return service;
}

export function tempDir(prefix = "kanji-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** A short tone as a mono 24 kHz WAV, standing in for a pronunciation clip. */
export function makeToneWav(file, seconds = 0.5) {
  const r = spawnSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`,
    "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", file,
  ]);
  if (r.status !== 0) throw new Error(`ffmpeg could not create ${file}`);
  return file;
}

/** TTS stand-in: no network, returns a tone of `seconds`. */
export function stubTts(dir, seconds = 0.5) {
  const file = makeToneWav(path.join(dir, "tone.wav"), seconds);
  const calls = [];
  return {
    calls,
    async speak(text, voice = "female") {
      calls.push({ text, voice });
      return { file, duration: seconds, text, voice };
    },
  };
}

export function ffprobe(file) {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,sample_rate,channels:format=duration", "-of", "json", file],
    { encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

/** Text width stand-in for layout tests: 0.6 em per character. */
export const fakeMeasure = (text, font) => {
  const size = Number(font.match(/([\d.]+)px/)[1]);
  return [...text].length * size * 0.6;
};
