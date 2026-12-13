import { Button, IconButton, Slider, Spinner } from "@adahiya/raga-design-system";
import type { TrackDefinition } from "@adahiya/raga-types";
import classNames from "classnames";
import { AnimatePresence, motion } from "motion/react";
import { debounce } from "radash";
import { useCallback } from "react";
import { IoChevronBack } from "react-icons/io5";
import { useBoolean } from "usehooks-ts";

import { appStore } from "../../store/appStore";
import SimpleTooltip from "../common/SimpleTooltip";
import styles from "./trackBPMOverlay.module.scss";

const SLIDER_TRANSITION = { type: "tween" as const, duration: 0.2, ease: "easeInOut" as const };

export function TrackBPMOverlay({ trackDef }: { trackDef: TrackDefinition }) {
  const playbackRate = appStore.use.audioPlaybackRate();
  const setPlaybackRate = debounce({ delay: 5 }, appStore.use.setAudioPlaybackRate());
  const { value: isTempoSliderOpen, toggle: toggleTempoSlider } = useBoolean(false);

  const handleDoubleClick = useCallback(() => {
    // reset playback rate to 1
    setPlaybackRate(1);
  }, [setPlaybackRate]);

  return (
    <div className={styles.bpmOverlay}>
      <motion.div
        className={classNames(styles.tempoSliderContainer, {
          [styles.open]: isTempoSliderOpen,
        })}
        onDoubleClick={handleDoubleClick}
        animate={{ opacity: 1, width: isTempoSliderOpen ? "auto" : 0 }}
        initial={{ opacity: 0 }}
        transition={SLIDER_TRANSITION}
        layout={true}
      >
        <AnimatePresence>
          {isTempoSliderOpen && (
            <motion.div
              className={styles.tempoSlider}
              initial={{ opacity: 0, scaleX: 0.5 }}
              animate={{ opacity: 1, scaleX: 1 }}
              exit={{ opacity: 0, scaleX: 0.5, transition: { delay: 0, duration: 0.1 } }}
              transition={{ ...SLIDER_TRANSITION, delay: 0.05 }}
            >
              <TrackTempoSlider />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
      <SimpleTooltip
        label={isTempoSliderOpen ? "Hide BPM slider" : "Show BPM adjustment slider"}
        side="bottom"
      >
        <IconButton
          className={styles.tempoSliderToggleButton}
          variant="secondary"
          size="sm"
          aria-label={isTempoSliderOpen ? "Hide BPM slider" : "Show BPM adjustment slider"}
          onClick={toggleTempoSlider}
        >
          <motion.div
            className={styles.tempoSliderToggleButtonIcon}
            animate={{ rotate: isTempoSliderOpen ? 180 : 0 }}
          >
            <IoChevronBack size={16} />
          </motion.div>
        </IconButton>
      </SimpleTooltip>
      <span className="text-text-muted">BPM: </span>
      {trackDef.BPM !== undefined ? (
        <span
          className={classNames(styles.bpmValue, {
            [styles.adjusted]: playbackRate !== 1,
          })}
        >
          {formatAdjustedBPM(trackDef.BPM, playbackRate)}
        </span>
      ) : (
        <AnalyzeTrackBPMButton trackId={trackDef["Track ID"]} />
      )}
    </div>
  );
}
TrackBPMOverlay.displayName = "TrackBPMOverlay";

function AnalyzeTrackBPMButton({ trackId }: { trackId: number }) {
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
    <SimpleTooltip label={tooltipText} disabled={!buttonDisabled} side="top">
      <span className="inline-flex">
        <Button
          className="h-[18px] px-2 text-caption"
          disabled={buttonDisabled}
          variant="secondary"
          size="sm"
          onClick={handleAnalyzeClick}
        >
          {isAnalyzing && <Spinner size="xs" />}
          {isAnalyzing ? "Analyzing" : isQueued ? "Queued" : "Analyze"}
        </Button>
      </span>
    </SimpleTooltip>
  );
}

function TrackTempoSlider() {
  const playbackRate = appStore.use.audioPlaybackRate();
  const setAudioPlaybackRate = appStore.use.setAudioPlaybackRate();

  const tempoSliderValue = roundToNearestTenth(playbackRate * 100 - 100);
  const handleTempoSliderChange = ([value]: number[]) => {
    const roundedValue = roundToNearestTenth(value);
    const nextRate = (roundedValue + 100) / 100;
    debounce({ delay: 5 }, setAudioPlaybackRate)(nextRate);
  };

  return (
    <div className="flex flex-col gap-1">
      <Slider
        aria-label="Tempo adjustment"
        className={styles.tempoSlider}
        min={-10}
        max={10}
        step={0.1}
        value={[tempoSliderValue]}
        onValueChange={handleTempoSliderChange}
      />
      <div className="flex justify-between text-micro font-mono text-text-muted">
        <span>-10%</span>
        <span>{renderTempoSliderLabel(tempoSliderValue)}</span>
        <span>+10%</span>
      </div>
    </div>
  );
}

const bpmFormatter = Intl.NumberFormat(undefined, {
  style: "decimal",
  minimumFractionDigits: 1,
});

function formatAdjustedBPM(bpm: number, playbackRate: number) {
  return bpmFormatter.format(roundToNearestTenth(bpm * playbackRate));
}

function renderTempoSliderLabel(value: number) {
  return `${value > 0 ? "+" : ""}${value.toString()}%`;
}

function roundToNearestTenth(value: number) {
  return Math.round(value * 10) / 10;
}
