// MP4 export: renders every frame with the shared renderer and pipes raw
// RGBA frames into ffmpeg (H.264 High, yuv420p, BT.709, 30 fps, AAC audio).
// Exports run one at a time in a small in-memory job queue.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { FPS } from "../../shared/style.mjs";
import { buildScene } from "../../shared/scene.mjs";
import { renderFrame } from "../../shared/renderer.mjs";
import { createCanvas, createMeasure } from "./canvas.mjs";

const KEEP_EXPORTS_MS = 24 * 3600 * 1000;

/**
 * ffmpeg audio graph placing the pronunciation clip (input 1) at each cue
 * (seconds) and padding it with silence to exactly `duration`.
 * Note: trim/pad lengths must be given as named options — `atrim=0:5`
 * would set start/starti, not the end, and pad forever.
 */
export function audioFilter(cues, duration) {
  const total = duration.toFixed(3);
  const tail = `aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[aout]`;
  if (!cues.length) {
    return { inputs: ["-f", "lavfi", "-t", total, "-i", "anullsrc=r=48000:cl=stereo"], graph: `[1:a]${tail}` };
  }
  const many = cues.length > 1;
  const parts = [];
  if (many) parts.push(`[1:a]asplit=${cues.length}${cues.map((_, i) => `[s${i}]`).join("")}`);
  cues.forEach((t, i) => parts.push(`${many ? `[s${i}]` : "[1:a]"}adelay=delays=${Math.round(t * 1000)}:all=1[d${i}]`));
  if (many) parts.push(`${cues.map((_, i) => `[d${i}]`).join("")}amix=inputs=${cues.length}:normalize=0:duration=longest[m]`);
  parts.push(`${many ? "[m]" : "[d0]"}apad=whole_dur=${total},${tail}`);
  return { inputs: [], graph: parts.join(";") };
}

function safeName(text) {
  return text.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40) || "kanji";
}

/**
 * @param {object} p
 * @param {string} p.exportDir
 * @param {object} p.kanji   kanji service (strokes, speechText)
 * @param {object} p.tts     TTS service (speak)
 */
export function createExporter({ exportDir, kanji, tts }) {
  fs.mkdirSync(exportDir, { recursive: true });
  const jobs = new Map();
  let queue = Promise.resolve();
  let measure = null;

  // Remove exports left over from earlier sessions.
  for (const f of fs.readdirSync(exportDir)) {
    const p = path.join(exportDir, f);
    try {
      if (Date.now() - fs.statSync(p).mtimeMs > KEEP_EXPORTS_MS) fs.rmSync(p, { force: true });
    } catch {
      /* ignore */
    }
  }

  async function render(job) {
    const { spec, speech } = job;
    measure ??= createMeasure();
    const wantsSpeech = spec.options.speakAtStart || spec.options.speakAtEnd;
    job.status = "speech";
    const audio = wantsSpeech ? await tts.speak(speech, spec.options.voice) : null;

    const scene = buildScene({
      spec,
      strokeData: kanji.strokes(spec.text),
      measure,
      speechDuration: audio?.duration ?? 0,
    });
    const { width, height } = scene;
    const duration = scene.timeline.duration;
    const frames = Math.ceil(duration * FPS);
    const audioGraph = audioFilter(audio ? scene.timeline.speech : [], frames / FPS);

    const tmp = path.join(exportDir, `${job.id}.part.mp4`);
    const out = path.join(exportDir, `${job.id}.mp4`);
    const args = [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-r", String(FPS), "-i", "pipe:0",
      ...(audio ? ["-i", audio.file] : audioGraph.inputs),
      "-filter_complex", `[0:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709[vout];${audioGraph.graph}`,
      "-map", "[vout]", "-map", "[aout]",
      "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-profile:v", "high", "-level:v", "4.2",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-g", String(FPS * 2), "-r", String(FPS),
      "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
      "-t", (frames / FPS).toFixed(3),
      "-movflags", "+faststart",
      tmp,
    ];

    job.status = "rendering";
    const ffmpeg = spawn("ffmpeg", args, { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    ffmpeg.stderr.on("data", (d) => (stderr += d));
    const finished = new Promise((resolve, reject) => {
      ffmpeg.on("error", (err) => reject(new Error(`ffmpeg could not start (${err.message}). Is ffmpeg installed?`)));
      ffmpeg.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed: ${stderr.trim().slice(-500)}`))));
    });
    finished.catch(() => {}); // surfaced below

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");
    const write = (buf) =>
      new Promise((resolve, reject) => {
        if (ffmpeg.stdin.destroyed) return reject(new Error("ffmpeg stopped unexpectedly"));
        ffmpeg.stdin.write(buf, (err) => (err ? reject(err) : resolve()));
      });
    try {
      for (let i = 0; i < frames; i++) {
        if (job.cancelled) throw new Error("Export cancelled");
        renderFrame(ctx, scene, i / FPS);
        const { data } = ctx.getImageData(0, 0, width, height);
        await write(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
        job.progress = (i + 1) / frames;
      }
      ffmpeg.stdin.end();
      job.status = "encoding";
      await finished;
    } catch (err) {
      ffmpeg.kill("SIGKILL");
      fs.rmSync(tmp, { force: true });
      await finished.catch(() => {});
      throw err instanceof Error && /EPIPE|stopped/.test(err.message) ? await finished.then(() => err, (e) => e) : err;
    }
    fs.renameSync(tmp, out);
    job.file = out;
    job.size = fs.statSync(out).size;
    job.duration = frames / FPS;
    job.width = width;
    job.height = height;
  }

  function start(spec, speech) {
    const id = crypto.randomUUID();
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
    const job = {
      id,
      spec,
      speech,
      status: "queued",
      progress: 0,
      createdAt: Date.now(),
      filename: `${safeName(spec.text + spec.suffix)}_${spec.options.format}_${stamp}.mp4`,
    };
    jobs.set(id, job);
    queue = queue.then(async () => {
      try {
        await render(job);
        job.status = "done";
        job.progress = 1;
      } catch (err) {
        job.status = "error";
        job.error = err.message;
      }
    });
    return job;
  }

  function get(id) {
    return jobs.get(id) ?? null;
  }

  function publicView(job) {
    const { id, status, progress, error, filename, size, duration, width, height } = job;
    return { id, status, progress, error, filename, size, duration, width, height };
  }

  return { start, get, publicView, whenIdle: () => queue };
}
