import type { WantlistSyncSummary } from "@adahiya/raga-types";

import { log } from "../common/serverLogger.js";
import { getWantlistMatchCandidates, summarizeWantlistMatchCandidates } from "./wantlistMatcher.js";
import type { WantlistSyncService } from "./wantlistSyncService.js";

const BOOT_SETTLE_DELAY_MS = 10_000;
const HOURLY_CHECK_INTERVAL_MS = 3_600_000;

export class WantlistSyncScheduler {
  private readonly syncService: WantlistSyncService;
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private hourlyTimer: ReturnType<typeof setInterval> | null = null;

  constructor(syncService: WantlistSyncService) {
    this.syncService = syncService;
  }

  start(): void {
    this.stop();
    this.bootTimer = setTimeout(() => {
      void this.maybeAutoSync().catch((err: unknown) => {
        log.debug(`Startup Wantlist auto-sync skipped/failed: ${String(err)}`);
      });
    }, BOOT_SETTLE_DELAY_MS);
    this.bootTimer.unref();

    this.hourlyTimer = setInterval(() => {
      void this.maybeAutoSync().catch((err: unknown) => {
        log.debug(`Hourly Wantlist auto-sync skipped/failed: ${String(err)}`);
      });
    }, HOURLY_CHECK_INTERVAL_MS);
    this.hourlyTimer.unref();
  }

  stop(): void {
    if (this.bootTimer !== null) {
      clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
    if (this.hourlyTimer !== null) {
      clearInterval(this.hourlyTimer);
      this.hourlyTimer = null;
    }
  }

  /**
   * Executes background auto-sync ONLY when ALL FIVE conditions hold:
   *   1. Opt-in initialized enabled source exists (`baseline_initialized_at IS NOT NULL`)
   *   2. `wantlist_auto_sync_enabled === "true"`
   *   3. Cooldown elapsed (`now - lastAutoSyncAt >= autoSyncIntervalMs`)
   *   4. `isMusicAppRunning()` returns `true`
   *   5. No sync is currently running
   */
  async maybeAutoSync(now: Date = new Date()): Promise<WantlistSyncSummary> {
    const emptyCounts = summarizeWantlistMatchCandidates(
      getWantlistMatchCandidates(this.syncService.store),
    );

    // 1. Opt-in initialized source guard
    if (!this.syncService.wantlistStore.hasInitializedEnabledSource()) {
      return {
        outcome: "skipped_no_initialized_source",
        addedToAcquireCount: 0,
        baselineSkippedCount: 0,
        updatedMetadataCount: 0,
        markedUnfavoritedCount: 0,
        floodGuardTriggered: false,
        floodGuardSkippedCount: 0,
        matchCandidateCounts: emptyCounts,
      };
    }

    // 2. Auto-sync enabled guard
    const settings = this.syncService.wantlistStore.getSettings();
    if (!settings.autoSyncEnabled) {
      return {
        outcome: "skipped_cooldown",
        addedToAcquireCount: 0,
        baselineSkippedCount: 0,
        updatedMetadataCount: 0,
        markedUnfavoritedCount: 0,
        floodGuardTriggered: false,
        floodGuardSkippedCount: 0,
        matchCandidateCounts: emptyCounts,
      };
    }

    // 3. Cooldown guard
    if (settings.lastAutoSyncAt !== null) {
      const lastMs = Date.parse(settings.lastAutoSyncAt);
      if (Number.isFinite(lastMs) && now.getTime() - lastMs < settings.autoSyncIntervalMs) {
        return {
          outcome: "skipped_cooldown",
          addedToAcquireCount: 0,
          baselineSkippedCount: 0,
          updatedMetadataCount: 0,
          markedUnfavoritedCount: 0,
          floodGuardTriggered: false,
          floodGuardSkippedCount: 0,
          matchCandidateCounts: emptyCounts,
        };
      }
    }

    // 5. Concurrent sync guard
    if (this.syncService.isSyncing) {
      return {
        outcome: "skipped_cooldown",
        addedToAcquireCount: 0,
        baselineSkippedCount: 0,
        updatedMetadataCount: 0,
        markedUnfavoritedCount: 0,
        floodGuardTriggered: false,
        floodGuardSkippedCount: 0,
        matchCandidateCounts: emptyCounts,
      };
    }

    // 4. Zero-launch Music.app running guard
    const running = await this.syncService.bridge.isMusicAppRunning();
    if (!running) {
      return {
        outcome: "music_not_running",
        addedToAcquireCount: 0,
        baselineSkippedCount: 0,
        updatedMetadataCount: 0,
        markedUnfavoritedCount: 0,
        floodGuardTriggered: false,
        floodGuardSkippedCount: 0,
        matchCandidateCounts: emptyCounts,
      };
    }

    this.syncService.wantlistStore.setLastAutoSyncAt(now.toISOString());
    return this.syncService.syncSources({
      isManual: false,
      allowLaunch: false,
      now,
    });
  }
}
