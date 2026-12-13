// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type WaveSurfer from "wavesurfer.js";

const mockStorage = vi.hoisted(() => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    get length() {
      return map.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  return map;
});

import { useAppStore } from "../../store/appStore";
import useAudioPlayerHotkeys from "./useAudioPlayerHotkeys";

function AudioHotkeysHarness() {
  useAudioPlayerHotkeys();
  return null;
}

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

function dispatchKeydown(
  key: string,
  overrides: Partial<
    Pick<KeyboardEvent, "repeat" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
  > = {},
) {
  const event = new KeyboardEvent("keydown", {
    key,
    code: key === " " ? "Space" : key,
    bubbles: true,
    cancelable: true,
    ...overrides,
  });
  act(() => {
    document.dispatchEvent(event);
  });
  return event;
}

describe("useAudioPlayerHotkeys", () => {
  let mockWaveSurfer: ReturnType<typeof createMockWaveSurfer>;
  let mountEl: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockStorage.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    mockWaveSurfer = createMockWaveSurfer();
    useAppStore.setState({
      audioIsPlaying: false,
      audioCurrentTimeMs: 60_000,
      audioDuration: 200_000,
      waveSurfer: mockWaveSurfer as unknown as WaveSurfer,
    });

    mountEl = document.createElement("div");
    document.body.appendChild(mountEl);
    root = createRoot(mountEl);
    act(() => {
      root.render(createElement(AudioHotkeysHarness));
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    mountEl.remove();
  });

  it("toggles play -> pause -> play cleanly on Spacebar without double-triggering", async () => {
    const first = dispatchKeydown(" ");
    await Promise.resolve();
    await Promise.resolve();

    expect(first.defaultPrevented).toBe(true);
    expect(mockWaveSurfer.play).toHaveBeenCalledTimes(1);
    expect(mockWaveSurfer.pause).not.toHaveBeenCalled();
    expect(useAppStore.getState().audioIsPlaying).toBe(true);

    const second = dispatchKeydown(" ");
    await Promise.resolve();

    expect(second.defaultPrevented).toBe(true);
    expect(mockWaveSurfer.play).toHaveBeenCalledTimes(1);
    expect(mockWaveSurfer.pause).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().audioIsPlaying).toBe(false);

    const third = dispatchKeydown(" ");
    await Promise.resolve();
    await Promise.resolve();

    expect(third.defaultPrevented).toBe(true);
    expect(mockWaveSurfer.play).toHaveBeenCalledTimes(2);
    expect(mockWaveSurfer.pause).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().audioIsPlaying).toBe(true);
  });

  it("ignores repeated Spacebar keydown events while key is held", async () => {
    dispatchKeydown(" ");
    await Promise.resolve();
    await Promise.resolve();
    expect(useAppStore.getState().audioIsPlaying).toBe(true);

    dispatchKeydown(" ", { repeat: true });
    await Promise.resolve();

    expect(mockWaveSurfer.pause).not.toHaveBeenCalled();
    expect(useAppStore.getState().audioIsPlaying).toBe(true);
  });

  it("does not flip back to playing if paused while waveSurfer.play() is still resolving", async () => {
    mockWaveSurfer.deferNextPlay();

    dispatchKeydown(" ");
    useAppStore.getState().audioPause();
    mockWaveSurfer.resolveDeferredPlay();
    await Promise.resolve();
    await Promise.resolve();

    expect(useAppStore.getState().audioIsPlaying).toBe(false);
  });

  it("seeks once per ArrowLeft / ArrowRight / mod+Arrow key press", () => {
    dispatchKeydown("ArrowRight");
    expect(mockWaveSurfer.seekTo).toHaveBeenCalledTimes(1);
    expect(mockWaveSurfer.seekTo).toHaveBeenLastCalledWith(70_000 / 200_000);

    dispatchKeydown("ArrowLeft");
    expect(mockWaveSurfer.seekTo).toHaveBeenCalledTimes(2);
    expect(mockWaveSurfer.seekTo).toHaveBeenLastCalledWith(50_000 / 200_000);

    dispatchKeydown("ArrowRight", { ctrlKey: true });
    expect(mockWaveSurfer.seekTo).toHaveBeenCalledTimes(3);
    expect(mockWaveSurfer.seekTo).toHaveBeenLastCalledWith(90_000 / 200_000);

    dispatchKeydown("ArrowLeft", { ctrlKey: true });
    expect(mockWaveSurfer.seekTo).toHaveBeenCalledTimes(4);
    expect(mockWaveSurfer.seekTo).toHaveBeenLastCalledWith(30_000 / 200_000);
  });

  it("ignores seek when audioDuration is 0", () => {
    useAppStore.setState({ audioDuration: 0 });
    dispatchKeydown("ArrowRight");
    expect(mockWaveSurfer.seekTo).not.toHaveBeenCalled();
  });
});
