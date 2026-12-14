/**
 * Web-compatible API implementation that provides the same interface as the Electron API
 * (including correlated `request`, `invokeMain`, and push-only `epoch`/`revision` sync)
 * for standalone browser development (`yarn dev:web`).
 */

import {
  type ClientEventChannel,
  type LibrarySnapshot,
  type MainInvokeChannel,
  type NativePlaylist,
  type NativeTrack,
  ServerEventChannel,
  type ServerEventPayloadMap,
  UtilityRpcChannel,
  type UtilityRpcRequestMap,
  type UtilityRpcResponseMap,
} from "@adahiya/raga-types";

import { generateMockNativeLibrary } from "./common/mockNativeLibrary";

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
          existingTrackCount: this.tracks.length,
          ragaPlaylistCount: this.playlists.filter((p) => p.origin === "raga" && p.kind !== "smart")
            .length,
          smartPlaylistCount: this.playlists.filter((p) => p.kind === "smart").length,
          tracksModifiedSinceLastImport: 0,
        } as unknown as UtilityRpcResponseMap[C]);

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

      default:
        // Touch nextRev helper so TS keeps it ready for Phase 2–4 mock handlers
        void this.nextRev;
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

  invokeMain<TRes = unknown>(channel: MainInvokeChannel): Promise<TRes> {
    console.warn(`[WebApi] invokeMain called with channel: ${channel}`);
    return Promise.resolve(null as TRes);
  }

  send(channel: ClientEventChannel, ...args: unknown[]): void {
    console.warn(`[WebApi] IPC send called with channel: ${channel}`, args);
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

  waitForResponse<T = unknown>(channel: ServerEventChannel, _timeoutMs = 0): () => Promise<T> {
    console.warn(`[WebApi] IPC waitForResponse called with channel: ${channel}`);
    return () => Promise.reject(new Error(`Web API does not support IPC channel: ${channel}`));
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
