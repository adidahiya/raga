import { useHotkeys } from "@adahiya/raga-design-system/hooks";
import { useCallback, useEffect } from "react";

import { TRACK_TABLE_ROW_HEIGHT } from "../../common/constants";
import { appStore } from "../../store/appStore";
import { getTableScrollingContainer } from "./trackTableDOMUtils";
import styles from "./trackTableFilterBar.module.scss";
import { type ArrowNavigationDirection } from "./trackTableSelection";

export interface UseTrackTableHotkeysOptions {
  containerElement: React.RefObject<HTMLElement | null>;
  sortedTrackIds: number[];
  selectedTrackIds: number[];
  getTrackScrollOffsetY?: (trackIndex: number) => number;
  onSelectAll: () => void;
  onArrowNavigate?: (direction: ArrowNavigationDirection, shiftKey: boolean) => void;
  onAnalyzeSelected: () => void;
  onFetchGenresSelected?: () => void;
}

// we should have a bit of buffer from the top and bottom of the table body when bringing the selected track into view
const VERTICAL_SCROLL_BUFFER = 40;

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const DIALOG_OR_MENU_SELECTOR = "[role='dialog'], [role='alertdialog'], [role='menu'], dialog";

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (EDITABLE_TAGS.has(target.tagName)) {
    return true;
  }
  return target.isContentEditable || target.closest("[contenteditable='true']") !== null;
}

function isInsideDialogOrMenu(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.closest(DIALOG_OR_MENU_SELECTOR) !== null;
}

export function isTrackTableFocused(
  container: HTMLElement | null,
  eventTarget: EventTarget | null,
): boolean {
  if (container === null) {
    return false;
  }
  if (
    isEditableEventTarget(eventTarget) ||
    isEditableEventTarget(document.activeElement) ||
    isInsideDialogOrMenu(eventTarget) ||
    isInsideDialogOrMenu(document.activeElement)
  ) {
    return false;
  }
  if (eventTarget instanceof Node && container.contains(eventTarget)) {
    return true;
  }
  return document.activeElement !== null && container.contains(document.activeElement);
}

export default function useTrackTableHotkeys({
  containerElement,
  sortedTrackIds,
  selectedTrackIds,
  getTrackScrollOffsetY,
  onSelectAll,
  onArrowNavigate,
  onAnalyzeSelected,
  onFetchGenresSelected,
}: UseTrackTableHotkeysOptions) {
  const trackTableFilterVisible = appStore.use.trackTableFilterVisible();
  const selectedTrackId = appStore.use.selectedTrackId();
  const pendingScrollToSelectedTrack = appStore.use.pendingScrollToSelectedTrack();
  const clearPendingScrollToSelectedTrack = appStore.use.clearPendingScrollToSelectedTrack();
  const setTrackTableFilterVisible = appStore.use.setTrackTableFilterVisible();

  // N.B. it would be nice to use `Element.scrollIntoView()` here, but that doesn't work nicely with virtualized lists
  // see https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollIntoView
  const handleScrollToSelectedTrack = useCallback(() => {
    if (selectedTrackId === undefined || containerElement.current === null) {
      return;
    }

    const indexOfTrackInPlaylist = sortedTrackIds.indexOf(selectedTrackId);
    const scrollingContainer = getTableScrollingContainer(containerElement.current);
    if (scrollingContainer == null || indexOfTrackInPlaylist < 0) {
      return;
    }

    const minHeightToViewSelectedTrack =
      getTrackScrollOffsetY !== undefined
        ? getTrackScrollOffsetY(indexOfTrackInPlaylist)
        : indexOfTrackInPlaylist * TRACK_TABLE_ROW_HEIGHT;
    const isTrackAboveViewableWindow =
      scrollingContainer.scrollTop > minHeightToViewSelectedTrack - VERTICAL_SCROLL_BUFFER;
    const isTrackBelowViewableWindow =
      scrollingContainer.scrollTop + scrollingContainer.clientHeight <
      minHeightToViewSelectedTrack - VERTICAL_SCROLL_BUFFER;

    if (isTrackAboveViewableWindow || isTrackBelowViewableWindow) {
      scrollingContainer.scrollTo({
        top: Math.max(0, minHeightToViewSelectedTrack - VERTICAL_SCROLL_BUFFER),
        behavior: "smooth",
      });
    }
  }, [containerElement, sortedTrackIds, selectedTrackId, getTrackScrollOffsetY]);

  useEffect(() => {
    if (!pendingScrollToSelectedTrack) {
      return;
    }

    handleScrollToSelectedTrack();
    clearPendingScrollToSelectedTrack();
  }, [
    pendingScrollToSelectedTrack,
    handleScrollToSelectedTrack,
    clearPendingScrollToSelectedTrack,
  ]);

  const handleTableSearch = useCallback(() => {
    if (trackTableFilterVisible) {
      // focus the filter search input
      const filterSearchInput = document.querySelector<HTMLInputElement>(
        `.${styles.filterInput} input[type='search']`,
      );
      filterSearchInput?.focus();
    } else {
      // make the search input visible
      setTrackTableFilterVisible(true);
    }
  }, [setTrackTableFilterVisible, trackTableFilterVisible]);

  // Handle Cmd+A / Ctrl+A scoped strictly to TrackTable focus (never hijacking inputs/textareas)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isSelectAllCombo =
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key.toLowerCase() === "a" || event.code === "KeyA");

      if (!isSelectAllCombo) {
        return;
      }

      if (sortedTrackIds.length === 0) {
        return;
      }

      if (!isTrackTableFocused(containerElement.current, event.target)) {
        return;
      }

      event.preventDefault();
      onSelectAll();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [containerElement, sortedTrackIds.length, onSelectAll]);

  useEffect(() => {
    if (onArrowNavigate === undefined) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
        return;
      }
      if (event.altKey || event.metaKey || event.ctrlKey) {
        return;
      }
      if (sortedTrackIds.length === 0) {
        return;
      }
      if (!isTrackTableFocused(containerElement.current, event.target)) {
        return;
      }

      event.preventDefault();
      onArrowNavigate(event.key === "ArrowUp" ? "up" : "down", event.shiftKey);
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [containerElement, sortedTrackIds.length, onArrowNavigate]);

  const handleAnalyzeSelectedHotkey = useCallback(
    (event: KeyboardEvent) => {
      if (selectedTrackIds.length === 0) {
        return;
      }
      if (isEditableEventTarget(event.target) || isEditableEventTarget(document.activeElement)) {
        return;
      }
      event.preventDefault();
      onAnalyzeSelected();
    },
    [selectedTrackIds.length, onAnalyzeSelected],
  );

  const handleFetchGenresSelectedHotkey = useCallback(
    (event: KeyboardEvent) => {
      if (selectedTrackIds.length === 0 || onFetchGenresSelected === undefined) {
        return;
      }
      if (isEditableEventTarget(event.target) || isEditableEventTarget(document.activeElement)) {
        return;
      }
      event.preventDefault();
      onFetchGenresSelected();
    },
    [selectedTrackIds.length, onFetchGenresSelected],
  );

  useHotkeys([
    ["mod+f", handleTableSearch],
    ["shift+a", handleAnalyzeSelectedHotkey, { preventDefault: false }],
    ["shift+g", handleFetchGenresSelectedHotkey, { preventDefault: false }],
  ]);
}
