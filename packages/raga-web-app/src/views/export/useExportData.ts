import { toast } from "@adahiya/raga-design-system";
import type {
  NativePlaylist,
  NativeTrack,
  PlaylistDefinition,
  SwinsianTrackDefinition,
} from "@adahiya/raga-types";
import { UtilityRpcChannel } from "@adahiya/raga-types";
import { call } from "effection";
import { useCallback, useMemo, useRef, useState } from "react";

import { useOperationCallback } from "../../hooks";
import { useHasNativeLibrary } from "../../hooks/useHasNativeLibrary";
import { appStore } from "../../store/appStore";

export interface ExportPlaylistNode {
  id: string;
  name: string;
  parentId: string | undefined;
  parentName: string | undefined;
  isFolder: boolean;
  isSmart: boolean;
  trackCount: number;
  trackIds: number[];
  minBpm: number | undefined;
  maxBpm: number | undefined;
  missingBpmCount: number;
  missingGenreCount: number;
  children: ExportPlaylistNode[];
  leafIds: string[];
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

export interface ExportTrackMeta {
  id: number;
  bpm: number | undefined;
  genre: string | undefined;
  durationMs: number | undefined;
  sizeBytes: number | undefined;
}

export interface UseExportDataResult {
  hasNativeLibrary: boolean;
  libraryInputFilepath: string | undefined;
  libraryOutputFilepath: string | undefined;
  isBusy: boolean;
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

export function swinsianTracksToExportMeta(
  tracks: Record<number, SwinsianTrackDefinition>,
): Record<number, ExportTrackMeta> {
  const result: Record<number, ExportTrackMeta> = {};
  for (const track of Object.values(tracks)) {
    result[track["Track ID"]] = {
      id: track["Track ID"],
      bpm: getNumericBpm(track),
      genre: getStringGenre(track),
      durationMs: typeof track["Total Time"] === "number" ? track["Total Time"] : undefined,
      sizeBytes: typeof track.Size === "number" ? track.Size : undefined,
    };
  }
  return result;
}

export function nativeTracksToExportMeta(
  tracksById: Record<number, NativeTrack>,
): Record<number, ExportTrackMeta> {
  const result: Record<number, ExportTrackMeta> = {};
  for (const track of Object.values(tracksById)) {
    result[track.id] = {
      id: track.id,
      bpm: track.bpm !== null && track.bpm > 0 ? track.bpm : undefined,
      genre: track.genre.trim().length > 0 ? track.genre.trim() : undefined,
      durationMs: track.durationMs ?? undefined,
      sizeBytes: track.fileSize ?? undefined,
    };
  }
  return result;
}

function computeNodeTrackMetrics(
  trackIds: number[],
  tracks: Record<number, ExportTrackMeta>,
): {
  minBpm: number | undefined;
  maxBpm: number | undefined;
  missingBpmCount: number;
  missingGenreCount: number;
} {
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
    if (track.bpm === undefined) {
      missingBpmCount++;
    } else {
      minBpm = minBpm === undefined ? track.bpm : Math.min(minBpm, track.bpm);
      maxBpm = maxBpm === undefined ? track.bpm : Math.max(maxBpm, track.bpm);
    }
    if (track.genre === undefined) {
      missingGenreCount++;
    }
  }

  return { minBpm, maxBpm, missingBpmCount, missingGenreCount };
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
  const trackMeta = swinsianTracksToExportMeta(tracks);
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

    const { minBpm, maxBpm, missingBpmCount, missingGenreCount } = computeNodeTrackMetrics(
      trackIds,
      trackMeta,
    );

    const leafIds = isFolder ? children.flatMap((c) => c.leafIds) : [id];

    const node: ExportPlaylistNode = {
      id,
      name: def.Name,
      parentId: def["Parent Persistent ID"],
      parentName,
      isFolder,
      isSmart: false,
      trackCount: trackIds.length,
      trackIds,
      minBpm,
      maxBpm,
      missingBpmCount,
      missingGenreCount,
      children,
      leafIds,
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

export function buildNativePlaylistTree(
  playlistsById: Record<number, NativePlaylist>,
  tracksById: Record<number, NativeTrack>,
): {
  playlistTree: ExportPlaylistNode[];
  leafPlaylists: ExportPlaylistNode[];
  topLevelFolders: ExportPlaylistNode[];
  folderCount: number;
  nodeById: Map<string, ExportPlaylistNode>;
} {
  const trackMeta = nativeTracksToExportMeta(tracksById);
  const childrenByParent = new Map<number | null, NativePlaylist[]>();

  for (const pl of Object.values(playlistsById)) {
    const parentKey = pl.parentId !== null && pl.parentId in playlistsById ? pl.parentId : null;
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(pl);
    childrenByParent.set(parentKey, list);
  }

  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }

  const visited = new Set<number>();
  const leaves: ExportPlaylistNode[] = [];
  let folderCount = 0;
  const builtById = new Map<string, ExportPlaylistNode>();

  const buildNode = (pl: NativePlaylist, parentName?: string): ExportPlaylistNode => {
    visited.add(pl.id);
    const id = String(pl.id);
    const rawChildren = (childrenByParent.get(pl.id) ?? []).filter((c) => !visited.has(c.id));
    const isFolder = pl.kind === "folder" || rawChildren.length > 0;
    const children = rawChildren.map((child) => buildNode(child, pl.name));

    const trackIds = isFolder
      ? Array.from(new Set(children.flatMap((c) => c.trackIds)))
      : pl.trackIds;

    const { minBpm, maxBpm, missingBpmCount, missingGenreCount } = computeNodeTrackMetrics(
      trackIds,
      trackMeta,
    );

    const leafIds = isFolder ? children.flatMap((c) => c.leafIds) : [id];

    const node: ExportPlaylistNode = {
      id,
      name: pl.name,
      parentId:
        pl.parentId !== null && pl.parentId in playlistsById ? String(pl.parentId) : undefined,
      parentName,
      isFolder,
      isSmart: pl.kind === "smart",
      trackCount: trackIds.length,
      trackIds,
      minBpm,
      maxBpm,
      missingBpmCount,
      missingGenreCount,
      children,
      leafIds,
    };

    builtById.set(id, node);
    if (isFolder) {
      folderCount++;
    } else {
      leaves.push(node);
    }
    return node;
  };

  const roots = (childrenByParent.get(null) ?? [])
    .filter((pl) => !visited.has(pl.id))
    .map((pl) => buildNode(pl));

  const topLevelFolders = roots.filter((node) => node.isFolder && node.leafIds.length > 0);

  return {
    playlistTree: roots,
    leafPlaylists: leaves,
    topLevelFolders,
    folderCount,
    nodeById: builtById,
  };
}

export function computeExportStats(
  tracks: Record<number, SwinsianTrackDefinition> | Record<number, ExportTrackMeta>,
  leafPlaylists: ExportPlaylistNode[],
  folderCount: number,
  selectedPlaylistIds: string[],
): ExportStats {
  const firstValue = Object.values(tracks)[0] as
    | SwinsianTrackDefinition
    | ExportTrackMeta
    | undefined;
  const trackMeta: Record<number, ExportTrackMeta> =
    firstValue !== undefined && "Track ID" in firstValue
      ? swinsianTracksToExportMeta(tracks as Record<number, SwinsianTrackDefinition>)
      : (tracks as Record<number, ExportTrackMeta>);

  const isExportingAll = selectedPlaylistIds.length === 0;
  const selectedIdSet = new Set(selectedPlaylistIds);
  const activeLeaves = isExportingAll
    ? leafPlaylists
    : leafPlaylists.filter((leaf) => selectedIdSet.has(leaf.id));

  const trackMap = new Map<number, ExportTrackMeta>();
  if (isExportingAll) {
    for (const track of Object.values(trackMeta)) {
      trackMap.set(track.id, track);
    }
  } else {
    for (const leaf of activeLeaves) {
      for (const trackId of leaf.trackIds) {
        const track = trackMeta[trackId];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (track) {
          trackMap.set(track.id, track);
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
    if (track.durationMs !== undefined) {
      totalDurationMs += track.durationMs;
    }
    if (track.sizeBytes !== undefined) {
      totalSizeBytes += track.sizeBytes;
    }
    if (track.bpm !== undefined) {
      tracksWithBpm++;
      bpmSum += track.bpm;
      minBpm = minBpm === undefined ? track.bpm : Math.min(minBpm, track.bpm);
      maxBpm = maxBpm === undefined ? track.bpm : Math.max(maxBpm, track.bpm);
      const bucket = bucketDefs.find((b) => track.bpm! >= b.min && track.bpm! < b.max);
      if (bucket) {
        bucket.count++;
      }
    }
    if (track.genre !== undefined) {
      tracksWithGenre++;
      genreCounts.set(track.genre, (genreCounts.get(track.genre) ?? 0) + 1);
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
    totalLibraryTrackCount: Object.keys(trackMeta).length,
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
  const hasNativeLibrary = useHasNativeLibrary();
  const library = appStore.use.library();
  const tracksById = appStore.use.tracksById();
  const playlistsById = appStore.use.playlistsById();
  const libraryInputFilepath = appStore.use.libraryInputFilepath();
  const libraryOutputFilepath = appStore.use.libraryOutputFilepath();
  const setLibraryOutputFilepath = appStore.use.setLibraryOutputFilepath();
  const writeModifiedLibrary = appStore.use.writeModifiedLibrary();
  const libraryWriteState = appStore.use.libraryWriteState();
  const storedPlaylistIds = appStore.use.selectedPlaylistIdsForExport();
  const setSelectedPlaylistIds = appStore.use.setSelectedPlaylistIdsForExport();

  const isCompletingRef = useRef(false);
  const [isNativeExporting, setIsNativeExporting] = useState(false);
  const [isExportComplete, setIsExportComplete] = useState(false);
  const [lastExportedAt, setLastExportedAt] = useState<Date | undefined>(undefined);

  const { playlistTree, leafPlaylists, topLevelFolders, folderCount, nodeById } = useMemo(() => {
    if (hasNativeLibrary) {
      return buildNativePlaylistTree(playlistsById, tracksById);
    }
    return buildPlaylistTree(library?.Playlists ?? [], library?.Tracks ?? {});
  }, [hasNativeLibrary, playlistsById, tracksById, library]);

  const trackMeta = useMemo(() => {
    if (hasNativeLibrary) {
      return nativeTracksToExportMeta(tracksById);
    }
    return swinsianTracksToExportMeta(library?.Tracks ?? {});
  }, [hasNativeLibrary, tracksById, library]);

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
    () => computeExportStats(trackMeta, leafPlaylists, folderCount, selectedPlaylistIds),
    [trackMeta, leafPlaylists, folderCount, selectedPlaylistIds],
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
        if (hasNativeLibrary) {
          if (!libraryOutputFilepath?.trim()) {
            toast.error("Choose an output XML file location first.");
            return;
          }
          const api = window.api as {
            request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
          };
          if (typeof api.request === "function") {
            setIsNativeExporting(true);
            try {
              const numericIds = selectedPlaylistIds
                .map((id) => Number(id))
                .filter((n) => !Number.isNaN(n));
              yield* call(() =>
                api.request!(UtilityRpcChannel.LIBRARY_EXPORT_REKORDBOX_XML, {
                  outputFilepath: libraryOutputFilepath,
                  selectedPlaylistIds: numericIds.length > 0 ? numericIds : undefined,
                }),
              );
              setIsExportComplete(true);
              setLastExportedAt(new Date());
              toast.success("Exported Rekordbox XML");
            } catch (err) {
              toast.error(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
            } finally {
              setIsNativeExporting(false);
            }
          }
          return;
        }

        yield* writeModifiedLibrary();
        if (appStore.getState().libraryWriteState === "none") {
          setIsExportComplete(true);
          setLastExportedAt(new Date());
        }
      } finally {
        isCompletingRef.current = false;
      }
    },
    [hasNativeLibrary, libraryOutputFilepath, selectedPlaylistIds, writeModifiedLibrary],
  );

  return {
    hasNativeLibrary,
    libraryInputFilepath,
    libraryOutputFilepath,
    isBusy: libraryWriteState === "busy" || isNativeExporting,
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
