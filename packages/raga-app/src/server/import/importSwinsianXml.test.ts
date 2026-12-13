import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  convertSwinsianToItunesXmlLibrary,
  loadSwinsianLibrary,
  toMusicAppFileUrl,
} from "@adahiya/raga-lib";
import type { MusicAppTrackDefinition } from "@adahiya/raga-types";
import { afterEach, describe, expect, it } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { exportRekordboxXml } from "../export/exportRekordboxXml.js";
import { importSwinsianXml } from "./importSwinsianXml.js";

const FIXTURE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../__fixtures__/swinsian-parity-fixture.xml",
);

const CARRIED_METADATA_FIELDS = [
  "Name",
  "Artist",
  "Album",
  "Album Artist",
  "Genre",
  "Grouping",
  "Comments",
  "Year",
  "Track Number",
  "BPM",
  "Rating",
  "Play Count",
  "Total Time",
  "Bit Rate",
  "Sample Rate",
  "Size",
  "Volume Adjustment",
  "Track Type",
  "Normalization",
  "File Folder Count",
  "Library Folder Count",
  "Loved",
] as const;

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "raga-import-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Swinsian XML importer & Rekordbox XML exporter parity", () => {
  it("achieves parsed-plist Rekordbox parity and URL round-trip on the 20-track synthetic fixture", () => {
    const dir = makeTempDir();
    const store = new NativeLibraryStore({ dbPath: path.join(dir, "raga.db") });

    // Treat external SSD volume as offline so import uses XML Size and keeps file_status='ok'
    const summary = importSwinsianXml(store, {
      filepath: FIXTURE_PATH,
      mode: "initial",
      isVolumeOnline: () => false,
    });

    expect(summary.importedTracksCount).toBe(20);
    expect(summary.importedFoldersCount).toBe(2);
    expect(summary.importedPlaylistsCount).toBe(2);
    expect(summary.dedupedPlaylistEntriesCount).toBe(1);
    expect(summary.danglingTrackRefsCount).toBe(1);
    expect(summary.suggestedWatchedFolders.length).toBeGreaterThanOrEqual(2);

    const outputXmlPath = path.join(dir, "rekordbox-export.xml");
    const exportSummary = exportRekordboxXml(store, {
      outputFilepath: outputXmlPath,
      exportDate: new Date("2026-12-12T12:00:00Z"),
    });

    expect(exportSummary.trackCount).toBe(20);
    expect(exportSummary.playlistCount).toBe(4);
    expect(exportSummary.flaggedFormatCounts).toEqual([{ format: "wav", count: 2 }]);

    // Parse both legacy converter output and native exporter output for parsed-plist equality
    const rawSwinsian = loadSwinsianLibrary(FIXTURE_PATH);
    const legacyConverted = convertSwinsianToItunesXmlLibrary(rawSwinsian);
    const nativeParsed = loadSwinsianLibrary(outputXmlPath);

    expect(nativeParsed["Library Persistent ID"]).toBe(legacyConverted["Library Persistent ID"]);
    expect(Object.keys(nativeParsed.Tracks)).toHaveLength(20);

    for (const [trackIdKey, legacyTrack] of Object.entries(legacyConverted.Tracks)) {
      const trackId = Number(trackIdKey);
      const nativeTrack = nativeParsed.Tracks[trackId] as unknown as MusicAppTrackDefinition;
      const legacy = legacyTrack as unknown as MusicAppTrackDefinition;

      expect(nativeTrack).toBeDefined();
      expect(nativeTrack["Track ID"]).toBe(legacy["Track ID"]);
      expect(nativeTrack.Location).toBe(legacy.Location);
      expect(nativeTrack.Kind).toBe(legacy.Kind);
      expect(nativeTrack["Artwork Count"]).toBe(1);

      // Encoder round-trip check for every Location in the fixture
      expect(toMusicAppFileUrl(fileURLToPath(nativeTrack.Location))).toBe(nativeTrack.Location);

      // Persistent ID parity: exact match for safe integers (including a-f hex), and lossless BigInt for > 2^53
      if (trackId === 103) {
        expect(nativeTrack["Persistent ID"]).toBe("0020000000000001");
      } else {
        expect(nativeTrack["Persistent ID"]).toBe(legacy["Persistent ID"]);
      }

      // Carried metadata fields match legacy output
      for (const field of CARRIED_METADATA_FIELDS) {
        expect(nativeTrack[field]).toEqual(legacy[field]);
      }

      // Dates match
      expect((nativeTrack["Date Added"] as Date).toISOString()).toBe(
        (legacy["Date Added"] as Date).toISOString(),
      );
      expect((nativeTrack["Date Modified"] as Date).toISOString()).toBe(
        (legacy["Date Modified"] as Date).toISOString(),
      );

      // Unlisted Swinsian keys (like Composer on Track 101) are explicitly declared dropped
      expect((nativeTrack as unknown as Record<string, unknown>).Composer).toBeUndefined();
    }

    // Verify user playlists (excluding Master/Music): Persistent ID, Name, Parent, deduped ordered Track IDs
    const nativeUserPlaylists = nativeParsed.Playlists.filter(
      (p) => p.Master !== true && p.Name !== "Music",
    );
    const legacyUserPlaylists = legacyConverted.Playlists.filter(
      (p) => p.Master !== true && p.Name !== "Music",
    );
    expect(nativeUserPlaylists).toHaveLength(legacyUserPlaylists.length);

    for (let i = 0; i < legacyUserPlaylists.length; i += 1) {
      const legacyPl = legacyUserPlaylists[i];
      const nativePl = nativeUserPlaylists[i];
      expect(nativePl["Playlist Persistent ID"]).toBe(legacyPl["Playlist Persistent ID"]);
      expect(nativePl.Name).toBe(legacyPl.Name);
      expect(nativePl["Parent Persistent ID"]).toBe(legacyPl["Parent Persistent ID"]);

      // Expected Track IDs are deduplicated in first-seen order with dangling refs removed
      const seen = new Set<number>();
      const expectedTrackIds: number[] = [];
      for (const item of legacyPl["Playlist Items"]) {
        const id = item["Track ID"];
        if (!(id in nativeParsed.Tracks) || seen.has(id)) {
          continue;
        }
        seen.add(id);
        expectedTrackIds.push(id);
      }
      expect(nativePl["Playlist Items"].map((item) => item["Track ID"])).toEqual(expectedTrackIds);
    }

    store.close();
  });

  it("reports accurate replace preflight counts and preserves watched_folders & app_meta on replace", () => {
    const dir = makeTempDir();
    const store = new NativeLibraryStore({ dbPath: path.join(dir, "raga.db") });

    importSwinsianXml(store, {
      filepath: FIXTURE_PATH,
      mode: "initial",
      isVolumeOnline: () => false,
      now: new Date("2026-12-12T10:00:00Z"),
    });

    // Add a watched folder, custom flagged_formats_json, Raga playlist, Smart playlist, and edited/dirty tracks
    store.setFlaggedFormats(["wav", "flac"]);
    store.db
      .prepare(
        `INSERT INTO watched_folders (path, location_key, volume_path, label, enabled, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
      )
      .run(
        "/Volumes/DJ_SSD/Bandcamp",
        "/volumes/dj_ssd/bandcamp",
        "/Volumes/DJ_SSD",
        "Bandcamp",
        "2026-12-12T10:05:00Z",
      );

    store.db
      .prepare(
        `INSERT INTO playlists (persistent_id, name, kind, origin, sort_order, created_at, updated_at)
         VALUES ('ragaplaylist0001', 'Raga Manual', 'manual', 'raga', 10, '2026-12-12T10:10:00Z', '2026-12-12T10:10:00Z')`,
      )
      .run();

    store.db
      .prepare(
        `INSERT INTO playlists (persistent_id, name, kind, origin, sort_order, smart_rules_json, created_at, updated_at)
         VALUES ('ragasmart0000001', 'Peak 128+', 'smart', 'raga', 11, '{"kind":"group","id":"g1","match":"all","children":[]}', '2026-12-12T10:10:00Z', '2026-12-12T10:10:00Z')`,
      )
      .run();

    // Mark 1 track dirty offline and 1 track modified after last import
    store.db.prepare("UPDATE tracks SET tags_dirty = 1 WHERE id = 101").run();
    store.db
      .prepare("UPDATE tracks SET date_modified = '2026-12-12T10:30:00Z' WHERE id = 102")
      .run();

    const preflight = store.getSwinsianImportPreflight();
    expect(preflight.hasExistingLibrary).toBe(true);
    expect(preflight.existingTrackCount).toBe(20);
    expect(preflight.ragaCreatedPlaylistCount).toBe(2);
    expect(preflight.smartPlaylistCount).toBe(1);
    expect(preflight.dirtyTagCount).toBe(1);
    expect(preflight.editedTracksSinceImportCount).toBe(2);

    // Run replace re-import
    const replaceSummary = importSwinsianXml(store, {
      filepath: FIXTURE_PATH,
      mode: "replace",
      isVolumeOnline: () => false,
      now: new Date("2026-12-12T11:00:00Z"),
    });

    expect(replaceSummary.backupPath).not.toBeNull();
    expect(replaceSummary.importedTracksCount).toBe(20);
    expect(store.getAllPlaylists().filter((p) => p.origin === "raga")).toHaveLength(0);

    // watched_folders and app_meta.flagged_formats_json MUST be preserved!
    expect(store.getWatchedFolders()).toHaveLength(1);
    expect(store.getWatchedFolders()[0].label).toBe("Bandcamp");
    expect(store.getFlaggedFormats()).toEqual(["wav", "flac"]);

    // Tracks under /Volumes/DJ_SSD/Bandcamp should be linked to the preserved watched folder
    const bandcampTrack = store.getTrackRowById(101);
    expect(bandcampTrack?.watched_folder_id).toBe(store.getWatchedFolders()[0].id);

    store.close();
  });
});
