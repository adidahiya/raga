import { enableMapSet } from "immer";
import { Roarr as log } from "roarr";
import type { PersistStorage, StorageValue } from "zustand/middleware";

import type { AppState, AppStore } from "./appStore";

// HACK: global side-effect to enable immer support for Map and Set
// see https://immerjs.github.io/immer/map-set
enableMapSet();

const OMIT_FROM_PERSISTENCE: (keyof AppState)[] = [
  "audioCurrentTimeMs",
  "audioDuration",
  // the record of converted file URLs is not always reliable; we should re-fetch it from the server on startup
  "audioConvertedFileURLs",
  "audioIsPlaying",
  "audioPlaybackRate",
  "analyzerStatus",
  "analysisQueue",
  "genreFetchQueue",
  "libraryTrackIdsWithoutDiscogsGenres",
  "audioFilesServerStatus",
  "libraryLoadingState",
  "libraryWriteState",
  "library",
  "pendingScrollToSelectedTrack",
  "waveSurfer",
  // Native library sync cursors and server-authoritative data MUST NOT be persisted
  "serverEpoch",
  "lastAppliedRevision",
  "nativeLibraryStatus",
  "tracksById",
  "excludedTracksCount",
  "playlistsById",
  "playlistIdsByTrackId",
  "smartPlaylistTrackIdsById",
  "smartPlaylistCountsById",
  "dirtyTagCount",
  "watchedFolders",
  "volumeStatusByPath",
  "scanProgressByFolderId",
  "formatSwapCandidateCount",
  "wantlistStatus",
  "wantlistItemsById",
  "baselineSkippedCount",
  "wantlistSources",
  "wantlistMatchCandidates",
  "wantlistMatchCandidateCounts",
  "wantlistSettings",
  "wantlistSyncStatus",
  "selectedWantlistItemIds",
  "wantlistMusicNotRunningNotice",
];

// Removed persisted keys stripped on rehydration so old localStorage entries do not linger
const REMOVED_PERSISTED_KEYS = [
  "analyzeBPMPerTrack",
  "fontWeight",
  "libraryTrackIdsWithoutDiscogsGenres",
] as const;

const MAP_PROPERTIES: (keyof AppState)[] = [
  // none for now
];

const SET_PROPERTIES: (keyof AppState)[] = ["previouslyUsedLibraries"];

/**
 * Instrument logging for store rehydration.
 */
export function onRehydrateStorage(state: AppStore | undefined) {
  if (state == null) {
    log.debug(`[client] no app state found in localStorage to rehydrate`);
  } else {
    log.debug(
      `[client] rehydrated app store from localStorage with properties: ${JSON.stringify(
        Object.keys(state),
      )}`,
    );
  }
}

/**
 * Filter out properties that should not be persisted to localStorage
 */
export function partialize(state: AppStore) {
  return Object.fromEntries(
    Object.entries(state).filter(([key]) => !OMIT_FROM_PERSISTENCE.includes(key as keyof AppState)),
  ) as Omit<AppStore, keyof typeof OMIT_FROM_PERSISTENCE>;
}

/**
 * Custom storage implementation to support Map and Set objects.
 *
 * N.B. AppActions are not persisted, since functions cannot be JSON-encoded.
 *
 * @see https://docs.pmnd.rs/zustand/integrations/persisting-store-data#how-do-i-use-it-with-map-and-set
 */
export const storage: PersistStorage<AppStore> = {
  /** Get our store from LocalStorage */
  getItem: (name) => {
    const str = localStorage.getItem(name);
    if (str == null) {
      return null;
    }

    const { state } = JSON.parse(str) as { state: Record<string, unknown> };
    const sanitizedState = { ...state };
    for (const removedKey of REMOVED_PERSISTED_KEYS) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete sanitizedState[removedKey];
    }
    const parsedMapAndSetEntries: Record<string, Map<unknown, unknown> | Set<unknown>> = {};

    for (const key of MAP_PROPERTIES) {
      const value = sanitizedState[key];
      if (value != null && typeof value === "object") {
        parsedMapAndSetEntries[key] = new Map(Object.entries(value as Record<string, unknown>));
      }
    }

    for (const key of SET_PROPERTIES) {
      const value = sanitizedState[key];
      if (Array.isArray(value)) {
        parsedMapAndSetEntries[key] = new Set(value);
      }
    }

    return {
      state: {
        ...(sanitizedState as unknown as AppStore),
        ...parsedMapAndSetEntries,
      } as AppStore,
    };
  },

  /** Write our store to LocalStorage */
  setItem: (name: string, newValue: StorageValue<AppStore>) => {
    const encodedMapAndSetEntries: Record<string, unknown[] | Record<string, unknown>> = {};

    // iterate through all storage entries, converting any Maps and Sets we find to objects and
    // arrays, respectively
    for (const [key, value] of Object.entries(newValue.state)) {
      if (value instanceof Map) {
        encodedMapAndSetEntries[key] = Object.fromEntries(value.entries()) as Record<
          string,
          unknown
        >;
      } else if (value instanceof Set) {
        encodedMapAndSetEntries[key] = Array.from(value);
      }
    }

    const str = JSON.stringify({
      state: {
        ...newValue.state,
        ...encodedMapAndSetEntries,
      },
    });
    localStorage.setItem(name, str);
  },

  /** Remove our store from LocalStorage */
  removeItem: (name) => {
    localStorage.removeItem(name);
  },
};
