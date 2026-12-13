import {
  type AudioFormat,
  type LibraryPlaylistsDeletedPayload,
  type LibraryPlaylistUpdatedPayload,
  type LibrarySnapshot,
  type LibraryTracksRemovedPayload,
  type LibraryTracksUpsertedPayload,
  type NativePlaylist,
  type NativeTrack,
  type SelectedCollectionId,
  UtilityRpcChannel,
} from "@adahiya/raga-types";

import type { AppStoreSliceCreator } from "../zustandUtils";

export type NativeLibraryStatus = "idle" | "loading" | "ready" | "error";

export type LibraryDeltaEvent =
  | { kind: "tracksUpserted"; payload: LibraryTracksUpsertedPayload }
  | { kind: "tracksRemoved"; payload: LibraryTracksRemovedPayload }
  | { kind: "playlistUpdated"; payload: LibraryPlaylistUpdatedPayload }
  | { kind: "playlistsDeleted"; payload: LibraryPlaylistsDeletedPayload };

export interface NativeLibraryState {
  /** Utility process boot UUID (NEVER persisted to localStorage) */
  serverEpoch: string | null;
  /** Highest applied server revision for current epoch (NEVER persisted to localStorage) */
  lastAppliedRevision: number;
  nativeLibraryStatus: NativeLibraryStatus;
  tracksById: Record<number, NativeTrack>;
  excludedTracksCount: number;
  playlistsById: Record<number, NativePlaylist>;
  /** Maintained incrementally for O(1) Track Inspector & Unassigned virtual view */
  playlistIdsByTrackId: Record<number, number[]>;
  smartPlaylistTrackIdsById: Record<number, number[]>;
  smartPlaylistCountsById: Record<number, number>;
  selectedCollectionId: SelectedCollectionId;
  flaggedFormats: AudioFormat[];
  dirtyTagCount: number;
}

export interface NativeLibraryActions {
  applyLibrarySnapshot: (snapshot: LibrarySnapshot) => void;
  /**
   * Applies a revisioned server push delta using the spec §2.2 protocol:
   * - epoch mismatch -> triggers snapshot resync
   * - revision <= lastAppliedRevision -> dropped
   * - revision === lastAppliedRevision + 1 -> applied
   * - revision > lastAppliedRevision + 1 -> gap detected -> triggers snapshot resync
   * Returns `"applied" | "dropped" | "resync"` for testability.
   */
  applyLibraryDelta: (delta: LibraryDeltaEvent) => "applied" | "dropped" | "resync";
  loadNativeSnapshot: () => Promise<void>;
  setSelectedCollectionId: (collectionId: SelectedCollectionId) => void;
  setSmartPlaylistTrackIds: (playlistId: number, trackIds: number[]) => void;
  setSmartPlaylistCounts: (countsByPlaylistId: Record<number, number>) => void;
  setFlaggedFormats: (formats: AudioFormat[]) => void;
}

function buildPlaylistIdsByTrackId(
  playlistsById: Record<number, NativePlaylist>,
): Record<number, number[]> {
  const index: Record<number, number[]> = {};
  for (const playlist of Object.values(playlistsById)) {
    if (playlist.kind !== "manual") {
      continue;
    }
    for (const trackId of playlist.trackIds) {
      index[trackId] ??= [];
      if (!index[trackId].includes(playlist.id)) {
        index[trackId].push(playlist.id);
      }
    }
  }
  return index;
}

export const createNativeLibrarySlice: AppStoreSliceCreator<
  NativeLibraryState & NativeLibraryActions
> = (set, get) => ({
  serverEpoch: null,
  lastAppliedRevision: 0,
  nativeLibraryStatus: "idle",
  tracksById: {},
  excludedTracksCount: 0,
  playlistsById: {},
  playlistIdsByTrackId: {},
  smartPlaylistTrackIdsById: {},
  smartPlaylistCountsById: {},
  selectedCollectionId: "virtual:all",
  flaggedFormats: ["flac", "wav"],
  dirtyTagCount: 0,

  applyLibrarySnapshot: (snapshot) => {
    const tracksById: Record<number, NativeTrack> = {};
    for (const track of snapshot.tracks) {
      tracksById[track.id] = track;
    }
    const playlistsById: Record<number, NativePlaylist> = {};
    for (const playlist of snapshot.playlists) {
      playlistsById[playlist.id] = playlist;
    }

    set({
      serverEpoch: snapshot.epoch,
      lastAppliedRevision: snapshot.revision,
      nativeLibraryStatus: "ready",
      tracksById,
      excludedTracksCount: snapshot.excludedTracksCount,
      playlistsById,
      playlistIdsByTrackId: buildPlaylistIdsByTrackId(playlistsById),
      flaggedFormats: snapshot.flaggedFormats,
      dirtyTagCount: snapshot.dirtyTagCount,
      watchedFolders: snapshot.watchedFolders,
      volumeStatusByPath: snapshot.volumeStatusByPath,
    });
  },

  applyLibraryDelta: (delta) => {
    const { serverEpoch, lastAppliedRevision } = get();
    const { epoch, revision } = delta.payload;

    if (serverEpoch === null || epoch !== serverEpoch) {
      void get().loadNativeSnapshot();
      return "resync";
    }

    if (revision <= lastAppliedRevision) {
      return "dropped";
    }

    if (revision > lastAppliedRevision + 1) {
      void get().loadNativeSnapshot();
      return "resync";
    }

    set((state) => {
      state.lastAppliedRevision = revision;

      switch (delta.kind) {
        case "tracksUpserted":
          for (const track of delta.payload.tracks) {
            state.tracksById[track.id] = track;
          }
          state.dirtyTagCount = delta.payload.dirtyTagCount;
          state.excludedTracksCount = delta.payload.excludedTracksCount;
          break;

        case "tracksRemoved":
          for (const trackId of delta.payload.trackIds) {
            // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
            delete state.tracksById[trackId];
            // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
            delete state.playlistIdsByTrackId[trackId];
          }
          for (const playlist of Object.values(state.playlistsById)) {
            if (playlist.kind === "manual") {
              playlist.trackIds = playlist.trackIds.filter(
                (id) => !delta.payload.trackIds.includes(id),
              );
            }
          }
          state.excludedTracksCount = delta.payload.excludedTracksCount;
          break;

        case "playlistUpdated":
          state.playlistsById[delta.payload.playlist.id] = delta.payload.playlist;
          state.playlistIdsByTrackId = buildPlaylistIdsByTrackId(state.playlistsById);
          break;

        case "playlistsDeleted":
          for (const playlistId of delta.payload.playlistIds) {
            // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
            delete state.playlistsById[playlistId];
            // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
            delete state.smartPlaylistTrackIdsById[playlistId];
            // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
            delete state.smartPlaylistCountsById[playlistId];
          }
          state.playlistIdsByTrackId = buildPlaylistIdsByTrackId(state.playlistsById);
          break;
      }
    });

    return "applied";
  },

  loadNativeSnapshot: async () => {
    set({ nativeLibraryStatus: "loading" });
    try {
      const api = window.api as {
        request?: <C extends UtilityRpcChannel>(channel: C) => Promise<LibrarySnapshot>;
      };
      if (typeof api.request !== "function") {
        set({ nativeLibraryStatus: "error" });
        return;
      }
      const snapshot = await api.request(UtilityRpcChannel.LIBRARY_LOAD_SNAPSHOT);
      get().applyLibrarySnapshot(snapshot);
    } catch {
      set({ nativeLibraryStatus: "error" });
    }
  },

  setSelectedCollectionId: (selectedCollectionId) => {
    set({ selectedCollectionId });
  },

  setSmartPlaylistTrackIds: (playlistId, trackIds) => {
    set((state) => {
      state.smartPlaylistTrackIdsById[playlistId] = trackIds;
    });
  },

  setSmartPlaylistCounts: (countsByPlaylistId) => {
    set({ smartPlaylistCountsById: countsByPlaylistId });
  },

  setFlaggedFormats: (flaggedFormats) => {
    set({ flaggedFormats });
  },
});
