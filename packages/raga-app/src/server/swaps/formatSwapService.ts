import crypto from "node:crypto";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { normalizeSearchText, toLocationKey } from "@adahiya/raga-lib";
import type { FormatSwapCandidate } from "@adahiya/raga-types";

import type { NativeLibraryStore, TrackRow } from "../db/libraryStore.js";
import { type FileTagWriter, flushDirtyTagsForVolumes } from "../tags/tagService.js";
import type { VolumeStatusMonitor } from "../volumeStatus.js";
import { repointWantlistTrackReferences } from "../wantlist/wantlistStore.js";

const PREFERRED_SWAP_TARGET_FORMATS = new Set(["aiff", "mp3"]);

function fileStemKey(filePath: string): string {
  const dir = toLocationKey(path.dirname(filePath));
  const stem = path.basename(filePath, path.extname(filePath)).normalize("NFC").toLowerCase();
  return `${dir}::${stem}`;
}

function defaultTrashOldFile(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const trashDir = path.join(os.homedir(), ".Trash");
  mkdirSync(trashDir, { recursive: true });
  const base = path.basename(filePath);
  let target = path.join(trashDir, base);
  if (existsSync(target)) {
    const ext = path.extname(base);
    const name = path.basename(base, ext);
    target = path.join(trashDir, `${name}-${String(Date.now())}${ext}`);
  }
  renameSync(filePath, target);
}

/**
 * Pure, re-derivable Format Swap candidate detector:
 * Finds pairs `(oldTrack, newTrack)` where `oldTrack` is in a flagged format (e.g. FLAC/WAV)
 * and `newTrack` is in a Rekordbox-friendly format (AIFF/MP3) matching either:
 * - high confidence: same directory + same filename stem OR exact normalized `(artist, title)` with duration within 3s
 * - medium confidence: exact normalized `(artist, title)` with unknown or differing duration
 */
export function getFormatSwapCandidates(store: NativeLibraryStore): FormatSwapCandidate[] {
  const flaggedSet = new Set<string>(store.getFlaggedFormats());
  if (flaggedSet.size === 0) {
    return [];
  }

  const activeRows = store.db
    .prepare<TrackRow>("SELECT * FROM tracks WHERE excluded = 0 ORDER BY id ASC")
    .all();

  const oldFlagged = activeRows.filter((r) => flaggedSet.has(r.format));
  const targetCandidates = activeRows.filter(
    (r) =>
      r.file_status === "ok" &&
      !flaggedSet.has(r.format) &&
      PREFERRED_SWAP_TARGET_FORMATS.has(r.format),
  );

  const targetsByStem = new Map<string, TrackRow[]>();
  const targetsByArtistTitle = new Map<string, TrackRow[]>();

  for (const row of targetCandidates) {
    const stem = fileStemKey(row.location);
    const stemList = targetsByStem.get(stem) ?? [];
    stemList.push(row);
    targetsByStem.set(stem, stemList);

    const artistNorm = normalizeSearchText(row.artist);
    const titleNorm = normalizeSearchText(row.title);
    if (artistNorm.length > 0 && titleNorm.length > 0) {
      const key = `${artistNorm}::${titleNorm}`;
      const list = targetsByArtistTitle.get(key) ?? [];
      list.push(row);
      targetsByArtistTitle.set(key, list);
    }
  }

  const candidates: FormatSwapCandidate[] = [];
  const usedNewIds = new Set<number>();

  for (const oldRow of oldFlagged) {
    // 1. Check same-directory + same-stem match (highest confidence)
    const stemMatches = (targetsByStem.get(fileStemKey(oldRow.location)) ?? []).filter(
      (t) => t.id !== oldRow.id && !usedNewIds.has(t.id),
    );
    if (stemMatches.length > 0) {
      const picked = stemMatches[0];
      usedNewIds.add(picked.id);
      candidates.push({
        oldTrackId: oldRow.id,
        newTrackId: picked.id,
        confidence: "high",
        reason: `Same filename stem (${oldRow.format.toUpperCase()} -> ${picked.format.toUpperCase()})`,
      });
      continue;
    }

    // 2. Check normalized (artist, title) match
    const artistNorm = normalizeSearchText(oldRow.artist);
    const titleNorm = normalizeSearchText(oldRow.title);
    if (artistNorm.length > 0 && titleNorm.length > 0) {
      const metaMatches = (targetsByArtistTitle.get(`${artistNorm}::${titleNorm}`) ?? []).filter(
        (t) => t.id !== oldRow.id && !usedNewIds.has(t.id),
      );
      if (metaMatches.length > 0) {
        const picked = metaMatches[0];
        usedNewIds.add(picked.id);
        const durationClose =
          oldRow.duration_ms !== null &&
          picked.duration_ms !== null &&
          Math.abs(oldRow.duration_ms - picked.duration_ms) <= 3_000;
        candidates.push({
          oldTrackId: oldRow.id,
          newTrackId: picked.id,
          confidence: durationClose ? "high" : "medium",
          reason: durationClose
            ? `Matching artist, title, and duration (${oldRow.format.toUpperCase()} -> ${picked.format.toUpperCase()})`
            : `Matching artist and title (${oldRow.format.toUpperCase()} -> ${picked.format.toUpperCase()})`,
        });
      }
    }
  }

  return candidates;
}

export interface ApplyFormatSwapsOptions {
  pairs: { oldTrackId: number; newTrackId: number }[];
  /** Action for the superseded old flagged file: move to Trash (default) or keep on disk & tombstone */
  oldFileAction?: "trash" | "keep";
  trashOldFile?: (filePath: string) => Promise<void> | void;
  fileTagWriter?: FileTagWriter;
  onTrackUpdated?: (trackId: number) => void;
  onTrackRemoved?: (trackId: number) => void;
}

/**
 * Applies confirmed Format Swap pairs in safe `UNIQUE(location_key)`-preserving order:
 * 1. Deletes/retires the `newTrack` row first to free `location_key` (and merges any playlists it had into `oldTrack`).
 * 2. Updates `oldTrack` in-place with `newTrack`'s file path, format, codec, bitrate, size, mtime, inode,
 *    clears `swinsian_location_url = NULL`, and sets `tags_dirty = 1` — preserving `oldTrack.id`,
 *    `persistent_id`, ratings, play count, genre, BPM, comments, and all `playlist_tracks` memberships.
 * 3. Handles the superseded old file (`trash` by default, or `keep` + tombstone fallback) so the watcher
 *    never re-ingests the old flagged file on future reconciles.
 * 4. Immediately flushes Raga's tags into the new file on disk when online.
 */
export async function applyFormatSwaps(
  store: NativeLibraryStore,
  volumeStatus: VolumeStatusMonitor,
  options: ApplyFormatSwapsOptions,
): Promise<{ appliedCount: number; updatedTrackIds: number[]; removedTrackIds: number[] }> {
  const updatedTrackIds: number[] = [];
  const removedTrackIds: number[] = [];
  const volumesToFlush = new Set<string>();
  const oldFileAction = options.oldFileAction ?? "trash";
  const trashOldFile = options.trashOldFile ?? defaultTrashOldFile;
  const supersededOldFiles: {
    location: string;
    locationKey: string;
    volumePath: string;
    watchedFolderId: number | null;
    format: string;
    fileSize: number | null;
    fileMtimeMs: number | null;
    fileIno: string | null;
    title: string;
  }[] = [];
  const now = new Date().toISOString();

  store.db.transaction(() => {
    for (const pair of options.pairs) {
      const oldRow = store.getTrackRowById(pair.oldTrackId);
      const newRow = store.getTrackRowById(pair.newTrackId);
      if (
        oldRow === undefined ||
        newRow === undefined ||
        oldRow.excluded === 1 ||
        newRow.excluded === 1 ||
        oldRow.id === newRow.id
      ) {
        continue;
      }

      supersededOldFiles.push({
        location: oldRow.location,
        locationKey: oldRow.location_key,
        volumePath: oldRow.volume_path,
        watchedFolderId: oldRow.watched_folder_id,
        format: oldRow.format,
        fileSize: oldRow.file_size,
        fileMtimeMs: oldRow.file_mtime_ms,
        fileIno: oldRow.file_ino,
        title: oldRow.title,
      });

      // Preserve any playlist memberships that were already attached to newRow
      const newRowPlaylists = store.db
        .prepare<{
          playlist_id: number;
          position: number;
          added_at: string;
        }>("SELECT playlist_id, position, added_at FROM playlist_tracks WHERE track_id = ?")
        .all(newRow.id);
      const copyPlaylistStmt = store.db.prepare(
        "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)",
      );
      const getPlaylistPersistentIdStmt = store.db.prepare<{ persistent_id: string }>(
        "SELECT persistent_id FROM playlists WHERE id = ?",
      );
      const mergedPlaylistPersistentIds: string[] = [];
      for (const pl of newRowPlaylists) {
        const res = copyPlaylistStmt.run(pl.playlist_id, oldRow.id, pl.position, pl.added_at);
        if (res.changes > 0) {
          const plRow = getPlaylistPersistentIdStmt.get(pl.playlist_id);
          if (plRow !== undefined) {
            mergedPlaylistPersistentIds.push(plRow.persistent_id);
          }
        }
      }

      // Preserve any Wantlist acquired links & rejected match pairs pointing at newRow
      repointWantlistTrackReferences(
        store.db,
        newRow.id,
        newRow.persistent_id,
        oldRow.id,
        oldRow.persistent_id,
      );

      // Step 1: Delete newRow first so UNIQUE(location_key) is freed cleanly
      store.tracks.deleteById(newRow.id);

      // Step 2: Update oldRow in-place with newRow's file properties and mark tags_dirty = 1
      // with tags_dirty_fields = NULL so all disk-writable tags flush onto the new file.
      store.tracks.applyFormatSwap({
        id: oldRow.id,
        location: newRow.location,
        locationKey: newRow.location_key,
        volumePath: newRow.volume_path,
        watchedFolderId: newRow.watched_folder_id,
        fileSize: newRow.file_size,
        fileMtimeMs: newRow.file_mtime_ms,
        fileIno: newRow.file_ino,
        format: newRow.format,
        codec: newRow.codec,
        bitrate: newRow.bitrate,
        sampleRate: newRow.sample_rate,
        bitDepth: newRow.bit_depth,
        durationMs: newRow.duration_ms,
        dateModified: now,
      });

      store.cloudSync.enqueueMutation(
        "track_technical_update",
        oldRow.persistent_id,
        {
          format: newRow.format,
          bitrate: newRow.bitrate,
          sampleRate: newRow.sample_rate,
          durationMs: newRow.duration_ms,
        },
        now,
      );
      for (const playlistPersistentId of mergedPlaylistPersistentIds) {
        store.cloudSync.enqueueMutation(
          "playlist_add_tracks",
          playlistPersistentId,
          { trackPersistentIds: [oldRow.persistent_id] },
          now,
        );
      }
      store.cloudSync.enqueueMutation("track_delete", newRow.persistent_id, {}, now);

      updatedTrackIds.push(oldRow.id);
      removedTrackIds.push(newRow.id);
      volumesToFlush.add(newRow.volume_path);
    }
  });

  // Step 3: Trash or tombstone superseded old files so reconcileScope never re-ingests them
  for (const oldFile of supersededOldFiles) {
    let trashed = false;
    if (
      oldFileAction === "trash" &&
      volumeStatus.isVolumeOnline(oldFile.volumePath) &&
      existsSync(oldFile.location)
    ) {
      try {
        await trashOldFile(oldFile.location);
        trashed = true;
      } catch {
        // Fall through to tombstone so watcher will not re-ingest the old file
      }
    }
    if (!trashed) {
      store.tracks.insertTombstoneIgnore({
        persistentId: crypto.randomBytes(8).toString("hex"),
        location: oldFile.location,
        locationKey: oldFile.locationKey,
        volumePath: oldFile.volumePath,
        watchedFolderId: oldFile.watchedFolderId,
        fileSize: oldFile.fileSize,
        fileMtimeMs: oldFile.fileMtimeMs,
        fileIno: oldFile.fileIno,
        format: oldFile.format,
        title: oldFile.title,
        dateAdded: now,
        dateModified: now,
      });
    }
  }

  // Step 3: Immediately flush Raga tags into the swapped files on online volumes
  if (volumesToFlush.size > 0) {
    await flushDirtyTagsForVolumes(store, volumeStatus, Array.from(volumesToFlush), {
      fileTagWriter: options.fileTagWriter,
    });
  }

  for (const id of removedTrackIds) {
    options.onTrackRemoved?.(id);
  }
  for (const id of updatedTrackIds) {
    options.onTrackUpdated?.(id);
  }

  return {
    appliedCount: updatedTrackIds.length,
    updatedTrackIds,
    removedTrackIds,
  };
}
