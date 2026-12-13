import { getHotkeyHandler } from "@mantine/hooks";
import { run } from "effection";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type WaveSurfer from "wavesurfer.js";

import { useAppStore } from "../../store/appStore";
import { createAudioPlayerHotkeys } from "./useAudioPlayerHotkeys";

function createMockWaveSurfer() {
  let playing = false;
  let resolvePendingPlay: (() => void) | undefined;

  const waveSurfer = {
    play: vi.fn(() => {
      playing = true;
      return Promise.resolve();
    }),
    pause: vi.fn(() => {
      playing = false;
    }),
    isPlaying: vi.fn(() => playing),
    seekTo: vi.fn(),
    setVolume: vi.fn(),
    setPlaybackRate: vi.fn(),
    on: vi.fn(),
    unAll: vi.fn(),
    destroy: vi.fn(),
    stop: vi.fn(),
    deferNextPlay() {
      waveSurfer.play.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            playing = true;
            resolvePendingPlay = resolve;
          }),
      );
    },
    resolveDeferredPlay() {
      resolvePendingPlay?.();
      resolvePendingPlay = undefined;
    },
  };

  return waveSurfer;
}

function createKeydownEvent(
  key: string,
  overrides: Partial<
    Pick<KeyboardEvent, "repeat" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
  > = {},
) {
  const preventDefault = vi.fn();
  const event = {
    key,
    code: key === " " ? "Space" : key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    preventDefault,
    ...overrides,
  } as unknown as KeyboardEvent;

  return { event, preventDefault };
}

describe("useAudioPlayerHotkeys", () => {
  let mockWaveSurfer: ReturnType<typeof createMockWaveSurfer>;
  let dispatchKeydown: ReturnType<typeof getHotkeyHandler>;

  beforeEach(() => {
    const backingStore = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => backingStore.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backingStore.set(key, value);
      },
      removeItem: (key: string) => {
        backingStore.delete(key);
      },
    });

    mockWaveSurfer = createMockWaveSurfer();
    useAppStore.setState({
      audioIsPlaying: false,
      audioCurrentTimeMs: 60_000,
      audioDuration: 200_000,
      waveSurfer: mockWaveSurfer as unknown as WaveSurfer,
    });

    const hotkeys = createAudioPlayerHotkeys({
      getIsPlaying: () => useAppStore.getState().audioIsPlaying,
      onPlay: () => {
        void run(function* () {
          yield* useAppStore.getState().audioPlay();
        });
      },
      onPause: () => {
        useAppStore.getState().audioPause();
      },
      onSeek: (seekMs) => {
        useAppStore.getState().audioSeek(seekMs);
      },
    });

    dispatchKeydown = getHotkeyHandler(hotkeys);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("toggles play -> pause -> play cleanly on Spacebar without double-triggering", async () => {
    const first = createKeydownEvent(" ");
    dispatchKeydown(first.event);
    await Promise.resolve();
    await Promise.resolve();

    expect(first.preventDefault).toHaveBeenCalledTimes(1);
    expect(mockWaveSurfer.play).toHaveBeenCalledTimes(1);
    expect(mockWaveSurfer.pause).not.toHaveBeenCalled();
    expect(useAppStore.getState().audioIsPlaying).toBe(true);

    const second = createKeydownEvent(" ");
    dispatchKeydown(second.event);
    await Promise.resolve();

    expect(second.preventDefault).toHaveBeenCalledTimes(1);
    expect(mockWaveSurfer.play).toHaveBeenCalledTimes(1);
    expect(mockWaveSurfer.pause).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().audioIsPlaying).toBe(false);

    const third = createKeydownEvent(" ");
    dispatchKeydown(third.event);
    await Promise.resolve();
    await Promise.resolve();

    expect(third.preventDefault).toHaveBeenCalledTimes(1);
    expect(mockWaveSurfer.play).toHaveBeenCalledTimes(2);
    expect(mockWaveSurfer.pause).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().audioIsPlaying).toBe(true);
  });

  it("ignores repeated Spacebar keydown events while key is held", async () => {
    dispatchKeydown(createKeydownEvent(" ").event);
    await Promise.resolve();
    await Promise.resolve();
    expect(useAppStore.getState().audioIsPlaying).toBe(true);

    dispatchKeydown(createKeydownEvent(" ", { repeat: true }).event);
    await Promise.resolve();

    expect(mockWaveSurfer.pause).not.toHaveBeenCalled();
    expect(useAppStore.getState().audioIsPlaying).toBe(true);
  });

  it("does not flip back to playing if paused while waveSurfer.play() is still resolving", async () => {
    mockWaveSurfer.deferNextPlay();

    dispatchKeydown(createKeydownEvent(" ").event);
    useAppStore.getState().audioPause();
    mockWaveSurfer.resolveDeferredPlay();
    await Promise.resolve();
    await Promise.resolve();

    expect(useAppStore.getState().audioIsPlaying).toBe(false);
  });

  it("seeks once per ArrowLeft / ArrowRight / mod+Arrow key press", () => {
    dispatchKeydown(createKeydownEvent("ArrowRight").event);
    expect(mockWaveSurfer.seekTo).toHaveBeenCalledTimes(1);
    expect(mockWaveSurfer.seekTo).toHaveBeenLastCalledWith(70_000 / 200_000);

    dispatchKeydown(createKeydownEvent("ArrowLeft").event);
    expect(mockWaveSurfer.seekTo).toHaveBeenCalledTimes(2);
    expect(mockWaveSurfer.seekTo).toHaveBeenLastCalledWith(50_000 / 200_000);

    dispatchKeydown(createKeydownEvent("ArrowRight", { metaKey: true }).event);
    expect(mockWaveSurfer.seekTo).toHaveBeenCalledTimes(3);
    expect(mockWaveSurfer.seekTo).toHaveBeenLastCalledWith(90_000 / 200_000);

    dispatchKeydown(createKeydownEvent("ArrowLeft", { metaKey: true }).event);
    expect(mockWaveSurfer.seekTo).toHaveBeenCalledTimes(4);
    expect(mockWaveSurfer.seekTo).toHaveBeenLastCalledWith(30_000 / 200_000);
  });

  it("ignores seek when audioDuration is 0", () => {
    useAppStore.setState({ audioDuration: 0 });
    dispatchKeydown(createKeydownEvent("ArrowRight").event);
    expect(mockWaveSurfer.seekTo).not.toHaveBeenCalled();
  });
});
