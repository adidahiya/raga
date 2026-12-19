import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  IconButton,
  Kbd,
  Progress,
  Separator,
  Spinner,
  toast,
} from "@adahiya/raga-design-system";
import { type NativePlaylist, type TrackDefinition, UtilityRpcChannel } from "@adahiya/raga-types";
import classNames from "classnames";
import { memo, useCallback, useMemo } from "react";
import {
  IoAdd,
  IoArrowDown,
  IoArrowUp,
  IoChevronDown,
  IoClose,
  IoCreateOutline,
  IoEllipsisHorizontal,
  IoPricetagOutline,
  IoPulse,
  IoRefreshOutline,
  IoRemoveCircleOutline,
  IoStop,
  IoTrashOutline,
} from "react-icons/io5";

import { appStore } from "../../store/appStore";
import { isAnalysisQueueActive } from "../../store/slices/audioAnalyzerSlice";
import { isGenreFetchQueueActive } from "../../store/slices/discogsGenreSlice";
import SimpleTooltip from "../common/SimpleTooltip";
import styles from "./trackTableActionsDrawer.module.scss";

export interface TrackTableActionsDrawerProps {
  selectedTrackIds: number[];
  onClearSelection: () => void;
  onAnalyzeSelected: () => void;
  onFetchGenresSelected: () => void;
}

function formatTrackCount(count: number): string {
  return `${count.toString()} ${count === 1 ? "track" : "tracks"}`;
}

function countUnqueuedSelectedTracks(
  selectedTrackIds: readonly number[],
  currentTrackId: number | undefined,
  pendingTrackIds: readonly number[],
): number {
  const queuedOrActive = new Set<number>(pendingTrackIds);
  if (currentTrackId !== undefined) {
    queuedOrActive.add(currentTrackId);
  }
  let count = 0;
  for (const id of selectedTrackIds) {
    if (!queuedOrActive.has(id)) {
      count += 1;
    }
  }
  return count;
}

function formatTrackLabel(trackDef: TrackDefinition | undefined): string | undefined {
  if (trackDef === undefined) {
    return undefined;
  }
  const artist = trackDef.Artist?.trim();
  const name = trackDef.Name?.trim();
  if (artist && name) {
    return `${artist} \u2013 ${name}`;
  }
  if (name) {
    return name;
  }
  if (artist) {
    return artist;
  }
  return undefined;
}

export const TrackTableActionsDrawer = memo(function TrackTableActionsDrawer({
  selectedTrackIds,
  onClearSelection,
  onAnalyzeSelected,
  onFetchGenresSelected,
}: TrackTableActionsDrawerProps) {
  const analysisQueue = appStore.use.analysisQueue();
  const genreFetchQueue = appStore.use.genreFetchQueue();
  const audioFilesServerStatus = appStore.use.audioFilesServerStatus();
  const cancelAnalysisQueue = appStore.use.cancelAnalysisQueue();
  const cancelGenreFetchQueue = appStore.use.cancelGenreFetchQueue();
  const getTrackDef = appStore.use.getTrackDef();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const selectedCollectionId = appStore.use.selectedCollectionId();
  const playlistsById = appStore.use.playlistsById();
  const setInspectorOpen = appStore.use.setInspectorOpen();

  const manualPlaylists = useMemo(
    () =>
      Object.values(playlistsById)
        .filter((p) => p.kind === "manual")
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [playlistsById],
  );

  const activeManualPlaylist: NativePlaylist | undefined = useMemo(() => {
    if (!selectedCollectionId.startsWith("playlist:")) {
      return undefined;
    }
    const id = Number(selectedCollectionId.slice("playlist:".length));
    const pl = playlistsById[id] as NativePlaylist | undefined;
    return pl?.kind === "manual" ? pl : undefined;
  }, [selectedCollectionId, playlistsById]);

  const isRemovedView = selectedCollectionId === "virtual:removed";
  const isNativeReady = nativeLibraryStatus === "ready";

  const selectedPlaylistIndex =
    activeManualPlaylist !== undefined && selectedTrackIds.length === 1
      ? activeManualPlaylist.trackIds.indexOf(selectedTrackIds[0])
      : -1;
  const canMoveUp = selectedPlaylistIndex > 0;
  const canMoveDown =
    activeManualPlaylist !== undefined &&
    selectedPlaylistIndex >= 0 &&
    selectedPlaylistIndex < activeManualPlaylist.trackIds.length - 1;

  const handleEditTagsClick = useCallback(() => {
    setInspectorOpen(true);
  }, [setInspectorOpen]);

  const handleAddToPlaylist = useCallback(
    async (playlistId: number) => {
      if (selectedTrackIds.length === 0) {
        return;
      }
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        await api.request(UtilityRpcChannel.PLAYLISTS_ADD_TRACKS, {
          playlistId,
          trackIds: selectedTrackIds,
        });
        toast.success(`Added ${formatTrackCount(selectedTrackIds.length)} to playlist`);
      }
    },
    [selectedTrackIds],
  );

  const handleRemoveFromPlaylist = useCallback(async () => {
    if (activeManualPlaylist === undefined || selectedTrackIds.length === 0) {
      return;
    }
    const api = window.api as {
      request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
    };
    if (typeof api.request === "function") {
      await api.request(UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS, {
        playlistId: activeManualPlaylist.id,
        trackIds: selectedTrackIds,
      });
      onClearSelection();
      toast.success(`Removed ${formatTrackCount(selectedTrackIds.length)} from playlist`);
    }
  }, [activeManualPlaylist, selectedTrackIds, onClearSelection]);

  const handleReorderTrack = useCallback(
    async (direction: -1 | 1) => {
      if (activeManualPlaylist === undefined || selectedTrackIds.length !== 1) {
        return;
      }
      const trackId = selectedTrackIds[0];
      const idx = activeManualPlaylist.trackIds.indexOf(trackId);
      const targetIdx = idx + direction;
      if (idx < 0 || targetIdx < 0 || targetIdx >= activeManualPlaylist.trackIds.length) {
        return;
      }
      const nextIds = [...activeManualPlaylist.trackIds];
      const [moved] = nextIds.splice(idx, 1);
      nextIds.splice(targetIdx, 0, moved);
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        await api.request(UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS, {
          playlistId: activeManualPlaylist.id,
          trackIds: nextIds,
        });
      }
    },
    [activeManualPlaylist, selectedTrackIds],
  );

  const handleRemoveFromLibrary = useCallback(async () => {
    if (selectedTrackIds.length === 0) {
      return;
    }
    const api = window.api as {
      request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
    };
    if (typeof api.request === "function") {
      await api.request(UtilityRpcChannel.TRACKS_REMOVE_FROM_LIBRARY, {
        trackIds: selectedTrackIds,
      });
      onClearSelection();
      toast.success(`Moved ${formatTrackCount(selectedTrackIds.length)} to Removed`);
    }
  }, [selectedTrackIds, onClearSelection]);

  const handleRestoreToLibrary = useCallback(async () => {
    if (selectedTrackIds.length === 0) {
      return;
    }
    const api = window.api as {
      request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
    };
    if (typeof api.request === "function") {
      await api.request(UtilityRpcChannel.TRACKS_RESTORE_TO_LIBRARY, {
        trackIds: selectedTrackIds,
      });
      onClearSelection();
      toast.success(`Restored ${formatTrackCount(selectedTrackIds.length)} to Library`);
    }
  }, [selectedTrackIds, onClearSelection]);

  const isAnalysisActive = isAnalysisQueueActive(analysisQueue);
  const isGenreFetchActive = isGenreFetchQueueActive(genreFetchQueue);
  const isAnyQueueActive = isAnalysisActive || isGenreFetchActive;
  const hasSelection = selectedTrackIds.length > 0;
  const isVisible = hasSelection || isAnyQueueActive;
  const isServerReady = audioFilesServerStatus === "started";

  const unqueuedAnalyzeCount = countUnqueuedSelectedTracks(
    selectedTrackIds,
    analysisQueue.currentTrackId,
    analysisQueue.pendingTrackIds,
  );
  const unqueuedGenreCount = countUnqueuedSelectedTracks(
    selectedTrackIds,
    genreFetchQueue.currentTrackId,
    genreFetchQueue.pendingTrackIds,
  );

  const analysisTrackLabel = formatTrackLabel(
    analysisQueue.currentTrackId !== undefined
      ? getTrackDef(analysisQueue.currentTrackId)
      : undefined,
  );
  const analysisProcessedCount = analysisQueue.completedCount + analysisQueue.failedCount;
  const analysisStepNumber =
    analysisQueue.totalCount > 0
      ? Math.min(analysisProcessedCount + 1, analysisQueue.totalCount)
      : 0;
  const analysisProgressPercent =
    analysisQueue.totalCount > 0
      ? Math.round((analysisProcessedCount / analysisQueue.totalCount) * 100)
      : 0;

  const genreTrackLabel = formatTrackLabel(
    genreFetchQueue.currentTrackId !== undefined
      ? getTrackDef(genreFetchQueue.currentTrackId)
      : undefined,
  );
  const genreProcessedCount =
    genreFetchQueue.completedCount + genreFetchQueue.notFoundCount + genreFetchQueue.failedCount;
  const genreStepNumber =
    genreFetchQueue.totalCount > 0
      ? Math.min(genreProcessedCount + 1, genreFetchQueue.totalCount)
      : 0;
  const genreProgressPercent =
    genreFetchQueue.totalCount > 0
      ? Math.round((genreProcessedCount / genreFetchQueue.totalCount) * 100)
      : 0;

  const analyzeButtonDisabled = !isServerReady || !hasSelection || unqueuedAnalyzeCount === 0;
  const analyzeTooltip = !isServerReady
    ? "Disconnected from audio files server"
    : hasSelection && unqueuedAnalyzeCount === 0
      ? "Selected tracks are already queued for analysis"
      : undefined;

  const isWebMode = window.api.platform === "web";
  const fetchGenresButtonDisabled =
    isWebMode || !isServerReady || !hasSelection || unqueuedGenreCount === 0;
  const fetchGenresTooltip = isWebMode
    ? "Genre fetching requires the desktop app"
    : !isServerReady
      ? "Disconnected from audio files server"
      : hasSelection && unqueuedGenreCount === 0
        ? "Selected tracks are already queued for genre fetch"
        : undefined;

  const handleAnalyzeClick = useCallback(() => {
    onAnalyzeSelected();
  }, [onAnalyzeSelected]);

  const handleFetchGenresClick = useCallback(() => {
    onFetchGenresSelected();
  }, [onFetchGenresSelected]);

  const handleClearClick = useCallback(() => {
    onClearSelection();
  }, [onClearSelection]);

  const handleCancelAnalysisClick = useCallback(() => {
    cancelAnalysisQueue();
  }, [cancelAnalysisQueue]);

  const handleCancelGenreFetchClick = useCallback(() => {
    cancelGenreFetchQueue();
  }, [cancelGenreFetchQueue]);

  if (!isVisible) {
    return undefined;
  }

  return (
    <div className={styles.floatingOverlay} data-testid="track-table-actions-overlay">
      <div
        className={styles.bottomGradientUnderlay}
        data-testid="track-table-actions-gradient"
        aria-hidden="true"
      />
      <div
        role="region"
        aria-label="Track actions"
        data-testid="track-table-actions-stack"
        className={styles.pillStack}
      >
        {isAnalysisActive && (
          <div
            data-testid="analysis-queue-strip"
            className={classNames(
              styles.queuePill,
              "flex flex-col gap-1.5 rounded-lg border border-border-strong bg-surface-2/95 px-3 py-2 shadow-popover",
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2" aria-live="polite">
                <Spinner size="xs" />
                <span className="whitespace-nowrap text-body-sm font-medium text-text-primary">
                  Analyzing {analysisStepNumber.toString()} of {analysisQueue.totalCount.toString()}{" "}
                  {analysisQueue.totalCount === 1 ? "track" : "tracks"}
                </span>
                <span className="font-mono text-caption text-text-muted">
                  {analysisProcessedCount.toString()}/{analysisQueue.totalCount.toString()}
                </span>
                {analysisQueue.failedCount > 0 && (
                  <Badge
                    variant="neutral"
                    className="shrink-0 border-danger/30 bg-danger/10 text-danger"
                  >
                    {analysisQueue.failedCount.toString()} failed
                  </Badge>
                )}
                {analysisTrackLabel !== undefined && (
                  <span
                    className="truncate text-caption text-text-muted"
                    title={analysisTrackLabel}
                  >
                    {analysisTrackLabel}
                  </span>
                )}
              </div>

              <Button
                variant="secondary"
                size="sm"
                className="shrink-0"
                onClick={handleCancelAnalysisClick}
                aria-label="Cancel analysis queue"
              >
                <IoStop size={12} />
                <span>Cancel</span>
              </Button>
            </div>

            <Progress
              size="sm"
              color="accent"
              value={analysisProgressPercent}
              animated={true}
              aria-label="Track analysis progress"
            />
          </div>
        )}

        {isGenreFetchActive && (
          <div
            data-testid="genre-queue-strip"
            className={classNames(
              styles.queuePill,
              "flex flex-col gap-1.5 rounded-lg border border-border-strong bg-surface-2/95 px-3 py-2 shadow-popover",
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2" aria-live="polite">
                <Spinner size="xs" />
                <span className="whitespace-nowrap text-body-sm font-medium text-text-primary">
                  Fetching genres {genreStepNumber.toString()} of{" "}
                  {genreFetchQueue.totalCount.toString()}{" "}
                  {genreFetchQueue.totalCount === 1 ? "track" : "tracks"}
                </span>
                <span className="font-mono text-caption text-text-muted">
                  {genreProcessedCount.toString()}/{genreFetchQueue.totalCount.toString()}
                </span>
                {genreFetchQueue.isRateLimited && (
                  <Badge
                    variant="neutral"
                    className="shrink-0 border-warning/30 bg-warning/10 text-warning"
                  >
                    Rate limited – retrying
                  </Badge>
                )}
                {genreFetchQueue.notFoundCount > 0 && (
                  <Badge variant="neutral" className="shrink-0">
                    {genreFetchQueue.notFoundCount.toString()} not found
                  </Badge>
                )}
                {genreFetchQueue.failedCount > 0 && (
                  <Badge
                    variant="neutral"
                    className="shrink-0 border-danger/30 bg-danger/10 text-danger"
                  >
                    {genreFetchQueue.failedCount.toString()} failed
                  </Badge>
                )}
                {genreTrackLabel !== undefined && (
                  <span className="truncate text-caption text-text-muted" title={genreTrackLabel}>
                    {genreTrackLabel}
                  </span>
                )}
              </div>

              <Button
                variant="secondary"
                size="sm"
                className="shrink-0"
                onClick={handleCancelGenreFetchClick}
                aria-label="Cancel genre fetch queue"
              >
                <IoStop size={12} />
                <span>Cancel</span>
              </Button>
            </div>

            <Progress
              size="sm"
              color="accent"
              value={genreProgressPercent}
              animated={true}
              aria-label="Genre fetch progress"
            />
          </div>
        )}

        {hasSelection && (
          <div
            data-testid="track-table-actions-pill"
            className={classNames(
              styles.commandPill,
              "border border-border-strong bg-surface-2/95 shadow-popover",
            )}
          >
            {/* Selection badge + clear */}
            <div className="flex shrink-0 items-center gap-1">
              <Badge variant="accent" className="whitespace-nowrap">
                {selectedTrackIds.length.toString()} selected
              </Badge>
              <SimpleTooltip label="Clear selection" side="top">
                <IconButton
                  variant="ghost"
                  size="sm"
                  aria-label="Clear selection"
                  onClick={handleClearClick}
                >
                  <IoClose size={14} />
                </IconButton>
              </SimpleTooltip>
            </div>

            <Separator orientation="vertical" className="h-4 shrink-0" />

            {/* Native library controls: Tags, + Playlist, fused ↑ | ↓ reorder */}
            {isNativeReady && (
              <>
                <div className="flex shrink-0 items-center gap-1.5">
                  <SimpleTooltip label="Edit tags in Track Inspector" side="top">
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label="Edit Tags"
                      onClick={handleEditTagsClick}
                    >
                      <IoCreateOutline size={14} />
                      <span>Tags</span>
                    </Button>
                  </SimpleTooltip>

                  {!isRemovedView && manualPlaylists.length > 0 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="secondary"
                          size="sm"
                          aria-label="Add to playlist"
                          data-testid="add-to-playlist-trigger"
                        >
                          <IoAdd size={14} />
                          <span>Playlist</span>
                          <IoChevronDown size={12} className="text-text-muted" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        side="top"
                        align="start"
                        className="max-h-60 overflow-y-auto"
                        data-testid="add-to-playlist-menu"
                      >
                        <DropdownMenuLabel>Add to playlist</DropdownMenuLabel>
                        {manualPlaylists.map((pl) => (
                          <DropdownMenuItem
                            key={pl.id}
                            onSelect={() => {
                              void handleAddToPlaylist(pl.id);
                            }}
                          >
                            {pl.name}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}

                  {activeManualPlaylist !== undefined && selectedTrackIds.length === 1 && (
                    <div
                      role="group"
                      aria-label="Reorder in playlist"
                      className={styles.segmentedGroup}
                      data-testid="playlist-reorder-group"
                    >
                      <SimpleTooltip label="Move up in playlist" side="top">
                        <span className="inline-flex h-full">
                          <button
                            type="button"
                            className={styles.segmentedButton}
                            aria-label="Move up in playlist"
                            disabled={!canMoveUp}
                            onClick={() => {
                              void handleReorderTrack(-1);
                            }}
                          >
                            <IoArrowUp size={13} />
                          </button>
                        </span>
                      </SimpleTooltip>
                      <span className={styles.segmentedDivider} aria-hidden="true" />
                      <SimpleTooltip label="Move down in playlist" side="top">
                        <span className="inline-flex h-full">
                          <button
                            type="button"
                            className={styles.segmentedButton}
                            aria-label="Move down in playlist"
                            disabled={!canMoveDown}
                            onClick={() => {
                              void handleReorderTrack(1);
                            }}
                          >
                            <IoArrowDown size={13} />
                          </button>
                        </span>
                      </SimpleTooltip>
                    </div>
                  )}

                  {isRemovedView && (
                    <Button
                      variant="primary"
                      size="sm"
                      aria-label="Restore to Library"
                      onClick={() => {
                        void handleRestoreToLibrary();
                      }}
                    >
                      <IoRefreshOutline size={14} />
                      <span>Restore</span>
                    </Button>
                  )}
                </div>

                <Separator orientation="vertical" className="h-4 shrink-0" />
              </>
            )}

            {/* Analysis & overflow actions: Genres, Analyze, ⋯ */}
            <div className="flex shrink-0 items-center gap-1.5">
              <SimpleTooltip
                label={fetchGenresTooltip}
                disabled={!fetchGenresButtonDisabled}
                side="top"
              >
                <span className="inline-flex">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={fetchGenresButtonDisabled}
                    onClick={handleFetchGenresClick}
                  >
                    <IoPricetagOutline size={14} />
                    <span>
                      {isGenreFetchActive && unqueuedGenreCount > 0
                        ? `Queue ${unqueuedGenreCount.toString()}`
                        : "Genres"}
                    </span>
                    <Kbd className="ml-0.5">⇧G</Kbd>
                  </Button>
                </span>
              </SimpleTooltip>

              <SimpleTooltip label={analyzeTooltip} disabled={!analyzeButtonDisabled} side="top">
                <span className="inline-flex">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={analyzeButtonDisabled}
                    onClick={handleAnalyzeClick}
                  >
                    <IoPulse size={14} />
                    <span>
                      {isAnalysisActive && unqueuedAnalyzeCount > 0
                        ? `Add ${unqueuedAnalyzeCount.toString()}`
                        : "Analyze"}
                    </span>
                    <Kbd className="ml-0.5 border-white/20 bg-white/10 text-fg-on-accent">⇧A</Kbd>
                  </Button>
                </span>
              </SimpleTooltip>

              {isNativeReady && !isRemovedView && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton
                      variant="ghost"
                      size="sm"
                      aria-label="More track actions"
                      data-testid="track-actions-overflow-trigger"
                    >
                      <IoEllipsisHorizontal size={15} />
                    </IconButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="top"
                    align="end"
                    data-testid="track-actions-overflow-menu"
                  >
                    {activeManualPlaylist !== undefined && (
                      <DropdownMenuItem
                        className="text-danger data-[highlighted]:bg-danger/10 data-[highlighted]:text-danger"
                        onSelect={() => {
                          void handleRemoveFromPlaylist();
                        }}
                      >
                        <IoRemoveCircleOutline size={14} />
                        <span>Remove from Playlist</span>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      className="text-danger data-[highlighted]:bg-danger/10 data-[highlighted]:text-danger"
                      onSelect={() => {
                        void handleRemoveFromLibrary();
                      }}
                    >
                      <IoTrashOutline size={14} />
                      <span>Remove from Library</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
TrackTableActionsDrawer.displayName = "TrackTableActionsDrawer";
