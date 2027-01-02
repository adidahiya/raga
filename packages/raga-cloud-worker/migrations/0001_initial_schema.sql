-- Raga Cloud Audio & Mobile Sync — Initial D1 Schema (Spec §4.3)

CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('server_rev', '0');
INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('r2_gc_cursor', '');

CREATE TABLE IF NOT EXISTS reconcile_runs (
  reconcile_id TEXT PRIMARY KEY,
  expected_track_count INTEGER NOT NULL,
  expected_playlist_count INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'completed', 'abandoned')),
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS cloud_tracks (
  persistent_id TEXT PRIMARY KEY,
  excluded INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  reconcile_id TEXT,
  audio_version TEXT,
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

CREATE INDEX IF NOT EXISTS idx_cloud_tracks_rev ON cloud_tracks(server_rev, persistent_id);

CREATE TABLE IF NOT EXISTS cloud_playlists (
  persistent_id TEXT PRIMARY KEY,
  deleted INTEGER NOT NULL DEFAULT 0,
  reconcile_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('manual', 'folder', 'smart')),
  parent_persistent_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  track_persistent_ids_json TEXT NOT NULL DEFAULT '[]',
  server_rev INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cloud_playlists_rev ON cloud_playlists(server_rev, persistent_id);

CREATE TABLE IF NOT EXISTS applied_mutations (
  mutation_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS r2_unreferenced_since (
  r2_key TEXT PRIMARY KEY,
  first_unreferenced_at TEXT NOT NULL
);
