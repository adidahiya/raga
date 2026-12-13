import { Button, Input, Separator, toast } from "@adahiya/raga-design-system";
import {
  type SelectedCollectionId,
  UtilityRpcChannel,
  type VirtualViewId,
} from "@adahiya/raga-types";
import React, { useMemo, useState } from "react";
import {
  IoAdd,
  IoCheckmark,
  IoCloudOffline,
  IoFolderOutline,
  IoInformationCircleOutline,
  IoListOutline,
  IoPencilOutline,
  IoSparklesOutline,
  IoTrashOutline,
} from "react-icons/io5";

import { appStore } from "../../store/appStore";
import { DuplicateFinderModal } from "../duplicates/duplicateFinderModal";
import { ImportSwinsianXmlModal } from "../import/importSwinsianXmlModal";
import { SmartPlaylistEditorModal } from "../smartPlaylists/smartPlaylistEditorModal";
import { WatchedFoldersAndSwapsModal } from "../watchedFolders/watchedFoldersAndSwapsModal";

const VIRTUAL_VIEWS: { id: VirtualViewId; label: string }[] = [
  { id: "virtual:all", label: "All Tracks" },
  { id: "virtual:recent", label: "Recently Added" },
  { id: "virtual:unassigned", label: "Unassigned" },
  { id: "virtual:flagged", label: "Flagged Formats" },
  { id: "virtual:missing", label: "Missing Files" },
  { id: "virtual:removed", label: "Removed" },
];

export const NativeSidebarSection: React.FC = () => {
  const tracksById = appStore.use.tracksById();
  const excludedTracksCount = appStore.use.excludedTracksCount();
  const playlistsById = appStore.use.playlistsById();
  const playlistIdsByTrackId = appStore.use.playlistIdsByTrackId();
  const flaggedFormats = appStore.use.flaggedFormats();
  const selectedCollectionId = appStore.use.selectedCollectionId();
  const setSelectedCollectionId = appStore.use.setSelectedCollectionId();
  const isInspectorOpen = appStore.use.isInspectorOpen();
  const toggleInspector = appStore.use.toggleInspector();
  const volumeStatusByPath = appStore.use.volumeStatusByPath();
  const formatSwapCandidateCount = appStore.use.formatSwapCandidateCount();

  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [renamingPlaylistId, setRenamingPlaylistId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [isSmartEditorOpen, setIsSmartEditorOpen] = useState(false);
  const [isDuplicateFinderOpen, setIsDuplicateFinderOpen] = useState(false);
  const [isFoldersSwapsOpen, setIsFoldersSwapsOpen] = useState(false);
  const [isImportSwinsianOpen, setIsImportSwinsianOpen] = useState(false);

  const counts = useMemo(() => {
    const tracks = Object.values(tracksById);
    const thirtyDaysAgo = Date.now() - 30 * 86_400_000;
    return {
      "virtual:all": tracks.length,
      "virtual:recent": tracks.filter((t) => Date.parse(t.dateAdded) >= thirtyDaysAgo).length,
      "virtual:unassigned": tracks.filter((t) => {
        const list = playlistIdsByTrackId[t.id] as number[] | undefined;
        return list === undefined || list.length === 0;
      }).length,
      "virtual:flagged": tracks.filter((t) => flaggedFormats.includes(t.format)).length,
      "virtual:missing": tracks.filter((t) => t.fileStatus === "missing").length,
      "virtual:removed": excludedTracksCount,
    } satisfies Record<VirtualViewId, number>;
  }, [tracksById, playlistIdsByTrackId, flaggedFormats, excludedTracksCount]);

  const playlists = useMemo(
    () => Object.values(playlistsById).sort((a, b) => a.sortOrder - b.sortOrder),
    [playlistsById],
  );

  const handleCreatePlaylist = async (kind: "manual" | "folder") => {
    const trimmed = newPlaylistName.trim();
    if (trimmed.length === 0) {
      return;
    }
    setIsCreating(true);
    try {
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<{ playlistId: number }>;
      };
      if (typeof api.request === "function") {
        const res = await api.request(UtilityRpcChannel.PLAYLISTS_CREATE, {
          name: trimmed,
          kind,
        });
        setNewPlaylistName("");
        setSelectedCollectionId(`playlist:${String(res.playlistId)}` as SelectedCollectionId);
        toast.success(`Created ${kind} "${trimmed}"`);
      }
    } finally {
      setIsCreating(false);
    }
  };

  const handleRenamePlaylist = async (playlistId: number) => {
    const trimmed = renameDraft.trim();
    setRenamingPlaylistId(null);
    if (trimmed.length === 0) {
      return;
    }
    const api = window.api as {
      request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
    };
    if (typeof api.request === "function") {
      await api.request(UtilityRpcChannel.PLAYLISTS_UPDATE, {
        playlistId,
        name: trimmed,
      });
      toast.success(`Renamed playlist to "${trimmed}"`);
    }
  };

  const handleDeletePlaylist = async (playlistId: number, name: string) => {
    const api = window.api as {
      request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
    };
    if (typeof api.request === "function") {
      await api.request(UtilityRpcChannel.PLAYLISTS_DELETE, { playlistId });
      if (selectedCollectionId === `playlist:${String(playlistId)}`) {
        setSelectedCollectionId("virtual:all");
      }
      toast.success(`Deleted "${name}"`);
    }
  };

  const webApi = window.api as {
    platform?: string;
    toggleSimulatedVolumeOffline?: (volumePath: string) => void;
  };
  const isSsdOffline = volumeStatusByPath["/Volumes/DJ_SSD"] === "offline";

  return (
    <div className="flex flex-col gap-2 px-2 py-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
          Library
        </span>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            aria-label="Import Swinsian XML"
            title="Import SwinsianLibrary.XML"
            onClick={() => {
              setIsImportSwinsianOpen(true);
            }}
          >
            Import
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Watched Folders and Format Swaps"
            title="Watched Folders & Format Swaps"
            onClick={() => {
              setIsFoldersSwapsOpen(true);
            }}
          >
            Folders{formatSwapCandidateCount > 0 ? ` (${String(formatSwapCandidateCount)})` : ""}
          </Button>
          <Button
            size="sm"
            variant={isInspectorOpen ? "secondary" : "ghost"}
            aria-label="Toggle Track Inspector"
            title="Toggle Track Inspector (⌘I)"
            onClick={toggleInspector}
          >
            <IoInformationCircleOutline />
          </Button>
          {webApi.platform === "web" &&
            typeof webApi.toggleSimulatedVolumeOffline === "function" && (
              <Button
                size="sm"
                variant={isSsdOffline ? "secondary" : "ghost"}
                aria-label="Toggle DJ SSD Offline"
                title="Simulate DJ SSD offline/online"
                onClick={() => {
                  webApi.toggleSimulatedVolumeOffline?.("/Volumes/DJ_SSD");
                }}
              >
                <IoCloudOffline />
              </Button>
            )}
        </div>
      </div>

      <div className="flex flex-col gap-0.5">
        {VIRTUAL_VIEWS.map((view) => {
          const active = selectedCollectionId === view.id;
          return (
            <button
              key={view.id}
              type="button"
              onClick={() => {
                setSelectedCollectionId(view.id);
              }}
              className={`flex items-center justify-between rounded px-2 py-1 text-left text-xs transition-colors ${
                active
                  ? "bg-surface-2 font-medium text-text-primary"
                  : "text-text-muted hover:bg-surface-2/60 hover:text-text-primary"
              }`}
            >
              <span>{view.label}</span>
              <span className="tabular-nums opacity-75">{String(counts[view.id])}</span>
            </button>
          );
        })}
      </div>

      <Separator orientation="horizontal" />

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Native Playlists
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              aria-label="New Smart Playlist"
              onClick={() => {
                setIsSmartEditorOpen(true);
              }}
            >
              + Smart
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Find Duplicates"
              onClick={() => {
                setIsDuplicateFinderOpen(true);
              }}
            >
              Dupes
            </Button>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Input
            value={newPlaylistName}
            placeholder="New playlist..."
            aria-label="New playlist name"
            onChange={(e) => {
              setNewPlaylistName(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleCreatePlaylist("manual");
              }
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            disabled={isCreating || newPlaylistName.trim().length === 0}
            aria-label="Create Playlist"
            onClick={() => {
              void handleCreatePlaylist("manual");
            }}
          >
            <IoAdd />
          </Button>
        </div>

        <div className="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
          {playlists.map((pl) => {
            const colId = `playlist:${String(pl.id)}` as SelectedCollectionId;
            const active = selectedCollectionId === colId;
            const isRenaming = renamingPlaylistId === pl.id;
            return (
              <div
                key={pl.id}
                className={`group flex items-center justify-between rounded px-2 py-1 text-xs ${
                  active
                    ? "bg-surface-2 font-medium text-text-primary"
                    : "text-text-muted hover:bg-surface-2/60 hover:text-text-primary"
                }`}
              >
                {isRenaming ? (
                  <div className="flex flex-1 items-center gap-1">
                    <Input
                      aria-label="Rename playlist input"
                      value={renameDraft}
                      onChange={(e) => {
                        setRenameDraft(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleRenamePlaylist(pl.id);
                        } else if (e.key === "Escape") {
                          setRenamingPlaylistId(null);
                        }
                      }}
                    />
                    <button
                      type="button"
                      aria-label="Save playlist rename"
                      onClick={() => {
                        void handleRenamePlaylist(pl.id);
                      }}
                    >
                      <IoCheckmark />
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left"
                      onClick={() => {
                        setSelectedCollectionId(colId);
                      }}
                    >
                      {pl.kind === "folder" ? (
                        <IoFolderOutline className="shrink-0" />
                      ) : pl.kind === "smart" ? (
                        <IoSparklesOutline className="shrink-0" />
                      ) : (
                        <IoListOutline className="shrink-0" />
                      )}
                      <span className="truncate">{pl.name}</span>
                    </button>
                    <div className="ml-1 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        aria-label={`Rename playlist ${pl.name}`}
                        className="hover:text-text-primary"
                        onClick={() => {
                          setRenamingPlaylistId(pl.id);
                          setRenameDraft(pl.name);
                        }}
                      >
                        <IoPencilOutline />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete playlist ${pl.name}`}
                        className="hover:text-red-400"
                        onClick={() => {
                          void handleDeletePlaylist(pl.id, pl.name);
                        }}
                      >
                        <IoTrashOutline />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <SmartPlaylistEditorModal
        open={isSmartEditorOpen}
        onClose={() => {
          setIsSmartEditorOpen(false);
        }}
      />
      <DuplicateFinderModal
        open={isDuplicateFinderOpen}
        onClose={() => {
          setIsDuplicateFinderOpen(false);
        }}
      />
      <WatchedFoldersAndSwapsModal
        open={isFoldersSwapsOpen}
        onClose={() => {
          setIsFoldersSwapsOpen(false);
        }}
      />
      <ImportSwinsianXmlModal
        open={isImportSwinsianOpen}
        onClose={() => {
          setIsImportSwinsianOpen(false);
        }}
      />
    </div>
  );
};
NativeSidebarSection.displayName = "NativeSidebarSection";
