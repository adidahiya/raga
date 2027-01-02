import crypto from "node:crypto";

import type {
  CloudArtworkSize,
  CloudAudioSyncStatus,
  CloudMutationItem,
  CloudMutationKind,
  CloudMutationPayloadByKind,
  CloudTrackIngestPayload,
  CloudTrackTechnicalUpdatePayload,
  TrackTagPatch,
} from "@adahiya/raga-types";

import type { DatabaseAdapter, PreparedStatement } from "./adapter.js";
import type { TrackRow } from "./libraryStore.js";

export const CLOUD_SYNC_CONFIG_KEYS = {
  ENABLED: "enabled",
  WORKER_BASE_URL: "worker_base_url",
  DEVICE_ID: "device_id",
  LAST_CURSOR_REV: "last_cursor_rev",
  LAST_CURSOR_TYPE: "last_cursor_type",
  LAST_CURSOR_ID: "last_cursor_id",
  LAST_SYNC_AT: "last_sync_at",
  INITIAL_SEED_DONE: "initial_seed_done",
  REPLACE_PENDING: "replace_pending",
} as const;

export interface CloudOutboxRow extends Record<string, unknown> {
  seq: number;
  mutation_id: string;
  kind: CloudMutationKind;
  entity_persistent_id: string;
  payload_json: string;
  created_at: string;
}

export interface CloudAudioStateRow extends Record<string, unknown> {
  track_persistent_id: string;
  status: CloudAudioSyncStatus;
  source_audio_hash: string | null;
  audio_version: string | null;
  checked_mtime_ms: number | null;
  checked_size: number | null;
  cloud_bytes: number | null;
  last_synced_at: string | null;
  error_message: string | null;
  attempts: number;
}

export interface CloudArtworkStateRow extends Record<string, unknown> {
  artwork_hash: string;
  thumb_synced: number;
  full_synced: number;
  last_synced_at: string | null;
}

export interface UpsertCloudAudioStateInput {
  trackPersistentId: string;
  status: CloudAudioSyncStatus;
  sourceAudioHash: string | null;
  audioVersion: string | null;
  checkedMtimeMs: number | null;
  checkedSize: number | null;
  cloudBytes: number | null;
  lastSyncedAt: string | null;
  errorMessage: string | null;
  attempts: number;
}

export function buildTrackIngestPayloadFromRow(row: TrackRow): CloudTrackIngestPayload {
  return {
    format: row.format,
    bitrate: row.bitrate,
    sampleRate: row.sample_rate,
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
    artworkHash: row.artwork_hash,
    dateAdded: row.date_added,
  };
}

/**
 * Diffs freshly re-read disk metadata against the previous `tracks` row so external-app
 * tag edits enqueue only the fields that actually changed (Spec §4.4).
 */
export function diffExternalDiskUpdate(
  previous: TrackRow,
  next: {
    format: string;
    bitrate: number | null;
    sampleRate: number | null;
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
  },
): {
  tagPatch: TrackTagPatch;
  hasTagChanges: boolean;
  technicalPatch: CloudTrackTechnicalUpdatePayload;
  hasTechnicalChanges: boolean;
} {
  const tagPatch: TrackTagPatch = {};
  let hasTagChanges = false;

  if (next.title !== previous.title) {
    tagPatch.title = next.title;
    hasTagChanges = true;
  }
  if (next.artist !== previous.artist) {
    tagPatch.artist = next.artist;
    hasTagChanges = true;
  }
  if (next.album !== previous.album) {
    tagPatch.album = next.album;
    hasTagChanges = true;
  }
  if (next.albumArtist !== previous.album_artist) {
    tagPatch.albumArtist = next.albumArtist;
    hasTagChanges = true;
  }
  if (next.genre !== previous.genre) {
    tagPatch.genre = next.genre;
    hasTagChanges = true;
  }
  if (next.grouping !== previous.grouping) {
    tagPatch.grouping = next.grouping;
    hasTagChanges = true;
  }
  if (next.comments !== previous.comments) {
    tagPatch.comments = next.comments;
    hasTagChanges = true;
  }
  if (next.year !== previous.year) {
    tagPatch.year = next.year;
    hasTagChanges = true;
  }
  if (next.trackNumber !== previous.track_number) {
    tagPatch.trackNumber = next.trackNumber;
    hasTagChanges = true;
  }
  if (next.bpm !== previous.bpm) {
    tagPatch.bpm = next.bpm;
    hasTagChanges = true;
  }

  const technicalPatch: CloudTrackTechnicalUpdatePayload = {};
  let hasTechnicalChanges = false;

  if (next.format !== previous.format) {
    technicalPatch.format = next.format;
    hasTechnicalChanges = true;
  }
  if (next.bitrate !== previous.bitrate) {
    technicalPatch.bitrate = next.bitrate;
    hasTechnicalChanges = true;
  }
  if (next.sampleRate !== previous.sample_rate) {
    technicalPatch.sampleRate = next.sampleRate;
    hasTechnicalChanges = true;
  }
  if (next.durationMs !== previous.duration_ms) {
    technicalPatch.durationMs = next.durationMs;
    hasTechnicalChanges = true;
  }

  return { tagPatch, hasTagChanges, technicalPatch, hasTechnicalChanges };
}

export class CloudSyncRepository {
  private readonly db: DatabaseAdapter;
  private enqueueStmt: PreparedStatement | null = null;
  private upsertAudioStateStmt: PreparedStatement | null = null;

  constructor(db: DatabaseAdapter) {
    this.db = db;
  }

  getConfig(key: string): string | null {
    const row = this.db
      .prepare<{ value: string }>("SELECT value FROM cloud_sync_config WHERE key = ?")
      .get(key);
    return row ? row.value : null;
  }

  setConfig(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO cloud_sync_config (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  isEnabled(): boolean {
    return this.getConfig(CLOUD_SYNC_CONFIG_KEYS.ENABLED) === "1";
  }

  getWorkerBaseUrl(): string {
    return this.getConfig(CLOUD_SYNC_CONFIG_KEYS.WORKER_BASE_URL) ?? "";
  }

  getOrCreateDeviceId(): string {
    const existing = this.getConfig(CLOUD_SYNC_CONFIG_KEYS.DEVICE_ID);
    if (existing !== null && existing.length > 0) {
      return existing;
    }
    const generated = crypto.randomUUID();
    this.setConfig(CLOUD_SYNC_CONFIG_KEYS.DEVICE_ID, generated);
    return generated;
  }

  isReconcileRequired(): boolean {
    const replaceVal = this.getConfig(CLOUD_SYNC_CONFIG_KEYS.REPLACE_PENDING);
    const hasReplacePending = replaceVal !== null && replaceVal !== "" && replaceVal !== "0";
    return this.getConfig(CLOUD_SYNC_CONFIG_KEYS.INITIAL_SEED_DONE) !== "1" || hasReplacePending;
  }

  getMaxOutboxSeq(): number {
    const row = this.db
      .prepare<{ max_seq: number | null }>("SELECT MAX(seq) AS max_seq FROM cloud_outbox")
      .get();
    return row?.max_seq ?? 0;
  }

  deleteOutboxUpToSeq(maxSeq: number): void {
    if (maxSeq <= 0) {
      return;
    }
    this.db.prepare("DELETE FROM cloud_outbox WHERE seq <= ?").run(maxSeq);
  }

  resetForNewWorker(): void {
    this.setConfig(CLOUD_SYNC_CONFIG_KEYS.INITIAL_SEED_DONE, "0");
    this.setConfig(CLOUD_SYNC_CONFIG_KEYS.REPLACE_PENDING, "0");
    this.db
      .prepare("DELETE FROM cloud_sync_config WHERE key = ?")
      .run(CLOUD_SYNC_CONFIG_KEYS.LAST_SYNC_AT);
    this.db.exec("DELETE FROM cloud_audio_state;");
    this.db.exec("DELETE FROM cloud_artwork_state;");
    this.db.exec("DELETE FROM cloud_outbox;");
  }

  resetArtworkState(artworkHash: string): void {
    this.db.prepare("DELETE FROM cloud_artwork_state WHERE artwork_hash = ?").run(artworkHash);
  }

  /**
   * Inserts a mutation into `cloud_outbox` in strict FIFO `seq` order.
   * Callers should invoke this inside the same SQLite transaction as the library edit.
   */
  enqueueMutation<K extends CloudMutationKind>(
    kind: K,
    entityPersistentId: string,
    payload: CloudMutationPayloadByKind[K],
    createdAt: string = new Date().toISOString(),
  ): string {
    this.enqueueStmt ??= this.db.prepare(`
      INSERT INTO cloud_outbox (
        mutation_id, kind, entity_persistent_id, payload_json, created_at
      ) VALUES (
        $mutationId, $kind, $entityPersistentId, $payloadJson, $createdAt
      )
    `);
    const mutationId = crypto.randomUUID();
    this.enqueueStmt.run({
      $mutationId: mutationId,
      $kind: kind,
      $entityPersistentId: entityPersistentId,
      $payloadJson: JSON.stringify(payload),
      $createdAt: createdAt,
    });
    return mutationId;
  }

  listOutboxBatch(limit = 100): { seq: number; item: CloudMutationItem }[] {
    const rows = this.db
      .prepare<CloudOutboxRow>(
        "SELECT seq, mutation_id, kind, entity_persistent_id, payload_json, created_at FROM cloud_outbox ORDER BY seq ASC LIMIT ?",
      )
      .all(limit);

    return rows.map((row) => ({
      seq: row.seq,
      item: {
        mutationId: row.mutation_id,
        kind: row.kind,
        entityPersistentId: row.entity_persistent_id,
        payload: JSON.parse(row.payload_json) as unknown,
        createdAt: row.created_at,
      } as CloudMutationItem,
    }));
  }

  deleteOutboxSeqs(seqs: readonly number[]): void {
    if (seqs.length === 0) {
      return;
    }
    const placeholders = seqs.map(() => "?").join(", ");
    this.db.prepare(`DELETE FROM cloud_outbox WHERE seq IN (${placeholders})`).run(...seqs);
  }

  clearOutbox(): void {
    this.db.exec("DELETE FROM cloud_outbox;");
  }

  getOutboxCount(): number {
    const row = this.db.prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM cloud_outbox").get();
    return row?.cnt ?? 0;
  }

  getAudioState(trackPersistentId: string): CloudAudioStateRow | undefined {
    return this.db
      .prepare<CloudAudioStateRow>("SELECT * FROM cloud_audio_state WHERE track_persistent_id = ?")
      .get(trackPersistentId);
  }

  /**
   * Always resets `cloud_audio_state.status = 'pending'` on `restoreTracksToLibrary`
   * so desktop never relies on a pull path in Phase 1a to discover whether R2 GC deleted audio.
   */
  resetAudioStatePending(trackPersistentId: string): void {
    this.db
      .prepare(
        `INSERT INTO cloud_audio_state (track_persistent_id, status, error_message)
         VALUES (?, 'pending', NULL)
         ON CONFLICT(track_persistent_id) DO UPDATE SET
           status = 'pending',
           error_message = NULL`,
      )
      .run(trackPersistentId);
  }

  upsertAudioState(input: UpsertCloudAudioStateInput): void {
    this.upsertAudioStateStmt ??= this.db.prepare(`
      INSERT INTO cloud_audio_state (
        track_persistent_id, status, source_audio_hash, audio_version,
        checked_mtime_ms, checked_size, cloud_bytes, last_synced_at,
        error_message, attempts
      ) VALUES (
        $trackPersistentId, $status, $sourceAudioHash, $audioVersion,
        $checkedMtimeMs, $checkedSize, $cloudBytes, $lastSyncedAt,
        $errorMessage, $attempts
      )
      ON CONFLICT(track_persistent_id) DO UPDATE SET
        status = excluded.status,
        source_audio_hash = excluded.source_audio_hash,
        audio_version = excluded.audio_version,
        checked_mtime_ms = excluded.checked_mtime_ms,
        checked_size = excluded.checked_size,
        cloud_bytes = excluded.cloud_bytes,
        last_synced_at = excluded.last_synced_at,
        error_message = excluded.error_message,
        attempts = excluded.attempts
    `);

    this.upsertAudioStateStmt.run({
      $trackPersistentId: input.trackPersistentId,
      $status: input.status,
      $sourceAudioHash: input.sourceAudioHash,
      $audioVersion: input.audioVersion,
      $checkedMtimeMs: input.checkedMtimeMs,
      $checkedSize: input.checkedSize,
      $cloudBytes: input.cloudBytes,
      $lastSyncedAt: input.lastSyncedAt,
      $errorMessage: input.errorMessage,
      $attempts: input.attempts,
    });
  }

  getAudioStatusCounts(): { syncedCount: number; pendingCount: number; errorCount: number } {
    const syncedRow = this.db
      .prepare<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt
         FROM tracks t
         JOIN cloud_audio_state s ON s.track_persistent_id = t.persistent_id
         WHERE t.excluded = 0 AND s.status = 'synced'`,
      )
      .get();
    const errorRow = this.db
      .prepare<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt
         FROM tracks t
         JOIN cloud_audio_state s ON s.track_persistent_id = t.persistent_id
         WHERE t.excluded = 0 AND s.status = 'error'`,
      )
      .get();
    const totalActiveRow = this.db
      .prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM tracks WHERE excluded = 0")
      .get();

    const syncedCount = syncedRow?.cnt ?? 0;
    const errorCount = errorRow?.cnt ?? 0;
    const totalActive = totalActiveRow?.cnt ?? 0;
    const pendingCount = Math.max(0, totalActive - syncedCount - errorCount);
    return { syncedCount, pendingCount, errorCount };
  }

  getArtworkState(artworkHash: string): CloudArtworkStateRow | undefined {
    return this.db
      .prepare<CloudArtworkStateRow>("SELECT * FROM cloud_artwork_state WHERE artwork_hash = ?")
      .get(artworkHash);
  }

  markArtworkSynced(artworkHash: string, size: CloudArtworkSize, nowIso: string): void {
    const col = size === "thumb" ? "thumb_synced" : "full_synced";
    const thumbInit = size === "thumb" ? 1 : 0;
    const fullInit = size === "full" ? 1 : 0;
    this.db
      .prepare(
        `INSERT INTO cloud_artwork_state (artwork_hash, thumb_synced, full_synced, last_synced_at)
         VALUES ($hash, $thumbInit, $fullInit, $nowIso)
         ON CONFLICT(artwork_hash) DO UPDATE SET
           ${col} = 1,
           last_synced_at = excluded.last_synced_at`,
      )
      .run({
        $hash: artworkHash,
        $thumbInit: thumbInit,
        $fullInit: fullInit,
        $nowIso: nowIso,
      });
  }
}
