import { Separator } from "@adahiya/raga-design-system";
import type { PlaylistDefinition } from "@adahiya/raga-types";
import { memo, useCallback, useMemo } from "react";
import { Roarr as log } from "roarr";

import { formatStatNumber } from "../../common/format";
import { appStore } from "../../store/appStore";
import { useLibraryOrThrow } from "../../store/useLibraryOrThrow";
import Tree, { type TreeNode, type TreeSelectionMode } from "../common/tree";
import styles from "./playlistTable.module.scss";

// COMPONENTS
// -------------------------------------------------------------------------------------------------

interface PlaylistTableProps {
  /** @default true */
  showHeader?: boolean;

  /** @default "none" */
  selectionMode?: TreeSelectionMode;

  /** Callback invoked when a playlist is selected or deselected. */
  onSelect?: (playlistIds: string[]) => void;

  /** Controlled selected playlist IDs. Defaults to the active playlist in single-selection mode. */
  selectedNodeIds?: string[];

  className?: string;
}

function PlaylistTable({
  showHeader = true,
  selectionMode = "none",
  onSelect,
  selectedNodeIds: controlledSelectedNodeIds,
  className,
}: PlaylistTableProps) {
  const numTotalPlaylists = Object.keys(appStore.use.libraryPlaylists() ?? {}).length;
  const playlistDefNodes = usePlaylistTreeNodes();

  const selectedPlaylistId = appStore.use.selectedPlaylistId();

  const defaultSelectedNodeIds = useMemo(() => {
    return selectionMode === "none" || selectedPlaylistId === undefined ? [] : [selectedPlaylistId];
  }, [selectionMode, selectedPlaylistId]);
  const selectedNodeIds = controlledSelectedNodeIds ?? defaultSelectedNodeIds;

  // Selection state is controlled by the caller and rendered by the Tree component.
  const handleSelect = useCallback(
    (nodes: TreeNode<PlaylistDefinition>[]) => {
      if (selectionMode === "single") {
        if (nodes.length === 0) {
          // No playlist selected
          onSelect?.([]);
        } else {
          const firstNode = nodes[0];
          log.debug(`[client] selected playlist ${firstNode.id}: '${firstNode.data.Name}'`);
          onSelect?.([firstNode.id]);
        }
      } else if (selectionMode === "multiple") {
        onSelect?.(nodes.map((n) => n.id));
      }
    },
    [onSelect, selectionMode],
  );

  return (
    <div className={`${styles.playlistTableContainer}${className ? ` ${className}` : ""}`}>
      {showHeader && (
        <>
          <div className={styles.header}>
            <div className={styles.headerContent}>
              <span>
                Playlists{" "}
                <span className="text-text-muted text-body-sm">
                  ({formatStatNumber(numTotalPlaylists)})
                </span>
              </span>
            </div>
          </div>
          <Separator />
        </>
      )}
      <div className={styles.body}>
        <Tree
          nodes={playlistDefNodes}
          selectionMode={selectionMode}
          selectedNodeIds={selectedNodeIds}
          onSelect={handleSelect}
        />
      </div>
    </div>
  );
}

export default memo(PlaylistTable);

// HOOKS
// -------------------------------------------------------------------------------------------------

/**
 * Gets the list of playlist definitions in the music library as tree data nodes.
 *
 * TODO: consider returning design-system tree nodes instead of an intermediate data structure.
 */
function usePlaylistTreeNodes(): TreeNode<PlaylistDefinition>[] {
  const { Playlists: playlistDefs } = useLibraryOrThrow();

  const folderChildrenByParentId = useMemo<PartialRecord<string, PlaylistDefinition[]>>(
    () =>
      playlistDefs.reduce<PartialRecord<string, PlaylistDefinition[]>>((acc, playlist) => {
        const parentId = playlist["Parent Persistent ID"];
        if (parentId !== undefined) {
          const parent = acc[parentId];
          if (parent !== undefined) {
            parent.push(playlist);
          } else {
            acc[parentId] = [playlist];
          }
        }
        return acc;
      }, {}),
    [playlistDefs],
  );

  const playlistIsFolderWithChildren = useCallback(
    (playlistId: string) => folderChildrenByParentId[playlistId] !== undefined,
    [folderChildrenByParentId],
  );

  const recursivelyGetFolderChildren = useCallback(
    function buildChildren(playlistId: string): TreeNode<PlaylistDefinition>[] | undefined {
      if (!playlistIsFolderWithChildren(playlistId)) {
        return undefined;
      }

      return folderChildrenByParentId[playlistId]!.map(
        (def: PlaylistDefinition): TreeNode<PlaylistDefinition> => ({
          children: buildChildren(def["Playlist Persistent ID"]),
          data: def,
          id: def["Playlist Persistent ID"],
          label: def.Name,
          parentId: def["Parent Persistent ID"],
        }),
      );
    },
    [folderChildrenByParentId, playlistIsFolderWithChildren],
  );

  return useMemo<TreeNode<PlaylistDefinition>[]>(
    () =>
      playlistDefs
        .filter((p) => !p.Master && p.Name !== "Music" && p["Parent Persistent ID"] === undefined)
        .map(
          (d) =>
            ({
              children: recursivelyGetFolderChildren(d["Playlist Persistent ID"]),
              data: d,
              id: d["Playlist Persistent ID"],
              label: d.Name,
              parentId: d["Parent Persistent ID"],
            }) satisfies TreeNode<PlaylistDefinition>,
        ),
    [playlistDefs, recursivelyGetFolderChildren],
  );
}
