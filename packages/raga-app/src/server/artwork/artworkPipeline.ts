import crypto from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { toLocationKey } from "@adahiya/raga-lib";
import { ByteVector, File as TaglibFile, Picture, PictureType } from "node-taglib-sharp";

import ffmpeg from "../common/ffmpeg.js";
import { truncateMtimeMs } from "../common/fileStats.js";
import type { NativeLibraryStore } from "../db/libraryStore.js";
import type { VolumeStatusMonitor } from "../volumeStatus.js";

const SIDECAR_FILENAMES = new Set([
  "cover.jpg",
  "cover.jpeg",
  "cover.png",
  "cover.webp",
  "folder.jpg",
  "folder.jpeg",
  "folder.png",
  "folder.webp",
  "front.jpg",
  "front.jpeg",
  "front.png",
  "front.webp",
]);

export type WebpResizer = (options: {
  inputPath: string;
  outputPath: string;
  size: number;
  quality: number;
}) => Promise<void>;

export type EmbeddedArtworkWriter = (
  audioFilePath: string,
  imageBytes: Buffer,
  mimeType: string,
) => Promise<void> | void;

export function computeArtworkHash(imageBytes: Buffer): string {
  return crypto.createHash("sha256").update(imageBytes).digest("hex").slice(0, 32);
}

export function buildArtworkScaleFilter(size: number): string {
  return `scale='min(${String(size)},iw)':'min(${String(size)},ih)':force_original_aspect_ratio=decrease:flags=lanczos`;
}

export function resizeImageToWebpWithFfmpeg({
  inputPath,
  outputPath,
  size,
  quality,
}: {
  inputPath: string;
  outputPath: string;
  size: number;
  quality: number;
}): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    ffmpeg(inputPath)
      .outputOptions([
        "-vf",
        buildArtworkScaleFilter(size),
        "-c:v",
        "libwebp",
        "-quality",
        String(quality),
        "-frames:v",
        "1",
      ])
      .output(outputPath)
      .on("end", () => {
        resolve();
      })
      .on("error", (err: Error) => {
        reject(err);
      })
      .run();
  });
}

/**
 * Content-addressed WebP artwork cache:
 * Writes `thumb/<hash>.webp` (256px, q85) and `full/<hash>.webp` (512px, q85).
 * Idempotent if both variants already exist on disk.
 */
export async function cacheArtworkVariants(options: {
  artworkDir: string;
  imageBytes: Buffer;
  resizeToWebp?: WebpResizer;
}): Promise<string> {
  const hash = computeArtworkHash(options.imageBytes);
  const thumbDir = path.join(options.artworkDir, "thumb");
  const fullDir = path.join(options.artworkDir, "full");
  mkdirSync(thumbDir, { recursive: true });
  mkdirSync(fullDir, { recursive: true });

  const thumbPath = path.join(thumbDir, `${hash}.webp`);
  const fullPath = path.join(fullDir, `${hash}.webp`);

  if (existsSync(thumbPath) && existsSync(fullPath)) {
    return hash;
  }

  const resizer = options.resizeToWebp ?? resizeImageToWebpWithFfmpeg;
  const nonce = `${String(process.pid)}-${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`;
  const tempInputPath = path.join(options.artworkDir, `.tmp-${hash}-${nonce}`);
  const tempThumbPath = path.join(thumbDir, `.${hash}.${nonce}.tmp.webp`);
  const tempFullPath = path.join(fullDir, `.${hash}.${nonce}.tmp.webp`);
  writeFileSync(tempInputPath, options.imageBytes);

  try {
    if (!existsSync(thumbPath)) {
      await resizer({
        inputPath: tempInputPath,
        outputPath: tempThumbPath,
        size: 256,
        quality: 85,
      });
      if (existsSync(tempThumbPath)) {
        renameSync(tempThumbPath, thumbPath);
      }
    }
    if (!existsSync(fullPath)) {
      await resizer({ inputPath: tempInputPath, outputPath: tempFullPath, size: 512, quality: 85 });
      if (existsSync(tempFullPath)) {
        renameSync(tempFullPath, fullPath);
      }
    }
  } finally {
    for (const p of [tempInputPath, tempThumbPath, tempFullPath]) {
      try {
        if (existsSync(p)) {
          unlinkSync(p);
        }
      } catch {
        // Ignore temp cleanup errors
      }
    }
  }

  return hash;
}

/**
 * Directory-level sidecar artwork guard (spec §2.3 / c9):
 * Sidecar cover art (`cover.*`, `folder.*`, `front.*`) is ONLY eligible for a directory
 * when all active tracks in that directory share the same non-empty `album` OR the same
 * non-empty `album_artist`. Mixed-album/singles folders return `null` so a single sidecar
 * image never bleeds across unrelated tracks.
 */
export function resolveEligibleSidecarArtworkPath(
  store: NativeLibraryStore,
  directoryPath: string,
): string | null {
  if (!existsSync(directoryPath)) {
    return null;
  }

  let sidecarPath: string | null = null;
  for (const entry of readdirSync(directoryPath)) {
    if (SIDECAR_FILENAMES.has(entry.toLowerCase())) {
      sidecarPath = path.join(directoryPath, entry);
      break;
    }
  }
  if (sidecarPath === null) {
    return null;
  }

  // Query all active tracks located directly inside directoryPath using escaped location_key
  const dirKey = toLocationKey(directoryPath);
  const dirKeyPrefix = dirKey.endsWith("/") ? dirKey : `${dirKey}/`;
  const escapedPrefix = dirKeyPrefix.replace(/[\\%_]/g, "\\$&");
  const tracksInDir = store.db
    .prepare<{ location: string; album: string; album_artist: string }>(
      "SELECT location, album, album_artist FROM tracks WHERE excluded = 0 AND location_key LIKE ? ESCAPE '\\'",
    )
    .all(`${escapedPrefix}%`)
    .filter((row) => toLocationKey(path.dirname(row.location)) === dirKey);

  if (tracksInDir.length === 0) {
    return null;
  }

  const albums = new Set(tracksInDir.map((t) => t.album.trim().toLowerCase()).filter(Boolean));
  const albumArtists = new Set(
    tracksInDir.map((t) => t.album_artist.trim().toLowerCase()).filter(Boolean),
  );

  const singleSharedAlbum =
    albums.size === 1 && tracksInDir.every((t) => t.album.trim().length > 0);
  const singleSharedAlbumArtist =
    albumArtists.size === 1 && tracksInDir.every((t) => t.album_artist.trim().length > 0);

  if (!singleSharedAlbum && !singleSharedAlbumArtist) {
    return null;
  }

  return sidecarPath;
}

function setTrackArtworkAndEnqueueCloudUpdate(
  store: NativeLibraryStore,
  input: {
    trackId: number;
    artworkHash: string;
    artworkSource: "embedded" | "sidecar";
    nowIso?: string;
  },
): void {
  const row = store.getTrackRowById(input.trackId);
  const changed = row?.artwork_hash !== input.artworkHash;
  store.tracks.setArtwork({
    id: input.trackId,
    artworkHash: input.artworkHash,
    artworkSource: input.artworkSource,
  });
  if (changed && row?.excluded === 0) {
    store.cloudSync.enqueueMutation(
      "track_technical_update",
      row.persistent_id,
      { artworkHash: input.artworkHash },
      input.nowIso ?? new Date().toISOString(),
    );
  }
}

export async function attachSidecarArtworkIfEligible(
  store: NativeLibraryStore,
  options: {
    directoryPath: string;
    artworkDir: string;
    resizeToWebp?: WebpResizer;
  },
): Promise<{ hash: string | null; updatedTrackIds: number[] }> {
  const sidecarPath = resolveEligibleSidecarArtworkPath(store, options.directoryPath);
  if (sidecarPath === null) {
    return { hash: null, updatedTrackIds: [] };
  }

  const imageBytes = readFileSync(sidecarPath);
  const hash = await cacheArtworkVariants({
    artworkDir: options.artworkDir,
    imageBytes,
    resizeToWebp: options.resizeToWebp,
  });

  const dirKey = toLocationKey(options.directoryPath);
  const dirKeyPrefix = dirKey.endsWith("/") ? dirKey : `${dirKey}/`;
  const escapedPrefix = dirKeyPrefix.replace(/[\\%_]/g, "\\$&");
  const eligibleTracks = store.db
    .prepare<{ id: number; location: string; artwork_source: string | null }>(
      "SELECT id, location, artwork_source FROM tracks WHERE excluded = 0 AND location_key LIKE ? ESCAPE '\\'",
    )
    .all(`${escapedPrefix}%`)
    .filter(
      (row) =>
        toLocationKey(path.dirname(row.location)) === dirKey && row.artwork_source !== "embedded",
    );

  const updatedTrackIds: number[] = [];
  const nowIso = new Date().toISOString();
  store.db.transaction(() => {
    for (const row of eligibleTracks) {
      setTrackArtworkAndEnqueueCloudUpdate(store, {
        trackId: row.id,
        artworkHash: hash,
        artworkSource: "sidecar",
        nowIso,
      });
      updatedTrackIds.push(row.id);
    }
  });

  return { hash, updatedTrackIds };
}

export function embedArtworkInAudioFile(
  audioFilePath: string,
  imageBytes: Buffer,
  mimeType: string,
): void {
  if (!existsSync(audioFilePath)) {
    throw new Error(`Audio file not found at ${audioFilePath}`);
  }
  const file = TaglibFile.createFromPath(audioFilePath);
  try {
    const pic = Picture.fromData(ByteVector.fromByteArray(imageBytes));
    pic.mimeType = mimeType;
    pic.type = PictureType.FrontCover;
    file.tag.pictures = [pic];
    file.save();
  } finally {
    file.dispose();
  }
}

/**
 * Online-only artwork replacement:
 * Embeds dropped image bytes into the audio file, generates WebP thumb/full variants,
 * and updates `artwork_hash` & `artwork_source = 'embedded'`.
 */
export async function replaceTrackArtwork(
  store: NativeLibraryStore,
  volumeStatus: VolumeStatusMonitor,
  options: {
    trackId: number;
    imageBytes: Buffer;
    mimeType: string;
    artworkDir: string;
    embedArtwork?: EmbeddedArtworkWriter;
    resizeToWebp?: WebpResizer;
  },
): Promise<{ artworkHash: string }> {
  const row = store.getTrackRowById(options.trackId);
  if (row === undefined || row.excluded === 1) {
    throw new Error(`Track ${String(options.trackId)} not found`);
  }

  if (!volumeStatus.isVolumeOnline(row.volume_path)) {
    throw new Error(`Cannot replace artwork while volume ${row.volume_path} is offline`);
  }

  const embed = options.embedArtwork ?? embedArtworkInAudioFile;
  await embed(row.location, options.imageBytes, options.mimeType);

  const artworkHash = await cacheArtworkVariants({
    artworkDir: options.artworkDir,
    imageBytes: options.imageBytes,
    resizeToWebp: options.resizeToWebp,
  });

  let nextMtimeMs = row.file_mtime_ms;
  let nextFileSize = row.file_size;
  if (existsSync(row.location)) {
    const stats = statSync(row.location);
    nextMtimeMs = truncateMtimeMs(stats.mtimeMs);
    nextFileSize = stats.size;
  }

  const now = new Date().toISOString();
  store.db.transaction(() => {
    store.tracks.updateEmbeddedArtwork({
      id: options.trackId,
      artworkHash,
      fileMtimeMs: nextMtimeMs,
      fileSize: nextFileSize,
      dateModified: now,
    });
    if (row.artwork_hash !== artworkHash) {
      store.cloudSync.enqueueMutation(
        "track_technical_update",
        row.persistent_id,
        { artworkHash },
        now,
      );
    }
  });

  return { artworkHash };
}

export interface ExtractedArtworkImage {
  imageBytes: Buffer;
  mimeType: string;
}

/**
 * Reads the primary embedded cover image from an audio file using `node-taglib-sharp`.
 * Returns `null` if the file cannot be read or contains no embedded pictures.
 */
export function extractEmbeddedArtworkFromFile(
  audioFilePath: string,
): ExtractedArtworkImage | null {
  if (!existsSync(audioFilePath)) {
    return null;
  }
  try {
    const file = TaglibFile.createFromPath(audioFilePath);
    try {
      const pictures = file.tag.pictures;
      if (pictures.length === 0) {
        return null;
      }
      const frontCover = pictures.find((p) => p.type === PictureType.FrontCover) ?? pictures[0];
      const rawBytes = Buffer.from(frontCover.data.toBase64String(), "base64");
      if (rawBytes.length === 0) {
        return null;
      }
      const mimeType = frontCover.mimeType.startsWith("image/")
        ? frontCover.mimeType
        : "image/jpeg";
      return { imageBytes: rawBytes, mimeType };
    } finally {
      file.dispose();
    }
  } catch {
    return null;
  }
}

export type ResolvedTrackArtwork =
  | { kind: "cached"; filePath: string; contentType: "image/webp"; hash: string }
  | { kind: "raw"; bytes: Buffer; contentType: string };

/**
 * Lazily extracts embedded (or eligible sidecar) artwork for a track on demand,
 * caches WebP thumb/full variants to disk, persists `artwork_hash` & `artwork_source` to SQLite,
 * and falls back to raw embedded bytes if WebP conversion fails.
 */
export async function resolveOrExtractTrackArtwork(
  store: NativeLibraryStore,
  volumeStatus: VolumeStatusMonitor | undefined,
  options: {
    trackId: number;
    artworkDir: string;
    size: "thumb" | "full";
    resizeToWebp?: WebpResizer;
  },
): Promise<ResolvedTrackArtwork | null> {
  const row = store.getTrackRowById(options.trackId);
  if (row === undefined || row.excluded === 1) {
    return null;
  }

  if (row.artwork_hash !== null) {
    const existingPath = path.join(options.artworkDir, options.size, `${row.artwork_hash}.webp`);
    if (existsSync(existingPath)) {
      return {
        kind: "cached",
        filePath: existingPath,
        contentType: "image/webp",
        hash: row.artwork_hash,
      };
    }
  }

  if (volumeStatus !== undefined && !volumeStatus.isVolumeOnline(row.volume_path)) {
    return null;
  }

  let extracted = extractEmbeddedArtworkFromFile(row.location);
  let source: "embedded" | "sidecar" = "embedded";

  if (extracted === null) {
    const sidecarPath = resolveEligibleSidecarArtworkPath(store, path.dirname(row.location));
    if (sidecarPath !== null && existsSync(sidecarPath)) {
      try {
        const bytes = readFileSync(sidecarPath);
        const ext = path.extname(sidecarPath).toLowerCase();
        const mimeType =
          ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
        extracted = { imageBytes: bytes, mimeType };
        source = "sidecar";
      } catch {
        extracted = null;
      }
    }
  }

  if (extracted === null) {
    return null;
  }

  try {
    const hash = await cacheArtworkVariants({
      artworkDir: options.artworkDir,
      imageBytes: extracted.imageBytes,
      resizeToWebp: options.resizeToWebp,
    });
    store.db.transaction(() => {
      setTrackArtworkAndEnqueueCloudUpdate(store, {
        trackId: row.id,
        artworkHash: hash,
        artworkSource: source,
      });
    });
    const cachedPath = path.join(options.artworkDir, options.size, `${hash}.webp`);
    if (existsSync(cachedPath)) {
      return {
        kind: "cached",
        filePath: cachedPath,
        contentType: "image/webp",
        hash,
      };
    }
  } catch {
    // Fall back to serving raw image bytes if ffmpeg WebP conversion fails on an unusual image
  }

  return {
    kind: "raw",
    bytes: extracted.imageBytes,
    contentType: extracted.mimeType,
  };
}
