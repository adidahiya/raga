# Raga Discovery & macOS Apple Music Interop — Design & Technical Spec

**Date:** 2026-12-13
**Status:** Draft Ready for Review (Queued Post-Swinsian Stack — PRs #490–#494)
**Prerequisite Specs:**

- [Raga as a Swinsian Replacement — Product Design Doc & Roadmap](./2026-12-12-swinsian-replacement-design.md)
- [Native Library Store, Watcher & Artwork Tech Spec](./2026-12-12-native-library-store-tech-spec.md)
- [IPC, State Sync & UI Architecture Spec](./2026-12-12-ipc-and-ui-architecture-spec.md)

---

## 1. Executive Summary

Once the Swinsian replacement stack (PRs #490–#494) lands, Raga owns local library ingestion, playlists, metadata editing, and Rekordbox XML export directly from `raga.db` and watched external-SSD folders. That solves the **post-download** workflow, but the **pre-acquisition** workflow is still manual:

1. Discover and favorite tracks casually in Apple Music (mostly on iPhone).
2. Manually transcribe wanted cloud tracks into a local inbox/list on macOS.
3. Hunt down lossless/DJ-ready files via **Bandcamp** or **Soulseek (Nicotine+)**.
4. Drop downloaded files into watched SSD folders, let Raga ingest them, and manually cross them off the inbox.

This spec introduces **Discovery**, a distinct top-level workspace (`Tracks | Discovery | Export`) that turns that loop into a semi-automated acquisition pipeline:

- **Capture:** Gently auto-syncs favorited/curated tracks from one or more local macOS `Music.app` playlists (defaulting to **Favorite Songs**, with a playlist picker for lists like `"Favorites - to download"` or future crate playlists), plus manual quick-add.
- **Hunt:** Provides 1-click **Bandcamp** search, smart-cleaned **Copy for Nicotine+** Soulseek queries, **Play in Music** previews, inline notes, and tombstoned dismissal.
- **Fulfill:** Reuses Raga's Phase 3 folder watcher and Phase 4 text normalization to surface a non-blocking **Ready to Confirm** review strip whenever newly ingested SSD files match open Discovery items, with batch **Confirm All** and per-row rejection.

### Mental Model: Discovery vs. Unassigned

| Surface                  | Lifecycle Stage  | What Lives Here                                                                  |
| ------------------------ | ---------------- | -------------------------------------------------------------------------------- |
| **Discovery** (new tab)  | Pre-acquisition  | Unowned tracks you want to acquire (Apple Music cloud favorites, manual entries) |
| **Unassigned** (Library) | Post-acquisition | Real audio files already ingested from your SSD that aren't in a DJ playlist yet |

Discovery items **never** live inside the `tracks` table. They cannot leak into Rekordbox XML exports, `All Tracks`, `Missing Files`, `Format Swaps`, `Smart Playlists`, or `Duplicate Finder`, and they survive Swinsian trial "Replace" re-imports untouched.

---

## 2. Verified macOS `Music.app` Mechanics

Findings verified directly against the target machine (**macOS 26.5.2, Apple Silicon, Music.app 1.6.5**, 44,054-track library, `/System/Applications/Music.app/Contents/Resources/com.apple.Music.sdef`):

1. **Scripting property names:**
   - Track favorite state is `favorited : boolean` (`loved` no longer exists in the Music.app dictionary).
   - Every track and playlist inherits `persistent ID : text` (stable hexadecimal ID that does not change over time).
   - Available track properties: `name`, `artist`, `album`, `album artist`, `genre`, `year`, `release date`, `duration` (seconds, float), `date added`, `cloud status` (`subscription`, `matched`, `purchased`, `uploaded`, `error`, `prerelease`, `removed`, `no longer available`, `not uploaded`, `duplicate`, `ineligible`, `unknown`), `media kind` (`song`, `music video`, `movie`, `TV show`, `unknown`), `rating` (0–100), `rating kind` (`user` vs `computed`), and `artwork` (`raw data`, `format`, `downloaded`).
   - Built-in playback commands: `play` and `reveal` both accept a track specifier.
2. **Playlist query performance (14× speedup):**
   - `special kind` (`eSpK`) has only `none`, `folder`, `Genius`, `Library`, `Music`, and `Purchased Music` — **no** `Favorite Songs` enum value.
   - Batch-reading properties from the named `"Favorite Songs"` playlist (904 tracks) took **204 ms**.
   - Querying `libraryPlaylists[0].tracks.whose({ favorited: true })` (895 tracks across 44,054 library tracks) took **2,932 ms**.
   - **Decision:** Always read from configured playlists via batched JXA specifier property reads (~200 ms), never full-library `whose(...)` scans.
3. **Playlist ordering & Day-1 baseline:**
   - `"Favorite Songs"` track order reflects the user's current Music.app sort view (e.g., alphabetical by artist), **not** chronological recency.
   - `dateAdded` on newly favorited streaming songs reflects when the track entered the library, but favoriting an older library track keeps its historical `dateAdded`.
   - **Decision:** Sort by `dateAdded DESC`, seed the first sync with a **30-day cutoff** (default, adjustable) while recording all older playlist tracks as `baseline_skipped` by `persistent ID`. On every subsequent sync, any `persistent ID` not previously seen enters `to_acquire` regardless of its `dateAdded`—so favoriting an older library track tomorrow is never missed, while Day 1 never floods the queue with ~900 historical tracks.
4. **Real-world title shapes observed:**
   - `Maurizio` — `M04A (Full 12" Length)`
   - `Francis Harris` — `You Can Always Leave (Curtains) [feat. Gry Bagøien] [DJ Sprinkles Remix]`
   - `Dizzy Gillespie` — `Tin Tin Deo` (casual non-DJ listening → confirms fast batch Dismiss is essential)

---

## 3. Product Scope & Guiding Constraints

### In Scope (v1)

- **Top-level Discovery workspace** (`Tracks | Discovery | Export`) visually distinct from `LibraryView` (no WaveSurfer player, no local-file Track Inspector).
- **Configurable macOS Music.app playlist sources:** Defaulting to `"Favorite Songs"`, with a playlist picker in Discovery Settings so any Music.app playlist (e.g. `"Favorites - to download"`, future `"DJ Crate"`) can be enabled/disabled.
- **Gentle background auto-sync + Sync Now:** Auto-syncs at most once every **6 hours** (configurable) on app boot / window focus, **only** when `Music.app` is already running (never force-launches `Music.app`). Explicit **Sync Now** triggers an immediate sync.
- **Day-1 cutoff + baseline diffing:** Defaults to **Last 30 days** (`7` / `30` / `90` days / `From today` / `All time`), with an option to widen the window later and promote `baseline_skipped` items without resurrecting user-`dismissed` items.
- **Manual quick-add:** Lightweight `+ Add Track` modal (Artist, Title, optional Album / Notes) so Discovery also captures tracks heard outside Apple Music.
- **Acquisition actions tailored to Bandcamp & Nicotine+:**
  - 1-click **Search Bandcamp** in default browser.
  - 1-click **Copy for Nicotine+** with smart query cleaning (preserving remix credits, stripping `feat.` / remaster / length noise).
  - 1-click **Play in Music** (for Apple Music items) to audition a track you favorited days earlier.
  - Inline **Notes** and 1-click / multi-select **Dismiss** (with Undo toast).
- **Non-blocking, re-derivable Match Review:** Automatically compares open `to_acquire` items against local `tracks` after every Phase 3 folder-watcher reconciliation and every Apple Music sync. Surfaces matches in a collapsible **Ready to Confirm** banner with **Confirm All** (high-confidence) and per-row **Confirm** / **Not a Match**.

### Explicitly Out of Scope (v1)

- Pre-assigning target DJ playlists to Discovery items (newly acquired files land in Library's `Unassigned` view as usual).
- Writing back to Apple Music (un-favoriting or removing tracks from `Music.app` playlists).
- Apple Music Web API / MusicKit OAuth / Apple Developer key setup.
- Direct Nicotine+ plugin or IPC automation (clipboard query copy covers v1; plugin handoff remains an optional future enhancement).
- Embedded streaming audio playback inside Raga (auditioning delegates to `Music.app`).
- External catalog search APIs (Discogs / Bandcamp / Beatport live search inside Discovery — planned as a future Discovery tab capability on top of this foundation).

---

## 4. SQLite Schema Version 2 Migration

Appended as `version: 2` (`"discovery_inbox_schema"`) in `packages/raga-app/src/server/db/migrations.ts`. Strictly additive—no changes to `tracks`, `playlists`, `playlist_tracks`, or `watched_folders`.

```sql
CREATE TABLE IF NOT EXISTS discovery_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('apple_music_playlist')),
  name TEXT NOT NULL,                    -- Display name (e.g. "Favorite Songs")
  external_id TEXT,                      -- Music.app playlist persistent ID (survives renames)
  enabled INTEGER NOT NULL DEFAULT 1,    -- 0 or 1
  initial_cutoff_days INTEGER DEFAULT 30,-- NULL = all time, 0 = from today onward
  baseline_initialized_at TEXT,          -- ISO-8601; NULL until first sync completes
  last_sync_at TEXT,                     -- ISO-8601
  last_sync_track_count INTEGER,
  last_sync_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_sources_external_id
  ON discovery_sources(kind, external_id)
  WHERE external_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_sources_name_fallback
  ON discovery_sources(kind, name)
  WHERE external_id IS NULL;

CREATE TABLE IF NOT EXISTS discovery_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,

  -- Provenance & idempotency
  source_kind TEXT NOT NULL CHECK (source_kind IN ('apple_music', 'manual')),
  source_id INTEGER REFERENCES discovery_sources(id) ON DELETE SET NULL,
  source_playlist_name TEXT,             -- Snapshot label, e.g. "Favorite Songs"
  external_id TEXT,                      -- Music.app track persistent ID hex (NULL for manual)

  -- Lifecycle state
  --   to_acquire:       active hunting queue
  --   acquired:         confirmed match linked to a local library track
  --   dismissed:        explicitly dismissed by user (tombstone; never re-added on sync)
  --   baseline_skipped: pre-cutoff historical track captured during initial baseline sync
  status TEXT NOT NULL DEFAULT 'to_acquire'
    CHECK (status IN ('to_acquire', 'acquired', 'dismissed', 'baseline_skipped')),

  -- Track metadata
  title TEXT NOT NULL DEFAULT '',
  artist TEXT NOT NULL DEFAULT '',
  album TEXT NOT NULL DEFAULT '',
  album_artist TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '',
  year INTEGER,
  duration_ms INTEGER,
  cloud_status TEXT,                     -- e.g. 'subscription' | 'matched' | 'purchased' | 'error'
  source_date_added TEXT,                -- ISO-8601 from Music.app dateAdded

  -- User curation & fulfillment
  notes TEXT NOT NULL DEFAULT '',
  matched_track_id INTEGER REFERENCES tracks(id) ON DELETE SET NULL,
  acquired_at TEXT,                      -- ISO-8601
  dismissed_at TEXT,                     -- ISO-8601

  -- Precomputed matching columns
  norm_title TEXT NOT NULL DEFAULT '',   -- normalizeSearchText(title)
  norm_artist TEXT NOT NULL DEFAULT '',  -- normalizeSearchText(artist)
  core_title TEXT NOT NULL DEFAULT '',   -- normalized title stripped of feat./remaster/length noise
  remix_signature TEXT NOT NULL DEFAULT '', -- normalized remix/version tokens (e.g. "dj sprinkles remix")

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- A given Apple Music track appears at most once across all configured Music.app playlists.
CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_items_external
  ON discovery_items(source_kind, external_id)
  WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_discovery_items_status
  ON discovery_items(status, source_date_added DESC);

CREATE INDEX IF NOT EXISTS idx_discovery_items_matching
  ON discovery_items(norm_artist, core_title)
  WHERE status = 'to_acquire';

-- Tracks (discovery_item, local_track) pairs the user explicitly marked "Not a Match".
CREATE TABLE IF NOT EXISTS discovery_rejected_matches (
  discovery_item_id INTEGER NOT NULL REFERENCES discovery_items(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  rejected_at TEXT NOT NULL,
  PRIMARY KEY (discovery_item_id, track_id)
);
```

### `app_meta` Settings Keys

| Key                               | Default      | Purpose                                                               |
| --------------------------------- | ------------ | --------------------------------------------------------------------- |
| `discovery_auto_sync_enabled`     | `"true"`     | Master toggle for gentle background auto-sync                         |
| `discovery_auto_sync_interval_ms` | `"21600000"` | Minimum cooldown between auto-syncs (6 hours; options: 1h / 6h / 24h) |
| `discovery_default_cutoff_days`   | `"30"`       | Default cutoff window for newly added Apple Music sources             |
| `discovery_last_auto_sync_at`     | `""`         | ISO-8601 timestamp of last completed auto-sync attempt                |

### Coexistence With Swinsian Replace-Mode Re-Imports

- `importSwinsianXml` (`mode: "replace"`) clears only `tracks`, `playlists`, and `playlist_tracks`.
- `discovery_sources`, `discovery_items`, and `app_meta` remain intact.
- `matched_track_id` uses `ON DELETE SET NULL`, so `acquired` items retain `status = 'acquired'` and `acquired_at` without foreign-key conflicts if `tracks` is replaced.

---

## 5. macOS `Music.app` JXA Bridge & Sync Semantics

Implemented in `packages/raga-app/src/server/discovery/appleMusicBridge.ts` inside the Electron utility process.

### 5.1 Process & Permission Safety

1. **Zero-launch check (`isMusicAppRunning`):**
   - Runs `execFile("/usr/bin/pgrep", ["-x", "Music"])` before ever invoking `osascript`.
   - If `Music.app` is not running:
     - **Auto-sync** exits immediately as a silent no-op (never launches `Music.app`, never triggers a macOS Automation prompt).
     - **Manual Sync Now** returns `{ outcome: "music_not_running" }` unless the user explicitly clicked **"Open Music & Sync"** (`allowLaunch: true`).
2. **Safe JXA execution:**
   - Always uses `execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 })` with parameters passed via JSON argv (`-- <json>` read from `ObjC.import("Foundation")` / `$.NSProcessInfo.processInfo.arguments` or `run(argv)`), never string-interpolated into JS source.
3. **Automation permission error recovery:**
   - Captures AppleEvent error `-1743` (`Not authorized to send Apple events to Music`).
   - Returns typed error code `APPLE_MUSIC_PERMISSION_DENIED` so the UI shows an inline callout with a button opening `x-apple.systempreferences:com.apple.preference.security?Privacy_Automation`.

### 5.2 Bridge Operations

| Method                        | JXA Implementation                                                                                                                                                 | Expected Latency |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| `listPlaylists()`             | Batch-reads `app.playlists.name()`, `.persistentID()`, `.specialKind()`, `.visible()`. Filters out `Library`, `Music`, and `folder` entries.                       | ~50–100 ms       |
| `fetchPlaylistTracks(source)` | Resolves playlist by `persistentID` first (surviving renames), falling back to `byName(name)`. Batch-reads 11 track property arrays; keeps `mediaKind === "song"`. | ~150–300 ms      |
| `playTrack(persistentId)`     | Finds track via `libraryPlaylists[0].tracks.whose({ persistentID })[0]` and calls `app.play(track)`.                                                               | ~100–200 ms      |
| `revealTrack(persistentId)`   | Finds track via `persistentID`, calls `app.reveal(track)` and `app.activate()`.                                                                                    | ~100–200 ms      |

### 5.3 Default Source & Idempotent Sync Algorithm

1. **First-time default source seeding:** If `discovery_sources` is empty on first sync, Raga queries `listPlaylists()`, finds `"Favorite Songs"` (exact match, case-insensitive fallback), and inserts it as the default enabled source with `initial_cutoff_days = 30`.
2. **Per-source sync transaction (`syncDiscoverySources`):**
   - Serialized behind an in-process async mutex (concurrent auto-sync + manual click coalesce instead of racing).
   - For each enabled `discovery_sources` row:
     - Fetch tracks from `Music.app`.
     - Compute `cutoffIso = source.initial_cutoff_days === null ? null : now - initial_cutoff_days * 86_400_000`.
     - For each fetched track (`externalId = track.persistentID`):
       - **Already exists in `discovery_items`** (any status: `to_acquire`, `acquired`, `dismissed`, `baseline_skipped`):
         - Refresh mutable metadata (`title`, `artist`, `album`, `duration_ms`, `cloud_status`, normalized columns) **without** changing `status` or `notes`.
       - **Not yet in `discovery_items`:**
         - If `source.baseline_initialized_at === null` (first sync for this source):
           - If `cutoffIso !== null` and `track.dateAdded < cutoffIso` → insert with `status = 'baseline_skipped'`.
           - Else → insert with `status = 'to_acquire'`.
         - Else (subsequent sync for an already-initialized source):
           - Always insert with `status = 'to_acquire'` (even if `track.dateAdded` is older than 30 days, catching newly favorited historical library tracks).
     - Set `baseline_initialized_at = now` (if null), `last_sync_at = now`, `last_sync_track_count = tracks.length`, `last_sync_error = null`.
3. **Widening the cutoff window (`discovery:promoteBaseline`):**
   - If the user later changes cutoff from 30 days → 90 days (or All time) and clicks **Pull Older Favorites**, Raga updates `discovery_items SET status = 'to_acquire' WHERE source_id = ? AND status = 'baseline_skipped' AND source_date_added >= ?`. Explicitly `dismissed` items are never touched.
4. **Post-sync hook:** Immediately runs `getDiscoveryMatchCandidates(store)` and pushes `discoveryMatchCandidatesUpdated`.

### 5.4 Gentle Auto-Sync Scheduler (`discoverySyncScheduler.ts`)

- Triggers on:
  1. Utility process startup (after a 10s settle delay so initial library snapshot and folder watcher boot first).
  2. Renderer window focus (`discovery:maybeAutoSync` RPC, debounced client-side).
  3. Lightweight hourly timer in the utility process.
- Executes a sync **only** when all four conditions hold:
  1. `discovery_auto_sync_enabled === "true"`.
  2. `Date.now() - Date.parse(discovery_last_auto_sync_at) >= discovery_auto_sync_interval_ms` (default **6 hours**).
  3. `isMusicAppRunning()` returns `true` (`pgrep -x Music`).
  4. No sync is currently running.

---

## 6. Query Cleaning (Bandcamp & Nicotine+) and Match Engine

### 6.1 Smart Search Query Cleaner (`packages/raga-lib/src/discovery/searchQuery.ts`)

Pure TypeScript module in `@adahiya/raga-lib` shared by utility process, renderer, and unit tests.

**Rules:**

1. Parse both `(...)` and `[...]` parenthetical/bracketed clauses in `title`.
2. **Strip noise clauses:**
   - Featuring credits: `feat.`, `ft.`, `featuring`, `with ` (e.g. `[feat. Gry Bagøien]`).
   - Edition / remaster / length / format boilerplate: `remaster`, `remastered`, `full 12" length`, `12" version` (only strip length boilerplate when no remixer is present), `original mix`, `album version`, `radio edit`, `single`, `ep`, `bonus track`, `explicit`, `clean`.
   - Trailing `- Single` / `- EP` suffixes outside brackets.
3. **Preserve DJ-critical version clauses:**
   - Any clause containing `remix`, `rmx`, `edit`, `dub`, `rework`, `bootleg`, `vip`, `refix`, `re-edit`, `extended`, `club mix`, `instrumental`, `acapella`, `version` (when preceded by an artist/descriptor like `DJ Sprinkles Remix` or `Dub Mix`).
   - Unwrap surrounding brackets `[]` / `()` into clean space-separated tokens.
4. **Normalize punctuation for search engines:**
   - Strip stray double quotes (`"`), collapse repeated whitespace, and join primary artist + cleaned title.
   - For **Bandcamp**: build `https://bandcamp.com/search?q=${encodeURIComponent(query)}`.
   - For **Nicotine+ (Soulseek)**: strip commas between co-artists (e.g., `Wilfy D,Pariah` → `Wilfy D Pariah`) and quotes so Soulseek token search maximizes hits.

**Verified examples on real library titles:**

| Apple Music Artist & Title                                                                    | Cleaned Bandcamp / Nicotine+ Query                                |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `Maurizio` — `M04A (Full 12" Length)`                                                         | `Maurizio M04A`                                                   |
| `Francis Harris` — `You Can Always Leave (Curtains) [feat. Gry Bagøien] [DJ Sprinkles Remix]` | `Francis Harris You Can Always Leave Curtains DJ Sprinkles Remix` |
| `Dizzy Gillespie` — `Tin Tin Deo`                                                             | `Dizzy Gillespie Tin Tin Deo`                                     |
| `Wilfy D,Pariah` — `Victory`                                                                  | `Wilfy D Pariah Victory`                                          |

### 6.2 Re-Derivable Match Engine (`packages/raga-app/src/server/discovery/discoveryMatcher.ts`)

Follows the exact pure, re-derivable pattern of `formatSwapService.ts`:

- **Inputs:** All `discovery_items WHERE status = 'to_acquire'`, all `tracks WHERE excluded = 0`, and `discovery_rejected_matches`.
- **Per-track normalization helpers:**
  - `normArtist = normalizeSearchText(artist)` (and `primaryArtist` = text before first `,`, `&`, `feat`, `x `).
  - `coreTitle = normalizeSearchText(stripAllBracketedClausesExceptCore(title))` (removes `[feat. ...]`, `(Remastered)`, `(Radio Edit)`, `(Extended Mix)`, `(Full 12" Length)`, AND separates out remix clauses into `remixSignature`).
  - `remixSignature = normalizeSearchText(extractedRemixClauses)` (e.g. `"dj sprinkles remix"` or `""`).
- **Confidence tiers:**
  - **`high` (High Confidence):**
    - Artist matches (`normArtist` equal, or one contains the other's `primaryArtist`) **AND**
    - Either exact `normTitle` match OR (`coreTitle` match AND compatible `remixSignature` — both empty or both contain the same remixer tokens) **AND**
    - Duration within `±3,000 ms` (matching Phase 4's `DUPLICATE_DURATION_TOLERANCE_MS`, or either duration is `null`).
  - **`possible` (Variant / Remix / Duration Mismatch):**
    - Artist matches (`normArtist` or `primaryArtist`) **AND** `coreTitle` matches, **BUT** duration differs by `> 3,000 ms` (e.g. Apple Music 3:40 radio edit vs. SSD 6:30 extended mix) **OR** `remixSignature` differs (flagged with `reason: "duration_diff" | "version_diff"`).
- **Filtering & ranking:**
  - Exclude any `(discoveryItemId, trackId)` present in `discovery_rejected_matches`.
  - When multiple local tracks match one Discovery item, pick the highest-confidence / highest-quality format keeper (reusing `FORMAT_QUALITY_RANK`: `aiff > flac > wav > m4a > mp3 > aac > ogg`).
  - Also tag `alreadyInLibrary: track.date_added < item.created_at` so Day-1 matches against pre-existing tracks are visually labeled `"Already in library"`.
- **Re-computation triggers:**
  - End of `reconcileScope` in `watcherManager.ts` (right alongside `formatSwapCandidatesUpdated`).
  - End of `syncDiscoverySources`.
  - After manual `discovery:addManualItem`, `discovery:confirmMatches`, or `discovery:rejectMatch`.

---

## 7. IPC Contracts & State Sync

All additions follow the Phase 1b correlated RPC and revisioned push architecture in `packages/raga-types`.

### 7.1 New `UtilityRpcChannel` Entries

| Channel                             | Mutates? | Purpose                                                                                              |
| ----------------------------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `discovery:loadSnapshot`            | Read     | Load `{ items, sources, matchCandidates, settings, isSyncing }`                                      |
| `discovery:listAppleMusicPlaylists` | Read     | Query `Music.app` for available playlists (for the Sources picker)                                   |
| `discovery:updateSources`           | Write    | Enable/disable or add/remove Music.app playlist sources & cutoff days                                |
| `discovery:updateSettings`          | Write    | Update auto-sync enabled flag, interval, and default cutoff days                                     |
| `discovery:syncNow`                 | Write    | Run immediate sync (`{ sourceIds?: number[]; allowLaunch?: boolean }`) → returns sync summary        |
| `discovery:maybeAutoSync`           | Write    | Cooldown- and running-guarded background auto-sync trigger from renderer boot/focus                  |
| `discovery:promoteBaseline`         | Write    | Promote `baseline_skipped` items matching a widened cutoff window to `to_acquire`                    |
| `discovery:addManualItem`           | Write    | Create a manual Discovery item (`{ artist, title, album?, notes? }`)                                 |
| `discovery:updateItem`              | Write    | Edit `notes`, `artist`, `title`, or `album` on a Discovery item                                      |
| `discovery:dismissItems`            | Write    | Batch mark `itemIds: number[]` as `dismissed` (tombstone)                                            |
| `discovery:restoreItems`            | Write    | Restore `dismissed` or `acquired` items back to `to_acquire`                                         |
| `discovery:confirmMatches`          | Write    | Transactional batch confirm `{ pairs: { itemId: number; trackId: number }[] }` → `status='acquired'` |
| `discovery:rejectMatch`             | Write    | Insert `(itemId, trackId)` into `discovery_rejected_matches`                                         |
| `discovery:playInAppleMusic`        | Read     | Ask `Music.app` to play track by `externalId` (requires `Music.app` running or launches it)          |

All `Write` channels above are added to `MUTATING_UTILITY_RPC_CHANNELS` (no client timeout).

### 7.2 New `MainInvokeChannel` Entry

| Channel              | Purpose                                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell:openExternal` | Open an external URL in the default macOS handler via `shell.openExternal(url)`. **Strict allowlist:** only `https://` and `x-apple.systempreferences:` URLs are permitted. |

### 7.3 New `ServerEventChannel` Push Events

| Channel                           | Payload                                                                                              | Purpose                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------- |
| `discoveryStateUpdated`           | `{ items: DiscoveryItem[]; sources: DiscoverySource[]; matchCandidates: DiscoveryMatchCandidate[] }` | Authoritative Discovery state refresh after sync/mutations |
| `discoveryMatchCandidatesUpdated` | `{ highCount: number; possibleCount: number; totalCount: number }`                                   | Lightweight badge update after SSD folder reconciliation   |
| `discoverySyncStatusChanged`      | `{ isSyncing: boolean; lastSyncAt: string                                                            | null; errorCode?: string; errorMessage?: string }`         | Header spinner and Automation permission banner state |

### 7.4 Renderer State (`packages/raga-web-app/src/store/slices/discoverySlice.ts`)

Dedicated Zustand slice isolated from `librarySlice.ts`:

- `discoveryItemsById: Record<number, DiscoveryItem>`
- `discoverySources: DiscoverySource[]`
- `discoveryMatchCandidates: DiscoveryMatchCandidate[]`
- `discoverySettings: DiscoverySettings`
- `discoverySyncStatus: DiscoverySyncStatus`
- `discoveryActiveTab: "to_acquire" | "acquired" | "dismissed"`
- `discoverySearchQuery: string`
- `discoveryCloudFilter: "all" | "subscription"`
- `selectedDiscoveryItemIds: number[]`

### 7.5 Standalone Web Mode (`packages/raga-web-app/src/webApi.ts`)

Extends `MockLibraryBackend` with realistic Discovery fixtures (including bracketed remix titles, `subscription` vs `error` cloud statuses, 2 high-confidence + 1 possible match candidate against mock `NativeTrack` rows, and simulated `Sync Now` / `Copy for Nicotine+` / `Confirm All`) so the entire Discovery UI is interactive under `yarn dev:web`.

---

## 8. UI Architecture (`packages/raga-web-app/src/views/discovery/`)

### 8.1 Top-Level Navigation

Update `WorkspaceModeControl` (`packages/raga-web-app/src/components/chrome/workspaceModeControl.tsx`):

- Modes: **Tracks | Discovery | Export** (`"tracks" | "discovery" | "export"`).
- **Discovery** shows a compact count badge when `matchCandidates.length > 0` (green accent dot/count for ready-to-confirm matches).

### 8.2 Discovery Workspace Layout

Built with `@adahiya/raga-design-system` primitives, Tailwind CSS v4 tokens, and `.module.scss` layout styles — intentionally lighter and distinct from `LibraryView`:

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│  [Tracks | Discovery (2) | Export]                               [Settings] │
├─────────────────────────────────────────────────────────────────────────────┤
│  Discovery          Sources: Favorite Songs ▾   Last synced 18m ago         │
│                     [Sync Now]  [+ Add Track]                               │
├─────────────────────────────────────────────────────────────────────────────┤
│  [To Acquire (14)]  [Acquired (28)]  [Dismissed (6)]   🔍 Search   [Cloud▾] │
├─────────────────────────────────────────────────────────────────────────────┤
│  ✓ Ready to Confirm (2 matches found on SSD)       [Confirm All Exact (2)]  │
│  ┌────────────────────────────────────────────────────────────────────────┐ │
│  │ Maurizio — M04A (Full 12" Length) [5:54]                               │ │
│  │   ↔  Maurizio — M04A [5:54 · AIFF · Bandcamp]   [Confirm] [Not Match] │ │
│  │ Francis Harris — You Can Always Leave … [DJ Sprinkles Remix] [8:12]    │ │
│  │   ↔  Francis Harris — You Can Always Leave … [8:11 · FLAC] [Confirm][×]│ │
│  └────────────────────────────────────────────────────────────────────────┘ │
├─────────────────────────────────────────────────────────────────────────────┤
│  ☐  Maurizio — M04A (Full 12" Length)                                       │
│     M-Series · 5:54 · Favorited today · Apple Music                         │
│     Note: check Hard Wax / Bandcamp                                         │
│                                  [▶ Music] [Bandcamp ↗] [Copy Nicotine+] [×]│
│  ─────────────────────────────────────────────────────────────────────────  │
│  ☐  Dizzy Gillespie — Tin Tin Deo                                           │
│     5:12 · Favorited 7d ago · Apple Music                                   │
│                                  [▶ Music] [Bandcamp ↗] [Copy Nicotine+] [×]│
└─────────────────────────────────────────────────────────────────────────────┘
│  (When rows checked)  3 selected   [Dismiss Selected]   [Clear Selection]   │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 8.3 Key UX Details

- **Automation permission recovery:** If `APPLE_MUSIC_PERMISSION_DENIED` occurs, render a clear inline banner: _"Raga needs Automation permission to read playlists from Music.app"_ with **[Open Privacy Settings]** and **[Retry Sync]**.
- **Music.app closed on manual sync:** Show a compact inline notice _"Music.app isn't running"_ with **[Open Music & Sync]**.
- **Undo on Dismiss:** Single or batch dismiss shows a non-blocking toast with **Undo** (calls `discovery:restoreItems`).
- **Sources & Settings popover/modal:**
  - Live playlist checklist fetched from `discovery:listAppleMusicPlaylists` (showing track count per playlist, with **Favorite Songs** enabled by default and playlists like `"Favorites - to download"` one click away).
  - Cutoff selector (`Last 7 days`, `Last 30 days` default, `Last 90 days`, `From today`, `All time`) + **"Pull older favorites"** button when widening the window.
  - Auto-sync switch + frequency (`Every 1 hour`, `Every 6 hours` default, `Every 24 hours`).
- **Acquired tab:** Displays each fulfilled item with a clickable link that switches to **Tracks** and highlights the acquired `matched_track_id` in the library.

---

## 9. Phased Implementation Plan (Post-PR #494)

Sequenced strictly after the Swinsian replacement stack (PRs #490–#494) merges to `main`, split into three clean, independently testable PRs:

| PR                                                    | Scope                                                                                                                                                                                                                                                                                    | Primary Packages                     | Verification                                                                                                                                                                                                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **PR 1: Schema v2, Store, Query Cleaner & Matcher**   | Add migration v2 (`discovery_sources`, `discovery_items`, `discovery_rejected_matches`), `DiscoveryStore` CRUD + baseline promotion, `searchQuery.ts` Bandcamp/Nicotine+ cleaner, `discoveryMatcher.ts` high/possible confidence engine, `watcherManager.ts` post-reconcile hook         | `raga-types`, `raga-lib`, `raga-app` | Vitest unit suites covering migration v1→v2 upgrade, Swinsian Replace-mode preservation, real-title query cleaning (Maurizio / Francis Harris / diacritics / brackets), and exact vs. remix/duration match scoring + rejection persistence |
| **PR 2: macOS Music.app JXA Bridge, Auto-Sync & IPC** | Implement `appleMusicBridge.ts` (`pgrep` zero-launch guard, batched JXA playlist read, `play`/`reveal`, `-1743` error mapping), `discoverySyncScheduler.ts` (6h cooldown + mutex), `rpcRouter.ts` Discovery handlers, allowlisted `shell:openExternal` in `main.ts`                      | `raga-types`, `raga-app`             | Mocked `execFile` unit tests for JXA parsing, baseline-skip vs. new-favorite diffing, cooldown gating, `-1743` handling, and `shell:openExternal` URL allowlist rejection tests                                                            |
| **PR 3: Discovery Workspace UI & Web Mock**           | Add `"discovery"` mode to `WorkspaceModeControl`, `discoverySlice.ts`, `DiscoveryView` (Ready-to-Confirm strip, acquisition rows, Bandcamp / Copy for Nicotine+ / Play in Music, batch dismiss + undo, Manual Add modal, Sources & Settings modal), standalone `webApi.ts` mock fixtures | `raga-web-app`                       | Component/store Vitest tests + headless browser verification on `yarn dev:web` + macOS Electron smoke checklist with real `Music.app`                                                                                                      |

---

## 10. Future Discovery Extensions (Enabled by This Foundation)

Because `discovery_items` is decoupled from `tracks` and keyed by `(source_kind, external_id)`, later iterations can layer onto the same **Discovery** tab without schema rewrites:

1. **In-app catalog search:** Search Bandcamp, Discogs, or Apple Music catalog directly inside Discovery and add results straight to `To Acquire`.
2. **Additional capture sources:** Shazam history, pasted SoundCloud/YouTube/Bandcamp URLs, or Apple Music star-rating filters (`rating >= 80`).
3. **Optional auto-confirm setting:** Toggle to auto-accept `high`-confidence matches without manual review once validated in daily use.
4. **Nicotine+ plugin handoff:** Optional lightweight Python plugin for Nicotine+ to launch searches directly from Raga without clipboard paste.
