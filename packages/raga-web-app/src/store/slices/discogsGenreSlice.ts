import { toast } from "@adahiya/raga-design-system";
import type { TrackDefinition } from "@adahiya/raga-types";
import { type Operation, run, sleep, type Task, useAbortSignal } from "effection";
import { Roarr as log } from "roarr";

import {
  DEFAULT_AUDIO_FILES_SERVER_PORT,
  DISCOGS_MAX_CONSECUTIVE_ERRORS,
  DISCOGS_MAX_RETRIES,
  DISCOGS_MIN_REQUEST_INTERVAL_MS,
  DISCOGS_RATE_LIMIT_BASE_DELAY_MS,
  DISCOGS_RATE_LIMIT_MAX_DELAY_MS,
  DISCOGS_RATE_LIMITED_INTERVAL_MS,
  DISCOGS_RETRY_BASE_DELAY_MS,
} from "../../common/constants";
import { ClientErrors } from "../../common/errorMessages";
import getDiscogsGenreTagsRequest, {
  type GetDiscogsGenresResult,
} from "../requestFactories/getDiscogsGenreTagsRequest";
import type { AppStoreSliceCreator } from "../zustandUtils";

const serverBaseURL = `http://localhost:${DEFAULT_AUDIO_FILES_SERVER_PORT.toString()}`;

export interface DiscogsGenreQueueTiming {
  minRequestIntervalMs: number;
  rateLimitedIntervalMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  retryJitterMaxMs: number;
  rateLimitBaseDelayMs: number;
  rateLimitMaxDelayMs: number;
  rateLimitJitterMaxMs: number;
  maxConsecutiveErrors: number;
}

export const DEFAULT_DISCOGS_GENRE_QUEUE_TIMING: DiscogsGenreQueueTiming = {
  minRequestIntervalMs: DISCOGS_MIN_REQUEST_INTERVAL_MS,
  rateLimitedIntervalMs: DISCOGS_RATE_LIMITED_INTERVAL_MS,
  maxRetries: DISCOGS_MAX_RETRIES,
  retryBaseDelayMs: DISCOGS_RETRY_BASE_DELAY_MS,
  retryJitterMaxMs: 300,
  rateLimitBaseDelayMs: DISCOGS_RATE_LIMIT_BASE_DELAY_MS,
  rateLimitMaxDelayMs: DISCOGS_RATE_LIMIT_MAX_DELAY_MS,
  rateLimitJitterMaxMs: 1_000,
  maxConsecutiveErrors: DISCOGS_MAX_CONSECUTIVE_ERRORS,
};

/** Mutable timing configuration allowing tests to inject fast deterministic delays. */
export const discogsGenreQueueTiming: DiscogsGenreQueueTiming = {
  ...DEFAULT_DISCOGS_GENRE_QUEUE_TIMING,
};

export interface GenreFetchQueueState {
  /** Track IDs waiting to have their genres fetched (excludes `currentTrackId`). */
  pendingTrackIds: number[];
  /** Track ID currently being fetched/tagged, if any. */
  currentTrackId: number | undefined;
  /** Number of tracks updated with genres or skipped because they already had a genre. */
  completedCount: number;
  /** Number of tracks confirmed not found on Discogs. */
  notFoundCount: number;
  /** Number of tracks that failed due to missing metadata or unrecoverable errors. */
  failedCount: number;
  /** Total tracks in the current/most recent batch. */
  totalCount: number;
  /** Whether the queue is currently pausing on a rate-limit backoff before retrying. */
  isRateLimited: boolean;
}

export interface EnqueueTracksForGenreFetchOptions {
  /**
   * Set to `true` to re-fetch genres for tracks that already have a non-empty Genre tag.
   *
   * @default false
   */
  force?: boolean;
}

export interface DiscogsGenreState {
  genreFetchQueue: GenreFetchQueueState;
}

export interface DiscogsGenreActions {
  enqueueTracksForGenreFetch: (
    trackIds: number[],
    options?: EnqueueTracksForGenreFetchOptions,
  ) => void;
  cancelGenreFetchQueue: () => void;
}

export function createEmptyGenreFetchQueue(): GenreFetchQueueState {
  return {
    pendingTrackIds: [],
    currentTrackId: undefined,
    completedCount: 0,
    notFoundCount: 0,
    failedCount: 0,
    totalCount: 0,
    isRateLimited: false,
  };
}

export function isGenreFetchQueueActive(queue: GenreFetchQueueState): boolean {
  return queue.currentTrackId !== undefined || queue.pendingTrackIds.length > 0;
}

export function computeRetryDelayMs(
  result: Extract<GetDiscogsGenresResult, { status: "rate_limited" | "error" }>,
  attempt: number,
  timing: DiscogsGenreQueueTiming = discogsGenreQueueTiming,
  random: () => number = Math.random,
): number {
  if (result.status === "rate_limited") {
    const expDelay = timing.rateLimitBaseDelayMs * 2 ** attempt;
    const baseDelay = Math.max(
      result.retryAfterMs ?? 0,
      Math.min(timing.rateLimitMaxDelayMs, expDelay),
    );
    const jitter =
      timing.rateLimitJitterMaxMs > 0 ? Math.round(random() * timing.rateLimitJitterMaxMs) : 0;
    return baseDelay + jitter;
  }

  const baseDelay = Math.max(timing.minRequestIntervalMs, timing.retryBaseDelayMs * 2 ** attempt);
  const jitter = timing.retryJitterMaxMs > 0 ? Math.round(random() * timing.retryJitterMaxMs) : 0;
  return baseDelay + jitter;
}

interface FetchWithRetryCallbacks {
  onRateLimitWait?: (waiting: boolean) => void;
  onRateLimited?: () => void;
}

function* fetchTrackGenresWithRetry(
  trackDef: TrackDefinition,
  callbacks: FetchWithRetryCallbacks,
): Operation<GetDiscogsGenresResult> {
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const signal = yield* useAbortSignal();
  let lastResult: GetDiscogsGenresResult = {
    status: "error",
    message: "Unknown error",
    retryable: false,
  };

  for (let attempt = 0; attempt <= discogsGenreQueueTiming.maxRetries; attempt++) {
    const result = yield* getDiscogsGenreTagsRequest(serverBaseURL, trackDef, { signal });
    lastResult = result;

    if (result.status === "rate_limited") {
      callbacks.onRateLimited?.();
      if (attempt < discogsGenreQueueTiming.maxRetries) {
        const delayMs = computeRetryDelayMs(result, attempt);
        log.warn(
          `[client] Discogs rate limited for track ${trackDef["Track ID"].toString()}, retrying in ${delayMs.toString()}ms (attempt ${(attempt + 1).toString()}/${discogsGenreQueueTiming.maxRetries.toString()})`,
        );
        callbacks.onRateLimitWait?.(true);
        try {
          yield* sleep(delayMs);
        } finally {
          callbacks.onRateLimitWait?.(false);
        }
        continue;
      }
      return result;
    }

    if (result.status === "error" && result.retryable) {
      if (attempt < discogsGenreQueueTiming.maxRetries) {
        const delayMs = computeRetryDelayMs(result, attempt);
        log.warn(
          `[client] Transient Discogs error for track ${trackDef["Track ID"].toString()}, retrying in ${delayMs.toString()}ms (attempt ${(attempt + 1).toString()}/${discogsGenreQueueTiming.maxRetries.toString()})`,
        );
        yield* sleep(delayMs);
        continue;
      }
      return result;
    }

    return result;
  }

  return lastResult;
}

export const createDiscogsGenreSlice: AppStoreSliceCreator<
  DiscogsGenreState & DiscogsGenreActions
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
      let lastNetworkRequestCompletedAt = 0;
      let currentMinIntervalMs = discogsGenreQueueTiming.minRequestIntervalMs;
      let consecutiveErrors = 0;

      try {
        while (isRunActive(runId)) {
          const pendingTrackIds = get().genreFetchQueue.pendingTrackIds;
          if (pendingTrackIds.length === 0) {
            break;
          }
          const nextTrackId = pendingTrackIds[0];

          set((state) => {
            state.genreFetchQueue.pendingTrackIds.shift();
            state.genreFetchQueue.currentTrackId = nextTrackId;
            state.genreFetchQueue.isRateLimited = false;
          });

          const force = forceTrackIds.delete(nextTrackId);

          const {
            clearLibraryTrackHasNoDiscogsGenre,
            getTrackDef,
            setLibraryTrackHasNoDiscogsGenre,
            writeAudioFileTag,
          } = get();
          const trackDef = getTrackDef(nextTrackId);

          if (trackDef === undefined) {
            log.error(ClientErrors.libraryNoTrackDefFound(nextTrackId));
            if (isRunActive(runId)) {
              set((state) => {
                state.genreFetchQueue.failedCount += 1;
              });
            }
            continue;
          }

          if (!force && trackDef.Genre != null && trackDef.Genre.trim().length > 0) {
            log.debug(`[client] skipping Discogs genre fetch for track ${nextTrackId.toString()}`);
            if (isRunActive(runId)) {
              set((state) => {
                state.genreFetchQueue.completedCount += 1;
              });
            }
            continue;
          }

          if (!trackDef.Artist?.trim() || !trackDef.Name?.trim()) {
            log.warn(
              `[client] cannot fetch Discogs genres for track ${nextTrackId.toString()}: missing Artist or Name`,
            );
            if (isRunActive(runId)) {
              set((state) => {
                state.genreFetchQueue.failedCount += 1;
              });
            }
            continue;
          }

          // Proactively space outgoing requests to avoid tripping Discogs's 60 req/min limit.
          if (lastNetworkRequestCompletedAt > 0 && currentMinIntervalMs > 0) {
            const elapsed = Date.now() - lastNetworkRequestCompletedAt;
            const remainingWaitMs = currentMinIntervalMs - elapsed;
            if (remainingWaitMs > 0) {
              yield* sleep(remainingWaitMs);
            }
          }

          if (!isRunActive(runId)) {
            break;
          }

          const result = yield* fetchTrackGenresWithRetry(trackDef, {
            onRateLimitWait: (waiting) => {
              if (isRunActive(runId)) {
                set((state) => {
                  state.genreFetchQueue.isRateLimited = waiting;
                });
              }
            },
            onRateLimited: () => {
              currentMinIntervalMs = Math.max(
                currentMinIntervalMs,
                discogsGenreQueueTiming.rateLimitedIntervalMs,
              );
            },
          });

          lastNetworkRequestCompletedAt = Date.now();

          if (!isRunActive(runId)) {
            break;
          }

          if (result.status === "found") {
            const genre = result.genres.join(", ");
            yield* writeAudioFileTag(trackDef, "Genre", genre);
            if (!isRunActive(runId)) {
              break;
            }
            if (getTrackDef(nextTrackId)?.Genre !== genre) {
              set((state) => {
                state.genreFetchQueue.failedCount += 1;
              });
              toast.error("Could not save fetched genres", {
                description: "Check that the audio file is writable, then try again.",
              });
              break;
            }
            consecutiveErrors = 0;
            clearLibraryTrackHasNoDiscogsGenre(nextTrackId);
            set((state) => {
              state.genreFetchQueue.completedCount += 1;
            });
            continue;
          }

          if (result.status === "not_found") {
            consecutiveErrors = 0;
            setLibraryTrackHasNoDiscogsGenre(nextTrackId);
            set((state) => {
              state.genreFetchQueue.notFoundCount += 1;
            });
            continue;
          }

          if (result.status === "not_configured") {
            set((state) => {
              state.genreFetchQueue.failedCount += 1;
            });
            toast.error("Discogs API not configured", {
              description:
                "Set DISCOGS_CONSUMER_KEY and DISCOGS_CONSUMER_SECRET in packages/raga-app/.env.",
            });
            break;
          }

          if (result.status === "auth_failed") {
            set((state) => {
              state.genreFetchQueue.failedCount += 1;
            });
            toast.error("Discogs authentication failed", {
              description: result.message,
            });
            break;
          }

          if (result.status === "rate_limited") {
            set((state) => {
              state.genreFetchQueue.failedCount += 1;
            });
            toast.warning("Discogs rate limit reached", {
              description:
                "Stopped remaining genre lookups to avoid throttling. Try again in a minute.",
            });
            break;
          }

          // Transient or unexpected error after retries exhausted
          consecutiveErrors += 1;
          set((state) => {
            state.genreFetchQueue.failedCount += 1;
          });

          if (consecutiveErrors >= discogsGenreQueueTiming.maxConsecutiveErrors) {
            toast.error("Genre fetch stopped after repeated errors", {
              description: result.message,
            });
            break;
          }
        }
      } finally {
        if (isRunActive(runId)) {
          activeQueueRunId = undefined;
          activeQueueTask = undefined;
          forceTrackIds.clear();
          set((state) => {
            state.genreFetchQueue.currentTrackId = undefined;
            state.genreFetchQueue.pendingTrackIds = [];
            state.genreFetchQueue.isRateLimited = false;
          });
        }
      }
    });

    if (isRunActive(runId)) {
      activeQueueTask = task;
    }
  };

  return {
    genreFetchQueue: createEmptyGenreFetchQueue(),

    enqueueTracksForGenreFetch: (
      trackIds: number[],
      options?: EnqueueTracksForGenreFetchOptions,
    ) => {
      if (trackIds.length === 0) {
        return;
      }
      if (get().audioFilesServerStatus !== "started" || window.api.platform === "web") {
        toast.error("Genre fetching requires the desktop audio files server");
        return;
      }

      const { genreFetchQueue } = get();
      const wasActive = isGenreFetchQueueActive(genreFetchQueue);
      const alreadyQueued = new Set<number>(genreFetchQueue.pendingTrackIds);
      if (genreFetchQueue.currentTrackId !== undefined) {
        alreadyQueued.add(genreFetchQueue.currentTrackId);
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
          state.genreFetchQueue = {
            pendingTrackIds: newTrackIds,
            currentTrackId: undefined,
            completedCount: 0,
            notFoundCount: 0,
            failedCount: 0,
            totalCount: newTrackIds.length,
            isRateLimited: false,
          };
        } else {
          state.genreFetchQueue.pendingTrackIds.push(...newTrackIds);
          state.genreFetchQueue.totalCount += newTrackIds.length;
        }
      });

      startQueueProcessor();
    },

    cancelGenreFetchQueue: () => {
      const taskToHalt = activeQueueTask;
      activeQueueRunId = undefined;
      activeQueueTask = undefined;
      forceTrackIds.clear();

      set({
        genreFetchQueue: createEmptyGenreFetchQueue(),
      });

      if (taskToHalt !== undefined) {
        void taskToHalt.halt().catch(() => {
          // Ignore halt errors on already-completed tasks
        });
      }
    },
  };
};
