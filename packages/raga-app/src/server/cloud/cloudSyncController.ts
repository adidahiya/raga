import { type CloudSyncStatusSnapshot, ServerEventChannel } from "@adahiya/raga-types";

import { CLOUD_SYNC_CONFIG_KEYS } from "../db/cloudSyncRepository.js";
import type { NativeLibraryStore } from "../db/libraryStore.js";
import type { PushEventEmitter } from "../rpcRouter.js";
import { enqueueSmartPlaylistMaterializations, syncMetadataToCloud } from "./cloudMetadataSync.js";
import { CloudSyncClient, type FetchLike } from "./cloudSyncClient.js";

export interface CloudSyncControllerOptions {
  store: NativeLibraryStore;
  emitPush?: PushEventEmitter;
  fetchImpl?: FetchLike;
  onAfterMetadataSync?: (client: CloudSyncClient, signal: AbortSignal) => Promise<void>;
}

function validateAndNormalizeWorkerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (trimmed.length === 0) {
    return "";
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid Cloud Sync Worker URL: ${trimmed}`);
  }
  const isLocalhost =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "[::1]";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalhost)) {
    throw new Error("Cloud Sync Worker URL must use https:// (except localhost for local dev)");
  }
  return trimmed;
}

export class CloudSyncController {
  private readonly store: NativeLibraryStore;
  private readonly emitPush?: PushEventEmitter;
  private readonly fetchImpl?: FetchLike;
  private onAfterMetadataSync?: (client: CloudSyncClient, signal: AbortSignal) => Promise<void>;
  private apiToken: string | null = null;
  private isSyncing = false;
  private lastError: string | null = null;
  private activeAbortController: AbortController | null = null;
  private activeSyncPromise: Promise<CloudSyncStatusSnapshot> | null = null;

  constructor(options: CloudSyncControllerOptions) {
    this.store = options.store;
    this.emitPush = options.emitPush;
    this.fetchImpl = options.fetchImpl;
    this.onAfterMetadataSync = options.onAfterMetadataSync;
  }

  setAfterMetadataSyncHook(
    hook: (client: CloudSyncClient, signal: AbortSignal) => Promise<void>,
  ): void {
    this.onAfterMetadataSync = hook;
  }

  setApiToken(token: string | null): void {
    this.apiToken = token !== null && token.trim().length > 0 ? token.trim() : null;
    this.emitStatus();
  }

  getApiToken(): string | null {
    return this.apiToken;
  }

  createClient(): CloudSyncClient | null {
    const baseUrl = this.store.cloudSync.getWorkerBaseUrl().trim();
    if (baseUrl.length === 0 || this.apiToken === null) {
      return null;
    }
    return new CloudSyncClient({
      baseUrl,
      apiToken: this.apiToken,
      fetchImpl: this.fetchImpl,
    });
  }

  getStatus(): CloudSyncStatusSnapshot {
    const counts = this.store.cloudSync.getAudioStatusCounts();
    const workerBaseUrl = this.store.cloudSync.getWorkerBaseUrl();
    const enabled = this.store.cloudSync.isEnabled();
    const configured = workerBaseUrl.trim().length > 0 && this.apiToken !== null;
    const outboxPendingCount = this.store.cloudSync.getOutboxCount();
    const lastSyncAt = this.store.cloudSync.getConfig(CLOUD_SYNC_CONFIG_KEYS.LAST_SYNC_AT);

    return {
      enabled,
      configured,
      workerBaseUrl,
      isSyncing: this.isSyncing,
      syncedCount: counts.syncedCount,
      pendingCount: counts.pendingCount,
      errorCount: counts.errorCount,
      outboxPendingCount,
      lastSyncAt,
      lastError: this.lastError,
    };
  }

  emitStatus(): CloudSyncStatusSnapshot {
    const snapshot = this.getStatus();
    this.emitPush?.(ServerEventChannel.CLOUD_SYNC_STATUS_CHANGED, snapshot);
    return snapshot;
  }

  updateConfig(input: { enabled?: boolean; workerBaseUrl?: string }): CloudSyncStatusSnapshot {
    this.store.db.transaction(() => {
      if (input.enabled !== undefined) {
        this.store.cloudSync.setConfig(CLOUD_SYNC_CONFIG_KEYS.ENABLED, input.enabled ? "1" : "0");
      }
      if (input.workerBaseUrl !== undefined) {
        const normalizedUrl = validateAndNormalizeWorkerUrl(input.workerBaseUrl);
        const previousUrl = this.store.cloudSync.getWorkerBaseUrl().trim().replace(/\/+$/, "");
        this.store.cloudSync.setConfig(CLOUD_SYNC_CONFIG_KEYS.WORKER_BASE_URL, normalizedUrl);
        if (normalizedUrl !== previousUrl) {
          this.store.cloudSync.resetForNewWorker();
        }
      }
    });
    return this.emitStatus();
  }

  abort(): void {
    this.activeAbortController?.abort();
  }

  syncNow(): Promise<CloudSyncStatusSnapshot> {
    if (this.activeSyncPromise !== null) {
      return this.activeSyncPromise;
    }

    const runSync = async (): Promise<CloudSyncStatusSnapshot> => {
      const client = this.createClient();
      if (client === null) {
        this.lastError = "Cloud Sync is not configured (Worker URL or API token missing)";
        return this.emitStatus();
      }

      const abortController = new AbortController();
      this.activeAbortController = abortController;
      this.isSyncing = true;
      this.lastError = null;
      this.emitStatus();

      try {
        if (!this.store.cloudSync.isReconcileRequired()) {
          enqueueSmartPlaylistMaterializations(this.store);
        }
        const metaResult = await syncMetadataToCloud(this.store, client, {
          signal: abortController.signal,
        });
        if (metaResult.quarantinedMutations > 0) {
          this.lastError = metaResult.quarantineErrors[0] ?? "Some mutations were rejected";
        }
        if (this.onAfterMetadataSync !== undefined) {
          await this.onAfterMetadataSync(client, abortController.signal);
        }
      } catch (err) {
        if (!abortController.signal.aborted) {
          this.lastError = err instanceof Error ? err.message : String(err);
        }
      } finally {
        this.isSyncing = false;
        this.activeAbortController = null;
        this.activeSyncPromise = null;
        this.emitStatus();
      }

      return this.getStatus();
    };

    this.activeSyncPromise = runSync();
    return this.activeSyncPromise;
  }
}
