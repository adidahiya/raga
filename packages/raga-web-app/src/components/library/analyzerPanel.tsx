import {
  Badge,
  Button,
  Progress,
  SegmentedControl,
} from "@adahiya/raga-design-system";
import {
  AUDIO_FEATURE_CACHE_VERSION,
  type TrackAudioFeatures,
} from "@adahiya/raga-types";
import { useCallback, useMemo, useState } from "react";
import {
  IoAnalyticsOutline,
  IoCheckmarkCircle,
  IoStop,
  IoWarning,
} from "react-icons/io5";

import { useMasterPlaylist, useOperationCallback } from "../../hooks";
import { appStore } from "../../store/appStore";
import styles from "./analyzerPanel.module.scss";

interface AnalyzerPanelProps {
  selectedPlaylistId: string | undefined;
}

type Scope = "current" | "library";

export default function AnalyzerPanel({ selectedPlaylistId }: AnalyzerPanelProps) {
  const masterPlaylist = useMasterPlaylist();
  const masterPlaylistId = masterPlaylist?.["Playlist Persistent ID"];

  const libraryPlaylists = appStore.use.libraryPlaylists();
  const audioFeatureCache = appStore.use.audioFeatureCache();
  const audioFilesServerStatus = appStore.use.audioFilesServerStatus();
  const analyzerStatus = appStore.use.analyzerStatus();
  const analyzerProgress = appStore.use.analyzerProgress();
  const analyzerJobs = appStore.use.analyzerJobs();
  const analyzerCancelRequested = appStore.use.analyzerCancelRequested();
  const enqueueAnalysis = appStore.use.enqueueAnalysis();
  const runAnalysisQueue = appStore.use.runAnalysisQueue();
  const cancelAnalysisQueue = appStore.use.cancelAnalysisQueue();
  const clearAnalysisQueue = appStore.use.clearAnalysisQueue();
  const getTrackDef = appStore.use.getTrackDef();

  const isRunning =
    analyzerStatus === "busy" ||
    (analyzerProgress?.runningTrackIds.length ?? 0) > 0 ||
    analyzerProgress?.currentTrackId !== undefined;
  const hasFinishedRun =
    !isRunning &&
    analyzerProgress !== undefined &&
    analyzerProgress.completed + analyzerProgress.failed > 0;

  const initialScope: Scope =
    selectedPlaylistId !== undefined && selectedPlaylistId !== masterPlaylistId
      ? "current"
      : "library";
  const [scope, setScope] = useState<Scope>(initialScope);

  const targetPlaylistId =
    scope === "library" ? masterPlaylistId : (selectedPlaylistId ?? masterPlaylistId);

  const currentPlaylistName = useMemo(() => {
    if (libraryPlaylists === undefined || selectedPlaylistId === undefined) return undefined;
    return libraryPlaylists[selectedPlaylistId]?.Name;
  }, [libraryPlaylists, selectedPlaylistId]);

  const { counts, uncachedTrackIds } = useMemo(() => {
    if (libraryPlaylists === undefined || targetPlaylistId === undefined) {
      return { counts: { total: 0, cached: 0, uncached: 0 }, uncachedTrackIds: [] as number[] };
    }
    const def = libraryPlaylists[targetPlaylistId];
    if (def === undefined) {
      return { counts: { total: 0, cached: 0, uncached: 0 }, uncachedTrackIds: [] as number[] };
    }
    let cached = 0;
    const uncached: number[] = [];
    for (const item of def["Playlist Items"]) {
      const trackDef = getTrackDef(item["Track ID"]);
      if (trackDef === undefined) continue;
      const entry = audioFeatureCache.tracks[trackDef["Persistent ID"]] as
        | TrackAudioFeatures
        | undefined;
      if (entry?.version === AUDIO_FEATURE_CACHE_VERSION) {
        cached += 1;
      } else {
        uncached.push(item["Track ID"]);
      }
    }
    const total = def["Playlist Items"].length;
    return {
      counts: { total, cached, uncached: uncached.length },
      uncachedTrackIds: uncached,
    };
  }, [audioFeatureCache.tracks, getTrackDef, libraryPlaylists, targetPlaylistId]);

  const handleStart = useOperationCallback(
    function* () {
      if (uncachedTrackIds.length === 0) return;
      // Clear any leftover progress from a previous run so the panel reflects this new run, and
      // only enqueue tracks that actually need analysis so the displayed total matches the
      // "To analyze" count (cache hits would otherwise pad the total with no-op work).
      clearAnalysisQueue();
      enqueueAnalysis(uncachedTrackIds);
      yield* runAnalysisQueue();
    },
    [clearAnalysisQueue, enqueueAnalysis, runAnalysisQueue, uncachedTrackIds],
  );

  const handleCancel = useCallback(() => {
    cancelAnalysisQueue();
  }, [cancelAnalysisQueue]);

  const handleClear = useCallback(() => {
    clearAnalysisQueue();
  }, [clearAnalysisQueue]);

  const isServerReady = audioFilesServerStatus === "started";
  const startDisabled =
    isRunning ||
    !isServerReady ||
    targetPlaylistId === undefined ||
    uncachedTrackIds.length === 0;

  const progressValue =
    analyzerProgress !== undefined && analyzerProgress.total > 0
      ? ((analyzerProgress.completed + analyzerProgress.failed) / analyzerProgress.total) * 100
      : 0;

  const runningTrackIds = analyzerProgress?.runningTrackIds;
  const currentTrackName = useMemo(() => {
    const id = analyzerProgress?.currentTrackId;
    if (id === undefined) return undefined;
    const def = getTrackDef(id);
    if (def === undefined) return undefined;
    return def.Name ?? undefined;
  }, [analyzerProgress?.currentTrackId, getTrackDef]);
  const runningCount = runningTrackIds?.length ?? 0;

  const failedJobs = useMemo(
    () => analyzerJobs.filter((j) => j.status === "failed"),
    [analyzerJobs],
  );

  return (
    <div className={styles.panel}>
      <div className={styles.inner}>
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-2">
            <IoAnalyticsOutline size={22} />
            <h2 className="m-0 text-h2 font-semibold">
              Analyzer
            </h2>
          </div>

          <p className="m-0 text-body-sm text-text-muted">
            Extract BPM, musical key, energy, and other audio features for tracks in the
            selected scope. Analysis runs off the UI thread, so the rest of the app stays
            interactive while it works.
          </p>

          <div className="flex flex-col gap-2">
            <span className="text-caption font-semibold uppercase tracking-wide text-text-muted">
              Scope
            </span>
            <SegmentedControl<Scope>
              value={scope}
              onChange={setScope}
              disabled={isRunning}
              data={[
                {
                  value: "current",
                  label:
                    currentPlaylistName !== undefined
                      ? `Current playlist (${currentPlaylistName})`
                      : "Current playlist",
                  disabled:
                    selectedPlaylistId === undefined ||
                    selectedPlaylistId === masterPlaylistId,
                },
                { value: "library", label: "Entire library" },
              ]}
            />
          </div>

          <div className="flex flex-wrap gap-4">
            <Stat label="Tracks in scope" value={counts.total.toLocaleString()} />
            <Stat label="Already analyzed" value={counts.cached.toLocaleString()} accent="ok" />
            <Stat label="To analyze" value={counts.uncached.toLocaleString()} accent="info" />
          </div>

          <div className="flex gap-2">
            {isRunning ? (
              <Button
                variant="danger"
                onClick={handleCancel}
                disabled={analyzerCancelRequested}
              >
                <IoStop />
                {analyzerCancelRequested ? "Cancelling…" : "Cancel"}
              </Button>
            ) : (
              <Button
                onClick={handleStart}
                disabled={startDisabled}
              >
                <IoAnalyticsOutline />
                Start analysis
              </Button>
            )}
            {hasFinishedRun && (
              <Button variant="ghost" onClick={handleClear}>
                Clear results
              </Button>
            )}
          </div>

          {!isServerReady && (
            <div className="flex items-center gap-2">
              <IoWarning />
              <span className="text-body-sm text-text-muted">
                Audio files server is not connected. Start it from the status bar to enable
                analysis.
              </span>
            </div>
          )}

          {analyzerProgress !== undefined && (
            <div className={`${styles.progressBlock} flex flex-col gap-2`}>
              <div className="flex items-center justify-between">
                <span className="text-body font-medium">
                  {isRunning
                    ? "Analyzing…"
                    : analyzerCancelRequested
                      ? "Cancelled"
                      : "Last run"}
                </span>
                <span className="text-caption text-text-muted">
                  {analyzerProgress.completed + analyzerProgress.failed} of{" "}
                  {analyzerProgress.total}
                  {analyzerProgress.failed > 0
                    ? ` · ${analyzerProgress.failed.toString()} failed`
                    : null}
                </span>
              </div>
              <Progress
                value={progressValue}
                animated={isRunning}
                color={analyzerProgress.failed > 0 ? "warning" : "accent"}
              />
              <div className="flex items-center justify-between">
                <span className={`${styles.currentTrack} text-caption text-text-muted`}>
                  {isRunning && runningCount > 1 && currentTrackName !== undefined
                    ? `Analyzing ${runningCount.toString()} tracks (incl. ${currentTrackName})`
                    : isRunning && runningCount > 1
                      ? `Analyzing ${runningCount.toString()} tracks in parallel`
                      : isRunning && currentTrackName !== undefined
                        ? `Current: ${currentTrackName}`
                        : isRunning
                          ? "Loading next track…"
                          : hasFinishedRun
                            ? `${analyzerProgress.completed.toString()} analyzed`
                            : ""}
                </span>
                {isRunning && analyzerProgress.etaMs !== undefined && (
                  <span className="text-caption text-text-muted">
                    ETA {formatEta(analyzerProgress.etaMs)}
                  </span>
                )}
              </div>
            </div>
          )}

          {failedJobs.length > 0 && !isRunning && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <IoWarning />
                <span className="text-body font-medium">
                  {failedJobs.length} track{failedJobs.length === 1 ? "" : "s"} failed
                </span>
              </div>
              <span className="text-caption text-text-muted">
                Click Start again to retry the queue, or open the track table to analyze
                individual tracks.
              </span>
            </div>
          )}

          {hasFinishedRun && analyzerProgress.failed === 0 && (
            <div className="flex items-center gap-2">
              <Badge
                variant="accent"
              >
                <IoCheckmarkCircle />
                Done
              </Badge>
              <span className="text-body-sm text-text-muted">
                Analyzed {analyzerProgress.completed} track
                {analyzerProgress.completed === 1 ? "" : "s"}.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
AnalyzerPanel.displayName = "AnalyzerPanel";

interface StatProps {
  label: string;
  value: string;
  accent?: "ok" | "info";
}

function Stat({ label, value, accent }: StatProps) {
  return (
    <div className={styles.stat} data-accent={accent}>
      <span className="text-caption font-semibold uppercase tracking-wide text-text-muted">
        {label}
      </span>
      <span className={`${styles.statValue} text-h2 font-semibold`}>
        {value}
      </span>
    </div>
  );
}

function formatEta(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds.toString()}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString()}m ${s.toString().padStart(2, "0")}s`;
}
