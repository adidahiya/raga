import { create } from "zustand";
import { persist } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";

import { LOCAL_STORAGE_KEY } from "../common/constants";
import { onRehydrateStorage, partialize, storage } from "./persist";
import {
  type AudioAnalyzerActions,
  type AudioAnalyzerState,
  createAudioAnalyzerSlice,
} from "./slices/audioAnalyzerSlice";
import {
  type AudioFilesServerActions,
  type AudioFilesServerState,
  createAudioFilesServerSlice,
} from "./slices/audioFilesServerSlice";
import {
  type AudioPlayerActions,
  type AudioPlayerState,
  createAudioPlayerSlice,
} from "./slices/audioPlayerSlice";
import {
  createDiscogsGenreSlice,
  type DiscogsGenreActions,
  type DiscogsGenreState,
} from "./slices/discogsGenreSlice";
import {
  createExporterSlice,
  type ExporterActions,
  type ExporterState,
} from "./slices/exporterSlice";
import {
  createInspectorSlice,
  type InspectorActions,
  type InspectorState,
} from "./slices/inspectorSlice";
import { createLibrarySlice, type LibraryActions, type LibraryState } from "./slices/librarySlice";
import {
  createNativeLibrarySlice,
  type NativeLibraryActions,
  type NativeLibraryState,
} from "./slices/nativeLibrarySlice";
import { createSidebarSlice, type SidebarActions, type SidebarState } from "./slices/sidebarSlice";
import {
  createTrackTableSlice,
  type TrackTableActions,
  type TrackTableState,
} from "./slices/trackTableSlice";
import {
  createUserSettingsSlice,
  type UserSettingsActions,
  type UserSettingsState,
} from "./slices/userSettingsSlice";
import {
  createWantlistSlice,
  type WantlistActions,
  type WantlistState,
} from "./slices/wantlistSlice";
import {
  createWatchedFoldersSlice,
  type WatchedFoldersActions,
  type WatchedFoldersState,
} from "./slices/watchedFoldersSlice";
import { createWebAppSlice, type WebAppActions, type WebAppState } from "./slices/webAppSlice";
import {
  createWorkspaceSlice,
  type WorkspaceActions,
  type WorkspaceState,
} from "./slices/workspaceSlice";
import { createSelectors } from "./zustandUtils";

export type AppState = AudioFilesServerState &
  LibraryState &
  NativeLibraryState &
  WantlistState &
  WatchedFoldersState &
  InspectorState &
  AudioAnalyzerState &
  AudioPlayerState &
  DiscogsGenreState &
  SidebarState &
  TrackTableState &
  UserSettingsState &
  ExporterState &
  WorkspaceState &
  WebAppState;
export type AppActions = AudioFilesServerActions &
  LibraryActions &
  NativeLibraryActions &
  WantlistActions &
  WatchedFoldersActions &
  InspectorActions &
  AudioAnalyzerActions &
  AudioPlayerActions &
  DiscogsGenreActions &
  SidebarActions &
  TrackTableActions &
  UserSettingsActions &
  ExporterActions &
  WorkspaceActions &
  WebAppActions;
export type AppStore = AppState & AppActions;

export const useAppStore = create<AppStore>()(
  // persist app store to localStorage, see https://docs.pmnd.rs/zustand/integrations/persisting-store-data
  persist(
    immer((...args) => ({
      // store is split into slices, see https://docs.pmnd.rs/zustand/guides/slices-pattern
      ...createAudioFilesServerSlice(...args),
      ...createLibrarySlice(...args),
      ...createNativeLibrarySlice(...args),
      ...createWantlistSlice(...args),
      ...createWatchedFoldersSlice(...args),
      ...createInspectorSlice(...args),
      ...createAudioAnalyzerSlice(...args),
      ...createAudioPlayerSlice(...args),
      ...createDiscogsGenreSlice(...args),
      ...createSidebarSlice(...args),
      ...createTrackTableSlice(...args),
      ...createUserSettingsSlice(...args),
      ...createExporterSlice(...args),
      ...createWorkspaceSlice(...args),
      ...createWebAppSlice(...args),
    })),
    {
      name: `${LOCAL_STORAGE_KEY}-appStore`,
      version: 0,
      onRehydrateStorage,
      partialize,
      storage,
    },
  ),
);

export const appStore = createSelectors(useAppStore);

if (typeof window !== "undefined" && import.meta.env.DEV) {
  (window as Window & { __ragaAppStore?: typeof useAppStore }).__ragaAppStore = useAppStore;
}
