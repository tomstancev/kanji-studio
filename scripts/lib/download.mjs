// Download helpers for the setup script: streaming download with progress,
// gunzip/bunzip2 and checksum verification.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import Bunzip from "seek-bzip";

function formatMB(bytes) {
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

export async function sha256File(file) {
  const hash = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest("hex");
}

async function downloadTo(url, dest, label) {
  const res = await fetch(url, { headers: { "User-Agent": "kanji-studio-setup/1.0" } });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${url}`);
  const total = Number(res.headers.get("content-length")) || 0;
  let received = 0;
  let lastPrint = 0;
  const body = Readable.fromWeb(res.body);
  body.on("data", (chunk) => {
    received += chunk.length;
    const now = Date.now();
    if (process.stdout.isTTY && now - lastPrint > 500) {
      lastPrint = now;
      const pct = total ? ` ${((received / total) * 100).toFixed(0)}%` : "";
      process.stdout.write(`\r  ${label}: ${formatMB(received)}${pct}   `);
    }
  });
  await pipeline(body, fs.createWriteStream(dest));
  if (process.stdout.isTTY) process.stdout.write("\r");
  return received;
}

/**
 * Ensures `source` exists under `cacheDir`, downloading and unpacking it if
 * needed. Returns the absolute path of the ready-to-use file.
 */
export async function ensureSource(name, source, cacheDir, { force = false } = {}) {
  const target = path.join(cacheDir, source.file);
  fs.mkdirSync(path.dirname(target), { recursive: true });

  if (!force && fs.existsSync(target) && fs.statSync(target).size >= (source.minBytes ?? 1)) {
    if (!source.sha256 || (await sha256File(target)) === source.sha256) {
      console.log(`  ✓ ${name} (cached)`);
      return target;
    }
    console.log(`  ! ${name}: checksum changed, downloading again`);
  }

  // Download and unpack next to the target, verify, then move into place,
  // so an interrupted or corrupt download never looks like a cached file.
  const tmp = `${target}.download`;
  const part = `${target}.part`;
  let bytes;
  try {
    bytes = await downloadTo(source.url, tmp, name);
    if (source.gunzip) {
      await pipeline(fs.createReadStream(tmp), zlib.createGunzip(), fs.createWriteStream(part));
    } else if (source.bunzip2) {
      fs.writeFileSync(part, Bunzip.decode(fs.readFileSync(tmp)));
    } else {
      fs.renameSync(tmp, part);
    }
    const size = fs.statSync(part).size;
    if (size < (source.minBytes ?? 1)) throw new Error(`${name}: file too small (${size} bytes)`);
    if (source.sha256) {
      const digest = await sha256File(part);
      if (digest !== source.sha256) {
        throw new Error(`${name}: checksum mismatch (expected ${source.sha256}, got ${digest})`);
      }
    }
    fs.renameSync(part, target);
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(part, { force: true });
  }
  console.log(`  ✓ ${name} (${formatMB(bytes)} downloaded)`);
  return target;
}
