// Japanese pronunciation audio (text-to-speech) with an on-disk cache.
//
// Provider: Microsoft Edge neural voices (ja-JP-NanamiNeural / KeitaNeural)
// through the `msedge-tts` client. Requires an internet connection; results
// are cached, so each word is synthesised once per voice.
// Audio is trimmed of leading/trailing silence so the pronunciation can be
// placed exactly on the video timeline.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

export const VOICES = {
  female: { name: "ja-JP-NanamiNeural", label: "Nanami (female)" },
  male: { name: "ja-JP-KeitaNeural", label: "Keita (male)" },
};

const SAMPLE_RATE = 24000;
const CACHE_VERSION = "1";

export class TtsError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = "TtsError";
    this.cause = cause;
  }
}

export function runFfmpeg(args, { input } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d));
    proc.on("error", (err) => reject(new Error(`ffmpeg could not start (${err.message}). Is ffmpeg installed?`)));
    proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed: ${stderr.trim()}`))));
    if (input) proc.stdin.end(input);
    else proc.stdin.end();
  });
}

/** Duration of a 16-bit mono PCM WAV written by ffmpeg. */
function wavDuration(file) {
  const buf = fs.readFileSync(file);
  const dataIdx = buf.indexOf("data");
  if (dataIdx < 0) return 0;
  const bytes = buf.readUInt32LE(dataIdx + 4);
  return bytes / 2 / SAMPLE_RATE;
}

async function edgeSynthesize(text, voiceName, timeoutMs) {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: timeoutMs, synthesisTimeoutMs: timeoutMs });
  try {
    await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text);
    const chunks = [];
    await new Promise((resolve, reject) => {
      audioStream.on("data", (c) => chunks.push(c));
      audioStream.on("end", resolve);
      audioStream.on("error", reject);
    });
    const audio = Buffer.concat(chunks);
    if (audio.length < 1000) throw new Error("empty audio");
    return audio;
  } finally {
    tts.close();
  }
}

/**
 * @param {object} p
 * @param {string} p.cacheDir
 * @param {(text: string, voiceName: string, timeoutMs: number) => Promise<Buffer>} [p.synthesize]  MP3 provider (injectable for tests)
 */
export function createTtsService({ cacheDir, synthesize = edgeSynthesize, timeoutMs = 15000 }) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const pending = new Map();

  async function produce(text, voice, base) {
    let mp3;
    try {
      mp3 = await synthesize(text, VOICES[voice].name, timeoutMs);
    } catch (err) {
      throw new TtsError(
        "Could not generate the pronunciation audio. The voice service needs an internet connection — check it and try again.",
        err,
      );
    }
    const wav = `${base}.wav`;
    const tmp = `${base}.tmp.wav`;
    // Trim silence (keep a few ms), mono 24 kHz PCM.
    await runFfmpeg([
      "-f", "mp3", "-i", "pipe:0",
      "-af", "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.02,areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.06,areverse",
      "-ac", "1", "-ar", String(SAMPLE_RATE), "-c:a", "pcm_s16le", tmp,
    ], { input: mp3 });
    fs.renameSync(tmp, wav);
    const meta = { text, voice, duration: wavDuration(wav) };
    fs.writeFileSync(`${base}.json`, JSON.stringify(meta));
    return { file: wav, ...meta };
  }

  /** Returns { file, duration, text, voice } for a trimmed WAV of `text`. */
  async function speak(text, voice = "female") {
    const clean = String(text ?? "").trim();
    if (!clean) throw new TtsError("Nothing to pronounce.");
    if (clean.length > 40) throw new TtsError("Pronunciation text is too long.");
    if (!VOICES[voice]) throw new TtsError(`Unknown voice "${voice}".`);
    const key = crypto.createHash("sha1").update(`${CACHE_VERSION}|${voice}|${clean}`).digest("hex");
    const base = path.join(cacheDir, key);
    if (fs.existsSync(`${base}.json`) && fs.existsSync(`${base}.wav`)) {
      return { file: `${base}.wav`, ...JSON.parse(fs.readFileSync(`${base}.json`, "utf8")) };
    }
    if (!pending.has(key)) {
      pending.set(key, produce(clean, voice, base).finally(() => pending.delete(key)));
    }
    return pending.get(key);
  }

  return { speak };
}
