import type { D1Database, D1PreparedStatement, R2Bucket } from "./cloudflareTypes.js";
import { CURRENT_SERVER_REV_EXPR, prepareBumpServerRev } from "./dbHelpers.js";

const DEFAULT_GC_PAGE_SIZE = 200;
const EXCLUDED_GRACE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SUPERSEDED_OR_DELETED_GRACE_MS = 24 * 60 * 60 * 1000; // 24 hours

const AUDIO_KEY_REGEX = /^audio\/([a-f0-9]{16})\/([a-f0-9]{16})\.m4a$/;
const ARTWORK_KEY_REGEX = /^artwork\/(?:thumb|full)\/([a-f0-9]{32})\.webp$/;

export interface R2GcStepResult {
  scannedKeys: number;
  activelyReferenced: number;
  markedUnreferenced: number;
  deletedKeys: string[];
  clearedExcludedTrackIds: string[];
  nextCursor: string;
}

interface TrackAudioStateRow {
  persistent_id: string;
  excluded: number;
  deleted: number;
  audio_version: string | null;
}

interface UnreferencedRow {
  r2_key: string;
  first_unreferenced_at: string;
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)];
}

/**
 * Resumable stateless R2 cleanup step (Spec §4.5):
 * Processes one bounded page (`limit: 200`) per invocation using `sync_meta.r2_gc_cursor`.
 */
export async function runR2GcPage(
  db: D1Database,
  bucket: R2Bucket,
  nowMs: number = Date.now(),
  pageSize: number = DEFAULT_GC_PAGE_SIZE,
): Promise<R2GcStepResult> {
  const nowIso = new Date(nowMs).toISOString();

  const cursorRow = await db
    .prepare("SELECT value FROM sync_meta WHERE key = 'r2_gc_cursor'")
    .first<{ value: string }>();
  const currentCursor = cursorRow?.value ?? "";

  const listResult = await bucket.list({
    cursor: currentCursor || undefined,
    limit: pageSize,
  });

  const audioKeys: { key: string; persistentId: string; audioVersion: string }[] = [];
  const artworkKeys: { key: string; artworkHash: string }[] = [];

  for (const obj of listResult.objects) {
    const audioMatch = AUDIO_KEY_REGEX.exec(obj.key);
    if (audioMatch?.[1] && audioMatch[2]) {
      audioKeys.push({
        key: obj.key,
        persistentId: audioMatch[1],
        audioVersion: audioMatch[2],
      });
      continue;
    }

    const artworkMatch = ARTWORK_KEY_REGEX.exec(obj.key);
    if (artworkMatch?.[1]) {
      artworkKeys.push({
        key: obj.key,
        artworkHash: artworkMatch[1],
      });
    }
  }

  const trackStateMap = new Map<string, TrackAudioStateRow>();
  const uniqueTrackIds = uniqueStrings(audioKeys.map((item) => item.persistentId));
  if (uniqueTrackIds.length > 0) {
    const placeholders = uniqueTrackIds.map(() => "?").join(", ");
    const res = await db
      .prepare(
        `SELECT persistent_id, excluded, deleted, audio_version
         FROM cloud_tracks
         WHERE persistent_id IN (${placeholders})`,
      )
      .bind(...uniqueTrackIds)
      .all<TrackAudioStateRow>();
    for (const row of res.results) {
      trackStateMap.set(row.persistent_id, row);
    }
  }

  const activeArtworkHashes = new Set<string>();
  const uniqueArtworkHashes = uniqueStrings(artworkKeys.map((item) => item.artworkHash));
  if (uniqueArtworkHashes.length > 0) {
    const placeholders = uniqueArtworkHashes.map(() => "?").join(", ");
    const res = await db
      .prepare(
        `SELECT DISTINCT artwork_hash
         FROM cloud_tracks
         WHERE excluded = 0 AND deleted = 0 AND artwork_hash IN (${placeholders})`,
      )
      .bind(...uniqueArtworkHashes)
      .all<{ artwork_hash: string }>();
    for (const row of res.results) {
      activeArtworkHashes.add(row.artwork_hash);
    }
  }

  const referencedKeys: string[] = [];
  const unreferencedMeta = new Map<
    string,
    { graceMs: number; excludedTrackPersistentId: string | null }
  >();

  for (const item of audioKeys) {
    const track = trackStateMap.get(item.persistentId);
    if (track?.excluded === 0 && track.deleted === 0 && track.audio_version === item.audioVersion) {
      referencedKeys.push(item.key);
    } else if (
      track?.excluded === 1 &&
      track.deleted === 0 &&
      track.audio_version === item.audioVersion
    ) {
      unreferencedMeta.set(item.key, {
        graceMs: EXCLUDED_GRACE_MS,
        excludedTrackPersistentId: item.persistentId,
      });
    } else {
      unreferencedMeta.set(item.key, {
        graceMs: SUPERSEDED_OR_DELETED_GRACE_MS,
        excludedTrackPersistentId: null,
      });
    }
  }

  for (const item of artworkKeys) {
    if (activeArtworkHashes.has(item.artworkHash)) {
      referencedKeys.push(item.key);
    } else {
      unreferencedMeta.set(item.key, {
        graceMs: SUPERSEDED_OR_DELETED_GRACE_MS,
        excludedTrackPersistentId: null,
      });
    }
  }

  // Step 3 & 4: clear re-referenced keys, record newly unreferenced keys
  const trackingStatements: D1PreparedStatement[] = [];
  if (referencedKeys.length > 0) {
    const placeholders = referencedKeys.map(() => "?").join(", ");
    trackingStatements.push(
      db
        .prepare(`DELETE FROM r2_unreferenced_since WHERE r2_key IN (${placeholders})`)
        .bind(...referencedKeys),
    );
  }

  const unreferencedKeys = [...unreferencedMeta.keys()];
  for (const key of unreferencedKeys) {
    trackingStatements.push(
      db
        .prepare(
          "INSERT OR IGNORE INTO r2_unreferenced_since (r2_key, first_unreferenced_at) VALUES (?, ?)",
        )
        .bind(key, nowIso),
    );
  }

  if (trackingStatements.length > 0) {
    await db.batch(trackingStatements);
  }

  // Step 5: check grace periods on unreferenced keys from this page
  const expiredKeys: string[] = [];
  const expiredExcludedTrackIds: string[] = [];

  if (unreferencedKeys.length > 0) {
    const placeholders = unreferencedKeys.map(() => "?").join(", ");
    const unrefRows = await db
      .prepare(
        `SELECT r2_key, first_unreferenced_at
         FROM r2_unreferenced_since
         WHERE r2_key IN (${placeholders})`,
      )
      .bind(...unreferencedKeys)
      .all<UnreferencedRow>();

    for (const row of unrefRows.results) {
      const meta = unreferencedMeta.get(row.r2_key);
      if (!meta) {
        continue;
      }
      const firstMs = Date.parse(row.first_unreferenced_at);
      if (!Number.isNaN(firstMs) && nowMs - firstMs >= meta.graceMs) {
        expiredKeys.push(row.r2_key);
        if (meta.excludedTrackPersistentId) {
          expiredExcludedTrackIds.push(meta.excludedTrackPersistentId);
        }
      }
    }
  }

  // Re-verify no active track references any expired key right before deleting from R2
  const confirmedDeleteKeys: string[] = [];
  const confirmedClearedExcludedTrackIds: string[] = [];

  if (expiredKeys.length > 0) {
    for (const key of expiredKeys) {
      const audioMatch = AUDIO_KEY_REGEX.exec(key);
      if (audioMatch?.[1] && audioMatch[2]) {
        const current = await db
          .prepare(
            "SELECT excluded, deleted, audio_version FROM cloud_tracks WHERE persistent_id = ?",
          )
          .bind(audioMatch[1])
          .first<{ excluded: number; deleted: number; audio_version: string | null }>();

        if (
          current?.excluded === 0 &&
          current.deleted === 0 &&
          current.audio_version === audioMatch[2]
        ) {
          continue;
        }
        confirmedDeleteKeys.push(key);
        if (
          current?.excluded === 1 &&
          current.deleted === 0 &&
          current.audio_version === audioMatch[2]
        ) {
          confirmedClearedExcludedTrackIds.push(audioMatch[1]);
        }
        continue;
      }

      const artworkMatch = ARTWORK_KEY_REGEX.exec(key);
      if (artworkMatch?.[1]) {
        const active = await db
          .prepare(
            "SELECT 1 AS found FROM cloud_tracks WHERE excluded = 0 AND deleted = 0 AND artwork_hash = ? LIMIT 1",
          )
          .bind(artworkMatch[1])
          .first<{ found: number }>();
        if (!active) {
          confirmedDeleteKeys.push(key);
        }
      }
    }
  }

  if (confirmedDeleteKeys.length > 0) {
    await bucket.delete(confirmedDeleteKeys);

    const cleanupStatements: D1PreparedStatement[] = [];
    const keyPlaceholders = confirmedDeleteKeys.map(() => "?").join(", ");
    cleanupStatements.push(
      db
        .prepare(`DELETE FROM r2_unreferenced_since WHERE r2_key IN (${keyPlaceholders})`)
        .bind(...confirmedDeleteKeys),
    );

    if (confirmedClearedExcludedTrackIds.length > 0) {
      cleanupStatements.push(prepareBumpServerRev(db));
      for (const persistentId of confirmedClearedExcludedTrackIds) {
        cleanupStatements.push(
          db
            .prepare(
              `UPDATE cloud_tracks
               SET audio_version = NULL,
                   cloud_audio_bytes = NULL,
                   server_rev = ${CURRENT_SERVER_REV_EXPR},
                   updated_at = ?
               WHERE persistent_id = ? AND excluded = 1`,
            )
            .bind(nowIso, persistentId),
        );
      }
    }

    await db.batch(cleanupStatements);
  }

  // Step 6: persist next cursor
  const nextCursor = listResult.truncated && listResult.cursor ? listResult.cursor : "";
  await db
    .prepare(
      `INSERT INTO sync_meta (key, value) VALUES ('r2_gc_cursor', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .bind(nextCursor)
    .run();

  return {
    scannedKeys: listResult.objects.length,
    activelyReferenced: referencedKeys.length,
    markedUnreferenced: unreferencedKeys.length,
    deletedKeys: confirmedDeleteKeys,
    clearedExcludedTrackIds: confirmedClearedExcludedTrackIds,
    nextCursor,
  };
}
