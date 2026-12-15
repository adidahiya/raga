import type { AudioFormat } from "./nativeLibrary.js";

export type WantlistSourceKind = "apple_music_playlist";
export type WantlistItemSourceKind = "apple_music" | "manual";
export type WantlistItemStatus = "to_acquire" | "acquired" | "dismissed" | "baseline_skipped";
export type WantlistMatchConfidence = "high" | "possible";
export type WantlistMatchReason = "exact" | "duration_diff" | "version_diff";

export interface WantlistSource {
  id: number;
  kind: WantlistSourceKind;
  name: string;
  externalId: string | null;
  enabled: boolean;
  initialCutoffDays: number | null;
  baselineInitializedAt: string | null;
  lastSyncAt: string | null;
  lastSyncTrackCount: number | null;
  lastSyncError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WantlistItem {
  id: number;
  sourceKind: WantlistItemSourceKind;
  sourceId: number | null;
  sourcePlaylistName: string | null;
  externalId: string | null;
  status: WantlistItemStatus;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  year: number | null;
  durationMs: number | null;
  cloudStatus: string | null;
  sourceDateAdded: string | null;
  notes: string;
  matchedTrackId: number | null;
  matchedTrackPersistentId: string | null;
  acquiredAt: string | null;
  dismissedAt: string | null;
  removedFromSourceAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WantlistMatchCandidate {
  wantlistItemId: number;
  trackId: number;
  trackPersistentId: string;
  trackTitle: string;
  trackArtist: string;
  trackDurationMs: number | null;
  trackFormat: AudioFormat;
  trackLocation: string;
  confidence: WantlistMatchConfidence;
  reason: WantlistMatchReason;
  alreadyInLibrary: boolean;
}

export interface WantlistSettings {
  autoSyncEnabled: boolean;
  autoSyncIntervalMs: number;
  defaultCutoffDays: number | null;
  lastAutoSyncAt: string | null;
}

export interface WantlistSyncStatus {
  isSyncing: boolean;
  lastSyncAt: string | null;
  errorCode?: string;
  errorMessage?: string;
  floodGuardSkippedCount?: number;
}

export interface AppleMusicPlaylistInfo {
  persistentId: string;
  name: string;
  trackCount: number;
  specialKind: string;
  visible: boolean;
}

export interface WantlistSyncSummary {
  outcome: "synced" | "music_not_running" | "skipped_cooldown" | "skipped_no_initialized_source";
  addedToAcquireCount: number;
  baselineSkippedCount: number;
  updatedMetadataCount: number;
  markedUnfavoritedCount: number;
  floodGuardTriggered: boolean;
  floodGuardSkippedCount: number;
  matchCandidateCounts: {
    highCount: number;
    possibleCount: number;
    totalCount: number;
  };
}

export interface WantlistSnapshot {
  items: WantlistItem[];
  baselineSkippedCount: number;
  sources: WantlistSource[];
  matchCandidates: WantlistMatchCandidate[];
  settings: WantlistSettings;
  syncStatus: WantlistSyncStatus;
}
