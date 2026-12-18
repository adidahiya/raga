import "@glideapps/glide-data-grid/dist/index.css";

import {
  type NativePlaylist,
  type NativeTrack,
  type TrackDefinition,
  UtilityRpcChannel,
} from "@adahiya/raga-types";
import {
  type CellClickedEventArgs,
  CompactSelection,
  type CustomCell,
  type CustomRenderer,
  DataEditor,
  type DataEditorRef,
  type DrawCellCallback,
  type GridCell,
  GridCellKind,
  type GridColumn,
  type GridMouseEventArgs,
  type GridSelection,
  type HeaderClickedEventArgs,
  type Item,
  type ProvideEditorCallback,
  type Theme as GridTheme,
} from "@glideapps/glide-data-grid";
import classNames from "classnames";
import { run } from "effection";
import { unique } from "radash";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Roarr as log } from "roarr";
import { useResizeObserver } from "usehooks-ts";
import { useShallow } from "zustand/shallow";

import { TRACK_TABLE_HEADER_HEIGHT, TRACK_TABLE_ROW_HEIGHT } from "../../common/constants";
import { ClientErrors } from "../../common/errorMessages";
import { TrackPropertySortKey } from "../../common/trackPropertySortKey";
import { getTrackFileSource, getTrackFileType } from "../../common/trackUtils";
import { appStore, useAppStore } from "../../store/appStore";
import EmptyState from "../common/emptyState";
import { resolveArtworkUrl } from "../inspector/trackInspectorPanel";
import styles from "./trackTable.module.scss";
import { TrackTableActionsDrawer } from "./trackTableActionsDrawer";
import {
  ALBUM_ART_CELL_PADDING,
  ALBUM_ART_SQUARE_SIZE,
  buildTrackTableLayout,
} from "./trackTableAlbumGroups";
import { TrackTableColumnMenu } from "./trackTableColumnMenu";
import {
  buildTrackTableColumns,
  clampTrackTableColumnWidth,
  isTrackTableColumnId,
  isTrackTableColumnResizable,
  TRACK_TABLE_COLUMN_SORT_KEY_BY_ID,
  TRACK_TABLE_MAX_RESIZABLE_COLUMN_WIDTH,
  TRACK_TABLE_MIN_RESIZABLE_COLUMN_WIDTH,
  type TrackTableColumnId,
} from "./trackTableColumns";
import { TrackTableFilterBar } from "./trackTableFilterBar";
import {
  type ArrowNavigationDirection,
  computeArrowNavigationSelection,
  computeNextSelection,
  getContiguousRowSlices,
  getSelectedTrackIds,
  pruneSelectionForRowCount,
  selectAllRows,
  type SelectionState,
} from "./trackTableSelection";
import { sortTracksByDateAddedGroupedByDay } from "./trackTableSort";
import useTrackTableContextMenu from "./useTrackTableContextMenu";
import useTrackTableHotkeys from "./useTrackTableHotkeys";

// INTERFACES
// -------------------------------------------------------------------------------------------------

export interface TrackTableProps {
  playlistId: string;
}

interface TrackDefinitionNode extends TrackDefinition {
  id: number;
  indexInPlaylist: number;
  artworkHash?: string | null;
  isFlaggedFormat?: boolean;
}

interface RatingCellData {
  kind: "rating";
  trackId: number;
  rating: number;
}

type RatingCell = CustomCell<RatingCellData>;

interface BadgeCellData {
  kind: "badge";
  value: string;
  colorKey: string;
  interactive?: boolean;
}

type BadgeCell = CustomCell<BadgeCellData>;

interface AlbumArtCellData {
  kind: "albumArt";
  artworkUrl: string | null;
  rowOffsetY: number;
  showPlaceholder: boolean;
}

type AlbumArtCell = CustomCell<AlbumArtCellData>;

// CONFIGURATION
// -------------------------------------------------------------------------------------------------

const sortFns: Record<
  TrackPropertySortKey,
  (a: TrackDefinitionNode, b: TrackDefinitionNode) => number
> = {
  [TrackPropertySortKey.INDEX]: (a, b) => a.indexInPlaylist - b.indexInPlaylist,
  [TrackPropertySortKey.NAME]: (a, b) => (a.Name ?? "").localeCompare(b.Name ?? ""),
  [TrackPropertySortKey.ARTIST]: (a, b) => (a.Artist ?? "").localeCompare(b.Artist ?? ""),
  [TrackPropertySortKey.BPM]: (a, b) => (a.BPM ?? 0) - (b.BPM ?? 0),
  [TrackPropertySortKey.GENRE]: (a, b) => (a.Genre ?? "").localeCompare(b.Genre ?? ""),
  [TrackPropertySortKey.RATING]: (a, b) => (a.Rating ?? 0) - (b.Rating ?? 0),
  [TrackPropertySortKey.FILETYPE]: (a, b) =>
    (getTrackFileType(a) ?? "").localeCompare(getTrackFileType(b) ?? ""),
  [TrackPropertySortKey.FILESOURCE]: (a, b) =>
    getTrackFileSource(a).localeCompare(getTrackFileSource(b)),
  [TrackPropertySortKey.DATE_ADDED]: (a, b) =>
    (a["Date Added"]?.getTime() ?? 0) - (b["Date Added"]?.getTime() ?? 0),
};

const DATA_EDITOR_KEYBINDINGS = {
  selectAll: false,
  goUpCell: false,
  goDownCell: false,
  selectGrowUp: false,
  selectGrowDown: false,
} as const;

// Custom header icons for sort indicators (IoCaretUp/IoCaretDown from react-icons/io5)
const headerIcons: Record<string, (props: { fgColor: string; bgColor: string }) => string> = {
  sortAsc: ({ fgColor }) =>
    `<svg width="12" height="12" viewBox="0 0 512 512" fill="${fgColor}" xmlns="http://www.w3.org/2000/svg">
      <path d="M414 321.94L274.22 158.82a24 24 0 00-36.44 0L98 321.94c-13.34 15.57-2.28 39.62 18.22 39.62h279.6c20.5 0 31.56-24.05 18.18-39.62z"/>
    </svg>`,
  sortDesc: ({ fgColor }) =>
    `<svg width="12" height="12" viewBox="0 0 512 512" fill="${fgColor}" xmlns="http://www.w3.org/2000/svg">
      <path d="M98 190.06l139.78 163.12a24 24 0 0036.44 0L414 190.06c13.34-15.57 2.28-39.62-18.22-39.62H116.18C95.68 150.44 84.62 174.49 98 190.06z"/>
    </svg>`,
};

// Custom cell renderer for interactive rating stars
const RATING_CELL_KIND = "rating" as const;

// Star SVG path (24x24 viewBox)
const STAR_PATH = new Path2D(
  "M12 17.75l-6.172 3.245l1.179 -6.873l-5 -4.867l6.9 -1l3.086 -6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z",
);
const STAR_VIEWBOX_SIZE = 24;

function isRatingCell(cell: CustomCell): cell is RatingCell {
  const data = cell.data as unknown;
  return (
    typeof data === "object" &&
    data !== null &&
    "kind" in data &&
    (data as { kind: string }).kind === RATING_CELL_KIND
  );
}

interface CanvasTokens {
  surface0: string;
  surface1: string;
  surface2: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textDisabled: string;
  borderSubtle: string;
  borderDefault: string;
  borderStrong: string;
  accent200: string;
  accent500: string;
  semanticInfo: string;
  semanticSuccess: string;
  semanticWarning: string;
  semanticDanger: string;
  fgOnAccent: string;
  fontSans: string;
}

const TOKEN_NAMES: Record<keyof CanvasTokens, string> = {
  surface0: "--surface-0",
  surface1: "--surface-1",
  surface2: "--surface-2",
  textPrimary: "--text-primary",
  textSecondary: "--text-secondary",
  textMuted: "--text-muted",
  textDisabled: "--text-disabled",
  borderSubtle: "--border-subtle",
  borderDefault: "--border-default",
  borderStrong: "--border-strong",
  accent200: "--accent-200",
  accent500: "--accent-500",
  semanticInfo: "--semantic-info",
  semanticSuccess: "--semantic-success",
  semanticWarning: "--semantic-warning",
  semanticDanger: "--semantic-danger",
  fgOnAccent: "--fg-on-accent",
  fontSans: "--font-sans",
};

const FALLBACK_TOKENS: CanvasTokens = {
  surface0: "#101114",
  surface1: "#16171a",
  surface2: "#1c1d22",
  textPrimary: "#f5f5f7",
  textSecondary: "#c9cad0",
  textMuted: "#8b8d96",
  textDisabled: "#5a5c64",
  borderSubtle: "rgba(255,255,255,0.05)",
  borderDefault: "rgba(255,255,255,0.09)",
  borderStrong: "rgba(255,255,255,0.16)",
  accent200: "#b8c0ff",
  accent500: "#5b6cff",
  semanticInfo: "#60a5fa",
  semanticSuccess: "#4ade80",
  semanticWarning: "#fbbf24",
  semanticDanger: "#f87171",
  fgOnAccent: "#ffffff",
  fontSans: "Archivo, system-ui, sans-serif",
};

function readCanvasTokens(): CanvasTokens {
  if (typeof window === "undefined") return FALLBACK_TOKENS;
  const cs = getComputedStyle(document.documentElement);
  const out = {} as CanvasTokens;
  for (const key of Object.keys(TOKEN_NAMES) as (keyof CanvasTokens)[]) {
    const v = cs.getPropertyValue(TOKEN_NAMES[key]).trim();
    out[key] = v !== "" ? v : FALLBACK_TOKENS[key];
  }
  return out;
}

function useCanvasTokens(): CanvasTokens {
  const [tokens, setTokens] = useState<CanvasTokens>(readCanvasTokens);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const refresh = () => {
      setTokens(readCanvasTokens());
    };
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    refresh();
    return () => {
      observer.disconnect();
    };
  }, []);
  return tokens;
}

function withHexAlpha(color: string, alpha: number): string {
  if (!color.startsWith("#") || color.length !== 7) {
    return color;
  }
  const a = Math.max(0, Math.min(255, Math.round(alpha)));
  return color + a.toString(16).padStart(2, "0");
}

const getRatingCellRenderer = (tokens: CanvasTokens): CustomRenderer<RatingCell> => ({
  kind: GridCellKind.Custom,
  isMatch: isRatingCell,
  draw: (args, cell) => {
    const { ctx, rect, theme, hoverX, hoverY, overrideCursor } = args;
    // Ensure rating is clamped to 0-5 range
    const rating = Math.max(0, Math.min(5, cell.data.rating));

    // Calculate star size to fit top row band height with padding
    const padding = theme.cellVerticalPadding;
    const bandHeight = Math.min(rect.height, TRACK_TABLE_ROW_HEIGHT);
    const starSize = bandHeight - padding * 2;
    const scale = starSize / STAR_VIEWBOX_SIZE;

    // Align stars left with horizontal padding (reduced by 2px for rating cell)
    const paddingOffset = theme.cellHorizontalPadding - 2;
    const startX = rect.x + paddingOffset;
    const startY = rect.y + padding;

    // Calculate hovered star (for preview effect), only within the top star band
    let hoveredStar = -1;
    const isWithinStarBand = hoverY === undefined || hoverY <= TRACK_TABLE_ROW_HEIGHT;
    if (hoverX !== undefined && isWithinStarBand) {
      const hoverRelativeX = hoverX - paddingOffset;
      hoveredStar = Math.ceil(hoverRelativeX / starSize);
      hoveredStar = Math.max(0, Math.min(5, hoveredStar));
      // Set pointer cursor when hovering
      overrideCursor?.("pointer");
    }

    ctx.save();

    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.translate(startX + i * starSize, startY);
      ctx.scale(scale, scale);

      const starIndex = i + 1;
      const isHovering = hoveredStar > 0;
      const isHoverPreview = isHovering && starIndex <= hoveredStar;
      const isFilled = starIndex <= rating;

      if (isHoverPreview) {
        ctx.fillStyle = tokens.semanticWarning;
        ctx.globalAlpha = 0.5;
      } else if (isFilled) {
        ctx.fillStyle = tokens.semanticWarning;
        ctx.globalAlpha = 1.0;
      } else {
        ctx.fillStyle = tokens.borderStrong;
        ctx.globalAlpha = 1.0;
      }

      ctx.fill(STAR_PATH);
      ctx.restore();
    }

    ctx.restore();
  },
  needsHover: true,
  needsHoverPosition: true,
  onClick: (args) => {
    const { bounds, posX, posY, cell, theme } = args;
    // Ignore clicks in the expanded vertical whitespace below the star band
    if (posY > TRACK_TABLE_ROW_HEIGHT) {
      return undefined;
    }
    // Calculate star size matching the draw function
    const padding = theme.cellVerticalPadding;
    const bandHeight = Math.min(bounds.height, TRACK_TABLE_ROW_HEIGHT);
    const starSize = bandHeight - padding * 2;
    // Match the reduced padding in draw function
    const startX = theme.cellHorizontalPadding - 2;

    // Calculate which star was clicked (1-5) based on X position relative to star area
    const clickX = posX - startX;
    const clickedStar = Math.ceil(clickX / starSize);
    const newRating = Math.max(0, Math.min(5, clickedStar));

    // Persist the rating change via app store
    void run(function* () {
      const setTrackRating = appStore.getState().setTrackRating;
      yield* setTrackRating(cell.data.trackId, newRating * 20);
    });

    // Return updated cell
    return { ...cell, data: { ...cell.data, rating: newRating } };
  },
});

// Custom cell renderer for badge/pill-styled cells (File Type, Source)
const BADGE_CELL_KIND = "badge" as const;

// Color mappings for badge cells
const BADGE_COLORS = {
  // File types
  mp3: "blue",
  m4a: "red",
  aac: "red",
  aif: "gold",
  aiff: "gold",
  wav: "gold",
  flac: "green",
  // Sources
  soulseek: "green",
  bandcamp: "blue",
  other: "gray",
} as const;

function isBadgeCell(cell: CustomCell): cell is BadgeCell {
  const data = cell.data as unknown;
  return (
    typeof data === "object" &&
    data !== null &&
    "kind" in data &&
    (data as { kind: string }).kind === BADGE_CELL_KIND
  );
}

const getBadgeCellRenderer = (tokens: CanvasTokens): CustomRenderer<BadgeCell> => ({
  kind: GridCellKind.Custom,
  isMatch: isBadgeCell,
  draw: (args, cell) => {
    const { ctx, rect, theme, hoverAmount, overrideCursor } = args;
    const { value, colorKey, interactive } = cell.data;

    // Set pointer cursor for interactive badges
    if (interactive) {
      overrideCursor?.("pointer");
    }

    const baseAlpha = 64;
    const hoverAlpha = interactive
      ? Math.min(255, baseAlpha + Math.round(hoverAmount * 80))
      : baseAlpha;

    let baseColor: string;
    switch (colorKey) {
      case "blue":
        baseColor = tokens.semanticInfo;
        break;
      case "gold":
        baseColor = tokens.semanticWarning;
        break;
      case "green":
        baseColor = tokens.semanticSuccess;
        break;
      case "red":
        baseColor = tokens.semanticDanger;
        break;
      case "gray":
      default:
        baseColor = tokens.textMuted;
        break;
    }

    const bgColor = withHexAlpha(baseColor, hoverAlpha);
    const textColor = baseColor;
    const label = value.toUpperCase();

    // Measure text with a compact bold badge font so pills sit cleanly inside 24px rows
    ctx.save();
    ctx.font = `600 10px ${theme.fontFamily}`;
    const textMetrics = ctx.measureText(label);
    const textWidth = textMetrics.width;

    // Pill dimensions
    const pillHeight = Math.min(18, rect.height - theme.cellVerticalPadding * 2);
    const pillWidth = textWidth + 12; // 6px padding on each side
    const pillRadius = 4;

    // Center the pill horizontally and vertically in the cell
    const pillX = rect.x + (rect.width - pillWidth) / 2;
    const pillY = rect.y + (rect.height - pillHeight) / 2;

    // Draw rounded rectangle (pill shape)
    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillWidth, pillHeight, pillRadius);
    ctx.fill();

    // Draw text centered in pill
    ctx.fillStyle = textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, pillX + pillWidth / 2, pillY + pillHeight / 2 + 0.5);

    ctx.restore();
  },
  needsHover: true,
});

const ALBUM_ART_CELL_KIND = "albumArt" as const;
const ALBUM_ART_CORNER_RADIUS = 4;

function isAlbumArtCell(cell: CustomCell): cell is AlbumArtCell {
  const data = cell.data as unknown;
  return (
    typeof data === "object" &&
    data !== null &&
    "kind" in data &&
    (data as { kind: string }).kind === ALBUM_ART_CELL_KIND
  );
}

const getAlbumArtCellRenderer = (tokens: CanvasTokens): CustomRenderer<AlbumArtCell> => ({
  kind: GridCellKind.Custom,
  isMatch: isAlbumArtCell,
  draw: (args, cell) => {
    const { ctx, rect, col, row, imageLoader, highlighted, cellFillColor } = args;
    const { artworkUrl, rowOffsetY, showPlaceholder } = cell.data;

    // Paint a clean gutter background for unselected rows so zebra striping and hover do not
    // cut across spanning album art, while allowing selection highlights to cover the full row.
    ctx.save();
    ctx.fillStyle = highlighted ? cellFillColor : tokens.surface0;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

    const artSize = Math.floor(
      Math.min(ALBUM_ART_SQUARE_SIZE, rect.width - ALBUM_ART_CELL_PADDING * 2),
    );
    const artTopY = Math.round(rect.y - rowOffsetY + ALBUM_ART_CELL_PADDING);
    const artBottomY = artTopY + artSize;

    // Rows below the square cover in long albums only need the clean gutter fill.
    if (artSize <= 0 || artBottomY <= rect.y || artTopY >= rect.y + rect.height) {
      ctx.restore();
      return;
    }

    // Clip to this row's cell rect so drawing the full cover at artTopY renders
    // the exact vertical slice seamlessly across consecutive rows.
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();

    const artX = Math.round(rect.x + (rect.width - artSize) / 2);
    const img = artworkUrl !== null ? imageLoader.loadOrGetImage(artworkUrl, col, row) : undefined;

    if (img !== undefined && img.width > 0 && img.height > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(artX, artTopY, artSize, artSize, ALBUM_ART_CORNER_RADIUS);
      ctx.clip();

      // Cover-fit so non-square artwork fills the square without distortion,
      // aligned to device pixels with high-quality resampling for Retina sharpness.
      const dpr = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
      const snapToDevicePixel = (value: number) => Math.round(value * dpr) / dpr;
      const scale = Math.max(artSize / img.width, artSize / img.height);
      const drawW = snapToDevicePixel(img.width * scale);
      const drawH = snapToDevicePixel(img.height * scale);
      const drawX = snapToDevicePixel(artX + (artSize - drawW) / 2);
      const drawY = snapToDevicePixel(artTopY + (artSize - drawH) / 2);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
      ctx.restore();

      ctx.strokeStyle = tokens.borderDefault;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(artX + 0.5, artTopY + 0.5, artSize - 1, artSize - 1, ALBUM_ART_CORNER_RADIUS);
      ctx.stroke();
    } else if (showPlaceholder) {
      ctx.fillStyle = tokens.surface1;
      ctx.beginPath();
      ctx.roundRect(artX, artTopY, artSize, artSize, ALBUM_ART_CORNER_RADIUS);
      ctx.fill();

      ctx.strokeStyle = tokens.borderDefault;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(artX + 0.5, artTopY + 0.5, artSize - 1, artSize - 1, ALBUM_ART_CORNER_RADIUS);
      ctx.stroke();

      // Subtle centered vinyl disc mark for missing/loading album artwork
      const centerX = artX + artSize / 2;
      const centerY = artTopY + artSize / 2;
      ctx.strokeStyle = tokens.borderStrong;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(centerX, centerY, Math.round(artSize * 0.24), 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = tokens.textDisabled;
      ctx.beginPath();
      ctx.arc(centerX, centerY, Math.round(artSize * 0.08), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  },
});

// COMPONENTS
// -------------------------------------------------------------------------------------------------

const TrackTable = memo(({ playlistId }: TrackTableProps) => {
  const allTrackDefNodes = useTrackDefinitionNodes(playlistId);
  const numTracksInPlaylist = allTrackDefNodes.nodes.length;
  const containerElement = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<DataEditorRef | null>(null);
  const { width: containerWidth = 0 } = useResizeObserver({
    // @ts-expect-error - incompatible with stricter React 19 types
    ref: containerElement,
    box: "border-box",
  });

  // filter trackDefNodes based on filterQuery value
  const [filterQuery, setFilterQuery] = useState<string>("");
  const clearFilterQuery = useCallback(() => {
    setFilterQuery("");
  }, []);

  // Track hovered row for hover styling
  const [hoveredRow, setHoveredRow] = useState<number | undefined>(undefined);
  const filteredTrackDefNodes = useMemo(() => {
    if (filterQuery.trim() === "") {
      return allTrackDefNodes;
    }

    return {
      nodes: allTrackDefNodes.nodes.filter((track) => {
        const query = filterQuery.toLowerCase();
        return (
          (track.Name ?? "").toLowerCase().includes(query) ||
          (track.Artist ?? "").toLowerCase().includes(query) ||
          (track.Album ?? "").toLowerCase().includes(query)
        );
      }),
    };
  }, [filterQuery, allTrackDefNodes]);

  // Column definitions & native collection state
  const showTrackTableThumbnails = appStore.use.showTrackTableThumbnails();
  const trackTableHiddenColumns = appStore.use.trackTableHiddenColumns();
  const setTrackTableColumnWidth = appStore.use.setTrackTableColumnWidth();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const selectedCollectionId = appStore.use.selectedCollectionId();
  const playlistsById = appStore.use.playlistsById();
  const libraryPlaylists = appStore.use.libraryPlaylists();
  const showAlbumArt = showTrackTableThumbnails && !trackTableHiddenColumns.includes("artwork");

  const [liveColumnWidths, setLiveColumnWidths] = useState<
    Partial<Record<TrackTableColumnId, number>>
  >({});
  const isResizingColumnRef = useRef(false);

  const columns = useColumns(numTracksInPlaylist, showAlbumArt, liveColumnWidths);

  const handleColumnResizeStart = useCallback((column: GridColumn) => {
    if (!isTrackTableColumnId(column.id) || !isTrackTableColumnResizable(column.id)) {
      isResizingColumnRef.current = false;
      return;
    }
    isResizingColumnRef.current = true;
  }, []);

  const handleColumnResize = useCallback(
    (column: GridColumn, _newSize: number, _colIndex: number, newSizeWithGrow: number) => {
      if (!isTrackTableColumnId(column.id) || !isTrackTableColumnResizable(column.id)) {
        return;
      }
      const clampedWidth = clampTrackTableColumnWidth(column.id, newSizeWithGrow);
      if (isResizingColumnRef.current) {
        setLiveColumnWidths((prev) =>
          prev[column.id as TrackTableColumnId] === clampedWidth
            ? prev
            : { ...prev, [column.id as TrackTableColumnId]: clampedWidth },
        );
      } else {
        // Double-click auto-resize invokes onColumnResize without onColumnResizeStart/End.
        setTrackTableColumnWidth(column.id, clampedWidth);
      }
    },
    [setTrackTableColumnWidth],
  );

  const handleColumnResizeEnd = useCallback(
    (column: GridColumn, _newSize: number, _colIndex: number, newSizeWithGrow: number) => {
      const wasResizing = isResizingColumnRef.current;
      isResizingColumnRef.current = false;
      if (!isTrackTableColumnId(column.id) || !isTrackTableColumnResizable(column.id)) {
        return;
      }
      const colId = column.id;
      const clampedWidth = clampTrackTableColumnWidth(colId, newSizeWithGrow);
      if (wasResizing) {
        setLiveColumnWidths((prev) => {
          if (!(colId in prev)) {
            return prev;
          }
          const next = { ...prev };
          // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
          delete next[colId];
          return next;
        });
      }
      setTrackTableColumnWidth(colId, clampedWidth);
    },
    [setTrackTableColumnWidth],
  );

  // Table interactions
  const {
    layout,
    sortedTrackIds,
    selectedTrackIds,
    selection,
    handleHeaderClick,
    handleCellClicked,
    clearSelection,
    selectAll,
    navigateByArrow,
  } = useTableInteractions(playlistId, filteredTrackDefNodes, columns, showAlbumArt);

  const setInspectedTrackIds = appStore.use.setInspectedTrackIds();
  useEffect(() => {
    setInspectedTrackIds(selectedTrackIds);
  }, [selectedTrackIds, setInspectedTrackIds]);

  const audioFilesServerStatus = appStore.use.audioFilesServerStatus();
  const enqueueTracksForAnalysis = appStore.use.enqueueTracksForAnalysis();
  const enqueueTracksForGenreFetch = appStore.use.enqueueTracksForGenreFetch();
  const handleAnalyzeSelected = useCallback(() => {
    if (audioFilesServerStatus !== "started" || selectedTrackIds.length === 0) {
      return;
    }
    enqueueTracksForAnalysis(selectedTrackIds);
  }, [audioFilesServerStatus, enqueueTracksForAnalysis, selectedTrackIds]);

  const handleFetchGenresSelected = useCallback(() => {
    if (audioFilesServerStatus !== "started" || selectedTrackIds.length === 0) {
      return;
    }
    enqueueTracksForGenreFetch(selectedTrackIds);
  }, [audioFilesServerStatus, enqueueTracksForGenreFetch, selectedTrackIds]);

  const handleArrowNavigate = useCallback(
    (direction: ArrowNavigationDirection, shiftKey: boolean) => {
      const nextActiveTrackIndex = navigateByArrow(direction, shiftKey);
      if (nextActiveTrackIndex !== undefined) {
        gridRef.current?.scrollTo(0, nextActiveTrackIndex, "vertical");
      }
    },
    [navigateByArrow],
  );

  const getTrackScrollOffsetY = useCallback(
    (trackIndex: number) =>
      layout.trackScrollOffsetY[trackIndex] ?? trackIndex * TRACK_TABLE_ROW_HEIGHT,
    [layout.trackScrollOffsetY],
  );

  useTrackTableHotkeys({
    containerElement,
    sortedTrackIds,
    selectedTrackIds,
    getTrackScrollOffsetY,
    onSelectAll: selectAll,
    onArrowNavigate: handleArrowNavigate,
    onAnalyzeSelected: handleAnalyzeSelected,
    onFetchGenresSelected: handleFetchGenresSelected,
  });

  // ⌥↑ / ⌥↓ keyboard reorder for manual playlists
  useEffect(() => {
    const el = containerElement.current;
    if (
      el === null ||
      nativeLibraryStatus !== "ready" ||
      !selectedCollectionId.startsWith("playlist:")
    ) {
      return;
    }
    const plId = Number(selectedCollectionId.slice("playlist:".length));
    const pl = playlistsById[plId] as NativePlaylist | undefined;
    if (pl?.kind !== "manual" || selectedTrackIds.length !== 1) {
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) {
        return;
      }
      const direction = e.key === "ArrowUp" ? -1 : 1;
      const trackId = selectedTrackIds[0];
      const idx = pl.trackIds.indexOf(trackId);
      const targetIdx = idx + direction;
      if (idx < 0 || targetIdx < 0 || targetIdx >= pl.trackIds.length) {
        return;
      }
      e.preventDefault();
      const nextIds = [...pl.trackIds];
      const [moved] = nextIds.splice(idx, 1);
      nextIds.splice(targetIdx, 0, moved);
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        void api.request(UtilityRpcChannel.PLAYLISTS_REORDER_TRACKS, {
          playlistId: pl.id,
          trackIds: nextIds,
        });
      }
    };

    el.addEventListener("keydown", onKeyDown);
    return () => {
      el.removeEventListener("keydown", onKeyDown);
    };
  }, [nativeLibraryStatus, selectedCollectionId, playlistsById, selectedTrackIds]);

  const getTrackAtDisplayRow = useCallback(
    (rowIndex: number) => {
      const displayRow = layout.displayRows[rowIndex];
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      return displayRow?.track;
    },
    [layout.displayRows],
  );

  const { handleContextMenu, isContextMenuOpen, contextMenuElement } = useTrackTableContextMenu({
    containerElement,
    getTrackAtDisplayRow,
  });

  const activeCollectionLabel = useMemo(() => {
    if (nativeLibraryStatus !== "ready") {
      return libraryPlaylists?.[playlistId]?.Name ?? "Playlist";
    }
    switch (selectedCollectionId) {
      case "virtual:all":
        return "All Tracks";
      case "virtual:recent":
        return "Recently Added";
      case "virtual:unassigned":
        return "Unassigned";
      case "virtual:flagged":
        return "Flagged Formats";
      case "virtual:missing":
        return "Missing Files";
      case "virtual:removed":
        return "Removed";
      default: {
        if (selectedCollectionId.startsWith("playlist:")) {
          const id = Number(selectedCollectionId.slice("playlist:".length));
          const pl = playlistsById[id] as NativePlaylist | undefined;
          return pl?.name ?? "Playlist";
        }
        return "Library";
      }
    }
  }, [nativeLibraryStatus, libraryPlaylists, playlistId, selectedCollectionId, playlistsById]);

  const trackIdsWithoutDiscogsGenres = appStore.use.libraryTrackIdsWithoutDiscogsGenres();
  const trackIdsWithoutDiscogsGenresSet = useMemo(
    () => new Set(trackIdsWithoutDiscogsGenres),
    [trackIdsWithoutDiscogsGenres],
  );

  // Get cell content
  const getCellContent = useCallback(
    ([col, row]: Item): GridCell => {
      const displayRow = layout.displayRows[row];
      const colId = columns[col]?.id as TrackTableColumnId | undefined;
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!displayRow) {
        return {
          kind: GridCellKind.Text,
          data: "",
          displayData: "",
          allowOverlay: false,
          readonly: true,
        };
      }

      if (colId === "artwork") {
        const group = layout.groups[displayRow.groupIndex];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        const artworkUrl = group?.hasArtworkOrAlbum
          ? resolveArtworkUrl(group.artworkHash, "full", group.representativeTrackId)
          : null;
        return {
          kind: GridCellKind.Custom,
          data: {
            kind: "albumArt",
            artworkUrl,
            rowOffsetY: displayRow.rowOffsetY,
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
            showPlaceholder: group?.hasArtworkOrAlbum ?? false,
          },
          allowOverlay: false,
          copyData: "",
        } satisfies AlbumArtCell;
      }

      const { track } = displayRow;

      switch (colId) {
        case "index":
          return {
            kind: GridCellKind.Number,
            data: track.indexInPlaylist + 1,
            displayData: (track.indexInPlaylist + 1).toString(),
            allowOverlay: false,
          };
        case "bpm":
          return {
            kind: GridCellKind.Text,
            data: track.BPM?.toString() ?? "",
            displayData: track.BPM?.toString() ?? "",
            allowOverlay: true,
          };
        case "name":
          return {
            kind: GridCellKind.Text,
            data: track.Name ?? "",
            displayData: track.Name ?? "",
            allowOverlay: true,
          };
        case "artist":
          return {
            kind: GridCellKind.Text,
            data: track.Artist ?? "",
            displayData: track.Artist ?? "",
            allowOverlay: true,
          };
        case "genre": {
          // Genre
          const genre = track.Genre?.trim();
          const hasNoGenres = trackIdsWithoutDiscogsGenresSet.has(track["Track ID"]);
          const displayGenre = genre && genre.length > 0 ? genre : hasNoGenres ? "--" : "";
          return {
            kind: GridCellKind.Text,
            data: displayGenre,
            displayData: displayGenre,
            allowOverlay: true,
            readonly: hasNoGenres && !genre,
          };
        }
        case "rating": {
          // Rating (interactive custom cell) - convert from 0-100 to 0-5 scale
          const ratingOutOf100 = track.Rating ?? 0;
          const ratingOutOf5 = Math.round(ratingOutOf100 / 20);
          return {
            kind: GridCellKind.Custom,
            data: { kind: "rating", trackId: track.id, rating: ratingOutOf5 },
            allowOverlay: false,
            copyData: String(ratingOutOf5),
          } satisfies RatingCell;
        }
        case "fileType": {
          // File Type (badge cell, highlighted when format is in flaggedFormats)
          const fileType = getTrackFileType(track) ?? "--";
          const isFlagged = track.isFlaggedFormat === true;
          const fileTypeColor = isFlagged
            ? "orange"
            : ((BADGE_COLORS[fileType.toLowerCase() as keyof typeof BADGE_COLORS] as
                string | undefined) ?? "gray");
          return {
            kind: GridCellKind.Custom,
            data: {
              kind: "badge",
              value: isFlagged ? `${fileType} !` : fileType,
              colorKey: fileTypeColor,
            },
            allowOverlay: false,
            copyData: fileType,
          } satisfies BadgeCell;
        }
        case "source": {
          // Source (badge cell)
          const source = getTrackFileSource(track);
          const sourceColor =
            (BADGE_COLORS[source.toLowerCase() as keyof typeof BADGE_COLORS] as
              string | undefined) ?? "gray";
          return {
            kind: GridCellKind.Custom,
            data: { kind: "badge", value: source, colorKey: sourceColor },
            allowOverlay: false,
            copyData: source,
          } satisfies BadgeCell;
        }
        case "dateAdded": {
          // Date Added
          const date = track["Date Added"];
          const dateStr = date ? date.toLocaleDateString() : "--";
          return {
            kind: GridCellKind.Text,
            data: dateStr,
            displayData: dateStr,
            allowOverlay: true,
            readonly: true,
          };
        }
        default:
          return {
            kind: GridCellKind.Text,
            data: "",
            displayData: "",
            allowOverlay: false,
          };
      }
    },
    [layout, columns, trackIdsWithoutDiscogsGenresSet],
  );

  // Provide React component editors for custom cells
  const provideEditor = useCallback<ProvideEditorCallback<GridCell>>((_cell) => {
    // TODO: Implement custom cell editors for editable track tags
    // Previously had EditableTrackTagValue component for inline editing of:
    // - Track names
    // - Artist names
    // - Genre tags
    // - BPM values
    // Need to implement custom overlay editors for these cell types
    return undefined;
  }, []);

  // Theme
  const tokens = useCanvasTokens();
  const theme = useGridTheme(tokens);

  // Handle row highlighting for active track, album group dividers, and hover
  const activeTrackId = appStore.use.activeTrackId();
  const getRowThemeOverride = useCallback(
    (row: number) => {
      const displayRow = layout.displayRows[row];
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!displayRow) {
        return undefined;
      }

      const isSelected = selection.rows.hasIndex(row);
      const isPrevSelected = row > 0 && selection.rows.hasIndex(row - 1);
      const themeOverride: Partial<GridTheme> = {};

      // Highlight first row of selection range OR row immediately after selection range
      const isSelectionEdge = (isSelected && !isPrevSelected) || (!isSelected && isPrevSelected);
      if (isSelectionEdge) {
        themeOverride.horizontalBorderColor = tokens.accent500;
      } else if (showAlbumArt && row > 0 && displayRow.rowOffsetY === 0) {
        // Subtle horizontal divider between consecutive album groups
        themeOverride.horizontalBorderColor = tokens.borderDefault;
      }

      // Apply alternating row background
      if (displayRow.trackIndex % 2 === 1) {
        themeOverride.bgCell = tokens.surface1;
      }

      // Apply active track background
      if (activeTrackId === displayRow.track.id) {
        themeOverride.bgCell = theme.bgCellMedium;
      }
      // Apply hover styling
      else if (row === hoveredRow) {
        themeOverride.bgCell = theme.bgHeaderHovered;
      }

      return Object.keys(themeOverride).length > 0 ? themeOverride : undefined;
    },
    [
      layout.displayRows,
      showAlbumArt,
      activeTrackId,
      theme.bgCellMedium,
      theme.bgHeaderHovered,
      hoveredRow,
      selection,
      tokens.accent500,
      tokens.borderDefault,
      tokens.surface1,
    ],
  );

  // Handle item hover to track which track row is being hovered
  const handleItemHovered = useCallback(
    (args: GridMouseEventArgs) => {
      if (args.kind === "cell") {
        const [, row] = args.location;
        const displayRow = layout.displayRows[row];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        setHoveredRow(displayRow !== undefined ? row : undefined);
      } else {
        setHoveredRow(undefined);
      }
    },
    [layout.displayRows],
  );

  // Top-align non-artwork cell contents within expanded short-album rows so text, numbers,
  // badges, and rating stars sit on the same top 24px baseline as standard rows.
  const handleDrawCell = useCallback<DrawCellCallback>((args, draw) => {
    const { cell, rect } = args;
    if (
      rect.height > TRACK_TABLE_ROW_HEIGHT &&
      !(cell.kind === GridCellKind.Custom && isAlbumArtCell(cell))
    ) {
      const originalHeight = rect.height;
      (rect as { height: number }).height = TRACK_TABLE_ROW_HEIGHT;
      try {
        draw();
      } finally {
        (rect as { height: number }).height = originalHeight;
      }
      return;
    }
    draw();
  }, []);

  const ratingCellRenderer = useMemo(() => {
    return getRatingCellRenderer(tokens);
  }, [tokens]);

  const badgeCellRenderer = useMemo(() => {
    return getBadgeCellRenderer(tokens);
  }, [tokens]);

  const albumArtCellRenderer = useMemo(() => {
    return getAlbumArtCellRenderer(tokens);
  }, [tokens]);

  const getRowHeight = useCallback(
    (row: number) => layout.displayRows[row]?.rowHeight ?? TRACK_TABLE_ROW_HEIGHT,
    [layout.displayRows],
  );

  const freezeColumns = columns[0]?.id === "index" ? 1 : 0;

  const table = (
    <div
      className={classNames(styles.trackTable, { [styles.contextMenuIsOpen]: isContextMenuOpen })}
      tabIndex={-1}
      onClick={(e) => {
        // Clear selection when clicking directly on the container div (empty space)
        // Clicks on cells are handled by onCellClicked and won't bubble here
        if (e.target === e.currentTarget) {
          clearSelection();
        }
      }}
    >
      <DataEditor
        ref={gridRef}
        width={containerWidth}
        columns={columns}
        rows={layout.displayRows.length}
        getCellContent={getCellContent}
        drawCell={handleDrawCell}
        provideEditor={provideEditor}
        getRowThemeOverride={getRowThemeOverride}
        gridSelection={selection}
        keybindings={DATA_EDITOR_KEYBINDINGS}
        onSelectionCleared={clearSelection}
        onHeaderClicked={handleHeaderClick}
        onCellClicked={handleCellClicked}
        onColumnResizeStart={handleColumnResizeStart}
        onColumnResize={handleColumnResize}
        onColumnResizeEnd={handleColumnResizeEnd}
        minColumnWidth={TRACK_TABLE_MIN_RESIZABLE_COLUMN_WIDTH}
        maxColumnWidth={TRACK_TABLE_MAX_RESIZABLE_COLUMN_WIDTH}
        rowHeight={showAlbumArt ? getRowHeight : TRACK_TABLE_ROW_HEIGHT}
        headerHeight={TRACK_TABLE_HEADER_HEIGHT}
        headerIcons={headerIcons}
        smoothScrollX={true}
        smoothScrollY={true}
        theme={theme}
        customRenderers={[ratingCellRenderer, badgeCellRenderer, albumArtCellRenderer]}
        onCellContextMenu={(_cell, args) => {
          args.preventDefault();
          handleContextMenu(args);
        }}
        getCellsForSelection={true}
        rowMarkers="none"
        rowSelect="multi"
        freezeColumns={freezeColumns}
        onItemHovered={handleItemHovered}
      />
    </div>
  );

  return (
    <div
      className={classNames("flex h-full w-full flex-col gap-0", styles.trackTableContainer)}
      ref={containerElement}
    >
      <div
        className="flex shrink-0 items-center justify-between border-b border-border-default bg-surface-1 px-3 py-1 text-body-xs"
        data-testid="active-collection-header"
      >
        <span className="truncate font-medium text-text-primary">
          {activeCollectionLabel}{" "}
          <span className="font-normal text-text-muted">
            ({String(filteredTrackDefNodes.nodes.length)}{" "}
            {filteredTrackDefNodes.nodes.length === 1 ? "track" : "tracks"})
          </span>
        </span>
        <TrackTableColumnMenu />
      </div>
      <TrackTableFilterBar
        query={filterQuery}
        onClose={clearFilterQuery}
        onQueryChange={setFilterQuery}
      />
      {numTracksInPlaylist > 0 ? table : <TrackTableEmpty playlistId={playlistId} />}
      <TrackTableActionsDrawer
        selectedTrackIds={selectedTrackIds}
        onClearSelection={clearSelection}
        onAnalyzeSelected={handleAnalyzeSelected}
        onFetchGenresSelected={handleFetchGenresSelected}
      />
      {contextMenuElement}
    </div>
  );
});
TrackTable.displayName = "TrackTable";
export default TrackTable;

const TrackTableEmpty = memo(({ playlistId }: TrackTableProps) => {
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const selectedCollectionId = appStore.use.selectedCollectionId();
  const libraryPlaylists = appStore.use.libraryPlaylists();

  if (nativeLibraryStatus === "ready") {
    const emptyTitle =
      selectedCollectionId === "virtual:removed"
        ? "No removed tracks"
        : selectedCollectionId === "virtual:missing"
          ? "No missing files"
          : selectedCollectionId === "virtual:flagged"
            ? "No flagged-format tracks"
            : "No tracks in this view";
    return (
      <div className={styles.trackTableEmpty}>
        <EmptyState title={emptyTitle}>
          <p className="text-body-sm text-text-secondary">
            Select tracks from All Tracks to add them to playlists or adjust your filters.
          </p>
        </EmptyState>
      </div>
    );
  }

  if (libraryPlaylists === undefined) {
    throw new Error(ClientErrors.libraryNoTracksFoundForPlaylist(playlistId));
  }

  const playlistDef = libraryPlaylists[playlistId];

  return (
    <div className={styles.trackTableEmpty}>
      {playlistDef === undefined ? (
        <EmptyState title="No playlist selected" />
      ) : (
        <EmptyState title={`No tracks found in playlist "${playlistDef.Name}"`} />
      )}
    </div>
  );
});
TrackTableEmpty.displayName = "TrackTableEmpty";

// HOOKS
// -------------------------------------------------------------------------------------------------

function nativeTrackToDefinitionNode(
  track: NativeTrack,
  indexInPlaylist: number,
  flaggedSet: ReadonlySet<string>,
): TrackDefinitionNode {
  return {
    "Track ID": track.id,
    "Persistent ID": track.persistentId,
    Name: track.title,
    Artist: track.artist,
    Album: track.album,
    "Album Artist": track.albumArtist,
    Genre: track.genre,
    Grouping: track.grouping,
    Comments: track.comments,
    Year: track.year ?? undefined,
    "Track Number": track.trackNumber ?? undefined,
    BPM: track.bpm ?? undefined,
    Rating: track.rating,
    "Play Count": track.playCount,
    "Bit Rate": track.bitrate ?? undefined,
    "Sample Rate": track.sampleRate ?? undefined,
    Size: track.fileSize ?? undefined,
    "Total Time": track.durationMs ?? undefined,
    "Date Added": new Date(track.dateAdded),
    "Date Modified": new Date(track.dateModified),
    Location: track.location,
    id: track.id,
    indexInPlaylist,
    artworkHash: track.artworkHash,
    isFlaggedFormat: flaggedSet.has(track.format),
  };
}

/** Gets the list of track definitions for the active native collection or legacy Swinsian playlist */
function useTrackDefinitionNodes(playlistId: string): { nodes: TrackDefinitionNode[] } {
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const selectedCollectionId = appStore.use.selectedCollectionId();
  const tracksById = appStore.use.tracksById();
  const playlistsById = appStore.use.playlistsById();
  const playlistIdsByTrackId = appStore.use.playlistIdsByTrackId();
  const smartPlaylistTrackIdsById = appStore.use.smartPlaylistTrackIdsById();
  const setSmartPlaylistTrackIds = appStore.use.setSmartPlaylistTrackIds();
  const flaggedFormats = appStore.use.flaggedFormats();
  const excludedTracksCount = appStore.use.excludedTracksCount();

  const [removedTracks, setRemovedTracks] = useState<NativeTrack[]>([]);
  const [recentCutoffMs] = useState(() => Date.now() - 30 * 86_400_000);

  // Fetch tombstoned tracks when viewing Removed
  useEffect(() => {
    if (nativeLibraryStatus !== "ready" || selectedCollectionId !== "virtual:removed") {
      return;
    }
    let cancelled = false;
    const api = window.api as {
      request?: <T>(channel: UtilityRpcChannel, payload?: unknown) => Promise<T>;
    };
    if (typeof api.request !== "function") {
      return;
    }
    void api
      .request<{ tracks: NativeTrack[] }>(UtilityRpcChannel.TRACKS_LIST_REMOVED, undefined)
      .then((res) => {
        if (!cancelled) {
          setRemovedTracks(res.tracks);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRemovedTracks([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [nativeLibraryStatus, selectedCollectionId, excludedTracksCount]);

  // Evaluate smart playlist when selected
  useEffect(() => {
    if (nativeLibraryStatus !== "ready" || !selectedCollectionId.startsWith("playlist:")) {
      return;
    }
    const id = Number(selectedCollectionId.slice("playlist:".length));
    const pl = playlistsById[id] as NativePlaylist | undefined;
    if (pl?.kind !== "smart") {
      return;
    }
    let cancelled = false;
    const api = window.api as {
      request?: <T>(channel: UtilityRpcChannel, payload?: unknown) => Promise<T>;
    };
    if (typeof api.request !== "function") {
      return;
    }
    void api
      .request<{ trackIds: number[] }>(UtilityRpcChannel.SMART_PLAYLISTS_EVALUATE, {
        playlistId: id,
      })
      .then((res) => {
        if (!cancelled) {
          setSmartPlaylistTrackIds(id, res.trackIds);
        }
      })
      .catch(() => {
        // Ignore transient evaluation errors
      });
    return () => {
      cancelled = true;
    };
  }, [
    nativeLibraryStatus,
    selectedCollectionId,
    playlistsById,
    tracksById,
    setSmartPlaylistTrackIds,
  ]);

  const legacyTrackDefs = useAppStore(
    useShallow((state) =>
      state.nativeLibraryStatus === "ready" ? undefined : state.getPlaylistTrackDefs(playlistId),
    ),
  );

  return useMemo(() => {
    if (nativeLibraryStatus === "ready") {
      const flaggedSet = new Set<string>(flaggedFormats);
      const allActive = Object.values(tracksById);
      let selected: NativeTrack[] = [];

      if (selectedCollectionId === "virtual:all") {
        selected = allActive;
      } else if (selectedCollectionId === "virtual:recent") {
        selected = allActive.filter((t) => Date.parse(t.dateAdded) >= recentCutoffMs);
      } else if (selectedCollectionId === "virtual:unassigned") {
        selected = allActive.filter((t) => {
          const list = playlistIdsByTrackId[t.id] as number[] | undefined;
          return list === undefined || list.length === 0;
        });
      } else if (selectedCollectionId === "virtual:flagged") {
        selected = allActive.filter((t) => flaggedSet.has(t.format));
      } else if (selectedCollectionId === "virtual:missing") {
        selected = allActive.filter((t) => t.fileStatus === "missing");
      } else if (selectedCollectionId === "virtual:removed") {
        selected = removedTracks;
      } else if (selectedCollectionId.startsWith("playlist:")) {
        const id = Number(selectedCollectionId.slice("playlist:".length));
        const pl = playlistsById[id] as NativePlaylist | undefined;
        if (pl !== undefined) {
          const ids =
            pl.kind === "smart"
              ? ((smartPlaylistTrackIdsById[id] as number[] | undefined) ?? [])
              : pl.trackIds;
          selected = ids
            .map((tid) => tracksById[tid] as NativeTrack | undefined)
            .filter((t): t is NativeTrack => t !== undefined);
        }
      }

      return {
        nodes: selected.map((track, idx) => nativeTrackToDefinitionNode(track, idx, flaggedSet)),
      };
    }

    if (legacyTrackDefs === undefined) {
      throw new Error(ClientErrors.libraryNoTracksFoundForPlaylist(playlistId));
    }

    return {
      nodes: unique(legacyTrackDefs, (d) => d["Track ID"]).map((d, indexInPlaylist) => ({
        ...d,
        id: d["Track ID"],
        indexInPlaylist,
      })),
    };
  }, [
    nativeLibraryStatus,
    selectedCollectionId,
    tracksById,
    playlistsById,
    playlistIdsByTrackId,
    smartPlaylistTrackIdsById,
    flaggedFormats,
    removedTracks,
    recentCutoffMs,
    legacyTrackDefs,
    playlistId,
  ]);
}

/** Configures columns */
function useColumns(
  numTracksInPlaylist: number,
  showAlbumArt: boolean,
  liveColumnWidths: Partial<Record<TrackTableColumnId, number>>,
): GridColumn[] {
  const trackTableSort = appStore.use.trackTableSort();
  const trackTableHiddenColumns = appStore.use.trackTableHiddenColumns();
  const trackTableColumnWidths = appStore.use.trackTableColumnWidths();

  const mergedColumnWidths = useMemo(
    () =>
      Object.keys(liveColumnWidths).length === 0
        ? trackTableColumnWidths
        : { ...trackTableColumnWidths, ...liveColumnWidths },
    [trackTableColumnWidths, liveColumnWidths],
  );

  return useMemo(
    () =>
      buildTrackTableColumns({
        numTracksInPlaylist,
        showAlbumArt,
        hiddenColumns: trackTableHiddenColumns,
        columnWidths: mergedColumnWidths,
        sort: trackTableSort,
      }),
    [
      numTracksInPlaylist,
      showAlbumArt,
      trackTableHiddenColumns,
      mergedColumnWidths,
      trackTableSort,
    ],
  );
}

/** Configures grid theme */
function useGridTheme(tokens: CanvasTokens): Partial<GridTheme> {
  return useMemo<Partial<GridTheme>>(
    () => ({
      bgCell: tokens.surface0,
      bgCellMedium: withHexAlpha(tokens.accent500, 26),
      bgHeader: tokens.surface0,
      bgHeaderHasFocus: tokens.surface1,
      bgHeaderHovered: tokens.surface1,
      borderColor: "transparent",
      headerBottomBorderColor: tokens.borderDefault,
      textDark: tokens.textPrimary,
      textHeader: tokens.textMuted,
      textMedium: tokens.textSecondary,
      textLight: tokens.textDisabled,
      textBubble: tokens.textPrimary,
      bgBubble: tokens.surface2,
      bgBubbleSelected: tokens.accent200,
      accentColor: "transparent",
      accentLight: withHexAlpha(tokens.accent500, 38),
      accentFg: "transparent",
      fontFamily: tokens.fontSans,
      cellHorizontalPadding: 8,
      cellVerticalPadding: 3,
      headerIconSize: 12,
    }),
    [tokens],
  );
}

const EMPTY_SELECTION_STATE: SelectionState = {
  selectedRows: new Set(),
  lastClickedRow: undefined,
  activeRow: undefined,
};

function useTableInteractions(
  playlistId: string,
  trackDefNodes: { nodes: TrackDefinitionNode[] },
  columns: readonly GridColumn[],
  showAlbumArt: boolean,
) {
  const setSelectedTrackId = appStore.use.setSelectedTrackId();
  const setActiveTrackId = appStore.use.setActiveTrackId();
  const trackTableSort = appStore.use.trackTableSort();
  const setTrackTableSort = appStore.use.setTrackTableSort();

  // Multi-row selection state scoped to the active playlist (1:1 with track/display row indices)
  const [scopedSelection, setScopedSelection] = useState<{
    playlistId: string;
    state: SelectionState;
  }>({
    playlistId,
    state: EMPTY_SELECTION_STATE,
  });

  const selectionState =
    scopedSelection.playlistId === playlistId ? scopedSelection.state : EMPTY_SELECTION_STATE;

  const setSelectionState = useCallback(
    (nextState: SelectionState) => {
      setScopedSelection({ playlistId, state: nextState });
    },
    [playlistId],
  );

  // Track last click for double-click detection (since onCellActivated doesn't fire reliably)
  const lastClickRef = useRef<{ trackIndex: number; timestamp: number } | null>(null);
  const DOUBLE_CLICK_THRESHOLD_MS = 400;

  const sortedTrackDefs = useMemo(() => {
    const { sortKey, reverse } = trackTableSort;
    if (sortKey === TrackPropertySortKey.DATE_ADDED) {
      return sortTracksByDateAddedGroupedByDay(trackDefNodes.nodes, reverse);
    }
    const sortFn = sortFns[sortKey];
    const sorted = trackDefNodes.nodes.slice().sort(sortFn);
    return reverse ? sorted.reverse() : sorted;
  }, [trackDefNodes.nodes, trackTableSort]);

  const layout = useMemo(
    () => buildTrackTableLayout(sortedTrackDefs, { showAlbumArt }),
    [sortedTrackDefs, showAlbumArt],
  );

  const sortedTrackIds = useMemo(() => sortedTrackDefs.map((d) => d.id), [sortedTrackDefs]);

  const effectiveSelectionState = useMemo(
    () => pruneSelectionForRowCount(selectionState, sortedTrackDefs.length),
    [selectionState, sortedTrackDefs.length],
  );

  const selectedTrackIds = useMemo(
    () => getSelectedTrackIds(effectiveSelectionState.selectedRows, sortedTrackIds),
    [effectiveSelectionState.selectedRows, sortedTrackIds],
  );

  const handleHeaderClick = useCallback(
    (colIndex: number, _args: HeaderClickedEventArgs) => {
      const colId = columns[colIndex]?.id as TrackTableColumnId | undefined;
      const sortKey = colId !== undefined ? TRACK_TABLE_COLUMN_SORT_KEY_BY_ID[colId] : undefined;
      if (sortKey !== undefined) {
        const isCurrentSort = trackTableSort.sortKey === sortKey;
        const reverse = isCurrentSort ? !trackTableSort.reverse : false;
        log.debug(
          `[client] sorted track table by '${sortKey}' column (${reverse ? "descending" : "ascending"})`,
        );
        setTrackTableSort({ sortKey, reverse });
      }
    },
    [columns, trackTableSort, setTrackTableSort],
  );

  // Clear table row selection
  const clearSelection = useCallback(() => {
    setSelectionState(EMPTY_SELECTION_STATE);
  }, [setSelectionState]);

  // Select all currently visible track rows (respects active filter and sort)
  const selectAll = useCallback(() => {
    setSelectionState(selectAllRows(sortedTrackDefs.length));
  }, [setSelectionState, sortedTrackDefs.length]);

  const navigateByArrow = useCallback(
    (direction: ArrowNavigationDirection, shiftKey: boolean): number | undefined => {
      const nextState = computeArrowNavigationSelection(effectiveSelectionState, {
        direction,
        shiftKey,
        rowCount: sortedTrackDefs.length,
      });
      if (nextState !== effectiveSelectionState) {
        setSelectionState(nextState);
      }
      return nextState.activeRow;
    },
    [effectiveSelectionState, sortedTrackDefs.length, setSelectionState],
  );

  // Handle cell click with modifier key support for multi-selection and double-click detection
  const handleCellClicked = useCallback(
    (cell: Item, event: CellClickedEventArgs) => {
      const [, displayRowIndex] = cell;
      const now = Date.now();
      const hasModifier = event.shiftKey || event.metaKey || event.ctrlKey;
      const displayRow = layout.displayRows[displayRowIndex];

      // If clicking on empty space (row out of bounds), clear selection
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!displayRow) {
        clearSelection();
        lastClickRef.current = null;
        return;
      }

      const { trackIndex, track } = displayRow;

      // Detect double-click: same track row, within threshold, no modifier keys
      //
      // NOTE: We implement manual double-click detection here instead of using glide-data-grid's
      // `onCellActivated` event because that event does not fire reliably in our configuration.
      // We tried setting `cellActivationBehavior="double-click"` and adding an `onCellActivated`
      // handler, but the event never fired despite double-clicks being registered. This may be
      // related to our cell configuration (allowOverlay, readonly settings) or row selection mode.
      // As a workaround, we track click timestamps ourselves to detect double-clicks.
      const lastClick = lastClickRef.current;
      const isDoubleClick =
        !hasModifier &&
        lastClick?.trackIndex === trackIndex &&
        now - lastClick.timestamp < DOUBLE_CLICK_THRESHOLD_MS;

      if (isDoubleClick) {
        // Double-click detected: load track in player
        setActiveTrackId(track.id);
        setSelectedTrackId(track.id);
        lastClickRef.current = null; // Reset to prevent triple-click triggering again
        return;
      }

      // Update last click for future double-click detection
      lastClickRef.current = { trackIndex, timestamp: now };

      // Handle selection in track-index space
      const nextState = computeNextSelection(effectiveSelectionState, {
        row: trackIndex,
        shiftKey: event.shiftKey,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
      });
      setSelectionState(nextState);
    },
    [
      effectiveSelectionState,
      layout.displayRows,
      clearSelection,
      setSelectionState,
      setActiveTrackId,
      setSelectedTrackId,
    ],
  );

  // Build GridSelection directly from selected track indices (display rows are 1:1 with tracks)
  const selection = useMemo((): GridSelection => {
    const { selectedRows, lastClickedRow, activeRow } = effectiveSelectionState;
    if (selectedRows.size === 0) {
      return {
        columns: CompactSelection.empty(),
        rows: CompactSelection.empty(),
        current: undefined,
      };
    }

    const slices = getContiguousRowSlices(selectedRows);
    let rowSelection = CompactSelection.empty();
    for (const slice of slices) {
      rowSelection = rowSelection.add(slice);
    }

    const lastSlice = slices[slices.length - 1];
    const currentRow = activeRow ?? lastClickedRow ?? lastSlice[1] - 1;
    return {
      columns: CompactSelection.empty(),
      rows: rowSelection,
      current: {
        cell: [0, currentRow] as [number, number],
        range: { x: 0, y: currentRow, width: 1, height: 1 },
        rangeStack: [],
      },
    };
  }, [effectiveSelectionState]);

  return useMemo(
    () => ({
      layout,
      sortedTrackDefs,
      sortedTrackIds,
      selectedTrackIds,
      selection,
      handleHeaderClick,
      handleCellClicked,
      clearSelection,
      selectAll,
      navigateByArrow,
    }),
    [
      layout,
      sortedTrackDefs,
      sortedTrackIds,
      selectedTrackIds,
      selection,
      handleHeaderClick,
      handleCellClicked,
      clearSelection,
      selectAll,
      navigateByArrow,
    ],
  );
}
