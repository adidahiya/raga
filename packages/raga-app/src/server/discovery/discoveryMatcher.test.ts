import { normalizeSearchText, toLocationKey } from "@adahiya/raga-lib";
import { afterEach, describe, expect, it } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import {
  artistsMatchByTokens,
  getDiscoveryMatchCandidates,
  summarizeDiscoveryMatchCandidates,
} from "./discoveryMatcher.js";
import { DiscoveryStore } from "./discoveryStore.js";

function insertTrack(
  store: NativeLibraryStore,
  input: {
    persistentId: string;
    location: string;
    format: string;
    title: string;
    artist: string;
    durationMs?: number | null;
    bitrate?: number | null;
    dateAdded?: string;
  },
): number {
  const now = input.dateAdded ?? "2026-12-12T00:00:00.000Z";
  const res = store.db
    .prepare(
      `INSERT INTO tracks (
         persistent_id, location, location_key, volume_path, file_status, excluded, tags_dirty,
         format, bitrate, duration_ms, title, artist, album, album_artist, genre, grouping, comments,
         rating, play_count, date_added, date_modified,
         norm_title, norm_artist, norm_album, norm_album_artist, norm_genre, norm_grouping, norm_comments
       ) VALUES (
         ?, ?, ?, '/', 'ok', 0, 0,
         ?, ?, ?, ?, ?, '', '', '', '', '',
         0, 0, ?, ?,
         ?, ?, '', '', '', '', ''
       )`,
    )
    .run(
      input.persistentId,
      input.location,
      toLocationKey(input.location),
      input.format,
      input.bitrate ?? 320,
      input.durationMs ?? null,
      input.title,
      input.artist,
      now,
      now,
      normalizeSearchText(input.title),
      normalizeSearchText(input.artist),
    );
  return Number(res.lastInsertRowid);
}

describe("discoveryMatcher", () => {
  const stores: NativeLibraryStore[] = [];

  function openStore(): NativeLibraryStore {
    const store = new NativeLibraryStore({ dbPath: ":memory:", backupsDir: null });
    stores.push(store);
    return store;
  }

  afterEach(() => {
    while (stores.length > 0) {
      stores.pop()?.close();
    }
  });

  it("uses whole-word token matching for artists and avoids short-name false positives", () => {
    expect(artistsMatchByTokens("Ki", "ki", "Kiasmos", "kiasmos")).toBe(false);
    expect(artistsMatchByTokens("DJ", "dj", "DJ Sprinkles", "dj sprinkles")).toBe(true); // whole token
    expect(artistsMatchByTokens("A", "a", "Aphex Twin", "aphex twin")).toBe(false);
    expect(artistsMatchByTokens("Wilfy D,Pariah", "wilfy d,pariah", "Wilfy D", "wilfy d")).toBe(
      true,
    );
    expect(
      artistsMatchByTokens("坂本龍一", "坂本龍一", "坂本龍一, Alva Noto", "坂本龍一, alva noto"),
    ).toBe(true);
    expect(
      artistsMatchByTokens(
        "Gry Bagøien",
        "gry bagøien",
        "Francis Harris feat. Gry Bagøien",
        "francis harris feat. gry bagøien",
      ),
    ).toBe(true);
  });

  it("does not produce a high-confidence match between an original mix and a remastered remix", () => {
    const store = openStore();
    const ds = new DiscoveryStore(store);

    insertTrack(store, {
      persistentId: "0000000000000099",
      location: "/music/original.aiff",
      format: "aiff",
      title: "Track",
      artist: "Artist",
      durationMs: 360_000,
    });
    const item = ds.addManualItem({
      artist: "Artist",
      title: "Track (DJ Sprinkles Remix - 2024 Remaster)",
    });

    const candidates = getDiscoveryMatchCandidates(store);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      discoveryItemId: item.id,
      confidence: "possible",
      reason: "version_diff",
    });
  });

  it("scores high-confidence matches, prefers AIFF over MP3, and sets alreadyInLibrary", () => {
    const store = openStore();
    const ds = new DiscoveryStore(store);

    const mp3Id = insertTrack(store, {
      persistentId: "0000000000000010",
      location: "/music/m04a.mp3",
      format: "mp3",
      title: "M04A",
      artist: "Maurizio",
      durationMs: 354_000,
      dateAdded: "2026-12-01T00:00:00.000Z",
    });
    const aiffId = insertTrack(store, {
      persistentId: "0000000000000011",
      location: "/music/m04a.aiff",
      format: "aiff",
      title: "M04A",
      artist: "Maurizio",
      durationMs: 355_000, // within ±3s
      dateAdded: "2026-12-01T00:00:00.000Z",
    });
    expect(mp3Id).toBeGreaterThan(0);

    const item = ds.addManualItem({
      artist: "Maurizio",
      title: 'M04A (Full 12" Length)',
      now: new Date("2026-12-13T00:00:00.000Z"),
    });
    store.db
      .prepare("UPDATE discovery_items SET duration_ms = ? WHERE id = ?")
      .run(354_000, item.id);

    const candidates = getDiscoveryMatchCandidates(store);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      discoveryItemId: item.id,
      trackId: aiffId,
      trackFormat: "aiff",
      confidence: "high",
      reason: "exact",
      alreadyInLibrary: true,
    });
    expect(summarizeDiscoveryMatchCandidates(candidates)).toEqual({
      highCount: 1,
      possibleCount: 0,
      totalCount: 1,
    });
  });

  it("matches remix titles across bracket styles and flags version/duration mismatches as possible", () => {
    const store = openStore();
    const ds = new DiscoveryStore(store);

    const remixTrackId = insertTrack(store, {
      persistentId: "0000000000000020",
      location: "/music/francis-harris-sprinkles.flac",
      format: "flac",
      title: "You Can Always Leave (Curtains) (DJ Sprinkles Remix)",
      artist: "Francis Harris",
      durationMs: 491_000,
      dateAdded: "2026-12-14T00:00:00.000Z",
    });
    const origTrackId = insertTrack(store, {
      persistentId: "0000000000000021",
      location: "/music/other-track-extended.aiff",
      format: "aiff",
      title: "Deep Horizon (Extended Mix)",
      artist: "Floating Points",
      durationMs: 420_000,
      dateAdded: "2026-12-14T00:00:00.000Z",
    });

    const remixItem = ds.addManualItem({
      artist: "Francis Harris",
      title: "You Can Always Leave (Curtains) [feat. Gry Bagøien] [DJ Sprinkles Remix]",
      now: new Date("2026-12-13T00:00:00.000Z"),
    });
    store.db
      .prepare("UPDATE discovery_items SET duration_ms = ? WHERE id = ?")
      .run(492_000, remixItem.id);

    const durationMismatchItem = ds.addManualItem({
      artist: "Floating Points",
      title: "Deep Horizon (Radio Edit)",
      now: new Date("2026-12-13T00:00:00.000Z"),
    });
    store.db
      .prepare("UPDATE discovery_items SET duration_ms = ? WHERE id = ?")
      .run(220_000, durationMismatchItem.id);

    const candidates = getDiscoveryMatchCandidates(store);
    const byItem = new Map(candidates.map((c) => [c.discoveryItemId, c]));

    expect(byItem.get(remixItem.id)).toMatchObject({
      trackId: remixTrackId,
      confidence: "high",
      reason: "exact",
      alreadyInLibrary: false,
    });
    expect(byItem.get(durationMismatchItem.id)).toMatchObject({
      trackId: origTrackId,
      confidence: "possible",
      reason: "version_diff",
    });

    // Rejecting the match suppresses it on subsequent scans
    expect(ds.rejectMatch(remixItem.id, remixTrackId)).toBe(true);
    const afterReject = getDiscoveryMatchCandidates(store);
    expect(afterReject.find((c) => c.discoveryItemId === remixItem.id)).toBeUndefined();
  });
});
