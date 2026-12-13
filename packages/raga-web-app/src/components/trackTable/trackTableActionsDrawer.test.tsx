// @vitest-environment happy-dom
import { TooltipProvider } from "@adahiya/raga-design-system";
import type { SwinsianLibraryPlist, SwinsianTrackDefinition } from "@adahiya/raga-types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { appStore } from "../../store/appStore";
import { createEmptyAnalysisQueue } from "../../store/slices/audioAnalyzerSlice";
import { createEmptyGenreFetchQueue } from "../../store/slices/discogsGenreSlice";
import { TrackTableActionsDrawer } from "./trackTableActionsDrawer";

function makeTrack(id: number, artist: string, name: string): SwinsianTrackDefinition {
  return {
    "Track ID": id,
    "Persistent ID": `PID-${id.toString()}`,
    Name: name,
    Artist: artist,
    Album: "Album",
    Genre: "House",
    Size: 10_000_000,
    "Total Time": 240_000,
    "Bit Rate": 320,
    "Sample Rate": 44_100,
    Rating: 80,
    "Track Type": "File",
    Location: `file:///music/${id.toString()}.mp3`,
  };
}

function makeLibrary(tracks: SwinsianTrackDefinition[]): SwinsianLibraryPlist {
  const trackMap: Record<number, SwinsianTrackDefinition> = {};
  for (const track of tracks) {
    trackMap[track["Track ID"]] = track;
  }
  return {
    "Major Version": 1,
    "Minor Version": 1,
    Date: new Date("2026-01-01T00:00:00.000Z"),
    "Application Version": "2.3.0",
    Features: 5,
    "Show Content Ratings": true,
    "Music Folder": "file:///music/",
    "Library Persistent ID": "LIB-1",
    Tracks: trackMap,
    Playlists: [],
  };
}

describe("TrackTableActionsDrawer", () => {
  const originalCancel = appStore.getState().cancelAnalysisQueue;
  const originalCancelGenreFetch = appStore.getState().cancelGenreFetchQueue;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockStorage.clear();
    Object.defineProperty(window, "api", { value: { platform: "darwin" }, configurable: true });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    appStore.setState({
      library: makeLibrary([
        makeTrack(1, "Aphex Twin", "Windowlicker"),
        makeTrack(2, "Boards of Canada", "Roygbiv"),
        makeTrack(3, "Four Tet", "Baby"),
      ]),
      audioFilesServerStatus: "started",
      analyzerStatus: "ready",
      analysisQueue: createEmptyAnalysisQueue(),
      genreFetchQueue: createEmptyGenreFetchQueue(),
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    appStore.setState({
      library: undefined,
      audioFilesServerStatus: "stopped",
      analyzerStatus: "ready",
      analysisQueue: createEmptyAnalysisQueue(),
      genreFetchQueue: createEmptyGenreFetchQueue(),
      cancelAnalysisQueue: originalCancel,
      cancelGenreFetchQueue: originalCancelGenreFetch,
    });
  });

  it("stays hidden when no tracks are selected and both queues are idle", () => {
    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTableActionsDrawer
            selectedTrackIds={[]}
            onClearSelection={vi.fn()}
            onAnalyzeSelected={vi.fn()}
            onFetchGenresSelected={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    expect(container.querySelector('[role="region"][aria-label="Track actions"]')).toBeNull();
  });

  it("shows selection count, clear selection button, Analyze button, and Fetch genres button when tracks are selected", () => {
    const onClearSelection = vi.fn();
    const onAnalyzeSelected = vi.fn();
    const onFetchGenresSelected = vi.fn();

    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTableActionsDrawer
            selectedTrackIds={[1, 2, 3]}
            onClearSelection={onClearSelection}
            onAnalyzeSelected={onAnalyzeSelected}
            onFetchGenresSelected={onFetchGenresSelected}
          />
        </TooltipProvider>,
      );
    });

    const region = container.querySelector('[role="region"][aria-label="Track actions"]');
    expect(region).not.toBeNull();
    expect(region?.textContent).toContain("3 tracks selected");
    expect(region?.textContent).toContain("Analyze");
    expect(region?.textContent).toContain("⇧A");
    expect(region?.textContent).toContain("Fetch genres");
    expect(region?.textContent).toContain("⇧G");

    const clearBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Clear selection"]',
    )!;
    act(() => {
      clearBtn.click();
    });
    expect(onClearSelection).toHaveBeenCalledTimes(1);

    const analyzeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Analyze"),
    )!;
    expect(analyzeBtn.disabled).toBe(false);
    act(() => {
      analyzeBtn.click();
    });
    expect(onAnalyzeSelected).toHaveBeenCalledTimes(1);

    const fetchGenresBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Fetch genres"),
    )!;
    expect(fetchGenresBtn.disabled).toBe(false);
    act(() => {
      fetchGenresBtn.click();
    });
    expect(onFetchGenresSelected).toHaveBeenCalledTimes(1);
  });

  it("disables Analyze and Fetch genres buttons when audio files server is not started", () => {
    appStore.setState({ audioFilesServerStatus: "stopped" });

    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTableActionsDrawer
            selectedTrackIds={[1]}
            onClearSelection={vi.fn()}
            onAnalyzeSelected={vi.fn()}
            onFetchGenresSelected={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    expect(container.textContent).toContain("1 track selected");
    const analyzeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Analyze"),
    )!;
    const fetchGenresBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Fetch genres"),
    )!;
    expect(analyzeBtn.disabled).toBe(true);
    expect(fetchGenresBtn.disabled).toBe(true);
  });

  it("remains visible with live progress, current track info, failed count, and Cancel button while queue runs", () => {
    const cancelSpy = vi.fn();
    appStore.setState({
      analyzerStatus: "busy",
      cancelAnalysisQueue: cancelSpy,
      analysisQueue: {
        pendingTrackIds: [3],
        currentTrackId: 2,
        completedCount: 1,
        failedCount: 1,
        totalCount: 4,
        isCancelling: false,
      },
    });

    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTableActionsDrawer
            selectedTrackIds={[]}
            onClearSelection={vi.fn()}
            onAnalyzeSelected={vi.fn()}
            onFetchGenresSelected={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const region = container.querySelector('[role="region"][aria-label="Track actions"]');
    expect(region).not.toBeNull();
    expect(region?.textContent).toContain("Analyzing 3 of 4 tracks");
    expect(region?.textContent).toContain("2/4");
    expect(region?.textContent).toContain("1 failed");
    expect(region?.textContent).toContain("Boards of Canada \u2013 Roygbiv");

    const progress = container.querySelector('[role="progressbar"]');
    expect(progress).not.toBeNull();
    expect(progress?.getAttribute("aria-valuenow")).toBe("50");

    const cancelBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Cancel analysis queue"]',
    )!;
    act(() => {
      cancelBtn.click();
    });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it("shows live genre fetch queue progress, rate-limited badge, not found/failed counts, and Cancel button", () => {
    const cancelGenreSpy = vi.fn();
    appStore.setState({
      cancelGenreFetchQueue: cancelGenreSpy,
      genreFetchQueue: {
        pendingTrackIds: [3],
        currentTrackId: 2,
        completedCount: 1,
        notFoundCount: 1,
        failedCount: 1,
        totalCount: 6,
        isRateLimited: true,
      },
    });

    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTableActionsDrawer
            selectedTrackIds={[2, 3]}
            onClearSelection={vi.fn()}
            onAnalyzeSelected={vi.fn()}
            onFetchGenresSelected={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const region = container.querySelector('[role="region"][aria-label="Track actions"]');
    expect(region).not.toBeNull();
    expect(region?.textContent).toContain("Fetching genres 4 of 6 tracks");
    expect(region?.textContent).toContain("3/6");
    expect(region?.textContent).toContain("Rate limited");
    expect(region?.textContent).toContain("1 not found");
    expect(region?.textContent).toContain("1 failed");
    expect(region?.textContent).toContain("Boards of Canada \u2013 Roygbiv");

    const progress = container.querySelector('[aria-label="Genre fetch progress"]');
    expect(progress).not.toBeNull();
    expect(progress?.getAttribute("aria-valuenow")).toBe("50");

    const fetchGenresBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Fetch genres"),
    )!;
    expect(fetchGenresBtn.disabled).toBe(true);

    const cancelBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Cancel genre fetch queue"]',
    )!;
    act(() => {
      cancelBtn.click();
    });
    expect(cancelGenreSpy).toHaveBeenCalledTimes(1);
  });

  it("shows Add N to queue when additional unqueued tracks are selected during active analysis", () => {
    appStore.setState({
      analyzerStatus: "busy",
      analysisQueue: {
        pendingTrackIds: [2],
        currentTrackId: 1,
        completedCount: 0,
        failedCount: 0,
        totalCount: 2,
        isCancelling: false,
      },
    });

    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTableActionsDrawer
            selectedTrackIds={[1, 3]}
            onClearSelection={vi.fn()}
            onAnalyzeSelected={vi.fn()}
            onFetchGenresSelected={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    expect(container.textContent).toContain("Add 1 to queue");

    // When all selected tracks are already queued/analyzing, Analyze button is disabled
    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTableActionsDrawer
            selectedTrackIds={[1, 2]}
            onClearSelection={vi.fn()}
            onAnalyzeSelected={vi.fn()}
            onFetchGenresSelected={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const analyzeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Analyze"),
    )!;
    expect(analyzeBtn.disabled).toBe(true);
  });
});
