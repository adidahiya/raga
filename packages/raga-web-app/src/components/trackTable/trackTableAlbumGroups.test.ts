import { describe, expect, it } from "vitest";

import { TRACK_TABLE_ROW_HEIGHT } from "../../common/constants";
import {
  ALBUM_ART_MIN_GROUP_HEIGHT,
  type AlbumGroupTrackInput,
  buildTrackTableLayout,
  getAlbumGroupKey,
} from "./trackTableAlbumGroups";
import {
  computeArrowNavigationSelection,
  selectAllRows,
  type SelectionState,
} from "./trackTableSelection";

function makeTrack(
  id: number,
  overrides: Partial<Omit<AlbumGroupTrackInput, "id">> = {},
): AlbumGroupTrackInput {
  return {
    id,
    artworkHash: null,
    Album: "",
    Artist: "",
    ...overrides,
  };
}

describe("getAlbumGroupKey", () => {
  it("groups tracks sharing artworkHash and album (case/whitespace insensitive)", () => {
    const a = getAlbumGroupKey(
      makeTrack(1, { artworkHash: "abc123", Album: "  Deep  Cuts ", Artist: "Artist A" }),
    );
    const b = getAlbumGroupKey(
      makeTrack(2, { artworkHash: "abc123", Album: "deep cuts", Artist: "Artist B" }),
    );
    expect(a.key).toBe(b.key);
    expect(a.hasArtworkOrAlbum).toBe(true);
    expect(a.artworkHash).toBe("abc123");
  });

  it("keeps distinct albums with the same artworkHash separate", () => {
    const a = getAlbumGroupKey(makeTrack(1, { artworkHash: "promo", Album: "EP One" }));
    const b = getAlbumGroupKey(makeTrack(2, { artworkHash: "promo", Album: "EP Two" }));
    expect(a.key).not.toBe(b.key);
  });

  it("groups tracks without artworkHash by album and albumArtist/artist", () => {
    const a = getAlbumGroupKey(
      makeTrack(1, { Album: "Compilation", "Album Artist": "Various", Artist: "Track Artist 1" }),
    );
    const b = getAlbumGroupKey(
      makeTrack(2, { Album: "Compilation", "Album Artist": "Various", Artist: "Track Artist 2" }),
    );
    const c = getAlbumGroupKey(
      makeTrack(3, { Album: "Compilation", "Album Artist": "Other Label", Artist: "Artist 3" }),
    );
    expect(a.key).toBe(b.key);
    expect(a.key).not.toBe(c.key);
    expect(a.hasArtworkOrAlbum).toBe(true);
  });

  it("never merges tracks that lack both artworkHash and Album", () => {
    const a = getAlbumGroupKey(makeTrack(1, { Artist: "DJ A" }));
    const b = getAlbumGroupKey(makeTrack(2, { Artist: "DJ A" }));
    expect(a.key).not.toBe(b.key);
    expect(a.hasArtworkOrAlbum).toBe(false);
    expect(b.hasArtworkOrAlbum).toBe(false);
  });
});

describe("buildTrackTableLayout", () => {
  it("returns flat fixed-height 1:1 rows when showAlbumArt is false", () => {
    const tracks = [
      makeTrack(1, { artworkHash: "h1", Album: "Single" }),
      makeTrack(2, { artworkHash: "h2", Album: "Single 2" }),
    ];
    const layout = buildTrackTableLayout(tracks, { showAlbumArt: false });

    expect(layout.groups).toHaveLength(0);
    expect(layout.displayRows).toHaveLength(2);
    expect(layout.displayRows.map((r) => r.rowHeight)).toEqual([
      TRACK_TABLE_ROW_HEIGHT,
      TRACK_TABLE_ROW_HEIGHT,
    ]);
    expect(layout.displayRows.map((r) => r.trackIndex)).toEqual([0, 1]);
    expect(layout.trackScrollOffsetY).toEqual([0, TRACK_TABLE_ROW_HEIGHT]);
  });

  it("expands the last track row of 1-track, 2-track, and 3-track albums with zero synthetic spacer rows", () => {
    const tracks = [
      // 1-track single -> single row expands to full 96px
      makeTrack(1, { artworkHash: "single-hash", Album: "Single A" }),
      // 2-track EP -> row 0 is 24px, row 1 expands to 72px (total 96px)
      makeTrack(2, { artworkHash: "ep2-hash", Album: "Two Track EP" }),
      makeTrack(3, { artworkHash: "ep2-hash", Album: "Two Track EP" }),
      // 3-track EP -> rows 0 & 1 are 24px, row 2 expands to 48px (total 96px)
      makeTrack(4, { artworkHash: "ep3-hash", Album: "Three Track EP" }),
      makeTrack(5, { artworkHash: "ep3-hash", Album: "Three Track EP" }),
      makeTrack(6, { artworkHash: "ep3-hash", Album: "Three Track EP" }),
    ];

    const layout = buildTrackTableLayout(tracks, { showAlbumArt: true });

    expect(layout.groups).toHaveLength(3);
    expect(layout.groups[0]).toMatchObject({
      trackCount: 1,
      extraHeight: ALBUM_ART_MIN_GROUP_HEIGHT - TRACK_TABLE_ROW_HEIGHT,
      totalHeight: ALBUM_ART_MIN_GROUP_HEIGHT,
    });
    expect(layout.groups[1]).toMatchObject({
      trackCount: 2,
      extraHeight: ALBUM_ART_MIN_GROUP_HEIGHT - 2 * TRACK_TABLE_ROW_HEIGHT,
      totalHeight: ALBUM_ART_MIN_GROUP_HEIGHT,
    });
    expect(layout.groups[2]).toMatchObject({
      trackCount: 3,
      extraHeight: ALBUM_ART_MIN_GROUP_HEIGHT - 3 * TRACK_TABLE_ROW_HEIGHT,
      totalHeight: ALBUM_ART_MIN_GROUP_HEIGHT,
    });

    // Strict 1:1 display rows with tracks (6 tracks -> 6 display rows, zero spacer rows)
    expect(layout.displayRows).toHaveLength(6);
    expect(layout.displayRows.map((r) => r.trackIndex)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(layout.displayRows.map((r) => r.rowOffsetY)).toEqual([0, 0, 24, 0, 24, 48]);
    expect(layout.displayRows.map((r) => r.rowHeight)).toEqual([96, 24, 72, 24, 24, 48]);

    // Scroll Y offsets account for expanded row heights
    expect(layout.trackScrollOffsetY).toEqual([
      0, // single track 0 (height 96)
      96, // ep2 track 0 (height 24)
      120, // ep2 track 1 (height 72)
      192, // ep3 track 0 (height 24)
      216, // ep3 track 1 (height 24)
      240, // ep3 track 2 (height 48)
    ]);
  });

  it("keeps standard 24px row heights for albums with 4 or more tracks", () => {
    const tracks = Array.from({ length: 6 }, (_, idx) =>
      makeTrack(idx + 1, { artworkHash: "lp-hash", Album: "Full Album" }),
    );

    const layout = buildTrackTableLayout(tracks, { showAlbumArt: true });

    expect(layout.groups).toHaveLength(1);
    expect(layout.groups[0]).toMatchObject({
      trackCount: 6,
      extraHeight: 0,
      totalHeight: 6 * TRACK_TABLE_ROW_HEIGHT,
    });
    expect(layout.displayRows).toHaveLength(6);
    expect(layout.displayRows.map((r) => r.rowHeight)).toEqual([24, 24, 24, 24, 24, 24]);
    expect(layout.displayRows.map((r) => r.rowOffsetY)).toEqual([0, 24, 48, 72, 96, 120]);
  });

  it("keeps non-consecutive tracks from the same album as separate runs (e.g. mixed/BPM sort)", () => {
    const tracks = [
      makeTrack(1, { artworkHash: "h1", Album: "Album A" }),
      makeTrack(2, { artworkHash: "h2", Album: "Album B" }),
      makeTrack(3, { artworkHash: "h1", Album: "Album A" }),
    ];

    const layout = buildTrackTableLayout(tracks, { showAlbumArt: true });

    expect(layout.groups).toHaveLength(3);
    expect(layout.groups.map((g) => g.trackCount)).toEqual([1, 1, 1]);
    expect(layout.displayRows.map((r) => r.rowHeight)).toEqual([96, 96, 96]);
  });

  it("keeps untagged artless tracks at standard 24px height without expanding them", () => {
    const tracks = [
      makeTrack(1, { Artist: "DJ A" }),
      makeTrack(2, { Artist: "DJ A" }),
      makeTrack(3, { artworkHash: "h3", Album: "Tagged Single" }),
    ];

    const layout = buildTrackTableLayout(tracks, { showAlbumArt: true });

    expect(layout.groups).toHaveLength(3);
    expect(layout.groups[0]).toMatchObject({
      hasArtworkOrAlbum: false,
      extraHeight: 0,
      totalHeight: TRACK_TABLE_ROW_HEIGHT,
    });
    expect(layout.groups[1]).toMatchObject({
      hasArtworkOrAlbum: false,
      extraHeight: 0,
      totalHeight: TRACK_TABLE_ROW_HEIGHT,
    });
    expect(layout.groups[2]).toMatchObject({
      hasArtworkOrAlbum: true,
      extraHeight: ALBUM_ART_MIN_GROUP_HEIGHT - TRACK_TABLE_ROW_HEIGHT,
      totalHeight: ALBUM_ART_MIN_GROUP_HEIGHT,
    });

    expect(layout.displayRows).toHaveLength(3);
    expect(layout.displayRows.map((r) => r.rowHeight)).toEqual([24, 24, 96]);
    expect(layout.trackScrollOffsetY).toEqual([0, 24, 48]);
  });

  it("supports 1:1 ArrowUp/ArrowDown, Shift+Arrow, and Cmd/Ctrl+A selection across expanded rows", () => {
    const tracks = [
      makeTrack(1, { artworkHash: "h1", Album: "Single 1" }),
      makeTrack(2, { artworkHash: "h2", Album: "EP 2" }),
      makeTrack(3, { artworkHash: "h2", Album: "EP 2" }),
      makeTrack(4, { artworkHash: "h3", Album: "Single 3" }),
    ];

    const layout = buildTrackTableLayout(tracks, { showAlbumArt: true });
    expect(layout.displayRows).toHaveLength(tracks.length);
    expect(layout.displayRows.map((r) => r.rowHeight)).toEqual([96, 24, 72, 96]);

    let state: SelectionState = {
      selectedRows: new Set([0]),
      lastClickedRow: 0,
      activeRow: 0,
    };

    // ArrowDown moves directly from row 0 (Single 1) to row 1 (EP 2 track 0)
    state = computeArrowNavigationSelection(state, {
      direction: "down",
      shiftKey: false,
      rowCount: layout.displayRows.length,
    });
    expect(state.activeRow).toBe(1);
    expect(layout.displayRows[state.activeRow!].track.id).toBe(2);

    // Shift+ArrowDown twice extends selection across EP 2 (row 2) to Single 3 (row 3)
    state = computeArrowNavigationSelection(state, {
      direction: "down",
      shiftKey: true,
      rowCount: layout.displayRows.length,
    });
    state = computeArrowNavigationSelection(state, {
      direction: "down",
      shiftKey: true,
      rowCount: layout.displayRows.length,
    });
    expect(state.activeRow).toBe(3);
    expect(Array.from(state.selectedRows).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(layout.displayRows[state.activeRow!].track.id).toBe(4);

    // ArrowUp moves directly back to row 2 (EP 2 track 1)
    state = computeArrowNavigationSelection(state, {
      direction: "up",
      shiftKey: false,
      rowCount: layout.displayRows.length,
    });
    expect(state.activeRow).toBe(2);
    expect(layout.displayRows[state.activeRow!].track.id).toBe(3);

    // Select All covers all 4 display rows 1:1
    const all = selectAllRows(layout.displayRows.length);
    expect(Array.from(all.selectedRows).sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
  });
});
