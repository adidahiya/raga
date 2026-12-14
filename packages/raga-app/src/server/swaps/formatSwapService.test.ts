import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { addTracksToPlaylist, createPlaylist } from "../playlists/playlistOperations.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import { addWatchedFolder } from "../watcher/reconcileScope.js";
import { reconcileScope } from "../watcher/reconcileScope.js";
import { applyFormatSwaps, getFormatSwapCandidates } from "./formatSwapService.js";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d !== undefined) {
      rmSync(d, { recursive: true, force: true });
    }
  }
});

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

  it("handles oldFileAction trash and keep without re-ingesting old files on reconcile, and skips missing targets", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "raga-swap-test-"));
    tempDirs.push(dir);
    const flacA = path.join(dir, "track-a.flac");
    const aiffA = path.join(dir, "track-a.aiff");
    const flacB = path.join(dir, "track-b.flac");
    const aiffB = path.join(dir, "track-b.aiff");
    writeFileSync(flacA, "FLAC_A");
    writeFileSync(aiffA, "AIFF_A");
    writeFileSync(flacB, "FLAC_B");
    writeFileSync(aiffB, "AIFF_B");

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    store.setFlaggedFormats(["flac"]);
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: () => true,
      pollIntervalMs: 0,
    });
    addWatchedFolder(store, { folderPath: dir });

    const readMetadata = vi.fn().mockImplementation((fp: string) =>
      Promise.resolve({
        title: path.basename(fp, path.extname(fp)),
        artist: "DJ Test",
        album: "",
        albumArtist: "",
        genre: "",
        grouping: "",
        comments: "",
        year: null,
        trackNumber: null,
        bpm: null,
        rating: 0,
        codec: null,
        bitrate: 1411,
        sampleRate: 44100,
        bitDepth: 16,
        durationMs: 180000,
      }),
    );

    await reconcileScope(store, volumeStatus, { readMetadata });
    const rows = store.getAllActiveTracks();
    expect(rows).toHaveLength(4);
    const oldA = rows.find((r) => r.location === flacA)!;
    const newA = rows.find((r) => r.location === aiffA)!;
    const oldB = rows.find((r) => r.location === flacB)!;
    const newB = rows.find((r) => r.location === aiffB)!;

    // Missing target must not be suggested as a candidate
    store.db.prepare("UPDATE tracks SET file_status = 'missing' WHERE id = ?").run(newB.id);
    const candsWithMissing = getFormatSwapCandidates(store);
    expect(candsWithMissing.map((c) => c.newTrackId)).toEqual([newA.id]);
    store.db.prepare("UPDATE tracks SET file_status = 'ok' WHERE id = ?").run(newB.id);

    // 1. Default "trash": moves old file away, reconcile does not re-ingest
    const trashed: string[] = [];
    await applyFormatSwaps(store, volumeStatus, {
      pairs: [{ oldTrackId: oldA.id, newTrackId: newA.id }],
      oldFileAction: "trash",
      fileTagWriter: vi.fn(),
      trashOldFile: (fp) => {
        trashed.push(fp);
        unlinkSync(fp);
      },
    });
    expect(trashed).toEqual([flacA]);
    expect(existsSync(flacA)).toBe(false);

    // 2. "keep": leaves old file on disk and tombstones it so reconcile never re-ingests it
    await applyFormatSwaps(store, volumeStatus, {
      pairs: [{ oldTrackId: oldB.id, newTrackId: newB.id }],
      oldFileAction: "keep",
      fileTagWriter: vi.fn(),
    });
    expect(existsSync(flacB)).toBe(true);
    expect(store.getRemovedTracks().some((t) => t.location === flacB)).toBe(true);

    // Reconciling again must NOT re-ingest either old FLAC file
    const rescan = await reconcileScope(store, volumeStatus, { readMetadata });
    expect(rescan.ingestedCount).toBe(0);
    expect(store.getAllActiveTracks()).toHaveLength(2);

    store.close();
  });
});
