import assert from "node:assert/strict";
import { test } from "node:test";
import { TIMING } from "../src/shared/style.mjs";
import { buildTimeline, frameState } from "../src/shared/timeline.mjs";

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const cell = (...lengths) => ({ strokes: lengths.map((length) => ({ length })) });

test("draws at the reference pen speed with pauses between strokes", () => {
  const t = buildTimeline({ cells: [cell(TIMING.penSpeed, TIMING.penSpeed / 2)] });
  close(t.drawStart, TIMING.introHold);
  const [s0, s1] = t.cells[0].strokes;
  close(s0.end - s0.start, 1);
  close(s1.start - s0.end, TIMING.strokePause);
  close(s1.end - s1.start, 0.5);
  close(t.drawEnd, TIMING.introHold + 1 + TIMING.strokePause + 0.5);
  close(t.duration, t.drawEnd + TIMING.outroHold);
});

test("slow speed stretches strokes and pauses", () => {
  const normal = buildTimeline({ cells: [cell(92, 92)] });
  const slow = buildTimeline({ cells: [cell(92, 92)], speed: "slow" });
  const k = TIMING.speeds.slow;
  close(slow.drawEnd - slow.drawStart, (normal.drawEnd - normal.drawStart) / k, 1e-6);
});

// A typical kanji: four strokes, about 5 s of drawing.
const kanjiCell = () => cell(92, 92, 92, 92);

test("drawing starts 0.1–0.2 s in, without waiting for the pronunciation", () => {
  for (const speechDuration of [0, 0.4, 0.9, 1.5]) {
    for (const speed of Object.keys(TIMING.speeds)) {
      const t = buildTimeline({ cells: [kanjiCell()], speed, speechDuration });
      assert.ok(t.drawStart >= 0.1 && t.drawStart <= 0.2, `draw start ${t.drawStart}`);
      close(t.cells[0].strokes[0].start, t.drawStart);
    }
  }
});

test("first pronunciation plays 2.2 s in, over the drawing", () => {
  const t = buildTimeline({ cells: [kanjiCell()], speechDuration: 0.6 });
  assert.equal(t.speech.length, 2);
  assert.ok(Math.abs(t.speech[0] - 2.2) < 1e-9, `first pronunciation at ${t.speech[0]}`);
  assert.ok(t.speech[0] > t.drawStart && t.speech[0] + 0.6 < t.drawEnd, "while the kanji is being drawn");
  assert.equal(buildTimeline({ cells: [kanjiCell()], speechDuration: 0 }).speech.length, 0);
  const endOnly = buildTimeline({ cells: [kanjiCell()], speechDuration: 0.6, speakAtStart: false });
  assert.equal(endOnly.speech.length, 1);
  close(endOnly.speech[0], endOnly.drawEnd + TIMING.outroSpeechDelay);
});

test("final pronunciation: 0.35 s after the last stroke, then 0.7 s of silence (unchanged)", () => {
  for (const speech of [0.3, 0.6, 1.2]) {
    const t = buildTimeline({ cells: [kanjiCell()], speechDuration: speech });
    close(t.speech[1] - t.drawEnd, 0.35, 1e-9);
    close(t.duration - (t.speech[1] + speech), 0.7, 1e-9);
  }
  const silent = buildTimeline({ cells: [kanjiCell()] });
  close(silent.duration - silent.drawEnd, TIMING.outroHold);
});

test("after a very short drawing the final pronunciation waits for the first", () => {
  const speech = 0.6;
  const t = buildTimeline({ cells: [cell(46)], speechDuration: speech }); // 0.5 s, like 一 written fast
  assert.ok(t.drawEnd + TIMING.outroSpeechDelay < t.speech[0] + speech, "they would overlap");
  close(t.speech[1], t.speech[0] + speech + TIMING.speechGap);
  close(t.duration, t.speech[1] + speech + TIMING.outroSpeechTail);
  const firstOnly = buildTimeline({ cells: [cell(46)], speechDuration: speech, speakAtEnd: false });
  assert.equal(firstOnly.speech.length, 1);
  close(firstOnly.duration, firstOnly.speech[0] + speech + TIMING.outroSpeechTail, 1e-9);
});

test("characters are written one after another", () => {
  const t = buildTimeline({ cells: [cell(50), cell(50)] });
  close(t.cells[1].start - t.cells[0].end, TIMING.strokePause);
});

test("frame state follows the pen", () => {
  const t = buildTimeline({ cells: [cell(92, 92)] });
  assert.equal(frameState(t, 0).active, -1, "intro: complete word");
  const s0 = t.cells[0].strokes[0];
  const mid = frameState(t, (s0.start + s0.end) / 2);
  assert.equal(mid.active, 0);
  assert.equal(mid.penStroke, 0);
  close(mid.progress[0], 0.5, 1e-9);
  assert.equal(mid.progress[1], 0);
  const pause = frameState(t, s0.end + TIMING.strokePause / 2);
  assert.equal(pause.penStroke, -1, "pen lifted between strokes");
  assert.deepEqual(pause.progress, [1, 0]);
  assert.equal(frameState(t, t.duration - 0.01).active, -1, "outro: complete word");
});

test("characters without stroke data are revealed over a fixed time", () => {
  const t = buildTimeline({ cells: [{ strokes: null }] });
  assert.equal(t.cells[0].strokes.length, 1);
  close(t.cells[0].end - t.cells[0].start, TIMING.glyphReveal);
});
