import { Button } from "@adahiya/raga-design-system";
import { type DuplicateGroup, type NativeTrack, UtilityRpcChannel } from "@adahiya/raga-types";
import { useEffect, useState } from "react";

import { appStore } from "../../store/appStore";

export interface DuplicateFinderModalProps {
  open: boolean;
  onClose: () => void;
}

export function DuplicateFinderModal({ open, onClose }: DuplicateFinderModalProps) {
  const tracksById = appStore.use.tracksById();
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [selectedKeeperByGroup, setSelectedKeeperByGroup] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [mergingKey, setMergingKey] = useState<string | null>(null);

  const loadDuplicates = async () => {
    setIsLoading(true);
    try {
      const api = window.api as {
        request?: <T>(channel: UtilityRpcChannel, payload?: unknown) => Promise<T>;
      };
      if (typeof api.request !== "function") {
        setGroups([]);
        return;
      }
      const res = await api.request<{ groups: DuplicateGroup[] }>(
        UtilityRpcChannel.DUPLICATES_SCAN,
        { mode: "metadata" },
      );
      setGroups(res.groups);
      const defaults: Record<string, number> = {};
      for (const g of res.groups) {
        defaults[g.key] = g.recommendedKeepTrackId;
      }
      setSelectedKeeperByGroup(defaults);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadDuplicates();
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const handleMerge = async (group: DuplicateGroup) => {
    const keepTrackId = selectedKeeperByGroup[group.key] ?? group.recommendedKeepTrackId;
    const dropTrackIds = group.trackIds.filter((id) => id !== keepTrackId);
    setMergingKey(group.key);
    try {
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        await api.request(UtilityRpcChannel.DUPLICATES_MERGE, {
          keepTrackId,
          dropTrackIds,
        });
      }
      await loadDuplicates();
    } finally {
      setMergingKey(null);
    }
  };

  return (
    <div
      aria-label="Duplicate Finder"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
    >
      <div className="flex max-h-[80vh] w-full max-w-2xl flex-col gap-3 rounded-lg border border-border-default bg-surface-1 p-4 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-body-md font-semibold text-text-primary">Duplicate Finder</h2>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto">
          {isLoading ? (
            <p className="text-body-sm text-text-secondary">Scanning library for duplicates...</p>
          ) : groups.length === 0 ? (
            <p className="text-body-sm text-text-secondary" data-testid="no-duplicates-message">
              No duplicate tracks found.
            </p>
          ) : (
            groups.map((group) => {
              const chosenKeeper = selectedKeeperByGroup[group.key] ?? group.recommendedKeepTrackId;
              return (
                <div
                  key={group.key}
                  className="flex flex-col gap-2 rounded border border-border-default bg-surface-2 p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-body-xs font-medium text-text-secondary">
                      Duplicate group ({group.trackIds.length} tracks)
                    </span>
                    <Button
                      disabled={mergingKey === group.key}
                      size="sm"
                      onClick={() => void handleMerge(group)}
                    >
                      {mergingKey === group.key ? "Merging..." : "Merge Group"}
                    </Button>
                  </div>

                  <div className="flex flex-col gap-1">
                    {group.trackIds.map((trackId) => {
                      const track = tracksById[trackId] as NativeTrack | undefined;
                      if (track === undefined) {
                        return null;
                      }
                      const isKeeper = chosenKeeper === trackId;
                      return (
                        <label
                          key={trackId}
                          className="flex cursor-pointer items-center justify-between rounded px-2 py-1 text-body-xs hover:bg-surface-1"
                        >
                          <span className="flex items-center gap-2 truncate">
                            <input
                              checked={isKeeper}
                              name={`keeper-${group.key}`}
                              type="radio"
                              onChange={() => {
                                setSelectedKeeperByGroup((prev) => ({
                                  ...prev,
                                  [group.key]: trackId,
                                }));
                              }}
                            />
                            <span className="truncate font-medium text-text-primary">
                              {track.artist} — {track.title}
                            </span>
                            <span className="rounded bg-surface-1 px-1.5 py-0.5 uppercase text-text-secondary">
                              {track.format}
                              {track.bitrate !== null ? ` ${String(track.bitrate)}k` : ""}
                            </span>
                            {trackId === group.recommendedKeepTrackId && (
                              <span className="text-accent-primary">Recommended</span>
                            )}
                          </span>
                          <span className="text-text-tertiary">★ {track.rating / 20}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
