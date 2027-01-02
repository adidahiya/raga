import { afterEach, describe, expect, it } from "vitest";

import { type DatabaseAdapter, openSqliteDatabase } from "./adapter.js";
import { NativeLibraryStore } from "./libraryStore.js";
import { computeTrackNormalizedColumns } from "./trackRepository.js";

const openStores: NativeLibraryStore[] = [];
const openAdapters: DatabaseAdapter[] = [];

function createMemoryStore(): NativeLibraryStore {
  const store = new NativeLibraryStore({ dbPath: ":memory:" });
  openStores.push(store);
  return store;
}

afterEach(() => {
  while (openStores.length > 0) {
    openStores.pop()?.close();
  }
  while (openAdapters.length > 0) {
    openAdapters.pop()?.close();
  }
});

describe("DatabaseAdapter named parameter support", () => {
  it("supports $named parameter objects alongside positional and binary parameters for run, get, and all", () => {
    const db = openSqliteDatabase(":memory:");
    openAdapters.push(db);

    db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT, score INTEGER, payload BLOB)");

    const insertNamed = db.prepare(
      "INSERT INTO items (label, score, payload) VALUES ($label, $score, $payload)",
    );
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const res = insertNamed.run({ $label: "alpha", $score: 10, $payload: bytes });
    expect(Number(res.lastInsertRowid)).toBe(1);

    // Positional Uint8Array in params[0] must not be misclassified as a named-parameter object
    db.prepare("INSERT INTO items (payload, label, score) VALUES (?, ?, ?)").run(
      new Uint8Array([5, 6]),
      "beta",
      20,
    );

    const betaRow = db
      .prepare<{
        label: string;
        payload: Uint8Array;
      }>("SELECT label, payload FROM items WHERE label = ?")
      .get("beta");
    expect(betaRow?.label).toBe("beta");
    expect(Array.from(betaRow?.payload ?? [])).toEqual([5, 6]);

    // Mixed named + positional parameters forward trailing args cleanly
    const mixedRow = db
      .prepare<{ label: string; payload: Uint8Array }>("SELECT $label AS label, ? AS payload")
      .get({ $label: "mixed" }, new Uint8Array([7, 8]));
    expect(mixedRow?.label).toBe("mixed");
    expect(Array.from(mixedRow?.payload ?? [])).toEqual([7, 8]);

    const byNamed = db
      .prepare<{
        id: number;
        label: string;
        score: number;
      }>("SELECT id, label, score FROM items WHERE label = $label AND score >= $minScore")
      .get({ $label: "alpha", $minScore: 5 });
    expect(byNamed).toEqual({ id: 1, label: "alpha", score: 10 });

    const allNamed = db
      .prepare<{ label: string }>("SELECT label FROM items WHERE score >= $minScore ORDER BY id")
      .all({ $minScore: 10 });
    expect(allNamed.map((r) => r.label)).toEqual(["alpha", "beta"]);
  });
});

describe("TrackRepository", () => {
  it("computes and maintains norm_* columns across insertImportedTrack, insertDiscoveredTrack, updateFromDiskMetadata, and updateTags", () => {
    const store = createMemoryStore();
    const now = "2026-12-15T10:00:00.000Z";

    store.tracks.insertImportedTrack({
      id: 42,
      persistentId: "0000000000000042",
      location: "/Volumes/DJ/Café.aiff",
      locationKey: "/volumes/dj/cafe.aiff",
      volumePath: "/Volumes/DJ",
      swinsianLocationUrl: "file:///Volumes/DJ/Caf%C3%A9.aiff",
      watchedFolderId: null,
      fileStatus: "ok",
      fileSize: 1000,
      fileMtimeMs: 1700000000000,
      fileIno: "101",
      format: "aiff",
      codec: null,
      bitrate: 1411,
      sampleRate: 44100,
      bitDepth: null,
      durationMs: 240000,
      title: "Café del Mar",
      artist: "Énergía",
      album: "Ibiza",
      albumArtist: "Various Artists",
      genre: "  House,  Deep House  ",
      grouping: "Peak",
      comments: "Warmup",
      year: 1993,
      trackNumber: 1,
      bpm: 124.5,
      rating: 80,
      playCount: 5,
      volumeAdjustment: null,
      dateAdded: now,
      dateModified: now,
      swinsianTrackId: 42,
    });

    const imported = store.getTrackRowById(42)!;
    const expectedNorm = computeTrackNormalizedColumns({
      title: "Café del Mar",
      artist: "Énergía",
      album: "Ibiza",
      albumArtist: "Various Artists",
      genre: "  House,  Deep House  ",
      grouping: "Peak",
      comments: "Warmup",
    });
    expect(imported.genre).toBe("House, Deep House");
    expect(imported.norm_title).toBe(expectedNorm.normTitle);
    expect(imported.norm_artist).toBe(expectedNorm.normArtist);
    expect(imported.norm_genre).toBe(",house,deep house,");

    // updateTags without fileMtimeMs preserves existing file_mtime_ms and refreshes norm_*
    store.tracks.updateTags({
      id: 42,
      title: "Solaris",
      artist: "Bicep",
      album: "Isles",
      albumArtist: "Bicep",
      genre: "Breakbeat, UK Garage",
      grouping: "Closer",
      comments: "Vinyl rip",
      year: 2021,
      trackNumber: 3,
      bpm: 130,
      rating: 100,
      tagsDirty: 1,
      tagsDirtyFields: JSON.stringify(["title", "genre"]),
      dateModified: "2026-12-15T11:00:00.000Z",
    });

    const afterOfflineTag = store.getTrackRowById(42)!;
    expect(afterOfflineTag.title).toBe("Solaris");
    expect(afterOfflineTag.norm_title).toBe("solaris");
    expect(afterOfflineTag.norm_artist).toBe("bicep");
    expect(afterOfflineTag.norm_genre).toBe(",breakbeat,uk garage,");
    expect(afterOfflineTag.tags_dirty).toBe(1);
    expect(afterOfflineTag.tags_dirty_fields).toBe('["title","genre"]');
    expect(afterOfflineTag.file_mtime_ms).toBe(1700000000000);

    // updateTags with fileMtimeMs updates file_mtime_ms and clears tags_dirty
    store.tracks.updateTags({
      id: 42,
      title: "Solaris (Edit)",
      artist: "Bicep",
      album: "Isles",
      albumArtist: "Bicep",
      genre: "Breakbeat",
      grouping: "Closer",
      comments: "Vinyl rip",
      year: 2021,
      trackNumber: 3,
      bpm: 130,
      rating: 100,
      tagsDirty: 0,
      tagsDirtyFields: null,
      fileMtimeMs: 1700000009999,
      dateModified: "2026-12-15T12:00:00.000Z",
    });

    const afterOnlineTag = store.getTrackRowById(42)!;
    expect(afterOnlineTag.norm_title).toBe("solaris (edit)");
    expect(afterOnlineTag.norm_genre).toBe(",breakbeat,");
    expect(afterOnlineTag.tags_dirty).toBe(0);
    expect(afterOnlineTag.tags_dirty_fields).toBeNull();
    expect(afterOnlineTag.file_mtime_ms).toBe(1700000009999);

    // insertDiscoveredTrack & updateFromDiskMetadata also maintain norm_*
    const discoveredId = store.tracks.insertDiscoveredTrack({
      persistentId: "0000000000000099",
      location: "/Volumes/DJ/New.mp3",
      locationKey: "/volumes/dj/new.mp3",
      volumePath: "/Volumes/DJ",
      watchedFolderId: null,
      fileSize: 2048,
      fileMtimeMs: 1700000001000,
      fileIno: "202",
      format: "mp3",
      codec: "MP3",
      bitrate: 320,
      sampleRate: 44100,
      bitDepth: null,
      durationMs: 180000,
      title: "Déjà Vu",
      artist: "Floating Points",
      album: "Crush",
      albumArtist: "Floating Points",
      genre: "Electro",
      grouping: "",
      comments: "",
      year: 2019,
      trackNumber: 2,
      bpm: 128,
      rating: 60,
      dateAdded: now,
      dateModified: now,
    });

    expect(store.getTrackRowById(discoveredId)?.norm_title).toBe("deja vu");
    expect(store.getTrackRowById(discoveredId)?.norm_genre).toBe(",electro,");

    store.tracks.updateFromDiskMetadata({
      id: discoveredId,
      watchedFolderId: null,
      fileSize: 2050,
      fileMtimeMs: 1700000002000,
      fileIno: "202",
      format: "mp3",
      codec: "MP3",
      bitrate: 320,
      sampleRate: 44100,
      bitDepth: null,
      durationMs: 181000,
      title: "Bias",
      artist: "Floating Points",
      album: "Crush",
      albumArtist: "Floating Points",
      genre: "Techno, Electro",
      grouping: "Main",
      comments: "Updated",
      year: 2019,
      trackNumber: 2,
      bpm: 129,
      dateModified: "2026-12-15T13:00:00.000Z",
    });

    const refreshed = store.getTrackRowById(discoveredId)!;
    expect(refreshed.norm_title).toBe("bias");
    expect(refreshed.norm_genre).toBe(",techno,electro,");
    expect(refreshed.norm_comments).toBe("updated");
  });

  it("handles lifecycle, location, format swap, artwork, and stats mutations", () => {
    const store = createMemoryStore();
    const now = "2026-12-15T10:00:00.000Z";

    const id = store.tracks.insertDiscoveredTrack({
      persistentId: "0000000000000001",
      location: "/Volumes/DJ/Track.wav",
      locationKey: "/volumes/dj/track.wav",
      volumePath: "/Volumes/DJ",
      watchedFolderId: null,
      fileSize: 5000,
      fileMtimeMs: 1700000000000,
      fileIno: "300",
      format: "wav",
      codec: "PCM",
      bitrate: 1411,
      sampleRate: 44100,
      bitDepth: 16,
      durationMs: 300000,
      title: "Track",
      artist: "Artist",
      album: "Album",
      albumArtist: "",
      genre: "House",
      grouping: "",
      comments: "",
      year: 2024,
      trackNumber: 1,
      bpm: 125,
      rating: 40,
      dateAdded: now,
      dateModified: now,
    });

    store.tracks.markMissing(id);
    expect(store.getTrackRowById(id)?.file_status).toBe("missing");

    store.tracks.relinkLocation({
      id,
      location: "/Volumes/DJ/Moved/Track.wav",
      locationKey: "/volumes/dj/moved/track.wav",
      volumePath: "/Volumes/DJ",
      fileSize: null,
      fileMtimeMs: null,
      dateModified: "2026-12-15T10:05:00.000Z",
    });
    const relinked = store.getTrackRowById(id)!;
    expect(relinked.file_status).toBe("ok");
    expect(relinked.location).toBe("/Volumes/DJ/Moved/Track.wav");
    // COALESCE preserves existing size and mtime when null is passed
    expect(relinked.file_size).toBe(5000);
    expect(relinked.file_mtime_ms).toBe(1700000000000);

    store.tracks.applyFormatSwap({
      id,
      location: "/Volumes/DJ/Moved/Track.aiff",
      locationKey: "/volumes/dj/moved/track.aiff",
      volumePath: "/Volumes/DJ",
      watchedFolderId: null,
      fileSize: 4800,
      fileMtimeMs: 1700000005000,
      fileIno: "301",
      format: "aiff",
      codec: "AIFF",
      bitrate: 1411,
      sampleRate: 44100,
      bitDepth: 16,
      durationMs: 300000,
      dateModified: "2026-12-15T10:10:00.000Z",
    });
    expect(store.getTrackRowById(id)?.format).toBe("aiff");
    expect(store.getTrackRowById(id)?.tags_dirty).toBe(1);

    store.tracks.markTagsClean(id, null, true);
    expect(store.getTrackRowById(id)?.tags_dirty).toBe(0);
    expect(store.getTrackRowById(id)?.file_mtime_ms).toBe(1700000005000);

    store.tracks.setArtwork({ id, artworkHash: "abc123", artworkSource: "sidecar" });
    expect(store.getTrackRowById(id)?.artwork_hash).toBe("abc123");
    expect(store.getTrackRowById(id)?.artwork_source).toBe("sidecar");

    store.tracks.updateEmbeddedArtwork({
      id,
      artworkHash: "def456",
      fileMtimeMs: 1700000006000,
      fileSize: 4900,
      dateModified: "2026-12-15T10:15:00.000Z",
    });
    expect(store.getTrackRowById(id)?.artwork_hash).toBe("def456");
    expect(store.getTrackRowById(id)?.artwork_source).toBe("embedded");

    store.tracks.updateStats({
      id,
      rating: 100,
      playCount: 12,
      dateModified: "2026-12-15T10:20:00.000Z",
    });
    expect(store.getTrackRowById(id)?.rating).toBe(100);
    expect(store.getTrackRowById(id)?.play_count).toBe(12);

    // Tombstone & restore are idempotent and report exact change counts
    expect(store.tracks.tombstone(id)).toBe(1);
    expect(store.tracks.tombstone(id)).toBe(0);
    expect(store.tracks.restore(id)).toBe(1);
    expect(store.tracks.restore(id)).toBe(0);

    // insertTombstoneIgnore inserts excluded=1 row with norm_title populated and ignores duplicate location_key
    store.tracks.insertTombstoneIgnore({
      persistentId: "0000000000000002",
      location: "/Volumes/DJ/Old.wav",
      locationKey: "/volumes/dj/old.wav",
      volumePath: "/Volumes/DJ",
      watchedFolderId: null,
      fileSize: 5000,
      fileMtimeMs: 1700000000000,
      fileIno: "300",
      format: "wav",
      title: "Déjà Vu",
      dateAdded: now,
      dateModified: now,
    });
    store.tracks.insertTombstoneIgnore({
      persistentId: "0000000000000003",
      location: "/Volumes/DJ/Old.wav",
      locationKey: "/volumes/dj/old.wav",
      volumePath: "/Volumes/DJ",
      watchedFolderId: null,
      fileSize: 5000,
      fileMtimeMs: 1700000000000,
      fileIno: "300",
      format: "wav",
      title: "Déjà Vu",
      dateAdded: now,
      dateModified: now,
    });
    expect(store.getExcludedTracksCount()).toBe(1);

    const tombstoneRow = store.db
      .prepare<{
        id: number;
        norm_title: string;
      }>("SELECT id, norm_title FROM tracks WHERE location_key = ?")
      .get("/volumes/dj/old.wav")!;
    expect(tombstoneRow.norm_title).toBe("deja vu");
    expect(store.tracks.restore(tombstoneRow.id)).toBe(1);
    expect(store.getTrackRowById(tombstoneRow.id)?.norm_title).toBe("deja vu");

    store.tracks.deleteById(id);
    expect(store.getTrackRowById(id)).toBeUndefined();
  });
});
