import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { run } from "effection";
import { File as TaglibFile } from "node-taglib-sharp";
import { afterEach, describe, expect, it } from "vitest";

import { startAudioFilesServer } from "../audioFilesServer.js";
import { resolveFfmpegPath } from "../common/ffmpeg.js";
import { truncateMtimeMs } from "../common/fileStats.js";
import { CLOUD_SYNC_CONFIG_KEYS } from "../db/cloudSyncRepository.js";
import { NativeLibraryStore } from "../db/libraryStore.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import { CloudAudioCache } from "./cloudAudioCache.js";
import { uploadPendingCloudMedia } from "./cloudAudioUploader.js";
import { CloudSyncClient, type FetchLike } from "./cloudSyncClient.js";

function hexId(n: number): string {
  return n.toString(16).padStart(16, "0");
}

function generateFlac(outPath: string): void {
  const bin = resolveFfmpegPath();
  if (!bin) {
    throw new Error("ffmpeg not found");
  }
  execFileSync(
    bin,
    [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.4",
      "-c:a",
      "flac",
      outPath,
    ],
    { stdio: "ignore" },
  );
}

describe("CloudAudioUploader & SSD-less AudioFilesServer fallback", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("uploads artwork + AAC audio, fast-skips unchanged files, and skips re-upload on tag-only edits", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "raga-cloud-uploader-"));
    tempDirs.push(dir);
    const artworkDir = path.join(dir, "artwork");
    const audioPath = path.join(dir, "track.flac");
    generateFlac(audioPath);

    const artHash = "0123456789abcdef0123456789abcdef";
    const { mkdirSync } = await import("node:fs");
    mkdirSync(path.join(artworkDir, "thumb"), { recursive: true });
    mkdirSync(path.join(artworkDir, "full"), { recursive: true });
    writeFileSync(path.join(artworkDir, "thumb", `${artHash}.webp`), Buffer.from("webp-thumb"));
    writeFileSync(path.join(artworkDir, "full", `${artHash}.webp`), Buffer.from("webp-full"));

    const stats = statSync(audioPath);
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    store.cloudSync.setConfig(CLOUD_SYNC_CONFIG_KEYS.INITIAL_SEED_DONE, "1");
    const volumeStatus = new VolumeStatusMonitor({ store });

    const trackId = store.tracks.insertDiscoveredTrack({
      persistentId: hexId(1),
      location: audioPath,
      locationKey: audioPath,
      volumePath: "/",
      watchedFolderId: null,
      fileSize: stats.size,
      fileMtimeMs: truncateMtimeMs(stats.mtimeMs),
      fileIno: String(stats.ino),
      format: "flac",
      codec: "flac",
      bitrate: 1000,
      sampleRate: 44100,
      bitDepth: 16,
      durationMs: 400,
      title: "Cloud Test",
      artist: "DJ Cloud",
      album: "",
      albumArtist: "",
      genre: "House",
      grouping: "",
      comments: "",
      year: 2026,
      trackNumber: 1,
      bpm: 124,
      rating: 0,
      dateAdded: "2027-01-01T00:00:00.000Z",
      dateModified: "2027-01-01T00:00:00.000Z",
    });
    store.db.prepare("UPDATE tracks SET artwork_hash = ? WHERE id = ?").run(artHash, trackId);

    const uploadedUrls: string[] = [];
    const fetchImpl: FetchLike = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url).pathname;
      uploadedUrls.push(`${init?.method ?? "GET"} ${pathname}`);

      if (pathname.startsWith("/v1/media/artwork/")) {
        return Promise.resolve(
          Response.json({ hash: artHash, size: "256", bytes: 8, key: pathname }),
        );
      }
      if (pathname.startsWith("/v1/media/audio/")) {
        return Promise.resolve(
          Response.json({
            persistentId: hexId(1),
            audioVersion: "v1",
            bytes: 1024,
            key: pathname,
          }),
        );
      }
      if (pathname === "/v1/sync/mutations") {
        return Promise.resolve(
          Response.json({
            results: [{ mutationId: "m1", applied: true, duplicate: false, serverRev: 1 }],
            serverRev: 1,
            serverNow: "2027-01-02T00:00:00.000Z",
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

    // Run 1: uploads both artwork sizes + audio + flushes track_audio_ready
    const r1 = await uploadPendingCloudMedia({ store, volumeStatus, client, artworkDir });
    expect({ r1, err: store.cloudSync.getAudioState(hexId(1))?.error_message }).toEqual({
      r1: {
        artworkUploaded: 2,
        audioSkippedUnchanged: 0,
        audioHashMatched: 0,
        audioUploaded: 1,
        audioErrors: 0,
      },
      err: null,
    });
    expect(store.cloudSync.getOutboxCount()).toBe(0);

    // Run 2: unchanged stat -> fast-skipped with 0 network calls
    uploadedUrls.length = 0;
    const r2 = await uploadPendingCloudMedia({ store, volumeStatus, client, artworkDir });
    expect(r2.audioSkippedUnchanged).toBe(1);
    expect(r2.audioUploaded).toBe(0);
    expect(uploadedUrls).toHaveLength(0);

    // Run 3: edit tag on disk -> mtime/size changes, but streamhash matches -> 0 re-uploads!
    const tagFile = TaglibFile.createFromPath(audioPath);
    try {
      tagFile.tag.comment = "Updated comment on disk";
      tagFile.save();
    } finally {
      tagFile.dispose();
    }
    const newStats = statSync(audioPath);
    store.db
      .prepare("UPDATE tracks SET file_size = ?, file_mtime_ms = ? WHERE id = ?")
      .run(newStats.size, truncateMtimeMs(newStats.mtimeMs), trackId);

    const r3 = await uploadPendingCloudMedia({ store, volumeStatus, client, artworkDir });
    expect(r3.audioHashMatched).toBe(1);
    expect(r3.audioUploaded).toBe(0);
    expect(uploadedUrls).toHaveLength(0);

    store.close();
  });

  it("falls back to R2 + versioned LRU cache in audioFilesServer when external volume is offline", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "raga-ssdless-fallback-"));
    tempDirs.push(dir);

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: (vol) => vol !== "/Volumes/OfflineSSD",
    });

    const pid = hexId(42);
    const trackId = store.tracks.insertDiscoveredTrack({
      persistentId: pid,
      location: "/Volumes/OfflineSSD/Music/set.flac",
      locationKey: "/volumes/offlinessd/music/set.flac",
      volumePath: "/Volumes/OfflineSSD",
      watchedFolderId: null,
      fileSize: 50000,
      fileMtimeMs: 1700000000000,
      fileIno: "42",
      format: "flac",
      codec: "flac",
      bitrate: 1000,
      sampleRate: 44100,
      bitDepth: 16,
      durationMs: 300000,
      title: "Offline Gem",
      artist: "DJ Travel",
      album: "",
      albumArtist: "",
      genre: "House",
      grouping: "",
      comments: "",
      year: 2026,
      trackNumber: 1,
      bpm: 124,
      rating: 0,
      dateAdded: "2027-01-01T00:00:00.000Z",
      dateModified: "2027-01-01T00:00:00.000Z",
    });

    store.cloudSync.upsertAudioState({
      trackPersistentId: pid,
      status: "synced",
      sourceAudioHash: "a".repeat(64),
      audioVersion: "ver001",
      checkedMtimeMs: 1700000000000,
      checkedSize: 50000,
      cloudBytes: 32,
      lastSyncedAt: "2027-01-01T00:00:00.000Z",
      errorMessage: null,
      attempts: 1,
    });

    const fakeM4aPayload = Buffer.from("0123456789abcdefFEDCBA9876543210");
    let r2FetchCount = 0;
    const client = new CloudSyncClient({
      baseUrl: "https://raga-sync.example.workers.dev",
      apiToken: "tok",
      fetchImpl: () => {
        r2FetchCount += 1;
        return Promise.resolve(
          new Response(fakeM4aPayload, {
            status: 200,
            headers: { "Content-Type": "audio/mp4" },
          }),
        );
      },
    });

    const cloudAudioCache = new CloudAudioCache({ cacheDir: path.join(dir, "cache") });

    const server = await run(function* () {
      return yield* startAudioFilesServer({
        port: 0,
        store,
        volumeStatus,
        cloudAudioCache,
        getCloudSyncClient: () => client,
      });
    });

    if (server === undefined) {
      throw new Error("Expected audioFilesServer to start");
    }

    try {
      // First request: fetches from R2 and caches locally
      const res1 = await fetch(`http://127.0.0.1:${String(server.port)}/audio/${String(trackId)}`);
      expect(res1.status).toBe(200);
      expect(res1.headers.get("x-raga-audio-source")).toBe("cloud-r2");
      expect(Buffer.from(await res1.arrayBuffer()).toString()).toBe(fakeM4aPayload.toString());
      expect(r2FetchCount).toBe(1);

      // Second request with Range header: served from local LRU cache (206), 0 R2 fetches!
      const res2 = await fetch(`http://127.0.0.1:${String(server.port)}/audio/${String(trackId)}`, {
        headers: { Range: "bytes=0-15" },
      });
      expect(res2.status).toBe(206);
      expect(res2.headers.get("x-raga-audio-source")).toBe("cloud-cache");
      expect(res2.headers.get("content-range")).toBe("bytes 0-15/32");
      expect(Buffer.from(await res2.arrayBuffer()).toString()).toBe("0123456789abcdef");
      expect(r2FetchCount).toBe(1);
    } finally {
      await server.stop();
      store.close();
    }
  });
});
