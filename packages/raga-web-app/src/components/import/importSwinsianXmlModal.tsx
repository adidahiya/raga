import { Button, FileInput, Input, toast } from "@adahiya/raga-design-system";
import {
  type SuggestedWatchedFolder,
  type SwinsianImportMode,
  type SwinsianImportPreflight,
  type SwinsianImportSummary,
  UtilityRpcChannel,
} from "@adahiya/raga-types";
import React, { useCallback, useEffect, useState } from "react";

import { appStore } from "../../store/appStore";

export interface ImportSwinsianXmlModalProps {
  open: boolean;
  onClose: () => void;
}

export const ImportSwinsianXmlModal: React.FC<ImportSwinsianXmlModalProps> = ({
  open,
  onClose,
}) => {
  const loadNativeSnapshot = appStore.use.loadNativeSnapshot();

  const [preflight, setPreflight] = useState<SwinsianImportPreflight | null>(null);
  const [filepath, setFilepath] = useState("");
  const [isLoadingPreflight, setIsLoadingPreflight] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [summary, setSummary] = useState<SwinsianImportSummary | null>(null);
  const [addedFolderPaths, setAddedFolderPaths] = useState<Set<string>>(() => new Set());

  const loadPreflight = useCallback(async () => {
    setIsLoadingPreflight(true);
    setErrorMessage(null);
    try {
      const api = window.api as {
        request?: <T>(channel: UtilityRpcChannel, payload?: unknown) => Promise<T>;
      };
      if (typeof api.request === "function") {
        const res = await api.request<SwinsianImportPreflight>(
          UtilityRpcChannel.LIBRARY_GET_SWINSIAN_IMPORT_PREFLIGHT,
        );
        setPreflight(res);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoadingPreflight(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setSummary(null);
      setErrorMessage(null);
      setAddedFolderPaths(new Set());
      void loadPreflight();
    }
  }, [open, loadPreflight]);

  if (!open) {
    return null;
  }

  const mode: SwinsianImportMode = preflight?.hasExistingLibrary ? "replace" : "initial";

  const handleFileChange = (file: File | null) => {
    if (file === null) {
      return;
    }
    const resolvedPath =
      typeof window.api.getFilePath === "function"
        ? (window.api.getFilePath(file) ?? file.name)
        : file.name;
    setFilepath(resolvedPath);
    setErrorMessage(null);
  };

  const handleImport = async () => {
    const trimmed = filepath.trim();
    if (trimmed.length === 0) {
      return;
    }
    setIsImporting(true);
    setErrorMessage(null);
    try {
      const api = window.api as {
        request?: <T>(channel: UtilityRpcChannel, payload: unknown) => Promise<T>;
      };
      if (typeof api.request === "function") {
        const res = await api.request<SwinsianImportSummary>(
          UtilityRpcChannel.LIBRARY_IMPORT_SWINSIAN_XML,
          { filepath: trimmed, mode },
        );
        setSummary(res);
        await loadNativeSnapshot();
        toast.success(
          `Imported ${String(res.importedTracksCount)} tracks and ${String(res.importedPlaylistsCount)} playlists`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      toast.error(`Swinsian import failed: ${msg}`);
    } finally {
      setIsImporting(false);
    }
  };

  const handleAddSuggestedFolder = async (folder: SuggestedWatchedFolder) => {
    try {
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        await api.request(UtilityRpcChannel.WATCHED_FOLDERS_ADD, {
          path: folder.path,
          label: folder.label,
        });
        setAddedFolderPaths((prev) => new Set(prev).add(folder.path));
        toast.success(`Added watched folder "${folder.label}"`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Import Swinsian XML"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-lg border border-border bg-surface-1 p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-text-primary">Import Swinsian Library XML</h2>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>

        {summary !== null ? (
          <div className="flex flex-col gap-3">
            <div className="rounded border border-border bg-surface-2 p-3 text-sm">
              <div className="font-medium">Import complete</div>
              <div className="mt-1 text-xs text-text-muted">
                Imported {summary.importedTracksCount} tracks, {summary.importedPlaylistsCount}{" "}
                playlists, and {summary.importedFoldersCount} folders.
                {summary.dedupedPlaylistEntriesCount > 0
                  ? ` Deduped ${String(summary.dedupedPlaylistEntriesCount)} duplicate playlist entries.`
                  : ""}
                {summary.danglingTrackRefsCount > 0
                  ? ` Skipped ${String(summary.danglingTrackRefsCount)} dangling track refs.`
                  : ""}
              </div>
              {summary.backupPath !== null && (
                <div className="mt-1 truncate text-xs text-text-muted" title={summary.backupPath}>
                  Backup saved: {summary.backupPath}
                </div>
              )}
            </div>

            {summary.suggestedWatchedFolders.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Suggested Watched Folders
                </div>
                {summary.suggestedWatchedFolders.map((folder) => {
                  const isAdded = addedFolderPaths.has(folder.path);
                  return (
                    <div
                      key={folder.path}
                      className="flex items-center justify-between gap-2 rounded border border-border px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium">{folder.label}</div>
                        <div className="truncate text-text-muted" title={folder.path}>
                          {folder.path} ({folder.trackCount} tracks)
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant={isAdded ? "secondary" : "primary"}
                        disabled={isAdded}
                        onClick={() => {
                          void handleAddSuggestedFolder(folder);
                        }}
                      >
                        {isAdded ? "Added" : "Add Folder"}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-text-muted">
              One-way import from SwinsianLibrary.XML into Raga&apos;s native SQLite library.
              Swinsian and your audio files on disk are never modified.
            </p>

            {isLoadingPreflight ? (
              <div className="text-xs text-text-muted">Checking existing library...</div>
            ) : preflight?.hasExistingLibrary ? (
              <div className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                <div className="font-semibold">Replace existing native library</div>
                <div className="mt-1 text-text-muted">
                  Re-importing will take a WAL-safe backup of raga.db first, replace{" "}
                  {preflight.existingTrackCount} existing tracks, and overwrite{" "}
                  {preflight.ragaCreatedPlaylistCount} Raga-created playlist(s) and{" "}
                  {preflight.smartPlaylistCount} Smart Playlist(s).
                  {preflight.editedTracksSinceImportCount > 0 || preflight.dirtyTagCount > 0
                    ? ` (${String(preflight.editedTracksSinceImportCount)} edited since last import, ${String(preflight.dirtyTagCount)} pending offline tag writes.)`
                    : ""}
                </div>
                <div className="mt-1 text-text-muted">
                  Watched folders and flagged format settings are preserved.
                </div>
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              <FileInput
                placeholder="Choose SwinsianLibrary.XML"
                accept=".xml"
                fullWidth={true}
                onChange={handleFileChange}
              />
              <Input
                aria-label="Swinsian XML path"
                placeholder="/Users/you/Music/SwinsianLibrary.XML"
                value={filepath}
                onChange={(e) => {
                  setFilepath(e.target.value);
                  setErrorMessage(null);
                }}
              />
            </div>

            {errorMessage !== null && (
              <div
                role="alert"
                className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400"
              >
                {errorMessage}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={onClose} disabled={isImporting}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={isImporting || filepath.trim().length === 0}
                onClick={() => {
                  void handleImport();
                }}
              >
                {isImporting
                  ? "Importing..."
                  : mode === "replace"
                    ? "Backup & Replace Library"
                    : "Import Library"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
ImportSwinsianXmlModal.displayName = "ImportSwinsianXmlModal";
