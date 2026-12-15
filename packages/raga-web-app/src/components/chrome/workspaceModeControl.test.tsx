// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IoAnalyticsOutline } from "react-icons/io5";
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

import { useAppStore } from "../../store/appStore";
import GlobalHotkeysDialog from "../globalHotkeysDialog";
import WorkspaceModeControl from "./workspaceModeControl";
import {
  getWorkspaceNavShortcuts,
  MAX_WORKSPACE_VIEW_SHORTCUTS,
  useWorkspaceNavHotkeys,
  WORKSPACE_NAV_TABS,
  type WorkspaceNavTab,
} from "./workspaceNavigation";

function dispatchModDigit(
  target: EventTarget,
  digit: string,
  modifier: "meta" | "ctrl" = "ctrl",
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: digit,
    code: `Digit${digit}`,
    metaKey: modifier === "meta",
    ctrlKey: modifier === "ctrl",
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function CustomNavHotkeyHarness<TMode extends string>({
  tabs,
  onSelectTab,
}: {
  tabs: readonly WorkspaceNavTab<TMode>[];
  onSelectTab: (mode: TMode) => void;
}) {
  useWorkspaceNavHotkeys(tabs, onSelectTab);
  return (
    <div>
      <button type="button" data-testid="neutral-target">
        Neutral
      </button>
      <input type="text" data-testid="text-input" />
      <textarea data-testid="text-area" />
      <select data-testid="select-input">
        <option value="a">A</option>
      </select>
      <div contentEditable="true" data-testid="editable-div" />
    </div>
  );
}

describe("workspace navigation shortcuts & segmented control", () => {
  let mountEl: HTMLDivElement;
  let root: Root;
  const originalUserAgent = navigator.userAgent;

  beforeEach(() => {
    mockStorage.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (X11; Linux x86_64)",
      configurable: true,
    });
    useAppStore.setState({
      workspaceMode: "tracks",
      wantlistMatchCandidateCounts: {
        totalCount: 0,
        highCount: 0,
        possibleCount: 0,
      },
    });
    mountEl = document.createElement("div");
    document.body.appendChild(mountEl);
    root = createRoot(mountEl);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    mountEl.remove();
    Object.defineProperty(navigator, "userAgent", {
      value: originalUserAgent,
      configurable: true,
    });
  });

  it("derives mod+1..N shortcut descriptors generically from the ordered tab list and caps at 9", () => {
    const defaultShortcuts = getWorkspaceNavShortcuts(WORKSPACE_NAV_TABS);
    expect(defaultShortcuts.map((s) => ({ combo: s.combo, mode: s.tab.value }))).toEqual([
      { combo: "mod+1", mode: "tracks" },
      { combo: "mod+2", mode: "wantlist" },
      { combo: "mod+3", mode: "export" },
    ]);

    const fourTabs: readonly WorkspaceNavTab<string>[] = [
      ...WORKSPACE_NAV_TABS,
      { value: "analytics", label: "Analytics", icon: IoAnalyticsOutline },
    ];
    const fourShortcuts = getWorkspaceNavShortcuts(fourTabs);
    expect(fourShortcuts).toHaveLength(4);
    expect(fourShortcuts[3]).toMatchObject({
      digit: "4",
      combo: "mod+4",
      displayKeys: ["⌘", "4"],
      description: "Switch to Analytics",
    });

    const elevenTabs: WorkspaceNavTab<string>[] = Array.from({ length: 11 }, (_, idx) => ({
      value: `tab-${String(idx + 1)}`,
      label: `Tab ${String(idx + 1)}`,
      icon: IoAnalyticsOutline,
    }));
    const capped = getWorkspaceNavShortcuts(elevenTabs);
    expect(capped).toHaveLength(MAX_WORKSPACE_VIEW_SHORTCUTS);
    expect(capped.at(-1)?.combo).toBe("mod+9");
  });

  it("automatically binds mod+4 when a 4th tab is added (both Ctrl on non-Mac and Cmd on Mac)", () => {
    const onSelectTab = vi.fn<(mode: string) => void>();
    const fourTabs: readonly WorkspaceNavTab<string>[] = [
      ...WORKSPACE_NAV_TABS,
      { value: "analytics", label: "Analytics", icon: IoAnalyticsOutline },
    ];

    act(() => {
      root.render(<CustomNavHotkeyHarness tabs={fourTabs} onSelectTab={onSelectTab} />);
    });

    const neutral = mountEl.querySelector<HTMLElement>('[data-testid="neutral-target"]')!;
    neutral.focus();

    const ctrl4 = dispatchModDigit(neutral, "4", "ctrl");
    expect(onSelectTab).toHaveBeenCalledWith("analytics");
    expect(ctrl4.defaultPrevented).toBe(true);

    // Switch userAgent to macOS and verify Cmd+4 triggers the 4th tab
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)",
      configurable: true,
    });
    const cmd4 = dispatchModDigit(neutral, "4", "meta");
    expect(onSelectTab).toHaveBeenCalledTimes(2);
    expect(onSelectTab).toHaveBeenLastCalledWith("analytics");
    expect(cmd4.defaultPrevented).toBe(true);
  });

  it("does not misfire in editable inputs or while a modal dialog is open", () => {
    const onSelectTab = vi.fn<(mode: string) => void>();

    act(() => {
      root.render(<CustomNavHotkeyHarness tabs={WORKSPACE_NAV_TABS} onSelectTab={onSelectTab} />);
    });

    for (const testId of ["text-input", "text-area", "select-input", "editable-div"]) {
      const target = mountEl.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
      target.focus();
      const ev = dispatchModDigit(target, "2", "ctrl");
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(onSelectTab).not.toHaveBeenCalled();

    // Simulate an open modal dialog in the DOM
    const modal = document.createElement("div");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("data-state", "open");
    document.body.appendChild(modal);
    try {
      const neutral = mountEl.querySelector<HTMLElement>('[data-testid="neutral-target"]')!;
      neutral.focus();
      const ev = dispatchModDigit(neutral, "3", "ctrl");
      expect(onSelectTab).not.toHaveBeenCalled();
      expect(ev.defaultPrevented).toBe(false);
    } finally {
      modal.remove();
    }
  });

  it("renders crisp icons on all WorkspaceModeControl items, preserves Discovery count badge, and switches views via mod+1..3", () => {
    useAppStore.setState({
      workspaceMode: "tracks",
      wantlistMatchCandidateCounts: {
        totalCount: 5,
        highCount: 3,
        possibleCount: 2,
      },
    });

    act(() => {
      root.render(<WorkspaceModeControl />);
    });

    const buttons = Array.from(mountEl.querySelectorAll<HTMLButtonElement>('button[role="radio"]'));
    expect(buttons).toHaveLength(3);

    expect(buttons.map((b) => b.textContent)).toEqual(["Tracks", "Discovery5", "Export"]);

    for (const button of buttons) {
      const svg = button.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
    }

    const badge = mountEl.querySelector('[aria-label="5 ready matches"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("5");

    // Trigger mod+2 -> wantlist, mod+3 -> export, mod+1 -> tracks
    dispatchModDigit(document, "2", "ctrl");
    expect(useAppStore.getState().workspaceMode).toBe("wantlist");

    dispatchModDigit(document, "3", "ctrl");
    expect(useAppStore.getState().workspaceMode).toBe("export");

    dispatchModDigit(document, "1", "ctrl");
    expect(useAppStore.getState().workspaceMode).toBe("tracks");
  });

  it("documents the data-driven view-switching shortcuts in GlobalHotkeysDialog", () => {
    act(() => {
      root.render(<GlobalHotkeysDialog />);
    });

    // Open GlobalHotkeysDialog with mod+i
    const openEvent = new KeyboardEvent("keydown", {
      key: "i",
      code: "KeyI",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.dispatchEvent(openEvent);
    });

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Switch to Tracks");
    expect(dialog?.textContent).toContain("Switch to Discovery");
    expect(dialog?.textContent).toContain("Switch to Export");
  });
});
