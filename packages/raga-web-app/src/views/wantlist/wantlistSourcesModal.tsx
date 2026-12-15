import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Spinner,
  Switch,
  toast,
} from "@adahiya/raga-design-system";
import {
  type AppleMusicPlaylistInfo,
  UtilityRpcChannel,
  type WantlistSettings,
  type WantlistSource,
} from "@adahiya/raga-types";
import { useEffect, useRef, useState } from "react";

export interface WantlistSourcesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: readonly WantlistSource[];
  settings: WantlistSettings;
  baselineSkippedCount: number;
  onSaveSources: (
    sources: {
      id?: number;
      kind: "apple_music_playlist";
      name: string;
      externalId?: string | null;
      enabled: boolean;
      initialCutoffDays: number | null;
    }[],
  ) => Promise<void>;
  onSaveSettings: (patch: {
    autoSyncEnabled?: boolean;
    autoSyncIntervalMs?: number;
    defaultCutoffDays?: number | null;
  }) => Promise<void>;
  onPromoteBaseline: (cutoffDays: number | null) => Promise<number>;
}

const CUTOFF_OPTIONS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days (default)" },
  { value: "90", label: "Last 90 days" },
  { value: "0", label: "From today onward" },
  { value: "all", label: "All time" },
] as const;

const INTERVAL_OPTIONS = [
  { value: "3600000", label: "Every 1 hour" },
  { value: "21600000", label: "Every 6 hours (default)" },
  { value: "86400000", label: "Every 24 hours" },
] as const;

function parseCutoffValue(val: string): number | null {
  if (val === "all") {
    return null;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : 30;
}

export function WantlistSourcesModal({
  open,
  onOpenChange,
  sources,
  settings,
  baselineSkippedCount,
  onSaveSources,
  onSaveSettings,
  onPromoteBaseline,
}: WantlistSourcesModalProps) {
  const [playlists, setPlaylists] = useState<AppleMusicPlaylistInfo[]>([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [musicRunning, setMusicRunning] = useState(true);
  const [enabledByExternalId, setEnabledByExternalId] = useState<Partial<Record<string, boolean>>>(
    {},
  );
  const [cutoffValue, setCutoffValue] = useState<string>(
    settings.defaultCutoffDays === null ? "all" : String(settings.defaultCutoffDays),
  );
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(settings.autoSyncEnabled);
  const [intervalValue, setIntervalValue] = useState(String(settings.autoSyncIntervalMs));
  const [isSaving, setIsSaving] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) {
      return;
    }
    setCutoffValue(
      settings.defaultCutoffDays === null ? "all" : String(settings.defaultCutoffDays),
    );
    setAutoSyncEnabled(settings.autoSyncEnabled);
    setIntervalValue(String(settings.autoSyncIntervalMs));

    const initialMap: Record<string, boolean> = {};
    for (const src of sources) {
      if (src.externalId !== null) {
        initialMap[src.externalId] = src.enabled;
      }
    }
    setEnabledByExternalId(initialMap);

    setLoadingPlaylists(true);
    void window.api
      .request(UtilityRpcChannel.WANTLIST_LIST_APPLE_MUSIC_PLAYLISTS, { allowLaunch: false })
      .then((res) => {
        setPlaylists(res.playlists);
        setMusicRunning(res.musicRunning);
      })
      .catch(() => {
        setPlaylists([]);
      })
      .finally(() => {
        setLoadingPlaylists(false);
      });
  }, [open, sources, settings]);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const cutoffDays = parseCutoffValue(cutoffValue);
      await onSaveSettings({
        autoSyncEnabled,
        autoSyncIntervalMs: Number(intervalValue),
        defaultCutoffDays: cutoffDays,
      });

      const nextSources = playlists
        .filter((p) => Object.prototype.hasOwnProperty.call(enabledByExternalId, p.persistentId))
        .map((p) => ({
          kind: "apple_music_playlist" as const,
          name: p.name,
          externalId: p.persistentId,
          enabled: enabledByExternalId[p.persistentId] ?? false,
          initialCutoffDays: cutoffDays,
        }));

      if (nextSources.length > 0) {
        await onSaveSources(nextSources);
      }
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save Wantlist settings");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Wantlist Sources &amp; Sync Settings</DialogTitle>
          <DialogDescription>
            Choose which Apple Music playlists feed your Wantlist queue and how Raga syncs them.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <h3 className="text-body-xs font-semibold uppercase tracking-wide text-text-muted">
              Apple Music Playlists
            </h3>
            {loadingPlaylists ? (
              <div className="flex items-center gap-2 py-3 text-body-xs text-text-muted">
                <Spinner size="sm" />
                <span>Reading playlists from Music.app...</span>
              </div>
            ) : !musicRunning ? (
              <p className="text-body-xs text-text-muted">
                Open Music.app to browse and select additional playlists.
              </p>
            ) : playlists.length === 0 ? (
              <p className="text-body-xs text-text-muted">No playlists available.</p>
            ) : (
              <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto rounded-md border border-border-subtle p-2">
                {playlists.map((pl) => {
                  const checked = enabledByExternalId[pl.persistentId] ?? false;
                  return (
                    <label
                      key={pl.persistentId}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 hover:bg-surface-elevated"
                    >
                      <span className="flex items-center gap-2 text-body-sm text-text-primary">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(next) => {
                            setEnabledByExternalId((prev) => ({
                              ...prev,
                              [pl.persistentId]: Boolean(next),
                            }));
                          }}
                        />
                        <span>{pl.name}</span>
                      </span>
                      <span className="text-body-xs text-text-muted">
                        {pl.trackCount.toLocaleString()} tracks
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <Separator orientation="horizontal" />

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-body-sm font-medium text-text-primary">
                  Initial cutoff window
                </div>
                <div className="text-body-xs text-text-muted">
                  Avoids flooding your inbox with years of historical favorites on first sync.
                </div>
              </div>
              <Select value={cutoffValue} onValueChange={setCutoffValue}>
                <SelectTrigger className="w-52" aria-label="Initial cutoff window">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CUTOFF_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {baselineSkippedCount > 0 && (
              <div className="flex items-center justify-between rounded-md border border-border-subtle bg-surface-elevated px-3 py-2">
                <span className="text-body-xs text-text-muted">
                  {baselineSkippedCount} older favorites currently skipped by baseline cutoff
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void onPromoteBaseline(parseCutoffValue(cutoffValue)).catch((err: unknown) => {
                      toast.error(
                        err instanceof Error ? err.message : "Failed to pull older favorites",
                      );
                    });
                  }}
                >
                  Pull older favorites
                </Button>
              </div>
            )}
          </div>

          <Separator orientation="horizontal" />

          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-body-sm font-medium text-text-primary">
                  Gentle background auto-sync
                </div>
                <div className="text-body-xs text-text-muted">
                  Syncs silently only when Music.app is already running. Never launches Music.app.
                </div>
              </div>
              <Switch
                checked={autoSyncEnabled}
                aria-label="Enable gentle background auto-sync"
                onCheckedChange={setAutoSyncEnabled}
              />
            </div>

            {autoSyncEnabled && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-body-xs text-text-muted">Sync frequency</span>
                <Select value={intervalValue} onValueChange={setIntervalValue}>
                  <SelectTrigger className="w-52" aria-label="Auto-sync frequency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INTERVAL_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button variant="primary" disabled={isSaving} onClick={() => void handleSave()}>
            Save Settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
WantlistSourcesModal.displayName = "WantlistSourcesModal";
