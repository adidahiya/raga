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
import { IoClose, IoPulse, IoStop } from "react-icons/io5";

import { appStore } from "../../store/appStore";
import { isAnalysisQueueActive } from "../../store/slices/audioAnalyzerSlice";
import SimpleTooltip from "../common/SimpleTooltip";
import styles from "./trackTableActionsDrawer.module.scss";

export interface TrackTableActionsDrawerProps {
  selectedTrackIds: number[];
  onClearSelection: () => void;
  onAnalyzeSelected: () => void;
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
}: TrackTableActionsDrawerProps) {
  const analysisQueue = appStore.use.analysisQueue();
  const audioFilesServerStatus = appStore.use.audioFilesServerStatus();
  const cancelAnalysisQueue = appStore.use.cancelAnalysisQueue();
  const getTrackDef = appStore.use.getTrackDef();

  const isQueueActive = isAnalysisQueueActive(analysisQueue);
  const hasSelection = selectedTrackIds.length > 0;
  const isVisible = hasSelection || isQueueActive;
  const isServerReady = audioFilesServerStatus === "started";

  const { currentTrackId, pendingTrackIds } = analysisQueue;

  const unqueuedSelectedCount = countUnqueuedSelectedTracks(
    selectedTrackIds,
    currentTrackId,
    pendingTrackIds,
  );

  const currentTrackDef = currentTrackId !== undefined ? getTrackDef(currentTrackId) : undefined;
  const currentTrackLabel = formatTrackLabel(currentTrackDef);

  const processedCount = analysisQueue.completedCount + analysisQueue.failedCount;
  const activeStepNumber =
    analysisQueue.totalCount > 0 ? Math.min(processedCount + 1, analysisQueue.totalCount) : 0;
  const progressPercent =
    analysisQueue.totalCount > 0
      ? Math.round((processedCount / analysisQueue.totalCount) * 100)
      : 0;

  const analyzeButtonDisabled = !isServerReady || !hasSelection || unqueuedSelectedCount === 0;
  const analyzeTooltip = !isServerReady
    ? "Disconnected from audio files server"
    : hasSelection && unqueuedSelectedCount === 0
      ? "Selected tracks are already queued for analysis"
      : undefined;

  const handleAnalyzeClick = useCallback(() => {
    onAnalyzeSelected();
  }, [onAnalyzeSelected]);

  const handleClearClick = useCallback(() => {
    onClearSelection();
  }, [onClearSelection]);

  const handleCancelClick = useCallback(() => {
    cancelAnalysisQueue();
  }, [cancelAnalysisQueue]);

  return (
    <AnimatePresence>
      {isVisible && (
        <div className={styles.drawerOverlay}>
          <motion.div
            role="region"
            aria-label="Track actions"
            className={classNames(
              styles.drawerSurface,
              { [styles.drawerSurfaceWithQueue]: isQueueActive },
              "flex flex-col gap-2.5 rounded-lg border border-border-strong bg-surface-2/95 px-3.5 py-2.5 shadow-popover",
            )}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={DRAWER_TRANSITION}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                {isQueueActive && (
                  <div className="flex min-w-0 items-center gap-2" aria-live="polite">
                    <Spinner size="xs" />
                    <div className="flex min-w-0 flex-col">
                      <div className="flex items-center gap-2">
                        <span className="whitespace-nowrap text-body-sm font-medium text-text-primary">
                          Analyzing {activeStepNumber.toString()} of{" "}
                          {analysisQueue.totalCount.toString()}{" "}
                          {analysisQueue.totalCount === 1 ? "track" : "tracks"}
                        </span>
                        <span className="font-mono text-caption text-text-muted">
                          {processedCount.toString()}/{analysisQueue.totalCount.toString()}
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
                      {currentTrackLabel !== undefined && (
                        <span
                          className="truncate text-caption text-text-muted"
                          title={currentTrackLabel}
                        >
                          {currentTrackLabel}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {isQueueActive && hasSelection && (
                  <Separator orientation="vertical" className="h-5" />
                )}

                {hasSelection && (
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
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {hasSelection && (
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
                          {isQueueActive && unqueuedSelectedCount > 0
                            ? `Add ${unqueuedSelectedCount.toString()} to queue`
                            : "Analyze"}
                        </span>
                        <Kbd className="ml-0.5 border-white/20 bg-white/10 text-fg-on-accent">
                          ⇧A
                        </Kbd>
                      </Button>
                    </span>
                  </SimpleTooltip>
                )}

                {isQueueActive && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleCancelClick}
                    aria-label="Cancel analysis queue"
                  >
                    <IoStop size={12} />
                    <span>Cancel</span>
                  </Button>
                )}
              </div>
            </div>

            {isQueueActive && (
              <Progress
                size="sm"
                color="accent"
                value={progressPercent}
                animated={true}
                aria-label="Track analysis progress"
              />
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
});
TrackTableActionsDrawer.displayName = "TrackTableActionsDrawer";
