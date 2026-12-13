# IPC Contracts, State Sync, UI Architecture & Verification Spec

**Date:** 2026-12-12
**Status:** Ready for Implementation (Final Spec Revision)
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
4. **Renderer reload (`Cmd-R` / HMR) & utility restart recovery**:
   - If the renderer reloads while the utility process keeps running, the renderer calls `library:loadSnapshot`, captures `{ epoch, revision }`, and filters pushes using the revision protocol (§2.2). If the utility process restarts with a new `epoch`, the first push with a mismatched `epoch` triggers a fresh `library:loadSnapshot`.

### 1.2 Complete IPC Channel Catalog (`packages/raga-types`)

#### Utility-Process RPC Channels (`UtilityRpcChannel`)

> **Single delivery path rule**: Mutating RPCs return operation results/errors (e.g. created ID, per-track error list, import/export summary) and **never** library state to merge—library state updates arrive exclusively through revisioned server pushes (§2.2).

| Channel                              | Mutates? | Purpose                                                                                                                                                                                                     |
| ------------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `library:loadSnapshot`               | Read     | Load `{ epoch, revision, tracks, excludedTracksCount, playlists, watchedFolders, volumeStatusByPath, flaggedFormats, dirtyTagCount }` (all `excluded = 0`)                                                  |
| `library:getSwinsianImportPreflight` | Read     | Return counts of Raga-created playlists, smart playlists, and tracks modified since `last_swinsian_import_at`                                                                                               |
| `library:importSwinsianXml`          | Write    | One-way import from `SwinsianLibrary.XML` (`{ filepath, mode: "initial" \| "replace" }`) → WAL-safe backup + import summary + suggested watched folders                                                     |
| `library:getExportPreflight`         | Read     | Return track count & flagged-format breakdown for `selectedPlaylistIds`                                                                                                                                     |
| `library:exportRekordboxXml`         | Write    | Generate Rekordbox Music.app XML from SQLite (`{ outputFilepath, selectedPlaylistIds }`)                                                                                                                    |
| `tracks:updateTags`                  | Write    | Single or batch tag edit (`{ trackIds: number[]; patch: TrackTagPatch }`) → per-track write (full tag set if row is already dirty; `tags_dirty = 1` if offline), yields between files, returns `{ errors }` |
| `tracks:replaceArtwork`              | Write    | Online-only: embed dropped image bytes via `node-taglib-sharp`, resize via bundled `darwin-arm64` FFmpeg, update `artwork_hash` & `artwork_source = 'embedded'`                                             |
| `tracks:removeFromLibrary`           | Write    | Tombstone track(s) (`excluded = 1`) and delete their `playlist_tracks` rows (never deletes disk files)                                                                                                      |
| `tracks:listRemoved`                 | Read     | Return tombstoned tracks (`excluded = 1`) for the `Removed` virtual view                                                                                                                                    |
| `tracks:restoreToLibrary`            | Write    | Un-exclude tombstoned track(s) (`excluded = 0`), restoring them to `All Tracks` / `Unassigned` (playlist memberships are not restored)                                                                      |
| `tracks:relinkFile`                  | Write    | Manually relink a `missing` track to a chosen file path (`swinsian_location_url = NULL`) and immediately flush `tags_dirty` if set                                                                          |
| `tracks:getFormatSwapCandidates`     | Read     | Pure, re-derivable query returning current `FormatSwapCandidate[]` pairs                                                                                                                                    |
| `tracks:applyFormatSwaps`            | Write    | Apply confirmed `pairs: { oldTrackId, newTrackId }[]` in safe `UNIQUE`-preserving order, setting `tags_dirty = 1` and immediately flushing Raga tags into the new file                                      |
| `playlists:create`                   | Write    | Create manual playlist, folder, or smart playlist (`origin = 'raga'`) → returns `{ playlistId }`                                                                                                            |
| `playlists:update`                   | Write    | Rename, move (`parentId`, `sortOrder`), or update smart rules / allowlisted sort / limit                                                                                                                    |
| `playlists:delete`                   | Write    | Delete playlist or folder (cascading child playlists & `playlist_tracks`, never deleting tracks)                                                                                                            |
| `playlists:addTracks`                | Write    | Idempotently append `trackIds: number[]` to a manual playlist (`INSERT OR IGNORE`)                                                                                                                          |
| `playlists:removeTracks`             | Write    | Remove `trackIds: number[]` from a manual playlist (`PRIMARY KEY (playlist_id, track_id)`)                                                                                                                  |
| `playlists:reorderTracks`            | Write    | Persist new ordered `trackIds: number[]` (dense `position = 0..N-1`); **validates input is an exact permutation of current membership** (returns `PLAYLIST_MEMBERSHIP_CHANGED` on mismatch)                 |
| `smartPlaylists:preview`             | Read     | Evaluate a draft `SmartPlaylistRuleGroup` against SQLite → `{ count, sampleTrackIds }`                                                                                                                      |
| `smartPlaylists:evaluate`            | Read     | Evaluate a saved smart playlist → `{ epoch, revision, playlistId, trackIds }`                                                                                                                               |
| `smartPlaylists:counts`              | Read     | Batch-evaluate counts for all smart playlists for sidebar badges → `{ epoch, revision, countsByPlaylistId }`                                                                                                |
| `watchedFolders:add`                 | Write    | Add watched folder, attach recursive `fs.watch` if online, trigger initial reconciliation                                                                                                                   |
| `watchedFolders:remove`              | Write    | Close `fs.watch` handle and remove folder (optionally tombstoning or keeping its tracks as unwatched)                                                                                                       |
| `watchedFolders:rescan`              | Write    | Flush `tags_dirty` tracks on online volumes, then run full reconciliation scan (`{ folderId?: number; bypassCircuitBreaker?: boolean }`) including sidecar art refresh                                      |
| `settings:updateFlaggedFormats`      | Write    | Persist `flagged_formats_json` in `app_meta`                                                                                                                                                                |
| `duplicates:scan`                    | Read     | On-demand scan (`{ mode: "metadata" \| "exactSize" }`) → `DuplicateGroup[]`                                                                                                                                 |
| `duplicates:merge`                   | Write    | Merge `{ keepTrackId, dropTrackIds }`, copying playlists via `INSERT OR IGNORE` and tombstoning dropped rows (`excluded = 1`)                                                                               |

#### Main-Process `ipcMain.handle` Channels (`MainInvokeChannel`)

| Channel                  | Purpose                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `dialog:openFolder`      | `dialog.showOpenDialog({ properties: ["openDirectory"] })`                                                            |
| `dialog:openAudioFile`   | `dialog.showOpenDialog({ properties: ["openFile"], filters: [audio] })` for manual Relink                             |
| `dialog:openSwinsianXml` | `dialog.showOpenDialog({ filters: [{ extensions: ["xml"] }] })`                                                       |
| `shell:revealFiles`      | Reveal file(s) in macOS Finder (`shell.showItemInFolder` for 1 file; open parent folder / Finder selection for batch) |

#### Server Push Events (`ServerEventChannel`)

Every library-mutating push carries `{ epoch: string; revision: number }` (exactly one push per revision increment):

| Channel                       | Payload                                                                                                          | Purpose                                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `libraryTracksUpserted`       | `{ epoch: string; revision: number; tracks: NativeTrack[]; dirtyTagCount: number; excludedTracksCount: number }` | Watcher ingested/re-read/moved tracks, tag edits committed/flushed, tracks restored, or artwork updated                    |
| `libraryTracksRemoved`        | `{ epoch: string; revision: number; trackIds: number[]; excludedTracksCount: number }`                           | Tracks tombstoned or removed (Format Swap, Remove from Library, Duplicate Merge)                                           |
| `libraryPlaylistUpdated`      | `{ epoch: string; revision: number; playlist: NativePlaylist }`                                                  | Playlist created, renamed, moved, rules changed, or manual track membership/order updated                                  |
| `libraryPlaylistsDeleted`     | `{ epoch: string; revision: number; playlistIds: number[] }`                                                     | Playlist(s) or folder(s) deleted (including cascaded descendants)                                                          |
| `volumeStatusChanged`         | `{ volumeStatusByPath: Record<string, "online" \| "offline"> }`                                                  | **Phase 1b** `volumeStatus` runtime mount/unmount transitions (keyed by volume path; works even with zero watched folders) |
| `watchedFoldersStatusChanged` | `{ folders: WatchedFolderRuntimeStatus[] }`                                                                      | **Phase 3** per-folder runtime status (`online`, `offline`, `scanning`, `unavailable`) layered on `volumeStatus`           |
| `watcherScanProgress`         | `{ folderId: number; scanned: number; total?: number; phase: "flushing" \| "walking" \| "parsing" \| "done" }`   | Non-blocking progress indicator in sidebar footer                                                                          |
| `tracksTagWriteProgress`      | `{ completed: number; total: number; failed: number }`                                                           | Progress feedback during multi-track batch tag writes                                                                      |
| `formatSwapCandidatesUpdated` | `{ count: number }`                                                                                              | Lightweight hint after reconciliation that `tracks:getFormatSwapCandidates` has pending items                              |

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
  artworkSource: "embedded" | "sidecar" | null;
  dateAdded: string; // ISO-8601
  dateModified: string; // ISO-8601
}

export interface NativePlaylist {
  id: number;
  persistentId: string; // Preserved verbatim from Swinsian; 16-char lowercase hex for Raga playlists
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
  | "virtual:missing"
  | "virtual:removed";

export type SelectedCollectionId = VirtualViewId | `playlist:${number}`;
```

### 2.2 Server-Authoritative State Sync with `epoch` & Monotonic `revision`

To avoid fragile rollback races, double-delivery bugs, and gap-triggered resync storms:

1. **Single delivery path (pushes only)**:
   - Server pushes (`libraryTracksUpserted`, `libraryTracksRemoved`, `libraryPlaylistUpdated`, `libraryPlaylistsDeleted`) are the **ONLY** path that mutates `librarySlice`.
   - RPC responses return operation results/errors (created ID, per-track errors, import/export summary) and never library state to merge—the renderer's own edits flow through the exact same push channel as background watcher changes.
   - The **only** optimistic UI interaction is **manual drag-reorder** (for immediate visual snap); if `playlists:reorderTracks` fails (including `PLAYLIST_MEMBERSHIP_CHANGED`), the renderer simply re-fetches that playlist from SQLite rather than rolling back local slice keys.
2. **Exactly one push message per revision increment**:
   - The utility process generates a per-boot UUID `epoch` at startup and maintains an in-memory integer `revision` starting at `0`.
   - `revision` increments **once per committed transaction**, and every increment emits **exactly one push delta** carrying `{ epoch, revision }`.
   - For multi-track `tracks:updateTags`, each successfully saved track commits its DB row, increments `revision` once, and emits one `libraryTracksUpserted` push—so a 300-track batch streams cleanly row-by-row with **zero** revision gaps.
3. **Renderer cursor & recovery (never persisted)**:
   - `serverEpoch: string | null` and `lastAppliedRevision: number` live in **non-persisted** Zustand state (explicitly excluded from `appStore`'s `persist` `partialize` whitelist so a stale persisted value can never drop deltas after reload).
   - On every incoming push delta:
     - `delta.epoch !== serverEpoch` → utility process restarted; trigger `library:loadSnapshot` resync.
     - `delta.revision <= lastAppliedRevision` → drop (already captured in snapshot).
     - `delta.revision === lastAppliedRevision + 1` → apply delta and set `lastAppliedRevision = delta.revision`.
     - `delta.revision > lastAppliedRevision + 1` → gap detected; trigger `library:loadSnapshot` resync.
4. **Smart Playlist evaluation & invalidation**:
   - Snapshots do **not** cache evaluated smart-playlist `trackIds`.
   - Selecting a smart playlist calls `smartPlaylists:evaluate({ playlistId })`.
   - Whenever any library delta advances `lastAppliedRevision`, a debounced effect (150ms) re-calls `smartPlaylists:evaluate` (if a smart playlist is currently selected) and calls `smartPlaylists:counts()` once to refresh all sidebar badge counts.

### 2.3 Zustand Slice Organization (`packages/raga-web-app/src/store/slices/`)

1. **`librarySlice.ts`**:
   - `serverEpoch: string | null` (non-persisted)
   - `lastAppliedRevision: number` (non-persisted)
   - `tracksById: Record<number, NativeTrack>`
   - `excludedTracksCount: number`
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

- **Virtual Library Views**: Fixed `Library` section above the scrollable `Playlists` tree (`All Tracks`, `Recently Added`, `Unassigned`, `Flagged Formats`, `Missing Files` when count > 0, and `Removed` when `excludedTracksCount > 0` offering a **Restore to Library** action).
- **Editable Playlist Tree**: `+` menu (`New Playlist`, `New Smart Playlist`, `New Folder`), right-click context menu (`Rename`, `New Playlist Inside`, `Edit Smart Rules`, `Duplicate`, `Delete`), drag-and-drop track drop targets, and folder nesting drag-and-drop.
- **Sidebar Footer**: Runtime SSD status pill (`Online`, `Scanning…`, `Volume offline`, or `Unavailable` with a **"These files are gone — mark them missing"** override action), `"N pending tag writes"` indicator when `dirtyTagCount > 0`, `"Format swaps available"` shortcut when `formatSwapCandidateCount > 0`, and quick **Rescan** / **Settings** triggers.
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
- [ ] **Parsed-plist Rekordbox parity & encoder round-trip test (synthetic fixture)**: Commit a small synthetic fixture `SwinsianLibrary.XML` (~20 tracks, never a real library since this repo is public) containing decomposed NFD accented characters, `&` and `#` in paths, a Persistent ID whose hex contains `a–f` and a value exceeding `2^53`, nested playlist folders, and a repeated `Track ID` within a playlist. Assert:
  1. Parsed output of `importSwinsianXml(xml) → exportRekordboxXml()` matches legacy `convertSwinsianToItunesXmlLibrary(xml)` on exact per-track identity fields (`Track ID`, `Persistent ID`, `Location`, `Kind`, `Artwork Count: 1`), every carried metadata field listed in Tech Spec §3.2, and every user playlist's `Playlist Persistent ID`, `Name`, `Parent Persistent ID`, and deduplicated ordered `Track ID` list.
  2. **Encoder round-trip**: `toMusicAppFileUrl(fileURLToPath(url)) === url` holds for every `Location` in the fixture.
- [ ] **WAL-safe backup test**: Running `VACUUM INTO` backup with uncommitted WAL frames creates a self-contained DB file; test **opens the backup DB and asserts exact track and playlist row counts**, and verifies retention prunes beyond 5 backups.
- [ ] **Replace re-import preflight & scoping test**: Replacing a populated DB reports exact counts of Raga-created playlists, smart playlists, and edited tracks; clears `tracks`/`playlists`/`playlist_tracks`; and **preserves** `watched_folders` and `app_meta`.

### Phase 1b Acceptance Gates (RPC, `volumeStatus`, Always-On Audio Server & Renderer Swap)

- [ ] **Correlated RPC & push-only revision sync tests**:
  - Concurrent `window.api.request()` calls resolve independently without cross-talk; mutating RPCs have no timeout.
  - Every committed transaction increments `revision` once and emits exactly one push delta carrying `{ epoch, revision }`; batch operations emit zero revision gaps.
  - Renderer drops deltas `<= lastAppliedRevision`, triggers `library:loadSnapshot` on a revision gap or `epoch` mismatch (simulated utility restart or renderer reload), and `lastAppliedRevision`/`serverEpoch` are excluded from persisted localStorage state.
- [ ] **`volumeStatus` & always-on audio server tests**:
  - `volumeStatus` resolves `/Volumes/<Name>`, checks mount status via `statSync(volumePath).dev !== statSync(path.dirname(volumePath)).dev`, and emits `volumeStatusChanged` keyed by `volumePath` even with zero watched folders configured.
  - `audioFilesServer` boots unconditionally without any root folder; `GET /audio/:trackId` honors HTTP `Range` (`206 Partial Content`), returns `404` for `missing` and `409` for offline tracks; `GET /audio/:trackId?as=mp3` converts AIFF and keys cache by `${trackId}-${fileMtimeMs}`.
- [ ] **Renderer & standalone web mode**: `raga-web-app` renders from `NativeTrack`/`NativePlaylist`; `yarn dev:web` works end-to-end with the mock backend and zero console errors.

### Phase 2 Acceptance Gates (Playlist CRUD, Inspector, Offline Tags & Album Art)

- [ ] **Phase 2 Day-1 Glide spike resolved**: Drag-out + row-reorder compatibility verified (or documented keyboard/context-menu reorder fallback implemented cleanly).
- [ ] **Playlist CRUD & permutation-validation tests**: Creating/renaming/nesting/deleting playlists and folders, idempotent `INSERT OR IGNORE` adds (`PRIMARY KEY (playlist_id, track_id)`), removes by `trackId`, dense `position` reordering, and `playlists:reorderTracks` rejecting non-permutation inputs with `PLAYLIST_MEMBERSHIP_CHANGED`.
- [ ] **Remove & restore tombstone tests**: `tracks:removeFromLibrary` sets `excluded = 1` and clears playlist memberships; `tracks:listRemoved` surfaces the track in the `Removed` view; `tracks:restoreToLibrary` restores `excluded = 0`.
- [ ] **Per-track batch tag writes & offline `tags_dirty` flush tests**:
  - Fixture MP3, AIFF, FLAC, and WAV tests verify per-track write semantics (disk failure leaves that track unchanged in both disk and DB without rolling back other tracks), FLAC Vorbis rating mirroring, WAV DB-only rating, event-loop yielding, and writing the **full editable tag set** when editing an already-dirty row online.
  - **Offline tag edit test (no Phase 3 reconciliation required)**: Edit a track's title while its volume is offline (`tags_dirty = 1`), trigger `volumeStatus` `offline → online` reconnect flush, and assert disk tag and DB agree and `tags_dirty === 0`.
- [ ] **Artwork pipeline & directory-level sidecar tests**: Bundled `darwin-arm64` FFmpeg produces 64px and 512px WebP cached under 32-char SHA-256 hash; `/artwork/:hash` validates regex and caches immutably; **flat-folder sidecar ingest-order test** ingests 1 track next to `cover.jpg` and then a 2nd track with a different album in the same directory, asserting **both** end with `artwork_hash === null` (while a single-album directory assigns `artwork_source = 'sidecar'`).
- [ ] **UI verification**: Now Playing 36px thumbnail, collapsible Track Inspector (`⌘I`) in single + `"Mixed"` batch mode (with offline artwork replacement disabled), optional TrackTable 24px row thumbnail toggle, and expanded `TrackTableActionsDrawer`.

### Phase 3 Acceptance Gates (External-SSD Watcher & Format Corralling)

- [ ] **Tombstone non-reingest & moved-tombstone tests**: Call `tracks:removeFromLibrary` on a track inside a watched folder, run `reconcileScope()`, assert it stays `excluded = 1` and does not reappear; rename/move that removed file within the same volume, re-run `reconcileScope()`, assert the tombstoned row updates its path and is still **not** re-ingested.
- [ ] **Re-read source-of-truth & decimal BPM tests**: Import a rated track with decimal BPM (`127.6`) whose file has no rating tag and rounded BPM (`128`), touch the file's `mtime`, run `reconcileScope()`, and assert `rating`, `play_count`, and decimal `bpm` (`127.6`) are all unchanged.
- [ ] **External-volume offline safety & circuit-breaker tests**:
  - Unmounted `/Volumes/<name>` flips runtime status to `offline` with **zero** `tracks` rows modified and **zero** tracks deleted; remounting restores `online`.
  - Ghost `/Volumes/<name>` directory (`statSync(volumePath).dev === statSync(path.dirname(volumePath)).dev`) is treated as `offline`.
  - Mass-missing circuit breaker (`> 50%` of `>= 20` tracks vanishing in one pass) aborts the pass and marks folder `unavailable`; calling `watchedFolders:rescan({ folderId, bypassCircuitBreaker: true })` marks them `missing` non-destructively.
- [ ] **Volume-scoped HFS+ rename, post-reconcile flush & Format Swap tests**:
  - Moving a file between two watched folders on the same volume updates `location`, `location_key`, and `watched_folder_id` via `volume_path + file_ino + file_size` (and flushes `tags_dirty = 1` if the track was edited while offline!).
  - Removing `track.wav` (in 2 playlists, rating 80, BPM 128) and adding `track.aiff` in the same folder surfaces a candidate from re-derivable `tracks:getFormatSwapCandidates` (while medium-confidence ignores older pre-existing MP3 copies); applying it succeeds without violating `UNIQUE(location_key)`, deletes the duplicate row, preserves `id`, `persistent_id`, rating, BPM, and both playlist entries, and flushes Raga's tags into `track.aiff`.

### Phase 4 Acceptance Gates (Smart Playlists & Duplicate Finder)

- [ ] **Smart Playlist SQL compiler tests (against real in-memory SQLite)**: Execute compiled SQL against populated in-memory SQLite covering all fields/operators, nested All/Any groups, `LIKE` wildcard escaping (`%`, `_`, `\`), accented/Unicode text matching via `norm_*`, canonical `norm_genre` token matching, allowlisted `ORDER BY`, deleted-playlist references (`0 = 1` / `1 = 1`), and `excluded = 0` filtering.
- [ ] **Rekordbox smart-playlist materialization test**: Exporting a library with a Smart Playlist writes its dynamically evaluated track IDs as a standard Rekordbox XML playlist.
- [ ] **Duplicate Finder & tombstone merge test**: Detects MP3 vs. AIFF within ±3s duration (while keeping 3:30 Radio Edit and 7:15 Extended Mix separate), ranks `aiff > flac > wav > mp3`, merges playlists via `INSERT OR IGNORE`, tombstones dropped rows (`excluded = 1`), and asserts a subsequent `reconcileScope()` does **not** re-ingest the dropped file.
