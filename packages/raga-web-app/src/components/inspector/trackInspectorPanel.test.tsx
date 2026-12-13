// @vitest-environment happy-dom
import type { LibrarySnapshot } from "@adahiya/raga-types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { generateMockNativeLibrary } from "../../common/mockNativeLibrary";
import { useAppStore } from "../../store/appStore";
import { TrackInspectorPanel } from "./trackInspectorPanel";

const mockStorage = vi.hoisted(() => {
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
    },
    configurable: true,
    writable: true,
  });
  return map;
});

describe("TrackInspectorPanel", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockStorage.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    const seed = generateMockNativeLibrary();
    const snapshot: LibrarySnapshot = { epoch: "test-ep", revision: 1, ...seed };
    useAppStore.getState().applyLibrarySnapshot(snapshot);
    useAppStore.getState().setSelectedTrackId(1);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    useAppStore.getState().setInspectorOpen(false);
  });

  it("stays collapsed by default and renders artwork, metadata, and playlist pills when opened", () => {
    act(() => {
      root.render(<TrackInspectorPanel />);
    });
    expect(container.querySelector('aside[aria-label="Track Inspector"]')).toBeNull();

    act(() => {
      useAppStore.getState().setInspectorOpen(true);
    });
    const aside = container.querySelector('aside[aria-label="Track Inspector"]');
    expect(aside).not.toBeNull();
    expect(aside?.textContent).toContain("Track Inspector");
    expect(aside?.textContent).toContain("Warmup Grooves");
    expect(aside?.querySelector("img")).not.toBeNull();
  });
});
