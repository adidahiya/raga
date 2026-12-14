import { existsSync, type FSWatcher, watch } from "node:fs";

import type { WatchedFolder } from "@adahiya/raga-types";

import type { NativeLibraryStore } from "../db/libraryStore.js";
import type { VolumeStatusMonitor } from "../volumeStatus.js";
import { reconcileScope, type ReconcileScopeOptions } from "./reconcileScope.js";

export interface WatcherManagerOptions {
  store: NativeLibraryStore;
  volumeStatus: VolumeStatusMonitor;
  artworkDir?: string;
  debounceMs?: number;
  onTrackCommitted?: ReconcileScopeOptions["onTrackCommitted"];
  onProgress?: ReconcileScopeOptions["onProgress"];
  onReconcileComplete?: () => void;
}

/**
 * Manages recursive `fs.watch` handles for online watched folders with debounced reconciliation.
 */
export class WatcherManager {
  private readonly store: NativeLibraryStore;
  private readonly volumeStatus: VolumeStatusMonitor;
  private readonly artworkDir?: string;
  private readonly debounceMs: number;
  private readonly onTrackCommitted?: ReconcileScopeOptions["onTrackCommitted"];
  private readonly onProgress?: ReconcileScopeOptions["onProgress"];
  private readonly onReconcileComplete?: () => void;

  private readonly watchers = new Map<number, FSWatcher>();
  private readonly volumeDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pendingVolumes = new Set<string>();
  private reconcileQueue: Promise<void> = Promise.resolve();
  private readonly readMetadata?: ReconcileScopeOptions["readMetadata"];

  constructor(
    options: WatcherManagerOptions & { readMetadata?: ReconcileScopeOptions["readMetadata"] },
  ) {
    this.store = options.store;
    this.volumeStatus = options.volumeStatus;
    this.artworkDir = options.artworkDir;
    this.debounceMs = options.debounceMs ?? 400;
    this.readMetadata = options.readMetadata;
    this.onTrackCommitted = options.onTrackCommitted;
    this.onProgress = options.onProgress;
    this.onReconcileComplete = options.onReconcileComplete;
  }

  attachFolder(folder: WatchedFolder): void {
    this.detachFolder(folder.id);
    if (
      !folder.enabled ||
      !this.volumeStatus.isVolumeOnline(folder.volumePath) ||
      !existsSync(folder.path)
    ) {
      return;
    }

    try {
      const watcher = watch(folder.path, { recursive: true }, () => {
        this.scheduleVolumeReconcile(folder.volumePath);
      });
      watcher.on("error", () => {
        this.detachFolder(folder.id);
      });
      this.watchers.set(folder.id, watcher);
    } catch {
      // Recursive fs.watch may fail if folder vanished; periodic/manual rescan remains available
    }
  }

  detachFolder(folderId: number): void {
    const existing = this.watchers.get(folderId);
    if (existing !== undefined) {
      try {
        existing.close();
      } catch {
        // Ignore close errors
      }
      this.watchers.delete(folderId);
    }
  }

  syncAllWatchers(): void {
    const folders = this.store.getWatchedFolders();
    const activeIds = new Set(folders.map((f) => f.id));

    for (const id of Array.from(this.watchers.keys())) {
      if (!activeIds.has(id)) {
        this.detachFolder(id);
      }
    }

    for (const folder of folders) {
      const online =
        folder.enabled &&
        this.volumeStatus.isVolumeOnline(folder.volumePath) &&
        existsSync(folder.path);
      if (online && !this.watchers.has(folder.id)) {
        this.attachFolder(folder);
      } else if (!online && this.watchers.has(folder.id)) {
        this.detachFolder(folder.id);
      }
    }
  }

  stopAll(): void {
    for (const timer of this.volumeDebounceTimers.values()) {
      clearTimeout(timer);
    }
    this.volumeDebounceTimers.clear();
    this.pendingVolumes.clear();
    for (const id of Array.from(this.watchers.keys())) {
      this.detachFolder(id);
    }
  }

  /**
   * Queues a single-flight volume-scoped reconciliation for all enabled watched folders
   * on the given volumes (e.g. after a volume reconnects or after debounced fs.watch events).
   */
  enqueueReconcileForVolumes(volumePaths: string[]): Promise<void> {
    for (const vp of volumePaths) {
      this.pendingVolumes.add(vp);
    }
    this.reconcileQueue = this.reconcileQueue.then(async () => {
      if (this.pendingVolumes.size === 0) {
        return;
      }
      const batchVolumes = new Set(this.pendingVolumes);
      this.pendingVolumes.clear();

      const folders = this.store
        .getWatchedFolders()
        .filter((f) => f.enabled && batchVolumes.has(f.volumePath));
      if (folders.length === 0) {
        return;
      }

      await reconcileScope(this.store, this.volumeStatus, {
        folders,
        artworkDir: this.artworkDir,
        readMetadata: this.readMetadata,
        onTrackCommitted: this.onTrackCommitted,
        onProgress: this.onProgress,
      });
      this.onReconcileComplete?.();
    });
    return this.reconcileQueue;
  }

  scheduleVolumeReconcile(volumePath: string): void {
    const existingTimer = this.volumeDebounceTimers.get(volumePath);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
    }
    const timer = setTimeout(() => {
      this.volumeDebounceTimers.delete(volumePath);
      void this.enqueueReconcileForVolumes([volumePath]);
    }, this.debounceMs);
    timer.unref();
    this.volumeDebounceTimers.set(volumePath, timer);
  }
}
