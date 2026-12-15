export interface SelectionState {
  selectedRows: Set<number>;
  lastClickedRow: number | undefined;
  activeRow?: number | undefined;
}

export interface SelectionAction {
  row: number;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}

export type ArrowNavigationDirection = "up" | "down";

export interface ArrowNavigationAction {
  direction: ArrowNavigationDirection;
  shiftKey: boolean;
  rowCount: number;
}

/** Creates a range of row indices (inclusive) */
export function createRowRange(start: number, end: number): number[] {
  const min = Math.min(start, end);
  const max = Math.max(start, end);
  const range: number[] = [];
  for (let i = min; i <= max; i++) {
    range.push(i);
  }
  return range;
}

/** Toggles a row in the selection set, returns new Set */
export function toggleRowInSelection(selectedRows: Set<number>, row: number): Set<number> {
  const newSelection = new Set(selectedRows);
  if (newSelection.has(row)) {
    newSelection.delete(row);
  } else {
    newSelection.add(row);
  }
  return newSelection;
}

/** Selects all visible rows (0..rowCount-1). */
export function selectAllRows(rowCount: number): SelectionState {
  if (rowCount <= 0) {
    return { selectedRows: new Set(), lastClickedRow: undefined, activeRow: undefined };
  }
  const selectedRows = new Set<number>();
  for (let i = 0; i < rowCount; i++) {
    selectedRows.add(i);
  }
  return {
    selectedRows,
    lastClickedRow: rowCount - 1,
    activeRow: rowCount - 1,
  };
}

/** Prunes any selected row indices that fall outside `[0, rowCount)`. */
export function pruneSelectionForRowCount(
  currentState: SelectionState,
  rowCount: number,
): SelectionState {
  if (
    currentState.selectedRows.size === 0 &&
    currentState.lastClickedRow === undefined &&
    currentState.activeRow === undefined
  ) {
    return currentState;
  }

  let changed = false;
  const nextRows = new Set<number>();
  for (const row of currentState.selectedRows) {
    if (row >= 0 && row < rowCount) {
      nextRows.add(row);
    } else {
      changed = true;
    }
  }

  const nextLastClicked =
    currentState.lastClickedRow !== undefined &&
    currentState.lastClickedRow >= 0 &&
    currentState.lastClickedRow < rowCount
      ? currentState.lastClickedRow
      : undefined;

  const nextActiveRow =
    currentState.activeRow !== undefined &&
    currentState.activeRow >= 0 &&
    currentState.activeRow < rowCount
      ? currentState.activeRow
      : undefined;

  if (
    !changed &&
    nextLastClicked === currentState.lastClickedRow &&
    nextActiveRow === currentState.activeRow
  ) {
    return currentState;
  }

  return {
    selectedRows: nextRows,
    lastClickedRow: nextLastClicked,
    activeRow: nextActiveRow,
  };
}

/** Resolves selected row indices to track IDs in table display order. */
export function getSelectedTrackIds(
  selectedRows: Set<number>,
  sortedTrackIds: readonly number[],
): number[] {
  if (selectedRows.size === 0 || sortedTrackIds.length === 0) {
    return [];
  }
  const sortedRowIndices = Array.from(selectedRows)
    .filter((row) => row >= 0 && row < sortedTrackIds.length)
    .sort((a, b) => a - b);

  return sortedRowIndices.map((row) => sortedTrackIds[row]);
}

/**
 * Collapses selected row indices into sorted half-open `[start, endExclusive)` slices
 * for efficient `CompactSelection` construction in glide-data-grid.
 */
export function getContiguousRowSlices(selectedRows: Set<number>): [number, number][] {
  if (selectedRows.size === 0) {
    return [];
  }
  const sortedRows = Array.from(selectedRows).sort((a, b) => a - b);
  const slices: [number, number][] = [];
  let runStart = sortedRows[0];
  let runEnd = sortedRows[0];

  for (let i = 1; i < sortedRows.length; i++) {
    const row = sortedRows[i];
    if (row === runEnd + 1) {
      runEnd = row;
    } else {
      slices.push([runStart, runEnd + 1]);
      runStart = row;
      runEnd = row;
    }
  }
  slices.push([runStart, runEnd + 1]);

  return slices;
}

/** Computes the next selection state based on a click action */
export function computeNextSelection(
  currentState: SelectionState,
  action: SelectionAction,
): SelectionState {
  const { selectedRows, lastClickedRow } = currentState;
  const { row, shiftKey, metaKey, ctrlKey } = action;
  const isModifierClick = metaKey || ctrlKey;

  if (shiftKey && lastClickedRow !== undefined) {
    const range = createRowRange(lastClickedRow, row);
    const newSelection = new Set(selectedRows);
    for (const r of range) {
      newSelection.add(r);
    }
    return { selectedRows: newSelection, lastClickedRow, activeRow: row };
  } else if (isModifierClick) {
    return {
      selectedRows: toggleRowInSelection(selectedRows, row),
      lastClickedRow: row,
      activeRow: row,
    };
  } else {
    return {
      selectedRows: new Set([row]),
      lastClickedRow: row,
      activeRow: row,
    };
  }
}

/**
 * Computes the next selection state for ArrowUp / ArrowDown (and Shift+ArrowUp / Shift+ArrowDown).
 * Plain arrows move single-row selection and reset the anchor; Shift+arrows keep the anchor
 * fixed and set selection to the contiguous range `[min(anchor, active), max(anchor, active)]`.
 */
export function computeArrowNavigationSelection(
  currentState: SelectionState,
  action: ArrowNavigationAction,
): SelectionState {
  const { direction, shiftKey, rowCount } = action;
  if (rowCount <= 0) {
    return currentState.selectedRows.size === 0 &&
      currentState.lastClickedRow === undefined &&
      currentState.activeRow === undefined
      ? currentState
      : { selectedRows: new Set(), lastClickedRow: undefined, activeRow: undefined };
  }

  const { selectedRows, lastClickedRow, activeRow } = currentState;

  if (selectedRows.size === 0) {
    const initialRow = direction === "down" ? 0 : rowCount - 1;
    return {
      selectedRows: new Set([initialRow]),
      lastClickedRow: initialRow,
      activeRow: initialRow,
    };
  }

  let fallbackRow = 0;
  let hasFallback = false;
  for (const row of selectedRows) {
    if (row >= 0 && row < rowCount) {
      if (!hasFallback || (direction === "down" ? row > fallbackRow : row < fallbackRow)) {
        fallbackRow = row;
        hasFallback = true;
      }
    }
  }

  const anchor =
    lastClickedRow !== undefined && lastClickedRow >= 0 && lastClickedRow < rowCount
      ? lastClickedRow
      : hasFallback
        ? fallbackRow
        : direction === "down"
          ? 0
          : rowCount - 1;

  const currentActive =
    activeRow !== undefined && activeRow >= 0 && activeRow < rowCount ? activeRow : anchor;

  const delta = direction === "down" ? 1 : -1;
  const nextActive = Math.max(0, Math.min(rowCount - 1, currentActive + delta));

  if (shiftKey) {
    const nextRows = new Set(createRowRange(anchor, nextActive));
    return {
      selectedRows: nextRows,
      lastClickedRow: anchor,
      activeRow: nextActive,
    };
  }

  if (
    selectedRows.size === 1 &&
    selectedRows.has(nextActive) &&
    lastClickedRow === nextActive &&
    activeRow === nextActive
  ) {
    return currentState;
  }

  return {
    selectedRows: new Set([nextActive]),
    lastClickedRow: nextActive,
    activeRow: nextActive,
  };
}
