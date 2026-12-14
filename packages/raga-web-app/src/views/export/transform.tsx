import type { NativePlaylist } from "@adahiya/raga-types";
import pluralize from "pluralize";
import { useMemo } from "react";

import Tree, { type TreeNode } from "../../components/common/tree";
import { buildNativePlaylistTreeNodes } from "../../components/nativeLibrary/nativeSidebarSection";
import PlaylistTable from "../../components/playlistTable/playlistTable";
import { appStore } from "../../store/appStore";

export function Transform() {
  const selectedPlaylistIdsForExport = appStore.use.selectedPlaylistIdsForExport();
  const setSelectedPlaylistIdsForExport = appStore.use.setSelectedPlaylistIdsForExport();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const playlistsById = appStore.use.playlistsById();

  const hasNativePlaylists =
    nativeLibraryStatus === "ready" && Object.keys(playlistsById).length > 0;
  const nativeTreeNodes = useMemo(
    () => (hasNativePlaylists ? buildNativePlaylistTreeNodes(playlistsById) : []),
    [hasNativePlaylists, playlistsById],
  );
  const handleNativeSelect = (nodes: TreeNode<NativePlaylist>[]) => {
    setSelectedPlaylistIdsForExport(nodes.map((n) => n.id));
  };

  const hasSelectedAnyPlaylists = selectedPlaylistIdsForExport.length > 0;

  return (
    <>
      {hasSelectedAnyPlaylists ? (
        <span className="text-body-sm text-text-secondary">
          {selectedPlaylistIdsForExport.length}{" "}
          {pluralize("playlist", selectedPlaylistIdsForExport.length)} selected for export
        </span>
      ) : (
        <span className="text-body-sm text-text-secondary">All playlists will be exported</span>
      )}
      {hasNativePlaylists ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Tree
            nodes={nativeTreeNodes}
            selectionMode="multiple"
            selectedNodeIds={selectedPlaylistIdsForExport}
            onSelect={handleNativeSelect}
          />
        </div>
      ) : (
        <PlaylistTable
          showHeader={false}
          selectionMode="multiple"
          onSelect={setSelectedPlaylistIdsForExport}
        />
      )}
    </>
  );
}
