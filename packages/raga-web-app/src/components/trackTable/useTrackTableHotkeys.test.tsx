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

import useTrackTableHotkeys from "./useTrackTableHotkeys";

interface HarnessProps {
  sortedTrackIds: number[];
  selectedTrackIds: number[];
  onSelectAll: () => void;
  onAnalyzeSelected: () => void;
}

function HotkeyHarness({
  sortedTrackIds,
  selectedTrackIds,
  onSelectAll,
  onAnalyzeSelected,
}: HarnessProps) {
  const containerElement = useRef<HTMLDivElement | null>(null);
  useTrackTableHotkeys({
    containerElement,
    sortedTrackIds,
    selectedTrackIds,
    onSelectAll,
    onAnalyzeSelected,
  });

  return (
    <div>
      <button type="button" data-testid="outside-button">
        Outside
      </button>
      <div ref={containerElement} data-testid="table-container">
        <input type="search" data-testid="filter-input" />
        <textarea data-testid="notes-textarea" />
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
});
