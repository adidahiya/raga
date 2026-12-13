import { describe, expect, it, vi } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { addTracksToPlaylist, createPlaylist } from "../playlists/playlistOperations.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import { applyFormatSwaps, getFormatSwapCandidates } from "./formatSwapService.js";

describe("formatSwapService", () => {
  it("detects flagged-format swap candidates and applies swaps preserving track ID, persistent ID, tags, and playlists", async () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    store.setFlaggedFormats(["flac", "wav"]);
    const now = "2026-12-12T12:00:00.000Z";

    // Old flagged FLAC track with DJ metadata & playlist membership
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, swinsian_location_url,
          format, bitrate, duration_ms, title, artist, album, genre, bpm, rating, comments,
          date_added, date_modified
        ) VALUES (
          10, 'abcdef0123456789', '/Music/Set/Four Tet - Parallel 4.flac',
          '/music/set/four tet - parallel 4.flac', '/', 'file:///Music/Set/Four%20Tet%20-%20Parallel%204.flac',
          'flac', 1000, 240000, 'Parallel 4', 'Four Tet', 'Parallel', 'Deep House', 124.5, 100, 'Peak opener',
          ?, ?
        )`,
      )
      .run(now, now);

    // Newly converted AIFF file in the same directory with same stem
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path,
          format, bitrate, duration_ms, title, artist, album, genre, bpm, rating, comments,
          date_added, date_modified
        ) VALUES (
          20, '9999999999999999', '/Music/Set/Four Tet - Parallel 4.aiff',
          '/music/set/four tet - parallel 4.aiff', '/',
          'aiff', 1411, 240000, 'Parallel 4', 'Four Tet', '', '', NULL, 0, '',
          ?, ?
        )`,
      )
      .run(now, now);

    const { playlistId } = createPlaylist(store, { name: "Rekordbox Main", kind: "manual" });
    addTracksToPlaylist(store, playlistId, [10]);

    // Detect candidate
    const candidates = getFormatSwapCandidates(store);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      oldTrackId: 10,
      newTrackId: 20,
      confidence: "high",
    });

    // Apply Format Swap
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: () => true,
      pollIntervalMs: 0,
    });
    const fileTagWriter = vi.fn();

    const result = await applyFormatSwaps(store, volumeStatus, {
      pairs: [{ oldTrackId: 10, newTrackId: 20 }],
      fileTagWriter,
    });

    expect(result.appliedCount).toBe(1);
    expect(result.updatedTrackIds).toEqual([10]);
    expect(result.removedTrackIds).toEqual([20]);

    // New row deleted, old row updated in-place preserving ID, persistent_id, tags, and playlist membership
    expect(store.getTrackRowById(20)).toBeUndefined();
    const swapped = store.getTrackRowById(10)!;
    expect(swapped.persistent_id).toBe("abcdef0123456789");
    expect(swapped.location).toBe("/Music/Set/Four Tet - Parallel 4.aiff");
    expect(swapped.format).toBe("aiff");
    expect(swapped.bitrate).toBe(1411);
    expect(swapped.swinsian_location_url).toBeNull();
    expect(swapped.rating).toBe(100);
    expect(swapped.bpm).toBe(124.5);
    expect(swapped.comments).toBe("Peak opener");
    expect(swapped.tags_dirty).toBe(0);
    expect(fileTagWriter).toHaveBeenCalledTimes(1);
    expect(store.getAllPlaylists()[0].trackIds).toEqual([10]);

    // Candidate list is now empty
    expect(getFormatSwapCandidates(store)).toHaveLength(0);

    store.close();
  });
});
