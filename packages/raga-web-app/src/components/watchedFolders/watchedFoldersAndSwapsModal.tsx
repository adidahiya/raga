import { Badge, Button, Input, toast } from "@adahiya/raga-design-system";
import {
  type FormatSwapCandidate,
  MainInvokeChannel,
  type NativeTrack,
  UtilityRpcChannel,
} from "@adahiya/raga-types";
import { useCallback, useEffect, useState } from "react";

import { appStore } from "../../store/appStore";

export interface WatchedFoldersAndSwapsModalProps {
  open: boolean;
  onClose: () => void;
}

export function WatchedFoldersAndSwapsModal({ open, onClose }: WatchedFoldersAndSwapsModalProps) {
  const watchedFolders = appStore.use.watchedFolders();
  const volumeStatusByPath = appStore.use.volumeStatusByPath();
  const tracksById = appStore.use.tracksById();
  const setFormatSwapCandidateCount = appStore.use.setFormatSwapCandidateCount();

  const [candidates, setCandidates] = useState<FormatSwapCandidate[]>([]);
  const [isLoadingSwaps, setIsLoadingSwaps] = useState(false);
  const [rescanningFolderId, setRescanningFolderId] = useState<number | null>(null);
  const [applyingPairKey, setApplyingPairKey] = useState<string | null>(null);
  const [oldFileAction, setOldFileAction] = useState<"trash" | "keep">("trash");
  const [newFolderPath, setNewFolderPath] = useState("");
  const [isAddingFolder, setIsAddingFolder] = useState(false);

  const loadCandidates = useCallback(async () => {
    setIsLoadingSwaps(true);
    try {
      const api = window.api as {
        request?: <T>(channel: UtilityRpcChannel, payload?: unknown) => Promise<T>;
      };
      if (typeof api.request !== "function") {
        setCandidates([]);
        return;
      }
      const res = await api.request<{ candidates: FormatSwapCandidate[] }>(
        UtilityRpcChannel.TRACKS_GET_FORMAT_SWAP_CANDIDATES,
        undefined,
      );
      setCandidates(res.candidates);
      setFormatSwapCandidateCount(res.candidates.length);
    } finally {
      setIsLoadingSwaps(false);
    }
  }, [setFormatSwapCandidateCount]);

  useEffect(() => {
    if (open) {
      void loadCandidates();
    }
  }, [open, loadCandidates]);

  if (!open) {
    return null;
  }

  const handleRescan = async (folderId?: number) => {
    setRescanningFolderId(folderId ?? -1);
    try {
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload?: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        await api.request(UtilityRpcChannel.WATCHED_FOLDERS_RESCAN, { folderId });
        toast.success("Folder rescan complete");
        await loadCandidates();
      }
    } finally {
      setRescanningFolderId(null);
    }
  };

  const handleBrowseFolder = async () => {
    const api = window.api as {
      invokeMain?: <T>(channel: MainInvokeChannel, payload?: unknown) => Promise<T>;
    };
    if (typeof api.invokeMain === "function") {
      const picked = await api.invokeMain<string | null>(MainInvokeChannel.DIALOG_OPEN_FOLDER);
      if (picked !== null) {
        setNewFolderPath(picked);
      }
    }
  };

  const handleAddFolder = async () => {
    const trimmed = newFolderPath.trim();
    if (trimmed.length === 0) {
      return;
    }
    setIsAddingFolder(true);
    try {
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        await api.request(UtilityRpcChannel.WATCHED_FOLDERS_ADD, {
          folderPath: trimmed,
        });
        setNewFolderPath("");
        toast.success(`Added watched folder "${trimmed}"`);
      }
    } finally {
      setIsAddingFolder(false);
    }
  };

  const handleRemoveFolder = async (folderId: number, label: string) => {
    const api = window.api as {
      request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
    };
    if (typeof api.request === "function") {
      await api.request(UtilityRpcChannel.WATCHED_FOLDERS_REMOVE, {
        folderId,
        removeTracks: false,
      });
      toast.success(`Removed watched folder "${label}"`);
    }
  };

  const handleApplySwap = async (candidate: FormatSwapCandidate) => {
    const key = `${String(candidate.oldTrackId)}:${String(candidate.newTrackId)}`;
    setApplyingPairKey(key);
    try {
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload?: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        await api.request(UtilityRpcChannel.TRACKS_APPLY_FORMAT_SWAPS, {
          pairs: [{ oldTrackId: candidate.oldTrackId, newTrackId: candidate.newTrackId }],
          oldFileAction,
        });
        toast.success("Applied format swap");
        await loadCandidates();
      }
    } finally {
      setApplyingPairKey(null);
    }
  };

  return (
    <div
      aria-label="Watched Folders and Format Swaps"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
    >
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col gap-4 rounded-lg border border-border-default bg-surface-1 p-4 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-body-md font-semibold text-text-primary">
            Watched Folders &amp; Format Swaps
          </h2>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h3 className="text-body-xs font-semibold uppercase tracking-wide text-text-secondary">
              Watched Folders ({watchedFolders.length})
            </h3>
            <Button
              disabled={rescanningFolderId !== null}
              size="sm"
              variant="secondary"
              onClick={() => {
                void handleRescan(undefined);
              }}
            >
              {rescanningFolderId === -1 ? "Rescanning..." : "Rescan All"}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Input
              aria-label="New watched folder path"
              className="flex-1"
              placeholder="/Volumes/DJ_SSD/NewCrates"
              value={newFolderPath}
              onChange={(e) => {
                setNewFolderPath(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAddFolder();
                }
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              aria-label="Browse for watched folder"
              onClick={() => {
                void handleBrowseFolder();
              }}
            >
              Browse…
            </Button>
            <Button
              disabled={isAddingFolder || newFolderPath.trim().length === 0}
              size="sm"
              aria-label="Add Watched Folder"
              onClick={() => {
                void handleAddFolder();
              }}
            >
              {isAddingFolder ? "Adding..." : "Add Folder"}
            </Button>
          </div>

          {watchedFolders.length === 0 ? (
            <p className="text-body-xs text-text-secondary">No watched folders configured.</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {watchedFolders.map((folder) => {
                const volStatus = volumeStatusByPath[folder.volumePath] ?? folder.status;
                const isOffline = volStatus === "offline";
                return (
                  <div
                    key={folder.id}
                    className="flex items-center justify-between rounded border border-border-default bg-surface-2 px-3 py-2 text-body-xs"
                  >
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate font-medium text-text-primary">{folder.label}</span>
                      <span className="truncate text-text-secondary">{folder.path}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant={isOffline ? "neutral" : "accent"}>
                        {isOffline ? "Offline" : "Online"}
                      </Badge>
                      <Button
                        disabled={isOffline || rescanningFolderId !== null}
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          void handleRescan(folder.id);
                        }}
                      >
                        {rescanningFolderId === folder.id ? "Scanning..." : "Rescan"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove watched folder ${folder.label}`}
                        onClick={() => {
                          void handleRemoveFolder(folder.id, folder.label);
                        }}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="flex flex-1 flex-col gap-2 overflow-y-auto border-t border-border-default pt-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-body-xs font-semibold uppercase tracking-wide text-text-secondary">
              Format Swap Review ({candidates.length})
            </h3>
            <label className="flex items-center gap-1.5 text-body-xs text-text-secondary">
              <span>Old file:</span>
              <select
                aria-label="Action for replaced old file"
                className="rounded border border-border-default bg-surface-2 px-2 py-0.5 text-body-xs text-text-primary"
                value={oldFileAction}
                onChange={(e) => {
                  setOldFileAction(e.target.value === "keep" ? "keep" : "trash");
                }}
              >
                <option value="trash">Move to Trash (recommended)</option>
                <option value="keep">Keep on disk (exclude from library)</option>
              </select>
            </label>
          </div>
          {isLoadingSwaps ? (
            <p className="text-body-xs text-text-secondary">
              Checking for format swap candidates...
            </p>
          ) : candidates.length === 0 ? (
            <p className="text-body-xs text-text-secondary" data-testid="no-swaps-message">
              No pending format swaps detected.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {candidates.map((cand) => {
                const oldTrack = tracksById[cand.oldTrackId] as NativeTrack | undefined;
                const newTrack = tracksById[cand.newTrackId] as NativeTrack | undefined;
                const pairKey = `${String(cand.oldTrackId)}:${String(cand.newTrackId)}`;
                return (
                  <div
                    key={pairKey}
                    className="flex items-center justify-between gap-3 rounded border border-border-default bg-surface-2 px-3 py-2 text-body-xs"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate font-medium text-text-primary">
                        {oldTrack !== undefined
                          ? `${oldTrack.artist} — ${oldTrack.title}`
                          : `Track #${String(cand.oldTrackId)}`}
                      </span>
                      <span className="text-text-secondary">
                        {(oldTrack?.format ?? "flagged").toUpperCase()} →{" "}
                        {(newTrack?.format ?? "target").toUpperCase()} · {cand.reason}
                      </span>
                    </div>
                    <Button
                      disabled={applyingPairKey === pairKey}
                      size="sm"
                      onClick={() => {
                        void handleApplySwap(cand);
                      }}
                    >
                      {applyingPairKey === pairKey ? "Applying..." : "Apply Swap"}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
