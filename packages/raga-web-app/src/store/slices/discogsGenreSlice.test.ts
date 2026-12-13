// @vitest-environment happy-dom
import type { SwinsianLibraryPlist, SwinsianTrackDefinition } from "@adahiya/raga-types";
import { call, type Operation, run } from "effection";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockStorage = vi.hoisted(() => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    get length() {
      return map.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  return map;
});

const mockGetDiscogsGenreTagsRequest = vi.hoisted(() => vi.fn());
const mockToastError = vi.hoisted(() => vi.fn());
const mockToastWarning = vi.hoisted(() => vi.fn());

vi.mock("../requestFactories/getDiscogsGenreTagsRequest", () => ({
  default: mockGetDiscogsGenreTagsRequest,
}));

vi.mock("@adahiya/raga-design-system", () => ({
  toast: {
    error: mockToastError,
    warning: mockToastWarning,
    success: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  },
}));

import { appStore } from "../appStore";
import { partialize } from "../persist";
import type { GetDiscogsGenresResult } from "../requestFactories/getDiscogsGenreTagsRequest";
import {
  computeRetryDelayMs,
  createEmptyGenreFetchQueue,
  DEFAULT_DISCOGS_GENRE_QUEUE_TIMING,
  discogsGenreQueueTiming,
  isGenreFetchQueueActive,
} from "./discogsGenreSlice";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeTrack(
  id: number,
  overrides: Partial<SwinsianTrackDefinition> = {},
): SwinsianTrackDefinition {
  return {
    "Track ID": id,
    "Persistent ID": `PID-${id.toString()}`,
    Name: `Track ${id.toString()}`,
    Artist: `Artist ${id.toString()}`,
    Album: "Album",
    Genre: undefined,
    Size: 10_000_000,
    "Total Time": 240_000,
    "Bit Rate": 320,
    "Sample Rate": 44_100,
    Rating: 80,
    "Track Type": "File",
    Location: `file:///music/${id.toString()}.mp3`,
    ...overrides,
  };
}

function makeLibrary(tracks: SwinsianTrackDefinition[]): SwinsianLibraryPlist {
  const trackMap: Record<number, SwinsianTrackDefinition> = {};
  for (const track of tracks) {
    trackMap[track["Track ID"]] = track;
  }
  return {
    "Major Version": 1,
    "Minor Version": 1,
    Date: new Date("2026-01-01T00:00:00.000Z"),
    "Application Version": "2.3.0",
    Features: 5,
    "Show Content Ratings": true,
    "Music Folder": "file:///music/",
    "Library Persistent ID": "LIB-1",
    Tracks: trackMap,
    Playlists: [
      {
        Name: "Test Playlist",
        "Playlist ID": "1",
        "Playlist Persistent ID": "PL-1",
        "All Items": true,
        "Playlist Items": tracks.map((t) => ({ "Track ID": t["Track ID"] })),
      },
    ],
  };
}

function returnOp<T>(value: T): Operation<T> {
  return call(() => Promise.resolve(value));
}

async function waitForGenreQueueIdle(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (!isGenreFetchQueueActive(appStore.getState().genreFetchQueue)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Timed out waiting for genre fetch queue to become idle");
}

describe("discogsGenreSlice", () => {
  const originalWriteTag = appStore.getState().writeAudioFileTag;
  let writeAudioFileTagMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockStorage.clear();
    mockGetDiscogsGenreTagsRequest.mockReset();
    mockToastError.mockReset();
    mockToastWarning.mockReset();

    Object.assign(discogsGenreQueueTiming, {
      minRequestIntervalMs: 0,
      rateLimitedIntervalMs: 5,
      maxRetries: 2,
      retryBaseDelayMs: 5,
      retryJitterMaxMs: 0,
      rateLimitBaseDelayMs: 10,
      rateLimitMaxDelayMs: 40,
      rateLimitJitterMaxMs: 0,
      maxConsecutiveErrors: 3,
    });

    writeAudioFileTagMock = vi.fn(
      (trackDef: SwinsianTrackDefinition, _tagName: string, newValue: string): Operation<void> =>
        call(() => {
          appStore.setState((state) => {
            if (state.library?.Tracks[trackDef["Track ID"]] !== undefined) {
              state.library.Tracks[trackDef["Track ID"]].Genre = newValue;
            }
          });
          return Promise.resolve();
        }),
    );

    appStore.getState().cancelGenreFetchQueue();
    vi.stubGlobal("window", { api: { platform: "darwin" } });
    appStore.setState({
      audioFilesServerStatus: "started",
      libraryWriteState: "none",
      library: makeLibrary([makeTrack(1), makeTrack(2), makeTrack(3)]),
      libraryTrackIdsWithoutDiscogsGenres: [],
      genreFetchQueue: createEmptyGenreFetchQueue(),
      writeAudioFileTag: writeAudioFileTagMock as unknown as typeof originalWriteTag,
    });
  });

  afterEach(() => {
    appStore.getState().cancelGenreFetchQueue();
    vi.unstubAllGlobals();
    Object.assign(discogsGenreQueueTiming, DEFAULT_DISCOGS_GENRE_QUEUE_TIMING);
    appStore.setState({
      library: undefined,
      libraryTrackIdsWithoutDiscogsGenres: [],
      genreFetchQueue: createEmptyGenreFetchQueue(),
      writeAudioFileTag: originalWriteTag,
    });
  });

  it("fetches genres sequentially, skips tracks with existing genres, and writes Genre tags", async () => {
    appStore.setState({
      library: makeLibrary([makeTrack(1), makeTrack(2, { Genre: "House" }), makeTrack(3)]),
    });

    const callOrder: number[] = [];
    mockGetDiscogsGenreTagsRequest.mockImplementation(
      (_baseUrl: string, trackDef: SwinsianTrackDefinition): Operation<GetDiscogsGenresResult> => {
        callOrder.push(trackDef["Track ID"]);
        return returnOp({ status: "found", genres: ["Electronic", "Techno"] });
      },
    );

    appStore.getState().enqueueTracksForGenreFetch([1, 2, 3]);
    await waitForGenreQueueIdle();

    expect(callOrder).toEqual([1, 3]);
    expect(writeAudioFileTagMock).toHaveBeenCalledTimes(2);
    expect(writeAudioFileTagMock).toHaveBeenCalledWith(
      expect.objectContaining({ "Track ID": 1 }),
      "Genre",
      "Electronic, Techno",
    );
    expect(appStore.getState().genreFetchQueue).toMatchObject({
      completedCount: 3,
      notFoundCount: 0,
      failedCount: 0,
      totalCount: 3,
    });
  });

  it("marks confirmed 404 tracks as without Discogs genres (deduplicated) and clears on later match", async () => {
    mockGetDiscogsGenreTagsRequest
      .mockImplementationOnce(() => returnOp<GetDiscogsGenresResult>({ status: "not_found" }))
      .mockImplementationOnce(() => returnOp<GetDiscogsGenresResult>({ status: "not_found" }))
      .mockImplementationOnce(() =>
        returnOp<GetDiscogsGenresResult>({ status: "found", genres: ["Ambient"] }),
      );

    appStore.getState().enqueueTracksForGenreFetch([1]);
    await waitForGenreQueueIdle();
    expect(appStore.getState().libraryTrackIdsWithoutDiscogsGenres).toEqual([1]);
    expect(appStore.getState().genreFetchQueue.notFoundCount).toBe(1);

    // Retrying a "--" track that is still not found does not duplicate ID
    appStore.getState().enqueueTracksForGenreFetch([1]);
    await waitForGenreQueueIdle();
    expect(appStore.getState().libraryTrackIdsWithoutDiscogsGenres).toEqual([1]);

    // Retrying and succeeding clears it from libraryTrackIdsWithoutDiscogsGenres
    appStore.getState().enqueueTracksForGenreFetch([1]);
    await waitForGenreQueueIdle();
    expect(appStore.getState().libraryTrackIdsWithoutDiscogsGenres).toEqual([]);
    expect(appStore.getState().library?.Tracks[1].Genre).toBe("Ambient");
  });

  it("retries transient retryable errors with backoff and succeeds without marking track as not found", async () => {
    mockGetDiscogsGenreTagsRequest
      .mockImplementationOnce(() =>
        returnOp<GetDiscogsGenresResult>({
          status: "error",
          message: "Bad gateway",
          retryable: true,
        }),
      )
      .mockImplementationOnce(() =>
        returnOp<GetDiscogsGenresResult>({ status: "found", genres: ["Jazz"] }),
      );

    appStore.getState().enqueueTracksForGenreFetch([1]);
    await waitForGenreQueueIdle();

    expect(mockGetDiscogsGenreTagsRequest).toHaveBeenCalledTimes(2);
    expect(appStore.getState().libraryTrackIdsWithoutDiscogsGenres).toEqual([]);
    expect(appStore.getState().genreFetchQueue).toMatchObject({
      completedCount: 1,
      failedCount: 0,
    });
  });

  it("backs off on 429 rate limit, surfaces isRateLimited state, and succeeds on retry", async () => {
    const rateLimitedObserved: boolean[] = [];
    const unsubscribe = appStore.subscribe((state) => {
      rateLimitedObserved.push(state.genreFetchQueue.isRateLimited);
    });

    mockGetDiscogsGenreTagsRequest
      .mockImplementationOnce(() =>
        returnOp<GetDiscogsGenresResult>({
          status: "rate_limited",
          message: "Too many requests",
          retryAfterMs: 15,
        }),
      )
      .mockImplementationOnce(() =>
        returnOp<GetDiscogsGenresResult>({ status: "found", genres: ["House"] }),
      );

    appStore.getState().enqueueTracksForGenreFetch([1]);
    await waitForGenreQueueIdle();
    unsubscribe();

    expect(mockGetDiscogsGenreTagsRequest).toHaveBeenCalledTimes(2);
    expect(rateLimitedObserved).toContain(true);
    expect(appStore.getState().genreFetchQueue.isRateLimited).toBe(false);
    expect(appStore.getState().genreFetchQueue.completedCount).toBe(1);
    expect(mockToastWarning).not.toHaveBeenCalled();
  });

  it("stops remaining batch with warning toast when 429 retries are exhausted without marking --", async () => {
    mockGetDiscogsGenreTagsRequest.mockImplementation(() =>
      returnOp<GetDiscogsGenresResult>({
        status: "rate_limited",
        message: "Too many requests",
        retryAfterMs: 5,
      }),
    );

    appStore.getState().enqueueTracksForGenreFetch([1, 2, 3]);
    await waitForGenreQueueIdle();

    // 1 initial attempt + 2 retries on track 1, then stops before tracks 2 & 3
    expect(mockGetDiscogsGenreTagsRequest).toHaveBeenCalledTimes(3);
    expect(appStore.getState().libraryTrackIdsWithoutDiscogsGenres).toEqual([]);
    expect(appStore.getState().genreFetchQueue.failedCount).toBe(1);
    expect(mockToastWarning).toHaveBeenCalledTimes(1);
  });

  it("immediately halts remaining batch with error toast on not_configured or auth_failed", async () => {
    mockGetDiscogsGenreTagsRequest.mockImplementation(() =>
      returnOp<GetDiscogsGenresResult>({
        status: "not_configured",
        message: "Discogs client not initialized",
      }),
    );

    appStore.getState().enqueueTracksForGenreFetch([1, 2, 3]);
    await waitForGenreQueueIdle();

    expect(mockGetDiscogsGenreTagsRequest).toHaveBeenCalledTimes(1);
    expect(appStore.getState().libraryTrackIdsWithoutDiscogsGenres).toEqual([]);
    expect(mockToastError).toHaveBeenCalledTimes(1);
  });

  it("trips circuit breaker after maxConsecutiveErrors tracks fail", async () => {
    appStore.setState({
      library: makeLibrary([makeTrack(1), makeTrack(2), makeTrack(3), makeTrack(4)]),
    });
    discogsGenreQueueTiming.maxRetries = 0;
    discogsGenreQueueTiming.maxConsecutiveErrors = 2;

    mockGetDiscogsGenreTagsRequest.mockImplementation(() =>
      returnOp<GetDiscogsGenresResult>({
        status: "error",
        message: "Server unreachable",
        retryable: true,
      }),
    );

    appStore.getState().enqueueTracksForGenreFetch([1, 2, 3, 4]);
    await waitForGenreQueueIdle();

    expect(mockGetDiscogsGenreTagsRequest).toHaveBeenCalledTimes(2);
    expect(appStore.getState().genreFetchQueue.failedCount).toBe(2);
    expect(mockToastError).toHaveBeenCalledTimes(1);
  });

  it("deduplicates queued tracks and cancels in-flight fetches cleanly", async () => {
    const first = createDeferred<GetDiscogsGenresResult>();
    let aborted = false;

    mockGetDiscogsGenreTagsRequest.mockImplementation(function* (
      _baseUrl: string,
      _trackDef: SwinsianTrackDefinition,
      options?: { signal?: AbortSignal },
    ): Operation<GetDiscogsGenresResult> {
      options?.signal?.addEventListener("abort", () => {
        aborted = true;
      });
      return yield* call(() => first.promise);
    });

    appStore.getState().enqueueTracksForGenreFetch([1, 2, 1]);
    appStore.getState().enqueueTracksForGenreFetch([2, 3]);

    expect(appStore.getState().genreFetchQueue.totalCount).toBe(3);
    expect(appStore.getState().genreFetchQueue.currentTrackId).toBe(1);
    expect(appStore.getState().genreFetchQueue.pendingTrackIds).toEqual([2, 3]);

    appStore.getState().cancelGenreFetchQueue();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(aborted).toBe(true);
    expect(isGenreFetchQueueActive(appStore.getState().genreFetchQueue)).toBe(false);
    expect(appStore.getState().genreFetchQueue.totalCount).toBe(0);
  });

  it("omits genreFetchQueue from persisted localStorage state", () => {
    const persisted = partialize(appStore.getState());
    expect("genreFetchQueue" in persisted).toBe(false);
  });

  it("does not count a failed tag write as a completed genre fetch", async () => {
    writeAudioFileTagMock.mockImplementation(() => returnOp(undefined));
    mockGetDiscogsGenreTagsRequest.mockImplementation(() =>
      returnOp<GetDiscogsGenresResult>({ status: "found", genres: ["House"] }),
    );
    appStore.getState().enqueueTracksForGenreFetch([1, 2]);
    await waitForGenreQueueIdle();
    expect(appStore.getState().genreFetchQueue.completedCount).toBe(0);
    expect(appStore.getState().genreFetchQueue.failedCount).toBe(1);
    expect(appStore.getState().libraryTrackIdsWithoutDiscogsGenres).toEqual([]);
    expect(mockToastError).toHaveBeenCalledWith(
      "Could not save fetched genres",
      expect.any(Object),
    );
    expect(mockGetDiscogsGenreTagsRequest).toHaveBeenCalledTimes(1);
  });

  it("matches concurrent Genre and BPM writes to separate response IDs", async () => {
    const responses = new Map<string, Deferred<{ requestId: string }>>();
    const waitForResponse = vi.fn((_channel: string, _timeout: number, requestId: string) => () => {
      const deferred = createDeferred<{ requestId: string }>();
      responses.set(requestId, deferred);
      return deferred.promise;
    });
    const sent: { requestId: string; tagName: string }[] = [];
    const send = vi.fn((_channel: string, data: { requestId: string; tagName: string }) => {
      sent.push(data);
    });
    vi.stubGlobal("window", { api: { platform: "darwin", waitForResponse, send } });
    const track = appStore.getState().getTrackDef(1)!;
    const genreWrite = run(() => originalWriteTag(track, "Genre", "House"));
    const bpmWrite = run(() => originalWriteTag(track, "BPM", 125));
    expect(sent).toHaveLength(2);
    expect(sent[0].requestId).not.toBe(sent[1].requestId);
    responses.get(sent[0].requestId)!.resolve({ requestId: sent[0].requestId });
    await genreWrite;
    expect(appStore.getState().getTrackDef(1)?.Genre).toBe("House");
    expect(appStore.getState().getTrackDef(1)?.BPM).toBeUndefined();
    responses.get(sent[1].requestId)!.resolve({ requestId: sent[1].requestId });
    await bpmWrite;
    expect(appStore.getState().getTrackDef(1)?.BPM).toBe(125);
  });

  it("does not update the library when the server rejects a file write", async () => {
    vi.stubGlobal("window", {
      api: {
        platform: "darwin",
        send: vi.fn(),
        waitForResponse: () => () => Promise.resolve({ error: { message: "File not writable" } }),
      },
    });
    await run(() => originalWriteTag(appStore.getState().getTrackDef(1)!, "Genre", "House"));
    expect(appStore.getState().getTrackDef(1)?.Genre).toBeUndefined();
    expect(appStore.getState().libraryWriteState).not.toBe("ready");
  });

  it("computes exponential retry delays with caps and jitter", () => {
    const timing = {
      ...DEFAULT_DISCOGS_GENRE_QUEUE_TIMING,
      retryJitterMaxMs: 200,
      rateLimitJitterMaxMs: 500,
    };

    expect(
      computeRetryDelayMs(
        { status: "error", message: "err", retryable: true },
        0,
        timing,
        () => 0.5,
      ),
    ).toBe(1_250);
    expect(
      computeRetryDelayMs({ status: "error", message: "err", retryable: true }, 1, timing, () => 0),
    ).toBe(2_000);
    expect(
      computeRetryDelayMs(
        { status: "rate_limited", message: "429", retryAfterMs: 25_000 },
        0,
        timing,
        () => 0,
      ),
    ).toBe(25_000);
    expect(
      computeRetryDelayMs(
        { status: "rate_limited", message: "429", retryAfterMs: 120_000 },
        2,
        timing,
        () => 0,
      ),
    ).toBe(120_000);
  });
});
