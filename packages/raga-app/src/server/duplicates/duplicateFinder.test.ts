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
});
