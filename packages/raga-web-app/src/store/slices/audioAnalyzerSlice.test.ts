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

const mockLoadAudioBuffer = vi.hoisted(() => vi.fn());
const mockAnalyzeBPM = vi.hoisted(() => vi.fn());

vi.mock("../../audio/buffer", () => ({
  loadAudioBuffer: mockLoadAudioBuffer,
}));

vi.mock("../../audio/bpm", () => ({
  analyzeBPM: mockAnalyzeBPM,
}));

import { appStore } from "../appStore";
import { storage } from "../persist";
import { createEmptyAnalysisQueue, isAnalysisQueueActive } from "./audioAnalyzerSlice";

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
    Genre: "House",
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

async function waitForQueueIdle(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (!isAnalysisQueueActive(appStore.getState().analysisQueue)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Timed out waiting for analysis queue to become idle");
}

describe("audioAnalyzerSlice queue", () => {
  const originalWriteTag = appStore.getState().writeAudioFileTag;
  const originalConvertTrackToMP3 = appStore.getState().convertTrackToMP3;

  let writeAudioFileTagMock: ReturnType<typeof vi.fn>;
  let convertTrackToMP3Mock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockStorage.clear();
    mockLoadAudioBuffer.mockReset();
    mockAnalyzeBPM.mockReset();

    writeAudioFileTagMock = vi.fn(function* (): Operation<void> {
      yield* call(() => Promise.resolve());
    });
    convertTrackToMP3Mock = vi.fn(function* (): Operation<string | undefined> {
      return yield* call(() => Promise.resolve(undefined));
    });

    const tracks = [makeTrack(1), makeTrack(2), makeTrack(3), makeTrack(4)];
    const library = makeLibrary(tracks);

    appStore.setState({
      library,
      libraryPlaylists: { "PL-1": library.Playlists[0] },
      audioFilesRootFolder: "/music/",
      audioConvertedFileURLs: {},
      analyzerStatus: "ready",
      analysisQueue: createEmptyAnalysisQueue(),
      writeAudioFileTag: writeAudioFileTagMock,
      convertTrackToMP3: convertTrackToMP3Mock,
    });
  });

  afterEach(() => {
    appStore.getState().cancelAnalysisQueue();
    appStore.setState({
      library: undefined,
      libraryPlaylists: undefined,
      writeAudioFileTag: originalWriteTag,
      convertTrackToMP3: originalConvertTrackToMP3,
    });
  });

  it("processes enqueued tracks sequentially and updates live queue progress", async () => {
    const deferreds = new Map<string, Deferred<AudioBuffer>>();
    const startedURLs: string[] = [];

    mockLoadAudioBuffer.mockImplementation(function* (options: {
      fileOrResourceURL: string;
    }): Operation<AudioBuffer> {
      startedURLs.push(options.fileOrResourceURL);
      const d = createDeferred<AudioBuffer>();
      deferreds.set(options.fileOrResourceURL, d);
      return yield* call(() => d.promise);
    });
    mockAnalyzeBPM.mockImplementation(function* (): Operation<number> {
      return yield* call(() => Promise.resolve(124.6));
    });

    appStore.getState().enqueueTracksForAnalysis([1, 2, 3]);

    // Track 1 starts immediately; tracks 2 & 3 wait in pendingTrackIds
    expect(appStore.getState().analyzerStatus).toBe("busy");
    expect(appStore.getState().analysisQueue).toEqual({
      pendingTrackIds: [2, 3],
      currentTrackId: 1,
      completedCount: 0,
      failedCount: 0,
      totalCount: 3,
      isCancelling: false,
    });
    expect(startedURLs).toEqual(["file:///music/1.mp3"]);

    // Resolve track 1 -> track 2 starts
    deferreds.get("file:///music/1.mp3")?.resolve({} as AudioBuffer);
    await new Promise((r) => setTimeout(r, 10));

    expect(startedURLs).toEqual(["file:///music/1.mp3", "file:///music/2.mp3"]);
    expect(appStore.getState().analysisQueue).toEqual({
      pendingTrackIds: [3],
      currentTrackId: 2,
      completedCount: 1,
      failedCount: 0,
      totalCount: 3,
      isCancelling: false,
    });

    // Resolve track 2 -> track 3 starts
    deferreds.get("file:///music/2.mp3")?.resolve({} as AudioBuffer);
    await new Promise((r) => setTimeout(r, 10));

    expect(appStore.getState().analysisQueue.currentTrackId).toBe(3);
    expect(appStore.getState().analysisQueue.completedCount).toBe(2);

    // Resolve track 3 -> queue finishes
    deferreds.get("file:///music/3.mp3")?.resolve({} as AudioBuffer);
    await waitForQueueIdle();

    expect(appStore.getState().analyzerStatus).toBe("ready");
    expect(appStore.getState().analysisQueue).toEqual({
      pendingTrackIds: [],
      currentTrackId: undefined,
      completedCount: 3,
      failedCount: 0,
      totalCount: 3,
      isCancelling: false,
    });
    expect(writeAudioFileTagMock).toHaveBeenCalledTimes(3);
    expect(writeAudioFileTagMock).toHaveBeenCalledWith(expect.any(Object), "BPM", 125);
  });

  it("deduplicates duplicate IDs and already-queued/active tracks when appending mid-run", async () => {
    const deferreds = new Map<string, Deferred<AudioBuffer>>();
    mockLoadAudioBuffer.mockImplementation(function* (options: {
      fileOrResourceURL: string;
    }): Operation<AudioBuffer> {
      const d = createDeferred<AudioBuffer>();
      deferreds.set(options.fileOrResourceURL, d);
      return yield* call(() => d.promise);
    });
    mockAnalyzeBPM.mockImplementation(function* (): Operation<number> {
      return yield* call(() => Promise.resolve(120));
    });

    // Duplicates within initial batch
    appStore.getState().enqueueTracksForAnalysis([1, 2, 1, 2]);
    expect(appStore.getState().analysisQueue.currentTrackId).toBe(1);
    expect(appStore.getState().analysisQueue.pendingTrackIds).toEqual([2]);
    expect(appStore.getState().analysisQueue.totalCount).toBe(2);

    // Enqueue overlapping active (1), pending (2), and new (3, 4) tracks while running
    appStore.getState().enqueueTracksForAnalysis([1, 2, 3, 3, 4]);
    expect(appStore.getState().analysisQueue.currentTrackId).toBe(1);
    expect(appStore.getState().analysisQueue.pendingTrackIds).toEqual([2, 3, 4]);
    expect(appStore.getState().analysisQueue.totalCount).toBe(4);

    // Resolve all 4
    for (const id of [1, 2, 3, 4]) {
      deferreds.get(`file:///music/${id.toString()}.mp3`)?.resolve({} as AudioBuffer);
      await new Promise((r) => setTimeout(r, 10));
    }
    await waitForQueueIdle();

    expect(appStore.getState().analysisQueue.completedCount).toBe(4);
    expect(mockLoadAudioBuffer).toHaveBeenCalledTimes(4);
  });

  it("handles per-track errors without stalling the remaining queue", async () => {
    mockLoadAudioBuffer.mockImplementation(function* (options: {
      fileOrResourceURL: string;
    }): Operation<AudioBuffer> {
      if (options.fileOrResourceURL.includes("/2.mp3")) {
        throw new Error("corrupt audio file");
      }
      return yield* call(() => Promise.resolve({} as AudioBuffer));
    });
    mockAnalyzeBPM.mockImplementation(function* (): Operation<number> {
      return yield* call(() => Promise.resolve(128));
    });

    // Track 999 does not exist, track 2 fails loadAudioBuffer, tracks 1 and 3 succeed
    appStore.getState().enqueueTracksForAnalysis([1, 2, 999, 3]);
    await waitForQueueIdle();

    expect(appStore.getState().analyzerStatus).toBe("ready");
    expect(appStore.getState().analysisQueue).toEqual({
      pendingTrackIds: [],
      currentTrackId: undefined,
      completedCount: 2,
      failedCount: 2,
      totalCount: 4,
      isCancelling: false,
    });
    expect(writeAudioFileTagMock).toHaveBeenCalledTimes(2);
  });

  it("cancels an in-flight queue, aborts its signal, and allows starting a fresh batch immediately", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const deferreds = new Map<string, Deferred<AudioBuffer>>();

    mockLoadAudioBuffer.mockImplementation(function* (options: {
      fileOrResourceURL: string;
      signal?: AbortSignal;
    }): Operation<AudioBuffer> {
      signals.push(options.signal);
      const d = createDeferred<AudioBuffer>();
      deferreds.set(options.fileOrResourceURL, d);
      return yield* call(() => d.promise);
    });
    mockAnalyzeBPM.mockImplementation(function* (): Operation<number> {
      return yield* call(() => Promise.resolve(130));
    });

    appStore.getState().enqueueTracksForAnalysis([1, 2, 3]);
    expect(appStore.getState().analysisQueue.currentTrackId).toBe(1);
    expect(signals[0]?.aborted).toBe(false);

    // Cancel mid-run
    appStore.getState().cancelAnalysisQueue();

    expect(appStore.getState().analyzerStatus).toBe("ready");
    expect(appStore.getState().analysisQueue).toEqual(createEmptyAnalysisQueue());
    await new Promise((r) => setTimeout(r, 10));
    expect(signals[0]?.aborted).toBe(true);
    // Track 2 was never started
    expect(mockLoadAudioBuffer).toHaveBeenCalledTimes(1);

    // Start a fresh batch immediately after cancellation
    appStore.getState().enqueueTracksForAnalysis([4]);
    expect(appStore.getState().analyzerStatus).toBe("busy");
    expect(appStore.getState().analysisQueue.currentTrackId).toBe(4);
    expect(appStore.getState().analysisQueue.totalCount).toBe(1);

    deferreds.get("file:///music/4.mp3")?.resolve({} as AudioBuffer);
    await waitForQueueIdle();

    expect(appStore.getState().analysisQueue.completedCount).toBe(1);
    expect(appStore.getState().analysisQueue.failedCount).toBe(0);
  });

  it("skips tracks that already have BPM without converting, unless force is true", async () => {
    const aifWithBpm = makeTrack(10, { Location: "file:///music/10.aif", BPM: 122 });
    const aifWithoutBpm = makeTrack(11, { Location: "file:///music/11.aif" });
    const library = makeLibrary([aifWithBpm, aifWithoutBpm]);
    appStore.setState({
      library,
      libraryPlaylists: { "PL-1": library.Playlists[0] },
    });

    mockLoadAudioBuffer.mockImplementation(function* (): Operation<AudioBuffer> {
      return yield* call(() => Promise.resolve({} as AudioBuffer));
    });
    mockAnalyzeBPM.mockImplementation(function* (): Operation<number> {
      return yield* call(() => Promise.resolve(126));
    });

    appStore.getState().enqueueTracksForAnalysis([10, 11]);
    await waitForQueueIdle();

    // Only track 11 should have been converted and analyzed
    expect(convertTrackToMP3Mock).toHaveBeenCalledTimes(1);
    expect(convertTrackToMP3Mock).toHaveBeenCalledWith(aifWithoutBpm);
    expect(mockLoadAudioBuffer).toHaveBeenCalledTimes(1);
    expect(appStore.getState().analysisQueue.completedCount).toBe(2);

    // With force: true, track 10 IS converted and analyzed
    appStore.getState().enqueueTracksForAnalysis([10], { force: true });
    await waitForQueueIdle();

    expect(convertTrackToMP3Mock).toHaveBeenCalledTimes(2);
    expect(mockLoadAudioBuffer).toHaveBeenCalledTimes(2);
  });

  it("runs playlist analysis through the queue", async () => {
    mockLoadAudioBuffer.mockImplementation(function* (): Operation<AudioBuffer> {
      return yield* call(() => Promise.resolve({} as AudioBuffer));
    });
    mockAnalyzeBPM.mockImplementation(function* (): Operation<number> {
      return yield* call(() => Promise.resolve(125));
    });

    await run(function* () {
      yield* appStore.getState().analyzePlaylist("PL-1");
    });

    expect(appStore.getState().analyzerStatus).toBe("ready");
    expect(appStore.getState().analysisQueue.completedCount).toBe(4);
    expect(appStore.getState().analysisQueue.totalCount).toBe(4);
  });

  it("strips removed analyzeBPMPerTrack key when rehydrating legacy localStorage", () => {
    mockStorage.set(
      "legacy-key",
      JSON.stringify({
        state: {
          analyzeBPMPerTrack: true,
          userThemePreference: "dark",
          previouslyUsedLibraries: ["/music/library.xml"],
        },
      }),
    );

    const rehydrated = storage.getItem("legacy-key") as {
      state: Record<string, unknown>;
    } | null;

    expect(rehydrated).not.toBeNull();
    expect(rehydrated?.state).not.toHaveProperty("analyzeBPMPerTrack");
    expect(rehydrated?.state.userThemePreference).toBe("dark");
    expect(rehydrated?.state.previouslyUsedLibraries).toEqual(new Set(["/music/library.xml"]));
  });

  it("loads audio from /audio/:id and updates native tracksById BPM in native mode", async () => {
    const requestedUrls: string[] = [];
    mockLoadAudioBuffer.mockImplementation(function* (options: {
      fileOrResourceURL: string;
    }): Operation<AudioBuffer> {
      requestedUrls.push(options.fileOrResourceURL);
      return yield* call(() => Promise.resolve({} as AudioBuffer));
    });
    mockAnalyzeBPM.mockImplementation(function* (): Operation<number> {
      return yield* call(() => Promise.resolve(128.4));
    });

    const mockRpcRequest = vi.fn().mockResolvedValue({ updatedTrackIds: [77], errors: [] });
    vi.stubGlobal("window", { api: { request: mockRpcRequest } });

    appStore.setState({
      library: undefined,
      nativeLibraryStatus: "ready",
      writeAudioFileTag: originalWriteTag,
      tracksById: {
        77: {
          id: 77,
          persistentId: "000000000000004d",
          location: "/Volumes/CZSSD/music/track77.aiff",
          volumePath: "/Volumes/CZSSD",
          watchedFolderId: null,
          fileStatus: "ok",
          tagsDirty: false,
          format: "aiff",
          codec: "pcm",
          bitDepth: 16,
          grouping: "",
          volumeAdjustment: null,
          title: "Native Track",
          artist: "DJ Test",
          albumArtist: "",
          album: "EP",
          genre: "",
          comments: "",
          bpm: null,
          rating: 0,
          trackNumber: null,
          year: null,
          durationMs: 300_000,
          bitrate: 1411,
          sampleRate: 44100,
          fileSize: 50_000_000,
          fileMtimeMs: 1_700_000_000_000,
          playCount: 0,
          dateAdded: "2026-12-12T00:00:00.000Z",
          dateModified: "2026-12-12T00:00:00.000Z",
          artworkHash: null,
          artworkSource: null,
        },
      },
    });

    try {
      appStore.getState().enqueueTracksForAnalysis([77]);
      await waitForQueueIdle();

      expect(convertTrackToMP3Mock).not.toHaveBeenCalled();
      expect(requestedUrls).toEqual(["http://localhost:8457/audio/77?as=mp3"]);
      expect(mockRpcRequest).toHaveBeenCalledWith("tracks:updateTags", {
        trackIds: [77],
        patch: { bpm: 128 },
        userEmail: appStore.getState().userEmail,
      });
      expect(appStore.getState().tracksById[77].bpm).toBe(128);
    } finally {
      vi.unstubAllGlobals();
      appStore.setState({ nativeLibraryStatus: "idle", tracksById: {} });
    }
  });
});
