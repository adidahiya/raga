import { describe, expect, it } from "vitest";

import {
  type DateSortTrackInput,
  getDateSortAlbumGroupKey,
  getLocalCalendarDayKey,
  sortTracksByDateAddedGroupedByDay,
} from "./trackTableSort";

function localDate(
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0,
  second = 0,
): Date {
  return new Date(year, month - 1, day, hour, minute, second, 0);
}

function makeTrack(
  id: number,
  overrides: Partial<Omit<DateSortTrackInput, "id">> = {},
): DateSortTrackInput {
  return {
    id,
    Name: `Track ${String(id)}`,
    Artist: "Artist",
    Album: "",
    artworkHash: null,
    ...overrides,
  };
}

describe("getLocalCalendarDayKey", () => {
  it("formats local YYYY-MM-DD with zero-padded month and day", () => {
    expect(getLocalCalendarDayKey(localDate(2026, 1, 5, 0, 1))).toBe("2026-01-05");
    expect(getLocalCalendarDayKey(localDate(2026, 12, 10, 23, 59))).toBe("2026-12-10");
  });

  it("returns empty string for missing or invalid dates", () => {
    expect(getLocalCalendarDayKey(undefined)).toBe("");
    expect(getLocalCalendarDayKey(new Date(Number.NaN))).toBe("");
  });
});

describe("getDateSortAlbumGroupKey", () => {
  it("keeps blank/whitespace albums ungrouped per track even if artworkHash is set", () => {
    const a = getDateSortAlbumGroupKey(makeTrack(1, { Album: "", artworkHash: "shared" }));
    const b = getDateSortAlbumGroupKey(makeTrack(2, { Album: "   ", artworkHash: "shared" }));
    expect(a).toBe("single:1");
    expect(b).toBe("single:2");
  });

  it("groups tracks sharing album and artworkHash (case/whitespace insensitive)", () => {
    const a = getDateSortAlbumGroupKey(
      makeTrack(1, { Album: "  Infinite Drum Works ", artworkHash: "green-hash" }),
    );
    const b = getDateSortAlbumGroupKey(
      makeTrack(2, { Album: "infinite drum works", artworkHash: "green-hash" }),
    );
    expect(a).toBe(b);
  });
});

describe("sortTracksByDateAddedGroupedByDay", () => {
  it("groups interleaved same-day albums together when sorting descending (newest album first)", () => {
    // Reproduces the Swinsian-style case: two albums imported on 2026-12-10 with interleaved timestamps
    const tracks = [
      makeTrack(135, {
        Name: "Drum 1",
        Artist: "MoMA Ready",
        Album: "infinite drum works",
        artworkHash: "green",
        "Track Number": 1,
        "Date Added": localDate(2026, 12, 10, 14, 5, 0),
      }),
      makeTrack(134, {
        Name: "Other 1",
        Artist: "MoMA Ready",
        Album: "other release",
        artworkHash: "blue",
        "Track Number": 1,
        "Date Added": localDate(2026, 12, 10, 14, 3, 0),
      }),
      makeTrack(133, {
        Name: "Other 2",
        Artist: "MoMA Ready",
        Album: "other release",
        artworkHash: "blue",
        "Track Number": 2,
        "Date Added": localDate(2026, 12, 10, 14, 2, 0),
      }),
      makeTrack(130, {
        Name: "Drum 2",
        Artist: "MoMA Ready",
        Album: "infinite drum works",
        artworkHash: "green",
        "Track Number": 2,
        "Date Added": localDate(2026, 12, 10, 14, 1, 0),
      }),
      makeTrack(129, {
        Name: "Drum 3",
        Artist: "MoMA Ready",
        Album: "infinite drum works",
        artworkHash: "green",
        "Track Number": 3,
        "Date Added": localDate(2026, 12, 10, 14, 0, 0),
      }),
    ];

    const sortedDesc = sortTracksByDateAddedGroupedByDay(tracks, true);
    // "infinite drum works" has max timestamp 14:05 > "other release" max 14:03,
    // and all 3 tracks of "infinite drum works" stay contiguous in track-number order.
    expect(sortedDesc.map((t) => t.id)).toEqual([135, 130, 129, 134, 133]);
  });

  it("orders same-day album groups by min timestamp when sorting ascending while keeping album track order", () => {
    const tracks = [
      // Album A: timestamps 10:00 and 10:30 (min=10:00, max=10:30)
      makeTrack(1, {
        Album: "Album A",
        Artist: "Artist A",
        "Track Number": 2,
        "Date Added": localDate(2026, 12, 10, 10, 30),
      }),
      makeTrack(2, {
        Album: "Album A",
        Artist: "Artist A",
        "Track Number": 1,
        "Date Added": localDate(2026, 12, 10, 10, 0),
      }),
      // Album B: timestamps 10:10 and 10:20 (min=10:10, max=10:20)
      makeTrack(3, {
        Album: "Album B",
        Artist: "Artist B",
        "Track Number": 2,
        "Date Added": localDate(2026, 12, 10, 10, 20),
      }),
      makeTrack(4, {
        Album: "Album B",
        Artist: "Artist B",
        "Track Number": 1,
        "Date Added": localDate(2026, 12, 10, 10, 10),
      }),
    ];

    // Ascending: Album A min (10:00) < Album B min (10:10), tracks in #1, #2 order
    const sortedAsc = sortTracksByDateAddedGroupedByDay(tracks, false);
    expect(sortedAsc.map((t) => t.id)).toEqual([2, 1, 4, 3]);

    // Descending: Album A max (10:30) > Album B max (10:20), tracks still in #1, #2 order
    const sortedDesc = sortTracksByDateAddedGroupedByDay(tracks, true);
    expect(sortedDesc.map((t) => t.id)).toEqual([2, 1, 4, 3]);
  });

  it("uses local calendar day as primary key and does not merge the same album across different days", () => {
    const tracks = [
      makeTrack(1, {
        Album: "Split LP",
        Artist: "Artist",
        "Track Number": 1,
        "Date Added": localDate(2026, 12, 9, 23, 55),
      }),
      makeTrack(2, {
        Album: "Day 2 Single",
        Artist: "Other",
        "Track Number": 1,
        "Date Added": localDate(2026, 12, 10, 0, 5),
      }),
      makeTrack(3, {
        Album: "Split LP",
        Artist: "Artist",
        "Track Number": 2,
        "Date Added": localDate(2026, 12, 10, 0, 10),
      }),
    ];

    // Descending: 2026-12-10 bucket first (track 3 at 00:10, track 2 at 00:05), then 2026-12-09 (track 1)
    expect(sortTracksByDateAddedGroupedByDay(tracks, true).map((t) => t.id)).toEqual([3, 2, 1]);

    // Ascending: 2026-12-09 first (track 1), then 2026-12-10 (track 2 at 00:05, track 3 at 00:10)
    expect(sortTracksByDateAddedGroupedByDay(tracks, false).map((t) => t.id)).toEqual([1, 2, 3]);
  });

  it("keeps empty-album tracks ungrouped so unrelated tracks are not lumped together", () => {
    const tracks = [
      makeTrack(1, { Album: "", Artist: "DJ A", "Date Added": localDate(2026, 12, 10, 15, 0) }),
      makeTrack(2, {
        Album: "Named EP",
        Artist: "DJ B",
        "Date Added": localDate(2026, 12, 10, 14, 0),
      }),
      makeTrack(3, { Album: "  ", Artist: "DJ A", "Date Added": localDate(2026, 12, 10, 13, 0) }),
    ];

    // Track 1 and Track 3 stay separated by Track 2
    expect(sortTracksByDateAddedGroupedByDay(tracks, true).map((t) => t.id)).toEqual([1, 2, 3]);
    expect(sortTracksByDateAddedGroupedByDay(tracks, false).map((t) => t.id)).toEqual([3, 2, 1]);
  });

  it("orders tracks within a grouped album by disc number, track number, title, then dateAdded", () => {
    const sameDay = localDate(2026, 12, 10, 12, 0);
    const tracks = [
      makeTrack(10, {
        Album: "Double LP",
        Artist: "Artist",
        "Disc Number": 2,
        "Track Number": 1,
        Name: "C1",
        "Date Added": sameDay,
      }),
      makeTrack(11, {
        Album: "Double LP",
        Artist: "Artist",
        "Disc Number": 1,
        "Track Number": 2,
        Name: "A2",
        "Date Added": sameDay,
      }),
      makeTrack(12, {
        Album: "Double LP",
        Artist: "Artist",
        "Disc Number": 1,
        "Track Number": 1,
        Name: "A1",
        "Date Added": sameDay,
      }),
      makeTrack(13, {
        Album: "Double LP",
        Artist: "Artist",
        "Disc Number": 2,
        Name: "Bonus Beta",
        "Date Added": sameDay,
      }),
      makeTrack(14, {
        Album: "Double LP",
        Artist: "Artist",
        "Disc Number": 2,
        Name: "Bonus Alpha",
        "Date Added": sameDay,
      }),
    ];

    expect(sortTracksByDateAddedGroupedByDay(tracks, true).map((t) => t.id)).toEqual([
      12, 11, 10, 14, 13,
    ]);
  });

  it("places tracks with missing or invalid Date Added last when descending and first when ascending", () => {
    const tracks = [
      makeTrack(1, { Album: "No Date", "Date Added": undefined }),
      makeTrack(2, { Album: "Dated", "Date Added": localDate(2026, 12, 10, 9, 0) }),
      makeTrack(3, { Album: "Invalid Date", "Date Added": new Date(Number.NaN) }),
    ];

    expect(sortTracksByDateAddedGroupedByDay(tracks, true).map((t) => t.id)).toEqual([2, 3, 1]);
    expect(sortTracksByDateAddedGroupedByDay(tracks, false).map((t) => t.id)).toEqual([3, 1, 2]);
  });

  it("does not mutate the input array", () => {
    const tracks = [
      makeTrack(1, { Album: "A", "Date Added": localDate(2026, 12, 10, 10, 0) }),
      makeTrack(2, { Album: "B", "Date Added": localDate(2026, 12, 10, 12, 0) }),
    ];
    const snapshot = tracks.slice();
    sortTracksByDateAddedGroupedByDay(tracks, true);
    expect(tracks).toEqual(snapshot);
  });
});
