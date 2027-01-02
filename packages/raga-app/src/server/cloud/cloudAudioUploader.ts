import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { CloudArtworkSize } from "@adahiya/raga-types";

import type { NativeLibraryStore, TrackRow } from "../db/libraryStore.js";
import type { VolumeStatusMonitor } from "../volumeStatus.js";
import {
  computeAudioStreamHash,
  SourceFileChangedError,
  transcodeToCloudAac,
} from "./audioTranscoder.js";
import type { CloudSyncClient } from "./cloudSyncClient.js";

const MAX_CONCURRENT_FFMPEG = 2;
const MAX_CONCURRENT_UPLOADS = 4;

class Semaphore {
  private permits: number;
  private readonly queue: (() => void)[] = [];

  constructor(permits: number) {
    this.permits = Math.max(1, permits);
  }

  async acquire(): Promise<void> {
    if (this.permits > 0) {
      this.permits -= 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    const next = this.queue.shift();
    if (next !== undefined) {
      next();
    } else {
      this.permits += 1;
    }
  }
}

export interface CloudMediaUploadResult {
  artworkUploaded: number;
  audioSkippedUnchanged: number;
  audioHashMatched: number;
  audioUploaded: number;
  audioErrors: number;
}

export interface UploadCloudMediaOptions {
  store: NativeLibraryStore;
  volumeStatus: VolumeStatusMonitor;
  client: CloudSyncClient;
  artworkDir: string;
  tempDir?: string;
  maxFfmpegConcurrency?: number;
  maxUploadConcurrency?: number;
  onProgress?: () => void;
  signal?: AbortSignal;
}

async function uploadMissingArtwork(
  store: NativeLibraryStore,
  client: CloudSyncClient,
  artworkDir: string,
  uploadSem: Semaphore,
  signal?: AbortSignal,
): Promise<number> {
  if (artworkDir.length === 0 || !existsSync(artworkDir)) {
    return 0;
  }

  const rows = store.db
    .prepare<{ artwork_hash: string }>(
      `SELECT DISTINCT artwork_hash FROM tracks
       WHERE excluded = 0 AND artwork_hash IS NOT NULL AND artwork_hash != ''`,
    )
    .all();

  const sizes: CloudArtworkSize[] = ["thumb", "full"];
  const tasks: { hash: string; size: CloudArtworkSize; filePath: string }[] = [];

  for (const row of rows) {
    const hash = row.artwork_hash;
    const existing = store.cloudSync.getArtworkState(hash);
    for (const size of sizes) {
      const alreadySynced =
        size === "thumb" ? existing?.thumb_synced === 1 : existing?.full_synced === 1;
      if (alreadySynced) {
        continue;
      }
      const filePath = path.join(artworkDir, size, `${hash}.webp`);
      if (existsSync(filePath)) {
        tasks.push({ hash, size, filePath });
      }
    }
  }

  let uploaded = 0;
  await Promise.all(
    tasks.map(async (task) => {
      if (signal?.aborted) {
        return;
      }
      await uploadSem.acquire();
      try {
        if (signal?.aborted) {
          return;
        }
        const bytes = readFileSync(task.filePath);
        await client.putArtwork(task.size, task.hash, bytes, signal);
        store.cloudSync.markArtworkSynced(task.hash, task.size, new Date().toISOString());
        uploaded += 1;
      } catch {
        // Leave unsynced so next sync pass retries
      } finally {
        uploadSem.release();
      }
    }),
  );

  return uploaded;
}

/**
 * Background Cloud Audio & Artwork uploader (Spec §5.1–§5.3):
 * - Enforces bounded concurrency (default max 2 FFmpeg processes, max 4 R2 uploads).
 * - Fast-skips tracks whose `(file_mtime_ms, file_size)` match `cloud_audio_state`.
 * - Runs tag-invariant `streamhash`; if `source_audio_hash` matches, only refreshes stat markers.
 * - Otherwise transcodes to 192 kbps AAC-LC M4A, uploads to R2, updates `cloud_audio_state`,
 *   enqueues `track_audio_ready` in `cloud_outbox`, and flushes metadata.
 */
export async function uploadPendingCloudMedia(
  options: UploadCloudMediaOptions,
): Promise<CloudMediaUploadResult> {
  const { store, volumeStatus, client, artworkDir, signal, onProgress } = options;
  const maxWorkers = Math.max(1, options.maxFfmpegConcurrency ?? MAX_CONCURRENT_FFMPEG);
  const uploadSem = new Semaphore(options.maxUploadConcurrency ?? MAX_CONCURRENT_UPLOADS);
  const tempDir = options.tempDir ?? path.join(os.tmpdir(), "raga-cloud-transcode");
  mkdirSync(tempDir, { recursive: true });

  const artworkUploaded = await uploadMissingArtwork(store, client, artworkDir, uploadSem, signal);

  const activeTracks = store.db
    .prepare<TrackRow>(
      "SELECT * FROM tracks WHERE excluded = 0 AND file_status = 'ok' ORDER BY id ASC",
    )
    .all();

  let audioSkippedUnchanged = 0;
  let audioHashMatched = 0;
  let audioUploaded = 0;
  let audioErrors = 0;

  let nextTrackIndex = 0;

  const processTrack = async (track: TrackRow): Promise<void> => {
    if (signal?.aborted) {
      return;
    }
    if (!volumeStatus.isVolumeOnline(track.volume_path) || !existsSync(track.location)) {
      return;
    }

    const prevState = store.cloudSync.getAudioState(track.persistent_id);

    // Fast-path: already synced and file stat (mtime + size) has not changed
    if (
      prevState?.status === "synced" &&
      prevState.audio_version !== null &&
      prevState.checked_mtime_ms !== null &&
      prevState.checked_size !== null &&
      track.file_mtime_ms !== null &&
      track.file_size !== null &&
      prevState.checked_mtime_ms === track.file_mtime_ms &&
      prevState.checked_size === track.file_size
    ) {
      audioSkippedUnchanged += 1;
      return;
    }

    const now = new Date().toISOString();
    const prevAttempts = prevState?.attempts ?? 0;

    // Step 1: Tag-invariant streamhash
    let streamHash: string;
    let hashedStat: { mtimeMs: number; size: number };
    try {
      if (signal?.aborted) {
        return;
      }
      const hashed = await computeAudioStreamHash(track.location, signal);
      streamHash = hashed.hash;
      hashedStat = hashed.stat;
    } catch (err) {
      if (signal?.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      store.cloudSync.upsertAudioState({
        trackPersistentId: track.persistent_id,
        status: err instanceof SourceFileChangedError ? "pending" : "error",
        sourceAudioHash: prevState?.source_audio_hash ?? null,
        audioVersion: prevState?.audio_version ?? null,
        checkedMtimeMs: prevState?.checked_mtime_ms ?? null,
        checkedSize: prevState?.checked_size ?? null,
        cloudBytes: prevState?.cloud_bytes ?? null,
        lastSyncedAt: prevState?.last_synced_at ?? null,
        errorMessage: message,
        attempts: prevAttempts + 1,
      });
      audioErrors += 1;
      onProgress?.();
      return;
    }

    // If audio payload is identical to what's already synced in R2, just update stat markers
    if (
      prevState?.status === "synced" &&
      prevState.audio_version !== null &&
      prevState.source_audio_hash === streamHash
    ) {
      store.cloudSync.upsertAudioState({
        trackPersistentId: track.persistent_id,
        status: "synced",
        sourceAudioHash: streamHash,
        audioVersion: prevState.audio_version,
        checkedMtimeMs: hashedStat.mtimeMs,
        checkedSize: hashedStat.size,
        cloudBytes: prevState.cloud_bytes,
        lastSyncedAt: prevState.last_synced_at ?? now,
        errorMessage: null,
        attempts: prevAttempts,
      });
      audioHashMatched += 1;
      onProgress?.();
      return;
    }

    // Step 2: Transcode to 192 kbps AAC-LC faststart M4A (44.1 kHz stereo)
    const tempNonce = crypto.randomBytes(8).toString("hex");
    const outPath = path.join(tempDir, `${track.persistent_id}-${tempNonce}.m4a`);
    let transcodedBytes: Uint8Array;
    let finalStat: { mtimeMs: number; size: number };

    try {
      if (signal?.aborted) {
        return;
      }
      const encoded = await transcodeToCloudAac(track.location, outPath, signal);
      finalStat = encoded.sourceStat;
      // Guard against file edits occurring between streamhash and transcode:
      // if stat changed between steps, leave pending so the next pass re-hashes cleanly.
      if (finalStat.mtimeMs !== hashedStat.mtimeMs || finalStat.size !== hashedStat.size) {
        store.cloudSync.upsertAudioState({
          trackPersistentId: track.persistent_id,
          status: "pending",
          sourceAudioHash: prevState?.source_audio_hash ?? null,
          audioVersion: prevState?.audio_version ?? null,
          checkedMtimeMs: prevState?.checked_mtime_ms ?? null,
          checkedSize: prevState?.checked_size ?? null,
          cloudBytes: prevState?.cloud_bytes ?? null,
          lastSyncedAt: prevState?.last_synced_at ?? null,
          errorMessage: "Source file changed between hash and encode; retrying on next sync",
          attempts: prevAttempts,
        });
        onProgress?.();
        return;
      }
      transcodedBytes = readFileSync(outPath);
    } catch (err) {
      if (signal?.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      store.cloudSync.upsertAudioState({
        trackPersistentId: track.persistent_id,
        status: err instanceof SourceFileChangedError ? "pending" : "error",
        sourceAudioHash: prevState?.source_audio_hash ?? null,
        audioVersion: prevState?.audio_version ?? null,
        checkedMtimeMs: prevState?.checked_mtime_ms ?? null,
        checkedSize: prevState?.checked_size ?? null,
        cloudBytes: prevState?.cloud_bytes ?? null,
        lastSyncedAt: prevState?.last_synced_at ?? null,
        errorMessage: message,
        attempts: prevAttempts + 1,
      });
      audioErrors += 1;
      onProgress?.();
      return;
    } finally {
      try {
        unlinkSync(outPath);
      } catch {
        // ignore
      }
    }

    // Spec §5.1: audioVersion is first 16 lowercase hex chars of the encoded M4A's SHA-256
    const audioVersion = crypto
      .createHash("sha256")
      .update(transcodedBytes)
      .digest("hex")
      .slice(0, 16);

    // Step 3: Upload to Worker R2 and persist state before this worker pulls the next track
    await uploadSem.acquire();
    try {
      if (signal?.aborted) {
        return;
      }
      await client.putAudio(track.persistent_id, audioVersion, transcodedBytes, signal);
      const syncedAt = new Date().toISOString();

      // Worker PUT /v1/media/audio/:persistentId/:audioVersion updates D1 audio_version + server_rev directly
      store.cloudSync.upsertAudioState({
        trackPersistentId: track.persistent_id,
        status: "synced",
        sourceAudioHash: streamHash,
        audioVersion,
        checkedMtimeMs: finalStat.mtimeMs,
        checkedSize: finalStat.size,
        cloudBytes: transcodedBytes.byteLength,
        lastSyncedAt: syncedAt,
        errorMessage: null,
        attempts: prevAttempts + 1,
      });
      audioUploaded += 1;
      onProgress?.();
    } catch (err) {
      if (signal?.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      store.cloudSync.upsertAudioState({
        trackPersistentId: track.persistent_id,
        status: "error",
        sourceAudioHash: prevState?.source_audio_hash ?? null,
        audioVersion: prevState?.audio_version ?? null,
        checkedMtimeMs: prevState?.checked_mtime_ms ?? null,
        checkedSize: prevState?.checked_size ?? null,
        cloudBytes: prevState?.cloud_bytes ?? null,
        lastSyncedAt: prevState?.last_synced_at ?? null,
        errorMessage: message,
        attempts: prevAttempts + 1,
      });
      audioErrors += 1;
      onProgress?.();
    } finally {
      uploadSem.release();
    }
  };

  // Run a small worker pool that processes each track end-to-end (hash → encode → upload → persist)
  // before starting the next track, bounding memory and saving progress incrementally.
  const workerCount = Math.min(maxWorkers, activeTracks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      for (;;) {
        if (signal?.aborted) {
          return;
        }
        const index = nextTrackIndex;
        if (index >= activeTracks.length) {
          return;
        }
        nextTrackIndex += 1;
        await processTrack(activeTracks[index]);
      }
    }),
  );

  return {
    artworkUploaded,
    audioSkippedUnchanged,
    audioHashMatched,
    audioUploaded,
    audioErrors,
  };
}
