import type { AudioFormat } from "./nativeLibrary.js";

export type DiscoverySourceKind = "apple_music_playlist";
export type DiscoveryItemSourceKind = "apple_music" | "manual";
export type DiscoveryItemStatus = "to_acquire" | "acquired" | "dismissed" | "baseline_skipped";
export type DiscoveryMatchConfidence = "high" | "possible";
export type DiscoveryMatchReason = "exact" | "duration_diff" | "version_diff";

export interface DiscoverySource {
  id: number;
  kind: DiscoverySourceKind;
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

export interface DiscoveryItem {
  id: number;
  sourceKind: DiscoveryItemSourceKind;
  sourceId: number | null;
  sourcePlaylistName: string | null;
  externalId: string | null;
  status: DiscoveryItemStatus;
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

export interface DiscoveryMatchCandidate {
  discoveryItemId: number;
  trackId: number;
  trackPersistentId: string;
  trackTitle: string;
  trackArtist: string;
  trackDurationMs: number | null;
  trackFormat: AudioFormat;
  trackLocation: string;
  confidence: DiscoveryMatchConfidence;
  reason: DiscoveryMatchReason;
  alreadyInLibrary: boolean;
}

export interface DiscoverySettings {
  autoSyncEnabled: boolean;
  autoSyncIntervalMs: number;
  defaultCutoffDays: number | null;
  lastAutoSyncAt: string | null;
}

export interface DiscoverySyncStatus {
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

export interface DiscoverySyncSummary {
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

export interface DiscoverySnapshot {
  items: DiscoveryItem[];
  baselineSkippedCount: number;
  sources: DiscoverySource[];
  matchCandidates: DiscoveryMatchCandidate[];
  settings: DiscoverySettings;
  syncStatus: DiscoverySyncStatus;
}
