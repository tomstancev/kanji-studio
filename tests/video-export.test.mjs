// End-to-end MP4 export: real stroke data, renderer and ffmpeg; a tone
// stands in for the pronunciation so the test needs no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { loadImage } from "@napi-rs/canvas";
import { createCanvas, createMeasure } from "../src/server/video/canvas.mjs";
import { audioFilter, createExporter } from "../src/server/video/exporter.mjs";
import { buildScene, normalizeSpec } from "../src/shared/scene.mjs";
import { ffprobe, kanjiService, NEEDS_DB, NEEDS_FFMPEG, stubTts, tempDir } from "./helpers.mjs";

test("audio graph trims with named options and pads to the exact length", () => {
  const { graph } = audioFilter([2.2, 5.5], 7);
  assert.match(graph, /adelay=delays=2200:all=1/);
  assert.match(graph, /adelay=delays=5500:all=1/);
  assert.match(graph, /apad=whole_dur=7\.000/);
  assert.doesNotMatch(graph, /atrim=\d/, "positional atrim arguments would never end the stream");
  const silent = audioFilter([], 3);
  assert.ok(silent.inputs.includes("anullsrc=r=48000:cl=stereo"));
});

const specFor = (options) =>
  normalizeSpec({
    text: "女",
    segments: [{ text: "女", reading: "おんな" }],
    meaning: "woman, female",
    options,
  });

async function exportVideo(exporter, options) {
  const job = exporter.start(specFor(options), "女");
  await exporter.whenIdle();
  assert.equal(job.status, "done", job.error);
  return job;
}

/** RGBA pixels of one decoded frame; `seek` are ffmpeg input options. */
async function grabFrame(file, dir, name, seek) {
  const png = path.join(dir, `${path.basename(file)}-${name}.png`);
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...seek, "-i", file, "-frames:v", "1", png]);
  assert.equal(r.status, 0, String(r.stderr));
  const img = await loadImage(fs.readFileSync(png));
  const ctx = createCanvas(img.width, img.height).getContext("2d");
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, img.width, img.height).data;
}
const lastFrame = (file, dir) => grabFrame(file, dir, "last", ["-sseof", "-0.2"]);
const frameAt = (file, dir, t) => grabFrame(file, dir, `t${t}`, ["-ss", String(t)]);

/** Times (s) at which sound starts after at least 0.1 s of silence. */
function soundStarts(file) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-i", file, "-af", "silencedetect=noise=-50dB:duration=0.1", "-vn", "-f", "null", "-"], { encoding: "utf8" });
  return [...r.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
}

/** Pixels of written strokes (white ink; furigana, meaning, ghost strokes and pen are coloured). */
const countWhite = (data) => {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) n++;
  return n;
};

const countGreen = (data) => {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 1] > 100 && data[i + 1] - data[i] > 50 && data[i + 1] - data[i + 2] > 30) n++;
  return n;
};

describe("MP4 export", { skip: NEEDS_DB || NEEDS_FFMPEG }, () => {
  test("vertical 1080×1920 H.264 + AAC with pronunciation, horizontal 1920×1080, options respected", { timeout: 180_000 }, async () => {
    const dir = tempDir();
    const tts = stubTts(dir, 0.5);
    const exporter = createExporter({ exportDir: path.join(dir, "exports"), kanji: await kanjiService(), tts });

    const vertical = await exportVideo(exporter, { format: "vertical" });
    const info = ffprobe(vertical.file);
    const video = info.streams.find((s) => s.codec_type === "video");
    const audio = info.streams.find((s) => s.codec_type === "audio");
    assert.equal(video.codec_name, "h264");
    assert.equal(video.width, 1080);
    assert.equal(video.height, 1920);
    assert.equal(video.pix_fmt, "yuv420p");
    assert.equal(video.r_frame_rate, "30/1");
    assert.equal(audio.codec_name, "aac");
    assert.equal(Number(audio.sample_rate), 48000);
    assert.ok(Math.abs(Number(info.format.duration) - vertical.duration) < 0.1);
    assert.deepEqual(tts.calls[0], { text: "女", voice: "female" });

    // The pronunciation is audible (the tone stands in for it).
    const vol = spawnSync("ffmpeg", ["-hide_banner", "-i", vertical.file, "-af", "volumedetect", "-vn", "-f", "null", "-"], { encoding: "utf8" });
    const maxVolume = Number(vol.stderr.match(/max_volume: (-?[\d.]+) dB/)[1]);
    assert.ok(maxVolume > -40, `max volume ${maxVolume} dB (silence is about -91 dB)`);

    assert.ok(countGreen(await lastFrame(vertical.file, dir)) > 500, "furigana visible");

    // Timing in the file itself: the drawing starts 0.1–0.2 s in, the first
    // pronunciation 2.2 s in, the final one 0.35 s after the last stroke.
    const kanji = await kanjiService();
    const { timeline } = buildScene({ spec: specFor({ format: "vertical" }), strokeData: kanji.strokes("女"), measure: createMeasure(), speechDuration: 0.5 });
    const whole = countWhite(await frameAt(vertical.file, dir, 0.1));
    const drawing = countWhite(await frameAt(vertical.file, dir, 0.2));
    assert.ok(whole > 20_000, `complete word in white at 0.1 s (${whole} px)`);
    assert.ok(drawing < whole / 4, `strokes being written at 0.2 s (${drawing} of ${whole} px white)`);
    const starts = soundStarts(vertical.file).filter((t) => t < vertical.duration - 0.05);
    assert.equal(starts.length, 2, `sound starts at ${starts.join(", ")} s`);
    assert.ok(Math.abs(starts[0] - 2.2) < 0.05, `first pronunciation at ${starts[0]} s`);
    assert.ok(Math.abs(starts[1] - (timeline.drawEnd + 0.35)) < 0.04, `final pronunciation at ${starts[1]} s, last stroke ends at ${timeline.drawEnd} s`);
    assert.ok(Math.abs(vertical.duration - (starts[1] + 0.5 + 0.7)) < 0.07, "0.7 s of silence after the final pronunciation");

    const horizontal = await exportVideo(exporter, { format: "horizontal", showFurigana: false });
    const hv = ffprobe(horizontal.file).streams.find((s) => s.codec_type === "video");
    assert.deepEqual([hv.width, hv.height], [1920, 1080]);
    assert.equal(countGreen(await lastFrame(horizontal.file, dir)), 0, "furigana switched off");

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
