import { type HotkeyItem, useHotkeys } from "@adahiya/raga-design-system/hooks";
import { useMemo } from "react";

import { useOperationCallback } from "../../hooks";
import { useAppStore } from "../../store/appStore";

export interface AudioPlayerHotkeyActions {
  getIsPlaying: () => boolean;
  onPlay: () => void;
  onPause: () => void;
  onSeek: (seekMs: number) => void;
}

export function createAudioPlayerHotkeys({
  getIsPlaying,
  onPlay,
  onPause,
  onSeek,
}: AudioPlayerHotkeyActions): HotkeyItem[] {
  return [
    [
      "space",
      (event: KeyboardEvent) => {
        if (event.repeat) {
          return;
        }

        if (getIsPlaying()) {
          onPause();
        } else {
          onPlay();
        }
      },
    ],
    [
      "ArrowLeft",
      () => {
        onSeek(-10 * 1000);
      },
    ],
    [
      "mod+ArrowLeft",
      () => {
        onSeek(-30 * 1000);
      },
    ],
    [
      "ArrowRight",
      () => {
        onSeek(10 * 1000);
      },
    ],
    [
      "mod+ArrowRight",
      () => {
        onSeek(30 * 1000);
      },
    ],
  ];
}

export default function useAudioPlayerHotkeys() {
  const play = useAppStore((state) => state.audioPlay);
  const pause = useAppStore((state) => state.audioPause);
  const seek = useAppStore((state) => state.audioSeek);

  const handlePlay = useOperationCallback(play, [play]);

  const hotkeys = useMemo(
    () =>
      createAudioPlayerHotkeys({
        getIsPlaying: () => useAppStore.getState().audioIsPlaying,
        onPlay: handlePlay,
        onPause: pause,
        onSeek: seek,
      }),
    [handlePlay, pause, seek],
  );

  useHotkeys(hotkeys);
}
