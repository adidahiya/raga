import { canonicalizeGenre, normalizeSearchText } from "@adahiya/raga-lib";
import type { ArtworkSource, AudioFormat, TrackFileStatus } from "@adahiya/raga-types";

import type { DatabaseAdapter, PreparedStatement } from "./adapter.js";

export interface TrackNormalizedTextInput {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  grouping: string;
  comments: string;
}

export interface TrackNormalizedColumns {
  canonicalGenre: string;
  normTitle: string;
  normArtist: string;
  normAlbum: string;
  normAlbumArtist: string;
  normGenre: string;
  normGrouping: string;
  normComments: string;
}

export function computeTrackNormalizedColumns(
  fields: TrackNormalizedTextInput,
): TrackNormalizedColumns {
  const genre = canonicalizeGenre(fields.genre);
  return {
    canonicalGenre: genre.display,
    normTitle: normalizeSearchText(fields.title),
    normArtist: normalizeSearchText(fields.artist),
    normAlbum: normalizeSearchText(fields.album),
    normAlbumArtist: normalizeSearchText(fields.albumArtist),
    normGenre: genre.normalized,
    normGrouping: normalizeSearchText(fields.grouping),
    normComments: normalizeSearchText(fields.comments),
  };
}

export interface InsertImportedTrackInput {
  id: number;
  persistentId: string;
  location: string;
  locationKey: string;
  volumePath: string;
  swinsianLocationUrl: string | null;
  watchedFolderId: number | null;
  fileStatus: TrackFileStatus;
  fileSize: number | null;
  fileMtimeMs: number | null;
  fileIno: string | null;
  format: AudioFormat;
  codec: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  durationMs: number | null;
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
  playCount: number;
  volumeAdjustment: number | null;
  dateAdded: string;
  dateModified: string;
  swinsianTrackId: number | null;
}

export interface InsertDiscoveredTrackInput {
  persistentId: string;
  location: string;
  locationKey: string;
  volumePath: string;
  watchedFolderId: number | null;
  fileSize: number | null;
  fileMtimeMs: number | null;
  fileIno: string | null;
  format: AudioFormat;
  codec: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  durationMs: number | null;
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
  dateAdded: string;
  dateModified: string;
}

export interface InsertTombstoneTrackInput {
  persistentId: string;
  location: string;
  locationKey: string;
  volumePath: string;
  watchedFolderId: number | null;
  fileSize: number | null;
  fileMtimeMs: number | null;
  fileIno: string | null;
  format: string;
  title: string;
  dateAdded: string;
  dateModified: string;
}

export interface UpdateTrackDiskMetadataInput {
  id: number;
  watchedFolderId: number | null;
  fileSize: number | null;
  fileMtimeMs: number | null;
  fileIno: string | null;
  format: AudioFormat;
  codec: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  durationMs: number | null;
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
  dateModified: string;
}

export interface UpdateTrackTagsInput {
  id: number;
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
  tagsDirty: number;
  tagsDirtyFields: string | null;
  /** When omitted (`undefined`), leaves the existing `file_mtime_ms` untouched. */
  fileMtimeMs?: number | null;
  /** When omitted (`undefined`), leaves the existing `file_size` untouched. */
  fileSize?: number | null;
  dateModified: string;
}

export interface MoveTrackLocationInput {
  id: number;
  location: string;
  locationKey: string;
  volumePath: string;
  watchedFolderId: number | null;
  fileSize: number | null;
  fileMtimeMs: number | null;
}

export interface RelinkTrackLocationInput {
  id: number;
  location: string;
  locationKey: string;
  volumePath: string;
  fileSize: number | null;
  fileMtimeMs: number | null;
  dateModified: string;
}

export interface ApplyFormatSwapInput {
  id: number;
  location: string;
  locationKey: string;
  volumePath: string;
  watchedFolderId: number | null;
  fileSize: number | null;
  fileMtimeMs: number | null;
  fileIno: string | null;
  format: string;
  codec: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  durationMs: number | null;
  dateModified: string;
}

export interface SetTrackArtworkInput {
  id: number;
  artworkHash: string;
  artworkSource: ArtworkSource;
}

export interface UpdateEmbeddedArtworkInput {
  id: number;
  artworkHash: string;
  fileMtimeMs: number | null;
  fileSize: number | null;
  dateModified: string;
}

/**
 * Centralizes `tracks` table write queries and `norm_*` search column maintenance
 * using native `node:sqlite` named parameters.
 */
export class TrackRepository {
  private readonly db: DatabaseAdapter;
  private insertImportedStmt: PreparedStatement | null = null;
  private insertDiscoveredStmt: PreparedStatement | null = null;
  private insertTombstoneIgnoreStmt: PreparedStatement | null = null;
  private updateFromDiskStmt: PreparedStatement | null = null;
  private updateTagsStmt: PreparedStatement | null = null;
  private updateTagsWithMtimeStmt: PreparedStatement | null = null;
  private markMissingStmt: PreparedStatement | null = null;
  private tombstoneStmt: PreparedStatement | null = null;
  private restoreStmt: PreparedStatement | null = null;
  private setArtworkStmt: PreparedStatement | null = null;

  constructor(db: DatabaseAdapter) {
    this.db = db;
  }

  insertImportedTrack(input: InsertImportedTrackInput): void {
    this.insertImportedStmt ??= this.db.prepare(`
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
        $id, $persistentId, $location, $locationKey, $volumePath, $swinsianLocationUrl,
        $watchedFolderId, $fileStatus, 0, 0,
        $fileSize, $fileMtimeMs, $fileIno,
        $format, $codec, $bitrate, $sampleRate, $bitDepth, $durationMs,
        $title, $artist, $album, $albumArtist, $genre, $grouping, $comments,
        $year, $trackNumber, $bpm, $rating, $playCount, $volumeAdjustment,
        NULL, NULL,
        $dateAdded, $dateModified, $swinsianTrackId,
        $normTitle, $normArtist, $normAlbum, $normAlbumArtist,
        $normGenre, $normGrouping, $normComments
      )
    `);

    const norm = computeTrackNormalizedColumns(input);
    this.insertImportedStmt.run({
      $id: input.id,
      $persistentId: input.persistentId,
      $location: input.location,
      $locationKey: input.locationKey,
      $volumePath: input.volumePath,
      $swinsianLocationUrl: input.swinsianLocationUrl,
      $watchedFolderId: input.watchedFolderId,
      $fileStatus: input.fileStatus,
      $fileSize: input.fileSize,
      $fileMtimeMs: input.fileMtimeMs,
      $fileIno: input.fileIno,
      $format: input.format,
      $codec: input.codec,
      $bitrate: input.bitrate,
      $sampleRate: input.sampleRate,
      $bitDepth: input.bitDepth,
      $durationMs: input.durationMs,
      $title: input.title,
      $artist: input.artist,
      $album: input.album,
      $albumArtist: input.albumArtist,
      $genre: norm.canonicalGenre,
      $grouping: input.grouping,
      $comments: input.comments,
      $year: input.year,
      $trackNumber: input.trackNumber,
      $bpm: input.bpm,
      $rating: input.rating,
      $playCount: input.playCount,
      $volumeAdjustment: input.volumeAdjustment,
      $dateAdded: input.dateAdded,
      $dateModified: input.dateModified,
      $swinsianTrackId: input.swinsianTrackId,
      $normTitle: norm.normTitle,
      $normArtist: norm.normArtist,
      $normAlbum: norm.normAlbum,
      $normAlbumArtist: norm.normAlbumArtist,
      $normGenre: norm.normGenre,
      $normGrouping: norm.normGrouping,
      $normComments: norm.normComments,
    });
  }

  insertDiscoveredTrack(input: InsertDiscoveredTrackInput): number {
    this.insertDiscoveredStmt ??= this.db.prepare(`
      INSERT INTO tracks (
        persistent_id, location, location_key, volume_path, watched_folder_id,
        file_status, file_size, file_mtime_ms, file_ino, format,
        codec, bitrate, sample_rate, bit_depth, duration_ms,
        title, artist, album, album_artist, genre, grouping, comments,
        year, track_number, bpm, rating,
        date_added, date_modified,
        norm_title, norm_artist, norm_album, norm_album_artist,
        norm_genre, norm_grouping, norm_comments
      ) VALUES (
        $persistentId, $location, $locationKey, $volumePath, $watchedFolderId,
        'ok', $fileSize, $fileMtimeMs, $fileIno, $format,
        $codec, $bitrate, $sampleRate, $bitDepth, $durationMs,
        $title, $artist, $album, $albumArtist, $genre, $grouping, $comments,
        $year, $trackNumber, $bpm, $rating,
        $dateAdded, $dateModified,
        $normTitle, $normArtist, $normAlbum, $normAlbumArtist,
        $normGenre, $normGrouping, $normComments
      )
    `);

    const norm = computeTrackNormalizedColumns(input);
    const res = this.insertDiscoveredStmt.run({
      $persistentId: input.persistentId,
      $location: input.location,
      $locationKey: input.locationKey,
      $volumePath: input.volumePath,
      $watchedFolderId: input.watchedFolderId,
      $fileSize: input.fileSize,
      $fileMtimeMs: input.fileMtimeMs,
      $fileIno: input.fileIno,
      $format: input.format,
      $codec: input.codec,
      $bitrate: input.bitrate,
      $sampleRate: input.sampleRate,
      $bitDepth: input.bitDepth,
      $durationMs: input.durationMs,
      $title: input.title,
      $artist: input.artist,
      $album: input.album,
      $albumArtist: input.albumArtist,
      $genre: norm.canonicalGenre,
      $grouping: input.grouping,
      $comments: input.comments,
      $year: input.year,
      $trackNumber: input.trackNumber,
      $bpm: input.bpm,
      $rating: input.rating,
      $dateAdded: input.dateAdded,
      $dateModified: input.dateModified,
      $normTitle: norm.normTitle,
      $normArtist: norm.normArtist,
      $normAlbum: norm.normAlbum,
      $normAlbumArtist: norm.normAlbumArtist,
      $normGenre: norm.normGenre,
      $normGrouping: norm.normGrouping,
      $normComments: norm.normComments,
    });
    return Number(res.lastInsertRowid);
  }

  insertTombstoneIgnore(input: InsertTombstoneTrackInput): void {
    this.insertTombstoneIgnoreStmt ??= this.db.prepare(`
      INSERT OR IGNORE INTO tracks (
        persistent_id, location, location_key, volume_path, watched_folder_id,
        file_status, file_size, file_mtime_ms, file_ino, format, title, norm_title,
        excluded, date_added, date_modified
      ) VALUES (
        $persistentId, $location, $locationKey, $volumePath, $watchedFolderId,
        'ok', $fileSize, $fileMtimeMs, $fileIno, $format, $title, $normTitle,
        1, $dateAdded, $dateModified
      )
    `);

    this.insertTombstoneIgnoreStmt.run({
      $persistentId: input.persistentId,
      $location: input.location,
      $locationKey: input.locationKey,
      $volumePath: input.volumePath,
      $watchedFolderId: input.watchedFolderId,
      $fileSize: input.fileSize,
      $fileMtimeMs: input.fileMtimeMs,
      $fileIno: input.fileIno,
      $format: input.format,
      $title: input.title,
      $normTitle: normalizeSearchText(input.title),
      $dateAdded: input.dateAdded,
      $dateModified: input.dateModified,
    });
  }

  updateFromDiskMetadata(input: UpdateTrackDiskMetadataInput): void {
    this.updateFromDiskStmt ??= this.db.prepare(`
      UPDATE tracks
      SET watched_folder_id = $watchedFolderId, file_status = 'ok',
          file_size = $fileSize, file_mtime_ms = $fileMtimeMs, file_ino = $fileIno,
          format = $format, codec = $codec, bitrate = $bitrate,
          sample_rate = $sampleRate, bit_depth = $bitDepth, duration_ms = $durationMs,
          title = $title, artist = $artist, album = $album, album_artist = $albumArtist,
          genre = $genre, grouping = $grouping, comments = $comments,
          year = $year, track_number = $trackNumber, bpm = $bpm,
          norm_title = $normTitle, norm_artist = $normArtist, norm_album = $normAlbum,
          norm_album_artist = $normAlbumArtist, norm_genre = $normGenre,
          norm_grouping = $normGrouping, norm_comments = $normComments,
          date_modified = $dateModified
      WHERE id = $id
    `);

    const norm = computeTrackNormalizedColumns(input);
    this.updateFromDiskStmt.run({
      $id: input.id,
      $watchedFolderId: input.watchedFolderId,
      $fileSize: input.fileSize,
      $fileMtimeMs: input.fileMtimeMs,
      $fileIno: input.fileIno,
      $format: input.format,
      $codec: input.codec,
      $bitrate: input.bitrate,
      $sampleRate: input.sampleRate,
      $bitDepth: input.bitDepth,
      $durationMs: input.durationMs,
      $title: input.title,
      $artist: input.artist,
      $album: input.album,
      $albumArtist: input.albumArtist,
      $genre: norm.canonicalGenre,
      $grouping: input.grouping,
      $comments: input.comments,
      $year: input.year,
      $trackNumber: input.trackNumber,
      $bpm: input.bpm,
      $normTitle: norm.normTitle,
      $normArtist: norm.normArtist,
      $normAlbum: norm.normAlbum,
      $normAlbumArtist: norm.normAlbumArtist,
      $normGenre: norm.normGenre,
      $normGrouping: norm.normGrouping,
      $normComments: norm.normComments,
      $dateModified: input.dateModified,
    });
  }

  updateFileStatusAndInode(input: {
    id: number;
    watchedFolderId: number | null;
    fileSize: number | null;
    fileIno: string | null;
  }): void {
    this.db
      .prepare(
        `UPDATE tracks
         SET watched_folder_id = $watchedFolderId, file_status = 'ok',
             file_size = $fileSize, file_ino = $fileIno
         WHERE id = $id`,
      )
      .run({
        $id: input.id,
        $watchedFolderId: input.watchedFolderId,
        $fileSize: input.fileSize,
        $fileIno: input.fileIno,
      });
  }

  moveLocation(input: MoveTrackLocationInput): void {
    this.db
      .prepare(
        `UPDATE tracks
         SET location = $location, location_key = $locationKey, volume_path = $volumePath,
             watched_folder_id = $watchedFolderId, swinsian_location_url = NULL,
             file_status = 'ok', file_size = $fileSize, file_mtime_ms = $fileMtimeMs
         WHERE id = $id`,
      )
      .run({
        $id: input.id,
        $location: input.location,
        $locationKey: input.locationKey,
        $volumePath: input.volumePath,
        $watchedFolderId: input.watchedFolderId,
        $fileSize: input.fileSize,
        $fileMtimeMs: input.fileMtimeMs,
      });
  }

  relinkLocation(input: RelinkTrackLocationInput): void {
    this.db
      .prepare(
        `UPDATE tracks
         SET location = $location, location_key = $locationKey, volume_path = $volumePath,
             swinsian_location_url = NULL, file_status = 'ok',
             file_size = COALESCE($fileSize, file_size),
             file_mtime_ms = COALESCE($fileMtimeMs, file_mtime_ms),
             date_modified = $dateModified
         WHERE id = $id`,
      )
      .run({
        $id: input.id,
        $location: input.location,
        $locationKey: input.locationKey,
        $volumePath: input.volumePath,
        $fileSize: input.fileSize,
        $fileMtimeMs: input.fileMtimeMs,
        $dateModified: input.dateModified,
      });
  }

  updateTags(input: UpdateTrackTagsInput): void {
    const norm = computeTrackNormalizedColumns(input);
    const sharedParams = {
      $id: input.id,
      $title: input.title,
      $artist: input.artist,
      $album: input.album,
      $albumArtist: input.albumArtist,
      $genre: input.genre,
      $grouping: input.grouping,
      $comments: input.comments,
      $year: input.year,
      $trackNumber: input.trackNumber,
      $bpm: input.bpm,
      $rating: input.rating,
      $tagsDirty: input.tagsDirty,
      $tagsDirtyFields: input.tagsDirtyFields,
      $normTitle: norm.normTitle,
      $normArtist: norm.normArtist,
      $normAlbum: norm.normAlbum,
      $normAlbumArtist: norm.normAlbumArtist,
      $normGenre: norm.normGenre,
      $normGrouping: norm.normGrouping,
      $normComments: norm.normComments,
      $dateModified: input.dateModified,
    };

    if (input.fileMtimeMs !== undefined || input.fileSize !== undefined) {
      this.updateTagsWithMtimeStmt ??= this.db.prepare(`
        UPDATE tracks
        SET title = $title, artist = $artist, album = $album, album_artist = $albumArtist,
            genre = $genre, grouping = $grouping, comments = $comments,
            year = $year, track_number = $trackNumber, bpm = $bpm, rating = $rating,
            tags_dirty = $tagsDirty, tags_dirty_fields = $tagsDirtyFields,
            file_mtime_ms = COALESCE($fileMtimeMs, file_mtime_ms),
            file_size = COALESCE($fileSize, file_size),
            norm_title = $normTitle, norm_artist = $normArtist, norm_album = $normAlbum,
            norm_album_artist = $normAlbumArtist, norm_genre = $normGenre,
            norm_grouping = $normGrouping, norm_comments = $normComments,
            date_modified = $dateModified
        WHERE id = $id
      `);
      this.updateTagsWithMtimeStmt.run({
        ...sharedParams,
        $fileMtimeMs: input.fileMtimeMs ?? null,
        $fileSize: input.fileSize ?? null,
      });
      return;
    }

    this.updateTagsStmt ??= this.db.prepare(`
      UPDATE tracks
      SET title = $title, artist = $artist, album = $album, album_artist = $albumArtist,
          genre = $genre, grouping = $grouping, comments = $comments,
          year = $year, track_number = $trackNumber, bpm = $bpm, rating = $rating,
          tags_dirty = $tagsDirty, tags_dirty_fields = $tagsDirtyFields,
          norm_title = $normTitle, norm_artist = $normArtist, norm_album = $normAlbum,
          norm_album_artist = $normAlbumArtist, norm_genre = $normGenre,
          norm_grouping = $normGrouping, norm_comments = $normComments,
          date_modified = $dateModified
      WHERE id = $id
    `);
    this.updateTagsStmt.run(sharedParams);
  }

  markTagsClean(
    id: number,
    fileMtimeMs: number | null,
    preserveExistingMtime = false,
    fileSize?: number | null,
  ): void {
    const sql = preserveExistingMtime
      ? "UPDATE tracks SET tags_dirty = 0, tags_dirty_fields = NULL, file_mtime_ms = COALESCE($fileMtimeMs, file_mtime_ms), file_size = COALESCE($fileSize, file_size) WHERE id = $id"
      : "UPDATE tracks SET tags_dirty = 0, tags_dirty_fields = NULL, file_mtime_ms = $fileMtimeMs, file_size = COALESCE($fileSize, file_size) WHERE id = $id";
    this.db.prepare(sql).run({
      $id: id,
      $fileMtimeMs: fileMtimeMs,
      $fileSize: fileSize ?? null,
    });
  }

  markMissing(id: number): void {
    this.markMissingStmt ??= this.db.prepare(
      "UPDATE tracks SET file_status = 'missing' WHERE id = $id",
    );
    this.markMissingStmt.run({ $id: id });
  }

  tombstone(id: number): number {
    this.tombstoneStmt ??= this.db.prepare(
      "UPDATE tracks SET excluded = 1 WHERE id = $id AND excluded = 0",
    );
    return Number(this.tombstoneStmt.run({ $id: id }).changes);
  }

  restore(id: number): number {
    this.restoreStmt ??= this.db.prepare(
      "UPDATE tracks SET excluded = 0 WHERE id = $id AND excluded = 1",
    );
    return Number(this.restoreStmt.run({ $id: id }).changes);
  }

  tombstoneByWatchedFolder(folderId: number): void {
    this.db
      .prepare(
        "UPDATE tracks SET excluded = 1, watched_folder_id = NULL WHERE watched_folder_id = ?",
      )
      .run(folderId);
  }

  clearWatchedFolder(folderId: number): void {
    this.db
      .prepare("UPDATE tracks SET watched_folder_id = NULL WHERE watched_folder_id = ?")
      .run(folderId);
  }

  applyFormatSwap(input: ApplyFormatSwapInput): void {
    this.db
      .prepare(
        `UPDATE tracks
         SET location = $location, location_key = $locationKey, volume_path = $volumePath,
             watched_folder_id = $watchedFolderId, swinsian_location_url = NULL,
             file_status = 'ok', file_size = $fileSize, file_mtime_ms = $fileMtimeMs,
             file_ino = $fileIno, format = $format, codec = $codec, bitrate = $bitrate,
             sample_rate = $sampleRate, bit_depth = $bitDepth, duration_ms = $durationMs,
             tags_dirty = 1, tags_dirty_fields = NULL, date_modified = $dateModified
         WHERE id = $id`,
      )
      .run({
        $id: input.id,
        $location: input.location,
        $locationKey: input.locationKey,
        $volumePath: input.volumePath,
        $watchedFolderId: input.watchedFolderId,
        $fileSize: input.fileSize,
        $fileMtimeMs: input.fileMtimeMs,
        $fileIno: input.fileIno,
        $format: input.format,
        $codec: input.codec,
        $bitrate: input.bitrate,
        $sampleRate: input.sampleRate,
        $bitDepth: input.bitDepth,
        $durationMs: input.durationMs,
        $dateModified: input.dateModified,
      });
  }

  deleteById(id: number): void {
    this.db.prepare("DELETE FROM tracks WHERE id = ?").run(id);
  }

  setArtwork(input: SetTrackArtworkInput): void {
    this.setArtworkStmt ??= this.db.prepare(
      "UPDATE tracks SET artwork_hash = $artworkHash, artwork_source = $artworkSource WHERE id = $id",
    );
    this.setArtworkStmt.run({
      $id: input.id,
      $artworkHash: input.artworkHash,
      $artworkSource: input.artworkSource,
    });
  }

  updateEmbeddedArtwork(input: UpdateEmbeddedArtworkInput): void {
    this.db
      .prepare(
        `UPDATE tracks
         SET artwork_hash = $artworkHash, artwork_source = 'embedded',
             file_mtime_ms = $fileMtimeMs, file_size = $fileSize, date_modified = $dateModified
         WHERE id = $id`,
      )
      .run({
        $id: input.id,
        $artworkHash: input.artworkHash,
        $fileMtimeMs: input.fileMtimeMs,
        $fileSize: input.fileSize,
        $dateModified: input.dateModified,
      });
  }

  updateStats(input: {
    id: number;
    rating: number;
    playCount: number;
    dateModified: string;
  }): void {
    this.db
      .prepare(
        `UPDATE tracks
         SET rating = $rating, play_count = $playCount, date_modified = $dateModified
         WHERE id = $id`,
      )
      .run({
        $id: input.id,
        $rating: input.rating,
        $playCount: input.playCount,
        $dateModified: input.dateModified,
      });
  }
}
