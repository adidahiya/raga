/**
 * Web-compatible API implementation that provides the same interface as the Electron API
 * (including correlated `request`, `invokeMain`, and push-only `epoch`/`revision` sync)
 * for standalone browser development (`yarn dev:web`).
 */

import {
  type AppleMusicPlaylistInfo,
  ClientEventChannel,
  type LibrarySnapshot,
  MainInvokeChannel,
  type NativePlaylist,
  type NativeTrack,
  ServerEventChannel,
  type ServerEventPayloadMap,
  UtilityRpcChannel,
  type UtilityRpcRequestMap,
  type UtilityRpcResponseMap,
  type WantlistItem,
  type WantlistMatchCandidate,
  type WantlistSettings,
  type WantlistSource,
  type WantlistSyncStatus,
} from "@adahiya/raga-types";
import { Roarr } from "roarr";

import { generateMockNativeLibrary } from "./common/mockNativeLibrary";
import { generateMockWantlistSeed } from "./common/mockWantlist";

const log = Roarr.child({ module: "webApi" });

type ServerEventCallback<T = unknown> = (event: unknown, payload: T) => void;

export interface WebContextBridgeApi {
  platform: "darwin" | "win32" | "linux" | "web";

  // Correlated RPC & Main invoke methods (Phase 1b)
  request: <C extends UtilityRpcChannel>(
    channel: C,
    payload?: UtilityRpcRequestMap[C],
    options?: { timeoutMs?: number },
  ) => Promise<UtilityRpcResponseMap[C]>;
  invokeMain: <TRes = unknown>(channel: MainInvokeChannel, payload?: unknown) => Promise<TRes>;

  // Event listener methods
  send: (channel: ClientEventChannel, ...args: unknown[]) => void;
  handle: <T = unknown>(channel: ServerEventChannel, callback: ServerEventCallback<T>) => void;
  handleOnce: <T = unknown>(channel: ServerEventChannel, callback: (payload: T) => void) => void;
  removeHandler: <T = unknown>(
    channel: ServerEventChannel,
    callback: ServerEventCallback<T>,
  ) => void;
  waitForResponse: <T = unknown>(
    channel: ServerEventChannel,
    timeoutMs?: number,
    requestId?: string,
  ) => () => Promise<T>;

  // File operations
  getFilePath: (file: File | null | undefined) => string | undefined;

  // Web-mode test helper to toggle external volume offline state
  toggleSimulatedVolumeOffline?: (volumePath: string) => void;
}

class MockLibraryBackend {
  readonly epoch = `web-epoch-${Date.now().toString(36)}`;
  private revision = 0;
  private tracks: NativeTrack[];
  private removedTracks: NativeTrack[] = [];
  private playlists: NativePlaylist[];
  private watchedFolders: LibrarySnapshot["watchedFolders"];
  private volumeStatusByPath: Record<string, "online" | "offline">;
  private flaggedFormats: LibrarySnapshot["flaggedFormats"];
  private wantlistSources: WantlistSource[];
  private wantlistAvailablePlaylists: AppleMusicPlaylistInfo[];
  private wantlistItems: WantlistItem[];
  private wantlistBaselineSkippedCount: number;
  private wantlistSettings: WantlistSettings;
  private wantlistSyncStatus: WantlistSyncStatus;
  private wantlistCandidates: WantlistMatchCandidate[];
  private wantlistRejectedKeys = new Set<string>();
  private cloudSyncState = {
    enabled: false,
    configured: false,
    workerBaseUrl: "",
    isSyncing: false,
    syncedCount: 0,
    pendingCount: 0,
    errorCount: 0,
    outboxPendingCount: 0,
    lastSyncAt: null as string | null,
    lastError: null as string | null,
  };
  private cloudTokenConfigured = false;

  setCloudTokenConfigured(configured: boolean): void {
    this.cloudTokenConfigured = configured;
    this.cloudSyncState.configured =
      this.cloudSyncState.workerBaseUrl.trim().length > 0 && configured;
    this.emitPush(ServerEventChannel.CLOUD_SYNC_STATUS_CHANGED, {
      ...this.cloudSyncState,
      pendingCount: this.cloudSyncState.enabled
        ? Math.max(0, this.tracks.length - this.cloudSyncState.syncedCount)
        : 0,
    });
  }

  isCloudTokenConfigured(): boolean {
    return this.cloudTokenConfigured;
  }
  private nextWantlistId = 200;
  private readonly emitPush: <C extends ServerEventChannel>(
    channel: C,
    payload: ServerEventPayloadMap[C],
  ) => void;

  constructor(
    emitPush: <C extends ServerEventChannel>(channel: C, payload: ServerEventPayloadMap[C]) => void,
  ) {
    this.emitPush = emitPush;
    const seed = generateMockNativeLibrary();
    this.tracks = seed.tracks;
    this.playlists = seed.playlists;
    this.watchedFolders = seed.watchedFolders;
    this.volumeStatusByPath = { ...seed.volumeStatusByPath };
    this.flaggedFormats = [...seed.flaggedFormats];

    const wantlistSeed = generateMockWantlistSeed(this.tracks);
    this.wantlistSources = wantlistSeed.sources;
    this.wantlistAvailablePlaylists = wantlistSeed.availablePlaylists;
    this.wantlistItems = wantlistSeed.items;
    this.wantlistBaselineSkippedCount = wantlistSeed.baselineSkippedCount;
    this.wantlistSettings = wantlistSeed.settings;
    this.wantlistSyncStatus = wantlistSeed.syncStatus;
    this.wantlistCandidates = wantlistSeed.initialCandidates;
  }

  private getActiveWantlistCandidates(): WantlistMatchCandidate[] {
    const openIds = new Set(
      this.wantlistItems.filter((i) => i.status === "to_acquire").map((i) => i.id),
    );
    return this.wantlistCandidates.filter(
      (c) =>
        openIds.has(c.wantlistItemId) &&
        !this.wantlistRejectedKeys.has(`${String(c.wantlistItemId)}::${c.trackPersistentId}`),
    );
  }

  private emitWantlistState(): void {
    const matchCandidates = this.getActiveWantlistCandidates();
    this.emitPush(ServerEventChannel.WANTLIST_STATE_UPDATED, {
      items: this.wantlistItems.map((i) => ({ ...i })),
      baselineSkippedCount: this.wantlistBaselineSkippedCount,
      sources: this.wantlistSources.map((s) => ({ ...s })),
      matchCandidates: matchCandidates.map((c) => ({ ...c })),
    });
    const highCount = matchCandidates.filter((c) => c.confidence === "high").length;
    this.emitPush(ServerEventChannel.WANTLIST_MATCH_CANDIDATES_UPDATED, {
      highCount,
      possibleCount: matchCandidates.length - highCount,
      totalCount: matchCandidates.length,
    });
  }

  private nextRev() {
    this.revision += 1;
    return { epoch: this.epoch, revision: this.revision };
  }

  getSnapshot(): LibrarySnapshot {
    return {
      epoch: this.epoch,
      revision: this.revision,
      tracks: this.tracks.map((t) => ({ ...t })),
      excludedTracksCount: this.removedTracks.length,
      playlists: this.playlists.map((p) => ({ ...p, trackIds: [...p.trackIds] })),
      watchedFolders: this.watchedFolders.map((f) => ({ ...f })),
      volumeStatusByPath: { ...this.volumeStatusByPath },
      flaggedFormats: [...this.flaggedFormats],
      dirtyTagCount: this.tracks.filter((t) => t.tagsDirty).length,
    };
  }

  toggleSimulatedVolumeOffline(volumePath: string): void {
    const current = this.volumeStatusByPath[volumePath] ?? "online";
    const next = current === "online" ? "offline" : "online";
    this.volumeStatusByPath = {
      ...this.volumeStatusByPath,
      [volumePath]: next,
    };
    this.watchedFolders = this.watchedFolders.map((folder) =>
      folder.volumePath === volumePath ? { ...folder, status: next } : folder,
    );
    this.emitPush(ServerEventChannel.VOLUME_STATUS_CHANGED, {
      volumeStatusByPath: { ...this.volumeStatusByPath },
    });
    this.emitPush(ServerEventChannel.WATCHED_FOLDERS_STATUS_CHANGED, {
      folders: this.watchedFolders.map((f) => ({ ...f })),
    });
  }

  handleRequest<C extends UtilityRpcChannel>(
    channel: C,
    payload?: UtilityRpcRequestMap[C],
  ): Promise<UtilityRpcResponseMap[C]> {
    switch (channel) {
      case UtilityRpcChannel.LIBRARY_LOAD_SNAPSHOT:
        return Promise.resolve(this.getSnapshot() as unknown as UtilityRpcResponseMap[C]);

      case UtilityRpcChannel.LIBRARY_GET_SWINSIAN_IMPORT_PREFLIGHT:
        return Promise.resolve({
          hasExistingLibrary: this.tracks.length > 0,
          existingTrackCount: this.tracks.length,
          ragaCreatedPlaylistCount: this.playlists.filter((p) => p.origin === "raga").length,
          smartPlaylistCount: this.playlists.filter((p) => p.kind === "smart").length,
          editedTracksSinceImportCount: 0,
          dirtyTagCount: this.tracks.filter((t) => t.tagsDirty).length,
          lastSwinsianImportAt: this.tracks.length > 0 ? new Date().toISOString() : null,
        } as unknown as UtilityRpcResponseMap[C]);

      case UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML];
        this.revision += 2;
        this.emitPush(ServerEventChannel.LIBRARY_TRACKS_UPSERTED, {
          epoch: this.epoch,
          revision: this.revision,
          tracks: [],
          dirtyTagCount: this.tracks.filter((t) => t.tagsDirty).length,
          excludedTracksCount: this.removedTracks.length,
        });
        return Promise.resolve({
          importedTracksCount: this.tracks.length,
          importedPlaylistsCount: this.playlists.filter((p) => p.kind === "manual").length,
          importedFoldersCount: this.playlists.filter((p) => p.kind === "folder").length,
          dedupedPlaylistEntriesCount: 0,
          duplicateLocationCount: 0,
          danglingTrackRefsCount: 0,
          backupPath: req.mode === "replace" ? "/tmp/raga-backups/raga-backup-pre-import.db" : null,
          suggestedWatchedFolders: [
            {
              path: "/Users/dj/Music",
              volumePath: "/",
              label: "Music",
              trackCount: Math.ceil(this.tracks.length / 2),
            },
            {
              path: "/Volumes/DJ_SSD/Music",
              volumePath: "/Volumes/DJ_SSD",
              label: "DJ_SSD",
              trackCount: Math.floor(this.tracks.length / 2),
            },
          ],
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.LIBRARY_GET_EXPORT_PREFLIGHT: {
        const flaggedCounts: Record<string, number> = {};
        for (const t of this.tracks) {
          if (this.flaggedFormats.includes(t.format)) {
            flaggedCounts[t.format] = (flaggedCounts[t.format] ?? 0) + 1;
          }
        }
        return Promise.resolve({
          totalTracks: this.tracks.length,
          playlistCount: this.playlists.length,
          flaggedCounts,
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.SETTINGS_UPDATE_FLAGGED_FORMATS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.SETTINGS_UPDATE_FLAGGED_FORMATS];
        this.flaggedFormats = [...req.formats];
        return Promise.resolve({
          formats: [...this.flaggedFormats],
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.TRACKS_LIST_REMOVED:
        return Promise.resolve({
          tracks: this.removedTracks.map((t) => ({ ...t })),
        } as unknown as UtilityRpcResponseMap[C]);

      case UtilityRpcChannel.TRACKS_UPDATE_TAGS: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_UPDATE_TAGS];
        const updated: NativeTrack[] = [];
        for (const id of req.trackIds) {
          const track = this.tracks.find((t) => t.id === id);
          if (track === undefined) continue;
          const isOffline = this.volumeStatusByPath[track.volumePath] === "offline";
          Object.assign(track, req.patch, {
            tagsDirty: isOffline ? true : false,
            dateModified: new Date().toISOString(),
          });
          updated.push({ ...track });
        }
        if (updated.length > 0) {
          this.emitPush(ServerEventChannel.LIBRARY_TRACKS_UPSERTED, {
            ...this.nextRev(),
            tracks: updated,
            dirtyTagCount: this.tracks.filter((t) => t.tagsDirty).length,
            excludedTracksCount: this.removedTracks.length,
          });
        }
        return Promise.resolve({ errors: [] } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.TRACKS_REMOVE_FROM_LIBRARY: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_REMOVE_FROM_LIBRARY];
        const toRemove = this.tracks.filter((t) => req.trackIds.includes(t.id));
        this.tracks = this.tracks.filter((t) => !req.trackIds.includes(t.id));
        this.removedTracks.push(...toRemove);
        for (const p of this.playlists) {
          if (p.kind === "manual") {
            p.trackIds = p.trackIds.filter((id) => !req.trackIds.includes(id));
          }
        }
        if (toRemove.length > 0) {
          this.emitPush(ServerEventChannel.LIBRARY_TRACKS_REMOVED, {
            ...this.nextRev(),
            trackIds: toRemove.map((t) => t.id),
            excludedTracksCount: this.removedTracks.length,
          });
        }
        return Promise.resolve({
          removedCount: toRemove.length,
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.TRACKS_RESTORE_TO_LIBRARY: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_RESTORE_TO_LIBRARY];
        const toRestore = this.removedTracks.filter((t) => req.trackIds.includes(t.id));
        this.removedTracks = this.removedTracks.filter((t) => !req.trackIds.includes(t.id));
        this.tracks.push(...toRestore);
        if (toRestore.length > 0) {
          this.emitPush(ServerEventChannel.LIBRARY_TRACKS_UPSERTED, {
            ...this.nextRev(),
            tracks: toRestore.map((t) => ({ ...t })),
            dirtyTagCount: this.tracks.filter((t) => t.tagsDirty).length,
            excludedTracksCount: this.removedTracks.length,
          });
        }
        return Promise.resolve({
          restoredCount: toRestore.length,
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.PLAYLISTS_CREATE: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_CREATE];
        const nextId = this.playlists.reduce((max, p) => Math.max(max, p.id), 0) + 1;
        const playlist: NativePlaylist = {
          id: nextId,
          persistentId: nextId.toString(16).padStart(16, "0"),
          name: req.name.trim(),
          kind: req.kind,
          origin: "raga",
          parentId: req.parentId ?? null,
          sortOrder: this.playlists.length,
          description: req.description ?? "",
          trackIds: [],
          smartRules: req.smartRules,
          smartSortBy: req.smartSortBy ?? null,
          smartSortDir: req.smartSortDir ?? null,
          smartLimit: req.smartLimit ?? null,
        };
        this.playlists.push(playlist);
        this.emitPush(ServerEventChannel.LIBRARY_PLAYLIST_UPDATED, {
          ...this.nextRev(),
          playlist: { ...playlist, trackIds: [...playlist.trackIds] },
        });
        return Promise.resolve({ playlistId: nextId } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.PLAYLISTS_UPDATE: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_UPDATE];
        const playlist = this.playlists.find((p) => p.id === req.playlistId);
        if (playlist === undefined) {
          return Promise.reject(new Error(`Playlist ${String(req.playlistId)} not found`));
        }
        if (req.name !== undefined) playlist.name = req.name.trim();
        if (req.parentId !== undefined) playlist.parentId = req.parentId;
        if (req.sortOrder !== undefined) playlist.sortOrder = req.sortOrder;
        if (req.description !== undefined) playlist.description = req.description;
        if (req.smartRules !== undefined) playlist.smartRules = req.smartRules;
        if (req.smartSortBy !== undefined) playlist.smartSortBy = req.smartSortBy;
        if (req.smartSortDir !== undefined) playlist.smartSortDir = req.smartSortDir;
        if (req.smartLimit !== undefined) playlist.smartLimit = req.smartLimit;
        this.emitPush(ServerEventChannel.LIBRARY_PLAYLIST_UPDATED, {
          ...this.nextRev(),
          playlist: { ...playlist, trackIds: [...playlist.trackIds] },
        });
        return Promise.resolve({ ok: true } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.PLAYLISTS_DELETE: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_DELETE];
        const toDelete = new Set<number>([req.playlistId]);
        let added = true;
        while (added) {
          added = false;
          for (const p of this.playlists) {
            if (p.parentId !== null && toDelete.has(p.parentId) && !toDelete.has(p.id)) {
              toDelete.add(p.id);
              added = true;
            }
          }
        }
        const deletedPlaylistIds = Array.from(toDelete);
        this.playlists = this.playlists.filter((p) => !toDelete.has(p.id));
        this.emitPush(ServerEventChannel.LIBRARY_PLAYLISTS_DELETED, {
          ...this.nextRev(),
          playlistIds: deletedPlaylistIds,
        });
        return Promise.resolve({
          deletedPlaylistIds,
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.PLAYLISTS_ADD_TRACKS: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_ADD_TRACKS];
        const playlist = this.playlists.find((p) => p.id === req.playlistId);
        if (playlist === undefined) {
          return Promise.reject(new Error(`Playlist ${String(req.playlistId)} not found`));
        }
        let addedCount = 0;
        for (const id of req.trackIds) {
          if (!playlist.trackIds.includes(id)) {
            playlist.trackIds.push(id);
            addedCount += 1;
          }
        }
        if (addedCount > 0) {
          this.emitPush(ServerEventChannel.LIBRARY_PLAYLIST_UPDATED, {
            ...this.nextRev(),
            playlist: { ...playlist, trackIds: [...playlist.trackIds] },
          });
        }
        return Promise.resolve({ addedCount } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS];
        const playlist = this.playlists.find((p) => p.id === req.playlistId);
        if (playlist === undefined) {
          return Promise.reject(new Error(`Playlist ${String(req.playlistId)} not found`));
        }
        const before = playlist.trackIds.length;
        playlist.trackIds = playlist.trackIds.filter((id) => !req.trackIds.includes(id));
        const removedCount = before - playlist.trackIds.length;
        if (removedCount > 0) {
          this.emitPush(ServerEventChannel.LIBRARY_PLAYLIST_UPDATED, {
            ...this.nextRev(),
            playlist: { ...playlist, trackIds: [...playlist.trackIds] },
          });
        }
        return Promise.resolve({ removedCount } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS];
        const playlist = this.playlists.find((p) => p.id === req.playlistId);
        if (playlist === undefined) {
          return Promise.reject(new Error(`Playlist ${String(req.playlistId)} not found`));
        }
        const curr = new Set(playlist.trackIds);
        const next = new Set(req.trackIds);
        if (
          req.trackIds.length !== playlist.trackIds.length ||
          curr.size !== next.size ||
          !req.trackIds.every((id) => curr.has(id))
        ) {
          const err = new Error("PLAYLIST_MEMBERSHIP_CHANGED") as Error & { code: string };
          err.code = "PLAYLIST_MEMBERSHIP_CHANGED";
          return Promise.reject(err);
        }
        playlist.trackIds = [...req.trackIds];
        this.emitPush(ServerEventChannel.LIBRARY_PLAYLIST_UPDATED, {
          ...this.nextRev(),
          playlist: { ...playlist, trackIds: [...playlist.trackIds] },
        });
        return Promise.resolve({ ok: true } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.SMART_PLAYLISTS_EVALUATE: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.SMART_PLAYLISTS_EVALUATE];
        // Deterministic fixture subset in web mode (spec §1.4: no parallel JS Smart Playlist evaluator)
        const trackIds = this.tracks
          .filter((t) => t.rating >= 80)
          .slice(0, 12)
          .map((t) => t.id);
        return Promise.resolve({
          epoch: this.epoch,
          revision: this.revision,
          playlistId: req.playlistId,
          trackIds,
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.SMART_PLAYLISTS_PREVIEW: {
        // Deterministic fixture subset in web mode (spec §1.4: no parallel JS Smart Playlist evaluator)
        const sampleTrackIds = this.tracks
          .filter((t) => t.rating >= 80)
          .slice(0, 12)
          .map((t) => t.id);
        return Promise.resolve({
          count: sampleTrackIds.length,
          sampleTrackIds,
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.DUPLICATES_SCAN: {
        const buckets = new Map<string, NativeTrack[]>();
        for (const t of this.tracks) {
          const key = `${t.artist.toLowerCase().trim()}::${t.title.toLowerCase().trim()}`;
          const list = buckets.get(key) ?? [];
          list.push(t);
          buckets.set(key, list);
        }
        const groups = Array.from(buckets.entries())
          .filter(([, list]) => list.length >= 2)
          .map(([key, list]) => ({
            key,
            recommendedKeepTrackId: list[0].id,
            trackIds: list.map((t) => t.id),
          }));
        // If seed library has no natural duplicates, expose first two tracks as a synthetic demo group when >= 2 tracks exist
        if (groups.length === 0 && this.tracks.length >= 2) {
          groups.push({
            key: "demo-duplicate-group",
            recommendedKeepTrackId: this.tracks[0].id,
            trackIds: [this.tracks[0].id, this.tracks[1].id],
          });
        }
        return Promise.resolve({ groups } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.DUPLICATES_MERGE: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.DUPLICATES_MERGE];
        const dropSet = new Set(req.dropTrackIds);
        const removed: number[] = [];
        const droppedFilePaths: string[] = [];
        const remaining: NativeTrack[] = [];
        for (const t of this.tracks) {
          if (dropSet.has(t.id)) {
            this.removedTracks.push({ ...t });
            removed.push(t.id);
            droppedFilePaths.push(t.location);
          } else {
            remaining.push(t);
          }
        }
        this.tracks = remaining;
        if (removed.length > 0) {
          this.emitPush(ServerEventChannel.LIBRARY_TRACKS_REMOVED, {
            ...this.nextRev(),
            trackIds: removed,
            excludedTracksCount: this.removedTracks.length,
          });
        }
        return Promise.resolve({ droppedFilePaths } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.TRACKS_GET_FORMAT_SWAP_CANDIDATES: {
        const flaggedSet = new Set(this.flaggedFormats);
        const flagged = this.tracks.filter((t) => flaggedSet.has(t.format));
        const targets = this.tracks.filter((t) => !flaggedSet.has(t.format));
        const candidates = [];
        if (flagged.length > 0 && targets.length > 0) {
          candidates.push({
            oldTrackId: flagged[0].id,
            newTrackId: targets[0].id,
            confidence: "high" as const,
            reason: `Format upgrade (${flagged[0].format.toUpperCase()} -> ${targets[0].format.toUpperCase()})`,
          });
        }
        return Promise.resolve({ candidates } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.TRACKS_APPLY_FORMAT_SWAPS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_APPLY_FORMAT_SWAPS];
        const updated: NativeTrack[] = [];
        const removedIds: number[] = [];
        for (const pair of req.pairs) {
          const oldTrack = this.tracks.find((t) => t.id === pair.oldTrackId);
          const newTrack = this.tracks.find((t) => t.id === pair.newTrackId);
          if (oldTrack !== undefined && newTrack !== undefined) {
            oldTrack.location = newTrack.location;
            oldTrack.format = newTrack.format;
            oldTrack.bitrate = newTrack.bitrate;
            updated.push({ ...oldTrack });
            removedIds.push(newTrack.id);
          }
        }
        if (removedIds.length > 0) {
          const dropSet = new Set(removedIds);
          this.tracks = this.tracks.filter((t) => !dropSet.has(t.id));
          this.emitPush(ServerEventChannel.LIBRARY_TRACKS_REMOVED, {
            ...this.nextRev(),
            trackIds: removedIds,
            excludedTracksCount: this.removedTracks.length,
          });
        }
        if (updated.length > 0) {
          this.emitPush(ServerEventChannel.LIBRARY_TRACKS_UPSERTED, {
            ...this.nextRev(),
            tracks: updated,
            excludedTracksCount: this.removedTracks.length,
            dirtyTagCount: this.tracks.filter((t) => t.tagsDirty).length,
          });
        }
        return Promise.resolve({
          appliedCount: updated.length,
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.TRACKS_REPLACE_ARTWORK: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.TRACKS_REPLACE_ARTWORK];
        const track = this.tracks.find((t) => t.id === req.trackId);
        if (track === undefined) {
          return Promise.reject(new Error(`Track ${String(req.trackId)} not found`));
        }
        const artworkHash = `custom-${String(req.trackId)}-${Date.now().toString(16)}`;
        track.artworkHash = artworkHash;
        track.artworkSource = "embedded";
        this.emitPush(ServerEventChannel.LIBRARY_TRACKS_UPSERTED, {
          ...this.nextRev(),
          tracks: [{ ...track }],
          excludedTracksCount: this.removedTracks.length,
          dirtyTagCount: this.tracks.filter((t) => t.tagsDirty).length,
        });
        return Promise.resolve({ artworkHash } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WATCHED_FOLDERS_ADD: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WATCHED_FOLDERS_ADD];
        const folderId = Math.max(0, ...this.watchedFolders.map((f) => f.id)) + 1;
        const parts = req.folderPath.split("/").filter(Boolean);
        const trimmedLabel = req.label?.trim();
        const label =
          trimmedLabel !== undefined && trimmedLabel.length > 0
            ? trimmedLabel
            : (parts[parts.length - 1] ?? req.folderPath);
        const volumePath =
          parts.length >= 2 && parts[0] === "Volumes" ? `/Volumes/${parts[1]}` : "/";
        const now = new Date().toISOString();
        this.watchedFolders = [
          ...this.watchedFolders,
          {
            id: folderId,
            path: req.folderPath,
            locationKey: req.folderPath.toLowerCase(),
            volumePath,
            label,
            enabled: true,
            lastScanAt: now,
            createdAt: now,
            status: this.volumeStatusByPath[volumePath] === "offline" ? "offline" : "online",
          },
        ];
        this.emitPush(ServerEventChannel.WATCHED_FOLDERS_STATUS_CHANGED, {
          folders: this.watchedFolders.map((f) => ({ ...f })),
        });
        return Promise.resolve({ folderId } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WATCHED_FOLDERS_REMOVE: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WATCHED_FOLDERS_REMOVE];
        this.watchedFolders = this.watchedFolders.filter((f) => f.id !== req.folderId);
        this.emitPush(ServerEventChannel.WATCHED_FOLDERS_STATUS_CHANGED, {
          folders: this.watchedFolders.map((f) => ({ ...f })),
        });
        return Promise.resolve({ ok: true } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WATCHED_FOLDERS_RESCAN: {
        const now = new Date().toISOString();
        this.watchedFolders = this.watchedFolders.map((f) => ({ ...f, lastScanAt: now }));
        this.emitPush(ServerEventChannel.WATCHED_FOLDERS_STATUS_CHANGED, {
          folders: this.watchedFolders.map((f) => ({ ...f })),
        });
        return Promise.resolve({ ok: true } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.SMART_PLAYLISTS_COUNTS: {
        const countsByPlaylistId: Record<number, number> = {};
        for (const p of this.playlists) {
          if (p.kind === "smart") {
            countsByPlaylistId[p.id] = this.tracks
              .filter((t) => t.rating >= 80)
              .slice(0, 12).length;
          }
        }
        return Promise.resolve({
          epoch: this.epoch,
          revision: this.revision,
          countsByPlaylistId,
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_LOAD_SNAPSHOT:
        return Promise.resolve({
          items: this.wantlistItems.map((i) => ({ ...i })),
          baselineSkippedCount: this.wantlistBaselineSkippedCount,
          sources: this.wantlistSources.map((s) => ({ ...s })),
          matchCandidates: this.getActiveWantlistCandidates().map((c) => ({ ...c })),
          settings: { ...this.wantlistSettings },
          syncStatus: { ...this.wantlistSyncStatus },
        } as unknown as UtilityRpcResponseMap[C]);

      case UtilityRpcChannel.WANTLIST_LIST_APPLE_MUSIC_PLAYLISTS:
        return Promise.resolve({
          playlists: this.wantlistAvailablePlaylists.map((p) => ({ ...p })),
          musicRunning: true,
        } as unknown as UtilityRpcResponseMap[C]);

      case UtilityRpcChannel.WANTLIST_UPDATE_SOURCES: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_UPDATE_SOURCES];
        const now = new Date().toISOString();
        for (const incoming of req.sources) {
          const existing = this.wantlistSources.find(
            (s) =>
              (incoming.externalId !== undefined &&
                incoming.externalId !== null &&
                s.externalId === incoming.externalId) ||
              s.name === incoming.name,
          );
          if (existing !== undefined) {
            existing.enabled = incoming.enabled;
            existing.initialCutoffDays = incoming.initialCutoffDays;
            existing.updatedAt = now;
          } else {
            this.wantlistSources.push({
              id: this.wantlistSources.length + 1,
              kind: incoming.kind,
              name: incoming.name,
              externalId: incoming.externalId ?? null,
              enabled: incoming.enabled,
              initialCutoffDays: incoming.initialCutoffDays,
              baselineInitializedAt: null,
              lastSyncAt: null,
              lastSyncTrackCount: null,
              lastSyncError: null,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
        this.emitWantlistState();
        return Promise.resolve({
          sources: this.wantlistSources.map((s) => ({ ...s })),
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_UPDATE_SETTINGS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_UPDATE_SETTINGS];
        this.wantlistSettings = {
          ...this.wantlistSettings,
          ...req,
        };
        return Promise.resolve({
          settings: { ...this.wantlistSettings },
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_SYNC_NOW:
      case UtilityRpcChannel.WANTLIST_MAYBE_AUTO_SYNC: {
        const now = new Date().toISOString();
        this.wantlistSyncStatus = { isSyncing: false, lastSyncAt: now };
        this.emitPush(ServerEventChannel.WANTLIST_SYNC_STATUS_CHANGED, {
          ...this.wantlistSyncStatus,
        });
        this.emitWantlistState();
        const candidates = this.getActiveWantlistCandidates();
        const highCount = candidates.filter((c) => c.confidence === "high").length;
        return Promise.resolve({
          outcome: "synced",
          addedToAcquireCount: 0,
          baselineSkippedCount: 0,
          updatedMetadataCount: this.wantlistItems.length,
          markedUnfavoritedCount: 0,
          floodGuardTriggered: false,
          floodGuardSkippedCount: 0,
          matchCandidateCounts: {
            highCount,
            possibleCount: candidates.length - highCount,
            totalCount: candidates.length,
          },
        } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_PROMOTE_BASELINE: {
        const promotedCount = Math.min(this.wantlistBaselineSkippedCount, 3);
        this.wantlistBaselineSkippedCount = Math.max(
          0,
          this.wantlistBaselineSkippedCount - promotedCount,
        );
        const now = new Date().toISOString();
        for (let i = 0; i < promotedCount; i += 1) {
          const id = this.nextWantlistId;
          this.nextWantlistId += 1;
          this.wantlistItems.unshift({
            id,
            sourceKind: "apple_music",
            sourceId: 1,
            sourcePlaylistName: "Favorite Songs",
            externalId: `AM_PROMOTED_${String(id)}`,
            status: "to_acquire",
            title: `Archived Favorite #${String(i + 1)}`,
            artist: "Theo Parrish",
            album: "Sound Signature",
            albumArtist: "Theo Parrish",
            genre: "Deep House",
            year: 2005,
            durationMs: 420_000,
            cloudStatus: "subscription",
            sourceDateAdded: now,
            notes: "",
            matchedTrackId: null,
            matchedTrackPersistentId: null,
            acquiredAt: null,
            dismissedAt: null,
            removedFromSourceAt: null,
            createdAt: now,
            updatedAt: now,
          });
        }
        this.emitWantlistState();
        return Promise.resolve({ promotedCount } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_ADD_MANUAL_ITEM];
        const now = new Date().toISOString();
        const id = this.nextWantlistId;
        this.nextWantlistId += 1;
        const item: WantlistItem = {
          id,
          sourceKind: "manual",
          sourceId: null,
          sourcePlaylistName: null,
          externalId: null,
          status: "to_acquire",
          title: req.title.trim(),
          artist: req.artist.trim(),
          album: (req.album ?? "").trim(),
          albumArtist: "",
          genre: "",
          year: null,
          durationMs: null,
          cloudStatus: null,
          sourceDateAdded: now,
          notes: (req.notes ?? "").trim(),
          matchedTrackId: null,
          matchedTrackPersistentId: null,
          acquiredAt: null,
          dismissedAt: null,
          removedFromSourceAt: null,
          createdAt: now,
          updatedAt: now,
        };
        this.wantlistItems.unshift(item);
        this.emitWantlistState();
        return Promise.resolve({ item } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_UPDATE_ITEM: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_UPDATE_ITEM];
        const existing = this.wantlistItems.find((i) => i.id === req.itemId);
        if (existing === undefined) {
          return Promise.reject(new Error(`Wantlist item ${String(req.itemId)} not found`));
        }
        Object.assign(existing, req.patch, { updatedAt: new Date().toISOString() });
        this.emitWantlistState();
        return Promise.resolve({ item: { ...existing } } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_DISMISS_ITEMS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_DISMISS_ITEMS];
        const now = new Date().toISOString();
        let dismissedCount = 0;
        for (const item of this.wantlistItems) {
          if (req.itemIds.includes(item.id) && item.status !== "dismissed") {
            item.status = "dismissed";
            item.dismissedAt = now;
            item.updatedAt = now;
            dismissedCount += 1;
          }
        }
        this.emitWantlistState();
        return Promise.resolve({ dismissedCount } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_RESTORE_ITEMS: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_RESTORE_ITEMS];
        const now = new Date().toISOString();
        let restoredCount = 0;
        for (const item of this.wantlistItems) {
          if (req.itemIds.includes(item.id) && item.status !== "to_acquire") {
            item.status = "to_acquire";
            item.matchedTrackId = null;
            item.matchedTrackPersistentId = null;
            item.acquiredAt = null;
            item.dismissedAt = null;
            item.updatedAt = now;
            restoredCount += 1;
          }
        }
        this.emitWantlistState();
        return Promise.resolve({ restoredCount } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_CONFIRM_MATCHES: {
        const req =
          payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_CONFIRM_MATCHES];
        const now = new Date().toISOString();
        let confirmedCount = 0;
        for (const pair of req.pairs) {
          const item = this.wantlistItems.find((i) => i.id === pair.itemId);
          const track = this.tracks.find((t) => t.id === pair.trackId);
          if (item !== undefined && track !== undefined && item.status === "to_acquire") {
            item.status = "acquired";
            item.matchedTrackId = track.id;
            item.matchedTrackPersistentId = track.persistentId;
            item.acquiredAt = now;
            item.updatedAt = now;
            confirmedCount += 1;
          }
        }
        this.emitWantlistState();
        return Promise.resolve({ confirmedCount } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_REJECT_MATCH: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.WANTLIST_REJECT_MATCH];
        const track = this.tracks.find((t) => t.id === req.trackId);
        if (track !== undefined) {
          this.wantlistRejectedKeys.add(`${String(req.itemId)}::${track.persistentId}`);
          this.emitWantlistState();
          return Promise.resolve({ rejected: true } as unknown as UtilityRpcResponseMap[C]);
        }
        return Promise.resolve({ rejected: false } as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC:
        return Promise.resolve({ played: true } as unknown as UtilityRpcResponseMap[C]);

      case UtilityRpcChannel.CLOUD_GET_STATUS:
        return Promise.resolve({
          ...this.cloudSyncState,
          configured:
            this.cloudSyncState.workerBaseUrl.trim().length > 0 && this.cloudTokenConfigured,
          pendingCount: this.cloudSyncState.enabled
            ? Math.max(0, this.tracks.length - this.cloudSyncState.syncedCount)
            : 0,
        } as unknown as UtilityRpcResponseMap[C]);

      case UtilityRpcChannel.CLOUD_UPDATE_CONFIG: {
        const req = payload as UtilityRpcRequestMap[typeof UtilityRpcChannel.CLOUD_UPDATE_CONFIG];
        if (req.enabled !== undefined) {
          this.cloudSyncState.enabled = req.enabled;
        }
        if (req.workerBaseUrl !== undefined) {
          this.cloudSyncState.workerBaseUrl = req.workerBaseUrl.trim().replace(/\/+$/, "");
        }
        this.cloudSyncState.configured =
          this.cloudSyncState.workerBaseUrl.length > 0 && this.cloudTokenConfigured;
        const snapshot = {
          ...this.cloudSyncState,
          pendingCount: this.cloudSyncState.enabled
            ? Math.max(0, this.tracks.length - this.cloudSyncState.syncedCount)
            : 0,
        };
        this.emitPush(ServerEventChannel.CLOUD_SYNC_STATUS_CHANGED, snapshot);
        return Promise.resolve(snapshot as unknown as UtilityRpcResponseMap[C]);
      }

      case UtilityRpcChannel.CLOUD_SYNC_NOW: {
        const activeCount = this.tracks.length;
        this.cloudSyncState.syncedCount = activeCount;
        this.cloudSyncState.pendingCount = 0;
        this.cloudSyncState.outboxPendingCount = 0;
        this.cloudSyncState.lastSyncAt = new Date().toISOString();
        this.cloudSyncState.lastError = null;
        const snapshot = {
          ...this.cloudSyncState,
          configured: this.cloudSyncState.workerBaseUrl.length > 0 && this.cloudTokenConfigured,
        };
        this.emitPush(ServerEventChannel.CLOUD_SYNC_STATUS_CHANGED, snapshot);
        return Promise.resolve(snapshot as unknown as UtilityRpcResponseMap[C]);
      }

      default:
        return Promise.reject(new Error(`[WebApi] Unhandled RPC channel: ${channel}`));
    }
  }
}

class WebApi implements WebContextBridgeApi {
  platform: "darwin" | "win32" | "linux" | "web" = "web";

  private listeners = new Map<ServerEventChannel, Set<ServerEventCallback>>();
  private onceListeners = new Map<ServerEventChannel, Set<(payload: unknown) => void>>();
  private readonly backend: MockLibraryBackend;

  constructor() {
    this.backend = new MockLibraryBackend((channel, payload) => {
      this.emit(channel, payload);
    });
  }

  private emit<C extends ServerEventChannel>(channel: C, payload: ServerEventPayloadMap[C]): void {
    const persistent = this.listeners.get(channel);
    if (persistent !== undefined) {
      for (const cb of persistent) {
        cb({}, payload);
      }
    }
    const once = this.onceListeners.get(channel);
    if (once !== undefined) {
      this.onceListeners.delete(channel);
      for (const cb of once) {
        cb(payload);
      }
    }
  }

  request<C extends UtilityRpcChannel>(
    channel: C,
    payload?: UtilityRpcRequestMap[C],
  ): Promise<UtilityRpcResponseMap[C]> {
    return this.backend.handleRequest(channel, payload);
  }

  invokeMain<TRes = unknown>(channel: MainInvokeChannel, payload?: unknown): Promise<TRes> {
    if (channel === MainInvokeChannel.SHELL_OPEN_EXTERNAL) {
      const url = (payload as { url?: string } | undefined)?.url;
      if (typeof url === "string" && url.startsWith("https://") && typeof window !== "undefined") {
        window.open(url, "_blank", "noopener,noreferrer");
      }
      return Promise.resolve({ opened: true } as TRes);
    }
    if (channel === MainInvokeChannel.SHELL_REVEAL_FILES) {
      const filepaths = (payload as { filepaths?: string[] } | undefined)?.filepaths ?? [];
      return Promise.resolve({ revealed: filepaths.length } as TRes);
    }
    if (channel === MainInvokeChannel.CLOUD_SET_API_TOKEN) {
      this.backend.setCloudTokenConfigured(true);
      return Promise.resolve({ configured: true } as TRes);
    }
    if (channel === MainInvokeChannel.CLOUD_CLEAR_API_TOKEN) {
      this.backend.setCloudTokenConfigured(false);
      return Promise.resolve({ configured: false } as TRes);
    }
    if (channel === MainInvokeChannel.CLOUD_GET_TOKEN_STATUS) {
      return Promise.resolve({ configured: this.backend.isCloudTokenConfigured() } as TRes);
    }
    log.warn({ channel }, `[WebApi] invokeMain called with channel: ${channel}`);
    return Promise.resolve(null as TRes);
  }

  private emitAsync(channel: ServerEventChannel, payload?: unknown): void {
    // Use a macrotask so callers invoking send() followed by waitForResponse() (e.g. Effection call)
    // have already registered their listener before the mock response fires.
    setTimeout(() => {
      const persistent = this.listeners.get(channel);
      if (persistent !== undefined) {
        for (const cb of persistent) {
          cb({}, payload);
        }
      }
      const once = this.onceListeners.get(channel);
      if (once !== undefined) {
        this.onceListeners.delete(channel);
        for (const cb of once) {
          cb(payload);
        }
      }
    }, 0);
  }

  send(channel: ClientEventChannel, ...args: unknown[]): void {
    switch (channel) {
      case ClientEventChannel.AUDIO_FILES_SERVER_START:
        this.emitAsync(ServerEventChannel.AUDIO_FILES_SERVER_STARTED, {
          audioConverterTemporaryFolder: "/__fixtures__/converted",
        });
        break;
      case ClientEventChannel.AUDIO_FILES_SERVER_STOP:
        this.emitAsync(ServerEventChannel.AUDIO_FILES_SERVER_READY_FOR_RESTART);
        break;
      case ClientEventChannel.WRITE_AUDIO_FILE_TAG: {
        const opts = args[0] as { requestId?: unknown } | undefined;
        const requestId = typeof opts?.requestId === "string" ? opts.requestId : "";
        this.emitAsync(ServerEventChannel.WRITE_AUDIO_FILE_TAG_COMPLETE, { requestId });
        break;
      }
      default:
        log.warn(
          { channel, argCount: args.length },
          `[WebApi] IPC send called with channel: ${channel}`,
        );
        break;
    }
  }

  handle<T = unknown>(channel: ServerEventChannel, callback: ServerEventCallback<T>): void {
    const set = this.listeners.get(channel) ?? new Set<ServerEventCallback>();
    set.add(callback as ServerEventCallback);
    this.listeners.set(channel, set);
  }

  handleOnce<T = unknown>(channel: ServerEventChannel, callback: (payload: T) => void): void {
    const set = this.onceListeners.get(channel) ?? new Set<(payload: unknown) => void>();
    set.add(callback as (payload: unknown) => void);
    this.onceListeners.set(channel, set);
  }

  removeHandler<T = unknown>(channel: ServerEventChannel, callback: ServerEventCallback<T>): void {
    this.listeners.get(channel)?.delete(callback as ServerEventCallback);
  }

  waitForResponse<T = unknown>(channel: ServerEventChannel, timeoutMs = 5_000): () => Promise<T> {
    return () =>
      new Promise<T>((resolve, reject) => {
        const timeout =
          timeoutMs > 0
            ? setTimeout(() => {
                reject(new Error(`[WebApi] timed out waiting for ${channel} response`));
              }, timeoutMs)
            : undefined;
        this.handleOnce<T>(channel, (payload) => {
          if (timeout !== undefined) {
            clearTimeout(timeout);
          }
          resolve(payload);
        });
      });
  }

  getFilePath(file: File | null | undefined): string | undefined {
    if (!file) return undefined;
    return file.name;
  }

  toggleSimulatedVolumeOffline(volumePath: string): void {
    this.backend.toggleSimulatedVolumeOffline(volumePath);
  }
}

export const webApi = new WebApi();

if (
  typeof window !== "undefined" &&
  typeof (window as Window & { api: WebContextBridgeApi }).api === "undefined"
) {
  (window as Window & { api: WebContextBridgeApi }).api = webApi;
}
