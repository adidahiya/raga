import { Button, Input, StatusPill, Switch } from "@adahiya/raga-design-system";
import {
  type CloudSyncStatusSnapshot,
  MainInvokeChannel,
  ServerEventChannel,
  UtilityRpcChannel,
} from "@adahiya/raga-types";
import { type ChangeEvent, type FocusEvent, useCallback, useEffect, useState } from "react";
import { IoCloudDoneOutline, IoSyncOutline } from "react-icons/io5";

export function useCloudSyncStatus(): {
  status: CloudSyncStatusSnapshot | null;
  tokenConfigured: boolean;
  refresh: () => void;
  setStatus: (next: CloudSyncStatusSnapshot) => void;
  setTokenConfigured: (configured: boolean) => void;
} {
  const [status, setStatus] = useState<CloudSyncStatusSnapshot | null>(null);
  const [tokenConfigured, setTokenConfigured] = useState<boolean>(false);

  const refresh = useCallback(() => {
    void window.api
      .request(UtilityRpcChannel.CLOUD_GET_STATUS)
      .then((snapshot) => {
        setStatus(snapshot);
      })
      .catch(() => {
        // Ignore if utility process is not ready yet
      });

    if (typeof window.api.invokeMain === "function") {
      void window.api
        .invokeMain<{ configured?: boolean } | null>(MainInvokeChannel.CLOUD_GET_TOKEN_STATUS)
        .then((res) => {
          setTokenConfigured(res?.configured === true);
        })
        .catch(() => {
          // Ignore
        });
    }
  }, []);

  useEffect(() => {
    refresh();
    const handlePush = (_event: unknown, payload: CloudSyncStatusSnapshot) => {
      setStatus(payload);
    };
    window.api.handle(ServerEventChannel.CLOUD_SYNC_STATUS_CHANGED, handlePush);
    return () => {
      window.api.removeHandler(ServerEventChannel.CLOUD_SYNC_STATUS_CHANGED, handlePush);
    };
  }, [refresh]);

  return { status, tokenConfigured, refresh, setStatus, setTokenConfigured };
}

export function CloudSyncStatusPill() {
  const { status } = useCloudSyncStatus();

  if (!status?.enabled) {
    return null;
  }

  let tone: "success" | "warning" | "danger" | "info" | "idle" = "idle";
  let label = "Cloud";

  if (status.lastError !== null || status.errorCount > 0) {
    tone = "danger";
    label = status.errorCount > 0 ? `Cloud · ${String(status.errorCount)} err` : "Cloud error";
  } else if (status.isSyncing) {
    tone = "info";
    label = "Syncing…";
  } else if (!status.configured) {
    tone = "warning";
    label = "Cloud setup";
  } else if (status.pendingCount > 0 || status.outboxPendingCount > 0) {
    tone = "warning";
    label = `Cloud · ${String(status.pendingCount)} pending`;
  } else {
    tone = "success";
    label = `Cloud · ${String(status.syncedCount)}`;
  }

  return (
    <StatusPill
      data-raga-cloud-status-pill
      tone={tone}
      label={label}
      title={
        status.lastError ??
        `${String(status.syncedCount)} synced, ${String(status.pendingCount)} pending`
      }
    />
  );
}
CloudSyncStatusPill.displayName = "CloudSyncStatusPill";

export function CloudSyncSettingsSection() {
  const { status, tokenConfigured, setStatus, setTokenConfigured } = useCloudSyncStatus();
  const [workerUrlDraft, setWorkerUrlDraft] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState<string>("");
  const [savingToken, setSavingToken] = useState<boolean>(false);

  const workerUrlInput = workerUrlDraft ?? status?.workerBaseUrl ?? "";

  const handleToggleEnabled = useCallback(
    (checked: boolean) => {
      void window.api
        .request(UtilityRpcChannel.CLOUD_UPDATE_CONFIG, { enabled: checked })
        .then((next) => {
          setStatus(next);
        });
    },
    [setStatus],
  );

  const handleWorkerUrlChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setWorkerUrlDraft(e.target.value);
  }, []);

  const handleWorkerUrlBlur = useCallback(
    (e: FocusEvent<HTMLInputElement>) => {
      void window.api
        .request(UtilityRpcChannel.CLOUD_UPDATE_CONFIG, {
          workerBaseUrl: e.currentTarget.value.trim(),
        })
        .then((next) => {
          setStatus(next);
          setWorkerUrlDraft(null);
        });
    },
    [setStatus],
  );

  const handleTokenInputChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setTokenInput(e.target.value);
  }, []);

  const handleSaveToken = useCallback(() => {
    const trimmed = tokenInput.trim();
    if (trimmed.length === 0 || typeof window.api.invokeMain !== "function") {
      return;
    }
    setSavingToken(true);
    void window.api
      .invokeMain<{ configured?: boolean } | null>(MainInvokeChannel.CLOUD_SET_API_TOKEN, {
        token: trimmed,
      })
      .then((res) => {
        setTokenConfigured(res?.configured === true);
        setTokenInput("");
      })
      .finally(() => {
        setSavingToken(false);
      });
  }, [tokenInput, setTokenConfigured]);

  const handleClearToken = useCallback(() => {
    if (typeof window.api.invokeMain !== "function") {
      return;
    }
    void window.api
      .invokeMain<{ configured?: boolean } | null>(MainInvokeChannel.CLOUD_CLEAR_API_TOKEN)
      .then((res) => {
        setTokenConfigured(res?.configured === true);
      });
  }, [setTokenConfigured]);

  const handleSyncNow = useCallback(() => {
    void window.api.request(UtilityRpcChannel.CLOUD_SYNC_NOW).then((next) => {
      setStatus(next);
    });
  }, [setStatus]);

  const enabled = status?.enabled ?? false;
  const isSyncing = status?.isSyncing ?? false;

  return (
    <div className="flex flex-col gap-2.5" data-raga-cloud-settings>
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <span className="text-body-sm font-medium text-text-primary">Cloud Sync</span>
          <span className="text-caption text-text-muted">
            Sync metadata &amp; 192k AAC audio to Cloudflare R2
          </span>
        </div>
        <Switch
          aria-label="Enable Cloud Sync"
          checked={enabled}
          onCheckedChange={handleToggleEnabled}
        />
      </div>

      {enabled && (
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex flex-col gap-1">
            <span className="text-caption font-medium text-text-secondary">Worker URL</span>
            <Input
              type="url"
              placeholder="https://raga-sync.your-subdomain.workers.dev"
              value={workerUrlInput}
              onChange={handleWorkerUrlChange}
              onBlur={handleWorkerUrlBlur}
            />
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-caption font-medium text-text-secondary">API Token</span>
              {tokenConfigured && (
                <span className="inline-flex items-center gap-1 text-caption text-success">
                  <IoCloudDoneOutline size={12} />
                  Saved in Keychain
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Input
                className="flex-1"
                type="password"
                placeholder={tokenConfigured ? "••••••••••••" : "Paste Bearer token"}
                value={tokenInput}
                onChange={handleTokenInputChange}
              />
              {tokenInput.trim().length > 0 ? (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={savingToken}
                  onClick={handleSaveToken}
                >
                  Save
                </Button>
              ) : tokenConfigured ? (
                <Button size="sm" variant="ghost" onClick={handleClearToken}>
                  Clear
                </Button>
              ) : null}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-caption tabular-nums text-text-muted">
              {status
                ? `${String(status.syncedCount)} synced · ${String(status.pendingCount)} pending`
                : "Loading…"}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={isSyncing || !status?.configured}
              onClick={handleSyncNow}
            >
              <IoSyncOutline size={13} className={isSyncing ? "animate-spin" : undefined} />
              {isSyncing ? "Syncing…" : "Sync now"}
            </Button>
          </div>

          {status?.lastError && (
            <span className="text-caption text-danger">{status.lastError}</span>
          )}
        </div>
      )}
    </div>
  );
}
CloudSyncSettingsSection.displayName = "CloudSyncSettingsSection";
