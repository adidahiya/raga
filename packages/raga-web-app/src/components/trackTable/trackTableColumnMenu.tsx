import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from "@adahiya/raga-design-system";
import { memo, useCallback, useMemo } from "react";
import { IoOptionsOutline } from "react-icons/io5";

import { appStore } from "../../store/appStore";
import { TRACK_TABLE_COLUMN_DEFINITIONS, type TrackTableColumnId } from "./trackTableColumns";

export const TrackTableColumnMenu = memo(function TrackTableColumnMenu() {
  const showTrackTableThumbnails = appStore.use.showTrackTableThumbnails();
  const setShowTrackTableThumbnails = appStore.use.setShowTrackTableThumbnails();
  const trackTableHiddenColumns = appStore.use.trackTableHiddenColumns();
  const trackTableColumnWidths = appStore.use.trackTableColumnWidths();
  const setTrackTableColumnVisible = appStore.use.setTrackTableColumnVisible();
  const resetTrackTableColumns = appStore.use.resetTrackTableColumns();

  const hiddenSet = useMemo(() => new Set(trackTableHiddenColumns), [trackTableHiddenColumns]);

  const hasCustomizations =
    trackTableHiddenColumns.length > 0 ||
    Object.keys(trackTableColumnWidths).length > 0 ||
    !showTrackTableThumbnails;

  const handleColumnCheckedChange = useCallback(
    (columnId: TrackTableColumnId, checked: boolean) => {
      if (columnId === "artwork") {
        setShowTrackTableThumbnails(checked);
        if (checked) {
          setTrackTableColumnVisible("artwork", true);
        }
        return;
      }
      setTrackTableColumnVisible(columnId, checked);
    },
    [setShowTrackTableThumbnails, setTrackTableColumnVisible],
  );

  const handleResetToDefaults = useCallback(() => {
    resetTrackTableColumns();
    setShowTrackTableThumbnails(true);
  }, [resetTrackTableColumns, setShowTrackTableThumbnails]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          aria-label="Configure table columns"
          title="Configure columns"
          data-testid="track-table-columns-button"
        >
          <IoOptionsOutline size={14} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[196px]" data-testid="track-table-columns-menu">
        <DropdownMenuLabel>Columns</DropdownMenuLabel>
        {TRACK_TABLE_COLUMN_DEFINITIONS.map((column) => {
          const isVisible =
            column.id === "artwork"
              ? showTrackTableThumbnails && !hiddenSet.has("artwork")
              : !column.hideable || !hiddenSet.has(column.id);

          return (
            <DropdownMenuCheckboxItem
              key={column.id}
              checked={isVisible}
              disabled={!column.hideable}
              onSelect={(event) => {
                // Keep the menu open while toggling multiple columns.
                event.preventDefault();
              }}
              onCheckedChange={(checked) => {
                handleColumnCheckedChange(column.id, checked);
              }}
            >
              {column.menuLabel}
            </DropdownMenuCheckboxItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!hasCustomizations}
          onSelect={handleResetToDefaults}
          data-testid="track-table-columns-reset"
        >
          Reset to defaults
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
});
TrackTableColumnMenu.displayName = "TrackTableColumnMenu";
