import crypto from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { toLocationKey } from "@adahiya/raga-lib";
import { ByteVector, File as TaglibFile, Picture, PictureType } from "node-taglib-sharp";

import ffmpeg from "../common/ffmpeg.js";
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
        `scale='min(${String(size)},iw)':'min(${String(size)},ih)':force_original_aspect_ratio=decrease`,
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
 * Writes `thumb/<hash>.webp` (96px, q80) and `full/<hash>.webp` (600px, q85).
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
  const tempInputPath = path.join(options.artworkDir, `.tmp-${hash}-${String(Date.now())}`);
  writeFileSync(tempInputPath, options.imageBytes);

  try {
    if (!existsSync(thumbPath)) {
      await resizer({ inputPath: tempInputPath, outputPath: thumbPath, size: 64, quality: 80 });
    }
    if (!existsSync(fullPath)) {
      await resizer({ inputPath: tempInputPath, outputPath: fullPath, size: 512, quality: 85 });
    }
  } finally {
    try {
      if (existsSync(tempInputPath)) {
        const fs = await import("node:fs");
        fs.unlinkSync(tempInputPath);
      }
    } catch {
      // Ignore temp cleanup errors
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
  store.db.transaction(() => {
    const stmt = store.db.prepare(
      "UPDATE tracks SET artwork_hash = ?, artwork_source = 'sidecar' WHERE id = ?",
    );
    for (const row of eligibleTracks) {
      stmt.run(hash, row.id);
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
    nextMtimeMs = Math.trunc(stats.mtimeMs);
    nextFileSize = stats.size;
  }

  const now = new Date().toISOString();
  store.db
    .prepare(
      `UPDATE tracks
       SET artwork_hash = ?, artwork_source = 'embedded', file_mtime_ms = ?, file_size = ?, date_modified = ?
       WHERE id = ?`,
    )
    .run(artworkHash, nextMtimeMs, nextFileSize, now, options.trackId);

  return { artworkHash };
}
