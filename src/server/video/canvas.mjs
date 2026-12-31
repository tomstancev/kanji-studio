// Node-side canvas setup: registers the bundled fonts under the same family
// names the browser uses, and provides a text measuring function.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { FONTS } from "../../shared/style.mjs";

const FONT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../resources/fonts");

export const FONT_FILES = [
  { file: "NotoSansJP-VF.ttf", family: FONTS.furigana.family },
  { file: "Inter-VF.ttf", family: FONTS.meaning.family },
];

let registered = false;

export function registerFonts() {
  if (registered) return;
  for (const { file, family } of FONT_FILES) {
    const ok = GlobalFonts.registerFromPath(path.join(FONT_DIR, file), family);
    if (!ok) throw new Error(`Could not load font ${file}`);
  }
  registered = true;
}

export function createMeasure() {
  registerFonts();
  const ctx = createCanvas(16, 16).getContext("2d");
  return (text, font) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
}

export { createCanvas };
