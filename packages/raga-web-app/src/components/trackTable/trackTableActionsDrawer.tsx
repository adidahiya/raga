import {
  Badge,
  Button,
  IconButton,
  Kbd,
  Progress,
  Separator,
  Spinner,
} from "@adahiya/raga-design-system";
import type { TrackDefinition } from "@adahiya/raga-types";
import classNames from "classnames";
import { AnimatePresence, motion } from "motion/react";
import { memo, useCallback } from "react";
import { IoClose, IoPricetagOutline, IoPulse, IoStop } from "react-icons/io5";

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

const DRAWER_TRANSITION = {
  type: "tween" as const,
  duration: 0.16,
  ease: "easeOut" as const,
};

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

  return (
    <AnimatePresence>
      {isVisible && (
        <div className={styles.drawerOverlay}>
          <motion.div
            role="region"
            aria-label="Track actions"
            className={classNames(
              styles.drawerSurface,
              { [styles.drawerSurfaceWithQueue]: isAnyQueueActive },
              "flex flex-col gap-2.5 rounded-lg border border-border-strong bg-surface-2/95 px-3.5 py-2.5 shadow-popover",
            )}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={DRAWER_TRANSITION}
          >
            {hasSelection && (
              <div className="flex items-center justify-between gap-3">
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge variant="accent">
                    {formatTrackCount(selectedTrackIds.length)} selected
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

                <div className="flex shrink-0 items-center gap-2">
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
                            ? `Queue ${unqueuedGenreCount.toString()} genres`
                            : "Fetch genres"}
                        </span>
                        <Kbd className="ml-0.5">⇧G</Kbd>
                      </Button>
                    </span>
                  </SimpleTooltip>

                  <SimpleTooltip
                    label={analyzeTooltip}
                    disabled={!analyzeButtonDisabled}
                    side="top"
                  >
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
                            ? `Add ${unqueuedAnalyzeCount.toString()} to queue`
                            : "Analyze"}
                        </span>
                        <Kbd className="ml-0.5 border-white/20 bg-white/10 text-fg-on-accent">
                          ⇧A
                        </Kbd>
                      </Button>
                    </span>
                  </SimpleTooltip>
                </div>
              </div>
            )}

            {hasSelection && isAnyQueueActive && <Separator orientation="horizontal" />}

            {isAnalysisActive && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2" aria-live="polite">
                    <Spinner size="xs" />
                    <div className="flex min-w-0 flex-col">
                      <div className="flex items-center gap-2">
                        <span className="whitespace-nowrap text-body-sm font-medium text-text-primary">
                          Analyzing {analysisStepNumber.toString()} of{" "}
                          {analysisQueue.totalCount.toString()}{" "}
                          {analysisQueue.totalCount === 1 ? "track" : "tracks"}
                        </span>
                        <span className="font-mono text-caption text-text-muted">
                          {analysisProcessedCount.toString()}/{analysisQueue.totalCount.toString()}
                        </span>
                        {analysisQueue.failedCount > 0 && (
                          <Badge
                            variant="neutral"
                            className="border-danger/30 bg-danger/10 text-danger"
                          >
                            {analysisQueue.failedCount.toString()} failed
                          </Badge>
                        )}
                      </div>
                      {analysisTrackLabel !== undefined && (
                        <span
                          className="truncate text-caption text-text-muted"
                          title={analysisTrackLabel}
                        >
                          {analysisTrackLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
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

            {isAnalysisActive && isGenreFetchActive && <Separator orientation="horizontal" />}

            {isGenreFetchActive && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2" aria-live="polite">
                    <Spinner size="xs" />
                    <div className="flex min-w-0 flex-col">
                      <div className="flex flex-wrap items-center gap-2">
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
                            className="border-warning/30 bg-warning/10 text-warning"
                          >
                            Rate limited – retrying
                          </Badge>
                        )}
                        {genreFetchQueue.notFoundCount > 0 && (
                          <Badge variant="neutral">
                            {genreFetchQueue.notFoundCount.toString()} not found
                          </Badge>
                        )}
                        {genreFetchQueue.failedCount > 0 && (
                          <Badge
                            variant="neutral"
                            className="border-danger/30 bg-danger/10 text-danger"
                          >
                            {genreFetchQueue.failedCount.toString()} failed
                          </Badge>
                        )}
                      </div>
                      {genreTrackLabel !== undefined && (
                        <span
                          className="truncate text-caption text-text-muted"
                          title={genreTrackLabel}
                        >
                          {genreTrackLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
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
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
});
TrackTableActionsDrawer.displayName = "TrackTableActionsDrawer";
