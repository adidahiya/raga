import type { PlaylistKind, TrackTagPatch } from "./nativeLibrary.js";

export const CLOUD_PERSISTENT_ID_PATTERN = /^[a-f0-9]{16}$/;
export const CLOUD_PLAYLIST_PERSISTENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const CLOUD_AUDIO_VERSION_PATTERN = /^[a-f0-9]{16}$/;
export const CLOUD_ARTWORK_HASH_PATTERN = /^[a-f0-9]{32}$/;

export type CloudAudioSyncStatus = "pending" | "uploading" | "synced" | "error";

export type CloudArtworkSize = "thumb" | "full";

export type CloudMutationKind =
  | "track_ingest"
  | "track_technical_update"
  | "track_patch"
  | "track_play_delta"
  | "track_exclude"
  | "track_restore"
  | "track_delete"
  | "playlist_upsert_meta"
  | "playlist_add_tracks"
  | "playlist_remove_tracks"
  | "playlist_reorder_tracks"
  | "playlist_smart_materialize"
  | "playlist_delete";

export interface CloudTrackIngestPayload {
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
  rating: number;
  playCount: number;
  artworkHash: string | null;
  dateAdded: string;
}

export interface CloudTrackTechnicalUpdatePayload {
  format?: string;
  bitrate?: number | null;
  sampleRate?: number | null;
  durationMs?: number | null;
  artworkHash?: string | null;
}

export type CloudTrackPatchField = keyof TrackTagPatch;

export interface CloudTrackPatchPayload {
  fields: TrackTagPatch;
}

export interface CloudTrackPlayDeltaPayload {
  delta: number;
}

export type CloudTrackEmptyPayload = Record<string, never>;

export interface CloudPlaylistUpsertMetaPayload {
  name: string;
  kind: PlaylistKind;
  parentPersistentId: string | null;
  sortOrder: number;
  description: string;
}

export interface CloudPlaylistTrackIdsPayload {
  trackPersistentIds: string[];
}

export interface CloudMutationPayloadByKind {
  track_ingest: CloudTrackIngestPayload;
  track_technical_update: CloudTrackTechnicalUpdatePayload;
  track_patch: CloudTrackPatchPayload;
  track_play_delta: CloudTrackPlayDeltaPayload;
  track_exclude: CloudTrackEmptyPayload;
  track_restore: CloudTrackEmptyPayload;
  track_delete: CloudTrackEmptyPayload;
  playlist_upsert_meta: CloudPlaylistUpsertMetaPayload;
  playlist_add_tracks: CloudPlaylistTrackIdsPayload;
  playlist_remove_tracks: CloudPlaylistTrackIdsPayload;
  playlist_reorder_tracks: CloudPlaylistTrackIdsPayload;
  playlist_smart_materialize: CloudPlaylistTrackIdsPayload;
  playlist_delete: CloudTrackEmptyPayload;
}

export type CloudMutationItem = {
  [K in CloudMutationKind]: {
    mutationId: string;
    kind: K;
    entityPersistentId: string;
    payload: CloudMutationPayloadByKind[K];
    createdAt: string;
  };
}[CloudMutationKind];

export interface CloudMutationsRequest {
  deviceId: string;
  mutations: CloudMutationItem[];
}

export interface CloudMutationResultItem {
  mutationId: string;
  applied: boolean;
  duplicate: boolean;
  serverRev: number;
}

export interface CloudMutationsResponse {
  results: CloudMutationResultItem[];
  serverRev: number;
  serverNow: string;
}

export interface CloudReconcileTrackInput extends CloudTrackIngestPayload {
  persistentId: string;
  excluded?: boolean;
}

export interface CloudReconcilePlaylistInput extends CloudPlaylistUpsertMetaPayload {
  persistentId: string;
  trackPersistentIds: string[];
}

export interface CloudReconcileStartRequest {
  expectedTrackCount: number;
  expectedPlaylistCount: number;
  resetFieldTimestamps?: boolean;
}

export interface CloudReconcileStartResponse {
  reconcileId: string;
  createdAt: string;
}

export interface CloudReconcileBatchRequest {
  reconcileId: string;
  resetFieldTimestamps?: boolean;
  tracks?: CloudReconcileTrackInput[];
  playlists?: CloudReconcilePlaylistInput[];
}

export interface CloudReconcileBatchResponse {
  reconcileId: string;
  tracksUpserted: number;
  playlistsUpserted: number;
  serverRev: number;
}

export interface CloudReconcileFinalizeRequest {
  reconcileId: string;
}

export interface CloudReconcileFinalizeResponse {
  reconcileId: string;
  tracksMatched: number;
  playlistsMatched: number;
  tracksMarkedDeleted: number;
  playlistsMarkedDeleted: number;
  serverRev: number;
}

export interface CloudTrackRecord {
  persistentId: string;
  excluded: boolean;
  deleted: boolean;
  audioVersion: string | null;
  cloudAudioBytes: number | null;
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
  rating: number;
  playCount: number;
  artworkHash: string | null;
  dateAdded: string;
  fieldUpdatedAt: Record<string, string>;
  serverRev: number;
  updatedAt: string;
}

export interface CloudPlaylistRecord {
  persistentId: string;
  deleted: boolean;
  name: string;
  kind: PlaylistKind;
  parentPersistentId: string | null;
  sortOrder: number;
  description: string;
  trackPersistentIds: string[];
  serverRev: number;
  updatedAt: string;
}

export type CloudSyncCursorType = "" | "track" | "playlist";

export interface CloudSyncCursor {
  rev: number;
  type: CloudSyncCursorType;
  id: string;
}

export type CloudSyncChangeItem =
  | { entityType: "track"; record: CloudTrackRecord }
  | { entityType: "playlist"; record: CloudPlaylistRecord };

export interface CloudSyncPageResponse {
  items: CloudSyncChangeItem[];
  nextCursor: CloudSyncCursor;
  hasMore: boolean;
  serverRev: number;
}

export interface CloudHealthResponse {
  ok: true;
  serverRev: number;
  serverNow: string;
}

export interface CloudMediaAudioUploadResponse {
  ok: true;
  persistentId: string;
  audioVersion: string;
  cloudAudioBytes: number;
  serverRev: number;
}

export interface CloudMediaArtworkUploadResponse {
  ok: true;
  size: CloudArtworkSize;
  hash: string;
  bytes: number;
}

export interface CloudSyncStatusSnapshot {
  enabled: boolean;
  configured: boolean;
  workerBaseUrl: string;
  isSyncing: boolean;
  syncedCount: number;
  pendingCount: number;
  errorCount: number;
  outboxPendingCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
}
