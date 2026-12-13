# Raga as a Swinsian Replacement — Product Design Doc & Roadmap

**Date:** 2026-12-12
**Status:** Draft for Review
**Companion Specs:**

- [Native Library Store, Watcher & Artwork Tech Spec](./2026-12-12-native-library-store-tech-spec.md)
- [IPC, State Sync & UI Architecture Spec](./2026-12-12-ipc-and-ui-architecture-spec.md)

---

## 1. Executive Summary

Today, Raga acts as a companion to [Swinsian](https://swinsian.com/): Swinsian watches local music folders, manages playlists, and exports `SwinsianLibrary.XML`; Raga imports that XML file, analyzes BPM, edits a handful of tags, and exports a Rekordbox-compatible Music.app XML plist.

This design transitions Raga into a **self-sufficient DJ music library manager** that completely replaces Swinsian for everyday listening, library ingestion, metadata curation, playlist management, and Rekordbox export—while keeping Raga lean by intentionally skipping Swinsian features that don't serve an electronic music DJ workflow.

### Core Architectural Shift

| Dimension            | Current Raga                                                | Target Raga                                                                                                                            |
| -------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **System of record** | External `SwinsianLibrary.XML` (loaded & overwritten whole) | Local SQLite database (`raga.db`) owned by the Electron utility process                                                                |
| **Track ingestion**  | Manual Swinsian folder watch → re-export XML → reload Raga  | Native multi-folder watcher + launch reconciliation (external-SSD safe)                                                                |
| **Playlists**        | Read-only tree from XML                                     | Full manual playlist/folder CRUD + live SQL-backed Smart Playlists                                                                     |
| **Album art**        | Not displayed                                               | Content-addressed thumbnail cache shown in Now Playing, Track Inspector, and optional TrackTable row thumbnails                        |
| **Format hygiene**   | Passive file-type column                                    | Configurable flagged-format highlights (e.g., WAV / FLAC), batch Reveal in Finder for MediaHuman conversion, and Format Swap relinking |
| **Rekordbox export** | Transforms loaded Swinsian XML                              | Pure one-way export generated from SQLite (materializing smart playlists + surfacing format warnings)                                  |

---

## 2. User Context & Guiding Constraints

These product decisions come directly from real DJ library habits and constrain the design:

1. **External SSD storage with multiple watched folders**: Audio files live across multiple folders on an external SSD (primarily MP3, AIFF, and FLAC, with occasional stray WAVs). Unplugging the SSD is normal and must **never** delete tracks or strip playlist memberships.
2. **External conversion workflow (MediaHuman)**: Raga does not need to replace MediaHuman for lossless transcoding, but it must make it effortless to corral unwanted DJ-USB formats (such as WAV or FLAC), open them in Finder, and seamlessly swap the track record when a converted AIFF/MP3 replaces the original file.
3. **No file auto-organization**: Raga will never move or rename audio files on disk. Folder layout remains user-managed; Raga only reads files, watches folders, and writes embedded tags on explicit user edits.
4. **Focused UI surface**: Album art belongs in three specific places—the **Now Playing header**, a **collapsible Track Inspector**, and **optional small row thumbnails in TrackTable**. Column Browser and full-screen Art Grid / Album browsing views are intentionally omitted.
5. **One-way cutover (no bidirectional Swinsian sync)**: Supporting live two-way sync between Swinsian and Raga is high complexity for low value. Instead, Raga supports a repeatable **one-way `SwinsianLibrary.XML` import** during a trial window, followed by a clean cutover once Raga covers daily use. Existing Swinsian smart playlists do not need rule-level migration; they will be rebuilt in Raga's rule builder.

---

## 3. Swinsian Feature Triage

### In Scope (Must-Have for Cutover)

- **Native library store & Swinsian migration**: Own all tracks, playlists, folders, and track order in SQLite. One-way import of `SwinsianLibrary.XML` preserving `Track ID`, `Persistent ID`, playlist hierarchy, manual track order, ratings, BPM, and play counts.
- **External-SSD multi-folder watching**: Watch multiple directories for added, modified, moved/renamed, and removed audio files; fast stat-only reconciliation scan on startup and drive reconnect; volume-offline protection.
- **Full playlist & folder management**: Create, rename, nest, and delete playlists and folders; drag-and-drop and multi-select batch add (`TrackTableActionsDrawer` + context menu); manual drag-to-reorder tracks within a playlist; remove from playlist vs. remove from library; virtual system views (`All Tracks`, `Recently Added`, `Unassigned`, `Flagged Formats`).
- **Album art viewing & basic replacement**: Display embedded artwork (or folder `cover.jpg`/`folder.jpg`) in Now Playing, Track Inspector, and optional TrackTable row thumbnails; support replacing artwork via drag-and-drop in the Inspector.
- **Track Inspector & multi-track batch tag editing**: Single-track and multi-track inspector for Title, Artist, Album, Album Artist, Genre (comma-separated multi-genre), Grouping, Year, Track Number, Comments, BPM, and Rating, plus technical audio readout and playlist membership pills.
- **Format corralling & Format Swap relinking**: Configurable flagged-format rules (defaulting to flagging WAV, optionally FLAC), warning badges in TrackTable and ExportView, batch Reveal in Finder, and one-click Format Swap when a converted file replaces an original in the same folder.
- **Smart Playlists**: Live dynamic playlists with All/Any/nested rule groups (including format, BPM range, rating, genre, date added, and playlist membership) that materialize as static playlists during Rekordbox XML export.
- **Duplicate Finder**: On-demand scan comparing normalized artist/title and duration across formats/bitrates so you can keep the AIFF/FLAC and remove redundant MP3s without losing playlist memberships.

### Explicitly Out of Scope

- Column Browser (Genre → Artist → Album multi-pane filter)
- Full-screen Art Grid / Album Cover browser view
- File auto-organization (moving/renaming files on disk based on tags)
- Bidirectional sync with Swinsian's database or XML
- Importing Swinsian's proprietary smart playlist rules from `Library.sqlite`
- iPod/iOS syncing, Podcast downloading, AirPlay output, Last.fm scrobbling
- Audiophile playback extras (hog mode, DAC sample-rate switching, 10/31-band EQ, ReplayGain/SoundCheck)
- Classical metadata fields (Work, Movement, Lyricist), `.cue` sheet album splitting, desktop art widget, AppleScript automation

---

## 4. Key User Workflows

### 4.1 First-Run Migration & Trial Cutover

1. On first launch with an empty `raga.db`, Raga offers two onboarding paths:
   - **Import from SwinsianLibrary.XML** (recommended for migration): Parses the XML, creates all tracks (converting/preserving Persistent IDs), recreates playlist folders and manual playlists with exact track ordering, and auto-suggests watched folder roots from the imported file paths.
   - **Start fresh from folders**: Pick one or more folders on the external SSD and ingest files directly.
2. **Trial-period safety**: Importing `SwinsianLibrary.XML` never modifies Swinsian's database or XML file. During a trial period, the user can run **Re-import from Swinsian XML (replace database)** from Settings if they are still making changes in Swinsian, or switch cleanly once comfortable.

### 4.2 External-SSD Folder Watching & Offline Handling

1. In **Library Settings → Watched Folders**, the user adds one or more folders (e.g., `/Volumes/DJ_SSD/Music/Bandcamp`, `/Volumes/DJ_SSD/Music/Soulseek`) via native macOS folder picker.
2. Each watched folder displays its live status: **Online** (watched), **Scanning** (with progress), or **Volume Offline** (unmounted SSD).
3. When the SSD is unplugged:
   - A compact non-blocking status pill appears in the sidebar footer (`Volume offline: DJ_SSD`).
   - All tracks, playlists, and cached album art remain browsable; playlist edits and smart playlist edits continue to work normally.
   - Playback and disk-tag writes are disabled with a clear tooltip for tracks on the offline volume.
   - **Zero tracks are deleted.**
4. When the SSD is reconnected (or user clicks **Rescan Folders**):
   - Raga runs a fast stat-only scan comparing `file_mtime_ms` and `file_size`.
   - New audio files are parsed (tags + technical properties + artwork hash) and appear immediately in **All Tracks**, **Recently Added**, and **Unassigned**.
   - Files that are missing while their parent volume **is** online are marked `missing` (flagged in TrackTable with a warning icon and collected in a Missing Files filter/view), never silently purged.

### 4.3 Playlist Curation & Virtual Views

The left sidebar splits cleanly into two sections:

- **Library (Virtual Views)**:
  - `All Tracks` — master collection
  - `Recently Added` — tracks added in the last 30 days, sorted newest first
  - `Unassigned` — tracks not belonging to any manual playlist (triage inbox for newly downloaded music)
  - `Flagged Formats` — tracks matching the user's configured non-preferred export formats (e.g., WAV / FLAC), with badge count
- **Playlists (Editable Tree)**:
  - Manual playlists, collapsible playlist folders (arbitrary nesting), and Smart Playlists (distinct icon + live count).
  - Header buttons + right-click context menu: **New Playlist**, **New Smart Playlist**, **New Folder**, **Rename**, **Duplicate**, **Delete**.
  - **Adding tracks**: Drag selected rows from `TrackTable` onto any manual playlist in the tree, OR use the **Add to Playlist…** popover inside `TrackTableActionsDrawer` (supporting multi-select) or the row context menu.
  - **Manual ordering**: Inside a manual playlist sorted by `#` (index), drag rows to reorder tracks for DJ set sequencing; changes persist atomically to `playlist_tracks.position`.
  - **Removing tracks**: `Delete` / `Backspace` inside a manual playlist removes the track from that playlist only; **Remove from Library…** (explicit menu action + confirmation) removes the track from SQLite (never deletes the audio file from disk unless a separate "Move to Trash" option is explicitly chosen).

### 4.4 Album Art Viewing & Track Inspector

Album art appears in exactly three places:

1. **Now Playing Header (`AudioPlayerNowPlaying`)**: A crisp 36×36px rounded thumbnail to the left of `Artist – Track Name`, with a subtle fallback icon when a track has no art. Clicking it toggles/focuses the Track Inspector.
2. **Collapsible Track Inspector (right pane of `LibraryView`)**: Toggled via toolbar button or `⌘I`.
   - **Single track selected**: Displays 200×200px album art (supports drag-and-drop image replacement), editable metadata form (Title, Artist, Album, Album Artist, Genre, Grouping, Year, Track #, Comments, BPM, Rating), technical specs card (Format badge, Bitrate, Sample Rate, Bit Depth, Duration, File Size, File Path + Reveal in Finder), and interactive **Playlists** membership chips (see where the track lives, click `+` to add or `×` to remove).
   - **Multiple tracks selected**: Switches cleanly into **Batch Edit mode** showing `"N tracks selected"`, common values filled in, differing fields shown with a `"Mixed"` placeholder, and only modified fields written back to SQLite and disk tags on Save.
3. **Optional Small Row Thumbnails (`TrackTable`)**: A toggleable compact thumbnail column (defaulting to off or user-persisted preference in table settings), rendering crisp 24×24px cached artwork inside the `@glideapps/glide-data-grid` canvas without hurting scroll performance.

### 4.5 Format Corralling & MediaHuman Format Swap

1. **Configurable format preferences**: In Settings, the user defines **Flagged Formats** (default: `wav`, easily extendable to `flac` or `24-bit wav`).
2. **Visual surfacing**:
   - `TrackTable` highlights flagged formats in the `Type` badge column using `--semantic-warning` styling.
   - The `Flagged Formats` virtual view lists all flagged tracks across the library (filterable by playlist membership, e.g. "WAVs currently inside gig playlists").
   - `ExportView` shows a pre-export warning summary if any selected export playlists contain flagged formats (e.g., _"4 WAV tracks in selected playlists — Review"_).
3. **Conversion + Seamless Relink**:
   - User selects flagged tracks → clicks **Reveal in Finder** in `TrackTableActionsDrawer` → drops them into MediaHuman to convert to AIFF/MP3 → deletes or moves the original WAV/FLAC.
   - On the next watcher event / rescan, Raga detects that a `missing` WAV/FLAC in folder X has a newly ingested AIFF/MP3 counterpart in folder X with matching filename stem (or matching artist + title + duration within ±2s).
   - Raga surfaces a non-intrusive **Format Swaps Detected** banner/modal showing side-by-side `old.wav → new.aiff` pairs (and which playlists will be preserved). Confirming updates the existing track's `location`, `format`, `bitrate`, `sample_rate`, `bit_depth`, and file stats in place—retaining its `persistent_id`, BPM, rating, and all playlist positions—and deletes the duplicate newly-ingested row.
   - Users can also manually **Relink File…** on any `missing` track.

### 4.6 Smart Playlists

- Created via **New Smart Playlist** modal: name, match mode (`Match ALL` / `Match ANY` + optional nested groups), and rule rows.
- Supported fields: Title, Artist, Album, Album Artist, Genre (token-aware across comma-separated values), Grouping, Comments, Format, Bitrate, Sample Rate, Bit Depth, BPM, Rating, Year, Date Added, Play Count, File Status, and **Playlist membership** (`is in playlist` / `is not in playlist` / `is in any manual playlist`).
- Live match-count preview updates as rules are edited.
- Optional sort order & track limit (e.g., "Top 100 5-star tracks added in last 90 days").
- On Rekordbox export, smart playlists are evaluated at export time and written as standard Rekordbox XML playlists (since Rekordbox XML does not execute Swinsian/Raga smart rules).

### 4.7 Duplicate Finder

- Triggered on demand from **Tools → Find Duplicates…**.
- Groups candidate duplicates by configurable criteria:
  - **Exact/Fuzzy Metadata + Duration** (normalized Artist + Title, duration within ±3s) — catches when you have both an MP3 and an AIFF/FLAC of the same track.
  - **Exact File Size + Duration** — catches accidental double downloads.
- Displays groups with format, bitrate, sample rate, file path, rating, BPM, and playlist memberships side-by-side.
- Supports a smart **"Merge & Keep Best"** action: keeps the higher-quality file (e.g. AIFF over MP3), merges any playlist memberships and highest rating/BPM from the duplicate onto the kept track, and removes the redundant track from the library (optionally revealing its file in Finder for deletion).

---

## 5. Phased Implementation Roadmap (Mission-Ready)

Each phase ships a complete, testable increment and maps cleanly to a milestone in an implementation mission:

| Phase                                                        | Scope                                                                                                                                                                                                                                                                                                                                                                            | Primary Packages                                               | Exit Criteria                                                                                                                                                                                                                                             |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase 1: Native SQLite Store & Migration**                 | SQLite engine in utility process (`raga.db`), schema & migrations, request-correlated IPC layer, repeatable one-way `SwinsianLibrary.XML` importer (preserving Persistent IDs), SQLite-backed Rekordbox XML exporter, standalone web mock adapter                                                                                                                                | `raga-types`, `raga-lib`, `raga-app`, `raga-web-app`           | Real `SwinsianLibrary.XML` imports into SQLite, loads into Raga UI identically to before, persists edits across restarts without rewriting Swinsian XML, and exports a valid Rekordbox XML with identical hex Persistent IDs.                             |
| **Phase 2: Playlist CRUD, Track Inspector & Album Art**      | Editable playlist/folder tree, drag-and-drop & drawer batch add, manual playlist track reordering, virtual views (`All Tracks`, `Recently Added`, `Unassigned`), content-addressed artwork extractor & `/artwork/:hash` endpoint, artwork in Now Playing + collapsible Track Inspector + optional TrackTable thumbnails, multi-track batch tag editing (MP3/AIFF/FLAC/WAV-aware) | `raga-types`, `raga-design-system`, `raga-app`, `raga-web-app` | User can create/organize playlists & folders, reorder set tracks, view/replace album art in all 3 scoped surfaces, and batch-edit tags with atomic DB + file tag writes and rollback on failure.                                                          |
| **Phase 3: External-SSD Folder Watcher & Format Corralling** | Multi-folder watcher (`chokidar`) + launch/reconnect stat-only reconciliation, macOS external-volume offline safety, full technical audio metadata indexing, configurable flagged-format highlights (`TrackTable` + `ExportView` + `Flagged Formats` view), batch Reveal in Finder, Format Swap detection & manual Relink                                                        | `raga-types`, `raga-app`, `raga-web-app`                       | Dropping a new MP3/AIFF/FLAC/WAV into a watched SSD folder auto-ingests it; unplugging the SSD shows Volume Offline without losing tracks; replacing a WAV with an AIFF via MediaHuman triggers a clean Format Swap preserving playlists & Persistent ID. |
| **Phase 4: Smart Playlists & Duplicate Finder**              | Smart Playlist rule AST, parameterized SQL compiler, rule builder modal with live preview, Rekordbox export materialization, on-demand Duplicate Finder with cross-format Merge & Keep Best                                                                                                                                                                                      | `raga-types`, `raga-lib`, `raga-app`, `raga-web-app`           | User can rebuild Swinsian smart playlists (plus format/BPM/unassigned rules), export them cleanly to Rekordbox XML, and deduplicate MP3 vs. AIFF/FLAC copies without losing playlist placement.                                                           |
