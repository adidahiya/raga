import type { NativeTrack, TrackDefinition } from "@adahiya/raga-types";
import { useMemo } from "react";

import { appStore } from "../store/appStore";

function nativeTrackToTrackDef(track: NativeTrack): TrackDefinition {
  return {
    "Track ID": track.id,
    "Persistent ID": track.persistentId,
    Name: track.title,
    Artist: track.artist,
    Album: track.album,
    "Album Artist": track.albumArtist,
    Genre: track.genre,
    Grouping: track.grouping,
    Comments: track.comments,
    Year: track.year ?? undefined,
    BPM: track.bpm !== null ? Math.round(track.bpm) : undefined,
    Rating: track.rating,
    "Total Time": track.durationMs ?? undefined,
    "Bit Rate": track.bitrate ?? undefined,
    "Sample Rate": track.sampleRate ?? undefined,
    "Play Count": track.playCount,
    "Date Added": new Date(track.dateAdded),
    "Date Modified": new Date(track.dateModified),
    Location: track.location,
  };
}

export default function useSelectedTrackDef(): TrackDefinition | undefined {
  const library = appStore.use.library();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const tracksById = appStore.use.tracksById();
  const selectedTrackId = appStore.use.selectedTrackId();
  const getTrackDef = appStore.use.getTrackDef();

  return useMemo(() => {
    if (selectedTrackId === undefined) {
      return undefined;
    }
    if (nativeLibraryStatus === "ready") {
      const nativeTrack = tracksById[selectedTrackId] as NativeTrack | undefined;
      if (nativeTrack !== undefined) {
        return nativeTrackToTrackDef(nativeTrack);
      }
    }
    return getTrackDef(selectedTrackId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library, nativeLibraryStatus, tracksById, selectedTrackId, getTrackDef]);
}
