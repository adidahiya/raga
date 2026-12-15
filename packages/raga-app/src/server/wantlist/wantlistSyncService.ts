import {
  ServerEventChannel,
  type WantlistSource,
  type WantlistSyncStatus,
  type WantlistSyncSummary,
} from "@adahiya/raga-types";

import { log } from "../common/serverLogger.js";
import type { NativeLibraryStore } from "../db/libraryStore.js";
import type { PushEventEmitter } from "../rpcRouter.js";
import {
  type AppleMusicBridge,
  AppleMusicBridgeError,
  type AppleMusicTrackRecord,
} from "./appleMusicBridge.js";
import { getWantlistMatchCandidates, summarizeWantlistMatchCandidates } from "./wantlistMatcher.js";
import {
  computeWantlistNormalizedFields,
  type WantlistItemRow,
  WantlistStore,
} from "./wantlistStore.js";

const FLOOD_GUARD_MIN_UNSEEN = 50;
const FLOOD_GUARD_OLD_RATIO = 0.75;
const DEFAULT_FAVORITES_PLAYLIST_NAME = "Favorite Songs";

export interface WantlistSyncOptions {
  sourceIds?: readonly number[];
  allowLaunch?: boolean;
  isManual: boolean;
  now?: Date;
}

interface InFlightSync {
  promise: Promise<WantlistSyncSummary>;
  allowLaunch: boolean;
  sourceIds?: readonly number[];
}

function inFlightCoversRequest(inFlight: InFlightSync, next: WantlistSyncOptions): boolean {
  const nextAllowLaunch = next.allowLaunch === true;
  if (nextAllowLaunch && !inFlight.allowLaunch) {
    return false;
  }
  if (inFlight.sourceIds === undefined) {
    return true;
  }
  if (next.sourceIds === undefined) {
    return false;
  }
  const activeSet = new Set(inFlight.sourceIds);
  return next.sourceIds.every((id) => activeSet.has(id));
}

export class WantlistSyncService {
  readonly store: NativeLibraryStore;
  readonly wantlistStore: WantlistStore;
  readonly bridge: AppleMusicBridge;
  private readonly emitPush: PushEventEmitter;
  private inFlightSync: InFlightSync | null = null;
  private syncStatus: WantlistSyncStatus = {
    isSyncing: false,
    lastSyncAt: null,
  };

  constructor(options: {
    store: NativeLibraryStore;
    bridge: AppleMusicBridge;
    emitPush: PushEventEmitter;
  }) {
    this.store = options.store;
    this.wantlistStore = new WantlistStore(options.store);
    this.bridge = options.bridge;
    this.emitPush = options.emitPush;
  }

  get isSyncing(): boolean {
    return this.inFlightSync !== null;
  }

  getSyncStatus(): WantlistSyncStatus {
    return { ...this.syncStatus };
  }

  emitWantlistState(): void {
    const items = this.wantlistStore.listVisibleItems();
    const baselineSkippedCount = this.wantlistStore.getBaselineSkippedCount();
    const sources = this.wantlistStore.listSources();
    const matchCandidates = getWantlistMatchCandidates(this.store);

    this.emitPush(ServerEventChannel.WANTLIST_STATE_UPDATED, {
      items,
      baselineSkippedCount,
      sources,
      matchCandidates,
    });
    this.emitPush(
      ServerEventChannel.WANTLIST_MATCH_CANDIDATES_UPDATED,
      summarizeWantlistMatchCandidates(matchCandidates),
    );
  }

  private setSyncStatus(next: WantlistSyncStatus): void {
    this.syncStatus = next;
    this.emitPush(ServerEventChannel.WANTLIST_SYNC_STATUS_CHANGED, next);
  }

  /**
   * Serializes concurrent sync requests behind an in-process async mutex.
   * Coalesces only when the in-flight sync covers the new request's `allowLaunch`
   * and `sourceIds` scope; otherwise awaits the in-flight sync and then runs the new one.
   */
  async syncSources(options: WantlistSyncOptions): Promise<WantlistSyncSummary> {
    while (this.inFlightSync !== null) {
      if (inFlightCoversRequest(this.inFlightSync, options)) {
        return this.inFlightSync.promise;
      }
      await this.inFlightSync.promise.catch(() => undefined);
    }

    const runPromise = this.runSyncInternal(options).finally(() => {
      if (this.inFlightSync?.promise === runPromise) {
        this.inFlightSync = null;
      }
    });
    this.inFlightSync = {
      promise: runPromise,
      allowLaunch: options.allowLaunch === true,
      sourceIds: options.sourceIds,
    };
    return runPromise;
  }

  private async runSyncInternal(options: WantlistSyncOptions): Promise<WantlistSyncSummary> {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();

    // Zero-launch guard
    const running = await this.bridge.isMusicAppRunning();
    if (!running && !options.allowLaunch) {
      return {
        outcome: "music_not_running",
        addedToAcquireCount: 0,
        baselineSkippedCount: 0,
        updatedMetadataCount: 0,
        markedUnfavoritedCount: 0,
        floodGuardTriggered: false,
        floodGuardSkippedCount: 0,
        matchCandidateCounts: summarizeWantlistMatchCandidates(
          getWantlistMatchCandidates(this.store),
        ),
      };
    }

    this.setSyncStatus({
      isSyncing: true,
      lastSyncAt: this.syncStatus.lastSyncAt,
    });

    try {
      let sources = this.wantlistStore.listSources();

      // First-time default source seeding (manual Sync Now ONLY)
      if (sources.length === 0 && options.isManual) {
        const playlists = await this.bridge.listPlaylists();
        const defaultPlaylist =
          playlists.find((p) => p.name === DEFAULT_FAVORITES_PLAYLIST_NAME) ??
          playlists.find(
            (p) => p.name.toLowerCase() === DEFAULT_FAVORITES_PLAYLIST_NAME.toLowerCase(),
          );
        if (defaultPlaylist !== undefined) {
          this.wantlistStore.upsertSource({
            kind: "apple_music_playlist",
            name: defaultPlaylist.name,
            externalId: defaultPlaylist.persistentId,
            enabled: true,
            initialCutoffDays: this.wantlistStore.getSettings().defaultCutoffDays,
          });
          sources = this.wantlistStore.listSources();
        }
      }

      const enabledSourceIds = new Set(sources.filter((s) => s.enabled).map((s) => s.id));
      const targetSources = sources.filter(
        (s) => s.enabled && (options.sourceIds === undefined || options.sourceIds.includes(s.id)),
      );

      let addedToAcquireCount = 0;
      let baselineSkippedCount = 0;
      let updatedMetadataCount = 0;
      let markedUnfavoritedCount = 0;
      let floodGuardTriggered = false;
      let floodGuardSkippedCount = 0;

      const isFullEnabledSync = options.sourceIds === undefined;
      const seenExternalIdsAcrossAllSources = new Set<string>();
      let allSourcesComplete = targetSources.length > 0;

      for (const source of targetSources) {
        const result = await this.bridge.fetchPlaylistTracks({
          externalId: source.externalId,
          name: source.name,
        });

        const isValidBaselineRead =
          result.resolvedBy !== "not_found" &&
          result.completeRead &&
          result.expectedCount > 0 &&
          result.rawCount === result.expectedCount;

        if (source.baselineInitializedAt === null && !isValidBaselineRead) {
          const errMsg =
            result.resolvedBy === "not_found"
              ? `Playlist "${source.name}" was not found in Music.app.`
              : `Incomplete or empty playlist read (${String(result.rawCount)}/${String(result.expectedCount)}) — baseline not initialized.`;
          this.store.db
            .prepare(
              `UPDATE wantlist_sources
               SET last_sync_at = ?, last_sync_error = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(nowIso, errMsg, nowIso, source.id);
          allSourcesComplete = false;
          continue;
        }

        if (result.resolvedBy === "not_found") {
          const errMsg = `Playlist "${source.name}" was not found in Music.app.`;
          this.store.db
            .prepare(
              `UPDATE wantlist_sources
               SET last_sync_at = ?, last_sync_error = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(nowIso, errMsg, nowIso, source.id);
          allSourcesComplete = false;
          continue;
        }

        let syncError: string | null = null;
        if (!result.completeRead) {
          allSourcesComplete = false;
          syncError = `Incomplete playlist read (${String(result.rawCount)}/${String(result.expectedCount)}) — unfavorited check skipped.`;
        }

        const perSource = this.applySourceBatch(source, result.tracks, {
          resolvedExternalId: result.resolvedExternalId,
          resolvedName: result.resolvedName,
          now,
          nowIso,
          initializeBaseline: source.baselineInitializedAt === null && isValidBaselineRead,
          syncError,
          enabledSourceIds,
        });

        addedToAcquireCount += perSource.addedToAcquireCount;
        baselineSkippedCount += perSource.baselineSkippedCount;
        updatedMetadataCount += perSource.updatedMetadataCount;
        if (perSource.floodGuardTriggered) {
          floodGuardTriggered = true;
          floodGuardSkippedCount += perSource.floodGuardSkippedCount;
        }

        for (const t of result.tracks) {
          if (t.persistentId.length > 0) {
            seenExternalIdsAcrossAllSources.add(t.persistentId);
          }
        }
      }

      // Mark open apple_music items removed from all enabled sources (never delete!)
      if (isFullEnabledSync && allSourcesComplete) {
        const openAppleItems = this.store.db
          .prepare<{
            id: number;
            external_id: string | null;
            removed_from_source_at: string | null;
          }>(
            `SELECT id, external_id, removed_from_source_at FROM wantlist_items
             WHERE source_kind = 'apple_music'
               AND status = 'to_acquire'
               AND external_id IS NOT NULL`,
          )
          .all();

        this.store.db.transaction(() => {
          const markStmt = this.store.db.prepare(
            "UPDATE wantlist_items SET removed_from_source_at = ?, updated_at = ? WHERE id = ?",
          );
          for (const item of openAppleItems) {
            if (
              item.external_id !== null &&
              !seenExternalIdsAcrossAllSources.has(item.external_id) &&
              item.removed_from_source_at === null
            ) {
              markStmt.run(nowIso, nowIso, item.id);
              markedUnfavoritedCount += 1;
            }
          }
        });
      }

      const candidates = getWantlistMatchCandidates(this.store);
      const matchCandidateCounts = summarizeWantlistMatchCandidates(candidates);

      this.setSyncStatus({
        isSyncing: false,
        lastSyncAt: nowIso,
        floodGuardSkippedCount: floodGuardTriggered ? floodGuardSkippedCount : undefined,
      });
      this.emitWantlistState();

      return {
        outcome: "synced",
        addedToAcquireCount,
        baselineSkippedCount,
        updatedMetadataCount,
        markedUnfavoritedCount,
        floodGuardTriggered,
        floodGuardSkippedCount,
        matchCandidateCounts,
      };
    } catch (err) {
      const errorCode = err instanceof AppleMusicBridgeError ? err.code : "SYNC_FAILED";
      const errorMessage = err instanceof Error ? err.message : String(err);
      log.warn(`Wantlist sync failed (${errorCode}): ${errorMessage}`);
      this.setSyncStatus({
        isSyncing: false,
        lastSyncAt: this.syncStatus.lastSyncAt,
        errorCode,
        errorMessage,
      });
      throw err;
    }
  }

  private applySourceBatch(
    source: WantlistSource,
    rawTracks: readonly AppleMusicTrackRecord[],
    ctx: {
      resolvedExternalId: string | null;
      resolvedName: string | null;
      now: Date;
      nowIso: string;
      initializeBaseline: boolean;
      syncError: string | null;
      enabledSourceIds: ReadonlySet<number>;
    },
  ): {
    addedToAcquireCount: number;
    baselineSkippedCount: number;
    updatedMetadataCount: number;
    floodGuardTriggered: boolean;
    floodGuardSkippedCount: number;
  } {
    // Deduplicate tracks by persistentId (first occurrence wins) because Music.app user playlists
    // can list the same track more than once; prevents UNIQUE constraint rollback and skewed flood ratios.
    const seenTrackIds = new Set<string>();
    const tracks: AppleMusicTrackRecord[] = [];
    for (const t of rawTracks) {
      if (t.persistentId.length === 0 || seenTrackIds.has(t.persistentId)) {
        continue;
      }
      seenTrackIds.add(t.persistentId);
      tracks.push(t);
    }

    const cutoffIso =
      source.initialCutoffDays === null
        ? null
        : new Date(ctx.now.getTime() - source.initialCutoffDays * 86_400_000).toISOString();

    const existingRows = this.store.db
      .prepare<WantlistItemRow>(
        "SELECT * FROM wantlist_items WHERE source_kind = 'apple_music' AND external_id IS NOT NULL",
      )
      .all();
    const existingByExternalId = new Map<string, WantlistItemRow>();
    for (const row of existingRows) {
      if (row.external_id !== null) {
        existingByExternalId.set(row.external_id, row);
      }
    }

    const unseenTracks = tracks.filter(
      (t) => t.persistentId.length > 0 && !existingByExternalId.has(t.persistentId),
    );

    // Flood guard on subsequent syncs for already-initialized sources
    let floodGuardTriggered = false;
    if (
      source.baselineInitializedAt !== null &&
      cutoffIso !== null &&
      unseenTracks.length >= FLOOD_GUARD_MIN_UNSEEN
    ) {
      const oldUnseenCount = unseenTracks.filter(
        (t) => t.dateAdded !== null && t.dateAdded < cutoffIso,
      ).length;
      if (oldUnseenCount / unseenTracks.length >= FLOOD_GUARD_OLD_RATIO) {
        floodGuardTriggered = true;
      }
    }

    const applyCutoff = ctx.initializeBaseline || floodGuardTriggered;
    const playlistName = ctx.resolvedName ?? source.name;

    let addedToAcquireCount = 0;
    let baselineSkippedCount = 0;
    let updatedMetadataCount = 0;
    let floodGuardSkippedCount = 0;

    this.store.db.transaction(() => {
      const updateStmt = this.store.db.prepare(
        `UPDATE wantlist_items
         SET source_id = $sourceId, source_playlist_name = $sourcePlaylistName,
             title = $title, artist = $artist, album = $album, album_artist = $albumArtist,
             genre = $genre, year = $year, duration_ms = $durationMs,
             cloud_status = $cloudStatus,
             source_date_added = COALESCE($sourceDateAdded, source_date_added),
             removed_from_source_at = NULL,
             norm_title = $normTitle, norm_artist = $normArtist,
             core_title = $coreTitle, remix_signature = $remixSignature,
             updated_at = $updatedAt
         WHERE id = $id`,
      );
      const insertStmt = this.store.db.prepare(
        `INSERT INTO wantlist_items (
           source_kind, source_id, source_playlist_name, external_id, status,
           title, artist, album, album_artist, genre, year, duration_ms, cloud_status, source_date_added,
           notes, norm_title, norm_artist, core_title, remix_signature, created_at, updated_at
         ) VALUES (
           'apple_music', $sourceId, $sourcePlaylistName, $externalId, $status,
           $title, $artist, $album, $albumArtist, $genre, $year, $durationMs, $cloudStatus, $sourceDateAdded,
           '', $normTitle, $normArtist, $coreTitle, $remixSignature, $createdAt, $updatedAt
         )`,
      );

      for (const track of tracks) {
        if (track.persistentId.length === 0) {
          continue;
        }
        const norm = computeWantlistNormalizedFields(track.artist, track.title);
        const existing = existingByExternalId.get(track.persistentId);

        if (existing !== undefined) {
          const keepExistingSource =
            existing.source_id !== null &&
            existing.source_id !== source.id &&
            ctx.enabledSourceIds.has(existing.source_id);
          const nextSourceId = keepExistingSource ? existing.source_id : source.id;
          const nextPlaylistName = keepExistingSource
            ? existing.source_playlist_name
            : playlistName;
          updateStmt.run({
            $id: existing.id,
            $sourceId: nextSourceId,
            $sourcePlaylistName: nextPlaylistName,
            $title: track.title,
            $artist: track.artist,
            $album: track.album,
            $albumArtist: track.albumArtist,
            $genre: track.genre,
            $year: track.year,
            $durationMs: track.durationMs,
            $cloudStatus: track.cloudStatus,
            $sourceDateAdded: track.dateAdded,
            $normTitle: norm.normTitle,
            $normArtist: norm.normArtist,
            $coreTitle: norm.coreTitle,
            $remixSignature: norm.remixSignature,
            $updatedAt: ctx.nowIso,
          });
          updatedMetadataCount += 1;
          continue;
        }

        const isPreCutoff =
          applyCutoff &&
          cutoffIso !== null &&
          track.dateAdded !== null &&
          track.dateAdded < cutoffIso;
        const status = isPreCutoff ? "baseline_skipped" : "to_acquire";

        insertStmt.run({
          $sourceId: source.id,
          $sourcePlaylistName: playlistName,
          $externalId: track.persistentId,
          $status: status,
          $title: track.title,
          $artist: track.artist,
          $album: track.album,
          $albumArtist: track.albumArtist,
          $genre: track.genre,
          $year: track.year,
          $durationMs: track.durationMs,
          $cloudStatus: track.cloudStatus,
          $sourceDateAdded: track.dateAdded,
          $normTitle: norm.normTitle,
          $normArtist: norm.normArtist,
          $coreTitle: norm.coreTitle,
          $remixSignature: norm.remixSignature,
          $createdAt: ctx.nowIso,
          $updatedAt: ctx.nowIso,
        });

        if (status === "baseline_skipped") {
          baselineSkippedCount += 1;
          if (floodGuardTriggered) {
            floodGuardSkippedCount += 1;
          }
        } else {
          addedToAcquireCount += 1;
        }
      }

      this.store.db
        .prepare(
          `UPDATE wantlist_sources
           SET external_id = COALESCE($externalId, external_id),
               name = $name,
               baseline_initialized_at = COALESCE(baseline_initialized_at, $baselineInitializedAt),
               last_sync_at = $lastSyncAt,
               last_sync_track_count = $lastSyncTrackCount,
               last_sync_error = $lastSyncError,
               updated_at = $updatedAt
           WHERE id = $id`,
        )
        .run({
          $id: source.id,
          $externalId: ctx.resolvedExternalId,
          $name: playlistName,
          $baselineInitializedAt: ctx.initializeBaseline ? ctx.nowIso : null,
          $lastSyncAt: ctx.nowIso,
          $lastSyncTrackCount: tracks.length,
          $lastSyncError: ctx.syncError,
          $updatedAt: ctx.nowIso,
        });
    });

    return {
      addedToAcquireCount,
      baselineSkippedCount,
      updatedMetadataCount,
      floodGuardTriggered,
      floodGuardSkippedCount,
    };
  }
}
