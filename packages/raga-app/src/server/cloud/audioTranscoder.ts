import { spawn } from "node:child_process";
import { renameSync, statSync, unlinkSync } from "node:fs";

import { resolveFfmpegPath } from "../common/ffmpeg.js";
import { truncateMtimeMs } from "../common/fileStats.js";

export class SourceFileChangedError extends Error {
  constructor(filePath: string) {
    super(`Source audio file changed during cloud processing: ${filePath}`);
    this.name = "SourceFileChangedError";
  }
}

export interface FileStatSnapshot {
  mtimeMs: number;
  size: number;
}

export function snapshotFileStat(filePath: string): FileStatSnapshot {
  const s = statSync(filePath);
  return {
    mtimeMs: truncateMtimeMs(s.mtimeMs),
    size: s.size,
  };
}

function getFfmpegBinary(): string {
  const bin = resolveFfmpegPath();
  if (bin === undefined) {
    throw new Error("ffmpeg binary not found; cannot hash or transcode audio for Cloud Sync");
  }
  return bin;
}

function runFfmpeg(
  args: string[],
  signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const bin = getFfmpegBinary();
    const child = spawn(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      signal,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

    child.on("error", (err) => {
      reject(err);
    });

    child.on("close", (code, sig) => {
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(
          new Error(
            `ffmpeg exited with code ${String(code)} (signal ${String(sig)}): ${stderr.trim()}`,
          ),
        );
      }
    });
  });
}

/**
 * Computes a tag- and artwork-invariant SHA-256 hash of the primary audio stream
 * using `ffmpeg -map 0:a:0 -c copy -f streamhash -hash sha256 -` (Spec §2.3 & §5.1).
 *
 * Editing ID3/Vorbis/MP4 tags or replacing embedded cover art leaves this hash
 * bit-for-bit identical, avoiding unnecessary cloud audio re-uploads.
 */
export async function computeAudioStreamHash(
  filePath: string,
  signal?: AbortSignal,
): Promise<{ hash: string; stat: FileStatSnapshot }> {
  const before = snapshotFileStat(filePath);
  const { stdout } = await runFfmpeg(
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
    signal,
  );
  const after = snapshotFileStat(filePath);
  if (after.mtimeMs !== before.mtimeMs || after.size !== before.size) {
    throw new SourceFileChangedError(filePath);
  }

  const match = /SHA256=([0-9a-fA-F]{64})/.exec(stdout);
  if (match?.[1] === undefined) {
    throw new Error(`Failed to parse streamhash SHA256 output for ${filePath}: ${stdout.trim()}`);
  }

  return {
    hash: match[1].toLowerCase(),
    stat: after,
  };
}

/**
 * Encodes the primary audio stream to 192 kbps AAC-LC inside a faststart M4A container
 * (`moov` atom before `mdat`, metadata and cover art stripped) for R2 cloud streaming
 * (Spec §5.1). Verifies pre/post `statSync` so concurrent local edits abort cleanly.
 */
export async function transcodeToCloudAac(
  inputPath: string,
  outputPath: string,
  signal?: AbortSignal,
): Promise<{ bytes: number; sourceStat: FileStatSnapshot }> {
  const before = snapshotFileStat(inputPath);
  const tmpPath = `${outputPath}.tmp-${String(process.pid)}-${String(Date.now())}`;

  try {
    await runFfmpeg(
      [
        "-v",
        "error",
        "-y",
        "-i",
        inputPath,
        "-map",
        "0:a:0",
        "-map_metadata",
        "-1",
        "-vn",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "44100",
        "-ac",
        "2",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        tmpPath,
      ],
      signal,
    );

    const after = snapshotFileStat(inputPath);
    if (after.mtimeMs !== before.mtimeMs || after.size !== before.size) {
      throw new SourceFileChangedError(inputPath);
    }

    renameSync(tmpPath, outputPath);
    const outStat = statSync(outputPath);
    return {
      bytes: outStat.size,
      sourceStat: after,
    };
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}
