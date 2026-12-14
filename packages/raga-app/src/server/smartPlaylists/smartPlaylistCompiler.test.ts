import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { canonicalizeGenre, normalizeSearchText } from "@adahiya/raga-lib";
import type { SmartPlaylistRuleGroup } from "@adahiya/raga-types";
import { afterEach, describe, expect, it } from "vitest";

import { NativeLibraryStore } from "../db/libraryStore.js";
import { exportRekordboxXml } from "../export/exportRekordboxXml.js";
import { addTracksToPlaylist, createPlaylist } from "../playlists/playlistOperations.js";
import {
  compileSmartPlaylistRules,
  evaluateAllSmartPlaylistCounts,
  evaluateSmartPlaylist,
  evaluateSmartRules,
  validateSmartRules,
} from "./smartPlaylistCompiler.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "raga-smart-test-"));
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

function seedLibrary(store: NativeLibraryStore) {
  const now = new Date().toISOString();
  const insert = store.db.prepare(
    `INSERT INTO tracks (
      id, persistent_id, location, location_key, volume_path, format,
      title, artist, album, genre, bpm, rating, play_count, excluded, artwork_hash,
      date_added, date_modified,
      norm_title, norm_artist, norm_album, norm_genre
    ) VALUES (?, ?, ?, ?, '/', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const tracks = [
    {
      id: 1,
      pid: "1111111111111111",
      loc: "/Music/t1.aiff",
      fmt: "aiff",
      title: "Parallel 4",
      artist: "Four Tet",
      album: "Parallel",
      genre: "House, Deep House",
      bpm: 124.5,
      rating: 100,
      plays: 12,
      excluded: 0,
      art: "abc123",
    },
    {
      id: 2,
      pid: "2222222222222222",
      loc: "/Music/t2.mp3",
      fmt: "mp3",
      title: "Windowlicker",
      artist: "Aphex Twin",
      album: "Windowlicker",
      genre: "IDM, Electronic",
      bpm: 127.0,
      rating: 80,
      plays: 5,
      excluded: 0,
      art: null,
    },
    {
      id: 3,
      pid: "3333333333333333",
      loc: "/Music/t3.flac",
      fmt: "flac",
      title: "Excluded House",
      artist: "Ghost",
      album: "None",
      genre: "House",
      bpm: 126.0,
      rating: 100,
      plays: 9,
      excluded: 1,
      art: "def456",
    },
  ];

  for (const t of tracks) {
    const g = canonicalizeGenre(t.genre);
    insert.run(
      t.id,
      t.pid,
      t.loc,
      t.loc.toLowerCase(),
      t.fmt,
      t.title,
      t.artist,
      t.album,
      g.display,
      t.bpm,
      t.rating,
      t.plays,
      t.excluded,
      t.art,
      now,
      now,
      normalizeSearchText(t.title),
      normalizeSearchText(t.artist),
      normalizeSearchText(t.album),
      g.normalized,
    );
  }
}

describe("smartPlaylistCompiler & Rekordbox materialization", () => {
  it("compiles parameterized SQL safely, excludes tombstones, and evaluates text/genre/numeric/playlist rules", () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    seedLibrary(store);

    const { playlistId: manualId } = createPlaylist(store, { name: "Warmup", kind: "manual" });
    addTracksToPlaylist(store, manualId, [1]);

    // Invalid/empty rules & blank numeric values must fail validation and compile to 0 = 1 (0 matches)
    const invalidNumericRules: SmartPlaylistRuleGroup = {
      kind: "group",
      id: "root",
      match: "all",
      children: [{ kind: "rule", id: "r-blank", field: "bpm", operator: "gte", value: "" }],
    };
    expect(validateSmartRules(invalidNumericRules).valid).toBe(false);
    expect(compileSmartPlaylistRules(invalidNumericRules).sql).toContain("WHERE 0 = 1");
    expect(evaluateSmartRules(store, invalidNumericRules)).toEqual([]);

    const invalidOpRules: SmartPlaylistRuleGroup = {
      kind: "group",
      id: "root",
      match: "all",
      children: [{ kind: "rule", id: "r-bad-op", field: "bpm", operator: "contains", value: 120 }],
    };
    expect(validateSmartRules(invalidOpRules).valid).toBe(false);
    expect(evaluateSmartRules(store, invalidOpRules)).toEqual([]);

    const emptyRules: SmartPlaylistRuleGroup = {
      kind: "group",
      id: "root",
      match: "all",
      children: [],
    };
    expect(validateSmartRules(emptyRules).valid).toBe(false);
    expect(evaluateSmartRules(store, emptyRules)).toEqual([]);

    // Parameterized query with SQL-injection-like string does not break or interpolate
    const injectionRules: SmartPlaylistRuleGroup = {
      kind: "group",
      id: "root",
      match: "all",
      children: [
        {
          kind: "rule",
          id: "r1",
          field: "artist",
          operator: "contains",
          value: "'; DROP TABLE tracks; --",
        },
      ],
    };
    const compiled = compileSmartPlaylistRules(injectionRules);
    expect(compiled.sql).not.toContain("DROP TABLE");
    expect(compiled.params).toContain("%'; drop table tracks; --%");
    expect(evaluateSmartRules(store, injectionRules)).toEqual([]);

    // Genre + BPM + playlist membership + excluded=0 enforcement (track 3 is excluded=1 so must NOT match!)
    const houseRules: SmartPlaylistRuleGroup = {
      kind: "group",
      id: "root",
      match: "all",
      children: [
        { kind: "rule", id: "r1", field: "genre", operator: "contains", value: "House" },
        { kind: "rule", id: "r2", field: "bpm", operator: "between", value: [120, 130] },
        { kind: "rule", id: "r3", field: "playlist", operator: "inPlaylist", value: manualId },
      ],
    };
    expect(evaluateSmartRules(store, houseRules, { sortBy: "bpm", sortDir: "desc" })).toEqual([1]);

    // Match ANY + limit
    const anyRules: SmartPlaylistRuleGroup = {
      kind: "group",
      id: "root",
      match: "any",
      children: [
        { kind: "rule", id: "r1", field: "format", operator: "equals", value: "aiff" },
        { kind: "rule", id: "r2", field: "artist", operator: "contains", value: "Aphex" },
      ],
    };
    expect(
      evaluateSmartRules(store, anyRules, { sortBy: "rating", sortDir: "desc", limit: 2 }),
    ).toEqual([1, 2]);

    store.close();
  });

  it("materializes smart playlist matching trackIds into Rekordbox XML at export time", () => {
    const store = new NativeLibraryStore({ dbPath: ":memory:" });
    seedLibrary(store);

    const rules: SmartPlaylistRuleGroup = {
      kind: "group",
      id: "root",
      match: "all",
      children: [{ kind: "rule", id: "r1", field: "bpm", operator: "gte", value: 124 }],
    };
    const { playlistId: smartId } = createPlaylist(store, {
      name: "Peak Time 124+",
      kind: "smart",
      smartRules: rules,
      smartSortBy: "bpm",
      smartSortDir: "asc",
    });

    expect(evaluateSmartPlaylist(store, smartId)).toEqual([1, 2]);
    expect(evaluateAllSmartPlaylistCounts(store)).toEqual({ [smartId]: 2 });

    const dir = makeTempDir();
    const outXml = path.join(dir, "rekordbox-smart.xml");
    const summary = exportRekordboxXml(store, {
      outputFilepath: outXml,
      selectedPlaylistIds: [smartId],
    });

    expect(summary.playlistCount).toBe(1);
    expect(summary.trackCount).toBe(2);
    const xml = readFileSync(outXml, "utf8");
    expect(xml).toContain("Peak Time 124+");
    expect(xml).toContain("<key>Track ID</key><integer>1</integer>");
    expect(xml).toContain("<key>Track ID</key><integer>2</integer>");
    expect(xml).not.toContain("<key>Track ID</key><integer>3</integer>");

    store.close();
  });
});
