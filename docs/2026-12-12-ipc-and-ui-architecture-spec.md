# IPC Contracts, State Sync, UI Architecture & Verification Spec

**Date:** 2026-12-12
**Status:** Draft for Review
**Parent Design Doc:** [Raga as a Swinsian Replacement](./2026-12-12-swinsian-replacement-design.md)
**Companion Spec:** [Native Library Store, Watcher & Artwork Tech Spec](./2026-12-12-native-library-store-tech-spec.md)

---

## 1. IPC & Local HTTP Architecture

### 1.1 Solving Concurrent IPC Races with Request Correlation

Today, `packages/raga-app/src/preload.ts` exposes `send(channel, data)` and `waitForResponse(serverChannel, timeoutMs)` using a single `ipcRenderer.once(channel, ...)` listener with **no request ID**. That worked when only one operation ran at a time, but once Raga supports:

- Concurrent playlist mutations + batch tag edits,
- Background folder watcher pushes (`LIBRARY_TRACKS_UPSERTED`), and
- Live Smart Playlist preview queries while playback/analysis runs,

uncorrelated `waitForResponse` calls would collide.

**Solution: Request-Correlated RPC Helper (`window.api.request`)**

Add a lightweight `request<TReq, TRes>(channel, payload, timeoutMs?)` method alongside the existing `send` / `handle` event APIs in `preload.ts` and `contextBridgeApi.ts`:

- Every RPC message carries `{ requestId: string; payload: TReq }`.
- The utility process (or main process for native OS dialogs) replies on a single `ServerEventChannel.RPC_RESPONSE` channel with `{ requestId: string; ok: true; data: TRes } | { requestId: string; ok: false; error: ErrorObject }` (using `serialize-error`).
- `preload.ts` keeps a `Map<requestId, { resolve, reject, timer }>` and queues requests until `APP_SERVER_READY`, preserving Raga's existing startup handshake guarantee.
- Unsolicited server-to-renderer push events (watcher deltas, volume mount changes, scan progress, format swap candidates) continue to use typed `ServerEventChannel` push channels subscribed via `window.api.handle(...)`.

### 1.2 New IPC Channels (`packages/raga-types`)

#### Request/Response RPC Channels (`ClientRpcChannel`)

| Channel                         | Handled By | Purpose                                                                                                                                                                                                  |
| ------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `library:loadSnapshot`          | Utility    | Load initial tracks, playlists, watched folders, and `app_meta` from `raga.db`                                                                                                                           |
| `library:importSwinsianXml`     | Utility    | One-way import from `SwinsianLibrary.XML` (`{ filepath, mode: "replace" \| "initial" }`) → returns import summary + suggested watched folders                                                            |
| `library:exportRekordboxXml`    | Utility    | Generate Music.app / Rekordbox XML from SQLite (`{ outputFilepath, selectedPlaylistIds }`) → returns export report + flagged-format summary                                                              |
| `library:getExportPreflight`    | Utility    | Compute track count & flagged-format warnings for `selectedPlaylistIds` before export                                                                                                                    |
| `tracks:updateTags`             | Utility    | Single or batch tag edit (`{ trackIds: number[]; patch: TrackTagPatch }`) → updates SQLite + writes audio file tags (returning per-track errors if any file failed)                                      |
| `tracks:replaceArtwork`         | Utility    | Embed dropped image bytes into track(s), cache WebP thumbnails, update `artwork_hash`                                                                                                                    |
| `tracks:removeFromLibrary`      | Utility    | Delete track row(s) from SQLite (never deletes disk files)                                                                                                                                               |
| `tracks:relinkFile`             | Utility    | Manually relink a `missing` track to a chosen file path on disk                                                                                                                                          |
| `tracks:applyFormatSwaps`       | Utility    | Confirm one or more MediaHuman Format Swap pairs (`{ pairs: { oldTrackId, newTrackId }[] }`)                                                                                                             |
| `playlists:create`              | Utility    | Create manual playlist, folder, or smart playlist                                                                                                                                                        |
| `playlists:update`              | Utility    | Rename, move (`parentId`, `sortOrder`), or update smart rules/sort/limit                                                                                                                                 |
| `playlists:delete`              | Utility    | Delete playlist or folder (cascading child playlists/entries, never deleting library tracks)                                                                                                             |
| `playlists:addTracks`           | Utility    | Append or insert `trackIds[]` into a manual playlist (with optional `skipDuplicates`)                                                                                                                    |
| `playlists:removeTracks`        | Utility    | Remove playlist entries (by `playlistTrackIds` or `trackIds`) from a manual playlist                                                                                                                     |
| `playlists:reorderTracks`       | Utility    | Persist new ordered `playlistTrackIds[]` / `trackIds[]` for a manual playlist                                                                                                                            |
| `smartPlaylists:preview`        | Utility    | Evaluate a draft `SmartPlaylistRuleGroup` against SQLite → returns `{ count, sampleTrackIds }`                                                                                                           |
| `smartPlaylists:evaluate`       | Utility    | Return ordered `trackIds[]` for a saved smart playlist                                                                                                                                                   |
| `watchedFolders:add`            | Utility    | Add a watched folder, attach `chokidar`, trigger initial scan                                                                                                                                            |
| `watchedFolders:remove`         | Utility    | Stop watching folder (optionally keeping or removing its tracks)                                                                                                                                         |
| `watchedFolders:rescan`         | Utility    | Trigger immediate stat-only reconciliation scan across online folders                                                                                                                                    |
| `settings:updateFlaggedFormats` | Utility    | Persist `flagged_formats_json` in `app_meta`                                                                                                                                                             |
| `duplicates:scan`               | Utility    | Run on-demand Duplicate Finder (`{ mode: "metadata" \| "exactSize" }`) → returns `DuplicateGroup[]`                                                                                                      |
| `duplicates:merge`              | Utility    | Merge duplicate group (`{ keepTrackId, dropTrackIds }`) preserving playlists/rating/BPM                                                                                                                  |
| `dialog:openFolder`             | **Main**   | `dialog.showOpenDialog({ properties: ["openDirectory"] })`                                                                                                                                               |
| `dialog:openAudioFile`          | **Main**   | `dialog.showOpenDialog({ properties: ["openFile"], filters: [audio] })` for manual Relink                                                                                                                |
| `dialog:openSwinsianXml`        | **Main**   | `dialog.showOpenDialog({ filters: [{ extensions: ["xml"] }] })`                                                                                                                                          |
| `shell:revealFiles`             | **Main**   | Reveal file(s) in macOS Finder (`shell.showItemInFolder` for 1 file; for multiple files in the same or multiple folders, invoke Finder selection or open parent folder safely without blocking renderer) |

#### Server Push Events (`ServerEventChannel`)

| Channel                        | Payload                                                                                          | Purpose                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `libraryTracksUpserted`        | `{ tracks: NativeTrack[] }`                                                                      | Watcher ingested new tracks, re-read modified files, or background enrichment filled `artworkHash`/`bitDepth` |
| `libraryTracksRemoved`         | `{ trackIds: number[] }`                                                                         | Tracks removed (e.g. after Format Swap or Duplicate Merge)                                                    |
| `libraryTracksStatusChanged`   | `{ updates: { trackId: number; fileStatus: TrackFileStatus }[] }`                                | Bulk offline/online/missing transitions when external SSD mounts/unmounts                                     |
| `libraryPlaylistUpdated`       | `{ playlist: NativePlaylist; trackIds?: number[] }`                                              | Playlist metadata, membership, or smart-playlist evaluation changed                                           |
| `watchedFoldersStatusChanged`  | `{ folders: WatchedFolderStatus[] }`                                                             | Online / Scanning / Volume Offline status transitions                                                         |
| `watcherScanProgress`          | `{ folderId: number; scanned: number; total?: number; phase: "walking" \| "parsing" \| "done" }` | Non-blocking progress indicator in sidebar footer                                                             |
| `formatSwapCandidatesDetected` | `{ candidates: FormatSwapCandidate[] }`                                                          | Surfaces MediaHuman WAV/FLAC → AIFF/MP3 swap suggestions                                                      |

### 1.3 Local HTTP Routes (`audioFilesServer.ts`)

Add to `AudioFilesServerRoutes` in `packages/raga-types/src/api/audioFilesServerAPI.ts`:

- `GET /artwork/:hash` (`?size=thumb|full`) — serves cached WebP thumbnails from `userData/artwork/` with immutable caching.
- **Multi-folder audio file serving**: Today `audioFilesServer.ts` initializes `sirv(options.audioFilesRootFolder)` against a single `longestCommonAudioFilePath`. With multiple watched folders (potentially on different volumes or sibling roots under `/Volumes/DJ_SSD`), replace single-root `sirv` with a dedicated `GET /audio/:trackId` endpoint that looks up `tracks.location` in SQLite (verifying the path is inside a known track row—never arbitrary filesystem read!) and streams the file with HTTP `Range` support (`206 Partial Content`) so WaveSurfer seeking works instantaneously across any watched folder without restarting the audio server when folders change!

### 1.4 Standalone Web Mode (`packages/raga-web-app/src/webApi.ts`)

To preserve Raga's fast `yarn dev:web` workflow and Vitest/browser UI testing:

- Implement an in-memory `MockLibraryBackend` behind `webApi.request(...)` seeded by `generateMockLibrary()` (updated to emit `NativeTrack` / `NativePlaylist` with varied formats including MP3, AIFF, FLAC, and WAV, plus SVG data-URI mock artwork).
- Support playlist CRUD, track reordering, batch tag edits, smart playlist rule evaluation (via JS fallback evaluator or shared fixture), and simulated volume offline toggling right in browser mode.

---

## 2. Domain Models & Zustand Store Architecture

### 2.1 Core Native Types (`packages/raga-types/src/models/nativeLibrary.ts`)

Keep `SwinsianLibraryPlist` / `MusicAppLibraryPlist` in `raga-types` strictly for the XML importer and exporter boundary. Inside the app, use clean camelCase native models:

```ts
export type AudioFormat = "mp3" | "aiff" | "flac" | "wav" | "m4a" | "aac" | "ogg";
export type TrackFileStatus = "ok" | "missing" | "volume_offline";
export type PlaylistKind = "manual" | "folder" | "smart";

export interface NativeTrack {
  id: number;
  persistentId: string;
  location: string;
  watchedFolderId: number | null;
  fileStatus: TrackFileStatus;
  fileSize: number | null;
  fileMtimeMs: number | null;
  format: AudioFormat;
  codec: string | null;
  bitrate: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  durationMs: number | null;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  grouping: string;
  comments: string;
  year: number | null;
  trackNumber: number | null;
  bpm: number | null;
  rating: number; // 0..100
  playCount: number;
  artworkHash: string | null;
  dateAdded: string; // ISO-8601
  dateModified: string; // ISO-8601
}

export interface NativePlaylist {
  id: number;
  persistentId: string;
  name: string;
  kind: PlaylistKind;
  parentId: number | null;
  sortOrder: number;
  description: string;
  trackIds: number[]; // Ordered track IDs for manual playlists; cached evaluated IDs for smart playlists
  smartRules?: SmartPlaylistRuleGroup;
  smartSortBy?: string | null;
  smartSortDir?: "asc" | "desc" | null;
  smartLimit?: number | null;
}

export type VirtualViewId =
  | "virtual:all"
  | "virtual:recent"
  | "virtual:unassigned"
  | "virtual:flagged"
  | "virtual:missing";

export type SelectedCollectionId = VirtualViewId | `playlist:${number}`;
```

### 2.2 Zustand Slice Refactor (`packages/raga-web-app/src/store/slices/`)

1. **`librarySlice.ts`** (refactored to normalized maps):
   - `tracksById: Record<number, NativeTrack>`
   - `playlistsById: Record<number, NativePlaylist>`
   - `playlistIdsByTrackId: Record<number, number[]>` (maintained incrementally on playlist edits so Track Inspector and Unassigned view stay O(1))
   - `selectedCollectionId: SelectedCollectionId` (defaults to `"virtual:all"`)
   - `flaggedFormats: AudioFormat[]` (loaded from `app_meta`, default `["wav"]`)
   - **Optimistic mutations + rollback**: Playlist add/remove/reorder and tag edits update Zustand immediately for zero-latency UI, then fire `window.api.request(...)`; on error, revert the affected slice keys and show a notification toast.
   - **Incremental delta handlers**: Registered once at app init via `window.api.handle(...)` to apply `libraryTracksUpserted`, `libraryTracksRemoved`, and `libraryTracksStatusChanged` directly into Immer state without reloading the entire library.
2. **`inspectorSlice.ts`** (new):
   - `isInspectorOpen: boolean` (persisted in localStorage, default `false` until opened or `⌘I`)
   - `inspectorTab: "details" | "playlists"` (or unified vertical scroll)
3. **`watchedFoldersSlice.ts`** (new):
   - `watchedFolders: WatchedFolderStatus[]`
   - `scanProgressByFolderId: Record<number, WatcherScanProgress>`
   - `formatSwapCandidates: FormatSwapCandidate[]`
4. **`userSettingsSlice.ts`** (extended):
   - `showTrackTableThumbnails: boolean` (persisted in localStorage, default `false` — user-toggleable optional small row thumbnails)
   - `flaggedFormats: AudioFormat[]`

---

## 3. UI & Design System Component Specifications

All new UI uses primitives and semantic tokens from `@adahiya/raga-design-system` (Radix UI + Tailwind CSS v4) and `.module.scss` for layout rules—following `AGENTS.md` conventions.

### 3.1 `LibraryView` 3-Pane Layout

Update `packages/raga-web-app/src/views/libraryView.tsx`:

```text
┌───────────────────────────────────────────────────────────────────────────┐
│ [36px Art] Artist – Track Name  ★★★★★  01:24 / 06:12    [Controls] [⌘I]  │
├───────────────────────────────────────────────────────────────────────────┤
│                        WaveSurfer AudioPlayer                             │
├──────────────────┬───────────────────────────────────┬────────────────────┤
│ LIBRARY          │ TrackTableFilterBar               │ Track Inspector    │
│  All Tracks      │ ┌───┬───┬────┬──────┬──────┬────┐ │ (collapsible, ⌘I)  │
│  Recently Added  │ │ # │Art│BPM │Title │Artist│Type│ │                    │
│  Unassigned (42) │ ├───┼───┼────┼──────┼──────┼────┤ │   [200×200 Art]    │
│  Flagged (7) ⚠   │ │ 1 │[▪]│128 │...   │...   │AIFF│ │   (drop to replace)│
│                  │ │ 2 │[▪]│130 │...   │...   │WAV⚠│ │                    │
│ PLAYLISTS   [+]  │ │   │   │    │      │      │    │ │  Title / Artist /  │
│  ▸ House         │ │   │   │    │      │      │    │ │  Album / Genre /   │
│    Club Sets     │ │   │   │    │      │      │    │ │  Grouping / Year / │
│  ⚡ 128+ Peak    │ │  ┌──────────────────────────┐ │ │  Comments / BPM    │
│                  │ │  │ 3 selected | +Playlist   │ │ │                    │
│ ──────────────── │ │  │ Edit | Finder | Analyze  │ │ │  Format & Path     │
│ SSD: Online ✓    │ │  └──────────────────────────┘ │ │  Playlists [x] [+] │
│ 4,812 tracks     │                                   │                    │
└──────────────────┴───────────────────────────────────┴────────────────────┘
```

- Right `TrackInspectorPanel` sits inside the existing `react-resizable-panels` `PanelGroup` (`defaultSize={24}`, `minSize={18}`, `maxSize={35}`), conditionally rendered when `isInspectorOpen` is true.
- Clicking the album art thumbnail in `AudioPlayerNowPlaying` or pressing `⌘I` toggles `isInspectorOpen`.

### 3.2 Album Art Rendering in Three Scoped Surfaces

1. **`AudioPlayerNowPlaying` (`packages/raga-web-app/src/components/audioPlayer/audioPlayerNowPlaying.tsx`)**:
   - Render a `36×36px` rounded `<img>` pointing to `http://localhost:${port}/artwork/${selectedTrack.artworkHash}?size=thumb` (with `decoding="async"` and a neutral music-note placeholder using `bg-surface-2` + `text-text-muted` when `artworkHash === null`).
   - Clicking the thumbnail toggles the Track Inspector.
2. **`TrackInspectorPanel` (`packages/raga-web-app/src/components/inspector/trackInspectorPanel.tsx`)**:
   - Single track: `200×200px` rounded artwork loading `?size=full`, wrapped in a drag-and-drop target (`onDragOver` / `onDrop` accepting `image/jpeg`, `image/png`, `image/webp`) with hover overlay `"Drop image to replace"`.
   - Multi-track selection: shows stacked thumbnail preview (up to 3 unique art hashes from selection) + `"N tracks selected"` badge, and allows dropping an image to apply album art across the whole selection at once.
3. **Optional Small Row Thumbnails in `TrackTable` (`packages/raga-web-app/src/components/trackTable/trackTable.tsx`)**:
   - Controlled by `showTrackTableThumbnails` (toggleable in a compact TrackTable view-options menu / settings, defaulting to `false` so existing dense layout is preserved unless enabled).
   - **Canvas Performance Design** (critical because `@glideapps/glide-data-grid` renders on `<canvas>`):
     - Register a custom `ArtworkCell` renderer (`kind: "artwork"`, `{ hash: string | null }`) at column width `36px` (rendering a `24×24px` rounded-rect thumbnail centered vertically inside `TRACK_TABLE_ROW_HEIGHT`).
     - Maintain a bounded module-level LRU cache (`MAX_ENTRIES = 500`) mapping `artworkHash → { status: "loading" | "loaded" | "error"; image?: HTMLImageElement }`.
     - When `draw()` sees a cached `"loaded"` image, it calls `ctx.drawImage(...)` synchronously at 60fps.
     - When `draw()` sees an uncached hash, it draws a subtle rounded `--surface-2` placeholder, kicks off an async `new Image()` load from `/artwork/${hash}?size=thumb`, and on `onload` calls `dataEditorRef.current?.updateCells([{ cell: [col, row] }])` (batched via `requestAnimationFrame`) to repaint only the newly loaded visible cells.

### 3.3 `TrackTable` & `TrackTableActionsDrawer` Enhancements

- **Format Warning Styling**: Extend the existing `BadgeCell` renderer for the `Type` column: if `flaggedFormats.includes(track.format)`, render the badge with `--semantic-warning` border/background tint and a small warning glyph.
- **File Status Indicator**: If `track.fileStatus === "missing"`, render a `--semantic-danger` indicator next to the title (tooltip: `"File missing on disk — click to relink"`); if `"volume_offline"`, dim the row subtly and show an offline badge (tooltip: `"External drive offline"`).
- **Manual Playlist Row Reordering**:
  - Enabled when `selectedCollectionId` is a `manual` playlist **and** `trackTableSort.sortKey === TrackPropertySortKey.INDEX` and `!trackTableSort.reverse` and filter text is empty.
  - Use Glide Data Grid's built-in `onRowMoved(startIndex, endIndex)` callback to reorder the track IDs optimistically and call `playlists:reorderTracks`.
- **Expanding `TrackTableActionsDrawer` (`trackTableActionsDrawer.tsx`)**:
  - Keep the existing sleek floating pill surface and analysis queue progress bar.
  - When `hasSelection` is true, expose concise batch action buttons alongside **Analyze (`⇧A`)**:
    - **Add to Playlist** (opens searchable Radix `Popover` listing all manual playlists + quick `"Create new playlist…"` option)
    - **Edit Tags** (opens/focuses `TrackInspectorPanel` in batch mode)
    - **Reveal in Finder** (opens selected file(s) in macOS Finder for MediaHuman conversion)
    - **Remove** (only when viewing a manual playlist: removes selected tracks from the current playlist)

### 3.4 `PlaylistTable` / Editable Tree Enhancements

- Add a fixed **Library** section above the scrollable **Playlists** tree containing the virtual views: `All Tracks`, `Recently Added`, `Unassigned` (with live count badge), `Flagged Formats` (with warning badge when > 0), and `Missing Files` (shown only when > 0).
- Add a `+` dropdown in the Playlists header: **New Playlist**, **New Smart Playlist**, **New Folder**.
- Add right-click context menu on playlist tree nodes: Rename (inline input), New Playlist Inside (for folders), Edit Smart Rules (for smart playlists), Duplicate, Delete (with confirmation dialog).
- **Drag-and-drop tracks onto playlists**: Support dragging rows from `TrackTable` (`onDragStart` setting `application/x-raga-track-ids`) onto any manual playlist node in `PlaylistTable` (highlighting the drop target row with `--accent-500` ring), and dragging playlist nodes onto folder nodes to reorganize nesting.
- Update `LibrarySidebarFooter` to replace the Swinsian-only root-folder display with a compact **Watched Folders / SSD status** row (showing `Online`, `Scanning…`, or `Volume offline`, plus a quick button to open Watched Folders settings or Rescan).

### 3.5 Modals & Settings Views

- **Watched Folders Settings** (accessible from Settings dropdown & sidebar footer): List of watched folders with online/offline badge, track count, last scanned timestamp, **Add Folder…** (native picker), **Rescan Now**, **Remove**, and **Flagged Export Formats** checkboxes (`WAV`, `FLAC`, `M4A`, `MP3`, `AIFF`), plus a **Migration** section with **Import / Re-import from SwinsianLibrary.XML**.
- **Format Swap Review Modal**: Triggered from the non-intrusive `"Format swaps detected"` banner. Displays checkbox table of `Old File (format, playlists)` → `New File (format, bitrate, sample rate)` with **Apply Selected Swaps** and **Dismiss**.
- **Smart Playlist Editor Modal**: Name input, match-mode selector (`Match ALL` / `Match ANY`), dynamic rule rows (field → operator → type-appropriate value input: text, number/range, multi-select formats, date days, or playlist dropdown), optional nested rule group button, optional sort/limit controls, and a debounced live `"Matches X tracks"` footer pill powered by `smartPlaylists:preview`.
- **Duplicate Finder Modal**: Accessible from Settings / Tools menu. Mode toggle (`Metadata + Duration` vs. `Exact Size + Duration`), scrollable list of duplicate groups comparing format, bitrate, sample rate, rating, BPM, playlist count, and file path, with per-group **"Keep Best & Merge"** and **"Reveal Dropped Files in Finder"** actions.
- **`ExportView` Updates (`packages/raga-web-app/src/views/export/`)**:
  - Column 1 (**Library Source**) switches from picking a `SwinsianLibrary.XML` file to showing the active native Raga library summary (track count, playlist count, last updated, plus a secondary link to import Swinsian XML if needed).
  - Column 2 (**Select Playlists**) includes both manual and smart playlists (showing a subtle `"Evaluated on export"` badge on smart playlists) and a **Pre-export Format Warning banner** whenever selected playlists contain tracks matching `flaggedFormats` (e.g. `"5 WAV tracks in selected playlists"` with a button to jump directly to `Flagged Formats` filtered to those playlists).
  - Column 3 (**Export Target**) outputs the standalone Rekordbox-compatible `MusicLibrary.xml` file without overwriting any Swinsian XML.

---

## 4. Verification, Testing & Rollout Plan (Mission Acceptance Criteria)

This spec is designed to be executed directly as a phased implementation mission. Each phase must pass `yarn check-types && yarn check-lint && yarn check-format && yarn test` plus the phase-specific verification gates below.

### Phase 1 Acceptance Gates (SQLite Store & Migration)

- [ ] **Driver verification**: Smoke-tested SQLite driver (`node:sqlite` or fallback `better-sqlite3`) works in both `yarn dev:electron` utility process and `yarn test`.
- [ ] **Schema & migration tests**: Unit tests verify fresh DB creation, pragmas (`WAL`, `foreign_keys = ON`), idempotent migration runner, and automatic backup creation before destructive re-import.
- [ ] **Swinsian XML round-trip tests**: Fixture `SwinsianLibrary.XML` imports into SQLite and exports to Rekordbox Music.app XML with:
  - Identical `Track ID` and 16-char uppercase hex `Persistent ID` matching Raga's legacy converter (`convertSwinsianToItunesXmlLibrary`),
  - Exact nested playlist folder hierarchy and manual track ordering,
  - Proper NFC path handling and `file://localhost/...` round-tripping.
- [ ] **RPC correlation tests**: Unit tests verify concurrent `window.api.request()` calls resolve independently without cross-talk and properly propagate serialized errors.
- [ ] **Standalone web mode**: `yarn dev:web` renders the native library mock store cleanly with no console errors.

### Phase 2 Acceptance Gates (Playlist CRUD, Track Inspector & Album Art)

- [ ] **Playlist CRUD tests**: Integration tests for creating/renaming/nesting/deleting playlists and folders, adding/removing tracks, and dense-position manual track reordering (`playlist_tracks.position`).
- [ ] **Multi-format tag write tests**: Unit tests with real fixture audio files (MP3, AIFF, FLAC, WAV) verifying batch `writeAudioFileTags`, format-specific rating writes (ID3v2 POPM vs. Vorbis comment vs. WAV DB-only), and watcher echo-suppression `mtimeMs` sync.
- [ ] **Artwork pipeline tests**: Unit tests verifying SHA-256 deduplication across tracks sharing cover art, path-traversal validation on `/artwork/:hash`, and cache GC.
- [ ] **UI & visual tests**: Vitest + browser verification of Now Playing 36px thumbnail, collapsible Track Inspector (`⌘I`) in single and multi-track ("Mixed") batch edit modes, optional TrackTable row thumbnail column toggle, and `TrackTableActionsDrawer` batch Add-to-Playlist / Edit Tags actions.

### Phase 3 Acceptance Gates (External-SSD Watcher & Format Corralling)

- [ ] **External-volume offline safety tests**: Automated test simulating a watched folder whose `volume_path` disappears verifies all tracks flip to `volume_offline`, **zero** rows are deleted, playlists stay intact, and restoring the directory flips tracks back to `ok`.
- [ ] **Watcher lifecycle tests**: Adding a new audio file, ignoring `._*.mp3` AppleDouble dotfiles, modifying tags externally, moving a file within the same volume (inode preservation), and deleting a file while volume is online (`file_status = 'missing'`).
- [ ] **Format Swap tests**: Deleting `track.wav` (in 2 playlists, rated 80, BPM 128) and adding `track.aiff` in the same folder produces a high-confidence `FormatSwapCandidate`; applying it preserves `id`, `persistent_id`, rating, BPM, and both playlist placements while updating `location`, `format`, and audio properties.
- [ ] **Format corralling UI**: Flagged formats render with warning styling in `TrackTable`, populate the `Flagged Formats` virtual view, trigger pre-export warnings in `ExportView`, and expose batch Reveal in Finder.

### Phase 4 Acceptance Gates (Smart Playlists & Duplicate Finder)

- [ ] **Smart Playlist SQL compiler tests**: Exhaustive unit tests in `raga-lib` covering every field, operator, nested All/Any group, comma-separated genre token matching, playlist membership (`inPlaylist`, `notInAnyManualPlaylist`), sort/limit, and SQL parameter safety.
- [ ] **Rekordbox export materialization test**: Exporting a library containing a Smart Playlist writes its dynamically evaluated track IDs as a standard Rekordbox XML playlist.
- [ ] **Duplicate Finder tests**: Unit tests verifying MP3 vs. AIFF matching within ±3s duration tolerance, non-matching Radio Edit vs. Extended Mix (>3s delta), quality ranking (`aiff > flac > wav > mp3`), and transactional **Merge & Keep Best** preserving playlists, max rating, and BPM.
