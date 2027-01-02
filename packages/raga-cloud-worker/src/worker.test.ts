import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type {
  CloudHealthResponse,
  CloudMutationsRequest,
  CloudMutationsResponse,
  CloudReconcileFinalizeResponse,
  CloudReconcileStartResponse,
  CloudSyncPageResponse,
} from "@adahiya/raga-types";
import { describe, expect, it } from "vitest";

import { createWorkerHandler, mergePlaylistOrder, runR2GcPage, type WorkerEnv } from "./index.js";
import {
  createInMemoryD1Database,
  createInMemoryR2Bucket,
} from "./testUtils/inMemoryCloudflare.js";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = resolve(TEST_DIR, "../migrations/0001_initial_schema.sql");
const TEST_TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function hexId(n: number, len = 16): string {
  return n.toString(16).padStart(len, "0");
}

function createTestHarness(initialNowIso = "2027-01-02T10:00:00.000Z") {
  let currentNowMs = Date.parse(initialNowIso);
  const { db, sqlite } = createInMemoryD1Database(MIGRATION_PATH);
  const { bucket, store } = createInMemoryR2Bucket();
  const env: WorkerEnv = {
    DB: db,
    R2_BUCKET: bucket,
    RAGA_API_TOKEN: TEST_TOKEN,
  };
  const worker = createWorkerHandler({ now: () => new Date(currentNowMs) });

  function authedRequest(
    path: string,
    init: RequestInit = {},
    token: string | null = TEST_TOKEN,
  ): Request {
    const headers = new Headers(init.headers);
    if (token !== null) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    return new Request(`https://raga-sync.example.workers.dev${path}`, {
      ...init,
      headers,
    });
  }

  return {
    env,
    db,
    sqlite,
    bucket,
    store,
    worker,
    authedRequest,
    setNow(iso: string) {
      currentNowMs = Date.parse(iso);
    },
    advanceMs(ms: number) {
      currentNowMs += ms;
    },
    getNowMs() {
      return currentNowMs;
    },
  };
}

describe("raga-cloud-worker", () => {
  it("enforces Bearer auth and serves /v1/health", async () => {
    const h = createTestHarness();

    const noAuth = await h.worker.fetch(h.authedRequest("/v1/health", {}, null), h.env);
    expect(noAuth.status).toBe(401);

    const badAuth = await h.worker.fetch(h.authedRequest("/v1/health", {}, "wrong-token"), h.env);
    expect(badAuth.status).toBe(401);

    const ok = await h.worker.fetch(h.authedRequest("/v1/health"), h.env);
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as CloudHealthResponse;
    expect(body.ok).toBe(true);
    expect(body.serverRev).toBe(0);
  });

  it("applies mutations atomically with idempotency, LWW clock clamping, track_exclude playlist removal, track_restore, and order-only playlist reorder", async () => {
    const h = createTestHarness("2027-01-02T10:00:00.000Z");
    const t1 = hexId(1);
    const t2 = hexId(2);
    const t3 = hexId(3);
    const p1 = hexId(101);
    const p2 = hexId(102);

    const initialBatch: CloudMutationsRequest = {
      deviceId: "desktop-1",
      mutations: [
        {
          mutationId: "m-ingest-1",
          kind: "track_ingest",
          entityPersistentId: t1,
          createdAt: "2027-01-02T09:59:00.000Z",
          payload: {
            format: "flac",
            bitrate: 1000,
            sampleRate: 44100,
            durationMs: 320000,
            title: "Track One",
            artist: "Artist A",
            album: "Album A",
            albumArtist: "Artist A",
            genre: "House",
            grouping: "",
            comments: "",
            year: 2025,
            trackNumber: 1,
            bpm: 124,
            rating: 0,
            playCount: 2,
            artworkHash: null,
            dateAdded: "2027-01-01T00:00:00.000Z",
          },
        },
        {
          mutationId: "m-ingest-2",
          kind: "track_ingest",
          entityPersistentId: t2,
          createdAt: "2027-01-02T09:59:01.000Z",
          payload: {
            format: "aiff",
            bitrate: 1411,
            sampleRate: 44100,
            durationMs: 280000,
            title: "Track Two",
            artist: "Artist B",
            album: "Album B",
            albumArtist: "Artist B",
            genre: "Techno",
            grouping: "",
            comments: "",
            year: 2026,
            trackNumber: 2,
            bpm: 130,
            rating: 60,
            playCount: 5,
            artworkHash: null,
            dateAdded: "2027-01-01T00:00:00.000Z",
          },
        },
        {
          mutationId: "m-ingest-3",
          kind: "track_ingest",
          entityPersistentId: t3,
          createdAt: "2027-01-02T09:59:02.000Z",
          payload: {
            format: "mp3",
            bitrate: 320,
            sampleRate: 44100,
            durationMs: 240000,
            title: "Track Three",
            artist: "Artist C",
            album: "Album C",
            albumArtist: "Artist C",
            genre: "Ambient",
            grouping: "",
            comments: "",
            year: 2024,
            trackNumber: 3,
            bpm: 95,
            rating: 80,
            playCount: 1,
            artworkHash: null,
            dateAdded: "2027-01-01T00:00:00.000Z",
          },
        },
        {
          mutationId: "m-pl-1",
          kind: "playlist_upsert_meta",
          entityPersistentId: p1,
          createdAt: "2027-01-02T09:59:03.000Z",
          payload: {
            name: "Peak Hour",
            kind: "manual",
            parentPersistentId: null,
            sortOrder: 0,
            description: "Club set",
          },
        },
        {
          mutationId: "m-pl-add",
          kind: "playlist_add_tracks",
          entityPersistentId: p1,
          createdAt: "2027-01-02T09:59:04.000Z",
          payload: { trackPersistentIds: [t1, t2, t3] },
        },
        {
          mutationId: "m-pl-smart",
          kind: "playlist_upsert_meta",
          entityPersistentId: p2,
          createdAt: "2027-01-02T09:59:05.000Z",
          payload: {
            name: "High BPM",
            kind: "smart",
            parentPersistentId: null,
            sortOrder: 1,
            description: "",
          },
        },
        {
          mutationId: "m-pl-smart-mat",
          kind: "playlist_smart_materialize",
          entityPersistentId: p2,
          createdAt: "2027-01-02T09:59:06.000Z",
          payload: { trackPersistentIds: [t2, t1] },
        },
      ],
    };

    const res1 = await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(initialBatch),
      }),
      h.env,
    );
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as CloudMutationsResponse;
    expect(body1.results.every((r) => r.applied && !r.duplicate)).toBe(true);

    // Retry same play delta twice — must only add +1 once
    const playReq: CloudMutationsRequest = {
      deviceId: "desktop-1",
      mutations: [
        {
          mutationId: "m-play-1",
          kind: "track_play_delta",
          entityPersistentId: t1,
          createdAt: "2027-01-02T10:00:00.000Z",
          payload: { delta: 1 },
        },
      ],
    };
    await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(playReq),
      }),
      h.env,
    );
    const dupRes = await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(playReq),
      }),
      h.env,
    );
    const dupBody = (await dupRes.json()) as CloudMutationsResponse;
    expect(dupBody.results[0]?.duplicate).toBe(true);

    // Fast client clock on patch gets clamped to serverNow (10:00:00), so a later real edit at 10:01:00 still wins!
    await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "fast-clock-device",
          mutations: [
            {
              mutationId: "m-patch-fast",
              kind: "track_patch",
              entityPersistentId: t1,
              createdAt: "2030-01-01T00:00:00.000Z",
              payload: { fields: { rating: 40, genre: "Deep House" } },
            },
          ],
        } satisfies CloudMutationsRequest),
      }),
      h.env,
    );

    h.setNow("2027-01-02T10:01:00.000Z");
    await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "desktop-1",
          mutations: [
            {
              mutationId: "m-patch-real",
              kind: "track_patch",
              entityPersistentId: t1,
              createdAt: "2027-01-02T10:01:00.000Z",
              payload: { fields: { rating: 100 } },
            },
            // Stale older edit for genre should be ignored
            {
              mutationId: "m-patch-stale",
              kind: "track_patch",
              entityPersistentId: t1,
              createdAt: "2027-01-02T09:50:00.000Z",
              payload: { fields: { genre: "Stale Genre" } },
            },
            // Order-only reorder: omits t3 (added concurrently), includes phantom id hexId(999)
            {
              mutationId: "m-reorder-1",
              kind: "playlist_reorder_tracks",
              entityPersistentId: p1,
              createdAt: "2027-01-02T10:01:00.000Z",
              payload: { trackPersistentIds: [t2, hexId(999), t1] },
            },
          ],
        } satisfies CloudMutationsRequest),
      }),
      h.env,
    );

    // Check t1 & p1 via /v1/sync
    const syncRes1 = await h.worker.fetch(h.authedRequest("/v1/sync?since_rev=0&limit=50"), h.env);
    const syncPage1 = (await syncRes1.json()) as CloudSyncPageResponse;
    const syncedT1 = syncPage1.items.find(
      (i) => i.entityType === "track" && i.record.persistentId === t1,
    );
    expect(syncedT1?.entityType).toBe("track");
    if (syncedT1?.entityType === "track") {
      expect(syncedT1.record.playCount).toBe(3); // 2 + 1 (not double-counted)
      expect(syncedT1.record.rating).toBe(100); // won over clamped fast clock
      expect(syncedT1.record.genre).toBe("Deep House"); // stale patch ignored
    }

    const syncedP1 = syncPage1.items.find(
      (i) => i.entityType === "playlist" && i.record.persistentId === p1,
    );
    expect(syncedP1?.entityType).toBe("playlist");
    if (syncedP1?.entityType === "playlist") {
      // Order-only merge: phantom ignored, t3 preserved & appended
      expect(syncedP1.record.trackPersistentIds).toEqual([t2, t1, t3]);
    }

    // track_exclude on t2 must set excluded=1 AND drop t2 from manual playlist p1 (not smart playlist p2)
    h.setNow("2027-01-02T10:02:00.000Z");
    await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "desktop-1",
          mutations: [
            {
              mutationId: "m-exclude-t2",
              kind: "track_exclude",
              entityPersistentId: t2,
              createdAt: "2027-01-02T10:02:00.000Z",
              payload: {},
            },
          ],
        } satisfies CloudMutationsRequest),
      }),
      h.env,
    );

    const syncRes2 = await h.worker.fetch(
      h.authedRequest(
        `/v1/sync?since_rev=${String(syncPage1.nextCursor.rev)}&after_type=${syncPage1.nextCursor.type}&after_id=${syncPage1.nextCursor.id}`,
      ),
      h.env,
    );
    const syncPage2 = (await syncRes2.json()) as CloudSyncPageResponse;
    const excludedT2 = syncPage2.items.find(
      (i) => i.entityType === "track" && i.record.persistentId === t2,
    );
    const updatedP1 = syncPage2.items.find(
      (i) => i.entityType === "playlist" && i.record.persistentId === p1,
    );
    expect(excludedT2?.entityType === "track" && excludedT2.record.excluded).toBe(true);
    expect(updatedP1?.entityType === "playlist" && updatedP1.record.trackPersistentIds).toEqual([
      t1,
      t3,
    ]);

    // track_restore brings t2 back with excluded=0 (without resurrecting prior manual playlist membership)
    h.setNow("2027-01-02T10:03:00.000Z");
    await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "desktop-1",
          mutations: [
            {
              mutationId: "m-restore-t2",
              kind: "track_restore",
              entityPersistentId: t2,
              createdAt: "2027-01-02T10:03:00.000Z",
              payload: {},
            },
          ],
        } satisfies CloudMutationsRequest),
      }),
      h.env,
    );

    const syncRes3 = await h.worker.fetch(
      h.authedRequest("/v1/sync/changes?since_rev=0&limit=50"),
      h.env,
    );
    const syncPage3 = (await syncRes3.json()) as CloudSyncPageResponse;
    const restoredT2 = syncPage3.items.find(
      (i) => i.entityType === "track" && i.record.persistentId === t2,
    );
    expect(restoredT2?.entityType === "track" && restoredT2.record.excluded).toBe(false);
  });

  it("supports batched reconcile/{start,batch,finalize}, rejects incomplete finalize without hiding tracks, and pages composite server_rev without skipping rows", async () => {
    const h = createTestHarness("2027-01-02T11:00:00.000Z");

    // Start first reconcile with 5 tracks and 2 playlists
    const startRes = await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedTrackCount: 5, expectedPlaylistCount: 2 }),
      }),
      h.env,
    );
    expect(startRes.status).toBe(200);
    const { reconcileId } = (await startRes.json()) as CloudReconcileStartResponse;

    const makeTrack = (i: number) => ({
      persistentId: hexId(i),
      format: "flac",
      bitrate: 1000,
      sampleRate: 44100,
      durationMs: 300000,
      title: `Track ${String(i)}`,
      artist: "Artist",
      album: "Album",
      albumArtist: "Artist",
      genre: "House",
      grouping: "",
      comments: "",
      year: 2026,
      trackNumber: i,
      bpm: 125,
      rating: 80,
      playCount: 0,
      artworkHash: null,
      dateAdded: "2027-01-01T00:00:00.000Z",
    });

    // Send only 3 tracks and try finalize -> must 409
    await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reconcileId,
          tracks: [makeTrack(1), makeTrack(2), makeTrack(3)],
        }),
      }),
      h.env,
    );

    const earlyFinalize = await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconcileId }),
      }),
      h.env,
    );
    expect(earlyFinalize.status).toBe(409);

    // Send remaining 2 tracks + 2 playlists in one batch (all 4 share same server_rev!)
    await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reconcileId,
          tracks: [makeTrack(4), makeTrack(5)],
          playlists: [
            {
              persistentId: hexId(201),
              name: "Crate A",
              kind: "manual",
              parentPersistentId: null,
              sortOrder: 0,
              description: "",
              trackPersistentIds: [hexId(1), hexId(2)],
            },
            {
              persistentId: hexId(202),
              name: "Crate B",
              kind: "manual",
              parentPersistentId: null,
              sortOrder: 1,
              description: "",
              trackPersistentIds: [hexId(3)],
            },
          ],
        }),
      }),
      h.env,
    );

    const finalizeRes = await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconcileId }),
      }),
      h.env,
    );
    expect(finalizeRes.status).toBe(200);
    const finalizeBody = (await finalizeRes.json()) as CloudReconcileFinalizeResponse;
    expect(finalizeBody.tracksMatched).toBe(5);
    expect(finalizeBody.playlistsMatched).toBe(2);

    // Composite paging with limit=2 across shared server_rev must return all 7 entities exactly once
    const seen = new Set<string>();
    let cursor = { rev: 0, type: "", id: "" };
    let hasMore = true;
    let pages = 0;
    while (hasMore) {
      pages += 1;
      const pageRes = await h.worker.fetch(
        h.authedRequest(
          `/v1/sync?since_rev=${String(cursor.rev)}&after_type=${cursor.type}&after_id=${cursor.id}&limit=2`,
        ),
        h.env,
      );
      expect(pageRes.status).toBe(200);
      const page = (await pageRes.json()) as CloudSyncPageResponse;
      for (const item of page.items) {
        const key = `${item.entityType}:${item.record.persistentId}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
      cursor = page.nextCursor;
      hasMore = page.hasMore;
    }
    expect(seen.size).toBe(7);
    expect(pages).toBe(4);

    // Second reconcile (Replace import) with only 2 tracks & 1 playlist marks the rest deleted
    const start2 = await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedTrackCount: 2, expectedPlaylistCount: 1 }),
      }),
      h.env,
    );
    const { reconcileId: r2 } = (await start2.json()) as CloudReconcileStartResponse;
    await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reconcileId: r2,
          resetFieldTimestamps: true,
          tracks: [makeTrack(1), makeTrack(2)],
          playlists: [
            {
              persistentId: hexId(201),
              name: "Crate A Replaced",
              kind: "manual",
              parentPersistentId: null,
              sortOrder: 0,
              description: "",
              trackPersistentIds: [hexId(1)],
            },
          ],
        }),
      }),
      h.env,
    );
    const fin2 = await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconcileId: r2 }),
      }),
      h.env,
    );
    expect(fin2.status).toBe(200);
    const fin2Body = (await fin2.json()) as CloudReconcileFinalizeResponse;
    expect(fin2Body.tracksMarkedDeleted).toBe(3);
    expect(fin2Body.playlistsMarkedDeleted).toBe(1);
  });

  it("uploads and Range-streams audio (206 Partial Content) and serves immutable WebP artwork", async () => {
    const h = createTestHarness();
    const pid = hexId(42);
    const audioVersion = hexId(0xabc123);
    const artHash = hexId(99, 32);

    // Seed track first
    await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "desktop-1",
          mutations: [
            {
              mutationId: "m-t42",
              kind: "track_ingest",
              entityPersistentId: pid,
              createdAt: "2027-01-02T10:00:00.000Z",
              payload: {
                format: "flac",
                bitrate: 900,
                sampleRate: 44100,
                durationMs: 180000,
                title: "Audio Test",
                artist: "Tester",
                album: "",
                albumArtist: "",
                genre: "",
                grouping: "",
                comments: "",
                year: null,
                trackNumber: null,
                bpm: null,
                rating: 0,
                playCount: 0,
                artworkHash: artHash,
                dateAdded: "2027-01-02T10:00:00.000Z",
              },
            },
          ],
        } satisfies CloudMutationsRequest),
      }),
      h.env,
    );

    const audioBytes = new Uint8Array(64);
    for (let i = 0; i < audioBytes.length; i++) {
      audioBytes[i] = i;
    }

    const putAudio = await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${pid}/${audioVersion}`, {
        method: "PUT",
        body: audioBytes,
      }),
      h.env,
    );
    expect(putAudio.status).toBe(200);

    // Full GET
    const getFull = await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${pid}/${audioVersion}`),
      h.env,
    );
    expect(getFull.status).toBe(200);
    expect(getFull.headers.get("Accept-Ranges")).toBe("bytes");
    expect(getFull.headers.get("Cache-Control")).toContain("immutable");
    expect(new Uint8Array(await getFull.arrayBuffer())).toEqual(audioBytes);

    // Partial Range GET
    const getRange = await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${pid}/${audioVersion}`, {
        headers: { Range: "bytes=10-19" },
      }),
      h.env,
    );
    expect(getRange.status).toBe(206);
    expect(getRange.headers.get("Content-Range")).toBe("bytes 10-19/64");
    expect(getRange.headers.get("Content-Length")).toBe("10");
    expect(new Uint8Array(await getRange.arrayBuffer())).toEqual(audioBytes.subarray(10, 20));

    // Invalid Range GET -> 416
    const getBadRange = await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${pid}/${audioVersion}`, {
        headers: { Range: "bytes=1000-2000" },
      }),
      h.env,
    );
    expect(getBadRange.status).toBe(416);

    // Artwork PUT + GET
    const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x01]);
    const putArt = await h.worker.fetch(
      h.authedRequest(`/v1/media/artwork/thumb/${artHash}`, {
        method: "PUT",
        body: webpBytes,
      }),
      h.env,
    );
    expect(putArt.status).toBe(200);

    const getArt = await h.worker.fetch(
      h.authedRequest(`/v1/media/artwork/thumb/${artHash}`),
      h.env,
    );
    expect(getArt.status).toBe(200);
    expect(getArt.headers.get("Content-Type")).toBe("image/webp");
    expect(new Uint8Array(await getArt.arrayBuffer())).toEqual(webpBytes);
  });

  it("runs resumable paged R2 cleanup honoring 7-day excluded vs 24h superseded grace, re-reference cancellation, and clearing audio_version", async () => {
    const h = createTestHarness("2027-01-01T04:00:00.000Z");
    const activeTrack = hexId(10);
    const excludedTrack = hexId(11);
    const restoredTrack = hexId(12);
    const vActive = hexId(1001);
    const vSuperseded = hexId(1000);
    const vExcluded = hexId(1101);
    const vRestored = hexId(1201);
    const artActive = hexId(501, 32);
    const artOrphan = hexId(502, 32);

    // Seed tracks
    for (const [idx, pid] of [activeTrack, excludedTrack, restoredTrack].entries()) {
      await h.worker.fetch(
        h.authedRequest("/v1/sync/mutations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            deviceId: "desktop-1",
            mutations: [
              {
                mutationId: `m-seed-${String(idx)}`,
                kind: "track_ingest",
                entityPersistentId: pid,
                createdAt: "2027-01-01T04:00:00.000Z",
                payload: {
                  format: "flac",
                  bitrate: 900,
                  sampleRate: 44100,
                  durationMs: 200000,
                  title: `T${String(idx)}`,
                  artist: "A",
                  album: "",
                  albumArtist: "",
                  genre: "",
                  grouping: "",
                  comments: "",
                  year: null,
                  trackNumber: null,
                  bpm: null,
                  rating: 0,
                  playCount: 0,
                  artworkHash: pid === activeTrack ? artActive : null,
                  dateAdded: "2027-01-01T04:00:00.000Z",
                },
              },
            ],
          } satisfies CloudMutationsRequest),
        }),
        h.env,
      );
    }

    // Upload audio versions & artwork
    await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${activeTrack}/${vSuperseded}`, {
        method: "PUT",
        body: new Uint8Array([1, 2, 3]),
      }),
      h.env,
    );
    await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${activeTrack}/${vActive}`, {
        method: "PUT",
        body: new Uint8Array([4, 5, 6]),
      }),
      h.env,
    );
    await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${excludedTrack}/${vExcluded}`, {
        method: "PUT",
        body: new Uint8Array([7, 8, 9]),
      }),
      h.env,
    );
    await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${restoredTrack}/${vRestored}`, {
        method: "PUT",
        body: new Uint8Array([10, 11, 12]),
      }),
      h.env,
    );
    await h.worker.fetch(
      h.authedRequest(`/v1/media/artwork/thumb/${artActive}`, {
        method: "PUT",
        body: new Uint8Array([1, 1]),
      }),
      h.env,
    );
    await h.worker.fetch(
      h.authedRequest(`/v1/media/artwork/thumb/${artOrphan}`, {
        method: "PUT",
        body: new Uint8Array([2, 2]),
      }),
      h.env,
    );

    // Exclude excludedTrack and restoredTrack
    await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "desktop-1",
          mutations: [
            {
              mutationId: "m-ex-1",
              kind: "track_exclude",
              entityPersistentId: excludedTrack,
              createdAt: "2027-01-01T04:00:00.000Z",
              payload: {},
            },
            {
              mutationId: "m-ex-2",
              kind: "track_exclude",
              entityPersistentId: restoredTrack,
              createdAt: "2027-01-01T04:00:00.000Z",
              payload: {},
            },
          ],
        } satisfies CloudMutationsRequest),
      }),
      h.env,
    );

    // Day 0: run paged GC with pageSize=3 (2 pages cover all 6 objects)
    const step1 = await runR2GcPage(h.db, h.bucket, h.getNowMs(), 3);
    expect(step1.scannedKeys).toBe(3);
    expect(step1.nextCursor).not.toBe("");
    expect(step1.deletedKeys).toEqual([]);

    const step2 = await runR2GcPage(h.db, h.bucket, h.getNowMs(), 3);
    expect(step2.scannedKeys).toBe(3);
    expect(step2.nextCursor).toBe("");
    expect(step2.deletedKeys).toEqual([]);

    // Day 2 (+48h): superseded audio + orphan artwork deleted; excluded & restored still within 7-day grace
    h.advanceMs(48 * 60 * 60 * 1000);
    const day2 = await runR2GcPage(h.db, h.bucket, h.getNowMs(), 200);
    expect(day2.deletedKeys.sort()).toEqual([
      `artwork/thumb/${artOrphan}.webp`,
      `audio/${activeTrack}/${vSuperseded}.m4a`,
    ]);
    expect(h.store.has(`audio/${excludedTrack}/${vExcluded}.m4a`)).toBe(true);
    expect(h.store.has(`audio/${restoredTrack}/${vRestored}.m4a`)).toBe(true);

    // Restore restoredTrack on Day 3 -> its key becomes actively referenced again and is removed from r2_unreferenced_since
    h.advanceMs(24 * 60 * 60 * 1000);
    await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "desktop-1",
          mutations: [
            {
              mutationId: "m-res-2",
              kind: "track_restore",
              entityPersistentId: restoredTrack,
              createdAt: new Date(h.getNowMs()).toISOString(),
              payload: {},
            },
          ],
        } satisfies CloudMutationsRequest),
      }),
      h.env,
    );

    // Day 8 (+5 more days = 8 days total): excludedTrack's audio is deleted & audio_version cleared; restoredTrack & activeTrack survive!
    h.advanceMs(5 * 24 * 60 * 60 * 1000);
    const day8 = await runR2GcPage(h.db, h.bucket, h.getNowMs(), 200);
    expect(day8.deletedKeys).toEqual([`audio/${excludedTrack}/${vExcluded}.m4a`]);
    expect(day8.clearedExcludedTrackIds).toEqual([excludedTrack]);
    expect(h.store.has(`audio/${activeTrack}/${vActive}.m4a`)).toBe(true);
    expect(h.store.has(`audio/${restoredTrack}/${vRestored}.m4a`)).toBe(true);
    expect(h.store.has(`artwork/thumb/${artActive}.webp`)).toBe(true);

    // Confirm audio_version was cleared to NULL on excludedTrack in D1
    const excludedRow = await h.db
      .prepare("SELECT audio_version FROM cloud_tracks WHERE persistent_id = ?")
      .bind(excludedTrack)
      .first<{ audio_version: string | null }>();
    expect(excludedRow?.audio_version).toBeNull();
  });

  it("measures CPU time for 150-track reconcile batch and 200-key R2 GC page (Workers Free 10 ms headroom check)", async () => {
    const h = createTestHarness();

    const startRes = await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedTrackCount: 150, expectedPlaylistCount: 0 }),
      }),
      h.env,
    );
    const { reconcileId } = (await startRes.json()) as CloudReconcileStartResponse;

    const batchTracks = Array.from({ length: 150 }, (_, idx) => ({
      persistentId: hexId(idx + 1),
      format: "flac",
      bitrate: 1000,
      sampleRate: 44100,
      durationMs: 300000,
      title: `Bench Track ${String(idx)}`,
      artist: "Bench Artist",
      album: "Bench Album",
      albumArtist: "Bench Artist",
      genre: "House",
      grouping: "",
      comments: "",
      year: 2026,
      trackNumber: idx + 1,
      bpm: 124,
      rating: 60,
      playCount: 3,
      artworkHash: null,
      dateAdded: "2027-01-01T00:00:00.000Z",
    }));

    const cpuBeforeBatch = process.cpuUsage();
    const batchRes = await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconcileId, tracks: batchTracks }),
      }),
      h.env,
    );
    const cpuDeltaBatch = process.cpuUsage(cpuBeforeBatch);
    const batchCpuMs = (cpuDeltaBatch.user + cpuDeltaBatch.system) / 1000;
    expect(batchRes.status).toBe(200);
    // Bounded sanity check (in-memory SQLite includes local DB CPU time; Workers D1 offloads SQL to D1)
    expect(batchCpuMs).toBeLessThan(250);

    // Populate 200 R2 keys and measure a 200-key GC page
    for (let i = 1; i <= 200; i++) {
      const pid = hexId(i);
      const ver = hexId(i + 1000);
      await h.bucket.put(`audio/${pid}/${ver}.m4a`, new Uint8Array([1, 2, 3, 4]));
    }

    const cpuBeforeGc = process.cpuUsage();
    const gcRes = await runR2GcPage(h.db, h.bucket, h.getNowMs(), 200);
    const cpuDeltaGc = process.cpuUsage(cpuBeforeGc);
    const gcCpuMs = (cpuDeltaGc.user + cpuDeltaGc.system) / 1000;
    expect(gcRes.scannedKeys).toBe(200);
    expect(gcCpuMs).toBeLessThan(250);
  });

  it("mergePlaylistOrder handles concurrent adds, removals, and duplicates purely", () => {
    expect(mergePlaylistOrder(["a", "b", "c", "d"], ["c", "x", "a", "c"])).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
  });

  it("enforces D1 <=100 bound params, handles >100-item /v1/sync pages, rejects missing-track audio PUT with 404, clears deleted audio_version on GC, and accepts Swinsian playlist IDs", async () => {
    const h = createTestHarness();

    // 1. D1 fake rejects > 100 bound parameters
    const tooMany = Array.from({ length: 101 }, (_, i) => i);
    expect(() =>
      h.db.prepare(`SELECT ${tooMany.map(() => "?").join(", ")}`).bind(...tooMany),
    ).toThrow(/too many SQL variables/i);

    // 2. PUT /v1/media/audio for non-existent track returns 404 and leaves no orphan R2 object
    const unknownPid = hexId(9999);
    const ver = hexId(0xfeed);
    const putMissing = await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${unknownPid}/${ver}`, {
        method: "PUT",
        headers: { "Content-Type": "audio/mp4" },
        body: new Uint8Array([1, 2, 3, 4]),
      }),
      h.env,
    );
    expect(putMissing.status).toBe(404);
    expect(await h.bucket.get(`audio/${unknownPid}/${ver}.m4a`)).toBeNull();

    // 3. Seed 120 tracks and fetch a single 150-item /v1/sync page (succeeds under 100-param D1 limit)
    const startRes = await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedTrackCount: 120, expectedPlaylistCount: 0 }),
      }),
      h.env,
    );
    const { reconcileId } = (await startRes.json()) as CloudReconcileStartResponse;
    const tracks = Array.from({ length: 120 }, (_, i) => ({
      persistentId: hexId(i + 1),
      excluded: false,
      format: "flac",
      bitrate: 1000,
      sampleRate: 44100,
      durationMs: 240000,
      title: `Track ${String(i + 1)}`,
      artist: "DJ",
      album: "",
      albumArtist: "",
      genre: "House",
      grouping: "",
      comments: "",
      year: 2026,
      trackNumber: i + 1,
      bpm: 124,
      rating: 0,
      playCount: 0,
      artworkHash: null,
      dateAdded: "2027-01-01T00:00:00.000Z",
    }));
    const batchRes = await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconcileId, tracks }),
      }),
      h.env,
    );
    expect(batchRes.status).toBe(200);
    await h.worker.fetch(
      h.authedRequest("/v1/sync/reconcile/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconcileId }),
      }),
      h.env,
    );

    const syncPageRes = await h.worker.fetch(
      h.authedRequest("/v1/sync?since_rev=0&limit=150"),
      h.env,
    );
    expect(syncPageRes.status).toBe(200);
    const syncPage = (await syncPageRes.json()) as CloudSyncPageResponse;
    expect(syncPage.items).toHaveLength(120);

    // 4. GC clears audio_version on a deleted=1 track after grace period
    const delPid = hexId(1);
    const putOk = await h.worker.fetch(
      h.authedRequest(`/v1/media/audio/${delPid}/${ver}`, {
        method: "PUT",
        headers: { "Content-Type": "audio/mp4" },
        body: new Uint8Array([9, 8, 7, 6]),
      }),
      h.env,
    );
    expect(putOk.status).toBe(200);

    await h.worker.fetch(
      h.authedRequest("/v1/sync/mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: "desktop-1",
          mutations: [
            {
              mutationId: "m-del-1",
              kind: "track_delete",
              entityPersistentId: delPid,
              createdAt: "2027-01-02T10:00:00.000Z",
              payload: {},
            },
            // 5. Swinsian-style playlist IDs are accepted
            {
              mutationId: "m-pl-swinsian",
              kind: "playlist_upsert_meta",
              entityPersistentId: "PLAYLIST-WAREHOUSE-0003",
              createdAt: "2027-01-02T10:00:01.000Z",
              payload: {
                name: "Warehouse",
                kind: "manual",
                parentPersistentId: "MASTER0000000001",
                sortOrder: 0,
                description: "",
              },
            },
          ],
        }),
      }),
      h.env,
    );

    // First GC marks unreferenced; second GC after 8 days deletes R2 object AND clears audio_version
    await runR2GcPage(h.db, h.bucket, h.getNowMs(), 200);
    h.advanceMs(8 * 24 * 60 * 60 * 1000);
    const gc2 = await runR2GcPage(h.db, h.bucket, h.getNowMs(), 200);
    expect(gc2.deletedKeys).toHaveLength(1);
    const clearedRow = await h.db
      .prepare("SELECT audio_version, deleted FROM cloud_tracks WHERE persistent_id = ?")
      .bind(delPid)
      .first<{ audio_version: string | null; deleted: number }>();
    expect(clearedRow?.deleted).toBe(1);
    expect(clearedRow?.audio_version).toBeNull();
  });
});
