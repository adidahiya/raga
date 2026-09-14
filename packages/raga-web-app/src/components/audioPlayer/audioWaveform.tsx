import { Progress } from "@adahiya/raga-design-system";
import { useEffect, useRef, useState } from "react";
import { useBoolean } from "usehooks-ts";
import WaveSurfer from "wavesurfer.js";

import { appStore } from "../../store/appStore";
import EmptyState from "../common/emptyState";
import InlineOverlay from "../common/inlineOverlay";
import styles from "./audioWaveform.module.scss";

export interface AudioWaveformProps {
  mediaURL: string | undefined;
}

const ACCENT_TOKEN = "--accent-500";
const FALLBACK_WAVE_COLOR = "#5b6cff";

function readAccentColor(): string {
  if (typeof window === "undefined") return FALLBACK_WAVE_COLOR;
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(ACCENT_TOKEN)
    .trim();
  return value !== "" ? value : FALLBACK_WAVE_COLOR;
}

/** It's recommended to lazy-load this component to defer loading the wavesurfer.js library. */
export default function AudioWaveform({ mediaURL }: AudioWaveformProps) {
  const audioFilesConverterIsBusy = appStore.use.audioFilesConverterIsBusy();
  const isAudioFilesServerReady = appStore.use.audioFilesServerStatus() === "started";
  const waveformElement = useRef<HTMLDivElement>(null);
  const setWaveSurfer = appStore.use.setWaveSurfer();

  const [loadingPercentage, setLoadingPercentage] = useState<number>(0);
  const {
    value: isWaveformReady,
    setTrue: handleWaveformReady,
    setFalse: resetWaveformReady,
  } = useBoolean(false);

  // initialize a new WaveSurfer instance when the selected track or audio server status changes
  useEffect(() => {
    if (isAudioFilesServerReady && waveformElement.current != null && mediaURL != undefined) {
      const height = waveformElement.current.clientHeight;
      const inst = WaveSurfer.create({
        container: waveformElement.current,
        height,
        url: mediaURL,
        waveColor: readAccentColor(),
      });
      setWaveSurfer(inst);

      // these subscriptions are cleaned up in setWaveSurfer() by WaveSurfer.unAll()
      inst.on("loading", setLoadingPercentage);
      inst.on("ready", handleWaveformReady);
    }

    return () => {
      setLoadingPercentage(0);
      resetWaveformReady();
    };
  }, [
    mediaURL,
    handleWaveformReady,
    isAudioFilesServerReady,
    resetWaveformReady,
    setWaveSurfer,
    waveformElement,
  ]);

  const showLoadingOverlay = audioFilesConverterIsBusy || !isWaveformReady;

  return (
    <div className={styles.container}>
      <div className={styles.waveform} ref={waveformElement} />
      {showLoadingOverlay && (
        <InlineOverlay className={styles.loadingOverlay}>
          <EmptyState
            description={
              audioFilesConverterIsBusy ? "Converting AIFF to MP3..." : "Loading track audio..."
            }
          >
            <Progress
              className={styles.progressBar}
              size="sm"
              color="info"
              value={audioFilesConverterIsBusy ? 100 : loadingPercentage}
              animated={true}
            />
          </EmptyState>
        </InlineOverlay>
      )}
    </div>
  );
}
AudioWaveform.displayName = "AudioWaveform";
