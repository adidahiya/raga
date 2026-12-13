import type { WatchedFolderRuntimeStatus, WatcherScanProgressPayload } from "@adahiya/raga-types";

import type { AppStoreSliceCreator } from "../zustandUtils";

export interface WatchedFoldersState {
  watchedFolders: WatchedFolderRuntimeStatus[];
  /** Runtime volume mount status keyed by volumePath (never persisted) */
  volumeStatusByPath: Record<string, "online" | "offline">;
  scanProgressByFolderId: Record<number, WatcherScanProgressPayload>;
  formatSwapCandidateCount: number;
}

export interface WatchedFoldersActions {
  setWatchedFolders: (folders: WatchedFolderRuntimeStatus[]) => void;
  setVolumeStatusByPath: (statusByPath: Record<string, "online" | "offline">) => void;
  setWatcherScanProgress: (progress: WatcherScanProgressPayload) => void;
  setFormatSwapCandidateCount: (count: number) => void;
  isVolumeOnline: (volumePath: string) => boolean;
}

export const createWatchedFoldersSlice: AppStoreSliceCreator<
  WatchedFoldersState & WatchedFoldersActions
> = (set, get) => ({
  watchedFolders: [],
  volumeStatusByPath: { "/": "online" },
  scanProgressByFolderId: {},
  formatSwapCandidateCount: 0,

  setWatchedFolders: (watchedFolders) => {
    set({ watchedFolders });
  },

  setVolumeStatusByPath: (volumeStatusByPath) => {
    set({ volumeStatusByPath });
  },

  setWatcherScanProgress: (progress) => {
    set((state) => {
      if (progress.phase === "done") {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete state.scanProgressByFolderId[progress.folderId];
      } else {
        state.scanProgressByFolderId[progress.folderId] = progress;
      }
    });
  },

  setFormatSwapCandidateCount: (formatSwapCandidateCount) => {
    set({ formatSwapCandidateCount });
  },

  isVolumeOnline: (volumePath) => {
    const status = get().volumeStatusByPath[volumePath];
    return status !== "offline";
  },
});
