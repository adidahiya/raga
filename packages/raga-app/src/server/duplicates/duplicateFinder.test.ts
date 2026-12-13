import { normalizeSearchText } from "@adahiya/raga-lib";
import { describe, expect, it } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { addTracksToPlaylist, createPlaylist } from "../playlists/playlistOperations.js";
import { mergeDuplicates, scanDuplicates } from "./duplicateFinder.js";

describe("duplicateFinder", () => {
  it("detects duplicate groups, recommends highest-quality keeper, and merges playlists/ratings/plays while tombstoning discards", () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";

    const insert = store.db.prepare(
      `INSERT INTO tracks (
        id, persistent_id, location, location_key, volume_path, format, bitrate, duration_ms,
        title, artist, rating, play_count, date_added, date_modified, norm_title, norm_artist
      ) VALUES (?, ?, ?, ?, '/', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    // Lower-quality MP3 (id 10) with higher rating + playlist membership
    insert.run(
      10,
      "aaaaaaaaaaaaaaaa",
      "/Music/Four Tet - Parallel 4.mp3",
      "/music/four tet - parallel 4.mp3",
      "mp3",
      320,
      240_000,
      "Parallel 4",
      "Four Tet",
      100,
      7,
      now,
      now,
      normalizeSearchText("Parallel 4"),
      normalizeSearchText("Four Tet"),
    );

    // Higher-quality AIFF (id 11) with lower rating
    insert.run(
      11,
      "bbbbbbbbbbbbbbbb",
      "/Music/Four Tet - Parallel 4.aiff",
      "/music/four tet - parallel 4.aiff",
      "aiff",
      1411,
      240_500,
      "Parallel 4",
      "Four Tet",
      60,
      3,
      now,
      now,
      normalizeSearchText("Parallel 4"),
      normalizeSearchText("Four Tet"),
    );

    // Distinct track (not a duplicate)
    insert.run(
      12,
      "cccccccccccccccc",
      "/Music/Burial - Archangel.mp3",
      "/music/burial - archangel.mp3",
      "mp3",
      320,
      238_000,
      "Archangel",
      "Burial",
      80,
      2,
      now,
      now,
      normalizeSearchText("Archangel"),
      normalizeSearchText("Burial"),
    );

    const { playlistId: pl1 } = createPlaylist(store, { name: "Club Set", kind: "manual" });
    addTracksToPlaylist(store, pl1, [10]);

    const groups = scanDuplicates(store);
    expect(groups).toHaveLength(1);
    expect(groups[0].recommendedKeepTrackId).toBe(11);
    expect(groups[0].trackIds).toEqual([11, 10]);

    // Merge into AIFF keeper (11), dropping MP3 (10)
    const merged = mergeDuplicates(store, { keepTrackId: 11, dropTrackIds: [10] });
    expect(merged.tombstonedTrackIds).toEqual([10]);
    expect(merged.droppedFilePaths).toEqual(["/Music/Four Tet - Parallel 4.mp3"]);
    expect(merged.affectedPlaylistIds).toEqual([pl1]);

    // Keeper preserves max rating (100), summed play_count (10), and inherited playlist membership
    const keeper = store.getTrackRowById(11)!;
    expect(keeper.rating).toBe(100);
    expect(keeper.play_count).toBe(10);
    expect(store.getAllPlaylists()[0].trackIds).toEqual([11]);

    // Discarded track is tombstoned (excluded = 1), NOT deleted from DB
    expect(store.getTrackRowById(10)!.excluded).toBe(1);

    // No duplicate groups remain
    expect(scanDuplicates(store)).toHaveLength(0);

    store.close();
  });

  it("matches diacritic/case variants within duration tolerance, ignores >5s mismatches, and deduplicates shared playlists on merge", () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    const insert = store.db.prepare(
      `INSERT INTO tracks (
        id, persistent_id, location, location_key, volume_path, format, bitrate, duration_ms,
        title, artist, rating, play_count, date_added, date_modified, norm_title, norm_artist
      ) VALUES (?, ?, ?, ?, '/', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    // Same track with accented title vs ASCII title within 2s duration tolerance
    insert.run(
      20,
      "2000000000000000",
      "/Music/Cafe.flac",
      "/music/cafe.flac",
      "flac",
      1000,
      300_000,
      "Café del Mar",
      "Energy 52",
      80,
      4,
      now,
      now,
      normalizeSearchText("Café del Mar"),
      normalizeSearchText("Energy 52"),
    );
    insert.run(
      21,
      "2100000000000000",
      "/Music/Cafe.mp3",
      "/music/cafe.mp3",
      "mp3",
      320,
      301_500,
      "cafe del mar",
      "ENERGY 52",
      60,
      2,
      now,
      now,
      normalizeSearchText("cafe del mar"),
      normalizeSearchText("ENERGY 52"),
    );
    // Extended mix (> 5s longer) should NOT be grouped as a duplicate
    insert.run(
      22,
      "2200000000000000",
      "/Music/CafeExtended.mp3",
      "/music/cafeextended.mp3",
      "mp3",
      320,
      420_000,
      "Café del Mar",
      "Energy 52",
      60,
      1,
      now,
      now,
      normalizeSearchText("Café del Mar"),
      normalizeSearchText("Energy 52"),
    );

    const { playlistId: sharedPl } = createPlaylist(store, { name: "Shared Set", kind: "manual" });
    addTracksToPlaylist(store, sharedPl, [20, 21]);

    const groups = scanDuplicates(store);
    expect(groups).toHaveLength(1);
    expect(groups[0].trackIds).toEqual([20, 21]);
    expect(groups[0].recommendedKeepTrackId).toBe(20);

    // Merging when both tracks are already in Shared Set must not create duplicate playlist entries
    mergeDuplicates(store, { keepTrackId: 20, dropTrackIds: [21] });
    expect(store.getAllPlaylists()[0].trackIds).toEqual([20]);
    expect(store.getTrackRowById(21)!.excluded).toBe(1);

    store.close();
  });
});
