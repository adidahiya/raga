// @vitest-environment happy-dom
import { type LibrarySnapshot, UtilityRpcChannel } from "@adahiya/raga-types";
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
    useAppStore.getState().setInspectedTrackIds([1]);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    useAppStore.getState().setInspectorOpen(false);
    useAppStore.getState().setInspectedTrackIds([]);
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

  it("multi-select save of one field sends only that field in the patch", async () => {
    const mockRequest = vi.fn().mockResolvedValue({ errors: [] });
    (window as unknown as { api: Record<string, unknown> }).api = {
      platform: "web",
      request: mockRequest,
    };

    act(() => {
      useAppStore.getState().setInspectorOpen(true);
      root.render(<TrackInspectorPanel selectedTrackIds={[1, 2]} />);
    });

    const genreInput = container.querySelector<HTMLInputElement>('input[aria-label="Genre"]');
    expect(genreInput).not.toBeNull();
    act(() => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      descriptor?.set?.call(genreInput, "Minimal Techno");
      genreInput?.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const form = container.querySelector("form");
    expect(form).not.toBeNull();
    await act(async () => {
      form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(mockRequest).toHaveBeenCalledWith(UtilityRpcChannel.TRACKS_UPDATE_TAGS, {
      trackIds: [1, 2],
      patch: { genre: "Minimal Techno" },
    });
  });

  it("reflects inspectedTrackIds independently of Now Playing and shows fanned art with & N more badge", () => {
    act(() => {
      useAppStore.getState().setInspectorOpen(true);
      useAppStore.getState().setSelectedTrackId(1);
      useAppStore.getState().setInspectedTrackIds([]);
      root.render(<TrackInspectorPanel />);
    });

    // Empty table selection shows empty state, not Now Playing track #1
    expect(container.textContent).toContain("Select one or more tracks in the table");

    // Multi-select 5 tracks shows 3 fanned cards, "& 2 more" badge, and "Multiple values" placeholder
    act(() => {
      useAppStore.getState().setInspectedTrackIds([1, 2, 3, 4, 5]);
    });
    expect(container.textContent).toContain("Editing 5 Tracks");
    expect(container.querySelector('[data-testid="batch-selection-badge"]')?.textContent).toBe(
      "5 tracks selected",
    );
    expect(container.querySelector('[data-testid="batch-artwork-more-badge"]')?.textContent).toBe(
      "& 2 more",
    );
    const titleInput = container.querySelector<HTMLInputElement>('input[aria-label="Title"]');
    expect(titleInput?.placeholder).toBe("Multiple values");
  });

  it("supports batch Replace Art across all selected tracks", async () => {
    const mockRequest = vi.fn().mockResolvedValue({ artworkHash: "new-hash-123" });
    (window as unknown as { api: Record<string, unknown> }).api = {
      platform: "web",
      request: mockRequest,
    };

    act(() => {
      useAppStore.getState().setInspectorOpen(true);
      useAppStore.getState().setInspectedTrackIds([1, 2, 3]);
      root.render(<TrackInspectorPanel />);
    });

    const replaceBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Replace Artwork"]',
    );
    expect(replaceBtn).not.toBeNull();
    expect(replaceBtn?.textContent).toContain("Replace Art (3 tracks)");

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();

    const fakeImage = new File([new Uint8Array([1, 2, 3, 4])], "cover.jpg", {
      type: "image/jpeg",
    });
    Object.defineProperty(fileInput, "files", {
      value: [fakeImage],
      configurable: true,
    });

    await act(async () => {
      fileInput?.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(mockRequest).toHaveBeenCalledTimes(3);
    expect(mockRequest).toHaveBeenNthCalledWith(
      1,
      UtilityRpcChannel.TRACKS_REPLACE_ARTWORK,
      expect.objectContaining({ trackId: 1, mimeType: "image/jpeg" }),
    );
    expect(mockRequest).toHaveBeenNthCalledWith(
      2,
      UtilityRpcChannel.TRACKS_REPLACE_ARTWORK,
      expect.objectContaining({ trackId: 2, mimeType: "image/jpeg" }),
    );
    expect(mockRequest).toHaveBeenNthCalledWith(
      3,
      UtilityRpcChannel.TRACKS_REPLACE_ARTWORK,
      expect.objectContaining({ trackId: 3, mimeType: "image/jpeg" }),
    );
  });

  it("preserves unsaved dirty edits when tracksById updates in the background", () => {
    act(() => {
      useAppStore.getState().setInspectorOpen(true);
      useAppStore.getState().setInspectedTrackIds([1]);
      root.render(<TrackInspectorPanel />);
    });

    const genreInput = container.querySelector<HTMLInputElement>('input[aria-label="Genre"]');
    expect(genreInput).not.toBeNull();
    act(() => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      descriptor?.set?.call(genreInput, "Unsaved Custom Genre");
      genreInput?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(genreInput?.value).toBe("Unsaved Custom Genre");

    // Simulate a background delta updating another track (or another field on track 1)
    act(() => {
      useAppStore.setState((state) => ({
        tracksById: {
          ...state.tracksById,
          1: { ...state.tracksById[1], bpm: 132 },
        },
      }));
    });

    const genreInputAfter = container.querySelector<HTMLInputElement>('input[aria-label="Genre"]');
    const bpmInputAfter = container.querySelector<HTMLInputElement>('input[aria-label="BPM"]');
    expect(genreInputAfter?.value).toBe("Unsaved Custom Genre");
    expect(bpmInputAfter?.value).toBe("132");
  });

  it("requests full-resolution artwork URLs for multi-select fanned cards in desktop mode", () => {
    const prevApi = (window as unknown as { api?: unknown }).api;
    (window as unknown as { api: Record<string, unknown> }).api = {
      platform: "darwin",
    };

    try {
      act(() => {
        useAppStore.getState().setInspectorOpen(true);
        useAppStore.getState().setInspectedTrackIds([1, 2, 3]);
        root.render(<TrackInspectorPanel />);
      });

      const imgs = Array.from(container.querySelectorAll<HTMLImageElement>("img"));
      expect(imgs.length).toBe(3);
      for (const img of imgs) {
        expect(img.src).toContain("?size=full");
      }
    } finally {
      (window as unknown as { api?: unknown }).api = prevApi;
    }
  });
});
