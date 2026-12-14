import { describe, expect, it } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import {
  addTracksToPlaylist,
  createPlaylist,
  deletePlaylist,
  removeTracksFromPlaylist,
  reorderPlaylistTracks,
  updatePlaylist,
} from "./playlistOperations.js";

function seedTracks(store: NativeLibraryStore, count: number): void {
  const now = "2026-12-12T12:00:00.000Z";
  for (let i = 1; i <= count; i++) {
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          title, date_added, date_modified
        ) VALUES (?, ?, ?, ?, '/', 'mp3', ?, ?, ?)`,
      )
      .run(
        i,
        i.toString(16).padStart(16, "0"),
        `/Music/track-${String(i)}.mp3`,
        `/music/track-${String(i)}.mp3`,
        `Track ${String(i)}`,
        now,
        now,
      );
  }
}

describe("playlistOperations", () => {
  it("supports folder/playlist CRUD, idempotent track addition, dense removal, and cascading folder delete without deleting tracks", () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    seedTracks(store, 4);

    const { playlistId: folderId } = createPlaylist(store, {
      name: "Sets 2026",
      kind: "folder",
    });
    const { playlistId } = createPlaylist(store, {
      name: "Warmup",
      kind: "manual",
      parentId: folderId,
    });

    const added1 = addTracksToPlaylist(store, playlistId, [1, 2, 3]);
    expect(added1.addedCount).toBe(3);
    expect(added1.playlist.trackIds).toEqual([1, 2, 3]);

    // Idempotent duplicate add ignores existing members
    const added2 = addTracksToPlaylist(store, playlistId, [2, 3, 4]);
    expect(added2.addedCount).toBe(1);
    expect(added2.playlist.trackIds).toEqual([1, 2, 3, 4]);

    // Remove middle track & verify dense order preserved
    const removed = removeTracksFromPlaylist(store, playlistId, [2]);
    expect(removed.removedCount).toBe(1);
    expect(removed.playlist.trackIds).toEqual([1, 3, 4]);

    // Rename playlist
    const renamed = updatePlaylist(store, { playlistId, name: "Warmup (Updated)" });
    expect(renamed.name).toBe("Warmup (Updated)");

    // Cascading delete removes folder + child playlist, leaves tracks untouched
    const { deletedPlaylistIds } = deletePlaylist(store, folderId);
    expect(deletedPlaylistIds.sort((a, b) => a - b)).toEqual([folderId, playlistId]);
    expect(store.getAllPlaylists()).toHaveLength(0);
    expect(store.getAllActiveTracks()).toHaveLength(4);

    store.close();
  });

  it("enforces exact permutation validation on reorderPlaylistTracks and throws PLAYLIST_MEMBERSHIP_CHANGED on mismatch", () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    seedTracks(store, 4);

    const { playlistId } = createPlaylist(store, { name: "Peak", kind: "manual" });
    addTracksToPlaylist(store, playlistId, [1, 2, 3]);

    // Valid exact permutation succeeds
    const reordered = reorderPlaylistTracks(store, playlistId, [3, 1, 2]);
    expect(reordered.trackIds).toEqual([3, 1, 2]);

    // Missing track throws PLAYLIST_MEMBERSHIP_CHANGED
    const assertMembershipChanged = (fn: () => unknown) => {
      let caught: unknown;
      try {
        fn();
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as { code?: string }).code).toBe("PLAYLIST_MEMBERSHIP_CHANGED");
    };

    assertMembershipChanged(() => reorderPlaylistTracks(store, playlistId, [3, 1]));

    // Extra/different track throws PLAYLIST_MEMBERSHIP_CHANGED
    assertMembershipChanged(() => reorderPlaylistTracks(store, playlistId, [3, 1, 4]));

    // Duplicate track ID throws PLAYLIST_MEMBERSHIP_CHANGED
    assertMembershipChanged(() => reorderPlaylistTracks(store, playlistId, [3, 3, 1]));

    store.close();
  });

  it("rejects non-folder parents and folder cycles", () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    const { playlistId: manualId } = createPlaylist(store, { name: "Manual", kind: "manual" });
    const { playlistId: folderA } = createPlaylist(store, { name: "Folder A", kind: "folder" });
    const { playlistId: folderB } = createPlaylist(store, {
      name: "Folder B",
      kind: "folder",
      parentId: folderA,
    });

    // Cannot create or move a playlist under a manual playlist
    expect(() =>
      createPlaylist(store, { name: "Child", kind: "manual", parentId: manualId }),
    ).toThrow(/must be a folder/);
    expect(() => updatePlaylist(store, { playlistId: folderB, parentId: manualId })).toThrow(
      /must be a folder/,
    );

    // Cannot create a folder cycle (A -> B -> A)
    expect(() => updatePlaylist(store, { playlistId: folderA, parentId: folderB })).toThrow(
      /cycle/i,
    );

    store.close();
  });
});
