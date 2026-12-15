// @vitest-environment happy-dom

import {
  MainInvokeChannel,
  ServerEventChannel,
  UtilityRpcChannel,
  type WantlistStateUpdatedPayload,
} from "@adahiya/raga-types";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { useAppStore } from "../../store/appStore";
import { webApi } from "../../webApi";
import WantlistView from "./index";

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  if (descriptor?.set !== undefined) {
    descriptor.set.call(input, value);
  } else {
    input.value = value;
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

describe("WantlistView", () => {
  let container: HTMLDivElement;
  let root: Root;
  let writeTextMock: ReturnType<typeof vi.fn>;
  let openMock: ReturnType<typeof vi.fn>;
  let unsubPush: (() => void) | undefined;

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(window, "api", {
      value: webApi,
      writable: true,
      configurable: true,
    });
    const onWantlistState = (_e: unknown, payload: WantlistStateUpdatedPayload) => {
      useAppStore.getState().applyWantlistStateUpdate(payload);
    };
    window.api.handle(ServerEventChannel.WANTLIST_STATE_UPDATED, onWantlistState);
    unsubPush = () => {
      window.api.removeHandler(ServerEventChannel.WANTLIST_STATE_UPDATED, onWantlistState);
    };
    writeTextMock = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      writable: true,
      configurable: true,
    });
    openMock = vi.fn();
    Object.defineProperty(window, "open", {
      value: openMock,
      writable: true,
      configurable: true,
    });
    await act(async () => {
      await useAppStore.getState().loadWantlistSnapshot();
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    unsubPush?.();
    vi.restoreAllMocks();
    act(() => {
      root.unmount();
    });
    container.remove();
    useAppStore.setState({
      wantlistActiveTab: "to_acquire",
      wantlistSearchQuery: "",
      wantlistCloudFilter: "all",
      selectedWantlistItemIds: [],
    });
  });

  it("handles Bandcamp search, Nicotine+ copy, Play in Music, Not a Match rejection, and Confirm All Exact", async () => {
    const invokeMainSpy = vi.spyOn(webApi, "invokeMain");
    const requestSpy = vi.spyOn(webApi, "request");

    act(() => {
      root.render(<WantlistView />);
    });

    expect(container.textContent).toContain("Ready to Confirm (3 matches found in library)");
    expect(container.textContent).toContain("Confirm All Exact (2)");
    expect(container.textContent).toContain("Unfavorited in Music");

    // 1. Copy cleaned query for Nicotine+
    const copyBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label*="Copy M04A"][aria-label*="Nicotine+"]',
    );
    expect(copyBtn).not.toBeNull();
    act(() => {
      copyBtn?.click();
    });
    expect(writeTextMock).toHaveBeenCalledWith("Maurizio M04A");

    // 2. Bandcamp search action opens cleaned Bandcamp URL via SHELL_OPEN_EXTERNAL
    const bandcampBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label*="Search M04A"][aria-label*="Bandcamp"]',
    );
    expect(bandcampBtn).not.toBeNull();
    act(() => {
      bandcampBtn?.click();
    });
    expect(invokeMainSpy).toHaveBeenCalledWith(MainInvokeChannel.SHELL_OPEN_EXTERNAL, {
      url: "https://bandcamp.com/search?q=Maurizio%20M04A",
    });

    // 3. Play in Music invokes WANTLIST_PLAY_IN_APPLE_MUSIC with externalId and playlistHint
    const playBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label*="Play M04A"][aria-label*="Music"]',
    );
    expect(playBtn).not.toBeNull();
    act(() => {
      playBtn?.click();
    });
    expect(requestSpy).toHaveBeenCalledWith(UtilityRpcChannel.WANTLIST_PLAY_IN_APPLE_MUSIC, {
      externalId: "AM_TRACK_101",
      playlistHint: "Favorite Songs",
    });

    // 4. Reject a match via "Not a Match" -> candidate count drops from 3 to 2
    const revealBtns = Array.from(container.querySelectorAll("button")).filter((btn) =>
      btn.textContent.trim().includes("Reveal"),
    );
    expect(revealBtns.length).toBe(3);

    const notAMatchBtns = Array.from(container.querySelectorAll("button")).filter((btn) =>
      btn.textContent.includes("Not a Match"),
    );
    expect(notAMatchBtns.length).toBe(3);
    act(() => {
      notAMatchBtns[2]?.click();
    });
    await flushAsync();
    expect(container.textContent).toContain("Ready to Confirm (2 matches found in library)");

    // 5. Confirm All Exact -> confirms the 2 remaining high-confidence matches
    const confirmAllBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent.includes("Confirm All Exact (2)"),
    );
    expect(confirmAllBtn).not.toBeUndefined();
    act(() => {
      confirmAllBtn?.click();
    });
    await flushAsync();
    expect(container.textContent).not.toContain("Confirm All Exact");
  });

  it("supports multi-track single-line Add Track batch entry via Enter and batch dismiss with restore", async () => {
    act(() => {
      root.render(<WantlistView />);
    });

    // Open Add Track modal, fill row 1, hit Enter to append row 2, fill row 2, submit batch
    const addBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent.trim() === "Add Track",
    );
    expect(addBtn).not.toBeUndefined();
    act(() => {
      addBtn?.click();
    });

    const artist1 = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Artist (row 1)"]',
    );
    const title1 = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Title (row 1)"]',
    );
    expect(artist1).not.toBeNull();
    expect(title1).not.toBeNull();
    act(() => {
      if (artist1) setInputValue(artist1, "Objekt");
      if (title1) setInputValue(title1, "Ganzfeld");
    });

    act(() => {
      title1?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });

    const artist2 = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Artist (row 2)"]',
    );
    const title2 = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Title (row 2)"]',
    );
    expect(artist2).not.toBeNull();
    expect(title2).not.toBeNull();
    act(() => {
      if (artist2) setInputValue(artist2, "Batu");
      if (title2) setInputValue(title2, "Murmur");
    });

    const submitBtn = Array.from(document.body.querySelectorAll("button")).find(
      (btn) => btn.textContent.trim() === "Add 2 Tracks",
    );
    expect(submitBtn).not.toBeUndefined();
    act(() => {
      submitBtn?.click();
    });
    await flushAsync();
    expect(container.textContent).toContain("Objekt — Ganzfeld");
    expect(container.textContent).toContain("Batu — Murmur");

    // Multi-select two items and batch dismiss
    const checkboxes = container.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]');
    expect(checkboxes.length).toBeGreaterThanOrEqual(2);
    act(() => {
      checkboxes[0].click();
      checkboxes[1].click();
    });
    expect(container.textContent).toContain("2 selected");

    const selectedBeforeDismiss = [...useAppStore.getState().selectedWantlistItemIds];
    expect(selectedBeforeDismiss).toHaveLength(2);

    const dismissSelectedBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent.trim() === "Dismiss Selected",
    );
    expect(dismissSelectedBtn).not.toBeUndefined();
    act(() => {
      dismissSelectedBtn?.click();
    });
    await flushAsync();
    expect(container.textContent).not.toContain("2 selected");

    // Undo / restore those exact 2 items back into To Acquire
    await act(async () => {
      await useAppStore.getState().restoreWantlistItems(selectedBeforeDismiss);
    });
    await flushAsync();
    for (const id of selectedBeforeDismiss) {
      expect(useAppStore.getState().wantlistItemsById[id].status).toBe("to_acquire");
    }
  });

  it("opens Sources & Settings modal, loads Apple Music playlists, and promotes older favorites", async () => {
    act(() => {
      root.render(<WantlistView />);
    });

    const sourcesBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent.includes("Sources:"),
    );
    expect(sourcesBtn).not.toBeUndefined();
    act(() => {
      sourcesBtn?.click();
    });
    await flushAsync();

    expect(document.body.textContent).toContain("Wantlist Sources & Sync Settings");
    expect(document.body.textContent).toContain("Favorites - to download");

    const pullOlderBtn = Array.from(document.body.querySelectorAll("button")).find((btn) =>
      btn.textContent.includes("Pull older favorites"),
    );
    expect(pullOlderBtn).not.toBeUndefined();
    const skippedBefore = useAppStore.getState().baselineSkippedCount;
    act(() => {
      pullOlderBtn?.click();
    });
    await flushAsync();
    expect(useAppStore.getState().baselineSkippedCount).toBeLessThan(skippedBefore);
  });
});
