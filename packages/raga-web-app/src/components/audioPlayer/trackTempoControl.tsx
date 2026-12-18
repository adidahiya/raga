import {
  Badge,
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Separator,
  Slider,
  Spinner,
} from "@adahiya/raga-design-system";
import type { TrackDefinition } from "@adahiya/raga-types";
import classNames from "classnames";
import { useCallback, useState } from "react";
import { IoChevronDown, IoRefresh } from "react-icons/io5";

import { appStore } from "../../store/appStore";
import SimpleTooltip from "../common/SimpleTooltip";

const MIN_TEMPO_PERCENT = -10;
const MAX_TEMPO_PERCENT = 10;
const NUDGE_STEPS = [-0.5, -0.1, 0.1, 0.5] as const;

const bpmFormatter = Intl.NumberFormat("en-US", {
  style: "decimal",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export interface TrackTempoControlProps {
  trackDef: TrackDefinition | undefined;
}

export function TrackTempoControl({ trackDef }: TrackTempoControlProps) {
  if (trackDef === undefined) {
    return null;
  }

  if (trackDef.BPM === undefined) {
    return <UnanalyzedBpmPill trackId={trackDef["Track ID"]} />;
  }

  return <AnalyzedTempoPopover trackId={trackDef["Track ID"]} originalBpm={trackDef.BPM} />;
}
TrackTempoControl.displayName = "TrackTempoControl";

function UnanalyzedBpmPill({ trackId }: { trackId: number }) {
  const isAudioFilesServerReady = appStore.use.audioFilesServerStatus() === "started";
  const analysisQueue = appStore.use.analysisQueue();
  const enqueueTracksForAnalysis = appStore.use.enqueueTracksForAnalysis();

  const isAnalyzing = analysisQueue.currentTrackId === trackId;
  const isQueued = analysisQueue.pendingTrackIds.includes(trackId);
  const buttonDisabled = !isAudioFilesServerReady || isAnalyzing || isQueued;

  const tooltipText = !isAudioFilesServerReady
    ? "Disconnected from audio files server"
    : isAnalyzing
      ? "Analyzing BPM..."
      : isQueued
        ? "Queued for analysis"
        : undefined;

  const handleAnalyzeClick = useCallback(() => {
    enqueueTracksForAnalysis([trackId]);
  }, [enqueueTracksForAnalysis, trackId]);

  return (
    <SimpleTooltip label={tooltipText} disabled={!buttonDisabled} side="bottom">
      <span className="inline-flex">
        <Button
          className="h-7 gap-1.5 rounded-pill px-2.5 font-mono text-mono-sm tabular-nums"
          disabled={buttonDisabled}
          variant="secondary"
          size="sm"
          data-testid="bpm-analyze-pill"
          onClick={handleAnalyzeClick}
        >
          {isAnalyzing && <Spinner size="xs" />}
          <span className="text-text-muted">— BPM</span>
          <span className="text-text-muted" aria-hidden="true">
            ·
          </span>
          <span>{isAnalyzing ? "Analyzing" : isQueued ? "Queued" : "Analyze"}</span>
        </Button>
      </span>
    </SimpleTooltip>
  );
}

function AnalyzedTempoPopover({ trackId, originalBpm }: { trackId: number; originalBpm: number }) {
  const [isOpen, setIsOpen] = useState(false);
  const playbackRate = appStore.use.audioPlaybackRate();
  const setAudioPlaybackRate = appStore.use.setAudioPlaybackRate();
  const isAudioFilesServerReady = appStore.use.audioFilesServerStatus() === "started";
  const analysisQueue = appStore.use.analysisQueue();
  const enqueueTracksForAnalysis = appStore.use.enqueueTracksForAnalysis();

  const tempoPercent = roundToNearestTenth(playbackRate * 100 - 100);
  const isAdjusted = tempoPercent !== 0;
  const formattedAdjustedBpm = formatAdjustedBPM(originalBpm, playbackRate);
  const formattedOriginalBpm = formatAdjustedBPM(originalBpm, 1);
  const formattedDelta = formatTempoDelta(tempoPercent);

  const isAnalyzing = analysisQueue.currentTrackId === trackId;
  const isQueued = analysisQueue.pendingTrackIds.includes(trackId);
  const reanalyzeDisabled = !isAudioFilesServerReady || isAnalyzing || isQueued;
  const reanalyzeTooltip = !isAudioFilesServerReady
    ? "Disconnected from audio files server"
    : isAnalyzing
      ? "Analyzing BPM..."
      : isQueued
        ? "Queued for analysis"
        : undefined;

  const applyTempoPercent = useCallback(
    (nextPercent: number) => {
      const clamped = clampTempoPercent(roundToNearestTenth(nextPercent));
      const nextRate = roundToFourDecimals((clamped + 100) / 100);
      setAudioPlaybackRate(nextRate);
    },
    [setAudioPlaybackRate],
  );

  const handleSliderChange = useCallback(
    ([value]: number[]) => {
      applyTempoPercent(value);
    },
    [applyTempoPercent],
  );

  const handleNudge = useCallback(
    (delta: number) => {
      applyTempoPercent(tempoPercent + delta);
    },
    [applyTempoPercent, tempoPercent],
  );

  const handleReset = useCallback(() => {
    setAudioPlaybackRate(1);
  }, [setAudioPlaybackRate]);

  const handleReanalyze = useCallback(() => {
    enqueueTracksForAnalysis([trackId], { force: true });
  }, [enqueueTracksForAnalysis, trackId]);

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          aria-label="Adjust tempo and BPM"
          data-testid="bpm-pill-trigger"
          data-adjusted={isAdjusted ? "true" : "false"}
          className={classNames(
            "h-7 gap-1.5 rounded-pill px-2.5 font-mono text-mono-sm tabular-nums",
            isAdjusted &&
              "border-accent-500/40 bg-accent-500/15 text-text-accent hover:bg-accent-500/20",
          )}
        >
          <span className={isAdjusted ? "text-text-accent/80" : "text-text-muted"}>BPM</span>
          <span data-testid="bpm-pill-value">{formattedAdjustedBpm}</span>
          {isAdjusted && (
            <span
              className="rounded-sm bg-accent-500/20 px-1 py-0.5 font-mono text-micro text-text-accent"
              data-testid="bpm-pill-delta"
            >
              {formattedDelta}
            </span>
          )}
          <IoChevronDown
            size={12}
            aria-hidden="true"
            className={classNames(
              "transition-transform duration-150",
              isAdjusted ? "text-text-accent" : "text-text-muted",
              { "rotate-180": isOpen },
            )}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="bottom"
        className="w-72 p-3"
        data-testid="tempo-popover-content"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <span className="font-mono text-mono-xs uppercase tracking-label text-text-muted">
                Tempo &amp; Pitch
              </span>
              <div className="flex items-baseline gap-1.5">
                <span
                  className={classNames(
                    "font-mono text-mono-lg tabular-nums",
                    isAdjusted ? "text-text-accent" : "text-text-primary",
                  )}
                  data-testid="tempo-popover-adjusted-bpm"
                >
                  {formattedAdjustedBpm}
                </span>
                <span className="text-caption text-text-muted">BPM</span>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Badge
                variant={isAdjusted ? "accent" : "neutral"}
                className="font-mono tabular-nums"
                data-testid="tempo-popover-delta"
              >
                {formattedDelta}
              </Badge>
              <span
                className="font-mono text-micro text-text-muted tabular-nums"
                data-testid="tempo-popover-original-bpm"
              >
                Orig {formattedOriginalBpm}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-1.5" onDoubleClick={handleReset}>
            <Slider
              aria-label="Tempo adjustment"
              min={MIN_TEMPO_PERCENT}
              max={MAX_TEMPO_PERCENT}
              step={0.1}
              value={[tempoPercent]}
              onValueChange={handleSliderChange}
            />
            <div className="flex justify-between font-mono text-micro text-text-muted tabular-nums">
              <span>-10%</span>
              <span>0%</span>
              <span>+10%</span>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {NUDGE_STEPS.map((step) => {
              const label = `${step > 0 ? "+" : ""}${step.toFixed(1)}%`;
              const isNudgeDisabled =
                (step < 0 && tempoPercent <= MIN_TEMPO_PERCENT) ||
                (step > 0 && tempoPercent >= MAX_TEMPO_PERCENT);
              return (
                <Button
                  key={step}
                  variant="secondary"
                  size="sm"
                  className="h-7 px-1 font-mono text-mono-sm tabular-nums"
                  disabled={isNudgeDisabled}
                  aria-label={`Nudge tempo ${label}`}
                  onClick={() => {
                    handleNudge(step);
                  }}
                >
                  {label}
                </Button>
              );
            })}
          </div>

          <Separator orientation="horizontal" />

          <div className="flex items-center justify-between gap-2">
            <Button
              variant={isAdjusted ? "secondary" : "ghost"}
              size="sm"
              className="h-7 px-2.5 text-caption"
              disabled={!isAdjusted}
              onClick={handleReset}
            >
              Reset 0%
            </Button>
            <SimpleTooltip label={reanalyzeTooltip} disabled={!reanalyzeDisabled} side="top">
              <span className="inline-flex">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-caption"
                  disabled={reanalyzeDisabled}
                  onClick={handleReanalyze}
                >
                  {isAnalyzing ? <Spinner size="xs" /> : <IoRefresh size={12} />}
                  {isAnalyzing ? "Analyzing" : isQueued ? "Queued" : "Re-analyze"}
                </Button>
              </span>
            </SimpleTooltip>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function formatAdjustedBPM(bpm: number, playbackRate: number): string {
  return bpmFormatter.format(roundToNearestTenth(bpm * playbackRate));
}

export function formatTempoDelta(percent: number): string {
  const rounded = roundToNearestTenth(percent);
  if (rounded === 0) {
    return "0.0%";
  }
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}%`;
}

function clampTempoPercent(percent: number): number {
  return Math.min(MAX_TEMPO_PERCENT, Math.max(MIN_TEMPO_PERCENT, percent));
}

function roundToNearestTenth(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function roundToFourDecimals(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
