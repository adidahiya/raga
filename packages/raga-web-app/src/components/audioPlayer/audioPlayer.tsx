import { Button } from "@adahiya/raga-design-system";
import { lazy, Suspense } from "react";
import { IoPlay } from "react-icons/io5";

import { useSelectedTrackFileURL } from "../../hooks";
import useSelectedTrackDef from "../../hooks/useSelectedTrackDef";
import { appStore } from "../../store/appStore";
import EmptyState from "../common/emptyState";
import styles from "./audioPlayer.module.scss";
import { TrackBPMOverlay } from "./trackBPMOverlay";

// TODO: reconsider if this lazy-loading is worth it...
const AudioWaveform = lazy(() => import("./audioWaveform"));

export function AudioPlayer() {
  const selectedTrack = useSelectedTrackDef();
  const hasSelectedTrack = selectedTrack !== undefined;
  const isAudioFilesServerReady = appStore.use.audioFilesServerStatus() === "started";
  const selectedFileURL = useSelectedTrackFileURL();

  if (!isAudioFilesServerReady) {
    return (
      <div className="flex h-[90px] items-center justify-center border border-border-default">
        <EmptyState description="Audio files server is not running">
          <StartAudioFilesServerButton />
        </EmptyState>
      </div>
    );
  }

  if (!hasSelectedTrack) {
    return (
      <div className="flex h-[110px] items-center justify-center border border-border-default">
        <EmptyState description="No track selected" />
      </div>
    );
  }

  return (
    <div className={styles.root}>
      <Suspense fallback={<div className="h-full w-full animate-pulse rounded-sm bg-surface-2" />}>
        <AudioWaveform mediaURL={selectedFileURL} />
      </Suspense>
      <TrackBPMOverlay trackDef={selectedTrack} />
    </div>
  );
}
AudioPlayer.displayName = "AudioPlayer";

function StartAudioFilesServerButton() {
  const audioFilesRootFolder = appStore.use.audioFilesRootFolder();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const startAudioFilesServer = appStore.use.startAudioFilesServer();
  const label =
    nativeLibraryStatus === "ready" || !audioFilesRootFolder
      ? "Start audio server"
      : `Start serving files from ${audioFilesRootFolder}`;

  return (
    <Button variant="secondary" size="sm" onClick={startAudioFilesServer}>
      <IoPlay />
      {label}
    </Button>
  );
}
