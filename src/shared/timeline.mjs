// Timing of a stroke-order video:
//   intro  – the whole word in white, briefly: the first stroke starts at
//            TIMING.introHold (0.15 s)
//   draw   – each character in turn fades to grey "ghost" strokes that are
//            traced in white at constant pen speed, pausing between strokes,
//            as in the references; the first pronunciation plays over the
//            drawing at a fixed time, TIMING.speechLead (2.2 s)
//   outro  – the whole word in white again, with the final pronunciation
import { TIMING } from "./style.mjs";

/**
 * @param {object} p
 * @param {{ strokes: {length:number}[] | null }[]} p.cells  stroke lengths per character (null = no stroke data)
 * @param {"slow"|"normal"|"fast"} [p.speed]
 * @param {number} [p.speechDuration]  length of one pronunciation clip (s), 0 if none
 * @param {boolean} [p.speakAtStart]
 * @param {boolean} [p.speakAtEnd]
 */
export function buildTimeline({ cells, speed = "normal", speechDuration = 0, speakAtStart = true, speakAtEnd = true }) {
  const k = TIMING.speeds[speed] ?? 1;
  const pause = TIMING.strokePause / k;

  let t = TIMING.introHold;
  const drawStart = t;

  const outCells = cells.map((cell) => {
    const start = t;
    let strokes;
    if (cell.strokes && cell.strokes.length) {
      strokes = cell.strokes.map((s, i) => {
        if (i > 0) t += pause;
        const duration = Math.max(TIMING.minStroke / k, s.length / (TIMING.penSpeed * k));
        const stroke = { start: t, end: t + duration };
        t += duration;
        return stroke;
      });
    } else {
      strokes = [{ start: t, end: t + TIMING.glyphReveal / k }];
      t += TIMING.glyphReveal / k;
    }
    const cellOut = { start, end: t, strokes };
    t += pause; // pen lifted before the next character, as between strokes
    return cellOut;
  });
  t -= pause;
  const drawEnd = t;

  const speech = [];
  let duration = drawEnd + TIMING.outroHold;
  const say = (at) => {
    speech.push(at);
    // The video never ends during (or right after) a pronunciation.
    duration = Math.max(duration, at + speechDuration + TIMING.outroSpeechTail);
  };
  if (speakAtStart && speechDuration > 0) say(TIMING.speechLead);
  if (speakAtEnd && speechDuration > 0) {
    // A very short drawing (一, 人…) can end while the first pronunciation is
    // still playing: the final one then waits for it instead of overlapping.
    const afterFirst = speech.length ? speech[0] + speechDuration + TIMING.speechGap : 0;
    say(Math.max(drawEnd + TIMING.outroSpeechDelay, afterFirst));
  }
  return { duration, drawStart, drawEnd, cells: outCells, speech };
}

/**
 * What to draw at time `t`.
 * Every character not being written is shown complete in white (this is how
 * the reference videos look, before and after its turn); the active one
 * shows ghost strokes with the finished part in white and the pen tip.
 * @returns {{ active: number, progress: number[] , penStroke: number }}
 *   progress: for the active cell, fraction (0–1) written of each stroke.
 *   penStroke: index of the stroke being written right now, or -1 (pen lifted).
 */
export function frameState(timeline, t) {
  const active = timeline.cells.findIndex((c, i) => {
    const next = timeline.cells[i + 1];
    return t >= c.start && t < (next ? next.start : c.end);
  });
  if (t < timeline.drawStart || t >= timeline.drawEnd || active === -1) {
    return { active: -1, progress: [], penStroke: -1 };
  }
  const cell = timeline.cells[active];
  let penStroke = -1;
  const progress = cell.strokes.map((s, i) => {
    if (t >= s.end) return 1;
    if (t < s.start) return 0;
    penStroke = i;
    return (t - s.start) / (s.end - s.start);
  });
  return { active, progress, penStroke };
}
