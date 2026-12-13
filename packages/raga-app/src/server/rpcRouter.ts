import crypto from "node:crypto";

import {
  type LibrarySnapshot,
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

import type { NativeLibraryStore } from "./db/libraryStore.js";
import { exportRekordboxXml } from "./export/exportRekordboxXml.js";
import { importSwinsianXml } from "./import/importSwinsianXml.js";
import type { VolumeStatusMonitor } from "./volumeStatus.js";

export type PushEventEmitter = <C extends ServerEventChannel>(
  channel: C,
  data: ServerEventPayloadMap[C],
) => void;

export interface UtilityRpcRouterOptions {
  store: NativeLibraryStore;
  volumeStatus: VolumeStatusMonitor;
  emitPush: PushEventEmitter;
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

  constructor(options: UtilityRpcRouterOptions) {
    this.epoch = crypto.randomUUID();
    this.store = options.store;
    this.volumeStatus = options.volumeStatus;
    this.emitPush = options.emitPush;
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

      default:
        throw new Error(`RPC channel '${channel}' is not yet implemented`);
    }
  }
}
