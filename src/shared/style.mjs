// Visual style and timing of the generated videos.
// Values were measured from the ~40 reference shorts in
// reference/Kanji_world_frames (480 × 854 frames at 5 fps):
//   colours sampled from pixels, sizes relative to the frame/box,
//   pen speed and pauses from tracking the red pen-tip dot frame by frame.

export const KANJIVG_SIZE = 109; // stroke data coordinate box

export const FORMATS = {
  vertical: { width: 1080, height: 1920, label: "Vertical 9:16 (1080×1920)" },
  horizontal: { width: 1920, height: 1080, label: "Horizontal 16:9 (1920×1080)" },
};

export const FPS = 30;

export const COLORS = {
  background: "#000000",
  grid: "#1b1b1b", // dashed guide lines, (27,27,27) in the references
  ghost: "#212121", // strokes still to be written, (33,33,33)
  ink: "#ffffff", // written strokes
  pen: "#ee3333", // pen-tip dot, (239,50,50)
  furigana: "#18883e", // reading, (24,136,62)
  meaning: "#ff163a", // English meaning, (255,22,58)
  suffix: "#ffffff", // trailing する of suru-verbs
};

export const STROKE = {
  width: 4, // in KanjiVG units: 4 / 109 of the box (measured 3.9–4.1)
  penRadius: 2.6, // pen-tip dot radius in KanjiVG units
  gridLine: 2 / 1080, // relative to the frame's short side (1 px at 480)
  gridDash: [7 / 1080, 2 / 1080], // dash pattern, 3 px on / 1 px off at 480
};

export const FONTS = {
  // Bundled in resources/fonts (SIL Open Font License).
  furigana: { family: "Noto Sans JP", weight: 500 },
  suffix: { family: "Noto Sans JP", weight: 500 },
  glyph: { family: "Noto Sans JP", weight: 400 }, // characters without stroke data
  meaning: { family: "Inter", weight: 600 },
};

export const TIMING = {
  penSpeed: 92, // KanjiVG units per second (≈ 0.84 box widths per second)
  strokePause: 0.33, // pen lifted between strokes and between characters
  introHold: 0.15, // complete word shown before the first stroke (requested: 0.1–0.2 s)
  outroHold: 1.0, // complete word shown after the last stroke
  minStroke: 0.15, // shortest stroke animation (dots, ticks)
  glyphReveal: 0.8, // characters without stroke data are revealed by a wipe
  // The slow references run at ~0.55× (both pen speed and pauses).
  speeds: { slow: 0.55, normal: 1, fast: 1.5 },
  // Pronunciation placement. The first pronunciation does not hold up the
  // drawing: it plays at a fixed time, over the strokes.
  speechLead: 2.2, // first pronunciation starts this long after t = 0 (requested: 2.2 s)
  speechGap: 0.6, // shortest silence between the two pronunciations (only very short drawings need it)
  outroSpeechDelay: 0.35, // after the last stroke, before the final pronunciation
  outroSpeechTail: 0.7, // silence after the final pronunciation
};
