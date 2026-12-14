import {
  Badge,
  IconButton,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Spinner,
} from "@adahiya/raga-design-system";
import { run } from "effection";
import { useCallback } from "react";
import {
  IoCheckmark,
  IoChevronDown,
  IoPlay,
  IoRefresh,
  IoStop,
  IoTimer,
  IoWarning,
} from "react-icons/io5";
import { useInterval } from "usehooks-ts";

import { AUDIO_FILES_SERVER_PING_INTERVAL } from "../../common/constants";
import { appStore } from "../../store/appStore";
import SimpleTooltip from "../common/SimpleTooltip";

export default function AudioFilesServerControls() {
  const status = appStore.use.audioFilesServerStatus();
  const isLibraryWriting = appStore.use.libraryWriteState() === "busy";
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const tracksById = appStore.use.tracksById();
  const isNativeMode = nativeLibraryStatus === "ready" && Object.keys(tracksById).length > 0;
  const rootFolder = appStore.use.audioFilesRootFolder();
  const setAudioFilesRootFolder = appStore.use.setAudioTracksRootFolder();
  const handleRootFolderInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setAudioFilesRootFolder(event.target.value);
    },
    [setAudioFilesRootFolder],
  );
  const pingServer = appStore.use.pingAudioFilesServer();

  // TODO: move this to some kind of zustand store subscription, it doesn't need to be in a React component
  // keep pinging server to make sure it's available while state is "started"
  const shouldPing = status === "started" && !isLibraryWriting;
  useInterval(() => void run(pingServer), shouldPing ? AUDIO_FILES_SERVER_PING_INTERVAL : null);

  const statusText =
    status === "failed"
      ? "Failed"
      : status === "starting"
        ? "Starting..."
        : status === "started"
          ? "Running"
          : "Not running";
  const statusIcon =
    status === "failed" ? (
      <IoWarning />
    ) : status === "starting" ? (
      <IoTimer />
    ) : status === "started" ? (
      <IoCheckmark />
    ) : undefined;

  const badgeToneClass =
    status === "failed"
      ? "text-danger border-danger/30 bg-danger/10"
      : status === "started"
        ? "text-success border-success/30 bg-success/10"
        : undefined;

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-body-sm text-text-muted">Audio server</span>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="inline-flex cursor-pointer border-0 bg-transparent p-0">
            <Badge
              variant={status === "failed" || status === "started" ? "neutral" : "accent"}
              className={badgeToneClass}
            >
              {statusIcon}
              {statusText}
              <IoChevronDown />
            </Badge>
          </button>
        </PopoverTrigger>
        <PopoverContent sideOffset={10} align="end" className="p-3">
          {isNativeMode ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-body-sm text-text-secondary">
                Streaming tracks from native library
              </span>
              <AudioFilesServerButtons />
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <label className="flex flex-col gap-1 min-w-[300px]">
                <span className="text-body-sm font-medium text-text-primary">Root folder</span>
                <Input value={rootFolder} onChange={handleRootFolderInputChange} />
              </label>
              <AudioFilesServerButtons />
            </div>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function AudioFilesServerButtons() {
  const status = appStore.use.audioFilesServerStatus();
  const startServer = appStore.use.startAudioFilesServer();
  const stopServer = appStore.use.stopAudioFilesServer();

  const startTooltip =
    status === "started"
      ? "Restart audio files server"
      : status === "failed"
        ? "Failed to start audio files server, click to restart"
        : status === "stopped"
          ? "Start audio files server"
          : "Starting audio files server...";

  return (
    <div className="inline-flex items-center gap-1">
      <SimpleTooltip side="top" label={startTooltip}>
        <IconButton
          variant="ghost"
          size="md"
          aria-label={startTooltip}
          disabled={status === "starting"}
          onClick={startServer}
        >
          {status === "starting" ? (
            <Spinner size="xs" />
          ) : status === "started" || status === "failed" ? (
            <IoRefresh />
          ) : (
            <IoPlay />
          )}
        </IconButton>
      </SimpleTooltip>
      {status === "started" && (
        <SimpleTooltip side="top" label="Stop audio files server">
          <IconButton
            variant="ghost"
            size="md"
            className="text-danger hover:text-danger"
            aria-label="Stop audio files server"
            onClick={stopServer}
          >
            <IoStop />
          </IconButton>
        </SimpleTooltip>
      )}
    </div>
  );
}
