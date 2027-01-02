import crypto from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { formatFromExtension, resolveVolumePath, toLocationKey } from "@adahiya/raga-lib";
import type { AudioFormat, WatchedFolder } from "@adahiya/raga-types";
import {
  File as TaglibFile,
  Id3v2FrameClassType,
  type Id3v2PopularimeterFrame,
  type Id3v2Tag,
  type Id3v2TextInformationFrame,
  TagTypes,
} from "node-taglib-sharp";

import { attachSidecarArtworkIfEligible, type WebpResizer } from "../artwork/artworkPipeline.js";
import { truncateMtimeMs } from "../common/fileStats.js";
import {
  buildTrackIngestPayloadFromRow,
  diffExternalDiskUpdate,
} from "../db/cloudSyncRepository.js";
import type { NativeLibraryStore, TrackRow } from "../db/libraryStore.js";
import { type FileTagWriter, flushDirtyTagsForVolumes } from "../tags/tagService.js";
import type { VolumeStatusMonitor } from "../volumeStatus.js";

const AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".aiff",
  ".aif",
  ".flac",
  ".wav",
  ".m4a",
  ".aac",
  ".ogg",
]);

export interface ParsedAudioMetadata {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  grouping: string;
  comments: string;
  year: number | null;
  trackNumber: number | null;
  bpm: number | null;
  rating: number;
  codec: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  durationMs: number | null;
}

export type AudioMetadataReader = (filePath: string) => Promise<ParsedAudioMetadata>;

/**
 * Default metadata reader using `node-taglib-sharp` (reads ID3v2 TBPM frames verbatim
 * so decimal BPMs like 124.5 are preserved without integer truncation).
 */
export function defaultReadAudioMetadata(filePath: string): Promise<ParsedAudioMetadata> {
  try {
    const file = TaglibFile.createFromPath(filePath);
    try {
      let bpm: number | null = file.tag.beatsPerMinute > 0 ? file.tag.beatsPerMinute : null;
      let rating = 0;

      const id3v2Tag = file.getTag(TagTypes.Id3v2, false) as Id3v2Tag | undefined;
      if (id3v2Tag !== undefined) {
        const tbpmFrames = id3v2Tag.getFramesByClassType<Id3v2TextInformationFrame>(
          Id3v2FrameClassType.TextInformationFrame,
        );
        const tbpm = tbpmFrames.find((f) => f.frameId.toString() === "TBPM");
        const rawTbpm = tbpm?.text[0];
        if (rawTbpm !== undefined) {
          const parsedBpm = Number.parseFloat(rawTbpm);
          if (Number.isFinite(parsedBpm) && parsedBpm > 0) {
            bpm = Math.round(parsedBpm * 100) / 100;
          }
        }

        const popm = id3v2Tag
          .getFramesByClassType<Id3v2PopularimeterFrame>(Id3v2FrameClassType.PopularimeterFrame)
          .shift();
        if (popm !== undefined && popm.rating > 0) {
          rating = Math.min(100, Math.round((popm.rating / 255) * 100));
        }
      }

      return Promise.resolve({
        title: file.tag.title || path.basename(filePath, path.extname(filePath)),
        artist: file.tag.performers.join(", "),
        album: file.tag.album || "",
        albumArtist: file.tag.albumArtists.join(", "),
        genre: file.tag.genres.join(", "),
        grouping: file.tag.grouping || "",
        comments: file.tag.comment || "",
        year: file.tag.year > 0 ? file.tag.year : null,
        trackNumber: file.tag.track > 0 ? file.tag.track : null,
        bpm,
        rating,
        codec: file.properties.description || null,
        bitrate: file.properties.audioBitrate > 0 ? file.properties.audioBitrate : null,
        sampleRate: file.properties.audioSampleRate > 0 ? file.properties.audioSampleRate : null,
        bitDepth: file.properties.bitsPerSample > 0 ? file.properties.bitsPerSample : null,
        durationMs:
          file.properties.durationMilliseconds > 0
            ? Math.round(file.properties.durationMilliseconds)
            : null,
      });
    } finally {
      file.dispose();
    }
  } catch {
    return Promise.resolve({
      title: path.basename(filePath, path.extname(filePath)),
      artist: "",
      album: "",
      albumArtist: "",
      genre: "",
      grouping: "",
      comments: "",
      year: null,
      trackNumber: null,
      bpm: null,
      rating: 0,
      codec: null,
      bitrate: null,
      sampleRate: null,
      bitDepth: null,
      durationMs: null,
    });
  }
}

interface DiskFileEntry {
  filePath: string;
  locationKey: string;
  volumePath: string;
  watchedFolderId: number;
  fileSize: number;
  fileMtimeMs: number;
  fileIno: string;
  format: AudioFormat;
}

function walkAudioFiles(
  rootDir: string,
  watchedFolderId: number,
  volumePath: string,
): { files: DiskFileEntry[]; directories: Set<string>; unreadableDirKeys: Set<string> } {
  const files: DiskFileEntry[] = [];
  const directories = new Set<string>();
  const unreadableDirKeys = new Set<string>();
  const stack: string[] = [rootDir];

  while (stack.length > 0) {
    const dir = stack.pop()!;
    directories.add(dir);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      unreadableDirKeys.add(toLocationKey(dir));
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!AUDIO_EXTENSIONS.has(ext)) {
          continue;
        }
        try {
          const st = statSync(fullPath);
          files.push({
            filePath: fullPath,
            locationKey: toLocationKey(fullPath),
            volumePath,
            watchedFolderId,
            fileSize: st.size,
            fileMtimeMs: truncateMtimeMs(st.mtimeMs),
            fileIno: String(st.ino),
            format: formatFromExtension(fullPath),
          });
        } catch {
          // File disappeared mid-walk
        }
      }
    }
  }

  return { files, directories, unreadableDirKeys };
}

export interface ReconcileScopeOptions {
  /** Specific watched folders to reconcile (defaults to all enabled watched folders) */
  folders?: WatchedFolder[];
  bypassCircuitBreaker?: boolean;
  /** Minimum active track count before circuit breaker trips (default 10 per spec) */
  circuitBreakerMinTracks?: number;
  artworkDir?: string;
  readMetadata?: AudioMetadataReader;
  fileTagWriter?: FileTagWriter;
  resizeToWebp?: WebpResizer;
  onTrackCommitted?: (trackId: number) => void;
  onProgress?: (progress: {
    folderId: number;
    scanned: number;
    total?: number;
    phase: "flushing" | "walking" | "parsing" | "done";
  }) => void;
}

export interface ReconcileScopeResult {
  ingestedCount: number;
  updatedCount: number;
  movedCount: number;
  markedMissingCount: number;
  skippedOfflineFolderIds: number[];
  circuitBreakerTrippedFolderIds: number[];
}

/**
 * Reconciles watched folders against SQLite:
 * 1. Offline safety: skips any folder whose volume is offline or root path missing (never marks tracks missing).
 * 2. Dirty-tag flush first: flushes `tags_dirty = 1` on online volumes before reading disk tags so Raga edits win.
 * 3. Cross-folder volume-scoped inode rename matching: matches vanished tracks (active OR tombstoned)
 *    by `(volume_path, file_ino)` across all reconciled folders on the same volume.
 * 4. Tombstone non-reingest & moved-tombstone preservation (`excluded = 1` stays `1`).
 * 5. Circuit breaker: if >= 50% of active tracks in a folder (>= `circuitBreakerMinTracks`) would be marked
 *    missing, aborts missing-marking for that folder unless `bypassCircuitBreaker: true`.
 */
export async function reconcileScope(
  store: NativeLibraryStore,
  volumeStatus: VolumeStatusMonitor,
  options: ReconcileScopeOptions = {},
): Promise<ReconcileScopeResult> {
  const folders = options.folders ?? store.getWatchedFolders().filter((f) => f.enabled);
  const readMetadata = options.readMetadata ?? defaultReadAudioMetadata;
  const circuitBreakerMinTracks = options.circuitBreakerMinTracks ?? 10;

  const result: ReconcileScopeResult = {
    ingestedCount: 0,
    updatedCount: 0,
    movedCount: 0,
    markedMissingCount: 0,
    skippedOfflineFolderIds: [],
    circuitBreakerTrippedFolderIds: [],
  };

  // Step 1: Filter to online folders only (offline safety)
  const onlineFolders: WatchedFolder[] = [];
  for (const folder of folders) {
    if (!volumeStatus.isVolumeOnline(folder.volumePath) || !existsSync(folder.path)) {
      result.skippedOfflineFolderIds.push(folder.id);
      continue;
    }
    onlineFolders.push(folder);
  }

  if (onlineFolders.length === 0) {
    return result;
  }

  // Step 2: Flush tags_dirty on online volumes BEFORE walking/parsing so Raga edits win
  const onlineVolumes = Array.from(new Set(onlineFolders.map((f) => f.volumePath)));
  for (const folder of onlineFolders) {
    options.onProgress?.({ folderId: folder.id, scanned: 0, phase: "flushing" });
  }
  await flushDirtyTagsForVolumes(store, volumeStatus, onlineVolumes, {
    fileTagWriter: options.fileTagWriter,
    onTrackCommitted: options.onTrackCommitted,
  });

  // Step 3: Walk all online folders together (enables cross-folder same-volume inode matching!)
  const diskFilesByLocationKey = new Map<string, DiskFileEntry>();
  const allDirectories = new Set<string>();
  const diskKeysByFolderId = new Map<number, Set<string>>();
  const unreadableDirKeysByFolderId = new Map<number, Set<string>>();

  for (const folder of onlineFolders) {
    options.onProgress?.({ folderId: folder.id, scanned: 0, phase: "walking" });
    const walked = walkAudioFiles(folder.path, folder.id, folder.volumePath);
    const folderKeys = new Set<string>();
    for (const file of walked.files) {
      diskFilesByLocationKey.set(file.locationKey, file);
      folderKeys.add(file.locationKey);
    }
    diskKeysByFolderId.set(folder.id, folderKeys);
    unreadableDirKeysByFolderId.set(folder.id, walked.unreadableDirKeys);
    for (const dir of walked.directories) {
      allDirectories.add(dir);
    }
  }

  // Load all DB tracks (both active and tombstoned!) so we respect tombstones and match moved inodes
  const allDbRows = store.db.prepare<TrackRow>("SELECT * FROM tracks").all();
  const dbRowByLocationKey = new Map<string, TrackRow>();
  const onlineFolderIds = new Set(onlineFolders.map((f) => f.id));

  for (const row of allDbRows) {
    dbRowByLocationKey.set(row.location_key, row);
  }

  // Identify vanished tracks belonging to reconciled online folders whose location_key is no longer on disk
  const vanishedByVolumeIno = new Map<string, TrackRow>();
  const vanishedByFolderId = new Map<number, TrackRow[]>();

  for (const row of allDbRows) {
    if (row.watched_folder_id === null || !onlineFolderIds.has(row.watched_folder_id)) {
      continue;
    }
    if (!diskFilesByLocationKey.has(row.location_key)) {
      if (row.file_ino !== null && row.file_ino.length > 0) {
        vanishedByVolumeIno.set(`${row.volume_path}::${row.file_ino}`, row);
      }
      if (row.excluded === 0 && row.file_status === "ok") {
        const list = vanishedByFolderId.get(row.watched_folder_id) ?? [];
        list.push(row);
        vanishedByFolderId.set(row.watched_folder_id, list);
      }
    }
  }

  const matchedVanishedIds = new Set<number>();
  const now = new Date().toISOString();

  // Step 4: Process every discovered file on disk
  let processed = 0;
  const totalFiles = diskFilesByLocationKey.size;

  for (const diskFile of diskFilesByLocationKey.values()) {
    processed += 1;
    options.onProgress?.({
      folderId: diskFile.watchedFolderId,
      scanned: processed,
      total: totalFiles,
      phase: "parsing",
    });

    const existing = dbRowByLocationKey.get(diskFile.locationKey);
    if (existing !== undefined) {
      // Tombstone non-reingest: never resurrect excluded = 1 tracks
      if (existing.excluded === 1) {
        continue;
      }

      // Existing active track: refresh file_status / inode / watched_folder_id, and re-read tags only if mtime changed and tags_dirty === 0
      const mtimeChanged =
        existing.file_mtime_ms === null || existing.file_mtime_ms !== diskFile.fileMtimeMs;
      const needsStatusOrInoUpdate =
        existing.file_status !== "ok" ||
        existing.file_ino !== diskFile.fileIno ||
        existing.watched_folder_id !== diskFile.watchedFolderId;

      if (mtimeChanged && existing.tags_dirty === 0) {
        const meta = await readMetadata(diskFile.filePath);
        store.db.transaction(() => {
          store.tracks.updateFromDiskMetadata({
            id: existing.id,
            watchedFolderId: diskFile.watchedFolderId,
            fileSize: diskFile.fileSize,
            fileMtimeMs: diskFile.fileMtimeMs,
            fileIno: diskFile.fileIno,
            format: diskFile.format,
            codec: meta.codec,
            bitrate: meta.bitrate,
            sampleRate: meta.sampleRate,
            bitDepth: meta.bitDepth,
            durationMs: meta.durationMs,
            title: meta.title,
            artist: meta.artist,
            album: meta.album,
            albumArtist: meta.albumArtist,
            genre: meta.genre,
            grouping: meta.grouping,
            comments: meta.comments,
            year: meta.year,
            trackNumber: meta.trackNumber,
            bpm: meta.bpm,
            dateModified: now,
          });
          const updatedRow = store.getTrackRowById(existing.id);
          if (updatedRow !== undefined) {
            const diff = diffExternalDiskUpdate(existing, {
              format: updatedRow.format,
              bitrate: updatedRow.bitrate,
              sampleRate: updatedRow.sample_rate,
              durationMs: updatedRow.duration_ms,
              title: updatedRow.title,
              artist: updatedRow.artist,
              album: updatedRow.album,
              albumArtist: updatedRow.album_artist,
              genre: updatedRow.genre,
              grouping: updatedRow.grouping,
              comments: updatedRow.comments,
              year: updatedRow.year,
              trackNumber: updatedRow.track_number,
              bpm: updatedRow.bpm,
            });
            if (diff.hasTagChanges) {
              store.cloudSync.enqueueMutation(
                "track_patch",
                existing.persistent_id,
                { fields: diff.tagPatch },
                now,
              );
            }
            if (diff.hasTechnicalChanges) {
              store.cloudSync.enqueueMutation(
                "track_technical_update",
                existing.persistent_id,
                diff.technicalPatch,
                now,
              );
            }
          }
        });
        result.updatedCount += 1;
        options.onTrackCommitted?.(existing.id);
      } else if (needsStatusOrInoUpdate) {
        store.tracks.updateFileStatusAndInode({
          id: existing.id,
          watchedFolderId: diskFile.watchedFolderId,
          fileSize: diskFile.fileSize,
          fileIno: diskFile.fileIno,
        });
        result.updatedCount += 1;
        options.onTrackCommitted?.(existing.id);
      }
      continue;
    }

    // Not at existing location_key — check cross-folder same-volume inode match!
    const inoKey = `${diskFile.volumePath}::${diskFile.fileIno}`;
    const movedRow = vanishedByVolumeIno.get(inoKey);
    if (movedRow !== undefined && !matchedVanishedIds.has(movedRow.id)) {
      matchedVanishedIds.add(movedRow.id);
      store.tracks.moveLocation({
        id: movedRow.id,
        location: diskFile.filePath,
        locationKey: diskFile.locationKey,
        volumePath: diskFile.volumePath,
        watchedFolderId: diskFile.watchedFolderId,
        fileSize: diskFile.fileSize,
        fileMtimeMs: diskFile.fileMtimeMs,
      });
      result.movedCount += 1;
      if (movedRow.excluded === 0) {
        options.onTrackCommitted?.(movedRow.id);
      }
      continue;
    }

    // Brand-new audio file -> ingest
    const meta = await readMetadata(diskFile.filePath);
    const persistentId = crypto.randomBytes(8).toString("hex");

    const newTrackId = store.db.transaction(() => {
      const insertedId = store.tracks.insertDiscoveredTrack({
        persistentId,
        location: diskFile.filePath,
        locationKey: diskFile.locationKey,
        volumePath: diskFile.volumePath,
        watchedFolderId: diskFile.watchedFolderId,
        fileSize: diskFile.fileSize,
        fileMtimeMs: diskFile.fileMtimeMs,
        fileIno: diskFile.fileIno,
        format: diskFile.format,
        codec: meta.codec,
        bitrate: meta.bitrate,
        sampleRate: meta.sampleRate,
        bitDepth: meta.bitDepth,
        durationMs: meta.durationMs,
        title: meta.title,
        artist: meta.artist,
        album: meta.album,
        albumArtist: meta.albumArtist,
        genre: meta.genre,
        grouping: meta.grouping,
        comments: meta.comments,
        year: meta.year,
        trackNumber: meta.trackNumber,
        bpm: meta.bpm,
        rating: meta.rating,
        dateAdded: now,
        dateModified: now,
      });
      const insertedRow = store.getTrackRowById(insertedId);
      if (insertedRow !== undefined) {
        store.cloudSync.enqueueMutation(
          "track_ingest",
          insertedRow.persistent_id,
          buildTrackIngestPayloadFromRow(insertedRow),
          now,
        );
      }
      return insertedId;
    });
    result.ingestedCount += 1;
    options.onTrackCommitted?.(newTrackId);
  }

  // Step 5: Mark unmatched vanished active tracks as missing — guarded by online re-check, unreadable dirs, and Circuit Breaker
  for (const folder of onlineFolders) {
    // Re-check volume/folder availability immediately before marking tracks missing (guards mid-scan unplug)
    if (!volumeStatus.isVolumeOnline(folder.volumePath) || !existsSync(folder.path)) {
      result.skippedOfflineFolderIds.push(folder.id);
      continue;
    }

    const unreadableDirs = unreadableDirKeysByFolderId.get(folder.id) ?? new Set<string>();
    const isUnderUnreadableDir = (locationKey: string): boolean => {
      for (const dirKey of unreadableDirs) {
        const prefix = dirKey.endsWith("/") ? dirKey : `${dirKey}/`;
        if (locationKey === dirKey || locationKey.startsWith(prefix)) {
          return true;
        }
      }
      return false;
    };

    const activeInFolder =
      store.db
        .prepare<{
          cnt: number;
        }>("SELECT COUNT(*) AS cnt FROM tracks WHERE excluded = 0 AND watched_folder_id = ?")
        .get(folder.id)?.cnt ?? 0;

    const vanishedUnmatched = (vanishedByFolderId.get(folder.id) ?? []).filter(
      (row) => !matchedVanishedIds.has(row.id) && !isUnderUnreadableDir(row.location_key),
    );

    if (vanishedUnmatched.length > 0) {
      const ratio = activeInFolder > 0 ? vanishedUnmatched.length / activeInFolder : 0;
      const shouldTrip =
        !options.bypassCircuitBreaker && activeInFolder >= circuitBreakerMinTracks && ratio >= 0.5;

      if (shouldTrip) {
        result.circuitBreakerTrippedFolderIds.push(folder.id);
      } else {
        store.db.transaction(() => {
          for (const row of vanishedUnmatched) {
            store.tracks.markMissing(row.id);
          }
        });
        for (const row of vanishedUnmatched) {
          result.markedMissingCount += 1;
          options.onTrackCommitted?.(row.id);
        }
      }
    }

    // Update last_scan_at on watched folder
    store.db
      .prepare("UPDATE watched_folders SET last_scan_at = ? WHERE id = ?")
      .run(now, folder.id);
    options.onProgress?.({
      folderId: folder.id,
      scanned: totalFiles,
      total: totalFiles,
      phase: "done",
    });
  }

  // Step 6: Sidecar artwork refresh (respecting directory-level sidecar guard)
  if (options.artworkDir !== undefined && options.artworkDir.length > 0) {
    for (const dir of allDirectories) {
      const attached = await attachSidecarArtworkIfEligible(store, {
        directoryPath: dir,
        artworkDir: options.artworkDir,
        resizeToWebp: options.resizeToWebp,
      });
      for (const trackId of attached.updatedTrackIds) {
        options.onTrackCommitted?.(trackId);
      }
    }
  }

  return result;
}

export function addWatchedFolder(
  store: NativeLibraryStore,
  input: { folderPath: string; label?: string },
): { folderId: number; folder: WatchedFolder } {
  const normalizedPath = path.resolve(input.folderPath);
  const locationKey = toLocationKey(normalizedPath);
  const volumePath = resolveVolumePath(normalizedPath);
  const trimmedLabel = input.label?.trim();
  const label =
    trimmedLabel !== undefined && trimmedLabel.length > 0
      ? trimmedLabel
      : path.basename(normalizedPath) || normalizedPath;
  const now = new Date().toISOString();

  const existing = store.db
    .prepare<{ id: number }>("SELECT id FROM watched_folders WHERE location_key = ?")
    .get(locationKey);
  if (existing !== undefined) {
    const folder = store.getWatchedFolders().find((f) => f.id === existing.id)!;
    return { folderId: existing.id, folder };
  }

  const res = store.db
    .prepare(
      `INSERT INTO watched_folders (path, location_key, volume_path, label, enabled, created_at)
       VALUES ($path, $locationKey, $volumePath, $label, 1, $createdAt)`,
    )
    .run({
      $path: normalizedPath,
      $locationKey: locationKey,
      $volumePath: volumePath,
      $label: label,
      $createdAt: now,
    });

  const folderId = Number(res.lastInsertRowid);
  const folder = store.getWatchedFolders().find((f) => f.id === folderId)!;
  return { folderId, folder };
}

export function removeWatchedFolder(
  store: NativeLibraryStore,
  input: { folderId: number; removeTracks?: boolean },
): { removedTrackIds: number[] } {
  const removedTrackIds: number[] = [];
  store.db.transaction(() => {
    if (input.removeTracks) {
      const rows = store.db
        .prepare<{
          id: number;
          persistent_id: string;
        }>("SELECT id, persistent_id FROM tracks WHERE excluded = 0 AND watched_folder_id = ?")
        .all(input.folderId);
      for (const row of rows) {
        removedTrackIds.push(row.id);
      }
      store.db
        .prepare(
          "DELETE FROM playlist_tracks WHERE track_id IN (SELECT id FROM tracks WHERE watched_folder_id = ?)",
        )
        .run(input.folderId);
      store.tracks.tombstoneByWatchedFolder(input.folderId);
      for (const row of rows) {
        store.cloudSync.enqueueMutation("track_exclude", row.persistent_id, {});
      }
    } else {
      store.tracks.clearWatchedFolder(input.folderId);
    }
    store.db.prepare("DELETE FROM watched_folders WHERE id = ?").run(input.folderId);
  });
  return { removedTrackIds };
}
