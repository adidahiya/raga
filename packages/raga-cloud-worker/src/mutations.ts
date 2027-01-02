import {
  CLOUD_PERSISTENT_ID_PATTERN,
  CLOUD_PLAYLIST_PERSISTENT_ID_PATTERN,
  type CloudMutationItem,
  type CloudMutationResultItem,
  type CloudMutationsRequest,
  type CloudMutationsResponse,
  type CloudTrackPatchField,
} from "@adahiya/raga-types";

import type { D1Database, D1PreparedStatement } from "./cloudflareTypes.js";
import {
  clampClientTimestamp,
  type CloudPlaylistRow,
  type CloudTrackRow,
  CURRENT_SERVER_REV_EXPR,
  getCurrentServerRev,
  prepareBumpServerRev,
  safeParseStringArray,
  safeParseStringMap,
} from "./dbHelpers.js";

const PATCH_FIELD_TO_COLUMN: Record<CloudTrackPatchField, string> = {
  title: "title",
  artist: "artist",
  album: "album",
  albumArtist: "album_artist",
  genre: "genre",
  grouping: "grouping",
  comments: "comments",
  year: "year",
  trackNumber: "track_number",
  bpm: "bpm",
  rating: "rating",
};

/**
 * Pure order-only merge for `playlist_reorder_tracks` (Spec §4.4):
 * - Takes the submitted order, ignoring any tracks no longer present in the playlist.
 * - Appends any current playlist tracks missing from the submission in their existing order.
 */
export function mergePlaylistOrder(currentIds: string[], submittedIds: string[]): string[] {
  const currentSet = new Set(currentIds);
  const seen = new Set<string>();
  const next: string[] = [];

  for (const id of submittedIds) {
    if (currentSet.has(id) && !seen.has(id)) {
      seen.add(id);
      next.push(id);
    }
  }

  for (const id of currentIds) {
    if (!seen.has(id)) {
      seen.add(id);
      next.push(id);
    }
  }

  return next;
}

async function buildRemoveTrackFromManualPlaylistsStatements(
  db: D1Database,
  trackPersistentId: string,
  serverNow: string,
): Promise<D1PreparedStatement[]> {
  const candidatePlaylists = await db
    .prepare(
      `SELECT persistent_id, track_persistent_ids_json
       FROM cloud_playlists
       WHERE kind = 'manual' AND deleted = 0 AND track_persistent_ids_json LIKE ?`,
    )
    .bind(`%${trackPersistentId}%`)
    .all<Pick<CloudPlaylistRow, "persistent_id" | "track_persistent_ids_json">>();

  const stmts: D1PreparedStatement[] = [];
  for (const playlist of candidatePlaylists.results) {
    const existingIds = safeParseStringArray(playlist.track_persistent_ids_json);
    const filtered = existingIds.filter((id) => id !== trackPersistentId);
    if (filtered.length !== existingIds.length) {
      stmts.push(
        db
          .prepare(
            `UPDATE cloud_playlists
             SET track_persistent_ids_json = ?,
                 server_rev = ${CURRENT_SERVER_REV_EXPR},
                 updated_at = ?
             WHERE persistent_id = ?`,
          )
          .bind(JSON.stringify(filtered), serverNow, playlist.persistent_id),
      );
    }
  }
  return stmts;
}

async function applySingleMutation(
  db: D1Database,
  deviceId: string,
  mutation: CloudMutationItem,
  serverNow: string,
): Promise<CloudMutationResultItem> {
  const alreadyApplied = await db
    .prepare("SELECT mutation_id FROM applied_mutations WHERE mutation_id = ?")
    .bind(mutation.mutationId)
    .first<{ mutation_id: string }>();

  if (alreadyApplied) {
    const currentRev = await getCurrentServerRev(db);
    return {
      mutationId: mutation.mutationId,
      applied: false,
      duplicate: true,
      serverRev: currentRev,
    };
  }

  const recordAppliedStmt = db
    .prepare("INSERT INTO applied_mutations (mutation_id, device_id, applied_at) VALUES (?, ?, ?)")
    .bind(mutation.mutationId, deviceId, serverNow);

  const entityId = mutation.entityPersistentId;
  const effectiveTs = clampClientTimestamp(mutation.createdAt, serverNow);

  const statements: D1PreparedStatement[] = [recordAppliedStmt];

  switch (mutation.kind) {
    case "track_ingest": {
      const p = mutation.payload;
      statements.push(
        prepareBumpServerRev(db),
        db
          .prepare(
            `INSERT INTO cloud_tracks (
               persistent_id, excluded, deleted,
               format, bitrate, sample_rate, duration_ms,
               title, artist, album, album_artist, genre, grouping, comments,
               year, track_number, bpm, rating, play_count, artwork_hash, date_added,
               field_updated_at_json, server_rev, updated_at
             ) VALUES (
               ?, 0, 0,
               ?, ?, ?, ?,
               ?, ?, ?, ?, ?, ?, ?,
               ?, ?, ?, ?, ?, ?, ?,
               '{}', ${CURRENT_SERVER_REV_EXPR}, ?
             )
             ON CONFLICT(persistent_id) DO UPDATE SET
               excluded = 0,
               deleted = 0,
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
               server_rev = ${CURRENT_SERVER_REV_EXPR},
               updated_at = excluded.updated_at`,
          )
          .bind(
            entityId,
            p.format,
            p.bitrate,
            p.sampleRate,
            p.durationMs,
            p.title,
            p.artist,
            p.album,
            p.albumArtist,
            p.genre,
            p.grouping,
            p.comments,
            p.year,
            p.trackNumber,
            p.bpm,
            p.rating,
            p.playCount,
            p.artworkHash,
            p.dateAdded,
            serverNow,
          ),
      );
      break;
    }

    case "track_technical_update": {
      const p = mutation.payload;
      const setClauses: string[] = [];
      const values: unknown[] = [];

      if (p.format !== undefined) {
        setClauses.push("format = ?");
        values.push(p.format);
      }
      if (p.bitrate !== undefined) {
        setClauses.push("bitrate = ?");
        values.push(p.bitrate);
      }
      if (p.sampleRate !== undefined) {
        setClauses.push("sample_rate = ?");
        values.push(p.sampleRate);
      }
      if (p.durationMs !== undefined) {
        setClauses.push("duration_ms = ?");
        values.push(p.durationMs);
      }
      if (p.artworkHash !== undefined) {
        setClauses.push("artwork_hash = ?");
        values.push(p.artworkHash);
      }

      if (setClauses.length > 0) {
        statements.push(
          prepareBumpServerRev(db),
          db
            .prepare(
              `UPDATE cloud_tracks
               SET ${setClauses.join(", ")},
                   server_rev = ${CURRENT_SERVER_REV_EXPR},
                   updated_at = ?
               WHERE persistent_id = ?`,
            )
            .bind(...values, serverNow, entityId),
        );
      }
      break;
    }

    case "track_patch": {
      const existing = await db
        .prepare("SELECT field_updated_at_json FROM cloud_tracks WHERE persistent_id = ?")
        .bind(entityId)
        .first<Pick<CloudTrackRow, "field_updated_at_json">>();

      if (existing) {
        const fieldUpdatedAt: Record<string, string | undefined> = safeParseStringMap(
          existing.field_updated_at_json,
        );
        const setClauses: string[] = [];
        const values: unknown[] = [];

        // Phase 2 note: desktop is the sole writer in Phase 1a. Before enabling concurrent
        // mobile writes in Phase 2, guard this read-modify-write (and playlist membership edits)
        // with a compare-and-swap on `server_rev` with retry or perform the JSON merge in SQL.
        for (const [field, value] of Object.entries(mutation.payload.fields) as [
          CloudTrackPatchField,
          unknown,
        ][]) {
          if (value === undefined) {
            continue;
          }
          const column = PATCH_FIELD_TO_COLUMN[field];
          const prevTs = fieldUpdatedAt[field];
          if (prevTs === undefined || effectiveTs >= prevTs) {
            setClauses.push(`${column} = ?`);
            values.push(value);
            fieldUpdatedAt[field] = effectiveTs;
          }
        }

        if (setClauses.length > 0) {
          statements.push(
            prepareBumpServerRev(db),
            db
              .prepare(
                `UPDATE cloud_tracks
                 SET ${setClauses.join(", ")},
                     field_updated_at_json = ?,
                     server_rev = ${CURRENT_SERVER_REV_EXPR},
                     updated_at = ?
                 WHERE persistent_id = ?`,
              )
              .bind(...values, JSON.stringify(fieldUpdatedAt), serverNow, entityId),
          );
        }
      }
      break;
    }

    case "track_play_delta": {
      const delta = Math.trunc(mutation.payload.delta);
      if (delta !== 0) {
        statements.push(
          prepareBumpServerRev(db),
          db
            .prepare(
              `UPDATE cloud_tracks
               SET play_count = MAX(0, play_count + ?),
                   server_rev = ${CURRENT_SERVER_REV_EXPR},
                   updated_at = ?
               WHERE persistent_id = ?`,
            )
            .bind(delta, serverNow, entityId),
        );
      }
      break;
    }

    case "track_exclude": {
      const playlistUpdates = await buildRemoveTrackFromManualPlaylistsStatements(
        db,
        entityId,
        serverNow,
      );
      statements.push(
        prepareBumpServerRev(db),
        db
          .prepare(
            `UPDATE cloud_tracks
             SET excluded = 1,
                 server_rev = ${CURRENT_SERVER_REV_EXPR},
                 updated_at = ?
             WHERE persistent_id = ?`,
          )
          .bind(serverNow, entityId),
        ...playlistUpdates,
      );
      break;
    }

    case "track_restore": {
      statements.push(
        prepareBumpServerRev(db),
        db
          .prepare(
            `UPDATE cloud_tracks
             SET excluded = 0,
                 deleted = 0,
                 server_rev = ${CURRENT_SERVER_REV_EXPR},
                 updated_at = ?
             WHERE persistent_id = ?`,
          )
          .bind(serverNow, entityId),
      );
      break;
    }

    case "track_delete": {
      const playlistUpdates = await buildRemoveTrackFromManualPlaylistsStatements(
        db,
        entityId,
        serverNow,
      );
      statements.push(
        prepareBumpServerRev(db),
        db
          .prepare(
            `UPDATE cloud_tracks
             SET deleted = 1,
                 server_rev = ${CURRENT_SERVER_REV_EXPR},
                 updated_at = ?
             WHERE persistent_id = ?`,
          )
          .bind(serverNow, entityId),
        ...playlistUpdates,
      );
      break;
    }

    case "playlist_upsert_meta": {
      const p = mutation.payload;
      statements.push(
        prepareBumpServerRev(db),
        db
          .prepare(
            `INSERT INTO cloud_playlists (
               persistent_id, deleted, name, kind, parent_persistent_id,
               sort_order, description, track_persistent_ids_json,
               server_rev, updated_at
             ) VALUES (
               ?, 0, ?, ?, ?, ?, ?, '[]', ${CURRENT_SERVER_REV_EXPR}, ?
             )
             ON CONFLICT(persistent_id) DO UPDATE SET
               deleted = 0,
               name = excluded.name,
               kind = excluded.kind,
               parent_persistent_id = excluded.parent_persistent_id,
               sort_order = excluded.sort_order,
               description = excluded.description,
               server_rev = ${CURRENT_SERVER_REV_EXPR},
               updated_at = excluded.updated_at`,
          )
          .bind(
            entityId,
            p.name,
            p.kind,
            p.parentPersistentId,
            p.sortOrder,
            p.description,
            serverNow,
          ),
      );
      break;
    }

    case "playlist_add_tracks": {
      const existing = await db
        .prepare("SELECT track_persistent_ids_json FROM cloud_playlists WHERE persistent_id = ?")
        .bind(entityId)
        .first<Pick<CloudPlaylistRow, "track_persistent_ids_json">>();

      if (existing) {
        const currentIds = safeParseStringArray(existing.track_persistent_ids_json);
        const currentSet = new Set(currentIds);
        let changed = false;
        for (const tid of mutation.payload.trackPersistentIds) {
          if (!currentSet.has(tid)) {
            currentSet.add(tid);
            currentIds.push(tid);
            changed = true;
          }
        }
        if (changed) {
          statements.push(
            prepareBumpServerRev(db),
            db
              .prepare(
                `UPDATE cloud_playlists
                 SET track_persistent_ids_json = ?,
                     server_rev = ${CURRENT_SERVER_REV_EXPR},
                     updated_at = ?
                 WHERE persistent_id = ?`,
              )
              .bind(JSON.stringify(currentIds), serverNow, entityId),
          );
        }
      }
      break;
    }

    case "playlist_remove_tracks": {
      const existing = await db
        .prepare("SELECT track_persistent_ids_json FROM cloud_playlists WHERE persistent_id = ?")
        .bind(entityId)
        .first<Pick<CloudPlaylistRow, "track_persistent_ids_json">>();

      if (existing) {
        const removeSet = new Set(mutation.payload.trackPersistentIds);
        const currentIds = safeParseStringArray(existing.track_persistent_ids_json);
        const nextIds = currentIds.filter((id) => !removeSet.has(id));
        if (nextIds.length !== currentIds.length) {
          statements.push(
            prepareBumpServerRev(db),
            db
              .prepare(
                `UPDATE cloud_playlists
                 SET track_persistent_ids_json = ?,
                     server_rev = ${CURRENT_SERVER_REV_EXPR},
                     updated_at = ?
                 WHERE persistent_id = ?`,
              )
              .bind(JSON.stringify(nextIds), serverNow, entityId),
          );
        }
      }
      break;
    }

    case "playlist_reorder_tracks": {
      const existing = await db
        .prepare("SELECT track_persistent_ids_json FROM cloud_playlists WHERE persistent_id = ?")
        .bind(entityId)
        .first<Pick<CloudPlaylistRow, "track_persistent_ids_json">>();

      if (existing) {
        const currentIds = safeParseStringArray(existing.track_persistent_ids_json);
        const nextIds = mergePlaylistOrder(currentIds, mutation.payload.trackPersistentIds);
        statements.push(
          prepareBumpServerRev(db),
          db
            .prepare(
              `UPDATE cloud_playlists
               SET track_persistent_ids_json = ?,
                   server_rev = ${CURRENT_SERVER_REV_EXPR},
                   updated_at = ?
               WHERE persistent_id = ?`,
            )
            .bind(JSON.stringify(nextIds), serverNow, entityId),
        );
      }
      break;
    }

    case "playlist_smart_materialize": {
      statements.push(
        prepareBumpServerRev(db),
        db
          .prepare(
            `UPDATE cloud_playlists
             SET track_persistent_ids_json = ?,
                 server_rev = ${CURRENT_SERVER_REV_EXPR},
                 updated_at = ?
             WHERE persistent_id = ?`,
          )
          .bind(JSON.stringify(mutation.payload.trackPersistentIds), serverNow, entityId),
      );
      break;
    }

    case "playlist_delete": {
      statements.push(
        prepareBumpServerRev(db),
        db
          .prepare(
            `UPDATE cloud_playlists
             SET deleted = 1,
                 server_rev = ${CURRENT_SERVER_REV_EXPR},
                 updated_at = ?
             WHERE persistent_id = ?`,
          )
          .bind(serverNow, entityId),
      );
      break;
    }
  }

  await db.batch(statements);
  const currentRev = await getCurrentServerRev(db);
  return {
    mutationId: mutation.mutationId,
    applied: true,
    duplicate: false,
    serverRev: currentRev,
  };
}

export async function handlePostMutations(
  db: D1Database,
  body: unknown,
  serverNow: string,
): Promise<{ status: number; body: CloudMutationsResponse | { error: string } }> {
  if (body === null || typeof body !== "object") {
    return { status: 400, body: { error: "Request body must be a JSON object" } };
  }

  const req = body as Partial<CloudMutationsRequest>;
  if (typeof req.deviceId !== "string" || req.deviceId.trim() === "") {
    return { status: 400, body: { error: "deviceId is required" } };
  }
  if (!Array.isArray(req.mutations)) {
    return { status: 400, body: { error: "mutations array is required" } };
  }

  for (const m of req.mutations as Partial<CloudMutationItem>[]) {
    const isPlaylistKind = typeof m.kind === "string" && m.kind.startsWith("playlist_");
    const idPattern = isPlaylistKind
      ? CLOUD_PLAYLIST_PERSISTENT_ID_PATTERN
      : CLOUD_PERSISTENT_ID_PATTERN;
    if (
      typeof m.mutationId !== "string" ||
      m.mutationId.trim() === "" ||
      typeof m.entityPersistentId !== "string" ||
      !idPattern.test(m.entityPersistentId)
    ) {
      return {
        status: 400,
        body: {
          error: `Invalid mutationId or entityPersistentId: ${String(m.entityPersistentId)}`,
        },
      };
    }
  }

  const results: CloudMutationResultItem[] = [];
  for (const mutation of req.mutations) {
    const result = await applySingleMutation(db, req.deviceId, mutation, serverNow);
    results.push(result);
  }

  const serverRev = await getCurrentServerRev(db);
  return {
    status: 200,
    body: {
      results,
      serverRev,
      serverNow,
    },
  };
}
