import type { NativeTrack, TrackDefinition } from "@adahiya/raga-types";
import NumberFlow from "@number-flow/react";
import classNames from "classnames";
import { useMemo, useState } from "react";
import { IoMusicalNotesOutline } from "react-icons/io5";

import { formatAudioDuration, getAudioMinutesAndSeconds } from "../../common/format";
import { appStore } from "../../store/appStore";
import { useAudioPlayerControls } from "../../store/selectors/useAudioPlayerControls";
import { resolveArtworkUrl } from "../inspector/trackInspectorPanel";
import TrackRatingStars from "../trackTable/trackRatingStars";
import styles from "./audioPlayerNowPlaying.module.scss";

export function AudioPlayerNowPlaying({ selectedTrack }: { selectedTrack: TrackDefinition }) {
  const { currentTime, duration } = useAudioPlayerControls();
  const tracksById = appStore.use.tracksById();

  const { minutes, seconds } = useMemo(() => getAudioMinutesAndSeconds(currentTime), [currentTime]);
  const formattedDuration = useMemo(() => formatAudioDuration(duration), [duration]);

  const nativeTrack = tracksById[selectedTrack["Track ID"]] as NativeTrack | undefined;
  const artworkUrl = resolveArtworkUrl(
    nativeTrack?.artworkHash ?? null,
    "thumb",
    nativeTrack?.id ?? selectedTrack["Track ID"],
  );
  const [failedArtworkUrl, setFailedArtworkUrl] = useState<string | null>(null);
  const artworkFailed = artworkUrl !== null && failedArtworkUrl === artworkUrl;

  const trackTitle = [selectedTrack.Artist, selectedTrack.Name].filter(Boolean).join(" \u2013 ");
  const effectiveRating = nativeTrack !== undefined ? nativeTrack.rating : selectedTrack.Rating;

  return (
    <div className="flex min-w-0 items-center gap-3">
      <div
        className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded border border-border-default bg-surface-2 text-text-muted"
        data-testid="now-playing-artwork"
      >
        {artworkUrl !== null && !artworkFailed ? (
          <img
            alt={trackTitle || "Album artwork"}
            className="h-9 w-9 object-cover"
            src={artworkUrl}
            onError={() => {
              setFailedArtworkUrl(artworkUrl);
            }}
          />
        ) : (
          <IoMusicalNotesOutline size={18} />
        )}
      </div>
      <span className={styles.nowPlaying} title={trackTitle}>
        <strong>{selectedTrack.Artist}</strong>
        <span className="text-text-muted"> &ndash; </span>
        <strong>{selectedTrack.Name}</strong>
      </span>
      <div className="shrink-0">
        <TrackRatingStars trackID={selectedTrack["Track ID"]} rating={effectiveRating} />
      </div>
      <span className={classNames("shrink-0 text-body-sm text-text-muted", styles.timeProgress)}>
        <NumberFlow value={minutes} format={{ minimumIntegerDigits: 1 }} locales="en-US" />
        {":"}
        <NumberFlow value={seconds} format={{ minimumIntegerDigits: 2 }} locales="en-US" />
        {" / "}
        {formattedDuration}
      </span>
    </div>
  );
}
AudioPlayerNowPlaying.displayName = "AudioPlayerNowPlaying";
