import type {
  NativePlaylist,
  NativeTrack,
  PlaylistDefinition,
  SwinsianTrackDefinition,
} from "@adahiya/raga-types";
import { describe, expect, it } from "vitest";

import {
  buildNativePlaylistTree,
  buildPlaylistTree,
  computeExportStats,
  formatBytes,
  formatTotalDuration,
  getBasename,
  nativeTracksToExportMeta,
} from "./useExportData";

function makeTrack(
  id: number,
  overrides: Partial<SwinsianTrackDefinition> = {},
): SwinsianTrackDefinition {
  return {
    "Track ID": id,
    "Persistent ID": `pid-${id.toString()}`,
    Location: `/music/track-${id.toString()}.mp3`,
    Name: `Track ${id.toString()}`,
    Artist: "Test Artist",
    Genre: "House",
    BPM: 124,
    "Total Time": 300_000,
    Size: 10 * 1024 * 1024,
    ...overrides,
  };
}

describe("useExportData helpers", () => {
  it("formats durations, byte sizes, and basenames cleanly", () => {
    expect(formatTotalDuration(45 * 60_000)).toBe("45m");
    expect(formatTotalDuration(135 * 60_000)).toBe("2h 15m");
    expect(formatBytes(0)).toBe("0 MB");
    expect(formatBytes(42 * 1024 * 1024)).toBe("42 MB");
    expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe("1.50 GB");
    expect(getBasename("/Users/dj/Music/ModifiedLibrary.xml")).toBe("ModifiedLibrary.xml");
    expect(getBasename(undefined)).toBe("Not selected");
  });

  it("recursively deduplicates tracks across nested folders and computes BPM/genre stats", () => {
    const tracks: Record<number, SwinsianTrackDefinition> = {
      1: makeTrack(1, { BPM: 118, Genre: "Deep House" }),
      2: makeTrack(2, { BPM: 124, Genre: "House" }),
      3: makeTrack(3, { BPM: 136, Genre: "Techno" }),
      4: makeTrack(4, { BPM: undefined, Genre: undefined }),
    };

    const playlists: PlaylistDefinition[] = [
      {
        Name: "Library",
        Master: true,
        "Playlist ID": "1",
        "Playlist Persistent ID": "master",
        "Playlist Items": [
          { "Track ID": 1 },
          { "Track ID": 2 },
          { "Track ID": 3 },
          { "Track ID": 4 },
        ],
      },
      {
        Name: "Gigs",
        "Playlist ID": "2",
        "Playlist Persistent ID": "folder-root",
        "Playlist Items": [],
      },
      {
        Name: "2026",
        "Playlist ID": "3",
        "Playlist Persistent ID": "folder-2026",
        "Parent Persistent ID": "folder-root",
        "Playlist Items": [],
      },
      {
        Name: "Opening",
        "Playlist ID": "4",
        "Playlist Persistent ID": "pl-opening",
        "Parent Persistent ID": "folder-2026",
        "Playlist Items": [{ "Track ID": 1 }, { "Track ID": 2 }],
      },
      {
        Name: "Peak",
        "Playlist ID": "5",
        "Playlist Persistent ID": "pl-peak",
        "Parent Persistent ID": "folder-2026",
        "Playlist Items": [{ "Track ID": 2 }, { "Track ID": 3 }],
      },
      {
        Name: "Unanalyzed",
        "Playlist ID": "6",
        "Playlist Persistent ID": "pl-raw",
        "Playlist Items": [{ "Track ID": 4 }],
      },
    ];

    const { playlistTree, leafPlaylists, topLevelFolders, folderCount } = buildPlaylistTree(
      playlists,
      tracks,
    );

    expect(folderCount).toBe(2);
    expect(topLevelFolders).toHaveLength(1);
    expect(topLevelFolders[0].name).toBe("Gigs");
    // Track 2 appears in both Opening and Peak; deduplicated across nested folders => 3 unique tracks
    expect(topLevelFolders[0].trackCount).toBe(3);
    expect(topLevelFolders[0].leafIds).toEqual(["pl-opening", "pl-peak"]);
    expect(playlistTree).toHaveLength(2);

    // Full library export (empty selection)
    const allStats = computeExportStats(tracks, leafPlaylists, folderCount, []);
    expect(allStats.isExportingAll).toBe(true);
    expect(allStats.trackCount).toBe(4);
    expect(allStats.missingBpmCount).toBe(1);
    expect(allStats.missingGenreCount).toBe(1);
    expect(allStats.bpmCoveragePct).toBe(75);
    expect(allStats.genreCoveragePct).toBe(75);
    expect(allStats.minBpm).toBe(118);
    expect(allStats.maxBpm).toBe(136);
    expect(allStats.bpmBuckets.find((b) => b.label === "< 120")?.count).toBe(1);
    expect(allStats.bpmBuckets.find((b) => b.label === "120–<127")?.count).toBe(1);
    expect(allStats.bpmBuckets.find((b) => b.label === "134–<141")?.count).toBe(1);
    expect(allStats.topGenres.map((g) => g.genre)).toEqual(["Deep House", "House", "Techno"]);

    // Filtered selection (Opening + Peak only)
    const filteredStats = computeExportStats(tracks, leafPlaylists, folderCount, [
      "pl-opening",
      "pl-peak",
    ]);
    expect(filteredStats.isExportingAll).toBe(false);
    expect(filteredStats.selectedPlaylistCount).toBe(2);
    expect(filteredStats.trackCount).toBe(3);
    expect(filteredStats.missingBpmCount).toBe(0);
    expect(filteredStats.bpmCoveragePct).toBe(100);
  });

  it("builds native SQLite playlist trees with folders, manual playlists, and smart playlists", () => {
    const makeNativeTrack = (id: number, overrides: Partial<NativeTrack> = {}): NativeTrack => ({
      id,
      persistentId: `npid-${id.toString()}`,
      location: `/Volumes/DJ_SSD/track-${id.toString()}.aiff`,
      volumePath: "/Volumes/DJ_SSD",
      watchedFolderId: 1,
      fileStatus: "ok",
      tagsDirty: false,
      fileSize: 20 * 1024 * 1024,
      fileMtimeMs: 1_700_000_000_000,
      format: "aiff",
      codec: "pcm",
      bitrate: 1411,
      sampleRate: 44100,
      bitDepth: 16,
      durationMs: 360_000,
      title: `Track ${id.toString()}`,
      artist: "Native Artist",
      album: "Album",
      albumArtist: "Native Artist",
      genre: "Techno",
      grouping: "",
      comments: "",
      year: 2025,
      trackNumber: 1,
      bpm: 132,
      rating: 80,
      playCount: 5,
      volumeAdjustment: null,
      artworkHash: null,
      artworkSource: null,
      dateAdded: "2026-01-01T00:00:00.000Z",
      dateModified: "2026-01-01T00:00:00.000Z",
      ...overrides,
    });

    const tracksById: Record<number, NativeTrack> = {
      10: makeNativeTrack(10, { bpm: 126, genre: "House" }),
      11: makeNativeTrack(11, { bpm: 138, genre: "Techno" }),
      12: makeNativeTrack(12, { bpm: null, genre: "" }),
    };

    const playlistsById: Record<number, NativePlaylist> = {
      1: {
        id: 1,
        persistentId: "f1",
        name: "Club Sets",
        kind: "folder",
        origin: "raga",
        parentId: null,
        sortOrder: 0,
        description: "",
        trackIds: [],
      },
      2: {
        id: 2,
        persistentId: "p2",
        name: "Warehouse",
        kind: "manual",
        origin: "raga",
        parentId: 1,
        sortOrder: 0,
        description: "",
        trackIds: [10, 11],
      },
      3: {
        id: 3,
        persistentId: "s3",
        name: "High Energy Smart",
        kind: "smart",
        origin: "raga",
        parentId: null,
        sortOrder: 1,
        description: "",
        trackIds: [],
      },
    };

    const { playlistTree, leafPlaylists, topLevelFolders, folderCount } = buildNativePlaylistTree(
      playlistsById,
      tracksById,
    );

    expect(folderCount).toBe(1);
    expect(topLevelFolders).toHaveLength(1);
    expect(topLevelFolders[0].trackCount).toBe(2);
    expect(topLevelFolders[0].leafIds).toEqual(["2"]);
    expect(playlistTree).toHaveLength(2);
    expect(playlistTree[1].isSmart).toBe(true);

    const meta = nativeTracksToExportMeta(tracksById);
    const stats = computeExportStats(meta, leafPlaylists, folderCount, ["2"]);
    expect(stats.isExportingAll).toBe(false);
    expect(stats.trackCount).toBe(2);
    expect(stats.bpmCoveragePct).toBe(100);
    expect(stats.topGenres.map((g) => g.genre)).toEqual(["House", "Techno"]);
  });
});
