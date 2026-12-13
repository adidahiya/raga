import { Button, Spinner } from "@adahiya/raga-design-system";
import classNames from "classnames";

import { useOperationCallback } from "../../hooks";
import { appStore } from "../../store/appStore";
import SimpleTooltip from "../common/SimpleTooltip";
import styles from "./trackTable.module.scss";

export interface AnalyzeAllPlaylistTracksButtonProps {
  playlistId: string;
}

export default function AnalyzeAllPlaylistTracksButton({
  playlistId,
}: AnalyzeAllPlaylistTracksButtonProps) {
  const audioFilesServerStatus = appStore.use.audioFilesServerStatus();
  const analyzerStatus = appStore.use.analyzerStatus();
  const analyzePlaylist = appStore.use.analyzePlaylist();
  const handleAnalyzeClick = useOperationCallback(
    function* () {
      yield* analyzePlaylist(playlistId);
    },
    [analyzePlaylist, playlistId],
  );
  const buttonDisabled = audioFilesServerStatus !== "started";
  const isBusy = analyzerStatus === "busy";

  return (
    <SimpleTooltip
      label={buttonDisabled ? "Disconnected from audio files server" : undefined}
      disabled={!buttonDisabled}
      side="top"
    >
      <Button
        className={classNames("w-full", styles.analyzeAllButton)}
        disabled={buttonDisabled || isBusy}
        variant="ghost"
        size="sm"
        onClick={handleAnalyzeClick}
      >
        {isBusy && <Spinner size="xs" />}
        Analyze all
      </Button>
    </SimpleTooltip>
  );
}
