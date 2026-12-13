# Native Library Store, Folder Watcher & Artwork Pipeline — Technical Spec

**Date:** 2026-12-12
**Status:** Revised after Design Review
**Parent Design Doc:** [Raga as a Swinsian Replacement](./2026-12-12-swinsian-replacement-design.md)
**Companion Spec:** [IPC, State Sync & UI Architecture Spec](./2026-12-12-ipc-and-ui-architecture-spec.md)

---

## 1. System Architecture & Process Placement

Raga targets **macOS** (Apple Silicon / Intel) and already separates Electron work across three OS processes (`packages/raga-app`):

1. **Main Process (`src/main.ts`)**: Window management, OS-native dialogs (`dialog.showOpenDialog`), Finder integration (`shell.showItemInFolder`), and IPC routing.
2. **Utility Process (`src/server.ts`)**: Long-lived Node worker running `appServer.ts`, the SQLite database, the folder watcher/reconciler, and the always-on `@tinyhttp/app` localhost HTTP server (`audioFilesServer.ts`).
3. **Renderer Process (`raga-web-app`)**: React UI, Zustand state, `@glideapps/glide-data-grid`, WaveSurfer audio player.

### Why SQLite & the Watcher Live in the Utility Process

- All heavy I/O (SQLite queries/writes, `chokidar` watching, `music-metadata` / `node-taglib-sharp` tag I/O, FFmpeg artwork resizing, XML import/export) runs **off the renderer UI thread** and **off Electron's Main process**.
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
CREATE INDEX idx_tracks_ino ON tracks(watched_folder_id, file_ino) WHERE file_ino IS NOT NULL;
CREATE INDEX idx_tracks_dedupe ON tracks(norm_artist, norm_title) WHERE excluded = 0;
CREATE INDEX idx_tracks_artwork_hash ON tracks(artwork_hash) WHERE artwork_hash IS NOT NULL;

CREATE TABLE playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persistent_id TEXT NOT NULL UNIQUE,    -- 16-char lowercase hex (preserved from Swinsian on import)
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
   - **Persistent ID parity (lowercase hex)**: Match `convertSwinsianTrackToMusicAppTrack` (`packages/raga-lib/src/convert-swinsian-to-itunes-xml-library/index.ts:73`) **exactly**:
     ```ts
     const persistentId = parseInt(track["Persistent ID"], 10).toString(16).padStart(16, "0");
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
   - `Track ID`: `track.id`
   - `Persistent ID`: `track.persistent_id` (16-char lowercase hex)
   - `Location`: `track.swinsian_location_url ?? toMusicAppFileUrl(track.location)` — preserving verbatim Swinsian URLs for unmodified imported tracks
   - `Kind`: `"MPEG audio file"` / `"AIFF audio file"` / `"FLAC audio file"` / `"WAV audio file"` / `"AAC audio file"`
   - `Artwork Count`: `1` (matching legacy converter when art status unknown or present; `0` if explicitly verified absent)
   - Standard Music.app plist fields (`Total Time`, `BPM`, `Rating`, `Genre`, `Grouping`, `Comments`, `Year`, `Track Number`, `Play Count`, `Date Added`, `Date Modified`, `Bit Rate`, `Sample Rate`, `Size`, `Normalization: 0`, `File Folder Count: -1`, `Library Folder Count: -1`, `Loved: false`)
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
   - Open file once with `node-taglib-sharp`, apply all changed fields in `TrackTagPatch`, call `file.save()`, and `file.dispose()`.
   - If `file.save()` throws, **do not update SQLite for that track**; record `{ trackId, message }` in the returned `errors[]` array and continue to the next track (no cross-track rollback).
   - If `file.save()` succeeds, `statSync(track.location)` to capture the new `(file_size, file_mtime_ms)`, update the track row in SQLite (including `norm_*`, `date_modified`, `tags_dirty = 0`), and increment the server `revision`.
2. **Offline / unreachable track** (drive unplugged or file temporarily unreachable):
   - Commit the tag patch immediately to SQLite (updating `norm_*`, `date_modified`, and setting **`tags_dirty = 1`**), without attempting a disk write.
   - Return the updated track cleanly; sidebar footer reflects `"N pending tag writes"`.
   - _(Artwork replacement via `tracks:replaceArtwork` is explicitly **disabled offline in v1** with tooltip `"Connect external drive to embed artwork"` so raw image payloads do not need an offline queue.)_
3. **Event-loop yielding & progress**:
   - Because `node-taglib-sharp` and `DatabaseSync` are synchronous and share the utility process event loop with `audioFilesServer`, batch writes (`trackIds.length > 1`) yield between every track (`await new Promise((r) => setImmediate(r))`) and push `tracksTagWriteProgress` so audio playback and other RPCs never stall during a 300-track edit.
4. **No `pendingInternalWrites` timer map**:
   - Because every successful tag write updates `(file_size, file_mtime_ms)` in SQLite immediately after `file.save()`, reconciliation naturally ignores any file whose current `(size, mtimeMs)` already matches SQLite—stat-based and race-free with zero timers.

### 4.4 Re-Read Source-of-Truth Table (When Reconciliation Sees Changed `size`/`mtimeMs`)

| Condition / Field                                                                                                 | Precedence Rule on Re-Read                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Any row with `tags_dirty = 1`**                                                                                 | **DB wins for EVERY editable field** (re-read skips metadata updates entirely until the reconnect flush writes DB → disk and clears `tags_dirty = 0`).           |
| `rating`, `play_count`, `date_added`, `persistent_id`, `excluded`, playlist memberships                           | **DB always wins** (only Raga edits ratings and play counts after cutover; re-read never overwrites them for any format).                                        |
| `title`, `artist`, `album`, `album_artist`, `genre`, `grouping`, `comments`, `year`, `track_number`, `bpm`        | **File wins only when tag is present and non-empty** (absent/blank tag on disk never wipes an existing DB value, protecting WAV and Swinsian-imported metadata). |
| `format`, `codec`, `bitrate`, `sample_rate`, `bit_depth`, `duration_ms`, `file_size`, `file_mtime_ms`, `file_ino` | **File always wins**.                                                                                                                                            |
| `artwork_hash`                                                                                                    | **File wins** if embedded art (or qualifying album sidecar) is present; otherwise preserve existing if file art was not removed.                                 |

### 4.5 Dirty-Tag Reconnect Flush

Whenever a watched folder transitions from `offline` → `online` (or at app startup / manual Rescan), **before** running metadata re-reads:

1. Query `SELECT * FROM tracks WHERE tags_dirty = 1 AND excluded = 0` belonging to now-online folders/volumes.
2. For each track whose file exists on disk, write the **full current set of editable tags** from SQLite (`title`, `artist`, `album`, `album_artist`, `genre`, `grouping`, `comments`, `year`, `track_number`, `bpm`, and format-supported `rating`)—not a replay of historical patches—yielding between files.
3. On success: `statSync`, update `(file_size, file_mtime_ms)` in SQLite, clear `tags_dirty = 0`.
4. On failure: leave `tags_dirty = 1`, log error, and surface failed count in the sidebar status popover so the user can retry.

---

## 5. External-SSD Folder Watcher & Single-Path Reconciliation Engine

### 5.1 Supported & Ignored Files

- **Supported extensions** (case-insensitive): `.mp3`, `.aiff`, `.aif`, `.flac`, `.wav`, `.m4a`, `.aac`.
- **Always ignored**: hidden dotfiles (`.DS_Store`), macOS AppleDouble resource forks (`._*`—ubiquitous on external volumes), `.Spotlight-V100`, `.Trashes`, `.fseventsd`, and partial-download extensions (`.tmp`, `.part`, `.crdownload`).

### 5.2 macOS Volume Online Detection, Ghost-Mount Guard & Circuit Breaker

Because Raga targets macOS, external SSD mounts live under `/Volumes/<VolumeName>`:

```ts
export function resolveVolumePath(folderPath: string): string {
  const normalized = path.normalize(folderPath);
  const match = /^\/Volumes\/([^/]+)/.exec(normalized);
  return match ? `/Volumes/${match[1]}` : "/";
}

export function isFolderOnline(watchedFolder: WatchedFolder): boolean {
  if (watchedFolder.volumePath !== "/") {
    if (!existsSync(watchedFolder.volumePath) || !existsSync(watchedFolder.path)) {
      return false;
    }
    // Ghost mount-point guard: if an app created /Volumes/DJ_SSD on the boot disk
    // while the real drive was unplugged, its st_dev matches '/'.
    if (statSync(watchedFolder.path).dev === statSync("/").dev) {
      return false;
    }
    return true;
  }
  return existsSync(watchedFolder.path);
}
```

- **Unwatched tracks (`watched_folder_id IS NULL`)**: Tracks imported from Swinsian before watched folders are configured (or kept after removing a watched folder) derive their `volumePath` at runtime via `resolveVolumePath(track.location)` so offline badges and dirty-tag queueing still work accurately; they are stat-checked at startup if their volume is online and otherwise retain their last known `file_status`.
- **Volume polling & watcher lifecycle**: A lightweight watcher on `/Volumes` (plus a 5-second fallback check) detects mount/unmount transitions:
  - **Online → Offline**: Immediately `await watcher.close()` on that watched folder's `chokidar` handle, drop any pending dirty directories for it, update runtime `folderStatus = 'offline'`, and emit a single `watchedFoldersStatusChanged` event (**zero** DB writes).
  - **Offline → Online**: Run dirty-tag flush (§4.5) → full reconciliation scan → attach fresh `chokidar` handle → emit `watchedFoldersStatusChanged`.
- **Mass-`missing` circuit breaker**: Before committing `file_status = 'missing'` during any full folder scan, if the folder has `>= 20` tracked `ok` files and **`> 50%`** of them would flip to `missing` in that single pass, **abort the pass**, set runtime `folderStatus = 'unavailable'` (surfacing a warning banner to the user), and leave all track statuses untouched.

### 5.3 Single Unified Ingest Path: Dirty-Directory Queue → `reconcile()`

There is **only one ingest/reconciliation implementation** (`reconcileScope(watchedFolder, dirPaths | "full")`). Live watcher events never directly mutate SQLite or mark tracks missing:

1. **Watcher configuration**: Pin **`chokidar` v4** with `{ ignoreInitial: true, ignored: isIgnoredPath, persistent: true }`.
2. **Event handling**: Any `add`, `change`, `unlink`, `addDir`, or `unlinkDir` event simply adds `path.dirname(eventPath)` to a per-folder `dirtyDirs: Set<string>` and resets a **1500ms debounce timer**.
   - **Unlink storm protection**: If an SSD is yanked mid-session, the burst of `unlink` events only marks directories dirty; when the 1500ms debounce fires, the reconciler checks `isFolderOnline(watchedFolder)` first—if offline, it drops the queue and closes the watcher without marking a single track `missing`.
3. **Write-stability guard**: For any newly discovered audio file whose `(size, mtimeMs)` wasn't seen in the previous pass (or whose `mtimeMs` is within the last 1500ms), record it in an in-memory `stabilizingFiles` map and re-queue its directory once after 1500ms; ingest once `(size, mtimeMs)` is unchanged across two checks.
4. **Reconciliation pass** (scoped to dirty directories, or `"full"` on startup/reconnect/manual Rescan):
   - Walk audio files in scope, collecting `{ location, locationKey, size, mtimeMs, ino: String(stat.ino) }`.
   - Load existing `tracks` rows in scope (including `excluded = 1` rows!) keyed by `location_key`.
   - **Excluded tombstones**: Skip any path whose row has `excluded = 1`.
   - **Unchanged files** (`size` & `mtimeMs` match DB): if `file_status === 'missing'`, flip back to `'ok'`; otherwise do nothing.
   - **Modified files** (`size` or `mtimeMs` changed): if `tags_dirty === 1`, skip metadata re-read (DB wins until flushed); otherwise parse via `music-metadata` and merge according to the §4.4 Source-of-Truth Table.
   - **Same-volume HFS+ move/rename fast path**: If a tracked file in scope vanished while a new untracked file appeared in the same watched folder with the **exact same `file_ino` and `file_size`**, update the existing track's `location`, `location_key`, `swinsian_location_url = NULL`, `file_mtime_ms`, and `file_status = 'ok'` in place—preserving `id`, `persistent_id`, and all playlists automatically!
   - **Remaining vanished files**: Check circuit breaker (for full scans); if safe, set `file_status = 'missing'`.
   - **Remaining new files**: Parse with `music-metadata` (bounded concurrency of 4), extract/cache artwork (including guarded sidecar check), insert track rows with fresh lowercase 16-char hex `persistent_id`, and stream `watcherScanProgress` + `libraryTracksUpserted` deltas.
5. Because `reconcileScope()` is a plain async function taking a directory path, Phase 3 unit/integration tests call it directly—100% deterministic with no flaky filesystem watcher timing.

### 5.4 Re-Derivable MediaHuman Format Swap Detection & Safe Transactional Apply

- **Pure query (never event-only)**: `findFormatSwapCandidates(db)` is a pure SQL/JS query callable both at the end of reconciliation AND on demand via the `tracks:getFormatSwapCandidates` RPC (so dismissing a banner or restarting the app never loses pending candidates).
- **Matching heuristic** (pairs a non-excluded `missing` track `old` with a non-excluded `ok` track `new` where `old.format !== new.format`):
  - **High confidence**: Same parent directory + identical normalized filename stem (`foo.wav` → `foo.aiff`) + `duration_ms` within ±2,000ms.
  - **Medium confidence**: Same non-empty `norm_artist` + `norm_title` + `duration_ms` within ±2,000ms.
- **Safe atomic confirmation order (respecting `UNIQUE(location_key)` and `ON DELETE CASCADE`)**:
  Inside a single SQLite transaction for each confirmed `(oldTrackId, newTrackId)` pair:
  1. Read `newTrack` row into memory (location, location_key, format, codec, bitrate, sample_rate, bit_depth, duration_ms, file_size, file_mtime_ms, file_ino, artwork_hash).
  2. Copy any playlist memberships from `newTrack` onto `oldTrack` using `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) ...` (appending at max position + 1 per playlist).
  3. **`DELETE FROM tracks WHERE id = ?` (`newTrackId`)** — frees `location_key` (and cascades cleanup of `newTrack`'s `playlist_tracks`).
  4. **`UPDATE tracks SET location = ?, location_key = ?, swinsian_location_url = NULL, format = ?, codec = ?, bitrate = ?, sample_rate = ?, bit_depth = ?, duration_ms = ?, file_size = ?, file_mtime_ms = ?, file_ino = ?, file_status = 'ok', artwork_hash = COALESCE(?, artwork_hash), date_modified = ? WHERE id = ?` (`oldTrackId`)** — preserving `oldTrack.id`, `oldTrack.persistent_id`, `rating`, `bpm`, `play_count`, `date_added`, and all playlist positions!

---

## 6. Content-Addressed Artwork Pipeline

### Extraction, Guarded Sidecar Fallback & FFmpeg WebP Resizing

1. **Source priority**:
   - **Primary**: Embedded picture from `music-metadata` (`common.picture`, preferring `Front Cover`).
   - **Guarded sidecar fallback** (`cover.{jpg,jpeg,png,webp}` or `folder.{jpg,jpeg,png,webp}`, case-insensitive, in the track's parent directory): **ONLY** used if every non-excluded audio track in that directory shares the **exact same non-empty `album` value** (normalized via `normalizeSearchText`). In a flat downloads folder (e.g. `/Volumes/DJ_SSD/Soulseek/`) with mixed singles and a stray `cover.jpg`, the album check fails and art-less tracks stay cleanly art-less.
   - **Sidecar refresh policy**: Sidecar image changes on disk do not alter audio file `mtimeMs`, so sidecars are re-evaluated during a manual **Rescan Folders** (or whenever a track in that directory is next re-read).
2. **Hashing & deduplication**:
   - Standardized hash: **`hash = sha256(rawImageBytes).slice(0, 32)`** (32-char lowercase hex, validated everywhere against `/^[a-f0-9]{32}$/`).
   - If `artwork/thumb/${hash}.webp` already exists on disk, skip resizing and immediately link `artwork_hash = hash` on the track.
3. **Resizing via bundled macOS FFmpeg (`resizeArtwork()`)**:
   - Use the already-bundled `packages/raga-app/bin/ffmpeg-darwin-arm64` binary (FFmpeg 6.0 with `--enable-libwebp` built in) behind a small `resizeArtwork(inputBytes, outThumbPath, outFullPath)` helper—zero new native dependencies (`sharp`, `nativeImage`, and WASM alternatives are out).
   - Produces:
     - `artwork/thumb/${hash}.webp`: 64×64px cover-crop WebP
     - `artwork/full/${hash}.webp`: 512×512px aspect-fit WebP
4. **Serving via `audioFilesServer.ts`**:
   - `GET /artwork/:hash` (`?size=thumb|full`, default `thumb`), strictly validating `/^[a-f0-9]{32}$/`.
   - Responds with `Content-Type: image/webp` and `Cache-Control: public, max-age=31536000, immutable`.
5. **User artwork replacement (from Track Inspector — online tracks only in v1)**:
   - Disabled if the track's drive is offline.
   - Embeds image via `node-taglib-sharp` (`file.tag.pictures`), updates `file_size`/`file_mtime_ms` (stat-based watcher suppression), caches resized WebP under the new 32-char `artwork_hash`, updates SQLite, and emits a revisioned delta.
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
