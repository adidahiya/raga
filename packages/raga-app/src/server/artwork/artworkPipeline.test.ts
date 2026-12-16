import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import {
  attachSidecarArtworkIfEligible,
  buildArtworkScaleFilter,
  cacheArtworkVariants,
  computeArtworkHash,
  replaceTrackArtwork,
  resolveEligibleSidecarArtworkPath,
  resolveOrExtractTrackArtwork,
} from "./artworkPipeline.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "raga-artwork-test-"));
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

describe("artworkPipeline", () => {
  it("uses Lanczos downscaling filter for WebP artwork resizing", () => {
    expect(buildArtworkScaleFilter(256)).toBe(
      "scale='min(256,iw)':'min(256,ih)':force_original_aspect_ratio=decrease:flags=lanczos",
    );
    expect(buildArtworkScaleFilter(512)).toBe(
      "scale='min(512,iw)':'min(512,ih)':force_original_aspect_ratio=decrease:flags=lanczos",
    );
  });

  it("generates content-addressed WebP thumb (256px q85) and full (512px q85) variants idempotently", async () => {
    const artworkDir = makeTempDir();
    const imageBytes = Buffer.from("FAKE_PNG_IMAGE_BYTES");
    const resizeToWebp = vi.fn(
      ({ outputPath, size, quality }: { outputPath: string; size: number; quality: number }) => {
        writeFileSync(outputPath, `WEBP-${String(size)}-${String(quality)}`);
        return Promise.resolve();
      },
    );

    const hash = await cacheArtworkVariants({ artworkDir, imageBytes, resizeToWebp });
    expect(hash).toBe(computeArtworkHash(imageBytes));
    expect(hash).toMatch(/^[a-f0-9]{32}$/);
    expect(existsSync(path.join(artworkDir, "thumb", `${hash}.webp`))).toBe(true);
    expect(existsSync(path.join(artworkDir, "full", `${hash}.webp`))).toBe(true);
    expect(resizeToWebp).toHaveBeenCalledTimes(2);
    expect(resizeToWebp).toHaveBeenCalledWith(expect.objectContaining({ size: 256, quality: 85 }));
    expect(resizeToWebp).toHaveBeenCalledWith(expect.objectContaining({ size: 512, quality: 85 }));

    // Second call with identical image bytes hits cache without re-invoking FFmpeg
    const hash2 = await cacheArtworkVariants({ artworkDir, imageBytes, resizeToWebp });
    expect(hash2).toBe(hash);
    expect(resizeToWebp).toHaveBeenCalledTimes(2);
  });

  it("enforces directory-level sidecar guard: attaches cover.jpg for single-album folders and blocks mixed-album folders", async () => {
    const root = makeTempDir();
    const albumDir = path.join(root, "SingleAlbum");
    const mixedDir = path.join(root, "MixedSingles");
    const artworkDir = path.join(root, "artwork");
    mkdirSync(albumDir, { recursive: true });
    mkdirSync(mixedDir, { recursive: true });

    writeFileSync(path.join(albumDir, "cover.jpg"), Buffer.from("ALBUM_COVER"));
    writeFileSync(path.join(mixedDir, "cover.jpg"), Buffer.from("MIXED_COVER"));

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";

    // Two tracks in SingleAlbum sharing album = "Parallel" (one already has embedded art)
    store.db
      .prepare(
        `INSERT INTO tracks (id, persistent_id, location, location_key, volume_path, format, title, album, album_artist, artwork_source, date_added, date_modified)
         VALUES (1, '0000000000000001', ?, ?, '/', 'mp3', 'T1', 'Parallel', 'Four Tet', NULL, ?, ?)`,
      )
      .run(path.join(albumDir, "01.mp3"), path.join(albumDir, "01.mp3").toLowerCase(), now, now);
    store.db
      .prepare(
        `INSERT INTO tracks (id, persistent_id, location, location_key, volume_path, format, title, album, album_artist, artwork_hash, artwork_source, date_added, date_modified)
         VALUES (2, '0000000000000002', ?, ?, '/', 'mp3', 'T2', 'Parallel', 'Four Tet', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'embedded', ?, ?)`,
      )
      .run(path.join(albumDir, "02.mp3"), path.join(albumDir, "02.mp3").toLowerCase(), now, now);

    // Two tracks in MixedSingles with different albums & album artists
    store.db
      .prepare(
        `INSERT INTO tracks (id, persistent_id, location, location_key, volume_path, format, title, album, album_artist, date_added, date_modified)
         VALUES (3, '0000000000000003', ?, ?, '/', 'mp3', 'S1', 'Album A', 'Artist A', ?, ?)`,
      )
      .run(path.join(mixedDir, "s1.mp3"), path.join(mixedDir, "s1.mp3").toLowerCase(), now, now);
    store.db
      .prepare(
        `INSERT INTO tracks (id, persistent_id, location, location_key, volume_path, format, title, album, album_artist, date_added, date_modified)
         VALUES (4, '0000000000000004', ?, ?, '/', 'mp3', 'S2', 'Album B', 'Artist B', ?, ?)`,
      )
      .run(path.join(mixedDir, "s2.mp3"), path.join(mixedDir, "s2.mp3").toLowerCase(), now, now);

    expect(resolveEligibleSidecarArtworkPath(store, albumDir)).toBe(
      path.join(albumDir, "cover.jpg"),
    );
    expect(resolveEligibleSidecarArtworkPath(store, mixedDir)).toBeNull();

    const resizeToWebp = vi.fn(({ outputPath }: { outputPath: string }) => {
      writeFileSync(outputPath, "WEBP");
      return Promise.resolve();
    });

    const attached = await attachSidecarArtworkIfEligible(store, {
      directoryPath: albumDir,
      artworkDir,
      resizeToWebp,
    });
    expect(attached.hash).not.toBeNull();
    // Track 1 got sidecar art, while Track 2's embedded art was NOT overwritten
    expect(attached.updatedTrackIds).toEqual([1]);
    expect(store.getTrackRowById(1)!.artwork_source).toBe("sidecar");
    expect(store.getTrackRowById(2)!.artwork_source).toBe("embedded");

    store.close();
  });

  it("blocks replaceTrackArtwork while offline and embeds/caches artwork when online", async () => {
    const artworkDir = makeTempDir();
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";

    store.db
      .prepare(
        `INSERT INTO tracks (id, persistent_id, location, location_key, volume_path, format, title, date_added, date_modified)
         VALUES (1, '0000000000000001', '/Volumes/DJ_SSD/Track.mp3', '/volumes/dj_ssd/track.mp3', '/Volumes/DJ_SSD', 'mp3', 'Track', ?, ?)`,
      )
      .run(now, now);

    let online = false;
    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: (v) => (v === "/" ? true : online),
      pollIntervalMs: 0,
    });

    const embedArtwork = vi.fn();
    const resizeToWebp = vi.fn(({ outputPath }: { outputPath: string }) => {
      writeFileSync(outputPath, "WEBP");
      return Promise.resolve();
    });

    await expect(
      replaceTrackArtwork(store, volumeStatus, {
        trackId: 1,
        imageBytes: Buffer.from("NEW_ART"),
        mimeType: "image/jpeg",
        artworkDir,
        embedArtwork,
        resizeToWebp,
      }),
    ).rejects.toThrow(/offline/i);

    online = true;
    volumeStatus.refreshNow(false);

    const { artworkHash } = await replaceTrackArtwork(store, volumeStatus, {
      trackId: 1,
      imageBytes: Buffer.from("NEW_ART"),
      mimeType: "image/jpeg",
      artworkDir,
      embedArtwork,
      resizeToWebp,
    });

    expect(embedArtwork).toHaveBeenCalledTimes(1);
    expect(store.getTrackRowById(1)!.artwork_hash).toBe(artworkHash);
    expect(store.getTrackRowById(1)!.artwork_source).toBe("embedded");

    store.close();
  });

  it("flat-folder ingest-order guard: refuses loose cover.jpg regardless of which track is ingested first", async () => {
    const root = makeTempDir();
    const flatDir = path.join(root, "FlatDownloads");
    const artworkDir = path.join(root, "artwork");
    mkdirSync(flatDir, { recursive: true });
    writeFileSync(path.join(flatDir, "cover.jpg"), Buffer.from("LOOSE_FLAT_COVER"));

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    const resizeToWebp = vi.fn(({ outputPath }: { outputPath: string }) => {
      writeFileSync(outputPath, "WEBP");
      return Promise.resolve();
    });

    // Ingest Track 1 first, then Track 2 (different album & album_artist) into the same flat folder
    store.db
      .prepare(
        `INSERT INTO tracks (id, persistent_id, location, location_key, volume_path, format, title, album, album_artist, date_added, date_modified)
         VALUES (10, '0000000000000010', ?, ?, '/', 'mp3', 'First Track', 'Release One', 'Artist One', ?, ?)`,
      )
      .run(
        path.join(flatDir, "first.mp3"),
        path.join(flatDir, "first.mp3").toLowerCase(),
        now,
        now,
      );
    store.db
      .prepare(
        `INSERT INTO tracks (id, persistent_id, location, location_key, volume_path, format, title, album, album_artist, date_added, date_modified)
         VALUES (11, '0000000000000011', ?, ?, '/', 'mp3', 'Second Track', 'Release Two', 'Artist Two', ?, ?)`,
      )
      .run(
        path.join(flatDir, "second.mp3"),
        path.join(flatDir, "second.mp3").toLowerCase(),
        now,
        now,
      );

    // Directory-level sidecar pass after folder ingest must reject loose cover.jpg for both tracks
    expect(resolveEligibleSidecarArtworkPath(store, flatDir)).toBeNull();
    const res = await attachSidecarArtworkIfEligible(store, {
      directoryPath: flatDir,
      artworkDir,
      resizeToWebp,
    });
    expect(res.hash).toBeNull();
    expect(res.updatedTrackIds).toEqual([]);
    expect(store.getTrackRowById(10)!.artwork_hash).toBeNull();
    expect(store.getTrackRowById(11)!.artwork_hash).toBeNull();
    expect(resizeToWebp).not.toHaveBeenCalled();

    store.close();
  });

  it("lazily extracts and caches eligible sidecar artwork on demand via resolveOrExtractTrackArtwork", async () => {
    const root = makeTempDir();
    const albumDir = path.join(root, "AlbumDir");
    const artworkDir = path.join(root, "artwork");
    mkdirSync(albumDir, { recursive: true });
    writeFileSync(path.join(albumDir, "cover.jpg"), Buffer.from("SIDECAR_COVER_BYTES"));

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";
    const trackLocation = path.join(albumDir, "track.mp3");
    store.db
      .prepare(
        `INSERT INTO tracks (id, persistent_id, location, location_key, volume_path, format, title, album, album_artist, date_added, date_modified)
         VALUES (42, '0000000000000042', ?, ?, '/', 'mp3', 'Request Line', 'My Album', 'Artist A', ?, ?)`,
      )
      .run(trackLocation, trackLocation.toLowerCase(), now, now);

    const resizeToWebp = vi.fn(({ outputPath }: { outputPath: string }) => {
      writeFileSync(outputPath, "WEBP_BYTES");
      return Promise.resolve();
    });

    const resolved = await resolveOrExtractTrackArtwork(store, undefined, {
      trackId: 42,
      artworkDir,
      size: "full",
      resizeToWebp,
    });

    expect(resolved?.kind).toBe("cached");
    expect(store.getTrackRowById(42)!.artwork_hash).toBe(
      computeArtworkHash(Buffer.from("SIDECAR_COVER_BYTES")),
    );
    expect(store.getTrackRowById(42)!.artwork_source).toBe("sidecar");

    store.close();
  });
});
