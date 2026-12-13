import path from "node:path";

import { normalizeSearchText } from "@adahiya/raga-lib";
import type { FormatSwapCandidate } from "@adahiya/raga-types";

import type { NativeLibraryStore, TrackRow } from "../db/libraryStore.js";
import { type FileTagWriter, flushDirtyTagsForVolumes } from "../tags/tagService.js";
import type { VolumeStatusMonitor } from "../volumeStatus.js";

const PREFERRED_SWAP_TARGET_FORMATS = new Set(["aiff", "mp3"]);

function fileStemKey(filePath: string): string {
  const dir = path.dirname(filePath).toLowerCase();
  const stem = path.basename(filePath, path.extname(filePath)).normalize("NFC").toLowerCase();
  return `${dir}::${stem}`;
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
    (r) => !flaggedSet.has(r.format) && PREFERRED_SWAP_TARGET_FORMATS.has(r.format),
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
 * 3. Immediately flushes Raga's tags into the new file on disk when online.
 */
export async function applyFormatSwaps(
  store: NativeLibraryStore,
  volumeStatus: VolumeStatusMonitor,
  options: ApplyFormatSwapsOptions,
): Promise<{ appliedCount: number; updatedTrackIds: number[]; removedTrackIds: number[] }> {
  const updatedTrackIds: number[] = [];
  const removedTrackIds: number[] = [];
  const volumesToFlush = new Set<string>();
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
      for (const pl of newRowPlaylists) {
        copyPlaylistStmt.run(pl.playlist_id, oldRow.id, pl.position, pl.added_at);
      }

      // Step 1: Delete newRow first so UNIQUE(location_key) is freed cleanly
      store.db.prepare("DELETE FROM tracks WHERE id = ?").run(newRow.id);

      // Step 2: Update oldRow in-place with newRow's file properties and mark tags_dirty = 1
      store.db
        .prepare(
          `UPDATE tracks
           SET location = ?, location_key = ?, volume_path = ?, watched_folder_id = ?,
               swinsian_location_url = NULL, file_status = 'ok',
               file_size = ?, file_mtime_ms = ?, file_ino = ?,
               format = ?, codec = ?, bitrate = ?, sample_rate = ?, bit_depth = ?, duration_ms = ?,
               tags_dirty = 1, date_modified = ?
           WHERE id = ?`,
        )
        .run(
          newRow.location,
          newRow.location_key,
          newRow.volume_path,
          newRow.watched_folder_id,
          newRow.file_size,
          newRow.file_mtime_ms,
          newRow.file_ino,
          newRow.format,
          newRow.codec,
          newRow.bitrate,
          newRow.sample_rate,
          newRow.bit_depth,
          newRow.duration_ms,
          now,
          oldRow.id,
        );

      updatedTrackIds.push(oldRow.id);
      removedTrackIds.push(newRow.id);
      volumesToFlush.add(newRow.volume_path);
    }
  });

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
