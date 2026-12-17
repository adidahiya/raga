import type { SizedGridColumn } from "@glideapps/glide-data-grid";
import { describe, expect, it } from "vitest";

import { TrackPropertySortKey } from "../../common/trackPropertySortKey";
import { ALBUM_ART_COLUMN_WIDTH } from "./trackTableAlbumGroups";
import {
  buildTrackTableColumns,
  clampTrackTableColumnWidth,
  isTrackTableColumnHideable,
  isTrackTableColumnResizable,
  TRACK_TABLE_COLUMN_DEFINITIONS,
  type TrackTableColumnId,
} from "./trackTableColumns";

const DEFAULT_SORT = { sortKey: TrackPropertySortKey.INDEX, reverse: false };

describe("trackTableColumns", () => {
  it("classifies flexible columns as resizable and fixed-width columns as non-resizable", () => {
    const resizableIds: TrackTableColumnId[] = ["name", "artist", "genre"];
    const fixedIds: TrackTableColumnId[] = [
      "index",
      "artwork",
      "bpm",
      "rating",
      "fileType",
      "source",
      "dateAdded",
    ];

    for (const id of resizableIds) {
      expect(isTrackTableColumnResizable(id)).toBe(true);
    }
    for (const id of fixedIds) {
      expect(isTrackTableColumnResizable(id)).toBe(false);
    }
  });

  it("protects the track name column as non-hideable", () => {
    expect(isTrackTableColumnHideable("name")).toBe(false);

    const columns = buildTrackTableColumns({
      numTracksInPlaylist: 25,
      showAlbumArt: true,
      hiddenColumns: ["name", "artist", "genre", "bpm"],
      columnWidths: {},
      sort: DEFAULT_SORT,
    });

    const ids = columns.map((col) => col.id);
    expect(ids).toContain("name");
    expect(ids).not.toContain("artist");
    expect(ids).not.toContain("genre");
    expect(ids).not.toContain("bpm");
  });

  it("builds all default columns in order when nothing is hidden", () => {
    const columns = buildTrackTableColumns({
      numTracksInPlaylist: 100,
      showAlbumArt: true,
      hiddenColumns: [],
      columnWidths: {},
      sort: DEFAULT_SORT,
    }) as SizedGridColumn[];

    expect(columns.map((c) => c.id)).toEqual(TRACK_TABLE_COLUMN_DEFINITIONS.map((d) => d.id));
    expect(columns.find((c) => c.id === "index")?.width).toBe(45);
    expect(columns.find((c) => c.id === "artwork")?.width).toBe(ALBUM_ART_COLUMN_WIDTH);
    expect(columns.find((c) => c.id === "name")).toMatchObject({ width: 200, grow: 1 });
    expect(columns.find((c) => c.id === "artist")).toMatchObject({ width: 200, grow: 1 });
    expect(columns.find((c) => c.id === "genre")).toMatchObject({ width: 120 });
    expect(columns.find((c) => c.id === "index")?.icon).toBe("sortAsc");
  });

  it("omits album art when showAlbumArt is false", () => {
    const columns = buildTrackTableColumns({
      numTracksInPlaylist: 10,
      showAlbumArt: false,
      hiddenColumns: [],
      columnWidths: {},
      sort: { sortKey: TrackPropertySortKey.ARTIST, reverse: true },
    });

    expect(columns.map((c) => c.id)).not.toContain("artwork");
    expect(columns.find((c) => c.id === "artist")?.icon).toBe("sortDesc");
    expect(columns.find((c) => c.id === "index")?.icon).toBeUndefined();
  });

  it("applies clamped custom widths to resizable columns and drops grow once resized", () => {
    const columns = buildTrackTableColumns({
      numTracksInPlaylist: 10,
      showAlbumArt: true,
      hiddenColumns: [],
      columnWidths: {
        name: 340,
        artist: 50, // below minWidth (100) -> clamped to 100
        genre: 999, // above maxWidth (480) -> clamped to 480
      },
      sort: DEFAULT_SORT,
    }) as SizedGridColumn[];

    const nameCol = columns.find((c) => c.id === "name");
    const artistCol = columns.find((c) => c.id === "artist");
    const genreCol = columns.find((c) => c.id === "genre");

    expect(nameCol?.width).toBe(340);
    expect(nameCol?.grow).toBeUndefined();
    expect(artistCol?.width).toBe(100);
    expect(artistCol?.grow).toBeUndefined();
    expect(genreCol?.width).toBe(480);
  });

  it("ignores custom widths for fixed-width columns", () => {
    const columns = buildTrackTableColumns({
      numTracksInPlaylist: 10,
      showAlbumArt: true,
      hiddenColumns: [],
      columnWidths: {
        index: 250,
        artwork: 250,
        bpm: 250,
        rating: 250,
        fileType: 250,
        source: 250,
        dateAdded: 250,
      },
      sort: DEFAULT_SORT,
    }) as SizedGridColumn[];

    expect(columns.find((c) => c.id === "index")?.width).toBe(35);
    expect(columns.find((c) => c.id === "artwork")?.width).toBe(ALBUM_ART_COLUMN_WIDTH);
    expect(columns.find((c) => c.id === "bpm")?.width).toBe(60);
    expect(columns.find((c) => c.id === "rating")?.width).toBe(100);
    expect(columns.find((c) => c.id === "fileType")?.width).toBe(60);
    expect(columns.find((c) => c.id === "source")?.width).toBe(95);
    expect(columns.find((c) => c.id === "dateAdded")?.width).toBe(80);
  });

  it("clamps non-finite widths back to the column default", () => {
    expect(clampTrackTableColumnWidth("name", Number.NaN)).toBe(200);
    expect(clampTrackTableColumnWidth("genre", Number.POSITIVE_INFINITY)).toBe(120);
  });
});
