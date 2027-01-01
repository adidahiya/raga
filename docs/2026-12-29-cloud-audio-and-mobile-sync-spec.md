# Raga Cloud Audio & Mobile Sync — System Design & Technical Spec

**Date:** 2026-12-29
**Status:** Draft Ready for Review (Revised per PR #522 Review)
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

The primary goal is a **mobile experience for listening to DJ crates away from the desk, and rating and organizing tracks while listening**. Listening and organizing are one continuous workflow, not two separate use cases: hearing a track on a walk or flight is the exact moment you want to give it 4 stars, drop it into a gig crate, or jot a quick genre/energy note that flows back into `raga.db` and your Rekordbox export.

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

1. **Read-only listening first** (desktop Cloud Audio upload + SSD-less desktop playback + iOS browsing, streaming, and offline playlist downloads) — putting the app in your pocket quickly while locking in the durable foundations (`persistent_id` keying, versioned audio keys, `server_rev` paging, delete sync, and the fixed tag-flush guard).
2. **Rating & organizing immediately after** (mobile triage edits, unified outbox, and field-level/playlist conflict rules) — completing the core DJ workflow.

**How we'll know it worked:**

- You can grab your iPhone before a flight or commute, download a gig crate in one tap, and listen to and organize tracks without touching your laptop or SSD.
- When you next open Raga Desktop and plug in the HFS+ SSD, every rating, tag, and playlist membership change made on your phone is already reflected in `raga.db` and flushes cleanly into your lossless master files for Rekordbox export without re-uploading audio to the cloud.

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
│  • CloudSyncService: FFmpeg → 192k M4A + R2/D1 sync       │
│  • audioFilesServer: local SSD → fallback to R2 cache     │
└─────────────────────────┬─────────────────────────────────┘
                          │ HTTPS (Bearer token)
                          ▼
┌───────────────────────────────────────────────────────────┐
│  Cloudflare (Serverless, Single-User)                     │
│  • Worker API: auth, delta sync, HTTP Range streaming     │
│  • D1 (SQLite): tracks, playlists, monotonic server_rev   │
│  • R2 ($0 egress): audio/, artwork/thumb/, artwork/full/  │
│  • Cron Trigger: R2 orphan/superseded blob garbage collect│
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

- **Milestone 1 (Read-only listening):**
  - Background Cloud Audio transcode & upload worker in Raga Desktop (192 kbps M4A via bundled Apple Silicon FFmpeg + WebP artwork to R2).
  - Serverless Cloudflare backend (Worker + D1 + R2 + GC cron) with one-way desktop push, composite `server_rev` delta pull, versioned audio keys, and delete propagation.
  - SSD-less desktop playback fallback in `audioFilesServer.ts` (transparently streams and LRU-caches versioned Cloud Audio when the SSD is offline).
  - iOS Companion App: browse `All Tracks`, `Recently Added`, manual `Playlists`/folders, **read-only materialized Smart Playlists**, instant local search, native background playback (Range streaming, scrubbing, lock-screen artwork, AirPods controls), and one-tap **Download Playlist** for offline flights.
- **Milestone 2 (Rating & organizing):**
  - Unified `cloud_outbox` + `POST /v1/sync/mutations` on both desktop and iOS with field-level LWW, additive play-count deltas, and op-based manual playlist membership.
  - iOS Quick Triage sheet: **5-star rating**, **add/remove from manual playlists**, and quick edits to **Genre**, **Grouping**, and **Comments**.
  - Clean round-trip back to SSD: mobile tag edits enter desktop `raga.db` with `tags_dirty = 1` + merged `tags_dirty_fields`, flushing to lossless files on reconnect without re-uploading audio.

> **Settled choice on Smart Playlists (v1):** Smart Playlists are **synced read-only as materialized ordered track lists**. Raga Desktop evaluates smart playlists via its existing SQL compiler and pushes their `track_persistent_ids_json` to D1; the iOS app displays, plays, and downloads them just like manual playlists, while rule editing remains desktop-only in v1.

### Explicitly Out of Scope (v1 — Deferred to v2+)

- Uploading lossless `masters/` to R2 (bucket layout reserves `masters/` for future opt-in offsite backup).
- Waveform peak precomputation (`waveforms/`) and interactive waveform scrubbing on iOS.
- Smart Playlist rule editing on iOS.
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

**Why `audio_version` is mandatory:** When a MediaHuman Format Swap or file replacement uploads new audio for an existing `persistent_id`, the `audio_version` changes. Because the version is part of the R2 key, the desktop LRU cache filename (`{persistent_id}-{audio_version}.m4a`), and the iOS offline filename (`{persistent_id}-{audio_version}.m4a`):

- Every R2 object is **genuinely immutable forever** (`Cache-Control: private, max-age=31536000, immutable`).
- A resumed HTTP `Range` request can never mix bytes from two different versions of a track.
- Desktop and iOS caches automatically invalidate on version change without stale-audio bugs, and the superseded `{old_version}.m4a` object is queued for R2 garbage collection (§4.5).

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
- **Cloudflare Worker + D1 recurring cost:** **$0/month** on the free tier for single-user sync traffic.
- **iOS distribution cost:** **$99/year (~$8.25/month)** for the Apple Developer Program if distributing to your iPhone via TestFlight (the dominant recurring cost; avoidable only if sideloading via 7-day free Xcode provisioning).

---

## 4. Data Model & Sync Protocol

_Ties to Motivation (§1):_ A unified mutation outbox and field-level merge let you rate and organize tracks on your iPhone while away from your desk and trust that every edit merges cleanly with desktop changes and flushes to your SSD masters without losing work or re-uploading audio.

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
--   replace_pending      ('0' | '1' — set after Swinsian Replace import)
-- Note: Bearer token ciphertext is stored in cloud-token.enc via Electron safeStorage, NEVER in SQLite.

CREATE TABLE IF NOT EXISTS cloud_audio_state (
  track_persistent_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'uploading', 'synced', 'error')),
  audio_version TEXT,             -- 16-char SHA-256 hex of uploaded M4A
  synced_audio_mtime_ms INTEGER,  -- Source mtime when M4A was encoded
  synced_audio_size INTEGER,      -- Source file_size when M4A was encoded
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

-- Unified desktop outbox (written in the SAME transaction as every local edit/delete)
CREATE TABLE IF NOT EXISTS cloud_outbox (
  mutation_id TEXT PRIMARY KEY,   -- Client UUID (idempotent on Worker)
  kind TEXT NOT NULL CHECK (kind IN (
    'track_patch',
    'track_play_delta',
    'track_exclude',
    'track_delete',
    'playlist_upsert_meta',
    'playlist_add_tracks',
    'playlist_remove_tracks',
    'playlist_reorder_tracks',
    'playlist_delete'
  )),
  entity_persistent_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,     -- Typed mutation payload (includes field patch or track_persistent_ids)
  base_server_rev INTEGER,        -- Required for playlist_reorder_tracks conflict detection
  created_at TEXT NOT NULL        -- Client ISO-8601 timestamp (clamped server-side)
);

CREATE INDEX IF NOT EXISTS idx_cloud_outbox_created ON cloud_outbox(created_at ASC);
```

### 4.2 Critical Invariant: Tag-Flush Guard Without Hiding Real Audio Changes

When Raga Desktop writes tags back to a local audio file (`updateTrackTags` or `flushDirtyTagsForVolumes`), the file's `(file_size, file_mtime_ms)` changes on disk even though the audio payload is unchanged. However, naively advancing `synced_audio_mtime_ms` on every tag flush would **hide real audio changes** in two cases:

1. **`formatSwapService.applyFormatSwaps`** sets `tags_dirty = 1` on the swapped track and immediately calls `flushDirtyTagsForVolumes`.
2. **A file is replaced on disk while `tags_dirty = 1`**, because `reconcileScope` flushes dirty tags before walking the directory.

**Required Implementation Rules (Milestone 1):**

1. **Update both `file_size` and `file_mtime_ms`:** Update `updateTrackTags` and `flushDirtyTagsForVolumes` in `packages/raga-app/src/server/tags/tagService.ts` to capture and persist **both** `stats.size` and `Math.round(stats.mtimeMs)` after writing tags (currently only `file_mtime_ms` is updated).
2. **Strict pre-write stat match:** Immediately **before** calling `node-taglib-sharp` to write tags, `statSync(track.location)` to read `(preSize, preMtimeMs)`. Only if `cloud_audio_state.status === 'synced'` **AND** `preSize === synced_audio_size` **AND** `preMtimeMs === synced_audio_mtime_ms` may the post-write commit advance `cloud_audio_state.(synced_audio_size, synced_audio_mtime_ms)` to `(postSize, postMtimeMs)`. If the pre-write stat did not match (meaning the file on disk was already replaced before the flush), `cloud_audio_state` is left untouched (or marked `pending`), guaranteeing the new audio gets re-encoded and uploaded.
3. **Explicit Format Swap invalidation:** Inside `formatSwapService.applyFormatSwaps`'s transaction (before `flushDirtyTagsForVolumes` runs), explicitly set `cloud_audio_state.status = 'pending'`, `synced_audio_mtime_ms = NULL`, `synced_audio_size = NULL` for `oldTrack.persistent_id` (and enqueue a `track_delete` outbox row for the hard-deleted `newTrack.persistent_id`).
4. **Queue compares both size and mtime:** The Cloud Audio upload queue (§6.1) checks `synced_audio_mtime_ms IS NULL OR synced_audio_size IS NULL OR synced_audio_mtime_ms != file_mtime_ms OR synced_audio_size != file_size`.

### 4.3 Cloudflare D1 Schema (Control Plane)

```sql
CREATE TABLE sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- key = 'server_rev', value = '0' (incremented atomically inside every mutating transaction)

CREATE TABLE cloud_tracks (
  persistent_id TEXT PRIMARY KEY,
  excluded INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,        -- 1 for hard-deleted rows (e.g. merged Format Swap temp row)
  audio_version TEXT,                        -- NULL until M4A is uploaded; 16-char SHA-256 hex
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

CREATE TABLE r2_gc_queue (
  r2_key TEXT PRIMARY KEY,
  delete_after TEXT NOT NULL,   -- ISO-8601 (7 days for excluded tracks, 24h for superseded audio_version)
  reason TEXT NOT NULL
);

CREATE INDEX idx_r2_gc_delete_after ON r2_gc_queue(delete_after);
```

### 4.4 Unified Mutation Model, Conflict Rules & Anti-Looping

To prevent desktop pushes from clobbering mobile edits, **both Raga Desktop and the iOS app send editable metadata and manual playlist membership changes through the exact same `POST /v1/sync/mutations` endpoint** (backed by `cloud_outbox` on desktop and `pending_mutations` on iOS):

1. **Clear separation between `desktop-push` and `mutations`:**
   - `POST /v1/sync/desktop-push` is strictly for **desktop-authoritative structural & ingest facts**: inserting newly ingested tracks (initial metadata seed only), updating technical audio properties (`format`, `bitrate`, `sample_rate`, `duration_ms`, `artwork_hash`), and pushing materialized Smart Playlist track lists. It **never** overwrites existing manual playlist `track_persistent_ids_json`, `play_count`, or any editable track field that already has a `field_updated_at` timestamp in D1.
   - `POST /v1/sync/mutations` handles **all user edits from either device** (`track_patch`, `track_play_delta`, `track_exclude`, `track_delete`, `playlist_upsert_meta`, `playlist_add_tracks`, `playlist_remove_tracks`, `playlist_reorder_tracks`, `playlist_delete`).
2. **Atomic D1 execution:** Every mutation in `POST /v1/sync/mutations` executes `INSERT INTO applied_mutations`, the row update, and the `sync_meta.server_rev` increment inside a **single D1 transaction/batch** (`env.DB.batch([...])` guarded by `NOT EXISTS` / `changes() = 1` semantics, or atomic batching per mutation) so a retried request can never drop an edit or double-count a play.
3. **Field-level Last-Write-Wins + Server Clock Clamping:** For `track_patch`, the Worker clamps `effectiveTs = min(clientCreatedAt, serverNow)` so a device with a skewed future clock can never permanently win future edits. For each field in `patch`, D1 applies the value only if `effectiveTs >= existingFieldUpdatedAt[field]`. A BPM edit on Mac and a 5-star rating on iPhone merge cleanly regardless of sync order.
4. **Play Count (Additive Deltas):** Both desktop and iOS emit `track_play_delta` (`+1`) into their outboxes. On pull, desktop sets `tracks.play_count = MAX(local.play_count, remote.play_count)` (accounting for any un-flushed local play deltas in `cloud_outbox`) so plays from neither device are ever lost.
5. **Manual Playlists (Op-Based Membership + Stale Reorder Guard):**
   - Both desktop and iOS emit `playlist_add_tracks` and `playlist_remove_tracks` (idempotent set operations preserving `UNIQUE(playlist_id, track_id)`).
   - Desktop `playlist_reorder_tracks` carries `base_server_rev` (the playlist's last pulled `server_rev`). If `cloud_playlists.server_rev > base_server_rev`, the Worker returns `409 Conflict` with the current playlist state; desktop pulls, preserves any tracks added from mobile (appending them at the end), and retries cleanly.
6. **Zero Echo Loops on Pull:** When Raga Desktop pulls changes from `GET /v1/sync`, it applies them via an internal `source: "cloud_pull"` write path that updates `raga.db` (and merges changed tag fields into `tracks.tags_dirty_fields` with `tags_dirty = 1`) **without** inserting rows into `cloud_outbox`.

### 4.5 Deletes, Swinsian "Replace" Imports & R2 Garbage Collection

- **Playlist deletion:** `playlists:delete` writes a `playlist_delete` row into `cloud_outbox` inside the same SQLite transaction before hard-deleting the local playlist row.
- **Track removal & duplicate merge:** `tracks:removeFromLibrary` (`excluded = 1`) and `duplicates:merge` write `track_exclude` into `cloud_outbox`. Restoring a track (`tracks:restoreToLibrary`) writes a `track_patch` with `excluded = 0` and cancels any pending `r2_gc_queue` entry for its audio key.
- **Format Swap temp-row deletion:** `formatSwapService.applyFormatSwaps` writes `track_delete` for the hard-deleted `newTrack.persistent_id` into `cloud_outbox`.
- **Swinsian "Replace" import (`mode: "replace"`):** Because a Replace import wipes `tracks` and `playlists` (and natively ingested tracks can get new `persistent_id`s), the importer sets `cloud_sync_config.replace_pending = '1'`. On the next sync, desktop pushes the newly imported catalog and calls `POST /v1/sync/reconcile-replace` with the complete set of active track & playlist `persistent_id`s. D1 marks any omitted tracks `deleted = 1` and omitted playlists `deleted = 1` (bumping `server_rev`) and enqueues their R2 keys into `r2_gc_queue`.
- **R2 Cleanup Cron:** Whenever a track is marked `excluded = 1` (7-day grace period in case of Restore) or `deleted = 1` / superseded by a new `audio_version` (24-hour grace period for in-flight streams), the Worker inserts the old R2 key into `r2_gc_queue`. A daily Cloudflare Worker Cron Trigger (`0 4 * * *`) deletes expired keys from R2 via `env.R2_BUCKET.delete(keys)` and purges unreferenced `artwork/` hashes.

### 4.6 Composite `server_rev` Paging

If a batch push assigns the same `server_rev` to multiple rows, naive `WHERE server_rev > since LIMIT N` paging would slice a batch in half and permanently skip the remainder.

**Paging Contract:** `GET /v1/sync` accepts a composite cursor `(since_rev, after_type, after_id)` and returns rows ordered strictly by `(server_rev ASC, entity_type ASC, persistent_id ASC)` across `cloud_tracks` (`entity_type = 'track'`) and `cloud_playlists` (`entity_type = 'playlist'`):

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

| Method & Path                                          | Milestone | Caller        | Purpose                                                                                                                                      |
| ------------------------------------------------------ | --------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/health`                                       | M1        | Desktop / iOS | Verify auth, Worker reachability, and current `server_rev`                                                                                   |
| `GET /v1/sync?since_rev=&after_type=&after_id=&limit=` | M1        | Desktop / iOS | Composite-cursor paginated delta pull of `cloud_tracks` and `cloud_playlists`                                                                |
| `POST /v1/sync/desktop-push`                           | M1        | Desktop       | Batch upsert ingested tracks, technical fields, artwork hashes, and materialized smart playlists                                             |
| `POST /v1/sync/reconcile-replace`                      | M1        | Desktop       | Mark tracks/playlists absent after a Swinsian Replace import as `deleted = 1` and enqueue R2 GC                                              |
| `PUT /v1/media/audio/:persistentId/:audioVersion`      | M1        | Desktop       | Upload immutable M4A to `audio/{persistentId}/{audioVersion}.m4a`, update `cloud_tracks.audio_version`, enqueue old version in `r2_gc_queue` |
| `PUT /v1/media/artwork/:size/:hash`                    | M1        | Desktop       | Upload WebP (`thumb` or `full`) to `artwork/{size}/{hash}.webp`                                                                              |
| `GET /v1/media/audio/:persistentId/:audioVersion`      | M1        | iOS / Desktop | Authenticated HTTP `Range` (`206 Partial Content`) stream directly from R2 binding                                                           |
| `GET /v1/media/artwork/:size/:hash`                    | M1        | iOS / Desktop | Serve WebP with `Cache-Control: private, max-age=31536000, immutable`                                                                        |
| `POST /v1/sync/mutations`                              | M2        | iOS / Desktop | Apply atomic, idempotent triage & playlist mutations (`track_patch`, `track_play_delta`, `playlist_*`, `track_exclude`/`delete`)             |

> **Streaming note:** Cloudflare Workers support native `Range` header pass-through on `env.R2_BUCKET.get(key, { range: req.headers })`, returning exact `Content-Range`, `Accept-Ranges: bytes`, and `Content-Length` headers directly from Cloudflare's edge with zero Worker buffering.

---

## 6. Raga Desktop Integration (`packages/raga-app`)

### 6.1 Background Cloud Audio Sync Worker (`src/server/cloud/cloudSyncService.ts`)

Lives in the utility process alongside `WatcherManager` and `WantlistSyncScheduler`:

- **Trigger points:** App boot (if enabled), `VolumeStatusMonitor` `offline → online` transitions, end of `reconcileScope` passes, manual **Sync Now** button, and periodic sync (every 5 minutes while active).
- **Bounded concurrency:** Max **2 concurrent FFmpeg encodes** + **4 concurrent R2 uploads** so laptop thermals and audio playback remain unaffected.
- **Upload queue query:** Selects tracks from `tracks LEFT JOIN cloud_audio_state` where `excluded = 0`, `file_status = 'ok'`, track volume is online, and:
  `synced_audio_mtime_ms IS NULL OR synced_audio_size IS NULL OR synced_audio_mtime_ms != file_mtime_ms OR synced_audio_size != file_size OR status = 'pending'`.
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

_Ties to Motivation (§1):_ Building a focused Expo app lets us combine native iOS background audio and one-tap flight downloads with a DJ-specific Quick Triage sheet tailored to rating, tagging, and crate-building while listening.

### 7.1 Stack & Core Modules

- **Framework:** Expo (React Native + TypeScript), sharing domain types (`TrackFormat`, triage patch shapes, sync DTOs) with `@adahiya/raga-types`.
- **Local Metadata Store:** `expo-sqlite` holding a local mirror of `cloud_tracks`, `cloud_playlists`, `offline_downloads` (keyed by `(persistent_id, audio_version)`), and `pending_mutations` (Milestone 2). App launch renders directly from SQLite in <200 ms, even in airplane mode.
- **Audio Engine:** `react-native-track-player` (or `expo-audio`) configured with `UIBackgroundModes: ["audio"]` for background playback, lock-screen artwork, and AirPods controls. Plays `file://{documentDirectory}/offline/{persistentId}-{audioVersion}.m4a` when downloaded, falling back to `GET /v1/media/audio/{persistentId}/{audioVersion}` with Bearer auth for instant Range streaming.
- **Offline Download Manager:** Uses `expo-file-system` background downloads. Toggling **Download** on any playlist queues all uncached `(persistent_id, audio_version)` files (~790 MB per 100 tracks), automatically replaces files when a track's `audio_version` advances, and garbage-collects files when no downloaded playlist references them anymore.
- **Offline Mutation Outbox (Milestone 2):** Every rating, tag edit, play delta, or playlist add/remove writes optimistically to local SQLite and inserts a row into `pending_mutations`, flushing to `POST /v1/sync/mutations` whenever online.

### 7.2 Minimal Screen Map

1. **Library Tab (M1):** `All Tracks`, `Recently Added`, `Playlists` (collapsible folder tree, manual playlists, and read-only materialized smart playlists), plus instant local search (artist, title, genre, comments).
2. **Playlist / Track List Screen (M1):** Compact rows (artwork thumbnail, title, artist, BPM + rating stars), sort options (Date Added, Artist, BPM, Rating), and a **Download for Offline** toggle in the playlist header.
3. **Mini Player + Now Playing Sheet (M1 playback → M2 Quick Triage):**
   - _M1:_ Playback controls, scrub bar, elapsed/remaining time, BPM & format pill.
   - _M2:_ Interactive **5-star rating** bar, **Add to Playlist…** multi-select picker, and quick-edit fields for **Genre**, **Grouping**, and **Comments**.
4. **Settings Screen (M1):** Worker URL, Bearer token (QR / paste into Keychain), sync status + **Sync Now**, and Offline Storage manager (used GB + clear cache).

---

## 8. Phased Implementation Roadmap (Read-Only First → Editing Immediately After)

Per motivation (§1), **Milestone 1 delivers a usable read-only iOS & SSD-less desktop listening experience first** while locking in every durable foundation (`persistent_id` + `audio_version` keys, composite `server_rev` paging, delete/Replace sync, R2 GC cron, and the fixed tag-flush guard). **Milestone 2** then layers rating, tagging, and playlist organizing on top without any breaking schema or bucket changes.

| Phase                                                                     | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Primary Deliverable                                                                  | Exit Criteria                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase 1a: Cloudflare Backend & Desktop Upload / Fallback (Read-Only)**  | Wrangler project (`raga-cloud-worker`), D1 schema, R2 binding, Bearer auth + Main-process `safeStorage` token flow, composite `server_rev` paging, `/v1/sync/desktop-push`, `/v1/sync/reconcile-replace`, versioned `/v1/media/audio/:persistentId/:audioVersion` Range streaming, R2 GC cron, `raga.db` Migration v4, `CloudSyncService` (FFmpeg 192k M4A + R2 upload), fixed tag-flush guard (`file_size` + `file_mtime_ms` pre-write match) & Format Swap invalidation, `audioFilesServer.ts` versioned R2 fallback + LRU cache | Deployed Worker + D1 + R2 and Raga Desktop uploading Cloud Audio and playing offline | Authenticated Range requests return `206` from R2; composite paging never skips rows across batch boundaries; unplugging SSD plays synced tracks from desktop cache; **tag edit on unchanged file does not re-upload M4A; Format Swap AND replacing a file while `tags_dirty = 1` both re-encode and upload a new `audio_version` and queue the old version for R2 GC**; playlist/track deletes and Swinsian Replace imports propagate cleanly to D1 |
| **Phase 1b: iOS Companion App — Read-Only Listening & Offline Downloads** | Expo app with `expo-sqlite` mirror, composite-cursor delta sync, native background audio player (`AVPlayer` + lock-screen/AirPods), versioned offline playlist download manager, Library/Track List/Now Playing/Settings screens (including read-only materialized smart playlists)                                                                                                                                                                                                                                                | Working TestFlight / iOS build streaming & downloading your real library             | Instant offline launch; smooth cellular streaming & scrubbing; downloaded playlist plays in airplane mode; Format Swap on desktop cleanly replaces cached audio on next sync                                                                                                                                                                                                                                                                         |
| **Phase 2: Rating & Organizing on the Go (Two-Way Sync)**                 | Desktop `cloud_outbox` + iOS `pending_mutations`, atomic D1 `POST /v1/sync/mutations` (field-level LWW with server clock clamping, additive `track_play_delta`, op-based manual playlist membership, `base_server_rev` reorder guard), anti-loop `cloud_pull` path merging into `tags_dirty_fields`, iOS Quick Triage sheet (5-star rating, Genre/Grouping/Comments, manual playlist membership)                                                                                                                                   | Full listen-and-organize DJ loop on iPhone synced back to SSD masters                | Simultaneous BPM edit on Mac + rating on iPhone merge without clobbering; phone playlist add survives desktop push/reorder; retried play deltas never double-count; mobile tag edits appear in Raga Desktop with `tags_dirty = 1` and flush to lossless SSD files on reconnect without re-uploading M4A                                                                                                                                              |
| **Phase 3 (Future v2)**                                                   | Precomputed `waveforms/{persistent_id}/{audio_version}.json` + interactive waveform scrub bar, CarPlay support, mobile Discovery/Wantlist capture, optional `masters/` offsite backup toggle                                                                                                                                                                                                                                                                                                                                       | Incremental v2 upgrades on the same R2/D1 foundation                                 | Zero breaking changes to v1 R2 layout or D1 sync protocol                                                                                                                                                                                                                                                                                                                                                                                            |
