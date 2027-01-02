#!/usr/bin/env node
/**
 * Benchmarks `ffmpeg -map 0:a:0 -c copy -f streamhash -hash sha256 -` across a local
 * music library folder (intended for darwin-arm64 validation on a real DJ library).
 *
 * Usage:
 *   node scripts/benchmark-streamhash.mjs /Volumes/Music --limit 200 --concurrency 2
 */
import { spawn } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

const AUDIO_EXTS = new Set([".mp3", ".flac", ".wav", ".aiff", ".aif", ".m4a", ".aac", ".ogg"]);

function parseArgs(argv) {
  const args = argv.slice(2);
  let dir = null;
  let limit = 200;
  let concurrency = 2;
  let ffmpegBin = process.env.FFMPEG_PATH || "ffmpeg";

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--limit" && args[i + 1]) {
      limit = Number.parseInt(args[++i], 10);
    } else if (a === "--concurrency" && args[i + 1]) {
      concurrency = Number.parseInt(args[++i], 10);
    } else if (a === "--ffmpeg" && args[i + 1]) {
      ffmpegBin = args[++i];
    } else if (!a.startsWith("-")) {
      dir = a;
    }
  }

  if (!dir) {
    process.stderr.write(
      "Usage: node scripts/benchmark-streamhash.mjs <music-folder> [--limit 200] [--concurrency 2]\n",
    );
    process.exit(1);
  }
  return { dir, limit, concurrency, ffmpegBin };
}

function collectFiles(rootDir, limit, out = []) {
  if (out.length >= limit) return out;
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    if (out.length >= limit) break;
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, limit, out);
    } else if (entry.isFile() && AUDIO_EXTS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

function hashFile(ffmpegBin, filePath) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const size = statSync(filePath).size;
    const child = spawn(
      ffmpegBin,
      [
        "-v",
        "error",
        "-i",
        filePath,
        "-map",
        "0:a:0",
        "-c",
        "copy",
        "-f",
        "streamhash",
        "-hash",
        "sha256",
        "-",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", reject);
    child.on("close", (code) => {
      const elapsedMs = performance.now() - start;
      if (code !== 0) {
        reject(new Error(`${filePath}: exit ${code}: ${stderr.trim()}`));
        return;
      }
      const m = /SHA256=([0-9a-fA-F]{64})/.exec(stdout);
      if (!m) {
        reject(new Error(`${filePath}: unexpected output: ${stdout.trim()}`));
        return;
      }
      resolve({
        filePath,
        ext: path.extname(filePath).toLowerCase(),
        size,
        elapsedMs,
        hash: m[1].toLowerCase(),
      });
    });
  });
}

async function main() {
  const { dir, limit, concurrency, ffmpegBin } = parseArgs(process.argv);
  const files = collectFiles(dir, limit);
  if (files.length === 0) {
    process.stdout.write(`No audio files found under ${dir}\n`);
    return;
  }

  const wallStart = performance.now();
  const results = [];
  let cursor = 0;

  async function worker() {
    while (cursor < files.length) {
      const idx = cursor++;
      results.push(await hashFile(ffmpegBin, files[idx]));
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
  const wallMs = performance.now() - wallStart;

  const times = results.map((r) => r.elapsedMs).sort((a, b) => a - b);
  const totalBytes = results.reduce((sum, r) => sum + r.size, 0);
  const p50 = times[Math.floor(times.length * 0.5)] ?? 0;
  const p95 = times[Math.floor(times.length * 0.95)] ?? 0;

  process.stdout.write(
    JSON.stringify(
      {
        platform: `${process.platform}-${process.arch}`,
        filesHashed: results.length,
        concurrency,
        totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
        wallSeconds: Number((wallMs / 1000).toFixed(2)),
        tracksPerSec: Number((results.length / (wallMs / 1000)).toFixed(2)),
        mbPerSec: Number((totalBytes / (1024 * 1024) / (wallMs / 1000)).toFixed(2)),
        p50Ms: Number(p50.toFixed(1)),
        p95Ms: Number(p95.toFixed(1)),
      },
      null,
      2,
    ) + "\n",
  );
}

main().catch((err) => {
  process.stderr.write(`${err.stack || err.message}\n`);
  process.exit(1);
});
