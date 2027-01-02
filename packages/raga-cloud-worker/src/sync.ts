import type {
  CloudSyncChangeItem,
  CloudSyncCursor,
  CloudSyncCursorType,
  CloudSyncPageResponse,
} from "@adahiya/raga-types";

import type { D1Database } from "./cloudflareTypes.js";
import {
  type CloudPlaylistRow,
  type CloudTrackRow,
  getCurrentServerRev,
  mapPlaylistRow,
  mapTrackRow,
} from "./dbHelpers.js";

const DEFAULT_SYNC_LIMIT = 200;
const MAX_SYNC_LIMIT = 500;

interface CompositeEntry {
  serverRev: number;
  entityType: "track" | "playlist";
  persistentId: string;
}

function parseCursorType(raw: string | null): CloudSyncCursorType | null {
  if (raw === null || raw === "") {
    return "";
  }
  if (raw === "track" || raw === "playlist") {
    return raw;
  }
  return null;
}

export async function handleGetSync(
  db: D1Database,
  url: URL,
): Promise<{ status: number; body: CloudSyncPageResponse | { error: string } }> {
  const sinceRevRaw = url.searchParams.get("since_rev") ?? "0";
  const sinceRev = Number.parseInt(sinceRevRaw, 10);
  if (!Number.isFinite(sinceRev) || sinceRev < 0) {
    return { status: 400, body: { error: "Invalid since_rev parameter" } };
  }

  const afterType = parseCursorType(url.searchParams.get("after_type"));
  if (afterType === null) {
    return { status: 400, body: { error: "Invalid after_type parameter" } };
  }

  const afterId = url.searchParams.get("after_id") ?? "";

  const limitRaw = url.searchParams.get("limit");
  let limit = DEFAULT_SYNC_LIMIT;
  if (limitRaw !== null && limitRaw !== "") {
    const parsed = Number.parseInt(limitRaw, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      return { status: 400, body: { error: "Invalid limit parameter" } };
    }
    limit = Math.min(parsed, MAX_SYNC_LIMIT);
  }

  // Composite cursor query strictly ordered by (server_rev ASC, entity_type ASC, persistent_id ASC)
  const indexRows = await db
    .prepare(
      `SELECT server_rev, entity_type, persistent_id
       FROM (
         SELECT server_rev, 'playlist' AS entity_type, persistent_id FROM cloud_playlists
         UNION ALL
         SELECT server_rev, 'track' AS entity_type, persistent_id FROM cloud_tracks
       )
       WHERE (server_rev > ?)
          OR (server_rev = ? AND entity_type > ?)
          OR (server_rev = ? AND entity_type = ? AND persistent_id > ?)
       ORDER BY server_rev ASC, entity_type ASC, persistent_id ASC
       LIMIT ?`,
    )
    .bind(sinceRev, sinceRev, afterType, sinceRev, afterType, afterId, limit + 1)
    .all<{ server_rev: number; entity_type: "track" | "playlist"; persistent_id: string }>();

  const rawEntries: CompositeEntry[] = indexRows.results.map((r) => ({
    serverRev: r.server_rev,
    entityType: r.entity_type,
    persistentId: r.persistent_id,
  }));

  const hasMore = rawEntries.length > limit;
  const pageEntries = hasMore ? rawEntries.slice(0, limit) : rawEntries;

  const trackIds = pageEntries.filter((e) => e.entityType === "track").map((e) => e.persistentId);
  const playlistIds = pageEntries
    .filter((e) => e.entityType === "playlist")
    .map((e) => e.persistentId);

  const trackMap = new Map<string, CloudTrackRow>();
  if (trackIds.length > 0) {
    const placeholders = trackIds.map(() => "?").join(", ");
    const tracksRes = await db
      .prepare(`SELECT * FROM cloud_tracks WHERE persistent_id IN (${placeholders})`)
      .bind(...trackIds)
      .all<CloudTrackRow>();
    for (const row of tracksRes.results) {
      trackMap.set(row.persistent_id, row);
    }
  }

  const playlistMap = new Map<string, CloudPlaylistRow>();
  if (playlistIds.length > 0) {
    const placeholders = playlistIds.map(() => "?").join(", ");
    const playlistsRes = await db
      .prepare(`SELECT * FROM cloud_playlists WHERE persistent_id IN (${placeholders})`)
      .bind(...playlistIds)
      .all<CloudPlaylistRow>();
    for (const row of playlistsRes.results) {
      playlistMap.set(row.persistent_id, row);
    }
  }

  const items: CloudSyncChangeItem[] = [];
  for (const entry of pageEntries) {
    if (entry.entityType === "track") {
      const row = trackMap.get(entry.persistentId);
      if (row) {
        items.push({ entityType: "track", record: mapTrackRow(row) });
      }
    } else {
      const row = playlistMap.get(entry.persistentId);
      if (row) {
        items.push({ entityType: "playlist", record: mapPlaylistRow(row) });
      }
    }
  }

  const lastEntry = pageEntries.at(-1);
  const nextCursor: CloudSyncCursor = lastEntry
    ? {
        rev: lastEntry.serverRev,
        type: lastEntry.entityType,
        id: lastEntry.persistentId,
      }
    : {
        rev: sinceRev,
        type: afterType,
        id: afterId,
      };

  const serverRev = await getCurrentServerRev(db);

  return {
    status: 200,
    body: {
      items,
      nextCursor,
      hasMore,
      serverRev,
    },
  };
}
