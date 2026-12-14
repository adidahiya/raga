import type { SmartPlaylistRuleGroup, SmartPlaylistSortField } from "./smartPlaylists.js";

export type AudioFormat = "mp3" | "aiff" | "flac" | "wav" | "m4a" | "aac" | "ogg";
export type TrackFileStatus = "ok" | "missing";
export type PlaylistKind = "manual" | "folder" | "smart";
export type PlaylistOrigin = "swinsian" | "raga";
export type ArtworkSource = "embedded" | "sidecar";

export interface NativeTrack {
  id: number;
  persistentId: string;
  location: string;
  volumePath: string;
  watchedFolderId: number | null;
  fileStatus: TrackFileStatus;
  tagsDirty: boolean;
  fileSize: number | null;
  fileMtimeMs: number | null;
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
  artworkHash: string | null;
  artworkSource: ArtworkSource | null;
  dateAdded: string;
  dateModified: string;
}

export interface NativePlaylist {
  id: number;
  persistentId: string;
  name: string;
  kind: PlaylistKind;
  origin: PlaylistOrigin;
  parentId: number | null;
  sortOrder: number;
  description: string;
  /** Populated ONLY for manual playlists. Smart playlists are evaluated via smartPlaylists:evaluate. */
  trackIds: number[];
  smartRules?: SmartPlaylistRuleGroup;
  smartSortBy?: SmartPlaylistSortField | null;
  smartSortDir?: "asc" | "desc" | null;
  smartLimit?: number | null;
}

export interface WatchedFolder {
  id: number;
  path: string;
  locationKey: string;
  volumePath: string;
  label: string;
  enabled: boolean;
  lastScanAt: string | null;
  createdAt: string;
}

export type WatchedFolderStatus = "online" | "offline" | "scanning" | "unavailable";

export interface WatchedFolderRuntimeStatus extends WatchedFolder {
  status: WatchedFolderStatus;
  unavailableReason?: string;
}

export type VirtualViewId =
  | "virtual:all"
  | "virtual:recent"
  | "virtual:unassigned"
  | "virtual:flagged"
  | "virtual:missing"
  | "virtual:removed";

export type SelectedCollectionId = VirtualViewId | `playlist:${number}`;

export interface TrackTagPatch {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  genre?: string;
  grouping?: string;
  comments?: string;
  year?: number | null;
  trackNumber?: number | null;
  bpm?: number | null;
  rating?: number;
}

export type SwinsianImportMode = "initial" | "replace";

export interface SwinsianImportPreflight {
  hasExistingLibrary: boolean;
  existingTrackCount: number;
  ragaCreatedPlaylistCount: number;
  smartPlaylistCount: number;
  editedTracksSinceImportCount: number;
  dirtyTagCount: number;
  lastSwinsianImportAt: string | null;
}

export interface SuggestedWatchedFolder {
  path: string;
  volumePath: string;
  label: string;
  trackCount: number;
}

export interface SwinsianImportSummary {
  importedTracksCount: number;
  importedPlaylistsCount: number;
  importedFoldersCount: number;
  dedupedPlaylistEntriesCount: number;
  danglingTrackRefsCount: number;
  duplicateLocationCount: number;
  backupPath: string | null;
  suggestedWatchedFolders: SuggestedWatchedFolder[];
}

export interface FlaggedFormatCount {
  format: AudioFormat;
  count: number;
}

export interface ExportPreflight {
  trackCount: number;
  playlistCount: number;
  flaggedFormatCounts: FlaggedFormatCount[];
}

export interface RekordboxExportSummary {
  outputFilepath: string;
  trackCount: number;
  playlistCount: number;
  flaggedFormatCounts: FlaggedFormatCount[];
}

export interface NativeExportTrack {
  id: number;
  persistentId: string;
  location: string;
  swinsianLocationUrl: string | null;
  format: AudioFormat;
  bitrate: number | null;
  sampleRate: number | null;
  fileSize: number | null;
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
}

export interface NativeExportPlaylist {
  id: number;
  persistentId: string;
  name: string;
  kind: PlaylistKind;
  parentPersistentId: string | null;
  description: string;
  /** Ordered track IDs (already materialized for smart playlists). */
  trackIds: number[];
}

export interface NativeLibraryExportInput {
  libraryPersistentId: string;
  musicFolder?: string;
  exportDate?: Date;
  tracks: NativeExportTrack[];
  playlists: NativeExportPlaylist[];
}
