import { call, type Operation, run, type Task, useAbortSignal } from "effection";
import { Roarr as log } from "roarr";

import { analyzeBPM } from "../../audio/bpm";
import { loadAudioBuffer, type LoadAudioBufferOptions } from "../../audio/buffer";
import { withTimeout } from "../../common/asyncUtils";
import {
  ANALYZE_AUDIO_FILE_TIMEOUT,
  DEFAULT_AUDIO_FILES_SERVER_PORT,
} from "../../common/constants";
import { ClientErrors } from "../../common/errorMessages";
import { isTrackReadyForAnalysis } from "../../hooks/useIsTrackReadyForAnalysis";
import type { AppStoreGet, AppStoreSliceCreator } from "../zustandUtils";

export type AudioAnalyzerStatus = "ready" | "busy";

export interface AnalysisQueueState {
  /** Track IDs waiting to be analyzed (excludes `currentTrackId`). */
  pendingTrackIds: number[];
  /** Track ID currently being converted/analyzed, if any. */
  currentTrackId: number | undefined;
  /** Number of tracks completed in the current/most recent batch. */
  completedCount: number;
  /** Number of tracks that failed in the current/most recent batch. */
  failedCount: number;
  /** Total tracks in the current/most recent batch. */
  totalCount: number;
  /** Whether cancellation has been requested for the active queue run. */
  isCancelling: boolean;
}

export interface EnqueueTracksForAnalysisOptions {
  /**
   * Set to `true` to re-analyze tracks which already have a BPM tag.
   *
   * @default false
   */
  force?: boolean;
}

export interface AudioAnalyzerState {
  analyzerStatus: AudioAnalyzerStatus;
  analysisQueue: AnalysisQueueState;
}

export interface AudioAnalyzerActions {
  enqueueTracksForAnalysis: (trackIds: number[], options?: EnqueueTracksForAnalysisOptions) => void;
  cancelAnalysisQueue: () => void;

  // complex actions
  analyzeTrack: (trackId: number) => Operation<void>;
  analyzePlaylist: (playlistId: string) => Operation<void>;
}

export function createEmptyAnalysisQueue(): AnalysisQueueState {
  return {
    pendingTrackIds: [],
    currentTrackId: undefined,
    completedCount: 0,
    failedCount: 0,
    totalCount: 0,
    isCancelling: false,
  };
}

export function isAnalysisQueueActive(queue: AnalysisQueueState): boolean {
  return queue.currentTrackId !== undefined || queue.pendingTrackIds.length > 0;
}

export const createAudioAnalyzerSlice: AppStoreSliceCreator<
  AudioAnalyzerState & AudioAnalyzerActions
> = (set, get) => {
  let activeQueueTask: Task<void> | undefined;
  let activeQueueRunId: number | undefined;
  let nextQueueRunId = 0;
  const forceTrackIds = new Set<number>();
  const isRunActive = (runId: number) => activeQueueRunId === runId;

  const startQueueProcessor = () => {
    if (activeQueueRunId !== undefined) {
      return;
    }

    const runId = ++nextQueueRunId;
    activeQueueRunId = runId;

    const task = run(function* () {
      set({ analyzerStatus: "busy" });

      try {
        while (isRunActive(runId)) {
          const pendingTrackIds = get().analysisQueue.pendingTrackIds;
          if (pendingTrackIds.length === 0) {
            break;
          }
          const nextTrackId = pendingTrackIds[0];

          set((state) => {
            state.analysisQueue.pendingTrackIds.shift();
            state.analysisQueue.currentTrackId = nextTrackId;
          });

          const force = forceTrackIds.delete(nextTrackId);

          try {
            const stateNow = get();
            const { audioConvertedFileURLs, convertTrackToMP3, getTrackDef } = stateNow;
            const trackDef = getTrackDef(nextTrackId);
            if (trackDef === undefined) {
              throw new Error(ClientErrors.libraryNoTrackDefFound(nextTrackId));
            }

            const isNativeTrack =
              stateNow.nativeLibraryStatus === "ready" && nextTrackId in stateNow.tracksById;

            if (trackDef.BPM !== undefined && trackDef.BPM > 0 && !force) {
              log.debug(`[client] skipping analysis of track ${nextTrackId.toString()}`);
            } else {
              if (!isNativeTrack) {
                const isReadyForAnalysis = isTrackReadyForAnalysis(
                  trackDef,
                  audioConvertedFileURLs,
                );
                if (!isReadyForAnalysis) {
                  yield* convertTrackToMP3(trackDef);
                }
              }
              if (!isRunActive(runId)) {
                break;
              }
              yield* analyzeTrackOrThrow(get, { trackID: nextTrackId, force });
            }

            if (isRunActive(runId)) {
              set((state) => {
                state.analysisQueue.completedCount += 1;
              });
            }
          } catch (e) {
            if (!isRunActive(runId)) {
              break;
            }
            log.error(ClientErrors.analyzeTrackFailed(nextTrackId, e as Error));
            set((state) => {
              state.analysisQueue.failedCount += 1;
            });
          }
        }
      } finally {
        if (isRunActive(runId)) {
          activeQueueRunId = undefined;
          activeQueueTask = undefined;
          forceTrackIds.clear();
          set((state) => {
            state.analyzerStatus = "ready";
            state.analysisQueue.currentTrackId = undefined;
            state.analysisQueue.pendingTrackIds = [];
            state.analysisQueue.isCancelling = false;
          });
        }
      }
    });

    if (isRunActive(runId)) {
      activeQueueTask = task;
    }
  };

  const waitForActiveQueue = function* (): Operation<void> {
    const task = activeQueueTask;
    if (task === undefined) {
      return;
    }
    try {
      yield* call(() => task);
    } catch {
      // Task may have been halted via cancelAnalysisQueue
    }
  };

  return {
    analyzerStatus: "ready",
    analysisQueue: createEmptyAnalysisQueue(),

    enqueueTracksForAnalysis: (trackIds: number[], options?: EnqueueTracksForAnalysisOptions) => {
      if (trackIds.length === 0) {
        return;
      }

      const { analysisQueue } = get();
      const wasActive = isAnalysisQueueActive(analysisQueue);
      const alreadyQueued = new Set<number>(analysisQueue.pendingTrackIds);
      if (analysisQueue.currentTrackId !== undefined) {
        alreadyQueued.add(analysisQueue.currentTrackId);
      }

      const newTrackIds: number[] = [];
      for (const trackId of trackIds) {
        if (!alreadyQueued.has(trackId)) {
          alreadyQueued.add(trackId);
          newTrackIds.push(trackId);
        }
      }

      if (newTrackIds.length === 0) {
        return;
      }

      if (options?.force) {
        for (const trackId of newTrackIds) {
          forceTrackIds.add(trackId);
        }
      }

      set((state) => {
        if (!wasActive) {
          state.analysisQueue = {
            pendingTrackIds: newTrackIds,
            currentTrackId: undefined,
            completedCount: 0,
            failedCount: 0,
            totalCount: newTrackIds.length,
            isCancelling: false,
          };
        } else {
          state.analysisQueue.pendingTrackIds.push(...newTrackIds);
          state.analysisQueue.totalCount += newTrackIds.length;
        }
      });

      startQueueProcessor();
    },

    cancelAnalysisQueue: () => {
      const taskToHalt = activeQueueTask;
      activeQueueRunId = undefined;
      activeQueueTask = undefined;
      forceTrackIds.clear();

      set({
        analyzerStatus: "ready",
        analysisQueue: createEmptyAnalysisQueue(),
      });

      if (taskToHalt !== undefined) {
        void taskToHalt.halt().catch(() => {
          // Ignore halt errors on already-completed tasks
        });
      }
    },

    analyzeTrack: function* (trackID: number) {
      get().enqueueTracksForAnalysis([trackID]);
      yield* waitForActiveQueue();
    },

    analyzePlaylist: function* (playlistID: string) {
      const stateNow = get();
      if (stateNow.nativeLibraryStatus === "ready") {
        const numericId = Number(
          playlistID.startsWith("playlist:") ? playlistID.slice("playlist:".length) : playlistID,
        );
        if (!Number.isNaN(numericId) && numericId in stateNow.playlistsById) {
          const nativePlaylist = stateNow.playlistsById[numericId];
          const trackIds =
            nativePlaylist.kind === "smart"
              ? ((stateNow.smartPlaylistTrackIdsById[numericId] as number[] | undefined) ?? [])
              : nativePlaylist.trackIds;
          stateNow.enqueueTracksForAnalysis(trackIds);
          yield* waitForActiveQueue();
          return;
        }
      }

      const { libraryPlaylists } = stateNow;

      if (libraryPlaylists === undefined) {
        log.error(
          ClientErrors.analyzePlaylistFailed(playlistID) + " libraryPlaylists is undefined",
        );
        return;
      }

      const playlistDef = libraryPlaylists[playlistID];
      if (playlistDef === undefined) {
        log.error(
          ClientErrors.analyzePlaylistFailed(playlistID) + " could not find it in the library",
        );
        return;
      }

      log.debug(`[client] analyzing playlist ${playlistID} (name: '${playlistDef.Name}')...`);

      const trackIDs = playlistDef["Playlist Items"].map((item) => item["Track ID"]);
      get().enqueueTracksForAnalysis(trackIDs);
      yield* waitForActiveQueue();
    },
  };
};

interface AnalyzeTrackOptions {
  /**
   * ID of the track to analyze.
   */
  trackID: number;

  /**
   * Set to `true` to re-analyze tracks which already have a BPM tag.
   *
   * @default false
   */
  force?: boolean;
}

/** @throws */
function* analyzeTrackOrThrow(get: AppStoreGet, { force = false, trackID }: AnalyzeTrackOptions) {
  const stateNow = get();
  const { audioConvertedFileURLs, audioFilesRootFolder, getTrackDef, writeAudioFileTag } = stateNow;
  const trackDef = getTrackDef(trackID);
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const signal = yield* useAbortSignal();

  if (trackDef === undefined) {
    throw new Error(ClientErrors.libraryNoTrackDefFound(trackID));
  }

  if (trackDef.BPM !== undefined && trackDef.BPM > 0 && !force) {
    log.debug(`[client] skipping analysis of track ${trackID.toString()}`);
    return;
  }

  const isNativeTrack = stateNow.nativeLibraryStatus === "ready" && trackID in stateNow.tracksById;
  const nativeAudioUrl = isNativeTrack
    ? (() => {
        const nativeTrack = stateNow.tracksById[trackID];
        if (import.meta.env.DEV && nativeTrack.location.startsWith("/__fixtures__/")) {
          return nativeTrack.location;
        }
        const format = nativeTrack.format;
        const transcodeQuery = format === "aiff" ? "?as=mp3" : "";
        return `http://localhost:${DEFAULT_AUDIO_FILES_SERVER_PORT.toString()}/audio/${trackID.toString()}${transcodeQuery}`;
      })()
    : undefined;

  const loadAudioBufferOptions = {
    fileOrResourceURL: nativeAudioUrl ?? audioConvertedFileURLs[trackID] ?? trackDef.Location,
    serverRootFolder: audioFilesRootFolder,
    serverPort: DEFAULT_AUDIO_FILES_SERVER_PORT,
    signal,
  };

  let bpm: number;
  try {
    bpm = yield* loadAudioBufferAndAnalyzeBPM(loadAudioBufferOptions, trackID);
  } catch (e) {
    throw new Error(ClientErrors.analyzeTrackFailed(trackID, e as Error));
  }

  yield* writeAudioFileTag(trackDef, "BPM", bpm);
}

function loadAudioBufferAndAnalyzeBPM(
  options: LoadAudioBufferOptions,
  trackID: number,
): Operation<number> {
  return withTimeout(
    run(function* () {
      const trackAudio = yield* loadAudioBuffer(options);
      const analyzedBPM = yield* analyzeBPM(trackAudio);
      return Math.round(analyzedBPM);
    }),
    ANALYZE_AUDIO_FILE_TIMEOUT,
    ClientErrors.analyzeTrackTimedOut(trackID),
  );
}
