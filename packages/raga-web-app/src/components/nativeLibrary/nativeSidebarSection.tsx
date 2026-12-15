import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Separator,
  toast,
} from "@adahiya/raga-design-system";
import {
  type NativePlaylist,
  type SelectedCollectionId,
  UtilityRpcChannel,
  type VirtualViewId,
} from "@adahiya/raga-types";
import type React from "react";
import { useCallback, useMemo, useState } from "react";
import {
  IoAdd,
  IoCheckmark,
  IoClose,
  IoCloudOffline,
  IoFolderOutline,
  IoInformationCircleOutline,
  IoListOutline,
  IoPencilOutline,
  IoSparklesOutline,
  IoTrashOutline,
} from "react-icons/io5";

import { formatStatNumber } from "../../common/format";
import { appStore } from "../../store/appStore";
import Tree, { type TreeNode } from "../common/tree";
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

export function buildNativePlaylistTreeNodes(
  playlistsById: Record<number, NativePlaylist>,
): TreeNode<NativePlaylist>[] {
  const childrenByParent = new Map<number | null, NativePlaylist[]>();
  const allPlaylists = Object.values(playlistsById);

  for (const pl of allPlaylists) {
    const parentKey = pl.parentId !== null && pl.parentId in playlistsById ? pl.parentId : null;
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(pl);
    childrenByParent.set(parentKey, list);
  }

  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }

  const visited = new Set<number>();

  const buildLevel = (parentId: number | null): TreeNode<NativePlaylist>[] => {
    const children = childrenByParent.get(parentId);
    if (children === undefined) {
      return [];
    }
    const result: TreeNode<NativePlaylist>[] = [];
    for (const pl of children) {
      if (visited.has(pl.id)) {
        continue;
      }
      visited.add(pl.id);
      const childNodes = buildLevel(pl.id);
      result.push({
        id: String(pl.id),
        label: pl.name,
        parentId: parentId !== null ? String(parentId) : undefined,
        data: pl,
        children: childNodes.length > 0 ? childNodes : undefined,
      });
    }
    return result;
  };

  return buildLevel(null);
}

function countDescendants(playlistsById: Record<number, NativePlaylist>, rootId: number): number {
  const childrenByParent = new Map<number, number[]>();
  for (const pl of Object.values(playlistsById)) {
    if (pl.parentId !== null) {
      const list = childrenByParent.get(pl.parentId) ?? [];
      list.push(pl.id);
      childrenByParent.set(pl.parentId, list);
    }
  }
  let count = 0;
  const stack = [...(childrenByParent.get(rootId) ?? [])];
  const seen = new Set<number>([rootId]);
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    count += 1;
    const nested = childrenByParent.get(id);
    if (nested !== undefined) {
      stack.push(...nested);
    }
  }
  return count;
}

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

  const [creatingKind, setCreatingKind] = useState<"manual" | "folder" | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [renamingPlaylistId, setRenamingPlaylistId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [pendingDeletePlaylist, setPendingDeletePlaylist] = useState<NativePlaylist | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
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

  const totalPlaylistCount = useMemo(() => Object.keys(playlistsById).length, [playlistsById]);
  const playlistTreeNodes = useMemo(
    () => buildNativePlaylistTreeNodes(playlistsById),
    [playlistsById],
  );

  const selectedPlaylistNodeIds = useMemo(() => {
    if (!selectedCollectionId.startsWith("playlist:")) {
      return [];
    }
    return [selectedCollectionId.slice("playlist:".length)];
  }, [selectedCollectionId]);

  const handleSelectPlaylistNodes = useCallback(
    (nodes: TreeNode<NativePlaylist>[]) => {
      if (nodes.length === 0) {
        setSelectedCollectionId("virtual:all");
        return;
      }
      const first = nodes[0];
      setSelectedCollectionId(`playlist:${first.id}` as SelectedCollectionId);
    },
    [setSelectedCollectionId],
  );

  const handleCreatePlaylist = async (kind: "manual" | "folder") => {
    const trimmed = newPlaylistName.trim();
    if (trimmed.length === 0) {
      setCreatingKind(null);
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
        setCreatingKind(null);
        if (kind === "manual") {
          setSelectedCollectionId(`playlist:${String(res.playlistId)}` as SelectedCollectionId);
        }
        toast.success(`Created ${kind === "folder" ? "folder" : "playlist"} "${trimmed}"`);
      }
    } finally {
      setIsCreating(false);
    }
  };

  const handleRenamePlaylist = useCallback(
    async (playlistId: number, currentName: string) => {
      const trimmed = renameDraft.trim();
      setRenamingPlaylistId(null);
      // No-op if empty or unchanged
      if (trimmed.length === 0 || trimmed === currentName.trim()) {
        return;
      }
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        try {
          await api.request(UtilityRpcChannel.PLAYLISTS_UPDATE, {
            playlistId,
            name: trimmed,
          });
          toast.success(`Renamed playlist to "${trimmed}"`);
        } catch (err) {
          toast.error(
            `Failed to rename playlist: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    },
    [renameDraft],
  );

  const handleConfirmDeletePlaylist = async () => {
    if (pendingDeletePlaylist === null) {
      return;
    }
    const target = pendingDeletePlaylist;
    setIsDeleting(true);
    try {
      const api = window.api as {
        request?: (
          channel: UtilityRpcChannel,
          payload: unknown,
        ) => Promise<{ deletedPlaylistIds?: number[] }>;
      };
      if (typeof api.request === "function") {
        const res = await api.request(UtilityRpcChannel.PLAYLISTS_DELETE, {
          playlistId: target.id,
        });
        const deletedIds = new Set(res.deletedPlaylistIds ?? [target.id]);
        if (
          selectedCollectionId.startsWith("playlist:") &&
          deletedIds.has(Number(selectedCollectionId.slice("playlist:".length)))
        ) {
          setSelectedCollectionId("virtual:all");
        }
        toast.success(`Deleted "${target.name}"`);
      }
      setPendingDeletePlaylist(null);
    } catch (err) {
      toast.error(
        `Failed to delete "${target.name}": ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const renderPlaylistNodeContent = useCallback(
    (node: TreeNode<NativePlaylist>) => {
      const pl = node.data;
      const isRenaming = renamingPlaylistId === pl.id;
      if (isRenaming) {
        return (
          <div
            className="flex flex-1 items-center gap-1"
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            <Input
              autoFocus
              aria-label="Rename playlist input"
              className="h-5 py-0 text-xs"
              value={renameDraft}
              onChange={(e) => {
                setRenameDraft(e.target.value);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleRenamePlaylist(pl.id, pl.name);
                } else if (e.key === "Escape") {
                  setRenamingPlaylistId(null);
                }
              }}
              onBlur={() => {
                void handleRenamePlaylist(pl.id, pl.name);
              }}
            />
            <button
              type="button"
              aria-label="Save playlist rename"
              onMouseDown={(e) => {
                e.preventDefault();
              }}
              onClick={(e) => {
                e.stopPropagation();
                void handleRenamePlaylist(pl.id, pl.name);
              }}
            >
              <IoCheckmark />
            </button>
          </div>
        );
      }

      return (
        <div className="flex min-w-0 flex-1 items-center justify-between gap-1 text-xs">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
            {pl.kind === "folder" ? (
              <IoFolderOutline className="shrink-0 text-text-muted" />
            ) : pl.kind === "smart" ? (
              <IoSparklesOutline className="shrink-0 text-text-muted" />
            ) : (
              <IoListOutline className="shrink-0 text-text-muted" />
            )}
            <span className="truncate">{pl.name}</span>
          </div>
          <div className="ml-1 flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
            <button
              type="button"
              aria-label={`Rename playlist ${pl.name}`}
              className="text-text-muted hover:text-text-primary"
              onClick={(e) => {
                e.stopPropagation();
                setRenamingPlaylistId(pl.id);
                setRenameDraft(pl.name);
              }}
            >
              <IoPencilOutline />
            </button>
            <button
              type="button"
              aria-label={`Delete playlist ${pl.name}`}
              className="text-text-muted hover:text-red-400"
              onClick={(e) => {
                e.stopPropagation();
                setPendingDeletePlaylist(pl);
              }}
            >
              <IoTrashOutline />
            </button>
          </div>
        </div>
      );
    },
    [renamingPlaylistId, renameDraft, handleRenamePlaylist],
  );

  const pendingDeleteDescendantCount = useMemo(() => {
    if (pendingDeletePlaylist?.kind !== "folder") {
      return 0;
    }
    return countDescendants(playlistsById, pendingDeletePlaylist.id);
  }, [pendingDeletePlaylist, playlistsById]);

  const webApi = window.api as {
    platform?: string;
    toggleSimulatedVolumeOffline?: (volumePath: string) => void;
  };
  const isSsdOffline = volumeStatusByPath["/Volumes/DJ_SSD"] === "offline";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 py-2">
      <div className="flex shrink-0 items-center justify-between">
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

      <div className="flex shrink-0 flex-col gap-0.5">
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
              <span className="tabular-nums opacity-75">{formatStatNumber(counts[view.id])}</span>
            </button>
          );
        })}
      </div>

      <Separator orientation="horizontal" />

      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        <div className="flex shrink-0 items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Playlists{" "}
            {totalPlaylistCount > 0 && (
              <span className="font-normal opacity-75">
                ({formatStatNumber(totalPlaylistCount)})
              </span>
            )}
          </span>
          <div className="flex items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" aria-label="New Playlist">
                  <IoAdd className="mr-0.5" />
                  New
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    setCreatingKind("manual");
                    setNewPlaylistName("");
                  }}
                >
                  <IoListOutline className="mr-1.5" />
                  New Playlist
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setCreatingKind("folder");
                    setNewPlaylistName("");
                  }}
                >
                  <IoFolderOutline className="mr-1.5" />
                  New Folder
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setIsSmartEditorOpen(true);
                  }}
                >
                  <IoSparklesOutline className="mr-1.5" />
                  New Smart Playlist
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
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

        {creatingKind !== null && (
          <div className="flex shrink-0 items-center gap-1">
            <Input
              autoFocus
              value={newPlaylistName}
              placeholder={creatingKind === "folder" ? "Folder name..." : "Playlist name..."}
              aria-label={creatingKind === "folder" ? "New folder name" : "New playlist name"}
              onChange={(e) => {
                setNewPlaylistName(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleCreatePlaylist(creatingKind);
                } else if (e.key === "Escape") {
                  setCreatingKind(null);
                  setNewPlaylistName("");
                }
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              disabled={isCreating || newPlaylistName.trim().length === 0}
              aria-label="Confirm Create Playlist"
              onClick={() => {
                void handleCreatePlaylist(creatingKind);
              }}
            >
              <IoCheckmark />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Cancel Create Playlist"
              onClick={() => {
                setCreatingKind(null);
                setNewPlaylistName("");
              }}
            >
              <IoClose />
            </Button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          <Tree
            nodes={playlistTreeNodes}
            selectionMode="single"
            selectedNodeIds={selectedPlaylistNodeIds}
            onSelect={handleSelectPlaylistNodes}
            renderNodeContent={renderPlaylistNodeContent}
          />
        </div>
      </div>

      <Dialog
        open={pendingDeletePlaylist !== null}
        onOpenChange={(open) => {
          if (!open && !isDeleting) {
            setPendingDeletePlaylist(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Delete {pendingDeletePlaylist?.kind === "folder" ? "folder" : "playlist"} &ldquo;
              {pendingDeletePlaylist?.name}&rdquo;?
            </DialogTitle>
            <DialogDescription>
              {pendingDeletePlaylist?.kind === "folder" && pendingDeleteDescendantCount > 0 ? (
                <>
                  This will permanently delete this folder and{" "}
                  {formatStatNumber(pendingDeleteDescendantCount)} nested{" "}
                  {pendingDeleteDescendantCount === 1 ? "item" : "items"} inside it. This action is
                  irreversible and cannot be undone.
                </>
              ) : (
                <>This action is irreversible and cannot be undone.</>
              )}{" "}
              Your tracks and audio files in the library will not be deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              size="sm"
              variant="secondary"
              disabled={isDeleting}
              onClick={() => {
                setPendingDeletePlaylist(null);
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={isDeleting}
              onClick={() => {
                void handleConfirmDeletePlaylist();
              }}
            >
              {isDeleting
                ? "Deleting..."
                : `Delete ${pendingDeletePlaylist?.kind === "folder" ? "Folder" : "Playlist"}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
