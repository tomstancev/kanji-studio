// `npm run setup` — downloads the dictionary data (about 360 MB, cached in
// data/cache) and builds data/kanji.db and
// data/descriptions.db. Safe to re-run: cached files that
// pass their checks are reused. `npm run setup -- --refresh` downloads the
// (unversioned, weekly) Tatoeba sentence exports again.
import { spawnSync } from "node:child_process";
import { buildDatabase } from "./build-db.mjs";
import { buildDescriptionsDatabase } from "./build-descriptions.mjs";
import { ensureSource } from "./lib/download.mjs";
import { CACHE_DIR, SOURCES } from "./sources.mjs";

const refresh = process.argv.includes("--refresh");

function checkTools() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 13)) {
    console.error(`Node.js 22.13 or newer is required (found ${process.versions.node}).`);
    process.exit(1);
  }
  const ffmpeg = spawnSync("ffmpeg", ["-hide_banner", "-version"], { encoding: "utf8" });
  if (ffmpeg.status !== 0) {
    console.warn("! ffmpeg was not found. Lookups work without it, but video export and audio need ffmpeg on your PATH.");
  } else if (!/--enable-libx264/.test(ffmpeg.stdout)) {
    console.warn("! Your ffmpeg build has no libx264 encoder, which the MP4 export needs.");
  }
}

async function main() {
  checkTools();
  console.log("Downloading data sources (cached in data/cache)…");
  for (const [name, source] of Object.entries(SOURCES)) {
    const versioned = Boolean(source.sha256);
    await ensureSource(name, source, CACHE_DIR, { force: refresh && !versioned });
  }
  console.log("Building the kanji database…");
  buildDatabase();
  console.log("Building the description database…");
  buildDescriptionsDatabase();
  console.log("\nSetup complete. Start the app with:  npm start");
}

main().catch((err) => {
  console.error(`\nSetup failed: ${err.message}`);
  console.error("Check your internet connection and run `npm run setup` again; finished downloads are kept.");
  process.exit(1);
});
