import type {
  CloudReconcilePlaylistInput,
  CloudReconcileTrackInput,
  PlaylistKind,
} from "@adahiya/raga-types";

import {
  buildTrackIngestPayloadFromRow,
  CLOUD_SYNC_CONFIG_KEYS,
} from "../db/cloudSyncRepository.js";
import type { NativeLibraryStore, PlaylistRow, TrackRow } from "../db/libraryStore.js";
import { evaluateSmartPlaylist } from "../smartPlaylists/smartPlaylistCompiler.js";
import { type CloudSyncClient, CloudSyncHttpError } from "./cloudSyncClient.js";

const DEFAULT_RECONCILE_BATCH_SIZE = 150;
const DEFAULT_OUTBOX_BATCH_SIZE = 100;

export interface MetadataSyncResult {
  ranFullReconcile: boolean;
  reconciledTracks: number;
  reconciledPlaylists: number;
  flushedMutations: number;
  quarantinedMutations: number;
  quarantineErrors: string[];
}

export interface SyncMetadataOptions {
  reconcileBatchSize?: number;
  outboxBatchSize?: number;
  signal?: AbortSignal;
}

function buildReconcileSnapshot(store: NativeLibraryStore): {
  tracks: CloudReconcileTrackInput[];
  playlists: CloudReconcilePlaylistInput[];
} {
  const trackRows = store.db.prepare<TrackRow>("SELECT * FROM tracks ORDER BY id ASC").all();
  const trackPersistentIdById = new Map<number, string>();
  const tracks: CloudReconcileTrackInput[] = [];

  for (const row of trackRows) {
    trackPersistentIdById.set(row.id, row.persistent_id);
    tracks.push({
      persistentId: row.persistent_id,
      excluded: row.excluded === 1,
      ...buildTrackIngestPayloadFromRow(row),
    });
  }

  const playlistRows = store.db
    .prepare<PlaylistRow>("SELECT * FROM playlists ORDER BY parent_id ASC, sort_order ASC, id ASC")
    .all();
  const playlistPersistentIdById = new Map<number, string>();
  for (const pl of playlistRows) {
    playlistPersistentIdById.set(pl.id, pl.persistent_id);
  }

  const membershipRows = store.db
    .prepare<{ playlist_id: number; track_id: number }>(
      `SELECT pt.playlist_id, pt.track_id
       FROM playlist_tracks pt
       JOIN tracks t ON t.id = pt.track_id
       WHERE t.excluded = 0
       ORDER BY pt.playlist_id ASC, pt.position ASC`,
    )
    .all();
  const manualTrackPids = new Map<number, string[]>();
  for (const m of membershipRows) {
    const pid = trackPersistentIdById.get(m.track_id);
    if (pid === undefined) {
      continue;
    }
    const list = manualTrackPids.get(m.playlist_id) ?? [];
    list.push(pid);
    manualTrackPids.set(m.playlist_id, list);
  }

  const playlists: CloudReconcilePlaylistInput[] = playlistRows.map((pl) => {
    let trackPersistentIds: string[] = [];
    if (pl.kind === "manual") {
      trackPersistentIds = manualTrackPids.get(pl.id) ?? [];
    } else if (pl.kind === "smart") {
      const evaluatedTrackIds = evaluateSmartPlaylist(store, pl.id);
      trackPersistentIds = evaluatedTrackIds
        .map((id) => trackPersistentIdById.get(id))
        .filter((pid): pid is string => pid !== undefined);
    }

    return {
      persistentId: pl.persistent_id,
      name: pl.name,
      kind: pl.kind as PlaylistKind,
      parentPersistentId:
        pl.parent_id !== null ? (playlistPersistentIdById.get(pl.parent_id) ?? null) : null,
      sortOrder: pl.sort_order,
      description: pl.description,
      trackPersistentIds,
    };
  });

  return { tracks, playlists };
}

/**
 * Evaluates all smart playlists and enqueues `playlist_smart_materialize` mutations
 * into `cloud_outbox` for each smart playlist.
 */
export function enqueueSmartPlaylistMaterializations(store: NativeLibraryStore): number {
  const smartRows = store.db
    .prepare<Pick<PlaylistRow, "id" | "persistent_id">>(
      "SELECT id, persistent_id FROM playlists WHERE kind = 'smart' ORDER BY id ASC",
    )
    .all();
  if (smartRows.length === 0) {
    return 0;
  }

  const pidStmt = store.db.prepare<{ persistent_id: string }>(
    "SELECT persistent_id FROM tracks WHERE id = ?",
  );
  const now = new Date().toISOString();

  store.db.transaction(() => {
    for (const pl of smartRows) {
      const trackIds = evaluateSmartPlaylist(store, pl.id);
      const trackPersistentIds: string[] = [];
      for (const tid of trackIds) {
        const row = pidStmt.get(tid);
        if (row !== undefined) {
          trackPersistentIds.push(row.persistent_id);
        }
      }
      store.cloudSync.enqueueMutation(
        "playlist_smart_materialize",
        pl.persistent_id,
        { trackPersistentIds },
        now,
      );
    }
  });

  return smartRows.length;
}

/**
 * Executes the desktop → Worker metadata sync step (Spec §4.4 & §4.5):
 * 1. If initial seed or Swinsian Replace reconcile is pending, **holds back ordinary `cloud_outbox`
 *    flushes** and runs batched `POST /v1/sync/reconcile/{start,batch,finalize}` first.
 * 2. Once reconcile is clear, flushes `cloud_outbox` in strict FIFO `seq` order via
 *    `POST /v1/sync/mutations`, deleting acked `seq`s after each batch.
 */
export async function syncMetadataToCloud(
  store: NativeLibraryStore,
  client: CloudSyncClient,
  options: SyncMetadataOptions = {},
): Promise<MetadataSyncResult> {
  const reconcileBatchSize = options.reconcileBatchSize ?? DEFAULT_RECONCILE_BATCH_SIZE;
  const outboxBatchSize = options.outboxBatchSize ?? DEFAULT_OUTBOX_BATCH_SIZE;
  const signal = options.signal;

  let ranFullReconcile = false;
  let reconciledTracks = 0;
  let reconciledPlaylists = 0;

  if (store.cloudSync.isReconcileRequired()) {
    // Capture snapshot, max outbox seq, and replace generation atomically in one transaction so:
    // 1. Outbox edits already reflected in this snapshot are deleted after finalize (no double-replay).
    // 2. A concurrent Swinsian Replace with a newer generation ID is never cleared by an older reconcile.
    const captured = store.db.transaction(() => {
      const replaceGen = store.cloudSync.getConfig(CLOUD_SYNC_CONFIG_KEYS.REPLACE_PENDING);
      const isReplace = replaceGen !== null && replaceGen !== "" && replaceGen !== "0";
      const maxOutboxSeq = store.cloudSync.getMaxOutboxSeq();
      const snapshot = buildReconcileSnapshot(store);
      return { replaceGen, isReplace, maxOutboxSeq, snapshot };
    });

    const startRes = await client.reconcileStart(
      {
        expectedTrackCount: captured.snapshot.tracks.length,
        expectedPlaylistCount: captured.snapshot.playlists.length,
        resetFieldTimestamps: captured.isReplace,
      },
      signal,
    );

    for (let i = 0; i < captured.snapshot.tracks.length; i += reconcileBatchSize) {
      const slice = captured.snapshot.tracks.slice(i, i + reconcileBatchSize);
      await client.reconcileBatch(
        {
          reconcileId: startRes.reconcileId,
          resetFieldTimestamps: captured.isReplace,
          tracks: slice,
        },
        signal,
      );
      reconciledTracks += slice.length;
    }

    for (let i = 0; i < captured.snapshot.playlists.length; i += reconcileBatchSize) {
      const slice = captured.snapshot.playlists.slice(i, i + reconcileBatchSize);
      await client.reconcileBatch(
        {
          reconcileId: startRes.reconcileId,
          playlists: slice,
        },
        signal,
      );
      reconciledPlaylists += slice.length;
    }

    await client.reconcileFinalize({ reconcileId: startRes.reconcileId }, signal);

    store.db.transaction(() => {
      store.cloudSync.setConfig(CLOUD_SYNC_CONFIG_KEYS.INITIAL_SEED_DONE, "1");
      if (
        captured.isReplace &&
        store.cloudSync.getConfig(CLOUD_SYNC_CONFIG_KEYS.REPLACE_PENDING) === captured.replaceGen
      ) {
        store.cloudSync.setConfig(CLOUD_SYNC_CONFIG_KEYS.REPLACE_PENDING, "0");
      }
      store.cloudSync.deleteOutboxUpToSeq(captured.maxOutboxSeq);
    });
    ranFullReconcile = true;
  }

  let flushedMutations = 0;
  let quarantinedMutations = 0;
  const quarantineErrors: string[] = [];
  const deviceId = store.cloudSync.getOrCreateDeviceId();

  for (;;) {
    const batch = store.cloudSync.listOutboxBatch(outboxBatchSize);
    if (batch.length === 0) {
      break;
    }

    try {
      await client.postMutations(
        {
          deviceId,
          mutations: batch.map((b) => b.item),
        },
        signal,
      );

      store.cloudSync.deleteOutboxSeqs(batch.map((b) => b.seq));
      flushedMutations += batch.length;
    } catch (err) {
      // On permanent HTTP 400 validation failure, isolate bad mutation(s) one by one so
      // a single malformed entry cannot permanently jam the rest of the outbox.
      if (err instanceof CloudSyncHttpError && err.status === 400) {
        for (const entry of batch) {
          try {
            await client.postMutations({ deviceId, mutations: [entry.item] }, signal);
            store.cloudSync.deleteOutboxSeqs([entry.seq]);
            flushedMutations += 1;
          } catch (singleErr) {
            if (singleErr instanceof CloudSyncHttpError && singleErr.status === 400) {
              store.cloudSync.deleteOutboxSeqs([entry.seq]);
              quarantinedMutations += 1;
              quarantineErrors.push(
                `Quarantined invalid mutation ${entry.item.kind} (${entry.item.entityPersistentId}): ${singleErr.responseText || singleErr.message}`,
              );
            } else {
              throw singleErr;
            }
          }
        }
      } else {
        throw err;
      }
    }
  }

  store.cloudSync.setConfig(CLOUD_SYNC_CONFIG_KEYS.LAST_SYNC_AT, new Date().toISOString());

  return {
    ranFullReconcile,
    reconciledTracks,
    reconciledPlaylists,
    flushedMutations,
    quarantinedMutations,
    quarantineErrors,
  };
}
