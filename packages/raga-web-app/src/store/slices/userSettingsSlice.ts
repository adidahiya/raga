import type { AppStoreSliceCreator } from "../zustandUtils";

const MAX_PREVIOUSLY_USED_LIBRARIES = 3;

export type UserThemePreference = "light" | "dark" | "auto";

export interface PreviouslyUsedLibrary {
  filePath: string;
  lastUsed: Date;
}

export interface UserSettingsState {
  userThemePreference: UserThemePreference;
  previouslyUsedLibraries: Set<PreviouslyUsedLibrary>;
  userEmail: string | undefined;
  /** Whether optional 24px album-art thumbnails render in the track table (default false) */
  showTrackTableThumbnails: boolean;
}

export interface UserSettingsActions {
  setUserThemePreference: (pref: UserThemePreference) => void;
  setUserEmail: (userEmail: string | undefined) => void;
  setShowTrackTableThumbnails: (show: boolean) => void;
  saveCurrentLibraryPath: (filePath: string) => void;
  clearPreviouslyUsedLibraries: () => void;
}

export const createUserSettingsSlice: AppStoreSliceCreator<
  UserSettingsState & UserSettingsActions
> = (set, get) => ({
  systemThemePreference: "light",

  /** @default "auto" infers from system preference */
  userThemePreference: "auto",

  previouslyUsedLibraries: new Set<PreviouslyUsedLibrary>(),

  userEmail: undefined,

  showTrackTableThumbnails: false,

  setUserThemePreference: (pref) => {
    set({ userThemePreference: pref });
  },

  setUserEmail: (userEmail: string | undefined) => {
    set({ userEmail });
  },

  setShowTrackTableThumbnails: (showTrackTableThumbnails: boolean) => {
    set({ showTrackTableThumbnails });
  },

  saveCurrentLibraryPath: (filePath: string) => {
    const existingEntry = Array.from(get().previouslyUsedLibraries).find(
      (library) => library.filePath === filePath,
    );
    const newEntry: PreviouslyUsedLibrary = {
      filePath,
      lastUsed: new Date(),
    };

    set((state) => {
      if (existingEntry !== undefined) {
        // update the last used date
        state.previouslyUsedLibraries.delete(existingEntry);
        state.previouslyUsedLibraries.add(newEntry);
      } else {
        // need to add a new entry, but first check if we've reached the limit
        if (state.previouslyUsedLibraries.size === MAX_PREVIOUSLY_USED_LIBRARIES) {
          // remove the oldest entry
          let oldestLibrary: PreviouslyUsedLibrary | undefined;
          for (const library of state.previouslyUsedLibraries) {
            if (oldestLibrary === undefined || library.lastUsed < oldestLibrary.lastUsed) {
              oldestLibrary = library;
            }
          }
          state.previouslyUsedLibraries.delete(oldestLibrary!);
        }

        state.previouslyUsedLibraries.add(newEntry);
      }
    });
  },

  clearPreviouslyUsedLibraries: () => {
    set({ previouslyUsedLibraries: new Set<PreviouslyUsedLibrary>() });
  },
});
