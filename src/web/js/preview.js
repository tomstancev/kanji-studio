// Live video preview: draws the scene with the same renderer the MP4
// exporter uses and plays the pronunciation at the same cue times.
import { renderFrame } from "/shared/renderer.mjs";

const AUDIO_LEAD = 0.05; // seconds between pressing play and t = 0, so audio can be scheduled

export class PreviewPlayer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {(player: PreviewPlayer) => void} onUpdate  called after every drawn frame / state change
   */
  constructor(canvas, onUpdate) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onUpdate = onUpdate;
    this.scene = null;
    this.audio = null;
    this.time = 0;
    this.playing = false;
    this.audioCtx = null;
    this.sources = [];
    this.raf = 0;
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  get duration() {
    return this.scene?.timeline.duration ?? 0;
  }

  /** Replaces the scene (settings changed) and keeps the playback position. */
  setScene(scene, audioBuffer) {
    const wasPlaying = this.playing;
    if (wasPlaying) this.stop();
    this.scene = scene;
    this.audio = audioBuffer ?? null;
    this.time = Math.min(this.time, this.duration);
    this.resize();
    if (wasPlaying) this.play();
    else this.draw();
  }

  clear() {
    this.stop();
    this.scene = null;
    this.time = 0;
    this.onUpdate?.(this);
  }

  resize() {
    if (!this.scene) return;
    const cssWidth = this.canvas.getBoundingClientRect().width;
    if (!cssWidth) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.min(this.scene.width, Math.round(cssWidth * dpr));
    const height = Math.round((width * this.scene.height) / this.scene.width);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.draw();
  }

  draw() {
    if (!this.scene) return;
    const k = this.canvas.width / this.scene.width;
    this.ctx.setTransform(k, 0, 0, k, 0, 0);
    renderFrame(this.ctx, this.scene, Math.min(this.time, this.duration - 1e-6));
    this.onUpdate?.(this);
  }

  ensureAudioContext() {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) this.audioCtx = new Ctx();
    }
    if (this.audioCtx?.state === "suspended") this.audioCtx.resume();
    return this.audioCtx;
  }

  play() {
    if (!this.scene) return;
    if (this.time >= this.duration - 1e-3) this.time = 0;
    this.playing = true;
    const ctx = this.ensureAudioContext();
    this.clockStart = performance.now() / 1000 + AUDIO_LEAD - this.time;
    if (ctx && this.audio) {
      const base = ctx.currentTime + AUDIO_LEAD;
      for (const cue of this.scene.timeline.speech) {
        if (cue + this.audio.duration <= this.time) continue;
        const src = ctx.createBufferSource();
        src.buffer = this.audio;
        src.connect(ctx.destination);
        const delay = cue - this.time;
        if (delay >= 0) src.start(base + delay);
        else src.start(base, -delay);
        this.sources.push(src);
      }
    }
    const tick = () => {
      if (!this.playing) return;
      this.time = Math.max(0, performance.now() / 1000 - this.clockStart);
      if (this.time >= this.duration) {
        this.time = this.duration;
        this.stop();
      }
      this.draw();
      if (this.playing) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    this.onUpdate?.(this);
  }

  stop() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const src of this.sources) {
      try {
        src.stop();
      } catch {
        /* not started yet */
      }
    }
    this.sources = [];
  }

  pause() {
    this.stop();
    this.onUpdate?.(this);
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(t) {
    const wasPlaying = this.playing;
    this.stop();
    this.time = Math.max(0, Math.min(this.duration, t));
    if (wasPlaying) this.play();
    else this.draw();
  }

  /** Plays one pronunciation clip right away (the "Listen" button). */
  listen(buffer) {
    const ctx = this.ensureAudioContext();
    if (!ctx || !buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start();
  }
}

/** Decodes audio without needing a running (user-activated) AudioContext. */
export function decodeAudio(arrayBuffer) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Offline(1, 1, 48000);
  return ctx.decodeAudioData(arrayBuffer);
}
