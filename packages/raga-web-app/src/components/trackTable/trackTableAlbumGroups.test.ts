import { describe, expect, it } from "vitest";

import { TRACK_TABLE_ROW_HEIGHT } from "../../common/constants";
import {
  ALBUM_ART_MIN_GROUP_HEIGHT,
  type AlbumGroupTrackInput,
  buildTrackTableLayout,
  getAlbumGroupKey,
} from "./trackTableAlbumGroups";
import { computeArrowNavigationSelection, type SelectionState } from "./trackTableSelection";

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
  it("returns flat fixed-height rows with no spacers when showAlbumArt is false", () => {
    const tracks = [
      makeTrack(1, { artworkHash: "h1", Album: "Single" }),
      makeTrack(2, { artworkHash: "h2", Album: "Single 2" }),
    ];
    const layout = buildTrackTableLayout(tracks, { showAlbumArt: false });

    expect(layout.groups).toHaveLength(0);
    expect(layout.displayRows).toHaveLength(2);
    expect(layout.displayRows.every((r) => r.kind === "track")).toBe(true);
    expect(layout.trackIndexToDisplayRow).toEqual([0, 1]);
    expect(layout.trackScrollOffsetY).toEqual([0, TRACK_TABLE_ROW_HEIGHT]);
  });

  it("adds trailing whitespace spacer for 1-track single, 2-track EP, and 3-track EP", () => {
    const tracks = [
      // 1-track single (24px tracks + 72px spacer = 96px)
      makeTrack(1, { artworkHash: "single-hash", Album: "Single A" }),
      // 2-track EP (48px tracks + 48px spacer = 96px)
      makeTrack(2, { artworkHash: "ep2-hash", Album: "Two Track EP" }),
      makeTrack(3, { artworkHash: "ep2-hash", Album: "Two Track EP" }),
      // 3-track EP (72px tracks + 24px spacer = 96px)
      makeTrack(4, { artworkHash: "ep3-hash", Album: "Three Track EP" }),
      makeTrack(5, { artworkHash: "ep3-hash", Album: "Three Track EP" }),
      makeTrack(6, { artworkHash: "ep3-hash", Album: "Three Track EP" }),
    ];

    const layout = buildTrackTableLayout(tracks, { showAlbumArt: true });

    expect(layout.groups).toHaveLength(3);
    expect(layout.groups[0]).toMatchObject({
      trackCount: 1,
      spacerHeight: ALBUM_ART_MIN_GROUP_HEIGHT - TRACK_TABLE_ROW_HEIGHT,
      totalHeight: ALBUM_ART_MIN_GROUP_HEIGHT,
    });
    expect(layout.groups[1]).toMatchObject({
      trackCount: 2,
      spacerHeight: ALBUM_ART_MIN_GROUP_HEIGHT - 2 * TRACK_TABLE_ROW_HEIGHT,
      totalHeight: ALBUM_ART_MIN_GROUP_HEIGHT,
    });
    expect(layout.groups[2]).toMatchObject({
      trackCount: 3,
      spacerHeight: ALBUM_ART_MIN_GROUP_HEIGHT - 3 * TRACK_TABLE_ROW_HEIGHT,
      totalHeight: ALBUM_ART_MIN_GROUP_HEIGHT,
    });

    // 6 track rows + 3 spacer rows = 9 display rows
    expect(layout.displayRows).toHaveLength(9);
    expect(layout.displayRows.map((r) => r.kind)).toEqual([
      "track",
      "spacer",
      "track",
      "track",
      "spacer",
      "track",
      "track",
      "track",
      "spacer",
    ]);

    // Track index to display row skips spacer rows
    expect(layout.trackIndexToDisplayRow).toEqual([0, 2, 3, 5, 6, 7]);

    // Scroll Y offsets account for spacer heights
    expect(layout.trackScrollOffsetY).toEqual([
      0, // single track 0
      96, // ep2 track 0 (after 24 + 72)
      120, // ep2 track 1
      192, // ep3 track 0 (after 96 + 48 + 48)
      216, // ep3 track 1
      240, // ep3 track 2
    ]);
  });

  it("does not add spacer rows for albums with 4 or more tracks", () => {
    const tracks = Array.from({ length: 6 }, (_, idx) =>
      makeTrack(idx + 1, { artworkHash: "lp-hash", Album: "Full Album" }),
    );

    const layout = buildTrackTableLayout(tracks, { showAlbumArt: true });

    expect(layout.groups).toHaveLength(1);
    expect(layout.groups[0]).toMatchObject({
      trackCount: 6,
      spacerHeight: 0,
      totalHeight: 6 * TRACK_TABLE_ROW_HEIGHT,
    });
    expect(layout.displayRows).toHaveLength(6);
    expect(layout.displayRows.every((r) => r.kind === "track")).toBe(true);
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
  });

  it("keeps untagged artless tracks separate without adding empty whitespace spacers", () => {
    const tracks = [
      makeTrack(1, { Artist: "DJ A" }),
      makeTrack(2, { Artist: "DJ A" }),
      makeTrack(3, { artworkHash: "h3", Album: "Tagged Single" }),
    ];

    const layout = buildTrackTableLayout(tracks, { showAlbumArt: true });

    expect(layout.groups).toHaveLength(3);
    expect(layout.groups[0]).toMatchObject({
      hasArtworkOrAlbum: false,
      spacerHeight: 0,
      totalHeight: TRACK_TABLE_ROW_HEIGHT,
    });
    expect(layout.groups[1]).toMatchObject({
      hasArtworkOrAlbum: false,
      spacerHeight: 0,
      totalHeight: TRACK_TABLE_ROW_HEIGHT,
    });
    expect(layout.groups[2]).toMatchObject({
      hasArtworkOrAlbum: true,
      spacerHeight: ALBUM_ART_MIN_GROUP_HEIGHT - TRACK_TABLE_ROW_HEIGHT,
      totalHeight: ALBUM_ART_MIN_GROUP_HEIGHT,
    });

    expect(layout.displayRows.map((r) => r.kind)).toEqual(["track", "track", "track", "spacer"]);
    expect(layout.trackScrollOffsetY).toEqual([0, 24, 48]);
  });

  it("maps ArrowDown/ArrowUp and Shift+Arrow navigation across short albums while skipping spacer rows", () => {
    // 1-track single (displayRow 0, spacer at 1), 2-track EP (displayRows 2..3, spacer at 4), 1-track single (displayRow 5, spacer at 6)
    const tracks = [
      makeTrack(1, { artworkHash: "h1", Album: "Single 1" }),
      makeTrack(2, { artworkHash: "h2", Album: "EP 2" }),
      makeTrack(3, { artworkHash: "h2", Album: "EP 2" }),
      makeTrack(4, { artworkHash: "h3", Album: "Single 3" }),
    ];

    const layout = buildTrackTableLayout(tracks, { showAlbumArt: true });
    expect(layout.displayRows.map((r) => r.kind)).toEqual([
      "track",
      "spacer",
      "track",
      "track",
      "spacer",
      "track",
      "spacer",
    ]);

    // Start on Single 1 (trackIndex 0 -> displayRow 0)
    let state: SelectionState = {
      selectedRows: new Set([0]),
      lastClickedRow: 0,
      activeRow: 0,
    };

    // ArrowDown jumps over spacer row 1 directly to EP 2 track 0 (trackIndex 1 -> displayRow 2)
    state = computeArrowNavigationSelection(state, {
      direction: "down",
      shiftKey: false,
      rowCount: tracks.length,
    });
    expect(state.activeRow).toBe(1);
    expect(layout.trackIndexToDisplayRow[state.activeRow!]).toBe(2);
    expect(layout.displayRows[layout.trackIndexToDisplayRow[state.activeRow!]].kind).toBe("track");

    // Shift+ArrowDown twice extends selection across EP 2 and over spacer row 4 to Single 3 (displayRow 5)
    state = computeArrowNavigationSelection(state, {
      direction: "down",
      shiftKey: true,
      rowCount: tracks.length,
    });
    state = computeArrowNavigationSelection(state, {
      direction: "down",
      shiftKey: true,
      rowCount: tracks.length,
    });
    expect(state.activeRow).toBe(3);
    expect(Array.from(state.selectedRows).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(layout.trackIndexToDisplayRow[state.activeRow!]).toBe(5);
    expect(
      Array.from(state.selectedRows).map(
        (ti) => layout.displayRows[layout.trackIndexToDisplayRow[ti]].kind,
      ),
    ).toEqual(["track", "track", "track"]);

    // ArrowUp from Single 3 (displayRow 5) jumps back over spacer row 4 to EP 2 track 1 (trackIndex 2 -> displayRow 3)
    state = computeArrowNavigationSelection(state, {
      direction: "up",
      shiftKey: false,
      rowCount: tracks.length,
    });
    expect(state.activeRow).toBe(2);
    expect(layout.trackIndexToDisplayRow[state.activeRow!]).toBe(3);
  });
});
