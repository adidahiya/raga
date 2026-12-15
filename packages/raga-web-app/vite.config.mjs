import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import htmlPlugin from "vite-plugin-html-config";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const CC0_FIXTURES_DIR = join(REPO_ROOT, "test-fixtures", "audio");

const CONTENT_TYPES = {
  ".mp3": "audio/mpeg",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
};

/**
 * Serves committed CC0 audio clips and lazily-generated synthetic exact-BPM click tracks
 * under `/__fixtures__/*` with HTTP Range support for standalone web mode & Playwright tests.
 */
function audioFixturesPlugin() {
  let syntheticDirPromise;

  function ensureSyntheticFixtures() {
    if (syntheticDirPromise !== undefined) {
      return syntheticDirPromise;
    }
    syntheticDirPromise = (async () => {
      const dir = mkdtempSync(join(tmpdir(), "raga-web-fixtures-"));
      process.once("exit", () => {
        rmSync(dir, { recursive: true, force: true });
      });
      const modUrl = pathToFileURL(join(REPO_ROOT, "test-fixtures", "synthetic.mjs")).href;
      const { generateClickTrack } = await import(modUrl);
      generateClickTrack({
        outputPath: join(dir, "click-120.mp3"),
        bpm: 120,
        durationSec: 8,
        format: "mp3",
        tags: { title: "Click Track 120 BPM", artist: "Raga Synth", TBPM: 120 },
      });
      generateClickTrack({
        outputPath: join(dir, "click-128-untagged.mp3"),
        bpm: 128,
        durationSec: 16,
        format: "mp3",
        tags: { title: "Click Track 128 BPM (Untagged)", artist: "Raga Synth" },
      });
      return dir;
    })();
    return syntheticDirPromise;
  }

  function pipeFileStream(filePath, res, options) {
    const stream = createReadStream(filePath, options);
    stream.on("error", () => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end("Failed to read fixture");
      } else {
        res.destroy();
      }
    });
    res.on("close", () => {
      stream.destroy();
    });
    stream.pipe(res);
  }

  function createMiddleware() {
    return async (req, res, next) => {
      const urlPath = (req.url ?? "").split("?")[0];
      if (!urlPath.startsWith("/__fixtures__/")) {
        next();
        return;
      }

      let filename;
      try {
        filename = decodeURIComponent(urlPath.slice("/__fixtures__/".length));
      } catch {
        res.statusCode = 400;
        res.end("Malformed fixture path");
        return;
      }

      if (
        filename.length === 0 ||
        filename.includes("/") ||
        filename.includes("\\") ||
        filename.includes("..")
      ) {
        res.statusCode = 400;
        res.end("Invalid fixture path");
        return;
      }

      let filePath = join(CC0_FIXTURES_DIR, filename);
      if (!existsSync(filePath)) {
        const synthDir = await ensureSyntheticFixtures();
        filePath = join(synthDir, filename);
      }

      if (!existsSync(filePath)) {
        res.statusCode = 404;
        res.end("Fixture not found");
        return;
      }

      const stats = statSync(filePath);
      if (!stats.isFile()) {
        res.statusCode = 404;
        res.end("Fixture not found");
        return;
      }

      const { size } = stats;
      const contentType = CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
      const rangeHeader = req.headers.range;

      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Type", contentType);

      if (typeof rangeHeader === "string" && rangeHeader.startsWith("bytes=")) {
        const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, "").split("-");
        let start;
        let end;

        if (rawStart.length === 0) {
          const suffixLength = Number.parseInt(rawEnd ?? "", 10);
          if (Number.isNaN(suffixLength) || suffixLength <= 0 || size === 0) {
            res.statusCode = 416;
            res.setHeader("Content-Range", `bytes */${String(size)}`);
            res.end();
            return;
          }
          start = Math.max(0, size - suffixLength);
          end = size - 1;
        } else {
          start = Number.parseInt(rawStart, 10);
          const parsedEnd =
            rawEnd && rawEnd.length > 0 ? Number.parseInt(rawEnd, 10) : size - 1;
          end = Math.min(parsedEnd, size - 1);
        }

        if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= size || start > end) {
          res.statusCode = 416;
          res.setHeader("Content-Range", `bytes */${String(size)}`);
          res.end();
          return;
        }

        res.statusCode = 206;
        res.setHeader("Content-Range", `bytes ${String(start)}-${String(end)}/${String(size)}`);
        res.setHeader("Content-Length", String(end - start + 1));
        pipeFileStream(filePath, res, { start, end });
        return;
      }

      res.statusCode = 200;
      res.setHeader("Content-Length", String(size));
      pipeFileStream(filePath, res);
    };
  }

  return {
    name: "raga-audio-fixtures",
    configureServer(server) {
      server.middlewares.use(createMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createMiddleware());
    },
  };
}

// https://vitejs.dev/config
export default defineConfig({
  plugins: [
    audioFixturesPlugin(),
    htmlPlugin({
      // No electron-specific scripts for the standalone web app
    }),
    react(),
    tailwindcss(),
  ],
  publicDir: "./src/assets",
  build: {
    target: "esnext",
    outDir: "dist",
  },
  server: {
    port: 3000,
    open: false,
  },
  test: {
    exclude: ["e2e/**", "node_modules/**"],
  },
});
