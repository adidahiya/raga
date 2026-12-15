import { describe, expect, it } from "vitest";

import {
  computeArrowNavigationSelection,
  computeNextSelection,
  createRowRange,
  getContiguousRowSlices,
  getSelectedTrackIds,
  pruneSelectionForRowCount,
  selectAllRows,
  type SelectionAction,
  type SelectionState,
  toggleRowInSelection,
} from "./trackTableSelection";

describe("trackTableSelection", () => {
  describe("createRowRange", () => {
    it("creates ascending range", () => {
      expect(createRowRange(2, 5)).toEqual([2, 3, 4, 5]);
    });

    it("handles reversed start/end", () => {
      expect(createRowRange(5, 2)).toEqual([2, 3, 4, 5]);
    });

    it("handles same start and end", () => {
      expect(createRowRange(3, 3)).toEqual([3]);
    });
  });

  describe("toggleRowInSelection", () => {
    it("adds row when not in selection", () => {
      const selection = new Set([1, 2]);
      const result = toggleRowInSelection(selection, 3);
      expect(result).toEqual(new Set([1, 2, 3]));
    });

    it("removes row when already selected", () => {
      const selection = new Set([1, 2, 3]);
      const result = toggleRowInSelection(selection, 2);
      expect(result).toEqual(new Set([1, 3]));
    });

    it("does not mutate original set", () => {
      const selection = new Set([1, 2]);
      toggleRowInSelection(selection, 3);
      expect(selection).toEqual(new Set([1, 2]));
    });
  });

  describe("computeNextSelection", () => {
    const baseState: SelectionState = {
      selectedRows: new Set([1]),
      lastClickedRow: 1,
    };

    const noModifiers: Omit<SelectionAction, "row"> = {
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
    };

    it("single click replaces selection with clicked row", () => {
      const result = computeNextSelection(baseState, { row: 5, ...noModifiers });
      expect(result.selectedRows).toEqual(new Set([5]));
      expect(result.lastClickedRow).toBe(5);
    });

    it("cmd+click adds row to selection", () => {
      const result = computeNextSelection(baseState, { row: 5, ...noModifiers, metaKey: true });
      expect(result.selectedRows).toEqual(new Set([1, 5]));
      expect(result.lastClickedRow).toBe(5);
    });

    it("ctrl+click adds row to selection", () => {
      const result = computeNextSelection(baseState, { row: 5, ...noModifiers, ctrlKey: true });
      expect(result.selectedRows).toEqual(new Set([1, 5]));
      expect(result.lastClickedRow).toBe(5);
    });

    it("cmd+click on selected row removes it", () => {
      const result = computeNextSelection(baseState, { row: 1, ...noModifiers, metaKey: true });
      expect(result.selectedRows).toEqual(new Set());
      expect(result.lastClickedRow).toBe(1);
    });

    it("shift+click creates range from lastClickedRow", () => {
      const result = computeNextSelection(baseState, { row: 4, ...noModifiers, shiftKey: true });
      expect(result.selectedRows).toEqual(new Set([1, 2, 3, 4]));
      // lastClickedRow should not change for shift+click (anchor stays)
      expect(result.lastClickedRow).toBe(1);
    });

    it("shift+click backwards creates range", () => {
      const state: SelectionState = { selectedRows: new Set([5]), lastClickedRow: 5 };
      const result = computeNextSelection(state, { row: 2, ...noModifiers, shiftKey: true });
      expect(result.selectedRows).toEqual(new Set([2, 3, 4, 5]));
    });

    it("shift+click without lastClickedRow selects single row", () => {
      const state: SelectionState = { selectedRows: new Set(), lastClickedRow: undefined };
      const result = computeNextSelection(state, { row: 3, ...noModifiers, shiftKey: true });
      expect(result.selectedRows).toEqual(new Set([3]));
      expect(result.lastClickedRow).toBe(3);
    });

    it("shift+click extends existing selection", () => {
      const state: SelectionState = { selectedRows: new Set([1, 2]), lastClickedRow: 2 };
      const result = computeNextSelection(state, { row: 5, ...noModifiers, shiftKey: true });
      expect(result.selectedRows).toEqual(new Set([1, 2, 3, 4, 5]));
    });
  });

  describe("selectAllRows", () => {
    it("selects all rows from 0 to rowCount - 1", () => {
      const result = selectAllRows(4);
      expect(result.selectedRows).toEqual(new Set([0, 1, 2, 3]));
      expect(result.lastClickedRow).toBe(3);
    });

    it("returns empty selection when rowCount is 0", () => {
      const result = selectAllRows(0);
      expect(result.selectedRows).toEqual(new Set());
      expect(result.lastClickedRow).toBeUndefined();
    });
  });

  describe("pruneSelectionForRowCount", () => {
    it("removes rows out of bounds when filter reduces rowCount", () => {
      const state: SelectionState = { selectedRows: new Set([0, 2, 5, 8]), lastClickedRow: 8 };
      const result = pruneSelectionForRowCount(state, 4);
      expect(result.selectedRows).toEqual(new Set([0, 2]));
      expect(result.lastClickedRow).toBeUndefined();
    });

    it("returns the same object reference when all rows remain in bounds", () => {
      const state: SelectionState = { selectedRows: new Set([1, 2]), lastClickedRow: 2 };
      const result = pruneSelectionForRowCount(state, 5);
      expect(result).toBe(state);
    });
  });

  describe("getSelectedTrackIds", () => {
    it("maps selected row indices to track IDs in sorted table order", () => {
      const sortedTrackIds = [100, 200, 300, 400];
      const result = getSelectedTrackIds(new Set([3, 0, 2]), sortedTrackIds);
      expect(result).toEqual([100, 300, 400]);
    });

    it("ignores out-of-bounds indices", () => {
      const sortedTrackIds = [10, 20];
      expect(getSelectedTrackIds(new Set([0, 5, -1]), sortedTrackIds)).toEqual([10]);
    });
  });

  describe("getContiguousRowSlices", () => {
    it("collapses contiguous rows into a single half-open slice", () => {
      expect(getContiguousRowSlices(new Set([0, 1, 2, 3]))).toEqual([[0, 4]]);
    });

    it("splits non-contiguous rows into sorted slices", () => {
      expect(getContiguousRowSlices(new Set([7, 2, 3, 1, 9, 8]))).toEqual([
        [1, 4],
        [7, 10],
      ]);
    });

    it("returns empty array for empty selection", () => {
      expect(getContiguousRowSlices(new Set())).toEqual([]);
    });
  });

  describe("computeArrowNavigationSelection", () => {
    const emptyState: SelectionState = {
      selectedRows: new Set(),
      lastClickedRow: undefined,
      activeRow: undefined,
    };

    it("returns empty state when rowCount is 0", () => {
      const result = computeArrowNavigationSelection(emptyState, {
        direction: "down",
        shiftKey: false,
        rowCount: 0,
      });
      expect(result).toBe(emptyState);
    });

    it("selects first row on ArrowDown from empty selection", () => {
      const result = computeArrowNavigationSelection(emptyState, {
        direction: "down",
        shiftKey: false,
        rowCount: 5,
      });
      expect(result).toEqual({
        selectedRows: new Set([0]),
        lastClickedRow: 0,
        activeRow: 0,
      });
    });

    it("selects last row on ArrowUp from empty selection", () => {
      const result = computeArrowNavigationSelection(emptyState, {
        direction: "up",
        shiftKey: false,
        rowCount: 5,
      });
      expect(result).toEqual({
        selectedRows: new Set([4]),
        lastClickedRow: 4,
        activeRow: 4,
      });
    });

    it("selects first/last row on Shift+Arrow from empty selection", () => {
      expect(
        computeArrowNavigationSelection(emptyState, {
          direction: "down",
          shiftKey: true,
          rowCount: 5,
        }),
      ).toEqual({
        selectedRows: new Set([0]),
        lastClickedRow: 0,
        activeRow: 0,
      });

      expect(
        computeArrowNavigationSelection(emptyState, {
          direction: "up",
          shiftKey: true,
          rowCount: 5,
        }),
      ).toEqual({
        selectedRows: new Set([4]),
        lastClickedRow: 4,
        activeRow: 4,
      });
    });

    it("moves single-row selection down and up and clamps to bounds", () => {
      let state: SelectionState = {
        selectedRows: new Set([1]),
        lastClickedRow: 1,
        activeRow: 1,
      };

      state = computeArrowNavigationSelection(state, {
        direction: "down",
        shiftKey: false,
        rowCount: 3,
      });
      expect(state).toEqual({
        selectedRows: new Set([2]),
        lastClickedRow: 2,
        activeRow: 2,
      });

      // Clamped at bottom boundary
      const clampedDown = computeArrowNavigationSelection(state, {
        direction: "down",
        shiftKey: false,
        rowCount: 3,
      });
      expect(clampedDown).toBe(state);

      // Move back up to 0
      state = computeArrowNavigationSelection(state, {
        direction: "up",
        shiftKey: false,
        rowCount: 3,
      });
      state = computeArrowNavigationSelection(state, {
        direction: "up",
        shiftKey: false,
        rowCount: 3,
      });
      expect(state).toEqual({
        selectedRows: new Set([0]),
        lastClickedRow: 0,
        activeRow: 0,
      });

      // Clamped at top boundary
      const clampedUp = computeArrowNavigationSelection(state, {
        direction: "up",
        shiftKey: false,
        rowCount: 3,
      });
      expect(clampedUp).toBe(state);
    });

    it("expands downward, contracts back to anchor, and crosses anchor upward with Shift+Arrow", () => {
      let state: SelectionState = {
        selectedRows: new Set([2]),
        lastClickedRow: 2,
        activeRow: 2,
      };

      // Expand down: 2..3, then 2..4
      state = computeArrowNavigationSelection(state, {
        direction: "down",
        shiftKey: true,
        rowCount: 6,
      });
      expect(state).toEqual({
        selectedRows: new Set([2, 3]),
        lastClickedRow: 2,
        activeRow: 3,
      });

      state = computeArrowNavigationSelection(state, {
        direction: "down",
        shiftKey: true,
        rowCount: 6,
      });
      expect(state).toEqual({
        selectedRows: new Set([2, 3, 4]),
        lastClickedRow: 2,
        activeRow: 4,
      });

      // Contract back toward anchor: 2..3, then {2}
      state = computeArrowNavigationSelection(state, {
        direction: "up",
        shiftKey: true,
        rowCount: 6,
      });
      expect(state).toEqual({
        selectedRows: new Set([2, 3]),
        lastClickedRow: 2,
        activeRow: 3,
      });

      state = computeArrowNavigationSelection(state, {
        direction: "up",
        shiftKey: true,
        rowCount: 6,
      });
      expect(state).toEqual({
        selectedRows: new Set([2]),
        lastClickedRow: 2,
        activeRow: 2,
      });

      // Cross anchor and expand upward: 1..2, then 0..2
      state = computeArrowNavigationSelection(state, {
        direction: "up",
        shiftKey: true,
        rowCount: 6,
      });
      expect(state).toEqual({
        selectedRows: new Set([1, 2]),
        lastClickedRow: 2,
        activeRow: 1,
      });

      state = computeArrowNavigationSelection(state, {
        direction: "up",
        shiftKey: true,
        rowCount: 6,
      });
      expect(state).toEqual({
        selectedRows: new Set([0, 1, 2]),
        lastClickedRow: 2,
        activeRow: 0,
      });

      // Clamped at top boundary
      state = computeArrowNavigationSelection(state, {
        direction: "up",
        shiftKey: true,
        rowCount: 6,
      });
      expect(state).toEqual({
        selectedRows: new Set([0, 1, 2]),
        lastClickedRow: 2,
        activeRow: 0,
      });

      // Contract back downward from above anchor: 1..2
      state = computeArrowNavigationSelection(state, {
        direction: "down",
        shiftKey: true,
        rowCount: 6,
      });
      expect(state).toEqual({
        selectedRows: new Set([1, 2]),
        lastClickedRow: 2,
        activeRow: 1,
      });
    });

    it("collapses multi-row selection and resets anchor on plain ArrowDown/ArrowUp", () => {
      const rangeState: SelectionState = {
        selectedRows: new Set([2, 3, 4]),
        lastClickedRow: 2,
        activeRow: 4,
      };

      const afterDown = computeArrowNavigationSelection(rangeState, {
        direction: "down",
        shiftKey: false,
        rowCount: 6,
      });
      expect(afterDown).toEqual({
        selectedRows: new Set([5]),
        lastClickedRow: 5,
        activeRow: 5,
      });

      const afterUp = computeArrowNavigationSelection(rangeState, {
        direction: "up",
        shiftKey: false,
        rowCount: 6,
      });
      expect(afterUp).toEqual({
        selectedRows: new Set([3]),
        lastClickedRow: 3,
        activeRow: 3,
      });
    });

    it("continues Shift+Arrow from the clicked end of a Shift+click range", () => {
      const base: SelectionState = { selectedRows: new Set([1]), lastClickedRow: 1, activeRow: 1 };
      const afterShiftClick = computeNextSelection(base, {
        row: 3,
        shiftKey: true,
        metaKey: false,
        ctrlKey: false,
      });
      expect(afterShiftClick.activeRow).toBe(3);

      const afterShiftDown = computeArrowNavigationSelection(afterShiftClick, {
        direction: "down",
        shiftKey: true,
        rowCount: 6,
      });
      expect(afterShiftDown).toEqual({
        selectedRows: new Set([1, 2, 3, 4]),
        lastClickedRow: 1,
        activeRow: 4,
      });
    });

    it("prunes out-of-bounds activeRow in pruneSelectionForRowCount", () => {
      const state: SelectionState = {
        selectedRows: new Set([1, 4]),
        lastClickedRow: 1,
        activeRow: 4,
      };
      const pruned = pruneSelectionForRowCount(state, 3);
      expect(pruned).toEqual({
        selectedRows: new Set([1]),
        lastClickedRow: 1,
        activeRow: undefined,
      });
    });
  });
});
