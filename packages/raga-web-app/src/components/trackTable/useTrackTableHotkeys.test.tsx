// @vitest-environment happy-dom
import { act, useRef } from "react";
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

import { TRACK_TABLE_ROW_HEIGHT } from "../../common/constants";
import { useAppStore } from "../../store/appStore";
import { type ArrowNavigationDirection } from "./trackTableSelection";
import useTrackTableHotkeys from "./useTrackTableHotkeys";

interface HarnessProps {
  sortedTrackIds: number[];
  selectedTrackIds: number[];
  getTrackScrollOffsetY?: (trackIndex: number) => number;
  onSelectAll: () => void;
  onArrowNavigate?: (direction: ArrowNavigationDirection, shiftKey: boolean) => void;
  onAnalyzeSelected: () => void;
  onFetchGenresSelected?: () => void;
}

function HotkeyHarness({
  sortedTrackIds,
  selectedTrackIds,
  getTrackScrollOffsetY,
  onSelectAll,
  onArrowNavigate,
  onAnalyzeSelected,
  onFetchGenresSelected,
}: HarnessProps) {
  const containerElement = useRef<HTMLDivElement | null>(null);
  useTrackTableHotkeys({
    containerElement,
    sortedTrackIds,
    selectedTrackIds,
    getTrackScrollOffsetY,
    onSelectAll,
    onArrowNavigate,
    onAnalyzeSelected,
    onFetchGenresSelected,
  });

  return (
    <div>
      <button type="button" data-testid="outside-button">
        Outside
      </button>
      <div role="tree" data-testid="sidebar-tree">
        <div role="treeitem" tabIndex={0} data-testid="sidebar-treeitem">
          Playlist 1
        </div>
      </div>
      <div role="dialog" data-testid="modal-dialog">
        <button type="button" data-testid="dialog-button">
          Dialog Action
        </button>
      </div>
      <div ref={containerElement} data-testid="table-container">
        <div className="dvn-scroller" data-testid="table-scroller" />
        <input type="search" data-testid="filter-input" />
        <textarea data-testid="notes-textarea" />
        <select data-testid="sort-select">
          <option value="name">Name</option>
        </select>
        <div contentEditable="true" data-testid="editable-div" />
        <div tabIndex={-1} data-testid="grid-focus-target">
          Grid
        </div>
      </div>
    </div>
  );
}

describe("useTrackTableHotkeys", () => {
  let mountEl: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockStorage.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mountEl = document.createElement("div");
    document.body.appendChild(mountEl);
    root = createRoot(mountEl);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    mountEl.remove();
  });

  it("triggers onSelectAll on Cmd+A and Ctrl+A when focus is inside TrackTable", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={[10, 20, 30]}
          selectedTrackIds={[]}
          onSelectAll={onSelectAll}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    const gridTarget = mountEl.querySelector<HTMLElement>('[data-testid="grid-focus-target"]')!;
    gridTarget.focus();

    const cmdA = new KeyboardEvent("keydown", {
      key: "a",
      code: "KeyA",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      gridTarget.dispatchEvent(cmdA);
    });
    expect(onSelectAll).toHaveBeenCalledTimes(1);
    expect(cmdA.defaultPrevented).toBe(true);

    const ctrlA = new KeyboardEvent("keydown", {
      key: "a",
      code: "KeyA",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      gridTarget.dispatchEvent(ctrlA);
    });
    expect(onSelectAll).toHaveBeenCalledTimes(2);
    expect(ctrlA.defaultPrevented).toBe(true);
  });

  it("does not hijack Cmd/Ctrl+A when focused in filter input, textarea, contentEditable, or outside table", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={[10, 20, 30]}
          selectedTrackIds={[10]}
          onSelectAll={onSelectAll}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    const targets = [
      mountEl.querySelector<HTMLElement>('[data-testid="filter-input"]')!,
      mountEl.querySelector<HTMLElement>('[data-testid="notes-textarea"]')!,
      mountEl.querySelector<HTMLElement>('[data-testid="editable-div"]')!,
      mountEl.querySelector<HTMLElement>('[data-testid="outside-button"]')!,
    ];

    for (const target of targets) {
      target.focus();
      const ev = new KeyboardEvent("keydown", {
        key: "a",
        code: "KeyA",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        target.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(false);
    }

    expect(onSelectAll).not.toHaveBeenCalled();
  });

  it("triggers onAnalyzeSelected on Shift+A when tracks are selected, and ignores editable inputs", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={[10, 20, 30]}
          selectedTrackIds={[10, 20]}
          onSelectAll={onSelectAll}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    const gridTarget = mountEl.querySelector<HTMLElement>('[data-testid="grid-focus-target"]')!;
    gridTarget.focus();

    const shiftA = new KeyboardEvent("keydown", {
      key: "A",
      code: "KeyA",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      gridTarget.dispatchEvent(shiftA);
    });
    expect(onAnalyzeSelected).toHaveBeenCalledTimes(1);
    expect(shiftA.defaultPrevented).toBe(true);

    // Should NOT fire inside filter input, textarea, or contentEditable
    for (const testId of ["filter-input", "notes-textarea", "editable-div"]) {
      const el = mountEl.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
      el.focus();
      const ev = new KeyboardEvent("keydown", {
        key: "A",
        code: "KeyA",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        el.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(onAnalyzeSelected).toHaveBeenCalledTimes(1);
  });

  it("does not trigger Shift+A when no tracks are selected", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={[10, 20]}
          selectedTrackIds={[]}
          onSelectAll={onSelectAll}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    const gridTarget = mountEl.querySelector<HTMLElement>('[data-testid="grid-focus-target"]')!;
    gridTarget.focus();
    const shiftA = new KeyboardEvent("keydown", {
      key: "A",
      code: "KeyA",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      gridTarget.dispatchEvent(shiftA);
    });

    expect(onAnalyzeSelected).not.toHaveBeenCalled();
    expect(shiftA.defaultPrevented).toBe(false);
  });

  it("scrolls to the loaded track when pendingScrollToSelectedTrack is set, including after switching playlists", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();
    const targetPlaylistTrackIds = Array.from({ length: 60 }, (_, idx) => idx + 1);
    const otherPlaylistTrackIds = [500, 501, 502];

    useAppStore.setState({
      selectedTrackId: 40,
      pendingScrollToSelectedTrack: false,
    });

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={otherPlaylistTrackIds}
          selectedTrackIds={[]}
          onSelectAll={onSelectAll}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    const scroller = mountEl.querySelector<HTMLElement>('[data-testid="table-scroller"]')!;
    Object.defineProperty(scroller, "clientHeight", { value: 300, configurable: true });
    Object.defineProperty(scroller, "scrollTop", { value: 0, writable: true, configurable: true });
    const scrollToSpy = vi.fn();
    scroller.scrollTo = scrollToSpy;

    // Simulate Cmd+L switching from another playlist to the loaded track's playlist
    act(() => {
      useAppStore.setState({ pendingScrollToSelectedTrack: true });
      root.render(
        <HotkeyHarness
          sortedTrackIds={targetPlaylistTrackIds}
          selectedTrackIds={[]}
          onSelectAll={onSelectAll}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith({
      top: 39 * TRACK_TABLE_ROW_HEIGHT - 40,
      behavior: "smooth",
    });
    expect(useAppStore.getState().pendingScrollToSelectedTrack).toBe(false);
  });

  it("uses getTrackScrollOffsetY when provided for variable-height album art layouts", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();
    const trackIds = [101, 102, 103, 104];
    const offsets = [0, 96, 192, 480];

    useAppStore.setState({
      selectedTrackId: 104,
      pendingScrollToSelectedTrack: false,
    });

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={trackIds}
          selectedTrackIds={[]}
          getTrackScrollOffsetY={(idx) => offsets[idx]}
          onSelectAll={onSelectAll}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    const scroller = mountEl.querySelector<HTMLElement>('[data-testid="table-scroller"]')!;
    Object.defineProperty(scroller, "clientHeight", { value: 300, configurable: true });
    Object.defineProperty(scroller, "scrollTop", { value: 0, writable: true, configurable: true });
    const scrollToSpy = vi.fn();
    scroller.scrollTo = scrollToSpy;

    act(() => {
      useAppStore.setState({ pendingScrollToSelectedTrack: true });
    });

    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith({
      top: 480 - 40,
      behavior: "smooth",
    });
  });

  it("triggers onFetchGenresSelected on Shift+G when tracks are selected, and ignores editable inputs", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();
    const onFetchGenresSelected = vi.fn();

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={[10, 20, 30]}
          selectedTrackIds={[10, 20]}
          onSelectAll={onSelectAll}
          onAnalyzeSelected={onAnalyzeSelected}
          onFetchGenresSelected={onFetchGenresSelected}
        />,
      );
    });

    const gridTarget = mountEl.querySelector<HTMLElement>('[data-testid="grid-focus-target"]')!;
    gridTarget.focus();

    const shiftG = new KeyboardEvent("keydown", {
      key: "G",
      code: "KeyG",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      gridTarget.dispatchEvent(shiftG);
    });
    expect(onFetchGenresSelected).toHaveBeenCalledTimes(1);
    expect(shiftG.defaultPrevented).toBe(true);

    const filterInput = mountEl.querySelector<HTMLElement>('[data-testid="filter-input"]')!;
    filterInput.focus();
    const shiftGInInput = new KeyboardEvent("keydown", {
      key: "G",
      code: "KeyG",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      filterInput.dispatchEvent(shiftGInInput);
    });
    expect(shiftGInInput.defaultPrevented).toBe(false);
    expect(onFetchGenresSelected).toHaveBeenCalledTimes(1);
  });

  it("triggers onArrowNavigate for ArrowDown, ArrowUp, Shift+ArrowDown, and Shift+ArrowUp when TrackTable is focused", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();
    const onArrowNavigate = vi.fn();

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={[10, 20, 30]}
          selectedTrackIds={[10]}
          onSelectAll={onSelectAll}
          onArrowNavigate={onArrowNavigate}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    const gridTarget = mountEl.querySelector<HTMLElement>('[data-testid="grid-focus-target"]')!;
    gridTarget.focus();

    const events: [string, boolean, ArrowNavigationDirection][] = [
      ["ArrowDown", false, "down"],
      ["ArrowUp", false, "up"],
      ["ArrowDown", true, "down"],
      ["ArrowUp", true, "up"],
    ];

    for (const [key, shiftKey] of events) {
      const ev = new KeyboardEvent("keydown", {
        key,
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        gridTarget.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(true);
    }

    expect(onArrowNavigate.mock.calls).toEqual([
      ["down", false],
      ["up", false],
      ["down", true],
      ["up", true],
    ]);
  });

  it("ignores Alt/Cmd/Ctrl arrow key combos so manual playlist reorder and OS shortcuts are preserved", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();
    const onArrowNavigate = vi.fn();

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={[10, 20, 30]}
          selectedTrackIds={[10]}
          onSelectAll={onSelectAll}
          onArrowNavigate={onArrowNavigate}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    const gridTarget = mountEl.querySelector<HTMLElement>('[data-testid="grid-focus-target"]')!;
    gridTarget.focus();

    for (const init of [{ altKey: true }, { metaKey: true }, { ctrlKey: true }]) {
      const ev = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        ...init,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        gridTarget.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(false);
    }

    expect(onArrowNavigate).not.toHaveBeenCalled();
  });

  it("does not hijack ArrowUp/ArrowDown when focus is in inputs, select, dialog, or playlist sidebar tree", () => {
    const onSelectAll = vi.fn();
    const onAnalyzeSelected = vi.fn();
    const onArrowNavigate = vi.fn();

    act(() => {
      root.render(
        <HotkeyHarness
          sortedTrackIds={[10, 20, 30]}
          selectedTrackIds={[10]}
          onSelectAll={onSelectAll}
          onArrowNavigate={onArrowNavigate}
          onAnalyzeSelected={onAnalyzeSelected}
        />,
      );
    });

    const targets = [
      mountEl.querySelector<HTMLElement>('[data-testid="filter-input"]')!,
      mountEl.querySelector<HTMLElement>('[data-testid="notes-textarea"]')!,
      mountEl.querySelector<HTMLElement>('[data-testid="sort-select"]')!,
      mountEl.querySelector<HTMLElement>('[data-testid="editable-div"]')!,
      mountEl.querySelector<HTMLElement>('[data-testid="sidebar-treeitem"]')!,
      mountEl.querySelector<HTMLElement>('[data-testid="dialog-button"]')!,
      mountEl.querySelector<HTMLElement>('[data-testid="outside-button"]')!,
    ];

    for (const target of targets) {
      target.focus();
      for (const shiftKey of [false, true]) {
        const ev = new KeyboardEvent("keydown", {
          key: "ArrowDown",
          shiftKey,
          bubbles: true,
          cancelable: true,
        });
        act(() => {
          target.dispatchEvent(ev);
        });
        expect(ev.defaultPrevented).toBe(false);
      }
    }

    expect(onArrowNavigate).not.toHaveBeenCalled();
  });
});
