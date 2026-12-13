# Raga as a Swinsian Replacement — Product Design Doc & Roadmap

**Date:** 2026-12-12
**Status:** Ready for Implementation (Final Spec Revision)
**Companion Specs:**

- [Native Library Store, Watcher & Artwork Tech Spec](./2026-12-12-native-library-store-tech-spec.md)
- [IPC, State Sync & UI Architecture Spec](./2026-12-12-ipc-and-ui-architecture-spec.md)

---

## 1. Executive Summary

Today, Raga acts as a companion to [Swinsian](https://swinsian.com/): Swinsian watches local music folders, manages playlists, and exports `SwinsianLibrary.XML`; Raga imports that XML file, analyzes BPM, edits a handful of tags, and exports a Rekordbox-compatible Music.app XML plist.

This design transitions Raga into a **self-sufficient Apple Silicon macOS DJ music library manager** that completely replaces Swinsian for everyday listening, library ingestion, metadata curation, playlist management, and Rekordbox export—while keeping Raga lean by intentionally skipping Swinsian features that don't serve an electronic music DJ workflow.

### Core Architectural Shift

| Dimension            | Current Raga                                                | Target Raga                                                                                                                                                      |
| -------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **System of record** | External `SwinsianLibrary.XML` (loaded & overwritten whole) | Local SQLite database (`raga.db`) owned by the Electron utility process                                                                                          |
| **Track ingestion**  | Manual Swinsian folder watch → re-export XML → reload Raga  | Built-in macOS recursive `fs.watch` marking directories dirty → single debounced reconciliation path (external-SSD safe)                                         |
| **Playlists**        | Read-only tree from XML                                     | Full manual playlist/folder CRUD (unique track membership per playlist) + live SQL-backed Smart Playlists                                                        |
| **Album art**        | Not displayed                                               | Content-addressed WebP thumbnail cache (resized via bundled `darwin-arm64` FFmpeg) shown in Now Playing, Track Inspector, and optional TrackTable row thumbnails |
| **Format hygiene**   | Passive file-type column                                    | Configurable flagged-format highlights (e.g., WAV / FLAC), batch Reveal in Finder for MediaHuman conversion, and re-derivable Format Swap relinking              |
| **Rekordbox export** | Transforms loaded Swinsian XML                              | Pure one-way export generated from SQLite with parsed-plist Rekordbox identity parity, smart playlist materialization, and format warnings                       |

---

## 2. User Context & Guiding Constraints

These product decisions come directly from real DJ library habits and design review sign-offs:

1. **Apple Silicon macOS (`darwin-arm64`) target**: Raga targets Apple Silicon macOS using the already-bundled `packages/raga-app/bin/ffmpeg-darwin-arm64` binary (`libwebp` enabled) and `/Volumes`-based mount detection—no cross-platform volume, Intel FFmpeg fallback, or Linux packaging abstractions required.
2. **External HFS+ SSD with multiple watched folders**: Audio files live across multiple folders on a Mac OS Extended (Journaled) / HFS+ external SSD (primarily MP3, AIFF, and FLAC, with occasional stray WAVs). Unplugging the SSD is normal and must **never** delete tracks or strip playlist memberships. Because HFS+ uses persistent file IDs (`st_ino`), decomposed NFD filenames, and case-insensitive paths by default, the store preserves reported paths verbatim alongside a normalized lookup key.
3. **Offline tag editing**: Tag edits (text fields, BPM, ratings) **must continue working while the external SSD is unplugged**. Edits commit immediately to SQLite with a `tags_dirty` flag and flush to disk automatically when the SSD reconnects. Only artwork replacement is disabled offline in v1.
4. **Raga owns ratings & play counts after cutover**: No other tool edits ratings or play counts after migrating off Swinsian; SQLite is always authoritative for those fields on re-read, while Raga mirrors ratings to file tags where the format supports it.
5. **No duplicate tracks within a playlist**: Each track appears at most once in a given manual playlist (`(playlist_id, track_id)` unique).
6. **External conversion workflow (MediaHuman)**: Raga does not need to replace MediaHuman for lossless transcoding, but it must make it effortless to corral unwanted DJ-USB formats (such as WAV or FLAC), open them in Finder, and seamlessly swap the track record when a converted AIFF/MP3 replaces the original file.
7. **No file auto-organization**: Raga will never move or rename audio files on disk. Folder layout remains user-managed; Raga only reads files, watches folders, and writes embedded tags on explicit user edits.
8. **Focused UI surface**: Album art belongs in three specific places—the **Now Playing header**, a **collapsible Track Inspector**, and **optional small row thumbnails in TrackTable**. Sidecar cover art (`cover.*` / `folder.*`) is supported when all tracks in a directory share the same non-empty album. Column Browser and full-screen Art Grid / Album browsing views are intentionally omitted.
9. **One-way cutover (no bidirectional Swinsian sync)**: Supporting live two-way sync between Swinsian and Raga is high complexity for low value. Instead, Raga supports a repeatable **one-way `SwinsianLibrary.XML` import** during a trial window, followed by a clean cutover once Raga covers daily use. Existing Swinsian smart playlists do not need rule-level migration; they will be rebuilt in Raga's rule builder.

---

## 3. Swinsian Feature Triage

### In Scope (Must-Have for Cutover)

- **Native library store & Swinsian migration**: Own all tracks, playlists, folders, and track order in SQLite. One-way import of `SwinsianLibrary.XML` preserving `Track ID`, lowercase hex `Persistent ID`, original Swinsian `Location` URL, playlist hierarchy, manual track order, ratings, BPM, and play counts.
- **External-SSD multi-folder watching**: Watch multiple directories for added, modified, moved/renamed, and removed audio files via a single unified reconciliation engine; volume-offline runtime detection (never persisted per track); ghost-mount and mass-`missing` safeguards.
- **Full playlist & folder management**: Create, rename, nest, and delete playlists and folders; drag-and-drop and multi-select batch add (`TrackTableActionsDrawer` + context menu); manual track reordering within a playlist; remove from playlist vs. remove from library (tombstoned so removed files in watched folders are never re-ingested, with a `Removed` view and restore action); virtual system views (`All Tracks`, `Recently Added`, `Unassigned`, `Flagged Formats`, `Missing Files`, `Removed`).
- **Album art viewing & basic replacement**: Display embedded artwork (or album-guarded sidecar `cover.*` / `folder.*`) in Now Playing, Track Inspector, and optional TrackTable row thumbnails; support replacing artwork via drag-and-drop in the Inspector when the track's drive is online.
- **Track Inspector & multi-track batch tag editing**: Single-track and multi-track inspector for Title, Artist, Album, Album Artist, Genre (comma-separated multi-genre), Grouping, Year, Track Number, Comments, BPM, and Rating, plus technical audio readout and playlist membership pills. Works offline via queued `tags_dirty` flush on drive reconnect.
- **Format corralling & Format Swap relinking**: Configurable flagged-format rules (defaulting to flagging WAV, optionally FLAC), warning badges in TrackTable and ExportView, batch Reveal in Finder, and re-derivable one-click Format Swap when a converted file replaces an original in the same folder.
- **Smart Playlists**: Live dynamic playlists with All/Any/nested rule groups (including format, BPM range, rating, genre, date added, and playlist membership) that materialize as static playlists during Rekordbox XML export.
- **Duplicate Finder**: On-demand scan comparing normalized artist/title and duration across formats/bitrates so you can keep the AIFF/FLAC and exclude redundant MP3s without losing playlist memberships or having the watcher re-ingest them.

### Explicitly Out of Scope

- Column Browser (Genre → Artist → Album multi-pane filter)
- Full-screen Art Grid / Album Cover browser view
- File auto-organization (moving/renaming files on disk based on tags)
- Bidirectional sync with Swinsian's database or XML
- Importing Swinsian's proprietary smart playlist rules from `Library.sqlite`
- Non-Apple-Silicon / non-macOS targets (Intel macOS FFmpeg packaging, Linux / Windows packaging, and cross-platform volume abstractions)
- iPod/iOS syncing, Podcast downloading, AirPlay output, Last.fm scrobbling
- Audiophile playback extras (hog mode, DAC sample-rate switching, 10/31-band EQ, ReplayGain/SoundCheck)
- Classical metadata fields (Work, Movement, Lyricist), `.cue` sheet album splitting, desktop art widget, AppleScript automation

---

## 4. Key User Workflows

### 4.1 First-Run Migration & Trial Cutover

1. On first launch with an empty `raga.db`, Raga offers two onboarding paths:
   - **Import from SwinsianLibrary.XML** (recommended for migration): Parses the XML, creates all tracks (preserving exact Rekordbox `Persistent ID` and `Location` parity), recreates playlist folders and manual playlists with exact track ordering (deduping any repeated tracks within a playlist and reporting the count), and auto-suggests watched folder roots from the imported file paths.
   - **Start fresh from folders**: Pick one or more folders on the external SSD and ingest files directly.
2. **Trial-period "Replace" re-import semantics**:
   - Importing `SwinsianLibrary.XML` never modifies Swinsian's database or XML file.
   - Before replacing an existing `raga.db`, Raga takes a WAL-safe `VACUUM INTO` backup (retaining the last 5 backups) and displays a confirmation dialog showing exact counts of Raga-side work that will be discarded:
     - `N` playlists created in Raga (`origin = 'raga'`)
     - `N` smart playlists
     - `N` tracks edited in Raga since `last_swinsian_import_at` (including any pending `tags_dirty` edits)
   - **What is cleared vs. preserved**: Replace clears `tracks`, `playlists`, and `playlist_tracks`; it **preserves** `watched_folders` and `app_meta` (such as `flagged_formats_json`).
   - **Rekordbox trial caveat**: Tracks ingested natively by the Phase 3 watcher before a subsequent Replace re-import will be recreated with Swinsian's Track ID and Persistent ID. Do not export to Rekordbox from Raga until you cut over (or accept re-analysis on tracks added during the overlap).

### 4.2 External-SSD Folder Watching, Offline Editing & Reconnect Flush

1. In **Library Settings → Watched Folders**, the user adds one or more folders (e.g., `/Volumes/DJ_SSD/Music/Bandcamp`, `/Volumes/DJ_SSD/Music/Soulseek`) via native macOS folder picker.
2. Each watched folder displays its live runtime status: **Online** (watched), **Scanning** (with progress), **Volume Offline** (unmounted SSD), or **Unavailable** (mass-missing circuit breaker tripped, with a non-destructive **"These files are gone — mark them missing"** override action if the user intentionally deleted or moved more than half a folder).
3. When the SSD is unplugged:
   - Volume offline state is derived at runtime per volume (via the `volumeStatus` module)—never written across 20k track rows.
   - A compact non-blocking status pill appears in the sidebar footer (`Volume offline: DJ_SSD`, plus `"N pending tag writes"` whenever `tags_dirty` tracks exist).
   - All tracks, playlists, and cached album art remain browsable; playlist edits, smart playlist edits, and **metadata tag edits** all continue to work normally.
   - Playback and artwork replacement are disabled with clear tooltips for tracks on the offline volume.
   - **Zero tracks are deleted or marked missing.**
4. When the SSD is reconnected (or user clicks **Rescan Folders**):
   - **Step 1 (Dirty-tag flush)**: Before reconciliation re-reads anything, Raga writes queued `tags_dirty = 1` edits from SQLite out to their now-reachable audio files, updates stored `file_size`/`file_mtime_ms`, and clears `tags_dirty = 0` (leaving any failed files dirty and reporting errors). Flush also runs at the end of every reconciliation pass (catching offline-edited files that were renamed while away) and after manual `tracks:relinkFile`.
   - **Step 2 (Stat-only reconciliation)**: Raga walks online folders comparing `file_mtime_ms` and `file_size`. New files are parsed and appear in `All Tracks`, `Recently Added`, and `Unassigned`; renamed/moved files across any watched folder on the same HFS+ volume are matched automatically by `volume_path` + `file_ino` + `file_size`.
   - Files that vanish while their parent volume **is** online (and below the mass-missing circuit breaker, unless overridden) are marked `missing`—never silently purged.

### 4.3 Playlist Curation & Virtual Views

The left sidebar splits cleanly into two sections:

- **Library (Virtual Views)**:
  - `All Tracks` — all non-excluded tracks
  - `Recently Added` — tracks added in the last 30 days, sorted newest first
  - `Unassigned` — tracks not belonging to any manual playlist (triage inbox for newly downloaded music)
  - `Flagged Formats` — tracks matching configured non-preferred export formats (e.g., WAV / FLAC), with badge count
  - `Missing Files` — shown when one or more tracks have `file_status = 'missing'`
  - `Removed` — shown only when one or more tracks have `excluded = 1`, offering a **Restore to Library** action (`tracks:restoreToLibrary`)
- **Playlists (Editable Tree)**:
  - Manual playlists, collapsible playlist folders (arbitrary nesting), and Smart Playlists (distinct icon + live count).
  - Header buttons + right-click context menu: **New Playlist**, **New Smart Playlist**, **New Folder**, **Rename**, **Duplicate**, **Delete**.
  - **Adding tracks**: Drag selected rows from `TrackTable` onto any manual playlist in the tree, OR use the **Add to Playlist…** popover inside `TrackTableActionsDrawer` (supporting multi-select) or the row context menu. Adding a track already in a playlist is a silent idempotent no-op.
  - **Manual ordering**: Inside a manual playlist sorted by `#` (index), reorder tracks for DJ set sequencing (drag-to-reorder if Phase 2's Glide spike confirms clean coexistence with drag-out; otherwise `⌥↑` / `⌥↓` + context-menu Move actions). Changes persist atomically to `playlist_tracks.position` (with server-side permutation validation).
  - **Removing tracks**: `Delete` / `Backspace` inside a manual playlist removes the track from that playlist only; **Remove from Library…** (explicit menu action + confirmation stating that the file stays on disk and playlist memberships will not be restored if later undone) marks the track `excluded = 1` (tombstone) and removes its playlist memberships—so the watcher never re-ingests it, while the track can be restored from the `Removed` virtual view.

### 4.4 Album Art Viewing & Track Inspector

Album art appears in exactly three places:

1. **Now Playing Header (`AudioPlayerNowPlaying`)**: A crisp 36×36px rounded thumbnail to the left of `Artist – Track Name`, with a subtle fallback icon when a track has no art. Clicking it toggles/focuses the Track Inspector.
2. **Collapsible Track Inspector (right pane of `LibraryView`)**: Toggled via toolbar button or `⌘I`.
   - **Single track selected**: Displays 200×200px album art (supports drag-and-drop image replacement when the track's drive is online), editable metadata form (Title, Artist, Album, Album Artist, Genre, Grouping, Year, Track #, Comments, BPM, Rating), technical specs card (Format badge, Bitrate, Sample Rate, Bit Depth, Duration, File Size, File Path + Reveal in Finder), and interactive **Playlists** membership chips (see where the track lives, click `+` to add or `×` to remove).
   - **Multiple tracks selected**: Switches cleanly into **Batch Edit mode** showing `"N tracks selected"`, common values filled in, differing fields shown with a `"Mixed"` placeholder, and only modified fields written on Save using per-track write semantics (yielding between files and reporting any per-track errors without cross-track rollback).
3. **Optional Small Row Thumbnails (`TrackTable`)**: A toggleable compact thumbnail column (defaulting to off, persisted in user settings), rendering crisp 24×24px cached WebP artwork inside the `@glideapps/glide-data-grid` canvas via a bounded LRU image cache.

### 4.5 Format Corralling & MediaHuman Format Swap

1. **Configurable format preferences**: In Settings, the user defines **Flagged Formats** (default: `wav`, easily extendable to `flac` or other formats).
2. **Visual surfacing**:
   - `TrackTable` highlights flagged formats in the `Type` badge column using `--semantic-warning` styling.
   - The `Flagged Formats` virtual view lists all flagged tracks across the library (filterable by playlist membership, e.g. "WAVs currently inside gig playlists").
   - `ExportView` shows a pre-export warning summary if any selected export playlists contain flagged formats (e.g., _"4 WAV tracks in selected playlists — Review"_).
3. **Conversion + Seamless Relink**:
   - User selects flagged tracks → clicks **Reveal in Finder** in `TrackTableActionsDrawer` → drops them into MediaHuman to convert to AIFF/MP3 → deletes or moves the original WAV/FLAC.
   - On the next reconciliation scan—or anytime the user opens **Review Format Swaps** (re-derivable pure query, never lost on restart or dismiss)—Raga detects `missing` WAV/FLAC tracks paired with newly ingested AIFF/MP3 tracks in the same directory with matching filename stem (or, as a secondary match restricted to `new.date_added > old.date_added`, matching normalized artist + title + duration within ±2s).
   - Confirming a swap moves playlists (`INSERT OR IGNORE`), deletes the duplicate row to free `location_key`, updates the original track row in place (retaining its `id`, `persistent_id`, BPM, rating, and every playlist position), and marks `tags_dirty = 1` + flushes Raga's authoritative tags into the newly converted file so disk and DB immediately agree.
   - Users can also manually **Relink File…** on any `missing` track.

### 4.6 Smart Playlists

- Created via **New Smart Playlist** modal: name, match mode (`Match ALL` / `Match ANY` + optional nested groups), and rule rows.
- Supported fields: Title, Artist, Album, Album Artist, Genre (canonicalized token matching across comma-separated values), Grouping, Comments, Format, Bitrate, Sample Rate, Bit Depth, BPM, Rating, Year, Date Added, Play Count, File Status, and **Playlist membership** (`is in playlist` / `is not in playlist` / `is in any manual playlist`).
- Live match-count preview updates as rules are edited.
- Optional allowlisted sort order & track limit (e.g., "Top 100 5-star tracks added in last 90 days").
- On Rekordbox export, smart playlists are evaluated at export time and written as standard Rekordbox XML playlists.

### 4.7 Duplicate Finder

- Triggered on demand from **Tools → Find Duplicates…**.
- Groups candidate non-excluded duplicates by configurable criteria:
  - **Exact/Fuzzy Metadata + Duration** (normalized Artist + Title, duration within ±3s) — catches when you have both an MP3 and an AIFF/FLAC of the same track.
  - **Exact File Size + Duration** — catches accidental double downloads.
- Displays groups with format, bitrate, sample rate, file path, rating, BPM, and playlist memberships side-by-side.
- Supports a **"Merge & Keep Best"** action: keeps the higher-quality file (e.g. AIFF over MP3), merges playlist memberships (`INSERT OR IGNORE`) and highest rating/BPM from the duplicate onto the kept track, and tombstones (`excluded = 1`) the redundant track so the watcher never re-ingests it (with an option to reveal dropped files in Finder for manual deletion).

---

## 5. Phased Implementation Roadmap (Mission-Ready)

Phase 1 is split into **1a** (headless store + import/export + parsed-plist parity test) and **1b** (IPC RPC + `volumeStatus` module + always-on audio server + renderer model swap) so Rekordbox identity parity and volume detection are solid before later phases build on them.

| Phase                                                                      | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Primary Packages                                               | Exit Criteria                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase 1a: Native SQLite Store, Importer & Exporter Parity**              | Stand up `raga-app` test target + Day-1 `node:sqlite` smoke gate in Electron 39, `DatabaseAdapter` + DDL/migrations + `VACUUM INTO` backups (retention 5), repeatable one-way `SwinsianLibrary.XML` importer (preserving Track ID, lowercase hex Persistent ID, original Location URL, deduped playlists), SQLite-backed Rekordbox XML exporter                                                                                                                                                                                                                                                                                | `raga-types`, `raga-lib`, `raga-app`                           | Parsed-plist parity test on a committed ~20-track synthetic fixture proves exact Rekordbox identity & carried-field equality against legacy `convertSwinsianToItunesXmlLibrary`, plus URL encoder round-trip parity. Backup tests open backup DB and verify row counts.    |
| **Phase 1b: Correlated RPC, Volume Status, Audio Server & Renderer Swap**  | Request-correlated RPC (`window.api.request` for utility, `ipcRenderer.invoke` for main dialogs/shell) with per-boot `epoch` + monotonic `revision` push-only delta sync, standalone `volumeStatus` module (`resolveVolumePath`, parent-device mount check, `/Volumes` monitor, `volumeStatusChanged`), unconditional always-on `audioFilesServer` serving `/audio/:trackId` (plus `?as=mp3` keyed by `trackId + mtime`), renderer migration from plist `TrackDefinition` to `NativeTrack`/`NativePlaylist`, updated standalone web mock                                                                                       | `raga-types`, `raga-app`, `raga-web-app`                       | App boots from `raga.db`, detects external volume online/offline cleanly, plays all formats (returning `409` offline and converting AIFF via `/audio/:trackId?as=mp3`), persists edits across restarts without rewriting Swinsian XML, and `yarn dev:web` works cleanly.   |
| **Phase 2: Playlist CRUD, Track Inspector, Offline Tag Queue & Album Art** | Phase 2 Day-1 Glide drag-out vs. row-reorder spike, editable playlist/folder tree (`UNIQUE(playlist_id, track_id)`, server-validated reorder permutation), drag-and-drop & drawer batch add, virtual views (`All Tracks`, `Recently Added`, `Unassigned`, `Missing Files`, `Removed` + `tracks:restoreToLibrary`), bundled `darwin-arm64` FFmpeg WebP artwork pipeline + `/artwork/:hash` + directory-level album-guarded sidecar fallback (`artwork_source`), artwork in Now Playing + Track Inspector + optional TrackTable thumbnails, per-track batch tag editing + offline `tags_dirty` flush triggered by `volumeStatus` | `raga-types`, `raga-design-system`, `raga-app`, `raga-web-app` | User can create/organize playlists & folders, reorder tracks, view/replace album art in all 3 scoped surfaces, edit tags online or offline (flushed cleanly on `volumeStatus` reconnect without needing Phase 3), and remove/restore tracks via tombstones.                |
| **Phase 3: External-SSD Folder Watcher & Format Corralling**               | Single-path `reconcileScope()` engine driven by built-in recursive `fs.watch` dirty-dir queue, per-folder scanning/unavailable state layered on `volumeStatus` + unlink debounce + mass-missing circuit breaker with user override, volume-scoped HFS+ `file_ino` rename tracking (including moved tombstones), post-reconcile & post-relink dirty-tag flush, configurable flagged-format highlights (`TrackTable`, `Flagged Formats` view, `ExportView`), batch Reveal in Finder, re-derivable Format Swap review & safe transactional apply (+ `tags_dirty` flush)                                                           | `raga-types`, `raga-app`, `raga-web-app`                       | Dropping new MP3/AIFF/FLAC/WAV into an SSD folder auto-ingests it; unplugging SSD flips volume offline with 0 DB writes and 0 lost tracks; moving files across watched folders on the SSD updates paths automatically; MediaHuman WAV→AIFF swap preserves identity & tags. |
| **Phase 4: Smart Playlists & Duplicate Finder**                            | Smart Playlist rule AST, parameterized SQL compiler (escaped `LIKE`, normalized Unicode text columns, canonicalized genre tokens, allowlisted sort columns, deleted-playlist handling) tested against in-memory SQLite, rule builder modal with live preview, debounced `smartPlaylists:evaluate` / `counts`, Rekordbox export materialization, on-demand Duplicate Finder with Merge & Keep Best (tombstoning dropped rows)                                                                                                                                                                                                   | `raga-types`, `raga-lib`, `raga-app`, `raga-web-app`           | User can rebuild Swinsian smart playlists (plus format/BPM/unassigned rules), export them cleanly to Rekordbox XML, and deduplicate MP3 vs. AIFF/FLAC copies without losing playlist placement or re-ingesting dropped files.                                              |
