import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { AudioFormat } from "@adahiya/raga-types";

/**
 * Computes the HFS+-safe canonical lookup key for a POSIX path:
 * normalized separators + Unicode NFC + lowercase.
 */
export function toLocationKey(posixPath: string): string {
  return path.normalize(posixPath).normalize("NFC").toLowerCase();
}

/**
 * Extracts the macOS volume mount root ('/Volumes/<Name>') or '/' for internal disk paths.
 */
export function resolveVolumePath(fileOrFolderPath: string): string {
  const normalized = path.normalize(fileOrFolderPath);
  const match = /^\/Volumes\/([^/]+)/.exec(normalized);
  return match ? `/Volumes/${match[1]}` : "/";
}

/**
 * Encodes a POSIX file path as a Music.app / Rekordbox `file:///` URL.
 * Guarantees round-trip parity: `toMusicAppFileUrl(fileURLToPath(url)) === url`
 * for standard RFC 8089 `file:///` URLs including NFD accents, `&`, `#`, and spaces.
 */
export function toMusicAppFileUrl(posixPath: string): string {
  return pathToFileURL(posixPath).href;
}

/**
 * Decodes a Swinsian/Music.app `file://` URL to a verbatim POSIX path without Unicode normalization.
 */
export function fromMusicAppFileUrl(fileUrl: string): string {
  if (!fileUrl.startsWith("file://")) {
    return fileUrl;
  }
  return fileURLToPath(fileUrl);
}

/**
 * Accent-insensitive, case-insensitive, whitespace-collapsed normalization
 * used for SQLite `norm_*` columns and Smart Playlist text rules.
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Canonicalizes a comma-separated genre string into:
 * - `display`: trimmed ", " separated string (e.g. "House, Deep House")
 * - `normalized`: leading/trailing comma-wrapped normalized tokens (e.g. ",house,deep house,")
 */
export function canonicalizeGenre(input: string): { display: string; normalized: string } {
  const tokens = input
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (tokens.length === 0) {
    return { display: "", normalized: "" };
  }

  const display = tokens.join(", ");
  const normTokens = tokens.map((token) => normalizeSearchText(token)).filter(Boolean);
  const normalized = normTokens.length > 0 ? `,${normTokens.join(",")},` : "";
  return { display, normalized };
}

/**
 * Maps an audio file extension to a canonical lowercase AudioFormat.
 */
export function formatFromExtension(filePath: string): AudioFormat {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".mp3":
      return "mp3";
    case ".aif":
    case ".aiff":
      return "aiff";
    case ".flac":
      return "flac";
    case ".wav":
      return "wav";
    case ".m4a":
      return "m4a";
    case ".aac":
      return "aac";
    case ".ogg":
      return "ogg";
    default:
      return "mp3";
  }
}

/**
 * Maps canonical AudioFormat to Music.app / Rekordbox XML `Kind` string.
 */
export function kindFromFormat(format: AudioFormat): string {
  switch (format) {
    case "aiff":
      return "AIFF audio file";
    case "flac":
      return "FLAC audio file";
    case "wav":
      return "WAV audio file";
    case "m4a":
    case "aac":
      return "AAC audio file";
    case "ogg":
      return "OGG audio file";
    case "mp3":
    default:
      return "MPEG audio file";
  }
}

/**
 * Converts a Swinsian decimal `Persistent ID` string into a 16-char lowercase hex string
 * matching the legacy `convertSwinsianTrackToMusicAppTrack` formula (`parseInt(id, 10).toString(16)`),
 * so Rekordbox recognizes existing tracks exported by earlier versions of Raga.
 */
export function convertSwinsianPersistentIdToHex(rawPersistentId: string): string {
  const trimmed = rawPersistentId.trim();
  if (/^\d+$/.test(trimmed)) {
    return parseInt(trimmed, 10).toString(16).padStart(16, "0");
  }
  if (/^[0-9a-fA-F]{1,16}$/.test(trimmed)) {
    return trimmed.toLowerCase().padStart(16, "0");
  }
  return parseInt(trimmed, 10).toString(16).padStart(16, "0");
}
