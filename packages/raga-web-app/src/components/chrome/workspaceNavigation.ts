import { type HotkeyItem, useHotkeys } from "@adahiya/raga-design-system/hooks";
import { useMemo } from "react";
import type { IconType } from "react-icons";
import { IoMusicalNotesOutline, IoShareOutline, IoSparklesOutline } from "react-icons/io5";

import type { WorkspaceMode } from "../../store/slices/workspaceSlice";

export const MAX_WORKSPACE_VIEW_SHORTCUTS = 9;

export interface WorkspaceNavTab<TMode extends string = WorkspaceMode> {
  value: TMode;
  label: string;
  icon: IconType;
}

export interface WorkspaceNavShortcutDescriptor<TMode extends string = WorkspaceMode> {
  tab: WorkspaceNavTab<TMode>;
  digit: string;
  combo: string;
  displayKeys: [string, string];
  description: string;
}

/**
 * Ordered top-level workspace navigation tabs.
 * Position in this array determines both visual order and `mod+1..9` shortcut binding.
 */
export const WORKSPACE_NAV_TABS: readonly WorkspaceNavTab[] = [
  { value: "tracks", label: "Tracks", icon: IoMusicalNotesOutline },
  { value: "wantlist", label: "Discovery", icon: IoSparklesOutline },
  { value: "export", label: "Export", icon: IoShareOutline },
] as const;

export function getWorkspaceNavShortcuts<TMode extends string>(
  tabs: readonly WorkspaceNavTab<TMode>[],
): WorkspaceNavShortcutDescriptor<TMode>[] {
  return tabs.slice(0, MAX_WORKSPACE_VIEW_SHORTCUTS).map((tab, index) => {
    const digit = String(index + 1);
    return {
      tab,
      digit,
      combo: `mod+${digit}`,
      displayKeys: ["⌘", digit],
      description: `Switch to ${tab.label}`,
    };
  });
}

export function isModalDialogOpen(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  return (
    document.querySelector(
      '[role="dialog"][data-state="open"], [role="dialog"][aria-modal="true"]',
    ) !== null
  );
}

export function buildWorkspaceNavHotkeys<TMode extends string>(
  tabs: readonly WorkspaceNavTab<TMode>[],
  onSelectTab: (mode: TMode) => void,
  canSwitch: () => boolean = () => !isModalDialogOpen(),
): HotkeyItem[] {
  return getWorkspaceNavShortcuts(tabs).map(({ combo, tab }) => [
    combo,
    (event) => {
      if (!canSwitch()) {
        return;
      }
      event.preventDefault();
      onSelectTab(tab.value);
    },
    { preventDefault: false },
  ]);
}

export function useWorkspaceNavHotkeys<TMode extends string>(
  tabs: readonly WorkspaceNavTab<TMode>[],
  onSelectTab: (mode: TMode) => void,
  canSwitch?: () => boolean,
): void {
  const hotkeys = useMemo(
    () => buildWorkspaceNavHotkeys(tabs, onSelectTab, canSwitch),
    [tabs, onSelectTab, canSwitch],
  );
  useHotkeys(hotkeys);
}
