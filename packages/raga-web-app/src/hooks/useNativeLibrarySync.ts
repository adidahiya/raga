import {
  type FormatSwapCandidatesUpdatedPayload,
  type LibraryPlaylistsDeletedPayload,
  type LibraryPlaylistUpdatedPayload,
  type LibraryTracksRemovedPayload,
  type LibraryTracksUpsertedPayload,
  ServerEventChannel,
  type VolumeStatusChangedPayload,
  type WatchedFoldersStatusChangedPayload,
  type WatcherScanProgressPayload,
} from "@adahiya/raga-types";
import { useEffect } from "react";

import { useAppStore } from "../store/appStore";

interface EventBridgeApi {
  handle?: <T = unknown>(
    channel: ServerEventChannel,
    callback: (event: unknown, payload: T) => void,
  ) => void;
  removeHandler?: <T = unknown>(
    channel: ServerEventChannel,
    callback: (event: unknown, payload: T) => void,
  ) => void;
}

/**
 * Loads the initial server-authoritative native library snapshot and subscribes to all
 * revisioned push delta channels & runtime volume/watcher status events.
 */
export function useNativeLibrarySync() {
  useEffect(() => {
    const store = useAppStore.getState();
    void store.loadNativeSnapshot();

    const api = (typeof window !== "undefined" ? window.api : undefined) as
      | EventBridgeApi
      | undefined;
    if (api?.handle === undefined || api.removeHandler === undefined) {
      return;
    }

    const onTracksUpserted = (_e: unknown, payload: LibraryTracksUpsertedPayload) => {
      useAppStore.getState().applyLibraryDelta({ kind: "tracksUpserted", payload });
    };
    const onTracksRemoved = (_e: unknown, payload: LibraryTracksRemovedPayload) => {
      useAppStore.getState().applyLibraryDelta({ kind: "tracksRemoved", payload });
    };
    const onPlaylistUpdated = (_e: unknown, payload: LibraryPlaylistUpdatedPayload) => {
      useAppStore.getState().applyLibraryDelta({ kind: "playlistUpdated", payload });
    };
    const onPlaylistsDeleted = (_e: unknown, payload: LibraryPlaylistsDeletedPayload) => {
      useAppStore.getState().applyLibraryDelta({ kind: "playlistsDeleted", payload });
    };
    const onVolumeStatusChanged = (_e: unknown, payload: VolumeStatusChangedPayload) => {
      useAppStore.getState().setVolumeStatusByPath(payload.volumeStatusByPath);
    };
    const onWatchedFoldersStatusChanged = (
      _e: unknown,
      payload: WatchedFoldersStatusChangedPayload,
    ) => {
      useAppStore.getState().setWatchedFolders(payload.folders);
    };
    const onWatcherScanProgress = (_e: unknown, payload: WatcherScanProgressPayload) => {
      useAppStore.getState().setWatcherScanProgress(payload);
    };
    const onFormatSwapCandidatesUpdated = (
      _e: unknown,
      payload: FormatSwapCandidatesUpdatedPayload,
    ) => {
      useAppStore.getState().setFormatSwapCandidateCount(payload.count);
    };

    api.handle(ServerEventChannel.LIBRARY_TRACKS_UPSERTED, onTracksUpserted);
    api.handle(ServerEventChannel.LIBRARY_TRACKS_REMOVED, onTracksRemoved);
    api.handle(ServerEventChannel.LIBRARY_PLAYLIST_UPDATED, onPlaylistUpdated);
    api.handle(ServerEventChannel.LIBRARY_PLAYLISTS_DELETED, onPlaylistsDeleted);
    api.handle(ServerEventChannel.VOLUME_STATUS_CHANGED, onVolumeStatusChanged);
    api.handle(ServerEventChannel.WATCHED_FOLDERS_STATUS_CHANGED, onWatchedFoldersStatusChanged);
    api.handle(ServerEventChannel.WATCHER_SCAN_PROGRESS, onWatcherScanProgress);
    api.handle(ServerEventChannel.FORMAT_SWAP_CANDIDATES_UPDATED, onFormatSwapCandidatesUpdated);

    return () => {
      api.removeHandler?.(ServerEventChannel.LIBRARY_TRACKS_UPSERTED, onTracksUpserted);
      api.removeHandler?.(ServerEventChannel.LIBRARY_TRACKS_REMOVED, onTracksRemoved);
      api.removeHandler?.(ServerEventChannel.LIBRARY_PLAYLIST_UPDATED, onPlaylistUpdated);
      api.removeHandler?.(ServerEventChannel.LIBRARY_PLAYLISTS_DELETED, onPlaylistsDeleted);
      api.removeHandler?.(ServerEventChannel.VOLUME_STATUS_CHANGED, onVolumeStatusChanged);
      api.removeHandler?.(
        ServerEventChannel.WATCHED_FOLDERS_STATUS_CHANGED,
        onWatchedFoldersStatusChanged,
      );
      api.removeHandler?.(ServerEventChannel.WATCHER_SCAN_PROGRESS, onWatcherScanProgress);
      api.removeHandler?.(
        ServerEventChannel.FORMAT_SWAP_CANDIDATES_UPDATED,
        onFormatSwapCandidatesUpdated,
      );
    };
  }, []);
}
