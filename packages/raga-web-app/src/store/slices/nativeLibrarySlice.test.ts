import { type LibrarySnapshot, type NativeTrack, UtilityRpcChannel } from "@adahiya/raga-types";
import { run } from "effection";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppStore } from "../appStore";
import { partialize } from "../persist";

function makeTrack(id: number, title = `Track ${String(id)}`): NativeTrack {
  return {
    id,
    persistentId: id.toString(16).padStart(16, "0"),
    location: `/Users/dj/Music/${title}.mp3`,
    volumePath: "/",
    watchedFolderId: null,
    fileStatus: "ok",
    tagsDirty: false,
    fileSize: 5_000_000,
    fileMtimeMs: 1_700_000_000,
    format: "mp3",
    codec: "MP3",
    bitrate: 320,
    sampleRate: 44100,
    bitDepth: null,
    durationMs: 240_000,
    title,
    artist: "Artist",
    album: "Album",
    albumArtist: "Artist",
    genre: "House",
    grouping: "",
    comments: "",
    year: 2026,
    trackNumber: 1,
    bpm: 124,
    rating: 80,
    playCount: 0,
    volumeAdjustment: 0,
    artworkHash: null,
    artworkSource: null,
    dateAdded: "2026-12-12T12:00:00.000Z",
    dateModified: "2026-12-12T12:00:00.000Z",
  };
}

function makeSnapshot(epoch: string, revision: number): LibrarySnapshot {
  return {
    epoch,
    revision,
    tracks: [makeTrack(1, "Initial Track")],
    excludedTracksCount: 0,
    playlists: [
      {
        id: 10,
        persistentId: "a000000000000010",
        name: "Club Set",
        kind: "manual",
        origin: "raga",
        parentId: null,
        sortOrder: 0,
        description: "",
        trackIds: [1],
      },
    ],
    watchedFolders: [],
    volumeStatusByPath: { "/": "online" },
    flaggedFormats: ["flac", "wav"],
    dirtyTagCount: 0,
  };
}

describe("nativeLibrarySlice epoch/revision sync & non-persisted cursors", () => {
  const backingStore = new Map<string, string>();

  beforeEach(() => {
    backingStore.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => backingStore.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backingStore.set(key, value);
      },
      removeItem: (key: string) => {
        backingStore.delete(key);
      },
    });
    useAppStore.getState().applyLibrarySnapshot(makeSnapshot("epoch-A", 5));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("drops deltas with revision <= lastAppliedRevision and applies revision === lastAppliedRevision + 1", () => {
    const store = useAppStore.getState();

    // Stale revision <= 5 is dropped
    const staleResult = store.applyLibraryDelta({
      kind: "tracksUpserted",
      payload: {
        epoch: "epoch-A",
        revision: 5,
        tracks: [makeTrack(1, "Should Be Dropped")],
        dirtyTagCount: 0,
        excludedTracksCount: 0,
      },
    });
    expect(staleResult).toBe("dropped");
    expect(useAppStore.getState().tracksById[1].title).toBe("Initial Track");
    expect(useAppStore.getState().lastAppliedRevision).toBe(5);

    // Next sequential revision === 6 is applied
    const nextResult = store.applyLibraryDelta({
      kind: "tracksUpserted",
      payload: {
        epoch: "epoch-A",
        revision: 6,
        tracks: [makeTrack(1, "Updated Track"), makeTrack(2, "New Track")],
        dirtyTagCount: 1,
        excludedTracksCount: 0,
      },
    });
    expect(nextResult).toBe("applied");
    expect(useAppStore.getState().tracksById[1].title).toBe("Updated Track");
    expect(useAppStore.getState().tracksById[2].title).toBe("New Track");
    expect(useAppStore.getState().lastAppliedRevision).toBe(6);
    expect(useAppStore.getState().dirtyTagCount).toBe(1);
  });

  it("triggers snapshot resync on revision gap (> lastAppliedRevision + 1) or epoch mismatch", () => {
    const originalLoadNativeSnapshot = useAppStore.getState().loadNativeSnapshot;
    const resyncMock = vi.fn().mockResolvedValue(undefined);
    useAppStore.setState({ loadNativeSnapshot: resyncMock });
    try {
      const gapResult = useAppStore.getState().applyLibraryDelta({
        kind: "tracksRemoved",
        payload: {
          epoch: "epoch-A",
          revision: 9,
          trackIds: [1],
          excludedTracksCount: 1,
        },
      });
      expect(gapResult).toBe("resync");
      expect(resyncMock).toHaveBeenCalledTimes(1);

      const epochResult = useAppStore.getState().applyLibraryDelta({
        kind: "tracksRemoved",
        payload: {
          epoch: "epoch-B-restarted",
          revision: 1,
          trackIds: [1],
          excludedTracksCount: 1,
        },
      });
      expect(epochResult).toBe("resync");
      expect(resyncMock).toHaveBeenCalledTimes(2);
    } finally {
      useAppStore.setState({ loadNativeSnapshot: originalLoadNativeSnapshot });
    }
  });

  it("never persists serverEpoch or lastAppliedRevision in localStorage partialize", () => {
    const persisted = partialize(useAppStore.getState()) as Record<string, unknown>;
    expect("serverEpoch" in persisted).toBe(false);
    expect("lastAppliedRevision" in persisted).toBe(false);
    expect("tracksById" in persisted).toBe(false);
    expect("playlistsById" in persisted).toBe(false);
    expect("volumeStatusByPath" in persisted).toBe(false);
  });

  it("updates native track rating optimistically and calls TRACKS_UPDATE_TAGS RPC", async () => {
    const mockRequest = vi.fn().mockResolvedValue({ updatedTrackIds: [1], errors: [] });
    vi.stubGlobal("window", { api: { request: mockRequest } });

    await run(function* () {
      yield* useAppStore.getState().setTrackRating(1, 80);
    });

    expect(useAppStore.getState().tracksById[1].rating).toBe(80);
    expect(mockRequest).toHaveBeenCalledWith(UtilityRpcChannel.TRACKS_UPDATE_TAGS, {
      trackIds: [1],
      patch: { rating: 80 },
      userEmail: useAppStore.getState().userEmail,
    });
  });
});
