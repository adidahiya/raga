import type { PlaylistDefinition, SwinsianTrackDefinition } from "@adahiya/raga-types";
import { useCallback, useMemo, useRef, useState } from "react";

import { useOperationCallback } from "../../hooks";
import { appStore } from "../../store/appStore";
import { useLibraryOrThrow } from "../../store/useLibraryOrThrow";

export interface ExportPlaylistNode {
  id: string;
  name: string;
  parentId: string | undefined;
  parentName: string | undefined;
  isFolder: boolean;
  trackCount: number;
  trackIds: number[];
  minBpm: number | undefined;
  maxBpm: number | undefined;
  missingBpmCount: number;
  missingGenreCount: number;
  children: ExportPlaylistNode[];
  leafIds: string[];
  playlistDef: PlaylistDefinition;
}

export interface BpmBucket {
  label: string;
  count: number;
  pct: number;
}

export interface GenreCount {
  genre: string;
  count: number;
}

export interface ExportStats {
  isExportingAll: boolean;
  selectedPlaylistCount: number;
  totalPlaylistCount: number;
  folderCount: number;
  trackCount: number;
  totalLibraryTrackCount: number;
  totalDurationMs: number;
  totalSizeBytes: number;
  tracksWithBpm: number;
  missingBpmCount: number;
  bpmCoveragePct: number;
  minBpm: number | undefined;
  maxBpm: number | undefined;
  avgBpm: number | undefined;
  tracksWithGenre: number;
  missingGenreCount: number;
  genreCoveragePct: number;
  bpmBuckets: BpmBucket[];
  topGenres: GenreCount[];
}

export interface UseExportDataResult {
  libraryInputFilepath: string | undefined;
  libraryOutputFilepath: string | undefined;
  libraryWriteState: "none" | "ready" | "busy";
  selectedPlaylistIds: string[];
  selectedIdSet: Set<string>;
  playlistTree: ExportPlaylistNode[];
  topLevelFolders: ExportPlaylistNode[];
  stats: ExportStats;
  isExportComplete: boolean;
  lastExportedAt: Date | undefined;
  handleTogglePlaylistOrFolder: (node: ExportPlaylistNode) => void;
  handleSelectAllPlaylists: () => void;
  handleClearSelection: () => void;
  handleSelectFolderOnly: (folderId: string) => void;
  handleOutputFileChange: (file: File | null) => void;
  handleOutputPathTextChange: (value: string) => void;
  handleExport: () => void;
}

export function formatTotalDuration(durationMs: number): string {
  const totalMinutes = Math.round(durationMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return `${minutes.toString()}m`;
  }
  return `${hours.toString()}h ${minutes.toString()}m`;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) {
    return "0 MB";
  }
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) {
    return `${gb.toFixed(2)} GB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb).toString()} MB`;
}

export function getBasename(filepath: string | undefined): string {
  if (!filepath) {
    return "Not selected";
  }
  const parts = filepath.split("/");
  return parts[parts.length - 1] || filepath;
}

function getNumericBpm(track: SwinsianTrackDefinition): number | undefined {
  const raw = track.BPM;
  if (typeof raw === "number" && raw > 0) {
    return raw;
  }
  return undefined;
}

function getStringGenre(track: SwinsianTrackDefinition): string | undefined {
  const raw = track.Genre;
  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw.trim();
  }
  return undefined;
}

export function buildPlaylistTree(
  playlists: PlaylistDefinition[],
  tracks: Record<number, SwinsianTrackDefinition>,
): {
  playlistTree: ExportPlaylistNode[];
  leafPlaylists: ExportPlaylistNode[];
  topLevelFolders: ExportPlaylistNode[];
  folderCount: number;
  nodeById: Map<string, ExportPlaylistNode>;
} {
  const playlistDefs = playlists.filter((p) => !p.Master && p.Name !== "Music");
  const childrenMap = new Map<string, PlaylistDefinition[]>();

  for (const def of playlistDefs) {
    const parentId = def["Parent Persistent ID"];
    if (parentId !== undefined) {
      const list = childrenMap.get(parentId) ?? [];
      list.push(def);
      childrenMap.set(parentId, list);
    }
  }

  const leaves: ExportPlaylistNode[] = [];
  let folderCount = 0;
  const builtById = new Map<string, ExportPlaylistNode>();

  const buildNode = (def: PlaylistDefinition, parentName?: string): ExportPlaylistNode => {
    const id = def["Playlist Persistent ID"];
    const rawChildren = childrenMap.get(id) ?? [];
    const isFolder = rawChildren.length > 0;
    const children = rawChildren.map((child) => buildNode(child, def.Name));

    // Deduplicate track IDs recursively across arbitrarily nested folders
    const trackIds = isFolder
      ? Array.from(new Set(children.flatMap((c) => c.trackIds)))
      : def["Playlist Items"].map((item) => item["Track ID"]);

    let minBpm: number | undefined;
    let maxBpm: number | undefined;
    let missingBpmCount = 0;
    let missingGenreCount = 0;

    for (const trackId of trackIds) {
      const track = tracks[trackId];
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!track) {
        continue;
      }
      const bpm = getNumericBpm(track);
      if (bpm === undefined) {
        missingBpmCount++;
      } else {
        minBpm = minBpm === undefined ? bpm : Math.min(minBpm, bpm);
        maxBpm = maxBpm === undefined ? bpm : Math.max(maxBpm, bpm);
      }
      if (getStringGenre(track) === undefined) {
        missingGenreCount++;
      }
    }

    const leafIds = isFolder ? children.flatMap((c) => c.leafIds) : [id];

    const node: ExportPlaylistNode = {
      id,
      name: def.Name,
      parentId: def["Parent Persistent ID"],
      parentName,
      isFolder,
      trackCount: trackIds.length,
      trackIds,
      minBpm,
      maxBpm,
      missingBpmCount,
      missingGenreCount,
      children,
      leafIds,
      playlistDef: def,
    };

    builtById.set(id, node);
    if (isFolder) {
      folderCount++;
    } else {
      leaves.push(node);
    }
    return node;
  };

  const roots = playlistDefs
    .filter((p) => p["Parent Persistent ID"] === undefined)
    .map((def) => buildNode(def));

  const topLevelFolders = roots.filter((node) => node.isFolder);

  return {
    playlistTree: roots,
    leafPlaylists: leaves,
    topLevelFolders,
    folderCount,
    nodeById: builtById,
  };
}

export function computeExportStats(
  tracks: Record<number, SwinsianTrackDefinition>,
  leafPlaylists: ExportPlaylistNode[],
  folderCount: number,
  selectedPlaylistIds: string[],
): ExportStats {
  const isExportingAll = selectedPlaylistIds.length === 0;
  const selectedIdSet = new Set(selectedPlaylistIds);
  const activeLeaves = isExportingAll
    ? leafPlaylists
    : leafPlaylists.filter((leaf) => selectedIdSet.has(leaf.id));

  const trackMap = new Map<number, SwinsianTrackDefinition>();
  if (isExportingAll) {
    for (const track of Object.values(tracks)) {
      trackMap.set(track["Track ID"], track);
    }
  } else {
    for (const leaf of activeLeaves) {
      for (const trackId of leaf.trackIds) {
        const track = tracks[trackId];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (track) {
          trackMap.set(track["Track ID"], track);
        }
      }
    }
  }

  const exportTracks = Array.from(trackMap.values());
  let totalDurationMs = 0;
  let totalSizeBytes = 0;
  let tracksWithBpm = 0;
  let bpmSum = 0;
  let minBpm: number | undefined;
  let maxBpm: number | undefined;
  let tracksWithGenre = 0;
  const genreCounts = new Map<string, number>();

  const bucketDefs = [
    { label: "< 120", min: 0, max: 120, count: 0 },
    { label: "120–<127", min: 120, max: 127, count: 0 },
    { label: "127–<134", min: 127, max: 134, count: 0 },
    { label: "134–<141", min: 134, max: 141, count: 0 },
    { label: "141+", min: 141, max: Infinity, count: 0 },
  ];

  for (const track of exportTracks) {
    if (typeof track["Total Time"] === "number") {
      totalDurationMs += track["Total Time"];
    }
    if (typeof track.Size === "number") {
      totalSizeBytes += track.Size;
    }
    const bpm = getNumericBpm(track);
    if (bpm !== undefined) {
      tracksWithBpm++;
      bpmSum += bpm;
      minBpm = minBpm === undefined ? bpm : Math.min(minBpm, bpm);
      maxBpm = maxBpm === undefined ? bpm : Math.max(maxBpm, bpm);
      const bucket = bucketDefs.find((b) => bpm >= b.min && bpm < b.max);
      if (bucket) {
        bucket.count++;
      }
    }
    const genre = getStringGenre(track);
    if (genre !== undefined) {
      tracksWithGenre++;
      genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
    }
  }

  const trackCount = exportTracks.length;
  const missingBpmCount = trackCount - tracksWithBpm;
  const missingGenreCount = trackCount - tracksWithGenre;
  const bpmCoveragePct = trackCount > 0 ? Math.round((tracksWithBpm / trackCount) * 100) : 100;
  const genreCoveragePct = trackCount > 0 ? Math.round((tracksWithGenre / trackCount) * 100) : 100;
  const avgBpm = tracksWithBpm > 0 ? Math.round(bpmSum / tracksWithBpm) : undefined;

  const maxBucketCount = Math.max(1, ...bucketDefs.map((b) => b.count));
  const bpmBuckets: BpmBucket[] = bucketDefs.map((b) => ({
    label: b.label,
    count: b.count,
    pct: Math.round((b.count / maxBucketCount) * 100),
  }));

  const topGenres: GenreCount[] = Array.from(genreCounts.entries())
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    isExportingAll,
    selectedPlaylistCount: activeLeaves.length,
    totalPlaylistCount: leafPlaylists.length,
    folderCount,
    trackCount,
    totalLibraryTrackCount: Object.keys(tracks).length,
    totalDurationMs,
    totalSizeBytes,
    tracksWithBpm,
    missingBpmCount,
    bpmCoveragePct,
    minBpm,
    maxBpm,
    avgBpm,
    tracksWithGenre,
    missingGenreCount,
    genreCoveragePct,
    bpmBuckets,
    topGenres,
  };
}

export function useExportData(): UseExportDataResult {
  const library = useLibraryOrThrow();
  const libraryInputFilepath = appStore.use.libraryInputFilepath();
  const libraryOutputFilepath = appStore.use.libraryOutputFilepath();
  const setLibraryOutputFilepath = appStore.use.setLibraryOutputFilepath();
  const writeModifiedLibrary = appStore.use.writeModifiedLibrary();
  const libraryWriteState = appStore.use.libraryWriteState();
  const storedPlaylistIds = appStore.use.selectedPlaylistIdsForExport();
  const setSelectedPlaylistIds = appStore.use.setSelectedPlaylistIdsForExport();

  const isCompletingRef = useRef(false);
  const [isExportComplete, setIsExportComplete] = useState(false);
  const [lastExportedAt, setLastExportedAt] = useState<Date | undefined>(undefined);

  const { playlistTree, leafPlaylists, topLevelFolders, folderCount, nodeById } = useMemo(
    () => buildPlaylistTree(library.Playlists, library.Tracks),
    [library],
  );

  const selectedPlaylistIds = useMemo(
    () => storedPlaylistIds.filter((id) => nodeById.has(id)),
    [storedPlaylistIds, nodeById],
  );

  const selectedIdSet = useMemo(
    () =>
      new Set(
        selectedPlaylistIds.length === 0 ? leafPlaylists.map((p) => p.id) : selectedPlaylistIds,
      ),
    [leafPlaylists, selectedPlaylistIds],
  );

  const stats = useMemo(
    () => computeExportStats(library.Tracks, leafPlaylists, folderCount, selectedPlaylistIds),
    [library.Tracks, leafPlaylists, folderCount, selectedPlaylistIds],
  );

  const handleTogglePlaylistOrFolder = useCallback(
    (node: ExportPlaylistNode) => {
      const next = new Set(selectedIdSet);
      const allSelected = node.leafIds.every((id) => next.has(id));
      if (allSelected) {
        for (const id of node.leafIds) {
          next.delete(id);
        }
      } else {
        for (const id of node.leafIds) {
          next.add(id);
        }
      }
      setSelectedPlaylistIds(Array.from(next));
      setIsExportComplete(false);
    },
    [selectedIdSet, setSelectedPlaylistIds],
  );

  const handleSelectAllPlaylists = useCallback(() => {
    setSelectedPlaylistIds(leafPlaylists.map((l) => l.id));
    setIsExportComplete(false);
  }, [leafPlaylists, setSelectedPlaylistIds]);

  const handleClearSelection = useCallback(() => {
    setSelectedPlaylistIds([]);
    setIsExportComplete(false);
  }, [setSelectedPlaylistIds]);

  const handleSelectFolderOnly = useCallback(
    (folderId: string) => {
      const folder = nodeById.get(folderId);
      if (!folder) {
        return;
      }
      setSelectedPlaylistIds([...folder.leafIds]);
      setIsExportComplete(false);
    },
    [nodeById, setSelectedPlaylistIds],
  );

  const handleOutputFileChange = useCallback(
    (file: File | null) => {
      if (file !== null) {
        const filePath = window.api.getFilePath(file);
        setLibraryOutputFilepath(filePath);
        setIsExportComplete(false);
      }
    },
    [setLibraryOutputFilepath],
  );

  const handleOutputPathTextChange = useCallback(
    (value: string) => {
      setLibraryOutputFilepath(value);
      setIsExportComplete(false);
    },
    [setLibraryOutputFilepath],
  );

  const handleExport = useOperationCallback(
    function* () {
      if (isCompletingRef.current) {
        return;
      }
      isCompletingRef.current = true;
      setIsExportComplete(false);
      try {
        yield* writeModifiedLibrary();
        if (appStore.getState().libraryWriteState === "none") {
          setIsExportComplete(true);
          setLastExportedAt(new Date());
        }
      } finally {
        isCompletingRef.current = false;
      }
    },
    [writeModifiedLibrary],
  );

  return {
    libraryInputFilepath,
    libraryOutputFilepath,
    libraryWriteState,
    selectedPlaylistIds,
    selectedIdSet,
    playlistTree,
    topLevelFolders,
    stats,
    isExportComplete,
    lastExportedAt,
    handleTogglePlaylistOrFolder,
    handleSelectAllPlaylists,
    handleClearSelection,
    handleSelectFolderOnly,
    handleOutputFileChange,
    handleOutputPathTextChange,
    handleExport,
  };
}
