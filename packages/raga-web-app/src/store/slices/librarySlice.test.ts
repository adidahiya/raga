import type { PlaylistDefinition } from "@adahiya/raga-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppStore } from "../appStore";

function createPlaylistDef(id: string, name: string): PlaylistDefinition {
  return {
    "Playlist ID": id,
    "Playlist Persistent ID": id,
    Name: name,
    "Playlist Items": [],
  };
}

describe("librarySlice jumpToSelectedTrackPlaylist", () => {
  beforeEach(() => {
    const backingStore = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => backingStore.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backingStore.set(key, value);
      },
      removeItem: (key: string) => {
        backingStore.delete(key);
      },
    });

    useAppStore.setState({
      workspaceMode: "tracks",
      libraryPlaylists: {
        "playlist-house": createPlaylistDef("playlist-house", "House"),
        "playlist-techno": createPlaylistDef("playlist-techno", "Techno"),
      },
      selectedPlaylistId: "playlist-house",
      selectedTrackId: undefined,
      selectedTrackPlaylistId: undefined,
      pendingScrollToSelectedTrack: false,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("records the source playlist when a track is loaded and switches back to it on jump", () => {
    useAppStore.getState().setSelectedTrackId(42);
    expect(useAppStore.getState().selectedTrackPlaylistId).toBe("playlist-house");

    // User browses to a different playlist and switches to Export view
    useAppStore.getState().setSelectedPlaylistId("playlist-techno");
    useAppStore.getState().setWorkspaceMode("export");
    expect(useAppStore.getState().selectedPlaylistId).toBe("playlist-techno");
    expect(useAppStore.getState().workspaceMode).toBe("export");

    // Cmd+L switches back to the playlist in the library from which the track was loaded and requests scroll
    useAppStore.getState().jumpToSelectedTrackPlaylist();
    expect(useAppStore.getState().workspaceMode).toBe("tracks");
    expect(useAppStore.getState().selectedPlaylistId).toBe("playlist-house");
    expect(useAppStore.getState().pendingScrollToSelectedTrack).toBe(true);

    useAppStore.getState().clearPendingScrollToSelectedTrack();
    expect(useAppStore.getState().pendingScrollToSelectedTrack).toBe(false);
  });

  it("clears selectedTrackPlaylistId when selectedTrackId is cleared", () => {
    useAppStore.getState().setSelectedTrackId(42);
    expect(useAppStore.getState().selectedTrackPlaylistId).toBe("playlist-house");

    useAppStore.getState().setSelectedTrackId(undefined);
    expect(useAppStore.getState().selectedTrackPlaylistId).toBeUndefined();
  });

  it("is a no-op when no track is loaded, and does not switch playlists if the source playlist no longer exists", () => {
    useAppStore.getState().jumpToSelectedTrackPlaylist();
    expect(useAppStore.getState().selectedPlaylistId).toBe("playlist-house");
    expect(useAppStore.getState().pendingScrollToSelectedTrack).toBe(false);

    useAppStore.setState({
      selectedTrackId: 42,
      selectedTrackPlaylistId: "playlist-deleted",
      selectedPlaylistId: "playlist-techno",
    });
    useAppStore.getState().jumpToSelectedTrackPlaylist();
    expect(useAppStore.getState().selectedPlaylistId).toBe("playlist-techno");
    expect(useAppStore.getState().pendingScrollToSelectedTrack).toBe(true);
  });
});
