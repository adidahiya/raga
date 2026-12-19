// @vitest-environment happy-dom
import { TooltipProvider } from "@adahiya/raga-design-system";
import {
  type NativePlaylist,
  type SwinsianLibraryPlist,
  type SwinsianTrackDefinition,
  UtilityRpcChannel,
} from "@adahiya/raga-types";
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

function makeManualPlaylist(
  id: number,
  name: string,
  trackIds: number[],
  sortOrder = id,
): NativePlaylist {
  return {
    id,
    persistentId: `PL-${id.toString()}`,
    name,
    kind: "manual",
    origin: "raga",
    description: "",
    parentId: null,
    sortOrder,
    smartRules: undefined,
    trackIds,
  };
}

function openRadixDropdown(trigger: HTMLElement): void {
  act(() => {
    trigger.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        ctrlKey: false,
      }),
    );
  });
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
      nativeLibraryStatus: "idle",
      selectedCollectionId: "virtual:all",
      playlistsById: {},
      isInspectorOpen: false,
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
      nativeLibraryStatus: "idle",
      selectedCollectionId: "virtual:all",
      playlistsById: {},
      isInspectorOpen: false,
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
    expect(region?.textContent).toContain("3 selected");
    expect(region?.textContent).toContain("Analyze");
    expect(region?.textContent).toContain("⇧A");
    expect(region?.textContent).toContain("Genres");
    expect(region?.textContent).toContain("⇧G");

    // Theme-aware bottom gradient fade underlay renders behind the floating pill
    const gradient = container.querySelector('[data-testid="track-table-actions-gradient"]');
    expect(gradient).not.toBeNull();
    expect(gradient?.getAttribute("aria-hidden")).toBe("true");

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
      b.textContent.includes("Genres"),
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

    expect(container.textContent).toContain("1 selected");
    const analyzeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Analyze"),
    )!;
    const fetchGenresBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Genres"),
    )!;
    expect(analyzeBtn.disabled).toBe(true);
    expect(fetchGenresBtn.disabled).toBe(true);
  });

  it("renders Radix + Playlist dropdown instead of a native select and adds selected tracks to the chosen playlist", async () => {
    const requestMock = vi.fn().mockResolvedValue({});
    Object.defineProperty(window, "api", {
      value: { platform: "darwin", request: requestMock },
      configurable: true,
    });

    appStore.setState({
      nativeLibraryStatus: "ready",
      selectedCollectionId: "virtual:all",
      playlistsById: {
        10: makeManualPlaylist(10, "Warmup Grooves", [1], 1),
        11: makeManualPlaylist(11, "Peak Hour", [2], 2),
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

    // No raw native <select> element should exist
    expect(container.querySelector("select")).toBeNull();

    // Reorder controls should not render outside a manual playlist
    expect(container.querySelector('[data-testid="playlist-reorder-group"]')).toBeNull();

    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="add-to-playlist-trigger"]',
    )!;
    expect(trigger).not.toBeNull();
    expect(trigger.textContent).toContain("Playlist");

    openRadixDropdown(trigger);

    const menu = document.body.querySelector('[data-testid="add-to-playlist-menu"]');
    expect(menu).not.toBeNull();
    const items = Array.from(menu!.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items.map((el) => el.textContent)).toEqual(["Warmup Grooves", "Peak Hour"]);

    await act(async () => {
      items[1].click();
      await Promise.resolve();
    });

    expect(requestMock).toHaveBeenCalledWith(UtilityRpcChannel.PLAYLISTS_ADD_TRACKS, {
      playlistId: 11,
      trackIds: [1, 3],
    });
  });

  it("renders fused segmented ↑ | ↓ playlist reorder controls with accessible labels and boundary states in manual playlists", async () => {
    const requestMock = vi.fn().mockResolvedValue({});
    Object.defineProperty(window, "api", {
      value: { platform: "darwin", request: requestMock },
      configurable: true,
    });

    appStore.setState({
      nativeLibraryStatus: "ready",
      selectedCollectionId: "playlist:10",
      playlistsById: {
        10: makeManualPlaylist(10, "Warmup Grooves", [1, 2, 3], 1),
      },
    });

    // First track selected: up is disabled, down is enabled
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

    const group = container.querySelector('[role="group"][aria-label="Reorder in playlist"]');
    expect(group).not.toBeNull();

    const upBtn = group!.querySelector<HTMLButtonElement>(
      'button[aria-label="Move up in playlist"]',
    )!;
    const downBtn = group!.querySelector<HTMLButtonElement>(
      'button[aria-label="Move down in playlist"]',
    )!;
    expect(upBtn.disabled).toBe(true);
    expect(downBtn.disabled).toBe(false);

    await act(async () => {
      downBtn.click();
      await Promise.resolve();
    });
    expect(requestMock).toHaveBeenCalledWith(UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS, {
      playlistId: 10,
      trackIds: [2, 1, 3],
    });

    // Last track selected: up is enabled, down is disabled
    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTableActionsDrawer
            selectedTrackIds={[3]}
            onClearSelection={vi.fn()}
            onAnalyzeSelected={vi.fn()}
            onFetchGenresSelected={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    expect(upBtn.disabled).toBe(false);
    expect(downBtn.disabled).toBe(true);

    await act(async () => {
      upBtn.click();
      await Promise.resolve();
    });
    expect(requestMock).toHaveBeenCalledWith(UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS, {
      playlistId: 10,
      trackIds: [1, 3, 2],
    });
  });

  it("houses destructive remove actions inside the compact ⋯ overflow menu", async () => {
    const requestMock = vi.fn().mockResolvedValue({});
    const onClearSelection = vi.fn();
    Object.defineProperty(window, "api", {
      value: { platform: "darwin", request: requestMock },
      configurable: true,
    });

    appStore.setState({
      nativeLibraryStatus: "ready",
      selectedCollectionId: "playlist:10",
      playlistsById: {
        10: makeManualPlaylist(10, "Warmup Grooves", [1, 2, 3], 1),
      },
    });

    act(() => {
      root.render(
        <TooltipProvider>
          <TrackTableActionsDrawer
            selectedTrackIds={[2]}
            onClearSelection={onClearSelection}
            onAnalyzeSelected={vi.fn()}
            onFetchGenresSelected={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    // Destructive actions must not appear as top-level buttons in the action row
    const topLevelButtons = Array.from(container.querySelectorAll("button")).map((b) =>
      b.textContent.trim(),
    );
    expect(topLevelButtons).not.toContain("Remove from Playlist");
    expect(topLevelButtons).not.toContain("Remove");

    const overflowTrigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="track-actions-overflow-trigger"]',
    )!;
    expect(overflowTrigger).not.toBeNull();
    expect(overflowTrigger.getAttribute("aria-label")).toBe("More track actions");

    openRadixDropdown(overflowTrigger);

    const overflowMenu = document.body.querySelector(
      '[data-testid="track-actions-overflow-menu"]',
    )!;
    expect(overflowMenu).not.toBeNull();

    const menuItems = Array.from(overflowMenu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(menuItems.map((el) => el.textContent)).toEqual([
      "Remove from Playlist",
      "Remove from Library",
    ]);
    expect(menuItems[0].className).toContain("text-danger");
    expect(menuItems[1].className).toContain("text-danger");

    await act(async () => {
      menuItems[0].click();
      await Promise.resolve();
    });

    expect(requestMock).toHaveBeenCalledWith(UtilityRpcChannel.PLAYLISTS_REMOVE_TRACKS, {
      playlistId: 10,
      trackIds: [2],
    });
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it("stacks active queue progress strip directly above the floating command pill", () => {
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
            selectedTrackIds={[1]}
            onClearSelection={vi.fn()}
            onAnalyzeSelected={vi.fn()}
            onFetchGenresSelected={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const stack = container.querySelector('[data-testid="track-table-actions-stack"]')!;
    const queueStrip = container.querySelector('[data-testid="analysis-queue-strip"]')!;
    const commandPill = container.querySelector('[data-testid="track-table-actions-pill"]')!;
    expect(stack).not.toBeNull();
    expect(queueStrip).not.toBeNull();
    expect(commandPill).not.toBeNull();

    // Queue strip must precede the floating command pill in DOM order
    expect(
      queueStrip.compareDocumentPosition(commandPill) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    expect(queueStrip.textContent).toContain("Analyzing 3 of 4 tracks");
    expect(queueStrip.textContent).toContain("2/4");
    expect(queueStrip.textContent).toContain("1 failed");
    expect(queueStrip.textContent).toContain("Boards of Canada \u2013 Roygbiv");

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
      b.textContent.includes("Genres"),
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

    expect(container.textContent).toContain("Add 1");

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
