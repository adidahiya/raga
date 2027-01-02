import { existsSync, statSync } from "node:fs";

import { formatFromExtension, resolveVolumePath, toLocationKey } from "@adahiya/raga-lib";
import type { TrackTagPatch, TrackTagWriteError } from "@adahiya/raga-types";
import {
  File as TaglibFile,
  Id3v2FrameClassType,
  Id3v2FrameIdentifiers,
  Id3v2PopularimeterFrame,
  Id3v2Tag,
  TagTypes,
} from "node-taglib-sharp";

import { DEFAULT_ID3_TAG_USER_EMAIL } from "../../common/constants.js";
import { truncateMtimeMs } from "../common/fileStats.js";
import { buildTrackIngestPayloadFromRow } from "../db/cloudSyncRepository.js";
import type { NativeLibraryStore, TrackRow } from "../db/libraryStore.js";
import type { VolumeStatusMonitor } from "../volumeStatus.js";

const ID3V2_FORMATS = new Set(["mp3", "aiff"]);
const POPM_RATING_FORMATS = ID3V2_FORMATS;

type TrackTagField = keyof TrackTagPatch;

const TRACK_TAG_FIELDS: readonly TrackTagField[] = [
  "title",
  "artist",
  "album",
  "albumArtist",
  "genre",
  "grouping",
  "comments",
  "year",
  "trackNumber",
  "bpm",
  "rating",
];

const TRACK_TAG_FIELD_SET = new Set<string>(TRACK_TAG_FIELDS);

function stripNonDiskWritableFields(format: string, patch: TrackTagPatch): TrackTagPatch {
  if (POPM_RATING_FORMATS.has(format.toLowerCase())) {
    return patch;
  }
  const { rating: _ignoredRating, ...rest } = patch;
  return rest;
}

function getDefinedPatchFields(patch: TrackTagPatch): TrackTagField[] {
  return TRACK_TAG_FIELDS.filter((field) => patch[field] !== undefined);
}

function hasDefinedPatchFields(patch: TrackTagPatch): boolean {
  return Object.values(patch).some((v) => v !== undefined);
}

function parseDirtyFields(raw: string | null | undefined): TrackTagField[] | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return null;
    }
    const unique: TrackTagField[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (typeof item === "string" && TRACK_TAG_FIELD_SET.has(item) && !seen.has(item)) {
        seen.add(item);
        unique.push(item as TrackTagField);
      }
    }
    return unique;
  } catch {
    return null;
  }
}

function mergeDirtyFields(
  existingRaw: string | null | undefined,
  existingTagsDirty: number,
  incomingDiskPatch: TrackTagPatch,
): string | null {
  const incomingFields = getDefinedPatchFields(incomingDiskPatch);
  if (existingTagsDirty === 1) {
    const existingFields = parseDirtyFields(existingRaw);
    if (existingFields === null) {
      // Preserve legacy/full-flush marker so pre-migration or format-swap edits are not narrowed.
      return null;
    }
    const merged = Array.from(new Set<TrackTagField>([...existingFields, ...incomingFields]));
    return JSON.stringify(merged);
  }
  return JSON.stringify(incomingFields);
}

function formatTbpmText(bpm: number): string {
  const rounded = Math.round(bpm * 100) / 100;
  return String(rounded);
}

export type FileTagWriter = (
  filePath: string,
  patch: TrackTagPatch,
  userEmail?: string,
) => Promise<void> | void;

export function writeTrackTagsToDisk(
  filePath: string,
  patch: TrackTagPatch,
  userEmail = DEFAULT_ID3_TAG_USER_EMAIL,
): void {
  if (!existsSync(filePath)) {
    throw new Error(`Audio file not found at ${filePath}`);
  }

  const format = formatFromExtension(filePath);
  const file = TaglibFile.createFromPath(filePath);
  try {
    if (patch.title !== undefined) {
      file.tag.title = patch.title;
    }
    if (patch.artist !== undefined) {
      file.tag.performers = patch.artist.length > 0 ? [patch.artist] : [];
    }
    if (patch.album !== undefined) {
      file.tag.album = patch.album;
    }
    if (patch.albumArtist !== undefined) {
      file.tag.albumArtists = patch.albumArtist.length > 0 ? [patch.albumArtist] : [];
    }
    if (patch.genre !== undefined) {
      file.tag.genres =
        patch.genre.trim().length > 0
          ? patch.genre
              .split(",")
              .map((g) => g.trim())
              .filter(Boolean)
          : [];
    }
    if (patch.grouping !== undefined) {
      file.tag.grouping = patch.grouping;
    }
    if (patch.comments !== undefined) {
      file.tag.comment = patch.comments;
    }
    if (patch.year !== undefined) {
      file.tag.year = patch.year ?? 0;
    }
    if (patch.trackNumber !== undefined) {
      file.tag.track = patch.trackNumber ?? 0;
    }
    if (patch.bpm !== undefined) {
      if (ID3V2_FORMATS.has(format)) {
        const id3v2Tag = file.getTag(TagTypes.Id3v2, true);
        if (id3v2Tag instanceof Id3v2Tag) {
          if (patch.bpm === null || !Number.isFinite(patch.bpm) || patch.bpm <= 0) {
            id3v2Tag.removeFrames(Id3v2FrameIdentifiers.TBPM);
          } else {
            id3v2Tag.setTextFrame(Id3v2FrameIdentifiers.TBPM, formatTbpmText(patch.bpm));
          }
        }
      } else {
        file.tag.beatsPerMinute =
          patch.bpm === null || !Number.isFinite(patch.bpm) || patch.bpm <= 0
            ? 0
            : Math.round(patch.bpm);
      }
    }
    if (patch.rating !== undefined && POPM_RATING_FORMATS.has(format)) {
      const id3v2Tag = file.getTag(TagTypes.Id3v2, true);
      if (id3v2Tag instanceof Id3v2Tag) {
        const popmFrames = id3v2Tag.getFramesByClassType<Id3v2PopularimeterFrame>(
          Id3v2FrameClassType.PopularimeterFrame,
        );
        let popm = popmFrames.find((frame) => frame.user === userEmail);
        if (popm === undefined) {
          popm = Id3v2PopularimeterFrame.fromUser(userEmail);
          id3v2Tag.addFrame(popm);
        }
        popm.rating = Math.min(255, Math.max(0, Math.ceil((patch.rating / 100) * 255)));
      }
    }
    file.save();
  } finally {
    file.dispose();
  }
}

function buildFullPatchFromRow(row: TrackRow, overlay?: TrackTagPatch): TrackTagPatch {
  return {
    title: overlay?.title ?? row.title,
    artist: overlay?.artist ?? row.artist,
    album: overlay?.album ?? row.album,
    albumArtist: overlay?.albumArtist ?? row.album_artist,
    genre: overlay?.genre ?? row.genre,
    grouping: overlay?.grouping ?? row.grouping,
    comments: overlay?.comments ?? row.comments,
    year: overlay?.year === undefined ? row.year : overlay.year,
    trackNumber: overlay?.trackNumber === undefined ? row.track_number : overlay.trackNumber,
    bpm: overlay?.bpm === undefined ? row.bpm : overlay.bpm,
    rating: overlay?.rating ?? row.rating,
  };
}

function buildPatchFromRowFields(
  row: TrackRow,
  fields: readonly TrackTagField[],
  overlay?: TrackTagPatch,
): TrackTagPatch {
  const full = buildFullPatchFromRow(row, overlay);
  const patch: TrackTagPatch = {};
  for (const field of fields) {
    switch (field) {
      case "title":
        patch.title = full.title;
        break;
      case "artist":
        patch.artist = full.artist;
        break;
      case "album":
        patch.album = full.album;
        break;
      case "albumArtist":
        patch.albumArtist = full.albumArtist;
        break;
      case "genre":
        patch.genre = full.genre;
        break;
      case "grouping":
        patch.grouping = full.grouping;
        break;
      case "comments":
        patch.comments = full.comments;
        break;
      case "year":
        patch.year = full.year;
        break;
      case "trackNumber":
        patch.trackNumber = full.trackNumber;
        break;
      case "bpm":
        patch.bpm = full.bpm;
        break;
      case "rating":
        patch.rating = full.rating;
        break;
    }
  }
  return patch;
}

function buildFlushPatchFromRow(row: TrackRow, overlayDiskPatch?: TrackTagPatch): TrackTagPatch {
  const dirtyFields = parseDirtyFields(row.tags_dirty_fields);
  if (dirtyFields === null) {
    return stripNonDiskWritableFields(row.format, buildFullPatchFromRow(row, overlayDiskPatch));
  }
  const fieldsToWrite =
    overlayDiskPatch !== undefined
      ? Array.from(
          new Set<TrackTagField>([...dirtyFields, ...getDefinedPatchFields(overlayDiskPatch)]),
        )
      : dirtyFields;
  return stripNonDiskWritableFields(
    row.format,
    buildPatchFromRowFields(row, fieldsToWrite, overlayDiskPatch),
  );
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

export interface UpdateTrackTagsOptions {
  trackIds: number[];
  patch: TrackTagPatch;
  userEmail?: string;
  fileTagWriter?: FileTagWriter;
  onTrackCommitted?: (trackId: number) => void;
  onProgress?: (progress: { completed: number; total: number; failed: number }) => void;
}

/**
 * Per-track tag editor supporting single & batch edits and offline queueing:
 * - Online volume: writes to disk (tracked dirty fields + `patch` if row was already `tags_dirty = 1`, else `patch`),
 *   commits SQLite row with `tags_dirty = 0` and `tags_dirty_fields = NULL`, updates `file_mtime_ms` & `date_modified`,
 *   and invokes `onTrackCommitted`.
 * - Offline volume: updates SQLite row with `tags_dirty = 1`, merges edited disk-writable field names into
 *   `tags_dirty_fields`, and invokes `onTrackCommitted` so the edit is immediately visible in Raga and queued
 *   for automatic reconnect flush.
 */
export async function updateTrackTags(
  store: NativeLibraryStore,
  volumeStatus: VolumeStatusMonitor,
  options: UpdateTrackTagsOptions,
): Promise<{ errors: TrackTagWriteError[] }> {
  const writer = options.fileTagWriter ?? writeTrackTagsToDisk;
  const errors: TrackTagWriteError[] = [];
  const total = options.trackIds.length;
  let completed = 0;

  for (const trackId of options.trackIds) {
    const row = store.getTrackRowById(trackId);
    if (row === undefined || row.excluded === 1) {
      errors.push({ trackId, message: "Track not found" });
      completed += 1;
      options.onProgress?.({ completed, total, failed: errors.length });
      continue;
    }

    const merged = buildFullPatchFromRow(row, options.patch);
    const now = new Date().toISOString();
    const isOnline = volumeStatus.isVolumeOnline(row.volume_path);
    const nextGenre = merged.genre ?? "";

    const diskPatch = stripNonDiskWritableFields(row.format, options.patch);
    const hasDiskChanges = hasDefinedPatchFields(diskPatch);

    if (!isOnline || !hasDiskChanges) {
      const markDirty = !isOnline && hasDiskChanges;
      const nextTagsDirty = markDirty ? 1 : row.tags_dirty;
      const nextTagsDirtyFields = markDirty
        ? mergeDirtyFields(row.tags_dirty_fields, row.tags_dirty, diskPatch)
        : row.tags_dirty_fields;
      store.db.transaction(() => {
        store.tracks.updateTags({
          id: trackId,
          title: merged.title ?? "",
          artist: merged.artist ?? "",
          album: merged.album ?? "",
          albumArtist: merged.albumArtist ?? "",
          genre: nextGenre,
          grouping: merged.grouping ?? "",
          comments: merged.comments ?? "",
          year: merged.year ?? null,
          trackNumber: merged.trackNumber ?? null,
          bpm: merged.bpm ?? null,
          rating: merged.rating ?? 0,
          tagsDirty: nextTagsDirty,
          tagsDirtyFields: nextTagsDirtyFields,
          dateModified: now,
        });
        if (hasDefinedPatchFields(options.patch)) {
          store.cloudSync.enqueueMutation(
            "track_patch",
            row.persistent_id,
            { fields: options.patch },
            now,
          );
        }
      });
      options.onTrackCommitted?.(trackId);
      completed += 1;
      options.onProgress?.({ completed, total, failed: errors.length });
      if (total > 1) {
        await yieldEventLoop();
      }
      continue;
    }

    // Online: if row was previously dirty, flush only tracked dirty fields + diskPatch (or full tag set for legacy rows)
    const patchToWrite = row.tags_dirty === 1 ? buildFlushPatchFromRow(row, diskPatch) : diskPatch;
    try {
      await writer(row.location, patchToWrite, options.userEmail);
      const stats = existsSync(row.location) ? statSync(row.location) : null;
      const mtimeMs = stats !== null ? truncateMtimeMs(stats.mtimeMs) : row.file_mtime_ms;
      const fileSize = stats !== null ? stats.size : row.file_size;

      store.db.transaction(() => {
        store.tracks.updateTags({
          id: trackId,
          title: merged.title ?? "",
          artist: merged.artist ?? "",
          album: merged.album ?? "",
          albumArtist: merged.albumArtist ?? "",
          genre: nextGenre,
          grouping: merged.grouping ?? "",
          comments: merged.comments ?? "",
          year: merged.year ?? null,
          trackNumber: merged.trackNumber ?? null,
          bpm: merged.bpm ?? null,
          rating: merged.rating ?? 0,
          tagsDirty: 0,
          tagsDirtyFields: null,
          fileMtimeMs: mtimeMs,
          fileSize,
          dateModified: now,
        });
        if (hasDefinedPatchFields(options.patch)) {
          store.cloudSync.enqueueMutation(
            "track_patch",
            row.persistent_id,
            { fields: options.patch },
            now,
          );
        }
      });
      options.onTrackCommitted?.(trackId);
    } catch (err) {
      errors.push({
        trackId,
        message: err instanceof Error ? err.message : String(err),
      });
    }

    completed += 1;
    options.onProgress?.({ completed, total, failed: errors.length });
    if (total > 1) {
      await yieldEventLoop();
    }
  }

  return { errors };
}

/**
 * Flushes all `tags_dirty = 1` active tracks belonging to the given online volumes.
 */
export async function flushDirtyTagsForVolumes(
  store: NativeLibraryStore,
  volumeStatus: VolumeStatusMonitor,
  volumePaths: string[],
  options: {
    userEmail?: string;
    fileTagWriter?: FileTagWriter;
    onTrackCommitted?: (trackId: number) => void;
  } = {},
): Promise<{ flushedCount: number; errors: TrackTagWriteError[] }> {
  const writer = options.fileTagWriter ?? writeTrackTagsToDisk;
  const errors: TrackTagWriteError[] = [];
  let flushedCount = 0;

  const dirtyRows = store.db
    .prepare<TrackRow>("SELECT * FROM tracks WHERE excluded = 0 AND tags_dirty = 1")
    .all()
    .filter(
      (row) =>
        volumePaths.includes(row.volume_path) && volumeStatus.isVolumeOnline(row.volume_path),
    );

  for (const row of dirtyRows) {
    try {
      const patchToWrite = buildFlushPatchFromRow(row);
      if (hasDefinedPatchFields(patchToWrite)) {
        await writer(row.location, patchToWrite, options.userEmail);
      }
      const stats = existsSync(row.location) ? statSync(row.location) : null;
      const mtimeMs = stats !== null ? truncateMtimeMs(stats.mtimeMs) : row.file_mtime_ms;
      const fileSize = stats !== null ? stats.size : row.file_size;
      store.tracks.markTagsClean(row.id, mtimeMs, false, fileSize);
      flushedCount += 1;
      options.onTrackCommitted?.(row.id);
    } catch (err) {
      errors.push({
        trackId: row.id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    await yieldEventLoop();
  }

  return { flushedCount, errors };
}

/**
 * Tombstones tracks (`excluded = 1`) and removes them from all manual playlists.
 * Never deletes files on disk.
 */
export function removeTracksFromLibrary(
  store: NativeLibraryStore,
  trackIds: number[],
): { removedCount: number; affectedPlaylistIds: number[] } {
  let removedCount = 0;
  const affectedPlaylistIds = new Set<number>();

  store.db.transaction(() => {
    const findPlaylistsStmt = store.db.prepare<{ playlist_id: number }>(
      "SELECT DISTINCT playlist_id FROM playlist_tracks WHERE track_id = ?",
    );
    const deletePlaylistMembershipStmt = store.db.prepare(
      "DELETE FROM playlist_tracks WHERE track_id = ?",
    );

    for (const trackId of trackIds) {
      const row = store.getTrackRowById(trackId);
      for (const plRow of findPlaylistsStmt.all(trackId)) {
        affectedPlaylistIds.add(plRow.playlist_id);
      }
      deletePlaylistMembershipStmt.run(trackId);
      const changed = store.tracks.tombstone(trackId);
      removedCount += changed;
      if (changed > 0 && row !== undefined) {
        store.cloudSync.enqueueMutation("track_exclude", row.persistent_id, {});
      }
    }
  });

  return { removedCount, affectedPlaylistIds: Array.from(affectedPlaylistIds) };
}

/**
 * Un-excludes tombstoned tracks (`excluded = 0`). Playlist memberships are intentionally NOT restored.
 * Always enqueues `track_restore` and resets `cloud_audio_state.status = 'pending'` in the same transaction.
 */
export function restoreTracksToLibrary(
  store: NativeLibraryStore,
  trackIds: number[],
): { restoredCount: number } {
  let restoredCount = 0;
  store.db.transaction(() => {
    for (const trackId of trackIds) {
      const row = store.getTrackRowById(trackId);
      const changed = store.tracks.restore(trackId);
      restoredCount += changed;
      if (changed > 0 && row !== undefined) {
        const restoredRow = store.getTrackRowById(trackId) ?? row;
        // Enqueue full track_ingest before track_restore so tombstones created via
        // insertTombstoneIgnore (which were never sent to D1) are created on the Worker too.
        store.cloudSync.enqueueMutation(
          "track_ingest",
          restoredRow.persistent_id,
          buildTrackIngestPayloadFromRow(restoredRow),
        );
        store.cloudSync.enqueueMutation("track_restore", restoredRow.persistent_id, {});
        store.cloudSync.resetAudioStatePending(restoredRow.persistent_id);
        if (restoredRow.artwork_hash !== null) {
          store.cloudSync.resetArtworkState(restoredRow.artwork_hash);
        }
      }
    }
  });
  return { restoredCount };
}

/**
 * Relinks a missing track to a new file path, clearing `swinsian_location_url` and
 * immediately flushing `tags_dirty` if set.
 */
export async function relinkTrackFile(
  store: NativeLibraryStore,
  volumeStatus: VolumeStatusMonitor,
  options: {
    trackId: number;
    newFilepath: string;
    userEmail?: string;
    fileTagWriter?: FileTagWriter;
  },
): Promise<void> {
  const row = store.getTrackRowById(options.trackId);
  if (row === undefined || row.excluded === 1) {
    throw new Error(`Track ${String(options.trackId)} not found`);
  }

  const locationKey = toLocationKey(options.newFilepath);
  const volumePath = resolveVolumePath(options.newFilepath);
  const stats = existsSync(options.newFilepath) ? statSync(options.newFilepath) : null;
  const now = new Date().toISOString();

  store.tracks.relinkLocation({
    id: options.trackId,
    location: options.newFilepath,
    locationKey,
    volumePath,
    fileSize: stats?.size ?? null,
    fileMtimeMs: stats !== null ? truncateMtimeMs(stats.mtimeMs) : null,
    dateModified: now,
  });

  if (row.tags_dirty === 1 && volumeStatus.isVolumeOnline(volumePath)) {
    const writer = options.fileTagWriter ?? writeTrackTagsToDisk;
    const updatedRow = store.getTrackRowById(options.trackId)!;
    const patchToWrite = buildFlushPatchFromRow(updatedRow);
    if (hasDefinedPatchFields(patchToWrite)) {
      await writer(options.newFilepath, patchToWrite, options.userEmail);
    }
    const afterStats = existsSync(options.newFilepath) ? statSync(options.newFilepath) : null;
    store.tracks.markTagsClean(
      options.trackId,
      afterStats !== null ? truncateMtimeMs(afterStats.mtimeMs) : null,
      true,
      afterStats?.size ?? null,
    );
  }
}
