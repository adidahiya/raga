import crypto from "node:crypto";

import {
  type LibrarySnapshot,
  type NativePlaylist,
  type RpcRequestEnvelope,
  type RpcResponseEnvelope,
  type SerializedRpcError,
  ServerEventChannel,
  type ServerEventPayloadMap,
  UtilityRpcChannel,
  type UtilityRpcRequestMap,
  type UtilityRpcResponseMap,
  type WatchedFolderRuntimeStatus,
} from "@adahiya/raga-types";
import { serializeError } from "serialize-error";

import { replaceTrackArtwork } from "./artwork/artworkPipeline.js";
import { CloudSyncController } from "./cloud/cloudSyncController.js";
import type { NativeLibraryStore } from "./db/libraryStore.js";
import { mergeDuplicates, scanDuplicates } from "./duplicates/duplicateFinder.js";
import { exportRekordboxXml } from "./export/exportRekordboxXml.js";
import { importSwinsianXml } from "./import/importSwinsianXml.js";
import {
  addTracksToPlaylist,
  createPlaylist,
  deletePlaylist,
  removeTracksFromPlaylist,
  reorderPlaylistTracks,
  updatePlaylist,
} from "./playlists/playlistOperations.js";
import {
  evaluateAllSmartPlaylistCounts,
  evaluateSmartPlaylist,
  evaluateSmartRules,
  validateSmartRules,
} from "./smartPlaylists/smartPlaylistCompiler.js";
import { applyFormatSwaps, getFormatSwapCandidates } from "./swaps/formatSwapService.js";
import {
  relinkTrackFile,
  removeTracksFromLibrary,
  restoreTracksToLibrary,
  updateTrackTags,
} from "./tags/tagService.js";
import type { VolumeStatusMonitor } from "./volumeStatus.js";
import { AppleMusicBridge } from "./wantlist/appleMusicBridge.js";
import { emitPostLibraryChangeCandidates } from "./wantlist/postReconcileHook.js";
import {
  getWantlistMatchCandidates,
  summarizeWantlistMatchCandidates,
} from "./wantlist/wantlistMatcher.js";
import { WantlistSyncScheduler } from "./wantlist/wantlistSyncScheduler.js";
import { WantlistSyncService } from "./wantlist/wantlistSyncService.js";
import { addWatchedFolder, reconcileScope, removeWatchedFolder } from "./watcher/reconcileScope.js";
import type { WatcherManager } from "./watcher/watcherManager.js";

export type PushEventEmitter = <C extends ServerEventChannel>(
  channel: C,
  data: ServerEventPayloadMap[C],
) => void;

export interface UtilityRpcRouterOptions {
  store: NativeLibraryStore;
  volumeStatus: VolumeStatusMonitor;
  emitPush: PushEventEmitter;
  artworkDir?: string;
  watcherManager?: WatcherManager;
  wantlistSyncService?: WantlistSyncService;
  wantlistSyncScheduler?: WantlistSyncScheduler;
  cloudSyncController?: CloudSyncController;
}

/**
 * Handles correlated Utility Process RPCs with a single push-only delivery path:
 * - Generates a per-boot UUID `epoch` and monotonic integer `revision`.
 * - Every library-mutating transaction increments `revision` once and emits exactly one push.
 */
export class UtilityRpcRouter {
  readonly epoch: string;
  private revision = 0;
  private readonly store: NativeLibraryStore;
  private readonly volumeStatus: VolumeStatusMonitor;
  private readonly emitPush: PushEventEmitter;
  private readonly artworkDir: string;
  private readonly watcherManager?: WatcherManager;
  private readonly wantlistSyncService: WantlistSyncService;
  private readonly wantlistSyncScheduler: WantlistSyncScheduler;
  private readonly cloudSyncController: CloudSyncController;

  constructor(options: UtilityRpcRouterOptions) {
    this.epoch = crypto.randomUUID();
    this.store = options.store;
    this.volumeStatus = options.volumeStatus;
    this.emitPush = options.emitPush;
    this.artworkDir = options.artworkDir ?? "";
    this.watcherManager = options.watcherManager;
    this.wantlistSyncService =
      options.wantlistSyncService ??
      new WantlistSyncService({
        store: options.store,
        bridge: new AppleMusicBridge(),
        emitPush: options.emitPush,
      });
    this.wantlistSyncScheduler =
      options.wantlistSyncScheduler ?? new WantlistSyncScheduler(this.wantlistSyncService);
    this.cloudSyncController =
      options.cloudSyncController ??
      new CloudSyncController({
        store: options.store,
        emitPush: options.emitPush,
      });
  }

  getRevision(): number {
    return this.revision;
  }

  nextRevision(): { epoch: string; revision: number } {
    this.revision += 1;
    return { epoch: this.epoch, revision: this.revision };
  }

  emitTracksUpserted(trackIds: number[]): void {
    const rev = this.nextRevision();
    const tracks = trackIds
      .map((id) => this.store.getTrackRowById(id))
      .filter((row): row is NonNullable<typeof row> => row?.excluded === 0)
      .map((row) => ({
        id: row.id,
        persistentId: row.persistent_id,
        location: row.location,
        volumePath: row.volume_path,
        watchedFolderId: row.watched_folder_id,
        fileStatus: row.file_status as "ok" | "missing",
        tagsDirty: row.tags_dirty === 1,
        fileSize: row.file_size,
        fileMtimeMs: row.file_mtime_ms,
        format: row.format as LibrarySnapshot["tracks"][number]["format"],
        codec: row.codec,
        bitrate: row.bitrate,
        sampleRate: row.sample_rate,
        bitDepth: row.bit_depth,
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
        volumeAdjustment: row.volume_adjustment,
        artworkHash: row.artwork_hash,
        artworkSource: row.artwork_source as "embedded" | "sidecar" | null,
        dateAdded: row.date_added,
        dateModified: row.date_modified,
      }));

    this.emitPush(ServerEventChannel.LIBRARY_TRACKS_UPSERTED, {
      ...rev,
      tracks,
      dirtyTagCount: this.store.getDirtyTagCount(),
      excludedTracksCount: this.store.getExcludedTracksCount(),
    });
  }

  emitTracksRemoved(trackIds: number[]): void {
    const rev = this.nextRevision();
    this.emitPush(ServerEventChannel.LIBRARY_TRACKS_REMOVED, {
      ...rev,
      trackIds,
      excludedTracksCount: this.store.getExcludedTracksCount(),
    });
  }

  emitPlaylistUpdated(playlist: NativePlaylist): void {
    const rev = this.nextRevision();
    this.emitPush(ServerEventChannel.LIBRARY_PLAYLIST_UPDATED, {
      ...rev,
      playlist,
    });
  }

  emitPlaylistsDeleted(playlistIds: number[]): void {
    const rev = this.nextRevision();
    this.emitPush(ServerEventChannel.LIBRARY_PLAYLISTS_DELETED, {
      ...rev,
      playlistIds,
    });
  }

  emitWatchedFoldersStatus(): void {
    const volumeStatusByPath = this.volumeStatus.refreshNow(false);
    const folders: WatchedFolderRuntimeStatus[] = this.store.getWatchedFolders().map((folder) => ({
      ...folder,
      status: volumeStatusByPath[folder.volumePath] === "offline" ? "offline" : "online",
    }));
    this.emitPush(ServerEventChannel.WATCHED_FOLDERS_STATUS_CHANGED, { folders });
  }

  buildSnapshot(): LibrarySnapshot {
    const volumeStatusByPath = this.volumeStatus.refreshNow(false);
    const watchedFolders: WatchedFolderRuntimeStatus[] = this.store
      .getWatchedFolders()
      .map((folder) => ({
        ...folder,
        status: volumeStatusByPath[folder.volumePath] === "offline" ? "offline" : "online",
      }));

    return {
      epoch: this.epoch,
      revision: this.revision,
      tracks: this.store.getAllActiveTracks(),
      excludedTracksCount: this.store.getExcludedTracksCount(),
      playlists: this.store.getAllPlaylists(),
      watchedFolders,
      volumeStatusByPath,
      flaggedFormats: this.store.getFlaggedFormats(),
      dirtyTagCount: this.store.getDirtyTagCount(),
    };
  }

  async handleEnvelope(envelope: RpcRequestEnvelope): Promise<RpcResponseEnvelope> {
    try {
      const data = await this.dispatch(envelope.channel, envelope.payload);
      return { requestId: envelope.requestId, ok: true, data };
    } catch (err) {
      const serialized = serializeError(
        err instanceof Error ? err : new Error(String(err)),
      ) as SerializedRpcError;
      return {
        requestId: envelope.requestId,
        ok: false,
        error: {
          name: serialized.name,
          message: serialized.message || "Unknown RPC error",
          code: (err as { code?: string }).code,
          stack: serialized.stack,
        },
      };
    }
  }

  private dispatch(channel: UtilityRpcChannel, payload: unknown): unknown {
    switch (channel) {
      case UtilityRpcChannel.LIBRARY_LOAD_SNAPSHOT:
        return this.buildSnapshot();

      case UtilityRpcChannel.LIBRARY_GET_SWINSIAN_IMPORT_PREFLIGHT:
        return this.store.getSwinsianImportPreflight();

      case UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML];
        const summary = importSwinsianXml(this.store, {
          filepath: req.filepath,
          mode: req.mode,
          isVolumeOnline: (v) => this.volumeStatus.isVolumeOnline(v),
        });
        this.volumeStatus.refreshNow(true);
        // Advance revision by 2 so any listening renderer triggers a clean full snapshot reload
        this.revision += 2;
        this.emitPush(ServerEventChannel.LIBRARY_TRACKS_UPSERTED, {
          epoch: this.epoch,
          revision: this.revision,
          tracks: [],
          dirtyTagCount: this.store.getDirtyTagCount(),
          excludedTracksCount: this.store.getExcludedTracksCount(),
        });
        return summary;
      }

      case UtilityRpcChannel.LIBRARY_GET_EXPORT_PREFLIGHT: {
        const req = (payload ??
          {}) as UtilityRpcRequestMap[typeof UtilityRpcChannel.LIBRARY_GET_EXPORT_PREFLIGHT];
        return this.store.getExportPreflight(req.selectedPlaylistIds);
      }

      case UtilityRpcChannel.LIBRARY_EXPORT_REKORDBOX_XML: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.LIBRARY_EXPORT_REKORDBOX_XML];
        return exportRekordboxXml(this.store, {
          outputFilepath: req.outputFilepath,
          selectedPlaylistIds: req.selectedPlaylistIds,
        });
      }

      case UtilityRpcChannel.SETTINGS_UPDATE_FLAGGED_FORMATS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.SETTINGS_UPDATE_FLAGGED_FORMATS];
        const formats = this.store.setFlaggedFormats(req.formats);
        return {
          formats,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.SETTINGS_UPDATE_FLAGGED_FORMATS];
      }

      case UtilityRpcChannel.TRACKS_LIST_REMOVED:
        return {
          tracks: this.store.getRemovedTracks(),
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.TRACKS_LIST_REMOVED];

      case UtilityRpcChannel.TRACKS_UPDATE_TAGS: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_UPDATE_TAGS];
        return updateTrackTags(this.store, this.volumeStatus, {
          trackIds: req.trackIds,
          patch: req.patch,
          userEmail: req.userEmail,
          onTrackCommitted: (trackId) => {
            this.emitTracksUpserted([trackId]);
          },
          onProgress: (progress) => {
            this.emitPush(ServerEventChannel.TRACKS_TAG_WRITE_PROGRESS, progress);
          },
        }).then((res) => {
          const wantlistCandidates = getWantlistMatchCandidates(this.store);
          this.emitPush(
            ServerEventChannel.WANTLIST_MATCH_CANDIDATES_UPDATED,
            summarizeWantlistMatchCandidates(wantlistCandidates),
          );
          return res;
        });
      }

      case UtilityRpcChannel.TRACKS_REPLACE_ARTWORK: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_REPLACE_ARTWORK];
        return replaceTrackArtwork(this.store, this.volumeStatus, {
          trackId: req.trackId,
          imageBytes: Buffer.from(req.imageBytesBase64, "base64"),
          mimeType: req.mimeType,
          artworkDir: this.artworkDir,
        }).then((res) => {
          this.emitTracksUpserted([req.trackId]);
          return res;
        });
      }

      case UtilityRpcChannel.TRACKS_REMOVE_FROM_LIBRARY: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_REMOVE_FROM_LIBRARY];
        const { removedCount } = removeTracksFromLibrary(this.store, req.trackIds);
        if (removedCount > 0) {
          this.emitTracksRemoved(req.trackIds);
        }
        return {
          removedCount,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.TRACKS_REMOVE_FROM_LIBRARY];
      }

      case UtilityRpcChannel.TRACKS_RESTORE_TO_LIBRARY: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_RESTORE_TO_LIBRARY];
        const { restoredCount } = restoreTracksToLibrary(this.store, req.trackIds);
        if (restoredCount > 0) {
          this.emitTracksUpserted(req.trackIds);
        }
        return {
          restoredCount,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.TRACKS_RESTORE_TO_LIBRARY];
      }

      case UtilityRpcChannel.TRACKS_RELINK_FILE: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_RELINK_FILE];
        return relinkTrackFile(this.store, this.volumeStatus, {
          trackId: req.trackId,
          newFilepath: req.newFilepath,
        }).then(() => {
          this.emitTracksUpserted([req.trackId]);
          return {
            ok: true,
          } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.TRACKS_RELINK_FILE];
        });
      }

      case UtilityRpcChannel.PLAYLISTS_CREATE: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_CREATE];
        if (req.kind === "smart") {
          if (req.smartRules === undefined) {
            throw new Error("Smart playlists require valid smartRules");
          }
          const validation = validateSmartRules(req.smartRules);
          if (!validation.valid) {
            throw new Error(validation.errors.join("; "));
          }
        }
        const { playlistId, playlist } = createPlaylist(this.store, req);
        this.emitPlaylistUpdated(playlist);
        return {
          playlistId,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.PLAYLISTS_CREATE];
      }

      case UtilityRpcChannel.PLAYLISTS_UPDATE: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_UPDATE];
        if (req.smartRules !== undefined) {
          const validation = validateSmartRules(req.smartRules);
          if (!validation.valid) {
            throw new Error(validation.errors.join("; "));
          }
        }
        const playlist = updatePlaylist(this.store, req);
        this.emitPlaylistUpdated(playlist);
        return {
          ok: true,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.PLAYLISTS_UPDATE];
      }

      case UtilityRpcChannel.PLAYLISTS_DELETE: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_DELETE];
        const { deletedPlaylistIds } = deletePlaylist(this.store, req.playlistId);
        this.emitPlaylistsDeleted(deletedPlaylistIds);
        return {
          deletedPlaylistIds,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.PLAYLISTS_DELETE];
      }

      case UtilityRpcChannel.PLAYLISTS_ADD_TRACKS: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_ADD_TRACKS];
        const { addedCount, playlist } = addTracksToPlaylist(
          this.store,
          req.playlistId,
          req.trackIds,
        );
        if (addedCount > 0) {
          this.emitPlaylistUpdated(playlist);
        }
        return {
          addedCount,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.PLAYLISTS_ADD_TRACKS];
      }

      case UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS];
        const { removedCount, playlist } = removeTracksFromPlaylist(
          this.store,
          req.playlistId,
          req.trackIds,
        );
        if (removedCount > 0) {
          this.emitPlaylistUpdated(playlist);
        }
        return {
          removedCount,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS];
      }

      case UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS];
        const playlist = reorderPlaylistTracks(this.store, req.playlistId, req.trackIds);
        this.emitPlaylistUpdated(playlist);
        return {
          ok: true,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS];
      }

      case UtilityRpcChannel.TRACKS_GET_FORMAT_SWAP_CANDIDATES:
        return {
          candidates: getFormatSwapCandidates(this.store),
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.TRACKS_GET_FORMAT_SWAP_CANDIDATES];

      case UtilityRpcChannel.TRACKS_APPLY_FORMAT_SWAPS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_APPLY_FORMAT_SWAPS];
        return applyFormatSwaps(this.store, this.volumeStatus, {
          pairs: req.pairs,
          oldFileAction: req.oldFileAction,
          onTrackRemoved: (trackId) => {
            this.emitTracksRemoved([trackId]);
          },
          onTrackUpdated: (trackId) => {
            this.emitTracksUpserted([trackId]);
          },
        }).then((res) => {
          emitPostLibraryChangeCandidates(this.store, this.emitPush);
          return {
            appliedCount: res.appliedCount,
          } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.TRACKS_APPLY_FORMAT_SWAPS];
        });
      }

      case UtilityRpcChannel.WATCHED_FOLDERS_ADD: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WATCHED_FOLDERS_ADD];
        const { folderId, folder } = addWatchedFolder(this.store, req);
        this.volumeStatus.refreshNow(true);
        this.watcherManager?.attachFolder(folder);
        return reconcileScope(this.store, this.volumeStatus, {
          folders: [folder],
          artworkDir: this.artworkDir,
          onTrackCommitted: (trackId) => {
            this.emitTracksUpserted([trackId]);
          },
          onProgress: (progress) => {
            this.emitPush(ServerEventChannel.WATCHER_SCAN_PROGRESS, progress);
          },
        }).then(() => {
          this.emitWatchedFoldersStatus();
          emitPostLibraryChangeCandidates(this.store, this.emitPush);
          return {
            folderId,
          } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WATCHED_FOLDERS_ADD];
        });
      }

      case UtilityRpcChannel.WATCHED_FOLDERS_REMOVE: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WATCHED_FOLDERS_REMOVE];
        this.watcherManager?.detachFolder(req.folderId);
        const { removedTrackIds } = removeWatchedFolder(this.store, req);
        if (removedTrackIds.length > 0) {
          this.emitTracksRemoved(removedTrackIds);
        }
        this.emitWatchedFoldersStatus();
        return {
          ok: true,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WATCHED_FOLDERS_REMOVE];
      }

      case UtilityRpcChannel.WATCHED_FOLDERS_RESCAN: {
        const req = (payload ??
          {}) as UtilityRpcRequestMap[typeof UtilityRpcChannel.WATCHED_FOLDERS_RESCAN];
        const targetFolders =
          req.folderId !== undefined
            ? this.store.getWatchedFolders().filter((f) => f.id === req.folderId)
            : undefined;
        return reconcileScope(this.store, this.volumeStatus, {
          folders: targetFolders,
          bypassCircuitBreaker: req.bypassCircuitBreaker,
          artworkDir: this.artworkDir,
          onTrackCommitted: (trackId) => {
            this.emitTracksUpserted([trackId]);
          },
          onProgress: (progress) => {
            this.emitPush(ServerEventChannel.WATCHER_SCAN_PROGRESS, progress);
          },
        }).then(() => {
          this.emitWatchedFoldersStatus();
          emitPostLibraryChangeCandidates(this.store, this.emitPush);
          return {
            ok: true,
          } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WATCHED_FOLDERS_RESCAN];
        });
      }

      case UtilityRpcChannel.SMART_PLAYLISTS_EVALUATE: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.SMART_PLAYLISTS_EVALUATE];
        const trackIds = evaluateSmartPlaylist(this.store, req.playlistId);
        return {
          epoch: this.epoch,
          revision: this.revision,
          playlistId: req.playlistId,
          trackIds,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.SMART_PLAYLISTS_EVALUATE];
      }

      case UtilityRpcChannel.SMART_PLAYLISTS_PREVIEW: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.SMART_PLAYLISTS_PREVIEW];
        const trackIds = evaluateSmartRules(this.store, req.rules, {
          sortBy: req.sortBy ?? null,
          sortDir: req.sortDir ?? null,
          limit: req.limit ?? null,
        });
        return {
          count: trackIds.length,
          sampleTrackIds: trackIds.slice(0, 50),
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.SMART_PLAYLISTS_PREVIEW];
      }

      case UtilityRpcChannel.SMART_PLAYLISTS_COUNTS:
        return {
          epoch: this.epoch,
          revision: this.revision,
          countsByPlaylistId: evaluateAllSmartPlaylistCounts(this.store),
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.SMART_PLAYLISTS_COUNTS];

      case UtilityRpcChannel.DUPLICATES_SCAN: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.DUPLICATES_SCAN];
        return {
          groups: scanDuplicates(this.store, req.mode),
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.DUPLICATES_SCAN];
      }

      case UtilityRpcChannel.DUPLICATES_MERGE: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.DUPLICATES_MERGE];
        const merged = mergeDuplicates(this.store, req);
        if (merged.tombstonedTrackIds.length > 0) {
          this.emitTracksRemoved(merged.tombstonedTrackIds);
        }
        this.emitTracksUpserted([merged.keepTrackId]);
        if (merged.affectedPlaylistIds.length > 0) {
          const playlistsById = new Map(this.store.getAllPlaylists().map((p) => [p.id, p]));
          for (const playlistId of merged.affectedPlaylistIds) {
            const updatedPl = playlistsById.get(playlistId);
            if (updatedPl !== undefined) {
              this.emitPlaylistUpdated(updatedPl);
            }
          }
        }
        return {
          droppedFilePaths: merged.droppedFilePaths,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.DUPLICATES_MERGE];
      }

      case UtilityRpcChannel.WANTLIST_LOAD_SNAPSHOT: {
        const ds = this.wantlistSyncService.wantlistStore;
        return {
          items: ds.listVisibleItems(),
          baselineSkippedCount: ds.getBaselineSkippedCount(),
          sources: ds.listSources(),
          matchCandidates: getWantlistMatchCandidates(this.store),
          settings: ds.getSettings(),
          syncStatus: this.wantlistSyncService.getSyncStatus(),
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_LOAD_SNAPSHOT];
      }

      case UtilityRpcChannel.WANTLIST_LIST_APPLE_MUSIC_PLAYLISTS: {
        const req = (payload ??
          {}) as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_LIST_APPLE_MUSIC_PLAYLISTS];
        return this.wantlistSyncService.bridge.isMusicAppRunning().then(async (running) => {
          if (!running && req?.allowLaunch !== true) {
            return {
              playlists: [],
              musicRunning: false,
            } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_LIST_APPLE_MUSIC_PLAYLISTS];
          }
          const playlists = await this.wantlistSyncService.bridge.listPlaylists();
          return {
            playlists,
            musicRunning: true,
          } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_LIST_APPLE_MUSIC_PLAYLISTS];
        });
      }

      case UtilityRpcChannel.WANTLIST_UPDATE_SOURCES: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_UPDATE_SOURCES];
        const ds = this.wantlistSyncService.wantlistStore;
        for (const s of req.sources) {
          ds.upsertSource({
            kind: s.kind,
            name: s.name,
            externalId: s.externalId ?? null,
            enabled: s.enabled,
            initialCutoffDays: s.initialCutoffDays,
          });
        }
        this.wantlistSyncService.emitWantlistState();
        return {
          sources: ds.listSources(),
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_UPDATE_SOURCES];
      }

      case UtilityRpcChannel.WANTLIST_UPDATE_SETTINGS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_UPDATE_SETTINGS];
        const settings = this.wantlistSyncService.wantlistStore.updateSettings(req);
        return {
          settings,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_UPDATE_SETTINGS];
      }

      case UtilityRpcChannel.WANTLIST_SYNC_NOW: {
        const req = (payload ??
          {}) as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_SYNC_NOW];
        return this.wantlistSyncService.syncSources({
          sourceIds: req.sourceIds,
          allowLaunch: req.allowLaunch,
          isManual: true,
        });
      }

      case UtilityRpcChannel.WANTLIST_MAYBE_AUTO_SYNC:
        return this.wantlistSyncScheduler.maybeAutoSync();

      case UtilityRpcChannel.WANTLIST_PROMOTE_BASELINE: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_PROMOTE_BASELINE];
        const promotedCount = this.wantlistSyncService.wantlistStore.promoteBaseline({
          sourceId: req.sourceId,
          cutoffDays: req.cutoffDays,
        });
        this.wantlistSyncService.emitWantlistState();
        return {
          promotedCount,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_PROMOTE_BASELINE];
      }

      case UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM];
        const item = this.wantlistSyncService.wantlistStore.addManualItem(req);
        this.wantlistSyncService.emitWantlistState();
        return {
          item,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM];
      }

      case UtilityRpcChannel.WANTLIST_UPDATE_ITEM: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_UPDATE_ITEM];
        const item = this.wantlistSyncService.wantlistStore.updateItem(req.itemId, req.patch);
        this.wantlistSyncService.emitWantlistState();
        return {
          item,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_UPDATE_ITEM];
      }

      case UtilityRpcChannel.WANTLIST_DISMISS_ITEMS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_DISMISS_ITEMS];
        const dismissedCount = this.wantlistSyncService.wantlistStore.dismissItems(req.itemIds);
        this.wantlistSyncService.emitWantlistState();
        return {
          dismissedCount,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_DISMISS_ITEMS];
      }

      case UtilityRpcChannel.WANTLIST_RESTORE_ITEMS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_RESTORE_ITEMS];
        const restoredCount = this.wantlistSyncService.wantlistStore.restoreItems(req.itemIds);
        this.wantlistSyncService.emitWantlistState();
        return {
          restoredCount,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_RESTORE_ITEMS];
      }

      case UtilityRpcChannel.WANTLIST_CONFIRM_MATCHES: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_CONFIRM_MATCHES];
        const confirmedCount = this.wantlistSyncService.wantlistStore.confirmMatches(req.pairs);
        this.wantlistSyncService.emitWantlistState();
        return {
          confirmedCount,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_CONFIRM_MATCHES];
      }

      case UtilityRpcChannel.WANTLIST_REJECT_MATCH: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_REJECT_MATCH];
        const rejected = this.wantlistSyncService.wantlistStore.rejectMatch(
          req.itemId,
          req.trackId,
        );
        this.wantlistSyncService.emitWantlistState();
        return {
          rejected,
        } satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_REJECT_MATCH];
      }

      case UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC];
        return this.wantlistSyncService.bridge
          .playTrack(req.externalId, req.playlistHint)
          .then((played) => ({
            played,
          })) satisfies Promise<
          UtilityRpcResponseMap[typeof UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC]
        >;
      }

      case UtilityRpcChannel.CLOUD_GET_STATUS: {
        return this.cloudSyncController.getStatus() satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.CLOUD_GET_STATUS];
      }

      case UtilityRpcChannel.CLOUD_UPDATE_CONFIG: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.CLOUD_UPDATE_CONFIG];
        return this.cloudSyncController.updateConfig(
          req,
        ) satisfies UtilityRpcResponseMap[typeof UtilityRpcChannel.CLOUD_UPDATE_CONFIG];
      }

      case UtilityRpcChannel.CLOUD_SYNC_NOW: {
        return this.cloudSyncController.syncNow() satisfies Promise<
          UtilityRpcResponseMap[typeof UtilityRpcChannel.CLOUD_SYNC_NOW]
        >;
      }

      default:
        throw new Error(`RPC channel '${String(channel)}' is not yet implemented`);
    }
  }
}
