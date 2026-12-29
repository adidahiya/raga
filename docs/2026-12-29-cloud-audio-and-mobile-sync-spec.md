# Raga Cloud Audio & Mobile Sync — System Design & Technical Spec

**Date:** 2026-12-29
**Status:** Draft Ready for Review
**Prerequisite Specs:**

- [Raga as a Swinsian Replacement — Product Design Doc & Roadmap](./2026-12-12-swinsian-replacement-design.md)
- [Native Library Store, Watcher & Artwork Tech Spec](./2026-12-12-native-library-store-tech-spec.md)
- [IPC, State Sync & UI Architecture Spec](./2026-12-12-ipc-and-ui-architecture-spec.md)

---

## 1. Executive Summary

Raga already handles SSD-less metadata management on macOS: `raga.db` (SQLite), WebP artwork caches, playlist CRUD, and offline tag edits (`tags_dirty = 1` + per-column `tags_dirty_fields`) all work while the external HFS+ SSD is unplugged and flush back to disk on reconnect. However, two major gaps remain:

1. **No audio playback without the SSD:** `audioFilesServer.ts` returns `409 Volume offline` whenever the external drive is unmounted.
2. **No on-the-go mobile listening or DJ triage:** Listening to crates, rating tracks, tagging genres/comments, or organizing playlists from an iPhone (commuting, traveling, or on flights) is impossible.

This spec introduces **Cloud Audio** — a serverless, single-user cloud sync layer built on **Cloudflare R2 + Workers + D1** paired with a **custom iOS companion app (React Native / Expo)** and an **SSD-less playback fallback in Raga Desktop**.

### Core Architectural Mental Model

| Concept              | Storage Location                             | Format                                                   | Role                                                                                                  |
| -------------------- | -------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Master file**      | Local external HFS+ SSD (`/Volumes/...`)     | Lossless AIFF, FLAC, WAV, or 320 kbps MP3                | Authoritative audio source for Rekordbox USB export, embedded tag flushes, and audiophile listening   |
| **Cloud audio**      | Cloudflare R2 (`audio/{persistent_id}.m4a`)  | 192 kbps AAC-LC in M4A (`+faststart`, stripped metadata) | Compact (~10× smaller), immutable streaming & offline listening copy for iPhone and unplugged MacBook |
| **Library metadata** | Local `raga.db` ↔ Cloudflare D1 ↔ iOS SQLite | Structured SQLite rows keyed by `persistent_id`          | Fast, conflict-safe two-way sync of tracks, playlists, ratings, and DJ triage tags                    |

### System Topology

```text
┌───────────────────────────────────────────────────────────┐
│  Raga Desktop (macOS + External HFS+ SSD)                 │
│  • Utility Process: raga.db, WatcherManager, VolumeStatus │
│  • CloudSyncService: FFmpeg → 192k M4A + R2/D1 sync       │
│  • audioFilesServer: local SSD → fallback to R2 cache     │
└─────────────────────────┬─────────────────────────────────┘
                          │ HTTPS (Bearer token)
                          ▼
┌───────────────────────────────────────────────────────────┐
│  Cloudflare (Serverless, Single-User, ~$1/mo)             │
│  • Worker API: auth, delta sync, HTTP Range streaming     │
│  • D1 (SQLite): tracks, playlists, monotonic server_rev   │
│  • R2 ($0 egress): audio/, artwork/thumb/, artwork/full/  │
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

---

## 2. Product Scope & Guiding Constraints

### In Scope (v1 — Small Start)

- **Cloud Audio transcode & upload worker (Raga Desktop):** Background worker in the utility process that encodes online tracks to 192 kbps AAC-in-M4A using the bundled `darwin-arm64` FFmpeg and uploads `audio/{persistent_id}.m4a` plus WebP artwork to Cloudflare R2.
- **Serverless Cloudflare backend (Worker + D1 + R2):** Single-user authenticated API for delta metadata sync, mobile triage mutations, and private HTTP Range streaming from R2.
- **SSD-less desktop playback fallback:** When the external SSD is offline, `audioFilesServer.ts` transparently streams and LRU-caches Cloud Audio from R2 instead of returning `409`.
- **iOS Companion App v1:**
  - Browse `All Tracks`, manual `Playlists` / folders, and instant local search.
  - Native iOS playback (HTTP Range streaming with scrubbing, background audio, lock-screen artwork, AirPods controls).
  - One-tap **Download Playlist** for offline playback on flights/commutes.
  - Lightweight DJ triage on the Now Playing / Track sheet: **star rating**, **add/remove from manual playlists**, and quick edits to **Genre**, **Grouping**, and **Comments**.
- **Clean round-trip back to SSD:** Mobile tag edits flow into desktop `raga.db` with `tags_dirty = 1` + merged `tags_dirty_fields`, flushing to lossless files automatically on SSD reconnect without ever re-uploading audio to R2.

### Explicitly Out of Scope (v1 — Deferred to v2+)

- Uploading lossless `masters/` to R2 (bucket layout reserves `masters/` for future opt-in offsite backup).
- Waveform peak precomputation (`waveforms/`) and interactive waveform scrubbing on iOS.
- Smart Playlist rule editing on iOS (v1 syncs evaluated smart playlist track lists read-only or omits smart playlist editing).
- CarPlay UI, Siri shortcuts, or iPad split-screen layout.
- Discovery / Wantlist capture on iOS.
- Multi-user accounts, sharing, or public streaming links.
- Rekordbox USB export from mobile (Rekordbox export remains a local macOS workflow with lossless masters).

---

## 3. Cloudflare R2 Storage Layout & Audio Encoding

### 3.1 Bucket Keying & Layout

Every blob in R2 is keyed by immutable content or track identity — **never** by local filesystem path — so moving/renaming files on the HFS+ SSD or applying a MediaHuman Format Swap never orphans objects or triggers unnecessary re-uploads:

```text
raga-cloud/
├── audio/
│   └── <persistent_id>.m4a       # 192 kbps AAC-LC, +faststart, metadata stripped
├── artwork/
│   ├── thumb/<artwork_hash>.webp # 64×64px WebP (copied from Raga's local cache)
│   └── full/<artwork_hash>.webp  # 512×512px WebP (copied from Raga's local cache)
├── waveforms/                    # Reserved for v2 (<persistent_id>.json)
└── masters/                      # Reserved for future opt-in lossless backup
```

- `<persistent_id>` is Raga's existing 16-char lowercase hex `tracks.persistent_id` (validated against `/^[a-f0-9]{16}$/`).
- `<artwork_hash>` is Raga's existing 32-char lowercase SHA-256 hex `tracks.artwork_hash` (validated against `/^[a-f0-9]{32}$/`).

### 3.2 Cloud Audio Encoding Spec (Why AAC-in-M4A over Opus)

Although Opus achieves slightly better compression at 128 kbps, **192 kbps AAC-LC in an M4A container** is chosen for v1 because Apple's native `AVPlayer` on iOS, AirPlay, CarPlay, and desktop Chromium all decode it in hardware with zero container edge cases and reliable HTTP byte-range seeking.

Bundled Apple Silicon FFmpeg invocation:

```bash
ffmpeg -i <input_path> \
  -vn \
  -map_metadata -1 \
  -c:a aac -b:a 192k -ar 44100 -ac 2 \
  -movflags +faststart \
  <temp_output>.m4a
```

Key flags:

- **`-movflags +faststart`**: Relocates the MP4 `moov` atom to the start of the file. Without this, iOS `AVPlayer` must issue extra range requests to the end of the file before starting playback.
- **`-map_metadata -1 -vn`**: Strips embedded ID3/Vorbis tags and cover art from the M4A. Metadata lives exclusively in D1/SQLite and artwork lives deduplicated under `artwork/`, guaranteeing that tag edits never invalidate or re-upload `audio/` blobs.
- **Pass-through optimization**: If the source track is already `.m4a` with AAC bitrate `<= 256 kbps`, FFmpeg can remux (`-c:a copy -movflags +faststart -map_metadata -1 -vn`) instead of re-encoding.

### 3.3 Storage & Cost Math (500 GB Lossless Library)

Assuming ~10,000 mixed AIFF/FLAC/MP3 tracks (~500 GB on SSD, average duration ~5.5 min):

- **Cloud Audio (`audio/`):** ~1.44 MB/min × 5.5 min × 10,000 ≈ **~45–55 GB** (after accounting for shorter tracks and existing compressed files).
- **WebP Artwork (`artwork/`):** ~100–150 MB (content-addressed, shared across albums).
- **Cloudflare R2 cost:** 10 GB free tier + ~40–45 GB billable × $0.015–$0.0185/GB-mo = **~$0.65–$0.85/month** with **$0 egress**.
- **Cloudflare Worker + D1 cost:** **$0/month** on the free tier for single-user sync traffic.

---

## 4. Data Model & Two-Way Sync Protocol

### 4.1 Raga Desktop SQLite Extension (Migration v4)

Current `raga.db` is at Schema Version 3 (`track_tags_dirty_fields`). Cloud Audio adds **Migration v4 (`cloud_audio_sync_schema`)** using dedicated tables so cloud sync state stays cleanly isolated from core library tables and survives Swinsian XML trial re-imports:

```sql
CREATE TABLE IF NOT EXISTS cloud_sync_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Keys:
--   enabled          ('0' | '1')
--   worker_base_url  (e.g. 'https://raga-sync.<subdomain>.workers.dev')
--   device_id        (UUID generated once per desktop install)
--   last_server_rev  (monotonic integer cursor pulled from D1)
--   last_sync_at     (ISO-8601)
-- Note: Bearer token is stored in macOS Keychain via Electron safeStorage, NEVER in SQLite.

CREATE TABLE IF NOT EXISTS cloud_audio_state (
  track_persistent_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'uploading', 'synced', 'error')),
  synced_audio_mtime_ms INTEGER,  -- Source mtime when M4A was encoded (updated on Raga tag flushes!)
  synced_audio_size INTEGER,      -- Source size when M4A was encoded (updated on Raga tag flushes!)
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
```

#### Critical Invariant: Preventing Tag-Flush Re-Uploads

When Raga Desktop writes an ID3/Vorbis tag back to a local file (`updateTrackTags` or `flushDirtyTagsForVolumes`), the file's `(file_size, file_mtime_ms)` changes on disk even though the audio stream is byte-identical.

**Rule:** Whenever Raga itself commits a tag or artwork write to disk and updates `tracks.(file_size, file_mtime_ms)`, it **also** updates `cloud_audio_state.(synced_audio_size, synced_audio_mtime_ms)` for that `persistent_id` (if `status = 'synced'`). As a result:

- Tag edits **never** trigger M4A re-encoding or R2 re-uploads.
- Genuine audio changes (a MediaHuman Format Swap, replacing a file on disk, or a newly ingested track) leave `synced_audio_mtime_ms` stale and automatically queue a fresh Cloud Audio encode + upload.

### 4.2 Cloudflare D1 Schema (Control Plane)

D1 stores a lean, `persistent_id`-keyed projection of the library plus a monotonic `server_rev` counter so any client (iPhone or desktop) can pull incremental deltas cheaply:

```sql
CREATE TABLE sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- key = 'server_rev', value = '0' (incremented atomically on every write)

CREATE TABLE cloud_tracks (
  persistent_id TEXT PRIMARY KEY,
  excluded INTEGER NOT NULL DEFAULT 0,
  has_cloud_audio INTEGER NOT NULL DEFAULT 0,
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

  -- Per-field LWW timestamps (JSON map of field -> ISO-8601 timestamp) for triageable fields
  field_updated_at_json TEXT NOT NULL DEFAULT '{}',
  server_rev INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_cloud_tracks_rev ON cloud_tracks(server_rev);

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

CREATE INDEX idx_cloud_playlists_rev ON cloud_playlists(server_rev);

CREATE TABLE applied_mutations (
  mutation_id TEXT PRIMARY KEY, -- Client UUID for idempotent retries
  device_id TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
```

### 4.3 Conflict Resolution & Sync Flow

Because Raga is a **single-user library**, simultaneous edits to the exact same field on two devices are rare, so simple deterministic rules keep the sync engine rock-solid:

1. **Idempotent Mutations (`mutation_id`):** Every mobile edit carries a client-generated UUID. Retrying a flaky cellular request is always safe (`INSERT OR IGNORE` into `applied_mutations`).
2. **Track Triage Fields (Field-Level Last-Write-Wins):** For editable fields (`rating`, `genre`, `grouping`, `comments`, plus `title`/`artist`/`album`/`bpm` from desktop), D1 compares incoming `updatedAt` against `field_updated_at_json[field]`. Newer timestamp wins per field — so rating a track on your iPhone while fixing its BPM on your Mac merges both edits cleanly without either overwriting the other.
3. **Play Count (Additive Delta):** Mobile submits `playCountDelta: +1` rather than an absolute number, avoiding lost plays across offline devices.
4. **Manual Playlists (Op-Based Membership):** Mobile submits `playlist_add_tracks` and `playlist_remove_tracks` keyed by `(playlist_persistent_id, track_persistent_id)` (idempotent set operations matching Raga's `UNIQUE(playlist_id, track_id)` constraint). Playlist renames, folder restructuring, and manual reordering remain desktop-authoritative in v1.
5. **Desktop Pull → Disk Tag Flush:** When Raga Desktop pulls `GET /v1/sync?since={last_server_rev}` and sees a newer remote value on any track tag field (`rating`, `genre`, `grouping`, `comments`):
   - It updates the row in `raga.db` (including `norm_*` search columns),
   - Merges the changed field names into `tracks.tags_dirty_fields` and sets `tracks.tags_dirty = 1`,
   - Emits a standard revisioned `libraryTracksUpserted` push to the renderer UI,
   - And if the track's SSD volume is currently online (or the next time it mounts), `flushDirtyTagsForVolumes` writes those fields to the lossless master file on disk and advances `cloud_audio_state.synced_audio_mtime_ms`.

---

## 5. Cloudflare Worker HTTP API & Security

### 5.1 Authentication & Privacy

- The R2 bucket has **public access disabled**. All reads and writes flow through the Cloudflare Worker (or short-lived presigned URLs minted by it).
- Single-user authentication uses a 256-bit random Bearer token stored as a Cloudflare Worker secret (`RAGA_API_TOKEN`), verified with `crypto.subtle.timingSafeEqual` on every request.
- On macOS, Raga stores the token via Electron's `safeStorage` (macOS Keychain). On iOS, the companion app stores it via `expo-secure-store` (iOS Keychain), paired once via QR code or paste in Settings.

### 5.2 Endpoint Surface

| Method & Path                        | Caller        | Purpose                                                                                                  |
| ------------------------------------ | ------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /v1/health`                     | Desktop / iOS | Verify auth, Worker reachability, and current `server_rev`                                               |
| `GET /v1/sync?since=<rev>&limit=<n>` | Desktop / iOS | Paginated delta pull of `cloud_tracks` and `cloud_playlists` where `server_rev > since`                  |
| `POST /v1/sync/desktop-push`         | Desktop       | Batch upsert tracks/playlists from `raga.db` (respecting newer mobile `field_updated_at` timestamps)     |
| `POST /v1/sync/mutations`            | iOS / Desktop | Apply idempotent triage mutations (`track_patch`, `track_play_delta`, `playlist_add`, `playlist_remove`) |
| `PUT /v1/media/audio/:persistentId`  | Desktop       | Upload encoded M4A to R2 `audio/{persistentId}.m4a` and set `has_cloud_audio = 1` in D1                  |
| `PUT /v1/media/artwork/:size/:hash`  | Desktop       | Upload WebP (`thumb` or `full`) to R2 `artwork/{size}/{hash}.webp`                                       |
| `GET /v1/media/audio/:persistentId`  | iOS / Desktop | Authenticated HTTP `Range` (`206 Partial Content`) stream directly from R2 binding                       |
| `GET /v1/media/artwork/:size/:hash`  | iOS / Desktop | Serve WebP with `Cache-Control: private, max-age=31536000, immutable`                                    |

> **Streaming note:** Cloudflare Workers support native `Range` header pass-through on `env.R2_BUCKET.get(key, { range: req.headers })`, returning exact `Content-Range`, `Accept-Ranges: bytes`, and `Content-Length` headers directly from Cloudflare's edge with zero buffering.

---

## 6. Raga Desktop Integration (`packages/raga-app`)

### 6.1 Background Cloud Audio Sync Worker (`src/server/cloud/cloudSyncService.ts`)

Lives in the utility process alongside `WatcherManager` and `WantlistSyncScheduler`:

- **Trigger points:** App boot (if enabled), `VolumeStatusMonitor` `offline → online` transitions, end of `reconcileScope` passes, manual **Sync Now** button, and periodic metadata pull (every 5 minutes while active).
- **Bounded concurrency:** Max **2 concurrent FFmpeg encodes** + **4 concurrent R2 uploads** so laptop thermals and audio playback remain unaffected.
- **Resumable queue:** Tracks needing encoding are queried from `tracks LEFT JOIN cloud_audio_state` where `excluded = 0`, `file_status = 'ok'`, volume is online, and `synced_audio_mtime_ms IS NULL OR synced_audio_mtime_ms != file_mtime_ms`. Closing the lid or unplugging the SSD aborts in-flight jobs cleanly and resumes where it left off next time.
- **Progress reporting:** Pushes a lightweight `CLOUD_SYNC_STATUS_CHANGED` event (`{ syncedCount, pendingCount, errorCount, isSyncing, lastSyncAt }`) rendered as a compact status indicator in the sidebar footer (next to the existing volume status pill).

### 6.2 SSD-Less Desktop Playback Fallback (`audioFilesServer.ts`)

In `handleGetAudioByTrackId` (`packages/raga-app/src/server/audioFilesServer.ts`):

1. If the track's volume is **online** and the local master file exists → serve local master as today (unchanged).
2. If the track's volume is **offline** (currently returns `409 Volume offline`):
   - Check local desktop Cloud Audio cache (`~/Library/Application Support/raga-app/cloud-cache/{persistent_id}.m4a`). If present, serve immediately via `streamFileWithRange` (`audio/mp4`).
   - Otherwise, if Cloud Sync is configured and `cloud_audio_state.status === 'synced'`, fetch from `GET {worker_base_url}/v1/media/audio/{persistent_id}` (forwarding `Range` for instant playback while background-downloading into the LRU cache, default cap 5 GB).
   - Otherwise, return `409 Volume offline` as today.

This gives the desktop app seamless playback anywhere without duplicating 50 GB onto the MacBook's internal SSD up front.

---

## 7. Custom iOS Companion App Architecture (React Native / Expo)

### 7.1 Stack & Core Modules

- **Framework:** Expo (React Native + TypeScript), sharing domain types (`TrackFormat`, triage patch shapes, sync DTOs) with `@adahiya/raga-types`.
- **Local Metadata Store:** `expo-sqlite` holding a local mirror of `cloud_tracks`, `cloud_playlists`, `offline_downloads`, and `pending_mutations`. App launch renders directly from SQLite in <200 ms, even in airplane mode.
- **Audio Engine:** `react-native-track-player` (or `expo-audio`) configured with `UIBackgroundModes: ["audio"]` for:
  - Background playback, lock-screen Now Playing metadata + artwork, and AirPods play/pause/skip controls.
  - Local-first URL resolution: plays `file://{documentDirectory}/offline/{persistentId}.m4a` when downloaded, otherwise streams `GET /v1/media/audio/{persistentId}` with the Bearer token header (native `AVPlayer` handles HTTP Range buffering and scrubbing automatically).
- **Offline Download Manager:** Uses `expo-file-system` background downloads. Toggling **Download** on any playlist queues all uncached tracks in that playlist, tracks per-playlist byte usage (~700 MB–1 GB per 100 tracks), and garbage-collects files when no downloaded playlist references them anymore.
- **Offline Mutation Outbox:** Every rating, tag edit, or playlist add/remove writes optimistically to local SQLite and inserts a row into `pending_mutations`. A background flusher posts queued mutations to `POST /v1/sync/mutations` whenever the network is reachable.

### 7.2 v1 Screen Map (Intentionally Minimal)

1. **Library Tab:** `All Tracks` + `Recently Added` + `Playlists` (collapsible folder tree + manual playlists) + instant local search bar (artist, title, genre, comments).
2. **Playlist / Track List Screen:** Compact rows (artwork thumbnail, title, artist, BPM + rating stars), sort options (Date Added, Artist, BPM, Rating), and a **Download for Offline** toggle in the playlist header.
3. **Mini Player + Now Playing / Quick Triage Sheet:**
   - Playback controls, scrub bar, elapsed/remaining time, BPM & format pill.
   - Interactive **5-star rating** tap bar.
   - **Add to Playlist…** picker (multi-playlist checkboxes).
   - Quick-edit fields for **Genre**, **Grouping**, and **Comments** (auto-queued to `pending_mutations`).
4. **Settings Screen:** Worker URL, Bearer token (QR / paste), sync status + **Sync Now**, and Offline Storage manager (used GB + clear cache).

---

## 8. Phased Implementation Roadmap

| Phase                                                   | Scope                                                                                                                                                                                                                                           | Primary Deliverable                                                                     | Exit Criteria                                                                                                                                                                                 |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase 1: Cloudflare Backend & Sync Contract**         | Wrangler project (`raga-cloud-worker`), D1 schema & migrations, R2 binding, Bearer auth, `/v1/sync` delta pull/push, `/v1/sync/mutations` LWW merge, `/v1/media/*` Range streaming, shared DTOs in `raga-types`                                 | Deployed single-user Worker + D1 + R2 + Vitest Miniflare integration suite              | Authenticated Range requests stream M4A from R2 with `206`; idempotent mutations & field-level LWW pass Miniflare tests                                                                       |
| **Phase 2: Raga Desktop Cloud Sync & Offline Fallback** | `raga.db` Migration v4, `CloudSyncService` (FFmpeg 192k M4A + R2 upload + D1 sync), tag-flush `synced_audio_mtime_ms` guard, `audioFilesServer.ts` R2 fallback + LRU cache, Electron `safeStorage` token settings UI & sidebar sync status pill | Raga Desktop silently mirrors Cloud Audio to R2 and plays tracks with the SSD unplugged | Full library encodes & uploads resumptively; unplugging SSD still plays synced tracks; tag edit does not re-upload M4A; remote mutation sets `tags_dirty = 1` and flushes to SSD on reconnect |
| **Phase 3: iOS Companion App v1**                       | Expo app with `expo-sqlite` mirror, native background audio player, offline playlist download manager, mutation outbox, and 4 minimal v1 screens                                                                                                | TestFlight / local iOS build connected to your live Cloudflare Worker                   | Instant offline launch; smooth cellular streaming & scrubbing; downloaded playlist plays in airplane mode; rating/tag/playlist edits on iPhone appear in Raga Desktop and flush to SSD        |
| **Phase 4 (Future v2)**                                 | Precomputed `waveforms/{persistent_id}.json` + interactive waveform scrub bar, CarPlay support, mobile Discovery/Wantlist capture, optional `masters/` offsite backup toggle                                                                    | Incremental v2 upgrades on the same R2/D1 foundation                                    | Zero breaking changes to v1 R2 layout or D1 sync protocol                                                                                                                                     |
