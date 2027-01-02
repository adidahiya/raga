import type { CloudSyncStatusSnapshot } from "../models/cloudSync.js";
import type {
  AudioFormat,
  ExportPreflight,
  NativePlaylist,
  NativeTrack,
  RekordboxExportSummary,
  SwinsianImportMode,
  SwinsianImportPreflight,
  SwinsianImportSummary,
  TrackTagPatch,
  WatchedFolderRuntimeStatus,
} from "../models/nativeLibrary.js";
import type { SmartPlaylistRuleGroup, SmartPlaylistSortField } from "../models/smartPlaylists.js";
import type {
  AppleMusicPlaylistInfo,
  WantlistItem,
  WantlistMatchCandidate,
  WantlistSettings,
  WantlistSnapshot,
  WantlistSource,
  WantlistSourceKind,
  WantlistSyncStatus,
  WantlistSyncSummary,
} from "../models/wantlist.js";

export const UtilityRpcChannel = {
  LIBRARY_LOAD_SNAPSHOT: "library:loadSnapshot" as const,
  LIBRARY_GET_SWINSIAN_IMPORT_PREFLIGHT: "library:getSwinsianImportPreflight" as const,
  LIBRARY_IMPORT_SWINSIAN_XML: "library:importSwinsianXml" as const,
  LIBRARY_GET_EXPORT_PREFLIGHT: "library:getExportPreflight" as const,
  LIBRARY_EXPORT_REKORDBOX_XML: "library:exportRekordboxXml" as const,
  TRACKS_UPDATE_TAGS: "tracks:updateTags" as const,
  TRACKS_REPLACE_ARTWORK: "tracks:replaceArtwork" as const,
  TRACKS_REMOVE_FROM_LIBRARY: "tracks:removeFromLibrary" as const,
  TRACKS_LIST_REMOVED: "tracks:listRemoved" as const,
  TRACKS_RESTORE_TO_LIBRARY: "tracks:restoreToLibrary" as const,
  TRACKS_RELINK_FILE: "tracks:relinkFile" as const,
  TRACKS_GET_FORMAT_SWAP_CANDIDATES: "tracks:getFormatSwapCandidates" as const,
  TRACKS_APPLY_FORMAT_SWAPS: "tracks:applyFormatSwaps" as const,
  PLAYLISTS_CREATE: "playlists:create" as const,
  PLAYLISTS_UPDATE: "playlists:update" as const,
  PLAYLISTS_DELETE: "playlists:delete" as const,
  PLAYLISTS_ADD_TRACKS: "playlists:addTracks" as const,
  PLAYLISTS_REMOVE_TRACKS: "playlists:removeTracks" as const,
  PLAYLISTS_REORDER_TRACKS: "playlists:reorderTracks" as const,
  SMART_PLAYLISTS_PREVIEW: "smartPlaylists:preview" as const,
  SMART_PLAYLISTS_EVALUATE: "smartPlaylists:evaluate" as const,
  SMART_PLAYLISTS_COUNTS: "smartPlaylists:counts" as const,
  WATCHED_FOLDERS_ADD: "watchedFolders:add" as const,
  WATCHED_FOLDERS_REMOVE: "watchedFolders:remove" as const,
  WATCHED_FOLDERS_RESCAN: "watchedFolders:rescan" as const,
  SETTINGS_UPDATE_FLAGGED_FORMATS: "settings:updateFlaggedFormats" as const,
  DUPLICATES_SCAN: "duplicates:scan" as const,
  DUPLICATES_MERGE: "duplicates:merge" as const,
  WANTLIST_LOAD_SNAPSHOT: "wantlist:loadSnapshot" as const,
  WANTLIST_LIST_APPLE_MUSIC_PLAYLISTS: "wantlist:listAppleMusicPlaylists" as const,
  WANTLIST_UPDATE_SOURCES: "wantlist:updateSources" as const,
  WANTLIST_UPDATE_SETTINGS: "wantlist:updateSettings" as const,
  WANTLIST_SYNC_NOW: "wantlist:syncNow" as const,
  WANTLIST_MAYBE_AUTO_SYNC: "wantlist:maybeAutoSync" as const,
  WANTLIST_PROMOTE_BASELINE: "wantlist:promoteBaseline" as const,
  WANTLIST_ADD_MANUAL_ITEM: "wantlist:addManualItem" as const,
  WANTLIST_UPDATE_ITEM: "wantlist:updateItem" as const,
  WANTLIST_DISMISS_ITEMS: "wantlist:dismissItems" as const,
  WANTLIST_RESTORE_ITEMS: "wantlist:restoreItems" as const,
  WANTLIST_CONFIRM_MATCHES: "wantlist:confirmMatches" as const,
  WANTLIST_REJECT_MATCH: "wantlist:rejectMatch" as const,
  WANTLIST_PLAY_IN_APPLE_MUSIC: "wantlist:playInAppleMusic" as const,
  CLOUD_GET_STATUS: "cloud:getStatus" as const,
  CLOUD_UPDATE_CONFIG: "cloud:updateConfig" as const,
  CLOUD_SYNC_NOW: "cloud:syncNow" as const,
};
export type UtilityRpcChannel = (typeof UtilityRpcChannel)[keyof typeof UtilityRpcChannel];

/**
 * Mutating RPCs MUST have NO timeout so long SQLite/tag/watcher writes never
 * falsely reject while committing in the background.
 */
export const MUTATING_UTILITY_RPC_CHANNELS: ReadonlySet<UtilityRpcChannel> = new Set([
  UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML,
  UtilityRpcChannel.LIBRARY_EXPORT_REKORDBOX_XML,
  UtilityRpcChannel.TRACKS_UPDATE_TAGS,
  UtilityRpcChannel.TRACKS_REPLACE_ARTWORK,
  UtilityRpcChannel.TRACKS_REMOVE_FROM_LIBRARY,
  UtilityRpcChannel.TRACKS_RESTORE_TO_LIBRARY,
  UtilityRpcChannel.TRACKS_RELINK_FILE,
  UtilityRpcChannel.TRACKS_APPLY_FORMAT_SWAPS,
  UtilityRpcChannel.PLAYLISTS_CREATE,
  UtilityRpcChannel.PLAYLISTS_UPDATE,
  UtilityRpcChannel.PLAYLISTS_DELETE,
  UtilityRpcChannel.PLAYLISTS_ADD_TRACKS,
  UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS,
  UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS,
  UtilityRpcChannel.WATCHED_FOLDERS_ADD,
  UtilityRpcChannel.WATCHED_FOLDERS_REMOVE,
  UtilityRpcChannel.WATCHED_FOLDERS_RESCAN,
  UtilityRpcChannel.SETTINGS_UPDATE_FLAGGED_FORMATS,
  UtilityRpcChannel.DUPLICATES_MERGE,
  UtilityRpcChannel.WANTLIST_UPDATE_SOURCES,
  UtilityRpcChannel.WANTLIST_UPDATE_SETTINGS,
  UtilityRpcChannel.WANTLIST_SYNC_NOW,
  UtilityRpcChannel.WANTLIST_MAYBE_AUTO_SYNC,
  UtilityRpcChannel.WANTLIST_PROMOTE_BASELINE,
  UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM,
  UtilityRpcChannel.WANTLIST_UPDATE_ITEM,
  UtilityRpcChannel.WANTLIST_DISMISS_ITEMS,
  UtilityRpcChannel.WANTLIST_RESTORE_ITEMS,
  UtilityRpcChannel.WANTLIST_CONFIRM_MATCHES,
  UtilityRpcChannel.WANTLIST_REJECT_MATCH,
  UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC,
  UtilityRpcChannel.CLOUD_UPDATE_CONFIG,
  UtilityRpcChannel.CLOUD_SYNC_NOW,
]);

export const MainInvokeChannel = {
  DIALOG_OPEN_FOLDER: "dialog:openFolder" as const,
  DIALOG_OPEN_AUDIO_FILE: "dialog:openAudioFile" as const,
  DIALOG_OPEN_SWINSIAN_XML: "dialog:openSwinsianXml" as const,
  SHELL_REVEAL_FILES: "shell:revealFiles" as const,
  SHELL_OPEN_EXTERNAL: "shell:openExternal" as const,
  CLOUD_SET_API_TOKEN: "cloud:setApiToken" as const,
  CLOUD_CLEAR_API_TOKEN: "cloud:clearApiToken" as const,
  CLOUD_GET_TOKEN_STATUS: "cloud:getTokenStatus" as const,
};
export type MainInvokeChannel = (typeof MainInvokeChannel)[keyof typeof MainInvokeChannel];

export interface RpcRequestEnvelope<C extends UtilityRpcChannel = UtilityRpcChannel> {
  requestId: string;
  channel: C;
  payload?: unknown;
}

export interface SerializedRpcError {
  name?: string;
  message: string;
  code?: string;
  stack?: string;
}

export type RpcResponseEnvelope<TRes = unknown> =
  | { requestId: string; ok: true; data: TRes }
  | { requestId: string; ok: false; error: SerializedRpcError };

export interface LibrarySnapshot {
  epoch: string;
  revision: number;
  tracks: NativeTrack[];
  excludedTracksCount: number;
  playlists: NativePlaylist[];
  watchedFolders: WatchedFolderRuntimeStatus[];
  volumeStatusByPath: Record<string, "online" | "offline">;
  flaggedFormats: AudioFormat[];
  dirtyTagCount: number;
}

export interface FormatSwapCandidate {
  oldTrackId: number;
  newTrackId: number;
  confidence: "high" | "medium";
  reason: string;
}

export interface DuplicateGroup {
  key: string;
  recommendedKeepTrackId: number;
  trackIds: number[];
}

export interface TrackTagWriteError {
  trackId: number;
  message: string;
}

// Push event payloads

export interface RevisionedPushPayload {
  epoch: string;
  revision: number;
}

export interface LibraryTracksUpsertedPayload extends RevisionedPushPayload {
  tracks: NativeTrack[];
  dirtyTagCount: number;
  excludedTracksCount: number;
}

export interface LibraryTracksRemovedPayload extends RevisionedPushPayload {
  trackIds: number[];
  excludedTracksCount: number;
}

export interface LibraryPlaylistUpdatedPayload extends RevisionedPushPayload {
  playlist: NativePlaylist;
}

export interface LibraryPlaylistsDeletedPayload extends RevisionedPushPayload {
  playlistIds: number[];
}

export interface VolumeStatusChangedPayload {
  volumeStatusByPath: Record<string, "online" | "offline">;
}

export interface WatchedFoldersStatusChangedPayload {
  folders: WatchedFolderRuntimeStatus[];
}

export interface WatcherScanProgressPayload {
  folderId: number;
  scanned: number;
  total?: number;
  phase: "flushing" | "walking" | "parsing" | "done";
}

export interface TracksTagWriteProgressPayload {
  completed: number;
  total: number;
  failed: number;
}

export interface FormatSwapCandidatesUpdatedPayload {
  count: number;
}

export interface WantlistStateUpdatedPayload {
  items: WantlistItem[];
  baselineSkippedCount: number;
  sources: WantlistSource[];
  matchCandidates: WantlistMatchCandidate[];
}

export type WantlistSyncStatusChangedPayload = WantlistSyncStatus;

// Typed RPC request / response maps

export interface UtilityRpcRequestMap {
  [UtilityRpcChannel.LIBRARY_LOAD_SNAPSHOT]: undefined;
  [UtilityRpcChannel.LIBRARY_GET_SWINSIAN_IMPORT_PREFLIGHT]: undefined;
  [UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML]: { filepath: string; mode: SwinsianImportMode };
  [UtilityRpcChannel.LIBRARY_GET_EXPORT_PREFLIGHT]: { selectedPlaylistIds?: number[] };
  [UtilityRpcChannel.LIBRARY_EXPORT_REKORDBOX_XML]: {
    outputFilepath: string;
    selectedPlaylistIds?: number[];
  };
  [UtilityRpcChannel.TRACKS_UPDATE_TAGS]: {
    trackIds: number[];
    patch: TrackTagPatch;
    userEmail?: string;
  };
  [UtilityRpcChannel.TRACKS_REPLACE_ARTWORK]: {
    trackId: number;
    imageBytesBase64: string;
    mimeType: string;
  };
  [UtilityRpcChannel.TRACKS_REMOVE_FROM_LIBRARY]: { trackIds: number[] };
  [UtilityRpcChannel.TRACKS_LIST_REMOVED]: undefined;
  [UtilityRpcChannel.TRACKS_RESTORE_TO_LIBRARY]: { trackIds: number[] };
  [UtilityRpcChannel.TRACKS_RELINK_FILE]: { trackId: number; newFilepath: string };
  [UtilityRpcChannel.TRACKS_GET_FORMAT_SWAP_CANDIDATES]: undefined;
  [UtilityRpcChannel.TRACKS_APPLY_FORMAT_SWAPS]: {
    pairs: { oldTrackId: number; newTrackId: number }[];
    oldFileAction?: "trash" | "keep";
  };
  [UtilityRpcChannel.PLAYLISTS_CREATE]: {
    name: string;
    kind: "manual" | "folder" | "smart";
    parentId?: number | null;
    description?: string;
    smartRules?: SmartPlaylistRuleGroup;
    smartSortBy?: SmartPlaylistSortField | null;
    smartSortDir?: "asc" | "desc" | null;
    smartLimit?: number | null;
  };
  [UtilityRpcChannel.PLAYLISTS_UPDATE]: {
    playlistId: number;
    name?: string;
    parentId?: number | null;
    sortOrder?: number;
    description?: string;
    smartRules?: SmartPlaylistRuleGroup;
    smartSortBy?: SmartPlaylistSortField | null;
    smartSortDir?: "asc" | "desc" | null;
    smartLimit?: number | null;
  };
  [UtilityRpcChannel.PLAYLISTS_DELETE]: { playlistId: number };
  [UtilityRpcChannel.PLAYLISTS_ADD_TRACKS]: { playlistId: number; trackIds: number[] };
  [UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS]: { playlistId: number; trackIds: number[] };
  [UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS]: { playlistId: number; trackIds: number[] };
  [UtilityRpcChannel.SMART_PLAYLISTS_PREVIEW]: {
    rules: SmartPlaylistRuleGroup;
    sortBy?: SmartPlaylistSortField | null;
    sortDir?: "asc" | "desc" | null;
    limit?: number | null;
  };
  [UtilityRpcChannel.SMART_PLAYLISTS_EVALUATE]: { playlistId: number };
  [UtilityRpcChannel.SMART_PLAYLISTS_COUNTS]: undefined;
  [UtilityRpcChannel.WATCHED_FOLDERS_ADD]: { folderPath: string; label?: string };
  [UtilityRpcChannel.WATCHED_FOLDERS_REMOVE]: {
    folderId: number;
    removeTracks?: boolean;
  };
  [UtilityRpcChannel.WATCHED_FOLDERS_RESCAN]: {
    folderId?: number;
    bypassCircuitBreaker?: boolean;
  };
  [UtilityRpcChannel.SETTINGS_UPDATE_FLAGGED_FORMATS]: { formats: AudioFormat[] };
  [UtilityRpcChannel.DUPLICATES_SCAN]: { mode: "metadata" | "exactSize" };
  [UtilityRpcChannel.DUPLICATES_MERGE]: { keepTrackId: number; dropTrackIds: number[] };
  [UtilityRpcChannel.WANTLIST_LOAD_SNAPSHOT]: undefined;
  [UtilityRpcChannel.WANTLIST_LIST_APPLE_MUSIC_PLAYLISTS]: { allowLaunch?: boolean } | undefined;
  [UtilityRpcChannel.WANTLIST_UPDATE_SOURCES]: {
    sources: {
      id?: number;
      kind: WantlistSourceKind;
      name: string;
      externalId?: string | null;
      enabled: boolean;
      initialCutoffDays: number | null;
    }[];
  };
  [UtilityRpcChannel.WANTLIST_UPDATE_SETTINGS]: {
    autoSyncEnabled?: boolean;
    autoSyncIntervalMs?: number;
    defaultCutoffDays?: number | null;
  };
  [UtilityRpcChannel.WANTLIST_SYNC_NOW]: {
    sourceIds?: number[];
    allowLaunch?: boolean;
  };
  [UtilityRpcChannel.WANTLIST_MAYBE_AUTO_SYNC]: undefined;
  [UtilityRpcChannel.WANTLIST_PROMOTE_BASELINE]: {
    sourceId?: number;
    cutoffDays: number | null;
  };
  [UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM]: {
    artist: string;
    title: string;
    album?: string;
    notes?: string;
  };
  [UtilityRpcChannel.WANTLIST_UPDATE_ITEM]: {
    itemId: number;
    patch: {
      title?: string;
      artist?: string;
      album?: string;
      notes?: string;
    };
  };
  [UtilityRpcChannel.WANTLIST_DISMISS_ITEMS]: { itemIds: number[] };
  [UtilityRpcChannel.WANTLIST_RESTORE_ITEMS]: { itemIds: number[] };
  [UtilityRpcChannel.WANTLIST_CONFIRM_MATCHES]: {
    pairs: { itemId: number; trackId: number }[];
  };
  [UtilityRpcChannel.WANTLIST_REJECT_MATCH]: {
    itemId: number;
    trackId: number;
  };
  [UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC]: {
    externalId: string;
    playlistHint?: string | null;
  };
  [UtilityRpcChannel.CLOUD_GET_STATUS]: Record<string, never> | undefined;
  [UtilityRpcChannel.CLOUD_UPDATE_CONFIG]: {
    enabled?: boolean;
    workerBaseUrl?: string;
  };
  [UtilityRpcChannel.CLOUD_SYNC_NOW]: Record<string, never> | undefined;
}

export interface UtilityRpcResponseMap {
  [UtilityRpcChannel.LIBRARY_LOAD_SNAPSHOT]: LibrarySnapshot;
  [UtilityRpcChannel.LIBRARY_GET_SWINSIAN_IMPORT_PREFLIGHT]: SwinsianImportPreflight;
  [UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML]: SwinsianImportSummary;
  [UtilityRpcChannel.LIBRARY_GET_EXPORT_PREFLIGHT]: ExportPreflight;
  [UtilityRpcChannel.LIBRARY_EXPORT_REKORDBOX_XML]: RekordboxExportSummary;
  [UtilityRpcChannel.TRACKS_UPDATE_TAGS]: { errors: TrackTagWriteError[] };
  [UtilityRpcChannel.TRACKS_REPLACE_ARTWORK]: { artworkHash: string };
  [UtilityRpcChannel.TRACKS_REMOVE_FROM_LIBRARY]: { removedCount: number };
  [UtilityRpcChannel.TRACKS_LIST_REMOVED]: { tracks: NativeTrack[] };
  [UtilityRpcChannel.TRACKS_RESTORE_TO_LIBRARY]: { restoredCount: number };
  [UtilityRpcChannel.TRACKS_RELINK_FILE]: { ok: true };
  [UtilityRpcChannel.TRACKS_GET_FORMAT_SWAP_CANDIDATES]: { candidates: FormatSwapCandidate[] };
  [UtilityRpcChannel.TRACKS_APPLY_FORMAT_SWAPS]: { appliedCount: number };
  [UtilityRpcChannel.PLAYLISTS_CREATE]: { playlistId: number };
  [UtilityRpcChannel.PLAYLISTS_UPDATE]: { ok: true };
  [UtilityRpcChannel.PLAYLISTS_DELETE]: { deletedPlaylistIds: number[] };
  [UtilityRpcChannel.PLAYLISTS_ADD_TRACKS]: { addedCount: number };
  [UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS]: { removedCount: number };
  [UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS]: { ok: true };
  [UtilityRpcChannel.SMART_PLAYLISTS_PREVIEW]: { count: number; sampleTrackIds: number[] };
  [UtilityRpcChannel.SMART_PLAYLISTS_EVALUATE]: {
    epoch: string;
    revision: number;
    playlistId: number;
    trackIds: number[];
  };
  [UtilityRpcChannel.SMART_PLAYLISTS_COUNTS]: {
    epoch: string;
    revision: number;
    countsByPlaylistId: Record<number, number>;
  };
  [UtilityRpcChannel.WATCHED_FOLDERS_ADD]: { folderId: number };
  [UtilityRpcChannel.WATCHED_FOLDERS_REMOVE]: { ok: true };
  [UtilityRpcChannel.WATCHED_FOLDERS_RESCAN]: { ok: true };
  [UtilityRpcChannel.SETTINGS_UPDATE_FLAGGED_FORMATS]: { formats: AudioFormat[] };
  [UtilityRpcChannel.DUPLICATES_SCAN]: { groups: DuplicateGroup[] };
  [UtilityRpcChannel.DUPLICATES_MERGE]: { droppedFilePaths: string[] };
  [UtilityRpcChannel.WANTLIST_LOAD_SNAPSHOT]: WantlistSnapshot;
  [UtilityRpcChannel.WANTLIST_LIST_APPLE_MUSIC_PLAYLISTS]: {
    playlists: AppleMusicPlaylistInfo[];
    musicRunning: boolean;
  };
  [UtilityRpcChannel.WANTLIST_UPDATE_SOURCES]: { sources: WantlistSource[] };
  [UtilityRpcChannel.WANTLIST_UPDATE_SETTINGS]: { settings: WantlistSettings };
  [UtilityRpcChannel.WANTLIST_SYNC_NOW]: WantlistSyncSummary;
  [UtilityRpcChannel.WANTLIST_MAYBE_AUTO_SYNC]: WantlistSyncSummary;
  [UtilityRpcChannel.WANTLIST_PROMOTE_BASELINE]: { promotedCount: number };
  [UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM]: { item: WantlistItem };
  [UtilityRpcChannel.WANTLIST_UPDATE_ITEM]: { item: WantlistItem };
  [UtilityRpcChannel.WANTLIST_DISMISS_ITEMS]: { dismissedCount: number };
  [UtilityRpcChannel.WANTLIST_RESTORE_ITEMS]: { restoredCount: number };
  [UtilityRpcChannel.WANTLIST_CONFIRM_MATCHES]: { confirmedCount: number };
  [UtilityRpcChannel.WANTLIST_REJECT_MATCH]: { rejected: boolean };
  [UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC]: { played: boolean };
  [UtilityRpcChannel.CLOUD_GET_STATUS]: CloudSyncStatusSnapshot;
  [UtilityRpcChannel.CLOUD_UPDATE_CONFIG]: CloudSyncStatusSnapshot;
  [UtilityRpcChannel.CLOUD_SYNC_NOW]: CloudSyncStatusSnapshot;
}
