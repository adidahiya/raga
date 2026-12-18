// @vitest-environment happy-dom
import { TooltipProvider } from "@adahiya/raga-design-system";
import type { SwinsianTrackDefinition } from "@adahiya/raga-types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type WaveSurfer from "wavesurfer.js";

import { appStore } from "../../store/appStore";
import { createEmptyAnalysisQueue } from "../../store/slices/audioAnalyzerSlice";
import { TrackTempoControl } from "./trackTempoControl";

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

function makeTrack(id: number, bpm?: number): SwinsianTrackDefinition {
  return {
    "Track ID": id,
    "Persistent ID": `PID-${id.toString()}`,
    Name: `Track ${id.toString()}`,
    Artist: "Test Artist",
    Album: "Test Album",
    Genre: "House",
    Size: 10_000_000,
    "Total Time": 240_000,
    "Bit Rate": 320,
    "Sample Rate": 44_100,
    Rating: 80,
    "Track Type": "File",
    Location: `file:///music/${id.toString()}.mp3`,
    ...(bpm !== undefined ? { BPM: bpm } : {}),
  };
}

describe("TrackTempoControl", () => {
  let container: HTMLDivElement;
  let root: Root;
  let setPlaybackRateMock: ReturnType<typeof vi.fn>;
  let originalEnqueue: typeof appStore.getState extends () => infer S
    ? S extends { enqueueTracksForAnalysis: infer F }
      ? F
      : never
    : never;

  beforeEach(() => {
    mockStorage.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    setPlaybackRateMock = vi.fn();
    originalEnqueue = appStore.getState().enqueueTracksForAnalysis;

    appStore.setState({
      audioPlaybackRate: 1,
      audioFilesServerStatus: "started",
      analysisQueue: createEmptyAnalysisQueue(),
      waveSurfer: { setPlaybackRate: setPlaybackRateMock } as unknown as WaveSurfer,
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    appStore.setState({
      audioPlaybackRate: 1,
      audioFilesServerStatus: "stopped",
      analysisQueue: createEmptyAnalysisQueue(),
      waveSurfer: undefined,
      enqueueTracksForAnalysis: originalEnqueue,
    });
  });

  function renderControl(trackDef: SwinsianTrackDefinition | undefined) {
    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTempoControl trackDef={trackDef} />
        </TooltipProvider>,
      );
    });
  }

  it("renders nothing when no track is loaded", () => {
    renderControl(undefined);
    expect(container.innerHTML).toBe("");
  });

  it("renders unanalyzed pill and triggers BPM analysis on click", () => {
    const enqueueMock = vi.fn();
    appStore.setState({ enqueueTracksForAnalysis: enqueueMock });

    const unanalyzedTrack = makeTrack(42);
    renderControl(unanalyzedTrack);

    const pill = container.querySelector<HTMLButtonElement>('[data-testid="bpm-analyze-pill"]');
    expect(pill).not.toBeNull();
    expect(pill?.disabled).toBe(false);
    expect(pill?.textContent).toContain("— BPM");
    expect(pill?.textContent).toContain("Analyze");

    act(() => {
      pill?.click();
    });

    expect(enqueueMock).toHaveBeenCalledWith([42]);
  });

  it("disables unanalyzed pill when audio files server is not started", () => {
    appStore.setState({ audioFilesServerStatus: "stopped" });
    renderControl(makeTrack(42));

    const pill = container.querySelector<HTMLButtonElement>('[data-testid="bpm-analyze-pill"]');
    expect(pill?.disabled).toBe(true);
  });

  it("shows analyzing and queued states for unanalyzed tracks", () => {
    const track = makeTrack(42);

    appStore.setState({
      analysisQueue: {
        ...createEmptyAnalysisQueue(),
        currentTrackId: 42,
        totalCount: 1,
      },
    });
    renderControl(track);

    const analyzingPill = container.querySelector<HTMLButtonElement>(
      '[data-testid="bpm-analyze-pill"]',
    );
    expect(analyzingPill?.disabled).toBe(true);
    expect(analyzingPill?.textContent).toContain("Analyzing");

    act(() => {
      appStore.setState({
        analysisQueue: {
          ...createEmptyAnalysisQueue(),
          currentTrackId: 99,
          pendingTrackIds: [42],
          totalCount: 2,
        },
      });
    });

    expect(analyzingPill?.disabled).toBe(true);
    expect(analyzingPill?.textContent).toContain("Queued");
  });

  it("renders analyzed pill at 0% without delta badge and highlights pill when pitch is shifted", () => {
    const track = makeTrack(1, 124);
    renderControl(track);

    const trigger = container.querySelector<HTMLButtonElement>('[data-testid="bpm-pill-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute("data-adjusted")).toBe("false");
    expect(container.querySelector('[data-testid="bpm-pill-value"]')?.textContent).toBe("124.0");
    expect(container.querySelector('[data-testid="bpm-pill-delta"]')).toBeNull();

    // Shift pitch up +2.4%
    act(() => {
      appStore.setState({ audioPlaybackRate: 1.024 });
    });

    expect(trigger?.getAttribute("data-adjusted")).toBe("true");
    expect(container.querySelector('[data-testid="bpm-pill-value"]')?.textContent).toBe("127.0");
    expect(container.querySelector('[data-testid="bpm-pill-delta"]')?.textContent).toBe("+2.4%");

    // Shift pitch down -1.5%
    act(() => {
      appStore.setState({ audioPlaybackRate: 0.985 });
    });

    expect(trigger?.getAttribute("data-adjusted")).toBe("true");
    expect(container.querySelector('[data-testid="bpm-pill-value"]')?.textContent).toBe("122.1");
    expect(container.querySelector('[data-testid="bpm-pill-delta"]')?.textContent).toBe("-1.5%");
  });

  it("opens anchored tempo popover with slider, fine nudge buttons, Reset 0%, and Re-analyze", () => {
    const enqueueMock = vi.fn();
    appStore.setState({ enqueueTracksForAnalysis: enqueueMock });

    const track = makeTrack(10, 120);
    renderControl(track);

    const trigger = container.querySelector<HTMLButtonElement>('[data-testid="bpm-pill-trigger"]');
    act(() => {
      trigger?.click();
    });

    const popover = document.body.querySelector('[data-testid="tempo-popover-content"]');
    expect(popover).not.toBeNull();
    expect(popover?.querySelector('[data-testid="tempo-popover-adjusted-bpm"]')?.textContent).toBe(
      "120.0",
    );
    expect(popover?.querySelector('[data-testid="tempo-popover-original-bpm"]')?.textContent).toBe(
      "Orig 120.0",
    );
    expect(popover?.querySelector('[data-testid="tempo-popover-delta"]')?.textContent).toBe("0.0%");

    const resetBtn = Array.from(popover?.querySelectorAll("button") ?? []).find(
      (btn) => btn.textContent.trim() === "Reset 0%",
    );
    expect(resetBtn).toBeDefined();
    expect(resetBtn?.disabled).toBe(true);

    // Fine nudge +0.5%
    const plusHalfBtn = popover?.querySelector<HTMLButtonElement>(
      'button[aria-label="Nudge tempo +0.5%"]',
    );
    act(() => {
      plusHalfBtn?.click();
    });

    expect(appStore.getState().audioPlaybackRate).toBeCloseTo(1.005, 4);
    expect(setPlaybackRateMock).toHaveBeenLastCalledWith(1.005);
    expect(popover?.querySelector('[data-testid="tempo-popover-adjusted-bpm"]')?.textContent).toBe(
      "120.6",
    );
    expect(popover?.querySelector('[data-testid="tempo-popover-delta"]')?.textContent).toBe(
      "+0.5%",
    );
    expect(resetBtn?.disabled).toBe(false);

    // Fine nudge -0.1%
    const minusTenthBtn = popover?.querySelector<HTMLButtonElement>(
      'button[aria-label="Nudge tempo -0.1%"]',
    );
    act(() => {
      minusTenthBtn?.click();
    });

    expect(appStore.getState().audioPlaybackRate).toBeCloseTo(1.004, 4);
    expect(popover?.querySelector('[data-testid="tempo-popover-delta"]')?.textContent).toBe(
      "+0.4%",
    );

    // Slider keyboard interaction (ArrowRight increases by step 0.1%)
    const sliderThumb = popover?.querySelector<HTMLElement>(
      '[aria-label="Tempo adjustment"] [role="slider"]',
    );
    expect(sliderThumb).not.toBeNull();
    act(() => {
      sliderThumb?.focus();
      sliderThumb?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    expect(appStore.getState().audioPlaybackRate).toBeCloseTo(1.005, 4);

    // Reset 0%
    act(() => {
      resetBtn?.click();
    });
    expect(appStore.getState().audioPlaybackRate).toBe(1);
    expect(setPlaybackRateMock).toHaveBeenLastCalledWith(1);
    expect(resetBtn?.disabled).toBe(true);
    expect(popover?.querySelector('[data-testid="tempo-popover-delta"]')?.textContent).toBe("0.0%");

    // Re-analyze triggers forced enqueue
    const reanalyzeBtn = Array.from(popover?.querySelectorAll("button") ?? []).find((btn) =>
      btn.textContent.includes("Re-analyze"),
    );
    expect(reanalyzeBtn).toBeDefined();
    act(() => {
      reanalyzeBtn?.click();
    });
    expect(enqueueMock).toHaveBeenCalledWith([10], { force: true });
  });

  it("clamps nudge buttons at -10% and +10% bounds", () => {
    const track = makeTrack(10, 120);
    appStore.setState({ audioPlaybackRate: 1.098 });
    renderControl(track);

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="bpm-pill-trigger"]')?.click();
    });

    const popover = document.body.querySelector('[data-testid="tempo-popover-content"]');
    const plusHalfBtn = popover?.querySelector<HTMLButtonElement>(
      'button[aria-label="Nudge tempo +0.5%"]',
    );
    act(() => {
      plusHalfBtn?.click();
    });

    expect(appStore.getState().audioPlaybackRate).toBe(1.1);
    expect(plusHalfBtn?.disabled).toBe(true);
  });
});
