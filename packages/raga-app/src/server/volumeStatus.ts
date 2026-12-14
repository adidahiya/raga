import { existsSync, type FSWatcher, statSync, watch } from "node:fs";
import path from "node:path";

import { resolveVolumePath } from "@adahiya/raga-lib";
import type { WatchedFolder } from "@adahiya/raga-types";

import type { NativeLibraryStore } from "./db/libraryStore.js";

export type VolumeOnlineState = "online" | "offline";

export interface VolumeMountChecker {
  isVolumeMounted: (volumePath: string) => boolean;
}

/**
 * Standard POSIX mount-point test: a real mount point has a different st_dev than its
 * parent directory (/Volumes), independent of how '/' and '/Volumes' are laid out on macOS.
 */
export function isVolumeMounted(volumePath: string): boolean {
  if (volumePath === "/") {
    return true;
  }
  if (!existsSync(volumePath)) {
    return false;
  }
  try {
    return statSync(volumePath).dev !== statSync(path.dirname(volumePath)).dev;
  } catch {
    return false;
  }
}

export function isFolderOnline(
  watchedFolder: Pick<WatchedFolder, "path" | "volumePath">,
  checkMounted: (volumePath: string) => boolean = isVolumeMounted,
): boolean {
  return checkMounted(watchedFolder.volumePath) && existsSync(watchedFolder.path);
}

export interface VolumeStatusMonitorOptions {
  store: NativeLibraryStore;
  checkMounted?: (volumePath: string) => boolean;
  pollIntervalMs?: number;
  volumesRootDir?: string;
  onStatusChanged?: (
    statusByPath: Record<string, VolumeOnlineState>,
    transitionedOnline: string[],
    transitionedOffline: string[],
  ) => void;
}

/**
 * Runtime volume mount monitor (Phase 1b), keyed by `volumePath`.
 * Tracks external volumes referenced by either `watched_folders` OR active `tracks`,
 * so offline playback (409) and Phase 2 dirty-tag reconnect flush work even with zero watched folders.
 */
export class VolumeStatusMonitor {
  private readonly store: NativeLibraryStore;
  private readonly checkMounted: (volumePath: string) => boolean;
  private readonly pollIntervalMs: number;
  private readonly volumesRootDir: string;
  private readonly onStatusChanged?: VolumeStatusMonitorOptions["onStatusChanged"];

  private statusByPath: Record<string, VolumeOnlineState> = { "/": "online" };
  private volumesWatcher: FSWatcher | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: VolumeStatusMonitorOptions) {
    this.store = options.store;
    this.checkMounted = options.checkMounted ?? isVolumeMounted;
    this.pollIntervalMs = options.pollIntervalMs ?? 5_000;
    this.volumesRootDir = options.volumesRootDir ?? "/Volumes";
    this.onStatusChanged = options.onStatusChanged;
    this.refreshNow(false);
  }

  getTrackedVolumePaths(): string[] {
    const paths = new Set<string>(["/"]);
    const folderRows = this.store.db
      .prepare<{ volume_path: string }>("SELECT DISTINCT volume_path FROM watched_folders")
      .all();
    for (const row of folderRows) {
      if (row.volume_path.length > 0) {
        paths.add(row.volume_path);
      }
    }

    const trackRows = this.store.db
      .prepare<{
        volume_path: string;
      }>("SELECT DISTINCT volume_path FROM tracks WHERE excluded = 0")
      .all();
    for (const row of trackRows) {
      if (row.volume_path.length > 0) {
        paths.add(row.volume_path);
      }
    }

    return Array.from(paths).sort();
  }

  getVolumeStatusByPath(): Record<string, VolumeOnlineState> {
    return { ...this.statusByPath };
  }

  isVolumeOnline(volumePath: string): boolean {
    const normalized = volumePath === "/" ? "/" : resolveVolumePath(volumePath);
    const cached = this.statusByPath[normalized] as VolumeOnlineState | undefined;
    if (cached !== undefined) {
      return cached === "online";
    }
    const mounted = this.checkMounted(normalized);
    this.statusByPath[normalized] = mounted ? "online" : "offline";
    return mounted;
  }

  /**
   * Re-evaluates mount status for all tracked volumes.
   * Fires `onStatusChanged` whenever any volume changes state or is newly discovered.
   */
  refreshNow(emitIfChanged = true): Record<string, VolumeOnlineState> {
    const trackedPaths = this.getTrackedVolumePaths();
    const nextStatus: Record<string, VolumeOnlineState> = {};
    const transitionedOnline: string[] = [];
    const transitionedOffline: string[] = [];
    let changed = false;

    for (const volumePath of trackedPaths) {
      const state: VolumeOnlineState = this.checkMounted(volumePath) ? "online" : "offline";
      nextStatus[volumePath] = state;
      const prev = this.statusByPath[volumePath] as VolumeOnlineState | undefined;
      if (prev !== state) {
        changed = true;
        if (prev === "offline" && state === "online") {
          transitionedOnline.push(volumePath);
        } else if (prev === "online" && state === "offline") {
          transitionedOffline.push(volumePath);
        }
      }
    }

    if (Object.keys(this.statusByPath).length !== Object.keys(nextStatus).length) {
      changed = true;
    }

    this.statusByPath = nextStatus;

    if (changed && emitIfChanged) {
      this.onStatusChanged?.({ ...this.statusByPath }, transitionedOnline, transitionedOffline);
    }

    return { ...this.statusByPath };
  }

  start(): void {
    this.stop();
    if (existsSync(this.volumesRootDir)) {
      try {
        this.volumesWatcher = watch(this.volumesRootDir, () => {
          this.refreshNow(true);
        });
        this.volumesWatcher.on("error", () => {
          // Ignore watcher errors on /Volumes; fallback polling remains active
        });
      } catch {
        this.volumesWatcher = null;
      }
    }

    if (this.pollIntervalMs > 0) {
      this.pollTimer = setInterval(() => {
        this.refreshNow(true);
      }, this.pollIntervalMs);
      this.pollTimer.unref();
    }
  }

  stop(): void {
    if (this.volumesWatcher !== null) {
      try {
        this.volumesWatcher.close();
      } catch {
        // Ignore close errors
      }
      this.volumesWatcher = null;
    }
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
