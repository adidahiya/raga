import { beforeEach, describe, expect, it } from "vitest";
import { create } from "zustand";
import { immer } from "zustand/middleware/immer";

import type { AppStore } from "../appStore";
import {
  createTrackTableSlice,
  type TrackTableActions,
  type TrackTableState,
} from "./trackTableSlice";

function createTestStore() {
  return create<TrackTableState & TrackTableActions>()(
    immer((set, get, api) =>
      createTrackTableSlice(
        set as Parameters<typeof createTrackTableSlice>[0],
        get as unknown as () => AppStore,
        api as Parameters<typeof createTrackTableSlice>[2],
      ),
    ),
  );
}

describe("trackTableSlice", () => {
  let store: ReturnType<typeof createTestStore>;

  beforeEach(() => {
    store = createTestStore();
  });

  it("hides and shows toggleable columns while protecting non-hideable columns", () => {
    store.getState().setTrackTableColumnVisible("bpm", false);
    store.getState().setTrackTableColumnVisible("dateAdded", false);
    expect(store.getState().trackTableHiddenColumns).toEqual(["bpm", "dateAdded"]);

    // Duplicate hide is a no-op
    store.getState().setTrackTableColumnVisible("bpm", false);
    expect(store.getState().trackTableHiddenColumns).toEqual(["bpm", "dateAdded"]);

    // Non-hideable column ("name") cannot be hidden
    store.getState().setTrackTableColumnVisible("name", false);
    expect(store.getState().trackTableHiddenColumns).not.toContain("name");

    // Re-showing removes the column from hidden list
    store.getState().setTrackTableColumnVisible("bpm", true);
    expect(store.getState().trackTableHiddenColumns).toEqual(["dateAdded"]);
  });

  it("toggles column visibility cleanly", () => {
    store.getState().toggleTrackTableColumnVisibility("genre");
    expect(store.getState().trackTableHiddenColumns).toEqual(["genre"]);

    store.getState().toggleTrackTableColumnVisibility("genre");
    expect(store.getState().trackTableHiddenColumns).toEqual([]);

    // Toggling non-hideable column has no effect
    store.getState().toggleTrackTableColumnVisibility("name");
    expect(store.getState().trackTableHiddenColumns).toEqual([]);
  });

  it("persists clamped widths for resizable columns and ignores fixed-width columns", () => {
    store.getState().setTrackTableColumnWidth("name", 312.6);
    store.getState().setTrackTableColumnWidth("artist", 40);
    store.getState().setTrackTableColumnWidth("genre", 700);
    expect(store.getState().trackTableColumnWidths).toEqual({
      name: 313,
      artist: 100,
      genre: 480,
    });

    // Fixed-width columns are ignored
    store.getState().setTrackTableColumnWidth("index", 150);
    store.getState().setTrackTableColumnWidth("artwork", 150);
    store.getState().setTrackTableColumnWidth("bpm", 150);
    store.getState().setTrackTableColumnWidth("rating", 150);
    store.getState().setTrackTableColumnWidth("fileType", 150);
    store.getState().setTrackTableColumnWidth("source", 150);
    store.getState().setTrackTableColumnWidth("dateAdded", 150);
    expect(store.getState().trackTableColumnWidths).toEqual({
      name: 313,
      artist: 100,
      genre: 480,
    });

    // Non-finite values are ignored
    store.getState().setTrackTableColumnWidth("name", Number.NaN);
    expect(store.getState().trackTableColumnWidths.name).toBe(313);
  });

  it("resets hidden columns and custom widths to defaults", () => {
    store.getState().setTrackTableColumnVisible("bpm", false);
    store.getState().setTrackTableColumnWidth("name", 360);

    store.getState().resetTrackTableColumns();

    expect(store.getState().trackTableHiddenColumns).toEqual([]);
    expect(store.getState().trackTableColumnWidths).toEqual({});
  });
});
