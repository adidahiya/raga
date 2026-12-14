import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { TrackTagPatch } from "@adahiya/raga-types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { addTracksToPlaylist, createPlaylist } from "../playlists/playlistOperations.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import {
  flushDirtyTagsForVolumes,
  relinkTrackFile,
  removeTracksFromLibrary,
  restoreTracksToLibrary,
  updateTrackTags,
} from "./tagService.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "raga-tags-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("tagService & tombstones", () => {
  it("queues offline tag edits as tags_dirty = 1 and flushes full Raga tag set on volume reconnect", async () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          title, artist, genre, bpm, rating, date_added, date_modified
        ) VALUES (1, '0000000000000001', '/Volumes/DJ_SSD/Cut.aiff', '/volumes/dj_ssd/cut.aiff',
                  '/Volumes/DJ_SSD', 'aiff', 'Original', 'Artist', 'House', 124, 60, ?, ?)`,
      )
      .run(now, now);

    let ssdOnline = false;
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: (v) => (v === "/" ? true : ssdOnline),
      pollIntervalMs: 0,
    });

    const writtenCalls: { filePath: string; patch: TrackTagPatch }[] = [];
    const fileTagWriter = vi.fn((filePath: string, patch: TrackTagPatch) => {
      writtenCalls.push({ filePath, patch });
    });

    // Offline edit updates SQLite immediately and marks tags_dirty = 1 without writing disk
    const res1 = await updateTrackTags(store, volumeStatus, {
      trackIds: [1],
      patch: { genre: "Deep House, Minimal", rating: 100, comments: "Peak opener" },
      fileTagWriter,
    });
    expect(res1.errors).toEqual([]);
    expect(writtenCalls).toHaveLength(0);

    const rowAfterOffline = store.getTrackRowById(1)!;
    expect(rowAfterOffline.tags_dirty).toBe(1);
    expect(rowAfterOffline.genre).toBe("Deep House, Minimal");
    expect(rowAfterOffline.rating).toBe(100);
    expect(rowAfterOffline.comments).toBe("Peak opener");
    expect(store.getDirtyTagCount()).toBe(1);

    // Reconnect SSD and flush dirty tags
    ssdOnline = true;
    volumeStatus.refreshNow(false);

    const flushRes = await flushDirtyTagsForVolumes(store, volumeStatus, ["/Volumes/DJ_SSD"], {
      fileTagWriter,
    });
    expect(flushRes.flushedCount).toBe(1);
    expect(flushRes.errors).toEqual([]);
    expect(writtenCalls).toHaveLength(1);
    expect(writtenCalls[0].patch).toMatchObject({
      title: "Original",
      artist: "Artist",
      genre: "Deep House, Minimal",
      rating: 100,
      comments: "Peak opener",
    });
    expect(store.getTrackRowById(1)!.tags_dirty).toBe(0);
    expect(store.getDirtyTagCount()).toBe(0);

    store.close();
  });

  it("tombstones tracks without deleting disk files and restores them without restoring playlist memberships", async () => {
    const dir = makeTempDir();
    const audioPath = path.join(dir, "keep-me.mp3");
    writeFileSync(audioPath, "AUDIO");

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, swinsian_location_url,
          format, title, tags_dirty, date_added, date_modified
        ) VALUES (1, '0000000000000001', ?, ?, '/', 'file:///old.mp3', 'mp3', 'Keep Me', 1, ?, ?)`,
      )
      .run(audioPath, audioPath.toLowerCase(), now, now);

    const { playlistId } = createPlaylist(store, { name: "Crate", kind: "manual" });
    addTracksToPlaylist(store, playlistId, [1]);

    // Remove from library tombstones row, strips playlist membership, keeps file on disk
    const removed = removeTracksFromLibrary(store, [1]);
    expect(removed.removedCount).toBe(1);
    expect(existsSync(audioPath)).toBe(true);
    expect(store.getAllActiveTracks()).toHaveLength(0);
    expect(store.getRemovedTracks()).toHaveLength(1);
    expect(store.getAllPlaylists()[0].trackIds).toEqual([]);

    // Restore brings track back to active library without re-adding to playlist
    const restored = restoreTracksToLibrary(store, [1]);
    expect(restored.restoredCount).toBe(1);
    expect(store.getAllActiveTracks()).toHaveLength(1);
    expect(store.getRemovedTracks()).toHaveLength(0);
    expect(store.getAllPlaylists()[0].trackIds).toEqual([]);

    // Relink clears swinsian_location_url and immediately flushes tags_dirty
    const newPath = path.join(dir, "relinked.mp3");
    writeFileSync(newPath, "AUDIO2");
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: () => true,
      pollIntervalMs: 0,
    });
    const fileTagWriter = vi.fn();
    await relinkTrackFile(store, volumeStatus, {
      trackId: 1,
      newFilepath: newPath,
      fileTagWriter,
    });
    expect(fileTagWriter).toHaveBeenCalledTimes(1);
    expect(store.getTrackRowById(1)!.swinsian_location_url).toBeNull();
    expect(store.getTrackRowById(1)!.tags_dirty).toBe(0);

    store.close();
  });

  it("keeps ratings DB-only for FLAC and M4A without calling fileTagWriter or setting tags_dirty", async () => {
    const dir = makeTempDir();
    const flacPath = path.join(dir, "track.flac");
    const m4aPath = path.join(dir, "track.m4a");
    writeFileSync(flacPath, "FLAC");
    writeFileSync(m4aPath, "M4A");

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format, title, rating, date_added, date_modified
        ) VALUES (1, '0000000000000001', ?, ?, '/', 'flac', 'Flac Track', 0, ?, ?)`,
      )
      .run(flacPath, flacPath.toLowerCase(), now, now);
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format, title, rating, date_added, date_modified
        ) VALUES (2, '0000000000000002', ?, ?, '/', 'm4a', 'M4A Track', 0, ?, ?)`,
      )
      .run(m4aPath, m4aPath.toLowerCase(), now, now);

    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: () => true,
      pollIntervalMs: 0,
    });
    const fileTagWriter = vi.fn();

    // Rating-only edit on FLAC/M4A: DB updated, writer NOT called, tags_dirty stays 0
    await updateTrackTags(store, volumeStatus, {
      trackIds: [1, 2],
      patch: { rating: 80 },
      fileTagWriter,
    });
    expect(fileTagWriter).not.toHaveBeenCalled();
    expect(store.getTrackRowById(1)!.rating).toBe(80);
    expect(store.getTrackRowById(1)!.tags_dirty).toBe(0);
    expect(store.getTrackRowById(2)!.rating).toBe(80);
    expect(store.getTrackRowById(2)!.tags_dirty).toBe(0);

    // Mixed genre + rating edit on FLAC: writer called with genre ONLY (no rating)
    await updateTrackTags(store, volumeStatus, {
      trackIds: [1],
      patch: { genre: "Techno", rating: 100 },
      fileTagWriter,
    });
    expect(fileTagWriter).toHaveBeenCalledTimes(1);
    expect(fileTagWriter).toHaveBeenCalledWith(flacPath, { genre: "Techno" }, undefined);
    expect(store.getTrackRowById(1)!.rating).toBe(100);

    store.close();
  });
});
