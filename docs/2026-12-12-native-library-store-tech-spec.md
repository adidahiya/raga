# Native Library Store, Folder Watcher & Artwork Pipeline — Technical Spec

**Date:** 2026-12-12
**Status:** Ready for Implementation (Final Spec Revision)
**Parent Design Doc:** [Raga as a Swinsian Replacement](./2026-12-12-swinsian-replacement-design.md)
**Companion Spec:** [IPC, State Sync & UI Architecture Spec](./2026-12-12-ipc-and-ui-architecture-spec.md)

---

## 1. System Architecture & Process Placement

Raga targets **Apple Silicon macOS (`darwin-arm64`)** and already separates Electron work across three OS processes (`packages/raga-app`):

1. **Main Process (`src/main.ts`)**: Window management, OS-native dialogs (`dialog.showOpenDialog`), Finder integration (`shell.showItemInFolder`), and IPC routing.
2. **Utility Process (`src/server.ts`)**: Long-lived Node worker running `appServer.ts`, the SQLite database, the `volumeStatus` monitor, the folder watcher/reconciler, and the always-on `@tinyhttp/app` localhost HTTP server (`audioFilesServer.ts`).
3. **Renderer Process (`raga-web-app`)**: React UI, Zustand state, `@glideapps/glide-data-grid`, WaveSurfer audio player.

### Why SQLite & the Watcher Live in the Utility Process

- All heavy I/O (SQLite queries/writes, built-in recursive `fs.watch`, `music-metadata` / `node-taglib-sharp` tag I/O, bundled `darwin-arm64` FFmpeg artwork resizing, XML import/export) runs **off the renderer UI thread** and **off Electron's Main process**.
- The utility process owns `audioFilesServer.ts`, which starts **unconditionally at utility process boot** (without requiring or validating an audio root folder) and serves both audio (`/audio/:trackId`) and cached album artwork (`/artwork/:hash`) over localhost.
- Main process passes Electron's resolved `app.getPath("userData")` to the utility process at fork time (via `env` in `utilityProcess.fork`) so the utility process knows where `raga.db`, `backups/`, and `artwork/` live.

### Database & Cache Layout

```text
~/Library/Application Support/raga-app/
├── raga.db                  # Primary SQLite database (WAL mode)
├── raga.db-wal              # SQLite write-ahead log
├── raga.db-shm              # SQLite shared memory index
├── backups/
│   └── raga-<timestamp>.db  # WAL-safe VACUUM INTO snapshots (retain latest 5)
└── artwork/
    ├── thumb/<hash32>.webp  # 64×64px (2× retina for 24px TrackTable / 36px Now Playing)
    └── full/<hash32>.webp   # 512×512px (2× retina for 200px Track Inspector)
```

### SQLite Driver Selection: `node:sqlite` vs. `better-sqlite3`

`packages/raga-app/forge.config.mjs` currently builds with `@electron-forge/plugin-vite` and ships **zero native C++ addons** (no `node-gyp` or `@electron/rebuild` pipeline).

- **Primary choice: built-in `node:sqlite` (`DatabaseSync`)**
  - Electron 39 bundles Node 22.20+ and the monorepo runs Node 26 LTS. If Electron 39's embedded Node binary exposes `node:sqlite`, we get synchronous, zero-dependency, Apple-Silicon-safe SQLite with no native rebuilds.
- **Phase 1a Day-1 Gate**: Stand up a `test` script in `packages/raga-app` and run a smoke test verifying `import { DatabaseSync } from "node:sqlite"` both under that test runner and inside `yarn dev:electron` (`server.ts`) + a packaged `yarn dist` `.app` bundle.
- **Fallback choice: `better-sqlite3`**
  - If Electron 39 disables `node:sqlite` at compile time, fall back to `better-sqlite3` behind a thin 40-line `DatabaseAdapter` interface in `packages/raga-app/src/server/db/adapter.ts` (identical synchronous `prepare().get/all/run()` + transaction API), adding `@electron-forge/plugin-auto-unpack-natives` in `forge.config.mjs`.

### WAL-Safe Backups (`VACUUM INTO`)

Copying `raga.db` directly is unsafe in WAL mode because recent commits may reside only in `raga.db-wal`. Before every destructive re-import or schema migration:

1. Execute `VACUUM INTO ?` targeting `backups/raga-<YYYYMMDD-HHmmss>.db` (atomic, self-contained SQLite file capturing all WAL frames).
2. Enforce a retention rule keeping the **5 newest** backup files in `backups/` and pruning older files.

---

## 2. SQLite Schema & Migrations

### Connection Pragmas (applied on every open)

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
```

### Schema Version 1 DDL

```sql
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Expected keys:
--   library_persistent_id   (16-char hex string preserved from Swinsian or generated on fresh init)
--   flagged_formats_json    (default: '["wav"]', configurable e.g. '["wav","flac"]')
--   last_swinsian_import_at (ISO-8601 timestamp)
--   last_swinsian_xml_path  (string)

CREATE TABLE watched_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,                 -- Verbatim POSIX path as returned by macOS dialog/FS
  location_key TEXT NOT NULL UNIQUE,  -- toLocationKey(path): NFC + lowercase for HFS+ uniqueness
  volume_path TEXT NOT NULL,          -- Mount root on macOS, e.g. /Volumes/DJ_SSD (or '/' for internal disk)
  label TEXT NOT NULL,                -- Display name, defaults to basename
  enabled INTEGER NOT NULL DEFAULT 1, -- 0 or 1
  last_scan_at TEXT,                  -- ISO-8601
  created_at TEXT NOT NULL
);

CREATE TABLE tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,  -- Exported as Music.app XML "Track ID"
  persistent_id TEXT NOT NULL UNIQUE,    -- Stable 16-char lowercase hex string (matches legacy converter)

  -- Path identity (HFS+-safe & Rekordbox-parity-safe)
  location TEXT NOT NULL,                -- Verbatim POSIX path as reported by FS / Swinsian (no NFC rewrite)
  location_key TEXT NOT NULL UNIQUE,     -- toLocationKey(location): NFC + lowercase for HFS+ lookup/uniqueness
  volume_path TEXT NOT NULL,             -- resolveVolumePath(location): '/Volumes/<Name>' or '/' (scopes inode matches)
  swinsian_location_url TEXT,            -- Original Swinsian XML Location URL, emitted verbatim until moved/relinked
  watched_folder_id INTEGER REFERENCES watched_folders(id) ON DELETE SET NULL,

  -- File tracking, tombstones & offline dirty queue
  -- Note: volume offline state is derived at runtime per watched folder/volume, NEVER persisted here.
  file_status TEXT NOT NULL DEFAULT 'ok' CHECK (file_status IN ('ok', 'missing')),
  excluded INTEGER NOT NULL DEFAULT 0,   -- 1 = tombstoned ("Remove from Library" or Duplicate Merge)
  tags_dirty INTEGER NOT NULL DEFAULT 0, -- 1 = edited while offline; flush to disk before any re-read
  file_size INTEGER,                     -- Bytes
  file_mtime_ms INTEGER,                 -- Last seen fs.Stats.mtimeMs (rounded integer)
  file_ino TEXT,                         -- Stringified st_ino ONLY (no st_dev; HFS+ file IDs survive remounts)

  -- Audio technical properties
  format TEXT NOT NULL,                  -- Lowercase canonical: 'mp3' | 'aiff' | 'flac' | 'wav' | 'm4a' | 'aac' | 'ogg'
  codec TEXT,                            -- e.g. 'MPEG 1 Layer 3', 'PCM', 'FLAC', 'ALAC'
  bitrate INTEGER,                       -- kbps (e.g. 320, 1411)
  sample_rate INTEGER,                   -- Hz (e.g. 44100, 48000, 96000)
  bit_depth INTEGER,                     -- e.g. 16, 24 (nullable for lossy formats)
  duration_ms INTEGER,                   -- Exported as Music.app XML "Total Time"

  -- User & tag metadata
  title TEXT NOT NULL DEFAULT '',
  artist TEXT NOT NULL DEFAULT '',
  album TEXT NOT NULL DEFAULT '',
  album_artist TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '',        -- Display string: canonicalized ", " separated, e.g. "House, Deep House"
  grouping TEXT NOT NULL DEFAULT '',
  comments TEXT NOT NULL DEFAULT '',
  year INTEGER,
  track_number INTEGER,
  bpm REAL,                              -- Rounded on ID3v2 TBPM write
  rating INTEGER NOT NULL DEFAULT 0,     -- 0..100 (20 per star); DB always wins on re-read
  play_count INTEGER NOT NULL DEFAULT 0, -- DB always wins on re-read
  volume_adjustment INTEGER,

  -- Artwork reference (32-char truncated SHA-256 hex of source image bytes; NULL if no art)
  artwork_hash TEXT,
  artwork_source TEXT CHECK (artwork_source IN ('embedded', 'sidecar')),

  -- Timestamps & provenance
  date_added TEXT NOT NULL,              -- ISO-8601
  date_modified TEXT NOT NULL,           -- ISO-8601
  swinsian_track_id INTEGER,             -- Original Swinsian Track ID if imported

  -- Normalized search/filter/dedupe columns (maintained on every write via normalizeSearchText())
  norm_title TEXT NOT NULL DEFAULT '',
  norm_artist TEXT NOT NULL DEFAULT '',
  norm_album TEXT NOT NULL DEFAULT '',
  norm_album_artist TEXT NOT NULL DEFAULT '',
  norm_genre TEXT NOT NULL DEFAULT '',   -- Leading/trailing comma wrapped, e.g. ",house,deep house,"
  norm_grouping TEXT NOT NULL DEFAULT '',
  norm_comments TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_tracks_active ON tracks(excluded) WHERE excluded = 0;
CREATE INDEX idx_tracks_watched_folder ON tracks(watched_folder_id) WHERE excluded = 0;
CREATE INDEX idx_tracks_file_status ON tracks(file_status) WHERE excluded = 0;
CREATE INDEX idx_tracks_tags_dirty ON tracks(tags_dirty) WHERE tags_dirty = 1 AND excluded = 0;
CREATE INDEX idx_tracks_format ON tracks(format) WHERE excluded = 0;
CREATE INDEX idx_tracks_date_added ON tracks(date_added DESC) WHERE excluded = 0;
CREATE INDEX idx_tracks_volume_ino ON tracks(volume_path, file_ino) WHERE file_ino IS NOT NULL;
CREATE INDEX idx_tracks_dedupe ON tracks(norm_artist, norm_title) WHERE excluded = 0;
CREATE INDEX idx_tracks_artwork_hash ON tracks(artwork_hash) WHERE artwork_hash IS NOT NULL;

CREATE TABLE playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persistent_id TEXT NOT NULL UNIQUE,    -- Preserved verbatim from Swinsian; random 16-char lowercase hex for Raga playlists
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('manual', 'folder', 'smart')),
  origin TEXT NOT NULL DEFAULT 'raga' CHECK (origin IN ('swinsian', 'raga')),
  parent_id INTEGER REFERENCES playlists(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0, -- Sibling display order within parent_id
  description TEXT NOT NULL DEFAULT '',

  -- Smart playlist config (non-null iff kind = 'smart')
  smart_rules_json TEXT,                 -- Serialized SmartPlaylistRuleGroup AST
  smart_sort_by TEXT,                    -- Allowlisted SmartPlaylistSortField
  smart_sort_dir TEXT CHECK (smart_sort_dir IN ('asc', 'desc')),
  smart_limit INTEGER,                   -- Optional max track count

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_playlists_parent ON playlists(parent_id, sort_order);

-- Each track appears at most once per manual playlist.
CREATE TABLE playlist_tracks (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,             -- Dense 0-based order, maintained atomically per playlist
  added_at TEXT NOT NULL,
  PRIMARY KEY (playlist_id, track_id)
);

CREATE INDEX idx_playlist_tracks_playlist_pos ON playlist_tracks(playlist_id, position);
CREATE INDEX idx_playlist_tracks_track ON playlist_tracks(track_id);
```

### Key Schema Decisions

1. **HFS+ path preservation (`location`, `location_key`, `swinsian_location_url`)**:
   - The user's SSD is Mac OS Extended (Journaled) / HFS+, which stores filenames in NFD decomposed form and is case-insensitive by default.
   - `location` stores the exact POSIX string reported by the filesystem / Swinsian (no Unicode normalization mutating it).
   - `location_key` is computed by a single `toLocationKey(posixPath)` helper (`path.normalize(p).normalize("NFC").toLowerCase()`), providing the `UNIQUE` constraint and lookup key for `readdir`, watcher events, and dialogs so NFD/NFC or case variations never create duplicate track rows.
   - `swinsian_location_url` preserves Swinsian's verbatim XML `Location` string for imported tracks and is emitted byte-for-byte on Rekordbox export until the file is moved or relinked (at which point `swinsian_location_url` is set to `NULL` and export encodes `location`).
2. **Tombstones (`tracks.excluded`)**:
   - "Remove from Library" and Duplicate Finder's dropped tracks set `excluded = 1` and remove their `playlist_tracks` rows instead of deleting the `tracks` row while the audio file remains inside a watched folder.
   - Every UI snapshot, virtual view, smart playlist query, duplicate scan, and export filters `WHERE excluded = 0`.
   - Reconciliation skips `excluded = 1` rows matched by `location_key`, so removed or merged files never boomerang back into the library—and `persistent_id` stays intact if the user ever explicitly un-excludes the file.
3. **Unique playlist membership (`PRIMARY KEY (playlist_id, track_id)`)**:
   - A track appears at most once per manual playlist. All playlist RPCs identify entries strictly by `trackId`; adding an already-present track is an idempotent `INSERT OR IGNORE`; Format Swap and Duplicate Merge copy memberships with `INSERT OR IGNORE`.
4. **Dense `position` on `playlist_tracks`**:
   - Reordering tracks inside a manual playlist runs in a single SQLite transaction setting `position = 0..N-1` in under 1ms.
5. **No `Master` playlist row in `playlists`**:
   - `All Tracks` is `SELECT * FROM tracks WHERE excluded = 0`. The synthetic `Master` / `Music` playlist required by Rekordbox XML is synthesized only during export.
6. **Runtime-only volume offline state**:
   - `file_status` stores only `'ok'` or `'missing'`. Volume mount state is evaluated per watched folder at runtime (never writing 20k rows on SSD unplug/replug).

---

## 3. Swinsian XML Importer & Rekordbox XML Exporter

### 3.1 One-Way `SwinsianLibrary.XML` Importer

Implemented in `packages/raga-app/src/server/import/importSwinsianXml.ts` (reusing `loadSwinsianLibrary` from `@adahiya/raga-lib`):

1. **Pre-replace warning & WAL-safe backup**:
   - For `mode: "replace"`, first run a preflight query (`library:getSwinsianImportPreflight`) returning counts of Raga-created playlists (`origin = 'raga'`), smart playlists (`kind = 'smart'`), and tracks edited since `last_swinsian_import_at` (including `tags_dirty = 1`) so the UI warns the user clearly before proceeding.
   - Run `VACUUM INTO` to snapshot `raga.db` into `backups/` (retaining 5).
   - Inside a single transaction, clear **`tracks`**, **`playlists`**, and **`playlist_tracks`** only—**preserving `watched_folders` and `app_meta`** (such as `flagged_formats_json`).
2. **Library metadata**: Preserve `Library Persistent ID` in `app_meta` (or generate a random 16-char lowercase hex ID on fresh init).
3. **Track import**:
   - Keep `swinsian_location_url = track.Location` verbatim; decode `location = fileURLToPath(track.Location)` verbatim; compute `location_key = toLocationKey(location)`.
   - **Persistent ID parity (lowercase hex)**: Match `convertSwinsianTrackToMusicAppTrack` (`packages/raga-lib/src/convert-swinsian-to-itunes-xml-library/index.ts:73`) **exactly** (using `BigInt` so values above `2^53` also convert without precision loss while producing identical lowercase hex for safe integers):
     ```ts
     const persistentId = BigInt(track["Persistent ID"]).toString(16).padStart(16, "0");
     ```
     (Lowercase 16-char hex—no `.toUpperCase()`!)
   - **Native track `persistent_id` generation** (for tracks ingested later by the folder watcher): generate random 64-bit lowercase hex via `crypto.randomBytes(8).toString("hex")` with retry on `UNIQUE` collision.
   - Preserve original `Track ID` as `tracks.id`.
   - Derive `format` from extension (normalized `.aif` → `aiff`).
   - Canonicalize `genre` (`split(",").map(s => s.trim()).filter(Boolean).join(", ")`) and populate all `norm_*` columns.
   - If the track's volume is mounted, `statSync(location)` to populate `file_size`, `file_mtime_ms`, `file_ino = String(stats.ino)`, and `file_status = 'ok'` (or `'missing'` if the volume is online and the file does not exist). If the volume is offline, leave `file_status = 'ok'` until the drive is mounted.
   - Link `watched_folder_id` if `location_key` falls under an existing `watched_folders.location_key`.
   - Defer heavy artwork extraction and `bit_depth` probing to an async background enrichment queue so importing 10,000 tracks finishes in **< 2 seconds**.
4. **Playlist import**:
   - Skip `Master: true` and `"Music"` system playlists.
   - Detect folders (referenced by another playlist's `"Parent Persistent ID"` or `Folder: true`) as `kind = 'folder'`, others as `kind = 'manual'`, all with `origin = 'swinsian'`.
   - Preserve `Playlist Persistent ID` verbatim.
   - Insert `playlist_tracks` in array order (`position = 0, 1, 2, ...`), **de-duplicating repeated `Track ID`s within a playlist** (keeping the first occurrence via `INSERT OR IGNORE` and compacting positions) and reporting `dedupedPlaylistEntriesCount` and `danglingTrackRefsCount` in the import summary.
5. **Post-import watched-folder suggestion**: Compute common root directories per volume and return them so the user can accept/adjust watched folders in one click.

### 3.2 Rekordbox (Music.app) XML Exporter

Implemented in `packages/raga-lib` (accepting normalized `NativeLibraryExportInput`) and invoked from `packages/raga-app/src/server/export/exportRekordboxXml.ts`:

1. Read `library_persistent_id` from `app_meta`.
2. Query selected playlists (plus ancestor `folder` playlists needed for Rekordbox nesting).
3. For each selected `smart` playlist, execute its compiled SQL query (automatically filtering `excluded = 0`) to materialize its current ordered `track_id[]`.
4. Filter to non-excluded tracks referenced by the export (or all non-excluded tracks when exporting the full library) and serialize via `serializeLibraryPlist`:
   - **Identity fields**:
     - `Track ID`: `track.id`
     - `Persistent ID`: `track.persistent_id` (16-char lowercase hex)
     - `Location`: `track.swinsian_location_url ?? toMusicAppFileUrl(track.location)` — preserving verbatim Swinsian URLs for unmodified imported tracks; `toMusicAppFileUrl` is pinned by an encoder round-trip test (`toMusicAppFileUrl(fileURLToPath(url)) === url`)
     - `Kind`: `"MPEG audio file"` / `"AIFF audio file"` / `"FLAC audio file"` / `"WAV audio file"` / `"AAC audio file"`
     - `Artwork Count`: always `1` (matching legacy converter unconditionally)
   - **Carried metadata fields** (any other Swinsian plist keys not listed here are explicitly declared dropped):
     - `Name`, `Artist`, `Album`, `Album Artist`, `Genre`, `Grouping`, `Comments`, `Year`, `Track Number`, `BPM`, `Rating`, `Play Count`, `Total Time`, `Bit Rate`, `Sample Rate`, `Size`, `Date Added`, `Date Modified`, `Volume Adjustment`, `Track Type` (`"File"`), `Normalization` (`0`), `File Folder Count` (`-1`), `Library Folder Count` (`-1`), `Loved` (`false`).
5. Write atomically (`write to <output>.tmp`, then `rename`).
6. Return an export summary including track/playlist counts and any **flagged-format warnings**.

---

## 4. Audio Metadata Reader & Tag Sync Engine (DB ↔ Disk)

### 4.1 Reading Metadata on Ingest

- Use **`music-metadata`** (pure JS/ESM, streaming header parser) for **reading** audio files (`format`, `codec`, `bitrate`, `sampleRate`, `bitsPerSample`, `duration`, tags, and embedded pictures) so scanning large AIFF/WAV files never loads full audio payloads into RAM.
- Keep **`node-taglib-sharp`** (`^6.0.1`) for **writing** tags back to disk.

### 4.2 Per-Format Tag Write Matrix

| Field                                 | MP3 (ID3v2)                        | AIFF (ID3v2)                       | FLAC (Vorbis)                                                         | M4A/ALAC (MP4)                    | WAV (RIFF)                                                     |
| ------------------------------------- | ---------------------------------- | ---------------------------------- | --------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------- |
| Title / Artist / Album / Album Artist | `file.tag.*`                       | `file.tag.*`                       | `file.tag.*`                                                          | `file.tag.*`                      | DB + best-effort ID3v2/INFO                                    |
| Genre (comma-separated)               | `file.tag.genres`                  | `file.tag.genres`                  | `file.tag.genres`                                                     | `file.tag.genres`                 | DB + best-effort                                               |
| Grouping / Comments / Year / Track #  | `file.tag.*`                       | `file.tag.*`                       | `file.tag.*`                                                          | `file.tag.*`                      | DB + best-effort                                               |
| BPM                                   | `file.tag.beatsPerMinute`          | `file.tag.beatsPerMinute`          | `file.tag.beatsPerMinute`                                             | `file.tag.beatsPerMinute`         | DB + best-effort                                               |
| Rating (0–100)                        | One-way mirror to ID3v2 `POPM`     | One-way mirror to ID3v2 `POPM`     | One-way mirror to Vorbis `RATING` (0–100) & `FMPS_RATING` (0.00–1.00) | DB-only (or iTunes freeform atom) | **DB-only** (skip disk rating write)                           |
| Artwork (embed)                       | ID3v2 `APIC` (`file.tag.pictures`) | ID3v2 `APIC` (`file.tag.pictures`) | `METADATA_BLOCK_PICTURE` (`file.tag.pictures`)                        | MP4 `covr` (`file.tag.pictures`)  | **DB + cache only** (warn user WAV doesn't reliably embed art) |

### 4.3 Per-Track Write Semantics, Event-Loop Yielding & Offline `tags_dirty` Queue

There is no atomic transaction spanning N files on an external SSD. `tracks:updateTags` uses explicit **per-track semantics**:

1. **Online track** (volume online and `existsSync(track.location)`):
   - Open file once with `node-taglib-sharp`. If the row currently has **`tags_dirty = 1`** (e.g. a prior flush failed or the file was previously unreachable), write the **full merged set of editable tags** (current DB values + incoming patch) so queued offline fields are never dropped; otherwise apply the changed fields in `TrackTagPatch`. Call `file.save()` and `file.dispose()`.
   - If `file.save()` throws, **do not update SQLite for that track**; record `{ trackId, message }` in the returned `errors[]` array and continue to the next track (no cross-track rollback).
   - If `file.save()` succeeds, `statSync(track.location)` to capture the new `(file_size, file_mtime_ms)`, commit that track's row in SQLite (including `norm_*`, `date_modified`, `tags_dirty = 0`), increment `revision` once, and emit **one `libraryTracksUpserted` push** carrying `{ epoch, revision }`.
2. **Offline / unreachable track** (drive unplugged or file temporarily unreachable):
   - Commit the tag patch immediately to SQLite (updating `norm_*`, `date_modified`, and setting **`tags_dirty = 1`**), without attempting a disk write; increment `revision` once and emit **one `libraryTracksUpserted` push** carrying `{ epoch, revision }` + updated `dirtyTagCount`.
   - _(Artwork replacement via `tracks:replaceArtwork` is explicitly **disabled offline in v1** with tooltip `"Connect external drive to embed artwork"` so raw image payloads do not need an offline queue.)_
3. **Event-loop yielding & progress**:
   - Because `node-taglib-sharp` and `DatabaseSync` are synchronous and share the utility process event loop with `audioFilesServer`, batch writes (`trackIds.length > 1`) yield between every track (`await new Promise((r) => setImmediate(r))`) and push `tracksTagWriteProgress` so audio playback and other RPCs never stall during a 300-track edit.
4. **No `pendingInternalWrites` timer map**:
   - Because every successful tag write updates `(file_size, file_mtime_ms)` in SQLite immediately after `file.save()`, reconciliation naturally ignores any file whose current `(size, mtimeMs)` already matches SQLite—stat-based and race-free with zero timers.

### 4.4 Re-Read Source-of-Truth Table (When Reconciliation Sees Changed `size`/`mtimeMs`)

| Condition / Field                                                                                                 | Precedence Rule on Re-Read                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Any row with `tags_dirty = 1`**                                                                                 | **DB wins for EVERY editable field** (re-read skips metadata updates entirely until the flush writes DB → disk and clears `tags_dirty = 0`).                                                                |
| `rating`, `play_count`, `date_added`, `persistent_id`, `excluded`, playlist memberships                           | **DB always wins** (only Raga edits ratings and play counts after cutover; re-read never overwrites them for any format).                                                                                   |
| `title`, `artist`, `album`, `album_artist`, `genre`, `grouping`, `comments`, `year`, `track_number`               | **File wins only when tag is present and non-empty** (absent/blank tag on disk never wipes an existing DB value, protecting WAV and Swinsian-imported metadata).                                            |
| `bpm`                                                                                                             | **File wins only when present and non-zero, EXCEPT keep the DB decimal value when `Math.round(db.bpm) === Math.round(file.bpm)`** (prevents an unrelated external tag edit from rounding `127.6` to `128`). |
| `format`, `codec`, `bitrate`, `sample_rate`, `bit_depth`, `duration_ms`, `file_size`, `file_mtime_ms`, `file_ino` | **File always wins**.                                                                                                                                                                                       |
| `artwork_hash` / `artwork_source`                                                                                 | **File wins** when embedded art is present (`artwork_source = 'embedded'`); sidecars are resolved at directory level after reconciliation (§6).                                                             |

### 4.5 Dirty-Tag Flush

Run the dirty-tag flush **before** metadata re-reads at app startup, on every `volumeStatus` `offline` → `online` transition, and on manual Rescan—**and also at the end of every reconciliation pass** (so an offline-edited file renamed while unplugged is re-pathed by inode match and then immediately flushed), **after `tracks:relinkFile`**, and **after `tracks:applyFormatSwaps`**:

1. Query `SELECT * FROM tracks WHERE tags_dirty = 1 AND excluded = 0` whose `volume_path` is currently online.
2. For each track whose file exists on disk, write the **full current set of editable tags** from SQLite (`title`, `artist`, `album`, `album_artist`, `genre`, `grouping`, `comments`, `year`, `track_number`, `bpm`, and format-supported `rating`)—not a replay of historical patches—yielding between files.
3. On success: `statSync`, update `(file_size, file_mtime_ms)` in SQLite, clear `tags_dirty = 0`, increment `revision`, and emit one `libraryTracksUpserted` push.
4. On failure: leave `tags_dirty = 1`, log error, and surface failed count in the sidebar status popover so the user can retry.

---

## 5. External-SSD Folder Watcher & Single-Path Reconciliation Engine

### 5.1 Supported & Ignored Files

- **Supported extensions** (case-insensitive): `.mp3`, `.aiff`, `.aif`, `.flac`, `.wav`, `.m4a`, `.aac`.
- **Always ignored**: hidden dotfiles (`.DS_Store`), macOS AppleDouble resource forks (`._*`—ubiquitous on external volumes), `.Spotlight-V100`, `.Trashes`, `.fseventsd`, and partial-download extensions (`.tmp`, `.part`, `.crdownload`).

### 5.2 `volumeStatus` Module (Ships in Phase 1b), Ghost-Mount Guard & Circuit Breaker

Because Phase 1b (`GET /audio/:trackId` returning `409`) and Phase 2 (offline `tags_dirty` flush on reconnect) both need runtime volume detection before Phase 3 adds folder watching, volume detection lives in its own small `volumeStatus` module (`packages/raga-app/src/server/volumeStatus.ts`) shipped in **Phase 1b** and keyed by `volumePath`:

```ts
export function resolveVolumePath(fileOrFolderPath: string): string {
  const normalized = path.normalize(fileOrFolderPath);
  const match = /^\/Volumes\/([^/]+)/.exec(normalized);
  return match ? `/Volumes/${match[1]}` : "/";
}

export function isVolumeMounted(volumePath: string): boolean {
  if (volumePath === "/") {
    return true;
  }
  if (!existsSync(volumePath)) {
    return false;
  }
  // Standard POSIX mount-point test: a real mount point has a different st_dev than its
  // parent directory (/Volumes), independent of how '/' and '/Volumes' are laid out on macOS.
  return statSync(volumePath).dev !== statSync(path.dirname(volumePath)).dev;
}

export function isFolderOnline(watchedFolder: WatchedFolder): boolean {
  return isVolumeMounted(watchedFolder.volumePath) && existsSync(watchedFolder.path);
}
```

- **Tracked volumes**: `volumeStatus` derives the active set of external `/Volumes/<Name>` paths from both `watched_folders.volume_path` and `SELECT DISTINCT volume_path FROM tracks WHERE excluded = 0`, monitors `/Volumes` via `fs.watch("/Volumes")` plus a 5-second fallback check, and emits `volumeStatusChanged` (`{ volumeStatusByPath }`) on transitions.
- **Unwatched tracks (`watched_folder_id IS NULL`)**: Because `tracks.volume_path` is always populated, tracks imported from Swinsian before watched folders exist (or kept after removing a watched folder) still get accurate runtime offline state, `409` playback handling, and `tags_dirty` reconnect flush.
- **Watcher lifecycle on volume transitions (Phase 3)**:
  - **Online → Offline**: Immediately `watcher.close()` on that watched folder's `fs.watch` handle (ignoring/logging close errors if the drive was yanked), drop any pending dirty directories for it, update runtime `folderStatus = 'offline'`, and emit `watchedFoldersStatusChanged` (**zero** DB writes).
  - **Offline → Online**: Run dirty-tag flush (§4.5) → full reconciliation scan → attach fresh `fs.watch(folder.path, { recursive: true })` handle → emit `watchedFoldersStatusChanged`.
- **Mass-`missing` circuit breaker (with user override)**: Before committing `file_status = 'missing'` during any full folder scan (unless `bypassCircuitBreaker: true` was passed), if the folder has `>= 20` tracked `ok` files and **`> 50%`** of them would flip to `missing` in that single pass, **abort the pass**, set runtime `folderStatus = 'unavailable'`, and leave all track statuses untouched. The UI banner provides an explicit non-destructive override action—**"These files are gone — mark them missing"**—which calls `watchedFolders:rescan({ folderId, bypassCircuitBreaker: true })` so intentional bulk deletes/moves never wedge a folder permanently.

### 5.3 Single Unified Ingest Path: Dirty-Directory Queue → `reconcileScope()`

There is **only one ingest/reconciliation implementation** (`reconcileScope(watchedFolder, dirPaths | "full", options?)`). Live watcher events never directly mutate SQLite or mark tracks missing:

1. **Watcher configuration (zero extra dependency)**: Because Raga targets Apple Silicon macOS and events only mark directories dirty, use Node's built-in **`fs.watch(folderPath, { recursive: true })`** (backed natively by macOS FSEvents, one handle per watched folder; no `chokidar` dependency needed). Close handles cleanly on `offline` transitions and ignore/log watcher errors when a volume disappears.
2. **Event handling**: For any `fs.watch` callback `(eventType, relativeFilename)` where `!isIgnoredPath(relativeFilename)`, resolve `path.dirname(path.join(folderPath, relativeFilename))`, add it to the folder's `dirtyDirs: Set<string>`, and reset a **1500ms debounce timer**.
   - **Unlink storm protection**: If an SSD is yanked mid-session, the burst of events only marks directories dirty; when the 1500ms debounce fires, the reconciler checks `isFolderOnline(watchedFolder)` first—if offline, it drops the queue and closes the watcher without marking a single track `missing`.
3. **Write-stability guard**: For any newly discovered audio file whose `(size, mtimeMs)` wasn't seen in the previous pass (or whose `mtimeMs` is within the last 1500ms), record it in an in-memory `stabilizingFiles` map and re-queue its directory once after 1500ms; ingest once `(size, mtimeMs)` is unchanged across two checks.
4. **Reconciliation pass** (scoped to dirty directories, or `"full"` on startup/reconnect/manual Rescan):
   - Walk audio files in scope, collecting `{ location, locationKey, size, mtimeMs, ino: String(stat.ino) }`.
   - Load existing `tracks` rows in scope (including `excluded = 1` rows!) keyed by `location_key`.
   - **Excluded tombstones (exact path)**: Skip any path whose row has `excluded = 1`.
   - **Unchanged files** (`size` & `mtimeMs` match DB): if `file_status === 'missing'`, flip back to `'ok'`; otherwise do nothing.
   - **Modified files** (`size` or `mtimeMs` changed): if `tags_dirty === 1`, skip metadata re-read (DB wins until flushed); otherwise parse via `music-metadata` and merge according to the §4.4 Source-of-Truth Table.
   - **Volume-scoped HFS+ move/rename fast path (including moved tombstones)**:
     - HFS+ file IDs (`st_ino`) are unique per volume and survive renames, moves between watched folders on the same SSD (e.g. `Soulseek/` → `Bandcamp/`), and remounts.
     - For any untracked file on `volumePath`, query `SELECT * FROM tracks WHERE volume_path = ? AND file_ino = ? AND file_size = ?`:
       - If it matches an **`excluded = 1` tombstoned row** whose old path no longer exists on disk, update that tombstoned row's `location`, `location_key`, and `watched_folder_id` in place and **skip ingest**—so moving or renaming a removed file never silently undoes the removal.
       - If it matches an active (`excluded = 0`) row whose old path vanished, update that track's `location`, `location_key`, `watched_folder_id`, `swinsian_location_url = NULL`, `file_mtime_ms`, and `file_status = 'ok'` in place—preserving `id`, `persistent_id`, and all playlists automatically.
   - **Remaining vanished files**: Check circuit breaker (for full scans unless bypassed); if safe, set `file_status = 'missing'`.
   - **Remaining new files**: Parse with `music-metadata` (bounded concurrency of 4), extract/cache embedded artwork (`artwork_source = 'embedded'`), insert track rows with `volume_path` and fresh lowercase 16-char hex `persistent_id`, and emit revisioned `libraryTracksUpserted` pushes + `watcherScanProgress`.
   - **End-of-pass steps**:
     1. Run directory-level sidecar artwork evaluation (§6) across touched directories.
     2. Run dirty-tag flush (§4.5) so any offline-edited track that was just re-pathed via inode matching is flushed immediately.
5. Because `reconcileScope()` is a plain async function taking a directory path, Phase 3 unit/integration tests call it directly—100% deterministic with no flaky filesystem watcher timing.

### 5.4 Re-Derivable MediaHuman Format Swap Detection & Safe Transactional Apply

- **Pure query (never event-only)**: `findFormatSwapCandidates(db)` is a pure SQL/JS query callable both at the end of reconciliation AND on demand via the `tracks:getFormatSwapCandidates` RPC (so dismissing a banner or restarting the app never loses pending candidates).
- **Matching heuristic** (pairs a non-excluded `missing` track `old` with a non-excluded `ok` track `new` where `old.format !== new.format`):
  - **High confidence**: Same parent directory + identical normalized filename stem (`foo.wav` → `foo.aiff`) + `duration_ms` within ±2,000ms.
  - **Medium confidence**: Same non-empty `norm_artist` + `norm_title` + `duration_ms` within ±2,000ms **AND `new.date_added > old.date_added`** (prevents pairing a missing WAV with an older MP3 copy that has lived in the library for years with its own Rekordbox identity).
- **Safe atomic confirmation order (respecting `UNIQUE(location_key)` and `ON DELETE CASCADE`)**:
  Inside a single SQLite transaction for each confirmed `(oldTrackId, newTrackId)` pair:
  1. Read `newTrack` row into memory (location, location_key, volume_path, watched_folder_id, format, codec, bitrate, sample_rate, bit_depth, duration_ms, file_size, file_mtime_ms, file_ino, artwork_hash, artwork_source).
  2. Copy any playlist memberships from `newTrack` onto `oldTrack` using `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) ...` (appending at max position + 1 per playlist).
  3. **`DELETE FROM tracks WHERE id = ?` (`newTrackId`)** — frees `location_key` (and cascades cleanup of `newTrack`'s `playlist_tracks`).
  4. **`UPDATE tracks SET location = ?, location_key = ?, volume_path = ?, watched_folder_id = ?, swinsian_location_url = NULL, format = ?, codec = ?, bitrate = ?, sample_rate = ?, bit_depth = ?, duration_ms = ?, file_size = ?, file_mtime_ms = ?, file_ino = ?, file_status = 'ok', tags_dirty = 1, artwork_hash = COALESCE(?, artwork_hash), artwork_source = COALESCE(?, artwork_source), date_modified = ? WHERE id = ?` (`oldTrackId`)** — preserving `oldTrack.id`, `oldTrack.persistent_id`, `rating`, `bpm`, `play_count`, `date_added`, and all playlist positions!
  5. Immediately run the dirty-tag flush (§4.5) on `oldTrackId` so Raga's authoritative metadata (title, artist, album, genre, BPM, rating) is written into the newly converted file, ensuring disk and DB agree and a later re-read cannot pull converter tags back in.

---

## 6. Content-Addressed Artwork Pipeline

### Extraction, Directory-Level Guarded Sidecar Fallback & Bundled FFmpeg WebP Resizing

1. **Source priority & `artwork_source` tracking**:
   - **Primary (per-track)**: Embedded picture from `music-metadata` (`common.picture`, preferring `Front Cover`) sets `artwork_hash = hash` and `artwork_source = 'embedded'`.
   - **Guarded sidecar fallback (directory-level, NOT per-track)**: Evaluated **once per directory at the end of a reconciliation pass** (and at the end of the post-import enrichment queue) so ingest order can never poison a folder:
     - Look for `cover.{jpg,jpeg,png,webp}` or `folder.{jpg,jpeg,png,webp}` (case-insensitive) in the directory.
     - Query all non-excluded tracks in that directory.
     - **If** every track shares the exact same non-empty `norm_album` value and a sidecar exists: hash/cache the sidecar and set `artwork_hash = hash, artwork_source = 'sidecar'` on tracks in that directory without embedded art (`artwork_source IS NULL OR artwork_source = 'sidecar'`).
     - **Else** (mixed albums, empty album, or sidecar removed): clear `artwork_hash = NULL, artwork_source = NULL` on any track in that directory where `artwork_source = 'sidecar'` (never touching `'embedded'` rows).
   - **Sidecar refresh policy**: Sidecar changes on disk do not alter audio file `mtimeMs`, so sidecars are re-checked during a manual **Rescan Folders** (or whenever any track in that directory is reconciled).
2. **Hashing & deduplication**:
   - Standardized hash: **`hash = sha256(rawImageBytes).slice(0, 32)`** (32-char lowercase hex, validated everywhere against `/^[a-f0-9]{32}$/`).
   - If `artwork/thumb/${hash}.webp` already exists on disk, skip resizing and immediately link `artwork_hash = hash` on the track.
3. **Resizing via bundled Apple Silicon FFmpeg (`resizeArtwork()`)**:
   - Use the already-bundled `packages/raga-app/bin/ffmpeg-darwin-arm64` binary (FFmpeg 6.0 with `--enable-libwebp` built in, referenced by `packages/raga-app/src/server/common/ffmpeg.ts`) behind a small `resizeArtwork(inputBytes, outThumbPath, outFullPath)` helper—zero new native dependencies (`sharp`, `nativeImage`, and WASM alternatives are out).
   - Produces:
     - `artwork/thumb/${hash}.webp`: 64×64px cover-crop WebP
     - `artwork/full/${hash}.webp`: 512×512px aspect-fit WebP
4. **Serving via `audioFilesServer.ts`**:
   - `GET /artwork/:hash` (`?size=thumb|full`, default `thumb`), strictly validating `/^[a-f0-9]{32}$/`.
   - Responds with `Content-Type: image/webp` and `Cache-Control: public, max-age=31536000, immutable`.
5. **User artwork replacement (from Track Inspector — online tracks only in v1)**:
   - Disabled if the track's drive is offline.
   - Embeds image via `node-taglib-sharp` (`file.tag.pictures`), updates `file_size`/`file_mtime_ms` (stat-based watcher suppression), caches resized WebP under the new 32-char `artwork_hash`, updates SQLite with `artwork_source = 'embedded'`, increments `revision`, and emits one `libraryTracksUpserted` push.
6. **Cache garbage collection**:
   - Periodic housekeeping deletes `<hash>.webp` files not referenced by any `SELECT DISTINCT artwork_hash FROM tracks WHERE artwork_hash IS NOT NULL`.

---

## 7. Smart Playlist Rule AST & Parameterized SQL Compiler

### Rule AST (`packages/raga-types/src/models/smartPlaylists.ts`)

```ts
export type SmartPlaylistMatchMode = "all" | "any";

export type SmartPlaylistField =
  | "title"
  | "artist"
  | "album"
  | "albumArtist"
  | "genre"
  | "grouping"
  | "comments"
  | "format"
  | "bitrate"
  | "sampleRate"
  | "bitDepth"
  | "bpm"
  | "rating"
  | "year"
  | "playCount"
  | "dateAdded"
  | "fileStatus"
  | "playlist";

export type SmartPlaylistOperator =
  | "contains"
  | "notContains"
  | "equals"
  | "notEquals"
  | "startsWith"
  | "isEmpty"
  | "isNotEmpty"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "inLastDays"
  | "notInLastDays"
  | "beforeDate"
  | "afterDate"
  | "in"
  | "notIn"
  | "inPlaylist"
  | "notInPlaylist"
  | "inAnyManualPlaylist"
  | "notInAnyManualPlaylist";

export interface SmartPlaylistRule {
  kind: "rule";
  id: string;
  field: SmartPlaylistField;
  operator: SmartPlaylistOperator;
  value?: string | number | string[] | [number, number];
}

export interface SmartPlaylistRuleGroup {
  kind: "group";
  id: string;
  match: SmartPlaylistMatchMode;
  children: (SmartPlaylistRule | SmartPlaylistRuleGroup)[];
}
```

### Parameterized SQL Compiler (`packages/raga-lib/src/smart-playlists/compileSmartPlaylistSql.ts`)

Pure compiler returning `{ sql: string; params: unknown[] }`, tested by **executing compiled SQL against an in-memory SQLite database** (not just string snapshots):

- **Implicit tombstone filter**: Every compiled query wraps the root clause with `t.excluded = 0 AND (...)`.
- **Allowlisted columns**: Both filter fields AND `smart_sort_by` map through strict allowlists (`FIELD_TO_COLUMN`, `SORT_FIELD_TO_COLUMN`)—raw field/sort strings are never interpolated.
- **`LIKE` wildcard escaping**: All `contains` / `notContains` / `startsWith` values escape `\`, `%`, and `_` via `escapeLikePattern(v)` and emit `LIKE ? ESCAPE '\'`.
- **Unicode / accent-insensitive text matching**: SQLite's built-in `LOWER()` and `LIKE` are ASCII-only. Text rules (`title`, `artist`, `album`, `albumArtist`, `grouping`, `comments`) normalize the bound rule value in JS using the exact same `normalizeSearchText()` helper (`NFKD` strip diacritics + lowercase + collapse spaces) and match against the maintained `t.norm_*` column—so `contains "édit"` matches `"Édit"` reliably.
- **Canonical genre token matching**: Because `tracks.norm_genre` is stored canonicalized on write as `",house,deep house,"` (trimmed, lowercased, comma-wrapped), `genre equals "House"` compiles cleanly to `t.norm_genre LIKE ? ESCAPE '\'` with bound param `'%,house,%'`—zero guesswork about separator spacing.
- **Deleted-playlist references**: The compiler accepts `existingManualPlaylistIds: ReadonlySet<number>`. If an `inPlaylist` rule references a playlist ID that no longer exists, it compiles to `0 = 1` (matches nothing); `notInPlaylist` compiles to `1 = 1`; and the Smart Playlist editor highlights the rule row as an invalid reference so the user can fix or remove it.
- **Playlist membership rules**:
  - `inPlaylist` → `EXISTS (SELECT 1 FROM playlist_tracks pt WHERE pt.track_id = t.id AND pt.playlist_id = ?)`
  - `notInAnyManualPlaylist` → `NOT EXISTS (SELECT 1 FROM playlist_tracks pt JOIN playlists p ON p.id = pt.playlist_id WHERE pt.track_id = t.id AND p.kind = 'manual')`
  - Only `manual` playlists are targetable in v1 (preventing recursive smart-playlist cycles).

---

## 8. Duplicate Finder Algorithm

Implemented in `packages/raga-app/src/server/library/findDuplicates.ts` (strictly filtering `WHERE excluded = 0`):

1. **Candidate grouping**:
   - **Mode A — Metadata + Duration (default)**: SQL pre-filter `SELECT norm_artist, norm_title FROM tracks WHERE excluded = 0 AND norm_title != '' GROUP BY norm_artist, norm_title HAVING COUNT(*) > 1`, then sub-cluster each group by `duration_ms` within ±3,000ms (so Radio Edits and Extended Mixes don't collide).
   - **Mode B — Exact File Size + Duration**: `GROUP BY file_size, ROUND(duration_ms / 1000) HAVING COUNT(*) > 1` (`WHERE excluded = 0`).
2. **Quality ranking (for "Merge & Keep Best" default pick)**:
   - Score formats: `aiff` (100) > `flac` (90) > `wav` (80) > `m4a/alac` (75) > `mp3` (scaled by bitrate: 320kbps = 60, 256kbps = 45, 128kbps = 20).
   - Tie-break by: `file_status === 'ok'`, higher `sample_rate`, presence of `artwork_hash`, earlier `date_added`.
3. **Transactional Merge (with tombstoning)**:
   - Given `{ keepTrackId, dropTrackIds }` inside one transaction:
     1. Copy playlist memberships from `dropTrackIds` onto `keepTrackId` via `INSERT OR IGNORE INTO playlist_tracks ...`.
     2. Merge `rating = MAX(...)`, non-null `bpm`, and summed `play_count` onto `keepTrackId`.
     3. Delete `playlist_tracks` rows for `dropTrackIds` and set **`UPDATE tracks SET excluded = 1 WHERE id IN (...)`** (tombstoning them so the folder watcher **never re-ingests** the dropped files if they remain on disk).
     4. Return dropped file paths so the UI can optionally offer `"Reveal dropped files in Finder"` for manual deletion.
