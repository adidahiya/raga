import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import ffmpeg from "fluent-ffmpeg";

import { log } from "./serverLogger";

const FFMPEG_BINARY_NAME = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";

function tryLoadFfmpegStaticPath(): string | undefined {
  try {
    // Support both Vite CJS bundles (Electron utility process) and native ESM (Vitest / Node)
    const resolverBase = typeof __filename === "string" ? __filename : import.meta.url;
    const req = createRequire(resolverBase);
    const resolved: unknown = req("ffmpeg-static");
    return typeof resolved === "string" && resolved !== "" ? resolved : undefined;
  } catch {
    return undefined;
  }
}

export function resolveFfmpegPath(): string | undefined {
  const envPath = process.env.FFMPEG_PATH;
  if (envPath && existsSync(envPath)) {
    return envPath;
  }

  // Packaged Electron builds ship ffmpeg via Forge extraResource under process.resourcesPath
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    const packagedPath = join(resourcesPath, FFMPEG_BINARY_NAME);
    if (existsSync(packagedPath)) {
      return packagedPath;
    }
  }

  const ffmpegStaticPath = tryLoadFfmpegStaticPath();
  if (ffmpegStaticPath !== undefined) {
    const unpackedPath = ffmpegStaticPath.replace("app.asar", "app.asar.unpacked");
    if (existsSync(unpackedPath)) {
      return unpackedPath;
    }
    if (existsSync(ffmpegStaticPath)) {
      return ffmpegStaticPath;
    }
  }

  const probe = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  if (probe.status === 0) {
    return "ffmpeg";
  }

  return undefined;
}

export const ffmpegPath = resolveFfmpegPath();
export const isFfmpegAvailable = ffmpegPath !== undefined;

if (ffmpegPath !== undefined) {
  log.debug(`Found ffmpeg at '${ffmpegPath}' ✅`);
  if (ffmpegPath !== "ffmpeg") {
    ffmpeg.setFfmpegPath(ffmpegPath);
  }
} else {
  log.error(`ffmpeg is not available ❌`);
}

export default ffmpeg;
