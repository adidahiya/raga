# Raga Swinsian Replacement — Apple Silicon macOS Smoke Checklist

Run this checklist on an Apple Silicon (`darwin-arm64`) Mac after merging or checking out the 5-PR stack (`feat/phase-4-smart-playlists-dupes`).

## 1. Electron Boot & SQLite Driver Gate

- [ ] Run `yarn dev:electron` and verify the Utility Process boots cleanly with `node:sqlite` (`DatabaseSync`) and creates `~/Library/Application Support/raga-app/raga.db` in WAL mode (`raga.db-wal`, `raga.db-shm`).
- [ ] Run `yarn dist` and launch the packaged `.app` bundle; verify `node:sqlite` and the bundled `bin/ffmpeg-darwin-arm64` execute without code-signing or missing-binary errors.

## 2. Swinsian Import, WAL Backup & Rekordbox XML Parity

- [ ] Import your real `SwinsianLibrary.XML` via **Import Swinsian Library**; confirm preflight counts match expected tracks, playlists, and folders.
- [ ] Trigger a replace re-import and confirm a WAL-safe `VACUUM INTO` snapshot is created in `~/Library/Application Support/raga-app/backups/` (and at most 5 backups are retained).
- [ ] Export a Rekordbox XML file from Raga and import it into Rekordbox; confirm track locations (including accented/NFD filenames and `&`/`#` characters), playlists, nested folders, ratings, genres, comments, and materialized Smart Playlists load identically to Swinsian.

## 3. Always-On Local Audio Server & Waveform Playback

- [ ] Click any track immediately after launch (without manually starting an audio server); verify `/audio/:trackId` streams with HTTP `206 Partial Content` seeking and WaveSurfer renders cleanly.
- [ ] Play a FLAC or AIFF track; verify on-demand `?as=mp3` transcode caches by `${trackId}-${fileMtimeMs}`.

## 4. Tag Editing, Offline Queue & Reconnect Flush

- [ ] Edit a track's Title, Genre, BPM (e.g. `124.5`), Rating, and Comments in the Track Inspector (`⌘I`); verify tags persist in SQLite and write back to disk via `node-taglib-sharp`.
- [ ] Eject an external `/Volumes/<DJ_SSD>` drive; verify `volumeStatus` marks the volume offline without marking tracks `missing`.
- [ ] Edit tags on an offline track; verify `tags_dirty` queues the edit (`Pending sync`). Reconnect the drive and verify Raga automatically flushes dirty tags to disk before any folder re-read.

## 5. Folder Watcher, HFS+ Inode Rename & Circuit Breaker

- [ ] Add a watched folder and drop a new audio file into it; verify recursive `fs.watch` ingests the track within ~1 second.
- [ ] Rename or move an audio file in Finder across two watched folders on the same volume; verify Raga preserves `track.id`, `persistent_id`, ratings, and playlist memberships via `(volume_path, file_ino)`.
- [ ] Remove a track from library ("Removed" tombstone) and rescan; verify it is NOT re-ingested, even if renamed in Finder.
- [ ] Verify the >= 50% missing-track circuit breaker trips on mass-deleted folders until explicitly overridden.

## 6. Artwork Pipeline, Format Swaps, Smart Playlists & Duplicates

- [ ] Replace album artwork on an online track; verify content-addressed `96px` and `600px` WebP thumbnails render in Track Inspector and `/artwork/:hash`.
- [ ] Confirm mixed-album directories do NOT inherit a loose `cover.jpg` sidecar.
- [ ] Convert a flagged `FLAC`/`WAV` track to `AIFF`/`MP3` in the same folder; verify Format Swap detection and apply preserves playlist memberships and flushes tags.
- [ ] Create a Smart Playlist via **+ Smart** and confirm live preview counts and Rekordbox XML materialization.
- [ ] Run **Find Duplicates** and merge a duplicate group; verify playlists transfer to the keeper and the discarded track is tombstoned (file untouched on disk).

## 7. Non-Regression Gate

- [ ] Verify the **Discogs genre fetch** workflow (PR #486) continues to fetch and write genre tags cleanly.

## 8. Phase 2 Glide DataEditor Drag-and-Drop Spike Outcome

- **Decision:** Keep `@glideapps/glide-data-grid` for TrackTable and ship deterministic manual playlist reordering via `⌥↑` / `⌥↓` keyboard shortcuts plus Actions Drawer **Move Up / Move Down** and **Add to Playlist** controls (`playlists:reorderTracks`, `playlists:addTracks`) instead of HTML5 canvas row-drag out of Glide's `<canvas>` surface.
- **Stack note:** Approved by user to keep the follow-up Phases 1b–3 UI integration commits on top of the stack in PR #494 (`feat/phase-4-smart-playlists-dupes`).
