import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { addTracksToPlaylist, createPlaylist } from "../playlists/playlistOperations.js";
import { removeTracksFromLibrary } from "../tags/tagService.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import { addWatchedFolder, type ParsedAudioMetadata, reconcileScope } from "./reconcileScope.js";
import { WatcherManager } from "./watcherManager.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "raga-watcher-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeMeta(overrides: Partial<ParsedAudioMetadata> = {}): ParsedAudioMetadata {
  return {
    title: "Track Title",
    artist: "Artist",
    album: "Album",
    albumArtist: "Artist",
    genre: "House",
    grouping: "",
    comments: "",
    year: 2026,
    trackNumber: 1,
    bpm: 124.5,
    rating: 80,
    codec: "MP3",
    bitrate: 320,
    sampleRate: 44100,
    bitDepth: null,
    durationMs: 240_000,
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("reconcileScope (Phase 3 watcher & safety gates)", () => {
  it("preserves tombstone non-reingest, moved-tombstone inode tracking, re-read source-of-truth, and decimal BPM", async () => {
    const dir = makeTempDir();
    const file1 = path.join(dir, "cut1.mp3");
    const file2 = path.join(dir, "cut2.mp3");
    writeFileSync(file1, "AUDIO1");
    writeFileSync(file2, "AUDIO2");

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    addWatchedFolder(store, { folderPath: dir, label: "Music" });
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: () => true,
      pollIntervalMs: 0,
    });

    let diskTitleForFile2 = "Initial Disk Title";
    const readMetadata = vi.fn((fp: string) => {
      if (fp === file1) {
        return Promise.resolve(makeMeta({ title: "Cut 1", bpm: 124.5 }));
      }
      return Promise.resolve(makeMeta({ title: diskTitleForFile2, bpm: 126.75 }));
    });

    // Initial scan ingests both tracks with decimal BPMs
    const scan1 = await reconcileScope(store, volumeStatus, { readMetadata });
    expect(scan1.ingestedCount).toBe(2);

    const tracks = store.getAllActiveTracks();
    const track1 = tracks.find((t) => t.location === file1)!;
    const track2 = tracks.find((t) => t.location === file2)!;
    expect(track1.bpm).toBe(124.5);
    expect(track2.bpm).toBe(126.75);

    // Tombstone track 1 -> rescan MUST NOT re-ingest it
    removeTracksFromLibrary(store, [track1.id]);
    const scan2 = await reconcileScope(store, volumeStatus, { readMetadata });
    expect(scan2.ingestedCount).toBe(0);
    expect(store.getAllActiveTracks().map((t) => t.id)).toEqual([track2.id]);
    expect(store.getRemovedTracks().map((t) => t.id)).toEqual([track1.id]);

    // Move tombstoned file1 on disk (same inode) -> stays excluded = 1 with updated location
    const movedFile1 = path.join(dir, "cut1-renamed.mp3");
    renameSync(file1, movedFile1);
    const scan3 = await reconcileScope(store, volumeStatus, { readMetadata });
    expect(scan3.movedCount).toBe(1);
    expect(store.getAllActiveTracks().map((t) => t.id)).toEqual([track2.id]);
    expect(store.getTrackRowById(track1.id)!.excluded).toBe(1);
    expect(store.getTrackRowById(track1.id)!.location).toBe(movedFile1);

    // Source-of-truth: when tags_dirty = 0 and mtime changes, disk re-read wins
    diskTitleForFile2 = "Updated On Disk";
    const future = new Date(Date.now() + 10_000);
    utimesSync(file2, future, future);
    await reconcileScope(store, volumeStatus, { readMetadata });
    expect(store.getTrackRowById(track2.id)!.title).toBe("Updated On Disk");

    // When tags_dirty = 1, Raga flushes first and does NOT overwrite with stale disk tags
    store.db
      .prepare("UPDATE tracks SET title = 'Raga Offline Edit', tags_dirty = 1 WHERE id = ?")
      .run(track2.id);
    const fileTagWriter = vi.fn();
    await reconcileScope(store, volumeStatus, { readMetadata, fileTagWriter });
    expect(fileTagWriter).toHaveBeenCalledTimes(1);
    expect(store.getTrackRowById(track2.id)!.title).toBe("Raga Offline Edit");
    expect(store.getTrackRowById(track2.id)!.tags_dirty).toBe(0);

    store.close();
  });

  it("enforces offline safety, circuit-breaker override, and cross-folder volume-scoped inode rename", async () => {
    const root = makeTempDir();
    const folderA = path.join(root, "FolderA");
    const folderB = path.join(root, "FolderB");
    mkdirSync(folderA, { recursive: true });
    mkdirSync(folderB, { recursive: true });

    const filesInA: string[] = [];
    for (let i = 1; i <= 4; i++) {
      const fp = path.join(folderA, `track-${String(i)}.mp3`);
      writeFileSync(fp, `AUDIO-${String(i)}`);
      filesInA.push(fp);
    }

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const { folderId: folderAId } = addWatchedFolder(store, { folderPath: folderA, label: "A" });
    const { folderId: folderBId } = addWatchedFolder(store, { folderPath: folderB, label: "B" });

    let isOnline = true;
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: () => isOnline,
      pollIntervalMs: 0,
    });

    const readMetadata = vi.fn((fp: string) =>
      Promise.resolve(makeMeta({ title: path.basename(fp, ".mp3") })),
    );

    await reconcileScope(store, volumeStatus, { readMetadata });
    const track1 = store.getAllActiveTracks().find((t) => t.location === filesInA[0])!;
    const { playlistId } = createPlaylist(store, { name: "DJ Crate", kind: "manual" });
    addTracksToPlaylist(store, playlistId, [track1.id]);

    // 1. Cross-folder same-volume inode rename: move track-1.mp3 from FolderA -> FolderB
    const movedToB = path.join(folderB, "track-1-moved.mp3");
    renameSync(filesInA[0], movedToB);
    const moveScan = await reconcileScope(store, volumeStatus, { readMetadata });
    expect(moveScan.movedCount).toBe(1);
    const movedRow = store.getTrackRowById(track1.id)!;
    expect(movedRow.location).toBe(movedToB);
    expect(movedRow.watched_folder_id).toBe(folderBId);
    expect(store.getAllPlaylists()[0].trackIds).toEqual([track1.id]);

    // 2. Offline safety: when volume is offline, reconciliation skips and NEVER marks tracks missing
    isOnline = false;
    volumeStatus.refreshNow(false);
    const offlineScan = await reconcileScope(store, volumeStatus, { readMetadata });
    expect(offlineScan.skippedOfflineFolderIds.sort((a, b) => a - b)).toEqual(
      [folderAId, folderBId].sort((a, b) => a - b),
    );
    expect(offlineScan.markedMissingCount).toBe(0);
    expect(store.getAllActiveTracks().every((t) => t.fileStatus === "ok")).toBe(true);

    // 3. Circuit breaker: bring online and delete >= 50% of FolderA's remaining 3 tracks (delete 2 of 3)
    isOnline = true;
    volumeStatus.refreshNow(false);
    unlinkSync(filesInA[1]);
    unlinkSync(filesInA[2]);

    const trippedScan = await reconcileScope(store, volumeStatus, {
      readMetadata,
      circuitBreakerMinTracks: 3,
    });
    expect(trippedScan.circuitBreakerTrippedFolderIds).toEqual([folderAId]);
    expect(trippedScan.markedMissingCount).toBe(0);

    // 4. Bypass circuit breaker explicitly marks vanished files missing
    const bypassedScan = await reconcileScope(store, volumeStatus, {
      readMetadata,
      circuitBreakerMinTracks: 3,
      bypassCircuitBreaker: true,
    });
    expect(bypassedScan.circuitBreakerTrippedFolderIds).toEqual([]);
    expect(bypassedScan.markedMissingCount).toBe(2);

    store.close();
  });

  it("reconciles all folders on the same volume together via WatcherManager and guards mid-scan volume unplug", async () => {
    const rootDir = makeTempDir();
    const folderA = path.join(rootDir, "folder-a");
    const folderB = path.join(rootDir, "folder-b");
    mkdirSync(folderA, { recursive: true });
    mkdirSync(folderB, { recursive: true });

    const trackInA = path.join(folderA, "move-me.mp3");
    writeFileSync(trackInA, "AUDIO");

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    let online = true;
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: () => online,
      pollIntervalMs: 0,
    });

    addWatchedFolder(store, { folderPath: folderA });
    addWatchedFolder(store, { folderPath: folderB });
    const readMetadata = () => Promise.resolve(makeMeta());

    const manager = new WatcherManager({
      store,
      volumeStatus,
      debounceMs: 10,
      readMetadata,
    });

    await manager.enqueueReconcileForVolumes(["/"]);
    const initial = store.getAllActiveTracks();
    expect(initial).toHaveLength(1);
    const originalId = initial[0].id;

    // Cross-folder same-volume move reconciled via volume-scoped queue preserves track ID
    const trackInB = path.join(folderB, "move-me.mp3");
    renameSync(trackInA, trackInB);
    await manager.enqueueReconcileForVolumes(["/"]);
    const afterMove = store.getAllActiveTracks();
    expect(afterMove).toHaveLength(1);
    expect(afterMove[0].id).toBe(originalId);
    expect(afterMove[0].location).toBe(trackInB);

    // Mid-scan volume disconnect: volume goes offline before Step 5 -> track is NOT marked missing
    unlinkSync(trackInB);
    const midScanResult = await reconcileScope(store, volumeStatus, {
      readMetadata,
      onProgress: (p) => {
        if (p.phase === "walking") {
          online = false;
          volumeStatus.refreshNow(false);
        }
      },
    });
    expect(midScanResult.markedMissingCount).toBe(0);
    expect(store.getTrackRowById(originalId)!.file_status).toBe("ok");

    manager.stopAll();
    store.close();
  });
});
