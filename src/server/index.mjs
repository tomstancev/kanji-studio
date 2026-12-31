// Entry point: `npm start`. Serves the app on http://localhost:3000 (local
// machine only unless HOST is set).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.mjs";
import { MissingDatabaseError, openDatabase } from "./db.mjs";
import { createDescriptionService } from "./description/service.mjs";
import { openDescriptionStore } from "./description/store.mjs";
import { createKanjiService } from "./kanji-service.mjs";
import { createTtsService } from "./tts.mjs";
import { createExporter } from "./video/exporter.mjs";
import { registerFonts } from "./video/canvas.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DATA_DIR = process.env.DATA_DIR ?? path.join(ROOT, "data");
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1";

let db;
try {
  db = openDatabase(path.join(DATA_DIR, "kanji.db"));
} catch (err) {
  if (err instanceof MissingDatabaseError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
registerFonts();

const kanji = createKanjiService(db);
const tts = createTtsService({ cacheDir: path.join(DATA_DIR, "tts-cache") });
const exporter = createExporter({ exportDir: path.join(DATA_DIR, "exports"), kanji, tts });
const meta = { built: db.meta("built"), attribution: JSON.parse(db.meta("attribution") ?? "[]") };
const store = openDescriptionStore(path.join(DATA_DIR, "descriptions.db"));
if (!store) console.warn('The Descriptions tab needs data/descriptions.db. Run "npm run setup" to build it.');
const descriptions = store && createDescriptionService({ db, kanji, store });
const app = createApp({ kanji, tts, exporter, descriptions, meta });

const server = app.listen(PORT, HOST, () => {
  const shown = HOST === "0.0.0.0" || HOST === "::" ? "localhost" : HOST;
  console.log(`Kanji Studio running at http://${shown}:${PORT}`);
});
server.on("error", (err) => {
  console.error(err.code === "EADDRINUSE" ? `Port ${PORT} is in use. Try PORT=3001 npm start` : err.message);
  process.exit(1);
});

const shutdown = () => {
  server.close();
  db.close();
  store?.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
