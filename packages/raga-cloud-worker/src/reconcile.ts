import type {
  CloudReconcileBatchRequest,
  CloudReconcileBatchResponse,
  CloudReconcileFinalizeRequest,
  CloudReconcileFinalizeResponse,
  CloudReconcileStartRequest,
  CloudReconcileStartResponse,
} from "@adahiya/raga-types";

import type { D1Database, D1PreparedStatement } from "./cloudflareTypes.js";
import { CURRENT_SERVER_REV_EXPR, getCurrentServerRev, prepareBumpServerRev } from "./dbHelpers.js";

const ALL_PATCHABLE_TRACK_FIELDS = [
  "title",
  "artist",
  "album",
  "albumArtist",
  "genre",
  "grouping",
  "comments",
  "year",
  "trackNumber",
  "bpm",
  "rating",
] as const;

interface ReconcileRunRow {
  reconcile_id: string;
  expected_track_count: number;
  expected_playlist_count: number;
  status: "in_progress" | "completed" | "abandoned";
  created_at: string;
  completed_at: string | null;
}

function buildResetFieldTimestampsJson(timestamp: string): string {
  const map: Record<string, string> = {};
  for (const field of ALL_PATCHABLE_TRACK_FIELDS) {
    map[field] = timestamp;
  }
  return JSON.stringify(map);
}

export async function handleReconcileStart(
  db: D1Database,
  body: unknown,
  serverNow: string,
): Promise<{ status: number; body: CloudReconcileStartResponse | { error: string } }> {
  if (body === null || typeof body !== "object") {
    return { status: 400, body: { error: "Request body must be a JSON object" } };
  }

  const req = body as Partial<CloudReconcileStartRequest>;
  const expectedTrackCount = req.expectedTrackCount;
  const expectedPlaylistCount = req.expectedPlaylistCount;

  if (
    typeof expectedTrackCount !== "number" ||
    !Number.isInteger(expectedTrackCount) ||
    expectedTrackCount < 0 ||
    typeof expectedPlaylistCount !== "number" ||
    !Number.isInteger(expectedPlaylistCount) ||
    expectedPlaylistCount < 0
  ) {
    return {
      status: 400,
      body: { error: "expectedTrackCount and expectedPlaylistCount must be non-negative integers" },
    };
  }

  const reconcileId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO reconcile_runs (
         reconcile_id, expected_track_count, expected_playlist_count, status, created_at
       ) VALUES (?, ?, ?, 'in_progress', ?)`,
    )
    .bind(reconcileId, expectedTrackCount, expectedPlaylistCount, serverNow)
    .run();

  return {
    status: 200,
    body: {
      reconcileId,
      createdAt: serverNow,
    },
  };
}

export async function handleReconcileBatch(
  db: D1Database,
  body: unknown,
  serverNow: string,
): Promise<{ status: number; body: CloudReconcileBatchResponse | { error: string } }> {
  if (body === null || typeof body !== "object") {
    return { status: 400, body: { error: "Request body must be a JSON object" } };
  }

  const req = body as Partial<CloudReconcileBatchRequest>;
  if (typeof req.reconcileId !== "string" || req.reconcileId.trim() === "") {
    return { status: 400, body: { error: "reconcileId is required" } };
  }

  const run = await db
    .prepare("SELECT * FROM reconcile_runs WHERE reconcile_id = ?")
    .bind(req.reconcileId)
    .first<ReconcileRunRow>();

  if (!run) {
    return { status: 404, body: { error: "Unknown reconcileId" } };
  }
  if (run.status !== "in_progress") {
    return { status: 409, body: { error: `Reconcile run is already ${run.status}` } };
  }

  const tracks = Array.isArray(req.tracks) ? req.tracks : [];
  const playlists = Array.isArray(req.playlists) ? req.playlists : [];
  const resetFieldTimestamps = req.resetFieldTimestamps === true;
  const resetJson = resetFieldTimestamps ? buildResetFieldTimestampsJson(serverNow) : "{}";

  const statements: D1PreparedStatement[] = [];
  if (tracks.length > 0 || playlists.length > 0) {
    statements.push(prepareBumpServerRev(db));
  }

  for (const track of tracks) {
    const fieldUpdatedAtConflictExpr = resetFieldTimestamps
      ? "excluded.field_updated_at_json"
      : "cloud_tracks.field_updated_at_json";

    statements.push(
      db
        .prepare(
          `INSERT INTO cloud_tracks (
             persistent_id, excluded, deleted, reconcile_id,
             format, bitrate, sample_rate, duration_ms,
             title, artist, album, album_artist, genre, grouping, comments,
             year, track_number, bpm, rating, play_count, artwork_hash, date_added,
             field_updated_at_json, server_rev, updated_at
           ) VALUES (
             ?, ?, 0, ?,
             ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?,
             ?, ${CURRENT_SERVER_REV_EXPR}, ?
           )
           ON CONFLICT(persistent_id) DO UPDATE SET
             excluded = excluded.excluded,
             deleted = 0,
             reconcile_id = excluded.reconcile_id,
             format = excluded.format,
             bitrate = excluded.bitrate,
             sample_rate = excluded.sample_rate,
             duration_ms = excluded.duration_ms,
             title = excluded.title,
             artist = excluded.artist,
             album = excluded.album,
             album_artist = excluded.album_artist,
             genre = excluded.genre,
             grouping = excluded.grouping,
             comments = excluded.comments,
             year = excluded.year,
             track_number = excluded.track_number,
             bpm = excluded.bpm,
             rating = excluded.rating,
             play_count = excluded.play_count,
             artwork_hash = excluded.artwork_hash,
             date_added = excluded.date_added,
             field_updated_at_json = ${fieldUpdatedAtConflictExpr},
             server_rev = ${CURRENT_SERVER_REV_EXPR},
             updated_at = excluded.updated_at`,
        )
        .bind(
          track.persistentId,
          track.excluded ? 1 : 0,
          req.reconcileId,
          track.format,
          track.bitrate,
          track.sampleRate,
          track.durationMs,
          track.title,
          track.artist,
          track.album,
          track.albumArtist,
          track.genre,
          track.grouping,
          track.comments,
          track.year,
          track.trackNumber,
          track.bpm,
          track.rating,
          track.playCount,
          track.artworkHash,
          track.dateAdded,
          resetJson,
          serverNow,
        ),
    );
  }

  for (const playlist of playlists) {
    statements.push(
      db
        .prepare(
          `INSERT INTO cloud_playlists (
             persistent_id, deleted, reconcile_id,
             name, kind, parent_persistent_id, sort_order, description,
             track_persistent_ids_json, server_rev, updated_at
           ) VALUES (
             ?, 0, ?,
             ?, ?, ?, ?, ?,
             ?, ${CURRENT_SERVER_REV_EXPR}, ?
           )
           ON CONFLICT(persistent_id) DO UPDATE SET
             deleted = 0,
             reconcile_id = excluded.reconcile_id,
             name = excluded.name,
             kind = excluded.kind,
             parent_persistent_id = excluded.parent_persistent_id,
             sort_order = excluded.sort_order,
             description = excluded.description,
             track_persistent_ids_json = excluded.track_persistent_ids_json,
             server_rev = ${CURRENT_SERVER_REV_EXPR},
             updated_at = excluded.updated_at`,
        )
        .bind(
          playlist.persistentId,
          req.reconcileId,
          playlist.name,
          playlist.kind,
          playlist.parentPersistentId,
          playlist.sortOrder,
          playlist.description,
          JSON.stringify(playlist.trackPersistentIds),
          serverNow,
        ),
    );
  }

  if (statements.length > 0) {
    await db.batch(statements);
  }

  const serverRev = await getCurrentServerRev(db);
  return {
    status: 200,
    body: {
      reconcileId: req.reconcileId,
      tracksUpserted: tracks.length,
      playlistsUpserted: playlists.length,
      serverRev,
    },
  };
}

export async function handleReconcileFinalize(
  db: D1Database,
  body: unknown,
  serverNow: string,
): Promise<{
  status: number;
  body:
    | CloudReconcileFinalizeResponse
    | {
        error: string;
        expectedTrackCount?: number;
        actualTrackCount?: number;
        expectedPlaylistCount?: number;
        actualPlaylistCount?: number;
      };
}> {
  if (body === null || typeof body !== "object") {
    return { status: 400, body: { error: "Request body must be a JSON object" } };
  }

  const req = body as Partial<CloudReconcileFinalizeRequest>;
  if (typeof req.reconcileId !== "string" || req.reconcileId.trim() === "") {
    return { status: 400, body: { error: "reconcileId is required" } };
  }

  const run = await db
    .prepare("SELECT * FROM reconcile_runs WHERE reconcile_id = ?")
    .bind(req.reconcileId)
    .first<ReconcileRunRow>();

  if (!run) {
    return { status: 404, body: { error: "Unknown reconcileId" } };
  }
  if (run.status !== "in_progress") {
    return { status: 409, body: { error: `Reconcile run is already ${run.status}` } };
  }

  const trackCountRow = await db
    .prepare("SELECT COUNT(*) AS cnt FROM cloud_tracks WHERE reconcile_id = ?")
    .bind(req.reconcileId)
    .first<{ cnt: number }>();
  const playlistCountRow = await db
    .prepare("SELECT COUNT(*) AS cnt FROM cloud_playlists WHERE reconcile_id = ?")
    .bind(req.reconcileId)
    .first<{ cnt: number }>();

  const actualTrackCount = trackCountRow?.cnt ?? 0;
  const actualPlaylistCount = playlistCountRow?.cnt ?? 0;

  if (
    actualTrackCount !== run.expected_track_count ||
    actualPlaylistCount !== run.expected_playlist_count
  ) {
    return {
      status: 409,
      body: {
        error: "Reconcile counts do not match expected totals",
        expectedTrackCount: run.expected_track_count,
        actualTrackCount,
        expectedPlaylistCount: run.expected_playlist_count,
        actualPlaylistCount,
      },
    };
  }

  const results = await db.batch([
    prepareBumpServerRev(db),
    db
      .prepare(
        `UPDATE cloud_tracks
         SET deleted = 1,
             server_rev = ${CURRENT_SERVER_REV_EXPR},
             updated_at = ?
         WHERE deleted = 0 AND (reconcile_id IS NULL OR reconcile_id != ?)`,
      )
      .bind(serverNow, req.reconcileId),
    db
      .prepare(
        `UPDATE cloud_playlists
         SET deleted = 1,
             server_rev = ${CURRENT_SERVER_REV_EXPR},
             updated_at = ?
         WHERE deleted = 0 AND (reconcile_id IS NULL OR reconcile_id != ?)`,
      )
      .bind(serverNow, req.reconcileId),
    db
      .prepare(
        `UPDATE reconcile_runs
         SET status = 'completed', completed_at = ?
         WHERE reconcile_id = ?`,
      )
      .bind(serverNow, req.reconcileId),
  ]);

  const tracksMarkedDeleted = results[1]?.meta.changes ?? 0;
  const playlistsMarkedDeleted = results[2]?.meta.changes ?? 0;
  const serverRev = await getCurrentServerRev(db);

  return {
    status: 200,
    body: {
      reconcileId: req.reconcileId,
      tracksMatched: actualTrackCount,
      playlistsMatched: actualPlaylistCount,
      tracksMarkedDeleted,
      playlistsMarkedDeleted,
      serverRev,
    },
  };
}
