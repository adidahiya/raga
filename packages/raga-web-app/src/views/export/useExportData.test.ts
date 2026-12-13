import type { PlaylistDefinition, SwinsianTrackDefinition } from "@adahiya/raga-types";
import { describe, expect, it } from "vitest";

import {
  buildPlaylistTree,
  computeExportStats,
  formatBytes,
  formatTotalDuration,
  getBasename,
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
});
