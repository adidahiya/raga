import { existsSync, statSync } from "node:fs";
import path from "node:path";

import {
  canonicalizeGenre,
  convertSwinsianPersistentIdToHex,
  formatFromExtension,
  fromMusicAppFileUrl,
  loadSwinsianLibrary,
  normalizeSearchText,
  resolveVolumePath,
  toLocationKey,
} from "@adahiya/raga-lib";
import type {
  PlaylistDefinition,
  SuggestedWatchedFolder,
  SwinsianImportMode,
  SwinsianImportSummary,
  SwinsianTrackDefinition,
  WatchedFolder,
} from "@adahiya/raga-types";

import { createWalSafeBackup } from "../db/backup.js";
import { APP_META_KEYS, type NativeLibraryStore } from "../db/libraryStore.js";
import { relinkAcquiredTracksByPersistentId } from "../discovery/discoveryStore.js";

export class LibraryNotEmptyError extends Error {
  readonly code = "LIBRARY_NOT_EMPTY" as const;

  constructor(existingTrackCount: number, existingPlaylistCount: number) {
    super(
      `Library already contains ${String(existingTrackCount)} track(s) and ${String(existingPlaylistCount)} playlist(s); use mode "replace" to overwrite.`,
    );
    this.name = "LibraryNotEmptyError";
  }
}

export interface ImportSwinsianXmlOptions {
  filepath: string;
  mode: SwinsianImportMode;
  backupsDir?: string | null;
  /** Optional override for volume online check (used in tests and Phase 1b volumeStatus). */
  isVolumeOnline?: (volumePath: string) => boolean;
  /** Optional timestamp override for deterministic tests. */
  now?: Date;
}

function defaultIsVolumeOnline(volumePath: string): boolean {
  if (volumePath === "/") {
    return true;
  }
  if (!existsSync(volumePath)) {
    return false;
  }
  try {
    return statSync(volumePath).dev !== statSync(path.dirname(volumePath)).dev;
  } catch {
    return false;
  }
}

function toIsoStringOrFallback(value: Date | string | undefined, fallbackIso: string): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === "string" && value.length > 0) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return fallbackIso;
}

function toOptionalInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  return null;
}

function toOptionalReal(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function toStringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function findMatchingWatchedFolderId(
  locationKey: string,
  watchedFolders: readonly WatchedFolder[],
): number | null {
  let bestMatch: WatchedFolder | null = null;
  for (const folder of watchedFolders) {
    const prefix = folder.locationKey.endsWith("/") ? folder.locationKey : `${folder.locationKey}/`;
    if (locationKey === folder.locationKey || locationKey.startsWith(prefix)) {
      if (bestMatch === null || folder.locationKey.length > bestMatch.locationKey.length) {
        bestMatch = folder;
      }
    }
  }
  return bestMatch ? bestMatch.id : null;
}

function computeCommonDirectory(paths: readonly string[]): string {
  if (paths.length === 0) {
    return "/";
  }
  const splitDirs = paths.map((p) => path.dirname(p).split("/"));
  const first = splitDirs[0];
  let commonLen = first.length;
  for (let i = 1; i < splitDirs.length; i += 1) {
    const curr = splitDirs[i];
    const maxLen = Math.min(commonLen, curr.length);
    let j = 0;
    while (j < maxLen && first[j] === curr[j]) {
      j += 1;
    }
    commonLen = j;
  }
  const joined = first.slice(0, commonLen).join("/");
  return joined.length > 0 ? joined : "/";
}

function computeSuggestedWatchedFolders(
  importedTracks: readonly { location: string; volumePath: string }[],
): SuggestedWatchedFolder[] {
  const pathsByVolume = new Map<string, string[]>();
  for (const track of importedTracks) {
    let list = pathsByVolume.get(track.volumePath);
    if (list === undefined) {
      list = [];
      pathsByVolume.set(track.volumePath, list);
    }
    list.push(track.location);
  }

  const suggestions: SuggestedWatchedFolder[] = [];
  for (const [volumePath, paths] of pathsByVolume.entries()) {
    const commonDir = computeCommonDirectory(paths);
    // Avoid suggesting an overly broad bare volume root (e.g. /Volumes/CZSSD or /)
    // when tracks live in subdirectories: group by top-level directory under volumePath instead.
    const normalizedVol =
      volumePath.endsWith("/") && volumePath !== "/" ? volumePath.slice(0, -1) : volumePath;
    if (commonDir === normalizedVol) {
      const volPrefix = normalizedVol === "/" ? "/" : `${normalizedVol}/`;
      const byTopSubdir = new Map<string, string[]>();
      for (const filePath of paths) {
        const dir = path.dirname(filePath);
        if (dir === normalizedVol || !dir.startsWith(volPrefix)) {
          continue;
        }
        const rel = dir.slice(volPrefix.length);
        const topSeg = rel.split("/")[0];
        if (!topSeg) {
          continue;
        }
        const bucketKey = normalizedVol === "/" ? `/${topSeg}` : `${normalizedVol}/${topSeg}`;
        const bucket = byTopSubdir.get(bucketKey) ?? [];
        bucket.push(filePath);
        byTopSubdir.set(bucketKey, bucket);
      }

      if (byTopSubdir.size > 0) {
        for (const bucketPaths of byTopSubdir.values()) {
          const subdirCommon = computeCommonDirectory(bucketPaths);
          suggestions.push({
            path: subdirCommon,
            volumePath,
            label: path.basename(subdirCommon) || volumePath,
            trackCount: bucketPaths.length,
          });
        }
        continue;
      }
    }

    suggestions.push({
      path: commonDir,
      volumePath,
      label: path.basename(commonDir) || volumePath,
      trackCount: paths.length,
    });
  }
  return suggestions.sort((a, b) => b.trackCount - a.trackCount);
}

/**
 * One-way importer from SwinsianLibrary.XML into the native SQLite library store.
 */
export function importSwinsianXml(
  store: NativeLibraryStore,
  options: ImportSwinsianXmlOptions,
): SwinsianImportSummary {
  if (options.mode === "initial") {
    const existingTrackCount =
      store.db.prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM tracks").get()?.cnt ?? 0;
    const existingPlaylistCount =
      store.db.prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM playlists").get()?.cnt ?? 0;
    if (existingTrackCount > 0 || existingPlaylistCount > 0) {
      throw new LibraryNotEmptyError(existingTrackCount, existingPlaylistCount);
    }
  }

  const library = loadSwinsianLibrary(options.filepath);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const isVolumeOnline = options.isVolumeOnline ?? defaultIsVolumeOnline;

  let backupPath: string | null = null;
  const backupsDir = options.backupsDir !== undefined ? options.backupsDir : store.backupsDir;
  if (options.mode === "replace" && backupsDir !== null) {
    backupPath = createWalSafeBackup(store.db, backupsDir, { now });
  }

  const watchedFolders = store.getWatchedFolders();
  const rawTracks: SwinsianTrackDefinition[] = Object.values(library.Tracks);
  const rawPlaylists: PlaylistDefinition[] = Array.isArray(library.Playlists)
    ? library.Playlists
    : [];

  // Identify playlists that are referenced as parent folders by another playlist
  const parentPersistentIds = new Set<string>();
  for (const pl of rawPlaylists) {
    if (typeof pl["Parent Persistent ID"] === "string" && pl["Parent Persistent ID"].length > 0) {
      parentPersistentIds.add(pl["Parent Persistent ID"]);
    }
  }

  const volumeOnlineCache = new Map<string, boolean>();
  const checkVolumeOnline = (volumePath: string): boolean => {
    let cached = volumeOnlineCache.get(volumePath);
    if (cached === undefined) {
      cached = isVolumeOnline(volumePath);
      volumeOnlineCache.set(volumePath, cached);
    }
    return cached;
  };

  let importedTracksCount = 0;
  let importedPlaylistsCount = 0;
  let importedFoldersCount = 0;
  let dedupedPlaylistEntriesCount = 0;
  let danglingTrackRefsCount = 0;
  let duplicateLocationCount = 0;
  const importedTrackPaths: { location: string; volumePath: string }[] = [];

  store.db.transaction(() => {
    if (options.mode === "replace") {
      // Clear library data only — preserve watched_folders and app_meta (e.g. flagged_formats_json)
      store.db.exec("DELETE FROM playlist_tracks;");
      store.db.exec("DELETE FROM playlists;");
      store.db.exec("DELETE FROM tracks;");
    }

    if (
      typeof library["Library Persistent ID"] === "string" &&
      library["Library Persistent ID"].length > 0
    ) {
      store.setMeta(APP_META_KEYS.LIBRARY_PERSISTENT_ID, library["Library Persistent ID"]);
    } else {
      store.getOrCreateLibraryPersistentId();
    }

    store.setMeta(APP_META_KEYS.LAST_SWINSIAN_IMPORT_AT, nowIso);
    store.setMeta(APP_META_KEYS.LAST_SWINSIAN_XML_PATH, options.filepath);

    const insertTrackStmt = store.db.prepare(`
      INSERT INTO tracks (
        id, persistent_id, location, location_key, volume_path, swinsian_location_url,
        watched_folder_id, file_status, excluded, tags_dirty,
        file_size, file_mtime_ms, file_ino,
        format, codec, bitrate, sample_rate, bit_depth, duration_ms,
        title, artist, album, album_artist, genre, grouping, comments,
        year, track_number, bpm, rating, play_count, volume_adjustment,
        artwork_hash, artwork_source,
        date_added, date_modified, swinsian_track_id,
        norm_title, norm_artist, norm_album, norm_album_artist,
        norm_genre, norm_grouping, norm_comments
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, 0, 0,
        ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        NULL, NULL,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?
      )
    `);

    const importedTrackIds = new Set<number>();
    const keptTrackIdByLocationKey = new Map<string, number>();
    const remappedTrackId = new Map<number, number>();

    for (const track of rawTracks) {
      const trackId = track["Track ID"];
      const rawLocationUrl = track.Location;
      const location = fromMusicAppFileUrl(rawLocationUrl);
      const locationKey = toLocationKey(location);

      const existingTrackId = keptTrackIdByLocationKey.get(locationKey);
      if (existingTrackId !== undefined) {
        duplicateLocationCount += 1;
        remappedTrackId.set(trackId, existingTrackId);
        continue;
      }
      keptTrackIdByLocationKey.set(locationKey, trackId);

      const volumePath = resolveVolumePath(location);
      const persistentId = convertSwinsianPersistentIdToHex(track["Persistent ID"]);
      const format = formatFromExtension(location);
      const watchedFolderId = findMatchingWatchedFolderId(locationKey, watchedFolders);

      let fileSize = toOptionalInt(track.Size);
      let fileMtimeMs: number | null = null;
      let fileIno: string | null = null;
      let fileStatus: "ok" | "missing" = "ok";

      if (checkVolumeOnline(volumePath)) {
        try {
          const stats = statSync(location);
          fileSize = stats.size;
          fileMtimeMs = Math.round(stats.mtimeMs);
          fileIno = String(stats.ino);
          fileStatus = "ok";
        } catch {
          fileStatus = "missing";
        }
      }

      const title = toStringOrEmpty(track.Name);
      const artist = toStringOrEmpty(track.Artist);
      const album = toStringOrEmpty(track.Album);
      const albumArtist = toStringOrEmpty(track["Album Artist"]);
      const { display: genre, normalized: normGenre } = canonicalizeGenre(
        toStringOrEmpty(track.Genre),
      );
      const grouping = toStringOrEmpty(track.Grouping);
      const comments = toStringOrEmpty(track.Comments);

      const dateAdded = toIsoStringOrFallback(track["Date Added"], nowIso);
      const dateModified = toIsoStringOrFallback(track["Date Modified"], dateAdded);

      insertTrackStmt.run(
        trackId,
        persistentId,
        location,
        locationKey,
        volumePath,
        rawLocationUrl,
        watchedFolderId,
        fileStatus,
        fileSize,
        fileMtimeMs,
        fileIno,
        format,
        null,
        toOptionalInt(track["Bit Rate"]),
        toOptionalInt(track["Sample Rate"]),
        null,
        toOptionalInt(track["Total Time"]),
        title,
        artist,
        album,
        albumArtist,
        genre,
        grouping,
        comments,
        toOptionalInt(track.Year),
        toOptionalInt(track["Track Number"]),
        toOptionalReal(track.BPM),
        toOptionalInt(track.Rating) ?? 0,
        toOptionalInt(track["Play Count"]) ?? 0,
        toOptionalInt(track["Volume Adjustment"]),
        dateAdded,
        dateModified,
        trackId,
        normalizeSearchText(title),
        normalizeSearchText(artist),
        normalizeSearchText(album),
        normalizeSearchText(albumArtist),
        normGenre,
        normalizeSearchText(grouping),
        normalizeSearchText(comments),
      );

      importedTrackIds.add(trackId);
      importedTrackPaths.push({ location, volumePath });
      importedTracksCount += 1;
    }

    // Filter out system playlists (Master: true and "Music")
    const userPlaylists = rawPlaylists.filter((pl) => pl.Master !== true && pl.Name !== "Music");

    const insertPlaylistStmt = store.db.prepare(`
      INSERT INTO playlists (
        persistent_id, name, kind, origin, parent_id, sort_order, description,
        created_at, updated_at
      ) VALUES (?, ?, ?, 'swinsian', NULL, ?, ?, ?, ?)
    `);

    const playlistIdByPersistentId = new Map<string, number>();
    const pendingParentLinks: { playlistId: number; parentPersistentId: string }[] = [];
    const playlistEntriesToInsert: { playlistId: number; items: { "Track ID": number }[] }[] = [];

    userPlaylists.forEach((pl, index) => {
      const persistentId = pl["Playlist Persistent ID"];
      const isFolder = pl.Folder === true || parentPersistentIds.has(persistentId);
      const kind = isFolder ? "folder" : "manual";
      const description = typeof pl.Description === "string" ? pl.Description : "";

      const res = insertPlaylistStmt.run(
        persistentId,
        pl.Name,
        kind,
        index,
        description,
        nowIso,
        nowIso,
      );
      const playlistId = Number(res.lastInsertRowid);
      playlistIdByPersistentId.set(persistentId, playlistId);

      if (isFolder) {
        importedFoldersCount += 1;
      } else {
        importedPlaylistsCount += 1;
      }

      if (typeof pl["Parent Persistent ID"] === "string" && pl["Parent Persistent ID"].length > 0) {
        pendingParentLinks.push({
          playlistId,
          parentPersistentId: pl["Parent Persistent ID"],
        });
      }

      if (!isFolder && Array.isArray(pl["Playlist Items"])) {
        playlistEntriesToInsert.push({ playlistId, items: pl["Playlist Items"] });
      }
    });

    const updateParentStmt = store.db.prepare("UPDATE playlists SET parent_id = ? WHERE id = ?");
    for (const link of pendingParentLinks) {
      const parentId = playlistIdByPersistentId.get(link.parentPersistentId);
      if (parentId !== undefined) {
        updateParentStmt.run(parentId, link.playlistId);
      }
    }

    const insertPlaylistTrackStmt = store.db.prepare(`
      INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at)
      VALUES (?, ?, ?, ?)
    `);

    for (const entry of playlistEntriesToInsert) {
      const seenTrackIds = new Set<number>();
      let position = 0;
      for (const item of entry.items) {
        const rawTrackId = item["Track ID"];
        const trackId = remappedTrackId.get(rawTrackId) ?? rawTrackId;
        if (!importedTrackIds.has(trackId)) {
          danglingTrackRefsCount += 1;
          continue;
        }
        if (seenTrackIds.has(trackId)) {
          dedupedPlaylistEntriesCount += 1;
          continue;
        }
        seenTrackIds.add(trackId);
        insertPlaylistTrackStmt.run(entry.playlistId, trackId, position, nowIso);
        position += 1;
      }
    }

    // Re-link any Discovery acquired items whose matched_track_id was nulled by Replace DELETE FROM tracks
    relinkAcquiredTracksByPersistentId(store.db);
  });

  return {
    importedTracksCount,
    importedPlaylistsCount,
    importedFoldersCount,
    dedupedPlaylistEntriesCount,
    danglingTrackRefsCount,
    duplicateLocationCount,
    backupPath,
    suggestedWatchedFolders: computeSuggestedWatchedFolders(importedTrackPaths),
  };
}
