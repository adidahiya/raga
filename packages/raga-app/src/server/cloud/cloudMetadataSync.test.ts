import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CLOUD_SYNC_CONFIG_KEYS } from "../db/cloudSyncRepository.js";
import { NativeLibraryStore } from "../db/libraryStore.js";
import { mergeDuplicates } from "../duplicates/duplicateFinder.js";
import {
  addTracksToPlaylist,
  createPlaylist,
  deletePlaylist,
  removeTracksFromPlaylist,
  reorderPlaylistTracks,
  updatePlaylist,
} from "../playlists/playlistOperations.js";
import {
  removeTracksFromLibrary,
  restoreTracksToLibrary,
  updateTrackTags,
} from "../tags/tagService.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import {
  addWatchedFolder,
  reconcileScope,
  removeWatchedFolder,
} from "../watcher/reconcileScope.js";
import { syncMetadataToCloud } from "./cloudMetadataSync.js";
import { CloudSyncClient, type FetchLike } from "./cloudSyncClient.js";

function hexId(n: number): string {
  return n.toString(16).padStart(16, "0");
}

function createOnlineVolumeMonitor(store: NativeLibraryStore): VolumeStatusMonitor {
  return new VolumeStatusMonitor({ store });
}

describe("Cloud Sync Desktop Outbox & Batched Reconcile", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("applies Migration v4 and records transactional outbox mutations across track, playlist, duplicate merge, and watched folder removal", async () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    expect(store.schemaVersion).toBe(4);
    const volumeStatus = createOnlineVolumeMonitor(store);

    const t1Id = store.tracks.insertDiscoveredTrack({
      persistentId: hexId(1),
      location: "/music/t1.flac",
      locationKey: "/music/t1.flac",
      volumePath: "/",
      watchedFolderId: null,
      fileSize: 1000,
      fileMtimeMs: 1700000000000,
      fileIno: "1",
      format: "flac",
      codec: "flac",
      bitrate: 1000,
      sampleRate: 44100,
      bitDepth: 16,
      durationMs: 300000,
      title: "Track 1",
      artist: "Artist 1",
      album: "Album 1",
      albumArtist: "Artist 1",
      genre: "House",
      grouping: "",
      comments: "",
      year: 2026,
      trackNumber: 1,
      bpm: 124,
      rating: 40,
      dateAdded: "2027-01-01T00:00:00.000Z",
      dateModified: "2027-01-01T00:00:00.000Z",
    });

    const t2Id = store.tracks.insertDiscoveredTrack({
      persistentId: hexId(2),
      location: "/music/t2.mp3",
      locationKey: "/music/t2.mp3",
      volumePath: "/",
      watchedFolderId: null,
      fileSize: 500,
      fileMtimeMs: 1700000000000,
      fileIno: "2",
      format: "mp3",
      codec: "mp3",
      bitrate: 320,
      sampleRate: 44100,
      bitDepth: null,
      durationMs: 300000,
      title: "Track 1",
      artist: "Artist 1",
      album: "Album 1",
      albumArtist: "Artist 1",
      genre: "House",
      grouping: "",
      comments: "",
      year: 2026,
      trackNumber: 1,
      bpm: 124,
      rating: 80,
      dateAdded: "2027-01-01T00:00:00.000Z",
      dateModified: "2027-01-01T00:00:00.000Z",
    });

    store.tracks.updateStats({
      id: t2Id,
      rating: 80,
      playCount: 4,
      dateModified: "2027-01-01T00:00:00.000Z",
    });

    // Tag edit -> track_patch
    await updateTrackTags(store, volumeStatus, {
      trackIds: [t1Id],
      patch: { comments: "Warmup gem" },
      fileTagWriter: () => {
        // noop mock writer
      },
    });

    // Playlist CRUD
    const { playlistId } = createPlaylist(store, { name: "Crate 1", kind: "manual" });
    updatePlaylist(store, { playlistId, name: "Crate 1 Renamed" });
    addTracksToPlaylist(store, playlistId, [t1Id, t2Id]);
    reorderPlaylistTracks(store, playlistId, [t2Id, t1Id]);
    removeTracksFromPlaylist(store, playlistId, [t1Id]);

    // Merge duplicates: t2 -> t1 (copies playlist membership, merges rating 80, sums +4 plays, excludes t2)
    mergeDuplicates(store, { keepTrackId: t1Id, dropTrackIds: [t2Id] });

    // Simulate t2 had synced audio state, then restore -> must enqueue track_restore AND reset status='pending'
    store.cloudSync.upsertAudioState({
      trackPersistentId: hexId(2),
      status: "synced",
      sourceAudioHash: "abc",
      audioVersion: hexId(99),
      checkedMtimeMs: 1700000000000,
      checkedSize: 500,
      cloudBytes: 1234,
      lastSyncedAt: "2027-01-01T00:00:00.000Z",
      errorMessage: null,
      attempts: 1,
    });
    restoreTracksToLibrary(store, [t2Id]);
    expect(store.cloudSync.getAudioState(hexId(2))?.status).toBe("pending");

    // Remove track from library & delete playlist
    removeTracksFromLibrary(store, [t1Id]);
    deletePlaylist(store, playlistId);

    const outbox = store.cloudSync.listOutboxBatch(50).map((b) => b.item.kind);
    expect(outbox).toEqual([
      "track_patch",
      "playlist_upsert_meta",
      "playlist_upsert_meta",
      "playlist_add_tracks",
      "playlist_reorder_tracks",
      "playlist_remove_tracks",
      "playlist_add_tracks",
      "track_patch",
      "track_play_delta",
      "track_exclude",
      "track_restore",
      "track_exclude",
      "playlist_delete",
    ]);

    store.close();
  });

  it("diffs external-app tag edits in reconcileScope and emits track_exclude on removeWatchedFolder", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "raga-cloud-reconcile-"));
    tempDirs.push(dir);
    const trackPath = path.join(dir, "groove.mp3");
    writeFileSync(trackPath, "fake-mp3-v1");

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const volumeStatus = createOnlineVolumeMonitor(store);
    const { folderId } = addWatchedFolder(store, { folderPath: dir, label: "Test" });

    let externalGenre = "House";
    await reconcileScope(store, volumeStatus, {
      readMetadata: () =>
        Promise.resolve({
          title: "Groove",
          artist: "DJ Test",
          album: "EP",
          albumArtist: "DJ Test",
          genre: externalGenre,
          grouping: "",
          comments: "",
          year: 2026,
          trackNumber: 1,
          bpm: 124,
          rating: 0,
          codec: "mp3",
          bitrate: 320,
          sampleRate: 44100,
          bitDepth: null,
          durationMs: 240000,
        }),
    });

    const afterIngest = store.cloudSync.listOutboxBatch(10);
    expect(afterIngest.map((b) => b.item.kind)).toEqual(["track_ingest"]);
    store.cloudSync.clearOutbox();

    // Simulate external app editing ONLY genre on disk (bump mtime by overwriting file)
    externalGenre = "Deep House";
    // Ensure mtime differs from stored file_mtime_ms
    store.db.prepare("UPDATE tracks SET file_mtime_ms = 1000").run();

    await reconcileScope(store, volumeStatus, {
      readMetadata: () =>
        Promise.resolve({
          title: "Groove",
          artist: "DJ Test",
          album: "EP",
          albumArtist: "DJ Test",
          genre: externalGenre,
          grouping: "",
          comments: "",
          year: 2026,
          trackNumber: 1,
          bpm: 124,
          rating: 0,
          codec: "mp3",
          bitrate: 320,
          sampleRate: 44100,
          bitDepth: null,
          durationMs: 240000,
        }),
    });

    const afterExternalEdit = store.cloudSync.listOutboxBatch(10);
    expect(afterExternalEdit.map((b) => b.item.kind)).toEqual(["track_patch"]);
    if (afterExternalEdit[0]?.item.kind === "track_patch") {
      // Only the changed field (genre) should be patched
      expect(afterExternalEdit[0].item.payload.fields).toEqual({ genre: "Deep House" });
    }
    store.cloudSync.clearOutbox();

    // Removing watched folder with removeTracks: true emits track_exclude
    removeWatchedFolder(store, { folderId, removeTracks: true });
    const afterFolderRemove = store.cloudSync.listOutboxBatch(10);
    expect(afterFolderRemove.map((b) => b.item.kind)).toEqual(["track_exclude"]);

    store.close();
  });

  it("holds back ordinary outbox mutations until batched reconcile/{start,batch,finalize} completes, then flushes outbox in FIFO order", async () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    store.tracks.insertDiscoveredTrack({
      persistentId: hexId(10),
      location: "/music/a.flac",
      locationKey: "/music/a.flac",
      volumePath: "/",
      watchedFolderId: null,
      fileSize: 1000,
      fileMtimeMs: 1700000000000,
      fileIno: "10",
      format: "flac",
      codec: "flac",
      bitrate: 1000,
      sampleRate: 44100,
      bitDepth: 16,
      durationMs: 200000,
      title: "Alpha",
      artist: "A",
      album: "",
      albumArtist: "",
      genre: "House",
      grouping: "",
      comments: "",
      year: 2026,
      trackNumber: 1,
      bpm: 122,
      rating: 0,
      dateAdded: "2027-01-01T00:00:00.000Z",
      dateModified: "2027-01-01T00:00:00.000Z",
    });

    // Queue an ordinary outbox mutation while initial_seed_done is still unset
    store.cloudSync.enqueueMutation("track_patch", hexId(10), { fields: { rating: 80 } });

    const callOrder: string[] = [];
    const fetchImpl: FetchLike = (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url).pathname;
      callOrder.push(pathname);

      if (pathname === "/v1/sync/reconcile/start") {
        return Promise.resolve(
          Response.json({ reconcileId: "rec-1", createdAt: "2027-01-02T00:00:00.000Z" }),
        );
      }
      if (pathname === "/v1/sync/reconcile/batch") {
        return Promise.resolve(
          Response.json({
            reconcileId: "rec-1",
            tracksUpserted: 1,
            playlistsUpserted: 0,
            serverRev: 1,
          }),
        );
      }
      if (pathname === "/v1/sync/reconcile/finalize") {
        return Promise.resolve(
          Response.json({
            reconcileId: "rec-1",
            tracksMatched: 1,
            playlistsMatched: 0,
            tracksMarkedDeleted: 0,
            playlistsMarkedDeleted: 0,
            serverRev: 2,
          }),
        );
      }
      if (pathname === "/v1/sync/mutations") {
        return Promise.resolve(
          Response.json({
            results: [{ mutationId: "x", applied: true, duplicate: false, serverRev: 3 }],
            serverRev: 3,
            serverNow: "2027-01-02T00:00:01.000Z",
          }),
        );
      }
      return Promise.resolve(Response.json({ error: "unexpected" }, { status: 404 }));
    };

    const client = new CloudSyncClient({
      baseUrl: "https://raga-sync.example.workers.dev",
      apiToken: "tok",
      fetchImpl,
    });

    const summary = await syncMetadataToCloud(store, client, { reconcileBatchSize: 50 });
    expect(summary.ranFullReconcile).toBe(true);
    expect(summary.reconciledTracks).toBe(1);
    expect(summary.flushedMutations).toBe(1);
    expect(callOrder).toEqual([
      "/v1/sync/reconcile/start",
      "/v1/sync/reconcile/batch",
      "/v1/sync/reconcile/finalize",
      "/v1/sync/mutations",
    ]);
    expect(store.cloudSync.getConfig(CLOUD_SYNC_CONFIG_KEYS.INITIAL_SEED_DONE)).toBe("1");
    expect(store.cloudSync.getOutboxCount()).toBe(0);

    store.close();
  });
});
