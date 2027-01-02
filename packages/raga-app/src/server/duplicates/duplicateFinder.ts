import { normalizeSearchText } from "@adahiya/raga-lib";
import type { DuplicateGroup } from "@adahiya/raga-types";

import type { NativeLibraryStore, TrackRow } from "../db/libraryStore.js";

export const FORMAT_QUALITY_RANK: Record<string, number> = {
  aiff: 6,
  flac: 5,
  wav: 4,
  m4a: 3,
  mp3: 2,
  aac: 1,
  ogg: 0,
};

function compareKeeperPriority(a: TrackRow, b: TrackRow): number {
  const rankDiff = (FORMAT_QUALITY_RANK[b.format] ?? -1) - (FORMAT_QUALITY_RANK[a.format] ?? -1);
  if (rankDiff !== 0) {
    return rankDiff;
  }
  const bitrateDiff = (b.bitrate ?? 0) - (a.bitrate ?? 0);
  if (bitrateDiff !== 0) {
    return bitrateDiff;
  }
  const ratingDiff = b.rating - a.rating;
  if (ratingDiff !== 0) {
    return ratingDiff;
  }
  return a.id - b.id;
}

export const DUPLICATE_DURATION_TOLERANCE_MS = 3_000;

function splitByDurationTolerance(rows: TrackRow[]): TrackRow[][] {
  const clusters: TrackRow[][] = [];
  for (const row of rows) {
    let placed = false;
    for (const cluster of clusters) {
      const anchor = cluster[0];
      if (
        row.duration_ms === null ||
        anchor.duration_ms === null ||
        Math.abs(row.duration_ms - anchor.duration_ms) <= DUPLICATE_DURATION_TOLERANCE_MS
      ) {
        cluster.push(row);
        placed = true;
        break;
      }
    }
    if (!placed) {
      clusters.push([row]);
    }
  }
  return clusters;
}

/**
 * Scans active (`excluded = 0`) tracks for duplicate groups by normalized `(artist, title)`
 * within a ±3s duration tolerance (metadata mode) or exact `file_size` (exactSize mode).
 * Recommends the highest-quality keeper.
 */
export function scanDuplicates(
  store: NativeLibraryStore,
  mode: "metadata" | "exactSize" = "metadata",
): DuplicateGroup[] {
  const rows =
    mode === "exactSize"
      ? store.db
          .prepare<TrackRow>(
            `SELECT * FROM tracks
             WHERE excluded = 0
               AND file_size IS NOT NULL
               AND file_size > 0
               AND file_size IN (
                 SELECT file_size FROM tracks
                 WHERE excluded = 0 AND file_size IS NOT NULL AND file_size > 0
                 GROUP BY file_size
                 HAVING COUNT(*) > 1
               )
             ORDER BY id ASC`,
          )
          .all()
      : store.db
          .prepare<TrackRow>(
            `SELECT * FROM tracks
             WHERE excluded = 0
               AND norm_title != ''
               AND (norm_artist, norm_title) IN (
                 SELECT norm_artist, norm_title FROM tracks
                 WHERE excluded = 0 AND norm_title != ''
                 GROUP BY norm_artist, norm_title
                 HAVING COUNT(*) > 1
               )
             ORDER BY id ASC`,
          )
          .all();

  const buckets = new Map<string, TrackRow[]>();
  for (const row of rows) {
    const key =
      mode === "exactSize"
        ? `size:${String(row.file_size)}`
        : `${row.norm_artist || normalizeSearchText(row.artist)}::${row.norm_title || normalizeSearchText(row.title)}`;
    const list = buckets.get(key) ?? [];
    list.push(row);
    buckets.set(key, list);
  }

  const groups: DuplicateGroup[] = [];
  for (const [key, list] of buckets.entries()) {
    if (list.length < 2) {
      continue;
    }
    const subClusters = mode === "metadata" ? splitByDurationTolerance(list) : [list];
    for (let idx = 0; idx < subClusters.length; idx++) {
      const cluster = subClusters[idx];
      if (cluster.length < 2) {
        continue;
      }
      const sorted = [...cluster].sort(compareKeeperPriority);
      const keeper = sorted[0];
      groups.push({
        key: subClusters.length > 1 ? `${key}#${String(idx)}` : key,
        recommendedKeepTrackId: keeper.id,
        trackIds: sorted.map((r) => r.id),
      });
    }
  }

  return groups;
}

export interface MergeDuplicatesResult {
  keepTrackId: number;
  tombstonedTrackIds: number[];
  droppedFilePaths: string[];
  affectedPlaylistIds: number[];
}

/**
 * Merges duplicate tracks into `keepTrackId`:
 * - Copies all `playlist_tracks` memberships from every dropped track onto `keepTrackId` (idempotently).
 * - Preserves max `rating` and sums `play_count` onto `keepTrackId`.
 * - Removes dropped tracks from `playlist_tracks` and tombstones them (`excluded = 1`, never deletes files on disk).
 */
export function mergeDuplicates(
  store: NativeLibraryStore,
  input: { keepTrackId: number; dropTrackIds: number[] },
): MergeDuplicatesResult {
  const keeper = store.getTrackRowById(input.keepTrackId);
  if (keeper === undefined || keeper.excluded === 1) {
    throw new Error(`Keeper track ${String(input.keepTrackId)} not found or excluded`);
  }

  const uniqueDrops = Array.from(new Set(input.dropTrackIds)).filter(
    (id) => id !== input.keepTrackId,
  );
  const tombstonedTrackIds: number[] = [];
  const droppedFilePaths: string[] = [];
  const affectedPlaylistIds = new Set<number>();

  store.db.transaction(() => {
    let maxRating = keeper.rating;
    let totalPlays = keeper.play_count;
    let addedPlays = 0;
    const droppedPersistentIds: string[] = [];
    const addedToPlaylistPersistentIds = new Map<number, string>();

    const getPlaylistsStmt = store.db.prepare<{
      playlist_id: number;
      position: number;
      added_at: string;
    }>("SELECT playlist_id, position, added_at FROM playlist_tracks WHERE track_id = ?");
    const insertPlaylistStmt = store.db.prepare(
      "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)",
    );
    const deletePlaylistStmt = store.db.prepare("DELETE FROM playlist_tracks WHERE track_id = ?");
    const getPlaylistPersistentIdStmt = store.db.prepare<{ persistent_id: string }>(
      "SELECT persistent_id FROM playlists WHERE id = ?",
    );

    for (const dropId of uniqueDrops) {
      const row = store.getTrackRowById(dropId);
      if (row === undefined || row.excluded === 1) {
        continue;
      }

      if (row.rating > maxRating) {
        maxRating = row.rating;
      }
      totalPlays += row.play_count;
      addedPlays += row.play_count;

      const memberships = getPlaylistsStmt.all(dropId);
      for (const m of memberships) {
        const res = insertPlaylistStmt.run(
          m.playlist_id,
          input.keepTrackId,
          m.position,
          m.added_at,
        );
        affectedPlaylistIds.add(m.playlist_id);
        if (res.changes > 0 && !addedToPlaylistPersistentIds.has(m.playlist_id)) {
          const plRow = getPlaylistPersistentIdStmt.get(m.playlist_id);
          if (plRow !== undefined) {
            addedToPlaylistPersistentIds.set(m.playlist_id, plRow.persistent_id);
          }
        }
      }

      deletePlaylistStmt.run(dropId);
      store.tracks.tombstone(dropId);
      tombstonedTrackIds.push(dropId);
      droppedFilePaths.push(row.location);
      droppedPersistentIds.push(row.persistent_id);
    }

    if (tombstonedTrackIds.length > 0) {
      const nowIso = new Date().toISOString();
      store.tracks.updateStats({
        id: input.keepTrackId,
        rating: maxRating,
        playCount: totalPlays,
        dateModified: nowIso,
      });

      for (const playlistPersistentId of addedToPlaylistPersistentIds.values()) {
        store.cloudSync.enqueueMutation(
          "playlist_add_tracks",
          playlistPersistentId,
          { trackPersistentIds: [keeper.persistent_id] },
          nowIso,
        );
      }
      if (maxRating !== keeper.rating) {
        store.cloudSync.enqueueMutation(
          "track_patch",
          keeper.persistent_id,
          { fields: { rating: maxRating } },
          nowIso,
        );
      }
      if (addedPlays > 0) {
        store.cloudSync.enqueueMutation(
          "track_play_delta",
          keeper.persistent_id,
          { delta: addedPlays },
          nowIso,
        );
      }
      for (const dropPersistentId of droppedPersistentIds) {
        store.cloudSync.enqueueMutation("track_exclude", dropPersistentId, {}, nowIso);
      }
    }
  });

  return {
    keepTrackId: input.keepTrackId,
    tombstonedTrackIds,
    droppedFilePaths,
    affectedPlaylistIds: Array.from(affectedPlaylistIds),
  };
}
