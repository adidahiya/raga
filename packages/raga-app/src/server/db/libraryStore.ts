import crypto from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

import type {
  ArtworkSource,
  AudioFormat,
  ExportPreflight,
  FlaggedFormatCount,
  NativeExportPlaylist,
  NativeExportTrack,
  NativePlaylist,
  NativeTrack,
  PlaylistKind,
  PlaylistOrigin,
  SmartPlaylistRuleGroup,
  SmartPlaylistSortField,
  SwinsianImportPreflight,
  TrackFileStatus,
  WatchedFolder,
} from "@adahiya/raga-types";

import { type DatabaseAdapter, openSqliteDatabase } from "./adapter.js";
import { CloudSyncRepository } from "./cloudSyncRepository.js";
import { runMigrations } from "./migrations.js";
import { TrackRepository } from "./trackRepository.js";

export const APP_META_KEYS = {
  LIBRARY_PERSISTENT_ID: "library_persistent_id",
  FLAGGED_FORMATS_JSON: "flagged_formats_json",
  LAST_SWINSIAN_IMPORT_AT: "last_swinsian_import_at",
  LAST_SWINSIAN_XML_PATH: "last_swinsian_xml_path",
  WANTLIST_AUTO_SYNC_ENABLED: "wantlist_auto_sync_enabled",
  WANTLIST_AUTO_SYNC_INTERVAL_MS: "wantlist_auto_sync_interval_ms",
  WANTLIST_DEFAULT_CUTOFF_DAYS: "wantlist_default_cutoff_days",
  WANTLIST_LAST_AUTO_SYNC_AT: "wantlist_last_auto_sync_at",
} as const;

export const DEFAULT_FLAGGED_FORMATS: readonly AudioFormat[] = ["wav"];

export interface TrackRow extends Record<string, unknown> {
  id: number;
  persistent_id: string;
  location: string;
  location_key: string;
  volume_path: string;
  swinsian_location_url: string | null;
  watched_folder_id: number | null;
  file_status: string;
  excluded: number;
  tags_dirty: number;
  tags_dirty_fields: string | null;
  file_size: number | null;
  file_mtime_ms: number | null;
  file_ino: string | null;
  format: string;
  codec: string | null;
  bitrate: number | null;
  sample_rate: number | null;
  bit_depth: number | null;
  duration_ms: number | null;
  title: string;
  artist: string;
  album: string;
  album_artist: string;
  genre: string;
  grouping: string;
  comments: string;
  year: number | null;
  track_number: number | null;
  bpm: number | null;
  rating: number;
  play_count: number;
  volume_adjustment: number | null;
  artwork_hash: string | null;
  artwork_source: string | null;
  date_added: string;
  date_modified: string;
  swinsian_track_id: number | null;
  norm_title: string;
  norm_artist: string;
  norm_album: string;
  norm_album_artist: string;
  norm_genre: string;
  norm_grouping: string;
  norm_comments: string;
}

export interface PlaylistRow extends Record<string, unknown> {
  id: number;
  persistent_id: string;
  name: string;
  kind: string;
  origin: string;
  parent_id: number | null;
  sort_order: number;
  description: string;
  smart_rules_json: string | null;
  smart_sort_by: string | null;
  smart_sort_dir: string | null;
  smart_limit: number | null;
  created_at: string;
  updated_at: string;
}

export interface WatchedFolderRow extends Record<string, unknown> {
  id: number;
  path: string;
  location_key: string;
  volume_path: string;
  label: string;
  enabled: number;
  last_scan_at: string | null;
  created_at: string;
}

export function rowToNativeTrack(row: TrackRow): NativeTrack {
  return {
    id: row.id,
    persistentId: row.persistent_id,
    location: row.location,
    volumePath: row.volume_path,
    watchedFolderId: row.watched_folder_id,
    fileStatus: row.file_status as TrackFileStatus,
    tagsDirty: row.tags_dirty === 1,
    fileSize: row.file_size,
    fileMtimeMs: row.file_mtime_ms,
    format: row.format as AudioFormat,
    codec: row.codec,
    bitrate: row.bitrate,
    sampleRate: row.sample_rate,
    bitDepth: row.bit_depth,
    durationMs: row.duration_ms,
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumArtist: row.album_artist,
    genre: row.genre,
    grouping: row.grouping,
    comments: row.comments,
    year: row.year,
    trackNumber: row.track_number,
    bpm: row.bpm,
    rating: row.rating,
    playCount: row.play_count,
    volumeAdjustment: row.volume_adjustment,
    artworkHash: row.artwork_hash,
    artworkSource: row.artwork_source as ArtworkSource | null,
    dateAdded: row.date_added,
    dateModified: row.date_modified,
  };
}

export function rowToNativeExportTrack(row: TrackRow): NativeExportTrack {
  return {
    id: row.id,
    persistentId: row.persistent_id,
    location: row.location,
    swinsianLocationUrl: row.swinsian_location_url,
    format: row.format as AudioFormat,
    bitrate: row.bitrate,
    sampleRate: row.sample_rate,
    fileSize: row.file_size,
    durationMs: row.duration_ms,
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumArtist: row.album_artist,
    genre: row.genre,
    grouping: row.grouping,
    comments: row.comments,
    year: row.year,
    trackNumber: row.track_number,
    bpm: row.bpm,
    rating: row.rating,
    playCount: row.play_count,
    volumeAdjustment: row.volume_adjustment,
    dateAdded: row.date_added,
    dateModified: row.date_modified,
  };
}

export function rowToWatchedFolder(row: WatchedFolderRow): WatchedFolder {
  return {
    id: row.id,
    path: row.path,
    locationKey: row.location_key,
    volumePath: row.volume_path,
    label: row.label,
    enabled: row.enabled === 1,
    lastScanAt: row.last_scan_at,
    createdAt: row.created_at,
  };
}

export function rowToNativePlaylist(row: PlaylistRow, trackIds: number[]): NativePlaylist {
  const playlist: NativePlaylist = {
    id: row.id,
    persistentId: row.persistent_id,
    name: row.name,
    kind: row.kind as PlaylistKind,
    origin: row.origin as PlaylistOrigin,
    parentId: row.parent_id,
    sortOrder: row.sort_order,
    description: row.description,
    trackIds,
  };

  if (row.kind === "smart") {
    if (row.smart_rules_json !== null) {
      playlist.smartRules = JSON.parse(row.smart_rules_json) as SmartPlaylistRuleGroup;
    }
    playlist.smartSortBy = row.smart_sort_by as SmartPlaylistSortField | null;
    playlist.smartSortDir = row.smart_sort_dir as "asc" | "desc" | null;
    playlist.smartLimit = row.smart_limit;
  }

  return playlist;
}

export function generatePersistentIdHex(): string {
  return crypto.randomBytes(8).toString("hex");
}

export class NativeLibraryStore {
  readonly db: DatabaseAdapter;
  readonly tracks: TrackRepository;
  readonly cloudSync: CloudSyncRepository;
  readonly dbPath: string;
  readonly backupsDir: string | null;
  readonly schemaVersion: number;

  constructor(options: { dbPath: string; backupsDir?: string | null }) {
    this.dbPath = options.dbPath;
    if (options.dbPath !== ":memory:") {
      mkdirSync(path.dirname(options.dbPath), { recursive: true });
      this.backupsDir = options.backupsDir ?? path.join(path.dirname(options.dbPath), "backups");
    } else {
      this.backupsDir = options.backupsDir ?? null;
    }

    this.db = openSqliteDatabase(options.dbPath);
    this.schemaVersion = runMigrations(this.db);
    this.tracks = new TrackRepository(this.db);
    this.cloudSync = new CloudSyncRepository(this.db);
  }

  close(): void {
    this.db.close();
  }

  getMeta(key: string): string | null {
    const row = this.db
      .prepare<{ value: string }>("SELECT value FROM app_meta WHERE key = ?")
      .get(key);
    return row ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  getOrCreateLibraryPersistentId(): string {
    const existing = this.getMeta(APP_META_KEYS.LIBRARY_PERSISTENT_ID);
    if (existing !== null && existing.length > 0) {
      return existing;
    }
    const generated = generatePersistentIdHex();
    this.setMeta(APP_META_KEYS.LIBRARY_PERSISTENT_ID, generated);
    return generated;
  }

  getFlaggedFormats(): AudioFormat[] {
    const raw = this.getMeta(APP_META_KEYS.FLAGGED_FORMATS_JSON);
    if (raw === null) {
      return [...DEFAULT_FLAGGED_FORMATS];
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((v): v is AudioFormat => typeof v === "string");
      }
    } catch {
      // Fall back to default on corrupt JSON
    }
    return [...DEFAULT_FLAGGED_FORMATS];
  }

  setFlaggedFormats(formats: AudioFormat[]): AudioFormat[] {
    const unique = Array.from(new Set(formats));
    this.setMeta(APP_META_KEYS.FLAGGED_FORMATS_JSON, JSON.stringify(unique));
    return unique;
  }

  getAllActiveTracks(): NativeTrack[] {
    const rows = this.db
      .prepare<TrackRow>("SELECT * FROM tracks WHERE excluded = 0 ORDER BY id ASC")
      .all();
    return rows.map(rowToNativeTrack);
  }

  getRemovedTracks(): NativeTrack[] {
    const rows = this.db
      .prepare<TrackRow>("SELECT * FROM tracks WHERE excluded = 1 ORDER BY date_modified DESC")
      .all();
    return rows.map(rowToNativeTrack);
  }

  getTrackRowById(trackId: number): TrackRow | undefined {
    return this.db.prepare<TrackRow>("SELECT * FROM tracks WHERE id = ?").get(trackId);
  }

  getExcludedTracksCount(): number {
    const row = this.db
      .prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM tracks WHERE excluded = 1")
      .get();
    return row?.cnt ?? 0;
  }

  getDirtyTagCount(): number {
    const row = this.db
      .prepare<{
        cnt: number;
      }>("SELECT COUNT(*) AS cnt FROM tracks WHERE tags_dirty = 1 AND excluded = 0")
      .get();
    return row?.cnt ?? 0;
  }

  getAllPlaylists(): NativePlaylist[] {
    const rows = this.db
      .prepare<PlaylistRow>(
        "SELECT * FROM playlists ORDER BY parent_id ASC, sort_order ASC, id ASC",
      )
      .all();
    const membershipRows = this.db
      .prepare<{ playlist_id: number; track_id: number }>(
        `SELECT pt.playlist_id, pt.track_id
         FROM playlist_tracks pt
         JOIN tracks t ON t.id = pt.track_id
         WHERE t.excluded = 0
         ORDER BY pt.playlist_id ASC, pt.position ASC`,
      )
      .all();

    const trackIdsByPlaylist = new Map<number, number[]>();
    for (const m of membershipRows) {
      let list = trackIdsByPlaylist.get(m.playlist_id);
      if (list === undefined) {
        list = [];
        trackIdsByPlaylist.set(m.playlist_id, list);
      }
      list.push(m.track_id);
    }

    return rows.map((row) =>
      rowToNativePlaylist(row, row.kind === "manual" ? (trackIdsByPlaylist.get(row.id) ?? []) : []),
    );
  }

  getWatchedFolders(): WatchedFolder[] {
    const rows = this.db
      .prepare<WatchedFolderRow>("SELECT * FROM watched_folders ORDER BY id ASC")
      .all();
    return rows.map(rowToWatchedFolder);
  }

  getSwinsianImportPreflight(): SwinsianImportPreflight {
    const existingTrackCount =
      this.db
        .prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM tracks WHERE excluded = 0")
        .get()?.cnt ?? 0;
    const ragaCreatedPlaylistCount =
      this.db
        .prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM playlists WHERE origin = 'raga'")
        .get()?.cnt ?? 0;
    const smartPlaylistCount =
      this.db
        .prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM playlists WHERE kind = 'smart'")
        .get()?.cnt ?? 0;
    const dirtyTagCount = this.getDirtyTagCount();
    const lastImportAt = this.getMeta(APP_META_KEYS.LAST_SWINSIAN_IMPORT_AT);

    let editedTracksSinceImportCount = 0;
    if (lastImportAt !== null) {
      editedTracksSinceImportCount =
        this.db
          .prepare<{ cnt: number }>(
            `SELECT COUNT(*) AS cnt FROM tracks
             WHERE excluded = 0 AND (tags_dirty = 1 OR date_modified > ?)`,
          )
          .get(lastImportAt)?.cnt ?? 0;
    } else {
      editedTracksSinceImportCount = dirtyTagCount;
    }

    return {
      hasExistingLibrary: existingTrackCount > 0 || ragaCreatedPlaylistCount > 0,
      existingTrackCount,
      ragaCreatedPlaylistCount,
      smartPlaylistCount,
      editedTracksSinceImportCount,
      dirtyTagCount,
      lastSwinsianImportAt: lastImportAt,
    };
  }

  getExportScope(
    selectedPlaylistIds?: number[],
    evaluateSmartPlaylist?: (playlist: NativePlaylist) => number[],
  ): {
    tracks: NativeExportTrack[];
    playlists: NativeExportPlaylist[];
    flaggedFormatCounts: FlaggedFormatCount[];
  } {
    const allPlaylistRows = this.db
      .prepare<PlaylistRow>("SELECT * FROM playlists ORDER BY sort_order ASC, id ASC")
      .all();
    const playlistById = new Map<number, PlaylistRow>();
    for (const row of allPlaylistRows) {
      playlistById.set(row.id, row);
    }

    const membershipRows = this.db
      .prepare<{ playlist_id: number; track_id: number }>(
        `SELECT pt.playlist_id, pt.track_id
         FROM playlist_tracks pt
         JOIN tracks t ON t.id = pt.track_id
         WHERE t.excluded = 0
         ORDER BY pt.playlist_id ASC, pt.position ASC`,
      )
      .all();
    const manualTrackIds = new Map<number, number[]>();
    for (const m of membershipRows) {
      let arr = manualTrackIds.get(m.playlist_id);
      if (arr === undefined) {
        arr = [];
        manualTrackIds.set(m.playlist_id, arr);
      }
      arr.push(m.track_id);
    }

    const isFiltered = selectedPlaylistIds !== undefined && selectedPlaylistIds.length > 0;
    const includedPlaylistIds = new Set<number>();
    if (isFiltered) {
      for (const id of selectedPlaylistIds) {
        let curr: number | null = id;
        while (curr !== null && !includedPlaylistIds.has(curr)) {
          const row = playlistById.get(curr);
          if (row === undefined) {
            break;
          }
          includedPlaylistIds.add(curr);
          curr = row.parent_id;
        }
      }
    } else {
      for (const row of allPlaylistRows) {
        includedPlaylistIds.add(row.id);
      }
    }

    const exportPlaylists: NativeExportPlaylist[] = [];
    const referencedTrackIds = new Set<number>();

    if (evaluateSmartPlaylist === undefined) {
      const unevaluatedSmartNames = allPlaylistRows
        .filter((row) => includedPlaylistIds.has(row.id) && row.kind === "smart")
        .map((row) => row.name);
      if (unevaluatedSmartNames.length > 0) {
        throw new Error(
          `Cannot export Rekordbox XML without a smart playlist evaluator for: ${unevaluatedSmartNames.join(", ")}`,
        );
      }
    }

    for (const row of allPlaylistRows) {
      if (!includedPlaylistIds.has(row.id)) {
        continue;
      }
      let trackIds: number[] = [];
      if (row.kind === "manual") {
        trackIds = manualTrackIds.get(row.id) ?? [];
      } else if (row.kind === "smart" && evaluateSmartPlaylist !== undefined) {
        const nativePlaylist = rowToNativePlaylist(row, []);
        trackIds = evaluateSmartPlaylist(nativePlaylist);
      }
      for (const trackId of trackIds) {
        referencedTrackIds.add(trackId);
      }
      const parentPersistentId =
        row.parent_id !== null ? (playlistById.get(row.parent_id)?.persistent_id ?? null) : null;
      exportPlaylists.push({
        id: row.id,
        persistentId: row.persistent_id,
        name: row.name,
        kind: row.kind as PlaylistKind,
        parentPersistentId,
        description: row.description,
        trackIds,
      });
    }

    const allActiveRows = this.db
      .prepare<TrackRow>("SELECT * FROM tracks WHERE excluded = 0 ORDER BY id ASC")
      .all();

    const exportTrackRows = isFiltered
      ? allActiveRows.filter((row) => referencedTrackIds.has(row.id))
      : allActiveRows;

    const flaggedFormats = new Set(this.getFlaggedFormats());
    const flaggedCountsMap = new Map<AudioFormat, number>();
    for (const row of exportTrackRows) {
      const fmt = row.format as AudioFormat;
      if (flaggedFormats.has(fmt)) {
        flaggedCountsMap.set(fmt, (flaggedCountsMap.get(fmt) ?? 0) + 1);
      }
    }
    const flaggedFormatCounts: FlaggedFormatCount[] = Array.from(flaggedCountsMap.entries()).map(
      ([format, count]) => ({ format, count }),
    );

    return {
      tracks: exportTrackRows.map(rowToNativeExportTrack),
      playlists: exportPlaylists,
      flaggedFormatCounts,
    };
  }

  getExportPreflight(
    selectedPlaylistIds?: number[],
    evaluateSmartPlaylist?: (playlist: NativePlaylist) => number[],
  ): ExportPreflight {
    const scope = this.getExportScope(selectedPlaylistIds, evaluateSmartPlaylist);
    return {
      trackCount: scope.tracks.length,
      playlistCount: scope.playlists.length,
      flaggedFormatCounts: scope.flaggedFormatCounts,
    };
  }
}
