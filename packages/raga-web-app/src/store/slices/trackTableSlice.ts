import { TrackPropertySortKey } from "../../common/trackPropertySortKey";
import {
  clampTrackTableColumnWidth,
  isTrackTableColumnHideable,
  isTrackTableColumnResizable,
  TRACK_TABLE_COLUMN_DEFINITIONS,
  type TrackTableColumnId,
} from "../../components/trackTable/trackTableColumns";
import type { AppStoreSliceCreator } from "../zustandUtils";

export interface TrackTableSortState {
  sortKey: TrackPropertySortKey;
  reverse: boolean;
}

export interface TrackTableState {
  trackTableFilterVisible: boolean;
  trackTableSort: TrackTableSortState;
  trackTableHiddenColumns: TrackTableColumnId[];
  trackTableColumnWidths: Partial<Record<TrackTableColumnId, number>>;
}

export interface TrackTableActions {
  setTrackTableFilterVisible: (isVisible: boolean) => void;
  setTrackTableSort: (sort: TrackTableSortState) => void;
  setTrackTableColumnVisible: (columnId: TrackTableColumnId, visible: boolean) => void;
  toggleTrackTableColumnVisibility: (columnId: TrackTableColumnId) => void;
  setTrackTableColumnWidth: (columnId: TrackTableColumnId, width: number) => void;
  resetTrackTableColumns: () => void;
}

export const createTrackTableSlice: AppStoreSliceCreator<TrackTableState & TrackTableActions> = (
  set,
  _get,
) => ({
  trackTableFilterVisible: false,

  trackTableSort: { sortKey: TrackPropertySortKey.INDEX, reverse: false },

  trackTableHiddenColumns: [],

  trackTableColumnWidths: {},

  setTrackTableFilterVisible: (isVisible) => {
    set({ trackTableFilterVisible: isVisible });
  },

  setTrackTableSort: (newSort) => {
    set({ trackTableSort: newSort });
  },

  setTrackTableColumnVisible: (columnId, visible) => {
    if (!visible && !isTrackTableColumnHideable(columnId)) {
      return;
    }

    set((state) => {
      const hidden = state.trackTableHiddenColumns;
      if (visible) {
        state.trackTableHiddenColumns = hidden.filter((id) => id !== columnId);
      } else if (!hidden.includes(columnId)) {
        const remainingVisibleCount = TRACK_TABLE_COLUMN_DEFINITIONS.length - hidden.length - 1;
        if (remainingVisibleCount < 1) {
          return;
        }
        hidden.push(columnId);
      }
    });
  },

  toggleTrackTableColumnVisibility: (columnId) => {
    set((state) => {
      const hidden = state.trackTableHiddenColumns;
      const isCurrentlyHidden = hidden.includes(columnId);
      if (isCurrentlyHidden) {
        state.trackTableHiddenColumns = hidden.filter((id) => id !== columnId);
      } else if (isTrackTableColumnHideable(columnId)) {
        const remainingVisibleCount = TRACK_TABLE_COLUMN_DEFINITIONS.length - hidden.length - 1;
        if (remainingVisibleCount < 1) {
          return;
        }
        hidden.push(columnId);
      }
    });
  },

  setTrackTableColumnWidth: (columnId, width) => {
    if (!isTrackTableColumnResizable(columnId) || !Number.isFinite(width)) {
      return;
    }
    const clampedWidth = clampTrackTableColumnWidth(columnId, width);
    set((state) => {
      state.trackTableColumnWidths[columnId] = clampedWidth;
    });
  },

  resetTrackTableColumns: () => {
    set({
      trackTableHiddenColumns: [],
      trackTableColumnWidths: {},
    });
  },
});
