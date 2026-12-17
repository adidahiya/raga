import type { GridColumn } from "@glideapps/glide-data-grid";

import { TrackPropertySortKey } from "../../common/trackPropertySortKey";
import { ALBUM_ART_COLUMN_WIDTH } from "./trackTableAlbumGroups";

export type TrackTableColumnId =
  | "index"
  | "artwork"
  | "bpm"
  | "name"
  | "artist"
  | "genre"
  | "rating"
  | "fileType"
  | "source"
  | "dateAdded";

export interface TrackTableColumnDefinition {
  readonly id: TrackTableColumnId;
  readonly title: string;
  readonly menuLabel: string;
  readonly sortKey?: TrackPropertySortKey;
  readonly hideable: boolean;
  readonly resizable: boolean;
  readonly defaultWidth: number;
  readonly defaultGrow?: number;
  readonly minWidth?: number;
  readonly maxWidth?: number;
}

export const TRACK_TABLE_MIN_RESIZABLE_COLUMN_WIDTH = 80;
export const TRACK_TABLE_MAX_RESIZABLE_COLUMN_WIDTH = 640;

export const TRACK_TABLE_COLUMN_DEFINITIONS: readonly TrackTableColumnDefinition[] = [
  {
    id: "index",
    title: "#",
    menuLabel: "Track #",
    sortKey: TrackPropertySortKey.INDEX,
    hideable: true,
    resizable: false,
    defaultWidth: 35,
  },
  {
    id: "artwork",
    title: "Album Art",
    menuLabel: "Album Art",
    hideable: true,
    resizable: false,
    defaultWidth: ALBUM_ART_COLUMN_WIDTH,
  },
  {
    id: "bpm",
    title: "BPM",
    menuLabel: "BPM",
    sortKey: TrackPropertySortKey.BPM,
    hideable: true,
    resizable: false,
    defaultWidth: 60,
  },
  {
    id: "name",
    title: "Name",
    menuLabel: "Name",
    sortKey: TrackPropertySortKey.NAME,
    hideable: false,
    resizable: true,
    defaultWidth: 200,
    defaultGrow: 1,
    minWidth: 100,
    maxWidth: TRACK_TABLE_MAX_RESIZABLE_COLUMN_WIDTH,
  },
  {
    id: "artist",
    title: "Artist",
    menuLabel: "Artist",
    sortKey: TrackPropertySortKey.ARTIST,
    hideable: true,
    resizable: true,
    defaultWidth: 200,
    defaultGrow: 1,
    minWidth: 100,
    maxWidth: TRACK_TABLE_MAX_RESIZABLE_COLUMN_WIDTH,
  },
  {
    id: "genre",
    title: "Genres",
    menuLabel: "Genres",
    sortKey: TrackPropertySortKey.GENRE,
    hideable: true,
    resizable: true,
    defaultWidth: 120,
    minWidth: TRACK_TABLE_MIN_RESIZABLE_COLUMN_WIDTH,
    maxWidth: 480,
  },
  {
    id: "rating",
    title: "Rating",
    menuLabel: "Rating",
    sortKey: TrackPropertySortKey.RATING,
    hideable: true,
    resizable: false,
    defaultWidth: 100,
  },
  {
    id: "fileType",
    title: "File Type",
    menuLabel: "File Type",
    sortKey: TrackPropertySortKey.FILETYPE,
    hideable: true,
    resizable: false,
    defaultWidth: 60,
  },
  {
    id: "source",
    title: "Source",
    menuLabel: "Source",
    sortKey: TrackPropertySortKey.FILESOURCE,
    hideable: true,
    resizable: false,
    defaultWidth: 95,
  },
  {
    id: "dateAdded",
    title: "Date",
    menuLabel: "Date Added",
    sortKey: TrackPropertySortKey.DATE_ADDED,
    hideable: true,
    resizable: false,
    defaultWidth: 80,
  },
];

const COLUMN_DEF_BY_ID: Record<TrackTableColumnId, TrackTableColumnDefinition> = Object.fromEntries(
  TRACK_TABLE_COLUMN_DEFINITIONS.map((def) => [def.id, def]),
) as Record<TrackTableColumnId, TrackTableColumnDefinition>;

export const TRACK_TABLE_COLUMN_SORT_KEY_BY_ID: Partial<
  Record<TrackTableColumnId, TrackPropertySortKey>
> = Object.fromEntries(
  TRACK_TABLE_COLUMN_DEFINITIONS.filter((def) => def.sortKey !== undefined).map((def) => [
    def.id,
    def.sortKey,
  ]),
);

export function isTrackTableColumnId(value: string | undefined): value is TrackTableColumnId {
  return value !== undefined && Object.prototype.hasOwnProperty.call(COLUMN_DEF_BY_ID, value);
}

export function getTrackTableColumnDefinition(
  columnId: TrackTableColumnId,
): TrackTableColumnDefinition {
  return COLUMN_DEF_BY_ID[columnId];
}

export function isTrackTableColumnHideable(columnId: TrackTableColumnId): boolean {
  return COLUMN_DEF_BY_ID[columnId].hideable;
}

export function isTrackTableColumnResizable(columnId: TrackTableColumnId): boolean {
  return COLUMN_DEF_BY_ID[columnId].resizable;
}

export function clampTrackTableColumnWidth(columnId: TrackTableColumnId, width: number): number {
  const def = COLUMN_DEF_BY_ID[columnId];
  const min = def.minWidth ?? TRACK_TABLE_MIN_RESIZABLE_COLUMN_WIDTH;
  const max = def.maxWidth ?? TRACK_TABLE_MAX_RESIZABLE_COLUMN_WIDTH;
  if (!Number.isFinite(width)) {
    return def.defaultWidth;
  }
  return Math.round(Math.max(min, Math.min(max, width)));
}

export interface BuildTrackTableColumnsOptions {
  numTracksInPlaylist: number;
  showAlbumArt: boolean;
  hiddenColumns: readonly TrackTableColumnId[];
  columnWidths: Partial<Record<TrackTableColumnId, number>>;
  sort: {
    sortKey: TrackPropertySortKey;
    reverse: boolean;
  };
}

export function buildTrackTableColumns({
  numTracksInPlaylist,
  showAlbumArt,
  hiddenColumns,
  columnWidths,
  sort,
}: BuildTrackTableColumnsOptions): GridColumn[] {
  const hiddenSet = new Set<TrackTableColumnId>(
    hiddenColumns.filter((id) => isTrackTableColumnId(id) && isTrackTableColumnHideable(id)),
  );
  const indexColumnWidth = Math.log10(Math.max(1, numTracksInPlaylist)) * 10 + 25;

  const columns: GridColumn[] = [];

  for (const def of TRACK_TABLE_COLUMN_DEFINITIONS) {
    if (def.id === "artwork" && !showAlbumArt) {
      continue;
    }
    if (def.hideable && hiddenSet.has(def.id)) {
      continue;
    }

    const icon =
      def.sortKey !== undefined && sort.sortKey === def.sortKey
        ? sort.reverse
          ? "sortDesc"
          : "sortAsc"
        : undefined;

    if (def.id === "index") {
      columns.push({
        id: def.id,
        title: def.title,
        width: indexColumnWidth,
        icon,
      });
      continue;
    }

    const customWidth = def.resizable ? columnWidths[def.id] : undefined;
    if (customWidth !== undefined && Number.isFinite(customWidth)) {
      columns.push({
        id: def.id,
        title: def.title,
        width: clampTrackTableColumnWidth(def.id, customWidth),
        icon,
      });
      continue;
    }

    const col: GridColumn = {
      id: def.id,
      title: def.title,
      width: def.defaultWidth,
      ...(def.defaultGrow !== undefined ? { grow: def.defaultGrow } : {}),
      ...(icon !== undefined ? { icon } : {}),
    };
    columns.push(col);
  }

  return columns;
}
