# Raga Cloud Audio & Mobile Sync — System Design & Technical Spec

**Date:** 2026-12-29
**Status:** Draft Ready for Review (Revised per PR #522 Round 1 & Round 2 Reviews)
**Prerequisite Specs:**

- [Raga as a Swinsian Replacement — Product Design Doc & Roadmap](./2026-12-12-swinsian-replacement-design.md)
- [Native Library Store, Watcher & Artwork Tech Spec](./2026-12-12-native-library-store-tech-spec.md)
- [IPC, State Sync & UI Architecture Spec](./2026-12-12-ipc-and-ui-architecture-spec.md)

---

## 1. Motivation & Goals

### The Problem Today

Raga's native library store already keeps metadata, playlists, and cached WebP artwork accessible on macOS when the external HFS+ SSD is unplugged, and queues offline tag edits via `tags_dirty_fields`. However, **audio playback stops completely** whenever the SSD is unmounted (`409 Volume offline`), and there is **no way to listen to or organize crates from an iPhone** while commuting, traveling, or away from the studio desk.

Today's workarounds are either hauling the external SSD and MacBook everywhere, manually copying ad-hoc folders for a trip, or listening on Apple Music/Spotify — which disconnects listening time from the actual DJ library so tracks don't get rated, tagged, or sorted into Rekordbox crates.

### Primary Goal (One Integrated Activity)

The primary goal is a **mobile experience for listening to DJ crates away from the desk, and rating and organizing tracks while listening**. Listening and organizing are one continuous workflow, not two separate use cases: hearing a track on a walk or flight is the exact moment you want to give it 4 stars, create or drop it into a gig crate, or jot a quick genre/energy note that flows back into `raga.db` and your Rekordbox export.

Secondary goal (nearly free on the same infrastructure): **SSD-less playback on Raga Desktop** so opening the MacBook on the couch or on a trip plays synced tracks transparently without plugging in the external drive.

### Reversing the Earlier "No iOS Syncing" Non-Goal

The parent Swinsian replacement design doc (`docs/2026-12-12-swinsian-replacement-design.md`) intentionally listed _"iPod/iOS syncing"_ as out of scope so the local SQLite library, folder watcher, and Rekordbox export could ship cleanly first. **This spec explicitly reverses that scope boundary for iOS**, replacing legacy USB/iPod syncing with a lightweight, cloud-backed mobile companion now that `raga.db`, `WatcherManager`, `VolumeStatusMonitor`, and `tags_dirty_fields` are in place.

### Alternatives Considered

| Alternative                                                                                           | Why Rejected                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Copying AAC files directly to iPhone** (Finder / Files / local player)                              | Manual sync goes stale immediately; zero playlist, rating, or tag sync back to `raga.db`.                                                                                                                                                                                       |
| **Off-the-shelf self-hosted server + player** (Navidrome + Amperfy, or Plex + Plexamp over Tailscale) | Fast path to playback, but requires maintaining an always-on home server and locks us into generic consumer music players. **Owning a custom iOS app is the key enabler** so we can design DJ rating, tagging, and crate-organizing workflows directly around how we prep sets. |
| **Desktop-only fallback** (local/cloud cache on MacBook only)                                         | Solves unplugged laptop listening, but leaves the primary away-from-desk iPhone workflow unsolved.                                                                                                                                                                              |
| **File-sync / Rekordbox Cloud** (Dropbox + Rekordbox Mobile)                                          | Expensive ($27–$42/mo combined), triggers 50 MB AIFF re-uploads on every ID3 tag edit, and risks SQLite WAL corruption if library files are synced directly.                                                                                                                    |

### Sequencing & Success Criteria

We will ship in two tightly linked milestones:

1. **Read-only listening first** (desktop Cloud Audio upload + single-path outbox with desktop as sole writer + SSD-less desktop playback + iOS browsing, streaming, and offline playlist downloads) — putting the app in your pocket quickly while locking in every durable foundation (`persistent_id` + `audio_version` keys, streamhash fingerprinting, composite `server_rev` paging, delete/Replace sync, and stateless R2 cleanup).
2. **Rating & organizing immediately after** (mobile edits, offline crate creation, pull-into-`raga.db` path, and conflict rules) — completing the core DJ workflow on the exact same write path.

**How we'll know it worked:**

- You can grab your iPhone before a flight or commute, download a gig crate in one tap, listen, rate tracks, and create/fill a new crate offline without touching your laptop or SSD.
- When you next open Raga Desktop and plug in the HFS+ SSD, every rating, tag, and playlist change made on your phone is already reflected in `raga.db` and flushes cleanly into your lossless master files for Rekordbox export without re-uploading audio to the cloud.

---

## 2. Executive Summary & Scope

### Core Architectural Mental Model

| Concept              | Storage Location                                            | Format                                                   | Role                                                                                                 |
| -------------------- | ----------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Master file**      | Local external HFS+ SSD (`/Volumes/...`)                    | Lossless AIFF, FLAC, WAV, or 320 kbps MP3                | Authoritative audio source for Rekordbox USB export, embedded tag flushes, and audiophile listening  |
| **Cloud audio**      | Cloudflare R2 (`audio/{persistent_id}/{audio_version}.m4a`) | 192 kbps AAC-LC in M4A (`+faststart`, stripped metadata) | Compact (~6× smaller), immutable streaming & offline listening copy for iPhone and unplugged MacBook |
| **Library metadata** | Local `raga.db` ↔ Cloudflare D1 ↔ iOS SQLite                | Structured SQLite rows keyed by `persistent_id`          | Fast, conflict-safe sync of tracks, playlists, ratings, and DJ triage tags                           |

### System Topology

```text
┌───────────────────────────────────────────────────────────┐
│  Raga Desktop (macOS + External HFS+ SSD)                 │
│  • Main Process: safeStorage token encryption (Keychain)  │
│  • Utility Process: raga.db, WatcherManager, VolumeStatus │
│  • CloudSyncService: streamhash + 192k M4A + outbox sync  │
│  • audioFilesServer: local SSD → fallback to R2 cache     │
└─────────────────────────┬─────────────────────────────────┘
                          │ HTTPS (Bearer token)
                          ▼
┌───────────────────────────────────────────────────────────┐
│  Cloudflare (Serverless, Single-User)                     │
│  • Worker API: auth, mutations, delta sync, Range stream  │
│  • D1 (SQLite): tracks, playlists, monotonic server_rev   │
│  • R2 ($0 egress): audio/, artwork/thumb/, artwork/full/  │
│  • Cron Trigger: stateless R2 orphan/superseded cleanup   │
└─────────────────────────┬─────────────────────────────────┘
                          │ HTTPS (Bearer token)
                          ▼
┌───────────────────────────────────────────────────────────┐
│  Raga iOS Companion App (React Native / Expo)             │
│  • Local expo-sqlite mirror (instant launch, offline UI)  │
│  • Native AVPlayer (Range streaming, lock screen/AirPods) │
│  • Offline playlist downloader + mutation outbox          │
└───────────────────────────────────────────────────────────┘
```

### In Scope (v1 — Small Start)

- **Milestone 1 (Read-only listening on phone, desktop as sole writer):**
  - Background Cloud Audio worker in Raga Desktop: `ffmpeg` streamhash fingerprinting, 192 kbps M4A encoding via bundled Apple Silicon FFmpeg, and R2 upload of versioned audio + WebP artwork.
  - Serverless Cloudflare backend (Worker + D1 + R2 + daily resumable stateless GC cron) with a **single incremental write path** (`cloud_outbox` → `POST /v1/sync/mutations`), a batched full-library reconcile protocol (`POST /v1/sync/reconcile/{start,batch,finalize}`) for initial seed and Swinsian Replace imports, and composite `server_rev` delta pull.
  - SSD-less desktop playback fallback in `audioFilesServer.ts` (transparently streams and LRU-caches versioned Cloud Audio when the SSD is offline).
  - iOS Companion App: browse `All Tracks`, `Recently Added`, manual `Playlists`/folders, **read-only materialized Smart Playlists**, instant local search, native background playback (Range streaming, scrubbing, lock-screen artwork, AirPods controls), and one-tap **Download Playlist** for offline flights.
- **Milestone 2 (Rating & organizing on phone, two-way sync):**
  - Mobile `pending_mutations` outbox using the same `POST /v1/sync/mutations` endpoint + desktop `cloud_pull` path into `raga.db`.
  - Desktop + iOS `play_count` tracking (uniform play trigger + exact additive merge).
  - iOS Quick Triage sheet: **5-star rating**, **add/remove from manual playlists**, **creating a new manual playlist/crate offline** (inside the Add to Playlist picker), and quick edits to **Genre**, **Grouping**, and **Comments**.
  - Clean round-trip back to SSD: mobile tag edits enter desktop `raga.db` with `tags_dirty = 1` + merged `tags_dirty_fields`, flushing to lossless files on reconnect without re-uploading audio.

> **Settled v1 choices:**
>
> - **Smart Playlists:** Synced **read-only** as materialized ordered track lists (`playlist_smart_materialize`). Raga Desktop evaluates smart playlists via its existing SQL compiler and pushes their ordered `track_persistent_ids_json`; iOS displays, plays, and downloads them like any other playlist.
> - **Playlist rename & delete on iOS:** Explicitly **desktop-only in v1**; iOS supports creating new manual playlists/crates (inserted at top level on desktop) and adding/removing tracks.

### Explicitly Out of Scope (v1 — Deferred to v2+)

- Uploading lossless `masters/` to R2 (bucket layout reserves `masters/` for future opt-in offsite backup).
- Waveform peak precomputation (`waveforms/`) and interactive waveform scrubbing on iOS.
- Smart Playlist rule editing, playlist renaming, or playlist deletion on iOS.
- CarPlay UI, Siri shortcuts, or iPad split-screen layout.
- Discovery / Wantlist capture on iOS.
- Multi-user accounts, sharing, or public streaming links.
- Rekordbox USB export from mobile (remains a local macOS workflow with lossless masters).

---

## 3. Cloudflare R2 Storage Layout, Versioning & Encoding

_Ties to Motivation (§1):_ Encoding to hardware-decoded M4A with immutable versioned keys keeps cellular streaming fast, prevents offline flight downloads from serving stale or corrupted audio after a Format Swap, and guarantees tag edits never trigger cloud re-uploads.

### 3.1 Versioned Bucket Keying & Layout

Every audio object in R2 is keyed by **`(persistent_id, audio_version)`** — never by local filesystem path and never by `persistent_id` alone:

```text
raga-cloud/
├── audio/
│   └── <persistent_id>/<audio_version>.m4a   # Immutable 192 kbps AAC-LC, +faststart, no tags
├── artwork/
│   ├── thumb/<artwork_hash>.webp             # 64×64px WebP (copied from Raga's local cache)
│   └── full/<artwork_hash>.webp              # 512×512px WebP (copied from Raga's local cache)
├── waveforms/                                # Reserved for v2 (<persistent_id>/<audio_version>.json)
└── masters/                                  # Reserved for future opt-in lossless backup
```

- `<persistent_id>`: 16-char lowercase hex `tracks.persistent_id` (`/^[a-f0-9]{16}$/`).
- `<audio_version>`: first 16 lowercase hex chars of the SHA-256 hash of the encoded M4A bytes (`/^[a-f0-9]{16}$/`).
- `<artwork_hash>`: 32-char lowercase SHA-256 hex `tracks.artwork_hash` (`/^[a-f0-9]{32}$/`).

**Why `audio_version` is mandatory:** When a MediaHuman Format Swap or file replacement uploads new audio for an existing `persistent_id`, `audio_version` changes. Including it in the R2 key, desktop LRU cache filename (`{persistent_id}-{audio_version}.m4a`), and iOS offline filename (`{persistent_id}-{audio_version}.m4a`) guarantees:

- Every R2 object is **genuinely immutable forever** (`Cache-Control: private, max-age=31536000, immutable`).
- A resumed HTTP `Range` request can never mix bytes from two versions of a track.
- Desktop and iOS caches automatically invalidate on version change, and superseded versions are reclaimed by the daily stateless R2 cleanup job (§4.5).

### 3.2 Cloud Audio Encoding Spec

**192 kbps AAC-LC in an M4A container** is chosen for v1 so Apple's native `AVPlayer` on iOS, AirPods/AirPlay, and desktop Chromium all decode it in hardware with reliable byte-range seeking:

```bash
ffmpeg -i <input_path> \
  -vn \
  -map_metadata -1 \
  -c:a aac -b:a 192k -ar 44100 -ac 2 \
  -movflags +faststart \
  <temp_output>.m4a
```

- **`-movflags +faststart`**: Relocates the MP4 `moov` atom to the start of the file so iOS `AVPlayer` starts playback on the first byte-range request without seeking to EOF.
- **`-map_metadata -1 -vn`**: Strips embedded tags and cover art so audio payloads are pure media bytes; metadata lives in D1/SQLite and art lives deduplicated under `artwork/`.
- **Pass-through optimization**: If the source track is already `.m4a` with AAC bitrate `<= 256 kbps`, FFmpeg remuxes (`-c:a copy -movflags +faststart -map_metadata -1 -vn`) instead of re-encoding.

### 3.3 Storage & Cost Math (500 GB Lossless Library)

Assuming ~10,000 mixed AIFF/FLAC/MP3 tracks (~500 GB on SSD, 5.5 min average duration):

- **Cloud Audio (`audio/`):** `192 kbps = 24 KB/s = 1.44 MB/min` × `5.5 min` × `10,000 tracks` ≈ **~79 GB** (~6× smaller than the 500 GB lossless masters; matches ~790 MB per 100 tracks for offline iOS playlists).
- **WebP Artwork (`artwork/`):** ~100–150 MB (content-addressed, shared across albums).
- **Cloudflare R2 recurring cost:** 10 GB free tier + ~69 GB billable:
  - At current Standard rate ($0.015/GB-mo): **~$1.04/month** ($0 egress).
  - At 2027 Standard rate ($0.0185/GB-mo): **~$1.28/month** ($0 egress).
- **Cloudflare Worker + D1 recurring cost:** **$0/month** on the free tier for single-user sync traffic (subject to Workers Free's 10 ms CPU/request limit, measured in Phase 1a for batched reconcile and paged cleanup; if needed, Workers Paid is $5/month with a 30 s CPU limit).
- **iOS distribution cost:** **$99/year (~$8.25/month)** for the Apple Developer Program if distributing to your iPhone via TestFlight (the dominant recurring cost; avoidable only if sideloading via 7-day free Xcode provisioning).

---

## 4. Data Model & Sync Protocol

_Ties to Motivation (§1):_ One unified mutation path, audio-stream fingerprinting, and stateless R2 cleanup remove whole classes of special cases so you can listen, rate, and organize crates on your iPhone and trust that every edit merges cleanly with desktop changes without losing work or re-uploading unchanged audio.

### 4.1 Raga Desktop SQLite Extension (Migration v4)

Current `raga.db` is at Schema Version 3 (`track_tags_dirty_fields`). Cloud Audio adds **Migration v4 (`cloud_audio_sync_schema`)**:

```sql
CREATE TABLE IF NOT EXISTS cloud_sync_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Keys:
--   enabled              ('0' | '1')
--   worker_base_url      (e.g. 'https://raga-sync.<subdomain>.workers.dev')
--   device_id            (UUID generated once per desktop install)
--   last_cursor_rev      (monotonic integer cursor pulled from D1)
--   last_cursor_type     ('' | 'track' | 'playlist')
--   last_cursor_id       ('' | persistent_id)
--   last_sync_at         (ISO-8601)
--   initial_seed_done    ('0' | '1')
--   replace_pending      ('0' | '1' — set after Swinsian Replace import)
-- Note: Bearer token ciphertext is stored in cloud-token.enc via Electron safeStorage, NEVER in SQLite.

CREATE TABLE IF NOT EXISTS cloud_audio_state (
  track_persistent_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'uploading', 'synced', 'error')),
  source_audio_hash TEXT,         -- SHA-256 of decoded/demuxed audio stream (excluding tags & artwork)
  audio_version TEXT,             -- 16-char SHA-256 hex of uploaded M4A
  checked_mtime_ms INTEGER,       -- Last truncated file_mtime_ms whose streamhash was verified
  checked_size INTEGER,           -- Last file_size whose streamhash was verified
  cloud_bytes INTEGER,            -- Size of uploaded M4A in R2
  last_synced_at TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS cloud_artwork_state (
  artwork_hash TEXT PRIMARY KEY,
  thumb_synced INTEGER NOT NULL DEFAULT 0,
  full_synced INTEGER NOT NULL DEFAULT 0,
  last_synced_at TEXT
);

-- Single incremental write path for ALL desktop changes (written in the SAME transaction as each edit)
CREATE TABLE IF NOT EXISTS cloud_outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, -- Strict FIFO ordering (e.g. playlist create before adds)
  mutation_id TEXT NOT NULL UNIQUE,      -- Client UUID (idempotent on Worker)
  kind TEXT NOT NULL CHECK (kind IN (
    'track_ingest',
    'track_technical_update',
    'track_patch',
    'track_play_delta',
    'track_exclude',
    'track_restore',
    'track_delete',
    'playlist_upsert_meta',
    'playlist_add_tracks',
    'playlist_remove_tracks',
    'playlist_reorder_tracks',
    'playlist_smart_materialize',
    'playlist_delete'
  )),
  entity_persistent_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL               -- Client ISO-8601 timestamp (clamped server-side)
);
```

### 4.2 Audio Stream Fingerprinting (Replacing Fragile Timestamp Guards)

Instead of maintaining special-case timestamp guards across `tagService`, `artworkPipeline`, `relinkTrackFile`, and `formatSwapService`, Raga fingerprints the **audio stream itself** (excluding all ID3/Vorbis/MP4 tags and embedded cover art) using FFmpeg's built-in `streamhash` muxer:

```bash
ffmpeg -v error -i <input_path> -map 0:a:0 -c copy -f streamhash -hash sha256 -
```

How `(file_mtime_ms, file_size)` and `source_audio_hash` work together:

1. **Consistent `Math.trunc` mtime helper:** Introduce a shared `truncateMtimeMs(mtimeMs)` (`Math.trunc`) helper used across `reconcileScope`, `tagService`, `artworkPipeline`, and `importSwinsianXml`, and persist both `file_size` and `file_mtime_ms` after tag writes so unchanged files do not trigger needless re-hashing.
2. **Stat change only means "check this file":** Whenever a track's `(file_mtime_ms, file_size)` differs from `cloud_audio_state.(checked_mtime_ms, checked_size)` (or `status !== 'synced'`), `CloudSyncService` runs `streamhash` on the source file.
3. **Unchanged audio (tag edit, artwork replace, relink to identical file):** If `streamhash === source_audio_hash` and `status === 'synced'`, update `(checked_mtime_ms, checked_size)` in `cloud_audio_state` and **skip encoding and uploading**.
4. **Changed audio (new track, Format Swap, file replacement, or Restore after R2 GC):** If `streamhash !== source_audio_hash` or `status !== 'synced'`:
   - Capture `(preSize, preMtimeMs)` immediately before fingerprinting/encoding.
   - Encode 192 kbps M4A and compute `audio_version` (first 16 hex chars of SHA-256 of the M4A).
   - **Re-check `statSync(location)` after encoding:** if `(postSize, postMtimeMs)` no longer matches `(preSize, preMtimeMs)`, abort and re-queue so the stored `source_audio_hash` and uploaded M4A always correspond to the exact same file state.
   - Upload `audio/{persistent_id}/{audio_version}.m4a` and commit `(source_audio_hash, audio_version, checked_mtime_ms, checked_size, status = 'synced')`.
5. **Phase 1a Day-1 verification gate:** Verify `streamhash` behavior with the bundled `packages/raga-app/bin/ffmpeg-darwin-arm64` binary against real library MP3, AIFF, FLAC, and WAV files, and benchmark re-hashing latency after a large batch tag edit (e.g. 300 tracks).

### 4.3 Cloudflare D1 Schema (Control Plane)

```sql
CREATE TABLE sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- key = 'server_rev', value = '0' (incremented atomically inside every mutating transaction)
-- key = 'r2_gc_cursor', value = '' (resumable R2 list cursor for the daily cleanup cron)

CREATE TABLE reconcile_runs (
  reconcile_id TEXT PRIMARY KEY,
  expected_track_count INTEGER NOT NULL,
  expected_playlist_count INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'completed', 'abandoned')),
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE cloud_tracks (
  persistent_id TEXT PRIMARY KEY,
  excluded INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  reconcile_id TEXT,                         -- Last full-reconcile batch tag that touched this row
  audio_version TEXT,                        -- NULL until M4A is uploaded (or after R2 GC clears it)
  cloud_audio_bytes INTEGER,

  -- Technical readout (desktop-authoritative)
  format TEXT NOT NULL,
  bitrate INTEGER,
  sample_rate INTEGER,
  duration_ms INTEGER,

  -- Editable metadata
  title TEXT NOT NULL DEFAULT '',
  artist TEXT NOT NULL DEFAULT '',
  album TEXT NOT NULL DEFAULT '',
  album_artist TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '',
  grouping TEXT NOT NULL DEFAULT '',
  comments TEXT NOT NULL DEFAULT '',
  year INTEGER,
  track_number INTEGER,
  bpm REAL,
  rating INTEGER NOT NULL DEFAULT 0,
  play_count INTEGER NOT NULL DEFAULT 0,
  artwork_hash TEXT,
  date_added TEXT NOT NULL,

  -- Per-field LWW timestamps (JSON map of field -> server-clamped ISO-8601)
  field_updated_at_json TEXT NOT NULL DEFAULT '{}',
  server_rev INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_cloud_tracks_rev ON cloud_tracks(server_rev, persistent_id);

CREATE TABLE cloud_playlists (
  persistent_id TEXT PRIMARY KEY,
  deleted INTEGER NOT NULL DEFAULT 0,
  reconcile_id TEXT,                         -- Last full-reconcile batch tag that touched this row
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('manual', 'folder', 'smart')),
  parent_persistent_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  track_persistent_ids_json TEXT NOT NULL DEFAULT '[]', -- Ordered JSON array (manual or materialized smart)
  server_rev INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_cloud_playlists_rev ON cloud_playlists(server_rev, persistent_id);

CREATE TABLE applied_mutations (
  mutation_id TEXT PRIMARY KEY, -- Client UUID for idempotent retries
  device_id TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

-- Minimal state for stateless R2 cleanup: records when an unreferenced key was first observed
CREATE TABLE r2_unreferenced_since (
  r2_key TEXT PRIMARY KEY,
  first_unreferenced_at TEXT NOT NULL
);
```

### 4.4 Single Write Path, Conflict Rules & Anti-Looping

There is **one incremental write path** for all library changes (`cloud_outbox` / `pending_mutations` → `POST /v1/sync/mutations`), built in **Phase 1a** with desktop as the sole writer and extended to iOS writes in **Phase 2**. A separate batched full-library reconcile protocol (`POST /v1/sync/reconcile/{start,batch,finalize}`) handles initial library seed and Swinsian Replace imports.

1. **All local operations queue all side effects in the same SQLite transaction:**
   - **Track ingest (`reconcileScope`):** queues `track_ingest` (initial metadata + technical fields).
   - **External-app tag edits (`reconcileScope`):** when re-reading a modified file from disk, diff the merged values against the current `tracks` row and queue a `track_patch` containing **only the fields that actually changed** (plus `track_technical_update` if technical properties/artwork changed).
   - **User tag edits (`updateTrackTags`):** queues `track_patch` with the patched fields.
   - **Remove from library (`removeTracksFromLibrary`):** queues `track_exclude` in the same transaction. When the Worker applies `track_exclude` in D1, it sets `excluded = 1` **and removes that `persistent_id` from all manual playlists' `track_persistent_ids_json`** (bumping `server_rev` on affected playlists) — covering `removeTracksFromLibrary`, `mergeDuplicates`, and `removeWatchedFolder` in one rule and matching Raga's local behavior where restore does not bring back prior playlist memberships.
   - **Restore to library (`restoreTracksToLibrary`):** queues `track_restore` (sets `excluded = 0` in D1) **and always resets `cloud_audio_state.status = 'pending'`** in the same local transaction so desktop does not rely on a pull path in Phase 1a to discover whether R2 cleanup deleted the audio.
   - **Duplicate merge (`mergeDuplicates`):** in the same transaction, queues `playlist_add_tracks` for every playlist membership copied onto `keepTrack`, a `track_patch` for `keepTrack`'s merged `rating` / `bpm`, a `track_play_delta` for the summed play-count delta added to `keepTrack`, and `track_exclude` for every dropped track.
   - **Watched folder removal (`removeWatchedFolder` with `removeTracks: true`):** queues `track_exclude` for every bulk-excluded track in the same transaction.
   - **Format Swap (`applyFormatSwaps`):** queues `track_technical_update` for `oldTrack`, `playlist_add_tracks` for any merged memberships, and `track_delete` for the hard-deleted `newTrack.persistent_id`. (Audio re-upload is handled automatically by `streamhash`.)
   - **Playlist CRUD:** `playlists:create` / `update` queues `playlist_upsert_meta`; `addTracks` / `removeTracks` queues `playlist_add_tracks` / `playlist_remove_tracks`; `reorderTracks` queues `playlist_reorder_tracks`; `delete` queues `playlist_delete` before hard-deleting the local row.
   - **Smart playlists:** whenever evaluated counts/memberships change on desktop, queues `playlist_smart_materialize` with the ordered `track_persistent_ids`.
2. **Atomic D1 execution:** Every mutation in `POST /v1/sync/mutations` executes `INSERT INTO applied_mutations`, the row update, and the `sync_meta.server_rev` increment inside a **single D1 transaction/batch** so a retried request can never drop an edit or double-count a play.
3. **Field-level Last-Write-Wins + Server Clock Clamping:** For `track_patch`, the Worker clamps `effectiveTs = min(clientCreatedAt, serverNow)` so a device with a fast clock cannot permanently win future LWW comparisons. Each patched field applies only if `effectiveTs >= existingFieldUpdatedAt[field]`.
4. **Play Counts (Uniform Trigger + Exact Merge):**
   - **Desktop & iOS play trigger (Phase 2):** Add play-count tracking to Raga Desktop alongside iOS with one shared rule — playback crossing **50% of track duration or 30 seconds (whichever comes first), once per playback session** increments local `play_count` and queues `track_play_delta` (`+1`).
   - **Exact pull merge:** Once initial `play_count` is seeded via full reconcile or `track_ingest`, pulling a `cloud_tracks` row sets **`local.play_count = remote.play_count + sum(unsent local track_play_delta for this track)`** (never `MAX(local, remote)`).
5. **Manual Playlists, Safe Reorders & Offline Crate Creation on iOS (Phase 2):**
   - Both desktop and iOS emit op-based `playlist_add_tracks` and `playlist_remove_tracks`.
   - iOS creates new manual playlists offline by generating a random 16-char lowercase hex `persistent_id` locally and enqueueing `playlist_upsert_meta` (`kind: 'manual'`) before any dependent `playlist_add_tracks` in strict FIFO `seq` order. Desktop pull inserts new remote playlists into `raga.db` at the **top level** (`parent_id = NULL`, `origin = 'raga'`). Playlist rename and delete remain **desktop-only in v1**.
   - **Order-only `playlist_reorder_tracks` (no `base_server_rev` or `409`):** Reorders are always safe to apply in any state. When applying `playlist_reorder_tracks`, the Worker takes the submitted `track_persistent_ids` order, **ignores any tracks no longer present in the playlist**, and **appends any current playlist tracks missing from the submission in their existing order**. A reorder can never add or drop tracks, FIFO ordering handles desktop's own add-then-reorder sequences cleanly in Phase 1a without a pull path, and mobile adds are preserved automatically in Phase 2.
6. **Flush-Before-Pull & Unsent Local Edit Protection (Both Devices):**
   - Both desktop and iOS **always flush their outbox (`POST /v1/sync/mutations`) before calling `GET /v1/sync`**.
   - If any outbox entries remain unsent during a pull (e.g. partial failure or an edit made mid-pull), the pull applier **skips overwriting any track field that has an unsent `track_patch` in the local outbox**, and **reapplies any unsent `playlist_add_tracks` / `playlist_remove_tracks` ops on top of the pulled playlist membership**.
   - Desktop applies pulled changes through an internal `source: "cloud_pull"` write path that updates `raga.db` (merging changed tag fields into `tracks.tags_dirty_fields` with `tags_dirty = 1`) **without** inserting rows into `cloud_outbox`, preventing echo loops.

### 4.5 Batched Full-Library Reconcile, Swinsian "Replace" Imports & Resumable R2 Cleanup

- **Batched full-library reconcile (`POST /v1/sync/reconcile/{start,batch,finalize}`):**
  Used for the initial library seed and after a Swinsian `mode: "replace"` import so a ~10,000-track catalog never exceeds Cloudflare Workers Free's 10 ms CPU/request limit and an interrupted upload can never mark unreceived tracks deleted:
  1. **Hold back ordinary outbox mutations:** While a reconcile run is active (`initial_seed_done = '0'` or `replace_pending = '1'`), desktop pauses ordinary `cloud_outbox` flushes until `finalize` succeeds (normal local edits continue accumulating safely in `cloud_outbox` behind it).
  2. **`POST /v1/sync/reconcile/start`:** Registers a new `reconcile_id` in `reconcile_runs` with `{ expectedTrackCount, expectedPlaylistCount }`.
  3. **`POST /v1/sync/reconcile/batch`:** Desktop streams idempotent small batches (e.g. 100–250 tracks/playlists per request) tagged with `reconcile_id`. Every upserted row records `reconcile_id` (for Replace imports, resetting `field_updated_at` timestamps to the import timestamp so the freshly imported snapshot wins). Interrupted runs resume cleanly from the next batch or can be abandoned without hiding any existing cloud data.
  4. **`POST /v1/sync/reconcile/finalize`:** Verifies that the counts of rows in `cloud_tracks` and `cloud_playlists` tagged with `reconcile_id` match `(expectedTrackCount, expectedPlaylistCount)` (returning `409` if incomplete), marks any untagged rows `deleted = 1` (bumping `server_rev`), marks the run `completed`, and allows normal `cloud_outbox` flushing to resume.
- **Swinsian "Replace" import (`mode: "replace"`):**
  1. When Cloud Sync is enabled, Raga Desktop **flushes its outbox and pulls/applies any pending phone changes before running the Replace import** (if offline, the pre-replace confirmation dialog explicitly warns that unpulled phone edits will be superseded).
  2. Inside the Replace import transaction, Raga clears stale `cloud_outbox` rows referencing replaced track/playlist IDs and sets `cloud_sync_config.replace_pending = '1'`.
  3. **Explicit winner rule:** Because Replace is a user-confirmed reset to the imported Swinsian XML snapshot, **the freshly imported desktop snapshot wins** for tracks and playlists present in both, and desktop runs the batched `reconcile/{start,batch,finalize}` flow above on the next sync.
- **Resumable stateless R2 cleanup (Daily Cron Trigger `0 4 * * *`):**
  To stay within Workers Free's 10 ms CPU/request limit on large buckets, the cron processes **one bounded page per invocation** using `sync_meta.r2_gc_cursor`:
  1. Call `env.R2_BUCKET.list({ cursor: r2_gc_cursor, limit: 200 })` covering `audio/` and `artwork/`.
  2. For only the keys on this page, query D1 for which keys are **actively referenced** (`excluded = 0 AND deleted = 0 AND audio_version IS NOT NULL` for `audio/`, or referenced by an active track's `artwork_hash` for `artwork/`).
  3. Delete any key on this page from `r2_unreferenced_since` that is now actively referenced again (automatically handles Restore to Library or swapping back to an earlier audio hash with zero cancellation logic).
  4. Insert any unreferenced key on this page into `r2_unreferenced_since` (`INSERT OR IGNORE`, timestamp `now`).
  5. For unreferenced keys on this page past their grace period (**7 days** for keys still linked to an `excluded = 1` track; **24 hours** for superseded versions or `deleted = 1` tracks):
     - Re-verify no active track references the key, delete it from R2 via `env.R2_BUCKET.delete(keys)`, and remove it from `r2_unreferenced_since`.
     - If the deleted key was an `excluded = 1` track's current `audio_version`, **clear `cloud_tracks.audio_version = NULL` in D1** (bumping `server_rev`). Because `restoreTracksToLibrary` always resets `cloud_audio_state.status = 'pending'` locally, restoring a track after R2 GC always triggers a clean re-upload even in Phase 1a.
  6. Persist `r2_gc_cursor = listResult.truncated ? listResult.cursor : ''` in `sync_meta`.

### 4.6 Composite `server_rev` Paging

Because a batch reconcile or multi-row mutation can stamp multiple rows with the same `server_rev`, `GET /v1/sync` uses a composite cursor `(since_rev, after_type, after_id)` ordered strictly by `(server_rev ASC, entity_type ASC, persistent_id ASC)` across `cloud_tracks` (`entity_type = 'track'`) and `cloud_playlists` (`entity_type = 'playlist'`):

```sql
WHERE (server_rev > ?)
   OR (server_rev = ? AND entity_type > ?)
   OR (server_rev = ? AND entity_type = ? AND persistent_id > ?)
ORDER BY server_rev ASC, entity_type ASC, persistent_id ASC
LIMIT ?
```

The response returns `{ items, nextCursor: { rev, type, id }, hasMore }`. Clients persist `nextCursor` only after committing the page to local SQLite.

---

## 5. Cloudflare Worker HTTP API & Security

### 5.1 Authentication & Token Ownership Across Electron Processes

- **Private R2 bucket:** Public access is disabled on R2. All reads and writes authenticate through the Cloudflare Worker using a 256-bit random Bearer token stored as a Worker secret (`RAGA_API_TOKEN`), verified with `crypto.subtle.timingSafeEqual`.
- **macOS Desktop token flow (Main ↔ Utility, never Renderer):**
  - Electron's `safeStorage` is a **Main process** API that encrypts strings using a key held in macOS Keychain.
  - When the user enters or rotates the API token in Settings, the renderer sends it once to Main via `ipcRenderer.invoke("cloud:setApiToken", { token })`.
  - Main encrypts it with `safeStorage.encryptString(token)` and writes the ciphertext to `~/Library/Application Support/raga-app/cloud-token.enc` (mode `0600`). Plaintext is never written to `raga.db` or `localStorage`.
  - On utility process boot (and on token update), Main decrypts `cloud-token.enc` and delivers the plaintext token directly to the utility process over their private `MessageChannelMain` (`process.parentPort`). The renderer only ever receives `{ configured: boolean }`, never the token itself.
- **iOS token storage:** Stored in iOS Keychain via `expo-secure-store`, paired once via QR code or paste in Settings.

### 5.2 Endpoint Surface

| Method & Path                                          | Milestone                | Caller        | Purpose                                                                                                   |
| ------------------------------------------------------ | ------------------------ | ------------- | --------------------------------------------------------------------------------------------------------- |
| `GET /v1/health`                                       | M1                       | Desktop / iOS | Verify auth, Worker reachability, and current `server_rev`                                                |
| `GET /v1/sync?since_rev=&after_type=&after_id=&limit=` | M1                       | Desktop / iOS | Composite-cursor paginated delta pull of `cloud_tracks` and `cloud_playlists`                             |
| `POST /v1/sync/mutations`                              | M1 (desktop) → M2 (both) | Desktop / iOS | Single incremental write path: atomic, idempotent mutations for all track & playlist changes              |
| `POST /v1/sync/reconcile/start`                        | M1                       | Desktop       | Start a batched full-library reconcile (`reconcile_id`, expected counts) for initial seed or Replace      |
| `POST /v1/sync/reconcile/batch`                        | M1                       | Desktop       | Send an idempotent track/playlist batch tagged with `reconcile_id` (bounded for 10 ms Worker CPU limit)   |
| `POST /v1/sync/reconcile/finalize`                     | M1                       | Desktop       | Verify expected counts arrived, mark untagged rows `deleted = 1`, and release normal outbox flushing      |
| `PUT /v1/media/audio/:persistentId/:audioVersion`      | M1                       | Desktop       | Upload immutable M4A to `audio/{persistentId}/{audioVersion}.m4a` and update `cloud_tracks.audio_version` |
| `PUT /v1/media/artwork/:size/:hash`                    | M1                       | Desktop       | Upload WebP (`thumb` or `full`) to `artwork/{size}/{hash}.webp`                                           |
| `GET /v1/media/audio/:persistentId/:audioVersion`      | M1                       | iOS / Desktop | Authenticated HTTP `Range` (`206 Partial Content`) stream directly from R2 binding                        |
| `GET /v1/media/artwork/:size/:hash`                    | M1                       | iOS / Desktop | Serve WebP with `Cache-Control: private, max-age=31536000, immutable`                                     |

> **Streaming note:** Cloudflare Workers support native `Range` header pass-through on `env.R2_BUCKET.get(key, { range: req.headers })`, returning exact `Content-Range`, `Accept-Ranges: bytes`, and `Content-Length` headers directly from Cloudflare's edge with zero Worker buffering.

---

## 6. Raga Desktop Integration (`packages/raga-app`)

### 6.1 Background Cloud Audio Sync Worker (`src/server/cloud/cloudSyncService.ts`)

Lives in the utility process alongside `WatcherManager` and `WantlistSyncScheduler`:

- **Trigger points:** App boot (if enabled), `VolumeStatusMonitor` `offline → online` transitions, end of `reconcileScope` passes, manual **Sync Now** button, and periodic sync (every 5 minutes while active).
- **Bounded concurrency:** Max **2 concurrent FFmpeg hash/encode jobs** + **4 concurrent R2 uploads** so laptop thermals and audio playback remain unaffected.
- **Audio check/upload queue query:** Selects tracks from `tracks LEFT JOIN cloud_audio_state` where `excluded = 0`, `file_status = 'ok'`, track volume is online, and:
  `checked_mtime_ms IS NULL OR checked_size IS NULL OR checked_mtime_ms != file_mtime_ms OR checked_size != file_size OR status != 'synced'`.
  Each candidate runs `streamhash` first (§4.2) — matching hashes immediately update `(checked_mtime_ms, checked_size)` and skip encoding/upload.
- **Resumable progress:** Closing the lid or unplugging the SSD aborts in-flight jobs cleanly and resumes on next launch. Pushes `CLOUD_SYNC_STATUS_CHANGED` (`{ syncedCount, pendingCount, errorCount, isSyncing, lastSyncAt }`) to a compact sidebar footer status pill.

### 6.2 SSD-Less Desktop Playback Fallback (`audioFilesServer.ts`)

In `handleGetAudioByTrackId` (`packages/raga-app/src/server/audioFilesServer.ts`):

1. If the track's volume is **online** and the local master file exists → serve local master as today.
2. If the track's volume is **offline** (currently returns `409 Volume offline`):
   - Read `audio_version` from `cloud_audio_state` for `track.persistent_id`.
   - Check local versioned cache (`~/Library/Application Support/raga-app/cloud-cache/{persistent_id}-{audio_version}.m4a`). If present, serve immediately via `streamFileWithRange` (`audio/mp4`).
   - Otherwise, if Cloud Sync is configured and `audio_version` is non-null, stream from `GET {worker_base_url}/v1/media/audio/{persistent_id}/{audio_version}` (forwarding `Range` for instant playback while background-caching into the LRU cache, default cap 5 GB, pruning old `{persistent_id}-*` versions automatically).
   - Otherwise, return `409 Volume offline` as today.

---

## 7. Custom iOS Companion App Architecture (React Native / Expo)

_Ties to Motivation (§1):_ Building a focused Expo app lets us combine native iOS background audio and one-tap flight downloads with a DJ-specific Quick Triage sheet and offline crate creation tailored to rating and organizing while listening.

### 7.1 Stack & Core Modules

- **Framework:** Expo (React Native + TypeScript), sharing domain types (`TrackFormat`, triage patch shapes, sync DTOs) with `@adahiya/raga-types`.
- **Local Metadata Store:** `expo-sqlite` holding a local mirror of `cloud_tracks`, `cloud_playlists`, `offline_downloads` (keyed by `(persistent_id, audio_version)`), and `pending_mutations` (Milestone 2, with strict FIFO `seq`). App launch renders directly from SQLite in <200 ms, even in airplane mode.
- **Audio Engine:** `react-native-track-player` (or `expo-audio`) configured with `UIBackgroundModes: ["audio"]` for background playback, lock-screen artwork, and AirPods controls. Plays `file://{documentDirectory}/offline/{persistentId}-{audioVersion}.m4a` when downloaded, falling back to `GET /v1/media/audio/{persistentId}/{audioVersion}` with Bearer auth for instant Range streaming.
- **Offline Download Manager:** Uses `expo-file-system` background downloads. Toggling **Download** on any playlist queues all uncached `(persistent_id, audio_version)` files (~790 MB per 100 tracks), automatically replaces files when a track's `audio_version` advances, and garbage-collects files when no downloaded playlist references them anymore.
- **Offline Mutation Outbox (Milestone 2):** Every rating, tag edit, play delta, new manual playlist creation, or playlist add/remove writes optimistically to local SQLite and inserts a FIFO row into `pending_mutations`, flushing to `POST /v1/sync/mutations` before every pull.

### 7.2 Minimal Screen Map

1. **Library Tab (M1):** `All Tracks`, `Recently Added`, `Playlists` (collapsible folder tree, manual playlists, and read-only materialized smart playlists), plus instant local search (artist, title, genre, comments).
2. **Playlist / Track List Screen (M1):** Compact rows (artwork thumbnail, title, artist, BPM + rating stars), sort options (Date Added, Artist, BPM, Rating), and a **Download for Offline** toggle in the playlist header.
3. **Mini Player + Now Playing Sheet (M1 playback → M2 Quick Triage):**
   - _M1:_ Playback controls, scrub bar, elapsed/remaining time, BPM & format pill.
   - _M2:_ Interactive **5-star rating** bar, **Add to Playlist…** multi-select picker (with **"+ New playlist"** working offline), and quick-edit fields for **Genre**, **Grouping**, and **Comments**.
4. **Settings Screen (M1):** Worker URL, Bearer token (QR / paste into Keychain), sync status + **Sync Now**, and Offline Storage manager (used GB + clear cache).

---

## 8. Phased Implementation Roadmap (Read-Only First → Editing Immediately After)

Per motivation (§1), **Milestone 1 delivers a usable read-only iOS & SSD-less desktop listening experience first** while locking in every durable foundation (`persistent_id` + `audio_version` keys, single-path `cloud_outbox` + `POST /v1/sync/mutations` with desktop as sole writer, `streamhash` fingerprinting, composite `server_rev` paging, delete/Replace sync, and stateless R2 cleanup). **Milestone 2** then enables mobile writes, offline crate creation, and desktop `cloud_pull` on the exact same protocol.

| Phase                                                                                             | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Primary Deliverable                                                                      | Exit Criteria                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase 1a: Cloudflare Backend & Desktop Upload / Fallback (Read-Only Phone, Single Write Path)** | Day-1 `ffmpeg-darwin-arm64` `streamhash` smoke & batch-tag benchmark; Wrangler project (`raga-cloud-worker`), D1 schema, R2 binding, Bearer auth + Main-process `safeStorage` token flow, composite `server_rev` paging, `POST /v1/sync/mutations` (desktop sole writer, including `track_restore`, `track_exclude` playlist removal, and order-only `playlist_reorder_tracks`), batched `POST /v1/sync/reconcile/{start,batch,finalize}`, versioned `/v1/media/audio/:persistentId/:audioVersion` Range streaming, daily resumable paged R2 GC cron (`r2_unreferenced_since` + `r2_gc_cursor`), Worker Free 10 ms CPU measurement, `raga.db` Migration v4 (`cloud_outbox`, `cloud_audio_state`, `cloud_artwork_state`), shared `truncateMtimeMs` helper, `CloudSyncService` (`streamhash` + 192k M4A + R2 upload), external-app tag diffing in `reconcileScope`, remove/restore, duplicate-merge & watched-folder-remove outbox emissions, `audioFilesServer.ts` versioned R2 fallback + LRU cache | Deployed Worker + D1 + R2 and Raga Desktop syncing all library changes & playing offline | Bundled `ffmpeg-darwin-arm64` `streamhash` verified on real MP3/AIFF/FLAC/WAV + batch-tag latency acceptable; batched reconcile and paged R2 cleanup measured against Workers Free 10 ms CPU limit (and interrupted reconcile never hides existing tracks); authenticated Range requests return `206` from R2; composite paging never skips rows across batch boundaries; unplugging SSD plays synced tracks from desktop cache; **tag edits, artwork embeds, and relinks to identical audio skip re-upload via `streamhash`, while Format Swap and replaced files (including with pending `tags_dirty = 1`) encode/upload a new `audio_version`**; desktop tag edits (including external-app tag changes), playlist edits (including add-then-reorder in one outbox), remove/restore (`track_exclude` drops manual playlist memberships; `track_restore` sets `excluded = 0` and resets `cloud_audio_state` to `pending`), duplicate merges, folder removals, deletes, and Swinsian Replace imports propagate cleanly to D1; resumable stateless R2 cron deletes expired unreferenced blobs, never deletes re-referenced keys, and clears `audio_version` on delete |
| **Phase 1b: iOS Companion App — Read-Only Listening & Offline Downloads**                         | Expo app with `expo-sqlite` mirror, composite-cursor delta sync, native background audio player (`AVPlayer` + lock-screen/AirPods), versioned offline playlist download manager, Library/Track List/Now Playing/Settings screens (including read-only materialized smart playlists)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Working TestFlight / iOS build streaming & downloading your real library                 | Instant offline launch; smooth cellular streaming & scrubbing; downloaded playlist plays in airplane mode; desktop edits & Format Swaps appear on next sync and cleanly replace cached audio                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Phase 2: Rating & Organizing on the Go (Two-Way Sync)**                                         | iOS `pending_mutations` FIFO outbox, desktop `cloud_pull` anti-loop write path merging into `tags_dirty_fields`, desktop + iOS uniform `play_count` trigger & `remote + sum(unsent)` merge, flush-before-pull + unsent-field/playlist protection on both devices, iOS Quick Triage sheet (5-star rating, Genre/Grouping/Comments, Add to Playlist + **"+ New playlist"** offline crate creation)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Full listen-and-organize DJ loop on iPhone synced back to SSD masters                    | Simultaneous BPM edit on Mac + rating on iPhone merge without clobbering; **a crate created and filled in airplane mode on iOS appears at top level on desktop with all its tracks**; **pulling while local edits are unsent never overwrites unsent fields or drops unsent playlist ops**; **tags edited in an external app on Mac propagate to iOS**; phone playlist add survives desktop order-only reorder (appended cleanly without `409`); retried play deltas never double-count; mobile tag edits appear in Raga Desktop with `tags_dirty = 1` and flush to lossless SSD files on reconnect without re-uploading M4A                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Phase 3 (Future v2)**                                                                           | Precomputed `waveforms/{persistent_id}/{audio_version}.json` + interactive waveform scrub bar, CarPlay support, mobile Discovery/Wantlist capture, optional `masters/` offsite backup toggle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Incremental v2 upgrades on the same R2/D1 foundation                                     | Zero breaking changes to v1 R2 layout or D1 sync protocol                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
