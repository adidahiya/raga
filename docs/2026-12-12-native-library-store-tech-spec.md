# Native Library Store, Folder Watcher & Artwork Pipeline — Technical Spec

**Date:** 2026-12-12
**Status:** Draft for Review
**Parent Design Doc:** [Raga as a Swinsian Replacement](./2026-12-12-swinsian-replacement-design.md)
**Companion Spec:** [IPC, State Sync & UI Architecture Spec](./2026-12-12-ipc-and-ui-architecture-spec.md)

---

## 1. System Architecture & Process Placement

Raga's Electron app already separates work across three OS processes (`packages/raga-app`):

1. **Main Process (`src/main.ts`)**: Window management, OS-native dialogs (`dialog.showOpenDialog`), Finder integration (`shell.showItemInFolder`), and IPC routing.
2. **Utility Process (`src/server.ts`)**: Long-lived Node worker running `appServer.ts` and the `@tinyhttp/app` localhost HTTP server (`audioFilesServer.ts`).
3. **Renderer Process (`raga-web-app`)**: React UI, Zustand state, `@glideapps/glide-data-grid`, WaveSurfer audio player.

### Why SQLite & the Watcher Live in the Utility Process

- All heavy I/O (SQLite queries/writes, `chokidar` watching, `node-taglib-sharp` tag I/O, artwork extraction, XML import/export) runs **off the main UI thread** and **off Electron's Main process**.
- The utility process already owns `audioFilesServer.ts`, which will serve both audio files and cached album artwork (`/artwork/:hash`) over localhost without sending binary image buffers over IPC.
- Main process passes Electron's resolved `app.getPath("userData")` to the utility process at fork time (via `env` or `argv` in `utilityProcess.fork`) so the utility process knows where `raga.db` and `artwork/` live without importing `electron` renderer/main modules.

### Database Storage Location

```text
~/Library/Application Support/raga-app/
├── raga.db                  # Primary SQLite database (WAL mode)
├── raga.db-wal              # SQLite write-ahead log
├── raga.db-shm              # SQLite shared memory index
├── backups/
│   └── raga-<timestamp>.db  # Automatic snapshot before re-import or major migration
└── artwork/
    ├── thumb/<sha256>.webp  # 64×64px (2× retina for 32px UI / 24px TrackTable)
    └── full/<sha256>.webp   # 512×512px (2× retina for 200px Track Inspector)
```

_(Optionally, a user-configured library path can override the default `userData` directory in a future setting, stored in a tiny bootstrap config JSON in `userData`.)_

### SQLite Driver Selection: `node:sqlite` vs. `better-sqlite3`

`packages/raga-app/forge.config.mjs` currently builds with `@electron-forge/plugin-vite` and ships **zero native C++ addons** (no `node-gyp` or `@electron/rebuild` pipeline).

- **Primary choice: built-in `node:sqlite` (`DatabaseSync`)**
  - Electron 39 bundles Node 22.20+ (and the monorepo runs Node 26 LTS). If Electron 39's embedded Node binary exposes `node:sqlite` without native-build friction, we get synchronous, zero-dependency, Apple-Silicon-safe SQLite out of the box—and tests in `raga-lib` / `raga-app` run directly on Node 26's built-in `node:sqlite`.
- **Phase 1 Day-1 Gate**: Run a 5-minute smoke test inside `yarn dev:electron` verifying `import { DatabaseSync } from "node:sqlite"` inside the utility process (`server.ts`) and inside a packaged `yarn dist` `.app` bundle.
- **Fallback choice: `better-sqlite3`**
  - If Electron 39 disables `node:sqlite` at compile time, fall back to `better-sqlite3` behind a thin `DatabaseAdapter` interface in `packages/raga-app/src/server/db/adapter.ts` (same synchronous `prepare().get/all/run()` + transaction API), and configure `@electron-forge/plugin-auto-unpack-natives` in `forge.config.mjs`.

Because both APIs are nearly identical synchronous wrappers around SQLite3, hiding the driver behind a 40-line `DatabaseAdapter` keeps all repositories, migrations, and tests driver-agnostic.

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
--   library_persistent_id   (16-char uppercase hex string for Rekordbox XML header)
--   flagged_formats_json    (default: '["wav"]', configurable e.g. '["wav","flac"]')
--   last_swinsian_import_at (ISO-8601 timestamp)
--   last_swinsian_xml_path  (string)

CREATE TABLE watched_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,          -- Absolute POSIX path, e.g. /Volumes/DJ_SSD/Music/Bandcamp
  volume_path TEXT NOT NULL,          -- Mount root on macOS, e.g. /Volumes/DJ_SSD (or '/' for internal disk)
  label TEXT NOT NULL,                -- Display name, defaults to basename
  enabled INTEGER NOT NULL DEFAULT 1, -- 0 or 1
  last_scan_at TEXT,                  -- ISO-8601
  created_at TEXT NOT NULL
);

CREATE TABLE tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,  -- Exported as Music.app XML "Track ID"
  persistent_id TEXT NOT NULL UNIQUE,    -- Stable 16-char uppercase hex string (Rekordbox identity)
  location TEXT NOT NULL UNIQUE,         -- Canonical absolute POSIX file path (NOT percent-encoded file://)
  watched_folder_id INTEGER REFERENCES watched_folders(id) ON DELETE SET NULL,

  -- File tracking & offline safety
  file_status TEXT NOT NULL DEFAULT 'ok' CHECK (file_status IN ('ok', 'missing', 'volume_offline')),
  file_size INTEGER,                     -- Bytes
  file_mtime_ms INTEGER,                 -- Last seen fs.Stats.mtimeMs (rounded integer)
  file_inode TEXT,                       -- `${dev}:${ino}` string for move/rename detection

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
  genre TEXT NOT NULL DEFAULT '',        -- Comma-separated multi-genre string, e.g. "House, Deep House"
  grouping TEXT NOT NULL DEFAULT '',
  comments TEXT NOT NULL DEFAULT '',
  year INTEGER,
  track_number INTEGER,
  bpm REAL,                              -- Supports fractional BPM if desired; rounded on ID3v2 TBPM write
  rating INTEGER NOT NULL DEFAULT 0,     -- 0..100 (Swinsian/Music.app convention: 20 per star)
  play_count INTEGER NOT NULL DEFAULT 0,
  volume_adjustment INTEGER,

  -- Artwork reference (content-addressed hash, no BLOBs in DB)
  artwork_hash TEXT,                     -- SHA-256 hex of source artwork bytes; NULL if no art

  -- Timestamps & provenance
  date_added TEXT NOT NULL,              -- ISO-8601
  date_modified TEXT NOT NULL,           -- ISO-8601
  swinsian_track_id INTEGER,             -- Original Swinsian Track ID if imported (for debugging/traceability)

  -- Normalized search/dedupe helpers (maintained on write)
  norm_artist TEXT NOT NULL DEFAULT '',
  norm_title TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_tracks_watched_folder ON tracks(watched_folder_id);
CREATE INDEX idx_tracks_file_status ON tracks(file_status);
CREATE INDEX idx_tracks_format ON tracks(format);
CREATE INDEX idx_tracks_date_added ON tracks(date_added DESC);
CREATE INDEX idx_tracks_inode ON tracks(file_inode) WHERE file_inode IS NOT NULL;
CREATE INDEX idx_tracks_dedupe ON tracks(norm_artist, norm_title);
CREATE INDEX idx_tracks_artwork_hash ON tracks(artwork_hash) WHERE artwork_hash IS NOT NULL;

CREATE TABLE playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persistent_id TEXT NOT NULL UNIQUE,    -- 16-char uppercase hex (preserved from Swinsian on import)
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('manual', 'folder', 'smart')),
  parent_id INTEGER REFERENCES playlists(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0, -- Sibling display order within parent_id
  description TEXT NOT NULL DEFAULT '',

  -- Smart playlist config (non-null iff kind = 'smart')
  smart_rules_json TEXT,                 -- Serialized SmartPlaylistRuleGroup AST
  smart_sort_by TEXT,                    -- Optional default sort column
  smart_sort_dir TEXT CHECK (smart_sort_dir IN ('asc', 'desc')),
  smart_limit INTEGER,                   -- Optional max track count

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_playlists_parent ON playlists(parent_id, sort_order);

CREATE TABLE playlist_tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,  -- Allows same track to appear twice in a manual playlist if desired
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,             -- Dense 0-based order, maintained atomically per playlist
  added_at TEXT NOT NULL
);

CREATE INDEX idx_playlist_tracks_playlist_pos ON playlist_tracks(playlist_id, position);
CREATE INDEX idx_playlist_tracks_track ON playlist_tracks(track_id);
```

### Key Schema Decisions

1. **Canonical POSIX paths in `tracks.location`**: Unlike Apple plist XML (which stores percent-encoded `file://localhost/Volumes/...`), SQLite stores clean, NFC-normalized POSIX paths (macOS HFS+/APFS uses NFD internally, so normalizing with `path.normalize(p).normalize("NFC")` prevents subtle Unicode mismatches on accented artist names). Conversion to `file://localhost/...` happens only at Rekordbox XML export time.
2. **Dense `position` on `playlist_tracks`**: Reordering tracks inside a playlist (typically 10–500 rows) runs in a single SQLite transaction updating `position = 0..N-1` in under 1ms, avoiding floating-point precision drift from fractional indexing.
3. **Allowing duplicate appearances in manual playlists via surrogate `id`**: DJs occasionally place the same track twice in a set sketch or reference playlist, and Music.app/Swinsian XML supports it. Using `id` as PK (while defaulting UI "Add to playlist" to skip already-present tracks unless explicitly allowed) matches real-world XML semantics.
4. **No `Master` playlist row in `playlists`**: "All Tracks" is simply `SELECT * FROM tracks`. The synthetic `Master` / `Music` playlist entry required by Music.app/Rekordbox XML is synthesized cleanly during export.

---

## 3. Swinsian XML Importer & Rekordbox XML Exporter

### 3.1 One-Way `SwinsianLibrary.XML` Importer

Implemented in `packages/raga-app/src/server/import/importSwinsianXml.ts` (reusing `loadSwinsianLibrary` from `@adahiya/raga-lib`):

1. **Pre-import safety**: If `raga.db` already contains tracks and the user chose **Replace library from Swinsian XML**, automatically copy `raga.db` to `backups/raga-<timestamp>.db` before clearing tables inside a single transaction.
2. **Library metadata**: Preserve `Library Persistent ID` in `app_meta` (or generate a random 16-char uppercase hex ID if absent).
3. **Track import**:
   - Decode `Location` via `fileURLToPath` + NFC normalization.
   - **Persistent ID preservation (critical for Rekordbox)**: As documented in `docs/NOTES.md` and `packages/raga-lib/src/convert-swinsian-to-itunes-xml-library/index.ts`, Swinsian exports `Persistent ID` as a decimal string of `Track ID` (e.g. `"65455"`), which Raga converts to 16-char zero-padded hex (`parseInt(pid, 10).toString(16).padStart(16, "0").toUpperCase()`).
     - On import, if a Swinsian track's `Persistent ID` is already a 16-char hex string, store it uppercase; if it is a decimal integer string, apply the **exact same hex conversion** that Raga's current converter uses so Rekordbox sees the identical `Persistent ID` before and after migration!
   - Preserve original `Track ID` as `tracks.id` (SQLite allows explicit `INTEGER PRIMARY KEY` insertion, and automatically advances `sqlite_sequence` above `MAX(id)`).
   - Derive `format` from file extension (normalized `.aif` → `aiff`).
   - Stat each file if its volume is mounted: populate `file_size`, `file_mtime_ms`, `file_inode`, and set `file_status` to `ok`, `volume_offline`, or `missing`.
   - Defer heavy artwork extraction and `bit_depth` probing to an asynchronous background enrichment queue so importing a 10,000-track XML finishes in **< 2 seconds**.
4. **Playlist import**:
   - Skip `Master: true` and `"Music"` system playlists.
   - Detect folders: any playlist referenced by another playlist's `"Parent Persistent ID"`, or with `Folder: true`, becomes `kind = 'folder'`; all others become `kind = 'manual'`. (Note: Swinsian smart playlists appear in XML as static lists and are imported as `kind = 'manual'` so no track lists are lost while the user rebuilds them as Raga smart playlists.)
   - Preserve `Playlist Persistent ID` verbatim.
   - Insert `playlist_tracks` preserving exact array order (`position = 0, 1, 2, ...`), skipping any dangling `Track ID` references with a logged warning.
5. **Post-import watched-folder suggestion**: Compute common root directories (e.g., grouping by `/Volumes/<VolName>/<TopDir>` or the longest common directory per volume) and return them in the import summary so the user can accept/adjust watched folders in one click.

### 3.2 Rekordbox (Music.app) XML Exporter

Implemented in `packages/raga-lib` (accepting normalized `NativeLibraryExportInput`) and invoked from `packages/raga-app/src/server/export/exportRekordboxXml.ts`:

1. Read `library_persistent_id` from `app_meta`.
2. Query selected playlists (plus all ancestor `folder` playlists required to maintain tree nesting in Rekordbox).
3. For each selected `smart` playlist, execute its compiled SQL query right now to materialize its current ordered `track_id[]`.
4. Compute the union of all tracks referenced (or all tracks in library if exporting full library) and serialize using existing `serializeLibraryPlist`:
   - `Track ID`: `track.id`
   - `Persistent ID`: `track.persistent_id` (already 16-char uppercase hex!)
   - `Location`: `pathToFileURL(track.location).href` formatted as `file://localhost/...` (matching Music.app/Rekordbox expectations)
   - `Kind`: `"MPEG audio file"` / `"AIFF audio file"` / `"FLAC audio file"` / `"WAV audio file"` / `"AAC audio file"`
   - `Artwork Count`: `track.artwork_hash ? 1 : 0`
   - `Total Time`: `track.duration_ms`
   - `BPM`, `Rating`, `Genre`, `Grouping`, `Comments`, `Year`, `Track Number`, `Play Count`, `Date Added`, `Date Modified`, `Bit Rate`, `Sample Rate`, `Size`, `Normalization: 0`, `File Folder Count: -1`, `Library Folder Count: -1`, `Loved: false`
5. Write atomically (`write to <output>.tmp`, then `rename`) so Rekordbox never reads a half-written XML file.
6. Return an export report including total tracks exported, playlist counts, and any **flagged-format warnings** (e.g. count of WAV/FLAC tracks included).

---

## 4. Audio Metadata Reader & Tag Sync Engine (DB ↔ Disk)

### 4.1 Reading Metadata on Ingest

Raga already depends on `node-taglib-sharp` (`^6.0.1`) for writing tags, and can either use `node-taglib-sharp` directly for reading or pair it with `music-metadata` (pure JS/ESM, zero native dependencies, battle-tested for AIFF/FLAC/WAV/MP3/M4A technical headers including `bitsPerSample`, `sampleRate`, `bitrate`, `codec`, and embedded pictures).

**Recommendation**: Add `music-metadata` to `packages/raga-app` for **reading** audio files (fast streaming header reads—doesn't read whole 80MB WAV/AIFF files into RAM), and keep `node-taglib-sharp` for **writing** tags back to disk.

### 4.2 Per-Format Tag Write Matrix

| Field                                 | MP3 (ID3v2.3/2.4)                  | AIFF (ID3v2)                       | FLAC (Vorbis)                                     | M4A/ALAC (MP4)                               | WAV (RIFF)                                                     |
| ------------------------------------- | ---------------------------------- | ---------------------------------- | ------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------- |
| Title / Artist / Album / Album Artist | `file.tag.*`                       | `file.tag.*`                       | `file.tag.*`                                      | `file.tag.*`                                 | DB + best-effort ID3v2/INFO                                    |
| Genre (comma-separated)               | `file.tag.genres`                  | `file.tag.genres`                  | `file.tag.genres`                                 | `file.tag.genres`                            | DB + best-effort                                               |
| Grouping / Comments / Year / Track #  | `file.tag.*`                       | `file.tag.*`                       | `file.tag.*`                                      | `file.tag.*`                                 | DB + best-effort                                               |
| BPM                                   | `file.tag.beatsPerMinute`          | `file.tag.beatsPerMinute`          | `file.tag.beatsPerMinute`                         | `file.tag.beatsPerMinute`                    | DB + best-effort                                               |
| Rating (0–100)                        | ID3v2 `POPM` frame                 | ID3v2 `POPM` frame                 | Vorbis `RATING` (0–100) & `FMPS_RATING` (0.0–1.0) | Freeform `----:com.apple.iTunes:RATING` / DB | **DB-only** (no universal WAV rating tag)                      |
| Artwork (embed)                       | ID3v2 `APIC` (`file.tag.pictures`) | ID3v2 `APIC` (`file.tag.pictures`) | `METADATA_BLOCK_PICTURE` (`file.tag.pictures`)    | MP4 `covr` (`file.tag.pictures`)             | **DB + cache only** (warn user WAV doesn't reliably embed art) |

### 4.3 Updating `writeAudioFileTag` & Echo Suppression

1. **Extend `SupportedTagName`** in `raga-types` to support batch-friendly `TrackTagPatch`:
   ```ts
   export interface TrackTagPatch {
     title?: string;
     artist?: string;
     album?: string;
     albumArtist?: string;
     genre?: string;
     grouping?: string;
     comments?: string;
     year?: number | null;
     trackNumber?: number | null;
     bpm?: number | null;
     rating?: number; // 0..100
   }
   ```
   A single `writeAudioFileTags(location, patch)` opens the file **once**, applies all changed fields, calls `file.save()`, and disposes the handle—critical for performance and safety during multi-field or multi-track edits.
2. **Format-safe rating writer**: Update `writeRatingTag` in `packages/raga-app/src/server/writeAudioFileTag.ts` to branch on file format:
   - MP3 / AIFF → existing `Id3v2PopularimeterFrame` (`POPM`)
   - FLAC → `XiphComment` (`TagTypes.Xiph`) writing `RATING` (0–100) and `FMPS_RATING` (`(rating / 100).toFixed(2)`)
   - WAV → skip disk write for rating (persist in SQLite only, no error thrown)
3. **Echo suppression for the folder watcher**:
   - Before writing tags to `location`, register `location` in an in-memory `pendingInternalWrites: Map<string, number>` (with a 5-second expiry).
   - Immediately after `file.save()`, `statSync(location)` and update `tracks.file_mtime_ms` and `tracks.file_size` in SQLite.
   - When `chokidar` fires a `change` event for a path in `pendingInternalWrites` whose new `mtimeMs` matches `tracks.file_mtime_ms`, ignore it cleanly—eliminating infinite watcher re-parse loops.

---

## 5. External-SSD Folder Watcher & Reconciliation Engine

### 5.1 Supported Audio Extensions

Ingest files matching (case-insensitive): `.mp3`, `.aiff`, `.aif`, `.flac`, `.wav`, `.m4a`, `.aac`.
Ignore hidden dotfiles (`.DS_Store`, macOS AppleDouble resource forks `._*.mp3`—**critical on external SSDs!**) and temporary converter files (`.tmp`, `.part`, `.crdownload`).

### 5.2 Volume Mount Detection (macOS External SSD Safety)

On macOS, external SSDs mount under `/Volumes/<VolumeName>/...`.

```ts
export function resolveVolumePath(folderPath: string): string {
  const normalized = path.normalize(folderPath);
  const match = /^\/Volumes\/([^/]+)/.exec(normalized);
  return match ? `/Volumes/${match[1]}` : "/";
}

export function isVolumeOnline(watchedFolder: WatchedFolder): boolean {
  if (watchedFolder.volumePath !== "/" && !existsSync(watchedFolder.volumePath)) {
    return false;
  }
  return existsSync(watchedFolder.path);
}
```

**State transitions for `tracks.file_status`:**

| Condition                                                                                    | Action                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Watched folder's `volumePath` does not exist (SSD unplugged)                                 | Mark all tracks under that watched folder as `file_status = 'volume_offline'`. Pause watcher for that folder. **Never** mark `missing` or delete. Emit `VOLUME_STATUS_CHANGED`.  |
| Volume reappears (checked via periodic lightweight 5s `/Volumes` watcher or manual Rescan)   | Re-attach `chokidar` watcher and trigger stat-only reconciliation scan. Tracks found on disk return to `file_status = 'ok'`.                                                     |
| Volume IS online AND watched folder root exists, but a tracked file no longer exists on disk | Mark that track `file_status = 'missing'` (do NOT delete). Run Move/Rename & Format Swap matching (below).                                                                       |
| New audio file appears in watched folder                                                     | Wait for write stability (`awaitWriteFinish: { stabilityThreshold: 1500, pollInterval: 250 }`), then check inode/move & Format Swap heuristics before inserting a new track row. |

### 5.3 Startup & Reconnect Reconciliation Scan

Because files may be added, converted in MediaHuman, or renamed while Raga is closed:

1. Walk each online `watched_folder` using `fs.promises.readdir(..., { withFileTypes: true })` recursively, collecting `{ location, size, mtimeMs, inode }` for every supported audio file.
2. Load existing tracks for that `watched_folder_id` from SQLite into a `Map<location, TrackStatSnapshot>`.
3. **Unchanged files** (`size` and `mtimeMs` match, and `file_status !== 'ok'`): flip `file_status = 'ok'` without reading audio headers.
4. **Modified files** (`size` or `mtimeMs` changed): re-read metadata via `music-metadata` and update DB (updating `artwork_hash` if embedded art changed, preserving DB-only fields like `date_added`, `play_count`, and playlist memberships).
5. **Disappeared files**: mark `file_status = 'missing'` (unless matched as a move/rename by `file_inode` inside the same scan batch, in which case update `location` in place!).
6. **New files**: parse metadata with bounded concurrency (e.g., 4 parallel workers) so a 500-track Bandcamp drop streams progress (`WATCHER_SCAN_PROGRESS`) smoothly without stalling the utility process.
7. After scan finishes, run the **Format Swap detector** on any newly `missing` + newly added pairs in the same scan.

### 5.4 Move/Rename Tracking & MediaHuman Format Swap Heuristic

Two distinct filesystem transitions happen regularly in a DJ library:

1. **Same-volume rename or subfolder move** (automatic):
   - If a file disappears and a new file appears on the same volume with the **exact same `file_inode` (`dev:ino`) and `file_size`**, automatically update `tracks.location` in place—zero user prompt needed.
2. **Format Swap via MediaHuman** (user-confirmed to prevent false merges):
   - Triggered when a track becomes `missing` (especially with a flagged format like `wav` or `flac`) and an unlinked track with a different format (`aiff` or `mp3`) exists or was newly added.
   - **Matching score**:
     - **High confidence**: Same parent directory + identical normalized filename stem (`foo.wav` → `foo.aiff`) + duration within ±2000ms.
     - **Medium confidence**: Same normalized `norm_artist` + `norm_title` (non-empty) + duration within ±2000ms.
   - Emit `FORMAT_SWAP_CANDIDATES` to the renderer so the user sees a clean review banner/modal:
     - Shows `Old: track.wav (WAV, 1411 kbps, in 3 playlists)` → `New: track.aiff (AIFF, 1411 kbps)`.
   - **On Confirm (atomic SQLite transaction)**:
     1. Update the **original** track row's `location`, `format`, `codec`, `bitrate`, `sample_rate`, `bit_depth`, `duration_ms`, `file_size`, `file_mtime_ms`, `file_inode`, `file_status = 'ok'`, and `artwork_hash` (if new file has art and old didn't) — **preserving the original `id`, `persistent_id`, `rating`, `bpm`, `date_added`, and all `playlist_tracks` rows**.
     2. Delete the newly ingested duplicate track row (after moving any newly created `playlist_tracks` entries, if any, onto the original track).
     3. Push `LIBRARY_TRACKS_UPSERTED` + `LIBRARY_TRACKS_REMOVED` deltas to renderer.

---

## 6. Content-Addressed Artwork Pipeline

### Extraction & Caching

1. **Source priority**:
   - First: embedded picture in the audio file (`common.picture[0]` from `music-metadata`, preferring `Front Cover` if multiple pictures exist).
   - Fallback: sidecar image in the track's directory matching `cover.{jpg,jpeg,png,webp}` or `folder.{jpg,jpeg,png,webp}` (case-insensitive).
2. **Hashing & deduplication**:
   - Compute `hash = sha256(rawImageBytes).slice(0, 32)`.
   - Check if `artwork/thumb/${hash}.webp` already exists on disk. If yes, **skip decoding/resizing** and immediately store `artwork_hash = hash` on the track! (An entire 12-track album processes the image only once.)
3. **Resizing**:
   - Resize to two static WebP files:
     - `artwork/thumb/${hash}.webp` — 64×64px cover fit (≈ 2–4 KB, crisp at 2× Retina for 24px TrackTable rows and 36px Now Playing).
     - `artwork/full/${hash}.webp` — 512×512px contain fit (≈ 20–45 KB, crisp at 2× Retina for 200px Track Inspector).
   - **Image processing library**: Use Electron's built-in `nativeImage` (if called in Main) or `sharp` / pure-JS `@napi-rs/image` / `ffmpeg` (already bundled at `packages/raga-app/bin/ffmpeg-darwin-arm64`!).
     - **Zero-native-dependency option**: Because `raga-app` already ships/requires `ffmpeg`, OR we can validate Electron's `nativeImage` / `sharp`, let's keep the resizer behind a tiny `resizeArtwork(buffer, size)` helper. Note: `sharp` ships prebuilt macOS ARM64/x64 binaries cleanly, OR if we want zero extra native binaries, storing resized thumbnails via a lightweight pure-WASM/JS encoder (`@jsquash/webp` or storing original JPEG/PNG for `full` and resizing `thumb` via canvas/OffscreenCanvas or `sharp`) is trivial to swap. Recommended default: evaluate `sharp` vs. Electron `nativeImage` in Phase 2 setup, preferring whichever packages cleanly with `electron-forge make`.
4. **Serving via `audioFilesServer.ts`**:
   - Add route `GET /artwork/:hash` with optional query `?size=thumb|full` (default `thumb`).
   - Validate `hash` matches `/^[a-f0-9]{32}$/` (prevents path traversal).
   - Respond with `Content-Type: image/webp` and `Cache-Control: public, max-age=31536000, immutable`.
5. **User artwork replacement (from Track Inspector)**:
   - User drops a JPG/PNG/WebP onto the Track Inspector art square.
   - Utility process embeds the image via `node-taglib-sharp` (`file.tag.pictures = [Picture.fromData(ByteVector.fromByteArray(bytes))]`, with echo suppression for the watcher), computes the new `artwork_hash`, writes cached WebP thumbnails, updates `tracks.artwork_hash` in SQLite, and pushes `LIBRARY_TRACKS_UPSERTED`.
6. **Cache garbage collection**:
   - Occasional housekeeping (on startup or manual maintenance): delete any `<hash>.webp` files not referenced by `SELECT DISTINCT artwork_hash FROM tracks WHERE artwork_hash IS NOT NULL`.

---

## 7. Smart Playlist Rule AST & SQL Compiler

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
  | "playlist"; // Membership check!

export type SmartPlaylistOperator =
  // String / token operators
  | "contains"
  | "notContains"
  | "equals"
  | "notEquals"
  | "startsWith"
  | "isEmpty"
  | "isNotEmpty"
  // Numeric operators
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  // Date operators
  | "inLastDays"
  | "notInLastDays"
  | "beforeDate"
  | "afterDate"
  // Set / membership operators
  | "in" // e.g. format IN ['wav', 'flac']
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

### Parameterized SQL Compilation (`packages/raga-lib/src/smart-playlists/compileSmartPlaylistSql.ts`)

Compiling the AST lives as a **pure, thoroughly unit-tested function** in `raga-lib` returning `{ whereSql: string; params: unknown[]; orderBySql: string; limitSql: string }`:

- Every user-supplied value is bound as a `?` parameter (zero SQL string interpolation of values).
- Field names map through an allowlisted `FIELD_TO_COLUMN` dictionary.
- **Genre token matching**: Because genres are comma-separated (`"House, Deep House"`), `genre equals "House"` compiles to a trimmed token match (`',' || LOWER(REPLACE(t.genre, ', ', ',')) || ',' LIKE '%,' || LOWER(?) || ',%'`) so `"House"` matches `"House, Tech House"` without falsely matching `"Deep House"` when using `equals`, while `contains` does a standard substring `LIKE`.
- **Playlist membership rules**:
  - `inPlaylist` → `EXISTS (SELECT 1 FROM playlist_tracks pt WHERE pt.track_id = t.id AND pt.playlist_id = ?)`
  - `notInAnyManualPlaylist` → `NOT EXISTS (SELECT 1 FROM playlist_tracks pt JOIN playlists p ON p.id = pt.playlist_id WHERE pt.track_id = t.id AND p.kind = 'manual')`
  - **Cycle guard**: Smart playlist membership rules only allow targeting `manual` playlists in Phase 4 v1 (preventing recursive smart-playlist cycles).
- **Live evaluation**: Evaluating a smart playlist over 20,000 tracks in SQLite takes ~2–8ms, so live match-count previews in the Rule Editor modal feel instantaneous.

---

## 8. Duplicate Finder Algorithm

Implemented in `packages/raga-app/src/server/library/findDuplicates.ts`:

1. **Normalization** (stored on write in `tracks.norm_artist` and `tracks.norm_title`):
   - Lowercase, NFKD strip diacritics, strip parenthetical noise variants optionally (`(Original Mix)` configurable toggle), collapse whitespace and punctuation.
2. **Candidate grouping**:
   - **Mode A — Metadata + Duration (default, catches MP3 vs. AIFF/FLAC)**:
     - SQL pre-filter: `SELECT norm_artist, norm_title FROM tracks WHERE norm_title != '' GROUP BY norm_artist, norm_title HAVING COUNT(*) > 1`.
     - Sub-cluster each group by `duration_ms` within ±3,000ms (so a 3:30 Radio Edit and a 7:15 Extended Mix aren't falsely flagged as duplicates).
   - **Mode B — Exact File Size + Duration**:
     - SQL `GROUP BY file_size, ROUND(duration_ms / 1000) HAVING COUNT(*) > 1`.
3. **Quality ranking (for "Merge & Keep Best" default suggestion)**:
   - Score formats: `aiff` (100) > `flac` (90) > `wav` (80) > `m4a/alac` (75) > `mp3` (scaled by bitrate, e.g., 320kbps = 60, 256kbps = 45, 128kbps = 20).
   - Tie-break by: `file_status === 'ok'`, higher `sample_rate`, presence of `artwork_hash`, earlier `date_added`.
4. **Transactional Merge**:
   - Given `{ keepTrackId, dropTrackIds }`:
     - Copy any `playlist_tracks` memberships from `dropTrackIds` to `keepTrackId` (skipping duplicates in the same playlist).
     - Preserve highest `rating`, non-null `bpm`, and summed `play_count` onto `keepTrackId`.
     - Delete `dropTrackIds` from `tracks` (never deleting disk files unless the user explicitly clicks "Reveal dropped files in Finder").
