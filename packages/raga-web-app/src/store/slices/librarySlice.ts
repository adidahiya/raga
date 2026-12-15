import { toast } from "@adahiya/raga-design-system";
import type {
  LoadedSwinsianLibraryEventPayload,
  LoadSwinsianLibraryOptions,
  NativeTrack,
  PlaylistDefinition,
  SwinsianLibraryPlist,
  SwinsianTrackDefinition,
} from "@adahiya/raga-types";
import { ClientEventChannel, ServerEventChannel, UtilityRpcChannel } from "@adahiya/raga-types";
import { call, type Operation } from "effection";
import { Roarr as log } from "roarr";

import {
  DEBUG,
  LOAD_SWINSIAN_LIBRARY_TIMEOUT,
  WRITE_MODIFIED_LIBRARY_TIMEOUT,
} from "../../common/constants";
import { ClientErrors } from "../../common/errorMessages";
import { generateMockLibrary } from "../../common/mockData";
import type { AppStoreSliceCreator } from "../zustandUtils";

export type LibraryLoadingState = "none" | "loading" | "loaded" | "error";
export type LibraryWriteState = "none" | "ready" | "busy";

export interface LibraryState {
  /** A track may be "active" in the table through right-click (context menu) or arrow key interactions */
  activeTrackId: number | undefined;
  library: SwinsianLibraryPlist | undefined;
  libraryLoadingState: LibraryLoadingState;
  libraryWriteState: LibraryWriteState;
  /** Augmentation of MusicLibraryPlaylist which keeps a record of Playlist persistent ID -> definition */
  libraryPlaylists: PartialRecord<string, PlaylistDefinition> | undefined;
  /** Augmentation of MusicLibraryPlaylist which keeps a record of track ID -> list of playlists IDs in which it appears */
  libraryPlaylistsContainingTrack: PartialRecord<number, Set<string>>;
  libraryInputFilepath: string | undefined;
  libraryOutputFilepath: string | undefined;
  /** Set of track IDs that have no genres found using the Discogs API */
  libraryTrackIdsWithoutDiscogsGenres: number[];
  selectedPlaylistId: string | undefined;
  /** A track may be "selected" by left-clicking on it */
  selectedTrackId: number | undefined;
  /** Playlist persistent ID from which the currently loaded track was selected */
  selectedTrackPlaylistId: string | undefined;
  /** Ephemeral flag requesting TrackTable to scroll the loaded track into view */
  pendingScrollToSelectedTrack: boolean;
}

export interface LibraryActions {
  // actions - complex
  loadSwinsianLibrary: (options: LoadSwinsianLibraryOptions) => Operation<void>;
  writeModifiedLibrary: () => Operation<void>;
  unloadSwinsianLibrary: () => void;

  // actions - simple getters
  getPlaylistTrackDefs: (playlistId: string) => SwinsianTrackDefinition[] | undefined;
  getPlaylistTrackIds: (playlistId: string) => number[] | undefined;
  getTrackDef: (id: number) => SwinsianTrackDefinition | undefined;
  getSelectedTrackDef: () => SwinsianTrackDefinition | undefined;
  getLibraryTrackHasNoDiscogsGenres: (trackId: number) => boolean;

  // actions - simple setters
  setActiveTrackId: (activeTrackId: number | undefined) => void;
  setLibraryPlist: (libraryPlist: SwinsianLibraryPlist | undefined) => void;
  setLibraryInputFilepath: (libraryFilepath: string | undefined) => void;
  setLibraryOutputFilepath: (libraryFilepath: string | undefined) => void;
  setSelectedPlaylistId: (selectedPlaylistId: string | undefined) => void;
  setSelectedTrackId: (selectedTrackId: number | undefined) => void;
  jumpToSelectedTrackPlaylist: () => void;
  clearPendingScrollToSelectedTrack: () => void;
  setTrackRating: (trackId: number, rating: number) => Operation<void>;
  setLibraryTrackHasNoDiscogsGenre: (trackId: number) => void;
  clearLibraryTrackHasNoDiscogsGenre: (trackId: number) => void;
}

function nativeTrackToTrackDef(track: NativeTrack): SwinsianTrackDefinition {
  const encodedLocation = track.location.startsWith("file://")
    ? track.location
    : `file://${encodeURI(track.location)}`;
  return {
    "Track ID": track.id,
    "Persistent ID": track.persistentId,
    Name: track.title,
    Artist: track.artist || undefined,
    "Album Artist": track.albumArtist || undefined,
    Album: track.album || undefined,
    Genre: track.genre || undefined,
    Comments: track.comments || undefined,
    Location: encodedLocation,
    "Total Time": track.durationMs ?? undefined,
    BPM: track.bpm !== null && track.bpm > 0 ? track.bpm : undefined,
    Rating: track.rating,
    "Track Number": track.trackNumber ?? undefined,
    Year: track.year ?? undefined,
    "Bit Rate": track.bitrate ?? undefined,
    "Sample Rate": track.sampleRate ?? undefined,
    "Play Count": track.playCount,
  };
}

export const createLibrarySlice: AppStoreSliceCreator<LibraryState & LibraryActions> = (
  set,
  get,
) => ({
  activeTrackId: undefined,
  library: undefined,
  libraryInputFilepath: undefined,
  libraryOutputFilepath: undefined,
  libraryLoadingState: "none",
  libraryPlaylists: undefined,
  libraryPlaylistsContainingTrack: {},
  libraryWriteState: "none",
  libraryTrackIdsWithoutDiscogsGenres: [],
  selectedPlaylistId: undefined,
  selectedTrackId: undefined,
  selectedTrackPlaylistId: undefined,
  pendingScrollToSelectedTrack: false,

  // simple getters
  getTrackDef: (id) => {
    const state = get();
    if (state.nativeLibraryStatus === "ready" && id in state.tracksById) {
      return nativeTrackToTrackDef(state.tracksById[id]);
    }
    return state.library?.Tracks[id];
  },
  getPlaylistTrackIds: (playlistId: string) =>
    get().libraryPlaylists?.[playlistId]?.["Playlist Items"].map((item) => item["Track ID"]),
  getPlaylistTrackDefs: (playlistId: string) => {
    const { getPlaylistTrackIds, getTrackDef } = get();
    return getPlaylistTrackIds(playlistId)?.map((trackId: number) => getTrackDef(trackId)!);
  },
  getSelectedTrackDef: () => {
    const { getTrackDef, selectedTrackId } = get();
    return selectedTrackId == null ? undefined : getTrackDef(selectedTrackId);
  },
  getLibraryTrackHasNoDiscogsGenres: (trackId: number) => {
    return get().libraryTrackIdsWithoutDiscogsGenres.includes(trackId);
  },

  // simple setters
  setActiveTrackId: (activeTrackId) => {
    set({ activeTrackId });
  },
  setSelectedPlaylistId: (selectedPlaylistId: string | undefined) => {
    set({ selectedPlaylistId });
  },
  setLibraryPlist: (libraryPlist) => {
    get().cancelGenreFetchQueue();
    set({ library: libraryPlist, libraryTrackIdsWithoutDiscogsGenres: [] });
  },
  setLibraryInputFilepath: (newInputFilepath) => {
    set((state) => {
      state.libraryInputFilepath = newInputFilepath;

      if (state.libraryOutputFilepath === undefined && newInputFilepath !== undefined) {
        // place the output adjacent to the input file by default
        const inputFolder = newInputFilepath.split("/").slice(0, -1).join("/");
        state.libraryOutputFilepath = `${inputFolder}/ModifiedLibrary.xml`;
      }
    });

    if (newInputFilepath !== undefined) {
      // Important: don't call other state-mutating functions inside a producer, otherwise we may
      // persist stale state to localStorage
      get().saveCurrentLibraryPath(newInputFilepath);
    }
  },
  setLibraryOutputFilepath: (newOutputFilepath) => {
    set({ libraryOutputFilepath: newOutputFilepath });
  },
  setSelectedTrackId: (selectedTrackId) => {
    // TODO: figure out the right time to unload the old wavesurfer instance... if we do it too
    // soon (like right here), there's a noticeable delay in UI responsiveness while the React tree
    // re-renders (I think?), but if we keep the old waveform around too long, it feels stale.
    // get().unloadWaveSurfer();
    set({
      selectedTrackId,
      selectedTrackPlaylistId: selectedTrackId === undefined ? undefined : get().selectedPlaylistId,
    });
  },
  jumpToSelectedTrackPlaylist: () => {
    const {
      selectedTrackId,
      selectedTrackPlaylistId,
      libraryPlaylists,
      selectedPlaylistId,
      workspaceMode,
    } = get();

    if (selectedTrackId === undefined) {
      return;
    }

    const canSwitchToSourcePlaylist =
      selectedTrackPlaylistId !== undefined &&
      libraryPlaylists?.[selectedTrackPlaylistId] !== undefined;

    set({
      ...(canSwitchToSourcePlaylist && workspaceMode !== "tracks"
        ? { workspaceMode: "tracks" as const }
        : {}),
      ...(canSwitchToSourcePlaylist && selectedPlaylistId !== selectedTrackPlaylistId
        ? { selectedPlaylistId: selectedTrackPlaylistId }
        : {}),
      pendingScrollToSelectedTrack: true,
    });
  },
  clearPendingScrollToSelectedTrack: () => {
    if (get().pendingScrollToSelectedTrack) {
      set({ pendingScrollToSelectedTrack: false });
    }
  },
  setTrackRating: function* (trackID, ratingOutOf100) {
    const state = get();
    if (state.nativeLibraryStatus === "ready" && trackID in state.tracksById) {
      const previousRating = state.tracksById[trackID].rating;
      set((draft) => {
        if (trackID in draft.tracksById) {
          draft.tracksById[trackID].rating = ratingOutOf100;
        }
      });

      const api = window.api as {
        request?: (
          channel: UtilityRpcChannel,
          payload: unknown,
        ) => Promise<{ errors: { trackId: number; message: string }[] }>;
      };
      if (typeof api.request === "function") {
        try {
          const res = yield* call(() =>
            api.request!(UtilityRpcChannel.TRACKS_UPDATE_TAGS, {
              trackIds: [trackID],
              patch: { rating: ratingOutOf100 },
              userEmail: state.userEmail,
            }),
          );
          if (res.errors.length > 0) {
            set((draft) => {
              if (trackID in draft.tracksById) {
                draft.tracksById[trackID].rating = previousRating;
              }
            });
            toast.error(`Failed to update rating: ${res.errors[0].message}`);
          }
        } catch (err) {
          set((draft) => {
            if (trackID in draft.tracksById) {
              draft.tracksById[trackID].rating = previousRating;
            }
          });
          toast.error(
            `Failed to update rating: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      return;
    }

    const { getTrackDef, writeAudioFileTag } = state;
    const trackDef = getTrackDef(trackID);

    if (trackDef === undefined) {
      log.error(ClientErrors.libraryNoTrackDefFound(trackID));
      return;
    }

    yield* writeAudioFileTag(trackDef, "Rating", ratingOutOf100);

    log.info(`[client] completed updating Rating for track ${trackID.toString()}`);

    set((draft) => {
      draft.library!.Tracks[trackID].Rating = ratingOutOf100;
      draft.libraryWriteState = "ready"; // needs to be written to disk
    });
  },
  setLibraryTrackHasNoDiscogsGenre: (trackId: number) => {
    set((state) => {
      if (!state.libraryTrackIdsWithoutDiscogsGenres.includes(trackId)) {
        state.libraryTrackIdsWithoutDiscogsGenres.push(trackId);
      }
    });
  },
  clearLibraryTrackHasNoDiscogsGenre: (trackId: number) => {
    set((state) => {
      const idx = state.libraryTrackIdsWithoutDiscogsGenres.indexOf(trackId);
      if (idx !== -1) {
        state.libraryTrackIdsWithoutDiscogsGenres.splice(idx, 1);
      }
    });
  },

  // complex actions
  loadSwinsianLibrary: function* (options: LoadSwinsianLibraryOptions): Operation<void> {
    get().cancelGenreFetchQueue();
    set({ libraryLoadingState: "loading", libraryTrackIdsWithoutDiscogsGenres: [] });

    try {
      let data: LoadedSwinsianLibraryEventPayload;

      if (get().useMockData) {
        // In web mode with mock data enabled, generate mock library
        const mockLibrary = generateMockLibrary();

        // Ensure the library playlists are properly set up
        const libraryPlaylists = getLibraryPlaylists(mockLibrary);
        const libraryPlaylistsContainingTrack = getLibraryPlaylistsContainingTrack(mockLibrary);

        // Set the first playlist as selected by default
        const firstPlaylistId = Object.keys(libraryPlaylists)[0];

        data = {
          library: mockLibrary,
          libraryMeta: {
            longestCommonAudioFilePath: "/mock/audio/files",
            totalTracks: Object.keys(mockLibrary.Tracks).length,
            totalPlaylists: mockLibrary.Playlists.length,
            lastModified: new Date().toISOString(),
          },
          filepath: "/mock/library.xml",
        };

        // Set the library state with mock data; only wire Vite's `/__fixtures__` server in DEV
        set((state) => {
          if (import.meta.env.DEV) {
            state.audioFilesRootFolder = "/__fixtures__";
            state.audioFilesServerStatus = "started";
          }
          state.libraryLoadingState = "loaded";
          state.library = mockLibrary;
          state.libraryPlaylists = libraryPlaylists;
          state.libraryPlaylistsContainingTrack = libraryPlaylistsContainingTrack;
          state.selectedPlaylistId = firstPlaylistId;
        });

        return;
      } else {
        // In desktop mode, use IPC
        log.debug("[client] Sending load library request via IPC");
        window.api.send(ClientEventChannel.LOAD_SWINSIAN_LIBRARY, options);
        data = yield* call(
          window.api.waitForResponse<LoadedSwinsianLibraryEventPayload>(
            ServerEventChannel.LOADED_SWINSIAN_LIBRARY,
            LOAD_SWINSIAN_LIBRARY_TIMEOUT,
          ),
        );
      }

      log.trace("[client] got loaded library");
      if (DEBUG) {
        log.debug(
          {
            filepath: data.filepath,
            totalTracks: data.libraryMeta.totalTracks,
            totalPlaylists: data.libraryMeta.totalPlaylists,
          },
          "[client] loaded library",
        );
      }

      // validate that the currently selected track ID (possibly loaded from local storage) exists in the newly loaded library
      const { selectedTrackId, selectedTrackPlaylistId } = get();
      const loadedPlaylists = getLibraryPlaylists(data.library);
      if (selectedTrackId != null) {
        const trackDef = data.library.Tracks[selectedTrackId];

        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (trackDef === undefined) {
          log.trace(
            `[client] previous selectedTrackId '${selectedTrackId.toString()}' does not exist in current library`,
          );
          set({ selectedTrackId: undefined, selectedTrackPlaylistId: undefined });
        } else if (
          selectedTrackPlaylistId !== undefined &&
          !(selectedTrackPlaylistId in loadedPlaylists)
        ) {
          set({ selectedTrackPlaylistId: undefined });
        }
      }

      set((state) => {
        const { longestCommonAudioFilePath } = data.libraryMeta;
        if (longestCommonAudioFilePath !== "") {
          log.debug(`[client] setting audio tracks root folder to ${longestCommonAudioFilePath}`);
          state.audioFilesRootFolder = longestCommonAudioFilePath;
        }
        state.startAudioFilesServer();
        state.libraryLoadingState = "loaded";
        state.library = data.library;
        state.libraryPlaylists = loadedPlaylists;
        state.libraryPlaylistsContainingTrack = getLibraryPlaylistsContainingTrack(data.library);
      });
    } catch (e) {
      set({ libraryLoadingState: "error" });
      log.error(ClientErrors.libraryFailedToLoad(e as Error));
    }
  },

  writeModifiedLibrary: function* (): Operation<void> {
    const { library, libraryInputFilepath, libraryOutputFilepath, selectedPlaylistIdsForExport } =
      get();
    // if we haven't filtered any playlists for export, assume the intent is to export all playlists
    const selectedPlaylistIds =
      selectedPlaylistIdsForExport.length > 0 ? selectedPlaylistIdsForExport : undefined;

    if (library === undefined) {
      log.error(ClientErrors.LIBRARY_NOT_LOADED);
      return;
    } else if (libraryInputFilepath === undefined || libraryOutputFilepath === undefined) {
      log.error(ClientErrors.LIBRARY_WRITE_NO_OUTPUT_FILEPATH);
      return;
    }

    log.trace(`[client] Writing modified library to disk...`);

    // lock up the analyzer while writing to disk, for simplicity's sake
    set({ analyzerStatus: "busy", libraryWriteState: "busy" });

    if (get().useMockData) {
      yield* call(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(resolve, 450);
          }),
      );
      set({ libraryWriteState: "none", analyzerStatus: "ready" });
      return;
    }

    window.api.send(ClientEventChannel.WRITE_MODIFIED_LIBRARY, {
      library,
      inputFilepath: libraryInputFilepath,
      outputFilepath: libraryOutputFilepath,
      selectedPlaylistIds,
    });

    try {
      yield* call(
        window.api.waitForResponse(
          ServerEventChannel.WRITE_MODIFIED_LIBRARY_COMPLETE,
          WRITE_MODIFIED_LIBRARY_TIMEOUT,
        ),
      );
      set({ libraryWriteState: "none" });
    } catch {
      log.error(ClientErrors.LIBRARY_WRITE_TIMED_OUT);
      set({ libraryWriteState: "ready" });
    } finally {
      set({ analyzerStatus: "ready" });
    }
  },

  unloadSwinsianLibrary: () => {
    get().cancelAnalysisQueue();
    get().cancelGenreFetchQueue();
    set({
      library: undefined,
      libraryTrackIdsWithoutDiscogsGenres: [],
      libraryInputFilepath: undefined,
      libraryOutputFilepath: undefined,
      libraryPlaylists: undefined,
      libraryLoadingState: "none",
      selectedPlaylistId: undefined,
      selectedTrackId: undefined,
      selectedTrackPlaylistId: undefined,
      pendingScrollToSelectedTrack: false,
    });
    get().stopAudioFilesServer();
  },
});

// TODO: move to a separate module, refactor to deal with playlist updates
function getLibraryPlaylists(
  libraryPlist: SwinsianLibraryPlist,
): Record<string, PlaylistDefinition> {
  const libraryPlaylists: Record<string, PlaylistDefinition> = {};
  for (const playlist of libraryPlist.Playlists) {
    libraryPlaylists[playlist["Playlist Persistent ID"]] = playlist;
  }
  return libraryPlaylists;
}

function getLibraryPlaylistsContainingTrack(
  libraryPlist: SwinsianLibraryPlist,
): PartialRecord<number, Set<string>> {
  const libraryPlaylistsContainingTrack: PartialRecord<number, Set<string>> = {};
  for (const playlist of libraryPlist.Playlists) {
    if (playlist.Master === true || playlist.Name === "Music") {
      // skip master playlists
      continue;
    }

    for (const item of playlist["Playlist Items"]) {
      const trackID = item["Track ID"];
      libraryPlaylistsContainingTrack[trackID] ??= new Set<string>();
      libraryPlaylistsContainingTrack[trackID].add(playlist["Playlist Persistent ID"]);
    }
  }
  return libraryPlaylistsContainingTrack;
}
