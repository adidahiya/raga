import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { AudioFileConverter } from "@adahiya/raga-lib";
import { run } from "effection";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type AudioFilesServer, startAudioFilesServer } from "./audioFilesServer.js";
import { NativeLibraryStore } from "./db/libraryStore.js";
import { VolumeStatusMonitor } from "./volumeStatus.js";

const tempDirs: string[] = [];
const runningServers: AudioFilesServer[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "raga-audio-server-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()?.stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("always-on audioFilesServer", () => {
  it("boots unconditionally without a root folder, honors HTTP Range, handles 404/409, caches ?as=mp3 by trackId-mtimeMs, and serves /artwork/:hash", async () => {
    const dir = makeTempDir();
    const audioPath = path.join(dir, "sample.mp3");
    const aiffPath = path.join(dir, "sample.aiff");
    const convertedMp3Path = path.join(dir, "converted.mp3");
    const artworkDir = path.join(dir, "artwork");
    mkdirSync(path.join(artworkDir, "thumb"), { recursive: true });
    mkdirSync(path.join(artworkDir, "full"), { recursive: true });

    writeFileSync(audioPath, Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"));
    writeFileSync(aiffPath, Buffer.from("FAKE_AIFF_PAYLOAD"));
    writeFileSync(convertedMp3Path, Buffer.from("FAKE_CONVERTED_MP3"));

    const validHash = "0123456789abcdef0123456789abcdef";
    writeFileSync(
      path.join(artworkDir, "thumb", `${validHash}.webp`),
      Buffer.from("RIFFWEBPTHUMB"),
    );

    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const now = "2026-12-12T12:00:00.000Z";

    // Track 1: online MP3
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          file_status, file_mtime_ms, title, date_added, date_modified
        ) VALUES (1, '0000000000000001', ?, ?, '/', 'mp3', 'ok', 1700000000, 'Online MP3', ?, ?)`,
      )
      .run(audioPath, audioPath.toLowerCase(), now, now);

    // Track 2: missing track
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          file_status, title, date_added, date_modified
        ) VALUES (2, '0000000000000002', '/nonexistent.mp3', '/nonexistent.mp3', '/', 'mp3', 'missing', 'Missing', ?, ?)`,
      )
      .run(now, now);

    // Track 3: track on offline external volume
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          file_status, title, date_added, date_modified
        ) VALUES (3, '0000000000000003', '/Volumes/DJ_SSD/Offline.mp3', '/volumes/dj_ssd/offline.mp3', '/Volumes/DJ_SSD', 'mp3', 'ok', 'Offline', ?, ?)`,
      )
      .run(now, now);

    // Track 4: online AIFF for ?as=mp3 conversion
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          file_status, file_mtime_ms, title, date_added, date_modified
        ) VALUES (4, '0000000000000004', ?, ?, '/', 'aiff', 'ok', 1712345678, 'Online AIFF', ?, ?)`,
      )
      .run(aiffPath, aiffPath.toLowerCase(), now, now);

    const volumeStatus = new VolumeStatusMonitor({
      store,
      checkMounted: (vol) => vol === "/",
      pollIntervalMs: 0,
    });

    const transcodeToMp3 = vi.fn().mockResolvedValue(convertedMp3Path);
    const mockConverter = {
      temporaryOutputDir: dir,
      getAllConvertedMP3s: () => ({}),
    } as unknown as AudioFileConverter;

    const server = await run(function* () {
      return yield* startAudioFilesServer({
        store,
        volumeStatus,
        artworkDir,
        port: 0,
        converter: mockConverter,
        transcodeToMp3,
      });
    });

    expect(server).toBeDefined();
    runningServers.push(server!);
    const baseUrl = `http://127.0.0.1:${String(server!.port)}`;

    // 1. Unconditional /ping succeeds without any audioFilesRootFolder
    const pingRes = await fetch(`${baseUrl}/ping`);
    expect(pingRes.status).toBe(200);
    expect(await pingRes.text()).toBe("pong");

    // 2. Direct playback with HTTP Range header returns 206 Partial Content
    const rangeRes = await fetch(`${baseUrl}/audio/1`, {
      headers: { Range: "bytes=0-9" },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("content-range")).toBe("bytes 0-9/36");
    expect(await rangeRes.text()).toBe("0123456789");

    // 3. Missing track returns 404; offline volume returns 409 Conflict
    const missingRes = await fetch(`${baseUrl}/audio/2`);
    expect(missingRes.status).toBe(404);

    const offlineRes = await fetch(`${baseUrl}/audio/3`);
    expect(offlineRes.status).toBe(409);

    // 4. ?as=mp3 keys cache by ${trackId}-${fileMtimeMs}
    const aiffRes = await fetch(`${baseUrl}/audio/4?as=mp3`);
    expect(aiffRes.status).toBe(200);
    expect(await aiffRes.text()).toBe("FAKE_CONVERTED_MP3");
    expect(transcodeToMp3).toHaveBeenCalledWith({
      inputFilepath: aiffPath,
      cacheKey: "4-1712345678",
    });

    // 5. /artwork/:hash validates 32-char lowercase hex and returns immutable WebP
    const badHashRes = await fetch(`${baseUrl}/artwork/not-a-valid-hash`);
    expect(badHashRes.status).toBe(400);

    const artRes = await fetch(`${baseUrl}/artwork/${validHash}?size=thumb`);
    expect(artRes.status).toBe(200);
    expect(artRes.headers.get("content-type")).toBe("image/webp");
    expect(artRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await artRes.text()).toBe("RIFFWEBPTHUMB");

    // 6. Legacy path-taking /convertedMP3/:filepath route is removed (404)
    const traversalRes = await fetch(`${baseUrl}/convertedMP3/%2Fetc%2Fpasswd`);
    expect(traversalRes.status).toBe(404);

    // 7. CORS only reflects allowed local renderer origins, never wildcard *
    const evilCorsRes = await fetch(`${baseUrl}/ping`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(evilCorsRes.headers.get("access-control-allow-origin")).toBeNull();

    const localCorsRes = await fetch(`${baseUrl}/ping`, {
      headers: { Origin: "http://localhost:3000" },
    });
    expect(localCorsRes.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");

    // 8. RFC 9110 suffix range & clamped end past EOF
    const suffixRes = await fetch(`${baseUrl}/audio/1`, {
      headers: { Range: "bytes=-6" },
    });
    expect(suffixRes.status).toBe(206);
    expect(suffixRes.headers.get("content-range")).toBe("bytes 30-35/36");
    expect(await suffixRes.text()).toBe("UVWXYZ");

    const clampedRes = await fetch(`${baseUrl}/audio/1`, {
      headers: { Range: "bytes=30-9999" },
    });
    expect(clampedRes.status).toBe(206);
    expect(clampedRes.headers.get("content-range")).toBe("bytes 30-35/36");
    expect(await clampedRes.text()).toBe("UVWXYZ");

    // 9. Parallel ?as=mp3 requests are single-flighted into a single transcode
    transcodeToMp3.mockClear();
    let releaseTranscode!: (p: string) => void;
    transcodeToMp3.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          releaseTranscode = resolve;
        }),
    );
    const p1 = fetch(`${baseUrl}/audio/4?as=mp3`);
    const p2 = fetch(`${baseUrl}/audio/4?as=mp3`);
    await new Promise((r) => setTimeout(r, 30));
    expect(transcodeToMp3).toHaveBeenCalledTimes(1);
    releaseTranscode(convertedMp3Path);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await r1.text()).toBe("FAKE_CONVERTED_MP3");
    expect(await r2.text()).toBe("FAKE_CONVERTED_MP3");

    store.close();
  });
});
