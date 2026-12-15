import path from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeSearchText, toLocationKey } from "@adahiya/raga-lib";
import { afterEach, describe, expect, it } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { importSwinsianXml } from "../import/importSwinsianXml.js";
import { applyFormatSwaps } from "../swaps/formatSwapService.js";
import { VolumeStatusMonitor } from "../volumeStatus.js";
import { WantlistStore } from "./wantlistStore.js";

const FIXTURE_XML = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../__fixtures__/swinsian-parity-fixture.xml",
);

function insertTrack(
  store: NativeLibraryStore,
  input: {
    persistentId: string;
    location: string;
    format: string;
    title: string;
    artist: string;
    durationMs?: number | null;
    dateAdded?: string;
  },
): number {
  const now = input.dateAdded ?? "2026-12-10T00:00:00.000Z";
  const res = store.db
    .prepare(
      `INSERT INTO tracks (
         persistent_id, location, location_key, volume_path, file_status, excluded, tags_dirty,
         format, duration_ms, title, artist, album, album_artist, genre, grouping, comments,
         rating, play_count, date_added, date_modified,
         norm_title, norm_artist, norm_album, norm_album_artist, norm_genre, norm_grouping, norm_comments
       ) VALUES (
         ?, ?, ?, '/', 'ok', 0, 0,
         ?, ?, ?, ?, '', '', '', '', '',
         0, 0, ?, ?,
         ?, ?, '', '', '', '', ''
       )`,
    )
    .run(
      input.persistentId,
      input.location,
      toLocationKey(input.location),
      input.format,
      input.durationMs ?? 300_000,
      input.title,
      input.artist,
      now,
      now,
      normalizeSearchText(input.title),
      normalizeSearchText(input.artist),
    );
  return Number(res.lastInsertRowid);
}

describe("WantlistStore (v2 migration, CRUD, Format Swap & Replace preservation)", () => {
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

  it("applies migration v2 cleanly and excludes baseline_skipped from listVisibleItems", () => {
    const store = openStore();
    expect(store.schemaVersion).toBeGreaterThanOrEqual(2);

    const ds = new WantlistStore(store);
    const src = ds.upsertSource({
      kind: "apple_music_playlist",
      name: "Favorite Songs",
      externalId: "FAV001",
      initialCutoffDays: 30,
    });
    expect(src.name).toBe("Favorite Songs");
    expect(ds.hasInitializedEnabledSource()).toBe(false);

    const manual = ds.addManualItem({
      artist: "Maurizio",
      title: 'M04A (Full 12" Length)',
      notes: "Check Hard Wax",
    });
    expect(manual.status).toBe("to_acquire");

    // Insert a baseline_skipped row and a dismissed row directly to verify promoteBaseline
    const oldDate = "2026-10-01T00:00:00.000Z";
    const recentDate = "2026-11-20T00:00:00.000Z";
    const nowIso = "2026-12-13T00:00:00.000Z";
    store.db
      .prepare(
        `INSERT INTO wantlist_items (
           source_kind, source_id, source_playlist_name, external_id, status,
           title, artist, source_date_added, norm_title, norm_artist, core_title, remix_signature,
           created_at, updated_at
         ) VALUES
           ('apple_music', ?, 'Favorite Songs', 'EXT1', 'baseline_skipped', 'Old Track', 'Artist', ?, 'old track', 'artist', 'old track', '', ?, ?),
           ('apple_music', ?, 'Favorite Songs', 'EXT2', 'baseline_skipped', 'Mid Track', 'Artist', ?, 'mid track', 'artist', 'mid track', '', ?, ?),
           ('apple_music', ?, 'Favorite Songs', 'EXT3', 'dismissed', 'Dismissed Track', 'Artist', ?, 'dismissed track', 'artist', 'dismissed track', '', ?, ?)`,
      )
      .run(
        src.id,
        oldDate,
        nowIso,
        nowIso,
        src.id,
        recentDate,
        nowIso,
        nowIso,
        src.id,
        recentDate,
        nowIso,
        nowIso,
      );

    expect(ds.getBaselineSkippedCount()).toBe(2);
    // Visible items exclude baseline_skipped (1 manual + 1 dismissed = 2)
    expect(ds.listVisibleItems().map((i) => i.title)).toEqual([
      'M04A (Full 12" Length)',
      "Dismissed Track",
    ]);

    // Promote 30-day window (2026-11-13..2026-12-13) -> only Mid Track promotes; Dismissed stays dismissed
    const promoted = ds.promoteBaseline({
      sourceId: src.id,
      cutoffDays: 30,
      now: new Date("2026-12-13T00:00:00.000Z"),
    });
    expect(promoted).toBe(1);
    expect(ds.getBaselineSkippedCount()).toBe(1);

    const visible = ds.listVisibleItems();
    const mid = visible.find((i) => i.externalId === "EXT2");
    const dismissed = visible.find((i) => i.externalId === "EXT3");
    expect(mid?.status).toBe("to_acquire");
    expect(dismissed?.status).toBe("dismissed");
  });

  it("repoints matched_track_id and rejected matches across Format Swaps without nulling links", async () => {
    const store = openStore();
    const ds = new WantlistStore(store);

    const oldWavId = insertTrack(store, {
      persistentId: "0000000000000001",
      location: "/music/maurizio-m04a.wav",
      format: "wav",
      title: "M04A",
      artist: "Maurizio",
    });
    const newAiffId = insertTrack(store, {
      persistentId: "0000000000000002",
      location: "/music/maurizio-m04a.aiff",
      format: "aiff",
      title: "M04A",
      artist: "Maurizio",
    });

    const acquiredItem = ds.addManualItem({ artist: "Maurizio", title: "M04A" });
    const rejectedItem = ds.addManualItem({ artist: "Maurizio", title: "M04A (Other)" });

    expect(ds.confirmMatches([{ itemId: acquiredItem.id, trackId: newAiffId }])).toBe(1);
    expect(ds.rejectMatch(rejectedItem.id, newAiffId)).toBe(true);

    const volumeStatus = new VolumeStatusMonitor({ store });

    const swapRes = await applyFormatSwaps(store, volumeStatus, {
      pairs: [{ oldTrackId: oldWavId, newTrackId: newAiffId }],
      oldFileAction: "keep",
      fileTagWriter: () => undefined,
    });
    expect(swapRes.appliedCount).toBe(1);

    // Acquired item MUST now point to oldWavId (which absorbed the AIFF file) instead of NULL
    const afterAcquired = ds.getItemById(acquiredItem.id);
    expect(afterAcquired?.status).toBe("acquired");
    expect(afterAcquired?.matchedTrackId).toBe(oldWavId);
    expect(afterAcquired?.matchedTrackPersistentId).toBe("0000000000000001");

    // Rejected match must now be keyed on oldRow's persistent_id
    const rejected = store.db
      .prepare<{
        track_persistent_id: string;
      }>("SELECT track_persistent_id FROM wantlist_rejected_matches WHERE wantlist_item_id = ?")
      .all(rejectedItem.id);
    expect(rejected.map((r) => r.track_persistent_id)).toEqual(["0000000000000001"]);
  });

  it("re-links acquired items and preserves persistent-ID rejections across Swinsian Replace re-imports", () => {
    const store = openStore();
    const ds = new WantlistStore(store);

    importSwinsianXml(store, {
      filepath: FIXTURE_XML,
      mode: "initial",
      backupsDir: null,
      isVolumeOnline: () => false,
    });

    const tracks = store.getAllActiveTracks();
    expect(tracks.length).toBeGreaterThanOrEqual(2);
    const targetTrack = tracks[0];
    const rejectedTrack = tracks[1];

    const acquiredItem = ds.addManualItem({
      artist: targetTrack.artist,
      title: targetTrack.title,
    });
    const otherItem = ds.addManualItem({
      artist: rejectedTrack.artist,
      title: rejectedTrack.title,
    });

    expect(ds.confirmMatches([{ itemId: acquiredItem.id, trackId: targetTrack.id }])).toBe(1);
    expect(ds.rejectMatch(otherItem.id, rejectedTrack.id)).toBe(true);

    // Run Replace re-import (which executes DELETE FROM tracks with foreign_keys = ON)
    importSwinsianXml(store, {
      filepath: FIXTURE_XML,
      mode: "replace",
      backupsDir: null,
      isVolumeOnline: () => false,
    });

    const relinked = ds.getItemById(acquiredItem.id);
    expect(relinked?.status).toBe("acquired");
    expect(relinked?.matchedTrackPersistentId).toBe(targetTrack.persistentId);
    expect(relinked?.matchedTrackId).toBe(targetTrack.id);

    const rejectedRows = store.db
      .prepare<{
        track_persistent_id: string;
      }>("SELECT track_persistent_id FROM wantlist_rejected_matches WHERE wantlist_item_id = ?")
      .all(otherItem.id);
    expect(rejectedRows.map((r) => r.track_persistent_id)).toEqual([rejectedTrack.persistentId]);
  });
});
