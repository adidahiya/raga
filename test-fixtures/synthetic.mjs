import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

export function resolveTestFfmpegBinary() {
  if (process.env.FFMPEG_PATH && existsSync(process.env.FFMPEG_PATH)) {
    return process.env.FFMPEG_PATH;
  }

  try {
    const staticPath = require("ffmpeg-static");
    if (typeof staticPath === "string" && existsSync(staticPath)) {
      return staticPath;
    }
  } catch {
    // Fall through to system ffmpeg
  }

  const probe = spawnSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 30_000 });
  if (probe.status === 0) {
    return "ffmpeg";
  }

  throw new Error(
    "No ffmpeg binary found for test fixture generation (checked FFMPEG_PATH, ffmpeg-static, and PATH).",
  );
}

function getFormatEncodingArgs(format) {
  switch (format) {
    case "mp3":
      return ["-c:a", "libmp3lame", "-b:a", "64k"];
    case "wav":
      return ["-c:a", "pcm_s16le"];
    case "aiff":
      return ["-c:a", "pcm_s16be"];
    case "flac":
      return ["-c:a", "flac", "-compression_level", "5"];
    default:
      throw new Error(`Unsupported synthetic audio format: ${format}`);
  }
}

function buildMetadataArgs(tags = {}) {
  const args = [];
  for (const [key, value] of Object.entries(tags)) {
    if (value !== undefined) {
      args.push("-metadata", `${key}=${String(value)}`);
    }
  }
  return args;
}

function runFfmpeg(args) {
  const ffmpegBin = resolveTestFfmpegBinary();
  const result = spawnSync(ffmpegBin, ["-y", "-hide_banner", "-loglevel", "error", ...args], {
    encoding: "utf8",
    timeout: 30_000,
  });
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed (exit ${String(result.status)}): ${result.stderr}`);
  }
}

/**
 * Generates a deterministic click/kick track at an exact BPM using 50ms 100Hz low-end pulses
 * (within the low-pass band used by web-audio-beat-detector).
 */
export function generateClickTrack({
  outputPath,
  bpm,
  durationSec = 8,
  format = "mp3",
  sampleRate = 44100,
  frequencyHz = 100,
  tags = {},
}) {
  const resolvedOut = resolve(outputPath);
  mkdirSync(dirname(resolvedOut), { recursive: true });

  const beatIntervalSec = 60 / bpm;
  const pulseDurationSec = 0.08;
  const silenceDurationSec = Math.max(0.01, beatIntervalSec - pulseDurationSec);
  const loopSizeSamples = Math.round(beatIntervalSec * sampleRate);
  const loopCount = Math.ceil(durationSec / beatIntervalSec) + 1;

  const filter = `[0:a]volume=6[pulse];[pulse][1:a]concat=n=2:v=0:a=1,aloop=loop=${String(loopCount)}:size=${String(loopSizeSamples)}[out]`;

  runFfmpeg([
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=${String(frequencyHz)}:sample_rate=${String(sampleRate)}:duration=${pulseDurationSec.toFixed(4)}`,
    "-f",
    "lavfi",
    "-i",
    `anullsrc=r=${String(sampleRate)}:cl=mono:d=${silenceDurationSec.toFixed(6)}`,
    "-filter_complex",
    filter,
    "-map",
    "[out]",
    "-t",
    String(durationSec),
    "-ar",
    String(sampleRate),
    "-ac",
    "1",
    ...getFormatEncodingArgs(format),
    ...buildMetadataArgs(tags),
    resolvedOut,
  ]);

  return resolvedOut;
}

/**
 * Generates a deterministic pure sine tone.
 */
export function generateTone({
  outputPath,
  frequencyHz = 440,
  durationSec = 2,
  format = "mp3",
  sampleRate = 44100,
  tags = {},
}) {
  const resolvedOut = resolve(outputPath);
  mkdirSync(dirname(resolvedOut), { recursive: true });

  runFfmpeg([
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=${String(frequencyHz)}:sample_rate=${String(sampleRate)}:duration=${String(durationSec)}`,
    "-ar",
    String(sampleRate),
    "-ac",
    "1",
    ...getFormatEncodingArgs(format),
    ...buildMetadataArgs(tags),
    resolvedOut,
  ]);

  return resolvedOut;
}

/**
 * Generates a minimal valid Swinsian XML plist referencing the supplied tracks.
 */
export function generateSwinsianLibraryXml({ outputPath, musicFolder, tracks }) {
  const resolvedOut = resolve(outputPath);
  mkdirSync(dirname(resolvedOut), { recursive: true });

  const escapeXml = (str) =>
    String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");

  const trackEntries = tracks
    .map((track) => {
      const location = track.location.startsWith("file://")
        ? track.location
        : pathToFileURL(resolve(track.location)).href;
      const bpmXml =
        track.bpm !== undefined ? `\n      <key>BPM</key><integer>${String(track.bpm)}</integer>` : "";
      return `    <key>${String(track.id)}</key>
    <dict>
      <key>Track ID</key><integer>${String(track.id)}</integer>
      <key>Persistent ID</key><string>${escapeXml(track.persistentId)}</string>
      <key>Name</key><string>${escapeXml(track.name)}</string>
      <key>Artist</key><string>${escapeXml(track.artist)}</string>
      <key>Album</key><string>${escapeXml(track.album ?? "Raga Test Fixtures")}</string>
      <key>Genre</key><string>${escapeXml(track.genre ?? "Electronic")}</string>${bpmXml}
      <key>Total Time</key><integer>${String(track.totalTimeMs ?? 8000)}</integer>
      <key>Play Count</key><integer>0</integer>
      <key>Date Added</key><date>2026-01-01T00:00:00Z</date>
      <key>Location</key><string>${escapeXml(location)}</string>
    </dict>`;
    })
    .join("\n");

  const playlistItems = tracks
    .map(
      (track) =>
        `        <dict><key>Track ID</key><integer>${String(track.id)}</integer></dict>`,
    )
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Major Version</key><integer>1</integer>
  <key>Minor Version</key><integer>0</integer>
  <key>Application Version</key><string>3.0</string>
  <key>Features</key><integer>5</integer>
  <key>Show Content Ratings</key><true/>
  <key>Music Folder</key><string>${escapeXml(pathToFileURL(resolve(musicFolder)).href)}</string>
  <key>Library Persistent ID</key><string>RAGA0000TEST0001</string>
  <key>Date</key><date>2026-01-01T00:00:00Z</date>
  <key>Tracks</key>
  <dict>
${trackEntries}
  </dict>
  <key>Playlists</key>
  <array>
    <dict>
      <key>Name</key><string>Test Fixtures</string>
      <key>Playlist ID</key><string>1</string>
      <key>Playlist Persistent ID</key><string>PLAYLIST00000001</string>
      <key>Playlist Items</key>
      <array>
${playlistItems}
      </array>
    </dict>
  </array>
</dict>
</plist>
`;

  writeFileSync(resolvedOut, xml, "utf8");
  return resolvedOut;
}
