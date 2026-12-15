import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { TrackTagPatch } from "@adahiya/raga-types";
import { File as TaglibFile, Id3v2FrameIdentifiers, Id3v2Tag, TagTypes } from "node-taglib-sharp";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { addTracksToPlaylist, createPlaylist } from "../playlists/playlistOperations.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import { defaultReadAudioMetadata } from "../watcher/reconcileScope.js";
import {
  flushDirtyTagsForVolumes,
  relinkTrackFile,
  removeTracksFromLibrary,
  restoreTracksToLibrary,
  updateTrackTags,
  writeTrackTagsToDisk,
} from "./tagService.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const MP3_FIXTURE_PATH = path.join(REPO_ROOT, "test-fixtures/audio/synth-pop-4otf.mp3");
const M4A_FIXTURE_PATH = path.join(REPO_ROOT, "test-fixtures/audio/synth-hiphop-stem.m4a");

function readRawId3v2Tbpm(filePath: string): string | undefined {
  const file = TaglibFile.createFromPath(filePath);
  try {
    const id3v2Tag = file.getTag(TagTypes.Id3v2, false);
    if (!(id3v2Tag instanceof Id3v2Tag)) {
      return undefined;
    }
    return id3v2Tag.getTextAsString(Id3v2FrameIdentifiers.TBPM);
  } finally {
    file.dispose();
  }
}

function writeRawId3v2Tbpm(filePath: string, tbpm: string): void {
  const file = TaglibFile.createFromPath(filePath);
  try {
    const id3v2Tag = file.getTag(TagTypes.Id3v2, true);
    if (id3v2Tag instanceof Id3v2Tag) {
      id3v2Tag.setTextFrame(Id3v2FrameIdentifiers.TBPM, tbpm);
    }
    file.save();
  } finally {
    file.dispose();
  }
}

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
  it("queues offline tag edits with per-field dirty tracking and flushes only edited fields on volume reconnect", async () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          title, artist, genre, bpm, rating, date_added, date_modified
        ) VALUES (1, '0000000000000001', '/Volumes/DJ_SSD/Cut.aiff', '/volumes/dj_ssd/cut.aiff',
                  '/Volumes/DJ_SSD', 'aiff', 'Original', 'Artist', 'House', 124.5, 60, ?, ?)`,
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

    // Offline edit updates SQLite immediately and tracks only the edited dirty fields
    const res1 = await updateTrackTags(store, volumeStatus, {
      trackIds: [1],
      patch: { genre: "Deep House, Minimal", rating: 100, comments: "Peak opener" },
      fileTagWriter,
    });
    expect(res1.errors).toEqual([]);
    expect(writtenCalls).toHaveLength(0);

    const rowAfterOffline = store.getTrackRowById(1)!;
    expect(rowAfterOffline.tags_dirty).toBe(1);
    expect(JSON.parse(rowAfterOffline.tags_dirty_fields!)).toEqual(["genre", "comments", "rating"]);
    expect(rowAfterOffline.genre).toBe("Deep House, Minimal");
    expect(rowAfterOffline.rating).toBe(100);
    expect(rowAfterOffline.comments).toBe("Peak opener");
    expect(store.getDirtyTagCount()).toBe(1);

    // Reconnect SSD and flush dirty tags: only the edited fields are written
    ssdOnline = true;
    volumeStatus.refreshNow(false);

    const flushRes = await flushDirtyTagsForVolumes(store, volumeStatus, ["/Volumes/DJ_SSD"], {
      fileTagWriter,
    });
    expect(flushRes.flushedCount).toBe(1);
    expect(flushRes.errors).toEqual([]);
    expect(writtenCalls).toHaveLength(1);
    expect(writtenCalls[0].patch).toEqual({
      genre: "Deep House, Minimal",
      comments: "Peak opener",
      rating: 100,
    });
    expect(store.getTrackRowById(1)!.tags_dirty).toBe(0);
    expect(store.getTrackRowById(1)!.tags_dirty_fields).toBeNull();
    expect(store.getDirtyTagCount()).toBe(0);

    store.close();
  });

  it("falls back to full-row flush for legacy rows where tags_dirty = 1 and tags_dirty_fields IS NULL", async () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          title, artist, genre, bpm, rating, tags_dirty, tags_dirty_fields, date_added, date_modified
        ) VALUES (1, '0000000000000001', '/Volumes/DJ_SSD/Legacy.mp3', '/volumes/dj_ssd/legacy.mp3',
                  '/Volumes/DJ_SSD', 'mp3', 'Legacy Title', 'Legacy Artist', 'Techno', 128, 80, 1, NULL, ?, ?)`,
      )
      .run(now, now);

    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: () => true,
      pollIntervalMs: 0,
    });
    const writtenCalls: { filePath: string; patch: TrackTagPatch }[] = [];
    const fileTagWriter = vi.fn((filePath: string, patch: TrackTagPatch) => {
      writtenCalls.push({ filePath, patch });
    });

    const flushRes = await flushDirtyTagsForVolumes(store, volumeStatus, ["/Volumes/DJ_SSD"], {
      fileTagWriter,
    });
    expect(flushRes.flushedCount).toBe(1);
    expect(flushRes.errors).toEqual([]);
    expect(writtenCalls).toHaveLength(1);
    expect(writtenCalls[0].patch).toMatchObject({
      title: "Legacy Title",
      artist: "Legacy Artist",
      genre: "Techno",
      bpm: 128,
      rating: 80,
    });
    expect(store.getTrackRowById(1)!.tags_dirty).toBe(0);
    expect(store.getTrackRowById(1)!.tags_dirty_fields).toBeNull();

    store.close();
  });

  it("flushes only tracked dirty fields plus current patch on an online edit to a dirty row", async () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          title, artist, genre, bpm, date_added, date_modified
        ) VALUES (1, '0000000000000001', '/Volumes/DJ_SSD/Track.mp3', '/volumes/dj_ssd/track.mp3',
                  '/Volumes/DJ_SSD', 'mp3', 'Original Title', 'Original Artist', 'House', 124.5, ?, ?)`,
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

    await updateTrackTags(store, volumeStatus, {
      trackIds: [1],
      patch: { genre: "Electro" },
      fileTagWriter,
    });
    expect(writtenCalls).toHaveLength(0);

    // Come online and edit comments directly via updateTrackTags
    ssdOnline = true;
    volumeStatus.refreshNow(false);

    const res = await updateTrackTags(store, volumeStatus, {
      trackIds: [1],
      patch: { comments: "Warmup" },
      fileTagWriter,
    });
    expect(res.errors).toEqual([]);
    expect(writtenCalls).toHaveLength(1);
    expect(writtenCalls[0].patch).toEqual({
      genre: "Electro",
      comments: "Warmup",
    });
    expect(store.getTrackRowById(1)!.tags_dirty).toBe(0);
    expect(store.getTrackRowById(1)!.tags_dirty_fields).toBeNull();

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

  it("preserves fractional TBPM on disk when flushing an offline genre-only edit on a real MP3", async () => {
    const dir = makeTempDir();
    const mp3Path = path.join(dir, "fractional-bpm.mp3");
    copyFileSync(MP3_FIXTURE_PATH, mp3Path);
    writeRawId3v2Tbpm(mp3Path, "124.5");
    expect(readRawId3v2Tbpm(mp3Path)).toBe("124.5");

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    const externalVolume = "/Volumes/DJ_SSD";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          title, artist, genre, bpm, date_added, date_modified
        ) VALUES (1, '0000000000000001', ?, ?, ?, 'mp3', 'Synth Pop', 'Test Artist', 'House', 124.5, ?, ?)`,
      )
      .run(mp3Path, mp3Path.toLowerCase(), externalVolume, now, now);

    let volumeOnline = false;
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: (v) => (v === externalVolume ? volumeOnline : true),
      pollIntervalMs: 0,
    });

    // Offline genre-only edit
    const editRes = await updateTrackTags(store, volumeStatus, {
      trackIds: [1],
      patch: { genre: "Deep House" },
    });
    expect(editRes.errors).toEqual([]);
    expect(store.getTrackRowById(1)!.tags_dirty).toBe(1);
    expect(JSON.parse(store.getTrackRowById(1)!.tags_dirty_fields!)).toEqual(["genre"]);

    // Reconnect volume and flush using real writeTrackTagsToDisk (no mock)
    volumeOnline = true;
    volumeStatus.refreshNow(false);

    const flushRes = await flushDirtyTagsForVolumes(store, volumeStatus, [externalVolume]);
    expect(flushRes.flushedCount).toBe(1);
    expect(flushRes.errors).toEqual([]);
    expect(store.getTrackRowById(1)!.tags_dirty).toBe(0);
    expect(store.getTrackRowById(1)!.tags_dirty_fields).toBeNull();

    // Independently read back tags from disk
    expect(readRawId3v2Tbpm(mp3Path)).toBe("124.5");
    const diskMeta = await defaultReadAudioMetadata(mp3Path);
    expect(diskMeta.genre).toBe("Deep House");
    expect(diskMeta.bpm).toBe(124.5);

    store.close();
  });

  it("flushes chained offline edits together on reconnect while leaving untouched tags intact on disk", async () => {
    const dir = makeTempDir();
    const mp3Path = path.join(dir, "chained-offline.mp3");
    copyFileSync(MP3_FIXTURE_PATH, mp3Path);
    writeRawId3v2Tbpm(mp3Path, "124.5");

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    const externalVolume = "/Volumes/DJ_SSD";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          title, artist, genre, comments, bpm, date_added, date_modified
        ) VALUES (1, '0000000000000001', ?, ?, ?, 'mp3', 'Synth Pop', 'Test Artist', 'House', '', 124.5, ?, ?)`,
      )
      .run(mp3Path, mp3Path.toLowerCase(), externalVolume, now, now);

    let volumeOnline = false;
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: (v) => (v === externalVolume ? volumeOnline : true),
      pollIntervalMs: 0,
    });

    // Chained offline edits: genre, then comments, then genre again (deduplicated)
    await updateTrackTags(store, volumeStatus, {
      trackIds: [1],
      patch: { genre: "Minimal" },
    });
    await updateTrackTags(store, volumeStatus, {
      trackIds: [1],
      patch: { comments: "Late night roller" },
    });
    await updateTrackTags(store, volumeStatus, {
      trackIds: [1],
      patch: { genre: "Minimal, Dub Techno" },
    });

    const dirtyRow = store.getTrackRowById(1)!;
    expect(dirtyRow.tags_dirty).toBe(1);
    expect(JSON.parse(dirtyRow.tags_dirty_fields!)).toEqual(["genre", "comments"]);

    // Reconnect and flush with real writeTrackTagsToDisk
    volumeOnline = true;
    volumeStatus.refreshNow(false);

    const flushRes = await flushDirtyTagsForVolumes(store, volumeStatus, [externalVolume]);
    expect(flushRes.flushedCount).toBe(1);
    expect(flushRes.errors).toEqual([]);
    expect(store.getTrackRowById(1)!.tags_dirty).toBe(0);
    expect(store.getTrackRowById(1)!.tags_dirty_fields).toBeNull();

    expect(readRawId3v2Tbpm(mp3Path)).toBe("124.5");
    const diskMeta = await defaultReadAudioMetadata(mp3Path);
    expect(diskMeta.genre).toBe("Minimal, Dub Techno");
    expect(diskMeta.comments).toBe("Late night roller");
    expect(diskMeta.bpm).toBe(124.5);

    store.close();
  });

  it("round-trips direct fractional, integer, and cleared BPM edits on MP3 and rounds integer BPM on M4A", async () => {
    const dir = makeTempDir();
    const mp3Path = path.join(dir, "direct-bpm.mp3");
    const m4aPath = path.join(dir, "direct-bpm.m4a");
    copyFileSync(MP3_FIXTURE_PATH, mp3Path);
    copyFileSync(M4A_FIXTURE_PATH, m4aPath);

    // Fractional BPM on MP3 preserves exact decimal string in TBPM
    writeTrackTagsToDisk(mp3Path, { bpm: 124.5 });
    expect(readRawId3v2Tbpm(mp3Path)).toBe("124.5");
    expect((await defaultReadAudioMetadata(mp3Path)).bpm).toBe(124.5);

    // Whole-number BPM on MP3 writes clean integer string
    writeTrackTagsToDisk(mp3Path, { bpm: 128 });
    expect(readRawId3v2Tbpm(mp3Path)).toBe("128");
    expect((await defaultReadAudioMetadata(mp3Path)).bpm).toBe(128);

    // Null BPM on MP3 removes TBPM frame
    writeTrackTagsToDisk(mp3Path, { bpm: null });
    expect(readRawId3v2Tbpm(mp3Path)).toBeUndefined();
    expect((await defaultReadAudioMetadata(mp3Path)).bpm).toBeNull();

    // MP4 tmpo atom is integer-only, so fractional BPM rounds cleanly
    writeTrackTagsToDisk(m4aPath, { bpm: 124.5 });
    expect((await defaultReadAudioMetadata(m4aPath)).bpm).toBe(125);
  });
});
