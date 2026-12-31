// One-time maintenance script: extracts the official Jōyō kanji readings
// (常用漢字表, Agency for Cultural Affairs, 2010) from the English Wikipedia
// "List of jōyō kanji" table and writes resources/joyo-readings.json.
//
// The generated file is committed to the repository, so normal setup never
// needs to run this. Re-run only to refresh: `node scripts/extract-joyo.mjs`.
// Wikipedia text is CC BY-SA 4.0; the underlying list is an official
// Japanese government notice (内閣告示第2号, 2010-11-30).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "resources", "joyo-readings.json");
const SOURCE_URL =
  "https://en.wikipedia.org/w/index.php?title=List_of_j%C5%8Dy%C5%8D_kanji&action=raw";

// The 2010 table uses four glyphs outside JIS X 0208; dictionaries usually
// index the common JIS variant instead.
export const JOYO_VARIANTS = { "𠮟": "叱", "塡": "填", "剝": "剥", "頰": "頬" };

// Two rows of the Wikipedia list show a simplified glyph in place of the
// official one: the 2010 table lists 籠 (22 strokes, not 篭) and 箋 (14
// strokes, not 䇳).
const WIKIPEDIA_FIXES = { "篭": { kanji: "籠", strokes: 22 }, "䇳": { kanji: "箋", strokes: 14 } };

function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

function parseRow(line) {
  // |1928||style="font-size:2em"|[[wikt:明#Japanese|明]]||...||bright||メイ、…<br>mei, …
  const cells = decodeEntities(line).replace(/^\|/, "").split("||");
  if (cells.length < 9) return null;
  const linkMatch = cells[1].match(/\[\[wikt:([^#|\]]+)/);
  if (!linkMatch) return null;
  const fix = WIKIPEDIA_FIXES[linkMatch[1].trim()];
  const official = fix?.kanji ?? linkMatch[1].trim();
  // Key by the character people actually type (JIS form).
  const kanji = JOYO_VARIANTS[official] ?? official;
  const strokes = fix?.strokes ?? Number(cells[4]);
  const grade = cells[5].trim();
  const readingsCell = cells
    .slice(8)
    .join("||")
    // Footnotes may contain commas, so drop them before splitting.
    .replace(/<ref[^>]*\/>/g, "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, "")
    .split(/<br\s*\/?>/i)[0];
  const readings = readingsCell
    .replace(/<[^>]+>/g, "")
    .replace(/\{\{[^}]*\}\}/g, "")
    .split(/[、,]/)
    .map((r) => r.trim())
    .filter(Boolean);
  const on = [];
  const kun = [];
  // Readings in parentheses are the indented "special use" readings of the
  // official table (e.g. 雨 → (あま) only in 雨雲, 雨戸 …).
  const special = [];
  for (const raw of readings) {
    const isSpecial = /^（.*）$/.test(raw);
    const r = raw.replace(/^（|）$/g, "");
    if (/^[゠-ヿ]+$/.test(r)) on.push(r);
    else if (/^[぀-ゟ-]+$/.test(r)) kun.push(r);
    else throw new Error(`Unexpected reading "${raw}" for ${kanji}`);
    if (isSpecial) special.push(r);
  }
  return { kanji, official, strokes, grade: grade === "S" ? "S" : Number(grade), on, kun, special };
}

async function readSource() {
  // `--from <file>` re-uses a saved copy of the wikitext.
  const from = process.argv.indexOf("--from");
  if (from !== -1) return fs.readFileSync(process.argv[from + 1], "utf8");
  const res = await fetch(SOURCE_URL, {
    headers: { "User-Agent": "kanji-studio-data-script/1.0 (offline build helper)" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${SOURCE_URL}`);
  return res.text();
}

async function main() {
  const wikitext = await readSource();
  const rows = wikitext
    .split("\n")
    .filter((l) => /^\|\d+\|\|/.test(l))
    .map(parseRow)
    .filter(Boolean);
  if (rows.length !== 2136) throw new Error(`Expected 2136 jōyō kanji, parsed ${rows.length}`);
  const entries = {};
  for (const r of rows) {
    const entry = { on: r.on, kun: r.kun, strokes: r.strokes, grade: r.grade };
    if (r.special.length) entry.special = r.special;
    if (r.official !== r.kanji) entry.official = r.official;
    if (entries[r.kanji]) throw new Error(`Duplicate kanji ${r.kanji}`);
    entries[r.kanji] = entry;
  }
  const doc = {
    description:
      "Official readings of the 2,136 Jōyō kanji (常用漢字表, 2010). On'yomi in katakana, kun'yomi in hiragana; '-' separates okurigana. 'special' lists the indented limited-use readings.",
    source: "https://en.wikipedia.org/wiki/List_of_j%C5%8Dy%C5%8D_kanji (CC BY-SA 4.0), based on the official 常用漢字表 (内閣告示第2号, 2010)",
    extracted: new Date().toISOString().slice(0, 10),
    variants: JOYO_VARIANTS,
    kanji: entries,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 0).replace(/\},"/g, '},\n"'));
  console.log(`Wrote ${rows.length} kanji to ${path.relative(ROOT, OUT)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
