// "Video" view: choose a word, adjust furigana / meaning / options, preview
// the stroke-order video and export it as a 1080p MP4.
import { api } from "./api.js";
import { $, debounce, formatTime, h, icon } from "./dom.js";
import { decodeAudio, PreviewPlayer } from "./preview.js";
import { isKana, isKanji, toHiragana } from "/shared/kana.mjs";
import { buildScene, normalizeSpec, SpecError } from "/shared/scene.mjs";
import { FORMATS } from "/shared/style.mjs";

const KANA_INPUT = /^[ぁ-ゟ゠-ヿー]*$/;

const measureCtx = document.createElement("canvas").getContext("2d");
const measure = (text, font) => {
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
};

// The preview must be drawn with the same fonts as the exported video.
const fontsReady = Promise.all([
  document.fonts.load('500 40px "Noto Sans JP"', "あア漢"),
  document.fonts.load('400 40px "Noto Sans JP"', "漢"),
  document.fonts.load('600 40px "Inter"', "Ag"),
]).catch(() => {});

const EXPORT_STEPS = {
  queued: "Waiting for the previous export…",
  speech: "Generating pronunciation…",
  rendering: "Rendering frames…",
  encoding: "Encoding MP4…",
};

export function initStudio() {
  const el = {
    form: $("#studio-form"),
    word: $("#word-input"),
    suggestions: $("#word-suggestions"),
    details: $("#word-details"),
    reading: $("#reading-select"),
    furigana: $("#furigana-editor"),
    notice: $("#reading-notice"),
    meaning: $("#meaning-input"),
    showFurigana: $("#opt-furigana"),
    showMeaning: $("#opt-meaning"),
    speech: $("#speech-input"),
    listen: $("#listen-btn"),
    player: $("#player"),
    canvas: $("#preview-canvas"),
    message: $("#player-message"),
    play: $("#play-btn"),
    scrubber: $("#scrubber"),
    time: $("#time"),
    audioNote: $("#audio-note"),
    exportBtn: $("#export-btn"),
    exportInfo: $("#export-info"),
    progress: $("#export-progress"),
    exportStatus: $("#export-status"),
    download: $("#download-link"),
  };

  const state = {
    info: null, // { text, suffix, candidates } from /api/word
    segments: [], // [{ text, reading, kana }]
    strokes: {},
    speechEdited: false,
    audio: null, // AudioBuffer of the pronunciation
    audioKey: "", // voice|text of the audio loaded (or loading)
    audioPromise: null,
    exporting: false,
    sceneOk: false,
  };
  let loadId = 0;
  let scrubbing = false;

  const player = new PreviewPlayer(el.canvas, (p) => {
    if (!scrubbing) el.scrubber.value = p.duration ? String(p.time / p.duration) : "0";
    el.time.textContent = `${formatTime(p.time)} / ${formatTime(p.duration)}`;
    const atEnd = p.duration && p.time >= p.duration - 1e-3;
    el.play.replaceChildren(icon(p.playing ? "pause" : atEnd ? "replay" : "play"));
    el.play.setAttribute("aria-label", p.playing ? "Pause preview" : "Play preview");
  });

  const radio = (name) => el.form.querySelector(`input[name="${name}"]:checked`).value;
  const options = () => ({
    format: radio("format"),
    speed: radio("speed"),
    voice: radio("voice"),
    showFurigana: el.showFurigana.checked,
    showMeaning: el.showMeaning.checked,
  });

  function showMessage(text, isError = false) {
    el.message.textContent = text;
    el.message.className = `player-message${isError ? " error" : ""}`;
    el.message.hidden = false;
  }

  function setControlsEnabled(enabled) {
    el.play.disabled = !enabled;
    el.scrubber.disabled = !enabled;
    el.exportBtn.disabled = !enabled || state.exporting;
  }

  function setAudioNote(text, isError = false) {
    el.audioNote.textContent = text;
    el.audioNote.className = `audio-note${isError ? " error" : ""}`;
  }

  // ----- word & reading -----

  function setSuggestions(words, current) {
    el.suggestions.replaceChildren(
      ...[...new Set(words)].map((w) =>
        h(
          "button",
          { type: "button", lang: "ja", "aria-current": w === current ? "true" : null, onclick: () => load(w) },
          w,
        ),
      ),
    );
  }

  function candidateLabel(c) {
    if (c.source === "guess") return `${readingOf(c.segments)} — not in the dictionary, please check`;
    const parts = [c.reading ?? readingOf(c.segments)];
    if (c.meaning) parts.push(`— ${c.meaning}`);
    if (c.source === "kanji") parts.push("· kanji reading");
    else if (!c.common) parts.push("· less common");
    return parts.join(" ");
  }

  const readingOf = (segments) => segments.map((s) => s.reading || toHiragana(s.text)).join("");

  async function load(text) {
    const word = text.trim();
    if (!word) return;
    el.word.value = word;
    for (const b of el.suggestions.children) b.setAttribute("aria-current", String(b.textContent === word));
    const id = ++loadId;
    player.clear();
    setControlsEnabled(false);
    showMessage("Loading…");
    try {
      const [info, strokes] = await Promise.all([api.word(word), api.strokes(word), fontsReady]);
      if (id !== loadId) return;
      state.info = info;
      state.strokes = strokes;
      el.reading.replaceChildren(...info.candidates.map((c, i) => h("option", { value: String(i) }, candidateLabel(c))));
      el.details.hidden = false;
      applyCandidate(0);
    } catch (err) {
      if (id !== loadId) return;
      state.info = null;
      el.details.hidden = true;
      showMessage(err.message, true);
    }
  }

  function applyCandidate(index) {
    const c = state.info.candidates[index];
    if (!c) return;
    el.reading.value = String(index);
    state.segments = c.segments.map((s) => {
      const kana = ![...s.text].some(isKanji);
      return { text: s.text, reading: kana ? toHiragana(s.text) : (s.reading ?? ""), kana };
    });
    el.meaning.value = c.meaning ?? "";
    renderFuriganaEditor();
    if (c.source === "guess") {
      el.notice.textContent = "This word is not in the dictionary, so its reading was guessed. Please check the furigana.";
      el.notice.hidden = false;
    } else if (!c.verified) {
      el.notice.textContent = "The furigana split could not be confirmed. Please check it.";
      el.notice.hidden = false;
    } else {
      el.notice.hidden = true;
    }
    state.speechEdited = false;
    el.speech.value = c.speech ?? readingOf(c.segments);
    refreshAudio();
    refreshPreview();
  }

  function renderFuriganaEditor() {
    const segs = state.segments.map((s, i) => {
      const input = h("input", {
        lang: "ja",
        value: s.reading,
        disabled: s.kana || null,
        "aria-label": `Reading of ${s.text}`,
        maxlength: "12",
      });
      input.addEventListener("input", () => {
        const value = input.value.trim();
        const ok = value !== "" && KANA_INPUT.test(value);
        input.setAttribute("aria-invalid", String(!ok));
        state.segments[i].reading = value;
        refreshPreviewSoon();
        if (!state.speechEdited) updateSpeechTextSoon();
      });
      return h("div", { class: "seg" }, h("span", { class: "seg-text", lang: "ja" }, s.text), input);
    });
    if (state.info.suffix) {
      segs.push(
        h(
          "div",
          { class: "seg suffix", title: "Shown small next to the last character" },
          h("span", { class: "seg-text", lang: "ja" }, state.info.suffix),
          h("input", { lang: "ja", value: state.info.suffix, disabled: true, "aria-label": "Suffix" }),
        ),
      );
    }
    el.furigana.replaceChildren(...segs);
  }

  const updateSpeechTextSoon = debounce(async () => {
    if (!state.info) return;
    const reading = readingOf(state.segments);
    if (!KANA_INPUT.test(reading) || !reading) return;
    try {
      const speech = await api.speechText(state.info.text, state.info.suffix, reading);
      if (!state.speechEdited && readingOf(state.segments) === reading) {
        el.speech.value = speech;
        refreshAudio();
      }
    } catch {
      /* keep the previous text */
    }
  }, 400);

  // ----- pronunciation audio -----

  /** Fetches the pronunciation for the current text and voice (once per change). */
  function loadAudio() {
    const text = el.speech.value.trim();
    const voice = options().voice;
    const key = `${voice}|${text}`;
    if (key === state.audioKey) return state.audioPromise;
    state.audioKey = key;
    state.audio = null;
    state.audioPromise = (async () => {
      if (!text) {
        setAudioNote("Enter the text to pronounce.", true);
        refreshPreview();
        return null;
      }
      setAudioNote("Loading pronunciation…");
      try {
        const buffer = await decodeAudio(await api.tts(text, voice));
        if (state.audioKey !== key) return null;
        state.audio = buffer;
        setAudioNote(`Pronunciation ready (${buffer.duration.toFixed(1)} s): played during the drawing and again at the end.`);
        refreshPreview();
        return buffer;
      } catch (err) {
        if (state.audioKey !== key) return null;
        state.audioKey = ""; // allow a retry
        setAudioNote(`${err.message} The preview plays without sound.`, true);
        refreshPreview();
        return null;
      }
    })();
    return state.audioPromise;
  }
  const refreshAudio = debounce(loadAudio, 300);

  // ----- preview -----

  function currentSpec() {
    return normalizeSpec({
      text: state.info.text,
      suffix: state.info.suffix,
      segments: state.segments.map((s) => ({ text: s.text, reading: s.kana ? "" : s.reading })),
      meaning: el.meaning.value,
      options: options(),
    });
  }

  function refreshPreview() {
    if (!state.info) return;
    const format = options().format;
    el.player.className = `player ${format}`;
    let spec;
    try {
      spec = currentSpec();
    } catch (err) {
      if (!(err instanceof SpecError)) throw err;
      state.sceneOk = false;
      player.clear();
      showMessage(err.message, true);
      setControlsEnabled(false);
      return;
    }
    const scene = buildScene({
      spec,
      strokeData: state.strokes,
      measure,
      speechDuration: state.audio?.duration ?? 0,
    });
    el.message.hidden = true;
    state.sceneOk = true;
    setControlsEnabled(true);
    player.setScene(scene, state.audio);
    const { width, height } = FORMATS[format];
    el.exportInfo.textContent = `${width}×${height} · ${scene.timeline.duration.toFixed(1)} s · MP4`;
  }
  const refreshPreviewSoon = debounce(refreshPreview, 120);

  // ----- export -----

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function setExportStatus(text, isError = false) {
    el.exportStatus.textContent = text;
    el.exportStatus.className = `export-status${isError ? " error" : ""}`;
  }

  function setProgress(fraction) {
    el.progress.hidden = false;
    el.progress.firstElementChild.style.width = `${Math.round(fraction * 100)}%`;
  }

  async function exportVideo() {
    if (!state.info || state.exporting) return;
    let spec;
    try {
      spec = currentSpec();
    } catch (err) {
      setExportStatus(err.message, true);
      return;
    }
    state.exporting = true;
    el.exportBtn.disabled = true;
    el.download.hidden = true;
    setProgress(0);
    setExportStatus("Starting export…");
    try {
      let job = await api.startExport(spec, el.speech.value.trim() || undefined);
      while (job.status !== "done" && job.status !== "error") {
        const step = EXPORT_STEPS[job.status] ?? "Working…";
        setExportStatus(job.status === "rendering" ? `${step} ${Math.round(job.progress * 100)}%` : step);
        setProgress(job.status === "encoding" ? 1 : job.progress);
        await sleep(400);
        job = await api.exportStatus(job.id);
      }
      if (job.status === "error") throw new Error(job.error || "Export failed.");
      setProgress(1);
      const mb = (job.size / 1024 / 1024).toFixed(1);
      setExportStatus(`Done: ${job.filename} (${job.width}×${job.height}, ${job.duration.toFixed(1)} s, ${mb} MB)`);
      el.download.href = api.downloadUrl(job.id);
      el.download.setAttribute("download", job.filename);
      el.download.hidden = false;
      el.download.click();
    } catch (err) {
      el.progress.hidden = true;
      setExportStatus(err.message, true);
    } finally {
      state.exporting = false;
      el.exportBtn.disabled = !state.sceneOk;
    }
  }

  // ----- events -----

  el.form.addEventListener("submit", (e) => {
    e.preventDefault();
    load(el.word.value);
  });
  el.reading.addEventListener("change", () => applyCandidate(Number(el.reading.value)));
  el.meaning.addEventListener("input", refreshPreviewSoon);
  el.showFurigana.addEventListener("change", refreshPreview);
  el.showMeaning.addEventListener("change", refreshPreview);
  for (const name of ["format", "speed"]) {
    for (const input of el.form.querySelectorAll(`input[name="${name}"]`)) input.addEventListener("change", refreshPreview);
  }
  for (const input of el.form.querySelectorAll('input[name="voice"]')) input.addEventListener("change", refreshAudio);
  el.speech.addEventListener("input", () => {
    state.speechEdited = true;
    refreshAudio();
  });
  el.listen.addEventListener("click", async () => {
    refreshAudio.cancel();
    const buffer = await loadAudio();
    if (buffer) player.listen(buffer);
  });
  el.play.addEventListener("click", () => player.toggle());
  el.scrubber.addEventListener("input", () => {
    scrubbing = true;
    player.seek(Number(el.scrubber.value) * player.duration);
    scrubbing = false;
  });
  el.exportBtn.addEventListener("click", exportVideo);
  el.canvas.addEventListener("click", () => {
    if (state.sceneOk) player.toggle();
  });

  return {
    /** Opens a word in the studio, with clickable suggestions (from a lookup). */
    open(word, suggestions = []) {
      if (suggestions.length) setSuggestions(suggestions, word);
      if (!state.info || state.info.text + state.info.suffix !== word) load(word);
    },
    pause: () => player.pause(),
  };
}
