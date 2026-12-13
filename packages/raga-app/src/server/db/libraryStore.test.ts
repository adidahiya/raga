import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { openSqliteDatabase } from "./adapter.js";
import { createWalSafeBackup } from "./backup.js";
import { NativeLibraryStore } from "./libraryStore.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "raga-store-test-"));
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

describe("NativeLibraryStore & WAL-safe backups", () => {
  it("opens node:sqlite in WAL mode, applies Schema v1 migrations idempotently, and persists rows", () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "raga.db");

    const store = new NativeLibraryStore({ dbPath });
    expect(store.schemaVersion).toBe(1);

    const journalMode = store.db.prepare<{ journal_mode: string }>("PRAGMA journal_mode;").get();
    expect(journalMode?.journal_mode.toLowerCase()).toBe("wal");

    const foreignKeys = store.db.prepare<{ foreign_keys: number }>("PRAGMA foreign_keys;").get();
    expect(foreignKeys?.foreign_keys).toBe(1);

    store.setFlaggedFormats(["wav", "flac"]);
    expect(store.getFlaggedFormats()).toEqual(["wav", "flac"]);
    store.close();

    // Reopening applies migrations idempotently and retains app_meta
    const reopened = new NativeLibraryStore({ dbPath });
    expect(reopened.schemaVersion).toBe(1);
    expect(reopened.getFlaggedFormats()).toEqual(["wav", "flac"]);
    reopened.close();
  });

  it("creates self-contained VACUUM INTO backups capturing uncommitted WAL frames and prunes beyond 5", () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "raga.db");
    const backupsDir = path.join(dir, "backups");
    const store = new NativeLibraryStore({ dbPath, backupsDir });

    const now = "2026-12-12T12:00:00.000Z";
    store.db
      .prepare(
        `INSERT INTO tracks (
          id, persistent_id, location, location_key, volume_path, format,
          title, date_added, date_modified
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        1,
        "0000000000abcdef",
        "/Volumes/DJ_SSD/Track1.aiff",
        "/volumes/dj_ssd/track1.aiff",
        "/Volumes/DJ_SSD",
        "aiff",
        "Track 1",
        now,
        now,
      );

    store.db
      .prepare(
        `INSERT INTO playlists (
          id, persistent_id, name, kind, origin, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, 'manual', 'raga', 0, ?, ?)`,
      )
      .run(10, "playlist00000001", "Test Set", now, now);

    store.db
      .prepare(
        "INSERT INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, 0, ?)",
      )
      .run(10, 1, now);

    // Run 7 backups without manually checkpointing WAL first; retention should keep 5 newest
    let latestBackupPath = "";
    for (let i = 0; i < 7; i += 1) {
      latestBackupPath = createWalSafeBackup(store.db, backupsDir, {
        maxBackups: 5,
        now: new Date(Date.UTC(2026, 11, 12, 12, 0, i)),
      });
    }

    const remainingFiles = readdirSync(backupsDir).filter((f) => f.endsWith(".db"));
    expect(remainingFiles).toHaveLength(5);

    // Open the latest backup independently and verify exact track & playlist row counts
    const backupDb = openSqliteDatabase(latestBackupPath);
    const trackCount = backupDb
      .prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM tracks")
      .get();
    const playlistCount = backupDb
      .prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM playlists")
      .get();
    const membershipCount = backupDb
      .prepare<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM playlist_tracks")
      .get();

    expect(trackCount?.cnt).toBe(1);
    expect(playlistCount?.cnt).toBe(1);
    expect(membershipCount?.cnt).toBe(1);

    backupDb.close();
    store.close();
  });
});
