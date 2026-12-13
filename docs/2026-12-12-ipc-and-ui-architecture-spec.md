# IPC Contracts, State Sync, UI Architecture & Verification Spec

**Date:** 2026-12-12
**Status:** Revised after Design Review
**Parent Design Doc:** [Raga as a Swinsian Replacement](./2026-12-12-swinsian-replacement-design.md)
**Companion Spec:** [Native Library Store, Watcher & Artwork Tech Spec](./2026-12-12-native-library-store-tech-spec.md)

---

## 1. IPC & Local HTTP Architecture

### 1.1 Split Transport: Main (`ipcRenderer.invoke`) vs. Utility (`window.api.request`)

Today, `packages/raga-app/src/preload.ts` exposes `send(channel, data)` and `waitForResponse(serverChannel, timeoutMs)` using a single `ipcRenderer.once(channel, ...)` listener with no request ID. To eliminate concurrent-call collisions without duplicating protocol code in the Main process:

1. **Main-handled OS calls (`dialog:*`, `shell:*`)**: Use Electron's built-in `ipcRenderer.invoke` / `ipcMain.handle` directly (already request-correlated by Electron). Exposed cleanly on `window.api.invokeMain(channel, payload)`.
2. **Utility-process RPC calls (`window.api.request`)**: Use a thin correlated envelope strictly for **Renderer ↔ Utility Process**:
   - Outgoing message carries `{ requestId: string; payload: TReq }`.
   - Utility process replies on `ServerEventChannel.RPC_RESPONSE` with `{ requestId: string; ok: true; data: TRes } | { requestId: string; ok: false; error: ErrorObject }` (using `serialize-error`).
   - `preload.ts` tracks pending promises in a `Map<requestId, { resolve, reject, timer? }>` and queues requests until `APP_SERVER_READY`, preserving Raga's startup handshake.
3. **Timeout policy**:
   - **Mutating RPCs have NO timeout** (`tracks:updateTags`, `tracks:replaceArtwork`, `library:importSwinsianXml`, `library:exportRekordboxXml`, `watchedFolders:rescan`, `duplicates:merge`, `playlists:*`, etc.)—a timeout would falsely tell the renderer a write failed while SQLite commits in the background. Long mutations emit progress push events instead.
   - **Read RPCs** (`library:loadSnapshot`, `smartPlaylists:preview`, `smartPlaylists:evaluate`, `smartPlaylists:counts`, `tracks:getFormatSwapCandidates`) keep reasonable read timeouts (e.g., 10s).
4. **Renderer reload (`Cmd-R` / HMR) recovery**:
   - If the renderer reloads while the utility process keeps running, the renderer calls `library:loadSnapshot`, captures the returned monotonic `revision`, and discards/resyncs pushes using the revision counter (§2.2).

### 1.2 Complete IPC Channel Catalog (`packages/raga-types`)

#### Utility-Process RPC Channels (`UtilityRpcChannel`)

| Channel                              | Mutates? | Purpose                                                                                                                                                                                                |
| ------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `library:loadSnapshot`               | Read     | Load `{ revision, tracks, playlists, watchedFolders, flaggedFormats, dirtyTagCount }` (all `excluded = 0`)                                                                                             |
| `library:getSwinsianImportPreflight` | Read     | Return counts of Raga-created playlists, smart playlists, and tracks modified since `last_swinsian_import_at`                                                                                          |
| `library:importSwinsianXml`          | Write    | One-way import from `SwinsianLibrary.XML` (`{ filepath, mode: "initial" \| "replace" }`) → WAL-safe backup + import summary + suggested watched folders                                                |
| `library:getExportPreflight`         | Read     | Return track count & flagged-format breakdown for `selectedPlaylistIds`                                                                                                                                |
| `library:exportRekordboxXml`         | Write    | Generate Rekordbox Music.app XML from SQLite (`{ outputFilepath, selectedPlaylistIds }`)                                                                                                               |
| `tracks:updateTags`                  | Write    | Single or batch tag edit (`{ trackIds: number[]; patch: TrackTagPatch }`) → per-track disk+DB write (or `tags_dirty = 1` offline), yields between files, returns `{ revision, updatedTracks, errors }` |
| `tracks:replaceArtwork`              | Write    | Online-only: embed dropped image bytes via `node-taglib-sharp`, resize via bundled FFmpeg, update `artwork_hash`                                                                                       |
| `tracks:removeFromLibrary`           | Write    | Tombstone track(s) (`excluded = 1`) and delete their `playlist_tracks` rows (never deletes disk files)                                                                                                 |
| `tracks:relinkFile`                  | Write    | Manually relink a `missing` track to a chosen file path (`swinsian_location_url = NULL`)                                                                                                               |
| `tracks:getFormatSwapCandidates`     | Read     | Pure, re-derivable query returning current `FormatSwapCandidate[]` pairs                                                                                                                               |
| `tracks:applyFormatSwaps`            | Write    | Apply confirmed `pairs: { oldTrackId, newTrackId }[]` in safe `UNIQUE`-preserving transaction order                                                                                                    |
| `playlists:create`                   | Write    | Create manual playlist, folder, or smart playlist (`origin = 'raga'`)                                                                                                                                  |
| `playlists:update`                   | Write    | Rename, move (`parentId`, `sortOrder`), or update smart rules / allowlisted sort / limit                                                                                                               |
| `playlists:delete`                   | Write    | Delete playlist or folder (cascading child playlists & `playlist_tracks`, never deleting tracks)                                                                                                       |
| `playlists:addTracks`                | Write    | Idempotently append `trackIds: number[]` to a manual playlist (`INSERT OR IGNORE`)                                                                                                                     |
| `playlists:removeTracks`             | Write    | Remove `trackIds: number[]` from a manual playlist (`PRIMARY KEY (playlist_id, track_id)`)                                                                                                             |
| `playlists:reorderTracks`            | Write    | Persist new ordered `trackIds: number[]` for a manual playlist (dense `position = 0..N-1`)                                                                                                             |
| `smartPlaylists:preview`             | Read     | Evaluate a draft `SmartPlaylistRuleGroup` against SQLite → `{ count, sampleTrackIds }`                                                                                                                 |
| `smartPlaylists:evaluate`            | Read     | Evaluate a saved smart playlist → `{ revision, playlistId, trackIds }`                                                                                                                                 |
| `smartPlaylists:counts`              | Read     | Batch-evaluate counts for all smart playlists for sidebar badges → `{ revision, countsByPlaylistId }`                                                                                                  |
| `watchedFolders:add`                 | Write    | Add watched folder, attach `chokidar` v4 if online, trigger initial reconciliation                                                                                                                     |
| `watchedFolders:remove`              | Write    | Close watcher handle and remove folder (optionally tombstoning or keeping its tracks as unwatched)                                                                                                     |
| `watchedFolders:rescan`              | Write    | Flush `tags_dirty` tracks on online volumes, then run full reconciliation scan (including sidecar art refresh)                                                                                         |
| `settings:updateFlaggedFormats`      | Write    | Persist `flagged_formats_json` in `app_meta`                                                                                                                                                           |
| `duplicates:scan`                    | Read     | On-demand scan (`{ mode: "metadata" \| "exactSize" }`) → `DuplicateGroup[]`                                                                                                                            |
| `duplicates:merge`                   | Write    | Merge `{ keepTrackId, dropTrackIds }`, copying playlists via `INSERT OR IGNORE` and tombstoning dropped rows (`excluded = 1`)                                                                          |

#### Main-Process `ipcMain.handle` Channels (`MainInvokeChannel`)

| Channel                  | Purpose                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `dialog:openFolder`      | `dialog.showOpenDialog({ properties: ["openDirectory"] })`                                                            |
| `dialog:openAudioFile`   | `dialog.showOpenDialog({ properties: ["openFile"], filters: [audio] })` for manual Relink                             |
| `dialog:openSwinsianXml` | `dialog.showOpenDialog({ filters: [{ extensions: ["xml"] }] })`                                                       |
| `shell:revealFiles`      | Reveal file(s) in macOS Finder (`shell.showItemInFolder` for 1 file; open parent folder / Finder selection for batch) |

#### Server Push Events (`ServerEventChannel`)

Every library-mutating push carries the utility process's monotonic `revision: number`:

| Channel                       | Payload                                                                                                        | Purpose                                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `libraryTracksUpserted`       | `{ revision: number; tracks: NativeTrack[]; dirtyTagCount: number }`                                           | Watcher ingested new tracks, re-read modified files, flushed dirty tags, or background enrichment filled `artworkHash`/`bitDepth` |
| `libraryTracksRemoved`        | `{ revision: number; trackIds: number[] }`                                                                     | Tracks tombstoned or removed (Format Swap, Remove from Library, Duplicate Merge)                                                  |
| `libraryPlaylistUpdated`      | `{ revision: number; playlist: NativePlaylist }`                                                               | Playlist metadata or manual membership changed                                                                                    |
| `watchedFoldersStatusChanged` | `{ folders: WatchedFolderRuntimeStatus[]; volumeStatusByPath: Record<string, "online" \| "offline"> }`         | Runtime-only online/offline/scanning/unavailable status transitions (zero per-track DB writes)                                    |
| `watcherScanProgress`         | `{ folderId: number; scanned: number; total?: number; phase: "flushing" \| "walking" \| "parsing" \| "done" }` | Non-blocking progress indicator in sidebar footer                                                                                 |
| `tracksTagWriteProgress`      | `{ completed: number; total: number; failed: number }`                                                         | Progress feedback during multi-track batch tag writes                                                                             |
| `formatSwapCandidatesUpdated` | `{ count: number }`                                                                                            | Lightweight hint after reconciliation that `tracks:getFormatSwapCandidates` has pending items                                     |

### 1.3 Always-On Local HTTP Server (`audioFilesServer.ts` — Phase 1b)

Today, `audioFilesServer.ts` starts on demand via `AUDIO_FILES_SERVER_START`, validates a single `audioFilesRootFolder` (`validateRootFolderOrThrow`), serves static files via `sirv`, and handles `POST /convertToMP3` keyed only by `Track ID`. Because artwork and audio are served from this server even when the external SSD is unplugged:

1. **Unconditional startup**: Start `audioFilesServer` automatically at utility process boot—remove the `AUDIO_FILES_SERVER_START` root-folder gate and remove `validateRootFolderOrThrow` from both startup and `GET /ping`.
2. **`GET /audio/:trackId`** (replaces `audioFilesRootFolder`-relative URLs in `useSelectedTrackFileURL`):
   - Look up `track` in SQLite (`excluded = 0`).
   - If not found or `file_status === 'missing'` → return `404`.
   - If the track's volume is currently offline (runtime check) → return `409 Conflict`.
   - **Direct playback** (MP3, WAV, M4A, AAC, FLAC supported by Chromium Web Audio): serve `track.location` via `@tinyhttp/app`'s `res.sendFile(track.location)` (verified in Phase 1b tests to honor HTTP `Range` / `206 Partial Content` for WaveSurfer seeking).
   - **On-the-fly MP3 conversion** (`GET /audio/:trackId?as=mp3`, used by `useSelectedTrackFileURL` for browser-unsupported formats like AIFF): convert via `AudioFileConverter` with the temporary cache keyed by **`${trackId}-${fileMtimeMs}`** (replacing `track-id-${trackId}` so Format Swaps or file edits never serve stale cached audio) and stream the resulting MP3 via `res.sendFile`.
3. **`GET /artwork/:hash`** (`?size=thumb|full`, default `thumb`):
   - Validate `/^[a-f0-9]{32}$/`.
   - Serve `userData/artwork/${size}/${hash}.webp` with `Content-Type: image/webp` and `Cache-Control: public, max-age=31536000, immutable`.

### 1.4 Standalone Web Mode (`packages/raga-web-app/src/webApi.ts`)

- Implement an in-memory `MockLibraryBackend` behind `webApi.request(...)` and `webApi.invokeMain(...)` seeded by `generateMockLibrary()` (updated to produce `NativeTrack` / `NativePlaylist` across MP3, AIFF, FLAC, and WAV with SVG data-URI mock artwork).
- **No parallel JS Smart Playlist evaluator**: In standalone web mode, `smartPlaylists:preview`, `smartPlaylists:evaluate`, and `smartPlaylists:counts` return deterministic fixture subsets—avoiding maintaining two diverging rule engines. Real Smart Playlist evaluation is verified by executing compiled SQL against in-memory SQLite in unit tests.
- Simulated volume offline toggling in web mode flips a single per-folder runtime flag in `watchedFoldersStatusChanged`, mirroring production's runtime-derived offline design.

---

## 2. Domain Models & Server-Authoritative State Sync

### 2.1 Core Native Types (`packages/raga-types/src/models/nativeLibrary.ts`)

Keep `SwinsianLibraryPlist` / `MusicAppLibraryPlist` strictly at the XML import/export boundary. Inside the app, use normalized native models:

```ts
export type AudioFormat = "mp3" | "aiff" | "flac" | "wav" | "m4a" | "aac" | "ogg";
export type TrackFileStatus = "ok" | "missing"; // Volume offline is derived at runtime per folder/volume
export type PlaylistKind = "manual" | "folder" | "smart";
export type PlaylistOrigin = "swinsian" | "raga";

export interface NativeTrack {
  id: number;
  persistentId: string; // 16-char lowercase hex
  location: string; // Verbatim POSIX path
  volumePath: string; // Derived '/Volumes/<Name>' or '/'
  watchedFolderId: number | null;
  fileStatus: TrackFileStatus;
  tagsDirty: boolean; // True when edited offline and awaiting reconnect flush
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
  artworkHash: string | null; // 32-char SHA-256 hex
  dateAdded: string; // ISO-8601
  dateModified: string; // ISO-8601
}

export interface NativePlaylist {
  id: number;
  persistentId: string;
  name: string;
  kind: PlaylistKind;
  origin: PlaylistOrigin;
  parentId: number | null;
  sortOrder: number;
  description: string;
  /** Populated ONLY for manual playlists. Smart playlists are evaluated via smartPlaylists:evaluate. */
  trackIds: number[];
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

### 2.2 Server-Authoritative State Sync with Monotonic `revision`

To avoid fragile rollback races between optimistic mutations and unsolicited watcher deltas:

1. **Server-authoritative by default**: Local SQLite commits + IPC take only a few milliseconds. Mutations wait for the RPC response (which returns the committed delta + new `revision`) and apply it cleanly.
   - The **only** optimistic interaction is **manual drag-reorder** (where immediate visual snap matters); if `playlists:reorderTracks` fails, the renderer simply re-fetches that playlist from SQLite rather than attempting local slice rollback.
2. **Monotonic `revision` counter**:
   - The utility process maintains an in-memory integer `revision` (incremented on every library-mutating transaction).
   - `library:loadSnapshot` returns `revision`, and every mutation response / push delta includes its `revision`.
   - Renderer tracks `lastAppliedRevision`:
     - `delta.revision <= lastAppliedRevision` → drop (already included in snapshot or response).
     - `delta.revision === lastAppliedRevision + 1` → apply delta and advance `lastAppliedRevision`.
     - `delta.revision > lastAppliedRevision + 1` (gap detected) → trigger a clean `library:loadSnapshot` resync.
3. **Smart Playlist evaluation & invalidation**:
   - Snapshots do **not** cache evaluated smart-playlist `trackIds`.
   - When the user selects a smart playlist, the renderer calls `smartPlaylists:evaluate({ playlistId })`.
   - Whenever any library delta advances `lastAppliedRevision`, a debounced effect (150ms) re-calls `smartPlaylists:evaluate` (if a smart playlist is currently selected) and calls `smartPlaylists:counts()` once to refresh all sidebar badge counts.

### 2.3 Zustand Slice Organization (`packages/raga-web-app/src/store/slices/`)

1. **`librarySlice.ts`**:
   - `lastAppliedRevision: number`
   - `tracksById: Record<number, NativeTrack>`
   - `playlistsById: Record<number, NativePlaylist>`
   - `playlistIdsByTrackId: Record<number, number[]>` (maintained incrementally for O(1) Inspector & Unassigned view)
   - `smartPlaylistTrackIdsById: Record<number, number[]>` + `smartPlaylistCountsById: Record<number, number>`
   - `selectedCollectionId: SelectedCollectionId` (defaults to `"virtual:all"`)
   - `flaggedFormats: AudioFormat[]`
   - `dirtyTagCount: number`
2. **`inspectorSlice.ts`**:
   - `isInspectorOpen: boolean` (persisted in localStorage, default `false`, toggled by `⌘I` or clicking Now Playing art)
3. **`watchedFoldersSlice.ts`**:
   - `watchedFolders: WatchedFolderRuntimeStatus[]`
   - `volumeStatusByPath: Record<string, "online" | "offline">` (used by selectors to derive track offline state in O(1))
   - `scanProgressByFolderId: Record<number, WatcherScanProgress>`
   - `formatSwapCandidateCount: number`
4. **`userSettingsSlice.ts`**:
   - `showTrackTableThumbnails: boolean` (persisted in localStorage, default `false`)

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
│ SSD: Offline     │ │  └──────────────────────────┘ │ │  Playlists [x] [+] │
│ 3 pending writes │                                   │                    │
│ 4,812 tracks     │                                   │                    │
└──────────────────┴───────────────────────────────────┴────────────────────┘
```

- Right `TrackInspectorPanel` sits inside `react-resizable-panels` `PanelGroup` (`defaultSize={24}`, `minSize={18}`, `maxSize={35}`), conditionally rendered when `isInspectorOpen` is true.

### 3.2 Album Art in Three Scoped Surfaces

1. **`AudioPlayerNowPlaying` (`audioPlayerNowPlaying.tsx`)**:
   - 36×36px rounded `<img>` loading `http://localhost:${port}/artwork/${selectedTrack.artworkHash}?size=thumb` (`decoding="async"`), neutral icon placeholder when `artworkHash === null`. Clicking toggles `isInspectorOpen`.
2. **`TrackInspectorPanel` (`components/inspector/trackInspectorPanel.tsx`)**:
   - Single track: 200×200px artwork (`?size=full`) wrapped in a dropzone accepting JPG/PNG/WebP. Disabled with tooltip `"Connect external drive to embed artwork"` when the track's volume is offline.
   - Multi-track selection: stacked preview (up to 3 unique hashes) + `"N tracks selected"` badge, batch tag form with `"Mixed"` placeholders for differing fields, per-track progress bar for large saves, and clear per-track error summary if any file write fails.
3. **Optional Small Row Thumbnails (`TrackTable`)**:
   - Toggled via `showTrackTableThumbnails` (default `false`).
   - Custom Glide Data Grid `ArtworkCell` (`kind: "artwork"`, `{ hash: string | null }`, width `36px`, drawing `24×24px` rounded-rect thumbnail).
   - Bounded module-level LRU cache (`MAX_ENTRIES = 500`) mapping `hash → { status, image }`. Cache hit draws synchronously at 60fps; cache miss draws a `--surface-2` placeholder, loads `new Image()`, and calls `dataEditorRef.current?.updateCells(...)` batched via `requestAnimationFrame`.

### 3.3 `TrackTable` Interactions & Phase 2 Day-1 Glide Spike

- **Phase 2 Day-1 Spike (Glide Data Grid Drag-Out vs. Row Reorder)**:
  - `TrackTable` currently renders with `rowMarkers="none"`, whereas Glide's `onRowMoved` typically relies on row markers, and §3.4 also requires dragging rows _out_ of the canvas onto `PlaylistTable` (`isDraggable` / `onDragStart`) alongside multi-row range selection.
  - **Spike goal**: Verify in a quick Phase 2 Day-1 branch whether (a) `onRowMoved` works cleanly with an acceptable marker layout and (b) drag-out + row-reorder + range selection coexist without gesture conflict.
  - **Documented fallback**: If both gestures conflict, keep **drag-out** for Add-to-Playlist and ship **manual playlist reordering** via keyboard shortcuts (`⌥↑` / `⌥↓`) plus context-menu actions (**Move Up**, **Move Down**, **Move to Top**, **Move to Bottom**).
- **Format & Status Indicators**:
  - Flagged formats in the `Type` badge column render with `--semantic-warning` styling.
  - `fileStatus === "missing"` renders a `--semantic-danger` indicator next to the title; runtime-derived offline volume dims the row subtly with an offline tooltip; `tagsDirty === true` shows a subtle pending-sync dot in the Inspector.
- **Expanded `TrackTableActionsDrawer` (`trackTableActionsDrawer.tsx`)**:
  - Alongside existing **Analyze (`⇧A`)**, add concise batch actions when `hasSelection` is true:
    - **Add to Playlist** (searchable Radix `Popover` + `"Create new playlist…"`)
    - **Edit Tags** (opens `TrackInspectorPanel` in batch mode)
    - **Reveal in Finder** (via `shell:revealFiles`)
    - **Remove** (when viewing a manual playlist: removes selected `trackIds` from the current playlist)

### 3.4 `PlaylistTable`, Modals & `ExportView`

- **Virtual Library Views**: Fixed `Library` section above the scrollable `Playlists` tree (`All Tracks`, `Recently Added`, `Unassigned`, `Flagged Formats`, and `Missing Files` when count > 0).
- **Editable Playlist Tree**: `+` menu (`New Playlist`, `New Smart Playlist`, `New Folder`), right-click context menu (`Rename`, `New Playlist Inside`, `Edit Smart Rules`, `Duplicate`, `Delete`), drag-and-drop track drop targets, and folder nesting drag-and-drop.
- **Sidebar Footer**: Runtime SSD status pill (`Online`, `Scanning…`, `Volume offline`, or `Unavailable`), `"N pending tag writes"` indicator when `dirtyTagCount > 0`, `"Format swaps available"` shortcut when `formatSwapCandidateCount > 0`, and quick **Rescan** / **Settings** triggers.
- **Modals**:
  - `WatchedFoldersSettings`: Watched folder list with runtime status, native **Add Folder…**, **Rescan Now**, **Remove**, **Flagged Export Formats** checkboxes, and **Import / Re-import from SwinsianLibrary.XML** (showing the pre-replace Raga-work loss confirmation dialog).
  - `FormatSwapReviewModal`: Populated on demand via `tracks:getFormatSwapCandidates`, showing `Old (format, playlists)` → `New (format, bitrate, sample rate)` with **Apply Selected Swaps**.
  - `SmartPlaylistEditorModal`: All/Any/nested rule builder, invalid/deleted playlist warning highlight, allowlisted sort/limit controls, debounced live `"Matches X tracks"` preview.
  - `DuplicateFinderModal`: Mode toggle (`Metadata + Duration` vs. `Exact Size + Duration`), side-by-side format/bitrate/rating/playlist comparison, **Keep Best & Merge** (tombstoning dropped rows), and optional **Reveal Dropped Files in Finder**.
- **`ExportView` (`views/export/`)**: Source column displays active native library stats; Transform column selects manual + smart playlists (with pre-export flagged-format warning banner); Target column writes standalone Rekordbox Music.app XML atomically.

---

## 4. Verification, Testing & Rollout Plan (Mission Acceptance Criteria)

Every phase must pass `yarn check-types && yarn check-lint && yarn check-format && yarn test` (note: `raga-lib` runs `node --test` on compiled output, `raga-web-app` runs Vitest, and Phase 1a adds a test target to `raga-app`).

### Phase 1a Acceptance Gates (Store, Importer, Exporter & Parity — No UI)

- [ ] **`raga-app` test target & Day-1 SQLite gate**: `packages/raga-app` has a working `test` script wired into Nx `yarn test`; `node:sqlite` (or fallback `better-sqlite3` behind `DatabaseAdapter`) verified in both `yarn test` and `yarn dev:electron` utility process.
- [ ] **Golden-file Rekordbox parity test**: Given a real-world fixture `SwinsianLibrary.XML` (including Track IDs whose hex contains `a–f`, decomposed accented HFS+ filenames, nested playlist folders, and duplicate track entries inside a playlist), `importSwinsianXml(xml) → exportRekordboxXml()` serializes **byte-identically** to legacy `convertSwinsianToItunesXmlLibrary(xml)` apart from an explicit allowlist (export root `Date` and reported deduped playlist entries).
- [ ] **WAL-safe backup test**: Running `VACUUM INTO` backup with uncommitted WAL frames creates a self-contained DB file; test **opens the backup DB and asserts exact track and playlist row counts**, and verifies retention prunes beyond 5 backups.
- [ ] **Replace re-import preflight & scoping test**: Replacing a populated DB reports exact counts of Raga-created playlists, smart playlists, and edited tracks; clears `tracks`/`playlists`/`playlist_tracks`; and **preserves** `watched_folders` and `app_meta`.

### Phase 1b Acceptance Gates (RPC, Always-On Audio Server & Renderer Swap)

- [ ] **Correlated RPC & revision sync tests**: Concurrent `window.api.request()` calls resolve independently without cross-talk; mutating RPCs have no timeout; renderer drops deltas `<= lastAppliedRevision` and triggers `library:loadSnapshot` on a revision gap (including simulated renderer reload).
- [ ] **Always-on audio server & playback tests**: `audioFilesServer` boots unconditionally without any root folder; `GET /audio/:trackId` honors HTTP `Range` (`206 Partial Content`), returns `404` for `missing` and `409` for offline tracks; `GET /audio/:trackId?as=mp3` converts AIFF and keys cache by `${trackId}-${fileMtimeMs}`.
- [ ] **Renderer & standalone web mode**: `raga-web-app` renders from `NativeTrack`/`NativePlaylist`; `yarn dev:web` works end-to-end with the mock backend and zero console errors.

### Phase 2 Acceptance Gates (Playlist CRUD, Inspector, Offline Tags & Album Art)

- [ ] **Phase 2 Day-1 Glide spike resolved**: Drag-out + row-reorder compatibility verified (or documented keyboard/context-menu reorder fallback implemented cleanly).
- [ ] **Playlist CRUD tests**: Creating/renaming/nesting/deleting playlists and folders, idempotent `INSERT OR IGNORE` adds (`PRIMARY KEY (playlist_id, track_id)`), removes by `trackId`, and dense `position` reordering.
- [ ] **Per-track batch tag writes & offline `tags_dirty` flush tests**:
  - Fixture MP3, AIFF, FLAC, and WAV tests verify per-track write semantics (disk failure leaves that track unchanged in both disk and DB without rolling back other tracks), FLAC Vorbis rating mirroring, WAV DB-only rating, and event-loop yielding.
  - **Offline tag edit test**: Edit a track's title while its watched folder is offline (`tags_dirty = 1`), bring the folder back online, trigger reconnect flush + reconciliation, and assert disk tag and DB agree and `tags_dirty === 0`.
- [ ] **Artwork pipeline & guarded sidecar tests**: Bundled macOS FFmpeg produces 64px and 512px WebP cached under 32-char SHA-256 hash; `/artwork/:hash` validates regex and caches immutably; **flat-folder sidecar test** verifies a folder with unrelated tracks (different albums) plus `cover.jpg` assigns `artwork_hash = null` to all of them, whereas a single-album folder inherits `cover.jpg`.
- [ ] **UI verification**: Now Playing 36px thumbnail, collapsible Track Inspector (`⌘I`) in single + `"Mixed"` batch mode (with offline artwork replacement disabled), optional TrackTable 24px row thumbnail toggle, and expanded `TrackTableActionsDrawer`.

### Phase 3 Acceptance Gates (External-SSD Watcher & Format Corralling)

- [ ] **Tombstone non-reingest test**: Call `tracks:removeFromLibrary` on a track inside a watched folder, run `reconcile()`, assert the track stays `excluded = 1` and does **not** reappear.
- [ ] **Re-read source-of-truth test**: Import a rated track whose audio file has no embedded rating tag, touch the file's `mtime`, run `reconcile()`, and assert `rating` and `play_count` are unchanged.
- [ ] **External-volume offline safety tests**:
  - Unmounted `/Volumes/<name>` flips folder runtime status to `offline` with **zero** `tracks` rows modified and **zero** tracks deleted; remounting restores `online`.
  - Ghost `/Volumes/<name>` directory on boot disk (`st_dev === stat("/").dev`) is treated as `offline`.
  - Mass-missing circuit breaker (>50% of `>= 20` tracks vanishing in one pass) aborts the pass and marks folder `unavailable`.
- [ ] **HFS+ rename & Format Swap tests**:
  - Moving/renaming a file within the same watched folder updates `location` & `location_key` automatically via `file_ino` + `file_size`, clearing `swinsian_location_url`.
  - Removing `track.wav` (in 2 playlists, rating 80, BPM 128) and adding `track.aiff` in the same folder surfaces a candidate from re-derivable `tracks:getFormatSwapCandidates`; applying it succeeds without violating `UNIQUE(location_key)`, deletes the duplicate row, and preserves `id`, `persistent_id`, rating, BPM, and both playlist entries.

### Phase 4 Acceptance Gates (Smart Playlists & Duplicate Finder)

- [ ] **Smart Playlist SQL compiler tests (against real in-memory SQLite)**: Execute compiled SQL against populated in-memory SQLite covering all fields/operators, nested All/Any groups, `LIKE` wildcard escaping (`%`, `_`, `\`), accented/Unicode text matching via `norm_*`, canonical `norm_genre` token matching, allowlisted `ORDER BY`, deleted-playlist references (`0 = 1` / `1 = 1`), and `excluded = 0` filtering.
- [ ] **Rekordbox smart-playlist materialization test**: Exporting a library with a Smart Playlist writes its dynamically evaluated track IDs as a standard Rekordbox XML playlist.
- [ ] **Duplicate Finder & tombstone merge test**: Detects MP3 vs. AIFF within ±3s duration (while keeping 3:30 Radio Edit and 7:15 Extended Mix separate), ranks `aiff > flac > wav > mp3`, merges playlists via `INSERT OR IGNORE`, tombstones dropped rows (`excluded = 1`), and asserts a subsequent `reconcile()` does **not** re-ingest the dropped file.
