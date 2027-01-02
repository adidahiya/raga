import type { CloudPlaylistRecord, CloudTrackRecord, PlaylistKind } from "@adahiya/raga-types";

import type { D1Database, D1PreparedStatement } from "./cloudflareTypes.js";

export const BUMP_SERVER_REV_SQL = `
  UPDATE sync_meta
  SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)
  WHERE key = 'server_rev'
`;

export const CURRENT_SERVER_REV_EXPR =
  "(SELECT CAST(value AS INTEGER) FROM sync_meta WHERE key = 'server_rev')";

export interface CloudTrackRow {
  persistent_id: string;
  excluded: number;
  deleted: number;
  reconcile_id: string | null;
  audio_version: string | null;
  cloud_audio_bytes: number | null;
  format: string;
  bitrate: number | null;
  sample_rate: number | null;
  duration_ms: number | null;
  title: string;
  artist: string;
  album: string;
  album_artist: string;
  genre: string;
  grouping: string;
  comments: string;
  year: number | null;
  track_number: number | null;
  bpm: number | null;
  rating: number;
  play_count: number;
  artwork_hash: string | null;
  date_added: string;
  field_updated_at_json: string;
  server_rev: number;
  updated_at: string;
}

export interface CloudPlaylistRow {
  persistent_id: string;
  deleted: number;
  reconcile_id: string | null;
  name: string;
  kind: PlaylistKind;
  parent_persistent_id: string | null;
  sort_order: number;
  description: string;
  track_persistent_ids_json: string;
  server_rev: number;
  updated_at: string;
}

export async function getCurrentServerRev(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT value FROM sync_meta WHERE key = 'server_rev'")
    .first<{ value: string }>();
  return row ? Number.parseInt(row.value, 10) : 0;
}

export function prepareBumpServerRev(db: D1Database): D1PreparedStatement {
  return db.prepare(BUMP_SERVER_REV_SQL);
}

export function safeParseStringMap(json: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      const result: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string") {
          result[k] = v;
        }
      }
      return result;
    }
  } catch {
    // fall through
  }
  return {};
}

export function safeParseStringArray(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // fall through
  }
  return [];
}

export function mapTrackRow(row: CloudTrackRow): CloudTrackRecord {
  return {
    persistentId: row.persistent_id,
    excluded: row.excluded === 1,
    deleted: row.deleted === 1,
    audioVersion: row.audio_version,
    cloudAudioBytes: row.cloud_audio_bytes,
    format: row.format,
    bitrate: row.bitrate,
    sampleRate: row.sample_rate,
    durationMs: row.duration_ms,
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumArtist: row.album_artist,
    genre: row.genre,
    grouping: row.grouping,
    comments: row.comments,
    year: row.year,
    trackNumber: row.track_number,
    bpm: row.bpm,
    rating: row.rating,
    playCount: row.play_count,
    artworkHash: row.artwork_hash,
    dateAdded: row.date_added,
    fieldUpdatedAt: safeParseStringMap(row.field_updated_at_json),
    serverRev: row.server_rev,
    updatedAt: row.updated_at,
  };
}

export function mapPlaylistRow(row: CloudPlaylistRow): CloudPlaylistRecord {
  return {
    persistentId: row.persistent_id,
    deleted: row.deleted === 1,
    name: row.name,
    kind: row.kind,
    parentPersistentId: row.parent_persistent_id,
    sortOrder: row.sort_order,
    description: row.description,
    trackPersistentIds: safeParseStringArray(row.track_persistent_ids_json),
    serverRev: row.server_rev,
    updatedAt: row.updated_at,
  };
}

/**
 * Clamps a client ISO-8601 timestamp to `serverNow` so a device with a fast clock
 * cannot permanently win future LWW comparisons.
 */
export function clampClientTimestamp(clientCreatedAt: string, serverNow: string): string {
  const clientMs = Date.parse(clientCreatedAt);
  const serverMs = Date.parse(serverNow);
  if (Number.isNaN(clientMs)) {
    return serverNow;
  }
  return clientMs > serverMs ? serverNow : new Date(clientMs).toISOString();
}
