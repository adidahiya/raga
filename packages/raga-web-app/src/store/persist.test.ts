import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppStore } from "./appStore";
import { partialize, storage } from "./persist";

describe("persist storage rehydration", () => {
  const backingStore = new Map<string, string>();

  beforeEach(() => {
    backingStore.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => backingStore.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backingStore.set(key, value);
      },
      removeItem: (key: string) => {
        backingStore.delete(key);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hydrates cleanly when older localStorage data includes deprecated fontWeight", async () => {
    backingStore.set(
      "raga-appStore",
      JSON.stringify({
        state: {
          fontWeight: "light",
          userThemePreference: "dark",
          previouslyUsedLibraries: [{ filePath: "/music/library.xml", lastUsed: "2025-01-01" }],
        },
      }),
    );

    const hydrated = await storage.getItem("raga-appStore");
    expect(hydrated).not.toBeNull();

    const state = hydrated!.state as unknown as Record<string, unknown>;
    expect(state.userThemePreference).toBe("dark");
    expect(state.previouslyUsedLibraries).toBeInstanceOf(Set);
    expect((state.previouslyUsedLibraries as Set<unknown>).size).toBe(1);
    expect("fontWeight" in state).toBe(false);
  });

  it("persists and rehydrates track table hidden columns and custom column widths", async () => {
    const partial = partialize({
      trackTableHiddenColumns: ["bpm", "source"],
      trackTableColumnWidths: { name: 320, genre: 180 },
      previouslyUsedLibraries: new Set(),
    } as unknown as AppStore);

    await storage.setItem("raga-appStore", {
      state: partial,
      version: 0,
    });

    const hydrated = await storage.getItem("raga-appStore");
    expect(hydrated).not.toBeNull();
    expect(hydrated!.state.trackTableHiddenColumns).toEqual(["bpm", "source"]);
    expect(hydrated!.state.trackTableColumnWidths).toEqual({ name: 320, genre: 180 });
  });
});
