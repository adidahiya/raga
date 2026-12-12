import { Button } from "@adahiya/raga-design-system";
import type { TrackDefinition } from "@adahiya/raga-types";
import classNames from "classnames";

import { useOperationCallback } from "../../hooks";
import { useIsTrackReadyForAnalysis } from "../../hooks/useIsTrackReadyForAnalysis";
import { appStore } from "../../store/appStore";
import SimpleTooltip from "../common/SimpleTooltip";
import styles from "./trackTable.module.scss";

export default function AnalyzeSingleTrackButton({ trackDef }: { trackDef: TrackDefinition }) {
  const isAudioFilesServerReady = appStore.use.audioFilesServerStatus() === "started";
  const isAnalyzerBusy = appStore.use.analyzerStatus() === "busy";
  const audioFilesConverterIsBusy = appStore.use.audioFilesConverterIsBusy();
  const analyzeTrack = appStore.use.analyzeTrack();
  const convertTrackToMP3 = appStore.use.convertTrackToMP3();

  const trackID = trackDef["Track ID"];
  const isTrackReadyForAnalysis = useIsTrackReadyForAnalysis(trackID);

  // analyze the track if it's ready for analysis, otherwise convert it to a compatible format first
  const handleAnalyzeBPM = useOperationCallback(
    function* () {
      if (!isTrackReadyForAnalysis) {
        yield* convertTrackToMP3(trackDef);
      }
      yield* analyzeTrack(trackID);
    },
    [analyzeTrack, convertTrackToMP3, isTrackReadyForAnalysis, trackDef, trackID],
  );

  const isConvertingThisFile = !isTrackReadyForAnalysis && audioFilesConverterIsBusy;
  const buttonDisabled = !isAudioFilesServerReady || isAnalyzerBusy || isConvertingThisFile;
  const tooltipText = !isAudioFilesServerReady
    ? "Disconnected from audio files server"
    : isConvertingThisFile
      ? "Converting to compatible audio format for analysis..."
      : undefined;

  return (
    <SimpleTooltip label={tooltipText} disabled={!buttonDisabled} side="top">
      <Button
        className={classNames("w-full", styles.smallOutlinedButton)}
        disabled={buttonDisabled}
        variant="secondary"
        size="sm"
        onClick={handleAnalyzeBPM}
      >
        Analyze
      </Button>
    </SimpleTooltip>
  );
}
AnalyzeSingleTrackButton.displayName = "AnalyzeSingleTrackButton";
