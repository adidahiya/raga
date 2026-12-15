import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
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
    },
    configurable: true,
    writable: true,
  });
});

import { generateMockNativeLibrary } from "../../common/mockNativeLibrary";
import { generateMockWantlistSeed } from "../../common/mockWantlist";
import { useAppStore } from "../appStore";

describe("wantlistSlice", () => {
  afterEach(() => {
    useAppStore.setState({
      wantlistStatus: "idle",
      wantlistItemsById: {},
      baselineSkippedCount: 0,
      wantlistSources: [],
      wantlistMatchCandidates: [],
      wantlistMatchCandidateCounts: { highCount: 0, possibleCount: 0, totalCount: 0 },
      wantlistActiveTab: "to_acquire",
      wantlistSearchQuery: "",
      wantlistCloudFilter: "all",
      selectedWantlistItemIds: [],
      wantlistMusicNotRunningNotice: false,
    });
  });

  it("applies Wantlist snapshot and summarizes high vs possible match counts", () => {
    const lib = generateMockNativeLibrary();
    const seed = generateMockWantlistSeed(lib.tracks);

    useAppStore.getState().applyWantlistSnapshot({
      items: seed.items,
      baselineSkippedCount: seed.baselineSkippedCount,
      sources: seed.sources,
      matchCandidates: seed.initialCandidates,
      settings: seed.settings,
      syncStatus: seed.syncStatus,
    });

    const state = useAppStore.getState();
    expect(state.wantlistStatus).toBe("ready");
    expect(Object.keys(state.wantlistItemsById)).toHaveLength(seed.items.length);
    expect(state.baselineSkippedCount).toBe(12);
    expect(state.wantlistMatchCandidateCounts).toEqual({
      highCount: 2,
      possibleCount: 1,
      totalCount: 3,
    });
  });

  it("toggles multi-selection and clears selection when switching tabs", () => {
    const store = useAppStore.getState();
    store.toggleWantlistSelection(101);
    store.toggleWantlistSelection(102);
    expect(useAppStore.getState().selectedWantlistItemIds).toEqual([101, 102]);

    store.toggleWantlistSelection(101);
    expect(useAppStore.getState().selectedWantlistItemIds).toEqual([102]);

    store.setWantlistActiveTab("acquired");
    expect(useAppStore.getState().wantlistActiveTab).toBe("acquired");
    expect(useAppStore.getState().selectedWantlistItemIds).toEqual([]);
  });
});
