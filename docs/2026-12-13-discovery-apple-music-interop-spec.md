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
  matched_track_persistent_id TEXT,      -- Stable tracks.persistent_id (survives Swinsian Replace re-imports)
  acquired_at TEXT,                      -- ISO-8601
  dismissed_at TEXT,                     -- ISO-8601
  removed_from_source_at TEXT,           -- ISO-8601 when an open item leaves its Music.app source playlist (cleared if re-added)

  -- Precomputed matching columns
  norm_title TEXT NOT NULL DEFAULT '',   -- normalizeSearchText(title)
  norm_artist TEXT NOT NULL DEFAULT '',  -- normalizeSearchText(artist)
  core_title TEXT NOT NULL DEFAULT '',   -- normalized title from shared parseTitleClauses()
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
-- Keyed by tracks.persistent_id (not tracks.id) so rejections survive Swinsian Replace re-imports
-- and Format Swaps without cascading away on DELETE FROM tracks.
CREATE TABLE IF NOT EXISTS discovery_rejected_matches (
  discovery_item_id INTEGER NOT NULL REFERENCES discovery_items(id) ON DELETE CASCADE,
  track_persistent_id TEXT NOT NULL,
  rejected_at TEXT NOT NULL,
  PRIMARY KEY (discovery_item_id, track_persistent_id)
);
```

### `app_meta` Settings Keys

| Key                               | Default      | Purpose                                                               |
| --------------------------------- | ------------ | --------------------------------------------------------------------- |
| `discovery_auto_sync_enabled`     | `"true"`     | Master toggle for gentle background auto-sync                         |
| `discovery_auto_sync_interval_ms` | `"21600000"` | Minimum cooldown between auto-syncs (6 hours; options: 1h / 6h / 24h) |
| `discovery_default_cutoff_days`   | `"30"`       | Default cutoff window for newly added Apple Music sources             |
| `discovery_last_auto_sync_at`     | `""`         | ISO-8601 timestamp of last completed auto-sync attempt                |

### Coexistence With Format Swaps & Swinsian Replace-Mode Re-Imports

- **Format Swap link preservation (`formatSwapService.ts`):** When confirming a Format Swap (e.g., upgrading an existing MP3 to a newly downloaded AIFF), `formatSwapService.ts` deletes `newRow` and updates `oldRow` in place. Inside the same transaction—**before** `DELETE FROM tracks WHERE id = newRow.id`—the swap must re-point `discovery_items.matched_track_id` and `matched_track_persistent_id` from `newRow` to `oldRow` (and copy any `discovery_rejected_matches` keyed on `newRow.persistent_id` to `oldRow.persistent_id` via `INSERT OR IGNORE`). This keeps the Acquired tab's jump-to-library link intact across lossless upgrades.
- **Swinsian Replace-mode re-imports (`importSwinsianXml.ts`):** Replace mode runs `DELETE FROM tracks` with `PRAGMA foreign_keys = ON`, clearing only `tracks`, `playlists`, and `playlist_tracks` while leaving `discovery_sources`, `discovery_items`, `discovery_rejected_matches`, and `app_meta` intact. Although `ON DELETE SET NULL` temporarily clears `matched_track_id` during the delete, `importSwinsianXml` immediately runs a post-import re-link query joining `discovery_items.matched_track_persistent_id = tracks.persistent_id` to restore `matched_track_id` for all matching tracks, and `discovery_rejected_matches` survives untouched because it keys on `track_persistent_id` rather than a cascading `tracks.id` foreign key.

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
3. **Automation permission & macOS packaging (`forge.config.mjs`):**
   - Captures AppleEvent error `-1743` (`Not authorized to send Apple events to Music`) and returns typed error code `APPLE_MUSIC_PERMISSION_DENIED` so the UI shows an inline callout with a button opening `x-apple.systempreferences:com.apple.preference.security?Privacy_Automation`.
   - Adds `packagerConfig.extendInfo.NSAppleEventsUsageDescription` in `packages/raga-app/forge.config.mjs` (e.g., `"Raga reads your configured Apple Music playlists to populate your Discovery acquisition queue and preview tracks in Music."`) so macOS displays a clear rationale in the Automation prompt. If the app is later signed with Hardened Runtime, also add the `com.apple.security.automation.apple-events` entitlement.

### 5.2 Bridge Operations

| Method                                     | JXA Implementation                                                                                                                                                                                                             | Expected Latency                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `listPlaylists()`                          | Batch-reads `app.playlists.name()`, `.persistentID()`, `.specialKind()`, `.visible()`. Filters out `Library`, `Music`, and `folder` entries.                                                                                   | ~50–100 ms                                                               |
| `fetchPlaylistTracks(source)`              | Resolves playlist by `persistentID` first (surviving renames), falling back to exact `byName(name)`. Reads `pl.tracks.length` and batch-reads 11 property arrays, verifying array lengths match `expectedCount`; keeps `song`. | ~150–300 ms (measured 204 ms for 904 tracks)                             |
| `playTrack(persistentId, playlistHint?)`   | Resolves the track via its recorded source playlist first (`pl.tracks.whose({ persistentID })[0]`, ~900 tracks and supports streamed favorites not in the main library), falling back to `libraryPlaylists[0].tracks.whose`.   | Fast on playlist lookup; ~2–3 s on 44k-library fallback (verify in PR 2) |
| `revealTrack(persistentId, playlistHint?)` | Same playlist-first lookup as `playTrack`, then calls `app.reveal(track)` and `app.activate()`.                                                                                                                                | Same as `playTrack`                                                      |

### 5.3 Default Source & Idempotent Sync Algorithm

1. **First-time default source seeding (manual only):** If `discovery_sources` is empty when the user explicitly triggers **Sync Now** inside Discovery, Raga queries `listPlaylists()`, finds `"Favorite Songs"` (exact match, case-insensitive fallback), and inserts it as the default enabled source with `initial_cutoff_days = 30`. Background auto-sync **never** seeds default sources on its own.
2. **Per-source sync transaction (`syncDiscoverySources`):**
   - Serialized behind an in-process async mutex (concurrent auto-sync + manual click coalesce instead of racing).
   - For each enabled `discovery_sources` row:
     - Fetch tracks from `Music.app`, returning `{ resolvedBy, expectedCount, tracks }`.
     - **Baseline initialization guard:** Only treat the read as valid for initializing `baseline_initialized_at` when the playlist resolved cleanly by `persistentID` (or exact name match), `expectedCount > 0`, and `tracks.length` matches the full non-filtered read count (no empty/partial read while Music.app is still loading). If an initial read is empty or incomplete, record `last_sync_error` and leave `baseline_initialized_at = NULL` so the next healthy sync still applies the Day-1 cutoff cleanly.
     - Compute `cutoffIso = source.initial_cutoff_days === null ? null : now - initial_cutoff_days * 86_400_000`.
     - **Flood guard on subsequent syncs:** If `source.baseline_initialized_at !== null` and the batch contains `>= 50` unseen `persistentID`s where `>= 75%` have `dateAdded < cutoffIso`, re-apply the cutoff for this batch (inserting pre-cutoff tracks as `baseline_skipped` instead of `to_acquire`) and surface a non-blocking banner (`"Found N older favorites — Pull them in?"`) wired to `discovery:promoteBaseline`.
     - For each fetched track (`externalId = track.persistentID`):
       - **Already exists in `discovery_items`** (any status: `to_acquire`, `acquired`, `dismissed`, `baseline_skipped`):
         - Refresh mutable metadata (`title`, `artist`, `album`, `duration_ms`, `cloud_status`, normalized columns) and clear `removed_from_source_at = NULL` **without** changing `status` or `notes`.
       - **Not yet in `discovery_items`:**
         - If `source.baseline_initialized_at === null` (valid initial sync) or flood guard tripped:
           - If `cutoffIso !== null` and `track.dateAdded < cutoffIso` → insert with `status = 'baseline_skipped'`.
           - Else → insert with `status = 'to_acquire'`.
         - Else (normal subsequent sync for an initialized source):
           - Always insert with `status = 'to_acquire'` (even if `track.dateAdded` is older than 30 days, catching newly favorited historical library tracks).
     - **Tracks removed / un-favorited in Music.app:** On a complete sync across enabled sources, any existing `to_acquire` item whose `external_id` no longer appears in any enabled source playlist is **kept** (never silently deleting user notes or queue items) and stamped with `removed_from_source_at = now` so the UI can show a subtle `"Unfavorited in Music"` hint to help clear the queue.
     - Set `baseline_initialized_at = now` (if null and guard passed), `last_sync_at = now`, `last_sync_track_count = tracks.length`, `last_sync_error = null`.
3. **Widening the cutoff window (`discovery:promoteBaseline`):**
   - If the user later changes cutoff from 30 days → 90 days (or All time) and clicks **Pull Older Favorites**, Raga updates `discovery_items SET status = 'to_acquire' WHERE source_id = ? AND status = 'baseline_skipped' AND source_date_added >= ?`. Explicitly `dismissed` items are never touched.
4. **Post-sync hook:** Immediately runs `getDiscoveryMatchCandidates(store)` and pushes `discoveryMatchCandidatesUpdated`.

### 5.4 Gentle Auto-Sync Scheduler (`discoverySyncScheduler.ts`)

- Triggers on:
  1. Utility process startup (after a 10s settle delay so initial library snapshot and folder watcher boot first).
  2. Renderer window focus (`discovery:maybeAutoSync` RPC, debounced client-side).
  3. Lightweight hourly timer in the utility process.
- Executes a sync **only** when all **five** conditions hold:
  1. **Opt-in initialized source exists:** At least one enabled `discovery_sources` row has `baseline_initialized_at IS NOT NULL`. (The very first sync—which seeds `"Favorite Songs"` and triggers macOS's Automation prompt—is **always** an explicit user click on **Sync Now** inside Discovery, ensuring users who never open Discovery never see a surprise Automation prompt and PR 2 never prompts before PR 3's UI exists.)
  2. `discovery_auto_sync_enabled === "true"`.
  3. `Date.now() - Date.parse(discovery_last_auto_sync_at) >= discovery_auto_sync_interval_ms` (default **6 hours**).
  4. `isMusicAppRunning()` returns `true` (`pgrep -x Music`).
  5. No sync is currently running.

---

## 6. Query Cleaning (Bandcamp & Nicotine+) and Match Engine

### 6.1 Shared Title Clause Parser & Smart Search Query Cleaner

Implemented in `@adahiya/raga-lib` alongside `normalizeSearchText` (`packages/raga-lib/src/native-library/pathUtils.ts`):

- `packages/raga-lib/src/discovery/titleClauses.ts` — single shared `parseTitleClauses(title)` parser returning `{ baseTitle, preservedClauses, versionClauses, strippedNoiseClauses }`, used by **both** `searchQuery.ts` and `discoveryMatcher.ts` so search queries and matcher `core_title` / `remix_signature` never diverge.
- `packages/raga-lib/src/discovery/searchQuery.ts` — builds Bandcamp URLs and Nicotine+ / Soulseek queries from `parseTitleClauses(title)`.

**Clause Classification Precedence (strictly ordered):**

First strip trailing outside-bracket release suffixes (`\s*-\s*(?:single|ep)\s*$` case-insensitive), then extract every `(...)` and `[...]` clause and classify each clause using **whole-word / clause-level** matching in this exact order:

1. **Step 1 — Whole-phrase / leading-keyword noise (STRIP):**
   - Featuring credits at start of clause: `/^(?:feat\.?|ft\.?|featuring|with)\b/i` (e.g. `[feat. Gry Bagøien]`, `(with Guest)` — never matches `(Interlude with Strings)` because `with` must start the clause).
   - Boilerplate edition / remaster / length phrases (whole-clause or whole-word phrase match):
     - `/^(?:radio\s+edit|original\s+mix|album\s+version|12"\s+version|full\s+12"\s+length|bonus\s+track|single|ep|explicit|clean)$/i`
     - `/\b(?:\d{4}\s+)?remaster(?:ed)?\b/i` (e.g. `(2023 Remaster)`, `(Remastered)`)
   - Running Step 1 first ensures `radio edit` strips before Step 2's `edit`, `12" version` strips before `version`, and `original mix` strips before `mix`, while whole-clause matching ensures `(Deep Clean Dub)` is **not** mangled by `clean`.
2. **Step 2 — DJ-critical version clauses (KEEP as `versionClauses`, unwrap brackets):**
   - Whole-word match for `/\b(?:remix|rmx|edit|dub|rework|bootleg|vip|refix|re-edit|extended|club\s+mix|instrumental|acapella|version)\b/i` (e.g. `[DJ Sprinkles Remix]`, `(Dub Version)`, `(Deep Clean Dub)`, `(Extended Mix)`).
3. **Step 3 — Unrecognized clauses (DEFAULT: KEEP as `preservedClauses`, unwrap brackets):**
   - Anything matching neither Step 1 nor Step 2 (such as subtitle `(Curtains)`) is preserved and unwrapped into clean space-separated tokens.

**Search Engine Punctuation Formatting:**

- Strip stray double quotes (`"`), collapse repeated whitespace, and join artist + `baseTitle` + `preservedClauses` + `versionClauses`.
- **Bandcamp:** `https://bandcamp.com/search?q=${encodeURIComponent(query)}`.
- **Nicotine+ (Soulseek):** Replace commas between co-artists with spaces (`Wilfy D,Pariah` → `Wilfy D Pariah`) and strip quotes so Soulseek token search maximizes hits.

**Verified examples & precedence test cases:**

| Apple Music Artist & Title                                                                    | Cleaned Bandcamp / Nicotine+ Query                                | Rule Exercised                                           |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------- |
| `Maurizio` — `M04A (Full 12" Length)`                                                         | `Maurizio M04A`                                                   | Step 1 strips `Full 12" Length`                          |
| `Francis Harris` — `You Can Always Leave (Curtains) [feat. Gry Bagøien] [DJ Sprinkles Remix]` | `Francis Harris You Can Always Leave Curtains DJ Sprinkles Remix` | Step 3 keeps `Curtains`, 1 strips `feat.`, 2 keeps remix |
| `Artist` — `Track (Radio Edit)`                                                               | `Artist Track`                                                    | Step 1 beats Step 2 (`radio edit` > `edit`)              |
| `Artist` — `Track (12" Version)`                                                              | `Artist Track`                                                    | Step 1 beats Step 2 (`12" version` > `version`)          |
| `Artist` — `Track (Dub Version)`                                                              | `Artist Track Dub Version`                                        | Step 2 keeps `Dub Version`                               |
| `Artist` — `Track (Deep Clean Dub)`                                                           | `Artist Track Deep Clean Dub`                                     | Whole-clause `clean` guard; Step 2 keeps                 |
| `Artist` — `Track - Single`                                                                   | `Artist Track`                                                    | Trailing `- Single` stripped                             |
| `Wilfy D,Pariah` — `Victory`                                                                  | `Wilfy D Pariah Victory`                                          | Co-artist comma normalized for Soulseek                  |

### 6.2 Re-Derivable Match Engine (`packages/raga-app/src/server/discovery/discoveryMatcher.ts`)

Follows the exact pure, re-derivable pattern of `formatSwapService.ts`, reusing `FORMAT_QUALITY_RANK` and `DUPLICATE_DURATION_TOLERANCE_MS` exported from a shared server constants module (currently module-private in `duplicateFinder.ts`, exported in PR 1):

- **Inputs:** All `discovery_items WHERE status = 'to_acquire'`, all `tracks WHERE excluded = 0`, and `discovery_rejected_matches`.
- **Per-track normalization helpers (shared `parseTitleClauses`):**
  - `normArtist = normalizeSearchText(artist)` and `artistTokens` = whole-word whitespace-split token set of `normArtist` (plus `primaryArtistTokens` from the segment before first `,`, `&`, `feat`, or `x`).
  - `coreTitle = normalizeSearchText([baseTitle, ...preservedClauses].join(" "))` — strips both noise clauses and version/remix clauses into one canonical core title.
  - `remixSignature = normalizeSearchText(versionClauses.join(" "))` (e.g. `"dj sprinkles remix"` or `""`).
- **O(items + tracks) linear indexing:**
  - Build a `Map<string, TrackRow[]>` keyed by `coreTitle` across active `tracks` **once** per matcher run (plus a fallback `Map` by `normTitle`), avoiding an O(items × tracks) nested scan over ~20k tracks.
- **Token-based artist matching:**
  - Two artists match when `normArtist` is equal, OR all tokens of the shorter `primaryArtistTokens` (length ≥ 1) appear as **whole tokens** in the other's `artistTokens` (never raw substring `.includes()`, preventing false positives on short names).
- **Confidence tiers:**
  - **`high` (High Confidence):**
    - Token-based artist match **AND**
    - Either exact `normTitle` match OR (`coreTitle` match AND compatible `remixSignature` — both empty or matching remixer tokens) **AND**
    - Duration within `±DUPLICATE_DURATION_TOLERANCE_MS` (`±3,000 ms`, or either duration is `null`).
  - **`possible` (Variant / Remix / Duration Mismatch):**
    - Token-based artist match **AND** `coreTitle` match, **BUT** duration differs by `> 3,000 ms` (e.g. Apple Music 3:40 radio edit vs. SSD 6:30 extended mix) **OR** `remixSignature` differs (flagged with `reason: "duration_diff" | "version_diff"`).
- **Filtering & ranking:**
  - Exclude any `(discoveryItemId, track.persistent_id)` present in `discovery_rejected_matches`.
  - When multiple local tracks match one Discovery item, pick the highest-confidence / highest-quality format keeper via exported `FORMAT_QUALITY_RANK` (`aiff > flac > wav > m4a > mp3 > aac > ogg`).
  - Tag `alreadyInLibrary: track.date_added < item.created_at` so Day-1 matches against pre-existing tracks are visually labeled `"Already in library"`.
- **Re-computation triggers (single shared post-reconcile helper):**
  - Hooked at every site that currently emits `FORMAT_SWAP_CANDIDATES_UPDATED`: `packages/raga-app/src/server/appServer.ts` (`onReconcileComplete`) and the manual rescan / add-folder / format-swap handlers in `packages/raga-app/src/server/rpcRouter.ts`.
  - Also triggered after `tracks:updateTags` commits (fixing a typo in an Artist or Title in the Track Inspector immediately surfaces newly unlocked matches), after `syncDiscoverySources`, and after `discovery:addManualItem`, `discovery:confirmMatches`, or `discovery:rejectMatch`.

---

## 7. IPC Contracts & State Sync

All additions follow the Phase 1b correlated RPC and revisioned push architecture in `packages/raga-types`.

### 7.1 New `UtilityRpcChannel` Entries

| Channel                             | Mutates? | Purpose                                                                                                                                                         |
| ----------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discovery:loadSnapshot`            | Read     | Load `{ items, baselineSkippedCount, sources, matchCandidates, settings, isSyncing }` (`items` excludes `baseline_skipped` rows)                                |
| `discovery:listAppleMusicPlaylists` | Read     | Query `Music.app` for available playlists (for the Sources picker)                                                                                              |
| `discovery:updateSources`           | Write    | Enable/disable or add/remove Music.app playlist sources & cutoff days                                                                                           |
| `discovery:updateSettings`          | Write    | Update auto-sync enabled flag, interval, and default cutoff days                                                                                                |
| `discovery:syncNow`                 | Write    | Run immediate sync (`{ sourceIds?: number[]; allowLaunch?: boolean }`) → returns sync summary                                                                   |
| `discovery:maybeAutoSync`           | Write    | Cooldown-, initialized-source-, and running-guarded background auto-sync trigger from renderer boot/focus                                                       |
| `discovery:promoteBaseline`         | Write    | Promote `baseline_skipped` items matching a widened cutoff window to `to_acquire`                                                                               |
| `discovery:addManualItem`           | Write    | Create a manual Discovery item (`{ artist, title, album?, notes? }`)                                                                                            |
| `discovery:updateItem`              | Write    | Edit `notes`, `artist`, `title`, or `album` on a Discovery item                                                                                                 |
| `discovery:dismissItems`            | Write    | Batch mark `itemIds: number[]` as `dismissed` (tombstone)                                                                                                       |
| `discovery:restoreItems`            | Write    | Restore `dismissed` or `acquired` items back to `to_acquire`                                                                                                    |
| `discovery:confirmMatches`          | Write    | Transactional batch confirm `{ pairs: { itemId: number; trackId: number }[] }` → `status='acquired'` + `matched_track_persistent_id`                            |
| `discovery:rejectMatch`             | Write    | Insert `(itemId, trackPersistentId)` into `discovery_rejected_matches`                                                                                          |
| `discovery:playInAppleMusic`        | Action   | Ask `Music.app` to play track by `externalId` (with `sourcePlaylistName` hint); exempt from short read timeouts since cold-launching `Music.app` can exceed 10s |

All `Write` channels and `discovery:playInAppleMusic` are exempt from short client read timeouts (registered alongside `MUTATING_UTILITY_RPC_CHANNELS` or a shared `NO_TIMEOUT_UTILITY_RPC_CHANNELS` set).

### 7.2 New `MainInvokeChannel` Entry

| Channel              | Purpose                                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell:openExternal` | Open an external URL in the default macOS handler via `shell.openExternal(url)`. **Strict allowlist:** only `https://` and `x-apple.systempreferences:` URLs are permitted. |

### 7.3 New `ServerEventChannel` Push Events

| Channel                           | Payload                                                                                                                            | Purpose                                                                          |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `discoveryStateUpdated`           | `{ items: DiscoveryItem[]; baselineSkippedCount: number; sources: DiscoverySource[]; matchCandidates: DiscoveryMatchCandidate[] }` | Authoritative Discovery state refresh (`items` excludes `baseline_skipped` rows) |
| `discoveryMatchCandidatesUpdated` | `{ highCount: number; possibleCount: number; totalCount: number }`                                                                 | Lightweight badge update after SSD folder reconciliation or Inspector tag edits  |
| `discoverySyncStatusChanged`      | `{ isSyncing: boolean; lastSyncAt: string \| null; errorCode?: string; errorMessage?: string }`                                    | Header spinner and Automation permission banner state                            |

### 7.4 Renderer State (`packages/raga-web-app/src/store/slices/discoverySlice.ts`)

Dedicated Zustand slice isolated from `librarySlice.ts`:

- `discoveryItemsById: Record<number, DiscoveryItem>` (excludes `baseline_skipped` rows)
- `baselineSkippedCount: number`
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
- **Unfavorited & flood-guard hints:** Items with `removed_from_source_at !== null` show a subtle `"Unfavorited in Music"` pill so you can quickly clear tracks you removed on your phone. If a sync trips the §5.3 flood guard, a non-blocking banner offers `"Found N older favorites — Pull them in?"` wired to `discovery:promoteBaseline`.
- **Sources & Settings popover/modal:**
  - Live playlist checklist fetched from `discovery:listAppleMusicPlaylists` (showing track count per playlist, with **Favorite Songs** enabled by default and playlists like `"Favorites - to download"` one click away).
  - Cutoff selector (`Last 7 days`, `Last 30 days` default, `Last 90 days`, `From today`, `All time`) + **"Pull older favorites"** button when widening the window.
  - Auto-sync switch + frequency (`Every 1 hour`, `Every 6 hours` default, `Every 24 hours`).
- **Acquired tab:** Displays each fulfilled item with a clickable link that switches to **Tracks** and highlights the acquired `matched_track_id` in the library.

---

## 9. Phased Implementation Plan (Post-PR #494)

Sequenced strictly after the Swinsian replacement stack (PRs #490–#494) merges to `main`, split into three clean, independently testable PRs:

| PR                                                    | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Primary Packages                     | Verification                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PR 1: Schema v2, Store, Query Cleaner & Matcher**   | Add migration v2 (`discovery_sources`, `discovery_items` with `matched_track_persistent_id` & `removed_from_source_at`, `discovery_rejected_matches` keyed by `track_persistent_id`), `DiscoveryStore`, shared `titleClauses.ts` + `searchQuery.ts`, export `FORMAT_QUALITY_RANK` / `DUPLICATE_DURATION_TOLERANCE_MS`, O(items+tracks) `discoveryMatcher.ts`, Format Swap repoint in `formatSwapService.ts`, Replace re-link in `importSwinsianXml.ts`, shared post-reconcile/tag-edit hook in `appServer.ts` & `rpcRouter.ts` | `raga-types`, `raga-lib`, `raga-app` | Vitest unit suites covering migration v1→v2 upgrade, Format Swap `matched_track_id` repointing, Swinsian Replace re-import re-linking & persistent-ID rejection survival, clause-precedence query cleaning (`Radio Edit`, `12" Version`, `Dub Version`, `Deep Clean Dub`, `- Single`, Maurizio / Francis Harris), token-based artist matching, and O(items+tracks) matcher scoring |
| **PR 2: macOS Music.app JXA Bridge, Auto-Sync & IPC** | Implement `appleMusicBridge.ts` (`pgrep` zero-launch guard, batched JXA playlist read with length guard, playlist-first `play`/`reveal`, `-1743` error mapping), `discoverySyncScheduler.ts` (opt-in initialized-source gate, 6h cooldown, flood guard, un-favorited timestamping, mutex), `rpcRouter.ts` Discovery handlers (excluding `baseline_skipped` from pushes), allowlisted `shell:openExternal` in `main.ts`, `NSAppleEventsUsageDescription` in `forge.config.mjs`                                                  | `raga-types`, `raga-app`             | Mocked `execFile` unit tests for JXA parsing, empty/partial initial read guard, flood guard, un-favorited handling, initialized-source auto-sync gating, `-1743` handling, `shell:openExternal` allowlist rejection tests, and live macOS `playTrack` latency check on 44k library                                                                                                 |
| **PR 3: Discovery Workspace UI & Web Mock**           | Add `"discovery"` mode to `WorkspaceModeControl`, `discoverySlice.ts`, `DiscoveryView` (Ready-to-Confirm strip, acquisition rows with `"Unfavorited in Music"` hint, Bandcamp / Copy for Nicotine+ / Play in Music, batch dismiss + undo, Manual Add modal, Sources & Settings modal, flood-guard pull banner), standalone `webApi.ts` mock fixtures                                                                                                                                                                           | `raga-web-app`                       | Component/store Vitest tests + headless browser verification on `yarn dev:web` + macOS Electron smoke checklist with real `Music.app` (including packaged `.app` Automation prompt wording)                                                                                                                                                                                        |

---

## 10. Future Discovery Extensions (Enabled by This Foundation)

Because `discovery_items` is decoupled from `tracks` and keyed by `(source_kind, external_id)`, later iterations can layer onto the same **Discovery** tab without schema rewrites:

1. **In-app catalog search:** Search Bandcamp, Discogs, or Apple Music catalog directly inside Discovery and add results straight to `To Acquire`.
2. **Additional capture sources:** Shazam history, pasted SoundCloud/YouTube/Bandcamp URLs, or Apple Music star-rating filters (`rating >= 80`).
3. **Optional auto-confirm setting:** Toggle to auto-accept `high`-confidence matches without manual review once validated in daily use.
4. **Nicotine+ plugin handoff:** Optional lightweight Python plugin for Nicotine+ to launch searches directly from Raga without clipboard paste.
