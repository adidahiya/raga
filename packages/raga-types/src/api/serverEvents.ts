import type { CloudSyncStatusSnapshot } from "../models/cloudSync.js";
import type { LibraryMetadata, SwinsianLibraryPlist } from "../models/library.js";
import type {
  FormatSwapCandidatesUpdatedPayload,
  LibraryPlaylistsDeletedPayload,
  LibraryPlaylistUpdatedPayload,
  LibraryTracksRemovedPayload,
  LibraryTracksUpsertedPayload,
  RpcResponseEnvelope,
  TracksTagWriteProgressPayload,
  VolumeStatusChangedPayload,
  WantlistStateUpdatedPayload,
  WantlistSyncStatusChangedPayload,
  WatchedFoldersStatusChangedPayload,
  WatcherScanProgressPayload,
} from "./rpc.js";

export const ServerEventChannel = {
  APP_SERVER_READY: "appServerReady" as const,
  AUDIO_FILES_SERVER_ERROR: "audioFilesServerError" as const,
  AUDIO_FILES_SERVER_STARTED: "audioFilesServerStarted" as const,
  AUDIO_FILES_SERVER_READY_FOR_RESTART: "audioFilesServerReadyForRestart" as const,
  CLOUD_SYNC_STATUS_CHANGED: "cloudSyncStatusChanged" as const,
  WANTLIST_MATCH_CANDIDATES_UPDATED: "wantlistMatchCandidatesUpdated" as const,
  WANTLIST_STATE_UPDATED: "wantlistStateUpdated" as const,
  WANTLIST_SYNC_STATUS_CHANGED: "wantlistSyncStatusChanged" as const,
  FORMAT_SWAP_CANDIDATES_UPDATED: "formatSwapCandidatesUpdated" as const,
  LIBRARY_PLAYLIST_UPDATED: "libraryPlaylistUpdated" as const,
  LIBRARY_PLAYLISTS_DELETED: "libraryPlaylistsDeleted" as const,
  LIBRARY_TRACKS_REMOVED: "libraryTracksRemoved" as const,
  LIBRARY_TRACKS_UPSERTED: "libraryTracksUpserted" as const,
  LOADED_SWINSIAN_LIBRARY: "loadedSwinsianLibrary" as const,
  RPC_RESPONSE: "rpcResponse" as const,
  TRACKS_TAG_WRITE_PROGRESS: "tracksTagWriteProgress" as const,
  VOLUME_STATUS_CHANGED: "volumeStatusChanged" as const,
  WATCHED_FOLDERS_STATUS_CHANGED: "watchedFoldersStatusChanged" as const,
  WATCHER_SCAN_PROGRESS: "watcherScanProgress" as const,
  WRITE_AUDIO_FILE_TAG_COMPLETE: "writeAudioFileTagComplete" as const,
  WRITE_MODIFIED_LIBRARY_COMPLETE: "writeModifiedLibraryComplete" as const,
};
export type ServerEventChannel = (typeof ServerEventChannel)[keyof typeof ServerEventChannel];

export function isServerEventChannel(channel: string): channel is ServerEventChannel {
  return Object.values(ServerEventChannel).includes(channel as ServerEventChannel);
}

// Event payloads

export interface ServerEventPayloadMap {
  [ServerEventChannel.APP_SERVER_READY]: never;
  [ServerEventChannel.AUDIO_FILES_SERVER_ERROR]: Error;
  [ServerEventChannel.AUDIO_FILES_SERVER_STARTED]: AudioFilesServerStartedEventPayload;
  [ServerEventChannel.AUDIO_FILES_SERVER_READY_FOR_RESTART]: never;
  [ServerEventChannel.CLOUD_SYNC_STATUS_CHANGED]: CloudSyncStatusSnapshot;
  [ServerEventChannel.WANTLIST_MATCH_CANDIDATES_UPDATED]: WantlistMatchCandidatesUpdatedPayload;
  [ServerEventChannel.WANTLIST_STATE_UPDATED]: WantlistStateUpdatedPayload;
  [ServerEventChannel.WANTLIST_SYNC_STATUS_CHANGED]: WantlistSyncStatusChangedPayload;
  [ServerEventChannel.FORMAT_SWAP_CANDIDATES_UPDATED]: FormatSwapCandidatesUpdatedPayload;
  [ServerEventChannel.LIBRARY_PLAYLIST_UPDATED]: LibraryPlaylistUpdatedPayload;
  [ServerEventChannel.LIBRARY_PLAYLISTS_DELETED]: LibraryPlaylistsDeletedPayload;
  [ServerEventChannel.LIBRARY_TRACKS_REMOVED]: LibraryTracksRemovedPayload;
  [ServerEventChannel.LIBRARY_TRACKS_UPSERTED]: LibraryTracksUpsertedPayload;
  [ServerEventChannel.LOADED_SWINSIAN_LIBRARY]: unknown; // this will be properly typed in raga-app
  [ServerEventChannel.RPC_RESPONSE]: RpcResponseEnvelope;
  [ServerEventChannel.TRACKS_TAG_WRITE_PROGRESS]: TracksTagWriteProgressPayload;
  [ServerEventChannel.VOLUME_STATUS_CHANGED]: VolumeStatusChangedPayload;
  [ServerEventChannel.WATCHED_FOLDERS_STATUS_CHANGED]: WatchedFoldersStatusChangedPayload;
  [ServerEventChannel.WATCHER_SCAN_PROGRESS]: WatcherScanProgressPayload;
  [ServerEventChannel.WRITE_AUDIO_FILE_TAG_COMPLETE]: WriteAudioFileTagCompleteEventPayload;
  [ServerEventChannel.WRITE_MODIFIED_LIBRARY_COMPLETE]: never;
}

export interface WantlistMatchCandidatesUpdatedPayload {
  highCount: number;
  possibleCount: number;
  totalCount: number;
}

export interface AudioFilesServerStartedEventPayload {
  audioConverterTemporaryFolder: string;
}

export interface WriteAudioFileTagCompleteEventPayload {
  requestId: string;
  error?: { message?: string };
}

export interface LoadedSwinsianLibraryEventPayload {
  /** Library XML plist */
  library: SwinsianLibraryPlist;
  /** Library metadata, computed by raga-app */
  libraryMeta: LibraryMetadata;
  /** Location of library XML on disk */
  filepath: string;
}
