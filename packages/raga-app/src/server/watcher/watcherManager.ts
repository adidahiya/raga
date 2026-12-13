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
  private readonly debounceTimers = new Map<number, ReturnType<typeof setTimeout>>();

  constructor(options: WatcherManagerOptions) {
    this.store = options.store;
    this.volumeStatus = options.volumeStatus;
    this.artworkDir = options.artworkDir;
    this.debounceMs = options.debounceMs ?? 400;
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
        this.scheduleReconcile(folder.id);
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
    const timer = this.debounceTimers.get(folderId);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.debounceTimers.delete(folderId);
    }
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
    for (const id of Array.from(this.watchers.keys())) {
      this.detachFolder(id);
    }
  }

  private scheduleReconcile(folderId: number): void {
    const existingTimer = this.debounceTimers.get(folderId);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
    }
    const timer = setTimeout(() => {
      this.debounceTimers.delete(folderId);
      const folder = this.store.getWatchedFolders().find((f) => f.id === folderId);
      if (folder === undefined) {
        return;
      }
      void reconcileScope(this.store, this.volumeStatus, {
        folders: [folder],
        artworkDir: this.artworkDir,
        onTrackCommitted: this.onTrackCommitted,
        onProgress: this.onProgress,
      }).then(() => {
        this.onReconcileComplete?.();
      });
    }, this.debounceMs);
    timer.unref();
    this.debounceTimers.set(folderId, timer);
  }
}
